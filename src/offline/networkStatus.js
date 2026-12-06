import { setState } from "../app/state.js";
import { logger } from "../utils/logger.js";

export function initNetworkStatus(onChange) {
  const update = () => {
    const online = navigator.onLine;
    setState({ online });
    if (onChange) onChange(online);
    logger.debug("Network:", online ? "online" : "offline");
  };

  window.addEventListener("online", update);
  window.addEventListener("offline", update);
  update();

  return () => {
    window.removeEventListener("online", update);
    window.removeEventListener("offline", update);
  };
}

export function isOnline() {
  return typeof navigator === "undefined" ? true : navigator.onLine;
}
