import { core, guarded } from "../core";
import { ARENA_SEATS, GAME_IDS } from "../gen/proto";

export { BEST_BONUS, WIN_BONUS } from "../gen/proto";

/** The points of a finished run (`proto::points_for`, in the server's wasm); `score` a whole number from 0 to 2^32 − 1. */
export function pointsFor(score: number, won: boolean, newBest: boolean): number {
  if (!Number.isInteger(score) || score < 0 || score >= 2 ** 32) throw new RangeError(`not a score from 0 to 2^32 - 1: ${score}`);
  return guarded(() => core().run_points(score, won ? 1 : 0, newBest ? 1 : 0));
}

/** The points each seat of a bomb arena round earns from the round's places (`arcade_core::hand_points::arena`, in the server's wasm). `places` by seat: 1 the best, shared when even, 0 for an empty seat; `own` false for a seat no person played all through. */
export function arenaPoints(places: number[], own: boolean[]): number[] {
  if (places.length !== ARENA_SEATS || !places.every((p) => Number.isInteger(p) && p >= 0 && p <= ARENA_SEATS)) throw new RangeError(`not the places of ${ARENA_SEATS} seats: ${places}`);
  const ranks = places.reduce((packed, p, seat) => packed | (p << (4 * seat)), 0);
  const mine = places.reduce((mask, _, seat) => mask | (own[seat] ? 1 << seat : 0), 0);
  const packed = guarded(() => core().ar_points(ranks, mine)) >>> 0;
  return places.map((_, seat) => (packed >>> (8 * seat)) & 255);
}

const REFUSALS = [null, "score_out_of_range", "game_has_no_win", "too_short", "win_too_fast", "scored_too_fast", "unknown_game"];

/** Why a run of `game` is refused, or null when a real run could produce it (`arcade_core::judge` and its `GAME_RULES`, in the server's wasm). */
export function judge(game: string, score: number, won: boolean, seconds: number): string | null {
  const code = guarded(() => core().run_judge(GAME_IDS.indexOf(game), score, won ? 1 : 0, seconds));
  const refused = REFUSALS[code];
  if (refused === undefined) throw new Error(`run_judge gave ${code}`);
  return refused;
}
