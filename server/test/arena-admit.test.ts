import { createExecutionContext, env as production } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ArenaCalls as Exported, cleanUp, type Env } from "../src/index";
import { ARENA_JOIN_PATH, ARENA_ROOMS_PATH, ARENA_SOCKET_END, ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from "../src/gen/proto";
import { arenaAddressKey, roundHold } from "../src/limits/arena";
import { TABLE_LIMITS, tableBudgets } from "../src/limits/budgets";
import { ipHashOf } from "../src/limits/rate";
import { tableAddressKey } from "../src/limits/tables";
import { open, result, seats } from "../src/services/calls";
import { ArenaCalls } from "../src/services/entry";
import { LIMITS } from "../src/shared/config";
import { sha256 } from "../src/shared/crypto";
import { utcDayOf } from "../src/shared/time";
import { WAITING_MESSAGES } from "../../services/arena/src/room";
import { call, DAY, freshIp, HOUR, MINUTE, newAccount, NOW } from "./helpers";

const env = { ...production, REQUEST_SPLIT: "at-switch-on" } as typeof production & Env;
const GAME = "bomb_factory";
const TODAY = utcDayOf(NOW);
const LATE = TODAY * DAY + 20 * HOUR;
const COST = TABLE_LIMITS.arenaSittingRequests;
const SHAPE = { room: expect.stringMatching(new RegExp(`^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`)), ticket: expect.stringMatching(/^[A-Za-z0-9_-]{24}$/) };

type Person = Awaited<ReturnType<typeof newAccount>>;
type Seated = { ws: WebSocket; inbox: { t: string; host?: boolean; seats?: { seat: number; name: string }[] }[] };

let made = 0;
const roundKey = () => `admit-${String(++made).padStart(6, "0")}-key`;
const from = (ip: string) => new Request("http://api.test/", { headers: { "cf-connecting-ip": ip } });
const all = async <T>(sql: string, ...binds: (string | number)[]) => (await env.DB.prepare(sql).bind(...binds).all<T>()).results;
const outside = async () => (await all<{ count: number; window_start: number }>("SELECT count, window_start FROM rate_limits WHERE key = 'arena:outside'"))[0] ?? null;
const records = () => all<{ account_id: string; day: number; address: string }>("SELECT * FROM arena_addresses ORDER BY account_id");
const counted = async (kind: string, ip: string) => (await all<{ count: number }>("SELECT count FROM rate_limits WHERE key = ?", `${kind}:${await ipHashOf(env, from(ip))}`))[0]?.count ?? 0;
const create = (who: Person, o: { ip?: string; now?: number; env?: Partial<Env> } = {}) => call("POST", ARENA_ROOMS_PATH, { key: who.key, ...o });
const join = (who: Person, code: unknown, o: { ip?: string; now?: number; env?: Partial<Env> } = {}) => call("POST", ARENA_JOIN_PATH, { key: who.key, body: { code }, ...o });
const linked = (who: Person) => env.DB.prepare("UPDATE accounts SET google_sub = ? WHERE id = ?").bind(`sub-${who.id}`, who.id).run();
const seatOf = async (who: Person, address = "ee".repeat(16)) => ({ account: who.id, key: await sha256(who.key), address });

async function limited(kind: string, ip: string, count: number): Promise<void> {
  await env.DB.prepare("INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, ?)").bind(`${kind}:${await ipHashOf(env, from(ip))}`, Math.floor(NOW / HOUR), count).run();
}

async function until(check: () => boolean, what: string): Promise<void> {
  for (const end = Date.now() + 20_000; Date.now() < end; ) {
    if (check()) return;
    await new Promise((done) => setTimeout(done, 10));
  }
  throw new Error(`waited in vain for ${what}`);
}

async function sit(code: string, ticket: string): Promise<Seated> {
  const res = await env.ARENA_ROOMS.get(env.ARENA_ROOMS.idFromName(code)).fetch(`https://room/socket?ticket=${ticket}`, { headers: { upgrade: "websocket" } });
  expect(res.status).toBe(101);
  const seated: Seated = { ws: res.webSocket!, inbox: [] };
  seated.ws.accept();
  seated.ws.addEventListener("message", (e) => seated.inbox.push(JSON.parse(String(e.data))));
  return seated;
}

function spied(vars: Partial<Env> = {}): { env: Partial<Env>; seen: string[]; bodies: Record<string, unknown>[] } {
  const seen: string[] = [];
  const bodies: Record<string, unknown>[] = [];
  const name = (q: string) => (q.includes("device_keys") ? "account" : q.includes("arena:outside") ? "count" : q.includes("arena_addresses") ? "record" : q.includes("meta") ? "salt" : q.includes("rate_limits") ? (q.startsWith("SELECT") ? "limit read" : "limit") : q);
  const DB = new Proxy(env.DB, {
    get(target, key) {
      const value = Reflect.get(target, key);
      if (key === "prepare") return (q: string) => (q.includes("ip_salt") || seen.push(name(q)), target.prepare(q));
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const object = <T>(real: T, label: string): T => {
    const ns = real as unknown as DurableObjectNamespace;
    return {
      idFromName: (n: string) => ns.idFromName(n),
      get: (id: DurableObjectId) => ({
        fetch: (url: string, init?: RequestInit) => {
          seen.push(`${label} ${new URL(url).pathname}`);
          if (label === "room") bodies.push(JSON.parse(String(init?.body)));
          return ns.get(id).fetch(url, init);
        },
      }),
    } as unknown as T;
  };
  return { env: { DB, LOBBY: object(env.LOBBY, "lobby"), ARENA_ROOMS: object(env.ARENA_ROOMS, "room"), ...vars }, seen, bodies };
}

beforeEach(async () => {
  await env.DB.batch(["DELETE FROM arena_addresses", "DELETE FROM meta WHERE key LIKE 'arena_salt:%'", "DELETE FROM rate_limits WHERE key LIKE 'arena:%'", "DELETE FROM arena_holds", "DELETE FROM service_rounds", "DELETE FROM table_writes"].map((q) => env.DB.prepare(q)));
});

describe("the arena's admit routes: a room and a ticket from the platform", () => {
  it("a new room and a join by its code answer the room, a one-use ticket and the socket's path; the room seats each by the platform's word", async () => {
    const [host, guest, ip] = [await newAccount(), await newAccount(), freshIp()];
    const spy = spied();
    const opened = await create(host, { ip, env: spy.env });
    expect(opened).toMatchObject({ status: 200, data: SHAPE });
    const code = opened.data.room as string;
    expect(opened.data).toEqual({ room: code, ticket: opened.data.ticket, socket: `${ARENA_ROOMS_PATH}/${code}${ARENA_SOCKET_END}` });
    expect(spy.bodies).toEqual([{ account: host.id, name: host.nickname, keyHash: await sha256(host.key), ipKey: await arenaAddressKey(env, from(ip), NOW), code, create: true }]);
    const joined = await join(guest, code.toLowerCase());
    expect(joined).toMatchObject({ status: 200, data: { ...SHAPE, room: code, socket: `/v1/arena/rooms/${code}/socket` } });
    const [a, b] = [await sit(code, opened.data.ticket), await sit(code, joined.data.ticket)];
    await until(() => b.inbox.some((m) => m.t === "room" && m.seats?.length === 2), "both seated");
    expect([a.inbox.at(-1)!.host, b.inbox.at(-1)!.host, b.inbox.at(-1)!.seats]).toEqual([true, false, [{ seat: 0, name: host.nickname }, { seat: 1, name: guest.nickname }]]);
    a.ws.close();
    b.ws.close();
  });

  it("checks in order, cheapest first: nothing is written and no object is touched before the address's limits, and no object before the day's count", async () => {
    const [who, ip] = [await newAccount(), freshIp()];
    const tried = async (vars: Partial<Env>, act: (e: Partial<Env>) => Promise<{ status: number; data: { error?: string } }>) => {
      const spy = spied(vars);
      const res = await act(spy.env);
      return [res.status, res.data.error, spy.seen];
    };
    const off = { ARENA_ROOMS: undefined };
    expect(await tried(off, (e) => create(who, { env: e }))).toEqual([503, "arena_off", []]);
    expect(await tried(off, (e) => join(who, "ABCDEFGH", { env: e }))).toEqual([503, "arena_off", []]);
    expect(await tried(off, (e) => call("GET", `${ARENA_ROOMS_PATH}/ABCDEFGH${ARENA_SOCKET_END}`, { env: e }))).toEqual([503, "arena_off", []]);
    expect(await tried(off, (e) => call("POST", ARENA_ROOMS_PATH, { env: e, body: "x".repeat(LIMITS.maxBody + 1) }))).toEqual([503, "arena_off", []]);
    expect(await tried(off, (e) => call("POST", ARENA_ROOMS_PATH, { env: e, body: "{" }))).toEqual([503, "arena_off", []]);
    expect(await tried({}, (e) => call("POST", ARENA_ROOMS_PATH, { env: e, body: "x".repeat(LIMITS.maxBody + 1) }))).toEqual([413, "body_too_large", []]);
    expect(await tried({}, (e) => call("POST", "/v1/arena/admit", { env: e, key: who.key }))).toEqual([404, "not_found", []]);
    expect(await tried({}, (e) => call("POST", ARENA_ROOMS_PATH, { env: e }))).toEqual([401, "unauthorized", []]);
    expect(await tried({}, (e) => call("POST", ARENA_ROOMS_PATH, { env: e, key: `nak_${"k".repeat(43)}` }))).toEqual([401, "key_revoked", ["account"]]);
    expect([await records(), await outside()]).toEqual([[], null]);

    await limited("arena-admit", ip, LIMITS.arenaAdmitsPerIpHour);
    expect(await tried({}, (e) => create(who, { ip, env: e }))).toEqual([429, "rate_limited", ["account", "limit"]]);
    expect(await tried({}, (e) => join(who, "ABCDEFG", { env: e }))).toEqual([404, "unknown_room", ["account", "limit", "limit read", "limit"]]);
    expect([await records(), await outside()]).toEqual([[], null]);

    const full = { ARENA_OUTSIDE_DAY: String(COST - 1) };
    expect(await tried(full, (e) => create(who, { env: e }))).toEqual([503, "daily_limit", ["account", "limit", "limit", "salt", "salt", "count", "record"]]);
    expect([await records(), await outside()]).toEqual([[], null]);

    expect(await tried({}, (e) => create(who, { env: e }))).toEqual([200, undefined, ["account", "limit", "limit", "salt", "salt", "count", "record", "lobby /check", "room /admit"]]);
    expect(await tried({}, (e) => join(who, "ABCDEFGH", { env: e }))).toEqual([404, "unknown_room", ["account", "limit", "limit read", "salt", "salt", "count", "record", "lobby /check", "room /admit", "limit"]]);
  });

  it("holds an address to 60 admits an hour, 10 new rooms and 20 wrong codes, the card tables' own count of them", async () => {
    expect([LIMITS.arenaAdmitsPerIpHour, LIMITS.arenaRoomsPerIpHour, LIMITS.codeGuessesPerIpHour]).toEqual([60, 10, 20]);
    const [who, other] = [await newAccount(), await newAccount()];
    const code = (await create(other)).data.room as string;

    const admits = freshIp();
    await limited("arena-admit", admits, 59);
    expect((await join(who, code, { ip: admits })).status).toBe(200);
    expect(await join(who, code, { ip: admits })).toMatchObject({ status: 429, data: { error: "rate_limited" } });

    const rooms = freshIp();
    await limited("arena-room", rooms, 9);
    expect((await create(who, { ip: rooms })).status).toBe(200);
    expect(await create(who, { ip: rooms })).toMatchObject({ status: 429, data: { error: "rate_limited" } });
    expect((await join(who, code, { ip: rooms })).status).toBe(200);

    const guesses = freshIp();
    await limited("guess", guesses, 18);
    expect(await join(who, "abc", { ip: guesses })).toMatchObject({ status: 404, data: { error: "unknown_room" } });
    expect(await join(who, "ZZZZZZZZ", { ip: guesses })).toMatchObject({ status: 404, data: { error: "unknown_room", message: "no room has this code" } });
    expect(await counted("guess", guesses)).toBe(20);
    const before = await outside();
    expect(await join(who, code, { ip: guesses })).toMatchObject({ status: 429, data: { error: "rate_limited", message: "too many wrong room codes from this address; try again later" } });
    expect(await outside()).toEqual(before);
    expect(await join(who, 7, { ip: guesses })).toMatchObject({ status: 429 });
  });

  it("the lobby's cap of two tables and two hosted rooms holds for the arena's rooms, and the room's refusals come back as they are", async () => {
    const [host, other] = [await newAccount(), await newAccount()];
    const mine = [(await create(host)).data.room as string, (await create(host)).data.room as string];
    const theirs = (await create(other)).data.room as string;
    for (const room of mine) expect(await seats(env, GAME, { room, accounts: [host.id], host: host.id })).toEqual({ answer: "ok" });
    expect(await create(host)).toMatchObject({ status: 409, data: { error: "too_many_rooms" } });
    expect(await join(host, theirs)).toMatchObject({ status: 409, data: { error: "too_many_tables" } });
    expect((await join(host, mine[0])).status).toBe(200);
    for (const room of mine) await seats(env, GAME, { room, accounts: [], host: null, closed: true });

    const people: Person[] = [];
    for (let i = 0; i < 9; i++) people.push(await newAccount());
    const waiting = (await create(people[0])).data.room as string;
    for (const p of people.slice(1, 8)) expect((await join(p, waiting)).status).toBe(200);
    expect(await join(people[8], waiting)).toMatchObject({ status: 429, data: { error: "busy" } });

    const crowded = await create(people[0]);
    const sat = [await sit(crowded.data.room, crowded.data.ticket)];
    for (const p of people.slice(1, 4)) sat.push(await sit(crowded.data.room, (await join(p, crowded.data.room)).data.ticket));
    expect(await join(people[4], crowded.data.room)).toMatchObject({ status: 409, data: { error: "room_full", message: "this room is full" } });
    for (const s of sat) s.ws.close();
  });

  it("passes the room's answer on only in the words it knows: a 409 of another word, another status, or a ticket not of a ticket's shape is the platform's own 500", async () => {
    const who = await newAccount();
    const answering = (status: number, body: unknown) => ({ idFromName: (n: string) => env.ARENA_ROOMS.idFromName(n), get: () => ({ fetch: async () => Response.json(body, { status }) }) }) as unknown as DurableObjectNamespace;
    for (const error of ["room_full", "playing", "room_exists"]) expect(await create(who, { env: { ARENA_ROOMS: answering(409, { error }) } }), error).toMatchObject({ status: 409, data: { error } });
    const odd: [number, unknown][] = [[409, { error: "key_revoked" }], [409, { error: "toString" }], [409, { error: "you lost: a message from the room" }], [409, {}], [401, { error: "key_revoked" }], [200, { ticket: 7 }], [200, { ticket: "t".repeat(25) }], [200, { ticket: "t t".repeat(8) }], [200, {}]];
    for (const [status, body] of odd) expect(await create(who, { env: { ARENA_ROOMS: answering(status, body) } }), JSON.stringify(body)).toMatchObject({ status: 500, data: { error: "internal" } });
  });
});

describe("the day's count of the arena's requests outside a round", () => {
  it("is 20,000 in production's numbers, lowered by a deployment's variable and never raised; a sitting counts 16", () => {
    expect([TABLE_LIMITS.arenaOutsideDay, COST]).toEqual([20_000, 16]);
    expect(COST).toBe(2 + 1 + (WAITING_MESSAGES + 1) + 1 + 1);
    expect(["1000", "30000", "0", "1e3", "-5", ""].map((v) => tableBudgets({ ARENA_OUTSIDE_DAY: v }).arenaOutside)).toEqual([1_000, 20_000, 0, 0, 0, 0]);
    expect(tableBudgets({}).arenaOutside).toBe(20_000);
  });

  it("each admit takes a sitting's most while the day has room; past the line the routes refuse before any object, and write nothing but the address's hourly count", async () => {
    const [a, b, c] = [await newAccount(), await newAccount(), await newAccount()];
    const vars = { ARENA_OUTSIDE_DAY: String(2 * COST + COST - 1) };
    const code = (await create(a, { env: vars })).data.room as string;
    expect(await outside()).toEqual({ count: COST, window_start: TODAY * 24 });
    expect((await join(b, code, { env: vars })).status).toBe(200);
    expect(await outside()).toEqual({ count: 2 * COST, window_start: TODAY * 24 });

    const [spy, ip] = [spied(vars), freshIp()];
    const refused = await join(c, code, { env: spy.env, ip });
    expect(refused).toMatchObject({ status: 503, data: { error: "daily_limit", resetsAt: (TODAY + 1) * DAY } });
    expect(spy.seen.filter((s) => /lobby|room/.test(s))).toEqual([]);
    expect([await outside(), (await records()).map((r) => r.account_id).sort(), await counted("arena-admit", ip)]).toEqual([{ count: 2 * COST, window_start: TODAY * 24 }, [a.id, b.id].sort(), 1]);

    expect((await join(c, code, { env: vars, now: (TODAY + 1) * DAY })).status).toBe(200);
    expect(await outside()).toEqual({ count: COST, window_start: (TODAY + 1) * 24 });
    expect(await join(c, code, { env: vars, now: NOW })).toMatchObject({ status: 503, data: { error: "daily_limit" } });
    expect(await outside()).toEqual({ count: COST, window_start: (TODAY + 1) * 24 });
  });

  it("a line of exactly three sittings takes the third admit and refuses the fourth", async () => {
    const vars = { ARENA_OUTSIDE_DAY: String(3 * COST) };
    const statuses = [];
    for (let i = 0; i < 4; i++) statuses.push((await create(await newAccount(), { env: vars })).status);
    expect([statuses, (await outside())!.count]).toEqual([[200, 200, 200, 503], 3 * COST]);
  });

  it("a line that is 0, a typo or below one sitting admits nobody and writes no count and no record", async () => {
    const who = await newAccount();
    for (const line of ["0", "many", String(COST - 1)]) {
      expect(await create(who, { env: { ARENA_OUTSIDE_DAY: line } })).toMatchObject({ status: 503, data: { error: "daily_limit" } });
      expect([await outside(), await records()]).toEqual([null, []]);
    }
    expect((await create(who, { env: { ARENA_OUTSIDE_DAY: String(COST) } })).status).toBe(200);
    expect(await outside()).toEqual({ count: COST, window_start: TODAY * 24 });
  });
});

describe("a guest's address: made and recorded by the platform", () => {
  it("the key is salted on the UTC day: one key from 00:00 to 24:00 UTC where the card tables' turns at 17:00, another the next day, and never the tables' key", async () => {
    const [ip, start] = [freshIp(), TODAY * DAY];
    const at = (h: number) => arenaAddressKey(env, from(ip), start + h * HOUR);
    const [early, late, next] = [await at(1), await at(23), await at(25)];
    expect(early).toMatch(/^[0-9a-f]{32}$/);
    expect([late === early, next === early, (await tableAddressKey(env, from(ip), start + HOUR)) === (await tableAddressKey(env, from(ip), start + 23 * HOUR))]).toEqual([true, false, false]);
    expect([await tableAddressKey(env, from(ip), start + HOUR), await arenaAddressKey(env, from(freshIp()), start + HOUR)]).not.toContain(early);
    expect(await arenaAddressKey(env, from("2001:db8:1:12ab::1"), NOW)).toBe(await arenaAddressKey(env, from("2001:db8:1:12cd::2"), NOW));
    expect(await all("SELECT key FROM meta WHERE key LIKE 'arena_salt:%' ORDER BY key")).toEqual([{ key: `arena_salt:${TODAY}` }, { key: `arena_salt:${TODAY + 1}` }]);
  });

  it("at 20:00 UTC, past Vietnam's midnight, the count, the record and the clean-up are still the UTC day's, and open takes the guest", async () => {
    const guest = await newAccount();
    expect((await create(guest, { now: LATE })).status).toBe(200);
    expect([await outside(), (await records()).map((r) => r.day)]).toEqual([{ count: COST, window_start: TODAY * 24 }, [TODAY]]);
    expect(await open(env, GAME, { room: "room-1", round: roundKey(), seats: [await seatOf(guest)] }, LATE)).toEqual({ answer: "ok" });
    await cleanUp(env, LATE + 17 * MINUTE);
    expect([(await records()).map((r) => r.day), (await all<{ key: string }>("SELECT key FROM meta WHERE key LIKE 'arena_salt:%'")).map((r) => r.key)]).toEqual([[TODAY], [`arena_salt:${TODAY}`]]);
  });

  it("a guest's admit records the key of its address for the UTC day, one row an account that the next admit replaces; a linked account's records nothing", async () => {
    const [guest, member, first, second] = [await newAccount(), await newAccount(), freshIp(), freshIp()];
    await linked(member);
    const code = (await create(guest, { ip: first })).data.room as string;
    expect(await records()).toEqual([{ account_id: guest.id, day: TODAY, address: await arenaAddressKey(env, from(first), NOW) }]);
    expect((await join(guest, code, { ip: second })).status).toBe(200);
    expect((await join(member, code, { ip: second })).status).toBe(200);
    expect(await records()).toEqual([{ account_id: guest.id, day: TODAY, address: await arenaAddressKey(env, from(second), NOW) }]);
    expect((await outside())!.count).toBe(3 * COST);
  });

  it("migration 0015 only adds the record's table, and the daily clean-up drops a record and its salt once their UTC day is over", async () => {
    expect(production.TEST_MIGRATIONS.find((m) => m.name.startsWith("0015_"))!.queries.map((q) => q.replace(/\s+/g, " ").trim().replace(/;$/, ""))).toEqual([
      "CREATE TABLE arena_addresses ( account_id TEXT PRIMARY KEY, day INTEGER NOT NULL, address TEXT NOT NULL ) WITHOUT ROWID",
    ]);
    const [old, fresh] = [await newAccount(), await newAccount()];
    expect((await create(old, { now: NOW - DAY })).status).toBe(200);
    expect((await create(fresh)).status).toBe(200);
    const salts = () => all<{ key: string }>("SELECT key FROM meta WHERE key LIKE 'arena_salt:%' ORDER BY key");
    expect([(await records()).map((r) => r.day).sort(), (await salts()).map((s) => s.key)]).toEqual([[TODAY - 1, TODAY], [`arena_salt:${TODAY - 1}`, `arena_salt:${TODAY}`]]);
    await cleanUp(env, NOW);
    expect([await records(), await salts()]).toMatchObject([[{ account_id: fresh.id, day: TODAY }], [{ key: `arena_salt:${TODAY}` }]]);
    await cleanUp(env, NOW + DAY);
    expect([await records(), await salts()]).toEqual([[], []]);
  });
});

describe("open takes a guest's address from the platform's record, never from the room", () => {
  const body = (who: unknown[], round = roundKey()) => ({ room: "room-1", round, seats: who });
  const shares = () => all<{ key: string; count: number }>("SELECT key, count FROM rate_limits WHERE key LIKE 'arena:ip:%' ORDER BY key");
  const state = async () => [await all("SELECT * FROM arena_holds"), await all("SELECT * FROM service_rounds"), await all("SELECT arena_requests, arena_ms FROM table_writes WHERE arena_requests + arena_ms > 0"), await all("SELECT * FROM rate_limits WHERE key LIKE 'arena:%' AND key <> 'arena:outside'")];

  it("charges the address the guest was admitted from, whatever address the room sends", async () => {
    const [guest, ip] = [await newAccount(), freshIp()];
    expect((await create(guest, { ip })).status).toBe(200);
    const key = await arenaAddressKey(env, from(ip), NOW);
    expect(await open(env, GAME, body([await seatOf(guest, "ee".repeat(16))]), NOW)).toEqual({ answer: "ok" });
    expect([await shares(), await all("SELECT addresses FROM arena_holds")]).toEqual([[{ key: `arena:ip:${key}`, count: roundHold(1).requests }], [{ addresses: JSON.stringify([key]) }]]);
  });

  it("answers revoked for a guest seat with no record of today, with a revoked key's seats, and writes nothing; a linked account needs no record", async () => {
    const [never, yesterday, today, member, gone] = [await newAccount(), await newAccount(), await newAccount(), await newAccount(), await newAccount()];
    await linked(member);
    expect((await create(yesterday, { now: NOW - DAY })).status).toBe(200);
    expect((await create(today)).status).toBe(200);
    const before = await state();
    expect(await open(env, GAME, body([await seatOf(never)]), NOW)).toEqual({ answer: "revoked", seats: [never.id] });
    expect(await open(env, GAME, body([await seatOf(yesterday)]), NOW)).toEqual({ answer: "revoked", seats: [yesterday.id] });
    expect(await open(env, GAME, body([await seatOf(today), { ...(await seatOf(gone)), key: "0".repeat(64) }, null, await seatOf(never)]), NOW)).toEqual({ answer: "revoked", seats: [gone.id, never.id] });
    expect(await state()).toEqual(before);
    expect(await open(env, GAME, body([await seatOf(member), await seatOf(today)]), NOW)).toEqual({ answer: "ok" });
  });

  it("a round already open is still answered ok when a seat's record has since gone", async () => {
    const guest = await newAccount();
    expect((await create(guest)).status).toBe(200);
    const again = body([await seatOf(guest)]);
    expect(await open(env, GAME, again, NOW)).toEqual({ answer: "ok" });
    await env.DB.prepare("DELETE FROM arena_addresses").run();
    expect(await open(env, GAME, again, NOW + MINUTE)).toEqual({ answer: "ok" });
    expect(await open(env, GAME, body([await seatOf(guest)]), NOW + MINUTE)).toEqual({ answer: "revoked", seats: [guest.id] });
  });
});

describe("ArenaCalls: the platform's door for the arena's rooms", () => {
  it("is the Worker's export, the name the game service's binding gives", () => {
    expect(Exported).toBe(ArenaCalls);
  });

  const door = (path: string, body?: unknown, method = "POST") =>
    new ArenaCalls(createExecutionContext(), env).fetch(new Request(`https://platform${path}`, { method, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) }));
  const said = async (res: Response) => [res.status, await res.json()];

  afterEach(() => {
    vi.useRealTimers();
  });

  it("answers each call as its handler does, for bomb_factory and on the platform's own clock, whatever the body says of either", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW + 5 * MINUTE);
    const [a, b] = [await newAccount(), await newAccount()];
    for (const p of [a, b]) await linked(p);
    const [round, extra] = [roundKey(), { game: "tien_len", now: 1, at: 1 }];
    expect(await said(await door("/open", { ...extra, room: "room-1", round, seats: [await seatOf(a), await seatOf(b)] }))).toEqual([200, { answer: "ok" }]);
    expect(await all("SELECT game, opened_at FROM service_rounds")).toEqual([{ game: GAME, opened_at: NOW + 5 * MINUTE }]);
    expect(await said(await door("/revoked", { ...extra, key: await sha256(a.key) }))).toEqual([200, { answer: "ok", revoked: false }]);
    expect(await said(await door("/revoked", { key: "0".repeat(64) }))).toEqual([200, { answer: "ok", revoked: true }]);
    expect(await said(await door("/seats", { ...extra, room: "room-1", accounts: [a.id, b.id], host: a.id }))).toEqual([200, { answer: "ok" }]);
    expect(await said(await door("/seats", { room: "room-1", accounts: [], host: null, closed: true }))).toEqual([200, { answer: "ok" }]);
    vi.setSystemTime(NOW + 6 * MINUTE);
    const report = { ...extra, room: "room-1", round, ranks: [{ account: a.id, place: 1, own: true }, { account: b.id, place: 2, own: true }], used: { requests: 100 } };
    const banked = await said(await door("/result", report));
    expect(banked).toEqual([200, await result(env, GAME, report, NOW + 6 * MINUTE)]);
    expect([(banked[1] as { answer: string }).answer, await all("SELECT settled_at FROM service_rounds")]).toEqual(["ok", [{ settled_at: NOW + 6 * MINUTE }]]);
  });

  it("answers nothing but a POST of one of the four calls with a JSON object of the API's size, and writes nothing otherwise", async () => {
    const before = await all("SELECT * FROM service_rounds");
    for (const [path, method] of [["/open", "GET"], ["/admit", "POST"], ["/open/x", "POST"], ["/", "POST"], ["/test", "POST"], ["/v1/health", "GET"]]) {
      expect(await said(await door(path, method === "GET" ? undefined : {}, method))).toEqual([404, { error: "not_found" }]);
    }
    for (const body of ["[]", "null", "7", "{", JSON.stringify({ room: "x".repeat(LIMITS.maxBody) })]) expect(await said(await door("/open", body))).toEqual([400, { answer: "bad_request" }]);
    expect(await said(await door("/open", {}))).toEqual([200, { answer: "bad_request" }]);
    expect(await said(await door("/result", ""))).toEqual([200, { answer: "bad_request" }]);
    expect(await all("SELECT * FROM service_rounds")).toEqual(before);
  });
});
