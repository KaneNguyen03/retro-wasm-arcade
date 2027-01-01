import assert from 'node:assert';
import test from 'node:test';
import { LEVELS, hear } from '../client/games/ngap_roi/hear.js';
import { CELL, FULL, METRE, TOP, WARN, WAVE, band, create, depthAt, step } from '../client/games/ngap_roi/rules.js';
import { RISE, SHADES, along, dip, ride, ridgeAhead, roadY, shade, swellAhead, truckAhead, waterY } from '../client/games/ngap_roi/view.js';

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

test('the truck comes from far ahead and is beside the rider when its wave begins', () => {
  const at = (wave, part) => truckAhead({ wave }, part);
  assert.ok(at(WARN + WAVE, 0) >= 55 && at(WAVE, 0) == 0 && at(WAVE - 10, 0) < 0 && at(WAVE + 9, .5) < at(WAVE + 9, 0));
});

test('the motorbike dips only while it is over a pothole', () => {
  const state = { things: [{ kind: 'walker', at: 5 * METRE }, { kind: 'hole', at: 20 * METRE }] };
  assert.deepStrictEqual([dip(state, 5 * METRE), dip(state, 18 * METRE), dip(state, 20 * METRE)], [0, 0, .16]);
});

test('the wave in the water follows the truck, reaches the rider when the rules lift the water, and is flat without a truck', () => {
  const state = create(1);
  assert.strictEqual(swellAhead(state, 0, 5), 0);
  state.things = [{ kind: 'truck', at: 1 }];
  let most = 0;
  step(state, true);
  while (state.wave > 0) {
    const ahead = truckAhead(state, 0);
    if (ahead > 0) for (let metre = 0; metre <= ahead; metre += .5) assert.strictEqual(swellAhead(state, 0, metre), 0, `wave ${state.wave}, ${metre} m`);
    if (state.wave <= WAVE - 5) assert.strictEqual(swellAhead(state, 0, 0), state.swell);
    most = Math.max(most, swellAhead(state, 0, 0));
    step(state, state.speed < 300);
  }
  assert.strictEqual(most, 140);
  assert.ok(Math.abs(ridgeAhead({ wave: 45 }, 0, 45)) < 1e-9 && ridgeAhead({ wave: 85 }, 0, 45) > ridgeAhead({ wave: 65 }, 0, 45));
});
