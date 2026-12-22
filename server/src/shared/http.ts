import { LIMITS } from "./config";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message = code,
  ) {
    super(message);
  }
}

export function dailyLimitReached(): HttpError {
  return new HttpError(503, "daily_limit", "the free plan's daily limit is reached; it resets at 00:00 UTC");
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

/** A request's JSON object, or `{}` when it has no body: at most `LIMITS.maxBody` bytes. */
export async function jsonBody(req: Request): Promise<Record<string, unknown>> {
  // Refused by its declared length before it is read, then by its real size.
  if (Number(req.headers.get("content-length") || 0) > LIMITS.maxBody) {
    throw new HttpError(413, "body_too_large");
  }
  // Read as a stream, and stop as soon as it passes the limit: a body sent
  // without a declared length is never buffered whole.
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (req.body) {
    const reader = req.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > LIMITS.maxBody) {
        await reader.cancel().catch(() => {});
        throw new HttpError(413, "body_too_large");
      }
      chunks.push(value);
    }
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  const text = new TextDecoder().decode(bytes);
  if (!text) {
    return {};
  }
  try {
    const value = JSON.parse(text);
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
  } catch {
    /* fall through */
  }
  throw new HttpError(400, "bad_json");
}

/**
 * The address limits are counted against: the IPv4 address, or the /64 of an
 * IPv6 address (one connection usually holds a whole /64, so counting each
 * address would make the limits meaningless). Only Cloudflare's own
 * CF-Connecting-IP is read; X-Forwarded-For is client-controlled.
 */
export function clientIp(req: Request): string {
  const ip = (req.headers.get("cf-connecting-ip") || "local").trim().toLowerCase();
  return ip.includes(":") ? ipv6Prefix64(ip) : ip;
}

/** The first four groups of an IPv6 address, expanded: "2001:db8:0:1::/64". */
export function ipv6Prefix64(ip: string): string {
  const bare = ip.replace(/%.*$/, "");
  const [head, tail] = bare.includes("::") ? bare.split("::", 2) : [bare, null];
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  // An embedded IPv4 tail ("::ffff:1.2.3.4") counts as two groups.
  const width = (parts: string[]) => parts.reduce((n, p) => n + (p.includes(".") ? 2 : 1), 0);
  const groups = tail === null ? left : [...left, ...Array(Math.max(0, 8 - width(left) - width(right))).fill("0"), ...right];
  return groups.slice(0, 4).map((g) => (g.includes(".") ? g : String(parseInt(g || "0", 16).toString(16)))).join(":") + "::/64";
}
