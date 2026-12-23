#!/usr/bin/env node
// Online browser check: the arcade against a local arcade server.
//
// Starts `wrangler dev --local` from server/ (Miniflare and a throwaway D1
// database in a temporary folder: no Cloudflare account, no network), serves
// dist/, and opens the arcade with `?api=<that server>` in headless Chromium.
// At every screen size it plays a run and checks that the server recorded
// it, then photographs the live Ranking and the Profile's account card. On
// the desktop it also syncs a nickname, shows the recovery code, moves to
// another account with a code, and plays with the server unreachable (points
// must stay on the device, as without a server). Then two pages (a desktop
// and a phone) sit at one private online Tiến lên table and play a hand to
// its end and start the next (runTable below; --table-only for just that).
//
//   node tools/harness/online.js [--quick] [--table-only | --quays-only | --arena-only] [--viewports a,b] [--out dir] [--dist dir]
//
// Report: harness-out/online/index.html. Exit status as check.js: 0 passed,
// 1 failed, 2 bad usage, 3 Chromium or the server's packages are missing.
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const net = require("net");
const { spawn, spawnSync } = require("child_process");
const { serve } = require("./lib/server");
const { Driver, MS_BASE, MS_PER_FRAME, SOCIAL_GAP_FRAMES } = require("./lib/driver");
const { decodePng, measure, isBlank } = require("./lib/image");
const { writeReport, printRecord } = require("./lib/report");
const runPoker = require("./poker-online");
const runQuays = require("./quays-online");
const runArena = require("./arena-online");
const wire = require("./lib/wire");
const { ownCard, ownPlay, pointsTold, handsHeld, otherHand, retap, modal, sheetOverHand, resultsDue, nextHandAt, handAfter, lastHand, startDealt, playAgain } = require("./lib/table");

const REPO = path.resolve(__dirname, "../..");
const SERVER_DIR = path.join(REPO, "server");
const WRANGLER = path.join(SERVER_DIR, "node_modules", ".bin", "wrangler");
const STEP_MS = 33;
const MIN_RUN_MS = 3000;
const MIN_TARGET = 44;
const NOT_BUTTONS = new Set(["field", "stick", "action", "status", "combo", "reason"]);
const ACCOUNT_KEY = "retro-wasm-arcade:net.account";
const ARENA_SPEND_MOST = 250;
// Players already on the board, so the podium and the rows have names.
const SEEDED = [
  ["Lan", 1100],
  ["Minh Châu", 900],
  ["Bảo", 700],
  ["Quỳnh Anh", 500],
  ["Tuấn", 300],
];

const VIEWPORTS = [
  { name: "desktop", width: 1100, height: 700, dpr: 1, touch: false },
  { name: "phone-portrait", width: 390, height: 844, dpr: 2, touch: true },
  { name: "phone-landscape", width: 844, height: 390, dpr: 1, touch: true },
  { name: "tablet-portrait", width: 768, height: 1024, dpr: 1, touch: true },
];

function parseArgs(argv) {
  const opts = { dist: path.join(REPO, "dist"), out: path.join(REPO, "harness-out", "online"), viewports: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      if (i + 1 >= argv.length) usage(`${arg} needs a value`);
      return argv[++i];
    };
    if (arg === "--quick") opts.viewports = ["desktop"];
    else if (arg === "--table-only") opts.tableOnly = true;
    else if (arg === "--quays-only") opts.quaysOnly = true;
    else if (arg === "--arena-only") opts.arenaOnly = true;
    else if (arg === "--viewports") opts.viewports = value().split(",");
    else if (arg === "--out") opts.out = path.resolve(value());
    else if (arg === "--dist") opts.dist = path.resolve(value());
    else usage(`unknown option ${arg}`);
  }
  for (const name of opts.viewports || []) {
    if (!VIEWPORTS.some((v) => v.name === name)) usage(`unknown viewport ${name}`);
  }
  return opts;
}

function usage(message) {
  console.error(`online.js: ${message}`);
  console.error("usage: node tools/harness/online.js [--quick] [--table-only | --quays-only | --arena-only] [--viewports a,b] [--out dir] [--dist dir]");
  process.exit(2);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
    s.on("error", reject);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The environment for wrangler: no Cloudflare credentials, ever, and no
// metrics. Everything below runs locally.
function wranglerEnv() {
  const env = { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1", NO_COLOR: "1" };
  for (const k of Object.keys(env)) {
    if (/^CLOUDFLARE_|^CF_/.test(k)) delete env[k];
  }
  return env;
}

// Starts `wrangler dev --local` on a free port with a fresh database.
async function startApi({ arena = false } = {}) {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), arena ? "arcade-arena-" : "arcade-api-"));
  const forget = () => {
    try {
      fs.rmSync(state, { recursive: true, force: true });
    } catch (e) {
      console.error(`online.js: ${state} stays: ${e.message}`);
    }
  };
  try {
    return await serveApi(state, arena);
  } catch (e) {
    forget();
    throw e;
  }
}

async function serveApi(state, arena) {
  const env = wranglerEnv();
  const poc = arena ? ["--env", "poc"] : [];
  if (!arena) {
    // The card rules as WebAssembly, for the tables' Durable Object.
    const rules = spawnSync(path.join(REPO, "scripts", "build-rules-wasm.sh"), [], { cwd: REPO, encoding: "utf8" });
    if (rules.status !== 0) throw new Error(`scripts/build-rules-wasm.sh failed:\n${(rules.stdout || "") + (rules.stderr || "")}`.slice(0, 2000));
  }
  const migrate = spawnSync(WRANGLER, ["d1", "migrations", "apply", "DB", "--local", ...poc, "--persist-to", state], { cwd: SERVER_DIR, env, encoding: "utf8" });
  if (migrate.status !== 0) {
    throw new Error(`wrangler d1 migrations apply failed:\n${(migrate.stdout || "") + (migrate.stderr || "")}`.slice(0, 2000));
  }
  const port = await freePort();
  const log = [];
  const configs = arena ? ["-c", "wrangler.toml", "-c", path.join("..", "services", "arena", "wrangler.toml"), ...poc] : [];
  const vars = arena ? [] : ["--var", "RANK_BUDGET_TEST:1"];
  const child = spawn(WRANGLER, ["dev", ...configs, "--local", "--ip", "127.0.0.1", "--port", String(port), "--persist-to", state, "--show-interactive-dev-session=false", "--var", "ALLOW_LOCALHOST:true", ...vars], {
    cwd: SERVER_DIR,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (b) => log.push(String(b)));
  child.stderr.on("data", (b) => log.push(String(b)));
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120; i++) {
    if (child.exitCode !== null) break;
    try {
      const res = await fetch(`${url}/v1/health`);
      if (res.ok) {
        return {
          url,
          log,
          state,
          close: async () => {
            child.kill("SIGTERM");
            await sleep(500);
            if (child.exitCode === null) child.kill("SIGKILL");
            try {
              fs.rmSync(state, { recursive: true, force: true });
            } catch (e) {
              console.error(`online.js: ${state} stays: ${e.message}`);
            }
          },
        };
      }
    } catch (e) {
      /* not up yet */
    }
    await sleep(500);
  }
  child.kill("SIGKILL");
  throw new Error(`wrangler dev did not answer on ${url}:\n${log.join("").slice(-2000)}`);
}

async function withArena(browser, site, opts) {
  const rec = { viewport: "arena server", screen: "arena-no-preflight", checks: [], shots: [], issues: [], notes: [], frames: 0, seconds: 0, frameMs: null };
  let arena;
  try {
    arena = await startApi({ arena: true });
  } catch (e) {
    rec.issues.push({ kind: "arena server", text: e.message });
    rec.ok = false;
    printRecord(rec);
    return [rec];
  }
  console.log(`Local arena session: ${arena.url} (wrangler dev --local --env poc, both configs)`);
  try {
    const records = await runArena(browser, site, arena, opts, VIEWPORTS, targetProblems);
    const lines = arena.log.join("").split("\n");
    const preflights = lines.filter((l) => /\] OPTIONS \//.test(l));
    const created = lines.filter((l) => /\] POST \/v1\/arena\/rooms 200 /.test(l)).length;
    const admits = lines.filter((l) => /\] POST \/v1\/arena\/(rooms|join) 200 /.test(l)).length;
    const sockets = lines.filter((l) => /\] GET \/v1\/arena\/rooms\/\w+\/socket 101 /.test(l)).length;
    const read = (table, sql) => {
      const out = spawnSync(WRANGLER, ["d1", "execute", "DB", "--local", "--env", "poc", "--persist-to", arena.state, "--json", "--command", sql], { cwd: SERVER_DIR, env: wranglerEnv(), encoding: "utf8" });
      try {
        return JSON.parse(out.stdout)[0].results;
      } catch (e) {
        rec.issues.push({ kind: "arena server", text: `reading ${table}: ${(out.stdout || "") + (out.stderr || "")}`.slice(0, 600) });
        return null;
      }
    };
    const rows = read("rate_limits", "SELECT key, count FROM rate_limits WHERE key LIKE 'arena:outside:%'");
    const held = records.some((r) => r.issues.length) ? null : read("arena_holds", "SELECT COUNT(*) AS n FROM arena_holds");
    const spent = rows ? rows.reduce((n, r) => n + r.count, 0) : NaN;
    rec.checks.push({ name: "the arena session's log holds the page's own room call (POST /v1/arena/rooms)", ok: created > 0, detail: `${created} rooms opened` });
    rec.checks.push({ name: "no CORS preflight reached the arena session (its wrangler dev log)", ok: preflights.length === 0, detail: `${preflights.length} OPTIONS: ${preflights.slice(0, 3).join(" | ")}` });
    rec.checks.push({ name: `the scene spent under ${ARENA_SPEND_MOST} of the address's part outside rounds (rate_limits, arena:outside:<address>)`, ok: spent > 0 && spent < ARENA_SPEND_MOST, detail: `${spent} on ${rows ? rows.length : 0} address keys` });
    if (held) rec.checks.push({ name: "no round's hold is left once the scene's rounds have ended (arena_holds)", ok: held[0].n === 0, detail: `${held[0].n} rows` });
    rec.notes.push(`${admits} admits and ${sockets} sockets in the log; ${spent} counted of the address's part; ${preflights.length} OPTIONS`);
    rec.ok = !rec.issues.length && rec.checks.every((c) => c.ok);
    printRecord(rec);
    return [...records, rec];
  } finally {
    await arena.close();
  }
}

// A small client for the API from Node, as a second device would be.
function client(base) {
  const call = async (method, p, body, key) => {
    const res = await fetch(base + p, { method, body: JSON.stringify({ ...body, key }) });
    const text = await res.text();
    return { status: res.status, data: text ? JSON.parse(text) : null };
  };
  return {
    call,
    async player(name, score) {
      const a = (await call("POST", "/v1/accounts")).data;
      await call("POST", "/v1/me/nickname", { nickname: name }, a.key);
      const t = (await call("POST", "/v1/runs", { game: "hook_miner" }, a.key)).data;
      return { ...a, name, ticket: t.ticket, score };
    },
    async finish(p) {
      return call("POST", "/v1/runs/finish", { ticket: p.ticket, score: p.score, seconds: 3 }, p.key);
    },
  };
}

async function launch() {
  let chromium;
  try {
    ({ chromium } = require("playwright"));
  } catch (e) {
    console.error("online.js: the playwright package is missing. Run: npm ci --prefix tools/harness");
    process.exit(3);
  }
  const custom = process.env.HARNESS_CHROMIUM_ARGS;
  const args = custom !== undefined ? custom.split(/\s+/).filter(Boolean) : ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"];
  try {
    return await chromium.launch({ args });
  } catch (e) {
    console.error("online.js: Chromium did not start. Install it with: (cd tools/harness && npx playwright install chromium)");
    process.exit(3);
  }
}

function targetProblems(targets, viewport) {
  const out = [];
  for (const [name, r] of Object.entries(targets)) {
    if (!NOT_BUTTONS.has(name) && (r.w < MIN_TARGET - 0.5 || r.h < MIN_TARGET - 0.5)) out.push(`${name} is ${r.w.toFixed(0)}x${r.h.toFixed(0)}`);
    if (r.x < -0.5 || r.y < -0.5 || r.x + r.w > viewport.width + 0.5 || r.y + r.h > viewport.height + 0.5) out.push(`${name} leaves the window`);
  }
  return out;
}

async function runViewport(browser, site, api, viewport, opts) {
  wire.scenario(`online-${viewport.name}`);
  const records = [];
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: viewport.dpr,
    hasTouch: viewport.touch,
    isMobile: viewport.touch,
    locale: "en-US",
    timezoneId: "UTC",
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  const d = new Driver(page, cdp, viewport);
  let base = api.url;
  const query = (extra) => ({ ...extra, seed: 1, step: STEP_MS, api: base });

  // Every answer from the API, in order: { path, method, status, body }.
  const calls = [];
  page.on("response", async (r) => {
    const url = r.url();
    if (!url.startsWith(base)) return;
    const entry = { path: new URL(url).pathname, method: r.request().method(), status: r.status(), body: null };
    calls.push(entry);
    try {
      entry.body = await r.json();
    } catch (e) {
      /* preflight or empty */
    }
  });
  const waitCall = async (test, frames = 300) => {
    for (let i = 0; i < frames; i++) {
      const hit = calls.find(test);
      if (hit && (hit.body !== null || hit.status >= 300 || hit.method === "OPTIONS")) return hit;
      await d.frames(1);
    }
    return calls.find(test) || null;
  };
  const account = () => page.evaluate((k) => JSON.parse(window.localStorage.getItem(k) || "null"), ACCOUNT_KEY);
  const stored = (key) => page.evaluate((k) => window.localStorage.getItem("retro-wasm-arcade:" + k), key);

  let rec = null;
  let expectedFailures = null;
  const issue = (kind, text) => {
    if (rec && !(expectedFailures && expectedFailures.test(text))) rec.issues.push({ kind, text });
  };
  page.on("dialog", (dialog) => {
    issue("browser dialog", dialog.message());
    dialog.dismiss().catch(() => {});
  });
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") issue(`console ${m.type()}`, m.text());
  });
  page.on("pageerror", (e) => issue("page error", String(e)));
  page.on("requestfailed", (r) => {
    const why = r.failure() ? r.failure().errorText : "";
    // A request still on its way when the test loads the page again.
    if (why !== "net::ERR_ABORTED") issue("request failed", `${r.url()} ${why}`);
  });
  page.on("response", (r) => {
    if (r.status() >= 400) issue("request failed", `${r.url()} HTTP ${r.status()}`);
  });

  const record = async (screen, body) => {
    rec = { viewport: viewport.name, screen, checks: [], shots: [], issues: [], notes: [], frames: 0, seconds: 0, frameMs: null };
    records.push(rec);
    const current = rec;
    const check = (name, ok, detail = "") => current.checks.push({ name, ok: Boolean(ok), detail: String(detail) });
    const shot = async (suffix, label) => {
      const file = `${viewport.name}--${screen}${suffix ? "-" + suffix : ""}.png`;
      const buffer = await page.screenshot({ path: path.join(opts.out, file), timeout: 120000 });
      current.shots.push({ file, label });
      return decodePng(buffer);
    };
    const started = Date.now();
    try {
      await body({ check, shot, note: (t) => current.notes.push(t) });
    } catch (e) {
      check("ran to the end", false, String(e.message || e).split("\n")[0]);
    }
    current.seconds = (Date.now() - started) / 1000;
    check("no console errors or warnings, no failed requests", current.issues.length === 0, current.issues.map((i) => `${i.kind}: ${i.text}`).join(" | "));
    current.ok = current.checks.every((c) => c.ok);
    printRecord(current);
    return current;
  };

  const tab = async (name, section) => {
    await d.press(name, 2);
    // `until` runs its test in the page: the section goes in as text.
    await d.until(new Function("a", `return a.section === ${JSON.stringify(section)} && !a.moving;`), 30);
    await d.frames(10);
  };

  // Plays Hook Miner to a loss with its scripted player.
  const play = require("./plays/hook_miner.js");
  const playToLoss = async () => {
    const start = await d.state();
    await d.wake();
    const spent = [];
    for (const phase of [{ ...play.score, done: (a) => a.score > 0 || a.status !== "running" }, { ...play.endings[0], done: (a) => a.status !== "running" }]) {
      let st = await d.state();
      const from = st.frame;
      let steps = 0;
      let held = 0;
      while (!phase.done(st) && st.frame - from < phase.frames) {
        if (st.paused || st.moving) held++;
        await phase.step(d, steps++, st);
        st = await d.state();
      }
      spent.push(`${st.frame - from} of ${phase.frames} frames, ${steps} steps (${held} began paused or under the shutter), score ${st.score}, ${st.status}`);
      await d.speed(1);
    }
    const st = await d.state();
    return { ...st, played: `play began ${start.paused ? "paused" : "unpaused"}${start.moving ? ", under the shutter" : ""}; to score: ${spent[0]}; to the end: ${spent[1]}` };
  };

  await record("online-lobby", async ({ check, shot }) => {
    await d.open(site.url, query({}));
    const made = await waitCall((c) => c.path === "/v1/accounts" && c.method === "POST");
    check("a guest account is made on the first visit", made && made.status === 201, made ? `HTTP ${made.status}` : "no request");
    const me = await waitCall((c) => c.path === "/v1/me" && c.method === "POST");
    check("the account is read from the server", me && me.status === 200, me ? `HTTP ${me.status}` : "no request");
    const acct = await account();
    check("the device key and recovery code are stored, the key is not shown to the wasm", acct && /^nak_/.test(acct.key) && /^[0-9A-Z-]{24}$/.test(acct.recovery), "no account in localStorage");
    await d.frames(10);
    const st = await d.state();
    check("lobby is up", st.screen === "menu" && st.section === "games", `${st.screen} ${st.section}`);
    const image = await shot("", "lobby, online (top bar says online)");
    const m = measure(image);
    check("not blank", !isBlank(m), `${m.colors} colours`);
    await d.press("card_room", 2);
    const pick = await d.until((a) => a.targets.pick_tien_len && a.targets.pick_poker, 20);
    check("the private-room button asks which card game", Boolean(pick), "no pick sheet");
    await shot("pick", "the private-room sheet: which card game");
    await page.keyboard.press("Escape");
    const shut = await d.until((a) => !a.targets.pick_tien_len, 20);
    check("Esc closes the pick sheet", Boolean(shut), "still open");
    if (viewport.name === "phone-portrait") {
      const keyboard = 336;
      await d.reveal("card_code", 6);
      await d.press("card_code", 2);
      await d.until((a) => a.targets.pick_tien_len, 20);
      await d.press("pick_tien_len", 2);
      await page.getByRole("dialog", { name: "Room code" }).waitFor({ timeout: 60000 });
      const low = await page.evaluate((k) => {
        const v = window.visualViewport;
        const h = v.height - k;
        Object.defineProperty(v, "height", { configurable: true, get: () => h });
        v.dispatchEvent(new Event("resize"));
        return Math.max(...[...document.querySelectorAll("#arcade-sheet input, #arcade-sheet button")].map((e) => e.getBoundingClientRect().bottom));
      }, keyboard);
      await shot("code", `the room code sheet, a phone keyboard over the lower ${keyboard} px`);
      check("with the keyboard up, the code field and its buttons stay above it", low <= viewport.height - keyboard, `lowest edge at ${low} px`);
      await d.sheet(false);
      await page.evaluate(() => {
        delete window.visualViewport.height;
        window.visualViewport.dispatchEvent(new Event("resize"));
      });
      await d.frames(6);
      check("a cancelled code sheet joins nothing", (await page.evaluate(() => window.arcadeTables.status())) === 0, "a join began");
    }
  });

  let finished = null;
  await record("online-run", async ({ check, shot, note }) => {
    const opened = calls.length;
    await d.open(site.url, query({ game: "hook_miner" }));
    const ticket = await waitCall((c) => c.path === "/v1/runs" && c.method === "POST" && calls.indexOf(c) >= opened);
    const taken = Date.now();
    check("a run ticket is taken when the game starts", ticket && ticket.status === 201 && ticket.body && ticket.body.game === "hook_miner", ticket ? `HTTP ${ticket.status}` : "no request");
    const pause = () => (d.touch ? d.press("pause", 2) : d.keys(["KeyP"], 2));
    await d.wake();
    await pause();
    await d.until((a) => a.paused, 30);
    while (Date.now() - taken < MIN_RUN_MS) await d.frames(1);
    await pause();
    await d.until((a) => !a.paused, 30);
    const st = await playToLoss();
    note(`Hook Miner's scripted player: ${st.played}`);
    check("the run scores and ends", st.score > 0 && st.status === "lost", `score ${st.score}, ${st.status}`);
    finished = await waitCall((c) => c.path === "/v1/runs/finish" && c.method === "POST" && calls.indexOf(c) >= opened);
    check("the result is sent with the ticket and accepted", finished && finished.status === 200, finished ? `HTTP ${finished.status} ${JSON.stringify(finished.body)}` : "no request");
    const points = finished && finished.body ? finished.body.points : -1;
    check(`the server gives points for score ${st.score}`, points > 0, `points ${points}`);
    await d.frames(12);
    await shot("results", `results card: ${points} points from the server`);
    const local = Number((await stored("points.total")) || 0);
    check("nothing is banked on the device while online", local === 0, `points.total ${local}`);
    const from = calls.length;
    let home = false;
    for (let i = 0; i < 3 && !home; i++) {
      if ((await d.state()).targets.lobby) await d.press("lobby", 2);
      home = await d.until((a) => a.screen === "menu" && !a.moving, 90);
    }
    check("the results card's LOBBY goes back to the hub", home, "still not at the hub");
    await d.frames(180);
    const asked = calls.slice(from).filter((c) => c.path === "/v1/me").length;
    check("back at the hub after a run, the finish's numbers stand: no /v1/me", asked === 0, `${asked} asked`);
  });

  await record("online-hub-after-table", async ({ check }) => {
    const opened = calls.length;
    await d.open(site.url, query({ game: "tien_len" }));
    await waitCall((c) => c.path === "/v1/me" && calls.indexOf(c) >= opened);
    const probe = async (test) => {
      for (let i = 0; i < 120; i++) {
        const pr = probeOf(await d.state());
        if (pr && test(pr)) return pr;
        await d.frames(1);
      }
      return null;
    };
    const rooms = await probe((x) => x.phase === "rooms" && x.rooms);
    check("the room picker shows", Boolean(rooms), "no room picker");
    if (!rooms) return;
    await d.point(rooms.rooms[3][0], rooms.rooms[3][1], 1);
    check("the online lobby shows", Boolean(await probe((x) => x.online && x.screen === "lobby")), "no online lobby");
    const from = calls.length;
    await d.press("pause", 2);
    await d.until((a) => Boolean(a.targets.lobby), 60);
    await d.press("lobby", 2);
    check("the table's sheet goes back to the hub", await d.until((a) => a.screen === "menu" && !a.moving, 120), "still not at the hub");
    const me = await waitCall((c) => c.path === "/v1/me" && calls.indexOf(c) >= from);
    check("back at the hub from an online table, the hub asks for its numbers again", Boolean(me) && me.status === 200, me ? `HTTP ${me.status}` : "no /v1/me");
    await d.frames(180);
    const asked = calls.slice(from).filter((c) => c.path === "/v1/me").length;
    check("and asks once", asked === 1, `${asked} asked`);
  });

  let toldEarlier = null;
  await record("online-ranking", async ({ check, shot, note }) => {
    const asked = Date.now();
    await d.open(site.url, query({}));
    await waitCall((c) => c.path === "/v1/me" && c.method === "POST");
    await d.frames(6);
    await tab("tab_ranking", "ranking");
    const board = await waitCall((c) => c.path === "/v1/leaderboard");
    check("the board is fetched when Ranking opens", board && board.status === 200, board ? `HTTP ${board.status}` : "no request");
    const top = board && board.body ? board.body.top : [];
    check("the board lists the seeded players and this one", top.length >= SEEDED.length + 1, `${top.length} rows`);
    check("this player's own rank is known", board && board.body && board.body.me && board.body.me.rank >= 1, JSON.stringify(board && board.body && board.body.me));
    if (board && board.body && board.body.me) toldEarlier = { rank: board.body.me.rank, asked };
    note(`${top.length} players on the board; this player is #${board && board.body && board.body.me ? board.body.me.rank : "?"}`);
    await d.frames(10);
    const image = await shot("", "live weekly board");
    check("not blank", !isBlank(measure(image)));
    const st = await d.state();
    if (st.scrollMax > 0) {
      await d.scrollBy(st.scrollMax + 100);
      await d.frames(6);
      await shot("scrolled", "the board scrolled to the end");
    }
    const problems = targetProblems((await d.state()).targets, viewport);
    check(`buttons at least ${MIN_TARGET} px and inside the window`, problems.length === 0, problems.join("; "));
  });

  await record("online-ranking-earlier", async ({ check, shot, note }) => {
    const mine = await account();
    const api = client(base);
    const hourOf = (ms) => Math.floor(ms / 3_600_000);
    let me = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const ticket = await api.call("POST", "/v1/runs", { game: "hook_miner" }, mine.key);
      await sleep(3200);
      const run = await api.call("POST", "/v1/runs/finish", { ticket: ticket.data.ticket, score: 400 + attempt, seconds: 3 }, mine.key);
      check(`a run from another device moves this player (attempt ${attempt + 1})`, run.status === 200 && run.data.points > 0, `HTTP ${run.status} ${JSON.stringify(run.data)}`);
      const from = calls.length;
      const asked = Date.now();
      await d.open(site.url, query({}));
      await waitCall((c) => c.path === "/v1/me" && c.method === "POST" && calls.indexOf(c) >= from);
      await d.frames(6);
      await tab("tab_ranking", "ranking");
      const board = await waitCall((c) => c.path === "/v1/leaderboard" && calls.indexOf(c) >= from);
      const answered = Date.now();
      me = board && board.body ? board.body.me : null;
      if (me && me.fresh === false) break;
      if (toldEarlier && hourOf(toldEarlier.asked) === hourOf(answered)) break;
      if (!me) note("the week turned (Monday in Vietnam), so this player has no rank yet; the scenario runs again for a new baseline");
      else if (!toldEarlier) note("this rank is the new week's baseline; the scenario runs once more");
      else note("the UTC hour turned between the last fresh count and this one, so the test budget reset; the scenario runs once more");
      toldEarlier = me ? { rank: me.rank, asked } : null;
    }
    check(
      "past the test budget (RANK_BUDGET_TEST:1) the rank comes back not fresh, the one told earlier",
      me && me.fresh === false && toldEarlier && me.rank === toldEarlier.rank,
      JSON.stringify({ me, toldEarlier }),
    );
    note(`this player's card shows #${me ? me.rank : "?"}, from earlier`);
    await d.frames(10);
    const image = await shot("", "the player's own card with a rank from earlier");
    check("not blank", !isBlank(measure(image)));
    if (viewport.height < 640) {
      await d.scrollBy(640 - viewport.height);
      await d.frames(6);
      await shot("card", "scrolled to the player's own card");
    }
  });

  await record("online-profile", async ({ check, shot }) => {
    await d.open(site.url, query({}));
    await waitCall((c) => c.path === "/v1/me" && c.method === "POST");
    await d.frames(6);
    await tab("tab_profile", "profile");
    const shown = (await d.reveal("use_code", 10)) && (await d.reveal("copy_code", 10));
    check("the account card offers the recovery code", shown, "copy_code or use_code never in view");
    let st = await d.state();
    // web/arcade_net.js has a client id: the button shows (it is not pressed:
    // signing in needs Google).
    const google = await page.evaluate(() => window.arcadeNet && window.arcadeNet.google);
    if (google) {
      check("SIGN IN WITH GOOGLE is offered", await d.reveal("google", 10), "never in view");
    } else {
      check("Google sign-in is hidden while no client id is set", !st.targets.google && !st.targets.sign_out, Object.keys(st.targets).join(", "));
    }
    st = await d.state();
    const problems = targetProblems(st.targets, viewport);
    check(`buttons at least ${MIN_TARGET} px and inside the window`, problems.length === 0, problems.join("; "));
    await d.frames(4);
    await shot("", "profile with the online account card");
    if (google) {
      await page.route(`${base}/v1/me`, async (route) => {
        const r = await route.fetch();
        const body = await r.json().catch(() => null);
        await route.fulfill(body ? { response: r, json: { ...body, google: true } } : { response: r });
      });
      await d.open(site.url, query({}));
      await waitCall((c) => c.path === "/v1/me" && c.body && c.body.google === true);
      await d.frames(6);
      await tab("tab_profile", "profile");
      check("a linked account offers SIGN OUT", await d.reveal("sign_out", 10), "never in view");
      await d.press("sign_out", 2);
      await page.getByRole("dialog", { name: "Sign out on this device?" }).waitFor({ timeout: 60000 });
      await shot("sign-out", "the sign-out confirm");
      const focus = await page.evaluate(() => document.activeElement && document.activeElement.id);
      await d.sheet(false);
      await d.frames(6);
      await page.unroute(`${base}/v1/me`);
      check("SIGN OUT asks first, the focus on Cancel, and Cancel signs nothing out", focus === "arcade-sheet-cancel" && !calls.some((c) => c.path === "/v1/signout"), `focus on ${focus}`);
    }
  });

  if (viewport.name !== "desktop") {
    await context.close().catch(() => {});
    return records;
  }

  await record("online-account", async ({ check, shot }) => {
    await d.open(site.url, query({}));
    await waitCall((c) => c.path === "/v1/me" && c.method === "POST");
    await d.frames(6);
    await tab("tab_profile", "profile");
    // The nickname typed into the page goes to the server.
    await d.press("nickname", 2);
    await d.sheet("Tiến Lê");
    const put = await waitCall((c) => c.path === "/v1/me/nickname");
    check("a new nickname is sent to the server", put && put.status === 200 && put.body && put.body.nickname === "Tiến Lê", put ? `HTTP ${put.status} ${JSON.stringify(put.body)}` : "no request");
    const mine = await account();
    const board = await client(base).call("POST", "/v1/leaderboard", null, mine.key);
    const row = board.data.top.find((r) => r.me);
    check("the board shows it", row && row.nickname === "Tiến Lê", JSON.stringify(row));

    // SHOW CODE: the page shows the stored recovery code.
    await d.reveal("copy_code", 10);
    await d.press("copy_code", 2);
    const field = page.locator("#arcade-sheet input");
    await field.waitFor({ timeout: 60000 });
    const shownCode = await field.inputValue();
    check("SHOW CODE shows this account's recovery code", shownCode === mine.recovery, "another value");
    await d.sheet(true);
    const left = await page.evaluate((code) => [...document.querySelectorAll("input")].some((e) => e.value === code) || document.body.innerText.includes(code) || location.href.includes(code), mine.recovery);
    check("closed, the sheet leaves the code nowhere on the page", !left, "the code is still on the page");

    // ENTER CODE: another device's code moves this device to that account,
    // after warning that this account's points are replaced.
    const other = await client(base).player("Second Device", 1000);
    await sleep(3200);
    await client(base).finish(other);
    await d.reveal("use_code", 10);
    await d.press("use_code", 2);
    await d.sheet(other.recovery.toLowerCase());
    const warning = await d.sheet(true, /points/);
    const recovered = await waitCall((c) => c.path === "/v1/recover");
    check("the code is accepted", recovered && recovered.status === 200, recovered ? `HTTP ${recovered.status}` : "no request");
    check("the player is warned first that this device's points stay on the old account", /points/.test(warning), "no mention of points");
    for (let i = 0; i < 60 && (await account()).id !== other.id; i++) await d.frames(1);
    check("this device now plays as the other account", (await account()).id === other.id, "account id unchanged");
    const me2 = await waitCall((c) => c.path === "/v1/me" && c.body && c.body.id === other.id);
    check("its points are shown", me2 && me2.body.total > 0, me2 ? JSON.stringify(me2.body.total) : "no /v1/me for it");
    await d.frames(10);
    await d.scrollBy(-2000);
    await d.frames(6);
    await shot("", "profile after entering another device's code");
  });

  await record("offline", async ({ check, shot, note }) => {
    // A server that cannot be reached: everything stays on the device.
    base = `http://127.0.0.1:${await freePort()}`;
    expectedFailures = new RegExp(base.replace(/[.]/g, "\\.") + "|ERR_CONNECTION_REFUSED|Failed to load resource");
    await d.open(site.url, query({}));
    await d.frames(30);
    await tab("tab_ranking", "ranking");
    await d.frames(10);
    await shot("ranking", "Ranking with the server unreachable");
    const before = Number((await stored("points.total")) || 0);
    await d.open(site.url, query({ game: "hook_miner" }));
    const st = await playToLoss();
    note(`Hook Miner's scripted player: ${st.played}`);
    await d.frames(30);
    const after = Number((await stored("points.total")) || 0);
    check(`the run (score ${st.score}) banks points on the device`, st.score > 0 && after > before, `points.total ${before} -> ${after}`);
    await shot("results", "results card with the server unreachable");
    expectedFailures = null;
    base = api.url;
  });

  await context.close().catch(() => {});
  return records;
}

// --- Online Tiến lên: two pages at one private table ----------------------------

// The name sheet a player with no nickname sees before a first table
// (web/arcade_tables.js): waits for it, then types `name` (or keeps the
// suggestion) and presses OK. Returns what it saw.
async function nameFirst(p, { name = null, reroll = false, shot = null } = {}) {
  const page = p.page;
  await page.waitForSelector("#arcade-sheet input", { timeout: 60000 });
  const first = await page.inputValue("#arcade-sheet input");
  let second = first;
  if (reroll) {
    await page.click("#arcade-sheet-extra");
    second = await page.inputValue("#arcade-sheet input");
  }
  if (shot) await shot();
  if (name) await page.fill("#arcade-sheet input", name);
  await page.click("#arcade-sheet-ok");
  await page.waitForSelector("#arcade-sheet", { state: "detached", timeout: 60000 });
  return { first, second };
}

function probeOf(st) {
  try {
    return st.probe ? JSON.parse(st.probe) : null;
  } catch (e) {
    return null;
  }
}

// One page's move at an online table: the cards the hint picks, then PLAY,
// or PASS; nothing when it is not this player's turn.
async function tableMove(d) {
  const p = probeOf(await d.state());
  if (!p || p.screen !== "playing" || !p.ready) return false;
  const want = new Set(p.hint || []);
  const same = (q) => q.cards.every((c, k) => c.sel === want.has(k));
  // Beating a play, a tap picks a whole play holding the card (tap to
  // complete) and taps again go through the others.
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

async function turned(p, act) {
  await p.page.setViewportSize({ width: 844, height: 390 });
  await p.d.frames(6);
  await act();
  await p.page.setViewportSize({ width: 390, height: 844 });
  await p.d.frames(6);
}

const showsThrow = async (p) => (probeOf(await p.d.state()).fun.throws || []).length > 0;
const showsSticker = async (p, seat, id) => (probeOf(await p.d.state()).fun.stickers || []).some((st) => st[0] === seat && st[1] === id);

async function chatStep(a, b, { check, shot, until, rec }) {
  const type = async (p, text) => {
    await p.page.waitForSelector("#arcade-chat-input", { state: "visible", timeout: 10000 });
    await p.page.fill("#arcade-chat-input", text);
    await p.page.press("#arcade-chat-input", "Enter");
  };
  const keep = async () => {
    for (const p of [a, b]) {
      const pr = probeOf(await p.d.state());
      if (!pr || (pr.chat && (pr.chat.open || pr.chat.menu >= 0)) || (pr.fun && pr.fun.sheet)) continue;
      if (pr.screen === "results" && pr.again) await p.d.point(pr.again[0], pr.again[1], 1);
      else await tableMove(p.d);
    }
  };
  const tap = async (p, name) => {
    await keep();
    const pr = probeOf(await p.d.state());
    if (!pr || !pr[name]) throw new Error(`no ${name} on ${p.viewport.name} (${JSON.stringify(pr && { screen: pr.screen, hand: pr.hand, you: pr.you, chat: pr.chat })})`);
    await p.d.point(pr[name][0], pr[name][1], 1);
    await p.d.frames(2);
    return pr[name];
  };
  const tapUntil = async (p, name, done) => {
    for (let press = 1; ; press++) {
      const at = await tap(p, name);
      const pr = await until(p, done, 30);
      if (!retap(at, pr, name, done)) return;
      const moved = `the table moved it from ${at} to ${pr && pr[name]} (${pr && pr.screen}, hand ${pr && pr.hand})`;
      if (press === 3) throw new Error(`${name} on ${p.viewport.name} did not take in three presses: ${moved}`);
      rec.notes.push(`${name} on ${p.viewport.name} tapped again: ${moved}`);
    }
  };
  const sheetUp = (x) => x.fun && x.fun.sheet;
  const sheetDown = (x) => x.fun && !x.fun.sheet;
  const clear = (x) => !modal(x);
  const gap = async () => {
    const end = Date.now() + 3200;
    const frame = () => a.page.evaluate(() => window.arcade.frame);
    const after = (await frame()) + SOCIAL_GAP_FRAMES;
    const limit = Date.now() + MS_BASE + SOCIAL_GAP_FRAMES * MS_PER_FRAME;
    while (Date.now() < end || (await frame()) < after) {
      if (Date.now() > limit) throw new Error(`the chat gap: page A drew ${await frame()} of ${after} frames in time`);
      await keep();
      await a.page.waitForTimeout(200);
    }
  };
  let pa = await until(a, (x) => x.chat && x.chat.mode === "on", 120);
  check("chat is on in a private room", pa && pa.chat && pa.chat.mode === "on", JSON.stringify(pa && pa.chat));
  const seatA = pa.chat.you;
  await tapUntil(a, "chat_open", modal);
  await a.d.frames(2);
  await type(a, "Chào cả nhà! Ván này ai thắng? đm");
  let pb = await until(b, (x) => x.chat && x.chat.lines.length > 0, 300);
  const first = pb && pb.chat.lines[pb.chat.lines.length - 1];
  check("a message typed on one page reaches the other, filtered", first === "Chào cả nhà! Ván này ai thắng? **", first);
  check("the message shows as a bubble at the sender's seat", pb && pb.chat.bubbles.includes(seatA), JSON.stringify(pb && pb.chat.bubbles));
  await b.d.frames(4);
  await shot(b, "chat-bubble", "a chat message as a bubble at the sender's seat (phone)");
  await gap();
  const long = "Tiến lên miền Nam: ".repeat(20);
  await type(a, long);
  const cut = Array.from(long).slice(0, 250).join("").trim();
  pb = await until(b, (x) => x.chat && x.chat.lines.length > 1, 300);
  const second = pb && pb.chat.lines[pb.chat.lines.length - 1];
  check("a message past 250 characters arrives cut to 250", second && Array.from(second).length <= 250 && second === cut, second && Array.from(second).length);
  await gap();
  const head = Array.from(long).slice(0, 249).join("");
  await type(a, head + "\u{1F1FB}\u{1F1F3}");
  pb = await until(b, (x) => x.chat && x.chat.lines.length > 2, 300);
  const third = pb && pb.chat.lines[pb.chat.lines.length - 1];
  check("the field cuts at 250 between whole emoji: a flag that does not fit is left out", third === head.trim(), third && Array.from(third).length);
  await gap();
  const mixed = "Chào \u{1F642} gg \u{1F44F}\u{1F44F} \u{2764}\u{FE0F} A\u{2660} K\u{2666}";
  await type(a, mixed);
  pb = await until(b, (x) => x.chat && x.chat.lines.length > 3, 300);
  const fourth = pb && pb.chat.lines[pb.chat.lines.length - 1];
  check("chat emoji arrive and show as themselves", fourth === mixed.replace("\u{FE0F}", ""), fourth);
  await b.d.frames(4);
  await shot(b, "chat-emoji-bubble", "a chat bubble with drawn emoji and card suits (phone)");
  await gap();
  const every = Array.from(await a.page.evaluate(() => ARCADE_PROTO.CHAT_EMOJI)).join(" ");
  await type(a, every);
  pb = await until(b, (x) => x.chat && x.chat.lines.length > 4, 300);
  const fifth = pb && pb.chat.lines[pb.chat.lines.length - 1];
  check("every chat emoji arrives as itself", fifth === every, fifth);
  pa = await until(a, (x) => x.chat && x.chat.lines.length > 4, 60);
  await a.d.frames(4);
  await shot(a, "chat-panel", "the chat panel: names and times, a line with drawn emoji and card suits, then every chat emoji; the field, its counter, SEND, CHAT OFF");
  await tapUntil(b, "chat_open", modal);
  await b.d.frames(4);
  await shot(b, "chat-panel", "the chat panel on a phone: drawn emoji and card suits in the lines");
  pb = probeOf(await b.d.state());
  check("B's panel opens and the field is up", pb.chat.open && (await b.page.evaluate(() => window.arcadeChat.shown())), JSON.stringify(pb.chat.open));
  await b.page.setViewportSize({ width: 844, height: 390 });
  await b.d.frames(6);
  pb = probeOf(await b.d.state());
  check("B's panel stays open when the phone turns", pb.chat.open, JSON.stringify(pb.chat.open));
  await shot(b, "chat-panel", "the chat panel on a phone turned sideways: drawn emoji and card suits in the lines", "phone-landscape");
  await b.page.setViewportSize({ width: 390, height: 844 });
  await b.d.frames(6);
  await tapUntil(b, "chat_close", clear);
  await gap();
  await tapUntil(a, "chat_toggle", (x) => x.chat && x.chat.mode === "off");
  pb = await until(b, (x) => x.chat && x.chat.mode === "off", 300);
  check("the host turns chat off for the room", pb.chat.mode === "off", pb.chat.mode);
  await gap();
  await tapUntil(a, "chat_toggle", (x) => x.chat && x.chat.mode === "on");
  pb = await until(b, (x) => x.chat && x.chat.mode === "on", 300);
  check("and on again", pb.chat.mode === "on", pb.chat.mode);
  await tapUntil(a, "chat_close", clear);
  const seatB = probeOf(await b.d.state()).chat.you;
  await gap();
  await tapUntil(a, `seat_${seatB}`, modal);
  await a.d.frames(3);
  await shot(a, "throw-sheet", "a seat's sheet: things to throw at that player, and MUTE");
  await tapUntil(a, "throw_0", clear);
  pb = await until(b, (x) => x.fun && x.fun.hit, 300);
  check("a tomato thrown on one page lands at the target's seat on the other", pb.fun.hit && pb.fun.hit[0] === seatB && pb.fun.hit[1] === 0, JSON.stringify(pb.fun));
  pa = await until(a, (x) => x.fun && x.fun.hit, 300);
  check("and on the thrower's page, at the same seat", pa.fun.hit && pa.fun.hit[0] === seatB, JSON.stringify(pa.fun));
  await Promise.all([a.d.frames(2), b.d.frames(2)]);
  check("the splat still shows on both pages when they are shot", (await showsThrow(a)) && (await showsThrow(b)));
  await Promise.all([
    shot(b, "throw-hit", "the tomato's splat at this player's seat, over the face and clear of the name plate (phone)"),
    shot(a, "throw-hit", "the same splat at the friend's seat, clear of the name plate"),
  ]);
  await gap();
  await turned(b, async () => {
    await tapUntil(a, `seat_${seatB}`, modal);
    await a.d.frames(3);
    await tapUntil(a, "throw_1", clear);
    const egg = await until(b, (x) => x.fun && x.fun.hit && x.fun.hit[1] === 1, 300);
    check("an egg thrown at the phone turned sideways lands at its seat", egg.fun.hit && egg.fun.hit[0] === seatB, JSON.stringify(egg.fun));
    await b.d.frames(2);
    check("the egg's splat still shows when it is shot", await showsThrow(b));
    await shot(b, "throw-hit", "an egg's splat on a phone turned sideways, over the face and clear of the name plate", "phone-landscape");
  });
  await tapUntil(a, "fun_open", sheetUp);
  await a.d.frames(3);
  check("the host's sticker sheet is open when it is shot", probeOf(await a.d.state()).fun.sheet);
  await shot(a, "sticker-sheet", "the host's sticker sheet: a bottom sheet with reactions, ten drawn faces and four phrases on quiet tiles, the toggle and close as card-room buttons; clear of the star and chat buttons in the waiting room, over them on a table where it cannot fit above them");
  await tapUntil(a, "fun_close", sheetDown);
  await tapUntil(b, "fun_open", sheetUp);
  await b.d.frames(3);
  await shot(b, "sticker-sheet", "the sticker sheet: ten drawn faces and four teasing phrases (phone)");
  await tapUntil(b, "sticker_2", sheetDown);
  pa = await until(a, (x) => x.fun && x.fun.stickers.some((st) => st[0] === seatB && st[1] === 2), 300);
  check("a sticker from one page plays at the sender's seat on the other", pa.fun.stickers.some((st) => st[0] === seatB), JSON.stringify(pa.fun));
  await a.d.frames(12);
  check("the friend's page still shows the sticker when it is shot", await showsSticker(a, seatB, 2));
  await shot(a, "sticker", "the crying sticker at the friend's seat: drawn in the chat's face style, its caption over the face, clear of the name plate");
  await until(b, (x) => x.fun && x.fun.stickers.some((st) => st[0] === seatB && st[1] === 2), 60);
  check("the sender sees the sticker at their own seat when it is shot", await showsSticker(b, seatB, 2));
  await shot(b, "sticker", "the crying sticker at this player's own seat (phone)");
  await gap();
  await turned(b, async () => {
    await tapUntil(b, "fun_open", sheetUp);
    await b.d.frames(3);
    check("the sticker sheet is open on the phone turned sideways when it is shot", probeOf(await b.d.state()).fun.sheet);
    await shot(b, "sticker-sheet", "the sticker sheet on a phone turned sideways: tiles at least 44 dp, under the app bar", "phone-landscape");
    await tapUntil(b, "sticker_4", sheetDown);
    await until(b, (x) => x.fun && x.fun.stickers.some((st) => st[0] === seatB && st[1] === 4), 300);
    await b.d.frames(10);
    check("a sticker sent from the phone turned sideways shows at its own seat when it is shot", await showsSticker(b, seatB, 4));
    await shot(b, "sticker", "the sleepy sticker and its caption on a phone turned sideways, clear of the name plate", "phone-landscape");
  });
  const showsBubble = async (p, seat) => probeOf(await p.d.state()).chat.bubbles.includes(seat);
  await gap();
  await turned(b, async () => {
    await tapUntil(a, "chat_open", modal);
    await type(a, "Ván này hay quá, chơi tiếp nhé \u{1F44F}");
    await tapUntil(a, "chat_close", clear);
    await until(b, (x) => x.chat && x.chat.bubbles.includes(seatA), 300);
    await b.d.frames(4);
    check("a chat bubble shows on the phone turned sideways when it is shot", await showsBubble(b, seatA));
    await shot(b, "chat-bubble", "a two-row chat bubble at the friend's seat on a phone turned sideways, readable and clear of the name plates", "phone-landscape");
  });
  await gap();
  await tapUntil(b, "chat_open", modal);
  await type(b, "Chơi tiếp đi, lần này mình thắng \u{1F525}");
  await tapUntil(b, "chat_close", clear);
  await until(a, (x) => x.chat && x.chat.bubbles.includes(seatB), 300);
  await a.d.frames(4);
  check("a chat bubble from the phone shows on the desktop when it is shot", await showsBubble(a, seatB));
  await shot(a, "chat-bubble", "a chat bubble at the friend's seat, readable and clear of the name plates");
  await tapUntil(b, `seat_${seatA}`, modal);
  await tapUntil(b, "mute", clear);
  pb = probeOf(await b.d.state());
  check("a player is muted from their seat", pb.chat.muted === 1, JSON.stringify(pb.chat));
  await gap();
  await tapUntil(a, "chat_open", modal);
  await type(a, "this one is muted");
  pa = await until(a, (x) => x.chat && x.chat.lines.includes("this one is muted"), 300);
  await b.d.frames(30);
  pb = probeOf(await b.d.state());
  check(
    "a muted player's messages do not show (no line, no bubble)",
    pa.chat.lines.includes("this one is muted") && !pb.chat.lines.includes("this one is muted") && !pb.chat.bubbles.includes(seatA),
    JSON.stringify(pb.chat),
  );
  await tapUntil(a, "chat_close", clear);
  await shot(b, "chat-muted", "the muted player's seat carries a crossed bubble (phone)");
  await tapUntil(b, `seat_${seatA}`, modal);
  await tapUntil(b, "mute", clear);
  await gap();
  const playing = (x) => x && x.screen === "playing" && x.phase === "play";
  const dealt = async () => {
    let started = false;
    for (let i = 0; i < 600; i++) {
      const [x, y] = [probeOf(await a.d.state()), probeOf(await b.d.state())];
      if (playing(x) && playing(y)) return y;
      if (!started && x && x.screen === "waiting" && x.start) {
        await a.d.point(x.start[0], x.start[1], 1);
        started = true;
      } else if ([x, y].some((pr) => pr && pr.screen === "results")) await keep();
      await a.d.frames(1);
    }
    return probeOf(await b.d.state());
  };
  const bubbleInPlay = async (from, to, seat, text) => {
    let pr;
    for (let hand = 0; hand < 3; hand++) {
      if (hand > 0) await gap();
      await dealt();
      await tapUntil(from, "chat_open", modal);
      await type(from, text);
      await tapUntil(from, "chat_close", clear);
      pr = await until(to, (x) => !playing(x) || x.chat.bubbles.includes(seat), 300);
      if (!playing(pr)) continue;
      if (!pr.chat.bubbles.includes(seat)) return pr;
      await to.d.frames(4);
      pr = probeOf(await to.d.state());
      if (playing(pr)) return pr;
    }
    return pr;
  };
  pb = await dealt();
  check("the host deals a hand for the chat bubbles in play", playing(pb), JSON.stringify(pb && { screen: pb.screen, phase: pb.phase }));
  pb = await bubbleInPlay(a, b, seatA, "Đánh nhanh lên nào, tới lượt bạn rồi đó");
  check("during the hand, the friend's chat bubble shows on the phone when it is shot", playing(pb) && pb.chat.bubbles.includes(seatA), JSON.stringify({ screen: pb.screen, phase: pb.phase, bubbles: pb.chat.bubbles }));
  await shot(b, "chat-bubble-play", "during a hand: the friend's two-row chat bubble at the left seat, clear of the cards, the pile, the badges and the buttons");
  await gap();
  pa = await bubbleInPlay(b, a, seatB, "Bài xấu quá, ván sau gỡ lại nhé \u{1F525}");
  check("during the hand, the friend's chat bubble shows on the desktop when it is shot", playing(pa) && pa.chat.bubbles.includes(seatB), JSON.stringify({ screen: pa.screen, phase: pa.phase, bubbles: pa.chat.bubbles }));
  await shot(a, "chat-bubble-play", "during a hand: the friend's chat bubble at the right seat, clear of the cards, the pile, the badges and the buttons");
  rec.notes.push("chat: sent, filtered, cut at 250, host off and on, muted, bubbles in play");
}

// Two players from their own devices (a desktop and a phone): one opens a
// private room, the other follows the share link, sitting across the table
// (seats 0 and 2: a third player takes seat 1 first and the host removes it),
// bots fill the other seats,
// the hand is played to its end on both, then PLAY AGAIN deals the next hand
// at the same table. Every WebSocket message each page receives is kept and
// checked: never the other player's hand, never a seed or the deck.
async function runTable(browser, site, api, opts) {
  wire.scenario("online-table");
  const records = [];
  const rec = { viewport: "desktop+phone", screen: "online-table", checks: [], shots: [], issues: [], notes: [], frames: 0, seconds: 0, frameMs: null };
  records.push(rec);
  const check = (name, ok, detail = "") => rec.checks.push({ name, ok: Boolean(ok), detail: String(detail) });
  const started = Date.now();
  const players = [];
  const open = async (viewport) => {
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, deviceScaleFactor: viewport.dpr, hasTouch: viewport.touch, isMobile: viewport.touch });
    const page = await context.newPage();
    await page.addInitScript(() => {
      const Real = window.WebSocket;
      window.__sockets = [];
      window.WebSocket = function (url, protocols) {
        const ws = protocols === undefined ? new Real(url) : new Real(url, protocols);
        const entry = { path: String(url).replace(/^[a-z]+:\/\/[^/]+/, "").replace(/\?.*$/, ""), opened: Date.now(), closed: null, code: null };
        window.__sockets.push(entry);
        ws.addEventListener("close", (e) => {
          entry.closed = Date.now();
          entry.code = e.code;
          entry.reason = e.reason;
        });
        return ws;
      };
      window.WebSocket.prototype = Real.prototype;
      Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
    });
    const cdp = await context.newCDPSession(page);
    const frames = [];
    const times = [];
    page.on("websocket", (ws) =>
      ws.on("framereceived", (f) => {
        times.push(Date.now());
        frames.push(String(f.payload));
      }),
    );
    page.on("pageerror", (e) => rec.issues.push({ kind: "page error", text: String(e) }));
    const p = { viewport, context, page, d: new Driver(page, cdp, viewport), frames, times, expect422: false, seen422: 0 };
    page.on("console", (m) => {
      if (m.type() !== "error") return;
      // The refused-name step expects the server's 422 (the browser logs it).
      if (p.expect422 && /status of 422/.test(m.text())) p.seen422 += 1;
      else rec.issues.push({ kind: "console error", text: m.text() });
    });
    players.push(p);
    return p;
  };
  const shot = async (p, name, label, as = p.viewport.name) => {
    const file = `${as}--online-table-${name}.png`;
    await p.page.screenshot({ path: path.join(opts.out, file), timeout: 120000 });
    rec.shots = rec.shots.filter((x) => x.file !== file).concat({ file, label: `${as}: ${label}` });
  };
  const until = async (p, test, maxFrames = 600) => {
    for (let i = 0; i < maxFrames; i++) {
      const pr = probeOf(await p.d.state());
      if (pr && test(pr)) return pr;
      await p.d.frames(1);
    }
    return probeOf(await p.d.state());
  };
  const query = (extra) => ({ seed: 1, step: STEP_MS, api: api.url, ...extra });
  try {
    const a = await open(VIEWPORTS[0]);
    const b = await open(VIEWPORTS[1]);
    // A: the room picker, then the online room.
    await a.d.open(site.url, query({ game: "tien_len" }));
    let pa = await until(a, (x) => x.phase === "rooms" && x.rooms, 120);
    check("the online room opens from the room picker", pa && pa.rooms && pa.rooms.length === 4, JSON.stringify(pa && pa.phase));
    await a.d.point(pa.rooms[3][0], pa.rooms[3][1], 1);
    pa = await until(a, (x) => x.online && x.screen === "lobby", 60);
    check("the online lobby shows", pa && pa.screen === "lobby", pa && pa.screen);
    await a.d.frames(10);
    await shot(a, "lobby", "online lobby: quick join by room, create a room, enter a code");
    await a.d.point(pa.create[0], pa.create[1], 1);
    // No nickname yet: the name sheet first, with a suggestion and another.
    const named = await nameFirst(a, { reroll: true, shot: () => shot(a, "name", "a name before the first table: a suggestion, another, OK") });
    const NAME_RE = /^\S+ \S+ \d{2}$/u;
    check("a player with no name is asked for one first, with a suggestion and another", NAME_RE.test(named.first) && NAME_RE.test(named.second), JSON.stringify(named));
    pa = await until(a, (x) => x.screen === "waiting" && x.code, 600);
    const code = pa && pa.code;
    check("CREATE ROOM opens a private room with an 8-letter code", /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/.test(code || ""), code);
    await a.d.frames(6);
    await shot(a, "waiting", `waiting room, code ${code}`);
    pa = await until(a, (x) => x.players === 4, 300);
    check("a new room opens with bots in the other seats", pa.players === 4 && pa.setup.filter((x) => x.kind === "bot").length === 3, JSON.stringify(pa.setup && pa.setup.map((x) => x.kind)));
    // A third player (from Node, socket open so the seat is held) takes seat 1.
    const filler = await seatFiller(api.url, code);
    // B: the share link; the next free seat is 2, across from the host.
    await b.d.open(site.url, query({ room: code }));
    // The friend first types a name the server's filter refuses: the sheet
    // stays open with the reason, and the device keeps no name.
    await b.page.waitForSelector("#arcade-sheet input", { timeout: 60000 });
    await b.page.fill("#arcade-sheet input", "Admin");
    b.expect422 = true;
    await b.page.click("#arcade-sheet-ok");
    await b.page.waitForFunction(() => {
      const el = document.querySelector("#arcade-sheet [role=alert]");
      return el && el.textContent.length > 0;
    }, null, { timeout: 60000 });
    for (const end = Date.now() + 60000; b.seen422 === 0 && Date.now() < end; ) await b.page.waitForTimeout(50);
    b.expect422 = false;
    check("the browser's console line for the refused name's 422 arrives before the next step", b.seen422 > 0, `${b.seen422} seen`);
    const refusedName = await b.page.evaluate(() => window.arcadeDevice.nickname());
    check("a name the server refuses keeps the sheet open, with the reason, and is not kept", (await b.page.$("#arcade-sheet")) !== null && refusedName === "", JSON.stringify(refusedName));
    await shot(b, "name", "the name sheet on the phone, from the share link: a refused name");
    // Then a name of their own (Vietnamese letters).
    await nameFirst(b, { name: "Minh Châu" });
    let pb = await until(b, (x) => x.online && x.screen === "waiting" && x.humans === 3, 600);
    check("the friend's name reaches the table", b.frames.some((f) => f.includes("Minh Châu")), "name not seen in the table's messages");
    check("the share link (?room=CODE) seats the second player at the same table", pb && pb.screen === "waiting" && pb.code === code && pb.humans === 3, JSON.stringify(pb && { screen: pb.screen, humans: pb.humans }));
    // The host removes the third player: the two left face each other.
    pa = await until(a, (x) => x.humans === 3, 300);
    await a.d.point(pa.kick[0], pa.kick[1], 1);
    pa = await until(a, (x) => x.humans === 2, 300);
    pb = await until(b, (x) => x.humans === 2, 300);
    filler.close();
    check("REMOVE takes the third player off; the two players sit across the table (seats 0 and 2)", pa.humans === 2 && pa.you === 0 && pb.you === 2, `you ${pa.you} / ${pb.you}, humans ${pa.humans}`);
    await b.d.frames(6);
    // The host sets up the seats: the friend took a bot's seat and the third
    // player's seat is empty; the host takes the last bot away, then adds one
    // back (three players).
    pa = await until(a, (x) => x.humans === 2 && x.players === 3, 300);
    for (const x of pa.setup.filter((x) => x.kind === "bot")) {
      const before = pa.players;
      await a.d.point(x.off[0], x.off[1], 1);
      pa = await until(a, (y) => y.players === before - 1, 300);
    }
    pb = await until(b, (x) => x.players === 2, 300);
    check("the host takes the bots away; the friend's page sees it", pa.players === 2 && pb.players === 2, `${pa.players} / ${pb.players}`);
    const free = pa.setup.find((x) => x.kind === "empty");
    await a.d.point(free.add[0], free.add[1], 1);
    pa = await until(a, (x) => x.players === 3, 300);
    const bot = pa.setup.find((x) => x.kind === "bot");
    check("+ BOT puts a bot (Normal) on an empty seat", bot && bot.level === 1 && pa.players === 3, JSON.stringify(pa.setup));
    await a.d.point(bot.lvl[0], bot.lvl[1], 1);
    pa = await until(a, (x) => x.setup.some((y) => y.kind === "bot" && y.level === 2), 300);
    check("tapping a bot's level changes it (Normal to Hard)", pa.setup.some((y) => y.kind === "bot" && y.level === 2), JSON.stringify(pa.setup));
    pb = await until(b, (x) => x.players === 3, 300);
    // Practice points per unit: the host steps 10 up to 20; the friend sees it.
    check("the room shows practice points per unit (10)", pa.points === 10 && pb.points === 10, `${pa.points} / ${pb.points}`);
    await a.d.point(pa.points_more[0], pa.points_more[1], 1);
    pb = await until(b, (x) => x.points === 20, 300);
    check("the host's + makes it 20 for everyone", pb.points === 20, String(pb.points));
    const linked = () => a.page.evaluate(() => window.arcadeTables.status());
    let dropped = false;
    for (let i = 0; i < 13; i++) {
      const at = i % 2 === 0 ? pa.points_less : pa.points_more;
      await a.d.point(at[0], at[1], 1);
      dropped = dropped || (await linked()) !== 3;
    }
    pb = await until(b, (x) => x.points === 10, 600);
    dropped = dropped || (await linked()) !== 3;
    check("13 quick taps on - and + reach the table as one change (10), and the host stays connected", pb.points === 10 && !dropped, `${pb.points}${dropped ? ", the host's socket dropped" : ""}`);
    // Rule options: về 3 bích and cóng are on by default; the host makes the
    // payout "nhất ăn tất" (winner takes all) in the RULES sheet; the friend
    // reads the same rules (and cannot change them).
    const WTA = 1 + 2 + 4 + 16 + (1 << 5);
    check("the default rules: về 3 bích, cóng, bombs in left-overs, one colour, by place", pa.rules === 23 && pb.rules === 23, `${pa.rules} / ${pb.rules}`);
    await a.d.point(pa.rules_button[0], pa.rules_button[1], 1);
    pa = await until(a, (x) => x.rules_open, 60);
    await a.d.point(pa.rule_rows[5][0], pa.rule_rows[5][1], 1);
    pa = await until(a, (x) => x.rules === WTA, 300);
    pb = await until(b, (x) => x.rules === WTA, 300);
    check("the host sets nhất ăn tất in the rules sheet; both pages show it", pa.rules === WTA && pb.rules === WTA, `${pa.rules} / ${pb.rules}`);
    await a.d.frames(4);
    await shot(a, "rules", "the host's rules sheet: về 3 bích, cóng, nhất ăn tất");
    await b.d.point(pb.rules_button[0], pb.rules_button[1], 1);
    pb = await until(b, (x) => x.rules_open, 60);
    await b.d.point(pb.rule_rows[0][0], pb.rule_rows[0][1], 1);
    await b.d.frames(20);
    pb = probeOf(await b.d.state());
    check("the friend reads the rules but cannot change them", pb.rules === WTA, String(pb.rules));
    await shot(b, "rules", "the friend's phone: the same rules, read only");
    await b.d.point(pb.rules_close[0], pb.rules_close[1], 1);
    await a.d.point(pa.rules_close[0], pa.rules_close[1], 1);
    await a.d.frames(6);
    await b.d.frames(6);
    await shot(a, "setup", "the host's waiting room: two players, one Hard bot, an empty seat (+ BOT), the rules line");
    await shot(b, "waiting", "the friend's phone, seated, waiting for the host: bot levels shown");
    // A starts: exactly that setup, three players.
    pa = await until(a, (x) => !x.rules_open, 60);
    const before = Math.max(...[a, b].map((p) => lastHand(p.frames)));
    await a.d.point(pa.start[0], pa.start[1], 1);
    const off = (x) => x.screen === "playing" || x.screen === "results";
    pa = await until(a, off, 600);
    pb = await until(b, off, 600);
    const onStart = startDealt([{ screen: pa.screen, frames: a.frames }, { screen: pb.screen, frames: b.frames }], before);
    check("START deals a hand on both pages", onStart.ok, `${pa.screen} / ${pb.screen}${onStart.outright ? `, hand ${onStart.n} won outright at the deal (${onStart.outright})` : ""}`);
    check("the hand is dealt to the three at the table; the empty seat stays empty", pa.players === 3 && pa.setup.filter((x) => x.kind === "empty").length === 1, JSON.stringify(pa.setup.map((x) => x.kind)));
    let [atHand, outright] = [onStart.n, onStart.ok ? onStart.outright : null];
    for (let hands = 1; outright && hands < 3; hands++) {
      const tapped = [];
      for (const p of [a, b]) {
        const pr = probeOf(await p.d.state());
        if (pr && pr.screen === "results" && pr.again) {
          await p.d.point(pr.again[0], pr.again[1], 1);
          tapped.push(p.viewport.name);
        }
      }
      rec.notes.push(`hand ${atHand} was won outright at the deal (${outright}): PLAY AGAIN tapped on ${tapped.join(" and ") || "neither page (neither showed the results)"}; the room deals by itself 60 s after the results if the taps do not take`);
      for (const end = Date.now() + 90000; Date.now() < end && [a, b].some((p) => !handAfter(p.frames, atHand)); ) await Promise.all([a.d.frames(2), b.d.frames(2)]);
      const next = [a, b].map((p) => handAfter(p.frames, atHand));
      if (!next.every((h) => h && h.n === next[0].n)) throw new Error(`no hand came on both pages in 90 s after hand ${atHand} was won outright at the deal: ${JSON.stringify(next)}`);
      [atHand, outright] = [next[0].n, next.every((h) => h.outright) ? next[0].outright : null];
    }
    pa = await until(a, (x) => x.screen === "playing", 600);
    pb = await until(b, (x) => x.screen === "playing", 600);
    if (onStart.outright && !(pa.screen === "playing" && pb.screen === "playing")) {
      throw new Error(`no hand to play after hand ${onStart.n} was won outright at the deal: the last hand, ${atHand}, ${outright ? `was won outright too (${outright})` : "is not in play"} (${pa.screen} / ${pb.screen})`);
    }
    const first = pa.hand;
    const ownCards = () => [a, b].filter((p) => ownCard(p.frames, first)).map((p) => p.viewport.name);
    for (const end = Date.now() + 4 * 60 * 1000; ownCards().length === 0 && Date.now() < end; ) {
      if ((probeOf(await a.d.state()) || {}).screen !== "playing") break;
      if (!(await tableMove(a.d)) && !(await tableMove(b.d))) await Promise.all([a.d.frames(2), b.d.frames(2)]);
    }
    const tookFrom = ownCards();
    check("a person's own card reaches the table: a state shows it from that page's seat, not a stand-in's", tookFrom.length > 0, JSON.stringify(probeOf(await a.d.state()), ["screen", "hand", "ply", "you", "ready", "error"]));
    rec.notes.push(`own card first taken from: ${tookFrom.join(", ") || "none"}`);
    // Play the hand out.
    let inHand = first;
    const playOut = async (after = 0) => {
      let dealt = after === 0;
      for (const deadline = Date.now() + 8 * 60 * 1000; ; ) {
        const sa = probeOf(await a.d.state());
        const sb = probeOf(await b.d.state());
        if (sa && sa.screen === "playing" && sa.hand > after) {
          dealt = true;
          inHand = sa.hand;
        }
        if (dealt && sa && sb && sa.screen === "results" && sb.screen === "results") return Date.now();
        if (Date.now() > deadline) throw new Error(`the hand did not end: ${sa && sa.screen} / ${sb && sb.screen}`);
        const moved = (await tableMove(a.d)) | (await tableMove(b.d));
        if (!moved) await Promise.all([a.d.frames(2), b.d.frames(2)]);
      }
    };
    let ended = await playOut();
    pa = probeOf(await a.d.state());
    pb = probeOf(await b.d.state());
    check("the three-player hand plays to its end on both pages, each with a place", pa.place >= 1 && pb.place >= 1 && pa.place <= 3 && pb.place <= 3 && pa.place !== pb.place, `places ${pa.place} and ${pb.place}`);
    rec.notes.push(`places: desktop ${pa.place}, phone ${pb.place}`);
    // The reveal: the same on both pages, every hand left, a settlement
    // that adds up to nothing, by nhất ăn tất (only 1st collects).
    const ra = pa.reveal;
    const rb = pb.reveal;
    check("the end of the hand shows every seat's cards left, the same on both pages", ra && rb && JSON.stringify(ra.hands) === JSON.stringify(rb.hands) && ra.hands.reduce((x, y) => x + y, 0) > 0, JSON.stringify({ ra, rb }));
    if (ra) {
      const sum = ra.units.reduce((x, y) => x + y, 0);
      const winners = ra.places.filter((u) => u > 0).length;
      const each = ra.places.filter((u) => u < 0);
      const k = ra.doubled ? 2 : 1;
      const wta = each.every((u, i) => u === -2 * k || u === -4 * k);
      check("the settlement adds up to zero; nhất ăn tất: only 1st collects, 2 a player (4 if cóng, x2 on the 3 of spades)", sum === 0 && winners === 1 && wta, JSON.stringify(ra));
      rec.notes.push(`settlement ${JSON.stringify(ra.units)} (places ${JSON.stringify(ra.places)}, cóng ${JSON.stringify(ra.cong)}, doubled ${ra.doubled})`);
    }
    check("the session scoreboard is sent with the results", pa.tally >= 3, String(pa.tally));
    const told = await Promise.all(
      [[a, ra], [b, rb]].map(async ([p, r]) => {
        const own = ownPlay(p.frames);
        const waits = (x) => (own && !(x?.points > 0)) || (x?.earned != null && x?.points == null);
        const shown = waits(r) ? (await until(p, (x) => !x.reveal || !waits(x.reveal), 120))?.reveal : r;
        return { own, earned: shown?.earned ?? r?.earned ?? null, points: shown?.points ?? null };
      }),
    );
    check("each person who played a card banks the hand's weekly points, each told their own (TABLE_POINTS on)", pointsTold(told), JSON.stringify(told));
    check("each seat's last play (the winner's too) is the same on both pages", ra && rb && JSON.stringify(ra.out) === JSON.stringify(rb.out) && ra.out.reduce((x, y) => x + y, 0) > 0, JSON.stringify({ a: ra && ra.out, b: rb && rb.out }));
    // A private room's results stay 60 s (real time) unless everyone presses
    // PLAY AGAIN; the sheet waits while the last play lands on the pile.
    const sheets = async () => `desktop ${(probeOf(await a.d.state()) || {}).sheet}, phone ${(probeOf(await b.d.state()) || {}).sheet}`;
    let shots = false;
    const toAgain = async () => {
      if (!shots) {
        await Promise.all([a.d.frames(15), b.d.frames(15)]);
        await Promise.all([
          shot(b, "landing", "end of the hand on the phone: the last play lands on the pile, each seat's last play and cards left"),
          shot(a, "landing", "end of the hand: the last play on the pile with its name, before the settlement"),
        ]);
        rec.notes.push(`sheet once the landing shots were taken: ${await sheets()}`);
        await Promise.all([a.d.frames(70), b.d.frames(70)]);
        rec.notes.push(`sheet at the results: ${await sheets()}`);
        await Promise.all([
          shot(b, "results", "end of the hand on the phone: every hand face up, the settlement, the session"),
          shot(a, "results", "end of the hand: every hand face up at the seats, the settlement (places, chops, left-overs, cóng), the session"),
        ]);
        shots = (probeOf(await a.d.state()) || {}).screen === "results" && (probeOf(await b.d.state()) || {}).screen === "results";
      } else {
        await Promise.all([a.d.frames(85), b.d.frames(85)]);
      }
      const screens = [];
      for (const p of [b, a]) {
        const now = probeOf(await p.d.state());
        screens.push(now && now.screen);
        if (now && now.screen === "results" && now.again) await p.d.point(now.again[0], now.again[1], 1);
      }
      const due = resultsDue(a.frames, a.times, inHand);
      const left = due === null ? null : due - Date.now();
      rec.notes.push(`from the hand's end to the PLAY AGAIN taps: ${Math.round((Date.now() - ended) / 1000)} s of the results' 60 s (hand ${inHand}; at the taps: phone ${screens[0]}, desktop ${screens[1]}; the room's own deal ${left === null ? "not told" : `due in ${(left / 1000).toFixed(1)} s`})`);
      return { screens, due, left };
    };
    let again = await toAgain();
    for (let n = 2; n <= 3 && playAgain(again.screens, again.left, null) === "timer"; n++) {
      rec.notes.push(`the room's own deal came first, or was under 5 s away, at those taps: PLAY AGAIN${shots ? "" : " and the landing and results shots"} taken again at the end of the hand that follows`);
      ended = await playOut(inHand);
      again = await toAgain();
    }
    const trace = { a: [], b: [] };
    const traced = (p, key) => async (x) => {
      const t = `${x.screen}:${x.hand}`;
      if (trace[key][trace[key].length - 1] !== t) trace[key].push(t);
      return x.screen === "playing" && x.hand > inHand;
    };
    const againAt = Date.now();
    let aDone = null;
    for (let i = 0; i < 600; i++) {
      pa = probeOf(await a.d.state());
      pb = probeOf(await b.d.state());
      const da = pa && (await traced(a, "a")(pa));
      const db = pb && (await traced(b, "b")(pb));
      if (da && aDone === null) aDone = Date.now() - againAt;
      if (da && db && pa.hand === pb.hand) break;
      for (const [p, pr] of [[a, pa], [b, pb]]) {
        if (pr && pr.screen === "results" && pr.hand === 0 && trace[p === a ? "a" : "b"].some((t) => t.startsWith("playing:"))) {
          if (pr.again) await p.d.point(pr.again[0], pr.again[1], 1);
        }
      }
      await Promise.all([a.d.frames(1), b.d.frames(1)]);
    }
    const handTwo = a.frames.map((f) => {
      try {
        return JSON.parse(f);
      } catch (e) {
        return null;
      }
    }).filter((m) => m && m.t === "state" && ((m.hand && m.hand.n === inHand + 1) || (m.result && m.result.n === inHand + 1)));
    rec.notes.push(`hand ${inHand + 1} on the desktop: ${handTwo.length} states, phases ${[...new Set(handTwo.map((m) => m.phase))].join("/")}, last ply ${Math.max(0, ...handTwo.map((m) => (m.hand ? m.hand.ply : 0)))}, result ${JSON.stringify((handTwo.find((m) => m.result) || {}).result || null)}`);
    rec.notes.push(`after PLAY AGAIN: desktop ${trace.a.join(" > ")} (${aDone} ms), phone ${trace.b.join(" > ")} (${Date.now() - againAt} ms)`);
    check("a player who has a name is not asked again", (await a.page.$("#arcade-sheet")) === null && (await b.page.$("#arcade-sheet")) === null, "a name sheet is open");
    const heard = [a, b].map((p) => nextHandAt(p.frames, p.times, inHand));
    const dealtAt = heard.includes(null) ? null : Math.max(...heard);
    const proof = playAgain(again.screens, again.left, dealtAt === null ? null : again.due - dealtAt);
    check(
      "PLAY AGAIN on both deals the next hand at the same table",
      proof === "dealt" && pb.hand === pa.hand && pa.code === code,
      {
        dealt: `hands ${pa.hand} / ${pb.hand}, seats ${pa.you} / ${pb.you}, screens ${pa.screen} / ${pb.screen}, errors ${pa.error} / ${pb.error}`,
        timer: `at the results of three hands the room's own deal came first, or was under 5 s away, when PLAY AGAIN was tapped: last, phone ${again.screens[0]}, desktop ${again.screens[1]}, ${again.left} ms left`,
        nothing: `PLAY AGAIN on both pages dealt nothing: tapped with ${again.left} ms of the results left, and the next hand ${dealtAt === null ? "never came" : `came ${dealtAt - again.due} ms after the room's own deal was due`}`,
      }[proof],
    );
    if (pb.screen === "error" || pa.screen === "error") {
      for (const p of [a, b]) {
        const sockets = await p.page.evaluate(() => window.__sockets || []);
        rec.notes.push(`${p.viewport.name} sockets: ${JSON.stringify(sockets)}`);
        const tail = p.frames.slice(-12).map((f) => {
          try {
            const m = JSON.parse(f);
            return `${m.t}${m.phase ? ":" + m.phase : ""}${m.hand ? ":n" + m.hand.n + ":ply" + m.hand.ply : ""}${m.reason ? ":" + m.reason + "/" + m.for : ""}`;
          } catch (e) {
            return "?";
          }
        });
        rec.notes.push(`${p.viewport.name} frames: ${p.frames.length}, last: ${tail.join(" ")}`);
        const pr = probeOf(await p.d.state());
        rec.notes.push(`${p.viewport.name} probe: ${JSON.stringify(pr && { screen: pr.screen, phase: pr.phase, hand: pr.hand, you: pr.you, error: pr.error, chat: pr.chat, fun: pr.fun })}`);
      }
    }
    const live = (x) => Boolean(x && x.screen === "playing" && x.phase === "play");
    const inPlay = async (what) => {
      let pr = null;
      for (const end = Date.now() + 150000; Date.now() < end; ) {
        pr = probeOf(await b.d.state());
        if (live(pr)) return pr;
        if (pr && pr.screen === "error") break;
        await Promise.all([a.d.frames(2), b.d.frames(2)]);
      }
      throw new Error(`no hand in play for ${what}: ${JSON.stringify(pr, ["screen", "phase", "hand", "ply", "error"])}`);
    };
    const phone = {
      state: async () => {
        const st = await b.d.state();
        return { paused: st.paused, probe: probeOf(st) };
      },
      settle: () => b.d.frames(12),
      toggle: () => b.d.press("pause", 2),
      shown: async () => {
        await b.d.frames(10);
        await shot(b, "more-sheet", "the ⋯ sheet over a live table on the phone: it says the table plays on");
      },
      wait: async () => {
        if (!(await tableMove(a.d))) await Promise.all([a.d.frames(2), b.d.frames(2)]);
      },
    };
    let more = null;
    let last = null;
    const began = Date.now();
    while (!more && Date.now() - began < 150000) {
      more = await sheetOverHand(phone);
      last = more ? last : probeOf(await b.d.state());
      if (more || (last && last.screen === "error")) break;
      if (!(await tableMove(b.d))) await Promise.all([a.d.frames(2), b.d.frames(2)]);
    }
    check("the ⋯ sheet was opened over the live hand", more, `no hand in play, off the phone's turn, after ${Math.round((Date.now() - began) / 1000)} s: ${JSON.stringify(last, ["screen", "phase", "hand", "ply", "ready", "error"])}`);
    if (more) {
      rec.notes.push(`the ⋯ sheet: over hand ${more.hand} at ply ${more.from}; under it came ${JSON.stringify(more.seen)}`);
      check("⋯ in the app bar opens the table's sheet", more.opened, "not paused");
      check("the phone keeps reading its table while the ⋯ sheet is up: a move or the hand's end comes in", more.seen && more.still, JSON.stringify(more));
      check("a tap off the sheet closes it", more.closed, "still paused");
    }
    await inPlay("the playing shots");
    await shot(a, "playing", "the hand: seats with names, whose turn and its timer");
    await shot(b, "playing", "the same hand on the phone");
    await inPlay("the small-phone check");
    await b.page.setViewportSize({ width: 740, height: 300 });
    await b.d.frames(4);
    const targets = (await b.d.state()).targets;
    const small = targetProblems(targets, { width: 740, height: 300 }).concat(["pass", "hint", "sort", "play"].filter((n) => !targets[n]).map((n) => `${n} is missing`));
    check(`on a small phone on its side the table's buttons are there, at least ${MIN_TARGET} px and inside the window`, small.length === 0, small.join("; "));
    await shot(b, "playing", "the same hand on a small phone on its side: the stake line at the foot of the action column, under the turn's timer bar", "phone-landscape-short");
    await b.page.setViewportSize({ width: 390, height: 844 });
    await b.d.frames(4);
    const sb = await inPlay("the reactions");
    await b.d.point(sb.fun_open[0], sb.fun_open[1], 1);
    await b.d.frames(2);
    const sheet = probeOf(await b.d.state());
    await b.d.point(sheet.react_4[0], sheet.react_4[1], 1);
    const seen = await until(a, (x) => x.reactions > 0, 60);
    check("a reaction from one page shows on the other", seen && seen.reactions > 0, JSON.stringify(seen && seen.reactions));
    // Across the table, the player is at the top edge: the bubble stays on the field.
    await a.d.frames(8);
    await shot(a, "reaction", "a phrase reaction from the player across the table: a cream bubble under their name plate");
    const inField = (r) => r && r[0] >= 0 && r[1] >= 0 && r[0] + r[2] <= 1 && r[1] + r[3] <= 1;
    const bub = seen && (seen.bubbles || []).find((r) => r[4] === 2);
    check("the reaction of the player across the table is drawn at their seat, inside the field", inField(bub), JSON.stringify(seen && seen.bubbles));
    // And the other way: the host reacts, seen on the phone.
    const sa2 = probeOf(await a.d.state());
    await a.d.point(sa2.fun_open[0], sa2.fun_open[1], 1);
    await a.d.frames(2);
    const sheetA = probeOf(await a.d.state());
    await a.d.point(sheetA.react_1[0], sheetA.react_1[1], 1);
    const seenB = await until(b, (x) => (x.bubbles || []).some((r) => r[4] === 2), 60);
    await b.d.frames(8);
    await shot(b, "reaction", "the host's reaction, a drawn laughing face, on the phone under the host's name plate");
    check("the host's reaction shows on the phone at the seat across, inside the field", inField(seenB && (seenB.bubbles || []).find((r) => r[4] === 2)), JSON.stringify(seenB && seenB.bubbles));
    await turned(b, async () => {
      await until(b, (x) => !(x.bubbles || []).some((r) => r[4] === 2), 300);
      const sa3 = probeOf(await a.d.state());
      await a.d.point(sa3.fun_open[0], sa3.fun_open[1], 1);
      await a.d.frames(2);
      const sheetA3 = probeOf(await a.d.state());
      await a.d.point(sheetA3.react_2[0], sheetA3.react_2[1], 1);
      const seenB3 = await until(b, (x) => (x.bubbles || []).some((r) => r[4] === 2), 60);
      check("the host's drawn face shows on the phone turned sideways, inside the field", inField(seenB3 && (seenB3.bubbles || []).find((r) => r[4] === 2)), JSON.stringify(seenB3 && seenB3.bubbles));
      await b.d.frames(8);
      await shot(b, "reaction", "the host's drawn surprised face on a phone turned sideways, under the host's name plate", "phone-landscape");
    });
    const second = async () => {
      for (const p of [a, b]) await p.page.evaluate(() => window.localStorage.removeItem("retro-wasm-arcade:net.table"));
      await a.d.open(site.url, query({ game: "tien_len" }));
      let px = await until(a, (x) => x.phase === "rooms" && x.rooms, 120);
      await a.d.point(px.rooms[3][0], px.rooms[3][1], 1);
      px = await until(a, (x) => x.online && x.screen === "lobby", 60);
      await a.d.point(px.create[0], px.create[1], 1);
      px = await until(a, (x) => x.screen === "waiting" && x.code, 600);
      await b.d.open(site.url, query({ room: px.code }));
      const pbx = await until(b, (x) => x.online && x.screen === "waiting" && x.code === px.code, 600);
      check("a second private room for the chat: both players in its waiting room", pbx && pbx.code === px.code, JSON.stringify(pbx && { screen: pbx.screen, code: pbx.code }));
    };
    await second();
    await chatStep(a, b, { check, shot, until, rec });
    const leaks = [];
    const TOP = "chat,fun,autoFinish,practice,code,host,kind,last,link,phase,result,room,seats,stake,startsIn,t,table,waiting,you,hand,rules,handRules,tally".split(",");
    const HAND = "auto,seated,finish,history,mine,mustInclude,n,passed,played,ply,trick,turn,turnLeft,turnTotal,cong,stuck".split(",");
    for (const [p, q] of [
      [a, b],
      [b, a],
    ]) {
      const theirs = handsHeld(q.frames);
      for (const f of p.frames) {
        if (/"seed"|"deck"/.test(f)) leaks.push(`${p.viewport.name} got a seed or deck field`);
        // Every hand is shown only once the hand is over (the results).
        if (/"hands"/.test(f) && !/"phase":"results"/.test(f)) leaks.push(`${p.viewport.name} got hands before the hand was over`);
        let msg;
        try {
          msg = JSON.parse(f);
        } catch (e) {
          leaks.push(`${p.viewport.name}: a message that is not JSON`);
          continue;
        }
        if (msg.t !== "state") continue;
        const extra = Object.keys(msg).filter((k) => !TOP.includes(k));
        if (extra.length) leaks.push(`unexpected fields: ${extra.join(",")}`);
        if (msg.hand) {
          const extraHand = Object.keys(msg.hand).filter((k) => !HAND.includes(k));
          if (extraHand.length) leaks.push(`unexpected hand fields: ${extraHand.join(",")}`);
          // This page's own cards are never the other page's cards.
          if (msg.result) leaks.push(`${p.viewport.name} got a result while a hand was in play`);
          if (otherHand(msg, theirs)) leaks.push(`${p.viewport.name} was sent the other player's hand ${msg.hand.mine} (hand ${msg.hand.n})`);
        }
      }
    }
    // A host on a phone: its own room, the seat setup, then alone (START off).
    const c = await open(VIEWPORTS[1]);
    await c.d.open(site.url, query({ game: "tien_len" }));
    let pc = await until(c, (x) => x.phase === "rooms" && x.rooms, 120);
    await c.d.point(pc.rooms[3][0], pc.rooms[3][1], 1);
    pc = await until(c, (x) => x.online && x.screen === "lobby", 60);
    await c.d.point(pc.create[0], pc.create[1], 1);
    // Cancel on the name sheet: no table, the reason, back to the lobby; then again with a name.
    await c.page.waitForSelector("#arcade-sheet input", { timeout: 60000 });
    await c.page.click("#arcade-sheet-cancel");
    pc = await until(c, (x) => x.screen === "error", 300);
    check("Cancel on the name sheet opens no table and says why", pc.screen === "error" && pc.error === "no_name" && (await c.page.$("#arcade-sheet")) === null, `${pc.screen} ${pc.error}`);
    await c.d.point(pc.back[0], pc.back[1], 1);
    pc = await until(c, (x) => x.screen === "lobby", 120);
    await c.d.frames(10);
    await c.d.point(pc.create[0], pc.create[1], 1);
    await nameFirst(c);
    pc = await until(c, (x) => x.screen === "waiting" && x.players === 4, 600);
    await c.d.frames(6);
    await shot(c, "setup", "a host on a phone: three bots, each with its level and X");
    for (const x of pc.setup) {
      const before = pc.players;
      await c.d.point(x.off[0], x.off[1], 1);
      pc = await until(c, (y) => y.players === before - 1, 300);
    }
    await c.d.point(pc.start[0], pc.start[1], 1);
    await c.d.frames(30);
    pc = probeOf(await c.d.state());
    check("alone in a room, START deals nothing", pc.players === 1 && pc.screen === "waiting", `${pc.players} players, ${pc.screen}`);
    await shot(c, "alone", "the host alone: + BOT on every seat, START off until two are at the table");
    check("no message to a page holds another player's hand, the seed or the deck", leaks.length === 0 && a.frames.length > 20 && b.frames.length > 20, leaks.slice(0, 3).join("; ") || `${a.frames.length} and ${b.frames.length} messages checked`);
    rec.notes.push(`${a.frames.length} + ${b.frames.length} WebSocket messages checked`);
  } catch (e) {
    check("ran to the end", false, String(e.message || e).split("\n")[0]);
    for (const p of players) fs.writeFileSync(path.join(opts.out, `frames-${p.viewport.name}.json`), JSON.stringify(p.frames.map((f) => { try { return JSON.parse(f); } catch (x) { return f; } })));
  } finally {
    for (const p of players) await p.context.close().catch(() => {});
  }
  rec.seconds = (Date.now() - started) / 1000;
  check("no page errors", rec.issues.length === 0, rec.issues.map((i) => `${i.kind}: ${i.text}`).join(" | "));
  rec.ok = rec.checks.every((c) => c.ok);
  printRecord(rec);
  return records;
}

// A player from Node at a private room: an account, a seat by the room's
// code, and its socket open (a seat whose socket never opens is let go after
// a minute). Returns { close }.
async function seatFiller(base, code) {
  const c = client(base);
  const acc = (await c.call("POST", "/v1/accounts")).data;
  const r = await c.call("POST", "/v1/tables/join", { code, game: "tien_len" }, acc.key);
  if (r.status !== 200) throw new Error(`the third player could not join: HTTP ${r.status} ${JSON.stringify(r.data)}`);
  const ws = new WebSocket(`${base.replace(/^http/, "ws")}${r.data.socket}?ticket=${encodeURIComponent(r.data.ticket)}`);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", () => reject(new Error("the third player's socket did not open")), { once: true });
  });
  return { close: () => ws.close() };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(WRANGLER)) {
    console.error("online.js: the server's packages are missing. Run: npm ci --prefix server");
    return 3;
  }
  if (!fs.existsSync(path.join(opts.dist, "index.html"))) {
    console.error(`online.js: ${opts.dist} has no index.html. Run: trunk build --release`);
    return 1;
  }
  const browser = await launch();
  fs.rmSync(opts.out, { recursive: true, force: true });
  fs.mkdirSync(opts.out, { recursive: true });
  const started = Date.now();
  let api;
  try {
    api = await startApi();
  } catch (e) {
    await browser.close();
    console.error(`online.js: ${e.message}`);
    return 1;
  }
  console.log(`Local arcade server: ${api.url} (wrangler dev --local)`);
  wire.watch(browser, api.url);
  const site = await serve(opts.dist);
  const records = [];
  const viewports = VIEWPORTS.filter((v) => !opts.viewports || opts.viewports.includes(v.name));
  try {
    if (!opts.arenaOnly) {
      // Players already on this week's board.
      const c = client(api.url);
      const players = await Promise.all(SEEDED.map(([name, score]) => c.player(name, score)));
      await sleep(3200);
      for (const p of players) {
        const r = await c.finish(p);
        if (r.status !== 200) throw new Error(`seeding ${p.id}: HTTP ${r.status} ${JSON.stringify(r.data)}`);
      }
      if (!opts.tableOnly && !opts.quaysOnly) {
        for (const viewport of viewports) {
          records.push(...(await runViewport(browser, site, api, viewport, opts)));
        }
      }
      if (!opts.quaysOnly) {
        records.push(...(await runTable(browser, site, api, opts)));
        records.push(...(await runPoker(browser, site, api, opts, Driver)));
      }
      records.push(...(await runQuays(browser, site, api, opts, VIEWPORTS, players, targetProblems)));
    }
    if (!opts.tableOnly && !opts.quaysOnly) records.push(...(await withArena(browser, site, opts)));
    if (!opts.arenaOnly) {
      const lines = api.log.join("").split("\n");
      const preflights = lines.filter((l) => /\] OPTIONS \//.test(l));
      const rec = { viewport: "server", screen: "no-preflight", checks: [], shots: [], issues: [], notes: [], frames: 0, seconds: 0, frameMs: null };
      const requests = lines.filter((l) => /\] (GET|POST|PUT) \//.test(l)).length;
      const pages = lines.filter((l) => /\] POST \/v1\/tables\/(quick|rooms|resume) /.test(l)).length;
      rec.checks.push({ name: "the wrangler dev log holds the pages' own calls (a quick join, a room opened, a resume)", ok: pages > 0, detail: `${pages} of ${requests} requests` });
      rec.checks.push({ name: "no CORS preflight reached the server in the whole run (the wrangler dev log)", ok: preflights.length === 0, detail: `${preflights.length} OPTIONS: ${preflights.slice(0, 3).join(" | ")}` });
      rec.notes.push(`${requests} requests in the log, ${preflights.length} OPTIONS`);
      rec.ok = rec.checks.every((c) => c.ok);
      printRecord(rec);
      records.push(rec);
    }
  } finally {
    await wire.save();
    await browser.close().catch(() => {});
    await site.close();
    await api.close();
  }
  const failed = records.filter((r) => !r.ok);
  const summary = {
    ok: failed.length === 0 && records.length > 0,
    seconds: (Date.now() - started) / 1000,
    seed: 1,
    chromium: process.env.HARNESS_CHROMIUM_ARGS || "--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader",
    wasmBytes: fs.statSync(path.join(opts.dist, "retro-wasm-arcade.wasm")).size,
    wasmBudgetBytes: Number(process.env.WASM_BUDGET_BYTES) || null,
    viewports,
    records,
  };
  fs.writeFileSync(path.join(opts.out, "results.json"), JSON.stringify(summary, null, 2));
  const sheet = writeReport(opts.out, summary);
  console.log("");
  console.log(`${summary.ok ? "ONLINE CHECK PASSED" : "ONLINE CHECK FAILED"}: ${records.length - failed.length} of ${records.length} screens passed in ${summary.seconds.toFixed(0)} s`);
  console.log(`Contact sheet: ${sheet}`);
  return summary.ok ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(e);
    process.exit(1);
  }
);
