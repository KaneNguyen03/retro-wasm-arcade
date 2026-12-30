import { createExecutionContext, env as production } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ArenaCalls as Exported, cleanUp, type Env, handle } from "../src/index";
import { ARENA_JOIN_PATH, ARENA_ROOMS_PATH, ARENA_SOCKET_END, ARENA_WIRE_VERSION, ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from "../src/gen/proto";
import { arenaAddressKey, roundHold } from "../src/limits/arena";
import { REQUEST_SPLIT, TABLE_LIMITS, tableBudgets } from "../src/limits/budgets";
import { ipHashOf } from "../src/limits/rate";
import { tableAddressKey } from "../src/limits/tables";
import { open, result, seats } from "../src/services/calls";
import { ArenaCalls } from "../src/services/entry";
import { LIMITS } from "../src/shared/config";
import { sha256 } from "../src/shared/crypto";
import { utcDayOf } from "../src/shared/time";
import { SEAT_PROMISE_MS } from "../src/tables/config";
import { AFTER_CLOSE_MOST, TICKET_MS, WAITING_MESSAGES } from "../../services/arena/src/room";
import { inLobby } from "./connection-helpers";
import { call, DAY, freshIp, HOUR, MINUTE, newAccount, NOW } from "./helpers";

const env = { ...production } as typeof production & Env;
const GAME = "bomb_factory";
const TODAY = utcDayOf(NOW);
const LATE = TODAY * DAY + 20 * HOUR;
const [COST, SOCKET] = [TABLE_LIMITS.arenaAdmitRequests, TABLE_LIMITS.arenaSocketRequests];
const TICKET = "t".repeat(24);
const SHAPE = { room: expect.stringMatching(new RegExp(`^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`)), ticket: expect.stringMatching(/^[A-Za-z0-9_-]{24}$/) };

type Person = Awaited<ReturnType<typeof newAccount>>;
type Seated = { ws: WebSocket; inbox: { t: string; host?: boolean; seats?: { seat: number; name: string }[] }[]; closed: number | null };

let made = 0;
const roundKey = () => `admit-${String(++made).padStart(6, "0")}-key`;
const from = (ip: string) => new Request("http://api.test/", { headers: { "cf-connecting-ip": ip } });
const all = async <T>(sql: string, ...binds: (string | number)[]) => (await env.DB.prepare(sql).bind(...binds).all<T>()).results;
const outside = async () => (await all<{ count: number; window_start: number }>("SELECT count, window_start FROM rate_limits WHERE key = 'arena:outside'"))[0] ?? null;
const part = async (ip: string, now = NOW) => (await all<{ count: number }>("SELECT count FROM rate_limits WHERE key = ?", `arena:outside:${await arenaAddressKey(env, from(ip), now)}`))[0]?.count ?? 0;
const control = (path: string, body: unknown) => env.FAKE_PLATFORM.fetch(`https://fake${path}`, { method: "POST", body: JSON.stringify(body) });
const hook = async (code: string, query: string) => (await env.ARENA_ROOMS.get(env.ARENA_ROOMS.idFromName(code)).fetch(`https://room/test?${query}`)).json() as Promise<{ room: { code: string } | null }>;
const records = () => all<{ account_id: string; day: number; address: string }>("SELECT * FROM arena_addresses ORDER BY account_id");
const counted = async (kind: string, ip: string) => (await all<{ count: number }>("SELECT count FROM rate_limits WHERE key = ?", `${kind}:${await ipHashOf(env, from(ip), kind.startsWith("arena-") ? "network" : "ip")}`))[0]?.count ?? 0;
const create = (who: Person, o: { ip?: string; now?: number; env?: Partial<Env>; v?: unknown } = {}) => call("POST", ARENA_ROOMS_PATH, { key: who.key, body: { v: "v" in o ? o.v : ARENA_WIRE_VERSION }, ...o });
const join = (who: Person, code: unknown, o: { ip?: string; now?: number; env?: Partial<Env> } = {}) => call("POST", ARENA_JOIN_PATH, { key: who.key, body: { code, v: ARENA_WIRE_VERSION }, ...o });
const linked = (who: Person) => env.DB.prepare("UPDATE accounts SET google_sub = ? WHERE id = ?").bind(`sub-${who.id}`, who.id).run();
const seatOf = async (who: Person, address = "ee".repeat(16)) => ({ account: who.id, key: await sha256(who.key), address });

async function limited(kind: string, ip: string, count: number): Promise<void> {
  await env.DB.prepare("INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, ?)").bind(`${kind}:${await ipHashOf(env, from(ip), kind.startsWith("arena-") ? "network" : "ip")}`, Math.floor(NOW / HOUR), count).run();
}

async function until(check: () => boolean, what: string): Promise<void> {
  for (const end = Date.now() + 20_000; Date.now() < end; ) {
    if (check()) return;
    await new Promise((done) => setTimeout(done, 10));
  }
  throw new Error(`waited in vain for ${what}`);
}

function upgrade(code: string, ticket: string, o: { ip?: string; now?: number; env?: Partial<Env>; headers?: Record<string, string> } = {}): Promise<Response> {
  const headers = { upgrade: "websocket", "cf-connecting-ip": o.ip ?? freshIp(), ...o.headers };
  return handle(new Request(`http://api.test${ARENA_ROOMS_PATH}/${code}${ARENA_SOCKET_END}?ticket=${ticket}`, { headers }), { ...env, ...o.env }, o.now ?? NOW);
}

const refusal = async (res: Response) => [res.status, ((await res.json()) as { error: string }).error];

async function sit(code: string, ticket: string, ip: string): Promise<Seated> {
  const res = await upgrade(code, ticket, { ip });
  expect(res.status).toBe(101);
  const seated: Seated = { ws: res.webSocket!, inbox: [], closed: null };
  seated.ws.accept();
  seated.ws.addEventListener("message", (e) => seated.inbox.push(JSON.parse(String(e.data))));
  seated.ws.addEventListener("close", (e) => {
    seated.closed = e.code;
  });
  return seated;
}

function spied(vars: Partial<Env> = {}): { env: Partial<Env>; seen: string[]; bodies: Record<string, unknown>[]; asked: string[]; heads: string[][]; near: unknown[] } {
  const near: unknown[] = [];
  const seen: string[] = [];
  const bodies: Record<string, unknown>[] = [];
  const asked: string[] = [];
  const heads: string[][] = [];
  const name = (q: string) => (q.includes("device_keys") ? "account" : q.includes("arena:outside") || q.includes("changes() > 0") ? "count" : q.includes("arena_addresses") ? "record" : q.includes("meta") ? "salt" : q.includes("rate_limits") ? (q.startsWith("SELECT") ? "limit read" : "limit") : q);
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
      get: (id: DurableObjectId, options?: DurableObjectNamespaceGetDurableObjectOptions) => ({
        fetch: (to: string | Request, init?: RequestInit) => {
          const url = new URL(typeof to === "string" ? to : to.url);
          seen.push(`${label} ${url.pathname}`);
          if (label === "room" && init?.body) bodies.push(JSON.parse(String(init.body)));
          if (label === "room") near.push(options?.locationHint ?? null);
          if (label === "room" && url.search) asked.push(url.search);
          if (label === "room" && typeof to !== "string") heads.push([...to.headers.keys()].sort());
          return ns.get(id, options).fetch(to as string, init);
        },
      }),
    } as unknown as T;
  };
  return { env: { DB, LOBBY: object(env.LOBBY, "lobby"), ARENA_ROOMS: object(env.ARENA_ROOMS, "room"), ...vars }, seen, bodies, asked, heads, near };
}

beforeEach(async () => {
  await env.DB.batch(["DELETE FROM arena_addresses", "DELETE FROM meta WHERE key LIKE 'arena_salt:%'", "DELETE FROM rate_limits WHERE key LIKE 'arena:%'", "DELETE FROM arena_holds", "DELETE FROM service_rounds", "DELETE FROM table_writes"].map((q) => env.DB.prepare(q)));
});

describe("the arena's admit routes: a room and a ticket from the platform", () => {
  it("a new room and a join by its code answer the room, a one-use ticket and the socket's path; the room seats each by the platform's word", async () => {
    const [host, guest, ip, other] = [await newAccount(), await newAccount(), freshIp(), freshIp()];
    const spy = spied();
    const opened = await create(host, { ip, env: spy.env });
    expect(opened).toMatchObject({ status: 200, data: SHAPE });
    const code = opened.data.room as string;
    expect(opened.data).toEqual({ room: code, ticket: opened.data.ticket, socket: `${ARENA_ROOMS_PATH}/${code}${ARENA_SOCKET_END}` });
    expect(spy.bodies).toEqual([{ account: host.id, name: host.nickname, keyHash: await sha256(host.key), ipKey: await arenaAddressKey(env, from(ip), NOW), code, create: true, v: ARENA_WIRE_VERSION }]);
    const joined = await join(guest, code.toLowerCase(), { ip: other, env: spy.env });
    expect(joined).toMatchObject({ status: 200, data: { ...SHAPE, room: code, socket: `/v1/arena/rooms/${code}/socket` } });
    expect(spy.near, "only the call that makes a room says where it should live").toEqual(["apac-se", null]);
    const [a, b] = [await sit(code, opened.data.ticket, ip), await sit(code, joined.data.ticket, other)];
    await until(() => b.inbox.some((m) => m.t === "room" && m.seats?.length === 2), "both seated");
    expect([a.inbox.at(-1)!.host, b.inbox.at(-1)!.host, b.inbox.at(-1)!.seats]).toEqual([true, false, [{ seat: 0, name: host.nickname, animal: 0 }, { seat: 1, name: guest.nickname, animal: 1 }]]);
    a.ws.close();
    b.ws.close();
  });

  it("checks in order, cheapest first: nothing is written and no object is touched before the address's limits, and no object before the day's count; a release the lobby does not take still counts the wrong code", async () => {
    const [who, ip] = [await newAccount(), freshIp()];
    const tried = async (vars: Partial<Env>, act: (e: Partial<Env>) => Promise<{ status: number; data: { error?: string } }>) => {
      const spy = spied(vars);
      const res = await act(spy.env);
      return [res.status, res.data.error, spy.seen];
    };
    const off = { ARENA_ROOMS: undefined };
    expect(await tried(off, (e) => create(who, { env: e }))).toEqual([503, "arena_off", []]);
    expect(await tried(off, (e) => join(who, "ABCDEFGH", { env: e }))).toEqual([503, "arena_off", []]);
    expect(await tried(off, (e) => call("POST", "/v1/arena/", { env: e, body: "{" }))).toEqual([503, "arena_off", []]);
    expect(await tried(off, (e) => call("POST", "/v1/arena", { env: e }))).toEqual([503, "arena_off", []]);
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

    const full = { ARENA_OUTSIDE_DAY: String(5 * COST - 1) };
    expect(await tried(full, (e) => create(who, { env: e }))).toEqual([503, "daily_limit", ["account", "limit", "limit", "salt", "salt", "count", "count"]]);
    expect([await records(), await outside()]).toEqual([[], null]);

    expect(await tried({}, (e) => create(who, { env: e }))).toEqual([200, undefined, ["account", "limit", "limit", "salt", "salt", "count", "count", "lobby /check", "room /admit", "record"]]);
    expect(await tried({}, (e) => join(who, "ABCDEFGH", { env: e }))).toEqual([404, "unknown_room", ["account", "limit", "limit read", "salt", "salt", "count", "count", "lobby /check", "room /admit", "lobby /release", "limit"]]);
    const noRelease = (e: Partial<Env>) => ({ ...e, LOBBY: { idFromName: (n: string) => e.LOBBY!.idFromName(n), get: (id: DurableObjectId) => ({ fetch: (to: string, init?: RequestInit) => (to.endsWith("/release") ? Promise.reject(new Error("no lobby")) : e.LOBBY!.get(id).fetch(to, init)) }) } as unknown as Env["LOBBY"] });
    expect(await tried({}, (e) => join(who, "ABCDEFGH", { env: noRelease(e) }))).toEqual([404, "unknown_room", ["account", "limit", "limit read", "salt", "salt", "count", "count", "lobby /check", "room /admit", "limit"]]);
  });

  it("holds an address to 150 admits an hour, 20 new rooms and 20 wrong codes, the card tables' own count of them", async () => {
    expect([LIMITS.arenaAdmitsPerIpHour, LIMITS.arenaRoomsPerIpHour, LIMITS.codeGuessesPerIpHour]).toEqual([150, 20, 20]);
    const [who, other] = [await newAccount(), await newAccount()];
    const code = (await create(other)).data.room as string;

    const admits = freshIp();
    await limited("arena-admit", admits, 149);
    expect((await join(who, code, { ip: admits })).status).toBe(200);
    expect(await join(who, code, { ip: admits })).toMatchObject({ status: 429, data: { error: "rate_limited" } });

    const rooms = freshIp();
    await limited("arena-room", rooms, 19);
    expect((await create(who, { ip: rooms })).status).toBe(200);
    expect(await create(who, { ip: rooms })).toMatchObject({ status: 429, data: { error: "rate_limited" } });
    expect((await join(who, code, { ip: rooms })).status).toBe(200);

    const [guesses, guesser] = [freshIp(), await newAccount()];
    await limited("guess", guesses, 18);
    expect(await join(guesser, "abc", { ip: guesses })).toMatchObject({ status: 404, data: { error: "unknown_room" } });
    expect(await join(guesser, "ZZZZZZZZ", { ip: guesses })).toMatchObject({ status: 404, data: { error: "unknown_room", message: "no room has this code" } });
    expect(await counted("guess", guesses)).toBe(20);
    const before = await outside();
    expect(await join(who, code, { ip: guesses })).toMatchObject({ status: 429, data: { error: "rate_limited", message: "too many wrong room codes from this address; try again later" } });
    expect(await outside()).toEqual(before);
    expect(await join(who, 7, { ip: guesses })).toMatchObject({ status: 429 });
  });

  it("counts the hourly admits, rooms and upgrades of an IPv6 address by its /56, the key of its daily shares, and wrong codes by its /64, as the card tables do", async () => {
    const [who, other] = [await newAccount(), await newAccount()];
    const code = (await create(other)).data.room as string;
    const near = (prefix: string) => [`2001:db8:${prefix}:100::1`, `2001:db8:${prefix}:1ff::9`, `2001:db8:${prefix}:200::1`];
    const [a, a2, a3] = near("a");
    expect(await arenaAddressKey(env, from(a), NOW)).toBe(await arenaAddressKey(env, from(a2), NOW));
    await limited("arena-admit", a, LIMITS.arenaAdmitsPerIpHour);
    expect(await join(who, code, { ip: a2 })).toMatchObject({ status: 429, data: { error: "rate_limited" } });
    expect((await join(who, code, { ip: a3 })).status).toBe(200);
    const [r, r2] = near("b");
    await limited("arena-room", r, LIMITS.arenaRoomsPerIpHour);
    expect(await create(who, { ip: r2 })).toMatchObject({ status: 429, data: { error: "rate_limited" } });
    const [k, k2] = near("c");
    await limited("arena-socket", k, LIMITS.arenaSocketsPerIpHour);
    expect(await refusal(await upgrade(code, TICKET, { ip: k2 }))).toEqual([429, "rate_limited"]);
    const [g, g2] = near("d");
    await limited("guess", g, LIMITS.codeGuessesPerIpHour);
    expect(await join(who, "ZZZZZZZZ", { ip: g2 })).toMatchObject({ status: 404, data: { error: "unknown_room" } });
    expect(await join(who, "ZZZZZZZZ", { ip: g })).toMatchObject({ status: 429, data: { error: "rate_limited" } });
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

    const home = freshIp();
    const crowded = await create(people[0], { ip: home });
    const sat = [await sit(crowded.data.room, crowded.data.ticket, home)];
    for (const p of people.slice(1, 4)) sat.push(await sit(crowded.data.room, (await join(p, crowded.data.room, { ip: home })).data.ticket, home));
    expect(await join(people[4], crowded.data.room)).toMatchObject({ status: 409, data: { error: "room_full", message: "this room is full" } });
    for (const s of sat) s.ws.close();
  });

  it("passes the page's wire to the room as it came when it is a byte, else as null, and the room refuses a page of any wire but its own before it sits, as old_page", async () => {
    for (const [v, passed] of [[ARENA_WIRE_VERSION - 1, ARENA_WIRE_VERSION - 1], [256, null], [String(ARENA_WIRE_VERSION), null], [2.5, null], [undefined, null]] as const) {
      const spy = spied();
      const res = await create(await newAccount(), { env: spy.env, v });
      expect([res.status, res.data.error, spy.bodies.map((b) => (b as { v: unknown }).v)], `wire ${v}`).toEqual([409, "old_page", [passed]]);
    }
  });

  it("passes the room's answer on only in the words it knows: a 409 of another word, another status, or a ticket not of a ticket's shape is the platform's own 500", async () => {
    const answering = (status: number, body: unknown) => ({ idFromName: (n: string) => env.ARENA_ROOMS.idFromName(n), get: () => ({ fetch: async () => Response.json(body, { status }) }) }) as unknown as DurableObjectNamespace;
    for (const error of ["room_full", "playing", "room_exists", "old_page"]) expect(await create(await newAccount(), { env: { ARENA_ROOMS: answering(409, { error }) } }), error).toMatchObject({ status: 409, data: { error } });
    const odd: [number, unknown][] = [[409, { error: "key_revoked" }], [409, { error: "toString" }], [409, { error: "you lost: a message from the room" }], [409, {}], [401, { error: "key_revoked" }], [200, { ticket: 7 }], [200, { ticket: "t".repeat(25) }], [200, { ticket: "t t".repeat(8) }], [200, {}]];
    for (const [status, body] of odd) expect(await create(await newAccount(), { env: { ARENA_ROOMS: answering(status, body) } }), JSON.stringify(body)).toMatchObject({ status: 500, data: { error: "internal" } });
  });
});

describe("the lobby's cap holds a seat from the admit, before any socket or report", () => {
  const statuses = (answers: { status: number }[]) => answers.map((a) => a.status).sort();

  it("holds it past a ticket's life and the room's two calls to the platform, and an admit counts 8 before any object", () => {
    expect([SEAT_PROMISE_MS >= TICKET_MS + 20_000, COST]).toEqual([true, 8]);
  });

  it("two rooms made refuse the third, one after another and all at once; so do two rooms joined", async () => {
    const [maker, racer, joiner, sprinter, hostA, hostB] = [await newAccount(), await newAccount(), await newAccount(), await newAccount(), await newAccount(), await newAccount()];
    expect([(await create(maker)).status, (await create(maker)).status]).toEqual([200, 200]);
    expect(await create(maker)).toMatchObject({ status: 409, data: { error: "too_many_rooms" } });
    expect(statuses(await Promise.all([create(racer), create(racer), create(racer)]))).toEqual([200, 200, 409]);
    const rooms = [(await create(hostA)).data.room, (await create(hostA)).data.room, (await create(hostB)).data.room] as string[];
    expect([(await join(joiner, rooms[0])).status, (await join(joiner, rooms[1])).status]).toEqual([200, 200]);
    expect(await join(joiner, rooms[2])).toMatchObject({ status: 409, data: { error: "too_many_tables" } });
    expect(statuses(await Promise.all(rooms.map((code) => join(sprinter, code))))).toEqual([200, 200, 409]);
  });

  it("lets the seat go when its time is past with no socket", async () => {
    const who = await newAccount();
    expect([(await create(who)).status, (await create(who)).status, (await create(who)).status]).toEqual([200, 200, 409]);
    await inLobby((l) => void (l.clockSkew += SEAT_PROMISE_MS + 1));
    try {
      expect((await create(who)).status).toBe(200);
    } finally {
      await inLobby((l) => void (l.clockSkew -= SEAT_PROMISE_MS + 1));
    }
  });

  it("no seat report ends a promise, whether it lists the account, lists nobody or closes the table; a code no room has gives one back", async () => {
    const [who, other, guesser] = [await newAccount(), await newAccount(), await newAccount()];
    const mine = [(await create(who)).data.room, (await create(who)).data.room] as string[];
    await seats(env, GAME, { room: mine[0], accounts: [who.id], host: who.id });
    await seats(env, GAME, { room: mine[0], accounts: [], host: null });
    await seats(env, GAME, { room: mine[1], accounts: [], host: null, closed: true });
    expect(await create(who)).toMatchObject({ status: 409, data: { error: "too_many_rooms" } });
    const theirs = (await create(other)).data.room as string;
    expect(await join(who, theirs)).toMatchObject({ status: 409, data: { error: "too_many_tables" } });
    expect([(await join(guesser, "ZZZZZZZY")).status, (await join(guesser, "ZZZZZZZX")).status, (await join(guesser, theirs)).status, (await create(guesser)).status]).toEqual([404, 404, 200, 200]);
    expect(await join(guesser, "ZZZZZZZW")).toMatchObject({ status: 409, data: { error: "too_many_tables" } });
  });

  it("a new room's page of an old wire gives its seat back, as a code no room has does: three refused creates leave room for two rooms", async () => {
    const who = await newAccount();
    for (let i = 0; i < 3; i++) expect((await create(who, { v: ARENA_WIRE_VERSION - 1 })).data.error).toBe("old_page");
    expect([(await create(who)).status, (await create(who)).status]).toEqual([200, 200]);
  });

  it("a join of an old wire keeps its seat: a ticket an earlier join of that room holds still counts, so two tables stay the most", async () => {
    const [who, a, b, c] = [await newAccount(), await newAccount(), await newAccount(), await newAccount()];
    const [x, y, z] = [(await create(a)).data.room, (await create(b)).data.room, (await create(c)).data.room] as string[];
    expect((await join(who, x)).status).toBe(200);
    expect((await call("POST", ARENA_JOIN_PATH, { key: who.key, body: { code: x } })).data.error).toBe("old_page");
    expect((await join(who, y)).status).toBe(200);
    expect(await join(who, z)).toMatchObject({ status: 409, data: { error: "too_many_tables" } });
  });

  it("a seated account admitted again, then reported, then gone, cannot take two more tables while its second ticket lives", async () => {
    const [who, hostA, hostB] = [await newAccount(), await newAccount(), await newAccount()];
    const [a, b, c] = [(await create(hostA)).data.room, (await create(hostB)).data.room, (await create(hostB)).data.room] as string[];
    expect((await join(who, a)).status).toBe(200);
    await seats(env, GAME, { room: a, accounts: [hostA.id, who.id], host: hostA.id });
    expect((await join(who, a)).status).toBe(200);
    await seats(env, GAME, { room: a, accounts: [hostA.id, who.id], host: hostA.id });
    await seats(env, GAME, { room: a, accounts: [hostA.id], host: hostA.id });
    expect([(await join(who, b)).status, (await join(who, c)).status]).toEqual([200, 409]);
  });

  it("counts for every game: an account with two promised arena rooms is refused a card room", async () => {
    const who = await newAccount();
    expect([(await create(who)).status, (await create(who)).status]).toEqual([200, 200]);
    expect(await call("POST", "/v1/tables/rooms", { key: who.key, body: { room: "beginner" } })).toMatchObject({ status: 409, data: { error: "too_many_rooms" } });
  });
});

describe("the socket's route: an upgrade passed on to the room, and nothing else", () => {

  it("asks the room for /socket with the ticket alone, in a URL of its own, and with the upgrade header alone whatever the client sent; gives the room's answer back as it is; a ticket from another address is taken", async () => {
    const [host, ip] = [await newAccount(), freshIp()];
    const opened = await create(host, { ip });
    const code = opened.data.room as string;
    const spy = spied();
    const sent = { cookie: "a=b", "sec-websocket-extensions": "permessage-deflate", "sec-websocket-protocol": "arcade", "sec-websocket-key": btoa("the sample nonce"), "x-forwarded-for": "203.0.113.9", "x-anything": "1" };
    const res = await upgrade(code, `${opened.data.ticket}&ip=${"0".repeat(32)}&x=1`, { env: spy.env, headers: sent });
    expect([res.status, spy.seen, spy.asked, spy.heads]).toEqual([101, ["limit", "salt", "salt", "count", "count", "room /socket"], [`?ticket=${opened.data.ticket}`], [["upgrade"]]]);
    res.webSocket!.accept();
    res.webSocket!.close();
    expect(await refusal(await upgrade(code, opened.data.ticket))).toEqual([403, "bad_ticket"]);
  });

  it("refuses in order before any room is touched, and writes nothing: an upgrade and the code's shape, the ticket's shape, then no arena; and passes on no other path", async () => {
    const who = await newAccount();
    const tried = async (vars: Partial<Env>, act: (e: Partial<Env>) => Promise<Response>) => {
      const spy = spied(vars);
      return [...(await refusal(await act(spy.env))), spy.seen];
    };
    const off = { ARENA_ROOMS: undefined };
    expect(await tried(off, (e) => upgrade("ABCDEFGH", TICKET, { env: e }))).toEqual([503, "arena_off", []]);
    expect(await tried(off, (e) => upgrade("ABCDEFGH", "t", { env: e }))).toEqual([403, "bad_ticket", []]);
    expect(await tried(off, (e) => upgrade("ABC", "t", { env: e }))).toEqual([400, "bad_request", []]);
    expect(await tried({}, (e) => upgrade("ABCDEFGH", TICKET, { env: e, headers: { upgrade: "h2c" } }))).toEqual([400, "bad_request", []]);
    for (const code of ["ABC", "abcdefgh", "ABCDEFGHJ", "ABCDEFG0", "ABCD%2FGH", "A/B"]) expect(await tried({}, (e) => upgrade(code, TICKET, { env: e })), code).toEqual([400, "bad_request", []]);
    for (const ticket of ["t".repeat(23), "t".repeat(25), `${"t".repeat(23)}+`, ""]) expect(await tried({}, (e) => upgrade("ABCDEFGH", ticket, { env: e })), ticket).toEqual([403, "bad_ticket", []]);
    for (const path of ["/admit", "/test", "/socket/x", "/socket/", "/socket%2Fadmit", "/../admit"]) {
      const spy = spied();
      const res = await call("GET", `${ARENA_ROOMS_PATH}/ABCDEFGH${path}?ticket=${TICKET}`, { env: spy.env });
      expect([res.status, spy.seen.filter((x) => /room|lobby/.test(x))], path).toEqual([404, []]);
    }
    for (const path of [`${ARENA_ROOMS_PATH}/ABCDEFGH/admit`, `${ARENA_ROOMS_PATH}/ABCDEFGH${ARENA_SOCKET_END}`, `${ARENA_ROOMS_PATH}/ABCDEFGH/test`, "/v1/arena/"]) {
      const spy = spied();
      expect([(await call("POST", path, { key: who.key, env: spy.env })).status, spy.seen.filter((x) => /room|lobby/.test(x))], path).toEqual([404, []]);
    }
    expect(await outside()).toBe(null);
  });

  it("holds an address to 300 upgrades an hour; each one passed on counts 1 on the day's row and on its address's part", async () => {
    expect(LIMITS.arenaSocketsPerIpHour).toBe(300);
    const [host, ip] = [await newAccount(), freshIp()];
    const code = (await create(host, { ip })).data.room as string;
    await limited("arena-socket", ip, 298);
    for (let i = 1; i <= 2; i++) {
      expect(await refusal(await upgrade(code, TICKET, { ip }))).toEqual([403, "bad_ticket"]);
      expect([(await outside())!.count, await part(ip), await counted("arena-socket", ip)]).toEqual([COST + i, COST + i, 298 + i]);
    }
    const over = spied();
    expect([...(await refusal(await upgrade(code, TICKET, { ip, env: over.env }))), over.seen]).toEqual([429, "rate_limited", ["limit"]]);
  });
});

describe("one address key's part of the day's count", () => {
  it("is a fifth of the line: past it an address's admits and sockets are refused before any object, and nothing is counted, while another address still has room", async () => {
    const [a, b, ip, other] = [await newAccount(), await newAccount(), freshIp(), freshIp()];
    const vars = { ARENA_OUTSIDE_DAY: String(5 * (2 * COST + 1)) };
    expect([(await create(a, { ip, env: vars })).status, (await create(a, { ip, env: vars })).status, await part(ip)]).toEqual([200, 200, 2 * COST]);
    const code = (await create(b, { ip: other, env: vars })).data.room as string;
    const spy = spied(vars);
    expect([(await create(b, { ip, env: spy.env })).status, spy.seen.filter((x) => /room|lobby/.test(x))]).toEqual([503, []]);
    const socket = spied(vars);
    expect([...(await refusal(await upgrade(code, TICKET, { ip, env: socket.env }))), socket.seen.filter((x) => /room|lobby/.test(x))]).toEqual([503, "daily_limit", []]);
    expect([(await outside())!.count, await part(ip), await part(other)]).toEqual([3 * COST, 2 * COST, COST]);
    expect((await join(await newAccount(), code, { ip: freshIp(), env: vars })).status).toBe(200);
  });

  it("starts again with the UTC day, and a line below five admits admits nobody", async () => {
    const [who, ip] = [await newAccount(), freshIp()];
    expect([(await create(who, { ip, env: { ARENA_OUTSIDE_DAY: String(5 * COST - 1) } })).status, await part(ip)]).toEqual([503, 0]);
    const vars = { ARENA_OUTSIDE_DAY: String(5 * COST) };
    expect([(await create(who, { ip, env: vars })).status, (await create(who, { ip, env: vars })).status]).toEqual([200, 503]);
    const tomorrow = (TODAY + 1) * DAY + HOUR;
    expect([(await create(who, { ip, env: vars, now: tomorrow })).status, await part(ip, tomorrow)]).toEqual([200, COST]);
  });
});

describe("the day's count of the arena's requests outside a round", () => {
  it("is 8,000 in production's numbers, lowered by a deployment's variable and never raised; an admit counts 8 and its socket 18, a sitting's 26, within the 10,000 the arena's share holds above its rounds' line, and the storage writes it allows stay at 5 for each 9 units", () => {
    expect([TABLE_LIMITS.arenaOutsideDay, COST, SOCKET]).toEqual([8_000, 8, 18]);
    expect(COST + SOCKET).toBe(1 + 1 + 1 + 1 + (WAITING_MESSAGES + 1) + AFTER_CLOSE_MOST + 1 + 1 + 1);
    const perUnit = Math.max(4 / COST, (4 + 1) / (COST + 1), 12 / (COST + SOCKET));
    expect([COST >= 1 + 1 + 1, perUnit, Math.floor(TABLE_LIMITS.arenaOutsideDay * perUnit) + 4 * TABLE_LIMITS.arenaOpensDay]).toEqual([true, 5 / 9, 5_404]);
    expect(["1000", "30000", "0", "1e3", "-5", ""].map((v) => tableBudgets({ ARENA_OUTSIDE_DAY: v }).arenaOutside)).toEqual([1_000, 8_000, 0, 0, 0, 0]);
    expect(tableBudgets({}).arenaOutside).toBe(8_000);
    expect(TABLE_LIMITS.arenaOutsideDay).toBeLessThanOrEqual(REQUEST_SPLIT.arenaRequests / 0.8 - REQUEST_SPLIT.arenaRequests);
    expect([Math.floor(TABLE_LIMITS.arenaOutsideDay / (COST + SOCKET)), Math.floor(TABLE_LIMITS.arenaOutsideDay / 5 / (COST + SOCKET))]).toEqual([307, 61]);
  });

  it("each admit takes 8 while the day has room; past the line the routes refuse before any object, and write nothing but the address's hourly count", async () => {
    const [host, c] = [await newAccount(), await newAccount()];
    const vars = { ARENA_OUTSIDE_DAY: String(5 * COST) };
    const code = (await create(host, { env: vars })).data.room as string;
    expect(await outside()).toEqual({ count: COST, window_start: TODAY * 24 });
    const joined = [host.id];
    for (let i = 0; i < 4; i++) {
      const who = await newAccount();
      expect((await join(who, code, { env: vars })).status).toBe(200);
      joined.push(who.id);
    }
    expect(await outside()).toEqual({ count: 5 * COST, window_start: TODAY * 24 });

    const [spy, ip] = [spied(vars), freshIp()];
    const refused = await join(c, code, { env: spy.env, ip });
    expect(refused).toMatchObject({ status: 503, data: { error: "daily_limit", resetsAt: (TODAY + 1) * DAY } });
    expect(spy.seen.filter((s) => /lobby|room/.test(s))).toEqual([]);
    expect([await outside(), (await records()).map((r) => r.account_id).sort(), await counted("arena-admit", ip)]).toEqual([{ count: 5 * COST, window_start: TODAY * 24 }, joined.sort(), 1]);

    expect((await join(c, code, { env: vars, now: (TODAY + 1) * DAY })).status).toBe(200);
    expect(await outside()).toEqual({ count: COST, window_start: (TODAY + 1) * 24 });
    expect(await join(c, code, { env: vars, now: NOW })).toMatchObject({ status: 503, data: { error: "daily_limit" } });
    expect(await outside()).toEqual({ count: COST, window_start: (TODAY + 1) * 24 });
  });

  it("a socket the room takes counts 18 on the day's row and its address's part, one it refuses 1, and a socket with no room for its 18 never reaches the room", async () => {
    const [host, ip] = [await newAccount(), freshIp()];
    const made = await create(host, { ip });
    const seated = await sit(made.data.room, made.data.ticket, ip);
    expect([(await outside())!.count, await part(ip)]).toEqual([COST + SOCKET, COST + SOCKET]);
    expect(await refusal(await upgrade(made.data.room, TICKET, { ip }))).toEqual([403, "bad_ticket"]);
    expect([(await outside())!.count, await part(ip)]).toEqual([COST + SOCKET + 1, COST + SOCKET + 1]);
    const tight = spied({ ARENA_OUTSIDE_DAY: String(5 * (COST + SOCKET + 1 + SOCKET) - 1) });
    expect([...(await refusal(await upgrade(made.data.room, TICKET, { ip, env: tight.env }))), tight.seen.filter((x) => /room|lobby/.test(x))]).toEqual([503, "daily_limit", []]);
    expect((await outside())!.count).toBe(COST + SOCKET + 1);
    seated.ws.close();
  });

  it("a give-back that fails leaves the room's refusal as it was, and the socket's count stays taken", async () => {
    const [host, ip] = [await newAccount(), freshIp()];
    const made = await create(host, { ip });
    const failing = new Proxy(env.DB, {
      get(target, key) {
        const value = Reflect.get(target, key);
        if (key === "prepare") return (q: string) => (q.includes("MAX(0, count - ?)") ? { bind: () => ({ run: () => Promise.reject(new Error("D1 down")) }) } : target.prepare(q));
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    expect(await refusal(await upgrade(made.data.room, TICKET, { ip, env: { DB: failing } }))).toEqual([403, "bad_ticket"]);
    expect([(await outside())!.count, await part(ip)]).toEqual([COST + SOCKET, COST + SOCKET]);
  });

  it("a line that is 0, a typo or below five admits (an address may take a fifth) admits nobody and writes no count and no record", async () => {
    const who = await newAccount();
    for (const line of ["0", "many", String(5 * COST - 1)]) {
      expect(await create(who, { env: { ARENA_OUTSIDE_DAY: line } })).toMatchObject({ status: 503, data: { error: "daily_limit" } });
      expect([await outside(), await records()]).toEqual([null, []]);
    }
    expect((await create(who, { env: { ARENA_OUTSIDE_DAY: String(5 * COST) } })).status).toBe(200);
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
    const spy = spied();
    expect((await join(member, code, { ip: second, env: spy.env })).status).toBe(200);
    expect([spy.bodies.map((b) => b.ipKey), spy.seen.includes("record")]).toEqual([[null], false]);
    expect(await records()).toEqual([{ account_id: guest.id, day: TODAY, address: await arenaAddressKey(env, from(second), NOW) }]);
    expect((await outside())!.count).toBe(3 * COST);
  });

  it("a guest's record moves only with an admit the room took: a code no room has, a full room or a spent day leaves it where it was", async () => {
    const [guest, host, first, second] = [await newAccount(), await newAccount(), freshIp(), freshIp()];
    const home = freshIp();
    const crowded = await create(host, { ip: home });
    const sat = [await sit(crowded.data.room, crowded.data.ticket, home)];
    for (let i = 0; i < 3; i++) {
      const p = await newAccount();
      sat.push(await sit(crowded.data.room, (await join(p, crowded.data.room, { ip: home })).data.ticket, home));
    }
    const code = (await create(guest, { ip: first })).data.room as string;
    const kept = [{ account_id: guest.id, day: TODAY, address: await arenaAddressKey(env, from(first), NOW) }];
    expect((await join(guest, "ZZZZZZZZ", { ip: second })).status).toBe(404);
    expect((await join(guest, crowded.data.room, { ip: second })).status).toBe(409);
    expect((await join(guest, code, { ip: second, env: { ARENA_OUTSIDE_DAY: "0" } })).status).toBe(503);
    const mine = async () => (await records()).filter((r) => r.account_id === guest.id);
    expect(await mine()).toEqual(kept);
    expect((await join(guest, code, { ip: second })).status).toBe(200);
    expect((await mine())[0].address).toBe(await arenaAddressKey(env, from(second), NOW));
    for (const x of sat) x.ws.close();
  });

  it("guests closed by the first open after 00:00 UTC can be admitted again by the room's code for 60 s; after that the room is gone", async () => {
    const [host, guest, ip] = [await newAccount(), await newAccount(), freshIp()];
    const night = (TODAY + 1) * DAY - 10 * MINUTE;
    const opened = await create(host, { ip, now: night });
    const code = opened.data.room as string;
    const a = await sit(code, opened.data.ticket, ip);
    const b = await sit(code, (await join(guest, code, { ip, now: night })).data.ticket, ip);
    await until(() => a.inbox.some((m) => m.t === "room" && m.seats?.length === 2), "both seated");
    const morning = (TODAY + 1) * DAY + MINUTE;
    const answer = await open(env, GAME, { room: code, round: roundKey(), seats: [await seatOf(host), await seatOf(guest)] }, morning);
    expect(answer).toEqual({ answer: "revoked", seats: [host.id, guest.id] });
    await control("/program", { call: "open", scope: code, answers: [answer] });
    a.ws.send(JSON.stringify({ t: "start", bots: 0 }));
    await until(() => a.closed !== null && b.closed !== null, "both closed");
    expect([a.closed, b.closed]).toEqual([4003, 4003]);
    expect(await join(host, code, { ip, now: morning + MINUTE })).toMatchObject({ status: 200, data: { room: code } });
    expect((await records()).find((r) => r.account_id === host.id)?.day).toBe(TODAY + 1);
    expect((await hook(code, `add=${2 * MINUTE}&alarm`)).room).toBe(null);
    expect(await join(guest, code, { ip, now: morning + 2 * MINUTE })).toMatchObject({ status: 404, data: { error: "unknown_room" } });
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
    expect(await open(env, GAME, body([{ ...(await seatOf(member)), address: null }, await seatOf(today)]), NOW)).toEqual({ answer: "ok" });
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
