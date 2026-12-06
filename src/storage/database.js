import { logger } from "../utils/logger.js";

const DB_NAME = "raj-ai";
const DB_VERSION = 1;

export const STORES = {
  conversations: "conversations",
  messages: "messages",
  settings: "settings",
};

let dbPromise = null;
let useMemory = typeof indexedDB === "undefined";
const memory = {
  conversations: new Map(),
  messages: new Map(),
  settings: new Map(),
};

function memoryStore(name) {
  const map = memory[name];
  return {
    async get(key) {
      return map.get(key) ?? undefined;
    },
    async getAll() {
      return [...map.values()];
    },
    async put(value) {
      map.set(value.id ?? value.key, value);
      return value;
    },
    async del(key) {
      map.delete(key);
    },
    async clear() {
      map.clear();
    },
    async getAllByIndex(indexName, value) {
      return [...map.values()].filter((row) => row[indexName] === value);
    },
  };
}

function openDatabase() {
  if (useMemory) return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    let request;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (err) {
      reject(err);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORES.conversations)) {
        const store = db.createObjectStore(STORES.conversations, { keyPath: "id" });
        store.createIndex("updatedAt", "updatedAt");
      }
      if (!db.objectStoreNames.contains(STORES.messages)) {
        const store = db.createObjectStore(STORES.messages, { keyPath: "id" });
        store.createIndex("conversationId", "conversationId");
      }
      if (!db.objectStoreNames.contains(STORES.settings)) {
        db.createObjectStore(STORES.settings, { keyPath: "key" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch((err) => {
    logger.error("IndexedDB unavailable, using in-memory fallback:", err?.message || err);
    useMemory = true;
    return null;
  });
  return dbPromise;
}

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function idbStore(name, mode = "readonly") {
  const db = await openDatabase();
  if (!db) return null;
  return db.transaction(name, mode).objectStore(name);
}

export async function getStore(name) {
  const db = await openDatabase();
  if (!db || useMemory) return memoryStore(name);
  return {
    async get(key) {
      const store = await idbStore(name);
      return requestToPromise(store.get(key));
    },
    async getAll() {
      const store = await idbStore(name);
      return requestToPromise(store.getAll());
    },
    async put(value) {
      const store = await idbStore(name, "readwrite");
      await requestToPromise(store.put(value));
      return value;
    },
    async del(key) {
      const store = await idbStore(name, "readwrite");
      await requestToPromise(store.delete(key));
    },
    async clear() {
      const store = await idbStore(name, "readwrite");
      await requestToPromise(store.clear());
    },
    async getAllByIndex(indexName, value) {
      const store = await idbStore(name);
      const index = store.index(indexName);
      return requestToPromise(index.getAll(value));
    },
  };
}

export async function initDatabase() {
  try {
    await openDatabase();
    logger.info(useMemory ? "Storage: in-memory fallback" : "Storage: IndexedDB ready");
    return !useMemory;
  } catch (err) {
    logger.error("Database init failed:", err?.message || err);
    useMemory = true;
    return false;
  }
}

export function isPersistent() {
  return !useMemory;
}
