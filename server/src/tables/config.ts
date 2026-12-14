// The rooms and the clocks of the online tables, in one place.
// docs/online-tables.md says why each value.

import { PRACTICE_BLINDS, PRACTICE_CHIPS, PRACTICE_DEFAULT_POINTS, PRACTICE_POINTS, REACTIONS, ROOM_CODE_ALPHABET as CODE_ALPHABET, ROOM_CODE_LENGTH as CODE_LENGTH } from "../gen/proto";

export type RoomId = "beginner" | "standard" | "masters";

export interface RoomRules {
  /** The coin tier in ../coins/coins.ts (TIERS): the most one seat can stake. */
  coinTier: "bronze" | "silver" | "gold";
  /** Coins per unit of the rules' settlement. */
  unit: number;
  /** Coins held from each staked seat at the start of a hand: the most it can lose. */
  hold: number;
  /** Bot levels for seats a bot fills (0 easy, 1 normal, 2 hard), in the order bots sit. */
  bots: number[];
}

/** The same three rooms as offline (Beginner x1, Standard x2, Masters x3). */
export const ROOMS: Record<RoomId, RoomRules> = {
  beginner: { coinTier: "bronze", unit: 5, hold: 50, bots: [0, 1, 0] },
  standard: { coinTier: "silver", unit: 10, hold: 100, bots: [1, 2, 0] },
  masters: { coinTier: "gold", unit: 15, hold: 150, bots: [2, 2, 1] },
};

/** The card games tables run. A table's game is fixed when it opens; tables
 *  stored before Poker existed have none and are Tiến lên. */
export type GameId = "tien_len" | "poker";

export function isGame(x: unknown): x is GameId {
  return x === "tien_len" || x === "poker";
}

/** Seats at a table of each game: Tiến lên four; Poker up to six (a private
 *  room may choose 2 to 6). */
export const SEATS: Record<GameId, number> = { tien_len: 4, poker: 6 };

export interface PokerRoom {
  /** The big blind in practice chips (the small blind is half). */
  blind: number;
  /** Practice chips handed out to each seat when it sits down, and again
   *  when it runs out between hands. Never bought, never coins. */
  chips: number;
  /** Bot levels (0 easy, 1 normal), in the order bots sit. */
  bots: number[];
}

/** Poker's rooms: the same names as Tiến lên's, with bots of rising skill. */
export const POKER_ROOMS: Record<RoomId, PokerRoom> = {
  beginner: { blind: 20, chips: 1000, bots: [0, 0, 1, 0, 0] },
  standard: { blind: 20, chips: 1000, bots: [1, 0, 1, 1, 0] },
  masters: { blind: 20, chips: 1000, bots: [1, 1, 1, 1, 1] },
};

/** A Poker seat carries at most this many practice chips into the next hand
 *  (six seats then stay within the rules' 60,000 chips a table). */
export const POKER_STACK_CAP = 10_000;

export function isRoom(x: unknown): x is RoomId {
  return x === "beginner" || x === "standard" || x === "masters";
}

/** Timers, in milliseconds. */
export const CLOCK = {
  /** A connected player's time to move, by game; then a bot plays for them. */
  turn: { tien_len: 20_000, poker: 15_000 } satisfies Record<GameId, number>,
  /** A seat that timed out twice in a row, or whose player is offline, moves after this. */
  away: 1_500,
  /** A bot's pause before its move. */
  bot: 900,
  /** Auto-finish (Tiến lên): the pause, with "Về!" on the mover's screen, before the server plays a sure finish; and auto-pass: the pause, seen by all, before it passes for a person holding fewer cards than any play that could beat the table's. */
  auto: 800,
  /** A public table starts this long after its first player sits (bots fill the rest). */
  publicFill: 8_000,
  /** A private room starts when the host presses start, or after this. */
  privateFill: 180_000,
  /** A public table's results stay up until every connected player presses "play again", or this long. */
  results: 15_000,
  /** The results' wait in a private room. */
  resultsPrivate: 60_000,
  /** An offline player keeps their seat this long. */
  seatHold: 120_000,
  /** A join ticket must open its socket within this. */
  ticket: 60_000,
  /** A hand still going after this is aborted and its stakes refunded. */
  handMax: 20 * 60_000,
  /** A table stopped by a spent daily quota answers from memory until this long after the stop (never past 00:00 UTC), then the next call reads its state again. */
  limitRecheck: 10 * 60_000,
  /** A stored hand in play whose turn began longer ago than a full turn (`turn`) plus this, at the table's first call after it loads (or after a timed-out event), was cut short (an alarm runs every due turn, and a failed event tries again within 30 s): it is aborted, its stakes refunded once. */
  cutShort: 2 * 60_000,
  /** An empty table (no one seated or connected) closes after this. */
  idleClose: 10 * 60_000,
  /** A private room that cannot deal (fewer than two at the table) closes
   *  after waiting this long, so a lone host never holds it for ever. */
  lonely: 30 * 60_000,
  /** A table whose last bill failed as it closed (D1 not answering) stays
   *  open and tries again after this, then after twice as long each time,
   *  up to `closeRetryMax`. */
  closeRetry: 15 * 60_000,
  /** The longest wait between two tries to close (see `closeRetry`). */
  closeRetryMax: 6 * 60 * 60_000,
};

/** Consecutive timeouts after which a seat is "away" (a bot moves quickly for it). */
export const AWAY_AFTER = 2;

/** Bot names, by the order bots sit. Robots of our own, as offline. */
export const BOT_NAMES = ["ECHO", "VOLT", "BIT", "NOVA", "ZIP"];

/**
 * Per account at a table and 10-second window, across its sockets: 12
 * messages are handled, and an accepted move is given back once its event
 * completes. Past that, all but pings, moves and a leave (until one is
 * handled) are dropped and answered `too_fast`, not counted as refusals. The
 * socket is closed (4008) at more than 36 messages, at more than 5 refusals,
 * or as soon as a window less than a minute (`softGapWindows`) after another
 * goes past 12. At most 1,100 characters a message (a chat line of 250, every
 * one escaped in JSON).
 */
export const SOCKET_LIMITS = { messagesPer10s: 12, hardPer10s: 36, softGapWindows: 6, refusalsPer10s: 5, maxBytes: 1_100 };

/**
 * Per table: actions other than moves (play again, start, remove, leave) per
 * minute, from all its sockets together. Each may cost a storage write; this
 * caps them at 30 a minute whatever the clients do (moves are paced by the
 * turns, and by `SOCKET_LIMITS.hardPer10s`).
 */
export const TABLE_LIMITS = {
  actionsPerMinute: 30,
  /** Hands one account may be dealt in a day (Vietnam clock): about ten
   *  hours of play, and a bound on what one scripted player costs. */
  handsPerAccountDay: 150,
  /** Hands dealt to players at one address (its salted hash; IPv6 by /56)
   *  in a day: a whole school on one Wi-Fi address, or many players behind
   *  one mobile carrier address (CGNAT, common in Vietnam), have room. */
  handsPerAddressDay: 1_000,
  /** Storage writes at all tables together in a UTC day (Cloudflare's day:
   *  the free plan's limits reset at 00:00 UTC, 07:00 in Vietnam): every
   *  write a table makes, in every phase, counted on the UTC day it was
   *  made (`TableState.unbilled`, `table_writes`). A deal needs room under
   *  it for its own hand and for every hand in play (`writesPerHand` each,
   *  `table_holds`), and a join is refused when a deal would be: "the
   *  tables are full" until 07:00 in Vietnam. Past it, a table bills at
   *  every event what the event before it wrote (`TableState.near`). */
  writesAllTablesDay: 80_000,
  /** The hard stop: once a table's bill finds this many writes billed at
   *  all tables in the UTC day, the table aborts any hand in play (nothing
   *  settles, stakes go back), closes every socket with 4006 and seats
   *  nobody, and the Worker refuses comebacks, until 00:00 UTC
   *  (`TableState.stop`). The 10,000 rows left below the free plan's
   *  100,000, less the PoC's stop (3,000) on the same account, are for
   *  both lobbies (not metered yet) and for writes tables have not billed
   *  (fewer than `writesBilledEvery` each; past `writesAllTablesDay` at
   *  most an event's). */
  writesStopDay: 90_000,
  /** D1 rows the tables write in a UTC day, of D1's 100,000 for everything:
   *  each deal counts the rows of its own batch (`dealRows`), each bill
   *  the rows of its own (the bill, released holds, charges), and each bank
   *  of a Tiến lên hand's weekly points its own (`CREDIT_ROWS` per person
   *  who earned, and 1: ./points.ts). A deal needs
   *  room for its rows under this, and a join for a deal of one player.
   *  A hand of one player costs about 7 rows (12 with its weekly points),
   *  six people at six addresses about 17. Deals stop here; the hands
   *  still in play and the bills still come: a few rows a hand (typically
   *  about 3,000; more when many hands over `writesPerHand` are in play, a
   *  charge row per key each), a bill every `writesBilledEvery` writes up
   *  to `writesAllTablesDay` (about 2,000), past it one a table event (at
   *  most 10,000), and the weekly points of the Tiến lên hands in play. So
   *  at worst about 40,000, and those points. With the PoC's tables at their worst (about
   *  2,500, TABLE_D1_ROWS_DAY 1,500), that leaves about 57,000 of D1's
   *  100,000 for
   *  runs (about 12 each, their rate counters included), new accounts
   *  (5 each) and the one rate-limit row of each table join. Stake holds
   *  and settlements (TABLE_STAKES, off) are not in it. */
  d1RowsAllTablesDay: 25_000,
  /** The storage writes one counted hand stands for: a hand that costs more
   *  is charged as ceil(writes / this) hands on its players' and addresses'
   *  daily counters (both games). Also the room a deal needs under
   *  `writesAllTablesDay`. */
  writesPerHand: 80,
  /** A table adds its storage writes to `table_writes` at every deal, at
   *  the end of every hand, when it closes, and whenever this many are
   *  waiting (one, once the count passed `writesAllTablesDay`), so the
   *  count at all tables is never far behind. */
  writesBilledEvery: 40,
  /** A hand in play holds `writesPerHand` at all tables (`table_holds`)
   *  from its deal until it ends; a hold whose table never ended its hand
   *  (gone for good) stops counting after this, a little past `CLOCK.handMax`. */
  holdLastsMs: 21 * 60_000,
  /** Seat changes a private room's host may make (add, remove or change a
   *  bot) between one deal and the next: each is a storage write, and a
   *  room whose host only shuffles bots deals no hand to count, so this is
   *  what bounds them (40 writes per hand at most). */
  seatChangesPerHand: 40,
  /** Durable Object requests at all tables and the lobby in a UTC day, as
   *  the tables count and bill them (`TableState.requestUnits`, then
   *  `table_writes.requests`): every request a table serves or alarm it
   *  runs, every call to the lobby made for it or by it, and its incoming
   *  socket messages at `messagesPerRequest` to a request. Past it the
   *  Worker seats nobody new (`tables_full`); comebacks to a seat still
   *  held go on, and tables already playing deal on. The free plan's
   *  100,000 a day are the Cloudflare account's, the PoC's included. */
  requestsAllTablesDay: 80_000,
  /** The hard stop for requests: a table whose bill finds this many acts
   *  as at `writesStopDay`, and the Worker refuses comebacks. The 10,000
   *  left, less the PoC's stop (3,000), are for what no table counts (a
   *  call to a table that holds nothing; a lobby call refused before a
   *  table is asked) and for what tables have not billed or have lost. */
  requestsStopDay: 90_000,
  /** A table bills the requests it counted on their own once this many
   *  wait, and saves (only a table whose requests come without writes gets
   *  there: at most a D1 row and a storage write per this many). */
  requestsBilledEvery: 50,
  /** Incoming WebSocket messages Cloudflare bills as one request
   *  (https://developers.cloudflare.com/durable-objects/platform/pricing/). */
  messagesPerRequest: 20,
};

/** The D1 rows a deal's batch writes for a hand counted under `keys` accounts and addresses: their counters, the count at all tables and the hand's hold. */
export function dealRows(keys: number): number {
  return keys + 2;
}

/**
 * One deployment's budgets at all tables, from its TABLE_WRITES_DAY,
 * TABLE_WRITES_STOP_DAY, TABLE_D1_ROWS_DAY, TABLE_REQUESTS_DAY and
 * TABLE_REQUESTS_STOP_DAY vars (the PoC sets them small: its quota is the
 * account's). A var left out gives production's limit; one set to anything
 * but a positive whole number gives 0, so a typo stops the tables rather
 * than lift their budget; none goes above production's limit; and a line
 * never sits above its stop.
 */
export function tableBudgets(vars: { TABLE_WRITES_DAY?: string; TABLE_WRITES_STOP_DAY?: string; TABLE_D1_ROWS_DAY?: string; TABLE_REQUESTS_DAY?: string; TABLE_REQUESTS_STOP_DAY?: string }): {
  writes: number;
  stop: number;
  d1Rows: number;
  requests: number;
  requestsStop: number;
} {
  const stop = budget(vars.TABLE_WRITES_STOP_DAY, TABLE_LIMITS.writesStopDay);
  const requestsStop = budget(vars.TABLE_REQUESTS_STOP_DAY, TABLE_LIMITS.requestsStopDay);
  return {
    writes: Math.min(budget(vars.TABLE_WRITES_DAY, TABLE_LIMITS.writesAllTablesDay), stop),
    stop,
    d1Rows: budget(vars.TABLE_D1_ROWS_DAY, TABLE_LIMITS.d1RowsAllTablesDay),
    requests: Math.min(budget(vars.TABLE_REQUESTS_DAY, TABLE_LIMITS.requestsAllTablesDay), requestsStop),
    requestsStop,
  };
}

function budget(value: string | undefined, production: number): number {
  if (value === undefined) return production;
  return /^[1-9][0-9]*$/.test(value) ? Math.min(Number(value), production) : 0;
}

/**
 * Practice amounts a private room's host may pick before a hand (never
 * coins, never points on the board; stakes, when on, keep the tier caps of
 * ROOMS). Tiến lên: points per settlement unit on the practice results.
 * Poker: the practice chips each seat starts with, and the big blind (at
 * most a tenth of the stack; six stacks of 10,000 stay within the rules'
 * 60,000 a table).
 */
export const PRACTICE = {
  points: PRACTICE_POINTS,
  defaultPoints: PRACTICE_DEFAULT_POINTS,
  chips: PRACTICE_CHIPS,
  blinds: PRACTICE_BLINDS,
};

/** The highest bot level a host may choose, by game: Tiến lên Easy, Normal,
 *  Hard (0 to 2); Poker Easy, Normal (0 to 1). */
export const MAX_BOT_LEVEL: Record<GameId, number> = { tien_len: 2, poker: 1 };

/** A player who makes no move of their own for this many hands in a row gives up the seat, "play again" or not. */
export const IDLE_HANDS = 2;

/** Per account: tables sat at, and private rooms hosted, at once (tables/lobby.ts). */
export const ACCOUNT_LIMITS = { tables: 2, rooms: 2 };

/** The lobby forgets a table not heard from in this long (tables/lobby.ts). */
export const STALE_MS = 30 * 60_000;

/** A table where anyone sits tells the lobby again after this, even when nothing changed. */
export const LOBBY_REFRESH_MS = 20 * 60_000;

/** A failed lobby report is tried again after 30 s, then twice as long after each failure in a row, up to this. */
export const LOBBY_RETRY_MAX_MS = 5 * 60_000;

/**
 * Private room codes: 8 letters and digits without look-alikes (no 0 O 1 I
 * L), 31^8 (about 2^39.6) codes. With at most `codeGuessesPerIpHour` wrong
 * codes per address an hour, finding one of a hundred open rooms takes a
 * single address millions of years.
 */
export function newRoomCode(): string {
  const bytes = new Uint8Array(CODE_LENGTH);
  // Rejection sampling: only bytes below 248 (8 x 31), so every letter is equally likely.
  let out = "";
  while (out.length < CODE_LENGTH) {
    crypto.getRandomValues(bytes);
    for (const b of bytes) if (b < 248 && out.length < CODE_LENGTH) out += CODE_ALPHABET[b % 31];
  }
  return out;
}

export function isRoomCode(x: unknown): x is string {
  return typeof x === "string" && x.length === CODE_LENGTH && [...x].every((c) => CODE_ALPHABET.includes(c));
}

/** Table ids: "p-<room>-<10 random>" for public Tiến lên tables, "h-<room>-<10
 *  random>" for public Poker tables, "r-<CODE>" for private rooms of either game. */
export function isTableId(x: string): boolean {
  return /^[ph]-(beginner|standard|masters)-[A-Za-z0-9_-]{10}$/.test(x) || (x.startsWith("r-") && isRoomCode(x.slice(2)));
}

/** The game of a public table, from its id; null for a private room (the table knows). */
export function gameOfId(x: string): GameId | null {
  return x.startsWith("h-") ? "poker" : x.startsWith("p-") ? "tien_len" : null;
}

/** Where a shared private room opens: the share base, the code, and for Poker "&g=poker". */
export function shareLink(base: string, code: string, game: GameId): string {
  return base + code + (game === "poker" ? "&g=poker" : "");
}

export { REACTIONS };
/** A player may send one reaction per this many milliseconds. */
export const REACTION_GAP_MS = 2_500;

/** Where a shared private room opens. */
export const SHARE_BASE = "https://arcade.tropicalphim.com/?room=";
