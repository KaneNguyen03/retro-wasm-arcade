import { describe, expect, it } from "vitest";
import { GAMES, pointsFor } from "../src/games";
import { GAME_IDS } from "../src/gen/proto";
import grid from "./fixtures/points.json";

describe("what crates/proto generates for the server", () => {
  it("pointsFor gives the points of the crate's points_for at every score of the grid", () => {
    expect(grid.length).toBeGreaterThan(500);
    for (const [score, plain, won, best, both] of grid) {
      const got = [pointsFor(score, false, false), pointsFor(score, true, false), pointsFor(score, false, true), pointsFor(score, true, true)];
      expect([score, ...got]).toEqual([score, plain, won, best, both]);
    }
  });

  it("every game that earns points has its limits, and no other game has", () => {
    expect(Object.keys(GAMES).sort()).toEqual([...GAME_IDS].sort());
  });
});
