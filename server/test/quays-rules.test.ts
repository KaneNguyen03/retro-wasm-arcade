import { describe, expect, it } from "vitest";
import { core, readOut } from "../src/core";
import { QUAYS_MAX_PLIES } from "../src/gen/proto";
import { QuaysHand } from "../src/tables/rules";
import { mulberry32 } from "./tables-helpers";

function view(h: number): any {
  return JSON.parse(readOut(core().lq_view(h)));
}

const kind = (c: number) => (c === 0 ? "roll" : c < 4 ? "basic" : c === 4 ? "takeover" : c < 7 ? "build" : c === 7 ? "keep" : c < 64 ? "host" : c < 96 ? "fly" : "crew");

describe("Lantern Quays rules module", () => {
  const masks = [3, 7, 15, 9, 11, 5];
  it.each(masks)("refuses illegal choices from 0 through 255 without using a roll, over whole games with mask %i", (mask) => {
    const kinds = new Set<string>();
    const games = Array.from({ length: 3 }, (_, i) => masks.indexOf(mask) + i * masks.length);
    if (mask === 7) games.push(49);
    for (const g of games) {
      const r = mulberry32(100 + g);
      const a = core().lq_new(g + 1, 7 * g + 3, mask);
      const b = core().lq_new(g + 1, 7 * g + 3, mask);
      expect(a).toBeGreaterThanOrEqual(0);
      const accepted: [number, number][] = [];
      for (let guard = 0; guard < QUAYS_MAX_PLIES && !view(a).over; guard++) {
        const before = readOut(core().lq_view(a));
        const order = [...Array(256).keys()];
        for (let i = 255; i > 0; --i) {
          const j = Math.floor(r() * (i + 1));
          [order[i], order[j]] = [order[j], order[i]];
        }
        let done = false;
        for (const c of order) {
          for (let seat = 0; seat < 4 && !done; seat++) {
            if (core().lq_apply(a, seat, c) > 0) {
              accepted.push([seat, c]);
              kinds.add(kind(c));
              done = true;
            } else {
              const after = readOut(core().lq_view(a));
              if (after !== before) expect(after).toBe(before);
            }
          }
          if (done) break;
        }
        expect(done).toBe(true);
      }
      expect(view(a).over).toBe(true);
      expect(accepted.length).toBeLessThanOrEqual(QUAYS_MAX_PLIES);
      for (const [seat, c] of accepted) expect(core().lq_apply(b, seat, c)).toBeGreaterThan(0);
      expect(view(b)).toEqual(view(a));
      for (let c = 0; c < 256; c++) expect(core().lq_apply(a, view(a).turn, c)).toBeLessThan(0);
      core().lq_free(a);
      core().lq_free(b);
    }
    expect([...kinds].sort()).toEqual(["basic", "build", "crew", "fly", "host", "keep", "roll", "takeover"]);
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
