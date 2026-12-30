import { describe, expect, it } from "vitest";
import { ABI, ARENA_REPLAY_MOST, ARENA_ROUNDS_MOST, ArenaRound, core, coreGeneration, guarded, judgeArena } from "../src/core";
import { ARENA_LOG_MAX, ARENA_MAPS, ARENA_ROUND_TICKS } from "../src/gen/proto";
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
const fresh = (round: number) => new ArenaRound(logs[round][1], logs[round][2], logs[round][3]);

function trap(): void {
  expect(() =>
    guarded(() => {
      throw new WebAssembly.RuntimeError("unreachable");
    }),
  ).toThrow(WebAssembly.RuntimeError);
}

describe("a round stepped a tick at a time in the server's wasm is the crate stepped natively", () => {
  it("is in every state the crate was in, tick for tick, and ends in the judge's verdict", () => {
    expect([ABI, logs.length, fixture.steps.length, fixture.refusals.length]).toEqual([18, 8, 64, 288]);
    for (const [index, log] of logs.entries()) {
      const round = fresh(index);
      const ticks = played[index].length / 2;
      for (const [, at, want] of fixture.steps.filter(([r]) => r === index)) {
        while (round.state().tick < at) round.replay(played[index], at);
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
      while (round.state().tick < at) round.replay(played[index], at);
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

  it("is for 2 to 4 seats; ar_free gives a handle back to the next round, and a freed round steps and reads no more", () => {
    for (const seats of [0, 1, 5, 256, -1]) expect(() => new ArenaRound(seats, 0, 0), `${seats} seats`).toThrow(RangeError);
    for (const map of [ARENA_MAPS, 256, -1]) expect(() => new ArenaRound(2, map, 0), `map ${map}`).toThrow(RangeError);
    for (const animals of [0b010000, 0b11000000, 256, -1, 1.5, NaN]) expect(() => new ArenaRound(2, 0, animals), `animals ${animals} for two seats`).toThrow(RangeError);
    expect([core().ar_new(2, 0, 0b010000), core().ar_new(3, 0, 0b01000000), core().ar_new(2, 0, 1 << 8), core().ar_new(4, 0, 1 << 8), core().ar_new(4, 0, 0xffffff00)].map((h) => h >>> 0), "an animal for a seat that does not play, or a bit above the four seats'").toEqual([0xffffffff, 0xffffffff, 0xffffffff, 0xffffffff, 0xffffffff]);
    new ArenaRound(2, 0, 0b1111).free();
    new ArenaRound(4, 0, 255).free();
    const ex = core();
    const [h1, h2] = [ex.ar_new(2, 0, 0), ex.ar_new(3, ARENA_MAPS - 1, 0b100111)];
    ex.ar_free(h1);
    expect([ex.ar_new(4, 1, 255), ex.ar_step(h1, 0, 0) >= -1, ex.ar_state(99_999), ex.ar_step(99_999, 0, 0)]).toEqual([h1, true, -9, -9]);
    ex.ar_free(h1);
    ex.ar_free(h1);
    expect([ex.ar_state(h1), ex.ar_new(2, 0, 0)]).toEqual([-9, h1]);
    ex.ar_free(h1);
    ex.ar_free(h2);
    const [a, b] = [new ArenaRound(2, 0, 0), new ArenaRound(4, 0, 0)];
    a.step(1, 1);
    a.free();
    const c = new ArenaRound(3, 0, 0);
    expect(() => a.step(1, 1)).toThrow("ar_step gave -9");
    expect(() => a.state()).toThrow("no such round: it was freed");
    a.free();
    expect([c.state().tick, b.state().tick, c.players]).toEqual([0, 0, 3]);
    b.free();
    c.free();
  });

  it("replays at most ARENA_REPLAY_MOST ticks a call, never past the log, and throws on a tick its round refuses", () => {
    const round = fresh(0);
    expect([round.replay(played[0], 10_000), round.replay(played[0], 10_000), ARENA_REPLAY_MOST]).toEqual([200, 400, 200]);
    const short = played[0].slice(0, 2 * 450);
    while (round.state().tick < 450) round.replay(short, 10_000);
    expect([round.replay(short, 10_000), round.state().tick]).toEqual([450, 450]);
    const bad = Uint32Array.from(played[0]);
    bad[2 * 450] = 1 << 24;
    expect(() => round.replay(bad, 10_000)).toThrow("the log's tick 450 is refused");
    expect(round.state().tick).toBe(450);
    round.free();
  });

  it("past ARENA_ROUNDS_MOST rounds never freed, the next round throws the module away, so the leaked ones go and every live room steps again", () => {
    const leaked = Array.from({ length: ARENA_ROUNDS_MOST }, () => new ArenaRound(2, 0, 0));
    const before = coreGeneration();
    const next = new ArenaRound(2, 0, 0);
    expect([coreGeneration(), leaked.every((r) => r.lost), next.lost, next.state().tick]).toEqual([before + 1, true, false, 0]);
    next.free();
  });
});

describe("a trap in the module loses every round in the isolate, and none of them is voided", () => {
  it("two rooms' rounds are lost together, step no more, and are each stepped again from their own log, a few hundred ticks an event, to where they were and on to the judge's verdict", () => {
    const rooms = [
      { index: 0, at: 720, round: fresh(0) },
      { index: 4, at: 480, round: fresh(4) },
    ];
    for (const room of rooms) while (room.round.state().tick < room.at) room.round.replay(played[room.index], room.at);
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
        const next = room.round.replay(played[room.index], room.at);
        expect(next - tick).toBeLessThanOrEqual(ARENA_REPLAY_MOST);
        tick = next;
      }
      expect(events).toBe(Math.ceil(room.at / ARENA_REPLAY_MOST));
      const want = fixture.steps.find(([r, at]) => r === room.index && at === room.at)!;
      expect(room.round.state(), `round ${room.index} stepped again to ${room.at}`).toEqual(JSON.parse(want[2]));
      const ticks = played[room.index].length / 2;
      while (!room.round.state().over) room.round.replay(played[room.index], ticks);
      const verdict = JSON.parse(String(judgeArena(logs[room.index], true))) as { ranks: number[]; hash: string };
      expect([room.round.state().ranks, room.round.state().hash]).toEqual([verdict.ranks, verdict.hash]);
      room.round.free();
    }
    expect(core().tl_abi_version()).toBe(ABI);
  });
});
