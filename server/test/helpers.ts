// Calls the API in-process with a chosen clock, address and origin.
import { env } from "cloudflare:test";
import { Deps, Env, handle } from "../src/index";
import { RUN_FINISH_PATH } from "../src/gen/proto";
import { wireHttp } from "./wire";

/** Monday 30 November 2026, 00:00 in Vietnam (Sunday 17:00 UTC). */
export const MONDAY = Date.UTC(2026, 10, 29, 17, 0, 0);
export const MINUTE = 60_000;
export const HOUR = 3_600_000;
export const DAY = 86_400_000;
/** The tests' clock: Monday 10:00 in Vietnam. Card tables in tests start at it too (test/worker.ts). */
export const NOW = MONDAY + 10 * HOUR;

export interface CallOptions {
  key?: string;
  body?: unknown;
  now?: number;
  ip?: string;
  origin?: string | null;
  deps?: Deps;
  env?: Partial<Env>;
  /** "body" (the default but for a GET): the page's simple request, the key in a text/plain JSON body and no `Authorization` header; "header": the key as `Authorization: Bearer`. */
  form?: "header" | "body";
  type?: string;
}

export async function call(method: string, path: string, opts: CallOptions = {}) {
  const inBody = (opts.form ?? (method === "GET" ? "header" : "body")) === "body";
  const headers: Record<string, string> = {};
  if (opts.key && !inBody) headers.authorization = `Bearer ${opts.key}`;
  // A fresh address unless one is given, so per-IP limits stay out of the way.
  headers["cf-connecting-ip"] = opts.ip ?? freshIp();
  if (opts.origin) headers.origin = opts.origin;
  if (opts.body !== undefined && !inBody) headers["content-type"] = "application/json";
  if (opts.type) headers["content-type"] = opts.type;
  const body = inBody
    ? typeof opts.body === "string"
      ? opts.body
      : JSON.stringify({ key: opts.key, ...(opts.body as object) })
    : opts.body === undefined
      ? undefined
      : typeof opts.body === "string"
        ? opts.body
        : JSON.stringify(opts.body);
  const req = new Request(`http://api.test${path}`, { method, headers, body });
  const res = await handle(req, { ...env, ...opts.env }, opts.now ?? NOW, opts.deps);
  const text = await res.text();
  wireHttp(`${method} ${path}`, { at: (opts.now ?? NOW) - NOW, ip: headers["cf-connecting-ip"], key: inBody ? undefined : opts.key, origin: opts.origin, body: inBody ? body : opts.body }, { status: res.status, text });
  return { status: res.status, headers: res.headers, data: text ? JSON.parse(text) : null };
}

/** The platform's record that each of these seats was admitted as a guest from its `address` on the UTC day of `now`, as the arena's admit routes write it: `open` takes a guest's address from it. */
export async function admitted(seats: unknown, now = NOW): Promise<void> {
  for (const s of (Array.isArray(seats) ? seats : []) as ({ account?: unknown; address?: unknown } | null)[]) {
    if (typeof s?.account !== "string" || typeof s.address !== "string") continue;
    await env.DB.prepare("INSERT INTO arena_addresses (account_id, day, address) VALUES (?, ?, ?) ON CONFLICT(account_id) DO UPDATE SET day = excluded.day, address = excluded.address").bind(s.account, Math.floor(now / DAY), s.address).run();
  }
}

let ipCounter = 0;
/** A fresh address, so per-IP limits of one test do not reach the next. */
export function freshIp(): string {
  ipCounter += 1;
  return `198.51.100.${ipCounter}`;
}

export async function newAccount(now = NOW, ip = freshIp()) {
  const res = await call("POST", "/v1/accounts", { now, ip });
  if (res.status !== 201) throw new Error(`account: ${res.status} ${JSON.stringify(res.data)}`);
  return res.data as { id: string; key: string; recovery: string; nickname: string };
}

/** Starts a run at `start` and finishes it `seconds` later. */
export async function play(key: string, game: string, score: number, opts: { start?: number; seconds?: number; won?: boolean; ip?: string } = {}) {
  const start = opts.start ?? NOW;
  const seconds = opts.seconds ?? 60;
  const ip = opts.ip ?? freshIp();
  const t = await call("POST", "/v1/runs", { key, body: { game }, now: start, ip });
  if (t.status !== 201) throw new Error(`ticket: ${t.status} ${JSON.stringify(t.data)}`);
  return call("POST", RUN_FINISH_PATH, {
    key,
    body: { ticket: t.data.ticket, score, won: opts.won ?? false, seconds },
    now: start + seconds * 1000,
    ip,
  });
}
