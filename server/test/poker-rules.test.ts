// Poker in the server is the Rust crate's (crates/cards poker), compiled to
// wasm. server/test/fixtures/poker-parity.json holds 80 whole hands of 2 to 6
// seats (some sitting out) played natively by the crate's bots (written by
// `cargo run -p core-wasm --example parity`; `cargo test` fails when it is
// stale). Each is replayed here through src/core.wasm: the same deal,
// the same verdict on a random move before every move, the same bot choice,
// the same seat view after every move, the same end.
import { describe, expect, it } from "vitest";
import fixture from "./fixtures/poker-parity.json";
import { CALL, CHECK, FOLD, isPokerMove, POKER_REFUSALS, PokerHand, PokerView } from "../src/tables/rules";

interface Recorded {
  seed: string;
  stacks: number[];
  button: number;
  blind: number;
  start: number;
  moves: [number, number, number, number, number, number][];
  end: Record<string, unknown>[];
}

function fnv(s: string): number {
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(s)) {
    h ^= b;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

const CODE: Record<string, number> = Object.fromEntries(Object.entries(POKER_REFUSALS).map(([k, v]) => [v, -Number(k)]));

describe("poker rules in wasm", () => {
  const hands = fixture as unknown as Recorded[];

  it("replays every recorded hand move for move", () => {
    expect(hands.length).toBe(80);
    let moves = 0;
    let refusals = 0;
    let showdowns = 0;
    for (const rec of hands) {
      const seed = BigInt(rec.seed);
      const n = rec.stacks.length;
      const hand = new PokerHand(seed, rec.stacks, rec.button, rec.blind);
      expect(fnv(hand.viewText(0))).toBe(rec.start);
      rec.moves.forEach(([seat, move, probe, verdict, level, seen], ply) => {
        const got = hand.check(seat, probe);
        expect(got === null ? 0 : CODE[got]).toBe(verdict);
        if (got !== null) refusals += 1;
        expect(hand.bot(level, seed ^ BigInt(ply))).toBe(move);
        expect(hand.apply(seat, move).ok).toBe(true);
        expect(fnv(hand.viewText(ply % n))).toBe(seen);
        moves += 1;
      });
      const total = rec.stacks.reduce((a, b) => a + b, 0);
      for (let s = 0; s < n; s++) {
        const v = hand.view(s);
        expect(v).toEqual(rec.end[s]);
        expect(v.over).toBe(true);
        expect(v.stacks.reduce((a, b) => a + b, 0)).toBe(total);
        expect(v.settlement!.reduce((a, b) => a + b, 0)).toBe(0);
      }
      if (hand.view(0).shown.some((c) => c !== 0)) showdowns += 1;
      hand.free();
    }
    expect(moves).toBeGreaterThan(400);
    expect(refusals).toBeGreaterThan(50);
    expect(showdowns).toBeGreaterThan(5);
  });

  it("refuses bad moves without change and never shows another seat's cards before showdown", () => {
    const hand = new PokerHand(77n, [500, 500, 500], 0, 20);
    const v = hand.view(0);
    const before = hand.viewText(0);
    expect(hand.apply((v.turn + 1) % 3, CALL)).toEqual({ ok: false, refusal: "not_your_turn" });
    expect(hand.apply(v.turn, CHECK)).toEqual({ ok: false, refusal: "cannot_check" });
    expect(hand.apply(v.turn, 25)).toEqual({ ok: false, refusal: "bad_raise" });
    expect(hand.apply(v.turn, 0.5)).toEqual({ ok: false, refusal: "bad_input" });
    expect(hand.apply(9, FOLD)).toEqual({ ok: false, refusal: "bad_input" });
    expect(hand.viewText(0)).toBe(before);
    const holes = [0, 1, 2].map((s) => hand.view(s).mine);
    for (let s = 0; s < 3; s++) {
      const text = hand.viewText(s);
      for (let o = 0; o < 3; o++) if (o !== s) expect(text).not.toContain(String(holes[o]));
      expect(hand.view(s).shown).toEqual([0, 0, 0]);
    }
    expect([FOLD, CHECK, CALL, 1, 60_000].every(isPokerMove)).toBe(true);
    expect([0, -4, 1.5, 60_001, "1", null].some(isPokerMove)).toBe(false);
    expect(() => new PokerHand(1n, [500], 0, 20)).toThrow();
    expect(() => new PokerHand(1n, [40_000, 40_000], 0, 20)).toThrow();
    hand.free();
  });

  it("moves an absent player as the TypeScript stand-in it replaced did, at every turn of 1,000 seeded hands", () => {
    const stackSets = [[1000, 1000], [100, 8], [100, 10], [20, 20, 5], [60, 7, 60, 13], [300, 6, 4], [1000, 40, 7, 200, 13], [500, 9, 500, 3, 500, 30]];
    const seen = new Set<number>();
    let decisions = 0;
    let equal = 0;
    for (let k = 0; k < 1000; k++) {
      const stacks = stackSets[k % stackSets.length];
      const hand = new PokerHand(BigInt(k) * 7919n + 1n, stacks, k % stacks.length, 2 + (k % 3) * 9);
      try {
        for (let ply = 0; !hand.view(0).over; ply++) {
          const turn = hand.view(0).turn;
          const v = hand.view(turn);
          const want = oldStandIn(v, turn);
          expect(hand.standIn(turn), `hand ${k}, ply ${ply}`).toBe(want);
          seen.add(want);
          decisions++;
          const most = Math.max(0, ...v.folded.map((f, i) => (!f && i !== turn ? v.contributed[i] : 0)));
          if (want === CALL && v.contributed[turn] === most) equal++;
          expect(hand.apply(turn, hand.bot(0, BigInt(k * 1000 + ply))).ok).toBe(true);
        }
        expect(() => hand.standIn(0)).toThrow("no seat may move");
      } finally {
        hand.free();
      }
    }
    expect([...seen].sort()).toEqual([CALL, CHECK, FOLD].sort());
    expect(decisions).toBe(9_571);
    expect(equal).toBe(42);
  });
});

function oldStandIn(v: PokerView, seat: number): number {
  if (v.toCall === 0) return CHECK;
  const others = v.folded.map((f, i) => (!f && i !== seat ? i : -1)).filter((i) => i >= 0);
  const allIn = others.every((i) => v.stacks[i] === 0);
  const most = Math.max(0, ...others.map((i) => v.contributed[i]));
  return allIn && v.contributed[seat] >= most ? CALL : FOLD;
}
