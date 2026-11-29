// What the server accepts from each game, and how a score becomes points.
//
// Single-player games run in the browser, so the server cannot know what
// happened in a run: it can only refuse results that no real run could
// produce. Each game's limits come from its scoring code (src/games/*.rs) and
// are set at about twice the fastest play we could construct, so that a good
// player is never refused. docs/backend.md explains each number.

export interface GameRules {
  /** Highest score a run can reach. */
  maxScore: number;
  /** Score per second of the run, sustained... */
  perSecond: number;
  /** ...plus this much at once (an end-of-run bonus, a last load). */
  burst: number;
  /** A run that scored must last at least this many seconds. */
  minSeconds: number;
  /** Shortest win in seconds; `null` when the game has no win. */
  minWinSeconds: number | null;
}

export const GAMES: Record<string, GameRules> = {
  // Loads of 20 to 600 (a gem); the quickest round trip for a gem is about
  // 1.5 s, so even all gems stay under 400/s. A load on the hook at time-up
  // counts (burst). Levels chain while the quota is met: no fixed maximum
  // beyond a generous ceiling. No win: the run ends at a missed quota.
  hook_miner: { maxScore: 200_000, perSecond: 400, burst: 1_200, minSeconds: 2, minWinSeconds: null },
  // 100 a drone, 250 a cleared wave of four; one shot each 0.42 s. No win.
  tank_siege: { maxScore: 200_000, perSecond: 150, burst: 500, minSeconds: 2, minWinSeconds: null },
  // 48 pairs at 20 + up to 50 combo bonus (3,360), plus 5 a second left of
  // 300 when the board is cleared (1,500): 4,860 at most.
  link_tiles: { maxScore: 4_860, perSecond: 100, burst: 1_600, minSeconds: 2, minWinSeconds: 20 },
  // 40 to 120 a bird, 200 a spare power-up, 300 a cleared flock; three beams
  // every 0.27 s at full power. No win.
  star_flock: { maxScore: 500_000, perSecond: 400, burst: 600, minSeconds: 2, minWinSeconds: null },
  // 300 for each of the three wisps, 10 a crate, and 5 a second under the
  // 180 s par at the win (900): about 3,000 at most.
  bomb_maze: { maxScore: 4_000, perSecond: 150, burst: 1_000, minSeconds: 2, minWinSeconds: 8 },
  // Tiến lên against bots (practice, offline rules from crates/cards): 300,
  // 150, 60 or 0 for the place, 20 a round won and 50 a chop, all times the
  // room (x1, x2, x3). At most about (300 + 13 x 20 + 6 x 50) x 3 = 2,580
  // a hand; the place points land at once at the end (burst). A win means
  // playing out 13 cards against three bots: not under 15 s. These are
  // points only; offline card play never touches coins.
  // Poker against five bots (practice chips, src/games/poker.rs): 10 for the
  // first decision, then at the end 100 plus the chips won, at most 500: 610
  // at most, all at once (burst). The quickest hand (every bot folds to the
  // player) still takes five bot turns of 0.48 s: not under 2 s. Points only;
  // offline Poker never touches coins.
  poker: { maxScore: 610, perSecond: 60, burst: 610, minSeconds: 2, minWinSeconds: 2 },
  tien_len: { maxScore: 3_000, perSecond: 60, burst: 1_000, minSeconds: 2, minWinSeconds: 15 },
};

// The rule of `points_for` in src/points.rs; a test keeps them equal.
export const MAX_FROM_SCORE = 50;
export const WIN_BONUS = 15;
export const BEST_BONUS = 5;

/**
 * Points for a run: nothing for a score of 0, otherwise half the square root
 * of the score, at least 1 and at most MAX_FROM_SCORE, plus the bonuses.
 */
export function pointsFor(score: number, won: boolean, newBest: boolean): number {
  if (score <= 0) {
    return 0;
  }
  const fromScore = Math.min(MAX_FROM_SCORE, Math.max(1, Math.floor(Math.sqrt(score) / 2)));
  return fromScore + (won ? WIN_BONUS : 0) + (newBest ? BEST_BONUS : 0);
}

/** Why a result is refused, or null when it is possible. */
export function judge(rules: GameRules, score: number, won: boolean, seconds: number): string | null {
  if (!Number.isInteger(score) || score < 0 || score > rules.maxScore) {
    return "score_out_of_range";
  }
  if (won && rules.minWinSeconds === null) {
    return "game_has_no_win";
  }
  if (score > 0 && seconds < rules.minSeconds) {
    return "too_short";
  }
  if (won && rules.minWinSeconds !== null && seconds < rules.minWinSeconds) {
    return "win_too_fast";
  }
  if (score > rules.burst + rules.perSecond * seconds) {
    return "scored_too_fast";
  }
  return null;
}
