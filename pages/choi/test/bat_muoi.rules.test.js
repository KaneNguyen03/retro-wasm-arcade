import assert from 'node:assert';
import test from 'node:test';
import { BEAM, BITE, CHAIN, FACE, HEIGHT, KEEN, KINDS, MOST, NEWS, NIGHT, NOTICE, REACH, RUN, SHY, SLEEP, SPOTS, TICKS, WARY, WIDTH, WIND, blowing, create, home, near, step } from '../client/games/bat_muoi/rules.js';
import { TEXT } from '../client/games/bat_muoi/text.js';
import { sameWords } from './words.js';

const SEEDS = Array.from({ length: 24 }, (_, i) => i + 1);
const OFF = { on: false, x: WIDTH / 2, y: HEIGHT / 2 };
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const toward = (from, to, most) => {
  const far = gap(from, to), share = far ? Math.min(1, most / far) : 0;
  return { on: true, x: Math.round(from.x + (to.x - from.x) * share), y: Math.round(from.y + (to.y - from.y) * share) };
};

const leader = (lag, pace) => () => {
  const late = [];
  let beam = OFF;
  return state => {
    late.push({ bugs: state.bugs.map(bug => ({ ...bug })), gecko: home(state) });
    if (late.length > lag) late.shift();
    const { bugs, gecko } = late[0], prey = bugs.filter(bug => bug.kind != 'moth' && !bug.bored);
    if (prey.some(bug => bug.mood == 'follow' && near(bug, beam, 500))) return beam = toward(beam, gecko, Math.min(pace, Math.max(0, gap(beam, gecko) - 260)));
    const next = prey.find(bug => ['dive', 'land'].includes(bug.mood)) ?? prey.sort((a, b) => gap(a, gecko) - gap(b, gecko))[0];
    return beam = next ? { ...toward(beam, next, 70), on: gap(beam, next) < 300 } : { ...beam, on: false };
  };
};

const PLAYERS = {
  'never shines': () => () => OFF,
  'holds the light still': () => () => ({ on: true, x: 1500, y: 2000 }),
  'waves it about': () => state => ({ on: true, x: state.tick * 97 % WIDTH, y: 600 + state.tick * 61 % 3300 }),
  slow: leader(35, 9),
  ordinary: leader(20, 13),
};

function play(seed, name, round = 1, each = () => {}) {
  const state = create(seed, round), choose = PLAYERS[name](), beams = [];
  while (!state.ended) {
    const beam = choose(state);
    beams.push(beam);
    step(state, beam);
    each(state);
  }
  return { state, beams };
}

const quiet = (round = 1) => Object.assign(create(1, round), { due: 1e9, mothDue: 1e9 });
const bug = (at, more = {}) => ({ id: 0, kind: 'mosquito', x: at.x, y: at.y, tx: 1500, ty: 2500, mood: 'roam', thirst: 1e6, seen: 0, keen: 0, bored: 0, left: 0, ...more });
const go = (state, beam, ticks) => Array.from({ length: ticks }, () => step(state, beam).event).filter(Boolean);
const beside = (state, off = 260) => ({ on: true, x: home(state).x - Math.sign(home(state).x - 1500) * off, y: home(state).y });

test('a full round replays from its seed and the recorded torch to the same end state', () => {
  for (const seed of SEEDS.slice(0, 6)) {
    const first = play(seed, 'ordinary', 4);
    assert.ok(first.state.caught > 5 && first.state.tick > 60 * TICKS);
    const again = create(seed, 4);
    for (const beam of first.beams) step(again, beam);
    assert.deepStrictEqual(again, first.state);
  }
  assert.notDeepStrictEqual(play(1, 'ordinary').state, play(2, 'ordinary').state);
});

test('careless play wakes the sleeper; careful play, even slow, often reaches dawn', t => {
  for (const round of [1, 5]) {
    const runs = Object.fromEntries(Object.keys(PLAYERS).map(name => [name, SEEDS.map(seed => play(seed, name, round).state)]));
    for (const [name, states] of Object.entries(runs)) {
      const of = pick => states.map(pick).sort((a, b) => a - b), line = list => `${list[0]} / ${list[12]} / ${list[23]}`;
      t.diagnostic(`night ${round}, ${name}, lowest / middle / highest: seconds ${line(of(s => Math.round(s.tick / TICKS)))}; score ${line(of(s => s.score))}; dawn ${states.filter(s => s.ended == 'dawn').length} of 24`);
    }
    for (const name of ['never shines', 'holds the light still', 'waves it about']) assert.ok(runs[name].every(s => s.ended == 'awake' && s.score < 12), name);
    assert.ok(runs['never shines'].every(s => s.score == 0 && s.sleep == 0));
    assert.ok(runs.ordinary.filter(s => s.ended == 'dawn').length >= 20);
    assert.ok(runs.slow.every(s => s.score > 5 && s.tick > 40 * TICKS));
  }
});

test('the state holds whole numbers, and every insect stays in the room', () => {
  const whole = value => (typeof value == 'number' ? Number.isSafeInteger(value) : typeof value != 'object' || (value !== null && Object.values(value).every(whole)));
  for (const name in PLAYERS) for (const seed of [0, 4294967295, -1]) {
    play(seed, name, 6, state => {
      if (!whole(state)) assert.fail(`${name}, seed ${seed}: ${JSON.stringify(state)}`);
      for (const { x, y } of state.bugs) if (x < -200 || x > WIDTH + 200 || y < -200 || y > HEIGHT + 200) assert.fail(`${name}, seed ${seed}: an insect at ${x}, ${y}`);
    });
  }
  const state = quiet();
  step(state, { on: true, x: -50.4, y: 1e6 });
  assert.deepStrictEqual(state.beam, { on: true, x: 0, y: HEIGHT });
});

test('a mosquito that nobody stops bites, and three bites wake the sleeper', () => {
  const state = quiet();
  for (let bite = 1; bite <= 3; bite++) {
    state.bugs = [bug({ x: 1500, y: 2000 }, { thirst: 1 })];
    assert.deepStrictEqual(go(state, OFF, 400), ['bite']);
    assert.deepStrictEqual([state.sleep, state.bugs.length], [SLEEP - bite * BITE, 0]);
    if (bite < 3) assert.strictEqual(state.ended, '');
  }
  assert.strictEqual(state.ended, 'awake');
});

test('a mosquito follows the light only after a moment in it, loses a quick one, and tires of a long one', () => {
  const at = { x: 1500, y: 2500 }, state = quiet();
  state.bugs = [bug(at)];
  go(state, { on: true, ...at }, NOTICE - 1);
  assert.strictEqual(state.bugs[0].mood, 'roam');
  go(state, { on: true, ...at }, 1);
  assert.strictEqual(state.bugs[0].mood, 'follow');
  let x = at.x;
  for (let i = 0; i < 60; i++) step(state, { on: true, x: x -= 14, y: at.y });
  assert.ok(state.bugs[0].mood == 'follow' && near(state.bugs[0], state.beam, BEAM));
  for (let i = 0; i < 20; i++) step(state, { on: true, x: x += 70, y: at.y });
  assert.strictEqual(state.bugs[0].mood, 'roam');
  state.bugs = [bug(at)];
  state.gecko.at = 0;
  go(state, { on: true, ...at }, NOTICE + KEEN);
  assert.ok(state.bugs[0].bored > 0);
});

test('light on a mosquito that already sits on the face still draws it off', () => {
  const state = quiet();
  state.bugs = [bug(FACE, { mood: 'land', left: 60 })];
  go(state, { on: true, x: FACE.x + 380, y: FACE.y }, NOTICE);
  assert.deepStrictEqual([state.bugs[0].mood, state.sleep], ['follow', SLEEP]);
});

test('the gecko eats only what the light leads to it', () => {
  const state = quiet();
  state.bugs = [bug(home(state), { tx: home(state).x, ty: home(state).y })];
  assert.deepStrictEqual(go(state, OFF, 30), []);
  const beam = beside(state);
  state.bugs = [bug(beam)];
  assert.deepStrictEqual(go(state, beam, 40), ['catch']);
  assert.deepStrictEqual([state.score, state.caught, state.bugs.length], [1, 1, 0]);
});

test('mosquitoes eaten close together are worth more each time, up to a limit', () => {
  const state = quiet(), beam = beside(state);
  let want = 0;
  for (let i = 1; i <= MOST + 2; i++) {
    state.bugs = [bug(beam, { kind: i == 2 ? 'tiger' : 'mosquito' })];
    go(state, beam, KINDS.mosquito.chew + 30);
    want += (i == 2 ? 3 : 1) * Math.min(i, MOST);
    assert.strictEqual(state.score, want);
  }
  const was = state.gecko.at;
  go(state, OFF, CHAIN + KINDS.mosquito.chew + 1);
  assert.ok(state.gecko.at != was && state.gecko.streak == 0);
});

test('light straight on the gecko drives it to another place, where it eats nothing until it arrives', () => {
  const state = quiet(), was = state.gecko.at, straight = { on: true, ...home(state) };
  assert.deepStrictEqual(go(state, straight, WARY - 1), []);
  assert.deepStrictEqual(go(state, straight, 1), ['shy']);
  assert.ok(state.gecko.at != was);
  const beam = beside(state);
  state.bugs = [bug(beam, { mood: 'follow', keen: KEEN })];
  assert.deepStrictEqual(go(state, beam, RUN), []);
  assert.deepStrictEqual(go(state, beam, 40), ['catch']);
});

test('light in the sleeper\'s eyes costs sleep, a little beside them does not', () => {
  const state = quiet();
  go(state, { on: true, x: FACE.x + 400, y: FACE.y }, 30);
  assert.strictEqual(state.sleep, SLEEP);
  go(state, { on: true, ...FACE }, 30);
  assert.ok(state.sleep < SLEEP && state.sleep > SLEEP - BITE);
});

test('each new night brings its own thing, and a moth fills the gecko\'s mouth for no points', () => {
  const kinds = round => new Set(SEEDS.slice(0, 8).flatMap(seed => {
    const met = [];
    play(seed, 'ordinary', round, state => met.push(...state.bugs.map(one => one.kind)));
    return [...new Set(met)];
  }));
  assert.deepStrictEqual([...kinds(1)], ['mosquito']);
  assert.ok(kinds(NEWS.moth).has('moth') && !kinds(NEWS.moth).has('tiger') && kinds(NEWS.tiger).has('tiger'));
  const state = quiet(), beam = beside(state);
  state.bugs = [bug(beam, { kind: 'moth' })];
  assert.deepStrictEqual(go(state, beam, 60), ['moth']);
  state.bugs = [bug(beam)];
  assert.deepStrictEqual([go(state, beam, 60), state.score], [[], 0]);
});

test('from the fourth night the fan blows insects aside, in its own band only', () => {
  const drift = (round, y) => {
    const state = quiet(round);
    state.tick = WIND.every - WIND.blows;
    state.bugs = [bug({ x: 2000, y }, { tx: 2000, ty: y + 300 })];
    assert.strictEqual(blowing(state), round >= NEWS.fan);
    go(state, OFF, 5);
    return state.bugs[0].x < 1990;
  };
  assert.deepStrictEqual([drift(NEWS.fan - 1, 1800), drift(NEWS.fan, 1800), drift(NEWS.fan, 3000)], [false, true, false]);
});

test('sleep left at dawn adds to the score, and a finished round stands still', () => {
  const state = quiet();
  state.tick = NIGHT - 1;
  step(state, OFF);
  assert.deepStrictEqual([state.ended, state.score], ['dawn', SLEEP / 1000]);
  const after = structuredClone(state);
  step(state, { on: true, ...FACE });
  assert.deepStrictEqual(state, { ...after, event: '' });
});

test('every place of the gecko can be reached by a light that touches neither face', () => {
  for (const spot of SPOTS) assert.ok(gap(spot, FACE) > SHY + REACH && spot.x > 300 && spot.x < WIDTH - 300 && spot.y < HEIGHT - 300);
});

test('Vietnamese and English say the same things', () => sameWords(TEXT, 'bat_muoi'));
