import { describe, expect, it } from "vitest";
import { pointsFor } from "../src/runs/games";
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from "../src/gen/proto";
import { isRoomCode, isTableId } from "../src/tables/config";
import { dayOf, weekOf, weekStart } from "../src/shared/time";
import grid from "./fixtures/points.json";
import times from "./fixtures/time.json";

describe("what crates/proto generates for the server", () => {
  it("pointsFor gives the points of the crate's points_for at every score of the grid", () => {
    expect(grid.length).toBeGreaterThan(500);
    for (const [score, plain, won, best, both] of grid) {
      const got = [pointsFor(score, false, false), pointsFor(score, true, false), pointsFor(score, false, true), pointsFor(score, true, true)];
      expect([score, ...got]).toEqual([score, plain, won, best, both]);
    }
  });

  it("dayOf, weekOf and weekStart give the crate's day_of, week_of and week_start at every time of the grid", () => {
    expect(times.length).toBeGreaterThan(300);
    for (const [ms, day, week, start] of times) {
      expect([ms, dayOf(ms), weekOf(ms), weekStart(weekOf(ms))]).toEqual([ms, day, week, start]);
    }
  });

  it("a private room's table id is r- and a code of the crate's letters", () => {
    for (let c = 0x20; c < 0x7f; c += 1) {
      const letter = String.fromCharCode(c);
      const code = letter.repeat(ROOM_CODE_LENGTH);
      const known = ROOM_CODE_ALPHABET.includes(letter);
      expect([code, isRoomCode(code), isTableId(`r-${code}`)]).toEqual([code, known, known]);
    }
    const code = ROOM_CODE_ALPHABET.slice(-ROOM_CODE_LENGTH);
    expect(isTableId(`r-${code}`)).toBe(true);
    for (const bad of [`r-${code.slice(1)}`, `r-${code}2`, `r-${code}\n`, `r-${code.toLowerCase()}`, `r- ${code.slice(1)}`, `R-${code}`, `x-${code}`, code, `r-r-${code}`]) {
      expect([bad, isTableId(bad)]).toEqual([bad, false]);
    }
  });
});
