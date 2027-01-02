import assert from 'node:assert';
import test from 'node:test';
import { TEXT } from '../client/games/quan_mi/text.js';
import { BIN, COMES, FULL_BOWL, GAP, PUT, ROUND, STRIKES, TOPPINGS, TRAYS, coming, create, level, step } from '../client/games/quan_mi/rules.js';
import { sameWords } from './words.js';

const SEEDS = Array.from({ length: 60 }, (_, i) => i + 1);
const LAG = 18;
const HAND = 21;

const look = ({ guest, gap, want, look, age, hot, talk }) => ({ guest, gap, want: { ...want }, look, age, hot, done: talk.length == 0 });
const less = (bowl, want) => TRAYS.filter(tray => bowl[tray] < want[tray]);
const spoilt = (bowl, want) => TRAYS.some(tray => bowl[tray] > want[tray]);

const cook = ({ holds = false, waits = false, deaf = false }) => {
  let first = null, stared = 0;
  return (seen, state) => {
    if (seen && !seen.look) stared = state.tick;
    if (!seen || seen.gap || (waits && !seen.done)) return '';
    if (first?.guest != seen.guest) first = seen;
    const want = deaf ? first.want : seen.want;
    const bowl = coming(state);
    if (spoilt(bowl, want)) return 'bin';
    const next = less(bowl, want).find(tray => !holds || tray != seen.look);
    if (next) return next;
    const risky = holds && state.tick - stared > HAND;
    return !less(bowl, want).length && seen.age >= seen.hot && !risky ? 'bowl' : '';
  };
};
const PLAYERS = {
  'reads the eyes': () => cook({ holds: true }),
  'never looks at the eyes': () => cook({}),
  'waits for the last word': () => cook({ waits: true }),
  'hears only the first order': () => cook({ deaf: true }),
  'does nothing': () => () => '',
  'taps everything': () => (seen, state) => [...TRAYS, 'bowl', 'bin'][state.tick % 7],
};

function play(seed, choose, each = () => {}) {
  const state = create(seed), late = [], taps = [], count = {};
  let ready = 0;
  while (!state.ended) {
    late.push(look(state));
    if (late.length > LAG + 1) late.shift();
    const tap = state.tick >= ready && !state.gap ? choose(late[0].guest == state.guest ? late[0] : null, state) : '';
    if (tap) {
      taps.push([state.tick, tap]);
      ready = state.tick + HAND;
    }
    step(state, tap);
    for (const event of state.events) count[event] = (count[event] ?? 0) + 1;
    each(state);
  }
  return { state, taps, count };
}

function replay(seed, taps) {
  const state = create(seed), at = new Map(taps);
  while (!state.ended) step(state, at.get(state.tick) ?? '');
  return state;
}

const plain = (over = {}) => Object.assign(create(1), {
  gap: 0, age: 0, hot: 50, patience: 400, talk: [], look: '', said: '',
  open: [...TOPPINGS],
  want: { noodle: 2, onion: 1, egg: 0, chilli: 0, beef: 0, sprout: 0 },
}, over);
const run = (state, ticks, tap = '') => {
  const events = [];
  for (let i = 0; i < ticks; i++) events.push(...step(state, i ? '' : tap).events);
  return events;
};

test('a full round from a fixed seed replays from its recorded taps to the same end', () => {
  for (const seed of SEEDS.slice(0, 40)) {
    const first = play(seed, PLAYERS['reads the eyes']());
    assert.strictEqual(first.state.ended, 'closed', `seed ${seed}`);
    assert.strictEqual(first.state.tick, 90 * 60);
    assert.ok(first.state.score > 0);
    assert.deepStrictEqual(replay(seed, first.taps), first.state);
  }
});

test('one seed gives the round it always gave', () => {
  const { score, guest, strikes } = play(1, PLAYERS['reads the eyes']()).state;
  assert.deepStrictEqual([score, guest, strikes], [241, 19, 0]);
});

test('guests come, stare and wait for as long as the design says', () => {
  const rider = create(1, 3), auntie = create(1);
  assert.deepStrictEqual([run(rider, 45), rider.kind, rider.age], [['guest'], 'rider', 0]);
  rider.talk = [];
  assert.deepStrictEqual([run(rider, 329), run(rider, 1)], [['hot'], ['left']]);
  run(auntie, 45);
  auntie.talk = [];
  assert.deepStrictEqual([run(auntie, 539), run(auntie, 1)], [['hot'], ['left']]);

  let stares = 0, kept = 0;
  for (const seed of SEEDS) {
    for (const [guest, long] of [[1, 63], [4, 54], [5, 51], [10, 36], [14, 36]]) {
      const { kind, talk } = create(seed, guest);
      assert.ok(talk.every(({ from, at }) => at - from == long), `seed ${seed}, guest ${guest}`);
      if (kind != 'child') assert.ok(talk.every(({ tray }, i) => tray != talk[i - 1]?.tray), `seed ${seed}, guest ${guest}: the same tray twice in a row`);
      if (kind != 'teacher') continue;
      stares += talk.length;
      kept += talk.filter(({ keep }) => keep).length;
    }
  }
  assert.ok(stares > 150 && Math.abs(kept / stares - .5) < .1, `${kept} of ${stares} of the teacher's stares change nothing`);
});

test('the last word counts: a bowl right for the first order is wrong after the change', () => {
  const change = () => plain({ talk: [{ at: 60, from: 30, tray: 'onion', to: 0, keep: false }] });
  const fill = state => [...run(state, PUT, 'noodle'), ...run(state, PUT, 'noodle'), ...run(state, PUT, 'onion')];

  const before = change();
  fill(before);
  run(before, 50 - before.age);
  assert.ok(step(before, 'bowl').events.includes('right'));

  const after = change();
  fill(after);
  assert.deepStrictEqual(run(after, 60 - after.age), ['hot', 'change']);
  assert.deepStrictEqual([after.said, after.want.onion], ['onion0', 0]);
  assert.ok(step(after, 'bowl').events.includes('wrong'));
  assert.deepStrictEqual([after.strikes, after.score], [1, 0]);
});

test('the guest looks at the tray before the change of mind, and a false look changes nothing', () => {
  for (const keep of [false, true]) {
    const state = plain({ talk: [{ at: 60, from: 30, tray: 'egg', to: keep ? 0 : 1, keep }] });
    run(state, 29);
    assert.strictEqual(state.look, '');
    run(state, 1);
    assert.strictEqual(state.look, 'egg');
    run(state, 29);
    assert.deepStrictEqual([state.look, state.want.egg], ['egg', 0]);
    assert.ok(run(state, 1).includes(keep ? 'keep' : 'change'));
    assert.deepStrictEqual([state.look, state.want.egg, state.said], ['', keep ? 0 : 1, keep ? '' : 'egg1']);
  }
});

test('nothing comes back out of the bowl but by emptying it, which costs time', () => {
  const state = plain({ want: { noodle: 1, onion: 0, egg: 0, chilli: 0, beef: 0, sprout: 0 } });
  run(state, PUT, 'onion');
  assert.deepStrictEqual(run(state, PUT, 'onion'), ['full']);
  assert.strictEqual(state.bowl.onion, 1);
  assert.deepStrictEqual(step(state, 'bin').events, ['bin']);
  assert.ok(Object.values(state.bowl).every(n => n == 0));
  step(state, 'noodle');
  assert.strictEqual(state.bowl.noodle, 0);
  run(state, BIN);
  assert.strictEqual(state.bowl.noodle, 1);
  assert.deepStrictEqual(run(plain(), 1, 'bin'), []);
  const noodles = plain();
  for (let i = 0; i < 4; i++) run(noodles, PUT, 'noodle');
  assert.strictEqual(noodles.bowl.noodle, FULL_BOWL);
});

test('the bowl goes out only when the broth is hot, and a hot bowl is worth less each half second', () => {
  const worth = wait => {
    const state = plain({ want: { noodle: 1, onion: 0, egg: 0, chilli: 0, beef: 0, sprout: 0 } });
    run(state, PUT, 'noodle');
    assert.deepStrictEqual(step(state, 'bowl').events, ['cold']);
    assert.strictEqual(state.gap, 0);
    run(state, 50 + wait - state.age);
    step(state, 'bowl');
    return state.score;
  };
  assert.deepStrictEqual([0, 31, 61, 300].map(worth), [15, 14, 13, 10]);
});

test('three quick taps all land, one after the other', () => {
  const state = plain();
  const puts = ['noodle', 'onion', 'egg'].flatMap(tap => step(state, tap).events);
  assert.deepStrictEqual([puts, state.bowl.noodle, state.bowl.onion, state.bowl.egg], [['put'], 1, 0, 0]);
  assert.deepStrictEqual([coming(state).onion, coming(state).egg], [1, 1]);
  run(state, PUT - 2);
  assert.deepStrictEqual([state.bowl.onion, state.bowl.egg], [1, 0]);
  run(state, PUT);
  assert.deepStrictEqual([state.bowl.noodle, state.bowl.onion, state.bowl.egg], [1, 1, 1]);
});

test('taps made while the hand is busy are kept in order, and none reaches the next guest', () => {
  const state = plain({ want: { noodle: 2, onion: 1, egg: 0, chilli: 0, beef: 0, sprout: 0 } });
  step(state, 'noodle');
  step(state, 'noodle');
  run(state, 60);
  assert.strictEqual(state.bowl.noodle, 2);
  step(state, 'onion');
  step(state, 'bowl');
  step(state, 'chilli');
  run(state, PUT);
  assert.ok(state.gap > 0);
  step(state, 'egg');
  run(state, GAP);
  assert.deepStrictEqual([state.guest, state.gap, state.bowl.egg, state.bowl.chilli, state.score > 0], [2, 0, 0, 0, true]);
});

test('no more taps wait than a whole bowl and its serving', () => {
  const busy = plain({ busy: 500 });
  for (let i = 0; i < 40; i++) step(busy, 'egg');
  assert.strictEqual(busy.next.length, 9);
});

test('a tray that is not out yet does nothing', () => {
  const state = create(1);
  run(state, GAP);
  const shut = TOPPINGS.find(tray => !state.open.includes(tray));
  assert.ok(shut);
  assert.deepStrictEqual(step(state, shut).events, []);
  assert.strictEqual(state.bowl[shut], 0);
});

test('a guest who waits too long leaves, and three lost guests end the round', () => {
  for (const seed of SEEDS) {
    const { state, count } = play(seed, PLAYERS['does nothing']());
    assert.deepStrictEqual([state.ended, state.strikes, count.left, state.score], ['angry', STRIKES, 3, 0]);
  }
  const { state } = play(1, PLAYERS['hears only the first order']());
  assert.strictEqual(state.ended, 'angry');
});

test('reading the eyes beats ignoring them and beats waiting for the last word, and the first order alone never lasts a round', t => {
  const mean = name => {
    const runs = SEEDS.map(seed => play(seed, PLAYERS[name]()));
    const of = pick => runs.reduce((sum, r) => sum + pick(r), 0) / runs.length;
    const out = { wrong: of(r => r.count.wrong ?? 0), left: of(r => r.count.left ?? 0), score: of(r => r.state.score), bins: of(r => r.count.bin ?? 0), guests: of(r => r.state.guest), strikes: of(r => r.state.strikes), angry: of(r => +(r.state.ended == 'angry')) };
    t.diagnostic(`${name}: ${Object.entries(out).map(([key, n]) => `${key} ${n.toFixed(2)}`).join(', ')}`);
    return out;
  };
  const [reads, ignores, waits, deaf] = ['reads the eyes', 'never looks at the eyes', 'waits for the last word', 'hears only the first order'].map(mean);
  assert.ok(reads.score > 1.5 * Math.max(ignores.score, waits.score), `${reads.score}, ${ignores.score}, ${waits.score}`);
  assert.ok(reads.strikes < ignores.strikes / 2, `${reads.strikes}, ${ignores.strikes}`);
  assert.ok(deaf.score < 10 && deaf.angry == 1);
});

test('each new kind of guest comes at its number, with its own habit, and by the seventh all have come', () => {
  for (const seed of SEEDS) {
    const met = [];
    let guest = 0;
    play(seed, PLAYERS['reads the eyes'](), state => {
      if (state.guest == guest || state.gap) return;
      guest = state.guest;
      met.push(structuredClone(state));
    });
    for (const [kind, from] of Object.entries(COMES)) {
      if (met.length >= from) assert.strictEqual(met.findIndex(s => s.kind == kind) + 1, from, `seed ${seed}, ${kind}`);
    }
    for (const { kind, guest, talk, open } of met) {
      assert.strictEqual(open.length, level(guest).trays);
      assert.ok(talk.every(({ tray }) => tray == 'noodle' || open.includes(tray)));
      assert.ok(talk.every((c, i) => c.from > (talk[i - 1]?.at ?? 30) && c.at > c.from));
      if (kind != 'teacher') assert.ok(talk.every(c => !c.keep));
      if (kind == 'child') assert.strictEqual(new Set(talk.map(c => c.tray)).size, 1);
    }
    assert.ok(met.length >= 7, `seed ${seed}: ${met.length} guests`);
  }
});

test('every round ends within 90 seconds, whoever plays, on whole numbers only', () => {
  const whole = (value, path) => {
    if (typeof value == 'number') { if (!Number.isSafeInteger(value) || value < 0) assert.fail(`${path} = ${value}`); }
    else if (value && typeof value == 'object') for (const key in value) whole(value[key], key);
    else if (!['string', 'boolean'].includes(typeof value)) assert.fail(`${path} is ${typeof value}`);
  };
  for (const [name, player] of Object.entries(PLAYERS)) {
    for (const seed of [1, 2, 3, 0, 4294967295]) {
      const { state } = play(seed, player(), now => whole(now, name));
      assert.ok(state.tick <= ROUND && ['closed', 'angry'].includes(state.ended));
      const kept = structuredClone(state);
      assert.deepStrictEqual(step(state, 'noodle'), { ...kept, events: [] });
    }
  }
  assert.strictEqual(create(-1).seed, 4294967295);
});

test('the same seed brings the same guests, however fast the cook is', () => {
  const guests = name => {
    const seen = {};
    play(7, PLAYERS[name](), ({ guest, kind, gap, age, want, talk }) => {
      if (!gap && age == 0) seen[guest] = JSON.stringify([kind, want, talk]);
    });
    return seen;
  };
  const quick = guests('reads the eyes'), slow = guests('waits for the last word');
  assert.ok(Object.keys(slow).length >= 3);
  for (const n in slow) if (quick[n]) assert.strictEqual(quick[n], slow[n]);
  assert.notStrictEqual(quick[1], quick[2]);
});

test('every word a guest can say, every event and every tray has its text in both languages', () => {
  const said = new Set([...TRAYS, ...Object.keys(COMES), 'angry', 'closed', 'wrongChild', 'leftChild']);
  for (const seed of SEEDS) {
    for (const name of ['reads the eyes', 'does nothing']) {
      play(seed, PLAYERS[name](), state => {
        if (state.said) said.add(state.said);
        for (const event of state.events) if (!['put', 'bin', 'change', 'guest'].includes(event)) said.add(event);
      });
    }
  }
  assert.ok(['noodle1', 'noodle3', 'sprout0', 'keep', 'left', 'right'].every(key => said.has(key)));
  for (const lang of ['vi', 'en']) for (const key of said) assert.ok(TEXT[lang][key], `${lang}: ${key}`);
  sameWords(TEXT, 'quan_mi');
});

test('the last change stays said through a false look and everything the cook does, until the bowl is done', () => {
  const talk = [{ at: 20, from: 10, tray: 'egg', to: 1, keep: false }, { at: 40, from: 30, tray: 'onion', to: 1, keep: true }];
  const state = plain({ talk, want: { noodle: 1, onion: 1, egg: 0, chilli: 0, beef: 0, sprout: 0 } });
  run(state, 20);
  for (const tap of ['beef', 'bin', 'noodle', 'onion', 'egg']) {
    run(state, BIN, tap);
    assert.strictEqual(state.said, 'egg1', tap);
  }
  assert.ok(step(state, 'bowl').events.includes('right'));
  assert.strictEqual(state.said, '');
});

test('the taps that wait are counted at once: a full tray takes no more, a shut one nothing, and the bucket empties them too', () => {
  const state = plain({ open: ['onion', 'egg'] });
  for (const tap of ['noodle', 'onion', 'onion', 'beef']) step(state, tap);
  assert.deepStrictEqual([coming(state).noodle, coming(state).onion, coming(state).beef], [1, 1, 0]);
  step(state, 'bin');
  step(state, 'egg');
  const soon = coming(state);
  assert.deepStrictEqual([soon.noodle, soon.onion, soon.egg], [0, 0, 1]);
  run(state, 2 * PUT + BIN);
  assert.deepStrictEqual(state.bowl, soon);
});
