import { describe, expect, it } from "vitest";
import { TABLE_JOIN_PATH, TABLE_RESUME_PATH } from "../src/gen/proto";
import { CLOCK } from "../src/tables/config";
import { CALL, CHECK } from "../src/tables/rules";
import { call, newAccount, NOW } from "./helpers";
import { internals, patch, seeds, snapshot } from "./seams";
import { advance, deal, Msg, Player, playOut, privateRoom, refusal, settle, skew, until } from "./tables-helpers";

const told = (p: Player, phase: string) => p.inbox.some((m: Msg) => m.t === "state" && m.phase === phase && m.host === true);
const hostOf = (p: Player) => snapshot(p.table, (v) => v.state!.host);

async function pokerRoom(): Promise<Player[]> {
  const [host, guest] = [await Player.make({ aged: true }), await Player.make({ aged: true })];
  expect((await host.join("/v1/tables/rooms", { room: "beginner", game: "poker", seats: 3 })).status).toBe(200);
  expect((await guest.join(TABLE_JOIN_PATH, { code: host.state.code })).status).toBe(200);
  await seeds(host.table, () => 42n);
  await deal(host, { t: "start" });
  return [host, guest];
}

async function pokerOut(players: Player[], idle: Player[]): Promise<Msg> {
  for (let i = 0; i < 400; i++) {
    const s = await players[0].latest();
    if (s.phase === "results") return s;
    let moved = false;
    for (const p of players.filter((x) => !idle.includes(x))) {
      const v = await p.latest();
      if (v.phase === "playing" && v.hand.turn === v.you) {
        p.send({ t: "act", move: v.hand.toCall > 0 ? CALL : CHECK, ply: v.hand.ply });
        await settle();
        await skew(p.table, 1_000);
        moved = true;
      }
    }
    if (!moved) await advance(players[0].table, 1_000);
  }
  throw new Error("the hand did not end");
}

async function drive(host: Player, guest: Player, stop: (x: { timeouts: number }) => boolean, hostMoves = 0): Promise<void> {
  for (let i = 0; i < 600; i++) {
    if (stop(await snapshot(host.table, (v) => v.state!.seats.find((x) => x.account === host.id)!))) return;
    if (await guest.act()) continue;
    if (hostMoves > 0 && (await host.act())) {
      hostMoves--;
      continue;
    }
    await advance(host.table, 1_000);
  }
  throw new Error("the host's seat never got there");
}

async function missedOne(host: Player): Promise<void> {
  await patch(host.table, (st) => {
    st.seats.find((x) => x.account === host.id)!.missed = 1;
  });
}

async function pinged(p: Player): Promise<Msg[]> {
  const from = p.inbox.length;
  p.send({ t: "ping" });
  await until(() => p.inbox.slice(from).some((m: Msg) => m.t === "pong"), "the pong");
  return p.inbox.slice(from);
}

describe("a private room's host who leaves the table hands it on", () => {
  it("Tiến lên: a host who goes to the hub mid-hand (the socket stays open, a bot plays the seat) hands the room on at the second turn played for them, the other person's page is told then, and the old host does not get it back", async () => {
    const [host, guest] = await privateRoom(1);
    await deal(host, { t: "start" });
    const end = await playOut(host.table, [guest, host], { idle: [host] });
    expect([end.phase, await hostOf(host)]).toEqual(["results", guest.id]);
    expect([told(guest, "playing"), (await guest.latest()).host, (await host.latest()).host]).toEqual([true, true, false]);
    const back = await call("POST", TABLE_RESUME_PATH, { key: host.key, body: { table: host.table }, now: NOW });
    expect(back.status).toBe(200);
    await host.connect(back.data.ticket);
    expect([await hostOf(host), (await host.latest()).host]).toEqual([guest.id, false]);
  });

  it("Poker: a host who goes to the hub mid-hand hands the room on at the second turn played for them, counted across hands (a stand-in's fold ends a hand)", async () => {
    const [host, guest] = await pokerRoom();
    for (let hand = 0; hand < 2 && (await hostOf(host)) === host.id; hand++) {
      expect((await pokerOut([guest, host], [host])).phase).toBe("results");
      if ((await hostOf(host)) === host.id) await advance(host.table, CLOCK.resultsPrivate + 1_000);
    }
    expect([await hostOf(host), (await guest.latest()).host, await snapshot(host.table, (v) => v.state!.seats.some((x) => x.kind === "human" && x.account === host.id))]).toEqual([guest.id, true, true]);
  });

  it("a host offline for 29 s keeps the room; at 30 s the next message from anyone at the table hands it on, and the other person's next message from the table says so", async () => {
    expect(CLOCK.hostOffline).toBe(30_000);
    const [host, guest] = await privateRoom(1);
    host.close();
    await settle(60);
    await skew(host.table, CLOCK.hostOffline - 1_000);
    await pinged(guest);
    expect(await hostOf(host)).toBe(host.id);
    await skew(host.table, 1_000);
    const next = (await pinged(guest))[0];
    expect([await hostOf(host), next.t, next.host]).toEqual([guest.id, "state", true]);
  });

  it("Tiến lên: a host who closes the tab mid-hand keeps the room for 30 s, then hands it on at the hand's next turn, while the seat is still held", async () => {
    const [host, guest] = await privateRoom(1);
    await deal(host, { t: "start" });
    host.close();
    await settle(60);
    await skew(host.table, CLOCK.hostOffline);
    const end = await playOut(host.table, [guest]);
    expect([end.phase, await snapshot(host.table, (v) => [v.state!.host, v.state!.seats.some((x) => x.account === host.id)])]).toEqual(["results", [guest.id, true]]);
    expect([told(guest, "playing"), (await guest.latest()).host]).toEqual([true, true]);
  });

  it("two turns played for the host are counted across hands: a host whose last hand ended on one hands the room on at the next", async () => {
    const [host, guest] = await privateRoom(1);
    await deal(host, { t: "start" });
    await missedOne(host);
    await drive(host, guest, (x) => x.timeouts >= 1);
    expect(await hostOf(host)).toBe(guest.id);
  });

  it("the count survives the deal: a host whose last hand ended on a turn played for them hands the room on at the next hand's first one", async () => {
    const [host, guest] = await privateRoom(1);
    await deal(host, { t: "start" });
    expect((await playOut(host.table, [host, guest])).phase).toBe("results");
    await missedOne(host);
    await advance(host.table, CLOCK.resultsPrivate + 1_000);
    expect(await snapshot(host.table, (v) => [v.state!.phase, v.state!.seats[0].missed])).toEqual(["playing", 1]);
    await drive(host, guest, (x) => x.timeouts >= 1);
    expect(await hostOf(host)).toBe(guest.id);
  });

  it("PLAY AGAIN from a guest's own socket clears the count, so a guest whose last turns were played for them is not passed over", async () => {
    const [host, guest] = await privateRoom(1);
    await deal(host, { t: "start" });
    expect((await playOut(host.table, [host, guest])).phase).toBe("results");
    await patch(host.table, (st) => {
      for (const x of st.seats) if (x.kind === "human") x.missed = 2;
    });
    expect(await refusal(guest, { t: "again" })).toBeNull();
    expect(await hostOf(host)).toBe(guest.id);
  });

  it("a move of the host's own starts the count again: one more turn played for them keeps the room, the second in a row hands it on", async () => {
    const [host, guest] = await privateRoom(1);
    await deal(host, { t: "start" });
    await missedOne(host);
    await drive(host, guest, (x) => x.timeouts >= 1, 1);
    expect(await hostOf(host)).toBe(host.id);
    await drive(host, guest, (x) => x.timeouts >= 2);
    expect(await hostOf(host)).toBe(guest.id);
  });

  it("a host offline 30 s during a hand is handed on at the table's next turn deadline, with no message from anyone, and the other page is told then", async () => {
    const [host, guest] = await privateRoom(1);
    await deal(host, { t: "start" });
    host.close();
    await settle(60);
    await skew(host.table, CLOCK.hostOffline);
    const from = guest.inbox.length;
    await advance(host.table, 1_000);
    expect([await hostOf(host), guest.inbox.slice(from).some((m: Msg) => m.t === "state" && m.host === true)]).toEqual([guest.id, true]);
  });

  it("an offline host sets the table's alarm for its 30 s, which hands the room on with no message from anyone; alone, the alarm does not come back", async () => {
    const due = async (p: Player) => internals(p.table, async (t: any) => [await t.ctx.storage.getAlarm(), t.state.seats.find((x: any) => x.account === p.id)?.offlineSince + CLOCK.hostOffline - t.clockSkew]);
    const [host, guest] = await privateRoom(1);
    host.close();
    await settle(60);
    await advance(host.table, CLOCK.hostOffline - 10_000);
    const [alarm, deadline] = await due(host);
    expect([await hostOf(host), alarm <= deadline]).toEqual([host.id, true]);
    const from = guest.inbox.length;
    await advance(host.table, 10_000);
    expect([await hostOf(host), guest.inbox.slice(from).some((m: Msg) => m.t === "state" && m.host === true)]).toEqual([guest.id, true]);
    const [alone] = await privateRoom(0);
    alone.close();
    await settle(60);
    await advance(alone.table, CLOCK.hostOffline);
    const [next, passed] = await due(alone);
    expect([await hostOf(alone), next > passed]).toEqual([alone.id, true]);
  });

  it("an offline host with nobody present to take the room keeps it, and the 30 s alarm does not come back once its time has passed", async () => {
    const [host, guest] = await privateRoom(1);
    guest.close();
    host.close();
    await settle(60);
    await advance(host.table, CLOCK.hostOffline);
    const next = await internals(host.table, async (t: any) => (await t.ctx.storage.getAlarm()) - Date.now());
    expect([await hostOf(host), next > 10_000]).toEqual([host.id, true]);
  });

  it("a host who leaves while the only other seated person is offline hands the room to a connected person waiting for a seat", async () => {
    const [host, guest] = await privateRoom(1);
    await deal(host, { t: "start" });
    const late = await Player.make();
    expect((await late.join(TABLE_JOIN_PATH, { code: host.state.code })).data.waiting).toBeGreaterThanOrEqual(0);
    guest.close();
    await settle(60);
    host.send({ t: "leave" });
    await until(async () => (await hostOf(host)) !== host.id, "the room handed on");
    expect([await hostOf(host), (await late.latest()).host]).toEqual([late.id, true]);
  });

  it("a lone host whose turns were played for them, back at the table with SETUP on the results, keeps the room when a friend connects", async () => {
    const [host] = await privateRoom(0);
    await deal(host, { t: "start" });
    expect((await playOut(host.table, [host], { idle: [host] })).phase).toBe("results");
    expect(await snapshot(host.table, (v) => v.state!.seats[0].missed! >= 2)).toBe(true);
    expect(await refusal(host, { t: "setup" })).toBeNull();
    const friend = await Player.make();
    expect((await friend.join(TABLE_JOIN_PATH, { code: host.state.code })).status).toBe(200);
    expect([await hostOf(host), (await host.latest()).host]).toEqual([host.id, true]);
  });

  it("a host who inherited the room cannot remove the person who opened it", async () => {
    const [host, guest] = await privateRoom(1);
    host.close();
    await settle(60);
    await skew(host.table, CLOCK.hostOffline + 1_000);
    await pinged(guest);
    expect(await hostOf(host)).toBe(guest.id);
    expect(await refusal(guest, { t: "kick", seat: 0 })).toBe("bad_seat");
  });

  it("a host chosen from the waiting list whose socket is not open is passed over for a connected person", async () => {
    const [opener] = await privateRoom(0);
    await deal(opener, { t: "start" });
    const code = opener.state.code;
    opener.send({ t: "leave" });
    await until(async () => (await hostOf(opener)) === null, "nobody to host");
    const ghost = await newAccount();
    expect((await call("POST", TABLE_JOIN_PATH, { key: ghost.key, body: { code }, now: NOW })).data.waiting).toBeGreaterThanOrEqual(0);
    expect(await hostOf(opener)).toBe(ghost.id);
    const friend = await Player.make();
    expect((await friend.join(TABLE_JOIN_PATH, { code })).status).toBe(200);
    expect([await hostOf(opener), (await friend.latest()).host]).toEqual([friend.id, true]);
  });

  it("is never handed to a seat that is itself away: with the other person's tab closed, a host whose turns are played for them keeps it", async () => {
    const [host, guest] = await privateRoom(1);
    await deal(host, { t: "start" });
    guest.close();
    await settle(60);
    const end = await playOut(host.table, [host], { idle: [host] });
    expect([end.phase, await hostOf(host)]).toEqual(["results", host.id]);
  });
});
