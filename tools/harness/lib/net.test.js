"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SOURCE = fs.readFileSync(path.join(__dirname, "..", "..", "..", "web", "arcade_net.js"), "utf8");
const PREFIX = "retro-wasm-arcade:";
const key = (c) => "nak_" + c.repeat(43);

const storeOf = (stored) => new Map(Object.entries(stored).map(([k, v]) => [PREFIX + k, JSON.stringify(v)]));
const acct = (c, recovery = "") => ({ id: c.toUpperCase(), key: key(c), recovery });
const ticks = async (n = 10) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};
const peersOf = new WeakMap();

function element() {
  return {
    style: {},
    appendChild(child) {
      child.parentNode = this;
      if (child.src) setTimeout(() => child.onload(), 0);
    },
    removeChild(child) {
      child.parentNode = null;
    },
    addEventListener() {},
  };
}

function page(store, sheet = {}, device = undefined, { lagged = false } = {}) {
  const pending = [];
  const sent = [];
  const writes = [];
  const listeners = [];
  const late = [];
  let plugin = null;
  let google = null;
  let blocked = false;
  const view = lagged ? new Map(store) : store;
  const peers = peersOf.get(store) || [];
  peersOf.set(store, peers);
  const dispatch = (k, oldValue, newValue) => {
    for (const fn of listeners) fn({ key: k, oldValue, newValue, storageArea: localStorage });
  };
  const me = { hear: (k, oldValue, newValue) => (lagged ? late.push([k, oldValue, newValue]) : setTimeout(() => dispatch(k, oldValue, newValue), 0)) };
  peers.push(me);
  const tell = (k, oldValue, newValue) => {
    for (const peer of peers) if (peer !== me) peer.hear(k, oldValue, newValue);
  };
  const write = (k, v) => {
    const old = store.has(k) ? store.get(k) : null;
    for (const m of new Set([store, view])) v === null ? m.delete(k) : m.set(k, v);
    writes.push(k);
    tell(k, old, v);
  };
  const localStorage = {
    getItem: (k) => (view.has(k) ? view.get(k) : null),
    setItem: (k, v) => write(k, String(v)),
    removeItem: (k) => write(k, null),
    clear: () => {
      for (const m of new Set([store, view])) m.clear();
      writes.push(null);
      tell(null, null, null);
    },
  };
  const window = {
    location: { hostname: "arcade.example", search: "" },
    get localStorage() {
      if (blocked) throw new Error("SecurityError");
      return localStorage;
    },
    addEventListener: (type, fn) => type === "storage" && listeners.push(fn),
    setTimeout,
    clearTimeout,
    arcadeDevice: device,
    google: { accounts: { id: { initialize: (o) => (google = o), renderButton: () => {} } } },
    arcadeSheet: {
      ask: async () => "AAAA-BBBB-CCCC-DDDD-EEEE",
      confirm: async () => true,
      notice: async () => {},
      copy: async () => {},
      clip: async () => true,
      ...sheet,
    },
  };
  const document = { createElement: element, head: element(), body: element(), getElementById: () => null };
  const fetch = (url, init) =>
    new Promise((resolve) => {
      sent.push({ path: new URL(url).pathname, init });
      pending.push({ path: new URL(url).pathname, resolve });
    });
  vm.runInNewContext(SOURCE, { window, document, fetch, AbortController, URLSearchParams, miniquad_add_plugin: (p) => (plugin = p) });
  const env = {};
  plugin.register_plugin({ env });
  const settle = () => new Promise((r) => setTimeout(r, 0));
  return {
    net: window.arcadeNet,
    env,
    sent,
    writes,
    localStorage,
    plant: (event) => listeners.forEach((fn) => fn(event)),
    block: () => (blocked = true),
    catchUp(n) {
      for (let i = 0; i < n; i++) {
        const [k, oldValue, newValue] = late.shift();
        if (k === null) view.clear();
        else if (newValue === null) view.delete(k);
        else view.set(k, newValue);
        dispatch(k, oldValue, newValue);
      }
    },
    stored: (k) => (store.has(PREFIX + k) ? JSON.parse(store.get(PREFIX + k)) : null),
    keyOf: (at) => JSON.parse(sent.filter((r) => r.path === at).at(-1).init.body).key,
    async answer(at, status, data) {
      for (let i = 0; i < 50 && !pending.some((p) => p.path === at); i++) await settle();
      const i = pending.findIndex((p) => p.path === at);
      assert.notStrictEqual(i, -1, `no request to ${at}`);
      pending.splice(i, 1)[0].resolve({ status, text: async () => JSON.stringify(data) });
      for (let j = 0; j < 5; j++) await settle();
    },
    async signInWithGoogle(lang = 0) {
      env.arcade_net_action(3, lang);
      await this.answer("/v1/google/nonce", 200, { nonce: "n" });
      await ticks();
      google.callback({ credential: "token" });
      await ticks();
    },
  };
}

test("key_revoked on any route, for the key still stored, starts a new guest and keeps the old account's code", async () => {
  const p = page(storeOf({ "net.account": { id: "A", key: key("a"), recovery: "AAAA-BBBB" } }));
  const changes = p.env.arcade_net_account_changes();
  const call = p.net.authorised("POST", "/v1/runs", '{"game":"hook_miner"}');
  await p.answer("/v1/runs", 401, { error: "key_revoked" });
  await call;
  assert.strictEqual(p.stored("net.account"), null);
  assert.strictEqual(p.stored("net.lost").key, key("a"));
  assert.strictEqual(p.env.arcade_net_account_changes(), changes + 1);
});

test("an old key's key_revoked that comes after sign-out restored the guest leaves the guest", async () => {
  const p = page(storeOf({ "net.account": { id: "A", key: key("a"), recovery: "" }, "net.guest": { id: "G", key: key("g"), recovery: "GGGG-HHHH" } }));
  const late = p.net.authorised("POST", "/v1/runs", '{"game":"hook_miner"}');
  p.env.arcade_net_action(4, 0);
  await p.answer("/v1/signout", 200, { ok: true });
  assert.strictEqual(p.stored("net.account").key, key("g"));
  await p.answer("/v1/runs", 401, { error: "key_revoked" });
  await late;
  assert.strictEqual(p.stored("net.account").key, key("g"));
  assert.strictEqual(p.stored("net.lost"), null);
});

test("another tab's sign-out: this tab's call in flight with the old key gets key_revoked, and the guest the other tab restored stays", async () => {
  const store = storeOf({ "net.account": { id: "A", key: key("a"), recovery: "" }, "net.guest": { id: "G", key: key("g"), recovery: "GGGG-HHHH" } });
  const [one, two] = [page(store), page(store)];
  const late = one.net.authorised("POST", "/v1/runs", '{"game":"hook_miner"}');
  two.env.arcade_net_action(4, 0);
  await two.answer("/v1/signout", 200, { ok: true });
  assert.strictEqual(one.stored("net.account").key, key("g"));
  await one.answer("/v1/runs", 401, { error: "key_revoked" });
  await late;
  assert.strictEqual(one.stored("net.account").key, key("g"));
  assert.strictEqual(one.stored("net.lost"), null);
});

test("every call is a POST with a string body and no header; a keyed call's body carries the stored key, never the caller's", async () => {
  const p = page(storeOf({}));
  const call = p.net.authorised("POST", "/v1/runs", JSON.stringify({ game: "hook_miner", key: key("e") }));
  await p.answer("/v1/accounts", 201, { id: "A", key: key("a"), recovery: "AAAA-BBBB" });
  await p.answer("/v1/runs", 201, { ticket: "T" });
  await call;
  p.env.arcade_net_action(2, 0);
  await p.answer("/v1/recover", 404, { error: "unknown_code" });
  const by = (at) => p.sent.find((r) => r.path === at).init;
  for (const at of ["/v1/accounts", "/v1/runs", "/v1/recover"]) {
    assert.strictEqual(by(at).method, "POST", at);
    assert.strictEqual(by(at).headers, undefined, at);
    assert.strictEqual(typeof by(at).body, "string", at);
  }
  assert.deepStrictEqual(JSON.parse(by("/v1/runs").body), { game: "hook_miner", key: key("a") });
  assert.strictEqual(JSON.parse(by("/v1/accounts").body).key, undefined);
  assert.deepStrictEqual(JSON.parse(by("/v1/recover").body), { code: "AAAA-BBBB-CCCC-DDDD-EEEE" });
});

test("a cancelled sheet sends nothing: a cancelled code no recovery, a refused confirm neither a recovery nor a sign-out", async () => {
  const stored = { "net.account": { id: "A", key: key("a"), recovery: "AAAA-BBBB" } };
  for (const sheet of [{ ask: async () => null }, { confirm: async () => false }]) {
    const p = page(storeOf(stored), sheet);
    p.env.arcade_net_action(2, 0);
    p.env.arcade_net_action(4, 0);
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
    assert.deepStrictEqual(p.sent.map((r) => r.path), sheet.ask ? ["/v1/signout"] : []);
    assert.strictEqual(p.stored("net.account").key, key("a"));
  }
});

test("any other 401 leaves the stored account alone", async () => {
  const p = page(storeOf({ "net.account": { id: "A", key: key("a"), recovery: "AAAA-BBBB" } }));
  const call = p.net.authorised("POST", "/v1/me", "");
  await p.answer("/v1/me", 401, { error: "unauthorized" });
  await call;
  assert.strictEqual(p.stored("net.account").key, key("a"));
});

test("another tab's account change counts as an account change here at once, so the hub asks again; this tab writes nothing for it", async () => {
  const store = storeOf({ "net.account": acct("a", "AAAA-BBBB") });
  const [one, two] = [page(store), page(store)];
  const changes = one.env.arcade_net_account_changes();
  two.env.arcade_net_action(2, 0);
  await two.answer("/v1/recover", 200, { id: "B", key: key("b"), recovery: "BBBB-CCCC" });
  await ticks();
  assert.strictEqual(one.env.arcade_net_account_changes(), changes + 1);
  assert.deepStrictEqual(one.writes, []);
  const call = one.net.authorised("POST", "/v1/me", "");
  await one.answer("/v1/me", 200, { id: "B" });
  await call;
  assert.strictEqual(one.keyOf("/v1/me"), key("b"));
});

test("another tab's change to no account: this tab drops its own copy and does not send the old key again", async () => {
  const store = storeOf({});
  const [one, two] = [page(store), page(store)];
  const first = one.net.authorised("POST", "/v1/me", "");
  await one.answer("/v1/accounts", 201, { id: "A", key: key("a"), recovery: "AAAA-BBBB" });
  await one.answer("/v1/me", 200, { id: "A" });
  await first;
  const revoked = two.net.authorised("POST", "/v1/runs", '{"game":"hook_miner"}');
  await two.answer("/v1/runs", 401, { error: "key_revoked" });
  await revoked;
  await ticks();
  assert.strictEqual(two.stored("net.account"), null);
  const again = one.net.authorised("POST", "/v1/me", "");
  await one.answer("/v1/accounts", 201, { id: "C", key: key("c"), recovery: "CCCC-DDDD" });
  await one.answer("/v1/me", 200, { id: "C" });
  await again;
  assert.strictEqual(one.keyOf("/v1/me"), key("c"));
});

test("a storage event from another storage area, or for another key, changes nothing; the event's new value is never read", async () => {
  const p = page(storeOf({ "net.account": acct("a", "AAAA-BBBB") }));
  const changes = p.env.arcade_net_account_changes();
  let read = 0;
  const event = (k, storageArea) => ({
    key: k,
    storageArea,
    get newValue() {
      read += 1;
      return JSON.stringify(acct("x"));
    },
  });
  p.plant(event(PREFIX + "net.account", {}));
  p.plant(event(PREFIX + "net.nick", p.localStorage));
  assert.strictEqual(p.env.arcade_net_account_changes(), changes);
  p.plant(event(PREFIX + "net.account", p.localStorage));
  p.plant(event(null, p.localStorage));
  assert.strictEqual(p.env.arcade_net_account_changes(), changes + 2);
  assert.strictEqual(read, 0);
  assert.deepStrictEqual(p.writes, []);
  assert.strictEqual(p.stored("net.account").key, key("a"));
});

const otherAccount = { status: "other_account", other: { nickname: "Lan", total: 50 }, current: { total: 10 } };

test("an answer for a key this tab has replaced takes nothing from it: not Google, not the total, not the name", async () => {
  const names = [];
  const titles = [];
  const confirm = async (title) => (titles.push(title), titles.length === 1);
  const p = page(storeOf({ "net.account": acct("a", "AAAA-BBBB") }), { confirm }, { nickname: () => "", setNickname: (n) => names.push(n) });
  const stale = p.net.authorised("POST", "/v1/me", "");
  p.env.arcade_net_action(2, 0);
  await p.answer("/v1/recover", 200, { id: "B", key: key("b"), recovery: "BBBB-CCCC" });
  await p.answer("/v1/me", 200, { id: "A", google: true, total: 999, nickname: "Old" });
  await stale;
  assert.strictEqual(p.env.arcade_net_flags() & 4, 0);
  assert.deepStrictEqual(names, []);
  assert.notStrictEqual(p.stored("net.nick"), "Old");
  p.env.arcade_net_action(2, 0);
  await ticks();
  assert.match(titles[1], /\(0 points\)/);
});

test("a recovered account's own answer is taken: its name comes to this device", async () => {
  const names = [];
  const p = page(storeOf({ "net.account": acct("a", "AAAA-BBBB") }), {}, { nickname: () => "", setNickname: (n) => names.push(n) });
  p.env.arcade_net_action(2, 0);
  await p.answer("/v1/recover", 200, { id: "B", key: key("b"), recovery: "BBBB-CCCC", nickname: "Lan" });
  assert.strictEqual(p.stored("net.nick"), "Lan");
  assert.deepStrictEqual(names, ["Lan"]);
});

test("a 'linked' answer after another tab changed the account marks nothing as signed in with Google", async () => {
  const store = storeOf({ "net.account": acct("a", "AAAA-BBBB") });
  const [one, two] = [page(store), page(store)];
  await one.signInWithGoogle();
  two.env.arcade_net_action(2, 0);
  await two.answer("/v1/recover", 200, { id: "B", key: key("b"), recovery: "BBBB-CCCC" });
  await ticks();
  const changes = one.env.arcade_net_account_changes();
  await one.answer("/v1/google/link", 200, { status: "linked" });
  assert.strictEqual(one.env.arcade_net_flags() & 4, 0);
  assert.strictEqual(one.env.arcade_net_account_changes(), changes);
});

test("a late 'switched' answer after another tab changed the account stores nothing", async () => {
  const store = storeOf({ "net.account": acct("g", "GGGG-HHHH") });
  const [one, two] = [page(store), page(store)];
  await one.signInWithGoogle();
  await one.answer("/v1/google/link", 200, otherAccount);
  two.env.arcade_net_action(2, 0);
  await two.answer("/v1/recover", 200, { id: "B", key: key("b"), recovery: "BBBB-CCCC" });
  await ticks();
  const writes = one.writes.length;
  await one.answer("/v1/google/link", 200, { status: "switched", id: "L", key: key("l") });
  assert.strictEqual(one.writes.length, writes);
  assert.strictEqual(one.stored("net.account").key, key("b"));
  assert.strictEqual(one.stored("net.guest"), null);
});

test("a guest made while another tab stored an account is not saved over it", async () => {
  const store = storeOf({});
  const [one, two] = [page(store), page(store)];
  const a = one.net.authorised("POST", "/v1/me", "");
  const b = two.net.authorised("POST", "/v1/me", "");
  await one.answer("/v1/accounts", 201, { id: "A", key: key("a"), recovery: "AAAA-BBBB" });
  await two.answer("/v1/accounts", 201, { id: "B", key: key("b"), recovery: "BBBB-CCCC" });
  assert.strictEqual(two.stored("net.account").key, key("a"));
  await one.answer("/v1/me", 200, { id: "A" });
  await two.answer("/v1/me", 200, { id: "A" });
  await Promise.all([a, b]);
  assert.strictEqual(two.keyOf("/v1/me"), key("a"));
});

test("key_revoked for a key signed in with Google (no code) goes back to the device's guest; for a key with a code, the code is kept and the guest stays", async () => {
  const google = page(storeOf({ "net.account": acct("a"), "net.guest": acct("g", "GGGG-HHHH") }));
  const changes = google.env.arcade_net_account_changes();
  const call = google.net.authorised("POST", "/v1/runs", '{"game":"hook_miner"}');
  await google.answer("/v1/runs", 401, { error: "key_revoked" });
  await call;
  assert.strictEqual(google.stored("net.account").key, key("g"));
  assert.strictEqual(google.stored("net.guest"), null);
  assert.strictEqual(google.stored("net.lost"), null);
  assert.strictEqual(google.env.arcade_net_account_changes(), changes + 1);
  const coded = page(storeOf({ "net.account": acct("b", "BBBB-CCCC"), "net.guest": acct("g", "GGGG-HHHH") }));
  const other = coded.net.authorised("POST", "/v1/runs", '{"game":"hook_miner"}');
  await coded.answer("/v1/runs", 401, { error: "key_revoked" });
  await other;
  assert.strictEqual(coded.stored("net.account"), null);
  assert.strictEqual(coded.stored("net.lost").key, key("b"));
  assert.strictEqual(coded.stored("net.guest").key, key("g"));
});

const asked = (seen) => ({ confirm: async (title, body, ok, no, opts) => (seen.push({ body, ok, code: opts && opts.code }), true) });

async function switchToGoogle(p, current, lang = 0) {
  await p.signInWithGoogle(lang);
  await p.answer("/v1/google/link", 200, { ...otherAccount, current });
  await p.answer("/v1/google/link", 200, { status: "switched", id: "L", key: key("l") });
}

test("the Google switch with an older guest kept: this guest goes to net.replaced, the older one stays, and the sheet shows this guest's code to copy", async () => {
  for (const [lang, said, button] of [[0, /below.*earlier guest account, not this one/, "Switch"], [1, /bên dưới.*tài khoản khách trước đó/, "Chuyển tài khoản"]]) {
    const seen = [];
    const p = page(storeOf({ "net.account": acct("b", "BBBB-CCCC"), "net.guest": acct("g", "GGGG-HHHH") }), asked(seen));
    await switchToGoogle(p, { total: 10, google: false }, lang);
    assert.strictEqual(p.stored("net.account").key, key("l"));
    assert.strictEqual(p.stored("net.guest").key, key("g"));
    assert.strictEqual(p.stored("net.replaced").key, key("b"));
    assert.deepStrictEqual([seen[0].code, seen[0].ok], ["BBBB-CCCC", button]);
    assert.match(seen[0].body, said);
    assert.strictEqual(p.env.arcade_net_flags() & 4, 4);
  }
});

test("the Google switch with no older guest keeps this guest under net.guest, and the sheet shows no code", async () => {
  const seen = [];
  const p = page(storeOf({ "net.account": acct("b", "BBBB-CCCC") }), asked(seen));
  await switchToGoogle(p, { total: 10, google: false });
  assert.strictEqual(p.stored("net.guest").key, key("b"));
  assert.strictEqual(p.stored("net.replaced"), null);
  assert.strictEqual(seen[0].code, "");
  assert.doesNotMatch(seen[0].body, /BBBB-CCCC/);
});

test("the Google switch keeps a guest with a code even when it is linked to Google and the page knows it", async () => {
  const p = page(storeOf({ "net.account": acct("b", "BBBB-CCCC") }));
  const me = p.net.authorised("POST", "/v1/me", "");
  await p.answer("/v1/me", 200, { id: "B", google: true });
  await me;
  assert.strictEqual(p.env.arcade_net_flags() & 4, 4);
  await switchToGoogle(p, { total: 10, google: true });
  assert.strictEqual(p.stored("net.account").key, key("l"));
  assert.strictEqual(p.stored("net.guest").key, key("b"));
});

test("from one Google account to another: the sheet says to sign in again to come back, and nothing is kept", async () => {
  for (const [lang, said] of [[0, /Google account you are signed in with now/], [1, /tài khoản Google bạn đang đăng nhập/]]) {
    const seen = [];
    const p = page(storeOf({ "net.account": acct("a"), "net.guest": acct("g", "GGGG-HHHH") }), asked(seen));
    await switchToGoogle(p, { total: 10, google: true }, lang);
    assert.match(seen[0].body, said);
    assert.strictEqual(p.stored("net.account").key, key("l"));
    assert.strictEqual(p.stored("net.guest").key, key("g"));
    assert.strictEqual(p.stored("net.replaced"), null);
  }
});

test("sign-out's 200 after a key_revoked that already brought the guest back drops nothing", async () => {
  const p = page(storeOf({ "net.account": acct("a"), "net.guest": acct("g", "GGGG-HHHH") }));
  const call = p.net.authorised("POST", "/v1/runs", '{"game":"hook_miner"}');
  p.env.arcade_net_action(4, 0);
  await ticks();
  await p.answer("/v1/runs", 401, { error: "key_revoked" });
  await call;
  assert.strictEqual(p.stored("net.account").key, key("g"));
  await p.answer("/v1/signout", 200, { ok: true });
  assert.strictEqual(p.stored("net.account").key, key("g"));
  assert.strictEqual(p.stored("net.guest"), null);
});

test("the guest is written back before its slot is cleared: a tab that sees one write late does not drop it", async () => {
  const store = storeOf({ "net.account": acct("a"), "net.guest": acct("g", "GGGG-HHHH") });
  const [one, two] = [page(store), page(store, {}, undefined, { lagged: true })];
  const slow = two.net.authorised("POST", "/v1/runs", '{"game":"hook_miner"}');
  const fast = one.net.authorised("POST", "/v1/runs", '{"game":"hook_miner"}');
  await one.answer("/v1/runs", 401, { error: "key_revoked" });
  await fast;
  two.catchUp(1);
  await two.answer("/v1/runs", 401, { error: "key_revoked" });
  await slow;
  assert.strictEqual((one.stored("net.account") || {}).key, key("g"));
});

test("ENTER CODE keeps a parked guest when the account it replaces has no code", async () => {
  const p = page(storeOf({ "net.account": acct("l"), "net.replaced": acct("b", "BBBB-CCCC"), "net.guest": acct("g", "GGGG-HHHH") }));
  p.env.arcade_net_action(2, 0);
  await p.answer("/v1/recover", 200, { id: "C", key: key("c"), recovery: "CCCC-DDDD" });
  assert.strictEqual(p.stored("net.account").key, key("c"));
  assert.strictEqual(p.stored("net.replaced").key, key("b"));
  assert.strictEqual(p.stored("net.guest").key, key("g"));
});

test("another tab's account change also forgets this tab's Google flag and total", async () => {
  const store = storeOf({ "net.account": acct("a", "AAAA-BBBB") });
  const titles = [];
  const one = page(store, { confirm: async (title) => (titles.push(title), false) });
  const two = page(store);
  const me = one.net.authorised("POST", "/v1/me", "");
  await one.answer("/v1/me", 200, { id: "A", google: true, total: 77 });
  await me;
  assert.strictEqual(one.env.arcade_net_flags() & 4, 4);
  two.env.arcade_net_action(2, 0);
  await two.answer("/v1/recover", 200, { id: "B", key: key("b"), recovery: "BBBB-CCCC" });
  await ticks();
  assert.strictEqual(one.env.arcade_net_flags() & 4, 0);
  one.env.arcade_net_action(2, 0);
  await ticks();
  assert.match(titles[0], /\(0 points\)/);
});

test("another tab's sign-out clears the guest's slot: this tab forgets its own copy of it too", async () => {
  const store = storeOf({ "net.account": acct("b", "BBBB-CCCC") });
  const one = page(store);
  await switchToGoogle(one, { total: 10, google: false });
  assert.strictEqual(one.stored("net.guest").key, key("b"));
  const two = page(store);
  two.env.arcade_net_action(4, 0);
  await two.answer("/v1/signout", 200, { ok: true });
  await ticks();
  assert.strictEqual(one.stored("net.account").key, key("b"));
  assert.strictEqual(one.stored("net.guest"), null);
  await switchToGoogle(one, { total: 10, google: false });
  assert.strictEqual(one.stored("net.guest").key, key("b"));
  assert.strictEqual(one.stored("net.replaced"), null);
});

test("another tab clearing the storage: this tab forgets every copy and starts a new guest", async () => {
  const store = storeOf({});
  const [one, two] = [page(store), page(store)];
  const first = one.net.authorised("POST", "/v1/me", "");
  await one.answer("/v1/accounts", 201, { id: "A", key: key("a"), recovery: "AAAA-BBBB" });
  await one.answer("/v1/me", 200, { id: "A" });
  await first;
  two.localStorage.clear();
  await ticks();
  const again = one.net.authorised("POST", "/v1/me", "");
  await one.answer("/v1/accounts", 201, { id: "C", key: key("c"), recovery: "CCCC-DDDD" });
  await one.answer("/v1/me", 200, { id: "C" });
  await again;
  assert.strictEqual(one.keyOf("/v1/me"), key("c"));
});

test("a 'linked' answer for the key still stored marks the account as signed in with Google", async () => {
  const p = page(storeOf({ "net.account": acct("a", "AAAA-BBBB") }));
  await p.signInWithGoogle();
  const changes = p.env.arcade_net_account_changes();
  await p.answer("/v1/google/link", 200, { status: "linked" });
  assert.strictEqual(p.env.arcade_net_flags() & 4, 4);
  assert.strictEqual(p.env.arcade_net_account_changes(), changes + 1);
});

test("a storage event on a page whose storage cannot be read is ignored, without an error", async () => {
  const p = page(storeOf({ "net.account": acct("a", "AAAA-BBBB") }));
  const changes = p.env.arcade_net_account_changes();
  p.block();
  assert.doesNotThrow(() => p.plant({ key: PREFIX + "net.account", storageArea: {} }));
  assert.strictEqual(p.env.arcade_net_account_changes(), changes);
});
