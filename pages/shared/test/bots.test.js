import assert from 'node:assert';
import test from 'node:test';
import { bots } from '../client/bots.js';

class Auto extends Error {}

const table = ({ me, bot = 1, mine, answers = {}, draws }) => {
  const asked = [], left = [...draws];
  const page = {
    isMe: p => p == me,
    check() {},
    unless: (question, then) => question.catch(e => { if (!(e instanceof Auto)) throw e; return then; }),
    choose: async () => { asked.push('choose'); if (mine instanceof Error) throw mine; return mine; },
    showChoice: async (s, L, c) => { asked.push('show ' + c); },
    askPick: async (s, seat) => { asked.push('pick ' + seat); const a = answers[seat]; if (a instanceof Error) throw a; return a; },
    selling: async () => { asked.push('sell'); return 1 << 9; },
  };
  const rules = { X: { bot: () => bot }, dues: (...choice) => { asked.push('dues ' + choice[0]); return null; } };
  const random = n => { asked.push('random ' + n); return left.shift(); };
  return { asked, play: s => bots({ rules, page, random }).choice(s, [], 1) };
};

test('a player who calls a duel sends the move picked, and the bot’s move and the draw come from the random source, in that order', async () => {
  const t = table({ me: 0, mine: [6, 2, 99], draws: [2, 1] });
  assert.deepStrictEqual(await t.play({ turn: 0, duel: 1 }), [6, 2, 3, 1]);
  assert.deepStrictEqual(t.asked, ['choose', 'random 3', 'random 2']);
});

test('a bot that calls a duel against the player shows its choice, then asks the player for a move', async () => {
  const t = table({ me: 1, bot: 6, answers: { 1: 3 }, draws: [0, 0] });
  assert.deepStrictEqual(await t.play({ turn: 0, duel: 1 }), [6, 1, 3, 0]);
  assert.deepStrictEqual(t.asked, ['show 6', 'pick 1', 'random 3', 'random 2']);
});

test('two bots draw both moves: the caller’s first, then the owner’s, then the draw', async () => {
  const t = table({ me: 3, bot: 6, draws: [1, 2, 1] });
  assert.deepStrictEqual(await t.play({ turn: 0, duel: 2 }), [6, 2, 3, 1]);
  assert.deepStrictEqual(t.asked, ['show 6', 'random 3', 'random 3', 'random 2']);
});

test('a player who hands over to the bot in the middle of a duel gets a drawn move', async () => {
  const gone = table({ me: 0, bot: 6, mine: new Auto(), draws: [0, 1, 0] });
  assert.deepStrictEqual(await gone.play({ turn: 0, duel: 1 }), [6, 1, 2, 0]);
  const owner = table({ me: 1, bot: 6, answers: { 1: new Auto() }, draws: [2, 0, 1] });
  assert.deepStrictEqual(await owner.play({ turn: 0, duel: 1 }), [6, 3, 1, 1]);
  assert.deepStrictEqual(owner.asked, ['show 6', 'pick 1', 'random 3', 'random 3', 'random 2']);
});

test('a choice that is no duel asks for the dues and draws nothing', async () => {
  const t = table({ me: 0, mine: [1, 99, 99], draws: [] });
  assert.deepStrictEqual(await t.play({ turn: 0, duel: 1 }), [1, 99, 99, 0]);
  assert.deepStrictEqual(t.asked, ['choose', 'dues 1']);
});
