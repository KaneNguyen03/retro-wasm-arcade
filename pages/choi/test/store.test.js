import assert from 'node:assert';
import test from 'node:test';
import { best, bestOfDay, keepBest, keepBestOfDay, keepSound, soundOn } from '../client/store.js';

const KEY = 'retro-wasm-arcade:choi.';
const HUB = 'retro-wasm-arcade:net.account', SECRET = '{"key":"nak_test"}';
const shelf = (start = {}) => {
  const kept = new Map(Object.entries({ [HUB]: SECRET, ...start }));
  globalThis.localStorage = { getItem: key => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, String(value)); } };
  return kept;
};

test('a best score is kept under the small games own key, and only a higher one replaces it', () => {
  const kept = shelf();
  assert.deepStrictEqual([best('demo'), keepBest('demo', 12), best('demo')], [0, true, 12]);
  assert.deepStrictEqual([keepBest('demo', 12), keepBest('demo', 7), keepBest('demo', 30), best('demo'), best('other')], [false, false, true, 30, 0]);
  assert.deepStrictEqual([...kept.keys()], [HUB, `${KEY}demo`]);
  assert.strictEqual(kept.get(HUB), SECRET);
  assert.deepStrictEqual(JSON.parse(kept.get(`${KEY}demo`)), { v: 1, best: 30 });
});

test('a score that is no whole number is never kept', () => {
  shelf();
  assert.deepStrictEqual([1.5, NaN, Infinity, -3, 0, '9', null].map(score => keepBest('demo', score)), [false, false, false, false, false, false, false]);
  assert.strictEqual(best('demo'), 0);
});

test('a damaged value, a value of another version and a value of another shape count as nothing', () => {
  for (const value of ['{', '12', 'null', '"x"', '[]', '{"v":2,"best":99}', '{"v":1,"best":"99"}', '{"v":1,"best":1.5}', '{"v":1,"best":-4}', '{"best":99}']) {
    const kept = shelf({ [`${KEY}demo`]: value, [`${KEY}sound`]: value });
    assert.deepStrictEqual([best('demo'), soundOn()], [0, true], value);
    assert.strictEqual(keepBest('demo', 5), true, value);
    assert.deepStrictEqual([best('demo'), kept.get(HUB)], [5, SECRET], value);
  }
});

test('the sound switch of all small games is remembered, and is on until it is turned off', () => {
  const kept = shelf();
  assert.strictEqual(soundOn(), true);
  keepSound(false);
  assert.deepStrictEqual([soundOn(), [...kept.keys()], kept.get(HUB)], [false, [HUB, `${KEY}sound`], SECRET]);
  keepSound(true);
  assert.strictEqual(soundOn(), true);
});

test('a browser that refuses storage keeps the values for the visit, and a hub key is never touched', () => {
  const refused = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('full'); } };
  globalThis.localStorage = refused;
  assert.deepStrictEqual([best('visit'), keepBest('visit', 9), best('visit'), keepBest('visit', 9), keepBest('visit', 4), keepBest('visit', 12), best('visit')], [0, true, 9, false, false, true, 12]);
  assert.deepStrictEqual([soundOn(), keepSound(false), soundOn(), keepSound(true), soundOn()], [true, false, false, false, true]);
  for (const [name, broken] of [['absent', undefined], ['empty', null]]) {
    globalThis.localStorage = broken;
    assert.deepStrictEqual([best('visit'), keepBest(name, 3), best(name)], [12, true, 3]);
  }
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('blocked'); } });
  assert.deepStrictEqual([best('visit'), keepBest('blocked', 2), best('blocked'), soundOn()], [12, true, 2, true]);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: undefined });
  const lossy = new Map([[HUB, SECRET]]);
  globalThis.localStorage = { getItem: key => lossy.get(key) ?? null, setItem() {} };
  assert.deepStrictEqual([keepBest('lossy', 7), best('lossy'), lossy.get(HUB), lossy.size], [true, 7, SECRET, 1]);
  const kept = shelf();
  assert.deepStrictEqual([keepBest('visit', 20), best('visit'), JSON.parse(kept.get(`${KEY}visit`)).best, kept.get(HUB)], [true, 20, 20, SECRET]);
});

test('the record of a day: one key a game, read only on its day, higher on the same day, replaced on a later one and never by an earlier one', () => {
  const kept = shelf(), name = `${KEY}demo.ngay`, now = () => JSON.parse(kept.get(name));
  keepBestOfDay('demo', 20000, 0);
  keepBestOfDay('demo', 20000, 1.5);
  assert.deepStrictEqual([kept.has(name), bestOfDay('demo', 20000)], [false, 0]);
  for (const score of [12, 7, 30]) keepBestOfDay('demo', 20000, score);
  assert.deepStrictEqual([now(), bestOfDay('demo', 20000), bestOfDay('demo', 20001), bestOfDay('demo', 19999)], [{ v: 1, day: 20000, best: 30 }, 30, 0, 0]);
  keepBestOfDay('demo', 20001, 4);
  keepBestOfDay('demo', 20000, 99);
  assert.deepStrictEqual([now(), [...kept.keys()], best('demo')], [{ v: 1, day: 20001, best: 4 }, [HUB, name], 0]);
  for (const value of ['{', '[]', '{"v":1,"day":"20002","best":9}', '{"v":1,"day":20001,"best":"9"}', '{"v":2,"day":20001,"best":9}', '{"v":1,"best":9}']) {
    kept.set(name, value);
    assert.strictEqual(bestOfDay('demo', 20001), 0, value);
    keepBestOfDay('demo', 20001, 5);
    assert.strictEqual(bestOfDay('demo', 20001), 5, value);
  }
});
