import { describe, expect, it } from "vitest";
import { CLOCK, SOCKET_LIMITS } from "../src/tables/config";
import { outWith, PING, PONG } from "../src/tables/table";
import { advance, inside, Msg, plainDeals, Player, playOut, settle, skew } from "./tables-helpers";

async function room(): Promise<[Player, Player]> {
  const [host, guest] = [await Player.make(), await Player.make()];
  await host.join("/v1/tables/rooms", { room: "beginner" });
  await plainDeals(host.table);
  await guest.join(`/v1/tables/rooms/${host.state.code}`);
  await inside(host.table, (t: any) => {
    t.env = { ...t.env, TABLE_STAKES: "off" };
  });
  return [host, guest];
}

async function toResults(host: Player, guest: Player): Promise<Msg> {
  host.send({ t: "start" });
  await settle(60);
  return playOut(host.table, [host, guest]);
}

async function send(p: Player, msg: unknown): Promise<string | null> {
  const from = p.inbox.length;
  p.send(msg);
  await settle();
  return p.inbox.slice(from).find((m) => m.t === "refused")?.reason ?? null;
}

describe("the end of a hand (bugs 1 and 2)", () => {
  it("outWith is each seat's last play when it has no cards left", () => {
    const history: [number, number][] = [[0, 1], [1, 2], [2, -1], [0, 8], [1, -1], [3, 16]];
    expect(outWith(history, [0, 4, 0, 0])).toEqual([8, 0, 0, 16]);
    expect(outWith([], [0, 0, 0, 0])).toEqual([0, 0, 0, 0]);
  });

  it("every page's results hold every hand left and the play each seat went out with", async () => {
    const [host, guest] = await room();
    const end = await toResults(host, guest);
    const view = await inside(host.table, (t: any) => t.table().view());
    const moves = await inside(host.table, (t) => t.state!.hand!.moves);
    for (const p of [host, guest]) {
      const r = (await p.latest()).result;
      expect(r.hands).toEqual(view.hands);
      expect(r.outWith).toEqual(outWith(moves, view.hands));
    }
    const first = end.result.finish[0];
    expect(end.result.outWith[first]).toBeGreaterThan(0);
    expect(moves.some(([s, m]) => s === first && m === end.result.outWith[first])).toBe(true);
    for (let s = 0; s < 4; s++) if (view.hands[s] !== 0) expect(end.result.outWith[s]).toBe(0);
  });

  it("a private room's results stay up for a minute, not 15 s, unless everyone asks for the next hand", async () => {
    const [host, guest] = await room();
    await toResults(host, guest);
    expect((await host.latest()).startsIn).toBeGreaterThan(CLOCK.results);
    await advance(host.table, CLOCK.results + 1);
    expect((await guest.latest()).phase).toBe("results");
    host.send({ t: "again" });
    guest.send({ t: "again" });
    await settle(60);
    expect((await guest.latest()).phase).toBe("playing");
  });

  it("after a minute with someone still looking, the next hand is dealt", async () => {
    const [host, guest] = await room();
    await toResults(host, guest);
    host.send({ t: "again" });
    await settle();
    await advance(host.table, CLOCK.resultsPrivate + 1);
    expect((await guest.latest()).phase).toBe("playing");
  });
});

describe("the host's setup between hands (bug 3)", () => {
  it("SETUP takes the room from the results to the waiting room; host only, results only", async () => {
    const [host, guest] = await room();
    expect(await send(host, { t: "setup" })).toBe("not_now");
    await toResults(host, guest);
    expect(await send(guest, { t: "setup" })).toBe("not_host");
    expect(await send(host, { t: "setup" })).toBeNull();
    expect((await guest.latest()).phase).toBe("waiting");
    expect(await send(host, { t: "setup" })).toBe("not_now");
    expect(await send(host, { t: "seat", seat: 2, bot: 2 })).toBeNull();
    await skew(host.table, 2_500);
    expect(await send(host, { t: "practice", points: 50 })).toBeNull();
    await skew(host.table, 2_500);
    expect(await send(host, { t: "rules", rules: 31 })).toBeNull();
    const s = await guest.latest();
    expect(s.seats[2].level).toBe(2);
    expect(s.practice.points).toBe(50);
    expect(s.rules).toBe(31);
    host.send({ t: "start" });
    await settle(60);
    expect((await guest.latest()).phase).toBe("playing");
    expect(await inside(host.table, (t) => t.state!.hand!.rules)).toBe(31);
  });
});

describe("a connection that stays up (bug 4)", () => {
  it("PLAY AGAIN, START or the same option sent again many times never close the socket", async () => {
    const [host, guest] = await room();
    for (let i = 0; i < SOCKET_LIMITS.refusalsPer10s + 2; i++) expect(await send(host, { t: "rules", rules: 23 })).toBe("not_now");
    await skew(host.table, 10_000);
    await toResults(host, guest);
    await skew(host.table, 10_000);
    expect(await send(guest, { t: "again" })).toBeNull();
    for (let i = 0; i < SOCKET_LIMITS.refusalsPer10s + 2; i++) expect(await send(guest, { t: "again" })).toBe("not_now");
    expect(guest.closedWith).toBeNull();
    await skew(host.table, 10_000);
    for (let i = 0; i <= SOCKET_LIMITS.refusalsPer10s; i++) guest.send({ t: "seat", seat: 1, bot: 1 });
    await settle(60);
    expect(guest.closedWith).toBe(4008);
  });

  it("the keep-alive is answered by the runtime: it never counts against the socket's limits", async () => {
    const [host] = await room();
    const from = host.inbox.length;
    for (let i = 0; i < SOCKET_LIMITS.messagesPer10s * 2; i++) host.ws!.send(PING);
    await settle(60);
    expect(host.closedWith).toBeNull();
    expect(host.inbox.slice(from).filter((m) => m.t === "pong")).toHaveLength(SOCKET_LIMITS.messagesPer10s * 2);
    expect(PONG).toBe(JSON.stringify({ t: "pong" }));
    expect(PING).toBe(JSON.stringify({ t: "ping" }));
    expect(await send(host, { t: "rules", rules: 31 })).toBeNull();
  });
});
