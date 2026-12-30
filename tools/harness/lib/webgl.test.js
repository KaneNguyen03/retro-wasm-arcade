"use strict";

const test = require("node:test");
const assert = require("node:assert");
const { summary, line } = require("./webgl");

test("mean and worst frame come from the gaps, and no frame is no crash", () => {
  assert.deepStrictEqual(summary([10, 20, 60]), { frames: 3, mean: 30, worst: 60 });
  assert.deepStrictEqual(summary([]), { frames: 0, mean: 0, worst: 0 });
  assert.match(line("board", [10, 20, 60], 1), /^board: 3 frames, mean 30 ms, worst 60 ms \(software renderer, not a phone\); 1 WebGL context alive$/);
});
