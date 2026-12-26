import { describe, expect, it } from "vitest";
import { REQUEST_SPLIT, TABLE_LIMITS, tableBudgets } from "../src/limits/budgets";

const production = {
  writes: TABLE_LIMITS.writesAllTablesDay,
  stop: TABLE_LIMITS.writesStopDay,
  d1Rows: TABLE_LIMITS.d1RowsAllTablesDay,
  requests: TABLE_LIMITS.requestsAllTablesDay,
  requestsStop: TABLE_LIMITS.requestsStopDay,
  guestShare: TABLE_LIMITS.requestsPerGuestDay,
  signedInShare: TABLE_LIMITS.requestsPerSignedInDay,
  addressShare: TABLE_LIMITS.requestsPerAddressDay,
  arenaRequests: TABLE_LIMITS.arenaRequestsDay,
  arenaAwakeMs: TABLE_LIMITS.arenaAwakeMsDay,
  arenaOutside: TABLE_LIMITS.arenaOutsideDay,
  arenaD1Rows: TABLE_LIMITS.arenaD1RowsDay,
  arenaOpens: TABLE_LIMITS.arenaOpensDay,
  arenaOpensKey: TABLE_LIMITS.arenaOpensPerKeyDay,
};
const ALL = ["TABLE_WRITES_DAY", "TABLE_WRITES_STOP_DAY", "TABLE_D1_ROWS_DAY", "TABLE_REQUESTS_DAY", "TABLE_REQUESTS_STOP_DAY", "TABLE_REQUESTS_GUEST_DAY", "TABLE_REQUESTS_SIGNED_IN_DAY", "TABLE_REQUESTS_ADDRESS_DAY", "ARENA_REQUESTS_DAY", "ARENA_AWAKE_MS_DAY", "ARENA_OUTSIDE_DAY", "ARENA_D1_ROWS_DAY", "ARENA_OPENS_DAY", "ARENA_OPENS_KEY_DAY"];
const every = (value: string) => Object.fromEntries(ALL.map((k) => [k, value]));

describe("a deployment's budgets at all tables (tableBudgets)", () => {
  it("vars left out give production's lines: the owner's split with the arena switched on", () => {
    expect(tableBudgets({})).toEqual(production);
    expect(production).toEqual({ writes: 80_000, stop: 90_000, d1Rows: 25_000, requests: 30_000, requestsStop: 35_000, guestShare: 2_000, signedInShare: 5_000, addressShare: 7_500, arenaRequests: 40_000, arenaAwakeMs: 21_875_000, arenaOutside: 8_000, arenaD1Rows: 10_000, arenaOpens: 240, arenaOpensKey: 48 });
  });

  it("the PoC's vars give its own small lines", () => {
    expect(
      tableBudgets({ TABLE_WRITES_DAY: "5000", TABLE_WRITES_STOP_DAY: "6000", TABLE_D1_ROWS_DAY: "2000", TABLE_REQUESTS_DAY: "2500", TABLE_REQUESTS_STOP_DAY: "3000", TABLE_REQUESTS_GUEST_DAY: "600", TABLE_REQUESTS_SIGNED_IN_DAY: "700", TABLE_REQUESTS_ADDRESS_DAY: "1200", ARENA_REQUESTS_DAY: "2430", ARENA_OUTSIDE_DAY: "1000", ARENA_D1_ROWS_DAY: "1000", ARENA_OPENS_DAY: "48", ARENA_OPENS_KEY_DAY: "48" }),
    ).toEqual({
      writes: 5_000,
      stop: 6_000,
      d1Rows: 2_000,
      requests: 2_500,
      requestsStop: 3_000,
      guestShare: 600,
      signedInShare: 700,
      addressShare: 1_200,
      arenaRequests: 2_430,
      arenaAwakeMs: REQUEST_SPLIT.arenaAwakeMs,
      arenaOutside: 1_000,
      arenaD1Rows: 1_000,
      arenaOpens: 48,
      arenaOpensKey: 48,
    });
  });

  it("a var set to anything but a positive whole number gives 0: a typo stops the tables, it never lifts their budget", () => {
    for (const bad of ["", "0", "-5", "2,000", "2000.5", "2e3", " 2000", "abc", "0x10", "+2000"]) {
      expect(tableBudgets(every(bad)), bad).toEqual({ writes: 0, stop: 0, d1Rows: 0, requests: 0, requestsStop: 0, guestShare: 0, signedInShare: 0, addressShare: 0, arenaRequests: 0, arenaAwakeMs: 0, arenaOutside: 0, arenaD1Rows: 0, arenaOpens: 0, arenaOpensKey: 0 });
    }
  });

  it("no var goes above production's line, the arena's included", () => {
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
    expect(tableBudgets({ ARENA_AWAKE_MS_DAY: "2600000" })).toEqual({ ...production, arenaAwakeMs: 2_600_000 });
    expect(tableBudgets({ ARENA_REQUESTS_DAY: "3200", ARENA_AWAKE_MS_DAY: "2600000" })).toEqual({ ...production, arenaRequests: 3_200, arenaAwakeMs: 2_600_000 });
    for (const typo of ["3,200", "oops"]) expect(tableBudgets({ ARENA_REQUESTS_DAY: typo, ARENA_AWAKE_MS_DAY: typo }), typo).toEqual({ ...production, arenaRequests: 0, arenaAwakeMs: 0 });
    expect(tableBudgets({ ARENA_D1_ROWS_DAY: "1000" })).toEqual({ ...production, arenaD1Rows: 1_000 });
    expect(tableBudgets({ TABLE_REQUESTS_ADDRESS_DAY: "1200" })).toEqual({ ...production, addressShare: 1_200 });
    expect(tableBudgets({ ARENA_OPENS_DAY: "80" })).toEqual({ ...production, arenaOpens: 80 });
    expect(tableBudgets({ ARENA_OPENS_KEY_DAY: "40" })).toEqual({ ...production, arenaOpensKey: 40 });
  });
});
