import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { COINS, CoinError, holdStakes, refundHand, refundStaleHands, settleHand, TIERS } from "../src/coins/coins";
import { cleanUp } from "../src/index";
import { call, DAY, HOUR, MINUTE, MONDAY, newAccount, play } from "./helpers";

const NOW = MONDAY + 10 * HOUR;

async function coins(key: string, now = NOW) {
  return (await call("POST", "/v1/coins", { key, now, form: "body" })).data;
}

/** An account with the floor's worth of coins from its daily claim. */
async function funded(now = NOW) {
  const a = await newAccount(now);
  const res = await call("POST", "/v1/coins/daily", { key: a.key, now });
  expect(res.status).toBe(200);
  return a;
}

async function reason(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "ok";
  } catch (e) {
    expect(e).toBeInstanceOf(CoinError);
    return (e as Error).message;
  }
}

async function ledgerOf(id: string) {
  return (await env.DB.prepare("SELECT reason, amount, balance_after AS after, ref FROM coin_ledger WHERE account_id = ? ORDER BY id").bind(id).all<{ reason: string; amount: number; after: number; ref: string }>()).results;
}

describe("earning coins", () => {
  it("starts at 0; the daily claim gives the bonus and tops up to the floor, once a day", async () => {
    const a = await newAccount();
    expect((await coins(a.key)).coins).toBe(0);
    const first = await call("POST", "/v1/coins/daily", { key: a.key, now: NOW });
    expect(first.data).toEqual({ bonus: COINS.dailyBonus, topup: COINS.floor - COINS.dailyBonus, coins: COINS.floor });
    expect((await call("POST", "/v1/coins/daily", { key: a.key, now: NOW + HOUR })).status).toBe(409);
    expect(await ledgerOf(a.id)).toEqual([
      { reason: "daily_login", amount: 50, after: 50, ref: expect.stringMatching(/^day:/) },
      { reason: "topup", amount: 450, after: 500, ref: expect.stringMatching(/^day:/) },
    ]);
    // The next day in Vietnam: the bonus, and no top-up above the floor.
    const next = await call("POST", "/v1/coins/daily", { key: a.key, now: NOW + DAY });
    expect(next.data).toEqual({ bonus: 50, topup: 0, coins: 550 });
  });

  it("tops up only once a day, even after the balance falls again", async () => {
    const a = await funded();
    const b = await funded();
    await holdStakes(env.DB, "claim-twice", "silver", [{ account: a.id, amount: 200 }, { account: b.id, amount: 200 }], NOW);
    await settleHand(env.DB, "claim-twice", [{ account: b.id, amount: 400 }], NOW);
    expect((await coins(a.key)).coins).toBe(300);
    expect((await call("POST", "/v1/coins/daily", { key: a.key, now: NOW + MINUTE })).status).toBe(409);
    expect((await coins(a.key)).coins).toBe(300);
  });

  it("gives one daily bonus even for two claims at once", async () => {
    const a = await newAccount();
    const both = await Promise.all([call("POST", "/v1/coins/daily", { key: a.key }), call("POST", "/v1/coins/daily", { key: a.key })]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await coins(a.key)).coins).toBe(COINS.floor);
  });

  it("gives a coin per point for runs, within a daily cap, and keeps points apart", async () => {
    const a = await newAccount();
    const run = await play(a.key, "star_flock", 100_000, { seconds: 300 });
    expect(run.data).toMatchObject({ points: 55, coinsEarned: 55, coins: 55, total: 55 });
    let earned = 55;
    for (let i = 1; i < 8; i++) {
      const r = await play(a.key, "star_flock", 100_000, { start: NOW + i * MINUTE, seconds: 300 });
      earned += r.data.coinsEarned;
    }
    expect(earned).toBe(COINS.playPerDay);
    const c = await coins(a.key);
    expect(c).toMatchObject({ coins: COINS.playPerDay, playToday: COINS.playPerDay });
    // Points kept going; coins stopped at the cap.
    expect((await call("POST", "/v1/me", { key: a.key })).data.total).toBeGreaterThan(COINS.playPerDay);
  });

  it("has no way to send, buy or sell coins", async () => {
    const a = await funded();
    for (const path of ["/v1/coins/send", "/v1/coins/transfer", "/v1/coins/gift", "/v1/coins/buy", "/v1/coins/purchase", "/v1/coins/redeem"]) {
      expect((await call("POST", path, { key: a.key, body: { to: "x", amount: 10 } })).status, path).toBe(404);
    }
  });
});

describe("the coin ledger", () => {
  it("is append-only", async () => {
    const a = await funded();
    await expect(env.DB.prepare("UPDATE coin_ledger SET amount = 999999 WHERE account_id = ?").bind(a.id).run()).rejects.toThrow(/append-only/);
    await expect(env.DB.prepare("DELETE FROM coin_ledger WHERE account_id = ?").bind(a.id).run()).rejects.toThrow(/append-only/);
  });

  it("never lets a balance go below zero", async () => {
    const a = await funded();
    await expect(env.DB.prepare("UPDATE accounts SET coins = coins - 501 WHERE id = ?").bind(a.id).run()).rejects.toThrow(/CHECK/);
  });

  it("has its loss cap in the database equal to the code's", async () => {
    const row = await env.DB.prepare("SELECT value FROM coin_settings WHERE key = 'max_loss_per_day'").first<{ value: number }>();
    expect(row!.value).toBe(COINS.maxLossPerDay);
  });
});

describe("stakes at a table", () => {
  it("are held all at once, settled zero-sum, and logged", async () => {
    const [p1, p2, p3] = await Promise.all([funded(), funded(), funded()]);
    const ref = "table-1:hand-1";
    await holdStakes(env.DB, ref, "silver", [
      { account: p1.id, amount: 100 },
      { account: p2.id, amount: 100 },
      { account: p3.id, amount: 100 },
    ], NOW);
    expect((await coins(p1.key)).coins).toBe(400);
    expect((await coins(p1.key)).lostToday).toBe(100);
    await settleHand(env.DB, ref, [{ account: p1.id, amount: 300 }], NOW + MINUTE);
    expect((await coins(p1.key)).coins).toBe(700);
    expect((await coins(p2.key)).coins).toBe(400);
    expect((await coins(p1.key)).lostToday).toBe(0);
    expect((await coins(p2.key)).lostToday).toBe(100);
    expect((await ledgerOf(p2.id)).slice(-2)).toEqual([
      { reason: "stake_hold", amount: -100, after: 400, ref },
      { reason: "settle", amount: 0, after: 400, ref },
    ]);
    // Once only.
    expect(await reason(settleHand(env.DB, ref, [{ account: p2.id, amount: 300 }], NOW + 2 * MINUTE))).toBe("no_such_hand");
    expect((await coins(p2.key)).coins).toBe(400);
  });

  it("refuse payouts that create coins, pay strangers or do not add up", async () => {
    const [p1, p2, outsider] = await Promise.all([funded(), funded(), funded()]);
    const ref = "table-2:hand-1";
    await holdStakes(env.DB, ref, "bronze", [{ account: p1.id, amount: 50 }, { account: p2.id, amount: 50 }], NOW);
    expect(await reason(settleHand(env.DB, ref, [{ account: p1.id, amount: 101 }], NOW))).toBe("payouts_must_equal_stakes");
    expect(await reason(settleHand(env.DB, ref, [{ account: p1.id, amount: 99 }], NOW))).toBe("payouts_must_equal_stakes");
    expect(await reason(settleHand(env.DB, ref, [{ account: outsider.id, amount: 100 }], NOW))).toBe("bad_payouts");
    expect(await reason(settleHand(env.DB, ref, [{ account: p1.id, amount: -5 }, { account: p2.id, amount: 105 }], NOW))).toBe("bad_payouts");
    // Nothing moved.
    expect((await coins(p1.key)).coins).toBe(450);
    expect((await coins(outsider.key)).coins).toBe(500);
  });

  it("are held for everyone or no one", async () => {
    const rich = await funded();
    const poor = await newAccount();
    const ref = "table-3:hand-1";
    expect(await reason(holdStakes(env.DB, ref, "bronze", [{ account: rich.id, amount: 50 }, { account: poor.id, amount: 50 }], NOW))).toBe("not_enough_coins_or_daily_loss_cap");
    expect((await coins(rich.key)).coins).toBe(500);
    expect((await ledgerOf(rich.id)).some((r) => r.reason === "stake_hold")).toBe(false);
    // The failed hand left nothing behind, so the reference can be used.
    const other = await funded();
    await holdStakes(env.DB, ref, "bronze", [{ account: rich.id, amount: 50 }, { account: other.id, amount: 50 }], NOW);
    expect(await reason(holdStakes(env.DB, ref, "bronze", [{ account: rich.id, amount: 10 }], NOW))).toBe("hand_exists");
    expect(await reason(holdStakes(env.DB, "t:x", "bronze", [{ account: "nobody-at-all-0000000", amount: 10 }], NOW))).toBe("unknown_account");
  });

  it("keep within the tier's stake", async () => {
    const a = await funded();
    expect(await reason(holdStakes(env.DB, "t4", "bronze", [{ account: a.id, amount: TIERS.bronze.maxStake + 1 }], NOW))).toBe("stake_out_of_range");
    expect(await reason(holdStakes(env.DB, "t4", "bronze", [{ account: a.id, amount: 0 }], NOW))).toBe("stake_out_of_range");
    expect(await reason(holdStakes(env.DB, "t4", "diamond", [{ account: a.id, amount: 1 }], NOW))).toBe("unknown_tier");
    expect(await reason(holdStakes(env.DB, "t4", "bronze", [{ account: a.id, amount: 1 }, { account: a.id, amount: 1 }], NOW))).toBe("bad_stakes");
  });

  it("stop at the daily loss cap, which starts again the next day", async () => {
    const a = await funded();
    const b = await funded();
    // Give both enough coins to lose more than the cap (directly, as a test).
    await env.DB.prepare("UPDATE accounts SET coins = 10000 WHERE id IN (?, ?)").bind(a.id, b.id).run();
    let hands = 0;
    for (; hands < 3; hands++) {
      const ref = `t5:${hands}`;
      await holdStakes(env.DB, ref, "gold", [{ account: a.id, amount: 1000 }, { account: b.id, amount: 1000 }], NOW + hands);
      await settleHand(env.DB, ref, [{ account: b.id, amount: 2000 }], NOW + hands);
      if ((await coins(a.key)).lostToday >= COINS.maxLossPerDay) break;
    }
    expect((await coins(a.key)).lostToday).toBe(COINS.maxLossPerDay);
    expect(await reason(holdStakes(env.DB, "t5:more", "gold", [{ account: a.id, amount: 1 }, { account: b.id, amount: 1 }], NOW + 10))).toBe("not_enough_coins_or_daily_loss_cap");
    // The winner is not limited by the loser's cap, and the next day both play.
    await holdStakes(env.DB, "t5:tomorrow", "gold", [{ account: a.id, amount: 1000 }, { account: b.id, amount: 1000 }], NOW + DAY);
    expect((await coins(a.key, NOW + DAY)).lostToday).toBe(1000);
  });

  it("are settled or refunded once, even when both are asked at the same moment", async () => {
    const [a, b] = await Promise.all([funded(), funded()]);
    await holdStakes(env.DB, "race:1", "silver", [{ account: a.id, amount: 200 }, { account: b.id, amount: 200 }], NOW);
    const outcomes = await Promise.all([
      reason(settleHand(env.DB, "race:1", [{ account: a.id, amount: 400 }], NOW)),
      reason(settleHand(env.DB, "race:1", [{ account: b.id, amount: 400 }], NOW)),
      reason(refundHand(env.DB, "race:1", NOW)),
    ]);
    expect(outcomes.filter((o) => o === "ok")).toHaveLength(1);
    // No coins made: the two balances still add up to what they had.
    expect((await coins(a.key)).coins + (await coins(b.key)).coins).toBe(1000);
  });

  it("cannot be held twice for one hand at the same moment", async () => {
    const [a, b] = await Promise.all([funded(), funded()]);
    const outcomes = await Promise.all([
      reason(holdStakes(env.DB, "race:2", "silver", [{ account: a.id, amount: 200 }], NOW)),
      reason(holdStakes(env.DB, "race:2", "silver", [{ account: b.id, amount: 200 }], NOW)),
    ]);
    expect(outcomes.sort()).toEqual(["hand_exists", "ok"]);
    expect((await coins(a.key)).coins + (await coins(b.key)).coins).toBe(800);
  });

  it("count a hand held before midnight against that day's cap only", async () => {
    const a = await funded();
    const b = await funded();
    await env.DB.prepare("UPDATE accounts SET coins = 10000 WHERE id IN (?, ?)").bind(a.id, b.id).run();
    const late = MONDAY + DAY - MINUTE;
    // Yesterday's hand, held at 23:59 and won by A after midnight.
    await holdStakes(env.DB, "midnight:1", "gold", [{ account: a.id, amount: 1000 }, { account: b.id, amount: 1000 }], late);
    // Today A loses up to the cap.
    const today = MONDAY + DAY + HOUR;
    for (let i = 0; i < 2; i++) {
      await holdStakes(env.DB, `midnight:t${i}`, "gold", [{ account: a.id, amount: 1000 }, { account: b.id, amount: 1000 }], today + i);
      await settleHand(env.DB, `midnight:t${i}`, [{ account: b.id, amount: 2000 }], today + i);
    }
    expect((await coins(a.key, today)).lostToday).toBe(COINS.maxLossPerDay);
    await settleHand(env.DB, "midnight:1", [{ account: a.id, amount: 2000 }], today + 10);
    // Winning yesterday's hand gives no room under today's cap.
    expect((await coins(a.key, today)).lostToday).toBe(COINS.maxLossPerDay);
    expect(await reason(holdStakes(env.DB, "midnight:more", "gold", [{ account: a.id, amount: 1000 }, { account: b.id, amount: 1000 }], today + 20))).toBe("not_enough_coins_or_daily_loss_cap");
  });

  it("settle together with a table's own statements, or not at all", async () => {
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS test_pair_caps (pair TEXT PRIMARY KEY, moved INTEGER NOT NULL CONSTRAINT cap_pair CHECK (moved <= 300), other INTEGER NOT NULL DEFAULT 0 CONSTRAINT other_rule CHECK (other <= 0))").run();
    const [a, b] = await Promise.all([funded(), funded()]);
    const pairUp = (moved: number, other = 0) => [
      env.DB.prepare("INSERT INTO test_pair_caps (pair, moved, other) VALUES (?, ?, ?) ON CONFLICT(pair) DO UPDATE SET moved = moved + excluded.moved, other = excluded.other").bind(`${a.id}>${b.id}`, moved, other),
    ];
    const moved = async () => (await env.DB.prepare("SELECT moved FROM test_pair_caps WHERE pair = ?").bind(`${a.id}>${b.id}`).first<{ moved: number }>())?.moved ?? 0;

    // Within the cap: the settlement and the extra row both commit.
    await holdStakes(env.DB, "extra:1", "silver", [{ account: a.id, amount: 200 }, { account: b.id, amount: 200 }], NOW);
    await settleHand(env.DB, "extra:1", [{ account: b.id, amount: 400 }], NOW, pairUp(200));
    expect(await moved()).toBe(200);
    expect((await coins(b.key)).coins).toBe(700);

    // Past the cap (cap_pair): cap_conflict, and nothing moved at all.
    await holdStakes(env.DB, "extra:2", "silver", [{ account: a.id, amount: 200 }, { account: b.id, amount: 200 }], NOW);
    expect(await reason(settleHand(env.DB, "extra:2", [{ account: b.id, amount: 400 }], NOW, pairUp(200)))).toBe("cap_conflict");
    expect(await moved()).toBe(200);
    expect((await coins(a.key)).coins).toBe(100);
    expect((await coins(b.key)).coins).toBe(500);
    expect((await env.DB.prepare("SELECT settles FROM coin_hands WHERE ref = 'extra:2'").first<{ settles: number }>())!.settles).toBe(0);

    // Another CHECK broken by the extra statements is reported as such.
    expect(await reason(settleHand(env.DB, "extra:2", [{ account: b.id, amount: 400 }], NOW, pairUp(0, 1)))).toBe("extra_rejected");

    // The hand can still be settled (or refunded) afterwards.
    await refundHand(env.DB, "extra:2", NOW);
    expect((await coins(a.key)).coins).toBe(300);
    expect((await coins(b.key)).coins).toBe(700);
  });

  it("cannot mint coins through extra statements", async () => {
    const [a, b] = await Promise.all([funded(), funded()]);
    await holdStakes(env.DB, "mint:1", "silver", [{ account: a.id, amount: 200 }, { account: b.id, amount: 200 }], NOW);
    const mints = [
      [env.DB.prepare("UPDATE accounts SET coins = coins + 1000 WHERE id = ?").bind(b.id)],
      [env.DB.prepare("INSERT INTO coin_ledger (account_id, at, reason, amount, balance_after, ref) VALUES (?, ?, 'settle', 50, 0, 'mint:1')").bind(b.id, NOW)],
    ];
    for (const extra of mints) {
      expect(await reason(settleHand(env.DB, "mint:1", [{ account: b.id, amount: 400 }], NOW, extra))).toBe("coins_not_conserved");
    }
    expect((await coins(a.key)).coins + (await coins(b.key)).coins).toBe(600);
    // An honest settlement of the same hand still goes through.
    await settleHand(env.DB, "mint:1", [{ account: b.id, amount: 400 }], NOW);
    expect((await coins(b.key)).coins).toBe(700);
    // A second one is still "already finished".
    expect(await reason(settleHand(env.DB, "mint:1", [{ account: b.id, amount: 400 }], NOW))).toBe("no_such_hand");
  });

  it("are refunded when a hand is aborted, or held too long", async () => {
    const [a, b] = await Promise.all([funded(), funded()]);
    await holdStakes(env.DB, "t6:1", "silver", [{ account: a.id, amount: 200 }, { account: b.id, amount: 150 }], NOW);
    await refundHand(env.DB, "t6:1", NOW + MINUTE);
    expect((await coins(a.key)).coins).toBe(500);
    expect((await coins(a.key)).lostToday).toBe(0);
    expect(await reason(refundHand(env.DB, "t6:1", NOW + MINUTE))).toBe("no_such_hand");

    await holdStakes(env.DB, "t6:2", "silver", [{ account: a.id, amount: 200 }, { account: b.id, amount: 200 }], NOW);
    expect(await refundStaleHands(env.DB, NOW + HOUR)).toBe(0);
    await cleanUp(env, NOW + COINS.staleHoldMs + 1);
    expect((await coins(b.key)).coins).toBe(500);
    expect((await ledgerOf(b.id)).at(-1)).toMatchObject({ reason: "stake_refund", amount: 200, after: 500, ref: "t6:2" });
  });
});
