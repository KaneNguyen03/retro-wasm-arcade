"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const WEB = path.join(__dirname, "..", "..", "..", "web");
const SOURCES = ["arcade_proto.js", "arcade_net.js", "arcade_tables.js"].map((f) => [f, fs.readFileSync(path.join(WEB, f), "utf8")]);
const NET = SOURCES[1][1];
const LIVE = NET.match(/var API_BASE = "([^"]+)"/)[1];
const POC = NET.match(/var POC_API_BASE = "([^"]+)"/)[1];
const POC_HOST = NET.match(/var POC_HOST = "([^"]+)"/)[1];
const WIRE = Number(SOURCES[0][1].match(/ARENA_WIRE_VERSION: (\d+),/)[1]);
const PREFIX = "retro-wasm-arcade:";
const ACCOUNT = { id: "A1", key: "nak_" + "k".repeat(43), recovery: "AAAA-BBBB-CCCC-DDDD-EEEE" };
const TICKET = "abcdefghijklmnopqrstuvwx";
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};

function clockOf() {
  let now = 1000;
  let seq = 0;
  const timers = new Map();
  const add = (fn, ms, every) => {
    timers.set(++seq, { at: now + Math.max(0, ms || 0), fn, every });
    return seq;
  };
  return {
    now: () => now,
    setTimeout: (fn, ms) => add(fn, ms, 0),
    setInterval: (fn, ms) => add(fn, ms, Math.max(1, ms)),
    clear: (id) => timers.delete(id),
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!due) break;
        const [id, t] = due;
        now = t.at;
        if (t.every) t.at += t.every;
        else timers.delete(id);
        t.fn();
        await settle();
      }
      now = end;
      await settle();
    },
  };
}

function page({ hostname = POC_HOST, search = "" } = {}) {
  const clock = clockOf();
  const store = new Map([[PREFIX + "net.account", JSON.stringify(ACCOUNT)]]);
  const posts = [];
  const sheet = Object.assign([], { answers: [] });
  const sockets = [];
  const plugins = {};
  const strings = [];
  const memory = { buffer: new ArrayBuffer(1 << 16) };
  class WebSocket {
    constructor(url) {
      Object.assign(this, { url, readyState: 0, sent: [], closed: null });
      sockets.push(this);
    }
    send(text) {
      this.sent.push(text);
    }
    close(code) {
      this.closed = code;
      this.readyState = 3;
    }
    open() {
      this.readyState = 1;
      this.onopen();
    }
    hear(text) {
      this.onmessage({ data: text });
    }
    drop(code) {
      this.readyState = 3;
      this.onclose({ code });
    }
  }
  const window = {
    location: { hostname, search, origin: "https://" + hostname, pathname: "/" },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    addEventListener() {},
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clear,
    setInterval: clock.setInterval,
    clearInterval: clock.clear,
    performance: { now: clock.now },
    arcadeSheet: { ask: (title, filled) => (sheet.push(filled), Promise.resolve(sheet.answers.shift() ?? null)), cancel() {} },
  };
  const seen = {};
  const document = { addEventListener: (type, fn) => (seen[type] = fn), documentElement: { lang: "en" }, visibilityState: "visible" };
  const fetch = (url, init) => new Promise((resolve) => posts.push({ url, path: new URL(url).pathname, body: JSON.parse(init.body), resolve }));
  const context = vm.createContext({ window, document, fetch, WebSocket, AbortController, URL, URLSearchParams, TextEncoder, wasm_memory: memory, UTF8ToString: (ptr) => strings[ptr], miniquad_add_plugin: (p) => (plugins[p.name] = p) });
  for (const [filename, source] of SOURCES) vm.runInContext(source, context, { filename });
  const env = {};
  plugins.arcade_net.register_plugin({ env });
  plugins.arcade_tables.register_plugin({ env });
  const arg = (text) => strings.push(text) - 1;
  const out = (n) => new TextDecoder().decode(new Uint8Array(memory.buffer, 0, n));
  return {
    clock,
    posts,
    sheet,
    sockets,
    env,
    window,
    tables: window.arcadeTables,
    net: window.arcadeNet,
    ws: () => sockets.at(-1),
    shown: () => seen.visibilitychange(),
    join: (kind, text) => env.arcade_tables_join(kind, arg(text), 0),
    send: (text) => env.arcade_tables_send(arg(text), 0),
    next: () => {
      const n = env.arcade_tables_next(0, 1 << 16);
      return n ? out(n) : null;
    },
    startRoom: () => out(env.arcade_tables_start_room(0, 1 << 16)),
    stored: (k) => (store.has(PREFIX + k) ? JSON.parse(store.get(PREFIX + k)) : null),
    async answer(at, status, data) {
      await settle();
      const p = posts.find((x) => x.path === at && !x.answered);
      assert.ok(p, `no POST to ${at} waits`);
      p.answered = true;
      p.resolve({ status, text: async () => JSON.stringify(data) });
      await settle();
    },
  };
}

const room = (code, extra = {}) => ({ room: code, ticket: TICKET, socket: `/elsewhere/${code}`, ...extra });

async function seated(p, code = "ABCD2345") {
  p.join(3, "bomb_factory:" + code);
  await p.answer("/v1/arena/join", 200, room(code));
  p.ws().open();
  return p.ws();
}

test("A card table is as before, on a page whose server has the arena", async () => {
  const p = page();
  assert.strictEqual(p.net.arena, true);
  p.join(3, "ABCD2345");
  await settle();
  assert.deepStrictEqual(p.posts.map((x) => [x.path, x.body]), [["/v1/tables/join", { code: "ABCD2345", game: "tien_len", key: ACCOUNT.key }]]);
  await p.answer("/v1/tables/join", 200, { table: "tl-1", ticket: TICKET, game: "tien_len", socket: "/v1/tables/tl-1/socket", link: "https://x/?room=ABCD2345" });
  assert.strictEqual(p.stored("net.table").table, "tl-1");
  p.ws().open();
  await p.clock.advance(25000);
  assert.deepStrictEqual(p.ws().sent, ['{"t":"ping"}']);
  await p.clock.advance(6000);
  p.shown();
  assert.deepStrictEqual(p.ws().sent, ['{"t":"ping"}', '{"t":"ping"}']);
  for (let n = 0; n < 201; n++) p.ws().hear(JSON.stringify({ t: "chat", n }));
  const read = [];
  for (let m = p.next(); m !== null; m = p.next()) read.push(m);
  assert.deepStrictEqual([read.length, read[0]], [200, "t=chat\nn=1"]);
  p.ws().drop(1006);
  await p.clock.advance(1000);
  assert.deepStrictEqual(p.posts.at(-1).path, "/v1/tables/resume");
  assert.deepStrictEqual(p.posts.at(-1).body, { table: "tl-1", key: ACCOUNT.key });
  await p.answer("/v1/tables/resume", 200, { table: "tl-1", ticket: TICKET, game: "tien_len", socket: "/v1/tables/tl-1/socket" });
  p.ws().open();
  p.env.arcade_tables_leave();
  assert.deepStrictEqual([p.ws().sent, p.ws().closed, p.env.arcade_tables_status(), p.stored("net.table")], [['{"t":"leave"}'], 1000, 6, null]);
});

test("Create, join and the comeback post the arena's paths, open the answer's socket and store nothing", async () => {
  const p = page();
  p.join(2, "bomb_factory:");
  await settle();
  assert.deepStrictEqual([p.posts[0].url, p.posts[0].body], [POC + "/v1/arena/rooms", { v: WIRE, key: ACCOUNT.key }]);
  await p.answer("/v1/arena/rooms", 200, room("ABCD2345"));
  assert.strictEqual(p.ws().url, POC.replace(/^http/, "ws") + "/elsewhere/ABCD2345?ticket=" + TICKET, "the answer's path, which the page could not have built");
  assert.deepStrictEqual([p.tables.table(), p.tables.link(), p.stored("net.table")], ["bomb_factory:ABCD2345", `https://${POC_HOST}/?room=ABCD2345&g=bomb_factory`, null]);
  p.join(3, "bomb_factory:WXYZ6789");
  await settle();
  assert.deepStrictEqual(p.posts.at(-1).body, { code: "WXYZ6789", v: WIRE, key: ACCOUNT.key });
  await p.answer("/v1/arena/join", 200, room("WXYZ6789", { link: "https://share.example/?room=WXYZ6789&g=bomb_factory" }));
  assert.deepStrictEqual([p.tables.table(), p.tables.link(), p.stored("net.table")], ["bomb_factory:WXYZ6789", "https://share.example/?room=WXYZ6789&g=bomb_factory", null]);
  p.ws().open();
  p.ws().drop(1006);
  await p.clock.advance(1000);
  assert.deepStrictEqual([p.posts.at(-1).path, p.posts.at(-1).body], ["/v1/arena/join", { code: "WXYZ6789", v: WIRE, key: ACCOUNT.key }]);
  await p.answer("/v1/arena/join", 200, { room: "WXYZ6789", ticket: TICKET });
  assert.deepStrictEqual([p.env.arcade_tables_status(), p.tables.error(), p.sockets.length], [5, "http_200", 2], "an answer with no socket path is refused, never built");
  p.join(3, "bomb_factory:WXYZ6789");
  await p.answer("/v1/arena/join", 200, room("WXYZ6789", { socket: ".evil.example/x" }));
  assert.deepStrictEqual([p.env.arcade_tables_status(), p.tables.error(), p.sockets.length], [5, "http_200", 2], "a socket path that does not start with / is refused: it would change the host");
});

test("No ping, no leave: a room hears nothing in 60 s of quiet, and leaving closes 1000 with nothing sent", async () => {
  const p = page();
  const ws = await seated(p);
  await p.clock.advance(60000);
  p.shown();
  assert.deepStrictEqual(ws.sent, []);
  p.env.arcade_tables_leave();
  assert.deepStrictEqual([ws.sent, ws.closed, p.env.arcade_tables_status()], [[], 1000, 6]);
});

test("A hidden page keeps a whole round: count, 2,400 ticks, over and end come out in order", async () => {
  const p = page();
  const ws = await seated(p);
  ws.hear('{"t":"count","ms":3000,"players":2}');
  for (let n = 0; n < 2400; n++) ws.hear(`{"t":"tick","n":${n},"i":"00000000","r":${n}}`);
  ws.hear('{"t":"over","n":2400}');
  ws.hear('{"t":"end","ranks":[1,2]}');
  const read = [];
  for (let m = p.next(); m !== null; m = p.next()) read.push(m);
  assert.strictEqual(read.length, 2403);
  assert.deepStrictEqual([read[0], read[1], read[2400], read[2401], read[2402]], ["t=count\nms=3000\nplayers=2", "t=tick\nn=0\ni=00000000\nr=0", "t=tick\nn=2399\ni=00000000\nr=2399", "t=over\nn=2400", "t=end\nranks.0=1\nranks.1=2"]);
  assert.ok(read.slice(1, 2401).every((m, n) => m.startsWith(`t=tick\nn=${n}\n`)));
});

test("An input goes out byte for byte, in each of its three forms", async () => {
  const p = page();
  const ws = await seated(p);
  const forms = ['{"t":"in","i":"00040429"}', '{"t":"in","i":"01212146","k":100,"h":"0123456789abcdef"}', '{"t":"in","i":"","k":2400,"h":"ffffffffffffffff"}'];
  for (const text of forms) p.send(text);
  assert.deepStrictEqual(ws.sent, forms);
});

test("A dropped socket comes back by code; a round in play and a room gone are told", async () => {
  for (const [status, data, error] of [[409, { error: "playing" }, "playing"], [404, { error: "unknown_room" }, "seat_lost"], [503, { error: "arena_off" }, "arena_off"]]) {
    const p = page();
    (await seated(p)).drop(1006);
    assert.strictEqual(p.env.arcade_tables_status(), 4);
    await p.clock.advance(1000);
    assert.deepStrictEqual([p.posts.at(-1).path, p.posts.at(-1).body], ["/v1/arena/join", { code: "ABCD2345", v: WIRE, key: ACCOUNT.key }]);
    await p.answer("/v1/arena/join", status, data);
    await p.clock.advance(60000);
    assert.deepStrictEqual([p.env.arcade_tables_status(), p.tables.error(), p.posts.length], [5, error, 2], error);
  }
});

test("A room's 4003 sits again by the code once and keeps the key; only the platform's 401 key_revoked forgets it", async () => {
  const p = page();
  (await seated(p)).drop(4003);
  await settle();
  assert.deepStrictEqual([p.posts.at(-1).path, p.posts.at(-1).body, p.stored("net.account")], ["/v1/arena/join", { code: "ABCD2345", v: WIRE, key: ACCOUNT.key }, ACCOUNT]);
  await p.answer("/v1/arena/join", 200, room("ABCD2345"));
  p.ws().open();
  p.ws().drop(4003);
  await p.clock.advance(60000);
  assert.deepStrictEqual([p.posts.length, p.env.arcade_tables_status(), p.tables.error(), p.stored("net.account")], [2, 5, "4003", ACCOUNT], "a second 4003 is final, and the key stays");

  const q = page();
  (await seated(q)).drop(4003);
  await q.answer("/v1/arena/join", 401, { error: "key_revoked" });
  assert.deepStrictEqual([q.env.arcade_tables_status(), q.tables.error(), q.stored("net.account"), q.stored("net.lost")], [5, "key_revoked", null, ACCOUNT]);

  const card = page();
  card.join(3, "ABCD2345");
  await card.answer("/v1/tables/join", 200, { table: "tl-1", ticket: TICKET, game: "tien_len", socket: "/v1/tables/tl-1/socket" });
  card.ws().open();
  card.ws().drop(4003);
  await card.clock.advance(60000);
  assert.deepStrictEqual([card.posts.length, card.env.arcade_tables_status(), card.tables.error(), card.stored("net.table"), card.stored("net.account")], [1, 5, "4003", null, ACCOUNT], "a card table's 4003 is final, as before");
});

test("The link and the flag: a Bomb Factory room wherever a server is, the live site's included since the switch-on", () => {
  const link = "?room=abcd2345&g=bomb_factory";
  const live = page({ hostname: "arcade.example", search: link });
  assert.deepStrictEqual([live.net.base, live.net.arena, live.env.arcade_net_flags() & 32, live.startRoom()], [LIVE, true, 32, "bomb_factory:ABCD2345"]);
  live.join(2, "bomb_factory:");
  const poc = page({ search: link });
  assert.deepStrictEqual([poc.net.base, poc.env.arcade_net_flags() & 32, poc.startRoom()], [POC, 32, "bomb_factory:ABCD2345"]);
  const local = page({ hostname: "127.0.0.1", search: "?api=http://127.0.0.1:8787&room=ABCD2345&g=bomb_factory" });
  assert.deepStrictEqual([local.env.arcade_net_flags() & 32, local.startRoom()], [32, "bomb_factory:ABCD2345"]);
  assert.strictEqual(page({ hostname: "localhost", search: "?api=none" }).env.arcade_net_flags(), 0);
  return settle().then(() => assert.deepStrictEqual(live.posts.map((x) => x.path), ["/v1/arena/rooms"], "the live site opens a Bomb Factory room"));
});

test("Try again repeats the last join, and the arena's code sheet opens filled with what was typed", async () => {
  const p = page();
  p.sheet.answers.push("abcd2345");
  p.env.arcade_tables_enter_code(8);
  await p.clock.advance(0);
  assert.deepStrictEqual([p.sheet[0], p.posts.at(-1).path, p.posts.at(-1).body.code], ["", "/v1/arena/join", "ABCD2345"]);
  await p.answer("/v1/arena/join", 409, { error: "room_full" });
  p.join(5, "");
  await settle();
  assert.deepStrictEqual([p.posts.length, p.posts.at(-1).body.code], [2, "ABCD2345"], "kind 5: the same code again, no sheet");
  await p.answer("/v1/arena/join", 404, { error: "unknown_room" });
  p.env.arcade_tables_enter_code(8);
  await p.clock.advance(0);
  p.env.arcade_tables_enter_code(4);
  await p.clock.advance(0);
  assert.deepStrictEqual(p.sheet.slice(1), ["abcd2345", ""], "filled for a Bomb Factory room only");
  p.sheet.answers.push(null);
  p.env.arcade_tables_enter_code(8);
  await p.clock.advance(0);
  p.env.arcade_tables_enter_code(8);
  await p.clock.advance(0);
  assert.strictEqual(p.sheet.at(-1), "", "a cancelled sheet forgets what was typed");
  p.sheet.answers.push("wxyz6789");
  p.env.arcade_tables_enter_code(8);
  await p.clock.advance(0);
  await p.answer("/v1/arena/join", 200, room("WXYZ6789"));
  p.ws().open();
  p.env.arcade_tables_enter_code(8);
  await p.clock.advance(0);
  assert.strictEqual(p.sheet.at(-1), "", "a seated player starts the next code afresh");
});

test("A room for two is opened, joined by code and link, remembered and shared as caro, on the trial site only", async () => {
  const p = page({ search: "?room=abcd2345&g=caro" });
  assert.deepStrictEqual([p.net.duel, p.env.arcade_tables_duel()], [true, 1]);
  assert.strictEqual(p.startRoom(), "caro:ABCD2345");
  p.join(2, "caro:beginner");
  await settle();
  assert.deepStrictEqual(p.posts.at(-1).body, { room: "beginner", game: "caro", key: ACCOUNT.key });
  await p.answer("/v1/tables/rooms", 200, { table: "r-ABCD2345", ticket: TICKET, game: "caro", code: "ABCD2345", link: "https://x.test/?room=ABCD2345&g=caro", socket: "/v1/tables/r-ABCD2345/socket" });
  p.ws().open();
  assert.strictEqual(p.stored("net.table").game, "caro");
  assert.strictEqual(p.startRoom(), "t:caro:r-ABCD2345");
  p.sheet.answers.push("https://x.test/?room=WXYZ6789&g=caro");
  p.env.arcade_tables_enter_code(16);
  await p.clock.advance(1);
  assert.deepStrictEqual(p.posts.at(-1).body, { code: "WXYZ6789", game: "caro", key: ACCOUNT.key });

  const live = page({ hostname: "arcade.example", search: "?room=ABCD2345&g=caro" });
  assert.deepStrictEqual([live.net.duel, live.env.arcade_tables_duel()], [false, 0]);
  assert.strictEqual(live.startRoom(), "ABCD2345");
});

test("A state read late shows the time really left, and a change of the connection wakes the page", async () => {
  const p = page();
  let woken = 0;
  p.window.arcadeWake = () => woken++;
  p.join(2, "caro:beginner");
  await p.answer("/v1/tables/rooms", 200, { table: "r-ABCD2345", ticket: TICKET, game: "caro", code: "ABCD2345", socket: "/v1/tables/r-ABCD2345/socket" });
  p.ws().open();
  assert.strictEqual(woken, 1, "connected");
  const state = (turnLeft) => p.ws().hear(JSON.stringify({ t: "state", hand: { n: 1, turnLeft, moves: [] } }));
  state(30000);
  await p.clock.advance(20000);
  state(30000);
  await p.clock.advance(5000);
  const left = () => Number(/^hand\.turnLeft=(\d+)$/m.exec(p.next())[1]);
  assert.deepStrictEqual([left(), left(), p.next()], [5000, 25000, null]);
  state(3000);
  await p.clock.advance(4000);
  assert.strictEqual(left(), 0, "never less than none");
  woken = 0;
  p.ws().drop(1006);
  assert.deepStrictEqual([woken, p.env.arcade_tables_status()], [1, 4], "the line dropped");
  p.env.arcade_tables_leave();
  assert.deepStrictEqual([woken, p.env.arcade_tables_status()], [2, 6], "left");
});

test("The frame loop waits only as long as the wasm asked, input or a table's message ends the wait, and a test run never waits", () => {
  const source = fs.readFileSync(path.join(WEB, "arcade_device.js"), "utf8");
  const device = (search) => {
    const [frames, timers, heard, plugins] = [[], [], {}, {}];
    const window = {
      location: { search },
      history: {},
      localStorage: { getItem: () => null, setItem() {} },
      addEventListener: (type, fn) => (heard[type] = heard[type] || []).push(fn),
      requestAnimationFrame: (fn) => frames.push(fn),
      setTimeout: (fn, ms) => timers.push({ fn, ms }),
      clearTimeout: (id) => id && (timers[id - 1].fn = () => {}),
    };
    const document = { readyState: "loading", addEventListener() {}, documentElement: { lang: "en" } };
    vm.runInContext(source, vm.createContext({ window, document, navigator: {}, ARCADE_PROTO: { NICKNAME_MAX: 16, NAME_LETTERS: "" }, TextEncoder, dpi_scale: () => 1, miniquad_add_plugin: (p) => (plugins[p.name] = p) }), { filename: "arcade_device.js" });
    const env = {};
    plugins.arcade_device.register_plugin({ env });
    return { window, frames, timers, env, hear: (type) => heard[type].forEach((fn) => fn({})) };
  };
  const frame = () => {};
  const d = device("");
  d.window.arcadeRest(frame);
  assert.deepStrictEqual([d.frames.length, d.timers.length], [1, 0]);
  d.env.arcade_device_rest(700);
  d.window.arcadeRest(frame);
  assert.deepStrictEqual([d.frames.length, d.timers.map((t) => t.ms)], [1, [700]]);
  d.hear("touchstart");
  d.hear("touchstart");
  d.timers[0].fn();
  assert.strictEqual(d.frames.length, 2, "one frame, at once, for the finger");
  d.window.arcadeRest(frame);
  assert.strictEqual(d.frames.length, 3, "a rest is asked for anew every frame");
  d.env.arcade_device_rest(500);
  d.window.arcadeRest(frame);
  d.timers[1].fn();
  assert.strictEqual(d.frames.length, 4, "the wait ends by itself");
  const t = device("?seed=1");
  t.env.arcade_device_rest(700);
  t.window.arcadeRest(frame);
  assert.deepStrictEqual([t.frames.length, t.timers.length], [1, 0]);
  t.window.arcade = { rest: true };
  t.env.arcade_device_rest(700);
  t.window.arcadeRest(frame);
  assert.strictEqual(t.timers.length, 1);
});
