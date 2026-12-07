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
