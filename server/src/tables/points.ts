import { DAILY_POINTS, DAY_MS } from "../gen/proto";
import { dayOf, utcDayOf, weekOf } from "../time";

/** What one hand earned, waiting to be banked. */
export interface Credit {
  /** The hand's key (`HandState.key`): random, made at the deal. */
  key: string;
  /** The game's id (proto GAME_IDS). */
  game: string;
  /** When the hand was dealt. */
  at: number;
  /** The seats that earned, before the daily cap. */
  seats: { seat: number; account: string; earned: number }[];
}

/** Credits one batch banks at most. */
export const CREDITS_PER_BATCH = 3;
/** D1 rows one seat's credit writes: its `hand_points` row, the account, the week's row and its board index. */
export const CREDIT_ROWS = 4;
/** A credit for a hand dealt longer ago than this is never banked: its rows may be gone (`HAND_POINTS_KEPT_MS`). */
export const CREDIT_LASTS_MS = 7 * DAY_MS;
/** How long the daily clean-up keeps `hand_points` rows, from their hand's deal. */
export const HAND_POINTS_KEPT_MS = 8 * DAY_MS;

const BANKED = "(SELECT points FROM hand_points WHERE hand = ?1 AND account_id = ?2)";

/**
 * Banks `credits` (at most `CREDITS_PER_BATCH`) in one D1 batch, all or
 * nothing. Per seat: its `hand_points` row, with the daily cap applied from
 * the account's row as it is then, unless that row already counts a later
 * day (a bank is never written over a newer day's points); the account and
 * the week, only when that row is new and banked anything (`changes()`, as
 * the deal's counters in ./table.ts). Then the rows it wrote, counted in the
 * tables' D1 tally. Returns what each hand banked, by account, as D1 holds
 * it: an account missing there was not banked.
 */
export async function bank(db: D1Database, credits: Credit[], now: number): Promise<Map<string, Map<string, number>>> {
  if (credits.length > CREDITS_PER_BATCH) throw new Error(`at most ${CREDITS_PER_BATCH} credits a batch`);
  const today = dayOf(now);
  const writes = credits.flatMap((c) =>
    c.seats.flatMap((s) => [
      db
        .prepare(
          `INSERT INTO hand_points (hand, account_id, game, at, earned, points)
           SELECT ?1, ?2, ?3, ?4, ?5, MIN(?5, MAX(0, ?7 - CASE WHEN day = ?6 THEN day_points ELSE 0 END)) FROM accounts WHERE id = ?2 AND day <= ?6
           ON CONFLICT(hand, account_id) DO NOTHING`,
        )
        .bind(c.key, s.account, c.game, c.at, s.earned, today, DAILY_POINTS),
      db
        .prepare(
          `UPDATE accounts SET total = total + ${BANKED}, day_points = CASE WHEN day = ?3 THEN day_points ELSE 0 END + ${BANKED}, day = ?3
           WHERE id = ?2 AND changes() = 1 AND ${BANKED} > 0`,
        )
        .bind(c.key, s.account, today),
      db
        .prepare(
          `INSERT INTO weekly (week, account_id, points, reached_at)
           SELECT ?3, ?2, points, ?4 FROM hand_points WHERE hand = ?1 AND account_id = ?2 AND changes() = 1
           ON CONFLICT(week, account_id) DO UPDATE SET points = points + excluded.points, reached_at = excluded.reached_at`,
        )
        .bind(c.key, s.account, weekOf(now), now),
    ]),
  );
  const reads = credits.map((c) => db.prepare("SELECT account_id, points FROM hand_points WHERE hand = ?").bind(c.key));
  const rows = credits.reduce((n, c) => n + CREDIT_ROWS * c.seats.length, 1);
  const tally = db
    .prepare("INSERT INTO table_writes (day, d1_rows) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET d1_rows = d1_rows + excluded.d1_rows")
    .bind(utcDayOf(now), rows);
  const results = await db.batch([...writes, ...reads, tally]);
  return new Map(
    credits.map((c, i) => {
      const got = results[writes.length + i].results as { account_id: string; points: number }[];
      return [c.key, new Map(got.map((r) => [r.account_id, r.points]))];
    }),
  );
}
