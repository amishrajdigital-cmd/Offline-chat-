import { logger } from "../utils/logger.js";

export async function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) {
    logger.warn("Service workers are not supported in this browser.");
    return null;
  }
  try {
    const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    logger.info("Service worker registered.");
    registration.addEventListener("updatefound", () => {
      logger.info("Service worker update found.");
    });
    return registration;
  } catch (err) {
    logger.warn("Service worker registration failed:", err?.message || err);
    return null;
  }
}
