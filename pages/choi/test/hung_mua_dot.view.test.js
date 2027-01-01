import assert from 'node:assert';
import test from 'node:test';
import { landings, rainLevel, slosh } from '../client/games/hung_mua_dot/hear.js';
import { AWAY, COLS, FLOOD, POTS, WARN, create, step } from '../client/games/hung_mua_dot/rules.js';
import { FALL, columnAt, columnX, fallen, fill, fingerX, fov, landing, shake, trip } from '../client/games/hung_mua_dot/view.js';

const SCREENS = [[390, 844], [360, 640], [844, 390], [1280, 800], [820, 1180]];

test('a finger finds the column under it on every screen, and stays on the row outside it', () => {
  for (const [width, height] of SCREENS) {
    for (let i = 0; i < COLS; i++) {
      const reach = fingerX(width, width, height), px = (columnX(i) / reach + 1) / 2 * width;
      assert.strictEqual(columnAt(fingerX(px, width, height)), i, `${width}x${height}, column ${i}`);
    }
    assert.deepStrictEqual([columnAt(fingerX(0, width, height)), columnAt(fingerX(width, width, height))], [0, COLS - 1]);
    assert.ok(fov(width / height) > 20 && fov(width / height) < 60);
  }
});

test('a column is at least 44 px wide on every screen', () => {
  for (const [width, height] of SCREENS) assert.ok((columnX(1) - columnX(0)) / fingerX(width, width, height) * width / 2 >= 44, `${width}x${height}`);
});

test('a drop falls from the tile to the floor and then starts again', () => {
  for (let i = 0; i < COLS; i++) {
    const start = Array.from({ length: FALL }, (_, tick) => tick).find(tick => landing(tick, i) == 0);
    assert.strictEqual(fallen(start, i, 0), 0);
    for (let tick = start; tick < start + FALL - 1; tick++) assert.ok(fallen(tick + 1, i, 0) > fallen(tick, i, .9));
  }
});

test('a full vessel goes to the jar, pours out, and is back empty on time', () => {
  assert.deepStrictEqual([trip(0), trip(AWAY)], [{ there: 0, lift: 0, tilt: 0 }, { there: 0, lift: 0, tilt: 0 }]);
  assert.ok(trip(1).there < .01 && trip(AWAY * .6).there == 1 && trip(AWAY * .6).tilt > .9);
  assert.deepStrictEqual([fill({ kind: 'pot', water: 0, away: AWAY }), fill({ kind: 'pot', water: 0, away: 1 })], [1, 0]);
  assert.deepStrictEqual([fill({ kind: 'pot', water: POTS.pot.cap / 2, away: 0 }), fill({ kind: 'mat', water: 0, away: 0 })], [.5, 0]);
});

test('a warning grows from its first tick to its last', () => {
  assert.strictEqual(shake(0), 0);
  for (let left = WARN; left > 1; left--) assert.ok(shake(left - 1) > shake(left));
  assert.strictEqual(shake(1), 1);
});

test('each vessel rings its own note, higher as it fills; bare floor and the mat do not ring', () => {
  const state = create(3), hole = state.roof.indexOf(false);
  const heard = () => {
    while (!landings(state).length) state.tick += 1;
    return landings(state)[0];
  };
  const notes = Object.keys(POTS).map(kind => {
    state.floor[hole] = { kind, water: 0, away: 0 };
    const low = heard().f;
    state.floor[hole].water = POTS[kind].cap - 1;
    assert.ok(heard().f > low * 1.4);
    return low;
  });
  assert.strictEqual(new Set(notes).size, notes.length);
  state.floor[hole] = { kind: 'bowl', water: 0, away: 9 };
  assert.deepStrictEqual(heard(), { on: 'floor', f: 0 });
  state.floor[hole] = { kind: 'mat', water: 0, away: 0 };
  assert.deepStrictEqual(heard(), { on: 'mat', f: 0 });
});

test('the rain grows louder through the night and stops at dawn', () => {
  const state = create(1), first = rainLevel(state);
  for (let i = 0; i < 4700; i++) {
    state.wet = 0;
    step(state, -1);
  }
  assert.ok(rainLevel(state) > first && rainLevel(state) < .3);
  state.wet = FLOOD;
  assert.ok(slosh(state) > 0);
  state.ended = 'dawn';
  assert.deepStrictEqual([rainLevel(state), slosh(state), landings(state)], [0, 0, []]);
});
