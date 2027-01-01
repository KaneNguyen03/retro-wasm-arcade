import assert from 'node:assert';
import test from 'node:test';
import { COUNT, SIDE, ahead, clockwise } from '../client/ring.js';

test('a lifted piece goes round the board forwards, never back', () => {
  for (let from = 0; from < 32; from++) for (let to = 0; to < 32; to++) {
    const corners = [];
    for (let i = (from + 1) % 32; from != to && i != to; i = (i + 1) % 32) if (i % 8 == 0) corners.push(i);
    assert.deepStrictEqual(ahead(from, to), [...corners, to], `${from} to ${to}: every corner on the way round, in order, then the square`);
  }
  assert.deepStrictEqual([COUNT, SIDE], [32, 8]);
  assert.deepStrictEqual(ahead(24, 20), [0, 8, 16, 20]);
  assert.deepStrictEqual(ahead(24, 28), [28]);
  assert.deepStrictEqual(ahead(5, 5), [5]);
  assert.deepStrictEqual(ahead(31, 30), [0, 8, 16, 24, 30]);
});

test('clockwise is the way a clock goes on a screen, where y grows downwards', () => {
  const clock = [[1, 0], [1, 1], [0, 1], [0, 0]];
  assert.ok(clockwise(clock));
  assert.ok(!clockwise([...clock].reverse()));
});
