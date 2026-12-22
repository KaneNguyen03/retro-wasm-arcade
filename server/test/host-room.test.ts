import { describe, expect, it } from "vitest";
import { TABLE_JOIN_PATH, TABLE_RESUME_PATH } from "../src/gen/proto";
import { CLOCK } from "../src/tables/config";
import { call } from "./helpers";
import { drop } from "./connection-helpers";
import { internals, patch, snapshot } from "./seams";
import { advance, heldPractice, Msg, NOW, Player, playOut, plainDeals, privateRoom, refusal, settle, skew, stateWhere } from "./tables-helpers";

const kinds = (s: Msg) => s.seats.map((x: Msg) => x.kind);

async function hostRoom(room = "beginner"): Promise<Player> {
  const host = await Player.make();
  await host.join("/v1/tables/rooms", { room });
  await plainDeals(host.table);
  return host;
}

async function aloneForLong(): Promise<Player> {
  const host = await hostRoom();
  for (const seat of [1, 2, 3]) expect(await refusal(host, { t: "seat", seat, bot: -1 })).toBeNull();
  expect(kinds(await host.latest())).toEqual(["human", "empty", "empty", "empty"]);
  await advance(host.table, CLOCK.privateFill + 1);
  expect((await host.latest()).phase).toBe("waiting");
  return host;
}

const freshWait = (s: Msg) => s.startsIn === null || s.startsIn > 170_000;

describe("a lone private room that becomes dealable waits again (B-SV-1)", () => {
  it("SV-T-01: the first bot added after 3+ minutes alone does not deal at once", async () => {
    const host = await aloneForLong();
    expect(await refusal(host, { t: "seat", seat: 1, bot: 1 })).toBeNull();
    const s1 = await host.latest();
    expect(freshWait(s1)).toBe(true);
    await advance(host.table, 0);
    const s2 = await host.latest();
    expect(s2.phase).toBe("waiting");
    expect(await snapshot(host.table, (v) => v.state!.hand)).toBeNull();
    expect(await refusal(host, { t: "seat", seat: 2, bot: 2 })).toBeNull();
    expect(kinds(await host.latest())).toEqual(["human", "bot", "bot", "empty"]);
    host.send({ t: "start" });
    await settle(60);
    expect((await host.latest()).phase).toBe("playing");
    expect(await snapshot(host.table, (v) => v.state!.hand!.seated)).toBe(0b0111);
  });

  it("SV-T-02: a friend who joins after 3+ minutes is not dealt in before their socket opens", async () => {
    const host = await aloneForLong();
    const friend = await Player.make();
    const r = await call("POST", TABLE_JOIN_PATH, { key: friend.key, body: { code: host.state.code }, now: NOW });
    expect(r.status).toBe(200);
    expect(r.data.seat).toBe(1);
    const s = await host.latest();
    expect(s.seats[1]).toMatchObject({ kind: "human", connected: false });
    expect(freshWait(s)).toBe(true);
    await advance(host.table, 0);
    expect(await snapshot(host.table, (v) => v.state!.phase)).toBe("waiting");
    friend.table = host.table;
    await friend.connect(r.data.ticket);
    const f = await friend.latest();
    expect(f.phase).toBe("waiting");
    expect(f.you).toBe(1);
  });
});

describe("a seat promised to a player waiting for it (SV-T-04, B-SV-4)", () => {
  it("is kept when someone else joins during the results", async () => {
    const host = await hostRoom();
    expect(await refusal(host, { t: "seat", seat: 3, bot: -1 })).toBeNull();
    expect(kinds(await host.latest())).toEqual(["human", "bot", "bot", "empty"]);
    host.send({ t: "start" });
    await settle(60);
    const code = host.state.code;
    const lateA = await Player.make();
    expect((await lateA.join(TABLE_JOIN_PATH, { code })).data).toMatchObject({ seat: -1, waiting: 3 });
    await playOut(host.table, [host]);
    const lateB = await Player.make();
    const rB = await lateB.join(TABLE_JOIN_PATH, { code });
    expect(rB.data.seat).toBe(1);
    expect(await snapshot(host.table, (v) => v.state!.seats[3].next?.account ?? null)).toBe(lateA.id);
    host.send({ t: "again" });
    await settle(60);
    const a = await lateA.latest();
    const b = await lateB.latest();
    expect(a.phase).toBe("playing");
    expect(a.you).toBe(3);
    expect(b.you).toBe(1);
    expect(kinds(a)).toEqual(["human", "human", "bot", "human"]);
  });

  it("is kept when a seatless player presses SIT DOWN during the results", async () => {
    const host = await hostRoom();
    const guest = await Player.make();
    const code = host.state.code;
    expect((await guest.join(TABLE_JOIN_PATH, { code })).data.seat).toBe(1);
    expect(await refusal(host, { t: "seat", seat: 3, bot: -1 })).toBeNull();
    host.send({ t: "start" });
    await settle(60);
    const lateA = await Player.make();
    expect((await lateA.join(TABLE_JOIN_PATH, { code })).data).toMatchObject({ seat: -1, waiting: 3 });
    await playOut(host.table, [host, guest]);
    await patch(host.table, (st) => {
      const bot = st.seats[2];
      st.seats[1] = { ...bot, name: "NOVA", next: null };
    });
    guest.send({ t: "again" });
    await settle(60);
    expect((await guest.latest()).you).toBe(1);
    expect(await snapshot(host.table, (v) => v.state!.seats[3].next?.account ?? null)).toBe(lateA.id);
    host.send({ t: "again" });
    await settle(60);
    const s = await lateA.latest();
    expect(s.phase).toBe("playing");
    expect(s.hand.n).toBe(2);
    expect(s.you).toBe(3);
    expect((await guest.latest()).you).toBe(1);
  });
});

describe("the host leaves during the results (SV-T-15)", () => {
  it("the guest is host at once and changes rules, points and seats before the next hand", async () => {
    const [host, guest] = await privateRoom(1);
    host.send({ t: "start" });
    await settle(60);
    await playOut(host.table, [host, guest]);
    host.send({ t: "leave" });
    await settle();
    const g = await guest.latest();
    expect(g.host).toBe(true);
    expect(g.seats[1].host).toBe(true);
    expect(g.seats[0].kind).toBe("empty");
    expect(await refusal(guest, { t: "rules", rules: 21 })).toBeNull();
    expect(await refusal(guest, { t: "practice", points: 20 })).toBeNull();
    expect(await refusal(guest, { t: "seat", seat: 0, bot: 1 })).toBeNull();
    guest.send({ t: "again" });
    await settle(60);
    const s = await guest.latest();
    expect(s.phase).toBe("playing");
    expect(s.hand.n).toBe(2);
    expect(await snapshot(host.table, (v) => v.state!.hand!.rules)).toBe(21);
    expect(s.practice.points).toBe(20);
    expect(kinds(s)).toEqual(["bot", "human", "bot", "bot"]);
  });
});

describe("kicking a player (SV-T-24)", () => {
  it("only between hands, only a numeric seat with a person, and a ticket from before the kick is dead (B-SV-9)", async () => {
    const [host, guest] = await privateRoom(1);
    host.send({ t: "start" });
    await settle(60);
    const late = await Player.make();
    expect((await late.join(TABLE_JOIN_PATH, { code: host.state.code })).data.waiting).toBe(2);
    expect(await refusal(host, { t: "kick", seat: 1 })).toBe("not_now");
    await playOut(host.table, [host, guest]);
    for (const seat of ["1", 1.5, -1, 9, 2]) expect(await refusal(host, { t: "kick", seat })).toBe("bad_seat");
    const t2 = await call("POST", TABLE_RESUME_PATH, { key: guest.key, body: { table: host.table }, now: NOW });
    expect(t2.status).toBe(200);
    expect(await refusal(host, { t: "kick", seat: 1 })).toBeNull();
    await settle(60);
    expect(guest.closedWith).toBe(4004);
    const tab = new Player(guest.id, guest.key);
    tab.table = host.table;
    await expect(tab.connect(t2.data.ticket)).rejects.toThrow(/403.*"(removed|bad_ticket)"/);
  });
});

describe("room creation limits (SV-T-25)", () => {
  it("10 rooms per address per hour; seats is validated for both games and used only by Poker", async () => {
    const ip = "203.0.113.151";
    const hosts = await Promise.all(Array.from({ length: 11 }, () => Player.make()));
    for (let i = 0; i < 10; i++) {
      expect((await call("POST", "/v1/tables/rooms", { key: hosts[i].key, body: { room: "beginner" }, now: NOW, ip })).status).toBe(200);
    }
    const over = await call("POST", "/v1/tables/rooms", { key: hosts[10].key, body: { room: "beginner" }, now: NOW, ip });
    expect(over.status).toBe(429);
    expect(over.data.error).toBe("rate_limited");
    expect((await call("POST", "/v1/tables/rooms", { key: hosts[10].key, body: { room: "beginner" }, now: NOW })).status).toBe(200);
    const p = await Player.make();
    expect((await p.join("/v1/tables/rooms", { room: "beginner", seats: 3 })).status).toBe(200);
    expect(p.state.seats).toHaveLength(4);
    const q = await Player.make();
    for (const seats of [1, "3", 2.5]) {
      const r = await q.join("/v1/tables/rooms", { room: "beginner", seats });
      expect(r.status).toBe(400);
      expect(r.data.error).toBe("bad_seats");
    }
    expect((await q.join("/v1/tables/rooms", { room: "beginner", game: "poker", seats: 2 })).status).toBe(200);
    expect(q.state.seats).toHaveLength(2);
  });
});

describe("a D1 failure while START deals (SV-C-06, B-SV-3)", () => {
  it("answers the host and leaves the room startable", async () => {
    const [h] = await privateRoom(1);
    await internals(h.table, (t: any) => {
      const orig = t.revoked.bind(t);
      let n = 0;
      t.revoked = (hashes: string[]) => (n++ === 0 ? Promise.reject(new Error("D1 down")) : orig(hashes));
    });
    h.inbox = [];
    h.send({ t: "start" });
    await settle(60);
    expect(h.inbox.some((m) => m.t === "refused" || m.t === "error" || (m.t === "state" && m.phase === "waiting"))).toBe(true);
    const st = await snapshot(h.table, (v) => ({ phase: v.state!.phase, req: v.state!.startRequested }));
    expect(st).toEqual({ phase: "waiting", req: false });
    expect(await refusal(h, { t: "seat", seat: 3, bot: -1 })).toBeNull();
    h.send({ t: "start" });
    await settle(60);
    const s = await h.latest();
    expect(s.phase).toBe("playing");
    expect(s.hand.n).toBe(1);
    expect(s.hand.seated).toBe(7);
  });
});

describe("the host's room across a reconnect", () => {
  it("SV-C-01: a START kept while the host was offline deals as soon as the host is back (host and bots)", async () => {
    const host = await hostRoom();
    host.send({ t: "start" });
    await settle(60);
    await playOut(host.table, [host]);
    host.close();
    await settle();
    await advance(host.table, CLOCK.resultsPrivate + 1);
    expect(await snapshot(host.table, (v) => [v.state!.phase, v.state!.startRequested])).toEqual(["waiting", true]);
    await skew(host.table, 20_000);
    expect((await host.join(TABLE_RESUME_PATH, { table: host.table })).status).toBe(200);
    const s = await host.latest();
    expect(s.phase).toBe("playing");
    expect(s.hand.n).toBe(2);
    expect(kinds(s)).toEqual(["human", "bot", "bot", "bot"]);
  });

  it("SV-C-28: the waiting room comes back exactly as the host set it", async () => {
    const h = await hostRoom("standard");
    await heldPractice(h.table);
    const g = await Player.make();
    expect((await g.join(TABLE_JOIN_PATH, { code: h.state.code })).data.seat).toBe(1);
    expect(await refusal(h, { t: "seat", seat: 2, bot: -1 })).toBeNull();
    expect(await refusal(h, { t: "seat", seat: 3, bot: 2 })).toBeNull();
    expect(await refusal(h, { t: "rules", rules: 39 })).toBeNull();
    expect(await refusal(h, { t: "practice", points: 50 })).toBeNull();
    await drop(h);
    const gs = await stateWhere(g, (x) => x.seats[0].connected === false);
    expect(gs.seats[0].host).toBe(true);
    await skew(h.table, CLOCK.hostOffline - 1_000);
    const from = h.inbox.length;
    expect((await h.join(TABLE_RESUME_PATH, { table: h.table })).status).toBe(200);
    const s = await stateWhere(h, () => true, from);
    expect(s.phase).toBe("waiting");
    expect(s.host).toBe(true);
    expect(kinds(s)).toEqual(["human", "human", "empty", "bot"]);
    expect(s.seats[3].level).toBe(2);
    expect(s.rules).toBe(39);
    expect(s.practice.points).toBe(50);
    expect(s.handRules).toBeNull();
    const due = await snapshot(h.table, (v) => v.state!.since + CLOCK.privateFill - v.now);
    expect(Math.abs(s.startsIn - due)).toBeLessThanOrEqual(1_000);
    h.send({ t: "start" });
    await stateWhere(h, (x) => x.phase === "playing", from);
    expect(await snapshot(h.table, (v) => [v.state!.hand!.seated, v.state!.hand!.rules])).toEqual([11, 39]);
  });

  it("SV-C-28: the old socket's late 1006 close never marks the resumed socket closed", async () => {
    const h = await hostRoom("standard");
    const old = h.ws!;
    await drop(h);
    expect((await h.join(TABLE_RESUME_PATH, { table: h.table })).status).toBe(200);
    old.dispatchEvent(new CloseEvent("close", { code: 1006 }));
    expect(h.closedWith).toBeNull();
    expect(await refusal(h, { t: "rules", rules: 39 })).toBeNull();
  });

  it("SV-C-M6: a host who stays offline in the waiting room hands the room over after 30 s, at the table's next event, and the seat goes after the hold", async () => {
    const [h, g] = await privateRoom(1);
    h.close();
    await settle();
    await skew(h.table, CLOCK.hostOffline - 1_000);
    expect(await refusal(g, { t: "start" }, { skew: 0 })).toBe("not_host");
    const s0 = await g.latest();
    expect(s0.host).toBe(false);
    expect(s0.seats[0].connected).toBe(false);
    expect(s0.phase).toBe("waiting");
    await skew(h.table, 1_000);
    expect(await refusal(g, { t: "seat", seat: 2, bot: 2 }, { skew: 0 })).toBeNull();
    const s1 = await g.latest();
    expect([s1.host, s1.seats[0].kind, s1.seats[0].connected]).toEqual([true, "human", false]);
    await advance(h.table, CLOCK.seatHold);
    expect((await g.latest()).seats[0].kind).toBe("empty");
    g.send({ t: "start" });
    await settle(60);
    expect((await g.latest()).phase).toBe("playing");
    expect(await snapshot(h.table, (v) => v.state!.hand!.seated)).toBe(14);
    const r2 = await h.join(TABLE_RESUME_PATH, { table: h.table });
    expect(r2.status).toBe(404);
    expect(r2.data.error).toBe("not_seated");
  });
});
