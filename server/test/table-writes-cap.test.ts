import { env, evictDurableObject, runDurableObjectAlarm } from "cloudflare:test";
import { afterEach, describe, expect, it } from "vitest";
import { cleanUp } from "../src/index";
import { CLOCK, TABLE_LIMITS } from "../src/tables/config";
import { FOLD } from "../src/tables/rules";
import { dayOf, utcDayOf, VN_OFFSET_MS } from "../src/time";
import { billed, drop, evict, handsOn, Inner, meterOf, resume, setHands, setTableWrites, tableHands, tableWrites, tableWritesSentBy } from "./connection-helpers";
import { call, DAY, MINUTE, NOW } from "./helpers";
import { advance, inside, joinedTables, plainDeals, Player, playOut, settle, skew, stubOf } from "./tables-helpers";

const nextVietnamMidnight = (dayOf(NOW) + 1) * DAY - VN_OFFSET_MS;
const nextUtcMidnight = (utcDayOf(NOW) + 1) * DAY;
const CAP = TABLE_LIMITS.writesAllTablesDay;
const STORAGE_WRITES = ["put", "setAlarm", "deleteAlarm", "deleteAll", "delete"];

afterEach(async () => {
  for (const table of joinedTables) {
    await inside(table, async (t: Inner) => {
      t.later = () => {};
      for (const w of t.ctx.getWebSockets()) w.close(1000, "test over");
      t.state = null;
      await t.ctx.storage.deleteAlarm();
      await t.ctx.storage.deleteAll();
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
    const bills = list.filter((s) => (sqlOf.get(s) ?? "").startsWith("INSERT INTO table_writes (day, writes) VALUES"));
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
      p.send({ t: "start" });
      await settle(60);
      expect(await openHolds()).toBe(1);
      expect((await playOut(p.table, [p])).phase).toBe("results");
      expect(await openHolds()).toBe(0);
      p.send({ t: "again" });
      await settle(60);
      expect((await p.latest()).hand.n).toBe(2);
      expect((await playOut(p.table, [p])).phase).toBe("results");
      p.send({ t: "leave" });
      await settle(60);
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

  it("the fold cycle of the reviews: every hand's writes are billed, and the backstop on hands stops the deals", async () => {
    const p = await pokerHeadsUp();
    const day = await inside(p.table, (t) => utcDayOf(t.now()));
    const sent = await tableWritesSentBy(p.table);
    const start = await meterOf(p.table);
    const handsBefore = await tableHands(day);
    for (let n = 1; n <= 6; n++) {
      await skew(p.table, 5_000);
      p.send({ t: n === 1 ? "start" : "again" });
      await settle(60);
      await foldHand(p, n);
    }
    const end = await meterOf(p.table);
    console.log(`fold cycle: ${end.written - start.written} storage writes in 6 hands, ${billed(sent)} billed, ${end.unbilled} waiting`);
    expect(billed(sent) + end.unbilled - start.unbilled).toBe(end.written - start.written);
    expect((await tableHands(day)) - handsBefore).toBe(6);
    await setTableWrites(day, await tableWrites(day), TABLE_LIMITS.handsAllTablesDay - 1);
    await skew(p.table, 5_000);
    p.send({ t: "again" });
    await settle(60);
    await foldHand(p, 7);
    expect(await tableHands(day)).toBe(TABLE_LIMITS.handsAllTablesDay);
    await skew(p.table, 5_000);
    p.send({ t: "again" });
    await settle(60);
    expect(p.closedWith).toBe(4006);
    const q = await Player.make();
    const r = await q.join("/v1/tables/rooms", { room: "beginner", game: "poker" });
    expect([r.status, r.data.error]).toEqual([429, "tables_full"]);
  });

  it("joins and deals share one threshold: room for one more hand (writesPerHand) under the cap", async () => {
    const day = utcDayOf(NOW);
    await setTableWrites(day, CAP - TABLE_LIMITS.writesPerHand);
    const p = await room();
    p.send({ t: "start" });
    await settle(60);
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
    await setTableWrites(day, room2 + 1);
    r.send({ t: "start" });
    await settle(60);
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
    p.send({ t: "start" });
    await settle(60);
    expect(await tableHands(day)).toBe(1);
    expect((await playOut(p.table, [p])).phase).toBe("results");
    expect(await inside(p.table, (t) => utcDayOf(t.now()))).toBe(day + 1);
    expect(new Set(sent.map((x) => x.day))).toEqual(new Set([day, day + 1]));
    expect(billed(sent.filter((x) => x.day === day + 1))).toBeGreaterThan(0);
    await setTableWrites(day, CAP, TABLE_LIMITS.handsAllTablesDay);
    p.send({ t: "again" });
    await settle(60);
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
    p.send({ t: "start" });
    await settle(60);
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
    p.send({ t: "again" });
    await settle(60);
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
    p.send({ t: "start" });
    await settle(60);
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
    p.send({ t: "again" });
    await settle(60);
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
    p.send({ t: "seat", seat: 3, bot: -1 });
    await settle(60);
    expect(sent).toEqual([{ day, delta: TABLE_LIMITS.writesBilledEvery }]);
    expect((await meterOf(p.table)).unbilled).toBeLessThanOrEqual(2);
    p.close();
  });

  it("a bill reaches storage before anything else can happen: an eviction or hibernation after it never bills the same writes again", async () => {
    const p = await room();
    const sent = await tableWritesSentBy(p.table);
    await inside(p.table, (t: Inner) => {
      t.state.unbilled = { [String(utcDayOf(t.now()))]: TABLE_LIMITS.writesBilledEvery };
    });
    p.send({ t: "seat", seat: 3, bot: -1 });
    await settle(60);
    expect(billed(sent)).toBe(TABLE_LIMITS.writesBilledEvery);
    const storage = await storageCounter(p.table);
    const later: { day: number; delta: number }[][] = [];
    try {
      for (let i = 0; i < 3; i++) {
        await evictDurableObject(stubOf(p.table));
        await storage.track();
        later.push(await tableWritesSentBy(p.table));
        await runDurableObjectAlarm(stubOf(p.table));
        await settle(30);
      }
    } finally {
      storage.stop();
    }
    const after = await meterOf(p.table);
    const rebilled = later.reduce((n, x) => n + billed(x), 0);
    expect(rebilled).toBeLessThanOrEqual(storage.count() + 1);
    expect(after.unbilled).toBeLessThan(TABLE_LIMITS.writesBilledEvery);
  });

  it("the reviews' resume-and-evict cycles: an eviction after any event neither bills a write twice nor loses one", async () => {
    const p = await room();
    p.send({ t: "start" });
    await settle(60);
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
        await settle(30);
      }
      expect((await playOut(p.table, [p])).phase).toBe("results");
      p.send({ t: "leave" });
      await settle(60);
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
    await setTableWrites(day, CAP - 3 * TABLE_LIMITS.writesPerHand - 20);
    const rooms = [await room(), await room(), await room(), await room()];
    for (const r of rooms) {
      r.send({ t: "start" });
      await settle(60);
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

  it("a D1 error when a table closes keeps the table until its last bill goes", async () => {
    const p = await room();
    const fail = { left: 0 };
    const sent: { day: number; delta: number }[] = [];
    await inside(p.table, (t: Inner) => {
      t.env = { ...t.env, DB: failingBills(t.env.DB, fail, sent) };
    });
    p.send({ t: "leave" });
    await settle(60);
    fail.left = 1;
    await skew(p.table, CLOCK.idleClose + 1);
    await inside(p.table, (t: Inner) => t.exclusive(() => t.tick())).catch(() => {});
    expect(fail.left).toBe(0);
    expect(await inside(p.table, (t) => t.state !== null)).toBe(true);
    expect(sent).toEqual([]);
    await inside(p.table, (t: Inner) => t.exclusive(() => t.tick()));
    expect(await inside(p.table, (t) => t.state)).toBeNull();
    expect(billed(sent)).toBeGreaterThan(2);
  });

  it("past the cap, a seated player is closed at the next deal with 4006 (the tables are full), and no hand is dealt", async () => {
    const p = await room();
    const day = await inside(p.table, (t) => utcDayOf(t.now()));
    await setTableWrites(day, CAP);
    p.send({ t: "start" });
    await settle(60);
    expect(p.closedWith).toBe(4006);
    expect(await inside(p.table, (t) => t.state!.phase)).toBe("waiting");
    expect(await inside(p.table, (t) => t.state!.seats.every((x) => x.kind !== "human"))).toBe(true);
  });

  it("past the hard stop, a table that bills ends its hand in play, and its next deal closes it as full (4006)", async () => {
    const p = await room();
    p.send({ t: "start" });
    await settle(60);
    expect(await inside(p.table, (t) => t.state!.phase)).toBe("playing");
    expect(await openHolds()).toBe(1);
    const day = await inside(p.table, (t) => utcDayOf(t.now()));
    await setTableWrites(day, TABLE_LIMITS.writesStopDay);
    await inside(p.table, (t: Inner) => {
      t.state.unbilled = { ...t.state.unbilled, [String(day)]: TABLE_LIMITS.writesBilledEvery };
    });
    for (let i = 0; i < 2; i++) await inside(p.table, (t: Inner) => t.exclusive(() => t.tick()));
    expect(await inside(p.table, (t) => [t.state!.phase, t.state!.hand?.result?.aborted])).toEqual(["results", "tables_full"]);
    expect(await openHolds()).toBe(0);
    expect(p.closedWith ?? null).toBeNull();
    for (let i = 0; i < 5 && !p.closedWith; i++) await advance(p.table, CLOCK.results);
    expect(p.closedWith).toBe(4006);
    expect(await inside(p.table, (t) => t.state!.seats.every((x) => x.kind !== "human"))).toBe(true);
  });

  it("the hard stop is for the UTC day it was found on: the next day deals again", async () => {
    const p = await room();
    const day = await inside(p.table, (t) => utcDayOf(t.now()));
    await setTableWrites(day, TABLE_LIMITS.writesStopDay);
    await inside(p.table, (t: Inner) => {
      t.state.unbilled = { [String(day)]: TABLE_LIMITS.writesBilledEvery };
    });
    await inside(p.table, (t: Inner) => t.exclusive(() => t.bill(true)));
    expect(await inside(p.table, (t: Inner) => t.stopDay)).toBe(day);
    await skew(p.table, nextUtcMidnight - (await inside(p.table, (t) => t.now())) + MINUTE);
    p.send({ t: "start" });
    await settle(60);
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
