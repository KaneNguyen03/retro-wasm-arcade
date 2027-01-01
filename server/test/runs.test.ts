import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import coreWasm from "../src/core.wasm";
import { useModule } from "../src/core";
import { judge, pointsFor, WIN_BONUS, BEST_BONUS } from "../src/runs/games";
import { LIMITS } from "../src/index";
import { RUN_FINISH_PATH } from "../src/gen/proto";
import { call, DAY, freshIp, HOUR, MINUTE, MONDAY, newAccount, NOW, play } from "./helpers";
import echoWasm from "./echo.wasm";
import trapWasm from "./trap.wasm";

describe("the points rule", () => {
  it("matches points_for in crates/proto", () => {
    // The values the Rust tests assert.
    expect(pointsFor(0, false, false)).toBe(0);
    expect(pointsFor(0, true, true)).toBe(0);
    expect(pointsFor(1, false, false)).toBe(1);
    expect(pointsFor(400, false, false)).toBe(10);
    expect(pointsFor(400, true, false)).toBe(10 + WIN_BONUS);
    expect(pointsFor(400, false, true)).toBe(10 + BEST_BONUS);
    expect(pointsFor(4_294_967_295, false, false)).toBe(50);
    let last = 0;
    for (const s of [0, 1, 4, 100, 900, 2_500, 10_000, 1_000_000]) {
      expect(pointsFor(s, false, false)).toBeGreaterThanOrEqual(last);
      last = pointsFor(s, false, false);
    }
  });

  it("refuses what no run can produce", () => {
    const link = "link_tiles";
    expect(judge(link, 300, false, 60)).toBeNull();
    expect(judge(link, 4_861, true, 300)).toBe("score_out_of_range");
    expect(judge(link, -1, false, 60)).toBe("score_out_of_range");
    expect(judge(link, 1.5, false, 60)).toBe("score_out_of_range");
    expect(judge(link, 20, false, 1)).toBe("too_short");
    expect(judge(link, 0, false, 0)).toBeNull();
    expect(judge(link, 4_000, true, 10)).toBe("win_too_fast");
    expect(judge(link, 4_000, true, 40)).toBeNull();
    expect(judge(link, 1_600 + 100 * 10 + 1, false, 10)).toBe("scored_too_fast");
    expect(judge("star_flock", 500, true, 60)).toBe("game_has_no_win");
    expect(judge("hook-miner", 0, false, 60)).toBe("unknown_game");
  });
});

describe("runs", () => {
  it("a game the server no longer runs: no new ticket, and a ticket from before ends once as unknown_game with no points or coins", async () => {
    const a = await newAccount();
    const game = "lantern_quays";
    const fresh = await call("POST", "/v1/runs", { key: a.key, body: { game }, now: NOW });
    expect([fresh.status, fresh.data.error]).toEqual([400, "unknown_game"]);
    const owned = () => env.DB.prepare("SELECT total, day_points, coins FROM accounts WHERE id = ?").bind(a.id).first();
    const before = await owned();
    const ticket = "A".repeat(22);
    await env.DB.prepare("INSERT INTO tickets (id, account_id, game, created_at) VALUES (?, ?, ?, ?)").bind(ticket, a.id, game, NOW).run();
    const body = { ticket, score: 520, won: true, seconds: 45 };
    const late = await call("POST", RUN_FINISH_PATH, { key: a.key, body, now: NOW + 45_000 });
    expect([late.status, late.data.error]).toEqual([422, "unknown_game"]);
    const again = await call("POST", RUN_FINISH_PATH, { key: a.key, body, now: NOW + 46_000 });
    expect([again.status, again.data.error]).toEqual([409, "ticket_used"]);
    expect(await env.DB.prepare("SELECT spends, points, verdict FROM tickets WHERE id = ?").bind(ticket).first()).toEqual({ spends: 1, points: 0, verdict: "unknown_game" });
    expect(await owned()).toEqual(before);
  });

  it("credits a Bomb Factory round and refuses one above its limits", async () => {
    const a = await newAccount();
    const game = "bomb_factory";
    const ok = await play(a.key, game, 625, { won: true, seconds: 60 });
    expect(ok.status).toBe(200);
    expect(ok.data.points).toBe(pointsFor(625, true, true));
    const high = await play(a.key, game, 626, { won: true, seconds: 120 });
    expect(high.data.error).toBe("score_out_of_range");
    const early = await play(a.key, game, 225, { won: true, seconds: 3 });
    expect(early.data.error).toBe("win_too_fast");
    const fast = await play(a.key, game, 326, { seconds: 2 });
    expect(fast.data.error).toBe("scored_too_fast");
    const lost = await play(a.key, game, 25, { seconds: 3 });
    expect(lost.status).toBe(200);
  });

  it("credits a Solitaire game and refuses one above its limits", async () => {
    const a = await newAccount();
    const game = "solitaire";
    const ok = await play(a.key, game, 995, { won: true, seconds: 30 });
    expect(ok.status).toBe(200);
    expect(ok.data.points).toBe(pointsFor(995, true, true));
    const high = await play(a.key, game, 1_045, { won: true, seconds: 600 });
    expect(high.data.error).toBe("score_out_of_range");
    const early = await play(a.key, game, 995, { won: true, seconds: 14 });
    expect(early.data.error).toBe("win_too_fast");
    const fast = await play(a.key, game, 1_000, { seconds: 2 });
    expect(fast.data.error).toBe("scored_too_fast");
    const lost = await play(a.key, game, 510, { seconds: 3 });
    expect(lost.status).toBe(200);
  });

  it("credits a Xì dách run and refuses one above its limits", async () => {
    const a = await newAccount();
    const game = "xi_dach";
    const ok = await play(a.key, game, 600, { won: true, seconds: 40 });
    expect(ok.status).toBe(200);
    expect(ok.data.points).toBe(pointsFor(600, true, true));
    const high = await play(a.key, game, 601, { won: true, seconds: 600 });
    expect(high.data.error).toBe("score_out_of_range");
    const early = await play(a.key, game, 520, { won: true, seconds: 3 });
    expect(early.data.error).toBe("win_too_fast");
    const fast = await play(a.key, game, 600, { seconds: 3 });
    expect(fast.data.error).toBe("scored_too_fast");
    const lost = await play(a.key, game, 70, { seconds: 3 });
    expect(lost.status).toBe(200);
  });

  it("turn an accepted score into points, total, week and runs", async () => {
    const a = await newAccount();
    const res = await play(a.key, "hook_miner", 400);
    expect(res.status).toBe(200);
    // A first scoring run is a new best, as in the game.
    expect(res.data).toMatchObject({ points: 15, earned: 15, capped: false, newBest: true, total: 15, week: 15, runs: 1 });
    const again = await play(a.key, "hook_miner", 400);
    expect(again.data).toMatchObject({ points: 10, newBest: false, total: 25, runs: 2 });
  });

  it("give nothing for a score of 0, but count the run", async () => {
    const a = await newAccount();
    const res = await play(a.key, "hook_miner", 0, { seconds: 1 });
    expect(res.data).toMatchObject({ points: 0, total: 0, runs: 1, newBest: false });
  });

  it("give the win bonus only in games that can be won", async () => {
    const a = await newAccount();
    const won = await play(a.key, "link_tiles", 3_000, { won: true, seconds: 200 });
    expect(won.data.points).toBe(pointsFor(3_000, true, true));
    const fake = await play(a.key, "star_flock", 3_000, { won: true, seconds: 200 });
    expect(fake.status).toBe(422);
    expect(fake.data.error).toBe("game_has_no_win");
  });

  it("credit an honest Tiến lên win at the deal in seconds, and still refuse a bigger win that quick", async () => {
    const a = await newAccount();
    const instant = await play(a.key, "tien_len", 600, { won: true, seconds: 4 });
    expect(instant.status).toBe(200);
    expect(instant.data.points).toBe(pointsFor(600, true, true));
    const big = await play(a.key, "tien_len", 901, { won: true, seconds: 4 });
    expect(big.status).toBe(422);
    expect(big.data.error).toBe("win_too_fast");
  });

  it("take a Tiến lên session hand by hand: its best possible hand passes on a ticket of its own, five of them on one ticket go over the cap, and a ticket kept three hours has expired", async () => {
    const a = await newAccount();
    const firstEveryRoundThreeChopsTopRoom = (300 + 13 * 20 + 3 * 50) * 3;
    const start = MONDAY + 16 * HOUR;
    for (let hand = 0; hand < 5; hand++) {
      const res = await play(a.key, "tien_len", firstEveryRoundThreeChopsTopRoom, { won: true, seconds: 120, start: start + hand * 3 * MINUTE });
      expect(res.status).toBe(200);
    }
    const session = await play(a.key, "tien_len", 5 * firstEveryRoundThreeChopsTopRoom, { won: true, seconds: 900, start: start + HOUR });
    expect(session.data.error).toBe("score_out_of_range");
    const t = await call("POST", "/v1/runs", { key: a.key, body: { game: "tien_len" }, now: start + 2 * HOUR });
    const evening = await call("POST", RUN_FINISH_PATH, { key: a.key, body: { ticket: t.data.ticket, score: 600, won: false, seconds: 3 * 3600 }, now: start + 5 * HOUR });
    expect(evening.data.error).toBe("ticket_expired");
  });

  it("refuse impossible results and record nothing for them", async () => {
    const a = await newAccount();
    expect((await play(a.key, "link_tiles", 999_999)).data.error).toBe("score_out_of_range");
    expect((await play(a.key, "link_tiles", 3_000, { seconds: 5 })).data.error).toBe("scored_too_fast");
    expect((await play(a.key, "link_tiles", 10, { seconds: 1 })).data.error).toBe("too_short");
    expect((await play(a.key, "link_tiles", 1_500, { won: true, seconds: 4 })).data.error).toBe("win_too_fast");
    const me = await call("POST", "/v1/me", { key: a.key });
    expect(me.data).toMatchObject({ total: 0, runs: 0, week: 0 });
  });

  it("measure the run by the server's clock, never longer than claimed", async () => {
    const a = await newAccount();
    const start = MONDAY + 12 * HOUR;
    const t = await call("POST", "/v1/runs", { key: a.key, body: { game: "link_tiles" }, now: start });
    // Claims 60 s, but only 3 s passed on the server.
    let res = await call("POST", RUN_FINISH_PATH, { key: a.key, body: { ticket: t.data.ticket, score: 2_000, won: false, seconds: 60 }, now: start + 3_000 });
    expect(res.data.error).toBe("scored_too_fast");
    // 60 s passed, but the client says the run took 1 s.
    const t2 = await call("POST", "/v1/runs", { key: a.key, body: { game: "link_tiles" }, now: start });
    res = await call("POST", RUN_FINISH_PATH, { key: a.key, body: { ticket: t2.data.ticket, score: 10, seconds: 1 }, now: start + 60_000 });
    expect(res.data.error).toBe("too_short");
  });

  it("need a ticket for a known game", async () => {
    const a = await newAccount();
    expect((await call("POST", "/v1/runs", { key: a.key, body: { game: "pacman" } })).status).toBe(400);
    expect((await call("POST", "/v1/runs", { key: a.key, body: { game: "__proto__" } })).status).toBe(400);
    expect((await call("POST", "/v1/runs", { body: { game: "link_tiles" } })).status).toBe(401);
  });

  it("refuse a retired game with the errors a client already knows, and record nothing", async () => {
    const a = await newAccount();
    const retired = ["tank_siege", "bomb_maze"];
    for (const game of retired) {
      const t = await call("POST", "/v1/runs", { key: a.key, body: { game } });
      expect([t.status, t.data]).toEqual([400, { error: "unknown_game", message: "unknown_game" }]);
    }
    const count = async (table: string) => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE account_id = ?`).bind(a.id).first<{ n: number }>())!.n;
    expect(await count("tickets")).toBe(0);
    for (const [i, game] of retired.entries()) {
      const ticket = `${"A".repeat(21)}${i}`;
      await env.DB.prepare("INSERT INTO tickets (id, account_id, game, created_at) VALUES (?, ?, ?, ?)").bind(ticket, a.id, game, NOW).run();
      const finish = (at: number) => call("POST", RUN_FINISH_PATH, { key: a.key, body: { ticket, score: 900, won: false, seconds: 60 }, now: NOW + at });
      const refused = await finish(60_000);
      expect([refused.status, refused.data]).toEqual([422, { error: "unknown_game", message: "this result is not possible for the game" }]);
      const again = await finish(61_000);
      expect([again.status, again.data.error]).toEqual([409, "ticket_used"]);
    }
    const spent = await env.DB.prepare("SELECT game, verdict, points, spends FROM tickets WHERE account_id = ? ORDER BY id").bind(a.id).all();
    expect(spent.results).toEqual(retired.map((game) => ({ game, verdict: "unknown_game", points: 0, spends: 1 })));
    expect([await count("bests"), await count("weekly"), await count("coin_ledger")]).toEqual([0, 0, 0]);
    expect((await call("POST", "/v1/me", { key: a.key })).data).toMatchObject({ total: 0, runs: 0, week: 0, coins: 0 });
    await env.DB.prepare("INSERT INTO bests (account_id, game, score) VALUES (?, 'tank_siege', 5000)").bind(a.id).run();
    const kept = await play(a.key, "hook_miner", 400);
    expect(kept.data).toMatchObject({ points: 15, newBest: true, total: 15, week: 15, runs: 1 });
  });

  it("spend their ticket once", async () => {
    const a = await newAccount();
    const start = MONDAY + 13 * HOUR;
    const t = await call("POST", "/v1/runs", { key: a.key, body: { game: "hook_miner" }, now: start });
    const finish = () => call("POST", RUN_FINISH_PATH, { key: a.key, body: { ticket: t.data.ticket, score: 100, seconds: 30 }, now: start + 30_000 });
    const both = await Promise.all([finish(), finish()]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const third = await finish();
    expect(third.status).toBe(409);
    expect(third.data.error).toBe("ticket_used");
    expect((await call("POST", "/v1/me", { key: a.key })).data.runs).toBe(1);
  });

  it("expire, and belong to one account", async () => {
    const a = await newAccount();
    const b = await newAccount();
    const start = MONDAY + 14 * HOUR;
    const t = await call("POST", "/v1/runs", { key: a.key, body: { game: "hook_miner" }, now: start });
    expect(t.data.expiresAt).toBe(start + LIMITS.ticketTtlMs);
    const other = await call("POST", RUN_FINISH_PATH, { key: b.key, body: { ticket: t.data.ticket, score: 100 }, now: start + 30_000 });
    expect(other.status).toBe(404);
    const late = await call("POST", RUN_FINISH_PATH, { key: a.key, body: { ticket: t.data.ticket, score: 100 }, now: start + LIMITS.ticketTtlMs + 1 });
    expect(late.status).toBe(409);
    expect(late.data.error).toBe("ticket_expired");
    expect((await call("POST", RUN_FINISH_PATH, { key: a.key, body: { ticket: "A".repeat(22), score: 1 } })).status).toBe(404);
  });

  it("validate the result's fields", async () => {
    const a = await newAccount();
    const t = await call("POST", "/v1/runs", { key: a.key, body: { game: "hook_miner" } });
    const ticket = t.data.ticket;
    expect((await call("POST", RUN_FINISH_PATH, { key: a.key, body: { ticket, score: "100" } })).data.error).toBe("bad_score");
    expect((await call("POST", RUN_FINISH_PATH, { key: a.key, body: { ticket, score: 100, seconds: -1 } })).data.error).toBe("bad_seconds");
    expect((await call("POST", RUN_FINISH_PATH, { key: a.key, body: "x".repeat(LIMITS.maxBody + 1) })).status).toBe(413);
  });

  it("are limited per account and hour; abandoned tickets give way", async () => {
    const a = await newAccount();
    const now = MONDAY + 15 * HOUR;
    const tickets: string[] = [];
    for (let i = 0; i < LIMITS.ticketsPerAccountHour; i++) {
      const res = await call("POST", "/v1/runs", { key: a.key, body: { game: "hook_miner" }, now: now + i });
      expect(res.status).toBe(201);
      tickets.push(res.data.ticket);
    }
    expect((await call("POST", "/v1/runs", { key: a.key, body: { game: "hook_miner" }, now: now + 100 })).status).toBe(429);
    // Only the newest few stay open: an old one was given up.
    const old = await call("POST", RUN_FINISH_PATH, { key: a.key, body: { ticket: tickets[0], score: 0 }, now: now + 1000 });
    expect(old.data.error).toBe("ticket_used");
    const open = await env.DB.prepare("SELECT COUNT(*) AS n FROM tickets WHERE account_id = ? AND finished_at IS NULL").bind(a.id).first<{ n: number }>();
    expect(open!.n).toBe(LIMITS.openTickets);
    // An hour later it is fine again.
    expect((await call("POST", "/v1/runs", { key: a.key, body: { game: "hook_miner" }, now: now + HOUR + 1 })).status).toBe(201);
  });

  it("are limited per address and hour", async () => {
    // The same rule at a lower limit, so the test does not need a thousand
    // requests.
    const saved = LIMITS.writesPerIpHour;
    LIMITS.writesPerIpHour = 30;
    try {
      const ip = freshIp();
      const accounts = await Promise.all(Array.from({ length: 2 }, () => newAccount()));
      const now = MONDAY + 16 * HOUR;
      const statuses: number[] = [];
      for (let i = 0; i < 31; i++) {
        const res = await call("POST", "/v1/runs", { key: accounts[i % 2].key, body: { game: "hook_miner" }, now, ip });
        statuses.push(res.status);
      }
      expect(statuses.slice(0, 30).every((s) => s === 201)).toBe(true);
      expect(statuses[30]).toBe(429);
      // Another address is not affected.
      expect((await call("POST", "/v1/runs", { key: accounts[0].key, body: { game: "hook_miner" }, now })).status).toBe(201);
    } finally {
      LIMITS.writesPerIpHour = saved;
    }
  });
});

describe("spending a ticket", () => {
  it("happens with the credit or not at all", async () => {
    const a = await newAccount();
    const start = MONDAY + 5 * DAY;
    const t = await call("POST", "/v1/runs", { key: a.key, body: { game: "hook_miner" }, now: start });
    // Make the credit fail inside the batch.
    await env.DB.prepare("CREATE TRIGGER fail_weekly BEFORE INSERT ON weekly BEGIN SELECT RAISE(ABORT, 'test failure'); END").run();
    const failed = await call("POST", RUN_FINISH_PATH, { key: a.key, body: { ticket: t.data.ticket, score: 400, seconds: 60 }, now: start + 60_000 });
    await env.DB.prepare("DROP TRIGGER fail_weekly").run();
    expect(failed.status).toBe(500);
    const row = await env.DB.prepare("SELECT spends, points FROM tickets WHERE id = ?").bind(t.data.ticket).first<{ spends: number; points: number | null }>();
    expect(row).toEqual({ spends: 0, points: null });
    expect((await call("POST", "/v1/me", { key: a.key })).data.total).toBe(0);
    // The same result again goes through.
    const retry = await call("POST", RUN_FINISH_PATH, { key: a.key, body: { ticket: t.data.ticket, score: 400, seconds: 60 }, now: start + 61_000 });
    expect(retry.data).toMatchObject({ points: 15, total: 15 });
  });

  it("loses nothing when the wasm traps in the judge (trap.wasm) or after it (echo.wasm passes hook_miner, game 0): no write, and the ticket stays good for a retry", async () => {
    for (const [i, broken] of [trapWasm, echoWasm].entries()) {
      const a = await newAccount();
      const start = MONDAY + 4 * DAY + i * HOUR;
      const t = await call("POST", "/v1/runs", { key: a.key, body: { game: "hook_miner" }, now: start });
      useModule(broken);
      let failed;
      try {
        failed = await call("POST", RUN_FINISH_PATH, { key: a.key, body: { ticket: t.data.ticket, score: 400, seconds: 60 }, now: start + 60_000 });
      } finally {
        useModule(coreWasm);
      }
      expect(failed.status).toBe(500);
      const row = await env.DB.prepare("SELECT spends, points, finished_at FROM tickets WHERE id = ?").bind(t.data.ticket).first();
      expect(row).toEqual({ spends: 0, points: null, finished_at: null });
      expect((await call("POST", "/v1/me", { key: a.key })).data).toMatchObject({ total: 0, runs: 0, week: 0 });
      const retry = await call("POST", RUN_FINISH_PATH, { key: a.key, body: { ticket: t.data.ticket, score: 400, seconds: 60 }, now: start + 61_000 });
      expect(retry.data).toMatchObject({ points: 15, total: 15 });
    }
  });

  it("gives way to a new run only among unexpired open tickets", async () => {
    const a = await newAccount();
    const start = MONDAY + 6 * DAY;
    // Three tickets that expire, then three fresh ones.
    for (let i = 0; i < 3; i++) await call("POST", "/v1/runs", { key: a.key, body: { game: "hook_miner" }, now: start + i });
    const later = start + LIMITS.ticketTtlMs + HOUR;
    for (let i = 0; i < 4; i++) {
      expect((await call("POST", "/v1/runs", { key: a.key, body: { game: "hook_miner" }, now: later + i })).status).toBe(201);
    }
    const open = await env.DB.prepare("SELECT COUNT(*) AS n FROM tickets WHERE account_id = ? AND finished_at IS NULL AND created_at > ?")
      .bind(a.id, later + 10 - LIMITS.ticketTtlMs)
      .first<{ n: number }>();
    expect(open!.n).toBe(LIMITS.openTickets);
  });
});

describe("the daily cap", () => {
  it("clips points past the cap and starts again the next day in Vietnam", async () => {
    const a = await newAccount();
    // 23:00 in Vietnam on Monday (16:00 UTC).
    let start = MONDAY + 23 * HOUR - 30 * MINUTE;
    let banked = 0;
    let capped = false;
    for (let i = 0; i < 40 && !capped; i++) {
      const res = await play(a.key, "star_flock", 100_000, { start: start + i * 10, seconds: 300 });
      expect(res.status).toBe(200);
      banked += res.data.points;
      capped = res.data.capped;
    }
    expect(capped).toBe(true);
    expect(banked).toBe(LIMITS.dailyPoints);
    const more = await play(a.key, "star_flock", 100_000, { start: start + 1000, seconds: 300 });
    expect(more.data).toMatchObject({ points: 0, earned: 50, capped: true, today: LIMITS.dailyPoints });
    // Past midnight in Vietnam the cap starts again.
    start = MONDAY + DAY + 5 * MINUTE;
    const next = await play(a.key, "star_flock", 100_000, { start, seconds: 300 });
    expect(next.data).toMatchObject({ points: 50, capped: false, today: 50, total: LIMITS.dailyPoints + 50 });
  });
});

describe("results sent at the same moment", () => {
  async function tickets(key: string, n: number, start: number) {
    const out: string[] = [];
    for (let i = 0; i < n; i++) {
      out.push((await call("POST", "/v1/runs", { key, body: { game: "star_flock" }, now: start + i })).data.ticket);
    }
    return out;
  }

  it("cannot pass the daily cap together", async () => {
    const a = await newAccount();
    const start = MONDAY + 2 * DAY;
    // Bring the day to 20 points below the cap.
    await env.DB.prepare("UPDATE accounts SET day = ?, day_points = ? WHERE id = ?").bind(Math.floor((start + 7 * HOUR) / DAY), LIMITS.dailyPoints - 20, a.id).run();
    const ids = await tickets(a.key, 3, start);
    const results = await Promise.all(
      ids.map((t) => call("POST", RUN_FINISH_PATH, { key: a.key, body: { ticket: t, score: 100_000, seconds: 300 }, now: start + 300_000 })),
    );
    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(results.reduce((s, r) => s + r.data.points, 0)).toBe(20);
    const me = await call("POST", "/v1/me", { key: a.key, now: start + 300_000 });
    expect(me.data.today).toBe(LIMITS.dailyPoints);
  });

  it("give the new-best bonus once", async () => {
    const a = await newAccount();
    const start = MONDAY + 3 * DAY;
    const ids = await tickets(a.key, 3, start);
    const results = await Promise.all(
      ids.map((t) => call("POST", RUN_FINISH_PATH, { key: a.key, body: { ticket: t, score: 400, seconds: 60 }, now: start + 60_000 })),
    );
    expect(results.filter((r) => r.data.newBest)).toHaveLength(1);
    expect(results.reduce((s, r) => s + r.data.points, 0)).toBe(3 * 10 + BEST_BONUS);
  });

  it("cannot pass the daily coin cap together", async () => {
    const a = await newAccount();
    const start = MONDAY + 4 * DAY;
    await env.DB.prepare("UPDATE accounts SET coin_day = ?, coin_day_play = ? WHERE id = ?").bind(Math.floor((start + 7 * HOUR) / DAY), 190, a.id).run();
    const ids = await tickets(a.key, 3, start);
    const results = await Promise.all(
      ids.map((t) => call("POST", RUN_FINISH_PATH, { key: a.key, body: { ticket: t, score: 100_000, seconds: 300 }, now: start + 300_000 })),
    );
    expect(results.reduce((s, r) => s + r.data.coinsEarned, 0)).toBe(10);
    const ledger = await env.DB.prepare("SELECT SUM(amount) AS n FROM coin_ledger WHERE account_id = ? AND reason = 'play'").bind(a.id).first<{ n: number }>();
    expect(ledger!.n).toBe(10);
  });

  it("stop reading a body without a declared length once it passes the limit", async () => {
    const a = await newAccount();
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      start(ctrl) {
        ctrl.enqueue(new TextEncoder().encode(`{"key":"${a.key}","nickname":"`));
      },
      pull(ctrl) {
        sent += 1024;
        if (sent > 4 * 1024 * 1024) ctrl.close();
        else ctrl.enqueue(new Uint8Array(1024).fill(32));
      },
    });
    const req = new Request("http://api.test/v1/me/nickname", {
      method: "POST",
      headers: { "cf-connecting-ip": "198.51.100.201" },
      body: stream,
    });
    const { handle } = await import("../src/index");
    expect((await handle(req, env, MONDAY)).status).toBe(413);
    expect(sent).toBeLessThan(64 * 1024);
  });

  it("refuse a declared body over the limit before reading it", async () => {
    const a = await newAccount();
    const req = new Request("http://api.test/v1/me/nickname", {
      method: "POST",
      headers: { "content-length": "999999", "cf-connecting-ip": "198.51.100.200" },
      body: JSON.stringify({ key: a.key }),
    });
    const { handle } = await import("../src/index");
    expect((await handle(req, env, MONDAY)).status).toBe(413);
  });
});
