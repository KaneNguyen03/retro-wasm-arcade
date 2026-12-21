import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { RUN_FINISH_PATH } from "../src/gen/proto";
import { bank } from "../src/runs/points";
import { weekOf, weekStart } from "../src/shared/time";
import { call, HOUR, MINUTE, MONDAY, newAccount, NOW, play } from "./helpers";

const FINISH = [
  "UPDATE tickets SET spends = spends + 1, finished_at = ?2 WHERE id = ?1",
  "UPDATE tickets SET score = ?4, earned = ?5 + CASE WHEN ?4 > 0 AND ?4 > COALESCE((SELECT score FROM bests WHERE account_id = ?2 AND game = ?6), 0) THEN ?7 ELSE 0 END WHERE id = ?1",
  "UPDATE tickets SET points = MIN(earned, MAX(0, ?4 - (SELECT CASE WHEN day = ?3 THEN day_points ELSE 0 END FROM accounts WHERE id = ?2))) WHERE id = ?1",
  "UPDATE tickets SET coins = MIN(points, MAX(0, ?4 - (SELECT CASE WHEN coin_day = ?3 THEN coin_day_play ELSE 0 END FROM accounts WHERE id = ?2))) WHERE id = ?1",
  "UPDATE tickets SET verdict = CASE WHEN points < earned THEN 'capped' ELSE 'ok' END WHERE id = ?1",
  "INSERT INTO bests (account_id, game, score) SELECT ?1, ?2, ?3 WHERE ?3 > 0 ON CONFLICT(account_id, game) DO UPDATE SET score = MAX(score, excluded.score)",
  "UPDATE accounts SET total = total + (SELECT points FROM tickets WHERE id = ?1), runs = runs + 1, day_points = CASE WHEN day = ?3 THEN day_points ELSE 0 END + (SELECT points FROM tickets WHERE id = ?1), day = ?3, coins = coins + (SELECT coins FROM tickets WHERE id = ?1), coin_day_play = CASE WHEN coin_day = ?3 THEN coin_day_play ELSE 0 END + (SELECT coins FROM tickets WHERE id = ?1), coin_day_loss = CASE WHEN coin_day = ?3 THEN coin_day_loss ELSE 0 END, coin_day = ?3 WHERE id = ?2",
  "INSERT INTO coin_ledger (account_id, at, reason, amount, balance_after, ref) SELECT ?2, ?3, 'play', t.coins, a.coins, ?1 FROM tickets t, accounts a WHERE t.id = ?1 AND a.id = ?2 AND t.coins > 0",
  "INSERT INTO weekly (week, account_id, points, reached_at) SELECT ?3, ?2, points, ?4 FROM tickets WHERE id = ?1 AND points > 0 ON CONFLICT(week, account_id) DO UPDATE SET points = points + excluded.points, reached_at = excluded.reached_at",
];

const SEAT = [
  "INSERT INTO hand_points (hand, account_id, game, at, earned, points) SELECT ?1, ?2, ?3, ?4, ?5, MIN(?5, MAX(0, ?7 - CASE WHEN day = ?6 THEN day_points ELSE 0 END)) FROM accounts WHERE id = ?2 AND day <= ?6 ON CONFLICT(hand, account_id) DO NOTHING",
  "UPDATE accounts SET total = total + (SELECT points FROM hand_points WHERE hand = ?1 AND account_id = ?2), day_points = CASE WHEN day = ?3 THEN day_points ELSE 0 END + (SELECT points FROM hand_points WHERE hand = ?1 AND account_id = ?2), day = ?3 WHERE id = ?2 AND changes() = 1 AND (SELECT points FROM hand_points WHERE hand = ?1 AND account_id = ?2) > 0",
  "INSERT INTO weekly (week, account_id, points, reached_at) SELECT ?3, ?2, points, ?4 FROM hand_points WHERE hand = ?1 AND account_id = ?2 AND changes() = 1 ON CONFLICT(week, account_id) DO UPDATE SET points = points + excluded.points, reached_at = excluded.reached_at",
];
const BANKED = "SELECT account_id, points FROM hand_points WHERE hand = ?";
const TALLY = "INSERT INTO table_writes (day, d1_rows) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET d1_rows = d1_rows + excluded.d1_rows";

const RANK_ADMIT = [
  "INSERT INTO table_writes (day, rank_rows, d1_rows, rank_writes) SELECT ?1, ?2, ?3, ?3 WHERE ?2 <= ?4 AND ?3 <= ?5 AND ?3 <= ?12 AND COALESCE((SELECT count FROM rate_limits WHERE key = ?6 AND window_start >= ?7), 0) < ?8 AND COALESCE((SELECT CASE WHEN fresh_hour >= ?7 THEN fresh_count ELSE 0 END FROM weekly WHERE week = ?9 AND account_id = ?10), ?11) < ?11 ON CONFLICT(day) DO UPDATE SET rank_rows = rank_rows + ?2, d1_rows = d1_rows + ?3, rank_writes = rank_writes + ?3 WHERE rank_rows + ?2 <= ?4 AND d1_rows + ?3 <= ?5 AND rank_writes + ?3 <= ?12 RETURNING day",
  "UPDATE weekly SET fresh_count = CASE WHEN fresh_hour >= ?3 THEN fresh_count + 1 ELSE 1 END, fresh_hour = MAX(fresh_hour, ?3) WHERE week = ?1 AND account_id = ?2 AND changes() = 1 RETURNING fresh_hour",
  "INSERT INTO rate_limits (key, window_start, count) SELECT ?1, ?2, 1 WHERE changes() = 1 ON CONFLICT(key) DO UPDATE SET count = CASE WHEN window_start >= excluded.window_start THEN count + 1 ELSE 1 END, window_start = MAX(window_start, excluded.window_start) RETURNING window_start",
];
const RANK_SETTLE_METERED = [
  "UPDATE table_writes SET rank_rows = rank_rows + ?2, d1_rows = d1_rows - ?3, rank_writes = rank_writes - ?3 WHERE day = ?1",
  "UPDATE weekly SET seen_rank = ?3, seen_at = ?4 WHERE week = ?1 AND account_id = ?2 AND (seen_at IS NULL OR seen_at <= ?4)",
];

function recording(db: D1Database): { db: D1Database; batches: string[][]; binds: unknown[][][] } {
  const sql = new WeakMap<D1PreparedStatement, string>();
  const bound = new WeakMap<D1PreparedStatement, unknown[]>();
  const batches: string[][] = [];
  const binds: unknown[][][] = [];
  const prepare = (query: string) => {
    const statement = db.prepare(query);
    const bind = statement.bind.bind(statement);
    statement.bind = (...values: unknown[]) => {
      const statementBound = bind(...values);
      sql.set(statementBound, query);
      bound.set(statementBound, values);
      return statementBound;
    };
    sql.set(statement, query);
    return statement;
  };
  const batch = (statements: D1PreparedStatement[]) => {
    batches.push(statements.map((s) => (sql.get(s) ?? "").replace(/\s+/g, " ").trim()));
    binds.push(statements.map((s) => bound.get(s) ?? []));
    return db.batch(statements);
  };
  return {
    db: new Proxy(db, { get: (target, p) => (p === "prepare" ? prepare : p === "batch" ? batch : Reflect.get(target, p)) }),
    batches,
    binds,
  };
}

describe("a credit is one batch, its statements in order (docs/adr/0010)", () => {
  it("a run's result: the ticket, its points and play coins, the best, the account, the coin ledger, the week", async () => {
    const a = await newAccount();
    const ticket = await call("POST", "/v1/runs", { key: a.key, body: { game: "hook_miner" } });
    const r = recording(env.DB);
    const res = await call("POST", RUN_FINISH_PATH, { key: a.key, body: { ticket: ticket.data.ticket, score: 300, seconds: 60 }, now: NOW + MINUTE, env: { DB: r.db } });
    expect(res.status).toBe(200);
    expect(res.data.coinsEarned).toBeGreaterThan(0);
    expect(r.batches).toEqual([FINISH]);
    expect(r.binds[0][8], "the week's credit: the ticket, the account, this week, now").toEqual([ticket.data.ticket, a.id, weekOf(NOW + MINUTE), NOW + MINUTE]);
  });

  it("an online hand's bank: each seat's row, account and week, then what was banked and the tally", async () => {
    const [a, b] = [await newAccount(), await newAccount()];
    const r = recording(env.DB);
    const banked = await bank(
      r.db,
      [
        { key: "hand-1", game: "tien_len", at: NOW, seats: [{ seat: 0, account: a.id, earned: 5 }, { seat: 1, account: b.id, earned: 3 }] },
        { key: "hand-2", game: "tien_len", at: NOW, seats: [{ seat: 2, account: b.id, earned: 1 }] },
      ],
      NOW,
    );
    expect(Object.fromEntries(banked.get("hand-1")!)).toEqual({ [a.id]: 5, [b.id]: 3 });
    expect(r.batches).toEqual([[...SEAT, ...SEAT, ...SEAT, BANKED, BANKED, TALLY]]);
  });
});

describe("a fresh rank count's batches keep their order: the changes() chain depends on it", () => {
  it("admission: the rows reserved with the account's fresh count read in the same statement, then the account's count, then the address's", async () => {
    const t0 = weekStart(weekOf(MONDAY) + 30) + HOUR;
    const a = await newAccount(t0);
    await play(a.key, "hook_miner", 900, { start: t0, seconds: 60 });
    const r = recording(env.DB);
    const pending: Promise<unknown>[] = [];
    const res = await call("POST", "/v1/leaderboard", { key: a.key, now: t0 + HOUR, env: { DB: r.db, RANK_BUDGET_TEST: "5" }, deps: { waitUntil: (work) => pending.push(work) } });
    await Promise.all(pending);
    expect(res.data.me).toMatchObject({ rank: 1 });
    expect(r.batches).toEqual([RANK_ADMIT, RANK_SETTLE_METERED]);
    const reserve = r.binds[0][0];
    expect({ hour: reserve[6], week: reserve[8], account: reserve[9], budget: reserve[10] }, "?7, ?9, ?10 and ?11, which the fresh-count condition reads").toEqual({
      hour: Math.floor((t0 + HOUR) / HOUR),
      week: weekOf(t0 + HOUR),
      account: a.id,
      budget: 5,
    });
  });
});
