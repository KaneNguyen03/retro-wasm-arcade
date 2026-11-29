// Hidden tests (evals/hard): who keeps a seat between hands, and who holds a private room.
import { describe, expect, it } from "vitest";
import { CLOCK } from "../src/tables/config";
import { advance, inside, plainDeals, Player, playOut, settle } from "./tables-helpers";

describe("hard hidden: idle seats", () => {
  it("one missed hand keeps the seat, two give it up; play again sits them back", async () => {
    const [a, b] = [await Player.make(), await Player.make()];
    await a.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(a.table);
    await b.join(`/v1/tables/rooms/${a.state.code}`);
    a.send({ t: "start" });
    await settle();
    // b's turns time out and b does not press PLAY AGAIN: still seated.
    await playOut(a.table, [a], { idle: [b] });
    a.send({ t: "again" });
    await advance(a.table, CLOCK.results + 1);
    expect((await b.latest()).you).toBeGreaterThanOrEqual(0);
    // A second hand in a row without a move of their own: the seat goes.
    await playOut(a.table, [a], { idle: [b] });
    a.send({ t: "again" });
    await advance(a.table, CLOCK.results + 1);
    expect((await b.latest()).you).toBe(-1);
    // Play again: b sits down (at a free seat) for the next hand.
    await playOut(a.table, [a]);
    b.send({ t: "again" });
    await settle();
    expect((await b.latest()).you).toBeGreaterThanOrEqual(0);
  });

  it("a room where everyone lost their seat: play again sits one, who becomes the host and can START", async () => {
    const [a, b] = [await Player.make(), await Player.make()];
    await a.join("/v1/tables/rooms", { room: "beginner" });
    await b.join(`/v1/tables/rooms/${a.state.code}`);
    // As after both missed their hands: every seat empty, no host, sockets still open.
    await inside(a.table, (t) => {
      const st = t.state!;
      st.seats = st.seats.map((x) => ({ ...x, kind: "empty", account: null, name: "" }) as any);
      st.host = null;
    });
    a.send({ t: "again" });
    await settle();
    const s = await a.latest();
    expect(s.you).toBeGreaterThanOrEqual(0);
    expect(s.host).toBe(true);
  });

  it("a player who loses the seat for idling leaves the room in hand: the other is host, the first sits again", async () => {
    const [a, b] = [await Player.make(), await Player.make()];
    await a.join("/v1/tables/rooms", { room: "beginner", game: "poker", seats: 2 });
    await b.join(`/v1/tables/rooms/${a.state.code}`);
    a.send({ t: "start" });
    await settle(60);
    // Hands with nobody moving (a walk for the big blind does not count):
    // a player who misses two hands in a row loses the seat.
    let gone: Player | null = null;
    for (let hand = 0; hand < 8 && !gone; hand++) {
      for (let i = 0; i < 200 && (await a.latest()).phase === "playing"; i++) await advance(a.table, 2_000);
      await advance(a.table, CLOCK.results + 1);
      for (const p of [a, b]) if ((await p.latest()).you === -1) gone = p;
    }
    expect(gone).not.toBeNull();
    const kept = gone === a ? b : a;
    // The one still seated holds the room (host), which waits; nobody is
    // stranded: the other sits again with PLAY AGAIN (SIT DOWN on the page).
    let s = await kept.latest();
    expect(s.you).toBeGreaterThanOrEqual(0);
    expect(s.host).toBe(true);
    expect(s.phase).toBe("waiting");
    gone!.send({ t: "again" });
    await settle();
    expect((await gone!.latest()).you).toBeGreaterThanOrEqual(0);
    kept.send({ t: "start" });
    await settle(60);
    s = await kept.latest();
    expect(s.phase).toBe("playing");
  });
});
