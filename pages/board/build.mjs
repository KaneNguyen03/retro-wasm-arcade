import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { withHub } from '../shared/build.mjs';
import { MODES } from './client/modes.js';
import { TEXT } from './client/text.js';

const out = process.argv[3];
const data = JSON.stringify([MODES, TEXT]).replaceAll('<', '\\u003c');
const script = (await readFile(new URL('client/play.js', import.meta.url), 'utf8')).replace('__DATA__', () => data);
const safe = text => text.replace(/[&<"]/g, c => `&#${c.charCodeAt(0)};`);
const links = MODES.map(mode => `<li><a class="mode" id="${safe(mode.id)}" href="../${safe(mode.id)}/"><b>${safe(mode.name)}</b><span>${safe(mode.vi)}</span></a></li>`).join('');
const page = (await withHub(await readFile(new URL('index.template.html', import.meta.url), 'utf8'))).replace('__MODES__', () => links).replace('__JS__', () => script);

await mkdir(out, { recursive: true });
await writeFile(`${out}/index.html`, page);
