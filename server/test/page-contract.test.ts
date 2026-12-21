import { describe, expect, it } from "vitest";
import { TABLE_JOIN_PATH } from "../src/gen/proto";
import { FOLD } from "../src/tables/rules";
import { seeds } from "./seams";
import { Msg, Player, playOut, privateRoom, refusal, settle } from "./tables-helpers";

const total = (h: Msg) => h.stacks.map((x: number, i: number) => x + h.contributed[i]);

async function pokerRoom(): Promise<Player[]> {
  const a = await Player.make({ aged: true });
  const b = await Player.make({ aged: true });
  const r = await a.join("/v1/tables/rooms", { room: "beginner", game: "poker", seats: 2 });
  expect(r.status).toBe(200);
  expect((await b.join(TABLE_JOIN_PATH, { code: r.data.code })).status).toBe(200);
  await seeds(a.table, () => 42n);
  return [a, b];
}

async function start(host: Player): Promise<Msg> {
  host.send({ t: "start" });
  await settle(80);
  return host.latest();
}

async function foldOut(players: Player[]): Promise<Msg> {
  for (const p of players) {
    const v = await p.latest();
    if (v.phase === "playing" && v.hand.turn === v.you) {
      p.send({ t: "act", move: FOLD, ply: v.hand.ply });
      await settle(40);
    }
  }
  return players[0].latest();
}

describe("what the page relies on between hands", () => {
  it("SV-T-M4: the Poker host goes back to the setup from the results and the next hand deals the new chips", async () => {
    const [a, b] = await pokerRoom();
    const first = await start(a);
    expect(first.phase).toBe("playing");
    expect(first.hand.n).toBe(1);
    const results = await foldOut([a, b]);
    expect(results.phase).toBe("results");
    expect(await refusal(a, { t: "setup" })).toBeNull();
    expect((await b.latest()).phase).toBe("waiting");
    expect((await a.latest()).phase).toBe("waiting");
    expect(await refusal(b, { t: "setup" })).toBe("not_host");
    expect(await refusal(a, { t: "practice", chips: 2000, blind: 20 })).toBeNull();
    const next = await start(a);
    expect(next.phase).toBe("playing");
    expect(next.hand.n).toBe(2);
    expect(total(next.hand)).toEqual([2000, 2000]);
  });

  it.skip("TL-F-M7 (bug B-TF-17): the results keep the points the hand was played for after the host changes them", async () => {
    const [host] = await privateRoom();
    expect(await refusal(host, { t: "practice", points: 10 })).toBeNull();
    await start(host);
    const end = await playOut(host.table, [host]);
    expect(end.phase).toBe("results");
    expect(await refusal(host, { t: "practice", points: 50 })).toBeNull();
    const c = await Player.make();
    expect((await c.join(TABLE_JOIN_PATH, { code: host.state.code })).status).toBe(200);
    for (const s of [await host.latest(), await c.latest()]) {
      expect(s.phase).toBe("results");
      expect(s.practice.points).toBe(50);
      expect(s.handPoints).toBe(10);
    }
  });
});
