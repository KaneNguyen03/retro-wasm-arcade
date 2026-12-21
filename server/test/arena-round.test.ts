import { describe, expect, it } from "vitest";
import { ABI, ArenaRound, core, coreGeneration, guarded, judgeArena } from "../src/core";
import { ARENA_LOG_MAX, ARENA_ROUND_TICKS } from "../src/gen/proto";
import parity from "./fixtures/arena-parity.json";

const fixture = parity as unknown as { rounds: string[]; steps: [number, number, string][]; refusals: [number, number, number, number, number][] };
const logs = fixture.rounds.map((hex) => Uint8Array.from(hex.match(/../g) ?? [], (byte) => parseInt(byte, 16)));
const TICK = 7;
const HEAD = ARENA_LOG_MAX - TICK * ARENA_ROUND_TICKS;

function pairs(log: Uint8Array): Uint32Array {
  const out = new Uint32Array((2 * (log.length - HEAD)) / TICK);
  const view = new DataView(log.buffer, log.byteOffset);
  for (let tick = 0; 2 * tick < out.length; tick++) {
    const at = HEAD + TICK * tick;
    out[2 * tick] = log[at] | (log[at + 1] << 8) | (log[at + 2] << 16);
    out[2 * tick + 1] = view.getUint32(at + 3, true);
  }
  return out;
}

const played = logs.map(pairs);
const fresh = (round: number) => new ArenaRound(logs[round][1]);

function trap(): void {
  expect(() =>
    guarded(() => {
      throw new WebAssembly.RuntimeError("unreachable");
    }),
  ).toThrow(WebAssembly.RuntimeError);
}

describe("a round stepped a tick at a time in the server's wasm is the crate stepped natively", () => {
  it("is in every state the crate was in, tick for tick, and ends in the judge's verdict", () => {
    expect([ABI, logs.length, fixture.steps.length, fixture.refusals.length]).toEqual([16, 6, 54, 144]);
    for (const [index, log] of logs.entries()) {
      const round = fresh(index);
      const ticks = played[index].length / 2;
      for (const [, at, want] of fixture.steps.filter(([r]) => r === index)) {
        expect(round.replay(played[index], ticks, at - round.state().tick)).toBe(at);
        expect(round.state(), `round ${index} after ${at} ticks`).toEqual(JSON.parse(want));
      }
      const end = round.state();
      const verdict = JSON.parse(String(judgeArena(log, true))) as { ranks: number[]; ticks: number; hash: string; bots: number };
      expect([end.over, end.tick, end.ranks, end.hash, end.bots]).toEqual([true, verdict.ticks, verdict.ranks, verdict.hash, verdict.bots]);
      expect([round.step(1, 7), round.state()]).toEqual([true, end]);
      round.free();
    }
  });

  it("answers a tick that is not the log's as the crate did, and a refused one changes nothing", () => {
    const answers = new Set<number>();
    for (const [index, at, codes, random, want] of fixture.refusals) {
      const round = fresh(index);
      round.replay(played[index], at, at);
      const before = round.state();
      const got = round.step(codes, random);
      expect(got === null ? -1 : Number(got), `round ${index} after ${at} ticks, codes ${codes}`).toBe(want);
      if (want < 0) expect(round.state()).toEqual(before);
      else expect(round.state().tick).toBe(at + 1);
      answers.add(want);
      round.free();
    }
    expect([...answers].sort()).toEqual([-1, 0]);
  });

  it("is for 2 to 4 seats, and a handle given back goes to the next round", () => {
    for (const seats of [0, 1, 5, 256, -1]) expect(() => new ArenaRound(seats), `${seats} seats`).toThrow(RangeError);
    const [a, b] = [new ArenaRound(2), new ArenaRound(4)];
    a.step(1, 1);
    a.free();
    const c = new ArenaRound(3);
    expect(() => a.step(1, 1)).toThrow("ar_step gave -9");
    a.free();
    expect([c.state().tick, b.state().tick, c.players]).toEqual([0, 0, 3]);
    b.free();
    c.free();
  });
});

describe("a trap in the module loses every round in the isolate, and none of them is voided", () => {
  it("two rooms' rounds are lost together, step no more, and are each stepped again from their own log, a few hundred ticks an event, to where they were and on to the judge's verdict", () => {
    const rooms = [
      { index: 0, at: 720, round: fresh(0) },
      { index: 4, at: 480, round: fresh(4) },
    ];
    for (const room of rooms) room.round.replay(played[room.index], room.at, room.at);
    const before = coreGeneration();
    trap();
    expect([coreGeneration(), rooms.map((room) => room.round.lost)]).toEqual([before + 1, [true, true]]);
    for (const room of rooms) {
      expect(() => room.round.step(0, 0)).toThrow("lost");
      expect(() => room.round.state()).toThrow("lost");
    }
    const again = rooms.map((room) => ({ ...room, round: fresh(room.index) }));
    for (const room of rooms) room.round.free();
    expect(again.map((room) => room.round.state().tick)).toEqual([0, 0]);
    for (const room of again) {
      let events = 0;
      for (let tick = 0; tick < room.at; events++) {
        const next = room.round.replay(played[room.index], room.at, 300);
        expect(next - tick).toBeLessThanOrEqual(300);
        tick = next;
      }
      expect(events).toBe(Math.ceil(room.at / 300));
      const want = fixture.steps.find(([r, at]) => r === room.index && at === room.at)!;
      expect(room.round.state(), `round ${room.index} stepped again to ${room.at}`).toEqual(JSON.parse(want[2]));
      const ticks = played[room.index].length / 2;
      room.round.replay(played[room.index], ticks, ticks);
      const verdict = JSON.parse(String(judgeArena(logs[room.index], true))) as { ranks: number[]; hash: string };
      expect([room.round.state().ranks, room.round.state().hash]).toEqual([verdict.ranks, verdict.hash]);
      room.round.free();
    }
    expect(core().tl_abi_version()).toBe(ABI);
  });
});
