import { env, runInDurableObject } from "cloudflare:test";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CLOCK, SOCKET_LIMITS } from "../src/tables/config";
import { CALL, CHECK, RULES } from "../src/tables/rules";
import { call, newAccount, NOW } from "./helpers";
import { advance, inside, Msg, plainDeals, Player, privateRoom, settle, skew } from "./tables-helpers";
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

const offline = (p: Player) => until(() => inside(p.table, (t) => t.state!.seats.some((x) => x.account === p.id && x.offlineSince !== null)));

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
    await skew(p.table, 1_000);
    p.send(move(p.state));
    s = await quiet(players, (x) => x.phase === "results" || x.hand.ply > ply);
  }
  expect(s.phase).toBe("results");
  return s;
}

async function pokerRoom(): Promise<Player[]> {
  const host = await Player.make();
  expect((await host.join("/v1/tables/rooms", { room: "beginner", game: "poker", seats: 4 })).status).toBe(200);
  await plainDeals(host.table);
  wireControl({ table: host.table, stakes: "off" });
  await inside(host.table, (t: any) => {
    t.env = { ...t.env, TABLE_STAKES: "off" };
  });
  const guest = await Player.make();
  expect((await guest.join(`/v1/tables/rooms/${host.state.code}`)).status).toBe(200);
  return [host, guest];
}

describe("accounts", () => {
  it("made without sign-up; me, nickname, recovery, a new code, sign-out; refusals", async () => {
    expect((await call("GET", "/v1/health")).status).toBe(200);
    const a = await newAccount();
    expect((await call("GET", "/v1/me", { key: a.key })).status).toBe(200);
    expect((await call("PUT", "/v1/me/nickname", { key: a.key, body: { nickname: "  Minh  Châu " } })).status).toBe(200);
    expect((await call("PUT", "/v1/me/nickname", { key: a.key, body: { nickname: "   " } })).status).toBe(400);
    expect((await call("PUT", "/v1/me/nickname", { key: a.key, body: { nickname: 5 } })).status).toBe(400);
    const other = await call("POST", "/v1/recover", { body: { code: a.recovery.toLowerCase().replace(/-/g, " ") } });
    expect(other.status).toBe(200);
    expect((await call("POST", "/v1/recover", { body: { code: "short" } })).status).toBe(404);
    expect((await call("POST", "/v1/me/recovery", { key: other.data.key })).status).toBe(200);
    expect((await call("POST", "/v1/recover", { body: { code: a.recovery } })).status).toBe(404);
    expect((await call("POST", "/v1/signout", { key: other.data.key })).status).toBe(409);
    expect((await call("GET", "/v1/me")).status).toBe(401);
    expect((await call("GET", "/v1/me", { key: a.key })).status).toBe(401);
    expect((await call("GET", "/v1/me", { key: "nak_" + "A".repeat(43) })).status).toBe(401);
  });
});

describe("runs", () => {
  it("a ticket and a finish, refused finishes, the weekly board", async () => {
    const a = await newAccount();
    await call("PUT", "/v1/me/nickname", { key: a.key, body: { nickname: "Lan" } });
    const t = await call("POST", "/v1/runs", { key: a.key, body: { game: "hook_miner" } });
    expect(t.status).toBe(201);
    const finish = (ticket: string, body: unknown, at: number) => call("POST", `/v1/runs/${ticket}/finish`, { key: a.key, body, now: NOW + at });
    expect((await finish(t.data.ticket, { score: 1200, won: false, seconds: 90 }, 90_000)).status).toBe(200);
    expect((await finish(t.data.ticket, { score: 1200, won: false, seconds: 90 }, 91_000)).status).not.toBe(200);
    expect((await call("POST", "/v1/runs", { key: a.key, body: { game: "chess" } })).status).toBe(400);
    const fast = await call("POST", "/v1/runs", { key: a.key, body: { game: "bomb_maze" }, now: NOW + 100_000 });
    await finish(fast.data.ticket, { score: 999_999, won: false, seconds: 2 }, 102_000);
    expect((await call("GET", "/v1/leaderboard", { now: NOW + 200_000 })).status).toBe(200);
    expect((await call("GET", "/v1/leaderboard", { key: a.key, now: NOW + 200_000 })).status).toBe(200);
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
    expect((await (await Player.make()).join("/v1/tables/rooms/ZZZZZZZZ")).status).toBe(404);
    const third = await Player.make();
    expect((await third.join(`/v1/tables/rooms/${host.state.code.toLowerCase()}`)).status).toBe(200);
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
    expect((await third.join(`/v1/tables/rooms/${host.state.code}`)).status).toBe(403);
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
    expect((await back.join(`/v1/tables/rooms/${host.state.code}`)).status).toBe(200);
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
    const r = await call("POST", `/v1/tables/${host.table}/resume`, { key: idle.key, body: {} });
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
    await until(() => inside(p.table, (t: any) => t.runAt === null && t.state.hand.moves.length > before.hand.ply && t.turnNow() === before.you));
    expect((await p.join(`/v1/tables/${p.table}/resume`)).status).toBe(200);
    const after = await quiet([p], dealt(before.hand.n));
    expect(after.you).toBe(before.you);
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
    expect((await guest.join(`/v1/tables/${host.table}/resume`)).status).toBe(200);
    const back = await quiet([host, guest], dealt(1));
    expect(back.hand.ply).toBe(s.hand.ply);
  });
});
