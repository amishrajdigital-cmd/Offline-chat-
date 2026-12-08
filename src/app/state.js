export const initialState = {
  ready: false,
  online: typeof navigator !== "undefined" ? navigator.onLine : true,
  theme: "dark",
  conversations: [],
  activeConversationId: null,
  messages: [],
  generating: false,
  searchQuery: "",
  view: "chat",
  providerStatus: "unknown",
  provider: {
    provider: "none",
    baseUrl: "",
    model: "",
    timeout: 60000,
    streaming: true,
    modelId: "",
    contextSize: 2048,
    threads: 2,
    maxTokens: 512,
  },
  storagePersistent: true,
  localEngine: null,
  nativeRuntime: null,
  nativeModels: [],
  nativeModelsDir: null,
  nativeImporting: false,
  nativeDownload: null,
  localModels: [],
  localCatalog: [],
  download: null,
  modelLoading: false,
  localPrefs: { contextSize: 2048, threads: 2, autoLoad: false },
};

let state = { ...initialState };
const listeners = new Set();

export function getState() {
  return state;
}

export function setState(patch) {
  state = { ...state, ...patch };
  for (const listener of listeners) {
    try {
      listener(state);
    } catch {
      /* ignore listener errors */
    }
  }
  return state;
}

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function resetState() {
  state = { ...initialState };
  for (const listener of listeners) listener(state);
}
