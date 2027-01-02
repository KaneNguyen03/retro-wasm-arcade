"use strict";

const test = require("node:test");
const assert = require("node:assert");
const { DRAWING } = require("./drawing");

const CALLS = ["clear", "drawElements", "drawArrays", "drawElementsInstanced", "drawArraysInstanced"];

function page() {
  const done = [];
  let waiting = [], now = 0;
  class Context {}
  for (const name of CALLS) Context.prototype[name] = (...args) => done.push([name, ...args]);
  Object.assign(globalThis, { window: {}, WebGL2RenderingContext: Context, requestAnimationFrame: (one) => waiting.push(one) });
  DRAWING();
  const gl = new Context();
  const render = () => {
    gl.clear(16640);
    gl.drawElements(4, 30, 5123, 0);
    requestAnimationFrame(render);
  };
  requestAnimationFrame(render);
  const frame = async () => {
    const due = waiting;
    waiting = [];
    now += 16;
    for (const one of due) one(now);
    await new Promise((next) => setImmediate(next));
  };
  return { gl, done, frame, seen: window.__seen };
}

test("a page draws and counts from the start", async () => {
  const { gl, done, frame, seen } = page();
  await frame();
  assert.deepStrictEqual(done, [["clear", 16640], ["drawElements", 4, 30, 5123, 0]]);
  gl.drawArrays(4, 0, 6);
  gl.drawElementsInstanced(4, 30, 5123, 0, 5);
  gl.drawArraysInstanced(4, 0, 6, 7);
  assert.deepStrictEqual([seen.calls, seen.triangles, seen.spared, done.length], [4, 10 + 2 + 50 + 14, 0, 5]);
});

test("with the switch off nothing is carried out, and nothing counts as drawn", async () => {
  const { gl, done, frame, seen } = page();
  await seen.draw(false);
  await frame();
  for (const name of CALLS) gl[name](4, 30, 30, 30, 30);
  assert.deepStrictEqual([done.length, seen.calls, seen.triangles, seen.spared, seen.off], [0, 0, 0, 5, true]);
  assert.strictEqual(seen.frames, 1);
});

test("switching back waits for two full frames, and forgets the quick frames before", async () => {
  const { done, frame, seen } = page();
  await seen.draw(false);
  for (let i = 0; i < 9; i++) await frame();
  let back = false;
  const ready = seen.draw(true).then(() => { back = true; });
  for (let i = 0; i < 2; i++) await frame();
  assert.strictEqual(back, false);
  await frame();
  await ready;
  assert.ok(done.filter(([name]) => name == "drawElements").length >= 2);
  assert.deepStrictEqual([seen.off, seen.gaps.length], [false, 0]);
});

test("a game's file that swaps the calls for a while gives the switch back as it was", async () => {
  const { gl, done, frame, seen } = page();
  const all = Object.getPrototypeOf(gl), kept = CALLS.map((name) => all[name]);
  await seen.draw(false);
  for (const name of CALLS) all[name] = () => {};
  const ready = seen.draw(true);
  await frame();
  assert.deepStrictEqual([done.length, seen.calls], [0, 0]);
  CALLS.forEach((name, i) => { all[name] = kept[i]; });
  for (let i = 0; i < 2; i++) await frame();
  await ready;
  assert.deepStrictEqual([done.length, seen.calls], [4, 2]);
});
