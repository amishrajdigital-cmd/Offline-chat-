import { el } from "../utils/helpers.js";
import { ModelManager } from "./ModelManager.js";

export function ModelSelector(app) {
  const state = app.state;
  const panel = el("section", { class: "panel", attrs: { "aria-label": "Models" } });

  panel.append(ModelManager(app));

  const remote = el("div", { class: "panel-inner" }, [
    el("div", { class: "section" }, [
      el("h3", { text: "Remote endpoint (optional)" }),
      el("p", {
        class: "hint",
        text:
          "Online inference is optional and never used as a silent fallback. Configure a base URL, model and server-side API key to enable it.",
      }),
      el("div", { class: "hint", text: `Provider: ${state.provider.provider}` }),
      el("div", { class: "hint", text: `Model: ${state.provider.model || "not set"}` }),
      el("div", { class: "hint", text: `Base URL: ${state.provider.baseUrl || "not set"}` }),
      el("div", { class: "btn-row" }, [
        el("button", {
          class: "btn",
          type: "button",
          text: "Configure remote endpoint",
          onClick: () => app.setView("settings"),
        }),
      ]),
    ]),
  ]);

  panel.append(remote);
  return panel;
}
