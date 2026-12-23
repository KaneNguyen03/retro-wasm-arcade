"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { SOCKETS } = require("./sockets");

function page() {
  class Native extends EventTarget {
    constructor(url) {
      super();
      this.url = url;
      this.sent = [];
    }
    send(data) {
      this.sent.push(data);
    }
    close(code, reason) {
      this.closed = [code, reason];
    }
  }
  const window = { WebSocket: Native };
  vm.runInNewContext(SOCKETS, { window, MessageEvent, setTimeout });
  const open = () => {
    const ws = new window.WebSocket("ws://room");
    const read = [];
    ws.addEventListener("message", (e) => read.push(JSON.parse(e.data).t));
    return { ws, read };
  };
  return { window, open };
}

const say = (ws, ...kinds) => {
  for (const t of kinds) ws.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ t, n: 1 }) }));
};

test("with no gate every message reaches the page as it comes", () => {
  const { window, open } = page();
  const { ws, read } = open();
  say(ws, "room", "count", "tick", "over", "end");
  assert.deepEqual(read, ["room", "count", "tick", "over", "end"]);
  assert.equal(window.__sockets.length, 1);
  assert.equal(ws.__held.length, 0);
});

test("a gate after count lets the count through and holds every later message until the release, then hands them on in order", () => {
  const { window, open } = page();
  const { ws, read } = open();
  window.__gate = { after: "count" };
  ws.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ n: 1 }) }));
  assert.deepEqual(read.splice(0), [undefined], "a message with no kind passes and starts no hold");
  say(ws, "room", "count", "tick", "tick", "over");
  assert.deepEqual(read, ["room", "count"]);
  assert.equal(ws.__held.length, 3);
  window.__release();
  assert.deepEqual(read, ["room", "count", "tick", "tick", "over"]);
  say(ws, "end");
  assert.deepEqual(read.at(-1), "end", "the gate is lifted");
  assert.equal(window.__gate, null);
});

test("a gate at end holds end itself and what follows, and lets earlier messages through", () => {
  const { window, open } = page();
  const { ws, read } = open();
  window.__gate = { at: "end" };
  ws.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ n: 1 }) }));
  assert.deepEqual(read.splice(0), [undefined], "a message with no kind passes and starts no hold");
  say(ws, "tick", "over", "end", "room");
  assert.deepEqual(read, ["tick", "over"]);
  window.__release();
  assert.deepEqual(read, ["tick", "over", "end", "room"]);
});

test("each socket holds its own messages, and the release hands on every socket's", () => {
  const { window, open } = page();
  const [one, two] = [open(), open()];
  window.__gate = { after: "count" };
  say(one.ws, "count", "tick");
  say(two.ws, "tick", "count", "tick", "over");
  assert.deepEqual([one.read, two.read], [["count"], ["tick", "count"]]);
  window.__release();
  assert.deepEqual([one.read, two.read], [["count", "tick"], ["tick", "count", "tick", "over"]]);
});

test("a frozen socket drops what it receives and what the page sends", () => {
  const { open } = page();
  const { ws, read } = open();
  ws.__frozen = true;
  say(ws, "tick");
  ws.send("{}");
  assert.deepEqual([read, ws.sent], [[], []]);
  ws.__frozen = false;
  say(ws, "tick");
  ws.send("{}");
  assert.deepEqual([read, ws.sent], [["tick"], ["{}"]]);
});
