import assert from 'node:assert';
import test from 'node:test';
import { hands } from '../client/games/hung_mua_dot/hands.js';
import { landings, rainLevel, slosh } from '../client/games/hung_mua_dot/hear.js';
import { AWAY, COLS, FLOOD, NIGHT, POTS, WARN, create, step } from '../client/games/hung_mua_dot/rules.js';
import { CAMERA, EAVE, FALL, above, columnAt, columnX, daylight, fallen, fill, fingerX, fov, landing, shake, trip } from '../client/games/hung_mua_dot/view.js';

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

test('a drag quicker than a tick still lifts its own tile and lays it where the finger let go', () => {
  const state = create(3), hand = hands(), hole = state.roof.indexOf(false), from = hole ? 0 : 1;
  hand.press(from, '');
  for (let i = 0; i < COLS; i++) hand.move(i);
  hand.move(hole);
  hand.release();
  const seen = [1, 2, 3, 4].map(() => hand.next());
  assert.deepStrictEqual(seen, [from, hole, -1, -1]);
  for (const column of seen) step(state, column);
  assert.deepStrictEqual([state.roof[from], state.roof[hole]], [false, true]);
});

test('a pause puts the tile back, and the finger that went away moves nothing', () => {
  const state = create(3), hand = hands(), hole = state.roof.indexOf(false), from = hole ? 0 : 1, roof = [...state.roof];
  hand.press(from, '');
  step(state, hand.next());
  assert.strictEqual(state.held, from);
  hand.move(hole);
  hand.drop(state);
  hand.move(hole);
  step(state, hand.next());
  assert.deepStrictEqual([state.held, state.roof], [-1, roof]);
});

test('the house stands lower only where an upright screen has room under it, and the sky lightens at the end of the night', () => {
  assert.ok(above(390 / 844) > above(360 / 640) && above(360 / 640) > above(844 / 390));
  assert.strictEqual(above(844 / 390), above(1280 / 800));
  assert.deepStrictEqual([daylight(0), daylight(NIGHT * .9), daylight(NIGHT)], [0, 0, 1]);
});

test('while a finger drags, the keys do not take the tile, and the other way round', () => {
  for (const [first, second] of [['', 'Space'], ['Space', '']]) {
    const hand = hands();
    assert.deepStrictEqual([hand.busy(first), hand.busy(second)], [false, false]);
    hand.press(1, first);
    assert.deepStrictEqual([hand.busy(first), hand.busy(second)], [false, true]);
    hand.release();
    assert.strictEqual(hand.busy(second), false);
  }
});

test('on an upright screen the ridge stands below the bars and the line on how to play, and the jar above the edge', () => {
  const page = (width, height, y, z) => {
    const [, high, back] = CAMERA.at, [, middle] = CAMERA.to, up = above(width / height), long = Math.hypot(middle - high, back);
    const [down, away] = [(middle - high) / long, -back / long], [dy, dz] = [y - high - up, z - back];
    return height / 2 * (1 - (dz * down - dy * away) / (dy * down + dz * away) / Math.tan(fov(width / height) * Math.PI / 360));
  };
  for (const [width, height] of [[820, 1180], [834, 1194], [1024, 1366], [390, 844]]) {
    assert.ok(page(width, height, EAVE + 1.19, -1.52) >= 126, `${width}x${height}: the ridge`);
    assert.ok(page(width, height, -1.2, 2.3) <= height, `${width}x${height}: the jar`);
  }
});
