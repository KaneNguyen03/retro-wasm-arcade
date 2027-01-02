import assert from 'node:assert';
import test from 'node:test';
import { rival } from '../client/games/cau_bay/rival.js';
import { DEEP, SIDE, create, step } from '../client/games/cau_bay/rules.js';
import { steer } from '../client/games/cau_bay/steer.js';
import { TEXT } from '../client/games/cau_bay/text.js';
import { CAMERA, KICK, LESSON, NEWS, drag, fov, hint, plumb, pose, reason, ring, shade, wind } from '../client/games/cau_bay/view.js';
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
    for (const point of [[-3.2, 0, 5.4], [3.2, 0, 5.4], [-3.2, 0, -5.4], [3.2, 1.7, -5.4], [0, 3.2, 0], [0, 4, 3.4]]) {
      const [x, y] = seen(point, aspect);
      assert.ok(Math.abs(x) <= 1 && y > -.95 && y < .8, `${name}: ${point} is at ${x.toFixed(2)}, ${y.toFixed(2)}`);
    }
  }
});

test('every toss of a match is in the picture on every screen, wherever the player stands', () => {
  for (const x of [-300, -240, -120, 0, 120, 240, 300]) for (const z of [60, 200, 340, 440, 540]) {
    const state = create(1, 1), rest = { x, z, kick: false };
    for (let tosses = 0; !state.ended;) {
      state.shuttle.wait = Math.min(state.shuttle.wait, 1);
      Object.assign(state.people[0], { x, z });
      step(state, [rest, IDLE[1]]);
      const s = state.shuttle;
      if (state.event == 'toss') tosses += 1;
      if (s.mode != 'fly') continue;
      for (const [name, aspect] of Object.entries(SCREENS)) {
        const [across, up] = seen([(Math.abs(s.x) + 15) / 100, (s.y + 30) / 100, s.z / 100], aspect);
        assert.ok(across <= 1 && up < .8, `${name}: toss ${tosses} from ${x}, ${z} is at ${across.toFixed(2)}, ${up.toFixed(2)}`);
      }
    }
  }
});

test('the shadow under the shuttle grows as it comes down, and only a high shuttle of yours hangs on a line', () => {
  assert.ok(shade(0) > shade(1) && shade(1) > shade(3.5));
  assert.deepStrictEqual([plumb(3, true), plumb(3, false), plumb(.5, true)], [true, false, false]);
});

test('a tap does not move the player, and a drag moves them within their half', () => {
  assert.deepStrictEqual(drag([40, 300], 0, 0, 390), [40, 300]);
  assert.ok(drag([0, 300], 30, 0, 390)[0] > 60);
  assert.deepStrictEqual(drag([0, 300], 9999, 9999, 390), [SIDE, DEEP]);
  assert.deepStrictEqual(drag([0, 300], -9999, -9999, 390), [-SIDE, 60]);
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

test('the hint line says how to play until the first kick goes over and goes away once learned', () => {
  const state = create(1, 1);
  assert.strictEqual(hint(state, false), 'how');
  while (state.shuttle.mode != 'fly') step(state, IDLE);
  assert.deepStrictEqual([hint(state, false), hint(state, true)], ['run', 'letGo']);
  state.good[0] = LESSON;
  assert.strictEqual(hint(state, true), 'early');
  state.good[0] = 2 * LESSON;
  assert.strictEqual(hint(state, true), '');
});

test('every word the game asks for exists in both languages', () => {
  const end = (ended, why) => reason({ ended, last: { why } });
  for (const key of ['how', 'run', 'letGo', 'early', ...Object.values(NEWS), end('near'), end('far', 'ground'), end('far', 'bag'), end('far', 'cat')]) assert.ok(TEXT.en[key] && TEXT.vi[key], key);
});

test('the wind is shown by its direction and strength', () => {
  assert.deepStrictEqual([-60, -30, 0, 30, 60].map(w => wind({ wind: w })), ['←←', '←', '', '→', '→→']);
});

test('every event of the rules has a sound, and every sound is used', () => {
  const made = new Set();
  for (let seed = 1; seed <= 30; seed++) {
    const state = create(seed, 4), near = rival(seed + 50, 3), far = rival(seed, 3);
    while (!state.ended) {
      const input = near(state, 0);
      step(state, [{ ...input, kick: input.kick || state.shuttle.age == 5 }, far(state, 1)]);
      for (const [name] of heard(state)) made.add(name);
    }
  }
  assert.deepStrictEqual([...made].sort(), [...SOUNDS].sort());
});

test('a missed kick looks different from a kick', () => {
  const kick = pose({ since: 5 }), miss = pose({ since: 5, missed: true });
  assert.ok(kick.lean < 0 && miss.lean > .2 && miss.head > .2);
});

test('a player with keys reads about keys, and nobody else does', () => {
  const hand = steer();
  assert.strictEqual(hand.keyed, false);
  hand.press({ key: 'ArrowLeft' });
  assert.strictEqual(hand.keyed, true);
  hand.press({ x: 1, y: 1 }, { x: 0, z: 300 });
  assert.strictEqual(hand.keyed, false);
  for (const lang of ['en', 'vi']) for (const key of ['how', 'run', 'letGo']) assert.ok(TEXT[lang][`${key}Keys`] && TEXT[lang][`${key}Keys`] != TEXT[lang][key]);
});

test('letting go of a finger or of Space kicks once; an arrow key only runs, and a pause lets go without a kick', () => {
  const hand = steer(), one = { x: 20, z: 300 };
  hand.move({ x: 50, y: 50 }, 390);
  hand.release({ x: 50, y: 50 });
  assert.deepStrictEqual(hand.next(one), { ...one, kick: false });
  hand.press({ x: 100, y: 500 }, one);
  assert.deepStrictEqual(hand.next(one), { ...one, kick: false });
  hand.move({ x: 130, y: 500 }, 390);
  assert.ok(hand.holding && hand.next(one).x > one.x);
  hand.release({ x: 130, y: 500 });
  assert.deepStrictEqual([hand.next(one).kick, hand.next(one).kick, hand.holding], [true, false, false]);
  hand.press({ key: 'ArrowLeft' }, one);
  assert.ok(hand.next(one).x < one.x);
  hand.press({ key: 'Space' }, one);
  hand.release({ key: 'ArrowLeft' });
  assert.deepStrictEqual(hand.next(one), { ...one, kick: false });
  hand.release({ key: 'Space' });
  assert.ok(hand.next(one).kick);
  hand.press({ x: 1, y: 1 }, one);
  hand.drop();
  hand.release({ x: 1, y: 1 });
  assert.deepStrictEqual(hand.next(one), { ...one, kick: false });
});
