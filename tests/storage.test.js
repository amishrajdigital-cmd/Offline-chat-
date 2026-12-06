import test from "node:test";
import assert from "node:assert/strict";
import { deriveTitle, uid } from "../src/utils/helpers.js";
import {
  sanitizeMessage,
  isValidMessage,
  isValidUrl,
  normalizeBaseUrl,
  isValidTimeout,
  MAX_MESSAGE_LENGTH,
} from "../src/utils/validation.js";
import { validateImport } from "../src/services/exportImport.js";
import { DEFAULT_SETTINGS, formatBytes } from "../src/storage/settings.js";

test("deriveTitle trims and truncates", () => {
  assert.equal(deriveTitle("  hello   world  "), "hello world");
  assert.equal(deriveTitle(""), "New chat");
  const long = "a".repeat(100);
  assert.ok(deriveTitle(long).length <= 42);
});

test("uid produces unique ids", () => {
  const ids = new Set(Array.from({ length: 50 }, () => uid("x")));
  assert.equal(ids.size, 50);
});

test("sanitizeMessage trims and clamps", () => {
  assert.equal(sanitizeMessage("  hi  "), "hi");
  const huge = "a".repeat(MAX_MESSAGE_LENGTH + 500);
  assert.equal(sanitizeMessage(huge).length, MAX_MESSAGE_LENGTH);
});

test("isValidMessage rejects empty and oversize", () => {
  assert.equal(isValidMessage("hello"), true);
  assert.equal(isValidMessage("   "), false);
  assert.equal(isValidMessage("a".repeat(MAX_MESSAGE_LENGTH + 1)), false);
  assert.equal(isValidMessage(null), false);
});

test("url validation and normalization", () => {
  assert.equal(isValidUrl("https://example.com/v1"), true);
  assert.equal(isValidUrl("ftp://example.com"), false);
  assert.equal(isValidUrl("not a url"), false);
  assert.equal(normalizeBaseUrl("https://x.com/v1///"), "https://x.com/v1");
});

test("timeout validation bounds", () => {
  assert.equal(isValidTimeout(60000), true);
  assert.equal(isValidTimeout(500), false);
  assert.equal(isValidTimeout(999999), false);
});

test("validateImport accepts valid export shape", () => {
  assert.equal(
    validateImport({ conversations: [{ id: "c1", messages: [] }] }),
    true
  );
});

test("validateImport rejects malformed data", () => {
  assert.throws(() => validateImport(null));
  assert.throws(() => validateImport({}));
  assert.throws(() => validateImport({ conversations: [{ messages: [] }] }));
  assert.throws(() => validateImport({ conversations: [{ id: "c1" }] }));
});

test("formatBytes handles values", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(1024), "1.0 KB");
});

test("default settings are sane", () => {
  assert.equal(DEFAULT_SETTINGS.provider, "none");
  assert.equal(DEFAULT_SETTINGS.theme, "dark");
});
