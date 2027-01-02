import assert from 'node:assert';
import test from 'node:test';
import { DEAF, EARLY, HANDS, LATE, LINE, TIME, create, due, ground, open, step, tap, winner } from '../client/games/keo_co/rules.js';
import { TEXT } from '../client/games/keo_co/text.js';
import { bend, camera, count, lesson, pose, shown, verdict, whose, word } from '../client/games/keo_co/view.js';
import { SOUNDS } from '../client/games/keo_co/voices.js';
import { sameWords } from './words.js';

const wave = (more = {}) => ({ at: 0, way: 1, pace: 68, force: 1400, over: 0, lead: -99, chick: false, ...more });
const bare = (more = {}, options = {}) => Object.assign(create(7, { two: true, ...options }), { wait: 9999, ...more });
const ready = (ticks, more = {}) => {
  const state = bare({ waves: [wave(more)] });
  while (due(state, state.waves[0]) > ticks) step(state);
  return state;
};
const round = (seed, lead, two = false) => {
  const state = create(seed, { two });
  while (!state.ended) {
    step(state);
    for (const who of two ? [0, 1] : [0]) if (state.waves.some(one => !one.chick && (one.way > 0 ? 0 : 1) == who && due(state, one) <= lead)) tap(state, who);
  }
  return state;
};

test('the same seed and the same taps give the same round', () => {
  assert.deepStrictEqual(round(7, 2), round(7, 2));
  assert.notDeepStrictEqual(round(7, 2).waves, round(8, 2).waves);
  const { ended, won, score, longest, tick } = round(7, 2);
  assert.deepStrictEqual({ ended, tick }, { ended: 'near', tick: TIME });
  assert.ok(won[0] > won[1] && score > 50 && longest > 3);
});

test('a tap as the wave is in the ring sends it back stronger and faster', () => {
  const state = ready(EARLY);
  tap(state, 0);
  const [{ way, pace, force }] = state.waves;
  assert.ok(way < 0 && pace > 68 && force > 1400);
  assert.deepStrictEqual([state.score, state.rally, state.sides[0].act, state.pos], [1, 1, 'heave', 0]);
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
  assert.ok(state.slips == 0 && state.sides[0].act == 'sharp');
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
    const state = bare({ bout, pos, waves: [wave({ at: -1500 })] });
    return due(state, state.waves[0], 999);
  };
  assert.ok(ticks(2) > ticks(1) && ticks(5) > ticks(2));
  assert.strictEqual(ticks(1, 1900), ticks(1));
  assert.notStrictEqual(ticks(2, 1900), ticks(2));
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
  for (const { lessons } of Object.values(TEXT)) assert.strictEqual(lessons.length, 5);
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

test('two people play the same rules, and bouts decide before the knot does', () => {
  const both = round(7, 2, true);
  assert.ok(both.longest > 20 && both.two);
  assert.deepStrictEqual([[2, 1, -900], [1, 1, 900], [1, 1, -900], [0, 0, 150]].map(([a, b, pos]) => winner({ won: [a, b], pos })), [0, 0, 1, 2]);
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
  state.two = false;
  assert.strictEqual(verdict(t, state).lines[2][1], state.score);
  for (const name of ['heave', 'sharp', 'slip', 'yank', 'quack', 'chick', 'bout', 'near', 'far', 'even']) assert.ok(SOUNDS.includes(name), name);
});
