import assert from 'node:assert';
import test from 'node:test';
import { AWAY, COLS, FLOOD, NIGHT, POTS, STORM, TICKS, WARN, create, flow, open, step } from '../client/games/hung_mua_dot/rules.js';
import { TEXT } from '../client/games/hung_mua_dot/text.js';
import { sameWords } from './words.js';

const SEEDS = Array.from({ length: 200 }, (_, i) => i + 1);
const ORDINARY = [18, 24];
const QUICK = [9, 14];

const look = state => ({ tick: state.tick, roof: state.roof.slice(), floor: state.floor.map(({ kind, water, away }) => ({ kind, water, away })), cat: { at: state.cat.at } });
const columns = [...Array(COLS).keys()];

const careful = ([lag, drag]) => () => {
  let move = null;
  return (seen, state) => {
    if (move) {
      move.left -= 1;
      if (move.left > 0) return move.left > drag / 2 ? move.from : move.to;
      if (move.left > -lag) return -1;
      move = null;
    }
    const room = i => {
      const thing = seen.floor[i];
      return thing.kind == 'mat' ? -2 : thing.away ? -1 : POTS[thing.kind].cap - thing.water;
    };
    const soon = flow(seen.tick) * (lag + drag);
    const [hole] = columns.filter(i => !seen.roof[i] && room(i) < soon).sort((a, b) => room(a) - room(b));
    if (hole === undefined) return -1;
    const [tile] = columns.filter(i => seen.roof[i] && seen.cat.at != i && room(i) > soon).sort((a, b) => room(b) - room(a));
    if (tile === undefined) return -1;
    move = { from: tile, to: hole, left: drag };
    return state.hand < 0 ? tile : -1;
  };
};

const PLAYERS = {
  'never moves': () => () => -1,
  'holds one tile for ever': () => () => 2,
  'drags without looking': () => (seen, state) => (state.tick % 40 < 20 ? (state.tick * 7 - state.tick * 7 % 20) / 20 % COLS : -1),
  ordinary: careful(ORDINARY),
  quick: careful(QUICK),
};

function play(seed, name, each = () => {}) {
  const state = create(seed), choose = PLAYERS[name](), late = [], changes = [];
  let hand = -1;
  while (!state.ended && state.tick <= NIGHT) {
    late.push(look(state));
    if (late.length > (name == 'quick' ? QUICK : ORDINARY)[0] + 1) late.shift();
    const now = choose(late[0], state);
    if (now != hand) changes.push([state.tick, now]);
    hand = now;
    step(state, hand);
    each(state);
  }
  return { state, changes };
}

const kept = {};
const rounds = name => (kept[name] ??= SEEDS.map(seed => play(seed, name)));

function replay(seed, changes) {
  const state = create(seed), at = new Map(changes);
  let hand = -1;
  while (!state.ended) {
    hand = at.get(state.tick) ?? hand;
    step(state, hand);
  }
  return state;
}

const room = (kinds = ['bowl', 'pot', 'mat', 'bucket', 'basin'], hole = 0) => {
  const state = create(1);
  state.roof = columns.map(i => i != hole);
  state.floor = kinds.map(kind => ({ kind, water: 0, away: 0 }));
  return state;
};
const go = (state, hand, ticks) => Array.from({ length: ticks }, () => step(state, hand).event).filter(Boolean);

test('a full round replays from its seed and the recorded finger to the same end state', () => {
  const played = rounds('ordinary'), full = played[6];
  assert.ok(full.state.tick >= 60 * TICKS && full.changes.length > 20);
  for (const seed of SEEDS.slice(0, 40)) {
    const first = played[seed - 1];
    assert.deepStrictEqual(play(seed, 'ordinary').state, first.state);
    assert.deepStrictEqual(replay(seed, first.changes), first.state);
  }
  assert.notDeepStrictEqual(SEEDS.slice(0, 9).map(seed => create(seed).floor), Array(9).fill(create(1).floor));
});

test('every round ends by dawn, flooded or dry, whoever plays', () => {
  for (const name in PLAYERS) for (const [i, { state }] of rounds(name).entries()) {
    assert.ok(state.ended == 'flood' ? state.wet == FLOOD : state.ended == 'dawn' && state.tick == NIGHT, `${name}, seed ${SEEDS[i]}`);
  }
});

test('a careless player floods; one who sees 0.3 s late and drags for 0.4 s lasts a minute; one twice as quick often sees the dawn', (t) => {
  const runs = Object.fromEntries(Object.keys(PLAYERS).map(name => [name, rounds(name).map(round => round.state)]));
  for (const [name, states] of Object.entries(runs)) {
    const sorted = pick => states.map(pick).sort((a, b) => a - b), line = list => `${list[0]} / ${list[100]} / ${list[199]}`;
    t.diagnostic(`${name}, lowest / middle / highest: seconds ${line(sorted(s => Math.round(s.tick / TICKS)))}; score ${line(sorted(s => s.score))}; dawn ${states.filter(s => s.ended == 'dawn').length} of 200`);
  }
  for (const name of ['never moves', 'holds one tile for ever', 'drags without looking']) assert.ok(runs[name].every(s => s.ended == 'flood'), name);
  assert.ok(runs.ordinary.every(s => s.tick >= 60 * TICKS));
  const dawns = name => runs[name].filter(s => s.ended == 'dawn').length;
  assert.ok(dawns('ordinary') < dawns('quick') && dawns('quick') >= 40 && dawns('quick') < 200);
});

test('the state holds whole numbers that are never below -1', () => {
  const whole = value => {
    if (typeof value == 'number') return Number.isSafeInteger(value) && value >= -1;
    if (typeof value != 'object') return ['string', 'boolean'].includes(typeof value);
    for (const key in value) if (!whole(value[key])) return false;
    return value !== null;
  };
  for (const name in PLAYERS) for (const seed of [0, 1, 4294967295, -1]) play(seed, name, state => { if (!whole(state)) assert.fail(`${name}, seed ${seed}: ${JSON.stringify(state)}`); });
});

test('a tile let go over a hole covers it and opens the place it came from', () => {
  const state = room();
  go(state, 3, 1);
  assert.deepStrictEqual(columns.filter(i => open(state, i)), [0, 3]);
  go(state, 0, 1);
  assert.deepStrictEqual(go(state, -1, 1), ['lay']);
  assert.deepStrictEqual(columns.filter(i => open(state, i)), [3]);
  go(state, 2, 1);
  go(state, 1, 1);
  go(state, -1, 1);
  assert.deepStrictEqual(columns.filter(i => open(state, i)), [3]);
  go(state, 3, 1);
  assert.strictEqual(state.held, -1);
});

test('a full vessel goes to the jar, scores, and leaves bare floor until it is back', () => {
  const state = room(), ticks = POTS.bowl.cap / flow(0);
  assert.deepStrictEqual(go(state, -1, ticks - 1), []);
  assert.deepStrictEqual([go(state, -1, 1), state.score, state.wet, state.floor[0]], [['full'], POTS.bowl.worth, 0, { kind: 'bowl', water: 0, away: AWAY }]);
  go(state, -1, 10);
  assert.strictEqual(state.wet, 10 * flow(0));
  go(state, -1, AWAY - 10);
  const wet = state.wet;
  go(state, -1, 10);
  assert.ok(state.floor[0].water > 0 && state.wet < wet);
});

test('a bigger vessel is worth more for its water', () => {
  const pots = Object.values(POTS).sort((a, b) => a.cap - b.cap);
  for (let i = 1; i < pots.length; i++) assert.ok(pots[i].worth / pots[i].cap > pots[i - 1].worth / pots[i - 1].cap);
});

test('the sleeper\'s mat soaks the house twice as fast as bare floor', () => {
  const state = room(undefined, 2);
  go(state, -1, 5);
  assert.strictEqual(state.wet, 10 * flow(0));
});

test('the storm brings a new thing at the named times, and a gust and a roll are warned of', () => {
  for (const seed of SEEDS) {
    const state = create(seed);
    const seen = {};
    let warned = 0, turned = 0;
    while (state.tick < NIGHT - 1) {
      const mat = state.floor.findIndex(thing => thing.kind == 'mat');
      state.wet = 0;
      step(state, -1);
      if (state.gust.left) warned += 1;
      if (state.roll.left) turned += 1;
      if (state.event) seen[state.event] ??= state.tick;
      if (state.event == 'gust') {
        assert.strictEqual(warned, WARN);
        warned = 0;
      }
      if (state.event == 'roll') {
        assert.strictEqual(turned, WARN);
        assert.strictEqual(Math.abs(state.floor.findIndex(thing => thing.kind == 'mat') - mat), 1);
        turned = 0;
      }
      let holes = 0, due = 1;
      for (const tile of state.roof) if (!tile) holes += 1;
      for (const at of STORM.gusts) if (state.tick >= at) due += 1;
      if (holes != due) assert.fail(`seed ${seed}, tick ${state.tick}: ${holes} holes, not ${due}`);
      if (state.cat.at >= 0 && !(state.tick >= STORM.cat && state.roof[state.cat.at])) assert.fail(`seed ${seed}, tick ${state.tick}: the cat`);
    }
    assert.strictEqual(seen.gust, STORM.gusts[0]);
    assert.ok(seen.roll >= STORM.roll && seen.roll < NIGHT);
    assert.ok(flow(STORM.pour) > flow(STORM.pour - 1) + 1);
  }
});

test('a tile under the cat does not move', () => {
  const state = room();
  state.cat = { at: 3, left: 99, off: 0 };
  assert.deepStrictEqual([go(state, 3, 1), state.held], [['cat'], -1]);
});

test('a dry house at dawn adds to the score, and a finished round stands still', () => {
  const state = room();
  state.tick = NIGHT - 1;
  step(state, -1);
  assert.deepStrictEqual([state.ended, state.score], ['dawn', 20]);
  const after = structuredClone(state);
  step(state, 3);
  assert.deepStrictEqual(state, { ...after, event: '' });
});

test('Vietnamese and English say the same things', () => sameWords(TEXT, 'hung_mua_dot'));
