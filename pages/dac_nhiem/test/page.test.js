import assert from 'node:assert';
import test from 'node:test';
import { craftName, crafts, isPerson, peopleOf, personLine, personName, seatColors } from '../client/names.js';
import { TEXT } from '../client/text.js';

test('every operator has a name and both languages, and four teams get four colours', () => {
  for (const team of crafts) {
    assert.ok(craftName(team, 'en') && craftName(team, 'vi'));
    for (const id of peopleOf(team)) assert.ok(isPerson(id) && personName(id) && personLine(id, 'en') && personLine(id, 'vi'));
  }
  assert.ok(crafts.length >= 4);
  assert.ok(!isPerson(null) && !isPerson('toString') && !isPerson('sea.none'));
  assert.strictEqual(new Set(seatColors(crafts.slice(0, 4).map(team => peopleOf(team)[0]))).size, 4);
});

test('Vietnamese and English say the same things', () => {
  const shape = (x, at = '') => typeof x == 'object' ? Object.keys(x).sort().flatMap(k => shape(x[k], `${at}.${k}`)) : [`${at}:${typeof x}`];
  const [en, vi] = ['en', 'vi'].map(l => shape(TEXT[l]));
  assert.deepStrictEqual(en, vi);
});
