// From the rules' units to coins (src/tables/settle.ts): zero-sum over the
// stakes held, a loser never pays more than its stake, only staked players
// take part, and the caps against chip dumping cut flows.
import { describe, expect, it } from "vitest";
import { Flow, Limits, NO_LIMITS, Payouts, payouts, StakedSeat } from "../src/tables/settle";

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

function seats(...accounts: (string | null)[]): StakedSeat[] {
  return accounts.flatMap((a, seat) => (a ? [{ seat, account: a, hold: 100 }] : []));
}

interface Case {
  units: number[];
  unit: number;
  staked: StakedSeat[];
  pair: number[][];
  win: number[];
}

function attempt(f: () => Payouts): { ok: Payouts } | { error: string } {
  try {
    return { ok: f() };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

function mulberry32(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function tieDecides(c: Case): boolean {
  const result = c.staked.map((s) => c.units[s.seat] * c.unit);
  const loss = result.map((r, i) => (r < 0 ? Math.min(-r, c.staked[i].hold) : 0));
  const owed = result.map((r) => (r > 0 ? r : 0));
  const moved = Math.min(loss.reduce((a, b) => a + b, 0), owed.reduce((a, b) => a + b, 0));
  return [loss, owed].some((weights) => {
    const total = weights.reduce((a, b) => a + b, 0);
    if (moved === 0 || total === 0) return false;
    const exact = weights.map((w) => (w * moved) / total);
    const left = moved - exact.map(Math.floor).reduce((a, b) => a + b, 0);
    const rest = exact.map((e) => e - Math.floor(e)).sort((a, b) => b - a);
    return left > 0 && left < rest.length && rest[left - 1] === rest[left];
  });
}

function oldApportion(total: number, weights: number[]): number[] {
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

function oldPayouts(units: number[], unit: number, staked: StakedSeat[], limits: Limits = NO_LIMITS): Payouts {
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

  const pays = oldApportion(moved, loss);
  const gets = oldApportion(moved, owed);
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
  for (let j = 0; j < staked.length; j++) {
    const incoming = flows.reduce((sum, row) => sum + row[j], 0);
    if (incoming === 0) continue;
    const room = Math.max(0, limits.tableWin(staked[j].account));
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

  it("gives the coins the TypeScript it replaced gave on 10,000 seeded settlements, and conserves the coins held", () => {
    const cases: Case[] = [];
    let x = 7;
    const rnd = (n: number) => ((x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff), x % n);
    for (let k = 0; k < 2000; k++) {
      const units = [rnd(30) - 15, rnd(30) - 15, rnd(30) - 15];
      units.push(-sum(units));
      const holds = [10 + rnd(200), 10 + rnd(200), 10 + rnd(200), 10 + rnd(200)];
      const staked = ["a", "b", "c", "d"].map((account, seat) => ({ seat, account, hold: holds[seat] })).filter(() => rnd(4) > 0);
      const pair = staked.map(() => staked.map(() => rnd(300)));
      const win = staked.map(() => (rnd(2) ? Infinity : rnd(500)));
      cases.push({ units, unit: 1 + rnd(20), staked, pair, win });
    }
    const r = mulberry32(42);
    const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
    const room = (cap: number) => {
      const p = r();
      return p < 0.3 ? Infinity : p < 0.33 ? NaN : p < 0.43 ? int(-50, -1) : p < 0.58 ? int(0, cap) + 0.5 : int(0, cap);
    };
    for (let k = 0; k < 8000; k++) {
      const seats = int(2, 6);
      const units = Array.from({ length: seats }, () => int(-20, 20));
      if (r() < 0.8) units[seats - 1] = -sum(units.slice(0, -1));
      const staked: StakedSeat[] = [];
      for (let seat = 0; seat < seats; seat++) if (r() < 0.75) staked.push({ seat, account: `p${seat}`, hold: r() < 0.2 ? int(0, 30) : int(0, 300) });
      let unit = int(1, 50);
      const odd = r();
      if (odd < 0.01) unit = [0, -5, 1.5, NaN][int(0, 3)];
      else if (odd < 0.02 && staked.length) units[staked[0].seat] += 0.5;
      else if (odd < 0.03 && staked.length) staked[0] = { ...staked[0], seat: seats + int(0, 2) };
      cases.push({ units, unit, staked, pair: staked.map(() => staked.map(() => room(300))), win: staked.map(() => room(500)) });
    }
    const seen = { errors: new Set<string>(), moved: 0, short: 0, unstaked: 0, ties: 0, pairCuts: 0, fractionalWinCuts: 0, outOfRange: 0 };
    for (const [k, c] of cases.entries()) {
      const at = (account: string) => c.staked.findIndex((s) => s.account === account);
      const limits: Limits = { pair: (from, to) => c.pair[at(from)][at(to)], tableWin: (account) => c.win[at(account)] };
      const want = attempt(() => oldPayouts(c.units, c.unit, c.staked, limits));
      const got = attempt(() => payouts(c.units, c.unit, c.staked, limits));
      expect(got, `case ${k}`).toEqual(want);
      if (!("ok" in got)) {
        seen.errors.add(got.error);
        if (c.staked.some((s) => s.seat >= c.units.length)) seen.outOfRange++;
        continue;
      }
      const p = got.ok;
      expect(sum(p.payouts.map((x) => x.amount)), `case ${k}: coins conserved`).toBe(sum(c.staked.map((s) => s.hold)));
      c.staked.forEach((s, i) => {
        const amount = p.payouts[i].amount;
        expect(amount).toBeGreaterThanOrEqual(0);
        if (c.units[s.seat] <= 0) expect(amount).toBeLessThanOrEqual(s.hold);
        if (c.units[s.seat] >= 0) expect(amount).toBeGreaterThanOrEqual(s.hold);
        if (c.units[s.seat] * c.unit < -s.hold) seen.short++;
        const incoming = sum(p.flows.filter((f) => f.to === s.account).map((f) => f.amount));
        if (!Number.isNaN(c.win[i])) expect(incoming).toBeLessThanOrEqual(Math.max(0, c.win[i]));
      });
      for (const f of p.flows) {
        const room = c.pair[at(f.from)][at(f.to)];
        if (!Number.isNaN(room)) expect(f.amount).toBeLessThanOrEqual(Math.max(0, Math.floor(room)));
      }
      if (p.flows.length) seen.moved++;
      if (c.staked.length < c.units.length) seen.unstaked++;
      if (tieDecides(c)) seen.ties++;
      const noPairCap: Limits = { pair: () => Infinity, tableWin: limits.tableWin };
      if (JSON.stringify(oldPayouts(c.units, c.unit, c.staked, noPairCap)) !== JSON.stringify(p)) seen.pairCuts++;
      const wholeWinRoom: Limits = { pair: limits.pair, tableWin: (account) => Math.floor(limits.tableWin(account)) };
      if (JSON.stringify(oldPayouts(c.units, c.unit, c.staked, wholeWinRoom)) !== JSON.stringify(p)) seen.fractionalWinCuts++;
    }
    expect(cases.length).toBe(10_000);
    expect([...seen.errors].sort()).toEqual(["unit must be a positive integer", "units must be integers"]);
    expect(seen.moved).toBeGreaterThan(6_000);
    expect(Object.fromEntries(Object.entries(seen).filter(([k]) => k !== "errors" && k !== "moved").map(([k, v]) => [k, (v as number) > 0]))).toEqual({
      short: true,
      unstaked: true,
      ties: true,
      pairCuts: true,
      fractionalWinCuts: true,
      outOfRange: true,
    });
  });

  it("the pair cap and the private-room cap cut flows and say so", () => {
    const r = payouts([2, 1, -1, -2], 10, seats("a", "b", "c", "d"), {
      pair: (from, to) => (from === "d" && to === "a" ? 5 : Infinity),
      tableWin: (a) => (a === "b" ? 4 : Infinity),
    });
    const flow = (f: string, t: string) => r.flows.find((x) => x.from === f && x.to === t)?.amount ?? 0;
    expect(flow("d", "a")).toBe(5);
    expect(flow("c", "b") + flow("d", "b")).toBeLessThanOrEqual(4);
    expect(r.cut.some(([w, l]) => w === "a" && l === "d")).toBe(true);
    expect(sum(r.payouts.map((p) => p.amount))).toBe(400);
  });

  it("refuses a unit that is not a positive integer, and units that are not numbers", () => {
    expect(() => payouts([0, 0, 0, 0], 0, [])).toThrow();
    expect(() => payouts([0, 0, 0, 0], 1.5, [])).toThrow();
    expect(() => payouts([0, 0, 0, 0], "10" as unknown as number, seats("a", "b"))).toThrow("unit must be a positive integer");
    expect(() => payouts([null, 0, 0, 0] as unknown as number[], 10, seats("a", "b"))).toThrow("units must be integers");
    expect(() => payouts(["3", 0, 0, 0] as unknown as number[], 10, seats("a", "b"))).toThrow("units must be integers");
  });
});
