import assert from 'node:assert';
import test from 'node:test';
import { rival } from '../client/games/cau_bay/rival.js';
import { GOAL, HIGH, LOW, MOST, REACH, SIDE, TICKS, aim, create, forecast, lane, letGo, peak, step } from '../client/games/cau_bay/rules.js';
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

const PINNED = [3714, [2, 5], [1, 1, 4, 4, 2], 37];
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

const incoming = () => {
  const state = create(3, 1);
  Object.assign(state.shuttle, { mode: 'fly', side: 0, kind: 'kick', from: [0, 90, -340], to: [0, 340], top: 230, age: 0, span: 90, y: 90, z: -340 });
  return state;
};
const tapAt = tick => {
  const state = incoming();
  for (let i = 0; state.shuttle.mode == 'fly' && !state.kicks; i++) step(state, [{ ...still(state), kick: i == tick }, IDLE]);
  return state;
};

test('a kick let go a little early waits for the shuttle; one far too early misses', () => {
  const first = Array.from({ length: 90 }, (_, tick) => tick).find(tick => tapAt(tick).kicks);
  assert.ok(first > 45 && tapAt(first).shuttle.from[1] > 120);
  assert.deepStrictEqual([tapAt(first - 1).kicks, tapAt(first - 1).people[0].misses], [0, 1]);
  assert.strictEqual(tapAt(5).kicks, 0);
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

test('a tap at any time during your toss waits for it', () => {
  for (const age of [1, 20, 50, 83]) {
    const state = create(3, 1);
    while (state.shuttle.age < age - 1 || state.shuttle.mode != 'fly') step(state, [still(state), IDLE]);
    step(state, [{ ...still(state), kick: true }, IDLE]);
    while (!state.kicks && !state.last) step(state, [still(state), IDLE]);
    assert.deepStrictEqual([state.kicks, state.people[0].misses], [1, 0], `a tap at ${age}`);
  }
});

test('no steady rhythm misses every toss of a match: every period up to 240 ticks, from every start', () => {
  for (let period = 1; period <= 240; period++) for (let start = 0; start < period; start++) {
    const state = create(3, 1);
    for (let tick = start; !state.ended && !state.kicks; tick++) step(state, [{ ...still(state), kick: tick % period == 0 }, IDLE]);
    assert.strictEqual(state.kicks, 1, `a tap every ${period} ticks from ${start}`);
    finish(state);
    assert.strictEqual(state.good[0], 1);
  }
});

test('a rhythm no slower than a toss meets every toss of a match', () => {
  for (let period = 1; period <= 82; period++) for (let start = 0; start < period; start += 9) {
    const state = create(period, 1), far = rival(period, 1);
    for (let tick = start; !state.ended; tick++) {
      step(state, [{ ...still(state), kick: tick % period == 0 }, far(state, 1)]);
      assert.ok(!state.idle || state.last.winner == 0, `a tap every ${period} ticks from ${start}`);
    }
  }
});

test('an untouched toss makes the next one hang longer and go higher, and a kick ends that', () => {
  const state = create(3, 1), tosses = [];
  while (!state.ended) {
    step(state, [still(state), IDLE]);
    if (state.event == 'toss') tosses.push([state.shuttle.span, state.shuttle.top]);
  }
  assert.deepStrictEqual(tosses, [[84, 210], [108, 240], [132, 270], [156, 300], [180, 330]]);
  const again = create(3, 1);
  while (!again.last) step(again, [still(again), IDLE]);
  while (!again.kicks) step(again, [{ ...still(again), kick: true }, IDLE]);
  finish(again);
  assert.strictEqual(again.idle, 0);
});

test('a toss goes less high from a corner, and as high as ever from the middle', () => {
  const topFrom = (x, z) => {
    const state = create(3, 1), there = { x, z, kick: false };
    Object.assign(state.people[0], { x, z });
    while (state.shuttle.mode != 'fly') step(state, [there, IDLE]);
    return state.shuttle.top;
  };
  assert.deepStrictEqual([topFrom(300, 540), topFrom(-300, 540), topFrom(0, 340)], [105, 105, 210]);
});

test('a tap during the rival\'s toss does not wait for anything: it misses', () => {
  const state = create(3, 1);
  state.last = { winner: 0, why: 'ground', lane: 2 };
  Object.assign(state.shuttle, { mode: 'down', wait: 1 });
  while (state.shuttle.mode != 'fly') step(state, [still(state), IDLE]);
  assert.deepStrictEqual([state.shuttle.side, state.shuttle.kind], [1, 'toss']);
  step(state, [{ ...still(state), kick: true }, IDLE]);
  while (state.shuttle.mode == 'fly') step(state, [still(state), IDLE]);
  assert.strictEqual(state.people[0].misses, 1);
});

test('a kick far too early costs a rest and counts as a miss, and a tap in that rest is kept', () => {
  const state = incoming(), at = still(state);
  step(state, [{ ...at, kick: true }, IDLE]);
  while (!state.people[0].rest) step(state, [at, IDLE]);
  assert.deepStrictEqual([state.event, state.people[0].misses], ['miss', 1]);
  step(state, [{ ...at, kick: true }, IDLE]);
  while (state.people[0].rest) step(state, [at, IDLE]);
  step(state, [at, IDLE]);
  assert.ok(state.people[0].want > 0);
});

test('a tap kept when the rally ends, or when a pause lets go, comes to nothing', () => {
  const over = incoming(), at = still(over);
  over.people[0].x = 250;
  while (over.shuttle.mode == 'fly') step(over, [{ x: 250, z: 340, kick: true }, IDLE]);
  const { misses } = over.people[0];
  while (over.shuttle.mode != 'fly') step(over, [{ x: 250, z: 340, kick: true }, IDLE]);
  assert.strictEqual(over.people[0].misses, misses);
  const paused = create(3, 1);
  while (paused.shuttle.mode != 'fly') step(paused, [at, IDLE]);
  step(paused, [{ ...at, kick: true }, IDLE]);
  letGo(paused, 0);
  while (!paused.last) step(paused, [still(paused), IDLE]);
  assert.strictEqual(paused.kicks, 0);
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
