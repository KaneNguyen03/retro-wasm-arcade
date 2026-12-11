import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { handle } from "../src/index";
import { CLOSE_REMOVED, CLOSE_TABLES_FULL } from "../src/gen/proto";
import { quotaResetAt } from "../src/quota";
import { CLOCK, ROOMS } from "../src/tables/config";
import { settle as settleStakes } from "../src/tables/escrow";
import { utcDayOf } from "../src/time";
import { call, freshIp, MINUTE, NOW } from "./helpers";
import { D1_WRITES, DO_ROWS_READ, DO_ROWS_WRITTEN } from "./quota-texts";
import { alarmNow, chatHistory, clock, dailyStop, failStorage, ioTimeout, patch, reload, restoreStorage, snapshot, vars } from "./seams";
import { advance, coins, deal, plainDeals, Player, privateRoom, skew, until } from "./tables-helpers";
import { evict } from "./connection-helpers";

const storedOf = (table: string) => snapshot(table, async (v) => JSON.stringify(await v.stored()));
const nowOf = (table: string) => clock(table, (c) => c.now());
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
    await failStorage(host.table, DO_ROWS_WRITTEN);
    await advance(host.table, CLOCK.turn.tien_len + 1_000);
    await until(() => host.closedWith !== null && guest.closedWith !== null, "both sockets closed");
    expect([host.closedWith, guest.closedWith]).toEqual([CLOSE_TABLES_FULL, CLOSE_TABLES_FULL]);
    expect(await storedOf(host.table), "what it stored, untouched").toBe(stored);
    expect((await dailyStop(host.table)).until, "until 00:00 UTC").toBe(quotaResetAt(await nowOf(host.table)));
    const back = await resume(host);
    expect([back.status, back.data.error]).toEqual([503, "daily_limit"]);
    expect(await upgrade(host.table), "a new socket is closed at once").toEqual({ status: 101, code: CLOSE_TABLES_FULL });
    await alarmNow(host.table);
    expect(await storedOf(host.table), "an alarm writes nothing either").toBe(stored);
  });

  it("stays stopped until 00:00 UTC, then reads its state again and plays the same hand on from its last save, the players it closed out offline", async () => {
    const [host, guest] = await privateRoom(1);
    const at = await nowOf(host.table);
    const reset = quotaResetAt(at);
    await skew(host.table, reset - 5 * MINUTE - at);
    await deal(host, { t: "start" });
    const n = await snapshot(host.table, (v) => v.state!.hand!.n);
    await failStorage(host.table, DO_ROWS_WRITTEN);
    await advance(host.table, CLOCK.turn.tien_len + 1_000);
    await until(() => host.closedWith !== null && guest.closedWith !== null, "both sockets closed");
    expect((await dailyStop(host.table)).until).toBe(reset);
    const stored = await storedOf(host.table);
    await restoreStorage(host.table);
    await skew(host.table, reset - (await nowOf(host.table)) - 1);
    expect((await resume(host)).data.error, "not yet").toBe("daily_limit");
    expect(await storedOf(host.table), "nothing written while it waited").toBe(stored);
    await skew(host.table, 1);
    expect((await resume(host)).status).toBe(200);
    expect((await dailyStop(host.table)).unread, "read again").toBe(false);
    expect(await snapshot(host.table, (v) => [v.state!.phase, v.state!.hand!.n, v.state!.hand!.result]), "the same hand plays on").toEqual(["playing", n, null]);
    expect(await snapshot(host.table, (v) => v.state!.seats.find((x) => x.account === guest.id)!.offlineSince), "the guest it closed out is offline, so the seat hold runs").not.toBeNull();
  });

  it("stops the same way when D1 is spent at the deal: no state stored and no alarm set by the stop", async () => {
    const [host, guest] = await privateRoom(1);
    const before = await storedOf(host.table);
    const alarm = await snapshot(host.table, (v) => v.alarm());
    await vars(host.table, (e) => ({ DB: batchFailing(e.DB, () => Promise.reject(new Error(D1_WRITES))) }));
    host.send({ t: "start" });
    await until(() => host.closedWith !== null && guest.closedWith !== null, "both sockets closed");
    expect([host.closedWith, guest.closedWith]).toEqual([CLOSE_TABLES_FULL, CLOSE_TABLES_FULL]);
    expect(await storedOf(host.table), "no hand dealt, and no state stored by the stop").toBe(before);
    expect(await snapshot(host.table, (v) => v.alarm()), "no alarm set by the stop").toBe(alarm);
  });

  it("stops when a bill meets a spent D1: the tables' writes cannot go unmetered", async () => {
    const [host, guest] = await privateRoom(1);
    await deal(host, { t: "start" });
    const yesterday = String(utcDayOf(await nowOf(host.table)) - 1);
    await patch(host.table, (st) => {
      st.unbilled = { ...st.unbilled, [yesterday]: 3 };
    });
    await vars(host.table, (e) => ({ DB: batchFailing(e.DB, () => Promise.reject(new Error(D1_WRITES))) }));
    await advance(host.table, CLOCK.turn.tien_len + 1_000);
    await until(() => host.closedWith !== null && guest.closedWith !== null, "both sockets closed");
    expect([host.closedWith, guest.closedWith]).toEqual([CLOSE_TABLES_FULL, CLOSE_TABLES_FULL]);
  });

  it("lets an event whose bill meets a spent D1 finish and save before it stops: a host's removal is kept", async () => {
    const [host, guest] = await privateRoom(1);
    const yesterday = String(utcDayOf(await nowOf(host.table)) - 1);
    await patch(host.table, (st) => {
      st.unbilled = { ...st.unbilled, [yesterday]: 3 };
    });
    await vars(host.table, (e) => ({ DB: batchFailing(e.DB, () => Promise.reject(new Error(D1_WRITES))) }));
    host.send({ t: "kick", seat: guest.state.you });
    await until(() => host.closedWith !== null && guest.closedWith !== null, "both sockets closed");
    expect([guest.closedWith, host.closedWith]).toEqual([CLOSE_REMOVED, CLOSE_TABLES_FULL]);
    expect(await snapshot(host.table, async (v) => (await v.stored()).state.kicked), "the removal is stored").toContain(guest.id);
  });

  it("forgets its chat when it stops, so a room that reopens shows no one the lines from before", async () => {
    const [host, guest] = await privateRoom(1);
    host.send({ t: "chat", text: "hello" });
    await until(async () => (await chatHistory(host.table)) === 1, "the line kept for whoever joins");
    await vars(host.table, (e) => ({ DB: batchFailing(e.DB, () => Promise.reject(new Error(D1_WRITES))) }));
    host.send({ t: "start" });
    await until(() => host.closedWith !== null && guest.closedWith !== null, "both sockets closed");
    expect(await chatHistory(host.table)).toBe(0);
  });

  it("stops, instead of waiting to try its closing bill again, when that bill meets a spent D1", async () => {
    const [host] = await privateRoom(0);
    host.send({ t: "leave" });
    await until(() => host.closedWith !== null, "the host left");
    await vars(host.table, (e) => ({ DB: batchFailing(e.DB, () => Promise.reject(new Error(D1_WRITES))) }));
    await advance(host.table, CLOCK.idleClose + 1_000);
    expect((await dailyStop(host.table)).until, "stopped for the day").toBeGreaterThan(0);
    expect(await snapshot(host.table, (v) => v.state?.closeTries ?? 0), "no retry scheduled").toBe(0);
  });

  it("stops, instead of an unhandled rejection, when reading its state back after a timed-out event meets a spent quota", async () => {
    const [host, guest] = await privateRoom(1);
    await ioTimeout(host.table, 50);
    await vars(host.table, (e) => ({ DB: batchFailing(e.DB, () => new Promise<never>(() => {})) }));
    await failStorage(host.table, DO_ROWS_READ, ["get", "getAlarm"]);
    host.send({ t: "start" });
    await until(() => host.closedWith !== null && guest.closedWith !== null, "both sockets closed");
    expect(host.closedWith).toBe(CLOSE_TABLES_FULL);
    await restoreStorage(host.table);
  });

  it("does not reset itself when its first read meets a spent quota: it stops, closing the sockets it woke with, and any other error still throws", async () => {
    const [host] = await privateRoom(0);
    await failStorage(host.table, DO_ROWS_READ, ["get", "getAlarm"]);
    await reload(host.table);
    const stop = await dailyStop(host.table);
    expect([stop.until > 0, stop.unread]).toEqual([true, true]);
    await until(() => host.closedWith !== null, "the socket closed");
    expect(host.closedWith).toBe(CLOSE_TABLES_FULL);
    expect((await resume(host)).data.error).toBe("daily_limit");
    await failStorage(host.table, "SQLITE_IOERR", ["get"]);
    await expect(reload(host.table)).rejects.toThrow("SQLITE_IOERR");
    await restoreStorage(host.table);
  });

  it("voids, rather than settles, a stale hand whose settlement was cut short, and honours a payout D1 already made", async () => {
    for (const paidInD1 of [false, true]) {
      const [a, b] = [await Player.make({ aged: true }), await Player.make({ aged: true })];
      await a.join("/v1/tables/rooms", { room: "beginner" });
      await plainDeals(a.table);
      await b.join(`/v1/tables/rooms/${a.state.code}`);
      await deal(a, { t: "start" });
      const hand = await snapshot(a.table, (v) => ({ ref: v.state!.hand!.ref!, staked: v.state!.hand!.staked, seats: v.state!.seats.length }));
      await patch(a.table, (st) => {
        st.hand!.escrow = "settling";
      }, true);
      if (paidInD1) {
        const units = Array.from({ length: hand.seats }, () => 0);
        const [sa, sb] = [a.id, b.id].map((id) => hand.staked.find((x) => x.account === id)!);
        units[sa.seat] = 2;
        units[sb.seat] = -2;
        await settleStakes(env.DB, hand.ref, units, ROOMS.beginner, hand.staked, NOW);
      }
      const paid = [await coins(a.id), await coins(b.id)];
      await evict(a.table, CLOCK.staleTurn + MINUTE);
      await resume(a);
      const st = await snapshot(a.table, async (v) => (await v.stored()).state);
      const row = await env.DB.prepare("SELECT settles, outcome FROM coin_hands WHERE ref = ?").bind(hand.ref).first();
      if (paidInD1) {
        expect([st.phase, st.hand.result.aborted, st.hand.escrow], "D1's payout honoured").toEqual(["results", "too_long", "settled"]);
        expect([await coins(a.id), await coins(b.id)], "nothing moves again").toEqual(paid);
        expect(row).toEqual({ settles: 1, outcome: "settled" });
      } else {
        expect([st.phase, st.hand.result.aborted, st.hand.escrow], "voided, not settled").toEqual(["results", "too_long", "refunded"]);
        expect([await coins(a.id), await coins(b.id)], "every stake back").toEqual([1000, 1000]);
        expect(row).toEqual({ settles: 1, outcome: "refund" });
      }
    }
  });

  it("voids a staked hand it was stopped in when it wakes after the reset: every stake refunded once, even when the void's own save fails and it runs again", async () => {
    const [a, b] = [await Player.make({ aged: true }), await Player.make({ aged: true })];
    await a.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(a.table);
    await b.join(`/v1/tables/rooms/${a.state.code}`);
    await deal(a, { t: "start" });
    expect([await coins(a.id), await coins(b.id)]).toEqual([950, 950]);
    const ref = await snapshot(a.table, (v) => v.state!.hand!.ref!);
    await failStorage(a.table, DO_ROWS_WRITTEN);
    await advance(a.table, CLOCK.turn.tien_len + 1_000);
    await until(() => a.closedWith !== null, "the socket closed");
    const at = await nowOf(a.table);
    await skew(a.table, quotaResetAt(at) + MINUTE - at);
    const first = await resume(a);
    expect([first.status, first.data.error], "the void's own save met the spent quota").toEqual([503, "daily_limit"]);
    expect([await coins(a.id), await coins(b.id)], "refunded by the first void").toEqual([1000, 1000]);
    const again = await nowOf(a.table);
    expect((await dailyStop(a.table)).until, "a stop after 00:00 UTC lasts until the next one").toBe(quotaResetAt(again));
    await restoreStorage(a.table);
    await skew(a.table, quotaResetAt(again) - again);
    await resume(a);
    expect([await coins(a.id), await coins(b.id)], "and not again").toEqual([1000, 1000]);
    expect(await env.DB.prepare("SELECT settles, outcome FROM coin_hands WHERE ref = ?").bind(ref).first()).toEqual({ settles: 1, outcome: "refund" });
    expect(await snapshot(a.table, async (v) => {
      const st = (await v.stored()).state;
      return [st.phase, st.hand.result.aborted, st.hand.escrow];
    })).toEqual(["results", "too_long", "refunded"]);
  });
});
