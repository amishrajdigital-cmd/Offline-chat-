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
  const configured = state.provider.provider !== "none" && state.provider.baseUrl && state.provider.model;

  const note = configured
    ? "AI inference requires a reachable endpoint. If it is unavailable, responses will fail with a clear error."
    : "No AI model configured. Connect a local model or configure an online endpoint in Settings.";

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
        text: configured ? "Change model" : "Configure model",
        onClick: () => app.setView("settings"),
      }),
    ]),
  ]);
}
