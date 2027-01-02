"use strict";
const path = require("path");
const wire = require("./lib/wire");
const { printRecord } = require("./lib/report");

const DESKTOP = { name: "desktop", width: 1100, height: 700, dpr: 1, touch: false };
const SMALL = { name: "phone-small", width: 360, height: 640, dpr: 2, touch: true };
const PHONE = { name: "phone-portrait", width: 390, height: 844, dpr: 2, touch: true };
const LYING = { name: "phone-landscape", width: 844, height: 390, dpr: 2, touch: true };
const SIDE = 15;
const MIN_TARGET = 44;
const WAIT = 90000;
const PAGE_WAITS_MS = 10000;
const JOIN = "**/v1/tables/join";
const SAYS = {
  en: { wait: "Waiting for your friend…", turn: /^(Your|Their) turn · \d+ s \|/, row: ["You win! | Five in a row", "You lose | Five in a row"], late: ["You win! | Their time ran out", "You lose | Your time ran out"], up: "You lose | You gave up", again: "They want to play again" },
  vi: { wait: "Đang chờ người chơi kia…", turn: /^Lượt (của bạn|đối thủ) · \d+ giây \|/, row: ["Bạn thắng! | Năm quân liền một hàng", "Bạn thua | Năm quân liền một hàng"], late: ["Bạn thắng! | Đối thủ hết giờ", "Bạn thua | Bạn đã hết giờ"], up: "Bạn thua | Bạn đã xin thua", again: "Đối thủ muốn chơi lại" },
};

module.exports = async function runCaro(browser, site, api, opts, Driver, seeded) {
  wire.scenario("caro-online");
  const rec = { viewport: "desktop+phone", screen: "online-caro", checks: [], shots: [], issues: [], notes: [], frames: 0, seconds: 0, frameMs: null };
  const started = Date.now();
  const players = [];
  const calls = [];
  const retries = [];
  let slowest = { ms: 0, call: "none" };
  const heard = (f) => {
    try {
      return JSON.parse(String(f.payload)) || {};
    } catch (_) {
      return {};
    }
  };
  const check = (name, ok, detail = "") => rec.checks.push({ name, ok: Boolean(ok), detail: String(detail) });
  const probe = async (p) => {
    try {
      return JSON.parse((await p.d.state()).probe);
    } catch (_) {
      return null;
    }
  };
  const until = async (p, what, test) => {
    for (const end = Date.now() + WAIT; Date.now() < end; await p.d.frames(1)) {
      const v = await probe(p);
      if (v && test(v)) return v;
    }
    throw new Error(`${p.view.name}: waited in vain for ${what}: ${JSON.stringify(await probe(p))}`);
  };
  const seated = async (p, what, test) => {
    for (;;) {
      const from = api.log.length;
      const end = Date.now() + WAIT;
      let error = "";
      while (!error && Date.now() < end) {
        const v = await probe(p);
        if (v && test(v)) return v;
        error = await p.page.evaluate(() => (window.arcadeTables.status() === 5 ? window.arcadeTables.error() : ""));
        await p.d.frames(1);
      }
      if (error !== "unreachable" || retries.length > 0) throw new Error(`${p.view.name}: waited in vain for ${what}${retries.length > 0 ? ", after a retry in this run" : ""}: ${error || "no answer"}`);
      let longest = 0;
      for (const end = Date.now() + 15000; longest < PAGE_WAITS_MS && Date.now() < end; await p.d.frames(1)) {
        longest = Math.max(0, ...[...api.log.slice(from).join("").matchAll(/\] POST \/v1\/\S+ .*?\((\d+)ms\)/g)].map((m) => Number(m[1])));
      }
      retries.push({ cold: longest >= PAGE_WAITS_MS, said: `${p.view.name}, ${what}: the server's slowest answer took ${longest} ms; the calls before: ${calls.slice(-8).join("; ")}` });
      await still(p, "unreachable");
      await p.d.press("retry", 1);
      await p.d.frames(2);
    }
  };
  const open = async (view, lang, name) => {
    const { id, key, recovery } = seeded.find((x) => x.name === name);
    const kept = { "net.account": JSON.stringify({ id, key, recovery }), "profile.nickname": name };
    const storageState = { cookies: [], origins: [{ origin: new URL(site.url).origin, localStorage: Object.entries(kept).map(([k, value]) => ({ name: `retro-wasm-arcade:${k}`, value })) }] };
    const context = await browser.newContext({ viewport: { width: view.width, height: view.height }, deviceScaleFactor: view.dpr, hasTouch: view.touch, isMobile: view.touch, storageState });
    const page = await context.newPage();
    const p = { context, page, view, d: new Driver(page, await context.newCDPSession(page), view), refused: [], acts: [], states: 0, says: SAYS[lang] };
    players.push(p);
    const said = (r, how) => {
      if (!r.url().startsWith(api.url)) return;
      calls.push(`${((Date.now() - started) / 1000).toFixed(1)} s, ${view.name}: ${r.method()} ${new URL(r.url()).pathname} ${how}`);
    };
    const sent = new Map();
    page.on("request", (r) => {
      sent.set(r, Date.now());
      said(r, "sent");
    });
    page.on("response", (r) => {
      const ms = Date.now() - sent.get(r.request());
      if (r.url().startsWith(api.url) && ms > slowest.ms) slowest = { ms, call: `${view.name}: ${new URL(r.url()).pathname}` };
      said(r.request(), `HTTP ${r.status()} after ${ms} ms`);
    });
    page.on("requestfailed", (r) => said(r, r.failure() ? r.failure().errorText : "failed"));
    page.on("pageerror", (e) => rec.issues.push({ kind: "page error", text: `${view.name}: ${e}` }));
    page.on("dialog", (d) => rec.issues.push({ kind: "native dialog", text: `${view.name}: ${d.message()}` }) && d.dismiss());
    page.on("websocket", (ws) => {
      ws.on("framesent", (f) => {
        const m = heard(f);
        if (m.t === "act") p.acts.push(m);
      });
      ws.on("framereceived", (f) => {
        const m = heard(f);
        if (m.t === "state") p.states += 1;
        if (m.t === "refused" && m.reason !== "too_fast") p.refused.push(m.reason);
      });
    });
    return p;
  };
  const turnTo = async (p, view) => {
    await p.page.setViewportSize({ width: view.width, height: view.height });
    p.view = p.d.viewport = view;
    await p.d.frames(3);
  };
  const still = async (p, label) => {
    await p.d.frames(6);
    const { targets } = await p.d.state();
    const bad = Object.entries(targets)
      .filter(([name]) => !["field", "status", "board"].includes(name))
      .filter(([, r]) => r.w < MIN_TARGET - 0.5 || r.h < MIN_TARGET - 0.5 || r.x < -0.5 || r.y < -0.5 || r.x + r.w > p.view.width + 0.5 || r.y + r.h > p.view.height + 0.5)
      .map(([name, r]) => `${name} ${r.w.toFixed(0)}x${r.h.toFixed(0)}`);
    check(`${p.view.name}, ${label}: every button is at least ${MIN_TARGET} px and inside the window`, bad.length === 0, bad.join(", "));
    const file = `${p.view.name}--online-caro-${label}.png`;
    await p.page.screenshot({ path: path.join(opts.out, file), timeout: WAIT });
    rec.shots.push({ file, label: `${p.view.name}: caro, ${label}` });
  };
  const everywhere = async (p, label) => {
    const home = p.view;
    for (const view of [SMALL, LYING, home]) {
      await turnTo(p, view);
      await still(p, label);
    }
  };
  const spot = async (p, mv, dx = 0.5, dy = 0.5) => {
    const b = await p.d.target("board");
    const c = b.w / SIDE;
    return [b.x + ((mv % SIDE) + dx) * c, b.y + (Math.floor(mv / SIDE) + dy) * c];
  };
  const play = async (p, mv) => {
    await until(p, `its turn for ${mv}`, (v) => v.myTurn);
    await p.d.pressAt(...(await spot(p, mv)), 1);
    if ((await probe(p)).aims) {
      await until(p, `the aim at ${mv}`, (v) => v.aim === mv);
      await p.d.press("place", 1);
    }
    await until(p, `move ${mv} to be taken`, (v) => v.sent === -1 && !v.myTurn);
  };

  try {
    const [a, b] = [await open(DESKTOP, "en", "Lan"), await open(PHONE, "vi", "Bảo")];
    const query = { seed: 1, step: 33, api: api.url };
    await a.d.open(site.url, query);
    check("the hub has a row for caro beside the card tables", await a.d.reveal("caro"));
    await still(a, "hub");
    await a.d.press("caro");
    await until(a, "the entry screen", (v) => v.screen === "entry");
    await still(a, "entry");
    await a.d.press("create");
    const room = await seated(a, "a room", (v) => v.screen === "waiting" && v.code.length === 8);
    check("one button opens the room, which says that it waits for the friend", room.words.startsWith(a.says.wait), room.words);
    await still(a, "waiting");
    const link = new URL(await a.page.evaluate(() => window.arcadeTables.link()));
    check("the link names the game and the code", link.searchParams.get("g") === "caro" && link.searchParams.get("room") === room.code, link.href);

    await b.page.route(JOIN, (route) => route.abort());
    await b.d.open(site.url, { ...query, room: room.code.toLowerCase(), g: "caro" });
    for (const end = Date.now() + WAIT; !(await b.d.state()).targets.retry && Date.now() < end; ) await b.d.frames(1);
    await everywhere(b, "try-again");
    await b.page.unroute(JOIN);
    await b.d.press("retry", 1);
    await b.d.frames(2);
    await seated(b, "its seat", (v) => v.screen === "playing" || v.screen === "waiting");
    const [va, vb] = [await until(a, "the game", (v) => v.screen === "playing"), await until(b, "the game", (v) => v.screen === "playing")];
    check("the friend's link is enough: the game begins by itself, and each page says whose turn it is, a link's page in Vietnamese", va.myTurn !== vb.myTurn && a.says.turn.test(va.words) && b.says.turn.test(vb.words), `${va.words} / ${vb.words}`);
    check("a mouse plays at once, a finger on small squares aims first", !va.aims && vb.aims);

    const [first, second] = va.myTurn ? [a, b] : [b, a];
    const win = [112, 113, 114, 115, 116];
    const side = [22, 24, 26, 28];
    const loupe = async (mv) => {
      const home = b.view;
      await turnTo(b, SMALL);
      await until(b, `its turn for ${mv}`, (v) => v.myTurn);
      const from = b.acts.length;
      await b.d.pressAt(...(await spot(b, mv, 0.1, 0.9)), 1);
      const aimed = await until(b, "an aim", (v) => v.aim >= 0);
      check("a tap in the corner of a square aims at that square and plays nothing", aimed.aim === mv && b.acts.length === from, `aim ${aimed.aim}, want ${mv}`);
      const [x, y] = await spot(b, mv);
      await b.d.cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y, id: 0 }] });
      await until(b, "the loupe", (v) => v.loupe);
      await still(b, "loupe");
      const drag = async (to, rows = 0) => {
        const [x, y] = await spot(b, to, 0.5, 0.5 + rows);
        await b.d.cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y, id: 0 }] });
        await b.d.frames(2);
      };
      for (const [to, label] of [[0, "loupe-corner"], [7, "loupe-edge"]]) {
        await drag(to);
        await until(b, `the aim at ${to}`, (v) => v.aim === to && v.loupe);
        await still(b, label);
      }
      await drag(7, -2);
      const off = await probe(b);
      check("a finger that slides off the board keeps the last aim and its loupe", off.aim === 7 && off.loupe, JSON.stringify(off));
      await drag(mv);
      await until(b, `the aim at ${mv}`, (v) => v.aim === mv);
      await b.d.cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await until(b, "the loupe to go", (v) => !v.loupe && v.aim === mv);
      await b.d.press("place", 1);
      await until(b, "the move", (v) => v.sent === -1 && !v.myTurn);
      await turnTo(b, home);
    };
    const aiming = async (mv) => {
      await until(b, `its turn for ${mv}`, (v) => v.myTurn);
      await b.d.pressAt(...(await spot(b, mv)), 1);
      await until(b, `the aim at ${mv}`, (v) => v.aim === mv);
      await everywhere(b, "aiming");
      await b.d.press("place", 1);
      await until(b, "the move", (v) => v.sent === -1 && !v.myTurn);
    };
    for (let i = 0; i < win.length; i++) {
      for (const [p, mv] of [[first, win[i]], [second, side[i]]]) {
        if (mv === undefined) continue;
        if (p === b && i === 1) await loupe(mv);
        else if (p === b && i === 2) await aiming(mv);
        else await play(p, mv);
      }
      if (i === 2) for (const p of [a, b]) await still(p, "playing");
    }
    const ends = [await until(a, "the end", (v) => v.screen === "results"), await until(b, "the end", (v) => v.screen === "results")];
    check("both pages mark the same row", ends.every((v) => [...v.won].sort((x, y) => x - y).join() === win.join()), ends.map((v) => v.won.join()).join(" / "));
    check("one page says that it won, the other that it lost, and both why", ends[0].words === a.says.row[first === a ? 0 : 1] && ends[1].words === b.says.row[first === b ? 0 : 1], ends.map((v) => v.words).join(" / "));
    await still(a, "win");
    await everywhere(b, "win");

    await b.d.press("again", 1);
    await until(a, "the friend's wish", (v) => v.words.endsWith(a.says.again));
    await a.d.press("again", 1);
    const next = await until(a, "the second game", (v) => v.screen === "playing" && v.n === 2);
    check("play again stays in the room, on an empty board, and the other player begins", next.ply === 0 && next.code === room.code && next.myTurn === (first !== a), JSON.stringify(next));
    const [slow, quick] = next.myTurn ? [a, b] : [b, a];
    await slow.page.evaluate(() => (window.arcade.rest = true));
    await new Promise((r) => setTimeout(r, 3000));
    const before = slow.states;
    const drawn = await slow.page.evaluate(
      () =>
        new Promise((done) => {
          const from = window.arcade.frame;
          setTimeout(() => done(window.arcade.frame - from), 5000);
        })
    );
    const states = slow.states - before;
    check("while nothing happens the page draws about once a second", drawn >= 1 && drawn <= 12 + 40 * states, `${drawn} frames in 5 s, ${states} states came`);
    await slow.page.evaluate(() => (window.arcade.rest = false));
    const late = await until(slow, "the time to run out", (v) => v.screen === "results");
    const won = await until(quick, "the time to run out", (v) => v.screen === "results");
    check("thirty seconds without a move lose the game, and both pages say so", late.words === slow.says.late[1] && won.words === quick.says.late[0], `${late.words} / ${won.words}`);
    await still(a, "timeout");
    await everywhere(b, "timeout");

    await a.d.press("again", 1);
    await until(b, "the friend's wish", (v) => v.words.endsWith(b.says.again));
    await b.d.press("again", 1);
    const third = await until(b, "the third game", (v) => v.screen === "playing" && v.n === 3);
    const giver = third.myTurn ? b : a;
    await until(giver, "its turn in the third game", (v) => v.screen === "playing" && v.n === 3 && v.myTurn);
    await giver.d.press("giveup", 1);
    await giver.d.press("giveup", 1);
    const gaveUp = await until(giver, "the end", (v) => v.screen === "results");
    check("giving up takes two taps and ends the game", gaveUp.words === giver.says.up, gaveUp.words);
    for (const p of [a, b]) await until(p, "the end", (v) => v.screen === "results");
    await b.d.press("leave", 1);
    await until(b, "the entry screen", (v) => v.screen === "entry");
    await a.d.press("again", 1);
    const alone = await until(a, "the waiting room", (v) => v.screen === "waiting");
    check("after the friend left the room waits again under its code", alone.code === room.code && alone.words.startsWith(a.says.wait), alone.words);
    await everywhere(b, "entry");
    await b.d.press("create", 1);
    await seated(b, "a room of its own", (v) => v.screen === "waiting" && v.code.length === 8);
    await everywhere(b, "waiting");
    await b.d.press("leave", 1);
    await until(b, "the entry screen", (v) => v.screen === "entry");
    await b.d.open(site.url, query);
    for (const view of [SMALL, PHONE, LYING]) {
      await turnTo(b, view);
      check(`${view.name}: the hub has the row for caro`, await b.d.reveal("caro"));
      await still(b, "hub");
    }

    check("both pages play as the guests the suite made at its start, and make no new account", !calls.some((c) => c.includes("/v1/accounts")), calls.filter((c) => c.includes("/v1/accounts")).join("; "));
    check("the table refused no message of either page", players.every((p) => p.refused.length === 0), players.map((p) => p.refused.join("+") || "none").join(", "));
  } catch (e) {
    rec.issues.push({ kind: "harness", text: String(e.stack || e) });
    rec.notes.push(`the last calls: ${calls.slice(-20).join("; ")}`, `the server's last lines: ${api.log.join("").trim().split("\n").slice(-25).join(" | ")}`);
    for (const p of players) await still(p, "failed").catch(() => {});
  } finally {
    for (const p of players) await p.context.close().catch(() => {});
  }
  rec.seconds = (Date.now() - started) / 1000;
  rec.notes.push(`the caro room took ${rec.seconds.toFixed(0)} s; the slowest call ${slowest.ms} ms (${slowest.call})`);
  check("every request for a room was answered at the first try, or the server's log shows that it answered later than the page waits", retries.every((r) => r.cold), retries.map((r) => r.said).join(" | "));
  check("no page errors, native dialogs or harness issues", rec.issues.length === 0, rec.issues.map((i) => `${i.kind}: ${String(i.text).split("\n").slice(0, 3).join(" ")}`).join(" | "));
  rec.ok = rec.checks.length >= 15 && rec.checks.every((c) => c.ok);
  printRecord(rec);
  return [rec];
};
