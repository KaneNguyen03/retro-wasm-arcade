import { core, coreGeneration, guarded, readOut } from "../core";
import { CLOCK } from "./config";
import { REFUSALS } from "./rules";

const STEP_END = 2 ** 50;
const MODULE_FULL = -11;
const NO_CHANCES = 0xffff_ffff;

/** Whether `x` may be a step (`street::rules::steps::Step::number`); the rules then say whether it is open. */
export function isBoardStep(x: unknown): x is number {
  return typeof x === "number" && Number.isSafeInteger(x) && x >= 0 && x < STEP_END;
}

/** The version of the rules a page must have to play at this server's tables. */
export function boardRules(): number {
  return guarded(() => core().bg_rules());
}

/** What a game is dealt under: it never goes on under another build. */
export function boardBuild(): string {
  return `${guarded(() => core().tl_abi_version())}.${boardRules()}`;
}

/** When the pages have shown a step accepted at `now`, if they had shown those before it at `before`. */
export function boardShownAt(before: number, now: number): number {
  return Math.min(Math.max(before, now) + CLOCK.boardReplay, now + CLOCK.boardReplayMost);
}

export interface BoardView {
  /** The seat to move. */
  turn: number;
  over: boolean;
  /** The winner and the way of winning (`street::rules::Win`: 0 beaches, 1 a side, 2 the last one left, 3 groups, 4 worth at the step cap); -1 while the game goes on. */
  winner: number;
  how: number;
  /** Who is worth most now; the later in the order of play, if equal. */
  leader: number;
  /** The seats in the order they play, those not dealt in last. */
  order: number[];
  /** The chances used, from the index asked for. */
  chances: number[];
}

function deal(seed: bigint, seated: number): number {
  const [hi, lo] = [Number(seed >> 32n) >>> 0, Number(seed & 0xffffffffn) >>> 0];
  return guarded(() => {
    const h = core().bg_new(hi, lo, seated);
    if (h === MODULE_FULL) throw new WebAssembly.RuntimeError("too many boards in the module");
    return h;
  });
}

const held = new Map<string, BoardHand>();

/** One game of the property board game inside the wasm module. Call `free` when done. */
export class BoardHand {
  private h: number;
  readonly generation: number;
  private seen: BoardView | null = null;

  /**
   * A board for `table`, in place of any it held before: a table that was
   * evicted could not free its own. Those of tables that never woke here again
   * can still fill the module: `guarded` then throws it away, as after a trap,
   * and the second deal finds it empty.
   */
  constructor(
    seed: bigint,
    seated: number,
    private readonly table: string,
  ) {
    held.get(table)?.free();
    let h: number;
    try {
      h = deal(seed, seated);
    } catch (e) {
      if (!(e instanceof WebAssembly.RuntimeError)) throw e;
      h = deal(seed, seated);
    }
    if (h < 0) throw new Error("bad board seats");
    this.h = h;
    this.generation = coreGeneration();
    held.set(table, this);
  }

  private live<T>(f: (h: number) => T): T {
    if (this.h < 0 || this.generation !== coreGeneration()) throw new Error("the board was lost with its module");
    return guarded(() => f(this.h));
  }

  apply(seat: number, step: number): { ok: true } | { ok: false; refusal: string } {
    if (!isBoardStep(step)) return { ok: false, refusal: "bad_input" };
    const r = this.live((h) => core().bg_apply(h, seat, step));
    if (r <= 0) return { ok: false, refusal: REFUSALS[-r] ?? "refused" };
    this.seen = null;
    return { ok: true };
  }

  bot(): number {
    const step = this.live((h) => core().bg_bot(h));
    if (step < 0) throw new Error("no step is open");
    return step;
  }

  /** The game with the chances from `since` on. */
  view(since: number): BoardView {
    if (!Number.isInteger(since) || since < 0 || since > NO_CHANCES) throw new RangeError(`not an index of a chance: ${since}`);
    const n = this.live((h) => core().bg_view(h, since));
    if (n === 0) throw new Error("no board");
    return JSON.parse(readOut(n)) as BoardView;
  }

  /** The game without its chances. */
  now(): BoardView {
    return this.live(() => (this.seen ??= this.view(NO_CHANCES)));
  }

  free(): void {
    if (this.h >= 0 && this.generation === coreGeneration()) guarded(() => core().bg_free(this.h));
    this.h = -1;
    if (held.get(this.table) === this) held.delete(this.table);
  }
}
