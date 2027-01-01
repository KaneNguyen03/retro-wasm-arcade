import assert from 'node:assert';
import test from 'node:test';
import { LEVELS, openAt, watcher } from '../client/quality.js';

const run = (watch, ms, frames, drew = true) => { for (let i = 0; i < frames; i++) watch.frame(ms, drew); };

test('a fast device keeps its quality, and one slow frame changes nothing', () => {
  const steps = [], w = watcher(0, n => steps.push(n));
  run(w, 16, 300);
  w.frame(900, true);
  run(w, 16, 300);
  assert.deepStrictEqual(steps, []);
});

test('a slow device steps down one level at a time and stops at the last', () => {
  const steps = [], w = watcher(0, n => steps.push(n));
  run(w, 70, 2000);
  assert.deepStrictEqual(steps, [1, 2]);
  assert.strictEqual(w.level, LEVELS.length - 1);
});

test('the caller may ask for less than 40 ms a frame', () => {
  const board = [], game = [], fast = [];
  run(watcher(0, n => board.push(n)), 30, 200);
  run(watcher(0, n => game.push(n), 22), 30, 200);
  run(watcher(0, n => fast.push(n), 22), 17, 200);
  assert.deepStrictEqual([board, game.length > 0, fast], [[], true, []]);
});

test('a caller may ask to undo steps that did not help, as on a phone held at 30 frames by its power saving', () => {
  const capped = [], w = watcher(0, n => capped.push(n), 22, true);
  run(w, 33, 2000);
  assert.deepStrictEqual([capped, w.level], [[1, 2, 0], 0]);

  const costs = ms => {
    const steps = [], watch = watcher(0, n => steps.push(n), 22, true);
    for (let i = 0; i < 3000; i++) watch.frame(ms[watch.level], true);
    return [steps, watch.level];
  };
  assert.deepStrictEqual(costs([48, 36, 22]), [[1, 2], 2]);
  assert.deepStrictEqual(costs([48, 47, 22]), [[1, 2], 2]);
  assert.deepStrictEqual(costs([40, 20, 20]), [[1], 1]);
  assert.deepStrictEqual(costs([48, 47, 46]), [[1, 2, 0], 0]);

  const board = [];
  run(watcher(0, n => board.push(n)), 70, 2000);
  assert.deepStrictEqual(board, [1, 2]);
});

test('a very slow device steps down within seconds, not after two dozen frames', () => {
  const steps = [], w = watcher(0, n => steps.push(n));
  run(w, 400, 8);
  assert.deepStrictEqual(steps, [1]);
});

test('frames that drew nothing and a tab that slept do not count', () => {
  const steps = [], w = watcher(0, n => steps.push(n));
  run(w, 70, 500, false);
  run(w, 60000, 500);
  assert.deepStrictEqual(steps, []);
});

test('a device that was slow opens one level up, without antialiasing', () => {
  assert.deepStrictEqual([null, '0', '1', '2', '9', '-3', 'x'].map(openAt).map(q => [q.level, q.smooth]), [[0, true], [0, true], [0, false], [1, false], [1, false], [0, true], [0, true]]);
});
