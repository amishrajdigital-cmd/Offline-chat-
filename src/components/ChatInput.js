import { el } from "../utils/helpers.js";
import { iconEl } from "../utils/icons.js";
import { MAX_MESSAGE_LENGTH } from "../utils/validation.js";

export function ChatInput(app) {
  const state = app.state;
  const wrap = el("div", { class: "composer-wrap" });
  const composer = el("div", { class: "composer" });

  const textarea = el("textarea", {
    rows: 1,
    placeholder: "Message RAJ AI…",
    attrs: { "aria-label": "Message input", maxlength: String(MAX_MESSAGE_LENGTH) },
  });

  const sendBtn = el(
    "button",
    {
      class: "send-btn",
      type: "button",
      disabled: true,
      attrs: { title: "Send", "aria-label": "Send message" },
      onClick: () => submit(),
    },
    [iconEl("send", 17)]
  );

  const stopBtn = el(
    "button",
    {
      class: "stop-btn",
      type: "button",
      attrs: { title: "Stop generating", "aria-label": "Stop generating" },
      onClick: () => app.stopGeneration(),
    },
    [iconEl("stop", 15)]
  );

  function autoResize() {
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 144)}px`;
  }

  function updateState() {
    sendBtn.disabled = !textarea.value.trim() || state.generating;
  }

  textarea.addEventListener("input", () => {
    autoResize();
    updateState();
  });

  textarea.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      submit();
    }
  });

  function submit() {
    const text = textarea.value.trim();
    if (!text || state.generating) return;
    textarea.value = "";
    autoResize();
    updateState();
    app.sendMessage(text);
  }

  composer.append(textarea, state.generating ? stopBtn : sendBtn);

  const localReady = state.provider?.provider === "local" && state.providerStatus === "ready";
  const hint = el("div", {
    class: "composer-hint",
    text: localReady
      ? state.online
        ? "On-device model · works offline · Enter to send"
        : "Offline — running entirely on this device."
      : state.online
        ? "Enter to send · Shift + Enter for a new line"
        : "You're offline — messages are saved locally.",
  });

  wrap.append(composer, hint);
  app.composerTextarea = textarea;

  requestAnimationFrame(() => {
    if (window.matchMedia("(min-width: 821px)").matches) textarea.focus();
  });

  return wrap;
}
