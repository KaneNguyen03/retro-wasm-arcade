import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { MODES } from './client/modes.js';
import { TEXT } from './client/text.js';

const out = process.argv[3];
const data = JSON.stringify([MODES, TEXT]).replaceAll('<', '\\u003c');
const script = (await readFile(new URL('client/play.js', import.meta.url), 'utf8')).replace('__DATA__', () => data);
const page = (await readFile(new URL('index.template.html', import.meta.url), 'utf8')).replace('__JS__', () => script);

await mkdir(out, { recursive: true });
await writeFile(`${out}/index.html`, page);
