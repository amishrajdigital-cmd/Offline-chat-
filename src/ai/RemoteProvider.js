import { BaseProvider } from "./BaseProvider.js";
import { sendChat, getServerConfig } from "../services/api.js";
import { AIError, CancelledError } from "./errors.js";
import { normalizeBaseUrl, isValidTimeout } from "../utils/validation.js";

/**
 * RemoteProvider talks to an [OI]-compatible chat completions endpoint
 * through the RAJ AI server proxy, so the API key never reaches the browser.
 */
export class RemoteProvider extends BaseProvider {
  constructor(config = {}) {
    super(config);
    this.name = config.provider === "local" ? "local" : "remote";
    this.controller = null;
  }

  buildMessages(messages) {
    return (messages || [])
      .filter((m) => m && (m.role === "user" || m.role === "assistant" || m.role === "system"))
      .map((m) => ({ role: m.role, content: String(m.content ?? "") }));
  }

  async generateResponse(messages) {
    return this.streamResponse(messages, { onToken: null, stream: false });
  }

  async streamResponse(messages, { onToken, stream = true, signal } = {}) {
    this.assertConfigured();
    const controller = new AbortController();
    this.controller = controller;
    if (signal) signal.addEventListener("abort", () => controller.abort(), { once: true });

    const timeout = isValidTimeout(this.config.timeout) ? Number(this.config.timeout) : 60000;
    const timer = setTimeout(() => controller.abort(), timeout);

    try {
      const { content } = await sendChat({
        messages: this.buildMessages(messages),
        provider: this.name,
        baseUrl: normalizeBaseUrl(this.config.baseUrl),
        model: this.config.model,
        timeout,
        stream: Boolean(stream && this.config.streaming),
        signal: controller.signal,
        onToken,
      });
      return { content, model: this.config.model };
    } catch (err) {
      if (err?.name === "AbortError") {
        if (signal?.aborted) throw new CancelledError();
        throw new AIError(
          `The AI request timed out after ${Math.round(timeout / 1000)}s.`,
          "TIMEOUT",
          0
        );
      }
      throw new AIError(err?.message || "AI request failed", "REQUEST_FAILED", err?.status || 0);
    } finally {
      clearTimeout(timer);
      this.controller = null;
    }
  }

  async checkConnection() {
    try {
      const config = await getServerConfig();
      const reachable = Boolean(config.baseUrl) || Boolean(this.config.baseUrl);
      return {
        connected: reachable && (config.provider !== "none" || this.isConfigured()),
        serverConfigured: Boolean(config.configured),
        hasKey: Boolean(config.hasKey),
        model: this.config.model || config.model || null,
      };
    } catch {
      return { connected: false, serverConfigured: false, hasKey: false };
    }
  }

  cancelGeneration() {
    if (this.controller) this.controller.abort();
  }
}
