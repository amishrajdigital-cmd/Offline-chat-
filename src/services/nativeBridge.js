/**
 * Native bridge (Capacitor) — JavaScript side of the RajAINative plugin.
 *
 * The Android app registers a Kotlin Capacitor plugin named `RajAINative`
 * (see android/app/src/main/java/com/amishraj/rajai/RajAINativePlugin.kt).
 * This module is the ONLY place the web app talks to native code, so the rest
 * of the app can stay platform-agnostic.
 *
 * Design rules:
 *  - Never simulate inference. If the plugin is missing, calls throw
 *    NativeBridgeError instead of returning fake tokens.
 *  - The plugin contract is documented in `NativePluginContract` below; the
 *    Kotlin side mirrors it.
 *  - Native calls are only attempted on a native Capacitor platform.
 *
 * @typedef {Object} NativePluginContract
 * @property {() => Promise<DeviceInfo>} getDeviceInfo
 * @property {() => Promise<MemoryInfo>} getAvailableMemory
 * @property {() => Promise<ModelStatus>} getModelStatus
 * @property {(opts: LoadModelOptions) => Promise<LoadModelResult>} loadModel
 * @property {() => Promise<{unloaded: boolean}>} unloadModel
 * @property {(opts: GenerateOptions) => Promise<GenerateResult>} generateResponse
 * @property {(opts: {requestId?: string}) => Promise<{cancelled: boolean}>} cancelGeneration
 * @property {() => Promise<InferenceStatus>} getInferenceStatus
 *
 * @typedef {Object} DeviceInfo
 * @property {string} manufacturer
 * @property {string} brand
 * @property {string} model
 * @property {string} device
 * @property {string} androidVersion
 * @property {number} sdkInt
 * @property {number} cpuCores
 * @property {string[]} abis
 *
 * @typedef {Object} MemoryInfo
 * @property {number} totalMb
 * @property {number} freeMb
 * @property {boolean} lowMemory
 *
 * @typedef {Object} ModelStatus
 * @property {string|null} modelId
 * @property {boolean} loaded
 * @property {string|null} path
 * @property {number} fileSizeBytes
 * @property {number} contextSize
 *
 * @typedef {Object} LoadModelOptions
 * @property {string} modelId
 * @property {string} [modelPath]
 * @property {number} [contextSize]
 * @property {number} [threads]
 *
 * @typedef {Object} LoadModelResult
 * @property {boolean} loaded
 * @property {string} modelId
 *
 * @typedef {Object} GenerateOptions
 * @property {string} requestId
 * @property {{role: string, content: string}[]} messages
 * @property {string} [modelId]
 * @property {number} [maxTokens]
 * @property {number} [temperature]
 * @property {number} [topP]
 *
 * @typedef {Object} GenerateResult
 * @property {string} content
 * @property {number} [tokens]
 * @property {number} [ms]
 * @property {boolean} [cancelled]
 *
 * @typedef {Object} InferenceStatus
 * @property {'idle'|'loading'|'ready'|'generating'|'error'} status
 * @property {boolean} busy
 * @property {string|null} modelId
 * @property {string|null} error
 */

export const NATIVE_PLUGIN_NAME = "RajAINative";

export class NativeBridgeError extends Error {
  constructor(message, code = "NATIVE_BRIDGE_UNAVAILABLE") {
    super(message);
    this.name = "NativeBridgeError";
    this.code = code;
  }
}

function capacitor() {
  const cap = globalThis.Capacitor;
  return cap && typeof cap === "object" ? cap : null;
}

/** True when running inside a Capacitor native shell (Android/iOS). */
export function isNativePlatform() {
  const cap = capacitor();
  if (!cap) return false;
  try {
    if (typeof cap.isNativePlatform === "function") return Boolean(cap.isNativePlatform());
    if (typeof cap.getPlatform === "function") return cap.getPlatform() !== "web";
  } catch {
    /* fall through */
  }
  return false;
}

/** Current Capacitor platform name ("web" when not native). */
export function getPlatform() {
  const cap = capacitor();
  try {
    if (cap && typeof cap.getPlatform === "function") return cap.getPlatform();
  } catch {
    /* ignore */
  }
  return "web";
}

/** Returns the registered RajAINative plugin object, or null. */
export function getNativePlugin() {
  if (!isNativePlatform()) return null;
  const plugin = capacitor()?.Plugins?.[NATIVE_PLUGIN_NAME];
  return plugin && typeof plugin === "object" ? plugin : null;
}

/** True when native code is present AND the RajAINative plugin is registered. */
export function hasNativePlugin() {
  return Boolean(getNativePlugin());
}

function ensurePlugin() {
  if (!isNativePlatform()) {
    throw new NativeBridgeError(
      "Native inference is only available inside the Android app.",
      "NOT_NATIVE_PLATFORM"
    );
  }
  const plugin = getNativePlugin();
  if (!plugin) {
    throw new NativeBridgeError(
      `Capacitor plugin "${NATIVE_PLUGIN_NAME}" is not registered.`,
      "NATIVE_PLUGIN_MISSING"
    );
  }
  return plugin;
}

async function call(method, args = {}) {
  const plugin = ensurePlugin();
  const fn = plugin[method];
  if (typeof fn !== "function") {
    throw new NativeBridgeError(
      `Native plugin does not implement ${method}().`,
      "NATIVE_METHOD_MISSING"
    );
  }
  return fn.call(plugin, args);
}

/** Real device facts from the native shell (never simulated). */
export function getDeviceInfo() {
  return call("getDeviceInfo");
}

/** Memory information reported by Android's ActivityManager. */
export function getAvailableMemory() {
  return call("getAvailableMemory");
}

/** Status of the model currently held by the native engine. */
export function getModelStatus() {
  return call("getModelStatus");
}

/**
 * Ask the native engine to load a GGUF model (real llama.cpp load on-device).
 * Rejects with a clear error if the runtime is unavailable or the file is
 * invalid/too large for available RAM. Never fakes success.
 */
export function loadModel(options = {}) {
  return call("loadModel", options);
}

export function unloadModel() {
  return call("unloadModel");
}

export function cancelGeneration(options = {}) {
  return call("cancelGeneration", options);
}

export function getInferenceStatus() {
  return call("getInferenceStatus");
}

/** List GGUF models stored in the app's private storage. */
export function listNativeModels() {
  return call("listModels");
}

/** Open the Android document picker and import a GGUF into private storage. */
export function pickNativeModel() {
  return call("pickModel");
}

export function deleteNativeModel(id) {
  return call("deleteModel", { modelId: id });
}

export function getNativeModelInfo() {
  return call("getModelInfo");
}

/**
 * Download a GGUF model over the network straight into app-private storage.
 *
 * This is the only online step for local inference; loading and generation stay
 * offline afterwards. `onProgress` receives `{status, received, total, percent}`.
 * Resolves with the imported model descriptor; rejects on failure or cancel.
 */
export async function downloadNativeModel({ url, filename, onProgress } = {}) {
  const plugin = ensurePlugin();
  let handle = null;
  if (typeof plugin.addListener === "function" && onProgress) {
    try {
      handle = await plugin.addListener("downloadProgress", (event) => {
        if (event) onProgress(event);
      });
    } catch {
      /* progress is optional; the download still resolves */
    }
  }
  try {
    return await plugin.downloadModel({ url, filename });
  } finally {
    try {
      await handle?.remove?.();
    } catch {
      /* ignore */
    }
  }
}

/** Ask the native engine to abort the active model download. */
export function cancelNativeDownload() {
  return call("cancelDownload");
}

function uid() {
  try {
    if (globalThis.crypto?.randomUUID) return `gen_${globalThis.crypto.randomUUID()}`;
  } catch {
    /* ignore */
  }
  return `gen_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
}

/**
 * Stream a generation from the native engine.
 *
 * The plugin emits `generationToken` and `generationStatus` events tagged with
 * `requestId`; tokens are forwarded to `onToken`. Cancellation calls
 * `cancelGeneration` for the same request id.
 *
 * If llama.cpp is not integrated, the plugin rejects and this function throws —
 * it never falls back to a remote API or fabricated text.
 */
export async function generateResponse({
  messages,
  modelId,
  options = {},
  onToken,
  onStatus,
  signal,
} = {}) {
  const plugin = ensurePlugin();
  const requestId = uid();
  const handles = [];

  if (typeof plugin.addListener === "function") {
    try {
      handles.push(
        await plugin.addListener("generationToken", (event) => {
          if (!event || (event.requestId && event.requestId !== requestId)) return;
          const token = event.token ?? event.delta ?? "";
          if (token) onToken?.(String(token));
        })
      );
      handles.push(
        await plugin.addListener("generationStatus", (event) => {
          if (!event || (event.requestId && event.requestId !== requestId)) return;
          onStatus?.(event);
        })
      );
    } catch {
      /* listeners are optional; the call below still returns the final text */
    }
  }

  const abort = () => {
    cancelGeneration({ requestId }).catch(() => {});
  };
  if (signal) {
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
  }

  try {
    const result = await plugin.generateResponse({
      requestId,
      messages: (messages || []).map((m) => ({
        role: String(m.role),
        content: String(m.content ?? ""),
      })),
      modelId,
      ...options,
    });
    const content = typeof result?.content === "string" ? result.content : "";
    return {
      content,
      model: result?.model || modelId || null,
      stats: {
        tokens: Number(result?.tokens) || 0,
        ms: Number(result?.ms) || 0,
        tokensPerSecond: Number(result?.tokensPerSecond) || 0,
      },
      cancelled: Boolean(result?.cancelled),
    };
  } finally {
    if (signal) signal.removeEventListener?.("abort", abort);
    for (const handle of handles) {
      try {
        await handle?.remove?.();
      } catch {
        /* ignore */
      }
    }
  }
}

/**
 * Aggregate runtime info for UI: platform, plugin availability and (when
 * native) real device/memory facts. Safe to call on web.
 */
export async function getNativeRuntimeInfo() {
  const info = {
    platform: getPlatform(),
    native: isNativePlatform(),
    pluginAvailable: hasNativePlugin(),
    device: null,
    memory: null,
    error: null,
  };
  if (!info.native) return info;
  if (!info.pluginAvailable) {
    info.error = `Capacitor plugin "${NATIVE_PLUGIN_NAME}" is not registered.`;
    return info;
  }
  try {
    const [device, memory] = await Promise.allSettled([
      getDeviceInfo(),
      getAvailableMemory(),
    ]);
    if (device.status === "fulfilled") info.device = device.value;
    if (memory.status === "fulfilled") info.memory = memory.value;
  } catch (err) {
    info.error = err?.message || "Native runtime info unavailable";
  }
  return info;
}

/** Safely invoke `handle.remove()` whether it is sync, async, or absent. */
function removeListenerHandle(handle) {
  try {
    Promise.resolve(handle?.remove?.()).catch(() => {});
  } catch {
    /* ignore */
  }
}

/**
 * Subscribe to Capacitor App lifecycle changes (foreground/background).
 * Returns an unsubscribe function; a no-op on the web or when unavailable.
 *
 * Capacitor's listener API is not uniform across runtimes:
 *  - through the `@capacitor/core` plugin proxy it returns `Promise<PluginListenerHandle>`;
 *  - through the raw Android bridge (`window.Capacitor.Plugins.App`, which this
 *    app uses because it ships raw ES modules without bundling @capacitor/core)
 *    it returns a `PluginListenerHandle` object synchronously.
 * Both are handled here so registration never throws, and never blocks startup.
 */
export function onAppStateChange(callback) {
  const app = capacitor()?.Plugins?.App;
  if (!app || typeof app.addListener !== "function") return () => {};

  let handle = null;
  let removed = false;

  const store = (h) => {
    handle = h || null;
    if (removed) removeListenerHandle(h);
  };

  try {
    const result = app.addListener("appStateChange", (event) => {
      try {
        callback?.(event);
      } catch {
        /* ignore listener errors */
      }
    });
    // Promise-returning runtimes (core proxy): resolve asynchronously.
    // Raw-bridge runtimes: `result` is already a handle — use it directly.
    if (result && typeof result.then === "function") {
      result.then(store).catch(() => {});
    } else {
      store(result);
    }
  } catch {
    // A listener that cannot be registered must never break app startup.
    return () => {};
  }

  return () => {
    removed = true;
    if (handle) removeListenerHandle(handle);
  };
}
