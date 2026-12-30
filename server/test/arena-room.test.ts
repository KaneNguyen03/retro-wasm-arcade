import { env as production } from "cloudflare:test";
import { afterEach, describe, expect, it } from "vitest";
import { judgeArena } from "../src/core";
import { ARENA_ANIMALS, ARENA_BOT_TAKES, ARENA_MAPS, ARENA_RANDOM_MAP, ARENA_SEAT_MESSAGES, ARENA_WIRE_VERSION, CLOSE_DAILY_HANDS, CLOSE_REPLACED, CLOSE_SIGNED_OUT, CLOSE_TABLE_CLOSED, CLOSE_TOO_LARGE, CLOSE_TOO_MANY } from "../src/gen/proto";
import { arenaPoints } from "../src/runs/games";
import { open as realOpen, result, revoked, seats } from "../src/services/calls";
import { sha256 } from "../src/shared/crypto";
import { AFTER_CLOSE_MOST, COUNTDOWN_TICKS, UNWATCHED_TICKS, WAITING_MESSAGES } from "../../services/arena/src/room";
import { type ArenaTick, readRoomMsg, readTick } from "../../services/arena/src/wire";
import { admitted, newAccount, NOW } from "./helpers";

type Call = { call: string; body: Record<string, any>; at: number };
type Client = { account: string; ws: WebSocket; inbox: any[]; ticks: ArenaTick[]; closed: number | null };
type Hook = { lost: boolean | null; made: number | null; room: { code: string; host: string; map?: number } | null; saved: { tries: number; next: number; body: { round: string; ranks: unknown[] } }[]; alarm: number | null; now: number; countdown: boolean };

const [MINUTE, HOUR, DAY] = [60_000, 3_600_000, 86_400_000];
const open: typeof realOpen = async (e, game, b, now, mint) => {
  await admitted(b.seats, now);
  return realOpen(e, game, b, now, mint);
};
const HASH = '{"t":"in","i":"","k":1,"h":"0000000000000000"}';
let made = 0;
const unread: string[] = [];
afterEach(() => expect(unread.splice(0), "what the room sent that neither proto's tick nor its room message reads").toEqual([]));
const fresh = (prefix: string) => `${prefix}${String(++made).padStart(4, "0")}`.padEnd(22, "x");
const env = { ...production };
const room = (code: string) => env.ARENA_ROOMS.get(env.ARENA_ROOMS.idFromName(code));
const control = (path: string, body?: unknown) => env.FAKE_PLATFORM.fetch(`https://fake${path}`, body === undefined ? undefined : { method: "POST", body: JSON.stringify(body) });
const program = (call: string, scope: string, ...answers: unknown[]) => control("/program", { call, scope, answers });
const all = async (): Promise<Call[]> => (await (await control("/calls")).json()) as Call[];
const calls = async (call: string, scope: string): Promise<Call[]> => (await all()).filter((c) => c.call === call && (c.body.room ?? c.body.key) === scope);
const keyOf = (account: string) => [...account].map((c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join("").padEnd(64, "0");
const hook = async (code: string, query = ""): Promise<Hook> => (await room(code).fetch(`https://room/test?${query}`)).json();
const socket = (code: string, ticket: string) => room(code).fetch(`https://room/socket?ticket=${ticket}`, { headers: { upgrade: "websocket" } });
const ticketOf = async (res: Response) => ((await res.json()) as { ticket: string }).ticket;

async function until(check: () => boolean | Promise<boolean>, what: string, ms = 20_000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    if (await check()) return;
    await new Promise((done) => setTimeout(done, 10));
  }
  throw new Error(`waited in vain for ${what}`);
}

function admit(code: string, account: string, create = false, key = keyOf(account), name = account.slice(0, 6)): Promise<Response> {
  return room(code).fetch("https://room/admit", { method: "POST", body: JSON.stringify({ account, name, keyHash: key, ipKey: "b".repeat(32), code, create, v: ARENA_WIRE_VERSION }) });
}

async function join(code: string, create = false, account = fresh("acct"), key = keyOf(account), name?: string): Promise<Client> {
  const res = await socket(code, await ticketOf(await admit(code, account, create, key, name)));
  expect(res.status).toBe(101);
  const ws = res.webSocket!;
  ws.accept();
  const client: Client = { account, ws, inbox: [], ticks: [], closed: null };
  ws.addEventListener("message", (e) => {
    const raw = String(e.data);
    const [tick, said] = [readTick(raw), readRoomMsg(raw)];
    if (tick) client.ticks.push(tick);
    else if (said) client.inbox.push(said);
    else unread.push(raw);
  });
  ws.addEventListener("close", (e) => {
    client.closed = e.code;
  });
  return client;
}

async function table(people: number, code = fresh("room").slice(0, 10)): Promise<{ code: string; clients: Client[] }> {
  const clients = [await join(code, true)];
  for (let i = 1; i < people; i++) clients.push(await join(code));
  await until(() => clients.every((c) => c.inbox.some((m) => m.t === "room" && m.seats.length === people)), "everyone seated");
  return { code, clients };
}

const said = (c: Client, t: string) => c.inbox.filter((m) => m.t === t);
const ended = (c: Client) => said(c, "end").length > 0 || said(c, "void").length > 0;
const hosts = (c: Client) => said(c, "room").at(-1)?.host === true;
const start = (c: Client, bots: number) => c.ws.send(JSON.stringify({ t: "start", bots }));
const pick = (c: Client, map: unknown) => c.ws.send(JSON.stringify({ t: "pick", map }));
const choose = (c: Client, id: unknown, more: Record<string, unknown> = {}) => c.ws.send(JSON.stringify({ t: "animal", id, ...more }));
const lastSeats = async (code: string) => (await calls("seats", code)).at(-1)!.body;

async function realPeople(n: number): Promise<{ account: string; key: string }[]> {
  const people: { account: string; key: string }[] = [];
  for (let i = 0; i < n; i++) {
    const a = await newAccount();
    people.push({ account: a.id, key: await sha256(a.key) });
  }
  return people;
}

function logOf(ticks: ArenaTick[], players: number, map: number, animals: number[]): Uint8Array {
  const log = new Uint8Array(12 + 7 * ticks.length);
  log.set([3, players, map, animals.reduceRight((bits, animal) => (bits << 2) | animal, 0)]);
  ticks.forEach((t, i) => {
    const bits = t.codes.reduceRight((b, c) => (b << 6) | c, 0);
    log.set([bits & 255, (bits >> 8) & 255, (bits >> 16) & 255], 12 + 7 * i);
    new DataView(log.buffer).setUint32(15 + 7 * i, t.random, true);
  });
  return log;
}

const verdictOf = (ticks: ArenaTick[], players: number, map = 0, animals = [0, 1, 2, 3].slice(0, players)) => JSON.parse(String(judgeArena(logOf(ticks, players, map, animals), false))) as { ranks: number[]; bots: number; hash: string };

async function resultOf(code: string, n = 1): Promise<Call> {
  await until(async () => (await calls("result", code)).length >= n, "the result", 40_000);
  return (await calls("result", code))[n - 1];
}

describe("a bomb arena room: seats by ticket, the host and the code", () => {
  it("admits by one-use ticket, after asking the platform whether the key is revoked, and reports its seats", async () => {
    const code = fresh("room").slice(0, 10);
    expect((await admit(code, fresh("acct"))).status).toBe(404);
    const host = await join(code, true);
    expect((await admit(code, fresh("acct"), true)).status).toBe(409);
    const turned = fresh("acct");
    const ticket = await ticketOf(await admit(code, turned));
    await program("revoked", keyOf(turned), { answer: "ok", revoked: true });
    expect((await socket(code, ticket)).status).toBe(401);
    expect((await socket(code, ticket)).status).toBe(403);
    const late = fresh("acct");
    const other = await ticketOf(await admit(code, late));
    await program("revoked", keyOf(late), "fail");
    expect((await socket(code, other)).status).toBe(503);
    const guests = [await join(code), await join(code), await join(code)];
    expect((await admit(code, fresh("acct"))).status).toBe(409);
    expect((await calls("revoked", keyOf(host.account))).map((c) => c.body)).toEqual([{ key: keyOf(host.account) }]);
    expect(await lastSeats(code)).toEqual({ room: code, accounts: [host, ...guests].map((c) => c.account), host: host.account, closed: false });
    for (const c of [host, ...guests]) c.ws.close();
    await until(async () => (await lastSeats(code)).closed === true, "the room closed");
    expect(await lastSeats(code)).toEqual({ room: code, accounts: [], host: null, closed: true });
    for (const bad of [{ code: "" }, { account: "x" }, { keyHash: "A".repeat(64) }, { ipKey: "c" }, { ipKey: undefined }, { ipKey: 7 }, { name: "n".repeat(25) }]) {
      const res = await room(code).fetch("https://room/admit", { method: "POST", body: JSON.stringify({ account: fresh("acct"), name: "n", keyHash: "a".repeat(64), ipKey: "b".repeat(32), code, create: true, v: ARENA_WIRE_VERSION, ...bad }) });
      expect(res.status, JSON.stringify(bad)).toBe(400);
    }
    for (const v of [undefined, null, ARENA_WIRE_VERSION - 1, ARENA_WIRE_VERSION + 1, String(ARENA_WIRE_VERSION)]) {
      const res = await room(code).fetch("https://room/admit", { method: "POST", body: JSON.stringify({ account: fresh("acct"), name: "n", keyHash: "a".repeat(64), ipKey: "b".repeat(32), code, create: true, v }) });
      expect([res.status, await res.json()], `wire ${v}`).toEqual([409, { error: "old_page" }]);
    }
    expect((await hook(code)).room, "a page of another wire leaves no room behind").toBeNull();
    const [made, early] = [await ticketOf(await admit(code, fresh("acct"), true)), await ticketOf(await admit(code, fresh("acct")))];
    await hook(code, "unwire");
    expect([(await socket(code, made)).status, (await socket(code, early)).status], "a ticket the room gave before it read the wire seats nobody").toEqual([403, 403]);
    expect((await socket(code, await ticketOf(await admit(code, fresh("acct"))))).status).toBe(101);
  });

  it("seats a name of 24 UTF-16 units in a room whose code has 40 characters, and each seat reads its room message", async () => {
    const [code, name] = [fresh("room").padEnd(40, "z"), "Tiến " + "a".repeat(17) + "🎮"];
    const host = await join(code, true, fresh("acct"), undefined, name);
    const guest = await join(code);
    await until(() => [host, guest].every((c) => said(c, "room").some((m) => m.seats.length === 2)), "both seated");
    expect([name.length, said(host, "room").at(-1).code, said(guest, "room").at(-1).seats.map((s: { name: string }) => s.name)]).toEqual([24, code, [name, guest.account.slice(0, 6)]]);
  });

  it("keeps one ticket an account and eight in all, each for a minute, and takes no name every object has for a ticket", async () => {
    const code = fresh("room").slice(0, 10);
    const host = await join(code, true);
    for (const name of ["constructor", "__proto__", "toString"]) expect((await socket(code, name)).status, name).toBe(403);
    const guest = fresh("acct");
    const [first, second] = [await ticketOf(await admit(code, guest)), await ticketOf(await admit(code, guest))];
    expect((await socket(code, first)).status).toBe(403);
    for (let i = 0; i < 7; i++) expect((await admit(code, fresh("acct"))).status).toBe(200);
    expect((await admit(code, fresh("acct"))).status).toBe(429);
    await hook(code, `add=${MINUTE + 1}`);
    expect([(await socket(code, second)).status, (await admit(code, fresh("acct"))).status, host.closed]).toEqual([403, 200, null]);
  });

  it("passes the host on when the host leaves, to stay with that seat whoever sits down before it; and a socket its account replaces keeps the seat, whenever the old one's close comes", async () => {
    const code = fresh("room").slice(0, 10);
    const [first, account] = [await join(code, true), fresh("acct")];
    const old = (await socket(code, await ticketOf(await admit(code, account)))).webSocket!;
    const third = await join(code);
    first.ws.close();
    await until(async () => (await lastSeats(code)).host === account, "the next seat hosting");
    expect(await lastSeats(code)).toEqual({ room: code, accounts: [account, third.account], host: account, closed: false });
    const fourth = await join(code);
    await until(() => said(fourth, "room").length > 0, "the new seat told the room");
    expect([said(fourth, "room").at(-1), await lastSeats(code)]).toMatchObject([{ host: false, you: 0 }, { accounts: [fourth.account, account, third.account], host: account }]);
    const again = await join(code, false, account);
    await until(() => hosts(again), "the new socket hosting");
    expect(said(again, "room").at(-1)).toMatchObject({ host: true, you: 1 });
    start(again, 0);
    await until(() => again.ticks.length > 20, "the clock");
    const closed = new Promise<number>((done) => old.addEventListener("close", (e) => done(e.code)));
    old.accept();
    expect(await closed).toBe(CLOSE_REPLACED);
    const ranks = (await resultOf(code)).body.ranks;
    expect([again.ticks.every((t) => t.codes[1] < ARENA_BOT_TAKES), ranks[1]]).toEqual([true, { account, place: ranks[1].place, own: true }]);
  });

  it("lets nobody sit in a room that closed while the platform was asked about their key, and closes no room someone was given a ticket for while its closing report was on its way", async () => {
    const code = fresh("room").slice(0, 10);
    const [host, guest] = [await join(code, true), fresh("acct")];
    const ticket = await ticketOf(await admit(code, guest));
    await program("revoked", keyOf(guest), { wait: 300 });
    const late = socket(code, ticket);
    await until(async () => (await calls("revoked", keyOf(guest))).length === 1, "the platform asked");
    host.ws.close();
    expect([(await late).status, (await hook(code)).room]).toEqual([404, null]);
    const next = fresh("room").slice(0, 10);
    const first = await join(next, true);
    await program("seats", next, { wait: 300 });
    first.ws.close();
    await until(async () => (await lastSeats(next)).closed === true, "the closing report sent");
    const taker = fresh("acct");
    const ticket2 = await ticketOf(await admit(next, taker));
    await until(async () => Date.now() - (await calls("seats", next)).at(-1)!.at > 600, "the closing report answered");
    expect([(await socket(next, ticket2)).status, (await hook(next)).room, await lastSeats(next)]).toEqual([101, { code: next, host: taker }, { room: next, accounts: [taker], host: taker, closed: false }]);
  });

  it("sends its seat reports one after the other, each with the seats as they then are", async () => {
    const code = fresh("room").slice(0, 10);
    await join(code, true);
    await program("seats", code, { wait: 300 });
    await Promise.all([join(code), join(code)]);
    const reports = (await calls("seats", code)).slice(1);
    expect([reports.length, reports[1].at - reports[0].at >= 290, reports[1].body.accounts.length]).toEqual([2, true, 3]);
  });
});

describe("a bomb arena room asleep between rounds", () => {
  it("gives a sitting ten messages between two rounds, carries what each seat's wait cost into the next round's used, and drops what a socket it closed still sends", async () => {
    const { code, clients } = await table(2);
    const [a, b] = clients;
    const hello = (c: Client, n: number) => {
      for (let i = 0; i < n; i++) c.ws.send('{"t":"hello"}');
    };
    hello(b, 10);
    start(a, 0);
    expect((await resultOf(code, 1)).body.used).toEqual({ requests: 2 + 1 + 2 + 10 });
    hello(b, 10);
    start(a, 0);
    expect([(await resultOf(code, 2)).body.used, b.closed]).toEqual([{ requests: 10 + 1 }, null]);
    hello(a, 13);
    start(a, 1);
    await until(() => a.closed !== null && hosts(b), "the host closed, the next seat hosting");
    hello(b, 11);
    await until(async () => (await lastSeats(code)).closed === true, "the room closed");
    expect([a.closed, b.closed, (await calls("open", code)).length, (await calls("seats", code)).length]).toEqual([CLOSE_TOO_MANY, CLOSE_TOO_MANY, 2, 4]);
  });

  it("takes eight messages from a socket it closed and resets itself at the ninth, which ends every socket it holds; its room and code stay", async () => {
    const { code, clients } = await table(3);
    const [a, b, c] = clients;
    for (let i = 0; i < WAITING_MESSAGES + 1 + AFTER_CLOSE_MOST; i++) b.ws.send('{"t":"hello"}');
    await until(() => b.closed === CLOSE_TOO_MANY, "the closed socket");
    expect([(await hook(code)).room?.code, a.closed, c.closed]).toEqual([code, null, null]);
    for (let i = 0; i < WAITING_MESSAGES + 1 + AFTER_CLOSE_MOST + 1; i++) c.ws.send('{"t":"hello"}');
    await until(() => a.closed !== null && c.closed !== null, "every socket ended by the reset");
    expect([a.closed === CLOSE_TOO_MANY, (await hook(code)).room?.code, (await admit(code, fresh("acct"))).status]).toEqual([false, code, 200]);
  });

  it("reset in a round by a capped seat's ninth message after its close, saves that round first as void with its count, which the next alarm reports, so the round's holds go back", async () => {
    const { code, clients } = await table(2);
    const [a, b] = clients;
    start(a, 0);
    await until(() => a.ticks.length > 5, "the clock");
    const round = (await calls("open", code))[0].body.round;
    for (let i = 0; i < ARENA_SEAT_MESSAGES + 1 + AFTER_CLOSE_MOST + 1; i++) b.ws.send(HASH);
    await until(() => a.closed !== null && b.closed !== null, "every socket ended by the reset");
    expect([a.closed === CLOSE_TOO_MANY, (await calls("result", code)).length]).toEqual([false, 0]);
    await hook(code, "alarm");
    const sent = await resultOf(code);
    expect([sent.body.round, sent.body.ranks, (sent.body.used as { requests: number }).requests >= ARENA_SEAT_MESSAGES + 1 + AFTER_CLOSE_MOST]).toEqual([round, [], true]);
  });

  it("reset after a round's last tick, before its places are reported, saves the round's real places, which the next alarm reports", async () => {
    const { code, clients } = await table(2);
    const [a, b] = clients;
    start(a, 0);
    await until(() => a.ticks.length > 5, "the clock");
    await hook(code, "hold=1");
    a.ws.send('{"t":"in","i":"25252525"}');
    await until(() => said(b, "over").length > 0, "the round's last tick", 30_000);
    for (let i = 0; i < ARENA_SEAT_MESSAGES + 1 + AFTER_CLOSE_MOST + 1; i++) b.ws.send(HASH);
    await until(() => a.closed !== null && b.closed !== null, "every socket ended by the reset");
    await hook(code, "alarm");
    const ranks = (await resultOf(code)).body.ranks as { account?: string; place: number }[];
    expect([ranks.length, ranks.map((r) => r.account), ranks.every((r) => r.place >= 1)]).toEqual([2, [a.account, b.account], true]);
  });

  it("reset while its open is in flight, saves that round as void, so a hold the platform placed goes back", async () => {
    const { code, clients } = await table(2);
    const [a, b] = clients;
    await program("open", code, { wait: 3_000 });
    start(a, 0);
    await until(async () => (await calls("open", code)).length === 1, "the open in flight");
    for (let i = 0; i < WAITING_MESSAGES + 1 + AFTER_CLOSE_MOST + 1; i++) b.ws.send('{"t":"hello"}');
    await until(() => a.closed !== null && b.closed !== null, "every socket ended by the reset");
    await hook(code, "alarm");
    const sent = await resultOf(code);
    expect([sent.body.round, sent.body.ranks]).toEqual([(await calls("open", code))[0].body.round, []]);
  });

  it("sends a report nobody answered again 30 seconds later and twice as long each time, and not sooner after one refused for good; its next report is 20 minutes on, and closes a sitting that has waited that long with no round", async () => {
    const code = fresh("room").slice(0, 10);
    await program("seats", code, "fail", "fail", { answer: "bad_request" });
    const a = await join(code, true);
    await until(async () => (await calls("seats", code)).length === 1, "the first report");
    const first = await hook(code);
    const waits = [Math.round((first.alarm! - first.now) / 1000)];
    for (const add of [30_000, MINUTE]) {
      const after = await hook(code, `add=${add}&alarm`);
      waits.push(Math.round((after.alarm! - after.now) / 1000));
    }
    expect([waits, (await calls("seats", code)).length, a.closed]).toEqual([[30, 60, 20 * 60], 3, null]);
    const idle = await hook(code, `add=${20 * MINUTE}&alarm`);
    await until(() => a.closed !== null, "the idle sitting closed");
    expect([a.closed, idle.room, idle.alarm, await lastSeats(code)]).toEqual([CLOSE_TABLE_CLOSED, null, null, { room: code, accounts: [], host: null, closed: true }]);
  });
  it("a person who leaves is answered at once: the page's close comes back clean, with its own code, and the others are told", async () => {
    const { code, clients } = await table(3);
    const [a, b, c] = clients;
    const reason = new Promise<string>((done) => b.ws.addEventListener("close", (e) => done(e.reason)));
    b.ws.close(1000, "left");
    await until(() => b.closed !== null, "the leaver's close answered", 2_000);
    expect([b.closed, await reason]).toEqual([1000, "left"]);
    await until(() => said(a, "room").at(-1)?.seats.length === 2, "the others told");
    c.ws.close();
    await until(() => c.closed !== null, "a close with no code answered too", 2_000);
    a.ws.close(CLOSE_SIGNED_OUT, "a page's own 4003");
    await until(async () => (await hook(code)).room === null, "the room gone: an echoed 4003 keeps no record");
    expect([c.closed, a.closed, (await lastSeats(code)).closed]).toEqual([1005, CLOSE_SIGNED_OUT, true]);
  });
  it("a seat report due while a start waits for open closes nobody, and the round begins", async () => {
    const code = fresh("room").slice(0, 10);
    const [a, b] = [await join(code, true), await join(code)];
    await until(() => hosts(a) && said(a, "room").at(-1)?.seats.length === 2, "both seated");
    await program("open", code, { wait: 1_500 });
    start(a, 0);
    await until(async () => (await calls("open", code)).length === 1, "the open sent");
    await hook(code, `add=${20 * MINUTE + 1_000}&alarm`);
    await until(() => said(a, "count").length === 1, "the round begun");
    expect([a.closed, b.closed]).toEqual([null, null]);
  });
  it("a sitting that played a round within the 20 minutes stays at the next report, and is closed at the one after it if it plays no other", async () => {
    const code = fresh("room").slice(0, 10);
    const [a, b] = [await join(code, true), await join(code)];
    await until(() => hosts(a) && said(a, "room").at(-1)?.seats.length === 2, "both seated");
    await hook(code, `add=${15 * MINUTE}`);
    start(a, 0);
    await until(() => a.ticks.length > 5, "the clock");
    a.ws.send('{"t":"in","i":"25252525"}');
    await until(() => ended(a) && ended(b), "the round over");
    const reports = (await calls("seats", code)).length;
    const kept = await hook(code, `add=${5 * MINUTE + 1_000}&alarm`);
    expect([a.closed, b.closed, (await calls("seats", code)).length, kept.alarm! - kept.now > 19 * MINUTE]).toEqual([null, null, reports + 1, true]);
    await hook(code, `add=${20 * MINUTE}&alarm`);
    await until(() => a.closed !== null && b.closed !== null, "both closed");
    expect([a.closed, b.closed, (await lastSeats(code)).closed]).toEqual([CLOSE_TABLE_CLOSED, CLOSE_TABLE_CLOSED, true]);
  });
  it("forgets a room nobody entered once its last ticket has run out", async () => {
    const code = fresh("room").slice(0, 10);
    expect((await admit(code, fresh("acct"), true)).status).toBe(200);
    const kept = await hook(code);
    expect([kept.room?.code, kept.alarm! - kept.now > 59_000, kept.alarm! - kept.now <= MINUTE]).toEqual([code, true, true]);
    const gone = await hook(code, `add=${MINUTE + 1}&alarm`);
    expect([gone.room, gone.alarm, (await admit(code, fresh("acct"))).status]).toEqual([null, null, 404]);
    expect((await calls("seats", code)).map((c) => c.body)).toEqual([{ room: code, accounts: [], host: null, closed: true }]);
  });

  it("closes a room whose round was lost with nobody seated, on the alarm set for after the round, which an unused ticket long run out does not bring forward", async () => {
    const code = fresh("room").slice(0, 10);
    const host = await join(code, true);
    expect((await admit(code, host.account)).status).toBe(200);
    await hook(code, `add=${MINUTE + 1}`);
    start(host, 1);
    await until(() => said(host, "count").length > 0, "the countdown");
    await hook(code, "hold=1");
    host.ws.close();
    await until(async () => (await lastSeats(code)).accounts.length === 0, "the seat reported gone");
    const lost = await hook(code, "evict&hold=0");
    expect([lost.room?.code, lost.alarm! - lost.now > 2 * MINUTE, lost.alarm! - lost.now <= 130_000]).toEqual([code, true, true]);
    const after = await hook(code, "add=130000&alarm");
    expect([after.room, after.alarm, await lastSeats(code), (await calls("result", code)).length]).toEqual([null, null, { room: code, accounts: [], host: null, closed: true }, 0]);
  });
});

describe("a round nobody of its layout watches any more is played to its end at once, without the clock", () => {
  const SLOW = 250;
  const emptied = async (code: string) => (await calls("seats", code)).find((c) => c.body.accounts.length === 0)!.at;
  const atOnce = async (code: string) => (await resultOf(code)).at - (await emptied(code)) < 20 * SLOW;

  it("a host who leaves right after ok, with one bot: the result comes at once, with the host's place and own false; the platform charges the time from open to result, less than the countdown alone lasts; the room closes, and neither an alarm nor the countdown's timer is left", async () => {
    const [[person], code] = [await realPeople(1), fresh("room").slice(0, 10)];
    const host = await join(code, true, person.account, person.key);
    await hook(code, `tick=${SLOW}`);
    start(host, 1);
    await until(() => said(host, "count").length > 0, "the countdown");
    host.ws.close();
    const [sent, opened] = [await resultOf(code), (await calls("open", code))[0]];
    const ranks = sent.body.ranks as { account?: string; place: number; own?: boolean }[];
    expect([await atOnce(code), ranks.length, ranks[0].account, ranks[0].own, ranks[1].account, sent.body.used]).toEqual([true, 2, person.account, false, undefined, { requests: 2 + 1 + 1 }]);
    const lasted = sent.at - opened.at;
    expect([await open(env, "bomb_factory", opened.body, NOW), await result(env, "bomb_factory", sent.body, NOW + lasted)]).toEqual([{ answer: "ok" }, { answer: "ok", banked: {} }]);
    const charged = await env.DB.prepare("SELECT awake_ms FROM rate_limits WHERE key = ?").bind(`arena:${person.account}`).first<{ awake_ms: number }>();
    expect([charged!.awake_ms, lasted < COUNTDOWN_TICKS * SLOW]).toEqual([lasted + 4_000, true]);
    await until(async () => (await lastSeats(code)).closed === true, "the room closed");
    expect([(await hook(code)).alarm, (await hook(code)).countdown]).toEqual([null, false]);
  });

  it("two people who both leave: the result comes at once, and each seat's own is false", async () => {
    const { code, clients } = await table(2);
    await hook(code, `tick=${SLOW}`);
    start(clients[0], 0);
    await until(() => clients.every((c) => said(c, "count").length > 0), "the countdown");
    for (const c of clients) c.ws.close();
    const sent = await resultOf(code);
    expect([await atOnce(code), sent.body.ranks.map((r: { account: string; own: boolean }) => [r.account, r.own])]).toEqual([true, clients.map((c) => [c.account, false])]);
  });

  it("a last socket that is gone before its close is handled leaves a bot's seat too: the round is played at once, and that seat's own is false", async () => {
    const code = fresh("room").slice(0, 10);
    const host = await join(code, true);
    await hook(code, "hold=1");
    start(host, 1);
    await until(() => said(host, "count").length > 0, "the countdown");
    await hook(code, `vanish=${host.account}`);
    await hook(code, "hold=0");
    const ranks = (await resultOf(code)).body.ranks;
    expect([ranks[0].account, ranks[0].own]).toEqual([host.account, false]);
  });

  it("one of two leaves and the round goes on by the clock, a bot in that seat; once the other leaves too, in the round, the rest is played at once", async () => {
    const { code, clients } = await table(2);
    const [stayer, leaver] = clients;
    await hook(code, "hold=1");
    start(stayer, 0);
    await until(() => said(stayer, "count").length > 0, "the countdown");
    leaver.ws.close();
    await until(async () => (await lastSeats(code)).accounts.length === 1, "the seat reported gone");
    expect(stayer.ticks.length).toBe(0);
    await hook(code, `tick=${SLOW}&hold=0`);
    await until(() => stayer.ticks.length >= 3, "three ticks by the clock");
    expect([stayer.ticks.length < UNWATCHED_TICKS, stayer.ticks[0].codes[1], said(stayer, "over").length, (await calls("result", code)).length]).toEqual([true, ARENA_BOT_TAKES + 1, 0, 0]);
    stayer.ws.close();
    expect([await atOnce(code), (await resultOf(code)).body.ranks[1].own]).toEqual([true, false]);
  });
});

describe("a round: open, the countdown, the clock, the log and the room's own arena", () => {
  it("opens with its seats laid out, people then bots, and its result is its own arena's verdict on the log every client was sent", async () => {
    const { code, clients } = await table(2);
    await program("result", code, { wait: 1_000 });
    start(clients[0], 2);
    const sent = await resultOf(code);
    const unanswered = await hook(code);
    expect([unanswered.saved.map((s) => s.body), unanswered.alarm]).toEqual([[sent.body], unanswered.saved[0].next]);
    const ticks = clients[0].ticks;
    const [opened] = await calls("open", code);
    expect(opened.body).toEqual({ room: code, round: opened.body.round, seats: [...clients.map((c) => ({ account: c.account, key: keyOf(c.account), address: "b".repeat(32) })), null, null] });
    expect(opened.body.round).toMatch(/^[A-Za-z0-9_-]{16,32}$/);
    expect(said(clients[0], "count")[0]).toMatchObject({ players: 4, animals: [0, 1, 2, 3] });
    expect(ticks.map((t) => t.n)).toEqual(ticks.map((_, i) => i));
    expect([ticks[0].codes[2], ticks[0].codes[3]]).toEqual([ARENA_BOT_TAKES + 1, ARENA_BOT_TAKES + 1]);
    expect(clients[1].ticks).toEqual(ticks);
    const verdict = verdictOf(ticks, 4);
    expect(sent.body).toEqual({
      room: code,
      round: opened.body.round,
      ranks: [
        { account: clients[0].account, place: verdict.ranks[0], own: true },
        { account: clients[1].account, place: verdict.ranks[1], own: true },
        { place: verdict.ranks[2] },
        { place: verdict.ranks[3] },
      ],
      used: { requests: 2 + 2 + 1 },
    });
    await until(() => ended(clients[0]), "the end told");
    expect(said(clients[0], "end")[0].ranks).toEqual(verdict.ranks);
    await until(async () => (await hook(code)).saved.length === 0, "the result taken");
    const quiet = await hook(code);
    expect(quiet.alarm! - quiet.now).toBeGreaterThan(19 * MINUTE);
  });

  it("tells every seat the host's pick of map and keeps it; a guest's pick or a map there is not changes nothing; Random is drawn at the start, one map for every seat and for the round it steps, and stays picked after the round", async () => {
    const { code, clients } = await table(2);
    const [host, guest] = clients;
    const shown = (c: Client) => said(c, "room").at(-1)?.map;
    expect([shown(host), shown(guest)]).toEqual([0, 0]);
    pick(host, 3);
    await until(() => shown(host) === 3 && shown(guest) === 3, "the pick told to both");
    pick(guest, 1);
    pick(host, ARENA_RANDOM_MAP + 1);
    pick(host, -1);
    pick(host, "2");
    pick(host, ARENA_RANDOM_MAP);
    await until(() => shown(guest) === ARENA_RANDOM_MAP, "Random told");
    expect([...new Set(said(guest, "room").map((m) => m.map))], "the guest's and the unknown picks were never told").toEqual([0, 3, ARENA_RANDOM_MAP]);
    expect((await hook(code)).room).toEqual({ code, host: host.account, map: ARENA_RANDOM_MAP });
    start(host, 0);
    const sent = await resultOf(code);
    const [counted] = said(host, "count");
    expect(said(guest, "count")).toEqual([{ ...counted, index: 1 }]);
    expect(counted.map).toBeGreaterThanOrEqual(0);
    expect(counted.map).toBeLessThan(ARENA_MAPS);
    const verdict = verdictOf(host.ticks, 2, counted.map);
    expect(sent.body.ranks.map((r: { place: number }) => r.place)).toEqual(verdict.ranks.slice(0, 2));
    await until(() => ended(guest) && said(guest, "room").at(-1)?.playing === false, "the waiting room again");
    expect([shown(host), shown(guest)], "the pick stays for the next round").toEqual([ARENA_RANDOM_MAP, ARENA_RANDOM_MAP]);
    for (const c of clients) c.ws.close();
  });

  it("takes a seat's choice of animal, a known one and nothing else, tells every seat, and plays the round with the animals chosen: the people's own, and for each bot the first nobody has", async () => {
    const { code, clients } = await table(2);
    const [host, guest] = clients;
    const shown = (c: Client) => said(c, "room").at(-1)?.seats.map((s: { animal: number }) => s.animal);
    expect([shown(host), shown(guest)], "each seat starts as its seat's animal").toEqual([[0, 1], [0, 1]]);
    choose(guest, 3);
    await until(() => String(shown(host)) === "0,3" && String(shown(guest)) === "0,3", "the guest's choice told to both");
    const told = said(host, "room").length;
    for (const id of [ARENA_ANIMALS, -1, "2", 1.5, null]) choose(guest, id);
    choose(guest, 2, { speed: 21 });
    choose(guest, 2, { stock: 5, range: 6 });
    choose(guest, 3);
    choose(host, 3);
    await until(() => String(shown(guest)) === "3,3", "two seats may have one animal");
    expect([said(host, "room").length, shown(host)], "an animal there is not, a key more or the choice it has already tells nobody anything").toEqual([told + 1, [3, 3]]);
    start(host, 2);
    const sent = await resultOf(code);
    const [counted] = said(host, "count");
    expect([counted.animals, said(guest, "count")]).toEqual([[3, 3, 0, 1], [{ ...counted, index: 1 }]]);
    const verdict = verdictOf(host.ticks, 4, counted.map, counted.animals);
    expect(sent.body.ranks.map((r: { place: number }) => r.place), "the room's arena played those animals, as the judge does from the log").toEqual(verdict.ranks);
    expect(verdictOf(host.ticks, 4, counted.map, [0, 1, 2, 3]).hash, "other animals end elsewhere").not.toBe(verdict.hash);
    await until(() => ended(guest) && said(guest, "room").at(-1)?.playing === false, "the waiting room again");
    expect(shown(guest), "the choice stays for the next round").toEqual([3, 3]);
    const again = await join(code, false, guest.account);
    await until(() => said(again, "room").length > 0, "the seat taken again");
    expect(shown(again), "and for a socket that replaces the account's open one").toEqual([3, 3]);
    again.ws.close();
    await until(() => said(host, "room").at(-1)?.seats.length === 1, "the seat left");
    const back = await join(code, false, guest.account);
    await until(() => said(back, "room").length > 0, "the account sits down again");
    expect(shown(back), "a seat that was left and taken again starts as its seat's animal: the page sends its choice again").toEqual([3, 1]);
    for (const c of [host, back]) c.ws.close();
  });

  it("counts a choice of animal among a sitting's ten messages between two rounds, and drops one sent in a round", async () => {
    const { code, clients } = await table(2);
    const [host, guest] = clients;
    for (let i = 0; i < WAITING_MESSAGES; i++) choose(guest, i % ARENA_ANIMALS);
    await until(() => said(host, "room").at(-1)?.seats[1]?.animal === (WAITING_MESSAGES - 1) % ARENA_ANIMALS, "the tenth choice told");
    choose(guest, 0);
    await until(() => guest.closed === CLOSE_TOO_MANY, "the eleventh closes the sitting");
    const next = await join(code);
    await until(() => said(next, "room").length > 0, "another guest");
    start(host, 0);
    await until(() => said(next, "count").length > 0, "the round");
    const before = said(next, "count")[0].animals;
    choose(next, (before[1] + 1) % ARENA_ANIMALS);
    await resultOf(code);
    await until(() => ended(next) && said(next, "room").at(-1)?.playing === false, "the waiting room again");
    expect(said(next, "room").at(-1)?.seats.map((s: { animal: number }) => s.animal), "a choice sent in a round changed nothing").toEqual(before);
    for (const c of [host, next]) c.ws.close();
  });

  it("draws Random from its own numbers: over rounds of a room, more than one map comes up", async () => {
    const { code, clients } = await table(2);
    const [host, guest] = clients;
    const drawn = new Set<number>();
    pick(host, ARENA_RANDOM_MAP);
    for (let round = 1; round <= 8 && drawn.size < 2; round++) {
      await until(() => said(guest, "room").at(-1)?.map === ARENA_RANDOM_MAP && said(guest, "room").at(-1)?.playing === false && said(guest, "end").length + said(guest, "void").length === round - 1, "the waiting room");
      start(host, 0);
      await resultOf(code, round);
      await until(() => said(host, "count").length === round, "the count");
      drawn.add(said(host, "count")[round - 1].map);
    }
    expect(drawn.size).toBeGreaterThan(1);
    for (const c of clients) c.ws.close();
  });

  it("counts in used every request from the start on, refused or not: each message, an admit, a socket, an alarm and a close", async () => {
    const { code, clients } = await table(2);
    start(clients[0], 1);
    await until(() => clients[0].ticks.length > 10, "the clock");
    for (const raw of ['{"t":"in","i":"01010101"}', '{"t":"in","i":"06060606"}', "not json", '{"t":"in","i":"","k":"100","h":"0123456789abcdef"}']) clients[0].ws.send(raw);
    expect([(await admit(code, fresh("acct"))).status, (await socket(code, "no-ticket")).status]).toEqual([409, 403]);
    await hook(code, "alarm");
    clients[1].ws.close();
    expect((await resultOf(code)).body.used).toEqual({ requests: 2 + 2 + 1 + 4 + 2 + 2 + 1 });
  });
});

describe("inputs: stamped, paced, capped", () => {
  it("plays a message's codes one a tick, a window after the previous message's began at the soonest, and holds the last code between messages", async () => {
    const { clients } = await table(2);
    start(clients[0], 0);
    await until(() => clients[0].ticks.length > 5, "the clock");
    clients[0].ws.send('{"t":"in","i":"01010102"}');
    clients[0].ws.send('{"t":"in","i":"03030304"}');
    const mine = () => clients[0].ticks.map((t) => t.codes[0]);
    await until(() => mine().indexOf(3) > 0 && mine().length > mine().indexOf(3) + 8, "both windows played");
    const [one, three] = [mine().indexOf(1), mine().indexOf(3)];
    expect(three - one).toBeGreaterThanOrEqual(4);
    expect(mine().slice(one, one + 4)).toEqual([1, 1, 1, 2]);
    expect(mine().slice(one + 4, three).every((c) => c === 2)).toBe(true);
    expect(mine().slice(three, three + 8)).toEqual([3, 3, 3, 4, 4, 4, 4, 4]);
    expect(mine().slice(0, one).every((c) => c === 0)).toBe(true);
  });

  it("takes the page's early message and one a window after it for two whole rounds, from the first tick on and again for a seat that left and came back: each plays from its arrival, none closes the seat, and used counts each once", async () => {
    const { code, clients } = await table(2);
    const [host, guest] = clients;
    const play = async (seat: Client, other: Client, round: number) => {
      const from = [host, seat].map((c) => c.ticks.length);
      let [messages, next, sentAt] = [0, 0, 0];
      const send = () => {
        const n = seat.ticks.length - from[1];
        if (n < 1 || n <= next || n > 1_500) return;
        if (messages === 0) sentAt = n;
        next = n + 3;
        messages += 1;
        const way = messages % 2 ? 3 : 4;
        seat.ws.send(`{"t":"in","i":"${`0${way}`.repeat(4)}"}`);
      };
      seat.ws.addEventListener("message", send);
      await hook(code, "tick=50");
      start(host, 0);
      await until(() => host.ticks.slice(from[0]).some((t) => t.codes.some((c) => c === 3)), "the first message played");
      await hook(code, "tick=1");
      await until(() => said(host, "end").length >= round || said(host, "void").length > 0, "the round's end", 60_000);
      seat.ws.removeEventListener("message", send);
      const index = said(seat, "count").at(-1)!.index as number;
      const codes = host.ticks.slice(from[0]).map((t) => t.codes[index]);
      const first = codes.findIndex((c) => c !== 0);
      const runs = codes.slice(first).join("").match(/3+|4+|0+/g)!;
      expect([seat.closed, other.closed, said(host, "void").length, said(seat, "step").length]).toEqual([null, null, 0, 0]);
      expect(first - sentAt, "ticks from its arrival to the first message's first code").toBeLessThanOrEqual(1);
      expect(runs.every((r, i) => r[0] === (i % 2 ? "4" : "3") && r.length >= 4)).toBe(true);
      expect(messages).toBeGreaterThan(300);
      expect(messages - runs.length, "messages sent and not played").toBe(0);
      return messages;
    };
    const one = await play(guest, host, 1);
    const used = (await resultOf(code)).body.used.requests as number;
    expect(used - one).toBeGreaterThanOrEqual(0);
    expect(used - one).toBeLessThan(12);
    guest.ws.close();
    await until(() => said(host, "room").at(-1)?.seats.length === 1, "the guest gone");
    const back = await join(code, false, guest.account);
    await until(() => said(host, "room").at(-1)?.seats.length === 2, "the guest back");
    await play(back, host, 2);
  });

  it("plays a message sent after a pause in mid-round from its arrival, and one that comes inside its window right after it: both once, in order, neither refused", async () => {
    const { code, clients } = await table(2);
    const [host, guest] = clients;
    await hook(code, "tick=50");
    start(host, 0);
    await until(() => host.ticks.length >= 12, "a pause of twelve ticks");
    const sentAt = host.ticks.length;
    guest.ws.send('{"t":"in","i":"28030303"}');
    guest.ws.send('{"t":"in","i":"29040404"}');
    await until(() => host.ticks.length >= sentAt + 12, "both windows played");
    const codes = host.ticks.map((t) => t.codes[1]);
    const first = codes.indexOf(28);
    expect(first - sentAt).toBeLessThanOrEqual(1);
    expect(codes.slice(0, first).every((c) => c === 0)).toBe(true);
    expect(codes.slice(first, first + 10)).toEqual([28, 3, 3, 3, 29, 4, 4, 4, 4, 4]);
    const laterAt = host.ticks.length;
    guest.ws.send('{"t":"in","i":"03030303"}');
    const later = () => host.ticks.findIndex((t, i) => i >= laterAt && t.codes[1] === 3);
    await until(() => later() >= 0, "a later message played");
    expect(later() - laterAt, "ticks from its arrival to its first code").toBeLessThanOrEqual(1);
    expect(host.ticks.filter((t) => t.codes[1] >= 25).length, "each plant played once").toBe(2);
    expect([guest.closed, host.closed, said(guest, "step").length]).toEqual([null, null, 0]);
    await hook(code, "tick=1");
  });

  it("refuses a same-axis pair and every message no honest client writes: they play nothing", async () => {
    const { clients } = await table(2);
    start(clients[0], 0);
    await until(() => clients[0].ticks.length > 5, "the clock");
    for (const raw of ['{"t":"in","i":"06060606"}', '{"t":"in","i":"50505050"}', '{"t":"in", "i":"01010101"}', '{"i":"01010101","t":"in"}', '{"t":"in","i":"01010101","x":1}', '{"t":"in","i":"0101010"}']) clients[0].ws.send(raw);
    clients[0].ws.send('{"t":"in","i":"02020202"}');
    await until(() => clients[0].ticks.some((t) => t.codes[0] === 2) || clients.some(ended), "the honest message");
    expect(new Set(clients[0].ticks.map((t) => t.codes[0]))).toEqual(new Set([0, 2]));
  });

  it("closes a seat's socket on its message past the cap, plays its code 0 past the cap, never its last code, and counts the eight messages the closed socket may still send without acting on them", async () => {
    const { code, clients } = await table(2);
    start(clients[0], 0);
    await until(() => clients[0].ticks.length > 5, "the clock");
    clients[0].ws.send('{"t":"in","i":"04040404"}');
    for (let i = 1; i < ARENA_SEAT_MESSAGES; i++) clients[0].ws.send(HASH);
    await until(() => clients[1].ticks.some((t) => t.codes[0] === 4), "the last codes");
    const first = clients[1].ticks.findIndex((t) => t.codes[0] === 4);
    const lastFour = first + 3;
    await until(() => clients[1].ticks.length > lastFour + 8 || clients.some(ended), "ticks after them");
    expect(clients[1].ticks.slice(first, lastFour + 1).map((t) => t.codes[0])).toEqual([4, 4, 4, 4]);
    expect([clients[0].closed, clients[1].ticks.slice(lastFour + 1, lastFour + 8).every((t) => t.codes[0] === 0)]).toEqual([null, true]);
    for (let i = 0; i < 1 + AFTER_CLOSE_MOST; i++) clients[0].ws.send(HASH);
    await until(() => clients[0].closed !== null, "the close");
    const used = (await resultOf(code)).body.used.requests;
    expect([clients[0].closed, clients[1].ticks.slice(lastFour + 1).every((t) => t.codes[0] === 0)]).toEqual([CLOSE_TOO_MANY, true]);
    expect([used, (await calls("seats", code)).length]).toEqual([2 + 2 + 1 + ARENA_SEAT_MESSAGES + 1 + AFTER_CLOSE_MOST + 1, 3]);
  });

  it("holds a message's last code without its plant: a plant on a window's last tick is played once", async () => {
    const { clients } = await table(2);
    start(clients[0], 0);
    await until(() => clients[0].ticks.length > 5, "the clock");
    clients[0].ws.send('{"t":"in","i":"01010126"}');
    const mine = () => clients[0].ticks.map((t) => t.codes[0]);
    await until(() => mine().indexOf(26) > 0 && mine().length > mine().indexOf(26) + 6, "the window and six ticks after it");
    const plant = mine().indexOf(26);
    expect(mine().slice(plant - 3, plant + 7)).toEqual([1, 1, 1, 26, 1, 1, 1, 1, 1, 1]);
  });
  it("takes as a seat's end message only the report of the round's last tick: another tick's report after the end is dropped", async () => {
    const { code, clients } = await table(2);
    start(clients[0], 0);
    await until(() => clients[0].ticks.length > 5, "the clock");
    await hook(code, "hold=1");
    clients[0].ws.send('{"t":"in","i":"25252525"}');
    await until(() => said(clients[1], "over").length > 0, "the round's last tick", 30_000);
    const n = said(clients[1], "over")[0].n as number;
    clients[1].ws.send(`{"t":"in","i":"","k":${n - 1},"h":"0000000000000000"}`);
    clients[1].ws.send(`{"t":"in","i":"","k":${n},"h":"0000000000000000"}`);
    await until(() => said(clients[1], "step").length > 0, "the end message read");
    expect(said(clients[1], "step")).toEqual([{ t: "step", k: n }]);
    await hook(code, "hold=0");
  });
  it("lets one end message through past the cap after the round's last tick, and no second", async () => {
    const { code, clients } = await table(2);
    start(clients[0], 0);
    await until(() => clients[0].ticks.length > 5, "the clock");
    await hook(code, "hold=1");
    for (let i = 0; i < ARENA_SEAT_MESSAGES; i++) clients[1].ws.send(HASH);
    await until(() => said(clients[1], "over").length > 0, "the round's last tick", 30_000);
    const end = `{"t":"in","i":"","k":${said(clients[1], "over")[0].n},"h":"0000000000000000"}`;
    clients[1].ws.send(end);
    await until(() => said(clients[1], "step").length > 0, "the end message read");
    expect(clients[1].closed).toBeNull();
    clients[1].ws.send(end);
    await until(() => clients[1].closed !== null, "the second message's close");
    expect(clients[1].closed).toBe(CLOSE_TOO_MANY);
    await hook(code, "hold=0");
  });
  it("tells a client whose hash differs from the room's own arena that it is out of step, and lets it play on", async () => {
    const { clients } = await table(2);
    start(clients[0], 0);
    await until(() => clients[0].ticks.length > 120, "tick 100");
    clients[0].ws.send('{"t":"in","i":"","k":100,"h":"0000000000000000"}');
    await until(() => said(clients[0], "step").length > 0, "the notice");
    expect(said(clients[0], "step")).toEqual([{ t: "step", k: 100 }]);
    clients[0].ws.send('{"t":"in","i":"02020202"}');
    await until(() => clients[0].ticks.some((t) => t.codes[0] === 2) || clients.some(ended), "its next input played");
    expect(clients[0].closed).toBeNull();
  });
});

describe("seats, bots and the platform's answers", () => {
  it("hands a seat that left to a bot, from tick 0 in the countdown and from the next tick in the round; own is false only if the seat's robot still stood", async () => {
    const { code, clients } = await table(4);
    await hook(code, "hold=1");
    start(clients[0], 0);
    await until(() => said(clients[3], "count").length > 0, "the countdown");
    clients[3].ws.close();
    await until(async () => (await lastSeats(code)).accounts.length === 3, "the seat reported gone");
    await hook(code, "hold=0");
    await until(() => clients[0].ticks.length > 5, "the clock");
    clients[1].ws.send('{"t":"in","i":"25252525"}');
    await until(() => clients[0].ticks.length > 200, "the canister gone off");
    clients[1].ws.close();
    clients[2].ws.close();
    const ranks = (await resultOf(code)).body.ranks as { account: string; own: boolean }[];
    const taken = (seat: number) => clients[0].ticks.findIndex((t) => t.codes[seat] === ARENA_BOT_TAKES + 1);
    expect([taken(3), taken(2) > 200, taken(1) > 200]).toEqual([0, true, true]);
    expect([ranks.map((r) => r.account), ranks.map((r) => r.own), verdictOf(clients[0].ticks, 4).bots]).toEqual([clients.map((c) => c.account), [true, true, false, false], 0b1100]);
    expect(clients[0].ticks.slice(taken(2) + 1).every((t) => t.codes[2] === 0)).toBe(true);
  });

  it("tells each seat its round seat in count: with a gap where seat 0 left, a seat's place in end is its account's place in the result", async () => {
    const { code, clients } = await table(3);
    const [, a, b] = clients;
    clients[0].ws.close();
    await until(() => hosts(a), "the next seat hosting");
    start(a, 1);
    await until(() => [a, b].every((c) => said(c, "end").length > 0), "the end told");
    const ranks = (await resultOf(code)).body.ranks as { account?: string; place: number }[];
    const placeOf = (c: Client) => ranks.find((r) => r.account === c.account)!.place;
    expect([a, b].map((c) => [said(c, "room")[0].you, said(c, "count")[0].index, said(c, "count")[0].players])).toEqual([[1, 0, 3], [2, 1, 3]]);
    expect([a, b].map((c) => said(c, "end")[0].ranks[said(c, "count")[0].index])).toEqual([placeOf(a), placeOf(b)]);
  });

  it("gives a seat that left while open was in flight to a bot from tick 0, and begins no round when nobody is left: that round is reported with an empty result, under its own key, with the room's code and what the sitting cost", async () => {
    const { code, clients } = await table(2);
    await program("open", code, { wait: 300 });
    start(clients[0], 0);
    await until(async () => (await calls("open", code)).length === 1, "open sent");
    clients[1].ws.close();
    const ranks = (await resultOf(code)).body.ranks;
    expect([clients[0].ticks[0].codes[1], ranks[1]]).toEqual([ARENA_BOT_TAKES + 1, { account: clients[1].account, place: ranks[1].place, own: false }]);
    await program("open", code, { wait: 300 });
    start(clients[0], 1);
    await until(async () => (await calls("open", code)).length === 2, "open sent again");
    clients[0].ws.close();
    await until(async () => (await lastSeats(code)).closed === true, "the room closed");
    const [opens, results] = [await calls("open", code), await calls("result", code)];
    expect([(await hook(code)).room, results.length, results[1].body]).toEqual([null, 2, { room: code, round: opens[1].body.round, ranks: [], used: { requests: 1 + 1 } }]);
    expect(opens[1].body.round).not.toBe(opens[0].body.round);
  });

  it("keeps the round key of an open that got no answer, failed or cut at 4 seconds, and sends the same open at the next start, so the platform holds that round once; other seats, another day or the day's last 130 seconds get a new key", async () => {
    const [people, code] = [await realPeople(2), fresh("room").slice(0, 10)];
    const host = await join(code, true, people[0].account, people[0].key);
    await join(code, false, people[1].account, people[1].key);
    await program("open", code, "fail", "fail", { wait: 6_000 }, "fail", "fail");
    const refused = async (n: number, bots: number, add = 0) => {
      await hook(code, `add=${add}`);
      start(host, bots);
      await until(() => said(host, "refused").length === n, "the refusal");
    };
    await refused(1, 1);
    await refused(2, 0);
    await refused(3, 0);
    await refused(4, 0, DAY - ((await hook(code)).now % DAY) - MINUTE);
    await refused(5, 0, 2 * MINUTE);
    start(host, 0);
    await until(() => said(host, "count").length === 1, "the round begun");
    const opens = await calls("open", code);
    const keys = opens.map((c) => c.body.round);
    expect([said(host, "refused").map((m) => m.reason), keys.length, new Set(keys).size, keys[2], keys[5], opens[5].body]).toEqual([["busy", "busy", "busy", "busy", "busy"], 6, 4, keys[1], keys[4], opens[4].body]);
    for (const c of opens) expect((await open(env, "bomb_factory", c.body, NOW)).answer).toBe("ok");
    const holds = await env.DB.prepare("SELECT COUNT(*) AS n FROM arena_holds WHERE ref IN (SELECT hold FROM service_rounds WHERE room = ?)").bind(code).first<{ n: number }>();
    expect(holds!.n).toBe(4);
    await resultOf(code);
    start(host, 0);
    await until(async () => (await calls("open", code)).length === 7, "the next round opened");
    expect(keys).not.toContain((await calls("open", code))[6].body.round);
  });
  it("does what open answers: revoked and daily_hands close the seats named, the host among them, daily_limit tells everyone, and the room waits", async () => {
    const { code, clients } = await table(3);
    await program("open", code, { answer: "revoked", seats: [clients[0].account] }, { answer: "daily_hands", seats: [clients[2].account] }, { answer: "daily_limit" });
    start(clients[0], 1);
    await until(() => clients[0].closed !== null && hosts(clients[1]), "the revoked host closed, the next seat hosting");
    start(clients[1], 1);
    await until(() => clients[2].closed !== null, "the spent seat closed");
    start(clients[1], 1);
    await until(() => said(clients[1], "refused").length === 3, "three refusals");
    expect([clients[0].closed, clients[2].closed, said(clients[1], "refused").map((m) => m.reason), clients[1].ticks.length]).toEqual([CLOSE_SIGNED_OUT, CLOSE_DAILY_HANDS, ["revoked", "daily_hands", "daily_limit"], 0]);
    expect((await calls("open", code)).map((c) => c.body.seats.length)).toEqual([4, 3, 2]);
    expect(await lastSeats(code)).toEqual({ room: code, accounts: [clients[1].account], host: clients[1].account, closed: false });
  });


  it("takes the first seat still open for the host when the host's socket is gone without a word", async () => {
    const { code, clients } = await table(2);
    await hook(code, `vanish=${clients[0].account}`);
    start(clients[1], 1);
    await until(() => said(clients[1], "count").length > 0, "the round begun");
    expect((await calls("open", code)).map((c) => c.body.seats)).toEqual([[{ account: clients[1].account, key: keyOf(clients[1].account), address: "b".repeat(32) }, null]]);
  });
  it("refuses a start that is not the host's, one with too many seats however many, or with a number of bots that is none; a message that is not text or is too long; a lone host's start; and joins while a round runs", async () => {
    const { code, clients } = await table(4);
    start(clients[1], 0);
    for (const bots of [4, -2, 2.5, 2 ** 53]) start(clients[0], bots);
    for (const raw of ['{"t":"start","bots":0,"x":1}', '{"bots":0,"t":"start"}', ...Array(5).fill('{"t":"hello"}')]) clients[0].ws.send(raw);
    await until(() => clients[0].closed !== null && hosts(clients[1]), "the host out of messages, the next seat hosting");
    expect([clients[0].closed, await calls("open", code)]).toEqual([CLOSE_TOO_MANY, []]);
    clients[2].ws.send(new Uint8Array(4));
    clients[3].ws.send(`{"t":"${"x".repeat(200)}"}`);
    await until(() => clients[2].closed !== null && clients[3].closed !== null, "both closed");
    expect([clients[2].closed, clients[3].closed]).toEqual([CLOSE_TOO_LARGE, CLOSE_TOO_LARGE]);
    await until(async () => (await lastSeats(code)).accounts.length === 1, "the host alone");
    start(clients[1], 0);
    start(clients[1], 1);
    await until(() => clients[1].ticks.length > 0, "the clock");
    expect((await calls("open", code)).map((c) => c.body.seats.length)).toEqual([2]);
    expect((await admit(code, clients[0].account)).status).toBe(409);
  });
});

describe("the result: saved before it is sent, each round's under its own key", () => {
  it("keeps every round's result the platform did not take, starts no round with two unsent, and sends them again on an alarm until an answer that is final", async () => {
    const { code, clients } = await table(2);
    await program("result", code, "fail", "fail", "fail", { answer: "bad_result" });
    for (const n of [1, 2]) {
      start(clients[0], 0);
      await resultOf(code, n);
    }
    start(clients[0], 0);
    await until(() => said(clients[0], "refused").length > 0, "the refusal");
    await until(async () => (await hook(code)).saved.filter((s) => s.tries === 1).length === 2, "both results kept");
    const kept = await hook(code, "alarm");
    expect([said(clients[0], "refused")[0].reason, (await calls("open", code)).length, kept.saved.map((s) => s.tries), new Set(kept.saved.map((s) => s.body.round)).size, kept.alarm]).toEqual(["busy", 2, [1, 1], 2, Math.min(...kept.saved.map((s) => s.next))]);
    await hook(code, "add=30001");
    expect((await admit(code, fresh("acct"))).status).toBe(200);
    const late = await hook(code);
    expect([late.alarm! - late.now > 9_000, late.alarm! - late.now <= 10_000]).toEqual([true, true]);
    const after = await hook(code, "alarm");
    expect([after.saved.map((s) => s.tries), after.saved[0].next - after.now > 59_000, after.saved[0].next - after.now <= MINUTE, after.alarm]).toEqual([[2], true, true, after.saved[0].next]);
    expect([(await hook(code, `add=${MINUTE + 1}&alarm`)).saved, (await calls("result", code)).length]).toEqual([[], 5]);
    start(clients[0], 0);
    await until(() => said(clients[0], "count").length === 3, "a round again");
  });

  it("keeps an empty result the platform did not answer after the room has closed, and sends the same one again on its alarm", async () => {
    const code = fresh("room").slice(0, 10);
    const host = await join(code, true);
    await program("open", code, { wait: 1_000 });
    await program("result", code, "fail");
    start(host, 1);
    await until(async () => (await calls("open", code)).length === 1, "open sent");
    host.ws.close();
    await until(async () => (await lastSeats(code)).closed === true, "the room closed");
    const sent = { room: code, round: (await calls("open", code))[0].body.round, ranks: [], used: { requests: 2 + 1 + 1 } };
    const kept = await hook(code);
    expect([kept.room, kept.saved.map((s) => [s.tries, s.body]), kept.alarm, kept.saved[0].next - kept.now > 29_000, kept.saved[0].next - kept.now <= 30_000]).toEqual([null, [[1, sent]], kept.saved[0].next, true, true]);
    const after = await hook(code, "add=30001&alarm");
    expect([after.saved, after.alarm, (await calls("result", code)).map((c) => c.body)]).toEqual([[], null, [sent, sent]]);
  });

  it("waits twice as long after each failure, six hours at most, and drops a result nobody took 7 days after its open", async () => {
    const { code, clients } = await table(2);
    await program("result", code, ...Array.from({ length: 20 }, () => "fail"));
    start(clients[0], 0);
    await resultOf(code);
    await until(async () => (await hook(code)).saved[0]?.tries === 1, "the result kept");
    const waits: number[] = [];
    for (let i = 0; i < 12; i++) {
      const before = await hook(code);
      const after = await hook(code, `add=${before.saved[0].next - before.now + 1}&alarm`);
      waits.push(Math.round((after.saved[0].next - after.now) / 1000));
    }
    expect(waits).toEqual([60, 120, 240, 480, 960, 1920, 3840, 7680, 15360, 6 * 3600, 6 * 3600, 6 * 3600]);
    expect([(await hook(code, `add=${6 * HOUR}&alarm`)).saved.length, (await hook(code, `add=${7 * DAY}&alarm`)).saved, (await calls("result", code)).length]).toEqual([1, [], 1 + 12 + 2]);
  });
});

describe("a lost arena never voids an intact round", () => {
  it("two rooms in one isolate lose their arenas to a trap, twice, step them again from their own logs, and end in the judge's verdict", async () => {
    const tables = [await table(2), await table(2)];
    for (const t of tables) start(t.clients[0], 2);
    await until(() => tables.every((t) => t.clients[0].ticks.length > 200), "both rounds under way");
    for (const n of [2, 3]) {
      expect((await hook(tables[n - 2].code, "trap")).lost).toBe(true);
      await until(async () => (await Promise.all(tables.map((t) => hook(t.code)))).every((h) => h.made === n), "both arenas made again");
    }
    for (const t of tables) {
      const sent = await resultOf(t.code);
      expect(sent.body.ranks.map((r: { place: number }) => r.place)).toEqual(verdictOf(t.clients[0].ticks, 4).ranks);
    }
  });
});

describe("what the room sends meets the platform's own door", () => {
  it("the real open, seats, revoked and result take every call of a room's life: seats taken and left, the host passing on, a round one person stays in and one drops out of, a round its people leave to the bots, the room closing; and the seat that dropped banks nothing", async () => {
    const [people, code] = [await realPeople(4), fresh("room").slice(0, 10)];
    const clients: Client[] = [];
    for (const [i, p] of people.entries()) clients.push(await join(code, i === 0, p.account, p.key));
    const [, stayer, dropped, out] = clients;
    clients[0].ws.close();
    await until(() => hosts(stayer), "the next seat hosting");
    start(stayer, 0);
    await until(() => stayer.ticks.length > 5, "the clock");
    out.ws.send('{"t":"in","i":"25252525"}');
    await until(() => stayer.ticks.length > 20, "the round under way");
    dropped.ws.close();
    await resultOf(code, 1);
    await until(() => said(stayer, "end").length === 1, "the end told");
    start(stayer, 1);
    await until(() => said(stayer, "count").length === 2, "the second round");
    stayer.ws.close();
    out.ws.close();
    await resultOf(code, 2);
    await until(async () => (await lastSeats(code)).closed === true, "the room closed at the round's end, not by an alarm 10 seconds later", 5_000);
    const sent = (await all()).filter((c) => c.body.room === code || people.some((p) => p.key === c.body.key));
    const answers: { answer: string; banked?: Record<string, number> }[] = [];
    for (const c of sent) {
      answers.push(c.call === "open" ? await open(env, "bomb_factory", c.body, NOW) : c.call === "result" ? await result(env, "bomb_factory", c.body, NOW + MINUTE) : c.call === "seats" ? await seats(env, "bomb_factory", c.body) : await revoked(env, "bomb_factory", c.body));
    }
    expect(answers.map((a, i) => `${sent[i].call} ${a.answer}`)).toEqual(sent.map((c) => `${c.call} ok`));
    expect([...new Set(sent.map((c) => c.call))].sort()).toEqual(["open", "result", "revoked", "seats"]);
    expect(sent.filter((c) => c.call === "seats").map((c) => [c.body.accounts.length, c.body.host === null, c.body.closed])).toContainEqual([0, true, false]);
    const first = sent.findIndex((c) => c.call === "result");
    const ranks = sent[first].body.ranks as { account: string; place: number; own: boolean }[];
    const places = [...ranks.map((r) => r.place), 0];
    const [earned, had] = [arenaPoints(places, [...ranks.map((r) => r.own), false]), arenaPoints(places, [true, true, true, false])];
    expect(ranks.map((r) => [r.account, r.own])).toEqual([[stayer.account, true], [dropped.account, false], [out.account, true]]);
    expect([ranks[2].place, earned[0] > 0, had[1] > 0, earned[1], earned[2]]).toEqual([3, true, true, 0, 0]);
    expect(answers[first].banked).toEqual({ [stayer.account]: earned[0] });
  });

  it("the real open and result take a round nobody sat for: both answer ok, the empty result banks nothing, and the round's hold is gone", async () => {
    const [people, code] = [await realPeople(1), fresh("room").slice(0, 10)];
    const host = await join(code, true, people[0].account, people[0].key);
    await program("open", code, { wait: 1_000 });
    start(host, 1);
    await until(async () => (await calls("open", code)).length === 1, "open sent");
    host.ws.close();
    const [sent, opened] = [await resultOf(code), (await calls("open", code))[0]];
    const held = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM arena_holds WHERE ref IN (SELECT hold FROM service_rounds WHERE room = ?)").bind(code).first<{ n: number }>())!.n;
    expect([sent.body.ranks, sent.body.round]).toEqual([[], opened.body.round]);
    expect([await open(env, "bomb_factory", opened.body, NOW), await held()]).toEqual([{ answer: "ok" }, 1]);
    expect([await result(env, "bomb_factory", sent.body, NOW + 3_000), await held()]).toEqual([{ answer: "ok", banked: {} }, 0]);
    expect(await env.DB.prepare("SELECT ranks, settled_at FROM service_rounds WHERE room = ?").bind(code).first()).toEqual({ ranks: "[]", settled_at: NOW + 3_000 });
  });
});
