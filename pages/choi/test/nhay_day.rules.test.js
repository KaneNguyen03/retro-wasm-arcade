import assert from 'node:assert';
import test from 'node:test';
import { FAST, INVITE, LIFT, LOW, RECESS, SLOW, TURN, VERSE, aloft, aside, create, friends, gap, late, level, natural, now, step } from '../client/games/nhay_day/rules.js';
import { TEXT } from '../client/games/nhay_day/text.js';
import { sameWords } from './words.js';

const steady = state => {
  const { from, to } = gap(state);
  const ahead = state.angle / TURN - state.beat / state.period + (from + to) / 200;
  return ahead - Math.round(ahead) + (state.speed - natural(state)) / 6000 < 0;
};
const run = (seed, round, hand, watch = () => {}) => {
  const state = create(seed, round);
  while (!state.ended) {
    step(state, hand(state));
    watch(state);
  }
  return state;
};
const delayed = ticks => {
  const wanted = [];
  return state => {
    wanted.push(steady(state));
    return wanted.length > ticks && wanted.at(-1 - ticks);
  };
};
const middle = all => [...all].sort((a, b) => a - b)[all.length >> 1];
const TIMING = [0, 4, -4, 2, 4];
const until = (state, event, hand = steady) => {
  for (let i = 0; i < RECESS; i++) if (step(state, hand(state)).events.includes(event)) return state;
  return assert.fail(`no ${event}`);
};

test('the words are the same in both languages', () => sameWords(TEXT, 'nhay_day'));

test('the same seed and the same hand give the same round, tick by tick, on whole numbers', () => {
  const states = [1, 2].map(() => {
    const all = [];
    const end = run(7, 3, state => state.tick % 50 < 22, state => all.push(JSON.stringify(state)));
    for (const key of ['angle', 'speed', 'beat', 'period', 'score']) assert.ok(Number.isSafeInteger(end[key]), key);
    return all;
  });
  assert.deepStrictEqual(states[0], states[1]);
  assert.notStrictEqual(JSON.stringify(run(8, 3, steady)), JSON.stringify(run(7, 3, steady)));
});

const PINNED = ['score', 'longest', 'trips', 'neats', 'angle', 'speed', 'beats', 'period', 'rng', 'timing'];
const pinned = state => PINNED.map(key => state[key]);

test('two whole rounds end as they were measured, so that a changed rule or number shows', () => {
  assert.deepStrictEqual(pinned(run(7, 3, state => state.tick % 50 < 22)), [103, 13, 14, 17, 24740, 400, 51, 48, 1708891787, [0, -3, -4, 4, -3]]);
  assert.deepStrictEqual(pinned(run(7, 5, steady)), [750, 83, 0, 83, 16500, 660, 83, 54, 1459124673, [0, -4, 1, 4, 4]]);
  assert.deepStrictEqual(pinned(run(7, 5, state => state.tick % 53 < 20)), [152, 14, 12, 21, 450, 0, 55, 46, 2722796013, [0, -4, 1, 4, 4]]);
});

test('each round seeds who hops early and who late, from one end of the spread to the other', () => {
  const rounds = new Set();
  for (let seed = 1; seed <= 60; seed++) {
    const { timing, line } = create(seed, 1 + seed % 9), kids = timing.slice(0, 4);
    assert.ok(timing.length == 5 && timing.every(Number.isInteger));
    assert.deepStrictEqual([Math.min(...kids), Math.max(...kids), Math.abs(timing[4]) <= 4], [-4, 4, true]);
    const state = create(seed, 1 + seed % 9), most = now(state).late;
    assert.ok(line.every(friend => Math.abs(late(state, friend)) <= most));
    rounds.add(String(timing));
  }
  assert.ok(rounds.size >= 40, `${rounds.size} different rounds of 60`);
  assert.notDeepStrictEqual(create(7, 1).timing, create(7, 2).timing);
});

test('a round lasts 75 seconds whatever the hand does, and then nothing moves', () => {
  for (const hand of [() => false, () => true, steady]) {
    const state = run(1, 1, hand);
    assert.deepStrictEqual([state.tick, state.ended], [RECESS, 'drum']);
    const { angle, score } = state;
    step(state, true);
    assert.deepStrictEqual([state.tick, state.angle, state.score, state.events], [RECESS, angle, score, []]);
  }
});

test('holding turns the rope faster, letting go slower, within its limits', () => {
  const state = create(1);
  for (let i = 0; i < LIFT; i++) step(state, true);
  assert.deepStrictEqual([state.rest, state.angle, state.speed], [0, 0, natural(state)]);
  for (let i = 0; i < 15; i++) step(state, true);
  assert.strictEqual(state.speed, FAST);
  for (let i = 0; i < 15; i++) step(state, false);
  assert.strictEqual(state.speed, SLOW);
});

test('no beat can be skipped by turning slowly, and every beat can be caught up with', () => {
  for (let at = 1; at < 30; at++) {
    const { period, sway } = level(at);
    assert.ok(2 * (period - sway) > TURN / SLOW, `level ${at}: a slow rope skips a hop`);
    assert.ok(period - sway > TURN / FAST && period + sway < TURN / SLOW, `level ${at}: the rope cannot keep this beat`);
  }
});

test('a pass under everyone pays one point a friend, and twice that in the middle of the gap', () => {
  const at = (beat, angle = LOW - SLOW) => {
    const state = create(1);
    for (const friend of state.line) friend.in = friend.id < 2;
    Object.assign(state, { timing: TIMING, rest: 0, angle, speed: SLOW, beat, period: 70 });
    return step(state, false);
  };
  const neat = at(36);
  assert.deepStrictEqual([neat.score, neat.events], [4, ['neat']]);
  const edge = at(50);
  assert.deepStrictEqual([edge.score, edge.chain, edge.events], [2, 1, ['clean']]);
  assert.strictEqual(at(36, 0).score, 0);
});

test('a friend on the ground trips the rope, steps out, and the last one always stays', () => {
  const at = beat => {
    const state = create(1);
    for (const friend of state.line) friend.in = friend.id < 2;
    Object.assign(state, { timing: TIMING, rest: 0, angle: LOW - SLOW, speed: SLOW, beat, period: 70, chain: 3, longest: 3 });
    return step(state, false);
  };
  const early = at(15);
  assert.ok(aloft(early, { id: 0, kind: 'kid' }) && !aloft(early, { id: 1, kind: 'kid' }));
  assert.deepStrictEqual([early.events, early.chain, early.longest, early.score, early.trips], [['trip', 'early'], 0, 3, 0, 1]);
  assert.deepStrictEqual([friends(early).map(f => f.id), early.line.at(-1).id], [[0], 1]);
  const tardy = at(66);
  assert.deepStrictEqual([tardy.events, friends(tardy).length], [['trip', 'late'], 1]);
});

test('after a trip the rope starts again on the beat, and a steady hand passes the first turn', () => {
  for (const round of [1, 4, 9]) {
    const state = until(create(3, round), 'trip', () => true);
    while (state.rest) step(state, false);
    assert.deepStrictEqual([state.beat, state.angle, state.speed], [0, 0, natural(state)]);
    const before = state.score;
    while (state.score == before) assert.ok(!step(state, steady(state)).events.includes('trip'), `round ${round}`);
  }
});

test('four clean turns in a row bring a friend in, up to the places of the level', () => {
  const state = until(create(5), 'joined');
  assert.deepStrictEqual([state.chain, friends(state).length], [INVITE, 2]);
  while (state.verse == 1) step(state, steady(state));
  assert.ok(friends(state).length <= level(1).places);
});

test('the puppy comes in the fifth verse of the first round, hops twice a beat and can be kept', () => {
  const state = create(2);
  until(state, 'dogWaits');
  assert.deepStrictEqual([state.tick, now(state).dog], [4 * VERSE, true]);
  until(state, 'dogIn');
  const dog = state.line.find(friend => friend.kind == 'dog');
  let hops = 0, up = aloft({ ...state, beat: state.period - 1 }, dog);
  for (let beat = 0; beat < state.period; beat++) {
    const high = aloft({ ...state, beat }, dog);
    if (high && !up) hops += 1;
    up = high;
  }
  assert.strictEqual(hops, 2);
});

test('each level is harder than the one before, down to a gap of at least a fifth of a second', () => {
  let before = Infinity;
  for (let at = 1; at < 30; at++) {
    const state = { ...create(1, at), timing: TIMING }, { places, dog, sway } = level(at);
    state.line.push({ id: 4, kind: 'dog', in: dog });
    for (const friend of state.line) if (friend.kind == 'kid') friend.in = friend.id < places;
    const { from, to } = gap(state), ticks = (to - from) * (state.period - sway) / 100;
    assert.ok(ticks >= 12, `level ${at}: ${ticks.toFixed(1)} ticks`);
    assert.ok(ticks <= before, `level ${at} is easier than the one before`);
    before = ticks;
  }
});

test('from the fifth round on the puppy waits from the first tick, and no seed closes the gap', () => {
  const state = step(create(4, 5), false);
  assert.deepStrictEqual([state.events, state.line[0].kind, state.line.length], [['dogWaits'], 'dog', 5]);
  while (!state.ended) assert.ok(!step(state, steady(state)).events.includes('dogWaits'));
  assert.ok(!step(create(4, 4), false).line.some(friend => friend.kind == 'dog'));
  for (let seed = 1; seed <= 300; seed++) {
    const late = step(create(seed, 30), false);
    for (const friend of late.line) friend.in = true;
    const { from, to } = gap(late);
    assert.ok((to - from) * 46 / 100 >= 12, `seed ${seed}: ${to - from} of a hundred`);
  }
});

test('a hand that is a tenth of a second late can keep the rope going in every round', () => {
  for (let round = 1; round <= 9; round++) {
    for (let seed = 1; seed <= 20; seed++) {
      const state = run(seed, round, delayed(6));
      assert.ok(state.longest >= 20 && friends(state).length >= 3, `round ${round}, seed ${seed}: ${state.longest} in a row, ${state.trips} trips, ${friends(state).length} friends`);
    }
  }
});

const SEEDS = Array.from({ length: 15 }, (_, i) => i + 1);
const earned = (round, hand) => middle(SEEDS.map(seed => run(seed, round, hand()).score));

test('tapping blindly, at any even pace from two to fifteen taps a second, earns under three fifths of a watching hand', () => {
  for (const round of [1, 5, 9]) {
    const watched = earned(round, () => delayed(6));
    for (const pace of [4, 5, 6, 8, 12, 20, 30]) {
      const blind = earned(round, () => state => state.tick % pace < pace / 2);
      assert.ok(blind * 5 < watched * 3, `round ${round}, a tap every ${pace} ticks: ${blind} against ${watched}`);
    }
  }
});

test('never touching scores a little in the first round and mostly nothing in the ninth; never letting go earns under a fifth', () => {
  for (const seed of SEEDS) assert.ok(run(seed, 1, () => false).score > 0, `seed ${seed}`);
  assert.strictEqual(earned(9, () => () => false), 0);
  for (const round of [1, 5, 9]) for (const hold of [false, true]) {
    const blind = earned(round, () => () => hold), watched = earned(round, () => delayed(6));
    assert.ok(blind * 5 < watched, `round ${round}, ${hold}: ${blind} against ${watched}`);
  }
});

test('the rope is told to be early or late by the side of the gap it came on', () => {
  const state = create(1);
  Object.assign(state, { period: 70, timing: TIMING });
  assert.ok(aside({ ...state, beat: 10 }) < 0 && aside({ ...state, beat: 60 }) > 0);
  assert.strictEqual(aside({ ...state, beat: 35 }), 0);
});
