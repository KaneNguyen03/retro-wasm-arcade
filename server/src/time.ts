import { DAY_MS } from "./gen/proto";
export { dayOf, VN_OFFSET_MS, weekOf, weekStart } from "./gen/proto";

/** Day number since 1970 on the UTC clock: Cloudflare's day, whose free-plan limits reset at 00:00 UTC (07:00 in Vietnam). */
export function utcDayOf(nowMs: number): number {
  return Math.floor(nowMs / DAY_MS);
}
