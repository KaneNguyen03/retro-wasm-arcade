import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LINK, TEXT } from './client/text.js';
import { TILES, link, words } from './client/tiles.js';

const HOST = 'https://arcade.tropicalphim.com';
const own = name => readFile(new URL(name, import.meta.url), 'utf8');
const safe = text => String(text).replace(/[&<"]/g, c => `&#${c.charCodeAt(0)};`);
const line = (tag, key, attrs = '') => `<${tag}${attrs} data-t="${key}">${safe(TEXT.vi[key])}</${tag}>`;

const tags = (title, how, { image, alt }) => Object.entries({
  'og:title': title,
  'og:description': how,
  'og:type': 'website',
  'og:site_name': 'Neon Arcade',
  'og:locale': 'vi_VN',
  'og:image': image,
  'og:image:type': 'image/jpeg',
  'og:image:width': 1200,
  'og:image:height': 630,
  'og:image:alt': alt,
  'twitter:card': 'summary_large_image',
}).map(([key, value]) => `\n<meta ${key.startsWith('og:') ? 'property' : 'name'}="${key}" content="${safe(value)}">`).join('');

const CSS = `
body { background: #f6ead2; color: #07060c }
body::before { content: ""; display: block; height: 28px; border-bottom: 2.5px solid #07060c; background: repeating-conic-gradient(#e6c9a4 0 25%, #f4e7cf 0 50%) 0 0 / 28px 28px }
main { max-width: 1100px }
h1 { margin: 4px 0 12px }
a.today { display: grid; grid-template-columns: 112px minmax(0, 1fr); align-items: stretch; max-width: 560px; margin: 0 0 14px; padding: 0; border-radius: 14px; background: #ffd76a; overflow: hidden }
a.today:hover { background: #ffe08a }
a.today:active { background: #ecc257 }
.today .cover { display: block; height: 112px; border-right: 2.5px solid #07060c; background: #efe3c6 }
.today img { display: block; width: 100%; height: 100%; object-fit: cover }
.today .text { display: grid; grid-template-rows: auto 1fr auto; align-items: center; padding: 8px 12px }
.today h2, .today .line { margin: 0; font-size: 13px; line-height: 1.35 }
.today .name { font-size: 18px; line-height: 1.2; overflow-wrap: anywhere }
.tiles { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin: 0; padding: 0; list-style: none }
.big { grid-column: span 2 }
a.tile { position: relative; display: grid; align-content: start; height: 100%; min-height: 0; margin: 0; padding: 0; border-radius: 14px; background: #fff7df; overflow: hidden }
a.tile:hover { background: #fffdf2 }
a.tile:active { background: #dccfae }
a.tile:focus-visible, a.today:focus-visible, a.lobby:focus-visible { outline: 3px solid #1f6fb0; outline-offset: 2px }
.tile img { display: block; width: 100%; height: auto; aspect-ratio: 1 / 1; border-bottom: 2.5px solid #07060c; background: #efe3c6 }
.tile .text { display: grid; gap: 5px; padding: 8px 10px 10px }
.tile .name { font-size: 16px; line-height: 1.2; overflow-wrap: anywhere }
.big .name { font-size: 20px }
.tile .how { font-size: 13px; color: #3a3550 }
.tile .marks { display: flex; flex-wrap: wrap; gap: 4px }
.tile .marks i, .tile .best { padding: 1px 7px; border: 1.5px solid #07060c; border-radius: 999px; background: #efe3c6; font-size: 12px; font-style: normal }
.tile .best { justify-self: start; background: #cfe6f5 }
.tile .best[hidden] { display: none }
.tile .fresh { position: absolute; top: 8px; left: 8px; padding: 2px 9px; border: 2.5px solid #07060c; border-radius: 8px; background: #ffd76a; font-size: 13px; font-style: normal }
.more { align-self: start }
.more a.lobby { margin: 0; padding: 8px 16px; line-height: 1.4 }
.more:nth-child(even) { grid-column: 1 / -1 }
@media (min-width: 700px) {
  .tiles { grid-template-columns: repeat(3, minmax(0, 1fr)) }
  .big { grid-row: span 2 }
  .big a.tile { grid-template-rows: minmax(0, 1fr) auto; align-content: stretch }
  .big img { height: 100%; object-fit: cover }
  .more:nth-child(n) { grid-column: auto }
  .more:nth-child(3n + 1) { grid-column: 1 / -1 }
}
@media (min-width: 960px) {
  .tiles { grid-template-columns: repeat(5, minmax(0, 1fr)) }
  .more:nth-child(n) { grid-column: auto }
  .more:nth-child(5n + 3) { grid-column: 1 / -1 }
}
@media (min-width: 640px) and (max-height: 480px) {
  .tiles { grid-template-columns: repeat(4, minmax(0, 1fr)) }
  .big { grid-area: auto }
  .big a.tile { grid-template-rows: none; align-content: start }
  .big img { height: auto; object-fit: fill }
  .more:nth-child(n) { grid-column: auto }
  .more:nth-child(4n + 1) { grid-column: 1 / -1 }
}
`;

const band = `<a class="today" id="today-round"><span class="cover"></span><span class="text">${line('h2', 'today')}<b class="name"></b><span class="line"></span></span></a>`
  + '<noscript><style>a.today { display: none }</style></noscript>';

const card = (tile, first) => {
  const { name, how, marks } = words(tile, 'vi');
  return `<li${first ? ' class="big"' : ''}><a class="tile" id="${safe(tile.id)}" href="${safe(link(tile, 'vi'))}">`
    + `<img src="covers/${safe(tile.id)}.webp" width="480" height="480" alt=""${first ? '' : ' loading="lazy"'} decoding="async">`
    + (first && tile.small ? line('i', 'fresh', ' class="fresh"') : '')
    + `<span class="text"><b class="name">${safe(name)}</b><span class="how">${safe(how)}</span>`
    + `<span class="marks">${marks.map(mark => `<i>${safe(mark)}</i>`).join('')}</span><span class="best" hidden></span></span></a></li>`;
};
export const cards = tiles => tiles.map((tile, i) => card(tile, i == 0)).join('');

const SHARED = /^shared-\w+\.js$/;

async function bundleGames({ dir, out, ids, build }) {
  const main = id => `./client/games/${id}/main.js`;
  const options = { bundle: true, format: 'esm', target: 'es2022', minify: true, write: false, ignoreAnnotations: true, absWorkingDir: resolve(dir), outdir: resolve(out), nodePaths: [join(dir, 'node_modules')] };
  const { metafile } = await build({ ...options, metafile: true, entryPoints: ids.map(main) });
  const common = Object.keys(metafile.inputs).filter(file => !file.startsWith('client/games/')).sort().map(file => resolve(dir, file));
  const entries = {
    name: 'entries',
    setup({ onResolve, onLoad }) {
      onResolve({ filter: /^entry:/ }, ({ path }) => ({ path: path.slice('entry:'.length), namespace: 'entry' }));
      onLoad({ filter: /./, namespace: 'entry' }, ({ path }) => {
        const files = ids.includes(path) ? [...common, main(path)] : common;
        const keep = file => (path == 'shared' && !/[\\/]node_modules[\\/]/.test(file) ? 'export * from' : 'import');
        return { resolveDir: resolve(dir), contents: files.map(file => `${keep(file)} ${JSON.stringify(file)};`).join('\n') };
      });
    },
  };
  const split = async names => {
    const { outputFiles } = await build({ ...options, splitting: true, chunkNames: 'shared-[hash]', plugins: [entries], entryPoints: { shared: 'entry:shared', ...Object.fromEntries(names.map(name => [`${name}/index`, `entry:${name}`])) } });
    const built = new Map(outputFiles.map(file => [relative(resolve(out), file.path), file.text]));
    const shared = [...built.keys()].filter(name => SHARED.test(name));
    if (shared.length != 1) throw new Error(`pages/choi: the games share one file, the build made ${shared.length}: ${shared.join(', ')}`);
    return { name: shared[0], text: built.get(shared[0]), own: id => built.get(`${id}/index.js`) };
  };
  const games = await split(ids), alone = await split(['no-game']);
  if (games.name != alone.name) throw new Error(`pages/choi: a game alone changes the shared file (${alone.name} without the games, ${games.name} with them), so every player would download it again. One of three things does this: the game imports more from a package by itself (let a file in client/ export it); a game passes on a whole module, import * as x, as a value (import its names, or let the module export one object); two files in client/ or the kit export the same name (rename one)`);
  return games;
}

export async function buildSite({ dir, out, games, build }) {
  const home = join(dir, 'client/games');
  const folders = existsSync(home) ? (await readdir(home, { withFileTypes: true })).filter(e => e.isDirectory()).map(e => e.name) : [];
  const ids = games.map(game => game.id);
  for (const id of ids) if (!folders.includes(id)) throw new Error(`pages/choi: client/games.js lists "${id}", but there is no folder client/games/${id}/`);
  for (const id of folders) if (!ids.includes(id)) throw new Error(`pages/choi: client/games/${id}/ has no entry in client/games.js`);

  const template = await own('page.template.html');
  const write = async (file, title, body, script, tagged = '') => {
    await mkdir(dirname(join(out, file)), { recursive: true });
    await writeFile(join(out, file), template.replace('__TITLE__', () => safe(title)).replace('__TAGS__', () => tagged).replace('__BODY__', () => body).replace('__JS__', () => script.replaceAll('</script', '<\\/script')));
  };
  const bundle = async (name, format, target) => (await build({ entryPoints: [fileURLToPath(new URL(`client/${name}`, import.meta.url))], bundle: true, format, target, minify: true, write: false })).outputFiles[0].text;
  const picture = new URL('previews/', import.meta.url);
  const preview = async (id, alt) => {
    const bytes = await readFile(new URL(`${id}.jpg`, picture));
    await mkdir(join(out, 'previews'), { recursive: true });
    await writeFile(join(out, 'previews', `${id}.jpg`), bytes);
    return { image: `${HOST}/choi/previews/${id}.jpg?v=${createHash('sha256').update(bytes).digest('hex').slice(0, 8)}`, alt };
  };
  const common = await preview('choi', LINK.alt);
  const script = await bundle('home.js', 'esm', 'es2022');
  const tiles = `<style>${CSS}</style>` + line('h1', 'title') + band + `<ul class="tiles" role="list">${cards(TILES)}<li class="more">${line('a', 'lobby', ' class="lobby" href="../"')}</li></ul>`;
  await write('index.html', TEXT.vi.title, tiles, script, tags(TEXT.vi.title, LINK.how, common));
  await write('404.html', TEXT.vi.lost, line('h1', 'lost') + line('a', 'back', ' href="/choi/"') + line('a', 'hub', ' href="/"'), script);
  await mkdir(join(out, 'covers'), { recursive: true });
  for (const { id } of TILES) await copyFile(new URL(`covers/${id}.webp`, import.meta.url), join(out, 'covers', `${id}.webp`));
  for (const name of await readdir(out)) if (SHARED.test(name)) await rm(join(out, name));
  if (games.length) {
    const { name, text, own } = await bundleGames({ dir, out, ids, build });
    await writeFile(join(out, name), text);
    const head = `<link rel="modulepreload" href="../${name}"><script>${await bundle('guard.js', 'iife', 'es2017')}</script>`;
    for (const game of games) {
      const shown = game.listed && existsSync(new URL(`${game.id}.jpg`, picture)) ? await preview(game.id, LINK.cover.replace('{}', () => game.vi)) : common;
      await write(`${game.id}/index.html`, game.vi, head, own(game.id), tags(game.vi, game.how.vi, shown));
    }
  }
  await writeFile(join(out, 'licences.txt'), `three.js\n\n${await readFile(join(dir, 'node_modules/three/LICENSE'), 'utf8')}`);
}
