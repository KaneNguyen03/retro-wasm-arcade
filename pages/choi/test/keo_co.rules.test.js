import assert from 'node:assert';
import { createRequire } from 'node:module';
import test from 'node:test';
import { DEAF, EARLY, HANDS, LATE, LINE, REACH, able, create, due, ground, open, pace, ringing, step, tap, winner } from '../client/games/keo_co/rules.js';
import { TEXT } from '../client/games/keo_co/text.js';
import { across, bend, camera, count, lesson, pose, shown, stake, verdict, whose, word } from '../client/games/keo_co/view.js';
import { SOUNDS } from '../client/games/keo_co/voices.js';
import { draw } from '../client/rng.js';
import { sameWords } from './words.js';

const { far, waiting } = createRequire(import.meta.url)('../../../tools/harness/small/keo_co.js');
const wave = (more = {}) => ({ at: 0, way: 1, pace: 68, force: 1400, over: 0, lead: -99, chick: false, ...more });
const bare = (more = {}, options = {}) => Object.assign(create(7, { two: true, ...options }), { wait: 9999, ...more });
const ready = (ticks, more = {}) => {
  const state = bare({ waves: [wave(more)] });
  while (due(state, state.waves[0]) > ticks) step(state);
  return state;
};
const side = one => (one.way > 0 ? 0 : 1);
const LEADS = [2, 0, 3, 1, 2, 4, 0, 1, 3, 2, 0, -5, 9, 1, 2, -99, 11, 0, 3, -6, 2];
const round = (seed, two = false, bout = 1) => {
  const state = create(seed, { two, bout }), turn = [0, 9];
  let ticks = 0;
  while (!state.ended) {
    step(state);
    for (const { act } of state.events) if (['yank', 'bout', 'quack', 'chick'].includes(act)) ticks += state.tick;
    for (const who of two ? [0, 1] : [0]) {
      if (state.events.some(one => one.act == 'yank' && one.who == who)) turn[who] += 1;
      const { act, since } = state.sides[who], lead = LEADS[turn[who] % LEADS.length];
      if (since == 8 && (act == 'heave' || act == 'sharp')) tap(state, who);
      if (!state.waves.some(one => side(one) == who && due(state, one) <= lead)) continue;
      tap(state, who);
      turn[who] += 1;
    }
  }
  const { ended, won, score, longest, slips, pos, rng } = state;
  return { ended, won, score, longest, slips, pos, rng, ticks };
};

test('the window of a tap and the mud of each bout', () => {
  assert.deepStrictEqual([1, 2, 5].map(bout => ground(bout).mud), [[], [[-800, 800]], [[-2700, -1700], [-500, 500], [1700, 2700]]]);
  assert.deepStrictEqual({ EARLY, LATE, DEAF, REACH }, { EARLY: 11, LATE: 7, DEAF: 10, REACH: 1000 });
});

test('a seed and its taps always give the very same round, alone and for two, from any bout', () => {
  assert.deepStrictEqual([round(7), round(7, true), round(3, false, 4), round(3, true, 6), round(5, true, 7)], [
    { ended: 'near', won: [5, 1], score: 109, longest: 14, slips: 4, pos: 0, rng: 368494589, ticks: 45112 },
    { ended: 'near', won: [0, 0], score: 85, longest: 18, slips: 2, pos: 1930, rng: 3663131633, ticks: 12026 },
    { ended: 'near', won: [6, 1], score: 115, longest: 13, slips: 5, pos: 0, rng: 176670994, ticks: 77257 },
    { ended: 'near', won: [2, 1], score: 110, longest: 20, slips: 7, pos: 0, rng: 4103143708, ticks: 42228 },
    { ended: 'far', won: [0, 0], score: 46, longest: 26, slips: 12, pos: -630, rng: 120306099, ticks: 91314 },
  ]);
});

test('a long rally grows the wave up to a limit, and no further', () => {
  const state = bare({ waves: [wave()] }), seen = [];
  for (let i = 0; i < 12; i++) {
    while (due(state, state.waves[0]) > 0) step(state);
    tap(state, side(state.waves[0]));
    seen.push([state.waves[0].pace, state.waves[0].force]);
  }
  assert.deepStrictEqual([seen[0], seen[1], seen[11]], [[94, 1520], [120, 1640], [190, 1800]]);
});

test('every wave can be returned: no slip and no yank takes the whole time it is in the ring', () => {
  let missed = 0;
  for (const bout of [3, 5, 6, 8]) for (let seed = 1; seed <= 36; seed++) {
    const state = create(seed, { two: true, bout }), could = new Map();
    while (!state.ended && state.bout == bout) {
      const before = state.waves.map(one => [one, one.way]);
      step(state);
      if (state.events.some(one => one.act == 'yank')) for (const [one] of before) {
        if (one.chick || one.over <= LATE) continue;
        missed += 1;
        assert.ok(could.get(one) == one.way, `bout ${bout}, seed ${seed}, tick ${state.tick}`);
      }
      for (const one of state.waves) if (!one.chick && able(state, side(one)) && ringing(state, one)) could.set(one, one.way);
      for (const who of [0, 1]) {
        if (!able(state, who)) continue;
        if (state.waves.some(one => !one.chick && side(one) == who && due(state, one) <= (one.pace + seed) % 15 - 10)) tap(state, who);
        if ((state.tick + 11 * who) % (29 + seed) == 0) tap(state, who);
      }
    }
  }
  assert.ok(missed > 100, `${missed} missed waves`);
});

test('a tap as the wave is in the ring sends it back stronger and faster', () => {
  const state = ready(EARLY);
  tap(state, 0);
  const [{ way, pace, force }] = state.waves;
  assert.ok(way < 0 && pace > 68 && force > 1400);
  assert.deepStrictEqual([state.score, state.rally, state.sides[0].act, state.pos], [1, 1, 'heave', 0]);
  const fast = bare({ waves: [wave({ pace: 190 })] });
  while (!open(fast, 0)) step(fast);
  const { at } = fast.waves[0];
  assert.ok(HANDS - at <= REACH);
  tap(fast, 0);
  assert.strictEqual(fast.waves[0].at, at);
  const sharp = ready(0);
  tap(sharp, 0);
  assert.ok(sharp.score == 2 && sharp.sides[0].act == 'sharp' && sharp.waves[0].pace > pace);
});

test('a tap without a wave in the ring slips: ground is lost and the team is deaf for a while', () => {
  const state = ready(EARLY + 1);
  tap(state, 0);
  assert.ok(state.pos < 0 && state.sides[0].act == 'slip' && state.slips == 1 && state.score == 0);
  for (let i = 1; i < DEAF; i++) step(state);
  tap(state, 0);
  assert.strictEqual(state.slips, 1);
});

test('only the side the wave runs to can return it, and a tap just after a heave costs nothing', () => {
  const state = ready(0);
  tap(state, 1);
  assert.ok(state.pos > 0 && state.sides[1].act == 'slip' && state.waves[0].way > 0);
  tap(state, 0);
  tap(state, 0);
  for (let i = 0; i < 9; i++) step(state);
  tap(state, 0);
  assert.ok(state.slips == 0 && state.sides[0].act == 'sharp');
  step(state);
  tap(state, 0);
  assert.strictEqual(state.slips, 1);
});

test('a missed wave yanks the team, and the knot over the line wins the bout', () => {
  const state = ready(-LATE);
  assert.ok(open(state, 0));
  step(state);
  assert.deepStrictEqual([state.pos, state.waves.length, state.sides[0].act, state.rest], [-1400, 0, 'yank', 0]);
  state.waves = [wave({ at: HANDS })];
  while (!state.rest) step(state);
  assert.deepStrictEqual([state.pos, state.won, state.took], [-LINE, [0, 1], 1]);
  tap(state, 0);
  assert.strictEqual(state.slips, 0);
  while (state.rest) step(state);
  assert.deepStrictEqual([state.bout, state.pos, state.took], [2, 0, -1]);
});

test('mud slows a wave, and the mud lies still while the rope moves', () => {
  const ticks = (bout, pos = 0) => {
    const state = bare({ pos, waves: [wave({ at: -1500 })] }, { bout });
    return due(state, state.waves[0], 999);
  };
  assert.ok(ticks(2) > ticks(1) && ticks(5) > ticks(2));
  assert.strictEqual(ticks(1, 1900), ticks(1));
  assert.notStrictEqual(ticks(2, 1900), ticks(2));
});

test('the ground a team loses turns to mud until the bout ends, the newest three falls of it', () => {
  const state = ready(-LATE, { force: 1000 });
  step(state);
  assert.deepStrictEqual([state.pos, state.mud], [-1000, [[2500, 3200]]]);
  const into = wave({ at: 3700 }), dry = wave({ at: 1000 });
  assert.deepStrictEqual([pace(state, into), pace(state, dry)], [34, 68]);
  for (const way of [-1, 1, -1]) {
    state.waves = [wave({ at: way * HANDS, way, force: 1000 })];
    while (state.waves.length) step(state);
  }
  assert.deepStrictEqual(state.mud, [[-4200, -3500], [2500, 3200], [-4200, -3500]]);
  state.waves = [wave({ at: HANDS, force: 1800 })];
  while (!state.rest) {
    if (!state.waves.length) state.waves = [wave({ at: HANDS, force: 1800 })];
    step(state);
  }
  while (state.rest) step(state);
  assert.deepStrictEqual(state.mud, ground(2).mud);
});

test('a line shows where the knot would end if the next wave is missed', () => {
  const state = bare({ pos: 300, waves: [wave({ at: 1000, force: 1300 }), wave({ at: 2000, force: 1500 }), wave({ at: 3000, force: 0, chick: true }), wave({ way: -1, force: 1800 })] });
  assert.deepStrictEqual([stake(state, 0), stake(state, 1)], [-1.2, 2]);
  const { force } = state.waves[1];
  state.waves = [state.waves[1]];
  while (state.waves.length) step(state);
  assert.strictEqual(state.pos, 300 - force);
  assert.strictEqual(stake(state, 0), null);
});

test('a burst of taps counts as one early tap, and early taps in a row cost more and more', () => {
  const state = bare({ waves: [wave()] });
  for (let i = 0; i < 30; i++) {
    tap(state, 0);
    step(state);
  }
  assert.deepStrictEqual([state.slips, state.pos, able(state, 0)], [1, -130, false]);
  for (let i = 1; i < DEAF; i++) step(state);
  assert.ok(able(state, 0));
  tap(state, 0);
  assert.strictEqual(state.pos, -130 - 260);
  while (due(state, state.waves[0]) > 2) step(state);
  tap(state, 0);
  assert.deepStrictEqual([state.sides[0].act, state.sides[0].slid, state.score], ['sharp', 2, 0]);
  for (const act of ['heave', 'sharp']) {
    state.waves = [wave({ at: HANDS - 100 })];
    for (let i = 0; i < 10; i++) state.sides[0].since += 1;
    tap(state, 0);
    assert.deepStrictEqual([state.sides[0].slid, state.score], [0, act == 'heave' ? 2 : 4]);
  }
});

test('a double touch that is a little early does not cost the wave, a longer burst does', () => {
  const played = taps => {
    const state = ready(13);
    while (state.waves.length && state.waves[0].way > 0) {
      for (const at of taps) if (due(state, state.waves[0], 20) == at) tap(state, 0);
      step(state);
    }
    return [state.sides[0].act, state.slips, state.pos];
  };
  for (const apart of [1, 2, 3]) assert.deepStrictEqual(played([13, 13 - apart, 2]), ['sharp', 1, -130], `${apart} ticks apart`);
  for (const burst of [[13, 11, 9, 2], [13, 10, 7, 4, 2]]) assert.deepStrictEqual(played(burst), ['yank', 1, -130 - 1400], `${burst}`);
});

test('the bot never taps while it cannot', () => {
  let paused = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const state = create(seed, { bout: seed % 2 ? 4 : 7 });
    while (!state.ended) {
      const { deaf, since } = state.sides[1];
      step(state);
      const team = state.sides[1];
      if (!deaf || state.rest || team.since <= since) continue;
      paused += 1;
      assert.strictEqual(team.deaf, deaf - 1, `seed ${seed}, tick ${state.tick}`);
    }
  }
  assert.ok(paused > 1000, `${paused} ticks of a pause`);
});

test('one miss costs one yank, also with two waves close together', () => {
  const state = bare({ waves: [wave({ at: HANDS, force: 600 }), wave({ at: HANDS, force: 600 }), wave({ at: HANDS - 5 * 68, force: 600 }), wave({ at: HANDS - 1500, force: 600 })] });
  let yanks = 0;
  for (let i = 0; i < 20; i++) {
    step(state);
    yanks += state.events.filter(one => one.act == 'yank').length;
  }
  assert.deepStrictEqual([yanks, state.pos, state.waves.length], [1, -600, 1]);
});

test('a duckling is let past without harm and a tap at it slips', () => {
  const state = ready(0, { chick: true, force: 0 });
  tap(state, 0);
  assert.ok(state.sides[0].act == 'slip' && state.waves.length == 0);
  const past = ready(-LATE, { chick: true, force: 0 });
  step(past);
  assert.ok(past.pos == 0 && past.waves.length == 0 && past.sides[0].act == '');
});

test('each of the first five bouts brings something new', () => {
  const grounds = [1, 2, 3, 4, 5].map(bout => JSON.stringify(ground(bout)));
  assert.strictEqual(new Set(grounds).size, 5);
  const told = bout => lesson(TEXT.en, create(7, { bout })).split(': ').slice(1).join(': ');
  assert.strictEqual(new Set([1, 2, 3, 4, 5, 6, 7].map(told)).size, 7);
  assert.match(told(8), /two waves/);
  assert.match(told(9), /duckling/);
});

test('most rounds of an ordinary player reach the fifth bout, and hammering loses', () => {
  let reached = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const state = create(seed);
    while (!state.ended) {
      step(state);
      if (state.waves.some(one => one.way > 0 && !one.chick && due(state, one) <= (one.pace * 7 + one.force) % 12 - 1)) tap(state, 0);
    }
    reached += state.bout >= 5;
  }
  assert.ok(reached >= 12, `${reached} of 20`);
  for (let seed = 1; seed <= 10; seed++) {
    const state = create(seed);
    while (!state.ended) {
      step(state);
      if (state.tick % 9 == 0) tap(state, 0);
    }
    assert.strictEqual(state.ended, 'far');
  }
});

test('bursts that start before the wave comes lose, to a person and to the bot, and a beginner who taps early does not', () => {
  const plays = (seed, lead, every, two) => {
    const state = create(seed, { two }), dice = { rng: seed }, misses = new Map();
    let last = -99, turn = 0;
    while (!state.ended) {
      step(state);
      const burst = state.waves.some(one => !one.chick && side(one) == 0 && due(state, one, 21) <= lead(turn));
      if (burst && state.tick - last >= every) {
        tap(state, 0);
        last = state.tick;
        turn += 1;
      }
      for (const one of two ? state.waves : []) {
        if (side(one) == 0) misses.delete(one);
        else if (!misses.has(one)) misses.set(one, draw(dice, 100) < 15);
      }
      if (state.waves.some(one => !one.chick && misses.get(one) === false && due(state, one) <= 2)) tap(state, 1);
    }
    return state;
  };
  const wins = (...how) => [1, 2, 3, 4, 5, 6, 7, 8].filter(seed => plays(seed, ...how).ended == 'near').length;
  for (const every of [3, 8, 12]) {
    assert.strictEqual(wins(() => 20, every, true), 0, `against a person, every ${every} ticks`);
    assert.ok(wins(() => 20, every, false) <= 3, `against the bot, every ${every} ticks`);
  }
  assert.ok(wins(turn => [9, 3, 13, 7, 10, 2][turn % 6], 12, false) >= 4);
});

test('the scripted player of the browser check presses only when the rules take it, at any frame rate', () => {
  for (const mud of [[], [[3000, 4300]], [[3500, 3700]]]) for (let pace = 76; pace <= 190; pace++) for (let at = 2000; at <= 5000; at += 25) {
    const state = bare({ mud, waves: [wave({ at, pace })] });
    assert.ok(!waiting(state) || (able(state, 0) && open(state, 0)), `a wave of pace ${pace} at ${at}, mud ${mud}`);
  }
  for (const frame of [1, 3, 6]) for (const late of [0, 1]) {
    const state = create(7);
    for (let i = 0; i < late; i++) step(state);
    while (!state.ended) {
      for (let i = 0; i < frame && !state.ended; i++) step(state);
      if (!waiting(state)) continue;
      assert.ok(able(state, 0) && open(state, 0), `${frame} ticks a frame, tick ${state.tick}`);
      tap(state, 0);
    }
    assert.ok(state.slips == 0 && far(state), `${frame} ticks a frame: ${state.won}, ${state.score} points, ${state.slips} slips`);
  }
});

test('two people play the same rules, and bouts decide before the knot does', () => {
  assert.deepStrictEqual([[2, 1, -900], [1, 1, 900], [1, 1, -900], [0, 0, 199], [0, 0, 200], [0, 0, -200]].map(([a, b, pos]) => winner({ won: [a, b], pos })), [0, 0, 1, 2, 0, 1]);
});

test('each person taps on the own short edge, by finger or by key', () => {
  const at = (x, y, key = '') => ({ x, y, key });
  assert.deepStrictEqual([at(50, 800), at(50, 200)].map(one => whose(true, one, 390, 844)), [0, 1]);
  assert.deepStrictEqual([at(100, 200), at(700, 200)].map(one => whose(true, one, 844, 390)), [0, 1]);
  assert.deepStrictEqual(['KeyF', 'Space', 'KeyJ', 'ArrowUp'].map(key => whose(true, at(0, 0, key), 390, 844)), [0, 0, 1, 1]);
  assert.strictEqual(whose(false, at(50, 20), 390, 844), 0);
});

test('the camera and the rope of the picture hold', () => {
  for (const [w, h] of [[390, 844], [360, 640], [844, 390], [1280, 800], [480, 480]]) {
    const { at, to } = camera(w, h, 120, h - 10);
    assert.ok([...at, ...to].every(Number.isFinite) && at[1] > 10 && at[1] < 72, `${w}x${h}: ${at}`);
  }
  const shrink = two => {
    const { at, to } = camera(390, 844, 160, 834, two), way = to.map((v, i) => v - at[i]), long = Math.hypot(...way);
    const deep = z => [0, 0, z].reduce((sum, v, i) => sum + (v - at[i]) * way[i] / long, 0);
    return deep(4.2) / deep(-4.2);
  };
  assert.ok(shrink(true) > .95 && shrink(false) < .85, `${shrink(true)}, ${shrink(false)}`);
  const state = bare({ waves: [wave({ at: 2000 })] }), waves = shown(state, .5);
  assert.ok(waves[0].at > 2 && bend(waves, 2.03, false)[0] > .5 && Math.abs(bend(waves, -2, false)[0]) < .01);
  assert.strictEqual(bend([{ at: 4.2, way: 1, size: 1 }], 4.2, false)[0], 0);
});

test('the page says what happens in both languages', () => {
  sameWords(TEXT, 'keo_co');
  const t = TEXT.en, state = ready(EARLY);
  assert.strictEqual(word(t, state, 0), t.now);
  assert.match(lesson(t, state), /^Bout 1: /);
  assert.strictEqual(count(state), `0 : 0 · ${Math.ceil(state.left / 60)}s`);
  tap(state, 0);
  assert.strictEqual(word(t, state, 0), t.acts.heave);
  for (const i of [0, 1, 2]) assert.ok(Object.values(pose(state, 0, i, 1, false)).every(Number.isFinite));
  state.ended = 'far';
  assert.deepStrictEqual(verdict(t, state), { title: 'Blue wins', lines: [['Bouts', '0 : 0'], ['Longest rally', 1]] });
  state.won = [1, 2];
  assert.strictEqual(across(t, state, true), 'Blue wins\n2 : 1');
  assert.match(count(state, 1), /^2 : 1 · /);
  state.two = false;
  assert.strictEqual(verdict(t, state).lines[2][1], state.score);
  for (const name of ['heave', 'sharp', 'slip', 'yank', 'quack', 'chick', 'bout', 'near', 'far', 'even']) assert.ok(SOUNDS.includes(name), name);
});
