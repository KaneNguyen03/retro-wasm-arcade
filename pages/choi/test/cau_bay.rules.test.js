import assert from 'node:assert';
import test from 'node:test';
import { rival } from '../client/games/cau_bay/rival.js';
import { GOAL, HIGH, LOW, MOST, REACH, SIDE, TICKS, aim, create, forecast, lane, peak, step } from '../client/games/cau_bay/rules.js';
import { TEXT } from '../client/games/cau_bay/text.js';
import { sameWords } from './words.js';

const SEEDS = Array.from({ length: 60 }, (_, i) => i + 1);
const CAP = 60 * 60 * 10;
const IDLE = { x: 0, z: 0, kick: false };

function match(seed, round, near, far) {
  const state = create(seed, round), inputs = [], events = [];
  while (!state.ended && state.tick < CAP) {
    const pair = [near(state, 0), far(state, 1)];
    inputs.push(pair);
    step(state, pair);
    if (state.event) events.push(state.event);
  }
  return { state, inputs, events };
}
const still = state => ({ x: state.people[0].x, z: state.people[0].z, kick: false });
const bots = (seed, round, a = 3, b = 3) => match(seed, round, rival(seed + 500, a), rival(seed, b));

const coming = (state, x, height) => {
  Object.assign(state.shuttle, { mode: 'fly', side: 0, kind: 'toss', x, y: 4 * height, z: 300, from: [x, 4 * height, 300], to: [x, 300], top: 0, age: 149, span: 200 });
};
const flying = (columns, x, height, off, touches = 0) => {
  const state = create(3, 1);
  state.columns = [...columns];
  state.touches = touches;
  Object.assign(state.people[0], { x: x - off, z: 300 });
  coming(state, x, height);
  step(state, [{ x: x - off, z: 300, kick: true }, still({ people: [state.people[1]] })]);
  assert.strictEqual(state.kicks, 1);
  return state;
};
const finish = state => {
  while (state.shuttle.mode == 'fly') step(state, [still(state), { x: state.people[1].x, z: state.people[1].z, kick: false }]);
  return state;
};

const PINNED = [5444, [4, 5], [2, 1, 3, 4, 2], 59];
test('a full round from a fixed seed ends as recorded here, and replays to the same end from its inputs', () => {
  const first = bots(7, 5);
  const { tick, points, columns, kicks } = first.state;
  assert.deepStrictEqual([tick, points, columns, kicks], PINNED);
  const again = create(7, 5);
  for (const pair of first.inputs) step(again, pair);
  assert.deepStrictEqual(again, first.state);
  assert.notDeepStrictEqual(bots(8, 5).state, first.state);
});

test('every number in the state stays whole', () => {
  const whole = value => (typeof value == 'number' ? Number.isSafeInteger(value) : value && typeof value == 'object' ? Object.values(value).every(whole) : true);
  for (const round of [1, 3, 5]) {
    const state = create(11, round), a = rival(1, 3), b = rival(2, 3);
    while (!state.ended) {
      step(state, [a(state, 0), b(state, 1)]);
      assert.ok(whole(state), JSON.stringify(state));
    }
  }
});

test('every round between two equal rivals ends, with one side at the goal', () => {
  for (const seed of SEEDS) for (const round of [1, 2, 3, 4, 5, 9]) {
    const { state } = bots(seed, round);
    assert.ok(state.ended, `seed ${seed}, round ${round}`);
    assert.strictEqual(Math.max(...state.points), GOAL);
    assert.strictEqual(state.ended, state.points[0] == GOAL ? 'near' : 'far');
  }
});

test('whoever never kicks loses every rally', () => {
  const { state } = match(5, 1, still, rival(5, 1));
  assert.deepStrictEqual([state.ended, state.points[0], state.points[1]], ['far', 0, GOAL]);
});

test('an early kick flies low and fast, a late kick flies high and slow', () => {
  const early = flying([1, 1, 1, 1, 1], 0, HIGH, 0), late = flying([1, 1, 1, 1, 1], 0, LOW, 0);
  assert.ok(early.shuttle.span < late.shuttle.span);
  assert.ok(peak(HIGH) < peak(LOW));
});

test('an early kick clears two bags and not three; a late one clears the highest pile', () => {
  const end = (bags, height) => finish(flying(Array(5).fill(bags), 0, height, 0)).last?.why;
  assert.strictEqual(end(2, HIGH), 'ground');
  assert.strictEqual(end(3, HIGH), 'bag');
  assert.strictEqual(end(MOST, LOW), 'ground');
});

test('the shuttle flies away from the kicker: standing left of it sends it right', () => {
  assert.ok(flying([1, 1, 1, 1, 1], 0, 60, REACH / 2).shuttle.to[0] > 0);
  assert.ok(flying([1, 1, 1, 1, 1], 0, 60, -REACH / 2).shuttle.to[0] < 0);
  assert.strictEqual(aim(200, 200), 0);
  assert.ok(aim(REACH, 0) <= SIDE && aim(-REACH, 0) >= -SIDE);
});

test('a bag that is hit falls off and the kicker loses the rally', () => {
  const state = finish(flying([3, 3, 3, 3, 3], 0, HIGH, 0));
  assert.deepStrictEqual(state.points, [0, 1]);
  assert.deepStrictEqual(state.columns, [3, 3, 2, 3, 3]);
});

test('scoring over a pile makes that pile one bag higher, up to the most', () => {
  for (const [bags, then] of [[1, 2], [MOST, MOST]]) {
    const state = finish(flying(Array(5).fill(bags), 0, LOW, 0));
    assert.deepStrictEqual(state.points, [1, 0]);
    assert.deepStrictEqual(state.columns, [bags, bags, then, bags, bags]);
  }
});

test('a kick let go a little early waits for the shuttle; one far too early misses', () => {
  const run = before => {
    const state = create(3, 1), at = still(state);
    while (state.shuttle.mode != 'fly') step(state, [at, IDLE]);
    while (state.shuttle.y > HIGH + before || state.shuttle.age * 2 < state.shuttle.span) step(state, [at, IDLE]);
    step(state, [{ ...at, kick: true }, IDLE]);
    for (let i = 0; i < 40 && !state.kicks; i++) step(state, [at, IDLE]);
    return state.kicks;
  };
  assert.strictEqual(run(20), 1);
  assert.strictEqual(run(120), 0);
});

test('a kick before the toss does nothing, so the tap that starts the round costs no rest', () => {
  const state = create(3, 1);
  step(state, [{ ...still(state), kick: true }, IDLE]);
  assert.deepStrictEqual([state.shuttle.mode, state.people[0].want, state.people[0].rest], ['held', 0, 0]);
});

test('a player at the net waits until the shuttle has crossed to their side', () => {
  for (const [side, way] of [[0, 1], [1, -1]]) {
    const state = create(3, 1);
    Object.assign(state.people[side], { x: 0, z: 60 * way });
    Object.assign(state.shuttle, { mode: 'fly', side, kind: 'kick', from: [0, 90, -480 * way], to: [0, 340 * way], top: 100, age: 44, span: 80, z: -30 * way });
    const inputs = state.people.map(({ x, z }, i) => ({ x, z, kick: i == side }));
    step(state, inputs);
    assert.deepStrictEqual([state.shuttle.z * way < 0, state.kicks], [true, 0]);
    while (!state.kicks && state.shuttle.mode == 'fly') step(state, inputs);
    assert.ok(state.kicks == 1 && state.shuttle.from[2] * way > 0);
    finish(state);
    assert.ok(state.last.lane >= 0);
  }
});

test('a steady tapper under the toss always kicks it over, whatever the rhythm and its start', () => {
  for (let period = 1; period <= 30; period++) for (let start = 0; start < period; start++) {
    const state = create(3, 1);
    for (let tick = start; !state.last && !state.kicks; tick++) step(state, [{ ...still(state), kick: tick % period == 0 }, IDLE]);
    assert.strictEqual(state.kicks, 1, `a tap every ${period} ticks from ${start}`);
    finish(state);
    assert.strictEqual(state.good[0], 1);
  }
});

test('a kick far too early costs a rest and counts as a miss, and a tap in that rest is kept', () => {
  const state = create(3, 1), at = still(state);
  while (state.shuttle.mode != 'fly') step(state, [at, IDLE]);
  step(state, [{ ...at, kick: true }, IDLE]);
  while (!state.people[0].rest) step(state, [at, IDLE]);
  assert.deepStrictEqual([state.event, state.people[0].misses], ['miss', 1]);
  step(state, [{ ...at, kick: true }, IDLE]);
  while (state.people[0].rest) step(state, [at, IDLE]);
  step(state, [at, IDLE]);
  assert.ok(state.people[0].want > 0);
});

test('the rally speeds up with every kick', () => {
  const span = touches => flying([1, 1, 1, 1, 1], 0, 60, 0, touches).shuttle.span;
  assert.ok(span(8) < span(0));
});

test('each of the first five rounds brings something new', () => {
  const [one, two, three, four, five] = [1, 2, 3, 4, 5].map(round => create(9, round));
  assert.ok(one.columns.every(c => c == one.columns[0]) && !one.cat.on);
  assert.ok(new Set(two.columns).size > 1);
  const windy = state => {
    const seen = new Set(), a = rival(1, 3), b = rival(2, 3);
    while (!state.ended) {
      step(state, [a(state, 0), b(state, 1)]);
      seen.add(state.wind);
    }
    return seen.size > 1;
  };
  assert.ok(!windy(two) && windy(three));
  assert.ok(!three.cat.on && four.cat.on);
  assert.ok(five.brisk > four.brisk);
});

test('the cat counts as one more bag on the pile it stands on', () => {
  const state = flying([2, 2, 2, 2, 2], 0, HIGH, 0);
  state.cat = { on: true, x: 0, way: 0 };
  finish(state);
  assert.deepStrictEqual([state.last.why, state.columns[2]], ['cat', 2]);
});

test('a better rival wins more, and a round lasts about two minutes at most', () => {
  let wins = 0;
  const spans = [];
  for (const seed of SEEDS) {
    const { state } = bots(seed, 1 + seed % 5, 1, 5);
    wins += state.ended == 'far';
    spans.push(state.tick / TICKS);
  }
  spans.sort((a, b) => a - b);
  assert.ok(wins > SEEDS.length * .6, `${wins} of ${SEEDS.length}`);
  assert.ok(spans.at(-1) < 150, `longest ${spans.at(-1)} s`);
});

test('the lanes cover the net from side to side', () => {
  assert.deepStrictEqual([-SIDE, -SIDE + 119, 0, SIDE].map(lane), [0, 0, 2, 4]);
});

test('the forecast tells the truth about the kick that follows', () => {
  for (const height of [LOW, 40, 70, 100, 130, HIGH]) for (const off of [-80, -25, 0, 25, 80]) for (const bags of [1, 2, 3, 4]) {
    const state = create(3, 1);
    state.columns = Array(5).fill(bags);
    Object.assign(state.people[0], { x: 40 - off, z: 300 });
    coming(state, 40, height);
    state.shuttle.y = height;
    const told = forecast(state, 0);
    step(state, [{ x: 40 - off, z: 300, kick: true }, { x: 0, z: -340, kick: false }]);
    assert.deepStrictEqual(state.shuttle.to, told.to);
    finish(state);
    assert.deepStrictEqual([state.last.lane, state.last.why == 'ground'], [told.lane, told.clear], `height ${height}, off ${off}, ${bags} bags`);
  }
});

test('Vietnamese and English say the same things', () => sameWords(TEXT, 'cau_bay'));
