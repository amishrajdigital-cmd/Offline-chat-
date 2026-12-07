/**
 * Base URL for RAJ AI server API calls.
 *
 * On the web the app is served by the same Node server, so the base is empty
 * (relative URLs). Inside the Android app the WebView is served from
 * https://localhost and has no bundled server, so an operator/user can point
 * the app at a hosted RAJ AI backend. The URL is stored locally and can be
 * injected at build time with `window.__RAJ_API_BASE__`.
 *
 * Never put credentials in this value; API keys stay on the backend.
 */
const STORAGE_KEY = "raj-api-base";

function clean(url) {
  return String(url || "").trim().replace(/\/+$/, "");
}

export function getApiBase() {
  try {
    const stored = clean(globalThis.localStorage?.getItem(STORAGE_KEY));
    if (stored) return stored;
  } catch {
    /* localStorage may be unavailable */
  }
  const injected = clean(globalThis.__RAJ_API_BASE__);
  return injected;
}

export function setApiBase(url) {
  const value = clean(url);
  try {
    if (value) globalThis.localStorage?.setItem(STORAGE_KEY, value);
    else globalThis.localStorage?.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
  return value;
}

/** Prefix an API path with the configured base (relative on web). */
export function apiUrl(path) {
  const base = getApiBase();
  const suffix = path.startsWith("/") ? path : `/${path}`;
  return base ? `${base}${suffix}` : suffix;
}
