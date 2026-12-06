import { describe, expect, it } from "vitest";
import { CLOCK, SOCKET_LIMITS } from "../src/tables/config";
import { snapshot } from "./seams";
import { advance, Msg, plainDeals, Player, playOut, privateRoom, refusal, settle, skew } from "./tables-helpers";

async function toResults(players: Player[]): Promise<Msg> {
  players[0].send({ t: "start" });
  await settle(60);
  return playOut(players[0].table, players);
}

const quick = (p: Player, msg: unknown) => refusal(p, msg, { skew: 0 });

describe("the end of a hand", () => {
  it("every page's results hold every hand left and the play each seat went out with, from the rules crate", async () => {
    const [host, guest] = await privateRoom();
    const end = await toResults([host, guest]);
    const view = await snapshot(host.table, (v) => v.hand());
    const moves = await snapshot(host.table, (v) => v.state!.hand!.moves);
    expect(end.result.n).toBe(1);
    expect(end.result.plies).toBe(moves.length);
    for (const p of [host, guest]) {
      const r = (await p.latest()).result;
      expect(r.hands).toEqual(view.hands);
      expect(r.outWith).toEqual(view.outWith);
    }
    for (let s = 0; s < 4; s++) {
      const own = moves.filter(([x, m]) => x === s && m >= 0);
      expect(end.result.outWith[s]).toBe(view.hands[s] === 0 && own.length > 0 ? own[own.length - 1][1] : 0);
    }
    expect(end.result.outWith[end.result.finish[0]]).toBeGreaterThan(0);
  });

  it("a private room's results stay up for a minute unless everyone asks for the next hand", async () => {
    const [host, guest] = await privateRoom();
    await toResults([host, guest]);
    expect((await host.latest()).startsIn).toBeGreaterThan(CLOCK.results);
    await advance(host.table, CLOCK.results + 1);
    expect((await guest.latest()).phase).toBe("results");
    host.send({ t: "again" });
    guest.send({ t: "again" });
    await settle(60);
    expect((await guest.latest()).phase).toBe("playing");
  });

  it("after a minute with someone still looking, the next hand is dealt", async () => {
    const [host, guest] = await privateRoom();
    await toResults([host, guest]);
    host.send({ t: "again" });
    await settle();
    await advance(host.table, CLOCK.resultsPrivate + 1);
    expect((await guest.latest()).phase).toBe("playing");
  });

  it("a public table's results stay up 15 s", async () => {
    const p = await Player.make();
    await p.join("/v1/tables/quick", { room: "beginner" });
    await plainDeals(p.table);
    await advance(p.table, CLOCK.publicFill + 1);
    await playOut(p.table, [p]);
    const s = await p.latest();
    expect(s.phase).toBe("results");
    expect(s.startsIn).toBeLessThanOrEqual(CLOCK.results);
    await advance(p.table, CLOCK.results + 1);
    expect((await p.latest()).phase).toBe("playing");
  });

  it("when the last player not ready leaves or drops off, the others are dealt at once", async () => {
    for (const how of ["leave", "drop"] as const) {
      const [host, guest, third] = await privateRoom(2);
      await toResults([host, guest, third]);
      host.send({ t: "again" });
      guest.send({ t: "again" });
      await settle();
      expect((await host.latest()).phase).toBe("results");
      if (how === "leave") third.send({ t: "leave" });
      else third.close();
      await settle(60);
      expect((await host.latest()).phase).toBe("playing");
    }
  });

  it("a start kept with everyone offline goes ahead when a player comes back", async () => {
    const [host, guest] = await privateRoom();
    await toResults([host, guest]);
    host.close();
    guest.close();
    await settle();
    await advance(host.table, CLOCK.resultsPrivate + 1);
    expect(await snapshot(host.table, (v) => [v.state!.phase, v.state!.startRequested])).toEqual(["waiting", true]);
    expect((await host.join(`/v1/tables/${host.table}/resume`)).status).toBe(200);
    expect((await host.latest()).phase).toBe("playing");
  });
});

describe("the host's setup between hands", () => {
  it("SETUP takes a private room from the results to the waiting room; host only, results only", async () => {
    const [host, guest] = await privateRoom();
    expect(await refusal(host, { t: "setup" })).toBe("already");
    host.send({ t: "start" });
    await settle(60);
    expect(await refusal(host, { t: "setup" })).toBe("not_now");
    await playOut(host.table, [host, guest]);
    expect(await refusal(guest, { t: "setup" })).toBe("not_host");
    const changes = await snapshot(host.table, (v) => v.state!.seatChanges ?? 0);
    expect(await refusal(host, { t: "setup" })).toBeNull();
    expect((await guest.latest()).phase).toBe("waiting");
    expect(await snapshot(host.table, (v) => v.state!.seatChanges ?? 0)).toBe(changes + 1);
    expect(await refusal(host, { t: "setup" })).toBe("already");
    expect(await refusal(host, { t: "seat", seat: 2, bot: 2 })).toBeNull();
    expect(await refusal(host, { t: "practice", points: 50 })).toBeNull();
    expect(await refusal(host, { t: "rules", rules: 31 })).toBeNull();
    const s = await guest.latest();
    expect(s.seats[2].level).toBe(2);
    expect(s.practice.points).toBe(50);
    expect(s.rules).toBe(31);
    host.send({ t: "start" });
    await settle(60);
    expect((await guest.latest()).phase).toBe("playing");
    expect(await snapshot(host.table, (v) => v.state!.hand!.rules)).toBe(31);
  });

  it("a public table has no host to send it", async () => {
    const p = await Player.make();
    await p.join("/v1/tables/quick", { room: "beginner" });
    expect(await refusal(p, { t: "setup" })).toBe("not_host");
  });
});

describe("repeats and the socket limits", () => {
  it("the same setting, PLAY AGAIN or START sent again are answered 'already' and never close the socket", async () => {
    const [host, guest] = await privateRoom();
    const level = (await host.latest()).seats[2].level;
    const points = (await host.latest()).practice.points;
    for (const msg of [{ t: "rules", rules: 23 }, { t: "seat", seat: 2, bot: level }, { t: "practice", points }]) {
      for (let i = 0; i < SOCKET_LIMITS.refusalsPer10s + 2; i++) expect(await quick(host, msg)).toBe("already");
      await skew(host.table, 10_000);
    }
    await toResults([host, guest]);
    await skew(host.table, 10_000);
    expect(await quick(guest, { t: "again" })).toBeNull();
    for (let i = 0; i < SOCKET_LIMITS.refusalsPer10s + 2; i++) expect(await quick(guest, { t: "again" })).toBe("already");
    expect(guest.closedWith).toBeNull();
    expect(host.closedWith).toBeNull();
    await skew(host.table, 10_000);
    for (let i = 0; i <= SOCKET_LIMITS.refusalsPer10s; i++) guest.send({ t: "seat", seat: 1, bot: 1 });
    await settle(60);
    expect(guest.closedWith).toBe(4008);
  });

  it("pings count: the page's keep-alive is answered, and a flood of them closes the socket", async () => {
    const [host] = await privateRoom(0);
    const from = host.inbox.length;
    for (let i = 0; i < SOCKET_LIMITS.messagesPer10s; i++) host.ws!.send(JSON.stringify({ t: "ping" }));
    await settle(60);
    expect(host.inbox.slice(from).filter((m) => m.t === "pong")).toHaveLength(SOCKET_LIMITS.messagesPer10s);
    expect(host.closedWith).toBeNull();
    host.ws!.send(JSON.stringify({ t: "ping" }));
    await settle(60);
    expect(host.closedWith).toBe(4008);
  });

  it("a socket closed for too many messages keeps its seat: the page comes back to it", async () => {
    const [host, guest] = await privateRoom();
    const seat = (await guest.latest()).you;
    for (let i = 0; i <= SOCKET_LIMITS.messagesPer10s; i++) guest.ws!.send(JSON.stringify({ t: "ping" }));
    await settle(60);
    expect(guest.closedWith).toBe(4008);
    expect((await guest.join(`/v1/tables/${host.table}/resume`)).status).toBe(200);
    expect((await guest.latest()).you).toBe(seat);
  });
});
