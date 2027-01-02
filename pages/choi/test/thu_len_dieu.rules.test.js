import assert from 'node:assert';
import test from 'node:test';
import { AHEAD, DUSK, FULL, LONG, STAY, STRANDS, WORN, create, step } from '../client/games/thu_len_dieu/rules.js';
import { TEXT } from '../client/games/thu_len_dieu/text.js';
import { PASSERS } from '../client/games/thu_len_dieu/view.js';
import { sameWords } from './words.js';

const SEEDS = Array.from({ length: 200 }, (_, i) => i + 1);
const LAG = 15;

const look = state => ({ pull: state.pull, speed: state.speed, passers: state.passers.map(({ kind, need, at }) => ({ kind, need, at })) });

const scripted = (tick, seen) => {
  if (!seen) return false;
  const next = seen.passers.find(p => p.at >= LAG - STAY);
  const want = !next ? 6800 : next.kind == 'buffalo' ? next.need + 1500 : next.need - 1500;
  return seen.pull + seen.speed * 18 < want;
};
const middling = (tick, seen) => !seen || seen.pull + seen.speed * 20 < 5000;
const PLAYERS = { 'never holds': () => false, 'always holds': () => true, 'flips every tick': tick => tick % 2 == 0, middling, scripted };

function play(seed, choose, each = () => {}) {
  const state = create(seed), late = [], changes = [];
  let held = false;
  while (!state.ended) {
    if (state.tick >= DUSK) assert.fail(`seed ${seed}: the run goes on after dusk`);
    if (choose.length > 1) late.push(look(state));
    const holding = choose(state.tick, late.length > LAG ? late.shift() : null);
    if (holding != held) changes.push(state.tick);
    held = holding;
    step(state, holding);
    each(state);
  }
  return { state, changes };
}

function replay(seed, changes) {
  const state = create(seed), flips = new Set(changes);
  let held = false;
  while (!state.ended) {
    if (flips.has(state.tick)) held = !held;
    step(state, held);
  }
  return state;
}

let runs = null;
const scriptedRuns = () => (runs ??= SEEDS.map((seed) => {
  const first = {}, known = new Set(), sights = [];
  let crowd = 0;
  const { state } = play(seed, scripted, (now) => {
    for (const p of now.passers) {
      first[p.kind] ??= now.tick;
      if (!known.has(p)) sights.push(p.at);
      known.add(p);
    }
    for (const kind of ['buffalo', 'swallows']) crowd = Math.max(crowd, now.passers.filter(p => p.kind == kind).length);
    if (now.events.includes('gust')) first.gust ??= now.tick;
    const ahead = now.passers.filter(p => p.at > 0);
    if (ahead.length > 1 && ahead[1].at - ahead[0].at <= 170) first.pair ??= now.tick;
  });
  return { seed, state, first, sights, crowd };
}));

const calmField = (pull = 5000) => Object.assign(create(1), { pull, next: 1e6, gust: 1e6 });
const go = (state, holds) => [...holds].flatMap(hold => step(state, hold == 'h').events);

test('a full round from seed 7 replays from its recorded presses to the same end', () => {
  const first = play(7, scripted);
  const { ended, tick, score, frays, rng } = first.state;
  assert.deepStrictEqual({ ended, tick, score, frays, rng }, { ended: 'dusk', tick: 4800, score: 1330, frays: 0, rng: 2455825190 });
  assert.deepStrictEqual(replay(7, first.changes), first.state);
  assert.notDeepStrictEqual(replay(8, first.changes), first.state);
});

test('every run ends by dusk, whoever plays', () => {
  for (const choose of Object.values(PLAYERS)) {
    const ends = choose == scripted ? scriptedRuns().map(run => run.state) : SEEDS.map(seed => play(seed, choose).state);
    for (const { seed, ended } of ends) assert.ok(['snap', 'fall', 'cut', 'dusk'].includes(ended), `seed ${seed}: ${ended}`);
  }
});

test('the state holds whole numbers only', () => {
  const broken = value => (typeof value == 'number' ? !Number.isSafeInteger(value) : !!value && typeof value == 'object' && Object.values(value).some(broken));
  for (const choose of Object.values(PLAYERS)) {
    for (const seed of [-1, 0, 4294967295]) play(seed, choose, (state) => { if (broken(state)) assert.fail(`seed ${seed}: ${JSON.stringify(state)}`); });
  }
});

test('Vietnamese and English say the same things', () => sameWords(TEXT, 'thu_len_dieu'));

test('always holding snaps the string, and never holding drops the kite, within six seconds', () => {
  for (const seed of SEEDS) {
    for (const [name, end] of [['always holds', 'snap'], ['never holds', 'fall']]) {
      const { state } = play(seed, PLAYERS[name]);
      assert.strictEqual(state.ended, end);
      assert.ok(state.tick < 360, `${name}: ${state.tick}`);
    }
  }
});

test('a tight string is forgiven when it is eased in time', () => {
  const state = calmField(FULL - 100);
  go(state, 'h'.repeat(WORN - 1));
  assert.deepStrictEqual([state.ended, state.worn], ['', WORN - 1]);
  go(state, '.'.repeat(300));
  assert.strictEqual(state.ended, 'fall');
  assert.ok(state.tick > WORN + 100);
  const eased = calmField(FULL - 100);
  go(eased, 'h'.repeat(WORN - 30) + '.'.repeat(60) + 'h'.repeat(20));
  assert.deepStrictEqual([eased.ended, eased.worn < WORN - 30], ['', true]);
});

test('letters climb faster on a tighter string, and each one in an unbroken row lifts the kite further', () => {
  const ticks = (pull) => {
    const state = calmField(pull);
    while (!state.events.includes('letter')) {
      state.pull = pull;
      state.speed = 0;
      step(state, false);
    }
    return [state.tick, state.score];
  };
  const [slow, first] = ticks(2500), [fast, same] = ticks(7500);
  assert.ok(fast < slow * .7, `${fast} against ${slow}`);
  assert.deepStrictEqual([first, same], [10, 10]);

  const state = calmField(), gains = [];
  for (let before = 0; gains.length < 8; before = state.score) {
    state.pull = 5000;
    state.worn = 0;
    step(state, false);
    if (state.events.includes('letter')) gains.push(state.score - before);
  }
  assert.deepStrictEqual(gains, [10, 12, 14, 16, 18, 20, 20, 20]);
});

test('a buffalo needs the string above it and swallows need it below, while they cross and at no other time', () => {
  const cross = (kind, pull) => {
    const state = calmField(pull);
    state.passers = [{ kind, need: 5000, at: 2, hit: false }];
    state.letters = [LONG / 2];
    state.row = 4;
    const events = [];
    for (let i = 0; i < STAY + 4; i++) {
      state.pull = pull;
      state.speed = 0;
      events.push(...step(state, i % 2 == 0).events);
    }
    return [events.filter(e => e != 'letter'), state.frays, state.row];
  };
  assert.deepStrictEqual(cross('buffalo', 5200), [['pass'], 0, 4]);
  assert.deepStrictEqual(cross('buffalo', 4800), [['touch'], 1, 0]);
  assert.deepStrictEqual(cross('swallows', 4800), [['pass'], 0, 4]);
  assert.deepStrictEqual(cross('swallows', 5200), [['touch'], 1, 0]);

  const early = calmField(2000);
  early.passers = [{ kind: 'buffalo', need: 7000, at: 20, hit: false }];
  go(early, '.h'.repeat(9));
  assert.strictEqual(early.frays, 0);
});

test('a touch shakes every letter off the string, and the third touch cuts it', () => {
  const state = calmField();
  state.letters = [9000, 3000];
  for (let touch = 1; touch <= STRANDS; touch++) {
    state.passers = [{ kind: 'buffalo', need: 7000, at: 1, hit: false }];
    step(state, touch % 2 == 0);
    assert.deepStrictEqual([state.events, state.frays, state.letters], [['touch'], touch, []]);
    assert.strictEqual(state.ended, touch == STRANDS ? 'cut' : '');
  }
  const kept = structuredClone(state);
  assert.deepStrictEqual(step(state, true), { ...kept, events: [] });
});

test('a gust pulls the string tighter and speeds the letters up, and then drops', () => {
  const still = calmField(3000), windy = calmField(3000);
  windy.gust = 1;
  const events = [go(still, '.h'.repeat(40)), go(windy, '.h'.repeat(40))];
  assert.deepStrictEqual(events.map(list => list.includes('gust')), [false, true]);
  assert.ok(windy.pull > still.pull + 1000);
  assert.ok(windy.letters[0] > still.letters[0]);
  go(windy, '.h'.repeat(40));
  assert.ok(windy.gust > 200);
});

test('a round brings buffalo, then swallows, then gusts, then pairs, each after the one before', () => {
  for (const { seed, first } of scriptedRuns()) {
    const { buffalo, swallows, gust, pair } = first;
    assert.ok(buffalo >= 480 && buffalo < swallows && swallows < gust && gust < pair && pair < 65 * 60, `seed ${seed}: ${JSON.stringify(first)}`);
  }
});

test('everything that crosses is seen at least two seconds before it arrives', () => {
  assert.ok(AHEAD >= 120);
  for (const { seed, sights } of scriptedRuns()) assert.ok(sights.length > 10 && Math.min(...sights) >= AHEAD, `seed ${seed}: ${sights}`);
});

test('the picture has a figure for every buffalo and every flock on the field at once', () => {
  assert.strictEqual(Math.max(...scriptedRuns().map(run => run.crowd)), PASSERS);
});

test('a player who sees the field a quarter of a second late reaches dusk on each of 200 seeds, and one who ignores what crosses does not', (t) => {
  const good = scriptedRuns().map(run => run.state), lazy = SEEDS.map(seed => play(seed, middling).state);
  const line = list => { const s = list.toSorted((a, b) => a - b); return `${s[0]} / ${s[100]} / ${s.at(-1)}`; };
  t.diagnostic(`lowest / middle / highest: metres ${line(good.map(s => s.score))}, frays ${line(good.map(s => s.frays))}; ignoring: metres ${line(lazy.map(s => s.score))}, seconds ${line(lazy.map(s => Math.floor(s.tick / 60)))}`);
  for (const s of good) assert.deepStrictEqual([s.ended, s.frays], ['dusk', 0], `seed ${s.seed}`);
  for (const s of lazy) assert.strictEqual(s.ended, 'cut', `seed ${s.seed}`);
});
