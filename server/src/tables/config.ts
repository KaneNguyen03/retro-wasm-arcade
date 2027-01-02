// The rooms and the clocks of the online tables, in one place.
// docs/online-tables.md says why each value.

import { BOARD_MODES, PRACTICE_BLINDS, PRACTICE_CHIPS, PRACTICE_DEFAULT_POINTS, PRACTICE_POINTS, REACTIONS, ROOM_CODE_ALPHABET as CODE_ALPHABET, ROOM_CODE_LENGTH as CODE_LENGTH } from "../gen/proto";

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

/** Games supported by tables. A table's game is fixed when it opens; tables
 *  stored before Poker existed have none and are Tiến lên. */
export type GameId = "tien_len" | "poker" | "board" | "caro";

export function isGame(x: unknown): x is GameId {
  return x === "tien_len" || x === "poker" || x === "board" || x === "caro";
}

/** The games two people play by turns (docs/adr/0019), by their number in the rules (`boards::Game`). */
export const DUELS: Partial<Record<GameId, number>> = { caro: 0 };

export function isDuel(game: GameId): boolean {
  return DUELS[game] !== undefined;
}

/** Whether `x` names a set of names and figures of the property board game. */
export function isBoardMode(x: unknown): x is string {
  return typeof x === "string" && BOARD_MODES.includes(x);
}

/** How a board game ended when its 20 minutes were up: after the ways of winning in the rules (`BoardView.how`). */
export const BOARD_TIME_UP = 5;

/** The board game: a connected player who missed this many steps in a row is not there. */
export const BOARD_MISSED_MOST = 20;

/** Why the sockets of a board game or a game for two close (4006) when the game is switched off. */
export const CLOSED_SWITCHED_OFF = "switched off";

/** Seats at a table of each game: a game for two, two, the board game three, Tiến lên four, Poker up to six (a private
 *  room may choose 2 to 6). */
export const SEATS: Record<GameId, number> = { tien_len: 4, poker: 6, board: 3, caro: 2 };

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
  /** A connected player's time to move, by game; then a bot plays for them. In a game for two it is the same for a player who is offline, and past it they lose. */
  turn: { tien_len: 20_000, poker: 15_000, board: 20_000, caro: 30_000 } satisfies Record<GameId, number>,
  /** A seat that timed out twice in a row, or whose player is offline, moves after this. */
  away: 1_500,
  /** The board game: the least time from one accepted step to a person's next. It bounds the storage writes a script can cause. */
  boardStep: 1_000,
  /** The board game: what each accepted step adds to the time the pages need to show what happened, before a connected player's clock starts. */
  boardReplay: 5_000,
  /** The board game: the most that clock ever starts after the last accepted step, and how long after the deal it starts (the page builds its board). */
  boardReplayMost: 15_000,
  /** A game for two: the least time from one accepted move to the next, for the same reason. */
  duelMove: 300,
  /** A bot's pause before its move. */
  bot: 900,
  /** Auto-finish (Tiến lên): the pause, with "Về!" on the mover's screen, before the server plays a sure finish; and auto-pass: the pause, seen by all, before it passes for a person holding fewer cards than any play that could beat the table's. */
  auto: 800,
  /** A public table starts this long after its first player sits (bots fill the rest). */
  publicFill: 8_000,
  /** A private room starts when the host presses start, or after this; one of a game for two only when the host does. */
  privateFill: 180_000,
  /** A public table's results stay up until every connected player presses "play again", or this long. */
  results: 15_000,
  /** The results' wait in a private room. */
  resultsPrivate: 60_000,
  /** An offline player keeps their seat this long. */
  seatHold: 120_000,
  /** A private room's host offline this long hands the room on; a phone that sleeps or changes network for less keeps it. */
  hostOffline: 30_000,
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
   *  after waiting this long, so a lone host never holds it for ever. One of
   *  a game for two closes after it whoever sits there: nothing starts it but
   *  its host. */
  lonely: 30 * 60_000,
  /** A table whose last bill failed as it closed (D1 not answering) stays
   *  open and tries again after this, then after twice as long each time,
   *  up to `closeRetryMax`. */
  closeRetry: 15 * 60_000,
  /** The longest wait between two tries to close (see `closeRetry`). */
  closeRetryMax: 6 * 60 * 60_000,
};

/** The board game: a player who missed this many since their last step or the deal, connected or not, is not there, however often they came back: 80, the most an offline seat can miss while it is held. */
export const BOARD_MISSED_ANYWHERE = CLOCK.seatHold / CLOCK.away;

/** Consecutive timeouts after which a seat is "away" (a bot moves quickly for it). */
export const AWAY_AFTER = 2;

/** The board game: how often an "away" player who says they are back gets one more step at the full clock before they take a step again. */
export const BOARD_BACKS = 3;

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
 *  Hard (0 to 2); Poker Easy, Normal (0 to 1); a game for two has no bot. */
export const MAX_BOT_LEVEL: Record<GameId, number> = { tien_len: 2, poker: 1, board: 0, caro: -1 };

/** A player who makes no move of their own for this many hands in a row gives up the seat, "play again" or not. */
export const IDLE_HANDS = 2;

/** Per account: tables sat at, and private rooms hosted, at once (tables/lobby.ts). */
export const ACCOUNT_LIMITS = { tables: 2, rooms: 2 };

/** How long the lobby counts a seat promised at a bomb arena admit as held, before any report names the account there: past the ticket's 60 s, the room's call to the platform before it accepts the socket (10 s at most) and the seat report after it (10 s at most), with a margin. */
export const SEAT_PROMISE_MS = 90_000;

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
 *  random>" for public Poker tables, "r-<CODE>" for private rooms of any game. */
export function isTableId(x: string): boolean {
  return /^[ph]-(beginner|standard|masters)-[A-Za-z0-9_-]{10}$/.test(x) || (x.startsWith("r-") && isRoomCode(x.slice(2)));
}

/** The game of a public table, from its id; null for a private room (the table knows). */
export function gameOfId(x: string): GameId | null {
  return x.startsWith("h-") ? "poker" : x.startsWith("p-") ? "tien_len" : null;
}

/** Where a shared private room opens: the share base, code and non-default game. */
export function shareLink(base: string, code: string, game: GameId, mode?: string): string {
  if (game === "board") return `${base.split("?")[0].replace(/\/*$/, "/")}${mode ?? BOARD_MODES[0]}/?room=${code}`;
  return base + code + (game === "tien_len" ? "" : "&g=" + game);
}

export { REACTIONS };
/** A player may send one reaction per this many milliseconds. */
export const REACTION_GAP_MS = 2_500;

/** Where a shared private room opens. */
export const SHARE_BASE = "https://arcade.tropicalphim.com/?room=";
