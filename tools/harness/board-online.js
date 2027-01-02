"use strict";
const path = require("path");
const wire = require("./lib/wire");
const { printRecord } = require("./lib/report");
const { SMALL_TARGETS } = require("./lib/webgl");

const MODE = "pho_nghe";
const MIN_TARGET = 44;
const WAIT = 45000;
const HOW = { vi: "Hết giờ ván chơi", en: "Time ran out" };

const DESKTOP = { name: "desktop", width: 1100, height: 700, dpr: 1, touch: false };
const PHONE = { name: "phone-portrait", width: 390, height: 844, dpr: 2, touch: true };
const LYING = { name: "phone-landscape", width: 844, height: 390, dpr: 2, touch: true };

module.exports = async function runBoard(browser, site, api, opts) {
  wire.scenario("board-online");
  const rec = { viewport: "desktop+phone", screen: "online-board", checks: [], shots: [], issues: [], notes: [], frames: 0, seconds: 0, frameMs: null };
  const started = Date.now();
  const check = (name, ok, detail = "") => rec.checks.push({ name, ok: Boolean(ok), detail: String(detail) });
  const players = [];

  const open = async (view, query, prepare = () => {}) => {
    const context = await browser.newContext({ viewport: { width: view.width, height: view.height }, deviceScaleFactor: view.dpr, hasTouch: view.touch, isMobile: view.touch });
    const page = await context.newPage();
    const p = { context, page, view, sent: [], refused: [] };
    players.push(p);
    prepare(p);
    page.on("pageerror", (e) => rec.issues.push({ kind: "page error", text: `${view.name}: ${e}` }));
    page.on("websocket", (ws) => {
      ws.on("framesent", (f) => {
        const m = JSON.parse(String(f.payload));
        if (m.t === "board") p.sent.push(m);
      });
      ws.on("framereceived", (f) => {
        const m = JSON.parse(String(f.payload));
        if (m.t === "refused") p.refused.push(m.reason);
        if (m.t === "state") p.state = m;
      });
    });
    await page.goto(`${site.url}${MODE}/?${new URLSearchParams({ api: api.url, motion: "less", speed: "4", ...query })}`);
    return p;
  };
  const shows = (p, view) => p.page.waitForFunction((name) => document.body.dataset.room === name, view, { timeout: WAIT });
  const press = (p, key) => p.page.click(`#room [data-k="${key}"]`, { timeout: WAIT });
  const named = async (p, name) => {
    await p.page.waitForSelector("#arcade-sheet input", { timeout: WAIT });
    await p.page.fill("#arcade-sheet input", name);
    await p.page.click("#arcade-sheet-ok");
  };
  const shot = async (p, label) => {
    const file = `${p.view.name}--online-board-${label}.png`;
    await p.page.screenshot({ path: path.join(opts.out, file), timeout: WAIT });
    rec.shots.push({ file, label: `${p.view.name}: board room, ${label}` });
  };
  const fits = async (p, what) => {
    const bad = await p.page.evaluate(SMALL_TARGETS, MIN_TARGET);
    check(`${p.view.name}, ${what}: every button is at least ${MIN_TARGET} px and inside the window`, bad.length === 0, bad.join(", "));
  };
  const painted = async (p, key) => {
    const top = await p.page.evaluate((k) => {
      const inert = [...document.querySelectorAll("[inert]")];
      for (const e of inert) e.inert = false;
      const button = document.querySelector(`#room [data-k="${k}"]`);
      button.scrollIntoView({ block: "nearest" });
      const box = button.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      for (const e of inert) e.inert = true;
      return button.contains(hit) ? "" : hit ? `${hit.tagName}#${hit.id || hit.parentElement?.id}` : "nothing";
    }, key);
    check(`${p.view.name}: the room's "${key}" button is on top of the page`, top === "", top);
  };
  const turnTo = (p, view) => p.page.setViewportSize({ width: view.width, height: view.height }).then(() => Object.assign(p, { view }));
  const answer = (p) =>
    p.page.evaluate(() => {
      const card = document.querySelector("#card");
      if (!card || card.hidden || card.classList.contains("watch")) return;
      const open = (e) => e && !e.disabled && e.getAttribute("aria-disabled") !== "true";
      const main = card.querySelector(".rows > button.main");
      if (open(main)) main.click();
      else [...card.querySelectorAll(".rows button")].filter(open).pop()?.click();
    });
  const ends = new Map();
  const ended = async (p) => {
    if (ends.has(p)) return;
    const end = await p.page.evaluate(() => (document.querySelector("#end").hidden ? null : { game: document.body.dataset.game, words: document.querySelector("#ew").textContent, next: document.querySelector("#enext").checkVisibility() ? document.querySelector("#enext").textContent : "" }));
    if (!end) return;
    ends.set(p, end);
    for (const view of p === players[0] ? [DESKTOP] : [PHONE, LYING]) {
      await turnTo(p, view);
      await fits(p, "end");
      await shot(p, "end");
    }
  };
  const play = async (done) => {
    for (const end = Date.now() + 120000; Date.now() < end; ) {
      if (await done()) return true;
      for (const p of players) if (!p.away && !ends.has(p)) await answer(p);
      await new Promise((r) => setTimeout(r, 200));
    }
    return false;
  };
  const ply = (p) => p.state?.hand?.ply ?? 0;

  try {
    const a = await open(DESKTOP, { lang: "vi", friends: "1" });
    await shows(a, "menu");
    await painted(a, "create");
    await press(a, "create");
    await named(a, "Lan");
    await shows(a, "wait");
    const code = (await a.page.textContent("#room .code")).trim();
    const link = new URL(await a.page.evaluate(() => window.arcadeTables.link()));
    check("the invite link opens the room's mode with its code", link.pathname === `/${MODE}/` && link.searchParams.get("room") === code, link.href);
    check("alone, START is off", await a.page.isDisabled('#room [data-k="start"]'));

    const b = await open(PHONE, { lang: "en", room: code.toLowerCase(), name: "Planted" }, (p) => {
      p.asked = [];
      p.page.on("request", (r) => { if (r.url().startsWith(api.url) && r.method() === "POST") p.asked.push(new URL(r.url()).pathname); });
    });
    const offered = async () => {
      await b.page.waitForSelector("#arcade-sheet input", { timeout: WAIT });
      return b.page.evaluate(() => [localStorage.getItem("retro-wasm-arcade:profile.nickname"), document.querySelector("#arcade-sheet input").value]);
    };
    const planted = await offered();
    check("a name in an invite link is not taken: the sheet asks, and nothing is saved or sent before OK", planted[0] === null && planted[1] !== "Planted" && b.asked.length === 0, `${planted.join(" / ")}; ${b.asked.join(", ") || "no request"}`);
    await b.page.evaluate((mode) => localStorage.setItem(`retro-wasm-arcade:${mode}.name`, "Typed"), MODE);
    const plain = new URL(b.page.url());
    plain.searchParams.delete("name");
    plain.searchParams.set("room", code);
    await b.page.goto(plain.href);
    const kept = await offered();
    check("on an invite link a name typed here before is only offered: nothing is saved as nickname or sent before OK", kept[0] === null && kept[1] === "Typed" && b.asked.length === 0, `${kept.join(" / ")}; ${b.asked.join(", ") || "no request"}`);
    await named(b, "Bảo");
    await shows(b, "wait");
    await a.page.waitForSelector('#room [data-k="start"]:not(:disabled)', { timeout: WAIT });
    check("both see both names", (await Promise.all(players.map((p) => p.page.textContent("#room .sit")))).every((text) => text.includes("Lan") && text.includes("Bảo")));
    for (const p of players) {
      await painted(p, "share");
      await fits(p, "waiting room");
      await shot(p, "waiting");
    }
    await turnTo(b, LYING);
    await fits(b, "waiting room");
    await shot(b, "waiting");

    await press(a, "start");
    await Promise.all(players.map((p) => shows(p, "play")));
    check("four steps are played", await play(() => ply(a) >= 4));
    await shot(a, "playing");
    await shot(b, "playing");
    await turnTo(b, PHONE);

    const seat = b.state.you;
    b.away = true;
    await b.page.reload();
    await shows(b, "play");
    b.away = false;
    check("a reload comes back to the same seat and game", b.state.you === seat && b.state.hand.n === a.state.hand.n, `seat ${b.state.you}, game ${b.state.hand.n}`);
    await b.page.waitForFunction(() => document.querySelector("#load").hidden && document.querySelectorAll("#seats .seat").length > 1, null, { timeout: WAIT });
    await shot(b, "playing-after-reload");

    check("the game reaches its end on both pages", await play(async () => {
      await Promise.all(players.map(ended));
      return ends.size === players.length;
    }));
    const games = players.map((p) => ends.get(p)?.game);
    check("both pages end with the same steps and the same money", games[0] && games[0] === games[1], games.join(" / "));
    const words = players.map((p) => ends.get(p)?.words);
    check("the end says why, each in its own language", words[0]?.includes(HOW.vi) && words[1]?.includes(HOW.en), words.join(" / "));
    const next = players.map((p) => ends.get(p)?.next);
    check("the end says that the next game starts by itself, and when", /^Ván sau tự bắt đầu sau [01]:\d\d/.test(next[0]) && /^The next game starts by itself in [01]:\d\d/.test(next[1]), next.join(" / "));
    check("both pages sent steps of their own", players.every((p) => p.sent.length > 0), players.map((p) => p.sent.length).join(", "));
    check("no step went out faster than the server takes them", players.every((p) => !p.refused.includes("too_fast")), players.map((p) => p.refused.join("+") || "none").join(", "));
    await a.page.click("#eleave", { timeout: WAIT });
    await a.page.waitForURL("**/board/**", { timeout: WAIT });
    await a.page.click("#friends", { timeout: WAIT });
    await shows(a, "menu");
    check("leaving goes back to the chooser, whose friends button opens the room menu", new URL(a.page.url()).pathname.endsWith(`/${MODE}/`), new URL(a.page.url()).pathname);
  } catch (e) {
    rec.issues.push({ kind: "harness", text: `${e.stack || e}\nviews: ${players.map((p) => `${p.view.name} ${p.state?.phase} ply ${ply(p)}`).join(", ")}` });
  } finally {
    for (const p of players) await p.context.close().catch(() => {});
  }
  rec.seconds = (Date.now() - started) / 1000;
  rec.notes.push(`the board room took ${rec.seconds.toFixed(0)} s`);
  check("no page errors or harness issues", rec.issues.length === 0, rec.issues.map((i) => `${i.kind}: ${String(i.text).split("\n").slice(0, 3).join(" ")}`).join(" | "));
  rec.ok = rec.checks.length >= 15 && rec.checks.every((c) => c.ok);
  printRecord(rec);
  return [rec];
};
