import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const [wasm, out] = process.argv.slice(2);
const at = path => fileURLToPath(new URL(path, import.meta.url));

const { outputFiles: [script] } = await build({ entryPoints: [at('client/play.js')], bundle: true, format: 'esm', target: 'es2022', minify: true, write: false });
const rules = await readFile(wasm, 'base64');
const page = (await readFile(at('play.template.html'), 'utf8'))
  .replace('__WASM__', () => rules)
  .replace('__JS__', () => script.text.replaceAll('</script', '<\\/script'));

await mkdir(out, { recursive: true });
await writeFile(`${out}/index.html`, page);
await writeFile(`${out}/licences.txt`, `three.js\n\n${await readFile(at('node_modules/three/LICENSE'), 'utf8')}`);
