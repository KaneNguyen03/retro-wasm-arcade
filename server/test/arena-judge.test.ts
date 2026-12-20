import { describe, expect, it } from "vitest";
import { core, readOut } from "../src/core";
import { ARENA_LOG_MAX, ARENA_ROUND_OTHER_REQUESTS, ARENA_ROUND_REQUESTS, ARENA_SEATS, ARENA_SEAT_MESSAGES } from "../src/gen/proto";
import parity from "./fixtures/arena-parity.json";
import wire from "./fixtures/arena-wire.json";

const fixture = parity as { rounds: string[]; changes: [number, number, number, number, number, string][]; points: [number, number, number][] };
const logs = fixture.rounds.map((hex) => Uint8Array.from(hex.match(/../g) ?? [], (byte) => parseInt(byte, 16)));

function judged(log: Uint8Array, sealed: number): string {
  const ex = core();
  const cut = log.subarray(0, ARENA_LOG_MAX + 1);
  const at = ex.ar_in_ptr(cut.length);
  new Uint8Array(ex.memory.buffer, at, cut.length).set(cut);
  const answer = ex.ar_judge(sealed);
  return answer < 0 ? String(answer) : readOut(answer);
}

function changed(log: Uint8Array, at: number, xor: number, len: number): Uint8Array {
  const bytes = new Uint8Array(len);
  bytes.set(log.subarray(0, len));
  if (at < len) bytes[at] = (at < log.length ? log[at] : 0) ^ xor;
  return bytes;
}

describe("the bomb arena's judge in the server's wasm is the crate run natively", () => {
  it("judges the fixture's rounds, and every changed copy of them, as the crate did", () => {
    expect([logs.length, fixture.changes.length]).toEqual([4, 132]);
    const refusals = new Set<string>();
    for (const [round, at, xor, len, sealed, want] of fixture.changes) {
      expect(judged(changed(logs[round], at, xor, len), sealed), `round ${round}, byte ${at} xor ${xor}, ${len} bytes, sealed ${sealed}`).toBe(want);
      if (!want.startsWith("{")) refusals.add(want);
    }
    expect([...refusals].sort()).toEqual(["-1", "-2", "-3", "-4"]);
  });

  it("a whole round to the clock is the longest log, and its answer names each seat's place", () => {
    expect(logs[3].length).toBe(ARENA_LOG_MAX);
    const verdict = JSON.parse(judged(logs[3], 1)) as { ranks: number[]; ticks: number; hash: string };
    expect([verdict.ranks.length, verdict.ticks, verdict.hash.length]).toEqual([ARENA_SEATS, 2400, 16]);
    expect(judged(new Uint8Array(ARENA_LOG_MAX + 4096), 1)).toBe("-2");
    expect(judged(new Uint8Array(0), 0)).toBe("-1");
  });

  it("gives the points the crate gives, at most 23 a seat and 32 a round", () => {
    const unpack = (packed: number) => [0, 8, 16, 24].map((bit) => (packed >>> bit) & 255);
    for (const [ranks, own, packed] of fixture.points) {
      expect(core().ar_points(ranks, own) >>> 0, `ranks ${ranks.toString(16)}, own ${own}`).toBe(packed);
      expect(Math.max(...unpack(packed))).toBeLessThanOrEqual(23);
      expect(unpack(packed).reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(32);
    }
    expect(unpack(core().ar_points(0x4321, 15))).toEqual([23, 6, 3, 0]);
    expect(unpack(core().ar_points(0x4321, 0))).toEqual([0, 0, 0, 0]);
  });
});

describe("the arena's wire as crates/proto writes it", () => {
  it("is plain JSON: an input with its codes and now and then a hash, a tick with a code a seat", () => {
    const messages = wire as Record<string, unknown>[];
    expect(messages).toEqual([
      { t: "in", i: "04449900" },
      { t: "in", i: "16", k: 100, h: "0123456789abcdef" },
      { t: "in", i: "", k: 2400, h: "ffffffffffffffff" },
      { t: "tick", n: 0, i: "0000", r: 0 },
      { t: "tick", n: 17, i: "0409", r: 7 },
      { t: "tick", n: 2399, i: "9935", r: 4294967295 },
    ]);
  });

  it("a round counts as its seats' caps and its other requests", () => {
    expect([ARENA_SEAT_MESSAGES, ARENA_ROUND_OTHER_REQUESTS, ARENA_ROUND_REQUESTS]).toEqual([290, 30, 1190]);
    expect(ARENA_ROUND_REQUESTS).toBe(ARENA_SEATS * ARENA_SEAT_MESSAGES + ARENA_ROUND_OTHER_REQUESTS);
  });
});
