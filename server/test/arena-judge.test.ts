import { describe, expect, it } from "vitest";
import { core, judgeArena } from "../src/core";
import { ARENA_LOG_MAX, ARENA_ROUND_TICKS, ARENA_SEATS } from "../src/gen/proto";
import parity from "./fixtures/arena-parity.json";
import wire from "./fixtures/arena-wire.json";

const fixture = parity as unknown as { rounds: string[]; changes: [number, number, number, number, number, string][]; points: [number, number, number][] };
const logs = fixture.rounds.map((hex) => Uint8Array.from(hex.match(/../g) ?? [], (byte) => parseInt(byte, 16)));

function changed(log: Uint8Array, at: number, xor: number, len: number): Uint8Array {
  const bytes = new Uint8Array(len);
  bytes.set(log.subarray(0, len));
  if (at < Math.min(log.length, len)) bytes[at] ^= xor;
  return bytes;
}

const answer = (log: Uint8Array, sealed: number) => String(judgeArena(log, sealed === 1));

describe("the bomb arena's judge in the server's wasm is the crate run natively", () => {
  it("judges the fixture's rounds, and every changed copy of them, as the crate did", () => {
    expect([logs.length, fixture.changes.length]).toEqual([6, 204]);
    const refusals = new Set<string>();
    for (const [round, at, xor, len, sealed, want] of fixture.changes) {
      expect(answer(changed(logs[round], at, xor, len), sealed), `round ${round}, byte ${at} xor ${xor}, ${len} bytes, sealed ${sealed}`).toBe(want);
      if (!want.startsWith("{")) refusals.add(want);
    }
    expect([...refusals].sort()).toEqual(["-1", "-2", "-3", "-4"]);
  });

  it("names each seat's place, the ticks, the end hash and the seats a bot played", () => {
    const toTheClock = JSON.parse(answer(logs[3], 1)) as { ranks: number[]; ticks: number; hash: string; bots: number };
    expect([logs[3].length, toTheClock.ranks.length, toTheClock.ticks, toTheClock.hash.length, toTheClock.bots]).toEqual([ARENA_LOG_MAX, ARENA_SEATS, ARENA_ROUND_TICKS, 16, 0]);
    expect((JSON.parse(answer(logs[4], 1)) as { bots: number }).bots).toBe(0b110);
  });

  it("never hands the module more bytes than it made room for", () => {
    expect([judgeArena(new Uint8Array(ARENA_LOG_MAX + 4096), true), judgeArena(new Uint8Array(0), false)]).toEqual([-2, -1]);
    expect([core().ar_in_ptr(ARENA_LOG_MAX + 2), core().ar_in_ptr(0xffffffff)]).toEqual([0, 0]);
    expect(core().ar_in_ptr(ARENA_LOG_MAX + 1)).not.toBe(0);
  });

  it("gives the points the crate gives, at most 23 a seat and 32 a round", () => {
    const unpack = (packed: number) => [0, 8, 16, 24].map((bit) => (packed >>> bit) & 255);
    for (const [ranks, own, packed] of fixture.points) {
      expect(core().ar_points(ranks, own) >>> 0, `ranks ${ranks.toString(16)}, own ${own}`).toBe(packed);
      expect(Math.max(...unpack(packed))).toBeLessThanOrEqual(23);
      expect(unpack(packed).reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(32);
    }
  });
});

describe("the arena's wire as crates/proto writes it", () => {
  it("holds what a client and a room send, and what no writer writes: PR 4's room reader must read every sent sample and refuse every other; until then they are only counted", () => {
    const samples = wire as { sent: Record<string, unknown>[]; refused: Record<string, unknown>[]; mistyped: Record<string, unknown>[] };
    expect(samples.sent.map((m) => m.t)).toEqual(["in", "in", "in", "tick", "tick", "tick"]);
    for (const m of samples.sent) expect(String(m.i)).toMatch(/^(\d\d){0,4}$/);
    expect([samples.refused.length, samples.mistyped.length]).toEqual([24, 2]);
  });
});
