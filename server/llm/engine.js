import os from "node:os";
import { findModel, fileIdFromName, modelsDir, systemMemory } from "./models.js";
import { readLocalConfig, writeLocalConfig } from "./config.js";

const MAX_CONTEXT = 8192;
const MIN_CONTEXT = 256;
const DEFAULT_MAX_TOKENS = 512;

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function normalizeThreads(value) {
  const cpus = Math.max(1, os.cpus().length);
  const fallback = Math.max(1, Math.min(4, cpus - 1));
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return clamp(Math.floor(n), 1, Math.min(8, cpus));
}

function normalizeContext(value, modelInfo) {
  const modelMax = Number(modelInfo?.contextLength) || MAX_CONTEXT;
  const max = clamp(modelMax, MIN_CONTEXT, MAX_CONTEXT);
  const n = Number(value);
  if (!Number.isFinite(n)) return Math.min(2048, max);
  return clamp(Math.floor(n), MIN_CONTEXT, max);
}

function errWithCode(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

const state = {
  runtime: "unavailable",
  runtimeError: null,
  backend: null,
  version: null,
  status: "idle",
  modelId: null,
  contextSize: null,
  threads: null,
  error: null,
  loadedAt: null,
  loadMs: null,
  modelInfo: null,
  lastStats: null,
};

let runtimePromise = null;
let llama = null;
let model = null;
let context = null;
let activeController = null;
let busy = false;

function resetLoaded() {
  try {
    context?.dispose?.();
  } catch {
    /* ignore */
  }
  try {
    model?.dispose?.();
  } catch {
    /* ignore */
  }
  context = null;
  model = null;
  state.status = "idle";
  state.modelId = null;
  state.contextSize = null;
  state.threads = null;
  state.loadedAt = null;
  state.loadMs = null;
  state.modelInfo = null;
  state.error = null;
}

export async function ensureRuntime() {
  if (runtimePromise) return runtimePromise;
  runtimePromise = (async () => {
    try {
      const mod = await import("node-llama-cpp");
      const gpuEnv = String(process.env.RAJ_LLM_GPU || "").toLowerCase();
      const gpu = gpuEnv === "cpu" || gpuEnv === "false" || gpuEnv === "0" ? false : "auto";
      llama = await mod.getLlama({ gpu });
      state.runtime = "available";
      state.runtimeError = null;
      state.backend = llama.gpu || "cpu";
      state.version =
        llama.llamaCppRelease?.release ||
        llama.llamaCppRelease?.version ||
        llama.buildType ||
        "unknown";
      return mod;
    } catch (err) {
      state.runtime = "unavailable";
      state.runtimeError = err?.message || "node-llama-cpp is not installed";
      runtimePromise = null;
      throw err;
    }
  })();
  return runtimePromise;
}

export function getStatus() {
  return {
    runtime: state.runtime,
    runtimeError: state.runtimeError,
    backend: state.backend,
    version: state.version,
    status: state.status,
    busy,
    modelId: state.modelId,
    contextSize: state.contextSize,
    threads: state.threads,
    error: state.error,
    loadedAt: state.loadedAt,
    loadMs: state.loadMs,
    model: state.modelInfo,
    lastStats: state.lastStats,
    modelsDir: modelsDir(),
    memory: systemMemory(),
  };
}

export async function loadModel({ modelId, contextSize, threads } = {}) {
  if (busy) throw errWithCode("A response is being generated. Stop it before loading a model.", "BUSY");
  if (!modelId) throw errWithCode("A model id is required.", "NO_MODEL");

  const id = fileIdFromName(modelId);
  const wantedContext = contextSize;
  const wantedThreads = normalizeThreads(threads);

  if (
    state.status === "ready" &&
    state.modelId === id &&
    state.contextSize === normalizeContext(wantedContext, state.modelInfo) &&
    state.threads === wantedThreads
  ) {
    return getStatus();
  }

  await ensureRuntime();
  resetLoaded();

  const info = await findModel(id, { contextSize: wantedContext });
  if (!info) throw errWithCode(`Model "${id}" is not installed.`, "MODEL_NOT_FOUND");
  if (!info.valid) throw errWithCode(info.error || "Model file is invalid.", "INVALID_MODEL");
  if (!info.compatible) {
    throw errWithCode(info.issues.join(" ") || "Model is not compatible with this device.", "INCOMPATIBLE_MODEL");
  }

  const ctxSize = normalizeContext(wantedContext, info);
  const nThreads = wantedThreads;

  state.status = "loading";
  state.error = null;
  state.modelId = id;
  state.contextSize = ctxSize;
  state.threads = nThreads;
  state.modelInfo = info;

  const started = Date.now();
  try {
    model = await llama.loadModel({
      modelPath: info.path,
      useMmap: true,
    });
    context = await model.createContext({
      contextSize: ctxSize,
      threads: nThreads,
      batchSize: 128,
      sequences: 1,
    });
    state.status = "ready";
    state.loadMs = Date.now() - started;
    state.loadedAt = Date.now();
    state.modelInfo = {
      ...info,
      loadedSize: model.size,
      memoryUsage: model.memoryUsage,
      gpuLayers: model.gpuLayers,
      useMmap: model.useMmap,
    };
    await writeLocalConfig({ modelId: id, contextSize: ctxSize, threads: nThreads });
    return getStatus();
  } catch (err) {
    resetLoaded();
    state.status = "error";
    state.error = `Failed to load model: ${err?.message || err}`;
    throw errWithCode(state.error, "LOAD_FAILED");
  }
}

export async function unloadModel() {
  if (busy) throw errWithCode("Cannot unload while generating.", "BUSY");
  resetLoaded();
  return getStatus();
}

function buildConversation(messages) {
  const system = [];
  const turns = [];
  for (const message of messages || []) {
    const role = message?.role;
    const text = String(message?.content ?? "").trim();
    if (!text) continue;
    if (role === "system") system.push(text);
    else if (role === "user" || role === "assistant") turns.push({ role, text });
  }

  const last = turns.pop();
  if (!last || last.role !== "user") {
    throw errWithCode("The last message must be from the user.", "INVALID_MESSAGES");
  }

  const history = [];
  for (const turn of turns) {
    const type = turn.role === "user" ? "user" : "model";
    const prev = history[history.length - 1];
    if (prev && prev.type === type) {
      if (type === "model") prev.response[0] += `\n${turn.text}`;
      else prev.text += `\n${turn.text}`;
    } else if (type === "model") {
      history.push({ type: "model", response: [turn.text] });
    } else {
      history.push({ type: "user", text: turn.text });
    }
  }

  return { systemPrompt: system.join("\n\n"), history, prompt: last.text };
}

export async function generate({ messages, options = {}, modelId, onToken, onStatus, signal }) {
  if (busy) throw errWithCode("Another response is already being generated.", "BUSY");

  if (state.status !== "ready" || (modelId && state.modelId !== fileIdFromName(modelId))) {
    const target = modelId || state.modelId;
    if (!target) throw errWithCode("No local model is selected.", "NO_MODEL");
    onStatus?.({ status: "loading", modelId: fileIdFromName(target) });
    await loadModel({
      modelId: target,
      contextSize: options.contextSize,
      threads: options.threads,
    });
  }

  const { LlamaChatSession } = await import("node-llama-cpp");
  const conversation = buildConversation(messages);
  const ctxSize = state.contextSize;

  busy = true;
  state.status = "generating";
  activeController = new AbortController();
  if (signal) {
    if (signal.aborted) activeController.abort();
    else signal.addEventListener("abort", () => activeController.abort(), { once: true });
  }

  let sequence = null;
  const startedAt = Date.now();
  let content = "";
  let tokenCount = 0;

  onStatus?.({
    status: "generating",
    modelId: state.modelId,
    contextSize: ctxSize,
    threads: state.threads,
  });

  try {
    sequence = context.getSequence();
    const session = new LlamaChatSession({
      contextSequence: sequence,
      ...(conversation.systemPrompt ? { systemPrompt: conversation.systemPrompt } : {}),
    });
    if (conversation.history.length) session.setChatHistory(conversation.history);

    const maxTokens = clamp(
      Number(options.maxTokens) || DEFAULT_MAX_TOKENS,
      1,
      Math.max(1, ctxSize - 64)
    );

    const result = await session.prompt(conversation.prompt, {
      maxTokens,
      temperature: Number.isFinite(Number(options.temperature))
        ? Number(options.temperature)
        : 0.7,
      topP: Number.isFinite(Number(options.topP)) ? Number(options.topP) : 0.9,
      repeatPenalty: { penalty: 1.1, frequencyPenalty: 0.1, presencePenalty: 0 },
      signal: activeController.signal,
      onToken: (tokens) => {
        tokenCount += tokens.length;
      },
      onTextChunk: (chunk) => {
        if (!chunk) return;
        content += chunk;
        onToken?.(chunk);
      },
    });

    if (!result || !String(result).trim()) {
      throw errWithCode("The model produced no output.", "EMPTY_RESPONSE");
    }

    const ms = Date.now() - startedAt;
    state.lastStats = {
      tokens: tokenCount,
      ms,
      tokensPerSecond: tokenCount ? Math.round((tokenCount / (ms / 1000)) * 10) / 10 : null,
    };
    return { content: String(result), model: state.modelId, stats: state.lastStats };
  } catch (err) {
    if (err?.name === "AbortError" || activeController?.signal.aborted) {
      if (content) {
        return { content, model: state.modelId, cancelled: true };
      }
      throw errWithCode("Generation stopped.", "CANCELLED");
    }
    throw errWithCode(err?.message || "Local generation failed.", err?.code || "GENERATION_FAILED");
  } finally {
    busy = false;
    state.status = model ? "ready" : "idle";
    activeController = null;
    try {
      sequence?.dispose?.();
    } catch {
      /* ignore */
    }
  }
}

export function cancelGeneration() {
  if (activeController) {
    activeController.abort();
    return true;
  }
  return false;
}

export async function initEngine() {
  const config = await readLocalConfig();
  try {
    await ensureRuntime();
  } catch {
    return getStatus();
  }
  if (config.autoLoad && config.modelId) {
    loadModel({
      modelId: config.modelId,
      contextSize: config.contextSize,
      threads: config.threads,
    }).catch(() => {
      /* surfaced via status */
    });
  }
  return getStatus();
}

export async function shutdownEngine() {
  try {
    cancelGeneration();
    resetLoaded();
    await llama?.dispose?.();
  } catch {
    /* ignore */
  }
  llama = null;
  runtimePromise = null;
  state.runtime = "unavailable";
}

export function isReady() {
  return state.status === "ready" || state.status === "generating";
}

export { normalizeThreads, normalizeContext, buildConversation };
