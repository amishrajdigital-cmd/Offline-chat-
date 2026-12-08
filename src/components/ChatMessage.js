import { el, formatTime } from "../utils/helpers.js";
import { iconEl } from "../utils/icons.js";

export function ChatMessage(app, message) {
  const isUser = message.role === "user";
  const wrap = el("div", {
    class: `msg ${isUser ? "user" : "assistant"}${message.status === "error" ? " error" : ""}`,
    dataset: { id: message.id },
  });

  const avatar = el("div", {
    class: "msg-avatar",
    text: isUser ? "You" : "R",
    attrs: { "aria-hidden": "true" },
  });

  const bubble = el("div", { class: "bubble" });
  if (message.status === "loading") {
    bubble.append(
      el("span", { class: "typing", attrs: { "aria-label": "Loading model" } }, [
        el("span"),
        el("span"),
        el("span"),
      ]),
      el("span", { class: "loading-label", text: " Loading model…" })
    );
  } else if (message.status === "streaming" && !message.content) {
    bubble.append(
      el("span", { class: "typing", attrs: { "aria-label": "Generating response" } }, [
        el("span"),
        el("span"),
        el("span"),
      ])
    );
  } else {
    bubble.textContent = message.content || "";
  }

  const meta = el("div", { class: "msg-meta" }, [
    el("span", { text: formatTime(message.timestamp) }),
  ]);

  if (message.model) meta.append(el("span", { text: message.model }));
  if (message.stats?.tokens) {
    const tps =
      message.stats.tokensPerSecond ||
      (message.stats.ms ? message.stats.tokens / (message.stats.ms / 1000) : 0);
    meta.append(
      el("span", {
        class: "msg-stats",
        text: `${message.stats.tokens} tok${tps ? ` · ${tps.toFixed(1)} tok/s` : ""}`,
      })
    );
  }

  const actions = el("div", { class: "msg-actions" });
  if (message.content) {
    actions.append(
      el(
        "button",
        {
          class: "icon-btn",
          type: "button",
          attrs: { title: "Copy", "aria-label": "Copy message" },
          onClick: () => app.copyMessage(message),
        },
        [iconEl("copy", 14)]
      )
    );
  }
  if (!isUser && message.status !== "streaming") {
    actions.append(
      el(
        "button",
        {
          class: "icon-btn",
          type: "button",
          attrs: { title: "Regenerate", "aria-label": "Regenerate response" },
          onClick: () => app.regenerate(message),
        },
        [iconEl("refresh", 14)]
      )
    );
  }
  if (actions.childElementCount) meta.append(actions);

  wrap.append(avatar, el("div", { class: "msg-body" }, [bubble, meta]));
  wrap.__bubble = bubble;
  return wrap;
}
