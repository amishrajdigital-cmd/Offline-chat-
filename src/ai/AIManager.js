import { providerRegistry } from "./ProviderRegistry.js";
import { NoProviderError, AIError, CancelledError } from "./errors.js";
import { normalizeBaseUrl } from "../utils/validation.js";
import { logger } from "../utils/logger.js";

export class AIManager {
  constructor(config = {}) {
    this.config = config;
    this.provider = null;
    this.rebuild();
  }

  setConfig(config) {
    this.config = { ...config };
    this.rebuild();
  }

  rebuild() {
    const { provider } = this.config;
    this.provider = providerRegistry.create(provider, this.config);
  }

  isConfigured() {
    if (!this.provider) return false;
    return this.provider.isConfigured();
  }

  getModelInfo() {
    if (!this.provider) return { provider: "none", model: null };
    return this.provider.getModelInfo();
  }

  assertLocalIsolation() {
    if (this.config.provider === "local" && this.provider?.name !== "local") {
      throw new AIError(
        "Local provider is misconfigured. Refusing to fall back to a remote endpoint.",
        "LOCAL_ISOLATION_VIOLATION"
      );
    }
  }

  async generate(messages, { onToken, onStatus, signal } = {}) {
    if (!this.provider) throw new NoProviderError();
    this.provider.assertConfigured();
    this.assertLocalIsolation();
    logger.debug("Generating with", this.getModelInfo());
    try {
      return await this.provider.streamResponse(messages, {
        onToken,
        onStatus,
        stream: Boolean(this.config.streaming),
        signal,
      });
    } catch (err) {
      if (err instanceof NoProviderError || err instanceof CancelledError) throw err;
      if (err instanceof AIError) throw err;
      throw new AIError(err?.message || "AI generation failed", "GENERATION_FAILED");
    }
  }

  async checkConnection() {
    if (!this.provider) {
      return { connected: false, reason: "No provider configured" };
    }
    try {
      return await this.provider.checkConnection();
    } catch (err) {
      return { connected: false, reason: err?.message || "Connection check failed" };
    }
  }

  cancel() {
    if (this.provider) this.provider.cancelGeneration();
  }

  static isValidConfig(config) {
    if (!config) return false;
    if (config.provider === "local") {
      return Boolean(config.modelId || config.model);
    }
    if (config.provider !== "remote") return false;
    if (!normalizeBaseUrl(config.baseUrl)) return false;
    if (!config.model) return false;
    return true;
  }
}

export default AIManager;
