import assert from 'node:assert';
import test from 'node:test';
import { LEVELS, hear } from '../client/games/ngap_roi/hear.js';
import { CELL, FULL, METRE, TOP, WARN, WAVE, band, create, depthAt } from '../client/games/ngap_roi/rules.js';
import { TEXT } from '../client/games/ngap_roi/text.js';
import { RISE, SHADES, along, ride, roadY, shade, waterY } from '../client/games/ngap_roi/view.js';

test('the water drawn over the road is as deep as the rules say, all along the street and as the tide rises', () => {
  const state = create(3);
  for (const tide of [0, 90]) {
    state.tide = tide;
    for (let pos = 0; pos < 30 * CELL; pos += 5000) assert.ok(Math.abs((waterY(state) - roadY(state, pos)) / RISE - depthAt(state, pos)) < 1.001, `at ${pos}`);
  }
  assert.strictEqual(along(3 * METRE), -3);
});

test('darker water always means a lower safe speed, and water with no upper limit has the lightest shade', () => {
  const tops = Array.from({ length: SHADES }, () => []);
  for (let depth = 0; depth <= 420; depth += 5) tops[shade(depth)].push(band(depth, 0)[1]);
  assert.ok(tops.every(list => list.length) && tops[0].every(top => top == TOP));
  for (let i = 1; i < SHADES; i++) assert.ok(Math.max(...tops[i]) < Math.min(...tops[i - 1]));
});

test('the rider lifts both feet in deep water, shakes near a stall, steams when wet, and droops at the end', () => {
  const state = { ...create(1), speed: 500 };
  assert.deepStrictEqual(ride(state, 50).feet, 0);
  assert.ok(ride(state, 300).feet == 1 && ride(state, 300).spray > ride(state, 50).spray);
  assert.ok(ride({ ...state, stall: 900 }, 300).shake > 0 && ride({ ...state, soak: 900 }, 300).steam > 0);
  const ended = ride({ ...state, stall: FULL, ended: 'stalled' }, 300);
  assert.deepStrictEqual([ended.droop, ended.shake, ended.spray], [1, 0, 0]);
});

test('the engine sings higher with speed, coughs before a stall, gurgles before it drowns, and is silent at the end', () => {
  const state = create(1), at = (change, holding = false) => hear({ ...state, speed: 500, ...change }, 300, holding);
  assert.ok(at({ speed: 900 }).engine.pitch > at({ speed: 100 }).engine.pitch && at({}, true).engine.pitch > at({}).engine.pitch);
  assert.deepStrictEqual([at({}).engine.cough, at({}).gurgle, at({}).truck], [0, 0, 0]);
  assert.ok(at({ stall: 800 }).engine.cough == 1 && at({ soak: 800 }).gurgle == LEVELS.gurgle);
  assert.ok(at({ wave: (WARN + WAVE) / 2 }).truck > .9 * LEVELS.truck);
  const ended = at({ ended: 'drowned', soak: FULL, wave: 50 });
  assert.deepStrictEqual([ended.engine.level, ended.engine.cough, ended.wade, ended.gurgle, ended.truck], [0, 0, 0, 0, 0]);
});

test('Vietnamese and English say the same things', () => {
  assert.deepStrictEqual(Object.keys(TEXT.en), Object.keys(TEXT.vi));
  for (const lang of ['en', 'vi']) for (const key in TEXT[lang]) assert.ok(TEXT[lang][key], `${lang}: ${key}`);
});
