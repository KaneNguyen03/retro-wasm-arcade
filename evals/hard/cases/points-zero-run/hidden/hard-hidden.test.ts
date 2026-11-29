// Hidden tests (evals/hard): points for a run that scored nothing, on the server.
import { describe, expect, it } from "vitest";
import { pointsFor, WIN_BONUS, BEST_BONUS } from "../src/games";
import { newAccount, play } from "./helpers";

describe("hard hidden: a run that scored nothing", () => {
  it("earns nothing by the server's rule", () => {
    expect(pointsFor(0, false, false)).toBe(0);
    expect(pointsFor(0, true, true)).toBe(0);
  });

  it("is counted as a run but adds no points to the account, however often", async () => {
    const a = await newAccount();
    const res = await play(a.key, "tank_siege", 0, { seconds: 1 });
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ points: 0, total: 0, runs: 1, newBest: false });
    const again = await play(a.key, "tank_siege", 0, { seconds: 1 });
    expect(again.data).toMatchObject({ points: 0, total: 0, runs: 2 });
  });

  it("guard: a run that scored still earns at least one point and the bonuses", async () => {
    expect(pointsFor(1, false, false)).toBe(1);
    expect(pointsFor(400, false, false)).toBe(10);
    expect(pointsFor(400, true, true)).toBe(10 + WIN_BONUS + BEST_BONUS);
    const a = await newAccount();
    const res = await play(a.key, "hook_miner", 400);
    expect(res.data).toMatchObject({ points: 15, total: 15, runs: 1, newBest: true });
  });
});
