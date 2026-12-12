import { el } from "../utils/helpers.js";
import { iconEl } from "../utils/icons.js";
import { isNativePlatform } from "../services/nativeBridge.js";
import { getApiBase, setApiBase } from "../services/apiBase.js";

function field(label, control, hint) {
  return el("div", { class: "field" }, [
    el("label", { text: label }),
    control,
    hint ? el("span", { class: "hint", text: hint }) : null,
  ]);
}

export function Settings(app) {
  const state = app.state;
  const cfg = state.provider;
  const panel = el("section", { class: "panel", attrs: { "aria-label": "Settings" } });
  const inner = el("div", { class: "panel-inner" });

  inner.append(el("h2", { text: "Settings" }));

  /* Appearance */
  const themeSelect = el("select", { attrs: { "aria-label": "Theme" } }, [
    el("option", { value: "dark", text: "Dark" }),
    el("option", { value: "light", text: "Light" }),
  ]);
  themeSelect.value = state.theme;
  themeSelect.addEventListener("change", (e) => app.setTheme(e.target.value));

  inner.append(
    el("div", { class: "section" }, [
      el("h3", { text: "Appearance" }),
      field("Theme", themeSelect, "Dark mode is the default."),
    ])
  );

  /* AI provider */
  const providerSelect = el("select", { attrs: { "aria-label": "Provider" } }, [
    el("option", { value: "none", text: "None (disabled)" }),
    el("option", { value: "remote", text: "Remote — external endpoint" }),
    el("option", { value: "local", text: "Local — on-device / local runtime" }),
  ]);
  providerSelect.value = cfg.provider || "none";

  const baseUrlInput = el("input", {
    type: "url",
    placeholder: "https://api.example.com/v1",
    value: cfg.baseUrl || "",
  });
  const modelInput = el("input", {
    type: "text",
    placeholder: "model-name",
    value: cfg.model || "",
  });
  const timeoutInput = el("input", {
    type: "number",
    min: "1000",
    max: "600000",
    step: "1000",
    value: String(cfg.timeout || 60000),
  });
  const streamCheck = el("input", { type: "checkbox" });
  streamCheck.checked = cfg.streaming !== false;

  const localModelSelect = el("select", { attrs: { "aria-label": "Local model" } });
  localModelSelect.append(
    el("option", { value: "", text: "— No local model selected —" })
  );
  const availableModels = isNativePlatform() ? state.nativeModels || [] : state.localModels || [];
  for (const model of availableModels) {
    localModelSelect.append(
      el("option", {
        value: model.id,
        text: `${model.id}${model.compatible ? "" : " (incompatible)"}`,
      })
    );
  }
  localModelSelect.value = cfg.modelId || "";

  const runtimeSelect = el("select", { attrs: { "aria-label": "Local inference engine" } }, [
    el("option", { value: "auto", text: "Auto (native on Android, server on web)" }),
    el("option", { value: "native", text: "Native — Android RajAINative plugin" }),
    el("option", { value: "http", text: "HTTP — RAJ AI Node server" }),
  ]);
  runtimeSelect.value = cfg.runtime || "auto";

  const statusLine = el("div", {
    class: "hint",
    text: `Connection: ${state.providerStatus}`,
    attrs: { "aria-live": "polite" },
  });

  const saveBtn = el("button", {
    class: "btn primary",
    type: "button",
    text: "Save configuration",
    onClick: async () => {
      const saved = await app.saveProviderConfig({
        provider: providerSelect.value,
        baseUrl: baseUrlInput.value,
        model: modelInput.value,
        timeout: timeoutInput.value,
        streaming: streamCheck.checked,
        modelId: localModelSelect.value,
        contextSize: state.localPrefs?.contextSize,
        threads: state.localPrefs?.threads,
        runtime: runtimeSelect.value,
      });
      if (saved) statusLine.textContent = "Configuration saved.";
    },
  });

  const testBtn = el("button", {
    class: "btn",
    type: "button",
    text: "Test connection",
    onClick: async () => {
      statusLine.textContent = "Checking connection…";
      const result = await app.checkConnection();
      statusLine.textContent = result.connected
        ? "Connection looks good."
        : `Not connected: ${result.reason || "endpoint unavailable"}`;
    },
  });

  inner.append(
    el("div", { class: "section" }, [
      el("h3", { text: "AI provider" }),
      field("Provider", providerSelect),
      field(
        "Local model",
        localModelSelect,
        "Load a GGUF model in the Models tab. Local inference never falls back to the internet."
      ),
      field(
        "Local inference engine",
        runtimeSelect,
        "Native runs llama.cpp inside the Android app (offline). HTTP uses the RAJ AI Node server. Auto picks native on Android."
      ),
      field(
        "Base URL",
        baseUrlInput,
        "Remote only. The chat completions endpoint root, e.g. https://api.openai.com/v1"
      ),
      field("Remote model", modelInput, "The remote model identifier to request."),
      field("Request timeout (ms)", timeoutInput, "Between 1000 and 600000 ms."),
      el("div", { class: "field" }, [
        el("label", { attrs: { style: "display:flex;align-items:center;gap:0.5rem" } }, [
          streamCheck,
          "Stream responses",
        ]),
      ]),
      el("p", {
        class: "hint",
        text:
          "API keys are read from the server environment (AI_API_KEY) and are never stored in or sent to the browser.",
      }),
      el("div", { class: "btn-row" }, [saveBtn, testBtn]),
      statusLine,
    ])
  );

  /* Android: backend URL for optional online AI / server mode */
  if (isNativePlatform()) {
    const apiBaseInput = el("input", {
      type: "url",
      placeholder: "https://your-raj-ai-server.example.com",
      value: getApiBase(),
    });
    inner.append(
      el("div", { class: "section" }, [
        el("h3", { text: "Server (online mode)" }),
        field(
          "RAJ AI backend URL",
          apiBaseInput,
          "Optional. The Android WebView has no bundled server, so remote AI and HTTP local inference need a hosted RAJ AI backend. Leave empty for fully offline/native mode. Never enter API keys here."
        ),
        el("div", { class: "btn-row" }, [
          el("button", {
            class: "btn",
            type: "button",
            text: "Save server URL",
            onClick: () => {
              setApiBase(apiBaseInput.value);
              statusLine.textContent = apiBaseInput.value
                ? "Server URL saved. Reload to apply."
                : "Server URL cleared.";
            },
          }),
        ]),
      ])
    );
  }

  /* Storage */
  const usageText = el("span", { class: "hint", text: "Calculating…" });
  app.getStorageUsageText().then((text) => {
    usageText.textContent = text;
  });

  const importInput = el("input", {
    type: "file",
    accept: "application/json,.json",
    attrs: { style: "display:none" },
  });
  importInput.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (file) await app.importData(file);
    importInput.value = "";
  });

  inner.append(
    el("div", { class: "section" }, [
      el("h3", { text: "Storage & data" }),
      el("div", { class: "hint" }, ["Local storage used: ", usageText]),
      el("div", { class: "btn-row" }, [
        el(
          "button",
          {
            class: "btn",
            type: "button",
            onClick: () => app.exportData(),
          },
          [iconEl("download", 15), "Export conversations"]
        ),
        el(
          "button",
          {
            class: "btn",
            type: "button",
            onClick: () => importInput.click(),
          },
          [iconEl("upload", 15), "Import conversations"]
        ),
        el("button", {
          class: "btn",
          type: "button",
          text: "Clear cached app files",
          onClick: () => app.clearCache(),
        }),
        el("button", {
          class: "btn danger",
          type: "button",
          text: "Clear all chat history",
          onClick: () => app.clearHistory(),
        }),
      ]),
      importInput,
    ])
  );

  panel.append(inner);
  return panel;
}
