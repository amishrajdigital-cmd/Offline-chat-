import { getState, setState } from "./state.js";
import { createRouter } from "./router.js";
import { Sidebar } from "../components/Sidebar.js";
import { ChatWindow } from "../components/ChatWindow.js";
import { ChatInput } from "../components/ChatInput.js";
import { Settings } from "../components/Settings.js";
import { ModelSelector } from "../components/ModelSelector.js";
import { StatusIndicator } from "../components/StatusIndicator.js";
import { AIManager } from "../ai/AIManager.js";
import { CancelledError } from "../ai/errors.js";
import { initDatabase } from "../storage/database.js";
import {
  createConversation,
  listConversations,
  getConversation,
  deleteConversation as deleteConversationRecord,
  renameConversation as renameConversationRecord,
  autoTitleConversation,
  touchConversation,
} from "../storage/conversations.js";
import { addMessage, getMessages, updateMessage } from "../storage/messages.js";
import {
  getSettings,
  saveProviderSettings,
  setSetting,
  getCachedTheme,
  getStorageEstimate,
  formatBytes,
} from "../storage/settings.js";
import { initNetworkStatus } from "../offline/networkStatus.js";
import { registerServiceWorker } from "../offline/serviceWorker.js";
import { clearAppCache } from "../offline/cacheManager.js";
import { exportConversations, importConversations } from "../services/exportImport.js";
import { el, downloadFile, copyText } from "../utils/helpers.js";
import { sanitizeMessage, isValidMessage } from "../utils/validation.js";
import { iconEl } from "../utils/icons.js";
import { logger } from "../utils/logger.js";

export class App {
  constructor(root) {
    this.root = root;
    this.ai = new AIManager({});
    this.router = createRouter({ onNavigate: (view) => this.handleRoute(view) });
    this.abortController = null;
    this.streamingMessageId = null;
    this.streamedContent = "";
    this.sidebarOpen = false;
    this.routeReady = false;
  }

  get state() {
    return getState();
  }

  async init() {
    const theme = getCachedTheme();
    document.documentElement.setAttribute("data-theme", theme);

    const settings = await getSettings();
    const provider = {
      provider: settings.provider || "none",
      baseUrl: settings.baseUrl || "",
      model: settings.model || "",
      timeout: settings.timeout || 60000,
      streaming: settings.streaming !== false,
    };
    setState({ theme, provider });
    this.ai.setConfig(provider);

    const persistent = await initDatabase();
    setState({ storagePersistent: persistent });

    const conversations = await listConversations();
    setState({ conversations });

    initNetworkStatus(() => this.onNetworkChange());
    registerServiceWorker().catch(() => {});

    this.buildToastHost();
    this.renderAll();
    this.router.start();
    setState({ ready: true });

    this.refreshProviderStatus();
    logger.info("RAJ AI initialized.");
  }

  /* ---------------------------------------------------------------------- */
  /* Routing                                                                */
  /* ---------------------------------------------------------------------- */

  handleRoute(view) {
    this.routeReady = true;
    if (this.state.view !== view) {
      setState({ view, errorNotice: null });
    }
    this.closeSidebar();
    this.renderMain(true);
  }

  setView(view) {
    if (view === "chat") this.router.navigate("chat");
    else this.router.navigate(view);
  }

  /* ---------------------------------------------------------------------- */
  /* Layout                                                                 */
  /* ---------------------------------------------------------------------- */

  buildToastHost() {
    if (document.querySelector(".toast-container")) return;
    this.toastHost = el("div", { class: "toast-container", attrs: { "aria-live": "polite" } });
    document.body.append(this.toastHost);
  }

  renderAll() {
    this.root.className = "app-shell";
    this.root.replaceChildren();
    this.renderSidebar();
    this.backdrop = el("div", { class: "backdrop", onClick: () => this.closeSidebar() });
    this.mainEl = el("main", { class: "main" });
    this.root.append(this.backdrop, this.mainEl);
    this.renderMain(true);
  }

  renderSidebar() {
    const existing = this.root.querySelector(".sidebar");
    const sidebar = Sidebar(this);
    if (this.sidebarOpen) sidebar.classList.add("open");
    if (existing) existing.replaceWith(sidebar);
    else this.root.prepend(sidebar);
    if (this.backdrop) this.backdrop.classList.toggle("show", this.sidebarOpen);
  }

  renderSidebarOnly() {
    this.renderSidebar();
  }

  renderMain(withComposer = true) {
    if (!this.mainEl) return;
    const state = this.state;
    this.mainEl.replaceChildren();

    const heading =
      state.view === "chat"
        ? state.conversations.find((c) => c.id === state.activeConversationId)?.title ||
          "RAJ AI"
        : state.view.charAt(0).toUpperCase() + state.view.slice(1);

    this.statusHost = el("div", { class: "status-host" });
    this.statusHost.append(StatusIndicator(state));

    const topbar = el("div", { class: "topbar" }, [
      el(
        "button",
        {
          class: "icon-btn menu-toggle",
          type: "button",
          attrs: { "aria-label": "Open navigation" },
          onClick: () => this.openSidebar(),
        },
        [iconEl("menu", 20)]
      ),
      el("div", { class: "chat-heading", text: heading }),
      this.statusHost,
    ]);

    this.mainEl.append(topbar);

    if (state.view === "chat") {
      this.mainEl.append(ChatWindow(this));
      if (withComposer) this.mainEl.append(ChatInput(this));
    } else if (state.view === "settings") {
      this.mainEl.append(Settings(this));
    } else if (state.view === "models") {
      this.mainEl.append(ModelSelector(this));
    } else {
      this.mainEl.append(this.renderAbout());
    }
  }

  refreshStatus() {
    if (!this.statusHost) return;
    this.statusHost.replaceChildren(StatusIndicator(this.state));
  }

  renderAbout() {
    const panel = el("section", { class: "panel" });
    const inner = el("div", { class: "panel-inner" }, [
      el("h2", { text: "About RAJ AI" }),
      el("p", {
        class: "section-note",
        text:
          "RAJ AI is a local-first, offline-capable AI assistant. Conversations are stored on your device; the app shell works offline after the first visit.",
      }),
      el("div", { class: "section" }, [
        el("h3", { text: "Capabilities" }),
        el("p", {
          class: "hint",
          text:
            "Chat interface, persistent local history, offline shell, and a modular AI provider architecture. Inference requires a configured endpoint — responses are never simulated.",
        }),
      ]),
      el("div", { class: "section" }, [
        el("h3", { text: "Version" }),
        el("p", { class: "hint", text: "RAJ AI 0.1.0 · PWA" }),
        el("p", {
          class: "hint",
          text: `Storage: ${this.state.storagePersistent ? "IndexedDB" : "in-memory (temporary)"}`,
        }),
      ]),
    ]);
    panel.append(inner);
    return panel;
  }

  openSidebar() {
    this.sidebarOpen = true;
    this.root.querySelector(".sidebar")?.classList.add("open");
    this.backdrop?.classList.add("show");
  }

  closeSidebar() {
    this.sidebarOpen = false;
    this.root.querySelector(".sidebar")?.classList.remove("open");
    this.backdrop?.classList.remove("show");
  }

  /* ---------------------------------------------------------------------- */
  /* Conversations                                                          */
  /* ---------------------------------------------------------------------- */

  async reloadConversations() {
    const conversations = await listConversations();
    setState({ conversations });
    return conversations;
  }

  newChat() {
    if (this.state.generating) this.stopGeneration();
    setState({
      activeConversationId: null,
      messages: [],
      errorNotice: null,
      view: "chat",
    });
    this.router.navigate("chat");
    this.closeSidebar();
    this.renderMain(true);
  }

  async openConversation(id) {
    if (this.state.generating) this.stopGeneration();
    const conversation = await getConversation(id);
    if (!conversation) {
      this.toast("Conversation not found.", "error");
      return;
    }
    const messages = await getMessages(id);
    setState({
      activeConversationId: id,
      messages,
      errorNotice: null,
      view: "chat",
    });
    this.router.navigate("chat");
    this.closeSidebar();
    this.renderSidebarOnly();
    this.renderMain(true);
  }

  async renameConversation(conversation) {
    const next = window.prompt("Rename conversation", conversation.title);
    if (next == null) return;
    const trimmed = next.trim();
    if (!trimmed) return;
    await renameConversationRecord(conversation.id, trimmed);
    await this.reloadConversations();
    this.renderSidebarOnly();
    this.renderMain(false);
  }

  async deleteConversation(conversation) {
    if (!window.confirm(`Delete "${conversation.title}"? This cannot be undone.`)) return;
    await deleteConversationRecord(conversation.id);
    if (this.state.activeConversationId === conversation.id) {
      setState({ activeConversationId: null, messages: [] });
    }
    await this.reloadConversations();
    this.renderSidebarOnly();
    this.renderMain(true);
    this.toast("Conversation deleted.");
  }

  setSearch(query) {
    setState({ searchQuery: query });
    this.renderSidebarOnly();
    const input = this.root.querySelector(".sidebar-search input");
    if (input) {
      input.focus();
      input.setSelectionRange(query.length, query.length);
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Messaging                                                              */
  /* ---------------------------------------------------------------------- */

  async ensureConversation() {
    if (this.state.activeConversationId) return this.state.activeConversationId;
    const conversation = await createConversation();
    setState({
      activeConversationId: conversation.id,
      conversations: [conversation, ...this.state.conversations],
    });
    return conversation.id;
  }

  async sendMessage(rawText) {
    const text = sanitizeMessage(rawText);
    if (!isValidMessage(text) || this.state.generating) return;

    setState({ errorNotice: null });

    const conversationId = await this.ensureConversation();
    const userMessage = await addMessage({ conversationId, role: "user", content: text });
    const messages = [...this.state.messages, userMessage];
    setState({ messages, view: "chat" });

    if (this.state.messages.filter((m) => m.role === "user").length === 1) {
      await autoTitleConversation(conversationId, text);
      await this.reloadConversations();
    }

    this.renderSidebarOnly();
    this.renderMain(true);

    if (!this.ai.isConfigured()) {
      setState({
        errorNotice:
          "No AI model configured. Connect a local model or configure an online endpoint in Settings.",
      });
      this.renderMain(true);
      this.toast("No AI model configured.", "error");
      return;
    }

    await this.generateReply(conversationId);
  }

  buildHistory(upToTimestamp = Infinity) {
    return this.state.messages
      .filter(
        (m) =>
          (m.role === "user" || m.role === "assistant") &&
          m.content &&
          m.status !== "error" &&
          m.timestamp < upToTimestamp
      )
      .map((m) => ({ role: m.role, content: m.content }));
  }

  async generateReply(conversationId) {
    const history = this.buildHistory();
    if (!history.length) return;

    const model = this.state.provider.model || null;
    const assistant = await addMessage({
      conversationId,
      role: "assistant",
      content: "",
      status: "streaming",
      model,
    });

    this.streamedContent = "";
    this.streamingMessageId = assistant.id;
    setState({
      messages: [...this.state.messages, assistant],
      generating: true,
      errorNotice: null,
    });
    this.renderMain(true);
    this.scrollToBottom();

    this.abortController = new AbortController();

    try {
      const { content } = await this.ai.generate(history, {
        signal: this.abortController.signal,
        onToken: (token) => this.appendToken(assistant.id, token),
      });
      const finalContent = content || this.streamedContent;
      await updateMessage(assistant.id, { content: finalContent, status: "complete" });
      await touchConversation(conversationId);
      this.updateLocalMessage(assistant.id, { content: finalContent, status: "complete" });
      setState({ providerStatus: "ready" });
    } catch (err) {
      if (err instanceof CancelledError || err?.code === "CANCELLED") {
        const partial = this.streamedContent;
        await updateMessage(assistant.id, {
          content: partial,
          status: partial ? "complete" : "error",
        });
        this.updateLocalMessage(assistant.id, {
          content: partial,
          status: partial ? "complete" : "error",
        });
        this.toast("Generation stopped.");
      } else {
        const message = err?.message || "The AI request failed.";
        await updateMessage(assistant.id, { content: message, status: "error" });
        this.updateLocalMessage(assistant.id, { content: message, status: "error" });
        setState({ providerStatus: "error" });
        this.toast(message, "error");
      }
    } finally {
      this.abortController = null;
      this.streamingMessageId = null;
      setState({ generating: false });
      await this.reloadConversations();
      this.renderSidebarOnly();
      this.renderMain(true);
    }
  }

  appendToken(messageId, token) {
    this.streamedContent += token;
    if (!this.streamBubble) {
      const node = this.threadEl?.querySelector(`[data-id="${messageId}"]`);
      this.streamBubble = node?.__bubble || null;
    }
    if (this.streamBubble) {
      this.streamBubble.textContent = this.streamedContent;
    }
    this.scrollToBottom();
  }

  updateLocalMessage(id, patch) {
    const messages = this.state.messages.map((m) => (m.id === id ? { ...m, ...patch } : m));
    setState({ messages });
  }

  scrollToBottom() {
    if (this.scrollEl) this.scrollEl.scrollTop = this.scrollEl.scrollHeight;
  }

  stopGeneration() {
    if (this.abortController) this.abortController.abort();
    this.ai.cancel();
  }

  async regenerate(message) {
    if (this.state.generating) return;
    const conversationId = this.state.activeConversationId;
    if (!conversationId) return;

    const history = this.buildHistory(message.timestamp);
    if (!history.length) return;

    setState({ errorNotice: null });

    if (!this.ai.isConfigured()) {
      setState({
        errorNotice:
          "No AI model configured. Connect a local model or configure an online endpoint in Settings.",
      });
      this.renderMain(true);
      return;
    }

    await updateMessage(message.id, { content: "", status: "streaming" });
    this.updateLocalMessage(message.id, { content: "", status: "streaming" });
    this.streamedContent = "";
    this.streamingMessageId = message.id;
    setState({ generating: true });
    this.renderMain(true);

    this.abortController = new AbortController();
    try {
      const { content } = await this.ai.generate(history, {
        signal: this.abortController.signal,
        onToken: (token) => this.appendToken(message.id, token),
      });
      const finalContent = content || this.streamedContent;
      await updateMessage(message.id, { content: finalContent, status: "complete" });
      await touchConversation(conversationId);
      this.updateLocalMessage(message.id, { content: finalContent, status: "complete" });
      setState({ providerStatus: "ready" });
    } catch (err) {
      if (err instanceof CancelledError || err?.code === "CANCELLED") {
        this.toast("Generation stopped.");
        await updateMessage(message.id, {
          content: this.streamedContent,
          status: this.streamedContent ? "complete" : "error",
        });
        this.updateLocalMessage(message.id, {
          content: this.streamedContent,
          status: this.streamedContent ? "complete" : "error",
        });
      } else {
        const text = err?.message || "The AI request failed.";
        await updateMessage(message.id, { content: text, status: "error" });
        this.updateLocalMessage(message.id, { content: text, status: "error" });
        setState({ providerStatus: "error" });
        this.toast(text, "error");
      }
    } finally {
      this.abortController = null;
      this.streamingMessageId = null;
      setState({ generating: false });
      this.renderMain(true);
    }
  }

  async copyMessage(message) {
    try {
      await copyText(message.content);
      this.toast("Copied to clipboard.", "success");
    } catch {
      this.toast("Could not copy.", "error");
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Settings & data                                                        */
  /* ---------------------------------------------------------------------- */

  setTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    setState({ theme });
    setSetting("theme", theme).catch(() => {});
  }

  async saveProviderConfig(config) {
    const saved = await saveProviderSettings(config);
    setState({ provider: saved });
    this.ai.setConfig(saved);
    await this.refreshProviderStatus();
    this.toast("AI configuration saved.", "success");
    return saved;
  }

  async checkConnection() {
    const result = await this.ai.checkConnection();
    setState({ providerStatus: result.connected ? "ready" : "error" });
    this.refreshStatus();
    return result;
  }

  async refreshProviderStatus() {
    if (this.state.provider.provider === "none") {
      setState({ providerStatus: "idle" });
      this.refreshStatus();
      return;
    }
    const result = await this.ai.checkConnection();
    setState({ providerStatus: result.connected ? "ready" : "error" });
    this.refreshStatus();
  }

  async getStorageUsageText() {
    const { usage, quota } = await getStorageEstimate();
    if (!quota) return "unavailable";
    return `${formatBytes(usage)} of ${formatBytes(quota)}`;
  }

  async exportData() {
    try {
      const data = await exportConversations();
      const stamp = new Date().toISOString().slice(0, 10);
      downloadFile(`raj-ai-conversations-${stamp}.json`, JSON.stringify(data, null, 2));
      this.toast("Export ready.", "success");
    } catch (err) {
      this.toast(`Export failed: ${err.message}`, "error");
    }
  }

  async importData(file) {
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      const count = await importConversations(data);
      await this.reloadConversations();
      this.renderSidebarOnly();
      this.renderMain(true);
      this.toast(`Imported ${count} conversation(s).`, "success");
    } catch (err) {
      this.toast(`Import failed: ${err.message}`, "error");
    }
  }

  async clearHistory() {
    if (!window.confirm("Delete ALL conversations? This cannot be undone.")) return;
    try {
      const { deleteConversation: remove } = await import("../storage/conversations.js");
      for (const conv of this.state.conversations) await remove(conv.id);
      setState({ conversations: [], activeConversationId: null, messages: [] });
      this.renderSidebarOnly();
      this.renderMain(true);
      this.toast("All chat history cleared.", "success");
    } catch (err) {
      this.toast(`Failed to clear history: ${err.message}`, "error");
    }
  }

  async clearCache() {
    const ok = await clearAppCache();
    this.toast(ok ? "Cached files cleared." : "Cache API unavailable.", ok ? "success" : "error");
  }

  /* ---------------------------------------------------------------------- */
  /* Misc                                                                   */
  /* ---------------------------------------------------------------------- */

  onNetworkChange() {
    this.refreshStatus();
    if (this.state.view === "chat") this.renderMain(true);
    if (!this.state.online) {
      this.toast("You're offline. Chats remain available locally.", "error");
    }
  }

  toast(message, type = "") {
    if (!this.toastHost) return;
    const node = el("div", { class: `toast ${type}`.trim(), text: message });
    this.toastHost.append(node);
    setTimeout(() => {
      node.style.opacity = "0";
      setTimeout(() => node.remove(), 250);
    }, 3200);
  }
}

export default App;
