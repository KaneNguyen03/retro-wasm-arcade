import assert from 'node:assert';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { GAMES } from '../client/games.js';
import { TEXT as tron_ngu_trua } from '../client/games/tron_ngu_trua/text.js';
import { TEXT } from '../client/text.js';
import { buildSite } from '../site.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const untested = (games, dir) => games.map(game => game.id).filter(id => !existsSync(join(dir, `${id}.rules.test.js`)));
const bundler = dir => async ({ entryPoints: [file], bundle, format, nodePaths }) => {
  assert.deepStrictEqual([bundle, format, nodePaths], [true, 'esm', [join(dir, 'node_modules')]]);
  return { outputFiles: [{ text: readFileSync(file, 'utf8') }] };
};
const GAME_TEXT = { tron_ngu_trua };
const DEMO = { id: 'demo', vi: 'Thử <máy>', en: 'Demo', listed: false };

const fixture = (run) => async () => {
  const dir = mkdtempSync(join(tmpdir(), 'choi-'));
  const put = (file, text) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  };
  try {
    put('client/games/demo/main.js', 'document.body.append("demo </script>");\n');
    put('node_modules/three/LICENSE', 'the fixture licence\n');
    put('test/demo.rules.test.js', '');
    await run(dir, join(dir, 'out'));
  } finally {
    rmSync(dir, { recursive: true });
  }
};

test('every small game has an id, a name in both languages and a listed flag', () => {
  assert.strictEqual(new Set(GAMES.map(game => game.id)).size, GAMES.length);
  for (const game of GAMES) {
    assert.match(game.id, /^[a-z_]+$/);
    assert.ok(game.vi && game.en);
    assert.strictEqual(typeof game.listed, 'boolean');
    assert.deepStrictEqual(Object.keys(game).filter(key => key != 'fresh').sort(), ['en', 'how', 'id', 'listed', 'minutes', 'players', 'vi']);
    assert.ok(game.how.vi && game.how.en && Number.isInteger(game.players) && Number.isInteger(game.minutes));
  }
});

test('every small game has its rules test, test/<id>.rules.test.js', fixture((dir) => {
  assert.deepStrictEqual(untested(GAMES, here), []);
  assert.deepStrictEqual(untested([DEMO, { id: 'ghost' }], join(dir, 'test')), ['ghost']);
}));

test('Vietnamese and English say the same things, on the home page and in every game', () => {
  assert.deepStrictEqual(Object.keys(GAME_TEXT), GAMES.map(game => game.id));
  for (const [name, { en, vi }] of Object.entries({ 'the home page': TEXT, ...GAME_TEXT })) {
    assert.deepStrictEqual(Object.keys(en), Object.keys(vi), name);
    for (const key in en) assert.ok(en[key] && vi[key], `${name}: ${key}`);
  }
});

test('the build writes the home page, the 404 page, one page per game and the licence, none of them indexed', fixture(async (dir, out) => {
  await buildSite({ dir, out, games: [DEMO], build: bundler(dir) });
  const pages = ['index.html', '404.html', 'demo/index.html'].map(file => readFileSync(join(out, file), 'utf8'));
  for (const page of pages) {
    assert.ok(page.includes('<meta name="robots" content="noindex">'));
    assert.ok(!/__[A-Z]+__/.test(page));
    assert.strictEqual(page.split('</script>').length, 2);
  }
  const [home, lost, game] = pages;
  assert.ok(home.includes(`>${TEXT.vi.title}</h1>`) && home.includes('class="lobby" href="../"'));
  assert.ok(lost.includes(`<title>${TEXT.vi.lost}</title>`) && lost.includes(`<h1 data-t="lost">${TEXT.vi.lost}</h1>`));
  assert.deepStrictEqual(lost.match(/(?:href|url)[=(][^ >)]+/g), ['url(/fonts/BeVietnamPro-SemiBold.ttf', 'href="/choi/"', 'href="/"']);
  assert.ok(game.includes('<title>Thử &#60;máy></title>') && game.includes('document.body.append("demo <\\/script>");'));
  assert.strictEqual(readFileSync(join(out, 'licences.txt'), 'utf8'), 'three.js\n\nthe fixture licence\n');
}));

test('the build stops when an entry has no folder, or a folder has no entry', fixture(async (dir, out) => {
  await assert.rejects(buildSite({ dir, out, games: [DEMO, { id: 'ghost' }], build: bundler(dir) }), /lists "ghost", but there is no folder client\/games\/ghost\//);
  await assert.rejects(buildSite({ dir, out, games: [], build: bundler(dir) }), /client\/games\/demo\/ has no entry in client\/games\.js/);
  assert.ok(!existsSync(out));
}));
