import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const HOST = ['proto', 'sheet', 'device', 'net', 'tables'].map(name => `arcade_${name}.js`);

/** The hub's own account and table client (web/), which a page loads in place of calling a server itself. Its files register as plugins of the hub's loader, which a page does not have. */
export async function hubClient() {
  const files = await Promise.all(HOST.map(name => readFile(new URL(`../../web/${name}`, import.meta.url), 'utf8')));
  return ['var miniquad_add_plugin = function () {}, dpi_scale = function () { return 1; };', ...files].join('\n');
}

const inline = text => text.replaceAll('</script', '<\\/script');

/** Fills the hub's client into a page's HTML; `smaller` may minify it. */
export async function withHub(html, smaller = text => text) {
  const net = inline(await smaller(await hubClient()));
  return html.replace('__NET__', () => net);
}

export async function buildPage({ dir, wasm, out, build, title }) {
  const at = path => join(dir, path);
  const { outputFiles: [script] } = await build({
    entryPoints: [at('client/play.js')],
    bundle: true,
    external: ['./perf.js'],
    format: 'esm',
    target: 'es2022',
    minify: true,
    write: false,
    nodePaths: [at('node_modules')],
  });
  const rules = await readFile(wasm, 'base64');
  const smaller = async contents => (await build({ stdin: { contents }, minify: true, target: 'es2022', write: false })).outputFiles[0].text;
  const page = (await withHub(await readFile(new URL('play.template.html', import.meta.url), 'utf8'), smaller))
    .replaceAll('__TITLE__', () => title)
    .replace('__WASM__', () => rules)
    .replace('__JS__', () => inline(script.text));

  await mkdir(out, { recursive: true });
  await writeFile(`${out}/index.html`, page);
  await writeFile(`${out}/perf.js`, await smaller(await readFile(new URL('client/perf.js', import.meta.url), 'utf8')));
  await writeFile(`${out}/licences.txt`, `three.js\n\n${await readFile(at('node_modules/three/LICENSE'), 'utf8')}`);
}
