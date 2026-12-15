// The coins side of the tables (src/coins/escrow.ts and the `extra`
// statements of settleHand): everything in one transaction, the pair caps
// against chip dumping, and flags.
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { CoinError, holdStakes, settleHand } from "../src/coins/coins";
import { eligibility, settle, STAKE_RULES } from "../src/coins/escrow";
import { ROOMS } from "../src/tables/config";
import { dayOf, weekOf } from "../src/shared/time";
import { newAccount, MONDAY, HOUR, DAY } from "./helpers";
import coreWasm from "../src/core.wasm";
import { useModule } from "../src/core";
import paytrapWasm from "./paytrap.wasm";

const NOW = MONDAY + 10 * HOUR;

async function staker(coins = 1000) {
  const a = await newAccount(NOW);
  await env.DB.prepare("UPDATE accounts SET created_at = 0, runs = 10, coins = ? WHERE id = ?").bind(coins, a.id).run();
  return a.id;
}

const balance = async (id: string) => (await env.DB.prepare("SELECT coins FROM accounts WHERE id = ?").bind(id).first<{ coins: number }>())!.coins;

describe("escrow for tables", () => {
  it("a failing statement in the settlement's transaction rolls back the whole settlement", async () => {
    const [a, b] = [await staker(), await staker()];
    await holdStakes(env.DB, "atomic-1", "silver", [{ account: a, amount: 100 }, { account: b, amount: 100 }], NOW);
    // A pair row whose cap the extra statement breaks.
    const bad = env.DB.prepare("INSERT INTO coin_pairs (period, a, b, net, cap) VALUES ('d:1', 'x', 'y', 500, 200)");
    await expect(settleHand(env.DB, "atomic-1", [{ account: a, amount: 200 }, { account: b, amount: 0 }], NOW, [bad])).rejects.toThrow(CoinError);
    expect(await balance(a)).toBe(900);
    expect(await balance(b)).toBe(900);
    const holds = await env.DB.prepare("SELECT COUNT(*) AS n FROM coin_holds WHERE ref = 'atomic-1'").first<{ n: number }>();
    expect(holds!.n).toBe(2);
    const ledger = await env.DB.prepare("SELECT COUNT(*) AS n FROM coin_ledger WHERE ref = 'atomic-1' AND reason = 'settle'").first<{ n: number }>();
    expect(ledger!.n).toBe(0);
    // And it can still be settled properly afterwards, once.
    await settleHand(env.DB, "atomic-1", [{ account: a, amount: 150 }, { account: b, amount: 50 }], NOW);
    expect(await balance(a)).toBe(1050);
    await expect(settleHand(env.DB, "atomic-1", [{ account: a, amount: 150 }, { account: b, amount: 50 }], NOW)).rejects.toThrow(CoinError);
  });

  it("a wasm trap while settling loses nothing: no payout, no hold released, and the hand settles once afterwards", async () => {
    const [a, b] = [await staker(), await staker()];
    const rules = ROOMS.standard;
    await holdStakes(env.DB, "trap-1", rules.coinTier, [{ account: a, amount: 100 }, { account: b, amount: 100 }], NOW);
    const staked = [
      { seat: 0, account: a, hold: 100 },
      { seat: 2, account: b, hold: 100 },
    ];
    useModule(paytrapWasm);
    try {
      await expect(settle(env.DB, "trap-1", [2, 1, -1, -2], rules, staked, NOW)).rejects.toThrow(WebAssembly.RuntimeError);
    } finally {
      useModule(coreWasm);
    }
    expect([await balance(a), await balance(b)]).toEqual([900, 900]);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM coin_holds WHERE ref = 'trap-1'").first<{ n: number }>())!.n).toBe(2);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM coin_ledger WHERE ref = 'trap-1' AND reason = 'settle'").first<{ n: number }>())!.n).toBe(0);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM coin_pairs WHERE (a = ?1 AND b = ?2) OR (a = ?2 AND b = ?1)").bind(a, b).first<{ n: number }>())!.n).toBe(0);
    const r = await settle(env.DB, "trap-1", [2, 1, -1, -2], rules, staked, NOW);
    expect(r.status).toBe("settled");
    expect([await balance(a), await balance(b)]).toEqual([1010, 990]);
    expect((await settle(env.DB, "trap-1", [2, 1, -1, -2], rules, staked, NOW)).status).toBe("already");
  });

  it("a hand D1 already settled answers 'already' when a retry's payout wasm traps, and moves nothing", async () => {
    const [a, b] = [await staker(), await staker()];
    const rules = ROOMS.standard;
    await holdStakes(env.DB, "trap-2", rules.coinTier, [{ account: a, amount: 100 }, { account: b, amount: 100 }], NOW);
    const staked = [
      { seat: 0, account: a, hold: 100 },
      { seat: 2, account: b, hold: 100 },
    ];
    const first = await settle(env.DB, "trap-2", [2, 1, -1, -2], rules, staked, NOW);
    expect(first.status).toBe("settled");
    useModule(paytrapWasm);
    let again;
    try {
      again = await settle(env.DB, "trap-2", [2, 1, -1, -2], rules, staked, NOW);
    } finally {
      useModule(coreWasm);
    }
    expect(again.status).toBe("already");
    const byAccount = (r: { payouts: { account: string; amount: number }[] }) => Object.fromEntries(r.payouts.map((p) => [p.account, p.amount]));
    expect(byAccount(again)).toEqual(byAccount(first));
    expect([await balance(a), await balance(b)]).toEqual([1010, 990]);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM coin_ledger WHERE ref = 'trap-2' AND reason = 'settle'").first<{ n: number }>())!.n).toBe(2);
  });

  it("settle(): units to coins, the pair counters in the same transaction, at most once", async () => {
    const [a, b] = [await staker(), await staker()];
    const rules = ROOMS.standard;
    await holdStakes(env.DB, "s-1", rules.coinTier, [{ account: a, amount: 100 }, { account: b, amount: 100 }], NOW);
    const staked = [
      { seat: 0, account: a, hold: 100 },
      { seat: 2, account: b, hold: 100 },
    ];
    // a 1st (+2), b 3rd (-1), bots 2nd and 4th: b pays a 10 coins.
    const r = await settle(env.DB, "s-1", [2, 1, -1, -2], rules, staked, NOW);
    expect(r.status).toBe("settled");
    expect(await balance(a)).toBe(1010);
    expect(await balance(b)).toBe(990);
    const pairs = (await env.DB.prepare("SELECT period, net FROM coin_pairs WHERE (a = ?1 AND b = ?2) OR (a = ?2 AND b = ?1)").bind(a, b).all<{ period: string; net: number }>()).results;
    expect(pairs.length).toBe(2);
    expect(Math.abs(pairs[0].net)).toBe(10);
    expect((await settle(env.DB, "s-1", [2, 1, -1, -2], rules, staked, NOW)).status).toBe("already");
    expect(await balance(a)).toBe(1010);
  });

  it("the pair cap: coins between two accounts stop at the daily cap, and the pair is flagged", async () => {
    const [main, puppet] = [await staker(), await staker()];
    const rules = ROOMS.masters;
    let moved = 0;
    for (let k = 0; k < 4; k++) {
      const ref = `dump-${k}`;
      await holdStakes(env.DB, ref, rules.coinTier, [{ account: main, amount: 150 }, { account: puppet, amount: 150 }], NOW);
      // The puppet loses on purpose: 4th against 1st with left-overs, the most there is.
      await settle(env.DB, ref, [12, 0, 0, -12], rules, [
        { seat: 0, account: main, hold: 150 },
        { seat: 3, account: puppet, hold: 150 },
      ], NOW);
      moved = (await balance(main)) - 1000;
    }
    expect(moved).toBe(STAKE_RULES.pairPerDay);
    expect(await balance(puppet)).toBe(1000 - STAKE_RULES.pairPerDay);
    const flags = await env.DB.prepare("SELECT COUNT(*) AS n FROM coin_flags WHERE winner = ? AND loser = ?").bind(main, puppet).first<{ n: number }>();
    expect(flags!.n).toBeGreaterThan(0);
  });

  it("any table: one account wins at most the table cap a day, from any number of puppets", async () => {
    const main = await staker();
    const rules = ROOMS.masters;
    for (let k = 0; k < 6; k++) {
      const puppet = await staker();
      const ref = `priv-${k}`;
      await holdStakes(env.DB, ref, rules.coinTier, [{ account: main, amount: 150 }, { account: puppet, amount: 150 }], NOW);
      await settle(env.DB, ref, [12, 0, 0, -12], rules, [
        { seat: 0, account: main, hold: 150 },
        { seat: 3, account: puppet, hold: 150 },
      ], NOW);
    }
    expect((await balance(main)) - 1000).toBe(STAKE_RULES.tableWinPerDay);
  });

  it("eligibility: age, runs, coins and the daily loss cap", async () => {
    const ok = await staker();
    const young = (await newAccount(NOW)).id;
    const poor = await staker(10);
    const capped = await staker();
    await env.DB.prepare("UPDATE accounts SET coin_day = ?, coin_day_loss = 1950 WHERE id = ?").bind(dayOf(NOW), capped).run();
    const lazy = await staker();
    await env.DB.prepare("UPDATE accounts SET runs = 0 WHERE id = ?").bind(lazy).run();
    const r = await eligibility(env.DB, [ok, young, poor, capped, lazy, "nobody"], ROOMS.standard, NOW);
    expect(r.stakes).toEqual([{ account: ok, amount: 100 }]);
    expect(Object.fromEntries(r.refused)).toEqual({ [young]: "new_account", [poor]: "no_coins", [capped]: "loss_cap", [lazy]: "few_runs", nobody: "unknown_account" });
  });
});

describe("a retried settlement", () => {
  it("reports what was paid, read from the ledger", async () => {
    const [a, b] = [await staker(), await staker()];
    const rules = ROOMS.standard;
    await holdStakes(env.DB, "retry-1", rules.coinTier, [{ account: a, amount: 100 }, { account: b, amount: 100 }], NOW);
    const staked = [
      { seat: 0, account: a, hold: 100 },
      { seat: 2, account: b, hold: 100 },
    ];
    const first = await settle(env.DB, "retry-1", [2, 1, -1, -2], rules, staked, NOW);
    const again = await settle(env.DB, "retry-1", [2, 1, -1, -2], rules, staked, NOW);
    expect(again.status).toBe("already");
    expect(new Map(again.payouts.map((p) => [p.account, p.amount]))).toEqual(new Map(first.payouts.map((p) => [p.account, p.amount])));
  });
});

const pairRows = async (x: string, y: string) =>
  new Map(
    (await env.DB.prepare("SELECT period, net FROM coin_pairs WHERE (a = ?1 AND b = ?2) OR (a = ?2 AND b = ?1)").bind(x, y).all<{ period: string; net: number }>()).results.map((r) => [r.period, Math.abs(r.net)]),
  );

const flags = async (where: string, ...binds: string[]) => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM coin_flags WHERE ${where}`).bind(...binds).first<{ n: number }>())!.n;

describe("SV-T-20: the weekly pair cap", () => {
  it("coins between one pair stop at 200 a day and 600 a week, and start again the next Monday", async () => {
    const [main, puppet] = [await staker(), await staker()];
    const rules = ROOMS.masters;
    const staked = [
      { seat: 0, account: main, hold: 150 },
      { seat: 3, account: puppet, hold: 150 },
    ];
    const gains: number[] = [];
    const balances: Record<number, [number, number]> = {};
    for (const d of [0, 1, 2, 3, 7]) {
      const start = await balance(main);
      for (const k of [0, 1]) {
        const now = NOW + d * DAY;
        const ref = `wk-${d}-${k}`;
        await holdStakes(env.DB, ref, rules.coinTier, [{ account: main, amount: 150 }, { account: puppet, amount: 150 }], now);
        await settle(env.DB, ref, [12, 0, 0, -12], rules, staked, now);
      }
      gains.push((await balance(main)) - start);
      balances[d] = [await balance(main), await balance(puppet)];
    }
    expect(gains).toEqual([200, 200, 200, 0, 200]);
    expect(balances[3]).toEqual([1600, 400]);
    expect(balances[7]).toEqual([1800, 200]);
    const rows = await pairRows(main, puppet);
    for (const d of [0, 1, 2, 7]) expect(rows.get(`d:${dayOf(NOW + d * DAY)}`)).toBe(200);
    expect(rows.has(`d:${dayOf(NOW + 3 * DAY)}`)).toBe(false);
    expect(rows.get(`w:${weekOf(NOW)}`)).toBe(600);
    expect(rows.get(`w:${weekOf(NOW + 7 * DAY)}`)).toBe(200);
    expect(await flags("winner = ? AND loser = ?", main, puppet)).toBe(6);
  });
});

describe("SV-T-M5: a pair cap conflict with another table", () => {
  async function capped() {
    const [main, puppet] = [await staker(), await staker()];
    const [a, b] = [main, puppet].sort();
    const net = a === puppet ? 200 : -200;
    await env.DB.batch([
      env.DB.prepare("INSERT INTO coin_pairs (period, a, b, net, cap) VALUES (?, ?, ?, ?, 200)").bind(`d:${dayOf(NOW)}`, a, b, net),
      env.DB.prepare("INSERT INTO coin_pairs (period, a, b, net, cap) VALUES (?, ?, ?, ?, 600)").bind(`w:${weekOf(NOW)}`, a, b, net),
    ]);
    return { main, puppet };
  }

  function staleLimits(stale: (n: number) => boolean) {
    const seen = { n: 0 };
    const db = new Proxy(env.DB, {
      get(t, k) {
        if (k === "prepare")
          return (sql: string) => (sql.startsWith("SELECT period, a, b, net FROM coin_pairs") && stale(seen.n++) ? { bind: () => ({ all: async () => ({ results: [] }) }) } : t.prepare(sql));
        const v = (t as any)[k];
        return typeof v === "function" ? v.bind(t) : v;
      },
    });
    return { db, seen };
  }

  it("is retried with fresh counters and moves nothing past the cap", async () => {
    const { main, puppet } = await capped();
    await holdStakes(env.DB, "cc-1", "gold", [{ account: main, amount: 150 }, { account: puppet, amount: 150 }], NOW);
    const { db, seen } = staleLimits((n) => n === 0);
    const r = await settle(db, "cc-1", [12, 0, 0, -12], ROOMS.masters, [{ seat: 0, account: main, hold: 150 }, { seat: 3, account: puppet, hold: 150 }], NOW);
    expect(r.status).toBe("settled");
    expect(new Map(r.payouts.map((p) => [p.account, p.amount]))).toEqual(new Map([[main, 150], [puppet, 150]]));
    expect([await balance(main), await balance(puppet)]).toEqual([1000, 1000]);
    expect(await pairRows(main, puppet)).toEqual(new Map([[`d:${dayOf(NOW)}`, 200], [`w:${weekOf(NOW)}`, 200]]));
    expect(seen.n).toBe(2);
    expect(await flags("ref = ?", "cc-1")).toBe(1);
  });

  it("after three conflicts every stake is paid back and nothing else changes", async () => {
    const { main, puppet } = await capped();
    await holdStakes(env.DB, "cc-2", "gold", [{ account: main, amount: 150 }, { account: puppet, amount: 150 }], NOW);
    const { db, seen } = staleLimits(() => true);
    const r = await settle(db, "cc-2", [12, 0, 0, -12], ROOMS.masters, [{ seat: 0, account: main, hold: 150 }, { seat: 3, account: puppet, hold: 150 }], NOW);
    expect(r.status).toBe("settled");
    expect(seen.n).toBe(3);
    expect([await balance(main), await balance(puppet)]).toEqual([1000, 1000]);
    expect(await pairRows(main, puppet)).toEqual(new Map([[`d:${dayOf(NOW)}`, 200], [`w:${weekOf(NOW)}`, 200]]));
    expect(await flags("ref = ?", "cc-2")).toBe(0);
  });
});
