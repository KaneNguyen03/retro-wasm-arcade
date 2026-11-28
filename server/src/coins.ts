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

import { dayOf } from "./time";

export const COINS = {
  /** The daily top-up lifts a balance below this back up to it. */
  floor: 500,
  /** The daily login bonus. */
  dailyBonus: 50,
  /** Coins from single-player runs per day: one per point, up to this. */
  playPerDay: 200,
  /** Most coins an account can lose at tables in a day (Vietnam clock).
   *  Keep equal to the CHECK in migrations/0002_coins.sql. */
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

/** Reasons that add coins out of nothing; all are free. */
export type EarnReason = "play" | "daily_login" | "topup" | "challenge";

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
 * Coins for a single-player run: one per point earned, within the daily
 * play cap. Returns the statements and the coins they give.
 */
export function playCoins(db: D1Database, a: { id: string; coin_day: number; coin_day_play: number }, points: number, ticket: string, now: number) {
  const today = dayOf(now);
  const used = a.coin_day === today ? a.coin_day_play : 0;
  const coins = Math.max(0, Math.min(points, COINS.playPerDay - used));
  if (coins === 0) {
    return { coins, statements: [] };
  }
  return {
    coins,
    statements: [
      db
        .prepare(
          `UPDATE accounts SET
             coin_day_loss = CASE WHEN coin_day = ?2 THEN coin_day_loss ELSE 0 END,
             coin_day_play = CASE WHEN coin_day = ?2 THEN coin_day_play + ?3 ELSE ?3 END,
             coin_day = ?2
           WHERE id = ?1`,
        )
        .bind(a.id, today, coins),
      ...earnStatements(db, a.id, coins, "play", ticket, now),
    ],
  };
}

/**
 * The daily bonus, once per Vietnam day, then the top-up to the floor. The
 * day is claimed in the same statement that checks it, so two claims at once
 * give one bonus.
 */
export async function claimDaily(db: D1Database, account: string, now: number): Promise<{ bonus: number; topup: number; coins: number }> {
  const today = dayOf(now);
  const ref = `day:${today}`;
  const claimed = await db
    .prepare("UPDATE accounts SET coin_claim_day = ?2, coins = coins + ?3 WHERE id = ?1 AND coin_claim_day <> ?2 RETURNING coins")
    .bind(account, today, COINS.dailyBonus)
    .first<{ coins: number }>();
  if (!claimed) {
    throw new CoinError("already_claimed");
  }
  const topup = Math.max(0, COINS.floor - claimed.coins);
  await db.batch([ledger(db, account, now, "daily_login", COINS.dailyBonus, ref), ...earnStatements(db, account, topup, "topup", ref, now)]);
  return { bonus: COINS.dailyBonus, topup, coins: claimed.coins + topup };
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
      db.prepare("INSERT INTO coin_holds (ref, account_id, stake) VALUES (?, ?, ?)").bind(ref, s.account, s.amount),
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

async function finish(db: D1Database, ref: string, payouts: Map<string, number>, outcome: string, now: number): Promise<void> {
  const holds = (await db.prepare("SELECT account_id, stake FROM coin_holds WHERE ref = ?").bind(ref).all<{ account_id: string; stake: number }>()).results;
  if (holds.length === 0) {
    throw new CoinError("no_such_hand");
  }
  const today = dayOf(now);
  const reason = outcome === "refund" ? "stake_refund" : "settle";
  // Marks the hand finished first: a second call breaks the CHECK on
  // `settles` and rolls everything back.
  const statements: D1PreparedStatement[] = [db.prepare("UPDATE coin_hands SET settles = settles + 1, outcome = ? WHERE ref = ?").bind(outcome, ref)];
  for (const h of holds) {
    const pay = payouts.get(h.account_id) ?? 0;
    const lost = Math.max(0, h.stake - pay);
    statements.push(
      // The stake stops counting against the loss cap; what was really lost
      // counts (on the day the hand ends).
      db
        .prepare(
          `UPDATE accounts SET
             coins = coins + ?2,
             coin_day_loss = CASE WHEN coin_day = ?3 THEN MAX(0, coin_day_loss - ?4) ELSE 0 END + ?5,
             coin_day_play = CASE WHEN coin_day = ?3 THEN coin_day_play ELSE 0 END,
             coin_day = ?3
           WHERE id = ?1`,
        )
        .bind(h.account_id, pay, today, h.stake, lost),
      ledger(db, h.account_id, now, reason, pay, ref),
    );
  }
  statements.push(db.prepare("DELETE FROM coin_holds WHERE ref = ?").bind(ref));
  try {
    await db.batch(statements);
  } catch (e) {
    if (/CHECK/i.test(String((e as Error).message || e))) throw new CoinError("hand_already_finished");
    throw e;
  }
}

/**
 * Settles a hand: pays out the held stakes. Zero-sum: the payouts add up to
 * exactly the stakes held (no coins made or burned at a table), and only
 * accounts with a stake in the hand are paid.
 */
export async function settleHand(db: D1Database, ref: string, payouts: Stake[], now: number): Promise<void> {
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
  await finish(db, ref, map, "settled", now);
}

/** Gives every stake of a hand back (an aborted hand). */
export async function refundHand(db: D1Database, ref: string, now: number): Promise<void> {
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
  const a = await db.prepare("SELECT coins, coin_claim_day, coin_day, coin_day_loss, coin_day_play FROM accounts WHERE id = ?").bind(account).first<{
    coins: number;
    coin_claim_day: number;
    coin_day: number;
    coin_day_loss: number;
    coin_day_play: number;
  }>();
  const history = (
    await db.prepare("SELECT at, reason, amount, balance_after AS balanceAfter, ref FROM coin_ledger WHERE account_id = ? ORDER BY id DESC LIMIT 20").bind(account).all()
  ).results;
  const today = dayOf(now);
  return {
    coins: a ? a.coins : 0,
    floor: COINS.floor,
    dailyClaimed: a ? a.coin_claim_day === today : false,
    lostToday: a && a.coin_day === today ? a.coin_day_loss : 0,
    maxLossPerDay: COINS.maxLossPerDay,
    playToday: a && a.coin_day === today ? a.coin_day_play : 0,
    playPerDay: COINS.playPerDay,
    history,
  };
}
