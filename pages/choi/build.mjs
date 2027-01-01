import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { GAMES } from './client/games.js';
import { buildSite } from './site.mjs';

await buildSite({ dir: fileURLToPath(new URL('.', import.meta.url)), out: process.argv[3], games: GAMES, build });
