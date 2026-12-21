import coreWasm from "./core.wasm";
import { ARENA_LOG_MAX } from "./gen/proto";

/** The interface version this file speaks; crates/core-wasm ABI_VERSION. */
export const ABI = 16;

/** What the server's one WebAssembly module (crates/core-wasm) exports. */
export interface Exports {
  memory: WebAssembly.Memory;
  tl_abi_version(): number;
  run_points(score: number, won: number, best: number): number;
  vn_day(ms: number): number;
  vn_week(ms: number): number;
  vn_week_start(week: number): number;
  run_judge(game: number, score: number, won: number, seconds: number): number;
  tl_out_ptr(): number;
  tl_new(seedHi: number, seedLo: number, starter: number, seated: number, rules: number): number;
  tl_free(h: number): void;
  tl_check(h: number, seat: number, cards: number): number;
  tl_apply(h: number, seat: number, cards: number): number;
  tl_bot(h: number, level: number, seedHi: number, seedLo: number): number;
  tl_auto(h: number): number;
  tl_auto_pass(h: number): number;
  tl_view(h: number): number;
  tl_legal(h: number, seat: number): number;
  tl_seat_view(h: number, seat: number): number;
  tl_points(h: number, human: number, acted: number, left: number, present: number): number;
  lq_new(hi: number, lo: number, seated: number): number;
  lq_free(h: number): void;
  lq_apply(h: number, seat: number, choice: number): number;
  lq_bot(h: number): number;
  lq_view(h: number): number;
  pk_new(hi: number, lo: number, seats: number, button: number, blind: number, a: number, b: number, c: number, d: number, e: number, f: number): number;
  pk_free(h: number): void;
  pk_check(h: number, seat: number, move: number): number;
  pk_apply(h: number, seat: number, move: number): number;
  pk_bot(h: number, level: number, hi: number, lo: number): number;
  pk_stand_in(h: number, seat: number): number;
  pk_view(h: number, seat: number): number;
  st_in_ptr(): number;
  st_payouts(seats: number, staked: number, unit: number): number;
  ar_in_ptr(len: number): number;
  ar_judge(sealed: number): number;
  ar_points(ranks: number, own: number): number;
  ar_new(players: number): number;
  ar_free(h: number): void;
  ar_step(h: number, codes: number, random: number): number;
  ar_state(h: number): number;
}

let module: WebAssembly.Module = coreWasm;
let instance: Exports | null = null;
let generation = 0;

/** Throws the module away after a trap (a panic in the rules), so one bad hand cannot break every table in this isolate. */
export function guarded<T>(f: () => T): T {
  try {
    return f();
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) {
      instance = null;
      generation += 1;
    }
    throw e;
  }
}

/** Goes up each time the module is made afresh: hands from an older instance are gone. */
export function coreGeneration(): number {
  return generation;
}

/** The module's exports, made on first use and again after a trap. */
export function core(): Exports {
  if (!instance) {
    const inst = new WebAssembly.Instance(module, {});
    const ex = inst.exports as unknown as Exports;
    if (ex.tl_abi_version() !== ABI) {
      throw new Error(`core.wasm speaks interface ${ex.tl_abi_version()}, this server ${ABI}`);
    }
    instance = ex;
  }
  return instance;
}

const decoder = new TextDecoder();

/** The last JSON answer of the wasm, `len` bytes long, from its output buffer. */
export function readOut(len: number): string {
  const ex = core();
  return decoder.decode(new Uint8Array(ex.memory.buffer, ex.tl_out_ptr(), len));
}

/** Loads `m` in place of core.wasm from the next call on (tests only; the architecture check refuses it elsewhere). */
export function useModule(m: WebAssembly.Module): void {
  module = m;
  instance = null;
  generation += 1;
}

/**
 * The judge of a bomb arena round (crates/core `arena::judge`; with `sealed`
 * false `arena::replay`) on `log`: its JSON verdict, or minus the refusal's
 * code. The one writer of a log into the module, all at once inside
 * `guarded`: a log longer than `ARENA_LOG_MAX` + 1 bytes is cut there, so it
 * still reads as too long, and the module is never handed more bytes than it
 * made room for. Only the arena's room calls it: a whole round costs tens of
 * milliseconds of CPU, and the routing Worker never calls it
 * (docs/game-services.md, "Where the judge runs").
 */
export function judgeArena(log: Uint8Array, sealed: boolean): string | number {
  return guarded(() => {
    const ex = core();
    const cut = log.subarray(0, ARENA_LOG_MAX + 1);
    const at = ex.ar_in_ptr(cut.length);
    if (at === 0) return -2;
    new Uint8Array(ex.memory.buffer, at, cut.length).set(cut);
    const answer = ex.ar_judge(sealed ? 1 : 0);
    return answer < 0 ? answer : readOut(answer);
  });
}

/** A round as `ArenaRound.state` gives it: the ticks played, whether it is over, the hash of its state (what a client in step reports), each seat's place once it is over, and a mask of the seats a bot has played while their robot stood. */
export interface ArenaState {
  tick: number;
  over: boolean;
  hash: string;
  ranks: number[];
  bots: number;
}

/**
 * A bomb arena round that a room steps a tick at a time as it sends each
 * tick: the judge's own steps (crates/core `arena::Round`), held in the
 * module by handle, so the room's verdict is the arena it already holds
 * (docs/adr/0011, amended 2026-12-21). A trap anywhere in the isolate
 * throws the module away and every handle with it (`guarded`): the round
 * is then `lost`, steps no more, and its room makes a new one and plays its
 * own log into it again with `replay`, a few hundred ticks an event, never
 * a whole round in one call.
 */
export class ArenaRound {
  private h: number;
  private readonly generation: number;

  /** A round of `players` seats from seat 0: 2 to 4. */
  constructor(readonly players: number) {
    const h = guarded(() => core().ar_new(players)) >>> 0;
    if (h === 0xffffffff) throw new RangeError(`not 2 to 4 seats: ${players}`);
    this.h = h;
    this.generation = generation;
  }

  /** Whether a trap has taken this round's handle: it then belongs to another round, or to none. */
  get lost(): boolean {
    return this.generation !== generation;
  }

  /** Plays one tick, `codes` holding each seat's code in 6 bits from seat 0 as a log does: whether the round is over, or null for a tick a log may not hold, which changes nothing. Throws when the round is lost. */
  step(codes: number, random: number): boolean | null {
    if (this.lost) throw new Error("the round was lost with its module");
    const answer = guarded(() => core().ar_step(this.h, codes >>> 0, random >>> 0));
    if (answer < -1) throw new Error(`ar_step gave ${answer}`);
    return answer < 0 ? null : answer === 1;
  }

  /** Plays up to `most` of the ticks a room logged as (codes, random) pairs in `log`, from the round's own tick on, and returns the ticks it has played then. */
  replay(log: Uint32Array, ticks: number, most: number): number {
    const from = this.state().tick;
    const to = Math.min(ticks, from + most);
    for (let tick = from; tick < to; tick++) this.step(log[2 * tick], log[2 * tick + 1]);
    return to;
  }

  state(): ArenaState {
    if (this.lost) throw new Error("the round was lost with its module");
    return JSON.parse(readOut(guarded(() => core().ar_state(this.h)))) as ArenaState;
  }

  /** Gives the handle back, for the next round to take; a lost round has none to give. This round steps no more. */
  free(): void {
    if (!this.lost) guarded(() => core().ar_free(this.h));
    this.h = 0xffffffff;
  }
}
