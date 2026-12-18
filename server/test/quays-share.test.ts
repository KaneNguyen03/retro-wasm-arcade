import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { CLOSE_DAILY_HANDS, CLOSE_TABLES_FULL, DAY_MS } from "../src/gen/proto";
import { TABLE_LIMITS } from "../src/limits/budgets";
import { charge, reserve, shareWindow } from "../src/limits/tables";
import { dayOf, utcDayOf } from "../src/shared/time";
import { CLOCK } from "../src/tables/config";
import { internals, snapshot } from "./seams";
import { deal, plainDeals, Player, skew, until } from "./tables-helpers";

const GAME = CLOCK.handMax;
const SHARE = TABLE_LIMITS.quaysAwakeMsPerAccountDay;
const START = { t: "start" } as const;
const CARD_CHARGE = "UPDATE table_hands SET hands = hands + ? WHERE account_id = ? AND day = ?";

async function room(people: number): Promise<Player[]> {
  const host = await Player.make({ aged: true });
  expect((await host.join("/v1/tables/rooms", { game: "lantern_quays", room: "standard" })).status).toBe(200);
  await plainDeals(host.table);
  const code = (await host.latest()).code;
  const all = [host];
  for (let i = 1; i < people; i++) {
    const p = await Player.make({ aged: true });
    expect((await p.join("/v1/tables/rooms/" + code, { game: "lantern_quays" })).status).toBe(200);
    all.push(p);
  }
  return all;
}

const now = (table: string) => snapshot(table, (v) => v.now);

async function share(account: string): Promise<{ window: number; count: number } | null> {
  return env.DB.prepare("SELECT window_start AS window, count FROM rate_limits WHERE key = ?").bind(`quays:${account}`).first<{ window: number; count: number }>();
}

async function setShare(account: string, window: number, count: number): Promise<void> {
  await env.DB.prepare("INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET window_start = excluded.window_start, count = excluded.count").bind(`quays:${account}`, window, count).run();
}

async function holds(): Promise<string[]> {
  return (await env.DB.prepare("SELECT ref FROM table_holds").all<{ ref: string }>()).results.map((r) => r.ref);
}

async function recorded(day: number): Promise<number> {
  return (await env.DB.prepare("SELECT quays_ms FROM table_writes WHERE day = ?").bind(day).first<{ quays_ms: number }>())?.quays_ms ?? 0;
}

async function playOut(players: Player[], pace: number): Promise<void> {
  const [first] = players;
  for (let ply = 0; ply < 200; ply++) {
    await until(() => first.state.phase === "results" || first.state.hand?.ply === ply, `ply ${ply} or the results`);
    if (first.state.phase === "results") return;
    const mover = players.find((p) => p.state.you === first.state.hand.turn)!;
    await until(() => mover.state.hand?.ply === ply, "the mover sees the turn");
    await skew(first.table, pace);
    mover.send({ t: "quays", hand: first.state.hand.n, ply, choice: ply % 2 });
  }
  throw new Error("the game did not end");
}

function statements(build: (db: D1Database) => unknown): [string, unknown[]][] {
  const out: [string, unknown[]][] = [];
  build({ prepare: (sql: string) => ({ bind: (...values: unknown[]) => out.push([sql, values]) }) } as unknown as D1Database);
  return out;
}

beforeEach(async () => {
  await env.DB.batch([env.DB.prepare("DELETE FROM table_writes"), env.DB.prepare("DELETE FROM table_holds"), env.DB.prepare("DELETE FROM table_hands"), env.DB.prepare("DELETE FROM rate_limits WHERE key LIKE 'quays:%'")]);
});

describe("Lantern Quays: each account's share of the day's awake time", () => {
  it("is a quarter of the line, so three games of the longest length fit at once and a fourth does not", () => {
    expect(SHARE * 4).toBe(TABLE_LIMITS.quaysAwakeMsDay);
    expect(Math.floor(SHARE / GAME)).toBe(3);
  });

  it("a player past it is closed alone; the others keep their seats, the host stays host, nothing is dealt, and the next start deals to the rest", async () => {
    const [a, b, c] = await room(3);
    const window = shareWindow(await now(a.table));
    await setShare(b.id, window, SHARE - GAME + 1);
    a.send(START);
    await until(() => b.closedWith !== null, "the player past the share is closed");
    expect([a.closedWith, b.closedWith, c.closedWith]).toEqual([null, CLOSE_DAILY_HANDS, null]);
    const after = await snapshot(a.table, (v) => ({ phase: v.state!.phase, hand: v.state!.hand, host: v.state!.host, seats: v.state!.seats.map((x) => x.account) }));
    expect(after).toEqual({ phase: "waiting", hand: null, host: a.id, seats: [a.id, null, c.id, null] });
    expect([await holds(), await share(a.id), await share(c.id), (await share(b.id))!.count]).toEqual([[], null, null, SHARE - GAME + 1]);
    await deal(a, START);
    expect(await snapshot(a.table, (v) => [v.state!.phase, v.state!.hand!.seated])).toEqual(["playing", 0b101]);
    expect([(await share(a.id))!.count, (await share(c.id))!.count]).toEqual([GAME, GAME]);
  });

  it("one millisecond lower, the player is dealt in", async () => {
    const [a, b] = await room(2);
    await setShare(b.id, shareWindow(await now(a.table)), SHARE - GAME);
    await deal(a, START);
    expect([b.closedWith, await snapshot(a.table, (v) => v.state!.phase), (await share(b.id))!.count]).toEqual([null, "playing", SHARE]);
  });

  it("a deal holds 20 minutes on each account, and the game's end gives back what it did not use; addresses get no share", async () => {
    const players = await room(2);
    const [a, b] = players;
    await deal(a, START);
    const day = utcDayOf(await now(a.table));
    expect([(await share(a.id))!.count, (await share(b.id))!.count]).toEqual([GAME, GAME]);
    await playOut(players, 5_000);
    const used = await recorded(day);
    expect(used).toBeGreaterThan(0);
    expect([(await share(a.id))!.count, (await share(b.id))!.count]).toEqual([used, used]);
    const rows = (await env.DB.prepare("SELECT key FROM rate_limits WHERE key LIKE 'quays:%'").all<{ key: string }>()).results.map((r) => r.key);
    expect(rows.sort()).toEqual([`quays:${a.id}`, `quays:${b.id}`].sort());
  });

  it("a deal held and then dealt to nobody (everyone past the day's hands) gives the 20 minutes back", async () => {
    const [a, b] = await room(2);
    const vn = dayOf(await now(a.table));
    for (const p of [a, b]) await env.DB.prepare("INSERT INTO table_hands (account_id, day, hands) VALUES (?, ?, ?)").bind(p.id, vn, TABLE_LIMITS.handsPerAccountDay).run();
    a.send(START);
    await until(() => a.closedWith !== null && b.closedWith !== null, "both are closed out");
    expect([a.closedWith, b.closedWith]).toEqual([CLOSE_DAILY_HANDS, CLOSE_DAILY_HANDS]);
    await internals(a.table, (t: any) => t.exclusive(() => t.bill(true), () => undefined));
    expect([(await share(a.id))!.count, (await share(b.id))!.count, await holds()]).toEqual([0, 0, []]);
  });

  it("turns at 00:00 UTC, like the line: a share spent a minute before does not count 30 seconds after, on the same Vietnam day", async () => {
    const [a, b] = await room(2);
    const t0 = await now(a.table);
    const midnight = (Math.floor(t0 / DAY_MS) + 1) * DAY_MS;
    expect(dayOf(midnight - 60_000)).toBe(dayOf(midnight + 30_000));
    await skew(a.table, midnight + 30_000 - t0);
    await setShare(b.id, shareWindow(midnight - 60_000), SHARE);
    await deal(a, START);
    expect([b.closedWith, await share(b.id)]).toEqual([null, { window: (utcDayOf(midnight) * DAY_MS) / 3_600_000, count: GAME }]);
  });

  it("the shared line still closes the whole table with 4006 when it is spent", async () => {
    const [a, b] = await room(2);
    const day = utcDayOf(await now(a.table));
    await env.DB.prepare("INSERT INTO table_writes (day, quays_ms) VALUES (?, ?)").bind(day, TABLE_LIMITS.quaysAwakeMsDay).run();
    a.send(START);
    await until(() => a.closedWith !== null && b.closedWith !== null, "both are closed out");
    expect([a.closedWith, b.closedWith, await share(a.id), await share(b.id)]).toEqual([CLOSE_TABLES_FULL, CLOSE_TABLES_FULL, null, null]);
  });

  it("card tables' statements are as they were: no share in their deal, their charges or their bills", () => {
    const d = { day: 5, utc: 7, hold: "p-X:1:1", keys: ["a", "ip:x"], now: 10_000_000, cost: 4, mine: { writes: 0, rows: 0 }, budgets: { d1Rows: 100, writes: 200, requestsStop: 300 } };
    expect(statements((db) => reserve(db, d)).some(([sql]) => sql.includes("rate_limits"))).toBe(false);
    expect(statements((db) => charge(db, [], [{ keys: ["a", "ip:x"], hands: 2, day: 5 }]))).toEqual([
      [CARD_CHARGE, [2, "a", 5]],
      [CARD_CHARGE, [2, "ip:x", 5]],
    ]);
    const quays = statements((db) => charge(db, [], [{ keys: ["a", "ip:x"], hands: 0, day: 5, awakeMs: -900, window: 24 }]));
    expect(quays).toEqual([["UPDATE rate_limits SET count = MAX(0, count + ?) WHERE key = ? AND window_start = ?", [-900, "quays:a", 24]]]);
  });
});
