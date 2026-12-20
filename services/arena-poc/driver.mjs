#!/usr/bin/env node
const USAGE = `usage: ARENA_POC_BASE=<the PoC platform's address> ARENA_POC_KEY=<the deploy's key> node services/arena-poc/driver.mjs <mode> [options]
  socket --via object|service                     one socket: open, one message, its answer, close
  match  --via object|service [--matches 1] [--sockets 4] [--messages 500] [--seconds 120]
                                                  scripted matches: every socket sends its messages evenly while the room's clock ticks
  calls  --via service|object|back [--requests 10] [--calls 20]
                                                  platform to Arena through the service binding or the object, or the room back to the platform
Every mode prints what it will cost at the worst reading before it starts, and what it sent when it ends (docs/arena-poc.md).`;

const GB = 0.128;
const TICK_MS = 50;
const [mode, ...rest] = process.argv.slice(2);

function fail(message) {
  console.error(message);
  process.exit(1);
}

function option(name, fallback) {
  const at = rest.indexOf(`--${name}`);
  return at < 0 ? fallback : rest[at + 1];
}

function whole(name, fallback, most) {
  const n = Number(option(name, fallback));
  if (!Number.isInteger(n) || n < 1 || n > most) fail(`--${name} is a whole number from 1 to ${most}`);
  return n;
}

const base = (process.env.ARENA_POC_BASE ?? "").replace(/\/+$/, "");
const key = process.env.ARENA_POC_KEY ?? "";
const via = option("via", "");
const now = () => new Date().toISOString();
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

function open(room) {
  return new Promise((done, failed) => {
    const ws = new WebSocket(`${base.replace(/^http/, "ws")}/v1/arena-poc/socket?room=${room}&via=${via}&key=${key}`);
    const socket = { ws, ticks: 0, sent: 0, end: null, said: null, closed: null };
    ws.addEventListener("open", () => done(socket));
    ws.addEventListener("error", () => failed(new Error(`the socket to room ${room} did not open (is the PoC deployed, and the key the deploy's?)`)));
    ws.addEventListener("close", (e) => (socket.closed = e.code));
    ws.addEventListener("message", (e) => {
      const packet = JSON.parse(String(e.data));
      if (packet.t === "tick") socket.ticks += 1;
      if (packet.t === "end") socket.end = packet;
      if (packet.t === "hello") socket.said = packet;
    });
  });
}

async function until(what, test, ms) {
  const stop = Date.now() + ms;
  while (!test()) {
    if (Date.now() > stop) fail(`gave up waiting for ${what}`);
    await sleep(20);
  }
}

async function socket() {
  console.log(`worst reading: ${via === "service" ? 2 : 1} Worker requests, 2 Durable Object requests, no clock`);
  const s = await open(`socket-${via}`);
  s.ws.send(JSON.stringify({ t: "hello" }));
  await until("the room's answer", () => s.said !== null, 10_000);
  s.ws.close(1000);
  console.log(`${now()} via ${via}: the room answered ${JSON.stringify(s.said)}`);
  console.log(`sent: 1 socket, 1 message`);
}

async function match() {
  const matches = whole("matches", 1, 2);
  const sockets = whole("sockets", 4, 8);
  const messages = whole("messages", 500, 600);
  const seconds = whole("seconds", 120, 120);
  const ticks = (seconds * 1000) / TICK_MS;
  const incoming = sockets * messages + 1;
  console.log(`a match: ${sockets} sockets, ${messages} messages each over ${seconds} s (${(messages / seconds).toFixed(2)} a second a socket), ${ticks} ticks of ${TICK_MS} ms`);
  console.log(`worst reading for ${matches}: ${matches * sockets * (via === "service" ? 2 : 1)} Worker requests, ${matches * (sockets + incoming)} Durable Object requests (${matches * (sockets + Math.ceil(incoming / 20))} if 20 messages count as one), about ${(matches * (seconds + 10) * GB).toFixed(1)} GB-s`);
  for (let m = 1; m <= matches; m++) {
    const room = `m-${Date.now().toString(36)}-${m}`;
    const all = [];
    for (let k = 0; k < sockets; k++) all.push(await open(room));
    const from = now();
    const t0 = Date.now();
    all[0].ws.send(JSON.stringify({ t: "start", ticks, every: TICK_MS }));
    const gap = (seconds * 1000 - 2000) / messages;
    while (all.some((s) => s.sent < messages)) {
      const at = Date.now() - t0;
      all.forEach((s, k) => {
        while (s.sent < messages && at >= (k / sockets + s.sent) * gap) {
          s.ws.send(JSON.stringify({ t: "in", n: s.sent }));
          s.sent += 1;
        }
      });
      await sleep(10);
    }
    await until("the room's last packet", () => all.every((s) => s.end !== null || s.closed !== null), 30_000);
    const end = all[0].end;
    for (const s of all) s.ws.close(1000);
    console.log(`match ${m} of ${matches}, room ${room}, via ${via}: ${from} to ${now()}`);
    console.log(`sent: ${sockets} sockets, ${all.map((s) => s.sent).join(" + ")} messages and 1 to start the clock = ${incoming} incoming messages`);
    console.log(`the room: ${JSON.stringify(end)}; ticks each socket got: ${all.map((s) => s.ticks).join(", ")}`);
    if (!end || end.why !== "done" || end.incoming !== incoming || all.some((s) => s.ticks !== ticks)) fail(`this match is not a clean measurement: the room should have counted ${incoming} messages and every socket ${ticks} ticks. Do not use its numbers.`);
    console.log(`the room's clock ran ${end.clockMs} ms: ${((end.clockMs / 1000) * GB).toFixed(2)} GB-s at 128 MB, before whatever the object stays awake after it`);
    if (m < matches) await sleep(15_000);
  }
}

async function calls() {
  const requests = whole("requests", 10, 10);
  const each = whole("calls", 20, 20);
  const inner = requests * each;
  const worst = { service: [requests + inner, 0], object: [requests + inner, inner], back: [requests + inner, requests] }[via];
  console.log(`${requests} requests to the platform, each making ${each} calls via ${via}: ${inner} calls`);
  console.log(`worst reading: ${worst[0]} Worker requests (${requests} if the calls are free), ${worst[1]} Durable Object requests`);
  const from = now();
  let ok = 0;
  for (let r = 0; r < requests; r++) {
    const res = await fetch(`${base}/v1/arena-poc/calls?room=calls&via=${via}&n=${each}`, { method: "POST", headers: { "x-arena-poc-key": key } });
    if (!res.ok) fail(`request ${r + 1} was answered ${res.status}: ${await res.text()}`);
    ok += (await res.json()).ok;
  }
  console.log(`via ${via}: ${from} to ${now()}`);
  console.log(`sent: ${requests} requests, ${ok} of ${inner} calls answered`);
  if (ok !== inner) fail("not every call was answered: do not use these numbers");
}

const modes = { socket: [socket, ["object", "service"]], match: [match, ["object", "service"]], calls: [calls, ["service", "object", "back"]] };
if (!modes[mode]) fail(USAGE);
if (!modes[mode][1].includes(via)) fail(`${mode}: --via is one of ${modes[mode][1].join(", ")}\n${USAGE}`);
if (!/^https?:\/\/[^/]+$/.test(base)) fail(`ARENA_POC_BASE is the PoC platform's address, with no path\n${USAGE}`);
if (!/^[A-Za-z0-9_-]{24,64}$/.test(key)) fail(`ARENA_POC_KEY is the key the PoC was deployed with\n${USAGE}`);
await modes[mode][0]();
