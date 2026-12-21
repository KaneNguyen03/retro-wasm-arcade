import { ARENA_HASH_EVERY, ARENA_ROUND_AWAKE_MS, ARENA_ROUND_OTHER_REQUESTS, ARENA_SEAT_MESSAGES, DAY_MS } from "../gen/proto";
import { utcDayOf } from "../shared/time";
import { TABLE_LIMITS } from "./budgets";
import { shareWindow } from "./tables";

const SHARE_UPSERT =
  "ON CONFLICT(key) DO UPDATE SET count = CASE WHEN window_start = excluded.window_start THEN count + excluded.count WHEN window_start < excluded.window_start THEN excluded.count ELSE count END, window_start = MAX(window_start, excluded.window_start)";

/** What a bomb arena round opened with `seats` people holds of the day's meter: each seat's cap on messages and the round's other requests, and the longest a round keeps its room awake. */
export function roundHold(seats: number): { requests: number; awakeMs: number } {
  return { requests: seats * ARENA_SEAT_MESSAGES + ARENA_ROUND_OTHER_REQUESTS, awakeMs: ARENA_ROUND_AWAKE_MS };
}

/** The D1 rows `open`'s batch writes for a round of `seats` people, as D1 counts them: the day's row, the hold, the round and its index by the hold, and each person's share. */
export function openRows(seats: number): number {
  return seats + 4;
}

/**
 * A round's hold on the bomb arena's meter, for `open`'s one batch: the
 * day's row takes the round's most (`roundHold`) and the batch's rows only
 * when the day has room for them (`budgets.arenaRequests`,
 * `budgets.arenaAwakeMs`, `budgets.d1Rows`), the round can end
 * before the UTC day does (its most is the day's own), each of `accounts`
 * has room for it in their share (`TABLE_LIMITS.arenaRequestsPerAccountDay`),
 * and the caller's own condition `when` holds. Then the hold `ref` is
 * written, and each account's share takes the round. `ref` must be new: the
 * statements after the first two act only when it is there. `full` lists
 * the shares with no room.
 */
export function holdRound(
  db: D1Database,
  o: { now: number; ref: string; accounts: string[]; budgets: { arenaRequests: number; arenaAwakeMs: number; d1Rows: number }; when: { sql: string; binds: (string | number)[] } },
): { statements: D1PreparedStatement[]; full: D1PreparedStatement } {
  const { requests, awakeMs } = roundHold(o.accounts.length);
  const [day, window, rows] = [utcDayOf(o.now), shareWindow(o.now), openRows(o.accounts.length)];
  const shares = o.accounts.map((a) => `arena:${a}`);
  const full = `SELECT key FROM rate_limits WHERE key IN (${shares.map(() => "?").join(", ")}) AND window_start = ? AND count + ? > ?`;
  const fullBinds = [...shares, window, requests, TABLE_LIMITS.arenaRequestsPerAccountDay];
  return {
    statements: [
      db.prepare("INSERT OR IGNORE INTO table_writes (day, writes, hands, d1_rows) VALUES (?, 0, 0, 1)").bind(day),
      db
        .prepare(
          `UPDATE table_writes SET arena_requests = arena_requests + ?, arena_ms = arena_ms + ?, d1_rows = d1_rows + ? WHERE day = ? AND arena_requests + ? <= ? AND arena_ms + ? <= ? AND d1_rows + ? <= ? AND ? < ? AND NOT EXISTS (${full}) AND ${o.when.sql}`,
        )
        .bind(requests, awakeMs, rows, day, requests, o.budgets.arenaRequests, awakeMs, o.budgets.arenaAwakeMs, rows, o.budgets.d1Rows, o.now + awakeMs, (day + 1) * DAY_MS, ...fullBinds, ...o.when.binds),
      db.prepare("INSERT INTO arena_holds (ref, day, requests, awake_ms, seats) SELECT ?, ?, ?, ?, ? WHERE changes() > 0").bind(o.ref, day, requests, awakeMs, o.accounts.length),
      ...shares.map((key) =>
        db
          .prepare(
            `INSERT INTO rate_limits (key, window_start, count) SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM arena_holds WHERE ref = ?) ${SHARE_UPSERT}`,
          )
          .bind(key, window, requests, o.ref),
      ),
    ],
    full: db.prepare(full).bind(...fullBinds),
  };
}

/**
 * The give-back of a round's hold, for a batch of its own after the round's
 * credit, so that no fault here undoes or blocks points. The day the hold
 * was counted on (`arena_holds.day`, whatever the day is now) and the share
 * of each of `accounts` lose what the round did not use, and the hold goes.
 * `used` is the room's own count of the requests it took. It is charged as
 * a whole number, no lower than the floor (each seat's hash reports over
 * `ticks`, and the round's other requests) and no higher than the hold, so
 * what is given back is from 0 to the hold less that floor. Every statement
 * acts only while the hold is there, so it happens once: each reads the
 * hold's day from it, and the hold goes last. The awake time stays held.
 * `rows`: the D1 rows the statements write at most, for the caller's tally
 * (the day's row, each share, the hold).
 */
export function giveBack(db: D1Database, o: { ref: string; accounts: string[]; used: number; ticks: number }): { statements: D1PreparedStatement[]; rows: number } {
  const unused = "(SELECT requests - MIN(requests, MAX(seats * ?2 + ?3, CAST(?4 AS INTEGER) + (?4 > CAST(?4 AS INTEGER)))) FROM arena_holds WHERE ref = ?1)";
  const day = "(SELECT day FROM arena_holds WHERE ref = ?1)";
  const binds = [o.ref, Math.floor(o.ticks / ARENA_HASH_EVERY), ARENA_ROUND_OTHER_REQUESTS, o.used];
  return {
    statements: [
      db.prepare(`UPDATE table_writes SET arena_requests = MAX(0, arena_requests - ${unused}) WHERE day = ${day}`).bind(...binds),
      ...o.accounts.map((a) => db.prepare(`UPDATE rate_limits SET count = MAX(0, count - ${unused}) WHERE key = ?5 AND window_start = ${day} * 24`).bind(...binds, `arena:${a}`)),
      db.prepare("DELETE FROM arena_holds WHERE ref = ?").bind(o.ref),
    ],
    rows: o.accounts.length + 2,
  };
}

/** The daily clean-up of the arena's holds: one whose day's row is gone can give nothing back. */
export function cleanupHolds(db: D1Database, now: number): D1PreparedStatement {
  return db.prepare("DELETE FROM arena_holds WHERE day < ?").bind(utcDayOf(now) - 1);
}
