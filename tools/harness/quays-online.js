"use strict";

const path = require("path");
const { Driver, OPEN_FRAMES } = require("./lib/driver");
const { printRecord } = require("./lib/report");
const wire = require("./lib/wire");

const { BEACHES, invest } = require("./lib/quays");
const PLAIN = [0, 4, 8, 10, 12, 16, 20, 24, 28, 30];
const DECLINE = ["q_keep", "q_alt", "q_take"];
const SPOTTED = { q_house3: "houses", q_pick: "pick", q_takeover: "takeover" };

const seatOf = (mask) => (mask > 0 && (mask & (mask - 1)) === 0 ? Math.log2(mask) : -1);
const same = (all) => all.every((v) => JSON.stringify(v) === JSON.stringify(all[0]));
const goals = ({ owners, levels }, seat) => {
  const ready = (at) => owners[at] === seat && (BEACHES.includes(at) || levels[at] > 1);
  const side = (d) => owners.map((_, at) => at).filter((at) => Math.floor(at / 8) === d && !PLAIN.includes(at));
  return { beaches: BEACHES.every(ready), line: [0, 1, 2, 3].some((d) => side(d).every(ready)) };
};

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
    const player = { context, viewport, moves: [], states: [], finishes: 0 };
    players.push(player);
    return load(player, extra);
  };
  const load = async (player, extra) => {
    const { context, viewport } = player;
    const page = await context.newPage();
    const d = new Driver(page, await context.newCDPSession(page), viewport);
    Object.assign(player, { page, d });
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
        await player.d.press("q_join", 1);
        await player.d.sheet(false);
        await wait(player, (v, t) => v.state === "setup" && t.q_join, "cancelled code prompt");
        await player.d.press("q_join", 1);
        await player.d.sheet("abc");
        await wait(player, (v, t) => v.state === "error" && t.q_exit, "retry after a malformed code");
        await player.d.press("q_exit", 1);
        await wait(player, (v, t) => v.state === "setup" && t.q_join, "join after invalid code");
        await player.d.press("q_join", 1);
        await player.d.sheet(code.toLowerCase());
      }
      const v = await wait(player, room(i + 1), "seat");
      check(`seat ${i + 1} joins the same private room without host controls`, v.me === i && v.code === code && !(await player.d.state()).targets.q_begin);
    }
    for (const player of players) {
      await wait(player, room(4), "full room");
      await shot(player, "room");
      await player.d.press("q_help", 1);
      await wait(player, (v, t) => v.state === "guide" && t.q_page, "room guide");
      await shot(player, "guide");
      await player.d.press("q_back", 1);
      await wait(player, room(4), "return from guide");
    }
    await host.d.press("q_begin", 1);
    const turns = players.map(() => 0);
    const spotted = new Set();
    const played = Date.now();
    let opening = null;
    let turn = 0;
    let ply = 0;
    let rotates = true;
    let v = await wait(host, (v) => v.hand === 1 && v.state === "roll", "first turn");
    while (v.state !== "results") {
      const seat = v.turn;
      const p = players[seat];
      const before = await wait(p, (v, t) => v.state === "results" || (v.ply === ply && t.q_roll), "active turn " + turn);
      if (before.state === "results") break;
      opening ||= before;
      if (before.me !== before.turn) throw new Error("inactive seat has the controls");
      rotates &&= seat === (turn + Math.floor(turn / players.length)) % players.length;
      if (turn < 4) await shot(p, "board");
      if (turn >= 8 && turn < 12) await shot(p, "trade");
      const reader = players[(seat + 1) % players.length];
      if (!turn) {
        await wait(reader, (v, t) => v.state === "roll" && t.q_help, "help during a turn");
        await reader.d.press("q_help", 1);
      }
      await p.d.press("q_roll", 1);
      if (!turn) {
        await wait(reader, (v, t) => v.state === "guide" && v.ply === 1 && t.q_share, "guide after the roll");
        await shot(reader, "live-guide");
        await reader.d.press("q_back", 1);
      }
      let offer = await wait(p, (v, t) => v.state === "results" || (v.ply === ply + 1 && t.q_take), "buy, build or pay");
      if (offer.state === "results") break;
      if (turn === 6) {
        const old = p.page;
        await load(p);
        const taken = await wait(p, (v, t) => v.state === "offer" && v.ply === ply + 1 && t.q_take, "take the seat over in a new tab");
        await old.close();
        check("a new tab takes over the seat, the roll, the decision and every property", same([taken, offer]));
        offer = taken;
      }
      if (turn === 9) {
        const waiting = players[(seat + 1) % players.length];
        await waiting.d.open(site.url, query, 180000);
        const back = await wait(waiting, (v) => v.state === "offer" && v.ply === ply + 1, "return after a refresh");
        check("a refresh returns to the same seat with the pending roll and every property", same([{ ...back, me: seat }, offer]) && back.me === (seat + 1) % players.length);
      }
      const { targets } = await p.d.state();
      if (turn < 4) await shot(p, "decision");
      for (const [button, label] of Object.entries(SPOTTED)) {
        if (!targets[button] || spotted.has(button)) continue;
        spotted.add(button);
        await shot(p, label);
      }
      const invests = seat === 0 || turn < players.length;
      const button = invests ? invest(offer) : DECLINE.find((name) => targets[name]);
      await p.d.press(button, 1);
      turns[seat]++;
      turn++;
      ply += 2;
      v = await wait(p, (v) => v.state === "results" || (v.state === "roll" && v.ply === ply), "end of turn " + turn);
    }
    const minutes = (Date.now() - played) / 60000;
    const finals = [];
    for (const player of players) finals.push(await wait(player, (v, t) => v.state === "results" && t.q_again, "results"));
    const [final] = finals;
    const winner = seatOf(final.winners);
    rec.notes.push(`${final.ply} actions in ${minutes.toFixed(1)} minutes, seat ${winner + 1} won by ${final.win}`);
    for (const [i, player] of players.entries()) {
      await shot(player, "results");
      check(`${player.viewport.name} made its own ${turns[i]} turns without an arcade run finish`, turns[i] > 0 && player.moves.length === 2 * turns[i] && player.finishes === 0, `${player.moves.length} moves, ${player.finishes} finishes`);
      check(`${player.viewport.name} sees only revealed rolls and no stakes`, player.states.every((s) => !s.stake.on && !("seed" in s) && (!s.hand || (!("seed" in s.hand) && s.hand.rolls.length === Math.ceil(s.hand.ply / 2)))));
    }
    check("the first player rotates every round", rotates);
    check("one player reaches a winning goal before the room's limits", winner >= 0 && final.win in goals(final, winner), `${final.win}, winners ${final.winners}, ${final.ply} actions, ${minutes.toFixed(1)} minutes`);
    check("the winner's properties meet that goal and no one else's do", players.every((_, i) => Object.values(goals(final, i)).some(Boolean) === (i === winner)) && goals(final, winner)[final.win]);
    check("four independent clients agree on the winner, goal, wealth, owners, houses and round", same(finals.map(({ ply, winners, win, worth, owners, levels, round }) => ({ ply, winners, win, worth, owners, levels, round }))) && final.ply === ply, `${finals.map((v) => v.ply).join()} of ${ply}`);
    const ends = players.map((p) => p.states.at(-1));
    check("the server agrees with the four clients", ends.every((s) => s.result.winners === final.winners && !s.result.aborted && s.hand.ply === final.ply));
    const pressed = players.flatMap((p) => p.moves).sort((a, b) => a.ply - b.ply).map((m) => m.choice);
    check("four devices hold the same rolls and the choices the players pressed", same(ends.map((s) => s.hand.rolls)) && same([pressed, ...ends.map((s) => s.hand.choices)]));
    await host.d.press("q_setup", 1);
    await wait(host, room(4), "return to setup");
    await host.d.press("q_begin", 1);
    const rematch = await wait(host, (v, t) => v.hand === 2 && v.ply === 0 && t.q_roll, "rematch");
    check("the same host starts a fresh second game", rematch.me === 0 && rematch.code === code && same([rematch.worth, opening.worth]) && rematch.owners.every((o) => o === -1));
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
