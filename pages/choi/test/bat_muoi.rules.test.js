import assert from 'node:assert';
import test from 'node:test';
import * as rules from '../client/games/bat_muoi/rules.js';
import { BEAM, BITE, CHAIN, FACE, GRACE, HEIGHT, KEEN, KINDS, LAND, MOST, NEWS, NIGHT, NOTICE, REACH, RUN, SHY, SLEEP, SPOTS, TICKS, WARY, WIDTH, WIND, WORN, blowing, create, home, near, step } from '../client/games/bat_muoi/rules.js';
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

const herder = (every, off = 1) => () => {
  let beam = { x: 1500, y: 2500 };
  return state => {
    const gecko = home(state), led = state.bugs.some(one => one.mood == 'follow');
    const [next] = state.bugs.filter(one => one.mood != 'follow' && !one.bored).sort((a, b) => gap(a, FACE) - gap(b, FACE));
    beam = toward(beam, next ?? { x: gecko.x > 1500 ? 700 : 2300, y: gecko.y > 2300 ? 1500 : 3000 }, led ? 15 : 80);
    const off = gap(beam, gecko);
    if (off < 480) beam = { x: gecko.x + (beam.x - gecko.x) * 480 / (off || 1), y: gecko.y + (beam.y - gecko.y) * 480 / (off || 1) };
    return { ...beam, on: state.tick % every >= off };
  };
};

const lifter = (player, ticks = 1) => () => {
  const choose = player();
  return state => {
    const beam = choose(state);
    return state.tick % 120 >= ticks ? beam : { ...beam, on: false };
  };
};

const rescuer = () => {
  let left = 0;
  return state => {
    if (state.bugs.some(one => one.mood == 'land' && one.left <= NOTICE + 3)) left = NOTICE + 2;
    return { on: left-- > 0, x: FACE.x + 380, y: FACE.y };
  };
};

const chaser = () => state => {
  const one = state.bugs.find(({ mood, left }) => mood == 'land' && left <= NOTICE + 4) ?? state.bugs.find(({ mood }) => mood == 'dive');
  return one ? { on: true, x: one.mood == 'land' ? FACE.x + 400 : one.x, y: one.mood == 'land' ? FACE.y : Math.max(one.y, 750) } : OFF;
};

const hauler = (soon, held = 1e9) => () => {
  const corner = { x: WIDTH, y: HEIGHT }, beside = { on: true, x: FACE.x + 276, y: FACE.y + 208 };
  let beam = OFF, long = 0, rest = 0;
  return state => {
    if (rest-- > 0) return beam = { ...beam, on: false };
    const led = state.bugs.filter(one => one.mood == 'follow' && near(one, beam, 600));
    const [biter] = state.bugs.filter(one => !one.bored && (one.mood == 'land' ? one.left <= (soon ? LAND : 30) : one.mood == 'dive' && gap(one, FACE) < (soon ? 1500 : 500))).sort((a, b) => gap(a, FACE) - gap(b, FACE));
    if (biter && !led.some(one => gap(one, FACE) < 900)) return beam = gap(biter, FACE) < 345 ? beside : { on: true, x: biter.x, y: biter.y };
    if (!led.length) return beam = { ...beam, on: false };
    if (++long > held) {
      long = 0;
      rest = GRACE;
      return beam = { ...beam, on: false };
    }
    beam = toward(beam, corner, Math.min(...led.map(one => KINDS[one.kind].speed)) - 1);
    return beam = { ...beam, on: gap(beam, corner) >= 30 };
  };
};

const PLAYERS = {
  'never shines': () => () => OFF,
  'holds the light still': () => () => ({ on: true, x: 1500, y: 2000 }),
  'waves it about': () => state => ({ on: true, x: state.tick * 97 % WIDTH, y: 600 + state.tick * 61 % 3300 }),
  slow: leader(35, 9),
  ordinary: leader(20, 13),
  'ordinary, with a lift every 2 s': lifter(leader(20, 13)),
  'slow, with a lift every 2 s': lifter(leader(35, 9)),
  'ordinary, lifts for 12 ticks': lifter(leader(20, 13), 12),
  'slow, lifts for 12 ticks': lifter(leader(35, 9), 12),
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
const bug = (at, more = {}) => ({ id: 0, kind: 'mosquito', x: at.x, y: at.y, tx: 1500, ty: 2500, mood: 'roam', thirst: 1e6, seen: 0, keen: KEEN, tired: 0, drawn: 0, lost: 0, bored: 0, left: 0, ...more });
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

test('the numbers of the rules are the ones that were tuned', () => {
  const { TICKS, NIGHT, SLEEP, BITE, BEAM, LEASH, REACH, SHY, WARY, DAZZLE, RUN, CHAIN, MOST, NOTICE, LAND, GRACE, KEEN, WORN, WIDTH, HEIGHT } = rules;
  assert.deepStrictEqual({ TICKS, NIGHT, SLEEP, BITE, BEAM, LEASH, REACH, SHY, WARY, DAZZLE, RUN, CHAIN, MOST, NOTICE, LAND, GRACE, KEEN, WORN, WIDTH, HEIGHT }, {
    TICKS: 60, NIGHT: 4500, SLEEP: 9000, BITE: 3000, BEAM: 430, LEASH: 620, REACH: 310, SHY: 210, WARY: 24, DAZZLE: 340,
    RUN: 45, CHAIN: 110, MOST: 5, NOTICE: 9, LAND: 80, GRACE: 15, KEEN: 480, WORN: 120, WIDTH: 3000, HEIGHT: 3900,
  });
  assert.deepStrictEqual(KINDS, { mosquito: { speed: 20, worth: 1, chew: 36 }, tiger: { speed: 28, worth: 3, chew: 36 }, moth: { speed: 13, worth: 0, chew: 210 } });
  assert.deepStrictEqual([FACE, NEWS, WIND], [{ x: 700, y: 330 }, { moth: 2, tiger: 3, fan: 4 }, { from: 1300, to: 2300, every: 540, blows: 200 }]);
});

test('two known rounds end exactly as they did when they were written down', () => {
  const end = (seed, round) => {
    const { score, caught, sleep, tick, rng, ended } = play(seed, 'ordinary', round).state;
    return [score, caught, sleep, tick, rng, ended];
  };
  assert.deepStrictEqual(end(7, 1), [115, 36, 9000, 4500, 3064931960, 'dawn']);
  assert.deepStrictEqual(end(11, 5), [84, 27, 880, 4500, 409706890, 'dawn']);
});

test('with the gecko away all night, no known way of playing with light alone keeps Tí asleep till dawn', () => {
  const guard = (lit, every = 14) => () => state => ({ on: state.tick % every < lit, x: FACE.x + 420, y: FACE.y + 60 });
  for (const [name, player] of Object.entries({ 'never off': herder(1e9), 'off for a tick every 4.5 s': herder(270), 'off for a tick every second': herder(60), 'off for a tick after each catch': herder(11), 'beside the face': guard(14), 'beside the face, blinking': guard(12), 'only just before a bite': rescuer, 'only at a diving or biting one': chaser, 'hauls each biter to the far corner': hauler(true), 'hauls it at the last moment': hauler(false), 'hauls it and lets go for a moment every 20 ticks': hauler(false, 20), 'lit one tick, dark for the whole grace': herder(GRACE + 1, GRACE), 'lit to catch, dark for the whole grace': herder(NOTICE + GRACE, GRACE), 'lit to catch, dark one tick longer': herder(NOTICE + GRACE + 1, GRACE + 1), 'beside the face, dark one tick longer than the grace': guard(NOTICE + 1, NOTICE + GRACE + 2) })) {
    for (const round of [1, 5]) for (const seed of SEEDS.slice(0, 6)) {
      const state = create(seed, round), choose = player();
      state.gecko.run = 1e9;
      let bites = 0;
      while (!state.ended) if (step(state, choose(state)).event == 'bite') bites += 1;
      assert.ok(bites >= 1 && state.ended == 'awake', `${name}, night ${round}, seed ${seed}: ${state.ended} after ${state.tick} ticks and ${bites} bites`);
    }
  }
});

test('each tiring leaves a mosquito less patience with the light, and losing the light restores neither patience nor thirst', () => {
  const at = { x: 1500, y: 2500 }, on = { on: true, ...at }, state = quiet();
  state.gecko.at = 0;
  state.bugs = [bug(at, { thirst: 50 })];
  const [one] = state.bugs;
  go(state, on, NOTICE);
  assert.deepStrictEqual([one.mood, one.keen], ['follow', KEEN - 1]);
  const { thirst } = one;
  go(state, OFF, GRACE + 1);
  assert.ok(one.mood == 'roam' && one.thirst < thirst && one.keen == KEEN - 1 - GRACE);
  one.mood = 'follow';
  one.keen = 1;
  go(state, on, 1);
  assert.deepStrictEqual([one.mood, one.tired, one.keen], ['roam', 1, KEEN / 2]);
});

test('a mosquito drawn off the face goes on with its bite where it stopped', () => {
  const state = quiet(), beside = { on: true, x: FACE.x + 380, y: FACE.y };
  state.bugs = [bug(FACE, { mood: 'land', left: LAND, thirst: 0 })];
  const [one] = state.bugs;
  go(state, OFF, 50);
  go(state, beside, NOTICE);
  assert.deepStrictEqual([one.mood, one.left], ['follow', LAND - 50 - NOTICE + 1]);
  assert.deepStrictEqual([one.drawn, one.keen], [1, KEEN - 1]);
  const { left } = one;
  while (one.mood != 'land') step(state, OFF);
  assert.strictEqual(one.left, left);
  assert.deepStrictEqual(go(state, OFF, left), ['bite']);
});

test('a flicker of the torch loses nobody, a longer gap does', () => {
  const at = { x: 1500, y: 2500 }, state = quiet();
  state.gecko.at = 0;
  state.bugs = [bug(at, { mood: 'follow' })];
  for (let i = 0; i < 20; i++) {
    go(state, { on: false, ...at }, GRACE);
    assert.strictEqual(state.bugs[0].mood, 'follow');
    go(state, { on: true, ...at }, 1);
  }
  go(state, { on: false, ...at }, GRACE + 1);
  assert.strictEqual(state.bugs[0].mood, 'roam');
});

test('a biter is drawn off for nothing once; later the time it was out of the light counts, up to a limit', () => {
  const draw = (drawn, away) => {
    const state = quiet();
    state.tick = 1000;
    state.bugs = [bug(FACE, { mood: 'land', left: LAND, drawn, lost: 1000 + NOTICE - 1 - away })];
    const [one] = state.bugs, events = go(state, { on: true, x: FACE.x + 380, y: FACE.y }, NOTICE);
    return [KEEN - 1 - one.keen, events];
  };
  assert.deepStrictEqual([draw(0, 900), draw(1, 40), draw(1, 900)], [[0, []], [40, ['worn']], [WORN, ['worn']]]);
});

test('a biter that really loses the light is charged for the ticks it was lost, and no more than the limit', () => {
  const charge = lost => {
    const state = quiet();
    Object.assign(state, { tick: 1000 }).gecko.at = 0;
    state.bugs = [bug({ x: 2400, y: 2600 }, { mood: 'follow', drawn: 1, thirst: 0 })];
    const [one] = state.bugs;
    while (one.mood == 'follow') step(state, OFF);
    const { keen } = one;
    go(state, OFF, lost - NOTICE);
    while (one.mood != 'follow') step(state, { on: true, x: one.x, y: one.y });
    return keen - 1 - one.keen;
  };
  assert.deepStrictEqual([charge(40), charge(90), charge(150)], [40, 90, WORN]);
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
    for (const name of ['ordinary', 'ordinary, with a lift every 2 s', 'ordinary, lifts for 12 ticks']) assert.ok(runs[name].filter(s => s.ended == 'dawn').length >= 20, name);
    const dawns = name => runs[name].filter(s => s.ended == 'dawn').length;
    for (const name of ['slow', 'slow, with a lift every 2 s', 'slow, lifts for 12 ticks']) assert.ok(dawns(name) >= 10 && runs[name].every(s => s.score > 5 && s.tick > 40 * TICKS), name);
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
  for (let i = 0; i < 30; i++) step(state, { on: true, x: x += 70, y: at.y });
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
