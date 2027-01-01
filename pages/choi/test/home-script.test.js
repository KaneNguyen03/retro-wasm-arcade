import assert from 'node:assert';
import test from 'node:test';
import { TEXT } from '../client/text.js';
import { TILES, link, words } from '../client/tiles.js';

const KEY = 'retro-wasm-arcade:choi.';
const node = () => ({ textContent: '', hidden: true, href: '', dataset: {} });

function page(search, storage) {
  const cards = new Map(TILES.map(tile => [tile.id, { ...node(), name: node(), how: node(), best: node(), marks: [node(), node(), node()] }]));
  const title = { ...node(), textContent: 'before', dataset: { t: 'title' } }, lobby = { ...node(), dataset: { t: 'lobby' } };
  for (const card of cards.values()) {
    card.querySelector = what => ({ '.name': card.name, '.how': card.how, '.best': card.best })[what];
    card.querySelectorAll = what => (what == '.marks i' ? card.marks : []);
  }
  const shown = {};
  globalThis.location = { search };
  globalThis.localStorage = storage;
  globalThis.addEventListener = (type, run) => { shown[type] = run; };
  globalThis.document = {
    documentElement: {},
    title: '',
    querySelectorAll: what => (what == '[data-t]' ? [title, lobby] : []),
    querySelector: what => (what == 'h1' ? title : null),
    getElementById: id => cards.get(id) ?? null,
  };
  return { cards, title, lobby, shown };
}

const shelf = start => {
  const kept = new Map(Object.entries(start));
  return { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, String(value)), kept };
};
const small = TILES.find(tile => tile.small);

async function told(lang, seen) {
  assert.deepStrictEqual([document.documentElement.lang, document.title, seen.title.textContent, seen.lobby.textContent], [lang, TEXT[lang].title, TEXT[lang].title, TEXT[lang].lobby]);
  for (const tile of TILES) {
    const card = seen.cards.get(tile.id), { name, how, marks } = words(tile, lang);
    assert.deepStrictEqual([card.href, card.name.textContent, card.how.textContent, card.marks.map(mark => mark.textContent)], [link(tile, lang), name, how, marks], `${tile.id} ${lang}`);
    if (!tile.small) assert.deepStrictEqual([card.best.hidden, card.best.textContent], [true, ''], tile.id);
  }
}

test('the script writes every tile in Vietnamese and shows a stored best score', async () => {
  const seen = page('', shelf({ [`${KEY}${small.id}`]: '{"v":1,"best":198}' }));
  await import('../client/home.js?vi');
  await told('vi', seen);
  assert.deepStrictEqual([seen.cards.get(small.id).best.hidden, seen.cards.get(small.id).best.textContent], [false, TEXT.vi.best.replace('{}', 198)]);
  assert.ok(seen.cards.get(small.id).href.endsWith(`${small.id}/`));
});

test('the script writes every tile in English, passes the language on, and reads the best score again when the page comes back', async () => {
  const storage = shelf({});
  const seen = page('?lang=en', storage);
  await import('../client/home.js?en');
  await told('en', seen);
  const record = seen.cards.get(small.id).best;
  assert.deepStrictEqual([record.hidden, record.textContent, seen.cards.get(small.id).href], [true, '', `${small.id}/?lang=en`]);
  storage.kept.set(`${KEY}${small.id}`, '{"v":1,"best":31}');
  seen.shown.pageshow({ persisted: false });
  assert.strictEqual(record.hidden, true);
  seen.shown.pageshow({ persisted: true });
  assert.deepStrictEqual([record.hidden, record.textContent], [false, TEXT.en.best.replace('{}', 31)]);
  storage.kept.delete(`${KEY}${small.id}`);
  seen.shown.pageshow({ persisted: true });
  assert.deepStrictEqual([record.hidden, record.textContent], [true, '']);
});

test('a broken stored value and a storage that throws show no best score and break nothing', async () => {
  const broken = page('', shelf({ [`${KEY}${small.id}`]: '{"v":1,"best":"198"' }));
  await import('../client/home.js?broken');
  await told('vi', broken);
  assert.strictEqual(broken.cards.get(small.id).best.hidden, true);
  const refused = page('', { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } });
  await import('../client/home.js?refused');
  await told('vi', refused);
  assert.strictEqual(refused.cards.get(small.id).best.hidden, true);
});

test('a page without the tiles, as the 404 page is, gets its words and nothing else', async () => {
  const seen = page('?lang=en', shelf({}));
  document.getElementById = () => null;
  await import('../client/home.js?bare');
  assert.deepStrictEqual([document.title, seen.lobby.textContent, seen.cards.get(small.id).name.textContent], [TEXT.en.title, TEXT.en.lobby, '']);
});
