import { describe, expect, it } from "vitest";
import { TABLE_LIMITS, tableBudgets } from "../src/tables/config";

const production = { writes: TABLE_LIMITS.writesAllTablesDay, stop: TABLE_LIMITS.writesStopDay, d1Rows: TABLE_LIMITS.d1RowsAllTablesDay };

describe("a deployment's budgets at all tables (tableBudgets)", () => {
  it("vars left out give production's lines", () => {
    expect(tableBudgets({})).toEqual(production);
  });

  it("the PoC's vars give its own small lines", () => {
    expect(tableBudgets({ TABLE_WRITES_DAY: "5000", TABLE_WRITES_STOP_DAY: "6000", TABLE_D1_ROWS_DAY: "2000" })).toEqual({ writes: 5_000, stop: 6_000, d1Rows: 2_000 });
  });

  it("a var set to anything but a positive whole number gives 0: a typo stops the tables, it never lifts their budget", () => {
    for (const bad of ["", "0", "-5", "2,000", "2000.5", "2e3", " 2000", "abc", "0x10", "+2000"]) {
      expect(tableBudgets({ TABLE_WRITES_DAY: bad, TABLE_WRITES_STOP_DAY: bad, TABLE_D1_ROWS_DAY: bad }), bad).toEqual({ writes: 0, stop: 0, d1Rows: 0 });
    }
  });

  it("no var goes above production's line", () => {
    expect(tableBudgets({ TABLE_WRITES_DAY: "99999999", TABLE_WRITES_STOP_DAY: "99999999", TABLE_D1_ROWS_DAY: "99999999" })).toEqual(production);
  });

  it("the deal line never sits above the stop", () => {
    expect(tableBudgets({ TABLE_WRITES_STOP_DAY: "6000" })).toEqual({ ...production, writes: 6_000, stop: 6_000 });
    expect(tableBudgets({ TABLE_WRITES_DAY: "5000", TABLE_WRITES_STOP_DAY: "oops" })).toEqual({ ...production, writes: 0, stop: 0 });
  });

  it("each var stands alone", () => {
    expect(tableBudgets({ TABLE_D1_ROWS_DAY: "2000" })).toEqual({ ...production, d1Rows: 2_000 });
    expect(tableBudgets({ TABLE_WRITES_DAY: "oops" })).toEqual({ ...production, writes: 0 });
  });
});
