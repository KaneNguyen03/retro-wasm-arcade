import { describe, expect, it } from "vitest";
import { env, evictDurableObject } from "cloudflare:test";
import { Player, settle, advance, skew, coins, stubOf } from "./tables-helpers";
import { CALL, CHECK, FOLD, PokerHand, PokerView } from "../src/tables/rules";
import { standIn } from "../src/tables/table";
import { utcDayOf } from "../src/time";
import { billed, meterOf, tableWritesSentBy } from "./connection-helpers";
import { patch, seeds, snapshot } from "./seams";

async function room(size = 2) {
  const a = await Player.make({ aged: true });
  const b = await Player.make({ aged: true });
  const r = await a.join("/v1/tables/rooms", { room: "beginner", game: "poker", seats: size });
  expect(r.status).toBe(200);
  expect(r.data.link).toContain("&g=poker");
  expect((await b.join(`/v1/tables/rooms/${r.data.code}`)).status).toBe(200);
  await seeds(a.table, () => 42n);
  a.send({ t: "start" });
  await settle(80);
  return [a, b];
}

async function play(players: Player[]) {
  for (let i = 0; i < 200; i++) {
    const s = await players[0].latest();
    if (s.phase === "results") return s;
    let moved = false;
    for (const p of players) {
      const v = await p.latest();
      if (v.phase === "playing" && v.hand.turn === v.you) {
        p.send({ t: "act", move: v.hand.toCall > 0 ? CALL : CHECK, ply: v.hand.ply });
        await settle();
        await skew(p.table, 1000);
        moved = true;
      }
    }
    if (!moved) await advance(players[0].table, 1000);
  }
  throw new Error("hand did not finish");
}

describe("Poker uses the shared card table", () => {
  it("plays heads-up to showdown, preserves privacy through reconnect, and deals again without coins", async () => {
    const players = await room();
    const [a, b] = players;
    expect(a.state.game).toBe("poker");
    expect(a.state.seats.length).toBe(2);
    const own = a.state.hand.mine;
    const other = b.state.hand.mine;
    expect(own).not.toBe(other);
    const before = await snapshot(a.table, (v) => JSON.stringify(v.state!.hand!.moves));
    a.send({ t: "act", move: 1.5, ply: a.state.hand.ply });
    await settle();
    expect(await snapshot(a.table, (v) => JSON.stringify(v.state!.hand!.moves))).toBe(before);
    expect(a.inbox.some((m) => m.t === "refused" && m.reason === "bad_input")).toBe(true);
    a.close(); await settle();
    await evictDurableObject(stubOf(b.table));
    expect((await a.join(`/v1/tables/${b.table}/resume`)).status).toBe(200);
    expect(a.state.hand.mine).toBe(own);
    const end = await play(players);
    expect(end.hand.shown.filter((x: number) => x !== 0).length).toBe(2);
    expect(end.result.units.reduce((x: number, y: number) => x + y, 0)).toBe(0);
    expect(end.hand.stacks.reduce((x: number, y: number) => x + y, 0)).toBe(2000);
    expect(end.stake.on).toBe(false);
    expect(await coins(a.id)).toBe(1000);
    expect(await coins(b.id)).toBe(1000);
    for (const p of players) {
      for (const text of p.log) {
        const m = JSON.parse(text);
        expect(text).not.toMatch(/"(?:seed|deck|runout|holes|owners)"/);
        if (m.t === "state" && m.phase === "playing" && m.hand) {
          expect(m.hand.shown.every((x: number) => x === 0)).toBe(true);
          expect(m.hand.mine).toBe(p === a ? own : other);
          expect(text).not.toContain(String(p === a ? other : own));
        }
      }
    }
    a.send({ t: "again" }); b.send({ t: "again" }); await settle(80);
    expect(a.state.hand.n).toBe(2);
    expect(a.state.hand.button).toBe(1);
    a.close(); b.close();
  });

  it("supports six seats, partitions quick join by game and refuses a seventh private player", async () => {
    const [a, b] = await room(6);
    expect(a.state.seats.length).toBe(6);
    expect(a.state.seats.filter((s: any) => s.kind === "bot").length).toBe(4);
    const late = await Player.make();
    const code = a.state.code;
    expect((await late.join(`/v1/tables/rooms/${code}`)).status).toBe(200);
    expect(late.state.you).toBe(-1);
    expect(late.state.hand.mine).toBe(0);
    const end = await play([a, b]);
    expect(end.phase).toBe("results");
    const writes = await snapshot(a.table, (v) => v.written);
    console.log(`Poker six-seat sample: ${writes} state/alarm writes including joins`);
    expect(writes).toBeLessThan(120);
    const poker = await Player.make(); const tl = await Player.make();
    expect((await poker.join("/v1/tables/quick", { game: "poker", room: "standard" })).status).toBe(200);
    expect((await tl.join("/v1/tables/quick", { room: "standard" })).status).toBe(200);
    expect(poker.table).toMatch(/^h-/);
    expect(tl.table).toMatch(/^p-/);
    expect(poker.table).not.toBe(tl.table);
    for (const p of [a, b, late, poker, tl]) p.close();
  });

  it("a room code for the other game is refused; Tiến lên moves are refused at Poker", async () => {
    const host = await Player.make();
    const r = await host.join("/v1/tables/rooms", { room: "standard", game: "poker" });
    const tl = await Player.make();
    const wrong = await tl.join(`/v1/tables/rooms/${r.data.code}`, { game: "tien_len" });
    expect(wrong.status).toBe(409);
    expect(wrong.data.error).toBe("wrong_game");
    expect((await tl.join("/v1/tables/quick", { room: "standard", game: "casino" })).status).toBe(400);
    expect((await tl.join("/v1/tables/rooms", { room: "standard", game: "poker", seats: 7 })).status).toBe(400);
    await seeds(host.table, () => 42n);
    host.send({ t: "start" });
    await settle(80);
    const s = await host.latest();
    host.send({ t: "pass", ply: s.hand.ply });
    await settle();
    expect(host.inbox.some((m) => m.t === "refused" && m.reason === "bad_input")).toBe(true);
    host.close();
  });

  it("a connected player has 15 s to act, not Tiến lên's 20; then the stand-in moves and the timeout counts", async () => {
    const [a, b] = await room();
    const s = await a.latest();
    const mover = s.hand.turn;
    for (const p of [a, b]) {
      const v = await p.latest();
      expect(v.hand.turnTotal).toBe(15_000);
      expect(v.hand.turnLeft).toBeGreaterThan(14_000);
      expect(v.hand.turnLeft).toBeLessThanOrEqual(15_000);
    }
    const since = await snapshot(a.table, (v) => v.state!.hand!.turnSince);
    await advance(a.table, 13_000);
    expect(await snapshot(a.table, (v) => v.state!.hand!.moves)).toEqual([]);
    await advance(a.table, 2_001);
    const after = await snapshot(a.table, (v) => ({ moves: v.state!.hand!.moves, last: v.state!.hand!.last, timeouts: v.state!.seats[mover].timeouts, now: v.now }));
    expect(after.moves.length).toBe(1);
    expect(after.moves[0][0]).toBe(mover);
    expect(after.last).toMatchObject({ seat: mover, bot: true });
    expect(after.timeouts).toBe(1);
    expect(after.now - since).toBeLessThan(20_000);
    a.close(); b.close();
  });

  it("a human timeout checks or folds rather than betting their practice chips", async () => {
    const [a, b] = await room();
    await advance(a.table, 16_000);
    const moves = await snapshot(a.table, (v) => v.state!.hand!.moves);
    expect(moves[0][1]).toBe(-1);
    expect(a.state.phase).toBe("results");
    a.close(); b.close();
  });

  it("a replacement arriving during results cannot see the old occupant's private hand", async () => {
    const [a, b] = await room();
    const code = a.state.code;
    a.send({ t: "act", move: -1, ply: a.state.hand.ply }); await settle(60);
    expect(a.state.phase).toBe("results");
    a.send({ t: "leave" }); await settle(60);
    const c = await Player.make();
    await c.join(`/v1/tables/rooms/${code}`);
    expect(c.state.hand.mine).toBe(0);
    expect(c.state.hand.shown).toEqual([0, 0]);
    b.close(); c.close();
  });
});

// Security review H1: two accounts min-raising each other cost far more
// storage writes than the 80 a counted hand stands for. The rules now cap a
// betting round at a bet and three raises, alarms already set earlier are
// kept, and a hand that still costs more is charged as more hands.
describe("Poker write cost (security review H1)", () => {
  for (const stacks of [1000, 10_000]) {
    it(`a min-raise war (stacks ${stacks}) is bounded and charged by its real writes`, async () => {
      const a = await Player.make();
      const b = await Player.make();
      const r = await a.join("/v1/tables/rooms", { room: "beginner", game: "poker", seats: 2 });
      expect((await b.join(`/v1/tables/rooms/${r.data.code}`)).status).toBe(200);
      await patch(a.table, (st) => {
        for (const x of st.seats) x.chips = stacks;
      });
      await seeds(a.table, () => 42n);
      const counted = async () =>
        ((await env.DB.prepare("SELECT hands FROM table_hands WHERE account_id = ?").bind(a.id).first<{ hands: number }>())?.hands ?? 0);
      const day = await snapshot(a.table, (v) => utcDayOf(v.now));
      const before = await counted();
      const sent = await tableWritesSentBy(a.table);
      const start = await meterOf(a.table);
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
      const writes = await snapshot(a.table, (v) => v.state!.hand!.writes!);
      const charged = (await counted()) - before;
      console.log(`min-raise war, stacks ${stacks}: ${moves} moves, ${writes} writes, counted as ${charged} hands`);
      // A bet and three raises a round: at most 4 rounds x 5 x 2 seats moves.
      expect(moves).toBeLessThanOrEqual(40);
      expect(charged).toBeGreaterThanOrEqual(Math.ceil(writes / 80));
      expect(writes / charged).toBeLessThanOrEqual(80);
      const end = await meterOf(a.table);
      expect(sent.every((x) => x.day === day)).toBe(true);
      expect(billed(sent) + end.unbilled - start.unbilled).toBe(end.written - start.written);
      a.close();
      b.close();
    });
  }

  it("a hand that costs more than 80 writes is charged as more hands, on every counter", async () => {
    const [a, b] = await room();
    const counts = async () =>
      Object.fromEntries(
        (await env.DB.prepare("SELECT account_id, hands FROM table_hands").all<{ account_id: string; hands: number }>()).results.map((r) => [r.account_id, r.hands]),
      );
    const before = await counts();
    const sent = await tableWritesSentBy(a.table);
    const start = await meterOf(a.table);
    // As if the players had moved a great deal (any game: the metering is the table's).
    await patch(a.table, (st) => {
      st.hand!.writes = 200;
    });
    a.send({ t: "act", move: FOLD, ply: a.state.hand.turn === a.state.you ? a.state.hand.ply : -1 });
    b.send({ t: "act", move: FOLD, ply: b.state.hand.turn === b.state.you ? b.state.hand.ply : -1 });
    await settle(80);
    expect((await a.latest()).phase).toBe("results");
    const after = await counts();
    const keys = await snapshot(a.table, (v) => v.state!.hand!.keys!);
    const writes = await snapshot(a.table, (v) => v.state!.hand!.writes!);
    expect(keys).toEqual([]); // charged once
    // ceil(writes / 80) hands in all: 1 at the deal (before `before`), the rest now.
    const extra = Math.ceil(writes / 80) - 1;
    expect(extra).toBe(2);
    for (const k of [a.id, b.id]) expect(after[k] - (before[k] ?? 0)).toBe(extra);
    expect(after.all).toBeUndefined();
    const end = await meterOf(a.table);
    expect(billed(sent) + end.unbilled - start.unbilled).toBe(end.written - start.written);
    expect(Object.keys(after).some((k) => k.startsWith("ip:") && after[k] - (before[k] ?? 0) === extra)).toBe(true);
    a.close();
    b.close();
  });

  it("a stand-in checks, calls only when it cannot cost chips, else folds", () => {
    const v = (o: Partial<PokerView>): PokerView => ({ seat: 0, mine: 0, board: 0, turn: 0, button: 0, street: 0, pot: 0, toCall: 0, minRaise: 0, maxRaise: 0, canRaise: false, over: false, stacks: [100, 100], bets: [0, 0], contributed: [0, 0], folded: [false, false], shown: [0, 0], settlement: null, nextButton: 0, ...o });
    expect(standIn(v({ toCall: 0 }), 0)).toBe(CHECK);
    expect(standIn(v({ toCall: 10, stacks: [90, 100], contributed: [10, 20] }), 0)).toBe(FOLD);
    // The big blind went all in for 8 against a small blind of 10: calling costs nothing.
    expect(standIn(v({ toCall: 10, stacks: [90, 0], contributed: [10, 8] }), 0)).toBe(CALL);
    // All in for more than this seat has in: calling would cost chips.
    expect(standIn(v({ toCall: 10, stacks: [90, 0], contributed: [10, 15] }), 0)).toBe(FOLD);
  });
});
