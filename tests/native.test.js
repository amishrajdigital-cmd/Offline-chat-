import test from "node:test";
import assert from "node:assert/strict";
import {
  isNativePlatform,
  getPlatform,
  getNativePlugin,
  hasNativePlugin,
  getDeviceInfo,
  getAvailableMemory,
  loadModel,
  generateResponse,
  getInferenceStatus,
  NativeBridgeError,
  NATIVE_PLUGIN_NAME,
  onAppStateChange,
} from "../src/services/nativeBridge.js";
import {
  createInferenceEngine,
  HttpInferenceEngine,
  NativeInferenceEngine,
} from "../src/ai/inference/index.js";
import { getApiBase, setApiBase, apiUrl } from "../src/services/apiBase.js";

test("native bridge reports web platform outside Capacitor", () => {
  assert.equal(isNativePlatform(), false);
  assert.equal(getPlatform(), "web");
  assert.equal(getNativePlugin(), null);
  assert.equal(hasNativePlugin(), false);
  assert.equal(NATIVE_PLUGIN_NAME, "RajAINative");
});

test("native bridge never simulates inference when unavailable", async () => {
  await assert.rejects(() => getDeviceInfo(), (err) => {
    assert.ok(err instanceof NativeBridgeError);
    assert.equal(err.code, "NOT_NATIVE_PLATFORM");
    return true;
  });
  await assert.rejects(() => getAvailableMemory(), NativeBridgeError);
  await assert.rejects(() => loadModel({ modelId: "m" }), NativeBridgeError);
  await assert.rejects(
    () => generateResponse({ messages: [{ role: "user", content: "hi" }] }),
    NativeBridgeError
  );
  await assert.rejects(() => getInferenceStatus(), NativeBridgeError);
});

test("engine factory selects HTTP on web and native when forced", () => {
  const auto = createInferenceEngine({ runtime: "auto" });
  assert.ok(auto instanceof HttpInferenceEngine);
  assert.equal(auto.name, "http");

  const native = createInferenceEngine({ runtime: "native" });
  assert.ok(native instanceof NativeInferenceEngine);
  assert.equal(native.name, "native");
});

test("NativeInferenceEngine is unavailable and never fabricates a reply", async () => {
  const engine = new NativeInferenceEngine();
  assert.equal(await engine.isAvailable(), false);
  await assert.rejects(
    () =>
      engine.chat({
        messages: [{ role: "user", content: "hello" }],
        modelId: "m",
      }),
    NativeBridgeError
  );
});

test("NativeInferenceEngine surfaces plugin status when a plugin is present", async () => {
  const original = globalThis.Capacitor;
  globalThis.Capacitor = {
    isNativePlatform: () => true,
    getPlatform: () => "android",
    Plugins: {
      RajAINative: {
        getInferenceStatus: async () => ({
          runtime: "unavailable",
          status: "idle",
          busy: false,
          modelId: null,
          runtimeError: "not integrated",
        }),
        getModelStatus: async () => ({ loaded: false, modelId: null }),
      },
    },
  };
  try {
    assert.equal(isNativePlatform(), true);
    assert.equal(hasNativePlugin(), true);
    const engine = new NativeInferenceEngine();
    assert.equal(await engine.isAvailable(), false);
    const status = await engine.getStatus();
    assert.equal(status.engine, "native");
    assert.equal(status.runtime, "unavailable");
    assert.equal(status.platform, "android");
  } finally {
    if (original === undefined) delete globalThis.Capacitor;
    else globalThis.Capacitor = original;
  }
});

test("native generation streams only real plugin events", async () => {
  const original = globalThis.Capacitor;
  const listeners = {};
  const plugin = {
    addListener: async (event, cb) => {
      listeners[event] = cb;
      return { remove: async () => delete listeners[event] };
    },
    generateResponse: async ({ requestId }) => {
      listeners.generationToken?.({ requestId, token: "Hello" });
      listeners.generationToken?.({ requestId, token: " world" });
      return { content: "Hello world", tokens: 2, ms: 5 };
    },
  };
  globalThis.Capacitor = {
    isNativePlatform: () => true,
    getPlatform: () => "android",
    Plugins: { RajAINative: plugin },
  };
  try {
    const tokens = [];
    const result = await generateResponse({
      messages: [{ role: "user", content: "hi" }],
      onToken: (t) => tokens.push(t),
    });
    assert.equal(result.content, "Hello world");
    assert.deepEqual(tokens, ["Hello", " world"]);
    assert.equal(listeners.generationToken, undefined);
  } finally {
    if (original === undefined) delete globalThis.Capacitor;
    else globalThis.Capacitor = original;
  }
});

test("api base defaults to relative and can be overridden", () => {
  assert.equal(getApiBase(), "");
  assert.equal(apiUrl("/api/health"), "/api/health");

  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  try {
    setApiBase("https://raj.example.com/");
    assert.equal(getApiBase(), "https://raj.example.com");
    assert.equal(apiUrl("/api/local/status"), "https://raj.example.com/api/local/status");
    setApiBase("");
    assert.equal(apiUrl("/api/chat"), "/api/chat");
  } finally {
    delete globalThis.localStorage;
  }
});

test("native model management rejects on web instead of faking a model", async () => {
  const { listNativeModels, pickNativeModel, deleteNativeModel, downloadNativeModel, cancelNativeDownload } =
    await import("../src/services/nativeBridge.js");
  await assert.rejects(() => listNativeModels(), NativeBridgeError);
  await assert.rejects(() => pickNativeModel(), NativeBridgeError);
  await assert.rejects(() => deleteNativeModel("m"), NativeBridgeError);
  await assert.rejects(() => downloadNativeModel({ url: "https://x/y.gguf" }), NativeBridgeError);
  await assert.rejects(() => cancelNativeDownload(), NativeBridgeError);
});

test("downloadNativeModel streams progress from the plugin and resolves the model", async () => {
  const { downloadNativeModel } = await import("../src/services/nativeBridge.js");
  const original = globalThis.Capacitor;
  const listeners = {};
  const plugin = {
    addListener: async (event, cb) => {
      listeners[event] = cb;
      return { remove: async () => delete listeners[event] };
    },
    downloadModel: async ({ url }) => {
      listeners.downloadProgress?.({ status: "downloading", received: 10, total: 20, percent: 50 });
      listeners.downloadProgress?.({ status: "complete", received: 20, total: 20, percent: 100 });
      return { id: "tiny", valid: true, compatible: true, fileSizeBytes: 20, url };
    },
  };
  globalThis.Capacitor = {
    isNativePlatform: () => true,
    getPlatform: () => "android",
    Plugins: { RajAINative: plugin },
  };
  try {
    const events = [];
    const model = await downloadNativeModel({
      url: "https://example.com/tiny.gguf",
      onProgress: (e) => events.push(e.percent),
    });
    assert.equal(model.id, "tiny");
    assert.deepEqual(events, [50, 100]);
    assert.equal(listeners.downloadProgress, undefined);
  } finally {
    if (original === undefined) delete globalThis.Capacitor;
    else globalThis.Capacitor = original;
  }
});

/* ---------------------------------------------------------------------- */
/* Regression: startup must not crash on the App lifecycle listener.       */
/* The raw Android bridge returns a synchronous handle (no `.then`), while */
/* the @capacitor/core proxy returns a Promise — both must work.           */
/* ---------------------------------------------------------------------- */

test("onAppStateChange is a safe no-op when no plugin is present", () => {
  const original = globalThis.Capacitor;
  delete globalThis.Capacitor;
  try {
    let off;
    assert.doesNotThrow(() => {
      off = onAppStateChange(() => {});
    });
    assert.equal(typeof off, "function");
    assert.doesNotThrow(() => off());
  } finally {
    if (original !== undefined) globalThis.Capacitor = original;
  }
});

test("onAppStateChange handles a synchronous PluginListenerHandle (raw bridge)", () => {
  const original = globalThis.Capacitor;
  let received = null;
  let removed = 0;
  const plugin = {
    // NOTE: returns a handle object, NOT a Promise — this is the bug case.
    addListener: (event, cb) => {
      assert.equal(event, "appStateChange");
      return {
        remove: async () => {
          removed += 1;
        },
      };
    },
  };
  globalThis.Capacitor = {
    isNativePlatform: () => true,
    getPlatform: () => "android",
    Plugins: { App: plugin },
  };
  try {
    let off;
    // Must not throw ".then is not a function".
    assert.doesNotThrow(() => {
      off = onAppStateChange((e) => {
        received = e;
      });
    });
    assert.equal(typeof off, "function");
    off();
    assert.equal(removed, 1);
  } finally {
    if (original === undefined) delete globalThis.Capacitor;
    else globalThis.Capacitor = original;
  }
});

test("onAppStateChange handles a Promise-returning addListener (core proxy)", async () => {
  const original = globalThis.Capacitor;
  let removed = 0;
  const plugin = {
    addListener: async () => ({
      remove: async () => {
        removed += 1;
      },
    }),
  };
  globalThis.Capacitor = {
    isNativePlatform: () => true,
    getPlatform: () => "android",
    Plugins: { App: plugin },
  };
  try {
    let off;
    assert.doesNotThrow(() => {
      off = onAppStateChange(() => {});
    });
    // Let the promise resolve and store the handle.
    await Promise.resolve();
    await Promise.resolve();
    off();
    assert.equal(removed, 1);
  } finally {
    if (original === undefined) delete globalThis.Capacitor;
    else globalThis.Capacitor = original;
  }
});

test("onAppStateChange swallows a throwing addListener without breaking startup", () => {
  const original = globalThis.Capacitor;
  const plugin = {
    addListener: () => {
      throw new Error("native boom");
    },
  };
  globalThis.Capacitor = {
    isNativePlatform: () => true,
    getPlatform: () => "android",
    Plugins: { App: plugin },
  };
  try {
    let off;
    assert.doesNotThrow(() => {
      off = onAppStateChange(() => {});
    });
    assert.equal(typeof off, "function");
    assert.doesNotThrow(() => off());
  } finally {
    if (original === undefined) delete globalThis.Capacitor;
    else globalThis.Capacitor = original;
  }
});

test("NativeInferenceEngine loads a model through the plugin and reports status", async () => {
  const original = globalThis.Capacitor;
  const calls = [];
  const plugin = {
    loadModel: async (args) => {
      calls.push(args);
      return { loaded: true, modelId: args.modelId };
    },
    unloadModel: async () => ({ unloaded: true }),
    getInferenceStatus: async () => ({
      runtime: "available",
      status: "ready",
      busy: false,
      modelId: "tiny",
      contextSize: 2048,
      threads: 2,
      backend: "cpu",
      version: "llama.cpp v1.1.1",
    }),
    getModelStatus: async () => ({ loaded: true, modelId: "tiny" }),
  };
  globalThis.Capacitor = {
    isNativePlatform: () => true,
    getPlatform: () => "android",
    Plugins: { RajAINative: plugin },
  };
  try {
    const engine = new NativeInferenceEngine();
    assert.equal(await engine.isAvailable(), true);
    await engine.loadModel({ modelId: "tiny", contextSize: 2048, threads: 2 });
    assert.deepEqual(calls[0], { modelId: "tiny", contextSize: 2048, threads: 2 });
    const status = await engine.getStatus();
    assert.equal(status.runtime, "available");
    assert.equal(status.status, "ready");
    assert.equal(status.modelId, "tiny");
    assert.equal(status.engine, "native");
  } finally {
    if (original === undefined) delete globalThis.Capacitor;
    else globalThis.Capacitor = original;
  }
});
