import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { handle } from "../src/index";
import { CLOSE_TABLES_FULL } from "../src/gen/proto";
import { quotaResetAt } from "../src/quota";
import { CLOCK } from "../src/tables/config";
import { call, freshIp, MINUTE, NOW } from "./helpers";
import { D1_WRITES, DO_ROWS_READ, DO_ROWS_WRITTEN } from "./quota-texts";
import { clock, internals, ioTimeout, snapshot, vars } from "./seams";
import { advance, coins, deal, plainDeals, Player, privateRoom, settle, skew, until } from "./tables-helpers";

const WRITES = ["put", "setAlarm", "deleteAll", "delete"];

async function spend(table: string, text: string, ops = WRITES): Promise<void> {
  await internals(table, (t: any) => {
    const st = t.ctx.storage;
    st.__kept = st.__kept ?? Object.fromEntries([...WRITES, "deleteAlarm", "get", "getAlarm"].map((op) => [op, st[op]]));
    for (const op of ops) st[op] = () => Promise.reject(new Error(text));
  });
}

async function restore(table: string): Promise<void> {
  await internals(table, (t: any) => {
    const st = t.ctx.storage;
    for (const [op, f] of Object.entries(st.__kept ?? {})) st[op] = f;
  });
}

const storedOf = (table: string) => snapshot(table, async (v) => JSON.stringify(await v.stored()));
const nowOf = (table: string) => clock(table, (c) => c.now());
const gateOf = (table: string) => internals(table, (t: any) => t.limitedUntil as number);
const resume = (p: Player) => call("POST", `/v1/tables/${p.table}/resume`, { key: p.key, body: {} });

async function upgrade(table: string): Promise<{ status: number; code?: number }> {
  const req = new Request(`http://api.test/v1/tables/${table}/socket?ticket=${"a".repeat(32)}`, { headers: { upgrade: "websocket", "cf-connecting-ip": freshIp() } });
  const res = await handle(req, env, NOW);
  if (res.status !== 101 || !res.webSocket) return { status: res.status };
  const ws = res.webSocket;
  const closed = new Promise<number>((done) => ws.addEventListener("close", (e) => done(e.code)));
  ws.accept();
  return { status: 101, code: await closed };
}

function batchFailing(db: D1Database, f: () => Promise<never>): D1Database {
  return new Proxy(db, {
    get: (target, prop) => {
      if (prop === "batch") return f;
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

describe("a card table past the free plan's daily limit", () => {
  it("closes its sockets with 4006 when its storage writes are spent, writes nothing and keeps what it stored, then answers every call from memory until 00:00 UTC", async () => {
    const [host, guest] = await privateRoom(1);
    await deal(host, { t: "start" });
    const stored = await storedOf(host.table);
    await spend(host.table, DO_ROWS_WRITTEN);
    await advance(host.table, CLOCK.turn.tien_len + 1_000);
    await until(() => host.closedWith !== null && guest.closedWith !== null, "both sockets closed");
    expect([host.closedWith, guest.closedWith]).toEqual([CLOSE_TABLES_FULL, CLOSE_TABLES_FULL]);
    expect(await storedOf(host.table), "what it stored, untouched").toBe(stored);
    expect(await gateOf(host.table), "until 00:00 UTC").toBe(quotaResetAt(await nowOf(host.table)));
    const back = await resume(host);
    expect([back.status, back.data.error]).toEqual([503, "daily_limit"]);
    expect(await upgrade(host.table), "a new socket is closed at once").toEqual({ status: 101, code: CLOSE_TABLES_FULL });
    await internals(host.table, (t: any) => t.alarm());
    expect(await storedOf(host.table), "an alarm writes nothing either").toBe(stored);
  });

  it("in the first hours of a UTC day (a reset that came late) checks again after 10 minutes, then goes on from its last save", async () => {
    const [host] = await privateRoom(1);
    const at = await nowOf(host.table);
    await skew(host.table, quotaResetAt(at) + 5 * MINUTE - at);
    await deal(host, { t: "start" });
    const n = await snapshot(host.table, (v) => v.state!.hand!.n);
    await spend(host.table, DO_ROWS_WRITTEN);
    await advance(host.table, CLOCK.turn.tien_len + 1_000);
    await until(() => host.closedWith !== null, "the host's socket closed");
    expect(await gateOf(host.table)).toBe((await nowOf(host.table)) + CLOCK.limitRecheck);
    const stored = await storedOf(host.table);
    await restore(host.table);
    await skew(host.table, CLOCK.limitRecheck - 1);
    expect((await resume(host)).data.error, "not yet").toBe("daily_limit");
    expect(await storedOf(host.table), "nothing written while it waited").toBe(stored);
    await skew(host.table, 1);
    expect((await resume(host)).status).toBe(200);
    expect(await internals(host.table, (t: any) => [t.unread, t.state.phase, t.state.hand.n, t.state.hand.result]), "read again, and the same hand plays on").toEqual([false, "playing", n, null]);
  });

  it("stops the same way when D1 is spent at the deal: sockets closed with 4006, no hand dealt", async () => {
    const [host, guest] = await privateRoom(1);
    await vars(host.table, (e) => ({ DB: batchFailing(e.DB, () => Promise.reject(new Error(D1_WRITES))) }));
    host.send({ t: "start" });
    await until(() => host.closedWith !== null && guest.closedWith !== null, "both sockets closed");
    expect([host.closedWith, guest.closedWith]).toEqual([CLOSE_TABLES_FULL, CLOSE_TABLES_FULL]);
    const stored = await snapshot(host.table, async (v) => (await v.stored()).state);
    expect([stored.phase, stored.hands]).toEqual(["waiting", 0]);
  });

  it("stops, instead of an unhandled rejection, when reading its state back after a timed-out event meets a spent quota", async () => {
    const [host, guest] = await privateRoom(1);
    await ioTimeout(host.table, 50);
    await vars(host.table, (e) => ({ DB: batchFailing(e.DB, () => new Promise<never>(() => {})) }));
    await spend(host.table, DO_ROWS_READ, ["get", "getAlarm"]);
    host.send({ t: "start" });
    await until(() => host.closedWith !== null && guest.closedWith !== null, "both sockets closed");
    expect(host.closedWith).toBe(CLOSE_TABLES_FULL);
    await restore(host.table);
  });

  it("does not reset itself when its first read meets a spent quota: it stops, and any other error still throws", async () => {
    const [host] = await privateRoom(0);
    await spend(host.table, DO_ROWS_READ, ["get", "getAlarm"]);
    const after = await internals(host.table, async (t: any) => {
      await t.load();
      return [t.limitedUntil > 0, t.unread];
    });
    expect(after).toEqual([true, true]);
    expect((await resume(host)).data.error).toBe("daily_limit");
    await spend(host.table, "SQLITE_IOERR", ["get"]);
    await expect(internals(host.table, (t: any) => t.load())).rejects.toThrow("SQLITE_IOERR");
    await restore(host.table);
  });

  it("voids a staked hand it was stopped in when it wakes after the reset: every stake refunded once, even when the void's own save fails and it runs again", async () => {
    const [a, b] = [await Player.make({ aged: true }), await Player.make({ aged: true })];
    await a.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(a.table);
    await b.join(`/v1/tables/rooms/${a.state.code}`);
    a.send({ t: "start" });
    await settle(60);
    expect([await coins(a.id), await coins(b.id)]).toEqual([950, 950]);
    const ref = await snapshot(a.table, (v) => v.state!.hand!.ref!);
    await spend(a.table, DO_ROWS_WRITTEN);
    await advance(a.table, CLOCK.turn.tien_len + 1_000);
    await until(() => a.closedWith !== null, "the socket closed");
    const at = await nowOf(a.table);
    await skew(a.table, quotaResetAt(at) + MINUTE - at);
    const first = await resume(a);
    expect([first.status, first.data.error], "the void's own save met the spent quota").toEqual([503, "daily_limit"]);
    expect([await coins(a.id), await coins(b.id)], "refunded by the first void").toEqual([1000, 1000]);
    await restore(a.table);
    await skew(a.table, CLOCK.limitRecheck);
    await resume(a);
    expect([await coins(a.id), await coins(b.id)], "and not again").toEqual([1000, 1000]);
    expect(await env.DB.prepare("SELECT settles, outcome FROM coin_hands WHERE ref = ?").bind(ref).first()).toEqual({ settles: 1, outcome: "refund" });
    expect(await snapshot(a.table, async (v) => {
      const st = (await v.stored()).state;
      return [st.phase, st.hand.result.aborted, st.hand.escrow];
    })).toEqual(["results", "too_long", "refunded"]);
  });
});
