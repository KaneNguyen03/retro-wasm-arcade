import assert from 'node:assert';
import test from 'node:test';
import { dareText, dayOf, gameOfDay, hash, readDare, roundOfDay } from '../client/daily.js';
import { GAMES } from '../client/games.js';

const DAYS = Array.from({ length: 400 }, (_, i) => 20450 + i);
const LISTED = GAMES.filter(game => game.listed).map(game => game.id);

test('a day begins at midnight in Vietnam', () => {
  const midnight = Date.UTC(2027, 0, 1, 17);
  assert.deepStrictEqual([dayOf(0), dayOf(midnight - 1), dayOf(midnight), dayOf(midnight + 86399999), dayOf(midnight + 86400000)], [0, 20819, 20820, 20820, 20821]);
});

test('the hash and the rounds of a day are pinned, whole numbers below 2^32, and differ by game and by day', () => {
  assert.deepStrictEqual([hash(''), hash('a'), hash('cau_bay 20820')], [2625274932, 2670119670, 1775830856]);
  const seeds = LISTED.flatMap(id => DAYS.map(day => roundOfDay(id, day)));
  assert.ok(seeds.every(({ seed, round }) => Number.isInteger(seed) && seed >= 0 && seed < 2 ** 32 && round == 2));
  assert.ok(new Set(seeds.map(one => one.seed)).size > seeds.length - 3);
});

test('every link the page makes is one it reads', () => {
  for (const one of [{ seed: 0, round: 1, score: 1 }, { seed: 2 ** 32 - 1, round: 999, score: 9999999 }]) assert.deepStrictEqual(readDare(dareText(one, one.score)), one);
  for (const text of [null, undefined, '', '1.1', '1.1.1.1', '1.1.1\n']) assert.strictEqual(readDare(text), null);
});

test('the game of the day over 400 days: no game twice in a row, every game has its turn, the order of the list does not matter', () => {
  const picks = DAYS.map(day => gameOfDay(LISTED, day));
  assert.ok(picks.every((id, i) => id != picks[i + 1]));
  assert.deepStrictEqual([...new Set(picks)].sort(), [...LISTED].sort());
  assert.deepStrictEqual(DAYS.map(day => gameOfDay(LISTED.toReversed(), day)), picks);
});

test('a new game, at any place of the list, changes a day only by being chosen', () => {
  const picks = DAYS.map(day => gameOfDay(LISTED, day));
  let chosen = 0;
  for (let place = 0; place <= LISTED.length; place++) {
    const more = LISTED.toSpliced(place, 0, `new_game_${'abcdefghijklmnopqrstuvwxyz'[place % 26]}`);
    for (const [i, day] of DAYS.entries()) {
      const id = gameOfDay(more, day);
      if (id == more[place]) chosen += 1;
      else assert.strictEqual(id, picks[i], `${more[place]} on ${day}`);
    }
  }
  assert.ok(chosen > 0);
});

test('the real list has games for even and for odd days, and a list with one kind still has a game every day', () => {
  const kinds = LISTED.map(id => hash(`hom_nay ${id}`) % 2);
  assert.deepStrictEqual([...new Set(kinds)].sort(), [0, 1]);
  const even = LISTED.filter((_, i) => kinds[i] == 0);
  assert.ok(DAYS.every(day => even.includes(gameOfDay(even, day))));
});
