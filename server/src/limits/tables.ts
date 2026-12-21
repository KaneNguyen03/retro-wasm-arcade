import type { Env } from "../index";
import { HOUR_MS } from "../shared/config";
import { newId, sha256 } from "../shared/crypto";
import { clientIp, HttpError } from "../shared/http";
import { DAY_MS } from "../gen/proto";
import { dealRows, TABLE_LIMITS, tableBudgets } from "./budgets";
import { dayOf, utcDayOf } from "../shared/time";

/**
 * The address key the tables count hands by: the IPv4 address, or the /56 of
 * an IPv6 address (a home or phone usually holds a /56 or a /64), hashed with
 * a salt made fresh each day. The daily clean-up deletes old salts with the
 * day's counts, so a key from an earlier day cannot be turned back into an
 * address (docs/backend.md: address hashes are kept a day).
 */
export function tableAddress(req: Request): string {
  const ip = clientIp(req);
  const m = /^(.*)::\/64$/.exec(ip);
  if (!m) return ip;
  const groups = m[1].split(":");
  groups[3] = (parseInt(groups[3] || "0", 16) & 0xff00).toString(16);
  return groups.join(":") + "::/56";
}

export async function tableAddressKey(env: Env, req: Request, now: number): Promise<string> {
  const key = `tables_salt:${dayOf(now)}`;
  await env.DB.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)").bind(key, newId() + newId()).run();
  const row = await env.DB.prepare("SELECT value FROM meta WHERE key = ?").bind(key).first<{ value: string }>();
  return (await sha256((row ? row.value : "") + tableAddress(req))).slice(0, 32);
}

export async function dailyCap(env: Env, account: string, ipKey: string, now: number): Promise<HttpError | null> {
  const [counts, all, open] = await env.DB.batch<Record<string, number | string>>([
    env.DB.prepare("SELECT account_id, hands FROM table_hands WHERE day = ? AND account_id IN (?, ?)").bind(dayOf(now), account, `ip:${ipKey}`),
    env.DB.prepare("SELECT writes, d1_rows, requests FROM table_writes WHERE day = ?").bind(utcDayOf(now)),
    env.DB.prepare("SELECT COUNT(*) AS holds FROM table_holds WHERE at > ?").bind(now - TABLE_LIMITS.holdLastsMs),
  ]);
  const hands = counts.results as { account_id: string; hands: number }[];
  const day = (all.results as { writes: number; d1_rows: number; requests: number }[])[0] ?? { writes: 0, d1_rows: 0, requests: 0 };
  const held = (open.results as { holds: number }[])[0]?.holds ?? 0;
  const budgets = tableBudgets(env);
  if (day.writes + TABLE_LIMITS.writesPerHand * (held + 1) > budgets.writes || day.d1_rows + dealRows(2) > budgets.d1Rows || day.requests >= budgets.requests) {
    return tablesFull();
  }
  if (hands.some((h) => h.hands >= (h.account_id === account ? TABLE_LIMITS.handsPerAccountDay : TABLE_LIMITS.handsPerAddressDay))) {
    return dailyHands();
  }
  return null;
}

export function dailyHands(): HttpError {
  return new HttpError(429, "daily_hands", "that is all the hands for today");
}

/** Refuses a join or a comeback whose account or address has no room left in its share of the tables' requests (`takeRequests`), before any lobby or table is asked. */
export async function requestsSpent(env: Env, account: string, ipKey: string, now: number): Promise<HttpError | null> {
  const row = await env.DB.prepare("SELECT 1 AS spent FROM table_hands WHERE day = ? AND ((account_id = ? AND requests + ? > ?) OR (account_id = ? AND requests + ? > ?)) LIMIT 1")
    .bind(dayOf(now), account, TABLE_LIMITS.requestsPerJoin, TABLE_LIMITS.requestsPerAccountDay, `ip:${ipKey}`, TABLE_LIMITS.requestsPerJoin, TABLE_LIMITS.requestsPerAddressDay)
    .first();
  return row ? dailyHands() : null;
}

/**
 * Takes `n` requests from the Vietnam day's share of an account and of its
 * address key, both or neither (`TABLE_LIMITS.requestsPerAccountDay`,
 * `requestsPerAddressDay`). The first statement returns a row only when
 * they were taken; each writes one row.
 */
export function takeRequests(db: D1Database, day: number, account: string, ip: string | null, n: number): D1PreparedStatement[] {
  const address = ip ? `ip:${ip}` : "";
  const take = (when: string) =>
    db.prepare(`INSERT INTO table_hands (account_id, day, hands, requests) SELECT ?, ?, 0, ? WHERE ${when} ON CONFLICT(account_id, day) DO UPDATE SET requests = requests + excluded.requests RETURNING requests`);
  return [
    take("NOT EXISTS (SELECT 1 FROM table_hands WHERE day = ? AND ((account_id = ? AND requests + ? > ?) OR (account_id = ? AND requests + ? > ?)))").bind(
      account, day, n, day, account, n, TABLE_LIMITS.requestsPerAccountDay, address, n, TABLE_LIMITS.requestsPerAddressDay,
    ),
    ...(ip ? [take("changes() > 0").bind(address, day, n)] : []),
  ];
}

export function tablesFull(): HttpError {
  return new HttpError(429, "tables_full", "the tables are full until 00:00 UTC");
}

export async function tablesStopped(env: Env, now: number): Promise<boolean> {
  const row = await env.DB.prepare("SELECT writes, requests FROM table_writes WHERE day = ?").bind(utcDayOf(now)).first<{ writes: number; requests: number }>();
  const budgets = tableBudgets(env);
  return (row?.writes ?? 0) >= budgets.stop || (row?.requests ?? 0) >= budgets.requestsStop;
}

/** The `rate_limits` key of an account's Lantern Quays share. */
export function shareKey(account: string): string {
  return `quays:${account}`;
}

/** How a day's share in `rate_limits` takes more: a new window starts it again, and an older one (a table whose clock lags) changes nothing. */
export const SHARE_UPSERT =
  "ON CONFLICT(key) DO UPDATE SET count = CASE WHEN window_start = excluded.window_start THEN count + excluded.count WHEN window_start < excluded.window_start THEN excluded.count ELSE count END, window_start = MAX(window_start, excluded.window_start)";

/** The `rate_limits` window of the Lantern Quays shares at `now`: its UTC day, numbered in hours as the other day windows are. */
export function shareWindow(now: number): number {
  return Math.floor(now / DAY_MS) * 24;
}

/**
 * A bill's first statements. A charge with `awakeMs` (Lantern Quays) gives
 * that much back to the share of each of its `accounts`, in its `window`,
 * once: only while its `hold` is there, and before the statement that
 * deletes that hold, which `releases` must name in the same bill.
 */
export function charge(
  db: D1Database,
  releases: string[],
  charges: { keys: string[]; hands: number; day: number; awakeMs?: number; window?: number; hold?: string; accounts?: string[] }[],
): D1PreparedStatement[] {
  return [
    ...charges.flatMap((c) =>
      c.awakeMs === undefined
        ? []
        : (c.accounts ?? []).map((a) =>
            db
              .prepare("UPDATE rate_limits SET count = MAX(0, count + ?) WHERE key = ? AND window_start = ? AND EXISTS (SELECT 1 FROM table_holds WHERE ref = ?)")
              .bind(c.awakeMs, shareKey(a), c.window ?? 0, c.hold ?? ""),
          ),
    ),
    ...releases.map((ref) => db.prepare("DELETE FROM table_holds WHERE ref = ?").bind(ref)),
    ...charges.flatMap((c) => (c.awakeMs === undefined || c.hands > 0 ? c.keys.map((k) => db.prepare("UPDATE table_hands SET hands = hands + ? WHERE account_id = ? AND day = ?").bind(c.hands, k, c.day)) : [])),
  ];
}

/** The start of the hold of a game whose awake time is metered (Lantern Quays): a deal counts the games in play by it. */
export const AWAKE_HOLD = "q:";

/** A bill's row for a UTC day. `awakeMs`: milliseconds ended Lantern Quays games kept the table awake, as it estimates them; `stray`: messages from sockets the table was closing, which no line counts. Without either, the statement is the one every card table sends. */
export function tally(db: D1Database, day: number, writes: number, rows: number, requests: number, awakeMs = 0, stray = 0): D1PreparedStatement {
  const more = [...(awakeMs > 0 ? [["quays_ms", awakeMs] as const] : []), ...(stray > 0 ? [["stray_messages", stray] as const] : [])];
  const columns = ["writes", "d1_rows", "requests", ...more.map(([c]) => c)];
  return db
    .prepare(`INSERT INTO table_writes (day, ${columns.join(", ")}) VALUES (?, ${columns.map(() => "?").join(", ")}) ON CONFLICT(day) DO UPDATE SET ${columns.map((c) => `${c} = ${c} + excluded.${c}`).join(", ")} RETURNING day, writes, requests`)
    .bind(day, writes, rows, requests, ...more.map(([, n]) => n));
}

/**
 * A deal's statements. `awakeMs`, for a game whose awake time is metered
 * (its `hold` starts with AWAKE_HOLD): the longest the game may last. The
 * deal then also needs room for that much, and as much for every such game
 * in play, under `TABLE_LIMITS.quaysAwakeMsDay`, and room for that much in
 * the share of each of `players`
 * (`TABLE_LIMITS.quaysAwakeMsPerAccountDay`), which it then holds, except
 * for a player this batch counted past the day's hands, who is not dealt
 * in. A last statement lists the accounts with no room. Without it the
 * statements are the ones every card table sends.
 */
export function reserve(
  db: D1Database,
  deal: {
    day: number;
    utc: number;
    hold: string;
    keys: string[];
    now: number;
    cost: number;
    mine: { writes: number; rows: number };
    budgets: { d1Rows: number; writes: number; requestsStop: number };
    awakeMs?: number;
    players?: { account: string; ip: string | null }[];
  },
): D1PreparedStatement[] {
  const { day, utc, hold, keys, now, cost, mine, budgets, awakeMs } = deal;
  const players = awakeMs === undefined ? [] : (deal.players ?? []);
  const room = "UPDATE table_writes SET hands = hands + 1, d1_rows = d1_rows + ? WHERE day = ? AND d1_rows - ? + ? <= ? AND writes - ? + ? * (SELECT COUNT(*) FROM table_holds WHERE at > ?) + ? <= ? AND NOT EXISTS (SELECT 1 FROM table_holds WHERE ref = ?) AND requests < ?";
  const binds = [cost, utc, mine.rows, dealRows(2), budgets.d1Rows, mine.writes, TABLE_LIMITS.writesPerHand, now - TABLE_LIMITS.holdLastsMs, TABLE_LIMITS.writesPerHand, budgets.writes, hold, budgets.requestsStop];
  const shares = players.map((p) => shareKey(p.account));
  const window = shareWindow(now);
  const full = `SELECT key FROM rate_limits WHERE key IN (${shares.map(() => "?").join(", ")}) AND window_start = ? AND count + ? > ?`;
  return [
    db.prepare("INSERT OR IGNORE INTO table_writes (day, writes, hands, d1_rows) VALUES (?, 0, 0, 1)").bind(utc),
    awakeMs === undefined
      ? db.prepare(room).bind(...binds)
      : db
          .prepare(room + " AND quays_ms + ? * (1 + (SELECT COUNT(*) FROM table_holds WHERE at > ? AND instr(ref, ?) = 1)) <= ?" + (shares.length ? ` AND NOT EXISTS (${full})` : ""))
          .bind(...binds, awakeMs, now - TABLE_LIMITS.holdLastsMs, AWAKE_HOLD, TABLE_LIMITS.quaysAwakeMsDay, ...(shares.length ? [...shares, window, awakeMs, TABLE_LIMITS.quaysAwakeMsPerAccountDay] : [])),
    db.prepare("INSERT INTO table_holds (ref, at) SELECT ?, ? WHERE changes() > 0").bind(hold, now),
    ...keys.map((k) =>
      db.prepare(
        "INSERT INTO table_hands (account_id, day, hands) SELECT ?, ?, 1 WHERE changes() > 0 ON CONFLICT(account_id, day) DO UPDATE SET hands = hands + 1",
      ).bind(k, day),
    ),
    ...players.map((p) =>
      db
        .prepare(
          `INSERT INTO rate_limits (key, window_start, count) SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM table_holds WHERE ref = ? AND at = ?) AND NOT EXISTS (SELECT 1 FROM table_hands WHERE day = ? AND ((account_id = ? AND hands > ?) OR (account_id = ? AND hands > ?))) ${SHARE_UPSERT}`,
        )
        .bind(shareKey(p.account), window, awakeMs, hold, now, day, p.account, TABLE_LIMITS.handsPerAccountDay, p.ip ? `ip:${p.ip}` : "", TABLE_LIMITS.handsPerAddressDay),
    ),
    db.prepare("SELECT ref FROM table_holds WHERE ref = ?").bind(hold),
    db.prepare(`SELECT account_id, hands FROM table_hands WHERE day = ? AND account_id IN (${keys.map(() => "?").join(", ")})`).bind(day, ...keys),
    ...(awakeMs === undefined || !shares.length ? [] : [db.prepare(full).bind(...shares, window, awakeMs, TABLE_LIMITS.quaysAwakeMsPerAccountDay)]),
  ];
}

export function tallyRows(db: D1Database, day: number, rows: number): D1PreparedStatement {
  return db.prepare("INSERT INTO table_writes (day, d1_rows) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET d1_rows = d1_rows + excluded.d1_rows").bind(day, rows);
}

export function cleanupLimits(db: D1Database, now: number): D1PreparedStatement[] {
  return [
    db.prepare("DELETE FROM rate_limits WHERE window_start < ?").bind(Math.floor(now / HOUR_MS) - 24),
    // The tables' daily counts and the salts of their address keys, past a
    // day: an old address key can then never be matched to an address.
    db.prepare("DELETE FROM table_hands WHERE day < ?").bind(dayOf(now) - 1),
    db.prepare("DELETE FROM table_writes WHERE day < ?").bind(utcDayOf(now) - 1),
    db.prepare("DELETE FROM table_holds WHERE at < ?").bind(now - TABLE_LIMITS.holdLastsMs),
    db.prepare("DELETE FROM meta WHERE key LIKE 'tables_salt:%' AND CAST(substr(key, 13) AS INTEGER) < ?").bind(dayOf(now) - 1),
  ];
}
