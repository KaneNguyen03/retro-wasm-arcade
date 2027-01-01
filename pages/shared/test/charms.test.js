import assert from 'node:assert';
import test from 'node:test';
import { CHARM_ART, DUEL, charmIcon, duelStep, pickOfKey } from '../client/charms.js';
import { TEXT } from '../client/text.js';

test('a duel is the step the rules record: choice 6, the challenger in bits 6 to 11, the owner in 12 to 17', () => {
  assert.strictEqual(DUEL, 6);
  assert.deepStrictEqual([duelStep(1, 1), duelStep(3, 1), duelStep(2, 3)], [4166, 4294, 12422]);
  for (let mine = 1; mine <= 3; mine++) for (let theirs = 1; theirs <= 3; theirs++) {
    const n = duelStep(mine, theirs);
    assert.deepStrictEqual([n & 63, n >> 6 & 63, n >> 12 & 63, n >> 18], [6, mine, theirs, 0]);
  }
});

test('the keys 1, 2 and 3 pick a move and no other key does', () => {
  assert.deepStrictEqual(['1', '2', '3', '0', '4', '', 'Enter', '12', 'a'].map(key => pickOfKey({ key })), [1, 2, 3, 0, 0, 0, 0, 0, 0]);
  for (const held of ['ctrlKey', 'metaKey', 'altKey']) assert.strictEqual(pickOfKey({ key: '1', [held]: true }), 0, held);
  assert.strictEqual(pickOfKey({ key: '2', shiftKey: true }), 2);
});

test('five charms, each with a picture of its own and a name in both languages, and three moves', () => {
  assert.strictEqual(new Set(CHARM_ART).size, 5);
  for (const c of [0, 1, 2, 3, 4]) assert.match(charmIcon(c), /^<svg viewBox="0 0 16 16" aria-hidden="true"><(path|ellipse|circle) /);
  for (const lang of ['en', 'vi']) {
    const T = TEXT[lang];
    assert.strictEqual(new Set(T.charmNames).size, 5, lang);
    for (const list of [T.moves, T.moveNotes]) assert.ok(list.length == 3 && new Set(list).size == 3 && list.every(Boolean), lang);
    assert.strictEqual(T.duelby.length, 3, lang);
    for (const key of ['duel', 'duelnote', 'duelpick', 'duelwith', 'duelsub', 'duelback', 'duelfree', 'duelshort', 'dueldead', 'charmof']) assert.ok(T[key], `${lang}.${key}`);
    for (const key of ['charm', 'duelwon', 'duellost']) assert.strictEqual(typeof T.l[key], 'function', `${lang}.l.${key}`);
  }
});
