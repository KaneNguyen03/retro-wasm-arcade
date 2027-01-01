import assert from 'node:assert';
import test from 'node:test';
import { hear } from '../client/games/tha_dieu/hear.js';
import { AFTER, AHEAD, DUSK, FULL, LONG, STAY, WORN, create } from '../client/games/tha_dieu/rules.js';
import { TEXT } from '../client/games/tha_dieu/text.js';
import { CAMERA, HAND, KITE, MID, alarm, along, evening, fov, gone, hint, kitePose, lettersOn, lineY, place, wind, zone } from '../client/games/tha_dieu/view.js';

const SCREENS = [390 / 844, 360 / 640, 844 / 390, 1];
const on = (x, y, z, aspect) => {
  const { at, to } = CAMERA, tilt = Math.atan2(at[1] - to[1], at[2] - to[2]), dy = y - at[1], dz = at[2] - z;
  const deep = dz * Math.cos(tilt) - dy * Math.sin(tilt), up = dy * Math.cos(tilt) + dz * Math.sin(tilt), half = Math.tan(fov(aspect) * Math.PI / 360);
  return { x: x / deep / half / aspect, y: up / deep / half };
};

test('the hand, the string at its lowest and the kite are on every screen, the kite below the top bar', () => {
  for (const aspect of SCREENS) {
    for (const [x, y] of [[HAND[0] - .4, 0], [HAND[0], HAND[1]], [MID, lineY(0)], [KITE[0] + .7, KITE[1] + .5]]) {
      const seen = on(x, y, 0, aspect);
      assert.ok(Math.abs(seen.x) < .97 && seen.y > -.97 && seen.y < .68, `${x}, ${y} on ${aspect}: ${seen.x}, ${seen.y}`);
    }
  }
});

test('the string runs from hand to kite, hangs at lineY in the middle, rises with the pull and never goes under the field', () => {
  for (const pull of [0, 2500, 5000, FULL]) {
    assert.deepStrictEqual([along(pull, 0), along(pull, 1)], [HAND, KITE]);
    assert.ok(Math.abs(along(pull, .5)[1] - lineY(pull)) < 1e-9 && Math.abs(along(pull, .5)[0] - MID) < 1e-9);
    for (let i = 0; i <= 20; i++) assert.ok(along(pull, i / 20)[1] >= 0);
  }
  assert.ok(lineY(7000) > lineY(3000) + 1);
  const state = Object.assign(create(1), { letters: [LONG / 2, 0] });
  assert.ok(Math.abs(lettersOn(state)[0][1] - lineY(5000)) < 1e-9);
  assert.deepStrictEqual(lettersOn(state)[1], HAND);
});

test('what crosses is under the middle of the string halfway through its stay, seen coming, and out of an upright screen at the end', () => {
  for (const kind of ['buffalo', 'swallows']) {
    const middle = place({ kind, at: -STAY / 2 });
    assert.ok(Math.abs(middle.x - MID) < 1e-9 && Math.abs(middle.z) < 1e-9);
    assert.ok(place({ kind, at: AHEAD }).size == 0 && place({ kind, at: 120 }).size == 1);
    assert.ok(Math.abs(on(place({ kind, at: 120 }).x, 1, place({ kind, at: 120 }).z, 390 / 844).x) < 1);
    const last = place({ kind, at: -AFTER });
    assert.ok(Math.abs(on(last.x, 1, last.z, 390 / 844).x) > 1.5);
  }
});

test('the string bar marks the part that is safe for what comes next', () => {
  const state = create(1);
  assert.deepStrictEqual(zone(state), { low: .14, high: .86, now: .5, next: '' });
  state.passers = [{ kind: 'buffalo', need: 6000, at: -STAY, hit: false }, { kind: 'swallows', need: 4000, at: 50, hit: false }];
  assert.deepStrictEqual(zone(state), { low: .14, high: .4, now: .5, next: 'swallows' });
  state.passers[0].at = 10;
  assert.deepStrictEqual([zone(state).low, zone(state).high], [.6, .86]);
});

test('wind, alarm and evening stay within nought and one, and the flute sounds higher on a tighter string', () => {
  const state = create(1);
  for (let gust = 200; gust > -90; gust--) {
    const { power, coming } = wind(Object.assign(state, { gust }));
    assert.ok(power >= 0 && power <= 1 && coming >= 0 && coming <= 1 && !(power && coming));
  }
  assert.deepStrictEqual([0, DUSK].map(tick => evening({ tick })), [0, 1]);
  assert.deepStrictEqual(alarm({ worn: WORN / 2, pull: 9000 }), { share: .5, side: 'tight' });
  const at = (pull, worn = 0) => hear(Object.assign(create(1), { pull, worn }));
  assert.ok(at(8000).pitch > at(3000).pitch && at(9000, 60).creak > 0 && at(500, 60).creak == 0);
  assert.strictEqual(hear(Object.assign(create(1), { ended: 'snap' })).flute, 0);
});

test('a lost kite flies off or drops, and a kite at dusk stays', () => {
  const end = ended => gone({ ended }, 5);
  assert.ok(end('snap').y > 0 && end('cut').y > 0 && KITE[1] + end('fall').y < 1.1);
  assert.deepStrictEqual(end('dusk'), { x: 0, y: 0, roll: 0 });
  assert.strictEqual(kitePose(create(1), 3, true).x, KITE[0]);
});

test('every hint is a line of the text, and the teaching ends', () => {
  const state = create(1);
  assert.deepStrictEqual([hint(state, false), hint(state, true)], ['start', 'how']);
  assert.strictEqual(hint(Object.assign(state, { tick: 600, passers: [{ kind: 'buffalo', need: 6000, at: 50, hit: false }] }), true), 'buffalo');
  assert.strictEqual(hint(Object.assign(state, { tick: 3000 }), true), '');
  assert.strictEqual(hint(Object.assign(state, { worn: 60, pull: 9500 }), true), 'tight');
  assert.deepStrictEqual(Object.keys(TEXT.en), Object.keys(TEXT.vi));
  for (const key of ['start', 'how', 'buffalo', 'swallows', 'tight', 'loose', 'snap', 'fall', 'cut', 'dusk', 'touch', 'gust']) assert.ok(TEXT.en[key] && TEXT.vi[key], key);
});
