// Hidden tests (evals/hard): a private room after everyone went offline during the results.
import { describe, expect, it } from "vitest";
import { CLOCK } from "../src/tables/config";
import { advance, inside, plainDeals, Player, playOut, settle, skew } from "./tables-helpers";

async function send(p: Player, msg: unknown): Promise<string | null> {
  const from = p.inbox.length;
  p.send(msg);
  await settle();
  await skew(p.table, 2_500);
  return p.inbox.slice(from).find((m) => m.t === "refused")?.reason ?? null;
}
const setSeat = (p: Player, seat: number, bot: number) => send(p, { t: "seat", seat, bot });

/** A room of two friends and no bots; one hand played; both phones lock during the results. */
async function abandoned(): Promise<[Player, Player]> {
  const [host, friend] = [await Player.make(), await Player.make()];
  await host.join("/v1/tables/rooms", { room: "beginner" });
  await plainDeals(host.table);
  for (const seat of [1, 2, 3]) expect(await setSeat(host, seat, -1)).toBeNull();
  await friend.join(`/v1/tables/rooms/${host.state.code}`);
  host.send({ t: "start" });
  await settle(60);
  await playOut(host.table, [host, friend]);
  friend.close();
  await settle();
  await skew(host.table, 30_000);
  host.close();
  await settle();
  await advance(host.table, CLOCK.results + 1);
  return [host, friend];
}

describe("hard hidden: a room left during the results", () => {
  it("a room whose start was kept with everyone offline is not stuck when only the host comes back", async () => {
    const [host, friend] = await abandoned();
    // ...then the friend's hold runs out while the host's has not.
    await advance(host.table, CLOCK.seatHold - 40_000);
    expect(await inside(host.table, (t) => t.state!.seats.filter((x) => x.kind !== "empty").length)).toBe(1);
    expect((await host.join(`/v1/tables/${host.table}/resume`)).status).toBe(200);
    expect((await host.latest()).phase).toBe("waiting");
    // The host can set up again and start.
    expect(await setSeat(host, 1, 1)).toBeNull();
    expect(await send(host, { t: "practice", points: 20 })).toBeNull();
    host.send({ t: "start" });
    await settle(60);
    expect((await host.latest()).phase).toBe("playing");
  });

  it("guard: when both come back in time, the next hand is dealt without anyone pressing START", async () => {
    const [host, friend] = await abandoned();
    expect((await host.join(`/v1/tables/${host.table}/resume`)).status).toBe(200);
    expect((await friend.join(`/v1/tables/${host.table}/resume`)).status).toBe(200);
    for (let i = 0; i < 5 && (await host.latest()).phase !== "playing"; i++) await advance(host.table, 1_000);
    expect((await host.latest()).phase).toBe("playing");
    expect(await inside(host.table, (t) => t.state!.seats.filter((x) => x.kind === "human").length)).toBe(2);
  });
});
