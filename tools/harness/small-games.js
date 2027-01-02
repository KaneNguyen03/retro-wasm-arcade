"use strict";
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const { chromium } = require("playwright");
const { serve } = require("./lib/server");
const { cover, preview } = require("./lib/cover");
const { ONE, readPart, share } = require("./lib/parts");
const { headersOf } = require("./lib/headers");
const { DRAWING } = require("./lib/drawing");

const [site, out] = process.argv.slice(2, 4).map((p) => path.resolve(p || ""));
const [flag, which, ...more] = process.argv.slice(4);
const part = flag === undefined ? ONE : flag === "--part" && !more.length ? readPart(which) : null;
const ARGS = (process.env.HARNESS_CHROMIUM_ARGS ?? "--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader").split(/\s+/).filter(Boolean);
const WAIT_MS = 120000;
const problems = [];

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
    sized: [...document.querySelectorAll("canvas")].some((c) => c.getBoundingClientRect().width > 1 && c.getBoundingClientRect().height > 1),
    veiled: [...document.querySelectorAll("#flash")].some((f) => Number(getComputedStyle(f).opacity) > 0.02),
    scrolls: page.scrollHeight > page.clientHeight || page.scrollWidth > page.clientWidth || scrollY != 0 || scrollX != 0,
    calls: Math.round(seen.calls / Math.max(1, seen.frames)),
    triangles: Math.round(seen.triangles / Math.max(1, seen.frames)),
    frameMs: gaps.length ? Math.round(gaps[gaps.length >> 1]) : null,
  };
  seen.gaps = [];
  return read;
};

const DAY = 20820, DAY_MS = 86400000, NOON_MS = 5 * 3600000;
const KEPT = "retro-wasm-arcade:choi.";
const STAND = (now) => { Date.now = () => now; };
const noon = (day) => day * DAY_MS + NOON_MS;
const client = (file) => import(pathToFileURL(path.join(__dirname, "../../pages/choi/client", file)));

const WIDE = () => document.documentElement.scrollWidth - document.documentElement.clientWidth;

const SPARE_PX = 4;
const TIGHT = () => [...document.querySelectorAll("a")].map((a) => {
  const box = a.getBoundingClientRect(), left = box.left + a.clientLeft, top = box.top + a.clientTop, rects = [];
  const texts = document.createTreeWalker(a, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const range = document.createRange();
    range.selectNodeContents(texts.currentNode);
    rects.push(...range.getClientRects());
  }
  const spare = Math.min(...rects.flatMap((r) => [r.left - left, r.top - top, left + a.clientWidth - r.right, top + a.clientHeight - r.bottom]));
  return { link: a.textContent.slice(0, 30), spare: Math.round(spare * 10) / 10, lobby: a.className == "lobby" };
});

async function homePage(browser, base, out, fail, say) {
  const { gameOfDay } = await client("daily.js"), { GAMES } = await client("games.js"), { TEXT } = await client("text.js");
  const listed = GAMES.filter((game) => game.listed), due = listed.find((game) => game.id == gameOfDay(listed.map((one) => one.id), DAY));
  const still = await browser.newContext({ viewport: { width: 390, height: 844 }, javaScriptEnabled: false }), plain = await still.newPage();
  await plain.goto(`${base}choi/`, { timeout: WAIT_MS, waitUntil: "load" });
  if (!(await plain.$("#today-round")) || !(await plain.isVisible(".tile"))) fail("the home page without a script: no band in its HTML or no tile on show, so the check of the band says nothing");
  if (await plain.isVisible("#today-round")) fail("the home page without a script shows the empty band of today");
  await still.close();
  for (const lang of ["vi", "en"]) {
    for (const [width, height] of [[390, 844], [360, 640], [844, 390], [1280, 800]]) {
      const where = `the home page ${lang} ${width}x${height}`;
      const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: width < 1000, deviceScaleFactor: 1, locale: "vi-VN" });
      const page = await context.newPage();
      page.on("pageerror", (e) => fail(`${where}: page error: ${String(e).slice(0, 300)}`));
      page.on("console", (m) => m.type() == "error" && fail(`${where}: console error: ${m.text().slice(0, 300)}`));
      await page.addInitScript(STAND, noon(DAY));
      if (width == 390) await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [`${KEPT}${due.id}.ngay`, JSON.stringify({ v: 1, day: DAY, best: 42 })]);
      await page.goto(`${base}choi/${lang == "en" ? "?lang=en" : ""}`, { timeout: WAIT_MS, waitUntil: "domcontentloaded" });
      await page.evaluate(async () => {
        for (let y = 0; y < document.body.scrollHeight; y += innerHeight / 2) {
          scrollTo(0, y);
          await new Promise((done) => setTimeout(done, 60));
        }
        scrollTo(0, 0);
      });
      const loaded = await page.waitForFunction(() => document.images.length > 0 && [...document.images].every((i) => i.complete && i.naturalWidth == 480 && i.naturalHeight == 480), null, { timeout: 30000 }).then(() => true, () => false);
      const seen = await page.evaluate(() => ({
        covers: [...document.images].map((i) => `${i.getAttribute("src")}:${i.naturalWidth}`),
        lang: document.documentElement.lang,
        names: [...document.querySelectorAll(".tile .name")].map((n) => n.textContent),
        low: [...document.querySelectorAll("a")].filter((a) => a.getBoundingClientRect().height < 44).map((a) => a.textContent.slice(0, 30)),
        links: [...document.querySelectorAll("a")].map((a) => a.href),
      }));
      seen.wide = await page.evaluate(WIDE);
      const band = await page.evaluate((names) => {
        const one = document.querySelector("#today-round"), name = one.querySelector(".name"), line = one.querySelector(".line");
        const shown = { name: name.textContent, line: line.textContent, href: one.getAttribute("href"), cover: one.querySelector("img").getAttribute("src") }, tall = one.getBoundingClientRect().height, heights = {};
        for (const text of ["", ...names]) {
          name.textContent = text;
          line.textContent = text && shown.line;
          const room = one.querySelector(".text");
          heights[text] = room.scrollHeight > room.clientHeight || name.scrollWidth > name.clientWidth ? "cut off" : one.getBoundingClientRect().height;
        }
        name.textContent = shown.name;
        line.textContent = shown.line;
        return { shown, tall, moved: Object.entries(heights).filter(([, height]) => height != tall) };
      }, listed.map((game) => game[lang]));
      const wanted = { name: due[lang], line: width == 390 ? TEXT[lang].gotToday.replace("{}", 42) : TEXT[lang].forAll, href: `${due.id}/?ngay${lang == "en" ? "&lang=en" : ""}`, cover: `covers/${due.id}.webp` };
      if (JSON.stringify(band.shown) != JSON.stringify(wanted)) fail(`${where}: the band of today shows ${JSON.stringify(band.shown)}, not ${JSON.stringify(wanted)}`);
      if (band.moved.length) fail(`${where}: the band of today, ${band.tall} px high, changes its size or cuts a name: ${band.moved.map(([name, height]) => `"${name}" ${height}`).join(", ")}`);
      await page.evaluate(() => {
        document.body.appendChild(Object.assign(document.createElement("div"), { id: "proof" })).style.cssText = `width: ${document.documentElement.clientWidth + 500}px; height: 1px`;
      });
      const noticed = await page.evaluate(WIDE);
      await page.evaluate(() => document.querySelector("#proof").remove());
      if (noticed < 500) fail(`${where}: the check would not notice a page that scrolls sideways (a bar 500 px too wide measured ${noticed})`);
      for (const { link, spare } of await page.evaluate(TIGHT)) if (!(spare >= SPARE_PX && spare < 1000)) fail(`${where}: the text of "${link}" has ${spare} px to spare in its box, under ${SPARE_PX}`);
      const narrow = async (style) => {
        const tag = await page.addStyleTag({ content: `.tiles .more a.lobby { width: 160px; ${style} }` });
        const { spare } = (await page.evaluate(TIGHT)).find((a) => a.lobby);
        await tag.evaluate((node) => node.remove());
        return spare;
      };
      const roomy = await narrow(""), old = await narrow("padding: 0 16px; line-height: 1.35");
      say(`${where}: the lobby link at 160 px wide has ${roomy} px to spare, ${old} without its room above and below`);
      if (!(roomy >= SPARE_PX)) fail(`${where}: the lobby link does not grow with its text (${roomy} px to spare at 160 px wide)`);
      if (!(old < SPARE_PX)) fail(`${where}: the check would not notice a link that is too tight for its text (${old} px to spare)`);
      if (!loaded) fail(`${where}: a cover did not load (${seen.covers.join(" ")})`);
      if (seen.wide > 0) fail(`${where}: the page scrolls sideways by ${seen.wide} px`);
      if (seen.lang != lang) fail(`${where}: the page is in ${seen.lang}`);
      if (seen.low.length) fail(`${where}: a link lower than 44 px: ${seen.low.join(", ")}`);
      for (const link of seen.links.filter((l) => new URL(l).pathname.startsWith("/choi/"))) {
        const status = await fetch(link).then((answer) => answer.status, () => 0);
        if (status != 200) fail(`${where}: ${link} answers ${status}`);
      }
      await page.screenshot({ path: path.join(out, `home-${lang}-${width}x${height}.png`), fullPage: true });
      say(`home-${lang}-${width}x${height}: ${seen.names.length} tiles, first "${seen.names[0]}"`);
      if (width == 390) {
        await page.click(".tile");
        const there = await page.waitForFunction(() => location.pathname.split("/").filter(Boolean).length == 2 && document.querySelector("#pause"), null, { timeout: WAIT_MS }).then(() => true, () => false);
        if (!there) fail(`${where}: the first tile did not open its game (${page.url()})`);
        await page.click("#top a");
        const back = await page.waitForFunction((want) => location.pathname == "/choi/" && document.documentElement.lang == want && document.querySelector(".tile"), lang, { timeout: WAIT_MS }).then(() => true, () => false);
        if (!back) fail(`${where}: the way back from the game did not return (${page.url()})`);
      }
      await context.close();
    }
  }
}

async function linkPreview(browser, covers, out, id, say) {
  const page = await browser.newPage();
  const { bytes, quality } = await preview(page, covers, out, id);
  await page.close();
  say(`${id}: link preview of ${bytes} bytes at quality ${quality}, from ${covers.map((file) => path.relative(process.cwd(), file)).join(", ")}`);
}

async function committedPreviews(browser, out, say) {
  const { TILES } = await import(pathToFileURL(path.join(__dirname, "../../pages/choi/client/tiles.js")));
  const { previews } = JSON.parse(fs.readFileSync(path.join(__dirname, "../../pages/choi/previews/manifest.json"), "utf8"));
  const pictures = [...TILES.filter((tile) => tile.small).map(({ id }) => [id, [id]]), ["choi", previews.find((p) => p.game == "choi").covers]];
  for (const [id, covers] of pictures) await linkPreview(browser, covers.map((name) => path.join(site, "choi/covers", `${name}.webp`)), path.join(out, "committed"), id, say);
}

async function sharedFile(browser, server, ids, out, fail, say) {
  const { WORDS } = await client("words.js");
  const look = { viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1, locale: "vi-VN" };
  const asked = () => server.requests.filter((r) => /^\/choi\/shared-[^/]+$/.test(r.path)).map((r) => `${r.path} ${r.status}`);
  const undrawn = async () => {
    const context = await browser.newContext(look);
    await context.addInitScript({ content: `(${DRAWING})(); window.__seen.draw(false);` });
    return context;
  };
  const context = await undrawn(), counts = [];
  for (const id of [ids[0], ids[1] ?? ids[0]]) {
    const before = asked().length, page = await context.newPage();
    await page.goto(`${server.url}choi/${id}/`, { timeout: WAIT_MS, waitUntil: "load" });
    await page.waitForSelector("#pause", { timeout: WAIT_MS });
    if (await page.$("#unloaded")) fail(`${id}: the panel for a game that did not load is up in a game that did`);
    counts.push(asked().slice(before));
    await page.close();
  }
  await context.close();
  say(`the shared file: ${counts[0].join(", ")} for the first game, ${counts[1].join(", ") || "no request"} for the second`);
  if (counts[0].length != 1 || !counts[0][0].endsWith(" 200")) fail(`the first game asked for the shared file ${counts[0].length} times (${counts[0].join(", ")})`);
  if (counts[1].length) fail(`the second game asked the server for the shared file again (${counts[1].join(", ")})`);

  const lost = [
    ["vi", "no network", (route) => route.abort()],
    ["en", "a 404 page", (route) => route.fulfill({ status: 404, contentType: "text/html", body: "<!doctype html>" })],
  ];
  for (const [lang, what, answer] of lost) {
    const where = `the shared file blocked (${what}, ${lang})`, closed = await undrawn(), page = await closed.newPage();
    page.on("dialog", (dialog) => {
      fail(`${where}: a native dialog`);
      dialog.dismiss();
    });
    let blocked = 0;
    await page.route("**/choi/shared-*", (route) => {
      blocked += 1;
      return answer(route);
    });
    await page.goto(`${server.url}choi/${ids[0]}/?lang=${lang}`, { timeout: WAIT_MS, waitUntil: "load" });
    await page.waitForSelector("#unloaded button", { state: "visible", timeout: 5000 }).catch(() => fail(`${where}: no panel`));
    const seen = await page.evaluate(() => ({
      lang: document.documentElement.lang,
      line: document.querySelector("#unloaded p")?.textContent,
      button: document.querySelector("#unloaded button")?.textContent,
      low: [...document.querySelectorAll("#unloaded button, #unloaded a")].filter((one) => one.getBoundingClientRect().height < 44).length,
    }));
    if (!blocked) fail(`${where}: the page never asked for the shared file, so nothing was blocked`);
    if (seen.lang != lang || seen.line !== WORDS[lang].unloaded || seen.button !== WORDS[lang].reload || seen.low) fail(`${where}: the panel shows ${JSON.stringify(seen)}`);
    await page.screenshot({ path: path.join(out, `unloaded-${lang}-360x640.png`) });
    await page.unroute("**/choi/shared-*");
    await page.click("#unloaded button");
    const again = await page.waitForFunction(() => document.querySelector("#pause") && !document.querySelector("#unloaded"), null, { timeout: WAIT_MS }).then(() => true, () => false);
    if (!again) fail(`${where}: the press on "${seen.button}" did not load the game`);
    say(`${where}: "${seen.line}", and the press ${again ? "loaded the game" : "did nothing"}`);
    await closed.close();
  }

  const where = "the shared file held back", held = await undrawn(), page = await held.newPage();
  await page.addInitScript(() => {
    const later = window.setTimeout;
    window.setTimeout = (run, ms, ...more) => later(run, ms == 15000 ? 300 : ms, ...more);
  });
  let letGo = null;
  const gate = new Promise((done) => (letGo = done));
  await page.route("**/choi/shared-*", (route) => gate.then(() => route.continue()));
  await page.goto(`${server.url}choi/${ids[0]}/`, { timeout: WAIT_MS, waitUntil: "commit" });
  const slow = await page.waitForFunction((line) => document.querySelector("#unloaded p")?.textContent == line, WORDS.vi.slow, { timeout: 5000 }).then(() => true, () => false);
  if (!slow) fail(`${where}: the panel does not say "${WORDS.vi.slow}"`);
  await page.screenshot({ path: path.join(out, "unloaded-slow-vi-360x640.png") });
  letGo();
  const came = await page.waitForFunction(() => document.querySelector("#pause") && !document.querySelector("#unloaded"), null, { timeout: WAIT_MS }).then(() => true, () => false);
  if (!came) fail(`${where}: the game came and the panel stayed, or the game did not come`);
  say(`${where}: the panel ${slow ? "says that the network is slow" : "is missing"}, and ${came ? "goes when the game comes" : "stays"}`);
  await held.close();
}

async function played(id, game, open, fail, say) {
  const scored = game.best !== false;
  if (scored && !Number.isInteger(game.score)) return fail(`${id}: tools/harness/small/${id}.js gives neither score (the place of the score row on the results card, counted from 0) nor best: false`);
  const tick = (g) => g.page.evaluate(() => window.choi.state.tick);
  const stands = async (g, what) => {
    const before = await tick(g);
    await g.wait(700);
    if ((await tick(g)) != before || !(await g.page.evaluate(() => window.choi.paused))) fail(`${id}: ${what}, and the rules ran on`);
  };
  const goes = async (g, what) => {
    const stood = JSON.stringify(await g.change(game.still));
    await g.page.click("#go");
    const before = await tick(g);
    await g.page.waitForFunction((t) => window.choi.state.tick > t + 5, before, { timeout: 20000 }).catch(() => fail(`${id}: after ${what}, "go on" did not go on`));
    if (await g.page.evaluate(() => window.choi.paused)) fail(`${id}: after ${what}, the pause panel stayed`);
    const now = JSON.stringify(await g.change(game.still));
    if (now != stood) fail(`${id}: after ${what}, the press on "go on" changed the round from ${stood} to ${now}`);
  };

  const run = await open(360, 640);
  const fresh = async () => {
    await run.again();
    await run.start();
  };
  await run.start();
  await run.page.click("#pause");
  await stands(run, "the pause button was pressed");
  await goes(run, "the pause button");
  await fresh();
  await run.page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
    Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await stands(run, "the tab was hidden and shown again");
  await goes(run, "a hidden tab");
  await fresh();
  await run.page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await stands(run, "the window lost focus");
  await run.page.keyboard.press("Escape");
  if (await run.page.evaluate(() => window.choi.paused)) fail(`${id}: Escape did not close the pause panel`);

  await fresh();
  const begun = await run.page.evaluate(() => window.choi.state), from = JSON.stringify(await run.change(game.still));
  if (game.far(begun)) fail(`${id}: far() of tools/harness/small/${id}.js is true right after the start, so it says nothing about the scripted run`);
  const paused = (want) => run.page.waitForFunction((v) => window.choi.paused == v, want, { timeout: 20000 }).then(() => true, () => false);
  const onward = async (what) => {
    const before = await tick(run);
    await run.page.waitForFunction((t) => window.choi.state.tick > t + 5, before, { timeout: 20000 }).catch(() => fail(`${id}: in the scripted run, after ${what}, the rules did not go on`));
  };
  await run.page.evaluate(() => window.dispatchEvent(new Event("blur")));
  if (!(await paused(true))) fail(`${id}: in the scripted run, a lost focus did not pause`);
  await run.page.keyboard.press("Escape");
  if (!(await paused(false))) fail(`${id}: in the scripted run, Escape did not close the pause panel`);
  await onward("a lost focus and Escape");
  await run.page.click("#pause");
  if (!(await paused(true))) fail(`${id}: in the scripted run, the pause button did not pause`);
  await run.page.click("#go");
  if (!(await paused(false))) fail(`${id}: in the scripted run, "go on" did not close the pause panel`);
  await onward('the pause button and "go on"');
  await run.draw(false);
  await game.play(run);
  const end = await run.page.evaluate(() => window.choi.state);
  if (JSON.stringify(await run.change(game.still)) == from) fail(`${id}: still() of tools/harness/small/${id}.js gives ${from} at the start of the scripted run and at its end, so "go on" is held to nothing`);
  const shown = await run.card(), rows = game.card(end).map(String), best = scored ? Number(shown.pop()) : 0;
  say(`${id}: the scripted run ended ${end.ended} with ${rows.join(", ")} on its card after ${end.tick} ticks, ${await run.page.evaluate(() => window.__seen.spared)} draw calls not carried out`);
  if (!end.ended || !game.far(end)) fail(`${id}: the scripted run, played on after a lost focus and a pause, ended ${end.ended || "never"} with ${rows.join(", ")}: it did not get as far as a played round`);
  if (String(shown) != String(rows)) fail(`${id}: the results card shows ${shown.join(", ")}, the run ended with ${rows.join(", ")}`);
  if (best != 0 || (await run.kept(id)) !== null) fail(`${id}: a run opened with seed was kept as a best score (${best}, ${await run.kept(id)})`);
  await run.close();

  const wide = await open(844, 390);
  await wide.start();
  await game.checks?.(wide, (what) => fail(`${id}: ${what}`), async (...asked) => {
    const other = await open(...asked);
    await Promise.all([wide, other].map((g) => g.draw(false)));
    return other;
  });
  await wide.page.keyboard.down("Space");
  await wide.draw(false);
  await game.lose(wide);
  const guarded = await wide.page.evaluate(async (limit) => {
    for (const began = performance.now(); document.querySelector("#card").hidden;) {
      if (performance.now() - began > limit) throw new Error("the results card did not open");
      await new Promise((done) => requestAnimationFrame(done));
    }
    const key = new KeyboardEvent("keydown", { code: "Space", bubbles: true, cancelable: true });
    document.querySelector("#again").dispatchEvent(key);
    return key.defaultPrevented;
  }, WAIT_MS);
  if (!guarded) fail(`${id}: a fresh press of Space just after the results card opened would press its button`);
  await wide.wait(300);
  await wide.page.keyboard.down("Space");
  await wide.page.keyboard.up("Space");
  await wide.wait(600);
  if (!(await wide.page.isVisible("#card"))) fail(`${id}: letting go of Space after the end closed the results card`);
  await wide.page.click("#pause");
  await wide.shown("#panel").catch(() => fail(`${id}: the pause button did not open the panel under the results card`));
  await wide.page.click("#go");
  if (!(await wide.page.isVisible("#card")) || (await wide.page.isVisible("#panel"))) fail(`${id}: "go on" did not return to the results card`);
  await wide.close();

  const HUB = "retro-wasm-arcade:net.account", PLANTED = '{"planted":true}';
  const plain = await open(360, 640, {}, false);
  await plain.page.evaluate(([key, value]) => localStorage.setItem(key, value), [HUB, PLANTED]);
  await plain.page.click("#pause");
  await plain.shown("#panel").catch(() => fail(`${id}: the pause button did not open the panel before the first press`));
  await plain.page.click("#go");
  const blind = async () => {
    await plain.start();
    await plain.wait(300);
    await plain.draw(false);
    await game.free(plain);
    const shown = await plain.card();
    await plain.up();
    return shown;
  };
  const rows1 = await blind(), shownBest = Number(rows1.pop()), first = Number(rows1[game.score]);
  const stored = JSON.parse((await plain.kept(id)) ?? "{}").best;
  if (!scored) {
    if ((await plain.kept(id)) !== null || (await plain.page.isVisible("#card .fresh"))) fail(`${id}: a game without a best score kept or marked one (${await plain.kept(id)})`);
    await plain.again();
  } else {
    say(`${id}: a run without seed scored ${first}, stored ${stored}`);
    if (!(first > 0) || stored !== first || shownBest !== first) fail(`${id}: a run without seed scored ${first}, stored ${stored} and shows ${shownBest} as its best`);
    if (!(await plain.page.isVisible("#card .fresh"))) fail(`${id}: the first best score is not marked as new`);
    await plain.size(844, 390);
    await plain.draw(true);
    await plain.wait(600);
    await plain.look("15-new-best", { path: path.join(out, `${id}-15-new-best-844x390.png`) });
    const cut = await plain.page.evaluate(() => {
      const again = document.querySelector("#again").getBoundingClientRect(), mark = document.querySelector("#card .fresh").getBoundingClientRect();
      return again.bottom > innerHeight || again.right > innerWidth || mark.top < 0;
    });
    if (cut) fail(`${id}: the results card with a new best does not fit a window of 844 by 390`);
    await plain.size(360, 640);
    await plain.page.evaluate((key) => localStorage.setItem(key, JSON.stringify({ v: 1, best: 5000 })), `retro-wasm-arcade:choi.${id}`);
    await plain.again();
    const rows2 = await blind(), best2 = Number(rows2.pop()), second = Number(rows2[game.score]), kept2 = JSON.parse((await plain.kept(id)) ?? "{}").best;
    if (best2 !== 5000 || kept2 !== 5000 || !(second < 5000)) fail(`${id}: after a reload the card shows best ${best2} for a stored 5000 and a run of ${second}, and ${kept2} is stored after the run`);
    if (await plain.page.isVisible("#card .fresh")) fail(`${id}: a run under a stored best of 5000 is marked as new`);
    await plain.again();
  }
  await plain.start();
  await plain.wait(300);
  await plain.page.click("#pause");
  await plain.shown("#panel");
  await plain.page.click("#sound");
  const off = JSON.parse((await plain.kept("sound")) ?? "{}").on;
  await plain.again();
  await plain.start();
  await plain.wait(300);
  await plain.page.click("#pause");
  await plain.shown("#panel");
  const pressed = await plain.page.getAttribute("#sound", "aria-pressed");
  if (off !== false || pressed != "false") fail(`${id}: the sound switch was not remembered (stored ${off}, shown ${pressed})`);
  const shelf = await plain.page.evaluate(() => Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)])));
  if (shelf[HUB] !== PLANTED) fail(`${id}: the hub's account key was changed to ${shelf[HUB]}`);
  const strange = Object.keys(shelf).filter((key) => ![HUB, `retro-wasm-arcade:choi.${id}`, "retro-wasm-arcade:choi.sound"].includes(key));
  if (strange.length) fail(`${id}: the game keeps ${strange.join(", ")}`);
  await plain.close();
}

const FULL_CARD = () => {
  const rows = document.querySelector("#card-rows"), slip = document.querySelector("#card > div");
  for (const mark of document.querySelectorAll("#card-marks, #card-marks p, #dare")) mark.hidden = false;
  while (rows.children.length < 10) rows.prepend(...[...rows.children].slice(0, 2).map((one) => one.cloneNode(true)));
  const inside = (one) => {
    const { left, top, right, bottom } = one.getBoundingClientRect();
    return left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight && one.scrollWidth <= one.clientWidth;
  };
  const box = (one) => one.getBoundingClientRect(), [again, dare] = ["#again", "#dare"].map((name) => box(document.querySelector(name))), marks = [...document.querySelectorAll("#card-marks p")].map(box);
  return {
    out: [slip, ...slip.querySelectorAll("h2, p, dt, dd, button")].filter((one) => !inside(one)).map((one) => one.id || one.textContent),
    rows: rows.children.length / 2,
    low: Math.min(again.height, dare.height),
    beside: again.top == dare.top && again.right <= dare.left,
    below: again.bottom <= dare.top,
    oneLine: marks.length == 2 && marks[0].top == marks[1].top,
  };
};

async function daily(id, game, open, origin, out, fail, say) {
  if (game.best === false) return;
  const { WORDS } = await client("words.js"), { roundOfDay } = await client("daily.js");
  const round = async (g, lang, news, name) => {
    const before = await g.page.evaluate(() => ({ chips: [...document.querySelectorAll("#words p")].map((p) => p.textContent), pick: !!document.querySelector("#pick"), hook: "choi" in window }));
    if (!before.chips.includes(news) || before.pick || before.hook) fail(`${id}: a set round shows ${JSON.stringify(before)} before its start, not "${news}"`);
    await g.size(360, 640);
    await g.wait(600);
    await g.look(name, { path: path.join(out, `${id}-${name}-360x640.png`) });
    await g.size(390, 844);
    await g.start();
    await g.wait(300);
    await g.draw(false);
    const ended = await game.free(g).then(() => true, (e) => say(`${id}: a set round in ${lang}: ${String(e.message || e).split("\n")[0]}`));
    if (!ended) return null;
    const values = await g.card();
    await g.up();
    const names = await g.page.$$eval("#card dt", (all) => all.map((one) => one.textContent));
    return { score: Number(values[game.score]), extra: [names.at(-2), Number(values.at(-2))], best: [names.at(-1), Number(values.at(-1))] };
  };
  const pictures = async (g, name) => {
    await g.wait(600);
    await g.draw(true);
    for (const [width, height] of [[390, 844], [360, 640], [844, 390]]) {
      await g.size(width, height);
      await g.wait(600);
      await g.look(name, { path: path.join(out, `${id}-${name}-${width}x${height}.png`) });
    }
    for (const [width, height] of [[360, 640], [844, 390]]) {
      await g.size(width, height);
      await g.wait(300);
      const card = await g.page.evaluate(FULL_CARD), side = width > height;
      await g.look(`${name}-full`, { path: path.join(out, `${id}-${name}-full-${width}x${height}.png`) });
      if (card.out.length || card.rows != 5 || card.low < 44 || !(side ? card.beside && card.oneLine : card.below)) fail(`${id}: ${name}: the card with five rows and both badges at ${width}x${height}: ${JSON.stringify(card)}`);
    }
  };

  let first = null, seen = null, day = DAY;
  for (; day < DAY + 3; day++) {
    first = await open(390, 844, { ngay: "" }, false, day);
    seen = await round(first, "vi", WORDS.vi.ofDay, "17-today-start");
    if (seen?.score > 0) break;
    await first.close();
  }
  if (!(seen?.score > 0)) return fail(`${id}: the scripted round scored nothing in the rounds of three days`);
  const { score } = seen, { seed, round: number } = roundOfDay(id, day), kept = [await first.kept(`${id}.ngay`), await first.kept(id)].map((one) => JSON.parse(one ?? "null"));
  if (String(seen.extra) != String([WORDS.vi.today, score]) || String(seen.best) != String([WORDS.vi.best, score])) fail(`${id}: today's round of ${score} ends its card with ${seen.extra}, ${seen.best}`);
  if (kept[0]?.v !== 1 || kept[0].day !== day || kept[0].best !== score || kept[1]?.best !== score) fail(`${id}: today's round of ${score} on day ${day} is kept as ${JSON.stringify(kept)}`);
  await first.wait(600);
  await first.page.click("#dare");
  await first.page.waitForFunction((word) => document.querySelector("#dare").textContent == word, WORDS.vi.copied, { timeout: 10000 }).catch(() => fail(`${id}: the press on "${WORDS.vi.dare}" did not say "${WORDS.vi.copied}"`));
  const link = await first.page.evaluate(() => navigator.clipboard.readText()), want = `${origin}choi/${id}/?thach=${seed}.${number}.${score}`;
  if (link !== want) return fail(`${id}: the copied link is ${link}, not ${want}`);
  await pictures(first, "17-today");
  await first.close();

  const second = await open(390, 844, { ...Object.fromEntries(new URL(link).searchParams), lang: "en" }, false, day);
  const answer = await round(second, "en", WORDS.en.dared.replace("{score}", score), "18-challenge-start");
  if (!answer) return fail(`${id}: the round of the copied link did not end`);
  const won = await second.page.isVisible("#card-won");
  say(`${id}: today's round of day ${day} scored ${score}, the round of its link ${answer.score}, ${won ? "with" : "without"} the badge`);
  if (String(answer.extra) != String([WORDS.en.toBeat, score])) fail(`${id}: the card of the challenge shows ${answer.extra}, not the ${score} to beat`);
  if (won != answer.score > score) fail(`${id}: a round of ${answer.score} against ${score} is ${won ? "" : "not "}marked as won`);
  await pictures(second, "18-challenge");
  const focused = () => second.page.evaluate(() => document.activeElement.id);
  await second.page.focus("#again");
  await second.page.click("#card-rows");
  if ((await focused()) != "again" || !(await second.page.isVisible("#card"))) fail(`${id}: a press on the card beside its buttons took the focus to "${await focused()}" or closed the card`);
  if (answer.score > 0) {
    await second.page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error("refused")); });
    await second.page.click("#dare");
    await second.shown("#dare-link").catch(() => fail(`${id}: no field with the link when the clipboard refuses`));
    const marked = () => second.page.$eval("#dare-link", (one) => document.activeElement == one && one.selectionStart == 0 && one.selectionEnd == one.value.length);
    if (!(await marked())) fail(`${id}: the link in the field is not selected when it appears`);
    await second.page.click("#card-rows");
    if (!(await marked())) fail(`${id}: a press on the card beside the field took the selection away`);
    await second.page.click("#dare-link");
    const field = await second.page.$eval("#dare-link", (one) => {
      const look = getComputedStyle(one);
      one.select();
      return { high: one.getBoundingClientRect().height >= 44, size: parseFloat(look.fontSize) >= 16, selects: look.userSelect, chosen: one.selectionEnd - one.selectionStart == one.value.length, link: one.value };
    });
    if (!field.high || !field.size || field.selects != "text" || !field.chosen || !field.link.endsWith(`.${answer.score}&lang=en`) || !(await second.page.isVisible("#card"))) fail(`${id}: the field with the link: ${JSON.stringify(field)}, or a tap on it closed the card`);
    await second.look("19-link-field", { path: path.join(out, `${id}-19-link-field-844x390.png`) });
  }
  await second.close();
}

async function paired(id, open, fail, say) {
  for (const [width, height] of [[390, 844], [844, 390]]) {
    const where = `${id}: in a round for two at ${width}x${height}`;
    let g = null;
    const begin = async () => {
      await g?.close();
      g = await open(width, height);
      if ((await g.page.$$("#pick button")).length != 2) return false;
      await g.page.click("#pick button:nth-child(2)");
      await g.ticks(3);
      await g.draw(false);
      return true;
    };
    const now = () => g.page.evaluate(() => window.choi && { tick: window.choi.state.tick, ended: window.choi.state.ended, paused: window.choi.paused }).catch(() => null);
    const runsOn = async (from) => {
      if (!(await g.page.waitForFunction((t) => window.choi?.state.tick > t + 5, from, { timeout: 20000 }).then(() => true, () => false))) return false;
      const { ended, paused } = (await now()) ?? { paused: true };
      return !ended && !paused;
    };
    if (!(await begin())) return g.close();
    if (await g.page.isVisible("#top a")) fail(`${where}, the link back is on show`);
    const reached = await g.page.evaluate(() => {
      const link = document.querySelector("#top a");
      link.focus();
      return document.activeElement == link;
    });
    if (reached) fail(`${where}, the link back takes the focus`);
    const spots = await g.page.$$eval("#top *", (all) => all.map((one) => {
      const { left, top, width, height } = one.getBoundingClientRect();
      return { name: `${one.tagName.toLowerCase()}${one.id && `#${one.id}`}${one.className && `.${one.className}`}`, x: left + width / 2, y: top + height / 2, size: width * height };
    }).filter((one) => one.size > 1));
    const pause = spots.find((one) => one.name == "button#pause");
    if (!pause || !spots.some((one) => one.name == "a")) fail(`${where}, the bar lost the place of its link or its button: ${spots.map((one) => one.name).join(", ")}`);
    for (const { name, x, y } of spots) {
      const before = await now();
      await g.page.touchscreen.tap(x, y);
      await g.wait(300);
      const after = await now();
      if (after && !after.paused && (await runsOn(before.tick))) continue;
      fail(`${where}, one tap on ${name} ${!after ? "left the page" : after.paused ? "paused the round" : "stopped the round"}`);
      await begin();
    }

    const fingers = await g.page.context().newCDPSession(g.page);
    await fingers.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: pause.x, y: pause.y }] });
    await g.page.waitForSelector("#panel", { state: "visible", timeout: 20000 }).catch(() => fail(`${where}, a finger held on the pause button did not open the panel`));
    await fingers.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await g.wait(300);
    if (!(await g.page.isVisible("#panel"))) {
      fail(`${where}, the panel did not stay when the finger left the pause button`);
      await g.page.keyboard.press("Escape");
    }
    if (!(await g.page.isVisible("#leave"))) fail(`${where}, the pause panel has no link back`);
    const stood = await now();
    await g.page.click("#go");
    if (!(await runsOn(stood.tick))) fail(`${where}, "go on" did not go on`);

    await g.page.click("#pause");
    if (!(await g.page.isVisible("#panel"))) fail(`${where}, one click of a mouse on the pause button did not open the panel`);
    else await g.page.click("#go");

    if (width < height) {
      await g.freeze(true);
      await g.draw(true);
      await fingers.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: pause.x, y: pause.y }] });
      const grows = await g.page.$eval("#pause", (button) => {
        const [fill] = button.getAnimations();
        fill?.pause();
        if (fill) fill.currentTime = 250;
        return !!fill;
      });
      if (!grows) fail(`${where}, the pause button does not show that it is held`);
      await g.shot("16-pause-held-by-two");
      await fingers.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: pause.x, y: height / 2 }] });
      await g.draw(false);
      await g.freeze(false);
      const slid = await runsOn((await now()).tick + 30);
      await fingers.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      if (!slid || !(await runsOn((await now()).tick))) fail(`${where}, a finger that slid off the pause button stopped the round`);
    }
    say(`${where}, ${spots.length} taps on the bar and a hold on the pause button`);
    await g.close();
  }
}

async function main() {
  if (!site || !out || !part || !fs.existsSync(path.join(site, "choi"))) {
    console.error("usage: node tools/harness/small-games.js <built site> <folder for the pictures> [--part <n>/<parts>]");
    process.exit(2);
  }
  fs.mkdirSync(out, { recursive: true });
  const { GAMES } = await client("games.js");
  if (!GAMES.length) {
    console.error("small games: pages/choi/client/games.js lists no game");
    process.exit(1);
  }
  const { games, home } = share(GAMES, part);
  console.log(`small games, part ${part.part}/${part.parts}: ${[...games.map((g) => g.id), ...(home ? ["the shared file", "the home page", "the link previews"] : [])].join(", ") || "no game in this part, nothing to check"}`);
  if (!games.length && !home) process.exit(0);
  const server = await serve(site, headersOf(fs.readFileSync(path.join(__dirname, "../../cloudflare/_headers"), "utf8")));
  const browser = await chromium.launch({ args: ARGS });
  const began = Date.now();
  const say = (...words) => console.log(`${((Date.now() - began) / 1000).toFixed(1)}s`, ...words);
  const fail = (what) => {
    problems.push(what);
    say("PROBLEM", what);
  };

  for (const { id } of games) {
    const file = path.join(__dirname, "small", `${id}.js`);
    if (!fs.existsSync(file)) {
      fail(`${id}: no pictures file tools/harness/small/${id}.js`);
      continue;
    }
    const opened = Date.now();
    const open = async (width, height, query = {}, seeded = true, day = 0) => {
      const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: width < 1000, deviceScaleFactor: 1, locale: "vi-VN" });
      const page = await context.newPage();
      let where = `${id} ${width}x${height}`;
      page.on("pageerror", (e) => fail(`${where}: page error: ${String(e).slice(0, 300)}`));
      page.on("console", (m) => m.type() == "error" && fail(`${where}: console error: ${m.text().slice(0, 300)}`));
      await page.addInitScript(DRAWING);
      if (day) {
        await page.addInitScript(STAND, noon(day));
        await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(server.url).origin });
      }
      const ready = () => page.waitForFunction((hooked) => (!hooked || window.choi) && document.querySelector("#pause") && window.__seen.frames > 4, seeded, { timeout: WAIT_MS });
      await page.goto(`${server.url}choi/${id}/?${new URLSearchParams(seeded ? { seed: 7, ...query } : query)}`, { timeout: WAIT_MS, waitUntil: "domcontentloaded" });
      await ready();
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
        draw: (on) => page.evaluate((v) => window.__seen.draw(v), on),
        async look(name, options) {
          if (await page.evaluate(() => window.__seen.off)) fail(`${where}, ${name}: drawing was still switched off when the picture was taken`);
          return page.screenshot(options);
        },
        async cover(cut = { x: 0, y: 0, side: 1 }) {
          const made = await cover(page, await g.look("the cover"), cut, out, id);
          say(`${id}: cover of ${made.bytes} bytes at quality ${made.quality}`);
          await linkPreview(browser, [made.file], out, id, say);
        },
        async again() {
          await page.reload({ timeout: WAIT_MS, waitUntil: "domcontentloaded" });
          await ready();
        },
        kept: (name) => page.evaluate((key) => localStorage.getItem(key), `retro-wasm-arcade:choi.${name}`),
        shown: (what) => page.waitForSelector(what, { state: "visible", timeout: WAIT_MS }),
        async card() {
          await g.shown("#card");
          return page.$$eval("#card dd", (all) => all.map((one) => one.textContent));
        },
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
          await g.look(name, { path: path.join(out, `${id}-${name}-${width}x${height}.png`) });
          say(`${id}-${name}-${width}x${height}`, `${read.calls} draw calls, ${read.triangles} triangles, ${read.frameMs} ms a frame`, JSON.stringify(read.state));
          if (read.lost) fail(`${where}, ${name}: the lost-picture panel is up`);
          if (!read.calls || !read.triangles) fail(`${where}, ${name}: nothing was drawn`);
          if (!read.sized) fail(`${where}, ${name}: the canvas has no size on the page`);
          if (read.veiled) fail(`${where}, ${name}: the flash between two noons is not clear`);
          if (read.scrolls) fail(`${where}, ${name}: the page scrolls`);
        },
        async start() {
          if (await page.isVisible("#pick button")) await page.click("#pick button");
          else {
            await g.down();
            await g.up();
          }
          if (!seeded) return;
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
      for (const [width, height] of [[360, 640], [844, 390]]) {
        const small = await open(width, height);
        await small.shot("1-before-the-first-tap");
        await small.close();
      }
      await first.start();
      const game = require(file);
      await Promise.all([game.pictures(first, open).then(() => first.close()), played(id, game, open, fail, say)]);
      await paired(id, open, fail, say);
      if (id == games[0].id) await daily(id, game, open, server.url, out, fail, say);
    } catch (e) {
      fail(`${id}: ${String(e.message || e).split("\n")[0].slice(0, 300)}`);
    }
    say(`${id}: checked in ${Math.round((Date.now() - opened) / 1000)} s`);
  }
  if (home) await sharedFile(browser, server, GAMES.map((g) => g.id), out, fail, say).catch((e) => fail(`the shared file: ${String(e.message || e).split("\n")[0].slice(0, 300)}`));
  if (home) await homePage(browser, server.url, out, fail, say).catch((e) => fail(`the home page: ${String(e.message || e).split("\n")[0].slice(0, 300)}`));
  if (home) await committedPreviews(browser, out, say).catch((e) => fail(`the link previews: ${String(e.message || e).split("\n")[0].slice(0, 300)}`));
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
