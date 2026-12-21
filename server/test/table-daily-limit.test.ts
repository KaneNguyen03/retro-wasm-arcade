import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { handle } from "../src/index";
import { CLOSE_REMOVED, CLOSE_TABLES_FULL, TABLE_JOIN_PATH, TABLE_RESUME_PATH } from "../src/gen/proto";
import { quotaResetAt } from "../src/limits/quota";
import { CLOCK, ROOMS } from "../src/tables/config";
import { TABLE_LIMITS } from "../src/limits/budgets";
import { settle as settleStakes } from "../src/coins/escrow";
import { utcDayOf } from "../src/shared/time";
import { call, freshIp, MINUTE, newAccount, NOW } from "./helpers";
import { D1_WRITES, DO_ROWS_READ, DO_ROWS_WRITTEN } from "./quota-texts";
import { alarmNow, chatHistory, clock, closeOfStandIn, dailyStop, drained, failStorage, internals, ioTimeout, messageFromStandIn, patch, reload, restoreStorage, snapshot, vars, writes } from "./seams";
import { advance, coins, deal, plainDeals, Player, playOut, privateRoom, refusal, skew, until } from "./tables-helpers";
import { evict } from "./connection-helpers";

const storedOf = (table: string) => snapshot(table, async (v) => JSON.stringify(await v.stored()));
const nowOf = (table: string) => clock(table, (c) => c.now());
const resume = (p: Player) => call("POST", TABLE_RESUME_PATH, { key: p.key, body: { table: p.table } });

async function nobodyToHost(): Promise<Player> {
  const [host, guest] = await privateRoom(1);
  await deal(host, { t: "start" });
  host.send({ t: "leave" });
  guest.send({ t: "leave" });
  await until(async () => (await snapshot(host.table, (v) => v.state!.host)) === null, "nobody hosts");
  return host;
}

async function upgrade(table: string): Promise<{ status: number; code?: number }> {
  const req = new Request(`http://api.test/v1/tables/${table}/socket?ticket=${"a".repeat(32)}`, { headers: { upgrade: "websocket", "cf-connecting-ip": freshIp() } });
  const res = await handle(req, env, NOW);
  if (res.status !== 101 || !res.webSocket) return { status: res.status };
  const ws = res.webSocket;
  const closed = new Promise<number>((done) => ws.addEventListener("close", (e) => done(e.code)));
  ws.accept();
  return { status: 101, code: await closed };
}

function batchFailing(db: D1Database, f: (statements: D1PreparedStatement[]) => Promise<D1Result[]>): D1Database {
  return new Proxy(db, {
    get: (target, prop) => {
      if (prop === "batch") return f;
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

describe("a card table past the free plan's daily limit", () => {
  it("closes its sockets with 4006 when its storage writes are spent, keeps what it stored, and answers every call from memory, writing nothing, until it may read again", async () => {
    const [host, guest] = await privateRoom(1);
    await deal(host, { t: "start" });
    const stored = await storedOf(host.table);
    await failStorage(host.table, DO_ROWS_WRITTEN);
    await advance(host.table, CLOCK.turn.tien_len + 1_000);
    await until(() => host.closedWith !== null && guest.closedWith !== null, "both sockets closed");
    expect([host.closedWith, guest.closedWith]).toEqual([CLOSE_TABLES_FULL, CLOSE_TABLES_FULL]);
    const at = await nowOf(host.table);
    const stop = await dailyStop(host.table);
    expect(stop.until, "10 minutes, never past 00:00 UTC").toBe(Math.min(quotaResetAt(at), at + CLOCK.limitRecheck));
    expect(stop.byAlarm, "the stop came in an alarm, and forgets it: the read after it counts no alarm write").toBe(false);
    await restoreStorage(host.table);
    expect(await storedOf(host.table), "what it stored, untouched").toBe(stored);
    const alarm = await snapshot(host.table, (v) => v.alarm());
    const written = await writes(host.table, async () => {
      const back = await resume(host);
      expect([back.status, back.data.error]).toEqual([503, "daily_limit"]);
      expect(await upgrade(host.table), "a new socket is closed at once").toEqual({ status: 101, code: CLOSE_TABLES_FULL });
      expect(await messageFromStandIn(host.table, '{"t":"pass","ply":0}'), "a message closes its socket").toBe(CLOSE_TABLES_FULL);
      await alarmNow(host.table);
    });
    expect(written, "no storage write while stopped").toBe(0);
    expect(await storedOf(host.table), "still what it stored").toBe(stored);
    expect(await snapshot(host.table, (v) => v.alarm()), "no alarm set").toBe(alarm);
  });

  it("reads again 10 minutes after a stop 15 minutes before the reset, and voids the hand it was stopped in rather than play it on with stand-ins", async () => {
    const [host, guest] = await privateRoom(1);
    const at = await nowOf(host.table);
    await skew(host.table, quotaResetAt(at) - 15 * MINUTE - at);
    await deal(host, { t: "start" });
    const n = await snapshot(host.table, (v) => v.state!.hand!.n);
    await failStorage(host.table, DO_ROWS_WRITTEN);
    await advance(host.table, CLOCK.turn.tien_len + 1_000);
    await until(() => host.closedWith !== null && guest.closedWith !== null, "both sockets closed");
    expect((await dailyStop(host.table)).until).toBe((await nowOf(host.table)) + CLOCK.limitRecheck);
    const stored = await storedOf(host.table);
    await restoreStorage(host.table);
    await skew(host.table, CLOCK.limitRecheck - 1);
    expect((await resume(host)).data.error, "not yet").toBe("daily_limit");
    expect(await storedOf(host.table), "nothing written while it waited").toBe(stored);
    await skew(host.table, 1);
    expect((await resume(host)).status, "the read works: open again").toBe(200);
    expect((await dailyStop(host.table)).unread, "read again").toBe(false);
    expect((await dailyStop(host.table)).voidPending, "the void is done, so no later read voids a hand that is in play then").toBe(false);
    expect(await snapshot(host.table, async (v) => {
      const st = (await v.stored()).state;
      return [st.phase, st.hand.n, st.hand.result.aborted];
    }), "the hand it was stopped in, voided").toEqual(["results", n, "tables_full"]);
    expect(await snapshot(host.table, (v) => v.state!.seats.find((x) => x.account === guest.id)!.offlineSince), "the guest it closed out is offline, so the seat hold runs").not.toBeNull();
  });

  it("stops no later than 00:00 UTC: a stop about a minute before the reset reads again at the reset, and voids the hand it was stopped in although its turn is too recent for the eviction rule", async () => {
    const [host, guest] = await privateRoom(1);
    const at = await nowOf(host.table);
    const reset = quotaResetAt(at);
    await skew(host.table, reset - 90_000 - at);
    await deal(host, { t: "start" });
    const n = await snapshot(host.table, (v) => v.state!.hand!.n);
    await failStorage(host.table, DO_ROWS_WRITTEN);
    await advance(host.table, CLOCK.turn.tien_len + 1_000);
    await until(() => host.closedWith !== null && guest.closedWith !== null, "both sockets closed");
    expect((await dailyStop(host.table)).until).toBe(reset);
    await restoreStorage(host.table);
    await skew(host.table, reset - (await nowOf(host.table)));
    expect((await resume(host)).status, "read again at the reset").toBe(200);
    expect(await snapshot(host.table, async (v) => {
      const st = (await v.stored()).state;
      return [st.phase, st.hand.n, st.hand.result.aborted];
    })).toEqual(["results", n, "tables_full"]);
  });

  it("voids the hand it was stopped in after an eviction forgot the stop, when the turn it cut began more than CLOCK.turn plus CLOCK.cutShort before the next call: refunded once", async () => {
    const [a, b] = [await Player.make({ aged: true }), await Player.make({ aged: true })];
    await a.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(a.table);
    await b.join(TABLE_JOIN_PATH, { code: a.state.code });
    await deal(a, { t: "start" });
    expect([await coins(a.id), await coins(b.id)]).toEqual([950, 950]);
    const ref = await snapshot(a.table, (v) => v.state!.hand!.ref!);
    await failStorage(a.table, DO_ROWS_WRITTEN);
    await advance(a.table, CLOCK.turn.tien_len + 1_000);
    await until(() => a.closedWith !== null, "the socket closed");
    await restoreStorage(a.table);
    await evict(a.table, CLOCK.cutShort + MINUTE);
    expect((await dailyStop(a.table)).until, "the new instance knows of no stop").toBe(0);
    await resume(a);
    expect(await snapshot(a.table, async (v) => {
      const st = (await v.stored()).state;
      return [st.phase, st.hand.result.aborted, st.hand.escrow];
    }), "voided from what it stored alone").toEqual(["results", "tables_full", "refunded"]);
    expect([await coins(a.id), await coins(b.id)]).toEqual([1000, 1000]);
    expect(await env.DB.prepare("SELECT settles, outcome FROM coin_hands WHERE ref = ?").bind(ref).first()).toEqual({ settles: 1, outcome: "refund" });
  });

  it("plays the hand on after an eviction with no stop, when its turn began less than CLOCK.turn plus CLOCK.cutShort before the call", async () => {
    const [host] = await privateRoom(1);
    await deal(host, { t: "start" });
    const n = await snapshot(host.table, (v) => v.state!.hand!.n);
    await evict(host.table, CLOCK.turn.tien_len + 30_000);
    await resume(host);
    expect(await snapshot(host.table, (v) => [v.state!.phase, v.state!.hand!.n, v.state!.hand!.result])).toEqual(["playing", n, null]);
  });

  it("measures the cut from the start of the turn, not from the shorter deadline of a player whose socket closed while the table was evicted", async () => {
    const [host, guest] = await privateRoom(1);
    await deal(host, { t: "start" });
    const n = await snapshot(host.table, (v) => v.state!.hand!.n);
    await evict(host.table, CLOCK.turn.tien_len + CLOCK.cutShort - 10_000);
    host.close();
    guest.close();
    await until(async () => snapshot(host.table, (v) => v.state!.seats.every((x) => x.kind !== "human" || x.offlineSince !== null)), "both seats offline");
    await drained(host.table);
    expect(await snapshot(host.table, (v) => [v.state!.hand!.n, v.state!.hand!.result?.aborted])).toEqual([n, undefined]);
  });

  it("does not void a hand that is already over but stored in play (an outright win at the deal whose stake hold was cut): it ends with its results", async () => {
    const [a, b] = [await Player.make({ aged: true }), await Player.make({ aged: true })];
    await a.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(a.table, true);
    await b.join(TABLE_JOIN_PATH, { code: a.state.code });
    await internals(a.table, (t: any) => {
      t.env = { ...t.env, DB: batchFailing(t.env.DB, (st) => (t.state?.hand?.escrow === "holding" ? env.DB.batch(st).then(() => Promise.reject(new Error("D1 answer lost"))) : env.DB.batch(st))) };
    });
    a.send({ t: "start" });
    await until(async () => (await snapshot(a.table, (v) => v.state!.hand?.escrow)) === "holding", "the hold cut short");
    await drained(a.table);
    const ref = await snapshot(a.table, (v) => v.state!.hand!.ref!);
    expect([await coins(a.id), await coins(b.id)], "the hold landed; only its answer was lost").toEqual([950, 950]);
    await evict(a.table, CLOCK.turn.tien_len + CLOCK.cutShort + MINUTE);
    await advance(a.table, 0);
    expect(await snapshot(a.table, async (v) => {
      const st = (await v.stored()).state;
      return [st.phase, st.hand.result.aborted ?? null, st.hand.escrow];
    })).toEqual(["results", null, "refunded"]);
    expect(await env.DB.prepare("SELECT settles, outcome FROM coin_hands WHERE ref = ?").bind(ref).first(), "refunded exactly once").toEqual({ settles: 1, outcome: "refund" });
  });

  it("does not deal in a waiting join whose socket never opened once its ticket has run out: no hand played by stand-ins for it", async () => {
    const [host] = await privateRoom(1);
    await deal(host, { t: "start" });
    const w = await newAccount();
    const joined = await call("POST", TABLE_JOIN_PATH, { key: w.key, body: { code: host.state.code } });
    expect(joined.data.waiting, "waiting for the next hand").toBeGreaterThanOrEqual(0);
    await advance(host.table, CLOCK.handMax + 10);
    await advance(host.table, CLOCK.resultsPrivate + 1_000);
    expect(await snapshot(host.table, (v) => [v.state!.phase, v.state!.seats.some((x) => x.account === w.id || x.next?.account === w.id)])).toEqual(["playing", false]);
  });

  it("deals in a waiting join whose socket has not opened yet while its ticket is still good, seated offline", async () => {
    const [host, guest] = await privateRoom(1);
    for (const seat of [2, 3]) expect(await refusal(host, { t: "seat", seat, bot: -1 }, { skew: 0 })).toBeNull();
    await deal(host, { t: "start" });
    const late = await newAccount();
    const joined = await call("POST", TABLE_JOIN_PATH, { key: late.key, body: { code: host.state.code } });
    expect(joined.data.waiting, "waiting for the next hand").toBeGreaterThanOrEqual(0);
    await playOut(host.table, [host, guest]);
    guest.send({ t: "again" });
    await deal(host, { t: "again" });
    expect(await snapshot(host.table, (v) => {
      const x = v.state!.seats.find((y) => y.account === late.id);
      return x ? [x.kind, x.offlineSince !== null, x.connectedOnce] : null;
    })).toEqual(["human", true, false]);
  });

  it("hands a private room on when its host is a waiting join whose socket never opened and whose ticket ran out", async () => {
    const room = await nobodyToHost();
    const ghost = await newAccount();
    expect((await call("POST", TABLE_JOIN_PATH, { key: ghost.key, body: { code: room.state.code } })).data.waiting).toBeGreaterThanOrEqual(0);
    expect(await snapshot(room.table, (v) => v.state!.host), "the first to come hosts").toBe(ghost.id);
    const friend = await Player.make();
    await friend.join(TABLE_JOIN_PATH, { code: room.state.code });
    await advance(room.table, CLOCK.handMax + 10);
    await advance(room.table, CLOCK.resultsPrivate + 1_000);
    expect(await snapshot(room.table, (v) => [v.state!.phase, v.state!.host])).toEqual(["playing", friend.id]);
  });

  it("hands a private room on when its host leaves while waiting for the next hand", async () => {
    const room = await nobodyToHost();
    const ghost = await Player.make();
    await ghost.join(TABLE_JOIN_PATH, { code: room.state.code });
    expect(await snapshot(room.table, (v) => v.state!.host), "the first to come hosts").toBe(ghost.id);
    const friend = await Player.make();
    await friend.join(TABLE_JOIN_PATH, { code: room.state.code });
    ghost.send({ t: "leave" });
    await until(async () => !(await snapshot(room.table, (v) => v.state!.seats.some((x) => x.next?.account === ghost.id))), "the place given up");
    await advance(room.table, CLOCK.handMax + 10);
    await advance(room.table, CLOCK.resultsPrivate + 1_000);
    expect(await snapshot(room.table, (v) => [v.state!.phase, v.state!.host])).toEqual(["playing", friend.id]);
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

  it("stops when a closed table's last bill, for a socket that closes after it, meets a spent D1", async () => {
    const [host] = await privateRoom(0);
    host.send({ t: "leave" });
    await until(() => host.closedWith !== null, "the host left");
    await advance(host.table, CLOCK.idleClose + 1_000);
    expect(await snapshot(host.table, (v) => v.state), "closed and forgotten").toBeNull();
    await vars(host.table, (e) => ({ DB: batchFailing(e.DB, () => Promise.reject(new Error(D1_WRITES))) }));
    await closeOfStandIn(host.table, host.id, TABLE_LIMITS.messagesPerRequest);
    expect((await dailyStop(host.table)).until, "stopped for the day").toBeGreaterThan(0);
  });

  it("goes on when a player sends the quota's own words: only Cloudflare's errors stop a table", async () => {
    const [host, guest] = await privateRoom(1);
    host.send({ t: "chat", text: D1_WRITES.slice(0, 200) });
    host.send({ t: DO_ROWS_WRITTEN });
    await until(() => guest.inbox.some((m) => m.t === "chat") && host.inbox.some((m) => m.t === "error" && m.code === "unknown_message"), "the chat line and the refusal");
    await drained(host.table);
    expect([(await dailyStop(host.table)).until, host.closedWith, guest.closedWith]).toEqual([0, null, null]);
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

  it("stops when its read of the state (load, which the constructor runs) meets a spent quota, closing the sockets it holds, while any other error still throws", async () => {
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

  it("settles again, rather than voids, a hand whose settlement a stop cut short, and honours a payout D1 already made", async () => {
    for (const paidInD1 of [false, true]) {
      const [a, b] = [await Player.make({ aged: true }), await Player.make({ aged: true })];
      await a.join("/v1/tables/rooms", { room: "beginner" });
      await plainDeals(a.table);
      await b.join(TABLE_JOIN_PATH, { code: a.state.code });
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
      await failStorage(a.table, DO_ROWS_WRITTEN);
      await advance(a.table, CLOCK.turn.tien_len + 1_000);
      await until(() => a.closedWith !== null, "the socket closed");
      await restoreStorage(a.table);
      await skew(a.table, CLOCK.limitRecheck);
      await resume(a);
      const st = await snapshot(a.table, async (v) => (await v.stored()).state);
      const row = await env.DB.prepare("SELECT settles, outcome FROM coin_hands WHERE ref = ?").bind(hand.ref).first();
      expect([st.phase, st.hand.result.aborted, st.hand.escrow], "settled, not voided").toEqual(["results", null, "settled"]);
      expect(row).toEqual({ settles: 1, outcome: "settled" });
      if (paidInD1) expect([await coins(a.id), await coins(b.id)], "D1's payout honoured, nothing moves again").toEqual(paid);
      else expect([await coins(a.id), await coins(b.id)], "the hand's units (none yet) settled").toEqual([1000, 1000]);
    }
  });

  it("voids a staked hand it was stopped in when it reads again: every stake refunded once, even when the void's own save fails and it runs again", async () => {
    const [a, b] = [await Player.make({ aged: true }), await Player.make({ aged: true })];
    await a.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(a.table);
    await b.join(TABLE_JOIN_PATH, { code: a.state.code });
    await deal(a, { t: "start" });
    expect([await coins(a.id), await coins(b.id)]).toEqual([950, 950]);
    const ref = await snapshot(a.table, (v) => v.state!.hand!.ref!);
    await failStorage(a.table, DO_ROWS_WRITTEN);
    await advance(a.table, CLOCK.turn.tien_len + 1_000);
    await until(() => a.closedWith !== null, "the socket closed");
    await skew(a.table, CLOCK.limitRecheck);
    const first = await resume(a);
    expect([first.status, first.data.error], "the void's own save met the spent quota").toEqual([503, "daily_limit"]);
    expect([await coins(a.id), await coins(b.id)], "refunded by the first void").toEqual([1000, 1000]);
    await restoreStorage(a.table);
    await skew(a.table, CLOCK.limitRecheck);
    await resume(a);
    expect([await coins(a.id), await coins(b.id)], "and not again").toEqual([1000, 1000]);
    expect(await env.DB.prepare("SELECT settles, outcome FROM coin_hands WHERE ref = ?").bind(ref).first()).toEqual({ settles: 1, outcome: "refund" });
    expect(await snapshot(a.table, async (v) => {
      const st = (await v.stored()).state;
      return [st.phase, st.hand.result.aborted, st.hand.escrow];
    })).toEqual(["results", "tables_full", "refunded"]);
  });
});
