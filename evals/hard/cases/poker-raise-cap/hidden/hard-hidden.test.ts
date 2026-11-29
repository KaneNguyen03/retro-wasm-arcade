// Hidden tests (evals/hard): what a Poker hand between two raisers costs an online table.
import { describe, expect, it } from "vitest";
import { env } from "cloudflare:test";
import { Player, inside, settle, advance, skew } from "./tables-helpers";
import { CALL, CHECK } from "../src/tables/rules";

describe("hard hidden: a min-raise war", () => {
  for (const stacks of [1000, 10_000]) {
    it(`a min-raise war (stacks ${stacks}) is bounded and charged by its real writes`, async () => {
      const a = await Player.make();
      const b = await Player.make();
      const r = await a.join("/v1/tables/rooms", { room: "beginner", game: "poker", seats: 2 });
      expect((await b.join(`/v1/tables/rooms/${r.data.code}`)).status).toBe(200);
      await inside(a.table, (t) => {
        t.makeSeed = () => 42n;
        for (const x of t.state!.seats) x.chips = stacks;
      });
      const counted = async () =>
        ((await env.DB.prepare("SELECT hands FROM table_hands WHERE account_id = 'all'").first<{ hands: number }>())?.hands ?? 0);
      const before = await counted();
      a.send({ t: "start" });
      await settle(80);
      let moves = 0;
      for (let i = 0; i < 3000; i++) {
        const s = await a.latest();
        if (s.phase !== "playing") break;
        const p = [a, b].find((x) => x.state.hand && x.state.hand.turn === x.state.you);
        if (!p) {
          await advance(a.table, 500);
          continue;
        }
        const h = p.state.hand;
        const move = h.canRaise && h.minRaise < h.maxRaise ? h.minRaise : h.toCall > 0 ? CALL : CHECK;
        p.send({ t: "act", move, ply: h.ply });
        await settle(5);
        await skew(p.table, 600);
        moves++;
      }
      expect((await a.latest()).phase).toBe("results");
      const writes = await inside(a.table, (t) => t.state!.hand!.writes!);
      const charged = (await counted()) - before;
      console.log(`min-raise war, stacks ${stacks}: ${moves} moves, ${writes} writes, counted as ${charged} hands`);
      // A bet and three raises a round: at most 4 rounds x 5 x 2 seats moves.
      expect(moves).toBeLessThanOrEqual(40);
      expect(charged).toBeGreaterThanOrEqual(Math.ceil(writes / 80));
      expect(writes / charged).toBeLessThanOrEqual(80);
      a.close();
      b.close();
    });
  }

});
