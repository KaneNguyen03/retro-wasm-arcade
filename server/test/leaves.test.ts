import { describe, expect, it } from "vitest";
import cardsWasm from "../src/cards.wasm";
import { useModule } from "../src/core";
import { pointsFor } from "../src/games";
import { BEST_BONUS, DAY_MS, MAX_FROM_SCORE, VN_OFFSET_MS, WIN_BONUS } from "../src/gen/proto";
import { dayOf, weekOf, weekStart } from "../src/time";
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
      for (const f of [() => pointsFor(400, false, false), () => dayOf(0), () => weekOf(0), () => weekStart(0)]) {
        expect(f).toThrow(WebAssembly.RuntimeError);
      }
    } finally {
      useModule(cardsWasm);
    }
    expect(pointsFor(400, false, false)).toBe(10);
  });
});
