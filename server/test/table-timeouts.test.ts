import { env } from "cloudflare:test";
import { afterEach, describe, expect, it } from "vitest";
import { TABLE_JOIN_PATH, TABLE_RESUME_PATH } from "../src/gen/proto";
import { handle } from "../src/index";
import { TimedOut, timedDb, within } from "../src/tables/deadline";
import { dayOf, utcDayOf } from "../src/shared/time";
import { alarmOf, drop, meterOf, storedOf, tableWrites } from "./connection-helpers";
import { call, freshIp } from "./helpers";
import { internals, ioTimeout, snapshot } from "./seams";
import { advance, joinedTables, Msg, NOW, plainDeals, Player, playOut, privateRoom, settle, skew, stateWhere, until, withoutCounts } from "./tables-helpers";

const never = () => new Promise<never>(() => {});

afterEach(async () => {
  for (const table of joinedTables) {
    await internals(table, async (t: any) => {
      t.later = () => {};
      t.ioTimeoutMs = 5_000;
      t.env = { ...t.env, DB: env.DB, LOBBY: env.LOBBY };
      await t.queue;
      t.state = null;
      await t.ctx.storage.deleteAlarm();
      await t.ctx.storage.deleteAll();
      for (const w of t.ctx.getWebSockets()) w.close(1000, "test over");
    });
  }
  joinedTables.clear();
});
const LIMIT_MS = 200;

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
  await internals(table, (t: any) => {
    t.ioTimeoutMs = LIMIT_MS;
    t.env = { ...t.env, DB: stalling(env.DB, stalls) };
  });
}

async function unstall(table: string): Promise<void> {
  await internals(table, (t: any) => {
    t.ioTimeoutMs = 5_000;
    t.env = { ...t.env, DB: env.DB };
  });
}

type Mode = "ok" | "never" | "late";

function controlled(db: D1Database, mode: (sql: string) => Mode, lateMs: number, landed: { n: number }, gate?: Promise<void>): D1Database {
  const real = new WeakMap<object, D1PreparedStatement>();
  const sqlOf = new WeakMap<object, string>();
  const later = <T>(run: () => Promise<T>) =>
    (gate ?? new Promise<void>((go) => setTimeout(go, lateMs))).then(() => run().finally(() => (landed.n += 1)));
  const wrap = (statement: D1PreparedStatement, sql: string): D1PreparedStatement => {
    const p = new Proxy(statement, {
      get(target, prop) {
        if (prop === "bind") return (...values: unknown[]) => wrap(target.bind(...values), sql);
        const value = Reflect.get(target, prop, target);
        if (typeof value !== "function") return value;
        if (prop === "first" || prop === "run" || prop === "all" || prop === "raw") {
          return (...args: unknown[]) => {
            const m = mode(sql);
            if (m === "never") return never();
            if (m === "late") return later(() => value.apply(target, args));
            return value.apply(target, args);
          };
        }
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
      if (prop === "batch")
        return (list: D1PreparedStatement[]) => {
          const modes = list.map((st) => mode(sqlOf.get(st) ?? ""));
          const run = () => target.batch(list.map((st) => real.get(st) ?? st));
          if (modes.includes("never")) return never();
          if (modes.includes("late")) return later(run);
          return run();
        };
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

async function control(table: string, mode: (sql: string) => Mode, lateMs = 600, gate?: Promise<void>): Promise<{ n: number }> {
  const landed = { n: 0 };
  await internals(table, (t: any) => {
    t.ioTimeoutMs = LIMIT_MS;
    t.env = { ...t.env, DB: controlled(env.DB, mode, lateMs, landed, gate) };
  });
  return landed;
}

async function stakedPair(): Promise<[Player, Player]> {
  const host = await Player.make({ aged: true });
  await host.join("/v1/tables/rooms", { room: "beginner" });
  await plainDeals(host.table);
  const guest = await Player.make({ aged: true });
  expect((await guest.join(TABLE_JOIN_PATH, { code: host.state.code })).status).toBe(200);
  return [host, guest];
}

const coinsOf = async (id: string) => (await env.DB.prepare("SELECT coins FROM accounts WHERE id = ?").bind(id).first<{ coins: number }>())!.coins;
const settlementOf = async (ref: string) => ({
  settles: (await env.DB.prepare("SELECT settles FROM coin_hands WHERE ref = ?").bind(ref).first<{ settles: number }>())!.settles,
  paid: (await env.DB.prepare("SELECT account_id FROM coin_ledger WHERE ref = ? AND reason = 'settle' ORDER BY account_id").bind(ref).all<{ account_id: string }>()).results.map((r) => r.account_id),
});
const openSockets = (p: Player) => snapshot(p.table, (v) => v.openSockets(p.id));

async function answered(p: Player): Promise<boolean> {
  const from = p.inbox.length;
  p.send({ t: "ping" });
  for (let i = 0; i < 200; i++) {
    if (p.inbox.slice(from).some((m) => m.t === "pong")) return true;
    await settle(10);
  }
  return false;
}

const phaseOf = (table: string) => snapshot(table, (v) => v.state!.phase);

async function afterOneHand(): Promise<Player> {
  const p = await Player.make();
  await p.join("/v1/tables/rooms", { room: "beginner" });
  await plainDeals(p.table);
  p.send({ t: "start" });
  await until(async () => (await phaseOf(p.table)) === "playing", "the deal");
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
    await until(async () => (await internals(p.table, (t: any) => t.recovered)) === false, "the event giving up");
    expect(Date.now() - t0).toBeLessThan(5_000);
    expect((await p.latest()).phase).toBe("results");
    expect(await storedOf(p.table)).toEqual(saved);
    expect(withoutCounts(await snapshot(p.table, (v) => v.state))).toEqual(withoutCounts(saved));
    expect(await alarmOf(p.table)).toBeGreaterThanOrEqual(Date.now() + 25_000);
    expect(await answered(p)).toBe(true);
    stuck = false;
    await unstall(p.table);
    p.send({ t: "again" });
    await until(async () => (await phaseOf(p.table)) === "playing", "the deal");
    const s = await p.latest();
    expect(s.phase).toBe("playing");
    expect(s.hand.n).toBe(2);
    expect(s.you).toBeGreaterThanOrEqual(0);
  });

  it("D1 never answers when a hand ends: the hand still ends after the time-out, and its writes are billed once when D1 answers", async () => {
    const p = await Player.make();
    await p.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(p.table);
    const day = await snapshot(p.table, (v) => utcDayOf(v.now));
    p.send({ t: "start" });
    await until(async () => (await phaseOf(p.table)) === "playing", "the deal");
    const before = await tableWrites(day);
    const start = await meterOf(p.table);
    let stuck = true;
    await stall(p.table, (sql) => stuck && sql.startsWith("INSERT INTO table_writes"));
    const timeouts = { n: 0 };
    await internals(p.table, (t: any) => {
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
    await unstall(p.table);
    await internals(p.table, (t: any) => t.exclusive(() => t.bill(true), () => undefined));
    const end = await meterOf(p.table);
    expect((await tableWrites(day)) - before + end.unbilled - start.unbilled).toBe(end.written - start.written);
    expect(end.unbilled).toBe(0);
  });


  it("the lobby never answers: a join still gets its seat, and the table plays on", async () => {
    const p = await Player.make();
    await p.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(p.table);
    await internals(p.table, (t: any) => {
      t.ioTimeoutMs = LIMIT_MS;
      t.env = { ...t.env, LOBBY: { idFromName: (n: string) => env.LOBBY.idFromName(n), get: () => ({ fetch: never }) } };
    });
    const q = await Player.make();
    const t0 = Date.now();
    expect((await q.join(TABLE_JOIN_PATH, { code: p.state.code })).status).toBe(200);
    expect(Date.now() - t0).toBeLessThan(5_000);
    p.send({ t: "start" });
    await until(async () => (await phaseOf(p.table)) === "playing", "the deal");
    await until(async () => (await p.latest()).phase === "playing", "the deal on the page");
    expect(await answered(q)).toBe(true);
  });

  it("a deal batch that commits after its time-out counts the hand once for each player, as it does at all tables", async () => {
    const p = await afterOneHand();
    const day = await snapshot(p.table, (v) => dayOf(v.now));
    const utc = await snapshot(p.table, (v) => utcDayOf(v.now));
    const mine = async () => (await env.DB.prepare("SELECT hands FROM table_hands WHERE account_id = ? AND day = ?").bind(p.id, day).first<{ hands: number }>())?.hands ?? 0;
    const all = async () => (await env.DB.prepare("SELECT hands FROM table_writes WHERE day = ?").bind(utc).first<{ hands: number }>())?.hands ?? 0;
    const [mine0, all0] = [await mine(), await all()];
    let late = true;
    const landed = await control(p.table, (sql) => (late && sql.includes("INSERT INTO table_hands") ? "late" : "ok"));
    p.send({ t: "again" });
    await until(() => landed.n > 0, "the late deal batch");
    expect((await p.latest()).phase).toBe("results");
    expect((await all()) - all0).toBe(1);
    late = false;
    await unstall(p.table);
    p.send({ t: "again" });
    await until(async () => (await snapshot(p.table, (v) => v.state!.phase)) === "playing", "the deal");
    expect((await all()) - all0).toBe(1);
    expect((await mine()) - mine0).toBe(1);
  });

  it("a stake hold that commits after the table refunded its hand holds nothing: the coins stay with the players", async () => {
    const [host, guest] = await stakedPair();
    let late = true;
    const landed = await control(host.table, (sql) => (late && sql.startsWith("INSERT INTO coin_hands") ? "late" : "ok"), 800);
    host.send({ t: "start" });
    await until(async () => (await snapshot(host.table, (v) => v.state!.hand?.escrow)) === "holding", "the hold under way");
    await until(async () => (await internals(host.table, (t: any) => t.recovered)) === false, "the event giving up");
    expect(await answered(host)).toBe(true);
    await until(() => landed.n > 0, "the late hold");
    late = false;
    await unstall(host.table);
    const ref = await snapshot(host.table, (v) => v.state!.hand!.ref!);
    expect(await snapshot(host.table, (v) => v.state!.hand!.escrow)).toBe("refunded");
    const holds = (await env.DB.prepare("SELECT COUNT(*) AS n FROM coin_holds WHERE ref = ?").bind(ref).first<{ n: number }>())!.n;
    expect(holds).toBe(0);
    expect([await coinsOf(host.id), await coinsOf(guest.id)]).toEqual([1000, 1000]);
  });

  it("a settlement applied late, before the table tries it again, pays once: the retry finds it done", async () => {
    const [host, guest] = await stakedPair();
    await plainDeals(host.table, true);
    let n = 0;
    let open = () => {};
    const gate = new Promise<void>((go) => (open = go));
    const landed = await control(host.table, (sql) => (sql.startsWith("UPDATE coin_hands SET settles") ? (++n === 1 ? "late" : "ok") : "ok"), 0, gate);
    await ioTimeout(host.table, 1_000);
    host.send({ t: "start" });
    await until(() => n > 0, "the settlement sent");
    await gaveUp(host.table);
    const ref = await snapshot(host.table, (v) => v.state!.hand!.ref!);
    open();
    await until(() => landed.n > 0, "the late settlement");
    expect(n).toBe(1);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM coin_holds WHERE ref = ?").bind(ref).first<{ n: number }>())!.n, "the late settlement committed").toBe(0);
    await unstall(host.table);
    expect(await answered(host)).toBe(true);
    await until(async () => (await snapshot(host.table, (v) => v.state!.phase)) === "results", "the results");
    expect(await settlementOf(ref)).toEqual({ settles: 1, paid: [host.id, guest.id].sort() });
    expect((await coinsOf(host.id)) + (await coinsOf(guest.id))).toBe(2000);
  });

  it("a settlement whose retry lands first pays once: the late one is refused when it arrives", async () => {
    const [host, guest] = await stakedPair();
    host.send({ t: "start" });
    await until(async () => (await snapshot(host.table, (v) => v.state!.hand?.escrow)) === "held", "the stakes held");
    const ref = await snapshot(host.table, (v) => v.state!.hand!.ref!);
    let n = 0;
    let open = () => {};
    const gate = new Promise<void>((go) => (open = go));
    const landed = await control(host.table, (sql) => (sql.startsWith("UPDATE coin_hands SET settles") ? (++n === 1 ? "late" : "ok") : "ok"), 0, gate);
    for (let guard = 0; guard < 600 && n === 0; guard++) {
      let moved = false;
      for (const p of [host, guest]) if (await p.act()) moved = true;
      if (!moved) await advance(host.table, 1_000);
    }
    const settled = async () => (await snapshot(host.table, (v) => v.state!.hand?.escrow)) === "settled";
    await until(async () => (await settled()) || (await internals(host.table, (t: any) => t.recovered)) === false, "the first settlement given up");
    if (!(await settled())) await advance(host.table, 31_000);
    await until(settled, "the retry settled");
    expect(landed.n).toBe(0);
    open();
    await until(() => landed.n > 0, "the late settlement");
    await unstall(host.table);
    expect(await settlementOf(ref)).toEqual({ settles: 1, paid: [host.id, guest.id].sort() });
    expect((await coinsOf(host.id)) + (await coinsOf(guest.id))).toBe(2000);
  });

  it("a time-out after the socket was accepted closes that socket: the 503 leaves nothing open", async () => {
    const p = await afterOneHand();
    await drop(p);
    await advance(p.table, 70_000);
    expect(await snapshot(p.table, (v) => [v.state!.phase, v.state!.startRequested])).toEqual(["waiting", true]);
    const r = await call("POST", TABLE_RESUME_PATH, { key: p.key, body: { table: p.table }, now: NOW });
    expect(r.status).toBe(200);
    await control(p.table, (sql) => (sql.includes("INSERT INTO table_hands") ? "never" : "ok"));
    const res = await handle(new Request(`http://api.test/v1/tables/${p.table}/socket?ticket=${r.data.ticket}`, { headers: { upgrade: "websocket", "cf-connecting-ip": freshIp() } }), env, NOW);
    expect(res.status).toBe(503);
    expect(await openSockets(p)).toBe(0);
  });

  it("while D1 stays stuck, every retry alarm is still counted: a time-out keeps the counts only memory had", async () => {
    const p = await afterOneHand();
    const utc = await snapshot(p.table, (v) => utcDayOf(v.now));
    const before = await tableWrites(utc);
    const start = await meterOf(p.table);
    await control(p.table, () => "never");
    for (let i = 0; i < 5; i++) await advance(p.table, 61_000);
    await unstall(p.table);
    await internals(p.table, (t: any) => t.exclusive(() => t.bill(true), () => undefined));
    const end = await meterOf(p.table);
    expect(end.written - start.written).toBe(5);
    expect((await tableWrites(utc)) - before + end.unbilled - start.unbilled).toBe(5);
  });

  it("what an admit owes the shares is kept over a timed-out event, and written with the next bill", async () => {
    const p = await Player.make();
    await p.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(p.table);
    const stranger = await Player.make();
    expect((await call("POST", TABLE_RESUME_PATH, { key: stranger.key, body: { table: p.table }, now: NOW })).status).toBe(404);
    await stall(p.table, () => true);
    p.send({ t: "start" });
    await until(async () => (await internals(p.table, (t: any) => t.recovered)) === false, "the event giving up");
    await unstall(p.table);
    await internals(p.table, (t: any) => t.exclusive(() => t.bill(true), () => undefined));
    const row = await env.DB.prepare("SELECT requests FROM table_hands WHERE account_id = ? AND day = ?").bind(stranger.id, dayOf(NOW)).first<{ requests: number }>();
    expect(row?.requests).toBe(7);
  });

  it("a START while D1 is stuck gives up like any event: the table goes back to what it saved and answers", async () => {
    const p = await Player.make();
    await p.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(p.table);
    expect(await internals(p.table, (t: any) => t.recovered)).toBe(true);
    await stall(p.table, () => true);
    p.send({ t: "start" });
    await until(async () => (await internals(p.table, (t: any) => t.recovered)) === false, "the event giving up");
    expect(await snapshot(p.table, (v) => [v.state!.phase, v.state!.startRequested])).toEqual(["waiting", false]);
    expect(await answered(p)).toBe(true);
  });


  it("PLAY AGAIN for a free seat (a connected player whose seat was given up) while the lobby is stuck is refused as busy, not left unanswered", async () => {
    const [host, guest] = await stakedPair();
    host.send({ t: "start" });
    await until(async () => (await snapshot(host.table, (v) => v.state!.phase)) === "playing", "the deal");
    expect((await playOut(host.table, [host, guest])).phase).toBe("results");
    await internals(host.table, async (t: any) => {
      const i = t.state.seats.findIndex((x: { account: string | null }) => x.account === guest.id);
      t.state.seats[i] = { ...t.state.seats[i], kind: "empty", account: null, name: "", ready: false };
      t.lastSaved = "";
      await t.save();
    });
    await internals(host.table, (t: any) => {
      t.ioTimeoutMs = LIMIT_MS;
      t.env = { ...t.env, LOBBY: { idFromName: (n: string) => env.LOBBY.idFromName(n), get: () => ({ fetch: never }) } };
    });
    const from = guest.inbox.length;
    guest.send({ t: "again" });
    await until(() => guest.inbox.slice(from).some((m) => m.t === "refused"), "a refusal");
    expect(guest.inbox.slice(from).find((m) => m.t === "refused")).toMatchObject({ reason: "busy", for: "again" });
    expect(await snapshot(host.table, (v) => v.state!.seats.some((x) => x.account === guest.id))).toBe(false);
  });

  it("a deal after one that dealt nothing and could not release its hold counts the new hand and holds it afresh", async () => {
    const a = await Player.make();
    await a.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(a.table);
    const day = await snapshot(a.table, (v) => dayOf(v.now));
    const utc = await snapshot(a.table, (v) => utcDayOf(v.now));
    const handsOf = async (id: string) => (await env.DB.prepare("SELECT hands FROM table_hands WHERE account_id = ? AND day = ?").bind(id, day).first<{ hands: number }>())?.hands ?? 0;
    const all = async () => (await env.DB.prepare("SELECT hands FROM table_writes WHERE day = ?").bind(utc).first<{ hands: number }>())?.hands ?? 0;
    await env.DB.prepare("INSERT INTO table_hands (account_id, day, hands) VALUES (?, ?, 150) ON CONFLICT(account_id, day) DO UPDATE SET hands = 150").bind(a.id, day).run();
    let stallRelease = true;
    await control(a.table, (sql) => (stallRelease && sql.startsWith("DELETE FROM table_holds") ? "never" : "ok"));
    const all0 = await all();
    a.send({ t: "start" });
    await until(() => a.closedWith !== null, "the player past the cap closed out");
    await until(async () => ((await snapshot(a.table, (v) => v.state!.release ?? [])) as string[]).length === 1, "the release waiting");
    expect(await snapshot(a.table, (v) => [v.state!.phase, v.state!.seats.filter((x) => x.kind === "human").length])).toEqual(["waiting", 0]);
    expect((await all()) - all0).toBe(1);
    const code = await snapshot(a.table, (v) => v.state!.code);
    const b = await Player.make();
    expect((await b.join(TABLE_JOIN_PATH, { code })).status).toBe(200);
    b.send({ t: "seat", seat: 1, bot: 0 });
    await until(async () => (await snapshot(a.table, (v) => v.state!.seats[1].kind)) === "bot", "the bot seated");
    stallRelease = false;
    await unstall(a.table);
    const b0 = await handsOf(b.id);
    b.send({ t: "start" });
    await until(async () => (await snapshot(a.table, (v) => v.state!.phase)) === "playing", "the deal");
    const hold = await snapshot(a.table, (v) => v.state!.hand!.hold);
    expect((await handsOf(b.id)) - b0).toBe(1);
    expect((await all()) - all0).toBe(2);
    expect(await env.DB.prepare("SELECT ref FROM table_holds WHERE ref = ?").bind(hold ?? "").first()).not.toBeNull();
  });

  it("a join by room code or a resume whose table call times out is told the table is busy, not that the room is full or the seat gone", async () => {
    const host = await Player.make();
    await host.join("/v1/tables/rooms", { room: "beginner" });
    const code = host.state.code;
    const timesOut = async () =>
      internals(host.table, (t: any) => {
        t.admit = async () => {
          throw new TimedOut("a table call: no answer in time");
        };
      });
    await timesOut();
    const q = await Player.make();
    const join = await call("POST", TABLE_JOIN_PATH, { key: q.key, body: { code }, now: NOW });
    expect([join.status, join.data.error]).toEqual([503, "busy"]);
    expect(join.data.message).not.toMatch(/full/);
    await timesOut();
    const back = await call("POST", TABLE_RESUME_PATH, { key: host.key, body: { table: host.table }, now: NOW });
    expect([back.status, back.data.error]).toEqual([503, "busy"]);
    expect(await snapshot(host.table, (v) => v.state!.seats.some((x) => x.account === host.id))).toBe(true);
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
    await unstall(r.data.table);
    const res = await open();
    expect(res.status).toBe(101);
    res.webSocket!.accept();
    res.webSocket!.close(1000, "bye");
  });

  it("a move whose event times out is rolled back and gives back nothing toward the socket's message limit", async () => {
    const a = await headsUpMover();
    await skew(a.table, 10_000);
    const ply = (await storedOf(a.table)).hand.moves.length;
    await timeOutNext(a.table, "tick");
    a.send(lowest(await a.latest()));
    await gaveUp(a.table);
    expect(await snapshot(a.table, (v) => v.traffic(a.id))).toMatchObject({ n: 1, moves: 0 });
    expect((await storedOf(a.table)).hand.moves.length).toBe(ply);
  });

  it("a move that times out as it takes a second window past 12 is answered with the table's state before the socket closes", async () => {
    const a = await headsUpMover();
    await burst(a, { t: "ping" }, 13);
    await skew(a.table, 10_000);
    await burst(a, { t: "ping" }, 12);
    await timeOutNext(a.table, "tick");
    const s = await a.latest();
    const from = a.inbox.length;
    a.send(lowest(s));
    await until(() => a.closedWith !== null, "the close");
    expect(a.closedWith).toBe(4008);
    expect(a.inbox.slice(from).map((m) => m.t)).toContain("state");
  });

  it("a window taken past 12 by a frame whose event fails is still remembered", async () => {
    const a = await headsUpMover();
    await skew(a.table, 10_000);
    await burst(a, { t: "ping" }, 12);
    const raw = JSON.stringify(lowest(await a.latest()));
    const failed = await internals(a.table, (t: any) => {
      t.tick = () => {
        delete t.tick;
        return Promise.reject(new Error("test"));
      };
      return t.webSocketMessage(t.ctx.getWebSockets(a.id)[0], raw).then(
        () => null,
        (e: Error) => e.message,
      );
    });
    expect(failed).toBe("test");
    await skew(a.table, 10_000);
    await burst(a, { t: "ping" }, 13);
    await until(() => a.closedWith !== null, "the close");
    expect(a.closedWith).toBe(4008);
  });

  it("a leave whose event times out past 12 can be sent again in the same window", async () => {
    const [, guest] = await privateRoom(1);
    await burst(guest, { t: "ping" }, 12);
    await timeOutNext(guest.table, "leave");
    guest.send({ t: "leave" });
    await gaveUp(guest.table);
    const from = guest.inbox.length;
    guest.send({ t: "leave" });
    await until(() => guest.closedWith !== null, "the leave");
    expect(guest.closedWith).toBe(1000);
    expect(guest.inbox.slice(from).filter((m) => m.reason === "too_fast")).toEqual([]);
  });
});

async function headsUpMover(): Promise<Player> {
  const [host, guest] = await privateRoom(1);
  for (const seat of [2, 3]) host.send({ t: "seat", seat, bot: -1 });
  await settle();
  host.send({ t: "start" });
  const s = await stateWhere(host, (x) => x.phase === "playing");
  return s.hand.turn === s.you ? host : guest;
}

const lowest = (s: Msg) => ({ t: "play", cards: Number(BigInt(s.hand.mine) & -BigInt(s.hand.mine)), ply: s.hand.ply });

function timeOutNext(table: string, method: "tick" | "leave"): Promise<void> {
  return internals(table, (t: any) => {
    t[method] = () => {
      delete t[method];
      return Promise.reject(new TimedOut("test"));
    };
  });
}

const gaveUp = (table: string) => until(async () => (await internals(table, (t: any) => t.recovered)) === false, "the event giving up");

async function burst(p: Player, msg: unknown, n: number): Promise<void> {
  const from = p.inbox.length;
  for (let i = 0; i < n; i++) p.send(msg);
  await until(() => p.inbox.length - from >= n, `${n} answers`);
}
