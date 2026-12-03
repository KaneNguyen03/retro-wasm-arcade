import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { handle } from "../src/index";
import { TimedOut, timedDb, within } from "../src/tables/deadline";
import { utcDayOf } from "../src/time";
import { alarmOf, meterOf, storedOf, tableWrites } from "./connection-helpers";
import { call, freshIp } from "./helpers";
import { advance, inside, NOW, plainDeals, Player, playOut, settle } from "./tables-helpers";

const never = () => new Promise<never>(() => {});
const withoutCounts = (state: unknown) => JSON.parse(JSON.stringify(state, (k, v) => (k === "writes" || k === "unbilled" ? undefined : v)));

function stalling(db: D1Database, stalls: (sql: string) => boolean): D1Database {
  const real = new WeakMap<object, D1PreparedStatement>();
  const sqlOf = new WeakMap<object, string>();
  const wrap = (statement: D1PreparedStatement, sql: string): D1PreparedStatement => {
    const p = new Proxy(statement, {
      get(target, prop) {
        if (prop === "bind") return (...values: unknown[]) => wrap(target.bind(...values), sql);
        const value = Reflect.get(target, prop, target);
        if (typeof value !== "function") return value;
        if (prop === "first" || prop === "run" || prop === "all" || prop === "raw") return (...args: unknown[]) => (stalls(sql) ? never() : value.apply(target, args));
        return value.bind(target);
      },
    });
    real.set(p, statement);
    sqlOf.set(p, sql);
    return p;
  };
  return new Proxy(db, {
    get(target, prop) {
      if (prop === "prepare") return (sql: string) => wrap(target.prepare(sql), sql);
      if (prop === "batch") return (list: D1PreparedStatement[]) => (list.some((s) => stalls(sqlOf.get(s) ?? "")) ? never() : target.batch(list.map((s) => real.get(s) ?? s)));
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

async function stall(table: string, stalls: (sql: string) => boolean): Promise<void> {
  await inside(table, (t: any) => {
    t.ioTimeoutMs = 50;
    t.env = { ...t.env, DB: stalling(env.DB, stalls) };
  });
}

async function answered(p: Player): Promise<boolean> {
  const from = p.inbox.length;
  p.send({ t: "ping" });
  await settle(60);
  return p.inbox.slice(from).some((m) => m.t === "pong");
}

async function afterOneHand(): Promise<Player> {
  const p = await Player.make();
  await p.join("/v1/tables/rooms", { room: "beginner" });
  await plainDeals(p.table);
  p.send({ t: "start" });
  await settle(60);
  expect((await playOut(p.table, [p])).phase).toBe("results");
  return p;
}

describe("awaited I/O in the table's event queue gives up in time", () => {
  it("within: the work's own outcome when it comes in time, TimedOut when it does not", async () => {
    expect(await within(Promise.resolve(3), 50, "x")).toBe(3);
    await expect(within(Promise.reject(new Error("no")), 50, "x")).rejects.toThrow("no");
    await expect(within(never(), 20, "the lobby")).rejects.toBeInstanceOf(TimedOut);
  });

  it("timedDb: statements and batches that answer are unchanged; one that never answers gives up", async () => {
    let stuck = false;
    const db = timedDb(stalling(env.DB, () => stuck), 30);
    expect(await db.prepare("SELECT 1 AS one").first("one")).toBe(1);
    expect((await db.batch([db.prepare("SELECT ? AS v").bind(2)]))[0].results).toEqual([{ v: 2 }]);
    stuck = true;
    await expect(db.prepare("SELECT 1").first()).rejects.toBeInstanceOf(TimedOut);
    await expect(db.prepare("SELECT ?").bind(1).all()).rejects.toBeInstanceOf(TimedOut);
    await expect(db.batch([db.prepare("SELECT 1")])).rejects.toBeInstanceOf(TimedOut);
  });

  it("D1 never answers at the next deal: the event gives up, the table keeps what it saved, answers at once, retries by alarm, and deals once D1 answers", async () => {
    const p = await afterOneHand();
    const saved = await storedOf(p.table);
    let stuck = true;
    await stall(p.table, () => stuck);
    const t0 = Date.now();
    p.send({ t: "again" });
    await settle(200);
    expect(Date.now() - t0).toBeLessThan(5_000);
    expect((await p.latest()).phase).toBe("results");
    expect(await storedOf(p.table)).toEqual(saved);
    expect(withoutCounts(await inside(p.table, (t) => t.state))).toEqual(withoutCounts(saved));
    expect(await alarmOf(p.table)).toBeGreaterThanOrEqual(Date.now() + 25_000);
    expect(await answered(p)).toBe(true);
    stuck = false;
    p.send({ t: "again" });
    await settle(100);
    const s = await p.latest();
    expect(s.phase).toBe("playing");
    expect(s.hand.n).toBe(2);
    expect(s.you).toBeGreaterThanOrEqual(0);
  });

  it("D1 never answers when a hand ends: the hand still ends after the time-out, and its writes are billed once when D1 answers", async () => {
    const p = await Player.make();
    await p.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(p.table);
    const day = await inside(p.table, (t) => utcDayOf(t.now()));
    p.send({ t: "start" });
    await settle(60);
    const before = await tableWrites(day);
    const start = await meterOf(p.table);
    let stuck = true;
    await stall(p.table, (sql) => stuck && sql.startsWith("INSERT INTO table_writes"));
    const timeouts = { n: 0 };
    await inside(p.table, (t: any) => {
      const restore = t.restoreAfterTimeout.bind(t);
      t.restoreAfterTimeout = (e: unknown) => {
        timeouts.n += 1;
        return restore(e);
      };
    });
    expect((await playOut(p.table, [p])).phase).toBe("results");
    expect(timeouts.n).toBe(0);
    expect(await tableWrites(day)).toBe(before);
    expect(await answered(p)).toBe(true);
    stuck = false;
    await inside(p.table, (t: any) => t.exclusive(() => t.bill(true), () => undefined));
    const end = await meterOf(p.table);
    expect((await tableWrites(day)) - before + end.unbilled - start.unbilled).toBe(end.written - start.written);
    expect(end.unbilled).toBe(0);
  });


  it("the lobby never answers: a join still gets its seat, and the table plays on", async () => {
    const p = await Player.make();
    await p.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(p.table);
    await inside(p.table, (t: any) => {
      t.ioTimeoutMs = 50;
      t.env = { ...t.env, LOBBY: { idFromName: (n: string) => env.LOBBY.idFromName(n), get: () => ({ fetch: never }) } };
    });
    const q = await Player.make();
    const t0 = Date.now();
    expect((await q.join(`/v1/tables/rooms/${p.state.code}`)).status).toBe(200);
    expect(Date.now() - t0).toBeLessThan(5_000);
    p.send({ t: "start" });
    await settle(100);
    expect((await p.latest()).phase).toBe("playing");
    expect(await answered(q)).toBe(true);
  });

  it("D1 never answers when a socket opens: 503 at once, and the same ticket opens it once D1 answers", async () => {
    const p = await Player.make();
    const r = await call("POST", "/v1/tables/rooms", { key: p.key, body: { room: "beginner" }, now: NOW });
    expect(r.status).toBe(200);
    let stuck = true;
    await stall(r.data.table, () => stuck);
    const open = () =>
      handle(new Request(`http://api.test/v1/tables/${r.data.table}/socket?ticket=${r.data.ticket}`, { headers: { upgrade: "websocket", "cf-connecting-ip": freshIp() } }), env, NOW);
    const t0 = Date.now();
    expect((await open()).status).toBe(503);
    expect(Date.now() - t0).toBeLessThan(5_000);
    stuck = false;
    const res = await open();
    expect(res.status).toBe(101);
    res.webSocket!.accept();
    res.webSocket!.close(1000, "bye");
  });
});
