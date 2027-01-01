import { describe, expect, it } from "vitest";
import { TABLE_LIMITS } from "../src/limits/budgets";
import { AWAKE_HOLD, charge, reserve, shareKey, tally } from "../src/limits/tables";
import { ACCOUNT_LIMITS, CLOCK } from "../src/tables/config";

const LINE = TABLE_LIMITS.quaysAwakeMsDay;
const GAME = CLOCK.handMax;
const SHARE = TABLE_LIMITS.quaysAwakeMsPerAccountDay;

const CARD_BILL =
  "INSERT INTO table_writes (day, writes, d1_rows, requests) VALUES (?, ?, ?, ?) ON CONFLICT(day) DO UPDATE SET writes = writes + excluded.writes, d1_rows = d1_rows + excluded.d1_rows, requests = requests + excluded.requests RETURNING day, writes, requests";
const AWAKE_BILL =
  "INSERT INTO table_writes (day, writes, d1_rows, requests, quays_ms) VALUES (?, ?, ?, ?, ?) ON CONFLICT(day) DO UPDATE SET writes = writes + excluded.writes, d1_rows = d1_rows + excluded.d1_rows, requests = requests + excluded.requests, quays_ms = quays_ms + excluded.quays_ms RETURNING day, writes, requests";
const CARD_DEAL =
  "UPDATE table_writes SET hands = hands + 1, d1_rows = d1_rows + ? WHERE day = ? AND d1_rows - ? + ? <= ? AND writes - ? + ? * (SELECT COUNT(*) FROM table_holds WHERE at > ?) + ? <= ? AND NOT EXISTS (SELECT 1 FROM table_holds WHERE ref = ?) AND requests < ?";
const AWAKE_ROOM = " AND quays_ms + ? * (1 + (SELECT COUNT(*) FROM table_holds WHERE at > ? AND instr(ref, ?) = 1)) <= ?";
const RELEASE = "DELETE FROM table_holds WHERE ref = ?";
const CARD_CHARGE = "UPDATE table_hands SET hands = hands + ? WHERE account_id = ? AND day = ?";
const GIVE_BACK = "UPDATE rate_limits SET count = MAX(0, count + ?) WHERE key = ? AND window_start = ? AND EXISTS (SELECT 1 FROM table_holds WHERE ref = ?)";

function statements(build: (db: D1Database) => unknown): [string, unknown[]][] {
  const out: [string, unknown[]][] = [];
  build({ prepare: (sql: string) => ({ bind: (...values: unknown[]) => out.push([sql, values]) }) } as unknown as D1Database);
  return out;
}

describe("the awake time of metered games: the day's line, each account's share and the statements that carry them", () => {
  it("the line is 80% of the game's 3,000 GB-s of the free plan's 13,000, at 128 MB an object awake: 15 games of the longest length", () => {
    expect((LINE * 128) / 1_000_000).toBe((3_000 * 8) / 10);
    expect(Math.floor(LINE / GAME)).toBe(15);
    expect(TABLE_LIMITS.holdLastsMs).toBeGreaterThan(GAME);
  });

  it("is a quarter of the line, with room for a game at each of the tables one account may sit at", () => {
    expect(SHARE * 4).toBe(TABLE_LIMITS.quaysAwakeMsDay);
    expect(ACCOUNT_LIMITS.tables * GAME).toBeLessThanOrEqual(SHARE);
  });

  it("card tables send the statements they always did; only a metered deal and bill carry the awake time", () => {
    expect(statements((db) => tally(db, 7, 3, 2, 1))).toEqual([[CARD_BILL, [7, 3, 2, 1]]]);
    expect(statements((db) => tally(db, 7, 3, 2, 1, 0))).toEqual([[CARD_BILL, [7, 3, 2, 1]]]);
    expect(statements((db) => tally(db, 7, 3, 2, 1, 900))).toEqual([[AWAKE_BILL, [7, 3, 2, 1, 900]]]);
    const d = { day: 5, utc: 7, hold: "r-X:1:1", keys: ["a"], now: 10_000_000, cost: 3, mine: { writes: 4, rows: 2 }, budgets: { d1Rows: 100, writes: 200, requestsStop: 300, addressShare: 400 } };
    const binds = [3, 7, 2, 4, 100, 4, TABLE_LIMITS.writesPerHand, 10_000_000 - TABLE_LIMITS.holdLastsMs, TABLE_LIMITS.writesPerHand, 200, "r-X:1:1", 300];
    expect(statements((db) => reserve(db, d))[1]).toEqual([CARD_DEAL, binds]);
    const metered = statements((db) => reserve(db, { ...d, awakeMs: GAME }));
    expect([metered[1][0].startsWith(CARD_DEAL + AWAKE_ROOM), metered[1][1].slice(0, binds.length + 4)]).toEqual([true, [...binds, GAME, 10_000_000 - TABLE_LIMITS.holdLastsMs, AWAKE_HOLD, LINE]]);
    const card = statements((db) => reserve(db, d)).map(([sql]) => sql);
    expect(metered.map(([sql]) => sql).filter((sql) => !sql.startsWith("INSERT INTO rate_limits") && !sql.startsWith("SELECT key FROM rate_limits")).map((sql) => (sql.startsWith(CARD_DEAL) ? CARD_DEAL : sql))).toEqual(card);
  });

  it("card tables' statements are as they were: no share in their deal, and a bill's releases then charges; a give-back comes before its hold's release", () => {
    const d = { day: 5, utc: 7, hold: "p-X:1:1", keys: ["a", "ip:x"], now: 10_000_000, cost: 4, mine: { writes: 0, rows: 0 }, budgets: { d1Rows: 100, writes: 200, requestsStop: 300, addressShare: 400 } };
    expect(statements((db) => reserve(db, d)).some(([sql]) => sql.includes("rate_limits"))).toBe(false);
    expect(statements((db) => reserve(db, { ...d, players: [{ account: "a", ip: "x", requests: 50 }] })).some(([sql]) => sql.includes("rate_limits"))).toBe(false);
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
