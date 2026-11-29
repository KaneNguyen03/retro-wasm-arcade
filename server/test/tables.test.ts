// Online tables (src/tables/): the Durable Object per table and the lobby,
// driven through the Worker exactly as a page would: join over HTTP, play
// over the WebSocket. docs/online-tables.md describes what is tested here.
import { env, evictDurableObject, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { call, HOUR } from "./helpers";
import { cleanUp, tableAddress } from "../src/index";
import { CLOCK } from "../src/tables/config";
import { Hand } from "../src/tables/rules";
import { advance, coins, inside, NOW, plainDeals, Player, playOut, settle, skew, stubOf } from "./tables-helpers";

/** A private room with this one player, started: three bots. */
async function solo(p: Player, room: string) {
  await p.join("/v1/tables/rooms", { room });
  await plainDeals(p.table);
  p.send({ t: "start" });
  await settle(60);
  expect((await p.latest()).phase).toBe("playing");
}

describe("public tables", () => {
  it("four players quick-join one table; a fifth gets another", async () => {
    const players = await Promise.all([1, 2, 3, 4, 5].map(() => Player.make()));
    const tables = [];
    for (const p of players) {
      const r = await p.join("/v1/tables/quick", { room: "beginner" });
      expect(r.status).toBe(200);
      expect(r.data.socket).toBe(`/v1/tables/${r.data.table}/socket`);
      tables.push(r.data.table);
    }
    expect(new Set(tables.slice(0, 4)).size).toBe(1);
    expect(tables[4]).not.toBe(tables[0]);
    // Seats 0..3, each player told which one is theirs.
    const s = await players[3].latest();
    expect(s.seats.filter((x: any) => x.kind === "human").length).toBe(4);
    expect(s.you).toBe(3);
    expect(s.phase).toBe("waiting");
  });

  it("bots fill the empty seats after the wait, and a hand is dealt", async () => {
    const p = await Player.make();
    await p.join("/v1/tables/quick", { room: "masters" });
    await plainDeals(p.table);
    expect((await p.latest()).phase).toBe("waiting");
    await advance(p.table, CLOCK.publicFill + 1);
    const s = await p.latest();
    expect(s.phase).toBe("playing");
    expect(s.seats.map((x: any) => x.kind).sort()).toEqual(["bot", "bot", "bot", "human"]);
    expect(s.seats.filter((x: any) => x.kind === "bot").map((x: any) => x.name).sort()).toEqual(["BIT", "ECHO", "VOLT"]);
    expect(s.hand.n).toBe(1);
    // 13 cards each, and this player's own 13.
    expect(s.seats.every((x: any) => x.cards === 13 || s.hand.ply > 0)).toBe(true);
    // One player against bots stakes nothing.
    expect(s.stake.mine).toBe(0);
    const end = await playOut(p.table, [p]);
    expect(end.result.finish.length).toBe(4);
    expect(end.result.units.reduce((a: number, b: number) => a + b, 0)).toBe(0);
    expect(end.result.coins).toEqual([null, null, null, null]);
  });

  it("refuses bad joins", async () => {
    const p = await Player.make();
    expect((await call("POST", "/v1/tables/quick", { body: { room: "beginner" }, now: NOW })).status).toBe(401);
    expect((await p.join("/v1/tables/quick", { room: "casino" })).status).toBe(400);
    expect((await p.join("/v1/tables/p-beginner-AAAAAAAAAA/resume")).status).toBe(404);
  });
});

describe("playing", () => {
  it("illegal moves are refused and change nothing", async () => {
    const p = await Player.make();
    await solo(p, "standard");
    // Wait for this player's turn (bots move on the clock).
    for (let i = 0; i < 20 && (await p.latest()).hand.turn !== p.state.you; i++) await advance(p.table, 1_000);
    const s = await p.latest();
    expect(s.hand.turn).toBe(s.you);
    const before = await inside(p.table, (t) => JSON.stringify(t.state!.hand!.moves));
    const mine = BigInt(s.hand.mine);
    const notMine = Number(((1n << 52n) - 1n) & ~mine & -(((1n << 52n) - 1n) & ~mine));
    const tries: [unknown, string][] = [
      [{ t: "play", cards: notMine, ply: s.hand.ply }, "not_in_hand"],
      [{ t: "play", cards: Number(mine), ply: s.hand.ply }, "not_a_combination"],
      [{ t: "play", cards: Number(mine & -mine), ply: s.hand.ply + 5 }, "stale"],
      [{ t: "play", cards: "lots", ply: s.hand.ply }, "bad_input"],
      [{ t: "play", cards: 2 ** 60, ply: s.hand.ply }, "bad_input"],
    ];
    if (s.hand.trick === null) tries.push([{ t: "pass", ply: s.hand.ply }, "cannot_pass_lead"]);
    for (const [msg, reason] of tries) {
      p.inbox = [];
      p.send(msg);
      await settle();
      expect(p.inbox.find((m) => m.t === "refused")?.reason).toBe(reason);
    }
    expect(await inside(p.table, (t) => JSON.stringify(t.state!.hand!.moves))).toBe(before);
    // A new 10-second window, so the refusals above do not close the socket.
    await skew(p.table, 10_000);
    p.inbox = [];
    p.ws!.send("{not json");
    p.send({ t: "nonsense" });
    await settle();
    expect(p.inbox.map((m) => m.code)).toEqual(["bad_message", "unknown_message"]);
  });

  it("a player who does not act is timed out: a bot plays for them, then they are away", async () => {
    const p = await Player.make();
    await solo(p, "beginner");
    let timeouts = 0;
    for (let i = 0; i < 200 && timeouts < 2; i++) {
      const s = await p.latest();
      if (s.phase !== "playing") break;
      if (s.hand.turn === s.you) {
        const ply = s.hand.ply;
        await advance(p.table, CLOCK.turn - 2_000);
        expect((await p.latest()).hand.ply).toBe(ply); // not yet
        await advance(p.table, 2_001);
        const after = await p.latest();
        // The move at that ply was made for this player (bots may have played on since).
        expect(after.hand ? after.hand.history[ply][0] : s.you).toBe(s.you);
        timeouts += 1;
      } else {
        await advance(p.table, 1_000);
      }
    }
    if (timeouts === 2) {
      const s = await p.latest();
      expect(s.seats[s.you].away).toBe(true);
      // Acting again brings the seat back.
      for (let i = 0; i < 50 && (await p.latest()).phase === "playing" && p.state.hand.turn !== p.state.you; i++) await advance(p.table, 1_000);
      if (p.state.phase === "playing") {
        await p.act();
        expect((await p.latest()).seats[p.state.you].away).toBe(false);
      }
    }
  });

  it("a client never sees another player's hand, or the seed", async () => {
    const [a, b] = [await Player.make(), await Player.make()];
    await a.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(a.table);
    const code = a.state.code;
    await b.join(`/v1/tables/rooms/${code}`);
    a.send({ t: "start" });
    await settle();
    const hands = await inside(a.table, (t) => ({ seed: t.state!.hand!.seed, view: (t as any).table().view() }));
    await playOut(a.table, [a, b]);
    const youA = a.state.you;
    const youB = b.state.you;
    for (const [p, you] of [
      [a, youA],
      [b, youB],
    ] as const) {
      // (The cards played are public: a seat that went out has played its
      // whole hand, so "played" may equal it.)
      // Everything sent while the hand was in play. Once it is over, the
      // results show every seat's cards left (checked below).
      const during = p.log.filter((m) => !m.includes('"phase":"results"'));
      const all = during.join("\n").replace(/"played":\d+/g, "");
      expect(p.log.join("\n")).not.toContain(hands.seed);
      expect(all).not.toContain('"hands"');
      for (let seat = 0; seat < 4; seat++) {
        if (seat !== you) expect(all).not.toContain(String(hands.view.hands[seat]));
      }
      expect(all).toContain(String(hands.view.hands[you]));
    }
    // The end-of-hand reveal: every seat's cards left, exactly the table's.
    const end = await inside(a.table, (t) => (t as any).table().view());
    const results = (await a.latest()).result;
    expect(results.hands).toEqual(end.hands);
    expect(results.breakdown.places.map((x: number, i: number) => x + results.breakdown.chops[i] + results.breakdown.leftovers[i])).toEqual(results.units);
  });
});

describe("private rooms", () => {
  it("a code and a link to share; friends join by code; the host starts; bots fill", async () => {
    const [host, friend, stranger] = [await Player.make(), await Player.make(), await Player.make()];
    const r = await host.join("/v1/tables/rooms", { room: "standard" });
    expect(r.status).toBe(200);
    await plainDeals(host.table);
    expect(r.data.code).toMatch(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/);
    expect(r.data.link).toBe(`https://arcade.tropicalphim.com/?room=${r.data.code}`);
    expect((await friend.join(`/v1/tables/rooms/${r.data.code.toLowerCase()}`)).status).toBe(200);
    expect(friend.table).toBe(host.table);
    expect((await stranger.join("/v1/tables/rooms/ZZZZZZZZ")).status).toBe(404);
    // Only the host may start.
    friend.send({ t: "start" });
    await settle();
    expect(friend.inbox.find((m) => m.t === "refused")?.reason).toBe("not_host");
    expect((await host.latest()).host).toBe(true);
    host.send({ t: "start" });
    const s = await host.latest();
    expect(s.phase).toBe("playing");
    expect(s.seats.filter((x: any) => x.kind === "bot").length).toBe(2);
  });

  it("a room is full at four players", async () => {
    const ps = await Promise.all([1, 2, 3, 4, 5].map(() => Player.make()));
    await ps[0].join("/v1/tables/rooms", { room: "beginner" });
    const code = ps[0].state.code;
    for (const p of ps.slice(1, 4)) expect((await p.join(`/v1/tables/rooms/${code}`)).status).toBe(200);
    const r = await ps[4].join(`/v1/tables/rooms/${code}`);
    expect(r.status).toBe(409);
    expect(r.data.error).toBe("table_full");
  });

  it("a player who joins mid-hand takes a bot's seat when the hand ends", async () => {
    const [host, late] = [await Player.make(), await Player.make()];
    await host.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(host.table);
    host.send({ t: "start" });
    await settle();
    expect((await host.latest()).phase).toBe("playing");
    await late.join(`/v1/tables/rooms/${host.state.code}`);
    const s = await late.latest();
    expect(s.you).toBe(-1);
    expect(s.waiting).toBeGreaterThanOrEqual(0);
    expect(s.hand.mine).toBe(0);
    const seat = s.waiting;
    await playOut(host.table, [host]);
    await advance(host.table, CLOCK.resultsPrivate + 1);
    const next = await late.latest();
    expect(next.phase).toBe("playing");
    expect(next.you).toBe(seat);
    expect(next.seats[seat].kind).toBe("human");
    expect(next.hand.n).toBe(2);
    expect(BigInt(next.hand.mine)).not.toBe(0n);
  });
});

describe("reconnect", () => {
  it("closing the tab keeps the seat; coming back returns to the same table and hand", async () => {
    const p = await Player.make();
    await solo(p, "beginner");
    const before = await p.latest();
    p.close();
    await settle();
    const offline = await inside(p.table, (t) => t.state!.seats[before.you]);
    expect(offline.kind).toBe("human");
    expect(offline.offlineSince).not.toBeNull();
    // Bots play for the seat while away, quickly.
    await advance(p.table, CLOCK.away + 1);
    // The object may even be evicted from memory meanwhile (hibernation).
    await evictDurableObject(stubOf(p.table));
    const r = await p.join(`/v1/tables/${p.table}/resume`);
    expect(r.status).toBe(200);
    const after = await p.latest();
    expect(after.table).toBe(before.table);
    expect(after.you).toBe(before.you);
    expect(after.hand.n).toBe(before.hand.n);
    expect(after.seats[after.you].connected).toBe(true);
    // Its cards are its own, less what was played for it.
    expect(BigInt(after.hand.mine) & ~BigInt(before.hand.mine)).toBe(0n);
    // And the hand goes on to its end after the eviction.
    const end = await playOut(p.table, [p]);
    expect(end.result.finish.length).toBe(4);
  });

  it("a second tab replaces the first", async () => {
    const p = await Player.make();
    await p.join("/v1/tables/quick", { room: "standard" });
    const first = p.ws!;
    let closed = 0;
    first.addEventListener("close", (e) => (closed = e.code));
    await p.join(`/v1/tables/${p.table}/resume`);
    await settle();
    expect(closed).toBe(4001);
  });

  it("a seat held longer than the hold is given up between hands", async () => {
    const [a, b] = [await Player.make(), await Player.make()];
    await a.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(a.table);
    await b.join(`/v1/tables/rooms/${a.state.code}`);
    a.send({ t: "start" });
    await settle();
    const seatB = (await b.latest()).you;
    b.close();
    await settle();
    await advance(a.table, CLOCK.seatHold + 1);
    await playOut(a.table, [a]);
    await advance(a.table, CLOCK.resultsPrivate + 1);
    const s = await a.latest();
    // A private room keeps its host's setup: the seat is left empty, not filled with a bot.
    expect(s.seats[seatB].kind).toBe("empty");
    expect((await b.join(`/v1/tables/${a.table}/resume`)).status).toBe(404);
  });

  it("tickets are single-use", async () => {
    const p = await Player.make();
    const r = await call("POST", "/v1/tables/quick", { key: p.key, body: { room: "beginner" }, now: NOW });
    p.table = r.data.table;
    await p.connect(r.data.ticket);
    await expect(p.connect(r.data.ticket)).rejects.toThrow(/403/);
    await expect(p.connect("x".repeat(32))).rejects.toThrow(/403/);
  });
});

describe("coins at tables", () => {
  async function twoStaked(room = "beginner") {
    const [a, b] = [await Player.make({ aged: true }), await Player.make({ aged: true })];
    await a.join("/v1/tables/rooms", { room });
    await plainDeals(a.table);
    await b.join(`/v1/tables/rooms/${a.state.code}`);
    a.send({ t: "start" });
    await settle(60);
    return [a, b];
  }

  it("stakes are held at the deal and settled zero-sum at the end", async () => {
    const [a, b] = await twoStaked();
    const s = await a.latest();
    expect(s.stake).toMatchObject({ unit: 5, hold: 50, mine: 50 });
    expect(await coins(a.id)).toBe(950);
    expect(await coins(b.id)).toBe(950);
    const ref = await inside(a.table, (t) => t.state!.hand!.ref!);
    const held = await env.DB.prepare("SELECT COUNT(*) AS n FROM coin_holds WHERE ref = ?").bind(ref).first<{ n: number }>();
    expect(held!.n).toBe(2);
    const end = await playOut(a.table, [a, b]);
    const ca = await coins(a.id);
    const cb = await coins(b.id);
    expect(ca + cb).toBe(2000);
    expect(end.result.coins[end.you]).toBe(ca - 1000);
    const hand = await env.DB.prepare("SELECT settles, outcome FROM coin_hands WHERE ref = ?").bind(ref).first<{ settles: number; outcome: string }>();
    expect(hand).toEqual({ settles: 1, outcome: "settled" });
    // The direction of coins agrees with the rules' units.
    const units = end.result.units;
    if (units[a.state.you] > units[b.state.you]) expect(ca).toBeGreaterThanOrEqual(1000);
  });

  it("an aborted hand gives every stake back", async () => {
    const [a, b] = await twoStaked("standard");
    expect(await coins(a.id)).toBe(900);
    await advance(a.table, CLOCK.handMax + 10);
    const s = await a.latest();
    expect(s.phase).toBe("results");
    expect(s.result.aborted).toBe("too_long");
    expect(await coins(a.id)).toBe(1000);
    expect(await coins(b.id)).toBe(1000);
  });

  it("an eviction while stakes were being held refunds them; settling is never done twice", async () => {
    const [a, b] = await twoStaked();
    // Pretend the object stopped between "holding" and "held".
    await inside(a.table, async (t) => {
      t.state!.hand!.escrow = "holding";
      await (t as any).ctx.storage.put("state", t.state);
    });
    await evictDurableObject(stubOf(a.table));
    await advance(a.table, 0);
    expect(await coins(a.id)).toBe(1000);
    expect(await coins(b.id)).toBe(1000);
    const h = await inside(a.table, (t) => t.state!.hand!);
    expect(h.escrow).toBe("refunded");
    expect(h.staked).toEqual([]);
    // The hand plays on without stakes.
    const end = await playOut(a.table, [a, b]);
    expect(end.result.coins).toEqual([null, null, null, null]);
    expect(await coins(a.id)).toBe(1000);
  });

  it("new accounts and accounts at the daily loss cap sit without a stake", async () => {
    const [a, b, c] = [await Player.make({ aged: true }), await Player.make(), await Player.make({ aged: true })];
    await env.DB.prepare("UPDATE accounts SET coin_day = ?, coin_day_loss = 1990 WHERE id = ?")
      .bind(Math.floor((Date.now() + 7 * 3600_000) / 86_400_000), c.id)
      .run();
    await a.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(a.table);
    await b.join(`/v1/tables/rooms/${a.state.code}`);
    await c.join(`/v1/tables/rooms/${a.state.code}`);
    a.send({ t: "start" });
    await settle(60);
    expect((await b.latest()).stake).toMatchObject({ mine: 0, reason: "new_account" });
    expect((await c.latest()).stake).toMatchObject({ mine: 0, reason: "loss_cap" });
    // Only one could stake: no coins at this hand.
    expect((await a.latest()).stake.mine).toBe(0);
    expect(await coins(a.id)).toBe(1000);
  });
});

describe("four players with stakes", () => {
  it("a whole hand of four people at a public table: every stake held, settled zero-sum", async () => {
    const ps = await Promise.all([1, 2, 3, 4].map(() => Player.make({ aged: true })));
    // A lobby that has forgotten the other tests' tables.
    const lobby: DurableObjectStub = (env as any).LOBBY.get((env as any).LOBBY.idFromName("lobby"));
    const forget = async (l: any) => {
      await l.ctx.storage.deleteAll();
      l.rooms = null;
    };
    await (runInDurableObject as any)(lobby, forget);
    for (const p of ps) expect((await p.join("/v1/tables/quick", { room: "standard" })).status).toBe(200);
    const table = ps[0].table;
    expect(ps.every((p) => p.table === table)).toBe(true);
    await plainDeals(table);
    await advance(table, CLOCK.publicFill + 1);
    const s = await ps[0].latest();
    expect(s.phase).toBe("playing");
    expect(s.seats.every((x: any) => x.kind === "human" && x.staked)).toBe(true);
    for (const p of ps) expect(await coins(p.id)).toBe(900);
    const end = await playOut(table, ps);
    const after = await Promise.all(ps.map((p) => coins(p.id)));
    expect(after.reduce((a, b) => a + b, 0)).toBe(4000);
    for (const p of ps) {
      const seat = (await p.latest()).you;
      expect(end.result.coins[seat]).toBe((await coins(p.id)) - 1000);
    }
  });
});

describe("between hands", () => {
  it("play again: when everyone at the table presses it, the next hand deals at once, same seats", async () => {
    const [a, b] = [await Player.make(), await Player.make()];
    await a.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(a.table);
    await b.join(`/v1/tables/rooms/${a.state.code}`);
    a.send({ t: "start" });
    await settle();
    const seats = (await a.latest()).seats.map((x: any) => x.name);
    const end = await playOut(a.table, [a, b]);
    expect(end.result.finish.length).toBe(4);
    a.send({ t: "again" });
    await settle();
    expect((await a.latest()).phase).toBe("results");
    expect(a.state.seats[a.state.you].ready).toBe(true);
    b.send({ t: "again" });
    const next = await b.latest();
    expect(next.phase).toBe("playing");
    expect(next.hand.n).toBe(2);
    expect(next.seats.map((x: any) => x.name)).toEqual(seats);
  });

  it("one missed hand keeps the seat, two give it up; play again sits them back (Poker bug 3)", async () => {
    const [a, b] = [await Player.make(), await Player.make()];
    await a.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(a.table);
    await b.join(`/v1/tables/rooms/${a.state.code}`);
    a.send({ t: "start" });
    await settle();
    // b's turns time out and b does not press PLAY AGAIN: still seated.
    await playOut(a.table, [a], { idle: [b] });
    a.send({ t: "again" });
    await advance(a.table, CLOCK.resultsPrivate + 1);
    expect((await b.latest()).you).toBeGreaterThanOrEqual(0);
    // A second hand in a row without a move of their own: the seat goes.
    await playOut(a.table, [a], { idle: [b] });
    a.send({ t: "again" });
    await advance(a.table, CLOCK.resultsPrivate + 1);
    expect((await b.latest()).you).toBe(-1);
    // Play again: b sits down (at a free seat) for the next hand.
    await playOut(a.table, [a]);
    b.send({ t: "again" });
    await settle();
    expect((await b.latest()).you).toBeGreaterThanOrEqual(0);
  });

  it("a room where everyone lost their seat: play again sits one, who becomes the host and can START (Poker bug 3)", async () => {
    const [a, b] = [await Player.make(), await Player.make()];
    await a.join("/v1/tables/rooms", { room: "beginner" });
    await b.join(`/v1/tables/rooms/${a.state.code}`);
    // As after both missed their hands: every seat empty, no host, sockets still open.
    await inside(a.table, (t) => {
      const st = t.state!;
      st.seats = st.seats.map((x) => ({ ...x, kind: "empty", account: null, name: "" }) as any);
      st.host = null;
    });
    a.send({ t: "again" });
    await settle();
    const s = await a.latest();
    expect(s.you).toBeGreaterThanOrEqual(0);
    expect(s.host).toBe(true);
  });

  it("a player who loses the seat for idling leaves the room in hand: the other is host, the first sits again (Poker bug 3)", async () => {
    const [a, b] = [await Player.make(), await Player.make()];
    await a.join("/v1/tables/rooms", { room: "beginner", game: "poker", seats: 2 });
    await b.join(`/v1/tables/rooms/${a.state.code}`);
    a.send({ t: "start" });
    await settle(60);
    // Hands with nobody moving (a walk for the big blind does not count):
    // a player who misses two hands in a row loses the seat.
    let gone: Player | null = null;
    for (let hand = 0; hand < 8 && !gone; hand++) {
      for (let i = 0; i < 200 && (await a.latest()).phase === "playing"; i++) await advance(a.table, 2_000);
      await advance(a.table, CLOCK.resultsPrivate + 1);
      for (const p of [a, b]) if ((await p.latest()).you === -1) gone = p;
    }
    expect(gone).not.toBeNull();
    const kept = gone === a ? b : a;
    // The one still seated holds the room (host), which waits; nobody is
    // stranded: the other sits again with PLAY AGAIN (SIT DOWN on the page).
    let s = await kept.latest();
    expect(s.you).toBeGreaterThanOrEqual(0);
    expect(s.host).toBe(true);
    expect(s.phase).toBe("waiting");
    gone!.send({ t: "again" });
    await settle();
    expect((await gone!.latest()).you).toBeGreaterThanOrEqual(0);
    kept.send({ t: "start" });
    await settle(60);
    s = await kept.latest();
    expect(s.phase).toBe("playing");
  });
});

describe("reactions", () => {
  it("preset reactions reach everyone, by number only, one per 2.5 s", async () => {
    const [a, b] = [await Player.make(), await Player.make()];
    await a.join("/v1/tables/rooms", { room: "beginner" });
    await b.join(`/v1/tables/rooms/${a.state.code}`);
    a.send({ t: "react", id: 3 });
    await settle();
    expect(b.inbox.find((m) => m.t === "react")).toEqual({ t: "react", seat: a.state.you, id: 3 });
    a.inbox = [];
    a.send({ t: "react", id: 4 });
    a.send({ t: "react", id: 99 });
    a.send({ t: "react", id: "hello" });
    await settle();
    expect(a.inbox.filter((m) => m.t === "refused").map((m) => m.reason)).toEqual(["too_soon", "bad_reaction", "bad_reaction"]);
  });
});

describe("practice tables", () => {
  it("with TABLE_STAKES off, no coins are held or moved, even for players who could stake", async () => {
    const [a, b] = [await Player.make({ aged: true }), await Player.make({ aged: true })];
    await a.join("/v1/tables/rooms", { room: "masters" });
    await plainDeals(a.table);
    await inside(a.table, (t: any) => {
      t.env = { ...t.env, TABLE_STAKES: "off" };
    });
    await b.join(`/v1/tables/rooms/${a.state.code}`);
    a.send({ t: "start" });
    await settle();
    expect((await a.latest()).stake).toMatchObject({ on: false, mine: 0 });
    const end = await playOut(a.table, [a, b]);
    expect(end.result.coins).toEqual([null, null, null, null]);
    expect(await coins(a.id)).toBe(1000);
    expect(await coins(b.id)).toBe(1000);
  });
});

describe("room codes", () => {
  it("wrong codes are limited per address; past the limit every code is refused", async () => {
    const [host, guesser] = [await Player.make(), await Player.make()];
    await host.join("/v1/tables/rooms", { room: "beginner" });
    const code = host.state.code;
    const ip = "203.0.113.77";
    const tryCode = (c: string) => call("POST", `/v1/tables/rooms/${c}`, { key: guesser.key, body: {}, now: NOW, ip });
    for (let i = 0; i < 20; i++) expect((await tryCode(`ZZZZZZ${"23456789ABCDEFGHJKMNPQRSTUVWXYZ"[i]}2`)).status).toBe(404);
    expect((await tryCode("ZZZZZZZZ")).status).toBe(429);
    // Even the right code, from that address, this hour.
    expect((await tryCode(code)).status).toBe(429);
    expect((await call("POST", `/v1/tables/rooms/${code}`, { key: guesser.key, body: {}, now: NOW })).status).toBe(200);
  });
});

// --- The security check of the PoC: M1, M2, L1, L2 -----------------------------

/** Counts the table's storage writes (puts and alarms) while `f` runs. */
async function writes(table: string, f: () => Promise<void>): Promise<number> {
  let n = 0;
  await inside(table, (t: any) => {
    const st = t.ctx.storage;
    if (!st.__counting) {
      const put = st.put.bind(st);
      const setAlarm = st.setAlarm.bind(st);
      st.put = (...args: unknown[]) => {
        st.__n = (st.__n ?? 0) + 1;
        st.__puts = (st.__puts ?? 0) + 1;
        return put(...args);
      };
      st.setAlarm = (...args: unknown[]) => {
        st.__n = (st.__n ?? 0) + 1;
        st.__alarms = (st.__alarms ?? 0) + 1;
        return setAlarm(...args);
      };
      st.__counting = true;
    }
    st.__n = 0;
  });
  await f();
  await settle(60);
  await inside(table, (t: any) => {
    n = t.ctx.storage.__n ?? 0;
    t.ctx.storage.__puts = 0;
    t.ctx.storage.__alarms = 0;
  });
  return n;
}

describe("storage writes and message limits (M1)", () => {
  it("messages that change nothing write nothing: a second play again, a start that is not due", async () => {
    const [a, b] = [await Player.make(), await Player.make()];
    await a.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(a.table);
    await b.join(`/v1/tables/rooms/${a.state.code}`);
    a.send({ t: "start" });
    await settle();
    await playOut(a.table, [a, b]);
    a.send({ t: "again" });
    await settle();
    a.inbox = [];
    const n1 = await writes(a.table, async () => {
      for (let i = 0; i < 4; i++) a.send({ t: "again" });
    });
    await skew(a.table, 10_000);
    const n2 = await writes(a.table, async () => {
      for (let i = 0; i < 4; i++) a.send({ t: "start" });
    });
    expect([n1, n2]).toEqual([0, 0]);
    expect(a.inbox.filter((m) => m.t === "refused").length).toBe(8);
  });

  it("a socket sending more than 12 messages in 10 seconds is closed", async () => {
    const p = await Player.make();
    await p.join("/v1/tables/rooms", { room: "beginner" });
    for (let i = 0; i < 13; i++) p.ws!.send(JSON.stringify({ t: "ping", n: i }));
    await settle(60);
    expect(p.closedWith).toBe(4008);
  });

  it("a socket refused more than 5 times in 10 seconds is closed", async () => {
    const p = await Player.make();
    await p.join("/v1/tables/rooms", { room: "beginner" });
    for (let i = 0; i < 6; i++) p.ws!.send(JSON.stringify({ t: "play", cards: 1, ply: 0 }));
    await settle(60);
    expect(p.closedWith).toBe(4008);
  });

  it("past 30 actions a minute, a table answers busy whatever the sockets", async () => {
    const [a, b] = [await Player.make(), await Player.make()];
    await a.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(a.table);
    await b.join(`/v1/tables/rooms/${a.state.code}`);
    a.send({ t: "start" });
    await settle();
    await playOut(a.table, [a, b]);
    await inside(a.table, (t: any) => {
      t.actions = { minute: Math.floor(t.now() / 60_000), n: 30 };
    });
    a.inbox = [];
    a.send({ t: "again" });
    await settle();
    expect(a.inbox.find((m) => m.t === "refused")?.reason).toBe("busy");
    expect(await inside(a.table, (t) => t.state!.seats.some((x) => x.ready))).toBe(false);
  });
});

describe("tables per account, idle seats and idle tables (M2)", () => {
  it("one account sits at two tables at most, and hosts two private rooms at most", async () => {
    const p = await Player.make();
    const others = [await Player.make(), await Player.make()];
    expect((await p.join("/v1/tables/rooms", { room: "beginner" })).status).toBe(200);
    expect((await p.join("/v1/tables/rooms", { room: "beginner" })).status).toBe(200);
    const third = await p.join("/v1/tables/rooms", { room: "beginner" });
    expect(third.status).toBe(409);
    expect(third.data.error).toBe("too_many_rooms");
    await others[0].join("/v1/tables/rooms", { room: "standard" });
    const r = await p.join(`/v1/tables/rooms/${others[0].state.code}`);
    expect(r.status).toBe(409);
    expect(r.data.error).toBe("too_many_tables");
  });

  it("a player who presses play again but never moves gives up the seat after two hands", async () => {
    const [a, idler] = [await Player.make(), await Player.make()];
    await a.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(a.table);
    await idler.join(`/v1/tables/rooms/${a.state.code}`);
    const seat = idler.state.you;
    a.send({ t: "start" });
    await settle();
    for (let hand = 1; hand <= 2; hand++) {
      await playOut(a.table, [a], { idle: [idler] });
      idler.send({ t: "again" });
      a.send({ t: "again" });
      await settle();
      if (hand === 1) expect((await a.latest()).seats[seat].kind).toBe("human");
    }
    const s = await a.latest();
    expect(s.seats[seat].kind).not.toBe("human");
    expect((await idler.latest()).you).toBe(-1);
  });

  it("a table with nobody seated closes after the idle time, sockets and all", async () => {
    const p = await Player.make();
    await p.join("/v1/tables/rooms", { room: "beginner" });
    const table = p.table;
    p.send({ t: "leave" });
    await settle();
    // Someone still watching does not keep it open.
    const w = await Player.make();
    const r = await call("POST", `/v1/tables/rooms/${table.slice(2)}`, { key: w.key, body: {}, now: NOW });
    expect(r.status).toBe(200);
    w.table = table;
    await w.connect(r.data.ticket);
    w.send({ t: "leave" });
    await settle();
    await advance(table, CLOCK.idleClose + 1);
    expect(await inside(table, (t) => t.state)).toBeNull();
    expect((await w.join(`/v1/tables/${table}/resume`)).status).toBe(404);
  });
});

describe("revoked keys (L1)", () => {
  it("a player whose device key is revoked is closed out at the next deal, and cannot open a socket", async () => {
    const [a, b] = [await Player.make(), await Player.make()];
    await a.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(a.table);
    await b.join(`/v1/tables/rooms/${a.state.code}`);
    const seatB = b.state.you;
    // b's ticket for a second tab, then b's keys are revoked.
    const t2 = await call("POST", `/v1/tables/${a.table}/resume`, { key: b.key, body: {}, now: NOW });
    await env.DB.prepare("DELETE FROM device_keys WHERE account_id = ?").bind(b.id).run();
    const tab = new Player(b.id, b.key);
    tab.table = a.table;
    await expect(tab.connect(t2.data.ticket)).rejects.toThrow(/401/);
    a.send({ t: "start" });
    await settle(60);
    expect(b.closedWith).toBe(4003);
    const s = await a.latest();
    // Private room: the freed seat stays empty (no bot fills it at the deal).
    expect(s.seats[seatB].kind).toBe("empty");
  });
});

describe("squatting and removing (L2)", () => {
  it("a seat taken by a join whose socket never opens is free again after a minute", async () => {
    const [host, squat1, squat2, squat3, friend] = await Promise.all([1, 2, 3, 4, 5].map(() => Player.make()));
    await host.join("/v1/tables/rooms", { room: "beginner" });
    const code = host.state.code;
    for (const sq of [squat1, squat2, squat3]) {
      expect((await call("POST", `/v1/tables/rooms/${code}`, { key: sq.key, body: {}, now: NOW })).status).toBe(200);
    }
    expect((await friend.join(`/v1/tables/rooms/${code}`)).status).toBe(409);
    await skew(host.table, CLOCK.ticket + 1);
    expect((await friend.join(`/v1/tables/rooms/${code}`)).status).toBe(200);
  });

  it("the host removes a player between hands; they cannot come back", async () => {
    const [host, guest, other] = [await Player.make(), await Player.make(), await Player.make()];
    await host.join("/v1/tables/rooms", { room: "beginner" });
    await guest.join(`/v1/tables/rooms/${host.state.code}`);
    const seat = guest.state.you;
    other.inbox = [];
    // Only the host may remove, and not themselves.
    guest.send({ t: "kick", seat: host.state.you });
    await settle();
    expect(guest.inbox.find((m) => m.t === "refused")?.reason).toBe("not_host");
    host.send({ t: "kick", seat: host.state.you });
    await settle();
    expect(host.inbox.find((m) => m.t === "refused")?.reason).toBe("bad_seat");
    host.send({ t: "kick", seat });
    await settle(60);
    expect(guest.closedWith).toBe(4004);
    expect((await host.latest()).seats[seat].kind).toBe("empty");
    const again = await guest.join(`/v1/tables/rooms/${host.state.code}`);
    expect(again.status).toBe(403);
    expect(again.data.error).toBe("removed");
  });
});

// --- PR #13 reviews: the code review's 1-7 and the security review's H1, M1, M2 ------

describe("review fixes", () => {
  it("a seat that went away starts the next hand with a real turn", async () => {
    const [a, b] = [await Player.make(), await Player.make()];
    await a.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(a.table);
    await b.join(`/v1/tables/rooms/${a.state.code}`);
    a.send({ t: "start" });
    await settle();
    await inside(a.table, (t) => {
      t.state!.seats[b.state.you].timeouts = 2;
    });
    expect((await a.latest()).seats[b.state.you].away).toBe(false); // not sent yet
    await playOut(a.table, [a, b]);
    a.send({ t: "again" });
    b.send({ t: "again" });
    await settle();
    const s = await b.latest();
    expect(s.hand.n).toBe(2);
    expect(s.seats[s.you].away).toBe(false);
    expect(await inside(a.table, (t) => t.state!.seats[s.you].timeouts)).toBe(0);
  });

  it("a friend who joins during the results is dealt into the next hand without pressing anything", async () => {
    const [a, friend] = [await Player.make(), await Player.make()];
    await a.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(a.table);
    a.send({ t: "start" });
    await settle();
    await playOut(a.table, [a]);
    await friend.join(`/v1/tables/rooms/${a.state.code}`);
    const seat = friend.state.you;
    expect(seat).toBeGreaterThanOrEqual(0);
    a.send({ t: "again" });
    await settle();
    const s = await friend.latest();
    expect(s.phase).toBe("playing");
    expect(s.you).toBe(seat);
  });

  it("a public table where everyone went offline still frees the seats and closes", async () => {
    const p = await Player.make();
    await p.join("/v1/tables/quick", { room: "masters" });
    const table = p.table;
    p.close();
    await settle();
    await advance(table, CLOCK.publicFill + 1);
    expect((await inside(table, (t) => t.state!.phase))).toBe("waiting");
    // The alarm is still set after the fill time passed with nobody here.
    expect(await inside(table, (t: any) => t.ctx.storage.getAlarm())).not.toBeNull();
    await advance(table, CLOCK.seatHold + 1);
    expect(await inside(table, (t) => t.state!.seats.some((x) => x.kind === "human"))).toBe(false);
    await advance(table, CLOCK.idleClose + 1);
    expect(await inside(table, (t) => t.state)).toBeNull();
  });

  it("stakes left holding (D1 failed mid-way) are refunded when the hand ends", async () => {
    const [a, b] = [await Player.make({ aged: true }), await Player.make({ aged: true })];
    await a.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(a.table);
    await b.join(`/v1/tables/rooms/${a.state.code}`);
    a.send({ t: "start" });
    await settle(60);
    expect(await coins(a.id)).toBe(950);
    await inside(a.table, (t) => {
      t.state!.hand!.escrow = "holding";
    });
    const end = await playOut(a.table, [a, b]);
    expect(end.result.coins).toEqual([null, null, null, null]);
    expect(await coins(a.id)).toBe(1000);
    expect(await coins(b.id)).toBe(1000);
  });

  it("the host badge moves at once when the host leaves mid-hand", async () => {
    const [host, b] = [await Player.make(), await Player.make()];
    await host.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(host.table);
    await b.join(`/v1/tables/rooms/${host.state.code}`);
    host.send({ t: "start" });
    await settle();
    host.send({ t: "leave" });
    await settle();
    expect((await b.latest()).host).toBe(true);
  });

  it("an outright win at the deal counts nobody as idle", async () => {
    const [a, b] = [await Player.make(), await Player.make()];
    await a.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(a.table);
    await b.join(`/v1/tables/rooms/${a.state.code}`);
    await inside(a.table, (t) => {
      let next = 1n;
      t.makeSeed = () => {
        for (;;) {
          const seed = next++;
          const h = new Hand(seed, -1);
          const over = h.view().over;
          h.free();
          if (over) return seed;
        }
      };
    });
    a.send({ t: "start" });
    await settle();
    expect((await a.latest()).phase).toBe("results");
    expect(await inside(a.table, (t) => t.state!.seats.filter((x) => x.kind === "human").every((x) => x.acted))).toBe(true);
  });

  it("quick join keeps joins from one address a moment apart at different tables (H1)", async () => {
    const lobby: DurableObjectStub = (env as any).LOBBY.get((env as any).LOBBY.idFromName("lobby"));
    await (runInDurableObject as any)(lobby, async (l: any) => {
      await l.ctx.storage.deleteAll();
      l.rooms = null;
      l.live = null;
    });
    const [m, p1, p2] = [await Player.make(), await Player.make(), await Player.make()];
    const ip = "203.0.113.200";
    const join = async (p: Player) => {
      const r = await call("POST", "/v1/tables/quick", { key: p.key, body: { room: "standard" }, now: NOW, ip });
      expect(r.status).toBe(200);
      return r.data.table;
    };
    const tables = [await join(m), await join(p1), await join(p2)];
    expect(new Set(tables).size).toBe(3);
  });

  it("a seat taken from the waiting list keeps the key hash: revoking the key unseats it (security M1)", async () => {
    const [host, late] = [await Player.make(), await Player.make()];
    await host.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(host.table);
    host.send({ t: "start" });
    await settle();
    await late.join(`/v1/tables/rooms/${host.state.code}`);
    await playOut(host.table, [host]);
    host.send({ t: "again" });
    await settle();
    const seat = (await late.latest()).you;
    expect(seat).toBeGreaterThanOrEqual(0);
    expect(await inside(host.table, (t) => t.state!.seats[seat].keyHash)).toMatch(/^[0-9a-f]{64}$/);
    await env.DB.prepare("DELETE FROM device_keys WHERE account_id = ?").bind(late.id).run();
    await playOut(host.table, [host], { idle: [late] });
    host.send({ t: "again" });
    late.send({ t: "again" });
    await settle(60);
    expect(late.closedWith).toBe(4003);
  });

  it("a player past 150 hands today is not dealt in; a hand costs few storage writes (security M2)", async () => {
    const p = await Player.make();
    await p.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(p.table);
    // The table runs on its own alarms and timers here (nobody runs its alarm
    // by hand): what one hand really costs.
    const n = await writes(p.table, async () => {
      p.send({ t: "start" });
      await settle();
      for (let i = 0; i < 3000; i++) {
        const st = await p.latest();
        if (st.phase === "results") break;
        if (!(await p.act())) await settle(20);
      }
    });
    expect((await p.latest()).phase).toBe("results");
    // About 80 for a hand of some 55 moves (116 before bot moves ran in
    // chains): one save per player move and per run of bot moves, and their alarms.
    expect(n).toBeLessThan(90);
    await env.DB.prepare("UPDATE table_hands SET hands = 150 WHERE account_id = ?").bind(p.id).run();
    p.send({ t: "again" });
    await settle(60);
    expect(p.closedWith).toBe(4005);
  });
});

describe("re-check fixes", () => {
  it("an abandoned public table does not run its alarm in a loop (counted in real time)", async () => {
    // A table of its own: quick join picks at random among open tables, and
    // earlier tests in this file leave some with players still connected.
    const lobby = (env as any).LOBBY;
    await (runInDurableObject as any)(lobby.get(lobby.idFromName("lobby")), async (l: any) => {
      await l.ctx.storage.put("rooms", {});
      l.rooms = null;
    });
    const p = await Player.make();
    await p.join("/v1/tables/quick", { room: "beginner" });
    const table = p.table;
    p.close();
    // Wait until the table has seen the socket close (a fixed pause raced on a
    // loaded machine: the table, still seeing a player, dealt a hand and its
    // bot alarms were counted).
    for (let i = 0; i < 100; i++) {
      await settle();
      if (await inside(table, (t) => t.state!.seats.every((x) => x.kind !== "human" || x.offlineSince !== null))) break;
    }
    // Past the fill time with nobody connected.
    await advance(table, CLOCK.publicFill + 1);
    expect(await inside(table, (t) => t.state!.phase)).toBe("waiting");
    let runs = 0;
    await inside(table, (t: any) => {
      const orig = t.alarm.bind(t);
      t.alarm = async () => {
        runs += 1;
        return orig();
      };
    });
    await new Promise((r) => setTimeout(r, 2_000));
    expect(runs).toBeLessThanOrEqual(1);
    const at = await inside(table, (t: any) => t.ctx.storage.getAlarm());
    expect(at === null || at >= Date.now()).toBe(true);
  });

  it("while bots play in a row, a player's message is answered at once", async () => {
    const p = await Player.make();
    await p.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(p.table);
    // Real timers for bot moves here: the queue must stay free between them.
    await inside(p.table, (t: any) => {
      t.later = (ms: number, f: () => void) => setTimeout(f, ms);
    });
    p.send({ t: "start" });
    await settle(60);
    const started = Date.now();
    p.inbox = [];
    p.send({ t: "react", id: 1 });
    for (let i = 0; i < 100 && !p.inbox.some((m) => m.t === "react"); i++) await settle(20);
    expect(p.inbox.some((m) => m.t === "react")).toBe(true);
    expect(Date.now() - started).toBeLessThan(800);
  });

  it("one address past 1,000 hands today gets no new seat, and its players are not dealt in", async () => {
    const [a, b] = [await Player.make(), await Player.make()];
    const ip = "198.51.100.250";
    // The real clock here: the table counts by the day of its own clock, and
    // address keys are salted per day.
    const r = await call("POST", "/v1/tables/rooms", { key: a.key, body: { room: "beginner" }, now: Date.now(), ip });
    expect(r.status).toBe(200);
    a.table = r.data.table;
    await a.connect(r.data.ticket);
    await plainDeals(a.table);
    // The address's counter, as the table keeps it.
    const ipKey = await inside(a.table, (t) => t.state!.seats.find((x) => x.kind === "human")!.ipKey);
    expect(ipKey).toMatch(/^[0-9a-f]{32}$/);
    const day = Math.floor((Date.now() + 7 * 3_600_000) / 86_400_000);
    await env.DB.prepare("INSERT INTO table_hands (account_id, day, hands) VALUES (?, ?, 1000)").bind(`ip:${ipKey}`, day).run();
    a.send({ t: "start" });
    await settle(60);
    expect(a.closedWith).toBe(4005);
    // No hand of bots alone was dealt.
    expect(await inside(a.table, (t) => t.state!.phase)).toBe("waiting");
    expect(await inside(a.table, (t) => t.state!.seats.every((x) => x.kind === "empty"))).toBe(true);
    // And another account from that address gets no seat today.
    const join = await call("POST", `/v1/tables/rooms`, { key: b.key, body: { room: "beginner" }, now: Date.now(), ip });
    expect(join.status).toBe(429);
    expect(join.data.error).toBe("daily_hands");
  });
});

describe("last lows and privacy (re-checks at 5c40c5b)", () => {
  it("a run of bot moves saves first, so the move before it survives an eviction", async () => {
    const p = await Player.make();
    await p.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(p.table);
    let pending: (() => void) | null = null;
    await inside(p.table, (t: any) => {
      t.later = (ms: number, f: () => void) => {
        t.clockSkew += ms;
        pending = f;
      };
    });
    p.send({ t: "start" });
    await settle();
    for (let i = 0; i < 40 && !pending; i++) {
      if (!(await p.act())) await advance(p.table, 1_000);
    }
    expect(pending).not.toBeNull();
    const [mem, stored] = await inside(p.table, async (t: any) => [t.state.hand.moves.length, (await t.ctx.storage.get("state")).hand.moves.length]);
    expect(stored).toBe(mem);
  });

  it("only alarms that do nothing count for the safety net", async () => {
    const p = await Player.make();
    await p.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(p.table);
    p.send({ t: "start" });
    await settle();
    // Away: every turn of this player is a 1.5 s alarm with a move.
    await inside(p.table, (t: any) => {
      t.state.seats[p.state.you].timeouts = 2;
      t.alarmRuns = { minute: Math.floor(Date.now() / 60_000), n: 0 };
    });
    for (let i = 0; i < 40; i++) await advance(p.table, 2_000);
    const n = await inside(p.table, (t: any) => t.alarmRuns.n);
    expect(n).toBeLessThan(30);
    // An alarm with nothing to do, past the limit: the next one waits a minute.
    await inside(p.table, (t: any) => {
      t.alarmRuns = { minute: Math.floor(Date.now() / 60_000), n: 31 };
      t.lastAlarm = undefined;
    });
    p.close();
    await settle();
    const at = await inside(p.table, (t: any) => t.ctx.storage.getAlarm());
    expect(at === null || at >= Date.now() + 55_000).toBe(true);
  });

  it("an error in a timer-driven bot move is caught and logged, not left unhandled", async () => {
    const p = await Player.make();
    await p.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(p.table);
    await inside(p.table, (t: any) => {
      const tick = t.tick.bind(t);
      t.tick = (chain = 0) => (chain > 0 ? Promise.reject(new Error("boom")) : tick(chain));
    });
    p.send({ t: "start" });
    await settle();
    for (let i = 0; i < 20; i++) {
      if (!(await p.act())) await advance(p.table, 1_000);
    }
    // Reaching here without an unhandled rejection is the test (vitest fails on one).
    expect(true).toBe(true);
  });

  it("50 new guest accounts per address a day", async () => {
    const ip = "192.0.2.77";
    const base = NOW - 10 * HOUR;
    for (let h = 0; h < 3; h++) {
      for (let i = 0; i < (h < 2 ? 20 : 10); i++) {
        const r = await call("POST", "/v1/accounts", { now: base + h * HOUR + i * 1000, ip });
        expect(r.status).toBe(201);
      }
    }
    expect((await call("POST", "/v1/accounts", { now: base + 3 * HOUR, ip })).status).toBe(429);
  });

  it("past the day's hands at all tables, nobody gets a seat (the free plan's writes are shared)", async () => {
    const p = await Player.make();
    const day = Math.floor((NOW + 7 * 3_600_000) / 86_400_000);
    await env.DB.prepare("INSERT INTO table_hands (account_id, day, hands) VALUES ('all', ?, 1100) ON CONFLICT(account_id, day) DO UPDATE SET hands = 1100").bind(day).run();
    const r = await p.join("/v1/tables/rooms", { room: "beginner" });
    expect(r.status).toBe(429);
    expect(r.data.error).toBe("tables_full");
    await env.DB.prepare("DELETE FROM table_hands WHERE account_id = 'all'").run();
  });

  it("address keys use a salt of the day; the clean-up deletes old counts and salts (privacy)", async () => {
    const today = Math.floor((NOW + 7 * 3_600_000) / 86_400_000);
    await env.DB.batch([
      env.DB.prepare("INSERT INTO table_hands (account_id, day, hands) VALUES ('ip:old', ?, 5)").bind(today - 3),
      env.DB.prepare("INSERT INTO table_hands (account_id, day, hands) VALUES ('ip:new', ?, 5)").bind(today),
      env.DB.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES (?, 'x')").bind(`tables_salt:${today - 3}`),
      env.DB.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES (?, 'y')").bind(`tables_salt:${today}`),
    ]);
    await cleanUp(env as any, NOW);
    const hands = (await env.DB.prepare("SELECT account_id FROM table_hands WHERE account_id IN ('ip:old', 'ip:new')").all<{ account_id: string }>()).results.map((r) => r.account_id);
    expect(hands).toEqual(["ip:new"]);
    const salts = (await env.DB.prepare("SELECT key FROM meta WHERE key LIKE 'tables_salt:%'").all<{ key: string }>()).results.map((r) => r.key);
    expect(salts).not.toContain(`tables_salt:${today - 3}`);
    expect(salts).toContain(`tables_salt:${today}`);
  });

  it("IPv6 addresses count by their /56 for the hands cap", () => {
    const req = (ip: string) => new Request("http://x/", { headers: { "cf-connecting-ip": ip } });
    expect(tableAddress(req("2001:db8:aa:1100::1"))).toBe(tableAddress(req("2001:db8:aa:11ff:5::9")));
    expect(tableAddress(req("2001:db8:aa:1100::1"))).not.toBe(tableAddress(req("2001:db8:aa:1200::1")));
    expect(tableAddress(req("203.0.113.9"))).toBe("203.0.113.9");
  });
});
