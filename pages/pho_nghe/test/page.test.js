import assert from 'node:assert';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { LEVELS, openAt, watcher } from '../client/quality.js';
import { craftName, crafts, isPerson, peopleOf, personLine, personName, seatColors } from '../client/names.js';
import { words } from '../client/text.js';
import { wear } from '../client/theme.js';
import * as streetNames from '../client/themes/pho_nghe/names.js';
import { text as streetText } from '../client/themes/pho_nghe/text.js';
import * as rimNames from '../client/themes/vanh_dem/names.js';
import { text as rimText } from '../client/themes/vanh_dem/text.js';

const THEMES = { pho_nghe: { ...streetNames, text: streetText, maps: ['inner', 'outer'] }, vanh_dem: { ...rimNames, text: rimText, maps: ['rim'] } };
const page = file => readFileSync(new URL(file, import.meta.url), 'utf8');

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

test('the folders of themes are the ones tested here, each under its own id and title', () => {
  assert.deepStrictEqual(readdirSync(new URL('../client/themes/', import.meta.url)).sort(), Object.keys(THEMES).sort());
  for (const [id, { text }] of Object.entries(THEMES)) {
    assert.ok(page(`../client/themes/${id}/index.js`).includes(`id: '${id}'`));
    const { title } = JSON.parse(page(`../client/themes/${id}/page.json`));
    assert.deepStrictEqual([text.en.title, text.vi.title], [title, title]);
  }
});

for (const [id, theme] of Object.entries(THEMES)) {
  test(`${id}: every craft has people, both languages, and any four crafts get four colours`, () => {
    wear(theme);
    const all = crafts();
    for (const c of all) {
      assert.ok(peopleOf(c).length > 1 && craftName(c, 'en') && craftName(c, 'vi'));
      for (const who of peopleOf(c)) assert.ok(isPerson(who) && personName(who) && personLine(who, 'en') && personLine(who, 'vi'));
    }
    assert.ok(!isPerson(null) && !isPerson('toString') && !isPerson(`${all[0]}.none`));
    for (let a = 0; a < all.length; a++) for (let b = a + 1; b < all.length; b++) for (let c = b + 1; c < all.length; c++) {
      const d = all.find((_, i) => ![a, b, c].includes(i));
      const colors = seatColors([all[a], all[b], all[c], d].map(x => peopleOf(x)[0]));
      assert.strictEqual(new Set(colors).size, 4);
    }
  });
}

test('Vietnamese and English say the same things, and every theme has every text', () => {
  const shape = (x, at = '') => typeof x == 'object' ? Object.keys(x).sort().flatMap(k => shape(x[k], `${at}.${k}`)) : [`${at}:${typeof x}`];
  const [street, ...others] = Object.values(THEMES).map(({ text, maps }) => {
    const [en, vi] = ['en', 'vi'].map(l => shape(words(text)[l]));
    assert.deepStrictEqual(en, vi);
    for (const m of maps) assert.ok(en.includes(`.${m}:string`));
    return en.filter(k => !maps.some(m => k == `.${m}:string`));
  });
  for (const other of others) assert.deepStrictEqual(other, street);
});

test('the way back to the lobby is in the page before any script runs', () => {
  const html = page('../play.template.html');
  assert.match(html, /<a id="home" href="\.\.\/">[^<]+<\/a>/);
  assert.match(html, /id="lhome" href="\.\.\/"[^>]*>[^<]+<\/a>/);
});
