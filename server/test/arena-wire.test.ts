import { describe, expect, it } from "vitest";
import { inputJson, isInput, isTickCode, readAnimal, readInput, readPick, readRoomMsg, readStart, readTick, tickJson } from "../../services/arena/src/wire";
import wire from "./fixtures/arena-wire.json";

const samples = wire as { sent: Record<string, unknown>[]; refused: Record<string, unknown>[]; mistyped: Record<string, unknown>[] };
const raw = (m: Record<string, unknown>) => JSON.stringify(m);

describe("the room's TypeScript reader is as strict as proto's writer", () => {
  const read = (text: string) => [readInput(text), readTick(text), readStart(text), readPick(text), readAnimal(text), readRoomMsg(text)] as const;

  it("reads every sent sample with exactly one reader, and writes it back byte for byte", () => {
    expect(samples.sent.length).toBe(30);
    expect(new Set(samples.sent.map((m) => m.t))).toEqual(new Set(["in", "tick", "start", "pick", "animal", "room", "step", "refused", "count", "over", "void", "end"]));
    for (const m of samples.sent) {
      const text = raw(m);
      const [input, tick, start, pick, animal, said] = read(text);
      const back = input ? inputJson(input) : tick ? tickJson(tick) : start ? `{"t":"start","bots":${start.bots}}` : pick ? `{"t":"pick","map":${pick.map}}` : animal ? `{"t":"animal","id":${animal.id}}` : JSON.stringify(said);
      expect([read(text).filter((x) => x !== null).length, back], text).toEqual([1, text]);
    }
  });

  it("refuses every refused sample, and every mistyped one, a number sent as a string among them", () => {
    expect([samples.refused.length, samples.mistyped.length]).toEqual([103, 8]);
    for (const m of [...samples.refused, ...samples.mistyped]) {
      expect(read(raw(m)), raw(m)).toEqual([null, null, null, null, null, null]);
    }
    expect(samples.mistyped.slice(0, 2).map(raw)).toEqual(['{"t":"in","i":"","k":"100","h":"0123456789abcdef"}', '{"t":"tick","n":"17","i":"00000000","r":0}']);
  });

  it("refuses a same-axis pair and every code no honest client writes, and anything not written exactly as the writer writes it", () => {
    const codes = Array.from({ length: 100 }, (_, c) => c);
    const plain = [0, 1, 2, 3, 4, 8, 9, 13, 14, 16, 17, 21, 22];
    const honest = [...plain, ...plain.map((c) => c + 25)];
    expect([codes.filter(isInput), codes.filter(isTickCode)]).toEqual([honest, [...honest, 50, 51, 52]]);
    for (const code of codes) {
      const text = `{"t":"in","i":"${String(code).padStart(2, "0").repeat(4)}"}`;
      expect(readInput(text) !== null, text).toBe(honest.includes(code));
      expect(readTick(`{"t":"tick","n":0,"i":"${String(code).padStart(2, "0")}000000","r":0}`) !== null, String(code)).toBe(honest.includes(code) || (code >= 50 && code < 53));
    }
    for (const text of ['{"t":"in","i":"06060606"}', '{"t":"in", "i":"01010101"}', '{"i":"01010101","t":"in"}', '{"t":"in","i":"01010101","x":1}', '{"t":"in","i":"01010101","k":1}', `{"t":"in","i":"${"0".repeat(200)}"}`, "[]", "null", "not json"]) {
      expect(readInput(text), text).toBeNull();
    }
    for (const text of ['{"t":"tick", "n":0,"i":"00000000","r":0}', '{"n":0,"t":"tick","i":"00000000","r":0}', '{"t":"tick","n":0,"i":"00000000","r":0,"x":1}', '{"t":"tick","n":0.0,"i":"00000000","r":0}']) {
      expect(readTick(text), text).toBeNull();
    }
    for (const text of ['{"t": "void"}', '{"k":1,"t":"step"}', '{"t":"step","k":1.0}', '{"t":"start", "bots":1}', '{"bots":1,"t":"start"}', '{"t":"start","bots":1.0}', '{"t":"pick", "map":1}', '{"map":1,"t":"pick"}', '{"t":"pick","map":1.0}', '{"t":"animal", "id":1}', '{"id":1,"t":"animal"}', '{"t":"animal","id":1.0}', '{"t":"animal","id":1,"id":2}', '{"t":"animal","id":01}']) {
      expect(read(text), text).toEqual([null, null, null, null, null, null]);
    }
    expect(tickJson({ n: 3, codes: [99, 6, 50, 52], random: 1 })).toBe('{"t":"tick","n":3,"i":"00005052","r":1}');
  });
});
