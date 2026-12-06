import test from "node:test";
import assert from "node:assert/strict";
import { getState, setState, subscribe, resetState } from "../src/app/state.js";

test("state updates merge patches", () => {
  resetState();
  setState({ online: false });
  assert.equal(getState().online, false);
  setState({ theme: "light" });
  assert.equal(getState().theme, "light");
  assert.equal(getState().online, false);
});

test("subscribers are notified on change", () => {
  resetState();
  let calls = 0;
  let last = null;
  const unsubscribe = subscribe((s) => {
    calls += 1;
    last = s;
  });
  setState({ generating: true });
  assert.equal(calls, 1);
  assert.equal(last.generating, true);
  unsubscribe();
  setState({ generating: false });
  assert.equal(calls, 1);
  resetState();
});

test("default state has expected shape", () => {
  resetState();
  const s = getState();
  assert.equal(s.provider.provider, "none");
  assert.equal(Array.isArray(s.messages), true);
  assert.equal(Array.isArray(s.conversations), true);
});
