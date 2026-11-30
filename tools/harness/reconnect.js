#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const { serve } = require("./lib/server");
const { Driver } = require("./lib/driver");
const { writeReport } = require("./lib/report");

const REPO = path.resolve(__dirname, "../..");
const STEP_MS = 33;
const QUIET_MS = 20_000;
const ANSWER_MS = 10_000;
const DESKTOP = { name: "desktop", width: 1100, height: 700, dpr: 1, touch: false };
const PHONE = { name: "phone-portrait", width: 390, height: 844, dpr: 2, touch: true };

const SOCKETS = `(() => {
  const Native = window.WebSocket;
  window.__sockets = [];
  window.__flap = false;
  class Watched extends Native {
    constructor(...args) {
      super(...args);
      window.__sockets.push(this);
      this.addEventListener("message", (e) => {
        if (this.__frozen) e.stopImmediatePropagation();
      });
      this.addEventListener("open", () => {
        if (window.__flap) setTimeout(() => this.close(3000, "flap"), 100);
      });
    }
    send(data) {
      if (!this.__frozen) super.send(data);
    }
  }
  window.WebSocket = Watched;
})();`;

function probeOf(st) {
  try {
    return st.probe ? JSON.parse(st.probe) : null;
  } catch (e) {
    return null;
  }
}

async function tableMove(d) {
  const p = probeOf(await d.state());
  if (!p || p.screen !== "playing" || !p.ready) return false;
  const want = new Set(p.hint || []);
  const same = (q) => q.cards.every((c, k) => c.sel === want.has(k));
  if (!p.lead && want.size > 0) {
    const first = Math.min(...want);
    for (let n = 0; n < 24; n++) {
      const q = probeOf(await d.state());
      if (!q || !q.ready) return true;
      if (same(q)) {
        await d.point(q.play[0], q.play[1], 1);
        return true;
      }
      await d.point(q.cards[first].x, q.cards[first].y, 1);
    }
  }
  for (let k = 0; k < p.cards.length; k++) {
    if (p.cards[k].sel !== want.has(k)) {
      await d.point(p.cards[k].x, p.cards[k].y, 1);
      const again = probeOf(await d.state());
      if (!again || !again.ready) return true;
      p.cards = again.cards;
    }
  }
  const [x, y] = p.hint ? p.play : p.pass;
  await d.point(x, y, 1);
  return true;
}

async function nameFirst(page, name) {
  await page.waitForSelector("#arcade-name-sheet input", { timeout: 60000 });
  if (name) await page.fill("#arcade-name-sheet input", name);
  await page.click("#arcade-name-ok");
  await page.waitForSelector("#arcade-name-sheet", { state: "detached", timeout: 60000 });
}

async function runReconnect(browser, site, api, opts) {
  const rec = { viewport: "desktop+phone", screen: "online-reconnect", checks: [], shots: [], issues: [], notes: [], frames: 0, seconds: 0, frameMs: null };
  const check = (name, ok, detail = "") => rec.checks.push({ name, ok: Boolean(ok), detail: String(detail) });
  const started = Date.now();
  const players = [];
  const open = async (viewport, watched) => {
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, deviceScaleFactor: viewport.dpr, hasTouch: viewport.touch, isMobile: viewport.touch });
    if (watched) await context.addInitScript(SOCKETS);
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    const states = [];
    page.on("websocket", (ws) =>
      ws.on("framereceived", (f) => {
        try {
          const m = JSON.parse(String(f.payload));
          if (m.t === "state") states.push(m);
        } catch (e) {
          rec.issues.push({ kind: "protocol", text: "non-JSON websocket message" });
        }
      }),
    );
    page.on("pageerror", (e) => rec.issues.push({ kind: "page error", text: String(e) }));
    const p = { viewport, context, page, d: new Driver(page, cdp, viewport), states };
    players.push(p);
    return p;
  };
  const until = async (p, test, maxFrames = 600) => {
    for (let i = 0; i < maxFrames; i++) {
      const pr = probeOf(await p.d.state());
      if (pr && test(pr)) return pr;
      await p.d.frames(1);
    }
    return probeOf(await p.d.state());
  };
  const shot = async (p, name, label) => {
    const file = `${p.viewport.name}--online-reconnect-${name}.png`;
    await p.page.screenshot({ path: path.join(opts.out, file), timeout: 120000 });
    rec.shots.push({ file, label: `${p.viewport.name}: ${label}` });
  };
  const sockets = (p) => p.page.evaluate(() => window.__sockets.length);
  const query = (extra) => ({ seed: 1, step: STEP_MS, glow: 1, api: api.url, ...extra });
  const drive = async (a, b) => {
    const moved = (await tableMove(a.d)) | (await tableMove(b.d));
    if (!moved) await Promise.all([a.d.frames(10), b.d.frames(10)]);
  };
  try {
    const a = await open(DESKTOP, false);
    const b = await open(PHONE, true);
    await a.d.open(site.url, query({ game: "tien_len" }));
    let pa = await until(a, (x) => x.phase === "rooms" && x.rooms, 120);
    await a.d.point(pa.rooms[3][0], pa.rooms[3][1], 1);
    pa = await until(a, (x) => x.online && x.screen === "lobby", 60);
    await a.d.point(pa.create[0], pa.create[1], 1);
    await nameFirst(a.page, "Lan");
    pa = await until(a, (x) => x.screen === "waiting" && x.code, 600);
    const code = pa.code;
    await b.d.open(site.url, query({ room: code }));
    await nameFirst(b.page, "Minh");
    let pb = await until(b, (x) => x.online && x.screen === "waiting" && x.humans === 2, 600);
    check("both pages sit at one private room", pb && pb.code === code && pb.humans === 2, JSON.stringify(pb && { code: pb.code, humans: pb.humans }));
    pa = await until(a, (x) => x.humans === 2, 300);
    await a.d.point(pa.start[0], pa.start[1], 1);
    pa = await until(a, (x) => x.screen === "playing", 600);
    pb = await until(b, (x) => x.screen === "playing", 600);
    const bSeat = pb.you;
    for (let i = 0; i < 400 && !(pa.screen === "playing" && pb.screen === "playing" && pa.ply >= 3 && pb.ply >= 3); i++) {
      await drive(a, b);
      pa = probeOf(await a.d.state());
      pb = probeOf(await b.d.state());
    }
    check("SV-C-07: the hand is under way on both pages before the network drops", pa.screen === "playing" && pb.screen === "playing" && pa.ply >= 3, `${pa.screen} ${pa.ply} / ${pb.screen} ${pb.ply}`);

    await b.page.evaluate(() => {
      window.__sockets.at(-1).__frozen = true;
    });
    const frozenAt = Date.now();
    let reopenedAt = null;
    let caughtUpAt = null;
    while (Date.now() - frozenAt < 120_000) {
      await drive(a, b);
      const n = await sockets(b);
      if (n >= 2 && reopenedAt === null) reopenedAt = Date.now();
      pa = probeOf(await a.d.state());
      pb = probeOf(await b.d.state());
      const same = pa && pb && ((pa.hand === pb.hand && pa.ply === pb.ply && pb.screen === "playing") || (pa.screen === "results" && pb.screen === "results"));
      if (reopenedAt !== null && same) {
        caughtUpAt = Date.now();
        break;
      }
    }
    const reopenS = reopenedAt === null ? null : (reopenedAt - frozenAt) / 1000;
    rec.notes.push(`half-open socket: a new socket after ${reopenS} s, caught up ${caughtUpAt === null ? "never" : `${((caughtUpAt - reopenedAt) / 1000).toFixed(1)} s later`}`);
    check("SV-C-07: a half-open socket is noticed and the page opens a new one within QUIET_MS + ANSWER_MS + 5 s", reopenS !== null && reopenS <= (QUIET_MS + ANSWER_MS + 5_000) / 1000, `${reopenS} s`);
    check("SV-C-07: within 10 s of the new socket the page is at the same hand and move as the other page", caughtUpAt !== null && caughtUpAt - reopenedAt <= 10_000, JSON.stringify({ a: pa && [pa.screen, pa.hand, pa.ply], b: pb && [pb.screen, pb.hand, pb.ply] }));
    const seen = a.states.at(-1);
    check("SV-C-07: the other page shows the player connected again", seen && seen.seats[bSeat] && seen.seats[bSeat].connected === true, JSON.stringify(seen && seen.seats.map((x) => x.connected)));
    await shot(b, "caught-up", "the phone after a half-open socket: back in the hand");

    await b.page.evaluate(() => {
      window.__flap = true;
      window.__sockets.at(-1).close(3000, "flap");
    });
    const n0 = await sockets(b);
    const flapAt = Date.now();
    while (Date.now() - flapAt < 60_000) await Promise.all([a.d.frames(10), b.d.frames(10)]);
    const n1 = await sockets(b);
    await b.page.evaluate(() => {
      window.__flap = false;
    });
    rec.notes.push(`flapping network: ${n1 - n0} new sockets in 60 s`);
    check("SV-C-M8: a socket the network closes right after it opens makes the page back off (at most 12 new sockets in 60 s)", n1 - n0 <= 12, `${n1 - n0} new sockets`);
    await shot(b, "flapping", "the phone on a flapping network: reconnecting, backing off");
  } catch (e) {
    rec.issues.push({ kind: "harness", text: String(e && e.stack ? e.stack : e) });
  } finally {
    for (const p of players) await p.context.close().catch(() => {});
  }
  rec.seconds = (Date.now() - started) / 1000;
  rec.ok = rec.checks.length > 0 && rec.checks.every((c) => c.ok) && rec.issues.length === 0;
  return [rec];
}

function parseArgs(argv) {
  const opts = { dist: path.join(REPO, "dist"), out: path.join(REPO, "harness-out", "reconnect"), api: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      if (i + 1 >= argv.length) usage(`${arg} needs a value`);
      return argv[++i];
    };
    if (arg === "--api") opts.api = value();
    else if (arg === "--out") opts.out = path.resolve(value());
    else if (arg === "--dist") opts.dist = path.resolve(value());
    else usage(`unknown option ${arg}`);
  }
  if (!opts.api) usage("--api is required: the URL of a local `wrangler dev --local` (ALLOW_LOCALHOST=true)");
  return opts;
}

function usage(message) {
  console.error(`reconnect.js: ${message}\nusage: node tools/harness/reconnect.js --api <url> [--dist dir] [--out dir]`);
  process.exit(2);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(path.join(opts.dist, "index.html"))) {
    console.error(`reconnect.js: ${opts.dist} has no index.html. Run: trunk build --release`);
    return 1;
  }
  let chromium;
  try {
    ({ chromium } = require("playwright"));
  } catch (e) {
    console.error("reconnect.js: the playwright package is missing. Run: npm ci --prefix tools/harness");
    return 3;
  }
  const custom = process.env.HARNESS_CHROMIUM_ARGS;
  const args = custom !== undefined ? custom.split(/\s+/).filter(Boolean) : ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"];
  const browser = await chromium.launch({ args });
  fs.rmSync(opts.out, { recursive: true, force: true });
  fs.mkdirSync(opts.out, { recursive: true });
  const site = await serve(opts.dist);
  const started = Date.now();
  let records;
  try {
    records = await runReconnect(browser, site, { url: opts.api }, opts);
  } finally {
    await browser.close().catch(() => {});
    await site.close();
  }
  const summary = {
    ok: records.every((r) => r.ok),
    seconds: (Date.now() - started) / 1000,
    seed: 1,
    chromium: args.join(" "),
    wasmBytes: fs.statSync(path.join(opts.dist, "retro-wasm-arcade.wasm")).size,
    wasmBudgetBytes: null,
    viewports: [DESKTOP, PHONE],
    records,
  };
  fs.writeFileSync(path.join(opts.out, "results.json"), JSON.stringify(summary, null, 2));
  const sheet = writeReport(opts.out, summary);
  console.log(`${summary.ok ? "RECONNECT CHECK PASSED" : "RECONNECT CHECK FAILED"}; contact sheet: ${sheet}`);
  return summary.ok ? 0 : 1;
}

module.exports = runReconnect;

if (require.main === module) {
  main().then(
    (code) => process.exit(code),
    (e) => {
      console.error(e);
      process.exit(1);
    },
  );
}
