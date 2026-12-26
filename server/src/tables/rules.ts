// The Tiến lên rules from the game's own Rust crate (crates/cards), compiled
// to WebAssembly (crates/core-wasm, built into ../core.wasm by
// scripts/build-rules-wasm.sh, loaded by ../core.ts) and called from here. No rule is written in
// TypeScript: dealing, checking, applying, the bots and the settlement are
// the crate's.
//
// A set of cards is its 52-bit mask as a number (exact in a double). A move
// is a mask, or PASS.

import { POKER_CALL as CALL, POKER_CHECK as CHECK, POKER_FOLD as FOLD, POKER_MAX_CHIPS } from "../gen/proto";
import { core, coreGeneration, guarded, readOut } from "../core";

export const PASS = -1;

/** Refusal codes from the crate (negative returns), by name. */
export const REFUSALS: Record<number, string> = {
  1: "hand_over",
  2: "not_your_turn",
  3: "not_in_hand",
  4: "not_a_combination",
  5: "must_include_lowest",
  6: "does_not_beat",
  7: "cannot_pass_lead",
  8: "no_finish_on_twos",
  9: "no_table",
  10: "bad_input",
};

export interface Outcome {
  chop: boolean;
  handOver: boolean;
  /** The place the mover finished in (1 to 4), or 0. */
  finished: number;
  /** The seat that won the round, or -1. */
  roundWonBy: number;
}

export function decodeOutcome(code: number): Outcome {
  return {
    chop: (code & 2) !== 0,
    handOver: (code & 4) !== 0,
    finished: (code >> 4) & 15,
    roundWonBy: code & 8 ? (code >> 8) & 15 : -1,
  };
}

/** The state of a table as the crate reports it, every hand included. */
export interface View {
  turn: number;
  over: boolean;
  hands: number[];
  trick: { cards: number; by: number; kind: string; len: number; top: number } | null;
  passed: boolean[];
  finish: number[];
  mustInclude: number | null;
  played: number;
  plays: number;
  instant: { seat: number; kind: string } | null;
  chain: [number, number, number] | null;
  chops: number[];
  settlement: number[] | null;
  /** The host's rule options this hand is played by (RULES below). */
  rules: number;
  /** Seats placed at the bottom: cóng (no card played when 1st went out), stuck on a 2. */
  cong: boolean[];
  stuck: boolean[];
  /** The play each seat went out with (0 for a seat still holding cards). */
  outWith: number[];
  /** 1st went out with a play holding the 3♠. */
  spadeOut: boolean;
  /** The settlement piece by piece, once the hand is over (units per seat). */
  breakdown: { places: number[]; chops: number[]; leftovers: number[]; doubled: boolean } | null;
}

/**
 * Tiến lên rule options a private room's host may choose (crates/cards
 * `Rules::bits`): bit 0 về 3 bích, 1 cóng, 2 bombs in left-overs, 3 no
 * finish on 2s, 4 one colour wins outright; bits 5-6 the payout (0 by
 * place, 1 nhất ăn tất, 2 by cards). Anything else is refused.
 */
export const RULES = {
  spadeThree: 1,
  cong: 2,
  leftoverBombs: 4,
  noTwoFinish: 8,
  oneColour: 16,
  payoutShift: 5,
  /** Rules::default().bits(): về 3 bích, cóng, bombs in left-overs, one colour; by place. */
  defaults: 0b10111,
};

/** Whether `x` is a rule-options number the rules accept (0 to 95). */
export function isRuleBits(x: unknown): x is number {
  return typeof x === "number" && Number.isInteger(x) && x >= 0 && x < 96;
}

/** What one seat may see: the crate's SeatView (Table::view), nothing more. */
export interface SeatView {
  seat: number;
  hand: number;
  cardsLeft: number[];
  turn: number;
  trick: { cards: number; by: number; kind: string; len: number; top: number } | null;
  passed: boolean[];
  finish: number[];
  mustInclude: number | null;
  played: number;
  history: [number, number][];
  instant: { seat: number; kind: string } | null;
  over: boolean;
  cong: boolean[];
  stuck: boolean[];
}

/** Splits a 64-bit seed (a decimal string) into its two 32-bit halves. */
export function seedHalves(seed: bigint): [number, number] {
  const s = BigInt.asUintN(64, seed);
  return [Number(s >> 32n), Number(s & 0xffffffffn)];
}

/** Cards in a mask. */
export function count(mask: number): number {
  let n = 0;
  let m = BigInt(mask);
  while (m) {
    n += Number(m & 1n);
    m >>= 1n;
  }
  return n;
}

export function isMask(x: unknown): x is number {
  return typeof x === "number" && Number.isInteger(x) && x > 0 && x < 2 ** 52;
}

/** One hand of Tiến lên inside the wasm module. Call `free` when done. */
export class Hand {
  private h: number;
  /** The module instance this hand lives in (see `guarded`). */
  readonly generation: number;

  /**
   * Deals from `seed`; `starter` is the previous hand's winner, or -1 for a
   * first hand. `seated` is a mask of the seats dealt in (bit s for seat s;
   * 15, all four, by default): a private room's host may leave seats empty.
   * `options` are the host's rule options (RULES; the defaults otherwise).
   */
  constructor(seed: bigint, starter: number, seated = 15, options: number = RULES.defaults) {
    if (!isRuleBits(options)) throw new Error("bad rule options");
    const [hi, lo] = seedHalves(seed);
    const h = guarded(() => core().tl_new(hi, lo, starter, seated, options));
    if (h === 0xffffffff || h === -1) throw new Error("bad rule options");
    this.h = h;
    this.generation = coreGeneration();
  }

  /** 0 when `seat` may make the move, else the refusal's name. */
  check(seat: number, move: number): string | null {
    const r = guarded(() => core().tl_check(this.h, seat, move));
    return r === 0 ? null : REFUSALS[-r] ?? "refused";
  }

  /** Applies the move, or refuses it and changes nothing. */
  apply(seat: number, move: number): { ok: true; outcome: Outcome } | { ok: false; refusal: string } {
    const r = guarded(() => core().tl_apply(this.h, seat, move));
    return r > 0 ? { ok: true, outcome: decodeOutcome(r) } : { ok: false, refusal: REFUSALS[-r] ?? "refused" };
  }

  /** The move a bot of `level` makes for the seat to move, seeded. */
  bot(level: number, seed: bigint): number {
    const [hi, lo] = seedHalves(seed);
    const m = guarded(() => core().tl_bot(this.h, level, hi, lo));
    if (m === -2 || m === -9) throw new Error("no seat may move");
    return m;
  }

  /**
   * Auto-finish ("về"): the next play of a finish that cannot fail for the
   * seat to move (its whole hand at once, or a play nobody still in can
   * beat, in a run of such plays), or null. Decided here, where every hand
   * is known; never by a client.
   */
  auto(): number | null {
    const m = guarded(() => core().tl_auto(this.h));
    return m >= 0 ? m : null;
  }

  /**
   * Auto-pass: the seat to move holds fewer cards than any play that could
   * beat the one on the table, so a pass is its only move. Card counts and
   * the trick only, which every player sees.
   */
  autoPass(): boolean {
    const r = guarded(() => core().tl_auto_pass(this.h));
    if (r < 0) throw new Error("no table");
    return r === 1;
  }

  view(): View {
    return JSON.parse(this.viewText()) as View;
  }

  /** The state exactly as the crate wrote it (the parity test hashes it). */
  viewText(): string {
    const n = guarded(() => core().tl_view(this.h));
    if (n === 0) throw new Error("no table");
    return readOut(n);
  }

  /** What `seat` may see, exactly as the crate's `Table::view` gives it. */
  seatView(seat: number): SeatView {
    return JSON.parse(this.seatViewText(seat)) as SeatView;
  }

  seatViewText(seat: number): string {
    const n = guarded(() => core().tl_seat_view(this.h, seat));
    if (n === 0) throw new Error("no table or seat");
    return readOut(n);
  }

  /**
   * The weekly points each seat earns from the finished hand, before the
   * daily cap (`arcade_core::hand_points::tien_len`), from what the table
   * saw, as masks (bit s for seat s): a person sits there, made a move of
   * their own, left during the hand, is at the table. Null while the hand
   * is not over: a hand that did not end earns nothing.
   */
  points(human: number, acted: number, left: number, present: number): number[] | null {
    const packed = guarded(() => core().tl_points(this.h, human, acted, left, present));
    if (packed === -1) return null;
    if (packed < 0) throw new Error("no table");
    return [0, 1, 2, 3].map((seat) => (packed >> (8 * seat)) & 255);
  }

  legal(seat: number): number[] {
    const n = guarded(() => core().tl_legal(this.h, seat));
    return n === 0 ? [] : (JSON.parse(readOut(n)) as number[]);
  }

  free(): void {
    if (this.generation === coreGeneration()) guarded(() => core().tl_free(this.h));
    this.h = -1;
  }
}

// --- Poker (Texas Hold'em) ----------------------------------------------------

export { CALL, CHECK, FOLD };

export function isPokerMove(x: unknown): x is number {
  return typeof x === "number" && Number.isInteger(x) && (x === FOLD || x === CHECK || x === CALL || (x >= 1 && x <= POKER_MAX_CHIPS));
}

/** What one seat may see of a Poker hand: the crate's SeatView, plus the
 *  settlement and the next button once it is over. Never another seat's hole
 *  cards before a contested showdown, never the seed, the deck or a burn card. */
export interface PokerView {
  seat: number;
  mine: number;
  board: number;
  turn: number;
  button: number;
  street: number;
  pot: number;
  toCall: number;
  minRaise: number;
  maxRaise: number;
  canRaise: boolean;
  over: boolean;
  stacks: number[];
  bets: number[];
  contributed: number[];
  folded: boolean[];
  shown: number[];
  settlement: number[] | null;
  nextButton: number;
}

/** Poker refusal codes from the crate (crates/core-wasm/src/poker.rs). */
export const POKER_REFUSALS: Record<number, string> = {
  1: "hand_over",
  2: "not_your_turn",
  9: "no_table",
  10: "bad_input",
  21: "cannot_check",
  22: "nothing_to_call",
  23: "bad_raise",
  24: "raise_not_open",
};

/** One Poker hand inside the wasm module. Call `free` when done. */
export class PokerHand {
  private h: number;
  readonly generation: number;
  readonly seats: number;

  constructor(seed: bigint, stacks: number[], button: number, blind: number) {
    const [hi, lo] = seedHalves(seed);
    const s = [0, 0, 0, 0, 0, 0].map((_, i) => stacks[i] ?? 0);
    const h = guarded(() => core().pk_new(hi, lo, stacks.length, button, blind, s[0], s[1], s[2], s[3], s[4], s[5]));
    if (h < 0) throw new Error("bad poker deal");
    this.h = h;
    this.seats = stacks.length;
    this.generation = coreGeneration();
  }

  check(seat: number, move: number): string | null {
    const r = guarded(() => core().pk_check(this.h, seat, move));
    return r === 0 ? null : POKER_REFUSALS[-r] ?? "refused";
  }

  apply(seat: number, move: number): { ok: true; over: boolean } | { ok: false; refusal: string } {
    const r = guarded(() => core().pk_apply(this.h, seat, move));
    if (r > 0) return { ok: true, over: (r & 4) !== 0 };
    return { ok: false, refusal: POKER_REFUSALS[-r] ?? "refused" };
  }

  bot(level: number, seed: bigint): number {
    const [hi, lo] = seedHalves(seed);
    const m = guarded(() => core().pk_bot(this.h, level, hi, lo));
    if (m === -9) throw new Error("no seat may move");
    return m;
  }

  standIn(seat: number): number {
    const m = guarded(() => core().pk_stand_in(this.h, seat));
    if (m === -9) throw new Error("no seat may move");
    return m;
  }

  viewText(seat: number): string {
    const n = guarded(() => core().pk_view(this.h, seat));
    if (n === 0) throw new Error("no table or seat");
    return readOut(n);
  }

  view(seat: number): PokerView {
    return JSON.parse(this.viewText(seat)) as PokerView;
  }

  turnOf(): number {
    return this.view(0).turn;
  }

  free(): void {
    if (this.generation === coreGeneration()) guarded(() => core().pk_free(this.h));
    this.h = -1;
  }
}

export class QuaysHand {
  private h: number;
  readonly generation: number;

  constructor(seed: bigint, seated: number) {
    const [hi, lo] = seedHalves(seed);
    this.h = guarded(() => core().lq_new(hi, lo, seated));
    if (this.h < 0) throw new Error("bad market seats");
    this.generation = coreGeneration();
  }

  apply(seat: number, choice: number): { ok: true } | { ok: false; refusal: string } {
    const r = guarded(() => core().lq_apply(this.h, seat, choice));
    return r > 0 ? { ok: true } : { ok: false, refusal: REFUSALS[-r] ?? "refused" };
  }

  bot(): number {
    const choice = guarded(() => core().lq_bot(this.h));
    if (choice < 0) throw new Error("no property move available");
    return choice;
  }

  view(): { turn: number; over: boolean; winners: number; leaders: number; rolls: number[] } {
    const n = guarded(() => core().lq_view(this.h));
    if (!n) throw new Error("no market");
    return JSON.parse(readOut(n));
  }

  free(): void {
    if (this.generation === coreGeneration()) guarded(() => core().lq_free(this.h));
    this.h = -1;
  }
}
