// Google sign-in, with keys made here: no network to Google.
import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { googleNonce, GoogleJwk, KeySource, TokenError, verifyIdToken } from "../src/auth/google";
import { call, MONDAY, HOUR, newAccount, play } from "./helpers";
import { D1_WRITES } from "./quota-texts";

const CLIENT = "test-client.apps.googleusercontent.com";
const NOW = MONDAY + 10 * HOUR;

let signer: CryptoKey;
let stranger: CryptoKey;
let jwks: GoogleJwk[];
const keys: KeySource = async () => jwks;

function b64url(bytes: Uint8Array | string): string {
  const raw = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  let bin = "";
  for (const b of raw) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function token(claims: Record<string, unknown>, opts: { kid?: string; alg?: string; key?: CryptoKey } = {}): Promise<string> {
  const header = b64url(JSON.stringify({ alg: opts.alg ?? "RS256", kid: opts.kid ?? "k1", typ: "JWT" }));
  const body = b64url(
    JSON.stringify({
      iss: "https://accounts.google.com",
      aud: CLIENT,
      sub: "1234567890",
      iat: Math.floor(NOW / 1000) - 10,
      exp: Math.floor(NOW / 1000) + 3600,
      email: "someone@example.com",
      ...claims,
    }),
  );
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", opts.key ?? signer, new TextEncoder().encode(`${header}.${body}`));
  return `${header}.${body}.${b64url(new Uint8Array(sig))}`;
}

beforeAll(async () => {
  const algo = { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" };
  const pair = (await crypto.subtle.generateKey(algo, true, ["sign", "verify"])) as CryptoKeyPair;
  const other = (await crypto.subtle.generateKey(algo, true, ["sign", "verify"])) as CryptoKeyPair;
  signer = pair.privateKey;
  stranger = other.privateKey;
  const pub = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey;
  jwks = [{ kid: "k1", kty: "RSA", n: pub.n!, e: pub.e!, alg: "RS256" }];
});

async function reason(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return "accepted";
  } catch (e) {
    expect(e).toBeInstanceOf(TokenError);
    return (e as Error).message;
  }
}

describe("ID token verification", () => {
  it("accepts a valid token and returns only the subject", async () => {
    expect(await verifyIdToken(await token({}), CLIENT, keys, NOW)).toBe("1234567890");
    expect(await verifyIdToken(await token({ iss: "accounts.google.com" }), CLIENT, keys, NOW)).toBe("1234567890");
  });

  it("refuses tokens that are not for us, not from Google, or out of date", async () => {
    expect(await reason(verifyIdToken(await token({ aud: "someone-else" }), CLIENT, keys, NOW))).toBe("bad_audience");
    expect(await reason(verifyIdToken(await token({ iss: "https://evil.example" }), CLIENT, keys, NOW))).toBe("bad_issuer");
    expect(await reason(verifyIdToken(await token({ exp: Math.floor(NOW / 1000) - 120 }), CLIENT, keys, NOW))).toBe("expired");
    expect(await reason(verifyIdToken(await token({ iat: Math.floor(NOW / 1000) + 600 }), CLIENT, keys, NOW))).toBe("not_yet_valid");
    expect(await reason(verifyIdToken(await token({ sub: 42 }), CLIENT, keys, NOW))).toBe("bad_subject");
  });

  it("refuses forged and malformed tokens", async () => {
    expect(await reason(verifyIdToken(await token({}, { key: stranger }), CLIENT, keys, NOW))).toBe("bad_signature");
    expect(await reason(verifyIdToken(await token({}, { kid: "k9" }), CLIENT, keys, NOW))).toBe("unknown_key");
    expect(await reason(verifyIdToken(await token({}, { alg: "HS256" }), CLIENT, keys, NOW))).toBe("bad_algorithm");
    const [h, b] = (await token({})).split(".");
    expect(await reason(verifyIdToken(`${h}.${b}.`, CLIENT, keys, NOW))).toBe("malformed");
    expect(await reason(verifyIdToken(`${b64url('{"alg":"none"}')}.${b}.x`, CLIENT, keys, NOW))).toBe("bad_algorithm");
    expect(await reason(verifyIdToken("not a token", CLIENT, keys, NOW))).toBe("malformed");
    // A valid body with its claims changed after signing.
    const t = await token({});
    const parts = t.split(".");
    const tampered = b64url(JSON.stringify({ ...JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/"))), sub: "999" }));
    expect(await reason(verifyIdToken(`${parts[0]}.${tampered}.${parts[2]}`, CLIENT, keys, NOW))).toBe("bad_signature");
  });

  it("checks nbf and the nonce", async () => {
    expect(await reason(verifyIdToken(await token({ nbf: Math.floor(NOW / 1000) + 600 }), CLIENT, keys, NOW))).toBe("not_yet_valid");
    expect(await verifyIdToken(await token({ nonce: "n1" }), CLIENT, keys, NOW, "n1")).toBe("1234567890");
    expect(await reason(verifyIdToken(await token({ nonce: "n1" }), CLIENT, keys, NOW, "n2"))).toBe("bad_nonce");
    expect(await reason(verifyIdToken(await token({}), CLIENT, keys, NOW, "n1"))).toBe("bad_nonce");
  });

  it("asks for fresh keys once when a token names an unknown key (Google rotated them)", async () => {
    const calls: boolean[] = [];
    let published: GoogleJwk[] = [];
    const rotating: KeySource = async (_now, refresh) => {
      calls.push(Boolean(refresh));
      return refresh ? published : [];
    };
    // Not in the cache, but in Google's new set: accepted after one refetch.
    published = jwks;
    expect(await verifyIdToken(await token({}), CLIENT, rotating, NOW)).toBe("1234567890");
    expect(calls).toEqual([false, true]);
    // Not in the new set either: refused.
    calls.length = 0;
    published = [];
    expect(await reason(verifyIdToken(await token({}), CLIENT, rotating, NOW))).toBe("unknown_key");
    expect(calls).toEqual([false, true]);
  });

  it("refetches Google's keys at most once a minute per instance", async () => {
    const { googleKeys, REFRESH_MIN_MS } = await import("../src/auth/google");
    const fetched: number[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async () => {
      fetched.push(1);
      return new Response(JSON.stringify({ keys: jwks }), { headers: { "cache-control": "public, max-age=20000" } });
    }) as typeof fetch;
    try {
      const t0 = NOW + 7 * HOUR;
      await googleKeys(t0, true);
      const after = fetched.length;
      await googleKeys(t0 + 1000);
      await googleKeys(t0 + 2000, true);
      expect(fetched.length).toBe(after);
      await googleKeys(t0 + REFRESH_MIN_MS + 1, true);
      expect(fetched.length).toBe(after + 1);
    } finally {
      globalThis.fetch = real;
    }
  });

  it("is off without a client id", async () => {
    expect(await reason(verifyIdToken(await token({}), "", keys, NOW))).toBe("google_disabled");
  });
});

/** Signs in with a token for `claims`, carrying this device's nonce. */
const link = async (key: string, claims: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  call("POST", "/v1/google/link", { key, body: { idToken: await token({ nonce: await googleNonce(key), ...claims }), ...extra }, deps: { googleKeys: keys }, now: NOW + HOUR });

describe("linking", () => {
  it("answers 503 daily_limit, not link_conflict, when D1's daily writes are spent as it links", async () => {
    const a = await newAccount();
    const db = env.DB;
    const DB = {
      prepare: (sql: string) => {
        const s = db.prepare(sql);
        if (!sql.startsWith("UPDATE accounts SET google_sub")) return s;
        return { bind: () => ({ run: () => Promise.reject(new Error(D1_WRITES)) }) };
      },
      batch: (list: D1PreparedStatement[]) => db.batch(list),
    } as unknown as D1Database;
    const res = await call("POST", "/v1/google/link", { key: a.key, body: { idToken: await token({ nonce: await googleNonce(a.key), sub: "sub-quota" }) }, deps: { googleKeys: keys }, now: NOW + HOUR, env: { DB } });
    expect([res.status, res.data.error]).toEqual([503, "daily_limit"]);
  });

  it("links the current account on first sign-in, and stores only the subject", async () => {
    const a = await newAccount();
    const res = await link(a.key, { sub: "sub-first" });
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ status: "linked", id: a.id, google: true });
    expect((await call("POST", "/v1/me", { key: a.key })).data.google).toBe(true);
    const row = JSON.stringify(await env.DB.prepare("SELECT * FROM accounts WHERE id = ?").bind(a.id).first());
    expect(row).toContain("sub-first");
    expect(row).not.toContain("example.com");
    // Again: nothing changes.
    expect((await link(a.key, { sub: "sub-first" })).data.status).toBe("linked");
  });

  it("offers a second device the linked account, and switches only when asked", async () => {
    const first = await newAccount();
    await call("POST", "/v1/me/nickname", { key: first.key, body: { nickname: "Linked" } });
    await play(first.key, "hook_miner", 400);
    await link(first.key, { sub: "sub-two" });

    const second = await newAccount();
    await play(second.key, "hook_miner", 900);
    const offer = await link(second.key, { sub: "sub-two" });
    expect(offer.data).toMatchObject({ status: "other_account", other: { nickname: "Linked", total: 15 }, current: { total: 20, google: false } });
    // Nothing moved yet.
    expect((await call("POST", "/v1/me", { key: second.key })).data).toMatchObject({ id: second.id, total: 20, google: false });

    const done = await link(second.key, { sub: "sub-two" }, { switch: true });
    expect(done.data).toMatchObject({ status: "switched", id: first.id, nickname: "Linked" });
    expect((await call("POST", "/v1/me", { key: done.data.key })).data).toMatchObject({ id: first.id, total: 15 });
    // The guest account keeps its points and its key: no silent loss.
    expect((await call("POST", "/v1/me", { key: second.key })).data).toMatchObject({ id: second.id, total: 20 });
  });

  it("links one Google account to one game account", async () => {
    const a = await newAccount();
    await link(a.key, { sub: "sub-a" });
    const res = await link(a.key, { sub: "sub-b" });
    expect(res.status).toBe(409);
    expect(res.data.error).toBe("linked_to_another_google_account");
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM accounts WHERE google_sub = 'sub-a'").first<{ n: number }>();
    expect(count!.n).toBe(1);
  });

  it("refuses bad tokens, and answers 404 while Google sign-in is off", async () => {
    const a = await newAccount();
    const bad = await link(a.key, { aud: "x" });
    expect(bad.status).toBe(401);
    expect(bad.data).toMatchObject({ error: "bad_token", message: "bad_audience" });
    const off = await call("POST", "/v1/google/link", {
      key: a.key,
      body: { idToken: await token({}) },
      deps: { googleKeys: keys },
      env: { GOOGLE_CLIENT_ID: "" },
      now: NOW,
    });
    expect(off.status).toBe(404);
    expect((await call("POST", "/v1/google/link", { body: { idToken: "x" } })).status).toBe(401);
  });
});

describe("the nonce", () => {
  it("is given to the device, and a token made for one device fails on another", async () => {
    const a = await newAccount();
    const b = await newAccount();
    const res = await call("POST", "/v1/google/nonce", { key: a.key });
    expect(res.data.nonce).toBe(await googleNonce(a.key));
    // A's token, leaked and replayed with B's key.
    const leaked = await token({ sub: "sub-leak", nonce: res.data.nonce });
    const replay = await call("POST", "/v1/google/link", { key: b.key, body: { idToken: leaked }, deps: { googleKeys: keys }, now: NOW });
    expect(replay.data).toMatchObject({ error: "bad_token", message: "bad_nonce" });
    expect((await call("POST", "/v1/google/nonce", { key: a.key, env: { GOOGLE_CLIENT_ID: "" } })).status).toBe(404);
  });
});

describe("signing out", () => {
  it("ends this device's key; the account and its points stay", async () => {
    const a = await newAccount();
    await play(a.key, "hook_miner", 400);
    await link(a.key, { sub: "sub-out" });
    const other = await link((await newAccount()).key, { sub: "sub-out" }, { switch: true });
    expect((await call("POST", "/v1/signout", { key: a.key })).status).toBe(200);
    expect((await call("POST", "/v1/me", { key: a.key })).status).toBe(401);
    expect((await call("POST", "/v1/me", { key: other.data.key })).data).toMatchObject({ id: a.id, total: 15 });
  });

  it("is refused for a guest account, which would be lost", async () => {
    const a = await newAccount();
    const res = await call("POST", "/v1/signout", { key: a.key });
    expect(res.status).toBe(409);
    expect((await call("POST", "/v1/me", { key: a.key })).status).toBe(200);
  });
});
