import { env, evictDurableObject, runDurableObjectAlarm } from "cloudflare:test";
import { afterEach, describe, expect, it } from "vitest";
import { cleanUp } from "../src/index";
import { TimedOut } from "../src/tables/deadline";
import { CLOCK, dealRows, TABLE_LIMITS } from "../src/tables/config";
import { FOLD } from "../src/tables/rules";
import { dayOf, utcDayOf, VN_OFFSET_MS } from "../src/time";
import { alarmOf, billed, drop, evict, handsOn, Inner, meterOf, resume, resumeCall, setHands, setTableWrites, storedOf, tableHands, tableRows, tableWrites, tableWritesSentBy } from "./connection-helpers";
import { call, DAY, MINUTE, NOW } from "./helpers";
import { advance, deal, drained, inside, joinedTables, plainDeals, Player, playOut, settle, skew, stubOf, until, withoutCounts } from "./tables-helpers";

const nextVietnamMidnight = (dayOf(NOW) + 1) * DAY - VN_OFFSET_MS;
const nextUtcMidnight = (utcDayOf(NOW) + 1) * DAY;
const CAP = TABLE_LIMITS.writesAllTablesDay;
const STORAGE_WRITES = ["put", "setAlarm", "deleteAlarm", "deleteAll", "delete"];

afterEach(async () => {
  for (const table of joinedTables) {
    await inside(table, async (t: Inner) => {
      t.later = () => {};
      await t.queue;
      t.state = null;
      await t.ctx.storage.deleteAlarm();
      await t.ctx.storage.deleteAll();
      for (const w of t.ctx.getWebSockets()) w.close(1000, "test over");
    });
  }
  joinedTables.clear();
  await env.DB.batch([env.DB.prepare("DELETE FROM table_writes"), env.DB.prepare("DELETE FROM table_holds")]);
});


const openHolds = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM table_holds").first<{ n: number }>())!.n;

async function storageCounter(table: string): Promise<{ count: () => number; track: () => Promise<void>; stop: () => void }> {
  const proto = await inside(table, (t: Inner) => Object.getPrototypeOf(t.ctx.storage));
  const mine = new Set<unknown>();
  const track = async () => {
    mine.add(await inside(table, (t: Inner) => t.ctx.storage));
  };
  await track();
  const originals = new Map<string, unknown>();
  let n = 0;
  for (const name of STORAGE_WRITES) {
    const original = proto[name];
    originals.set(name, original);
    proto[name] = function (this: unknown, ...args: unknown[]) {
      if (mine.has(this)) n += 1;
      return (original as (...a: unknown[]) => unknown).apply(this, args);
    };
  }
  return {
    count: () => n,
    track,
    stop: () => {
      for (const [name, original] of originals) proto[name] = original;
    },
  };
}

async function leave(p: Player): Promise<void> {
  p.send({ t: "leave" });
  await until(async () => !(await inside(p.table, (t) => t.state?.seats.some((x) => x.kind === "human" && x.account === p.id) ?? false)), "the seat given up");
  await drained(p.table);
}

async function emptySeatOf(p: Player, seat: number): Promise<void> {
  p.send({ t: "seat", seat, bot: -1 });
  await until(async () => (await inside(p.table, (t) => t.state!.seats[seat].kind)) === "empty", `seat ${seat} empty`);
  await drained(p.table);
}

async function room(): Promise<Player> {
  const p = await Player.make();
  await p.join("/v1/tables/rooms", { room: "beginner" });
  await plainDeals(p.table);
  return p;
}

async function pokerHeadsUp(): Promise<Player> {
  const p = await Player.make();
  await p.join("/v1/tables/rooms", { room: "beginner", game: "poker", seats: 2 });
  await inside(p.table, (t) => {
    t.later = (ms: number, f: () => void) => {
      t.clockSkew += ms;
      setTimeout(f, 0);
    };
  });
  return p;
}

async function foldHand(p: Player, n: number): Promise<void> {
  for (let i = 0; i < 200; i++) {
    const s = await p.latest();
    if (s.phase === "results" && s.hand && s.hand.n === n) return;
    if (s.phase === "playing" && s.hand && s.hand.turn === s.you) {
      p.send({ t: "act", move: FOLD, ply: s.hand.ply });
      await settle();
      await skew(p.table, 600);
    } else await advance(p.table, 1_000);
  }
  const s = await p.latest();
  throw new Error(`hand ${n} did not end: ${p.closedWith ?? "open"} ${s.phase} ${JSON.stringify(s.hand && { n: s.hand.n, turn: s.hand.turn })} ${JSON.stringify(p.inbox.slice(-2).map((m) => m.t + ":" + (m.reason ?? m.phase)))}`);
}

function failingBills(db: D1Database, fail: { left: number }, sent: { day: number; delta: number }[]): D1Database {
  const sqlOf = new WeakMap<object, string>();
  const valuesOf = new WeakMap<object, unknown[]>();
  const prepare = (sql: string) => {
    const statement = db.prepare(sql);
    sqlOf.set(statement, sql);
    const bind = statement.bind.bind(statement);
    statement.bind = (...values: unknown[]) => {
      const bound = bind(...values);
      sqlOf.set(bound, sql);
      valuesOf.set(bound, values);
      return bound;
    };
    return statement;
  };
  const batch = async (list: D1PreparedStatement[]) => {
    const bills = list.filter((s) => (sqlOf.get(s) ?? "").startsWith("INSERT INTO table_writes (day, writes, d1_rows) VALUES"));
    if (bills.length > 0 && fail.left > 0) {
      fail.left -= 1;
      throw new Error("D1_ERROR: simulated");
    }
    const out = await db.batch(list);
    for (const s of bills) {
      const v = valuesOf.get(s)!;
      sent.push({ day: v[0] as number, delta: v[1] as number });
    }
    return out;
  };
  const get = (target: D1Database, prop: string | symbol) => {
    if (prop === "prepare") return prepare;
    if (prop === "batch") return batch;
    const value = Reflect.get(target, prop, target);
    return typeof value === "function" ? value.bind(target) : value;
  };
  return new Proxy(db, { get });
}

describe("the cap at all tables counts every storage write on Cloudflare's day (UTC)", () => {
  it("00:00 in Vietnam is the same UTC day; 00:00 UTC (07:00 in Vietnam) is the next", () => {
    expect(dayOf(nextVietnamMidnight)).toBe(dayOf(nextVietnamMidnight - 1) + 1);
    expect(utcDayOf(nextVietnamMidnight)).toBe(utcDayOf(nextVietnamMidnight - 1));
    expect(utcDayOf(nextUtcMidnight)).toBe(utcDayOf(nextUtcMidnight - 1) + 1);
    expect(dayOf(nextUtcMidnight)).toBe(dayOf(nextUtcMidnight - 1));
    expect(new Date(nextUtcMidnight + VN_OFFSET_MS).getUTCHours()).toBe(7);
  });

  it("every write a table makes, in every phase (the deal, play, results, PLAY AGAIN, the close), is billed: none is lost, none is taken back", async () => {
    const p = await room();
    const day = await inside(p.table, (t) => utcDayOf(t.now()));
    const sent = await tableWritesSentBy(p.table);
    const start = await meterOf(p.table);
    const storage = await storageCounter(p.table);
    try {
      await deal(p, { t: "start" });
      expect(await openHolds()).toBe(1);
      expect((await playOut(p.table, [p])).phase).toBe("results");
      expect(await openHolds()).toBe(0);
      await deal(p, { t: "again" });
      expect((await p.latest()).hand.n).toBe(2);
      expect((await playOut(p.table, [p])).phase).toBe("results");
      await leave(p);
      await advance(p.table, CLOCK.idleClose + 1);
    } finally {
      storage.stop();
    }
    const end = await inside(p.table, (t: Inner) => ({ state: t.state, written: t.writes }));
    expect(end.state).toBeNull();
    expect(sent.every((x) => x.day === day && x.delta > 0)).toBe(true);
    expect(billed(sent)).toBe(start.unbilled + (end.written - start.written) + 2);
    expect(billed(sent)).toBeGreaterThanOrEqual(storage.count());
    expect(billed(sent)).toBeLessThanOrEqual(start.unbilled + storage.count());
    expect(await tableHands(day)).toBe(2);
    expect(await openHolds()).toBe(0);
  });

  it("the fold cycle of the reviews: every hand's writes are billed, and the backstop on D1 rows stops the deals", async () => {
    const p = await pokerHeadsUp();
    const day = await inside(p.table, (t) => utcDayOf(t.now()));
    const sent = await tableWritesSentBy(p.table);
    const start = await meterOf(p.table);
    const handsBefore = await tableHands(day);
    for (let n = 1; n <= 6; n++) {
      await skew(p.table, 5_000);
      await deal(p, { t: n === 1 ? "start" : "again" });
      await foldHand(p, n);
    }
    const end = await meterOf(p.table);
    console.log(`fold cycle: ${end.written - start.written} storage writes in 6 hands, ${billed(sent)} billed, ${end.unbilled} waiting`);
    expect(billed(sent) + end.unbilled - start.unbilled).toBe(end.written - start.written);
    expect((await tableHands(day)) - handsBefore).toBe(6);
    await setTableWrites(day, await tableWrites(day), TABLE_LIMITS.d1RowsAllTablesDay - dealRows(2) - 2);
    await skew(p.table, 5_000);
    await deal(p, { t: "again" });
    await foldHand(p, 7);
    expect((await tableHands(day)) - handsBefore).toBe(7);
    expect(await tableRows(day)).toBeGreaterThan(TABLE_LIMITS.d1RowsAllTablesDay - dealRows(2));
    await skew(p.table, 5_000);
    await deal(p, { t: "again" });
    expect(p.closedWith).toBe(4006);
    const q = await Player.make();
    const r = await q.join("/v1/tables/rooms", { room: "beginner", game: "poker" });
    expect([r.status, r.data.error]).toEqual([429, "tables_full"]);
  });

  it("joins and deals share one threshold: room for one more hand (writesPerHand) under the cap", async () => {
    const day = utcDayOf(NOW);
    const p = await room();
    await inside(p.table, (t: Inner) => t.exclusive(() => t.bill(true)));
    await setTableWrites(day, CAP - TABLE_LIMITS.writesPerHand);
    await deal(p, { t: "start" });
    expect((await p.latest()).phase).toBe("playing");
    p.close();
    expect(await openHolds()).toBe(1);
    const room2 = CAP - 2 * TABLE_LIMITS.writesPerHand;
    await setTableWrites(day, room2 + 1);
    const q = await Player.make();
    const refused = await q.join("/v1/tables/rooms", { room: "beginner" });
    expect([refused.status, refused.data.error]).toEqual([429, "tables_full"]);
    await setTableWrites(day, room2);
    const r = await room();
    await inside(r.table, (t: Inner) => t.exclusive(() => t.bill(true)));
    await setTableWrites(day, room2 + 1);
    await deal(r, { t: "start" });
    expect(r.closedWith).toBe(4006);
    expect(await inside(r.table, (t) => t.state!.phase)).toBe("waiting");
  });

  it("joins are refused for the rest of the UTC day, after midnight in Vietnam too, and taken again at 07:00 in Vietnam", async () => {
    const p = await Player.make();
    await setTableWrites(utcDayOf(NOW), CAP);
    const join = (now: number) => call("POST", "/v1/tables/rooms", { key: p.key, body: { room: "beginner" }, now });
    const atNoon = await join(NOW);
    expect([atNoon.status, atNoon.data.error]).toEqual([429, "tables_full"]);
    const afterMidnightInVietnam = await join(nextVietnamMidnight + MINUTE);
    expect([afterMidnightInVietnam.status, afterMidnightInVietnam.data.error]).toEqual([429, "tables_full"]);
    const atSevenInVietnam = await join(nextUtcMidnight + MINUTE);
    expect(atSevenInVietnam.status).toBe(200);
  });

  it("a hand dealt before 00:00 UTC bills its later writes to the new day, and the new day deals though the old one is full", async () => {
    const p = await room();
    const sent = await tableWritesSentBy(p.table);
    const day = await inside(p.table, (t) => {
      const midnight = (utcDayOf(t.now()) + 1) * DAY;
      t.clockSkew += midnight - 2_000 - t.now();
      return utcDayOf(t.now());
    });
    await deal(p, { t: "start" });
    expect(await tableHands(day)).toBe(1);
    expect((await playOut(p.table, [p])).phase).toBe("results");
    expect(await inside(p.table, (t) => utcDayOf(t.now()))).toBe(day + 1);
    expect(new Set(sent.map((x) => x.day))).toEqual(new Set([day, day + 1]));
    expect(billed(sent.filter((x) => x.day === day + 1))).toBeGreaterThan(0);
    await setTableWrites(day, CAP, TABLE_LIMITS.d1RowsAllTablesDay);
    await deal(p, { t: "again" });
    expect((await p.latest()).hand.n).toBe(2);
    expect(await tableHands(day + 1)).toBe(1);
    p.close();
  });

  it("a D1 error when a hand ends: the hand ends once (its tally counted once), and its writes wait for the next bill", async () => {
    const p = await room();
    const fail = { left: 0 };
    const sent: { day: number; delta: number }[] = [];
    await inside(p.table, (t: Inner) => {
      t.env = { ...t.env, DB: failingBills(t.env.DB, fail, sent) };
    });
    await deal(p, { t: "start" });
    const start = await meterOf(p.table);
    sent.length = 0;
    fail.left = 1;
    const end = await playOut(p.table, [p]);
    expect(end.phase).toBe("results");
    expect(fail.left).toBe(0);
    const { units, tally, you } = await inside(p.table, (t: Inner) => ({
      units: t.state.hand.result.units as number[],
      tally: t.state.tally as { key: string; units: number }[],
      you: t.state.seats.findIndex((x: { account: string | null }) => x.account === p.id),
    }));
    expect(tally.find((x) => x.key === p.id)!.units).toBe(units[you]);
    await deal(p, { t: "again" });
    const after = await meterOf(p.table);
    expect(billed(sent) + after.unbilled - start.unbilled).toBe(after.written - start.written);
    expect(await openHolds()).toBe(1);
    p.close();
  });

  it("a hand that cost more than writesPerHand charges its extra hands once: kept through a D1 error, sent with the next bill, never again after a restore", async () => {
    const p = await room();
    const fail = { left: 0 };
    const sent: { day: number; delta: number }[] = [];
    await inside(p.table, (t: Inner) => {
      t.env = { ...t.env, DB: failingBills(t.env.DB, fail, sent) };
    });
    await deal(p, { t: "start" });
    const day = await inside(p.table, (t) => dayOf(t.now()));
    expect((await handsOn(day)).get(p.id)).toBe(1);
    await inside(p.table, (t: Inner) => {
      t.state.hand.writes = 2 * TABLE_LIMITS.writesPerHand + 1;
    });
    fail.left = 100;
    expect((await playOut(p.table, [p])).phase).toBe("results");
    expect(fail.left).toBeLessThan(100);
    expect((await handsOn(day)).get(p.id)).toBe(1);
    const charges = await inside(p.table, (t: Inner) => t.state.charges);
    expect(charges).toEqual([{ keys: expect.arrayContaining([p.id]), hands: 2, day, hand: 1 }]);
    fail.left = 0;
    await deal(p, { t: "again" });
    expect((await handsOn(day)).get(p.id)).toBe(1 + 2 + 1);
    await evict(p.table);
    expect(await inside(p.table, (t: Inner) => t.state.charges ?? [])).toEqual([]);
    expect(await inside(p.table, (t: Inner) => t.state.hand.keys)).toEqual(charges[0].keys);
    await advance(p.table, 1_000);
    expect((await handsOn(day)).get(p.id)).toBe(1 + 2 + 1);
    p.close();
  });

  it("a table bills once writesBilledEvery writes are waiting, without waiting for a deal", async () => {
    const p = await room();
    const sent = await tableWritesSentBy(p.table);
    const day = await inside(p.table, (t: Inner) => {
      const d = utcDayOf(t.now());
      t.state.unbilled = { [String(d)]: TABLE_LIMITS.writesBilledEvery };
      return d;
    });
    await emptySeatOf(p, 3);
    expect(sent).toEqual([{ day, delta: TABLE_LIMITS.writesBilledEvery }]);
    expect((await meterOf(p.table)).unbilled).toBeLessThanOrEqual(2);
    p.close();
  });

  it("a bill reaches storage before anything else can happen: an eviction or hibernation after it never bills the same writes again", async () => {
    const p = await room();
    const sent = await tableWritesSentBy(p.table);
    await inside(p.table, async (t: Inner) => {
      t.state.unbilled = { [String(utcDayOf(t.now()))]: TABLE_LIMITS.writesBilledEvery };
      t.lastSaved = "";
      await t.save();
    });
    const unchanged = await storedOf(p.table);
    await runDurableObjectAlarm(stubOf(p.table));
    expect(billed(sent)).toBe(TABLE_LIMITS.writesBilledEvery + 1);
    expect(withoutCounts(await storedOf(p.table))).toEqual(withoutCounts(unchanged));
    const storage = await storageCounter(p.table);
    const later: { day: number; delta: number }[][] = [];
    try {
      for (let i = 0; i < 3; i++) {
        await evictDurableObject(stubOf(p.table));
        await storage.track();
        later.push(await tableWritesSentBy(p.table));
        await runDurableObjectAlarm(stubOf(p.table));
      }
    } finally {
      storage.stop();
    }
    const after = await meterOf(p.table);
    const rebilled = later.reduce((n, x) => n + billed(x), 0);
    expect(rebilled).toBe(0);
    expect(after.unbilled).toBeLessThan(TABLE_LIMITS.writesBilledEvery);
  });

  it("a lost alarm write counted when a table wakes is not counted again after a save and another wake", async () => {
    const p = await room();
    const pong = async () => {
      const from = p.inbox.length;
      p.send({ t: "ping" });
      await until(() => p.inbox.slice(from).some((m) => m.t === "pong"), "the pong");
    };
    await runDurableObjectAlarm(stubOf(p.table));
    const before = await meterOf(p.table);
    await evict(p.table);
    await pong();
    expect((await meterOf(p.table)).unbilled).toBe(before.unbilled);
    await inside(p.table, async (t: Inner) => {
      t.lastSaved = "";
      await t.save();
    });
    const saved = await meterOf(p.table);
    await evict(p.table);
    await pong();
    expect((await meterOf(p.table)).unbilled).toBe(saved.unbilled);
    p.close();
  });

  it("a table woken by its own alarm, set in an event that saved nothing, counts the write that set it", async () => {
    const p = await room();
    p.close();
    await until(async () => (await inside(p.table, (t) => t.state!.seats[0].offlineSince)) !== null, "the seat offline");
    await drained(p.table);
    const before = await inside(p.table, async (t: Inner) => {
      t.state.alarmAt = Date.now() - MINUTE;
      t.lastSaved = "";
      await t.save();
      const saved = Object.values(t.state.unbilled as Record<string, number>).reduce((a, b) => a + b, 0);
      const when = Date.now() + 1_500;
      await t.ctx.storage.setAlarm(when);
      t.lastAlarm = when;
      t.state.alarmAt = when;
      return saved;
    });
    await evictDurableObject(stubOf(p.table));
    await settle(3_500);
    const after = await inside(p.table, (t: Inner) => ({ unbilled: Object.values(t.state.unbilled as Record<string, number>).reduce((a, b) => a + b, 0), writes: t.writes }));
    expect(after.unbilled - before - after.writes).toBe(1);
  });

  it("an alarm set in an event that saves nothing is still counted after the table hibernates", async () => {
    const p = await room();
    await runDurableObjectAlarm(stubOf(p.table));
    const before = await meterOf(p.table);
    const stored = (await storedOf(p.table)) as { unbilled?: Record<string, number> };
    expect(Object.values(stored.unbilled ?? {}).reduce((a, b) => a + b, 0)).toBe(before.unbilled - 1);
    await evict(p.table);
    const from = p.inbox.length;
    p.send({ t: "ping" });
    await until(() => p.inbox.slice(from).some((m) => m.t === "pong"), "the pong");
    expect((await meterOf(p.table)).unbilled).toBe(before.unbilled);
    p.close();
  });

  it("the reviews' resume-and-evict cycles: an eviction after any event neither bills a write twice nor loses one", async () => {
    const p = await room();
    await deal(p, { t: "start" });
    const start = await meterOf(p.table);
    const storage = await storageCounter(p.table);
    const sent = [await tableWritesSentBy(p.table)];
    try {
      for (let i = 0; i < 30; i++) {
        await drop(p);
        await evict(p.table);
        await storage.track();
        sent.push(await tableWritesSentBy(p.table));
        expect((await resume(p)).status).toBe(200);
      }
      expect((await playOut(p.table, [p])).phase).toBe("results");
      await leave(p);
      await advance(p.table, CLOCK.idleClose + 1);
    } finally {
      storage.stop();
    }
    expect(await inside(p.table, (t) => t.state)).toBeNull();
    const total = sent.reduce((n, x) => n + billed(x), 0);
    console.log(`resume and evict: ${storage.count()} storage writes, ${total} billed (${start.unbilled} waiting before)`);
    expect(total).toBeGreaterThanOrEqual(storage.count());
    expect(total).toBeLessThanOrEqual(start.unbilled + storage.count());
  });

  it("hands in play hold their writes: tables dealt together near the cap stop when their holds fill it", async () => {
    const day = utcDayOf(NOW);
    const rooms = [await room(), await room(), await room(), await room()];
    for (const r of rooms) await inside(r.table, (t: Inner) => t.exclusive(() => t.bill(true)));
    await setTableWrites(day, CAP - 3 * TABLE_LIMITS.writesPerHand - 20);
    for (const r of rooms) {
      await deal(r, { t: "start" });
    }
    const dealt = [];
    for (const r of rooms) dealt.push(await inside(r.table, (t) => t.state!.phase === "playing"));
    expect(dealt).toEqual([true, true, true, false]);
    expect(rooms[3].closedWith).toBe(4006);
    expect(await openHolds()).toBe(3);
    expect((await tableWrites(day)) + TABLE_LIMITS.writesPerHand * (await openHolds())).toBeLessThanOrEqual(CAP);
    const q = await Player.make();
    const refused = await q.join("/v1/tables/rooms", { room: "beginner" });
    expect([refused.status, refused.data.error]).toEqual([429, "tables_full"]);
    for (const r of rooms) r.close();
  });

  it("a deal sent again after a lost answer holds and counts its hand once", async () => {
    const p = await room();
    const day = await inside(p.table, (t) => utcDayOf(t.now()));
    const twice = await inside(p.table, async (t: Inner) => {
      const players = [{ account: p.id, ip: null }];
      const ref = `${t.state.id}:${t.state.createdAt}:1`;
      return [await t.overDailyHands(players, t.now(), ref), await t.overDailyHands(players, t.now(), ref)];
    });
    expect(twice.map((x: { full: boolean; held: boolean }) => [x.full, x.held])).toEqual([
      [false, true],
      [false, true],
    ]);
    expect(await tableHands(day)).toBe(1);
    expect(await openHolds()).toBe(1);
  });

  it("a hold its table never released stops counting after holdLastsMs", async () => {
    const day = utcDayOf(NOW);
    await setTableWrites(day, CAP - 2 * TABLE_LIMITS.writesPerHand + 1);
    await env.DB.prepare("INSERT INTO table_holds (ref, at) VALUES ('gone', ?)").bind(NOW).run();
    const q = await Player.make();
    const refused = await call("POST", "/v1/tables/rooms", { key: q.key, body: { room: "beginner" }, now: NOW });
    expect([refused.status, refused.data.error]).toEqual([429, "tables_full"]);
    const later = await call("POST", "/v1/tables/rooms", { key: q.key, body: { room: "beginner" }, now: NOW + TABLE_LIMITS.holdLastsMs + MINUTE });
    expect(later.status).toBe(200);
  });

  it("a D1 error when a table closes keeps the table, which tries again on its own alarm, each time twice as late, and bills its closing writes once", async () => {
    const p = await room();
    const fail = { left: 0 };
    const sent: { day: number; delta: number }[] = [];
    await inside(p.table, (t: Inner) => {
      t.env = { ...t.env, DB: failingBills(t.env.DB, fail, sent) };
    });
    await leave(p);
    const start = await meterOf(p.table);
    fail.left = 1;
    await skew(p.table, CLOCK.idleClose + 1);
    await inside(p.table, (t: Inner) => t.exclusive(() => t.tick()));
    expect(fail.left).toBe(0);
    expect(sent).toEqual([]);
    const closeAt = await inside(p.table, (t: Inner) => t.state.closeAt - t.clockSkew);
    expect(closeAt).toBeGreaterThan(Date.now() + CLOCK.closeRetry - MINUTE);
    expect(await alarmOf(p.table)).toBeLessThanOrEqual(closeAt);
    await runDurableObjectAlarm(stubOf(p.table));
    expect(await inside(p.table, (t) => t.state !== null)).toBe(true);
    expect(await alarmOf(p.table)).toBe(closeAt);
    fail.left = 1;
    await advance(p.table, CLOCK.closeRetry);
    expect(fail.left).toBe(0);
    const again = await inside(p.table, (t: Inner) => ({ tries: t.state.closeTries, wait: t.state.closeAt - t.now() }));
    expect(again.tries).toBe(2);
    expect(again.wait).toBeGreaterThan(2 * CLOCK.closeRetry - MINUTE);
    expect(again.wait).toBeLessThanOrEqual(2 * CLOCK.closeRetry);
    const end = await meterOf(p.table);
    await advance(p.table, 2 * CLOCK.closeRetry);
    expect(await inside(p.table, (t) => t.state)).toBeNull();
    expect(billed(sent)).toBe(start.unbilled + (end.written - start.written) + 2);
  });

  it("joins and deals share one test for D1 rows: what is counted before the deal plus room for a deal of one player", async () => {
    const day = utcDayOf(NOW);
    const budget = TABLE_LIMITS.d1RowsAllTablesDay;
    const p = await room();
    const r = await room();
    expect((await meterOf(p.table)).unbilled).toBeGreaterThan(0);
    await setTableWrites(day, 0, budget - dealRows(2));
    const q = await Player.make();
    expect((await call("POST", "/v1/tables/rooms", { key: q.key, body: { room: "beginner" }, now: NOW })).status).toBe(200);
    p.send({ t: "start" });
    await settle(60);
    expect(await inside(p.table, (t) => t.state!.phase)).toBe("playing");
    await setTableWrites(day, 0, budget - dealRows(2) + 1);
    const late = await Player.make();
    const refused = await call("POST", "/v1/tables/rooms", { key: late.key, body: { room: "beginner" }, now: NOW });
    expect([refused.status, refused.data.error]).toEqual([429, "tables_full"]);
    r.send({ t: "start" });
    await settle(60);
    expect(r.closedWith).toBe(4006);
  });

  it("a bot run that bills past the hard stop ends the hand at once, in the same event", async () => {
    const p = await room();
    p.send({ t: "start" });
    await settle(60);
    for (let i = 0; i < 200; i++) {
      const s = await p.latest();
      if (s.phase === "playing" && s.hand.turn === s.you) break;
      await advance(p.table, 1_000);
    }
    const day = await inside(p.table, (t) => utcDayOf(t.now()));
    await setTableWrites(day, TABLE_LIMITS.writesStopDay);
    await inside(p.table, (t: Inner) => {
      t.state.unbilled = { [String(day)]: TABLE_LIMITS.writesBilledEvery };
      t.later = () => {};
    });
    expect(await p.act()).toBe(true);
    await settle(60);
    expect(p.closedWith).toBe(4006);
    expect(await inside(p.table, (t) => [t.state!.phase, t.state!.hand?.result?.aborted])).toEqual(["results", "tables_full"]);
    expect(await inside(p.table, (t: Inner) => [t.state.stop, Object.keys(t.state.tickets).length])).toEqual([day, 0]);
  });

  it("a table under the PoC's own lines (TABLE_WRITES_DAY, TABLE_WRITES_STOP_DAY) deals, refuses and stops at them; a broken var refuses every deal", async () => {
    const day = utcDayOf(NOW);
    const poc = { TABLE_WRITES_DAY: "500", TABLE_WRITES_STOP_DAY: "600", TABLE_D1_ROWS_DAY: "2000" };
    const pocRoom = async (vars: Record<string, string>) => {
      const p = await room();
      await inside(p.table, async (t: Inner) => {
        t.env = { ...t.env, ...vars };
        await t.exclusive(() => t.bill(true));
      });
      return p;
    };
    const over = await pocRoom(poc);
    await setTableWrites(day, 500 - TABLE_LIMITS.writesPerHand + 1);
    await deal(over, { t: "start" });
    expect(over.closedWith).toBe(4006);
    const under = await pocRoom(poc);
    await setTableWrites(day, 500 - TABLE_LIMITS.writesPerHand);
    await deal(under, { t: "start" });
    expect(await inside(under.table, (t) => t.state!.phase)).toBe("playing");
    await setTableWrites(day, 600);
    await inside(under.table, (t: Inner) => {
      t.state.unbilled = { [String(day)]: TABLE_LIMITS.writesBilledEvery };
      return t.exclusive(() => t.commit());
    });
    await until(() => under.closedWith !== null, "the stop");
    expect(under.closedWith).toBe(4006);
    expect(await inside(under.table, (t: Inner) => t.state.stop)).toBe(day);
    await env.DB.batch([env.DB.prepare("DELETE FROM table_writes"), env.DB.prepare("DELETE FROM table_holds")]);
    const broken = await pocRoom({ ...poc, TABLE_WRITES_DAY: "5,000" });
    await deal(broken, { t: "start" });
    expect(broken.closedWith).toBe(4006);
  });

  it("a comeback whose own bill reaches the hard stop is refused as full, not given a ticket the stop has dropped", async () => {
    const p = await room();
    const day = await inside(p.table, (t) => utcDayOf(t.now()));
    await drop(p);
    await setTableWrites(day, TABLE_LIMITS.writesStopDay - 1);
    await inside(p.table, (t: Inner) => {
      t.state.near = day;
      t.state.unbilled = { [String(day)]: 2 };
    });
    const back = await resumeCall(p);
    expect([back.status, back.data.error]).toEqual([429, "tables_full"]);
    expect(await inside(p.table, (t: Inner) => [t.state.stop, Object.keys(t.state.tickets).length])).toEqual([day, 0]);
  });

  it("a table used again forgets its failed closes", async () => {
    const p = await room();
    const code = await inside(p.table, (t) => t.state!.code);
    const fail = { left: 0 };
    await inside(p.table, (t: Inner) => {
      t.env = { ...t.env, DB: failingBills(t.env.DB, fail, []) };
    });
    await leave(p);
    fail.left = 1;
    await skew(p.table, CLOCK.idleClose + 1);
    await inside(p.table, (t: Inner) => t.exclusive(() => t.tick()));
    expect(await inside(p.table, (t: Inner) => t.state.closeTries)).toBe(1);
    const q = await Player.make();
    expect((await q.join(`/v1/tables/rooms/${code}`)).status).toBe(200);
    expect(await inside(p.table, (t: Inner) => [t.state.closeAt, t.state.closeTries])).toEqual([undefined, undefined]);
    q.close();
  });

  it("the Worker reads a deployment's own lines too: a join refused past its deal line, a resume refused at its stop", async () => {
    const day = utcDayOf(NOW);
    const poc = { TABLE_WRITES_DAY: "500", TABLE_WRITES_STOP_DAY: "600", TABLE_D1_ROWS_DAY: "2000" };
    const p = await room();
    await setTableWrites(day, 500 - TABLE_LIMITS.writesPerHand + 1);
    const q = await Player.make();
    const refused = await call("POST", "/v1/tables/rooms", { key: q.key, body: { room: "beginner" }, now: NOW, env: poc });
    expect([refused.status, refused.data.error]).toEqual([429, "tables_full"]);
    expect((await call("POST", "/v1/tables/rooms", { key: q.key, body: { room: "beginner" }, now: NOW })).status).toBe(200);
    await setTableWrites(day, 600);
    const back = await call("POST", `/v1/tables/${p.table}/resume`, { key: p.key, body: {}, now: NOW, env: poc });
    expect([back.status, back.data.error]).toEqual([429, "tables_full"]);
    expect((await call("POST", `/v1/tables/${p.table}/resume`, { key: p.key, body: {}, now: NOW })).status).toBe(200);
  });

  it("a quick join stops at a table's own tables_full instead of trying the next table", async () => {
    const p = await Player.make();
    expect((await p.join("/v1/tables/quick", { room: "beginner" })).status).toBe(200);
    await inside(p.table, (t: Inner) => {
      t.state.stop = utcDayOf(t.now());
    });
    const q = await Player.make();
    const r = await call("POST", "/v1/tables/quick", { key: q.key, body: { room: "beginner" }, now: NOW });
    expect([r.status, r.data.error]).toEqual([429, "tables_full"]);
  });

  it("a join by code past the cap whose table call times out is told the table is busy, not that the tables are full", async () => {
    const host = await room();
    const code = await inside(host.table, (t) => t.state!.code);
    await setTableWrites(utcDayOf(NOW), CAP);
    await inside(host.table, (t: Inner) => {
      t.admit = async () => {
        throw new TimedOut("a table call: no answer in time");
      };
    });
    const back = await call("POST", `/v1/tables/rooms/${code}`, { key: host.key, body: {}, now: NOW });
    expect([back.status, back.data.error]).toEqual([503, "busy"]);
  });

  it("past the cap, a seated player is closed at the next deal with 4006 (the tables are full), and no hand is dealt", async () => {
    const p = await room();
    const day = await inside(p.table, (t) => utcDayOf(t.now()));
    await setTableWrites(day, CAP);
    await deal(p, { t: "start" });
    expect(p.closedWith).toBe(4006);
    expect(await inside(p.table, (t) => t.state!.phase)).toBe("waiting");
    expect(await inside(p.table, (t) => t.state!.seats.every((x) => x.kind !== "human"))).toBe(true);
  });

  it("past the hard stop, the event whose bill finds it ends the hand, closes every socket with 4006 and seats nobody, and the table keeps the stop through an eviction", async () => {
    const p = await room();
    await deal(p, { t: "start" });
    expect(await inside(p.table, (t) => t.state!.phase)).toBe("playing");
    expect(await openHolds()).toBe(1);
    const day = await inside(p.table, (t) => utcDayOf(t.now()));
    await setTableWrites(day, TABLE_LIMITS.writesStopDay);
    await inside(p.table, (t: Inner) => {
      t.state.unbilled = { ...t.state.unbilled, [String(day)]: TABLE_LIMITS.writesBilledEvery };
    });
    await inside(p.table, (t: Inner) => t.exclusive(() => t.commit()));
    await until(() => p.closedWith !== null, "the close");
    expect(p.closedWith).toBe(4006);
    expect(await inside(p.table, (t) => [t.state!.phase, t.state!.hand?.result?.aborted])).toEqual(["results", "tables_full"]);
    expect(await inside(p.table, (t) => t.state!.seats.every((x) => x.kind !== "human"))).toBe(true);
    expect(await openHolds()).toBe(0);
    await evict(p.table);
    expect(await inside(p.table, (t: Inner) => t.state.stop)).toBe(day);
    await setTableWrites(day, 0);
    const back = await resumeCall(p);
    expect([back.status, back.data.error]).toEqual([429, "tables_full"]);
  });

  it("past the hard stop the Worker refuses comebacks: a resume and a room code", async () => {
    const p = await room();
    const { day, code } = await inside(p.table, (t) => ({ day: utcDayOf(t.now()), code: t.state!.code }));
    await setTableWrites(day, TABLE_LIMITS.writesStopDay);
    const back = await resumeCall(p);
    expect([back.status, back.data.error]).toEqual([429, "tables_full"]);
    const byCode = await call("POST", `/v1/tables/rooms/${code}`, { key: p.key, body: {}, now: NOW });
    expect([byCode.status, byCode.data.error]).toEqual([429, "tables_full"]);
    await setTableWrites(day, TABLE_LIMITS.writesStopDay - 1);
    expect((await resumeCall(p)).status).toBe(200);
    p.close();
  });

  it("past writesAllTablesDay a table bills its writes at its next event, not 40 at a time", async () => {
    const p = await room();
    const day = await inside(p.table, (t) => utcDayOf(t.now()));
    const sent = await tableWritesSentBy(p.table);
    await setTableWrites(day, CAP);
    await inside(p.table, (t: Inner) => {
      t.state.unbilled = { [String(day)]: TABLE_LIMITS.writesBilledEvery };
    });
    await emptySeatOf(p, 3);
    expect(await inside(p.table, (t: Inner) => t.state.near)).toBe(day);
    for (const seat of [2, 1]) {
      const waiting = (await meterOf(p.table)).unbilled;
      expect(waiting).toBeGreaterThan(0);
      sent.length = 0;
      await emptySeatOf(p, seat);
      expect(billed(sent)).toBe(waiting);
      expect((await meterOf(p.table)).unbilled).toBeLessThanOrEqual(2);
    }
    p.close();
  });

  it("a deal sends waiting releases first: a hold ref still waiting to be released is checked against the cap again, counts the hand for its players and holds afresh", async () => {
    const day = utcDayOf(NOW);
    const stale = async (p: Player) =>
      inside(p.table, async (t: Inner) => {
        const ref = `${t.state.id}:${t.state.createdAt}:${t.state.hands + 1}`;
        await t.env.DB.prepare("INSERT INTO table_holds (ref, at) VALUES (?, ?)").bind(ref, t.now() - MINUTE).run();
        t.state.release = [ref];
      });
    const full = await room();
    await stale(full);
    await setTableWrites(day, CAP);
    await deal(full, { t: "start" });
    expect(full.closedWith).toBe(4006);
    expect(await openHolds()).toBe(0);
    await setTableWrites(day, 0);
    const p = await room();
    await stale(p);
    await deal(p, { t: "start" });
    expect(await inside(p.table, (t) => t.state!.phase)).toBe("playing");
    expect(await tableHands(day)).toBe(1);
    expect((await handsOn(await inside(p.table, (t) => dayOf(t.now())))).get(p.id)).toBe(1);
    const held = await env.DB.prepare("SELECT at FROM table_holds").all<{ at: number }>();
    expect(held.results.map((r) => r.at)).toEqual([await inside(p.table, (t) => t.state!.hand!.startedAt)]);
    p.close();
  });

  it("extra hands a costly hand still owes count before the deal's own caps per account", async () => {
    const p = await room();
    const vday = await inside(p.table, (t) => dayOf(t.now()));
    await setHands(p.id, vday, TABLE_LIMITS.handsPerAccountDay - 2);
    await inside(p.table, (t: Inner) => {
      t.state.charges = [{ keys: [p.id], hands: 2, day: vday }];
    });
    await deal(p, { t: "start" });
    expect(p.closedWith).toBe(4005);
    expect((await handsOn(vday)).get(p.id)).toBe(TABLE_LIMITS.handsPerAccountDay + 1);
  });

  it("joins and deals share the D1 rows budget: a join needs room for a deal of one player", async () => {
    const day = utcDayOf(NOW);
    const q = await Player.make();
    await setTableWrites(day, 0, TABLE_LIMITS.d1RowsAllTablesDay - dealRows(2) + 1);
    const refused = await call("POST", "/v1/tables/rooms", { key: q.key, body: { room: "beginner" }, now: NOW });
    expect([refused.status, refused.data.error]).toEqual([429, "tables_full"]);
    await setTableWrites(day, 0, TABLE_LIMITS.d1RowsAllTablesDay - dealRows(2));
    expect((await call("POST", "/v1/tables/rooms", { key: q.key, body: { room: "beginner" }, now: NOW })).status).toBe(200);
  });

  it("a table counts the D1 rows its batches write: each deal its own, each bill its own", async () => {
    const p = await room();
    const day = await inside(p.table, (t) => utcDayOf(t.now()));
    const real = { rows: 0 };
    await inside(p.table, (t: Inner) => {
      const db: D1Database = t.env.DB;
      const batch = async (list: D1PreparedStatement[]) => {
        const out = await db.batch(list);
        for (const r of out) real.rows += r.meta?.rows_written ?? 0;
        return out;
      };
      const get = (target: D1Database, prop: string | symbol) => {
        if (prop === "batch") return batch;
        const value = Reflect.get(target, prop, target);
        return typeof value === "function" ? value.bind(target) : value;
      };
      t.env = { ...t.env, DB: new Proxy(db, { get }) };
    });
    const before = await tableRows(day);
    await deal(p, { t: "start" });
    expect((await playOut(p.table, [p])).phase).toBe("results");
    await deal(p, { t: "again" });
    expect((await playOut(p.table, [p])).phase).toBe("results");
    const counted = (await tableRows(day)) - before;
    console.log(`D1 rows: ${counted} counted, ${real.rows} written in two hands of one player`);
    expect(counted).toBe(real.rows);
    p.close();
  });

  it("the hard stop is for the UTC day it was found on: the next day deals again", async () => {
    const p = await room();
    const day = await inside(p.table, (t) => utcDayOf(t.now()));
    await setTableWrites(day, TABLE_LIMITS.writesStopDay);
    await inside(p.table, (t: Inner) => {
      t.state.unbilled = { [String(day)]: TABLE_LIMITS.writesBilledEvery };
    });
    await inside(p.table, (t: Inner) => t.exclusive(() => t.bill(true)));
    expect(await inside(p.table, (t: Inner) => t.state.stop)).toBe(day);
    await skew(p.table, nextUtcMidnight - (await inside(p.table, (t) => t.now())) + MINUTE);
    await deal(p, { t: "start" });
    expect(await inside(p.table, (t) => t.state!.phase)).toBe("playing");
    p.close();
  });

  it("the caps per account and per address stay on the Vietnam day: a new day there after midnight in Vietnam", async () => {
    const p = await Player.make();
    await setHands(p.id, dayOf(NOW), TABLE_LIMITS.handsPerAccountDay);
    const join = (now: number) => call("POST", "/v1/tables/rooms", { key: p.key, body: { room: "beginner" }, now });
    const today = await join(NOW);
    expect([today.status, today.data.error]).toEqual([429, "daily_hands"]);
    expect((await join(nextVietnamMidnight + MINUTE)).status).toBe(200);
  });

  it("the clean-up keeps the writes of today and yesterday (UTC) and deletes older days", async () => {
    const today = utcDayOf(NOW);
    for (const d of [today - 3, today - 1, today]) await setTableWrites(d, 5);
    await cleanUp(env as any, NOW);
    const days = (await env.DB.prepare("SELECT day FROM table_writes ORDER BY day").all<{ day: number }>()).results.map((r) => r.day);
    expect(days).toEqual([today - 1, today]);
  });
});
