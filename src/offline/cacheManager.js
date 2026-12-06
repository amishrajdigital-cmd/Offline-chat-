import { logger } from "../utils/logger.js";

const CACHE_NAME = "raj-ai-v1";

export async function precache(urls = []) {
  if (!("caches" in window)) return false;
  try {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(urls);
    return true;
  } catch (err) {
    logger.warn("Precache failed:", err?.message || err);
    return false;
  }
}

export async function clearAppCache() {
  if (!("caches" in window)) return false;
  try {
    const keys = await caches.keys();
    await Promise.all(keys.map((key) => caches.delete(key)));
    return true;
  } catch (err) {
    logger.warn("Cache clear failed:", err?.message || err);
    return false;
  }
}

export async function getCacheSize() {
  if (!("caches" in window)) return 0;
  try {
    const keys = await caches.keys();
    let total = 0;
    for (const key of keys) {
      const cache = await caches.open(key);
      const requests = await cache.keys();
      total += requests.length;
    }
    return total;
  } catch {
    return 0;
  }
}
