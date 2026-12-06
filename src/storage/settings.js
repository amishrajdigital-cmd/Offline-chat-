import { getStore, STORES } from "./database.js";
import { logger } from "../utils/logger.js";

export const DEFAULT_SETTINGS = {
  theme: "dark",
  provider: "none",
  baseUrl: "",
  model: "",
  timeout: 60000,
  streaming: true,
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
