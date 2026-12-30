"use strict";

const test = require("node:test");
const assert = require("node:assert");
const { SMALL_TARGETS, summary, line } = require("./webgl");

test("mean and worst frame come from the gaps, and no frame is no crash", () => {
  assert.deepStrictEqual(summary([10, 20, 60]), { frames: 3, mean: 30, worst: 60 });
  assert.deepStrictEqual(summary([]), { frames: 0, mean: 0, worst: 0 });
  assert.match(line("board", [10, 20, 60], 1), /^board: 3 frames, mean 30 ms, worst 60 ms \(software renderer, not a phone\); 1 WebGL context alive$/);
});

const page = (targets, card = null) => {
  global.innerWidth = 390;
  global.getComputedStyle = () => ({ visibility: "visible" });
  global.document = { querySelectorAll: () => targets, querySelector: () => card };
};
const button = (id, width, height, box = {}) => ({
  id, offsetWidth: width, offsetHeight: height, closest: () => null,
  getBoundingClientRect: () => ({ width, height, left: 10, right: 10 + width, ...box }),
});

test("a button drawn smaller by an animation passes, a small one does not", async () => {
  page([button("scaled", 308, 48, { width: 169, height: 26 })]);
  assert.deepStrictEqual(await SMALL_TARGETS(44), []);
  page([button("small", 308, 27), button("thin", 43, 48)]);
  assert.deepStrictEqual(await SMALL_TARGETS(44), ["small is 308x27", "thin is 43x48"]);
});

test("the edges are measured after the card has opened", async () => {
  let right = 420;
  const opening = { playState: "running" };
  opening.finished = Promise.resolve().then(() => { right = 380; opening.playState = "finished"; });
  const wide = button("wide", 308, 48);
  wide.getBoundingClientRect = () => ({ width: 308, height: 48, left: right - 308, right });
  page([wide], { getAnimations: () => [opening] });
  assert.deepStrictEqual(await SMALL_TARGETS(44), []);
  page([button("outside", 308, 48, { left: 100, right: 408 })]);
  assert.deepStrictEqual(await SMALL_TARGETS(44), ["outside leaves the window"]);
});
