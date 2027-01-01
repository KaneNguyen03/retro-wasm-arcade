import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { TEXT } from './client/text.js';

const own = name => readFile(new URL(name, import.meta.url), 'utf8');
const safe = text => text.replace(/[&<"]/g, c => `&#${c.charCodeAt(0)};`);
const line = (tag, key, attrs = '') => `<${tag}${attrs} data-t="${key}">${safe(TEXT.vi[key])}</${tag}>`;

export async function buildSite({ dir, out, games, build }) {
  const home = join(dir, 'client/games');
  const folders = existsSync(home) ? (await readdir(home, { withFileTypes: true })).filter(e => e.isDirectory()).map(e => e.name) : [];
  const ids = games.map(game => game.id);
  for (const id of ids) if (!folders.includes(id)) throw new Error(`pages/choi: client/games.js lists "${id}", but there is no folder client/games/${id}/`);
  for (const id of folders) if (!ids.includes(id)) throw new Error(`pages/choi: client/games/${id}/ has no entry in client/games.js`);

  const template = await own('page.template.html');
  const write = async (file, title, body, script) => {
    await mkdir(dirname(join(out, file)), { recursive: true });
    await writeFile(join(out, file), template.replace('__TITLE__', () => safe(title)).replace('__BODY__', () => body).replace('__JS__', () => script.replaceAll('</script', '<\\/script')));
  };
  const words = (await own('client/home.js')).replace('__DATA__', () => JSON.stringify(TEXT).replaceAll('<', '\\u003c'));
  await write('index.html', TEXT.vi.title, line('a', 'hub', ' href="../"') + line('h1', 'title') + line('p', 'lead'), words);
  await write('404.html', TEXT.vi.lost, line('h1', 'lost') + line('a', 'back', ' href="/choi/"') + line('a', 'hub', ' href="/"'), words);
  for (const game of games) {
    const { outputFiles: [script] } = await build({
      entryPoints: [join(home, game.id, 'main.js')],
      bundle: true,
      format: 'esm',
      target: 'es2022',
      minify: true,
      write: false,
      nodePaths: [join(dir, 'node_modules')],
    });
    await write(`${game.id}/index.html`, game.vi, '', script.text);
  }
  await writeFile(join(out, 'licences.txt'), `three.js\n\n${await readFile(join(dir, 'node_modules/three/LICENSE'), 'utf8')}`);
}
