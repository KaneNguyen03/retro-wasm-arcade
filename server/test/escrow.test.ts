// The coins side of the tables (src/tables/escrow.ts and the `extra`
// statements of settleHand): everything in one transaction, the pair caps
// against chip dumping, and flags.
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { CoinError, holdStakes, settleHand } from "../src/coins";
import { eligibility, settle, STAKE_RULES } from "../src/tables/escrow";
import { ROOMS } from "../src/tables/config";
import { dayOf } from "../src/time";
import { newAccount, MONDAY, HOUR } from "./helpers";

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
