import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { handle, LIMITS } from "../src/index";
import { googleNonce, GoogleJwk, KeySource } from "../src/auth/google";
import { RUN_FINISH_PATH, TABLE_JOIN_PATH, TABLE_RESUME_PATH } from "../src/gen/proto";
import { call, CallOptions, freshIp, MINUTE, newAccount, NOW, play } from "./helpers";
import { plainDeals, Player, settle } from "./tables-helpers";

const body = (method: string, path: string, opts: CallOptions = {}) => call(method, path, { ...opts, form: "body" });

let signer: CryptoKey;
let jwks: GoogleJwk[];
const keys: KeySource = async () => jwks;

function b64url(bytes: Uint8Array | string): string {
  const raw = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  return btoa(String.fromCharCode(...raw)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function idToken(claims: Record<string, unknown>): Promise<string> {
  const head = b64url(JSON.stringify({ alg: "RS256", kid: "k1", typ: "JWT" }));
  const seconds = Math.floor(NOW / 1000);
  const payload = b64url(JSON.stringify({ iss: "https://accounts.google.com", aud: env.GOOGLE_CLIENT_ID, sub: "1", iat: seconds - 10, exp: seconds + 3600, ...claims }));
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", signer, new TextEncoder().encode(`${head}.${payload}`));
  return `${head}.${payload}.${b64url(new Uint8Array(sig))}`;
}

beforeAll(async () => {
  const pair = (await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  signer = pair.privateKey;
  const pub = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey;
  jwks = [{ kid: "k1", kty: "RSA", n: pub.n!, e: pub.e!, alg: "RS256" }];
});

function spy() {
  const sql: string[] = [];
  const db = env.DB;
  const DB = {
    prepare: (query: string) => {
      sql.push(query);
      return db.prepare(query);
    },
    batch: (list: D1PreparedStatement[]) => db.batch(list),
  } as unknown as D1Database;
  return { env: { DB }, sql, writes: () => sql.filter((q) => /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(q)) };
}

async function revoked(): Promise<string> {
  const a = await newAccount();
  await env.DB.prepare("DELETE FROM device_keys WHERE account_id = ?").bind(a.id).run();
  return a.key;
}

async function secondKey(recovery: string): Promise<string> {
  const r = await call("POST", "/v1/recover", { body: { code: recovery } });
  expect(r.status).toBe(200);
  return r.data.key;
}

const KEYED: [string, unknown][] = [
  ["/v1/me", {}],
  ["/v1/me/nickname", { nickname: "Lan" }],
  ["/v1/me/recovery", {}],
  ["/v1/google/nonce", {}],
  ["/v1/google/link", { idToken: "x" }],
  ["/v1/signout", {}],
  ["/v1/coins", {}],
  ["/v1/coins/daily", {}],
  ["/v1/runs", { game: "hook_miner" }],
  ["/v1/tables/quick", { room: "beginner" }],
  ["/v1/tables/rooms", { room: "beginner" }],
  ["/v1/tables/rooms/ABCDEFGH", {}],
  ["/v1/tables/p-beginner-AAAAAAAAAAAAAAAA/resume", {}],
  [RUN_FINISH_PATH, { ticket: "A".repeat(22), score: 1 }],
  [TABLE_JOIN_PATH, { code: "ABCDEFGH" }],
  [TABLE_RESUME_PATH, { table: "p-beginner-AAAAAAAAAAAAAAAA" }],
];

const writeRows = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM rate_limits WHERE key LIKE 'write:%'").first<{ n: number }>())!.n;

describe("the key in the body", () => {
  it("every route the page calls answers with the key in a text/plain body and no Authorization header; no answer sets a cookie", async () => {
    const a = await newAccount();
    const answers: { status: number; headers: Headers; data: any }[] = [];
    const ask = async (method: string, path: string, opts: CallOptions = {}) => {
      const res = await body(method, path, { key: a.key, ...opts });
      answers.push(res);
      return res;
    };
    const me = await ask("POST", "/v1/me");
    expect([me.status, me.data.id]).toEqual([200, a.id]);
    expect((await ask("POST", "/v1/me/nickname", { body: { nickname: "Lan" } })).data).toEqual({ nickname: "Lan" });
    expect((await ask("POST", "/v1/me")).data.nickname).toBe("Lan");
    expect((await ask("POST", "/v1/google/nonce")).data.nonce).toBe(await googleNonce(a.key));
    const coins = await ask("POST", "/v1/coins");
    expect([coins.status, coins.data.coins, coins.data.dailyClaimed]).toEqual([200, 0, false]);
    const ticket = await ask("POST", "/v1/runs", { body: { game: "hook_miner" } });
    expect(ticket.status).toBe(201);
    const run = await ask("POST", RUN_FINISH_PATH, { body: { ticket: ticket.data.ticket, score: 400, seconds: 60 }, now: NOW + MINUTE });
    expect([run.status, run.data.points > 0, run.data.id]).toEqual([200, true, a.id]);
    const board = await ask("POST", "/v1/leaderboard", { now: NOW + MINUTE });
    expect(board.data.me).toEqual({ rank: 1, points: run.data.points });
    const join = await ask("POST", "/v1/tables/quick", { body: { room: "beginner" } });
    expect([join.status, typeof join.data.ticket]).toEqual([200, "string"]);
    for (const res of answers) expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("a key that is missing, malformed, too long, not a string or revoked is refused on every keyed route", async () => {
    const gone = await revoked();
    const cases: [string, unknown, string][] = [
      ["missing", undefined, "unauthorized"],
      ["malformed", "nak_short", "unauthorized"],
      ["too long", gone + "A", "unauthorized"],
      ["not a string", 42, "unauthorized"],
      ["revoked", gone, "key_revoked"],
    ];
    for (const [path, extra] of KEYED) {
      for (const [what, key, error] of cases) {
        const sent = await body("POST", path, { body: JSON.stringify({ ...(extra as object), key }) });
        expect([sent.status, sent.data.error], `${what} key, ${path}`).toEqual([401, error]);
      }
    }
  });

  it("a valid key in the body from another site is refused with 403 before any D1 call, whatever the body's type", async () => {
    const a = await newAccount();
    const ticket = (await call("POST", "/v1/runs", { key: a.key, body: { game: "hook_miner" } })).data.ticket;
    const db = spy();
    const origins = ["null", "https://tropicalphim.com", "https://arcade.tropicalphim.com.evil.example", "https://abc123.neon-arcade-f2w.pages.dev"];
    const forms = (fields: Record<string, string | number>): [string, string][] => {
      const all = { key: a.key, ...fields };
      const json = JSON.stringify({ ...all, x: "" });
      const parts = Object.entries(all).map(([k, v]) => `--x\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`);
      return [
        ["text/plain;charset=UTF-8", JSON.stringify(all)],
        ["text/plain", `${json.slice(0, -2)}="}\r\n`],
        ["application/x-www-form-urlencoded", new URLSearchParams(Object.entries(all).map(([k, v]) => [k, String(v)])).toString()],
        ["multipart/form-data; boundary=x", `${parts.join("")}--x--\r\n`],
      ];
    };
    for (const origin of origins) {
      for (const [path, fields] of [["/v1/me/nickname", { nickname: "Evil" }], [RUN_FINISH_PATH, { ticket, score: 400, seconds: 60 }]] as const) {
        for (const [type, sent] of forms(fields)) {
          const res = await body("POST", path, { body: sent, origin, type, env: db.env, now: NOW + MINUTE });
          expect([res.status, res.data.error, res.headers.get("access-control-allow-origin")], `${origin} ${type} ${path}`).toEqual([403, "origin_not_allowed", null]);
        }
      }
    }
    expect(JSON.parse(forms({ nickname: "Evil" })[1][1])).toMatchObject({ key: a.key, nickname: "Evil" });
    expect(db.sql).toEqual([]);
    expect((await body("POST", "/v1/me", { key: a.key })).data.nickname).toBe("");
    expect((await body("POST", RUN_FINISH_PATH, { key: a.key, body: { ticket, score: 400, seconds: 60 }, now: NOW + MINUTE })).status).toBe(200);
  });

  it("an allowed origin reads the answer to a simple request: the CORS header is set without a preflight", async () => {
    const a = await newAccount();
    const res = await body("POST", "/v1/me", { key: a.key, origin: "https://arcade.tropicalphim.com" });
    expect([res.status, res.headers.get("access-control-allow-origin")]).toEqual([200, "https://arcade.tropicalphim.com"]);
  });

  it("a key in the query string is ignored", async () => {
    const a = await newAccount();
    const res = await call("POST", `/v1/me?key=${a.key}`, { form: "body" });
    expect([res.status, res.data.error]).toEqual([401, "unauthorized"]);
  });
});

describe("what the key does, in the body form", () => {
  it("signing out ends this key, not another device's", async () => {
    const a = await newAccount();
    await env.DB.prepare("UPDATE accounts SET google_sub = 'sub-body-out' WHERE id = ?").bind(a.id).run();
    const other = await secondKey(a.recovery);
    expect((await body("POST", "/v1/signout", { key: a.key })).status).toBe(200);
    expect((await body("POST", "/v1/me", { key: a.key })).data.error).toBe("key_revoked");
    expect((await body("POST", "/v1/me", { key: other })).data.id).toBe(a.id);
  });

  it("a new recovery code revokes the other devices' keys and keeps the caller's", async () => {
    const a = await newAccount();
    const other = await secondKey(a.recovery);
    expect((await body("POST", "/v1/me/recovery", { key: a.key })).status).toBe(200);
    expect((await body("POST", "/v1/me", { key: a.key })).data.id).toBe(a.id);
    expect((await body("POST", "/v1/me", { key: other })).data.error).toBe("key_revoked");
  });

  it("Google: the nonce is the key's, a token made for one key fails with another, and a full-size link body fits", async () => {
    const [a, b] = [await newAccount(), await newAccount()];
    const nonce = (await body("POST", "/v1/google/nonce", { key: a.key })).data.nonce;
    expect((await body("POST", "/v1/google/nonce", { key: b.key })).data.nonce).not.toBe(nonce);
    const leaked = await idToken({ sub: "sub-body-leak", nonce });
    const replay = await body("POST", "/v1/google/link", { key: b.key, body: { idToken: leaked }, deps: { googleKeys: keys } });
    expect([replay.status, replay.data.message]).toEqual([401, "bad_nonce"]);
    const name = "Nguyễn Thị Phương Thảo Hoàng Lê Minh Châu Trần Bảo";
    const full = await idToken({
      sub: "109876543210987654321",
      nonce,
      azp: env.GOOGLE_CLIENT_ID,
      nbf: Math.floor(NOW / 1000) - 20,
      jti: "f".repeat(40),
      email: "a.very.long.address.for.someone@googlemail.example.com",
      email_verified: true,
      hd: "school.example.edu.vn",
      name,
      given_name: name.split(" ").slice(-3).join(" "),
      family_name: name.split(" ").slice(0, 3).join(" "),
      locale: "vi",
      picture: `https://lh3.googleusercontent.com/a/${"A".repeat(120)}=s96-c`,
    });
    const sent = JSON.stringify({ key: a.key, idToken: full, switch: true });
    expect(new TextEncoder().encode(sent).length).toBeLessThan(LIMITS.maxBody);
    const linked = await body("POST", "/v1/google/link", { key: a.key, body: { idToken: full, switch: true }, deps: { googleKeys: keys } });
    expect([linked.status, linked.data.status]).toEqual([200, "linked"]);
  });

  it("a table seats a body-form join under its own key: kept at the deal, closed with 4003 once that key signs out in the body form", async () => {
    const [host, kept, gone] = [await Player.make(), await Player.make(), await Player.make()];
    await host.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(host.table);
    for (const p of [kept, gone]) {
      const res = await body("POST", TABLE_JOIN_PATH, { key: p.key, body: { code: host.state.code } });
      expect(res.status).toBe(200);
      p.table = res.data.table;
      await p.connect(res.data.ticket);
    }
    await env.DB.prepare("UPDATE accounts SET google_sub = 'sub-body-table' WHERE id = ?").bind(gone.id).run();
    expect((await body("POST", "/v1/signout", { key: gone.key })).status).toBe(200);
    host.send({ t: "start" });
    await settle(60);
    expect([kept.closedWith, gone.closedWith]).toEqual([null, 4003]);
    expect((await kept.latest()).phase).toBe("playing");
  });
});

describe("reads in the body form", () => {
  it("POST /v1/me writes nothing to D1", async () => {
    const a = await newAccount();
    const db = spy();
    expect((await body("POST", "/v1/me", { key: a.key, env: db.env })).status).toBe(200);
    expect(db.sql.length).toBeGreaterThan(0);
    expect(db.writes()).toEqual([]);
  });

  it("POST /v1/coins writes nothing to D1", async () => {
    const a = await newAccount();
    const db = spy();
    expect((await body("POST", "/v1/coins", { key: a.key, env: db.env })).status).toBe(200);
    expect(db.sql.length).toBeGreaterThan(0);
    expect(db.writes()).toEqual([]);
  });

  it("a keyed top-50 viewer's board has its row and writes no write-limiter row", async () => {
    const a = await newAccount();
    const t = await call("POST", "/v1/runs", { key: a.key, body: { game: "hook_miner" } });
    const run = await call("POST", RUN_FINISH_PATH, { key: a.key, body: { ticket: t.data.ticket, score: 400, seconds: 60 }, now: NOW + MINUTE });
    const before = await writeRows();
    const board = await body("POST", "/v1/leaderboard", { key: a.key, now: NOW + MINUTE });
    expect(board.status).toBe(200);
    expect(board.data.me).toMatchObject({ points: run.data.points });
    expect(board.data.top.find((r: { me: boolean }) => r.me)).toBeTruthy();
    expect(await writeRows()).toBe(before);
  });

  it("POST /v1/me, POST /v1/coins and a top-50 viewer's POST /v1/leaderboard count on the per-minute read limit", async () => {
    const a = await newAccount();
    const t = await call("POST", "/v1/runs", { key: a.key, body: { game: "hook_miner" } });
    expect((await call("POST", RUN_FINISH_PATH, { key: a.key, body: { ticket: t.data.ticket, score: 400, seconds: 60 }, now: NOW + MINUTE })).status).toBe(200);
    const ip = freshIp();
    const now = NOW + 30 * MINUTE;
    expect((await body("POST", "/v1/leaderboard", { key: a.key, now })).data.top.some((r: { me: boolean }) => r.me)).toBe(true);
    for (let i = 0; i < LIMITS.readsPerIpMinute; i++) {
      const path = ["/v1/me", "/v1/leaderboard", "/v1/coins"][i % 3];
      expect((await body("POST", path, { key: a.key, ip, now })).status, path).toBe(200);
    }
    const over = await body("POST", "/v1/me", { key: a.key, ip, now });
    expect([over.status, over.data.error]).toEqual([429, "rate_limited"]);
  });
});

describe("the body itself", () => {
  it("over the limit is 413 before the key is looked at, with or without a declared length", async () => {
    const declared = new Request("http://api.test/v1/me", {
      method: "POST",
      headers: { "cf-connecting-ip": freshIp(), "content-length": String(LIMITS.maxBody + 1) },
      body: "{}",
    });
    expect(declared.headers.get("content-length")).toBe(String(LIMITS.maxBody + 1));
    expect((await handle(declared, env, NOW)).status).toBe(413);
    const req = new Request("http://api.test/v1/me", {
      method: "POST",
      headers: { "cf-connecting-ip": freshIp() },
      body: new ReadableStream<Uint8Array>({
        start(ctrl) {
          ctrl.enqueue(new Uint8Array(3 * 1024).fill(32));
          ctrl.close();
        },
      }),
    });
    expect((await handle(req, env, NOW)).status).toBe(413);
  });

  it("bad or deep JSON is 400 bad_json, and the answer never repeats what was sent", async () => {
    const a = await newAccount();
    for (const sent of [`{"key":"${a.key}"`, "[".repeat(1000) + "]".repeat(1000), `["${a.key}"]`]) {
      const res = await call("POST", "/v1/me", { form: "body", body: sent });
      expect([res.status, res.data.error], sent.slice(0, 20)).toEqual([400, "bad_json"]);
      expect(JSON.stringify(res.data)).not.toContain("nak_");
    }
    const deep = `${'{"a":'.repeat(300)}1${"}".repeat(300)}`;
    expect((await call("POST", "/v1/me", { form: "body", body: deep })).data.error).toBe("unauthorized");
  });
});

describe("the old forms are refused", () => {
  it("a valid or revoked key in the Authorization header alone is no key on every keyed route: 401 unauthorized, never key_revoked", async () => {
    const [a, gone] = [await newAccount(), await revoked()];
    for (const [path, extra] of KEYED) {
      for (const key of [a.key, gone]) {
        const r = await call("POST", path, { key, body: extra, form: "header" });
        expect([r.status, r.data.error], path).toEqual([401, "unauthorized"]);
      }
    }
  });

  it("a key in the header and another in the body: the body's is the one read", async () => {
    const [a, b] = [await newAccount(), await newAccount()];
    const r = await call("POST", "/v1/me", { key: a.key, body: { key: b.key }, form: "header" });
    expect([r.status, r.data.id]).toEqual([200, b.id]);
  });

  it("POST /v1/leaderboard with the key in the header alone answers the anonymous board", async () => {
    const a = await newAccount();
    expect((await play(a.key, "hook_miner", 400)).status).toBe(200);
    const later = NOW + 2 * MINUTE;
    const anonymous = await call("POST", "/v1/leaderboard", { key: a.key, form: "header", now: later });
    expect([anonymous.status, anonymous.data.me]).toEqual([200, null]);
    expect((await body("POST", "/v1/leaderboard", { key: a.key, now: later })).data.me).not.toBeNull();
  });

  it("GET /v1/me, /v1/leaderboard, /v1/google/nonce and /v1/coins are 404 not_found", async () => {
    const a = await newAccount();
    for (const path of ["/v1/me", "/v1/leaderboard", "/v1/google/nonce", "/v1/coins"]) {
      const r = await call("GET", path, { key: a.key });
      expect([r.status, r.data.error], path).toEqual([404, "not_found"]);
    }
  });

  it("PUT /v1/me/nickname is 404 not_found, with the key in the header or the body, and the name stays", async () => {
    const a = await newAccount();
    for (const form of ["header", "body"] as const) {
      const r = await call("PUT", "/v1/me/nickname", { key: a.key, body: { nickname: "Lan" }, form });
      expect([r.status, r.data.error], form).toEqual([404, "not_found"]);
    }
    expect((await body("POST", "/v1/me", { key: a.key })).data.nickname).toBe("");
  });

  it("a finish with a live ticket in the path and the key in the body is 404 not_found and spends nothing; /v1/runs/finish then takes the ticket once", async () => {
    const a = await newAccount();
    const ticket = (await call("POST", "/v1/runs", { key: a.key, body: { game: "hook_miner" } })).data.ticket;
    const result = { score: 400, seconds: 60 };
    const old = await body("POST", `/v1/runs/${ticket}/finish`, { key: a.key, body: result, now: NOW + MINUTE });
    expect([old.status, old.data.error]).toEqual([404, "not_found"]);
    expect((await body("POST", RUN_FINISH_PATH, { key: a.key, body: { ticket, ...result }, now: NOW + MINUTE })).status).toBe(200);
    const again = await body("POST", RUN_FINISH_PATH, { key: a.key, body: { ticket, ...result }, now: NOW + MINUTE });
    expect([again.status, again.data.error]).toEqual([409, "ticket_used"]);
  });

  it("a join by code or a resume by table id in the path, with the key in the body, is 404 not_found and seats no one; with no key it is 401 first", async () => {
    const host = await Player.make();
    await host.join("/v1/tables/rooms", { room: "beginner" });
    const guest = await Player.make();
    const join = await body("POST", `/v1/tables/rooms/${host.state.code}`, { key: guest.key });
    expect([join.status, join.data.error]).toEqual([404, "not_found"]);
    const back = await body("POST", `/v1/tables/${host.table}/resume`, { key: host.key });
    expect([back.status, back.data.error]).toEqual([404, "not_found"]);
    const seat = await body("POST", TABLE_RESUME_PATH, { key: guest.key, body: { table: host.table } });
    expect([seat.status, seat.data.error]).toEqual([404, "not_seated"]);
    for (const path of [`/v1/tables/rooms/${host.state.code}`, `/v1/tables/${host.table}/resume`]) {
      const r = await body("POST", path);
      expect([r.status, r.data.error], path).toEqual([401, "unauthorized"]);
    }
  });

  it("sign-out and a new recovery code with the key in the header alone are 401, and every key still works", async () => {
    const a = await newAccount();
    await env.DB.prepare("UPDATE accounts SET google_sub = 'sub-header-out' WHERE id = ?").bind(a.id).run();
    const other = await secondKey(a.recovery);
    for (const path of ["/v1/signout", "/v1/me/recovery"]) {
      const r = await call("POST", path, { key: a.key, form: "header" });
      expect([r.status, r.data.error], path).toEqual([401, "unauthorized"]);
    }
    for (const key of [a.key, other]) expect((await body("POST", "/v1/me", { key })).data.id).toBe(a.id);
  });

  it("an old page's preflight, asking to send Authorization, gets 204 with the origin and no methods, headers or max-age; from another site, 403", async () => {
    const preflight = (origin: string) =>
      handle(new Request("http://api.test/v1/me", { method: "OPTIONS", headers: { origin, "access-control-request-method": "GET", "access-control-request-headers": "authorization", "cf-connecting-ip": freshIp() } }), env, NOW);
    const ours = await preflight("https://arcade.tropicalphim.com");
    expect([ours.status, ours.headers.get("access-control-allow-origin")]).toEqual([204, "https://arcade.tropicalphim.com"]);
    for (const h of ["access-control-allow-methods", "access-control-allow-headers", "access-control-max-age"]) expect(ours.headers.get(h), h).toBeNull();
    const theirs = await preflight("https://evil.example");
    expect([theirs.status, ((await theirs.json()) as { error: string }).error]).toEqual([403, "origin_not_allowed"]);
  });
});
