import { getStore, STORES } from "./database.js";
import { uid, now, deriveTitle } from "../utils/helpers.js";
import { logger } from "../utils/logger.js";

export async function createConversation({ title, id } = {}) {
  const store = await getStore(STORES.conversations);
  const ts = now();
  const conversation = {
    id: id || uid("conv"),
    title: title || "New chat",
    createdAt: ts,
    updatedAt: ts,
  };
  await store.put(conversation);
  return conversation;
}

export async function getConversation(id) {
  const store = await getStore(STORES.conversations);
  return store.get(id);
}

export async function listConversations() {
  const store = await getStore(STORES.conversations);
  const all = await store.getAll();
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function updateConversation(id, patch) {
  const store = await getStore(STORES.conversations);
  const existing = await store.get(id);
  if (!existing) return null;
  const updated = { ...existing, ...patch, id, updatedAt: now() };
  await store.put(updated);
  return updated;
}

export async function touchConversation(id) {
  return updateConversation(id, {});
}

export async function renameConversation(id, title) {
  const clean = String(title || "").trim().slice(0, 80);
  if (!clean) return null;
  return updateConversation(id, { title: clean });
}

export async function autoTitleConversation(id, firstMessage) {
  const existing = await getConversation(id);
  if (!existing || (existing.title && existing.title !== "New chat")) return existing;
  return updateConversation(id, { title: deriveTitle(firstMessage) });
}

export async function deleteConversation(id) {
  const convStore = await getStore(STORES.conversations);
  const msgStore = await getStore(STORES.messages);
  const messages = await msgStore.getAllByIndex("conversationId", id);
  for (const m of messages) await msgStore.del(m.id);
  await convStore.del(id);
  logger.debug("Deleted conversation", id);
}

export async function searchConversations(query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return listConversations();
  const all = await listConversations();
  return all.filter((c) => c.title.toLowerCase().includes(q));
}
