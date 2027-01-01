import assert from 'node:assert';
import test from 'node:test';
import { LIMIT, WALK, create, step } from '../client/games/ganh_hang/rules.js';
import { APART, calmness, lesson, pace, sideOf, spotOf, tilt, travelled } from '../client/games/ganh_hang/view.js';

const leaning = by => Object.assign(create(1), { baskets: by > 0 ? [[], Array(by).fill('herb')] : [Array(-by).fill('herb'), []] });

test('a finger picks the half of the page it is on, and the arrows and A and D do the same', () => {
  assert.deepStrictEqual([10, 194, 196, 380].map(x => sideOf({ x, key: '' }, 390)), [0, 0, 1, 1]);
  assert.deepStrictEqual(['ArrowLeft', 'KeyA', 'ArrowRight', 'KeyD', 'Space'].map(key => sideOf({ x: 0, key }, 390)), [0, 0, 1, 1, null]);
});

test('the heavy side hangs lower, and the colour warns before the pole tips', () => {
  assert.ok(tilt(leaning(4)) < tilt(leaning(1)) && tilt(leaning(1)) < 0 && tilt(leaning(-3)) > 0);
  assert.deepStrictEqual([0, 2, 3, LIMIT, LIMIT + 1].map(by => calmness(leaning(by))), ['good', 'good', 'near', 'near', 'bad']);
});

test('the street moves on without a jump, and the guest in front stands before the seller', () => {
  const state = create(3);
  let before = travelled(state);
  for (let i = 0; i < 600; i++) {
    step(state, state.walk ? null : i % 2);
    const now = travelled(state);
    assert.ok(now >= before - 1e-9 && now - before <= APART / WALK + 1e-9);
    before = now;
    if (!state.walk) assert.ok(Math.abs(spotOf(state.queue[0].id, now)[0]) < 1e-9);
  }
  const [a, b] = state.queue.map(({ id }) => spotOf(id, travelled(state)));
  assert.ok(Math.abs(a[2] - b[2] - APART) < 1e-9);
});

test('the patience bar is full while walking and empties while the guest waits', () => {
  const state = create(1);
  assert.strictEqual(pace(state), 1);
  while (state.walk) step(state);
  const full = pace(state);
  for (let i = 0; i < 60; i++) step(state);
  assert.ok(full == 1 && pace(state) < full && pace(state) > 0);
});

test('the hint teaches once, warns of a tipping pole at any time, and then tells what is ahead', () => {
  const state = create(1), done = { sell: 2, take: 1 };
  state.queue.forEach(guest => Object.assign(guest, { ground: 0, cat: -1, gives: false }));
  assert.strictEqual(lesson(state, { sell: 0, take: 0 }), 'how');
  assert.strictEqual(lesson(state, done), '');
  assert.strictEqual(lesson({ ...state, tipping: 3 }, done), 'howTip');
  state.queue[1].ground = 2;
  assert.strictEqual(lesson(state, done), 'slopeRight');
  state.queue[1].cat = 0;
  assert.strictEqual(lesson(state, done), 'catAhead');
  state.queue[0].gives = true;
  assert.strictEqual(lesson(state, { sell: 2, take: 0 }), 'howTake');
});
