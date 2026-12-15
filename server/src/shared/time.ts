import { core, guarded } from "../core";
import { DAY_MS } from "../gen/proto";
export { VN_OFFSET_MS } from "../gen/proto";

function wholeMs(ms: number): number {
  if (!Number.isInteger(ms) || Math.abs(ms) >= 2 ** 43) throw new RangeError(`not a time in whole ms below 2^43: ${ms}`);
  return ms;
}

/** Day number since 1970 on the Vietnam clock (`proto::day_of`, in the server's wasm); `nowMs` whole ms below 2^43. */
export function dayOf(nowMs: number): number {
  const ms = wholeMs(nowMs);
  return guarded(() => core().vn_day(ms));
}

/** Monday-based week number on the Vietnam clock (`proto::week_of`, in the server's wasm); `nowMs` as for `dayOf`. */
export function weekOf(nowMs: number): number {
  const ms = wholeMs(nowMs);
  return guarded(() => core().vn_week(ms));
}

/** When week `week` starts (Monday 00:00 in Vietnam), in ms since 1970 UTC (`proto::week_start`, in the server's wasm); a whole week below 2^14. */
export function weekStart(week: number): number {
  if (!Number.isInteger(week) || Math.abs(week) >= 2 ** 14) throw new RangeError(`not a week below 2^14: ${week}`);
  return guarded(() => core().vn_week_start(week));
}

/** Day number since 1970 on the UTC clock: Cloudflare's day, whose free-plan limits reset at 00:00 UTC (07:00 in Vietnam). */
export function utcDayOf(nowMs: number): number {
  return Math.floor(nowMs / DAY_MS);
}
