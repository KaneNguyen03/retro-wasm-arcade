import { describe, expect, it } from "vitest";
import { core, readOut } from "../src/core";
import coreWasm from "../src/core.wasm";
import { mulberry32 } from "./tables-helpers";

function view(h: number, since = 0): { turn: number; over: boolean; winner: number; how: number; leader: number; order: number[]; chances: number[] } {
  return JSON.parse(readOut(core().bg_view(h, since)));
}

describe("the property board game in the rules module", () => {
  it("exports the server's own functions and none of the page's", () => {
    const names = WebAssembly.Module.exports(coreWasm).map((x) => x.name);
    expect(names).toContain("bg_apply");
    expect(names.filter((n) => ["start", "join", "roll", "depart", "decide", "replay", "step", "dues", "bot", "offers", "ladder"].includes(n))).toEqual([]);
  });

  it("plays whole games by bot steps, tells no seed, and gives the same game from the same seed and steps", () => {
    for (const [g, mask] of [3, 7, 15, 9, 10].entries()) {
      const a = core().bg_new(g + 1, 4_000_000_000 + g, mask);
      const b = core().bg_new(g + 1, 4_000_000_000 + g, mask);
      expect(a).toBeGreaterThanOrEqual(0);
      const seated = [0, 1, 2, 3].filter((s) => (mask >> s) & 1);
      expect(view(a).order.slice(0, seated.length).sort()).toEqual(seated);
      const steps: number[] = [];
      for (let step = core().bg_bot(a); step >= 0; step = core().bg_bot(a)) {
        expect(step % 64, "no duel in a game dealt without charms").not.toBe(6);
        const { turn } = view(a);
        expect(seated).toContain(turn);
        const code = core().bg_apply(a, turn, step);
        expect([1, 5]).toContain(code);
        expect(core().bg_apply(b, turn, step)).toBe(code);
        steps.push(step);
        expect(steps.length).toBeLessThan(3_000);
      }
      expect(view(a)).toEqual(view(b));
      const { chances } = view(a);
      expect(view(a, chances.length - 2).chances).toEqual(chances.slice(-2));
      expect(view(a, chances.length + 9).chances).toEqual([]);
      expect(Object.keys(view(a)).sort()).toEqual(["chances", "how", "leader", "order", "over", "turn", "winner"]);
      expect(view(a).over && seated.includes(view(a).winner)).toBe(true);
      expect(core().bg_apply(a, view(a).turn, 0)).toBe(-1);
      core().bg_free(a);
      core().bg_free(b);
      expect(core().bg_view(a, 0)).toBe(0);
    }
  });

  it("takes no duel through bg_apply, and refuses in the order no game, over, turn, step", () => {
    const duel = 6 + (1 << 6) + (1 << 12);
    expect([core().bg_apply(4_000, 0, duel), core().bg_fight(4_000, 1, 1), core().bg_duel(4_000)]).toEqual([-9, -9, -9]);
    let fought = 0;
    for (let g = 0; g < 12 && !fought; g++) {
      const [a, twin] = [core().bg_new(g + 1, 77, 15 | 16), core().bg_new(g + 1, 77, 15 | 16)];
      for (let n = 0; n < 3_000 && !view(a).over; n++) {
        const before = view(a);
        const step = core().bg_bot(a);
        if (step !== 6) {
          expect(core().bg_duel(a) < 0 || step !== 0).toBe(true);
          expect(core().bg_apply(a, before.turn, step)).toBeGreaterThan(0);
          expect(core().bg_apply(twin, before.turn, step)).toBeGreaterThan(0);
          continue;
        }
        const owner = core().bg_duel(a);
        expect(owner).toBeGreaterThanOrEqual(0);
        expect([core().bg_apply(a, owner, duel), core().bg_apply(a, owner, NaN)]).toEqual([-2, -2]);
        for (const n6 of [6, duel, 6 + (3 << 6) + (2 << 12), 6 + (4 << 6) + (1 << 12)]) expect(core().bg_apply(a, before.turn, n6)).toBe(-10);
        for (const [mine, theirs] of [[0, 1], [1, 0], [4, 1], [1, 4], [300, 1]]) expect(core().bg_fight(a, mine, theirs)).toBe(-10);
        expect([view(a), core().bg_bot(a), core().bg_duel(a)]).toEqual([before, 6, owner]);
        expect(core().bg_fight(a, 1, 2)).toBeGreaterThan(0);
        expect(core().bg_fight(twin, 1, 2)).toBeGreaterThan(0);
        expect(core().bg_duel(a)).toBe(-1);
        fought++;
      }
      expect(view(a)).toEqual(view(twin));
      expect(view(a).over).toBe(true);
      expect([core().bg_apply(a, view(a).turn, duel), core().bg_apply(a, 9, NaN), core().bg_fight(a, 1, 1)]).toEqual([-1, -1, -1]);
      core().bg_free(a);
      core().bg_free(twin);
    }
    expect(fought).toBeGreaterThan(0);
  });

  it("refuses wrong seats and numbers that are no open step, without using a chance", () => {
    const r = mulberry32(31);
    const a = core().bg_new(7, 7, 15);
    let refused = 0;
    for (let n = 0; n < 60 && !view(a).over; n++) {
      const before = view(a);
      for (const seat of [0, 1, 2, 3, 4, 4_294_967_295]) if (seat !== before.turn) expect(core().bg_apply(a, seat, core().bg_bot(a))).toBe(-2);
      for (const bad of [-1, 0.5, NaN, Infinity, 2 ** 50, 2 ** 53, 6, 63 + 2 ** 18 * Math.floor(r() * 2 ** 32), 1 + 64 * 40]) {
        expect(core().bg_apply(a, before.turn, bad)).toBe(-10);
        refused++;
      }
      expect(view(a)).toEqual(before);
      expect(core().bg_apply(a, before.turn, core().bg_bot(a))).toBeGreaterThan(0);
    }
    expect(refused).toBeGreaterThan(300);
    core().bg_free(a);
  });
});
