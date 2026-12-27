import type { Env } from "../index";
import { googleLinked, isRevoked } from "../auth/api";
import { ARENA_ROUND_TICKS, ARENA_SEATS, ARENA_TICK_MS, DAY_MS } from "../gen/proto";
import { admittedAddresses, giveBack, heldAddresses, holdRound, tableBudgets, tallyRows } from "../limits/api";
import { arenaPoints, bank, CREDIT_LASTS_MS } from "../runs/api";
import { newId } from "../shared/crypto";
import { utcDayOf } from "../shared/time";

/** The games that have a game service: the seats of each, and the rule that gives each seat its points from a round's places, in the platform's own code (docs/game-services.md, "What a game registers"). */
export const SERVICES: Record<string, { seats: number; points: (places: number[], own: boolean[]) => number[] }> = {
  bomb_factory: { seats: ARENA_SEATS, points: arenaPoints },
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

/** What `open` answers: the round is open (now, or by an earlier `open` with this key, room and seats while that round is not settled), the day has no room, or the seats to close first: those whose key is revoked or who, as a guest, were not admitted today (`revoked`: the seat must be admitted again), or whose account, or as a guest whose address, has no room in its share of the day. */
export type Opened = { answer: "ok" | "daily_limit" | "bad_request" } | { answer: "revoked" | "daily_hands"; seats: string[] };

/**
 * `open`: a game service opens a round (docs/game-services.md). `seats` is
 * every seat of the round in seat order: a person, or null for a bot. A
 * read through `auth` says which people are linked to Google; the others
 * are guests, and each guest's address key holds a share too, once a
 * round. That key is the platform's own record of the guest's admit on
 * this UTC day (`admittedAddresses`), never the `address` the room sends;
 * a guest with no such record is answered as a revoked key is, and nothing
 * is written. Then one D1 batch: the round's hold on the day's meter, its row
 * (with that layout) and each share are written together, only when the
 * day and every share have room (for its requests, its awake time, and one
 * more round opened) and no person's key is revoked; otherwise nothing is. `game` is the id the call's binding carries, never the
 * caller's word. `mint` makes the hold's reference.
 */
export async function open(env: Env, game: string, body: Record<string, unknown>, now: number, mint: () => string = newId): Promise<Opened> {
  const registered = Object.hasOwn(SERVICES, game) ? SERVICES[game] : null;
  const layout = Array.isArray(body.seats) ? (body.seats as (Record<string, unknown> | null)[]) : [];
  const seats = layout.filter((s) => s !== null);
  const accounts = registered && layout.length <= registered.seats && seats.every((s) => s && typeof s === "object") ? accountsOf(seats.map((s) => s.account), registered.seats) : null;
  if (!accounts || accounts.length === 0 || !text(body.room, ROOM) || !text(body.round, ROUND) || !seats.every((s) => text(s.key, KEY_HASH) && (s.address === null || text(s.address, ADDRESS_HASH)))) {
    return { answer: "bad_request" };
  }
  const keys = seats.map((s) => s.key as string);
  const [ref, list] = [mint(), JSON.stringify(layout.map((s) => (s === null ? null : s.account)))];
  const [linked, admitted] = [await googleLinked(env.DB, accounts), await admittedAddresses(env.DB, accounts, now)];
  const guests = accounts.map((a) => (linked.has(a) ? null : (admitted.get(a) ?? null)));
  const stale = accounts.filter((a, i) => !linked.has(a) && guests[i] === null);
  const meter = holdRound(env.DB, {
    now,
    ref,
    accounts,
    addresses: [...new Set(guests.filter((a) => a !== null))],
    budgets: tableBudgets(env),
    when: {
      sql: `? = 0 AND NOT EXISTS (SELECT 1 FROM service_rounds WHERE game = ? AND round = ?) AND (SELECT COUNT(*) FROM device_keys WHERE ${seats.map(() => "(hash = ? AND account_id = ?)").join(" OR ")}) = ?`,
      binds: [stale.length, game, body.round, ...seats.flatMap((s, i) => [keys[i], accounts[i]]), seats.length],
    },
  });
  const results = await env.DB.batch<Record<string, string>>([
    ...meter.statements,
    env.DB.prepare("INSERT INTO service_rounds (game, round, room, seats, opened_at, hold) SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM arena_holds WHERE ref = ?)").bind(game, body.round, body.room, list, now, ref, ref),
    env.DB.prepare("SELECT room, seats, settled_at FROM service_rounds WHERE game = ? AND round = ?").bind(game, body.round),
    env.DB.prepare(`SELECT hash, account_id FROM device_keys WHERE hash IN (${keys.map(() => "?").join(", ")})`).bind(...keys),
    meter.full,
  ]);
  const [stored, live, full] = results.slice(-3).map((r) => r.results);
  if (stored.length > 0) return { answer: stored[0].room === body.room && stored[0].seats === list && stored[0].settled_at === null ? "ok" : "bad_request" };
  const gone = accounts.filter((a, i) => stale.includes(a) || !live.some((k) => k.hash === keys[i] && k.account_id === a));
  if (gone.length > 0) return { answer: "revoked", seats: gone };
  const over = accounts.filter((a, i) => full.some((f) => f.key === `arena:${a}` || f.key === `arena:ip:${guests[i]}`));
  return over.length > 0 ? { answer: "daily_hands", seats: over } : { answer: "daily_limit" };
}

/** What `result` answers: what each account banked, by the round's one outcome, or why it banks nothing, for good. */
export type Settled = { answer: "ok"; banked: Record<string, number> } | { answer: "unknown_round" | "too_old" | "bad_result" | "bad_request" };

/**
 * `result`: a game service reports how a round it opened ended
 * (docs/game-services.md). `ranks` holds every seat of the round as `open`
 * laid it out: a person's account, place and `own`, and a bot's place
 * alone. Or it is an empty array, "an empty result": the round was opened
 * and never began. Of an empty result only the room is held to the round;
 * with no `ranks`, or one that is not an array, the call is refused. The
 * first copy that fits the round claims its outcome
 * (`service_rounds.ranks`, `[]` for an empty result); every copy, racing
 * or later, then banks that one outcome, never its own. The points come
 * from the places by the game's registered rule and are banked by `bank()`
 * in its one batch, under the key `game:round`; an empty outcome has no
 * places, so the rule is not asked and `bank()` is not called. Then the
 * hold's address keys are read, and in a batch of its own the round's hold
 * gives back what the round did not use (`giveBack`): requests by
 * `used.requests`, which may also raise the day's count to twice the hold;
 * awake time by the platform's own clock, never the room's word; an empty
 * result is charged as any result is at that instant. The round is then
 * marked settled. A fault in that read or that batch still answers `ok`
 * for an outcome with places, and the hold stays counted; for an empty
 * outcome the fault is thrown again, so the room gets no answer and sends
 * the result again. A settled round, or one banked, is answered with what
 * it banked, and nothing is written.
 */
export async function result(env: Env, game: string, body: Record<string, unknown>, now: number): Promise<Settled> {
  const registered = Object.hasOwn(SERVICES, game) ? SERVICES[game] : null;
  const ranks = Array.isArray(body.ranks) ? (body.ranks as Record<string, unknown>[]) : null;
  const shaped =
    registered !== null &&
    ranks !== null &&
    ranks.length <= registered.seats &&
    ranks.every((r) => r && typeof r === "object" && Number.isInteger(r.place) && (r.place as number) >= 1 && (r.place as number) <= registered.seats && (r.account === undefined ? r.own === undefined : text(r.account, ACCOUNT) && typeof r.own === "boolean"));
  const people = ranks && shaped ? ranks.flatMap((r) => (r.account === undefined ? [] : [r.account as string])) : [];
  if (!registered || !ranks || !shaped || !text(body.room, ROOM) || !text(body.round, ROUND) || new Set(people).size !== people.length) return { answer: "bad_request" };
  const key = `${game}:${body.round}`;
  const [rounds, credits] = await env.DB.batch<Record<string, string | number | null>>([
    env.DB.prepare("SELECT room, seats, opened_at, hold, settled_at FROM service_rounds WHERE game = ? AND round = ?").bind(game, body.round),
    env.DB.prepare("SELECT account_id, points FROM hand_points WHERE hand = ?").bind(key),
  ]);
  const round = rounds.results[0] as { room: string; seats: string; opened_at: number; hold: string; settled_at: number | null } | undefined;
  if (!round) return { answer: "unknown_round" };
  const before = credits.results as { account_id: string; points: number }[];
  const old = now - round.opened_at > CREDIT_LASTS_MS;
  if (round.settled_at !== null || (old && before.length > 0)) return { answer: "ok", banked: Object.fromEntries(before.map((r) => [r.account_id, r.points])) };
  if (old) return { answer: "too_old" };
  const layout = JSON.parse(round.seats) as (string | null)[];
  const places = ranks.map((r) => r.place as number);
  if (round.room !== body.room || (ranks.length > 0 && ranks.length !== layout.length) || !ranks.every((r, seat) => (r.account ?? null) === layout[seat]) || !places.every((p) => p === 1 + places.filter((q) => q < p).length)) {
    return { answer: "bad_result" };
  }
  const told = JSON.stringify(ranks.map((r) => (r.account === undefined ? { place: r.place } : { account: r.account, place: r.place, own: r.own })));
  const [, claimed] = await env.DB.batch<{ ranks: string }>([
    env.DB.prepare("UPDATE service_rounds SET ranks = ? WHERE game = ? AND round = ? AND ranks IS NULL").bind(told, game, body.round),
    env.DB.prepare("SELECT ranks FROM service_rounds WHERE game = ? AND round = ?").bind(game, body.round),
  ]);
  const outcome = JSON.parse(claimed.results[0].ranks) as { account?: string; place: number; own?: boolean }[];
  const unseated = Array.from({ length: registered.seats - outcome.length }, () => 0);
  const earned = outcome.length === 0 ? [] : registered.points([...outcome.map((r) => r.place), ...unseated], [...outcome.map((r) => r.own === true), ...unseated.map(() => false)]);
  const seats = outcome.flatMap((r, seat) => (r.account !== undefined && earned[seat] > 0 ? [{ seat, account: r.account, earned: earned[seat] }] : []));
  const banked = before.length > 0 || seats.length === 0 ? new Map(before.map((r) => [r.account_id, r.points])) : (await bank(env.DB, [{ key, game, at: round.opened_at, seats }], now)).get(key)!;
  const reported = body.used && typeof body.used === "object" ? (body.used as Record<string, unknown>).requests : undefined;
  const used = typeof reported === "number" && Number.isFinite(reported) ? reported : null;
  const elapsedMs = Math.max(0, now - round.opened_at);
  const ticks = Math.min(ARENA_ROUND_TICKS, Math.floor(elapsedMs / ARENA_TICK_MS));
  try {
    const back = giveBack(env.DB, { ref: round.hold, accounts: layout.filter((a) => a !== null), addresses: await heldAddresses(env.DB, round.hold), used, ticks, elapsedMs });
    await env.DB.batch([
      ...back.statements,
      env.DB.prepare("UPDATE service_rounds SET settled_at = ? WHERE game = ? AND round = ? AND settled_at IS NULL").bind(now, game, body.round),
      tallyRows(env.DB, utcDayOf(now), back.rows + 3, true, "arena_rows"),
    ]);
  } catch (e) {
    if (outcome.length === 0) throw e;
    console.error("a round's give-back failed; its hold stays counted", e instanceof Error ? e.message : String(e));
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
