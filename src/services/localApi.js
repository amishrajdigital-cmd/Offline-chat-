import { apiUrl } from "./apiBase.js";

async function readJson(response) {
  const text = await response.text();
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return { error: text || "Invalid server response" };
  }
}

async function request(path, options = {}) {
  const res = await fetch(apiUrl(path), options);
  const data = await readJson(res);
  if (!res.ok) {
    const error = new Error(data.error || `Request failed (${res.status})`);
    error.code = data.code;
    error.status = res.status;
    throw error;
  }
  return data;
}

function jsonBody(body) {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  };
}

export function getLocalStatus() {
  return request("/api/local/status");
}

export function listLocalModels(contextSize = 2048) {
  return request(`/api/local/models?contextSize=${encodeURIComponent(contextSize)}`);
}

export function getLocalCatalog() {
  return request("/api/local/catalog");
}

export function loadLocalModel({ modelId, contextSize, threads }) {
  return request("/api/local/load", jsonBody({ modelId, contextSize, threads }));
}

export function unloadLocalModel() {
  return request("/api/local/unload", jsonBody());
}

export function cancelLocalGeneration() {
  return request("/api/local/cancel", jsonBody()).catch(() => ({ cancelled: false }));
}

export function deleteLocalModel(id) {
  return request("/api/local/models/delete", jsonBody({ id }));
}

export function startModelDownload({ id, url, filename }) {
  return request("/api/local/download", jsonBody({ id, url, filename }));
}

export function getDownloadProgress() {
  return request("/api/local/download");
}

export function cancelModelDownload() {
  return request("/api/local/download/cancel", jsonBody());
}

export function clearDownloadState() {
  return request("/api/local/download/clear", jsonBody());
}

export function saveLocalConfig(patch) {
  return request("/api/local/config", jsonBody(patch));
}

export function getLocalConfig() {
  return request("/api/local/config");
}

export async function importLocalModel(file) {
  const res = await fetch(apiUrl(`/api/local/import?filename=${encodeURIComponent(file.name)}`), {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: file,
  });
  const data = await readJson(res);
  if (!res.ok) throw new Error(data.error || `Import failed (${res.status})`);
  return data;
}

function parseSseLine(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith("data:")) return null;
  const payload = trimmed.slice(5).trim();
  if (!payload) return null;
  try {
    return JSON.parse(payload);
  } catch {
    return null;
  }
}

/**
 * Stream a local inference request. The server performs real llama.cpp
 * inference; this function only transports tokens.
 */
export async function sendLocalChat({
  messages,
  modelId,
  options = {},
  signal,
  onToken,
  onStatus,
}) {
  const res = await fetch(apiUrl("/api/local/chat"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages, modelId, options }),
    signal,
  });

  if (!res.ok) {
    const data = await readJson(res);
    const error = new Error(data.error || `Local inference failed (${res.status})`);
    error.code = data.code;
    throw error;
  }

  if (!res.body) throw new Error("Streaming is not supported by this browser.");

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";
  let meta = null;
  let streamError = null;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const event = parseSseLine(line);
      if (!event) continue;
      if (event.type === "status") {
        onStatus?.(event);
      } else if (event.type === "delta") {
        content += event.delta;
        onToken?.(event.delta);
      } else if (event.type === "done") {
        meta = event;
      } else if (event.type === "error") {
        streamError = event;
      }
    }
    if (streamError) break;
  }

  if (streamError) {
    const error = new Error(streamError.error || "Local generation failed.");
    error.code = streamError.code;
    throw error;
  }

  return { content, model: meta?.model || modelId, stats: meta?.stats || null, cancelled: meta?.cancelled };
}
