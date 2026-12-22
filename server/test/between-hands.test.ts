import { describe, expect, it } from "vitest";
import { TABLE_RESUME_PATH } from "../src/gen/proto";
import { CLOCK, SOCKET_LIMITS } from "../src/tables/config";
import { evict } from "./connection-helpers";
import { snapshot, writes } from "./seams";
import { advance, Msg, plainDeals, Player, playOut, privateRoom, refusal, settle, skew, stateWhere, until } from "./tables-helpers";

async function toResults(players: Player[]): Promise<Msg> {
  players[0].send({ t: "start" });
  await settle(60);
  return playOut(players[0].table, players);
}

const quick = (p: Player, msg: unknown) => refusal(p, msg, { skew: 0 });

const frame = (p: Player, msg: unknown) => p.ws!.send(JSON.stringify(msg));

function toggles(p: Player, n: number, first = false): void {
  for (let i = 0; i < n; i++) frame(p, { t: "auto", on: i % 2 === 0 ? first : !first });
}

async function answers(p: Player, from: number, n: number): Promise<Msg[]> {
  await until(() => p.inbox.length - from >= n || p.closedWith !== null, `${n} answers`);
  await settle(60);
  return p.inbox.slice(from);
}

async function pings(p: Player, n: number): Promise<number> {
  const from = p.inbox.length;
  for (let i = 0; i < n; i++) frame(p, { t: "ping" });
  const pongs = () => p.inbox.slice(from).filter((m) => m.t === "pong").length;
  await until(() => pongs() >= n || p.closedWith !== null, `${n} pongs`);
  await settle(60);
  return pongs();
}

const tooFast = (got: Msg[]) => got.filter((m) => m.t === "refused" && m.reason === "too_fast").map((m) => m.for);

const moveFor = (s: Msg) => (s.hand.trick === null ? { t: "play", cards: Number(BigInt(s.hand.mine) & -BigInt(s.hand.mine)), ply: s.hand.ply } : { t: "pass", ply: s.hand.ply });


async function headsUp(): Promise<Player[]> {
  const [host, guest] = await privateRoom(1);
  for (const seat of [2, 3]) expect(await quick(host, { t: "seat", seat, bot: -1 })).toBeNull();
  host.send({ t: "start" });
  const s = await stateWhere(host, (x) => x.phase === "playing");
  await skew(host.table, 10_000);
  return s.hand.turn === s.you ? [host, guest] : [guest, host];
}

async function step(players: Player[]): Promise<Player> {
  const s = await players[0].latest();
  const mover = players.find((p) => p.state.you === s.hand.turn)!;
  const from = mover.inbox.length;
  frame(mover, moveFor(mover.state));
  for (const p of players) await stateWhere(p, (x) => x.hand?.ply === s.hand.ply + 1);
  expect(tooFast(mover.inbox.slice(from))).toEqual([]);
  return mover;
}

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
    expect((await host.join(TABLE_RESUME_PATH, { table: host.table })).status).toBe(200);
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

  it("pings count: the page's keep-alive is always answered, and a flood of them closes the socket", async () => {
    const [host] = await privateRoom(0);
    const from = host.inbox.length;
    for (let i = 0; i < SOCKET_LIMITS.hardPer10s; i++) frame(host, { t: "ping" });
    const got = await answers(host, from, SOCKET_LIMITS.hardPer10s);
    expect(got.filter((m) => m.t === "pong")).toHaveLength(SOCKET_LIMITS.hardPer10s);
    expect(got.filter((m) => m.reason === "too_fast")).toHaveLength(0);
    expect(host.closedWith).toBeNull();
    frame(host, { t: "ping" });
    await until(() => host.closedWith !== null, "the close");
    expect(host.closedWith).toBe(4008);
  });

  it("a socket closed for too many messages keeps its seat: the page comes back to it, and is answered from the next window", async () => {
    const [host, guest] = await privateRoom();
    const seat = (await guest.latest()).you;
    for (let i = 0; i <= SOCKET_LIMITS.hardPer10s; i++) frame(guest, { t: "ping" });
    await until(() => guest.closedWith !== null, "the close");
    expect(guest.closedWith).toBe(4008);
    await skew(host.table, 10_000);
    expect((await guest.join(TABLE_RESUME_PATH, { table: host.table })).status).toBe(200);
    expect((await guest.latest()).you).toBe(seat);
    expect(await pings(guest, 12)).toBe(12);
    expect(guest.closedWith).toBeNull();
  });

  it("a flood closes at the hard ceiling: past 12 every message is dropped and answered, and the 37th closes the socket", async () => {
    const [host] = await privateRoom(0);
    const from = host.inbox.length;
    toggles(host, SOCKET_LIMITS.hardPer10s);
    const got = await answers(host, from, SOCKET_LIMITS.hardPer10s);
    expect(got.filter((m) => m.t === "state")).toHaveLength(SOCKET_LIMITS.messagesPer10s);
    expect(tooFast(got)).toEqual(Array(SOCKET_LIMITS.hardPer10s - SOCKET_LIMITS.messagesPer10s).fill("auto"));
    expect(got).toHaveLength(SOCKET_LIMITS.hardPer10s);
    expect(host.closedWith).toBeNull();
    frame(host, { t: "auto", on: false });
    await until(() => host.closedWith !== null, "the close");
    expect(host.closedWith).toBe(4008);
  });

  it("legitimate overload never closes the socket: what is dropped is answered and changes nothing", async () => {
    const [host] = await privateRoom(1);
    let from = host.inbox.length;
    toggles(host, 12);
    expect((await answers(host, from, 12)).filter((m) => m.t === "state")).toHaveLength(12);
    from = host.inbox.length;
    let got: Msg[] = [];
    const written = await writes(host.table, async () => {
      frame(host, { t: "chat", text: "hi" });
      frame(host, { t: "chat", text: "again" });
      frame(host, { t: "sticker", id: 0 });
      frame(host, { t: "start" });
      toggles(host, 6);
      frame(host, { t: "ping" });
      got = await answers(host, from, 11);
    });
    expect(tooFast(got)).toEqual(["chat", "chat", "sticker", "start", ...Array(6).fill("auto")]);
    expect(got.filter((m) => m.t === "pong")).toHaveLength(1);
    expect(got).toHaveLength(11);
    expect(written).toBe(0);
    expect(await snapshot(host.table, (v) => v.state!.startRequested)).toBe(false);
    expect(host.closedWith).toBeNull();
    await skew(host.table, 10_000);
    from = host.inbox.length;
    frame(host, { t: "auto", on: false });
    expect((await answers(host, from, 1)).map((m) => m.t)).toEqual(["state"]);
  });

  it("moves are never dropped, and accepted moves give back their count: 12 messages and a move do not put a window past 12", async () => {
    const players = await headsUp();
    const [a] = players;
    let from = a.inbox.length;
    toggles(a, 12);
    expect((await answers(a, from, 12)).filter((m) => m.t === "state")).toHaveLength(12);
    expect(await step(players)).toBe(a);
    await skew(a.table, 10_000);
    let moves = 0;
    while (moves < 4) if ((await step(players)) === a) moves++;
    from = a.inbox.length;
    toggles(a, 12);
    expect((await answers(a, from, 12)).filter((m) => m.t === "state")).toHaveLength(12);
    from = a.inbox.length;
    frame(a, { t: "auto", on: false });
    expect(tooFast(await answers(a, from, 1))).toEqual(["auto"]);
    expect(await snapshot(a.table, (v) => v.traffic(a.id))).toMatchObject({ n: 17, moves: 4 });
    expect(a.closedWith).toBeNull();
  });

  it("dropped messages never count as refusals, and real refusals still close the socket", async () => {
    const [, guest] = await privateRoom(1);
    let from = guest.inbox.length;
    const seat = { t: "seat", seat: 2, bot: 1 };
    for (let i = 0; i < SOCKET_LIMITS.refusalsPer10s; i++) frame(guest, seat);
    toggles(guest, 7);
    const got = await answers(guest, from, 12);
    expect(got.filter((m) => m.reason === "not_host")).toHaveLength(SOCKET_LIMITS.refusalsPer10s);
    from = guest.inbox.length;
    for (let i = 0; i < 20; i++) frame(guest, seat);
    expect(tooFast(await answers(guest, from, 20))).toEqual(Array(20).fill("seat"));
    expect(guest.closedWith).toBeNull();
    from = guest.inbox.length;
    frame(guest, { t: "play", cards: 1, ply: 0 });
    await until(() => guest.closedWith !== null, "the close");
    expect(guest.inbox.slice(from).map((m) => m.reason)).toEqual(["not_playing"]);
    expect(guest.closedWith).toBe(4008);
  });

  it("going past 12 in two windows less than a minute apart closes the socket at once, after answering the message that did it", async () => {
    const [soon] = await privateRoom(0);
    expect(await pings(soon, 13)).toBe(13);
    await skew(soon.table, 50_000);
    expect(await pings(soon, 12)).toBe(12);
    expect(soon.closedWith).toBeNull();
    expect(await pings(soon, 1)).toBe(1);
    await until(() => soon.closedWith !== null, "the close");
    expect(soon.closedWith).toBe(4008);

    const [later] = await privateRoom(0);
    expect(await pings(later, 13)).toBe(13);
    await skew(later.table, 60_000);
    expect(await pings(later, 13)).toBe(13);
    await skew(later.table, 10_000);
    expect(await pings(later, 1)).toBe(1);
    expect(later.closedWith).toBeNull();
  });

  it("a window past 12 is remembered when the table is evicted from memory", async () => {
    const [p] = await privateRoom(0);
    expect(await pings(p, 13)).toBe(13);
    await evict(p.table);
    await skew(p.table, 10_000);
    expect(await pings(p, 13)).toBe(13);
    await until(() => p.closedWith !== null, "the close");
    expect(p.closedWith).toBe(4008);
  });

  it("a window past 12 is remembered by the socket that replaces it", async () => {
    const [host, guest] = await privateRoom(1);
    expect(await pings(guest, 13)).toBe(13);
    expect((await guest.join(TABLE_RESUME_PATH, { table: host.table })).status).toBe(200);
    await skew(host.table, 10_000);
    expect(await pings(guest, 13)).toBe(13);
    await until(() => guest.closedWith !== null, "the close");
    expect(guest.closedWith).toBe(4008);
  });

  it("a window past 12 is remembered after the page closes its own socket, comes back and the table is evicted", async () => {
    const [host, guest] = await privateRoom(1);
    expect(await pings(guest, 13)).toBe(13);
    guest.close();
    await settle();
    expect((await guest.join(TABLE_RESUME_PATH, { table: host.table })).status).toBe(200);
    await evict(host.table);
    await skew(host.table, 10_000);
    expect(await pings(guest, 13)).toBe(13);
    await until(() => guest.closedWith !== null, "the close");
    expect(guest.closedWith).toBe(4008);
  });

  it("a reconnect gets no fresh count: the account's window and its last window past 12 go on to its next socket", async () => {
    const [host, guest] = await privateRoom(1);
    const back = async () => expect((await guest.join(TABLE_RESUME_PATH, { table: host.table })).status).toBe(200);
    const closed = async () => {
      await until(() => guest.closedWith !== null, "the close");
      expect(guest.closedWith).toBe(4008);
    };
    expect(await pings(guest, 13)).toBe(13);
    await skew(host.table, 10_000);
    expect(await pings(guest, 13)).toBe(13);
    await closed();
    await back();
    expect(await pings(guest, 1)).toBe(0);
    await closed();
    await skew(host.table, 10_000);
    await back();
    expect(await pings(guest, 13)).toBe(13);
    await closed();
  });

  it("past 12, only the first leave is handled", async () => {
    const [host, guest] = await privateRoom(1);
    const actions = () => snapshot(host.table, (v) => v.actions);
    const from = guest.inbox.length;
    toggles(guest, 12);
    expect((await answers(guest, from, 12)).filter((m) => m.t === "state")).toHaveLength(12);
    const before = await actions();
    for (let i = 0; i < 10; i++) frame(guest, { t: "leave" });
    await until(() => guest.closedWith !== null, "the close");
    await settle(60);
    expect(guest.closedWith).toBe(1000);
    expect((await actions()) - before, "a LEAVE is not counted against the actions a minute").toBe(0);
    expect(await quick(host, { t: "start" })).toBeNull();
  });
});
