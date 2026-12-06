import test from "node:test";
import assert from "node:assert/strict";
import { providerRegistry } from "../src/ai/ProviderRegistry.js";
import { AIManager } from "../src/ai/AIManager.js";
import { NoProviderError } from "../src/ai/errors.js";

test("registry exposes remote and local providers", () => {
  assert.deepEqual(providerRegistry.list().sort(), ["local", "remote"]);
});

test("registry creates providers with correct names", () => {
  const remote = providerRegistry.create("remote", { baseUrl: "https://x/v1", model: "m" });
  const local = providerRegistry.create("local", { baseUrl: "http://127.0.0.1:11434/v1", model: "m" });
  assert.equal(remote.name, "remote");
  assert.equal(local.name, "local");
  assert.equal(providerRegistry.create("unknown", {}), null);
});

test("provider isConfigured requires baseUrl and model", () => {
  const p = providerRegistry.create("remote", { baseUrl: "https://x/v1", model: "" });
  assert.equal(p.isConfigured(), false);
  p.config.model = "m";
  assert.equal(p.isConfigured(), true);
});

test("AIManager.isValidConfig validates provider config", () => {
  assert.equal(AIManager.isValidConfig({ provider: "remote", baseUrl: "https://x/v1", model: "m" }), true);
  assert.equal(AIManager.isValidConfig({ provider: "none", baseUrl: "https://x/v1", model: "m" }), false);
  assert.equal(AIManager.isValidConfig({ provider: "remote", baseUrl: "", model: "m" }), false);
  assert.equal(AIManager.isValidConfig(null), false);
});

test("AIManager without provider throws NoProviderError", async () => {
  const manager = new AIManager({ provider: "none" });
  assert.equal(manager.isConfigured(), false);
  await assert.rejects(() => manager.generate([]), NoProviderError);
});

test("AIManager reports model info", () => {
  const manager = new AIManager({ provider: "remote", baseUrl: "https://x/v1", model: "gpt", streaming: true });
  const info = manager.getModelInfo();
  assert.equal(info.provider, "remote");
  assert.equal(info.model, "gpt");
  assert.equal(info.streaming, true);
});
