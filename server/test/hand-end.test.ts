import { describe, expect, it } from "vitest";
import { evictDurableObject } from "cloudflare:test";
import { CLOCK } from "../src/tables/config";
import { count, Hand, RULES } from "../src/tables/rules";
import { advance, coins, inside, Msg, Player, playOut, plainDeals, privateRoom, refusal, settle, skew, stubOf } from "./tables-helpers";

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const states = (p: Player, from = 0) => p.inbox.slice(from).filter((m) => m.t === "state");
const firstResults = (p: Player, from = 0) => states(p, from).find((m) => m.phase === "results")!;

function emptySeat() {
  return { kind: "empty", account: null, name: "", level: 1, offlineSince: null, timeouts: 0, left: false, next: null, acted: false, ready: false, connectedOnce: false, idleHands: 0, keyHash: null, ipKey: null };
}

function seedSearch(from: bigint, wanted: (h: Hand) => boolean, deal: (seed: bigint) => Hand): () => bigint {
  let next = from;
  return () => {
    for (;;) {
      const seed = next++;
      const h = deal(seed);
      const ok = wanted(h);
      h.free();
      if (ok) return seed;
    }
  };
}

const outright = (h: Hand) => h.view().over;
const plain = (h: Hand) => !h.view().over;

async function evictKeepingClock(table: string): Promise<void> {
  const at = await inside(table, (t) => t.now());
  await evictDurableObject(stubOf(table));
  await inside(table, (t) => {
    t.clockSkew = at - Date.now();
  });
}

function checkReveal(s: Msg, ref: { hands: number[]; outWith: number[]; moves: [number, number][] }) {
  expect(s.phase).toBe("results");
  expect(s.result.hands).toEqual(ref.hands);
  expect(s.result.outWith).toEqual(ref.outWith);
  expect(s.result.n).toBe(1);
  expect(s.result.plies).toBe(ref.moves.length);
  const b = s.result.breakdown;
  for (let i = 0; i < 4; i++) expect(b.places[i] + b.chops[i] + b.leftovers[i]).toBe(s.result.units[i]);
  expect(new Set(s.result.finish).size).toBe(4);
  expect(s.result.finish).toHaveLength(4);
  expect(sum(s.result.units)).toBe(0);
  const [seat, move] = ref.moves[ref.moves.length - 1];
  expect(s.last).toMatchObject({ seat, move });
  expect(s.last.finished).toBe(s.result.finish.indexOf(seat) + 1);
  expect(s.result.hands[seat]).toBe(0);
}

describe("every page sees the end of the hand (SV-C-04)", () => {
  it("seated, waiting, reconnected, second-tab and evicted pages all get every hand, the out-with plays and the final play", async () => {
    const [h, g1, g2] = await privateRoom(2);
    h.send({ t: "start" });
    await settle(60);
    const l = await Player.make();
    expect((await l.join(`/v1/tables/rooms/${h.state.code}`)).data).toMatchObject({ seat: -1, waiting: 3 });
    await playOut(h.table, [h, g1, g2]);
    const ref = await inside(h.table, (t: any) => ({ hands: t.table().view().hands as number[], outWith: t.table().view().outWith as number[], moves: t.state!.hand!.moves as [number, number][] }));
    const resume = `/v1/tables/${h.table}/resume`;

    g2.close();
    await settle();
    await skew(h.table, 3_000);
    let from = g2.inbox.length;
    expect((await g2.join(resume)).status).toBe(200);
    const g2First = states(g2, from)[0];

    const tab = new Player(g1.id, g1.key);
    tab.table = h.table;
    expect((await tab.join(resume)).status).toBe(200);
    const tabFirst = states(tab)[0];

    tab.close();
    await settle();
    await evictKeepingClock(h.table);
    from = g1.inbox.length;
    expect((await g1.join(resume)).status).toBe(200);
    const g1First = states(g1, from)[0];

    const hs = await h.latest();
    const ls = await l.latest();
    for (const s of [hs, ls, g2First, tabFirst, g1First]) checkReveal(s, ref);
    expect(g2First.you).toBe(2);
    expect(g2First.seats[2].ready).toBe(false);
    expect(tabFirst.you).toBe(1);
    expect(g1First.you).toBe(1);
    expect(ls.you).toBe(-1);
    expect(ls.waiting).toBe(3);
  });

  it("an aborted hand reveals no hand", async () => {
    const [h, g] = await privateRoom(1);
    h.send({ t: "start" });
    await settle(60);
    const from = [h.inbox.length, g.inbox.length];
    await advance(h.table, CLOCK.handMax + 10);
    for (const [i, p] of [h, g].entries()) {
      const r = firstResults(p, from[i]);
      expect(r.result.aborted).toBe("too_long");
      expect("hands" in r.result).toBe(false);
      expect(r.result.units).toEqual([0, 0, 0, 0]);
      expect(r.hand).toBeNull();
      expect(r.result.outWith ?? [0, 0, 0, 0]).toEqual([0, 0, 0, 0]);
    }
  });
});

describe("SIT DOWN in the waiting room does not skip the results (SV-T-05, B-SV-5)", () => {
  async function seatedBySitDown(): Promise<Player> {
    const host = await Player.make();
    await host.join("/v1/tables/rooms", { room: "beginner" });
    await inside(host.table, (t) => {
      t.state!.seats[0] = emptySeat() as any;
      t.state!.host = null;
    });
    host.send({ t: "again" });
    await settle(60);
    const s = await host.latest();
    expect(s.you).toBe(0);
    expect(s.host).toBe(true);
    expect(s.seats[0].ready).toBe(true);
    return host;
  }

  it("a hand won outright at the deal shows its results", async () => {
    const host = await seatedBySitDown();
    await inside(host.table, (t) => {
      t.makeSeed = seedSearch(1n, outright, (seed) => new Hand(seed, -1));
    });
    host.inbox = [];
    host.send({ t: "start" });
    await settle(60);
    const st = await inside(host.table, (t) => ({ phase: t.state!.phase, n: t.state!.hand!.n }));
    expect(st).toEqual({ phase: "results", n: 1 });
    const results = states(host).filter((m) => m.phase === "results");
    expect(results.length).toBeGreaterThanOrEqual(1);
    expect(results[0].result.instant).not.toBeNull();
    const w = results[0].result.instant.seat;
    for (let i = 0; i < 4; i++) if (i !== w) expect(count(results[0].result.hands[i])).toBe(13);
    const firstDealt = states(host).find((m) => m.phase === "playing" || m.phase === "results")!;
    expect(firstDealt.seats[0].ready).toBe(false);
  });

  it("a hand played out shows its results before the next deal", async () => {
    const host = await seatedBySitDown();
    await plainDeals(host.table);
    host.inbox = [];
    host.send({ t: "start" });
    await settle(60);
    for (let guard = 0; guard < 600 && (await inside(host.table, (t) => t.state!.hands)) < 1; guard++) {
      if (!(await host.act())) await advance(host.table, 1_000);
    }
    const seen = states(host);
    const results = seen.findIndex((m) => m.phase === "results" && m.result?.n === 1);
    const second = seen.findIndex((m) => m.hand?.n === 2);
    expect(results).toBeGreaterThanOrEqual(0);
    expect(second < 0 || results < second).toBe(true);
    expect(seen.find((m) => m.phase === "playing")!.seats[0].ready).toBe(false);
  });
});

describe("a two-player hand's final play reaches every page (SV-T-06)", () => {
  async function duel(auto: boolean) {
    const host = await Player.make();
    await host.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(host.table);
    expect(await refusal(host, { t: "seat", seat: 1, bot: -1 })).toBeNull();
    expect(await refusal(host, { t: "seat", seat: 3, bot: -1 })).toBeNull();
    expect(await refusal(host, { t: "seat", seat: 2, bot: 0 })).toBeNull();
    await inside(host.table, (t) => {
      t.makeSeed = seedSearch(1000n, plain, (seed) => new Hand(seed, -1, 0b0101));
    });
    if (!auto) host.send({ t: "auto", on: false });
    host.send({ t: "start" });
    await settle(60);
    const late = await Player.make();
    expect((await late.join(`/v1/tables/rooms/${host.state.code}`)).data).toMatchObject({ seat: -1, waiting: 1 });
    await playOut(host.table, [host], { idle: auto ? [host] : [] });
    const moves = await inside(host.table, (t) => t.state!.hand!.moves);
    return { host, late, moves };
  }

  it("the results carry the winner's going-out play on the seated and the waiting page", async () => {
    const { host, late, moves } = await duel(false);
    const [seat, move] = moves[moves.length - 1];
    for (const p of [host, late]) {
      const r = firstResults(p);
      expect(r.last).toMatchObject({ seat, move, finished: 1 });
      expect(r.result.finish[0]).toBe(seat);
      expect(r.result.hands[seat]).toBe(0);
      expect(r.result.outWith[seat]).toBe(move);
      expect(r.result.plies).toBe(moves.length);
    }
    const lr = firstResults(late);
    expect(lr.you).toBe(-1);
    expect(lr.waiting).toBe(1);
  });

  it("with auto-finish on, a final play the server made for the idle host is marked auto on both pages", async () => {
    const { host, late } = await duel(true);
    const a = firstResults(host).last;
    expect(firstResults(late).last).toEqual(a);
    expect(a).toMatchObject({ seat: 0, bot: false, auto: true, finished: 1 });
  });
});

describe("no playing state leaks another seat's cards (SV-T-11)", () => {
  it.each([0, 1, 2])("room %i: seated, waiting and seatless pages", async (k) => {
    const [host, guest] = await privateRoom(1);
    await inside(host.table, (t) => {
      t.makeSeed = seedSearch(0x9e3779b97f4a7c15n + BigInt(k * 1000), plain, (seed) => new Hand(seed, -1));
    });
    host.send({ t: "start" });
    await settle(60);
    const code = host.state.code;
    const late = await Player.make();
    expect((await late.join(`/v1/tables/rooms/${code}`)).data.waiting).toBe(2);
    await inside(host.table, (t) => {
      t.state!.seats[2].next = null;
    });
    const late2 = await Player.make();
    expect((await late2.join(`/v1/tables/rooms/${code}`)).data.waiting).toBe(2);
    expect((await late.latest()).waiting).toBe(-1);
    await playOut(host.table, [host, guest]);
    const { seed, starter, seated, rules, moves } = await inside(host.table, (t) => t.state!.hand!);
    const replay = new Hand(BigInt(seed), starter, seated ?? 15, rules);
    const masks = [0, 1, 2, 3].map(() => new Set<number>());
    const note = () => replay.view().hands.forEach((m, s) => masks[s].add(m));
    for (const [seat, move] of moves) {
      note();
      expect(replay.apply(seat, move).ok).toBe(true);
    }
    note();
    replay.free();
    const played = new Set(moves.map((m) => m[1]));
    for (const p of [host, guest, late, late2]) {
      const you = p === host ? 0 : p === guest ? 1 : -1;
      expect(p.log.some((t) => t.includes('"phase":"playing"'))).toBe(true);
      for (const text of p.log) {
        expect(text).not.toContain(seed);
        if (!text.includes('"phase":"playing"')) continue;
        const nums: number[] = [];
        const m = JSON.parse(text, (_k, v) => (typeof v === "number" && nums.push(v), v));
        for (let s = 0; s < 4; s++) {
          if (s === you) continue;
          expect(nums.filter((n) => n >= 32768 && masks[s].has(n) && !played.has(n))).toEqual([]);
        }
        if (you >= 0) expect(nums.some((n) => masks[you].has(n))).toBe(true);
        if (you < 0) {
          expect(m.hand).not.toBeNull();
          expect(m.hand.mine).toBe(0);
          expect(m.hand.mustInclude).toBeNull();
        }
      }
    }
  });
});

describe("a replacement seat during the results (SV-T-12)", () => {
  it("never shows the previous occupant's cards as its own, and gets 13 of its own at the deal", async () => {
    const host = await Player.make();
    await host.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(host.table);
    host.send({ t: "start" });
    await settle(60);
    await playOut(host.table, [host]);
    const x = await Player.make();
    const rx = await x.join(`/v1/tables/rooms/${host.state.code}`);
    expect(rx.status).toBe(200);
    expect(rx.data.seat).toBe(1);
    const s = await x.latest();
    expect(s.phase).toBe("results");
    expect(s.you).toBe(1);
    expect(s.seats[1].ready).toBe(true);
    expect(s.result.hands).toEqual(await inside(host.table, (t: any) => t.table().view().hands));
    host.send({ t: "again" });
    await settle(60);
    for (const m of states(x).filter((m) => m.phase === "results")) expect(m.hand === null || m.hand.mine === 0).toBe(true);
    const first = states(x).find((m) => m.hand?.n === 2 && m.hand.ply === 0)!;
    expect(count(first.hand.mine)).toBe(13);
  });
});

describe("outright wins at the deal (TL-S-16, TL-S-M3)", () => {
  async function duelRoom(stakes: boolean) {
    const host = await Player.make({ aged: true });
    const guest = await Player.make({ aged: true });
    await host.join("/v1/tables/rooms", { room: "beginner" });
    expect((await guest.join(`/v1/tables/rooms/${host.state.code}`)).data.seat).toBe(1);
    expect(await refusal(host, { t: "seat", seat: 2, bot: -1 })).toBeNull();
    expect(await refusal(host, { t: "seat", seat: 3, bot: -1 })).toBeNull();
    if (!stakes) await inside(host.table, (t: any) => { t.env = { ...t.env, TABLE_STAKES: "off" }; });
    expect(await refusal(host, { t: "rules", rules: 87 })).toBeNull();
    const dealt = stakes ? 87 & 31 : 87;
    await inside(host.table, (t) => {
      t.makeSeed = seedSearch(1n, outright, (seed) => new Hand(seed, -1, 0b0011, dealt));
    });
    host.send({ t: "start" });
    await settle(60);
    return { host, guest, end: await host.latest() };
  }

  it("practice: settled by the dealt rules, by cards ±13", async () => {
    const { end } = await duelRoom(false);
    expect(end.phase).toBe("results");
    expect(end.handRules).toBe(87);
    expect(end.result.instant).not.toBeNull();
    const w = end.result.instant.seat;
    expect(end.result.units[w]).toBe(13);
    expect(end.result.units[1 - w]).toBe(-13);
    expect(end.result.units.slice(2)).toEqual([0, 0]);
  });

  it("coins: the payout is forced to by place, ±2 units = ±10 coins", async () => {
    const { host, guest, end } = await duelRoom(true);
    expect(end.phase).toBe("results");
    expect(end.handRules).toBe(23);
    const w = end.result.instant.seat;
    expect(end.result.units[w]).toBe(2);
    expect(end.result.units[1 - w]).toBe(-2);
    expect(end.result.coins[w]).toBe(10);
    expect(end.result.coins[1 - w]).toBe(-10);
    const ids = [host.id, guest.id];
    expect(await coins(ids[w])).toBe(1010);
    expect(await coins(ids[1 - w])).toBe(990);
  });

  it("a later hand won outright reaches every page as results with every 13-card hand and no last move", async () => {
    const [host, guest] = await privateRoom();
    host.send({ t: "start" });
    await settle(60);
    const one = await playOut(host.table, [host, guest]);
    await inside(host.table, (t) => {
      t.makeSeed = seedSearch(5000n, outright, (seed) => new Hand(seed, t.state!.lastWinner, 15, RULES.defaults));
    });
    const from = host.inbox.length;
    guest.send({ t: "again" });
    host.send({ t: "again" });
    for (let i = 0; i < 20 && (await host.latest()).result?.n !== 2; i++) await settle();
    const s = await host.latest();
    const gs = await guest.latest();
    const h = await inside(host.table, (t) => t.state!.hand!);
    expect(h.n).toBe(2);
    expect(h.moves).toEqual([]);
    expect(s.phase).toBe("results");
    expect(s.result.n).toBe(2);
    expect(s.result.plies).toBe(0);
    expect(s.result.instant).not.toBeNull();
    const w = s.result.instant.seat;
    expect(s.result.finish[0]).toBe(w);
    expect(s.result.finish).toHaveLength(4);
    for (let i = 0; i < 4; i++) expect(s.result.units[i]).toBe(i === w ? 6 : -2);
    expect(s.result.breakdown.places).toEqual(s.result.units);
    expect(s.result.breakdown.chops).toEqual([0, 0, 0, 0]);
    expect(s.result.breakdown.leftovers).toEqual([0, 0, 0, 0]);
    expect(s.result.breakdown.doubled).toBe(false);
    for (let i = 0; i < 4; i++) expect(count(s.result.hands[i])).toBe(13);
    expect(s.result.outWith).toEqual([0, 0, 0, 0]);
    expect(s.last).toBeNull();
    expect(s.handRules).toBe(23);
    expect(JSON.stringify(gs.result)).toBe(JSON.stringify(s.result));
    for (const line of s.tally) expect(line.units).toBe(one.result.units[line.seat] + s.result.units[line.seat]);
    expect(states(host, from).some((m) => m.phase === "playing")).toBe(false);
  });
});

describe("the session tally (TL-S-27)", () => {
  it("adds units across hands through a seat removal and a payout change, and sums to zero", async () => {
    const [host, guest] = await privateRoom();
    expect(await refusal(host, { t: "practice", points: 50 })).toBeNull();
    host.send({ t: "start" });
    await settle(60);
    const one = await playOut(host.table, [host, guest]);
    const b3 = one.seats[3].name;
    expect(one.tally).toHaveLength(4);
    for (const line of one.tally) expect(line.units).toBe(one.result.units[line.seat]);
    expect(await refusal(host, { t: "setup" })).toBeNull();
    expect(await refusal(host, { t: "seat", seat: 3, bot: -1 })).toBeNull();
    const rules = RULES.defaults | (2 << RULES.payoutShift);
    expect(await refusal(host, { t: "rules", rules })).toBeNull();
    host.send({ t: "start" });
    await settle(60);
    const two = await playOut(host.table, [host, guest]);
    expect(two.handRules).toBe(RULES.defaults | 64);
    expect(two.result.units[3]).toBe(0);
    expect(two.result.hands[3]).toBe(0);
    expect(two.tally).toHaveLength(4);
    const gone = two.tally.find((l: Msg) => l.name === b3);
    expect(gone.seat).toBe(-1);
    expect(gone.units).toBe(one.result.units[3]);
    for (const line of two.tally) if (line.seat >= 0) expect(line.units).toBe(one.result.units[line.seat] + two.result.units[line.seat]);
    expect(sum(two.tally.map((l: Msg) => l.units))).toBe(0);
    const text = JSON.stringify(two.tally);
    for (const id of [host.id, guest.id]) expect(text).not.toContain(id);
  });
});
