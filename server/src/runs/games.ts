import { core, guarded } from "../core";
import { GAME_IDS } from "../gen/proto";

export { BEST_BONUS, WIN_BONUS } from "../gen/proto";

/** The points of a finished run (`proto::points_for`, in the server's wasm); `score` a whole number from 0 to 2^32 − 1. */
export function pointsFor(score: number, won: boolean, newBest: boolean): number {
  if (!Number.isInteger(score) || score < 0 || score >= 2 ** 32) throw new RangeError(`not a score from 0 to 2^32 - 1: ${score}`);
  return guarded(() => core().run_points(score, won ? 1 : 0, newBest ? 1 : 0));
}

const REFUSALS = [null, "score_out_of_range", "game_has_no_win", "too_short", "win_too_fast", "scored_too_fast", "unknown_game"];

/** Why a run of `game` is refused, or null when a real run could produce it (`arcade_core::judge` and its `GAME_RULES`, in the server's wasm). */
export function judge(game: string, score: number, won: boolean, seconds: number): string | null {
  const code = guarded(() => core().run_judge(GAME_IDS.indexOf(game), score, won ? 1 : 0, seconds));
  const refused = REFUSALS[code];
  if (refused === undefined) throw new Error(`run_judge gave ${code}`);
  return refused;
}
