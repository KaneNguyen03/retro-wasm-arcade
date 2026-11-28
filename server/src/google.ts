// Verifies Google Identity Services ID tokens: an RS256 JWT signed by one of
// Google's published keys, issued by accounts.google.com for our OAuth client
// id, not expired. No client secret is involved. Only the subject (`sub`, a
// stable id for the Google account) is kept; the rest of the token (email,
// name, picture) is never read or stored.

export interface GoogleJwk {
  kid: string;
  kty: string;
  n: string;
  e: string;
  alg?: string;
}

/**
 * Where the signing keys come from: Google in production, a test's keys in
 * tests. `refresh` asks for fresh keys (a token named a key not in the cache).
 */
export type KeySource = (now: number, refresh?: boolean) => Promise<GoogleJwk[]>;

/** At most one refetch for an unknown key id per this long, per isolate. */
export const REFRESH_MIN_MS = 60_000;

export const GOOGLE_CERTS = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS = ["accounts.google.com", "https://accounts.google.com"];
/** Clock difference allowed between Google and the Worker, in seconds. */
const SKEW = 60;

export class TokenError extends Error {}

/**
 * The nonce a device passes to Google Identity Services: derived from its
 * device key, so the server can check it without storing anything, and
 * different for every device.
 */
export async function googleNonce(deviceKey: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("neon-arcade-google-nonce:" + deviceKey));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

let cached: { keys: GoogleJwk[]; until: number; fetched: number } | null = null;

/**
 * Google's keys, kept in memory for as long as Google's response says, and
 * fetched again early when asked to (after Google rotates its keys), but not
 * more than once a minute.
 */
export const googleKeys: KeySource = async (now, refresh = false) => {
  const fresh = cached && cached.until > now;
  const mayRefetch = !cached || now - cached.fetched >= REFRESH_MIN_MS;
  if (cached && fresh && !(refresh && mayRefetch)) {
    return cached.keys;
  }
  const res = await fetch(GOOGLE_CERTS);
  if (!res.ok) {
    throw new TokenError("google_keys_unavailable");
  }
  const body = (await res.json()) as { keys?: GoogleJwk[] };
  const age = /max-age=(\d+)/.exec(res.headers.get("cache-control") || "");
  const keys = Array.isArray(body.keys) ? body.keys : [];
  cached = { keys, until: now + Math.min(Number(age ? age[1] : 3600), 86_400) * 1000, fetched: now };
  return keys;
};

function b64urlBytes(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function b64urlJson(s: string): Record<string, unknown> {
  const value = JSON.parse(new TextDecoder().decode(b64urlBytes(s)));
  if (!value || typeof value !== "object") {
    throw new TokenError("malformed");
  }
  return value as Record<string, unknown>;
}

/**
 * The Google subject id of a valid ID token for `clientId`; throws
 * TokenError with a short reason otherwise.
 */
export async function verifyIdToken(token: string, clientId: string, keys: KeySource, now: number, nonce?: string): Promise<string> {
  if (!clientId) {
    throw new TokenError("google_disabled");
  }
  const parts = String(token).split(".");
  if (parts.length !== 3 || parts.some((p) => !/^[A-Za-z0-9_-]+$/.test(p))) {
    throw new TokenError("malformed");
  }
  let header: Record<string, unknown>;
  let claims: Record<string, unknown>;
  try {
    header = b64urlJson(parts[0]);
    claims = b64urlJson(parts[1]);
  } catch {
    throw new TokenError("malformed");
  }
  if (header.alg !== "RS256" || typeof header.kid !== "string") {
    throw new TokenError("bad_algorithm");
  }
  const find = (list: GoogleJwk[]) => list.find((k) => k.kid === header.kid && k.kty === "RSA");
  // An unknown key id: Google may have rotated its keys since they were
  // cached. Ask once for fresh ones; still refuse if it is not there.
  const jwk = find(await keys(now)) ?? find(await keys(now, true));
  if (!jwk) {
    throw new TokenError("unknown_key");
  }
  const key = await crypto.subtle.importKey(
    "jwk",
    { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const signed = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlBytes(parts[2]), signed);
  if (!ok) {
    throw new TokenError("bad_signature");
  }
  if (typeof claims.iss !== "string" || !ISSUERS.includes(claims.iss)) {
    throw new TokenError("bad_issuer");
  }
  if (claims.aud !== clientId) {
    throw new TokenError("bad_audience");
  }
  const secs = now / 1000;
  if (typeof claims.exp !== "number" || claims.exp + SKEW < secs) {
    throw new TokenError("expired");
  }
  if ((typeof claims.iat === "number" && claims.iat - SKEW > secs) || (typeof claims.nbf === "number" && claims.nbf - SKEW > secs)) {
    throw new TokenError("not_yet_valid");
  }
  // The nonce ties the token to the device that asked for it, so a leaked
  // token is useless with another device's key.
  if (nonce !== undefined && claims.nonce !== nonce) {
    throw new TokenError("bad_nonce");
  }
  if (typeof claims.sub !== "string" || !/^[0-9A-Za-z_-]{1,255}$/.test(claims.sub)) {
    throw new TokenError("bad_subject");
  }
  return claims.sub;
}
