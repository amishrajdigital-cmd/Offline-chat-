import { App } from "./app/App.js";
import { logger } from "./utils/logger.js";

const root = document.getElementById("app");

function showFatalError(err) {
  logger.error("Fatal startup error:", err);
  if (!root) return;
  root.innerHTML = "";
  const box = document.createElement("div");
  box.className = "app-loading";
  const h = document.createElement("h2");
  h.textContent = "RAJ AI failed to start";
  const p = document.createElement("p");
  p.textContent = err?.message || "An unexpected error occurred.";
  const btn = document.createElement("button");
  btn.className = "btn primary";
  btn.textContent = "Reload";
  btn.addEventListener("click", () => location.reload());
  box.append(h, p, btn);
  root.append(box);
}

async function bootstrap() {
  try {
    const app = new App(root);
    window.__rajApp = app;
    await app.init();
  } catch (err) {
    showFatalError(err);
  }
}

bootstrap();
