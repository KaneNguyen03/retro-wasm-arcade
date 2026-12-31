import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function buildPage({ dir, wasm, out, build, title }) {
  const at = path => join(dir, path);
  const { outputFiles: [script] } = await build({
    entryPoints: [at('client/play.js')],
    bundle: true,
    format: 'esm',
    target: 'es2022',
    minify: true,
    write: false,
    nodePaths: [at('node_modules')],
  });
  const rules = await readFile(wasm, 'base64');
  const page = (await readFile(new URL('play.template.html', import.meta.url), 'utf8'))
    .replaceAll('__TITLE__', () => title)
    .replace('__WASM__', () => rules)
    .replace('__JS__', () => script.text.replaceAll('</script', '<\\/script'));

  await mkdir(out, { recursive: true });
  await writeFile(`${out}/index.html`, page);
  await writeFile(`${out}/licences.txt`, `three.js\n\n${await readFile(at('node_modules/three/LICENSE'), 'utf8')}`);
}
