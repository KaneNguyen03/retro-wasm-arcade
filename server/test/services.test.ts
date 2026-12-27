import { env as production } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { cleanUp } from "../src/index";
import { ARENA_ROUND_AWAKE_MS, ARENA_ROUND_TICKS, ARENA_TICK_MS } from "../src/gen/proto";
import { openRows, roundHold } from "../src/limits/arena";
import { TABLE_LIMITS, tableBudgets } from "../src/limits/budgets";
import { open as realOpen, result, revoked, ROUND_KEPT_MS, seats } from "../src/services/calls";
import { sha256 } from "../src/shared/crypto";
import { utcDayOf } from "../src/shared/time";
import { admitted, DAY, newAccount, NOW } from "./helpers";

const env = { ...production };
const switchedOn = tableBudgets({});
const GAME = "bomb_factory";
const DAY_OF = utcDayOf(NOW);
const WINDOW = DAY_OF * 24;
const MONEY = /accounts|coin_|hand_points|weekly|tickets|bests/;
const [AB, CD] = ["ab".repeat(16), "cd".repeat(16)];
const AWAKE = TABLE_LIMITS.arenaAwakeMsPerAccountDay;
const [IP_REQUESTS, IP_AWAKE] = [TABLE_LIMITS.arenaRequestsPerAddressDay, TABLE_LIMITS.arenaAwakeMsPerAddressDay];

type Seat = { account: string; key: string; address: string };

const open: typeof realOpen = async (e, game, b, now, mint) => {
  await admitted(b.seats, now);
  return realOpen(e, game, b, now, mint);
};

let made = 0;
const roundKey = () => `round-${String(++made).padStart(6, "0")}-key`;

async function people(n: number, address = AB, linked = false): Promise<Seat[]> {
  const all: Seat[] = [];
  for (let i = 0; i < n; i++) {
    const a = await newAccount();
    if (linked) await env.DB.prepare("UPDATE accounts SET google_sub = ? WHERE id = ?").bind(`sub-${a.id}`, a.id).run();
    all.push({ account: a.id, key: await sha256(a.key), address });
  }
  return all;
}

const body = (who: Seat[], round = roundKey(), room = "room-1") => ({ room, round, seats: who });

async function meter(): Promise<{ arena_requests: number; arena_ms: number; arena_rows: number } | null> {
  return env.DB.prepare("SELECT arena_requests, arena_ms, arena_rows FROM table_writes WHERE day = ?").bind(DAY_OF).first();
}

async function spent(column: "arena_requests" | "arena_ms" | "arena_opens" | "arena_rows" | "d1_rows", n: number): Promise<void> {
  await env.DB.prepare(`INSERT INTO table_writes (day, ${column}) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET ${column} = excluded.${column}`).bind(DAY_OF, n).run();
}

async function all<T>(sql: string): Promise<T[]> {
  return (await env.DB.prepare(sql).all<T>()).results;
}

const share = async (account: string) => (await env.DB.prepare("SELECT count FROM rate_limits WHERE key = ? AND window_start = ?").bind(`arena:${account}`, WINDOW).first<{ count: number }>())?.count ?? 0;
const counters = (key: string) => env.DB.prepare("SELECT count, awake_ms FROM rate_limits WHERE key = ?").bind(key).first<{ count: number; awake_ms: number }>();
const setCounters = (key: string, count: number, awake: number, window = WINDOW) =>
  env.DB.prepare("INSERT INTO rate_limits (key, window_start, count, awake_ms) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET count = excluded.count, awake_ms = excluded.awake_ms, window_start = excluded.window_start").bind(key, window, count, awake).run();

const dayOpens = async (day = DAY_OF) => (await env.DB.prepare("SELECT arena_opens FROM table_writes WHERE day = ?").bind(day).first<{ arena_opens: number }>())?.arena_opens ?? null;
const opens = async (key: string) => (await env.DB.prepare("SELECT opens FROM rate_limits WHERE key = ?").bind(key).first<{ opens: number }>())?.opens ?? null;
const setOpens = (key: string, n: number, window = WINDOW) =>
  env.DB.prepare("INSERT INTO rate_limits (key, window_start, count, awake_ms, opens) VALUES (?, ?, 0, 0, ?) ON CONFLICT(key) DO UPDATE SET opens = excluded.opens, window_start = excluded.window_start").bind(key, window, n).run();

function tapped(): { db: D1Database; sql: string[]; rows: () => number } {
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
  return { db, sql, rows: () => rows };
}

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
    const later = env.TEST_MIGRATIONS.filter((m) => m.name > "0012").flatMap((m) => m.queries).filter((q) => /arena_holds|service_rounds/.test(q));
    await env.DB.batch(later.map((q) => env.DB.prepare(q)));
    expect((await open(env, GAME, body(await people(2)), NOW)).answer).toBe("ok");
  });
});

describe("migration 0014 on a database with a share and a hold already written", () => {
  it("only adds: an old share and an old hold keep their values, the new counter starts at 0 and the hold's addresses empty, and the old hold gives back to its accounts only", async () => {
    const migration = env.TEST_MIGRATIONS.find((m) => m.name.startsWith("0014_"))!;
    expect(migration.queries.map((q) => q.trim().replace(/;$/, ""))).toEqual(["ALTER TABLE rate_limits ADD COLUMN awake_ms INTEGER NOT NULL DEFAULT 0", "ALTER TABLE arena_holds ADD COLUMN addresses TEXT NOT NULL DEFAULT '[]'"]);
    await env.DB.batch(["ALTER TABLE rate_limits DROP COLUMN awake_ms", "ALTER TABLE arena_holds DROP COLUMN addresses"].map((q) => env.DB.prepare(q)));
    const who = await people(2);
    const round = roundKey();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO table_writes (day, arena_requests, arena_ms) VALUES (?, 1230, 130000)").bind(DAY_OF),
      env.DB.prepare("INSERT INTO arena_holds (ref, day, requests, awake_ms, seats) VALUES ('old-hold', ?, 1230, 130000, 2)").bind(DAY_OF),
      env.DB.prepare("INSERT INTO service_rounds (game, round, room, seats, opened_at, hold) VALUES (?, ?, 'room-1', ?, ?, 'old-hold')").bind(GAME, round, JSON.stringify(who.map((s) => s.account)), NOW),
      ...who.map((s) => env.DB.prepare("INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1230)").bind(`arena:${s.account}`, WINDOW)),
    ]);
    await env.DB.batch(migration.queries.map((q) => env.DB.prepare(q)));
    expect(await all("SELECT * FROM arena_holds")).toEqual([{ ref: "old-hold", day: DAY_OF, requests: 1230, awake_ms: 130_000, seats: 2, addresses: "[]" }]);
    expect(await Promise.all(who.map((s) => counters(`arena:${s.account}`)))).toEqual([{ count: 1230, awake_ms: 0 }, { count: 1230, awake_ms: 0 }]);
    const ranks = who.map((s, i) => ({ account: s.account, place: i + 1, own: true }));
    expect((await result(env, GAME, { room: "room-1", round, ranks, used: { requests: 100 } }, NOW + 7_500)).answer).toBe("ok");
    expect([await meter(), await Promise.all(who.map((s) => counters(`arena:${s.account}`))), await all("SELECT key FROM rate_limits WHERE key LIKE 'arena:ip:%'"), await all("SELECT ref FROM arena_holds")]).toMatchObject([
      { arena_requests: 100, arena_ms: 11_500 },
      [{ count: 100, awake_ms: 0 }, { count: 100, awake_ms: 0 }],
      [],
      [],
    ]);
  });
});

describe("migration 0016 on a database with a day, a share and a round already written", () => {
  it("only adds two counters that start at 0: the old rows keep their values, the statements written before it still run, and the round opened before it gives back as before", async () => {
    const migration = env.TEST_MIGRATIONS.find((m) => m.name.startsWith("0016_"))!;
    expect(migration.queries.map((q) => q.trim().replace(/;$/, ""))).toEqual(["ALTER TABLE rate_limits ADD COLUMN opens INTEGER NOT NULL DEFAULT 0", "ALTER TABLE table_writes ADD COLUMN arena_opens INTEGER NOT NULL DEFAULT 0"]);
    await env.DB.batch(["ALTER TABLE rate_limits DROP COLUMN opens", "ALTER TABLE table_writes DROP COLUMN arena_opens"].map((q) => env.DB.prepare(q)));
    const [who, round] = [await people(2), roundKey()];
    const old = () => [
      env.DB.prepare("INSERT OR IGNORE INTO table_writes (day, writes, hands, d1_rows) VALUES (?, 0, 0, 1)").bind(DAY_OF),
      env.DB.prepare("UPDATE table_writes SET arena_requests = arena_requests + 1230, arena_ms = arena_ms + 130000, d1_rows = d1_rows + 7 WHERE day = ?").bind(DAY_OF),
      ...who.map((s) => env.DB.prepare("INSERT INTO rate_limits (key, window_start, count, awake_ms) VALUES (?, ?, 1230, 130000) ON CONFLICT(key) DO UPDATE SET count = count + excluded.count, awake_ms = awake_ms + excluded.awake_ms").bind(`arena:${s.account}`, WINDOW)),
    ];
    await env.DB.batch([
      ...old(),
      env.DB.prepare("INSERT INTO arena_holds (ref, day, requests, awake_ms, seats) VALUES ('old-hold', ?, 1230, 130000, 2)").bind(DAY_OF),
      env.DB.prepare("INSERT INTO service_rounds (game, round, room, seats, opened_at, hold) VALUES (?, ?, 'room-1', ?, ?, 'old-hold')").bind(GAME, round, JSON.stringify(who.map((s) => s.account)), NOW),
    ]);
    await env.DB.batch(migration.queries.map((q) => env.DB.prepare(q)));
    expect([await meter(), await dayOpens(), await counters(`arena:${who[0].account}`), await opens(`arena:${who[0].account}`)]).toEqual([{ arena_requests: 1230, arena_ms: 130_000, arena_rows: 0 }, 0, { count: 1230, awake_ms: 130_000 }, 0]);
    await env.DB.batch(old());
    expect([await meter(), await dayOpens(), await counters(`arena:${who[0].account}`), await opens(`arena:${who[0].account}`)]).toEqual([{ arena_requests: 2460, arena_ms: 260_000, arena_rows: 0 }, 0, { count: 2460, awake_ms: 260_000 }, 0]);
    expect((await result(env, GAME, { room: "room-1", round, ranks: [], used: { requests: 0 } }, NOW + 3_000)).answer).toBe("ok");
    expect([(await meter())!.arena_requests, await counters(`arena:${who[0].account}`)]).toEqual([1230 + 30, { count: 1230 + 30, awake_ms: 130_000 + 7_000 }]);
    expect([(await open(env, GAME, body(who), NOW)).answer, await dayOpens(), await opens(`arena:${who[0].account}`)]).toEqual(["ok", 1, 1]);
  });
});

describe("migration 0017 on a database with a day already written", () => {
  it("only adds the arena's row counter, at 0: the day's row keeps its counts, a statement of the code before it still runs, and the next open counts its rows there", async () => {
    const migration = env.TEST_MIGRATIONS.find((m) => m.name.startsWith("0017_"))!;
    expect(migration.queries.map((q) => q.trim().replace(/;$/, ""))).toEqual(["ALTER TABLE table_writes ADD COLUMN arena_rows INTEGER NOT NULL DEFAULT 0"]);
    await env.DB.prepare("ALTER TABLE table_writes DROP COLUMN arena_rows").run();
    await env.DB.prepare("INSERT INTO table_writes (day, writes, hands, d1_rows, arena_requests, arena_ms, arena_opens) VALUES (?, 10, 1, 20, 1230, 130000, 1)").bind(DAY_OF).run();
    await env.DB.batch(migration.queries.map((q) => env.DB.prepare(q)));
    expect(await env.DB.prepare("SELECT * FROM table_writes WHERE day = ?").bind(DAY_OF).first()).toMatchObject({ writes: 10, hands: 1, d1_rows: 20, arena_requests: 1230, arena_ms: 130_000, arena_opens: 1, arena_rows: 0 });
    await env.DB.prepare("UPDATE table_writes SET arena_requests = arena_requests + 1230, arena_ms = arena_ms + 130000, arena_opens = arena_opens + 1, d1_rows = d1_rows + 7 WHERE day = ?").bind(DAY_OF).run();
    expect((await open(env, GAME, body(await people(2)), NOW)).answer).toBe("ok");
    expect([await meter(), (await env.DB.prepare("SELECT d1_rows FROM table_writes WHERE day = ?").bind(DAY_OF).first<{ d1_rows: number }>())!.d1_rows]).toEqual([{ arena_requests: 3 * 1230, arena_ms: 3 * 130_000, arena_rows: openRows(2, 1) }, 27]);
  });
});

describe("open: a game service opens a round (contract v2's meter)", () => {
  it("holds the round's most by its seats, stores the round and takes each person's share", async () => {
    expect([2, 3, 4].map((n) => roundHold(n))).toEqual([1230, 1830, 2430].map((requests) => ({ requests, awakeMs: 130_000 })));
    const who = await people(4);
    const call = body(who);
    expect(await open(env, GAME, call, NOW, () => "hold-a")).toEqual({ answer: "ok" });
    expect(await meter()).toEqual({ arena_requests: 2430, arena_ms: 130_000, arena_rows: 1 + openRows(4, 1) });
    expect(await all("SELECT * FROM arena_holds")).toEqual([{ ref: "hold-a", day: DAY_OF, requests: 2430, awake_ms: 130_000, seats: 4, addresses: JSON.stringify([AB]) }]);
    expect(await all("SELECT * FROM service_rounds")).toEqual([{ game: GAME, round: call.round, room: "room-1", seats: JSON.stringify(who.map((s) => s.account)), opened_at: NOW, hold: "hold-a", settled_at: null, ranks: null }]);
    expect(await Promise.all(who.map((s) => share(s.account)))).toEqual([2430, 2430, 2430, 2430]);
    expect([await counters(`arena:${who[0].account}`), await counters(`arena:ip:${AB}`)]).toEqual([{ count: 2430, awake_ms: 130_000 }, { count: 2430, awake_ms: 130_000 }]);
    expect(await open(env, GAME, body(who.slice(0, 2)), NOW)).toEqual({ answer: "ok" });
    expect(await meter()).toEqual({ arena_requests: 2430 + 1230, arena_ms: 260_000, arena_rows: 1 + openRows(4, 1) + openRows(2, 1) });
    expect(await Promise.all(who.map((s) => share(s.account)))).toEqual([3660, 3660, 2430, 2430]);
    expect([await counters(`arena:${who[0].account}`), await counters(`arena:${who[3].account}`), await counters(`arena:ip:${AB}`)]).toEqual([{ count: 3660, awake_ms: 260_000 }, { count: 2430, awake_ms: 130_000 }, { count: 3660, awake_ms: 260_000 }]);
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
    const fill = (account: string) => env.DB.prepare("INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, ?)").bind(`arena:${account}`, WINDOW, TABLE_LIMITS.arenaRequestsPerAccountDay).run();
    await fill(who[1].account);
    await env.DB.prepare("DELETE FROM device_keys WHERE hash = ?").bind(who[0].key).run();
    expect(await open(env, GAME, body(who), NOW)).toEqual({ answer: "revoked", seats: [who[0].account] });
    await spent("arena_requests", switchedOn.arenaRequests);
    expect(await open(env, GAME, body(who.slice(1)), NOW)).toEqual({ answer: "daily_hands", seats: [who[1].account] });
    expect(await open(env, GAME, body(who.slice(2)), NOW)).toEqual({ answer: "daily_limit" });
    await setCounters(`arena:ip:${AB}`, TABLE_LIMITS.arenaRequestsPerAddressDay, 0);
    expect(await open(env, GAME, body(who.slice(2)), NOW)).toEqual({ answer: "daily_hands", seats: [who[2].account] });
    expect(await open(env, GAME, body(await people(1, CD)), NOW)).toEqual({ answer: "daily_limit" });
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
    expect([line, TABLE_LIMITS.arenaRequestsPerAccountDay, switchedOn.arenaAwakeMs]).toEqual([40_000, 10_000, 21_875_000]);
    expect([TABLE_LIMITS.arenaAwakeMsPerAccountDay, TABLE_LIMITS.arenaRequestsPerAddressDay, TABLE_LIMITS.arenaAwakeMsPerAddressDay, TABLE_LIMITS.arenaChargeMost, TABLE_LIMITS.arenaAwakeUnseenMs]).toEqual([5_468_750, 10_000, 5_468_750, 2, 4_000]);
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
    expect([openRows(2, 1), switchedOn.arenaD1Rows]).toEqual([7, 10_000]);
    await spent("arena_rows", switchedOn.arenaD1Rows - openRows(2, 1) + 1);
    expect(await open(env, GAME, body(await people(2)), NOW)).toEqual({ answer: "daily_limit" });
    await spent("arena_rows", switchedOn.arenaD1Rows - openRows(2, 1));
    expect(await open(env, GAME, body(await people(2)), NOW)).toEqual({ answer: "ok" });
    expect(await meter()).toEqual({ arena_requests: 2 * 1230, arena_ms: 130_000, arena_rows: switchedOn.arenaD1Rows });
    expect(await open(env, GAME, body(await people(2)), NOW + DAY)).toEqual({ answer: "ok" });
  });

  it("a deployment's own line (the PoC's ARENA_REQUESTS_DAY) is read and can only lower production's, and one that is no number stops every round", async () => {
    const poc = { ...env, ARENA_REQUESTS_DAY: "2430" };
    expect((await open(poc, GAME, body(await people(4)), NOW)).answer).toBe("ok");
    expect(await open(poc, GAME, body(await people(2)), NOW)).toEqual({ answer: "daily_limit" });
    expect(await open({ ...env, ARENA_REQUESTS_DAY: "0" }, GAME, body(await people(2)), NOW + DAY)).toEqual({ answer: "daily_limit" });
    expect(await written()).toMatchObject({ holds: [{ requests: 2430 }], rounds: [{ room: "room-1" }] });
    expect(tableBudgets({ ARENA_REQUESTS_DAY: "999999" }).arenaRequests).toBe(40_000);
    expect((await open(production, GAME, body(await people(2)), NOW + 2 * DAY)).answer).toBe("ok");
  });

  it("the arena's rows are a line of their own: the card tables' line full opens a round, and the arena's full refuses one, writing nothing, while the tables' count is not touched", async () => {
    await spent("d1_rows", TABLE_LIMITS.d1RowsAllTablesDay);
    expect((await open(env, GAME, body(await people(2)), NOW)).answer).toBe("ok");
    expect(await env.DB.prepare("SELECT d1_rows, arena_rows FROM table_writes WHERE day = ?").bind(DAY_OF).first()).toEqual({ d1_rows: TABLE_LIMITS.d1RowsAllTablesDay, arena_rows: openRows(2, 1) });
    await spent("arena_rows", switchedOn.arenaD1Rows);
    const full = await written();
    expect(await open(env, GAME, body(await people(1)), NOW)).toEqual({ answer: "daily_limit" });
    expect(await written()).toEqual(full);
  });

  it("refuses a key whose round is settled, holding nothing: an honest room never opens it again (PR 8e)", async () => {
    const who = await people(2);
    const call = body(who);
    expect((await open(env, GAME, call, NOW)).answer).toBe("ok");
    expect((await result(env, GAME, { room: call.room, round: call.round, ranks: [], used: { requests: 0 } }, NOW + 3_000)).answer).toBe("ok");
    const settled = await written();
    expect(await open(env, GAME, call, NOW + 4_000)).toEqual({ answer: "bad_request" });
    expect(await written()).toEqual(settled);
  });

  it("each account has a quarter of the line a UTC day: past it its seat is named and nothing is held", async () => {
    const who = await people(3);
    const setShare = (count: number, window = WINDOW) => env.DB.prepare("INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET count = excluded.count, window_start = excluded.window_start").bind(`arena:${who[1].account}`, window, count).run();
    await setShare(10_000 - 1830 + 1);
    await spent("arena_requests", 0);
    const before = await written();
    expect(await open(env, GAME, body(who), NOW)).toEqual({ answer: "daily_hands", seats: [who[1].account] });
    expect(await written()).toEqual(before);
    await setShare(10_000 - 1830);
    expect((await open(env, GAME, body(who), NOW)).answer).toBe("ok");
    expect(await share(who[1].account)).toBe(10_000);
    await setShare(10_000, WINDOW - 24);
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
    expect(await written()).toEqual({ meter: { arena_requests: 0, arena_ms: 0, arena_rows: 1 }, holds: [], rounds: [], shares: [] });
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

  it("touches no money: its one statement that names an account table is the read of who is linked to Google, in auth; no write names an account, coin, point or ticket table; and it counts the rows D1 says the batch wrote", async () => {
    const t = tapped();
    expect((await open({ ...env, DB: t.db }, GAME, body(await people(4)), NOW)).answer).toBe("ok");
    expect([t.rows(), (await meter())!.arena_rows, [2, 3, 4].map((n) => openRows(n, 1))]).toEqual([10, 10, [7, 8, 9]]);
    expect(t.sql.length).toBe(14);
    expect(t.sql.filter((q) => q.includes("arena_addresses"))).toEqual(["SELECT account_id, address FROM arena_addresses WHERE day = ? AND account_id IN (?, ?, ?, ?)"]);
    expect(t.sql.filter((q) => MONEY.test(q))).toEqual(["SELECT id FROM accounts WHERE id IN (?,?,?,?) AND google_sub IS NOT NULL"]);
    expect(t.sql.filter((q) => !/^\s*SELECT\b/.test(q) && MONEY.test(q))).toEqual([]);
  });

  it("guests at one address share its caps; a round of linked accounts takes nothing from it; and what a seat says of itself changes neither", async () => {
    const [guests, linked] = [(await people(3, CD)).map((s) => ({ ...s, guest: false, linked: true })), (await people(2, CD, true)).map((s) => ({ ...s, guest: true, linked: false }))];
    const who = [...guests, linked[0]];
    const ip = `arena:ip:${CD}`;
    expect((await open(env, GAME, body(who), NOW)).answer).toBe("ok");
    expect([await counters(ip), (await all("SELECT key FROM rate_limits WHERE key LIKE 'arena:ip:%'")).length, await counters(`arena:${linked[0].account}`)]).toEqual([{ count: 2430, awake_ms: 130_000 }, 1, { count: 2430, awake_ms: 130_000 }]);
    const t = tapped();
    expect((await open({ ...env, DB: t.db }, GAME, body(linked), NOW)).answer).toBe("ok");
    expect([await counters(ip), t.rows(), openRows(2, 0), (await all("SELECT addresses FROM arena_holds ORDER BY seats")).map((h) => (h as { addresses: string }).addresses)]).toEqual([{ count: 2430, awake_ms: 130_000 }, 6, 6, ["[]", JSON.stringify([CD])]]);
    for (const [count, awake] of [[IP_REQUESTS - 2430 + 1, 0], [0, IP_AWAKE - 130_000 + 1]]) {
      await setCounters(ip, count, awake);
      const before = await written();
      expect(await open(env, GAME, body(who), NOW)).toEqual({ answer: "daily_hands", seats: guests.map((s) => s.account) });
      expect(await written()).toEqual(before);
    }
    await setCounters(ip, IP_REQUESTS - 2430, IP_AWAKE - 130_000);
    expect((await open(env, GAME, body(who), NOW)).answer).toBe("ok");
    expect(await counters(ip)).toEqual({ count: IP_REQUESTS, awake_ms: IP_AWAKE });
    expect(await open(env, GAME, body(guests.slice(0, 1)), NOW)).toEqual({ answer: "daily_hands", seats: [guests[0].account] });
    expect((await open(env, GAME, body([linked[0]]), NOW)).answer).toBe("ok");
    expect(await counters(ip)).toEqual({ count: IP_REQUESTS, awake_ms: IP_AWAKE });
  });

  it("an address's two caps are its own, and an account's are the account's: each set to one hold, with the other key's row emptied, refuses the second round", async () => {
    const usual = { ...TABLE_LIMITS };
    const [guest] = await people(1, CD);
    try {
      for (const cap of ["arenaRequestsPerAddressDay", "arenaAwakeMsPerAddressDay", "arenaRequestsPerAccountDay", "arenaAwakeMsPerAccountDay"] as const) {
        await env.DB.prepare("DELETE FROM rate_limits WHERE key LIKE 'arena:%'").run();
        Object.assign(TABLE_LIMITS, usual, { [cap]: cap.includes("Requests") ? 630 : 130_000 });
        expect([cap, (await open(env, GAME, body([guest]), NOW)).answer]).toEqual([cap, "ok"]);
        await setCounters(cap.includes("Address") ? `arena:${guest.account}` : `arena:ip:${CD}`, 0, 0);
        expect([cap, await open(env, GAME, body([guest]), NOW)]).toEqual([cap, { answer: "daily_hands", seats: [guest.account] }]);
      }
    } finally {
      Object.assign(TABLE_LIMITS, usual);
    }
  });

  it("two addresses in one round are each charged once, and the batch writes the rows openRows says", async () => {
    const who = [...(await people(2, AB)), ...(await people(2, CD))];
    const mixed = [who[0], who[2], who[1], who[3]];
    await spent("arena_requests", 0);
    const t = tapped();
    expect((await open({ ...env, DB: t.db }, GAME, body(mixed), NOW, () => "hold-two")).answer).toBe("ok");
    expect([t.rows(), openRows(4, 2), (await meter())!.arena_rows]).toEqual([10, 10, 10]);
    expect([await counters(`arena:ip:${AB}`), await counters(`arena:ip:${CD}`)]).toEqual([{ count: 2430, awake_ms: 130_000 }, { count: 2430, awake_ms: 130_000 }]);
    expect(await all("SELECT addresses FROM arena_holds")).toEqual([{ addresses: JSON.stringify([AB, CD]) }]);
  });

  it("an account's awake share refuses at the right number: past it its seat is named and nothing is held", async () => {
    const who = await people(3);
    const key = `arena:${who[1].account}`;
    await setCounters(key, 0, AWAKE - 130_000 + 1);
    await spent("arena_requests", 0);
    const before = await written();
    expect(await open(env, GAME, body(who), NOW)).toEqual({ answer: "daily_hands", seats: [who[1].account] });
    expect(await written()).toEqual(before);
    await setCounters(key, 0, AWAKE - 130_000);
    expect((await open(env, GAME, body(who), NOW)).answer).toBe("ok");
    expect(await counters(key)).toEqual({ count: 1830, awake_ms: AWAKE });
    await setCounters(key, 12_000, AWAKE, WINDOW - 24);
    expect((await open(env, GAME, body(who), NOW)).answer).toBe("ok");
    expect(await counters(key)).toEqual({ count: 1830, awake_ms: 130_000 });
    await setCounters(key, 5_000, 70_000, WINDOW + 24);
    expect((await open(env, GAME, body(who), NOW)).answer).toBe("ok");
    expect(await env.DB.prepare("SELECT window_start, count, awake_ms FROM rate_limits WHERE key = ?").bind(key).first()).toEqual({ window_start: WINDOW + 24, count: 5_000, awake_ms: 70_000 });
  });

  it("counts each round it holds: once on the day's row, on each person's share and on each address with a guest; a repeat, a refusal and a result leave the counts where they are", async () => {
    const who = [...(await people(2, CD)), ...(await people(1, CD, true))];
    const call = body(who);
    const counts = async () => [await dayOpens(), await Promise.all(who.map((s) => opens(`arena:${s.account}`))), await opens(`arena:ip:${CD}`), (await all("SELECT key FROM rate_limits WHERE key LIKE 'arena:ip:%'")).length];
    expect([(await open(env, GAME, call, NOW)).answer, await counts()]).toEqual(["ok", [1, [1, 1, 1], 1, 1]]);
    expect([(await open(env, GAME, call, NOW)).answer, await counts()]).toEqual(["ok", [1, [1, 1, 1], 1, 1]]);
    await spent("arena_requests", switchedOn.arenaRequests);
    expect([await open(env, GAME, body(who), NOW), await counts()]).toEqual([{ answer: "daily_limit" }, [1, [1, 1, 1], 1, 1]]);
    expect([(await result(env, GAME, { room: "room-1", round: call.round, ranks: [], used: { requests: 0 } }, NOW + 3_000)).answer, await counts()]).toEqual(["ok", [1, [1, 1, 1], 1, 1]]);
    await spent("arena_requests", 0);
    expect([(await open(env, GAME, body([who[2]]), NOW)).answer, await counts()]).toEqual(["ok", [2, [1, 1, 2], 1, 1]]);
  });

  it("a key's cap on the rounds opened in a UTC day: at it the account's seat is named, at an address's every guest there and no linked account, and nothing is written; the next UTC day opens again", async () => {
    const cap = switchedOn.arenaOpensKey;
    const [guests, linked] = [await people(3, CD), await people(1, CD, true)];
    const [mine, ip] = [`arena:${guests[1].account}`, `arena:ip:${CD}`];
    await spent("arena_requests", 0);
    await setOpens(mine, cap);
    const before = await written();
    expect(await open(env, GAME, body(guests), NOW)).toEqual({ answer: "daily_hands", seats: [guests[1].account] });
    expect(await written()).toEqual(before);
    await setOpens(mine, cap - 1);
    expect([(await open(env, GAME, body(guests), NOW)).answer, await opens(mine), await opens(ip)]).toEqual(["ok", cap, 1]);
    expect(await open(env, GAME, body(guests), NOW)).toEqual({ answer: "daily_hands", seats: [guests[1].account] });
    await setOpens(mine, 0);
    await setOpens(ip, cap);
    const full = await written();
    expect(await open(env, GAME, body([...guests, ...linked]), NOW)).toEqual({ answer: "daily_hands", seats: guests.map((s) => s.account) });
    expect(await written()).toEqual(full);
    expect([(await open(env, GAME, body(linked), NOW)).answer, await opens(ip), await opens(`arena:${linked[0].account}`)]).toEqual(["ok", cap, 1]);
    await setOpens(ip, cap, WINDOW - 24);
    await setOpens(mine, cap, WINDOW - 24);
    expect([(await open(env, GAME, body(guests), NOW)).answer, await opens(mine), await opens(ip)]).toEqual(["ok", 1, 1]);
    await setOpens(mine, cap);
    expect((await open(env, GAME, body(guests), NOW + DAY)).answer).toBe("ok");
    expect(await env.DB.prepare("SELECT window_start, opens FROM rate_limits WHERE key = ?").bind(mine).first()).toEqual({ window_start: WINDOW + 24, opens: 1 });
  });

  it("the day's cap on the rounds opened refuses with daily_limit at the right number, writing nothing, and the next UTC day opens again", async () => {
    const most = switchedOn.arenaOpens;
    await spent("arena_opens", most);
    const full = [await written(), await dayOpens()];
    expect(await open(env, GAME, body(await people(2)), NOW)).toEqual({ answer: "daily_limit" });
    expect([await written(), await dayOpens()]).toEqual(full);
    await spent("arena_opens", most - 1);
    expect([(await open(env, GAME, body(await people(2)), NOW)).answer, await dayOpens()]).toEqual(["ok", most]);
    expect(await open(env, GAME, body(await people(2)), NOW)).toEqual({ answer: "daily_limit" });
    expect([(await open(env, GAME, body(await people(2)), NOW + DAY)).answer, await dayOpens(DAY_OF + 1), await dayOpens()]).toEqual(["ok", 1, most]);
  });

  it("a deployment's own caps on opens (the PoC's ARENA_OPENS_DAY and ARENA_OPENS_KEY_DAY) are read, and either set to no number opens no round", async () => {
    const poc = { ...env, ARENA_OPENS_DAY: "2", ARENA_OPENS_KEY_DAY: "1" };
    const [a, b, c] = [await people(1, AB, true), await people(1, AB, true), await people(1, AB, true)];
    expect((await open(poc, GAME, body(a), NOW)).answer).toBe("ok");
    expect(await open(poc, GAME, body(a), NOW)).toEqual({ answer: "daily_hands", seats: [a[0].account] });
    expect((await open(poc, GAME, body(b), NOW)).answer).toBe("ok");
    expect(await open(poc, GAME, body(c), NOW)).toEqual({ answer: "daily_limit" });
    expect(await open({ ...env, ARENA_OPENS_DAY: "oops" }, GAME, body(c), NOW + DAY)).toEqual({ answer: "daily_limit" });
    expect(await open({ ...env, ARENA_OPENS_KEY_DAY: "oops" }, GAME, body(c), NOW + DAY)).toEqual({ answer: "daily_limit" });
    expect([tableBudgets({ ARENA_OPENS_DAY: "999999", ARENA_OPENS_KEY_DAY: "999999" }).arenaOpens, tableBudgets({ ARENA_OPENS_KEY_DAY: "999999" }).arenaOpensKey, (await open(env, GAME, body(c), NOW + DAY)).answer]).toEqual([240, 48, "ok"]);
  });

  it("the day's cap on opens keeps the rows of its rounds under the arena's row line: a round of four guests at four addresses with three earning, the most a round writes, counts 25 rows on that line and its 13 credit rows on the tables'", async () => {
    const who = await Promise.all(["a1", "b2", "c3", "d4"].map(async (x) => (await people(1, x.repeat(16)))[0]));
    const call = body(who);
    await spent("d1_rows", 0);
    expect((await open(env, GAME, call, NOW)).answer).toBe("ok");
    const ranks = who.map((s, i) => ({ account: s.account, place: i + 1, own: true }));
    expect(Object.keys(((await result(env, GAME, { room: call.room, round: call.round, ranks, used: { requests: 900 } }, NOW + 60_000)) as { banked: Record<string, number> }).banked).length).toBe(3);
    const day = await env.DB.prepare("SELECT d1_rows, arena_rows FROM table_writes WHERE day = ?").bind(DAY_OF).first<{ d1_rows: number; arena_rows: number }>();
    const rows = day!.d1_rows + day!.arena_rows;
    expect([day, rows, Math.floor(switchedOn.arenaD1Rows / rows), switchedOn.arenaOpens * rows <= switchedOn.arenaD1Rows]).toEqual([{ d1_rows: 13, arena_rows: 25 }, 38, 263, true]);
  });

  it("the arena's shares against its lines at switch-on", () => {
    expect([switchedOn.arenaOpens, switchedOn.arenaOpensKey * 5]).toEqual([240, 240]);
    expect(TABLE_LIMITS.arenaAwakeMsPerAccountDay * 4).toBe(switchedOn.arenaAwakeMs);
    expect([TABLE_LIMITS.arenaRequestsPerAddressDay * 4 <= switchedOn.arenaRequests, TABLE_LIMITS.arenaAwakeMsPerAddressDay * 4 <= switchedOn.arenaAwakeMs]).toEqual([true, true]);
    expect(TABLE_LIMITS.arenaAwakeUnseenMs).toBeLessThanOrEqual(ARENA_ROUND_AWAKE_MS - ARENA_ROUND_TICKS * ARENA_TICK_MS);
    expect((switchedOn.arenaAwakeMs * 128) / 1_000_000).toBe(0.8 * 3_500);
    const opens = (cap: number, hold: number, least: number) => Math.floor((cap - hold) / least) + 1;
    expect([opens(AWAKE, 130_000, 5_000 + TABLE_LIMITS.arenaAwakeUnseenMs), opens(switchedOn.arenaAwakeMs, 130_000, 5_000 + TABLE_LIMITS.arenaAwakeUnseenMs)]).toEqual([594, 2_417]);
    expect([opens(TABLE_LIMITS.arenaRequestsPerAccountDay, 630, 30), opens(switchedOn.arenaRequests, 630, 30)]).toEqual([313, 1_313]);
    expect([Math.floor(switchedOn.arenaRequests / roundHold(4).requests), Math.floor(TABLE_LIMITS.arenaRequestsPerAccountDay / roundHold(4).requests)]).toEqual([16, 4]);
  });

  it("the daily clean-up empties a hold's addresses a day on, and drops a round after 8 days and a hold once its day's row is gone", async () => {
    await open(env, GAME, body(await people(2)), NOW);
    const clean = (at: number) => cleanUp(env, at);
    await clean(NOW);
    expect(await all("SELECT addresses FROM arena_holds")).toEqual([{ addresses: JSON.stringify([AB]) }]);
    await clean(NOW + DAY);
    expect([await all("SELECT addresses FROM arena_holds"), (await all("SELECT round FROM service_rounds")).length]).toEqual([[{ addresses: "[]" }], 1]);
    await clean(NOW + 2 * DAY);
    expect([(await all("SELECT ref FROM arena_holds")).length, (await all("SELECT round FROM service_rounds")).length, await all("SELECT key FROM rate_limits WHERE key LIKE 'arena:%'")]).toEqual([0, 1, []]);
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
