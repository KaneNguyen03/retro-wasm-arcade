import assert from 'node:assert';
import test from 'node:test';
import { LIFT, LOW, TURN, aloft, create, step } from '../client/games/nhay_day/rules.js';
import { TEXT } from '../client/games/nhay_day/text.js';
import { CAMERA, END, HAND, REACH, SPOTS, count, fov, hint, invited, leap, left, note, ropeAt, turned } from '../client/games/nhay_day/view.js';
import { SOUNDS, flying } from '../client/games/nhay_day/voices.js';

const SCREENS = { upright: 390 / 844, small: 360 / 640, sideways: 844 / 390, desktop: 1280 / 800 };
const KID = { id: 0, kind: 'kid', in: true };

const less = (a, b) => a.map((x, i) => x - b[i]);
const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);
const unit = a => a.map(x => x / Math.hypot(...a));
const cross = ([a, b, c], [x, y, z]) => [b * z - c * y, c * x - a * z, a * y - b * x];
const seen = (point, aspect) => {
  const ahead = unit(less(CAMERA.to, CAMERA.at)), right = unit(cross(ahead, [0, 1, 0])), from = less(point, CAMERA.at);
  const deep = dot(from, ahead), half = Math.tan(fov(aspect) * Math.PI / 360);
  return [dot(from, right) / deep / half / aspect, dot(from, cross(right, ahead)) / deep / half];
};

test('both turners and the whole swing of the rope are in the picture on every screen, below the top bar', () => {
  for (const [name, aspect] of Object.entries(SCREENS)) {
    const points = [[-END - .5, 0, 0], [END + .5, 0, 0], [-END - .5, 1.6, 0], [END + .5, 1.6, 0], ...[0, 1, 2, 3].map(i => ropeAt(.5, i * Math.PI / 2))];
    for (const point of points) {
      const [x, y] = seen(point, aspect);
      assert.ok(Math.abs(x) <= 1 && y > -.9 && y < .5, `${name}: ${point} is at ${x.toFixed(2)}, ${y.toFixed(2)}`);
    }
  }
});

test('the rope goes over every head and just clears the ground', () => {
  for (const x of SPOTS) {
    const along = (x / END + 1) / 2;
    assert.ok(ropeAt(along, 0)[1] > 1.75, `over ${x}`);
    const low = ropeAt(along, Math.PI)[1];
    assert.ok(low > 0 && low < .25, `under ${x}: ${low.toFixed(2)}`);
  }
  assert.ok(HAND - REACH > .01);
});

test('a friend is off the ground exactly while the rules say so', () => {
  const state = { ...create(1), rest: 0 };
  for (state.beat = 0; state.beat < state.period; state.beat++) {
    const { up, bend } = leap(state, KID, 0);
    if (!aloft(state, KID)) assert.strictEqual(up, 0);
    else assert.ok(up >= 0 && bend == 0);
  }
  assert.ok(leap({ ...state, beat: state.period / 2 }, KID, 0).up > .3);
});

test('the rope is drawn between two ticks, and lies still until it is lifted', () => {
  const state = create(1);
  assert.strictEqual(turned(state, .5), Math.PI);
  while (state.rest) step(state, false);
  assert.strictEqual(turned(state, 0), 0);
  assert.ok(turned(state, .5) > 0 && turned(state, 1) < 2 * Math.PI * (LOW / TURN));
  assert.ok(turned({ ...state, rest: LIFT / 2 }, 0) < Math.PI);
});

test('the hint teaches the hold, then the moment, then the friends, and goes away', () => {
  const state = create(1);
  assert.strictEqual(hint(state), 'how');
  assert.strictEqual(hint({ ...state, score: 1 }), 'when');
  assert.strictEqual(hint({ ...state, longest: 4 }), 'invite');
  assert.strictEqual(hint({ ...state, longest: 8 }), '');
  assert.strictEqual(hint({ ...state, ended: 'drum' }), '');
});

test('every piece of news has its words, every event its sound or its words', () => {
  const events = new Set();
  for (const hand of [() => true, state => state.tick % 53 < 20]) {
    const state = create(3, 5);
    while (!state.ended) for (const event of step(state, hand(state)).events) events.add(event);
  }
  for (const event of [...events, 'joined', 'dogIn', 'dogWaits', 'neat']) {
    const news = note([event]);
    assert.ok(news ? TEXT.en[news] && TEXT.vi[news] : SOUNDS.includes(event), event);
  }
  assert.ok(events.has('trip') && SOUNDS.includes('drum') && TEXT.vi.drum);
});

test('the meters run from full to empty and from empty to the next friend', () => {
  const state = create(1);
  assert.deepStrictEqual([left(state), invited(state), count(state)], [1, 0, 1]);
  assert.strictEqual(invited({ ...state, chain: 6 }), .5);
  assert.deepStrictEqual(flying(state), []);
});
