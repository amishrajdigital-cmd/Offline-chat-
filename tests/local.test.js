import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  readGgufInfo,
  estimateMemory,
  quantFromFilename,
  SUPPORTED_ARCHITECTURES,
} from "../server/llm/gguf.js";
import {
  getCatalogEntry,
  isAllowedDownloadUrl,
  MODEL_CATALOG,
} from "../server/llm/catalog.js";
import { fileIdFromName, safeModelPath } from "../server/llm/models.js";
import { buildConversation, normalizeThreads, normalizeContext } from "../server/llm/engine.js";
import { LocalProvider } from "../src/ai/LocalProvider.js";
import { AIManager } from "../src/ai/AIManager.js";
import { providerRegistry } from "../src/ai/ProviderRegistry.js";
import { sendLocalChat } from "../src/services/localApi.js";

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
}
function u64(n) {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
}
function ggufString(value) {
  const b = Buffer.from(value, "utf8");
  return Buffer.concat([u64(b.length), b]);
}
function kvString(key, value) {
  return Buffer.concat([ggufString(key), u32(8), ggufString(value)]);
}
function kvU32(key, value) {
  return Buffer.concat([ggufString(key), u32(4), u32(value)]);
}

function buildGguf({ magic = "GGUF", version = 3, entries = [] } = {}) {
  const header = Buffer.concat([
    Buffer.from(magic, "ascii"),
    u32(version),
    u64(0),
    u64(entries.length),
  ]);
  return Buffer.concat([header, ...entries]);
}

const VALID_ENTRIES = [
  kvString("general.architecture", "llama"),
  kvString("general.name", "Test Model"),
  kvU32("general.file_type", 15),
  kvU32("llama.context_length", 4096),
  kvU32("llama.block_count", 12),
  kvU32("llama.attention.head_count", 8),
  kvU32("llama.attention.head_count_kv", 4),
  kvU32("llama.embedding_length", 512),
];

test("readGgufInfo parses a valid GGUF header and metadata", async () => {
  const dir = await mkdtemp(join(tmpdir(), "raj-gguf-"));
  const file = join(dir, "test.gguf");
  await writeFile(file, buildGguf({ entries: VALID_ENTRIES }));
  const info = await readGgufInfo(file);
  await rm(dir, { recursive: true, force: true });

  assert.equal(info.valid, true);
  assert.equal(info.version, 3);
  assert.equal(info.architecture, "llama");
  assert.equal(info.name, "Test Model");
  assert.equal(info.quantization, "Q4_K_M");
  assert.equal(info.contextLength, 4096);
  assert.equal(info.blockCount, 12);
  assert.equal(info.headCountKv, 4);
  assert.ok(SUPPORTED_ARCHITECTURES.has(info.architecture));
});

test("readGgufInfo rejects a non-GGUF file", async () => {
  const dir = await mkdtemp(join(tmpdir(), "raj-gguf-"));
  const file = join(dir, "bad.gguf");
  await writeFile(file, Buffer.from("NOPE this is not a model"));
  const info = await readGgufInfo(file);
  await rm(dir, { recursive: true, force: true });
  assert.equal(info.valid, false);
  assert.match(info.error, /GGUF/);
});

test("readGgufInfo rejects unsupported versions", async () => {
  const dir = await mkdtemp(join(tmpdir(), "raj-gguf-"));
  const file = join(dir, "future.gguf");
  await writeFile(file, buildGguf({ version: 99 }));
  const info = await readGgufInfo(file);
  await rm(dir, { recursive: true, force: true });
  assert.equal(info.valid, false);
  assert.match(info.error, /version/);
});

test("estimateMemory scales with context size and includes weights", () => {
  const info = {
    fileSize: 100 * 1024 * 1024,
    blockCount: 12,
    headCount: 8,
    headCountKv: 4,
    embeddingLength: 512,
  };
  const small = estimateMemory(info, 1024);
  const large = estimateMemory(info, 4096);
  assert.ok(small.weights > 100 * 1024 * 1024);
  assert.ok(large.kvCache > small.kvCache);
  assert.ok(large.total > small.total);
});

test("quantFromFilename detects common quantizations", () => {
  assert.equal(quantFromFilename("SmolLM2-135M-Instruct-Q4_K_M.gguf"), "Q4_K_M");
  assert.equal(quantFromFilename("model.q2_k.gguf"), "Q2_K");
  assert.equal(quantFromFilename("model.gguf"), "unknown");
});

test("catalog entries are well formed and URLs are allowlisted", () => {
  assert.ok(MODEL_CATALOG.length >= 3);
  for (const entry of MODEL_CATALOG) {
    assert.ok(entry.id);
    assert.ok(entry.sizeBytes > 0);
    assert.ok(entry.minRamMb > 0);
    assert.equal(isAllowedDownloadUrl(entry.url), true, entry.url);
  }
  assert.equal(getCatalogEntry("smollm2-135m-instruct-q4_k_m")?.quantization, "Q4_K_M");
  assert.equal(getCatalogEntry("does-not-exist"), null);
});

test("download URL allowlist rejects unsafe hosts and protocols", () => {
  assert.equal(isAllowedDownloadUrl("https://huggingface.co/x.gguf"), true);
  assert.equal(isAllowedDownloadUrl("http://huggingface.co/x.gguf"), false);
  assert.equal(isAllowedDownloadUrl("https://evil.example.com/x.gguf"), false);
  assert.equal(isAllowedDownloadUrl("file:///etc/passwd"), false);
  assert.equal(isAllowedDownloadUrl("not a url"), false);
});

test("model ids and paths are sanitized against traversal", () => {
  assert.equal(fileIdFromName("../../etc/passwd"), "passwd");
  assert.equal(fileIdFromName("Model.Q4_K_M.gguf"), "Model.Q4_K_M");
  const path = safeModelPath("../../evil");
  assert.ok(path.endsWith("evil.gguf"));
  assert.ok(!path.includes(".."));
});

test("buildConversation converts history and extracts system prompt", () => {
  const result = buildConversation([
    { role: "system", content: "Be concise." },
    { role: "user", content: "Hi" },
    { role: "assistant", content: "Hello" },
    { role: "user", content: "How are you?" },
  ]);
  assert.equal(result.systemPrompt, "Be concise.");
  assert.deepEqual(result.history, [
    { type: "user", text: "Hi" },
    { type: "model", response: ["Hello"] },
  ]);
  assert.equal(result.prompt, "How are you?");
});

test("buildConversation merges consecutive same-role turns", () => {
  const result = buildConversation([
    { role: "user", content: "one" },
    { role: "user", content: "two" },
    { role: "assistant", content: "a" },
    { role: "assistant", content: "b" },
    { role: "user", content: "next" },
  ]);
  assert.equal(result.history[0].text, "one\ntwo");
  assert.equal(result.history[1].response[0], "a\nb");
  assert.equal(result.prompt, "next");
});

test("buildConversation requires the last message to be from the user", () => {
  assert.throws(() => buildConversation([{ role: "user", content: "hi" }, { role: "assistant", content: "yo" }]));
});

test("normalizeThreads and normalizeContext clamp safely", () => {
  assert.ok(normalizeThreads(999) <= 8);
  assert.ok(normalizeThreads(0) >= 1);
  assert.equal(normalizeContext(999999, { contextLength: 4096 }), 4096);
  assert.equal(normalizeContext(10, { contextLength: 4096 }), 256);
});

test("LocalProvider is configured only with a model id", () => {
  const p = new LocalProvider({ modelId: "smollm2-135m-instruct-q4_k_m" });
  assert.equal(p.name, "local");
  assert.equal(p.isConfigured(), true);
  assert.equal(new LocalProvider({}).isConfigured(), false);
  const info = p.getModelInfo();
  assert.equal(info.provider, "local");
  assert.equal(info.runtime, "llama.cpp");
  assert.equal(info.local, true);
});

test("AIManager validates local configs and blocks remote fallback", () => {
  assert.equal(AIManager.isValidConfig({ provider: "local", modelId: "m" }), true);
  assert.equal(AIManager.isValidConfig({ provider: "local" }), false);
  const manager = new AIManager({ provider: "local", modelId: "m" });
  assert.equal(manager.provider.name, "local");
  manager.provider = providerRegistry.create("remote", { baseUrl: "https://x/v1", model: "m" });
  assert.throws(() => manager.assertLocalIsolation(), /fall back to a remote endpoint/);
});

test("sendLocalChat streams tokens and metadata", async () => {
  const original = globalThis.fetch;
  const sse = [
    'data: {"type":"status","status":"loading"}',
    'data: {"type":"delta","delta":"Hel"}',
    'data: {"type":"delta","delta":"lo"}',
    'data: {"type":"done","model":"m","stats":{"tokens":2,"ms":10}}',
    "",
  ].join("\n\n");
  globalThis.fetch = async () => new Response(sse, { status: 200 });
  try {
    const tokens = [];
    const statuses = [];
    const result = await sendLocalChat({
      messages: [{ role: "user", content: "hi" }],
      modelId: "m",
      onToken: (t) => tokens.push(t),
      onStatus: (s) => statuses.push(s.status),
    });
    assert.equal(result.content, "Hello");
    assert.equal(result.model, "m");
    assert.equal(result.stats.tokens, 2);
    assert.deepEqual(tokens, ["Hel", "lo"]);
    assert.deepEqual(statuses, ["loading"]);
  } finally {
    globalThis.fetch = original;
  }
});

test("sendLocalChat surfaces stream errors", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response('data: {"type":"error","error":"boom","code":"LOAD_FAILED"}\n\n', { status: 200 });
  try {
    await assert.rejects(
      () => sendLocalChat({ messages: [{ role: "user", content: "hi" }], modelId: "m" }),
      /boom/
    );
  } finally {
    globalThis.fetch = original;
  }
});

test("LocalProvider streams only through /api/local/chat", async () => {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return new Response(
      'data: {"type":"delta","delta":"local only"}\n\ndata: {"type":"done","model":"m"}\n\n',
      { status: 200 }
    );
  };
  try {
    const provider = new LocalProvider({ modelId: "m" });
    const result = await provider.streamResponse([{ role: "user", content: "hi" }]);
    assert.equal(result.content, "local only");
    assert.deepEqual(calls, ["/api/local/chat"]);
  } finally {
    globalThis.fetch = original;
  }
});
