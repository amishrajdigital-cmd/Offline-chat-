import { createServer } from "node:http";
import { readFile, stat, readFile as readFileCb } from "node:fs/promises";
import { extname, join, normalize, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  initEngine,
  getStatus as getLocalStatus,
  loadModel,
  unloadModel,
  generate as generateLocal,
  cancelGeneration,
  ensureRuntime,
} from "./server/llm/engine.js";
import { listModels, deleteModel, importModelFromStream, findModel } from "./server/llm/models.js";
import { MODEL_CATALOG, getCatalogEntry } from "./server/llm/catalog.js";
import {
  startDownload,
  getDownloadState,
  cancelDownload,
  clearDownloadState,
} from "./server/llm/downloader.js";
import { readLocalConfig, writeLocalConfig } from "./server/llm/config.js";

const root = dirname(fileURLToPath(import.meta.url));
const distDir = join(root, "dist");

/* -------------------------------------------------------------------------- */
/* Environment                                                                */
/* -------------------------------------------------------------------------- */

async function loadEnv() {
  try {
    const raw = await readFile(join(root, ".env"), "utf8");
    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      let value = trimmed.slice(eq + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (!(key in process.env)) process.env[key] = value;
    }
  } catch {
    /* .env is optional */
  }
}

await loadEnv();

const PORT = Number(process.env.PORT) || 4000;
const HOST = "0.0.0.0";
const BODY_LIMIT = 1024 * 1024;
const preferDist = process.env.RAJ_SERVE === "dist";

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  res.end(body);
}

async function exists(path) {
  try {
    const info = await stat(path);
    return info.isFile();
  } catch {
    return false;
  }
}

async function resolveStaticPath(urlPath) {
  const safe = normalize(decodeURIComponent(urlPath)).replace(/^(\.\.[/\\])+/, "");
  const candidates = preferDist
    ? [join(distDir, safe), join(root, safe), join(root, "public", safe)]
    : [join(root, safe), join(root, "public", safe), join(distDir, safe)];
  for (const candidate of candidates) {
    if (await exists(candidate)) return candidate;
  }
  return null;
}

async function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > BODY_LIMIT) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function normalizeBase(baseUrl) {
  return String(baseUrl || "").trim().replace(/\/+$/, "");
}

function resolveProviderConfig(body) {
  const provider = ["remote", "local"].includes(body.provider)
    ? body.provider
    : process.env.AI_PROVIDER || "none";
  const baseUrl = normalizeBase(body.baseUrl || process.env.AI_BASE_URL || "");
  const model = String(body.model || process.env.AI_MODEL || "").trim();
  const apiKey = process.env.AI_API_KEY || "";
  const timeout = Math.min(
    Math.max(Number(body.timeout || process.env.REQUEST_TIMEOUT) || 60000, 1000),
    600000
  );
  return { provider, baseUrl, model, apiKey, timeout };
}

function chatEndpoint(baseUrl) {
  if (/\/chat\/completions$/.test(baseUrl)) return baseUrl;
  return `${baseUrl}/chat/completions`;
}

function writeSse(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function extractDelta(obj) {
  if (!obj || typeof obj !== "object") return "";
  const choice = obj.choices?.[0];
  if (!choice) return "";
  return (
    choice.delta?.content ||
    choice.message?.content ||
    choice.text ||
    ""
  );
}

/* -------------------------------------------------------------------------- */
/* API handlers                                                               */
/* -------------------------------------------------------------------------- */

async function handleConfig(req, res) {
  const baseUrl = normalizeBase(process.env.AI_BASE_URL || "");
  const model = String(process.env.AI_MODEL || "");
  const provider = process.env.AI_PROVIDER || "none";
  sendJson(res, 200, {
    provider,
    baseUrl,
    model,
    timeout: Number(process.env.REQUEST_TIMEOUT) || 60000,
    hasKey: Boolean(process.env.AI_API_KEY),
    configured: provider !== "none" && Boolean(baseUrl) && Boolean(model),
  });
}

async function handleHealth(req, res) {
  sendJson(res, 200, {
    status: "ok",
    uptime: Math.round(process.uptime()),
    providerConfigured: Boolean(process.env.AI_BASE_URL && process.env.AI_MODEL),
  });
}

async function handleChat(req, res) {
  let body;
  try {
    body = await readBody(req);
  } catch (err) {
    sendJson(res, 400, { error: err.message });
    return;
  }

  const { provider, baseUrl, model, apiKey, timeout } = resolveProviderConfig(body);

  if (provider === "none" || !baseUrl || !model) {
    sendJson(res, 400, {
      error:
        "No AI model configured. Connect a local model or configure an online endpoint in Settings.",
    });
    return;
  }

  const messages = Array.isArray(body.messages) ? body.messages : [];
  if (!messages.length) {
    sendJson(res, 400, { error: "At least one message is required." });
    return;
  }

  const wantsStream = Boolean(body.stream);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  let closed = false;
  req.on("close", () => {
    closed = true;
    controller.abort();
  });

  let upstream;
  try {
    upstream = await fetch(chatEndpoint(baseUrl), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model,
        messages: messages.map((m) => ({ role: m.role, content: String(m.content ?? "") })),
        stream: wantsStream,
      }),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (closed) return;
    const message =
      err?.name === "AbortError"
        ? `The AI endpoint did not respond within ${Math.round(timeout / 1000)}s.`
        : `Could not reach the AI endpoint: ${err?.message || "network error"}`;
    sendJson(res, 502, { error: message });
    return;
  }

  if (!upstream.ok) {
    clearTimeout(timer);
    let detail = "";
    try {
      detail = await upstream.text();
      try {
        const parsed = JSON.parse(detail);
        detail = parsed.error?.message || parsed.error || detail;
      } catch {
        /* keep raw */
      }
    } catch {
      /* ignore */
    }
    sendJson(res, 502, {
      error: `AI endpoint returned ${upstream.status}. ${String(detail).slice(0, 300)}`.trim(),
    });
    return;
  }

  const contentType = upstream.headers.get("content-type") || "";

  if (!wantsStream || !contentType.includes("text/event-stream")) {
    clearTimeout(timer);
    try {
      const text = await upstream.text();
      let content = "";
      let usedModel = model;
      try {
        const data = JSON.parse(text);
        const choice = data.choices?.[0];
        content = choice?.message?.content || choice?.text || data.response || data.content || "";
        usedModel = data.model || model;
      } catch {
        content = text;
      }
      if (!content) {
        sendJson(res, 502, { error: "The AI endpoint returned an empty response." });
        return;
      }
      if (!wantsStream) {
        sendJson(res, 200, { content, model: usedModel });
        return;
      }
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      });
      writeSse(res, { delta: content });
      writeSse(res, { done: true });
      res.end();
      return;
    } catch (err) {
      if (!closed) sendJson(res, 502, { error: `Failed to read AI response: ${err.message}` });
      return;
    }
  }

  // Streaming SSE passthrough, normalized to our own event format.
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });

  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        try {
          const event = JSON.parse(payload);
          const delta = extractDelta(event);
          if (delta) writeSse(res, { delta });
          if (event.error) {
            writeSse(res, { error: event.error?.message || "AI stream error" });
          }
        } catch {
          /* skip malformed chunk */
        }
      }
    }
    writeSse(res, { done: true });
  } catch (err) {
    if (!closed) writeSse(res, { error: `AI stream failed: ${err.message}` });
  } finally {
    clearTimeout(timer);
    if (!closed) res.end();
  }
}

/* -------------------------------------------------------------------------- */
/* Static files                                                               */
/* -------------------------------------------------------------------------- */

async function handleStatic(req, res, urlPath) {
  const filePath = await resolveStaticPath(urlPath);

  if (filePath) {
    try {
      const data = await readFileCb(filePath);
      const ext = extname(filePath);
      const isCode = [".html", ".js", ".mjs", ".css", ".webmanifest"].includes(ext);
      res.writeHead(200, {
        "Content-Type": MIME[ext] || "application/octet-stream",
        "Content-Length": data.length,
        "Cache-Control": isCode ? "no-cache, must-revalidate" : "public, max-age=86400",
      });
      res.end(data);
      return;
    } catch {
      /* fall through */
    }
  }

  // SPA fallback for navigation requests.
  const distIndex = join(distDir, "index.html");
  const indexPath =
    preferDist && (await exists(distIndex)) ? distIndex : join(root, "index.html");
  try {
    const data = await readFileCb(indexPath);
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Length": data.length,
      "Cache-Control": "no-cache",
    });
    res.end(data);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
  }
}

/* -------------------------------------------------------------------------- */
/* Local inference API                                                        */
/* -------------------------------------------------------------------------- */

async function handleLocalStatus(req, res) {
  const config = await readLocalConfig();
  sendJson(res, 200, { ...getLocalStatus(), config });
}

async function handleLocalModels(req, res) {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const contextSize = Number(url.searchParams.get("contextSize")) || 2048;
  const models = await listModels({ contextSize });
  sendJson(res, 200, { models, modelsDir: getLocalStatus().modelsDir });
}

async function handleLocalCatalog(req, res) {
  sendJson(res, 200, { catalog: MODEL_CATALOG });
}

async function handleLocalLoad(req, res) {
  let body;
  try {
    body = await readBody(req);
  } catch (err) {
    sendJson(res, 400, { error: err.message });
    return;
  }
  try {
    const status = await loadModel({
      modelId: body.modelId,
      contextSize: body.contextSize,
      threads: body.threads,
    });
    sendJson(res, 200, status);
  } catch (err) {
    sendJson(res, 400, { error: err.message, code: err.code || "LOAD_FAILED" });
  }
}

async function handleLocalUnload(req, res) {
  try {
    const status = await unloadModel();
    sendJson(res, 200, status);
  } catch (err) {
    sendJson(res, 400, { error: err.message, code: err.code || "UNLOAD_FAILED" });
  }
}

async function handleLocalCancel(req, res) {
  const cancelled = cancelGeneration();
  sendJson(res, 200, { cancelled });
}

function writeSseEvent(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

async function handleLocalChat(req, res) {
  let body;
  try {
    body = await readBody(req);
  } catch (err) {
    sendJson(res, 400, { error: err.message });
    return;
  }

  const messages = Array.isArray(body.messages) ? body.messages : [];
  if (!messages.length) {
    sendJson(res, 400, { error: "At least one message is required." });
    return;
  }

  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });

  const controller = new AbortController();
  let closed = false;
  req.on("close", () => {
    closed = true;
    controller.abort();
  });

  try {
    const result = await generateLocal({
      messages,
      modelId: body.modelId,
      options: body.options || {},
      signal: controller.signal,
      onStatus: (status) => {
        if (!closed) writeSseEvent(res, { type: "status", ...status });
      },
      onToken: (delta) => {
        if (!closed) writeSseEvent(res, { type: "delta", delta });
      },
    });
    if (!closed) {
      writeSseEvent(res, {
        type: "done",
        model: result.model,
        stats: result.stats || null,
        cancelled: Boolean(result.cancelled),
      });
    }
  } catch (err) {
    if (!closed) {
      writeSseEvent(res, {
        type: "error",
        error: err?.message || "Local generation failed.",
        code: err?.code || "GENERATION_FAILED",
      });
    }
  } finally {
    if (!closed) res.end();
  }
}

async function handleLocalDownload(req, res) {
  let body;
  try {
    body = await readBody(req);
  } catch (err) {
    sendJson(res, 400, { error: err.message });
    return;
  }

  try {
    let url = body.url;
    let filename = body.filename;
    if (body.id) {
      const entry = getCatalogEntry(body.id);
      if (!entry) {
        sendJson(res, 404, { error: "Unknown catalog model." });
        return;
      }
      url = entry.url;
      filename = entry.id;
    }
    if (!url) {
      sendJson(res, 400, { error: "A catalog id or download URL is required." });
      return;
    }
    const state = await startDownload({ id: body.id, url, filename });
    sendJson(res, 202, state);
  } catch (err) {
    sendJson(res, 400, { error: err.message });
  }
}

async function handleLocalDownloadProgress(req, res) {
  sendJson(res, 200, { download: getDownloadState() });
}

async function handleLocalDownloadCancel(req, res) {
  const cancelled = cancelDownload();
  sendJson(res, 200, { cancelled });
}

async function handleLocalDelete(req, res) {
  let body;
  try {
    body = await readBody(req);
  } catch (err) {
    sendJson(res, 400, { error: err.message });
    return;
  }
  try {
    const status = getLocalStatus();
    await deleteModel(body.id, { loadedId: status.modelId });
    sendJson(res, 200, { deleted: true, id: body.id });
  } catch (err) {
    sendJson(res, 400, { error: err.message });
  }
}

async function handleLocalImport(req, res) {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const filename = url.searchParams.get("filename") || `imported-${Date.now()}.gguf`;
  try {
    const model = await importModelFromStream(req, { filename });
    sendJson(res, 201, { imported: true, model });
  } catch (err) {
    sendJson(res, 400, { error: err.message });
  }
}

async function handleLocalConfig(req, res) {
  if (req.method === "GET") {
    sendJson(res, 200, await readLocalConfig());
    return;
  }
  let body;
  try {
    body = await readBody(req);
  } catch (err) {
    sendJson(res, 400, { error: err.message });
    return;
  }
  const patch = {};
  if (typeof body.modelId === "string" || body.modelId === null) patch.modelId = body.modelId;
  if (body.contextSize != null) patch.contextSize = Number(body.contextSize);
  if (body.threads != null) patch.threads = Number(body.threads);
  if (body.autoLoad != null) patch.autoLoad = Boolean(body.autoLoad);
  sendJson(res, 200, await writeLocalConfig(patch));
}

/* -------------------------------------------------------------------------- */
/* Server                                                                     */
/* -------------------------------------------------------------------------- */

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const path = url.pathname;

  try {
    if (path === "/api/health") return await handleHealth(req, res);
    if (path === "/api/config") return await handleConfig(req, res);
    if (path === "/api/chat" && req.method === "POST") return await handleChat(req, res);

    if (path === "/api/local/status" && req.method === "GET") return await handleLocalStatus(req, res);
    if (path === "/api/local/models" && req.method === "GET") return await handleLocalModels(req, res);
    if (path === "/api/local/models/delete" && req.method === "POST") return await handleLocalDelete(req, res);
    if (path === "/api/local/catalog" && req.method === "GET") return await handleLocalCatalog(req, res);
    if (path === "/api/local/load" && req.method === "POST") return await handleLocalLoad(req, res);
    if (path === "/api/local/unload" && req.method === "POST") return await handleLocalUnload(req, res);
    if (path === "/api/local/cancel" && req.method === "POST") return await handleLocalCancel(req, res);
    if (path === "/api/local/chat" && req.method === "POST") return await handleLocalChat(req, res);
    if (path === "/api/local/download" && req.method === "POST") return await handleLocalDownload(req, res);
    if (path === "/api/local/download" && req.method === "GET") return await handleLocalDownloadProgress(req, res);
    if (path === "/api/local/download/cancel" && req.method === "POST") return await handleLocalDownloadCancel(req, res);
    if (path === "/api/local/download/clear" && req.method === "POST") {
      await clearDownloadState();
      sendJson(res, 200, { cleared: true });
      return;
    }
    if (path === "/api/local/import" && req.method === "POST") return await handleLocalImport(req, res);
    if (path === "/api/local/config") return await handleLocalConfig(req, res);

    if (path.startsWith("/api/")) {
      sendJson(res, 404, { error: "Unknown API route" });
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Method not allowed");
      return;
    }
    await handleStatic(req, res, path);
  } catch (err) {
    console.error("Request error:", err);
    if (!res.headersSent) sendJson(res, 500, { error: "Internal server error" });
    else res.end();
  }
});

server.listen(PORT, HOST, () => {
  console.log(`RAJ AI running at http://${HOST}:${PORT}`);
  initEngine()
    .then((status) => {
      if (status.runtime === "available") {
        console.log(
          `Local inference runtime ready (llama.cpp backend: ${status.backend || "cpu"}).`
        );
      } else {
        console.log(
          `Local inference runtime unavailable: ${status.runtimeError || "unknown reason"}`
        );
      }
    })
    .catch((err) => console.log(`Local inference init failed: ${err.message}`));
});
