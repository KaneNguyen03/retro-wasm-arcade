import { createExecutionContext, createScheduledController, env, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import worker, { cleanUp, LIMITS } from "../src/index";
import { dayOf, weekOf, weekStart } from "../src/shared/time";
import { BOARD_RANK_CAP, RUN_FINISH_PATH } from "../src/gen/proto";
import { sha256 } from "../src/shared/crypto";
import { TABLE_LIMITS } from "../src/limits/budgets";
import { call, CallOptions, DAY, freshIp, HOUR, MINUTE, MONDAY, newAccount, play } from "./helpers";

describe("weeks", () => {
  it("start on Monday 00:00 in Vietnam (Sunday 17:00 UTC)", () => {
    const w = weekOf(MONDAY);
    expect(weekStart(w)).toBe(MONDAY);
    expect(new Date(weekStart(w)).toISOString()).toBe("2026-11-29T17:00:00.000Z");
    expect(weekOf(MONDAY - 1)).toBe(w - 1);
    expect(weekOf(MONDAY + 7 * DAY - 1)).toBe(w);
    expect(weekOf(MONDAY + 7 * DAY)).toBe(w + 1);
    // Days turn at 17:00 UTC too.
    expect(dayOf(MONDAY) - dayOf(MONDAY - 1)).toBe(1);
  });

  it("match week_of in src/points.rs for the same local time", () => {
    // Rust: week_of(local_seconds) = (floor(local_seconds / 86400) + 3) / 7.
    for (const t of [0, MONDAY, MONDAY + 3 * DAY + 5 * HOUR, Date.UTC(2030, 0, 1)]) {
      const local = (t + 7 * HOUR) / 1000;
      expect(weekOf(t)).toBe(Math.floor((Math.floor(local / 86_400) + 3) / 7));
    }
  });
});

function seed(week: number, prefix: string, from: number, to: number, points: number, reachedAt = 0, step = 0) {
  const numbers = "WITH RECURSIVE k(i) AS (SELECT ?1 UNION ALL SELECT i + 1 FROM k WHERE i < ?2)";
  return env.DB.batch([
    env.DB.prepare(`${numbers} INSERT OR IGNORE INTO accounts (id, nickname, recovery_hash, created_at) SELECT ?3 || i, ?3 || i, 'hash:' || ?3 || i, 0 FROM k`).bind(from, to, prefix),
    env.DB.prepare(`${numbers} INSERT INTO weekly (week, account_id, points, reached_at) SELECT ?4, ?3 || i, ?5, ?6 + i * ?7 FROM k`).bind(from, to, prefix, week, points, reachedAt, step),
  ]);
}

function meter() {
  const log: { sql: string; read: number; written: number }[] = [];
  const db = env.DB;
  const sqlOf = new WeakMap<object, string>();
  const patch = (s: any, sql: string) => {
    sqlOf.set(s, sql);
    const all = s.all.bind(s);
    const run = s.run.bind(s);
    const bind = s.bind.bind(s);
    s.all = async (...a: unknown[]) => {
      const r = await all(...a);
      log.push({ sql, read: r.meta.rows_read, written: r.meta.rows_written });
      return r;
    };
    s.run = async (...a: unknown[]) => {
      const r = await run(...a);
      log.push({ sql, read: r.meta.rows_read, written: r.meta.rows_written });
      return r;
    };
    s.first = async (col?: string) => {
      const first = (await s.all()).results[0] ?? null;
      return col ? (first ? first[col] : null) : first;
    };
    s.bind = (...a: unknown[]) => patch(bind(...a), sql);
    return s;
  };
  const DB = {
    prepare: (query: string) => patch(db.prepare(query), query),
    batch: async (statements: D1PreparedStatement[]) => {
      const results = await db.batch(statements);
      results.forEach((r, i) => log.push({ sql: sqlOf.get(statements[i]) ?? "", read: r.meta.rows_read, written: r.meta.rows_written }));
      return results;
    },
  } as unknown as D1Database;
  return {
    env: { DB },
    written: () => log.reduce((s, x) => s + x.written, 0),
    ran: (part: string) => log.filter((x) => x.sql.includes(part)).length,
    readBy: (part: string) => log.filter((x) => x.sql.includes(part)).reduce((s, x) => s + x.read, 0),
  };
}

function watch(sql: string | string[], hold = false) {
  let release = () => {};
  let reached = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const held = new Promise<void>((r) => (reached = r));
  const reads: number[] = [];
  const queries: string[] = [];
  const db = env.DB;
  const patch = (s: any, query: string) => {
    const all = s.all.bind(s);
    const bind = s.bind.bind(s);
    s.all = async (...a: unknown[]) => {
      const result = await all(...a);
      reads.push(result.meta.rows_read);
      queries.push(query);
      reached();
      if (hold) await gate;
      return result;
    };
    s.first = async (col?: string) => {
      const first = (await s.all()).results[0] ?? null;
      return col ? (first ? first[col] : null) : first;
    };
    s.bind = (...a: unknown[]) => patch(bind(...a), query);
    return s;
  };
  const DB = {
    prepare: (query: string) => ([sql].flat().some((s) => query.includes(s)) ? patch(db.prepare(query), query) : db.prepare(query)),
    batch: (statements: D1PreparedStatement[]) => db.batch(statements),
  } as unknown as D1Database;
  return { env: { DB }, held, release, reads, queries };
}

describe("the weekly leaderboard", () => {
  it("ranks this week's points; a run a minute before Monday counts for last week", async () => {
    const a = await newAccount();
    const b = await newAccount();
    await call("POST", "/v1/me/nickname", { key: a.key, body: { nickname: "Anh" } });
    await call("POST", "/v1/me/nickname", { key: b.key, body: { nickname: "Bảo" } });
    // Sunday 23:58 to 23:59 in Vietnam: last week.
    const late = await play(a.key, "hook_miner", 10_000, { start: MONDAY - 2 * MINUTE, seconds: 60 });
    expect(late.data.points).toBe(55);
    expect(late.data.week).toBe(55);
    // Monday 00:01: this week.
    await play(b.key, "hook_miner", 400, { start: MONDAY + MINUTE, seconds: 60 });

    const board = await call("POST", "/v1/leaderboard", { key: a.key, now: MONDAY + 10 * MINUTE });
    expect(board.data.week).toBe(weekOf(MONDAY));
    expect(board.data.startsAt).toBe(MONDAY);
    expect(board.data.endsAt).toBe(MONDAY + 7 * DAY);
    const names = board.data.top.map((r: { nickname: string }) => r.nickname);
    expect(names).toContain("Bảo");
    expect(names).not.toContain("Anh");
    expect(board.data.me).toBeNull();
    // A's week starts at zero; the total is kept.
    const me = await call("POST", "/v1/me", { key: a.key, now: MONDAY + 10 * MINUTE });
    expect(me.data).toMatchObject({ week: 0, total: 55 });
    // Last week's board still had A.
    const before = await call("POST", "/v1/leaderboard", { key: a.key, now: MONDAY - 1 });
    expect(before.data.me).toMatchObject({ points: 55 });
  });

  it("lists the top 50 in order, ties to whoever got there first, and the player's own rank", async () => {
    const week = weekOf(MONDAY) + 1;
    const base = weekStart(week) + HOUR;
    const ids: string[] = [];
    // 60 players straight into the table: player i has 1000 - 10 i points;
    // players 10 and 11 tie, 11 got there first.
    const stmts = [];
    for (let i = 0; i < 60; i++) {
      const id = `p${String(i).padStart(21, "0")}`;
      ids.push(id);
      stmts.push(env.DB.prepare("INSERT INTO accounts (id, nickname, recovery_hash, created_at, total) VALUES (?, ?, ?, 0, ?)").bind(id, `P${i}`, `h${id}`, 5000 + i));
      const points = i === 11 ? 1000 - 10 * 10 : 1000 - 10 * i;
      const reached = i === 11 ? base - 1 : base;
      stmts.push(env.DB.prepare("INSERT INTO weekly (week, account_id, points, reached_at) VALUES (?, ?, ?, ?)").bind(week, id, points, reached));
    }
    await env.DB.batch(stmts);
    const me = await newAccount();
    const res = await play(me.key, "hook_miner", 400, { start: base, seconds: 60 });
    expect(res.data.week).toBe(15);

    const board = await call("POST", "/v1/leaderboard", { key: me.key, now: base + HOUR });
    expect(board.data.top).toHaveLength(LIMITS.boardSize);
    expect(board.data.top[0]).toMatchObject({ rank: 1, nickname: "P0", points: 1000, total: 5000, me: false });
    expect(board.data.top[10].nickname).toBe("P11");
    expect(board.data.top[11].nickname).toBe("P10");
    const points = board.data.top.map((r: { points: number }) => r.points);
    expect([...points].sort((x, y) => y - x)).toEqual(points);
    // 60 players above 15 points: rank 61, off the top 50.
    expect(board.data.me).toEqual({ rank: 61, points: 15 });
    expect(board.data.top.some((r: { me: boolean }) => r.me)).toBe(false);
    // Board entries carry no account ids.
    expect(JSON.stringify(board.data)).not.toContain(ids[0]);
  });

  it("marks the player's own row and works without a key", async () => {
    const week = weekOf(MONDAY) + 2;
    const t = weekStart(week) + HOUR;
    const a = await newAccount(t);
    await play(a.key, "hook_miner", 900, { start: t, seconds: 60 });
    const mine = await call("POST", "/v1/leaderboard", { key: a.key, now: t + HOUR });
    expect(mine.data.top[0]).toMatchObject({ rank: 1, me: true, points: pointsOf(900) });
    expect(mine.data.me).toEqual({ rank: 1, points: pointsOf(900) });
    const anon = await call("POST", "/v1/leaderboard", { now: t + HOUR });
    expect(anon.status).toBe(200);
    expect(anon.data.me).toBeNull();
    expect(anon.data.top[0].me).toBe(false);
  });

  it("keeps the top rows 60 s in one isolate, marks only each viewer's own row, and drops them on a change made here", async () => {
    const week = weekOf(MONDAY) + 5;
    const t = weekStart(week) + HOUR;
    const a = await newAccount(t);
    const b = await newAccount(t);
    await call("POST", "/v1/me/nickname", { key: a.key, body: { nickname: "Anh" }, now: t });
    await call("POST", "/v1/me/nickname", { key: b.key, body: { nickname: "Bảo" }, now: t });
    await play(a.key, "hook_miner", 900, { start: t, seconds: 60 });
    await play(b.key, "hook_miner", 400, { start: t, seconds: 60 });
    const rows = (r: { data: { top: { nickname: string; me: boolean }[] } }) => r.data.top.map((x) => [x.nickname, x.me]);
    const at = t + HOUR;
    expect(rows(await call("POST", "/v1/leaderboard", { key: a.key, now: at }))).toEqual([["Anh", true], ["Bảo", false]]);
    await env.DB.prepare("UPDATE weekly SET points = 999 WHERE week = ? AND account_id = ?").bind(week, b.id).run();
    const cached = await call("POST", "/v1/leaderboard", { key: b.key, now: at + LIMITS.boardCacheMs - 1 });
    expect(rows(cached), "the cached order, with b's own row marked for b").toEqual([["Anh", false], ["Bảo", true]]);
    expect(cached.data.me, "a viewer whose own position changed is counted afresh").toEqual({ rank: 1, points: 999 });
    expect(rows(await call("POST", "/v1/leaderboard", { now: at + LIMITS.boardCacheMs - 1 }))).toEqual([["Anh", false], ["Bảo", false]]);
    expect(rows(await call("POST", "/v1/leaderboard", { key: b.key, now: at + LIMITS.boardCacheMs }))).toEqual([["Bảo", true], ["Anh", false]]);
    await env.DB.prepare("UPDATE weekly SET points = 1 WHERE week = ? AND account_id = ?").bind(week, b.id).run();
    await call("POST", "/v1/me/nickname", { key: a.key, body: { nickname: "Anh Ba" }, now: at + LIMITS.boardCacheMs + 1 });
    expect(rows(await call("POST", "/v1/leaderboard", { key: a.key, now: at + LIMITS.boardCacheMs + 2 }))).toEqual([["Anh Ba", true], ["Bảo", false]]);
  });

  it("never serves last week's cached rows after Monday 00:00 in Vietnam", async () => {
    const week = weekOf(MONDAY) + 6;
    const monday = weekStart(week + 1);
    const a = await newAccount(monday - HOUR);
    await play(a.key, "hook_miner", 900, { start: monday - HOUR, seconds: 60 });
    const sunday = await call("POST", "/v1/leaderboard", { key: a.key, now: monday - 10_000 });
    expect([sunday.data.week, sunday.data.top.length]).toEqual([week, 1]);
    const next = await call("POST", "/v1/leaderboard", { key: a.key, now: monday + 10_000 });
    expect([next.data.week, next.data.top, next.data.me]).toEqual([week + 1, [], null]);
  });

  it("answers a read in flight from the rows it checked, though a write or the next week replaces them meanwhile", async () => {
    const week = weekOf(MONDAY) + 8;
    const monday = weekStart(week + 1);
    const a = await newAccount(monday - HOUR);
    await call("POST", "/v1/me/nickname", { key: a.key, body: { nickname: "Chi" }, now: monday - HOUR });
    await play(a.key, "hook_miner", 900, { start: monday - HOUR, seconds: 60 });
    const names = (r: { data: { top: { nickname: string }[] } }) => r.data.top.map((x) => x.nickname);
    expect(names(await call("POST", "/v1/leaderboard", { now: monday - 2 * MINUTE }))).toEqual(["Chi"]);

    const own = watch("AND account_id = ?", true);
    const reading = call("POST", "/v1/leaderboard", { key: a.key, now: monday - MINUTE, env: own.env });
    await own.held;
    await call("POST", "/v1/me/nickname", { key: a.key, body: { nickname: "Chi Hai" }, now: monday - MINUTE + 1_000 });
    own.release();
    const during = await reading;
    expect(during.status).toBe(200);
    expect(during.data).toMatchObject({ week, me: { rank: 1 } });
    expect(during.data.top).toHaveLength(1);

    const late = watch("AND account_id = ?", true);
    const sunday = call("POST", "/v1/leaderboard", { key: a.key, now: monday - 10_000, env: late.env });
    await late.held;
    const next = await call("POST", "/v1/leaderboard", { now: monday + 10_000 });
    expect([next.data.week, next.data.top]).toEqual([week + 1, []]);
    late.release();
    const last = await sunday;
    expect(last.data.week).toBe(week);
    expect(names(last)).toEqual(["Chi Hai"]);
  });

  it("never keeps rows read before a change made here once that change is done", async () => {
    const week = weekOf(MONDAY) + 9;
    const t = weekStart(week) + HOUR;
    const a = await newAccount(t);
    await call("POST", "/v1/me/nickname", { key: a.key, body: { nickname: "Dung" }, now: t });
    await play(a.key, "hook_miner", 900, { start: t, seconds: 60 });
    const names = (r: { data: { top: { nickname: string }[] } }) => r.data.top.map((x) => x.nickname);

    const top = watch("ORDER BY w.points DESC", true);
    const filling = call("POST", "/v1/leaderboard", { now: t + 2 * MINUTE, env: top.env });
    await top.held;
    await call("POST", "/v1/me/nickname", { key: a.key, body: { nickname: "Dung Ba" }, now: t + 2 * MINUTE + 1_000 });
    expect(names(await call("POST", "/v1/leaderboard", { now: t + 2 * MINUTE + 2_000 }))).toEqual(["Dung Ba"]);
    top.release();
    expect(names(await filling)).toEqual(["Dung"]);
    const later = watch("ORDER BY w.points DESC");
    expect(names(await call("POST", "/v1/leaderboard", { now: t + 2 * MINUTE + 3_000, env: later.env }))).toEqual(["Dung Ba"]);
    expect(later.reads).toEqual([]);
  });

  it("counts a player's rank at most to BOARD_RANK_CAP, then answers BOARD_RANK_CAP + 1", async () => {
    const week = weekOf(MONDAY) + 7;
    const t = weekStart(week) + HOUR;
    const ahead = (from: number, to: number) => seed(week, "ahead", from, to, 500);
    const a = await newAccount(t);
    await play(a.key, "hook_miner", 900, { start: t, seconds: 60 });
    await ahead(1, BOARD_RANK_CAP - 1);
    expect((await call("POST", "/v1/leaderboard", { key: a.key, now: t + HOUR })).data.me.rank).toBe(BOARD_RANK_CAP);
    await ahead(BOARD_RANK_CAP, BOARD_RANK_CAP + 5);
    expect((await call("POST", "/v1/leaderboard", { key: a.key, now: t + HOUR + LIMITS.rankCountMs })).data.me.rank).toBe(BOARD_RANK_CAP + 1);
  });

  it("reads about BOARD_RANK_CAP rows at most for a player's rank, however many tie with them", async () => {
    const week = weekOf(MONDAY) + 10;
    const t = weekStart(week) + HOUR;
    const a = await newAccount(t);
    await play(a.key, "hook_miner", 900, { start: t, seconds: 60 });
    const mine = (await env.DB.prepare("SELECT points, reached_at FROM weekly WHERE week = ? AND account_id = ?")
      .bind(week, a.id)
      .first<{ points: number; reached_at: number }>())!;
    const others = (name: string, n: number, points: number, from: number, step: number) => seed(week, name, 1, n, points, from, step);
    let now = t + HOUR;
    const rank = async () => {
      const count = watch("reached_at < ?3");
      now += LIMITS.rankCountMs;
      const board = await call("POST", "/v1/leaderboard", { key: a.key, now, env: count.env });
      expect(count.reads.length).toBeLessThanOrEqual(1);
      for (const n of count.reads) expect(n).toBeLessThanOrEqual(BOARD_RANK_CAP + 10);
      return board.data.me.rank;
    };
    await others("behind", 3 * BOARD_RANK_CAP, mine.points, mine.reached_at, 1);
    await others("above", 5, mine.points + 1, 0, 0);
    expect(await rank()).toBe(6);
    await others("earlier", 1_500, mine.points, mine.reached_at, -1);
    expect(await rank()).toBe(BOARD_RANK_CAP + 1);
    await others("far above", 1_500, mine.points + 1, 0, 0);
    expect(await rank()).toBe(BOARD_RANK_CAP + 1);
  });

  it("answers BOARD_RANK_CAP + 1 behind the week's 1,000th row without counting once that row is known, and the exact rank at it or above", async () => {
    const week = weekOf(MONDAY) + 11;
    const t = weekStart(week) + HOUR;
    const a = await newAccount(t);
    await play(a.key, "hook_miner", 900, { start: t, seconds: 60 });
    const p = (await env.DB.prepare("SELECT points FROM weekly WHERE week = ? AND account_id = ?").bind(week, a.id).first<{ points: number }>())!.points;
    const others = (name: string, n: number, points: number) => seed(week, name, 1, n, points, 0, 1);
    const at = (points: number, reached: number) =>
      env.DB.prepare("UPDATE weekly SET points = ?, reached_at = ? WHERE week = ? AND account_id = ?").bind(points, reached, week, a.id).run();
    let now = t + HOUR;
    const view = async () => {
      const rank = watch(["reached_at < ?3", "OFFSET"]);
      now += 1_000;
      const board = await call("POST", "/v1/leaderboard", { key: a.key, now, env: rank.env });
      return [board.data.me.rank, rank.reads.length];
    };
    await others("ahead", BOARD_RANK_CAP + 5, p + 1);

    await at(p + 1, BOARD_RANK_CAP + 1);
    expect(await view()).toEqual([BOARD_RANK_CAP + 1, 2]);
    expect(await view()).toEqual([BOARD_RANK_CAP + 1, 0]);
    await at(p + 1, BOARD_RANK_CAP);
    expect(await view()).toEqual([BOARD_RANK_CAP, 1]);
    await at(p + 1, 2);
    expect(await view()).toEqual([2, 1]);

    await at(p + 1, BOARD_RANK_CAP + 1);
    now += 2 * MINUTE;
    await call("POST", "/v1/me/nickname", { key: a.key, body: { nickname: "Em" }, now });
    expect(await view()).toEqual([BOARD_RANK_CAP + 1, 0]);

    await others("higher", 500, p + 2);
    await at(p + 1, 700);
    expect(await view()).toEqual([BOARD_RANK_CAP + 1, 2]);
    expect(await view()).toEqual([BOARD_RANK_CAP + 1, 0]);
    await at(p + 1, 400);
    expect(await view()).toEqual([500 + 399 + 1, 1]);
    await play(a.key, "hook_miner", 900, { start: weekStart(week + 1) + HOUR, seconds: 60 });
    expect((await call("POST", "/v1/leaderboard", { key: a.key, now: weekStart(week + 1) + 2 * HOUR })).data.me.rank).toBe(1);
  });

  it("keeps the furthest 1,000th row known when an earlier fetch finishes late, and answers when the fetch fails", async () => {
    const week = weekOf(MONDAY) + 12;
    const t = weekStart(week) + HOUR;
    const a = await newAccount(t);
    await play(a.key, "hook_miner", 900, { start: t, seconds: 60 });
    const p = (await env.DB.prepare("SELECT points FROM weekly WHERE week = ? AND account_id = ?").bind(week, a.id).first<{ points: number }>())!.points;
    const others = (name: string, n: number, points: number) => seed(week, name, 1, n, points, 0, 1);
    const at = (reached: number) =>
      env.DB.prepare("UPDATE weekly SET points = ?, reached_at = ? WHERE week = ? AND account_id = ?").bind(p + 1, reached, week, a.id).run();
    let now = t + HOUR;
    const view = async (DB?: D1Database) => {
      const rank = watch(["reached_at < ?3", "OFFSET"]);
      now += 1_000;
      const board = await call("POST", "/v1/leaderboard", { key: a.key, now, env: DB ? { DB } : rank.env });
      return [board.status, board.data.me.rank, rank.reads.length];
    };
    await others("ahead", BOARD_RANK_CAP + 5, p + 1);
    await at(BOARD_RANK_CAP + 1);

    const early = watch("OFFSET", true);
    now += 1_000;
    const late = call("POST", "/v1/leaderboard", { key: a.key, now, env: early.env });
    await early.held;
    await others("higher", 500, p + 2);
    now += LIMITS.boardWaitMs;
    expect(await view()).toEqual([200, BOARD_RANK_CAP + 1, 2]);
    early.release();
    expect((await late).data.me.rank).toBe(BOARD_RANK_CAP + 1);
    await at(700);
    expect(await view()).toEqual([200, BOARD_RANK_CAP + 1, 0]);

    await others("top", BOARD_RANK_CAP, p + 3);
    await at(400);
    const db = env.DB;
    const broken = {
      prepare: (query: string) =>
        query.includes("OFFSET") ? { bind: () => ({ all: () => Promise.reject(new Error("D1_ERROR")), first: () => Promise.reject(new Error("D1_ERROR")) }) } : db.prepare(query),
      batch: (statements: D1PreparedStatement[]) => db.batch(statements),
    } as unknown as D1Database;
    expect(await view(broken)).toEqual([200, BOARD_RANK_CAP + 1, 0]);
    expect(await view(), "the count is kept, and the fetch waits for the next count").toEqual([200, BOARD_RANK_CAP + 1, 0]);
    now += LIMITS.rankCountMs;
    expect(await view(), "the next count fetches again").toEqual([200, BOARD_RANK_CAP + 1, 2]);
    expect(await view()).toEqual([200, BOARD_RANK_CAP + 1, 0]);
  });

  it("reads about no rows for a capped viewer's rank once the week's 1,000th row is known", async () => {
    const week = weekOf(MONDAY) + 13;
    const t = weekStart(week) + HOUR;
    const a = await newAccount(t);
    await play(a.key, "hook_miner", 900, { start: t, seconds: 60 });
    await seed(week, "ahead", 1, 3 * BOARD_RANK_CAP, 500);
    const view = async (now: number) => {
      const all = watch("");
      const board = await call("POST", "/v1/leaderboard", { key: a.key, now, env: all.env });
      return { rank: board.data.me.rank, rows: all.reads.reduce((s, n) => s + n, 0) };
    };
    const cold = await view(t + HOUR);
    expect(cold.rank).toBe(BOARD_RANK_CAP + 1);
    expect(cold.rows).toBeGreaterThan(BOARD_RANK_CAP);
    const warm = await view(t + HOUR + 1_000);
    expect(warm.rank).toBe(BOARD_RANK_CAP + 1);
    expect(warm.rows).toBeLessThanOrEqual(5);
  });

  it("keeps the count ahead of a position 5 minutes, past the top rows' 60 s and past other players' runs, so a repeated view reads about 3 rows", async () => {
    const week = weekOf(MONDAY) + 14;
    const t = weekStart(week) + HOUR;
    const a = await newAccount(t);
    await play(a.key, "hook_miner", 900, { start: t, seconds: 60 });
    const b = await newAccount(t);
    await play(b.key, "hook_miner", 900, { start: t + 2 * MINUTE, seconds: 60 });
    const pointsOfAccount = async (id: string) => (await env.DB.prepare("SELECT points FROM weekly WHERE week = ? AND account_id = ?").bind(week, id).first<{ points: number }>())!.points;
    const p = await pointsOfAccount(a.id);
    expect(await pointsOfAccount(b.id)).toBe(p);
    await seed(week, "ahead", 1, 998, p + 1);
    const view = async (key: string, now: number) => {
      const all = watch("");
      const board = await call("POST", "/v1/leaderboard", { key, now, env: all.env });
      return {
        rank: board.data.me.rank,
        rows: all.reads.reduce((s, n) => s + n, 0),
        counted: all.queries.some((q) => q.includes("reached_at < ?3")),
        filled: all.queries.some((q) => q.includes("ORDER BY w.points DESC")),
      };
    };
    const now = t + HOUR;
    const cold = await view(a.key, now);
    expect([cold.rank, cold.counted]).toEqual([999, true]);
    expect(cold.rows).toBeGreaterThan(900);
    const warm = await view(a.key, now + 1_000);
    expect([warm.rank, warm.counted]).toEqual([999, false]);
    expect(warm.rows).toBeLessThanOrEqual(5);
    const z = await newAccount(now - 2 * HOUR);
    await play(z.key, "hook_miner", 0, { start: now - 2 * HOUR, seconds: 60 });
    expect(await view(a.key, now + 1_500), "a run that scored nothing refills the top rows and keeps the count").toMatchObject({ rank: 999, counted: false, filled: true });
    expect(await view(b.key, now + 2_000)).toMatchObject({ rank: 1000, counted: true });

    const c = await newAccount(now - 2 * HOUR);
    await play(c.key, "hook_miner", 10_000, { start: now - 2 * HOUR, seconds: 60 });
    expect(await pointsOfAccount(c.id)).toBeGreaterThan(p + 1);
    expect(await view(a.key, now + 3_000), "another player's run keeps the count, up to 5 minutes old").toMatchObject({ rank: 999, counted: false });
    await play(a.key, "hook_miner", 1, { start: now + 4_000, seconds: 3 });
    expect(await view(a.key, now + 8_000), "the player's own run is a new position, counted afresh").toMatchObject({ rank: 1000, counted: true });
    expect(await view(a.key, now + 9_000)).toMatchObject({ rank: 1000, counted: false });
    expect(await view(a.key, now + 8_000 + LIMITS.boardCacheMs), "the top rows refill after 60 s, the count stays").toMatchObject({ rank: 1000, counted: false, filled: true });
    expect(await view(a.key, now + 8_000 + LIMITS.rankCountMs), "counted again after 5 minutes").toMatchObject({ rank: 1000, counted: true });
  });

  it("takes the rank of a viewer inside the top 50 from the list, with no count", async () => {
    const week = weekOf(MONDAY) + 20;
    const t = weekStart(week) + HOUR;
    await seed(week, "lead", 1, 3, 900);
    const a = await newAccount(t);
    await play(a.key, "hook_miner", 900, { start: t, seconds: 60 });
    const p = (await env.DB.prepare("SELECT points FROM weekly WHERE week = ? AND account_id = ?").bind(week, a.id).first<{ points: number }>())!.points;
    const count = watch("reached_at < ?3");
    const board = await call("POST", "/v1/leaderboard", { key: a.key, now: t + HOUR, env: count.env });
    expect(board.data.me).toEqual({ rank: 4, points: p });
    expect(board.data.top.findIndex((r: { me: boolean }) => r.me)).toBe(3);
    expect(count.reads, "no count for a viewer the list already ranks").toHaveLength(0);
  });

  it("keeps a top-50 viewer's rank equal to their highlighted row when a run in another isolate passes them", async () => {
    const week = weekOf(MONDAY) + 21;
    const t = weekStart(week) + HOUR;
    await seed(week, "lead", 1, 4, 900);
    const p = await newAccount(t);
    await play(p.key, "hook_miner", 900, { start: t, seconds: 60 });
    const q = await newAccount(t);
    await play(q.key, "hook_miner", 400, { start: t, seconds: 60 });
    const now = t + HOUR;
    const highlighted = (r: { data: { top: { me: boolean }[] } }) => r.data.top.findIndex((x) => x.me) + 1;
    const first = await call("POST", "/v1/leaderboard", { key: p.key, now });
    expect([first.data.me.rank, highlighted(first)]).toEqual([5, 5]);
    await env.DB.prepare("UPDATE weekly SET points = 500, reached_at = ? WHERE week = ? AND account_id = ?").bind(now, week, q.id).run();
    const later = await call("POST", "/v1/leaderboard", { key: p.key, now: now + LIMITS.boardCacheMs });
    expect(highlighted(later)).toBe(6);
    expect(later.data.me.rank, "the card agrees with the highlighted row").toBe(6);
  });

  it("keeps the top rows for a finish that is replayed, refused or rolled back by a CHECK", async () => {
    const week = weekOf(MONDAY) + 22;
    const t = weekStart(week) + HOUR;
    const a = await newAccount(t);
    await play(a.key, "hook_miner", 900, { start: t, seconds: 60 });
    const c = await newAccount(t);
    const now = t + HOUR;
    const spentTicket = await call("POST", "/v1/runs", { key: c.key, body: { game: "hook_miner" }, now: now - 2 * MINUTE });
    expect((await call("POST", RUN_FINISH_PATH, { key: c.key, body: { ticket: spentTicket.data.ticket, score: 400, won: false, seconds: 60 }, now: now - MINUTE })).status).toBe(200);
    expect((await call("POST", "/v1/leaderboard", { key: a.key, now })).status).toBe(200);
    const fills = async (at: number) => {
      const top = watch("ORDER BY w.points DESC");
      await call("POST", "/v1/leaderboard", { key: a.key, now: at, env: top.env });
      return top.reads.length;
    };

    const replay = await call("POST", RUN_FINISH_PATH, { key: c.key, body: { ticket: spentTicket.data.ticket, score: 400, won: false, seconds: 60 }, now: now + 1_000 });
    expect(replay.status).toBe(409);
    expect(await fills(now + 2_000), "a replayed ticket").toBe(0);

    const tooShort = await call("POST", "/v1/runs", { key: c.key, body: { game: "hook_miner" }, now: now + 3_000 });
    const refused = await call("POST", RUN_FINISH_PATH, { key: c.key, body: { ticket: tooShort.data.ticket, score: 400, won: false, seconds: 1 }, now: now + 4_000 });
    expect(refused.status).toBe(422);
    expect(await fills(now + 5_000), "a refused run").toBe(0);

    const db = env.DB;
    const checked = {
      prepare: (query: string) => db.prepare(query),
      batch: () => Promise.reject(new Error("D1_ERROR: CHECK constraint failed: spends <= 1")),
    } as unknown as D1Database;
    const rolledBack = await call("POST", "/v1/runs", { key: c.key, body: { game: "hook_miner" }, now: now + 6_000 });
    const check = await call("POST", RUN_FINISH_PATH, { key: c.key, body: { ticket: rolledBack.data.ticket, score: 1, won: false, seconds: 3 }, now: now + 9_000, env: { DB: checked } });
    expect(check.status).toBe(409);
    expect(await fills(now + 10_000), "a batch rolled back by a CHECK").toBe(0);
  });

  it("shares one fill and one count among views that miss together, and keeps no failed one", async () => {
    const week = weekOf(MONDAY) + 15;
    const t = weekStart(week) + HOUR;
    const a = await newAccount(t);
    await play(a.key, "hook_miner", 900, { start: t, seconds: 60 });
    const p = (await env.DB.prepare("SELECT points FROM weekly WHERE week = ? AND account_id = ?").bind(week, a.id).first<{ points: number }>())!.points;
    await seed(week, "ahead", 1, 998, p + 1);
    const ran = (q: string[], part: string) => q.filter((x) => x.includes(part)).length;
    let now = t + HOUR;
    await call("POST", "/v1/leaderboard", { key: a.key, now });

    now += LIMITS.rankCountMs;
    const all = watch("");
    const burst = await Promise.all(Array.from({ length: 20 }, () => call("POST", "/v1/leaderboard", { key: a.key, now, env: all.env })));
    expect(burst.map((r) => r.data.me.rank)).toEqual(Array(20).fill(999));
    expect([ran(all.queries, "ORDER BY w.points DESC"), ran(all.queries, "reached_at < ?3")]).toEqual([1, 1]);

    now += LIMITS.boardCacheMs;
    const first = watch("ORDER BY w.points DESC", true);
    const leading = call("POST", "/v1/leaderboard", { now, env: first.env });
    await first.held;
    const behind = watch("");
    const earlier = Promise.all(Array.from({ length: 5 }, () => call("POST", "/v1/leaderboard", { key: a.key, now: now - 500, env: behind.env })));
    first.release();
    expect((await earlier).map((r) => r.data.me.rank)).toEqual(Array(5).fill(999));
    expect(ran(behind.queries, "ORDER BY w.points DESC"), "a clock 500 ms behind the entry joins its fill").toBe(0);
    await leading;

    const db = env.DB;
    const failing = (part: string) =>
      ({
        prepare: (query: string) =>
          query.includes(part) ? { bind: () => ({ all: () => Promise.reject(new Error("D1_ERROR")), first: () => Promise.reject(new Error("D1_ERROR")) }) } : db.prepare(query),
        batch: (statements: D1PreparedStatement[]) => db.batch(statements),
      }) as unknown as D1Database;
    now += LIMITS.boardCacheMs;
    expect((await call("POST", "/v1/leaderboard", { key: a.key, now, env: { DB: failing("ORDER BY w.points DESC") } })).status).toBe(500);
    expect((await call("POST", "/v1/leaderboard", { key: a.key, now: now + 1_000 })).data.me.rank).toBe(999);
    now += 1_000 + LIMITS.rankCountMs;
    expect((await call("POST", "/v1/leaderboard", { key: a.key, now, env: { DB: failing("reached_at < ?3") } })).status).toBe(500);
    const again = watch("");
    expect((await call("POST", "/v1/leaderboard", { key: a.key, now: now + 1_000, env: again.env })).data.me.rank).toBe(999);
    expect([ran(again.queries, "ORDER BY w.points DESC"), ran(again.queries, "reached_at < ?3")]).toEqual([0, 1]);
  });

  it("starts its own fill or count once another view's has been pending LIMITS.boardWaitMs, so a request that never settles cannot hang the board", async () => {
    const week = weekOf(MONDAY) + 16;
    const t = weekStart(week) + HOUR;
    const a = await newAccount(t);
    await play(a.key, "hook_miner", 900, { start: t, seconds: 60 });
    const p = (await env.DB.prepare("SELECT points FROM weekly WHERE week = ? AND account_id = ?").bind(week, a.id).first<{ points: number }>())!.points;
    await seed(week, "ahead", 1, 998, p + 1);
    const db = env.DB;
    const never = (part: string) => {
      let reached = () => {};
      const issued = new Promise<void>((r) => (reached = r));
      const hang = () => {
        reached();
        return new Promise(() => {});
      };
      const DB = {
        prepare: (query: string) => (query.includes(part) ? { bind: () => ({ all: hang, first: hang }) } : db.prepare(query)),
        batch: (statements: D1PreparedStatement[]) => db.batch(statements),
      } as unknown as D1Database;
      return { DB, issued };
    };
    const rankInTime = async (now: number) => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      const hung = new Promise<"hung">((r) => (timer = setTimeout(() => r("hung"), 2_000)));
      const r = await Promise.race([call("POST", "/v1/leaderboard", { key: a.key, now }), hung]);
      clearTimeout(timer);
      return r === "hung" ? r : r.data.me.rank;
    };
    let now = t + HOUR;
    const fill = never("ORDER BY w.points DESC");
    void call("POST", "/v1/leaderboard", { key: a.key, now, env: { DB: fill.DB } });
    await fill.issued;
    expect(await rankInTime(now + LIMITS.boardWaitMs), "a fill that never settles").toBe(999);

    now += LIMITS.boardWaitMs + LIMITS.rankCountMs;
    await call("POST", "/v1/leaderboard", { now });
    const count = never("reached_at < ?3");
    void call("POST", "/v1/leaderboard", { key: a.key, now: now + 1, env: { DB: count.DB } });
    await count.issued;
    expect(await rankInTime(now + 1 + LIMITS.boardWaitMs), "a count that never settles").toBe(999);
  });

  it("drops the cache when a run commits but its outcome cannot be read back", async () => {
    const week = weekOf(MONDAY) + 18;
    const t = weekStart(week) + HOUR;
    const a = await newAccount(t);
    await play(a.key, "hook_miner", 900, { start: t, seconds: 60 });
    const c = await newAccount(t);
    const now = t + HOUR;
    expect((await call("POST", "/v1/leaderboard", { key: a.key, now })).data.me.rank).toBe(1);
    const db = env.DB;
    const blind = {
      prepare: (query: string) =>
        query.includes("SELECT earned, points, coins FROM tickets") ? { bind: () => ({ first: () => Promise.reject(new Error("D1_ERROR")) }) } : db.prepare(query),
      batch: (statements: D1PreparedStatement[]) => db.batch(statements),
    } as unknown as D1Database;
    const ticket = await call("POST", "/v1/runs", { key: c.key, body: { game: "hook_miner" }, now: now + 1_000 });
    const finished = await call("POST", RUN_FINISH_PATH, { key: c.key, body: { ticket: ticket.data.ticket, score: 10_000, won: false, seconds: 60 }, now: now + 61_000, env: { DB: blind } });
    expect(finished.status).toBe(500);
    expect((await env.DB.prepare("SELECT points FROM weekly WHERE week = ? AND account_id = ?").bind(week, c.id).first<{ points: number }>())!.points).toBeGreaterThan(0);
    expect((await call("POST", "/v1/leaderboard", { key: a.key, now: now + 2_000 })).data.me.rank, "the run in the isolate counts at once").toBe(2);
  });

  it("drops the cache when a run's batch or a nickname change reports an error, since either may have been applied", async () => {
    const week = weekOf(MONDAY) + 19;
    const t = weekStart(week) + HOUR;
    const a = await newAccount(t);
    await call("POST", "/v1/me/nickname", { key: a.key, body: { nickname: "Hà" }, now: t });
    await play(a.key, "hook_miner", 900, { start: t, seconds: 60 });
    const c = await newAccount(t);
    const now = t + HOUR;
    const board = async (at: number) => (await call("POST", "/v1/leaderboard", { key: a.key, now: at })).data;
    expect((await board(now)).me.rank).toBe(1);
    const db = env.DB;
    const lostAfterCommit = {
      prepare: (query: string) => db.prepare(query),
      batch: async (statements: D1PreparedStatement[]) => {
        await db.batch(statements);
        throw new Error("D1_ERROR: the connection was lost");
      },
    } as unknown as D1Database;
    const ticket = await call("POST", "/v1/runs", { key: c.key, body: { game: "hook_miner" }, now: now + 1_000 });
    const run = await call("POST", RUN_FINISH_PATH, { key: c.key, body: { ticket: ticket.data.ticket, score: 10_000, won: false, seconds: 60 }, now: now + 61_000, env: { DB: lostAfterCommit } });
    expect(run.status).toBe(500);
    expect((await board(now + 2_000)).me.rank, "a run whose batch reported an error, but was applied").toBe(2);

    const renamedThenLost = {
      prepare: (query: string) => {
        const statement = db.prepare(query);
        if (!query.startsWith("UPDATE accounts SET nickname")) return statement;
        return {
          bind: (...args: unknown[]) => {
            const bound = statement.bind(...args);
            return { run: async () => (await bound.run(), Promise.reject(new Error("D1_ERROR: the connection was lost"))) };
          },
        };
      },
    } as unknown as D1Database;
    const renamed = await call("POST", "/v1/me/nickname", { key: a.key, body: { nickname: "Hà Ba" }, now: now + 3_000, env: { DB: renamedThenLost } });
    expect(renamed.status).toBe(500);
    expect((await board(now + 4_000)).top.map((r: { nickname: string }) => r.nickname), "a rename that reported an error, but was applied").toContain("Hà Ba");
  });

  it("hands the shared fill and count to waitUntil, so they outlive the request that started them", async () => {
    const week = weekOf(MONDAY) + 17;
    const t = weekStart(week) + HOUR;
    await seed(week, "ahead", 1, LIMITS.boardSize + 10, 900);
    const a = await newAccount(t);
    await play(a.key, "hook_miner", 900, { start: t, seconds: 60 });
    const waited: Promise<unknown>[] = [];
    const r = await call("POST", "/v1/leaderboard", { key: a.key, now: t + HOUR, deps: { waitUntil: (work) => waited.push(work) } });
    expect(r.data.me.rank).toBe(LIMITS.boardSize + 11);
    expect(waited).toHaveLength(2);
    await Promise.all(waited);

    await call("POST", "/v1/me/nickname", { key: a.key, body: { nickname: "Giang" }, now: t + HOUR });
    const passed: Promise<unknown>[] = [];
    const ctx = { waitUntil: (work: Promise<unknown>) => passed.push(work), passThroughOnException: () => {} } as unknown as ExecutionContext;
    const res = await worker.fetch!(new Request("http://api.test/v1/leaderboard", { method: "POST", headers: { "cf-connecting-ip": freshIp() }, body: "{}" }), env, ctx);
    expect(res.status).toBe(200);
    expect(passed.length, "the Worker's fetch passes its ctx.waitUntil").toBeGreaterThanOrEqual(1);
    await Promise.all(passed);
  });
});

function pointsOf(score: number): number {
  return Math.floor(Math.sqrt(score) / 2) + 5;
}

describe("the budget for fresh rank counts", () => {
  const COUNT = "reached_at < ?3";
  const hourOf = (now: number) => Math.floor(now / HOUR);
  const tally = async (now: number) =>
    (await env.DB.prepare("SELECT rank_rows, d1_rows FROM table_writes WHERE day = ?").bind(Math.floor(now / DAY)).first<{ rank_rows: number; d1_rows: number }>()) ?? { rank_rows: 0, d1_rows: 0 };
  const own = (week: number, id: string) =>
    env.DB.prepare("SELECT seen_rank, seen_at, fresh_hour, fresh_count FROM weekly WHERE week = ? AND account_id = ?")
      .bind(week, id)
      .first<{ seen_rank: number | null; seen_at: number | null; fresh_hour: number; fresh_count: number }>();
  const addressKey = async (ip: string) => {
    const salt = (await env.DB.prepare("SELECT value FROM meta WHERE key = 'ip_salt'").first<{ value: string }>())!.value;
    return `rankcount:${(await sha256(salt + ip)).slice(0, 32)}`;
  };
  const addressCount = async (ip: string, now: number) =>
    (await env.DB.prepare("SELECT count FROM rate_limits WHERE key = ? AND window_start = ?").bind(await addressKey(ip), hourOf(now)).first<{ count: number }>())?.count ?? 0;
  const board = async (opts: CallOptions) => {
    const pending: Promise<unknown>[] = [];
    const r = await call("POST", "/v1/leaderboard", { ...opts, deps: { waitUntil: (work) => pending.push(work) } });
    await Promise.all(pending);
    return r;
  };
  const player = async (week: number, ahead: number) => {
    const t = weekStart(week) + HOUR;
    if (ahead > 0) await seed(week, `w${week}x`, 1, ahead, 30);
    const a = await newAccount(t);
    await play(a.key, "hook_miner", 900, { start: t, seconds: 60 });
    const points = (await env.DB.prepare("SELECT points FROM weekly WHERE week = ? AND account_id = ?").bind(week, a.id).first<{ points: number }>())!.points;
    return { ...a, t, points };
  };

  it("meters a fresh count of 200 rows or more against the account, the address and the day, and writes exactly what it counts in the tables' D1 tally", async () => {
    const week = weekOf(MONDAY) + 23;
    const a = await player(week, 499);
    const now = a.t + HOUR;
    const m = meter();
    const r = await board({ key: a.key, now, ip: "203.0.113.7", env: m.env });
    expect(r.data.me).toEqual({ rank: 500, points: a.points });
    expect(await own(week, a.id)).toEqual({ seen_rank: 500, seen_at: now, fresh_hour: hourOf(now), fresh_count: 1 });
    expect(await addressCount("203.0.113.7", now)).toBe(1);
    const day = await tally(now);
    expect(day.rank_rows, "the rows the count really read").toBe(m.readBy(COUNT));
    expect(day.rank_rows).toBeGreaterThanOrEqual(LIMITS.rankMeterRows);
    expect(day.d1_rows, "the rows the limiter really wrote").toBe(m.written());
    const share = await env.DB.prepare("SELECT rank_writes FROM table_writes WHERE day = ?").bind(Math.floor(now / DAY)).first<{ rank_writes: number }>();
    expect(share!.rank_writes, "the board's share holds the same").toBe(m.written());
  });

  it("charges a cheaper fresh count to the day alone, and nothing to the account or the address", async () => {
    const week = weekOf(MONDAY) + 24;
    const a = await player(week, LIMITS.boardSize + 10);
    const now = a.t + HOUR;
    const m = meter();
    const r = await board({ key: a.key, now, ip: "203.0.113.8", env: m.env });
    expect(r.data.me).toEqual({ rank: LIMITS.boardSize + 11, points: a.points });
    expect(await own(week, a.id), "the rank told is kept, the hourly count given back").toMatchObject({ seen_rank: LIMITS.boardSize + 11, fresh_count: 0 });
    expect(await addressCount("203.0.113.8", now)).toBe(0);
    const day = await tally(now);
    expect(day.rank_rows).toBe(m.readBy(COUNT));
    expect(day.rank_rows).toBeLessThan(LIMITS.rankMeterRows);
    expect(day.d1_rows).toBe(m.written());
  });

  it("answers the last rank this week, marked not fresh and writing nothing, once the account's hourly budget is spent; the next hour counts again", async () => {
    const week = weekOf(MONDAY) + 25;
    const a = await player(week, 499);
    let now = a.t + HOUR;
    expect((await board({ key: a.key, now })).data.me.rank).toBe(500);
    await env.DB.prepare("UPDATE weekly SET fresh_count = ? WHERE week = ? AND account_id = ?").bind(LIMITS.rankCountsPerAccountHour, week, a.id).run();
    now += LIMITS.rankCountMs;
    const m = meter();
    const stale = await call("POST", "/v1/leaderboard", { key: a.key, now, env: m.env });
    expect(stale.data.me).toEqual({ rank: 500, points: a.points, fresh: false });
    expect([m.ran(COUNT), m.written(), m.ran("INSERT INTO table_writes")], "no count, no write, no admission").toEqual([0, 0, 0]);
    now = (hourOf(now) + 1) * HOUR + 1_000;
    const next = await call("POST", "/v1/leaderboard", { key: a.key, now });
    expect(next.data.me).toEqual({ rank: 500, points: a.points });
  });

  it("answers not fresh past the address's hourly budget, and fresh from another address", async () => {
    const week = weekOf(MONDAY) + 26;
    const a = await player(week, 499);
    const now = a.t + HOUR;
    await env.DB.prepare("INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, ?)").bind(await addressKey("203.0.113.9"), hourOf(now), LIMITS.rankCountsPerIpHour).run();
    const m = meter();
    const stale = await call("POST", "/v1/leaderboard", { key: a.key, now, ip: "203.0.113.9", env: m.env });
    expect(stale.data.me).toEqual({ points: a.points, fresh: false });
    expect([m.ran(COUNT), m.written()]).toEqual([0, 0]);
    expect(m.readBy("INSERT INTO table_writes") + m.readBy("UPDATE weekly SET fresh_count") + m.readBy("INSERT INTO rate_limits"), "the refused admission's reads, the day's row not made yet").toBe(7);
    expect(LIMITS.rankCountsPerIpHour, "forty accounts at their own hourly budget fit in the address's").toBeGreaterThanOrEqual(40 * LIMITS.rankCountsPerAccountHour);
    expect((await call("POST", "/v1/leaderboard", { key: a.key, now: now + 1_000, ip: "203.0.113.10" })).data.me).toEqual({ rank: 500, points: a.points });
  });

  it("answers not fresh once the day's rank rows or the tables' D1 rows would pass their ceiling, and still answers exactly what needs no count", async () => {
    const week = weekOf(MONDAY) + 27;
    const a = await player(week, 499);
    const lead = await newAccount(a.t);
    await play(lead.key, "hook_miner", 10_000, { start: a.t, seconds: 60 });
    const now = a.t + HOUR;
    const day = Math.floor(now / DAY);
    await env.DB.prepare("INSERT OR REPLACE INTO table_writes (day, rank_rows, d1_rows) VALUES (?, ?, 0)").bind(day, LIMITS.rankRowsDay - 100).run();
    const m = meter();
    expect((await call("POST", "/v1/leaderboard", { key: a.key, now, env: m.env })).data.me).toEqual({ points: a.points, fresh: false });
    expect([m.ran(COUNT), m.written()], "the day's rank rows").toEqual([0, 0]);
    expect(m.readBy("INSERT INTO table_writes") + m.readBy("UPDATE weekly SET fresh_count") + m.readBy("INSERT INTO rate_limits"), "the refused admission's reads").toBe(8);
    expect((await call("POST", "/v1/leaderboard", { key: lead.key, now })).data.me.rank, "a top-50 viewer needs no count").toBe(1);
    await env.DB.prepare("UPDATE table_writes SET rank_rows = 0, d1_rows = ? WHERE day = ?").bind(TABLE_LIMITS.d1RowsAllTablesDay - 1, day).run();
    const n = meter();
    expect((await call("POST", "/v1/leaderboard", { key: a.key, now: now + 1_000, env: n.env })).data.me).toEqual({ points: a.points, fresh: false });
    expect([n.ran(COUNT), n.written()], "the tables' D1 rows").toEqual([0, 0]);
  });

  it("reserves the address's hourly budget atomically: five accounts behind one address with one count left get one fresh rank", async () => {
    const week = weekOf(MONDAY) + 36;
    const t = weekStart(week) + HOUR;
    await seed(week, `w${week}x`, 1, 499, 30);
    const keys: string[] = [];
    for (let i = 0; i < 5; i++) {
      const a = await newAccount(t);
      await play(a.key, "hook_miner", 900, { start: t + i * 1_000, seconds: 60 });
      keys.push(a.key);
    }
    const now = t + HOUR;
    await env.DB.prepare("INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, ?)").bind(await addressKey("203.0.113.12"), hourOf(now), LIMITS.rankCountsPerIpHour - 1).run();
    const views = await Promise.all(keys.map((key) => board({ key, now, ip: "203.0.113.12" })));
    expect(views.filter((r) => r.data.me.fresh !== false), "one fresh rank").toHaveLength(1);
    expect(await addressCount("203.0.113.12", now)).toBe(LIMITS.rankCountsPerIpHour);
  });

  it("checks the day's ceilings on the day's first fresh count too", async () => {
    const week = weekOf(MONDAY) + 37;
    const a = await player(week, 499);
    const now = a.t + HOUR;
    expect(await tally(now)).toEqual({ rank_rows: 0, d1_rows: 0 });
    const m = meter();
    const r = await board({ key: a.key, now, env: { TABLE_D1_ROWS_DAY: String(LIMITS.rankBudgetWrites - 1), ...m.env } });
    expect(r.data.me).toEqual({ points: a.points, fresh: false });
    expect([m.ran(COUNT), m.written()]).toEqual([0, 0]);
  });

  it("never moves an hourly window back: a request from the hour before counts against the newer window", async () => {
    const week = weekOf(MONDAY) + 38;
    const a = await player(week, 499);
    const now = a.t + 2 * HOUR;
    const ip = "203.0.113.13";
    await env.DB.prepare("UPDATE weekly SET fresh_hour = ?, fresh_count = ? WHERE week = ? AND account_id = ?").bind(hourOf(now) + 1, LIMITS.rankCountsPerAccountHour, week, a.id).run();
    const m = meter();
    const older = await board({ key: a.key, now, ip, env: m.env });
    expect(older.data.me, "the account's newer window is spent").toEqual({ points: a.points, fresh: false });
    expect(await own(week, a.id)).toMatchObject({ fresh_hour: hourOf(now) + 1, fresh_count: LIMITS.rankCountsPerAccountHour });
    await env.DB.prepare("UPDATE weekly SET fresh_hour = 0, fresh_count = 0 WHERE week = ? AND account_id = ?").bind(week, a.id).run();
    await env.DB.prepare("INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, ?)").bind(await addressKey(ip), hourOf(now) + 1, LIMITS.rankCountsPerIpHour).run();
    const behind = await board({ key: a.key, now: now + 1_000, ip });
    expect(behind.data.me, "the address's newer window is spent").toEqual({ points: a.points, fresh: false });
    const kept = await env.DB.prepare("SELECT window_start, count FROM rate_limits WHERE key = ?").bind(await addressKey(ip)).first<{ window_start: number; count: number }>();
    expect(kept).toEqual({ window_start: hourOf(now) + 1, count: LIMITS.rankCountsPerIpHour });
  });

  it("keeps the rank of a newer count when an older one settles last, metered or cheap, and still gives the cheap count's hourly allowance back", async () => {
    for (const [offset, ahead] of [[39, 499], [40, LIMITS.boardSize + 10]]) {
      const week = weekOf(MONDAY) + offset;
      const a = await player(week, ahead);
      const now = a.t + HOUR;
      await env.DB.prepare("UPDATE weekly SET seen_rank = 7, seen_at = ? WHERE week = ? AND account_id = ?").bind(now + 1_000, week, a.id).run();
      const r = await board({ key: a.key, now, ip: `203.0.113.${offset}` });
      expect(r.data.me).toEqual({ rank: ahead + 1, points: a.points });
      expect(await own(week, a.id), `${ahead + 1}: the newer rank stays`).toMatchObject({ seen_rank: 7, seen_at: now + 1_000 });
      if (ahead < LIMITS.rankMeterRows) expect((await own(week, a.id))!.fresh_count, "the cheap count's allowance given back").toBe(0);
    }
  });

  it("keeps the board's writes within its share of the tables' D1 tally, so board views alone never close the tables", async () => {
    const week = weekOf(MONDAY) + 41;
    const t = weekStart(week) + HOUR;
    await seed(week, `w${week}x`, 1, LIMITS.boardSize, 30);
    const vars = { TABLE_D1_ROWS_DAY: "60" };
    const share = Math.floor(60 * LIMITS.rankWritesShare);
    const now = t + HOUR;
    const fresh: boolean[] = [];
    for (let i = 0; i < 12; i++) {
      const a = await newAccount(t);
      await play(a.key, "hook_miner", 900, { start: t + i * 1_000, seconds: 60 });
      fresh.push((await board({ key: a.key, now: now + i * 1_000, ip: "203.0.113.41", env: vars })).data.me.fresh !== false);
    }
    const probe = await call("POST", "/v1/tables/quick", { key: (await newAccount(t)).key, body: { room: "none" }, now, env: vars });
    expect([probe.status, probe.data.error], "the tables' daily cap still lets a join through").toEqual([400, "bad_room"]);
    expect((await tally(now)).d1_rows).toBeLessThanOrEqual(share);
    expect(fresh.filter(Boolean), "fresh counts until the board's share is spent").toHaveLength(Math.floor(share / LIMITS.rankBudgetWrites));
  });

  it("answers not fresh, writing nothing, and logs it when the admission itself fails", async () => {
    const week = weekOf(MONDAY) + 42;
    const a = await player(week, 499);
    const db = env.DB;
    const marked = new WeakSet<object>();
    const broken = {
      prepare: (query: string) => {
        const s = db.prepare(query);
        if (!query.includes("INSERT INTO table_writes (day, rank_rows")) return s;
        return {
          bind: (...v: unknown[]) => {
            const b = s.bind(...v);
            marked.add(b);
            return b;
          },
        };
      },
      batch: (statements: D1PreparedStatement[]) => (statements.some((s) => marked.has(s)) ? Promise.reject(new Error("D1_ERROR")) : db.batch(statements)),
    } as unknown as D1Database;
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const r = await board({ key: a.key, now: a.t + HOUR, env: { DB: broken } });
      expect(r.data.me).toEqual({ points: a.points, fresh: false });
      expect(logged, "the failure is logged").toHaveBeenCalled();
    } finally {
      logged.mockRestore();
    }
    expect(await own(week, a.id)).toMatchObject({ seen_rank: null, fresh_count: 0 });
  });

  it("never answers last week's rank this week", async () => {
    const week = weekOf(MONDAY) + 28;
    const a = await player(week, 499);
    expect((await board({ key: a.key, now: a.t + HOUR })).data.me.rank).toBe(500);
    const next = weekStart(week + 1) + HOUR;
    await seed(week + 1, `w${week}n`, 1, LIMITS.boardSize + 10, 30);
    await play(a.key, "hook_miner", 900, { start: next, seconds: 60 });
    await env.DB.prepare("UPDATE weekly SET fresh_hour = ?, fresh_count = ? WHERE week = ? AND account_id = ?").bind(hourOf(next + HOUR), LIMITS.rankCountsPerAccountHour, week + 1, a.id).run();
    expect((await call("POST", "/v1/leaderboard", { key: a.key, now: next + HOUR })).data.me).toEqual({ points: expect.any(Number), fresh: false });
  });

  it("admits views that miss together once, and gives a failed count's rows back", async () => {
    const week = weekOf(MONDAY) + 32;
    const a = await player(week, 499);
    const now = a.t + HOUR;
    const m = meter();
    const burst = await Promise.all(Array.from({ length: 20 }, () => board({ key: a.key, now, ip: "203.0.113.11", env: m.env })));
    expect(burst.map((r) => r.data.me.rank)).toEqual(Array(20).fill(500));
    expect(await own(week, a.id)).toMatchObject({ fresh_count: 1 });
    expect(await addressCount("203.0.113.11", now)).toBe(1);
    expect((await tally(now)).d1_rows).toBe(m.written());
    const before = await tally(now);
    const db = env.DB;
    const failing = {
      prepare: (query: string) => (query.includes(COUNT) ? { bind: () => ({ all: () => Promise.reject(new Error("D1_ERROR")), first: () => Promise.reject(new Error("D1_ERROR")) }) } : db.prepare(query)),
      batch: (statements: D1PreparedStatement[]) => db.batch(statements),
    } as unknown as D1Database;
    await env.DB.prepare("UPDATE weekly SET points = points + 1, reached_at = ? WHERE week = ? AND account_id = ?").bind(now + 1_000, week, a.id).run();
    expect((await board({ key: a.key, now: now + 2_000, env: { DB: failing } })).status).toBe(500);
    const after = await tally(now);
    expect(after.rank_rows, "the reservation is given back").toBe(before.rank_rows);
  });

  it("charges a capped count's fetch of the 1,000th row to the same reservation", async () => {
    const week = weekOf(MONDAY) + 33;
    const a = await player(week, BOARD_RANK_CAP + 5);
    const now = a.t + HOUR;
    const m = meter();
    expect((await board({ key: a.key, now, env: m.env })).data.me.rank).toBe(BOARD_RANK_CAP + 1);
    expect((await tally(now)).rank_rows).toBe(m.readBy(COUNT) + m.readBy("OFFSET"));
    expect(m.readBy("OFFSET")).toBeGreaterThan(0);
  });

  it("counts a top-50 viewer too under RANK_BUDGET_TEST, so the browser check's small board reaches the budget", async () => {
    const week = weekOf(MONDAY) + 35;
    const a = await player(week, 3);
    const now = a.t + HOUR;
    const dev = { RANK_BUDGET_TEST: "1" };
    const m = meter();
    expect((await call("POST", "/v1/leaderboard", { key: a.key, now, env: { ...dev, ...m.env } })).data.me).toEqual({ rank: 4, points: a.points });
    expect(m.ran(COUNT), "a top-50 viewer is counted").toBe(1);
    await play(a.key, "hook_miner", 1, { start: now + 1_000, seconds: 3 });
    expect((await call("POST", "/v1/leaderboard", { key: a.key, now: now + 5_000, env: dev })).data.me).toEqual({ rank: 4, points: a.points + 1, fresh: false });
  });

  it("meters every count and lowers the account's budget under the development-only RANK_BUDGET_TEST", async () => {
    const week = weekOf(MONDAY) + 34;
    const a = await player(week, LIMITS.boardSize + 10);
    const now = a.t + HOUR;
    const dev = { RANK_BUDGET_TEST: "1" };
    expect((await board({ key: a.key, now, env: dev })).data.me).toEqual({ rank: LIMITS.boardSize + 11, points: a.points });
    await play(a.key, "hook_miner", 1, { start: now + 1_000, seconds: 3 });
    const later = await call("POST", "/v1/leaderboard", { key: a.key, now: now + 5_000, env: dev });
    expect(later.data.me).toEqual({ rank: LIMITS.boardSize + 11, points: a.points + 1, fresh: false });
  });
});

describe("reads", () => {
  it("are limited per address and minute", async () => {
    const ip = "198.51.100.250";
    const now = MONDAY + 20 * HOUR;
    for (let i = 0; i < LIMITS.readsPerIpMinute; i++) {
      expect((await call("POST", "/v1/leaderboard", { ip, now })).status).toBe(200);
    }
    expect((await call("POST", "/v1/leaderboard", { ip, now })).status).toBe(429);
    expect((await call("POST", "/v1/leaderboard", { ip, now: now + MINUTE })).status).toBe(200);
  });
});

describe("the daily clean-up", () => {
  it("drops old tickets and rate-limit windows, and keeps the points", async () => {
    const t = MONDAY + 3 * DAY;
    const a = await newAccount(t);
    await play(a.key, "hook_miner", 400, { start: t, seconds: 60 });
    await cleanUp(env, t + 4 * DAY);
    const tickets = await env.DB.prepare("SELECT COUNT(*) AS n FROM tickets WHERE account_id = ?").bind(a.id).first<{ n: number }>();
    expect(tickets!.n).toBe(0);
    const limits = await env.DB.prepare("SELECT COUNT(*) AS n FROM rate_limits WHERE window_start < ?").bind(Math.floor((t + 3 * DAY) / HOUR)).first<{ n: number }>();
    expect(limits!.n).toBe(0);
    expect((await call("POST", "/v1/me", { key: a.key, now: t + 4 * DAY })).data.total).toBe(15);
  });

  it("runs from the cron trigger", async () => {
    const controller = createScheduledController({ scheduledTime: new Date(MONDAY), cron: "17 20 * * *" });
    const ctx = createExecutionContext();
    await worker.scheduled(controller, env, ctx);
    await waitOnExecutionContext(ctx);
  });
});
