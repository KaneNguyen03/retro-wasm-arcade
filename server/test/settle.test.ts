// From the rules' units to coins (src/tables/settle.ts): zero-sum over the
// stakes held, a loser never pays more than its stake, only staked players
// take part, and the caps against chip dumping cut flows.
import { describe, expect, it } from "vitest";
import { payouts, StakedSeat } from "../src/tables/settle";

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

function seats(...accounts: (string | null)[]): StakedSeat[] {
  return accounts.flatMap((a, seat) => (a ? [{ seat, account: a, hold: 100 }] : []));
}

describe("payouts", () => {
  it("four staked players: units times the unit, zero-sum", () => {
    const r = payouts([2, 1, -1, -2], 10, seats("a", "b", "c", "d"));
    expect(r.payouts.map((p) => p.amount)).toEqual([120, 110, 90, 80]);
    expect(sum(r.payouts.map((p) => p.amount))).toBe(400);
  });

  it("a loser pays at most its stake, and the winners share what was paid", () => {
    // d owes 2 + 12 units = 140 coins but only 100 are held.
    const r = payouts([14, 1, -1, -14], 10, seats("a", "b", "c", "d"));
    const amounts = r.payouts.map((p) => p.amount);
    expect(amounts[3]).toBe(0);
    expect(amounts[2]).toBe(90);
    expect(sum(amounts)).toBe(400);
    expect(amounts[0]).toBeGreaterThan(amounts[1]);
  });

  it("bots and unstaked seats neither pay nor are paid", () => {
    // Seat 0 (staked) wins 2 units from seat 3, a bot: nothing moves.
    let r = payouts([2, 1, -1, -2], 10, seats("a", "b", null, null));
    expect(r.payouts.map((p) => p.amount)).toEqual([100, 100]);
    expect(r.flows).toEqual([]);
    // Two staked players, one lost 1 to the other: 10 coins move.
    r = payouts([2, -1, 1, -2], 10, seats(null, "b", "c", null));
    expect(r.payouts).toEqual([
      { account: "b", amount: 90 },
      { account: "c", amount: 110 },
    ]);
  });

  it("random settlements always balance and stay within the stakes", () => {
    let x = 7;
    const rnd = (n: number) => ((x = (x * 1103515245 + 12345) % 2 ** 31), x % n);
    for (let k = 0; k < 2000; k++) {
      const units = [rnd(30) - 15, rnd(30) - 15, rnd(30) - 15];
      units.push(-sum(units));
      const holds = [10 + rnd(200), 10 + rnd(200), 10 + rnd(200), 10 + rnd(200)];
      const staked = ["a", "b", "c", "d"].map((account, seat) => ({ seat, account, hold: holds[seat] })).filter(() => rnd(4) > 0);
      const r = payouts(units, 1 + rnd(20), staked, { pair: () => rnd(300), privateWin: () => (rnd(2) ? Infinity : rnd(500)) });
      expect(sum(r.payouts.map((p) => p.amount))).toBe(sum(staked.map((s) => s.hold)));
      for (const p of r.payouts) expect(p.amount).toBeGreaterThanOrEqual(0);
      // Nobody gains when the rules say they lost, nor loses when they won.
      staked.forEach((s, i) => {
        if (units[s.seat] <= 0) expect(r.payouts[i].amount).toBeLessThanOrEqual(s.hold);
        if (units[s.seat] >= 0) expect(r.payouts[i].amount).toBeGreaterThanOrEqual(s.hold);
      });
    }
  });

  it("the pair cap and the private-room cap cut flows and say so", () => {
    const r = payouts([2, 1, -1, -2], 10, seats("a", "b", "c", "d"), {
      pair: (from, to) => (from === "d" && to === "a" ? 5 : Infinity),
      privateWin: (a) => (a === "b" ? 4 : Infinity),
    });
    const flow = (f: string, t: string) => r.flows.find((x) => x.from === f && x.to === t)?.amount ?? 0;
    expect(flow("d", "a")).toBe(5);
    expect(flow("c", "b") + flow("d", "b")).toBeLessThanOrEqual(4);
    expect(r.cut.some(([w, l]) => w === "a" && l === "d")).toBe(true);
    expect(sum(r.payouts.map((p) => p.amount))).toBe(400);
  });

  it("refuses a unit that is not a positive integer", () => {
    expect(() => payouts([0, 0, 0, 0], 0, [])).toThrow();
    expect(() => payouts([0, 0, 0, 0], 1.5, [])).toThrow();
  });
});
