import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const WIDTH = 1200, HEIGHT = 630, LIMIT = 120000;
const FIXED = {
  'og:type': 'website',
  'og:site_name': 'Neon Arcade',
  'og:locale': 'vi_VN',
  'og:image:type': 'image/jpeg',
  'og:image:width': String(WIDTH),
  'og:image:height': String(HEIGHT),
  'twitter:card': 'summary_large_image',
};
const FREE = ['og:title', 'og:description', 'og:image', 'og:image:alt'];
const ADDRESS = /^https:\/\/[^/]+\/choi\/previews\/([a-z0-9_]+\.jpg)\?v=([0-9a-f]{8})$/;

export function jpegSize(bytes) {
  if (bytes.length < 4 || bytes.readUInt16BE(0) != 0xffd8) return null;
  for (let at = 2; at + 9 <= bytes.length && bytes[at] == 0xff; at += 2 + bytes.readUInt16BE(at + 2)) {
    const kind = bytes[at + 1];
    if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) return [bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5)];
  }
  return null;
}

export function wrongPicture(bytes) {
  const size = jpegSize(bytes);
  if (!size) return 'is no JPEG';
  if (size[0] != WIDTH || size[1] != HEIGHT) return `is ${size.join(' by ')}, not ${WIDTH} by ${HEIGHT}`;
  return bytes.length > LIMIT ? `is ${bytes.length} bytes, over ${LIMIT}` : null;
}

function wrongPage(out, page) {
  const html = readFileSync(join(out, page), 'utf8'), head = html.slice(0, html.indexOf('</head>')), wrong = [];
  const values = key => [...head.matchAll(/<meta (?:property|name)="([^"]+)" content="([^"]*)">/g)].filter(m => m[1] == key).map(m => m[2]);
  for (const key of [...FREE, ...Object.keys(FIXED)]) {
    const found = values(key);
    if (found.length != 1 || !found[0].trim()) wrong.push(`has ${found.length ? 'no single, filled' : 'no'} ${key}`);
    else if (FIXED[key] && found[0] != FIXED[key]) wrong.push(`says ${key} is "${found[0]}", not "${FIXED[key]}"`);
  }
  if (values('robots').join() != 'noindex') wrong.push('has no noindex');
  if (/og:url/i.test(html)) wrong.push('has og:url, which would drop the round from a link');
  if (/\bcanonical\b/i.test(html)) wrong.push('has canonical, which would drop the round from a link');
  const [address = ''] = values('og:image'), [, file, mark] = ADDRESS.exec(address) ?? [];
  if (!address) return wrong;
  if (!file) return [...wrong, `names the picture "${address}", which is no absolute address of choi/previews/<id>.jpg?v=<8 characters>`];
  const at = join(out, 'previews', file);
  if (!existsSync(at)) return [...wrong, `names previews/${file}, which is not in the build`];
  const bytes = readFileSync(at), bad = wrongPicture(bytes);
  if (bad) wrong.push(`names previews/${file}, which ${bad}`);
  if (createHash('sha256').update(bytes).digest('hex').slice(0, 8) != mark) wrong.push(`names previews/${file} with v=${mark}, which is not its sha256`);
  return wrong;
}

export function wrongLinks(out, ids) {
  const wrong = ['index.html', ...ids.map(id => `${id}/index.html`)].flatMap(page => wrongPage(out, page).map(what => `${page} ${what}`));
  const lost = readFileSync(join(out, '404.html'), 'utf8');
  if (/(og|twitter):/.test(lost.split('</head>')[0])) wrong.push('404.html has preview tags');
  if (/\bcanonical\b/i.test(lost)) wrong.push('404.html has canonical');
  return wrong;
}
