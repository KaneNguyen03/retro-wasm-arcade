import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { CLOSE_TABLES_FULL, DAY_MS } from "../src/gen/proto";
import { TABLE_LIMITS } from "../src/limits/budgets";
import { AWAKE_HOLD, charge, reserve, tally } from "../src/limits/tables";
import { dayOf, utcDayOf } from "../src/shared/time";
import { CLOCK } from "../src/tables/config";
import { TimedOut } from "../src/tables/deadline";
import { internals, snapshot, vars } from "./seams";
import { advance, banked, coins, deal, plainDeals, Player, skew, until } from "./tables-helpers";

const LINE = TABLE_LIMITS.quaysAwakeMsDay;
const SHARE = TABLE_LIMITS.quaysAwakeMsPerKeyDay;
const GAME = CLOCK.handMax;
const START = { t: "start" } as const;

const CARD_BILL =
  "INSERT INTO table_writes (day, writes, d1_rows, requests) VALUES (?, ?, ?, ?) ON CONFLICT(day) DO UPDATE SET writes = writes + excluded.writes, d1_rows = d1_rows + excluded.d1_rows, requests = requests + excluded.requests RETURNING day, writes, requests";
const AWAKE_BILL =
  "INSERT INTO table_writes (day, writes, d1_rows, requests, quays_ms) VALUES (?, ?, ?, ?, ?) ON CONFLICT(day) DO UPDATE SET writes = writes + excluded.writes, d1_rows = d1_rows + excluded.d1_rows, requests = requests + excluded.requests, quays_ms = quays_ms + excluded.quays_ms RETURNING day, writes, requests";
const CARD_DEAL =
  "UPDATE table_writes SET hands = hands + 1, d1_rows = d1_rows + ? WHERE day = ? AND d1_rows - ? + ? <= ? AND writes - ? + ? * (SELECT COUNT(*) FROM table_holds WHERE at > ?) + ? <= ? AND NOT EXISTS (SELECT 1 FROM table_holds WHERE ref = ?) AND requests < ?";
const AWAKE_ROOM = " AND quays_ms + ? * (1 + (SELECT COUNT(*) FROM table_holds WHERE at > ? AND instr(ref, ?) = 1)) <= ? AND NOT EXISTS (SELECT 1 FROM table_hands WHERE day = ? AND account_id IN (?) AND quays_ms + ? > ?)";
const CARD_COUNT = "INSERT INTO table_hands (account_id, day, hands) SELECT ?, ?, 1 WHERE changes() > 0 ON CONFLICT(account_id, day) DO UPDATE SET hands = hands + 1";
const AWAKE_COUNT = "INSERT INTO table_hands (account_id, day, hands, quays_ms) SELECT ?, ?, 1, ? WHERE changes() > 0 ON CONFLICT(account_id, day) DO UPDATE SET hands = hands + 1, quays_ms = quays_ms + excluded.quays_ms";
const CARD_CHARGE = "UPDATE table_hands SET hands = hands + ? WHERE account_id = ? AND day = ?";
const AWAKE_CHARGE = "UPDATE table_hands SET hands = hands + ?, quays_ms = MAX(0, quays_ms + ?) WHERE account_id = ? AND day = ?";
const RELEASE = "DELETE FROM table_holds WHERE ref = ?";
const MONEY = /accounts|coin_|hand_points|weekly|tickets|bests/;

async function room(game = "lantern_quays", people = 2): Promise<Player[]> {
  const host = await Player.make({ aged: true });
  expect((await host.join("/v1/tables/rooms", { game, room: "standard" })).status).toBe(200);
  await plainDeals(host.table);
  const code = (await host.latest()).code;
  const all = [host];
  for (let i = 1; i < people; i++) {
    const p = await Player.make({ aged: true });
    expect((await p.join("/v1/tables/rooms/" + code, { game })).status).toBe(200);
    all.push(p);
  }
  return all;
}

const today = (table: string) => snapshot(table, (v) => utcDayOf(v.now));
const phase = (table: string) => snapshot(table, (v) => v.state!.phase);

async function usage(day: number): Promise<{ hands: number; quays_ms: number }> {
  return (await env.DB.prepare("SELECT hands, quays_ms FROM table_writes WHERE day = ?").bind(day).first<{ hands: number; quays_ms: number }>()) ?? { hands: 0, quays_ms: 0 };
}

async function spent(day: number, ms: number): Promise<void> {
  await env.DB.prepare("INSERT INTO table_writes (day, quays_ms) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET quays_ms = excluded.quays_ms").bind(day, ms).run();
}

async function held(day: number): Promise<Record<string, number>> {
  const rows = (await env.DB.prepare("SELECT account_id, quays_ms FROM table_hands WHERE day = ?").bind(day).all<{ account_id: string; quays_ms: number }>()).results;
  return Object.fromEntries(rows.map((r) => [r.account_id, r.quays_ms]));
}

async function holds(): Promise<string[]> {
  return (await env.DB.prepare("SELECT ref FROM table_holds ORDER BY ref").all<{ ref: string }>()).results.map((r) => r.ref);
}

async function counted(): Promise<number> {
  return (await env.DB.prepare("SELECT COUNT(*) AS n FROM table_hands").first<{ n: number }>())!.n;
}

async function money(players: Player[]): Promise<unknown[]> {
  return Promise.all(players.map(async (p) => ({ coins: await coins(p.id), points: await banked(p.id) })));
}

async function batchesOf(table: string): Promise<string[][]> {
  const out: string[][] = [];
  await vars(table, (e) => {
    const db: D1Database = e.DB;
    const sql = new WeakMap<object, string>();
    const prepare = (query: string) => {
      const statement = db.prepare(query);
      const bind = statement.bind.bind(statement);
      statement.bind = (...values: unknown[]) => {
        const bound = bind(...values);
        sql.set(bound, query);
        return bound;
      };
      sql.set(statement, query);
      return statement;
    };
    const batch = (list: D1PreparedStatement[]) => {
      out.push(list.map((s) => sql.get(s) ?? ""));
      return db.batch(list);
    };
    const get = (target: D1Database, prop: string | symbol) => {
      if (prop === "prepare") return prepare;
      if (prop === "batch") return batch;
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    };
    return { DB: new Proxy(db, { get }) };
  });
  return out;
}

async function playOut(players: Player[], pace: number): Promise<number> {
  const [first] = players;
  for (let ply = 0; ply < 200; ply++) {
    await until(() => first.state.phase === "results" || first.state.hand?.ply === ply, `ply ${ply} or the results`);
    if (first.state.phase === "results") return ply;
    const mover = players.find((p) => p.state.you === first.state.hand.turn)!;
    await until(() => mover.state.hand?.ply === ply, "the mover sees the turn");
    await skew(first.table, pace);
    mover.send({ t: "quays", hand: first.state.hand.n, ply, choice: ply % 2 });
  }
  throw new Error("the game did not end");
}

function stuckWhile(db: D1Database, stuck: { on: boolean }): D1Database {
  const never = () => new Promise<never>(() => {});
  const real = new WeakMap<object, D1PreparedStatement>();
  const statement = (inner: D1PreparedStatement): D1PreparedStatement => {
    const wrapped = new Proxy(inner, {
      get: (target, prop) => {
        if (prop === "bind") return (...values: unknown[]) => statement(target.bind(...values));
        if (stuck.on && (prop === "first" || prop === "run" || prop === "all" || prop === "raw")) return never;
        const value = Reflect.get(target, prop, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    real.set(wrapped, inner);
    return wrapped;
  };
  return new Proxy(db, {
    get: (target, prop) => {
      if (prop === "prepare") return (sql: string) => statement(target.prepare(sql));
      if (prop === "batch") return (list: D1PreparedStatement[]) => (stuck.on ? never() : target.batch(list.map((x) => real.get(x) ?? x)));
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

function statements(build: (db: D1Database) => unknown): [string, unknown[]][] {
  const out: [string, unknown[]][] = [];
  build({ prepare: (sql: string) => ({ bind: (...values: unknown[]) => out.push([sql, values]) }) } as unknown as D1Database);
  return out;
}

beforeEach(async () => {
  await env.DB.batch([env.DB.prepare("DELETE FROM table_writes"), env.DB.prepare("DELETE FROM table_holds"), env.DB.prepare("DELETE FROM table_hands")]);
});

describe("Lantern Quays: the awake time its games are counted for (an estimate, not Cloudflare's bill)", () => {
  it("the line is 80% of the game's 3,000 GB-s of the free plan's 13,000, at 128 MB an object awake: 15 games of the longest length", () => {
    expect((LINE * 128) / 1_000_000).toBe((3_000 * 8) / 10);
    expect(Math.floor(LINE / GAME)).toBe(15);
    expect(TABLE_LIMITS.holdLastsMs).toBeGreaterThan(GAME);
  });

  it("a played game counts from its deal to its end, in the bill that releases its hold, and moves no coins or points", async () => {
    const players = await room();
    const [a] = players;
    const before = await money(players);
    await deal(a, START);
    const day = await today(a.table);
    const [hold] = await holds();
    expect(hold.startsWith(AWAKE_HOLD + a.table + ":")).toBe(true);
    expect(await usage(day)).toEqual({ hands: 1, quays_ms: 0 });
    const batches = await batchesOf(a.table);
    const startedAt = await snapshot(a.table, (v) => v.state!.hand!.startedAt);
    const pace = 5_000;
    const plies = await playOut(players, pace);
    const ended = await snapshot(a.table, (v) => v.state!.since);
    const { quays_ms } = await usage(day);
    expect(plies).toBeGreaterThan(20);
    expect(quays_ms).toBeGreaterThanOrEqual(plies * pace);
    expect(quays_ms).toBeLessThanOrEqual(ended - startedAt);
    expect(ended - startedAt - quays_ms).toBeLessThan(pace);
    expect(await holds()).toEqual([]);
    expect(await snapshot(a.table, (v) => v.state!.awakeMs)).toBeUndefined();
    const withAwake = batches.filter((b) => b.some((q) => q.includes("quays_ms")));
    expect(withAwake).toHaveLength(1);
    expect([withAwake[0][0], withAwake[0].at(-1)]).toEqual([RELEASE, AWAKE_BILL]);
    expect(withAwake[0].slice(1, -1).filter((q) => !q.startsWith("UPDATE table_hands SET hands = hands + ?"))).toEqual([]);
    expect(batches.flat().filter((q) => MONEY.test(q))).toEqual([]);
    expect(await money(players)).toEqual(before);
    const keys = await held(dayOf(startedAt));
    expect(Object.keys(keys).filter((k) => k.startsWith("ip:"))).toHaveLength(2);
    expect(Object.values(keys)).toEqual(Object.keys(keys).map(() => quays_ms));
  });

  it("each account and each address has a quarter of the line: a deal that would pass anyone's share is refused, and changes nothing else", async () => {
    const players = await room();
    const [a, b] = players;
    const vn = await snapshot(a.table, (v) => dayOf(v.now));
    const day = await today(a.table);
    expect(SHARE * 4).toBe(LINE);
    await env.DB.prepare("INSERT INTO table_hands (account_id, day, hands, quays_ms) VALUES (?, ?, 0, ?)").bind(b.id, vn, SHARE - GAME + 1).run();
    const before = { usage: await usage(day), keys: await held(vn), money: await money(players) };
    await deal(a, START);
    await until(() => b.closedWith !== null, "the guest is closed out too");
    expect([a.closedWith, b.closedWith]).toEqual([CLOSE_TABLES_FULL, CLOSE_TABLES_FULL]);
    expect(await snapshot(a.table, (v) => [v.state!.phase, v.state!.hand])).toEqual(["waiting", null]);
    expect([await usage(day), await held(vn), await holds(), await money(players)]).toEqual([before.usage, before.keys, [], before.money]);

    const [c, d] = await room();
    await env.DB.prepare("INSERT INTO table_hands (account_id, day, hands, quays_ms) VALUES (?, ?, 0, ?)").bind(d.id, vn, SHARE - GAME).run();
    await deal(c, START);
    expect([c.closedWith, await phase(c.table), (await held(vn))[d.id]]).toEqual([null, "playing", SHARE]);
  });

  it("a deal held and then dealt to nobody (everyone past the day's hands) gives back the time it held on every key", async () => {
    const [a, b] = await room();
    const vn = await snapshot(a.table, (v) => dayOf(v.now));
    for (const p of [a, b]) await env.DB.prepare("INSERT INTO table_hands (account_id, day, hands) VALUES (?, ?, ?)").bind(p.id, vn, TABLE_LIMITS.handsPerAccountDay).run();
    await deal(a, START);
    await until(() => a.closedWith !== null && b.closedWith !== null, "both are closed out");
    expect(await phase(a.table)).toBe("waiting");
    await internals(a.table, (t: any) => t.exclusive(() => t.bill(true), () => undefined));
    const keys = await held(vn);
    expect(Object.keys(keys).length).toBeGreaterThanOrEqual(4);
    expect(Object.values(keys).every((ms) => ms === 0)).toBe(true);
    expect(await holds()).toEqual([]);
  });

  it("D1 stuck for whole events: the game's time is kept through a timed-out event, and counted once when D1 answers", async () => {
    const players = await room();
    const [a, b] = players;
    await deal(a, START);
    const day = await today(a.table);
    const vn = await snapshot(a.table, (v) => dayOf(v.now));
    const timeouts = { n: 0 };
    const stuck = { on: true };
    await internals(a.table, (t: any) => {
      const restore = t.restoreAfterTimeout.bind(t);
      t.restoreAfterTimeout = (e: unknown) => {
        timeouts.n += 1;
        return restore(e);
      };
      t.ioTimeoutMs = 200;
      t.env = { ...t.env, DB: stuckWhile(t.env.DB, stuck) };
    });
    expect(await playOut(players, 5_000)).toBeGreaterThan(20);
    const kept = await snapshot(a.table, (v) => v.state!.awakeMs ?? 0);
    expect(kept).toBeGreaterThan(0);
    expect((await usage(day)).quays_ms).toBe(0);
    b.send({ t: "again" });
    a.send({ t: "again" });
    await until(() => timeouts.n > 0, "the next deal times out on D1");
    expect(await snapshot(a.table, (v) => v.state!.awakeMs)).toBe(kept);
    stuck.on = false;
    const bill = () => internals(a.table, (t: any) => t.exclusive(() => t.bill(true), () => undefined));
    await bill();
    expect((await usage(day)).quays_ms).toBe(kept);
    const keys = await held(vn);
    expect(Object.values(keys)).toEqual(Object.keys(keys).map(() => kept));
    await bill();
    expect([(await usage(day)).quays_ms, await held(vn)]).toEqual([kept, keys]);
  });

  it("a bill that went through, then an event that timed out before it saved: the time is not counted again", async () => {
    const players = await room();
    const [a] = players;
    await deal(a, START);
    const day = await today(a.table);
    await internals(a.table, (t: any) => {
      t.billSoftly = async () => {};
    });
    expect(await playOut(players, 5_000)).toBeGreaterThan(20);
    const kept = await snapshot(a.table, (v) => v.state!.awakeMs ?? 0);
    expect([kept > 0, (await usage(day)).quays_ms]).toEqual([true, 0]);
    await internals(a.table, (t: any) =>
      t.exclusive(
        async () => {
          await t.bill(true);
          throw new TimedOut("after the bill, before the save");
        },
        () => undefined,
      ),
    );
    expect((await usage(day)).quays_ms).toBe(kept);
    await internals(a.table, (t: any) => t.exclusive(() => t.bill(true), () => undefined));
    expect((await usage(day)).quays_ms).toBe(kept);
  });

  it("a clock that moves back during a game counts it as no time, and gives every key its 20 minutes back", async () => {
    const players = await room();
    const [a] = players;
    await deal(a, START);
    const day = await today(a.table);
    const vn = await snapshot(a.table, (v) => dayOf(v.now));
    expect(Object.values(await held(vn)).every((ms) => ms === GAME)).toBe(true);
    await skew(a.table, -10 * 60_000);
    expect(await playOut(players, 1_000)).toBeGreaterThan(20);
    expect((await usage(day)).quays_ms).toBe(0);
    expect(await snapshot(a.table, (v) => v.state!.awakeMs ?? 0)).toBe(0);
    expect(Object.values(await held(vn)).every((ms) => ms === 0)).toBe(true);
  });

  it("a game cut off at its longest counts as that long, never longer", async () => {
    const [a] = await room();
    await deal(a, START);
    const day = await today(a.table);
    await advance(a.table, GAME + 90_000);
    await until(() => a.state.phase === "results", "the game was cut off");
    expect(await snapshot(a.table, (v) => v.state!.hand!.result!.aborted)).toBe("too_long");
    expect(await usage(day)).toEqual({ hands: 1, quays_ms: GAME });
    expect(await holds()).toEqual([]);
  });

  it("a deal that would pass the day's line is refused as the tables being full, and changes nothing else", async () => {
    const players = await room();
    const [a, b] = players;
    const day = await today(a.table);
    await spent(day, LINE - GAME + 1);
    const before = { usage: await usage(day), money: await money(players) };
    await deal(a, START);
    await until(() => b.closedWith !== null, "the guest is closed out too");
    expect([a.closedWith, b.closedWith]).toEqual([CLOSE_TABLES_FULL, CLOSE_TABLES_FULL]);
    expect(await snapshot(a.table, (v) => [v.state!.phase, v.state!.hand, v.state!.awakeMs])).toEqual(["waiting", null, undefined]);
    expect(await usage(day)).toEqual(before.usage);
    expect([await holds(), await counted()]).toEqual([[], 0]);
    expect(await money(players)).toEqual(before.money);

    const [card] = await room("tien_len");
    await deal(card, START);
    expect([card.closedWith, await phase(card.table)]).toEqual([null, "playing"]);
    expect((await holds()).some((ref) => ref.startsWith(AWAKE_HOLD))).toBe(false);

    await spent(day, LINE - GAME);
    const [fits] = await room();
    await deal(fits, START);
    expect([fits.closedWith, await phase(fits.table)]).toEqual([null, "playing"]);
  });

  it("a game in play counts as its longest until it ends", async () => {
    const [first] = await room();
    const day = await today(first.table);
    await spent(day, LINE - 2 * GAME);
    await deal(first, START);
    const [second] = await room();
    await deal(second, START);
    expect([await phase(first.table), await phase(second.table)]).toEqual(["playing", "playing"]);
    expect((await holds()).filter((ref) => ref.startsWith(AWAKE_HOLD))).toHaveLength(2);
    const [third] = await room();
    await deal(third, START);
    expect(third.closedWith).toBe(CLOSE_TABLES_FULL);

    await advance(first.table, GAME + 90_000);
    await until(() => first.state.phase === "results", "the first game was cut off");
    expect((await usage(day)).quays_ms).toBe(LINE - GAME);
    const [fourth] = await room();
    await deal(fourth, START);
    expect(fourth.closedWith).toBe(CLOSE_TABLES_FULL);
  });

  it("the line is the UTC day's: yesterday's time does not count, and a game is counted on the day it ends", async () => {
    const [a] = await room();
    const day = await today(a.table);
    await spent(day - 1, LINE);
    await deal(a, START);
    expect(await phase(a.table)).toBe("playing");
    const toMidnight = (day + 1) * DAY_MS - (await snapshot(a.table, (v) => v.now));
    await advance(a.table, toMidnight + 60_000);
    await until(() => a.state.phase === "results", "the game was cut off after 00:00 UTC");
    expect(await today(a.table)).toBe(day + 1);
    expect([(await usage(day - 1)).quays_ms, (await usage(day)).quays_ms, (await usage(day + 1)).quays_ms]).toEqual([LINE, 0, GAME]);
  });

  it("card tables send the statements they always did; only a Lantern Quays deal and bill carry the awake time", () => {
    expect(statements((db) => tally(db, 7, 3, 2, 1))).toEqual([[CARD_BILL, [7, 3, 2, 1]]]);
    expect(statements((db) => tally(db, 7, 3, 2, 1, 0))).toEqual([[CARD_BILL, [7, 3, 2, 1]]]);
    expect(statements((db) => tally(db, 7, 3, 2, 1, 900))).toEqual([[AWAKE_BILL, [7, 3, 2, 1, 900]]]);
    const d = { day: 5, utc: 7, hold: "r-X:1:1", keys: ["a"], now: 10_000_000, cost: 3, mine: { writes: 4, rows: 2 }, budgets: { d1Rows: 100, writes: 200, requestsStop: 300 } };
    const binds = [3, 7, 2, 4, 100, 4, TABLE_LIMITS.writesPerHand, 10_000_000 - TABLE_LIMITS.holdLastsMs, TABLE_LIMITS.writesPerHand, 200, "r-X:1:1", 300];
    expect(statements((db) => reserve(db, d))[1]).toEqual([CARD_DEAL, binds]);
    expect(statements((db) => reserve(db, { ...d, awakeMs: GAME }))[1]).toEqual([CARD_DEAL + AWAKE_ROOM, [...binds, GAME, 10_000_000 - TABLE_LIMITS.holdLastsMs, AWAKE_HOLD, LINE, 5, "a", GAME, SHARE]]);
    expect(statements((db) => reserve(db, d))[3]).toEqual([CARD_COUNT, ["a", 5]]);
    expect(statements((db) => reserve(db, { ...d, awakeMs: GAME }))[3]).toEqual([AWAKE_COUNT, ["a", 5, GAME]]);
    const card = statements((db) => reserve(db, d)).map(([sql]) => sql);
    const quays = statements((db) => reserve(db, { ...d, awakeMs: GAME })).map(([sql]) => sql.replace(AWAKE_ROOM, "").replace(AWAKE_COUNT, CARD_COUNT));
    expect(quays).toEqual(card);
    expect(statements((db) => charge(db, ["h"], [{ keys: ["a"], hands: 2, day: 5 }]))).toEqual([[RELEASE, ["h"]], [CARD_CHARGE, [2, "a", 5]]]);
    expect(statements((db) => charge(db, [], [{ keys: ["a"], hands: 0, day: 5, awakeMs: -900 }]))).toEqual([[AWAKE_CHARGE, [0, -900, "a", 5]]]);
  });
});
