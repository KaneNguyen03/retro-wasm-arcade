import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { buildPage } from '../shared/build.mjs';

const [wasm, out] = process.argv.slice(2);
await buildPage({ dir: fileURLToPath(new URL('.', import.meta.url)), wasm, out, build, title: 'Cờ Tỷ Phú: Đặc Nhiệm' });
