import { apiUrl } from "./apiBase.js";

const CONFIG_TIMEOUT = 5000;

async function readJson(response) {
  const text = await response.text();
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return { error: text || "Invalid server response" };
  }
}

export async function getServerConfig() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CONFIG_TIMEOUT);
  try {
    const res = await fetch(apiUrl("/api/config"), { signal: controller.signal });
    if (!res.ok) throw new Error(`Config request failed (${res.status})`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function checkHealth() {
  try {
    const res = await fetch(apiUrl("/api/health"), { method: "GET" });
    if (!res.ok) return { ok: false };
    return { ok: true, ...(await res.json()) };
  } catch {
    return { ok: false };
  }
}

function parseSseLine(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith("data:")) return null;
  const payload = trimmed.slice(5).trim();
  if (!payload || payload === "[DONE]") return null;
  try {
    return JSON.parse(payload);
  } catch {
    return null;
  }
}

/**
 * Send a chat request through the server proxy.
 * The server holds the API key; the client never sees it.
 */
export async function sendChat({
  messages,
  provider = "remote",
  baseUrl = "",
  model = "",
  timeout = 60000,
  stream = true,
  signal,
  onToken,
}) {
  const res = await fetch(apiUrl("/api/chat"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages, provider, baseUrl, model, timeout, stream }),
    signal,
  });

  if (!res.ok) {
    const data = await readJson(res);
    throw new Error(data.error || `AI request failed (${res.status})`);
  }

  const contentType = res.headers.get("content-type") || "";

  if (!stream || !res.body || !contentType.includes("text/event-stream")) {
    const data = await readJson(res);
    if (data.error) throw new Error(data.error);
    const content = data.content ?? data.message ?? "";
    if (content && onToken) onToken(content);
    return { content, model: data.model || model };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let full = "";
  let upstreamError = null;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const event = parseSseLine(line);
      if (!event) continue;
      if (event.error) {
        upstreamError = event.error;
        break;
      }
      if (event.delta) {
        full += event.delta;
        if (onToken) onToken(event.delta);
      }
      if (event.done) break;
    }
    if (upstreamError) break;
  }

  if (upstreamError) throw new Error(upstreamError);
  return { content: full, model };
}
