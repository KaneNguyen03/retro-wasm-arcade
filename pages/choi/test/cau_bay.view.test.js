import assert from 'node:assert';
import test from 'node:test';
import { DEEP, SIDE, create, step } from '../client/games/cau_bay/rules.js';
import { TEXT } from '../client/games/cau_bay/text.js';
import { CAMERA, KICK, LESSON, NEWS, drag, fov, hint, pose, reason, ring, wind } from '../client/games/cau_bay/view.js';
import { SOUNDS, heard } from '../client/games/cau_bay/voices.js';

const SCREENS = { upright: 390 / 844, small: 360 / 640, sideways: 844 / 390, desktop: 1280 / 800 };
const IDLE = [{ x: 0, z: 340, kick: false }, { x: 0, z: -340, kick: false }];

const seen = ([x, y, z], aspect) => {
  const { at, to } = CAMERA, [dy, dz] = [to[1] - at[1], to[2] - at[2]], long = Math.hypot(dy, dz);
  const [fy, fz] = [dy / long, dz / long], [ry, rz] = [y - at[1], z - at[2]];
  const deep = ry * fy + rz * fz, high = ry * -fz + rz * fy, half = Math.tan(fov(aspect) * Math.PI / 360);
  return [x / deep / half / aspect, high / deep / half];
};

test('the whole court, both children and a high shuttle are in the picture on every screen, below the top bar', () => {
  for (const [name, aspect] of Object.entries(SCREENS)) {
    for (const point of [[-3.2, 0, 5.4], [3.2, 0, 5.4], [-3.2, 0, -5.4], [3.2, 1.7, -5.4], [0, 3.2, 0]]) {
      const [x, y] = seen(point, aspect);
      assert.ok(Math.abs(x) <= 1 && y > -.95 && y < .8, `${name}: ${point} is at ${x.toFixed(2)}, ${y.toFixed(2)}`);
    }
  }
});

test('a tap does not move the player, and a drag moves them within their half', () => {
  assert.deepStrictEqual(drag([40, 300], 0, 0, 390), [40, 300]);
  assert.ok(drag([0, 300], 30, 0, 390)[0] > 60);
  assert.deepStrictEqual(drag([0, 300], 9999, 9999, 390), [SIDE, DEEP]);
  assert.deepStrictEqual(drag([0, 300], -9999, -9999, 390), [-SIDE, 0]);
});

test('the kick swings one leg forward and comes to rest', () => {
  const rest = pose({ since: KICK }), mid = pose({ since: KICK / 4 });
  assert.ok(mid.legs[1] < -1 && Math.abs(rest.legs[1]) < .01 && Math.abs(mid.legs[0]) < .01);
});

test('the landing ring closes as the shuttle comes down', () => {
  const at = age => ring({ to: [100, 200], age, span: 80 });
  assert.ok(at(0).size > at(40).size && at(40).size > at(79).size);
  assert.deepStrictEqual([at(0).near, at(79).near, at(0).at], [false, true, [1, 2]]);
});

test('the hint line says how to play before the first touch and goes away once learned', () => {
  const state = create(1, 1);
  assert.strictEqual(hint(state, false, false), 'how');
  while (state.shuttle.mode != 'fly') step(state, IDLE);
  assert.deepStrictEqual([hint(state, true, false), hint(state, true, true)], ['run', 'letGo']);
  state.good[0] = LESSON;
  assert.strictEqual(hint(state, true, true), '');
});

test('every word the game asks for exists in both languages', () => {
  assert.deepStrictEqual(Object.keys(TEXT.en), Object.keys(TEXT.vi));
  const end = (ended, why) => reason({ ended, last: { why } });
  for (const key of ['how', 'run', 'letGo', ...Object.values(NEWS), end('near'), end('far', 'ground'), end('far', 'bag'), end('far', 'cat')]) assert.ok(TEXT.en[key] && TEXT.vi[key], key);
});

test('the wind is shown by its direction and strength', () => {
  assert.deepStrictEqual([-60, -30, 0, 30, 60].map(w => wind({ wind: w })), ['←←', '←', '', '→', '→→']);
});

test('every event of a full round has a sound, and the end has its own', () => {
  const state = create(4, 4), made = new Set();
  while (!state.ended) {
    step(state, IDLE);
    for (const [name] of heard(state)) {
      assert.ok(SOUNDS.includes(name), name);
      made.add(name);
    }
  }
  assert.ok(made.has('toss') && made.has('ground') && (made.has('lost') || made.has('won')));
});
