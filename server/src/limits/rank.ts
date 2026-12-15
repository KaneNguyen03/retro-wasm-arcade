import type { Env } from "../index";
import { LIMITS } from "../shared/config";

export function rankBudget(env: Env): { perAccount: number; meterFrom: number; fromList: boolean } {
  const test = env.RANK_BUDGET_TEST;
  if (test !== undefined && /^\d+$/.test(test)) return { perAccount: Number(test), meterFrom: 0, fromList: false };
  return { perAccount: LIMITS.rankCountsPerAccountHour, meterFrom: LIMITS.rankMeterRows, fromList: true };
}

/** The board's condition on the player's weekly row: SQL text only `board/leaderboard.ts` makes, once, from a constant. */
declare const freshBrand: unique symbol;
export type FreshCondition = string & { readonly [freshBrand]: true };

/** `fresh` is read in this statement so the check and the reservation are one; it may use ?7 (the hour), ?9 (the week), ?10 (the account) and ?11 (the account's budget). */
export function reserveRank(db: D1Database, day: number, tables: number, address: string, hour: number, week: number, account: string, perAccount: number, fresh: FreshCondition): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO table_writes (day, rank_rows, d1_rows, rank_writes)
       SELECT ?1, ?2, ?3, ?3
       WHERE ?2 <= ?4 AND ?3 <= ?5 AND ?3 <= ?12
         AND COALESCE((SELECT count FROM rate_limits WHERE key = ?6 AND window_start >= ?7), 0) < ?8
         AND ${fresh}
       ON CONFLICT(day) DO UPDATE SET rank_rows = rank_rows + ?2, d1_rows = d1_rows + ?3, rank_writes = rank_writes + ?3
         WHERE rank_rows + ?2 <= ?4 AND d1_rows + ?3 <= ?5 AND rank_writes + ?3 <= ?12
       RETURNING day`,
    )
    .bind(day, LIMITS.rankReserveRows, LIMITS.rankBudgetWrites, LIMITS.rankRowsDay, tables, address, hour, LIMITS.rankCountsPerIpHour, week, account, perAccount, Math.floor(tables * LIMITS.rankWritesShare));
}

export function countRankAddress(db: D1Database, address: string, hour: number): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO rate_limits (key, window_start, count) SELECT ?1, ?2, 1 WHERE changes() = 1
       ON CONFLICT(key) DO UPDATE SET count = CASE WHEN window_start >= excluded.window_start THEN count + 1 ELSE 1 END, window_start = MAX(window_start, excluded.window_start)
       RETURNING window_start`,
    )
    .bind(address, hour);
}

export function settleRank(db: D1Database, day: number, read: number, metered: boolean): D1PreparedStatement {
  return db.prepare("UPDATE table_writes SET rank_rows = rank_rows + ?2, d1_rows = d1_rows - ?3, rank_writes = rank_writes - ?3 WHERE day = ?1").bind(day, read - LIMITS.rankReserveRows, metered ? 1 : 0);
}

export function uncountRankAddress(db: D1Database, address: string, hour: number): D1PreparedStatement {
  return db.prepare("UPDATE rate_limits SET count = MAX(0, count - 1) WHERE key = ?1 AND window_start = ?2").bind(address, hour);
}
