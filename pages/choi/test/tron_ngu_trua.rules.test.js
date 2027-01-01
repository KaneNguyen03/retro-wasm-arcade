import assert from 'node:assert';
import test from 'node:test';
import { FULL, PATIENCE, STEP, TICKS, TILE, WARN, create, level, step } from '../client/games/tron_ngu_trua/rules.js';
import { TEXT } from '../client/games/tron_ngu_trua/text.js';
import { sameWords } from './words.js';

const SEEDS = Array.from({ length: 200 }, (_, i) => i + 1);
const LAG = 15;
const PER = TILE / STEP;
const CAP = 200000;

const look = state => ({ noon: state.noon, stir: state.stir, tiles: state.tiles, covers: state.covers.map(c => ({ ...c })) });

function scripted(seen, pos) {
  if (!seen) return false;
  const kind = i => seen.tiles[i] ?? 'plain';
  const at = (pos - pos % TILE) / TILE;
  const into = (pos % TILE) / STEP;
  const fanOn = level(seen.noon).fan[0];
  const heard = c => {
    if (c.kind == 'cicadas') return c.left > 0 ? (c.warn || WARN + 1) - LAG : 0;
    if (c.left > 0) return c.left - LAG;
    return c.kind == 'fan' && c.off <= LAG ? fanOn - LAG + c.off : 0;
  };
  const cover = Math.max(0, ...seen.covers.map(heard));
  let last = at;
  while (kind(last + 1) != 'plain') last++;
  const need = kind(at) == 'plain' && last == at ? 1 : (last - at + 1) * PER - into + 1;
  const cat = seen.tiles.slice(at, last + 2).includes('cat');
  return cover >= need
    || (kind(at) == 'bird' && cover > 0)
    || (kind(at) == 'plain' && cover > LAG + 4 && into < 5)
    || (kind(at) == 'plain' && kind(at + 1) == 'plain' && !cat && cover == 0 && seen.stir < 350);
}

function play(seed, choose, each = () => {}) {
  const state = create(seed);
  const late = [];
  const changes = [];
  const gates = [];
  let held = false;
  while (!state.ended && state.tick < CAP) {
    late.push(look(state));
    if (late.length > LAG + 1) late.shift();
    const holding = choose(late[0].noon == state.noon ? late[0] : null, state.pos, state.tick);
    if (holding != held) changes.push(state.tick);
    held = holding;
    step(state, holding);
    if (state.event == 'gate') gates.push(state.tick);
    each(state);
  }
  return { state, changes, gates };
}

function replay(seed, changes) {
  const state = create(seed);
  const flips = new Set(changes);
  let held = false;
  while (!state.ended && state.tick < CAP) {
    if (flips.has(state.tick)) held = !held;
    step(state, held);
  }
  return state;
}

const PLAYERS = { 'never moves': () => false, 'always holds': () => true, 'flips every tick': (seen, pos, tick) => tick % 2 == 0, scripted };

test('the same seed and inputs give the same end state and score, and so does a replay of the recorded changes', () => {
  for (const seed of SEEDS.slice(0, 40)) {
    const first = play(seed, scripted);
    assert.deepStrictEqual(play(seed, scripted).state, first.state);
    assert.deepStrictEqual(replay(seed, first.changes), first.state);
    assert.notDeepStrictEqual(play(seed + 1000, scripted).state.tiles, first.state.tiles);
  }
});

test('every run ends, whoever plays', () => {
  for (const [name, choose] of Object.entries(PLAYERS)) {
    for (const seed of SEEDS) {
      const { state } = play(seed, choose);
      assert.ok(['caught', 'time'].includes(state.ended), `${name}, seed ${seed}: no end after ${state.tick} ticks`);
    }
  }
  assert.ok(level(40).time < level(40).tiles * PER);
});

test('always holding is caught in noon 1, and never moving loses noon 1 on time', () => {
  for (const seed of SEEDS) {
    const rush = play(seed, PLAYERS['always holds']).state;
    assert.deepStrictEqual([rush.ended, rush.noon, rush.stir], ['caught', 1, FULL], `seed ${seed}`);
    const still = play(seed, PLAYERS['never moves']).state;
    assert.deepStrictEqual([still.ended, still.noon, still.tick, still.score], ['time', 1, level(1).time, 0], `seed ${seed}`);
  }
});

test('a scripted player who sees the house 15 ticks late, and knows how long the fan and the motorbike last, passes noon 5 on each of 200 seeds', (t) => {
  const runs = SEEDS.map(seed => play(seed, scripted));
  for (const [i, { state }] of runs.entries()) assert.ok(state.noon > 5, `seed ${SEEDS[i]}: ${state.ended} in noon ${state.noon}`);
  const sorted = pick => runs.map(pick).sort((a, b) => a - b);
  const line = (name, list, unit = 1) => `${name} ${list[0] / unit} / ${list[list.length >> 1] / unit} / ${list.at(-1) / unit}`;
  const seconds = ticks => (ticks - ticks % 6) / 6;
  t.diagnostic(`lowest / middle / highest of 200 runs: ${line('last noon', sorted(r => r.state.noon))}; ${line('seconds', sorted(r => seconds(r.state.tick)), 10)}; ${line('score', sorted(r => r.state.score))}`);
  for (let noon = 1; noon <= 5; noon++) {
    t.diagnostic(`noon ${noon}, limit ${level(noon).time / TICKS} s: ${line('seconds', sorted(r => seconds(r.gates[noon - 1] - (r.gates[noon - 2] ?? 0))), 10)}`);
  }
});

test('the state holds whole numbers in the safe range and no fractions', () => {
  const whole = (value, path) => {
    if (typeof value == 'number') assert.ok(Number.isSafeInteger(value) && value >= 0, `${path} = ${value}`);
    else if (value && typeof value == 'object') for (const key in value) whole(value[key], `${path}.${key}`);
    else assert.ok(['string', 'boolean'].includes(typeof value), `${path} is ${typeof value}`);
  };
  for (const choose of Object.values(PLAYERS)) for (const seed of [1, 2, 3, 0, 4294967295]) play(seed, choose, state => whole(state, 'state'));
  assert.deepStrictEqual(create(-1).seed, 4294967295);
});

test('a noon has its new thing from the noon the design names, and specials never touch', () => {
  for (const seed of SEEDS) {
    const state = create(seed);
    for (let noon = 1; noon <= 8; noon++) {
      assert.strictEqual(state.tiles.length, level(noon).tiles);
      for (const [kind, from] of [['creak', 2], ['bird', 3], ['cat', 5]]) assert.strictEqual(state.tiles.includes(kind), noon >= from, `seed ${seed}, noon ${noon}, ${kind}`);
      assert.strictEqual(state.covers.some(c => c.kind == 'bike'), noon >= 4);
      assert.ok(state.covers.every(c => c.left == 0 && c.off >= 80));
      assert.deepStrictEqual([state.tiles[0], state.tiles.at(-1)], ['plain', 'plain']);
      assert.ok(!/creak,(creak|cat)|cat,creak|bird,(creak|cat)|(creak|cat),bird|bird,bird,bird/.test(state.tiles.join()), state.tiles.join());
      state.pos = state.tiles.length * TILE - STEP;
      step(state, true);
    }
  }
});

test('cover, a creaky tile, the mynah and the cat each cost what the design says', () => {
  const house = (tile, cover) => {
    const state = create(1);
    state.tiles = ['plain', 'creak', 'bird', 'bird', 'plain', 'cat', 'plain'];
    state.pos = tile * TILE;
    state.covers = [{ kind: 'fan', left: cover, off: cover ? 0 : 5000, warn: 0 }];
    return state;
  };
  const go = (state, holds) => [...holds].map(hold => step(state, hold == 'h').event).filter(Boolean);
  const creep = level(1).creep;

  assert.deepStrictEqual([go(house(0, 500), 'h'.repeat(200)), house(0, 500).stir], [[], 0]);
  const loud = house(0, 0);
  assert.deepStrictEqual([go(loud, 'hhh..'), loud.stir, loud.pos, loud.score], [[], 3 * creep - 2, 3 * STEP, 0]);
  assert.deepStrictEqual([go(loud, '.'.repeat(100)), loud.stir], [[], 0]);

  const across = house(0, 500);
  assert.deepStrictEqual([go(across, 'h'.repeat(70) + '.'), across.stir, across.score], [[], 0, 2]);
  const stopped = house(1, 500);
  assert.deepStrictEqual([go(stopped, 'h..h.'), stopped.stir], [['creak', 'creak'], 700 - 1]);

  const waiting = house(2, 500);
  assert.deepStrictEqual([go(waiting, '.'.repeat(PATIENCE - 1)), waiting.stir], [[], 0]);
  assert.deepStrictEqual([go(waiting, 'h.'), waiting.stir, waiting.bird], [['call'], 300, 0]);
  const passing = house(2, 500);
  assert.deepStrictEqual([go(passing, '.'.repeat(PATIENCE - 1) + 'h'.repeat(60) + '.'.repeat(PATIENCE)), passing.bird], [[], 0]);

  const bare = house(5, 0);
  const hidden = house(5, 500);
  assert.deepStrictEqual([go(bare, 'h'), bare.stir, go(hidden, 'h'), hidden.stir], [[], creep + 40, [], 0]);

  const fading = house(0, WARN + 2);
  const warned = Array.from({ length: WARN + 3 }, () => {
    const { left, warn } = step(fading, false).covers[0];
    return [left, warn];
  });
  assert.deepStrictEqual(warned.slice(0, 3), [[WARN + 1, 0], [WARN, WARN], [WARN - 1, WARN - 1]]);
  assert.deepStrictEqual(warned.slice(-3), [[1, 1], [0, 0], [0, 0]]);
  assert.ok(fading.covers[0].off > 0);
});

test('a gate gives a point for its tile and one for each whole second left, and a full meter on the same tick wins', () => {
  const atGate = (timeLeft, stir) => {
    const state = create(5);
    state.pos = state.tiles.length * TILE - STEP;
    state.timeLeft = timeLeft;
    state.stir = stir;
    step(state, true);
    return [state.noon, state.score, state.event, state.ended];
  };
  assert.deepStrictEqual(atGate(61, 0), [2, 2, 'gate', '']);
  assert.deepStrictEqual(atGate(1, 0), [2, 1, 'gate', '']);
  assert.deepStrictEqual(atGate(61, FULL - 1), [1, 1, '', 'caught']);

  const late = create(5);
  late.timeLeft = 1;
  step(late, false);
  assert.deepStrictEqual([late.ended, late.timeLeft, late.score], ['time', 0, 0]);

  const over = create(1);
  over.tiles[0] = 'creak';
  over.stir = FULL - 350;
  step(over, true);
  step(over, false);
  assert.deepStrictEqual([over.ended, over.event, over.stir], ['caught', 'creak', FULL]);
  const kept = structuredClone(over);
  assert.deepStrictEqual([step(over, true).event, step(over, false).event], ['', '']);
  assert.deepStrictEqual(over, { ...kept, event: '' });
});

test('with the clock held back, the scripted player crosses noons 1 to 8 on each of 200 seeds: no house is impossible', () => {
  for (const seed of SEEDS) {
    const { state } = play(seed, scripted, now => {
      if (now.noon <= 8) now.timeLeft = level(1).time;
    });
    assert.ok(state.noon > 8, `seed ${seed}: ${state.ended} in noon ${state.noon}`);
  }
});

test('the same seed gives the same tiles and the same first noise in noons 1 to 5, however long the player takes', () => {
  const houses = (seed, wait) => {
    const state = create(seed);
    return Array.from({ length: 5 }, () => {
      const house = JSON.stringify([state.tiles, state.covers]);
      for (let i = 0; i < wait; i++) step(state, false);
      state.stir = 0;
      state.pos = state.tiles.length * TILE - STEP;
      step(state, true);
      return house;
    });
  };
  for (const seed of SEEDS) {
    assert.deepStrictEqual(houses(seed, 400), houses(seed, 0), `seed ${seed}`);
    assert.strictEqual(new Set(houses(seed, 0)).size, 5);
  }
  assert.notDeepStrictEqual(houses(1, 0), houses(2, 0));
});

test('Vietnamese and English say the same things', () => sameWords(TEXT, 'tron_ngu_trua'));
