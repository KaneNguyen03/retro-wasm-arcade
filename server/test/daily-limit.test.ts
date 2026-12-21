import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { Env, handle } from "../src/index";
import { CLOSE_TABLES_FULL, RUN_FINISH_PATH, TABLE_JOIN_PATH, TABLE_RESUME_PATH } from "../src/gen/proto";
import { call, freshIp, newAccount, NOW } from "./helpers";
import { D1_READS, D1_WRITES, DO_TEXTS } from "./quota-texts";

const ORIGIN = "http://localhost:8080";
const RESET = (Math.floor(NOW / 86_400_000) + 1) * 86_400_000;

const WRITE = /^\s*(INSERT|UPDATE|DELETE|REPLACE)/i;

function d1Failing(text: string, writesOnly: boolean): D1Database {
  const db = env.DB;
  const sqlOf = new WeakMap<object, string>();
  const fails = (sql: string) => !writesOnly || WRITE.test(sql);
  const wrap = (s: any, sql: string) => {
    sqlOf.set(s, sql);
    const bind = s.bind.bind(s);
    s.bind = (...v: unknown[]) => wrap(bind(...v), sql);
    if (fails(sql)) for (const op of ["all", "run", "first", "raw"]) s[op] = () => Promise.reject(new Error(text));
    return s;
  };
  return {
    prepare: (sql: string) => wrap(db.prepare(sql), sql),
    batch: (list: D1PreparedStatement[]) => (list.some((s) => fails(sqlOf.get(s) ?? "")) ? Promise.reject(new Error(text)) : db.batch(list)),
  } as unknown as D1Database;
}

function namespace<N extends { idFromName(name: string): DurableObjectId }>(real: N, fetch: () => Promise<Response>): N {
  return { idFromName: (n: string) => real.idFromName(n), get: () => ({ fetch }) } as unknown as N;
}

const rejecting = (text: string) => () => Promise.reject(new Error(text));
const answering = (status: number, body: unknown) => () => Promise.resolve(new Response(JSON.stringify(body), { status }));

function expectDailyLimit(r: { status: number; headers: Headers; data: any }, what: string): void {
  expect([r.status, r.data?.error, r.data?.resetsAt], what).toEqual([503, "daily_limit", RESET]);
  expect(r.headers.get("retry-after"), what).toBe(String(Math.ceil((RESET - NOW) / 1000)));
  expect(r.headers.get("access-control-allow-origin"), what).toBe(ORIGIN);
}

async function upgrade(table: string, patch: Partial<Env>): Promise<{ status: number; code?: number; text?: string; cors?: string | null }> {
  const req = new Request(`http://api.test/v1/tables/${table}/socket?ticket=${"a".repeat(32)}`, { headers: { upgrade: "websocket", origin: ORIGIN, "cf-connecting-ip": freshIp() } });
  const res = await handle(req, { ...env, ...patch }, NOW);
  if (res.status !== 101 || !res.webSocket) return { status: res.status, text: await res.text(), cors: res.headers.get("access-control-allow-origin") };
  const ws = res.webSocket;
  const closed = new Promise<number>((resolve) => ws.addEventListener("close", (e) => resolve(e.code)));
  ws.accept();
  return { status: 101, code: await closed };
}

describe("the free plan's daily limit, at the Worker", () => {
  it("answers 503 daily_limit, with when it resets, Retry-After and CORS, when D1's daily writes are spent", async () => {
    const a = await newAccount();
    const ticket = await call("POST", "/v1/runs", { key: a.key, body: { game: "hook_miner" }, now: NOW - 60_000 });
    const DB = d1Failing(D1_WRITES, true);
    expectDailyLimit(await call("POST", "/v1/accounts", { origin: ORIGIN, env: { DB } }), "a new account");
    expectDailyLimit(await call("POST", "/v1/runs", { key: a.key, body: { game: "hook_miner" }, origin: ORIGIN, env: { DB } }), "a run's ticket");
    expectDailyLimit(await call("POST", RUN_FINISH_PATH, { key: a.key, body: { ticket: ticket.data.ticket, score: 900, won: false, seconds: 60 }, origin: ORIGIN, env: { DB } }), "a run's finish: 503, never the replay's 409, so the client banks it");
  });

  it("tells a spent quota before a replay at a run's finish, where both would match, and still answers a replay 409", async () => {
    const a = await newAccount();
    const db = env.DB;
    const batchRejecting = (text: string) =>
      new Proxy(db, {
        get: (target, prop) => {
          if (prop === "batch") return () => Promise.reject(new Error(text));
          const value = Reflect.get(target, prop, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    for (const [text, want] of [
      [`${D1_WRITES} CHECK constraint failed: spends`, [503, "daily_limit"]],
      ["D1_ERROR: CHECK constraint failed: spends", [409, "ticket_used"]],
    ] as const) {
      const ticket = await call("POST", "/v1/runs", { key: a.key, body: { game: "hook_miner" }, now: NOW - 60_000 });
      const r = await call("POST", RUN_FINISH_PATH, { key: a.key, body: { ticket: ticket.data.ticket, score: 900, won: false, seconds: 60 }, env: { DB: batchRejecting(text) } });
      expect([r.status, r.data.error], text).toEqual(want);
    }
  });

  it("answers 503 daily_limit when D1's daily reads are spent, and the health check needs no D1", async () => {
    const a = await newAccount();
    expectDailyLimit(await call("POST", "/v1/me", { key: a.key, origin: ORIGIN, env: { DB: d1Failing(D1_READS, false) } }), "the profile");
    expect((await call("GET", "/v1/health", { origin: ORIGIN, env: { DB: d1Failing(D1_READS, false) } })).status).toBe(200);
  });

  it("keeps every other error a 500: storage size, which does not reset at 00:00 UTC, and an unknown one", async () => {
    for (const text of ["D1_ERROR: Exceeded maximum DB size.", "D1_ERROR: simulated"]) {
      const r = await call("POST", "/v1/accounts", { origin: ORIGIN, env: { DB: d1Failing(text, true) } });
      expect([r.status, r.data.error], text).toEqual([500, "internal"]);
      expect(r.headers.get("retry-after")).toBeNull();
    }
  });

  it("answers 503 daily_limit on every table route when a Durable Object cannot run, whichever of its quotas is spent", async () => {
    const a = await newAccount();
    for (const text of DO_TEXTS) {
      const TABLES = namespace(env.TABLES, rejecting(text));
      const LOBBY = namespace(env.LOBBY, rejecting(text));
      for (const [path, body] of [
        ["/v1/tables/quick", { room: "beginner" }],
        ["/v1/tables/rooms", { room: "beginner" }],
        ["/v1/tables/rooms/ABCDEFGH", {}],
        ["/v1/tables/h-beginner-0123456789/resume", {}],
        [TABLE_JOIN_PATH, { code: "ABCDEFGH" }],
        [TABLE_RESUME_PATH, { table: "h-beginner-0123456789" }],
      ] as const) {
        expectDailyLimit(await call("POST", path, { key: a.key, body, origin: ORIGIN, env: { TABLES, LOBBY } }), `${path}: ${text}`);
      }
      expectDailyLimit(await call("POST", "/v1/tables/quick", { key: a.key, body: { room: "beginner" }, origin: ORIGIN, env: { TABLES } }), `the table alone: ${text}`);
    }
  });

  it("lets quick join try the next table when one table says the day's limit is reached, and answers daily_limit only when every try did", async () => {
    const real = env.TABLES;
    let first = true;
    const TABLES = {
      idFromName: (n: string) => real.idFromName(n),
      get: (id: DurableObjectId) => {
        if (!first) return real.get(id);
        first = false;
        return { fetch: answering(503, { error: "daily_limit" }) };
      },
    } as unknown as typeof real;
    const r = await call("POST", "/v1/tables/quick", { key: (await newAccount()).key, body: { room: "beginner" }, origin: ORIGIN, env: { TABLES } });
    expect([r.status, typeof r.data.ticket], "seated at the next table").toEqual([200, "string"]);
    const all = namespace(env.TABLES, answering(503, { error: "daily_limit" }));
    expectDailyLimit(await call("POST", "/v1/tables/quick", { key: (await newAccount()).key, body: { room: "beginner" }, origin: ORIGIN, env: { TABLES: all } }), "every table said so");
    let tries = 0;
    const mixed = {
      idFromName: (n: string) => real.idFromName(n),
      get: () => ({ fetch: tries++ === 0 ? answering(503, { error: "daily_limit" }) : answering(503, { error: "busy" }) }),
    } as unknown as typeof real;
    const r2 = await call("POST", "/v1/tables/quick", { key: (await newAccount()).key, body: { room: "beginner" }, origin: ORIGIN, env: { TABLES: mixed } });
    expect([r2.status, r2.data.error], "one said the limit, the others were busy").toEqual([503, "no_table"]);
  });

  it("passes a table's own daily_limit answer on as daily_limit, while its busy answer stays busy", async () => {
    const a = await newAccount();
    const limited = namespace(env.TABLES, answering(503, { error: "daily_limit", resetsAt: RESET }));
    expectDailyLimit(await call("POST", TABLE_RESUME_PATH, { key: a.key, body: { table: "h-beginner-0123456789" }, origin: ORIGIN, env: { TABLES: limited } }), "resume");
    expectDailyLimit(await call("POST", "/v1/tables/quick", { key: a.key, body: { room: "beginner" }, origin: ORIGIN, env: { TABLES: limited } }), "quick");
    const busy = namespace(env.TABLES, answering(503, { error: "busy" }));
    const r = await call("POST", TABLE_RESUME_PATH, { key: a.key, body: { table: "h-beginner-0123456789" }, origin: ORIGIN, env: { TABLES: busy } });
    expect([r.status, r.data.error]).toEqual([503, "busy"]);
  });

  it("answers a table's socket itself, closed with 4006, when the table cannot run or says the day's limit is reached; another failure is a 500 with CORS, never a throw", async () => {
    for (const text of DO_TEXTS) {
      expect(await upgrade("h-beginner-0123456789", { TABLES: namespace(env.TABLES, rejecting(text)) }), text).toEqual({ status: 101, code: CLOSE_TABLES_FULL });
    }
    expect(await upgrade("h-beginner-0123456789", { TABLES: namespace(env.TABLES, answering(503, { error: "daily_limit", resetsAt: RESET })) })).toEqual({ status: 101, code: CLOSE_TABLES_FULL });
    const other = await upgrade("h-beginner-0123456789", { TABLES: namespace(env.TABLES, rejecting("Durable Object reset because its code was updated.")) });
    expect([other.status, other.cors, JSON.parse(other.text!).error]).toEqual([500, ORIGIN, "internal"]);
  });
});
