import { el } from "../utils/helpers.js";

export function StatusIndicator(state) {
  const isLocal = state.provider?.provider === "local";
  const ready = state.providerStatus === "ready";
  const loading = state.modelLoading || state.providerStatus === "loading";
  const modelId = state.localEngine?.modelId;

  let label;
  let cls;

  if (loading) {
    label = "Loading model";
    cls = "ready";
  } else if (ready && isLocal) {
    // Local inference runs without any network, so it is "ready" even offline.
    label = state.online ? "Local ready" : "Offline ready";
    cls = "ready";
  } else if (!state.online) {
    label = "Offline";
    cls = "offline";
  } else if (ready) {
    label = "Online";
    cls = "online";
  } else if (state.providerStatus === "error") {
    label = "AI unavailable";
    cls = "error";
  } else if (state.providerStatus === "idle") {
    label = isLocal ? "No model" : "Online";
    cls = "offline";
  } else if (state.providerStatus === "unknown") {
    label = "Checking…";
    cls = "";
  } else {
    label = "Online";
    cls = "online";
  }

  const title = modelId ? `Model: ${modelId}` : label;
  return el("span", { class: `status-pill ${cls}`.trim(), attrs: { title } }, [
    el("span", { class: "status-dot" }),
    el("span", { class: "status-label", text: label }),
  ]);
}
