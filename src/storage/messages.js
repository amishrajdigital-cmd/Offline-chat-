import { getStore, STORES } from "./database.js";
import { uid, now } from "../utils/helpers.js";
import { isValidRole } from "../utils/validation.js";

export async function addMessage({
  conversationId,
  role,
  content,
  status = "complete",
  model = null,
  id,
}) {
  if (!conversationId) throw new Error("conversationId is required");
  if (!isValidRole(role)) throw new Error(`Invalid role: ${role}`);
  const store = await getStore(STORES.messages);
  const message = {
    id: id || uid("msg"),
    conversationId,
    role,
    content: String(content ?? ""),
    timestamp: now(),
    status,
    model,
  };
  await store.put(message);
  return message;
}

export async function getMessages(conversationId) {
  const store = await getStore(STORES.messages);
  const rows = await store.getAllByIndex("conversationId", conversationId);
  return rows.sort((a, b) => a.timestamp - b.timestamp);
}

export async function updateMessage(id, patch) {
  const store = await getStore(STORES.messages);
  const existing = await store.get(id);
  if (!existing) return null;
  const updated = { ...existing, ...patch, id };
  await store.put(updated);
  return updated;
}

export async function deleteMessages(conversationId) {
  const store = await getStore(STORES.messages);
  const rows = await store.getAllByIndex("conversationId", conversationId);
  for (const row of rows) await store.del(row.id);
}

export async function countMessages() {
  const store = await getStore(STORES.messages);
  return (await store.getAll()).length;
}
