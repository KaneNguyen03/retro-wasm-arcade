import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { cleanUp } from "../src/index";
import { CLOSE_TABLES_FULL, MAX_FROM_SCORE, TABLE_JOIN_PATH, WIN_BONUS } from "../src/gen/proto";
import { CLOCK } from "../src/tables/config";
import { CALL, CHECK, Hand } from "../src/tables/rules";
import { dayOf, utcDayOf, weekOf, weekStart } from "../src/shared/time";
import { call, DAY, play } from "./helpers";
import { D1_WRITES } from "./quota-texts";
import { alarmNow, clock, dailyStop, drained, patch, rekeyed, seeds, settle, snapshot, vars, writes } from "./seams";
import { evict } from "./connection-helpers";
import { advance, banked, deal, plainDeals, Player, playOut, privateRoom, refusal, skew, until } from "./tables-helpers";

const PLACES = [300, 150, 60, 0];

function pointsOf(score: number, won: boolean): number {
  if (score === 0) return 0;
  return Math.min(MAX_FROM_SCORE, Math.max(1, Math.floor(Math.sqrt(score) / 2))) + (won ? WIN_BONUS : 0);
}

async function handPoints(table: string): Promise<number[]> {
  const h = await snapshot(table, (v) => v.state!.hand!);
  const replay = new Hand(BigInt(h.seed), h.starter, h.seated ?? 15, h.rules);
  const rounds = [0, 0, 0, 0];
  const chops = [0, 0, 0, 0];
  for (const [seat, move] of h.moves) {
    const r = replay.apply(seat, move);
    if (!r.ok) throw new Error(r.refusal);
    if (r.outcome.chop) chops[seat] += 1;
    if (r.outcome.roundWonBy >= 0) rounds[r.outcome.roundWonBy] += 1;
  }
  const finish = replay.view().finish;
  replay.free();
  return [0, 1, 2, 3].map((seat) => {
    const place = finish.indexOf(seat) + 1;
    return pointsOf((place > 0 ? PLACES[place - 1] : 0) + 20 * rounds[seat] + 50 * chops[seat], place === 1);
  });
}

const handKey = (table: string) => snapshot(table, (v) => v.state!.hand!.key as string);
const seatOf = async (p: Player) => (await p.latest()).you as number;
const nowOf = (table: string) => clock(table, (c) => c.now());

function watchedDb(db: D1Database, check: (sqls: string[]) => void): D1Database {
  const sqlOf = new WeakMap<object, string>();
  const realOf = new WeakMap<object, D1PreparedStatement>();
  const tag = (st: D1PreparedStatement, sql: string): D1PreparedStatement => {
    const p = new Proxy(st, {
      get(target, prop) {
        if (prop === "bind") return (...values: unknown[]) => tag(target.bind(...values), sql);
        const value = Reflect.get(target, prop, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    sqlOf.set(p, sql);
    realOf.set(p, st);
    return p;
  };
  return new Proxy(db, {
    get(target, prop) {
      if (prop === "prepare") return (sql: string) => tag(target.prepare(sql), sql);
      if (prop === "batch")
        return async (list: D1PreparedStatement[]) => {
          check(list.map((s) => sqlOf.get(s) ?? ""));
          return target.batch(list.map((s) => realOf.get(s) ?? s));
        };
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

async function failCredits(table: string, message: string, failing: () => boolean): Promise<void> {
  await vars(table, (e) => ({
    DB: watchedDb(e.DB, (sqls) => {
      if (failing() && sqls.some((q) => q.includes("hand_points"))) throw new Error(message);
    }),
  }));
}

interface Played {
  earned: number[];
  hands: { key: string; earned: number[] }[];
}

const sum = (p: Played, seat: number) => p.hands.reduce((n, h) => n + h.earned[seat], 0);

async function handUntil(players: Player[], ok: (earned: number[]) => boolean, first = true): Promise<Played> {
  const [host] = players;
  const hands: Played["hands"] = [];
  for (let i = 0; i < 6; i++) {
    if (first && i === 0) await deal(host, { t: "start" });
    else {
      for (const p of players.slice(1)) p.send({ t: "again" });
      await deal(host, { t: "again" });
    }
    await playOut(host.table, players);
    await drained(host.table);
    const earned = await handPoints(host.table);
    hands.push({ key: await handKey(host.table), earned });
    if (ok(earned)) return { earned, hands };
  }
  throw new Error("no hand in six earned as asked");
}

describe("online Tiến lên hands earn weekly points", () => {
  it("two people who played a hand each bank its offline practice points, once, on the account, the day and the week", async () => {
    const [host, guest] = await twoPeople();
    const played = await handUntil([host, guest], () => true);
    const { earned } = played;
    expect(earned[0] > 0 && earned[1] > 0, "1st and 2nd both earn").toBe(true);
    const key = await handKey(host.table);
    for (const p of [host, guest]) {
      const seat = await seatOf(p);
      const b = await banked(p.id);
      const all = sum(played, seat);
      expect([b.total, b.dayPoints, b.week], `seat ${seat}`).toEqual([all, all, all]);
      expect(b.rows).toEqual(played.hands.filter((h) => h.earned[seat] > 0).map((h) => ({ hand: h.key, earned: h.earned[seat], points: h.earned[seat] })));
      const r = (await p.latest()).result;
      expect([r.earned, r.points], "each is told their own").toEqual(earned[seat] > 0 ? [earned[seat], earned[seat]] : [undefined, undefined]);
    }
    const accounts = (await env.DB.prepare("SELECT account_id FROM hand_points WHERE hand = ?").bind(key).all<{ account_id: string }>()).results;
    const earners = [host, guest].filter((_, seat) => earned[seat] > 0).map((p) => p.id);
    expect(accounts.map((r) => r.account_id).sort()).toEqual(earners.sort());
    const me = await call("POST", "/v1/me", { key: host.key, now: await nowOf(host.table) });
    expect([me.data.total, me.data.week, me.data.today]).toEqual([sum(played, 0), sum(played, 0), sum(played, 0)]);
  });

  it("a person who never moved (stand-ins played every turn) banks nothing, and is told nothing", async () => {
    const [host, guest] = await twoPeople();
    await deal(host, { t: "start" });
    await playOut(host.table, [host, guest], { idle: [guest] });
    await drained(host.table);
    const earned = await handPoints(host.table);
    expect(await banked(guest.id)).toMatchObject({ total: 0, week: 0, rows: [] });
    expect((await guest.latest()).result).not.toHaveProperty("earned");
    expect((await banked(host.id)).total).toBe(earned[0]);
  });

  it("a person whose only moves of their own were passes (stand-ins played the rest) banks the hand's points", async () => {
    const [host, guest] = await twoPeople();
    await deal(host, { t: "start" });
    let passes = 0;
    for (let i = 0; i < 1500 && (await host.latest()).phase !== "results"; i++) {
      let moved = false;
      const g = await guest.latest();
      if (g.phase === "playing" && g.hand.turn === g.you && g.hand.trick !== null) {
        guest.send({ t: "pass", ply: g.hand.ply });
        await settle();
        await skew(host.table, 1_000);
        passes += 1;
        moved = true;
      }
      if (!moved) await advance(host.table, 1_000);
    }
    await drained(host.table);
    expect(passes, "the guest passed from its own socket").toBeGreaterThan(0);
    const played = guest.log.map((t) => JSON.parse(t)).filter((m) => m.t === "state" && m.last?.seat === m.you && m.last.bot === false && m.last.move >= 0 && !m.last.auto);
    expect(played, "and never played a card itself").toEqual([]);
    const earned = (await handPoints(host.table))[await seatOf(guest)];
    expect(earned).toBeGreaterThan(0);
    expect((await banked(guest.id)).total).toBe(earned);
  });

  it("a person who moved, then left during the hand, banks nothing", async () => {
    const [host, guest] = await twoPeople();
    await deal(host, { t: "start" });
    let moved = false;
    for (let i = 0; i < 200 && !moved; i++) {
      moved = await guest.act();
      if (!moved && !(await host.act())) await advance(host.table, 1_000);
    }
    expect(moved).toBe(true);
    guest.send({ t: "leave" });
    await until(() => guest.closedWith !== null, "the guest's socket closed");
    await playOut(host.table, [host]);
    await drained(host.table);
    expect(await banked(guest.id)).toMatchObject({ total: 0, week: 0, rows: [] });
  });

  it("a hand cut short banks nothing", async () => {
    const [host, guest] = await twoPeople();
    await deal(host, { t: "start" });
    for (let i = 0; i < 50 && !(await host.act()); i++) await advance(host.table, 1_000);
    await skew(host.table, CLOCK.handMax);
    await advance(host.table, 1_000);
    const s = await host.latest();
    expect([s.phase, s.result.aborted]).toEqual(["results", "too_long"]);
    expect(s.result).not.toHaveProperty("earned");
    for (const p of [host, guest]) expect((await banked(p.id)).rows).toEqual([]);
  });

  it("banks within the same 1,000 a day as offline runs: the hand at the cap banks what is left, the next banks 0, and so does a run after", async () => {
    const [host, guest] = await twoPeople();
    const now = await nowOf(host.table);
    expect((await play(host.key, "hook_miner", 400, { start: now - 61_000 })).data.points, "10, and 5 for a new best").toBe(15);
    await env.DB.prepare("UPDATE accounts SET day_points = 999, total = 999 WHERE id = ?").bind(host.id).run();
    const weekBefore = (await banked(host.id)).week;
    const first = (await handUntil([host, guest], (e) => e[0] > 0)).earned;
    let b = await banked(host.id);
    expect([b.total, b.dayPoints, b.week - weekBefore], "only the 1 point left today").toEqual([1000, 1000, 1]);
    expect(b.rows.map((r) => [r.earned, r.points])).toEqual([[first[0], 1]]);
    expect([(await host.latest()).result.earned, (await host.latest()).result.points]).toEqual([first[0], 1]);
    const second = (await handUntil([host, guest], (e) => e[0] > 0, false)).earned;
    b = await banked(host.id);
    expect([b.total, b.dayPoints, b.week - weekBefore]).toEqual([1000, 1000, 1]);
    expect(b.rows.map((r) => [r.earned, r.points]).slice(-1)).toEqual([[second[0], 0]]);
    expect((await play(host.key, "hook_miner", 400, { start: (await nowOf(host.table)) - 61_000 })).data.points, "a run after the cap").toBe(0);
    expect(dayOf(await nowOf(host.table))).toBe(dayOf(now));
  });

  it("never writes an older day over an account's newer one: the bank waits, and banks on the newer day", async () => {
    const [host, guest] = await twoPeople();
    const now = await nowOf(host.table);
    await env.DB.prepare("UPDATE accounts SET day = ?, day_points = 10, total = 10 WHERE id = ?").bind(dayOf(now) + 1, host.id).run();
    const first = await handUntil([host, guest], () => true);
    const key = await handKey(host.table);
    expect(await banked(host.id)).toMatchObject({ total: 10, dayPoints: 10, rows: [] });
    expect((await banked(guest.id)).total, "the other seat banks at once").toBe(sum(first, 1));
    expect((await snapshot(host.table, (v) => v.state!.credits ?? [])).map((c) => c.key)).toEqual([key]);
    await skew(host.table, DAY);
    await rekeyed(host.table);
    const second = await handUntil([host, guest], () => true, false);
    const b = await banked(host.id);
    const all = 10 + sum(first, 0) + sum(second, 0);
    expect([b.total, b.dayPoints]).toEqual([all, all]);
    expect((await banked(guest.id)).rows.filter((r) => r.hand === key)).toHaveLength(1);
  });

  it("a table whose credit waits for an account's newer day retries its close, and closes once it banks", async () => {
    const [host, guest] = await twoPeople();
    const now = await nowOf(host.table);
    await env.DB.prepare("UPDATE accounts SET day = ? WHERE id = ?").bind(dayOf(now) + 1, host.id).run();
    const first = await handUntil([host, guest], () => true);
    for (const p of [host, guest]) p.send({ t: "leave" });
    await until(() => host.closedWith !== null && guest.closedWith !== null, "both left");
    await closeIdle(host.table, false);
    const st = await snapshot(host.table, (v) => v.state);
    expect([st!.closeTries, st!.credits!.length], "not closed: the credit waits").toEqual([1, 1]);
    await skew(host.table, DAY);
    await closeIdle(host.table);
    expect((await banked(host.id)).total).toBe(sum(first, 0));
  });

  it("after an eviction, the points recovery banks reach the players at once, even when a ping woke the table", async () => {
    const [host, guest] = await twoPeople();
    await failCredits(host.table, "D1_ERROR: network connection lost", () => true);
    const first = await handUntil([host, guest], () => true);
    expect((await host.latest()).result.points).toBeUndefined();
    await evict(host.table);
    const from = host.inbox.length;
    host.send({ t: "ping" });
    await until(() => host.inbox.slice(from).some((m) => m.t === "pong"), "the pong");
    const answer = host.inbox.slice(from, host.inbox.findIndex((m, i) => i >= from && m.t === "pong"));
    const told = answer.find((m) => m.t === "state" && m.result?.points !== undefined);
    expect(told, "told with the ping's answer, before any alarm").toBeDefined();
    expect([told!.result.earned, told!.result.points]).toEqual([first.earned[0], first.earned[0]]);
    expect((await banked(host.id)).total).toBe(sum(first, 0));
  });

  it("a daily limit met while recovery banks stops the table before its event writes anything", async () => {
    const [host, guest] = await twoPeople();
    await failCredits(host.table, "D1_ERROR: network connection lost", () => true);
    await handUntil([host, guest], () => true);
    await evict(host.table);
    await failCredits(host.table, D1_WRITES, () => true);
    const written = await writes(host.table, () => alarmNow(host.table));
    expect(written, "no storage write").toBe(0);
    expect((await dailyStop(host.table)).unread).toBe(true);
    expect((await banked(host.id)).rows).toEqual([]);
  });

  it("a hand dealt late on a Sunday and banked on the Monday counts in the Monday's week, as a run finished then does", async () => {
    const [host, guest] = await twoPeople();
    const monday = weekStart(weekOf(await nowOf(host.table)) + 1);
    await skew(host.table, monday - 15 * 60_000 - (await nowOf(host.table)));
    await rekeyed(host.table);
    let failing = true;
    await failCredits(host.table, "D1_ERROR: network connection lost", () => failing);
    const first = await handUntil([host, guest], () => true);
    expect(await nowOf(host.table), "the first hand ended before midnight").toBeLessThan(monday);
    await skew(host.table, 30 * 60_000);
    await rekeyed(host.table);
    failing = false;
    const second = await handUntil([host, guest], () => true, false);
    const weeks = (await env.DB.prepare("SELECT week, points FROM weekly WHERE account_id = ?").bind(host.id).all<{ week: number; points: number }>()).results;
    expect(weeks).toEqual([{ week: weekOf(monday), points: sum(first, 0) + sum(second, 0) }]);
  });

  it("turning TABLE_POINTS off drops the credits already queued: never banked, and the close does not wait for them", async () => {
    const [host, guest] = await twoPeople();
    let failing = true;
    await failCredits(host.table, "D1_ERROR: network connection lost", () => failing);
    await handUntil([host, guest], () => true);
    expect(await snapshot(host.table, (v) => v.state!.credits!.length)).toBe(1);
    failing = false;
    await vars(host.table, { TABLE_POINTS: "off" });
    await handUntil([host, guest], () => true, false);
    expect(await snapshot(host.table, (v) => v.state!.credits ?? [])).toEqual([]);
    for (const p of [host, guest]) p.send({ t: "leave" });
    await until(() => host.closedWith !== null && guest.closedWith !== null, "both left");
    await closeIdle(host.table);
    for (const p of [host, guest]) expect(await banked(p.id)).toMatchObject({ total: 0, week: 0, rows: [] });
  });

  it("credits dropped while TABLE_POINTS is off stay dropped across an eviction, even when the event that dropped them saved nothing else", async () => {
    const [host, guest] = await twoPeople();
    await failCredits(host.table, "D1_ERROR: network connection lost", () => true);
    await handUntil([host, guest], () => true);
    await evict(host.table);
    await vars(host.table, { TABLE_POINTS: "off" });
    const from = host.inbox.length;
    host.send({ t: "ping" });
    await until(() => host.inbox.slice(from).some((m) => m.t === "pong"), "the pong");
    await evict(host.table);
    await alarmNow(host.table);
    for (const p of [host, guest]) expect((await banked(p.id)).rows).toEqual([]);
  });

  it("with TABLE_POINTS off, points still queued are not told: a dropped credit never shows as saving", async () => {
    const [host, guest] = await twoPeople();
    await failCredits(host.table, "D1_ERROR: network connection lost", () => true);
    await handUntil([host, guest], () => true);
    expect((await snapshot(host.table, (v) => v.viewFor(host.id).result)).earned).toBeGreaterThan(0);
    await vars(host.table, { TABLE_POINTS: "off" });
    expect(await snapshot(host.table, (v) => v.viewFor(host.id).result)).not.toHaveProperty("earned");
  });

  it("a wake with a credit that still cannot bank writes nothing to storage", async () => {
    const [host, guest] = await twoPeople();
    const now = await nowOf(host.table);
    await env.DB.prepare("UPDATE accounts SET day = ? WHERE id = ?").bind(dayOf(now) + 1, host.id).run();
    await handUntil([host, guest], () => true);
    const counts: number[] = [];
    for (let i = 0; i < 3; i++) {
      await evict(host.table);
      counts.push(
        await writes(host.table, async () => {
          const from = host.inbox.length;
          host.send({ t: "ping" });
          await until(() => host.inbox.slice(from).some((m) => m.t === "pong"), "the pong");
        }),
      );
    }
    expect(counts, "storage writes per wake: the first keeps what the read-back told, then none").toEqual([1, 0, 0]);
    expect(await snapshot(host.table, (v) => v.state!.credits!.length), "the credit still waits").toBe(1);
    await env.DB.prepare("UPDATE accounts SET day = ? WHERE id = ?").bind(dayOf(now), host.id).run();
    for (const p of [host, guest]) p.send({ t: "leave" });
    await until(() => host.closedWith !== null && guest.closedWith !== null, "both left");
    await closeIdle(host.table);
  });

  it("a wake that banks one seat of a credit still waiting for another keeps what it banked for the next instance", async () => {
    const [host, guest] = await twoPeople();
    const now = await nowOf(host.table);
    await env.DB.prepare("UPDATE accounts SET day = ? WHERE id = ?").bind(dayOf(now) + 1, host.id).run();
    const played = await handUntil([host, guest], () => true);
    const ping = async () => {
      const from = host.inbox.length;
      host.send({ t: "ping" });
      await until(() => host.inbox.slice(from).some((m) => m.t === "pong"), "the pong");
    };
    await evict(host.table);
    await ping();
    await evict(host.table);
    await failCredits(host.table, "D1_ERROR: network connection lost", () => true);
    await ping();
    const told = await snapshot(host.table, (v) => v.viewFor(guest.id).result);
    expect([told.earned, told.points], "still told what was banked").toEqual([played.earned[1], played.earned[1]]);
  });

  it("a bank that fails stays with the table and banks once at the next hand's end; the same credit again banks nothing more", async () => {
    const [host, guest] = await twoPeople();
    let failing = true;
    await failCredits(host.table, "D1_ERROR: network connection lost", () => failing);
    const first = await handUntil([host, guest], (e) => e[0] > 0);
    const key = await handKey(host.table);
    const pending = (await snapshot(host.table, (v) => v.state!.credits))!;
    const earners = first.hands.filter((h) => h.earned.some((e) => e > 0)).map((h) => h.key);
    expect(pending.map((c: { key: string }) => c.key), "every hand that earned, oldest first").toEqual(earners);
    expect((await banked(host.id)).total).toBe(0);
    const told = (await host.latest()).result;
    expect([told.earned, told.points], "earned, not banked yet").toEqual([first.earned[0], undefined]);
    failing = false;
    const second = await handUntil([host, guest], () => true, false);
    expect((await banked(host.id)).total, "every hand, once each").toBe(sum(first, 0) + sum(second, 0));
    expect(await snapshot(host.table, (v) => v.state!.credits ?? [])).toEqual([]);
    await patch(host.table, (st) => {
      st.credits = pending.filter((c: { key: string }) => c.key === key);
    });
    const third = await handUntil([host, guest], () => true, false);
    const all = sum(first, 0) + sum(second, 0) + sum(third, 0);
    expect((await banked(host.id)).total, "the first hand is not banked again").toBe(all);
    expect((await banked(host.id)).week, "nor added to the week again").toBe(all);
    expect((await banked(host.id)).rows.filter((r) => r.hand === key)).toHaveLength(1);
  });

  it("saves the hand's end before it banks: evicted before its next save, the table recovers in its results, banks nothing twice and tells what was banked", async () => {
    for (const outright of [false, true]) {
      const [host, guest] = await privateRoom(1);
      if (outright) await seeds(host.table, outrightFor(0));
      const first = outright ? await dealt(host) : await handUntil([host, guest], (e) => e[0] > 0);
      const key = await handKey(host.table);
      expect((await banked(host.id)).total).toBe(sum(first, 0));
      const stored = await snapshot(host.table, async (v) => (await v.stored()).state);
      expect([stored.phase, stored.credits.map((c: { key: string }) => c.key)], `outright ${outright}`).toEqual(["results", [key]]);
      await evict(host.table);
      await alarmNow(host.table);
      const after = await snapshot(host.table, (v) => ({ phase: v.state!.phase, credits: v.state!.credits ?? [], told: v.viewFor(host.id).result }));
      expect([after.phase, after.credits], `outright ${outright}`).toEqual(["results", []]);
      expect([after.told.earned, after.told.points], "what D1 banked, told again").toEqual([first.earned[0], first.earned[0]]);
      const b = await banked(host.id);
      expect([b.total, b.week], `outright ${outright}`).toEqual([sum(first, 0), sum(first, 0)]);
      expect(b.rows.filter((r) => r.hand === key)).toHaveLength(1);
    }
  });

  it("a settlement replayed after a stop settles the coins once and banks the points once", async () => {
    const [a, b] = [await Player.make({ aged: true }), await Player.make({ aged: true })];
    await a.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(a.table);
    await b.join(TABLE_JOIN_PATH, { code: a.state.code });
    const played = await handUntil([a, b], (e) => e[0] > 0);
    const ref = await snapshot(a.table, (v) => v.state!.hand!.ref!);
    const before = [await banked(a.id), await banked(b.id)];
    expect(before[0].total).toBe(sum(played, 0));
    await patch(a.table, (st) => {
      st.hand!.escrow = "settling";
    }, true);
    await evict(a.table);
    await alarmNow(a.table);
    expect([await banked(a.id), await banked(b.id)]).toEqual(before);
    expect(await env.DB.prepare("SELECT settles FROM coin_hands WHERE ref = ?").bind(ref).first()).toEqual({ settles: 1 });
  });

  it("a settlement replayed before the hand is over banks nothing, and the table goes on", async () => {
    const [host, guest] = await twoPeople();
    await deal(host, { t: "start" });
    for (let i = 0; i < 50 && !(await host.act()); i++) await advance(host.table, 1_000);
    await patch(host.table, (st) => {
      st.hand!.escrow = "settling";
    }, true);
    await evict(host.table);
    await alarmNow(host.table);
    expect(await snapshot(host.table, (v) => [v.state!.phase, v.state!.hand!.earned, v.state!.credits ?? []])).toEqual(["results", undefined, []]);
    for (const p of [host, guest]) expect((await banked(p.id)).rows).toEqual([]);
  });

  it("a daily limit met while banking writes nothing and stops the table; the credit is kept and banks once at its close", async () => {
    const [host, guest] = await twoPeople();
    let failing = true;
    await failCredits(host.table, D1_WRITES, () => failing);
    const first = await handUntil([host, guest], (e) => e[0] + e[1] > 0);
    await until(() => host.closedWith !== null, "the stop closed the sockets");
    expect([host.closedWith, guest.closedWith]).toEqual([CLOSE_TABLES_FULL, CLOSE_TABLES_FULL]);
    expect((await dailyStop(host.table)).unread).toBe(true);
    expect((await banked(host.id)).rows).toEqual([]);
    const stored = await snapshot(host.table, async (v) => (await v.stored()).state);
    expect(stored.credits.map((c: { key: string }) => c.key)).toEqual([await snapshot(host.table, async (v) => (await v.stored()).state.hand.key)]);
    failing = false;
    await skew(host.table, CLOCK.limitRecheck);
    await closeIdle(host.table);
    for (const [p, seat] of [[host, 0], [guest, 1]] as const) {
      expect((await banked(p.id)).total).toBe(first.earned[seat]);
      expect((await banked(p.id)).rows).toHaveLength(first.earned[seat] > 0 ? 1 : 0);
    }
  });

  it("each player is told only their own points; a newcomer in a leaver's seat is told none", async () => {
    const [host, guest] = await twoPeople();
    const played = await handUntil([host, guest], (e) => e[0] > 0 || e[1] > 0);
    for (const p of [host, guest]) {
      const seat = await seatOf(p);
      const told = p.log.map((t) => JSON.parse(t)).filter((m) => m.t === "state" && m.result?.earned !== undefined);
      expect(told.length > 0, `seat ${seat}`).toBe(sum(played, seat) > 0);
      for (const m of told) expect(played.hands.some((h) => h.earned[seat] === m.result.earned), "only their own").toBe(true);
      if (played.earned[seat] > 0) expect(told.at(-1).result.earned).toBe(played.earned[seat]);
    }
    const [leaver, stays] = played.earned[1] > 0 ? [guest, host] : [host, guest];
    const seat = await seatOf(leaver);
    const code = stays.state.code;
    leaver.send({ t: "leave" });
    await until(() => leaver.closedWith !== null, "the earner left");
    const late = await Player.make();
    expect((await late.join(TABLE_JOIN_PATH, { code })).status).toBe(200);
    const s = await late.latest();
    expect([s.phase, s.you]).toEqual(["results", seat]);
    expect(s.result).not.toHaveProperty("earned");
    expect(s.result).not.toHaveProperty("points");
  });

  it("only the winner of a hand won at the deal banks, and only while at the table", async () => {
    const [host, guest] = await privateRoom(1);
    await seeds(host.table, outrightFor(0));
    const first = await dealt(host);
    expect(first.earned[0]).toBe(pointsOf(300, true));
    expect((await banked(host.id)).total).toBe(first.earned[0]);
    expect((await banked(guest.id)).rows, "2nd to 4th are only the turn order").toEqual([]);
    host.close();
    await until(async () => (await snapshot(host.table, (v) => v.state!.seats[0].offlineSince)) !== null, "the host is offline");
    const n = await snapshot(host.table, (v) => v.state!.hands);
    await advance(host.table, CLOCK.resultsPrivate + 1);
    await until(async () => (await snapshot(host.table, (v) => v.state!.hands)) === n + 1, "the next deal");
    await drained(host.table);
    expect(await snapshot(host.table, (v) => v.state!.hand!.result?.finish[0])).toBe(0);
    expect((await banked(host.id)).total, "won at the deal while away: nothing").toBe(first.earned[0]);
  });

  it("a hand won at the deal banks for a winner back on a new socket before the deal, and not for one back only after it", async () => {
    const [host] = await privateRoom(1);
    await seeds(host.table, outrightFor(0));
    const code = host.state.code;
    const win = pointsOf(300, true);
    const offline = async () => {
      host.close();
      await until(async () => (await snapshot(host.table, (v) => v.state!.seats[0].offlineSince)) !== null, "the host is offline");
    };
    const nextDeal = async () => {
      const n = await snapshot(host.table, (v) => v.state!.hands);
      await advance(host.table, CLOCK.resultsPrivate + 1);
      await until(async () => (await snapshot(host.table, (v) => v.state!.hands)) === n + 1, "the next deal");
      await drained(host.table);
      expect(await snapshot(host.table, (v) => v.state!.hand!.result?.finish[0])).toBe(0);
    };
    expect((await dealt(host)).earned[0]).toBe(win);
    await offline();
    expect((await host.join(TABLE_JOIN_PATH, { code })).status).toBe(200);
    await nextDeal();
    expect(await banked(host.id), "back before the deal").toMatchObject({ total: 2 * win, dayPoints: 2 * win, week: 2 * win });
    await offline();
    await nextDeal();
    expect((await host.join(TABLE_JOIN_PATH, { code })).status).toBe(200);
    expect((await host.latest()).result).not.toHaveProperty("earned");
    const b = await banked(host.id);
    expect(b, "back only after the deal: nothing").toMatchObject({ total: 2 * win, dayPoints: 2 * win, week: 2 * win });
    expect(b.rows.map((r) => [r.earned, r.points])).toEqual([[win, win], [win, win]]);
  });

  it("drops a credit for a hand dealt more than 7 days ago, and the clean-up deletes rows past 8 days", async () => {
    const [host, guest] = await twoPeople();
    const now = await nowOf(host.table);
    await patch(host.table, (st) => {
      st.credits = [{ key: "old-hand-key", game: "tien_len", at: now - 7 * DAY - 60_000, seats: [{ seat: 0, account: host.id, earned: 23 }] }];
    });
    await handUntil([host, guest], () => true);
    expect((await banked(host.id)).rows.map((r) => r.hand)).not.toContain("old-hand-key");
    expect(await snapshot(host.table, (v) => v.state!.credits ?? [])).toEqual([]);
    const at = (age: number) => now - age;
    await env.DB.batch(
      [["kept", 8 * DAY - 60_000], ["gone", 8 * DAY + 60_000]].map(([hand, age]) =>
        env.DB.prepare("INSERT INTO hand_points (hand, account_id, game, at, earned, points) VALUES (?, ?, 'tien_len', ?, 5, 5)").bind(hand, guest.id, at(age as number)),
      ),
    );
    await cleanUp(env, now);
    const left = (await env.DB.prepare("SELECT hand FROM hand_points WHERE account_id = ?").bind(guest.id).all<{ hand: string }>()).results.map((r) => r.hand);
    expect(left).toContain("kept");
    expect(left).not.toContain("gone");
  });

  it("a bank that fails at the table's close keeps the table and its credit, and the next try banks once and closes", async () => {
    const [host, guest] = await twoPeople();
    let failing = true;
    await failCredits(host.table, "D1_ERROR: network connection lost", () => failing);
    const first = await handUntil([host, guest], (e) => e[0] > 0);
    const pending = first.hands.filter((h) => h.earned.some((e) => e > 0)).length;
    for (const p of [host, guest]) p.send({ t: "leave" });
    await until(() => host.closedWith !== null && guest.closedWith !== null, "both left");
    await closeIdle(host.table, false);
    const st = await snapshot(host.table, (v) => v.state);
    expect(st, "not closed").not.toBeNull();
    expect([st!.closeTries, st!.closeAt! > 0, st!.credits!.length]).toEqual([1, true, pending]);
    expect(await snapshot(host.table, async (v) => (await v.stored()).state?.credits?.length)).toBe(pending);
    failing = false;
    await closeIdle(host.table);
    expect((await banked(host.id)).total).toBe(sum(first, 0));
    expect((await banked(host.id)).rows).toHaveLength(first.hands.filter((h) => h.earned[0] > 0).length);
  });

  it("Poker hands bank nothing", async () => {
    const [a, b] = [await Player.make(), await Player.make()];
    const r = await a.join("/v1/tables/rooms", { room: "beginner", game: "poker", seats: 2 });
    expect((await b.join(TABLE_JOIN_PATH, { code: r.data.code })).status).toBe(200);
    await plainDeals(a.table);
    a.send({ t: "start" });
    await until(async () => (await a.latest()).phase === "playing", "the deal");
    for (let i = 0; i < 200 && (await a.latest()).phase !== "results"; i++) {
      let moved = false;
      for (const p of [a, b]) {
        const v = await p.latest();
        if (v.phase === "playing" && v.hand.turn === v.you) {
          p.send({ t: "act", move: v.hand.toCall > 0 ? CALL : CHECK, ply: v.hand.ply });
          await skew(p.table, 1_000);
          moved = true;
        }
      }
      if (!moved) await advance(a.table, 1_000);
    }
    expect((await a.latest()).phase).toBe("results");
    await drained(a.table);
    for (const p of [a, b]) expect((await banked(p.id)).rows).toEqual([]);
    expect(await snapshot(a.table, (v) => v.state!.credits ?? [])).toEqual([]);
  });

  it("counts the rows a bank writes in the tables' D1 tally, as D1 counts them", async () => {
    const [host, guest] = await twoPeople();
    await skew(host.table, 100 * DAY);
    await rekeyed(host.table);
    const day = utcDayOf(await nowOf(host.table));
    const written = { rows: 0 };
    await vars(host.table, (e) => {
      const db: D1Database = e.DB;
      return {
        DB: new Proxy(db, {
          get(target, prop) {
            if (prop === "batch")
              return async (list: D1PreparedStatement[]) => {
                const out = await target.batch(list);
                for (const r of out) written.rows += r.meta?.rows_written ?? 0;
                return out;
              };
            const value = Reflect.get(target, prop, target);
            return typeof value === "function" ? value.bind(target) : value;
          },
        }),
      };
    });
    const counted = async () => (await env.DB.prepare("SELECT d1_rows FROM table_writes WHERE day = ?").bind(day).first<{ d1_rows: number }>())?.d1_rows ?? 0;
    const before = (await counted()) + (await snapshot(host.table, (v) => v.shareRows));
    const times = [0, 0];
    const played = await handUntil([host, guest], (e) => {
      times[0] += e[0] > 0 ? 1 : 0;
      times[1] += e[1] > 0 ? 1 : 0;
      return Math.max(...times) >= 2;
    });
    expect(Math.max(...times), "one account's week row written, then added to").toBe(2);
    expect((await counted()) - before, `${played.hands.length} hands`).toBe(written.rows);
  });

  it("with TABLE_POINTS off a hand banks nothing and tells nothing; on, it banks", async () => {
    for (const on of [false, true]) {
      const [host, guest] = await twoPeople();
      await vars(host.table, { TABLE_POINTS: on ? "on" : "off" });
      const played = await handUntil([host, guest], (e) => e[0] > 0);
      expect((await banked(host.id)).total).toBe(on ? sum(played, 0) : 0);
      expect((await host.latest()).result.earned).toBe(on ? played.earned[0] : undefined);
      expect(await snapshot(host.table, (v) => v.state!.credits ?? [])).toEqual([]);
    }
  });
});

async function twoPeople(): Promise<Player[]> {
  const [host, guest] = await privateRoom(1);
  for (const seat of [2, 3]) expect(await refusal(host, { t: "seat", seat, bot: -1 })).toBeNull();
  return [host, guest];
}

function outrightFor(seat: number): () => bigint {
  let next = 1n;
  return () => {
    for (;;) {
      const seed = next++;
      const h = new Hand(seed, -1);
      const v = h.view();
      h.free();
      if (v.over && v.finish[0] === seat) return seed;
    }
  };
}

async function dealt(host: Player): Promise<Played> {
  const n = await snapshot(host.table, (v) => v.state!.hands);
  host.send({ t: "start" });
  await until(async () => (await snapshot(host.table, (v) => v.state!.phase === "results" && v.state!.hands === n + 1)), "the deal's results");
  await drained(host.table);
  const earned = await handPoints(host.table);
  return { earned, hands: [{ key: await handKey(host.table), earned }] };
}

async function closeIdle(table: string, closes = true): Promise<void> {
  for (let i = 0; i < 20; i++) {
    const st = await snapshot(table, (v) => v.state);
    if (!st) return;
    if (!closes && (st.closeTries ?? 0) > 0) return;
    await advance(table, Math.max(CLOCK.idleClose, CLOCK.seatHold, CLOCK.closeRetryMax) + 1_000);
    await drained(table);
  }
  throw new Error(closes ? "the table did not close" : "the table never tried to close");
}
