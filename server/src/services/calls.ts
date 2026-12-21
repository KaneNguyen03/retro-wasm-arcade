import type { Env } from "../index";
import { isRevoked } from "../auth/api";
import { ARENA_ROUND_TICKS, ARENA_SEATS, ARENA_TICK_MS, DAY_MS } from "../gen/proto";
import { giveBack, holdRound, tableBudgets, tallyRows } from "../limits/api";
import { arenaPoints, bank, CREDIT_LASTS_MS } from "../runs/api";
import { newId } from "../shared/crypto";
import { utcDayOf } from "../shared/time";

/** The games that have a game service: the seats of each, the rule that gives each seat its points from a round's places, and how long a tick and a round are, in the platform's own code (docs/game-services.md, "What a game registers"). */
export const SERVICES: Record<string, { seats: number; points: (places: number[], own: boolean[]) => number[]; tickMs: number; roundTicks: number }> = {
  bomb_factory: { seats: ARENA_SEATS, points: arenaPoints, tickMs: ARENA_TICK_MS, roundTicks: ARENA_ROUND_TICKS },
};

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

/** What `result` answers: what each account banked, by this result or by an earlier copy of it, or why it banks nothing, for good. */
export type Settled = { answer: "ok"; banked: Record<string, number> } | { answer: "unknown_round" | "too_old" | "bad_result" | "bad_request" };

/**
 * `result`: a game service reports how a round it opened ended
 * (docs/game-services.md). `ranks` holds every seat that played: a person's
 * account, place and `own`, and a bot's place alone. The points come from
 * the places by the game's registered rule, never from the message, and
 * are banked by `bank()` in its one batch, under the key `game:round`. The
 * round, its people and its time are the ones `open` stored. Then, in a
 * batch of its own, the round's hold on the day's meter gives back what
 * `used.requests` says the round did not take (`giveBack`), and the round
 * is marked settled; a fault there leaves the credit as it is, and the
 * next copy of the result tries it again. A round already settled, or
 * already banked, is answered with what it banked, and nothing is written.
 */
export async function result(env: Env, game: string, body: Record<string, unknown>, now: number): Promise<Settled> {
  const registered = Object.hasOwn(SERVICES, game) ? SERVICES[game] : null;
  const ranks = Array.isArray(body.ranks) ? (body.ranks as Record<string, unknown>[]) : [];
  const shaped =
    registered !== null &&
    ranks.length >= 1 &&
    ranks.length <= registered.seats &&
    ranks.every((r) => r && typeof r === "object" && Number.isInteger(r.place) && (r.place as number) >= 1 && (r.place as number) <= registered.seats && (r.account === undefined ? r.own === undefined : text(r.account, ACCOUNT) && typeof r.own === "boolean"));
  const people = shaped ? ranks.flatMap((r, seat) => (r.account === undefined ? [] : [{ seat, account: r.account as string }])) : [];
  if (!registered || !shaped || !text(body.room, ROOM) || !text(body.round, ROUND) || new Set(people.map((p) => p.account)).size !== people.length) return { answer: "bad_request" };
  const key = `${game}:${body.round}`;
  const [rounds, credits] = await env.DB.batch<Record<string, string | number | null>>([
    env.DB.prepare("SELECT room, seats, opened_at, hold, settled_at FROM service_rounds WHERE game = ? AND round = ?").bind(game, body.round),
    env.DB.prepare("SELECT account_id, points FROM hand_points WHERE hand = ?").bind(key),
  ]);
  const round = rounds.results[0] as { room: string; seats: string; opened_at: number; hold: string; settled_at: number | null } | undefined;
  if (!round) return { answer: "unknown_round" };
  if (now - round.opened_at > CREDIT_LASTS_MS) return { answer: "too_old" };
  const opened = JSON.parse(round.seats) as string[];
  const places = ranks.map((r) => r.place as number);
  if (round.room !== body.room || people.length !== opened.length || !people.every((p) => opened.includes(p.account)) || !places.every((p) => p === 1 + places.filter((q) => q < p).length)) {
    return { answer: "bad_result" };
  }
  const empty = Array.from({ length: registered.seats - ranks.length }, () => 0);
  const earned = registered.points([...places, ...empty], [...ranks.map((r) => r.own === true), ...empty.map(() => false)]);
  const seats = people.map((p) => ({ ...p, earned: earned[p.seat] })).filter((s) => s.earned > 0);
  const before = credits.results as { account_id: string; points: number }[];
  const settled = round.settled_at !== null;
  const banked =
    settled || before.length > 0 || seats.length === 0
      ? new Map(before.map((r) => [r.account_id, r.points]))
      : ((await bank(env.DB, [{ key, game, at: round.opened_at, seats }], now)).get(key) ?? new Map<string, number>());
  if (!settled) {
    const told = body.used && typeof body.used === "object" ? (body.used as Record<string, unknown>).requests : undefined;
    const used = typeof told === "number" && Number.isFinite(told) ? told : Number.MAX_SAFE_INTEGER;
    const ticks = Math.min(registered.roundTicks, Math.max(0, Math.floor((now - round.opened_at) / registered.tickMs)));
    const back = giveBack(env.DB, { ref: round.hold, accounts: opened, used, ticks });
    try {
      await env.DB.batch([
        ...back.statements,
        env.DB.prepare("UPDATE service_rounds SET settled_at = ? WHERE game = ? AND round = ? AND settled_at IS NULL").bind(now, game, body.round),
        tallyRows(env.DB, utcDayOf(now), back.rows + 2),
      ]);
    } catch (e) {
      console.error("a round's give-back failed; its hold stays counted", e instanceof Error ? e.message : String(e));
    }
  }
  return { answer: "ok", banked: Object.fromEntries(banked) };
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
