// Coins ("xu"): a free in-game currency, separate from points.
//
// The rules (docs/backend.md, "Coins are not money"):
//   - coins are only ever earned free: play, the daily login bonus,
//     challenges, and a daily top-up that lifts a low balance to a floor;
//   - never sold or bought, never exchanged for money or prizes, and never
//     moved between players: there is no gift, trade or send, and nothing in
//     this file takes coins from one account and gives them to another except
//     the settlement of a hand at a server-run table, which is zero-sum over
//     that hand's stakes;
//   - wagers only at tables the server runs (a Durable Object per table, not
//     built yet), through holdStakes / settleHand / refundHand. Nothing over
//     HTTP reaches these: a table calls them from inside the Worker.
//
// Every change writes one row to the append-only `coin_ledger` (reason,
// amount, balance after, reference) in the same D1 batch as the balance, so
// the two cannot disagree. A D1 batch is one transaction: the CHECK
// constraints in migrations/0002_coins.sql (balance >= 0, the daily loss cap,
// a hand settled at most once) roll the whole batch back when broken.

import { HOUR_MS } from "../shared/config";
import { dayOf } from "../shared/time";

export const COINS = {
  /** The daily top-up lifts a balance below this back up to it. */
  floor: 500,
  /** The daily login bonus. */
  dailyBonus: 50,
  /** Coins from single-player runs per day: one per point, up to this. */
  playPerDay: 200,
  /** Most coins an account can lose at tables in a day (Vietnam clock).
   *  The database enforces it from `coin_settings` (migrations/0002_coins.sql);
   *  keep the two equal (a test checks). */
  maxLossPerDay: 2_000,
  /** Stakes still held after this long are refunded by the daily clean-up. */
  staleHoldMs: 2 * 3600 * 1000,
};

/** Table tiers: the most one seat can stake on one hand. */
export const TIERS: Record<string, { maxStake: number }> = {
  bronze: { maxStake: 50 },
  silver: { maxStake: 200 },
  gold: { maxStake: 1_000 },
};

/** Reasons that add coins out of nothing; all are free. ("play" coins are
 *  given inside a run's result, in server/src/index.ts.) */
export type EarnReason = "daily_login" | "topup" | "challenge";

export class CoinError extends Error {}

function ledger(db: D1Database, account: string, now: number, reason: string, amount: number, ref: string): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO coin_ledger (account_id, at, reason, amount, balance_after, ref)
       VALUES (?1, ?2, ?3, ?4, (SELECT coins FROM accounts WHERE id = ?1), ?5)`,
    )
    .bind(account, now, reason, amount, ref);
}

/** The statements that credit free coins (with their ledger row). */
export function earnStatements(db: D1Database, account: string, amount: number, reason: EarnReason, ref: string, now: number): D1PreparedStatement[] {
  if (!Number.isInteger(amount) || amount <= 0) {
    return [];
  }
  return [db.prepare("UPDATE accounts SET coins = coins + ? WHERE id = ?").bind(amount, account), ledger(db, account, now, reason, amount, ref)];
}

/**
 * The daily bonus, once per Vietnam day, then the top-up to the floor, in one
 * transaction. The claim row goes first: a second claim the same day breaks
 * its primary key and nothing of that batch happens (no second bonus, no
 * second top-up).
 */
export async function claimDaily(db: D1Database, account: string, now: number): Promise<{ bonus: number; topup: number; coins: number }> {
  const today = dayOf(now);
  const ref = `day:${today}`;
  try {
    await db.batch([
      db.prepare("INSERT INTO coin_claims (account_id, day) VALUES (?, ?)").bind(account, today),
      db.prepare("UPDATE accounts SET coins = coins + ? WHERE id = ?").bind(COINS.dailyBonus, account),
      ledger(db, account, now, "daily_login", COINS.dailyBonus, ref),
      // The top-up's row is written before the balance it describes, from
      // the same numbers: amount = floor - coins, balance after = floor.
      db
        .prepare(
          `INSERT INTO coin_ledger (account_id, at, reason, amount, balance_after, ref)
           SELECT id, ?2, 'topup', ?3 - coins, ?3, ?4 FROM accounts WHERE id = ?1 AND coins < ?3`,
        )
        .bind(account, now, COINS.floor, ref),
      db.prepare("UPDATE accounts SET coins = MAX(coins, ?) WHERE id = ?").bind(COINS.floor, account),
    ]);
  } catch (e) {
    const text = String((e as Error).message || e);
    if (/UNIQUE|PRIMARY KEY/i.test(text)) throw new CoinError("already_claimed");
    if (/NOT NULL/i.test(text)) throw new CoinError("unknown_account");
    throw e;
  }
  const rows = (
    await db.prepare("SELECT reason, amount, balance_after FROM coin_ledger WHERE account_id = ? AND ref = ? AND reason IN ('daily_login', 'topup')").bind(account, ref).all<{ reason: string; amount: number; balance_after: number }>()
  ).results;
  const topup = rows.find((r) => r.reason === "topup");
  const last = topup ?? rows.find((r) => r.reason === "daily_login");
  return { bonus: COINS.dailyBonus, topup: topup ? topup.amount : 0, coins: last ? last.balance_after : 0 };
}

export interface Stake {
  account: string;
  amount: number;
}

/**
 * Holds the stakes of a hand at a table, all or none: every seat must have
 * the coins, stay within the tier's stake and its daily loss cap, and the
 * hand reference must be new. Throws CoinError otherwise, with nothing held.
 */
export async function holdStakes(db: D1Database, ref: string, tier: string, stakes: Stake[], now: number): Promise<void> {
  const rules = TIERS[tier];
  if (!rules) {
    throw new CoinError("unknown_tier");
  }
  if (!ref || stakes.length === 0 || new Set(stakes.map((s) => s.account)).size !== stakes.length) {
    throw new CoinError("bad_stakes");
  }
  for (const s of stakes) {
    if (!Number.isInteger(s.amount) || s.amount <= 0 || s.amount > rules.maxStake) {
      throw new CoinError("stake_out_of_range");
    }
  }
  const today = dayOf(now);
  const statements: D1PreparedStatement[] = [
    db.prepare("INSERT INTO coin_hands (ref, tier, created_at) VALUES (?, ?, ?)").bind(ref, tier, now),
  ];
  for (const s of stakes) {
    statements.push(
      db
        .prepare(
          `UPDATE accounts SET
             coins = coins - ?2,
             coin_day_play = CASE WHEN coin_day = ?3 THEN coin_day_play ELSE 0 END,
             coin_day_loss = CASE WHEN coin_day = ?3 THEN coin_day_loss ELSE 0 END + ?2,
             coin_day = ?3
           WHERE id = ?1`,
        )
        .bind(s.account, s.amount, today),
      db.prepare("INSERT INTO coin_holds (ref, account_id, stake, day) VALUES (?, ?, ?, ?)").bind(ref, s.account, s.amount, today),
      ledger(db, s.account, now, "stake_hold", -s.amount, ref),
    );
  }
  try {
    await db.batch(statements);
  } catch (e) {
    const text = String((e as Error).message || e);
    // An unknown account leaves its ledger row without a balance.
    if (/NOT NULL/i.test(text)) throw new CoinError("unknown_account");
    if (/UNIQUE|PRIMARY KEY/i.test(text)) throw new CoinError("hand_exists");
    if (/CHECK/i.test(text)) throw new CoinError("not_enough_coins_or_daily_loss_cap");
    throw e;
  }
}

async function finish(db: D1Database, ref: string, payouts: Map<string, number>, outcome: string, now: number, extra: D1PreparedStatement[] = []): Promise<void> {
  const holds = (await db.prepare("SELECT account_id, stake, day FROM coin_holds WHERE ref = ?").bind(ref).all<{ account_id: string; stake: number; day: number }>()).results;
  if (holds.length === 0) {
    throw new CoinError("no_such_hand");
  }
  const today = dayOf(now);
  const reason = outcome === "refund" ? "stake_refund" : "settle";
  // Marks the hand finished first: a second call breaks the CHECK on
  // `settles` and rolls everything back.
  const seated = JSON.stringify(holds.map((h) => h.account_id));
  const pot = holds.reduce((sum, h) => sum + h.stake, 0);
  const seatedCoins = "(SELECT SUM(coins) FROM accounts WHERE id IN (SELECT value FROM json_each(?2)))";
  const statements: D1PreparedStatement[] = [
    db.prepare("UPDATE coin_hands SET settles = settles + 1, outcome = ? WHERE ref = ?").bind(outcome, ref),
    db.prepare(`UPDATE coin_hands SET guard_before = ${seatedCoins} WHERE ref = ?1`).bind(ref, seated),
  ];
  for (const h of holds) {
    const pay = payouts.get(h.account_id) ?? 0;
    const lost = Math.max(0, h.stake - pay);
    // The stake was counted as lost on the day it was held. A hand that ends
    // the same day replaces it with what was really lost; one held on an
    // earlier day changes nothing today (the cap of that day already took
    // the stake, and today's cap is not given room it never used).
    const delta = h.day === today ? lost - h.stake : 0;
    statements.push(
      db
        .prepare(
          `UPDATE accounts SET
             coins = coins + ?2,
             coin_day_loss = MAX(0, CASE WHEN coin_day = ?3 THEN coin_day_loss ELSE 0 END + ?4),
             coin_day_play = CASE WHEN coin_day = ?3 THEN coin_day_play ELSE 0 END,
             coin_day = ?3
           WHERE id = ?1`,
        )
        .bind(h.account_id, pay, today, delta),
      ledger(db, h.account_id, now, reason, pay, ref),
    );
  }
  statements.push(db.prepare("DELETE FROM coin_holds WHERE ref = ?").bind(ref));
  // The caller's own statements (a table's per-pair caps) commit or roll
  // back with the settlement. They are trusted server code, and must not
  // write `accounts` or the coin tables; the guard below checks it for the
  // hand's players and ledger.
  statements.push(...extra);
  // Last: coins are conserved. The seated players' balances rose by exactly
  // the pot and the hand's ledger rows sum to zero, or the CHECK named
  // mint_guard rolls the whole settlement back.
  statements.push(
    db
      .prepare(
        `UPDATE coin_hands SET guard_off =
           ABS(${seatedCoins} - guard_before - ?3)
           + ABS((SELECT COALESCE(SUM(amount), 0) FROM coin_ledger
                  WHERE ref = ?1 AND reason IN ('stake_hold', 'settle', 'stake_refund')))
         WHERE ref = ?1`,
      )
      .bind(ref, seated, pot),
  );
  try {
    await db.batch(statements);
  } catch (e) {
    const text = String((e as Error).message || e);
    if (/once_only/i.test(text)) throw new CoinError("hand_already_finished");
    if (/mint_guard/i.test(text)) throw new CoinError("coins_not_conserved");
    // A constraint named cap_... is the caller's cap; any other CHECK broken
    // by the extra statements is reported as such.
    if (/CHECK constraint failed:\s*cap_/i.test(text)) throw new CoinError("cap_conflict");
    if (/CHECK/i.test(text)) throw new CoinError("extra_rejected");
    throw e;
  }
}

/**
 * Settles a hand: pays out the held stakes. `extra` statements (a table's
 * own bookkeeping, such as per-pair transfer caps) run in the same
 * transaction; a broken CHECK constraint named `cap_...` among them throws
 * CoinError("cap_conflict"), any other broken CHECK "extra_rejected", and
 * nothing of the settlement happens. They are trusted server code and must
 * never write `accounts` or the coin tables: a guard at the end of the
 * transaction refuses ("coins_not_conserved") any settlement after which
 * the seated players did not gain exactly the pot or the hand's ledger does
 * not sum to zero. Zero-sum: the payouts add up to
 * exactly the stakes held (no coins made or burned at a table), and only
 * accounts with a stake in the hand are paid.
 */
export async function settleHand(db: D1Database, ref: string, payouts: Stake[], now: number, extra: D1PreparedStatement[] = []): Promise<void> {
  const holds = (await db.prepare("SELECT account_id, stake FROM coin_holds WHERE ref = ?").bind(ref).all<{ account_id: string; stake: number }>()).results;
  if (holds.length === 0) {
    throw new CoinError("no_such_hand");
  }
  const seated = new Set(holds.map((h) => h.account_id));
  const pot = holds.reduce((sum, h) => sum + h.stake, 0);
  const map = new Map<string, number>();
  for (const p of payouts) {
    if (!seated.has(p.account) || !Number.isInteger(p.amount) || p.amount < 0 || map.has(p.account)) {
      throw new CoinError("bad_payouts");
    }
    map.set(p.account, p.amount);
  }
  if ([...map.values()].reduce((a, b) => a + b, 0) !== pot) {
    throw new CoinError("payouts_must_equal_stakes");
  }
  await finish(db, ref, map, "settled", now, extra);
}

/**
 * Gives every stake of a hand back (an aborted hand). A hand that holds
 * nothing yet is closed for good first, so a hold that arrives later (one
 * its table gave up waiting for) is refused and takes nothing.
 */
export async function refundHand(db: D1Database, ref: string, now: number): Promise<void> {
  await db.prepare("INSERT OR IGNORE INTO coin_hands (ref, tier, created_at, settles, outcome) VALUES (?, 'none', ?, 1, 'refund')").bind(ref, now).run();
  const holds = (await db.prepare("SELECT account_id, stake FROM coin_holds WHERE ref = ?").bind(ref).all<{ account_id: string; stake: number }>()).results;
  await finish(db, ref, new Map(holds.map((h) => [h.account_id, h.stake])), "refund", now);
}

/** Refunds hands whose stakes have been held too long (the daily clean-up). */
export async function refundStaleHands(db: D1Database, now: number): Promise<number> {
  const stale = (await db.prepare("SELECT ref FROM coin_hands WHERE settles = 0 AND created_at < ?").bind(now - COINS.staleHoldMs).all<{ ref: string }>()).results;
  let n = 0;
  for (const { ref } of stale) {
    try {
      await refundHand(db, ref, now);
      n += 1;
    } catch (e) {
      if (!(e instanceof CoinError)) throw e;
    }
  }
  return n;
}

/** The balance and the latest ledger rows, for the player. */
export async function coinSummary(db: D1Database, account: string, now: number) {
  const today = dayOf(now);
  const claimed = await db.prepare("SELECT 1 AS y FROM coin_claims WHERE account_id = ? AND day = ?").bind(account, today).first();
  const a = await db.prepare("SELECT coins, coin_day, coin_day_loss, coin_day_play FROM accounts WHERE id = ?").bind(account).first<{
    coins: number;
    coin_day: number;
    coin_day_loss: number;
    coin_day_play: number;
  }>();
  const history = (
    await db.prepare("SELECT at, reason, amount, balance_after AS balanceAfter, ref FROM coin_ledger WHERE account_id = ? ORDER BY id DESC LIMIT 20").bind(account).all()
  ).results;
  return {
    coins: a ? a.coins : 0,
    floor: COINS.floor,
    dailyClaimed: claimed !== null,
    lostToday: a && a.coin_day === today ? a.coin_day_loss : 0,
    maxLossPerDay: COINS.maxLossPerDay,
    playToday: a && a.coin_day === today ? a.coin_day_play : 0,
    playPerDay: COINS.playPerDay,
    history,
  };
}

export function playCredit(db: D1Database, ticket: string, account: string, now: number): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO coin_ledger (account_id, at, reason, amount, balance_after, ref)
       SELECT ?2, ?3, 'play', t.coins, a.coins, ?1 FROM tickets t, accounts a
       WHERE t.id = ?1 AND a.id = ?2 AND t.coins > 0`,
    )
    .bind(ticket, account, now);
}

export function cleanupCoins(db: D1Database, now: number): D1PreparedStatement[] {
  return [
    // Daily-claim rows past a week, finished hands past 30 days (their
    // ledger rows stay: the ledger is the record).
    db.prepare("DELETE FROM coin_claims WHERE day < ?").bind(dayOf(now) - 7),
    db.prepare("DELETE FROM coin_hands WHERE settles = 1 AND created_at < ?").bind(now - 30 * 24 * HOUR_MS),
  ];
}
