import { el } from "../utils/helpers.js";
import { formatBytes } from "../storage/settings.js";
import { iconEl } from "../utils/icons.js";
import { isNativePlatform } from "../services/nativeBridge.js";

function badge(text, tone = "") {
  return el("span", { class: `badge ${tone}`.trim(), text });
}

function compatBadge(model) {
  if (!model.valid) return badge("Invalid file", "bad");
  if (!model.compatible) return badge("Incompatible", "bad");
  if (model.warnings?.length) return badge("Works, with warnings", "warn");
  return badge("Compatible", "good");
}

function modelCard(app, model) {
  const loaded = app.state.localEngine?.modelId === model.id;
  const selected = app.state.provider.provider === "local" && app.state.provider.modelId === model.id;
  const busy = app.state.generating;

  const card = el("div", { class: `model-card${loaded ? " loaded" : ""}` });

  const head = el("div", { class: "model-head" }, [
    el("div", { class: "model-title" }, [
      el("strong", { text: model.id }),
      loaded ? badge("Loaded", "good") : selected ? badge("Selected", "accent") : null,
    ]),
    el("div", { class: "model-tags" }, [
      badge(model.architecture || "unknown", "muted"),
      badge(model.quantization || "unknown", "muted"),
      badge(formatBytes(model.fileSize || 0), "muted"),
      compatBadge(model),
    ]),
  ]);

  const meta = el("div", { class: "model-meta" }, [
    model.contextLength ? `ctx ${model.contextLength}` : null,
    model.memory?.totalMb ? `~${model.memory.totalMb} MB RAM` : null,
    model.parameters ? `${model.parameters} params` : null,
  ].filter(Boolean).join(" · "));

  card.append(head, meta);

  if (model.issues?.length) {
    card.append(
      el("ul", { class: "model-issues" }, model.issues.map((i) => el("li", { text: i })))
    );
  }
  if (model.warnings?.length) {
    card.append(
      el("ul", { class: "model-warnings" }, model.warnings.map((w) => el("li", { text: w })))
    );
  }

  const actions = el("div", { class: "btn-row" });

  if (model.compatible) {
    if (loaded) {
      actions.append(
        el("button", {
          class: "btn",
          type: "button",
          text: "Unload",
          disabled: busy,
          onClick: () => app.unloadLocalModel(),
        })
      );
    } else {
      actions.append(
        el("button", {
          class: "btn primary",
          type: "button",
          text: "Load & use",
          disabled: busy || app.state.modelLoading,
          onClick: () => app.loadLocalModel(model.id),
        })
      );
    }
    if (!selected) {
      actions.append(
        el("button", {
          class: "btn",
          type: "button",
          text: "Select",
          onClick: () => app.selectLocalModel(model.id),
        })
      );
    }
  }

  actions.append(
    el("button", {
      class: "btn danger",
      type: "button",
      text: "Delete",
      disabled: loaded || busy,
      onClick: () => app.deleteLocalModel(model.id),
    })
  );

  card.append(actions);
  return card;
}

function catalogCard(app, entry, installed, download) {
  const card = el("div", { class: "model-card" });
  const active = download && download.id === entry.id;

  card.append(
    el("div", { class: "model-head" }, [
      el("div", { class: "model-title" }, [
        el("strong", { text: entry.name }),
        installed ? badge("Installed", "good") : null,
      ]),
      el("div", { class: "model-tags" }, [
        badge(entry.parameters, "muted"),
        badge(entry.quantization, "muted"),
        badge(formatBytes(entry.sizeBytes), "muted"),
        badge(`≥${entry.minRamMb} MB RAM`, "muted"),
      ]),
    ]),
    el("div", { class: "model-meta", text: entry.description }),
    el("div", { class: "model-meta", text: `License: ${entry.license} · ${entry.family}` })
  );

  if (active && (download.status === "downloading" || download.status === "complete")) {
    const percent = download.percent ?? 0;
    card.append(
      el("div", { class: "progress" }, [
        el("div", { class: "progress-bar", attrs: { style: `width:${percent}%` } }),
      ]),
      el("div", {
        class: "model-meta",
        text:
          download.status === "complete"
            ? "Download complete. Validating…"
            : `${percent}% · ${formatBytes(download.received)} / ${formatBytes(download.total)} · ${formatBytes(download.bytesPerSecond)}/s`,
      })
    );
    if (download.status === "downloading") {
      card.append(
        el("button", {
          class: "btn",
          type: "button",
          text: "Cancel download",
          onClick: () => app.cancelModelDownload(),
        })
      );
    }
  } else if (active && download.status === "error") {
    card.append(el("div", { class: "model-issues", text: download.error }));
  }

  if (!installed && !(active && download.status === "downloading")) {
    card.append(
      el("div", { class: "btn-row" }, [
        el("button", {
          class: "btn primary",
          type: "button",
          text: "Download",
          disabled: app.state.download?.status === "downloading",
          onClick: () => app.downloadModel(entry.id),
        }),
      ])
    );
  }

  return card;
}

function nativeModelCard(app, model) {
  const engine = app.state.localEngine;
  const loaded = Boolean(model.loaded) || engine?.modelId === model.id;
  const selected = app.state.provider.provider === "local" && app.state.provider.modelId === model.id;
  const busy = app.state.generating || app.state.modelLoading;
  const compatible = model.compatible !== false && model.valid !== false;

  const card = el("div", { class: `model-card${loaded ? " loaded" : ""}` });
  card.append(
    el("div", { class: "model-head" }, [
      el("div", { class: "model-title" }, [
        el("strong", { text: model.id }),
        loaded ? badge("Loaded", "good") : selected ? badge("Selected", "accent") : null,
      ]),
      el("div", { class: "model-tags" }, [
        badge(model.architecture || "unknown", "muted"),
        badge(model.quantization || "unknown", "muted"),
        badge(formatBytes(model.fileSizeBytes || 0), "muted"),
        compatible ? badge("Compatible", "good") : badge("Incompatible", "bad"),
      ]),
    ])
  );

  const meta = [
    model.contextLength ? `ctx ${model.contextLength}` : null,
    model.memory?.totalMb ? `~${model.memory.totalMb} MB RAM` : null,
    model.blockCount ? `${model.blockCount} layers` : null,
    model.name || null,
  ]
    .filter(Boolean)
    .join(" · ");
  if (meta) card.append(el("div", { class: "model-meta", text: meta }));

  for (const issue of model.issues || []) {
    card.append(el("div", { class: "model-issues", text: issue }));
  }
  for (const warning of model.warnings || []) {
    card.append(el("div", { class: "model-warnings", text: warning }));
  }

  const actions = el("div", { class: "btn-row" });
  if (compatible) {
    if (loaded) {
      actions.append(
        el("button", {
          class: "btn",
          type: "button",
          text: "Unload",
          disabled: busy,
          onClick: () => app.unloadLocalModel(),
        })
      );
    } else {
      actions.append(
        el("button", {
          class: "btn primary",
          type: "button",
          text: "Load & use",
          disabled: busy || !compatible,
          onClick: () => app.loadLocalModel(model.id),
        })
      );
    }
    if (!selected) {
      actions.append(
        el("button", {
          class: "btn",
          type: "button",
          text: "Select",
          onClick: () => app.selectLocalModel(model.id),
        })
      );
    }
  }
  actions.append(
    el("button", {
      class: "btn danger",
      type: "button",
      text: "Delete",
      disabled: loaded || busy,
      onClick: () => app.deleteNativeModel(model.id),
    })
  );
  card.append(actions);
  return card;
}

function nativeModelManager(app) {
  const state = app.state;
  const engine = state.localEngine;
  const native = state.nativeRuntime;
  const wrap = el("div", { class: "panel-inner" });

  wrap.append(
    el("h2", { text: "Local AI (Android)" }),
    el("p", {
      class: "section-note",
      text:
        "On-device inference with llama.cpp (compiled into the app). Models run entirely offline on this phone. Nothing is sent to the internet unless you explicitly configure a remote provider.",
    })
  );

  const runtimeSection = el("div", { class: "section" }, [el("h3", { text: "Runtime" })]);
  if (!engine) {
    runtimeSection.append(el("p", { class: "hint", text: "Checking native inference engine…" }));
  } else {
    const d = native?.device || {};
    const m = native?.memory || {};
    runtimeSection.append(
      el("div", { class: "kv-grid" }, [
        el("span", { text: "Engine" }),
        el("span", { text: `${engine.engine || "native"} (${engine.backend || "cpu"})` }),
        el("span", { text: "Runtime" }),
        el("span", { text: `${engine.runtime}${engine.version ? ` · ${engine.version}` : ""}` }),
        el("span", { text: "Status" }),
        el("span", { text: engine.status || "idle" }),
        el("span", { text: "Model" }),
        el("span", { text: engine.modelId || "none loaded" }),
        el("span", { text: "Context" }),
        el("span", { text: engine.contextSize ? `${engine.contextSize} tokens` : "—" }),
        el("span", { text: "Threads" }),
        el("span", { text: engine.threads ? String(engine.threads) : "—" }),
        el("span", { text: "Device" }),
        el("span", { text: [d.manufacturer, d.model].filter(Boolean).join(" ") || "—" }),
        el("span", { text: "Free RAM" }),
        el("span", { text: m.freeMb != null ? `${m.freeMb} MB / ${m.totalMb} MB` : "—" }),
        el("span", { text: "Models folder" }),
        el("span", { class: "mono", text: state.nativeModelsDir || "app-private storage" }),
      ])
    );
    if (engine.runtime !== "available" && (engine.runtimeError || engine.error)) {
      runtimeSection.append(
        el("p", { class: "model-issues", text: engine.runtimeError || engine.error })
      );
    }
  }
  runtimeSection.append(
    el("div", { class: "btn-row" }, [
      el("button", {
        class: "btn",
        type: "button",
        text: "Refresh",
        onClick: async () => {
          await app.refreshNativeRuntime();
          await app.refreshLocalStatus({ rerender: true });
          await app.loadNativeModels();
        },
      }),
    ])
  );
  wrap.append(runtimeSection);

  const installed = el("div", { class: "section" }, [el("h3", { text: "Installed models" })]);
  const models = state.nativeModels || [];
  if (!models.length) {
    installed.append(
      el("p", {
        class: "hint",
        text: "No GGUF models on this device yet. Import a .gguf file (for example a small Q4_K_M model) to get started.",
      })
    );
  } else {
    for (const model of models) installed.append(nativeModelCard(app, model));
  }
  installed.append(
    el("div", { class: "btn-row" }, [
      el(
        "button",
        {
          class: "btn primary",
          type: "button",
          text: state.nativeImporting ? "Importing…" : "Import GGUF model",
          disabled: state.nativeImporting,
          onClick: () => app.importNativeModel(),
        },
        [iconEl("upload", 15)]
      ),
    ]),
    el("p", {
      class: "hint",
      text:
        "Imports are copied into the app's private storage. Large models (1–4 GB) take a while and need enough free space and RAM. Models are never downloaded automatically.",
    })
  );
  wrap.append(installed);

  /* Download by URL — the only online step; generation stays offline */
  const downloadSection = el("div", { class: "section" }, [el("h3", { text: "Download from URL" })]);
  const download = state.nativeDownload;
  if (download && download.status === "downloading") {
    const percent = download.percent ?? 0;
    downloadSection.append(
      el("div", { class: "progress" }, [
        el("div", { class: "progress-bar", attrs: { style: `width:${percent}%` } }),
      ]),
      el("div", {
        class: "model-meta",
        text: `${percent}% · ${formatBytes(download.received || 0)}${
          download.total ? ` / ${formatBytes(download.total)}` : ""
        }`,
      }),
      el("div", { class: "btn-row" }, [
        el("button", {
          class: "btn",
          type: "button",
          text: "Cancel download",
          onClick: () => app.cancelNativeDownload(),
        }),
      ])
    );
  } else {
    const urlInput = el("input", {
      type: "url",
      placeholder: "https://huggingface.co/…/model.Q4_K_M.gguf",
      attrs: { "aria-label": "GGUF download URL", spellcheck: "false" },
    });
    downloadSection.append(
      el("div", { class: "field" }, [
        el("label", { text: "GGUF file URL" }),
        urlInput,
        el("span", {
          class: "hint",
          text: "Direct HTTPS link to a .gguf file (e.g. Hugging Face). Downloading requires internet; after that, inference is fully offline.",
        }),
      ]),
      el("div", { class: "btn-row" }, [
        el(
          "button",
          {
            class: "btn primary",
            type: "button",
            text: "Download",
            onClick: () => app.downloadNativeModel(urlInput.value),
          },
          [iconEl("download", 15)]
        ),
      ])
    );
  }
  wrap.append(downloadSection);

  return wrap;
}

export function ModelManager(app) {
  if (isNativePlatform()) return nativeModelManager(app);
  const state = app.state;
  const engine = state.localEngine;
  const wrap = el("div", { class: "panel-inner" });

  wrap.append(
    el("h2", { text: "Local AI" }),
    el("p", {
      class: "section-note",
      text:
        "Real offline inference with llama.cpp and GGUF models. Downloads require internet; once a model is installed, generation runs entirely on this machine.",
    })
  );

  /* Runtime status */
  const runtimeSection = el("div", { class: "section" });
  runtimeSection.append(el("h3", { text: "Runtime" }));

  if (!engine) {
    runtimeSection.append(
      el("p", { class: "hint", text: "Checking local inference runtime…" })
    );
  } else if (engine.runtime !== "available") {
    runtimeSection.append(
      el("p", {
        class: "model-issues",
        text: `llama.cpp runtime unavailable: ${engine.runtimeError || "unknown reason"}`,
      }),
      el("p", {
        class: "hint",
        text: "Run `npm install` on the server to install node-llama-cpp, then reload.",
      })
    );
  } else {
    const loadedModel = engine.model;
    runtimeSection.append(
      el("div", { class: "kv-grid" }, [
        el("span", { text: "Backend" }),
        el("span", { text: engine.backend || "cpu" }),
        el("span", { text: "Runtime" }),
        el("span", { text: `llama.cpp ${engine.version || ""}`.trim() }),
        el("span", { text: "Status" }),
        el("span", { text: engine.status }),
        el("span", { text: "Model" }),
        el("span", { text: engine.modelId || "none loaded" }),
        el("span", { text: "Context" }),
        el("span", { text: engine.contextSize ? `${engine.contextSize} tokens` : "—" }),
        el("span", { text: "Threads" }),
        el("span", { text: engine.threads ? String(engine.threads) : "—" }),
        el("span", { text: "Load time" }),
        el("span", { text: engine.loadMs != null ? `${engine.loadMs} ms` : "—" }),
        el("span", { text: "Free RAM" }),
        el("span", { text: `${engine.memory?.freeMb ?? "?"} MB` }),
        el("span", { text: "Models folder" }),
        el("span", { class: "mono", text: engine.modelsDir || "models/" }),
      ])
    );

    if (loadedModel) {
      runtimeSection.append(
        el("div", { class: "model-meta", text: `File: ${loadedModel.filename} · ${formatBytes(loadedModel.fileSize)}` })
      );
    }
    if (engine.error) {
      runtimeSection.append(el("p", { class: "model-issues", text: engine.error }));
    }
    if (engine.lastStats) {
      runtimeSection.append(
        el("div", {
          class: "model-meta",
          text: `Last generation: ${engine.lastStats.tokens} tokens in ${engine.lastStats.ms} ms${engine.lastStats.tokensPerSecond ? ` · ${engine.lastStats.tokensPerSecond} tok/s` : ""}`,
        })
      );
    }
  }

  const refreshBtn = el("button", {
    class: "btn",
    type: "button",
    text: "Refresh status",
    onClick: () => app.refreshLocalStatus({ rerender: true }),
  });
  runtimeSection.append(el("div", { class: "btn-row" }, [refreshBtn]));
  wrap.append(runtimeSection);

  /* Engine preferences */
  const prefs = state.localPrefs || {};
  const ctxSelect = el("select", { attrs: { "aria-label": "Context size" } }, [
    el("option", { value: "1024", text: "1024 tokens (lowest memory)" }),
    el("option", { value: "2048", text: "2048 tokens (recommended)" }),
    el("option", { value: "4096", text: "4096 tokens" }),
    el("option", { value: "8192", text: "8192 tokens (high memory)" }),
  ]);
  ctxSelect.value = String(prefs.contextSize || 2048);

  const threadsInput = el("input", {
    type: "number",
    min: "1",
    max: "8",
    value: String(prefs.threads || 2),
    attrs: { "aria-label": "Threads" },
  });

  const autoLoadCheck = el("input", { type: "checkbox" });
  autoLoadCheck.checked = Boolean(prefs.autoLoad);

  wrap.append(
    el("div", { class: "section" }, [
      el("h3", { text: "Performance" }),
      el("div", { class: "field-row" }, [
        el("div", { class: "field" }, [
          el("label", { text: "Context size" }),
          ctxSelect,
          el("span", { class: "hint", text: "Smaller contexts use less RAM on Android." }),
        ]),
        el("div", { class: "field" }, [
          el("label", { text: "Threads" }),
          threadsInput,
          el("span", { class: "hint", text: "Use 1–2 threads on low-end phones." }),
        ]),
      ]),
      el("div", { class: "field" }, [
        el("label", { attrs: { style: "display:flex;align-items:center;gap:0.5rem" } }, [
          autoLoadCheck,
          "Load the last used model on server start",
        ]),
      ]),
      el("div", { class: "btn-row" }, [
        el("button", {
          class: "btn",
          type: "button",
          text: "Save performance settings",
          onClick: () =>
            app.saveLocalPrefs({
              contextSize: Number(ctxSelect.value),
              threads: Number(threadsInput.value),
              autoLoad: autoLoadCheck.checked,
            }),
        }),
      ]),
    ])
  );

  /* Installed models */
  const installed = el("div", { class: "section" }, [el("h3", { text: "Installed models" })]);
  if (!state.localModels.length) {
    installed.append(
      el("p", {
        class: "hint",
        text: "No GGUF models installed yet. Download one below or import a .gguf file.",
      })
    );
  } else {
    for (const model of state.localModels) installed.append(modelCard(app, model));
  }

  const importInput = el("input", {
    type: "file",
    accept: ".gguf,application/octet-stream",
    attrs: { style: "display:none" },
  });
  importInput.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (file) await app.importLocalModel(file);
    importInput.value = "";
  });

  installed.append(
    el("div", { class: "btn-row" }, [
      el(
        "button",
        {
          class: "btn",
          type: "button",
          onClick: () => importInput.click(),
        },
        [iconEl("upload", 15), "Import .gguf file"]
      ),
    ]),
    el("p", {
      class: "hint",
      text: "On Android, copy GGUF files into the models folder shown above, or pick them here. Large files may take a while to upload.",
    }),
    importInput
  );
  wrap.append(installed);

  /* Catalog */
  const installedIds = new Set(state.localModels.map((m) => m.id));
  const catalog = el("div", { class: "section" }, [el("h3", { text: "Download models" })]);
  catalog.append(
    el("p", {
      class: "hint",
      text: "Sizes and RAM guidance are for the exact GGUF files. Downloads are the only online step; inference stays offline.",
    })
  );
  for (const entry of state.localCatalog || []) {
    catalog.append(catalogCard(app, entry, installedIds.has(entry.id), state.download));
  }
  if (!state.localCatalog?.length) {
    catalog.append(el("p", { class: "hint", text: "Catalog unavailable." }));
  }
  wrap.append(catalog);

  return wrap;
}
