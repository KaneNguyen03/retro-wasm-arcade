import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const [wasm, theme, out] = process.argv.slice(2);
const at = path => fileURLToPath(new URL(path, import.meta.url));

const own = file => readFile(at(`client/themes/${theme}/${file}`), 'utf8');
const { title } = JSON.parse(await own('page.json')), style = await own('style.css');
const entry = `import './themes/${theme}/index.js'; import './play.js';`;
const { outputFiles: [script] } = await build({ stdin: { contents: entry, resolveDir: at('client') }, bundle: true, format: 'esm', target: 'es2022', minify: true, write: false });
const rules = await readFile(wasm, 'base64');
const html = (await readFile(at('play.template.html'), 'utf8'))
  .replaceAll('__TITLE__', () => title)
  .replace('__STYLE__', () => style)
  .replace('__WASM__', () => rules)
  .replace('__JS__', () => script.text.replaceAll('</script', '<\\/script'));

await mkdir(out, { recursive: true });
await writeFile(`${out}/index.html`, html);
await writeFile(`${out}/licences.txt`, `three.js\n\n${await readFile(at('node_modules/three/LICENSE'), 'utf8')}`);
