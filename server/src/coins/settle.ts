import { core, guarded } from "../core";
import { readOut } from "../tables/rules";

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
  /** What `account` may still win at tables today. */
  tableWin(account: string): number;
}

export interface Payouts {
  /** Per staked account: what it gets back from escrow (stake plus or minus). */
  payouts: { account: string; amount: number }[];
  /** The coins that moved, after the caps. */
  flows: Flow[];
  /** Flows a cap cut, for the flag table: [winner, loser]. */
  cut: [string, string][];
}

export const NO_LIMITS: Limits = { pair: () => Infinity, tableWin: () => Infinity };

const SEATS = 6;
const IN = 3 * SEATS + SEATS * SEATS + SEATS;

/** The coins each staked player gets back (`arcade_core::settle::payouts` in the server's wasm; `crates/core/src/settle.rs` gives each step); throws on a bad unit or units, as the wasm refuses them. */
export function payouts(units: number[], unit: number, staked: StakedSeat[], limits: Limits = NO_LIMITS): Payouts {
  if (units.length > SEATS || staked.length > SEATS) throw new Error("at most 6 seats");
  const input = new Float64Array(IN);
  units.forEach((u, i) => (input[i] = typeof u === "number" ? u : NaN));
  staked.forEach((s, i) => {
    input[SEATS + i] = s.seat;
    input[2 * SEATS + i] = s.hold;
    input[3 * SEATS + SEATS * SEATS + i] = limits.tableWin(s.account);
    staked.forEach((t, j) => {
      if (i !== j) input[3 * SEATS + i * SEATS + j] = limits.pair(s.account, t.account);
    });
  });
  const n = guarded(() => {
    const ex = core();
    const at = ex.st_in_ptr();
    new Float64Array(ex.memory.buffer, at, IN).set(input);
    return ex.st_payouts(units.length, staked.length, typeof unit === "number" ? unit : NaN);
  });
  if (n === -1) throw new Error("unit must be a positive integer");
  if (n === -2) throw new Error("units must be integers");
  if (n < 0) throw new Error("at most 6 seats");
  const out = JSON.parse(readOut(n)) as { payouts: number[]; flows: [number, number, number][]; cut: [number, number][] };
  return {
    payouts: staked.map((s, i) => ({ account: s.account, amount: out.payouts[i] })),
    flows: out.flows.map(([i, j, amount]) => ({ from: staked[i].account, to: staked[j].account, amount })),
    cut: out.cut.map(([winner, loser]) => [staked[winner].account, staked[loser].account]),
  };
}
