// The Neon Arcade API: accounts without sign-up, server-recorded points and
// a weekly leaderboard, on Cloudflare Workers (free plan) with D1.
// docs/backend.md describes the API, the data model, the caps and the deploy.

import { BEST_BONUS, judge, pointsFor } from "./games";
import { BOARD_RANK_CAP, CLOSE_TABLES_FULL, DAILY_POINTS, GAME_IDS, RUN_FINISH_PATH, TABLE_JOIN_PATH, TABLE_RESUME_PATH } from "./gen/proto";
import { dailyLimitOf, quotaResetAt } from "./quota";
import { blockedNickname, cleanNickname } from "./names";
import { newDeviceKey, newId, newRecoveryCode, normalizeRecoveryCode, sha256 } from "./crypto";
import { dayOf, utcDayOf, weekOf, weekStart } from "./time";
import { googleKeys, googleNonce, KeySource, TokenError, verifyIdToken } from "./google";
import { claimDaily, CoinError, COINS, coinSummary, refundStaleHands } from "./coins/api";
import { dealRows, gameOfId, isGame, isRoom, isRoomCode, isTableId, newRoomCode, SHARE_BASE, shareLink, TABLE_LIMITS, tableBudgets } from "./tables/config";
import type { AdmitRequest } from "./tables/table";
import { HAND_POINTS_KEPT_MS } from "./tables/points";

// The Durable Objects of the online tables (docs/online-tables.md).
export { CardTable } from "./tables/table";
export { TableLobby } from "./tables/lobby";

export interface Env {
  DB: D1Database;
  ALLOWED_ORIGINS?: string;
  /** The OAuth client id for Google sign-in (not a secret); empty turns it off. */
  GOOGLE_CLIENT_ID?: string;
  /** "true" in development only (`wrangler dev --var ALLOW_LOCALHOST:true`,
   *  the tests): also allow http://localhost and http://127.0.0.1 origins. */
  ALLOW_LOCALHOST?: string;
  /** One Durable Object per online card table (tables/table.ts). */
  TABLES: DurableObjectNamespace<import("./tables/table").CardTable>;
  /** The quick-join lobby for public tables (tables/lobby.ts). */
  LOBBY: DurableObjectNamespace<import("./tables/lobby").TableLobby>;
  /** "on": tables hold and settle coin stakes. Anything else: practice tables, no coins move. */
  TABLE_STAKES?: string;
  /** "on": a Tiến lên hand's people bank its weekly points (tables/points.ts). Anything else: online hands earn none. */
  TABLE_POINTS?: string;
  /** Where a private room's share link opens, up to the code (default: the live arcade's "?room="). */
  SHARE_BASE?: string;
  /** The D1 rows tables may write in a UTC day, when not TABLE_LIMITS.d1RowsAllTablesDay (a small budget for the PoC, whose database shares the account's quota; see tableBudgets). */
  TABLE_D1_ROWS_DAY?: string;
  /** Development only (the online check's `wrangler dev`): every fresh rank count is metered and an account may make this many an hour. Production and the PoC never set it (`scripts/guardrails.sh`). */
  RANK_BUDGET_TEST?: string;
  /** The storage writes at all tables past which deals and joins stop, when not TABLE_LIMITS.writesAllTablesDay (see tableBudgets). */
  TABLE_WRITES_DAY?: string;
  /** The hard stop, when not TABLE_LIMITS.writesStopDay (see tableBudgets). */
  TABLE_WRITES_STOP_DAY?: string;
  /** The Durable Object requests at all tables past which nobody new is seated, when not TABLE_LIMITS.requestsAllTablesDay (see tableBudgets). */
  TABLE_REQUESTS_DAY?: string;
  /** The hard stop for requests, when not TABLE_LIMITS.requestsStopDay (see tableBudgets). */
  TABLE_REQUESTS_STOP_DAY?: string;
}

/** What `handle` may be given instead of the real thing, in tests. */
export interface Deps {
  googleKeys?: KeySource;
  /** Keeps work that other requests share running after the request that started it ends (`ExecutionContext.waitUntil`). */
  waitUntil?: (work: Promise<unknown>) => void;
}

/** Every limit in one place; docs/backend.md says why each value. */
export const LIMITS = {
  /** Points one account can bank per day (Vietnam clock), from runs and online hands together. */
  dailyPoints: DAILY_POINTS,
  /** A run ticket must be spent within this time. */
  ticketTtlMs: 2 * 3600 * 1000,
  /** Run tickets an account may take per hour. */
  ticketsPerAccountHour: 90,
  /** Unspent, unexpired tickets an account may hold at once. */
  openTickets: 3,
  /** Nickname changes per account per day. */
  nicknameChangesPerDay: 10,
  /** Device keys per account; the oldest is dropped beyond this. */
  deviceKeys: 5,
  /** Per IP address and hour. */
  accountsPerIpHour: 20,
  /** New guest accounts per address and day (a classroom, and some slack):
   *  with the hands cap per account, what bounds one address at the tables. */
  accountsPerIpDay: 50,
  recoveriesPerIpHour: 10,
  writesPerIpHour: 1_200,
  /** Per IP address and minute, for reads; kept per Worker instance only. */
  readsPerIpMinute: 120,
  /** Rows on the leaderboard. */
  boardSize: 50,
  /** How long one isolate keeps the board's top rows, in ms. */
  boardCacheMs: 60_000,
  /** Counts of the players ahead of a position kept at once, per isolate. */
  rankCountsKept: 10_000,
  /** How long one isolate keeps the counts of the players ahead of a position, in ms. */
  rankCountMs: 300_000,
  /** Metered fresh rank counts an account may make an hour; past it, its last rank this week, not fresh. */
  rankCountsPerAccountHour: 30,
  /** Metered fresh rank counts an address may make an hour: forty accounts behind it at their own hourly budget. */
  rankCountsPerIpHour: 1_200,
  /** D1 rows fresh rank counts may read in a UTC day, at all isolates. */
  rankRowsDay: 1_500_000,
  /** A fresh rank count that reads at least this many rows is metered against the account and the address. */
  rankMeterRows: 200,
  /** The rows reserved for one fresh rank count before it runs: its worst case and the fetch of the week's 1,000th row. */
  rankReserveRows: 2 * (BOARD_RANK_CAP + 50),
  /** D1 rows the budget writes at most for one fresh count (reserving the day, the account and the address; settling the day, the player's row and the address), counted with the tables' D1 rows. */
  rankBudgetWrites: 6,
  /** The share of the tables' D1 tally the budget's own writes may take in a UTC day (10,000 of 25,000; 600 of the PoC's 1,500); past it, fresh counts answer not fresh and the tables keep the rest. */
  rankWritesShare: 0.4,
  /** How long a board view waits on a fill or count another view started before it starts its own, in ms. */
  boardWaitMs: 10_000,
  /** Largest request body, in bytes. */
  maxBody: 2_048,
  /** Table joins (quick join, private rooms, a room code) per address and hour. */
  tableJoinsPerIpHour: 300,
  /** Comebacks to a seat already held (resume) per address and hour, counted
   *  apart from joins: a class on one address never loses its reconnects to
   *  its own joins. */
  tableResumesPerIpHour: 300,
  /** Private rooms opened per address and hour (an account also hosts at most two at once). */
  roomsPerIpHour: 10,
  /** Wrong private room codes per address and hour (code guessing). */
  codeGuessesPerIpHour: 20,
};

const HOUR_MS = 3600 * 1000;

// --- Responses -------------------------------------------------------------

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message = code,
  ) {
    super(message);
  }
}

function dailyLimitReached(): HttpError {
  return new HttpError(503, "daily_limit", "the free plan's daily limit is reached; it resets at 00:00 UTC");
}

function dailyLimitAnswer(e: HttpError, now: number): Response {
  const resetsAt = quotaResetAt(now);
  const res = json({ error: e.code, message: e.message, resetsAt }, 503);
  res.headers.set("retry-after", String(Math.max(1, Math.ceil((resetsAt - now) / 1000))));
  return res;
}

function closedSocket(code: number, reason: string): Response {
  const [client, server] = Object.values(new WebSocketPair());
  server.accept();
  server.close(code, reason);
  return new Response(null, { status: 101, webSocket: client });
}

async function saysDailyLimit(res: Response): Promise<boolean> {
  if (res.status !== 503) return false;
  const body = (await res.clone().json().catch(() => null)) as { error?: unknown } | null;
  return body?.error === "daily_limit";
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function allowedOrigin(origin: string | null, env: Env): boolean {
  if (!origin) {
    return false;
  }
  if (env.ALLOW_LOCALHOST === "true" && /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(origin)) {
    return true;
  }
  const list = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  return list.includes(origin);
}

function withCors(res: Response, origin: string | null, env: Env): Response {
  if (origin && allowedOrigin(origin, env)) {
    res.headers.set("access-control-allow-origin", origin);
    res.headers.set("vary", "Origin");
  }
  return res;
}

// --- Requests --------------------------------------------------------------

async function body(req: Request): Promise<Record<string, unknown>> {
  // Refused by its declared length before it is read, then by its real size.
  if (Number(req.headers.get("content-length") || 0) > LIMITS.maxBody) {
    throw new HttpError(413, "body_too_large");
  }
  // Read as a stream, and stop as soon as it passes the limit: a body sent
  // without a declared length is never buffered whole.
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (req.body) {
    const reader = req.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > LIMITS.maxBody) {
        await reader.cancel().catch(() => {});
        throw new HttpError(413, "body_too_large");
      }
      chunks.push(value);
    }
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  const text = new TextDecoder().decode(bytes);
  if (!text) {
    return {};
  }
  try {
    const value = JSON.parse(text);
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
  } catch {
    /* fall through */
  }
  throw new HttpError(400, "bad_json");
}

/**
 * The address limits are counted against: the IPv4 address, or the /64 of an
 * IPv6 address (one connection usually holds a whole /64, so counting each
 * address would make the limits meaningless). Only Cloudflare's own
 * CF-Connecting-IP is read; X-Forwarded-For is client-controlled.
 */
export function clientIp(req: Request): string {
  const ip = (req.headers.get("cf-connecting-ip") || "local").trim().toLowerCase();
  return ip.includes(":") ? ipv6Prefix64(ip) : ip;
}

/** The first four groups of an IPv6 address, expanded: "2001:db8:0:1::/64". */
export function ipv6Prefix64(ip: string): string {
  const bare = ip.replace(/%.*$/, "");
  const [head, tail] = bare.includes("::") ? bare.split("::", 2) : [bare, null];
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  // An embedded IPv4 tail ("::ffff:1.2.3.4") counts as two groups.
  const width = (parts: string[]) => parts.reduce((n, p) => n + (p.includes(".") ? 2 : 1), 0);
  const groups = tail === null ? left : [...left, ...Array(Math.max(0, 8 - width(left) - width(right))).fill("0"), ...right];
  return groups.slice(0, 4).map((g) => (g.includes(".") ? g : String(parseInt(g || "0", 16).toString(16)))).join(":") + "::/64";
}

// --- Rate limits -------------------------------------------------------------

let saltCache: string | null = null;

/** The salt for IP hashes: random, made on first use, kept in `meta`. */
async function ipSalt(db: D1Database): Promise<string> {
  if (saltCache) {
    return saltCache;
  }
  const fresh = newId() + newId();
  await db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('ip_salt', ?)").bind(fresh).run();
  const row = await db.prepare("SELECT value FROM meta WHERE key = 'ip_salt'").first<{ value: string }>();
  saltCache = row ? row.value : fresh;
  return saltCache;
}

async function ipHashOf(env: Env, req: Request): Promise<string> {
  return (await sha256((await ipSalt(env.DB)) + clientIp(req))).slice(0, 32);
}

/** Whether this address is already past a per-IP hourly limit (counts nothing). */
async function overIpLimit(env: Env, req: Request, kind: string, max: number, now: number): Promise<boolean> {
  const ipHash = await ipHashOf(env, req);
  const row = await env.DB.prepare("SELECT count FROM rate_limits WHERE key = ? AND window_start = ?")
    .bind(`${kind}:${ipHash}`, Math.floor(now / HOUR_MS))
    .first<{ count: number }>();
  return !!row && row.count >= max;
}

/** Counts one request against a per-IP limit (hourly, or per `windowMs`); throws 429 past it. */
async function limitIp(env: Env, req: Request, kind: string, max: number, now: number, windowMs = HOUR_MS): Promise<void> {
  if ((await countIp(env, req, kind, now, windowMs)) > max) {
    throw new HttpError(429, "rate_limited", `too many ${kind} requests from this address; try again later`);
  }
}

async function countIp(env: Env, req: Request, kind: string, now: number, windowMs = HOUR_MS): Promise<number> {
  const ipHash = await ipHashOf(env, req);
  // Windows are numbered in hours (a day's window is the hour it starts),
  // so the daily clean-up keeps any window less than a day old.
  const window = Math.floor(now / windowMs) * (windowMs / HOUR_MS);
  const row = await env.DB.prepare(
    `INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN window_start = excluded.window_start THEN count + 1 ELSE 1 END,
       window_start = excluded.window_start
     RETURNING count`,
  )
    .bind(`${kind}:${ipHash}`, window)
    .first<{ count: number }>();
  return row ? row.count : 0;
}

// Reads are limited per Worker instance, in memory: best effort, no writes.
const reads = new Map<string, { minute: number; count: number }>();

function limitReads(req: Request, now: number): void {
  const ip = clientIp(req);
  const minute = Math.floor(now / 60_000);
  const entry = reads.get(ip);
  if (!entry || entry.minute !== minute) {
    if (reads.size > 10_000) {
      reads.clear();
    }
    reads.set(ip, { minute, count: 1 });
    return;
  }
  entry.count += 1;
  if (entry.count > LIMITS.readsPerIpMinute) {
    throw new HttpError(429, "rate_limited", "too many requests from this address; try again later");
  }
}

// --- Accounts ----------------------------------------------------------------

interface Account {
  id: string;
  nickname: string;
  total: number;
  runs: number;
  day: number;
  day_points: number;
  nick_day: number;
  nick_changes: number;
  google_sub: string | null;
  coins: number;
  coin_day: number;
  coin_day_play: number;
}

const DEVICE_KEY = /^nak_[A-Za-z0-9_-]{43}$/;
const TICKET = /^[A-Za-z0-9_-]{22}$/;

function keyOf(req: Request, input: Record<string, unknown>): string {
  const auth = req.headers.get("authorization") || "";
  for (const key of [auth.startsWith("Bearer ") ? auth.slice(7) : "", input.key]) {
    if (typeof key === "string" && DEVICE_KEY.test(key)) {
      return key;
    }
  }
  return "";
}

async function authed(env: Env, key: string): Promise<Account | null> {
  if (!key) {
    return null;
  }
  return env.DB.prepare(
    `SELECT a.id, a.nickname, a.total, a.runs, a.day, a.day_points, a.nick_day, a.nick_changes, a.google_sub,
            a.coins, a.coin_day, a.coin_day_play
     FROM device_keys k JOIN accounts a ON a.id = k.account_id WHERE k.hash = ?`,
  )
    .bind(await sha256(key))
    .first<Account>();
}

async function requireAccount(env: Env, key: string): Promise<Account> {
  const account = await authed(env, key);
  if (!account) {
    // Only a well-formed key that is not (or no longer) known says
    // "key_revoked": it is what tells the page to forget its stored key.
    if (key) {
      throw new HttpError(401, "key_revoked", "this device key is not valid any more");
    }
    throw new HttpError(401, "unauthorized", "missing device key");
  }
  return account;
}

async function weekPoints(env: Env, id: string, week: number): Promise<number> {
  const row = await env.DB.prepare("SELECT points FROM weekly WHERE week = ? AND account_id = ?").bind(week, id).first<{ points: number }>();
  return row ? row.points : 0;
}

async function profile(env: Env, a: Account, now: number) {
  const week = weekOf(now);
  return {
    id: a.id,
    nickname: a.nickname,
    total: a.total,
    week: await weekPoints(env, a.id, week),
    runs: a.runs,
    today: a.day === dayOf(now) ? a.day_points : 0,
    dailyCap: LIMITS.dailyPoints,
    weekId: week,
    weekEndsAt: weekStart(week + 1),
    google: a.google_sub !== null,
    coins: a.coins,
  };
}

/** Adds a device key to an account, dropping the oldest past the limit. */
async function addDeviceKey(env: Env, accountId: string, now: number): Promise<string> {
  const key = newDeviceKey();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO device_keys (hash, account_id, created_at) VALUES (?, ?, ?)").bind(await sha256(key), accountId, now),
    env.DB.prepare(
      `DELETE FROM device_keys WHERE account_id = ?1 AND hash NOT IN
       (SELECT hash FROM device_keys WHERE account_id = ?1 ORDER BY created_at DESC LIMIT ?2)`,
    ).bind(accountId, LIMITS.deviceKeys),
  ]);
  return key;
}

async function createAccount(env: Env, req: Request, now: number): Promise<Response> {
  await limitIp(env, req, "account", LIMITS.accountsPerIpHour, now);
  await limitIp(env, req, "account_day", LIMITS.accountsPerIpDay, now, 24 * HOUR_MS);
  const id = newId();
  const recovery = newRecoveryCode();
  await env.DB.prepare("INSERT INTO accounts (id, recovery_hash, created_at) VALUES (?, ?, ?)")
    .bind(id, await recoveryHash(recovery), now)
    .run();
  const key = await addDeviceKey(env, id, now);
  return json({ id, key, recovery, nickname: "" }, 201);
}

async function recover(env: Env, req: Request, input: Record<string, unknown>, now: number): Promise<Response> {
  await limitIp(env, req, "recover", LIMITS.recoveriesPerIpHour, now);
  const code = normalizeRecoveryCode(String(input.code ?? ""));
  const row = code
    ? await env.DB.prepare("SELECT id, nickname FROM accounts WHERE recovery_hash = ?").bind(await recoveryHash(code)).first<{ id: string; nickname: string }>()
    : null;
  if (!row || !code) {
    throw new HttpError(404, "unknown_code", "no account has this recovery code");
  }
  const key = await addDeviceKey(env, row.id, now);
  return json({ id: row.id, key, recovery: formatCode(code), nickname: row.nickname });
}

/** The stored form of a recovery code: the hash of its normalised form. */
async function recoveryHash(code: string): Promise<string> {
  return sha256(normalizeRecoveryCode(code) ?? code);
}

function formatCode(code: string): string {
  return code.match(/.{4}/g)!.join("-");
}

/**
 * A new recovery code. The old code stops working and every other device's
 * key is revoked too ("sign out everywhere else"), so a leaked code or a
 * key it gave cannot keep the account.
 */
async function newRecovery(env: Env, req: Request, key: string, now: number): Promise<Response> {
  const a = await requireAccount(env, key);
  await limitIp(env, req, "write", LIMITS.writesPerIpHour, now);
  const recovery = newRecoveryCode();
  await env.DB.batch([
    env.DB.prepare("UPDATE accounts SET recovery_hash = ? WHERE id = ?").bind(await recoveryHash(recovery), a.id),
    env.DB.prepare("DELETE FROM device_keys WHERE account_id = ? AND hash <> ?").bind(a.id, await sha256(key)),
  ]);
  return json({ recovery, otherDevicesSignedOut: true });
}

async function setNickname(env: Env, req: Request, key: string, input: Record<string, unknown>, now: number): Promise<Response> {
  const a = await requireAccount(env, key);
  await limitIp(env, req, "write", LIMITS.writesPerIpHour, now);
  const raw = input.nickname;
  if (typeof raw !== "string") {
    throw new HttpError(400, "bad_nickname", "nickname must be a string");
  }
  const nickname = cleanNickname(raw);
  if (!nickname) {
    throw new HttpError(400, "bad_nickname", "nickname is empty after cleaning");
  }
  if (blockedNickname(nickname)) {
    throw new HttpError(422, "nickname_refused", "please pick another nickname");
  }
  if (nickname === a.nickname) {
    return json({ nickname });
  }
  const today = dayOf(now);
  const changes = a.nick_day === today ? a.nick_changes : 0;
  if (changes >= LIMITS.nicknameChangesPerDay) {
    throw new HttpError(429, "rate_limited", "too many nickname changes today");
  }
  try {
    await env.DB.prepare("UPDATE accounts SET nickname = ?, nick_day = ?, nick_changes = ? WHERE id = ?")
      .bind(nickname, today, changes + 1, a.id)
      .run();
  } finally {
    boardGen += 1;
  }
  return json({ nickname });
}

// --- Google sign-in ------------------------------------------------------------

/**
 * Links the Google account of an ID token to the caller's game account. When
 * that Google account already belongs to another game account (a second
 * device), it answers `other_account` with both totals and changes nothing;
 * asked again with `switch: true`, it gives this device a key to the linked
 * account. The caller's own account is never changed or merged: its points
 * stay on it, reachable with its key or recovery code.
 */
async function googleLink(env: Env, req: Request, key: string, input: Record<string, unknown>, now: number, keys: KeySource): Promise<Response> {
  const a = await requireAccount(env, key);
  await limitIp(env, req, "write", LIMITS.writesPerIpHour, now);
  let sub: string;
  try {
    sub = await verifyIdToken(String(input.idToken ?? ""), env.GOOGLE_CLIENT_ID || "", keys, now, await googleNonce(key));
  } catch (e) {
    if (e instanceof TokenError) {
      if (e.message === "google_disabled") {
        throw new HttpError(404, "google_disabled", "Google sign-in is not set up on this server");
      }
      if (e.message === "google_keys_unavailable") {
        throw new HttpError(503, e.message, "Google's keys could not be fetched; try again");
      }
      throw new HttpError(401, "bad_token", e.message);
    }
    throw e;
  }
  if (a.google_sub === sub) {
    return json({ status: "linked", ...(await profile(env, a, now)) });
  }
  const owner = await env.DB.prepare("SELECT id, nickname, total FROM accounts WHERE google_sub = ?")
    .bind(sub)
    .first<{ id: string; nickname: string; total: number }>();
  if (!owner) {
    if (a.google_sub !== null) {
      throw new HttpError(409, "linked_to_another_google_account", "this game account is linked to another Google account");
    }
    const done = await env.DB.prepare("UPDATE accounts SET google_sub = ? WHERE id = ? AND google_sub IS NULL")
      .bind(sub, a.id)
      .run()
      .catch((e: unknown) => {
        if (dailyLimitOf(e)) throw e;
        return null;
      });
    if (!done || done.meta.changes !== 1) {
      throw new HttpError(409, "link_conflict", "linked elsewhere at the same moment; try again");
    }
    return json({ status: "linked", ...(await profile(env, { ...a, google_sub: sub }, now)) });
  }
  if (input.switch !== true) {
    return json({
      status: "other_account",
      other: { nickname: owner.nickname, total: owner.total },
      current: { nickname: a.nickname, total: a.total, google: a.google_sub !== null },
    });
  }
  const switched = await addDeviceKey(env, owner.id, now);
  return json({ status: "switched", id: owner.id, key: switched, nickname: owner.nickname });
}

/** Signs this device out of a Google-linked account: its key stops working. */
async function signOut(env: Env, req: Request, key: string, now: number): Promise<Response> {
  const a = await requireAccount(env, key);
  await limitIp(env, req, "write", LIMITS.writesPerIpHour, now);
  if (a.google_sub === null) {
    // Without Google or the recovery code, a guest account would be lost.
    throw new HttpError(409, "not_signed_in", "only a Google-linked account can sign out");
  }
  await env.DB.prepare("DELETE FROM device_keys WHERE hash = ?").bind(await sha256(key)).run();
  return json({ ok: true });
}

// --- Runs ------------------------------------------------------------------

async function startRun(env: Env, req: Request, key: string, input: Record<string, unknown>, now: number): Promise<Response> {
  const a = await requireAccount(env, key);
  await limitIp(env, req, "write", LIMITS.writesPerIpHour, now);
  const game = input.game;
  if (typeof game !== "string" || !GAME_IDS.includes(game)) {
    throw new HttpError(400, "unknown_game");
  }
  const counts = await env.DB.prepare(
    `SELECT COUNT(*) AS hour,
            COALESCE(SUM(finished_at IS NULL AND created_at > ?3), 0) AS open
     FROM tickets WHERE account_id = ?1 AND created_at > ?2`,
  )
    .bind(a.id, now - HOUR_MS, now - LIMITS.ticketTtlMs)
    .first<{ hour: number; open: number }>();
  if (counts && counts.hour >= LIMITS.ticketsPerAccountHour) {
    throw new HttpError(429, "rate_limited", "too many runs this hour");
  }
  if (counts && counts.open >= LIMITS.openTickets) {
    // Runs abandoned mid-way leave open tickets: the oldest gives way.
    await env.DB.prepare(
      `UPDATE tickets SET finished_at = ?2, verdict = 'abandoned', spends = 1 WHERE id IN
       (SELECT id FROM tickets WHERE account_id = ?1 AND finished_at IS NULL AND created_at > ?3 ORDER BY created_at LIMIT 1)`,
    )
      .bind(a.id, now, now - LIMITS.ticketTtlMs)
      .run();
  }
  const ticket = newId();
  await env.DB.prepare("INSERT INTO tickets (id, account_id, game, created_at) VALUES (?, ?, ?, ?)").bind(ticket, a.id, game, now).run();
  return json({ ticket, game, expiresAt: now + LIMITS.ticketTtlMs }, 201);
}

async function finishRun(env: Env, req: Request, key: string, ticket: unknown, input: Record<string, unknown>, now: number): Promise<Response> {
  const a = await requireAccount(env, key);
  if (typeof ticket !== "string" || !TICKET.test(ticket)) {
    throw new HttpError(400, "bad_ticket");
  }
  await limitIp(env, req, "write", LIMITS.writesPerIpHour, now);
  const score = input.score;
  const won = input.won === true;
  const claimed = input.seconds;
  if (typeof score !== "number" || !Number.isInteger(score) || score < 0) {
    throw new HttpError(400, "bad_score");
  }
  if (claimed !== undefined && (typeof claimed !== "number" || !(claimed >= 0))) {
    throw new HttpError(400, "bad_seconds");
  }

  // The ticket is checked here and spent inside the transaction below,
  // together with the credit: either both happen or neither does (a failed
  // batch leaves the ticket usable for a retry). `spends` may reach 1 once:
  // a second result for the same ticket breaks its CHECK and rolls back.
  const spent = await env.DB.prepare("SELECT game, created_at, spends FROM tickets WHERE id = ? AND account_id = ?")
    .bind(ticket, a.id)
    .first<{ game: string; created_at: number; spends: number }>();
  if (!spent) {
    throw new HttpError(404, "unknown_ticket");
  }
  if (spent.spends > 0) {
    throw new HttpError(409, "ticket_used");
  }
  if (spent.created_at <= now - LIMITS.ticketTtlMs) {
    throw new HttpError(409, "ticket_expired");
  }

  // The run lasted at most as long as the server saw; a shorter claim counts.
  const served = (now - spent.created_at) / 1000;
  const seconds = typeof claimed === "number" ? Math.min(claimed, served) : served;
  const refused = judge(spent.game, score, won, seconds);
  if (refused) {
    const done = await env.DB.prepare("UPDATE tickets SET spends = 1, finished_at = ?, score = ?, points = 0, verdict = ? WHERE id = ? AND spends = 0")
      .bind(now, score, refused, ticket)
      .run();
    if (done.meta.changes !== 1) {
      throw new HttpError(409, "ticket_used");
    }
    throw new HttpError(422, refused, "this result is not possible for the game");
  }

  // Everything below is one transaction, and every cap is applied by the
  // database from the rows as they are inside it, so results sent at the
  // same moment cannot pass a cap or both win the new-best bonus. The
  // outcome is written on the ticket first, then used by the rest.
  const base = pointsFor(score, won, false);
  const today = dayOf(now);
  const week = weekOf(now);
  const db = env.DB;
  // A day-counter of the account as an SQL fragment. Only these fixed column
  // names can be put in (the types allow nothing else); values are bound.
  const day = (col: "day_points" | "coin_day_play", dayCol: "day" | "coin_day") =>
    `(SELECT CASE WHEN ${dayCol} = ?3 THEN ${col} ELSE 0 END FROM accounts WHERE id = ?2)`;
  const writes = [
    // Spend the ticket: a second spend breaks the CHECK on `spends`.
    db.prepare("UPDATE tickets SET spends = spends + 1, finished_at = ?2 WHERE id = ?1").bind(ticket, now),
    // Points before the daily cap: the new-best bonus against the best
    // score as it is now.
    db.prepare(
      `UPDATE tickets SET score = ?4,
         earned = ?5 + CASE WHEN ?4 > 0 AND ?4 > COALESCE((SELECT score FROM bests WHERE account_id = ?2 AND game = ?6), 0) THEN ?7 ELSE 0 END
       WHERE id = ?1`,
    ).bind(ticket, a.id, today, score, base, spent.game, BEST_BONUS),
    // Points after the daily cap.
    db.prepare(`UPDATE tickets SET points = MIN(earned, MAX(0, ?4 - ${day("day_points", "day")})) WHERE id = ?1`).bind(ticket, a.id, today, LIMITS.dailyPoints),
    // Coins: one per point, within the daily play cap.
    db.prepare(`UPDATE tickets SET coins = MIN(points, MAX(0, ?4 - ${day("coin_day_play", "coin_day")})) WHERE id = ?1`).bind(ticket, a.id, today, COINS.playPerDay),
    db.prepare(
      `UPDATE tickets SET verdict = CASE WHEN points < earned THEN 'capped' ELSE 'ok' END WHERE id = ?1`,
    ).bind(ticket),
    db.prepare(
      `INSERT INTO bests (account_id, game, score) SELECT ?1, ?2, ?3 WHERE ?3 > 0
       ON CONFLICT(account_id, game) DO UPDATE SET score = MAX(score, excluded.score)`,
    ).bind(a.id, spent.game, score),
    db.prepare(
      `UPDATE accounts SET
         total = total + (SELECT points FROM tickets WHERE id = ?1),
         runs = runs + 1,
         day_points = CASE WHEN day = ?3 THEN day_points ELSE 0 END + (SELECT points FROM tickets WHERE id = ?1),
         day = ?3,
         coins = coins + (SELECT coins FROM tickets WHERE id = ?1),
         coin_day_play = CASE WHEN coin_day = ?3 THEN coin_day_play ELSE 0 END + (SELECT coins FROM tickets WHERE id = ?1),
         coin_day_loss = CASE WHEN coin_day = ?3 THEN coin_day_loss ELSE 0 END,
         coin_day = ?3
       WHERE id = ?2`,
    ).bind(ticket, a.id, today),
    // The coin ledger row for the play coins, from the same numbers.
    db.prepare(
      `INSERT INTO coin_ledger (account_id, at, reason, amount, balance_after, ref)
       SELECT ?2, ?3, 'play', t.coins, a.coins, ?1 FROM tickets t, accounts a
       WHERE t.id = ?1 AND a.id = ?2 AND t.coins > 0`,
    ).bind(ticket, a.id, now),
    db.prepare(
      `INSERT INTO weekly (week, account_id, points, reached_at)
       SELECT ?3, ?2, points, ?4 FROM tickets WHERE id = ?1 AND points > 0
       ON CONFLICT(week, account_id) DO UPDATE SET points = points + excluded.points, reached_at = excluded.reached_at`,
    ).bind(ticket, a.id, week, now),
  ];
  try {
    await db.batch(writes);
  } catch (e) {
    if (!dailyLimitOf(e) && /CHECK constraint failed/i.test(String((e as Error).message || e))) {
      throw new HttpError(409, "ticket_used");
    }
    boardGen += 1;
    throw e;
  }
  boardGen += 1;
  const outcome = (await db.prepare("SELECT earned, points, coins FROM tickets WHERE id = ?").bind(ticket).first<{ earned: number; points: number; coins: number }>())!;
  const after = await requireAccount(env, key);
  return json({
    points: outcome.points,
    earned: outcome.earned,
    capped: outcome.points < outcome.earned,
    newBest: outcome.earned > base,
    coinsEarned: outcome.coins,
    ...(await profile(env, after, now)),
  });
}

// --- Leaderboard -------------------------------------------------------------

let boardGen = 0;
let rankCutoff: { week: number; points: number; reached_at: number } | null = null;

interface RankAdmission {
  day: number;
  accountHour: number;
  addressHour: number;
  address: string;
  week: number;
  account: string;
  meterFrom: number;
}

function rankBudget(env: Env): { perAccount: number; meterFrom: number; fromList: boolean } {
  const test = env.RANK_BUDGET_TEST;
  if (test !== undefined && /^\d+$/.test(test)) return { perAccount: Number(test), meterFrom: 0, fromList: false };
  return { perAccount: LIMITS.rankCountsPerAccountHour, meterFrom: LIMITS.rankMeterRows, fromList: true };
}

async function admitRankCount(env: Env, req: Request, now: number, budget: { perAccount: number; meterFrom: number }, week: number, account: string): Promise<RankAdmission | null> {
  const day = utcDayOf(now);
  const hour = Math.floor(now / HOUR_MS);
  const address = `rankcount:${await ipHashOf(env, req)}`;
  const tables = tableBudgets(env).d1Rows;
  const [reserved, accountRow, addressRow] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO table_writes (day, rank_rows, d1_rows, rank_writes)
       SELECT ?1, ?2, ?3, ?3
       WHERE ?2 <= ?4 AND ?3 <= ?5 AND ?3 <= ?12
         AND COALESCE((SELECT count FROM rate_limits WHERE key = ?6 AND window_start >= ?7), 0) < ?8
         AND COALESCE((SELECT CASE WHEN fresh_hour >= ?7 THEN fresh_count ELSE 0 END FROM weekly WHERE week = ?9 AND account_id = ?10), ?11) < ?11
       ON CONFLICT(day) DO UPDATE SET rank_rows = rank_rows + ?2, d1_rows = d1_rows + ?3, rank_writes = rank_writes + ?3
         WHERE rank_rows + ?2 <= ?4 AND d1_rows + ?3 <= ?5 AND rank_writes + ?3 <= ?12
       RETURNING day`,
    ).bind(day, LIMITS.rankReserveRows, LIMITS.rankBudgetWrites, LIMITS.rankRowsDay, tables, address, hour, LIMITS.rankCountsPerIpHour, week, account, budget.perAccount, Math.floor(tables * LIMITS.rankWritesShare)),
    env.DB.prepare(
      `UPDATE weekly SET fresh_count = CASE WHEN fresh_hour >= ?3 THEN fresh_count + 1 ELSE 1 END, fresh_hour = MAX(fresh_hour, ?3)
       WHERE week = ?1 AND account_id = ?2 AND changes() = 1
       RETURNING fresh_hour`,
    ).bind(week, account, hour),
    env.DB.prepare(
      `INSERT INTO rate_limits (key, window_start, count) SELECT ?1, ?2, 1 WHERE changes() = 1
       ON CONFLICT(key) DO UPDATE SET count = CASE WHEN window_start >= excluded.window_start THEN count + 1 ELSE 1 END, window_start = MAX(window_start, excluded.window_start)
       RETURNING window_start`,
    ).bind(address, hour),
  ]);
  if (!reserved.results.length) return null;
  const accountHour = (accountRow.results[0] as { fresh_hour: number } | undefined)?.fresh_hour ?? hour;
  const addressHour = (addressRow.results[0] as { window_start: number } | undefined)?.window_start ?? hour;
  return { day, accountHour, addressHour, address, week, account, meterFrom: budget.meterFrom };
}

async function settleRankCount(env: Env, admission: RankAdmission, read: number, rank: number | null, now: number): Promise<void> {
  const metered = rank !== null && read >= admission.meterFrom;
  const statements = [
    env.DB.prepare("UPDATE table_writes SET rank_rows = rank_rows + ?2, d1_rows = d1_rows - ?3, rank_writes = rank_writes - ?3 WHERE day = ?1").bind(admission.day, read - LIMITS.rankReserveRows, metered ? 1 : 0),
  ];
  if (metered) {
    statements.push(
      env.DB.prepare("UPDATE weekly SET seen_rank = ?3, seen_at = ?4 WHERE week = ?1 AND account_id = ?2 AND (seen_at IS NULL OR seen_at <= ?4)").bind(admission.week, admission.account, rank, now),
    );
  } else {
    statements.push(
      env.DB.prepare(
        `UPDATE weekly SET fresh_count = CASE WHEN fresh_hour = ?3 THEN MAX(0, fresh_count - 1) ELSE fresh_count END,
           seen_rank = CASE WHEN ?4 IS NOT NULL AND (seen_at IS NULL OR seen_at <= ?5) THEN ?4 ELSE seen_rank END,
           seen_at = CASE WHEN ?4 IS NOT NULL AND (seen_at IS NULL OR seen_at <= ?5) THEN ?5 ELSE seen_at END
         WHERE week = ?1 AND account_id = ?2`,
      ).bind(admission.week, admission.account, admission.accountHour, rank, now),
      env.DB.prepare("UPDATE rate_limits SET count = MAX(0, count - 1) WHERE key = ?1 AND window_start = ?2").bind(admission.address, admission.addressHour),
    );
  }
  await env.DB.batch(statements);
}

function ahead(a: { points: number; reached_at: number }, b: { points: number; reached_at: number }): boolean {
  return a.points > b.points || (a.points === b.points && a.reached_at < b.reached_at);
}

let topRows: {
  week: number;
  at: number;
  gen: number;
  rows: Promise<{ account_id: string; points: number; nickname: string; total: number }[]>;
  done: boolean;
} | null = null;

let rankCounts: { week: number; at: number; counts: Map<string, { count: Promise<number | null>; at: number; done: boolean }> } | null = null;

async function leaderboard(env: Env, req: Request, key: string, now: number, deps: Deps): Promise<Response> {
  limitReads(req, now);
  const me = await authed(env, key);
  const week = weekOf(now);
  let board = topRows;
  if (
    !board ||
    board.gen !== boardGen ||
    board.week !== week ||
    now - board.at >= LIMITS.boardCacheMs ||
    (!board.done && now - board.at >= LIMITS.boardWaitMs)
  ) {
    const rows = env.DB.prepare(
      `SELECT w.account_id, w.points, a.nickname, a.total
       FROM weekly w JOIN accounts a ON a.id = w.account_id
       WHERE w.week = ?1 ORDER BY w.points DESC, w.reached_at ASC LIMIT ?2`,
    )
      .bind(week, LIMITS.boardSize)
      .all<{ account_id: string; points: number; nickname: string; total: number }>()
      .then((top) => top.results);
    const entry = { week, at: now, gen: boardGen, rows, done: false };
    const filled = rows.then(
      () => {
        entry.done = true;
      },
      () => {
        entry.done = true;
        if (topRows === entry) topRows = null;
      },
    );
    deps.waitUntil?.(filled);
    topRows = entry;
    board = entry;
  }
  const top = await board.rows;
  let mine: { rank?: number; points: number; fresh?: false } | null = null;
  if (me) {
    const row = await env.DB.prepare("SELECT points, reached_at, seen_rank, fresh_hour, fresh_count FROM weekly WHERE week = ? AND account_id = ?")
      .bind(week, me.id)
      .first<{ points: number; reached_at: number; seen_rank: number | null; fresh_hour: number; fresh_count: number }>();
    const cut = rankCutoff && rankCutoff.week === week ? rankCutoff : null;
    const budget = rankBudget(env);
    const listed = top.findIndex((r) => r.account_id === me.id);
    if (budget.fromList && row && listed >= 0 && top[listed].points === row.points) {
      mine = { rank: listed + 1, points: row.points };
    } else if (row && cut && ahead(cut, row)) {
      mine = { rank: BOARD_RANK_CAP + 1, points: row.points };
    } else if (row) {
      const slot = `${row.points}:${row.reached_at}`;
      let positions = rankCounts;
      if (!positions || positions.week !== week || now - positions.at >= LIMITS.rankCountMs) {
        positions = { week, at: now, counts: new Map() };
        rankCounts = positions;
      }
      const counts = positions.counts;
      let counting = counts.get(slot);
      if (!counting || (!counting.done && now - counting.at >= LIMITS.boardWaitMs)) {
        counting = undefined;
        const used = row.fresh_hour >= Math.floor(now / HOUR_MS) ? row.fresh_count : 0;
        if (used < budget.perAccount) {
          const work = (async () => {
            const admission = await admitRankCount(env, req, now, budget, week, me.id).catch((e: unknown) => {
              console.error("rank budget admission failed", e instanceof Error ? e.message : String(e));
              return null;
            });
            if (!admission) return null;
            try {
              const counted = await env.DB.prepare(
                `WITH higher(n) AS (SELECT COUNT(*) FROM (SELECT 1 FROM weekly WHERE week = ?1 AND points > ?2 LIMIT ?4))
                 SELECT (SELECT n FROM higher) + (SELECT COUNT(*) FROM (SELECT 1 FROM weekly
                   WHERE week = ?1 AND points = ?2 AND reached_at < ?3 LIMIT ?4 - (SELECT n FROM higher))) AS n`,
              )
                .bind(week, row.points, row.reached_at, BOARD_RANK_CAP)
                .all<{ n: number }>();
              const n = counted.results[0]?.n ?? 0;
              let read = counted.meta.rows_read;
              if (n >= BOARD_RANK_CAP) {
                const fetched = await env.DB.prepare("SELECT points, reached_at FROM weekly WHERE week = ? ORDER BY points DESC, reached_at ASC LIMIT 1 OFFSET ?")
                  .bind(week, BOARD_RANK_CAP - 1)
                  .all<{ points: number; reached_at: number }>()
                  .catch(() => null);
                const last = fetched?.results[0];
                if (fetched) read += fetched.meta.rows_read;
                const kept = rankCutoff;
                if (last && (!kept || kept.week < week || (kept.week === week && !ahead(kept, last)))) {
                  rankCutoff = { week, points: last.points, reached_at: last.reached_at };
                }
              }
              return { n, read, admission };
            } catch (e) {
              await settleRankCount(env, admission, 0, null, now).catch((s: unknown) => console.error("rank budget settlement failed", s instanceof Error ? s.message : String(s)));
              throw e;
            }
          })();
          const kept = { count: work.then((c) => (c ? c.n : null)), at: now, done: false };
          counting = kept;
          const finished = work
            .then(
              (c) => {
                kept.done = true;
                if (c) return settleRankCount(env, c.admission, c.read, c.n + 1, now);
                if (counts.get(slot) === kept) counts.delete(slot);
              },
              () => {
                kept.done = true;
                if (counts.get(slot) === kept) counts.delete(slot);
              },
            )
            .catch((s: unknown) => console.error("rank budget settlement failed", s instanceof Error ? s.message : String(s)));
          deps.waitUntil?.(finished);
          if (counts.size < LIMITS.rankCountsKept || counts.has(slot)) counts.set(slot, kept);
        }
      }
      const n = counting ? await counting.count : null;
      if (n !== null) {
        mine = { rank: n + 1, points: row.points };
      } else {
        mine = row.seen_rank === null ? { points: row.points, fresh: false } : { rank: row.seen_rank, points: row.points, fresh: false };
      }
    }
  }
  return json({
    week,
    startsAt: weekStart(week),
    endsAt: weekStart(week + 1),
    top: top.map((r, i) => ({ rank: i + 1, nickname: r.nickname, points: r.points, total: r.total, me: me !== null && r.account_id === me.id })),
    me: mine,
  });
}

// --- Routing -------------------------------------------------------------------

export async function handle(req: Request, env: Env, now: number, deps: Deps = {}): Promise<Response> {
  const origin = req.headers.get("origin");
  if (origin && !allowedOrigin(origin, env)) {
    return json({ error: "origin_not_allowed" }, 403);
  }
  if (req.method === "OPTIONS") {
    const res = new Response(null, { status: 204 });
    res.headers.set("access-control-allow-methods", "GET, POST, PUT, OPTIONS");
    res.headers.set("access-control-allow-headers", "authorization, content-type");
    res.headers.set("access-control-max-age", "86400");
    return withCors(res, origin, env);
  }
  // A table's WebSocket goes straight to its Durable Object, untouched (a
  // 101 answer's headers cannot be changed). The origin was checked above;
  // the one-use ticket in the URL is the authentication.
  const socket = /^\/v1\/tables\/([A-Za-z0-9_-]{1,40})\/socket$/.exec(new URL(req.url).pathname);
  if (socket && req.method === "GET") {
    if (!isTableId(socket[1]) || req.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return withCors(json({ error: "bad_request" }, 400), origin, env);
    }
    const ticket = new URL(req.url).searchParams.get("ticket") || "";
    if (!/^[A-Za-z0-9_-]{32}$/.test(ticket)) {
      return withCors(json({ error: "bad_ticket" }, 403), origin, env);
    }
    const stub = env.TABLES.get(env.TABLES.idFromName(socket[1]));
    try {
      const res = await stub.fetch(new Request(`https://table/socket?ticket=${ticket}`, { headers: req.headers }));
      return (await saysDailyLimit(res)) ? closedSocket(CLOSE_TABLES_FULL, "daily limit") : res;
    } catch (e) {
      if (dailyLimitOf(e)) return closedSocket(CLOSE_TABLES_FULL, "daily limit");
      console.error("internal error", e instanceof Error ? e.message : String(e));
      return withCors(json({ error: "internal" }, 500), origin, env);
    }
  }
  let res: Response;
  try {
    res = await route(req, env, now, deps);
  } catch (e) {
    const limit = e instanceof HttpError ? null : dailyLimitOf(e);
    if (limit) console.warn("daily limit", limit, e instanceof Error ? e.message : String(e));
    const known = limit ? dailyLimitReached() : e instanceof HttpError ? e : null;
    if (known?.code === "daily_limit") {
      res = dailyLimitAnswer(known, now);
    } else if (known) {
      res = json({ error: known.code, message: known.message }, known.status);
    } else {
      console.error("internal error", e instanceof Error ? e.message : String(e));
      res = json({ error: "internal" }, 500);
    }
  }
  return withCors(res, origin, env);
}

async function route(req: Request, env: Env, now: number, deps: Deps): Promise<Response> {
  const path = new URL(req.url).pathname.replace(/\/+$/, "");
  const m = req.method;
  const read = m === "GET" || m === "POST";
  const input = await body(req);
  const key = keyOf(req, input);
  if (m === "GET" && path === "/v1/health") {
    return json({ ok: true });
  }
  if (m === "POST" && path === "/v1/accounts") {
    return createAccount(env, req, now);
  }
  if (m === "POST" && path === "/v1/recover") {
    return recover(env, req, input, now);
  }
  if (read && path === "/v1/me") {
    limitReads(req, now);
    return json(await profile(env, await requireAccount(env, key), now));
  }
  if ((m === "PUT" || m === "POST") && path === "/v1/me/nickname") {
    return setNickname(env, req, key, input, now);
  }
  if (m === "POST" && path === "/v1/me/recovery") {
    return newRecovery(env, req, key, now);
  }
  if (read && path === "/v1/google/nonce") {
    limitReads(req, now);
    await requireAccount(env, key);
    if (!env.GOOGLE_CLIENT_ID) {
      throw new HttpError(404, "google_disabled", "Google sign-in is not set up on this server");
    }
    return json({ nonce: await googleNonce(key) });
  }
  if (m === "POST" && path === "/v1/google/link") {
    return googleLink(env, req, key, input, now, deps.googleKeys ?? googleKeys);
  }
  if (m === "POST" && path === "/v1/signout") {
    return signOut(env, req, key, now);
  }
  if (m === "GET" && path === "/v1/coins") {
    limitReads(req, now);
    return json(await coinSummary(env.DB, (await requireAccount(env, key)).id, now));
  }
  if (m === "POST" && path === "/v1/coins/daily") {
    const a = await requireAccount(env, key);
    await limitIp(env, req, "write", LIMITS.writesPerIpHour, now);
    try {
      return json(await claimDaily(env.DB, a.id, now));
    } catch (e) {
      if (e instanceof CoinError) throw new HttpError(409, e.message, "the daily bonus was already claimed today");
      throw e;
    }
  }
  if (m === "POST" && path === "/v1/runs") {
    return startRun(env, req, key, input, now);
  }
  const inPath = /^\/v1\/runs\/([^/]+)\/finish$/.exec(path)?.[1];
  const ticket = inPath !== undefined && TICKET.test(inPath) ? inPath : null;
  if (m === "POST" && (ticket !== null || path === RUN_FINISH_PATH)) {
    return finishRun(env, req, key, ticket ?? input.ticket, input, now);
  }
  if (read && path === "/v1/leaderboard") {
    return leaderboard(env, req, key, now, deps);
  }
  if (m === "POST" && path.startsWith("/v1/tables/")) {
    return tables(env, req, key, input, path, now);
  }
  throw new HttpError(404, "not_found");
}

// --- Online tables -------------------------------------------------------------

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

async function tableAddressKey(env: Env, req: Request, now: number): Promise<string> {
  const key = `tables_salt:${dayOf(now)}`;
  await env.DB.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)").bind(key, newId() + newId()).run();
  const row = await env.DB.prepare("SELECT value FROM meta WHERE key = ?").bind(key).first<{ value: string }>();
  return (await sha256((row ? row.value : "") + tableAddress(req))).slice(0, 32);
}

async function dailyCap(env: Env, account: string, ipKey: string, now: number): Promise<HttpError | null> {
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
    return new HttpError(429, "daily_hands", "that is all the hands for today");
  }
  return null;
}

function tablesFull(): HttpError {
  return new HttpError(429, "tables_full", "the tables are full until 00:00 UTC");
}

function tableBusy(): HttpError {
  return new HttpError(503, "busy", "the table is busy; try again");
}

async function tablesStopped(env: Env, now: number): Promise<boolean> {
  const row = await env.DB.prepare("SELECT writes, requests FROM table_writes WHERE day = ?").bind(utcDayOf(now)).first<{ writes: number; requests: number }>();
  const budgets = tableBudgets(env);
  return (row?.writes ?? 0) >= budgets.stop || (row?.requests ?? 0) >= budgets.requestsStop;
}

/** Asks a table to seat (or re-seat) the account; the answer carries a one-use socket ticket. */
async function admit(env: Env, a: AdmitRequest): Promise<{ status: number; data: Record<string, unknown> }> {
  const stub = env.TABLES.get(env.TABLES.idFromName(a.table));
  const res = await stub.fetch("https://table/admit", { method: "POST", body: JSON.stringify(a) });
  if (await saysDailyLimit(res)) throw dailyLimitReached();
  return { status: res.status, data: (await res.json()) as Record<string, unknown> };
}

function joined(env: Env, data: Record<string, unknown>): Response {
  const table = String(data.table);
  const code = typeof data.code === "string" ? data.code : null;
  return json({
    table,
    ticket: data.ticket,
    game: data.game ?? "tien_len",
    seat: data.seat,
    waiting: data.waiting,
    code,
    link: code ? shareLink(env.SHARE_BASE || SHARE_BASE, code, data.game === "poker" ? "poker" : "tien_len") : null,
    socket: `/v1/tables/${table}/socket`,
  });
}

/**
 * POST /v1/tables/quick {room}: a seat at a public table of that room.
 * POST /v1/tables/rooms {room}: opens a private room (a short code to share).
 * POST /v1/tables/rooms/<CODE> or /v1/tables/join {code}: joins a private room, or comes back to it.
 * POST /v1/tables/<id>/resume or /v1/tables/resume {table}: back to a table where this account sits.
 */
async function tables(env: Env, req: Request, key: string, b: Record<string, unknown>, path: string, now: number): Promise<Response> {
  const account = await requireAccount(env, key);
  const roomPath = /^\/v1\/tables\/rooms\/([A-Za-z0-9]{1,12})$/.exec(path);
  const room = roomPath ? roomPath[1] : path === TABLE_JOIN_PATH ? (typeof b.code === "string" ? b.code : "") : null;
  const resumePath = room === null ? /^\/v1\/tables\/([A-Za-z0-9_-]{1,40})\/resume$/.exec(path) : null;
  const heldAt = resumePath ? resumePath[1] : path === TABLE_RESUME_PATH ? b.table : null;
  if (path === TABLE_RESUME_PATH && !(typeof heldAt === "string" && isTableId(heldAt))) throw new HttpError(400, "bad_table");
  const resume = typeof heldAt === "string" && isTableId(heldAt) ? heldAt : null;
  const joinsSpent = room !== null && (await overIpLimit(env, req, "table", LIMITS.tableJoinsPerIpHour, now));
  const comeback = resume !== null || joinsSpent;
  await limitIp(env, req, comeback ? "resume" : "table", comeback ? LIMITS.tableResumesPerIpHour : LIMITS.tableJoinsPerIpHour, now);
  const name = account.nickname;
  if (b.game !== undefined && !isGame(b.game)) throw new HttpError(400, "bad_game");
  const game = b.game === "poker" ? "poker" : "tien_len";
  if (b.seats !== undefined && (!Number.isInteger(b.seats) || Number(b.seats) < 2 || Number(b.seats) > 6)) throw new HttpError(400, "bad_seats");
  // The table keeps the key's hash (never the key) to notice a revocation,
  // and the address's salted hash (IPv6 by /56; never the address) for the
  // daily hands cap per address.
  const keyHash = await sha256(key);
  const ipKey = await tableAddressKey(env, req, now);
  const capped = resume !== null ? null : joinsSpent ? new HttpError(429, "rate_limited", "too many table requests from this address; try again later") : await dailyCap(env, account.id, ipKey, now);
  if (capped && room === null) throw capped;
  if ((resume !== null || capped) && (await tablesStopped(env, now))) throw tablesFull();
  const lobby = env.LOBBY.get(env.LOBBY.idFromName("lobby"));
  // One account, at most two tables at once and two private rooms hosted.
  const allowed = async (table: string, creating = false) => {
    const r = (await (await lobby.fetch("https://lobby/check", { method: "POST", body: JSON.stringify({ account: account.id, table, creating }) })).json()) as { ok: boolean; error?: string };
    if (!r.ok) throw new HttpError(409, r.error ?? "too_many_tables", r.error === "too_many_rooms" ? "you already host two open rooms" : "you are already at two tables");
  };
  if (path === "/v1/tables/quick") {
    if (!isRoom(b.room)) throw new HttpError(400, "bad_room");
    const exclude: string[] = [];
    const tries = 4;
    let limited = 0;
    for (let attempt = 0; attempt < tries; attempt++) {
      const pick = (await (await lobby.fetch("https://lobby/assign", { method: "POST", body: JSON.stringify({ room: b.room, game, account: account.id, exclude, ip: ipKey }) })).json()) as { table: string; error?: string; checked?: boolean };
      if (pick.error) throw new HttpError(409, pick.error, "you are already at two tables");
      if (!pick.checked) await allowed(pick.table);
      const r = await admit(env, { account: account.id, name, kind: "public", game, room: b.room, table: pick.table, keyHash, ipKey, lobby: pick.checked ? 1 : 2 }).catch((e: unknown) => {
        if (!(e instanceof HttpError && e.code === "daily_limit")) throw e;
        limited += 1;
        return null;
      });
      if (r?.status === 200) return joined(env, r.data);
      if (r?.status === 429) throw tablesFull();
      exclude.push(pick.table);
    }
    if (limited === tries) throw dailyLimitReached();
    throw new HttpError(503, "no_table", "no table could take you; try again");
  }
  if (path === "/v1/tables/rooms") {
    if (!isRoom(b.room)) throw new HttpError(400, "bad_room");
    await allowed("", true);
    await limitIp(env, req, "room", LIMITS.roomsPerIpHour, now);
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = newRoomCode();
      const r = await admit(env, { account: account.id, name, kind: "private", game, size: b.seats === undefined ? undefined : Number(b.seats), room: b.room, table: `r-${code}`, code, create: true, keyHash, ipKey, lobby: attempt === 0 ? 1 : 0 });
      if (r.status === 200) return joined(env, r.data);
      if (r.status !== 409) throw new HttpError(r.status, String(r.data.error ?? "table_error"));
    }
    throw new HttpError(503, "no_code", "try again");
  }
  if (room !== null) {
    const code = room.replace(/[a-z]/g, (c) => c.toUpperCase());
    // Past the wrong-code limit, every code is refused, so guessing learns nothing.
    if (await overIpLimit(env, req, "guess", LIMITS.codeGuessesPerIpHour, now)) {
      throw new HttpError(429, "rate_limited", "too many wrong room codes from this address; try again later");
    }
    if (!isRoomCode(code)) {
      await limitIp(env, req, "guess", LIMITS.codeGuessesPerIpHour + 1, now);
      throw new HttpError(404, "unknown_room", "no room has this code");
    }
    await allowed(`r-${code}`);
    if (capped) {
      const back = await admit(env, { account: account.id, name, kind: "private", room: "standard", table: `r-${code}`, code, resumeOnly: true, keyHash, ipKey, lobby: 1 });
      if (back.status === 200) {
        if (joinsSpent && !back.data.reused) await countIp(env, req, "table", now);
        return joined(env, back.data);
      }
      if (back.status === 503) throw tableBusy();
      if (back.status === 404 && back.data.error === "unknown_room") await limitIp(env, req, "guess", LIMITS.codeGuessesPerIpHour + 1, now);
      throw capped;
    }
    // The room's tier is the host's choice; the table keeps it, so any value does here.
    const r = await admit(env, { account: account.id, name, kind: "private", game: b.game === undefined ? undefined : game, room: "standard", table: `r-${code}`, code, keyHash, ipKey, lobby: 1 });
    if (r.status === 200) return joined(env, r.data);
    if (r.status === 429) throw tablesFull();
    if (r.status === 503) throw tableBusy();
    if (r.status === 404) await limitIp(env, req, "guess", LIMITS.codeGuessesPerIpHour + 1, now);
    const err = String(r.data.error ?? "table_error");
    throw new HttpError(r.status, err, r.status === 404 ? "no room has this code" : err === "removed" ? "the host removed you from this room" : err === "wrong_game" ? "this code is for another game" : "this room is full");
  }
  if (resume !== null) {
    const id = resume;
    const kind = id.startsWith("r-") ? "private" : "public";
    const roomId = kind === "public" ? id.split("-")[1] : "standard";
    if (!isRoom(roomId)) throw new HttpError(404, "not_seated");
    const r = await admit(env, { account: account.id, name, kind, game: gameOfId(id) ?? undefined, room: roomId, table: id, code: kind === "private" ? id.slice(2) : null, resumeOnly: true, keyHash, ipKey });
    if (r.status === 200) {
      if (!r.data.reused) await countIp(env, req, "table", now);
      return joined(env, r.data);
    }
    if (r.status === 429) throw tablesFull();
    if (r.status === 503) throw tableBusy();
    throw new HttpError(404, "not_seated", "you no longer have a seat at this table");
  }
  throw new HttpError(404, "not_found");
}

/** Daily clean-up: stale table stakes, spent tickets, old rate-limit windows. */
export async function cleanUp(env: Env, now: number): Promise<void> {
  // Stakes of hands that never finished go back to their players.
  await refundStaleHands(env.DB, now);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM tickets WHERE created_at < ?").bind(now - 3 * 24 * HOUR_MS),
    env.DB.prepare("DELETE FROM rate_limits WHERE window_start < ?").bind(Math.floor(now / HOUR_MS) - 24),
    // Daily-claim rows past a week, finished hands past 30 days (their
    // ledger rows stay: the ledger is the record).
    env.DB.prepare("DELETE FROM coin_claims WHERE day < ?").bind(dayOf(now) - 7),
    env.DB.prepare("DELETE FROM coin_hands WHERE settles = 1 AND created_at < ?").bind(now - 30 * 24 * HOUR_MS),
    // The tables' daily counts and the salts of their address keys, past a
    // day: an old address key can then never be matched to an address.
    env.DB.prepare("DELETE FROM table_hands WHERE day < ?").bind(dayOf(now) - 1),
    env.DB.prepare("DELETE FROM table_writes WHERE day < ?").bind(utcDayOf(now) - 1),
    env.DB.prepare("DELETE FROM table_holds WHERE at < ?").bind(now - TABLE_LIMITS.holdLastsMs),
    env.DB.prepare("DELETE FROM hand_points WHERE at < ?").bind(now - HAND_POINTS_KEPT_MS),
    env.DB.prepare("DELETE FROM meta WHERE key LIKE 'tables_salt:%' AND CAST(substr(key, 13) AS INTEGER) < ?").bind(dayOf(now) - 1),
  ]);
}

export default {
  fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return handle(req, env, Date.now(), { waitUntil: (work) => ctx.waitUntil(work) });
  },
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(cleanUp(env, Date.now()));
  },
} satisfies ExportedHandler<Env>;
