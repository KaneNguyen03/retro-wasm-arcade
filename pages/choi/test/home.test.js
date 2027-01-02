import assert from 'node:assert';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { GAMES } from '../client/games.js';
import { HUB } from '../client/hub.js';
import { TEXT } from '../client/text.js';
import { TILES, link, words } from '../client/tiles.js';
import { buildSite, cards } from '../site.mjs';
import { countable, plain } from './words.js';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const covers = fileURLToPath(new URL('../covers/', import.meta.url));
const source = file => readFileSync(join(root, file), 'utf8');
const LIMIT = 40000, TOTAL = 800000;

test('the tiles are the listed small games first, then the hub games one person can play alone, and no card game', () => {
  assert.deepStrictEqual(TILES.map(tile => tile.id), [...GAMES.filter(game => game.listed).map(game => game.id), ...HUB.map(tile => tile.id)]);
  assert.strictEqual(new Set(TILES.map(tile => tile.id)).size, TILES.length);
  assert.ok(TILES.length >= 6 && TILES[0].small);
  for (const id of ['tien_len', 'poker', 'solitaire', 'xi_dach']) assert.ok(!TILES.some(tile => tile.id == id || tile.href.includes(id)), id);
  for (const tile of TILES) {
    for (const lang of ['vi', 'en']) {
      const { name, how, marks } = words(tile, lang);
      assert.ok(name && how && how.length <= 60 && marks.length == 3 && marks.every(mark => mark && !mark.includes('{}')), `${tile.id} ${lang}`);
    }
    assert.ok(countable(tile.players) && tile.minutes >= 1, tile.id);
  }
});

test('a tile says for how many people its game is: one number, or from one number to another', () => {
  const said = players => ['vi', 'en'].map(lang => words({ ...TILES[0], players }, lang).marks[0]);
  assert.deepStrictEqual([said(1), said(2), said([1, 2])], [['1 người', '1 player'], ['2 người', '2 players'], ['1–2 người', '1–2 players']]);
});

test('a hub tile opens its game by the id the hub knows, under the name and the line the hub shows', () => {
  const list = source('src/games/mod.rs'), strings = source('src/i18n.rs'), hooks = source('web/arcade_hooks.js');
  assert.match(hooks, /if \(key === "game"\) \{\s*return ids\.indexOf\(raw\);/);
  const listed = [...list.matchAll(/Box::new\((\w+)::/g)].map(m => m[1]);
  const pascal = id => id.replace(/(^|_)(\w)/g, (_, __, c) => c.toUpperCase());
  for (const tile of HUB.filter(tile => tile.id != 'board')) {
    assert.strictEqual(tile.href, `../?game=${tile.id}`);
    assert.ok(listed.includes(tile.id), `${tile.id} is not in games::all()`);
    const game = ['', '/mod'].map(tail => join(root, `src/games/${tile.id}${tail}.rs`)).map(file => { try { return readFileSync(file, 'utf8'); } catch { return ''; } }).join('');
    assert.ok(game.includes(`fn id(&self) -> &'static str {\n        "${tile.id}"`), `${tile.id}: its id in src/games`);
    assert.ok(!/fn listed\(&self\)/.test(game), `${tile.id} is not listed in the hub`);
    assert.ok(game && !game.includes('Chrome::Table'), `${tile.id} is a card game`);
    assert.ok(game.includes(`fn title(&self) -> &'static str {\n        "${tile.en}"`) && tile.vi == tile.en, `${tile.id}: its title`);
    assert.ok(strings.includes(`Line${pascal(tile.id)} => "${tile.how.en}", "${tile.how.vi}";`), `${tile.id}: its line`);
  }
  const board = HUB.find(tile => tile.id == 'board');
  assert.ok(strings.includes(`TitleBoard => "${board.en}", "${board.vi}";`) && strings.includes(`LineBoard => "${board.how.en}", "${board.how.vi}";`));
  assert.deepStrictEqual([board.href, link(board, 'en'), link(HUB[0], 'en'), link(TILES[0], 'en')], ['../board/', '../board/?lang=en', '../?game=hook_miner', `${TILES[0].id}/?lang=en`]);
});

test('every tile has its cover and the folder holds nothing else: 480 px square WebP, each under its limit, recorded by its sha256', () => {
  const { covers: named } = JSON.parse(readFileSync(join(covers, 'manifest.json'), 'utf8'));
  assert.deepStrictEqual(named.map(c => c.file).sort(), TILES.map(tile => `${tile.id}.webp`).sort());
  assert.deepStrictEqual(readdirSync(covers).sort(), [...named.map(c => c.file), 'manifest.json'].sort());
  let total = 0;
  for (const c of named) {
    const bytes = readFileSync(join(covers, c.file));
    total += bytes.length;
    assert.ok(c.game && c.commit && c.made && c.from, c.file);
    assert.strictEqual(createHash('sha256').update(bytes).digest('hex'), c.sha256, c.file);
    assert.ok(bytes.length <= LIMIT, `${c.file} is ${bytes.length} bytes`);
    const kind = bytes.toString('latin1', 12, 16);
    assert.ok(bytes.toString('latin1', 0, 4) == 'RIFF' && bytes.toString('latin1', 8, 12) == 'WEBP' && ['VP8 ', 'VP8X'].includes(kind), c.file);
    assert.deepStrictEqual(kind == 'VP8X' ? [1 + bytes.readUIntLE(24, 3), 1 + bytes.readUIntLE(27, 3)] : [bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff], [480, 480], c.file);
    assert.strictEqual(c.bytes, bytes.length, c.file);
  }
  assert.ok(total <= TOTAL, `${total} bytes of covers`);
});

test('the home page reads Vietnamese without a script: one link a tile, fixed picture sizes, lazy below the first', async () => {
  const built = mkdtempSync(join(tmpdir(), 'choi-home-')), dir = mkdtempSync(join(tmpdir(), 'choi-dir-'));
  try {
    mkdirSync(join(dir, 'node_modules/three'), { recursive: true });
    writeFileSync(join(dir, 'node_modules/three/LICENSE'), 'licence');
    await buildSite({ dir, out: built, games: [], build: async () => ({ outputFiles: [{ text: '' }] }) });
    const page = readFileSync(join(built, 'index.html'), 'utf8');
    const tiles = [...page.matchAll(/<li( class="big")?><a class="tile" id="([^"]+)" href="([^"]+)"><img src="covers\/([^"]+)\.webp" width="480" height="480" alt=""( loading="lazy")? decoding="async">/g)];
    assert.deepStrictEqual(tiles.map(m => [m[2], m[3], m[4]]), TILES.map(tile => [tile.id, tile.href, tile.id]));
    assert.deepStrictEqual(tiles.map(m => [Boolean(m[1]), Boolean(m[5])]), TILES.map((_, i) => [i == 0, i > 0]));
    for (const tile of TILES) {
      const { name, how, marks } = words(tile, 'vi');
      for (const text of [name, how, ...marks]) assert.ok(plain(page).includes(`>${text}<`), `${tile.id}: ${text}`);
      assert.deepStrictEqual(readFileSync(join(built, 'covers', `${tile.id}.webp`)), readFileSync(join(covers, `${tile.id}.webp`)));
    }
    assert.ok(page.includes('<ul class="tiles" role="list">') && page.includes('<li class="more"><a class="lobby" href="../"'));
    assert.ok(page.includes(`>${TEXT.vi.fresh}</i>`) && page.includes('<meta name="robots" content="noindex">') && !/<button|onclick/.test(page));
    assert.strictEqual(page.split('<a ').length - 1, TILES.length + 2);
    const band = page.slice(page.indexOf('<a class="today" id="today-round">'), page.indexOf('<ul class="tiles"'));
    assert.ok(band.startsWith('<a class="today" id="today-round"><span class="cover"></span>') && band.includes(`<h2 data-t="today">${TEXT.vi.today}</h2>`));
    assert.ok(band.endsWith('</a><noscript><style>a.today { display: none }</style></noscript>') && !/hidden|class="tile"/.test(band));
    assert.ok(!readFileSync(join(built, '404.html'), 'utf8').includes('today-round'));
    assert.deepStrictEqual(readdirSync(join(built, 'covers')).sort(), TILES.map(tile => `${tile.id}.webp`).sort());
  } finally {
    rmSync(built, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

test('only the first tile carries the mark "Mới", and only when it is a small game', () => {
  const small = id => ({ id, vi: id, en: id, href: `${id}/`, lang: true, small: true, players: 1, minutes: 2, how: { vi: 'x', en: 'x' } });
  const two = cards([small('one'), small('two'), ...TILES.filter(tile => !tile.small)]).split('</li>');
  assert.deepStrictEqual(two.map(item => item.split('class="fresh"').length - 1).filter(Boolean), [1]);
  assert.ok(two[0].includes('id="one"') && two[0].includes(`<i class="fresh" data-t="fresh">${TEXT.vi.fresh}</i>`));
  assert.ok(!cards(TILES.filter(tile => !tile.small)).includes('class="fresh"'));
});
