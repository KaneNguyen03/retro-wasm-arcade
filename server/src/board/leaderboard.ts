import type { Deps, Env } from "../index";
import { authed } from "../auth/api";
import { BOARD_RANK_CAP } from "../gen/proto";
import type { FreshCondition } from "../limits/api";
import { countRankAddress, ipHashOf, limitReads, rankBudget, reserveRank, settleRank, uncountRankAddress } from "../limits/api";
import { HOUR_MS, LIMITS } from "../shared/config";
import { json } from "../shared/http";
import { tableBudgets } from "../tables/config";
import { utcDayOf, weekOf, weekStart } from "../time";

let boardGen = 0;

export function invalidate(): void {
  boardGen += 1;
}

export function weeklyCredit(db: D1Database, ticket: string, account: string, week: number, now: number): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO weekly (week, account_id, points, reached_at)
       SELECT ?3, ?2, points, ?4 FROM tickets WHERE id = ?1 AND points > 0
       ON CONFLICT(week, account_id) DO UPDATE SET points = points + excluded.points, reached_at = excluded.reached_at`,
    )
    .bind(ticket, account, week, now);
}

export function weeklyHandCredit(db: D1Database, hand: string, account: string, week: number, now: number): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO weekly (week, account_id, points, reached_at)
           SELECT ?3, ?2, points, ?4 FROM hand_points WHERE hand = ?1 AND account_id = ?2 AND changes() = 1
           ON CONFLICT(week, account_id) DO UPDATE SET points = points + excluded.points, reached_at = excluded.reached_at`,
    )
    .bind(hand, account, week, now);
}

const FRESH_UNDER_BUDGET = "COALESCE((SELECT CASE WHEN fresh_hour >= ?7 THEN fresh_count ELSE 0 END FROM weekly WHERE week = ?9 AND account_id = ?10), ?11) < ?11" as FreshCondition;

let rankCutoff: { week: number; points: number; reached_at: number } | null = null;

interface RankAdmission {
  day: number;
  accountHour: number;
  addressHour: number;
  address: string;
  week: number;
  account: string;
  meterFrom: number;
}

async function admitRankCount(env: Env, req: Request, now: number, budget: { perAccount: number; meterFrom: number }, week: number, account: string): Promise<RankAdmission | null> {
  const day = utcDayOf(now);
  const hour = Math.floor(now / HOUR_MS);
  const address = `rankcount:${await ipHashOf(env, req)}`;
  const tables = tableBudgets(env).d1Rows;
  const [reserved, accountRow, addressRow] = await env.DB.batch([
    reserveRank(env.DB, day, tables, address, hour, week, account, budget.perAccount, FRESH_UNDER_BUDGET),
    env.DB.prepare(
      `UPDATE weekly SET fresh_count = CASE WHEN fresh_hour >= ?3 THEN fresh_count + 1 ELSE 1 END, fresh_hour = MAX(fresh_hour, ?3)
       WHERE week = ?1 AND account_id = ?2 AND changes() = 1
       RETURNING fresh_hour`,
    ).bind(week, account, hour),
    countRankAddress(env.DB, address, hour),
  ]);
  if (!reserved.results.length) return null;
  const accountHour = (accountRow.results[0] as { fresh_hour: number } | undefined)?.fresh_hour ?? hour;
  const addressHour = (addressRow.results[0] as { window_start: number } | undefined)?.window_start ?? hour;
  return { day, accountHour, addressHour, address, week, account, meterFrom: budget.meterFrom };
}

async function settleRankCount(env: Env, admission: RankAdmission, read: number, rank: number | null, now: number): Promise<void> {
  const metered = rank !== null && read >= admission.meterFrom;
  const statements = [
    settleRank(env.DB, admission.day, read, metered),
  ];
  if (metered) {
    statements.push(
      env.DB.prepare("UPDATE weekly SET seen_rank = ?3, seen_at = ?4 WHERE week = ?1 AND account_id = ?2 AND (seen_at IS NULL OR seen_at <= ?4)").bind(admission.week, admission.account, rank, now),
    );
  } else {
    statements.push(
      env.DB.prepare(
        `UPDATE weekly SET fresh_count = CASE WHEN fresh_hour = ?3 THEN MAX(0, fresh_count - 1) ELSE fresh_count END,
           seen_rank = CASE WHEN ?4 IS NOT NULL AND (seen_at IS NULL OR seen_at <= ?5) THEN ?4 ELSE seen_rank END,
           seen_at = CASE WHEN ?4 IS NOT NULL AND (seen_at IS NULL OR seen_at <= ?5) THEN ?5 ELSE seen_at END
         WHERE week = ?1 AND account_id = ?2`,
      ).bind(admission.week, admission.account, admission.accountHour, rank, now),
      uncountRankAddress(env.DB, admission.address, admission.addressHour),
    );
  }
  await env.DB.batch(statements);
}

function ahead(a: { points: number; reached_at: number }, b: { points: number; reached_at: number }): boolean {
  return a.points > b.points || (a.points === b.points && a.reached_at < b.reached_at);
}

let topRows: {
  week: number;
  at: number;
  gen: number;
  rows: Promise<{ account_id: string; points: number; nickname: string; total: number }[]>;
  done: boolean;
} | null = null;

let rankCounts: { week: number; at: number; counts: Map<string, { count: Promise<number | null>; at: number; done: boolean }> } | null = null;

export async function leaderboard(env: Env, req: Request, key: string, now: number, deps: Deps): Promise<Response> {
  limitReads(req, now);
  const me = await authed(env, key);
  const week = weekOf(now);
  let board = topRows;
  if (
    !board ||
    board.gen !== boardGen ||
    board.week !== week ||
    now - board.at >= LIMITS.boardCacheMs ||
    (!board.done && now - board.at >= LIMITS.boardWaitMs)
  ) {
    const rows = env.DB.prepare(
      `SELECT w.account_id, w.points, a.nickname, a.total
       FROM weekly w JOIN accounts a ON a.id = w.account_id
       WHERE w.week = ?1 ORDER BY w.points DESC, w.reached_at ASC LIMIT ?2`,
    )
      .bind(week, LIMITS.boardSize)
      .all<{ account_id: string; points: number; nickname: string; total: number }>()
      .then((top) => top.results);
    const entry = { week, at: now, gen: boardGen, rows, done: false };
    const filled = rows.then(
      () => {
        entry.done = true;
      },
      () => {
        entry.done = true;
        if (topRows === entry) topRows = null;
      },
    );
    deps.waitUntil?.(filled);
    topRows = entry;
    board = entry;
  }
  const top = await board.rows;
  let mine: { rank?: number; points: number; fresh?: false } | null = null;
  if (me) {
    const row = await env.DB.prepare("SELECT points, reached_at, seen_rank, fresh_hour, fresh_count FROM weekly WHERE week = ? AND account_id = ?")
      .bind(week, me.id)
      .first<{ points: number; reached_at: number; seen_rank: number | null; fresh_hour: number; fresh_count: number }>();
    const cut = rankCutoff && rankCutoff.week === week ? rankCutoff : null;
    const budget = rankBudget(env);
    const listed = top.findIndex((r) => r.account_id === me.id);
    if (budget.fromList && row && listed >= 0 && top[listed].points === row.points) {
      mine = { rank: listed + 1, points: row.points };
    } else if (row && cut && ahead(cut, row)) {
      mine = { rank: BOARD_RANK_CAP + 1, points: row.points };
    } else if (row) {
      const slot = `${row.points}:${row.reached_at}`;
      let positions = rankCounts;
      if (!positions || positions.week !== week || now - positions.at >= LIMITS.rankCountMs) {
        positions = { week, at: now, counts: new Map() };
        rankCounts = positions;
      }
      const counts = positions.counts;
      let counting = counts.get(slot);
      if (!counting || (!counting.done && now - counting.at >= LIMITS.boardWaitMs)) {
        counting = undefined;
        const used = row.fresh_hour >= Math.floor(now / HOUR_MS) ? row.fresh_count : 0;
        if (used < budget.perAccount) {
          const work = (async () => {
            const admission = await admitRankCount(env, req, now, budget, week, me.id).catch((e: unknown) => {
              console.error("rank budget admission failed", e instanceof Error ? e.message : String(e));
              return null;
            });
            if (!admission) return null;
            try {
              const counted = await env.DB.prepare(
                `WITH higher(n) AS (SELECT COUNT(*) FROM (SELECT 1 FROM weekly WHERE week = ?1 AND points > ?2 LIMIT ?4))
                 SELECT (SELECT n FROM higher) + (SELECT COUNT(*) FROM (SELECT 1 FROM weekly
                   WHERE week = ?1 AND points = ?2 AND reached_at < ?3 LIMIT ?4 - (SELECT n FROM higher))) AS n`,
              )
                .bind(week, row.points, row.reached_at, BOARD_RANK_CAP)
                .all<{ n: number }>();
              const n = counted.results[0]?.n ?? 0;
              let read = counted.meta.rows_read;
              if (n >= BOARD_RANK_CAP) {
                const fetched = await env.DB.prepare("SELECT points, reached_at FROM weekly WHERE week = ? ORDER BY points DESC, reached_at ASC LIMIT 1 OFFSET ?")
                  .bind(week, BOARD_RANK_CAP - 1)
                  .all<{ points: number; reached_at: number }>()
                  .catch(() => null);
                const last = fetched?.results[0];
                if (fetched) read += fetched.meta.rows_read;
                const kept = rankCutoff;
                if (last && (!kept || kept.week < week || (kept.week === week && !ahead(kept, last)))) {
                  rankCutoff = { week, points: last.points, reached_at: last.reached_at };
                }
              }
              return { n, read, admission };
            } catch (e) {
              await settleRankCount(env, admission, 0, null, now).catch((s: unknown) => console.error("rank budget settlement failed", s instanceof Error ? s.message : String(s)));
              throw e;
            }
          })();
          const kept = { count: work.then((c) => (c ? c.n : null)), at: now, done: false };
          counting = kept;
          const finished = work
            .then(
              (c) => {
                kept.done = true;
                if (c) return settleRankCount(env, c.admission, c.read, c.n + 1, now);
                if (counts.get(slot) === kept) counts.delete(slot);
              },
              () => {
                kept.done = true;
                if (counts.get(slot) === kept) counts.delete(slot);
              },
            )
            .catch((s: unknown) => console.error("rank budget settlement failed", s instanceof Error ? s.message : String(s)));
          deps.waitUntil?.(finished);
          if (counts.size < LIMITS.rankCountsKept || counts.has(slot)) counts.set(slot, kept);
        }
      }
      const n = counting ? await counting.count : null;
      if (n !== null) {
        mine = { rank: n + 1, points: row.points };
      } else {
        mine = row.seen_rank === null ? { points: row.points, fresh: false } : { rank: row.seen_rank, points: row.points, fresh: false };
      }
    }
  }
  return json({
    week,
    startsAt: weekStart(week),
    endsAt: weekStart(week + 1),
    top: top.map((r, i) => ({ rank: i + 1, nickname: r.nickname, points: r.points, total: r.total, me: me !== null && r.account_id === me.id })),
    me: mine,
  });
}
