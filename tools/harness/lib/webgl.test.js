"use strict";

const test = require("node:test");
const assert = require("node:assert");
const { FLEW, NAMED, REACHED, SMALL_TARGETS, WENT_ON, summary, line } = require("./webgl");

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

test("a small button fails, by its own size, by the size it is drawn at, or with no size to read", async () => {
  page([button("scaled", 308, 48, { width: 169, height: 26 }), button("low", 308, 48, { height: 43 }), button("near", 44, 44, { width: 43.6, height: 43.6 })]);
  assert.deepStrictEqual(await SMALL_TARGETS(44), ["scaled is drawn 169x26", "low is drawn 308x43"]);
  page([button("drawing", undefined, undefined, { width: 48, height: 48, right: 58 })]);
  assert.deepStrictEqual(await SMALL_TARGETS(44), ["drawing is undefinedxundefined"]);
  page([button("small", 308, 27), button("thin", 43, 48)]);
  assert.deepStrictEqual(await SMALL_TARGETS(44), ["small is 308x27", "thin is 43x48"]);
});

test("a button is measured after the card has opened", async () => {
  let right = 420, height = 26;
  const opening = { playState: "running" };
  opening.finished = Promise.resolve().then(() => { right = 380; height = 48; opening.playState = "finished"; });
  const wide = button("wide", 308, 48);
  wide.getBoundingClientRect = () => ({ width: 308, height, left: right - 308, right });
  page([wide], { getAnimations: (of) => (of?.subtree ? [opening] : []) });
  assert.deepStrictEqual(await SMALL_TARGETS(44), []);
  page([button("outside", 308, 48, { left: 100, right: 408 })]);
  assert.deepStrictEqual(await SMALL_TARGETS(44), ["outside leaves the window"]);
});

test("an animation that never ends does not hang the check", async () => {
  page([button("fine", 308, 48)], { getAnimations: () => [{ playState: "running", finished: new Promise(() => {}) }] });
  assert.deepStrictEqual(await SMALL_TARGETS(44, 5), []);
});

test("the square's name counts only while it is shown", () => {
  const ask = (rects) => { page([], rects && { textContent: "Rice", getClientRects: () => rects }); global.getComputedStyle = () => ({ fontSize: "22px" }); return NAMED(); };
  assert.deepStrictEqual([ask(null), ask([]), ask([1])], [false, false, { name: "Rice", px: 22 }]);
});

test("a bot's flight counts when the game is past it and the history has it", () => {
  const ask = (now, ...rows) => {
    global.document = { body: { dataset: { game: now } }, querySelectorAll: () => rows.map((textContent) => ({ textContent })) };
    return FLEW(9);
  };
  assert.deepStrictEqual([ask("9,1", "A flies to Rice"), ask("10,1", "A rolled 5", "A flies to Rice"), ask("10,1", "A rolled 5"), ask(undefined)], [false, "flew", "no flight in the history", false]);
});

const game = (now, redrawn, shown) => {
  global.document = { body: { dataset: { game: now, redrawn } }, querySelector: () => shown && { getClientRects: () => shown } };
};

test("a still is seen, missed once the game is past it, and waited for until then", () => {
  const ask = (now, shown) => { game(now, undefined, shown); return REACHED({ still: "#card", last: 5 }); };
  assert.deepStrictEqual([ask("9,2", [1]), ask("5,2", null), ask("5,2", []), ask("6,2", null), ask(undefined, null)], ["seen", false, false, "missed", false]);
});

test("the game went on when its step count is past the one at the redraw", () => {
  const ask = (now, redrawn) => { game(now, redrawn); return WENT_ON(); };
  assert.deepStrictEqual([ask("6,2", "5,2"), ask("10,2", "9,2"), ask("5,1", "5,2"), ask("5,2", undefined)], [true, true, false, false]);
});
