import { ARENA_HASH_EVERY, ARENA_ROUND_AWAKE_MS, ARENA_ROUND_OTHER_REQUESTS, ARENA_SEAT_MESSAGES, DAY_MS } from "../gen/proto";
import type { Env } from "../index";
import { utcDayOf } from "../shared/time";
import { TABLE_LIMITS } from "./budgets";
import { addressKey, shareWindow } from "./tables";

const counter = (column: string) => `${column} = CASE WHEN window_start = excluded.window_start THEN ${column} + excluded.${column} WHEN window_start < excluded.window_start THEN excluded.${column} ELSE ${column} END`;
const SHARE_UPSERT = `ON CONFLICT(key) DO UPDATE SET ${counter("count")}, ${counter("awake_ms")}, ${counter("opens")}, window_start = MAX(window_start, excluded.window_start)`;

/** What a bomb arena round opened with `seats` people holds of the day's meter: each seat's cap on messages and the round's other requests, and the longest a round keeps its room awake. */
export function roundHold(seats: number): { requests: number; awakeMs: number } {
  return { requests: seats * ARENA_SEAT_MESSAGES + ARENA_ROUND_OTHER_REQUESTS, awakeMs: ARENA_ROUND_AWAKE_MS };
}

/** The D1 rows `open`'s batch writes for a round of `seats` people with guests at `addresses` address keys, as D1 counts them: the day's row, the hold, the round and its index by the hold, each person's share and each address's. */
export function openRows(seats: number, addresses: number): number {
  return seats + addresses + 4;
}

/**
 * A round's hold on the bomb arena's meter, for `open`'s one batch: the
 * day's row takes the round's most (`roundHold`) and the batch's rows only
 * when the day has room for them (`budgets.arenaRequests`,
 * `budgets.arenaAwakeMs`, and the arena's own row line `budgets.arenaD1Rows`,
 * never the card tables') and has opened fewer rounds
 * than `budgets.arenaOpens`, the round can end
 * before the UTC day does (its most is the day's own), each of `accounts`
 * and each of `addresses` (the address keys of the round's guests, each
 * once) has room for it in both counters of its share, requests and awake
 * time (`TABLE_LIMITS.arenaRequestsPerAccountDay` and its three
 * neighbours), and has opened fewer rounds than `budgets.arenaOpensKey`
 * (a key with no share yet has opened none, so a cap of 0 there stops the
 * day instead), and the caller's own condition `when` holds. Then the hold
 * `ref` is written with the addresses it charged, the day counts one more
 * round opened, and each share takes the round's whole hold and counts
 * the round. No give-back takes a round opened off a count. `ref` must be
 * new: the statements after the first two act only when it is there.
 * `full` lists the shares with no room.
 */
export function holdRound(
  db: D1Database,
  o: { now: number; ref: string; accounts: string[]; addresses: string[]; budgets: { arenaRequests: number; arenaAwakeMs: number; arenaOpens: number; arenaOpensKey: number; arenaD1Rows: number }; when: { sql: string; binds: (string | number)[] } },
): { statements: D1PreparedStatement[]; full: D1PreparedStatement } {
  const { requests, awakeMs } = roundHold(o.accounts.length);
  const [day, window, rows] = [utcDayOf(o.now), shareWindow(o.now), openRows(o.accounts.length, o.addresses.length)];
  const opens = o.budgets.arenaOpensKey > 0 ? o.budgets.arenaOpens : 0;
  const groups = [
    { keys: o.accounts.map((a) => `arena:${a}`), requests: TABLE_LIMITS.arenaRequestsPerAccountDay, awakeMs: TABLE_LIMITS.arenaAwakeMsPerAccountDay },
    { keys: o.addresses.map((a) => `arena:ip:${a}`), requests: TABLE_LIMITS.arenaRequestsPerAddressDay, awakeMs: TABLE_LIMITS.arenaAwakeMsPerAddressDay },
  ].filter((g) => g.keys.length > 0);
  const full = `SELECT key FROM rate_limits WHERE window_start = ? AND (${groups.map((g) => `(key IN (${g.keys.map(() => "?").join(", ")}) AND (count + ? > ? OR awake_ms + ? > ? OR opens >= ?))`).join(" OR ")})`;
  const fullBinds = [window, ...groups.flatMap((g) => [...g.keys, requests, g.requests, awakeMs, g.awakeMs, o.budgets.arenaOpensKey])];
  return {
    statements: [
      db.prepare("INSERT OR IGNORE INTO table_writes (day, writes, hands, arena_rows) VALUES (?, 0, 0, 1)").bind(day),
      db
        .prepare(
          `UPDATE table_writes SET arena_requests = arena_requests + ?, arena_ms = arena_ms + ?, arena_opens = arena_opens + 1, arena_rows = arena_rows + ? WHERE day = ? AND arena_requests + ? <= ? AND arena_ms + ? <= ? AND arena_opens < ? AND arena_rows + ? <= ? AND ? < ? AND NOT EXISTS (${full}) AND ${o.when.sql}`,
        )
        .bind(requests, awakeMs, rows, day, requests, o.budgets.arenaRequests, awakeMs, o.budgets.arenaAwakeMs, opens, rows, o.budgets.arenaD1Rows, o.now + awakeMs, (day + 1) * DAY_MS, ...fullBinds, ...o.when.binds),
      db.prepare("INSERT INTO arena_holds (ref, day, requests, awake_ms, seats, addresses) SELECT ?, ?, ?, ?, ?, ? WHERE changes() > 0").bind(o.ref, day, requests, awakeMs, o.accounts.length, JSON.stringify(o.addresses)),
      ...groups.flatMap((g) => g.keys).map((key) =>
        db
          .prepare(
            `INSERT INTO rate_limits (key, window_start, count, awake_ms, opens) SELECT ?, ?, ?, ?, 1 WHERE EXISTS (SELECT 1 FROM arena_holds WHERE ref = ?) ${SHARE_UPSERT}`,
          )
          .bind(key, window, requests, awakeMs, o.ref),
      ),
    ],
    full: db.prepare(full).bind(...fullBinds),
  };
}

/** The address keys a hold charged, for its give-back: none once the hold is gone, or the daily clean-up has emptied them. Reads only. */
export async function heldAddresses(db: D1Database, ref: string): Promise<string[]> {
  const hold = await db.prepare("SELECT addresses FROM arena_holds WHERE ref = ?").bind(ref).first<{ addresses: string }>();
  return hold ? (JSON.parse(hold.addresses) as string[]) : [];
}

/**
 * The give-back of a round's hold, for a batch of its own after the round's
 * credit, so that no fault here undoes or blocks points. The day the hold
 * was counted on (`arena_holds.day`, whatever the day is now) and the share
 * of each of `accounts` and `addresses` lose what the round did not use,
 * and the hold goes.
 * Requests: `used` is the room's own count, or null when it sent none. It
 * is charged as a whole number, no lower than the floor (each seat's hash
 * reports over `ticks`, and the round's other requests), no higher than
 * `TABLE_LIMITS.arenaChargeMost` holds, and as the hold itself when null.
 * A charge above the hold lands on the day's row alone: a share gets back
 * what was unused, or nothing, and never ends above what `open` put on it.
 * Awake time: the round is charged `elapsedMs`, the time from its `open`
 * to this `result` by the platform's own clock, and
 * `TABLE_LIMITS.arenaAwakeUnseenMs`, at most the hold; the rest goes back
 * to the day and to each share.
 * Every statement acts only while the hold is there, so it happens once:
 * each reads the hold's day from it, and the hold goes last.
 * `rows`: the D1 rows the statements write at most, for the caller's tally
 * on the arena's own line (`tallyRows` with `arena_rows`: the day's row,
 * each share, the hold).
 */
export function giveBack(db: D1Database, o: { ref: string; accounts: string[]; addresses: string[]; used: number | null; ticks: number; elapsedMs: number }): { statements: D1PreparedStatement[]; rows: number } {
  const unused = "(SELECT requests - MIN(requests * ?5, MAX(seats * ?2 + ?3, COALESCE(CAST(?4 AS INTEGER) + (?4 > CAST(?4 AS INTEGER)), requests))) FROM arena_holds WHERE ref = ?1)";
  const rested = "(SELECT awake_ms - MIN(awake_ms, ?6 + ?7) FROM arena_holds WHERE ref = ?1)";
  const day = "(SELECT day FROM arena_holds WHERE ref = ?1)";
  const binds = [o.ref, Math.floor(o.ticks / ARENA_HASH_EVERY), ARENA_ROUND_OTHER_REQUESTS, o.used, TABLE_LIMITS.arenaChargeMost, o.elapsedMs, TABLE_LIMITS.arenaAwakeUnseenMs];
  const shares = [...o.accounts.map((a) => `arena:${a}`), ...o.addresses.map((a) => `arena:ip:${a}`)];
  return {
    statements: [
      db.prepare(`UPDATE table_writes SET arena_requests = MAX(0, arena_requests - ${unused}), arena_ms = MAX(0, arena_ms - ${rested}) WHERE day = ${day}`).bind(...binds),
      ...shares.map((key) => db.prepare(`UPDATE rate_limits SET count = MAX(0, count - MAX(0, ${unused})), awake_ms = MAX(0, awake_ms - ${rested}) WHERE key = ?8 AND window_start = ${day} * 24`).bind(...binds, key)),
      db.prepare("DELETE FROM arena_holds WHERE ref = ?").bind(o.ref),
    ],
    rows: shares.length + 2,
  };
}

/** The address key the bomb arena counts a guest by: the request's address hashed with a salt of the UTC day, the day its shares count by. The card tables' key turns at Vietnam's midnight, which would give an address two keys in one UTC day. */
export function arenaAddressKey(env: Env, req: Request, now: number): Promise<string> {
  return addressKey(env, req, `arena_salt:${utcDayOf(now)}`);
}

/**
 * A count of the arena's requests outside a round, in one batch: the UTC
 * day's row (`arena:outside`) takes `cost` only while it has room under
 * `line`, and the row of the request's address key (`arena:outside:` and
 * the key) has room under a fifth of it; then that row takes it too. An
 * admit counts `TABLE_LIMITS.arenaAdmitRequests` and a socket passed on to
 * a room `arenaSocketRequests`. Says whether both had room; when either
 * had none, nothing is written.
 */
export async function countOutside(db: D1Database, o: { cost: number; line: number; address: string; now: number }): Promise<boolean> {
  const room = "?2 <= ?5 AND NOT EXISTS (SELECT 1 FROM rate_limits WHERE key = ?4 AND window_start = ?1 AND count + ?2 > ?5)";
  const [counted] = await db.batch<{ count: number }>([
    db
      .prepare(
        `INSERT INTO rate_limits (key, window_start, count) SELECT 'arena:outside', ?1, ?2 WHERE ?2 <= ?3 AND ${room} ON CONFLICT(key) DO UPDATE SET count = CASE WHEN window_start = excluded.window_start THEN count + excluded.count ELSE excluded.count END, window_start = excluded.window_start WHERE (window_start < excluded.window_start OR (window_start = excluded.window_start AND count + excluded.count <= ?3)) AND ${room} RETURNING count`,
      )
      .bind(shareWindow(o.now), o.cost, o.line, `arena:outside:${o.address}`, Math.floor(o.line / 5)),
    db
      .prepare(
        "INSERT INTO rate_limits (key, window_start, count) SELECT ?, ?, ? WHERE changes() > 0 ON CONFLICT(key) DO UPDATE SET count = count + excluded.count",
      )
      .bind(`arena:outside:${o.address}`, shareWindow(o.now), o.cost),
  ]);
  return counted.results.length > 0;
}

/** Gives `cost` back to the UTC day's count outside a round and to the address key's part, after `countOutside` took it for a socket the room then refused. Never below 0; a count of another day is left as it is. */
export async function uncountOutside(db: D1Database, o: { cost: number; address: string; now: number }): Promise<void> {
  await db.prepare("UPDATE rate_limits SET count = MAX(0, count - ?) WHERE key IN ('arena:outside', ?) AND window_start = ?").bind(o.cost, `arena:outside:${o.address}`, shareWindow(o.now)).run();
}

/** The platform's own record of the address key a guest was admitted from on the UTC day of `now`, which `open` reads: one row an account, replaced by each admit the room took. */
export async function recordAddress(db: D1Database, account: string, address: string, now: number): Promise<void> {
  await db.prepare("INSERT INTO arena_addresses (account_id, day, address) VALUES (?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET day = excluded.day, address = excluded.address").bind(account, utcDayOf(now), address).run();
}

/** The address key each of `accounts` was admitted from, for those whose last admit as a guest was on the UTC day of `now`. Reads only. */
export async function admittedAddresses(db: D1Database, accounts: string[], now: number): Promise<Map<string, string>> {
  const rows = await db.prepare(`SELECT account_id, address FROM arena_addresses WHERE day = ? AND account_id IN (${accounts.map(() => "?").join(", ")})`).bind(utcDayOf(now), ...accounts).all<{ account_id: string; address: string }>();
  return new Map(rows.results.map((r) => [r.account_id, r.address]));
}

/** The daily clean-up of the arena's holds and addresses: a hold of an earlier UTC day forgets the address keys it charged, and one whose day's row is gone can give nothing back; the record of an admit and the salt of its address key go once their UTC day is over. */
export function cleanupHolds(db: D1Database, now: number): D1PreparedStatement[] {
  const today = utcDayOf(now);
  return [
    db.prepare("UPDATE arena_holds SET addresses = '[]' WHERE day < ? AND addresses <> '[]'").bind(today),
    db.prepare("DELETE FROM arena_holds WHERE day < ?").bind(today - 1),
    db.prepare("DELETE FROM arena_addresses WHERE day < ?").bind(today),
    db.prepare("DELETE FROM meta WHERE key LIKE 'arena_salt:%' AND CAST(substr(key, 12) AS INTEGER) < ?").bind(today),
  ];
}
