import { describe, expect, it } from "vitest";
import { evictDurableObject } from "cloudflare:test";
import { CALL, CHECK, FOLD, PokerHand } from "../src/tables/rules";
import type { CardTable } from "../src/tables/table";
import { advance, inside, Msg, Player, refusal, settle, skew, stubOf } from "./tables-helpers";

const BOARD = 13469285875713;
const ACE_FOUR = 70368744177696;
const SEVEN_TWO = 1125899907366912;

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const total = (h: Msg) => h.stacks.map((x: number, i: number) => x + h.contributed[i]);
const states = (p: Player, from = 0) => p.inbox.slice(from).filter((m) => m.t === "state");
const moves = (table: string) => inside(table, (t) => t.state!.hand!.moves);

async function reconnect(p: Player, table: string): Promise<Msg> {
  const from = p.inbox.length;
  expect((await p.join(`/v1/tables/${table}/resume`)).status).toBe(200);
  for (let i = 0; i < 20 && states(p, from).length === 0; i++) await settle();
  const first = states(p, from)[0];
  expect(first).toBeDefined();
  return first;
}

async function room(size = 2, prep: (t: CardTable) => void = () => {}): Promise<Player[]> {
  const a = await Player.make({ aged: true });
  const b = await Player.make({ aged: true });
  const r = await a.join("/v1/tables/rooms", { room: "beginner", game: "poker", seats: size });
  expect(r.status).toBe(200);
  expect((await b.join(`/v1/tables/rooms/${r.data.code}`)).status).toBe(200);
  await inside(a.table, (t) => {
    t.makeSeed = () => 42n;
    prep(t);
  });
  a.send({ t: "start" });
  await settle(80);
  return [a, b];
}

async function play(players: Player[]): Promise<Msg> {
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

async function again(players: Player[]): Promise<void> {
  for (const p of players) p.send({ t: "again" });
  await settle(80);
}

async function evictKeepingClock(table: string): Promise<void> {
  const at = await inside(table, (t) => t.now());
  await evictDurableObject(stubOf(table));
  await inside(table, (t) => {
    t.clockSkew = at - Date.now();
  });
}

describe("Poker: the button, carried chips and practice amounts", () => {
  it("PK-R-06: after a heads-up bust and refill, the button still alternates (B-PK-2)", async () => {
    let seed = 1n;
    for (;; seed++) {
      const h = new PokerHand(seed, [1000, 20], 0, 20);
      h.apply(0, CALL);
      const v = h.view(0);
      h.free();
      if (v.settlement?.[1] === -20) break;
    }
    const [a, b] = await room(2, (t) => {
      t.makeSeed = () => seed;
      t.state!.seats[1].chips = 20;
    });
    expect(a.state.hand.button).toBe(0);
    expect(a.state.hand.bets).toEqual([10, 20]);
    a.send({ t: "act", move: CALL, ply: a.state.hand.ply });
    await settle(80);
    const end = await a.latest();
    expect(end.phase).toBe("results");
    expect(end.hand.stacks).toEqual([1020, 0]);
    await again([a, b]);
    const s = await a.latest();
    expect(s.hand.n).toBe(2);
    expect(total(s.hand)).toEqual([1020, 1000]);
    expect(s.hand.button).toBe(1);
    expect(s.hand.bets).toEqual([20, 10]);
    expect(s.hand.turn).toBe(1);
  });

  it("PK-R-22: chips carry between hands, and the button moves after a normal hand", async () => {
    const [a, b] = await room();
    a.send({ t: "act", move: FOLD, ply: 0 });
    await settle(80);
    expect((await a.latest()).hand.stacks).toEqual([990, 1010]);
    await again([a, b]);
    const s2 = await a.latest();
    expect(s2.hand.n).toBe(2);
    expect(total(s2.hand)).toEqual([990, 1010]);
    expect(s2.hand.button).toBe(1);
    expect(s2.hand.bets).toEqual([20, 10]);
  });

  it("PK-R-M8: new starting chips between hands reset every stack at the next deal", async () => {
    const [host, friend] = await room();
    host.send({ t: "act", move: FOLD, ply: 0 });
    await settle(80);
    expect(await refusal(host, { t: "practice", chips: 2000, blind: 20 })).toBeNull();
    expect(await inside(host.table, (t) => t.state!.seats.map((x) => x.chips))).toEqual([2000, 2000]);
    const f = await friend.latest();
    expect(f.chips).toBe(2000);
    expect(f.blind).toBe(20);
    await again([host, friend]);
    const s2 = await host.latest();
    expect(s2.hand.n).toBe(2);
    expect(s2.hand.button).toBe(1);
    expect(s2.hand.bets).toEqual([20, 10]);
    expect(total(s2.hand)).toEqual([2000, 2000]);
    expect(await refusal(host, { t: "practice", chips: 5000, blind: 50 })).toBe("not_now");
  });

  it("PK-R-M8: a blind-only change between hands keeps the stacks", async () => {
    const [host, friend] = await room();
    host.send({ t: "act", move: FOLD, ply: 0 });
    await settle(80);
    expect(await refusal(host, { t: "practice", chips: 1000, blind: 50 })).toBeNull();
    expect(await inside(host.table, (t) => t.state!.seats.map((x) => x.chips))).toEqual([990, 1010]);
    expect(await refusal(host, { t: "practice", chips: 1000, blind: 50 })).toBe("already");
    await again([host, friend]);
    const s2 = await host.latest();
    expect(s2.hand.button).toBe(1);
    expect(s2.hand.bets).toEqual([50, 25]);
    expect(total(s2.hand)).toEqual([990, 1010]);
  });

  it("SV-T-27: a blind-only change keeps stacks, a chips change resets them, a busted seat is refilled, stacks cap at 10,000", async () => {
    const a = await Player.make({ aged: true });
    const b = await Player.make({ aged: true });
    const r = await a.join("/v1/tables/rooms", { room: "beginner", game: "poker", seats: 3 });
    expect((await b.join(`/v1/tables/rooms/${r.data.code}`)).data.seat).toBe(1);
    expect((await a.latest()).seats.map((x: Msg) => x.kind)).toEqual(["human", "human", "bot"]);
    await inside(a.table, (t) => {
      t.state!.seats[0].chips = 1800;
      t.state!.seats[1].chips = 200;
    });
    const chips = () => inside(a.table, (t) => t.state!.seats.map((x) => x.chips));
    expect(await refusal(a, { t: "practice", chips: 1000, blind: 50 })).toBeNull();
    expect(await chips()).toEqual([1800, 200, 1000]);
    const s1 = await b.latest();
    expect(s1.blind).toBe(50);
    expect(s1.chips).toBe(1000);
    expect(await refusal(a, { t: "practice", chips: 2000, blind: 50 })).toBeNull();
    expect(await chips()).toEqual([2000, 2000, 2000]);
    expect(await refusal(a, { t: "practice", chips: 2000, blind: 50 })).toBe("already");
    await inside(a.table, (t) => {
      t.state!.seats[0].chips = 25_000;
      t.state!.seats[1].chips = 0;
      t.makeSeed = () => 42n;
    });
    a.send({ t: "start" });
    await settle(80);
    const s = await a.latest();
    expect(total(s.hand)).toEqual([10_000, 2000, 2000]);
    expect(Math.max(...s.hand.bets)).toBe(50);
  });
});

describe("Poker: the end of a hand on every page", () => {
  it("PK-R-M6: after an all-in call, every page (and a reconnected one) gets the last move, the board and both hands", async () => {
    const [a, b] = await room(2, (t) => {
      t.state!.seats[1].chips = 20;
    });
    const mineA = a.state.hand.mine;
    const mineB = b.state.hand.mine;
    expect(a.state.hand.toCall).toBe(10);
    expect(a.state.hand.canRaise).toBe(false);
    expect(a.state.hand.bets).toEqual([10, 20]);
    a.send({ t: "act", move: CALL, ply: 0 });
    await settle(80);
    const sa = await a.latest();
    const sb = await b.latest();
    b.close();
    await settle();
    const sb2 = await reconnect(b, a.table);
    for (const [s, own] of [[sa, mineA], [sb, mineB], [sb2, mineB]] as const) {
      expect(s.phase).toBe("results");
      expect(s.last).toEqual({ seat: 0, move: CALL, bot: false });
      expect(s.hand.board).toBe(BOARD);
      expect(s.hand.street).toBe(3);
      expect(s.hand.turn).toBe(-1);
      expect(s.hand.shown).toEqual([ACE_FOUR, SEVEN_TWO]);
      expect(s.hand.mine).toBe(own);
      expect(s.hand.stacks).toEqual([1020, 0]);
      expect(s.result.units).toEqual([20, -20]);
      expect(s.result.winners).toEqual([0]);
    }
    expect([mineA, mineB]).toEqual([ACE_FOUR, SEVEN_TWO]);
  });

  it("PK-R-24: hands decided by the blinds go straight to results with both hands shown and nobody idle", async () => {
    const [a, b] = await room(2, (t) => {
      t.state!.seats[0].chips = 10;
      t.state!.seats[1].chips = 20;
    });
    const s = await a.latest();
    expect(s.phase).toBe("results");
    expect(s.hand).toMatchObject({ n: 1, ply: 0, turn: -1, board: BOARD, street: 3, stacks: [20, 10] });
    expect(s.hand.shown).toEqual([ACE_FOUR, SEVEN_TWO]);
    expect(s.hand.mine).toBe(ACE_FOUR);
    expect(b.state.hand.mine).toBe(SEVEN_TWO);
    expect(s.result.units).toEqual([10, -10]);
    expect(await moves(a.table)).toEqual([]);
    expect(await inside(a.table, (t) => t.state!.seats.map((x) => x.acted))).toEqual([true, true]);
    await again([a, b]);
    const s2 = await a.latest();
    expect(s2.phase).toBe("results");
    expect(s2.hand).toMatchObject({ n: 2, ply: 0, button: 1, contributed: [20, 10], stacks: [10, 20] });
    expect(s2.result.units).toEqual([-10, 10]);
    await again([a, b]);
    const s3 = await a.latest();
    expect(s3.hand.n).toBe(3);
    expect(s3.hand.stacks).toEqual([20, 10]);
    for (const p of [a, b]) for (const m of states(p)) expect(m.phase === "playing" && m.hand?.turn === -1).toBe(false);
  });

  it("SV-T-13: a contested showdown shows the non-folded hands to every page; a waiting page sees no hole card in play", async () => {
    const [a, b] = await room(3);
    const late = await Player.make();
    expect((await late.join(`/v1/tables/rooms/${a.state.code}`)).data).toMatchObject({ seat: -1, waiting: 2 });
    await play([a, b]);
    const mines = await inside(a.table, (t: any) => [0, 1, 2].map((s) => t.poker().view(s).mine as number));
    const shown: number[][] = [];
    for (const p of [a, b, late]) {
      const r = states(p).find((m) => m.phase === "results")!;
      expect(r.hand.folded[0] || r.hand.folded[1]).toBe(false);
      for (let s = 0; s < 3; s++) expect(r.hand.shown[s]).toBe(r.hand.folded[s] ? 0 : mines[s]);
      expect(r.hand.turn).toBe(-1);
      const units: number[] = r.result.units;
      expect(sum(units)).toBe(0);
      expect(r.result.winners).toEqual([0, 1, 2].filter((s) => units[s] > 0).sort((x, y) => units[y] - units[x] || x - y));
      expect(sum(r.hand.stacks)).toBe(3000);
      shown.push(r.hand.shown);
      if (p === late) expect(r.hand).toMatchObject({ mine: 0, toCall: 0, maxRaise: 0, canRaise: false });
      else expect(r.hand.mine).toBe(mines[p === a ? 0 : 1]);
    }
    const watched = states(late).filter((m) => m.phase === "playing" && m.hand);
    expect(watched.length).toBeGreaterThan(0);
    for (const m of watched) {
      expect(m.hand.mine).toBe(0);
      expect(m.hand.shown.every((x: number) => x === 0)).toBe(true);
    }
    a.close();
    await settle();
    const back = await reconnect(a, a.table);
    expect(back.phase).toBe("results");
    expect(back.hand.shown).toEqual(shown[0]);
  });

  it("SV-C-18: a page that reconnects during the results after an eviction sees the same showdown, its cards and the winners", async () => {
    const [a, b] = await room(2);
    const own = b.state.hand.mine;
    const end = await play([a, b]);
    b.close();
    await settle();
    await evictKeepingClock(a.table);
    const first = await reconnect(b, a.table);
    expect(first.phase).toBe("results");
    expect(first.game).toBe("poker");
    expect(first.hand).not.toBeNull();
    expect(first.hand.turn).toBe(-1);
    expect(first.hand.turnLeft).toBe(0);
    for (const k of ["shown", "board", "stacks", "contributed"]) expect(first.hand[k]).toEqual(end.hand[k]);
    expect(first.hand.mine).toBe(own);
    expect(first.result.winners).toEqual(end.result.winners);
    expect(first.result.units).toEqual(end.result.units);
    expect(sum(first.seats.map((x: Msg) => x.chips))).toBe(2000);
  });
});

describe("Poker: moves across a reconnect", () => {
  it("PK-R-25: an act resent with the same ply after a reconnect is refused as stale and applied once", async () => {
    const [a, b] = await room();
    const ply = a.state.hand.ply;
    a.send({ t: "act", move: CALL, ply });
    await settle();
    a.close();
    await settle();
    await reconnect(a, a.table);
    const from = a.inbox.length;
    a.send({ t: "act", move: CALL, ply });
    await settle();
    expect(await moves(a.table)).toEqual([[0, CALL]]);
    expect(a.inbox.slice(from)).toContainEqual(expect.objectContaining({ t: "refused", reason: "stale" }));
    const s = await b.latest();
    expect(s.hand.ply).toBe(1);
    expect(s.hand.turn).toBe(1);
  });

  it("PK-R-M7: an idle button facing a short all-in big blind is called for, not folded", async () => {
    const [a] = await room(2, (t) => {
      t.state!.seats[1].chips = 8;
    });
    expect(a.state.hand.toCall).toBe(10);
    expect(a.state.hand.canRaise).toBe(false);
    await advance(a.table, 16_000);
    expect(await moves(a.table)).toEqual([[0, CALL]]);
    const s = await a.latest();
    expect(s.phase).toBe("results");
    expect(s.hand.board).toBe(BOARD);
    expect(s.hand.stacks).toEqual([1008, 0]);
    expect(s.result.units).toEqual([8, -8]);
    expect(s.hand.shown.every((x: number) => x !== 0)).toBe(true);
  });

  it("PK-R-M9: reconnecting after an eviction in the middle of a betting round restores the raise bounds", async () => {
    const [a, b] = await room();
    expect(b.state.hand.mine).toBe(SEVEN_TWO);
    a.send({ t: "act", move: 60, ply: 0 });
    await settle();
    b.close();
    await settle();
    await evictDurableObject(stubOf(a.table));
    const s = await reconnect(b, a.table);
    expect(s.phase).toBe("playing");
    expect(s.you).toBe(1);
    expect(s.hand).toMatchObject({ ply: 1, turn: 1, bets: [60, 20], toCall: 40, minRaise: 100, maxRaise: 1000, canRaise: true, mine: SEVEN_TWO });
    const from = b.inbox.length;
    b.send({ t: "act", move: 99, ply: 1 });
    await settle();
    b.send({ t: "act", move: 100, ply: 1 });
    await settle();
    expect(b.inbox.slice(from)).toContainEqual(expect.objectContaining({ t: "refused", reason: "bad_raise" }));
    expect(await moves(a.table)).toEqual([[0, 60], [1, 100]]);
  });
});
