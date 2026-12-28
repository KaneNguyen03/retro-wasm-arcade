"use strict";

const test = require("node:test");
const assert = require("node:assert");
const { pace, sample, within } = require("./pace");

const walk = (drawn) => {
  const frames = [];
  for (let i = 0; i <= 60; i++) {
    const tick = Math.floor(i / 3);
    const probe = { tick, tile: 60, seats: [[100 + tick * 12, 30, true], [500, 30, true]], drawn: [[drawn(i, tick), 300], [5000, 300]] };
    frames.push({ at: (i * 50) / 3, cpu: 4, draws: 10, bytes: 2048, heap: 0, probe: JSON.stringify(probe) });
  }
  return { frames, canvas: [844, 390] };
};

test("an animal drawn at its tick's place stands still in two frames of three", () => {
  const p = pace(walk((i, tick) => 1000 + tick * 120));
  assert.ok(p.walking > 40 && Math.abs(p.still / p.walking - 2 / 3) < 0.05, `${p.still} of ${p.walking}`);
  assert.strictEqual(p.most, 12);
  assert.deepStrictEqual([p.draws, p.kb, p.long, p.bursts], [10, 2, 0, 0]);
  assert.ok(Math.abs(p.tickGap[0] - 50) < 0.1);
});

test("one drawn between its ticks never does, and a seat that never moves is not counted", () => {
  const p = pace(walk((i) => 1000 + i * 40));
  assert.deepStrictEqual([p.still, p.most], [0, 4]);
  const late = pace(walk((i) => 880 + i * 40));
  assert.ok(Math.abs(late.behind - 2 / 3) < 0.02 && Math.abs(late.behindMost - 1) < 0.001, `${late.behind}, ${late.behindMost} ticks behind`);
});

test("a frame over 33 ms counts as long, and one that takes two ticks as a burst", () => {
  const run = walk((i) => 1000 + i * 40);
  run.frames.splice(20, 5);
  const p = pace(run);
  assert.deepStrictEqual([p.long, p.bursts], [1, 1]);
});

test("a page that stops drawing or answering fails by name instead of holding the run", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const stuck = sample({ evaluate: () => new Promise(() => {}) }, 6000);
  t.mock.timers.tick(36_000);
  await assert.rejects(stuck, /6 s of frames: not done within 36 s/);
  assert.strictEqual(await within(1000, "work", Promise.resolve(7)), 7);
});

test("a sample leaves the page drawing: a second one counts the same calls", async () => {
  const calls = { drawElementsInstanced: 0 };
  class Context {
    bufferSubData() {}
    texSubImage2D() {}
    texImage2D() {}
  }
  const gl = new Context();
  gl.drawElementsInstanced = () => (calls.drawElementsInstanced += 1);
  const frame = () => {
    gl.bufferSubData(0, 0, new Uint8Array(2048));
    gl.texSubImage2D();
    gl.drawElementsInstanced();
    gl.drawElementsInstanced();
  };
  Object.assign(globalThis, { gl, wasm_exports: { frame }, canvas: { width: 844, height: 390 }, window: { arcade: { probe: "{}" } } });
  const page = { evaluate: async (run, arg) => run(arg) };
  for (const n of [1, 2]) {
    const taken = sample(page, 0);
    wasm_exports.frame();
    const { frames } = await taken;
    assert.deepStrictEqual([frames.length, frames[0].draws, frames[0].bytes, frames[0].textures], [1, 2, 2048, 1], `sample ${n}`);
  }
  wasm_exports.frame();
  assert.strictEqual(calls.drawElementsInstanced, 6);
  assert.deepStrictEqual(Object.keys(gl), ["drawElementsInstanced"], "nothing is left on the context");
});
