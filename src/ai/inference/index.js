import { HttpInferenceEngine } from "./HttpInferenceEngine.js";
import { NativeInferenceEngine } from "./NativeInferenceEngine.js";
import { hasNativePlugin } from "../../services/nativeBridge.js";

/**
 * Select the local inference engine.
 *
 * config.runtime:
 *   "auto"   → native plugin when running in the Android app, else HTTP server
 *   "native" → force the Capacitor RajAINative plugin
 *   "http"   → force the Node/llama.cpp server
 */
export function createInferenceEngine(config = {}) {
  const runtime = config.runtime || "auto";
  if (runtime === "native") return new NativeInferenceEngine();
  if (runtime === "http") return new HttpInferenceEngine();
  return hasNativePlugin() ? new NativeInferenceEngine() : new HttpInferenceEngine();
}

export { HttpInferenceEngine, NativeInferenceEngine };
