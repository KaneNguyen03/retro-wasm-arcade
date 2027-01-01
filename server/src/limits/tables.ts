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
  return addressKey(env, req, `tables_salt:${dayOf(now)}`);
}

/** The request's address (`tableAddress`) hashed with the salt kept in `meta` under `salt`, made on first use. */
export async function addressKey(env: Env, req: Request, salt: string): Promise<string> {
  await env.DB.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)").bind(salt, newId() + newId()).run();
  const row = await env.DB.prepare("SELECT value FROM meta WHERE key = ?").bind(salt).first<{ value: string }>();
  return (await sha256((row ? row.value : "") + tableAddress(req))).slice(0, 32);
}

/** Accounts linked to Google count only against their own caps (the owner's rule, item 76): their address's hands cap and share are a guest's. */
export async function dailyCap(env: Env, account: string, guest: boolean, ipKey: string, now: number): Promise<HttpError | null> {
  const [counts, all, open] = await env.DB.batch<Record<string, number | string>>([
    env.DB.prepare("SELECT account_id, hands FROM table_hands WHERE day = ? AND account_id IN (?, ?)").bind(dayOf(now), account, guest ? `ip:${ipKey}` : ""),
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
  if (hands.some((h) => h.account_id === account && h.hands >= TABLE_LIMITS.handsPerAccountDay)) return new HttpError(429, "daily_hands", "that is all the hands for today");
  if (hands.some((h) => h.account_id !== account && h.hands >= TABLE_LIMITS.handsPerAddressDay)) return sharesSpent(env, guest);
  return null;
}

/** The refusal for a spent share or a guest address's hands: one that tells a guest to sign in where Google sign-in is on and lifts it. */
export function sharesSpent(env: Env, guest: boolean): HttpError {
  return new HttpError(429, guest && env.GOOGLE_CLIENT_ID ? "guest_share" : "daily_hands", "that is all the hands for today");
}

export interface Shares {
  guestShare: number;
  signedInShare: number;
  addressShare: number;
}

/** An account's share of the tables' requests in a Vietnam day (`tableBudgets`: 2,000 for a guest, 5,000 linked to Google). */
export function requestsCap(shares: Shares, guest: boolean): number {
  return guest ? shares.guestShare : shares.signedInShare;
}

/**
 * Whether a join or comeback is refused by its account's share, or a
 * guest's address's, before any lobby or table is asked: "refused" once
 * either is spent. A comeback (a resume, or a room code, which may be a
 * seated player's) is "over" while each spent row is within its own margin
 * (`TABLE_LIMITS.requestsComebackMargin` for the account's,
 * `requestsAddressComebackMargin` for the address's, which its guests
 * share): let through to the table, which takes back only a player in the
 * hand in play.
 */
export async function requestsSpent(env: Env, account: string, guest: boolean, ipKey: string, now: number, comeback: boolean): Promise<"ok" | "over" | "refused"> {
  const shares = tableBudgets(env);
  const rows = (
    await env.DB.prepare("SELECT account_id, requests FROM table_hands WHERE day = ? AND account_id IN (?, ?)")
      .bind(dayOf(now), account, guest ? `ip:${ipKey}` : "")
      .all<{ account_id: string; requests: number }>()
  ).results;
  const past = (mine: boolean) => Math.max(0, ...rows.filter((r) => (r.account_id === account) === mine).map((r) => r.requests - (mine ? requestsCap(shares, guest) : shares.addressShare) + 1));
  const [own, address] = [past(true), past(false)];
  if (!comeback) return own + address === 0 ? "ok" : "refused";
  if (own > TABLE_LIMITS.requestsComebackMargin || address > TABLE_LIMITS.requestsAddressComebackMargin) return "refused";
  return own + address > 0 ? "over" : "ok";
}

/**
 * Takes `n` from the share of an account on its Vietnam `day` and, for a
 * guest, of its address on the day its key is salted with, both or neither,
 * only while neither is spent (`requestsCap`, `Shares.addressShare`). The
 * first statement returns a row when the take happened; each writes one row.
 */
export function takeRequests(db: D1Database, day: number, who: { account: string; guest: boolean; ipKey: string | null }, n: number, shares: Shares): D1PreparedStatement[] {
  const address = who.guest && who.ipKey ? `ip:${who.ipKey}` : "";
  const take = (when: string) =>
    db.prepare(`INSERT INTO table_hands (account_id, day, hands, requests) SELECT ?, ?, 0, ? WHERE ${when} ON CONFLICT(account_id, day) DO UPDATE SET requests = requests + excluded.requests RETURNING requests`);
  return [
    take("NOT EXISTS (SELECT 1 FROM table_hands WHERE day = ? AND ((account_id = ? AND requests >= ?) OR (account_id = ? AND requests >= ?)))").bind(
      who.account, day, n, day, who.account, requestsCap(shares, who.guest), address, shares.addressShare,
    ),
    ...(address ? [take("changes() > 0").bind(address, day, n)] : []),
  ];
}

/** What a table owes the shares and has not yet written (`TableState.owed`: its joins' and comebacks' costs), as a bill's statements, one row each. */
export function owedRequests(db: D1Database, owed: Record<string, number>): D1PreparedStatement[] {
  return Object.entries(owed)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => {
      const [day, key] = [Number(k.slice(0, k.indexOf("|"))), k.slice(k.indexOf("|") + 1)];
      return db.prepare("INSERT INTO table_hands (account_id, day, hands, requests) VALUES (?, ?, 0, ?) ON CONFLICT(account_id, day) DO UPDATE SET requests = requests + excluded.requests").bind(key, day, n);
    });
}

export function tablesFull(): HttpError {
  return new HttpError(429, "tables_full", "the tables are full until 00:00 UTC");
}

export async function tablesStopped(env: Env, now: number): Promise<boolean> {
  const row = await env.DB.prepare("SELECT writes, requests FROM table_writes WHERE day = ?").bind(utcDayOf(now)).first<{ writes: number; requests: number }>();
  const budgets = tableBudgets(env);
  return (row?.writes ?? 0) >= budgets.stop || (row?.requests ?? 0) >= budgets.requestsStop;
}

/** The `rate_limits` key of an account's share of the awake time. */
export function shareKey(account: string): string {
  return `quays:${account}`;
}

/** The `rate_limits` window of the awake-time shares at `now`: its UTC day, numbered in hours as the other day windows are. */
export function shareWindow(now: number): number {
  return Math.floor(now / DAY_MS) * 24;
}

/**
 * A bill's first statements. A charge with `awakeMs` (a metered game's) gives
 * that much back to the share of each of its `accounts`, in its `window`,
 * once: only while its `hold` is there, and before the statement that
 * deletes that hold, which `releases` must name in the same bill.
 */
export function charge(
  db: D1Database,
  releases: string[],
  charges: { keys: string[]; hands: number; day: number; keyDays?: Record<string, number>; awakeMs?: number; window?: number; hold?: string; accounts?: string[]; requests?: number; requestKeys?: string[] }[],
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
    ...charges.flatMap((c) => (c.awakeMs === undefined || c.hands > 0 ? (c.hands > 0 || !c.requests ? c.keys.map((k) => db.prepare("UPDATE table_hands SET hands = hands + ? WHERE account_id = ? AND day = ?").bind(c.hands, k, c.keyDays?.[k] ?? c.day)) : []) : [])),
    ...charges.flatMap((c) => (c.requests ? (c.requestKeys ?? []).map((k) => db.prepare("UPDATE table_hands SET requests = requests + ? WHERE account_id = ? AND day = ?").bind(c.requests, k, c.keyDays?.[k] ?? c.day)) : [])),
  ];
}

/** The start of the hold of a game whose awake time is metered (the board game): a deal counts the games in play by it. */
export const AWAKE_HOLD = "q:";

/** A bill's row for a UTC day. `awakeMs`: milliseconds ended metered games kept the table awake, as it estimates them; `stray`: socket calls whose ticket failed and messages no line counts, recorded outside the requests. Without either, the statement is the one every card table sends. */
export function tally(db: D1Database, day: number, writes: number, rows: number, requests: number, awakeMs = 0, stray = { calls: 0, messages: 0 }): D1PreparedStatement {
  const more = [...(awakeMs > 0 ? [["quays_ms", awakeMs] as const] : []), ...(stray.calls > 0 ? [["stray", stray.calls] as const] : []), ...(stray.messages > 0 ? [["stray_messages", stray.messages] as const] : [])];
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
 * for a player who is not dealt in: one this batch counted past the day's
 * hands, or whose share of the requests, or their address's, was spent. A last statement lists the accounts with no room. Without it the
 * statements are the ones every card table sends.
 */
export function reserve(
  db: D1Database,
  deal: {
    day: number;
    utc: number;
    hold: string;
    keys: string[];
    /** The Vietnam day each key is counted on, when not `day`: an address key's is the day it is salted with. */
    keyDays?: Record<string, number>;
    /** What the deal takes from each key's share of the tables' requests (`TABLE_LIMITS.requestsPerHand`); none for a key it leaves out. */
    requests?: Record<string, number>;
    now: number;
    cost: number;
    mine: { writes: number; rows: number };
    budgets: { d1Rows: number; writes: number; requestsStop: number; addressShare: number };
    awakeMs?: number;
    /** The writes this deal needs room for, when not `TABLE_LIMITS.writesPerHand`. */
    writes?: number;
    /** `requests`: the account's share of the tables' requests (`requestsCap`). */
    players?: { account: string; ip: string | null; requests: number }[];
  },
): D1PreparedStatement[] {
  const { day, utc, hold, keys, now, cost, mine, budgets, awakeMs } = deal;
  const players = awakeMs === undefined ? [] : (deal.players ?? []);
  const room = "UPDATE table_writes SET hands = hands + 1, d1_rows = d1_rows + ? WHERE day = ? AND d1_rows - ? + ? <= ? AND writes - ? + ? * (SELECT COUNT(*) FROM table_holds WHERE at > ?) + ? <= ? AND NOT EXISTS (SELECT 1 FROM table_holds WHERE ref = ?) AND requests < ?";
  const binds = [cost, utc, mine.rows, dealRows(2), budgets.d1Rows, mine.writes, TABLE_LIMITS.writesPerHand, now - TABLE_LIMITS.holdLastsMs, deal.writes ?? TABLE_LIMITS.writesPerHand, budgets.writes, hold, budgets.requestsStop];
  const shares = players.map((p) => shareKey(p.account));
  const counted = (key: string, most: number, asked: number) => [key, deal.keyDays?.[key] ?? day, most, deal.requests?.[key] ?? 0, asked];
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
        "INSERT INTO table_hands (account_id, day, hands, requests) SELECT ?, ?, 1, ? WHERE changes() > 0 ON CONFLICT(account_id, day) DO UPDATE SET hands = hands + 1, requests = requests + excluded.requests",
      ).bind(k, deal.keyDays?.[k] ?? day, deal.requests?.[k] ?? 0),
    ),
    ...players.map((p) =>
      db
        .prepare(
          "INSERT INTO rate_limits (key, window_start, count) SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM table_holds WHERE ref = ? AND at = ?) AND NOT EXISTS (SELECT 1 FROM table_hands WHERE (account_id = ? AND day = ? AND (hands > ? OR requests - ? >= ?)) OR (account_id = ? AND day = ? AND (hands > ? OR requests - ? >= ?))) ON CONFLICT(key) DO UPDATE SET count = CASE WHEN window_start = excluded.window_start THEN count + excluded.count ELSE excluded.count END, window_start = excluded.window_start",
        )
        .bind(shareKey(p.account), window, awakeMs, hold, now, ...counted(p.account, TABLE_LIMITS.handsPerAccountDay, p.requests), ...counted(p.ip ? `ip:${p.ip}` : "", TABLE_LIMITS.handsPerAddressDay, budgets.addressShare)),
    ),
    db.prepare("SELECT ref FROM table_holds WHERE ref = ?").bind(hold),
    db.prepare(`SELECT account_id, hands, requests FROM table_hands WHERE ${keys.map(() => "(account_id = ? AND day = ?)").join(" OR ")}`).bind(...keys.flatMap((k) => [k, deal.keyDays?.[k] ?? day])),
    ...(awakeMs === undefined || !shares.length ? [] : [db.prepare(full).bind(...shares, window, awakeMs, TABLE_LIMITS.quaysAwakeMsPerAccountDay)]),
  ];
}

/** Adds `rows` to the day's D1 rows; with `changed`, only when the statement before it in its batch changed a row. */
export function tallyRows(db: D1Database, day: number, rows: number, changed = false, line: "d1_rows" | "arena_rows" = "d1_rows"): D1PreparedStatement {
  return db.prepare(`INSERT INTO table_writes (day, ${line}) ${changed ? "SELECT ?, ? WHERE changes() > 0" : "VALUES (?, ?)"} ON CONFLICT(day) DO UPDATE SET ${line} = ${line} + excluded.${line}`).bind(day, rows);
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
