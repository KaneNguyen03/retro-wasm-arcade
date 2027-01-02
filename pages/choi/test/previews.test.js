import assert from 'node:assert';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { GAMES } from '../client/games.js';
import { jpegSize, wrongLinks, wrongPicture } from '../previews.mjs';
import { LINK } from '../client/text.js';
import { TILES } from '../client/tiles.js';
import { buildSite } from '../site.mjs';
import { plain } from './words.js';

const previews = fileURLToPath(new URL('../previews/', import.meta.url));
const wanted = games => [...games.filter(game => game.listed).map(game => `${game.id}.jpg`), 'choi.jpg'];
const missing = games => wanted(games).filter(file => !existsSync(join(previews, file))).map(file => `pages/choi/previews/${file}`);
const ODD = { ...GAMES.find(game => game.listed), vi: 'Mì & "$&" <1>' };
const DRAFT = { ...GAMES[0], id: 'draft', vi: 'Bản "nháp" <1>', listed: false };
const build = async ({ outdir, metafile, entryPoints }) => {
  if (!outdir) return { outputFiles: [{ text: '' }] };
  if (metafile) return { metafile: { inputs: {} } };
  const pages = Object.keys(entryPoints).filter(name => name.endsWith('/index'));
  return { outputFiles: ['shared-A', ...pages].map(name => ({ path: join(outdir, `${name}.js`), text: '' })) };
};
const head = (sizes, pad = 0) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xc0, 0, 17, 8]), Buffer.from(sizes.toReversed().flatMap(n => [n >> 8, n & 255])), Buffer.alloc(pad)]);

const site = run => async () => {
  const dir = mkdtempSync(join(tmpdir(), 'choi-links-')), out = join(dir, 'out'), games = [...GAMES.map(game => (game.id == ODD.id ? ODD : game)), DRAFT];
  try {
    for (const { id } of games) mkdirSync(join(dir, 'client/games', id), { recursive: true });
    mkdirSync(join(dir, 'node_modules/three'), { recursive: true });
    writeFileSync(join(dir, 'node_modules/three/LICENSE'), 'licence');
    await buildSite({ dir, out, games, build });
    await run({ out, games, ids: games.map(game => game.id), read: file => readFileSync(join(out, file), 'utf8'), write: (file, text) => writeFileSync(join(out, file), text) });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};
const said = (html, key) => plain(html.match(new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)">`))?.[1] ?? '');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

test('every listed game and the home page have their own preview', () => {
  assert.deepStrictEqual(missing(GAMES), []);
  assert.deepStrictEqual(missing([...GAMES, { id: 'ghost', listed: true }, DRAFT]), ['pages/choi/previews/ghost.jpg']);
});

test('the folder holds the previews and nothing else, each 1200 by 630, under its limit and recorded by its sha256', () => {
  const { previews: named } = JSON.parse(readFileSync(join(previews, 'manifest.json'), 'utf8'));
  assert.deepStrictEqual(named.map(p => p.file).sort(), wanted(GAMES).sort());
  assert.deepStrictEqual(readdirSync(previews).sort(), [...wanted(GAMES), 'manifest.json'].sort());
  for (const p of named) {
    const bytes = readFileSync(join(previews, p.file));
    assert.ok(p.game && p.commit && p.made && p.from, p.file);
    assert.strictEqual(p.file, `${p.game}.jpg`);
    assert.strictEqual(wrongPicture(bytes), null, p.file);
    assert.deepStrictEqual([p.bytes, p.sha256], [bytes.length, sha256(bytes)], p.file);
  }
});

test('a preview fits the cover it was made from, and the home page names its own eight', () => {
  const { previews: named } = JSON.parse(readFileSync(join(previews, 'manifest.json'), 'utf8'));
  for (const { game, cover } of named.filter(p => p.game != 'choi')) {
    assert.strictEqual(cover, sha256(readFileSync(new URL(`../covers/${game}.webp`, import.meta.url))), `previews/${game}.jpg was made from another cover than covers/${game}.webp: commit both from one artifact`);
  }
  const { covers } = named.find(p => p.game == 'choi');
  assert.deepStrictEqual([covers.length, new Set(covers).size], [8, 8]);
  for (const id of covers) assert.ok(TILES.some(tile => tile.id == id), `choi.jpg shows ${id}, which has no cover`);
});

test('a picture is read for its size, and refused when it is another size, too heavy or no JPEG', () => {
  assert.deepStrictEqual(jpegSize(head([1200, 630])), [1200, 630]);
  assert.strictEqual(wrongPicture(head([1200, 630])), null);
  assert.match(wrongPicture(head([630, 1200])), /630 by 1200/);
  assert.match(wrongPicture(head([1200, 630], 120000)), /over 120000/);
  for (const bytes of [Buffer.alloc(0), Buffer.from('RIFF0000WEBPVP8 '), head([1200, 630]).subarray(0, 12)]) assert.match(wrongPicture(bytes), /no JPEG/);
});

test('every page says its own name, line and picture, and a draft shows the picture of the home page', site(({ out, games, ids, read }) => {
  assert.deepStrictEqual(wrongLinks(out, ids), []);
  const home = read('index.html');
  assert.deepStrictEqual([said(home, 'og:title'), said(home, 'og:description')], ['Trò chơi nhỏ', 'Mỗi trò một hai phút, chạm là chơi, không cần đăng nhập']);
  for (const game of games.filter(one => one.listed)) {
    const page = read(`${game.id}/index.html`);
    assert.deepStrictEqual([said(page, 'og:title'), said(page, 'og:description')], [game.vi, game.how.vi]);
    assert.ok(said(page, 'og:image').startsWith(`https://arcade.tropicalphim.com/choi/previews/${game.id}.jpg?v=`), game.id);
    assert.strictEqual(said(page, 'og:image:alt'), LINK.cover.split('{}').join(game.vi), game.id);
    assert.ok(page.includes('<meta name="robots" content="noindex">'));
  }
  const draft = read('draft/index.html');
  assert.ok(draft.includes('<meta property="og:title" content="Bản &#34;nháp&#34; &#60;1>">'));
  for (const key of ['og:image', 'og:image:alt']) assert.strictEqual(said(draft, key), said(home, key));
  assert.ok(!/(og|twitter):/.test(read('404.html')));
}));

test('a page that names its own address is refused, with og:url or with canonical', site(({ out, ids, read, write }) => {
  const page = `${GAMES[0].id}/index.html`, good = read(page);
  for (const [tag, what] of [['<meta property="og:url" content="https://example.com/">', 'og:url'], ['<link rel="canonical" href="https://example.com/">', 'canonical']]) {
    write(page, good.replace('</head>', `${tag}</head>`));
    assert.deepStrictEqual(wrongLinks(out, ids), [`${page} has ${what}, which would drop the round from a link`]);
  }
  write(page, good);
  write('404.html', read('404.html').replace('</head>', '<link rel="canonical" href="https://example.com/"></head>'));
  assert.deepStrictEqual(wrongLinks(out, ids), ['404.html has canonical']);
}));
