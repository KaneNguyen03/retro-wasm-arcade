import { describe, expect, it } from "vitest";
import { evictDurableObject } from "cloudflare:test";
import { Player, inside, settle, advance, skew, coins, stubOf } from "./tables-helpers";
import { CALL, CHECK, PokerHand } from "../src/tables/rules";

async function room(size = 2) {
  const a = await Player.make({ aged: true });
  const b = await Player.make({ aged: true });
  const r = await a.join("/v1/tables/rooms", { room: "beginner", game: "poker", seats: size });
  expect(r.status).toBe(200);
  expect(r.data.link).toContain("&g=poker");
  expect((await b.join(`/v1/tables/rooms/${r.data.code}`)).status).toBe(200);
  await inside(a.table, (t) => { t.makeSeed = () => 42n; });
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
    const before = await inside(a.table, (t) => JSON.stringify(t.state!.hand!.moves));
    a.send({ t: "act", move: 1.5, ply: a.state.hand.ply });
    await settle();
    expect(await inside(a.table, (t) => JSON.stringify(t.state!.hand!.moves))).toBe(before);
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
    const writes = await inside(a.table, (t) => t.writes);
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
    await inside(host.table, (t) => { t.makeSeed = () => 42n; });
    host.send({ t: "start" });
    await settle(80);
    const s = await host.latest();
    host.send({ t: "pass", ply: s.hand.ply });
    await settle();
    expect(host.inbox.some((m) => m.t === "refused" && m.reason === "bad_input")).toBe(true);
    host.close();
  });

  it("a human timeout checks or folds rather than betting their practice chips", async () => {
    const [a, b] = await room();
    await advance(a.table, 21000);
    const moves = await inside(a.table, (t) => t.state!.hand!.moves);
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
