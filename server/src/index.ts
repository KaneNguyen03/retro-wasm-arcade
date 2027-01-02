// The Neon Arcade API: accounts without sign-up, server-recorded points and
// a weekly leaderboard, on Cloudflare Workers (free plan) with D1.
// docs/backend.md describes the API, the data model, the caps and the deploy.

import { ARENA_ROOMS_PATH, ARENA_SOCKET_END, RUN_FINISH_PATH } from "./gen/proto";
import type { KeySource } from "./auth/api";
import { createAccount, googleKeys, googleLink, googleNonce, keyOf, newRecovery, profile, recover, requireAccount, setNickname, signOut } from "./auth/api";
import { invalidate, leaderboard } from "./board/api";
import { claimDaily, CoinError, coinSummary, cleanupCoins, refundStaleHands } from "./coins/api";
import { cleanupRuns, finishRun, startRun } from "./runs/api";
import { cleanupHolds, cleanupLimits, dailyLimitOf, limitIp, limitReads, quotaResetAt } from "./limits/api";
import { arenaRooms, arenaSocket, cleanupRounds } from "./services/api";
import { LIMITS } from "./shared/config";
import { dailyLimitReached, HttpError, json, jsonBody } from "./shared/http";
import { tables, tableSocket } from "./tables/api";

// The Durable Objects of the online tables (docs/online-tables.md).
export { CardTable, TableLobby } from "./tables/api";
export { ArenaCalls } from "./services/api";
export { LIMITS } from "./shared/config";
export { clientIp, ipv6Prefix64 } from "./shared/http";
export { tableAddress } from "./limits/api";

export interface Env {
  DB: D1Database;
  ALLOWED_ORIGINS?: string;
  /** The OAuth client id for Google sign-in (not a secret); empty turns it off. */
  GOOGLE_CLIENT_ID?: string;
  /** "true" in development only (`wrangler dev --var ALLOW_LOCALHOST:true`,
   *  the tests): also allow http://localhost and http://127.0.0.1 origins. */
  ALLOW_LOCALHOST?: string;
  /** One Durable Object per online card table (tables/table.ts). */
  TABLES: DurableObjectNamespace<import("./tables/api").CardTable>;
  /** The quick-join lobby for public tables (tables/lobby.ts). */
  LOBBY: DurableObjectNamespace<import("./tables/api").TableLobby>;
  /** "on": tables hold and settle coin stakes. Anything else: practice tables, no coins move. */
  TABLE_STAKES?: string;
  /** "on": a Tiến lên hand's people bank its weekly points (runs/points.ts). Anything else: online hands earn none. */
  TABLE_POINTS?: string;
  /** "on": friends open private rooms of the property board game. Anything else: no route, room or message of it answers, and rooms still open close. */
  TABLE_BOARD?: string;
  /** "on": friends open private rooms of the games for two (`DUELS` in tables/config.ts). Anything else: as with `TABLE_BOARD`. */
  TABLE_DUEL?: string;
  /** Development only (the online check's `wrangler dev`; read only with ALLOW_LOCALHOST "true"): ends a board game after fewer storage writes than `TABLE_LIMITS.boardWritesMost`, never more. Production and the PoC never set it (`scripts/guardrails.sh`). */
  BOARD_WRITES_MOST?: string;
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
  /** The Durable Object requests the bomb arena's rounds may hold and use in a UTC day, when not TABLE_LIMITS.arenaRequestsDay (see tableBudgets). */
  ARENA_REQUESTS_DAY?: string;
  /** The milliseconds the bomb arena's rounds may keep rooms awake in a UTC day, when not TABLE_LIMITS.arenaAwakeMsDay (see tableBudgets). */
  ARENA_AWAKE_MS_DAY?: string;
  /** The bomb arena's rooms, in the game service's own Worker (`services/arena`, bound by `script_name`). A deployment without this binding has no arena: its routes answer `arena_off`. */
  ARENA_ROOMS?: DurableObjectNamespace;
  /** The Durable Object requests the bomb arena may cost outside its rounds in a UTC day, when not TABLE_LIMITS.arenaOutsideDay (see tableBudgets). */
  ARENA_OUTSIDE_DAY?: string;
  /** The D1 rows the bomb arena's rounds may write in a UTC day, when not TABLE_LIMITS.arenaD1RowsDay (see tableBudgets). */
  ARENA_D1_ROWS_DAY?: string;
  /** The rounds the bomb arena may open in a UTC day, when not TABLE_LIMITS.arenaOpensDay (see tableBudgets). */
  ARENA_OPENS_DAY?: string;
  /** Each account's, and each guest address's, share of the rounds the bomb arena may open in a UTC day, when not TABLE_LIMITS.arenaOpensPerKeyDay (see tableBudgets). */
  ARENA_OPENS_KEY_DAY?: string;
  /** Each guest account's, each Google-linked account's and each guest address's share of the tables' requests in a Vietnam day, when not TABLE_LIMITS' (the PoC's smaller ones; see tableBudgets). */
  TABLE_REQUESTS_GUEST_DAY?: string;
  TABLE_REQUESTS_SIGNED_IN_DAY?: string;
  TABLE_REQUESTS_ADDRESS_DAY?: string;
}

/** What `handle` may be given instead of the real thing, in tests. */
export interface Deps {
  googleKeys?: KeySource;
  /** Keeps work that other requests share running after the request that started it ends (`ExecutionContext.waitUntil`). */
  waitUntil?: (work: Promise<unknown>) => void;
}

// --- Responses -------------------------------------------------------------

function dailyLimitAnswer(e: HttpError, now: number): Response {
  const resetsAt = quotaResetAt(now);
  const res = json({ error: e.code, message: e.message, resetsAt }, 503);
  res.headers.set("retry-after", String(Math.max(1, Math.ceil((resetsAt - now) / 1000))));
  return res;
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

// --- Routing -------------------------------------------------------------------

export async function handle(req: Request, env: Env, now: number, deps: Deps = {}): Promise<Response> {
  const origin = req.headers.get("origin");
  if (origin && !allowedOrigin(origin, env)) {
    return json({ error: "origin_not_allowed" }, 403);
  }
  if (req.method === "OPTIONS") {
    return withCors(new Response(null, { status: 204 }), origin, env);
  }
  // A table's WebSocket goes straight to its Durable Object, untouched (a
  // 101 answer's headers cannot be changed). The origin was checked above;
  // the one-use ticket in the URL is the authentication.
  const socket = /^\/v1\/tables\/([A-Za-z0-9_-]{1,40})\/socket$/.exec(new URL(req.url).pathname);
  if (socket && req.method === "GET") {
    return tableSocket(req, env, socket[1], (r) => withCors(r, origin, env));
  }
  const room = new URL(req.url).pathname;
  if (req.method === "GET" && room.startsWith(`${ARENA_ROOMS_PATH}/`) && room.endsWith(ARENA_SOCKET_END)) {
    return arenaSocket(req, env, room.slice(ARENA_ROOMS_PATH.length + 1, -ARENA_SOCKET_END.length), now, (r) => withCors(r, origin, env));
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
  if ((path === "/v1/arena" || path.startsWith("/v1/arena/")) && !env.ARENA_ROOMS) {
    throw new HttpError(503, "arena_off", "the bomb arena is not switched on");
  }
  const input = await jsonBody(req);
  const key = keyOf(input);
  if (m === "GET" && path === "/v1/health") {
    return json({ ok: true });
  }
  if (m === "POST" && path === "/v1/accounts") {
    return createAccount(env, req, now);
  }
  if (m === "POST" && path === "/v1/recover") {
    return recover(env, req, input, now);
  }
  if (m === "POST" && path === "/v1/me") {
    limitReads(req, now);
    return json(await profile(env, await requireAccount(env, key), now));
  }
  if (m === "POST" && path === "/v1/me/nickname") {
    return setNickname(env, req, key, input, now, invalidate);
  }
  if (m === "POST" && path === "/v1/me/recovery") {
    return newRecovery(env, req, key, now);
  }
  if (m === "POST" && path === "/v1/google/nonce") {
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
  if (m === "POST" && path === "/v1/coins") {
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
  if (m === "POST" && path === RUN_FINISH_PATH) {
    return finishRun(env, req, key, input.ticket, input, now);
  }
  if (m === "POST" && path === "/v1/leaderboard") {
    return leaderboard(env, req, key, now, deps);
  }
  if (m === "POST" && path.startsWith("/v1/tables/")) {
    return tables(env, req, key, input, path, now);
  }
  if (m === "POST" && env.ARENA_ROOMS && path.startsWith("/v1/arena/")) {
    return arenaRooms(env, env.ARENA_ROOMS, req, key, input, path, now);
  }
  throw new HttpError(404, "not_found");
}

/** Daily clean-up: stale table stakes, spent tickets, old rate-limit windows. */
export async function cleanUp(env: Env, now: number): Promise<void> {
  // Stakes of hands that never finished go back to their players.
  await refundStaleHands(env.DB, now);
  await env.DB.batch([...cleanupRuns(env.DB, now), ...cleanupLimits(env.DB, now), ...cleanupCoins(env.DB, now)]);
  await env.DB.batch([...cleanupHolds(env.DB, now), cleanupRounds(env.DB, now)]);
}

export default {
  fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return handle(req, env, Date.now(), { waitUntil: (work) => ctx.waitUntil(work) });
  },
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(cleanUp(env, Date.now()));
  },
} satisfies ExportedHandler<Env>;
