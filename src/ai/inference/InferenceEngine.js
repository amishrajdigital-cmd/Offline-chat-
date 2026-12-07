/**
 * InferenceEngine — the boundary between the chat application and a local
 * inference runtime.
 *
 * Two implementations exist:
 *  - HttpInferenceEngine   → the Node/llama.cpp server over `/api/local/*`
 *  - NativeInferenceEngine → the Android Capacitor plugin (llama.cpp via JNI)
 *
 * Both expose the same small surface so LocalProvider never needs to know
 * where inference runs. Remote AI is a separate provider and is never used as
 * a fallback here.
 */
export class InferenceEngine {
  constructor(name) {
    this.name = name;
  }

  /** @returns {Promise<boolean>} */
  async isAvailable() {
    return false;
  }

  /** @returns {Promise<object>} normalized engine status */
  async getStatus() {
    throw new Error("getStatus() not implemented");
  }

  async loadModel() {
    throw new Error("loadModel() not implemented");
  }

  async unloadModel() {
    throw new Error("unloadModel() not implemented");
  }

  /**
   * @param {Object} args
   * @param {Array<{role: string, content: string}>} args.messages
   * @param {string} [args.modelId]
   * @param {Object} [args.options]
   * @param {AbortSignal} [args.signal]
   * @param {(token: string) => void} [args.onToken]
   * @param {(status: object) => void} [args.onStatus]
   * @returns {Promise<{content: string, model: string, stats: object|null}>}
   */
  async chat() {
    throw new Error("chat() not implemented");
  }

  async cancel() {
    /* optional */
  }
}

/** Shared, defensive normalization for status payloads from either backend. */
export function normalizeEngineStatus(raw = {}) {
  const status = raw.status || "idle";
  return {
    runtime: raw.runtime || "available",
    runtimeError: raw.runtimeError || null,
    backend: raw.backend || null,
    version: raw.version || null,
    status,
    busy: raw.busy ?? (status === "generating" || status === "loading"),
    modelId: raw.modelId || null,
    contextSize: raw.contextSize ?? null,
    threads: raw.threads ?? null,
    error: raw.error || null,
    loadMs: raw.loadMs ?? null,
    loadedAt: raw.loadedAt ?? null,
    lastStats: raw.lastStats || null,
    model: raw.model || null,
    modelsDir: raw.modelsDir || null,
    memory: raw.memory || null,
    config: raw.config || null,
    engine: raw.engine || null,
    platform: raw.platform || null,
  };
}
