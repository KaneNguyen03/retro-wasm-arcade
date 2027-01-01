"use strict";
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const { chromium } = require("playwright");
const { serve } = require("./lib/server");

const [site, out] = process.argv.slice(2).map((p) => path.resolve(p || ""));
const ARGS = (process.env.HARNESS_CHROMIUM_ARGS ?? "--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader").split(/\s+/).filter(Boolean);
const WAIT_MS = 120000;
const problems = [];

const COUNT = () => {
  const seen = (window.__seen = { calls: 0, triangles: 0, frames: 0, gaps: [], last: 0 });
  const gl = WebGL2RenderingContext.prototype;
  for (const [name, count, copies] of [["drawElements", 1], ["drawArrays", 2], ["drawElementsInstanced", 1, 4], ["drawArraysInstanced", 2, 3]]) {
    const draw = gl[name];
    gl[name] = function (...args) {
      seen.calls += 1;
      seen.triangles += (args[count] / 3) * (copies ? args[copies] : 1);
      return draw.apply(this, args);
    };
  }
  const tick = (now) => {
    if (seen.last) seen.gaps.push(now - seen.last);
    seen.last = now;
    seen.frames += 1;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};

const READ = async () => {
  const seen = window.__seen;
  Object.assign(seen, { calls: 0, triangles: 0, frames: 0 });
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  const gaps = seen.gaps.slice().sort((a, b) => a - b);
  const flat = (v) => (Array.isArray(v) ? v.map((x) => (x && typeof x == "object" ? Object.values(x).join(":") : x)).join(" ") : v);
  const page = document.documentElement;
  const read = {
    state: Object.fromEntries(Object.entries(window.choi.state).map(([k, v]) => [k, flat(v)])),
    lost: window.choi.lost,
    scrolls: page.scrollHeight > innerHeight || page.scrollWidth > innerWidth || scrollY != 0 || scrollX != 0,
    calls: Math.round(seen.calls / Math.max(1, seen.frames)),
    triangles: Math.round(seen.triangles / Math.max(1, seen.frames)),
    frameMs: gaps.length ? Math.round(gaps[gaps.length >> 1]) : null,
  };
  seen.gaps = [];
  return read;
};

async function main() {
  if (!site || !out || !fs.existsSync(path.join(site, "choi"))) {
    console.error("usage: node tools/harness/small-games.js <built site> <folder for the pictures>");
    process.exit(2);
  }
  fs.mkdirSync(out, { recursive: true });
  const { GAMES } = await import(pathToFileURL(path.join(__dirname, "../../pages/choi/client/games.js")));
  if (!GAMES.length) {
    console.error("small games: pages/choi/client/games.js lists no game");
    process.exit(1);
  }
  const server = await serve(site);
  const browser = await chromium.launch({ args: ARGS });
  const began = Date.now();
  const say = (...words) => console.log(`${((Date.now() - began) / 1000).toFixed(1)}s`, ...words);
  const fail = (what) => {
    problems.push(what);
    say("PROBLEM", what);
  };

  for (const { id } of GAMES) {
    const file = path.join(__dirname, "small", `${id}.js`);
    if (!fs.existsSync(file)) {
      fail(`${id}: no pictures file tools/harness/small/${id}.js`);
      continue;
    }
    const open = async (width, height, query = {}) => {
      const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: width < 1000, deviceScaleFactor: 1.25, locale: "vi-VN" });
      const page = await context.newPage();
      let where = `${id} ${width}x${height}`;
      page.on("pageerror", (e) => fail(`${where}: page error: ${String(e).slice(0, 300)}`));
      page.on("console", (m) => m.type() == "error" && fail(`${where}: console error: ${m.text().slice(0, 300)}`));
      await page.addInitScript(COUNT);
      await page.goto(`${server.url}choi/${id}/?${new URLSearchParams({ seed: 7, ...query })}`);
      await page.waitForFunction(() => window.choi && window.__seen.frames > 4, null, { timeout: WAIT_MS });
      let middle = [width / 2, height * 0.7];
      const g = {
        page,
        change: (fn) => page.evaluate(`(${fn})(window.choi.state)`),
        until: (fn) => page.waitForFunction(`(${fn})(window.choi.state)`, null, { timeout: WAIT_MS, polling: 50 }),
        ticks: async (n) => {
          const to = (await page.evaluate(() => window.choi.state.tick)) + n;
          await page.waitForFunction((t) => window.choi.state.tick >= t || window.choi.state.ended, to, { timeout: WAIT_MS, polling: 50 });
        },
        wait: (ms) => page.waitForTimeout(ms),
        async size(wide, tall) {
          [width, height] = [wide, tall];
          where = `${id} ${width}x${height}`;
          middle = [width / 2, height * 0.7];
          await page.setViewportSize({ width, height });
        },
        freeze: (still) => page.evaluate((v) => { window.choi.frozen = v; }, still),
        down: async () => {
          await page.mouse.move(...middle);
          await page.mouse.down();
        },
        up: () => page.mouse.up(),
        async shot(name) {
          const read = await page.evaluate(READ);
          await page.screenshot({ path: path.join(out, `${id}-${name}-${width}x${height}.png`) });
          say(`${id}-${name}-${width}x${height}`, `${read.calls} draw calls, ${read.triangles} triangles, ${read.frameMs} ms a frame`, JSON.stringify(read.state));
          if (read.lost) fail(`${where}, ${name}: the lost-picture panel is up`);
          if (!read.calls || !read.triangles) fail(`${where}, ${name}: nothing was drawn`);
          if (read.scrolls) fail(`${where}, ${name}: the page scrolls`);
        },
        async start() {
          await g.down();
          await g.up();
          const started = await page.waitForFunction(() => window.choi.started, null, { timeout: 10000 }).then(() => true, () => false);
          if (!started) fail(`${where}: the game did not start at the first tap`);
          await g.ticks(2);
        },
        close: () => context.close(),
      };
      return g;
    };
    try {
      const first = await open(390, 844);
      await first.shot("1-before-the-first-tap");
      await first.start();
      await require(file)(first, open);
      await first.close();
    } catch (e) {
      fail(`${id}: ${String(e.message || e).split("\n")[0].slice(0, 300)}`);
    }
  }
  await browser.close();
  await server.close();
  fs.writeFileSync(path.join(out, "problems.txt"), problems.join("\n") + (problems.length ? "\n" : ""));
  console.log(problems.length ? `small games: ${problems.length} problem${problems.length == 1 ? "" : "s"}` : "small games: every page started at the first tap, drew without an error and did not scroll");
  process.exit(problems.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
