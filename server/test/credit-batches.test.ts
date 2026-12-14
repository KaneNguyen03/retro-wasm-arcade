import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { bank } from "../src/tables/points";
import { call, MINUTE, newAccount, NOW } from "./helpers";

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

function recording(db: D1Database): { db: D1Database; batches: string[][] } {
  const sql = new WeakMap<D1PreparedStatement, string>();
  const batches: string[][] = [];
  const prepare = (query: string) => {
    const statement = db.prepare(query);
    const bind = statement.bind.bind(statement);
    statement.bind = (...values: unknown[]) => {
      const bound = bind(...values);
      sql.set(bound, query);
      return bound;
    };
    sql.set(statement, query);
    return statement;
  };
  const batch = (statements: D1PreparedStatement[]) => {
    batches.push(statements.map((s) => (sql.get(s) ?? "").replace(/\s+/g, " ").trim()));
    return db.batch(statements);
  };
  return {
    db: new Proxy(db, { get: (target, p) => (p === "prepare" ? prepare : p === "batch" ? batch : Reflect.get(target, p)) }),
    batches,
  };
}

describe("a credit is one batch, its statements in order (docs/adr/0010)", () => {
  it("a run's result: the ticket, its points and play coins, the best, the account, the coin ledger, the week", async () => {
    const a = await newAccount();
    const ticket = await call("POST", "/v1/runs", { key: a.key, body: { game: "hook_miner" } });
    const r = recording(env.DB);
    const res = await call("POST", `/v1/runs/${ticket.data.ticket}/finish`, { key: a.key, body: { score: 300, seconds: 60 }, now: NOW + MINUTE, env: { DB: r.db } });
    expect(res.status).toBe(200);
    expect(res.data.coinsEarned).toBeGreaterThan(0);
    expect(r.batches).toEqual([FINISH]);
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
