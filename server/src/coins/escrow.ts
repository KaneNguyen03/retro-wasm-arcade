// The coins side of a table hand: who may stake, holding the stakes, and
// settling them with the caps against chip dumping. Called by the table's
// Durable Object (tables/table.ts) inside the Worker; nothing here is
// reachable over HTTP. The money-like rules themselves are in ./coins.ts
// (holdStakes, settleHand, refundHand: all-or-nothing D1 batches).

import { CoinError, COINS, holdStakes, refundHand, settleHand, Stake } from "./coins";
import { dayOf, weekOf } from "../shared/time";
import { Limits, payouts, Payouts, StakedSeat } from "./settle";

/** What escrow reads of a room's rules: its coin tier, the coins a unit is worth, and what each staked seat holds. */
export interface StakeRules {
  coinTier: "bronze" | "silver" | "gold";
  unit: number;
  hold: number;
}

/** The rules against chip dumping (docs/online-tables.md, "Chip dumping"). */
export const STAKE_RULES = {
  /** An account must be this old to stake: puppets cost a day each. */
  minAccountAgeMs: 24 * 3600 * 1000,
  /** And have finished this many single-player runs. */
  minRuns: 3,
  /** Most coins that may move between two accounts at tables per day... */
  pairPerDay: 200,
  /** ...and per week (Vietnam clock). */
  pairPerWeek: 600,
  /** Most coins one account may win at tables per day, from any number of
   *  other accounts, at any table (private or public). */
  tableWinPerDay: 400,
};

/** Why a seated player sits without a stake this hand. */
export type NoStake = "new_account" | "few_runs" | "no_coins" | "loss_cap" | "unknown_account" | "escrow_refused";

interface AccountRow {
  id: string;
  created_at: number;
  runs: number;
  coins: number;
  coin_day: number;
  coin_day_loss: number;
}

/**
 * Splits seated accounts into those who can stake `rules.hold` this hand and
 * those who cannot (and why). Read-only; `holdStakes` checks again inside its
 * transaction.
 */
export async function eligibility(db: D1Database, accounts: string[], rules: StakeRules, now: number): Promise<{ stakes: Stake[]; refused: Map<string, NoStake> }> {
  const refused = new Map<string, NoStake>();
  const stakes: Stake[] = [];
  if (accounts.length === 0) return { stakes, refused };
  const rows = (
    await db
      .prepare(`SELECT id, created_at, runs, coins, coin_day, coin_day_loss FROM accounts WHERE id IN (${accounts.map(() => "?").join(",")})`)
      .bind(...accounts)
      .all<AccountRow>()
  ).results;
  const byId = new Map(rows.map((r) => [r.id, r]));
  const today = dayOf(now);
  for (const id of accounts) {
    const a = byId.get(id);
    if (!a) refused.set(id, "unknown_account");
    else if (now - a.created_at < STAKE_RULES.minAccountAgeMs) refused.set(id, "new_account");
    else if (a.runs < STAKE_RULES.minRuns) refused.set(id, "few_runs");
    else if (a.coins < rules.hold) refused.set(id, "no_coins");
    else if ((a.coin_day === today ? a.coin_day_loss : 0) + rules.hold > COINS.maxLossPerDay) refused.set(id, "loss_cap");
    else stakes.push({ account: id, amount: rules.hold });
  }
  return { stakes, refused };
}

/** Holds the stakes, all or none. False when the escrow refused them. */
export async function hold(db: D1Database, ref: string, rules: StakeRules, stakes: Stake[], now: number): Promise<boolean> {
  try {
    await holdStakes(db, ref, rules.coinTier, stakes, now);
    return true;
  } catch (e) {
    if (e instanceof CoinError) return false;
    throw e;
  }
}

/** Gives the stakes back; true when they were (or had already been) returned or settled. */
export async function refund(db: D1Database, ref: string, now: number): Promise<boolean> {
  try {
    await refundHand(db, ref, now);
    return true;
  } catch (e) {
    if (e instanceof CoinError) return true; // no such hand, or already finished
    throw e;
  }
}

function pairKey(x: string, y: string): [string, string, number] {
  return x < y ? [x, y, 1] : [y, x, -1];
}

/** What each pair may still move, and each account still win privately, from the rows now. */
async function limitsNow(db: D1Database, accounts: string[], now: number): Promise<Limits> {
  const day = `d:${dayOf(now)}`;
  const week = `w:${weekOf(now)}`;
  const marks = accounts.map(() => "?").join(",");
  const pairs = (
    await db
      .prepare(`SELECT period, a, b, net FROM coin_pairs WHERE period IN (?, ?) AND a IN (${marks}) AND b IN (${marks})`)
      .bind(day, week, ...accounts, ...accounts)
      .all<{ period: string; a: string; b: string; net: number }>()
  ).results;
  const net = new Map(pairs.map((p) => [`${p.period}|${p.a}|${p.b}`, p.net]));
  const won = new Map<string, number>();
  const rows = (
    await db.prepare(`SELECT account_id, won FROM coin_table_wins WHERE day = ? AND account_id IN (${marks})`).bind(dayOf(now), ...accounts).all<{ account_id: string; won: number }>()
  ).results;
  for (const r of rows) won.set(r.account_id, r.won);
  return {
    pair(from, to) {
      const [a, b, dir] = pairKey(from, to);
      // dir 1: from a to b raises net; dir -1 lowers it.
      const roomIn = (period: string, cap: number) => cap - dir * (net.get(`${period}|${a}|${b}`) ?? 0);
      return Math.min(roomIn(day, STAKE_RULES.pairPerDay), roomIn(week, STAKE_RULES.pairPerWeek));
    },
    tableWin(account) {
      return STAKE_RULES.tableWinPerDay - (won.get(account) ?? 0);
    },
  };
}

export type SettleResult = { status: "settled" | "already"; payouts: { account: string; amount: number }[] };

/** What a settled hand paid, from its ledger; no payouts when it was never settled. */
export async function alreadySettled(db: D1Database, ref: string): Promise<SettleResult> {
  const paid = (await db.prepare("SELECT account_id, amount FROM coin_ledger WHERE ref = ? AND reason = 'settle'").bind(ref).all<{ account_id: string; amount: number }>()).results;
  return { status: "already", payouts: paid.map((p) => ({ account: p.account_id, amount: p.amount })) };
}

/**
 * Settles a hand: the rules' units become payouts (coins/settle.ts), and
 * the pair and private-room counters move in the same transaction as the
 * coins. When another table changed the same counters in between (the named
 * CHECK fails), it reads them again and retries; after three tries the hand
 * settles with no coins moving (everyone gets their stake back).
 */
export async function settle(
  db: D1Database,
  ref: string,
  units: number[],
  rules: StakeRules,
  staked: StakedSeat[],
  now: number,
): Promise<SettleResult> {
  const accounts = staked.map((s) => s.account);
  const day = dayOf(now);
  for (let attempt = 0; attempt < 4; attempt++) {
    const last = attempt === 3;
    const limits = last ? null : await limitsNow(db, accounts, now);
    let plan: Payouts;
    try {
      plan = limits
        ? payouts(units, rules.unit, staked, limits)
        : { payouts: staked.map((s) => ({ account: s.account, amount: s.hold })), flows: [], cut: [] };
    } catch (e) {
      const holds = await db.prepare("SELECT 1 FROM coin_holds WHERE ref = ? LIMIT 1").bind(ref).first();
      if (!holds) return alreadySettled(db, ref);
      throw e;
    }
    const extra: D1PreparedStatement[] = [];
    for (const f of plan.flows) {
      const [a, b, dir] = pairKey(f.from, f.to);
      for (const [period, cap] of [
        [`d:${day}`, STAKE_RULES.pairPerDay],
        [`w:${weekOf(now)}`, STAKE_RULES.pairPerWeek],
      ] as const) {
        extra.push(
          db
            .prepare("INSERT INTO coin_pairs (period, a, b, net, cap) VALUES (?, ?, ?, ?, ?) ON CONFLICT(period, a, b) DO UPDATE SET net = net + excluded.net")
            .bind(period, a, b, dir * f.amount, cap),
        );
      }
      extra.push(
        db
          .prepare("INSERT INTO coin_table_wins (account_id, day, won, cap) VALUES (?, ?, ?, ?) ON CONFLICT(account_id, day) DO UPDATE SET won = won + excluded.won")
          .bind(f.to, day, f.amount, STAKE_RULES.tableWinPerDay),
      );
    }
    for (const [winner, loser] of plan.cut) {
      extra.push(db.prepare("INSERT INTO coin_flags (at, winner, loser, ref, reason) VALUES (?, ?, ?, ?, 'cap')").bind(now, winner, loser, ref));
    }
    try {
      await settleHand(db, ref, plan.payouts, now, extra);
      return { status: "settled", payouts: plan.payouts };
    } catch (e) {
      if (e instanceof CoinError && e.message === "cap_conflict" && !last) continue;
      if (e instanceof CoinError && (e.message === "hand_already_finished" || e.message === "no_such_hand")) {
        // Settled before (a retry after an eviction): what was paid is in the ledger.
        return alreadySettled(db, ref);
      }
      throw e;
    }
  }
  throw new Error("unreachable");
}
