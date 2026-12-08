import { el } from "../utils/helpers.js";
import { ChatMessage } from "./ChatMessage.js";

export function ChatWindow(app) {
  const state = app.state;
  const scroll = el("div", { class: "chat-scroll", attrs: { role: "log", "aria-live": "polite" } });
  const thread = el("div", { class: "chat-thread" });

  if (!state.messages.length && !state.generating) {
    thread.append(Welcome(app));
  } else {
    for (const message of state.messages) thread.append(ChatMessage(app, message));
  }

  if (state.errorNotice) {
    thread.append(
      el("div", { class: "msg assistant error" }, [
        el("div", { class: "msg-avatar", text: "!" }),
        el("div", { class: "msg-body" }, [
          el("div", { class: "bubble", text: state.errorNotice }),
        ]),
      ])
    );
  }

  scroll.append(thread);
  app.threadEl = thread;
  app.scrollEl = scroll;

  if (app.streamingMessageId) {
    const node = thread.querySelector(`[data-id="${app.streamingMessageId}"]`);
    if (node) app.streamBubble = node.__bubble;
  }

  requestAnimationFrame(() => {
    scroll.scrollTop = scroll.scrollHeight;
  });

  return scroll;
}

function Welcome(app) {
  const state = app.state;
  const provider = state.provider.provider;
  const isLocal = provider === "local";
  const localReady = isLocal && state.providerStatus === "ready";
  const configured = isLocal
    ? Boolean(state.provider.modelId)
    : provider === "remote" && Boolean(state.provider.baseUrl && state.provider.model);

  let note;
  if (localReady) {
    note = `Ready with ${state.localEngine?.modelId || "a local model"}. Everything runs on this device, offline.`;
  } else if (isLocal) {
    note =
      "No local model is loaded yet. Open Models to import or download a GGUF model, then load it to chat offline.";
  } else if (configured) {
    note = "Online mode. Responses come from your configured endpoint.";
  } else {
    note =
      "No AI model configured. Load a local model for offline chat, or configure an online endpoint in Settings.";
  }

  return el("div", { class: "welcome" }, [
    el("div", { class: "welcome-logo", text: "R" }),
    el("h1", { text: "RAJ AI" }),
    el(
      "p",
      {
        text:
          "Your local-first AI assistant. Chats are saved on this device and remain available offline.",
      }
    ),
    el("div", { class: "provider-note", text: note }),
    el("div", { class: "btn-row", attrs: { style: "justify-content:center;margin-top:1rem" } }, [
      el("button", {
        class: "btn",
        type: "button",
        text: isLocal ? "Manage local models" : configured ? "Change model" : "Configure model",
        onClick: () => app.setView(isLocal ? "models" : "settings"),
      }),
    ]),
  ]);
}
