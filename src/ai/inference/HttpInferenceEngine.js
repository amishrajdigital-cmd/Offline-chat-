import { InferenceEngine, normalizeEngineStatus } from "./InferenceEngine.js";
import {
  getLocalStatus,
  sendLocalChat,
  loadLocalModel,
  unloadLocalModel,
  cancelLocalGeneration,
} from "../../services/localApi.js";

/**
 * HttpInferenceEngine talks to the RAJ AI Node server, which runs llama.cpp
 * through node-llama-cpp. This is the default engine on the web.
 */
export class HttpInferenceEngine extends InferenceEngine {
  constructor() {
    super("http");
  }

  async isAvailable() {
    try {
      const status = await getLocalStatus();
      return status.runtime === "available";
    } catch {
      return false;
    }
  }

  async getStatus() {
    const status = await getLocalStatus();
    return normalizeEngineStatus({ ...status, engine: "http" });
  }

  loadModel({ modelId, contextSize, threads } = {}) {
    return loadLocalModel({ modelId, contextSize, threads });
  }

  unloadModel() {
    return unloadLocalModel();
  }

  chat(args = {}) {
    return sendLocalChat(args);
  }

  cancel() {
    return cancelLocalGeneration();
  }
}
