import { describe, expect, it } from "vitest";
import { core, readOut } from "../src/core";
import { QuaysHand } from "../src/tables/rules";
import { mulberry32 } from "./tables-helpers";

function view(h: number): any {
  return JSON.parse(readOut(core().lq_view(h)));
}

const kind = (c: number) => (c === 0 ? "roll" : c < 4 ? "basic" : c === 4 ? "takeover" : c < 64 ? "host" : "fly");

describe("Lantern Quays rules module", () => {
  it("refuses every illegal choice from 0 through 255 without using a roll, over whole games", () => {
    const kinds = new Set<string>();
    const masks = [3, 7, 15, 9, 11, 5];
    for (let g = 0; g < 18; g++) {
      const r = mulberry32(100 + g);
      const mask = masks[g % masks.length];
      const a = core().lq_new(g + 1, 7 * g + 3, mask);
      const b = core().lq_new(g + 1, 7 * g + 3, mask);
      expect(a).toBeGreaterThanOrEqual(0);
      const accepted: [number, number][] = [];
      for (let guard = 0; guard < 200 && !view(a).over; guard++) {
        const order = [...Array(256).keys()].sort(() => r() - 0.5);
        let done = false;
        for (const c of order) {
          for (let seat = 0; seat < 4 && !done; seat++) {
            const before = JSON.stringify(view(a));
            if (core().lq_apply(a, seat, c) > 0) {
              accepted.push([seat, c]);
              kinds.add(kind(c));
              done = true;
            } else {
              expect(JSON.stringify(view(a))).toBe(before);
            }
          }
          if (done) break;
        }
        expect(done).toBe(true);
      }
      expect(view(a).over).toBe(true);
      const seated = mask.toString(2).split("1").length - 1;
      expect(accepted.length).toBeLessThanOrEqual(2 * 12 * seated);
      for (const [seat, c] of accepted) expect(core().lq_apply(b, seat, c)).toBeGreaterThan(0);
      expect(view(b)).toEqual(view(a));
      for (let c = 0; c < 256; c++) expect(core().lq_apply(a, view(a).turn, c)).toBeLessThan(0);
      core().lq_free(a);
      core().lq_free(b);
    }
    expect([...kinds].sort()).toEqual(["basic", "fly", "host", "roll", "takeover"]);
  });

  it("refuses out-of-range handles, seats, masks and choices without a trap", () => {
    for (const m of [0, 1, 16, 255, 256, 2 ** 31, -1]) expect(core().lq_new(1, 2, m)).toBeLessThan(0);
    for (const h of [999, -1, 2 ** 31]) {
      expect(core().lq_apply(h, 0, 0)).toBeLessThan(0);
      expect(core().lq_bot(h)).toBeLessThan(0);
      expect(core().lq_view(h)).toBe(0);
    }
    const q = new QuaysHand(5n, 3);
    for (const seat of [4, 99, -1, 2 ** 32 - 1]) expect(q.apply(seat, 0).ok).toBe(false);
    for (const c of [256, -1, 2 ** 32 - 1]) expect(q.apply(0, c).ok).toBe(false);
    q.free();
  });
});
