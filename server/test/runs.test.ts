import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { GAMES, judge, pointsFor, WIN_BONUS, BEST_BONUS } from "../src/games";
import { LIMITS } from "../src/index";
import { call, DAY, freshIp, HOUR, MINUTE, MONDAY, newAccount, play } from "./helpers";

describe("the points rule", () => {
  it("matches points_for in src/points.rs", () => {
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

  it("covers exactly the games in the hub", () => {
    expect(Object.keys(GAMES).sort()).toEqual(["bomb_maze", "hook_miner", "link_tiles", "star_flock", "tank_siege"]);
  });

  it("refuses what no run can produce", () => {
    const link = GAMES.link_tiles;
    expect(judge(link, 300, false, 60)).toBeNull();
    expect(judge(link, 4_861, true, 300)).toBe("score_out_of_range");
    expect(judge(link, -1, false, 60)).toBe("score_out_of_range");
    expect(judge(link, 1.5, false, 60)).toBe("score_out_of_range");
    expect(judge(link, 20, false, 1)).toBe("too_short");
    expect(judge(link, 0, false, 0)).toBeNull();
    expect(judge(link, 4_000, true, 10)).toBe("win_too_fast");
    expect(judge(link, 4_000, true, 40)).toBeNull();
    expect(judge(link, 1_600 + 100 * 10 + 1, false, 10)).toBe("scored_too_fast");
    expect(judge(GAMES.star_flock, 500, true, 60)).toBe("game_has_no_win");
  });
});

describe("runs", () => {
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
    const res = await play(a.key, "tank_siege", 0, { seconds: 1 });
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

  it("refuse impossible results and record nothing for them", async () => {
    const a = await newAccount();
    expect((await play(a.key, "bomb_maze", 999_999)).data.error).toBe("score_out_of_range");
    expect((await play(a.key, "bomb_maze", 3_000, { seconds: 5 })).data.error).toBe("scored_too_fast");
    expect((await play(a.key, "bomb_maze", 10, { seconds: 1 })).data.error).toBe("too_short");
    expect((await play(a.key, "bomb_maze", 1_500, { won: true, seconds: 4 })).data.error).toBe("win_too_fast");
    const me = await call("GET", "/v1/me", { key: a.key });
    expect(me.data).toMatchObject({ total: 0, runs: 0, week: 0 });
  });

  it("measure the run by the server's clock, never longer than claimed", async () => {
    const a = await newAccount();
    const start = MONDAY + 12 * HOUR;
    const t = await call("POST", "/v1/runs", { key: a.key, body: { game: "bomb_maze" }, now: start });
    // Claims 60 s, but only 3 s passed on the server.
    let res = await call("POST", `/v1/runs/${t.data.ticket}/finish`, { key: a.key, body: { score: 1_500, won: false, seconds: 60 }, now: start + 3_000 });
    expect(res.data.error).toBe("scored_too_fast");
    // 60 s passed, but the client says the run took 1 s.
    const t2 = await call("POST", "/v1/runs", { key: a.key, body: { game: "bomb_maze" }, now: start });
    res = await call("POST", `/v1/runs/${t2.data.ticket}/finish`, { key: a.key, body: { score: 10, seconds: 1 }, now: start + 60_000 });
    expect(res.data.error).toBe("too_short");
  });

  it("need a ticket for a known game", async () => {
    const a = await newAccount();
    expect((await call("POST", "/v1/runs", { key: a.key, body: { game: "pacman" } })).status).toBe(400);
    expect((await call("POST", "/v1/runs", { key: a.key, body: { game: "__proto__" } })).status).toBe(400);
    expect((await call("POST", "/v1/runs", { body: { game: "bomb_maze" } })).status).toBe(401);
  });

  it("spend their ticket once", async () => {
    const a = await newAccount();
    const start = MONDAY + 13 * HOUR;
    const t = await call("POST", "/v1/runs", { key: a.key, body: { game: "hook_miner" }, now: start });
    const finish = () => call("POST", `/v1/runs/${t.data.ticket}/finish`, { key: a.key, body: { score: 100, seconds: 30 }, now: start + 30_000 });
    const both = await Promise.all([finish(), finish()]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const third = await finish();
    expect(third.status).toBe(409);
    expect(third.data.error).toBe("ticket_used");
    expect((await call("GET", "/v1/me", { key: a.key })).data.runs).toBe(1);
  });

  it("expire, and belong to one account", async () => {
    const a = await newAccount();
    const b = await newAccount();
    const start = MONDAY + 14 * HOUR;
    const t = await call("POST", "/v1/runs", { key: a.key, body: { game: "hook_miner" }, now: start });
    expect(t.data.expiresAt).toBe(start + LIMITS.ticketTtlMs);
    const other = await call("POST", `/v1/runs/${t.data.ticket}/finish`, { key: b.key, body: { score: 100 }, now: start + 30_000 });
    expect(other.status).toBe(404);
    const late = await call("POST", `/v1/runs/${t.data.ticket}/finish`, { key: a.key, body: { score: 100 }, now: start + LIMITS.ticketTtlMs + 1 });
    expect(late.status).toBe(409);
    expect(late.data.error).toBe("ticket_expired");
    expect((await call("POST", "/v1/runs/AAAAAAAAAAAAAAAAAAAAAA/finish", { key: a.key, body: { score: 1 } })).status).toBe(404);
  });

  it("validate the result's fields", async () => {
    const a = await newAccount();
    const t = await call("POST", "/v1/runs", { key: a.key, body: { game: "hook_miner" } });
    const path = `/v1/runs/${t.data.ticket}/finish`;
    expect((await call("POST", path, { key: a.key, body: { score: "100" } })).data.error).toBe("bad_score");
    expect((await call("POST", path, { key: a.key, body: { score: 100, seconds: -1 } })).data.error).toBe("bad_seconds");
    expect((await call("POST", path, { key: a.key, body: "x".repeat(LIMITS.maxBody + 1) })).status).toBe(413);
  });

  it("are limited per account and hour; abandoned tickets give way", async () => {
    const a = await newAccount();
    const now = MONDAY + 15 * HOUR;
    const tickets: string[] = [];
    for (let i = 0; i < LIMITS.ticketsPerAccountHour; i++) {
      const res = await call("POST", "/v1/runs", { key: a.key, body: { game: "tank_siege" }, now: now + i });
      expect(res.status).toBe(201);
      tickets.push(res.data.ticket);
    }
    expect((await call("POST", "/v1/runs", { key: a.key, body: { game: "tank_siege" }, now: now + 100 })).status).toBe(429);
    // Only the newest few stay open: an old one was given up.
    const old = await call("POST", `/v1/runs/${tickets[0]}/finish`, { key: a.key, body: { score: 0 }, now: now + 1000 });
    expect(old.data.error).toBe("ticket_used");
    const open = await env.DB.prepare("SELECT COUNT(*) AS n FROM tickets WHERE account_id = ? AND finished_at IS NULL").bind(a.id).first<{ n: number }>();
    expect(open!.n).toBe(LIMITS.openTickets);
    // An hour later it is fine again.
    expect((await call("POST", "/v1/runs", { key: a.key, body: { game: "tank_siege" }, now: now + HOUR + 1 })).status).toBe(201);
  });

  it("are limited per address and hour", async () => {
    const ip = freshIp();
    const accounts = await Promise.all(Array.from({ length: 16 }, () => newAccount()));
    const now = MONDAY + 16 * HOUR;
    let refused = 0;
    let sent = 0;
    for (const a of accounts) {
      for (let i = 0; i < LIMITS.ticketsPerAccountHour && sent <= LIMITS.writesPerIpHour; i++) {
        const res = await call("POST", "/v1/runs", { key: a.key, body: { game: "tank_siege" }, now, ip });
        sent += 1;
        if (res.status === 429) refused += 1;
      }
    }
    expect(sent).toBe(LIMITS.writesPerIpHour + 1);
    expect(refused).toBe(1);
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
