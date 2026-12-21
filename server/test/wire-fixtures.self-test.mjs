import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { liveHosts, wireProblems, wireText } from "./wire-fixtures.mjs";

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const text = (lines) => wireText("probe", lines);

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test("a share link keeps its scheme and host; only the room code is replaced", () => {
  const link = (base) => text([{ dir: "down", sock: 1, payload: JSON.stringify({ t: "state", code: "ABCD2345", link: `${base}ABCD2345` }) }]);
  const golden = link("https://share.test/?room=");
  assert.match(golden, /"link":"https:\/\/share\.test\/\?room=<room:1>"/);
  assert.notEqual(link("http://share.test/?room="), golden);
  assert.notEqual(link("https://other.test/?room="), golden);
  assert.notEqual(link("https://share.test/#room="), golden);
  const live = new URL(fs.readFileSync(new URL("../src/tables/config.ts", import.meta.url), "utf8").match(/SHARE_BASE = "([^"]+)"/)[1]);
  assert.ok(wireProblems(link(live.href)).length > 0, "a link on the live site must fail the scan");
});

test("ids and tickets are replaced wherever they appear, whatever their letters (seeded, 20,000 values)", () => {
  const random = rng(46);
  const pick = (alphabet, n) => Array.from({ length: n }, () => alphabet[Math.floor(random() * alphabet.length)]).join("");
  const alphabets = [B64, "abcdefghijklmnopqrstuvwxyz", "ABCDEFGHIJKLMNOPQRSTUVWXYZ", "0123456789", "-_", "abcdefghijklmnopqrstuvwxyz0123456789-_"];
  for (let i = 0; i < 20_000; i++) {
    const alphabet = alphabets[i % alphabets.length];
    const id = pick(alphabet, 22);
    const run = pick(alphabet, 22);
    const socket = pick(alphabet, 32);
    const lines = [
      { dir: "res", step: 1, route: "POST /v1/accounts", status: 201, payload: JSON.stringify({ id, key: null }) },
      { dir: "res", step: 2, route: "POST /v1/runs", status: 201, payload: JSON.stringify({ ticket: run }) },
      { dir: "req", step: 3, route: `POST /v1/runs/${run}/finish`, payload: null },
      { dir: "res", step: 4, route: "POST /v1/tables/quick", status: 200, payload: JSON.stringify({ ticket: socket }) },
      { dir: "open", step: 5, sock: 1, route: `GET /v1/tables/x/socket?ticket=${socket}`, status: 101 },
      { dir: "up", step: 6, sock: 1, payload: `{"id":"${id}"` },
    ];
    const out = text(lines);
    for (const value of [id, run, socket]) assert.ok(!out.includes(value), `${value} was left in`);
    assert.deepEqual(wireProblems(out), [], `a false alarm for ${id} ${run} ${socket}`);
    assert.ok(wireProblems(JSON.stringify(lines)).length > 0, `the scan missed ${id} ${run} ${socket}`);
  }
});

test("a whole id or ticket is replaced before any rule can match a part of it", () => {
  const values = {
    id: "abcdefghijklr-ABCDEFGH",
    run: "xyzr-ABCD2345-qrstuvwr-ZZZZZZZZ".slice(0, 22),
    socket: "abcdefghABCD-EFGH-JKMN-PQRS-TVWX",
    table: "xxxxxxxxxxxp-beginner-ABCDEFGHIJ",
  };
  const out = text([
    { dir: "res", step: 1, route: "POST /v1/accounts", status: 201, payload: JSON.stringify({ id: values.id }) },
    { dir: "res", step: 2, route: "POST /v1/runs", status: 201, payload: JSON.stringify({ ticket: values.run }) },
    { dir: "res", step: 3, route: "POST /v1/tables/quick", status: 200, payload: JSON.stringify({ ticket: values.socket }) },
    { dir: "open", step: 4, sock: 1, route: `GET /v1/tables/x/socket?ticket=${values.table}`, status: 101 },
  ]);
  assert.match(out, /"id":"<id:1>"/);
  assert.match(out, /"ticket":"<ticket:1>"/);
  assert.match(out, /"ticket":"<ticket:2>"/);
  assert.match(out, /\?ticket=<ticket:3>"/);
  assert.deepEqual(wireProblems(out), []);
});

test("the scan catches every kind of value that must not be published, planted in a golden, and names only its kind", () => {
  const [live] = liveHosts();
  const probes = {
    "a device key": `nak_${"Ab0".repeat(14)}x`,
    "a JSON Web Token": ["eyJhbGciOiJSUzI1NiJ9", "eyJzdWIiOiIxIn0", "c2lnbmF0dXJlLXBhcnQ"].join("."),
    "a recovery code": "7XKQ-2M4P-9RTV-B3HN-6WZC",
    "a typed recovery code": "7xkq 2m4p 9rtv b3hn 6wzc",
    "a table id": "p-beginner-Ab3_dE9-xZ",
    "a room code": "/v1/tables/rooms/ABCD2345",
    "a room code after ?code=": "https://share.test/?code=ABCD2345",
    "an account id": '"id":"Q2xvdWRmbGFyZSBpZCBoZXJl"',
    "a ticket": "/v1/runs/abcdefghijklmnopqrstuv/finish",
    "a token without a digit": "qXbTRpWzLmKaYvNeHs",
    "standard base64": "Ab+cd/EfGh+IjKlMnOpQ==",
    "a hex digest": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
    "a UUID": "3f2504e0-4f89-11d3-9a0c-0305e82c3301",
    "an email address": "someone@mail.invalid",
    "a numeric Google account id": '"sub":"110169484474386276334"',
    "an address": "198.51.100.7",
    "an IPv6 address": "2001:db8:aa:bb::1",
    "a host other than loopback": "https://api.neon-arcade.net/v1/me",
    "a bare workers.dev host": "neon-arcade-api.someone.workers.dev",
    "a bare pages.dev host": "poc.someone.pages.dev",
    "a live host name": live,
  };
  for (const [what, value] of Object.entries(probes)) {
    const found = wireProblems(JSON.stringify({ dir: "down", sock: 1, frame: { t: "chat", text: value } }));
    assert.ok(found.length > 0, `the scan missed ${what}`);
    for (const p of found) assert.ok(!p.includes(value), `the report for ${what} repeats the value`);
  }
  assert.deepEqual(wireProblems(text([{ dir: "down", sock: 1, payload: '{"t":"state","link":"https://share.test/?room=<room:1>","name":"Minh Châu","at":1796007600000,"mine":4398046511104,"otherDevicesSignedOut":true}' }])), []);
});

test("the page's simple requests: a key, a ticket, a room code and a table id in a body are replaced", () => {
  const key = `nak_${"Ab0".repeat(14)}x`;
  const ticket = "Tk9_qWxYz012345678abCD";
  const lines = [
    { dir: "req", step: 1, route: "POST /v1/me", payload: JSON.stringify({ key }) },
    { dir: "req", step: 2, route: "POST /v1/runs/finish", payload: JSON.stringify({ ticket, score: 40, won: false, seconds: 3, key }) },
    { dir: "req", step: 3, route: "POST /v1/tables/join", payload: JSON.stringify({ code: "ABCD2345", game: "tien_len", key }) },
    { dir: "req", step: 4, route: "POST /v1/tables/resume", payload: JSON.stringify({ table: "p-beginner-AbCdEfGh12", key }) },
  ];
  const out = text(lines);
  for (const value of [key, ticket, "ABCD2345", "AbCdEfGh12"]) assert.ok(!out.includes(value), `${value} was left in`);
  assert.deepEqual(wireProblems(out), []);
});

test("a room code typed in lower case in a join body or a /rooms/ path becomes its own code's typed placeholder", () => {
  const out = text([
    { dir: "res", step: 1, route: "POST /v1/tables/rooms", status: 200, payload: JSON.stringify({ code: "ABCD2345" }) },
    { dir: "res", step: 2, route: "POST /v1/tables/rooms", status: 200, payload: JSON.stringify({ code: "WXYZ6789" }) },
    { dir: "req", step: 3, route: "POST /v1/tables/join", payload: JSON.stringify({ key: `nak_${"Ab0".repeat(14)}x`, code: "abcd2345" }) },
    { dir: "req", step: 4, route: "POST /v1/tables/rooms/wxyz6789", payload: null },
  ]);
  assert.match(out, /"code":"<room:1>"/);
  assert.match(out, /"code":"<room:2>"/);
  assert.match(out, /"code":"<room:1:typed>"/);
  assert.match(out, /"route":"POST \/v1\/tables\/rooms\/<room:2:typed>"/);
  assert.ok(!/abcd2345|wxyz6789/i.test(out));
  assert.deepEqual(wireProblems(out), []);
});

test("the body form's finish route is not a ticket: it comes through as it is, and the tickets in its bodies keep their numbers", () => {
  const out = text([
    { dir: "req", step: 1, route: "POST /v1/runs/finish", payload: JSON.stringify({ ticket: "Tk9_qWxYz012345678abCD", score: 40 }) },
    { dir: "res", step: 1, route: "POST /v1/runs/finish", status: 200, payload: "{}" },
    { dir: "req", step: 2, route: "POST /v1/runs/finish", payload: JSON.stringify({ ticket: "Zq8-pVwXy987654321cdEF", score: 41 }) },
  ]).split("\n");
  for (const line of out.slice(1, 4)) assert.match(line, /"route":"POST \/v1\/runs\/finish"/);
  assert.match(out[1], /"ticket":"<ticket:1>"/);
  assert.match(out[3], /"ticket":"<ticket:2>"/);
  assert.deepEqual(wireProblems(out.join("\n")), []);
});
