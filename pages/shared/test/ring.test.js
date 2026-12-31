import assert from 'node:assert';
import test from 'node:test';
import { COUNT, SIDE, ahead, clockwise } from '../client/ring.js';

const forward = (from, to) => ((to - from) % COUNT + COUNT) % COUNT;

test('a lifted piece goes round the board forwards, never back', () => {
  for (let from = 0; from < COUNT; from++) for (let to = 0; to < COUNT; to++) {
    const path = ahead(from, to), far = path.map(i => forward(from, i));
    assert.strictEqual(path.at(-1), to);
    assert.ok(path.slice(0, -1).every(i => i % SIDE == 0), `${from} to ${to}: it turns only at the corners`);
    assert.ok(far.slice(0, -1).every((d, k) => d > 0 && d < far.at(-1) && (k == 0 || d > far[k - 1])), `${from} to ${to}: ${path}`);
  }
  assert.deepStrictEqual(ahead(24, 20), [0, 8, 16, 20]);
  assert.deepStrictEqual(ahead(24, 28), [28]);
  assert.deepStrictEqual(ahead(5, 5), [5]);
});

test('clockwise is the way a clock goes on a screen, where y grows downwards', () => {
  const clock = [[1, 0], [1, 1], [0, 1], [0, 0]];
  assert.ok(clockwise(clock));
  assert.ok(!clockwise([...clock].reverse()));
});
