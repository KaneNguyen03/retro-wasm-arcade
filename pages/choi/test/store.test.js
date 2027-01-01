import assert from 'node:assert';
import test from 'node:test';
import { best, keepBest, keepSound, soundOn } from '../client/store.js';

const KEY = 'retro-wasm-arcade:choi.';
const shelf = (start = {}) => {
  const kept = new Map(Object.entries(start));
  globalThis.localStorage = { getItem: key => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, String(value)); } };
  return kept;
};

test('a best score is kept under the small games own key, and only a higher one replaces it', () => {
  const kept = shelf();
  assert.deepStrictEqual([best('demo'), keepBest('demo', 12), best('demo')], [0, true, 12]);
  assert.deepStrictEqual([keepBest('demo', 12), keepBest('demo', 7), keepBest('demo', 30), best('demo'), best('other')], [false, false, true, 30, 0]);
  assert.deepStrictEqual([...kept.keys()], [`${KEY}demo`]);
  assert.deepStrictEqual(JSON.parse(kept.get(`${KEY}demo`)), { v: 1, best: 30 });
});

test('a score that is no whole number is never kept', () => {
  shelf();
  assert.deepStrictEqual([1.5, NaN, Infinity, -3, 0, '9', null].map(score => keepBest('demo', score)), [false, false, false, false, false, false, false]);
  assert.strictEqual(best('demo'), 0);
});

test('a damaged value, a value of another version and a value of another shape count as nothing', () => {
  for (const value of ['{', '12', 'null', '"x"', '[]', '{"v":2,"best":99}', '{"v":1,"best":"99"}', '{"v":1,"best":1.5}', '{"v":1,"best":-4}', '{"best":99}']) {
    shelf({ [`${KEY}demo`]: value, [`${KEY}sound`]: value });
    assert.deepStrictEqual([best('demo'), soundOn()], [0, true], value);
    assert.strictEqual(keepBest('demo', 5), true, value);
    assert.strictEqual(best('demo'), 5, value);
  }
});

test('the sound switch of all small games is remembered, and is on until it is turned off', () => {
  const kept = shelf();
  assert.strictEqual(soundOn(), true);
  keepSound(false);
  assert.deepStrictEqual([soundOn(), [...kept.keys()]], [false, [`${KEY}sound`]]);
  keepSound(true);
  assert.strictEqual(soundOn(), true);
});

test('a browser that refuses storage loses nothing but the memory', () => {
  for (const broken of [undefined, null, { getItem() { throw new Error('denied'); }, setItem() { throw new Error('full'); } }]) {
    globalThis.localStorage = broken;
    assert.deepStrictEqual([best('demo'), keepBest('demo', 9), best('demo'), soundOn(), keepSound(false) !== undefined, soundOn()], [0, true, 0, true, true, true]);
  }
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('blocked'); } });
  assert.deepStrictEqual([best('demo'), keepBest('demo', 9), soundOn()], [0, true, true]);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: undefined });
});
