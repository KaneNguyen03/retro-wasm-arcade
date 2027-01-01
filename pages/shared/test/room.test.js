import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { hubClient, withHub } from '../build.mjs';
import { abortKey, whyKey } from '../client/room.js';
import { TEXT } from '../client/text.js';

const config = readFileSync(new URL('../../../server/src/tables/table.ts', import.meta.url), 'utf8');

test('every way a room or a game ends has its own words in both languages', () => {
  const keys = ['rules_changed', 'rules_error', 'abandoned', 'tables_full', 'game_removed', 'too_long'].map(abortKey);
  assert.ok(!keys.includes('eother') && new Set(keys).size == keys.length);
  for (const [, reason] of config.matchAll(/\babort\("(\w+)"\)/g)) assert.notStrictEqual(abortKey(reason), 'eother', reason);
  const codes = ['4001', '4002', '4003', '4004', '4005', '4006', '4007', 'switched_off', 'bad_game', 'unknown_room', 'table_full', 'seat_lost', 'unreachable', 'nonsense', 'toString'].map(whyKey);
  assert.deepStrictEqual(codes.slice(-2), ['eother', 'eother']);
  for (const key of [...keys, ...codes, 'eoldpage']) for (const lang of ['en', 'vi']) assert.ok(TEXT[lang][key]?.length == 2 && TEXT[lang][key].every(Boolean), `${lang} ${key}`);
  for (const lang of ['en', 'vi']) assert.ok(TEXT[lang].how.length == 6 && new Set(TEXT[lang].how).size == 6);
});

const open = async (host, search = '', storage = {}) => {
  const calls = [], list = new Map(Object.entries(storage));
  const element = () => ({ style: {}, appendChild() {}, addEventListener() {} });
  const window = {
    location: { hostname: host, search, origin: `https://${host}`, pathname: '/pho_nghe/' }, history: {}, navigator: {}, crypto,
    localStorage: { getItem: k => list.get(k) ?? null, setItem: (k, v) => list.set(k, v), removeItem: k => list.delete(k) },
    addEventListener() {}, setTimeout, clearTimeout, setInterval, clearInterval, requestAnimationFrame() {}, getComputedStyle: () => ({}), performance,
  };
  const context = { window, document: { readyState: 'complete', body: element(), documentElement: { lang: 'vi' }, createElement: element, addEventListener() {} }, navigator: {}, URLSearchParams, AbortController, TextEncoder, performance, setTimeout, clearTimeout,
    fetch: async (url, { body }) => { calls.push([url, JSON.parse(body)]); return { status: 403, text: async () => '{"error":"x"}' }; } };
  vm.runInNewContext(await hubClient(), context);
  window.ARCADE_PROTO = context.ARCADE_PROTO;
  return { window, calls, list };
};

test('the hub\'s client runs in a page that has no wasm, asks nothing by itself, and has board rooms everywhere but on the live server', async () => {
  const live = await open('arcade.tropicalphim.com'), local = await open('127.0.0.1', '?api=http://127.0.0.1:1');
  assert.deepStrictEqual([live.window.arcadeNet.board, local.window.arcadeNet.board], [false, true]);
  assert.deepStrictEqual([live.calls, local.calls], [[], []]);
});

test('a board room is asked for by its mode and its code, and its seat is kept apart from a card table\'s', async () => {
  const account = JSON.stringify({ id: 'a', key: 'k' }), card = JSON.stringify({ table: 'r-CARD', game: 'poker', at: Date.now() });
  const { window, calls, list } = await open('127.0.0.1', '?api=http://127.0.0.1:1&room=abcdefgh', { 'retro-wasm-arcade:net.account': account, 'retro-wasm-arcade:net.table': card, 'retro-wasm-arcade:profile.nickname': 'Lan' });
  const net = window.arcadeTables;
  net.listen(() => {}, 'Lan');
  assert.deepStrictEqual([net.linked(), net.linked(), net.stored()], ['ABCDEFGH', null, null]);
  for (const [kind, arg, path, body] of [
    [2, 'board:pho_nghe', '/v1/tables/rooms', { room: 'beginner', game: 'board', mode: 'pho_nghe' }],
    [3, 'board:ABCDEFGH', '/v1/tables/join', { code: 'ABCDEFGH', game: 'board' }],
    [4, 'r-ABCDEFGH', '/v1/tables/resume', { table: 'r-ABCDEFGH' }],
  ]) {
    calls.length = 0;
    net.join(kind, arg);
    await new Promise(go => setTimeout(go, 20));
    assert.deepStrictEqual(calls, [[`http://127.0.0.1:1${path}`, { ...body, key: 'k' }]]);
  }
  net.leave();
  assert.strictEqual(list.get('retro-wasm-arcade:net.table'), card);
});

test('the client goes into a page whole, and cannot end its own script tag', async () => {
  const html = await withHub('<script>__NET__</script>', text => `${text}//</script>`);
  assert.strictEqual(html.match(/<\/script/g).length, 1);
  assert.ok(html.includes('window.arcadeTables'));
});
