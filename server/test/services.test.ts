import { env as production } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { cleanUp } from "../src/index";
import { openRows, roundHold } from "../src/limits/arena";
import { REQUEST_SPLITS, TABLE_LIMITS, tableBudgets } from "../src/limits/budgets";
import { open, revoked, ROUND_KEPT_MS, seats } from "../src/services/calls";
import { sha256 } from "../src/shared/crypto";
import { utcDayOf } from "../src/shared/time";
import { DAY, newAccount, NOW } from "./helpers";

const env = { ...production, REQUEST_SPLIT: "at-switch-on" };
const switchedOn = tableBudgets(env);
const GAME = "bomb_factory";
const DAY_OF = utcDayOf(NOW);
const WINDOW = DAY_OF * 24;
const MONEY = /accounts|coin_|hand_points|weekly|tickets|bests/;

type Seat = { account: string; key: string; address: string };

let made = 0;
const roundKey = () => `round-${String(++made).padStart(6, "0")}-key`;

async function people(n: number): Promise<Seat[]> {
  const all: Seat[] = [];
  for (let i = 0; i < n; i++) {
    const a = await newAccount();
    all.push({ account: a.id, key: await sha256(a.key), address: "ab".repeat(16) });
  }
  return all;
}

const body = (who: Seat[], round = roundKey(), room = "room-1") => ({ room, round, seats: who });

async function meter(): Promise<{ arena_requests: number; arena_ms: number; d1_rows: number } | null> {
  return env.DB.prepare("SELECT arena_requests, arena_ms, d1_rows FROM table_writes WHERE day = ?").bind(DAY_OF).first();
}

async function spent(column: "arena_requests" | "arena_ms" | "d1_rows", n: number): Promise<void> {
  await env.DB.prepare(`INSERT INTO table_writes (day, ${column}) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET ${column} = excluded.${column}`).bind(DAY_OF, n).run();
}

async function all<T>(sql: string): Promise<T[]> {
  return (await env.DB.prepare(sql).all<T>()).results;
}

const share = async (account: string) => (await env.DB.prepare("SELECT count FROM rate_limits WHERE key = ? AND window_start = ?").bind(`arena:${account}`, WINDOW).first<{ count: number }>())?.count ?? 0;

async function written(): Promise<unknown> {
  return { meter: await meter(), holds: await all("SELECT * FROM arena_holds ORDER BY ref"), rounds: await all("SELECT * FROM service_rounds ORDER BY round"), shares: await all("SELECT * FROM rate_limits WHERE key LIKE 'arena:%' ORDER BY key") };
}

beforeEach(async () => {
  await env.DB.batch(["DELETE FROM arena_holds", "DELETE FROM service_rounds", "DELETE FROM table_writes", "DELETE FROM rate_limits WHERE key LIKE 'arena:%'"].map((q) => env.DB.prepare(q)));
});

describe("migration 0011 on a database with a day already written", () => {
  it("only adds: the day's row keeps its counts, the arena's start at 0, and the two tables are empty", async () => {
    const migration = env.TEST_MIGRATIONS.find((m) => m.name.startsWith("0011_"))!;
    expect(migration.queries.every((q) => /^\s*(ALTER TABLE table_writes ADD COLUMN arena_\w+ INTEGER NOT NULL DEFAULT 0|CREATE TABLE (arena_holds|service_rounds) \()/.test(q))).toBe(true);
    const undo = ["DROP TABLE arena_holds", "DROP TABLE service_rounds", "ALTER TABLE table_writes DROP COLUMN arena_requests", "ALTER TABLE table_writes DROP COLUMN arena_ms"];
    await env.DB.batch(undo.map((q) => env.DB.prepare(q)));
    await env.DB.prepare("INSERT INTO table_writes (day, writes, hands, d1_rows, requests, quays_ms) VALUES (?, 4321, 12, 99, 1876, 7000)").bind(DAY_OF).run();
    await env.DB.batch(migration.queries.map((q) => env.DB.prepare(q)));
    expect(await env.DB.prepare("SELECT * FROM table_writes WHERE day = ?").bind(DAY_OF).first()).toMatchObject({ day: DAY_OF, writes: 4321, hands: 12, d1_rows: 99, requests: 1876, quays_ms: 7000, arena_requests: 0, arena_ms: 0 });
    expect([await all("SELECT * FROM arena_holds"), await all("SELECT * FROM service_rounds")]).toEqual([[], []]);
    expect((await open(env, GAME, body(await people(2)), NOW)).answer).toBe("ok");
  });
});

describe("open: a game service opens a round (contract v2's meter)", () => {
  it("holds the round's most by its seats, stores the round and takes each person's share", async () => {
    expect([2, 3, 4].map((n) => roundHold(n))).toEqual([1230, 1830, 2430].map((requests) => ({ requests, awakeMs: 130_000 })));
    const who = await people(4);
    const call = body(who);
    expect(await open(env, GAME, call, NOW, () => "hold-a")).toEqual({ answer: "ok" });
    expect(await meter()).toEqual({ arena_requests: 2430, arena_ms: 130_000, d1_rows: 1 + openRows(4) });
    expect(await all("SELECT * FROM arena_holds")).toEqual([{ ref: "hold-a", day: DAY_OF, requests: 2430, awake_ms: 130_000, seats: 4 }]);
    expect(await all("SELECT * FROM service_rounds")).toEqual([{ game: GAME, round: call.round, room: "room-1", seats: JSON.stringify(who.map((s) => s.account)), opened_at: NOW, hold: "hold-a" }]);
    expect(await Promise.all(who.map((s) => share(s.account)))).toEqual([2430, 2430, 2430, 2430]);
    expect(await open(env, GAME, body(who.slice(0, 2)), NOW)).toEqual({ answer: "ok" });
    expect(await meter()).toEqual({ arena_requests: 2430 + 1230, arena_ms: 260_000, d1_rows: 1 + openRows(4) + openRows(2) });
    expect(await Promise.all(who.map((s) => share(s.account)))).toEqual([3660, 3660, 2430, 2430]);
  });

  it("lays the round out as sent: bots are null seats, held for nobody, and the same key with its bots moved is refused", async () => {
    const who = await people(2);
    const call = { room: "room-1", round: roundKey(), seats: [who[0], null, who[1], null] };
    expect(await open(env, GAME, call, NOW)).toEqual({ answer: "ok" });
    expect(await all("SELECT seats FROM service_rounds")).toEqual([{ seats: JSON.stringify([who[0].account, null, who[1].account, null]) }]);
    expect((await meter())!.arena_requests).toBe(1230);
    expect(await open(env, GAME, { ...call, seats: [who[0], who[1], null, null] }, NOW)).toEqual({ answer: "bad_request" });
    expect(await open(env, GAME, call, NOW)).toEqual({ answer: "ok" });
    for (const seats of [[who[0], null, null, null, null], [null, null], [null]]) expect(await open(env, GAME, { room: "room-1", round: roundKey(), seats }, NOW)).toEqual({ answer: "bad_request" });
  });

  it("a second open for the same round is answered as open and holds nothing more; the same key with another room or other seats is refused", async () => {
    const who = await people(3);
    const call = body(who);
    expect(await open(env, GAME, call, NOW)).toEqual({ answer: "ok" });
    const once = await written();
    expect(await open(env, GAME, call, NOW + 5_000)).toEqual({ answer: "ok" });
    expect(await open(env, GAME, { ...call, room: "room-2" }, NOW)).toEqual({ answer: "bad_request" });
    expect(await open(env, GAME, { ...call, seats: who.slice(0, 2) }, NOW)).toEqual({ answer: "bad_request" });
    expect(await open(env, GAME, { ...call, seats: [who[1], who[0], who[2]] }, NOW)).toEqual({ answer: "bad_request" });
    expect(await written()).toEqual(once);
  });

  it("is one batch: a failure at its last write leaves no hold, no round, no share and no count", async () => {
    await env.DB.prepare("INSERT INTO service_rounds (game, round, room, seats, opened_at, hold) VALUES (?, 'another-round-key', 'room-0', '[]', ?, 'taken')").bind(GAME, NOW).run();
    await spent("arena_requests", 0);
    const before = await written();
    await expect(open(env, GAME, body(await people(4)), NOW, () => "taken")).rejects.toThrow(/UNIQUE/);
    expect(await written()).toEqual(before);
  });

  it("answers revoked before daily_hands, and daily_hands before daily_limit", async () => {
    const who = await people(3);
    const fill = (account: string) => env.DB.prepare("INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, ?)").bind(`arena:${account}`, WINDOW, 12_000).run();
    await fill(who[1].account);
    await env.DB.prepare("DELETE FROM device_keys WHERE hash = ?").bind(who[0].key).run();
    expect(await open(env, GAME, body(who), NOW)).toEqual({ answer: "revoked", seats: [who[0].account] });
    await spent("arena_requests", switchedOn.arenaRequests);
    expect(await open(env, GAME, body(who.slice(1)), NOW)).toEqual({ answer: "daily_hands", seats: [who[1].account] });
    expect(await open(env, GAME, body(who.slice(2)), NOW)).toEqual({ answer: "daily_limit" });
  });

  it("opens no round that could still be running at 00:00 UTC, and still answers a round opened before", async () => {
    const midnight = (DAY_OF + 1) * DAY;
    const call = body(await people(2));
    expect(await open(env, GAME, call, midnight - 130_000 - 1)).toEqual({ answer: "ok" });
    expect(await open(env, GAME, body(await people(2)), midnight - 130_000)).toEqual({ answer: "daily_limit" });
    expect(await open(env, GAME, call, midnight - 1)).toEqual({ answer: "ok" });
    expect((await meter())!.arena_requests).toBe(1230);
  });

  it("the day's lines refuse at the right number, and a refusal writes nothing", async () => {
    const line = switchedOn.arenaRequests;
    expect([line, TABLE_LIMITS.arenaRequestsPerAccountDay, switchedOn.arenaAwakeMs]).toEqual([48_000, 12_000, 21_875_000]);
    await spent("arena_requests", line - 2430 + 1);
    expect(await open(env, GAME, body(await people(4)), NOW)).toEqual({ answer: "daily_limit" });
    await spent("arena_requests", line - 2430);
    expect((await open(env, GAME, body(await people(4)), NOW)).answer).toBe("ok");
    expect((await meter())!.arena_requests).toBe(line);
    const full = await written();
    expect(await open(env, GAME, body(await people(2)), NOW)).toEqual({ answer: "daily_limit" });
    expect(await written()).toEqual(full);

    await spent("arena_requests", 0);
    await spent("arena_ms", switchedOn.arenaAwakeMs - 130_000 + 1);
    expect(await open(env, GAME, body(await people(2)), NOW)).toEqual({ answer: "daily_limit" });
    await spent("arena_ms", switchedOn.arenaAwakeMs - 130_000);
    expect((await open(env, GAME, body(await people(2)), NOW)).answer).toBe("ok");

    expect((await meter())!.arena_ms).toBe(switchedOn.arenaAwakeMs);

    await spent("arena_ms", 0);
    await spent("d1_rows", TABLE_LIMITS.d1RowsAllTablesDay - openRows(2) + 1);
    expect(await open(env, GAME, body(await people(2)), NOW)).toEqual({ answer: "daily_limit" });
    await spent("d1_rows", TABLE_LIMITS.d1RowsAllTablesDay - openRows(2));
    expect(await open(env, GAME, body(await people(2)), NOW)).toEqual({ answer: "ok" });
    expect(await meter()).toEqual({ arena_requests: 2 * 1230, arena_ms: 130_000, d1_rows: TABLE_LIMITS.d1RowsAllTablesDay });
    expect(await open(env, GAME, body(await people(2)), NOW + DAY)).toEqual({ answer: "ok" });
  });

  it("a deployment's own line (the PoC's ARENA_REQUESTS_DAY) is read, and one that is no number stops every round", async () => {
    const poc = { ...env, ARENA_REQUESTS_DAY: "2430" };
    expect((await open(poc, GAME, body(await people(4)), NOW)).answer).toBe("ok");
    expect(await open(poc, GAME, body(await people(2)), NOW)).toEqual({ answer: "daily_limit" });
    expect(await open({ ...env, ARENA_REQUESTS_DAY: "0" }, GAME, body(await people(2)), NOW + DAY)).toEqual({ answer: "daily_limit" });
    expect(tableBudgets({ ARENA_REQUESTS_DAY: "999999", REQUEST_SPLIT: "at-switch-on" }).arenaRequests).toBe(48_000);
    expect([switchedOn.arenaAwakeMs, REQUEST_SPLITS.beforeSwitchOn.arenaRequests]).toEqual([21_875_000, 0]);
    expect(await open(production, GAME, body(await people(2)), NOW + 2 * DAY)).toEqual({ answer: "daily_limit" });
  });

  it("each account has a quarter of the line a UTC day: past it its seat is named and nothing is held", async () => {
    const who = await people(3);
    const setShare = (count: number, window = WINDOW) => env.DB.prepare("INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET count = excluded.count, window_start = excluded.window_start").bind(`arena:${who[1].account}`, window, count).run();
    await setShare(12_000 - 1830 + 1);
    await spent("arena_requests", 0);
    const before = await written();
    expect(await open(env, GAME, body(who), NOW)).toEqual({ answer: "daily_hands", seats: [who[1].account] });
    expect(await written()).toEqual(before);
    await setShare(12_000 - 1830);
    expect((await open(env, GAME, body(who), NOW)).answer).toBe("ok");
    expect(await share(who[1].account)).toBe(12_000);
    await setShare(12_000, WINDOW - 24);
    expect((await open(env, GAME, body(who), NOW)).answer).toBe("ok");
    expect(await share(who[1].account)).toBe(1830);
    await setShare(5_000, WINDOW + 24);
    expect((await open(env, GAME, body(who), NOW)).answer).toBe("ok");
    expect(await env.DB.prepare("SELECT window_start, count FROM rate_limits WHERE key = ?").bind(`arena:${who[1].account}`).first()).toEqual({ window_start: WINDOW + 24, count: 5_000 });
  });

  it("a seat whose key is revoked, or is another account's, is named and nothing is held", async () => {
    const who = await people(3);
    await env.DB.prepare("DELETE FROM device_keys WHERE hash = ?").bind(who[2].key).run();
    expect(await open(env, GAME, body(who), NOW)).toEqual({ answer: "revoked", seats: [who[2].account] });
    expect(await open(env, GAME, body([who[0], { ...who[1], key: who[0].key }]), NOW)).toEqual({ answer: "revoked", seats: [who[1].account] });
    expect(await written()).toEqual({ meter: { arena_requests: 0, arena_ms: 0, d1_rows: 1 }, holds: [], rounds: [], shares: [] });
    expect((await open(env, GAME, body(who.slice(0, 2)), NOW)).answer).toBe("ok");
  });

  it("refuses at the door, writing nothing, what the contract names", async () => {
    const who = await people(5);
    const four = who.slice(0, 4);
    const refused: [string, Record<string, unknown>][] = [
      ["tien_len", body(four)],
      ["hook_miner", body(four)],
      ["toString", body(four)],
      [GAME, body(four, "short-key-15ch.")],
      [GAME, body(four, "x".repeat(33))],
      [GAME, body(four, "has a space in it 1234")],
      [GAME, body(who)],
      [GAME, body([])],
      [GAME, body([who[0], who[0]])],
      [GAME, body(four, roundKey(), "")],
      [GAME, body(four, roundKey(), "r".repeat(41))],
      [GAME, body([{ ...who[0], address: "a".repeat(31) }])],
      [GAME, body([{ ...who[0], key: "nak_raw_key" }])],
      [GAME, body([{ ...who[0], address: "1.2.3.4" }])],
      [GAME, body([{ ...who[0], account: "x" }])],
      [GAME, { room: "room-1", round: roundKey(), seats: [null] }],
      [GAME, { room: "room-1", round: roundKey() }],
    ];
    for (const [game, call] of refused) expect(await open(env, game, call, NOW), `${game} ${JSON.stringify(call).slice(0, 80)}`).toEqual({ answer: "bad_request" });
    expect(await written()).toEqual({ meter: null, holds: [], rounds: [], shares: [] });
  });

  it("touches no money: its statements name no account, coin, point or ticket table; and it counts the rows D1 says the batch wrote", async () => {
    const sql: string[] = [];
    let rows = 0;
    const db = new Proxy(env.DB, {
      get(target, key) {
        const value = Reflect.get(target, key);
        if (key === "prepare") return (q: string) => (sql.push(q), target.prepare(q));
        if (key === "batch") {
          return async (statements: D1PreparedStatement[]) => {
            const results = await target.batch(statements);
            rows += results.reduce((n, r) => n + r.meta.rows_written, 0);
            return results;
          };
        }
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    expect((await open({ ...env, DB: db }, GAME, body(await people(4)), NOW)).answer).toBe("ok");
    expect([rows, (await meter())!.d1_rows, [2, 3, 4].map(openRows)]).toEqual([9, 9, [6, 7, 8]]);
    expect(sql.length).toBe(11);
    expect(sql.filter((q) => MONEY.test(q))).toEqual([]);
  });

  it("the daily clean-up drops a round after 8 days and a hold once its day's row is gone", async () => {
    await open(env, GAME, body(await people(2)), NOW);
    const clean = (at: number) => cleanUp(env, at);
    await clean(NOW + DAY);
    expect([(await all("SELECT ref FROM arena_holds")).length, (await all("SELECT round FROM service_rounds")).length]).toEqual([1, 1]);
    await clean(NOW + 2 * DAY);
    expect([(await all("SELECT ref FROM arena_holds")).length, (await all("SELECT round FROM service_rounds")).length]).toEqual([0, 1]);
    await clean(NOW + ROUND_KEPT_MS);
    expect((await all("SELECT round FROM service_rounds")).length).toBe(1);
    await clean(NOW + ROUND_KEPT_MS + 1);
    expect((await all("SELECT round FROM service_rounds")).length).toBe(0);
  });
});

describe("revoked and seats", () => {
  it("revoked says whether a key's hash is still a device key, and writes nothing", async () => {
    const [a] = await people(1);
    expect(await revoked(env, GAME, { key: a.key })).toEqual({ answer: "ok", revoked: false });
    await env.DB.prepare("DELETE FROM device_keys WHERE hash = ?").bind(a.key).run();
    expect(await revoked(env, GAME, { key: a.key })).toEqual({ answer: "ok", revoked: true });
    expect(await revoked(env, GAME, { key: "f".repeat(64) })).toEqual({ answer: "ok", revoked: true });
    for (const [game, call] of [[GAME, { key: "nak_raw" }], [GAME, {}], ["poker", { key: a.key }]] as const) expect(await revoked(env, game, call)).toEqual({ answer: "bad_request" });
    expect(await written()).toEqual({ meter: null, holds: [], rounds: [], shares: [] });
  });

  it("seats tells the one lobby, so an account's two tables and two hosted rooms are counted for every game", async () => {
    const [a, b] = (await people(2)).map((s) => s.account);
    const check = async (account: string, creating = false) => (await (await env.LOBBY.get(env.LOBBY.idFromName("lobby")).fetch("https://lobby/check", { method: "POST", body: JSON.stringify({ account, table: "r-OTHER", creating }) })).json()) as { ok: boolean; error?: string };
    expect(await seats(env, GAME, { room: "arena-1", accounts: [a, b], host: a })).toEqual({ answer: "ok" });
    expect([await check(a), await check(a, true)]).toEqual([{ ok: true }, { ok: true }]);
    expect(await seats(env, GAME, { room: "arena-2", accounts: [a], host: a })).toEqual({ answer: "ok" });
    expect([await check(a), await check(a, true), await check(b)]).toEqual([{ ok: false, error: "too_many_tables" }, { ok: false, error: "too_many_rooms" }, { ok: true }]);
    expect(await seats(env, GAME, { room: "arena-2", accounts: [], host: null, closed: true })).toEqual({ answer: "ok" });
    expect(await check(a)).toEqual({ ok: true });
    expect(await seats(env, GAME, { room: "arena-1", accounts: [], closed: true })).toEqual({ answer: "ok" });
    const five = (await people(5)).map((s) => s.account);
    for (const call of [{ room: "arena-1", accounts: five }, { room: "arena-1", accounts: [a, a] }, { room: "arena-1", accounts: [a], host: b }, { room: "", accounts: [a] }, { room: "arena-1", accounts: [a], closed: "yes" }, { room: "arena-1" }]) {
      expect(await seats(env, GAME, call), JSON.stringify(call).slice(0, 60)).toEqual({ answer: "bad_request" });
    }
    expect(await seats(env, "tien_len", { room: "arena-1", accounts: [a] })).toEqual({ answer: "bad_request" });
    const failing = { idFromName: () => ({}), get: () => ({ fetch: async () => new Response("busy", { status: 500 }) }) } as unknown as typeof env.LOBBY;
    await expect(seats({ ...env, LOBBY: failing }, GAME, { room: "arena-1", accounts: [a] })).rejects.toThrow(/500/);
  });
});
