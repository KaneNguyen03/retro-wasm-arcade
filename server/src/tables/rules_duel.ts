import { core, coreGeneration, guarded } from "../core";
import { REFUSALS } from "./rules";

const MODULE_FULL = -11;
const MOVE_END = 2 ** 31;

/** Whether `x` may be a move of a two-person game (`boards::Duel::apply`: -1 gives up); the rules then say whether it is open. */
export function isDuelMove(x: unknown): x is number {
  return typeof x === "number" && Number.isInteger(x) && x >= -1 && x < MOVE_END;
}

/** The version of the rules a client must have to play at this server's tables; a game never goes on under another. */
export function duelRules(): number {
  return guarded(() => core().du_rules());
}

export interface DuelView {
  /** The seat to move. */
  turn: number;
  over: boolean;
  /** The seat that won, or -1: a draw, or a game that goes on. */
  winner: number;
  /** Why it ended (`boards::Reason`: 0 a row, 1 a full board, 2 given up); -1 while it goes on. */
  how: number;
}

function begin(game: number, first: number): number {
  return guarded(() => {
    const h = core().du_new(game, first);
    if (h === MODULE_FULL) throw new WebAssembly.RuntimeError("too many games for two in the module");
    return h;
  });
}

const held = new Map<string, DuelHand>();
let heldIn = coreGeneration();

/** One two-person game inside the wasm module. Call `free` when done. */
export class DuelHand {
  private h: number;
  readonly generation: number;

  /**
   * A game for `table`, in place of any it held before, as `BoardHand` does: a
   * table that was evicted could not free its own. Those of tables that never
   * woke here again can still fill the module: `guarded` then throws it away,
   * and the second try finds it empty.
   */
  constructor(
    game: number,
    first: number,
    private readonly table: string,
  ) {
    held.get(table)?.free();
    let h: number;
    try {
      h = begin(game, first);
    } catch (e) {
      if (!(e instanceof WebAssembly.RuntimeError)) throw e;
      console.warn("rules module thrown away at a game for two", e.message);
      h = begin(game, first);
    }
    if (h < 0) throw new Error("no such game, or no such seat to begin it");
    this.h = h;
    this.generation = coreGeneration();
    if (heldIn !== this.generation) held.clear();
    heldIn = this.generation;
    held.set(table, this);
  }

  /** How many games tables hold in the module there is now. */
  static get held(): number {
    return held.size;
  }

  private live<T>(f: (h: number) => T): T {
    if (this.h < 0 || this.generation !== coreGeneration()) throw new Error("the game was lost with its module");
    return guarded(() => f(this.h));
  }

  apply(seat: number, move: number): { ok: true } | { ok: false; refusal: string } {
    if (!isDuelMove(move)) return { ok: false, refusal: "bad_input" };
    const r = this.live((h) => core().du_apply(h, seat, move));
    return r > 0 ? { ok: true } : { ok: false, refusal: REFUSALS[-r] ?? "refused" };
  }

  now(): DuelView {
    const s = this.live((h) => core().du_state(h));
    if (s < 0) throw new Error("no such game");
    const over = (s & 2) !== 0;
    return { turn: s & 1, over, winner: ((s >> 2) & 3) - 1, how: over ? s >> 4 : -1 };
  }

  free(): void {
    if (this.h >= 0 && this.generation === coreGeneration()) guarded(() => core().du_free(this.h));
    this.h = -1;
    if (held.get(this.table) === this) held.delete(this.table);
  }
}
