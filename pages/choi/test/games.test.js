import assert from 'node:assert';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { GAMES } from '../client/games.js';
import { TEXT } from '../client/text.js';
import { WORDS } from '../client/words.js';
import { buildSite } from '../site.mjs';
import { sameWords } from './words.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const whole = n => Number.isInteger(n) && n >= 1;
const countable = players => whole(players) || (Array.isArray(players) && players.length == 2 && players.every(whole) && players[0] < players[1]);
const untested = (games, dir) => games.map(game => game.id).filter(id => !existsSync(join(dir, `${id}.rules.test.js`)));
const USED = ['../shared/client/kit.js', 'client/play.js', 'node_modules/three/build/three.core.js'];
const bundler = (dir, files = ['shared-AAAA1111.js'], alone = files) => async ({ entryPoints, bundle, format, nodePaths, outdir, metafile, splitting, ignoreAnnotations, plugins }) => {
  assert.strictEqual(bundle, true);
  if (!outdir) return { outputFiles: [{ text: readFileSync(entryPoints[0], 'utf8') }] };
  assert.deepStrictEqual([format, nodePaths, ignoreAnnotations], ['esm', [join(dir, 'node_modules')], true]);
  if (metafile) return { metafile: { inputs: Object.fromEntries([...entryPoints.map(file => file.slice(2)), ...USED.toReversed()].map(file => [file, {}])) } };
  assert.ok(splitting);
  let load = null;
  plugins[0].setup({ onResolve() {}, onLoad: (_, run) => { load = run; } });
  const lines = own => USED.map(file => `${file.includes('node_modules') ? 'import' : own} ${JSON.stringify(join(dir, file))};`).join('\n'), common = lines('import');
  assert.strictEqual(load({ path: 'shared' }).contents, lines('export * from'));
  const games = Object.keys(entryPoints).filter(name => !['shared', 'no-game/index'].includes(name));
  if (!games.length) assert.strictEqual(load({ path: 'no-game' }).contents, common);
  for (const name of games) assert.strictEqual(load({ path: dirname(name) }).contents, `${common}\nimport "./client/games/${dirname(name)}/main.js";`);
  return { outputFiles: [
    { path: join(outdir, 'shared.js'), text: '' },
    ...(games.length ? files : alone).map(name => ({ path: join(outdir, name), text: `the shared part ${name}` })),
    ...games.map(name => ({ path: join(outdir, `${name}.js`), text: readFileSync(join(dir, 'client/games', dirname(name), 'main.js'), 'utf8') })),
  ] };
};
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
    assert.deepStrictEqual(Object.keys(game).sort(), ['en', 'how', 'id', 'listed', 'minutes', 'players', 'vi']);
    assert.ok(game.how.vi && game.how.en && countable(game.players) && Number.isInteger(game.minutes));
  }
});

test('the players of a game are a whole number or a rising pair, and nothing else', () => {
  for (const players of [1, 2, [1, 2]]) assert.ok(countable(players), JSON.stringify(players));
  for (const players of [0, -1, 1.5, '1', null, undefined, [], [1], [2, 1], [1, 1], [0, 2], [1, 2, 3], [1, '2'], [1, 2.5]]) assert.ok(!countable(players), JSON.stringify(players));
});

test('every small game has its rules test, test/<id>.rules.test.js', fixture((dir) => {
  assert.deepStrictEqual(untested(GAMES, here), []);
  assert.deepStrictEqual(untested([DEMO, { id: 'ghost' }], join(dir, 'test')), ['ghost']);
}));

test('Vietnamese and English say the same things, on the home page and in every game', () => {
  sameWords(TEXT, 'the home page');
  sameWords(WORDS, 'the shell');
  for (const { id } of GAMES) {
    const rules = readFileSync(join(here, `${id}.rules.test.js`), 'utf8');
    assert.ok(rules.includes(`import { TEXT } from '../client/games/${id}/text.js';`), `${id}: its rules test reads its own words`);
    assert.ok(rules.includes(`sameWords(TEXT, '${id}')`), `${id}: its rules test compares its words`);
  }
  assert.throws(() => sameWords({ en: { a: 'x', b: ['y', 'z'] }, vi: { a: 'x', b: ['y'] } }, 'demo'), /demo: b/);
  assert.throws(() => sameWords({ en: { a: 'x' }, vi: { a: '' } }, 'demo'), /demo: a/);
  assert.throws(() => sameWords({ en: { a: 'x' }, vi: { c: 'x' } }, 'demo'), /demo/);
});

test('the build writes the home page, the 404 page, one page per game and the licence, none of them indexed', fixture(async (dir, out) => {
  await buildSite({ dir, out, games: [DEMO], build: bundler(dir) });
  const pages = ['index.html', '404.html', 'demo/index.html'].map(file => readFileSync(join(out, file), 'utf8'));
  for (const page of pages) {
    assert.ok(page.includes('<meta name="robots" content="noindex">'));
    assert.ok(!/__[A-Z]+__/.test(page));
  }
  const [home, lost, game] = pages;
  assert.deepStrictEqual(pages.map(page => page.split('</script>').length - 1), [1, 1, 2]);
  assert.ok(!home.includes('shared-') && !lost.includes('shared-'));
  assert.ok(game.includes('<main><link rel="modulepreload" href="../shared-AAAA1111.js"><script>') && game.indexOf('unloaded') < game.indexOf('<script type="module">'));
  assert.strictEqual(readFileSync(join(out, 'shared-AAAA1111.js'), 'utf8'), 'the shared part shared-AAAA1111.js');
  assert.ok(home.includes(`>${TEXT.vi.title}</h1>`) && home.includes('class="lobby" href="../"'));
  assert.ok(lost.includes(`<title>${TEXT.vi.lost}</title>`) && lost.includes(`<h1 data-t="lost">${TEXT.vi.lost}</h1>`));
  assert.deepStrictEqual(lost.match(/(?:href|url)[=(][^ >)]+/g), ['url(/fonts/BeVietnamPro-SemiBold.ttf', 'href="/choi/"', 'href="/"']);
  assert.ok(game.includes('<title>Thử &#60;máy></title>') && game.includes('document.body.append("demo <\\/script>");'));
  assert.strictEqual(readFileSync(join(out, 'licences.txt'), 'utf8'), 'three.js\n\nthe fixture licence\n');
}));

test('the games share exactly one file, and a new build takes the old one away', fixture(async (dir, out) => {
  const shared = () => readdirSync(out).filter(name => name.startsWith('shared'));
  await buildSite({ dir, out, games: [DEMO], build: bundler(dir) });
  await buildSite({ dir, out, games: [DEMO], build: bundler(dir, ['shared-BBBB2222.js']) });
  assert.deepStrictEqual(shared(), ['shared-BBBB2222.js']);
  for (const files of [[], ['shared-AAAA1111.js', 'shared-BBBB2222.js']]) {
    await assert.rejects(buildSite({ dir, out, games: [DEMO], build: bundler(dir, files) }), new RegExp(`share one file, the build made ${files.length}`));
  }
}));

test('the build stops when a game alone changes the name of the shared file', fixture(async (dir, out) => {
  await assert.rejects(buildSite({ dir, out, games: [DEMO], build: bundler(dir, ['shared-BBBB2222.js'], ['shared-AAAA1111.js']) }), /a game alone changes the shared file \(shared-AAAA1111\.js without the games, shared-BBBB2222\.js with them\)/);
}));

test('the build stops when an entry has no folder, or a folder has no entry', fixture(async (dir, out) => {
  await assert.rejects(buildSite({ dir, out, games: [DEMO, { id: 'ghost' }], build: bundler(dir) }), /lists "ghost", but there is no folder client\/games\/ghost\//);
  await assert.rejects(buildSite({ dir, out, games: [], build: bundler(dir) }), /client\/games\/demo\/ has no entry in client\/games\.js/);
  assert.ok(!existsSync(out));
}));
