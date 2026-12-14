import { describe, expect, it } from "vitest";
import { dailyLimitOf, quotaResetAt } from "../src/limits/quota";
import { DAY } from "./helpers";
import { D1_READS, D1_WRITES, DO_TEXTS } from "./quota-texts";

describe("the daily free-plan quotas, told from Cloudflare's own texts", () => {
  it("tells D1's spent row reads and writes, with or without the D1_ERROR prefix, and through cause", () => {
    for (const text of [D1_READS, D1_WRITES]) {
      expect(dailyLimitOf(new Error(text)), text).toBe("d1");
      expect(dailyLimitOf(new Error(text.replace("D1_ERROR: ", "")))).toBe("d1");
      expect(dailyLimitOf(new Error("D1_ERROR", { cause: new Error(text) })), "the cause, before wrangler 3.1.1").toBe("d1");
    }
  });

  it("tells every spent Durable Object quota: rows read, rows written, requests, duration", () => {
    for (const text of DO_TEXTS) {
      expect(dailyLimitOf(new Error(text)), text).toBe("do");
      expect(dailyLimitOf(new Error(`Error: ${text}`)), "as a remote error's message").toBe("do");
    }
  });

  it("leaves every other error alone: storage size, a simulated D1 error, a CHECK, a message that only says daily, things that are not errors", () => {
    for (const other of [
      "D1_ERROR: Exceeded maximum DB size.",
      "D1_ERROR: Your account has exceeded D1's maximum account storage limit, please contact Cloudflare to raise your limit",
      "D1_ERROR: simulated",
      "D1_ERROR: CHECK constraint failed: used = 0",
      "that is all the hands for today: the daily limit",
      "Durable Object reset because its code was updated.",
    ]) {
      expect(dailyLimitOf(new Error(other)), other).toBeNull();
    }
    expect(dailyLimitOf(D1_WRITES), "a string thrown as is").toBe("d1");
    for (const value of [null, undefined, 42, {}, { message: 7 }]) expect(dailyLimitOf(value)).toBeNull();
  });

  it("resets at the next 00:00 UTC, 07:00 in Vietnam", () => {
    const midnight = Date.UTC(2026, 11, 11);
    expect(quotaResetAt(midnight - 1)).toBe(midnight);
    expect(quotaResetAt(midnight)).toBe(midnight + DAY);
    expect(quotaResetAt(midnight + 7 * 3_600_000)).toBe(midnight + DAY);
  });
});
