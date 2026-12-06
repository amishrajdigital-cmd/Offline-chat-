const MAX_MESSAGE_LENGTH = 8000;

export function isValidMessage(text) {
  return typeof text === "string" && text.trim().length > 0 && text.length <= MAX_MESSAGE_LENGTH;
}

export function sanitizeMessage(text) {
  return String(text ?? "").trim().slice(0, MAX_MESSAGE_LENGTH);
}

export function isValidUrl(value) {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

export function normalizeBaseUrl(value) {
  if (!value) return "";
  return String(value).trim().replace(/\/+$/, "");
}

export function isValidTimeout(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 1000 && n <= 600000;
}

export function isPlainObject(value) {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

export function isValidRole(role) {
  return role === "user" || role === "assistant" || role === "system";
}

export { MAX_MESSAGE_LENGTH };
