import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { CLOSE_TABLES_FULL, DAY_MS, QUAYS_MAX_PLIES, QUAYS_VERSION, TABLE_JOIN_PATH } from "../src/gen/proto";
import { TABLE_LIMITS } from "../src/limits/budgets";
import { AWAKE_HOLD, reserve, tally } from "../src/limits/tables";
import { dayOf, utcDayOf } from "../src/shared/time";
import { CLOCK } from "../src/tables/config";
import { TimedOut } from "../src/tables/deadline";
import { handsOn, setTableWrites, tableWrites } from "./connection-helpers";
import { clock, internals, seeds, snapshot, vars } from "./seams";
import { advance, banked, coins, deal, plainDeals, Player, playQuays, shortQuays, skew, until } from "./tables-helpers";

const LINE = TABLE_LIMITS.quaysAwakeMsDay;
const GAME = CLOCK.handMax;
const START = { t: "start" } as const;

const CARD_BILL =
  "INSERT INTO table_writes (day, writes, d1_rows, requests) VALUES (?, ?, ?, ?) ON CONFLICT(day) DO UPDATE SET writes = writes + excluded.writes, d1_rows = d1_rows + excluded.d1_rows, requests = requests + excluded.requests RETURNING day, writes, requests";
const AWAKE_BILL =
  "INSERT INTO table_writes (day, writes, d1_rows, requests, quays_ms) VALUES (?, ?, ?, ?, ?) ON CONFLICT(day) DO UPDATE SET writes = writes + excluded.writes, d1_rows = d1_rows + excluded.d1_rows, requests = requests + excluded.requests, quays_ms = quays_ms + excluded.quays_ms RETURNING day, writes, requests";
const CARD_DEAL =
  "UPDATE table_writes SET hands = hands + 1, d1_rows = d1_rows + ? WHERE day = ? AND d1_rows - ? + ? <= ? AND writes - ? + (SELECT COALESCE(SUM(CASE WHEN instr(ref, ?) = 1 THEN ? ELSE ? END), 0) FROM table_holds WHERE at > ?) + ? <= ? AND NOT EXISTS (SELECT 1 FROM table_holds WHERE ref = ?) AND requests < ?";
const AWAKE_ROOM = " AND quays_ms + ? * (1 + (SELECT COUNT(*) FROM table_holds WHERE at > ? AND instr(ref, ?) = 1)) <= ?";
const RELEASE = "DELETE FROM table_holds WHERE ref = ?";
const MONEY = /accounts|coin_|hand_points|weekly|tickets|bests/;

async function room(game = "lantern_quays", people = 2): Promise<Player[]> {
  const host = await Player.make({ aged: true });
  expect((await host.join("/v1/tables/rooms", { game, room: "standard" })).status).toBe(200);
  if (game === "lantern_quays") await shortQuays(host.table);
  else await plainDeals(host.table);
  const code = (await host.latest()).code;
  const all = [host];
  for (let i = 1; i < people; i++) {
    const p = await Player.make({ aged: true });
    expect((await p.join(TABLE_JOIN_PATH, { code, game })).status).toBe(200);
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

async function holds(): Promise<string[]> {
  return (await env.DB.prepare("SELECT ref FROM table_holds ORDER BY ref").all<{ ref: string }>()).results.map((r) => r.ref);
}

async function counted(): Promise<number> {
  return (await env.DB.prepare("SELECT COUNT(*) AS n FROM table_hands WHERE hands > 0").first<{ n: number }>())!.n;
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
    const plies = await playQuays(players, pace);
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
    const billed = withAwake[0].filter((q) => !q.startsWith("UPDATE rate_limits SET count = MAX(0, count + ?)"));
    expect([billed[0], billed.at(-1)]).toEqual([RELEASE, AWAKE_BILL]);
    expect(billed.slice(1, -1).filter((q) => !q.startsWith("UPDATE table_hands SET hands = hands + ?"))).toEqual([]);
    expect(batches.flat().filter((q) => MONEY.test(q))).toEqual([]);
    expect(await money(players)).toEqual(before);
  });

  it("D1 stuck for whole events: the game's time is kept through a timed-out event, and counted once when D1 answers", async () => {
    const players = await room();
    const [a, b] = players;
    await deal(a, START);
    const day = await today(a.table);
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
    expect(await playQuays(players, 5_000)).toBeGreaterThan(20);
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
    expect([(await usage(day)).quays_ms, await holds()]).toEqual([kept, []]);
    await bill();
    expect((await usage(day)).quays_ms).toBe(kept);
  });

  it("a bill that went through, then an event that timed out before it saved: the time is not counted again", async () => {
    const players = await room();
    const [a] = players;
    await deal(a, START);
    const day = await today(a.table);
    await internals(a.table, (t: any) => {
      t.billSoftly = async () => {};
    });
    expect(await playQuays(players, 5_000)).toBeGreaterThan(20);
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

  it("a clock that moves back during a game counts it as no time, and leaves nothing negative behind", async () => {
    const players = await room();
    const [a] = players;
    await deal(a, START);
    const day = await today(a.table);
    await skew(a.table, -10 * 60_000);
    expect(await playQuays(players, 1_000)).toBeGreaterThan(20);
    expect((await usage(day)).quays_ms).toBe(0);
    expect(await snapshot(a.table, (v) => v.state!.awakeMs ?? 0)).toBe(0);
    expect(await holds()).toEqual([]);
  });

  it("ends an empty room on the last player's return deadline and releases its hold", async () => {
    const [a, b] = await room();
    await clock(a.table, (c) => c.hold(c.now() - c.skew));
    await deal(a, START);
    a.close();
    await until(() => b.state.seats[0].away, "first player disconnected");
    await advance(a.table, 2_000);
    b.close();
    await until(() => snapshot(a.table, (v) => v.state!.seats[1].offlineSince !== null), "last player disconnected");
    await advance(a.table, CLOCK.quaysReturn - 1);
    expect(await phase(a.table)).toBe("playing");
    await advance(a.table, 1);
    expect(await phase(a.table)).toBe("results");
    expect(await snapshot(a.table, (v) => v.state!.hand!.result!.aborted)).toBeNull();
    expect(await holds()).toEqual([]);
    expect((await usage(await today(a.table))).quays_ms).toBe(2_000 + CLOCK.quaysReturn);
  });

  it("checks the actual room hold when joining by code alone and still admits a returning player", async () => {
    const [host] = await room("lantern_quays", 1);
    const [card] = await room("tien_len", 1);
    const code = host.state.code;
    const friend = await Player.make({ aged: true });
    await setTableWrites(await today(host.table), TABLE_LIMITS.writesAllTablesDay - 400);
    expect((await friend.join(TABLE_JOIN_PATH, { code })).status).toBe(429);
    expect((await host.join(TABLE_JOIN_PATH, { code })).status).toBe(200);
    expect((await friend.join(TABLE_JOIN_PATH, { code: card.state.code })).status).toBe(200);
  });

  it("holds room for a long game at admission and counts that hold at a later card deal", async () => {
    const [host] = await room();
    const [card] = await room("tien_len");
    const day = await today(host.table);
    const max = TABLE_LIMITS.writesAllTablesDay;
    await setTableWrites(day, max - QUAYS_MAX_PLIES);
    await deal(host, START);
    expect(host.closedWith).toBe(CLOSE_TABLES_FULL);
    expect(await holds()).toEqual([]);
    await setTableWrites(day, 0);
    const [other] = await room();
    await deal(other, START);
    await setTableWrites(day, max - QUAYS_MAX_PLIES);
    await deal(card, START);
    expect(card.closedWith).toBe(CLOSE_TABLES_FULL);
    expect(await holds()).toHaveLength(1);
    await advance(other.table, GAME);
    expect(await holds()).toEqual([]);
    const [next] = await room("poker");
    await deal(next, START);
    expect(await phase(next.table)).toBe("playing");
  });

  it("a game cut off at its longest counts as that long, never longer", async () => {
    const [a] = await room();
    await deal(a, START);
    const day = await today(a.table);
    await advance(a.table, GAME + 90_000);
    await until(() => a.state.phase === "results", "the game was cut off");
    expect(await snapshot(a.table, (v) => v.state!.hand!.result!.aborted)).toBeNull();
    expect(a.state.result.winners).toBe(3);
    expect(a.state.hand.choices).toEqual([]);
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

  it("all tables count weighted holds, only a Lantern Quays deal and bill carry the awake time", () => {
    expect(statements((db) => tally(db, 7, 3, 2, 1))).toEqual([[CARD_BILL, [7, 3, 2, 1]]]);
    expect(statements((db) => tally(db, 7, 3, 2, 1, 0))).toEqual([[CARD_BILL, [7, 3, 2, 1]]]);
    expect(statements((db) => tally(db, 7, 3, 2, 1, 900))).toEqual([[AWAKE_BILL, [7, 3, 2, 1, 900]]]);
    const d = { day: 5, utc: 7, hold: "r-X:1:1", keys: ["a"], now: 10_000_000, cost: 3, mine: { writes: 4, rows: 2 }, budgets: { d1Rows: 100, writes: 200, requestsStop: 300 } };
    const binds = [3, 7, 2, 4, 100, 4, AWAKE_HOLD, 800, TABLE_LIMITS.writesPerHand, 10_000_000 - TABLE_LIMITS.holdLastsMs, TABLE_LIMITS.writesPerHand, 200, "r-X:1:1", 300];
    expect(statements((db) => reserve(db, d))[1]).toEqual([CARD_DEAL, binds]);
    const quays = statements((db) => reserve(db, { ...d, awakeMs: GAME }));
    const weighted = [...binds];
    weighted[10] = 800;
    expect([quays[1][0].startsWith(CARD_DEAL + AWAKE_ROOM), quays[1][1].slice(0, binds.length + 4)]).toEqual([true, [...weighted, GAME, 10_000_000 - TABLE_LIMITS.holdLastsMs, AWAKE_HOLD, LINE]]);
    const card = statements((db) => reserve(db, d)).map(([sql]) => sql);
    expect(quays.map(([sql]) => sql).filter((sql) => !sql.startsWith("INSERT INTO rate_limits") && !sql.startsWith("SELECT key FROM rate_limits")).map((sql) => (sql.startsWith(CARD_DEAL) ? CARD_DEAL : sql))).toEqual(card);
  });
});

describe("Lantern Quays: a game charged for more than one hand of writes", () => {
  const PLIES = 100;

  async function longGame(): Promise<Player[]> {
    const players = await room();
    await clock(players[0].table, (c) => {
      const now = c.now();
      const beforeMidnight = (utcDayOf(now) + 1) * DAY_MS - 2 * GAME;
      c.hold(Math.min(now, beforeMidnight) - c.skew);
    });
    await seeds(players[0].table, () => 0n);
    await deal(players[0], START);
    return players;
  }

  async function play(players: Player[]): Promise<void> {
    const [a] = players;
    for (let ply = 0; ply < PLIES; ply++) {
      await until(() => a.closedWith !== null || players.every((p) => p.state.hand?.ply === ply), `ply ${ply} or a close`);
      if (a.closedWith !== null) return;
      expect(a.state.phase).toBe("playing");
      await skew(a.table, 1_000);
      players[a.state.hand.turn].send({ t: "quays", v: QUAYS_VERSION, hand: 1, ply, choice: ply % 2 });
    }
    await until(() => a.state.hand.ply === PLIES, "the last move");
  }

  it("is counted write by write, and charged as that many more hands to each player when it ends", async () => {
    const players = await longGame();
    const [a] = players;
    const vietnamDay = await snapshot(a.table, (v) => dayOf(v.now));
    await play(players);
    await advance(a.table, GAME);
    await until(() => a.state.phase === "results", "the game is ranked on its clock");
    const writes = await snapshot(a.table, (v) => v.state!.hand!.writes!);
    expect(writes).toBeGreaterThanOrEqual(PLIES);
    const hands = await handsOn(vietnamDay);
    for (const p of players) expect(hands.get(p.id)).toBe(Math.ceil(writes / TABLE_LIMITS.writesPerHand));
    expect(await tableWrites(await today(a.table))).toBeGreaterThanOrEqual(writes);
  });

  it("is ended by the day's hard stop, less than one bill past it, and ranks nobody", async () => {
    const players = await longGame();
    const [a, b] = players;
    const billed = TABLE_LIMITS.writesStopDay - 30;
    await setTableWrites(await today(a.table), billed);
    const before = await snapshot(a.table, (v) => v.written);
    await play(players);
    await until(() => b.closedWith !== null, "both are closed out");
    expect([a.closedWith, b.closedWith]).toEqual([CLOSE_TABLES_FULL, CLOSE_TABLES_FULL]);
    expect(await snapshot(a.table, (v) => v.state!.hand!.result)).toMatchObject({ aborted: "tables_full", finish: [] });
    const written = (await snapshot(a.table, (v) => v.written)) - before;
    expect(billed + written).toBeLessThan(TABLE_LIMITS.writesStopDay + TABLE_LIMITS.writesBilledEvery);
    expect(await holds()).toEqual([]);
  });
});
