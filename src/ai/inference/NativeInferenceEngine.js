import { InferenceEngine, normalizeEngineStatus } from "./InferenceEngine.js";
import {
  generateResponse,
  loadModel as nativeLoadModel,
  unloadModel as nativeUnloadModel,
  cancelGeneration as nativeCancelGeneration,
  getInferenceStatus,
  getModelStatus,
  hasNativePlugin,
} from "../../services/nativeBridge.js";

/**
 * NativeInferenceEngine delegates to the RajAINative Capacitor plugin, where
 * llama.cpp will eventually run on-device (JNI/NDK). Until that integration
 * lands, the plugin reports `runtime: "unavailable"` and rejects generation —
 * this engine never fabricates output and never falls back to the internet.
 */
export class NativeInferenceEngine extends InferenceEngine {
  constructor() {
    super("native");
  }

  async isAvailable() {
    if (!hasNativePlugin()) return false;
    try {
      const status = await getInferenceStatus();
      return status?.runtime === "available";
    } catch {
      return false;
    }
  }

  async getStatus() {
    const status = await getInferenceStatus();
    let model = null;
    try {
      model = await getModelStatus();
    } catch {
      /* model status is optional */
    }
    return normalizeEngineStatus({
      ...status,
      modelId: status?.modelId ?? model?.modelId ?? null,
      model: model
        ? {
            id: model.modelId,
            path: model.path,
            fileSize: model.fileSizeBytes,
          }
        : null,
      contextSize: status?.contextSize ?? model?.contextSize ?? null,
      engine: "native",
      platform: "android",
    });
  }

  async loadModel({ modelId, modelPath, contextSize, threads } = {}) {
    const args = { modelId, contextSize, threads };
    if (modelPath) args.modelPath = modelPath;
    return nativeLoadModel(args);
  }

  async unloadModel() {
    return nativeUnloadModel();
  }

  async chat({ messages, modelId, options = {}, signal, onToken, onStatus } = {}) {
    const result = await generateResponse({
      messages,
      modelId,
      options,
      signal,
      onToken,
      onStatus,
    });
    return {
      content: result.content,
      model: result.model || modelId || null,
      stats: result.stats,
      cancelled: result.cancelled,
    };
  }

  cancel() {
    return nativeCancelGeneration();
  }
}
