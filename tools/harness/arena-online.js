"use strict";

const fs = require("fs");
const path = require("path");
const { Driver, OPEN_FRAMES } = require("./lib/driver");
const { printRecord } = require("./lib/report");
const { nameFirst } = require("./lib/table");
const { SOCKETS } = require("./lib/sockets");
const { within, sample, pace, line } = require("./lib/pace");
const { presses, pressLine } = require("./lib/press");

const REPO = path.resolve(__dirname, "../..");
const BOT_TAKES = Number(/ARENA_BOT_TAKES = (\d+)/.exec(fs.readFileSync(path.join(REPO, "server", "src", "gen", "proto.ts"), "utf8"))[1]);
const LANDSCAPE = { name: "phone-landscape", width: 844, height: 390 };
const SIDEWAYS = [LANDSCAPE, { name: "phone-landscape-360", width: 780, height: 360 }, { name: "phone-landscape-430", width: 932, height: 430 }];
const DAY_MS = 86_400_000;
const MIDNIGHT_GUARD_MS = 7 * 60_000;
const ROUND_MS = 30_000;
const PACE_MS = 300_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Two pages in one real Bomb Factory room, against the platform and the arena
 * Worker in one local session (`startApi({ arena: true })` in online.js).
 * Returns three records: online-arena (the join, a round and its result) and
 * online-arena-drop (a drop, the bot that takes the seat, the way back by
 * the link) and online-arena-pace (a round with bots in real time, its frame
 * and motion figures as notes).
 */
module.exports = async function runArena(browser, site, api, opts, viewports, targetProblems) {
  const blank = (screen) => ({ viewport: "desktop+phone", screen, checks: [], shots: [], issues: [], notes: [], frames: 0, seconds: 0, frameMs: null });
  const round = blank("online-arena");
  const drop = blank("online-arena-drop");
  let rec = round;
  const check = (name, ok, detail = "") => rec.checks.push({ name, ok: Boolean(ok), detail: String(detail) });
  const query = { seed: 1, step: 33, hold: OPEN_FRAMES, api: api.url };
  const portrait = viewports.find((v) => v.name === "phone-portrait");
  const players = [];
  const expected = { 404: 0, 409: 0 };
  const open = async (viewport, name) => {
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, deviceScaleFactor: viewport.dpr, hasTouch: viewport.touch, isMobile: viewport.touch });
    await context.addInitScript(SOCKETS);
    const page = await context.newPage();
    const p = { context, page, d: new Driver(page, await context.newCDPSession(page), viewport), viewport, name, wire: [], sent: [], expect: null };
    page.on("pageerror", (e) => rec.issues.push({ kind: "page error", text: String(e) }));
    page.on("console", (m) => {
      if (m.type() !== "error") return;
      const status = (/status of (\d{3})/.exec(m.text()) || [])[1];
      if (status && status === p.expect) {
        expected[status] += 1;
        p.expect = null;
      } else rec.issues.push({ kind: "console error", text: m.text() });
    });
    page.on("websocket", (ws) => {
      const read = (list) => (f) => {
        try {
          list.push(JSON.parse(String(f.payload)));
        } catch (e) {
          rec.issues.push({ kind: "protocol", text: "non-JSON websocket message" });
        }
      };
      ws.on("framereceived", read(p.wire));
      ws.on("framesent", read(p.sent));
    });
    players.push(p);
    return p;
  };
  const wait = async (p, test, label, ms = 20_000, drawn = [p]) => {
    const by = Date.now() + ms;
    for (;;) {
      const got = await test();
      if (got) return got;
      if (Date.now() > by) throw new Error(`${p.name}: no ${label} within ${ms / 1000} s`);
      if (drawn.length) for (const q of drawn) await q.d.frames(1);
      else await sleep(100);
    }
  };
  const until = (p, name, label, ms = 20_000) => wait(p, async () => Boolean((await p.d.state()).targets[name]), `${name} target (${label})`, ms);
  const turn = async (p, view) => {
    await p.page.setViewportSize({ width: view.width, height: view.height });
    await p.d.frames(2);
  };
  const shot = async (p, label, as, buttons) => {
    await p.d.frames(1);
    const view = SIDEWAYS.find((v) => v.name === as) || p.viewport;
    const file = `${as}--${rec.screen}-${label}.png`;
    if (buttons) {
      const bad = targetProblems((await p.d.state()).targets, view);
      check(`${as} ${label}: the room's buttons fit and are at least 44 px`, bad.length === 0, bad.join(", "));
    }
    await p.page.screenshot({ path: path.join(opts.out, file), timeout: 120_000 });
    rec.shots.push({ file, label: `${as} · Bomb Factory room · ${label}` });
  };
  const probe = async (p) => JSON.parse((await p.d.state()).probe || "{}");
  const playing = (p, label) => wait(p, async () => (await probe(p)).phase === "Play", `play (${label})`, 10_000);
  const coded = (p, from) => p.sent.slice(from).filter((m) => m.t === "in" && /[1-9]/.test(m.i || ""));
  const roundShot = async (p, as) => {
    check(`${as} round: the page is in play when the still is taken (probe phase Play)`, (await probe(p)).phase === "Play", (await probe(p)).phase);
    if (SIDEWAYS.some((v) => v.name === as)) {
      await p.d.frames(20);
      const { targets: t } = await p.d.state();
      const view = SIDEWAYS.find((v) => v.name === as);
      const fills = t.field && t.field.x <= 0.5 && t.field.y <= 0.5 && t.field.x + t.field.w >= view.width - 0.5 && t.field.y + t.field.h >= view.height - 0.5;
      const q = await probe(p);
      check(`${as} round: the map fills the screen, zoomed in on B's animal (probe tile)`, fills && (!q.me || q.tile > 50), `tiles ${q.tile} px, ${q.cols} x ${q.rows} in view, alive ${q.me}; field ${JSON.stringify(t.field)}`);
    }
    await shot(p, "round", as, false);
  };
  const roomOf = (p, seats) => p.wire.findLast((m) => m.t === "room" && m.seats.length === seats);
  const count = (p, t) => p.wire.filter((m) => m.t === t).length;
  const gate = (p, after) => p.page.evaluate((g) => {
    window.__release();
    window.__gate = g;
  }, after);
  const held = (p) => p.page.evaluate(() => window.__sockets.reduce((n, s) => n + s.__held.length, 0));

  let a;
  let b;
  let code;
  let link;
  const started = Date.now();
  try {
    const left = DAY_MS - (Date.now() % DAY_MS);
    if (left < MIDNIGHT_GUARD_MS) {
      round.notes.push(`started ${Math.ceil(left / 1000)} s before 00:00 UTC: waited until after it (no round opens in the day's last 130 s)`);
      await sleep(left + 5_000);
    }
    a = await open(viewports.find((v) => v.name === "desktop"), "Lan");
    b = await open(portrait, "Mai");

    await a.d.open(site.url, { ...query, game: "bomb_factory" }, 180_000);
    await until(a, "friends", "Bomb Factory's chooser");
    await a.d.press("friends");
    await until(a, "create", "the friends screen");
    await shot(a, "friends", "desktop", true);
    await a.d.press("create");
    await nameFirst(a.page, a.name);
    const alone = await wait(a, () => roomOf(a, 1), "room frame with one seat");
    code = alone.code;
    const alphabet = await a.page.evaluate(() => ARCADE_PROTO.ROOM_CODE_ALPHABET);
    check("A creates a room: a room code of eight letters of the room alphabet (A's room frame)", code.length === 8 && [...code].every((c) => alphabet.includes(c)), code);
    link = await a.page.evaluate(() => window.arcadeTables.link());
    check("the share link is ?room=CODE&g=bomb_factory on the site's own origin (window.arcadeTables.link())", new URL(link).search === `?room=${code}&g=bomb_factory` && new URL(link).origin === new URL(site.url).origin, link);
    await until(a, "start", "the waiting room");
    await shot(a, "waiting-alone", "desktop", true);

    await b.d.open(site.url, { ...query, game: "bomb_factory" }, 180_000);
    await until(b, "turn", "the turn card over Bomb Factory's chooser");
    const chooser = (await b.d.state()).targets;
    check("phone-portrait: Bomb Factory's chooser waits under the turn card (no friends or start targets)", !chooser.friends && !chooser.start, Object.keys(chooser).join(", "));
    await turn(b, LANDSCAPE);
    await until(b, "friends", "Bomb Factory's chooser");
    await b.d.press("friends");
    await until(b, "code", "the friends screen");
    await shot(b, "friends", LANDSCAPE.name, true);
    const wrong = [...code].map((c) => alphabet[(alphabet.indexOf(c) + 1) % alphabet.length]).join("");
    await b.d.press("code");
    await b.d.sheet(wrong, /Room code/);
    b.expect = "404";
    await b.d.sheet(b.name, /Your name/);
    await until(b, "retry", "the failed screen");
    const failed = (await b.d.state()).targets;
    check("a well-formed wrong code: the failed screen offers Try again and Back (the targets)", failed.retry && failed.back && !failed.create, Object.keys(failed).join(","));
    await shot(b, "failed", LANDSCAPE.name, true);
    await b.d.press("retry");
    const field = b.page.locator("#arcade-sheet input");
    await field.waitFor({ timeout: 60_000 });
    const typed = await field.inputValue();
    check("Try again opens the code sheet again, filled with what was typed (the sheet's input)", typed === wrong, typed);
    await shot(b, "code", LANDSCAPE.name, false);
    await b.d.sheet(code, /Room code/);
    const seated = await wait(b, () => roomOf(b, 2), "room frame with two seats");
    await wait(a, () => roomOf(a, 2), "room frame with two seats", 10_000);
    check("both sockets say two seats in the same room (each room frame)", seated.code === code && roomOf(a, 2).code === code, JSON.stringify(seated.seats));
    await until(b, "leave", "the waiting room");
    await a.d.frames(2);
    const [ta, tb] = [(await a.d.state()).targets, (await b.d.state()).targets];
    check("the host has Start and the guest has not (the targets)", ta.start && !tb.start, `host ${Boolean(ta.start)}, guest ${Boolean(tb.start)}`);
    await shot(a, "waiting", "desktop", true);
    for (const view of SIDEWAYS) {
      await turn(b, view);
      await shot(b, "waiting", view.name, true);
    }
    await turn(b, portrait);
    const room = (await b.d.state()).targets;
    check("phone-portrait waiting room: the turn card stands in for the room (no leave, share or seat targets)", room.turn && !room.leave && !room.share && !room.slot_0, Object.keys(room).join(", "));
    await shot(b, "waiting", portrait.name, true);
    await turn(b, LANDSCAPE);
    check("only the host has the map picker (the targets)", ta.map && ta.map_back && !tb.map && !tb.map_back, `host ${Boolean(ta.map)}, guest ${Boolean(tb.map)}`);
    await a.d.press("map");
    await wait(b, () => b.wire.findLast((m) => m.t === "room")?.map === 1, "the host's pick in a room frame on the guest's socket", 10_000, [a, b]);
    for (const p of [a, b]) await wait(p, async () => (await probe(p)).pick === 1, "frame with the host's pick (probe pick 1)", 10_000);
    const [pa, pb] = [await probe(a), await probe(b)];
    check("the host's pick is shown on both pages (probe pick 1)", pa.pick === 1 && pb.pick === 1, `host ${pa.pick}, guest ${pb.pick}`);
    await shot(a, "waiting-pick", "desktop", true);
    await shot(b, "waiting-pick", LANDSCAPE.name, true);

    for (const p of [a, b]) await gate(p, { after: "count" });
    await a.d.press("start");
    for (const p of [a, b]) await wait(p, () => count(p, "count") === 1, "count", 10_000, []);
    for (const p of [a, b]) await wait(p, async () => (await probe(p)).phase === "Count", "frame with the count (probe phase Count)", 10_000);
    const [ca, cb] = [await probe(a), await probe(b)];
    check("the count is drawn while the room's ticks wait in the socket hook (probe phase Count, tick 0)", ca.phase === "Count" && cb.phase === "Count" && ca.tick === 0 && cb.tick === 0, `${ca.phase} ${ca.tick} / ${cb.phase} ${cb.tick}`);
    const counted = [a, b].map((p) => p.wire.find((m) => m.t === "count").map);
    check("the round is on the host's pick on both pages (count map 1 on both sockets, probe map 1)", counted.every((m) => m === 1) && ca.map === 1 && cb.map === 1, `count ${counted}, probe ${ca.map} / ${cb.map}`);
    await shot(a, "count", "desktop", false);
    await shot(b, "count", LANDSCAPE.name, false);
    for (const p of [a, b]) await gate(p, { at: "end" });
    await playing(b, "the first round");
    for (const view of SIDEWAYS) {
      await turn(b, view);
      await roundShot(b, view.name);
    }
    await turn(b, portrait);
    const upright = { tick: (await probe(b)).tick, sent: b.sent.length };
    await roundShot(b, portrait.name);
    await wait(b, async () => (await probe(b)).tick > upright.tick, "ticks while upright", 10_000);
    const over = (await b.d.state()).targets;
    check("phone-portrait round: the turn card is over the round, which B's page goes on reading (probe tick moves) with no move sent (B's in frames)", over.turn && !over.stick && !over.action && coded(b, upright.sent).length === 0, `${Object.keys(over).join(", ")}; ${JSON.stringify(coded(b, upright.sent).slice(0, 2))}`);
    await turn(b, LANDSCAPE);
    await playing(a, "the first round");
    await roundShot(a, "desktop");
    const sentBefore = b.sent.length;
    await b.d.action(1);
    const planted = Date.now();
    try {
      await wait(a, () => count(a, "over") === 1, "over", Math.max(1, ROUND_MS - (Date.now() - planted)), [a, b]);
    } catch (e) {
      const ins = b.sent.slice(sentBefore).filter((m) => m.t === "in" && /[1-9]/.test(m.i || ""));
      const seen = a.wire.filter((m) => m.t === "tick" && /[1-9]/.test(m.i.slice(2, 4))).map((m) => `${m.n}:${m.i}`);
      throw new Error(`B's plant did not take: no over on A's socket within 30 s of B's action (${e.message}); B sent ${ins.length} inputs with a code after it (${JSON.stringify(ins.slice(0, 3))}), ticks with a code in B's digits: ${seen.slice(0, 6).join(" ")}`);
    }
    await wait(a, () => count(a, "end") === 1, "end on the wire", 10_000);
    await a.d.frames(2);
    check("the result line is drawn between over and end: end waits in the socket hook (the still shows the line; no probe field holds it)", (await held(a)) >= 1, `${await held(a)} held`);
    await shot(a, "result", "desktop", false);
    for (const p of [a, b]) await gate(p, null);
    const end = a.wire.find((m) => m.t === "end");
    check("B's plant left its page: an in frame with a code after the press (B's sent frames)", coded(b, sentBefore).length > 0, JSON.stringify(coded(b, sentBefore).slice(0, 2)));
    check("B planted and stood still: end.ranks is [1,2] (A's end frame)", JSON.stringify(end.ranks) === "[1,2]", JSON.stringify(end.ranks));
    check("neither page was told it is out of step (no step frame on either wire)", ![a, b].some((p) => p.wire.some((m) => m.t === "step")));
    await until(a, "share", "the waiting room after the round");
    await shot(a, "end", "desktop", true);
    await turn(b, LANDSCAPE);
    await until(b, "leave", "the waiting room after the round");
    await b.d.frames(12);
    await shot(b, "end", LANDSCAPE.name, true);
  } catch (error) {
    round.issues.push({ kind: "arena", text: String(error) });
  }
  round.seconds = (Date.now() - started) / 1000;

  const dropped = Date.now();
  rec = drop;
  if (round.issues.length || !a || !b) {
    drop.issues.push({ kind: "arena", text: "not run: online-arena did not reach its end" });
  } else {
    try {
      await a.d.press("slot_2");
      await shot(a, "bot", "desktop", true);
      await a.d.press("slot_2");
      let comeback;
      const heldJoin = new Promise((r) => (comeback = r));
      await b.page.route("**/v1/arena/join", (route) => comeback({ route, at: Date.now() }), { times: 1 });
      const startFrom = a.sent.length;
      await a.d.press("start");
      const asked = a.sent.slice(startFrom).find((m) => m.t === "start");
      const counted = await wait(b, () => count(b, "count") === 2 && b.wire.findLast((m) => m.t === "count"), "the second count", 15_000);
      check("the bot chip came off again: Start asks for no bots and the count says two players (A's start frame, B's count frame; the chip itself is shown by the still only)", asked && asked.bots === 0 && counted.players === 2, `${JSON.stringify(asked)}, ${counted.players} players`);
      const seat = counted.index;
      await wait(b, () => b.wire.slice(b.wire.lastIndexOf(counted)).filter((m) => m.t === "tick").length >= 10, "ticks of the second round", 15_000);
      await b.page.evaluate(() => window.__sockets.at(-1).close(3000, "drop"));
      const status = await wait(b, () => b.page.evaluate(() => window.arcadeTables.status() === 4), "status 4", 5_000, []);
      check("B's socket closed: the page reconnects (window.arcadeTables.status() is 4)", status);
      const hold = await Promise.race([heldJoin, sleep(5_000).then(() => null)]);
      if (!hold) throw new Error("B's page did not join again within 5 s of the close");
      const { route } = hold;
      await b.d.frames(2);
      check("the comeback join is still held while the reconnecting line is drawn (status 4; the still shows the line)", (await b.page.evaluate(() => window.arcadeTables.status())) === 4);
      await shot(b, "reconnecting", LANDSCAPE.name, false);
      if (Date.now() - hold.at > 9_000) throw new Error(`the comeback join was held ${((Date.now() - hold.at) / 1000).toFixed(1)} s: the page gives a join up after 10 s and joins again`);
      const answer = await route.fetch();
      const refused = await answer.json().catch(() => ({}));
      check("the comeback join answers 409 playing (its answer)", answer.status() === 409 && refused.error === "playing", `${answer.status()} ${JSON.stringify(refused)}`);
      b.expect = "409";
      await route.fulfill({ response: answer });
      await until(b, "cancel", "the dropped card");
      check("B reads the dropped card with Cancel (the targets)", true);
      await shot(b, "dropped", LANDSCAPE.name, true);
      const took = await wait(a, () => a.wire.find((m) => m.t === "tick" && Number(m.i.slice(2 * seat, 2 * seat + 2)) >= BOT_TAKES), "a bot's code in B's seat", 10_000);
      check(`a bot took B's seat: a tick's i holds ${BOT_TAKES} or more in B's two digits (A's tick frames)`, took, took && took.i);
      await playing(a, "the second round");
      const plantFrom = a.sent.length;
      await a.d.action(1);
      const pressed = Date.now();
      await wait(a, () => count(a, "end") === 2, "the second round's end", ROUND_MS);
      const second = a.wire.filter((m) => m.t === "end")[1];
      check("A's plant left its page: an in frame with a code after the press (A's sent frames)", coded(a, plantFrom).length > 0, JSON.stringify(coded(a, plantFrom).slice(0, 2)));
      check("A planted and stood still: the bot in B's seat came first, end.ranks is [2,1], inside 30 s (A's end frame)", JSON.stringify(second.ranks) === "[2,1]", `${JSON.stringify(second.ranks)} after ${((Date.now() - pressed) / 1000).toFixed(1)} s`);
      check("neither page was told it is out of step (no step frame on either wire)", ![a, b].some((p) => p.wire.some((m) => m.t === "step")));
      await until(a, "share", "the waiting room after the round");
      await shot(a, "end", "desktop", true);
      await b.d.press("cancel");
      const mark = b.wire.length;
      if (new URL(link).origin !== new URL(site.url).origin) throw new Error(`the share link ${link} is not on the site's origin`);
      await b.d.open(link, query, 180_000);
      const back = await wait(b, () => b.wire.slice(mark).find((m) => m.t === "room" && m.code === code && m.seats.length === 2), "room frame after the link", 30_000);
      const table = await b.page.evaluate(() => window.arcadeTables.table());
      check("B comes back by the link without game= and sits in the same room (room frame, window.arcadeTables.table())", back && table === `bomb_factory:${code}`, table);
      await until(b, "leave", "the waiting room");
      await shot(b, "back", LANDSCAPE.name, true);
    } catch (error) {
      drop.issues.push({ kind: "arena", text: String(error) });
    }
  }
  drop.seconds = (Date.now() - dropped) / 1000;

  const paced = blank("online-arena-pace");
  const begun = Date.now();
  rec = paced;
  let step = "open the page";
  const scene = async () => {
    const c = await open({ ...LANDSCAPE, dpr: 1, touch: true }, "Vy");
    const { seed, api: url } = query;
    await c.d.open(site.url, { seed, api: url, game: "bomb_factory" }, 180_000);
    step = "open the room";
    await until(c, "friends", "Bomb Factory's chooser");
    await c.d.press("friends");
    await until(c, "create", "the friends screen");
    await c.d.press("create");
    await nameFirst(c.page, c.name);
    await until(c, "start", "the waiting room");
    step = "start with three bots";
    for (let i = 0; i < 3; i++) await c.d.press("slot_3");
    await c.d.press("start");
    await wait(c, () => count(c, "tick") >= 20, "ticks", 20_000, []);
    step = "time the presses";
    const zone = (await c.d.state()).targets.stick;
    paced.notes.push(pressLine("one person and three bots online, by thumb", await presses(c.page, { stick: { x: zone.x + zone.w / 2, y: zone.y + zone.h / 2 }, most: 14 })));
    step = "take the ping's stills";
    await c.page.evaluate(() => (document.fullscreenElement ? document.exitFullscreen() : null));
    await c.d.frames(2);
    for (const view of [{ name: "phone-landscape-small", width: 667, height: 375 }, LANDSCAPE]) {
      await turn(c, view);
      await c.d.frames(4);
      const { ping } = await probe(c);
      const { status, menu, pause, score } = (await c.d.state()).targets;
      const over = Object.entries({ menu, pause, score }).filter(([, r]) => !r || !status || (status.x < r.x + r.w && r.x < status.x + status.w && status.y < r.y + r.h && r.y < status.y + status.h)).map(([name]) => name);
      check(`${view.name}: the round trip is read from the inputs sent, on a server with no distance to it (probe ping)`, ping && ping[0] <= 50 && ping[1] <= 150, `${ping} ms`);
      check(`${view.name}: the status panel has its third row, the ping, and is on the screen`, status && status.h >= 100 && status.x >= 0 && status.y >= 0 && status.x + status.w <= view.width && status.y + status.h <= view.height, JSON.stringify(status));
      check(`${view.name}: the status panel with the ping is clear of the menu, pause and score (the targets)`, over.length === 0, `over or missing: ${over.join(", ") || "none"}; ${JSON.stringify({ status, menu, pause, score })}`);
      await shot(c, "ping", view.name, false);
    }
    for (const slow of [1, 4]) {
      step = `measure with the CPU ${slow}x slower`;
      await c.d.cdp.send("Emulation.setCPUThrottlingRate", { rate: slow });
      await sleep(500);
      paced.notes.push(line(`one person and three bots online, DPR 1, CPU ${slow}x slower`, pace(await sample(c.page, 6000))));
    }
    step = "wait for the round's end";
    await wait(c, () => count(c, "end") === 1, "the paced round's end", 150_000, []);
  };
  try {
    await within(PACE_MS, "the paced round", scene());
  } catch (error) {
    paced.issues.push({ kind: "arena", text: `${step}: ${error}` });
  }
  paced.seconds = (Date.now() - begun) / 1000;
  for (const p of players) await within(30_000, "closing a page", p.context.close()).catch(() => {});
  rec = round;
  check("the wrong code's 404 is the one browser error the join logs (console)", expected[404] === 1, `${expected[404]} seen`);
  rec = drop;
  if (!drop.issues.length) check("the refused comeback's 409 is the one browser error the drop logs (console)", expected[409] === 1, `${expected[409]} seen`);
  for (const r of [round, drop, paced]) {
    r.ok = !r.issues.length && r.checks.every((c) => c.ok);
    printRecord(r);
  }
  return [round, drop, paced];
};
