import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { CLOSE_DAILY_HANDS, CLOSE_TABLES_FULL, DAY_MS, TABLE_JOIN_PATH, TABLE_RESUME_PATH } from "../src/gen/proto";
import { TABLE_LIMITS } from "../src/limits/budgets";
import { charge, reserve, shareKey, shareWindow } from "../src/limits/tables";
import { dayOf, utcDayOf } from "../src/shared/time";
import { ACCOUNT_LIMITS, CLOCK } from "../src/tables/config";
import { call, NOW } from "./helpers";
import { clock, internals, rekeyed, snapshot, vars } from "./seams";
import { deal, plainDeals, Player, skew, until } from "./tables-helpers";

const GAME = CLOCK.handMax;
const SHARE = TABLE_LIMITS.quaysAwakeMsPerAccountDay;
const START = { t: "start" } as const;
const ROOMS = "/v1/tables/rooms";
const QUAYS = { game: "lantern_quays" };
const RELEASE = "DELETE FROM table_holds WHERE ref = ?";
const CARD_CHARGE = "UPDATE table_hands SET hands = hands + ? WHERE account_id = ? AND day = ?";
const GIVE_BACK = "UPDATE rate_limits SET count = MAX(0, count + ?) WHERE key = ? AND window_start = ? AND EXISTS (SELECT 1 FROM table_holds WHERE ref = ?)";
const TIMES: [string, number | undefined][] = [
  ["at the tests' own time of day", undefined],
  ["two minutes before 00:00 UTC", 120_000],
];

async function room(people: number): Promise<Player[]> {
  const host = await Player.make({ aged: true });
  expect((await host.join(ROOMS, { ...QUAYS, room: "standard" })).status).toBe(200);
  await plainDeals(host.table);
  const code = (await host.latest()).code;
  const all = [host];
  for (let i = 1; i < people; i++) {
    const p = await Player.make({ aged: true });
    expect((await p.join(TABLE_JOIN_PATH, { code, ...QUAYS })).status).toBe(200);
    all.push(p);
  }
  return all;
}

async function held(table: string, beforeMidnight?: number): Promise<number> {
  return clock(table, (c) => {
    const at = beforeMidnight === undefined ? c.now() : (Math.floor(c.now() / DAY_MS) + 1) * DAY_MS - beforeMidnight;
    c.hold(at - c.skew);
    return at;
  });
}

async function share(account: string): Promise<{ window: number; count: number } | null> {
  return env.DB.prepare("SELECT window_start AS window, count FROM rate_limits WHERE key = ?").bind(shareKey(account)).first<{ window: number; count: number }>();
}

async function setShare(account: string, window: number, count: number): Promise<void> {
  await env.DB.prepare("INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET window_start = excluded.window_start, count = excluded.count").bind(shareKey(account), window, count).run();
}

async function pastHands(account: string, at: number): Promise<void> {
  await env.DB.prepare("INSERT INTO table_hands (account_id, day, hands) VALUES (?, ?, ?) ON CONFLICT(account_id, day) DO UPDATE SET hands = excluded.hands").bind(account, dayOf(at), TABLE_LIMITS.handsPerAccountDay).run();
}

async function holds(): Promise<string[]> {
  return (await env.DB.prepare("SELECT ref FROM table_holds").all<{ ref: string }>()).results.map((r) => r.ref);
}

async function recorded(): Promise<number> {
  return (await env.DB.prepare("SELECT COALESCE(SUM(quays_ms), 0) AS ms FROM table_writes").first<{ ms: number }>())!.ms;
}

const bill = (table: string) => internals(table, (t: any) => t.exclusive(() => t.bill(true), () => undefined));

async function batchesOf(table: string, lose?: { answers: number }): Promise<[string, unknown[]][][]> {
  const out: [string, unknown[]][][] = [];
  await vars(table, (e) => {
    const db: D1Database = e.DB;
    const told = new WeakMap<object, [string, unknown[]]>();
    const prepare = (query: string) => {
      const statement = db.prepare(query);
      const bind = statement.bind.bind(statement);
      statement.bind = (...values: unknown[]) => {
        const bound = bind(...values);
        told.set(bound, [query, values]);
        return bound;
      };
      told.set(statement, [query, []]);
      return statement;
    };
    const batch = async (list: D1PreparedStatement[]) => {
      const sent = list.map((s) => told.get(s) ?? ["", []]) as [string, unknown[]][];
      out.push(sent);
      const answer = await db.batch(list);
      if (lose && lose.answers > 0 && sent.some(([sql]) => sql === GIVE_BACK)) {
        lose.answers -= 1;
        throw new Error("D1_ERROR: the answer was lost (test)");
      }
      return answer;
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
  await env.DB.batch([env.DB.prepare("DELETE FROM table_writes"), env.DB.prepare("DELETE FROM table_holds"), env.DB.prepare("DELETE FROM table_hands"), env.DB.prepare("DELETE FROM rate_limits WHERE key LIKE ?").bind(shareKey("") + "%")]);
});

describe("Lantern Quays: each account's share of the day's awake time", () => {
  it("is a quarter of the line, with room for a game at each of the tables one account may sit at", () => {
    expect(SHARE * 4).toBe(TABLE_LIMITS.quaysAwakeMsDay);
    expect(ACCOUNT_LIMITS.tables * GAME).toBeLessThanOrEqual(SHARE);
  });

  it.each(TIMES)("a player past it is closed alone and that room does not let them back in that day; the others keep their seats and the host, nothing is dealt, and the next start deals to them (%s)", async (_, beforeMidnight) => {
    const [a, b, c] = await room(3);
    const code = (await a.latest()).code;
    const at = await held(a.table, beforeMidnight);
    await setShare(b.id, shareWindow(at), SHARE - GAME + 1);
    const spare = await call("POST", TABLE_JOIN_PATH, { key: b.key, body: { code, ...QUAYS }, now: NOW });
    expect(spare.status).toBe(200);
    a.send(START);
    await until(() => b.closedWith !== null, "the player past the share is closed");
    expect([a.closedWith, b.closedWith, c.closedWith]).toEqual([null, CLOSE_DAILY_HANDS, null]);
    const waiting = { phase: "waiting", hand: null, host: a.id, seats: [a.id, null, c.id, null] };
    const room3 = () => snapshot(a.table, (v) => ({ phase: v.state!.phase, hand: v.state!.hand, host: v.state!.host, seats: v.state!.seats.map((x) => x.account) }));
    expect(await room3()).toEqual(waiting);
    expect([await holds(), await share(a.id), await share(c.id), (await share(b.id))!.count]).toEqual([[], null, null, SHARE - GAME + 1]);

    const back = await b.join(TABLE_JOIN_PATH, { code, ...QUAYS });
    expect([back.status, back.data.error]).toEqual([429, "daily_hands"]);
    const resume = await b.join(TABLE_RESUME_PATH, { table: a.table });
    expect([resume.status, resume.data.error]).toEqual([404, "not_seated"]);
    await expect(b.connect(spare.data.ticket)).rejects.toThrow(/socket: 403/);
    expect(await room3()).toEqual(waiting);

    await deal(a, START);
    expect(await snapshot(a.table, (v) => [v.state!.phase, v.state!.hand!.seated])).toEqual(["playing", 0b101]);
    expect([(await share(a.id))!.count, (await share(c.id))!.count, (await share(b.id))!.count]).toEqual([GAME, GAME, SHARE - GAME + 1]);
  });

  it("when everyone at the start is past the share, the room still remembers them all", async () => {
    const [a, b] = await room(2);
    const code = (await a.latest()).code;
    const at = await held(a.table);
    for (const p of [a, b]) await setShare(p.id, shareWindow(at), SHARE);
    a.send(START);
    await until(() => a.closedWith !== null && b.closedWith !== null, "both are closed");
    expect([a.closedWith, b.closedWith]).toEqual([CLOSE_DAILY_HANDS, CLOSE_DAILY_HANDS]);
    for (const p of [a, b]) expect((await p.join(TABLE_JOIN_PATH, { code, ...QUAYS })).data.error).toBe("daily_hands");
  });

  it("a player closed for the share may join again once the UTC day has turned", async () => {
    const [a, b] = await room(3);
    const code = (await a.latest()).code;
    const at = await held(a.table, 120_000);
    await setShare(b.id, shareWindow(at), SHARE);
    a.send(START);
    await until(() => b.closedWith !== null, "the player past the share is closed");
    expect((await b.join(TABLE_JOIN_PATH, { code, ...QUAYS })).status).toBe(429);
    await skew(a.table, 180_000);
    const back = await call("POST", TABLE_JOIN_PATH, { key: b.key, body: { code, ...QUAYS }, now: at + 180_000 });
    expect(back.status).toBe(200);
    await b.connect(back.data.ticket);
  });

  it("one millisecond lower, the player is dealt in", async () => {
    const [a, b] = await room(2);
    await setShare(b.id, shareWindow(await held(a.table)), SHARE - GAME);
    await deal(a, START);
    expect([b.closedWith, await snapshot(a.table, (v) => v.state!.phase), (await share(b.id))!.count]).toEqual([null, "playing", SHARE]);
  });

  it.each(TIMES)("a deal holds 20 minutes on each player; the game's end gives back what it did not use, before the hold goes, in a bill that counts its own statements; addresses get no share (%s)", async (_, beforeMidnight) => {
    const players = await room(2);
    const [a, b] = players;
    const at = await held(a.table, beforeMidnight);
    await deal(a, START);
    expect([(await share(a.id))!.count, (await share(b.id))!.count]).toEqual([GAME, GAME]);
    const batches = await batchesOf(a.table);
    await playOut(players, 5_000);
    expect(utcDayOf(await snapshot(a.table, (v) => v.now)) - utcDayOf(at)).toBe(beforeMidnight === undefined ? 0 : 1);
    const used = await recorded();
    expect(used).toBeGreaterThan(0);
    expect([(await share(a.id))!.count, (await share(b.id))!.count]).toEqual([used, used]);
    const end = batches.filter((batch) => batch.some(([sql]) => sql === GIVE_BACK));
    expect(end).toHaveLength(1);
    const order = end[0].map(([sql]) => sql);
    expect(order.lastIndexOf(GIVE_BACK)).toBeLessThan(order.indexOf(RELEASE));
    const today = end[0].find(([sql]) => sql.includes("quays_ms = quays_ms + excluded.quays_ms"))!;
    const earlier = batches.slice(0, batches.indexOf(end[0]));
    const lastBill = earlier.map((batch) => batch.some(([sql]) => sql.startsWith("INSERT INTO table_writes"))).lastIndexOf(true);
    const takes = earlier.slice(lastBill + 1).flat().filter(([sql]) => sql.startsWith("INSERT INTO table_hands (account_id, day, hands, requests) SELECT ?, ?, 0, ?")).length;
    expect(today[1][2]).toBe(end[0].length + takes);
    const rows = (await env.DB.prepare("SELECT key FROM rate_limits WHERE key LIKE ?").bind(shareKey("") + "%").all<{ key: string }>()).results.map((r) => r.key);
    expect(rows.sort()).toEqual([shareKey(a.id), shareKey(b.id)].sort());
  });

  it("a bill whose answer is lost and that is sent again gives back once", async () => {
    const players = await room(2);
    const [a, b] = players;
    await held(a.table);
    await deal(a, START);
    const lose = { answers: 1 };
    const batches = await batchesOf(a.table, lose);
    await playOut(players, 5_000);
    expect(lose.answers).toBe(0);
    await bill(a.table);
    expect(batches.filter((batch) => batch.some(([sql]) => sql === GIVE_BACK))).toHaveLength(2);
    const played = (await recorded()) / 2;
    expect(played).toBeGreaterThan(0);
    expect([(await share(a.id))!.count, (await share(b.id))!.count, await holds()]).toEqual([played, played, []]);
  });

  it("a player past the day's hands at a deal that goes on holds no time, and the game's end leaves their share alone", async () => {
    const [a, b, c] = await room(3);
    const at = await held(a.table);
    await pastHands(b.id, at);
    await setShare(b.id, shareWindow(at), 500_000);
    await deal(a, START);
    await until(() => b.closedWith !== null, "the player past the day's hands is closed");
    expect([a.closedWith, b.closedWith, c.closedWith]).toEqual([null, CLOSE_DAILY_HANDS, null]);
    expect(await snapshot(a.table, (v) => [v.state!.phase, v.state!.hand!.seated])).toEqual(["playing", 0b101]);
    expect([(await share(a.id))!.count, (await share(b.id))!.count, (await share(c.id))!.count]).toEqual([GAME, 500_000, GAME]);
    await playOut([a, c], 5_000);
    const used = await recorded();
    expect([(await share(a.id))!.count, (await share(b.id))!.count, (await share(c.id))!.count]).toEqual([used, 500_000, used]);
  });

  it("a deal held and then dealt to nobody gives the 20 minutes back to the player it held them for", async () => {
    const [a, b] = await room(2);
    await pastHands(b.id, await held(a.table));
    a.send(START);
    await until(() => b.closedWith !== null, "the player past the day's hands is closed");
    await bill(a.table);
    expect([a.closedWith, await snapshot(a.table, (v) => v.state!.phase), (await share(a.id))!.count, await share(b.id), await holds()]).toEqual([null, "waiting", 0, null, []]);
  });

  it("turns at 00:00 UTC, like the line: a share spent a minute before does not count 30 seconds after, on the same Vietnam day", async () => {
    const [a, b] = await room(2);
    const before = await held(a.table, 60_000);
    const midnight = before + 60_000;
    expect(dayOf(before)).toBe(dayOf(midnight + 30_000));
    await setShare(b.id, shareWindow(before), SHARE);
    await skew(a.table, 90_000);
    await rekeyed(a.table);
    await deal(a, START);
    expect([b.closedWith, await share(b.id)]).toEqual([null, { window: (utcDayOf(midnight) * DAY_MS) / 3_600_000, count: GAME }]);
  });

  it("the shared line still closes the whole table with 4006 when it is spent, and holds no share", async () => {
    const [a, b] = await room(2);
    const day = utcDayOf(await held(a.table));
    await env.DB.prepare("INSERT INTO table_writes (day, quays_ms) VALUES (?, ?)").bind(day, TABLE_LIMITS.quaysAwakeMsDay).run();
    a.send(START);
    await until(() => a.closedWith !== null && b.closedWith !== null, "both are closed out");
    expect([a.closedWith, b.closedWith, await share(a.id), await share(b.id)]).toEqual([CLOSE_TABLES_FULL, CLOSE_TABLES_FULL, null, null]);
    const again = await b.join(TABLE_JOIN_PATH, { code: (await snapshot(a.table, (v) => v.state!.code))!, ...QUAYS });
    expect(again.status).toBe(200);
  });

  it("card tables' statements are as they were: no share in their deal, and a bill's releases then charges; a give-back comes before its hold's release", () => {
    const d = { day: 5, utc: 7, hold: "p-X:1:1", keys: ["a", "ip:x"], now: 10_000_000, cost: 4, mine: { writes: 0, rows: 0 }, budgets: { d1Rows: 100, writes: 200, requestsStop: 300 } };
    expect(statements((db) => reserve(db, d)).some(([sql]) => sql.includes("rate_limits"))).toBe(false);
    expect(statements((db) => reserve(db, { ...d, players: [{ account: "a", ip: "x" }] })).some(([sql]) => sql.includes("rate_limits"))).toBe(false);
    expect(statements((db) => charge(db, ["h"], [{ keys: ["a", "ip:x"], hands: 2, day: 5 }]))).toEqual([
      [RELEASE, ["h"]],
      [CARD_CHARGE, [2, "a", 5]],
      [CARD_CHARGE, [2, "ip:x", 5]],
    ]);
    expect(statements((db) => charge(db, ["h"], [{ keys: ["a", "ip:x"], hands: 1, day: 5, awakeMs: -900, window: 24, hold: "h", accounts: ["a"] }]))).toEqual([
      [GIVE_BACK, [-900, shareKey("a"), 24, "h"]],
      [RELEASE, ["h"]],
      [CARD_CHARGE, [1, "a", 5]],
      [CARD_CHARGE, [1, "ip:x", 5]],
    ]);
    expect(statements((db) => charge(db, ["h"], [{ keys: [], hands: 0, day: 5, awakeMs: -900, window: 24, hold: "h", accounts: ["a", "b"] }])).map(([sql]) => sql)).toEqual([GIVE_BACK, GIVE_BACK, RELEASE]);
  });
});
