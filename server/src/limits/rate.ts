import type { Env } from "../index";
import { HOUR_MS, LIMITS } from "../shared/config";
import { newId, sha256 } from "../shared/crypto";
import { clientIp, HttpError } from "../shared/http";
import { tableAddress } from "./tables";

let saltCache: string | null = null;

/** The salt for IP hashes: random, made on first use, kept in `meta`. */
async function ipSalt(db: D1Database): Promise<string> {
  if (saltCache) {
    return saltCache;
  }
  const fresh = newId() + newId();
  await db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('ip_salt', ?)").bind(fresh).run();
  const row = await db.prepare("SELECT value FROM meta WHERE key = 'ip_salt'").first<{ value: string }>();
  saltCache = row ? row.value : fresh;
  return saltCache;
}

/** The request's address hashed with the salt: by "ip" the IPv4 address or the IPv6 /64, by "network" the IPv6 /56 the daily shares count by (`tableAddress`). */
export async function ipHashOf(env: Env, req: Request, by: "ip" | "network" = "ip"): Promise<string> {
  return (await sha256((await ipSalt(env.DB)) + (by === "network" ? tableAddress(req) : clientIp(req)))).slice(0, 32);
}

/** Whether this address is already past a per-IP hourly limit (counts nothing). */
export async function overIpLimit(env: Env, req: Request, kind: string, max: number, now: number): Promise<boolean> {
  const ipHash = await ipHashOf(env, req);
  const row = await env.DB.prepare("SELECT count FROM rate_limits WHERE key = ? AND window_start = ?")
    .bind(`${kind}:${ipHash}`, Math.floor(now / HOUR_MS))
    .first<{ count: number }>();
  return !!row && row.count >= max;
}

/** Counts one request against a per-IP limit (hourly, or per `windowMs`; `by` as `ipHashOf`); throws 429 past it. */
export async function limitIp(env: Env, req: Request, kind: string, max: number, now: number, windowMs = HOUR_MS, by: "ip" | "network" = "ip"): Promise<void> {
  if ((await countIp(env, req, kind, now, windowMs, by)) > max) {
    throw new HttpError(429, "rate_limited", `too many ${kind} requests from this address; try again later`);
  }
}

export async function countIp(env: Env, req: Request, kind: string, now: number, windowMs = HOUR_MS, by: "ip" | "network" = "ip"): Promise<number> {
  const ipHash = await ipHashOf(env, req, by);
  // Windows are numbered in hours (a day's window is the hour it starts),
  // so the daily clean-up keeps any window less than a day old.
  const window = Math.floor(now / windowMs) * (windowMs / HOUR_MS);
  const row = await env.DB.prepare(
    `INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN window_start = excluded.window_start THEN count + 1 ELSE 1 END,
       window_start = excluded.window_start
     RETURNING count`,
  )
    .bind(`${kind}:${ipHash}`, window)
    .first<{ count: number }>();
  return row ? row.count : 0;
}

// Reads are limited per Worker instance, in memory: best effort, no writes.
const reads = new Map<string, { minute: number; count: number }>();

export function limitReads(req: Request, now: number): void {
  const ip = clientIp(req);
  const minute = Math.floor(now / 60_000);
  const entry = reads.get(ip);
  if (!entry || entry.minute !== minute) {
    if (reads.size > 10_000) {
      reads.clear();
    }
    reads.set(ip, { minute, count: 1 });
    return;
  }
  entry.count += 1;
  if (entry.count > LIMITS.readsPerIpMinute) {
    throw new HttpError(429, "rate_limited", "too many requests from this address; try again later");
  }
}
