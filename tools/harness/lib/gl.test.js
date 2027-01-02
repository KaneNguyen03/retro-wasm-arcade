"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SOURCE = fs.readFileSync(path.join(__dirname, "..", "..", "..", "web", "gl.js"), "utf8");

function pressed(events) {
  const down = [];
  const target = () => ({ addEventListener() {} });
  const canvas = { ...target(), focus() {} };
  const window = { ...target(), requestAnimationFrame() {} };
  const document = { ...target(), querySelector: () => canvas, hasFocus: () => true };
  const page = vm.createContext({ window, document, console, performance, TextDecoder, TextEncoder });
  vm.runInContext(SOURCE, page);
  page.wasm_exports = { key_down: (code) => down.push(code), key_press() {} };
  page.importObject.env.run_animation_loop(false);
  for (const event of events) canvas.onkeydown({ preventDefault() {}, ...event });
  return down;
}

const DIGITS = Array.from({ length: 10 }, (_, n) => `Digit${n}`);

test("a digit reaches the wasm", () => {
  assert.deepEqual(pressed(DIGITS.map((code) => ({ code }))), DIGITS.map((_, n) => 48 + n));
});

test("a digit with Ctrl or Cmd held is the browser's and does not reach the wasm", () => {
  assert.deepEqual(pressed(DIGITS.flatMap((code) => [{ code, ctrlKey: true }, { code, metaKey: true }])), []);
});

test("another key with Ctrl held still reaches the wasm", () => {
  assert.deepEqual(pressed([{ code: "KeyM", ctrlKey: true }]), [77]);
});
