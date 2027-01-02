#!/usr/bin/env node
// Browser check for the Neon Arcade. Serves dist/, opens the menu and every
// game in headless Chromium at four screen sizes, drives them with keyboard,
// mouse and touch, and writes screenshots plus a contact sheet.
//
//   node tools/harness/check.js [options]
//     --dist <dir>        site to check (default: <repo>/dist)
//     --out <dir>         report folder (default: <repo>/harness-out)
//     --quick             desktop only
//     --viewports <list>  comma-separated names from VIEWPORTS below
//     --games <list>      comma-separated game ids (default: every game)
//     --seed <n>          random seed handed to the game (default 1)
//     --dpr <n>           device pixel ratio for every viewport
//     --probe             only test that Chromium starts
//
// Exit status: 0 all checks passed, 1 a check failed, 2 bad usage,
// 3 Chromium is not installed or cannot start.
//
// HARNESS_CHROMIUM_ARGS replaces the Chromium flags, which by default select
// the software renderer so that the check runs without a GPU. On a Mac,
// HARNESS_CHROMIUM_ARGS="--use-angle=metal" is many times faster.
//
// The game list comes from the running wasm (window.arcade.games), so a new
// game is checked without editing this file. See docs/adding-a-game.md.
"use strict";

const fs = require("fs");
const path = require("path");
const { serve } = require("./lib/server");
const { Driver, mash, OPEN_FRAMES } = require("./lib/driver");
const { decodePng, measure, isBlank } = require("./lib/image");
const { writeReport } = require("./lib/report");
const { hubCovers } = require("./lib/cover");
const { emulate, sample, pace, line } = require("./lib/pace");
const { presses, plant, pressLine } = require("./lib/press");
const clock = require("./lib/clock");
const webgl = require("./lib/webgl");

const REPO = path.resolve(__dirname, "../..");
const STORAGE_PREFIX = "retro-wasm-arcade:best.";
// Game time per frame, in ms. The hub never advances more than 1/30 s in a
// frame, so this is what a slow machine plays at anyway.
const STEP_MS = 33;
const BOMB = "bomb_factory";
const XI_DACH = "xi_dach";
const PAGE_CHOOSER = "board";
const PAGE_SMALL = "choi";
const PAGE_MODES = fs.readdirSync(path.join(REPO, "pages")).filter((name) => !["shared", PAGE_CHOOSER, PAGE_SMALL].includes(name) && fs.existsSync(path.join(REPO, "pages", name, "build.mjs"))).sort();
const PAGE_FULL = "phone-portrait";
const PAGE_PACED = ["phone-portrait", "phone-landscape"];
const PAGE_SAMPLE_MS = 12000;
const PAGE_STILLS = { "phone-portrait": ["card", "contest", "list"], "tablet-portrait": ["card", "contest", "list"] };
const PAGE_STILLS_GAME = "n=2&seed=1450";
const PAGE_FLIGHT = { game: "n=2&seed=1177", step: 9 };
const PAGE_DUEL = { views: ["desktop", "phone-portrait"], games: ["n=2&seed=7", "n=2&seed=23", "n=2&seed=41"] };
const PAGE_TURNS = { seed: 1450, room: 11, seconds: 45, card: 3500, walk: 2000, bought: 1200, scene: 400, thumb: 500, round: 10000, longest: 15000, left: 15, step: 14, games: { 7: "14,1850000,1250000", 23: "14,1000000,1110000" } };
const PAGE_FIRST = { ready: 1000, slice: 200, slowdown: 4, fold: { width: 360, height: 640 }, views: { upright: { width: 390, height: 844 }, sideways: { width: 844, height: 390 }, desktop: { width: 1280, height: 800 } }, end: "n=2&seed=1177" };
const PAGE_PANEL = [[740, 360, 0], [844, 390, 47], [844, 390, 0]];
const PAGE_STILLS_BY = { card: 1, contest: 3, list: 5 };
const XI_DACH_NATURAL = 4;
const XI_DACH_FIVE = 100;
const SOLITAIRE_STALLS = 0;
const AUTO_ROUNDS = { first: 66, tries: 12 };
const ROUND_STILLS = [
  { name: "early", from: 100, to: 300, broke: true, label: "early: crates, and one just broken" },
  { name: "", from: 380, to: 460, label: "a round under way" },
  { name: "overtime", from: 1840, to: 1855, label: "the rising tide: the banner, the outer ring warned" },
  { name: "shutdown", from: 1958, to: 2040, label: "the tide: the outer ring under water, the next ring warned" },
];
const ROBOTS_APART = 60;
const CHOOSER = ["rivals_1", "rivals_2", "rivals_3", "level_easy", "level_normal", "map_back", "map", "start"];
const SMALL_TILE = 36;
const EDGE_BY = 1800;
const HUD_OVER = (a) => {
  const p = a.probe ? JSON.parse(a.probe) : {};
  const f = a.targets.field;
  if (a.status !== "running" || !p.me || !p.seen || !p.seats || !f) return "";
  const k = f.w / p.seen[2];
  const [x, y] = [f.x + (p.seats[0][0] - p.seen[0]) * k, f.y + (p.seats[0][1] - p.seen[1]) * k];
  const on = (r) => r && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
  return ["status", "menu", "pause", "action"].find((n) => on(a.targets[n])) || "";
};
const MAP_STILL_TICK = 160;
const LEFT = 3;
const DOWN = 2;

// Software rendering time grows with the pixel count (a 390x844 page draws
// about 6 times slower at pixel ratio 2 than at 1), so only the phone in
// portrait, the commonest real case, and the small phone (the card games'
// entry screens only) run at a high pixel ratio. --dpr 3 forces one for
// every viewport.
const VIEWPORTS = [
  { name: "desktop", width: 1100, height: 700, dpr: 1, touch: false },
  { name: "phone-portrait", width: 390, height: 844, dpr: 2, touch: true },
  { name: "phone-landscape", width: 844, height: 390, dpr: 1, touch: true },
  { name: "tablet-portrait", width: 768, height: 1024, dpr: 1, touch: true },
  // A phone on its side under the browser's bar (Android Chrome, iPhone SE):
  // shorter than the settings sheet, which must scroll. Only the screens in
  // `only` run here.
  { name: "phone-landscape-short", width: 740, height: 300, dpr: 1, touch: true, only: ["menu", "settings"] },
  // Phones on their side as they really are: an iPhone with its notch and
  // home bar (insets through ?inset_*=, which headless Chromium cannot
  // show), and a small one (iPhone SE). An arcade game, its status in the
  // side column, and the card games' entry screens.
  { name: "phone-landscape-notch", width: 844, height: 390, dpr: 1, touch: true, query: { inset_l: 47, inset_r: 47, inset_b: 21 }, only: ["hook_miner", "pickers"] },
  { name: "phone-landscape-small", width: 667, height: 375, dpr: 1, touch: true, only: ["hook_miner", "pickers"] },
  { name: "phone-small", width: 320, height: 568, dpr: 2, touch: true, only: ["pickers"] },
  { name: "phone-360", width: 360, height: 780, dpr: 1, touch: true, only: [BOMB] },
  { name: "phone-430", width: 430, height: 932, dpr: 1, touch: true, only: [BOMB] },
];

// Console output that is about headless Chromium, not about the arcade.
const IGNORED_CONSOLE = [];

// Targets that are not buttons: no minimum size.
const NOT_BUTTONS = new Set(["field", "stick", "action", "status", "score", "combo", "reason", "turn"]);
// Smallest side of a touch target, in CSS pixels.
const MIN_TARGET = 44;
// The nickname the check types into the page's nickname sheet: Vietnamese,
// to prove the font draws it.
const NICKNAME = "Tiến Lê";

// Tries a scoring script gets when the game ends before it scores.
const SCORE_ATTEMPTS = 3;

// Frames of generic input for a game without a scoring script.
const DEFAULT_FRAMES = 24;

const HELD_TICKS = 10;

function parseArgs(argv) {
  const opts = {
    dist: path.join(REPO, "dist"),
    out: path.join(REPO, "harness-out"),
    viewports: null,
    games: null,
    seed: 1,
    dpr: null,
    probe: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      if (i + 1 >= argv.length) {
        usage(`${arg} needs a value`);
      }
      return argv[++i];
    };
    if (arg === "--dist") opts.dist = path.resolve(value());
    else if (arg === "--out") opts.out = path.resolve(value());
    else if (arg === "--quick") opts.viewports = ["desktop"];
    else if (arg === "--viewports") opts.viewports = value().split(",");
    else if (arg === "--games") opts.games = value().split(",");
    else if (arg === "--seed") opts.seed = Number(value());
    else if (arg === "--dpr") opts.dpr = Number(value());
    else if (arg === "--probe") opts.probe = true;
    else usage(`unknown option ${arg}`);
  }
  if (!Number.isInteger(opts.seed) || opts.seed < 0 || opts.seed > 999999999) {
    usage("--seed must be a whole number of at most nine digits");
  }
  if (opts.dpr !== null && !(opts.dpr >= 1 && opts.dpr <= 4)) {
    usage("--dpr must be between 1 and 4");
  }
  for (const name of opts.viewports || []) {
    if (!VIEWPORTS.some((v) => v.name === name)) {
      usage(`unknown viewport ${name}; known: ${VIEWPORTS.map((v) => v.name).join(", ")}`);
    }
  }
  return opts;
}

function usage(message) {
  console.error(`check.js: ${message}`);
  console.error("usage: node tools/harness/check.js [--quick] [--viewports a,b] [--games a,b] [--seed n] [--dpr n] [--dist dir] [--out dir] [--probe]");
  process.exit(2);
}

function chromiumArgs() {
  const custom = process.env.HARNESS_CHROMIUM_ARGS;
  if (custom !== undefined) {
    return custom.split(/\s+/).filter(Boolean);
  }
  // --disable-gpu-vsync and --disable-frame-rate-limit draw a little faster
  // but made screenshots time out; do not add them back.
  return ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"];
}

async function homeLinks(base, dist) {
  const rec = { viewport: "desktop", screen: "choi-links", checks: [], shots: [], issues: [], notes: [], frames: 0, seconds: 0, frameMs: null };
  const check = (name, ok, detail = "") => rec.checks.push({ name, ok: Boolean(ok), detail: String(detail) });
  const home = fs.readFileSync(path.join(dist, "choi/index.html"), "utf8");
  const links = [...home.matchAll(/<a class="tile" id="([^"]+)" href="([^"]+)"/g)].map((m) => ({ id: m[1], url: new URL(m[2], `${base}choi/`).href }));
  check("the small games' home page has its tiles", links.length >= 6, `${links.length} tiles`);
  const browser = await launch();
  try {
    for (const { id, url } of links) {
      const status = await fetch(url).then((answer) => answer.status, () => 0);
      check(`${id}: its link answers`, status === 200, `${url}: ${status}`);
      if (!url.includes("?game=")) continue;
      const context = await browser.newContext();
      const tab = await context.newPage();
      await tab.goto(url, { timeout: 120000 }).catch(() => {});
      const opened = await tab.waitForFunction((want) => window.arcade && window.arcade.screen === "game" && window.arcade.game === want, id, { timeout: 120000 }).then(() => true, () => false);
      check(`${id}: the hub opens that game from its tile`, opened, url);
      await context.close();
    }
  } finally {
    await browser.close().catch(() => {});
  }
  rec.ok = rec.checks.every((c) => c.ok);
  console.log(`${rec.ok ? "PASS" : "FAIL"}  ${rec.viewport} / ${rec.screen}`);
  for (const c of rec.checks.filter((c) => !c.ok)) console.log(`      x ${c.name}: ${c.detail}`);
  return rec;
}

async function launch() {
  let chromium;
  try {
    ({ chromium } = require("playwright"));
  } catch (e) {
    console.error("check.js: the playwright package is missing. Run: npm ci --prefix tools/harness");
    process.exit(3);
  }
  try {
    return await chromium.launch({ args: chromiumArgs() });
  } catch (e) {
    console.error("check.js: Chromium did not start.");
    console.error(String(e.message || e).split("\n").slice(0, 6).join("\n"));
    console.error("Install it once with: (cd tools/harness && npx playwright install chromium)");
    console.error("On Linux it may also need system libraries: npx playwright install-deps chromium");
    process.exit(3);
  }
}

function loadPlay(id) {
  const file = path.join(__dirname, "plays", `${id}.js`);
  if (!fs.existsSync(file)) {
    return { score: null, endings: [], scripted: false };
  }
  return { score: null, endings: [], ...require(file), scripted: true };
}

// Problems with the targets on screen: smaller than a fingertip, or cut off
// by the window.
function targetProblems(targets, viewport) {
  const out = [];
  for (const [name, r] of Object.entries(targets)) {
    if (!NOT_BUTTONS.has(name) && (r.w < MIN_TARGET - 0.5 || r.h < MIN_TARGET - 0.5)) {
      out.push(`${name} is ${r.w.toFixed(0)}x${r.h.toFixed(0)}`);
    }
    if (r.x < -0.5 || r.y < -0.5 || r.x + r.w > viewport.width + 0.5 || r.y + r.h > viewport.height + 0.5) {
      out.push(`${name} leaves the window`);
    }
  }
  return out;
}

function overlaps(a, b) {
  return a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;
}

function inside(a, b) {
  return a.x >= b.x - 0.5 && a.y >= b.y - 0.5 && a.x + a.w <= b.x + b.w + 0.5 && a.y + a.h <= b.y + b.h + 0.5;
}

// Runs every check for one viewport and returns its records.
async function runViewport(browser, baseUrl, viewport, index, opts) {
  const records = [];
  const dpr = opts.dpr || viewport.dpr;
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: dpr,
    hasTouch: viewport.touch,
    isMobile: viewport.touch,
    locale: "en-US",
    timezoneId: "UTC",
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  const d = new Driver(page, cdp, viewport);
  // api=none: the arcade with no server (web/arcade_net.js names the live
  // API, which the check must never call).
  const query = (extra) => ({ ...extra, ...(viewport.query || {}), seed: opts.seed, step: STEP_MS, api: "none" });
  const audio = () => page.evaluate(() => JSON.parse(JSON.stringify(window.arcadeAudio || null)));
  const stored = (key) => page.evaluate((k) => window.localStorage.getItem("retro-wasm-arcade:" + k), key);
  page.on("dialog", (dialog) => {
    issue("browser dialog", dialog.message());
    dialog.dismiss().catch(() => {});
  });

  let rec = null;
  let wasm = null;
  let strings = [];
  const issue = (kind, text) => {
    if (rec && !IGNORED_CONSOLE.some((re) => re.test(text))) {
      rec.issues.push({ kind, text });
    }
  };
  const watch = (p, failing = null) => {
    const failed = (url) => failing !== null && url.split("?")[0].endsWith(failing);
    p.on("console", (m) => {
      if ((m.type() === "error" || m.type() === "warning") && !(failed(m.location().url || "") && m.text() === "Failed to load resource: net::ERR_FAILED")) {
        issue(`console ${m.type()}`, m.text());
      }
    });
    p.on("pageerror", (e) => issue("page error", String(e)));
    p.on("crash", () => issue("page error", "the page crashed"));
    p.on("requestfailed", (r) => {
      if (!failed(r.url())) issue("request failed", `${r.url()} ${r.failure() ? r.failure().errorText : ""}`);
    });
    p.on("response", (r) => {
      if (r.url().includes("/i18n/cards.")) strings.push(r.status());
      if (r.url().split("?")[0].endsWith(".wasm")) {
        wasm = { status: r.status(), type: r.headers()["content-type"] || "" };
      } else if (r.status() >= 400) {
        issue("request failed", `${r.url()} HTTP ${r.status()}`);
      }
    });
  };
  watch(page);

  const upright = viewport.touch && viewport.height > viewport.width && viewport.width < 480;
  const awake = async () => {
    if (!(await d.state()).targets.turn) await d.wake();
  };
  const sideways = (on) => page.setViewportSize(on ? { width: viewport.height, height: viewport.width } : { width: viewport.width, height: viewport.height });
  const turnCard = async (check, shot, what) => {
    const t = (await d.state()).targets;
    check(`${what}: on an upright phone the turn card stands in for the field, the pad and the status`, t.turn && !t.field && !t.stick && !t.action && !t.status, Object.keys(t).join(", "));
    const bad = targetProblems(t, viewport);
    check(`${what}: the card's buttons are at least 44 px and inside the window`, bad.length === 0, bad.join(", "));
    await shot("", `${what}: the turn card on an upright phone`);
    await sideways(true);
    await d.frames(3);
    const on = (await d.state()).targets;
    check(`${what}: turned on its side the card goes, and the field and the pad are back`, !on.turn && on.field && on.stick && on.action, Object.keys(on).join(", "));
    await sideways(false);
    await d.frames(2);
  };

  // Runs `body` as one record (one cell of the contact sheet). An exception
  // is a failed check, and the next record starts from a fresh page load.
  const record = async (screen, body) => {
    if (viewport.only && !viewport.only.includes(screen)) {
      return { skipped: true };
    }
    rec = { viewport: viewport.name, screen, checks: [], shots: [], issues: [], notes: [], frames: 0, seconds: 0, frameMs: null };
    records.push(rec);
    const current = rec;
    const check = (name, ok, detail = "") => current.checks.push({ name, ok: Boolean(ok), detail: String(detail) });
    const shot = async (suffix, label, from = page) => {
      const file = `${viewport.name}--${screen}${suffix ? "-" + suffix : ""}.png`;
      // A software-rendered frame can take seconds on a busy machine.
      const buffer = await from.screenshot({ path: path.join(opts.out, file), timeout: 120000 });
      current.shots.push({ file, label });
      return decodePng(buffer);
    };
    const started = Date.now();
    let firstFrame = null;
    try {
      await body({ check, shot, note: (text) => current.notes.push(text), begin: (f) => (firstFrame = f) });
    } catch (e) {
      check("ran to the end", false, String(e.message || e).split("\n")[0]);
    }
    current.seconds = (Date.now() - started) / 1000;
    try {
      const frame = await page.evaluate(() => (window.arcade ? window.arcade.frame : 0));
      current.frames = firstFrame === null ? frame : frame - firstFrame;
    } catch (e) {
      /* the page is gone; the failed check above already says so */
    }
    check("no console errors or warnings", current.issues.length === 0, current.issues.map((i) => `${i.kind}: ${i.text}`).join(" | "));
    current.ok = current.checks.every((c) => c.ok);
    const pace = current.frameMs === null ? "" : `, ${current.frameMs.toFixed(0)} ms/frame`;
    console.log(`${current.ok ? "PASS" : "FAIL"}  ${viewport.name} / ${screen}  (${current.frames} frames, ${current.seconds.toFixed(0)} s${pace})${current.info ? "  " + current.info : ""}`);
    for (const n of current.notes) {
      console.log(`      - ${n}`);
    }
    for (const c of current.checks.filter((c) => !c.ok)) {
      console.log(`      x ${c.name}${c.detail ? ": " + c.detail : ""}`);
    }
    return current;
  };

  const cardOf = (id) => (games.length > 0 && id === games[0].id ? "featured_card" : id);
  const startable = (list) => (list.length > 0 ? list : games);

  const scaled = (r, inset = 0) => ({
    x: (r.x + r.w * inset) * dpr,
    y: (r.y + r.h * inset) * dpr,
    w: r.w * (1 - inset * 2) * dpr,
    h: r.h * (1 - inset * 2) * dpr,
  });

  // --- Lobby: Games ---------------------------------------------------------
  let games = [];
  await record("menu", async ({ check, shot, note }) => {
    wasm = null;
    strings = [];
    await d.open(baseUrl, query({}));
    check("wasm loaded as application/wasm", wasm && wasm.status === 200 && wasm.type === "application/wasm", wasm ? `HTTP ${wasm.status}, ${wasm.type}` : "the page never requested a .wasm file");
    check("both card strings files loaded with the font, before the first frame", strings.length === 2 && strings.every((s) => s === 200), `HTTP ${strings.join(", ") || "none"}`);
    await d.frames(6);
    let st = await d.state();
    games = st.games;
    check("shows the lobby on Games", st.screen === "menu" && st.section === "games", `screen ${st.screen}, section ${st.section}`);
    const silent = await audio();
    check("audio waits for a gesture", silent && silent.state === "locked" && silent.played === 0, JSON.stringify(silent));
    check("lists at least one game", games.length > 0);
    const nav = ["tab_games", "tab_ranking", "tab_profile", "settings"].filter((n) => !st.targets[n]);
    check("tabs and settings are there", nav.length === 0, `missing ${nav.join(", ")}`);
    check("the shop, not built yet, has no tab", !st.targets.tab_shop, "tab_shop is a target");
    const below = ["tien_len", "poker"].filter((id) => games.some((g) => g.id === id) && !(st.targets[id] && st.targets[id].h >= 149.5));
    check("the card games open the hub, whole, before any scrolling", below.length === 0, `not wholly in view: ${below.join(", ")}`);
    const image = await shot("", "lobby");
    await d.reveal("featured", 6);
    const fst = await d.state();
    const featured = fst.targets.featured_card;
    check("the featured card is there, with its Play button on it", featured && inside(fst.targets.featured, featured), `featured ${JSON.stringify(fst.targets.featured)}, featured_card ${JSON.stringify(featured)}`);
    await d.scrollBy(-fst.scroll - 100);
    st = await d.state();
    const whole = measure(image);
    check("not blank", !isBlank(whole), `${whole.colors} colours, ${(whole.edges * 100).toFixed(2)}% edges`);
    rec.frameMs = await d.frameTime(8);

    // Scroll through: every card must come into view, inside the window,
    // drawn, big enough, and never on top of another.
    const seen = {};
    const clashes = new Set();
    const small = new Set();
    const empty = new Set();
    const repeated = [];
    for (let step = 0; step < 12; step++) {
      st = await d.state();
      for (const p of targetProblems(st.targets, viewport)) small.add(p);
      const here = games.map((g) => cardOf(g.id)).filter((id) => st.targets[id]);
      if (games.length > 0 && st.targets[games[0].id]) repeated.push(`at ${st.scroll.toFixed(0)} px`);
      for (let i = 0; i < here.length; i++) {
        seen[here[i]] = st.targets[here[i]];
        for (let j = i + 1; j < here.length; j++) {
          if (overlaps(st.targets[here[i]], st.targets[here[j]])) clashes.add(`${here[i]}+${here[j]}`);
        }
      }
      if (step === 0 || here.some((id) => !empty.has(id))) {
        const pic = decodePng(await page.screenshot({ timeout: 120000 }));
        for (const id of here) {
          if (isBlank(measure(pic, scaled(st.targets[id], 0.06)))) empty.add(id);
          else empty.delete(id);
        }
      }
      if (st.scroll >= st.scrollMax - 1) break;
      await d.scrollBy(viewport.height * 0.6);
    }
    const missing = games.map((g) => cardOf(g.id)).filter((id) => !seen[id]);
    check("every game card scrolls into view", missing.length === 0, `never in view: ${missing.join(", ")}`);
    check("cards do not overlap", clashes.size === 0, [...clashes].join(", "));
    check("the featured game is not repeated in the grid", repeated.length === 0, `${games[0] && games[0].id} in the grid ${repeated.join(", ")}`);
    check("every card is drawn", empty.size === 0, `blank card: ${[...empty].join(", ")}`);
    check(`buttons at least ${MIN_TARGET} px and inside the window`, small.size === 0, [...small].join("; "));
    st = await d.state();
    note(`lobby scrolls ${st.scrollMax.toFixed(0)} px`);
    await shot("scrolled", "lobby, scrolled to the end");
    await d.scrollBy(-st.scrollMax - 100);
    await d.reveal("card_room", 6);
    await d.press("card_room", 2);
    await d.frames(4);
    check("with no server the private-room button opens nothing", !(await d.state()).targets.pick_tien_len, "a pick sheet opened");
  });

  // --- Lobby: Ranking, Profile, settings, Vietnamese ----------------------
  const sectionShot = async (section, check, shot, label, suffix = "") => {
    await d.press(`tab_${section}`, 2);
    const ok = await d.until(`(a) => a.section === ${JSON.stringify(section)}`, 20);
    await d.frames(10);
    check(`the ${section} tab opens ${section}`, ok, "the section did not change");
    const st = await d.state();
    const image = await shot(suffix, label);
    const m = measure(image);
    check("not blank", !isBlank(m), `${m.colors} colours, ${(m.edges * 100).toFixed(2)}% edges`);
    const problems = targetProblems(st.targets, viewport);
    check(`buttons at least ${MIN_TARGET} px and inside the window`, problems.length === 0, problems.join("; "));
    return st;
  };
  await record("ranking", async ({ check, shot }) => {
    await d.open(baseUrl, query({}));
    await d.frames(4);
    await sectionShot("ranking", check, shot, "ranking (no server: the preview)");
    rec.frameMs = await d.frameTime(8);
  });
  await record("profile", async ({ check, shot }) => {
    await d.open(baseUrl, query({}));
    await d.frames(4);
    await d.press("tab_profile", 2);
    await d.until((a) => a.section === "profile", 20);
    // The tab switches at the end of a frame: wait for one drawn with Profile.
    await d.frames(3);
    await d.press("nickname", 2);
    await d.sheet(NICKNAME);
    // The name arrives a frame later.
    await d.frames(6);
    const name = await stored("profile.nickname");
    check("EDIT asks for a nickname and keeps it", name === NICKNAME, `stored ${JSON.stringify(name)}`);
    await sectionShot("profile", check, shot, `profile, renamed ${NICKNAME}`);
    rec.frameMs = await d.frameTime(8);
  });
  await record("page-card", async ({ check, shot, note }) => {
    const fits = async (tab, what) => {
      const bad = await tab.evaluate(webgl.SMALL_TARGETS, MIN_TARGET);
      check(`${what}: every button is at least ${MIN_TARGET} px and inside the window's width`, bad.length === 0, bad.join(", "));
    };
    const hub = async (lang) => {
      await page.evaluate((v) => window.localStorage.setItem("retro-wasm-arcade:ui.lang", v), lang === "vi" ? "2" : "1");
      await d.open(baseUrl, query({}));
      await d.frames(4);
      const shown = await page.evaluate(() => document.documentElement.lang);
      check(`the hub shows ${lang}`, shown === lang, shown);
    };
    const leave = async (id, key) => {
      const at = key ? null : await d.target(id).then((t) => ({ x: t.x + t.w / 2, y: t.y + t.h / 2 }));
      if (key) await page.keyboard.down(key);
      else if (d.touch) await d.touches([at], 2);
      else {
        await page.mouse.move(at.x, at.y);
        await page.mouse.down();
        await d.frames(2);
        await page.mouse.up();
      }
      await d.grant(2).catch((e) => {
        if (!/context was destroyed|reading '(hold|frame)'/i.test(e.message)) throw e;
      });
      await page.waitForURL(`**/${id}/**`, { timeout: 60000 });
      if (key) await page.keyboard.up(key);
    };
    await hub("en");
    check(`the ${PAGE_SMALL} card can be scrolled to`, await d.reveal(PAGE_SMALL), "never in view");
    const cards = (await d.state()).targets;
    check("the two page cards do not overlap", !cards[PAGE_CHOOSER] || !overlaps(cards[PAGE_SMALL], cards[PAGE_CHOOSER]), JSON.stringify([cards[PAGE_SMALL], cards[PAGE_CHOOSER]]));
    await shot("lobby", "the lobby at the small games' card");
    for (const lang of ["en", "vi"]) {
      const key = lang === "vi" && viewport.name === "desktop" ? "Digit0" : null;
      if (lang === "vi") {
        await hub(lang);
        if (!key) check(`the ${PAGE_SMALL} card can be scrolled to, hub in ${lang}`, await d.reveal(PAGE_SMALL), "never in view");
      }
      await leave(PAGE_SMALL, key);
      await page.waitForSelector(".tile .name", { timeout: 60000 });
      const small = await page.evaluate(() => ({
        lang: new URL(location.href).searchParams.get("lang"),
        shown: document.documentElement.lang,
        home: document.querySelector("a.lobby").href,
        tiles: document.querySelectorAll(".tile").length,
      }));
      check(`${key ? "the key 0" : "the small games' card"} opens their page in the hub's language, ${lang}`, small.lang === lang && small.shown === lang, `lang=${small.lang}, shown in ${small.shown}`);
      check(`the small games' page has its tiles and links back to the hub, ${lang}`, small.tiles >= 6 && new URL(small.home).pathname === new URL(baseUrl).pathname, `${small.tiles} tiles, ${small.home}`);
    }
    await hub("en");
    check(`the ${PAGE_CHOOSER} card can be scrolled to`, await d.reveal(PAGE_CHOOSER), "never in view");
    const own = [];
    for (const mode of PAGE_MODES) if (await d.reveal(mode)) own.push(mode);
    check("the lobby has one card for the property board game, none for a mode", own.length === 0, own.join(", "));
    check(`the ${PAGE_CHOOSER} card comes back into view`, await d.reveal(PAGE_CHOOSER), "never in view");
    await leave(PAGE_CHOOSER);
    await page.evaluate(() => window.localStorage.removeItem("retro-wasm-arcade:ui.lang"));
    await page.waitForSelector("#modes .mode canvas", { timeout: 60000 });
    await page.evaluate(() => document.fonts.ready.then(() => {}));
    const chooser = await page.evaluate(() => ({
      lang: new URL(location.href).searchParams.get("lang"),
      shown: document.documentElement.lang,
      home: document.querySelector("#home").href,
      modes: [...document.querySelectorAll("#modes .mode")].map((a) => {
        const c = a.querySelector("canvas");
        const { data } = c.getContext("2d").getImageData(0, 0, c.width, c.height);
        const colours = new Set();
        for (let i = 0; i < data.length; i += 4 * 97) colours.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
        return { id: a.id, href: a.href, name: a.querySelector("b").textContent, line: a.querySelector("span").textContent, colours: colours.size };
      }),
    }));
    check("the card opens the chooser in the hub's language", chooser.lang === "en" && chooser.shown === "en", `lang=${chooser.lang}, shown in ${chooser.shown}`);
    check("the chooser links back to the hub", new URL(chooser.home).pathname === new URL(baseUrl).pathname, chooser.home);
    check("the chooser shows every mode in pages/", chooser.modes.map((m) => m.id).sort().join() === PAGE_MODES.join() && PAGE_MODES.length >= 2, `${chooser.modes.map((m) => m.id).join()} for ${PAGE_MODES.join()}`);
    const bare = chooser.modes.filter((m) => !m.name || !m.line || m.colours < 6).map((m) => `${m.id}: ${JSON.stringify(m.name)}, ${JSON.stringify(m.line)}, ${m.colours} colours`);
    check("each mode has its name, a line and a drawn picture", bare.length === 0, bare.join("; "));
    await fits(page, "mode chooser");
    await shot(PAGE_CHOOSER, "the mode chooser");
    for (const [n, { id: card, href, name }] of chooser.modes.entries()) {
      if (n === 0) await page.click(`#${card}`);
      else await page.goto(href);
      await page.waitForURL(`**/${card}/**`, { timeout: 60000 });
      await page.waitForSelector("#start:not([hidden]) .leg img[src]", { timeout: 120000 });
      const seen = await page.evaluate(() => ({
        lang: new URL(location.href).searchParams.get("lang"),
        title: document.querySelector("#s0").textContent,
        home: document.querySelector("#home").href,
      }));
      check(`${card}: the chooser opens the mode in its own language`, seen.lang === chooser.lang, `lang=${seen.lang}`);
      check(`${card}: the page shows the name the chooser gave it`, seen.title === name, `${seen.title} for ${name}`);
      check(`${card}: the page links back to the hub`, new URL(seen.home).pathname === new URL(baseUrl).pathname, seen.home);
      await fits(page, `${card}, start page`);
      await shot(card, `${card}, its start page`);
      if (card === "dac_nhiem" && viewport.name === "desktop") {
        const tab = await context.newPage();
        watch(tab);
        try {
          await tab.goto(`${baseUrl}${card}/?lang=en&go=1&auto=1&speed=4&motion=less&name=&team=sea.lai,sea.sung,rescue.day,rescue.y`);
          await tab.waitForSelector("#seats .no", { state: "attached", timeout: 300000 });
          const names = await tab.$$eval("#seats .nm", (list) => list.map((e) => e.textContent).join(", "));
          check(`${card}: the four figures no other open builds take their seats`, ["Sóng", "Cồn", "Vọ", "Sen"].every((n) => names.includes(n)), names);
        } finally {
          await tab.close().catch(() => {});
        }
      }
      if (n > 0 && viewport.name !== PAGE_FULL) continue;
      const clockwise = async (tab) => {
        const way = await tab.evaluate(() => document.body.dataset.way);
        check(`${card}: the board is laid out clockwise on the screen: its squares in the order the pieces walk them`, way === "clockwise", `${way}`);
      };
      const within = (wait, late) => wait.then((h) => h.jsonValue(), (e) => { if (e.name !== "TimeoutError") throw e; return late; });
      if (viewport.name === "phone-landscape") {
        const tab = await context.newPage();
        watch(tab);
        try {
          await tab.goto(`${baseUrl}${card}/?lang=en&go=1&auto=1&speed=4&motion=less&${PAGE_FLIGHT.game}`);
          await tab.waitForSelector("#seats .no", { state: "attached", timeout: 300000 });
          const flight = await within(tab.waitForFunction(webgl.FLEW, PAGE_FLIGHT.step, { timeout: 180000 }), "stands still after 180 s");
          check(`${card}: in the game ${PAGE_FLIGHT.game} a bot flies at step ${PAGE_FLIGHT.step} and the game goes on`, flight === "flew", `${flight}, at ${await tab.evaluate(webgl.GAME, "game")}; after a change of the rules or the bots, choose a new seed`);
          await clockwise(tab);
        } finally {
          await tab.close().catch(() => {});
        }
      }
      if (PAGE_DUEL.views.includes(viewport.name)) {
        const tab = await context.newPage();
        watch(tab);
        try {
          let open = "";
          for (const game of PAGE_DUEL.games) {
            await tab.goto(`${baseUrl}${card}/?lang=en&go=1&auto=duel&speed=4&motion=less&${game}`);
            open = await within(tab.waitForFunction(webgl.DUEL_OPEN, null, { timeout: 240000 }), "no duel in 240 s");
            if (open === "open") break;
            note(`${card}: the game ${game} gave the player no duel (${open})`);
          }
          check(`${card}: one of the games ${PAGE_DUEL.games.join(", ")} lets the player call a duel`, open === "open", `${open}; after a change of the rules or the bots, choose new seeds`);
          if (open === "open") {
            const duel = '#card button[data-v="6"]';
            await tab.click(duel);
            await tab.waitForSelector("#card.duel:not([hidden])", { timeout: 30000 });
            const panel = await tab.evaluate(webgl.PICKS);
            check(`${card}: the pick panel takes the focus and offers three moves and a way back`, panel.inside && panel.moves === "1,2,3" && panel.back, JSON.stringify(panel));
            await fits(tab, `${card}, the moves of a duel`);
            await shot(`${card}-duel-pick`, `${card}, the moves of a duel`, tab);
            await tab.evaluate(() => document.querySelector("#c").getContext("webgl2").getExtension("WEBGL_lose_context").loseContext());
            await tab.waitForSelector("#redraw", { state: "visible", timeout: 60000 });
            await tab.click("#redraw");
            await tab.waitForSelector(`#card:not(.duel):not(.watch):not([hidden]) ${duel.slice(6)}`, { timeout: 120000 });
            await tab.keyboard.press("1");
            await tab.waitForTimeout(1500);
            const kept = await tab.evaluate(webgl.DUEL_OPEN);
            check(`${card}: after the board is drawn again over an open pick panel, the key 1 on the rent card does nothing`, kept === "open", `${kept}, at ${await tab.evaluate(webgl.GAME, "game")}`);
            if (kept !== "open") throw new Error("the duel scenario cannot go on: the rent card is gone");
            await tab.click(duel);
            await tab.waitForSelector("#card.duel:not([hidden])", { timeout: 30000 });
            await tab.click('#card button[data-v="0"]');
            await tab.waitForSelector(`#card:not(.duel):not([hidden]) ${duel.slice(6)}`, { timeout: 30000 });
            const back = await tab.evaluate(() => document.activeElement && document.activeElement.dataset.v);
            check(`${card}: back from the pick panel the focus is on the duel button again`, back === "6", `${back}`);
            await tab.keyboard.press("Enter");
            await tab.waitForSelector("#card.duel:not([hidden])", { timeout: 30000 });
            await tab.keyboard.press("2");
            await tab.waitForSelector("#contest.over:not([hidden]) .pick", { timeout: 120000 });
            await shot(`${card}-duel-result`, `${card}, the result of a duel`, tab);
            const step = Number(await tab.evaluate(() => document.body.dataset.duel));
            const sent = [step & 63, (step >> 6) & 63, step >> 18];
            check(`${card}: the key 2 sends the duel as one step, choice 6 with the player's move 2 and a move of the bot`, sent.join() === "6,2,0" && [1, 2, 3].includes((step >> 12) & 63), `${step}`);
            const told = await within(tab.waitForFunction(webgl.FOUGHT, null, { timeout: 120000 }), "not in the history after 120 s");
            check(`${card}: the history tells the duel and the game goes on`, told === true, `${told}, at ${await tab.evaluate(webgl.GAME, "game")}`);
          }
        } finally {
          await tab.close().catch(() => {});
        }
      }
      const stills = PAGE_STILLS[viewport.name] || [];
      if (stills.length) {
        const tab = await context.newPage();
        watch(tab);
        try {
          await tab.goto(`${baseUrl}${card}/?lang=en&go=1&${PAGE_STILLS_GAME}`);
          await tab.waitForSelector("#card:not([hidden])", { timeout: 300000 });
          await tab.evaluate(webgl.PRESS);
          await tab.evaluate(webgl.HOLD);
          for (const still of stills) {
            const last = PAGE_STILLS_BY[still] + 1;
            const met = await within(tab.waitForFunction(webgl.REACHED, { still: webgl.STILLS[still], last, hold: still === "contest" }, { timeout: 180000 }), "not reached in 180 s");
            check(`${card}: the game ${PAGE_STILLS_GAME} comes to its ${still} by step ${last}`, met === "seen", `${met}; after a change of the rules or the bots, choose a new seed`);
            if (met !== "seen") break;
            if (still === stills[0]) await clockwise(tab);
            await tab.waitForTimeout(1200);
            const { board, below, sides } = await tab.evaluate(webgl.ROOM);
            check(`${card}, ${still}: it is at the bottom, inside the window`, below >= 0 && below <= 24, `${below} px below it`);
            if (still !== "contest") await fits(tab, `${card}, ${still} open`);
            note(`${card}, ${still}: window ${sides}, card or contest at ${board}`);
            await shot(`${card}-${still}`, `${card}, ${still}`, tab);
            await tab.evaluate((seen) => { window.letGo?.(); window.pressed.add(seen); }, still);
          }
        } finally {
          await tab.close().catch(() => {});
        }
      }
      if (viewport.name === PAGE_FULL) {
        const tab = await context.newPage();
        watch(tab);
        try {
          await tab.addInitScript(clock.CLOCK);
          await tab.setViewportSize(PAGE_FIRST.views.sideways);
          await tab.goto(`${baseUrl}${card}/?lang=en&go=1&${PAGE_STILLS_GAME}&perf=1`);
          const { found } = await tab.evaluate(clock.IDLE, { state: "roll", press: String(clock.PRESSED) });
          const beside = async (what) => {
            const bad = [];
            for (const [width, height, inset] of PAGE_PANEL) {
              await tab.setViewportSize({ width, height });
              const seen = await tab.evaluate(clock.BESIDE, inset);
              if (!seen.ok) bad.push(seen.told);
              else note(`${card}, ?perf=1, ${what}: ${seen.told}`);
            }
            check(`${card}, ?perf=1, sideways: the panel does not touch ${what}, and it and Copy are inside the window`, bad.length === 0, bad.join("; "));
          };
          await tab.evaluate(() => { window.undrawn = false; });
          await beside("the card with the dice");
          await fits(tab, `${card}, the measuring panel`);
          await shot(`${card}-perf`, `${card}, the measuring panel of ?perf=1`, tab);
          const { idle, play, choice } = await tab.evaluate(clock.PANEL, { press: String(clock.PRESSED) });
          check(`${card}, ?perf=1: no frame is drawn while the dice wait for a tap`, found && idle.drawn === 0, idle.told);
          check(`${card}, ?perf=1: in play the panel counts triangles and frames`, play.triangles > 0 && play.drawn > 0, play.told);
          note(`${card}, ?perf=1, in play: ${play.told}`);
          check(`${card}, ?perf=1: the game comes to a choice card`, choice, "none in 40 simulated seconds");
          await tab.evaluate(() => { window.undrawn = false; });
          await beside("a choice card");
          await shot(`${card}-perf-choice`, `${card}, the measuring panel beside a choice card`, tab);
        } finally {
          await tab.close().catch(() => {});
        }
        const plain = await context.newPage();
        watch(plain);
        try {
          const asked = [];
          plain.on("request", (r) => asked.push(r.url()));
          await plain.goto(`${baseUrl}${card}/?lang=en`);
          await plain.waitForSelector(".leg img[src]", { timeout: 120000 });
          check(`${card}: without ?perf=1 there is no panel and its file is not asked for`, asked.length > 0 && !asked.some((url) => url.includes("perf.js")) && (await plain.locator("#perf").count()) === 0, asked.join(", "));
        } finally {
          await plain.close().catch(() => {});
        }
      }
      if (viewport.name === PAGE_FULL && n === 0) {
        const first = PAGE_FIRST;
        const aside = async (work) => {
          const tab = await context.newPage();
          watch(tab);
          try {
            await work(tab);
          } finally {
            await tab.close().catch(() => {});
          }
        };
        await aside(async (tab) => {
          await tab.setViewportSize(first.fold);
          await tab.addInitScript(clock.STARTED);
          const cdp = await context.newCDPSession(tab);
          await cdp.send("Emulation.setCPUThrottlingRate", { rate: first.slowdown });
          await tab.goto(`${baseUrl}${card}/?lang=vi`);
          await tab.waitForFunction(() => [...document.querySelectorAll(".leg img")].length > 3 && [...document.querySelectorAll(".leg img")].every((i) => i.src), null, { timeout: 180000 });
          const { ready, slices, did } = await tab.evaluate(() => window.first);
          check(`${card}, a processor slowed ${first.slowdown} times: the start buttons are there and the page answers within ${first.ready} ms of its script starting`, ready > 0 && ready <= first.ready, `${ready.toFixed(0)} ms`);
          check(`${card}, a processor slowed ${first.slowdown} times: no piece of work on the portraits blocks for more than ${first.slice} ms`, slices.length > 0 && Math.max(...slices) <= first.slice, `${slices.length} pieces, longest ${Math.max(...slices).toFixed(0)} ms`);
          note(`${card}, a processor slowed ${first.slowdown} times: pieces of work on the portraits and the start figure, in order: ${slices.map((ms, i) => `${ms.toFixed(0)} ${did[i]}`.trim()).join(", ")} ms`);
          const boxes = await tab.evaluate(() => {
            document.querySelector("#friends").hidden = false;
            return ["#go", "#friends"].map((q) => document.querySelector(q).getBoundingClientRect()).map((r) => ({ x: r.left, y: r.top, w: Math.round(r.width), h: Math.round(r.height), foot: r.bottom }));
          });
          const [bots, friends] = boxes;
          const under = await tab.evaluate(() => Math.round(innerHeight - document.querySelector("#play").getBoundingClientRect().bottom));
          check(`${card}, ${first.fold.width}x${first.fold.height}: nothing of the page shows under the start buttons`, under <= 0, `${under} px`);
          check(`${card}, ${first.fold.width}x${first.fold.height}: the two start buttons are equal, side by side and in view`, bots.w === friends.w && bots.h === friends.h && bots.y === friends.y && friends.x > bots.x && friends.foot <= first.fold.height, JSON.stringify(boxes));
        });
        await aside(async (tab) => {
          await tab.addInitScript(clock.HELD_IDLE);
          await tab.goto(`${baseUrl}${card}/?lang=en`);
          await tab.waitForFunction(() => window.heldIdle.figure > 0 && [...document.querySelectorAll(".leg img")].every((i) => i.src), null, { timeout: 180000 });
          const seen = await tab.evaluate(clock.REPAINTED);
          check(`${card}: a portrait drawn while the next figure is still being made is painted over by the figure on show`, seen.portraits > 0 && seen.figure > 0, JSON.stringify(seen));
        });
        await aside(async (tab) => {
          await tab.goto(`${baseUrl}${card}/?lang=en`);
          await tab.waitForSelector(".leg img[src]", { timeout: 120000 });
          const left = await tab.evaluate(() => {
            const waiting = [...document.querySelectorAll(".leg img")].filter((i) => !i.src).length;
            document.querySelector("#go").click();
            return waiting;
          });
          await tab.waitForFunction(() => document.querySelector("#load").hidden && document.querySelector("#seats .seat"), null, { timeout: 180000 });
          const shown = Date.now();
          await tab.waitForFunction(() => [...document.querySelectorAll("#seats .seat img")].every((i) => i.src), null, { timeout: 60000 });
          const took = Date.now() - shown;
          check(`${card}: a game started with portraits still to draw shows every seat's face within 3.5 s of its board`, left > 0 && took <= 3500, `${left} portraits left, ${took} ms`);
        });
        for (const [state, search, what] of [["start", "", "the start page"], ["roll", `&go=1&${PAGE_STILLS_GAME}`, "the dice waiting for a tap"], ["squares", `&go=1&${PAGE_STILLS_GAME}`, "squares lit for a choice"]]) {
          await aside(async (tab) => {
            await tab.addInitScript(clock.CLOCK);
            await tab.goto(`${baseUrl}${card}/?lang=en${search}`);
            const idle = await tab.evaluate(clock.IDLE, { state, press: String(clock.PRESSED) });
            check(`${card}, ${what}: nothing is drawn again in 3 idle seconds`, idle.found && idle.drawn === 0 && idle.wiped === 0, JSON.stringify(idle));
          });
        }
        await aside(async (tab) => {
          await tab.addInitScript(clock.CLOCK);
          await tab.goto(`${baseUrl}${card}/?lang=en`);
          await tab.evaluate((key) => localStorage.removeItem(key), "retro-wasm-arcade:pho_nghe.quality");
          await tab.goto(`${baseUrl}${card}/?lang=en&go=1&${PAGE_STILLS_GAME}`);
          const { portraits, steps } = await tab.evaluate(clock.SLOWER, { key: "retro-wasm-arcade:pho_nghe.quality", press: String(clock.PRESSED) });
          check(`${card}: once the board is open, the portraits build no shader`, portraits === 0, `${portraits}`);
          check(`${card}: a slow device steps down to the lowest quality without building a shader again`, steps.length > 0 && steps.at(-1).includes("to 2") && steps.every((s) => s.endsWith(": 0")), steps.join(", "));
          await tab.evaluate((key) => localStorage.removeItem(key), "retro-wasm-arcade:pho_nghe.quality");
        });
        for (const lang of ["vi", "en"]) {
          const stills = async (tab, name, what, before = async () => {}) => {
            for (const [view, size] of Object.entries(first.views)) {
              await tab.setViewportSize(size);
              await before();
              await fits(tab, `${what}, ${lang}, ${view}`);
              await shot(`${name}-${lang}-${view}`, `${what}, ${lang}, ${view}`, tab);
            }
          };
          await aside(async (tab) => {
            await tab.goto(`${baseUrl}${PAGE_CHOOSER}/?lang=${lang}`);
            await tab.waitForSelector("#modes .mode canvas", { timeout: 60000 });
            await tab.evaluate(() => { document.querySelector("#friends").hidden = false; });
            await stills(tab, "first-chooser", "the chooser");
            await tab.click("#friends");
            await tab.waitForURL(`**/${chooser.modes[0].id}/**friends=1**`, { timeout: 60000 });
          });
          await aside(async (tab) => {
            await tab.goto(`${baseUrl}${card}/?lang=${lang}`);
            await tab.waitForSelector(".leg img[src]", { timeout: 120000 });
            await tab.evaluate(() => { document.querySelector("#friends").hidden = false; });
            await stills(tab, "first-start", "the start page");
            await tab.click("#friends");
            await tab.click('#room [data-k="code"]');
            await tab.fill("#arcade-sheet input", "ABC");
            await tab.click("#arcade-sheet-ok");
            const told = await tab.textContent("#arcade-sheet [role=alert]");
            check(`${card}, ${lang}: a code of three characters is refused in the sheet, which keeps it and says how many a code has`, /8/.test(told) && /3/.test(told) && (await tab.inputValue("#arcade-sheet input")) === "ABC", told);
            await stills(tab, "first-code", "the code sheet");
          });
          await aside(async (tab) => {
            await tab.addInitScript(clock.CLOCK);
            await tab.goto(`${baseUrl}${card}/?lang=${lang}&go=1&auto=1&speed=4&motion=less&${first.end}`);
            check(`${card}, ${lang}: the game ${first.end} comes to its end`, await tab.evaluate(clock.FINISHED), "no end in 600 simulated seconds");
            check(`${card}, ${lang}: the winner's portrait is there when the end panel opens`, await tab.evaluate(() => Boolean(document.querySelector("#ef").getAttribute("src"))), "an empty box");
            await stills(tab, "first-end", "the end panel", () => tab.evaluate(() => window.simulate(0.5, 10)));
          });
        }
        const limit = PAGE_TURNS;
        const seconds = (list) => list.map((ms) => (ms / 1000).toFixed(2)).join(", ");
        for (const [fps, room] of [[60, false], [12, false], [12, true]]) {
          const tab = await context.newPage();
          watch(tab);
          try {
            await tab.addInitScript(clock.CLOCK);
            if (room) await tab.addInitScript(clock.ROOM, { seed: limit.room, rollAfter: 1500, chooseAfter: 3000 });
            await tab.goto(`${baseUrl}${card}/?lang=en&${room ? "room=ABCDEFGH" : `go=1&n=2&seed=${limit.seed}`}`);
            const seen = await tab.evaluate(clock.TURNS, { fps, seconds: limit.seconds });
            const what = `${card}, ${room ? "a room" : "against a bot"} at ${fps} frames a second`;
            const frame = 1000 / fps;
            const cards = seen.cards.map((c) => c.ms);
            const walks = seen.walks.filter((w) => w.squares <= 12).map((w) => w.ms);
            check(`${what}: from the tap on ROLL to the choice card at most ${limit.card} ms`, cards.length >= 4 && Math.max(...cards) <= limit.card + 2 * frame, seconds(cards));
            check(`${what}: up to 12 squares are walked in at most ${limit.walk} ms`, walks.length >= 4 && Math.max(...walks) <= limit.walk + 2 * frame, seconds(walks));
            if (room) {
              check(`${what}: every card opens with at least ${limit.left} of the 20 seconds left, and the server never moves for the player`, seen.left.length >= 8 && Math.min(...seen.left) >= limit.left && seen.movedForMe === 0, `${seen.left.map((s) => s.toFixed(1)).join(", ")}; moved ${seen.movedForMe}`);
            } else {
              const middle = [...seen.rounds].sort((a, b) => a - b)[seen.rounds.length >> 1];
              check(`${what}: from a purchase to the other player's dice at most ${limit.bought} ms`, seen.bought.length >= 1 && Math.max(...seen.bought) <= limit.bought + 2 * frame, seconds(seen.bought));
              check(`${what}: of at least three rounds of two with no thinking, the middle one takes at most ${limit.round} ms and the longest ${limit.longest}`, seen.rounds.length >= 3 && middle <= limit.round && Math.max(...seen.rounds) <= limit.longest, seconds(seen.rounds));
            }
          } finally {
            await tab.close().catch(() => {});
          }
        }
        const tab = await context.newPage();
        watch(tab);
        try {
          await tab.addInitScript(clock.CLOCK);
          await tab.goto(`${baseUrl}${card}/?lang=en&go=1&n=2&seed=${limit.seed}`);
          const seen = await tab.evaluate(clock.TURNS, { fps: 60, seconds: 30, skip: true });
          const walks = seen.walks.map((w) => w.ms);
          check(`${card}: a tap during the player's own walk ends it at once`, walks.length >= 2 && Math.max(...walks) <= 500, seconds(walks));
          check(`${card}: after a skip a card takes no press for ${limit.thumb} ms, and is dimmed for that time`, seen.dimmed.every(Boolean) && seen.answers.length >= 2 && Math.min(...seen.answers) > limit.thumb - 17, seconds(seen.answers));
          check(`${card}: after a skip the next purchase plays its scene in full, at least ${limit.scene} ms`, seen.bought.length >= 1 && Math.min(...seen.bought) >= limit.scene, seconds(seen.bought));
          check(`${card}: after a skip every piece stands on the square the rules give it`, seen.pieces.length >= 4 && seen.pieces.every((p) => p.split(",").every((q) => new Set(q.split(":")).size === 1)), seen.pieces.join(" / "));
        } finally {
          await tab.close().catch(() => {});
        }
        for (const [seed, cash] of Object.entries(limit.games)) {
          for (const skip of [false, true]) {
            const tab = await context.newPage();
            watch(tab);
            try {
              await tab.addInitScript(clock.CLOCK);
              await tab.goto(`${baseUrl}${card}/?lang=en&go=1&n=2&seed=${seed}`);
              const seen = await tab.evaluate(clock.TURNS, { fps: 12, seconds: 90, skip, steps: limit.step });
              const at = seen.games.find((g) => parseInt(g, 10) === limit.step);
              check(`${card}: game ${seed}${skip ? ", with skips," : ""} has the cash after ${limit.step} steps that it had before turns were shortened`, at === cash, `${at} for ${cash}; after a change of the rules or the bots, take the new figures`);
            } finally {
              await tab.close().catch(() => {});
            }
          }
        }
      }
      if (!PAGE_PACED.includes(viewport.name)) continue;
      const tab = await context.newPage();
      watch(tab);
      const alive = () => tab.evaluate(() => window.liveContexts());
      try {
        await tab.addInitScript(webgl.CONTEXTS);
        await tab.goto(`${baseUrl}${card}/?lang=en`);
        await tab.waitForSelector("#start:not([hidden]) .leg", { timeout: 120000 });
        note(webgl.line(`${card}, start screen`, await webgl.gapsOf(tab, PAGE_SAMPLE_MS), await alive()));
        await tab.goto(`${baseUrl}${card}/?lang=en&go=1&auto=1&speed=4&seed=${opts.seed}`);
        await tab.waitForSelector("#seats .no", { state: "attached", timeout: 300000 });
        note(webgl.line(`${card}, in play`, await webgl.gapsOf(tab, PAGE_SAMPLE_MS), await alive()));
        const inPlay = await alive();
        check("one WebGL context in play", inPlay === 1, `${inPlay}`);
        await fits(tab, `${card}, in play`);
        if (viewport.name === "phone-portrait") {
          const here = await within(tab.waitForFunction(webgl.NAMED, null, { timeout: 120000 }), "not shown in 120 s");
          check("the panel under the board names the piece's square in 20 px or more", Boolean(here.name) && here.px >= 20, JSON.stringify(here));
        }
        await shot(`${card}-play`, `${card}, in play`, tab);
        await tab.waitForFunction(() => parseInt(document.body.dataset.game, 10) > 0, null, { timeout: 180000 });
        for (const how of ["the browser gives it back", "the player presses the button"]) {
          await tab.evaluate(() => {
            window.lose = document.querySelector("#c").getContext("webgl2").getExtension("WEBGL_lose_context");
            window.lose.loseContext();
          });
          await tab.waitForSelector("#redraw", { state: "visible", timeout: 60000 });
          const before = await tab.evaluate(webgl.GAME, "game");
          await fits(tab, `${card}, context lost`);
          const over = await tab.evaluate(() => {
            const r = document.querySelector("#lhome").getBoundingClientRect();
            return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.id;
          });
          check("with the WebGL context lost, nothing covers the way back to the hub", over === "lhome", `${over}`);
          const byHand = how.includes("button");
          if (!byHand) await shot(`${card}-lost`, `${card}, its WebGL context lost`, tab);
          if (byHand) await tab.click("#redraw");
          else await tab.evaluate(() => window.lose.restoreContext());
          await tab.waitForFunction(() => document.body.dataset.redrawn && document.querySelector("#load").hidden, null, { timeout: 300000 });
          const [again, contexts] = [await tab.evaluate(webgl.GAME, "redrawn"), await alive()];
          check(`${how}: the same game goes on, by the rules' own count of steps and cash`, again === before && /^[1-9]/.test(before) && contexts === 1, `${before} then ${again}, ${contexts} contexts`);
          const on = await within(tab.waitForFunction(webgl.WENT_ON, null, { timeout: 120000 }), false);
          check(`${how}: the game takes its next step after the redraw`, on, `still at ${again} after 120 s`);
          if (!byHand) await shot(`${card}-restored`, `${card}, the same game after its context came back`, tab);
          await tab.waitForTimeout(1000);
        }
        await tab.click("#gear");
        await fits(tab, `${card}, settings`);
        await tab.click("#mn");
        await tab.waitForTimeout(600);
        await tab.click("#mn");
        await tab.waitForSelector("#start:not([hidden])", { timeout: 60000 });
        await tab.waitForTimeout(1000);
        const after = await alive();
        note(webgl.line(`${card}, back on the start screen`, await webgl.gapsOf(tab, 3000), after));
        check("one WebGL context back on the start screen", after === 1, `${after}`);
        await tab.goto(`${baseUrl}${card}/?lang=fr`);
        check("an unknown language falls back to Vietnamese or the saved one", await tab.evaluate(() => ["vi", "en"].includes(document.documentElement.lang) && !document.querySelector("#start").hidden), "the page did not start");
      } finally {
        await tab.close().catch(() => {});
      }
    }
  });
  await record("settings", async ({ check, shot, note }) => {
    await d.open(baseUrl, query({}));
    await d.frames(4);
    await d.press("settings", 2);
    const open = await d.until((a) => a.sheet, 20);
    await d.frames(10);
    check("the gear opens the settings sheet", open, "no sheet");
    // On a short window the rows scroll inside the sheet: every one must
    // come wholly into view, big enough and inside the window.
    const rows = ["sound", "music", "vibrate", "motion", "auto_finish", "lang_en", "lang_vi", "felt_green", "felt_red", "drag_arrange", "drag_select", "cards_four", "cards_flip", "settings_close"];
    const unreachable = [];
    const problems = new Set();
    for (const name of rows) {
      if (!(await d.reveal(name, 6))) unreachable.push(name);
      for (const p of targetProblems((await d.state()).targets, viewport)) problems.add(p);
    }
    check("sound, music, motion, auto-finish, language and close can all be reached", unreachable.length === 0, `never wholly in view: ${unreachable.join(", ")}`);
    check(`buttons at least ${MIN_TARGET} px and inside the window`, problems.size === 0, [...problems].join("; "));
    const st = await d.state();
    if (st.scrollMax > 0) {
      note(`the sheet scrolls ${st.scrollMax.toFixed(0)} px`);
      await d.scrollBy(-st.scrollMax - 100);
    }
    await shot("", "settings sheet");
    await d.reveal("motion", 6);
    await d.press("motion", 2);
    const reduced = await stored("ui.motion");
    await d.press("motion", 2);
    const full = await stored("ui.motion");
    check("reduce motion switches on and off", reduced === "2" && full === "1", `stored ${reduced} then ${full}`);
    await d.reveal("auto_finish", 6);
    await d.press("auto_finish", 2);
    const autoOff = await stored("tl.auto");
    await d.press("auto_finish", 2);
    const autoOn = await stored("tl.auto");
    check("auto-finish (Tiến lên) switches off and on", autoOff === "2" && autoOn === "1", `stored ${autoOff} then ${autoOn}`);
    const canBuzz = await page.evaluate(() => typeof navigator.vibrate === "function");
    await d.reveal("vibrate", 6);
    await d.press("vibrate", 2);
    const buzzOff = await stored("ui.vibrate");
    await d.press("vibrate", 2);
    const buzzOn = await stored("ui.vibrate");
    check(canBuzz ? "Rung (vibration) switches off and on" : "Rung stays off where the browser cannot vibrate", canBuzz ? buzzOff === "2" && buzzOn === "1" : buzzOff === null && buzzOn === null, `stored ${buzzOff} then ${buzzOn}`);
    await d.reveal("felt_red", 8);
    await d.press("felt_red", 2);
    check("red felt is persisted", (await stored("cards.red_felt")) === "1");
    await d.press("felt_green", 2);
    await d.reveal("drag_select", 8);
    await d.press("drag_select", 2);
    const dragSelect = await stored("cards.drag");
    await d.press("drag_arrange", 2);
    const dragArrange = await stored("cards.drag");
    check("Drag: Select is persisted, and Move again", dragSelect === "1" && dragArrange === "0", `stored ${dragSelect} then ${dragArrange}`);
    await d.reveal("cards_four", 8);
    await d.press("cards_four", 2);
    check("four-colour deck is persisted", (await stored("cards.four")) === "1");
    await shot("cards", "classic card settings, four colours");
    await d.press("cards_four", 2);
    await d.reveal("lang_vi", 6);
    await d.press("lang_vi", 2);
    check("Tiếng Việt is chosen and stored", (await stored("ui.lang")) === "2", `stored ${await stored("ui.lang")}`);
    await d.frames(4);
    await shot("vi", "settings in Vietnamese");
    if (viewport.only) {
      // This viewport runs no lobby-vi record: switch back here.
      await d.reveal("lang_en", 6);
      await d.press("lang_en", 2);
    }
    await d.reveal("settings_close", 6);
    await d.press("settings_close", 2);
    const shut = await d.until((a) => !a.sheet, 20);
    check("the close button shuts the sheet", shut, "still open");
  });
  await record("lobby-vi", async ({ check, shot }) => {
    // Vietnamese was stored by the settings record; it survives a reload.
    await d.open(baseUrl, query({}));
    await d.frames(8);
    await shot("", "lobby in Vietnamese, after a reload");
    check(`the ${PAGE_SMALL} card can be scrolled to`, await d.reveal(PAGE_SMALL), "never in view");
    await shot("cards", "the small games' card in Vietnamese");
    await sectionShot("profile", check, shot, "profile in Vietnamese", "profile");
    await d.press("nickname", 2);
    await page.getByRole("dialog", { name: "Biệt danh" }).waitFor({ timeout: 60000 });
    await shot("nickname", "the nickname sheet in Vietnamese");
    const sheet = await page.evaluate(() => {
      const s = document.getElementById("arcade-sheet");
      const small = [...s.querySelectorAll("button")].filter((b) => b.offsetWidth < 48 || b.offsetHeight < 48);
      return { modal: s.matches(":modal"), focus: s.contains(document.activeElement), small: small.length, field: s.querySelector("input").value };
    });
    check("the nickname sheet is a modal dialog with the name, the focus inside and buttons of 48 px or more", sheet.modal && sheet.focus && sheet.small === 0 && sheet.field === NICKNAME, JSON.stringify(sheet));
    await (viewport.touch ? d.sheet(false) : page.keyboard.press("Escape"));
    await page.locator("#arcade-sheet").waitFor({ state: "detached", timeout: 60000 });
    await d.frames(4);
    const after = { name: await stored("profile.nickname"), focus: await page.evaluate(() => document.activeElement && document.activeElement.id) };
    check(`${viewport.touch ? "Huỷ" : "Escape"} closes it, keeps the name and gives the focus back to the canvas`, after.name === NICKNAME && after.focus === "glcanvas", JSON.stringify(after));
    // In a game: the HUD and pause sheet, then the results card, in Vietnamese.
    await d.open(baseUrl, query({ game: games[0].id }));
    await d.wake();
    await d.frames(6);
    await shot("game", "in a game in Vietnamese: banner, status panel, HUD");
    await (viewport.touch ? d.press("pause", 2) : d.keys(["KeyP"], 2));
    await d.frames(8);
    await shot("paused", "pause sheet in Vietnamese");
    await (viewport.touch ? d.press("pause", 2) : d.keys(["KeyP"], 2));
    await d.speed(32);
    const ended = await d.until((a) => a.status !== "running", 200);
    await d.speed(8);
    await d.frames(10);
    await d.speed(1);
    await d.frames(3);
    check("the first game ends when left alone", ended, "still running");
    check("the results card says why, in Vietnamese", Boolean((await d.state()).targets.reason), "no reason line");
    await shot("results", "results card in Vietnamese");
    for (const id of ["tien_len", "poker"].filter((id) => games.some((g) => g.id === id))) {
      await d.open(baseUrl, query({ game: id }));
      if (id !== "poker") await d.wake();
      const p = JSON.parse((await d.state()).probe);
      const b = id === "tien_len" ? p.rooms[0] : p.buttons.Easy;
      await d.point(b[0], b[1], 1);
      await d.speed(16);
      await d.frames(5);
      await d.speed(1);
      await d.frames(12);
      check(`${id}: a hand is dealt in Vietnamese`, JSON.parse((await d.state()).probe).phase !== "rooms");
      await shot(id, `${id} table in Vietnamese`);
      await d.press("pause", 2);
      check(`${id}: the ⋯ sheet opens in Vietnamese`, await d.until((a) => a.paused, 20));
      await d.frames(8);
      await shot(`${id}-sheet`, `${id}, the ⋯ sheet in Vietnamese`);
    }
    await d.open(baseUrl, query({}));
    await d.frames(4);
    await d.press("settings", 2);
    await d.until((a) => a.sheet, 20);
    await d.frames(8);
    await d.reveal("lang_en", 6);
    await d.press("lang_en", 2);
    check("English is chosen again", (await stored("ui.lang")) === "1", `stored ${await stored("ui.lang")}`);
    await d.press("settings_close", 2);
    await d.until((a) => !a.sheet, 20);
  });

  // --- Back: the browser's button (Android's back gesture) -----------------
  // In a run it pauses first, then leaves for the lobby; with the settings
  // sheet open it closes the sheet. It never leaves the site.
  await record("back", async ({ check, shot }) => {
    const game = startable(games)[index % startable(games).length];
    await d.open(baseUrl, query({}));
    await d.frames(4);
    const home = page.url();
    await d.reveal(cardOf(game.id));
    await d.press(cardOf(game.id), 2);
    const entered = await d.until(`(a) => a.screen === "game" && !a.moving`, 60);
    check(`a tap on the card starts ${game.id}`, entered, "not in the game");
    await d.wake();
    await d.frames(4);
    // Same-document history: goBack resolves without a navigation.
    const goBack = () => page.goBack({ timeout: 4000 }).catch(() => null);
    await goBack();
    const paused = await d.until((a) => a.paused, 20);
    let st = await d.state();
    check("Back pauses the run", paused && st.screen === "game", `screen ${st.screen}, paused ${st.paused}`);
    await d.frames(6);
    await shot("paused", "after Back in a run: paused");
    await goBack();
    const left = await d.until((a) => a.screen === "menu" && !a.moving, 60);
    check("a second Back goes to the lobby", left, "still in the game");
    check("Back never leaves the site", page.url() === home && (await page.evaluate(() => Boolean(window.arcade))), `at ${page.url()}`);
    await d.press("settings", 2);
    await d.until((a) => a.sheet, 20);
    await d.frames(8);
    await goBack();
    const shut = await d.until((a) => !a.sheet, 30);
    check("Back closes the settings sheet", shut, "the sheet is still open");
    await d.frames(10);
    st = await d.state();
    check("and stays on the lobby", st.screen === "menu" && page.url() === home, `screen ${st.screen}, at ${page.url()}`);
    // Leaving a run by tap takes our history entry away again: the next
    // Back is the browser's own (here, the previous page load).
    await d.reveal(cardOf(game.id));
    await d.press(cardOf(game.id), 2);
    await d.until(`(a) => a.screen === "game" && !a.moving`, 60);
    await d.wake();
    await d.press("menu", 2);
    await d.until((a) => a.screen === "menu" && !a.moving, 60);
    await d.frames(6);
    const length = await page.evaluate(() => window.history.state && window.history.state["neon-arcade-guard"]);
    check("leaving by tap leaves no extra history entry", !length, "the guard entry is still current");
    // Chrome marks history entries a page adds before any user activation as
    // skippable and, with session history full, prunes the oldest skippable
    // one: https://chromium.googlesource.com/chromium/src/+/main/docs/history_manipulation_intervention.md
    // Playwright cannot clear a tab's activation, so navigator.userActivation
    // is stood in for: false until the tab's first input.
    const tab = await context.newPage();
    try {
      watch(tab);
      await tab.addInitScript(() => {
        let active = false;
        for (const type of ["mousedown", "keydown", "pointerup", "touchend"]) window.addEventListener(type, () => (active = true), true);
        Object.defineProperty(navigator, "userActivation", { get: () => ({ hasBeenActive: active, isActive: active }) });
      });
      const t = new Driver(tab, await context.newCDPSession(tab), viewport);
      await t.open(baseUrl, query({ game: game.id }));
      const linked = tab.url();
      await t.frames(6);
      const early = await tab.evaluate(() => window.history.state);
      check("a run opened by link adds no history entry before the first input", !early, JSON.stringify(early));
      await t.point(0.5, 0.5, 1);
      await t.frames(2);
      await tab.goBack({ timeout: 4000 }).catch(() => null);
      const paused = await t.until((a) => a.paused, 20).catch(() => false);
      check("after its first input, Back pauses it", paused && tab.url() === linked, `not paused, at ${tab.url()}`);
      await tab.goBack({ timeout: 4000 }).catch(() => null);
      const lobby = await t.until((a) => a.screen === "menu" && !a.moving, 60).catch(() => false);
      check("and a second Back reaches the lobby, still in the arcade", lobby && tab.url() === linked, `at ${tab.url()}`);
    } finally {
      await tab.close();
    }
  });

  if (viewport.name === "desktop") {
    await record("loading", async ({ check, shot }) => {
      const at = (extra) => {
        const url = new URL(baseUrl);
        for (const [k, v] of Object.entries(query(extra))) url.searchParams.set(k, String(v));
        return url.toString();
      };
      const up = (tab) => tab.waitForFunction((n) => window.arcade && window.arcade.frame >= n, OPEN_FRAMES, { timeout: 60000 }).then(() => true, () => false);
      const STRINGS = "**/i18n/cards.vi.json";
      const box = (tab) => tab.locator("#arcade-load-error");
      for (const fails of [Infinity, 1]) {
        const tab = await context.newPage();
        watch(tab, "i18n/cards.vi.json");
        try {
          let asked = 0;
          await tab.route(STRINGS, (r) => (++asked <= fails ? r.abort() : r.continue()));
          await tab.goto(at({}), { waitUntil: "load" });
          if (fails === 1) {
            check("strings that fail once are fetched again and the arcade comes up", (await up(tab)) && asked === 2 && !(await box(tab).isVisible()), `asked ${asked}`);
            continue;
          }
          const shown = await box(tab).waitFor({ state: "visible", timeout: 60000 }).then(() => true, () => false);
          const words = shown ? await box(tab).innerText() : "";
          const frame = await tab.evaluate(() => (window.arcade ? window.arcade.frame : 0));
          check("strings that fail twice show the loading error with a retry, and no frame", shown && asked === 2 && /did not load[\s\S]*Try again/.test(words) && !frame, `${JSON.stringify(words)}, asked ${asked}, frame ${frame}`);
          await shot("strings-failed", "the card strings did not load", tab);
          await tab.unroute(STRINGS);
          await Promise.all([tab.waitForNavigation({ waitUntil: "load" }), box(tab).locator("button").click()]);
          check("Try again brings the arcade up once the strings load", await up(tab));
        } finally {
          await tab.close();
        }
      }
      {
        const tab = await context.newPage();
        watch(tab);
        let release;
        const held = new Promise((r) => (release = r));
        try {
          await tab.route("**/retro-wasm-arcade.wasm", async (r) => {
            await held;
            await r.continue();
          });
          await tab.goto(at({}), { waitUntil: "domcontentloaded" });
          const sign = tab.locator("#arcade-loading");
          const waiting = await sign.isVisible();
          await shot("wasm-loading", "the first load with the wasm still on its way: the loading sign", tab);
          release();
          const ready = await up(tab);
          check("while the wasm is on its way a loading sign shows, and it goes at the first frame", waiting && ready && !(await sign.isVisible()), `shown ${waiting}, ready ${ready}`);
        } finally {
          release();
          await tab.close();
        }
      }
      {
        const tab = await context.newPage();
        const logged = [];
        tab.on("pageerror", (e) => issue("page error", String(e)));
        tab.on("console", (m) => m.type() === "error" && logged.push(m.text()));
        let release;
        const held = new Promise((r) => (release = r));
        try {
          await tab.route("**/retro-wasm-arcade.wasm", async (r) => {
            await held;
            await r.abort();
          });
          await tab.goto(at({}), { waitUntil: "domcontentloaded" });
          const sign = tab.locator("#arcade-loading");
          const waiting = await sign.isVisible();
          release();
          const shown = await box(tab).waitFor({ state: "visible", timeout: 60000 }).then(() => true, () => false);
          const words = shown ? await box(tab).innerText() : "";
          check("a wasm download that fails shows the load error in both languages with Try again, not the loading sign", waiting && shown && !(await sign.isVisible()) && /did not load[\s\S]*Không tải được[\s\S]*Try again · Thử lại/.test(words), `${JSON.stringify(words)}, sign first ${waiting}`);
          check("the failed download's only errors are its own (the console)", logged.length > 0 && logged.every((t) => /ERR_FAILED|Failed to fetch|TypeError/.test(t)), logged.join(" | "));
          await shot("wasm-failed", "the wasm download failed: the load error in both languages, not the loading sign", tab);
        } finally {
          release();
          await tab.close();
        }
      }
      const tab = await context.newPage();
      watch(tab, "fonts/BeVietnamPro-SemiBold.ttf");
      try {
        await tab.route("**/fonts/BeVietnamPro-SemiBold.ttf", (r) => r.abort());
        await tab.goto(at({}), { waitUntil: "load" });
        check("without the font the arcade still comes up, in the built-in face", (await up(tab)) && !(await box(tab).isVisible()));
        await shot("font-failed", "the font did not load: the built-in face", tab);
      } finally {
        await tab.close();
      }
      for (const [what, locale, timezoneId, extra, lang] of [
        ["an English browser in UTC", "en-US", "UTC", {}, "en"],
        ["a Vietnamese browser language", "vi-VN", "UTC", {}, "vi"],
        ["Vietnam's time zone", "en-US", "Asia/Ho_Chi_Minh", {}, "vi"],
        ["a room link", "en-US", "UTC", { room: "ABCDEFGH" }, "vi"],
      ]) {
        const ctx = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, locale, timezoneId });
        try {
          const tab = await ctx.newPage();
          watch(tab);
          await tab.goto(at(extra), { waitUntil: "load" });
          const ready = await up(tab);
          const got = await tab.evaluate(() => document.documentElement.lang);
          check(`${what} starts the arcade with html lang ${lang}`, ready && got === lang, `lang ${got}, ready ${ready}`);
        } finally {
          await ctx.close();
        }
      }
    });
  }

  // A viewport that skips the menu record still needs the game list.
  if (games.length === 0) {
    await d.open(baseUrl, query({}));
    await d.frames(2);
    games = (await d.state()).games;
  }
  const wanted = opts.games ? games.filter((g) => opts.games.includes(g.id)) : games;
  for (const id of opts.games || []) {
    if (games.length > 0 && !games.some((g) => g.id === id)) {
      await record(id, async ({ check }) => check("game exists", false, `no game with id ${id}; the wasm lists ${games.map((g) => g.id).join(", ")}`));
    }
  }

  const cardGames = ["tien_len", "poker"].filter((id) => wanted.some((g) => g.id === id));
  if (cardGames.length) {
    await record("pickers", async ({ check, shot }) => {
      for (const id of cardGames) {
        await d.open(baseUrl, query({ game: id }));
        await d.wake();
        await d.frames(4);
        const st = await d.state();
        check(`${id}: the wake tap picks nothing`, JSON.parse(st.probe).phase === "rooms", JSON.parse(st.probe).phase);
        const own = Object.fromEntries(Object.entries(st.targets).filter(([n]) => !["field", "menu", "pause", "status", "score"].includes(n)));
        const names = Object.keys(own);
        check(`${id}: the entry reports its buttons`, names.length >= (id === "tien_len" ? 3 : 1), names.join(", "));
        const problems = targetProblems(own, viewport);
        check(`${id}: buttons at least ${MIN_TARGET} px and inside the window`, problems.length === 0, problems.join("; "));
        const clashes = [];
        for (let i = 0; i < names.length; i++) {
          for (let j = i + 1; j < names.length; j++) {
            if (overlaps(own[names[i]], own[names[j]])) clashes.push(`${names[i]}+${names[j]}`);
          }
        }
        check(`${id}: no two buttons overlap`, clashes.length === 0, clashes.join(", "));
        await shot(id, `${id} entry`);
      }
    });
  }

  // Card looks: the same deterministic hands in each style, all four sizes.
  // This goes through the actual game draw calls (also used online).
  for (const id of ["tien_len", "poker"].filter(id => wanted.some(g => g.id === id))) {
    for (const [style, optsCard] of [["classic", {four:0,felt:0,flip:0}], ["four", {four:1,felt:1}]]) {
      await record(`${id}-${style}`, async ({check, shot}) => {
        await d.open(baseUrl, query({game:id, ...optsCard}));
        // Poker's first tap is its practice row itself: it must start the
        // audio as well as the hand.
        if (id !== "poker") await d.wake();
        let p = JSON.parse((await d.state()).probe);
        const b = id === "tien_len" ? p.rooms[0] : p.buttons.Easy;
        await d.point(b[0], b[1], 1);
        if (style === "classic") {
          // Cards in the air: the deal, face down along an arc.
          await d.frames(id === "poker" ? 8 : 16);
          await shot("deal", `${id}, mid-deal`);
        }
        await d.speed(16);
        await d.frames(5);
        await d.speed(1);
        await d.frames(12);
        if (id === "poker" && style === "classic") {
          // Squeeze the hole cards halfway open, photograph, let go.
          const v = JSON.parse((await d.state()).probe);
          const f = (await d.state()).targets.field;
          const a = { x: f.x + f.w * v.hole[0], y: f.y + f.h * v.hole[1] };
          const to = { x: a.x, y: a.y - f.h * (viewport.width < viewport.height ? 0.06 : 0.09) };
          if (viewport.touch) {
            await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...a, id: 0 }] });
            await d.frames(2);
            await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...to, id: 0 }] });
          } else {
            await page.mouse.move(a.x, a.y);
            await page.mouse.down();
            await d.frames(2);
            await page.mouse.move(to.x, to.y, { steps: 3 });
          }
          await d.frames(3);
          const half = JSON.parse((await d.state()).probe).peek;
          check("dragging up squeezes the hole cards part way", half > 0.05 && half < 1, `peek ${half}`);
          await shot("peek", "poker, hole cards half squeezed");
          if (viewport.touch) await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
          else await page.mouse.up();
          await d.frames(2);
          check("letting go leaves them open", JSON.parse((await d.state()).probe).peek === 1);
        }
        check("hand started", JSON.parse((await d.state()).probe).phase !== "rooms");
        rec.frameMs = await d.frameTime(8);
        await shot("", `${id}, ${style} deck`);
        if (id === "poker") {
          // Call down to the showdown and photograph it before the results card.
          for (let i = 0; i < 400; i++) {
            const v = JSON.parse((await d.state()).probe);
            if (v.over) break;
            if (v.ready && v.buttons.Call && v.buttons.Call[2]) await d.point(v.buttons.Call[0], v.buttons.Call[1], 1);
            else { await d.speed(8); await d.frames(1); await d.speed(1); }
          }
          check("the hand reaches its end", JSON.parse((await d.state()).probe).over);
          await d.frames(10);
          await shot("showdown", `${id}, ${style} deck, end of the hand`);
        }
      });
    }
  }

  // Poker all in: the player shoves every turn (seed 0 gets a call), and
  // the runout is photographed after the turn, before the river.
  if (wanted.some((g) => g.id === "poker")) {
    await record("poker-allin", async ({ check, shot }) => {
      await d.open(baseUrl, { ...query({ game: "poker" }), seed: 0 });
      await d.frames(4);
      const probe = async () => JSON.parse((await d.state()).probe);
      let v = await probe();
      // A tap whose press and release fall in one frame must still count
      // (Playwright's tap and click are instant).
      const f = (await d.state()).targets.field;
      const at = { x: f.x + f.w * v.buttons.Easy[0], y: f.y + f.h * v.buttons.Easy[1] };
      if (viewport.touch) await page.touchscreen.tap(at.x, at.y);
      else await page.mouse.click(at.x, at.y);
      await d.frames(3);
      check("an instant tap on practice deals", (await probe()).phase === "play", (await probe()).phase);
      for (let i = 0; i < 300; i++) {
        v = await probe();
        if (v.runout) break;
        if (v.ready && v.buttons.Max && v.buttons.Max[2]) {
          await d.point(v.buttons.Max[0], v.buttons.Max[1], 1);
          const w = await probe();
          await d.point(w.buttons.Raise[0], w.buttons.Raise[1], 1);
        } else await d.frames(2);
      }
      check("going all in and being called starts a runout", v.runout, JSON.stringify(v).slice(0, 200));
      const turned = await d.until((a) => { try { const p = JSON.parse(a.probe); return p.shown >= 4; } catch (e) { return false; } }, 200);
      v = await probe();
      check("the turn is out and the river still to come", turned && v.shown === 4 && v.runout, `shown ${v.shown}`);
      check("no result before the river", (await d.state()).status === "running");
      await shot("", "poker all in, after the turn, before the river");
      // Then the hand is settled: NEXT HAND (the run goes on), or the run's
      // end if the player went bust.
      const end = await d.until((a) => {
        if (a.status !== "running") return true;
        try { const p = JSON.parse(a.probe); return !p.runout && p.shown === 5 && p.buttons.Again && p.buttons.Again[2]; } catch (e) { return false; }
      }, 400);
      check("the result comes after the runout", end);
      await shot("settled", "poker all in, settled: the winner and the pot");
    });
  }

  // --- Each game ----------------------------------------------------------
  const bests = {};
  const saved = (id) => page.evaluate((key) => Number(window.localStorage.getItem(key) || 0), STORAGE_PREFIX + id);
  // Runs one phase of a play script: calls `phase.step` until `done(state)`
  // or until the phase has used its frames. Returns the last state and the
  // frames used.
  const runPhase = async (phase, done) => {
    const from = (await d.state()).frame;
    let st;
    for (let i = 0; ; i++) {
      st = await d.state();
      if (done(st) || st.frame - from >= phase.frames) {
        break;
      }
      await phase.step(d, i, st);
    }
    await d.speed(1);
    return { st, used: st.frame - from };
  };

  for (const game of wanted) {
    const play = loadPlay(game.id);
    const gameIndex = games.indexOf(game);
    const opened = (extra) => query({ game: game.id, ...(play.lockstep ? { hold: OPEN_FRAMES } : {}), ...extra });
    const current = await record(game.id, async ({ check, shot, note }) => {
      await d.open(baseUrl, opened());
      let st = await d.state();
      check("opens from ?game=", st.screen === "game" && st.game === game.id, `screen ${st.screen}, game ${st.game}`);
      check("starts running", st.status === "running", `status ${st.status}`);
      if (play.lockstep) {
        const drawn = await d.idleFrames(HELD_TICKS);
        check("in lockstep, draws only the frames it is granted", st.hold === 0 && drawn === 0, `hold ${st.hold}; ${drawn} frames drawn over ${HELD_TICKS} browser frames`);
      }
      await awake();
      await d.frames(6);
      if (upright && (await d.state()).targets.turn) {
        await turnCard(check, shot, game.id);
        rec.info = "the turn card on an upright phone; played at phone-landscape";
        return;
      }
      if (game.id === "bomb_factory") {
        const done = () => window.arcadePics && window.arcadePics.asked > 0 && window.arcadePics.ready + window.arcadePics.failed === window.arcadePics.asked;
        await d.page.waitForFunction(done, null, { timeout: 30000 }).catch(() => {});
        const pics = await d.page.evaluate(() => window.arcadePics);
        check("its pictures all load, none failed (window.arcadePics)", pics && pics.asked > 0 && pics.ready === pics.asked && pics.failed === 0, JSON.stringify(pics));
        await d.frames(2);
        await d.press("animal", 2);
        const picking = await d.until((a) => a.targets && a.targets.animal_3, 20);
        const cards = (await d.state()).targets;
        const wrong = targetProblems(cards, viewport);
        check("the animal button opens four cards, each a fingertip or more and inside the window", Boolean(picking) && wrong.length === 0 && [0, 1, 2, 3].every((n) => cards[`animal_${n}`]), wrong.join(", ") || Object.keys(cards).join(", "));
        await shot("animals", "the animal picker");
        await d.press("animal_0", 2);
        check("a card's tap closes the picker, back on the chooser", Boolean(await d.until((a) => a.targets && a.targets.start && !a.targets.animal_0, 20)));
      }
      const field = (await d.state()).targets.field;
      const image = await shot("", "start");
      const m = field ? measure(image, scaled(field, 0.04)) : { colors: 0, edges: 0 };
      check("field is not blank", field && !isBlank(m), `${m.colors} colours, ${(m.edges * 100).toFixed(2)}% edges`);
      // Phones show the status (lives, time, goal) large, beside or under
      // the field; the other sizes do when there is room. A card table
      // (chrome "table") has no panel: its status line is in the field.
      const shown = await d.state();
      const touchPad = viewport.touch && play.pad;
      if (touchPad) {
        check("the touch pad is shown", Boolean(shown.targets.stick && shown.targets.action), Object.keys(shown.targets).join(", "));
      }
      const panel = shown.targets.status;
      const table = shown.chrome === "table";
      if (table) {
        check("the table's status line is shown", Boolean(panel), "no status target from the game's targets()");
        const { menu, pause, restart } = shown.targets;
        check("a card table has its app bar: back and ⋯, no restart", menu && pause && !restart, Object.keys(shown.targets).join(", "));
        if (menu && field && viewport.name.startsWith("phone")) {
          check("the table starts right under the app bar", field.y - (menu.y + menu.h) <= 12, JSON.stringify({ menu, field }));
        }
      } else if (viewport.name.startsWith("phone")) {
        check("the status panel is shown", Boolean(panel), "no status target: the status is only in the HUD line");
      } else if (!panel) {
        note("no room for the status panel at this size: the status is in the HUD line");
      }
      if (!table) {
        const { menu, pause, restart } = shown.targets;
        check("the HUD has back and pause, and no play again", menu && pause && !restart, Object.keys(shown.targets).join(", "));
      }
      if (panel && field && table) {
        check("the table's status line is inside the field", inside(panel, field), JSON.stringify({ panel, field }));
      } else if (panel && field && shown.targets.stick && viewport.width > viewport.height && viewport.height < 480) {
        check("on a phone on its side with the pad, the status panel is small in the top left", panel.x + panel.w <= viewport.width / 2 && panel.y + panel.h <= 100, JSON.stringify({ panel, field }));
      } else if (panel && field) {
        check("the status panel is clear of the field", !overlaps(panel, field), JSON.stringify({ panel, field }));
      }
      rec.frameMs = await d.frameTime(8);

      // Play until the score leaves 0: the game's script from plays/, or
      // generic input.
      const before = st.frame;
      const scoring = play.score || { frames: DEFAULT_FRAMES, step: mash };
      const toScore = async () => {
        let played = await runPhase(scoring, (a) => a.score > 0 || a.status !== "running");
        const firstTry = played.st;
        // A free-running play can end before it scores, since input lands on
        // slightly different frames each run. Start over, at most
        // SCORE_ATTEMPTS times in all, and say so; a lockstep play would only
        // replay the same game.
        for (let attempt = 2; play.score && !play.lockstep && played.st.score === 0 && played.st.status !== "running" && attempt <= SCORE_ATTEMPTS; attempt++) {
          note(`attempt ${attempt - 1} to score ended "${played.st.status}" after ${played.used} frames; started the game again`);
          await d.open(baseUrl, opened());
          await d.wake();
          played = await runPhase(scoring, (a) => a.score > 0 || a.status !== "running");
        }
        return { ...played, firstTry };
      };
      const played = await toScore();
      const firstTry = played.firstTry;
      st = played.st;
      check("takes input and keeps running", firstTry.frame > before && st.screen === "game", `screen ${st.screen}`);
      if (play.score) {
        check("scores", st.score > 0, `score still 0 after ${played.used} frames of plays/${game.id}.js`);
      } else {
        note(`no scoring script in plays/${game.id}.js: generic input only, scoring is not asserted`);
      }
      await shot("played", `after input, score ${st.score}`);
      // The input above was the first gesture on this page: audio is
      // unlocked and the score (or the game's own action) made a sound.
      const heard = await audio();
      check("audio unlocked by the first input and playing effects", heard && heard.state === "running" && heard.played > 0, JSON.stringify(heard));
      // The music loop is built a bar a frame after the unlock, then plays.
      check("the music loop is built after the unlock and plays", heard && heard.playing, JSON.stringify(heard));
      const hushed = ["tien_len", "poker", "solitaire", XI_DACH].includes(game.id);
      check(hushed ? "the music is faded down at the card table" : "the music is not faded down", heard && heard.hushed === hushed, JSON.stringify(heard));
      const timing = [`${played.used} frames to ${st.score > 0 ? "score" : "stop"}`];

      // Pause and resume.
      if (st.status === "running") {
        await (viewport.touch ? d.press("pause", 2) : d.keys(["KeyP"], 2));
        check("pauses", (await d.state()).paused, "P or the pause button did not pause");
        await d.frames(8);
        const sheet = await d.state();
        const missing = ["resume", ...(table ? [] : ["restart"]), "lobby", "sound", "music"].filter((n) => !sheet.targets[n]);
        check(`the pause sheet has resume, ${table ? "" : "play again, "}lobby, sound and music`, missing.length === 0, `missing ${missing.join(", ")}`);
        const problems = targetProblems(sheet.targets, viewport);
        check(`buttons at least ${MIN_TARGET} px and inside the window`, problems.length === 0, problems.join("; "));
        if (gameIndex === index % games.length) {
          await shot("paused", "pause sheet");
        }
        await (viewport.touch ? d.press("pause", 2) : d.keys(["KeyP"], 2));
        check("resumes", !(await d.state()).paused, "still paused");
        if (!table && !viewport.touch && gameIndex === index % games.length && sheet.targets.restart) {
          const r = sheet.targets.restart;
          await page.mouse.move(r.x + r.w / 2, r.y + r.h / 2);
          await page.mouse.down();
          await d.frames(2);
          await d.keys(["KeyP"], 2);
          await d.frames(20);
          const held = await d.state();
          await page.mouse.up();
          await d.frames(4);
          const after = await d.state();
          check("a press from play let go on the sheet's play again does not restart", held.paused && after.paused && after.score === held.score, `paused ${held.paused} then ${after.paused}, score ${held.score} then ${after.score}`);
          const m = shown.targets.menu;
          await page.mouse.move(m.x + m.w / 2, m.y + m.h / 2);
          await page.mouse.down();
          await d.frames(2);
          await d.keys(["KeyP"], 2);
          await d.frames(4);
          await page.mouse.up();
          await d.frames(4);
          const stayed = await d.state();
          check("a press from the sheet let go on back after P resumes does not leave", stayed.screen === "game" && !stayed.moving && !stayed.paused, `screen ${stayed.screen}, moving ${stayed.moving}, paused ${stayed.paused}`);
        }
      }

      // Back to the menu: Esc and the MENU button take turns on the desktop.
      await d.until((a) => Boolean(a.targets.menu) || a.status !== "running", 4);
      st = await d.state();
      const scoreAtExit = st.score;
      const byKey = !viewport.touch && gameIndex % 2 === 0;
      await (byKey ? d.keys(["Escape"], 2) : d.press("menu", 2));
      const back = await d.until((a) => a.screen === "menu" && !a.moving, 60);
      check(`returns to the menu (${byKey ? "Esc" : viewport.touch ? "tap MENU" : "click MENU"})`, back, "still in the game after 60 frames");
      bests[game.id] = await saved(game.id);
      check("best score is saved on leaving", bests[game.id] >= scoreAtExit, `left with ${scoreAtExit}, localStorage has ${bests[game.id]}`);

      if (!table && gameIndex === index % games.length) {
        await page.evaluate((key) => window.localStorage.removeItem(key), STORAGE_PREFIX + game.id);
        await d.open(baseUrl, opened());
        await d.wake();
        const run = (await toScore()).st;
        if (run.status === "running") {
          await (viewport.touch ? d.press("pause", 2) : d.keys(["KeyP"], 2));
          await d.frames(8);
          await d.press("restart", 2);
          const fresh = await d.until((a) => a.status === "running" && !a.paused && a.score === 0, 30);
          const now = await d.state();
          check("play again on the pause sheet starts a new run", fresh, `status ${now.status}, paused ${now.paused}, score ${now.score}`);
          const kept = await saved(game.id);
          check("and keeps the best of the run it ends, from a cleared best", run.score > 0 && kept >= run.score, `left with ${run.score}, localStorage has ${kept}`);
        } else {
          note(`the run to play again from ended "${run.status}" at ${run.score}`);
        }
        bests[game.id] = await saved(game.id);
      }

      // Endings, on the desktop only: each from a fresh start of the game.
      const reached = [];
      for (const ending of (play.endings || []).filter((e) => !viewport.touch || e.everywhere)) {
        await d.open(baseUrl, opened());
        const pointsBefore = Number((await stored("points.total")) || 0);
        if (touchPad) {
          const inPlay = (await d.state()).targets;
          check("the touch pad is shown before the end", Boolean(inPlay.stick && inPlay.action), Object.keys(inPlay).join(", "));
        }
        const run = await runPhase(ending, (a) => a.status !== "running");
        const ok = run.st.status === ending.expect;
        check(`plays to "${ending.expect}"`, ok, `status ${run.st.status} after ${run.used} frames`);
        timing.push(`${run.used} to ${ending.expect}`);
        if (run.st.status !== "running") {
          // Hurry the end panel in, then let it settle for the picture.
          await d.speed(8);
          await d.frames(10);
          await d.speed(1);
          await d.frames(3);
          st = await d.state();
          await shot(run.st.status, `${run.st.status}, score ${st.score}`);
          const kept = await saved(game.id);
          check(`best score is saved when ${run.st.status}`, kept >= st.score, `ended with ${st.score}, localStorage has ${kept}`);
          const pointsAfter = Number((await stored("points.total")) || 0);
          // A run that scored earns points; one that scored nothing earns none.
          const banked = st.score > 0 ? pointsAfter > pointsBefore : pointsAfter === pointsBefore;
          check(`points are banked when ${run.st.status} (score ${st.score})`, banked, `points ${pointsBefore} before, ${pointsAfter} after`);
          const card = ["again", "lobby"].filter((n) => !st.targets[n]);
          check("the results card has play again and lobby", card.length === 0, `missing ${card.join(", ")}`);
          check("the results card says why the run ended", Boolean(st.targets.reason), "no reason line");
          const live = ["menu", "pause"].filter((n) => st.targets[n]);
          check("the HUD's back and pause are off behind the card", live.length === 0, `still live: ${live.join(", ")}`);
          if (touchPad) {
            const pad = ["stick", "action"].filter((n) => st.targets[n]);
            check("the touch pad, shown in play, is gone behind the card", pad.length === 0, `still there: ${pad.join(", ")}`);
          }
          const problems = targetProblems(st.targets, viewport);
          check(`buttons at least ${MIN_TARGET} px and inside the window`, problems.length === 0, problems.join("; "));
          bests[game.id] = kept;
          reached.push(run.st.status);
          if (viewport.touch && card.length === 0) {
            // Play again from the card, then back to the lobby from the next card.
            await d.press("again", 2);
            const again = await d.until((a) => a.status === "running" && a.score === 0, 30);
            check("PLAY AGAIN starts a new run", again, "no new run");
          } else if (card.length === 0) {
            await d.press("lobby", 2);
            const home = await d.until((a) => a.screen === "menu" && !a.moving, 60);
            check("LOBBY on the results card goes back", home, "still in the game");
          }
        }
      }
      // A game's own extra steps (plays/<id>.js `extra`), at every size.
      if (play.extra) {
        await play.extra({ d, viewport, check, shot, note, open: (extra) => d.open(baseUrl, opened(extra)) });
        // Its runs may have set a new best score.
        bests[game.id] = await saved(game.id);
      }
      if (!viewport.touch && play.unreached) {
        note(`not played in the browser: ${play.unreached}`);
      }
      rec.info = `best ${bests[game.id]}${reached.length ? ", reached " + reached.join(" and ") : ""}; ${timing.join(", ")}`;
    });
    current.play = play.scripted ? `plays/${game.id}.js` : "generic input";
  }

  if (!opts.games || opts.games.includes(BOMB)) {
    await record(BOMB, async ({ check, shot, note }) => {
      await d.open(baseUrl, query({}));
      await d.frames(4);
      let st = await d.state();
      check("it is in the game list", st.games.some((g) => g.id === BOMB), st.games.map((g) => g.id).join(", "));
      check("its card shows in the lobby", await d.reveal(cardOf(BOMB)), "never in view");
      const { seed, ...unseeded } = query({ game: BOMB });
      await d.open(baseUrl, unseeded);
      st = await d.state();
      check("without ?seed= the link opens it", st.screen === "game" && st.game === BOMB && st.status === "running", `seed ${seed} left out: screen ${st.screen}, game ${st.game}, ${st.status}`);
      const round = (s) => (s.probe ? JSON.parse(s.probe) : { tick: 0, me: false, apart: 0, broke: 9999 });
      const zoomed = viewport.touch && viewport.width > viewport.height && viewport.height < 480;
      const tileLine = (p) => `tiles ${p.tile} px, ${p.cols} x ${p.rows} in view, ${p.marked} rivals and ${p.threats} balloons or splashes marked on its edge`;
      const clearOfMap = (s, what, [width, height] = [viewport.width, viewport.height]) => {
        const field = s.targets.field;
        const hud = ["action", "status", "menu", "pause"].filter((n) => s.targets[n]);
        if (width > height && height < 480) {
          const fills = field && field.x <= 0.5 && field.y <= 0.5 && field.x + field.w >= width - 0.5 && field.y + field.h >= height - 0.5;
          const clash = hud.flatMap((a, i) => hud.slice(i + 1).filter((b) => overlaps(s.targets[a], s.targets[b])).map((b) => `${a}+${b}`));
          const button = s.targets.action;
          check(`${what}: the map fills the screen, the HUD small over it, the button at least 80 px`, fills && clash.length === 0 && button && button.w >= 79.5, `field ${JSON.stringify(field)}; overlapping: ${clash.join(", ") || "none"}; button ${button ? button.w.toFixed(0) : "none"} px`);
        } else {
          const over = hud.filter((n) => field && overlaps(s.targets[n], field));
          check(`${what}: no control or HUD over the map`, field && over.length === 0, over.length ? `${over.join(", ")} over ${JSON.stringify(field)}` : JSON.stringify(field));
        }
        note(`${what}: ${tileLine(round(s))}`);
      };
      if (upright) {
        await d.open(baseUrl, query({ game: BOMB, auto: AUTO_ROUNDS.first }));
        await awake();
        await d.speed(8);
        await d.frames(20);
        await d.speed(1);
        st = await d.state();
        check("an upright phone: a round in play waits under the turn card (probe tick 0, no field)", st.targets.turn && !st.targets.field && round(st).tick === 0, `${Object.keys(st.targets).join(", ")}; ${st.probe}`);
        await shot("turn", "a round on an upright phone: the turn card, and the round waits");
        await sideways(true);
        await d.frames(4);
        const from = round(await d.state()).tick;
        await d.frames(30);
        st = await d.state();
        check("turned on its side, the round runs at once with the pad (probe tick goes on)", !st.targets.turn && st.targets.field && st.targets.stick && round(st).tick > from, `${Object.keys(st.targets).join(", ")}; tick ${from} then ${round(st).tick}`);
        await d.frames(20);
        st = await d.state();
        clearOfMap(st, `turned on its side at ${viewport.height}x${viewport.width}`, [viewport.height, viewport.width]);
        await shot("sideways", `turned on its side: the round under way, the map zoomed in on the animal (${tileLine(round(st))}) filling the screen, the HUD small in the top corners, the see-through water-balloon button bottom right, no stick drawn at rest`);
        await sideways(false);
        await d.frames(3);
        const paused = round(await d.state()).tick;
        await d.frames(20);
        st = await d.state();
        check("upright again, the round waits under the card (probe tick holds)", st.targets.turn && round(st).tick === paused, `tick ${paused} then ${round(st).tick}`);
        return;
      }
      const reach = async (tick) => {
        for (const [speed, short] of [[64, 64], [4, 8], [1, 0]]) {
          await d.speed(speed);
          for (st = await d.state(); st.status === "running" && round(st).tick < tick - short; st = await d.state()) {
            await d.frames(1);
          }
        }
      };
      const walk = async (auto, shoot) => {
        await d.open(baseUrl, query({ game: BOMB, auto }));
        for (const w of ROUND_STILLS) {
          const fits = (p) => p.me && p.apart >= ROBOTS_APART && (!w.broke || p.broke <= 2);
          await reach(w.from);
          while (st.status === "running" && round(st).tick <= w.to && !fits(round(st))) {
            await d.frames(1);
            st = await d.state();
          }
          if (st.status !== "running" || !fits(round(st))) {
            return `${w.label}: ${st.status} ${st.probe}`;
          }
          if (shoot) {
            const field = st.targets.field;
            const image = await shot(w.name, `${w.label} (?auto=${auto}, tick ${round(st).tick})`);
            const m = field ? measure(image, scaled(field, 0.04)) : { colors: 0, edges: 0 };
            check(`${w.label}: the field is drawn and the player's robot stands`, field && !isBlank(m) && round(st).me, `${m.colors} colours, ${(m.edges * 100).toFixed(2)}% edges; ${st.probe}`);
            if (!w.name) {
              const p = round(st);
              const tile = p.tile;
              const small = tile < SMALL_TILE;
              const ok = small ? p.pills === 0 && p.listed && Boolean(st.targets.status) : p.pills > 0 && !p.listed;
              check(small ? "small tiles: no name tags on the field, the rivals listed in the status panel" : "larger tiles: name tags on the field", ok, `tile ${tile.toFixed(1)} px; ${p.pills} tags, rivals in the panel ${p.listed}, status panel ${Boolean(st.targets.status)}`);
              if (viewport.touch) clearOfMap(st, w.label);
              if (zoomed) {
                const [sx, sy, sw, sh] = p.seen;
                const [mx, my] = p.seats[0];
                const out = p.seats.slice(1).filter(([x, y, alive]) => alive && (x < sx - 30 || x > sx + sw + 30 || y < sy - 30 || y > sy + sh + 30)).length;
                check("on a phone on its side the map is zoomed in on the player's animal (probe tile, rows)", p.tile > 70 && p.rows < 5.5, tileLine(p));
                check("the camera follows: the player's animal is in view, the view inside the map (probe seen, seats)", mx >= sx && mx <= sx + sw && my >= sy && my <= sy + sh && sx >= 0 && sy >= 0 && sx + sw <= 780.5 && sy + sh <= 540.5, `seen ${p.seen}, animal at ${mx},${my}`);
                check("each rival out of view by half a tile or more is marked on the view's edge (probe marked)", out === 0 || p.marked > 0, `${out} rivals out of view, ${p.marked} marked`);
                await d.speed(2);
                const by = EDGE_BY;
                const found = await d.until(new Function("a", `const p = a.probe && JSON.parse(a.probe); return !p || a.status !== "running" || p.tick >= ${by} || (p.me && p.balloons > 0);`), 4000);
                await d.speed(1);
                st = await d.state();
                const edge = found && st.status === "running" && round(st).tick < EDGE_BY;
                check(`a balloon within two tiles out of view is marked on the map's edge by tick ${EDGE_BY} (probe balloons)`, edge, `${st.status}, ${tileLine(round(st))}, tick ${round(st).tick}`);
                if (edge) {
                  await shot("edge", `a balloon just out of view: its mark on the map's edge (a balloon on a dark disc), and the rivals out of view as faces with a pointer (${tileLine(round(st))}, tick ${round(st).tick})`);
                }
              }
            }
          }
        }
        return null;
      };
      let auto = AUTO_ROUNDS.first;
      let missed = await walk(auto, false);
      while (missed && auto < AUTO_ROUNDS.first + AUTO_ROUNDS.tries - 1) {
        auto += 1;
        missed = await walk(auto, false);
      }
      check("a round is found with the player's robot standing and the robots apart at every still", !missed, `?auto=${AUTO_ROUNDS.first} to ${auto}: ${missed}`);
      if (!missed) {
        missed = await walk(auto, true);
        check("the same round plays the same way again for its stills", !missed, `?auto=${auto}: ${missed}`);
      }
      await d.speed(64);
      const ended = await d.until((a) => a.status !== "running", 200);
      await d.speed(8);
      await d.frames(10);
      await d.speed(1);
      await d.frames(3);
      st = await d.state();
      check("the round ends on the results card with its reason", ended && Boolean(st.targets.reason && st.targets.again && st.targets.lobby), `${st.status}, targets ${Object.keys(st.targets).join(", ")}`);
      await shot("results", `the results: ${st.status}, score ${st.score}`);

      await d.open(baseUrl, query({ game: BOMB, replay: 1 }));
      const replay = round(await d.state());
      check("the golden round of bots gives the same state hash in this build as natively", Boolean(replay.replay) && replay.replay === replay.golden, `here ${replay.replay}, native ${replay.golden}`);
      note(`golden round of bots: ${replay.replay} here, ${replay.golden} natively`);

      if (viewport.name === "phone-landscape") {
        const maps = await d.page.evaluate(() => window.ARCADE_PROTO.ARENA_MAPS);
        let faded = "";
        for (let map = 0; map < maps; map++) {
          await d.open(baseUrl, query({ game: BOMB, auto: AUTO_ROUNDS.first, map }));
          await awake();
          await reach(MAP_STILL_TICK);
          await d.speed(1);
          st = await d.state();
          const p = round(st);
          check(`map ${map}: ?map= plays the round on it (probe map and pick)`, st.status === "running" && p.map === map && p.pick === map, st.probe);
          await shot(`map-${map}`, `map ${map} in play at tick ${p.tick} (?auto=${AUTO_ROUNDS.first}&map=${map}): ${tileLine(p)}`);
          if (!faded) {
            await d.speed(4);
            await d.until(new Function("a", `const over = (${HUD_OVER})(a); if (over) a.speed = 1; return Boolean(over) || a.status !== "running" || !a.probe || JSON.parse(a.probe).tick >= ${EDGE_BY};`), 3000);
            await d.speed(1);
            st = await d.state();
            faded = HUD_OVER(st);
            if (faded) {
              await shot("fade", `map ${map} at tick ${round(st).tick}: the player's animal under the HUD's ${faded}, which fades so the animal shows through`);
            }
          }
        }
        if (!faded) {
          note("no -fade still: in these rounds the player's animal never went under the HUD");
        }
      }

      await d.open(baseUrl, query({ game: BOMB }));
      st = await d.state();
      check("a round starts from the rival chooser", round(st).phase === "Choose" && CHOOSER.every((n) => st.targets[n]), `${st.probe}; targets ${Object.keys(st.targets).join(", ")}`);
      await d.press("rivals_1");
      await d.press("level_easy");
      st = await d.state();
      check("tapping chooses one Easy rival", round(st).rivals === 1 && round(st).level === 0, st.probe);
      await shot("chooser", "the rival chooser: one to three rivals, Easy or Normal, then Start");
      await d.press("start");
      await d.speed(4);
      const playing = await d.until((a) => a.probe && JSON.parse(a.probe).phase === "Play", 200);
      await d.speed(1);
      check("after the 3-second countdown the round runs", playing, (await d.state()).probe);
      await d.pad(1, 0, 6);
      await d.speed(2);
      await d.frames(36);
      await d.speed(1);
      const walked = round(await d.state());
      if (viewport.touch) {
        const release = await d.thumb(-1, 0);
        await d.frames(4);
        const steered = round(await d.state());
        check("the thumb put down in the stick's zone and slid left steers the animal left (probe dir 3, x falls)", steered.dir === LEFT && steered.x < walked.x, `x ${walked.x} then ${steered.x}, dir ${steered.dir}`);
        await shot("controls", zoomed ? "a round under way, steered left with the stick: only a faint dot where the thumb came down and an arrow pointing left; the see-through water-balloon button bottom right" : "a round under way, steered left with the stick: its ring under the thumb, the left arrow lit, the knob leaning left; the water-balloon button on the right");
        await release();
        await d.frames(1);
      } else {
        await d.pad(-1, 0, 4);
        const steered = round(await d.state());
        check("the left key steers the animal left (probe x falls)", steered.x < walked.x, `x ${walked.x} then ${steered.x}`);
        await shot("controls", "a round under way, steered with the keys");
      }
      await d.pad(0, 0, 2, true);
      await d.speed(8);
      const over = await d.until((a) => a.status !== "running", 400);
      await d.frames(10);
      await d.speed(1);
      await d.frames(3);
      st = await d.state();
      check("the round played with the controls ends on the results card", over && Boolean(st.targets.reason && st.targets.again && st.targets.lobby), `${st.status}, ${st.probe}`);
      await shot("ended", `the results of a round played with the controls: ${st.status}, score ${st.score}, the places across the top`);
      bests[BOMB] = await saved(BOMB);
      await d.press("again");
      const back = await d.until((a) => a.status === "running" && a.probe && JSON.parse(a.probe).phase === "Choose", 60);
      check("PLAY AGAIN goes back to the chooser, not straight into a round", back, (await d.state()).probe);
      await d.frames(3);
      await shot("rematch", "the chooser after a round: the session's wins under Start");
      await d.press("rivals_3");
      st = await d.state();
      check("three rivals chosen after a round", round(st).rivals === 3 && round(st).phase === "Choose", st.probe);
      await shot("rematch3", "the chooser after a round with three rivals chosen: four robots on the session board");
      if (viewport.touch) {
        await d.press("start");
        await d.speed(4);
        await d.until((a) => a.probe && JSON.parse(a.probe).phase === "Play", 200);
        await d.speed(1);
        const from = round(await d.state());
        await d.pad(1, 0, 6, true);
        const both = round(await d.state());
        check("the stick and the water-balloon button held together: the animal plants and walks right (probe mine, x)", both.mine === 1 && both.x > from.x, `x ${from.x} then ${both.x}, own balloons ${both.mine}`);
        await d.thumb(-1, 0);
        await d.frames(3);
        const held = round(await d.state());
        await d.cdp.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
        await d.frames(2);
        const cancelled = round(await d.state());
        check("a cancelled touch lets the stick go: left while held, no direction after touchcancel (probe dir)", held.dir === LEFT && cancelled.dir === 0, `held ${held.dir}, after the cancel ${cancelled.dir}`);
      }
      if (zoomed) {
        const touch = (type, points) => d.cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y, id]) => ({ x: Math.round(x), y: Math.round(y), id })) });
        const tap = async (x, y) => {
          await touch("touchStart", [[x, y, 5]]);
          await d.frames(2);
          await touch("touchEnd", []);
          await d.frames(2);
          return round(await d.state());
        };
        const { width: w, height: h } = viewport;
        await d.open(baseUrl, query({ game: BOMB, hold: OPEN_FRAMES }));
        await d.press("rivals_1");
        await d.press("level_easy");
        check("in the chooser a tap beside its panel, right of the middle, starts and plants nothing (probe phase)", (await tap(w * 0.8, h * 0.45)).phase === "Choose", (await d.state()).probe);
        await d.press("start");
        await d.speed(4);
        await d.until((a) => a.probe && JSON.parse(a.probe).phase === "Play", 200);
        await d.speed(1);
        const s = (await d.state()).targets.stick;
        const [cx, cy] = [s.x + s.w / 2, s.y + s.h / 2];
        await touch("touchStart", [[cx, cy, 0]]);
        await touch("touchStart", [[cx, cy, 0], [cx + 60, cy, 1]]);
        await d.frames(2);
        await touch("touchMove", [[cx, cy, 0], [w * 0.7, h / 2, 1]]);
        await d.frames(2);
        await touch("touchEnd", []);
        await d.frames(2);
        const none = round(await d.state());
        check("a second finger that came down on the left and slid to the right half plants nothing (probe mine)", none.mine === 0, `own balloons ${none.mine}`);
        const lean = async (dx, dy) => {
          await touch("touchStart", [[cx, cy, 0]]);
          await d.frames(1);
          await touch("touchMove", [[cx + 40 * dx, cy + 40 * dy, 0]]);
        };
        const lift = async () => {
          await touch("touchEnd", []);
          await d.frames(2);
        };
        const walked = async (dx, dy, there) => {
          await lean(dx, dy);
          const ok = await d.until(there, 60);
          await lift();
          return ok;
        };
        await walked(1, 0, (a) => JSON.parse(a.probe).x >= 510);
        const planted = await tap(w * 0.6, h * 0.5);
        check("a tap right of the middle, away from the button, plants one water balloon (probe mine)", planted.mine === 1, `own balloons ${planted.mine}, at ${planted.seats[0]}`);
        await shot("tap", "a water balloon planted by a tap right of the middle, away from the button");
        await walked(-1, 0, (a) => JSON.parse(a.probe).x <= 390);
        await walked(0, 1, (a) => JSON.parse(a.probe).y >= 90);
        await d.speed(4);
        await d.until((a) => JSON.parse(a.probe).mine === 0, 60);
        await d.frames(8);
        await d.speed(1);
        await walked(0, -1, (a) => JSON.parse(a.probe).y <= 30);
        await lean(1, 0);
        await d.until((a) => JSON.parse(a.probe).x >= 510, 60);
        let [asked, before] = [0, round(await d.state()).x];
        for (let y = 5.5; y <= 22; y += 5.5) {
          await touch("touchMove", [[cx + 40, cy + y, 0]]);
          await d.frames(1);
          const p = round(await d.state());
          asked = asked || (p.dir === DOWN ? before : 0);
          before = p.x;
        }
        const turned = await d.until((a) => JSON.parse(a.probe).y > 60, 40);
        const into = round(await d.state());
        check("walking right past an opening, 22 px down more than a tile later turns the animal back into it (probe x, y)", asked > 510 && asked < 540 && turned && into.x === 450, `down read at x ${asked}, the opening at 450, one lane behind up to 540; then at ${into.seats[0]}`);
        await shot("gap", `a turn at a gap: 22 px down after 40 px right, read at x ${asked}, more than a tile past the opening, and the animal is in it at ${into.seats[0].slice(0, 2)}`);
        await lift();
      }
    });
  }

  if (viewport.name === "phone-landscape" && (!opts.games || opts.games.includes(BOMB))) {
    await record("pace", async ({ check, note }) => {
      const { step, ...real } = query({ game: BOMB, auto: AUTO_ROUNDS.first });
      try {
        for (const [dpr, slow] of [[1, 1], [2, 4], [3, 4]]) {
          await emulate(cdp, { ...viewport, dpr, slow });
          await d.open(baseUrl, real);
          await awake();
          await page.waitForTimeout(1000);
          const p = pace(await sample(page, 8000));
          note(line(`one player, DPR ${dpr}, CPU ${slow}x slower`, p));
          const [w, h] = [viewport.width, viewport.height].map((side) => side * Math.min(dpr, 2));
          check(`DPR ${dpr}: a phone's canvas has at most 2 pixels per CSS pixel`, p.canvas[0] === w && p.canvas[1] === h, p.canvas.join("x"));
          if (slow === 1) check(`DPR ${dpr}: a walking animal moves on nine drawn frames in ten or more`, p.still * 10 <= p.walking, `still in ${p.still} of ${p.walking}`);
        }
      } finally {
        await emulate(cdp, { ...viewport, dpr: opts.dpr || viewport.dpr, slow: 1 });
      }
    });
  }

  if (viewport.name === "phone-landscape" && (!opts.games || opts.games.includes(BOMB))) {
    await record("press", async ({ check, note }) => {
      const { step, ...real } = query({ game: BOMB });
      const start = async () => {
        await d.until((a) => a.targets.start, 100);
        await d.press("start");
        await d.speed(4);
        await d.until((a) => a.probe && JSON.parse(a.probe).phase === "Play", 600);
        await d.speed(1);
        return (await d.state()).targets;
      };
      const time = async (what, by, at, most, plants) => {
        await emulate(cdp, { ...viewport, slow: 1, ...at });
        await d.open(baseUrl, real);
        await d.press("rivals_1");
        await d.press("level_easy");
        const { stick: zone } = await start();
        const stick = by === "thumb" && { x: zone.x + zone.w / 2, y: zone.y + zone.h / 2 };
        const r = await presses(page, { stick, most });
        note(pressLine(`${what}, by ${by}`, r));
        check(`${what}, by ${by}: presses move the animal`, r.tries.length >= Math.min(5, most), `${r.tries.length} moved it, ${r.blocked} did not, ended by ${r.ended}`);
        check(`${what}, by ${by}: the animal is drawn moved on the frame that reads the press`, r.tries.every((t) => t.waited === 0), `frames waited: ${r.tries.map((t) => t.waited)}`);
        const all = { tries: [], gaps: [] };
        for (let i = 0; i < plants; i++) {
          await d.speed(16);
          await d.until((a) => a.targets.again, 600);
          await d.frames(3);
          await d.speed(1);
          await d.press("again");
          const { action } = await start();
          const one = await plant(page, { x: action.x + action.w / 2, y: action.y + action.h / 2 });
          all.tries.push(...one.tries);
          all.gaps.push(...one.gaps);
        }
        if (plants) {
          note(pressLine(`${what}, the balloon button`, all));
          check(`${what}: a balloon is drawn on the frame that reads its press`, all.tries.length > 0 && all.tries.every((t) => t.waited === 0), `frames waited: ${all.tries.map((t) => t.waited)}`);
        }
        await page.evaluate(() => (document.fullscreenElement ? document.exitFullscreen() : null));
      };
      try {
        await time("DPR 1", "key", viewport, 14, 0);
        await time("DPR 1", "thumb", viewport, 14, 0);
        await time("667x375, DPR 2, CPU 4x slower", "thumb", { width: 667, height: 375, dpr: 2, slow: 4 }, 10, 4);
      } finally {
        await emulate(cdp, { ...viewport, dpr: opts.dpr || viewport.dpr, slow: 1 });
      }
    });
  }

  const playHints = async (st, most, between) => {
    let taps = 0;
    for (; st.status === "running" && taps < most; taps++) {
      const hint = JSON.parse(st.probe).hint;
      if (!hint) break;
      await d.press(hint, 1);
      await between(taps);
      await d.speed(32);
      await d.frames(1);
      await d.speed(1);
      st = await d.state();
    }
    return [st, taps];
  };

  if (!opts.games || opts.games.includes("solitaire")) {
    await record("solitaire", async ({ check, shot }) => {
      await d.open(baseUrl, query({}));
      await d.frames(4);
      let st = await d.state();
      check("it is in the game list", st.games.some((g) => g.id === "solitaire"), st.games.map((g) => g.id).join(", "));
      const shown = await d.reveal(cardOf("solitaire"));
      check("its card shows in the lobby", shown, "never in view");
      if (shown) {
        await d.scrollBy(viewport.height * 0.5);
        await shot("lobby", "its card in the lobby, tagged New");
      }
      const { seed, ...unseeded } = query({ game: "solitaire" });
      await d.open(baseUrl, unseeded);
      st = await d.state();
      check("without ?seed= the link opens it", st.screen === "game" && st.game === "solitaire" && st.status === "running", `seed ${seed} left out: screen ${st.screen}, game ${st.game}, ${st.status}`);
      await d.open(baseUrl, query({ game: "solitaire" }));
      st = await d.state();
      const piles = ["stock", "waste", "home0", "home1", "home2", "home3", "col0", "col1", "col2", "col3", "col4", "col5", "col6", "undo", "hint", "deal"];
      check("every pile and button is a target", piles.every((name) => st.targets[name]), Object.keys(st.targets).join(", "));
      const small = targetProblems(Object.fromEntries(piles.filter((name) => st.targets[name]).map((name) => [name, st.targets[name]])), viewport);
      check("each is 44 px or more and inside the window", small.length === 0, small.join("; "));
      const image = await shot("", "a fresh deal with its buttons");
      const field = st.targets.field;
      const m = field ? measure(image, scaled(field, 0.04)) : { colors: 0, edges: 0 };
      check("field is not blank", field && !isBlank(m), `${m.colors} colours, ${(m.edges * 100).toFixed(2)}% edges`);
      await d.press("hint", 1);
      await d.press("hint", 1);
      st = await d.state();
      let p = JSON.parse(st.probe);
      check("a hint shows a move, plays nothing and costs once", p.shown && p.hints === 1 && p.moves === 0, st.probe);
      await shot("hint", "a hint showing");
      let taps;
      let asked = null;
      [st, taps] = await playHints(st, 400, async (i) => {
        if (i === 15) {
          await d.press("deal", 1);
          asked = JSON.parse((await d.state()).probe);
          await shot("confirm", "past 10 moves, New deal asks again");
        }
        if (i === 20) await d.press("undo", 1);
      });
      check("past 10 moves, one tap on New deal only asks", asked && asked.asking && asked.moves > 10, JSON.stringify(asked));
      p = JSON.parse(st.probe);
      check("tapping the hints' piles wins the deal, with one hint and one undo on the way", st.status === "won" && p.hints === 1 && p.undos === 1, `${st.status} after ${taps} taps: ${st.probe}`);
      check("the score paid 10 for the hint and 5 for the undo", st.score === p.tally - 15, `score ${st.score}, ${st.probe}`);
      await d.speed(8);
      await d.frames(10);
      await d.speed(1);
      await d.frames(3);
      st = await d.state();
      check("the results card gives its reason, play again and the lobby", Boolean(st.targets.reason && st.targets.again && st.targets.lobby), Object.keys(st.targets).join(", "));
      await shot("won", `won in ${p.moves} moves, score ${st.score}`);
      bests.solitaire = await saved("solitaire");
    });
    await record("solitaire-nomove", async ({ check, shot }) => {
      await page.evaluate(() => window.localStorage.setItem("retro-wasm-arcade:ui.lang", "2"));
      try {
        await d.open(baseUrl, query({ game: "solitaire", deal: SOLITAIRE_STALLS }));
        let [st, taps] = await playHints(await d.state(), 200, async () => {});
        check("the hints run out and the run goes on, the banner offering a new deal", st.status === "running" && JSON.parse(st.probe).banner, `after ${taps} taps: ${st.status} ${st.probe}`);
        await shot("", "no useful move left (Tiếng Việt)");
        await d.press("deal", 1);
        await d.speed(8);
        await d.frames(10);
        await d.speed(1);
        await d.frames(3);
        st = await d.state();
        check("one tap on New deal ends the run", st.status === "lost" && Boolean(st.targets.again), `${st.status}, targets ${Object.keys(st.targets).join(", ")}`);
        bests.solitaire = await saved("solitaire");
      } finally {
        await page.evaluate(() => window.localStorage.removeItem("retro-wasm-arcade:ui.lang"));
      }
    });
  }

  if (!opts.games || opts.games.includes(XI_DACH)) {
    const xi = async (check, buttons) => {
      await d.until((a) => a.probe && JSON.parse(a.probe).ready, 40);
      const st = await d.state();
      const p = JSON.parse(st.probe);
      const shown = buttons.filter((name) => st.targets[name]);
      const small = targetProblems(Object.fromEntries(shown.map((name) => [name, st.targets[name]])), viewport);
      if (!p.over && (small.length > 0 || shown.length === 0)) check("its buttons are 44 px or more and inside the window", false, `${shown.join(", ")}: ${small.join("; ")}`);
      return [st, p];
    };
    const leave = async () => {
      await d.press("menu", 2);
      await d.until((a) => a.screen === "menu" && !a.moving, 60);
      bests[XI_DACH] = await saved(XI_DACH);
    };
    await record(XI_DACH, async ({ check, shot }) => {
      await d.open(baseUrl, query({}));
      await d.frames(4);
      let st = await d.state();
      check("it is in the game list", st.games.some((g) => g.id === XI_DACH), st.games.map((g) => g.id).join(", "));
      const shown = await d.reveal(cardOf(XI_DACH));
      check("its card shows in the lobby", shown, "never in view");
      if (shown) {
        await d.scrollBy(viewport.height * 0.5);
        await shot("lobby", "its card in the lobby, tagged New");
      }
      const { seed, ...unseeded } = query({ game: XI_DACH });
      await d.open(baseUrl, unseeded);
      st = await d.state();
      check("without ?seed= the link opens it", st.screen === "game" && st.game === XI_DACH && st.status === "running", `seed ${seed} left out: screen ${st.screen}, game ${st.game}, ${st.status}`);
      await d.open(baseUrl, query({ game: XI_DACH }));
      st = await d.state();
      check("the run starts on Deal, with no score", Boolean(st.targets.next) && st.score === 0 && JSON.parse(st.probe).hand === 0, `${Object.keys(st.targets).join(", ")}; ${st.probe}`);
      await shot("deal", "before the first Deal: what a run is");
      await d.press("next", 1);
      let p;
      [st, p] = await xi(check, ["hit", "stand", "next"]);
      check("Deal deals the first hand", p.hand === 1 && p.cards === 2, st.probe);
      await shot("", "a fresh hand");
      await leave();
    });
    await record(`${XI_DACH}-natural`, async ({ check, shot }) => {
      await page.evaluate(() => window.localStorage.setItem("retro-wasm-arcade:ui.lang", "2"));
      try {
        await d.open(baseUrl, query({ game: XI_DACH, deal: XI_DACH_NATURAL }));
        await xi(check, ["next"]);
        await d.press("next", 1);
        const [st, p] = await xi(check, ["next"]);
        check("the first hand is a xì dách, settled and won at the deal", p.hand === 1 && p.settled && p.cards === 2 && p.wins === 1, st.probe);
        await shot("", "xì dách at the deal: named, the dealer turned, the chips won (Tiếng Việt)");
        await leave();
      } finally {
        await page.evaluate(() => window.localStorage.removeItem("retro-wasm-arcade:ui.lang"));
      }
    });
    await record(`${XI_DACH}-five`, async ({ check, shot }) => {
      await d.open(baseUrl, query({ game: XI_DACH, deal: XI_DACH_FIVE }));
      let [st, p] = await xi(check, ["next"]);
      await d.press("next", 1);
      [st, p] = await xi(check, ["hit", "stand", "next"]);
      for (let taps = 0; !p.settled && taps < 6; taps++) {
        await d.press(p.points < 17 ? "hit" : "stand", 1);
        [st, p] = await xi(check, ["hit", "stand", "next"]);
      }
      check("hitting under 17 makes ngũ linh: five cards at 21 or less", p.settled && p.cards === 5 && p.points <= 21, st.probe);
      await shot("", "ngũ linh, named in the hand's line and its result");
      await leave();
    });
    await record(`${XI_DACH}-run`, async ({ check, shot }) => {
      const kept = await page.evaluate((key) => window.localStorage.getItem(key), STORAGE_PREFIX + XI_DACH);
      await page.evaluate((key) => {
        window.localStorage.setItem("retro-wasm-arcade:ui.lang", "2");
        window.localStorage.setItem(key, "600");
      }, STORAGE_PREFIX + XI_DACH);
      try {
        await d.open(baseUrl, query({ game: XI_DACH }));
        let [st, p] = await xi(check, ["next"]);
        const taken = {};
        const still = async (name, when, note) => {
          if (when && !taken[name]) {
            await shot(name, `${note} (Tiếng Việt)`);
            taken[name] = true;
          }
        };
        for (let taps = 0; st.status === "running" && !p.over && taps < 80; taps++) {
          const name = p.settled ? "next" : p.points < 17 ? "hit" : "stand";
          await still("low", !p.settled && p.points < 16, `hand ${p.hand} at ${p.points}: Stand greyed, with its reason`);
          await still("mid", !p.settled && p.hand >= 3 && (p.cards >= 3 || p.hand >= 6), `hand ${p.hand} in play, ${p.cards} cards`);
          await still("settled", p.settled && p.hand >= 1, `hand ${p.hand} settled: its result and Next`);
          await d.press(name, 1);
          [st, p] = await xi(check, ["hit", "stand", "next"]);
        }
        check("stills of a hand under 16, a hand in play and a settled hand were taken", taken.low && taken.mid && taken.settled, `${Object.keys(taken).join(", ")}; ${st.probe}`);
        check("the run plays its hands to the end", p.over && (p.hand === 10 || p.chips < 100), st.probe);
        await d.speed(8);
        await d.frames(30);
        await d.speed(1);
        await d.frames(3);
        st = await d.state();
        const won = p.chips > 1000;
        const score = p.wins * 10 + (won ? Math.min(p.chips - 1000, 500) : 0);
        check("the run ends won with more chips than it started with, and scores its wins and profit", st.status === (won ? "won" : "lost") && st.score === score, `${st.status}, score ${st.score}, want ${score}: ${st.probe}`);
        check("the results card gives its reason, play again and the lobby", Boolean(st.targets.reason && st.targets.again && st.targets.lobby), Object.keys(st.targets).join(", "));
        check("the run set no record over the 600 put in before it, so its card shows the session's best", st.score < 600 && (await saved(XI_DACH)) === 600, `score ${st.score}, saved ${await saved(XI_DACH)}`);
        await shot("results", `the run's results under the last hand's result, with the session's best, ${st.status}, score ${st.score} (Tiếng Việt)`);
      } finally {
        await page.evaluate(([key, value]) => {
          window.localStorage.removeItem("retro-wasm-arcade:ui.lang");
          if (value === null) window.localStorage.removeItem(key);
          else window.localStorage.setItem(key, value);
        }, [STORAGE_PREFIX + XI_DACH, kept]);
        bests[XI_DACH] = await saved(XI_DACH);
      }
    });
  }

  // --- Reload: best scores, then into a game from the menu ------------------
  if (wanted.length > 0) {
    await record("menu-after-reload", async ({ check, shot }) => {
      await d.open(baseUrl, query({}));
      await d.frames(4);
      let st = await d.state();
      const wrong = wanted.filter((g) => st.games.find((x) => x.id === g.id).best !== (bests[g.id] || 0));
      check("best scores survive a reload", wrong.length === 0, wrong.map((g) => `${g.id}: saved ${bests[g.id]}, loaded ${st.games.find((x) => x.id === g.id).best}`).join("; "));
      const scored = wanted.filter((g) => bests[g.id] > 0);
      check("at least one best score to reload", scored.length > 0, "no game scored, so persistence was not exercised");
      await shot("", "menu after reload");

      // The music switch in settings: all -> effects only, kept over a reload.
      await d.press("settings", 2);
      await d.until((a) => a.sheet, 20);
      await d.frames(8);
      await d.press("music", 2);
      const mode = await stored("audio.mode");
      const after = await audio();
      check("the music switch turns the music off", mode === "1" && after && after.effects && !after.music, `stored ${mode}, ${JSON.stringify(after)}`);
      await d.press("settings_close", 2);
      await d.until((a) => !a.sheet, 20);
      await d.open(baseUrl, query({}));
      await d.frames(2);
      const kept = await audio();
      check("the sound setting survives a reload", kept && kept.effects && !kept.music, JSON.stringify(kept));

      // Start a game the way a player does. A different card per viewport.
      const enter = async (game, how, act) => {
        await act();
        const ok = await d.until(`(a) => a.screen === "game" && a.game === ${JSON.stringify(game.id)} && !a.moving`, 60);
        check(`${how} starts ${game.id}`, ok, "the game did not start within 60 frames");
        return ok;
      };
      if (viewport.touch) {
        const game = startable(wanted)[index % startable(wanted).length];
        check(`the ${game.id} card can be scrolled to`, await d.reveal(cardOf(game.id)), "never in view");
        await enter(game, "tapping a card", () => d.press(cardOf(game.id), 2));
      } else {
        const first = games[0];
        if (await enter(first, "pressing 1", () => d.keys(["Digit1"], 2))) {
          await d.keys(["Escape"], 2);
          await d.until((a) => a.screen === "menu" && !a.moving, 60);
        }
        const game = startable(wanted)[1 % startable(wanted).length];
        check(`the ${game.id} card can be scrolled to`, await d.reveal(cardOf(game.id)), "never in view");
        await enter(game, "clicking a card", () => d.press(cardOf(game.id), 2));
      }
      st = await d.state();
      await shot("entered", `entered ${st.game || "nothing"} from the menu`);
    });
  }

  await context.close().catch(() => {});
  return records;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const first = await launch();
  if (opts.probe) {
    console.log(`Chromium ${first.version()} starts.`);
    await first.close();
    return 0;
  }
  if (!fs.existsSync(path.join(opts.dist, "index.html")) || !fs.existsSync(path.join(opts.dist, "retro-wasm-arcade.wasm"))) {
    await first.close();
    console.error(`check.js: ${opts.dist} has no index.html or no wasm. Run: trunk build --release`);
    return 1;
  }
  fs.rmSync(opts.out, { recursive: true, force: true });
  fs.mkdirSync(opts.out, { recursive: true });

  const server = await serve(opts.dist);
  const started = Date.now();
  const viewports = VIEWPORTS.filter((v) => !opts.viewports || opts.viewports.includes(v.name));
  const records = [];
  let browser = first;
  try {
    for (const viewport of viewports) {
      // One browser per viewport. If Chromium itself goes away mid-run (for
      // example killed from outside on a shared machine) the viewport is run
      // once more before its failures count.
      for (let attempt = 1; ; attempt++) {
        browser = browser || (await launch());
        const result = await runViewport(browser, server.url, viewport, VIEWPORTS.indexOf(viewport), opts);
        const lost = !browser.isConnected();
        await browser.close().catch(() => {});
        browser = null;
        if (lost && attempt === 1) {
          console.log(`RETRY ${viewport.name}: Chromium exited in the middle of the run; discarding those results and running the viewport again`);
          continue;
        }
        records.push(...result);
        break;
      }
    }
    if (fs.existsSync(path.join(opts.dist, "choi/index.html"))) records.push(await homeLinks(server.url, opts.dist));
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
    await server.close();
  }
  for (const made of await hubCovers(launch, opts.out).catch((e) => [{ id: "covers", error: String(e.message || e).split("\n")[0] }])) {
    console.log(made.error ? `cover ${made.id}: ${made.error}` : `cover ${made.id}: ${made.bytes} bytes at quality ${made.quality} from ${made.from}`);
  }

  const seconds = (Date.now() - started) / 1000;
  const failed = records.filter((r) => !r.ok);
  const summary = {
    ok: failed.length === 0 && records.length > 0,
    seconds,
    seed: opts.seed,
    chromium: chromiumArgs().join(" "),
    wasmBytes: fs.statSync(path.join(opts.dist, "retro-wasm-arcade.wasm")).size,
    // Set by scripts/check.sh, which enforces it in its build step.
    wasmBudgetBytes: Number(process.env.WASM_BUDGET_BYTES) || null,
    viewports: viewports.map((v) => ({ ...v, dpr: opts.dpr || v.dpr })),
    records,
  };
  fs.writeFileSync(path.join(opts.out, "results.json"), JSON.stringify(summary, null, 2));
  const sheet = writeReport(opts.out, summary);
  console.log("");
  console.log(`${summary.ok ? "BROWSER CHECK PASSED" : "BROWSER CHECK FAILED"}: ${records.length - failed.length} of ${records.length} screens passed in ${seconds.toFixed(0)} s`);
  console.log(`wasm: ${summary.wasmBytes} bytes${summary.wasmBudgetBytes ? ` (budget ${summary.wasmBudgetBytes})` : ""}`);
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
