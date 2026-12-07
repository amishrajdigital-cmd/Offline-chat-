import { el } from "../utils/helpers.js";

export function StatusIndicator(state) {
  let label = "Offline";
  let cls = "offline";

  if (!state.online) {
    label = "Offline";
    cls = "offline";
  } else if (state.modelLoading || state.providerStatus === "loading") {
    label = "Loading model";
    cls = "ready";
  } else if (state.providerStatus === "ready") {
    label = "AI ready";
    cls = "ready";
  } else if (state.providerStatus === "error") {
    label = "AI unavailable";
    cls = "error";
  } else if (state.providerStatus === "idle") {
    label = state.provider.provider === "local" ? "No model" : "Online";
    cls = "offline";
  } else if (state.providerStatus === "unknown") {
    label = "Checking…";
    cls = "";
  } else {
    label = "Online";
    cls = "online";
  }

  return el("span", { class: `status-pill ${cls}` }, [
    el("span", { class: "status-dot" }),
    el("span", { class: "status-label", text: label }),
  ]);
}
