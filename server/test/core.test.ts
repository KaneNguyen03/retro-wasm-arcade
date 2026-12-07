import { afterAll, describe, expect, it } from "vitest";
import cardsWasm from "../src/cards.wasm";
import { ABI, core, coreGeneration, guarded, useModule } from "../src/core";
import trapWasm from "./trap.wasm";

describe("the one wasm loader", () => {
  afterAll(() => useModule(cardsWasm));

  it("tests with a module of two functions: the interface version, and a free that traps", () => {
    expect(WebAssembly.Module.imports(trapWasm)).toEqual([]);
    expect(WebAssembly.Module.exports(trapWasm)).toEqual([
      { name: "tl_abi_version", kind: "function" },
      { name: "tl_free", kind: "function" },
    ]);
  });

  it("throws the module away after a trap and makes it afresh on the next call", () => {
    useModule(trapWasm);
    const before = coreGeneration();
    const first = core();
    expect(first.tl_abi_version()).toBe(ABI);
    expect(() => guarded(() => core().tl_free(0))).toThrow(WebAssembly.RuntimeError);
    expect(coreGeneration()).toBe(before + 1);
    const second = core();
    expect(second).not.toBe(first);
    expect(guarded(() => second.tl_abi_version())).toBe(ABI);
    expect(() => guarded(() => { throw new Error("not a trap"); })).toThrow("not a trap");
    expect(core()).toBe(second);
    expect(coreGeneration()).toBe(before + 1);
  });

  it("loads the server's own module again after the test module", () => {
    useModule(cardsWasm);
    expect([core().tl_abi_version(), typeof core().tl_new]).toEqual([ABI, "function"]);
  });
});
