// From the rules' settlement (whole units per seat, zero-sum over four seats)
// to the coins each staked player gets back. Pure: no database, so every
// rule here is unit-tested (test/settle.test.ts).
//
// Only players with a stake in the hand take part. Bots and players sitting
// without a stake (too new, no coins, at the daily loss cap) neither pay nor
// get paid: their units are left out, so coins only ever move between staked
// players, and the payouts add up to exactly the stakes held (what
// `settleHand` requires).
//
// 1. Each staked seat's result in coins is its units times the table's unit.
// 2. A loser pays at most its stake (what is held in escrow).
// 3. What changes hands is the smaller of what the losers pay and what the
//    winners are owed. When every loser can pay in full that is exactly the
//    rules' result. When a loser cannot (its stake runs out), the winners
//    share what was paid in proportion to what they were owed, in whole
//    coins (largest remainders), and payers are matched to winners in seat
//    order.
// 4. Each flow from one account to another is cut to what that pair may still
//    move today and this week (anti chip dumping), and in a private room each
//    winner's total is cut to what they may still win in private rooms today.

export interface StakedSeat {
  seat: number;
  account: string;
  /** Coins held in escrow for this hand. */
  hold: number;
}

export interface Flow {
  from: string;
  to: string;
  amount: number;
}

export interface Limits {
  /** What may still move from `from` to `to` (both caps, today and this week). */
  pair(from: string, to: string): number;
  /** What `account` may still win in private rooms today; Infinity in public rooms. */
  privateWin(account: string): number;
}

export interface Payouts {
  /** Per staked account: what it gets back from escrow (stake plus or minus). */
  payouts: { account: string; amount: number }[];
  /** The coins that moved, after the caps. */
  flows: Flow[];
  /** Flows a cap cut, for the flag table: [winner, loser]. */
  cut: [string, string][];
}

export const NO_LIMITS: Limits = { pair: () => Infinity, privateWin: () => Infinity };

/** Splits `total` in proportion to `weights` into whole numbers that add up to it exactly. */
export function apportion(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (total === 0 || sum === 0) return weights.map(() => 0);
  const exact = weights.map((w) => (w * total) / sum);
  const out = exact.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => [e - Math.floor(e), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of order) {
    if (left === 0) break;
    out[i] += 1;
    left -= 1;
  }
  return out;
}

export function payouts(units: number[], unit: number, staked: StakedSeat[], limits: Limits = NO_LIMITS): Payouts {
  if (!Number.isInteger(unit) || unit <= 0) {
    throw new Error("unit must be a positive integer");
  }
  const result = staked.map((s) => {
    const u = units[s.seat];
    if (!Number.isInteger(u)) throw new Error("units must be integers");
    return u * unit;
  });
  const loss = result.map((r, i) => (r < 0 ? Math.min(-r, staked[i].hold) : 0));
  const owed = result.map((r) => (r > 0 ? r : 0));
  const totalLoss = loss.reduce((a, b) => a + b, 0);
  const totalOwed = owed.reduce((a, b) => a + b, 0);
  const moved = Math.min(totalLoss, totalOwed);

  // What each loser pays and each winner receives, both summing to exactly
  // `moved` (largest remainders), then matched in seat order.
  const pays = apportion(moved, loss);
  const gets = apportion(moved, owed);
  const flows: number[][] = staked.map(() => staked.map(() => 0));
  let j = 0;
  for (let i = 0; i < staked.length; i++) {
    while (pays[i] > 0) {
      while (gets[j] === 0) j += 1;
      const f = Math.min(pays[i], gets[j]);
      flows[i][j] += f;
      pays[i] -= f;
      gets[j] -= f;
    }
  }

  const cut: [string, string][] = [];
  // The pair caps.
  for (let i = 0; i < staked.length; i++) {
    for (let j = 0; j < staked.length; j++) {
      if (flows[i][j] === 0) continue;
      const room = Math.max(0, Math.floor(limits.pair(staked[i].account, staked[j].account)));
      if (flows[i][j] > room) {
        flows[i][j] = room;
        cut.push([staked[j].account, staked[i].account]);
      }
    }
  }
  // The private-room cap on each winner, scaled down over their payers.
  for (let j = 0; j < staked.length; j++) {
    const incoming = flows.reduce((sum, row) => sum + row[j], 0);
    if (incoming === 0) continue;
    const room = Math.max(0, limits.privateWin(staked[j].account));
    if (incoming > room) {
      for (let i = 0; i < staked.length; i++) {
        if (flows[i][j] > 0) {
          flows[i][j] = Math.floor((flows[i][j] * room) / incoming);
          cut.push([staked[j].account, staked[i].account]);
        }
      }
    }
  }

  const out: Flow[] = [];
  const amounts = staked.map((s) => s.hold);
  for (let i = 0; i < staked.length; i++) {
    for (let j = 0; j < staked.length; j++) {
      const f = flows[i][j];
      if (f > 0) {
        amounts[i] -= f;
        amounts[j] += f;
        out.push({ from: staked[i].account, to: staked[j].account, amount: f });
      }
    }
  }
  return { payouts: staked.map((s, i) => ({ account: s.account, amount: amounts[i] })), flows: out, cut };
}
