import { getStore, STORES } from "./database.js";
import { logger } from "../utils/logger.js";

export const DEFAULT_SETTINGS = {
  theme: "dark",
  provider: "none",
  baseUrl: "",
  model: "",
  timeout: 60000,
  streaming: true,
  localModelId: "",
  localContextSize: 2048,
  localThreads: 2,
  localAutoLoad: false,
  localMaxTokens: 512,
  localTemperature: 0.7,
  localRuntime: "auto",
};

const LOCAL_THEME_KEY = "raj-ai-theme";

export async function getSetting(key, fallback = undefined) {
  try {
    const store = await getStore(STORES.settings);
    const row = await store.get(key);
    return row ? row.value : fallback;
  } catch (err) {
    logger.warn("getSetting failed:", err?.message || err);
    return fallback;
  }
}

export async function setSetting(key, value) {
  const store = await getStore(STORES.settings);
  await store.put({ key, value });
  if (key === "theme") {
    try {
      localStorage.setItem(LOCAL_THEME_KEY, String(value));
    } catch {
      /* ignore */
    }
  }
  return value;
}

export async function getSettings() {
  const result = { ...DEFAULT_SETTINGS };
  try {
    const store = await getStore(STORES.settings);
    const rows = await store.getAll();
    for (const row of rows) result[row.key] = row.value;
  } catch (err) {
    logger.warn("getSettings failed:", err?.message || err);
  }
  return result;
}

export async function saveProviderSettings(config) {
  const clean = {
    provider: ["none", "remote", "local"].includes(config.provider)
      ? config.provider
      : "none",
    baseUrl: String(config.baseUrl || "").trim(),
    model: String(config.model || "").trim(),
    timeout: Number(config.timeout) || 60000,
    streaming: Boolean(config.streaming),
  };

  if (config.modelId !== undefined) {
    clean.localModelId = String(config.modelId || "").trim();
  }
  if (config.contextSize !== undefined) {
    clean.localContextSize = clampInt(config.contextSize, 256, 8192, 2048);
  }
  if (config.threads !== undefined) {
    clean.localThreads = clampInt(config.threads, 1, 8, 2);
  }
  if (config.autoLoad !== undefined) {
    clean.localAutoLoad = Boolean(config.autoLoad);
  }
  if (config.maxTokens !== undefined) {
    clean.localMaxTokens = clampInt(config.maxTokens, 16, 4096, 512);
  }
  if (config.runtime !== undefined) {
    clean.localRuntime = ["auto", "native", "http"].includes(config.runtime)
      ? config.runtime
      : "auto";
  }

  for (const [key, value] of Object.entries(clean)) await setSetting(key, value);
  return clean;
}

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.floor(n), min), max);
}

export async function saveLocalSettings({ modelId, contextSize, threads, autoLoad, maxTokens }) {
  const clean = {};
  if (modelId !== undefined) clean.localModelId = String(modelId || "").trim();
  if (contextSize !== undefined) clean.localContextSize = clampInt(contextSize, 256, 8192, 2048);
  if (threads !== undefined) clean.localThreads = clampInt(threads, 1, 8, 2);
  if (autoLoad !== undefined) clean.localAutoLoad = Boolean(autoLoad);
  if (maxTokens !== undefined) clean.localMaxTokens = clampInt(maxTokens, 16, 4096, 512);
  for (const [key, value] of Object.entries(clean)) await setSetting(key, value);
  return clean;
}

export function getCachedTheme() {
  try {
    return localStorage.getItem(LOCAL_THEME_KEY) || DEFAULT_SETTINGS.theme;
  } catch {
    return DEFAULT_SETTINGS.theme;
  }
}

export async function getStorageEstimate() {
  try {
    if (navigator.storage?.estimate) {
      const { usage = 0, quota = 0 } = await navigator.storage.estimate();
      return { usage, quota };
    }
  } catch {
    /* ignore */
  }
  return { usage: 0, quota: 0 };
}

export function formatBytes(bytes) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** i).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}
