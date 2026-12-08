import { afterAll, describe, expect, it } from "vitest";
import coreWasm from "../src/core.wasm";
import { ABI, core, coreGeneration, guarded, useModule } from "../src/core";
import abi6Wasm from "./abi6.wasm";
import echoWasm from "./echo.wasm";
import paytrapWasm from "./paytrap.wasm";
import trapWasm from "./trap.wasm";

describe("the one wasm loader", () => {
  afterAll(() => useModule(coreWasm));

  it("tests with modules that name their interface version and trap in every other function", () => {
    const fns = (...names: string[]) => names.map((name) => ({ name, kind: "function" }));
    expect([trapWasm, echoWasm, paytrapWasm, abi6Wasm].map((m) => WebAssembly.Module.imports(m))).toEqual([[], [], [], []]);
    const both = fns("tl_abi_version", "tl_free", "run_points", "vn_day", "vn_week", "vn_week_start", "run_judge", "st_in_ptr", "st_payouts");
    expect([WebAssembly.Module.exports(trapWasm), WebAssembly.Module.exports(echoWasm)]).toEqual([both, both]);
    expect(WebAssembly.Module.exports(paytrapWasm)).toEqual([{ name: "memory", kind: "memory" }, ...fns("tl_abi_version", "vn_day", "vn_week", "st_in_ptr", "st_payouts")]);
    expect(WebAssembly.Module.exports(abi6Wasm)).toEqual(fns("tl_abi_version", "tl_free"));
  });

  it("throws the module away after a trap and makes it afresh on the next call", () => {
    const swapped = coreGeneration();
    useModule(trapWasm);
    expect(coreGeneration()).toBe(swapped + 1);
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

  it("refuses a module of another interface version, and keeps refusing", () => {
    useModule(abi6Wasm);
    expect(() => core()).toThrow(`core.wasm speaks interface 6, this server ${ABI}`);
    expect(() => core()).toThrow("interface 6");
  });

  it("loads the server's own module again after the test module", () => {
    useModule(coreWasm);
    expect([core().tl_abi_version(), typeof core().tl_new]).toEqual([ABI, "function"]);
  });
});
