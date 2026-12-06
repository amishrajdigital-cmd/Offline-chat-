import { el } from "../utils/helpers.js";
import { providerRegistry } from "../ai/ProviderRegistry.js";

function modelCard(app, { id, title, description, configured }) {
  const card = el("div", { class: "section" }, [
    el("div", { class: "field" }, [
      el("label", { attrs: { style: "display:flex;align-items:center;justify-content:space-between" } }, [
        el("span", { text: title }),
        el("span", {
          class: "status-pill",
          attrs: { style: "font-weight:600" },
          text: configured ? "Selected" : "Available",
        }),
      ]),
      el("p", { class: "hint", text: description }),
    ]),
    el("div", { class: "btn-row" }, [
      el("button", {
        class: "btn",
        type: "button",
        text: configured ? "Reconfigure" : "Configure",
        onClick: () => app.setView("settings"),
      }),
    ]),
  ]);
  return card;
}

export function ModelSelector(app) {
  const state = app.state;
  const panel = el("section", { class: "panel", attrs: { "aria-label": "Models" } });
  const inner = el("div", { class: "panel-inner" });

  inner.append(
    el("h2", { text: "Models" }),
    el("p", {
      class: "section-note",
      text:
        "RAJ AI uses a modular provider registry. Inference is performed by a configured endpoint — nothing is simulated locally.",
    })
  );

  const current = state.provider;
  inner.append(
    el("div", { class: "section" }, [
      el("h3", { text: "Current model" }),
      el("div", { class: "hint", text: `Provider: ${current.provider || "none"}` }),
      el("div", { class: "hint", text: `Model: ${current.model || "not set"}` }),
      el("div", { class: "hint", text: `Base URL: ${current.baseUrl || "not set"}` }),
      el("div", { class: "hint", text: `Status: ${state.providerStatus}` }),
    ])
  );

  for (const id of providerRegistry.list()) {
    const configured = current.provider === id;
    inner.append(
      modelCard(app, {
        id,
        title: id === "local" ? "Local runtime" : "Remote endpoint",
        description:
          id === "local"
            ? "Connect an [OI]-compatible local server such as Ollama or llama.cpp. Availability depends on the runtime being installed and running."
            : "Connect an external [OI]-compatible chat completions API. Requires network access and a server-side API key.",
        configured,
      })
    );
  }

  panel.append(inner);
  return panel;
}
