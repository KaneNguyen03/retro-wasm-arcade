#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const { serve } = require("./lib/server");
const { Driver } = require("./lib/driver");
const { writeReport } = require("./lib/report");
const { probeOf, tableMove, nameFirst } = require("./lib/table");

const REPO = path.resolve(__dirname, "../..");
const STEP_MS = 33;
const DESKTOP = { name: "desktop-1280", width: 1280, height: 720, dpr: 1, touch: false };
const PHONE = { name: "phone-portrait", width: 390, height: 844, dpr: 2, touch: true };

const bits = (mask) => (mask ? BigInt(mask).toString(2).split("").filter((c) => c === "1").length : 0);

async function runEndOfHand(browser, site, api, opts) {
  const rec = { viewport: "desktop+phone", screen: "online-end-of-hand", checks: [], shots: [], issues: [], notes: [], frames: 0, seconds: 0, frameMs: null };
  const check = (name, ok, detail = "") => rec.checks.push({ name, ok: Boolean(ok), detail: String(detail) });
  const started = Date.now();
  const players = [];
  const open = async (viewport) => {
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, deviceScaleFactor: viewport.dpr, hasTouch: viewport.touch, isMobile: viewport.touch });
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
    const file = `${p.viewport.name}--online-end-of-hand-${name}.png`;
    await p.page.screenshot({ path: path.join(opts.out, file), timeout: 120000 });
    rec.shots.push({ file, label: `${p.viewport.name}: ${label}` });
  };
  const query = (extra) => ({ seed: 1, step: STEP_MS, glow: 1, api: api.url, ...extra });
  try {
    const a = await open(DESKTOP);
    const b = await open(PHONE);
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
    pa = await until(a, (x) => x.humans === 2, 300);
    for (let i = 0; i < 6 && pa.players !== 3; i++) {
      const want = pa.players > 3 ? "bot" : "empty";
      const seat = pa.setup.find((s) => s.kind === want);
      if (!seat) break;
      const [x, y] = want === "bot" ? seat.off : seat.add;
      const before = pa.players;
      await a.d.point(x, y, 1);
      pa = await until(a, (q) => q.players !== before, 300);
    }
    check("TL-F-M3: the host sets up a three-player hand (two people and a bot)", pa.players === 3, `players ${pa.players}`);
    await a.d.point(pa.start[0], pa.start[1], 1);
    pa = await until(a, (x) => x.screen === "playing", 600);
    pb = await until(b, (x) => x.screen === "playing", 600);
    for (let i = 0; i < 2000 && !(pa.screen === "results" && pb.screen === "results"); i++) {
      const moved = (await tableMove(a.d)) | (await tableMove(b.d));
      if (!moved) await Promise.all([a.d.frames(10), b.d.frames(10)]);
      pa = probeOf(await a.d.state());
      pb = probeOf(await b.d.state());
    }
    check("TL-F-M3: the hand is played to the results on both pages", pa.screen === "results" && pb.screen === "results", `${pa.screen} / ${pb.screen}`);
    await Promise.all([a.d.frames(60), b.d.frames(60)]);
    const shown = [];
    for (const p of [a, b]) {
      const who = p.viewport.name;
      const end = p.states.find((m) => m.phase === "results" && m.result);
      const pr = probeOf(await p.d.state());
      if (!end || !pr) {
        check(`TL-F-M3 ${who}: a results state and a probe`, false, `${Boolean(end)} ${Boolean(pr)}`);
        continue;
      }
      shown.push(pr.shown);
      const last = end.last;
      if (last && last.move >= 0) {
        const lp = pr.last_play;
        check(`TL-F-M3 ${who}: the server's final play is on the pile, labelled`, lp && lp.seat === last.seat && lp.cards === last.move && lp.tag === true, JSON.stringify({ last, pile: lp }));
      } else {
        rec.notes.push(`${who}: the hand ended on a pass (${JSON.stringify(last)})`);
      }
      const hands = end.result.hands || [];
      check(`TL-F-M3 ${who}: every remaining hand is face up at its seat`, [0, 1, 2, 3].every((s) => pr.shown[s] === (hands[s] || 0)), JSON.stringify({ shown: pr.shown, hands }));
      const out = end.result.outWith || [];
      check(`TL-F-M3 ${who}: each seat that went out shows the play it went out with`, pr.reveal && [0, 1, 2, 3].every((s) => pr.reveal.out[s] === bits(out[s])), JSON.stringify({ out: pr.reveal && pr.reveal.out, outWith: out }));
      await shot(p, "results", "the end of a three-player hand: the last play, every hand left, the sheet");
    }
    check("TL-F-M3: both pages show the same cards face up", shown.length === 2 && JSON.stringify(shown[0]) === JSON.stringify(shown[1]), JSON.stringify(shown));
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
  const opts = { dist: path.join(REPO, "dist"), out: path.join(REPO, "harness-out", "end-of-hand"), api: null };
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
  console.error(`end-of-hand.js: ${message}\nusage: node tools/harness/end-of-hand.js --api <url> [--dist dir] [--out dir]`);
  process.exit(2);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(path.join(opts.dist, "index.html"))) {
    console.error(`end-of-hand.js: ${opts.dist} has no index.html. Run: trunk build --release`);
    return 1;
  }
  let chromium;
  try {
    ({ chromium } = require("playwright"));
  } catch (e) {
    console.error("end-of-hand.js: the playwright package is missing. Run: npm ci --prefix tools/harness");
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
    records = await runEndOfHand(browser, site, { url: opts.api }, opts);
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
  console.log(`${summary.ok ? "END-OF-HAND CHECK PASSED" : "END-OF-HAND CHECK FAILED"}; contact sheet: ${sheet}`);
  return summary.ok ? 0 : 1;
}

module.exports = runEndOfHand;

if (require.main === module) {
  main().then(
    (code) => process.exit(code),
    (e) => {
      console.error(e);
      process.exit(1);
    },
  );
}
