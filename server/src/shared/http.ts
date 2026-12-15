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
