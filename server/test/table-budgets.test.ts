import { describe, expect, it } from "vitest";
import { TABLE_LIMITS, tableBudgets } from "../src/limits/budgets";

const production = {
  writes: TABLE_LIMITS.writesAllTablesDay,
  stop: TABLE_LIMITS.writesStopDay,
  d1Rows: TABLE_LIMITS.d1RowsAllTablesDay,
  requests: TABLE_LIMITS.requestsAllTablesDay,
  requestsStop: TABLE_LIMITS.requestsStopDay,
  arenaRequests: TABLE_LIMITS.arenaRequestsDay,
};
const ALL = ["TABLE_WRITES_DAY", "TABLE_WRITES_STOP_DAY", "TABLE_D1_ROWS_DAY", "TABLE_REQUESTS_DAY", "TABLE_REQUESTS_STOP_DAY", "ARENA_REQUESTS_DAY"];
const every = (value: string) => Object.fromEntries(ALL.map((k) => [k, value]));

describe("a deployment's budgets at all tables (tableBudgets)", () => {
  it("vars left out give production's lines", () => {
    expect(tableBudgets({})).toEqual(production);
  });

  it("the PoC's vars give its own small lines", () => {
    expect(tableBudgets({ TABLE_WRITES_DAY: "5000", TABLE_WRITES_STOP_DAY: "6000", TABLE_D1_ROWS_DAY: "2000", TABLE_REQUESTS_DAY: "2500", TABLE_REQUESTS_STOP_DAY: "3000", ARENA_REQUESTS_DAY: "2430" })).toEqual({
      writes: 5_000,
      stop: 6_000,
      d1Rows: 2_000,
      requests: 2_500,
      requestsStop: 3_000,
      arenaRequests: 2_430,
    });
  });

  it("a var set to anything but a positive whole number gives 0: a typo stops the tables, it never lifts their budget", () => {
    for (const bad of ["", "0", "-5", "2,000", "2000.5", "2e3", " 2000", "abc", "0x10", "+2000"]) {
      expect(tableBudgets(every(bad)), bad).toEqual({ writes: 0, stop: 0, d1Rows: 0, requests: 0, requestsStop: 0, arenaRequests: 0 });
    }
  });

  it("no var goes above production's line", () => {
    expect(tableBudgets(every("99999999"))).toEqual(production);
  });

  it("the deal line never sits above the stop, nor the request line above its stop", () => {
    expect(tableBudgets({ TABLE_WRITES_STOP_DAY: "6000" })).toEqual({ ...production, writes: 6_000, stop: 6_000 });
    expect(tableBudgets({ TABLE_WRITES_DAY: "5000", TABLE_WRITES_STOP_DAY: "oops" })).toEqual({ ...production, writes: 0, stop: 0 });
    expect(tableBudgets({ TABLE_REQUESTS_STOP_DAY: "3000" })).toEqual({ ...production, requests: 3_000, requestsStop: 3_000 });
    expect(tableBudgets({ TABLE_REQUESTS_DAY: "2500", TABLE_REQUESTS_STOP_DAY: "oops" })).toEqual({ ...production, requests: 0, requestsStop: 0 });
  });

  it("each var stands alone", () => {
    expect(tableBudgets({ TABLE_D1_ROWS_DAY: "2000" })).toEqual({ ...production, d1Rows: 2_000 });
    expect(tableBudgets({ TABLE_WRITES_DAY: "oops" })).toEqual({ ...production, writes: 0 });
    expect(tableBudgets({ TABLE_REQUESTS_DAY: "oops" })).toEqual({ ...production, requests: 0 });
    expect(tableBudgets({ ARENA_REQUESTS_DAY: "2430" })).toEqual({ ...production, arenaRequests: 2_430 });
  });
});
