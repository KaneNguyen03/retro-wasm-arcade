import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { craftName, crafts, isPerson, peopleOf, personLine, personName, seatColors } from '../client/names.js';
import { TEXT } from '../client/text.js';

test('every craft has people, both languages, and any four crafts get four colours', () => {
  for (const c of crafts) {
    assert.ok(peopleOf(c).length > 1 && craftName(c, 'en') && craftName(c, 'vi'));
    for (const id of peopleOf(c)) assert.ok(isPerson(id) && personName(id) && personLine(id, 'en') && personLine(id, 'vi'));
  }
  assert.ok(!isPerson(null) && !isPerson('toString') && !isPerson('bake.none'));
  for (let a = 0; a < crafts.length; a++) for (let b = a + 1; b < crafts.length; b++) for (let c = b + 1; c < crafts.length; c++) {
    const d = crafts.find((_, i) => ![a, b, c].includes(i));
    const colors = seatColors([crafts[a], crafts[b], crafts[c], d].map(x => peopleOf(x)[0]));
    assert.strictEqual(new Set(colors).size, 4);
  }
});

test('Vietnamese and English say the same things', () => {
  const shape = (x, at = '') => typeof x == 'object' ? Object.keys(x).sort().flatMap(k => shape(x[k], `${at}.${k}`)) : [`${at}:${typeof x}`];
  const [en, vi] = ['en', 'vi'].map(l => shape(TEXT[l]));
  assert.deepStrictEqual(en, vi);
});

test('the way back to the lobby is in the page before any script runs', () => {
  const html = readFileSync(new URL('../../shared/play.template.html', import.meta.url), 'utf8');
  assert.match(html, /<a id="home" href="\.\.\/">[^<]+<\/a>/);
  assert.match(html, /id="lhome" href="\.\.\/"[^>]*>[^<]+<\/a>/);
});
