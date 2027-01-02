import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { hubClient, withHub } from '../build.mjs';
import { abortKey, friends, whyKey } from '../client/room.js';
import { TEXT } from '../client/text.js';

const config = readFileSync(new URL('../../../server/src/tables/table.ts', import.meta.url), 'utf8');

test('every way a room or a game ends has its own words in both languages', () => {
  const keys = ['rules_changed', 'rules_error', 'abandoned', 'tables_full', 'game_removed', 'too_long'].map(abortKey);
  assert.ok(!keys.includes('eother') && new Set(keys).size == keys.length);
  for (const [, reason] of config.matchAll(/\babort\("(\w+)"\)/g)) assert.notStrictEqual(abortKey(reason), 'eother', reason);
  const codes = ['4001', '4002', '4003', '4004', '4005', '4006', '4007', 'switched_off', 'bad_game', 'unknown_room', 'table_full', 'seat_lost', 'unreachable', 'nonsense', 'toString'].map(whyKey);
  assert.deepStrictEqual(codes.slice(-2), ['eother', 'eother']);
  for (const key of [...keys, ...codes, 'eoldpage', 'eputout']) for (const lang of ['en', 'vi']) assert.ok(TEXT[lang][key]?.length == 2 && TEXT[lang][key].every(Boolean), `${lang} ${key}`);
  for (const lang of ['en', 'vi']) assert.ok(TEXT[lang].how.length == 6 && new Set(TEXT[lang].how).size == 6);
});

const LIVE = 'https://arcade.tropicalphim.com', LOCAL = 'http://127.0.0.1:1';
const open = async (site, search = '', storage = {}, answer = [403, '{"error":"x"}']) => {
  const calls = [], read = [], list = new Map(Object.entries(storage));
  const element = () => ({ style: {}, appendChild() {}, addEventListener() {} });
  const window = {
    location: { hostname: new URL(site).hostname, search, origin: site, pathname: '/pho_nghe/' }, history: {}, navigator: {}, crypto,
    localStorage: { getItem: k => { read.push(k); return list.get(k) ?? null; }, setItem: (k, v) => list.set(k, v), removeItem: k => list.delete(k) },
    addEventListener() {}, setTimeout, clearTimeout, setInterval, clearInterval, requestAnimationFrame() {}, getComputedStyle: () => ({}), performance,
  };
  const context = { window, document: { readyState: 'complete', body: element(), documentElement: { lang: 'vi' }, createElement: element, addEventListener() {} }, navigator: {}, URLSearchParams, AbortController, TextEncoder, performance, setTimeout, clearTimeout,
    fetch: async (url, { body }) => { calls.push([url, JSON.parse(body)]); return { status: answer[0], text: async () => answer[1] }; } };
  vm.runInNewContext(await hubClient(), context);
  window.ARCADE_PROTO = context.ARCADE_PROTO;
  return { window, calls, list, read };
};

test('the hub\'s client runs in a page that has no wasm, asks nothing by itself, and has board rooms everywhere but on the live server', async () => {
  const live = await open(LIVE), local = await open(LOCAL, '?api=' + LOCAL);
  assert.deepStrictEqual([live.window.arcadeNet.board, local.window.arcadeNet.board], [false, true]);
  assert.deepStrictEqual([live.calls, local.calls, live.read, local.read], [[], [], [], []]);
});

test('a board room is asked for by its mode and its code, and its seat is kept apart from a card table\'s', async () => {
  const account = JSON.stringify({ id: 'a', key: 'k' }), card = JSON.stringify({ table: 'r-CARD', game: 'poker', at: Date.now() });
  const { window, calls, list } = await open(LOCAL, `?api=${LOCAL}&room=abcdefgh`, { 'retro-wasm-arcade:net.account': account, 'retro-wasm-arcade:net.table': card, 'retro-wasm-arcade:profile.nickname': 'Lan' });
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
    assert.deepStrictEqual(calls, [[LOCAL + path, { ...body, key: 'k' }]]);
  }
  net.leave();
  assert.strictEqual(list.get('retro-wasm-arcade:net.table'), card);
});

test('the code sheet refuses a code that is too short with its length, keeps what was typed, and joins with a whole one', async () => {
  const account = { 'retro-wasm-arcade:net.account': JSON.stringify({ id: 'a', key: 'k' }), 'retro-wasm-arcade:profile.nickname': 'Lan' };
  const { window, calls } = await open(LOCAL, '?api=' + LOCAL, account), asked = [], net = window.arcadeTables;
  window.arcadeSheet = { ask: async (title, value, opts) => { asked.push([value, opts.body, opts.check(typed)]); return opts.check(typed) ? null : typed; } };
  const ONLY = 'A code has only A to Z and 2 to 9, without I, L and O.';
  net.listen(() => {}, 'Lan');
  let typed;
  for (typed of ['abc', 'ABCDEFG0', 'ABCDEFGĐ', 'abcd efgh', `${LOCAL}/pho_nghe/?room=bcdefghj`]) {
    net.enterCode(0);
    await new Promise(go => setTimeout(go, 20));
  }
  assert.deepStrictEqual(asked.map(([value, , why]) => [value, why]), [['', 'A code has 8 characters, this has 3.'], ['abc', ONLY], ['ABCDEFG0', ONLY], ['ABCDEFGĐ', ''], ['abcd efgh', '']]);
  assert.match(asked[0][1], /8 letters and digits/);
  assert.deepStrictEqual(calls.map(([, body]) => body.code), ['ABCDEFGH', 'BCDEFGHJ']);
});

test('a name typed on the page is not asked for again; with none the sheet asks, and says nothing of a profile', async () => {
  for (const [name, sheets] of [['Lan', 0], ['', 1]]) {
    const { window, list, calls } = await open(LOCAL, '?api=' + LOCAL, { 'retro-wasm-arcade:net.account': JSON.stringify({ id: 'a', key: 'k' }) }, [200, '{}']), asked = [];
    window.arcadeSheet = { ask: async (title, value, opts) => { asked.push(opts.body); return null; } };
    window.arcadeTables.listen(() => {}, name);
    window.arcadeTables.join(2, 'board:pho_nghe');
    await new Promise(go => setTimeout(go, 20));
    assert.deepStrictEqual([asked.length, list.get('retro-wasm-arcade:profile.nickname'), calls.length > 0], [sheets, name || undefined, !!name]);
    assert.ok(!asked.some(body => /Profile|Hồ sơ/.test(body)));
  }
});

test('on an invite link a name kept by the page is only offered: nothing is saved or sent before the sheet takes it', async () => {
  const nickname = 'retro-wasm-arcade:profile.nickname';
  const { window, list, calls } = await open(LOCAL, `?api=${LOCAL}&room=ABCDEFGH`, { 'retro-wasm-arcade:net.account': JSON.stringify({ id: 'a', key: 'k' }) }, [200, '{}']);
  let press, offered;
  window.arcadeSheet = { ask: (title, value, opts) => { offered = value; return new Promise(go => { press = async () => { await opts.check(value); go(value); }; }); } };
  window.arcadeTables.listen(() => {}, 'Lan', true);
  window.arcadeTables.join(3, 'board:ABCDEFGH');
  await new Promise(go => setTimeout(go, 20));
  assert.deepStrictEqual([offered, list.has(nickname), calls.length], ['Lan', false, 0]);
  await press();
  await new Promise(go => setTimeout(go, 20));
  assert.deepStrictEqual([list.get(nickname), calls.length > 0], ['Lan', true]);
});

test('the room asks for the name on an invite link, and not when the player opens a room', () => {
  const asked = [];
  const heard = act => opened('', act, { linked: act ? null : 'ABCDEFGH', listened: (...a) => asked.push(a.at(2) ?? false) });
  heard();
  assert.ok(asked.includes(true));
  asked.length = 0;
  heard(() => {});
  assert.ok(asked.length && !asked.includes(true));
});

test('the client goes into a page whole, and cannot end its own script tag', async () => {
  const html = await withHub('<script>__NET__</script>', text => `${text}//</script>`);
  assert.strictEqual(html.match(/<\/script/g).length, 1);
  assert.ok(html.includes('window.arcadeTables'));
});

test('the room is painted over every other panel: after them in the page, with no lower layer', () => {
  const html = readFileSync(new URL('../play.template.html', import.meta.url), 'utf8');
  const layer = id => Math.max(...[...html.matchAll(/(#[^{}]*?) \{([^}]*)\}/g)].filter(([, names]) => names.split(', ').includes(`#${id}`)).map(([, , rules]) => +(rules.match(/z-index: (\d+)/)?.[1] ?? 0)));
  for (const id of ['start', 'menu', 'end', 'load']) {
    assert.ok(layer('room') >= layer(id) && layer(id) > 0, id);
    assert.ok(html.indexOf('<div id="room"') > html.indexOf(`<div id="${id}"`), id);
  }
  assert.ok(layer('net') > layer('room'));
});

test('a return the server refuses for good forgets the seat; one it may take later does not', async () => {
  const seat = 'retro-wasm-arcade:net.board';
  const kept = { 'retro-wasm-arcade:net.account': JSON.stringify({ id: 'a', key: 'k' }), [seat]: JSON.stringify({ table: 'r-ABCDEFGH', game: 'board', mode: 'pho_nghe', at: Date.now() }) };
  for (const [status, body, stays] of [[403, '{"error":"forbidden"}', false], [429, '{"error":"daily_hands"}', false], [404, '{"error":"not_seated"}', false], [429, '{"error":"rate_limited"}', true], [429, 'busy', true]]) {
    const { window, list } = await open(LOCAL, '?api=' + LOCAL, kept, [status, body]);
    window.arcadeTables.listen(() => {}, 'Lan');
    window.arcadeTables.join(4, 'r-ABCDEFGH');
    await new Promise(go => setTimeout(go, 20));
    assert.deepStrictEqual([window.arcadeTables.status(), list.has(seat)], [5, stays], body);
  }
});

const opened = (search, act, { allowed = true, linked = null, listened = () => {} } = {}) => {
  const calls = [], made = [], urls = [], parts = new Map();
  const element = (tag, name, text) => { const e = { tag, text, dataset: {}, append() {}, replaceChildren() {}, setAttribute() {}, querySelector: () => ({ focus() {} }), focus() {} }; made.push(e); return e; };
  const note = name => (...a) => { calls.push([name, ...a]); };
  let heard;
  const on = {};
  const net = { listen: (...a) => { heard = a[0]; listened(...a); }, linked: () => linked, stored: () => ({ table: 'r-ABCDEFGH', mode: 'pho_nghe' }), join: note('join'), leave: note('leave'), send: note('send'), status: () => 3, prompt: () => 0 };
  const fakes = { window: { arcadeTables: net, arcadeNet: { board: allowed } }, document: { body: element(), activeElement: null }, location: { pathname: '/', search }, history: { replaceState: (a, b, url) => { urls.push(url); } }, addEventListener: (k, f) => { on[k] ??= f; }, setInterval: () => 0 };
  const was = Object.keys(fakes).map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  for (const k in fakes) Object.defineProperty(globalThis, k, { value: fakes[k], configurable: true, writable: true });
  try {
    const room = friends({ $: q => parts.get(q) ?? parts.set(q, element()).get(q), el: element, mode: 'pho_nghe', t: key => TEXT.en[key], cue() {}, lang: () => 'en', nick: () => '', version: () => 2, front() {}, interrupt() {}, time() {}, play: note('play'), stop() {} });
    room.open(new URLSearchParams(search));
    act?.(room, heard, on);
  } finally { for (const [k, old] of was) if (old) Object.defineProperty(globalThis, k, old); else delete globalThis[k]; }
  return { urls, calls: calls.map(([name, ...a]) => name == 'play' ? [name] : [name, ...a]), said: made.filter(e => e.tag == 'h1').map(e => e.text), buttons: made.filter(e => e.dataset.k).map(e => e.dataset.k) };
};
const JOIN = ['join', 4, 'r-ABCDEFGH'];

test('a page opened to play bots at once leaves a held seat alone; otherwise it returns to it, and a player who starts a game against bots gives it up', () => {
  assert.deepStrictEqual(opened('go=1', room => room.solo()).calls, []);
  assert.deepStrictEqual(opened('', room => room.solo()).calls, [JOIN, ['leave']]);
});

test('a page with older rules than the server says so and keeps the seat for when it has loaded again', () => {
  const { calls, said } = opened('', (_, heard) => heard({ t: 'state', game: 'board', rules: 3, mode: 'pho_nghe' }));
  assert.deepStrictEqual([calls, said], [[JOIN], [TEXT.en.eoldpage[0]]]);
});

test('a player whose seat is gone is told whether the game goes on without them', () => {
  const human = { kind: 'human' }, empty = { kind: 'empty' };
  const state = { t: 'state', game: 'board', rules: 2, mode: 'pho_nghe', phase: 'playing', you: 0, waiting: -1, seats: [human, human, empty], result: null, last: null, hand: { n: 1, seated: 3, order: [0, 1, 2], turn: 0, turnLeft: 9, turnTotal: 9, gameLeft: 9 }, record: { n: 1, from: [0, 0], steps: [], chances: [] } };
  for (const [seats, key] of [[[empty, human, empty], 'eputout'], [[empty, empty, empty], 'eabandoned']]) {
    const { calls, said } = opened('', (_, heard) => { heard(state); heard({ ...state, you: -1, seats, hand: null, record: undefined }); });
    assert.deepStrictEqual([calls, said], [[JOIN, ['play'], ['leave']], [TEXT.en[key][0]]]);
  }
});

test('a player the server plays for says they are back with a tap, not with every tap, and never once the server has no more of it', () => {
  const human = { kind: 'human' }, here = [human, human], hand = { n: 1, seated: 3, order: [0, 1, 2], turn: 0, turnLeft: 9, turnTotal: 9, gameLeft: 9 };
  const state = { t: 'state', game: 'board', rules: 2, mode: 'pho_nghe', phase: 'playing', you: 0, waiting: -1, seats: here, result: null, last: null, hand, record: { n: 1, from: [0, 0], steps: [], chances: [] } };
  const away = { ...state, seats: [{ ...human, away: true }, human] };
  const sent = (...told) => opened('', (_, heard, on) => { for (const msg of told) { heard(msg); on.pointerdown(); on.pointerdown(); } }).calls.filter(([name]) => name == 'send');
  assert.deepStrictEqual(sent(state), []);
  assert.deepStrictEqual(sent(state, away), [['send', { t: 'back' }]]);
  assert.deepStrictEqual(opened('', (_, heard, on) => { heard(away); heard({ t: 'refused', for: 'back', reason: 'spent' }); on.pointerdown(); }).calls.filter(([name]) => name == 'send'), []);
  assert.deepStrictEqual(opened('', (_, heard, on) => { for (const msg of [away, { t: 'refused', for: 'back', reason: 'spent' }, state, away]) heard(msg); on.pointerdown(); }).calls.filter(([name]) => name == 'send').length, 1);
  for (const lang of ['en', 'vi']) assert.ok(TEXT[lang].awaytap && TEXT[lang].awayout);
});

test('the measuring panel stays asked for in the address of a room', () => {
  const state = { t: 'state', game: 'board', rules: 2, mode: 'pho_nghe', phase: 'waiting', code: 'ABCDEFGH', you: 0, waiting: -1, seats: [], result: null, last: null, hand: null };
  const address = search => opened(search, (_, heard) => heard(state)).urls;
  assert.deepStrictEqual(['?perf=1&room=ABCDEFGH', '?perf=2', '?room=ABCDEFGH'].map(address), [['/?lang=en&perf=1'], ['/?lang=en'], ['/?lang=en']]);
});

test('with the rooms switched off the only way on is back to the modes', () => {
  const { said, buttons } = opened('', null, { allowed: false, linked: 'ABCDEFGH' });
  assert.deepStrictEqual([said, buttons], [[TEXT.en.eoff[0]], ['boards']]);
});
