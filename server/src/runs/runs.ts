import type { Env } from "../index";
import { profile, requireAccount } from "../auth/api";
import { invalidate, weeklyCredit } from "../board/api";
import { COINS, playCredit } from "../coins/api";
import { GAME_IDS } from "../gen/proto";
import { dailyLimitOf, limitIp } from "../limits/api";
import { HOUR_MS, LIMITS } from "../shared/config";
import { newId } from "../shared/crypto";
import { HttpError, json } from "../shared/http";
import { dayOf, weekOf } from "../shared/time";
import { BEST_BONUS, judge, pointsFor } from "./games";
import { HAND_POINTS_KEPT_MS } from "./points";

export const TICKET = /^[A-Za-z0-9_-]{22}$/;

export async function startRun(env: Env, req: Request, key: string, input: Record<string, unknown>, now: number): Promise<Response> {
  const a = await requireAccount(env, key);
  await limitIp(env, req, "write", LIMITS.writesPerIpHour, now);
  const game = input.game;
  if (typeof game !== "string" || !GAME_IDS.includes(game)) {
    throw new HttpError(400, "unknown_game");
  }
  const counts = await env.DB.prepare(
    `SELECT COUNT(*) AS hour,
            COALESCE(SUM(finished_at IS NULL AND created_at > ?3), 0) AS open
     FROM tickets WHERE account_id = ?1 AND created_at > ?2`,
  )
    .bind(a.id, now - HOUR_MS, now - LIMITS.ticketTtlMs)
    .first<{ hour: number; open: number }>();
  if (counts && counts.hour >= LIMITS.ticketsPerAccountHour) {
    throw new HttpError(429, "rate_limited", "too many runs this hour");
  }
  if (counts && counts.open >= LIMITS.openTickets) {
    // Runs abandoned mid-way leave open tickets: the oldest gives way.
    await env.DB.prepare(
      `UPDATE tickets SET finished_at = ?2, verdict = 'abandoned', spends = 1 WHERE id IN
       (SELECT id FROM tickets WHERE account_id = ?1 AND finished_at IS NULL AND created_at > ?3 ORDER BY created_at LIMIT 1)`,
    )
      .bind(a.id, now, now - LIMITS.ticketTtlMs)
      .run();
  }
  const ticket = newId();
  await env.DB.prepare("INSERT INTO tickets (id, account_id, game, created_at) VALUES (?, ?, ?, ?)").bind(ticket, a.id, game, now).run();
  return json({ ticket, game, expiresAt: now + LIMITS.ticketTtlMs }, 201);
}

export async function finishRun(env: Env, req: Request, key: string, ticket: unknown, input: Record<string, unknown>, now: number): Promise<Response> {
  const a = await requireAccount(env, key);
  if (typeof ticket !== "string" || !TICKET.test(ticket)) {
    throw new HttpError(400, "bad_ticket");
  }
  await limitIp(env, req, "write", LIMITS.writesPerIpHour, now);
  const score = input.score;
  const won = input.won === true;
  const claimed = input.seconds;
  if (typeof score !== "number" || !Number.isInteger(score) || score < 0) {
    throw new HttpError(400, "bad_score");
  }
  if (claimed !== undefined && (typeof claimed !== "number" || !(claimed >= 0))) {
    throw new HttpError(400, "bad_seconds");
  }

  // The ticket is checked here and spent inside the transaction below,
  // together with the credit: either both happen or neither does (a failed
  // batch leaves the ticket usable for a retry). `spends` may reach 1 once:
  // a second result for the same ticket breaks its CHECK and rolls back.
  const spent = await env.DB.prepare("SELECT game, created_at, spends FROM tickets WHERE id = ? AND account_id = ?")
    .bind(ticket, a.id)
    .first<{ game: string; created_at: number; spends: number }>();
  if (!spent) {
    throw new HttpError(404, "unknown_ticket");
  }
  if (spent.spends > 0) {
    throw new HttpError(409, "ticket_used");
  }
  if (spent.created_at <= now - LIMITS.ticketTtlMs) {
    throw new HttpError(409, "ticket_expired");
  }

  // The run lasted at most as long as the server saw; a shorter claim counts.
  const served = (now - spent.created_at) / 1000;
  const seconds = typeof claimed === "number" ? Math.min(claimed, served) : served;
  const refused = judge(spent.game, score, won, seconds);
  if (refused) {
    const done = await env.DB.prepare("UPDATE tickets SET spends = 1, finished_at = ?, score = ?, points = 0, verdict = ? WHERE id = ? AND spends = 0")
      .bind(now, score, refused, ticket)
      .run();
    if (done.meta.changes !== 1) {
      throw new HttpError(409, "ticket_used");
    }
    throw new HttpError(422, refused, "this result is not possible for the game");
  }

  // Everything below is one transaction, and every cap is applied by the
  // database from the rows as they are inside it, so results sent at the
  // same moment cannot pass a cap or both win the new-best bonus. The
  // outcome is written on the ticket first, then used by the rest.
  const base = pointsFor(score, won, false);
  const today = dayOf(now);
  const week = weekOf(now);
  const db = env.DB;
  // A day-counter of the account as an SQL fragment. Only these fixed column
  // names can be put in (the types allow nothing else); values are bound.
  const day = (col: "day_points" | "coin_day_play", dayCol: "day" | "coin_day") =>
    `(SELECT CASE WHEN ${dayCol} = ?3 THEN ${col} ELSE 0 END FROM accounts WHERE id = ?2)`;
  const writes = [
    // Spend the ticket: a second spend breaks the CHECK on `spends`.
    db.prepare("UPDATE tickets SET spends = spends + 1, finished_at = ?2 WHERE id = ?1").bind(ticket, now),
    // Points before the daily cap: the new-best bonus against the best
    // score as it is now.
    db.prepare(
      `UPDATE tickets SET score = ?4,
         earned = ?5 + CASE WHEN ?4 > 0 AND ?4 > COALESCE((SELECT score FROM bests WHERE account_id = ?2 AND game = ?6), 0) THEN ?7 ELSE 0 END
       WHERE id = ?1`,
    ).bind(ticket, a.id, today, score, base, spent.game, BEST_BONUS),
    // Points after the daily cap.
    db.prepare(`UPDATE tickets SET points = MIN(earned, MAX(0, ?4 - ${day("day_points", "day")})) WHERE id = ?1`).bind(ticket, a.id, today, LIMITS.dailyPoints),
    // Coins: one per point, within the daily play cap.
    db.prepare(`UPDATE tickets SET coins = MIN(points, MAX(0, ?4 - ${day("coin_day_play", "coin_day")})) WHERE id = ?1`).bind(ticket, a.id, today, COINS.playPerDay),
    db.prepare(
      `UPDATE tickets SET verdict = CASE WHEN points < earned THEN 'capped' ELSE 'ok' END WHERE id = ?1`,
    ).bind(ticket),
    db.prepare(
      `INSERT INTO bests (account_id, game, score) SELECT ?1, ?2, ?3 WHERE ?3 > 0
       ON CONFLICT(account_id, game) DO UPDATE SET score = MAX(score, excluded.score)`,
    ).bind(a.id, spent.game, score),
    db.prepare(
      `UPDATE accounts SET
         total = total + (SELECT points FROM tickets WHERE id = ?1),
         runs = runs + 1,
         day_points = CASE WHEN day = ?3 THEN day_points ELSE 0 END + (SELECT points FROM tickets WHERE id = ?1),
         day = ?3,
         coins = coins + (SELECT coins FROM tickets WHERE id = ?1),
         coin_day_play = CASE WHEN coin_day = ?3 THEN coin_day_play ELSE 0 END + (SELECT coins FROM tickets WHERE id = ?1),
         coin_day_loss = CASE WHEN coin_day = ?3 THEN coin_day_loss ELSE 0 END,
         coin_day = ?3
       WHERE id = ?2`,
    ).bind(ticket, a.id, today),
    // The coin ledger row for the play coins, from the same numbers.
    playCredit(db, ticket, a.id, now),
    weeklyCredit(db, ticket, a.id, week, now),
  ];
  try {
    await db.batch(writes);
  } catch (e) {
    if (!dailyLimitOf(e) && /CHECK constraint failed/i.test(String((e as Error).message || e))) {
      throw new HttpError(409, "ticket_used");
    }
    invalidate();
    throw e;
  }
  invalidate();
  const outcome = (await db.prepare("SELECT earned, points, coins FROM tickets WHERE id = ?").bind(ticket).first<{ earned: number; points: number; coins: number }>())!;
  const after = await requireAccount(env, key);
  return json({
    points: outcome.points,
    earned: outcome.earned,
    capped: outcome.points < outcome.earned,
    newBest: outcome.earned > base,
    coinsEarned: outcome.coins,
    ...(await profile(env, after, now)),
  });
}

export function cleanupRuns(db: D1Database, now: number): D1PreparedStatement[] {
  return [
    db.prepare("DELETE FROM tickets WHERE created_at < ?").bind(now - 3 * 24 * HOUR_MS),
    db.prepare("DELETE FROM hand_points WHERE at < ?").bind(now - HAND_POINTS_KEPT_MS),
  ];
}
