import assert from 'node:assert';
import test from 'node:test';
import { AWAY, COLS, FLOOD, NIGHT, POTS, STORM, TICKS, WARN, create, flow, open, step } from '../client/games/hung_mua_dot/rules.js';
import { TEXT } from '../client/games/hung_mua_dot/text.js';
import { sameWords } from './words.js';

const SEEDS = Array.from({ length: 60 }, (_, i) => i + 1);
const PACE = { ordinary: [18, 24], quick: [9, 14] };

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
  ordinary: careful(PACE.ordinary),
  quick: careful(PACE.quick),
};

function play(seed, name, each = () => {}) {
  const state = create(seed), choose = PLAYERS[name](), late = [], changes = [];
  let hand = -1;
  while (!state.ended && state.tick <= NIGHT) {
    if (PACE[name]) late.push(look(state));
    if (late.length > PACE[name]?.[0] + 1) late.shift();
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
const go = (state, hand, ticks) => Array.from({ length: ticks }, () => step(state, hand).events).flat();

test('a full round replays from its seed and the recorded finger to the same end state', () => {
  const played = rounds('ordinary'), full = played[6];
  const { tick, score, wet, ended } = full.state;
  assert.deepStrictEqual({ tick, score, wet, ended }, { tick: 4448, score: 65, wet: 12500, ended: 'flood' });
  assert.ok(full.changes.length > 20);
  for (const seed of SEEDS.slice(0, 10)) {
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

test('a careless player floods; one who sees 0.3 s late and drags for 0.4 s lasts a minute; about one such round in three sees the dawn, and more for one twice as quick', (t) => {
  const runs = Object.fromEntries(Object.keys(PLAYERS).map(name => [name, rounds(name).map(round => round.state)]));
  for (const [name, states] of Object.entries(runs)) {
    const sorted = pick => states.map(pick).sort((a, b) => a - b), line = list => `${list[0]} / ${list[30]} / ${list[59]}`;
    t.diagnostic(`${name}, lowest / middle / highest: seconds ${line(sorted(s => Math.round(s.tick / TICKS)))}; score ${line(sorted(s => s.score))}; dawn ${states.filter(s => s.ended == 'dawn').length} of 60`);
  }
  for (const name of ['never moves', 'holds one tile for ever', 'drags without looking']) assert.ok(runs[name].every(s => s.ended == 'flood'), name);
  assert.ok(runs.ordinary.every(s => s.tick >= 60 * TICKS));
  const dawns = name => runs[name].filter(s => s.ended == 'dawn').length;
  assert.ok(dawns('ordinary') >= 12 && dawns('ordinary') <= 28 && dawns('ordinary') < dawns('quick') && dawns('quick') < 60);
});

test('the state holds whole numbers that are never below -1', () => {
  const whole = value => {
    if (typeof value == 'number') return Number.isSafeInteger(value) && value >= -1;
    if (typeof value != 'object') return ['string', 'boolean'].includes(typeof value);
    for (const key in value) if (!whole(value[key])) return false;
    return value !== null;
  };
  for (const name in PLAYERS) for (const seed of [0, -1]) play(seed, name, state => { if (!whole(state)) assert.fail(`${name}, seed ${seed}: ${JSON.stringify(state)}`); });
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

test('the numbers of the design', () => {
  assert.deepStrictEqual(STORM, { gusts: [900, 3900], cat: 1800, roll: 2700, pour: 4320 });
  assert.deepStrictEqual(Object.values(POTS).map(pot => pot.worth), [1, 2, 4, 7]);
  assert.deepStrictEqual([AWAY, NIGHT, TICKS], [150, 4800, 60]);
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
  for (const seed of SEEDS.slice(0, 20)) {
    const state = create(seed);
    const seen = {};
    let warned = 0, turned = 0, marked = -1;
    while (state.tick < NIGHT - 1) {
      const mat = state.floor.findIndex(thing => thing.kind == 'mat');
      state.wet = 0;
      step(state, -1);
      if (state.gust.left) warned += 1;
      if (state.roll.left) turned += 1;
      for (const event of state.events) seen[event] ??= state.tick;
      if (state.cat.at >= 0) seen.cat ??= state.tick;
      if (state.events.includes('gust')) {
        assert.deepStrictEqual([warned, state.roof[marked]], [WARN, false]);
        warned = 0;
      }
      marked = state.gust.at;
      if (state.events.includes('roll')) {
        assert.strictEqual(turned, WARN);
        assert.strictEqual(Math.abs(state.floor.findIndex(thing => thing.kind == 'mat') - mat), 1);
        turned = 0;
      }
      let holes = 0, due = 1;
      for (const tile of state.roof) if (!tile) holes += 1;
      for (const at of [900, 3900]) if (state.tick >= at) due += 1;
      if (holes != due) assert.fail(`seed ${seed}, tick ${state.tick}: ${holes} holes, not ${due}`);
      if (state.cat.at >= 0 && !(state.roof[state.cat.at])) assert.fail(`seed ${seed}, tick ${state.tick}: the cat`);
    }
    assert.deepStrictEqual([seen.gust, seen.cat, seen.roll], [900, 1800, 2760]);
    assert.ok(flow(4320) > flow(4319) + 1);
  }
});

test('the gust takes the tile it warned of, wherever the player has put it', () => {
  const warned = () => Object.assign(room(), { gust: { at: 3, left: 30 } });
  const moved = warned();
  go(moved, 3, 1);
  go(moved, 0, 1);
  go(moved, -1, 1);
  assert.strictEqual(moved.gust.at, 0);
  assert.deepStrictEqual(go(moved, -1, 27), ['gust']);
  assert.deepStrictEqual(columns.filter(i => !moved.roof[i]), [0, 3]);
  const held = warned();
  assert.deepStrictEqual(go(held, 3, 30), ['gust']);
  assert.deepStrictEqual([held.held, columns.filter(i => !held.roof[i])], [-1, [0, 3]]);
});

test('two things on one tick are both told', () => {
  const state = room();
  state.floor[0].water = POTS.bowl.cap - 1;
  state.floor[3].water = POTS.bucket.cap - 2 * flow(0);
  go(state, 3, 1);
  state.hand = 0;
  state.gust = { at: 4, left: 1 };
  state.roll = { to: 1, left: 1, off: 0 };
  assert.deepStrictEqual(go(state, -1, 1), ['lay', 'full', 'gust', 'roll']);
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
  assert.deepStrictEqual(state, { ...after, events: [] });
});

test('Vietnamese and English say the same things', () => sameWords(TEXT, 'hung_mua_dot'));
