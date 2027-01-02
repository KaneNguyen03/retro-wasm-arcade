import assert from 'node:assert';
import test from 'node:test';
import { online } from '../client/online.js';
import { opened, PACE, record } from '../client/record.js';

const human = { kind: 'human' }, bot = { kind: 'bot' };
const state = (n, steps, chances, more = {}) => ({
  seats: [human, human, bot], result: null, last: null,
  hand: { n, turn: 0, turnLeft: 20_000, turnTotal: 20_000 },
  record: { n, from: [0, 0], steps, chances }, ...more,
});

test('news goes after what is known, the whole record again changes nothing, and another game starts afresh', () => {
  const r = record(() => 0);
  assert.ok(r.take(state(1, [0, 1], [7])));
  assert.ok(r.take(state(1, [], [], { record: { n: 1, from: [2, 1], steps: [0, 65], chances: [9] } })));
  assert.deepStrictEqual([r.steps, r.chances], [[0, 1, 0, 65], [7, 9]]);
  assert.ok(!r.take(state(1, [0, 1, 0, 65], [7, 9])));
  assert.ok(!r.take(state(1, [], [], { record: { n: 1, from: [9, 9], steps: [1], chances: [] } })), 'a gap is never filled in');
  assert.strictEqual(r.steps.length, 4);
  r.take(state(2, [0], [3]));
  assert.deepStrictEqual([r.n, r.steps, r.done], [2, [0], 0]);
});

test('a step the server took for a person is marked, a bot\'s own is not', () => {
  const r = record(() => 0);
  r.take(state(1, [0], [7], { last: { seat: 1, bot: true } }));
  r.take(state(1, [0, 1], [7], { last: { seat: 2, bot: true } }));
  r.take(state(1, [0, 1, 0], [7, 8], { last: { seat: 0, bot: false } }));
  assert.deepStrictEqual([...r.forced], [0]);
});

test('the pace counts from the last step as the server timed it, and from a refusal', () => {
  let now = 5_000;
  const r = record(() => now);
  r.take(state(1, [0], [7], { hand: { n: 1, turn: 0, turnLeft: 19_600, turnTotal: 20_000 } }));
  assert.deepStrictEqual([r.wait(), r.left()], [PACE - 400, 19_600]);
  now += 2_000;
  assert.strictEqual(r.wait(), 0);
  r.refused('too_fast');
  assert.strictEqual(r.wait(), PACE);
});

const table = (r, sent, answers = [], turn = 0, hurry = () => {}) => {
  const X = { step: (c, target, lot, sell) => c + (target == 99 ? 0 : (target + 1) * 64) + sell * 2 ** 18, replay: step => (step == 0 ? 2 : 1) };
  const page = {
    isMe: p => p == 0, check() {}, hurry, late: p => answers.push(['late', p]), showChoice: async () => answers.push('shown'),
    unless: q => q.catch(() => undefined), choose: async () => answers.shift(), end: how => { throw how; },
  };
  return [online({ game: r, send: msg => sent.push(msg), sending() {} })({ rules: { X, dues: () => null }, page }), { turn, card: -1 }];
};
const settled = () => new Promise(go => setImmediate(go));

test('a choice is sent once the pace allows, again after too_fast, and played when the record has it', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 0;
  const r = record(() => now), sent = [];
  const pass = async ms => { now += ms; t.mock.timers.tick(ms); await settled(); };
  r.take(state(1, [0], [7], { hand: { n: 1, turn: 0, turnLeft: 19_000, turnTotal: 20_000 } }));
  const [source, s] = table(r, sent, [[1, 4, 99]]);
  source.roll();
  const choice = source.choice(s, [], 1);
  await settled();
  await pass(PACE - 1_001);
  assert.strictEqual(sent.length, 0, 'within the pace nothing goes out');
  await pass(1);
  const step = { t: 'board', hand: 1, ply: 1, step: 1 + 5 * 64 };
  assert.deepStrictEqual(sent, [step]);
  r.refused('too_fast');
  await settled();
  await pass(1_500);
  assert.deepStrictEqual(sent, [step, step]);
  r.take(state(1, [0, 1 + 5 * 64], [7]));
  assert.deepStrictEqual(await choice, [1, 4, 99, 0]);
  assert.strictEqual(r.behind(), 1);
  source.decide();
  assert.strictEqual(r.behind(), 0);
});

test('a step the server took first is played in place of the answer, and said', async () => {
  const r = record(), sent = [], told = [];
  r.take(state(1, [0], [7], { hand: { n: 1, turn: 0, turnLeft: 0, turnTotal: 20_000 } }));
  const [source, s] = table(r, sent, told);
  source.roll();
  const choice = source.toss(s, 1, () => new Promise((_, stop) => { table.stop = stop; }));
  await settled();
  r.take(state(1, [0, 0], [7, 30], { last: { seat: 0, bot: true } }));
  table.stop(new Error('asked no more'));
  assert.strictEqual(await choice, 30);
  assert.deepStrictEqual([sent, told], [[], [['late', 0]]]);
});

test('the end of the game stops a wait for a step that will not come', async () => {
  const r = record();
  r.take(state(1, [0], [7], { hand: { n: 1, turn: 1, turnLeft: 9_000, turnTotal: 20_000 } }));
  const [source, s] = table(r, [], [], 1);
  source.roll();
  const choice = source.choice(s, [], 1);
  r.take(state(1, [0], [7], { hand: { n: 1, turn: -1, turnLeft: 0, turnTotal: 0 }, result: { winner: 2, how: 5, aborted: null } }));
  await assert.rejects(choice, e => e.winner == 2 && e.how == 5);
});

test('another player’s step is replayed at twice the pace from the first one behind, the player’s own at theirs', async () => {
  const paces = [];
  for (const turn of [1, 0]) {
    const r = record(), [source, s] = table(r, [], [], turn, n => paces.push(n));
    r.take(state(1, [0], [7], { hand: { n: 1, turn, turnLeft: 20_000, turnTotal: 20_000 } }));
    await source.toss(s, 1, async () => {});
  }
  assert.deepStrictEqual(paces, [2, 1]);
});

test('far behind, the steps are played at once', () => {
  const r = record();
  r.take(state(1, [0, 1, 0, 1, 0, 1], [1, 2, 3]));
  const [source] = table(r, []);
  assert.ok(source.skip());
  assert.deepStrictEqual([r.behind(), r.used], [0, 3]);
  assert.ok(!source.skip());
});

test('a step\'s number opens as its choice and its target', () => {
  assert.deepStrictEqual([0, 1, 5 + 64 * 8, 2 + 2 ** 49].map(opened), [{ choice: 0, target: -1 }, { choice: 1, target: -1 }, { choice: 5, target: 7 }, { choice: 2, target: -1 }]);
});
