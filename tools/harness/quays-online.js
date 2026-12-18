"use strict";

const path = require("path");
const { Driver, OPEN_FRAMES } = require("./lib/driver");
const { printRecord } = require("./lib/report");
const wire = require("./lib/wire");

module.exports = async function runQuays(browser, site, api, opts, viewports, accounts, targetProblems) {
  wire.scenario("quays-online");
  const rec = { viewport: "four devices", screen: "online-quays", checks: [], shots: [], issues: [], notes: [], frames: 0, seconds: 0, frameMs: null };
  const check = (name, ok, detail = "") => rec.checks.push({ name, ok: Boolean(ok), detail });
  const start = Date.now();
  const game = "lantern_quays";
  const query = { seed: 1, step: 33, hold: OPEN_FRAMES, api: api.url };
  const players = [];
  const open = async (i, extra) => {
    const viewport = viewports[i];
    const { width, height, dpr, touch } = viewport;
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr, hasTouch: touch, isMobile: touch, timezoneId: touch ? "Asia/Ho_Chi_Minh" : "UTC" });
    const { id, key, recovery, name } = accounts[i];
    await context.addInitScript(({ account, name, origin }) => {
      if (location.origin !== origin) return;
      localStorage.setItem("retro-wasm-arcade:net.account", JSON.stringify(account));
      localStorage.setItem("retro-wasm-arcade:profile.nickname", name);
    }, { account: { id, key, recovery }, name, origin: new URL(site.url).origin });
    const page = await context.newPage();
    const d = new Driver(page, await context.newCDPSession(page), viewport);
    const player = { context, page, d, viewport, moves: [], states: [], finishes: 0 };
    players.push(player);
    page.on("pageerror", (e) => rec.issues.push({ kind: "page error", text: String(e) }));
    page.on("request", (req) => {
      if (req.url().includes("/v1/runs/finish")) player.finishes++;
    });
    page.on("websocket", (ws) => {
      ws.on("framesent", (f) => {
        const m = JSON.parse(String(f.payload));
        if (m.t === "quays") player.moves.push(m);
      });
      ws.on("framereceived", (f) => {
        const m = JSON.parse(String(f.payload));
        if (m.t === "state") player.states.push(m);
        if (m.t === "refused" || m.t === "error") rec.issues.push({ kind: "room", text: String(m.reason || m.code) });
      });
    });
    await d.open(site.url, { ...query, ...extra }, 180000);
    return player;
  };
  const wait = async (player, test, label) => {
    const { d, viewport } = player;
    let seen;
    for (let i = 0; i < 160; ++i) {
      const state = await d.state();
      seen = state.probe ? JSON.parse(state.probe) : {};
      if (state.game === game && test(seen, state.targets)) return seen;
      if (seen.state === "error") break;
      if (seen.state === "moving") {
        await d.speed(48);
        await d.frames(1);
        await d.speed(1);
      } else await d.frames(1);
    }
    throw new Error(`${viewport.name} did not reach ${label} (screen ${seen.state}, ply ${seen.ply})`);
  };
  const shot = async ({ page, d, viewport }, label) => {
    const file = `${viewport.name}--quays-${label}.png`;
    const bad = targetProblems((await d.state()).targets, viewport);
    check(`${viewport.name} ${label} buttons fit and are at least 44 px`, bad.length === 0, bad.join(", "));
    await page.screenshot({ path: path.join(opts.out, file), timeout: 120000 });
    rec.shots.push({ file, label: `${viewport.name} · Lantern Quays · ${label}` });
  };
  const room = (n) => (v) => v.state === "room" && v.seats === n;
  try {
    const host = await open(0, { game });
    await host.d.press("q_create", 1);
    const first = await wait(host, room(1), "private room");
    check("the host starts alone and cannot start yet", first.me === 0 && !(await host.d.state()).targets.q_begin);
    const link = new URL(await host.page.evaluate(() => window.arcadeTables.link()));
    const code = link.searchParams.get("room");
    check("the share link identifies this game and room", link.searchParams.get("g") === game && code === first.code && !!code);
    await host.d.press("q_plus", 1);
    await wait(host, (v, t) => room(2)(v) && t.q_minus, "host adds a bot");
    await host.d.press("q_minus", 1);
    await wait(host, room(1), "host removes a bot");
    for (let i = 1; i < 4; i++) {
      const player = await open(i, i === 2 ? { game } : Object.fromEntries(link.searchParams));
      if (i === 2) {
        player.page.once("dialog", (dialog) => dialog.dismiss());
        await player.d.press("q_join", 1);
        await wait(player, (v, t) => v.state === "setup" && t.q_join, "cancelled code prompt");
        player.page.once("dialog", (dialog) => dialog.accept("abc"));
        await player.d.press("q_join", 1);
        await wait(player, (v, t) => v.state === "error" && t.q_exit, "retry after a malformed code");
        await player.d.press("q_exit", 1);
        await wait(player, (v, t) => v.state === "setup" && t.q_join, "join after invalid code");
        player.page.once("dialog", (dialog) => dialog.accept(code.toLowerCase()));
        await player.d.press("q_join", 1);
      }
      const v = await wait(player, room(i + 1), "seat");
      check(`seat ${i + 1} joins the same private room without host controls`, v.me === i && v.code === code && !(await player.d.state()).targets.q_begin);
    }
    for (const player of players) {
      await wait(player, room(4), "full room");
      await shot(player, "room");
    }
    await host.d.press("q_begin", 1);
    for (let turn = 0; turn < 48; ++turn) {
      const p = players[(turn + Math.floor(turn / players.length)) % players.length];
      const ply = 2 * turn;
      const v = await wait(p, (v, t) => v.ply === ply && t.q_roll, "active turn " + turn);
      if (v.me !== v.turn) throw new Error("inactive seat has the controls");
      if (turn < 4) await shot(p, "board");
      if (turn >= 12 && turn < 16) await shot(p, "trade");
      await p.d.press("q_roll", 1);
      const offer = await wait(p, (v, t) => v.ply === ply + 1 && t.q_take, "buy, build or pay");
      if (turn === 6) {
        await p.d.open(site.url, query, 180000);
        const restored = await wait(p, (v, t) => v.state === "offer" && v.ply === ply + 1 && t.q_take, "resume a pending transaction");
        check("refresh preserves the roll and purchase decision", restored.me === 3 && restored.code === code && restored.hand === 1 && restored.place === offer.place && restored.dice.join() === offer.dice.join());
      }
      if (turn < 4) await shot(p, "decision");
      await p.d.press((await p.d.state()).targets.q_build ? "q_build" : "q_take", 1);
    }
    const finals = [];
    for (const player of players) {
      const v = await wait(player, (v, t) => v.state === "results" && t.q_again, "results");
      finals.push(v);
      await shot(player, "results");
      check(`${player.viewport.name} made 12 decisions without an arcade run finish`, player.moves.length === 24 && player.finishes === 0);
      check(`${player.viewport.name} sees only revealed rolls and no stakes`, player.states.every((s) => !s.stake.on && !("seed" in s) && (!s.hand || (!("seed" in s.hand) && s.hand.rolls.length === Math.ceil(s.hand.ply / 2)))));
    }
    check("four independent clients agree on the final wealth and winners after 48 turns", finals.every((v) => v.ply === 96 && v.winners > 0 && v.winners === finals[0].winners && JSON.stringify(v.worth) === JSON.stringify(finals[0].worth)));
    check("the server agrees with the four clients", players.every((p) => p.states.at(-1).result.winners === finals[0].winners));
    await host.d.press("q_setup", 1);
    await wait(host, room(4), "return to setup");
    await host.d.press("q_begin", 1);
    const rematch = await wait(host, (v, t) => v.hand === 2 && v.ply === 0 && t.q_roll, "rematch");
    check("the same host starts a fresh second game", rematch.me === 0 && rematch.code === code && rematch.worth.every((w) => w === 2_000_000));
  } catch (error) {
    rec.issues.push({ kind: "quays", text: String(error) });
  } finally {
    for (const player of players) await player.context.close().catch(() => {});
  }
  rec.ok = !rec.issues.length && rec.checks.every((c) => c.ok);
  rec.seconds = (Date.now() - start) / 1000;
  printRecord(rec);
  return [rec];
};
