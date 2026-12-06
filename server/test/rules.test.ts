// The rules in the server are the Rust crate's: the .wasm the table loads
// must play exactly like the crate run natively. server/test/fixtures/
// parity.json holds 96 whole hands, over a spread of the host's rule options, played natively by the crate's bots (made
// by `cargo run -p cards-wasm --example parity`; `cargo test` fails when it
// is stale); each is replayed here through src/tables/cards.wasm: the same
// deal, the same verdict on a random play before every move, the same bot
// choice, the same outcome, the same state after every move, the same end
// and settlement.
import { describe, expect, it } from "vitest";
import fixture from "./fixtures/parity.json";
import { decodeOutcome, Hand, PASS } from "../src/tables/rules";

interface Recorded {
  seed: string;
  starter: number;
  /** Seats dealt in, as a mask (two to four seats). */
  seated: number;
  /** The host's rule options (RULES). */
  rules: number;
  levels: number[];
  start: number;
  moves: [number, number, number, number, number, number, number, number, number][];
  end: Record<string, unknown>;
}

/** FNV-1a, 32 bits, as cards_wasm::parity::fnv. */
function fnv(s: string): number {
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(s)) {
    h ^= b;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

const REFUSAL_CODES: Record<string, number> = {
  hand_over: -1,
  not_your_turn: -2,
  not_in_hand: -3,
  not_a_combination: -4,
  must_include_lowest: -5,
  does_not_beat: -6,
  cannot_pass_lead: -7,
  no_finish_on_twos: -8,
};

describe("rules in wasm", () => {
  const hands = fixture as unknown as Recorded[];

  it("has the whole fixture", () => {
    expect(hands.length).toBe(96);
  });

  it("replays every recorded hand move for move", () => {
    let moves = 0;
    let refusals = 0;
    let autoPasses = 0;
    for (const rec of hands) {
      const seed = BigInt(rec.seed);
      const hand = new Hand(seed, rec.starter, rec.seated, rec.rules);
      expect(fnv(hand.viewText())).toBe(rec.start);
      rec.moves.forEach(([seat, move, out, probe, verdict, after, seen, auto, pass], ply) => {
        expect(hand.auto() ?? -2).toBe(auto);
        expect(hand.autoPass()).toBe(pass === 1);
        if (pass === 1) autoPasses += 1;
        const got = hand.check(seat, probe);
        expect(got === null ? 0 : REFUSAL_CODES[got]).toBe(verdict);
        if (got !== null) refusals += 1;
        expect(hand.bot(rec.levels[seat], seed ^ BigInt(ply))).toBe(move);
        const r = hand.apply(seat, move);
        expect(r.ok).toBe(true);
        if (r.ok) expect(r.outcome).toEqual(decodeOutcome(out));
        expect(fnv(hand.viewText())).toBe(after);
        // What one seat may see: the crate's SeatView, byte for byte.
        const watcher = [0, 1, 2, 3, 0, 1, 2].slice(ply % 4).find((s) => rec.seated & (1 << s))!;
        expect(fnv(hand.seatViewText(watcher))).toBe(seen);
        moves += 1;
      });
      const end = hand.view();
      expect(end).toEqual(rec.end);
      expect(end.over).toBe(true);
      expect(end.settlement!.reduce((a, b) => a + b, 0)).toBe(0);
      hand.free();
    }
    expect(moves).toBeGreaterThan(2500);
    expect(refusals).toBeGreaterThan(100);
    expect(autoPasses).toBeGreaterThan(0);
  });

  it("refuses rule options that mean nothing", () => {
    for (const bad of [96, 128, -1, 1.5, NaN]) expect(() => new Hand(1n, -1, 15, bad)).toThrow();
    const h = new Hand(1n, -1, 15, 0b0101011);
    expect(h.view().rules).toBe(0b0101011);
    h.free();
  });

  it("refuses illegal moves and changes nothing", () => {
    const hand = new Hand(12345n, -1);
    const v = hand.view();
    const seat = v.turn;
    const other = (seat + 1) % 4;
    const before = hand.viewText();
    expect(hand.apply(other, PASS)).toEqual({ ok: false, refusal: "not_your_turn" });
    expect(hand.apply(seat, PASS)).toEqual({ ok: false, refusal: "cannot_pass_lead" });
    expect(hand.apply(seat, v.hands[other])).toEqual({ ok: false, refusal: "not_in_hand" });
    expect(hand.apply(seat, 0.5)).toEqual({ ok: false, refusal: "bad_input" });
    expect(hand.apply(seat, 2 ** 53)).toEqual({ ok: false, refusal: "bad_input" });
    expect(hand.apply(9, PASS)).toEqual({ ok: false, refusal: "bad_input" });
    expect(hand.viewText()).toBe(before);
    // A seat's view holds its own hand and only counts of the others.
    for (let s = 0; s < 4; s++) {
      const sv = hand.seatView(s);
      expect(sv.hand).toBe(v.hands[s]);
      expect(sv.cardsLeft).toEqual([13, 13, 13, 13]);
      const text = hand.seatViewText(s);
      for (let o = 0; o < 4; o++) if (o !== s) expect(text).not.toContain(String(v.hands[o]));
    }
    // Legal moves are what check accepts.
    for (const m of hand.legal(seat)) expect(hand.check(seat, m)).toBeNull();
    hand.free();
  });
});
