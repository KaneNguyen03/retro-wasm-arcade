import assert from 'node:assert';
import test from 'node:test';
import { DUSK, PLOTS, SIDE, THINK, choose, create, level, moves, near, owner, plan, step, weigh } from '../client/games/rai_thoc/rules.js';
import { TEXT } from '../client/games/rai_thoc/text.js';
import { sameWords } from './words.js';

const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);
const ROUNDS = [1, 2, 3, 4, 5, 9];
const GREEDY = 3;

const sum = list => list.reduce((a, b) => a + b, 0);
const total = state => sum(state.plots) + sum(state.barn) + state.eaten + state.hand;
const thinking = state => state.beat.kind == 'think' && !state.ended;
const first = state => moves(state)[0];
const wild = state => moves(state)[(state.tick * 7 + state.turns) % moves(state).length];
const keen = state => choose({ ...structuredClone(state), round: GREEDY });
const best = (state, seen) => {
  const worth = weigh(seen, true);
  return moves(state)[worth.indexOf(Math.max(...worth))];
};
const wary = state => best(state, state);
const blind = state => best(state, { ...state, birds: [] });

function play(seed, { round = 1, two = true, seats = [keen, keen], each = () => {} } = {}) {
  const state = create(seed, round, two), made = [], events = {};
  while (!state.ended) {
    const mine = thinking(state) && (two || state.turn == 0);
    const move = mine ? seats[state.turn](state) : null;
    if (move) made.push([state.tick, move]);
    step(state, move);
    if (state.event) events[state.event] = (events[state.event] ?? 0) + 1;
    each(state);
  }
  return { state, made, events };
}

const field = (plots, { birds = [{ at: 9, way: 1 }], steps = 2, turn = 0, scare = -1, chick = false, barn = [0, 0] } = {}) => Object.assign(create(1, 1, true), { plots: [...plots], birds, steps, turn, scare, chick, barn: [...barn] });
const told = beats => beats.map(({ kind, at, n }) => [kind, at, ...(n ? [n] : [])].join(' '));
function sow(state, from, way) {
  const beats = told(plan(state, { from, way })), turns = state.turns;
  step(state, { from, way });
  while (!state.ended && state.turns == turns) step(state);
  return beats;
}

test('a full round from a fixed seed replays to the same end from its recorded moves', () => {
  const { state, made, events } = play(7, { round: 5 });
  const again = create(7, 5, true);
  const list = [...made];
  while (!again.ended) step(again, list[0]?.[0] == again.tick ? list.shift()[1] : null);
  assert.deepStrictEqual(again, state);
  assert.strictEqual(list.length, 0);
  assert.ok(made.length > 4 && events.drop && events.fed && events.eat && events.reap, JSON.stringify(events));
  assert.notDeepStrictEqual(play(8, { round: 5 }).made, made);
  assert.deepStrictEqual([THINK, DUSK], [1800, 24]);
  assert.deepStrictEqual([state.ended, state.turns, state.barn, state.eaten], ['bare', 7, [15, 1], 24]);
});

test('a round against the bot replays too, and the bot only sows from its own side', () => {
  for (const seed of SEEDS.slice(0, 10)) {
    const one = play(seed, { two: false, seats: [wild], round: 4 }), list = [...one.made], again = create(seed, 4, false);
    while (!again.ended) {
      step(again, list[0]?.[0] == again.tick ? list.shift()[1] : null);
      if (again.beat.kind == 'lift') assert.strictEqual(owner(again.beat.at), again.turn);
    }
    assert.deepStrictEqual(again, one.state);
  }
});

test('every round ends by dusk or with a bare side, no grain is made or lost, and a bird never stands on grain', () => {
  for (const round of ROUNDS) {
    for (const seed of SEEDS) {
      let all = null;
      const { state } = play(seed, {
        round,
        seats: [wild, first],
        each: now => {
          all ??= total(now);
          assert.strictEqual(total(now), all);
          assert.ok(now.plots.every(n => n >= 0) && now.barn.every(n => n >= 0) && now.hand >= 0);
          if (thinking(now)) for (const bird of now.birds) assert.strictEqual(now.plots[bird.at], 0);
          if (thinking(now)) assert.ok(now.birds.every(b => b.at != now.scare) && new Set(now.birds.map(b => b.at)).size == now.birds.length);
        },
      });
      assert.ok(['bare', 'dusk'].includes(state.ended) && state.turns <= DUSK);
      assert.strictEqual(state.score, state.barn[0]);
      assert.strictEqual(state.winner, Math.sign(state.barn[1] - state.barn[0]) == 0 ? -1 : +(state.barn[1] > state.barn[0]));
    }
  }
});

test('the hen walks the way the grain was sown and eats the whole plot where she stops', () => {
  const plots = [0, 0, 1, 0, 0, 3, 4, 5, 6, 0];
  const right = field(plots), left = field(plots);
  assert.deepStrictEqual(sow(right, 2, 1), ['lift 2', 'drop 3', 'reap 5 3', 'walk 0', 'walk 1']);
  assert.deepStrictEqual(sow(left, 2, -1), ['lift 2', 'drop 1', 'walk 8', 'walk 7', 'eat 7 5']);
  assert.deepStrictEqual([right.eaten, right.barn, left.eaten, left.barn], [0, [3, 0], 5, [0, 0]]);
  assert.deepStrictEqual([right.birds[0].at, left.birds[0].at, left.plots[7]], [1, 7, 0]);
});

test('a grain that falls on the hen is eaten and keeps her where she is', () => {
  const state = field([2, 1, 1, 1, 1, 1, 1, 1, 1, 0]);
  assert.deepStrictEqual(sow(state, 0, -1), ['lift 0', 'drop 9', 'drop 8']);
  assert.deepStrictEqual([state.birds[0].at, state.eaten, state.plots[8], state.plots[9]], [9, 1, 2, 0]);
});

test('the plot under the hen is empty, so it opens the harvest behind her, and harvests chain over empty plots', () => {
  const behindHer = field([1, 1, 0, 2, 0, 0, 0, 0, 0, 0], { birds: [{ at: 2, way: 1 }] });
  assert.deepStrictEqual(sow(behindHer, 0, 1).slice(0, 3), ['lift 0', 'drop 1', 'reap 3 2']);
  const without = field([1, 1, 1, 2, 0, 0, 0, 0, 0, 0], { birds: [{ at: 8, way: 1 }] });
  assert.ok(!sow(without, 0, 1).some(beat => beat.startsWith('reap')));
  const chain = field([1, 1, 0, 2, 0, 4, 0, 1, 1, 0], { birds: [{ at: 9, way: 1 }] });
  assert.deepStrictEqual(sow(chain, 0, 1).slice(2, 5), ['reap 3 2', 'reap 5 4', 'reap 7 1']);
  assert.deepStrictEqual(chain.barn, [7, 0]);
});

test('the chick pecks one grain behind her, she steps past the scarecrow, and the rooster walks the other way', () => {
  const plots = [1, 1, 1, 1, 1, 1, 5, 5, 5, 0];
  assert.deepStrictEqual(sow(field(plots, { chick: true }), 2, -1), ['lift 2', 'drop 1', 'walk 8', 'walk 7', 'eat 7 5', 'peck 8 1']);
  assert.deepStrictEqual(sow(field(plots, { scare: 7 }), 2, -1), ['lift 2', 'drop 1', 'walk 8', 'walk 7', 'walk 6', 'eat 6 5']);
  const both = field([1, 1, 3, 1, 1, 1, 5, 5, 5, 0], { birds: [{ at: 9, way: 1 }, { at: 6, way: -1 }] });
  both.plots[6] = 0;
  assert.deepStrictEqual(sow(both, 4, -1).filter(beat => /walk|eat/.test(beat)), ['walk 8', 'walk 7', 'eat 7 5', 'walk 7', 'walk 8', 'eat 8 5']);
});

test('a bare side sows five grains back from its barn, one of them to the hen, or the round ends and each side keeps its field', () => {
  const rich = field([0, 0, 0, 1, 1, 0, 0, 0, 0, 0], { birds: [{ at: 7, way: 1 }], barn: [0, 8] });
  sow(rich, 3, -1);
  while (rich.beat.kind == 'refill') step(rich);
  assert.deepStrictEqual([rich.turn, rich.birds[0].at, rich.barn[1], rich.eaten, rich.plots.slice(SIDE)], [1, 5, 3, 1, [0, 1, 1, 1, 1]]);
  const poor = field([0, 0, 0, 1, 1, 0, 0, 0, 0, 0], { birds: [{ at: 7, way: 1 }], barn: [0, 4] });
  sow(poor, 3, -1);
  assert.deepStrictEqual([poor.ended, poor.barn, poor.winner], ['bare', [2, 4], 1]);
});

test('thinking too long loses the round, and a move from the other side or an empty plot is refused', () => {
  const state = create(3, 1, true);
  const bare = state.birds[0].at;
  for (const from of [SIDE, bare]) step(state, { from, way: 1 });
  assert.ok(thinking(state) && state.turns == 0);
  for (let i = 0; i < THINK; i++) step(state);
  assert.deepStrictEqual([state.ended, state.winner, state.tick], ['late', 1, THINK]);
  const kept = structuredClone(state);
  assert.deepStrictEqual(step(state, first(state)), { ...kept, event: '' });
});

test('each of the first five rounds brings something the round before did not have', () => {
  const news = round => {
    const { steps, chick, scare, rooster } = level(round);
    return JSON.stringify({ steps, chick, scare, rooster });
  };
  assert.strictEqual(new Set([1, 2, 3, 4, 5].map(news)).size, 5);
  for (const seed of SEEDS) {
    const state = create(seed, 5);
    assert.deepStrictEqual([state.birds.length, state.chick, state.scare >= 0], [2, true, true]);
    assert.ok([1, 2, 3].includes(state.steps));
    assert.strictEqual(create(seed, 1).steps, 2);
  }
  assert.ok(level(5).sow < level(1).sow);
  assert.deepStrictEqual([1, 2, 3, 4, 9].map(round => level(round).slips), [50, 40, 30, 20, 20]);
  assert.deepStrictEqual([1, 2, 3, 4, 5].map(round => create(1, round).turn), [0, 1, 0, 1, 0]);
});

test('the hen makes choices: for a player who looks one answer ahead she changes the best move in a quarter of the positions, and minding her wins twice as often as not', (t) => {
  let asked = 0, changed = 0, minded = 0, ignored = 0;
  for (const seed of SEEDS.slice(0, 15)) {
    for (const seat of [0, 1]) {
      const { state } = play(seed, {
        seats: seat ? [blind, wary] : [wary, blind],
        each: now => {
          if (!thinking(now) || now.left != THINK) return;
          const real = weigh(now, true), dream = weigh({ ...now, birds: [] }, true);
          asked += 1;
          changed += real[dream.indexOf(Math.max(...dream))] < Math.max(...real);
        },
      });
      if (state.winner == seat) minded += 1;
      else if (state.winner >= 0) ignored += 1;
    }
  }
  t.diagnostic(`the best move changed in ${changed} of ${asked} positions; minding her won ${minded}, ignoring her won ${ignored}`);
  assert.ok(changed * 4 > asked);
  assert.ok(minded > ignored * 2);
});

test('the bot grows: a keen player beats it often in round 1 and less often in round 4', (t) => {
  const won = round => SEEDS.filter(seed => play(seed, { round, two: false, seats: [keen] }).state.winner == 0).length;
  const [easy, hard] = [won(1), won(4)];
  t.diagnostic(`won ${easy} of ${SEEDS.length} in round 1, ${hard} in round 4`);
  assert.ok(easy > SEEDS.length / 2 && hard < easy);
});

test('the state holds whole numbers in the safe range', () => {
  const whole = (value, path) => {
    if (typeof value == 'number') assert.ok(Number.isSafeInteger(value), `${path} = ${value}`);
    else if (value && typeof value == 'object') for (const key in value) whole(value[key], `${path}.${key}`);
    else assert.ok(['string', 'boolean'].includes(typeof value) || value === null, `${path} is ${typeof value}`);
  };
  for (const seed of [0, 1, -1, 4294967295]) play(seed, { round: 5, each: state => whole(state, 'state') });
  assert.strictEqual(near(0, -1), PLOTS - 1);
});

test('Vietnamese and English say the same things', () => sameWords(TEXT, 'rai_thoc'));
