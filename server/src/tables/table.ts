// One online card table (Tiến lên or Poker): a Durable Object (SQLite-backed, as the Workers
// Free plan requires) per table, addressed by name ("p-<room>-<id>" for a
// public table, "r-<CODE>" for a private room). docs/online-tables.md has the
// protocol and the state machine.
//
// The object is the authority. It deals from a seed it makes and never
// sends, checks every move with the rules crate (./rules.ts, the Rust crate
// compiled to wasm), keeps the state in its storage, sends each player only
// their own hand, and plays for anyone who does not move in time (a bot).
// Coins: stakes are held through ../coins/coins.ts when a hand starts and settled
// when it ends (../coins/escrow.ts), or refunded if it is aborted.
//
// It uses the WebSocket Hibernation API (ctx.acceptWebSocket): an idle table
// costs no duration and may be evicted from memory at any time. Everything
// needed to go on is in storage (one key, "state"): the seats, and for the
// hand in play its seed and the moves so far, from which the table is
// rebuilt in the wasm module after an eviction.

import { DurableObject } from "cloudflare:workers";
import type { Env } from "../index";
import { AWAY_AFTER, BOARD_BACKS, BOARD_MISSED_ANYWHERE, BOARD_MISSED_MOST, BOARD_TIME_UP, BOT_NAMES, CLOCK, CLOSED_SWITCHED_OFF, DUELS, GameId, IDLE_HANDS, isBoardMode, isDuel, isGame, isRoom, LOBBY_REFRESH_MS, LOBBY_RETRY_MAX_MS, MAX_BOT_LEVEL, POKER_ROOMS, PRACTICE, POKER_STACK_CAP, REACTION_GAP_MS, REACTIONS, RoomId, ROOMS, SEATS, SHARE_BASE, shareLink, SOCKET_LIMITS } from "./config";
import { isRevoked } from "../auth/api";
import { alreadySettled, eligibility, hold, NoStake, refund, settle } from "../coins/api";
import { CHAT_LIMITS, ChatLimiter, ChatLine, chatLength, cleanChat, FUN_LIMITS, maskChat, STICKERS, THROWABLES, unsupportedEmoji } from "./chat";
import { dayOf, utcDayOf } from "../shared/time";
import { CLOSE_DAILY_HANDS, CLOSE_GUEST_SHARE, CLOSE_NO_TABLE, CLOSE_REMOVED, CLOSE_REPLACED, CLOSE_SIGNED_OUT, CLOSE_TABLE_CLOSED, CLOSE_TABLES_FULL, CLOSE_TOO_LARGE, CLOSE_TOO_MANY, DUEL_LATE, DUEL_LEFT, DUEL_LONG } from "../gen/proto";
import { AWAKE_HOLD, charge, dailyLimitOf, dealRows, owedRequests, quotaResetAt, requestsCap, reserve, shareKey, shareWindow, TABLE_LIMITS, tableBudgets, takeRequests, tally } from "../limits/api";
import { TimedOut, timedDb, within } from "./deadline";
import { bank, Credit, CREDIT_LASTS_MS, CREDITS_PER_BATCH } from "../runs/api";

const CHAIN_MOVES = 6;
const REQUEST = TABLE_LIMITS.messagesPerRequest;
/** No alarm sooner than this from now: an alarm is never set in the past. */
const MIN_ALARM_MS = 500;
const ALARM_LATE_MS = 5_000;
/** Alarm runs per minute before the safety net spaces them a minute apart. */
const ALARMS_PER_MINUTE = 30;
const FALLBACK_MS = 5_000;
const RUN_FALLBACK_MS = CHAIN_MOVES * CLOCK.bot + FALLBACK_MS;
const IO_TIMEOUT_MS = 5_000;
const RETRY_AFTER_TIMEOUT_MS = 30_000;
import { coreGeneration } from "../core";
import { BoardHand, boardBuild, boardRules, boardShownAt, isBoardStep } from "./rules_board";
import { DuelHand, duelRules, isDuelMove } from "./rules_duel";
import { Hand, isMask, isPokerMove, isRuleBits, PASS, PokerHand, PokerView, RULES, View } from "./rules";

type SeatKind = "empty" | "human" | "bot";

export interface Seat {
  kind: SeatKind;
  /** The account of a human seat. */
  account: string | null;
  name: string;
  /** A bot's level (0 easy, 1 normal, 2 hard). */
  level: number;
  /** When the human's last socket closed; null while connected. */
  offlineSince: number | null;
  /** Turns in a row a bot played for this human because they did not move. */
  timeouts: number;
  /** The same across hands, while connected: only the seat's own socket sets it back, by a move, PLAY AGAIN or a host's command, and a board game's deal (a private room's host at AWAY_AFTER hands the room on). */
  missed?: number;
  /** The board game: steps missed while offline, or after they left, since the last one they took or the deal. */
  missedOffline?: number;
  /** The board game: how often they said they are back since the last step they took or the deal (BOARD_BACKS). */
  backs?: number;
  /** The human left during the hand: a bot plays it out, then the seat is freed. */
  left: boolean;
  /** A human waiting to take this bot's seat when the hand ends; `connected`: their socket opened while they waited, so seated offline they get CLOCK.seatHold, not CLOCK.ticket. */
  next: { account: string; name: string; keyHash: string | null; ipKey: string | null; ipDay?: number; guest?: boolean; connected?: boolean } | null;
  /** The human made a move of their own in this hand. */
  acted: boolean;
  /** The human had a turn in this hand (a walk in Poker gives none). */
  offered?: boolean;
  /** The human pressed "play again" after this hand. */
  ready: boolean;
  /** The human's socket has opened at least once (a seat never opened is released after CLOCK.ticket). */
  connectedOnce: boolean;
  /** A comeback near the end of the seat hold keeps the seat until then: one ticket's time, at most once per disconnect, and only for a seat whose socket has opened. */
  graceUntil?: number;
  /** Hands in a row this human made no move of their own. */
  idleHands: number;
  /** SHA-256 of the device key the human joined with, to notice its revocation (never the key). */
  keyHash: string | null;
  /** The salted hash of the player's address (IPv6 by /56), for the daily hands cap per address. */
  ipKey: string | null;
  /** The Vietnam day `ipKey` is salted with: a deal counts the address on that day. Missing counts as the deal's day. */
  ipDay?: number;
  /** Not linked to Google: a deal also takes from its address's share of the requests. Missing counts as a guest. */
  guest?: boolean;
  /** Poker: this seat's practice chips between hands (handed out at sit-down; never coins). */
  chips?: number;
}

export interface Staked {
  seat: number;
  account: string;
  hold: number;
}

export interface HandState {
  n: number;
  /** The deal's seed, a decimal u64. Never sent to anyone. */
  seed: string;
  /** The seat that leads (Tiến lên: -1 for a first hand); in a game for two, the seat that begins. */
  starter: number;
  /** [seat, move] in order; a move is a card mask or -1 for a pass. */
  moves: [number, number][];
  startedAt: number;
  turnSince: number;
  /** The board game: when the pages have shown every accepted step (`boardShownAt`), and a connected player's clock starts; absent: `turnSince`. */
  shownAt?: number;
  /** The escrow reference, when stakes are held. */
  ref: string | null;
  escrow: "none" | "holding" | "held" | "settling" | "settled" | "refunded";
  staked: Staked[];
  noStake: Record<string, NoStake>;
  last: { seat: number; move: number; chop: boolean; round: number; finished: number; bot: boolean; auto?: boolean } | null;
  result: {
    /** The hand's number and how many moves it took. */
    n?: number;
    plies?: number;
    units: number[];
    coins: (number | null)[];
    finish: number[];
    instant: { seat: number; kind: string } | null;
    aborted: string | null;
    /** The board game: the way it was won (`BoardView.how`, or BOARD_TIME_UP). A game for two: why it ended (`DuelView.how`, or a DUEL_ number). */
    how?: number;
    /** Tiến lên, once the hand is over: every seat's cards left (masks), shown face up to all. */
    hands?: number[];
    /** Tiến lên: the play each seat went out with (a mask; 0 for a seat that did not go out). */
    outWith?: number[];
    /** Tiến lên: the settlement piece by piece, and who was cóng or stuck. */
    breakdown?: { places: number[]; chops: number[]; leftovers: number[]; doubled: boolean; cong: boolean[]; stuck: boolean[] };
  } | null;
  /** Poker: the stacks dealt with, the button and the big blind (with the seed, enough to replay the hand). */
  stacks?: number[];
  /** Storage writes (saves and alarms) made while this hand was in play. */
  writes?: number;
  /** The table_hands keys this hand was counted under at the deal (accounts, addresses). */
  keys?: string[];
  /** The alarm runs and lobby reports made while it was in play, which no socket carries; and the shares its deal took `TABLE_LIMITS.requestsPerHand` from (its people, and the addresses of its guests), which its end charges for what it made beyond that. */
  requests?: number;
  requestKeys?: string[];
  /** The Vietnam day each of `keys` was counted on, when not the deal's (an address key's salt day). */
  keyDays?: Record<string, number>;
  /** The hand's hold at all tables (a table_holds ref): TABLE_LIMITS.writesPerHand reserved from its deal until it ends. */
  hold?: string;
  /** Tiến lên: the seats dealt in, a mask (bit s for seat s); absent: all four. */
  seated?: number;
  /** Tiến lên: the rule options this hand is played by (RULES), fixed at the deal; absent: a hand dealt before options existed. */
  rules?: number;
  /** Owners at the deal: a replacement seat must never see a previous occupant’s cards, nor their points. */
  owners?: (string | null)[];
  /** Random, made at the deal: the key its weekly points are banked under (never the room's code). */
  key?: string;
  /** Tiến lên: each seat's weekly points from this hand, before the daily cap (0: none). */
  earned?: number[];
  /** Tiến lên: each seat's points as banked, once they are (null: none, or not yet). */
  credited?: (number | null)[];
  button?: number;
  blind?: number;
  /** The board game: the build of the rules it was dealt under (`boardBuild`); a game for two: their version (`duelRules`). */
  build?: string;
}

export interface TableState {
  id: string;
  /** The game; absent in tables stored before Poker: Tiến lên. */
  game?: GameId;
  /** The board game: its names and figures (BOARD_MODES), chosen when the room opens. No rule reads it. */
  mode?: string;
  kind: "public" | "private";
  room: RoomId;
  code: string | null;
  host: string | null;
  /** Who opened the private room: no host who inherited it may remove them. Absent in rooms opened before. */
  opener?: string;
  createdAt: number;
  seats: Seat[];
  phase: "waiting" | "playing" | "results" | "closed";
  /** When the phase began (waiting: when the first player sat). */
  since: number;
  startRequested: boolean;
  hand: HandState | null;
  hands: number;
  lastWinner: number;
  tickets: Record<string, { account: string; name: string; exp: number; keyHash: string; ipKey?: string; guest?: boolean; day?: number }>;
  /** Accounts the host removed from this private room; they cannot come back. */
  kicked: string[];
  /** The last time anyone was seated or connected. */
  touched: number;
  /** Humans last reported to the lobby (public tables). */
  reported: string;
  /** When the lobby last heard from this table (absent: `createdAt`). */
  reportedAt?: number;
  /** Lobby reports failed in a row, and when (table clock) a refresh may be tried again; absent after a report goes through. */
  lobbyRetry?: { fails: number; at: number };
  /** Poker: the seat of the button for the next hand. */
  button?: number;
  chatOff?: boolean;
  funOff?: boolean;
  /** Seat changes the host made since the last deal (TABLE_LIMITS.seatChangesPerHand). */
  seatChanges?: number;
  /** Practice amounts the host chose (see PRACTICE); absent: the room's. */
  practice?: { points?: number; chips?: number; blind?: number };
  /** Tiến lên: the rule options the host chose for the next hand (RULES); absent: the defaults. */
  tlRules?: number;
  /** The session scoreboard: settlement units per player across this table's hands (by account, or "bot:" and a bot's name). Gone when the table closes. */
  tally?: { key: string; name: string; units: number }[];
  /** Storage writes this table made and has not yet added to table_writes, by UTC day (utcDayOf). */
  unbilled?: Record<string, number>;
  /** What the table owes the shares and has not yet written (`owedRequests`), by "<Vietnam day>|<table_hands key>": its joins' and comebacks' costs, written with its next bill. */
  owed?: Record<string, number>;
  /** Durable Object requests this table caused and has not yet added to table_writes, in incoming socket messages (TABLE_LIMITS.messagesPerRequest to a request); the messages its open sockets still carry are not in it. */
  requestUnits?: number;
  /** A metered game (the board game): milliseconds its ended games kept this table awake, as it estimates them (each from its deal to its end), not yet added to table_writes. */
  awakeMs?: number;
  /** Holds (table_holds refs) of hands that ended, to delete with the next bill. */
  release?: string[];
  /** Extra hands owed by hands that cost more than TABLE_LIMITS.writesPerHand (table_hands keys, hands, Vietnam day), and for a metered game the time its deal held in its players' shares and did not use (`awakeMs`, negative; `accounts`: those players; `window`: the shares' day; `hold`: the game's hold, released in the same bill), to add with the next bill. */
  charges?: { keys: string[]; hands: number; day: number; keyDays?: Record<string, number>; hand?: number; awakeMs?: number; window?: number; hold?: string; accounts?: string[]; requests?: number; requestKeys?: string[] }[];
  /** A metered game: the accounts a start closed out for their share of the day's awake time, and that day (`shareWindow`); they cannot join again that day. */
  shareClosed?: { window: number; accounts: string[] };
  /** The UTC day on which a bill found this deployment's writes line (tableBudgets) billed at all tables: for the rest of it, the table bills at every event. */
  near?: number;
  /** The UTC day on which a bill found this deployment's hard stop (tableBudgets) billed: for the rest of it, the table plays no hand and seats nobody. */
  stop?: number;
  /** A close whose last bill failed tries again from this time. */
  closeAt?: number;
  /** Closes tried and failed so far: each next try waits twice as long. */
  closeTries?: number;
  /** Deals in this table's life that took a hold and then dealt nothing (it only goes up): each next deal's hold gets a ref of its own. */
  dealTries?: number;
  /** The alarm (real time; null: none) whose write the saved counts include: a table that wakes to another one stored counts the write that set it. */
  alarmAt?: number | null;
  /** Weekly points of hands that ended, oldest first, until they are banked (./points.ts). */
  credits?: Credit[];
}

/** Players the session scoreboard keeps (those seated now first). */
const TALLY_MAX = 8;

/** The rule options of a hand dealt before they existed: what the rules did then. */
const LEGACY_RULES = RULES.leftoverBombs;

/**
 * The rule options a Tiến lên hand is dealt with: the host's in a private
 * room, the defaults at a public table. While the server plays for coins
 * (TABLE_STAKES "on"), the payout is always by place, whatever the host
 * chose: nhất ăn tất and by cards make a loser owe many more units (a cóng
 * player up to 26 x 2), so a colluding pair could move a whole hold every
 * hand (security review of PR #17). Practice rooms keep the host's choice.
 */
export function dealtRules(s: TableState, stakes: boolean): number {
  const chosen = s.kind === "private" ? (s.tlRules ?? RULES.defaults) : RULES.defaults;
  return stakes ? chosen & ((1 << RULES.payoutShift) - 1) : chosen;
}

/** How long the results stay up unless everyone presses "play again". */
export function resultsTime(s: TableState): number {
  return s.kind === "private" ? CLOCK.resultsPrivate : CLOCK.results;
}


/** What the Worker sends to admit a player. */
export interface AdmitRequest {
  account: string;
  name: string;
  kind: "public" | "private";
  room: RoomId;
  code?: string | null;
  /** Create the private room (the host's first join). */
  create?: boolean;
  /** Only come back to a seat already held; never take a new one. */
  resumeOnly?: boolean;
  /** The table's id (the object's name). */
  table: string;
  /** SHA-256 of the device key the player joins with. */
  keyHash: string;
  /** The salted hash of the player's address. */
  ipKey?: string;
  /** The Vietnam day `ipKey` is salted with, by the Worker's clock. */
  ipDay?: number;
  /** The game the player asked for (a table of another game refuses: 409 wrong_game); a new table's game. */
  game?: GameId;
  /** Poker, when creating a private room: seats at the table, 2 to 6. */
  size?: number;
  /** The board game, when creating a room: its names and figures. */
  mode?: string;
  /** Calls the Worker made to the lobby for this admit (counted as the table's requests). */
  lobby?: number;
  /** Not linked to Google: its address's share of the requests is taken too. Missing counts as a guest. */
  guest?: boolean;
  /** Its share is spent, within the Worker's margin for a comeback: only a player in the hand in play is taken back. */
  overShare?: boolean;
}

function emptySeat(): Seat {
  return { kind: "empty", account: null, name: "", level: 1, offlineSince: null, timeouts: 0, left: false, next: null, acted: false, ready: false, connectedOnce: false, idleHands: 0, keyHash: null, ipKey: null };
}

const HOST_COMMANDS = ["start", "seat", "practice", "rules", "setup", "kick", "funcfg", "chatcfg"];

function away(x: Seat): boolean {
  return x.left || x.offlineSince !== null || x.timeouts >= AWAY_AFTER || (x.missed ?? 0) >= AWAY_AFTER;
}

function heldUntil(x: Seat): number {
  return Math.max(x.offlineSince! + (x.connectedOnce ? CLOCK.seatHold : CLOCK.ticket), x.graceUntil ?? 0);
}

function absent(x: Seat, now: number): boolean {
  const missed = x.missed ?? 0;
  return x.left || missed + (x.missedOffline ?? 0) >= BOARD_MISSED_ANYWHERE || (x.offlineSince !== null ? now > heldUntil(x) : missed >= BOARD_MISSED_MOST);
}

function isHere(x: Seat): void {
  delete x.missed;
  delete x.missedOffline;
  delete x.backs;
}

function randomSeed(): bigint {
  const b = new BigUint64Array(1);
  crypto.getRandomValues(b);
  return b[0];
}

function token(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** A per-move seed for bots, from the hand's secret seed. */
function botSeed(seed: string, ply: number): bigint {
  return BigInt.asUintN(64, BigInt(seed) ^ BigInt.asUintN(64, BigInt(ply + 1) * 0x9e3779b97f4a7c15n));
}

function gameOf(s: TableState): GameId {
  return s.game ?? "tien_len";
}

/** A bot's level for the k-th bot to sit, by game and room. */
function botLevel(s: TableState, k: number): number {
  const bots = gameOf(s) === "poker" ? POKER_ROOMS[s.room].bots : ROOMS[s.room].bots;
  return bots[k % bots.length];
}

/** A bot for a seat, with a name not already at the table. */
function newBot(s: TableState, seat: number, level: number): Seat {
  const used = new Set(s.seats.map((x) => x.name));
  const name = BOT_NAMES.find((n) => !used.has(n)) ?? `BOT ${seat + 1}`;
  return { ...emptySeat(), kind: "bot", name, level, chips: freshChips(s) };
}

/** Seats with a player or a bot: who a hand would be dealt to. */
function players(s: TableState): number {
  return s.seats.filter((x) => x.kind !== "empty").length;
}

function bothHere(s: TableState): boolean {
  return s.seats.every((x) => x.kind === "human" && x.offlineSince === null && !x.left);
}

function waitAfresh(s: TableState, before: number, now: number): void {
  if (s.phase === "waiting" && s.kind === "private" && before < 2 && players(s) >= 2) s.since = now;
}

function freeSeat(s: TableState): number {
  const i = s.seats.findIndex((x) => x.kind === "empty" && !x.next);
  return i >= 0 ? i : s.seats.findIndex((x) => x.kind === "bot" && !x.next);
}

function seatsLocked(s: TableState): boolean {
  return s.phase === "playing" || (s.phase === "results" && gameOf(s) === "board");
}

function inBoardGame(s: TableState): boolean {
  return gameOf(s) === "board" && s.phase === "playing";
}

/** A Poker seat's starting chips (practice chips, handed out at sit-down). */
function freshChips(s: TableState): number | undefined {
  return gameOf(s) === "poker" ? (s.practice?.chips ?? POKER_ROOMS[s.room].chips) : undefined;
}

/** Poker's big blind at this table. */
function bigBlind(s: TableState): number {
  return s.practice?.blind ?? POKER_ROOMS[s.room].blind;
}

/** Tiến lên: practice points per settlement unit at this table. */
function practicePoints(s: TableState): number {
  return s.practice?.points ?? PRACTICE.defaultPoints;
}

interface SocketMeta {
  account: string;
  name?: string;
  keyHash?: string;
  ipKey?: string;
  chat?: number[];
  fun?: number[];
  /** Tiến lên: this connection turned auto-finish off. Kept with the socket,
   *  never in storage: a setting must cost no write (security review H1). */
  noAuto?: boolean;
  over?: number;
  units?: number;
  stray?: number;
  gone?: boolean;
  guest?: boolean;
  day?: number;
  left?: number;
  spent?: "spent" | "old";
  sent?: [number, number, number];
}

export class CardTable extends DurableObject<Env> {
  state: TableState | null = null;
  private game: Hand | PokerHand | BoardHand | DuelHand | null = null;
  /** Storage writes made (state saves and alarms): what a hand costs on the free plan. Memory only. */
  writes = 0;
  private gameKey = "";
  /** Auto-finish for the position `autoKey` (a gameKey): the play, or null. Memory only. */
  private autoKey = "";
  private autoPlay: number | null = null;
  private passKey = "";
  private passNow = false;
  private recovered = false;
  /** Tests move the table's clock with this (milliseconds). */
  clockSkew = 0;
  /** Where deal seeds come from; tests replace it (memory only) to choose deals. */
  makeSeed: () => bigint = randomSeed;
  private traffic = new Map<string, { window: number; n: number; refused: number; moves: number; left: boolean; over: number }>();
  /** What storage holds now, and the alarm set, so unchanged state costs no write. */
  private lastSaved = "";
  private lastAlarm: number | null | undefined = undefined;
  private wake: { saved: number | null; stored: number | null } | null = null;
  private byAlarm = false;
  /** Actions other than moves (play again, start, remove, leave) this minute, for the whole table. */
  private actions = { minute: 0, n: 0 };
  /** When each account last reacted (memory only). */
  private reacted = new Map<string, number>();
  private chatLimits = new ChatLimiter();
  private chatLog: ChatLine[] = [];
  private funLimits = new ChatLimiter(FUN_LIMITS);
  /** Every event runs alone, start to end, even across its awaits on D1. */
  private queue: Promise<unknown> = Promise.resolve();
  /** How long an awaited D1 or lobby call may go unanswered before its event gives up (milliseconds); tests shorten it. */
  ioTimeoutMs = IO_TIMEOUT_MS;
  private limitedUntil = 0;
  private unread = false;
  private spentInBill: unknown = null;
  private voidOnReload = false;
  private handEnded = false;

  private exclusive<T>(fn: () => Promise<T>, timedOut: () => T, limited: () => T = timedOut): Promise<T> {
    const run = this.queue.then(async () => {
      try {
        if (this.now() < this.limitedUntil) return limited();
        if (this.unread) {
          await this.load();
          if (this.unread) return limited();
        }
        if ((this.state?.game as string | undefined) === "lantern_quays" && !(await this.retire())) return limited();
        await this.closeWhenOff();
        await this.replayable();
        await this.recover();
        const result = await fn();
        if (this.requestsDue()) {
          await this.billSoftly(false);
          if (this.stopped() && this.occupied()) await this.commit();
          else if (this.state) await this.save();
        }
        if (this.spentInBill) return this.stopForTheDay(this.spentInBill, limited);
        return result;
      } catch (e) {
        const spent = dailyLimitOf(e) ? e : this.spentInBill;
        if (spent) return this.stopForTheDay(spent, limited);
        if (!(e instanceof TimedOut)) throw e;
        try {
          await this.restoreAfterTimeout(e);
        } catch (again) {
          if (dailyLimitOf(again)) return this.stopForTheDay(again, limited);
          throw again;
        }
        return timedOut();
      }
    });
    this.queue = run.catch(() => {});
    return run;
  }

  private async load(): Promise<void> {
    try {
      const state = (await this.ctx.storage.get<TableState>("state")) ?? null;
      const saved = state?.alarmAt;
      const wake = saved !== undefined ? { saved, stored: await this.ctx.storage.getAlarm() } : null;
      this.state = state;
      if (state) this.savedKey = this.listing().key;
      this.wake = wake;
      this.unread = false;
    } catch (e) {
      if (!dailyLimitOf(e)) throw e;
      this.stopForTheDay(e, () => undefined);
    }
  }


  private markGoneOffline(): void {
    const s = this.state;
    if (!s || s.phase === "closed") return;
    const now = this.now();
    for (const x of s.seats) {
      if (x.kind === "human" && x.offlineSince === null && !this.ctx.getWebSockets(x.account!).some((w) => w.readyState === WebSocket.OPEN)) x.offlineSince = now;
    }
  }

  private stopForTheDay<T>(e: unknown, answer: () => T): T {
    console.warn("table stopped by the daily limit", e instanceof Error ? e.message : String(e));
    const now = this.now();
    this.limitedUntil = Math.min(quotaResetAt(now), now + CLOCK.limitRecheck);
    this.unread = true;
    this.voidOnReload = true;
    this.byAlarm = false;
    this.spentInBill = null;
    this.chatLog = [];
    this.dropGame();
    this.recovered = false;
    this.lastSaved = "";
    this.lastAlarm = undefined;
    for (const w of this.ctx.getWebSockets()) {
      try {
        w.close(CLOSE_TABLES_FULL, "daily limit");
      } catch {}
    }
    return answer();
  }

  private get db(): D1Database {
    return timedDb(this.env.DB, this.ioTimeoutMs);
  }

  private async restoreAfterTimeout(e: TimedOut): Promise<void> {
    console.error("table event timed out", e.message);
    const kept = this.state;
    this.state = (await this.ctx.storage.get<TableState>("state")) ?? null;
    if (this.state) this.savedKey = this.listing().key;
    if (this.state && kept) {
      this.state.unbilled = kept.unbilled;
      this.state.requestUnits = kept.requestUnits;
      this.state.awakeMs = kept.awakeMs;
      this.state.release = kept.release;
      this.state.charges = kept.charges;
      this.state.owed = kept.owed;
      this.state.near = kept.near;
      this.state.stop = kept.stop;
      this.state.dealTries = kept.dealTries;
      this.state.closeAt = kept.closeAt;
      this.state.closeTries = kept.closeTries;
      this.state.lobbyRetry = kept.lobbyRetry;
    }
    this.dropGame();
    this.recovered = false;
    this.lastSaved = "";
    this.lastAlarm = undefined;
    const s = this.state;
    if (!s || s.phase === "closed") return;
    this.markGoneOffline();
    await this.schedule(this.runPending(), Date.now() + RETRY_AFTER_TIMEOUT_MS);
    this.broadcast();
  }

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(() => this.load());
  }

  now(): number {
    return Date.now() + this.clockSkew;
  }

  /** Writes the state, only when it changed: storage writes are the free plan's scarcest resource. */
  private async save(): Promise<void> {
    // The hand's write counter rides along with real saves but never causes
    // one: it is left out of the comparison (code re-check C).
    const text = JSON.stringify(this.state, (k, v) => (k === "writes" || k === "requests" || k === "owed" || k === "unbilled" || k === "requestUnits" || k === "alarmAt" ? undefined : v));
    if (text === this.lastSaved) return;
    this.countWrite();
    await this.ctx.storage.put("state", this.state);
    this.writes += 1;
    this.lastSaved = text;
    this.savedKey = this.listing().key;
  }

  private countWrite(n = 1): void {
    const s = this.state;
    if (!s) return;
    const h = s.phase === "playing" ? s.hand : null;
    if (h) h.writes = (h.writes ?? 0) + n;
    const day = String(utcDayOf(this.now()));
    s.unbilled = { ...s.unbilled, [day]: (s.unbilled?.[day] ?? 0) + n };
  }

  private unitsWithoutState = 0;
  private shareRows = 0;

  private async takeShare(who: { account: string; guest: boolean; ipKey: string | null }, n: number, day = dayOf(this.now())): Promise<"ok" | "spent" | "old"> {
    if (day < utcDayOf(this.now())) return "old";
    try {
      const [taken] = await this.db.batch(takeRequests(this.db, day, who, n, tableBudgets(this.env)));
      if (taken.results.length === 0) return "spent";
      this.shareRows += who.guest && who.ipKey ? 2 : 1;
      return "ok";
    } catch (e) {
      if (dailyLimitOf(e)) this.spentInBill ??= e;
      else console.error("taking a share of the requests failed", e instanceof Error ? e.message : String(e));
      return "ok";
    }
  }

  private signInHelps(guest: boolean): boolean {
    return guest && !!this.env.GOOGLE_CLIENT_ID;
  }

  private staleKey(x: Seat, now: number): boolean {
    return x.guest !== false && !!x.ipKey && (x.ipDay ?? dayOf(now)) < utcDayOf(now);
  }

  private handCost(): void {
    const h = this.state?.phase === "playing" ? this.state.hand : null;
    if (h) h.requests = (h.requests ?? 0) + 1;
  }

  private inHand(account: string): boolean {
    const s = this.state;
    return s?.phase === "playing" && (s.hand?.owners ?? []).includes(account);
  }

  private stray = { calls: 0, messages: 0 };

  private spend(units: number): void {
    if (this.state) this.state.requestUnits = (this.state.requestUnits ?? 0) + units;
    else this.unitsWithoutState += units;
  }

  private carrying(): { ws: WebSocket; meta: SocketMeta }[] {
    return this.ctx
      .getWebSockets()
      .filter((ws) => ws.readyState !== WebSocket.CLOSED)
      .map((ws) => ({ ws, meta: ws.deserializeAttachment() as SocketMeta }))
      .filter((x) => (x.meta?.units ?? 0) > 0);
  }

  private requestsDue(): boolean {
    const units = (this.state?.requestUnits ?? 0) + this.unitsWithoutState + this.carrying().reduce((n, x) => n + x.meta.units!, 0);
    return units >= TABLE_LIMITS.requestsBilledEvery * REQUEST;
  }

  private billing(extra = 0): { statements: D1PreparedStatement[]; today: { day: number; writes: number; rows: number }; done: (results: D1Result[]) => void } {
    const s = this.state;
    const today = utcDayOf(this.now());
    const bills = Object.entries(s?.unbilled ?? {}).filter(([, n]) => n > 0);
    const releases = [...(s?.release ?? [])];
    const charges = [...(s?.charges ?? [])];
    const sockets = this.carrying();
    const carried = sockets.reduce((n, x) => n + x.meta.units!, 0);
    const loose = this.unitsWithoutState;
    const requests = Math.floor(((s?.requestUnits ?? 0) + loose + carried) / REQUEST);
    const owed = { ...(s?.owed ?? {}) };
    const first = [...charge(this.db, releases, charges), ...owedRequests(this.db, owed)];
    const others = first.length + bills.filter(([day]) => Number(day) !== today).length;
    const awake = s?.awakeMs ?? 0;
    const stray = { ...this.stray };
    const shareRows = this.shareRows;
    if ((others > 0 || extra > 0 || requests > 0 || awake > 0 || stray.calls + stray.messages + shareRows > 0) && !bills.some(([day]) => Number(day) === today)) bills.push([String(today), 0]);
    const mine = bills.find(([day]) => Number(day) === today);
    const budgets = tableBudgets(this.env);
    return {
      statements: [
        ...first,
        ...bills.map(([day, n]) => (Number(day) === today ? tally(this.db, today, n + extra, 1 + others + shareRows, requests, awake, stray) : tally(this.db, Number(day), n, 0, 0))),
      ],
      today: { day: today, writes: mine ? mine[1] + extra : 0, rows: mine ? 1 + others + shareRows : 0 },
      done: (results) => {
        this.shareRows -= shareRows;
        this.stray.calls -= stray.calls;
        this.stray.messages -= stray.messages;
        if (requests > 0) {
          let taken = 0;
          for (const { ws, meta } of sockets) {
            try {
              ws.serializeAttachment({ ...meta, units: 0 } satisfies SocketMeta);
              taken += meta.units!;
            } catch {}
          }
          const remainder = (s?.requestUnits ?? 0) + loose + taken - requests * REQUEST;
          this.unitsWithoutState = s ? 0 : remainder;
          if (s) s.requestUnits = remainder;
        }
        if (!s) return;
        if (awake > 0) s.awakeMs = (s.awakeMs ?? 0) - awake || undefined;
        for (const r of results.slice(first.length)) {
          const row = (r.results as { day: number; writes: number; requests: number }[])[0];
          if (row?.day !== today) continue;
          if (row.writes >= budgets.writes) s.near = today;
          if (row.writes >= budgets.stop || row.requests >= budgets.requestsStop) s.stop = today;
        }
        const left = { ...s.unbilled };
        for (const [day, n] of bills) left[day] -= n;
        s.unbilled = Object.fromEntries(Object.entries(left).filter(([, n]) => n > 0));
        if (releases.length > 0) s.release = (s.release ?? []).filter((ref) => !releases.includes(ref));
        if (Object.keys(owed).length > 0) {
          const left = { ...s.owed };
          for (const [k, n] of Object.entries(owed)) left[k] = (left[k] ?? 0) - n;
          s.owed = Object.fromEntries(Object.entries(left).filter(([, n]) => n > 0));
        }
        if (charges.length > 0) s.charges = (s.charges ?? []).filter((c) => !charges.includes(c));
        this.lastSaved = "";
      },
    };
  }

  private async bill(always: boolean, extra = 0): Promise<void> {
    const waiting = Object.entries(this.state?.unbilled ?? {});
    const total = waiting.reduce((sum, [, n]) => sum + n, 0);
    const today = utcDayOf(this.now());
    const pending = (this.state?.release ?? []).length + (this.state?.charges ?? []).length + (this.state?.awakeMs ?? 0) > 0;
    const every = this.state?.near === today ? 1 : TABLE_LIMITS.writesBilledEvery;
    if (extra === 0 && !pending && !this.requestsDue() && (total === 0 || (!always && total < every && waiting.every(([day]) => Number(day) === today)))) return;
    const b = this.billing(extra);
    b.done(await this.db.batch(b.statements));
  }

  private async billSoftly(always: boolean): Promise<void> {
    try {
      await this.bill(always);
    } catch (e) {
      if (dailyLimitOf(e)) {
        this.spentInBill ??= e;
        return;
      }
      console.error("billing table writes failed", e instanceof Error ? e.message : String(e));
    }
  }

  private stopped(): boolean {
    return this.state?.stop === utcDayOf(this.now());
  }

  private occupied(): boolean {
    return this.state!.seats.some((x) => x.kind === "human" || x.next) || this.ctx.getWebSockets().length > 0;
  }

  private async endAtStop(why: "tables full" | typeof CLOSED_SWITCHED_OFF = "tables full"): Promise<void> {
    const s = this.state!;
    if (s.phase === "playing") await this.abort("tables_full");
    for (const w of this.ctx.getWebSockets()) {
      try {
        w.close(CLOSE_TABLES_FULL, why);
      } catch {}
    }
    for (let i = 0; i < s.seats.length; i++) {
      if (s.seats[i].kind === "human") s.seats[i] = emptySeat();
      else s.seats[i].next = null;
    }
    s.host = null;
    s.startRequested = false;
    s.tickets = {};
  }

  // --- The hand in the wasm module ---------------------------------------

  /** The Tiến lên hand in play, rebuilt from its seed and moves when the module lost it. */
  private table(): Hand {
    return this.live() as Hand;
  }

  /** The Poker hand in play (see `live`). */
  private poker(): PokerHand {
    return this.live() as PokerHand;
  }

  private board(): BoardHand {
    return this.live() as BoardHand;
  }

  private duel(): DuelHand {
    return this.live() as DuelHand;
  }

  /** The hand in play, of the table's game, rebuilt from its seed and moves when the module lost it. */
  private live(): Hand | PokerHand | BoardHand | DuelHand {
    const h = this.state!.hand!;
    const key = `${h.n}:${h.seed}:${h.moves.length}`;
    if (this.game && this.gameKey === key && this.game.generation === coreGeneration()) return this.game;
    this.dropGame();
    const game = gameOf(this.state!);
    const seed = BigInt(h.seed);
    const g = game === "poker" ? new PokerHand(seed, h.stacks!, h.button!, h.blind!)
      : game === "board" ? new BoardHand(seed, h.seated ?? 0, this.state!.id)
      : isDuel(game) ? new DuelHand(DUELS[game]!, h.starter, this.state!.id)
      : new Hand(seed, h.starter, h.seated ?? 15, h.rules ?? LEGACY_RULES);
    try {
      for (const [seat, move] of h.moves) {
        const r = g.apply(seat, move);
        if (!r.ok) throw new Error(`replay refused: ${r.refusal}`);
      }
    } catch (error) {
      g.free();
      throw error;
    }
    this.game = g;
    this.gameKey = key;
    return g;
  }

  /**
   * Tiến lên auto-finish ("về"): the play the server makes for the human to
   * move when their hand cannot fail (see `Hand.auto`), unless they turned
   * it off. Worked out here, where every hand is known; a client only sees
   * the play once it is made (and the mover, that it is coming).
   */
  private autoMove(turn: number): number | null {
    const s = this.state!;
    if (gameOf(s) !== "tien_len" || s.phase !== "playing" || !s.hand) return null;
    const seat = s.seats[turn];
    if (seat.kind !== "human" || seat.left || this.autoOff(seat.account!)) return null;
    const g = this.table();
    if (this.autoKey !== this.gameKey) {
      this.autoKey = this.gameKey;
      try {
        this.autoPlay = g.view().turn === turn ? g.auto() : null;
      } catch (e) {
        console.error("auto-finish failed", e instanceof Error ? e.message : String(e));
        this.autoPlay = null;
      }
    }
    return this.autoPlay;
  }

  private autoPass(): boolean {
    const s = this.state!;
    if (gameOf(s) !== "tien_len" || s.phase !== "playing" || !s.hand) return false;
    const g = this.table();
    if (this.passKey !== this.gameKey) {
      this.passKey = this.gameKey;
      try {
        this.passNow = g.autoPass();
      } catch (e) {
        console.error("auto-pass failed", e instanceof Error ? e.message : String(e));
        this.passNow = false;
      }
    }
    return this.passNow;
  }

  /** Whether this player's open connection turned auto-finish off (no connection: on). */
  private autoOff(account: string): boolean {
    return this.ctx.getWebSockets(account).some((w) => (w.deserializeAttachment() as SocketMeta | null)?.noAuto === true);
  }

  private dropGame(): void {
    this.game?.free();
    this.game = null;
    this.gameKey = "";
    this.autoKey = "";
    this.autoPlay = null;
    this.passKey = "";
  }

  // --- HTTP from the Worker -----------------------------------------------

  async fetch(req: Request): Promise<Response> {
    return this.exclusive(
      () => this.serve(req),
      () => json({ error: "busy" }, 503),
      () => json({ error: "daily_limit" }, 503),
    );
  }

  private async serve(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/admit" && req.method === "POST") {
      const a = (await req.json()) as AdmitRequest;
      const units = () => (this.state?.requestUnits ?? 0) + this.unitsWithoutState;
      const before = units();
      const res = await this.admit(a);
      const counted = Math.max(0, units() - before);
      if (counted > 0 && this.state && typeof a?.account === "string") {
        const n = Math.max(TABLE_LIMITS.requestsPerJoin, counted);
        const day = dayOf(this.now());
        const owed = { ...this.state.owed };
        for (const key of [a.account, ...(a.guest !== false && a.ipKey ? [`ip:${a.ipKey}`] : [])]) owed[`${day}|${key}`] = (owed[`${day}|${key}`] ?? 0) + n;
        this.state.owed = owed;
      }
      return res;
    }
    if (url.pathname === "/socket") {
      return this.socket(req, url.searchParams.get("ticket") || "");
    }
    this.spend(REQUEST);
    if (url.pathname === "/peek") {
      // For the Worker: whether this private room exists.
      return json({ open: this.state !== null && this.state.phase !== "closed" });
    }
    return json({ error: "not_found" }, 404);
  }

  private async admit(a: AdmitRequest): Promise<Response> {
    const now = this.now();
    const keyDay = Number.isInteger(a?.ipDay) ? a.ipDay! : dayOf(now);
    if (!a || typeof a.account !== "string" || !isRoom(a.room) || (a.game !== undefined && !isGame(a.game))) return json({ error: "bad_request" }, 400);
    if (this.off(a.game) || (this.state && this.off(gameOf(this.state)))) return json({ error: "unknown_room" }, 404);
    if (a.game === "board" && (a.kind !== "private" || (a.create && !isBoardMode(a.mode)))) return json({ error: "bad_game" }, 400);
    if (a.game && isDuel(a.game) && a.kind !== "private") return json({ error: "bad_game" }, 400);
    if (this.stopped()) return json({ error: "tables_full" }, 429);
    const cost = REQUEST * (1 + (Number.isInteger(a.lobby) && a.lobby! > 0 ? a.lobby! : 0));
    let s = this.state;
    if (s && s.phase !== "closed") this.spend(cost);
    if (!s || s.phase === "closed") {
      if (a.resumeOnly || (a.kind === "private" && !a.create)) return json({ error: "unknown_room" }, 404);
      const game: GameId = a.game ?? "tien_len";
      const size = game === "poker" && a.kind === "private" && Number.isInteger(a.size) ? Math.min(6, Math.max(2, a.size!)) : SEATS[game];
      s = this.state = {
        id: a.table,
        game,
        ...(game === "board" ? { mode: a.mode } : {}),
        kind: a.kind,
        room: a.room,
        code: a.kind === "private" ? (a.code ?? null) : null,
        host: a.kind === "private" ? a.account : null,
        ...(a.kind === "private" ? { opener: a.account } : {}),
        createdAt: now,
        seats: Array.from({ length: size }, emptySeat),
        phase: "waiting",
        since: now,
        startRequested: false,
        hand: null,
        hands: 0,
        lastWinner: -1,
        tickets: {},
        kicked: [],
        touched: now,
        reported: "",
        button: 0,
        requestUnits: cost,
      };
      // A private card room opens with bots in the other seats (the host can
      // remove them, or change their level, before START; friends who join
      // take a bot's seat). Public tables fill with bots at the deal.
      if (a.kind === "private" && game !== "board" && !isDuel(game)) {
        for (let i = 1; i < s.seats.length; i++) s.seats[i] = newBot(s, i, botLevel(s, i - 1));
      }
    } else if (a.create) {
      return json({ error: "room_exists" }, 409);
    } else if (a.game && a.game !== gameOf(s)) {
      // A code or link for a room of the other game.
      return json({ error: "wrong_game", game: gameOf(s) }, 409);
    }
    if ((s.kicked ?? []).includes(a.account)) return json({ error: "removed" }, 403);
    if (a.overShare && !this.inHand(a.account)) return json({ error: this.signInHelps(a.guest !== false) ? "guest_share" : "daily_hands" }, 429);
    // Seats reserved by joins whose socket never opened are free again.
    const freed = s.phase !== "playing" && this.freeOfflineSeats(now);
    // Already here: the same seat (a reconnect, another tab).
    let seat = s.seats.findIndex((x) => x.kind === "human" && x.account === a.account);
    let waiting = s.seats.findIndex((x) => x.next?.account === a.account);
    if (!freed && (seat >= 0 || waiting >= 0) && !(seat >= 0 && s.seats[seat].left)) {
      const held = Object.entries(s.tickets).find(([, v]) => v.account === a.account && v.keyHash === a.keyHash && v.ipKey === a.ipKey && v.exp - now >= CLOCK.ticket / 2);
      if (held) return json({ ticket: held[0], seat, waiting, table: s.id, code: s.code, game: gameOf(s), ...this.rulesCard(), reused: true });
    }
    if (seat < 0 && waiting < 0) {
      if (a.resumeOnly) return json({ error: "not_seated" }, 404);
      if (s.shareClosed?.window === shareWindow(now) && s.shareClosed.accounts.includes(a.account)) return json({ error: "daily_hands" }, 429);
      if (seatsLocked(s)) {
        // Between hands only: wait for an empty seat (a private room's host
        // may leave some), or else a bot's.
        waiting = freeSeat(s);
        if (waiting < 0) return json({ error: "table_full" }, 409);
        s.seats[waiting].next = { account: a.account, name: a.name, keyHash: a.keyHash, ipKey: a.ipKey ?? null, ipDay: keyDay, guest: a.guest !== false };
      } else {
        seat = freeSeat(s);
        if (seat < 0) return json({ error: "table_full" }, 409);
        const first = !s.seats.some((x) => x.kind === "human");
        const before = players(s);
        // A seat taken while the results show counts as "play again" pressed:
        // the friend who just arrived is not dealt out for being slow.
        s.seats[seat] = { ...emptySeat(), kind: "human", account: a.account, name: a.name, offlineSince: now, keyHash: a.keyHash, ipKey: a.ipKey ?? null, ipDay: keyDay, guest: a.guest !== false, ready: s.phase === "results", chips: freshChips(s) };
        if (s.phase === "waiting" && first) s.since = now;
        waitAfresh(s, before, now);
      }
    } else if (seat >= 0) {
      const x = s.seats[seat];
      if (x.offlineSince !== null && x.connectedOnce) x.graceUntil = Math.min(x.offlineSince + CLOCK.seatHold + CLOCK.ticket, Math.max(x.graceUntil ?? 0, now + CLOCK.ticket));
      s.seats[seat].name = a.name || s.seats[seat].name;
      s.seats[seat].left = false;
      s.seats[seat].keyHash = a.keyHash;
      if (a.ipKey) {
        s.seats[seat].ipKey = a.ipKey;
        s.seats[seat].ipDay = keyDay;
      }
      s.seats[seat].guest = a.guest !== false;
    }
    if (s.kind === "private" && !s.host) s.host = a.account;
    for (const [t, v] of Object.entries(s.tickets)) if (v.exp < now) delete s.tickets[t];
    const ticket = token();
    s.tickets[ticket] = { account: a.account, name: a.name, exp: now + CLOCK.ticket, keyHash: a.keyHash, ipKey: a.ipKey, guest: a.guest !== false, day: keyDay };
    delete s.closeAt;
    delete s.closeTries;
    s.touched = now;
    await this.commit();
    if (this.stopped()) return json({ error: "tables_full" }, 429);
    return json({ ticket, seat, waiting, table: s.id, code: s.code, game: gameOf(s), ...this.rulesCard() });
  }

  private async socket(req: Request, ticket: string): Promise<Response> {
    const s = this.state;
    const t = s?.tickets[ticket];
    if (req.headers.get("upgrade")?.toLowerCase() !== "websocket" || !s || !t || t.exp < this.now()) {
      this.stray.calls += 1;
      return req.headers.get("upgrade")?.toLowerCase() !== "websocket" ? json({ error: "expected_websocket" }, 426) : json({ error: "bad_ticket" }, 403);
    }
    this.spend(REQUEST);
    delete s.tickets[ticket];
    if ((s.kicked ?? []).includes(t.account)) {
      await this.save();
      return json({ error: "removed" }, 403);
    }
    // A key revoked since the join (signed out, a new recovery code) opens nothing.
    if ((await this.revoked([t.keyHash])).size > 0) {
      await this.save();
      return json({ error: "key_revoked" }, 401);
    }
    const who = { account: t.account, guest: t.guest !== false, ipKey: t.ipKey ?? null };
    const day = t.day ?? dayOf(this.now());
    const took = await this.takeShare(who, TABLE_LIMITS.requestsTakenEvery, day);
    if (took !== "ok" && !this.inHand(t.account)) {
      await this.save();
      return json({ error: took === "old" ? "busy" : this.signInHelps(who.guest) ? "guest_share" : "daily_hands" }, took === "old" ? 503 : 429);
    }
    // One connection per player: a new tab replaces the old one.
    let carried: Pick<SocketMeta, "chat" | "fun" | "over"> = {};
    for (const old of this.ctx.getWebSockets(t.account)) {
      const m = old.deserializeAttachment() as SocketMeta | null;
      if (m) carried = { chat: [...(carried.chat ?? []), ...(m.chat ?? [])].slice(-30), fun: [...(carried.fun ?? []), ...(m.fun ?? [])].slice(-30), over: Math.max(carried.over ?? 0, m.over ?? 0) };
      try {
        old.close(CLOSE_REPLACED, "replaced");
      } catch {
        /* already closed */
      }
    }
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server, [t.account]);
    carried.over = Math.max(carried.over ?? 0, this.traffic.get(t.account)?.over ?? 0);
    server.serializeAttachment({ account: t.account, name: t.name, keyHash: t.keyHash, ipKey: t.ipKey, guest: who.guest, day, left: took === "ok" ? TABLE_LIMITS.requestsTakenEvery : 0, ...(took === "ok" ? {} : { spent: took }), ...carried } satisfies SocketMeta);
    const seat = s.seats.find((x) => x.kind === "human" && x.account === t.account);
    if (seat) {
      seat.offlineSince = null;
      delete seat.graceUntil;
      if (!inBoardGame(s)) seat.timeouts = 0;
      seat.connectedOnce = true;
      seat.keyHash = t.keyHash;
      if (t.ipKey) {
        seat.ipKey = t.ipKey;
        seat.ipDay = day;
      }
    }
    for (const x of s.seats) if (x.next?.account === t.account) x.next.connected = true;
    s.touched = this.now();
    try {
      if (s.phase === "waiting" && s.startRequested) await this.tick();
      else await this.commit();
    } catch (e) {
      if (e instanceof TimedOut) server.close(1013, "busy");
      throw e;
    }
    this.send(server, t.account);
    if (s.kind === "private" && !s.chatOff && this.chatLog.length > 0 && this.inRoom(t.account)) this.reply(server, { t: "chatlog", lines: this.chatLog });
    return new Response(null, { status: 101, webSocket: client });
  }

  // --- WebSocket events (hibernation API) ---------------------------------

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    return this.exclusive(
      async () => {
        try {
          await this.message(ws, raw);
        } catch (e) {
          if (!(e instanceof TimedOut)) this.overrun(ws);
          throw e;
        }
        this.overrun(ws);
      },
      () => this.overrun(ws),
      () => {
        try {
          ws.close(CLOSE_TABLES_FULL, "daily limit");
        } catch {}
      },
    );
  }

  private overrun(ws: WebSocket): void {
    const meta = ws.deserializeAttachment() as SocketMeta | null;
    const tr = meta && this.traffic.get(meta.account);
    if (!tr || tr.n - tr.moves <= SOCKET_LIMITS.messagesPer10s || tr.over === tr.window) return;
    const again = tr.window - tr.over < SOCKET_LIMITS.softGapWindows;
    tr.over = tr.window;
    if (again) tr.n = SOCKET_LIMITS.hardPer10s;
    if (ws.readyState !== WebSocket.OPEN) return;
    ws.serializeAttachment({ ...meta, over: tr.window } satisfies SocketMeta);
    if (again) ws.close(CLOSE_TOO_MANY, "too many messages");
  }

  private async message(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const meta = ws.deserializeAttachment() as SocketMeta | null;
    const s = this.state;
    if (!meta) return ws.close(CLOSE_NO_TABLE, "no table");
    if (!s || s.phase === "closed" || ws.readyState !== WebSocket.OPEN) {
      ws.serializeAttachment({ ...meta, stray: (meta.stray ?? 0) + 1 } satisfies SocketMeta);
      if (ws.readyState === WebSocket.OPEN) ws.close(CLOSE_NO_TABLE, "no table");
      return;
    }
    if (!meta.spent && (meta.left ?? 0) <= 0) {
      const took = await this.takeShare({ account: meta.account, guest: meta.guest !== false, ipKey: meta.ipKey ?? null }, TABLE_LIMITS.requestsTakenEvery, meta.day ?? dayOf(this.now()));
      if (took === "ok") meta.left = TABLE_LIMITS.requestsTakenEvery;
      else meta.spent = took;
    }
    if (meta.spent) {
      if (!this.inHand(meta.account)) {
        ws.serializeAttachment({ ...meta, stray: (meta.stray ?? 0) + 1 } satisfies SocketMeta);
        const old = meta.spent === "old" || (meta.day ?? dayOf(this.now())) < dayOf(this.now());
        return ws.close(old ? 1013 : this.signInHelps(meta.guest !== false) ? CLOSE_GUEST_SHARE : CLOSE_DAILY_HANDS, old ? "come back" : "daily hands");
      }
      meta.stray = (meta.stray ?? 0) + 1;
    } else {
      meta.left = (meta.left ?? 0) - 1;
      meta.units = (meta.units ?? 0) + 1;
    }
    ws.serializeAttachment(meta);
    const now = this.now();
    const window = Math.floor(now / 10_000);
    let tr = this.traffic.get(meta.account);
    if (!tr || tr.window !== window) {
      tr = { window, n: 0, refused: 0, moves: 0, left: false, over: Math.max(tr?.over ?? 0, meta.over ?? 0) };
      this.traffic.set(meta.account, tr);
    }
    if (++tr.n > SOCKET_LIMITS.hardPer10s) return ws.close(CLOSE_TOO_MANY, "too many messages");
    const traffic = tr;
    let kind: string | null = null;
    // A refusal answers; too many in a row close the socket.
    const refuse = (reason: string) => {
      this.reply(ws, kind ? { t: "refused", reason, for: kind } : { t: "refused", reason });
      if (++traffic.refused > SOCKET_LIMITS.refusalsPer10s) ws.close(CLOSE_TOO_MANY, "too many refused messages");
    };
    const already = () => this.reply(ws, { t: "refused", reason: "already" });
    // Actions other than moves are counted for the whole table, so no set of
    // sockets can turn them into a stream of storage writes.
    const action = (): boolean => {
      const minute = Math.floor(now / 60_000);
      if (this.actions.minute !== minute) this.actions = { minute, n: 0 };
      if (++this.actions.n > TABLE_LIMITS.actionsPerMinute) {
        refuse("busy");
        return false;
      }
      return true;
    };
    const size = typeof raw === "string" ? raw.length : raw.byteLength;
    if (size > SOCKET_LIMITS.maxBytes || typeof raw !== "string") return ws.close(CLOSE_TOO_LARGE, "message too large");
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw);
      if (!msg || typeof msg !== "object" || Array.isArray(msg)) throw new Error();
    } catch {
      return this.reply(ws, { t: "error", code: "bad_message" });
    }
    if (isDuel(gameOf(s)) && s.phase === "playing" && now >= this.dueAt(this.turnNow())) await this.tick();
    const seatIndex = s.seats.findIndex((x) => x.kind === "human" && x.account === meta.account);
    if (typeof msg.t === "string" && msg.t.length <= 16) kind = msg.t;
    const exempt = ["ping", "play", "pass", "act"].includes(kind ?? "") || (kind === "leave" && !traffic.left);
    if (traffic.n - traffic.moves > SOCKET_LIMITS.messagesPer10s && !exempt) return this.reply(ws, kind ? { t: "refused", reason: "too_fast", for: kind } : { t: "refused", reason: "too_fast" });
    // A start that one player alone cannot use never locks the room's setup.
    if (s.phase === "waiting" && s.startRequested && s.kind === "private" && players(s) < 2) s.startRequested = false;
    if (seatIndex >= 0 && (gameOf(s) !== "board" || s.phase !== "playing") && (kind === "again" || (s.host === meta.account && HOST_COMMANDS.includes(kind ?? "")))) isHere(s.seats[seatIndex]);
    if (this.passAwayHost()) {
      await this.commit();
      meta.sent = (ws.deserializeAttachment() as SocketMeta).sent;
    }
    switch (msg.t) {
      case "ping":
        return this.reply(ws, { t: "pong" });
      case "board":
      case "play":
      case "pass":
      case "act": {
        if (seatIndex < 0 || s.phase !== "playing" || !s.hand) return refuse("not_playing");
        if (msg.ply !== s.hand.moves.length) return refuse("stale");
        let move: number;
        const game = gameOf(s);
        if (game === "tien_len" && msg.t === "pass") move = PASS;
        else if (game === "tien_len" && msg.t === "play" && isMask(msg.cards)) move = msg.cards;
        else if (game === "poker" && msg.t === "act" && isPokerMove(msg.move)) move = msg.move;
        else if (game === "board" && msg.t === "board") {
          if (msg.hand !== s.hand.n) return refuse("stale");
          if (!isBoardStep(msg.step)) return refuse("bad_input");
          if (now - s.hand.turnSince < CLOCK.boardStep) return this.reply(ws, { t: "refused", reason: "too_fast", for: kind });
          move = msg.step;
        }
        else if (isDuel(game) && msg.t === "act" && isDuelMove(msg.move)) {
          if (this.turnNow() === seatIndex && now - s.hand.turnSince < CLOCK.duelMove) return this.reply(ws, { t: "refused", reason: "too_fast", for: kind });
          move = msg.move;
        }
        else return refuse("bad_input");
        const r = this.move(seatIndex, move, false);
        if (r) {
          // Refused: nothing changed. Send the state again so the page is in step.
          refuse(r);
          return this.send(ws, meta.account);
        }
        s.seats[seatIndex].timeouts = 0;
        s.seats[seatIndex].left = false;
        isHere(s.seats[seatIndex]);
        await this.tick();
        traffic.moves += 1;
        return;
      }
      case "back": {
        if (seatIndex < 0 || !inBoardGame(s)) return refuse("not_now");
        const seat = s.seats[seatIndex];
        if (seat.timeouts < AWAY_AFTER) return already();
        if ((seat.backs ?? 0) >= BOARD_BACKS) return this.reply(ws, { t: "refused", reason: "spent", for: kind });
        seat.backs = (seat.backs ?? 0) + 1;
        seat.timeouts = AWAY_AFTER - 1;
        return this.commit();
      }
      case "start":
        if (s.kind !== "private" || s.host !== meta.account) return refuse("not_host");
        if (s.phase === "waiting" && s.startRequested) {
          already();
          return this.startNow();
        }
        if (s.phase !== "waiting") return refuse("not_now");
        // The host's own setup is dealt: at least two at the table.
        if (players(s) < 2 || (isDuel(gameOf(s)) && !bothHere(s))) return refuse("too_few");
        if (!action()) return;
        s.startRequested = true;
        return this.startNow();
      case "seat": {
        // The host of a private room sets up a seat before a hand: a bot of
        // a level ({"bot":0..2}; Poker 0..1) on an empty or bot seat, or no
        // bot ({"bot":-1}) to leave it empty. Never a person's seat, never
        // a seat someone is waiting for, never during a hand.
        if (s.kind !== "private" || s.host !== meta.account) return refuse("not_host");
        if (seatsLocked(s) || s.startRequested) return refuse("not_now");
        const i = msg.seat;
        const level = msg.bot;
        if (typeof i !== "number" || !Number.isInteger(i) || i < 0 || i >= s.seats.length) return refuse("bad_seat");
        if (typeof level !== "number" || !Number.isInteger(level) || level < -1 || level > MAX_BOT_LEVEL[gameOf(s)]) return refuse("bad_input");
        const target = s.seats[i];
        if (target.kind === "human" || target.next) return refuse("bad_seat");
        // Nothing to change: no write.
        if ((level < 0 && target.kind === "empty") || (target.kind === "bot" && target.level === level)) return already();
        // The cap bounds writes; it never stands between a host and a table
        // that can start: a bot added while fewer than two sit is always taken.
        const needed = level >= 0 && target.kind === "empty" && players(s) < 2;
        if (!needed && (s.seatChanges ?? 0) >= TABLE_LIMITS.seatChangesPerHand) return refuse("busy");
        if (!action()) return;
        s.seatChanges = (s.seatChanges ?? 0) + 1;
        const before = players(s);
        if (level < 0) s.seats[i] = emptySeat();
        else if (target.kind === "bot") target.level = level;
        else s.seats[i] = newBot(s, i, level);
        // The room can no longer deal: its 30 minutes to close count from now.
        if (s.phase === "waiting" && before >= 2 && players(s) < 2) s.since = now;
        waitAfresh(s, before, now);
        s.touched = now;
        await this.commit();
        return;
      }
      case "practice": {
        if (gameOf(s) === "board" || isDuel(gameOf(s))) return refuse("bad_input");
        // The host of a private room picks practice amounts before a hand:
        // Tiến lên points per unit ({"points"}), Poker starting chips and
        // big blind ({"chips","blind"}). Only from PRACTICE's lists; never
        // coins (stakes keep the room's tier caps).
        if (s.kind !== "private" || s.host !== meta.account) return refuse("not_host");
        if (s.phase === "playing" || s.startRequested) return refuse("not_now");
        const poker = gameOf(s) === "poker";
        const next = { ...(s.practice ?? {}) };
        if (poker) {
          const chips = msg.chips;
          const blind = msg.blind;
          if (typeof chips !== "number" || typeof blind !== "number" || !PRACTICE.chips.includes(chips) || !PRACTICE.blinds.includes(blind) || blind * 10 > chips) return refuse("bad_input");
          if (chips === freshChips(s) && blind === bigBlind(s)) return already();
          next.chips = chips;
          next.blind = blind;
        } else {
          const points = msg.points;
          if (typeof points !== "number" || !PRACTICE.points.includes(points)) return refuse("bad_input");
          if (points === practicePoints(s)) return already();
          next.points = points;
        }
        if ((s.seatChanges ?? 0) >= TABLE_LIMITS.seatChangesPerHand) return refuse("busy");
        if (!action()) return;
        s.seatChanges = (s.seatChanges ?? 0) + 1;
        const fresh = poker && next.chips !== freshChips(s);
        s.practice = next;
        // New starting chips: every seat starts again from them (practice chips only).
        if (fresh) for (const x of s.seats) if (x.kind !== "empty") x.chips = next.chips;
        s.touched = now;
        await this.commit();
        return;
      }
      case "rules": {
        // The host of a private Tiến lên room chooses the rule options for
        // the next hand ({"rules": bits}, see RULES): before START or between
        // hands, never during one (a hand keeps the options it was dealt
        // with). Each change is a storage write, so it shares the seat
        // changes' budget.
        if (s.kind !== "private" || s.host !== meta.account) return refuse("not_host");
        if (gameOf(s) !== "tien_len") return refuse("bad_input");
        if (s.phase === "playing" || s.startRequested) return refuse("not_now");
        if (!isRuleBits(msg.rules)) return refuse("bad_input");
        if (msg.rules === (s.tlRules ?? RULES.defaults)) return already();
        if ((s.seatChanges ?? 0) >= TABLE_LIMITS.seatChangesPerHand) return refuse("busy");
        if (!action()) return;
        s.seatChanges = (s.seatChanges ?? 0) + 1;
        s.tlRules = msg.rules;
        s.touched = now;
        await this.commit();
        return;
      }
      case "setup": {
        if (s.kind !== "private" || s.host !== meta.account) return refuse("not_host");
        if (s.phase === "waiting") return already();
        if (s.phase !== "results") return refuse("not_now");
        if (!action()) return;
        s.seatChanges = (s.seatChanges ?? 0) + 1;
        this.betweenHands(now);
        s.phase = "waiting";
        s.since = now;
        s.startRequested = false;
        s.touched = now;
        return this.tick();
      }
      case "kick": {
        // The host of a private room removes a player (a squatter, someone
        // who wandered off): between hands only, and they cannot come back.
        if (s.kind !== "private" || s.host !== meta.account) return refuse("not_host");
        if (s.phase === "playing") return refuse("not_now");
        const target = typeof msg.seat === "number" ? s.seats[msg.seat] : undefined;
        if (!target || target.kind !== "human" || !target.account || target.account === meta.account || target.account === s.opener) return refuse("bad_seat");
        if (!action()) return;
        const gone = target.account;
        s.kicked = [...(s.kicked ?? []), gone].slice(-500);
        for (const [k, tk] of Object.entries(s.tickets)) if (tk.account === gone) delete s.tickets[k];
        for (const w of this.ctx.getWebSockets(gone)) {
          try {
            w.close(CLOSE_REMOVED, "removed");
          } catch {
            /* closed */
          }
        }
        await this.leave(gone);
        return;
      }
      case "auto": {
        // A player turns auto-finish (Tiến lên) on or off for this
        // connection. Kept with the socket, not in storage: no write, so no
        // stream of writes (security review H1); the page sends it again on
        // a new connection.
        if (typeof msg.on !== "boolean") return refuse("bad_input");
        if (!meta.noAuto === msg.on) return refuse("not_now");
        ws.serializeAttachment({ ...meta, noAuto: !msg.on } satisfies SocketMeta);
        this.autoKey = "";
        // Turned on during the player's own turn: the alarm comes forward to
        // the short beat (an alarm write, charged to the hand in play).
        if (s.phase === "playing") await this.schedule();
        return this.send(ws, meta.account);
      }
      case "react": {
        // A preset reaction, by number: nothing typed, nothing to moderate.
        if (seatIndex < 0 || !Number.isInteger(msg.id) || (msg.id as number) < 0 || (msg.id as number) >= REACTIONS) {
          return refuse("bad_reaction");
        }
        const last = this.reacted.get(meta.account) ?? 0;
        if (now - last < REACTION_GAP_MS) return refuse("too_soon");
        this.reacted.set(meta.account, now);
        // A player who reacts is at the table: no longer "away".
        if (!inBoardGame(s)) s.seats[seatIndex].timeouts = 0;
        const out = JSON.stringify({ t: "react", seat: seatIndex, id: msg.id });
        for (const w of this.ctx.getWebSockets()) {
          try {
            w.send(out);
          } catch {
            /* closed */
          }
        }
        return;
      }
      case "chat": {
        if (s.kind !== "private") return refuse("chat_private_only");
        if (s.chatOff) return refuse("chat_off");
        const waitingAt = s.seats.findIndex((x) => x.next?.account === meta.account);
        if (seatIndex < 0 && waitingAt < 0) return refuse("not_seated");
        if (typeof msg.text !== "string") return refuse("bad_input");
        if (chatLength(msg.text.normalize("NFC")) > CHAT_LIMITS.maxChars) return refuse("too_long");
        if (unsupportedEmoji(msg.text)) return refuse("emoji_unsupported");
        const clean = cleanChat(msg.text);
        if (clean.length === 0) return refuse("empty");
        const took = this.chatLimits.take(meta.account, now, meta.chat);
        if (!took.ok) return refuse(took.reason);
        try {
          ws.serializeAttachment({ ...meta, chat: took.times });
        } catch {
        }
        const name = seatIndex >= 0 ? s.seats[seatIndex].name : s.seats[waitingAt].next!.name;
        const line: ChatLine = { seat: seatIndex, name, text: maskChat(clean), at: now };
        this.chatLog = [...this.chatLog, line].slice(-CHAT_LIMITS.history);
        const out = JSON.stringify({ t: "chat", ...line });
        for (const w of this.roomSockets()) {
          try {
            w.send(out);
          } catch {
          }
        }
        return;
      }
      case "sticker":
      case "throw": {
        if (s.funOff) return refuse("fun_off");
        if (seatIndex < 0) return refuse("not_seated");
        const id = msg.t === "sticker" ? msg.id : msg.item;
        const count = msg.t === "sticker" ? STICKERS : THROWABLES;
        if (!Number.isInteger(id) || (id as number) < 0 || (id as number) >= count) return refuse("bad_input");
        let to = -1;
        if (msg.t === "throw") {
          to = msg.to as number;
          if (!Number.isInteger(to) || to < 0 || to >= s.seats.length || to === seatIndex || s.seats[to].kind === "empty") return refuse("bad_seat");
        }
        const took = this.funLimits.take(meta.account, now, meta.fun);
        if (!took.ok) return refuse(took.reason);
        try {
          ws.serializeAttachment({ ...meta, fun: took.times });
        } catch {
        }
        const out = JSON.stringify(msg.t === "sticker" ? { t: "sticker", seat: seatIndex, id } : { t: "throw", seat: seatIndex, to, item: id });
        for (const w of this.ctx.getWebSockets()) {
          try {
            w.send(out);
          } catch {
          }
        }
        return;
      }
      case "funcfg": {
        if (s.kind !== "private" || s.host !== meta.account) return refuse("not_host");
        if (typeof msg.on !== "boolean") return refuse("bad_input");
        if (!s.funOff === msg.on) return refuse("not_now");
        if ((s.seatChanges ?? 0) >= TABLE_LIMITS.seatChangesPerHand) return refuse("busy");
        if (!action()) return;
        s.seatChanges = (s.seatChanges ?? 0) + 1;
        s.funOff = !msg.on;
        return this.commit();
      }
      case "chatcfg": {
        if (s.kind !== "private" || s.host !== meta.account) return refuse("not_host");
        if (typeof msg.on !== "boolean") return refuse("bad_input");
        if (!s.chatOff === msg.on) return refuse("not_now");
        if ((s.seatChanges ?? 0) >= TABLE_LIMITS.seatChangesPerHand) return refuse("busy");
        if (!action()) return;
        s.seatChanges = (s.seatChanges ?? 0) + 1;
        s.chatOff = !msg.on;
        if (s.chatOff) this.chatLog = [];
        return this.commit();
      }
      case "again": {
        // "Play again": the same table and seats. Also how someone whose seat
        // was given up sits down again.
        if (s.phase !== "results" && s.phase !== "waiting") return refuse("not_now");
        if (seatIndex >= 0) {
          // Already ready (or waiting, where it means nothing): no change, no write.
          if (s.seats[seatIndex].ready) return already();
          if (s.phase === "waiting") return refuse("not_now");
          if (!action()) return;
          s.seats[seatIndex].ready = true;
          s.seats[seatIndex].timeouts = 0;
        } else if (!s.seats.some((x) => x.next?.account === meta.account)) {
          if (seatsLocked(s)) return refuse("not_now");
          if ((s.kicked ?? []).includes(meta.account)) return refuse("removed");
          const free = freeSeat(s);
          if (free < 0) return refuse("table_full");
          if (!action()) return;
          // The same cap on tables per account as a join through the Worker.
          let allowed: boolean;
          try {
            allowed = await this.lobbyAllows(meta.account);
          } catch (e) {
            if (e instanceof TimedOut) refuse("busy");
            throw e;
          }
          if (!allowed) return refuse("too_many_tables");
          const before = players(s);
          s.seats[free] = { ...emptySeat(), kind: "human", account: meta.account, name: meta.name ?? "", ready: true, connectedOnce: true, keyHash: meta.keyHash ?? null, ipKey: meta.ipKey ?? null, ipDay: meta.day, guest: meta.guest !== false, chips: freshChips(s) };
          if (s.phase === "waiting" && !s.seats.some((x, i) => i !== free && x.kind === "human")) s.since = now;
          waitAfresh(s, before, now);
          // A private room whose host is gone gets one again: never a room
          // with nobody who can START.
          if (s.kind === "private" && !s.host) s.host = meta.account;
        }
        return this.tick();
      }
      case "leave":
        await this.leave(meta.account);
        traffic.left = true;
        try {
          ws.close(1000, "left");
        } catch {
          /* closed */
        }
        return;
      default:
        this.reply(ws, { t: "error", code: "unknown_message" });
        if (++traffic.refused > SOCKET_LIMITS.refusalsPer10s) ws.close(CLOSE_TOO_MANY, "too many refused messages");
        return;
    }
  }

  private async startNow(): Promise<void> {
    const s = this.state!;
    try {
      await this.tick();
    } catch (e) {
      if (e instanceof TimedOut || s.phase !== "waiting" || dailyLimitOf(e)) throw e;
      console.error("start failed", e instanceof Error ? e.message : String(e));
      s.startRequested = false;
      await this.commit();
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    const meta = ws.deserializeAttachment() as SocketMeta | null;
    // A hibernating socket's close is answered by the object, or the page waits and sees 1006: https://developers.cloudflare.com/workers/runtime-apis/websockets/#state-and-error-behavior
    try {
      if (code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code)) ws.close(code, reason);
      else ws.close();
    } catch {
      try {
        ws.close();
      } catch {}
    }
    return this.exclusive(() => this.closed(ws, meta), () => undefined);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    return this.exclusive(() => this.closed(ws, null), () => undefined);
  }

  private async closed(ws: WebSocket, early: SocketMeta | null): Promise<void> {
    const meta = (ws.deserializeAttachment() as SocketMeta | null) ?? early;
    const s = this.state;
    if (!meta) return;
    this.stray.messages += meta.stray ?? 0;
    const units = (meta.units ?? 0) + (meta.gone ? 0 : REQUEST);
    if (units > 0) {
      const heir = this.ctx.getWebSockets().find((w) => w !== ws && w.readyState === WebSocket.OPEN);
      const kept = heir?.deserializeAttachment() as SocketMeta | null | undefined;
      if (heir && kept) heir.serializeAttachment({ ...kept, units: (kept.units ?? 0) + units } satisfies SocketMeta);
      else {
        this.spend(units);
        this.lastSaved = "";
      }
    }
    try {
      ws.serializeAttachment({ ...meta, units: 0, stray: 0, gone: true } satisfies SocketMeta);
    } catch {}
    if (!s) {
      const b = this.billing();
      try {
        if (b.statements.length > 0) b.done(await this.db.batch(b.statements));
      } catch (e) {
        if (dailyLimitOf(e)) throw e;
        console.error("billing table writes failed", e instanceof Error ? e.message : String(e));
      }
      return;
    }
    const open = this.ctx.getWebSockets(meta.account).filter((w) => w !== ws && w.readyState === WebSocket.OPEN);
    if (open.length > 0) return;
    const seat = s.seats.find((x) => x.kind === "human" && x.account === meta.account);
    if (seat && seat.offlineSince === null) {
      seat.offlineSince = this.now();
      delete seat.graceUntil;
    }
    if (s.phase === "results") await this.tick();
    else await this.commit(true);
  }

  async alarm(): Promise<void> {
    // The alarm that just ran is gone: the next one must be set even if it is
    // at the same time as before.
    this.lastAlarm = undefined;
    this.byAlarm = true;
    return this.exclusive(async () => {
      this.spend(REQUEST);
      this.handCost();
      await this.tick();
      // Only alarms that found nothing to do count for the safety net: the
      // 1.5 s turns of away or offline players are real moves. Nor do alarms
      // that ran early (an alarm kept from an earlier deadline, see
      // `schedule`, finds the next one still ahead): a loop is an alarm that
      // keeps finding something due now and doing nothing about it.
      const earlyAlarm = this.runPending() || (this.nextDue !== null && this.nextDue > Date.now() + MIN_ALARM_MS);
      if (!this.lastTickMoved && !earlyAlarm) {
        const minute = Math.floor(Date.now() / 60_000);
        if (this.alarmRuns.minute !== minute) this.alarmRuns = { minute, n: 0 };
        this.alarmRuns.n += 1;
      }
    }, () => undefined);
  }

  // --- The state machine ---------------------------------------------------

  /**
   * At a new instance's first event, at the first event after a timed-out
   * event, and at the event that reads the state again after a daily-limit
   * stop (and again at the next event if recovery itself failed): finishes
   * what was cut short. Stakes
   * being held when the object stopped are refunded (the hand goes on
   * without stakes); a settlement cut short is sent again (settling twice is
   * refused by the escrow, so this is safe); a hand not over that a
   * daily-limit stop cut, or whose turn began more than `CLOCK.turn` plus
   * `CLOCK.cutShort` ago, is aborted, its stakes refunded once; weekly
   * points still queued are sent again (banking twice changes nothing), or
   * dropped while `TABLE_POINTS` is off, the state saved only when that
   * changed the queue, and the players told what was banked; a daily limit
   * met there stops the table before the event goes on.
   */
  private async recover(): Promise<void> {
    if (this.recovered) return;
    this.markGoneOffline();
    if (this.wake && this.state) {
      const { saved, stored } = this.wake;
      this.wake = null;
      const firing = this.byAlarm && stored === null;
      const lost = firing ? saved === null || saved > Date.now() || Date.now() - saved > ALARM_LATE_MS : stored !== saved && !(stored === null && saved !== null && saved <= Date.now());
      if (lost) {
        this.countWrite(1);
        this.state.alarmAt = stored;
      }
    }
    const h = this.state?.hand;
    if (h && h.escrow === "holding" && h.ref) {
      await refund(this.db, h.ref, this.now());
      h.escrow = "refunded";
      h.staked = [];
      await this.save();
    } else if (h && h.escrow === "settling") {
      await this.endHand();
      await this.commit();
    }
    const s = this.state;
    if (s?.phase === "playing" && s.hand && !this.handOver() && (this.voidOnReload || this.now() - (s.hand.shownAt ?? s.hand.turnSince) > CLOCK.turn[gameOf(s)] + CLOCK.cutShort)) {
      await this.abort("tables_full");
      await this.commit();
    }
    this.voidOnReload = false;
    if (this.state?.credits?.length) {
      const changed = await this.creditSoftly();
      if (this.spentInBill) throw this.spentInBill;
      if (changed) await this.save();
      this.broadcast();
    }
    // Only once it all went through: a failure is tried again on the next event.
    this.recovered = true;
  }

  private off(game: GameId | undefined): boolean {
    return game !== undefined && ((game === "board" && this.env.TABLE_BOARD !== "on") || (isDuel(game) && this.env.TABLE_DUEL !== "on"));
  }

  private boardWritesMost(): number {
    const asked = this.env.ALLOW_LOCALHOST === "true" ? Number(this.env.BOARD_WRITES_MOST) : 0;
    return asked > 0 ? Math.min(asked, TABLE_LIMITS.boardWritesMost) : TABLE_LIMITS.boardWritesMost;
  }

  private async closeWhenOff(): Promise<void> {
    const s = this.state;
    if (!s || !this.off(gameOf(s)) || s.phase === "closed" || !this.occupied()) return;
    await this.endAtStop(CLOSED_SWITCHED_OFF);
    await this.commit();
  }

  private rulesCard(): { mode?: string; rules?: number } {
    const s = this.state!;
    if (isDuel(gameOf(s))) return { rules: duelRules() };
    return gameOf(s) === "board" ? { mode: s.mode, rules: boardRules() } : {};
  }

  private async replayable(): Promise<void> {
    const s = this.state;
    if (s?.phase !== "playing" || !s.hand) return;
    if ((gameOf(s) === "board" && s.hand.build !== boardBuild()) || (isDuel(gameOf(s)) && s.hand.build !== String(duelRules()))) {
      await this.abort("rules_changed");
      return this.commit();
    }
    try {
      this.live();
    } catch (e) {
      console.error("hand replay failed", e instanceof Error ? e.message : String(e));
      await this.abort("rules_error");
      await this.commit();
    }
  }

  /** Runs everything that is due, then sets the alarm for what comes next. */
  async tick(chain = 0, hand = -1): Promise<void> {
    const s = this.state;
    if (!s) return;
    this.lastTickMoved = false;
    for (let guard = 0; guard < 200; guard++) {
      const now = this.now();
      if (s.phase === "closed") break;
      if (this.stopped() && this.occupied()) await this.endAtStop();
      if (s.phase === "waiting") {
        this.freeOfflineSeats(now);
        const humans = s.seats.filter((x) => x.kind === "human");
        if (humans.length === 0) {
          // Nobody seated for a while: the table closes, and so do any
          // sockets still watching it.
          if (now - s.touched > CLOCK.idleClose && now >= (s.closeAt ?? 0)) await this.close();
          break;
        }
        const fill = s.kind === "public" ? CLOCK.publicFill : CLOCK.privateFill;
        const someoneHere = humans.some((x) => x.offlineSince === null);
        // A private room deals its host's setup, so it needs two at the table.
        const duel = isDuel(gameOf(s));
        const enough = duel ? bothHere(s) : s.kind === "public" || players(s) >= 2;
        // A start asked for (or kept from results with everyone offline)
        // cannot be honoured with one at the table: drop it, so the host can
        // set up the room again (code review #1: a stuck room).
        if (!enough && s.startRequested) s.startRequested = false;
        // A room that cannot deal does not wait for ever (security review L2).
        if ((!enough || duel) && now - s.since > CLOCK.lonely && now >= (s.closeAt ?? 0)) {
          await this.close();
          break;
        }
        if (someoneHere && enough && (s.startRequested || (!duel && now - s.since >= fill))) {
          await this.startHand();
          continue;
        }
        break;
      }
      if (s.phase === "playing") {
        const h = s.hand!;
        if (this.handOver()) {
          await this.endHand();
          continue;
        }
        if (gameOf(s) === "board" && s.seats.every((x) => x.kind !== "human" || absent(x, now))) {
          await this.abandon(now);
          continue;
        }
        if (gameOf(s) === "board" && s.near === utcDayOf(now)) {
          await this.abort("tables_full");
          continue;
        }
        if (gameOf(s) === "board" && (now - h.startedAt > CLOCK.handMax || (h.writes ?? 0) >= this.boardWritesMost())) {
          await this.endBoard(true);
          continue;
        }
        if (isDuel(gameOf(s)) && now - h.startedAt > CLOCK.handMax) {
          await this.endDuel(-1, DUEL_LONG);
          continue;
        }
        if (now - h.startedAt > CLOCK.handMax) {
          await this.abort("too_long");
          continue;
        }
        const turn = this.turnNow();
        // This player had a turn in this hand (for the idle rule).
        if (s.seats[turn].kind === "human") s.seats[turn].offered = true;
        const due = this.dueAt(turn);
        if (now < due) {
          if (s.seats[turn].kind === "bot" && !this.runPending()) {
            const n = s.hand!.n;
            const start = chain % CHAIN_MOVES === 0 || n !== hand || gameOf(s) === "board";
            if (start) await this.billSoftly(false);
            if (this.stopped() && this.occupied()) continue;
            this.passAwayHost();
            await this.schedule(true);
            if (start) {
              await this.save();
              await this.report();
            }
            this.broadcast();
            const wait = Math.max(0, due - this.now());
            const runAt = Date.now() + wait;
            this.runAt = runAt;
            this.later(wait, () => {
              if (this.runAt === runAt) this.runAt = null;
              this.exclusive(() => this.tick(chain + 1, n), () => undefined).catch((e) => console.error("bot run failed", e instanceof Error ? e.message : String(e)));
            });
            return;
          }
          break;
        }
        if (isDuel(gameOf(s))) {
          if (s.seats.every((x) => x.offlineSince !== null)) await this.abort("abandoned");
          else await this.endDuel(1 - turn, DUEL_LATE);
          this.lastTickMoved = true;
          continue;
        }
        const seat = s.seats[turn];
        if (this.autoPass()) {
          const acted = seat.acted;
          let refused: string | null;
          try {
            refused = this.move(turn, PASS, seat.kind === "bot");
          } catch (e) {
            console.error("auto-pass move failed", e instanceof Error ? e.message : String(e));
            refused = "rules_error";
          }
          seat.acted = acted;
          if (refused) await this.abort("rules_error");
          this.lastTickMoved = true;
          continue;
        }
        const auto = this.autoMove(turn);
        if (auto !== null) {
          const acted = seat.acted;
          let refused: string | null;
          try {
            refused = this.move(turn, auto, false);
          } catch (e) {
            console.error("auto-finish move failed", e instanceof Error ? e.message : String(e));
            refused = "rules_error";
          }
          seat.acted = acted;
          if (refused) await this.abort("rules_error");
          else s.hand!.last!.auto = true;
          this.lastTickMoved = true;
          continue;
        }
        const here = seat.offlineSince === null && !seat.left;
        const waited = here || (gameOf(s) === "board" && now - h.turnSince > 2 * CLOCK.away);
        if (seat.kind === "human" && waited && seat.timeouts < AWAY_AFTER) seat.timeouts += 1;
        if (seat.kind === "human" && here) seat.missed = (seat.missed ?? 0) + 1;
        else if (seat.kind === "human" && gameOf(s) === "board") seat.missedOffline = (seat.missedOffline ?? 0) + 1;
        const level = seat.kind === "bot" ? seat.level : 1;
        let refused: string | null;
        try {
          let move: number;
          if (gameOf(s) === "poker") move = seat.kind === "bot" ? this.poker().bot(level, botSeed(h.seed, h.moves.length)) : this.poker().standIn(turn);
          else if (gameOf(s) === "board") move = this.board().bot();
          else move = this.table().bot(level, botSeed(h.seed, h.moves.length));
          refused = this.move(turn, move, true);
        } catch (e) {
          console.error("bot move failed", e instanceof Error ? e.message : String(e));
          await this.abort("rules_error");
          this.lastTickMoved = true;
          continue;
        }
        if (refused) {
          await this.abort("rules_error");
        }
        this.lastTickMoved = true;
        continue;
      }
      if (s.phase === "results") {
        const here = s.seats.filter((x) => x.kind === "human" && x.offlineSince === null && !x.left);
        const duel = isDuel(gameOf(s));
        const allReady = here.length > 0 && here.every((x) => x.ready) && (!duel || here.length === players(s));
        if (now - s.since < resultsTime(s) && !allReady) break;
        this.betweenHands(now);
        if (duel && !(allReady && bothHere(s))) {
          s.phase = "waiting";
          s.since = now;
          s.startRequested = false;
          continue;
        }
        if (s.seats.some((x) => x.kind === "human")) {
          if (s.kind === "private" && players(s) < 2) {
            // Alone at a private room (the others left): back to the
            // waiting room, where the host can add a bot.
            s.phase = "waiting";
            s.since = now;
            s.startRequested = false;
            continue;
          }
          if (s.seats.some((x) => x.kind === "human" && x.offlineSince === null)) {
            await this.startHand();
            continue;
          }
          // Everyone is offline: wait for them (their seats are held).
          s.phase = "waiting";
          s.since = now;
          s.startRequested = s.kind === "public" || players(s) >= 2;
          continue;
        }
        s.phase = "waiting";
        s.since = now;
        s.startRequested = false;
        for (let i = 0; i < s.seats.length; i++) if (s.seats[i].kind === "bot") s.seats[i] = emptySeat();
        continue;
      }
      break;
    }
    await this.commit(true);
  }

  /** When the seat to move must have moved (or a bot moves for it). */
  private dueAt(turn: number, auto = true): number {
    const s = this.state!;
    const seat = s.seats[turn];
    const since = s.hand!.turnSince;
    if (isDuel(gameOf(s))) return since + CLOCK.turn[gameOf(s)];
    if (seat.kind === "bot") return since + CLOCK.bot;
    if (this.autoPass() || (auto && this.autoMove(turn) !== null)) return since + CLOCK.auto;
    if (seat.left || seat.offlineSince !== null || seat.timeouts >= AWAY_AFTER) return since + CLOCK.away;
    return (s.hand!.shownAt ?? since) + CLOCK.turn[gameOf(s)];
  }

  private handOver(): boolean {
    if (isDuel(gameOf(this.state!))) return this.duel().now().over;
    if (gameOf(this.state!) === "board") return this.board().now().over;
    return gameOf(this.state!) === "poker" ? this.poker().view(0).over : this.table().view().over;
  }

  /** The seat to move in the hand in play. */
  private turnNow(): number {
    if (isDuel(gameOf(this.state!))) return this.duel().now().turn;
    if (gameOf(this.state!) === "board") return this.board().now().turn;
    return gameOf(this.state!) === "poker" ? this.poker().view(0).turn : this.table().view().turn;
  }

  /** Applies a move for a seat; returns the refusal, or null. */
  private move(seat: number, move: number, bot: boolean): string | null {
    const s = this.state!;
    const h = s.hand!;
    if (gameOf(s) !== "tien_len") {
      const r = gameOf(s) === "poker" ? this.poker().apply(seat, move) : isDuel(gameOf(s)) ? this.duel().apply(seat, move) : this.board().apply(seat, move);
      if (!r.ok) return r.refusal;
      h.last = { seat, move, chop: false, round: -1, finished: 0, bot };
    } else {
      const r = this.table().apply(seat, move);
      if (!r.ok) return r.refusal;
      h.last = { seat, move, chop: r.outcome.chop, round: r.outcome.roundWonBy, finished: r.outcome.finished, bot };
    }
    h.moves.push([seat, move]);
    this.gameKey = `${h.n}:${h.seed}:${h.moves.length}`;
    h.turnSince = this.now();
    if (gameOf(s) === "board") h.shownAt = boardShownAt(h.shownAt ?? h.turnSince, h.turnSince);
    if (!bot) s.seats[seat].acted = true;
    return null;
  }

  private freeOfflineSeats(now: number): boolean {
    const s = this.state!;
    let freed = false;
    for (let i = 0; i < s.seats.length; i++) {
      const x = s.seats[i];
      if (x.kind === "human" && x.offlineSince !== null && now > heldUntil(x)) {
        s.seats[i] = emptySeat();
        if (s.host === x.account) s.host = this.nextHost();
        freed = true;
      }
    }
    return freed;
  }

  private passAwayHost(): boolean {
    const s = this.state!;
    if (s.kind !== "private") return false;
    const host = s.seats.find((x) => x.kind === "human" && x.account === s.host);
    const waiting = !host && !!s.host && s.seats.some((x) => x.next?.account === s.host);
    const gone = host
      ? host.left || (host.offlineSince !== null && this.now() - host.offlineSince >= CLOCK.hostOffline) || (host.missed ?? 0) >= AWAY_AFTER
      : waiting && !this.ctx.getWebSockets(s.host!).some((w) => w.readyState === WebSocket.OPEN);
    const next = gone ? this.present() : null;
    if (next) s.host = next;
    return !!next;
  }

  private present(): string | null {
    const s = this.state!;
    return s.seats.find((x) => x.kind === "human" && !away(x))?.account ?? s.seats.find((x) => !!x.next && this.ctx.getWebSockets(x.next.account).length > 0)?.next!.account ?? null;
  }

  private nextHost(): string | null {
    const s = this.state!;
    if (s.kind !== "private") return null;
    return this.present() ?? s.seats.find((x) => x.kind === "human" && !x.left && x.offlineSince === null)?.account ?? s.seats.find((x) => x.kind === "human" && !x.left)?.account ?? null;
  }

  /**
   * Seat changes wait for the end of a hand: leavers go, waiting players sit.
   * A player who made no move of their own in IDLE_HANDS hands in a row gives
   * the seat up, so nobody stakes hand after hand without playing; one hand
   * missed (a timeout on a slow phone, PLAY AGAIN not pressed) keeps it, and
   * a hand with no turn for them (a Poker walk) does not count as missed.
   */
  private betweenHands(now: number): void {
    const s = this.state!;
    for (let i = 0; i < s.seats.length; i++) {
      const x = s.seats[i];
      const offline = x.offlineSince !== null;
      if (x.kind === "human") x.idleHands = x.acted ? 0 : x.offered ? (x.idleHands ?? 0) + 1 : (x.idleHands ?? 0);
      // Gone: left; offline past the hold (or never connected); or IDLE_HANDS
      // hands in a row with a turn but no move of their own, "play again" or
      // not, so a script cannot keep bot hands running for ever. (One missed
      // hand used to cost the seat, and could strand a room: Poker bug 3.)
      const gone = x.left || (offline && now > heldUntil(x)) || x.idleHands >= IDLE_HANDS;
      if (x.kind === "human" && gone) {
        s.seats[i] = emptySeat();
        if (s.host === x.account) s.host = null;
      }
      const y = s.seats[i];
      if (y.next && (y.kind === "bot" || y.kind === "empty")) {
        const next = y.next;
        const connected = this.ctx.getWebSockets(next.account).length > 0;
        const coming = connected || !!next.connected || Object.values(s.tickets).some((t) => t.account === next.account && t.exp >= now);
        if (coming) s.seats[i] = { ...emptySeat(), kind: "human", account: next.account, name: next.name, offlineSince: connected ? null : now, connectedOnce: connected || !!next.connected, keyHash: next.keyHash, ipKey: next.ipKey, ipDay: next.ipDay, guest: next.guest, chips: freshChips(s) };
        else {
          y.next = null;
          if (s.host === next.account) s.host = null;
        }
      }
      if (s.seats[i].kind === "human") {
        s.seats[i].acted = false;
        s.seats[i].offered = false;
        s.seats[i].ready = false;
        // A new hand: nobody starts it "away" (code review: a player who
        // looked away twice got 1.5 s turns for ever).
        s.seats[i].timeouts = 0;
      }
    }
    if (s.kind === "private" && !s.host) s.host = this.nextHost();
  }

  private async startHand(): Promise<void> {
    const s = this.state!;
    const now = this.now();
    const rules = ROOMS[s.room];
    // Players whose device key was revoked since they sat (signed out, a new
    // recovery code elsewhere) leave before the deal; their sockets close.
    const gone = await this.revoked(s.seats.filter((x) => x.kind === "human" && x.keyHash).map((x) => x.keyHash!));
    // And players past the daily number of hands (the free plan's storage
    // writes are shared by every table).
    const holdRef = (gameOf(s) === "board" ? AWAKE_HOLD : "") + `${s.id}:${s.createdAt}:${s.hands + 1}` + (s.dealTries ? `.${s.dealTries}` : "");
    const { over, renew, signIn, keys, keyDays, full, held, shared } = await this.overDailyHands(
      s.seats.filter((x) => x.kind === "human" && x.account && x.keyHash && !gone.has(x.keyHash) && !this.staleKey(x, now)).map((x) => ({ account: x.account!, ip: x.ipKey, ipDay: x.ipDay ?? dayOf(now), guest: x.guest !== false })),
      now,
      holdRef,
    );
    const release = () => {
      if (!held) return;
      s.release = [...(s.release ?? []), holdRef];
      const dealtIn = s.seats.flatMap((x) => (x.kind === "human" && x.account ? [x.account] : []));
      if (holdRef.startsWith(AWAKE_HOLD)) s.charges = [...(s.charges ?? []), { keys: [], hands: 0, day: dayOf(now), awakeMs: -CLOCK.handMax, window: shareWindow(now), hold: holdRef, accounts: dealtIn }];
      s.dealTries = (s.dealTries ?? 0) + 1;
    };
    for (let i = 0; i < s.seats.length; i++) {
      const x = s.seats[i];
      const revoked = x.kind === "human" && (!x.keyHash || gone.has(x.keyHash));
      const stale = x.kind === "human" && !revoked && (this.staleKey(x, now) || !!renew?.has(x.account!));
      const tired = x.kind === "human" && !revoked && !stale && over.has(x.account!);
      if (revoked || stale || tired) {
        for (const w of this.ctx.getWebSockets(x.account!)) {
          try {
            if (stale) w.close(1013, "come back");
            else w.close(revoked ? CLOSE_SIGNED_OUT : full ? CLOSE_TABLES_FULL : signIn?.has(x.account!) ? CLOSE_GUEST_SHARE : CLOSE_DAILY_HANDS, revoked ? "signed out" : full ? "tables full" : "daily hands");
          } catch {
            /* closed */
          }
        }
        if (s.host === x.account) s.host = null;
        s.seats[i] = emptySeat();
      }
    }
    if (shared) {
      const window = shareWindow(now);
      s.shareClosed = { window, accounts: [...(s.shareClosed?.window === window ? s.shareClosed.accounts : []), ...over].slice(-500) };
      for (const [k, tk] of Object.entries(s.tickets)) if (over.has(tk.account)) delete s.tickets[k];
    }
    if (s.kind === "private" && !s.host) s.host = this.nextHost();
    // Nobody left to play (signed out, or past the day's hands): no hand of
    // bots alone; the table waits, and closes when it stays empty.
    if (!s.seats.some((x) => x.kind === "human")) {
      for (let i = 0; i < s.seats.length; i++) if (s.seats[i].kind === "bot") s.seats[i] = emptySeat();
      s.phase = "waiting";
      s.since = now;
      s.startRequested = false;
      s.touched = now;
      release();
      return;
    }
    if (shared) {
      s.phase = "waiting";
      s.since = now;
      s.startRequested = false;
      s.touched = now;
      return;
    }
    if (s.kind === "public") {
      // Bots fill a public table's empty seats, with names not already at the table.
      let k = 0;
      for (let i = 0; i < s.seats.length; i++) {
        if (s.seats[i].kind === "empty") {
          s.seats[i] = newBot(s, i, botLevel(s, k));
          k += 1;
        }
      }
    } else if (players(s) < 2) {
      // A private room deals exactly its host's setup: empty seats stay
      // empty. Someone was closed out above and one player is left: wait.
      s.phase = "waiting";
      s.since = now;
      s.startRequested = false;
      s.touched = now;
      release();
      return;
    }
    // The host's setup changes since the last deal were storage writes made
    // outside a hand: the new hand carries them, so the daily caps count
    // them (security review M1).
    const setupWrites = s.seatChanges ?? 0;
    s.seatChanges = 0;
    this.dropGame();
    const n = s.hands + 1;
    let poker: { stacks: number[]; button: number; blind: number } | null = null;
    if (gameOf(s) === "poker") {
      // Practice chips: a seat that ran out gets a fresh stack (nothing is
      // bought); a big winner carries at most POKER_STACK_CAP into the hand.
      const fresh = freshChips(s)!;
      // An empty seat holds no chips: the rules deal it out of the hand.
      for (const x of s.seats) x.chips = x.kind === "empty" ? 0 : Math.min(POKER_STACK_CAP, x.chips && x.chips > 0 ? x.chips : fresh);
      // The button sits on a seat with chips (never an empty one), so the blinds go round.
      const from = (s.button ?? 0) % s.seats.length;
      const button = [...s.seats.keys()].map((d) => (from + d) % s.seats.length).find((i) => s.seats[i].chips! > 0) ?? from;
      poker = { stacks: s.seats.map((x) => x.chips!), button, blind: bigBlind(s) };
    }
    s.hand = {
      n,
      seed: this.makeSeed().toString(),
      starter: isDuel(gameOf(s)) ? (s.hand ? 1 - s.hand.starter : Number(this.makeSeed() & 1n)) : s.hands === 0 ? -1 : s.lastWinner,
      moves: [],
      startedAt: now,
      turnSince: now,
      ref: null,
      escrow: "none",
      staked: [],
      noStake: {},
      last: null,
      result: null,
      writes: setupWrites,
      keys,
      keyDays,
      hold: held ? holdRef : undefined,
      owners: s.seats.map((x) => x.account),
      requestKeys: s.seats.flatMap((x) => (x.kind !== "human" || !x.account ? [] : [x.account, ...(x.guest !== false && x.ipKey ? [`ip:${x.ipKey}`] : [])])).filter((k, i, all) => all.indexOf(k) === i),
      key: token().slice(0, 16),
      ...(poker ? poker : { seated: s.seats.reduce((m, x, i) => (x.kind === "empty" ? m : m | (1 << i)), 0), rules: gameOf(s) === "tien_len" ? dealtRules(s, this.env.TABLE_STAKES === "on") : undefined }),
    };
    if (gameOf(s) === "board") {
      s.hand.build = boardBuild();
      s.hand.shownAt = now + CLOCK.boardReplayMost;
      s.seats.forEach(isHere);
    }
    if (isDuel(gameOf(s))) s.hand.build = String(duelRules());
    s.phase = "playing";
    s.since = now;
    s.startRequested = false;
    for (const x of s.seats) x.ready = false;
    // Coins: only when the server plays for stakes (TABLE_STAKES = "on"), and
    // only when two or more players can stake (bots never stake).
    const humans = s.seats.map((x, seat) => ({ x, seat })).filter((h) => h.x.kind === "human" && h.x.account);
    if (gameOf(s) === "tien_len" && this.env.TABLE_STAKES === "on" && humans.length >= 2) {
      const { stakes, refused } = await eligibility(
        this.db,
        humans.map((h) => h.x.account!),
        rules,
        now,
      );
      s.hand.noStake = Object.fromEntries(refused);
      if (stakes.length >= 2) {
        const ref = `${s.id}:${n}:${token().slice(0, 8)}`;
        s.hand.ref = ref;
        s.hand.escrow = "holding";
        s.hand.staked = stakes.map((st) => ({ seat: humans.find((h) => h.x.account === st.account)!.seat, account: st.account, hold: st.amount }));
        await this.save();
        const ok = await hold(this.db, ref, rules, stakes, now);
        s.hand.escrow = ok ? "held" : "none";
        if (!ok) {
          s.hand.staked = [];
          s.hand.ref = null;
          for (const st of stakes) s.hand.noStake[st.account] = "escrow_refused";
        }
      }
    }
    // An outright win at the deal ends the hand at once; nobody had a turn,
    // so nobody counts as idle for it.
    if (this.handOver()) {
      for (const x of s.seats) if (x.kind === "human") x.acted = true;
      await this.endHand();
    }
  }

  private async endBoard(late: boolean): Promise<void> {
    const s = this.state!;
    const h = s.hand!;
    const { winner, how, leader } = this.board().now();
    await this.endUnpaid(h, late ? leader : winner, late ? BOARD_TIME_UP : how);
  }

  private async endDuel(winner: number, how: number): Promise<void> {
    this.dropGame();
    const h = this.state!.hand!;
    if (how === DUEL_LEFT || h.moves.length > 0) {
      this.state!.seats.forEach((x, i) => {
        if (winner < 0 || i === winner) x.acted = true;
      });
    }
    await this.endUnpaid(h, winner, how);
  }

  private async endUnpaid(h: HandState, winner: number, how: number): Promise<void> {
    const s = this.state!;
    h.result = { n: h.n, plies: h.moves.length, units: s.seats.map(() => 0), coins: s.seats.map(() => null), finish: [winner], instant: null, aborted: null, how };
    s.lastWinner = winner;
    await this.chargeHand(h);
    this.showResults(h);
  }

  private async abandon(now: number): Promise<void> {
    const s = this.state!;
    await this.abort("abandoned");
    for (const x of s.seats) if (x.kind === "human") Object.assign(x, { left: true, acted: false });
    this.betweenHands(now);
    if (!s.seats.some((x) => x.kind === "human")) s.seats = s.seats.map(emptySeat);
    s.phase = "waiting";
    s.since = now;
    s.touched = now;
    s.startRequested = false;
  }

  private showResults(h: HandState): void {
    const s = this.state!;
    s.hands = h.n;
    s.phase = "results";
    s.since = this.now();
  }

  private async endHand(): Promise<void> {
    if (gameOf(this.state!) === "board") return this.endBoard(false);
    if (isDuel(gameOf(this.state!))) {
      const { winner, how } = this.duel().now();
      return this.endDuel(winner, how);
    }
    const s = this.state!;
    const h = s.hand!;
    const game = gameOf(s);
    const pv: PokerView | null = game === "poker" ? this.poker().view(0) : null;
    const v: View | null = game === "tien_len" ? this.table().view() : null;
    const units = pv?.settlement ?? v?.settlement ?? s.seats.map(() => 0);
    const coins: (number | null)[] = s.seats.map(() => null);
    if (h.escrow === "holding" && h.ref) {
      // Holding never finished (D1 failed in the middle): give it back.
      await refund(this.db, h.ref, this.now());
      h.escrow = "refunded";
      h.staked = [];
    }
    if (game !== "tien_len" && h.ref && h.escrow !== "none" && h.escrow !== "refunded") {
      await refund(this.db, h.ref, this.now());
      h.escrow = "refunded";
      h.staked = [];
    }
    if (game === "tien_len" && (h.escrow === "held" || h.escrow === "settling") && h.ref) {
      h.escrow = "settling";
      await this.save();
      const r = await settle(this.db, h.ref, units, ROOMS[s.room], h.staked, this.now());
      for (const st of h.staked) {
        const p = r.payouts.find((x) => x.account === st.account);
        coins[st.seat] = p ? p.amount - st.hold : 0;
      }
      h.escrow = "settled";
    }
    if (pv) {
      // The chips each seat leaves the hand with; the button moves on.
      pv.stacks.forEach((c, i) => {
        s.seats[i].chips = c;
      });
      s.button = pv.nextButton;
      // Who won: the seats that gained, biggest first.
      const finish = units.map((u, i) => [u, i]).filter(([u]) => u > 0).sort((a, b) => b[0] - a[0] || a[1] - b[1]).map(([, i]) => i);
      h.result = { n: h.n, plies: h.moves.length, units, coins, finish, instant: null, aborted: null };
      s.lastWinner = finish[0] ?? -1;
    } else {
      // The hand is over: now, and only now, every seat's cards left are shown.
      const b = v!.breakdown;
      h.result = {
        n: h.n,
        plies: h.moves.length,
        units,
        coins,
        finish: v!.finish,
        instant: v!.instant,
        aborted: null,
        hands: v!.hands,
        outWith: v!.outWith,
        breakdown: b ? { ...b, cong: v!.cong, stuck: v!.stuck } : undefined,
      };
      s.lastWinner = v!.finish[0] ?? -1;
      this.queuePoints(h);
    }
    this.handEnded = true;
    await this.chargeHand(h);
    this.addTally(units);
    this.showResults(h);
  }

  private queuePoints(h: HandState): void {
    const s = this.state!;
    if (this.env.TABLE_POINTS !== "on" || !h.key || !h.owners || this.now() - h.startedAt > CREDIT_LASTS_MS) return;
    const mask = (f: (x: Seat, i: number) => boolean) => s.seats.reduce((m, x, i) => (f(x, i) ? m | (1 << i) : m), 0);
    const human = mask((x, i) => x.kind === "human" && !!x.account && x.account === h.owners![i]);
    const present = mask((x) => x.offlineSince === null && x.timeouts < AWAY_AFTER && !x.left);
    const earned = this.table().points(human, mask((x) => x.acted), mask((x) => x.left), present);
    if (!earned) return;
    h.earned = earned;
    const seats = earned.flatMap((earned, seat) => (earned > 0 ? [{ seat, account: h.owners![seat]!, earned }] : []));
    if (seats.length === 0 || s.credits?.some((c) => c.key === h.key)) return;
    s.credits = [...(s.credits ?? []), { key: h.key, game: gameOf(s), at: h.startedAt, seats }];
  }

  private async sendCredits(): Promise<boolean> {
    const s = this.state;
    if (!s?.credits?.length) return false;
    const now = this.now();
    const held = s.credits.length;
    s.credits = s.credits.filter((c) => this.env.TABLE_POINTS === "on" && now - c.at <= CREDIT_LASTS_MS);
    const batch = s.credits.slice(0, CREDITS_PER_BATCH);
    if (batch.length === 0) return true;
    const banked = await bank(this.db, batch, now);
    s.credits = s.credits.filter((c) => !batch.includes(c) || c.seats.some((x) => !banked.get(c.key)?.has(x.account)));
    const h = s.hand;
    const got = h?.key ? banked.get(h.key) : undefined;
    const shown = JSON.stringify(h?.credited);
    if (h && got) h.credited = s.seats.map((_, i) => got.get(h.owners?.[i] ?? "") ?? null);
    return s.credits.length !== held || JSON.stringify(h?.credited) !== shown;
  }

  private async creditSoftly(): Promise<boolean> {
    try {
      return await this.sendCredits();
    } catch (e) {
      if (dailyLimitOf(e)) this.spentInBill ??= e;
      else console.error("banking hand points failed", e instanceof Error ? e.message : String(e));
      return false;
    }
  }

  /**
   * The session scoreboard: each seat's units from this hand added to its
   * player's running total. Players who left keep their line while there is
   * room (TALLY_MAX); the table's close forgets it all.
   */
  private addTally(units: number[]): void {
    const s = this.state!;
    const tally = s.tally ?? [];
    s.seats.forEach((x, i) => {
      if (x.kind === "empty") return;
      const key = x.kind === "human" ? x.account! : `bot:${x.name}`;
      let line = tally.find((t) => t.key === key);
      if (!line) tally.push((line = { key, name: x.name, units: 0 }));
      line.name = x.name;
      line.units += units[i] ?? 0;
    });
    const here = new Set(s.seats.map((x) => (x.kind === "human" ? x.account : x.kind === "bot" ? `bot:${x.name}` : null)));
    while (tally.length > TALLY_MAX) {
      const gone = tally.findIndex((t) => !here.has(t.key));
      tally.splice(gone >= 0 ? gone : 0, 1);
    }
    s.tally = tally;
  }

  /** Ends a hand that cannot go on, and gives every stake back. */
  private async abort(reason: string): Promise<void> {
    const s = this.state!;
    const h = s.hand!;
    const coins = s.seats.map((): number | null => (h.staked.length ? 0 : null));
    if (h.ref && (h.escrow === "held" || h.escrow === "holding" || h.escrow === "settling")) {
      await refund(this.db, h.ref, this.now());
      const paid = h.escrow === "settling" ? (await alreadySettled(this.db, h.ref)).payouts : [];
      if (paid.length) {
        for (const st of h.staked) {
          const p = paid.find((x) => x.account === st.account);
          coins[st.seat] = p ? p.amount - st.hold : 0;
        }
        h.escrow = "settled";
      } else {
        h.escrow = "refunded";
      }
    }
    h.result = { n: h.n, plies: h.moves.length, units: s.seats.map(() => 0), coins, finish: [], instant: null, aborted: reason };
    // Nobody loses their seat over a hand that did not count.
    for (const x of s.seats) if (x.kind === "human") x.acted = true;
    this.dropGame();
    await this.chargeHand(h);
    this.showResults(h);
  }

  private async retire(): Promise<boolean> {
    const s = this.state!;
    if (this.now() < (s.closeAt ?? 0)) {
      this.spend(REQUEST);
      return false;
    }
    if (s.phase === "playing" && s.hand) await this.abort("game_removed");
    await this.close();
    if (!this.state) return true;
    this.spend(REQUEST);
    await this.save();
    await this.ctx.storage.setAlarm(s.closeAt! - this.clockSkew);
    this.countWrite();
    return false;
  }

  private async leave(account: string): Promise<void> {
    const s = this.state!;
    const mine = s.seats.findIndex((x) => x.kind === "human" && x.account === account);
    if (isDuel(gameOf(s)) && s.phase === "playing" && mine >= 0) await this.endDuel(1 - mine, DUEL_LEFT);
    for (let i = 0; i < s.seats.length; i++) {
      const x = s.seats[i];
      if (x.next?.account === account) x.next = null;
      if (x.kind === "human" && x.account === account) {
        if (s.phase === "playing") x.left = true;
        // A private room keeps its host's setup: the seat is left empty.
        else if (s.phase === "results" && s.kind === "public") s.seats[i] = { ...emptySeat(), kind: "bot", name: BOT_NAMES.find((n) => !s.seats.some((y) => y.name === n)) ?? "BOT", level: botLevel(s, 0), chips: x.chips };
        else s.seats[i] = emptySeat();
      }
    }
    if (s.host === account) s.host = this.nextHost();
    if (s.phase === "results") await this.tick();
    else await this.commit(true);
  }

  private async close(): Promise<void> {
    const s = this.state!;
    if (this.env.LOBBY && !s.closeTries) this.spend(REQUEST);
    try {
      await this.bill(true, 2);
      for (let left = s.credits?.length ?? 0; left > 0; left = s.credits?.length ?? 0) {
        await this.sendCredits();
        if ((s.credits?.length ?? 0) >= left) throw new Error("weekly points wait for an account's later day");
      }
    } catch (e) {
      if (dailyLimitOf(e)) throw e;
      s.closeTries = (s.closeTries ?? 0) + 1;
      s.closeAt = this.now() + Math.min(CLOCK.closeRetry * 2 ** (s.closeTries - 1), CLOCK.closeRetryMax);
      console.error("closing waits for the table's last bill", e instanceof Error ? e.message : String(e));
      return;
    }
    s.phase = "closed";
    this.dropGame();
    for (const w of this.ctx.getWebSockets()) {
      try {
        w.close(CLOSE_TABLE_CLOSED, "table closed");
      } catch {
        /* closed */
      }
    }
    await this.report();
    // Nothing is kept: a closed private room's code is free again.
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    this.state = null;
    this.chatLog = [];
    this.lastSaved = "";
    this.lastAlarm = undefined;
  }

  // --- Persistence, alarm, the lobby, sending ----------------------------

  /** Saves, sets the alarm for the next thing due, tells the lobby, and (if asked) sends everyone the state. */
  private async commit(broadcast = true): Promise<void> {
    const s = this.state;
    if (!s) return;
    this.passAwayHost();
    await this.billSoftly(false);
    if (this.stopped() && this.occupied()) await this.endAtStop();
    if (this.refreshDue()) await this.report(false);
    await this.schedule();
    await this.save();
    if (this.handEnded) {
      this.handEnded = false;
      await this.creditSoftly();
    }
    await this.report();
    await this.schedule();
    if (broadcast) this.broadcast();
  }

  private async schedule(run = this.runPending(), notBefore = 0): Promise<void> {
    const s = this.state!;
    let next: number | null = null;
    let fallback: number | null = null;
    const at = (t: number) => {
      next = next === null ? t : Math.min(next, t);
    };
    if (s.phase === "waiting") {
      const humans = s.seats.filter((x) => x.kind === "human");
      if (humans.length === 0) at(Math.max(s.touched + CLOCK.idleClose, s.closeAt ?? 0));
      else {
        // The fill time only matters while someone is here to play: with
        // everyone offline, only the seat holds (and then closing) are due.
        if (humans.some((x) => x.offlineSince === null) && !isDuel(gameOf(s)) && (s.kind === "public" || players(s) >= 2)) at(s.since + (s.kind === "public" ? CLOCK.publicFill : CLOCK.privateFill));
        for (const x of humans) if (x.offlineSince !== null) at(heldUntil(x) + 1);
        if (s.kind === "private" && (players(s) < 2 || isDuel(gameOf(s)))) at(Math.max(s.since + CLOCK.lonely + 1, s.closeAt ?? 0));
        const refresh = this.refreshAt();
        if (refresh !== null) at(refresh);
      }
    } else if (s.phase === "playing" && s.hand) {
      const turn = this.turnNow();
      const due = this.dueAt(turn);
      const limit = s.hand.startedAt + CLOCK.handMax + 1;
      at(Math.min(due, limit));
      if (run && s.seats[turn].kind === "bot") fallback = Math.min(due + RUN_FALLBACK_MS, limit);
    } else if (s.phase === "results") {
      at(s.since + resultsTime(s));
    }
    const offlineHost = s.kind === "private" ? s.seats.find((x) => x.kind === "human" && x.account === s.host)?.offlineSince : null;
    const others = s.seats.some((x) => (x.kind === "human" && x.account !== s.host) || (!!x.next && x.next.account !== s.host));
    if (typeof offlineHost === "number" && others && offlineHost + CLOCK.hostOffline > this.now()) at(offlineHost + CLOCK.hostOffline);
    // Alarms run on the real clock; tests move `clockSkew` and run the alarm
    // themselves. An unchanged alarm is not set again (it is a storage write).
    this.nextDue = next === null ? null : (next as number) - this.clockSkew;
    let latest = fallback !== null ? (fallback as number) - this.clockSkew : this.nextDue;
    if (latest !== null) latest = Math.max(latest, notBefore);
    // A safety net against any loop: past ALARMS_PER_MINUTE runs in a minute,
    // the next alarm waits a minute.
    if (latest !== null && fallback === null && this.alarmRuns.n > ALARMS_PER_MINUTE) latest = Math.max(latest, Date.now() + 60_000);
    const when = latest === null ? null : Math.max(latest, Date.now() + MIN_ALARM_MS);
    if (when === this.lastAlarm) return;
    // An alarm already set for earlier is kept: it runs, finds nothing due and
    // sets the next one. While players move quickly (a betting round) this
    // saves a write per move; at worst one alarm runs early per turn.
    if (latest !== null && typeof this.lastAlarm === "number" && this.lastAlarm >= Date.now() + MIN_ALARM_MS && this.lastAlarm <= latest) return;
    if (when === null) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(when);
    this.writes += 1;
    this.countWrite();
    this.lastAlarm = when;
    s.alarmAt = when;
  }

  /**
   * Every table tells the lobby who sits there: public tables so quick join
   * can fill them, all of them so one account cannot hold seats at many
   * tables, and private rooms who hosts them (a cap on rooms per account).
   */
  private async report(save = true): Promise<void> {
    const s = this.state!;
    if (!this.env.LOBBY) return;
    const { accounts, key } = this.listing();
    if (key === s.reported && !this.refreshDue()) return;
    try {
      const lobby = this.env.LOBBY.get(this.env.LOBBY.idFromName("lobby"));
      this.spend(REQUEST);
      this.handCost();
      const res = await within(
        lobby.fetch("https://lobby/report", {
          method: "POST",
          body: JSON.stringify({ table: s.id, room: s.room, kind: s.kind, game: gameOf(s), seats: s.seats.length, host: s.host, accounts, closed: s.phase === "closed" }),
        }),
        this.ioTimeoutMs,
        "lobby report",
      );
      if (!res.ok) throw new Error(`lobby answered ${res.status}`);
    } catch (e) {
      console.error("lobby report failed", e instanceof Error ? e.message : String(e));
      const fails = (s.lobbyRetry?.fails ?? 0) + 1;
      s.lobbyRetry = { fails, at: this.now() + Math.min(RETRY_AFTER_TIMEOUT_MS * 2 ** (fails - 1), LOBBY_RETRY_MAX_MS) };
      return;
    }
    delete s.lobbyRetry;
    s.reported = key;
    s.reportedAt = this.now();
    if (save && s.phase !== "closed") await this.save();
  }

  private listing(): { accounts: string[]; key: string } {
    const s = this.state!;
    const accounts = s.phase === "closed" ? [] : s.seats.flatMap((x) => [x.kind === "human" ? x.account : null, x.next?.account ?? null]).filter((a): a is string => !!a);
    return { accounts, key: `${s.phase === "closed"}|${s.host}|${accounts.join(",")}` };
  }

  private refreshAt(): number | null {
    const s = this.state!;
    const { accounts, key } = this.listing();
    if (!this.env.LOBBY || accounts.length === 0) return null;
    const last = key === s.reported && key === this.savedKey ? (s.reportedAt ?? s.createdAt) : this.now();
    return Math.max(last + LOBBY_REFRESH_MS, s.lobbyRetry?.at ?? 0);
  }

  private refreshDue(): boolean {
    const at = this.refreshAt();
    return at !== null && this.now() >= at;
  }

  private savedKey = "";

  /** Runs `f` after `ms` (the next bot move); tests replace it with a jump of the table's clock. */
  later: (ms: number, f: () => void) => void = (ms, f) => {
    setTimeout(f, ms);
  };
  /** Alarm runs this minute that made no move, for the safety net in schedule(). */
  alarmRuns = { minute: 0, n: 0 };
  /** When (real clock) the next thing is due, as `schedule` last worked it out. */
  private nextDue: number | null = null;
  private lastTickMoved = false;
  private runAt: number | null = null;

  private runPending(): boolean {
    return this.runAt !== null && this.runAt + FALLBACK_MS > Date.now();
  }

  /** The lobby's cap on tables per account, for a seat taken without the Worker (play again). */
  private async lobbyAllows(account: string): Promise<boolean> {
    if (!this.env.LOBBY) return true;
    const lobby = this.env.LOBBY.get(this.env.LOBBY.idFromName("lobby"));
    this.spend(REQUEST);
    const r = (await within(
      lobby.fetch("https://lobby/check", { method: "POST", body: JSON.stringify({ account, table: this.state!.id }) }).then((res) => res.json()),
      this.ioTimeoutMs,
      "lobby check",
    )) as { ok: boolean };
    return r.ok;
  }

  /**
   * Counts a hand for each player's account and address (one per address per
   * hand) and returns the accounts now past either day's cap. Guest accounts
   * are free, so the cap per address is what bounds one address.
   */
  private async overDailyHands(players: { account: string; ip: string | null; ipDay: number; guest: boolean }[], now: number, hold: string): Promise<{ over: Set<string>; renew?: Set<string>; signIn?: Set<string>; keys: string[]; keyDays: Record<string, number>; full: boolean; held: boolean; shared?: boolean }> {
    if (players.length === 0) return { over: new Set(), keys: [], keyDays: {}, full: false, held: false };
    const day = dayOf(now);
    const utc = utcDayOf(now);
    const guests = players.filter((p) => p.guest && p.ip);
    const keys = [...players.map((p) => p.account), ...new Set(guests.map((p) => `ip:${p.ip}`))];
    const keyDays = Object.fromEntries(guests.map((p) => [`ip:${p.ip}`, p.ipDay] as const));
    const requests = Object.fromEntries(keys.map((k) => [k, TABLE_LIMITS.requestsPerHand] as const));
    const bill = this.billing();
    const awake = hold.startsWith(AWAKE_HOLD);
    const cost = dealRows(keys.length) + (awake ? players.length : 0);
    const mine = bill.today.day === utc ? bill.today : { writes: 0, rows: 0 };
    const budgets = tableBudgets(this.env);
    const rows = await this.db.batch<Record<string, number | string>>([
      ...bill.statements,
      ...reserve(this.db, { day, utc, hold, keys, keyDays, requests, now, cost, mine, budgets, awakeMs: awake ? CLOCK.handMax : undefined, writes: gameOf(this.state!) === "board" ? TABLE_LIMITS.boardWritesHold : isDuel(gameOf(this.state!)) ? TABLE_LIMITS.duelWritesHold : undefined, players: players.map((p) => ({ account: p.account, ip: p.guest ? p.ip : null, requests: requestsCap(budgets, p.guest) })) }),
    ]);
    const first = bill.statements.length;
    bill.done(rows.slice(0, first));
    const tail = rows.length - (awake ? 3 : 2);
    const count = new Map<string, number>();
    const asked = new Map<string, number>();
    for (const row of rows[tail + 1].results as { account_id: string; hands: number; requests: number }[]) {
      count.set(row.account_id, row.hands);
      asked.set(row.account_id, row.requests);
    }
    const over = new Set<string>();
    if ((rows[tail].results as unknown[]).length === 0) {
      const spent = awake ? (rows[tail + 2].results as { key: string }[]).map((r) => r.key) : [];
      if (spent.length > 0) {
        for (const p of players) if (spent.includes(shareKey(p.account))) over.add(p.account);
        return { over, keys, keyDays, full: false, held: false, shared: true };
      }
      // Every table together: past the day's budget nobody is dealt in (the
      // free plan's storage writes are shared by the whole account).
      for (const p of players) over.add(p.account);
      return { over, keys, keyDays, full: true, held: false };
    }
    const before = (key: string) => (asked.get(key) ?? 0) - TABLE_LIMITS.requestsPerHand;
    const [renew, signIn] = [new Set<string>(), new Set<string>()];
    for (const p of players) {
      const ip = p.guest && p.ip ? `ip:${p.ip}` : null;
      const hands = (count.get(p.account) ?? 0) > TABLE_LIMITS.handsPerAccountDay;
      const share = before(p.account) >= requestsCap(budgets, p.guest);
      const address = !!ip && ((count.get(ip) ?? 0) > TABLE_LIMITS.handsPerAddressDay || before(ip) >= budgets.addressShare);
      if (hands || share || address) over.add(p.account);
      if (!hands && !share && address && keyDays[ip!] < day) renew.add(p.account);
      else if (!hands && (share || address) && this.signInHelps(p.guest)) signIn.add(p.account);
    }
    return { over, renew, signIn, keys, keyDays, full: false, held: true };
  }

  /**
   * The daily caps count hands, sized on TABLE_LIMITS.writesPerHand storage
   * writes a hand. A hand that cost more (players who move a lot, in either
   * game) is charged as that many more hands on every counter it was counted
   * under at the deal, so the caps keep the free plan's writes true whatever
   * the players do (security review H1).
   */
  private chargeWrites(h: HandState, unused?: number): void {
    const extra = Math.max(0, Math.ceil((h.writes ?? 0) / TABLE_LIMITS.writesPerHand) - 1);
    const requests = Math.max(0, (h.requests ?? 0) - TABLE_LIMITS.requestsPerHand);
    if ((extra === 0 && !unused && requests === 0) || !h.keys?.length || this.state!.charges?.some((c) => c.hand === h.n)) return;
    const dealtIn = (h.owners ?? []).flatMap((a) => (a ? [a] : []));
    const share = unused ? { awakeMs: -unused, window: shareWindow(h.startedAt), hold: h.hold, accounts: dealtIn } : {};
    const asked = requests > 0 ? { requests, requestKeys: h.requestKeys ?? [] } : {};
    this.state!.charges = [...(this.state!.charges ?? []), { keys: h.keys, hands: extra, day: dayOf(h.startedAt), ...(Object.values(h.keyDays ?? {}).some((d) => d !== dayOf(h.startedAt)) ? { keyDays: h.keyDays } : {}), hand: h.n, ...share, ...asked }];
    h.keys = [];
  }

  private async chargeHand(h: HandState): Promise<void> {
    const awake = h.hold?.startsWith(AWAKE_HOLD) ? Math.min(Math.max(0, this.now() - h.startedAt), CLOCK.handMax) : undefined;
    this.chargeWrites(h, awake === undefined ? undefined : CLOCK.handMax - awake);
    if (h.hold) {
      if (awake !== undefined) this.state!.awakeMs = (this.state!.awakeMs ?? 0) + awake;
      this.state!.release = [...(this.state!.release ?? []), h.hold];
      delete h.hold;
    }
    await this.billSoftly(true);
  }

  /** The key hashes among these that no device key matches any more. */
  private async revoked(hashes: string[]): Promise<Set<string>> {
    return isRevoked(this.db, hashes);
  }

  private inRoom(account: string): boolean {
    return (this.state?.seats ?? []).some((x) => (x.kind === "human" && x.account === account) || x.next?.account === account);
  }

  private roomSockets(): WebSocket[] {
    return this.ctx.getWebSockets().filter((w) => {
      const m = w.deserializeAttachment() as SocketMeta | null;
      return !!m && this.inRoom(m.account);
    });
  }

  private reply(ws: WebSocket, msg: unknown): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      /* closed */
    }
  }

  private broadcast(): void {
    for (const ws of this.ctx.getWebSockets()) {
      const meta = ws.deserializeAttachment() as SocketMeta | null;
      if (meta) this.send(ws, meta.account);
    }
  }

  private send(ws: WebSocket, account: string): void {
    if (!this.state) return;
    const record = this.boardRecord(ws);
    this.reply(ws, record ? { ...this.viewFor(account), record } : this.viewFor(account));
  }

  private boardRecord(ws: WebSocket): Record<string, unknown> | null {
    const s = this.state!;
    const h = s.hand;
    if (gameOf(s) !== "board" || !h || !["playing", "results"].includes(s.phase) || h.result?.aborted || h.build !== boardBuild() || ws.readyState !== WebSocket.OPEN) return null;
    const meta = ws.deserializeAttachment() as SocketMeta;
    const [step, chance] = meta.sent?.[0] === h.n ? [meta.sent[1], meta.sent[2]] : [0, 0];
    const chances = this.board().view(chance).chances;
    ws.serializeAttachment({ ...meta, sent: [h.n, h.moves.length, chance + chances.length] } satisfies SocketMeta);
    return { n: h.n, from: [step, chance], steps: h.moves.slice(step).map(([, x]) => x), chances };
  }

  /** What one player may see: never another player's hand, never the seed. */
  viewFor(account: string): Record<string, unknown> {
    const s = this.state!;
    const chat = s.kind !== "private" ? "none" : s.chatOff ? "off" : "on";
    const fun = s.funOff ? "off" : "on";
    return { ...this.gameViewFor(account), chat, fun };
  }

  private gameViewFor(account: string): Record<string, unknown> {
    if (gameOf(this.state!) !== "tien_len") return this.practiceViewFor(account);
    const s = this.state!;
    const now = this.now();
    const you = s.seats.findIndex((x) => x.kind === "human" && x.account === account);
    const waiting = s.seats.findIndex((x) => x.next?.account === account);
    const h = s.hand;
    // The crate's own per-seat view is all a player learns of the hand. One
    // waiting for a seat sees the table as from that seat, without its cards.
    const seen = you >= 0 ? you : Math.max(0, waiting);
    const sv = h && s.phase === "playing" ? this.table().seatView(seen) : null;
    const v = sv ? { ...sv, hand: you >= 0 ? sv.hand : 0, mustInclude: you >= 0 ? sv.mustInclude : null } : null;
    const rules = ROOMS[s.room];
    const staked = h?.staked.find((x) => x.account === account);
    const seats = s.seats.map((x, i) => ({
      kind: x.kind,
      name: x.name,
      connected: x.kind === "bot" || (x.kind === "human" && x.offlineSince === null),
      away: x.kind === "human" && (x.left || x.timeouts >= AWAY_AFTER || x.offlineSince !== null),
      cards: v ? v.cardsLeft[i] : 0,
      staked: !!h?.staked.some((st) => st.seat === i),
      host: s.kind === "private" && x.kind === "human" && x.account === s.host,
      next: x.next ? x.next.name : null,
      ready: x.kind === "human" && x.ready,
      level: x.kind === "bot" ? x.level : -1,
    }));
    let startsIn: number | null = null;
    if (s.phase === "waiting" && s.seats.some((x) => x.kind === "human")) {
      startsIn = Math.max(0, s.since + (s.kind === "public" ? CLOCK.publicFill : CLOCK.privateFill) - now);
    } else if (s.phase === "results") startsIn = Math.max(0, s.since + resultsTime(s) - now);
    return {
      t: "state",
      table: s.id,
      kind: s.kind,
      room: s.room,
      code: s.code,
      link: s.code ? shareLink(this.env.SHARE_BASE || SHARE_BASE, s.code, "tien_len") : null,
      phase: s.phase,
      you,
      waiting,
      host: s.kind === "private" && s.host === account,
      autoFinish: !this.autoOff(account),
      // Practice points per unit on the results (never coins, never the board).
      practice: { points: practicePoints(s) },
      // The rule options: the hand's while it is dealt; otherwise (waiting,
      // results) those the next hand will be dealt with, which the host may
      // change; `handRules`, those the last hand was played by (the results).
      rules: h && s.phase === "playing" ? (h.rules ?? LEGACY_RULES) : dealtRules(s, this.env.TABLE_STAKES === "on"),
      handRules: h ? (h.rules ?? LEGACY_RULES) : null,
      // The session scoreboard: names and units only (never an account).
      tally: (s.tally ?? []).map((t) => ({ name: t.name, units: t.units, seat: s.seats.findIndex((x) => (x.kind === "human" ? x.account : `bot:${x.name}`) === t.key) })),
      startsIn,
      seats,
      hand:
        h && v
          ? {
              n: h.n,
              ply: h.moves.length,
              turn: v.turn,
              // The mover alone sees an auto-finish's short beat; everyone
              // else sees the usual turn (security review L1).
              turnLeft: Math.max(0, this.dueAt(v.turn, you === v.turn) - now),
              turnTotal: this.dueAt(v.turn, you === v.turn) - h.turnSince,
              trick: v.trick ? { cards: v.trick.cards, by: v.trick.by, kind: v.trick.kind } : null,
              passed: v.passed,
              finish: v.finish,
              mustInclude: v.mustInclude,
              played: v.played,
              history: v.history,
              // Who was dealt in (a mask): public, and the page's count of players.
              seated: h.seated ?? 15,
              mine: v.hand,
              // Only the mover learns, during the short beat, that a sure finish is coming.
              auto: you >= 0 && you === v.turn && this.autoMove(you) !== null,
              // Seats at the bottom already (public: they hold their cards, unseen).
              cong: v.cong,
              stuck: v.stuck,
            }
          : null,
      last: h?.last ?? null,
      result: s.phase === "results" && h?.result ? { ...h.result, ...this.pointsOf(h, you, account) } : null,
      stake: { on: this.env.TABLE_STAKES === "on", unit: rules.unit, hold: rules.hold, mine: staked ? staked.hold : 0, reason: h?.noStake[account] ?? null },
    };
  }

  private pointsOf(h: HandState, you: number, account: string): { earned?: number; points?: number } {
    if (this.env.TABLE_POINTS !== "on") return {};
    const earned = you >= 0 && h.owners?.[you] === account ? (h.earned?.[you] ?? 0) : 0;
    if (earned <= 0) return {};
    const points = h.credited?.[you];
    return typeof points === "number" ? { earned, points } : { earned };
  }

  /**
   * What one Poker player may see. The hand part is the crate's own seat view
   * (`Table::view`, through `pk_view`): the player's own two cards, the board,
   * stacks, bets and the pot, and other seats' cards only once they are shown
   * at a contested showdown (never a folded hand, never after a fold win).
   * Never the seed, the deck or a burned card. One waiting for a seat sees the
   * table from that seat without its cards.
   */
  private practiceViewFor(account: string): Record<string, unknown> {
    const s = this.state!;
    const now = this.now();
    const you = s.seats.findIndex((x) => x.kind === "human" && x.account === account);
    const waiting = s.seats.findIndex((x) => x.next?.account === account);
    const h = s.hand;
    const seen = you >= 0 ? you : Math.max(0, waiting);
    const live = h && (s.phase === "playing" || (s.phase === "results" && !h.result?.aborted));
    const game = gameOf(s);
    const pv = live && game === "poker" ? this.poker().view(seen) : null;
    const ownsHand = you >= 0 && h?.owners?.[you] === account;
    const seats = s.seats.map((x, i) => ({
      kind: x.kind,
      name: x.name,
      connected: x.kind === "bot" || (x.kind === "human" && x.offlineSince === null),
      away: x.kind === "human" && (x.left || x.timeouts >= AWAY_AFTER || x.offlineSince !== null),
      ...(game === "poker" ? { chips: pv ? pv.stacks[i] : (x.chips ?? 0) } : {}),
      staked: !!h?.staked.some((st) => st.seat === i),
      host: s.kind === "private" && x.kind === "human" && x.account === s.host,
      next: x.next ? x.next.name : null,
      ready: x.kind === "human" && x.ready,
      level: x.kind === "bot" ? x.level : -1,
    }));
    let startsIn: number | null = null;
    if (s.phase === "waiting" && !isDuel(game) && s.seats.some((x) => x.kind === "human")) {
      startsIn = Math.max(0, s.since + (s.kind === "public" ? CLOCK.publicFill : CLOCK.privateFill) - now);
    } else if (s.phase === "results") startsIn = Math.max(0, s.since + resultsTime(s) - now);
    const header = {
      t: "state",
      game,
      table: s.id,
      kind: s.kind,
      room: s.room,
      code: s.code,
      link: s.code ? shareLink(this.env.SHARE_BASE || SHARE_BASE, s.code, game, s.mode) : null,
      phase: s.phase,
      you,
      waiting,
      host: s.kind === "private" && s.host === account,
      startsIn,
      seats,
    };
    const stake = { on: false, unit: 0, hold: 0, mine: 0, reason: null };
    if (isDuel(game)) {
      const turn = live && s.phase === "playing" ? this.turnNow() : -1;
      return {
        ...header,
        ...this.rulesCard(),
        hand: h && live ? {
          n: h.n,
          ply: h.moves.length,
          first: h.starter,
          turn,
          turnLeft: turn < 0 ? 0 : Math.max(0, this.dueAt(turn) - now),
          turnTotal: turn < 0 ? 0 : this.dueAt(turn) - h.turnSince,
          gameLeft: Math.max(0, h.startedAt + CLOCK.handMax - now),
          moves: h.moves.map(([, move]) => move).join(","),
        } : null,
        result: s.phase === "results" && h?.result ? { winner: h.result.finish[0] ?? -1, how: h.result.how ?? -1, aborted: h.result.aborted } : null,
        stake,
      };
    }
    if (game === "board") {
      const b = live && h.build === boardBuild() ? this.board().now() : null;
      const playing = s.phase === "playing" && b && !b.over;
      return {
        ...header,
        ...this.rulesCard(),
        hand: h && b ? {
          n: h.n,
          ply: h.moves.length,
          seated: h.seated,
          order: b.order,
          turn: playing ? b.turn : -1,
          turnLeft: playing ? Math.max(0, this.dueAt(b.turn) - now) : 0,
          turnTotal: playing ? this.dueAt(b.turn) - h.turnSince : 0,
          gameLeft: Math.max(0, h.startedAt + CLOCK.handMax - now),
        } : null,
        last: b && h?.last ? { seat: h.last.seat, bot: h.last.bot } : null,
        result: s.phase === "results" && h?.result ? { winner: h.result.finish[0] ?? -1, how: h.result.how ?? -1, aborted: h.result.aborted } : null,
        stake,
      };
    }
    const playing = s.phase === "playing" && pv && !pv.over;
    return {
      ...header,
      blind: bigBlind(s),
      // The practice chips each seat starts with (the host may change them between hands).
      chips: freshChips(s),
      hand:
        h && pv
          ? {
              n: h.n,
              ply: h.moves.length,
              turn: playing ? pv.turn : -1,
              turnLeft: playing ? Math.max(0, this.dueAt(pv.turn) - now) : 0,
              turnTotal: playing ? this.dueAt(pv.turn) - h.turnSince : 0,
              button: pv.button,
              street: pv.street,
              board: pv.board,
              pot: pv.pot,
              bets: pv.bets,
              stacks: pv.stacks,
              contributed: pv.contributed,
              folded: pv.folded,
              shown: pv.shown,
              toCall: you >= 0 ? pv.toCall : 0,
              minRaise: pv.minRaise,
              maxRaise: you >= 0 ? pv.maxRaise : 0,
              canRaise: you >= 0 && pv.canRaise,
              mine: ownsHand ? pv.mine : 0,
            }
          : null,
      last: h?.last ? { seat: h.last.seat, move: h.last.move, bot: h.last.bot } : null,
      result: s.phase === "results" && h?.result ? { units: h.result.units, coins: h.result.coins, winners: h.result.finish, aborted: h.result.aborted } : null,
      stake,
    };
  }
}
