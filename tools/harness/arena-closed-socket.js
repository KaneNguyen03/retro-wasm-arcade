"use strict";

const fs = require("fs");
const net = require("net");
const path = require("path");
const tls = require("tls");
const crypto = require("crypto");
const { textFrame, readFrames } = require("./lib/ws-frames");
const REPO = path.resolve(__dirname, "../..");
const ROOM = fs.readFileSync(path.join(REPO, "services", "arena", "src", "room.ts"), "utf8");
const AFTER_CLOSE_MOST = Number(/AFTER_CLOSE_MOST = (\d+)/.exec(ROOM)[1]);
const WAITING = Number(/WAITING_MESSAGES = (\d+)/.exec(ROOM)[1]);
const WIRE = Number(/ARENA_WIRE_VERSION: (\d+),/.exec(fs.readFileSync(path.join(REPO, "web", "arcade_proto.js"), "utf8"))[1]);

const USAGE = `usage: node tools/harness/arena-closed-socket.js [api-base]

Opens a Bomb Factory room as a new guest, sends ${WAITING + 1} messages so the room
closes the socket (4008), never answers that Close, sends ${AFTER_CLOSE_MOST + 1} more and
says whether the connection then ends (docs/game-services.md, "Deploying the
switch-on"). With no api-base: the PoC's server, from web/arcade_net.js.
Exit 0: the connection ended; 1: it stayed open; 2: the run could not start.`;

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const say = (...words) => console.log(new Date().toISOString(), ...words);

async function main() {
  const arg = process.argv[2];
  if (process.argv.length > 3 || arg === "-h" || arg === "--help") {
    console.log(USAGE);
    return process.argv.length > 3 ? 2 : 0;
  }
  const source = fs.readFileSync(path.join(REPO, "web", "arcade_net.js"), "utf8");
  const base = new URL(arg || (/POC_API_BASE *= *"([^"]+)"/.exec(source) || [])[1]);
  const local = ["127.0.0.1", "localhost"].includes(base.hostname);
  const origin = local ? "http://localhost:5173" : "https://poc.neon-arcade-f2w.pages.dev";
  const post = async (route, body) => {
    const res = await fetch(new URL(route, base), { method: "POST", headers: { Origin: origin, "Content-Type": "text/plain" }, body: JSON.stringify(body) });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  const account = await post("/v1/accounts", {});
  if (account.status !== 201) return say("no guest account:", account.status), 2;
  await post("/v1/me/nickname", { key: account.data.key, nickname: "Probe" });
  const room = await post("/v1/arena/rooms", { key: account.data.key, v: WIRE });
  if (room.status !== 200) return say("no room:", room.status, room.data && room.data.error), 2;
  say("admitted to a new room");

  const port = Number(base.port) || (base.protocol === "https:" ? 443 : 80);
  const sock = base.protocol === "https:" ? tls.connect({ host: base.hostname, port, servername: base.hostname, ALPNProtocols: ["http/1.1"] }) : net.connect({ host: base.hostname, port });
  const seen = { upgraded: false, room: false, close: null, ended: null };
  let buffer = Buffer.alloc(0);
  sock.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    if (!seen.upgraded) {
      const end = buffer.indexOf("\r\n\r\n");
      if (end < 0) return;
      seen.upgraded = /^HTTP\/1\.1 101/.test(buffer.subarray(0, end).toString("latin1"));
      buffer = buffer.subarray(end + 4);
    }
    const { frames, rest } = readFrames(buffer);
    buffer = rest;
    for (const f of frames) {
      if (f.op === 8 && seen.close === null) seen.close = { code: f.payload.length >= 2 ? f.payload.readUInt16BE(0) : null, at: Date.now() };
      if (f.op === 1 && f.payload.toString().includes('"t":"room"')) seen.room = true;
    }
  });
  sock.on("end", () => (seen.ended ??= Date.now()));
  sock.on("close", () => (seen.ended ??= Date.now()));
  sock.on("error", () => (seen.ended ??= Date.now()));
  const target = `${room.data.socket}?ticket=${encodeURIComponent(room.data.ticket)}`;
  sock.write(`GET ${target} HTTP/1.1\r\nHost: ${base.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${crypto.randomBytes(16).toString("base64")}\r\nSec-WebSocket-Version: 13\r\nOrigin: ${origin}\r\n\r\n`);
  for (let i = 0; i < 50 && !(seen.upgraded && seen.room); i++) await sleep(100);
  if (!seen.upgraded) return say("the socket was not upgraded"), sock.destroy(), 2;
  say("socket open, seated");

  for (let i = 0; i < WAITING + 1 && seen.close === null; i++) {
    sock.write(textFrame('{"t":"x"}'));
    await sleep(300);
  }
  for (let i = 0; i < 50 && seen.close === null; i++) await sleep(100);
  if (seen.close === null) return say("the room never closed the socket"), sock.destroy(), 2;
  say(`closed by the room with ${seen.close.code}; the Close is not answered`);

  let sent = 0;
  let last = 0;
  for (; sent < AFTER_CLOSE_MOST + 1 && seen.ended === null; sent++) {
    sock.write(textFrame('{"t":"x"}'));
    last = Date.now();
    await sleep(200);
  }
  say(`sent ${sent} messages after the close`);
  for (let i = 0; i < 300 && seen.ended === null; i++) await sleep(100);
  sock.destroy();
  if (seen.ended !== null) {
    say(`RESULT: the connection ended ${Math.max(0, seen.ended - last)} ms after the last of ${sent} messages sent after the close`);
    return 0;
  }
  say(`RESULT: the connection stayed open 30 s after ${sent} messages sent after the close`);
  return 1;
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(String(e && e.message ? e.message : e));
    process.exit(2);
  },
);
