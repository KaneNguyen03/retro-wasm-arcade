import assert from 'node:assert';
import test from 'node:test';
import { FULL, GENTLE, METRE, SPLASH, STREET, THANKS, TICKS, TOP, WARN, WAVE, band, create, depthAt, step } from '../client/games/ngap_roi/rules.js';
import { TEXT } from '../client/games/ngap_roi/text.js';
import { sameWords } from './words.js';

const SEEDS = Array.from({ length: 200 }, (_, i) => i + 1);
const LAG = 15;
const CAP = 60000;
const STRETCH = 8 * METRE;

function scripted(seen, state) {
  const ahead = [0, 1, 2, 3].map(i => depthAt(state, seen.pos + i * seen.speed * LAG));
  const [low, high] = band(Math.max(...ahead), seen.swell);
  const near = state.things.some(t => t.kind != 'truck' && t.at > state.pos && t.at - seen.pos < 14 * METRE);
  const wish = Math.min(high - 130, near ? GENTLE - 60 : TOP);
  return seen.speed < Math.max(wish, Math.min(low + 40, high));
}
const steady = speed => seen => seen.speed < speed;

function play(seed, choose, each = () => {}) {
  const state = create(seed);
  const late = [], changes = [], events = [];
  let held = false;
  while (!state.ended && state.tick < CAP) {
    late.push({ pos: state.pos, speed: state.speed, swell: state.swell });
    if (late.length > LAG + 1) late.shift();
    const holding = choose(late[0], state);
    if (holding != held) changes.push(state.tick);
    held = holding;
    step(state, holding);
    if (state.event) events.push([state.event, state.tick]);
    each(state);
  }
  return { state, changes, events };
}

function replay(seed, changes) {
  const state = create(seed), flips = new Set(changes);
  let held = false;
  while (!state.ended && state.tick < CAP) {
    if (flips.has(state.tick)) held = !held;
    step(state, held);
  }
  return state;
}

const PLAYERS = { 'never holds': () => false, 'always holds': () => true, 'flips every tick': (seen, state) => state.tick % 2 == 0, scripted };

const flat = (depth, speed, things = []) => {
  const state = create(1);
  state.cells = state.cells.map(() => depth);
  state.things = things;
  state.speed = speed;
  return state;
};

test('the recorded changes of a full round replay to the same end, and another seed gives another street', () => {
  for (const seed of SEEDS.slice(0, 40)) {
    const first = play(seed, scripted);
    assert.deepStrictEqual(play(seed, scripted).state, first.state);
    assert.deepStrictEqual(replay(seed, first.changes), first.state);
    assert.notDeepStrictEqual(create(seed + 1000).cells, create(seed).cells);
  }
});

test('deeper water allows less speed and asks for a little more, until no speed is safe', () => {
  assert.deepStrictEqual(band(0, 0), [0, TOP]);
  assert.deepStrictEqual(band(100, 0), [0, TOP]);
  assert.deepStrictEqual(band(200, 0), [70, 740]);
  assert.deepStrictEqual(band(300, 0), [140, 480]);
  const [low, high] = band(450, 0);
  assert.ok(low > high);
});

test('a wave asks for much more throttle and leaves the upper limit alone', () => {
  assert.deepStrictEqual(band(200, 120), [430, 740]);
});

test('too slow in deep water fills the stall meter, too fast fills the water meter, and the right speed empties both', () => {
  const slow = step(flat(300, 50), false);
  assert.ok(slow.stall > 0 && slow.soak == 0);
  const fast = step(flat(300, 900), true);
  assert.ok(fast.soak > 0 && fast.stall == 0);
  const right = flat(300, 300);
  right.stall = right.soak = 300;
  step(right, true);
  assert.ok(right.stall < 300 && right.soak < 300);
  const shallow = flat(50, 0);
  shallow.stall = shallow.soak = 300;
  step(shallow, false);
  assert.ok(shallow.stall < right.stall && shallow.soak < right.soak);
});

test('a full stall meter stops the engine, a full water meter drowns it, and then nothing moves', () => {
  for (const [speed, holding, meter, ended] of [[0, false, 'stall', 'stalled'], [TOP, true, 'soak', 'drowned']]) {
    const state = flat(300, speed);
    state[meter] = FULL - 1;
    step(state, holding);
    assert.deepStrictEqual([state.ended, state[meter]], [ended, FULL]);
    const kept = structuredClone(state);
    assert.deepStrictEqual(step(state, true), { ...kept, event: '' });
  }
});

test('a marked hole lets water in only when it is taken fast', () => {
  const over = speed => {
    const state = step(flat(50, speed, [{ kind: 'hole', at: 1 }]), true);
    return [state.event, state.soak, state.next];
  };
  assert.deepStrictEqual(over(GENTLE - 50), ['', 0, 1]);
  assert.deepStrictEqual(over(GENTLE + 50), ['hole', SPLASH - 10, 1]);
  const full = flat(50, TOP, [{ kind: 'hole', at: 1 }]);
  full.soak = FULL - SPLASH + 50;
  step(full, true);
  assert.deepStrictEqual([full.ended, full.soak], ['drowned', FULL]);
});

test('a walker thanks a gentle rider with points and gets splashed by a fast one', () => {
  const past = speed => {
    const state = step(flat(50, speed, [{ kind: 'walker', at: 1 }]), true);
    return [state.event, state.score, state.soak, state.things[0].met];
  };
  assert.deepStrictEqual(past(GENTLE - 50), ['thanks', THANKS, 0, 'thanks']);
  assert.deepStrictEqual(past(GENTLE + 50), ['splash', 0, 0, 'splash']);
});

test('a truck sounds its horn first, then its wave lifts the water and goes', () => {
  const state = step(flat(50, 300, [{ kind: 'truck', at: 1 }]), true);
  assert.deepStrictEqual([state.event, state.swell], ['horn', 0]);
  const swells = Array.from({ length: WARN + WAVE + 5 }, () => step(state, state.speed < 300).swell);
  assert.ok(swells.slice(0, WARN - 1).every(swell => swell == 0));
  assert.ok(Math.max(...swells) >= 130 && Math.max(...swells) <= 150);
  assert.deepStrictEqual(swells.slice(-3), [0, 0, 0]);
});

test('the three new things come one street at a time, in an order the seed picks', () => {
  const orders = new Set();
  for (const seed of SEEDS) {
    const { things, cells } = create(seed), seen = [];
    const inStreet = n => new Set(things.filter(t => Math.floor(t.at / STREET) == n - 1).map(t => t.kind));
    for (let street = 1; street <= 4; street++) {
      for (const kind of inStreet(street)) if (!seen.includes(kind)) seen.push(kind);
      assert.strictEqual(seen.length, street - 1, `seed ${seed}, street ${street}`);
    }
    assert.ok(things.every((t, i) => !i || t.at - things[i - 1].at >= 8 * METRE));
    assert.ok(cells[0] < 100);
    orders.add(seen.join());
  }
  assert.strictEqual(orders.size, 6);
});

test('of 200 runs of five rounds, all but a few bring more than one kind of first new thing', () => {
  const same = SEEDS.filter(seed => new Set(Array.from({ length: 5 }, (_, i) => create(1798761600000 + seed * 100000 + i * 41234).things[0].kind)).size == 1);
  assert.ok(same.length <= 8, `${same.length} of 200`);
});

test('every round ends, and one way of pressing is never enough', () => {
  for (const [name, choose] of Object.entries(PLAYERS)) {
    for (const seed of SEEDS) {
      const { state } = play(seed, choose);
      assert.ok(['stalled', 'drowned'].includes(state.ended), `${name}, seed ${seed}: no end`);
      if (name == 'never holds') assert.deepStrictEqual([state.ended, state.score], ['stalled', 0]);
      if (name == 'always holds') assert.ok(state.ended == 'drowned' && state.street <= 2, `seed ${seed}: street ${state.street}`);
    }
  }
});

test('a player who only holds the gas lasts at least eight seconds', () => {
  for (const seed of SEEDS) assert.ok(play(seed, PLAYERS['always holds']).state.tick >= 8 * TICKS, `seed ${seed}`);
});

test('a scripted rider who sees 15 ticks late reaches street 5 on every seed, in a round of 60 to 90 seconds', t => {
  const runs = SEEDS.map(seed => play(seed, scripted));
  const sorted = pick => runs.map(pick).sort((a, b) => a - b);
  const line = list => `${list[0]} / ${list[100]} / ${list.at(-1)}`;
  const seconds = sorted(r => Math.round(r.state.tick / TICKS));
  t.diagnostic(`lowest / middle / highest of 200: seconds ${line(seconds)}; street ${line(sorted(r => r.state.street))}; score ${line(sorted(r => r.state.score))}; presses ${line(sorted(r => r.changes.length))}`);
  assert.ok(sorted(r => r.state.street)[0] >= 5);
  assert.ok(seconds[0] >= 60 && seconds.at(-1) <= 90, line(seconds));
});

test('one steady speed scores clearly less than a rider who reads the water', t => {
  const middle = choose => SEEDS.slice(0, 60).map(seed => play(seed, choose).state.score).sort((a, b) => a - b)[30];
  const reader = middle(scripted), scores = [200, 300, 350, 440, 600, 750].map(speed => middle(steady(speed)));
  t.diagnostic(`reader ${reader}; steady 200, 300, 350, 440, 600, 750: ${scores}`);
  assert.ok(Math.max(...scores) <= reader * .8, `${scores} against ${reader}`);
});

test('the state holds whole numbers that are never below zero', () => {
  const whole = (values, where) => {
    for (const value of values) if (typeof value == 'number' && !(Number.isSafeInteger(value) && value >= 0)) assert.fail(`${where}: ${value}`);
  };
  for (const choose of Object.values(PLAYERS)) {
    for (const seed of [0, 1, 4294967295]) {
      const { cells, things } = create(seed);
      whole([...cells, ...things.map(t => t.at)], `seed ${seed}, the road`);
      play(seed, choose, state => whole(Object.values(state), `seed ${seed}, tick ${state.tick}`));
    }
  }
  assert.strictEqual(create(-1).seed, 4294967295);
});

test('the depth runs smoothly from one stretch to the next', () => {
  const state = create(7);
  for (let pos = 0; pos < 3 * STREET; pos += METRE / 4) assert.ok(Math.abs(depthAt(state, pos) - depthAt(state, pos + METRE / 4)) <= 15, `at ${pos}`);
  assert.deepStrictEqual([depthAt(state, 0), depthAt(state, STRETCH)], state.cells.slice(0, 2));
});

test('Vietnamese and English say the same things', () => sameWords(TEXT, 'ngap_roi'));
