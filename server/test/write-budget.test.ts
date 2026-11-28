// Storage writes per hand (state saves and alarms, `CardTable.writes`): the
// free plan's scarcest resource (docs/online-tables.md). One player against
// bots in a private room, from START to the results, for each game; Poker
// must stay near Tiến lên.
import { describe, expect, it } from "vitest";
import { advance, inside, plainDeals, Player, playOut, settle, skew } from "./tables-helpers";
import { CALL, CHECK } from "../src/tables/rules";

async function started(game: "tien_len" | "poker"): Promise<Player> {
  const p = await Player.make();
  await p.join("/v1/tables/rooms", { room: "standard", game });
  if (game === "tien_len") await plainDeals(p.table);
  else
    await inside(p.table, (t) => {
      t.later = (ms: number, f: () => void) => {
        t.clockSkew += ms;
        setTimeout(f, 0);
      };
    });
  await inside(p.table, (t) => {
    t.writes = 0;
  });
  p.send({ t: "start" });
  await settle(60);
  return p;
}

async function pokerOut(p: Player): Promise<void> {
  for (let i = 0; i < 400; i++) {
    const s = await p.latest();
    if (s.phase === "results") return;
    if (s.phase === "playing" && s.hand.turn === s.you) {
      p.send({ t: "act", move: s.hand.toCall > 0 ? CALL : CHECK, ply: s.hand.ply });
      await settle();
      await skew(p.table, 1_000);
    } else await advance(p.table, 1_000);
  }
  throw new Error("the Poker hand did not end");
}

describe("storage writes per hand", () => {
  it("Poker's hand costs about what Tiến lên's does", async () => {
    const tl: number[] = [];
    const pk: number[] = [];
    for (let k = 0; k < 3; k++) {
      const a = await started("tien_len");
      await playOut(a.table, [a]);
      tl.push(await inside(a.table, (t) => t.writes));
      a.close();
      const b = await started("poker");
      await pokerOut(b);
      pk.push(await inside(b.table, (t) => t.writes));
      b.close();
    }
    const avg = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;
    console.log(`writes per hand (one player, bots): Tiến lên ${tl.join(", ")} (avg ${avg(tl).toFixed(0)}); Poker six seats ${pk.join(", ")} (avg ${avg(pk).toFixed(0)})`);
    expect(avg(pk)).toBeLessThanOrEqual(Math.max(80, avg(tl) * 1.25));
  });
});
