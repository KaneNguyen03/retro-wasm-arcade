import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { LEVELS, openAt, watcher } from '../client/quality.js';
import { craftName, crafts, isPerson, peopleOf, personLine, personName, seatColors } from '../client/names.js';
import { TEXT } from '../client/text.js';

const run = (watch, ms, frames, drew = true) => { for (let i = 0; i < frames; i++) watch.frame(ms, drew); };

test('a fast device keeps its quality, and one slow frame changes nothing', () => {
  const steps = [], w = watcher(0, n => steps.push(n));
  run(w, 16, 300);
  w.frame(900, true);
  run(w, 16, 300);
  assert.deepStrictEqual(steps, []);
});

test('a slow device steps down one level at a time and stops at the last', () => {
  const steps = [], w = watcher(0, n => steps.push(n));
  run(w, 70, 2000);
  assert.deepStrictEqual(steps, [1, 2]);
  assert.strictEqual(w.level, LEVELS.length - 1);
});

test('a very slow device steps down within seconds, not after two dozen frames', () => {
  const steps = [], w = watcher(0, n => steps.push(n));
  run(w, 400, 8);
  assert.deepStrictEqual(steps, [1]);
});

test('frames that drew nothing and a tab that slept do not count', () => {
  const steps = [], w = watcher(0, n => steps.push(n));
  run(w, 70, 500, false);
  run(w, 60000, 500);
  assert.deepStrictEqual(steps, []);
});

test('a device that was slow opens one level up, without antialiasing', () => {
  assert.deepStrictEqual([null, '0', '1', '2', '9', '-3', 'x'].map(openAt).map(q => [q.level, q.smooth]), [[0, true], [0, true], [0, false], [1, false], [1, false], [0, true], [0, true]]);
});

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
  const html = readFileSync(new URL('../play.template.html', import.meta.url), 'utf8');
  assert.match(html, /<a id="home" href="\.\.\/">[^<]+<\/a>/);
  assert.match(html, /id="lhome" href="\.\.\/"[^>]*>[^<]+<\/a>/);
});
