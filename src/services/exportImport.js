export async function exportConversations() {
  const { listConversations } = await import("../storage/conversations.js");
  const { getMessages } = await import("../storage/messages.js");
  const conversations = await listConversations();
  const data = {
    app: "RAJ AI",
    version: 1,
    exportedAt: new Date().toISOString(),
    conversations: [],
  };
  for (const conv of conversations) {
    const messages = await getMessages(conv.id);
    data.conversations.push({ ...conv, messages });
  }
  return data;
}

export function validateImport(data) {
  if (!data || typeof data !== "object") {
    throw new Error("Invalid file: not a JSON object.");
  }
  if (!Array.isArray(data.conversations)) {
    throw new Error("Invalid file: missing conversations array.");
  }
  for (const conv of data.conversations) {
    if (!conv || typeof conv.id !== "string") {
      throw new Error("Invalid file: conversation is missing an id.");
    }
    if (!Array.isArray(conv.messages)) {
      throw new Error("Invalid file: conversation is missing messages.");
    }
  }
  return true;
}

export async function importConversations(data, { replace = false } = {}) {
  validateImport(data);
  const { createConversation, deleteConversation, listConversations } =
    await import("../storage/conversations.js");
  const { addMessage } = await import("../storage/messages.js");

  if (replace) {
    for (const conv of await listConversations()) await deleteConversation(conv.id);
  }

  let imported = 0;
  for (const conv of data.conversations) {
    const created = await createConversation({ title: conv.title, id: conv.id });
    if (conv.createdAt) created.createdAt = conv.createdAt;
    for (const msg of conv.messages) {
      await addMessage({
        conversationId: created.id,
        role: msg.role,
        content: msg.content,
        status: msg.status || "complete",
        model: msg.model || null,
        id: msg.id,
      });
    }
    imported += 1;
  }
  return imported;
}
