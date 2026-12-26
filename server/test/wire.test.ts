import { env, runInDurableObject } from "cloudflare:test";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CLOSE_DAILY_HANDS, CLOSE_SIGNED_OUT, CLOSE_TABLE_CLOSED, CLOSE_TABLES_FULL, CLOSE_TOO_MANY, QUAYS_VERSION, RUN_FINISH_PATH, TABLE_JOIN_PATH, TABLE_RESUME_PATH } from "../src/gen/proto";
import { CLOCK, PRACTICE, ROOMS, SOCKET_LIMITS } from "../src/tables/config";
import { TABLE_LIMITS } from "../src/limits/budgets";
import { CALL, CHECK, FOLD, RULES } from "../src/tables/rules";
import { dayOf, utcDayOf } from "../src/shared/time";
import { setHands, setTableWrites, tableRows, tableWrites } from "./connection-helpers";
import { call, newAccount, NOW } from "./helpers";
import { internals, snapshot, vars } from "./seams";
import { advance, Msg, plainDeals, Player, privateRoom, settle, skew } from "./tables-helpers";
import { wireControl } from "./wire";

const SHARE_BASE = "https://share.test/?room=";
const realNow = Date.now;
let release = () => {};
beforeAll(async () => {
  env.SHARE_BASE = SHARE_BASE;
  const proto = await runInDurableObject(env.LOBBY.get(env.LOBBY.idFromName("wire")), (_l, state) => Object.getPrototypeOf(state.storage));
  const { setAlarm, getAlarm, deleteAlarm } = proto;
  const held = new WeakMap<object, number>();
  proto.setAlarm = async function (at: number | Date) {
    held.set(this, Number(at));
  };
  proto.getAlarm = async function () {
    return held.get(this) ?? null;
  };
  proto.deleteAlarm = async function () {
    held.delete(this);
  };
  release = () => {
    Object.assign(proto, { setAlarm, getAlarm, deleteAlarm });
    delete env.SHARE_BASE;
  };
});
afterAll(() => release());
beforeEach(() => {
  Date.now = () => NOW;
  wireControl({ clock: NOW, alarms: "run only by a step", shareBase: SHARE_BASE });
});
afterEach(() => {
  Date.now = realNow;
});

const tienLen = (s: Msg) => (s.hand.trick === null ? { t: "play", cards: Number(BigInt(s.hand.mine) & -BigInt(s.hand.mine)), ply: s.hand.ply } : { t: "pass", ply: s.hand.ply });
const poker = (s: Msg) => ({ t: "act", move: s.hand.toCall > 0 ? CALL : CHECK, ply: s.hand.ply });
const dealt = (n: number) => (s: Msg) => s.phase === "playing" && s.hand.n === n;
const cardsOf = (mask: number) => [...BigInt(mask).toString(2)].reverse().flatMap((bit, i) => (bit === "1" ? [i] : []));
const rank = (card: number) => Math.floor(card / 4);
const refused = (p: Player, from = 0) => p.inbox.slice(from).flatMap((m) => (m.t !== "refused" ? [] : [m.for === undefined ? m.reason : `${m.for}: ${m.reason}`]));

async function until(test: () => boolean | Promise<boolean>): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (await test()) return;
    await settle(25);
  }
  throw new Error(`never: ${test}`);
}

async function synced(p: Player): Promise<void> {
  const from = p.inbox.length;
  p.send({ t: "ping" });
  await until(() => p.inbox.slice(from).some((m) => m.t === "pong"));
}

const offline = (p: Player) => until(() => snapshot(p.table, (v) => v.state!.seats.some((x) => x.account === p.id && x.offlineSince !== null)));

async function quiet(players: Player[], past: (s: Msg) => boolean): Promise<Msg> {
  let s = players[0].state;
  await until(() => {
    const all = players.map((p) => p.state);
    s = all[0];
    const waits = s.phase === "results" || (s.phase === "playing" && players.some((p) => p.state.you === s.hand.turn));
    return past(s) && waits && all.every((x) => x.phase === s.phase && x.hand?.n === s.hand?.n && x.hand?.ply === s.hand?.ply);
  });
  return s;
}

async function handOut(players: Player[], move: (s: Msg) => unknown, n = 1): Promise<Msg> {
  let s = await quiet(players, dealt(n));
  for (let guard = 0; guard < 300 && s.phase !== "results"; guard++) {
    const p = players.find((x) => x.state.you === s.hand.turn)!;
    const ply = s.hand.ply;
    const m = move(p.state);
    if (m === null) await advance(p.table, CLOCK.auto);
    else {
      await skew(p.table, 1_000);
      p.send(m);
    }
    s = await quiet(players, (x) => x.phase === "results" || x.hand.ply > ply);
  }
  expect(s.phase).toBe("results");
  return s;
}

async function pokerRoom(seats = 4): Promise<Player[]> {
  const host = await Player.make();
  expect((await host.join("/v1/tables/rooms", { room: "beginner", game: "poker", seats })).status).toBe(200);
  await plainDeals(host.table);
  wireControl({ table: host.table, stakes: "off" });
  await vars(host.table, { TABLE_STAKES: "off" });
  const guest = await Player.make();
  expect((await guest.join(TABLE_JOIN_PATH, { code: host.state.code })).status).toBe(200);
  return [host, guest];
}

describe("accounts", () => {
  it("made without sign-up; me, nickname, recovery, a new code, sign-out; refusals", async () => {
    expect((await call("GET", "/v1/health")).status).toBe(200);
    const a = await newAccount();
    expect((await call("POST", "/v1/me", { key: a.key })).status).toBe(200);
    expect((await call("POST", "/v1/me/nickname", { key: a.key, body: { nickname: "  Minh  Châu " } })).status).toBe(200);
    expect((await call("POST", "/v1/me/nickname", { key: a.key, body: { nickname: "   " } })).status).toBe(400);
    expect((await call("POST", "/v1/me/nickname", { key: a.key, body: { nickname: 5 } })).status).toBe(400);
    const other = await call("POST", "/v1/recover", { body: { code: a.recovery.toLowerCase().replace(/-/g, " ") } });
    expect(other.status).toBe(200);
    expect((await call("POST", "/v1/recover", { body: { code: "short" } })).status).toBe(404);
    expect((await call("POST", "/v1/me/recovery", { key: other.data.key })).status).toBe(200);
    expect((await call("POST", "/v1/recover", { body: { code: a.recovery } })).status).toBe(404);
    expect((await call("POST", "/v1/signout", { key: other.data.key })).status).toBe(409);
    expect((await call("POST", "/v1/me")).status).toBe(401);
    expect((await call("POST", "/v1/me", { key: a.key })).status).toBe(401);
    expect((await call("POST", "/v1/me", { key: "nak_" + "A".repeat(43) })).status).toBe(401);
  });
});

describe("runs", () => {
  it("a ticket and a finish, refused finishes, the weekly board", async () => {
    const a = await newAccount();
    await call("POST", "/v1/me/nickname", { key: a.key, body: { nickname: "Lan" } });
    const t = await call("POST", "/v1/runs", { key: a.key, body: { game: "hook_miner" } });
    expect(t.status).toBe(201);
    const finish = (ticket: string, body: object, at: number) => call("POST", RUN_FINISH_PATH, { key: a.key, body: { ticket, ...body }, now: NOW + at });
    expect((await finish(t.data.ticket, { score: 1200, won: false, seconds: 90 }, 90_000)).status).toBe(200);
    expect((await finish(t.data.ticket, { score: 1200, won: false, seconds: 90 }, 91_000)).status).not.toBe(200);
    expect((await call("POST", "/v1/runs", { key: a.key, body: { game: "chess" } })).status).toBe(400);
    const fast = await call("POST", "/v1/runs", { key: a.key, body: { game: "link_tiles" }, now: NOW + 100_000 });
    await finish(fast.data.ticket, { score: 999_999, won: false, seconds: 2 }, 102_000);
    expect((await call("POST", "/v1/leaderboard", { now: NOW + 200_000 })).status).toBe(200);
    expect((await call("POST", "/v1/leaderboard", { key: a.key, now: NOW + 200_000 })).status).toBe(200);
  });
});

describe("tiến lên", () => {
  it("quick join, the wait, bots fill, a full hand with bots, again", async () => {
    const p = await Player.make();
    expect((await p.join("/v1/tables/quick", { room: "beginner" })).status).toBe(200);
    await plainDeals(p.table);
    expect(p.state.phase).toBe("waiting");
    await advance(p.table, CLOCK.publicFill + 1);
    const end = await handOut([p], tienLen);
    expect(end.result.finish.length).toBe(4);
    p.send({ t: "again" });
    await quiet([p], dealt(2));
  });

  it("a private room: join by code, host controls, a guest's refusals, kick, a full hand with two people, setup, start again", async () => {
    const [host, guest] = await privateRoom(1);
    expect((await (await Player.make()).join(TABLE_JOIN_PATH, { code: "ZZZZZZZZ" })).status).toBe(404);
    const third = await Player.make();
    expect((await third.join(TABLE_JOIN_PATH, { code: host.state.code.toLowerCase() })).status).toBe(200);
    host.send({ t: "auto", on: false });
    host.send({ t: "practice", points: 20 });
    host.send({ t: "rules", rules: RULES.defaults | RULES.noTwoFinish });
    host.send({ t: "seat", seat: 3, bot: 2 });
    await synced(host);
    guest.send({ t: "start" });
    guest.send({ t: "rules", rules: 0 });
    guest.send({ t: "kick", seat: third.state.you });
    await synced(guest);
    host.send({ t: "kick", seat: third.state.you });
    await until(() => third.closedWith === 4004);
    await synced(host);
    expect((await third.join(TABLE_JOIN_PATH, { code: host.state.code })).status).toBe(403);
    await skew(host.table, 10_000);
    host.send({ t: "start" });
    const end = await handOut([host, guest], tienLen);
    expect(end.result.finish.length).toBe(3);
    host.send({ t: "setup" });
    await synced(host);
    await skew(host.table, 10_000);
    host.send({ t: "start" });
    await quiet([host, guest], dealt(2));
  });

  it("chat, the chat log on coming back, reactions, stickers and throws; the host turns them off; leave", async () => {
    const [host, guest] = await privateRoom(1);
    host.send({ t: "chat", text: "  Chào cả nhà! 🙂 " });
    host.send({ t: "chat", text: "again, too soon" });
    await synced(host);
    guest.send({ t: "chat", text: "ab".repeat(126) });
    guest.send({ t: "chat", text: 42 });
    guest.send({ t: "react", id: 2 });
    guest.send({ t: "react", id: 99 });
    await synced(guest);
    await skew(host.table, 3_000);
    guest.send({ t: "chat", text: "chơi thôi" });
    guest.send({ t: "sticker", id: 3 });
    await synced(guest);
    host.send({ t: "throw", item: 1, to: guest.state.you });
    await synced(host);
    guest.close();
    await offline(guest);
    const back = new Player(guest.id, guest.key);
    expect((await back.join(TABLE_JOIN_PATH, { code: host.state.code })).status).toBe(200);
    await skew(host.table, 10_000);
    host.send({ t: "chatcfg", on: false });
    host.send({ t: "funcfg", on: false });
    await synced(host);
    back.send({ t: "chat", text: "still here?" });
    back.send({ t: "sticker", id: 1 });
    back.send({ t: "chatcfg", on: true });
    await synced(back);
    back.send({ t: "leave" });
    await until(() => back.closedWith === 1000);
    await synced(host);
  });

  it("refusals and close codes: bad frames, out of turn, stale ply, a second tab, a used ticket, too many refusals, too large", async () => {
    const [host, guest] = await privateRoom(1);
    host.send({ t: "start" });
    const s = await quiet([host, guest], dealt(1));
    const mover = s.hand.turn === host.state.you ? host : guest;
    const idle = mover === host ? guest : host;
    idle.ws!.send("{not json");
    idle.send({ t: "dance" });
    idle.send({ t: "pass", ply: s.hand.ply });
    await synced(idle);
    mover.send({ t: "play", cards: 1, ply: s.hand.ply + 5 });
    mover.send({ t: "play", cards: "all", ply: s.hand.ply });
    await synced(mover);
    await skew(host.table, 10_000);
    const r = await call("POST", TABLE_RESUME_PATH, { key: idle.key, body: { table: host.table } });
    expect(r.status).toBe(200);
    const first = idle.ws!;
    let replaced = 0;
    first.addEventListener("close", (e) => {
      replaced = e.code;
    });
    await idle.connect(r.data.ticket);
    await until(() => replaced === 4001);
    await expect(idle.connect(r.data.ticket)).rejects.toThrow(/403/);
    await synced(idle);
    await skew(host.table, 10_000);
    for (let i = 0; i <= SOCKET_LIMITS.refusalsPer10s; i++) idle.ws!.send(JSON.stringify({ t: "dance" }));
    await until(() => idle.closedWith === 4008);
    await offline(idle);
    await skew(host.table, 10_000);
    mover.ws!.send(JSON.stringify({ t: "chat", text: "x".repeat(SOCKET_LIMITS.maxBytes) }));
    await until(() => mover.closedWith === 4009);
  });

  it("reconnect mid-hand: the seat waits, bots play for it, resume brings back the same seat and hand", async () => {
    const p = await Player.make();
    await p.join("/v1/tables/rooms", { room: "masters" });
    await plainDeals(p.table);
    p.send({ t: "start" });
    const first = await quiet([p], dealt(1));
    await skew(p.table, 1_000);
    p.send(tienLen(first));
    const before = await quiet([p], (x) => x.phase === "playing" && x.hand.ply > first.hand.ply);
    p.close();
    await offline(p);
    await advance(p.table, CLOCK.away + 1);
    await until(() => internals(p.table, (t: any) => t.runAt === null && t.state.hand.moves.length > before.hand.ply && t.turnNow() === before.you));
    expect((await p.join(TABLE_RESUME_PATH, { table: p.table })).status).toBe(200);
    const after = await quiet([p], dealt(before.hand.n));
    expect(after.you).toBe(before.you);
  });

  it("alone in a private room: the host's refusals, an already, empty seats, too few, the room closes (4002)", async () => {
    const [host] = await privateRoom(0);
    host.send({ t: "pass", ply: 0 });
    host.send({ t: "auto", on: true });
    host.send({ t: "chatcfg", on: true });
    host.send({ t: "funcfg", on: true });
    host.send({ t: "practice", points: PRACTICE.defaultPoints });
    await synced(host);
    await skew(host.table, 10_000);
    host.send({ t: "seat", seat: host.state.seats.length, bot: 0 });
    host.send({ t: "chat", text: "   " });
    for (let seat = 1; seat < host.state.seats.length; seat++) host.send({ t: "seat", seat, bot: -1 });
    host.send({ t: "start" });
    await synced(host);
    expect(refused(host)).toEqual(["pass: not_playing", "auto: not_now", "chatcfg: not_now", "funcfg: not_now", "already", "seat: bad_seat", "chat: empty", "start: too_few"]);
    await advance(host.table, CLOCK.lonely + 1);
    await until(() => host.closedWith === CLOSE_TABLE_CLOSED);
  });

  it("two people, no bots: rule refusals, a third waits, the leader keeps the lead, auto-finish, PLAY AGAIN from one", async () => {
    const [host, guest] = await privateRoom(1);
    for (let seat = 2; seat < host.state.seats.length; seat++) host.send({ t: "seat", seat, bot: -1 });
    await synced(host);
    await skew(host.table, 10_000);
    host.send({ t: "start" });
    const s = await quiet([host, guest], dealt(1));
    expect(s.hand.seated).toBe(0b11);
    const leader = s.hand.turn === host.state.you ? host : guest;
    const other = leader === host ? guest : host;
    expect(leader.state.hand.mustInclude).not.toBeNull();
    const held = cardsOf(leader.state.hand.mine);
    const gap = held.findIndex((card, i) => card !== i);
    const from = leader.inbox.length;
    leader.send({ t: "pass", ply: s.hand.ply });
    leader.send({ t: "play", cards: 2 ** (gap < 0 ? held.length : gap), ply: s.hand.ply });
    leader.send({ t: "play", cards: 2 ** held[0] + 2 ** held[held.length - 1], ply: s.hand.ply });
    leader.send({ t: "play", cards: 2 ** held[1], ply: s.hand.ply });
    await synced(leader);
    expect(refused(leader, from)).toEqual(["pass: cannot_pass_lead", "play: not_in_hand", "play: not_a_combination", "play: must_include_lowest"]);
    await skew(host.table, 10_000);
    const third = await Player.make();
    expect((await call("POST", "/v1/me/nickname", { key: third.key, body: { nickname: "Mai" } })).status).toBe(200);
    expect(await third.join(TABLE_JOIN_PATH, { code: host.state.code })).toMatchObject({ status: 200, data: { seat: -1, waiting: 2 } });
    expect([third.state.you, third.state.waiting, third.state.seats[2].next]).toEqual([-1, 2, "Mai"]);
    third.send({ t: "sticker", id: 0 });
    third.send({ t: "leave" });
    await until(() => third.closedWith === 1000);
    expect(refused(third)).toEqual(["sticker: not_seated"]);
    leader.send({ t: "play", cards: 2 ** held[0], ply: s.hand.ply });
    const led = await quiet([host, guest], (x) => x.phase === "playing" && x.hand.ply > s.hand.ply);
    const theirs = cardsOf(other.state.hand.mine);
    const pair = theirs.findIndex((card, i) => i > 0 && rank(card) === rank(theirs[i - 1]));
    expect(pair).toBeGreaterThan(0);
    const at = other.inbox.length;
    other.send({ t: "play", cards: 2 ** theirs[pair - 1] + 2 ** theirs[pair], ply: led.hand.ply });
    await synced(other);
    expect(refused(other, at)).toEqual(["play: does_not_beat"]);
    const end = await handOut([host, guest], (x) => (x.hand.auto ? null : tienLen(x)));
    expect(leader.inbox.some((m) => m.t === "state" && m.hand?.auto === true)).toBe(true);
    expect(end.last).toMatchObject({ seat: leader.state.you, auto: true });
    host.send({ t: "again" });
    await synced(host);
    await synced(guest);
    expect(host.state.seats[host.state.you].ready).toBe(true);
  });

  it("a deal won outright with stakes: coins held and settled, a new account that cannot stake", async () => {
    const host = await Player.make({ aged: true });
    expect((await host.join("/v1/tables/rooms", { room: "beginner" })).status).toBe(200);
    await plainDeals(host.table, true);
    const guest = await Player.make({ aged: true });
    const fresh = await Player.make();
    for (const p of [guest, fresh]) expect((await p.join(TABLE_JOIN_PATH, { code: host.state.code })).status).toBe(200);
    const all = [host, guest, fresh];
    expect(all.map((p) => p.state.you)).toEqual([0, 1, 2]);
    host.send({ t: "start" });
    const end = await quiet(all, (x) => x.phase === "results");
    expect(end.result.instant).not.toBeNull();
    expect(end.result.plies).toBe(0);
    expect(end.result.coins.map((c: number | null) => (c === null ? null : typeof c))).toEqual(["number", "number", null, null]);
    expect(end.seats.map((x: Msg) => x.staked)).toEqual([true, true, false, false]);
    expect(all.map((p) => p.state.stake.mine)).toEqual([ROOMS.beginner.hold, ROOMS.beginner.hold, 0]);
    expect(all.map((p) => p.state.stake.reason)).toEqual([null, null, "new_account"]);
    for (const p of all) await synced(p);
  });

  it("a public table: chat is for private rooms, not playing yet, a hand cut short, resume, too many messages (4008)", async () => {
    const p = await Player.make();
    expect((await p.join("/v1/tables/quick", { room: "masters" })).status).toBe(200);
    await plainDeals(p.table);
    p.send({ t: "chat", text: "hi" });
    p.send({ t: "play", cards: 1, ply: 0 });
    await synced(p);
    expect(refused(p)).toEqual(["chat: chat_private_only", "play: not_playing"]);
    await advance(p.table, CLOCK.publicFill + 1);
    await quiet([p], dealt(1));
    await advance(p.table, CLOCK.handMax + 1);
    const end = await quiet([p], (x) => x.phase === "results");
    expect(end.result.aborted).toBe("too_long");
    expect(Object.keys(end.result)).toEqual(["n", "plies", "units", "coins", "finish", "instant", "aborted"]);
    p.close();
    await offline(p);
    expect((await p.join(TABLE_RESUME_PATH, { table: p.table })).status).toBe(200);
    const from = p.inbox.length;
    for (let i = 0; i <= SOCKET_LIMITS.hardPer10s; i++) p.send({ t: "ping" });
    await until(() => p.closedWith === CLOSE_TOO_MANY);
    expect(p.inbox.slice(from).filter((m) => m.t === "pong").length).toBe(SOCKET_LIMITS.hardPer10s);
  });

  it("closed at the deal: signed out (4003), a revoked key's socket (401), the day's hands (4005, 429), the tables full (4006, 429)", async () => {
    const room = async (p: Player) => expect((await p.join("/v1/tables/rooms", { room: "beginner" })).status).toBe(200);
    const startClosedWith = async (p: Player, code: number) => {
      p.send({ t: "start" });
      await until(() => p.closedWith === code);
    };
    const a = await newAccount();
    const out = new Player(a.id, a.key);
    await room(out);
    const back = await call("POST", TABLE_RESUME_PATH, { key: a.key, body: { table: out.table } });
    expect(back.status).toBe(200);
    const other = await call("POST", "/v1/recover", { body: { code: a.recovery } });
    expect((await call("POST", "/v1/me/recovery", { key: other.data.key })).status).toBe(200);
    await expect(out.connect(back.data.ticket)).rejects.toThrow(/401 \{"error":"key_revoked"\}/);
    await startClosedWith(out, CLOSE_SIGNED_OUT);

    const tired = await Player.make();
    await room(tired);
    wireControl({ handsToday: TABLE_LIMITS.handsPerAccountDay });
    await setHands(tired.id, dayOf(NOW), TABLE_LIMITS.handsPerAccountDay);
    await startClosedWith(tired, CLOSE_DAILY_HANDS);
    expect(await tired.join("/v1/tables/rooms", { room: "beginner" })).toMatchObject({ status: 429, data: { error: "daily_hands" } });

    const late = await Player.make();
    await room(late);
    const day = utcDayOf(NOW);
    const writes = await tableWrites(day);
    const rows = await tableRows(day);
    try {
      wireControl({ tableWritesToday: TABLE_LIMITS.writesAllTablesDay });
      await setTableWrites(day, TABLE_LIMITS.writesAllTablesDay, rows);
      await startClosedWith(late, CLOSE_TABLES_FULL);
      expect(await late.join("/v1/tables/quick", { room: "beginner" })).toMatchObject({ status: 429, data: { error: "tables_full" } });
    } finally {
      wireControl({ tableWritesToday: "put back" });
      await setTableWrites(day, writes, rows);
    }
  });
});

describe("poker", () => {
  it("quick join, bots fill, a full hand with bots", async () => {
    const p = await Player.make();
    expect((await p.join("/v1/tables/quick", { room: "standard", game: "poker" })).status).toBe(200);
    await plainDeals(p.table);
    await advance(p.table, CLOCK.publicFill + 1);
    await handOut([p], poker);
  });

  it("a private room: join by code, practice chips and blind, a bot seat, a full hand with two people, a sticker, again", async () => {
    const [host, guest] = await pokerRoom();
    host.send({ t: "practice", chips: 2000, blind: 50 });
    host.send({ t: "seat", seat: 2, bot: 1 });
    host.send({ t: "rules", rules: 0 });
    await synced(host);
    await skew(host.table, 10_000);
    host.send({ t: "start" });
    await handOut([host, guest], poker);
    guest.send({ t: "sticker", id: 5 });
    await synced(guest);
    host.send({ t: "again" });
    await synced(host);
    guest.send({ t: "again" });
    await quiet([host, guest], dealt(2));
  });

  it("reconnect mid-hand: resume brings back the same seat and cards", async () => {
    const [host, guest] = await pokerRoom();
    await skew(host.table, 10_000);
    host.send({ t: "start" });
    const s = await quiet([host, guest], dealt(1));
    guest.close();
    await offline(guest);
    expect((await guest.join(TABLE_RESUME_PATH, { table: host.table })).status).toBe(200);
    const back = await quiet([host, guest], dealt(1));
    expect(back.hand.ply).toBe(s.hand.ply);
  });

  it("heads-up: rule refusals, a raise, an all-in, a fold; a full room, the other game's code, no seat; a hand cut short", async () => {
    const both = await pokerRoom(2);
    const [host, guest] = both;
    host.send({ t: "start" });
    const pre = await quiet(both, dealt(1));
    const first = both.find((p) => p.state.you === pre.hand.turn)!;
    expect(first.state.hand.toCall).toBeGreaterThan(0);
    const from = first.inbox.length;
    first.send({ t: "act", move: CHECK, ply: pre.hand.ply });
    first.send({ t: "play", cards: 1, ply: pre.hand.ply });
    first.send({ t: "act", move: 1, ply: pre.hand.ply });
    first.send({ t: "act", move: pre.hand.minRaise, ply: pre.hand.ply });
    const raised = await quiet(both, (x) => x.phase === "playing" && x.hand.ply > pre.hand.ply);
    expect(refused(first, from)).toEqual(["act: cannot_check", "play: bad_input", "act: bad_raise"]);
    expect(raised.last).toEqual({ seat: first.state.you, move: pre.hand.minRaise, bot: false });
    const second = first === host ? guest : host;
    second.send({ t: "act", move: CALL, ply: raised.hand.ply });
    const flop = await quiet(both, (x) => x.phase === "playing" && x.hand.ply > raised.hand.ply);
    await skew(host.table, 10_000);
    const opener = both.find((p) => p.state.you === flop.hand.turn)!;
    expect(opener.state.hand.toCall).toBe(0);
    const at = opener.inbox.length;
    opener.send({ t: "act", move: CALL, ply: flop.hand.ply });
    opener.send({ t: "act", move: opener.state.hand.maxRaise, ply: flop.hand.ply });
    const allIn = await quiet(both, (x) => x.phase === "playing" && x.hand.ply > flop.hand.ply);
    expect(refused(opener, at)).toEqual(["act: nothing_to_call"]);
    expect(allIn.hand.stacks[opener.state.you]).toBe(0);
    both.find((p) => p !== opener)!.send({ t: "act", move: FOLD, ply: allIn.hand.ply });
    await quiet(both, (x) => x.phase === "results");
    const third = await Player.make();
    expect(await third.join(TABLE_JOIN_PATH, { code: host.state.code })).toMatchObject({ status: 409, data: { error: "table_full", message: "this room is full" } });
    expect(await third.join(TABLE_JOIN_PATH, { code: host.state.code, game: "tien_len" })).toMatchObject({ status: 409, data: { error: "wrong_game" } });
    expect(await third.join(TABLE_RESUME_PATH, { table: host.table })).toMatchObject({ status: 404, data: { error: "not_seated" } });
    host.send({ t: "again" });
    await synced(host);
    guest.send({ t: "again" });
    await quiet(both, dealt(2));
    await advance(host.table, CLOCK.handMax + 1);
    const cut = await quiet(both, (x) => x.phase === "results" && x.result.aborted !== null);
    expect([cut.hand, cut.result.aborted]).toEqual([null, "too_long"]);
    for (const p of both) await synced(p);
  });
});

describe("lantern_quays", () => {
  it("private room, two players, one roll", async () => {
    const game = "lantern_quays";
    const a = await Player.make();
    expect((await a.join("/v1/tables/rooms", { game, room: "standard" })).status).toBe(200);
    await plainDeals(a.table);
    const b = await Player.make();
    expect((await b.join(TABLE_JOIN_PATH, { code: (await a.latest()).code, game })).status).toBe(200);
    a.send({ t: "start" });
    await quiet([a, b], dealt(1));
    a.send({ t: "quays", v: QUAYS_VERSION, hand: 1, ply: 0, choice: 0 });
    const s = await quiet([a, b], (x) => x.hand?.ply === 1);
    expect(s.hand.choices).toEqual([0]);
    await synced(a);
  });
});
