// Days and weeks on the Asia/Ho_Chi_Minh clock. Vietnam keeps UTC+7 all year
// (no daylight saving), so a fixed offset is exact.
//
// Week numbers use the same rule as `week_of` in src/points.rs: Monday-based
// weeks counted from the week of 1 January 1970 (a Thursday), so week n runs
// from Monday 00:00 to Sunday 24:00 in Vietnam.

export const VN_OFFSET_MS = 7 * 3600 * 1000;
const DAY_MS = 86_400_000;

/** Day number since 1970 on the Vietnam clock. */
export function dayOf(nowMs: number): number {
  return Math.floor((nowMs + VN_OFFSET_MS) / DAY_MS);
}

/** Day number since 1970 on the UTC clock: Cloudflare's day, whose free-plan limits reset at 00:00 UTC (07:00 in Vietnam). */
export function utcDayOf(nowMs: number): number {
  return Math.floor(nowMs / DAY_MS);
}

/** Monday-based week number on the Vietnam clock. */
export function weekOf(nowMs: number): number {
  return Math.floor((dayOf(nowMs) + 3) / 7);
}

/** When week `week` starts (Monday 00:00 in Vietnam), in ms since 1970 UTC. */
export function weekStart(week: number): number {
  return (week * 7 - 3) * DAY_MS - VN_OFFSET_MS;
}
