import { BaseProvider } from "./BaseProvider.js";
import { AIError, CancelledError } from "./errors.js";
import { createInferenceEngine } from "./inference/index.js";
import { fileIdFromName } from "../utils/helpers.js";

/**
 * LocalProvider performs inference with a real llama.cpp runtime (via
 * node-llama-cpp on the server, or a llama.cpp server on Android).
 *
 * It never falls back to a remote API: if the local engine is unavailable the
 * request fails with a clear error instead of silently using the internet.
 */
export class LocalProvider extends BaseProvider {
  constructor(config = {}) {
    super({ ...config, provider: "local" });
    this.name = "local";
    this.controller = null;
    this.engine = config.engine || createInferenceEngine(config);
  }

  get modelId() {
    return fileIdFromName(this.config.modelId || this.config.model || "");
  }

  isConfigured() {
    return Boolean(this.modelId);
  }

  buildMessages(messages) {
    return (messages || [])
      .filter((m) => m && (m.role === "user" || m.role === "assistant" || m.role === "system"))
      .map((m) => ({ role: m.role, content: String(m.content ?? "") }));
  }

  options() {
    return {
      contextSize: Number(this.config.contextSize) || 2048,
      threads: Number(this.config.threads) || undefined,
      maxTokens: Number(this.config.maxTokens) || 512,
      temperature: Number.isFinite(Number(this.config.temperature))
        ? Number(this.config.temperature)
        : 0.7,
      topP: Number.isFinite(Number(this.config.topP)) ? Number(this.config.topP) : 0.9,
      topK: Number(this.config.topK) || 40,
    };
  }

  async generateResponse(messages) {
    const { content } = await this.engine.chat({
      messages: this.buildMessages(messages),
      modelId: this.modelId,
      options: { ...this.options(), stream: false },
    });
    return { content, model: this.modelId };
  }

  async streamResponse(messages, { onToken, onStatus, signal } = {}) {
    this.assertConfigured();
    const controller = new AbortController();
    this.controller = controller;
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener("abort", () => controller.abort(), { once: true });
    }

    try {
      const result = await this.engine.chat({
        messages: this.buildMessages(messages),
        modelId: this.modelId,
        options: this.options(),
        signal: controller.signal,
        onToken,
        onStatus,
      });
      return { content: result.content, model: result.model, stats: result.stats };
    } catch (err) {
      if (err?.name === "AbortError" || controller.signal.aborted) {
        throw new CancelledError();
      }
      throw new AIError(
        err?.message || "Local inference failed",
        err?.code || "LOCAL_INFERENCE_FAILED",
        err?.status || 0
      );
    } finally {
      this.controller = null;
    }
  }

  async checkConnection() {
    try {
      const status = await this.engine.getStatus();
      const loadedId = status.modelId;
      const selected = this.modelId;
      const loaded = status.status === "ready" || status.status === "generating";

      if (status.runtime !== "available") {
        return {
          connected: false,
          runtime: status.runtime,
          reason: status.runtimeError || "llama.cpp runtime is not available",
        };
      }
      if (status.status === "loading") {
        return { connected: false, runtime: status.runtime, reason: "Model is loading" };
      }
      if (!loaded) {
        return {
          connected: false,
          runtime: status.runtime,
          reason: selected ? "Model is not loaded yet" : "No local model selected",
        };
      }
      if (selected && loadedId && selected !== loadedId) {
        return {
          connected: false,
          runtime: status.runtime,
          reason: `Loaded model (${loadedId}) differs from selection (${selected})`,
        };
      }
      return {
        connected: true,
        runtime: status.runtime,
        backend: status.backend,
        modelId: loadedId,
        contextSize: status.contextSize,
        threads: status.threads,
        stats: status.lastStats,
      };
    } catch (err) {
      return { connected: false, reason: err?.message || "Local engine is unreachable" };
    }
  }

  getModelInfo() {
    return {
      provider: "local",
      model: this.modelId || null,
      modelId: this.modelId || null,
      runtime: "llama.cpp",
      engine: this.engine?.name || "http",
      contextSize: this.options().contextSize,
      threads: this.options().threads || null,
      streaming: true,
      local: true,
    };
  }

  cancelGeneration() {
    if (this.controller) this.controller.abort();
    Promise.resolve(this.engine?.cancel?.()).catch(() => {});
  }
}
