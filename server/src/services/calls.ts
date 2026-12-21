import type { Env } from "../index";
import { isRevoked } from "../auth/api";
import { ARENA_SEATS, DAY_MS } from "../gen/proto";
import { holdRound, tableBudgets } from "../limits/api";
import { newId } from "../shared/crypto";

/** The games that have a game service, and the seats of each (docs/game-services.md, "What a game registers"). */
export const SERVICES: Record<string, { seats: number }> = { bomb_factory: { seats: ARENA_SEATS } };

/** A round's row is kept this long: as long as a result for it may still come, and a day (`runs/points.ts`, `HAND_POINTS_KEPT_MS`). */
export const ROUND_KEPT_MS = 8 * DAY_MS;

const ROUND = /^[A-Za-z0-9_-]{16,32}$/;
const ROOM = /^[A-Za-z0-9_-]{1,40}$/;
const ACCOUNT = /^[A-Za-z0-9_-]{22}$/;
const KEY_HASH = /^[0-9a-f]{64}$/;
const ADDRESS_HASH = /^[0-9a-f]{32}$/;

const text = (x: unknown, shape: RegExp): x is string => typeof x === "string" && shape.test(x);

function accountsOf(x: unknown, seats: number): string[] | null {
  if (!Array.isArray(x) || x.length > seats || !x.every((a) => text(a, ACCOUNT)) || new Set(x).size !== x.length) return null;
  return x as string[];
}

/** What `open` answers: the round is open (now, or by an earlier `open` with this key, room and seats), the day has no room, or the seats to close first: those whose key is revoked, or whose account has no room in its share of the day. */
export type Opened = { answer: "ok" | "daily_limit" | "bad_request" } | { answer: "revoked" | "daily_hands"; seats: string[] };

/**
 * `open`: a game service opens a round (docs/game-services.md). One D1
 * batch: the round's hold on the day's meter, its row and each person's
 * share are written together, only when the day and every share have room
 * and no seat's key is revoked; otherwise nothing is. `game` is the id the
 * call's binding carries, never the caller's word. `mint` makes the hold's
 * reference.
 */
export async function open(env: Env, game: string, body: Record<string, unknown>, now: number, mint: () => string = newId): Promise<Opened> {
  const registered = Object.hasOwn(SERVICES, game) ? SERVICES[game] : null;
  const seats = Array.isArray(body.seats) ? (body.seats as Record<string, unknown>[]) : [];
  const accounts = registered && seats.every((s) => s && typeof s === "object") ? accountsOf(seats.map((s) => s.account), registered.seats) : null;
  if (!accounts || accounts.length === 0 || !text(body.room, ROOM) || !text(body.round, ROUND) || !seats.every((s) => text(s.key, KEY_HASH) && text(s.address, ADDRESS_HASH))) {
    return { answer: "bad_request" };
  }
  const keys = seats.map((s) => s.key as string);
  const [ref, list] = [mint(), JSON.stringify(accounts)];
  const meter = holdRound(env.DB, {
    now,
    ref,
    accounts,
    budgets: tableBudgets(env),
    when: {
      sql: `NOT EXISTS (SELECT 1 FROM service_rounds WHERE game = ? AND round = ?) AND (SELECT COUNT(*) FROM device_keys WHERE ${seats.map(() => "(hash = ? AND account_id = ?)").join(" OR ")}) = ?`,
      binds: [game, body.round, ...seats.flatMap((s, i) => [keys[i], accounts[i]]), seats.length],
    },
  });
  const results = await env.DB.batch<Record<string, string>>([
    ...meter.statements,
    env.DB.prepare("INSERT INTO service_rounds (game, round, room, seats, opened_at, hold) SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM arena_holds WHERE ref = ?)").bind(game, body.round, body.room, list, now, ref, ref),
    env.DB.prepare("SELECT room, seats FROM service_rounds WHERE game = ? AND round = ?").bind(game, body.round),
    env.DB.prepare(`SELECT hash, account_id FROM device_keys WHERE hash IN (${keys.map(() => "?").join(", ")})`).bind(...keys),
    meter.full,
  ]);
  const [stored, live, full] = results.slice(-3).map((r) => r.results);
  if (stored.length > 0) return { answer: stored[0].room === body.room && stored[0].seats === list ? "ok" : "bad_request" };
  const gone = accounts.filter((a, i) => !live.some((k) => k.hash === keys[i] && k.account_id === a));
  if (gone.length > 0) return { answer: "revoked", seats: gone };
  const over = accounts.filter((a) => full.some((f) => f.key === `arena:${a}`));
  return over.length > 0 ? { answer: "daily_hands", seats: over } : { answer: "daily_limit" };
}

/**
 * `seats`: who sits in a game service's room now, passed to the one lobby
 * object as a private table's report, so the cap of two tables and two
 * hosted rooms an account is counted there for every game.
 */
export async function seats(env: Env, game: string, body: Record<string, unknown>): Promise<{ answer: "ok" | "bad_request" }> {
  const registered = Object.hasOwn(SERVICES, game) ? SERVICES[game] : null;
  const accounts = registered ? accountsOf(body.accounts, registered.seats) : null;
  const host = body.host ?? null;
  if (!accounts || !text(body.room, ROOM) || (host !== null && !(text(host, ACCOUNT) && accounts.includes(host))) || (body.closed !== undefined && typeof body.closed !== "boolean")) {
    return { answer: "bad_request" };
  }
  const report = { kind: "private", room: "standard", table: `${game}:${body.room}`, accounts, host, closed: body.closed === true };
  const res = await env.LOBBY.get(env.LOBBY.idFromName("lobby")).fetch("https://lobby/report", { method: "POST", body: JSON.stringify(report) });
  if (!res.ok) throw new Error(`the lobby answered ${res.status}`);
  return { answer: "ok" };
}

/** `revoked`: whether the device key of this hash is no longer good. Reads only. */
export async function revoked(env: Env, game: string, body: Record<string, unknown>): Promise<{ answer: "ok"; revoked: boolean } | { answer: "bad_request" }> {
  if (!Object.hasOwn(SERVICES, game) || !text(body.key, KEY_HASH)) return { answer: "bad_request" };
  return { answer: "ok", revoked: (await isRevoked(env.DB, [body.key])).size > 0 };
}

/** The daily clean-up of the rounds whose result can no longer come. */
export function cleanupRounds(db: D1Database, now: number): D1PreparedStatement {
  return db.prepare("DELETE FROM service_rounds WHERE opened_at < ?").bind(now - ROUND_KEPT_MS);
}
