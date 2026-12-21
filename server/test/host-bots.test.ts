// The host of a private room sets up its seats (docs/online-tables.md, "Host
// bot controls"): bots in, out, their level; START deals exactly that setup,
// Tiến lên to two, three or four, Poker to two to six; public tables still
// fill with bots.
import { describe, expect, it } from "vitest";
import { TABLE_JOIN_PATH, TABLE_RESUME_PATH } from "../src/gen/proto";
import { AWAY_AFTER, CLOCK } from "../src/tables/config";
import { TABLE_LIMITS } from "../src/limits/budgets";
import { CALL, CHECK, Hand, PASS, RULES } from "../src/tables/rules";
import { dropAlarm, patch, seeds, snapshot } from "./seams";
import { advance, banked, coins, Msg, plainDeals, Player, playOut, privateRoom, refusal as send, settle, skew, until } from "./tables-helpers";

/** The seat kinds of a state, in order. */
const kinds = (s: Msg) => s.seats.map((x: any) => x.kind);

/** Sends a seat change and returns the refusal, or null when it went through. */
async function setSeat(p: Player, seat: unknown, bot: unknown): Promise<string | null> {
  const from = p.inbox.length;
  p.send({ t: "seat", seat, bot });
  await settle();
  // A person's pace: a few messages in each 10-second socket window, so a
  // run of changes (or refusals) never trips the socket limits.
  await skew(p.table, 2_500);
  return p.inbox.slice(from).find((m) => m.t === "refused")?.reason ?? null;
}

/** No message a player received holds the seed or a card mask of another seat's hand (dealt, as the table knows it). */
function neverSawOthers(p: Player, you: number, hands: { seed: string; view: { hands: number[] } }) {
  // While the hand is in play; once it is over the results show the cards left.
  const all = p.log.filter((m) => !m.includes('"phase":"results"')).join("\n").replace(/"played":\d+/g, "");
  expect(p.log.join("\n")).not.toContain(hands.seed);
  expect(all).not.toContain('"hands"');
  hands.view.hands.forEach((h, seat) => {
    if (seat !== you && h !== 0) expect(all).not.toContain(String(h));
  });
  expect(all).toContain(String(hands.view.hands[you]));
}

describe("host bot controls (Tiến lên)", () => {
  it("a new room opens with bots in the other seats, at levels the host can see", async () => {
    const host = await Player.make();
    await host.join("/v1/tables/rooms", { room: "standard" });
    const s = await host.latest();
    expect(kinds(s)).toEqual(["human", "bot", "bot", "bot"]);
    expect(s.seats.slice(1).map((x: any) => x.level)).toEqual([1, 2, 0]);
    expect(s.seats[0].level).toBe(-1);
    expect(s.host).toBe(true);
  });

  it("only the host changes seats, only bots and empty seats, only valid levels", async () => {
    const [host, guest] = [await Player.make(), await Player.make()];
    await host.join("/v1/tables/rooms", { room: "beginner" });
    await guest.join(TABLE_JOIN_PATH, { code: host.state.code });
    const g = guest.state.you;
    expect(g).toBe(1); // took the first bot's seat
    const before = await snapshot(host.table, (v) => JSON.stringify(v.state!.seats));
    // A guest cannot, whatever it sends (its socket says who it is, not the message).
    expect(await setSeat(guest, 2, -1)).toBe("not_host");
    expect(await setSeat(guest, 2, 2)).toBe("not_host");
    // The host: no person's seat, no seat that is not there, no level past Hard.
    expect(await setSeat(host, g, -1)).toBe("bad_seat");
    expect(await setSeat(host, 0, 1)).toBe("bad_seat");
    expect(await setSeat(host, 4, 1)).toBe("bad_seat");
    expect(await setSeat(host, -1, 1)).toBe("bad_seat");
    expect(await setSeat(host, 1.5, 1)).toBe("bad_seat");
    expect(await setSeat(host, "2", 1)).toBe("bad_seat");
    expect(await setSeat(host, 2, 3)).toBe("bad_input");
    expect(await setSeat(host, 2, -2)).toBe("bad_input");
    expect(await setSeat(host, 2, "1")).toBe("bad_input");
    expect(await snapshot(host.table, (v) => JSON.stringify(v.state!.seats))).toBe(before);
    // A change that changes nothing costs nothing either.
    const level = (await host.latest()).seats[2].level;
    expect(await setSeat(host, 2, level)).toBe("already");
    // The host's changes reach everyone at the table.
    expect(await setSeat(host, 2, 2)).toBeNull();
    expect((await guest.latest()).seats[2]).toMatchObject({ kind: "bot", level: 2 });
    expect(await setSeat(host, 3, -1)).toBeNull();
    expect(kinds(await guest.latest())).toEqual(["human", "human", "bot", "empty"]);
    expect(await setSeat(host, 3, 0)).toBeNull();
    expect((await guest.latest()).seats[3]).toMatchObject({ kind: "bot", level: 0 });
    // A second bot gets a name of its own.
    const names = (await host.latest()).seats.filter((x: any) => x.kind === "bot").map((x: any) => x.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it("START needs two at the table and deals exactly the setup: two players, then three", async () => {
    const host = await Player.make();
    await host.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(host.table);
    for (const seat of [1, 2, 3]) expect(await setSeat(host, seat, -1)).toBeNull();
    expect(kinds(await host.latest())).toEqual(["human", "empty", "empty", "empty"]);
    const from = host.inbox.length;
    host.send({ t: "start" });
    await settle();
    expect(host.inbox.slice(from).find((m) => m.t === "refused")?.reason).toBe("too_few");
    // Nor does the room start on its own after the wait while one player is alone.
    await advance(host.table, CLOCK.privateFill + 1);
    expect((await host.latest()).phase).toBe("waiting");
    // One bot: a hand of two.
    expect(await setSeat(host, 2, 1)).toBeNull();
    host.send({ t: "start" });
    await settle(60);
    let s = await host.latest();
    expect(s.phase).toBe("playing");
    expect(kinds(s)).toEqual(["human", "empty", "bot", "empty"]);
    expect(s.seats.map((x: any) => x.cards)).toEqual([13 - countMoves(s, 0), 0, 13 - countMoves(s, 2), 0]);
    expect(await snapshot(host.table, (v) => v.state!.hand!.seated)).toBe(0b0101);
    // No seat changes during a hand.
    expect(await setSeat(host, 1, 1)).toBe("not_now");
    let end = await playOut(host.table, [host]);
    expect(end.result.finish.length).toBe(2);
    expect(end.result.units[1]).toBe(0);
    expect(end.result.units[3]).toBe(0);
    expect(end.result.units.reduce((a: number, b: number) => a + b, 0)).toBe(0);
    expect(Math.abs(end.result.units[0])).toBeGreaterThanOrEqual(2);
    // Between hands the host adds a second bot; the next hand is dealt to three.
    expect(await setSeat(host, 3, 2)).toBeNull();
    host.send({ t: "again" });
    await settle(60);
    s = await host.latest();
    expect(s.hand.n).toBe(2);
    expect(kinds(s)).toEqual(["human", "empty", "bot", "bot"]);
    end = await playOut(host.table, [host]);
    expect(end.result.finish.length).toBe(3);
    expect(end.result.finish).not.toContain(1);
    expect(end.result.units.reduce((a: number, b: number) => a + b, 0)).toBe(0);
    expect(end.result.coins).toEqual([null, null, null, null]);
  });

  it("a three-player hand of two people and a bot plays to the end; nobody sees another hand", async () => {
    const [host, friend] = [await Player.make(), await Player.make()];
    await host.join("/v1/tables/rooms", { room: "standard" });
    await plainDeals(host.table);
    // Host removes the bots, adds one back; a friend takes an empty seat.
    for (const seat of [1, 2, 3]) expect(await setSeat(host, seat, -1)).toBeNull();
    expect(await setSeat(host, 3, 0)).toBeNull();
    await friend.join(TABLE_JOIN_PATH, { code: host.state.code });
    expect(friend.state.you).toBe(1);
    expect(kinds(await host.latest())).toEqual(["human", "human", "empty", "bot"]);
    host.send({ t: "start" });
    await settle(60);
    const hands = await snapshot(host.table, (v) => ({ seed: v.state!.hand!.seed, view: v.hand() }));
    expect(hands.view.hands[2]).toBe(0);
    const end = await playOut(host.table, [host, friend]);
    expect(end.result.finish.length).toBe(3);
    expect(end.result.finish).not.toContain(2);
    expect(end.result.units[2]).toBe(0);
    expect(end.result.units.reduce((a: number, b: number) => a + b, 0)).toBe(0);
    neverSawOthers(host, 0, hands);
    neverSawOthers(friend, 1, hands);
    // Both press PLAY AGAIN: the next hand, at the same three seats.
    host.send({ t: "again" });
    friend.send({ t: "again" });
    await settle(60);
    const s2 = await host.latest();
    expect(s2.phase).toBe("playing");
    expect(s2.hand.n).toBe(2);
    expect(kinds(s2)).toEqual(["human", "human", "empty", "bot"]);
  });

  it("a late joiner takes an empty seat at the next hand; the setup is never auto-filled", async () => {
    const [host, late] = [await Player.make(), await Player.make()];
    await host.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(host.table);
    for (const seat of [2, 3]) expect(await setSeat(host, seat, -1)).toBeNull();
    host.send({ t: "start" });
    await settle(60);
    expect(kinds(await host.latest())).toEqual(["human", "bot", "empty", "empty"]);
    // Joining during the hand: wait for the empty seat (not the bot's).
    const r = await late.join(TABLE_JOIN_PATH, { code: host.state.code });
    expect(r.status).toBe(200);
    expect(r.data.seat).toBe(-1);
    expect(r.data.waiting).toBe(2);
    expect((await late.latest()).hand.mine).toBe(0);
    // The host cannot put a bot on a seat someone waits for.
    expect(await setSeat(host, 2, 1)).toBe("not_now");
    await playOut(host.table, [host]);
    expect(await setSeat(host, 2, 1)).toBe("bad_seat");
    host.send({ t: "again" });
    late.send({ t: "again" });
    await settle(60);
    const s = await host.latest();
    expect(s.hand.n).toBe(2);
    expect(kinds(s)).toEqual(["human", "bot", "human", "empty"]);
    expect((await late.latest()).you).toBe(2);
  });

  it("alone again after the others leave, the room goes back to waiting for the host", async () => {
    const [host, friend] = [await Player.make(), await Player.make()];
    await host.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(host.table);
    for (const seat of [1, 2, 3]) expect(await setSeat(host, seat, -1)).toBeNull();
    await friend.join(TABLE_JOIN_PATH, { code: host.state.code });
    host.send({ t: "start" });
    await settle(60);
    await playOut(host.table, [host, friend]);
    friend.send({ t: "leave" });
    await settle();
    await advance(host.table, CLOCK.resultsPrivate + 1);
    const s = await host.latest();
    expect(s.phase).toBe("waiting");
    expect(kinds(s)).toEqual(["human", "empty", "empty", "empty"]);
  });

  it("a player whose seat was given up sits down again beside a host left alone: the room waits for START, which deals the two (nightly fuzz, seed 49758216521)", async () => {
    const [host, friend, idler] = [await Player.make(), await Player.make(), await Player.make()];
    await host.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(host.table);
    for (const seat of [1, 2, 3]) expect(await setSeat(host, seat, -1)).toBeNull();
    for (const p of [friend, idler]) await p.join(TABLE_JOIN_PATH, { code: host.state.code });
    host.send({ t: "start" });
    await settle(60);
    for (let hand = 1; hand <= 2; hand++) {
      await playOut(host.table, [host, friend], { idle: [idler] });
      expect((await idler.latest()).you, `seated through hand ${hand}`).toBe(2);
      for (const p of [host, friend, idler]) p.send({ t: "again" });
      await settle(60);
    }
    expect((await idler.latest()).you, "two hands without a move of their own cost the seat, PLAY AGAIN or not").toBe(-1);
    expect((await host.latest()).hand.n).toBe(3);
    friend.send({ t: "leave" });
    await settle();
    await playOut(host.table, [host]);
    host.send({ t: "again" });
    await settle(60);
    let s = await host.latest();
    expect([s.phase, kinds(s)], "alone when the results end: no hand for one").toEqual(["waiting", ["human", "empty", "empty", "empty"]]);
    await skew(host.table, 60_000);
    idler.send({ t: "again" });
    await settle(60);
    s = await host.latest();
    expect([s.phase, kinds(s)], "SIT DOWN seats them; the room waits for its host").toEqual(["waiting", ["human", "human", "empty", "empty"]]);
    expect(s.startsIn, "the full 3 minutes from the sit-down, a minute after the room went back to waiting").toBeGreaterThan(CLOCK.privateFill - 10_000);
    host.send({ t: "start" });
    await settle(60);
    s = await host.latest();
    expect([s.phase, s.hand.n, (await idler.latest()).you]).toEqual(["playing", 4, 1]);
    expect(await snapshot(host.table, (v) => v.state!.hand!.seated)).toBe(0b0011);
  });

  it("seat changes are capped between deals (each is a storage write)", async () => {
    const host = await Player.make();
    await host.join("/v1/tables/rooms", { room: "beginner" });
    // Seat 1 starts with a bot: take it away, put one back, and so on.
    for (let i = 0; i < TABLE_LIMITS.seatChangesPerHand; i++) expect(await setSeat(host, 1, i % 2 === 0 ? -1 : 1)).toBeNull();
    expect(await setSeat(host, 1, -1)).toBe("busy");
    expect(await setSeat(host, 2, -1)).toBe("busy");
    expect((await host.latest()).seats[1]).toMatchObject({ kind: "bot", level: 1 });
  });

  it("public tables keep filling with bots; they take no seat changes", async () => {
    const p = await Player.make();
    await p.join("/v1/tables/quick", { room: "beginner" });
    await plainDeals(p.table);
    expect(await setSeat(p, 1, 1)).toBe("not_host");
    await advance(p.table, CLOCK.publicFill + 1);
    expect(kinds(await p.latest()).sort()).toEqual(["bot", "bot", "bot", "human"]);
  });
});

/** Cards a seat has played so far (for the card counts at the start of a hand). */
function countMoves(s: Msg, seat: number): number {
  let n = 0;
  for (const [who, mv] of s.hand.history as [number, number][]) {
    if (who !== seat || mv < 0) continue;
    for (let m = BigInt(mv); m > 0n; m &= m - 1n) n += 1;
  }
  return n;
}

describe("host bot controls (Poker)", () => {
  it("three of six seats: two people and a bot; empty seats hold no chips and are not dealt", async () => {
    const [host, friend] = [await Player.make({ aged: true }), await Player.make({ aged: true })];
    const r = await host.join("/v1/tables/rooms", { room: "beginner", game: "poker", seats: 6 });
    expect(r.status).toBe(200);
    expect(kinds(await host.latest())).toEqual(["human", "bot", "bot", "bot", "bot", "bot"]);
    // Poker bots are Easy or Normal: no Hard.
    expect(await setSeat(host, 1, 2)).toBe("bad_input");
    for (const seat of [1, 2, 3, 4, 5]) expect(await setSeat(host, seat, -1)).toBeNull();
    expect(await setSeat(host, 4, 0)).toBeNull();
    await friend.join(TABLE_JOIN_PATH, { code: host.state.code });
    expect(friend.state.you).toBe(1);
    await seeds(host.table, () => 42n);
    host.send({ t: "start" });
    await settle(80);
    let s = await host.latest();
    expect(s.phase).toBe("playing");
    expect(kinds(s)).toEqual(["human", "human", "empty", "empty", "bot", "empty"]);
    expect([2, 3, 5].map((i) => s.hand.stacks[i] + s.hand.contributed[i])).toEqual([0, 0, 0]);
    expect([2, 3, 5].every((i) => s.hand.folded[i])).toBe(true);
    for (let i = 0; i < 200 && s.phase !== "results"; i++) {
      let moved = false;
      for (const p of [host, friend]) {
        const v = await p.latest();
        if (v.phase === "playing" && v.hand.turn === v.you) {
          p.send({ t: "act", move: v.hand.toCall > 0 ? CALL : CHECK, ply: v.hand.ply });
          await settle();
          await skew(p.table, 1000);
          moved = true;
        }
      }
      if (!moved) await advance(host.table, 1000);
      s = await host.latest();
    }
    expect(s.phase).toBe("results");
    expect(s.hand.stacks.reduce((a: number, b: number) => a + b, 0)).toBe(3000);
    expect([2, 3, 5].map((i) => s.result.units[i])).toEqual([0, 0, 0]);
    expect(s.result.units.reduce((a: number, b: number) => a + b, 0)).toBe(0);
    // Practice chips only: no coin moves, bots or not.
    expect(await coins(host.id)).toBe(1000);
    expect(await coins(friend.id)).toBe(1000);
  });
});

describe("auto-finish (Tiến lên)", () => {
  /** A private room of the player and one Easy bot, started (with auto-finish off if asked). */
  async function duel(off = false): Promise<Player> {
    const host = await Player.make();
    await host.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(host.table);
    for (const seat of [1, 3]) expect(await setSeat(host, seat, -1)).toBeNull();
    expect(await setSeat(host, 2, 0)).toBeNull();
    if (off) {
      host.send({ t: "auto", on: false });
      await settle();
    }
    host.send({ t: "start" });
    await settle(60);
    return host;
  }

  /** Plays one hand with the player idle (the server's stand-in moves for
   *  them on the clock) and, at each of its turns where the server says a
   *  sure finish is coming, checks the beat and the play. Returns the auto
   *  plays seen. */
  async function watch(host: Player, before?: () => Promise<void>): Promise<number> {
    let autos = 0;
    for (let guard = 0; guard < 800; guard++) {
      const s = await host.latest();
      if (s.phase === "results") {
        expect(s.result.aborted).toBeNull();
        return autos;
      }
      if (s.phase === "playing" && s.hand.turn === s.you && s.hand.auto) {
        const ply = s.hand.ply;
        // The mover sees the short beat; anyone else sees the usual turn
        // (security review L1).
        expect(s.hand.turnTotal).toBe(CLOCK.auto);
        const other = await snapshot(host.table, (v) => v.viewFor("someone-else"));
        expect(other.hand.turnTotal).not.toBe(CLOCK.auto);
        expect(other.hand.auto).toBe(false);
        if (before) await before();
        await advance(host.table, CLOCK.auto - 200);
        expect((await host.latest()).hand?.ply ?? ply).toBe(ply);
        const from = host.inbox.length;
        await advance(host.table, 400);
        // The next move was this seat's own play, flagged, and legal (the
        // hand did not abort); bots may have moved on since.
        // Under load the state may take a moment to arrive: wait for it.
        let made: Msg | undefined;
        for (let tries = 0; tries < 60 && !made; tries++) {
          made = host.inbox.slice(from).find((m) => m.t === "state" && m.last && (m.hand ? m.hand.ply === ply + 1 : true));
          if (!made) await settle(25);
        }
        expect(made!.last).toMatchObject({ seat: s.you, auto: true, bot: false });
        expect(made!.last.move).toBeGreaterThan(0);
        autos += 1;
        continue;
      }
      await advance(host.table, 1_000);
    }
    throw new Error("the hand did not end");
  }

  it("the server finishes a sure hand for the player after a short beat; only the mover is told first", async () => {
    let autos = 0;
    let hosts: Player[] = [];
    for (let i = 0; i < 6 && autos === 0; i++) {
      const host = await duel();
      hosts.push(host);
      autos += await watch(host);
      host.close();
    }
    expect(autos).toBeGreaterThan(0);
    for (const host of hosts) {
      for (const text of host.log) {
        const m = JSON.parse(text);
        if (m.t === "state" && m.hand?.auto) expect(m.hand.turn).toBe(m.you);
      }
    }
  });

  const timeouts = (host: Player) => snapshot(host.table, (v) => v.state!.seats[0].timeouts);

  async function idleHandsAfter(host: Player): Promise<number> {
    await advance(host.table, CLOCK.resultsPrivate + 1);
    expect((await host.latest()).you).toBe(0);
    return snapshot(host.table, (v) => v.state!.seats[0].idleHands);
  }

  async function backJustBefore(back: (host: Player) => Promise<void>): Promise<void> {
    const host = await duel();
    const autos = await watch(host, async () => {
      expect(await timeouts(host), "away: stand-ins played its turns").toBe(AWAY_AFTER);
      await back(host);
      expect(await timeouts(host), "at the table again").toBe(0);
    });
    expect(autos).toBe(1);
    expect((await host.latest()).result).not.toHaveProperty("earned");
    expect(await banked(host.id)).toEqual({ total: 0, dayPoints: 0, week: 0, rows: [] });
    expect(await idleHandsAfter(host), "an idle hand: two in a row cost the seat").toBe(1);
  }

  it("a player with no move of their own who comes back on a new socket just before an auto-finish earns nothing from it and has an idle hand (bot squad trace)", async () => {
    await backJustBefore(async (host) => {
      const code = host.state.code;
      host.close();
      await until(async () => (await snapshot(host.table, (v) => v.state!.seats[0].offlineSince)) !== null, "the player is offline");
      expect((await host.join(TABLE_JOIN_PATH, { code })).status).toBe(200);
    });
  });

  it("a player with no move of their own who reacts just before an auto-finish earns nothing from it and has an idle hand", async () => {
    await backJustBefore(async (host) => {
      host.send({ t: "react", id: 0 });
      await settle();
    });
  });

  it("a player who made one play of their own earns from a later auto-finish, even while away", async () => {
    const host = await duel();
    let lead: Msg | null = null;
    let from = 0;
    for (let i = 0; i < 200 && !lead; i++) {
      const s = await host.latest();
      if (s.phase === "playing" && s.hand.turn === s.you && s.hand.trick === null && !s.hand.auto) {
        from = host.inbox.length;
        expect(await host.act()).toBe(true);
        lead = s;
      } else await advance(host.table, 1_000);
    }
    expect(lead).not.toBeNull();
    const after = host.inbox.slice(from).find((m) => m.t === "state" && m.hand?.ply === lead!.hand.ply + 1);
    const mine = BigInt(lead!.hand.mine);
    expect(after?.last, "its own play, accepted").toMatchObject({ seat: 0, bot: false, move: Number(mine & -mine) });
    const autos = await watch(host, () =>
      patch(host.table, (st) => {
        st.seats[0].timeouts = AWAY_AFTER;
      }),
    );
    expect(autos).toBe(1);
    const earned = (await host.latest()).result.earned;
    expect(earned).toBeGreaterThan(0);
    expect(await banked(host.id)).toEqual({ total: earned, dayPoints: earned, week: earned, rows: [{ hand: expect.any(String), earned, points: earned }] });
    expect(await idleHandsAfter(host)).toBe(0);
  });

  it("a player who turned it off is never finished for", async () => {
    const host = await duel(true);
    expect((await host.latest()).autoFinish).toBe(false);
    // Saying it again changes nothing (and costs no write).
    const from = host.inbox.length;
    host.send({ t: "auto", on: false });
    await settle();
    expect(host.inbox.slice(from).find((m) => m.t === "refused")?.reason).toBe("not_now");
    expect(await watch(host)).toBe(0);
    expect(host.log.some((t) => JSON.parse(t).last?.auto)).toBe(false);
  });
});

describe("auto-pass (Tiến lên)", () => {
  const count = (mask: number) => {
    let n = 0;
    for (let b = BigInt(mask); b; b &= b - 1n) n++;
    return n;
  };
  const lowest = (mask: number) => Number(BigInt(mask) & -BigInt(mask));

  function toPair(h: Hand, left: number): { moves: [number, number][]; seat: number } | null {
    if (h.view().over) return null;
    const x = h.view().turn;
    const y = 1 - x;
    const moves: [number, number][] = [];
    const play = (seat: number, move: number) => {
      if (h.autoPass() || h.auto() !== null || !h.apply(seat, move).ok) return false;
      moves.push([seat, move]);
      return true;
    };
    while (count(h.view().hands[x]) > left + 1) if (!play(x, lowest(h.view().hands[x])) || !play(y, PASS)) return null;
    if (!play(x, lowest(h.view().hands[x]))) return null;
    const beat = h.legal(y).filter((m) => m !== PASS && count(m) === 1).sort((a, b) => a - b)[0];
    if (beat === undefined || !play(y, beat) || !play(x, PASS)) return null;
    const pair = h.legal(y).find((m) => m !== PASS && count(m) === 2);
    if (pair === undefined || !play(y, pair)) return null;
    const v = h.view();
    return v.turn === x && v.trick?.kind === "pair" && count(v.hands[x]) === left && h.autoPass() === (left < 2) && h.auto() === null ? { moves, seat: x } : null;
  }

  async function facingPair(left: number): Promise<{ players: Player[]; seat: number }> {
    let found: { seed: bigint; moves: [number, number][]; seat: number } | null = null;
    for (let seed = 5000n; !found; seed++) {
      const h = new Hand(seed, -1, 0b0011, RULES.defaults);
      const f = toPair(h, left);
      h.free();
      if (f) found = { seed, ...f };
    }
    const { seed, moves, seat } = found;
    const players = await privateRoom(1);
    const [host] = players;
    for (const i of [2, 3]) expect(await setSeat(host, i, -1)).toBeNull();
    await seeds(host.table, () => seed);
    host.send({ t: "start" });
    await settle(60);
    expect(await snapshot(host.table, ({ state }) => ({ seed: state!.hand!.seed, starter: state!.hand!.starter, seated: state!.hand!.seated, rules: state!.hand!.rules }))).toEqual({ seed: String(seed), starter: -1, seated: 0b0011, rules: RULES.defaults });
    for (const [i, p] of players.entries()) expect((await p.latest()).you).toBe(i);
    for (const [i, move] of moves) {
      await skew(host.table, 1_000);
      const ply = (await players[i].latest()).hand.ply;
      players[i].send(move === PASS ? { t: "pass", ply } : { t: "play", cards: move, ply });
      await settle();
    }
    return { players, seat };
  }

  it("a seat with one card facing a pair passes after the short beat, as an ordinary pass and never a timeout", async () => {
    const { players, seat } = await facingPair(1);
    const mover = players[seat];
    const s = await mover.latest();
    expect(s.hand.turn).toBe(seat);
    expect(s.hand.trick.kind).toBe("pair");
    expect(s.hand.auto).toBe(false);
    for (const p of players) expect((await p.latest()).hand.turnTotal).toBe(CLOCK.auto);
    const ply = s.hand.ply;
    await advance(mover.table, CLOCK.auto - 200);
    expect((await mover.latest()).hand.ply).toBe(ply);
    await patch(mover.table, (st) => {
      st.seats[seat].acted = false;
    });
    await advance(mover.table, 400);
    const after = await mover.latest();
    expect(after.hand.ply).toBe(ply + 1);
    expect(after.hand.history.at(-1)).toEqual([seat, PASS]);
    expect(after.last).toEqual({ seat, move: PASS, chop: false, round: 1 - seat, finished: 0, bot: false });
    expect(after.seats[seat].away).toBe(false);
    expect(await snapshot(mover.table, ({ state }) => [state!.seats[seat].timeouts, state!.seats[seat].acted])).toEqual([0, false]);
    expect(await send(mover, { t: "pass", ply })).toBe("stale");
    expect((await mover.latest()).hand.ply).toBe(ply + 1);
  });

  it("a pass the player sends after the beat, before the table passes for them, is theirs and is made once", async () => {
    const { players, seat } = await facingPair(1);
    const mover = players[seat];
    const ply = (await mover.latest()).hand.ply;
    await dropAlarm(mover.table);
    await skew(mover.table, CLOCK.auto + 200);
    await patch(mover.table, (st) => {
      st.seats[seat].acted = false;
    });
    expect(await send(mover, { t: "pass", ply }, { skew: 0 })).toBeNull();
    expect(await snapshot(mover.table, ({ state }) => state!.seats[seat].acted)).toBe(true);
    await advance(mover.table, 1_000);
    const after = await mover.latest();
    expect(after.hand.ply).toBe(ply + 1);
    expect(after.hand.history.at(-1)).toEqual([seat, PASS]);
    expect(after.last).toEqual({ seat, move: PASS, chop: false, round: 1 - seat, finished: 0, bot: false });
  });

  it("a seat with two cards facing a pair is not passed for: it waits for the player", async () => {
    const { players, seat } = await facingPair(2);
    const mover = players[seat];
    const s = await mover.latest();
    expect(s.hand.turn).toBe(seat);
    expect(s.hand.trick.kind).toBe("pair");
    expect(s.hand.turnTotal).toBe(CLOCK.turn.tien_len);
    await advance(mover.table, CLOCK.auto + 400);
    expect((await mover.latest()).hand.ply).toBe(s.hand.ply);
  });
});

describe("practice amounts (host)", () => {
  it("Tiến lên: points per unit from the list, host only, locked during a hand; coins untouched", async () => {
    const [host, guest] = [await Player.make({ aged: true }), await Player.make({ aged: true })];
    await host.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(host.table);
    await guest.join(TABLE_JOIN_PATH, { code: host.state.code });
    expect((await guest.latest()).practice).toEqual({ points: 10 });
    expect(await send(guest, { t: "practice", points: 50 })).toBe("not_host");
    for (const bad of [0, 3, 1000, -10, "50", 10.5, null]) expect(await send(host, { t: "practice", points: bad })).toBe("bad_input");
    expect(await send(host, { t: "practice", points: 10 })).toBe("already");
    expect(await send(host, { t: "practice", points: 50 })).toBeNull();
    expect((await guest.latest()).practice).toEqual({ points: 50 });
    host.send({ t: "start" });
    await settle(60);
    expect(await send(host, { t: "practice", points: 5 })).toBe("not_now");
    const end = await playOut(host.table, [host, guest]);
    expect(end.practice).toEqual({ points: 50 });
    // Stakes, when on, keep the room's unit: practice never reaches coins.
    expect(end.stake.unit).toBe(5);
    expect(await coins(host.id)).toBe(1000);
    expect(await coins(guest.id)).toBe(1000);
    // Between hands it may change again.
    expect(await send(host, { t: "practice", points: 5 })).toBeNull();
  });

  it("Poker: starting chips and blind from the lists (blind at most a tenth); every seat starts from them", async () => {
    const [host, friend] = [await Player.make({ aged: true }), await Player.make({ aged: true })];
    await host.join("/v1/tables/rooms", { room: "beginner", game: "poker", seats: 3 });
    await friend.join(TABLE_JOIN_PATH, { code: host.state.code });
    let s = await friend.latest();
    expect([s.chips, s.blind]).toEqual([1000, 20]);
    expect(await send(friend, { t: "practice", chips: 5000, blind: 50 })).toBe("not_host");
    for (const [chips, blind] of [[5000, 1000], [999, 20], [1000, 200], [500, 100], [20000, 20], ["5000", 50]]) {
      expect(await send(host, { t: "practice", chips, blind })).toBe("bad_input");
    }
    expect(await send(host, { t: "practice", points: 50 })).toBe("bad_input");
    expect(await send(host, { t: "practice", chips: 5000, blind: 50 })).toBeNull();
    s = await friend.latest();
    expect([s.chips, s.blind]).toEqual([5000, 50]);
    expect(s.seats.filter((x: any) => x.kind !== "empty").every((x: any) => x.chips === 5000)).toBe(true);
    await seeds(host.table, () => 42n);
    host.send({ t: "start" });
    await settle(80);
    s = await host.latest();
    expect(s.phase).toBe("playing");
    expect(s.hand.stacks.reduce((a: number, b: number) => a + b, 0) + s.hand.pot).toBe(15000);
    expect(Math.max(...s.hand.bets)).toBe(50);
    expect(await send(host, { t: "practice", chips: 1000, blind: 20 })).toBe("not_now");
    expect(await coins(host.id)).toBe(1000);
  });
});

describe("code and security review fixes (PR #15)", () => {
  it("auto-finish settings cost no storage write, however often they change (H1)", async () => {
    const host = await Player.make();
    await host.join("/v1/tables/rooms", { room: "beginner" });
    for (const seat of [1, 2, 3]) expect(await setSeat(host, seat, -1)).toBeNull();
    const before = await snapshot(host.table, (v) => v.written);
    for (let i = 0; i < 20; i++) expect(await send(host, { t: "auto", on: i % 2 === 1 })).toBeNull();
    expect(await snapshot(host.table, (v) => v.written)).toBe(before);
    expect((await host.latest()).autoFinish).toBe(true);
    expect(await send(host, { t: "auto", on: true })).toBe("not_now");
  });

  it("setup changes are charged to the hand they lead to (M1)", async () => {
    const host = await Player.make();
    await host.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(host.table);
    for (const seat of [1, 2]) expect(await setSeat(host, seat, -1)).toBeNull();
    expect(await setSeat(host, 3, 2)).toBeNull();
    host.send({ t: "start" });
    await settle(60);
    // Three seat changes, carried by the hand (it counts writes from there).
    expect(await snapshot(host.table, (v) => v.state!.hand!.writes! >= 3)).toBe(true);
    expect(await snapshot(host.table, (v) => v.state!.seatChanges)).toBe(0);
  });

  it("a room whose start was kept with everyone offline is not stuck when only the host comes back (#1)", async () => {
    const [host, friend] = [await Player.make(), await Player.make()];
    await host.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(host.table);
    for (const seat of [1, 2, 3]) expect(await setSeat(host, seat, -1)).toBeNull();
    await friend.join(TABLE_JOIN_PATH, { code: host.state.code });
    host.send({ t: "start" });
    await settle(60);
    await playOut(host.table, [host, friend]);
    // The friend's phone locks, then the host's, 30 s later: the results
    // end with everyone offline (the room waits for them, start kept)...
    friend.close();
    await settle();
    await skew(host.table, 30_000);
    host.close();
    await settle();
    await advance(host.table, CLOCK.resultsPrivate - 30_000 + 1);
    expect(await snapshot(host.table, (v) => [v.state!.phase, v.state!.startRequested])).toEqual(["waiting", true]);
    // ...then the friend's hold runs out while the host's has not.
    await advance(host.table, CLOCK.seatHold - CLOCK.resultsPrivate + 9_000);
    expect(await snapshot(host.table, (v) => v.state!.seats.filter((x) => x.kind !== "empty").length)).toBe(1);
    expect((await host.join(TABLE_RESUME_PATH, { table: host.table })).status).toBe(200);
    expect((await host.latest()).phase).toBe("waiting");
    // The host can set up again and start.
    expect(await setSeat(host, 1, 1)).toBeNull();
    expect(await send(host, { t: "practice", points: 20 })).toBeNull();
    host.send({ t: "start" });
    await settle(60);
    expect((await host.latest()).phase).toBe("playing");
  });

  it("the change cap never keeps a lone host from a startable table (#2)", async () => {
    const host = await Player.make();
    await host.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(host.table);
    for (const seat of [2, 3]) expect(await setSeat(host, seat, -1)).toBeNull();
    // Use up the cap toggling seat 1 (an odd number of times: no bot left),
    // and one practice change.
    for (let i = 0; i < TABLE_LIMITS.seatChangesPerHand - 3; i++) expect(await setSeat(host, 1, i % 2 === 0 ? -1 : 1)).toBeNull();
    expect(await send(host, { t: "practice", points: 20 })).toBeNull();
    expect(await send(host, { t: "practice", points: 5 })).toBe("busy");
    expect(kinds(await host.latest())).toEqual(["human", "empty", "empty", "empty"]);
    expect(await setSeat(host, 2, 1)).toBeNull(); // over the cap, but the way to two players
    expect(await setSeat(host, 3, 1)).toBe("busy"); // two already sit: the cap holds
    host.send({ t: "start" });
    await settle(60);
    expect((await host.latest()).phase).toBe("playing");
  });

  it("Poker's button never rests on an empty seat (#8)", async () => {
    const [host, friend] = [await Player.make({ aged: true }), await Player.make({ aged: true })];
    await host.join("/v1/tables/rooms", { room: "beginner", game: "poker", seats: 6 });
    for (const seat of [1, 2, 3, 4, 5]) expect(await setSeat(host, seat, -1)).toBeNull();
    await friend.join(TABLE_JOIN_PATH, { code: host.state.code });
    // The stored button points at an empty seat (as after a player left).
    await patch(host.table, (st) => {
      st.button = 3;
    });
    await seeds(host.table, () => 42n);
    host.send({ t: "start" });
    await settle(80);
    const s = await host.latest();
    expect(s.phase).toBe("playing");
    expect([0, 1]).toContain(s.hand.button);
    expect(s.hand.button).toBe(0); // the next seat with chips after seat 3, round the table
  });

  it("a private room that cannot deal closes after waiting half an hour (L2)", async () => {
    const host = await Player.make();
    await host.join("/v1/tables/rooms", { room: "beginner" });
    for (const seat of [1, 2, 3]) expect(await setSeat(host, seat, -1)).toBeNull();
    await advance(host.table, CLOCK.lonely - 60_000);
    expect(host.closedWith).toBeNull();
    await advance(host.table, 120_000);
    expect(host.closedWith).toBe(4002);
  });
});
