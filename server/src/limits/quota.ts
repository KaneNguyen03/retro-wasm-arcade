import { DAY_MS } from "../gen/proto";

// D1's texts: https://developers.cloudflare.com/d1/observability/debug-d1/ ("Free tier and storage limit errors").
const D1_DAILY = /exceeded D1's free tier daily row (read|write) limit/i;
// Durable Objects publish no text ("further operations of that type will fail with an error",
// https://developers.cloudflare.com/durable-objects/platform/pricing/); these are the ones reported (docs/backend.md, "The daily limit").
const DO_DAILY = /Exceeded allowed (rows read|rows written|volume of requests|duration) in Durable Objects free tier/i;

function textsOf(e: unknown): string[] {
  if (typeof e === "string") return [e];
  if (!e || typeof e !== "object") return [];
  const out: string[] = [];
  const message = (e as { message?: unknown }).message;
  if (typeof message === "string") out.push(message);
  const cause = (e as { cause?: { message?: unknown } }).cause;
  if (cause && typeof cause === "object" && typeof cause.message === "string") out.push(cause.message);
  return out;
}

/**
 * Which of the free plan's daily quotas an error says is spent, from
 * Cloudflare's own texts: D1's row reads or writes (`"d1"`), or a Durable
 * Object's rows, requests or duration (`"do"`). Null for every other error,
 * the storage-size ones included (they do not reset at 00:00 UTC).
 */
export function dailyLimitOf(e: unknown): "d1" | "do" | null {
  for (const text of textsOf(e)) {
    if (D1_DAILY.test(text)) return "d1";
    if (DO_DAILY.test(text)) return "do";
  }
  return null;
}

/** When the free plan's daily quotas reset after `now`: the next 00:00 UTC (07:00 in Vietnam), in ms since 1970. */
export function quotaResetAt(now: number): number {
  return (Math.floor(now / DAY_MS) + 1) * DAY_MS;
}
