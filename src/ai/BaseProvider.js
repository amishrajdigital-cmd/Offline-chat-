import { AIError, NoProviderError } from "./errors.js";
import { normalizeBaseUrl } from "../utils/validation.js";

export class BaseProvider {
  constructor(config = {}) {
    this.config = config;
    this.name = "base";
  }

  isConfigured() {
    return Boolean(normalizeBaseUrl(this.config.baseUrl) && this.config.model);
  }

  assertConfigured() {
    if (!this.isConfigured()) throw new NoProviderError();
  }

  async generateResponse() {
    throw new AIError("generateResponse() not implemented", "NOT_IMPLEMENTED");
  }

  async streamResponse() {
    throw new AIError("streamResponse() not implemented", "NOT_IMPLEMENTED");
  }

  async checkConnection() {
    throw new AIError("checkConnection() not implemented", "NOT_IMPLEMENTED");
  }

  getModelInfo() {
    return {
      provider: this.name,
      model: this.config.model || null,
      baseUrl: this.config.baseUrl || null,
      streaming: Boolean(this.config.streaming),
    };
  }

  cancelGeneration() {
    /* overridden by providers that support cancellation */
  }
}
