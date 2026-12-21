import { env } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { ipv6Prefix64, LIMITS } from "../src/index";
import { call, DAY, freshIp, HOUR, MONDAY, newAccount } from "./helpers";

describe("accounts", () => {
  it("are made without sign-up and answer with a key and a recovery code", async () => {
    const a = await newAccount();
    expect(a.id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(a.key).toMatch(/^nak_[A-Za-z0-9_-]{43}$/);
    expect(a.recovery).toMatch(/^[0-9A-Z]{4}(-[0-9A-Z]{4}){4}$/);
    const me = await call("POST", "/v1/me", { key: a.key });
    expect(me.status).toBe(200);
    expect(me.data).toMatchObject({ id: a.id, nickname: "", total: 0, week: 0, runs: 0, today: 0, dailyCap: LIMITS.dailyPoints });
  });

  it("keep only hashes of the key and the recovery code", async () => {
    const a = await newAccount();
    const dump = JSON.stringify([
      await env.DB.prepare("SELECT * FROM accounts WHERE id = ?").bind(a.id).all(),
      await env.DB.prepare("SELECT * FROM device_keys WHERE account_id = ?").bind(a.id).all(),
    ]);
    expect(dump).not.toContain(a.key);
    expect(dump).not.toContain(a.key.slice(4));
    expect(dump).not.toContain(a.recovery);
    expect(dump).not.toContain(a.recovery.replace(/-/g, ""));
  });

  it("refuse a missing, malformed or unknown key, and say key_revoked only for an unknown one", async () => {
    expect((await call("POST", "/v1/me")).data.error).toBe("unauthorized");
    expect((await call("POST", "/v1/me", { key: "nope" })).data.error).toBe("unauthorized");
    const unknown = await call("POST", "/v1/me", { key: "nak_" + "A".repeat(43) });
    expect(unknown.status).toBe(401);
    expect(unknown.data.error).toBe("key_revoked");
  });

  it("are limited per address and hour", async () => {
    const ip = freshIp();
    const now = MONDAY + 3 * HOUR;
    for (let i = 0; i < LIMITS.accountsPerIpHour; i++) {
      expect((await call("POST", "/v1/accounts", { ip, now })).status).toBe(201);
    }
    expect((await call("POST", "/v1/accounts", { ip, now })).status).toBe(429);
    // Another address, or the next hour, is fine.
    expect((await call("POST", "/v1/accounts", { ip: freshIp(), now })).status).toBe(201);
    expect((await call("POST", "/v1/accounts", { ip, now: now + HOUR })).status).toBe(201);
  });

  it("count an IPv6 /64 as one address", async () => {
    const now = MONDAY + 5 * HOUR;
    for (let i = 0; i < LIMITS.accountsPerIpHour; i++) {
      expect((await call("POST", "/v1/accounts", { ip: `2001:db8:aa:bb::${(i + 1).toString(16)}`, now })).status).toBe(201);
    }
    expect((await call("POST", "/v1/accounts", { ip: "2001:db8:aa:bb:ffff:1:2:3", now })).status).toBe(429);
    expect((await call("POST", "/v1/accounts", { ip: "2001:db8:aa:bc::1", now })).status).toBe(201);
  });

  it("read the /64 of every way of writing an IPv6 address", () => {
    expect(ipv6Prefix64("2001:db8:aa:bb::1")).toBe("2001:db8:aa:bb::/64");
    expect(ipv6Prefix64("2001:0db8:00aa:00bb:1:2:3:4")).toBe("2001:db8:aa:bb::/64");
    expect(ipv6Prefix64("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(ipv6Prefix64("::1")).toBe("0:0:0:0::/64");
    expect(ipv6Prefix64("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
    expect(ipv6Prefix64("::ffff:192.0.2.1")).toBe("0:0:0:0::/64");
  });

  it("never store the address itself", async () => {
    const ip = "192.0.2.77";
    await call("POST", "/v1/accounts", { ip });
    const rows = JSON.stringify((await env.DB.prepare("SELECT * FROM rate_limits").all()).results);
    expect(rows).not.toContain(ip);
  });

  it("go through the Worker's own fetch handler too", async () => {
    const res = await exports.default.fetch(new Request("http://api.test/v1/health"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });
});

describe("nicknames", () => {
  it("are cleaned by the game's rule and kept to 16 characters", async () => {
    const a = await newAccount();
    let res = await call("POST", "/v1/me/nickname", { key: a.key, body: { nickname: "  Tiến   Lê 🎮!" } });
    expect(res.status).toBe(200);
    expect(res.data.nickname).toBe("Tiến Lê");
    res = await call("POST", "/v1/me/nickname", { key: a.key, body: { nickname: "ỨỨỨỨỨỨỨỨỨỨỨỨỨỨỨỨỨỨỨỨ" } });
    expect([...res.data.nickname].length).toBe(16);
    // Decomposed input is composed first (NFC), as on the page.
    res = await call("POST", "/v1/me/nickname", { key: a.key, body: { nickname: "Lê" } });
    expect(res.data.nickname).toBe("Lê");
    expect((await call("POST", "/v1/me", { key: a.key })).data.nickname).toBe("Lê");
  });

  it("refuse empty names, wrong types and obvious abuse", async () => {
    const a = await newAccount();
    expect((await call("POST", "/v1/me/nickname", { key: a.key, body: { nickname: "🎮🎮" } })).status).toBe(400);
    expect((await call("POST", "/v1/me/nickname", { key: a.key, body: { nickname: 42 } })).status).toBe(400);
    expect((await call("POST", "/v1/me/nickname", { key: a.key, body: "not json" })).status).toBe(400);
    for (const bad of ["FuCk you", "sh1t", "Admin", "đ.m.m", "Địt mẹ"]) {
      expect((await call("POST", "/v1/me/nickname", { key: a.key, body: { nickname: bad } })).status, bad).toBe(422);
    }
    // Ordinary Vietnamese words that fold to something rude are allowed.
    for (const ok of ["Các Bạn", "Lớn Lên", "Buổi Sáng", "Edit Master"]) {
      expect((await call("POST", "/v1/me/nickname", { key: a.key, body: { nickname: ok } })).status, ok).toBe(200);
    }
  });

  it("change a limited number of times a day", async () => {
    const a = await newAccount();
    const now = MONDAY + 2 * HOUR;
    for (let i = 0; i < LIMITS.nicknameChangesPerDay; i++) {
      expect((await call("POST", "/v1/me/nickname", { key: a.key, body: { nickname: `Name ${i}` }, now })).status).toBe(200);
    }
    expect((await call("POST", "/v1/me/nickname", { key: a.key, body: { nickname: "One more" }, now })).status).toBe(429);
    expect((await call("POST", "/v1/me/nickname", { key: a.key, body: { nickname: "One more" }, now: now + DAY })).status).toBe(200);
  });
});

describe("recovery", () => {
  it("lets another device join the account; the first keeps working", async () => {
    const a = await newAccount();
    await call("POST", "/v1/me/nickname", { key: a.key, body: { nickname: "Mover" } });
    // Typed in lower case without dashes, with O for 0 and l for 1.
    const typed = a.recovery.toLowerCase().replace(/-/g, " ").replace(/0/g, "o").replace(/1/g, "l");
    const res = await call("POST", "/v1/recover", { body: { code: typed } });
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ id: a.id, nickname: "Mover", recovery: a.recovery });
    expect(res.data.key).not.toBe(a.key);
    expect((await call("POST", "/v1/me", { key: res.data.key })).data.id).toBe(a.id);
    expect((await call("POST", "/v1/me", { key: a.key })).data.id).toBe(a.id);
  });

  it("refuses unknown codes and limits guesses per address", async () => {
    const ip = freshIp();
    for (let i = 0; i < LIMITS.recoveriesPerIpHour; i++) {
      expect((await call("POST", "/v1/recover", { ip, body: { code: "AAAA-AAAA-AAAA-AAAA-AAAA" } })).status).toBe(404);
    }
    const a = await newAccount();
    expect((await call("POST", "/v1/recover", { ip, body: { code: a.recovery } })).status).toBe(429);
    expect((await call("POST", "/v1/recover", { body: { code: "short" } })).status).toBe(404);
  });

  it("can be replaced by a new code, which retires the old one and signs out every other device", async () => {
    const a = await newAccount();
    // Someone else joined with the code (it leaked).
    const intruder = await call("POST", "/v1/recover", { body: { code: a.recovery } });
    expect((await call("POST", "/v1/me", { key: intruder.data.key })).status).toBe(200);
    const res = await call("POST", "/v1/me/recovery", { key: a.key });
    expect(res.status).toBe(200);
    expect(res.data.recovery).not.toBe(a.recovery);
    expect((await call("POST", "/v1/me", { key: intruder.data.key })).status).toBe(401);
    expect((await call("POST", "/v1/me", { key: a.key })).status).toBe(200);
    expect((await call("POST", "/v1/recover", { body: { code: a.recovery } })).status).toBe(404);
    expect((await call("POST", "/v1/recover", { body: { code: res.data.recovery } })).status).toBe(200);
  });

  it("keeps the newest few device keys", async () => {
    const a = await newAccount();
    const keys = [a.key];
    for (let i = 0; i < LIMITS.deviceKeys; i++) {
      const res = await call("POST", "/v1/recover", { body: { code: a.recovery }, now: MONDAY + 11 * HOUR + i });
      keys.push(res.data.key);
    }
    expect((await call("POST", "/v1/me", { key: keys[0] })).status).toBe(401);
    for (const key of keys.slice(1)) {
      expect((await call("POST", "/v1/me", { key })).status).toBe(200);
    }
  });
});

describe("CORS", () => {
  it("answers the arcade's origins and localhost", async () => {
    for (const origin of ["https://arcade.tropicalphim.com", "https://neon-arcade-f2w.pages.dev", "http://localhost:8080", "http://127.0.0.1:41234"]) {
      const res = await call("GET", "/v1/health", { origin });
      expect(res.status, origin).toBe(200);
      expect(res.headers.get("access-control-allow-origin")).toBe(origin);
    }
  });

  it("refuses localhost unless the server is in development", async () => {
    const res = await call("POST", "/v1/accounts", { origin: "http://localhost:8080", env: { ALLOW_LOCALHOST: "" } });
    expect(res.status).toBe(403);
    const prod = await call("GET", "/v1/health", { origin: "https://arcade.tropicalphim.com", env: { ALLOW_LOCALHOST: "" } });
    expect(prod.headers.get("access-control-allow-origin")).toBe("https://arcade.tropicalphim.com");
  });

  it("refuses any other origin", async () => {
    for (const origin of ["https://tropicalphim.com", "https://evil.example", "http://localhost.evil.example", "https://arcade.tropicalphim.com.evil.example"]) {
      const res = await call("POST", "/v1/accounts", { origin });
      expect(res.status, origin).toBe(403);
      expect(res.headers.get("access-control-allow-origin")).toBeNull();
    }
  });

  it("answers a preflight with no methods or headers: the page's simple requests need none", async () => {
    const res = await call("OPTIONS", "/v1/runs", { origin: "https://arcade.tropicalphim.com" });
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-headers")).toBeNull();
    expect(res.headers.get("access-control-allow-methods")).toBeNull();
  });
});
