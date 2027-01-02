import assert from 'node:assert';
import test from 'node:test';
import { CELL, CELLS, CREST, FULL, GENTLE, METRE, ROOM, SPLASH, STREET, THANKS, TICKS, TOP, WARN, WAVE, band, create, depthAt, reach, step } from '../client/games/ngap_roi/rules.js';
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

const GOLDEN = [[4859, 222, 'drowned'], [909, 104, 'drowned']];
const RIDES = [
  [5, 4859, 424, 'stalled', 'street horn horn street thanks splash horn street thanks horn street thanks hole'],
  [4, 4047, 312, 'drowned', 'street horn horn street splash splash horn street splash hole horn horn'],
];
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

test('two fixed ways of pressing give the results written here', () => {
  const pressed = (seed, on, every) => {
    const state = create(seed);
    while (!state.ended) step(state, state.tick % every < on);
    return [state.tick, state.score, state.ended];
  };
  assert.deepStrictEqual([pressed(1, 17, 40), pressed(2, 30, 60)], GOLDEN);
});

test('whole rides into street 4 and beyond give the results written here: a reader, and a rider too fast for the potholes', () => {
  const ride = (seed, choose) => {
    const { state, events } = play(seed, choose);
    return [state.street, state.tick, state.score, state.ended, events.map(([event]) => event).join(' ')];
  };
  assert.deepStrictEqual([ride(1, scripted), ride(3, steady(440))], RIDES);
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
  assert.deepStrictEqual(band(200, 120), [550, 740]);
});

test('a safe speed exists at every depth of every street and every height of a wave, until the tide alone closes it', () => {
  for (let street = 1; street <= 16; street++) assert.ok(band(reach(street)[1], 0)[1] - band(reach(street)[1], 0)[0] > ROOM);
  for (let depth = 0; depth <= 600; depth++) {
    const still = band(depth, 0), wide = still[1] - still[0];
    for (let swell = 0; swell <= CREST; swell++) {
      const [low, high] = band(depth, swell);
      assert.ok(high == still[1] && low >= still[0] && high - low >= Math.min(ROOM, wide), `depth ${depth}, swell ${swell}: ${low} to ${high}`);
    }
  }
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

test('a player who only holds the gas lasts eight seconds on the deepest road the rules can make, so on every road', () => {
  const state = create(1);
  for (const seed of SEEDS) create(seed).cells.forEach((depth, i) => assert.ok(depth <= Math.max(reach(Math.floor(i / CELLS) + 1)[1], 70)));
  state.cells = state.cells.map((_, i) => reach(Math.floor(i / CELLS) + 1)[1]);
  while (!state.ended) step(state, true);
  assert.ok(state.tick >= 8 * TICKS, `${state.tick} ticks`);
});

test('from street 4 the first truck stands now in the third place and now in the last, and never with more than a truck after it', () => {
  const places = { 2: 0, 3: 0 };
  for (const seed of SEEDS) {
    const { things } = create(seed);
    for (let street = 4; street <= 16; street++) {
      const kinds = things.filter(t => Math.floor(t.at / STREET) == street - 1).map(t => t.kind), first = kinds.indexOf('truck');
      assert.ok(kinds.slice(first).every(kind => kind == 'truck') && ['hole', 'walker'].every(kind => kinds.includes(kind)), `seed ${seed}, street ${street}: ${kinds}`);
      places[first] += 1;
    }
  }
  assert.ok(places[2] > 800 && places[3] > 800, JSON.stringify(places));
});

test('no pothole and no walker lies inside the wave of a truck, however fast the rider goes', () => {
  const far = (WARN + WAVE) * TOP;
  for (let seed = 1; seed <= 3000; seed++) {
    const { things } = create(seed);
    things.forEach(({ kind, at }, i) => {
      if (kind == 'truck') return;
      for (const before of things.slice(Math.max(i - 3, 0), i)) assert.ok(before.kind != 'truck' || at - before.at >= far, `seed ${seed}: ${at - before.at}`);
    });
  }
  for (const [kind, event] of [['hole', 'hole'], ['walker', 'splash']]) {
    const state = flat(50, TOP, [{ kind: 'truck', at: 1 }, { kind, at: 1 + far }]);
    while (state.event != event) step(state, true);
    assert.strictEqual(state.swell, 0);
  }
});

test('a pothole that fills the water meter drowns the engine, even when the stall meter fills in the same tick', () => {
  const state = flat(300, GENTLE + 5, [{ kind: 'hole', at: 1 }]);
  Object.assign(state, { wave: WAVE / 2 + 1, stall: FULL - 1, soak: FULL - SPLASH + 50 });
  step(state, true);
  assert.deepStrictEqual([state.ended, state.stall, state.soak, state.event], ['drowned', FULL, FULL, 'hole']);
});

test('a scripted rider who sees 15 ticks late reaches street 5 on every seed, in a round of 60 to 90 seconds', t => {
  const runs = Array.from({ length: 400 }, (_, i) => play(i + 1, scripted));
  const sorted = pick => runs.map(pick).sort((a, b) => a - b);
  const line = list => `${list[0]} / ${list[list.length >> 1]} / ${list.at(-1)}`;
  const ticks = sorted(r => r.state.tick);
  t.diagnostic(`lowest / middle / highest of ${runs.length}: seconds ${line(ticks.map(tick => (tick / TICKS).toFixed(2)))}; street ${line(sorted(r => r.state.street))}; score ${line(sorted(r => r.state.score))}; presses ${line(sorted(r => r.changes.length))}`);
  assert.ok(sorted(r => r.state.street)[0] >= 5);
  for (const [i, { state: { tick } }] of runs.entries()) assert.ok(tick >= 60 * TICKS && tick <= 90 * TICKS, `seed ${i + 1}: ${tick} ticks`);
});

test('no constant speed, in steps of 20, scores more than four fifths of a scripted rider who reads the water', t => {
  const middle = choose => SEEDS.slice(0, 40).map(seed => play(seed, choose).state.score).sort((a, b) => a - b)[20];
  const reader = middle(scripted), sweep = Array.from({ length: 31 }, (_, i) => 200 + 20 * i).map(speed => [middle(steady(speed)), speed]).sort((a, b) => b[0] - a[0]);
  t.diagnostic(`reader ${reader}; best constant speeds ${sweep.slice(0, 3).map(([score, speed]) => `${speed}: ${score}`).join(', ')}`);
  assert.ok(sweep[0][0] <= reader * .8, `${sweep[0]} against ${reader}`);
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
