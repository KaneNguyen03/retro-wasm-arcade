import assert from 'node:assert';
import test from 'node:test';
import { TEXT } from '../client/games/ganh_hang/text.js';
import { AHEAD, CAT, GOODS, GRACE, LIMIT, NEW, ROOM, ROUND, SLOPE, SPILLS, WALK, WEIGHT, able, bonus, create, lean, leanAfter, level, patience, rescues, step, turn } from '../client/games/ganh_hang/rules.js';
import { sameWords } from './words.js';

const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);
const THINKS = 45;
const after = (state, side) => Math.abs(leanAfter(state, side));
const open = state => [0, 1].filter(side => able(state, side));
const PLAYERS = {
  level: state => open(state).sort((a, b) => after(state, a) - after(state, b))[0] ?? null,
  blind: state => (able(state, state.invited % 2) ? state.invited % 2 : 1 - state.invited % 2),
  idle: () => null,
};

function play(seed, choose, round = 1, each = () => {}, thinks = THINKS) {
  const state = create(seed, round), taps = [], count = {};
  let ready = 0;
  while (!state.ended) {
    if (state.walk) ready = state.tick + thinks;
    const side = !state.walk && state.tick >= ready ? choose(state) : null;
    if (side !== null) taps.push([state.tick, side]);
    step(state, side);
    for (const event of state.events) count[event] = (count[event] ?? 0) + 1;
    each(state);
  }
  return { state, taps, count };
}

const guest = (over = {}) => ({ id: 0, gives: false, good: 'mango', count: 1, hurry: false, ground: 0, cat: -1, ...over });
const facing = (over = {}, first = {}) => {
  const state = create(1);
  state.queue[0] = guest(first);
  return Object.assign(state, { walk: 0, wait: 200, baskets: [['melon', 'mango'], ['mango', 'mango', 'herb']] }, over);
};

test('a round from a fixed seed replays from its recorded taps to the same end', () => {
  for (const seed of SEEDS.slice(0, 12)) {
    const first = play(seed, PLAYERS.level), taps = new Map(first.taps), again = create(seed);
    while (!again.ended) step(again, taps.get(again.tick) ?? null);
    assert.deepStrictEqual(again, first.state);
    assert.ok(first.state.score > 0 && first.state.tick <= ROUND);
  }
  assert.notDeepStrictEqual(create(1).queue, create(2).queue);
});

test('two rounds with a fixed row of taps end where they always did, one early and one with every rule of the late rounds', () => {
  const end = (seed, round, every, turns) => {
    const state = create(seed, round);
    for (let n = 0; !state.ended;) step(state, state.tick % every ? null : n++ % turns % 2);
    const { rng, tick, timeLeft, score, sold, spills, baskets, slope, invited, ended } = state;
    return { rng, tick, timeLeft, score, sold, spills, baskets, slope, invited, ended };
  };
  assert.deepStrictEqual(end(7, 1, 50, 3), {
    rng: 808506668, tick: 3051, timeLeft: 1449, score: 95, sold: 25, spills: 3, baskets: [['melon', 'mango'], ['herb']], slope: 2, invited: 53, ended: 'spilt',
  });
  assert.deepStrictEqual(end(30, 9, 130, 7), {
    rng: 360918312, tick: 4413, timeLeft: 87, score: 53, sold: 13, spills: 3, baskets: [['mango', 'mango', 'herb'], ['melon', 'mango']], slope: 2, invited: 37, ended: 'spilt',
  });
});

test('a pair that would tip the pole from either basket becomes one on arrival, and a pair that fits or saves the pole stays', () => {
  const arrives = (baskets, guest) => step(facing({ walk: 1, baskets }, { count: 2, good: 'pineapple', ...guest })).queue[0].count;
  const two = ['pineapple', 'pineapple'];
  assert.strictEqual(arrives([two, two]), 1);
  assert.strictEqual(arrives([two, ['melon']]), 2);
  assert.strictEqual(arrives([[], []], { gives: true }), 1);
  assert.strictEqual(arrives([['melon'], ['herb']], { gives: true }), 2);
  assert.strictEqual(arrives([[...two, 'melon', 'melon'], ['herb']]), 2);
  for (const seed of SEEDS) {
    play(seed, PLAYERS.level, 9, state => {
      const [guest] = state.queue;
      if (!state.events.includes('arrive') || guest.count < 2 || Math.abs(lean(state)) > LIMIT || !open(state).length) return;
      assert.ok(open(state).some(side => after(state, side) <= LIMIT), `seed ${seed}, tick ${state.tick}`);
    });
  }
});

test('choosing the basket well beats tapping blindly, and doing nothing earns nothing', () => {
  const runs = name => SEEDS.map(seed => play(seed, PLAYERS[name]).state), mean = all => all.reduce((sum, { score }) => sum + score, 0) / all.length;
  const good = runs('level'), blind = runs('blind'), idle = runs('idle');
  assert.ok(good.filter(({ ended }) => ended == 'closed').length >= 38);
  assert.ok(blind.filter(({ ended }) => ended == 'spilt').length >= 30);
  assert.ok(mean(good) > 1.7 * mean(blind));
  assert.ok(idle.every(({ score, ended }) => score == 0 && ended == 'closed'));
});

test('a sale takes the good from the tapped basket, and only a level pole earns the bonus', () => {
  const even = step(facing(), 1);
  assert.deepStrictEqual([even.baskets, even.score, even.sold, even.streak], [[['melon', 'mango'], ['mango', 'herb']], 3, 1, 0]);
  const level = step(facing(), 0);
  assert.deepStrictEqual([level.baskets[0], level.score, level.streak, level.events.includes('level')], [['melon'], 5, 1, true]);
  assert.strictEqual(level.walk, WALK);
  assert.strictEqual(level.queue.length, AHEAD);
});

test('a sale that leaves the pole tipped earns nothing, and the bonus grows with the streak up to its top', () => {
  const tipped = step(facing({ baskets: [['melon', 'melon'], ['mango']] }), 1);
  assert.deepStrictEqual([tipped.events.includes('unpaid'), tipped.score, tipped.sold], [true, 0, 1]);
  assert.deepStrictEqual([0, 1, 4, 5, 9].map(streak => bonus({ streak })), [0, 2, 8, 10, 10]);
});

test('hammering both sides earns less than thinking before each tap', () => {
  const middle = all => all.map(({ score }) => score).sort((a, b) => a - b)[all.length >> 1];
  const thinks = middle(SEEDS.map(seed => play(seed, PLAYERS.level).state));
  for (const every of [8, 21, 35]) {
    const hammered = SEEDS.map(seed => {
      const state = create(seed);
      for (let n = 0; !state.ended;) step(state, state.tick % every ? null : n++ % 2);
      return state;
    });
    assert.ok(middle(hammered) < thinks, `a tap every ${every} ticks`);
  }
});

test('a basket without the good, or a full one, keeps the guest waiting', () => {
  const lacks = step(facing({}, { good: 'melon' }), 1);
  assert.deepStrictEqual([lacks.events, lacks.walk, lacks.score], [['lacks'], 0, 0]);
  const full = Array(ROOM).fill('herb'), packed = step(facing({ baskets: [full, ['mango']] }, { gives: true }), 0);
  assert.deepStrictEqual([packed.events, packed.walk], [['full'], 0]);
  const taken = step(facing({ baskets: [full, ['mango']] }, { gives: true }), 1);
  assert.deepStrictEqual(taken.baskets[1], ['mango', 'mango']);
});

test('a guest nobody can serve walks on at once, and one who waits too long ends the streak', () => {
  const none = step(facing({ streak: 3 }, { good: 'pineapple' }));
  assert.deepStrictEqual([none.events, none.streak], [['none'], 3]);
  const left = step(facing({ streak: 3, wait: 1 }));
  assert.deepStrictEqual([left.events, left.streak], [['left'], 0]);
});

test('two of a kind come from one basket, and a guest in a hurry pays double', () => {
  const two = { count: 2 };
  assert.deepStrictEqual(step(facing({}, two), 0).events, ['lacks']);
  assert.deepStrictEqual(step(facing({}, two), 1).baskets[1], ['herb']);
  assert.strictEqual(step(facing({}, { hurry: true }), 1).score, 6);
  assert.ok(patience(5, true) < patience(5, false) && patience(40, true) >= 72);
});

test('a pole tipped for too long loses the heaviest good of the low side; levelled in time it loses nothing', () => {
  const tipped = facing({ baskets: [['melon', 'mango', 'herb'], []], wait: 9000 });
  for (let i = 1; i < GRACE; i++) step(tipped);
  assert.strictEqual(tipped.spills, 0);
  step(tipped);
  assert.deepStrictEqual([tipped.spills, tipped.baskets[0], tipped.moved.good], [1, ['mango', 'herb'], 'melon']);

  const saved = facing({ baskets: [['melon', 'mango'], []], wait: 9000 });
  for (let i = 1; i < GRACE; i++) step(saved);
  step(saved, 0);
  assert.deepStrictEqual([saved.tipping, saved.spills, Math.abs(lean(saved)) <= LIMIT], [0, 0, true]);
});

test('a tipped pole spills nothing while no tap would lower it', () => {
  const stuck = facing({ baskets: [['mango', 'mango'], ['melon', 'melon', 'herb']], wait: GRACE + 50 }, { good: 'pineapple' });
  stuck.baskets[0].push('pineapple');
  assert.deepStrictEqual([lean(stuck), rescues(stuck)], [2, []]);
  Object.assign(stuck, { slope: SLOPE + 1 });
  for (let i = 0; i < GRACE + 40; i++) step(stuck);
  assert.deepStrictEqual([stuck.spills, stuck.tipping], [0, 1]);
});

test('on a tipped pole a tap that lowers it starts the grace again, and one that makes it worse drops goods at once', () => {
  const tipped = () => facing({ baskets: [['melon', 'melon', 'mango'], ['mango']], tipping: GRACE - 2 });
  const helped = step(tipped(), 0);
  assert.deepStrictEqual([helped.spills, helped.tipping], [0, 1]);
  const worse = step(tipped(), 1);
  assert.deepStrictEqual([worse.spills, worse.moved.what, worse.baskets[0]], [1, 'spill', ['melon', 'mango']]);
});

test('every spill can be avoided: a player who tips the pole on purpose and then always takes the tap that lowers it loses nothing', () => {
  let tipped = 0;
  for (const round of [1, 3, 5, 9]) {
    for (const seed of SEEDS) {
      const { state, count } = play(seed, state => {
        if (state.tipping) return rescues(state).sort((a, b) => after(state, a) - after(state, b))[0] ?? null;
        return open(state).sort((a, b) => after(state, b) - after(state, a))[0] ?? null;
      }, round, state => {
        if (state.events.includes('spill')) assert.fail(`round ${round}, seed ${seed}, tick ${state.tick}`);
      });
      assert.strictEqual(state.spills, 0);
      tipped += count.tipping ?? 0;
    }
  }
  assert.ok(tipped > 1000);
});

test('rounds go on getting harder after the fifth, down to a floor', () => {
  for (let now = 1; now < 10; now++) assert.ok(patience(now + 1, false) < patience(now, false) && patience(now + 1, true) < patience(now, true), `level ${now}`);
  assert.deepStrictEqual([patience(5, false), patience(5, true), patience(60, false), patience(60, true)], [150, 90, 120, 72]);
});

test('a tap kept from the walk is dropped when the pole tips on arrival, and kept when it does not', () => {
  const walking = ground => facing({ walk: 1, baskets: [['mango'], ['melon', 'mango']] }, { ground, good: 'mango' });
  const tips = walking(SLOPE);
  tips.baskets[1] = ['melon', 'herb', 'herb'];
  assert.strictEqual(lean(tips), LIMIT);
  let tap = turn(tips, 0);
  assert.deepStrictEqual([tips.events.includes('tipping'), tap], [true, null]);
  tap = turn(tips, tap);
  assert.deepStrictEqual([tips.spills, tips.sold], [0, 0]);

  const level = walking(0);
  tap = turn(level, 0);
  assert.strictEqual(tap, 0);
  assert.strictEqual(turn(level, tap), null);
  assert.strictEqual(level.sold, 1);
});

test('each guest brings the whole grace, so a slow player can save the pole and still earns in late rounds', () => {
  const next = facing({ walk: 1, tipping: GRACE - 1, baskets: [['melon', 'mango'], []] });
  step(next);
  assert.ok(next.tipping <= 2 && next.spills == 0);
  for (const round of [5, 9, 20]) {
    for (const seed of SEEDS.slice(0, 20)) {
      const { state } = play(seed, state => (state.tipping ? rescues(state)[0] : PLAYERS.level(state)) ?? null, round, () => {}, 100);
      assert.ok(state.spills == 0 && state.score > 0, `round ${round}, seed ${seed}: ${state.spills} spills, ${state.score}`);
    }
  }
});

test('the third spill ends the round', () => {
  const state = facing({ spills: SPILLS - 1, tipping: GRACE - 1, baskets: [['melon', 'mango'], []] });
  assert.strictEqual(step(state).ended, 'spilt');
  const { tick } = state;
  assert.strictEqual(step(state, 0).tick, tick);
});

test('sloping ground and a cat weigh on the pole, but never tip an empty one', () => {
  const state = facing({ baskets: [[], []], walk: 1 }, { ground: SLOPE, cat: 1 });
  step(state);
  assert.strictEqual(lean(state), SLOPE + CAT);
  assert.ok(SLOPE + CAT <= LIMIT && state.events.includes('cat'));
});

test('each new thing comes at its own level, up to the ninth, and the numbers stay whole and within bounds', () => {
  const met = Array.from({ length: 11 }, () => new Set());
  for (const round of [1, 2, 3, 4, 5, 6, 7, 8]) {
    for (const seed of SEEDS.slice(0, 15)) {
      play(seed, PLAYERS.level, round, state => {
        if (!state.events.length) return;
        const guest = state.queue.at(-1), now = level(state);
        for (const [name, here] of Object.entries({ slope: guest.ground, pineapple: guest.good == 'pineapple', cat: guest.cat >= 0, pair: !guest.gives && guest.count > 1, bulk: guest.gives && guest.count > 1, heavy: guest.count > 1 && guest.good == 'pineapple', hurry: guest.hurry })) if (here) met[now].add(name);
        assert.ok(state.baskets.every(basket => basket.length <= ROOM && basket.every(good => GOODS.includes(good))));
        assert.ok(Number.isInteger(state.score) && Number.isInteger(state.wait) && state.queue.length == AHEAD);
      });
    }
  }
  for (const [name, from] of Object.entries(NEW)) for (let now = 1; now <= 10; now++) assert.strictEqual(met[now].has(name), now >= from, `${name} at level ${now}`);
});

test('Vietnamese and English say the same things', () => sameWords(TEXT, 'ganh_hang'));
