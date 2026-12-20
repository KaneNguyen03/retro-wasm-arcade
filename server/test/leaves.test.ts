import { describe, expect, it } from "vitest";
import coreWasm from "../src/core.wasm";
import { useModule } from "../src/core";
import { judge, pointsFor } from "../src/runs/games";
import { BEST_BONUS, DAY_MS, GAME_IDS, MAX_FROM_SCORE, VN_OFFSET_MS, WIN_BONUS } from "../src/gen/proto";
import { dayOf, weekOf, weekStart } from "../src/shared/time";
import echoWasm from "./echo.wasm";
import trapWasm from "./trap.wasm";

function oldPointsFor(score: number, won: boolean, newBest: boolean): number {
  if (score <= 0) {
    return 0;
  }
  const fromScore = Math.min(MAX_FROM_SCORE, Math.max(1, Math.floor(Math.sqrt(score) / 2)));
  return fromScore + (won ? WIN_BONUS : 0) + (newBest ? BEST_BONUS : 0);
}

function oldDayOf(nowMs: number): number {
  return Math.floor((nowMs + VN_OFFSET_MS) / DAY_MS);
}

function oldWeekOf(nowMs: number): number {
  return Math.floor((oldDayOf(nowMs) + 3) / 7);
}

function oldWeekStart(week: number): number {
  return (week * 7 - 3) * DAY_MS - VN_OFFSET_MS;
}

interface GameRules {
  maxScore: number;
  perSecond: number;
  burst: number;
  minSeconds: number;
  minWinSeconds: number | null;
}

const EXPECTED_GAMES: Record<string, GameRules> = {
  hook_miner: { maxScore: 200_000, perSecond: 400, burst: 1_200, minSeconds: 2, minWinSeconds: null },
  link_tiles: { maxScore: 4_860, perSecond: 100, burst: 1_600, minSeconds: 2, minWinSeconds: 20 },
  star_flock: { maxScore: 500_000, perSecond: 400, burst: 600, minSeconds: 2, minWinSeconds: null },
  lantern_quays: { maxScore: 1_320, perSecond: 90, burst: 240, minSeconds: 2, minWinSeconds: 10 },
  bomb_factory: { maxScore: 625, perSecond: 150, burst: 25, minSeconds: 2, minWinSeconds: 4 },
  solitaire: { maxScore: 1_044, perSecond: 30, burst: 600, minSeconds: 2, minWinSeconds: 15 },
  xi_dach: { maxScore: 600, perSecond: 23, burst: 510, minSeconds: 2, minWinSeconds: 4 },
  poker: { maxScore: 610, perSecond: 60, burst: 610, minSeconds: 2, minWinSeconds: 2 },
  tien_len: { maxScore: 3_000, perSecond: 60, burst: 1_000, minSeconds: 2, minWinSeconds: 15 },
};

function oldJudge(rules: GameRules, score: number, won: boolean, seconds: number): string | null {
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

function oldFinishJudge(game: string, score: number, won: boolean, seconds: number): string | null {
  const rules = EXPECTED_GAMES[game];
  return rules ? oldJudge(rules, score, won, seconds) : "unknown_game";
}

function mulberry32(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const RANDOM = 10_000;
const MS = 2 ** 43;

describe("the points rule and the Vietnam day and week, in the server's wasm", () => {
  it("give what the TypeScript they replace gave, on 10,000 seeded inputs each and every edge", () => {
    const r = mulberry32(1);
    const scores = Array.from({ length: RANDOM }, () => Math.floor(r() * 600_001));
    for (let n = 0; n <= 60; n++) scores.push(4 * n * n - 1, 4 * n * n, 4 * n * n + 1);
    scores.push(0, 1, 2 ** 31 - 1, 2 ** 31, 2 ** 32 - 1);
    let checks = 0;
    for (const score of scores.filter((s) => s >= 0)) {
      for (const [won, best] of [[false, false], [true, false], [false, true], [true, true]]) {
        expect(pointsFor(score, won, best), `pointsFor(${score}, ${won}, ${best})`).toBe(oldPointsFor(score, won, best));
        checks++;
      }
    }
    const t = mulberry32(2);
    const times = Array.from({ length: RANDOM }, (_, i) => {
      const sign = t() < 0.5 ? -1 : 1;
      return i % 2 ? sign * Math.floor(2 ** (t() * 43)) : Math.trunc((t() * 2 - 1) * (MS - 1));
    });
    for (let day = -1_000; day <= 30_000; day++) {
      const midnight = day * DAY_MS - VN_OFFSET_MS;
      times.push(midnight - 1, midnight, midnight + 1);
    }
    times.push(0, -0, -1, MS - 1, -(MS - 1));
    for (const ms of times) {
      expect([dayOf(ms), weekOf(ms)], `day and week of ${ms}`).toEqual([oldDayOf(ms), oldWeekOf(ms)]);
      checks += 2;
    }
    const w = mulberry32(3);
    const weeks = Array.from({ length: RANDOM }, () => Math.trunc((w() * 2 - 1) * 16_383));
    weeks.push(0, 1, -1, 14_544, -14_544, 16_383, -16_383);
    for (const week of weeks) {
      expect(weekStart(week), `weekStart(${week})`).toBe(oldWeekStart(week));
      checks++;
    }
    expect(checks).toBe(256_771);
  });

  it("refuse, before the wasm, what no caller passes and the old TypeScript read differently", () => {
    for (const ms of [0.5, -0.5, -25_200_000.5, MS, -MS, NaN, Infinity]) {
      expect(() => dayOf(ms), `dayOf(${ms})`).toThrow(RangeError);
      expect(() => weekOf(ms), `weekOf(${ms})`).toThrow(RangeError);
    }
    for (const week of [0.5, 16_384, -16_384, NaN]) expect(() => weekStart(week), `weekStart(${week})`).toThrow(RangeError);
    for (const score of [0.5, -1, 2 ** 32, NaN]) expect(() => pointsFor(score, false, false), `pointsFor(${score})`).toThrow(RangeError);
  });

  it("let a trap reach the caller, never a default", () => {
    useModule(trapWasm);
    try {
      for (const f of [() => pointsFor(400, false, false), () => dayOf(0), () => weekOf(0), () => weekStart(0), () => judge("hook_miner", 0, false, 60)]) {
        expect(f).toThrow(WebAssembly.RuntimeError);
      }
    } finally {
      useModule(coreWasm);
    }
    expect(pointsFor(400, false, false)).toBe(10);
  });
});

describe("the judge of a run's result, in the server's wasm", () => {
  it("matches the reference limits, on 10,000 seeded inputs per game and every edge, but passes a Tiến lên win no bigger than a win at the deal before 15 s", () => {
    let checks = 0;
    let quick = 0;
    const seen = new Set<string | null>();
    const same = (game: string, score: number, won: boolean, seconds: number) => {
      const old = oldFinishJudge(game, score, won, seconds);
      const short = game === "tien_len" && won && old === "win_too_fast" && score <= 900;
      const want = short ? oldJudge({ ...EXPECTED_GAMES.tien_len, minWinSeconds: -Infinity }, score, won, seconds) : old;
      expect(judge(game, score, won, seconds), `judge(${game}, ${score}, ${won}, ${seconds})`).toBe(want);
      seen.add(old);
      checks++;
      if (short) quick++;
    };
    for (const [i, game] of GAME_IDS.entries()) {
      const rules = EXPECTED_GAMES[game];
      const r = mulberry32(10 + i);
      for (let n = 0; n < RANDOM; n++) {
        const seconds = n % 2 ? r() * 10_000 : r() * ((2 * rules.maxScore) / rules.perSecond);
        same(game, Math.floor(r() * (rules.maxScore + 2)), r() < 0.5, seconds);
      }
      const times = [0, -0, -1, 1e-9, 10_000, Infinity, -Infinity, NaN];
      for (const at of [rules.minSeconds, rules.minWinSeconds ?? 0]) times.push(at - 1e-9, at, at + 1e-9);
      for (let k = 0; k <= 100; k++) times.push(k / 10);
      for (let k = 0; k < 100; k++) times.push(r() * (rules.maxScore / rules.perSecond));
      for (const seconds of times) {
        const limit = rules.burst + rules.perSecond * seconds;
        const scores = [0, -0, 1, -1, 0.5, 900, 901, rules.maxScore - 1, rules.maxScore, rules.maxScore + 1, 2 ** 53, 1e20, NaN, Infinity, -Infinity];
        if (Number.isFinite(limit)) scores.push(Math.floor(limit), Math.floor(limit) + 1, Math.ceil(limit), limit);
        for (const score of scores) for (const won of [false, true]) same(game, score, won, seconds);
      }
    }
    for (const game of ["", "hook-miner", "HOOK_MINER", "pac_man", "hook_miner "]) {
      for (const score of [0, 1, 400]) for (const won of [false, true]) same(game, score, won, 60);
    }
    expect([...seen].sort()).toEqual([null, "game_has_no_win", "score_out_of_range", "scored_too_fast", "too_short", "unknown_game", "win_too_fast"].sort());
    expect(checks).toBe(163_344);
    expect(quick).toBe(574);
  });

  it("refuses to read a code it does not know: the run is not judged", () => {
    useModule(echoWasm);
    try {
      expect(judge("hook_miner", 400, false, 60)).toBeNull();
      expect(judge("star_flock", 400, false, 60)).toBe("game_has_no_win");
      expect(() => judge("pac_man", 400, false, 60)).toThrow("run_judge gave -1");
    } finally {
      useModule(coreWasm);
    }
  });
});
