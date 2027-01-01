import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { CLOSE_DAILY_HANDS, CLOSE_TABLES_FULL, DAY_MS, TABLE_JOIN_PATH } from "../src/gen/proto";
import { TABLE_LIMITS, tableBudgets } from "../src/limits/budgets";
import { AWAKE_HOLD, shareKey, shareWindow } from "../src/limits/tables";
import { dayOf, utcDayOf } from "../src/shared/time";
import { CLOCK } from "../src/tables/config";
import { call } from "./helpers";
import { clock, internals, patch, snapshot } from "./seams";
import { advance, banked, coins, deal, plainDeals, Player, skew, until } from "./tables-helpers";

const LINE = TABLE_LIMITS.quaysAwakeMsDay;
const SHARE = TABLE_LIMITS.quaysAwakeMsPerAccountDay;
const GAME = CLOCK.handMax;
const START = { t: "start" } as const;
const BOARD = { game: "board", mode: "dac_nhiem" };

async function room(people = 2): Promise<Player[]> {
  const host = await Player.make({ aged: true });
  expect((await host.join("/v1/tables/rooms", { ...BOARD, room: "beginner" })).status).toBe(200);
  await plainDeals(host.table);
  const code = (await host.latest()).code;
  const all = [host];
  for (let i = 1; i < people; i++) {
    const p = await Player.make({ aged: true });
    expect((await p.join(TABLE_JOIN_PATH, { code, game: "board" })).status).toBe(200);
    all.push(p);
  }
  return all;
}

const today = (table: string) => snapshot(table, (v) => utcDayOf(v.now));
const phase = (table: string) => snapshot(table, (v) => v.state!.phase);
const money = (players: Player[]) => Promise.all(players.map(async (p) => ({ coins: await coins(p.id), points: await banked(p.id) })));

async function usage(day: number): Promise<{ hands: number; quays_ms: number }> {
  return (await env.DB.prepare("SELECT hands, quays_ms FROM table_writes WHERE day = ?").bind(day).first<{ hands: number; quays_ms: number }>()) ?? { hands: 0, quays_ms: 0 };
}

async function spent(day: number, ms: number): Promise<void> {
  await env.DB.prepare("INSERT INTO table_writes (day, quays_ms) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET quays_ms = excluded.quays_ms").bind(day, ms).run();
}

async function holds(): Promise<string[]> {
  return (await env.DB.prepare("SELECT ref FROM table_holds ORDER BY ref").all<{ ref: string }>()).results.map((r) => r.ref);
}

async function share(account: string): Promise<number | null> {
  return env.DB.prepare("SELECT count FROM rate_limits WHERE key = ?").bind(shareKey(account)).first<number>("count");
}

async function setShare(account: string, window: number, count: number): Promise<void> {
  await env.DB.prepare("INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET window_start = excluded.window_start, count = excluded.count").bind(shareKey(account), window, count).run();
}

async function counted(key: string, at: number, hands: number, requests: number): Promise<void> {
  await env.DB.prepare("INSERT INTO table_hands (account_id, day, hands, requests) VALUES (?, ?, ?, ?) ON CONFLICT(account_id, day) DO UPDATE SET hands = excluded.hands, requests = excluded.requests").bind(key, dayOf(at), hands, requests).run();
}

beforeEach(async () => {
  await env.DB.batch([env.DB.prepare("DELETE FROM table_writes"), env.DB.prepare("DELETE FROM table_holds"), env.DB.prepare("DELETE FROM table_hands"), env.DB.prepare("DELETE FROM rate_limits WHERE key LIKE ?").bind(shareKey("") + "%")]);
});

describe("the board game's rooms: the awake time its games are counted for", () => {
  it("a deal takes an awake hold; one that would pass the day's line is refused as the tables being full, and changes nothing else", async () => {
    const players = await room();
    const [a, b] = players;
    const day = await today(a.table);
    await spent(day, LINE - GAME + 1);
    const before = { usage: await usage(day), money: await money(players) };
    a.send(START);
    await until(() => a.closedWith !== null && b.closedWith !== null, "both are closed out");
    expect([a.closedWith, b.closedWith]).toEqual([CLOSE_TABLES_FULL, CLOSE_TABLES_FULL]);
    expect(await snapshot(a.table, (v) => [v.state!.phase, v.state!.hand, v.state!.awakeMs])).toEqual(["waiting", null, undefined]);
    expect(await usage(day)).toEqual(before.usage);
    expect([await holds(), await share(a.id), await share(b.id)]).toEqual([[], null, null]);
    expect(await money(players)).toEqual(before.money);

    await spent(day, LINE - GAME);
    const [fits] = await room();
    await deal(fits, START);
    expect([fits.closedWith, await phase(fits.table)]).toEqual([null, "playing"]);
    const [hold] = await holds();
    expect(hold.startsWith(AWAKE_HOLD + fits.table + ":")).toBe(true);
  });

  it("a game in play counts as its longest until it ends, and one that ran its 20 minutes as that long", async () => {
    const [first] = await room();
    const day = await today(first.table);
    await spent(day, LINE - 2 * GAME);
    await deal(first, START);
    const [second] = await room();
    await deal(second, START);
    expect([await phase(first.table), await phase(second.table)]).toEqual(["playing", "playing"]);
    expect((await holds()).filter((ref) => ref.startsWith(AWAKE_HOLD))).toHaveLength(2);
    const [third, guest] = await room();
    third.send(START);
    await until(() => third.closedWith !== null && guest.closedWith !== null, "the third room is closed out");
    expect(third.closedWith).toBe(CLOSE_TABLES_FULL);

    await advance(first.table, GAME + 90_000);
    await until(() => first.state.phase === "results", "the first game's time was up");
    expect((await usage(day)).quays_ms).toBe(LINE - GAME);
    expect((await holds()).filter((ref) => ref.startsWith(AWAKE_HOLD))).toHaveLength(1);
  });
});

describe("the board game's rooms: each account's share of the day's awake time", () => {
  it("a player past it is closed alone and that room does not let them back in that day; the others keep their seats and the host, nothing is dealt, and the next start deals to them", async () => {
    const [a, b, c] = await room(3);
    const code = (await a.latest()).code;
    const window = shareWindow(await snapshot(a.table, (v) => v.now));
    await setShare(c.id, window, SHARE - GAME + 1);
    a.send(START);
    await until(() => c.closedWith !== null, "the player past the share is closed");
    expect([a.closedWith, b.closedWith, c.closedWith]).toEqual([null, null, CLOSE_DAILY_HANDS]);
    const waiting = { phase: "waiting", hand: null, host: a.id, seats: [a.id, b.id, null] };
    const seen = () => snapshot(a.table, (v) => ({ phase: v.state!.phase, hand: v.state!.hand, host: v.state!.host, seats: v.state!.seats.map((x) => x.account) }));
    expect(await seen()).toEqual(waiting);
    expect([await holds(), await share(a.id), await share(b.id), await share(c.id)]).toEqual([[], null, null, SHARE - GAME + 1]);

    const back = await c.join(TABLE_JOIN_PATH, { code, game: "board" });
    expect([back.status, back.data.error]).toEqual([429, "daily_hands"]);
    expect(await seen()).toEqual(waiting);

    await deal(a, START);
    expect(await snapshot(a.table, (v) => [v.state!.phase, v.state!.hand!.seated])).toEqual(["playing", 0b011]);
    expect([await share(a.id), await share(b.id), await share(c.id)]).toEqual([GAME, GAME, SHARE - GAME + 1]);
  });

  it("one millisecond lower, the player is dealt in", async () => {
    const [a, b] = await room();
    await setShare(b.id, shareWindow(await snapshot(a.table, (v) => v.now)), SHARE - GAME);
    await deal(a, START);
    expect([b.closedWith, await phase(a.table), await share(b.id)]).toEqual([null, "playing", SHARE]);
  });

  it("a player closed for the share may join again once the UTC day has turned", async () => {
    const [a, b] = await room(3);
    const code = (await a.latest()).code;
    const at = await clock(a.table, (c) => {
      const late = (Math.floor(c.now() / DAY_MS) + 1) * DAY_MS - 120_000;
      c.hold(late - c.skew);
      return late;
    });
    await setShare(b.id, shareWindow(at), SHARE);
    a.send(START);
    await until(() => b.closedWith !== null, "the player past the share is closed");
    expect((await b.join(TABLE_JOIN_PATH, { code, game: "board" })).status).toBe(429);
    await skew(a.table, 180_000);
    const back = await call("POST", TABLE_JOIN_PATH, { key: b.key, body: { code, game: "board" }, now: at + 180_000 });
    expect(back.status).toBe(200);
    await b.connect(back.data.ticket);
  });

  it("a player the deal counts past the day's hands, or whose requests were spent, holds no time, and the game's end leaves their share alone", async () => {
    for (const [hands, requests] of [[TABLE_LIMITS.handsPerAccountDay, 0], [0, tableBudgets({}).guestShare]]) {
      const [a, b, c] = await room(3);
      const at = await snapshot(a.table, (v) => v.now);
      await counted(b.id, at, hands, requests);
      await setShare(b.id, shareWindow(at), 500_000);
      await deal(a, START);
      await until(() => b.closedWith !== null, "the player past the day's count is closed");
      expect([a.closedWith, c.closedWith]).toEqual([null, null]);
      expect(await snapshot(a.table, (v) => [v.state!.phase, v.state!.hand!.seated])).toEqual(["playing", 0b101]);
      expect([await share(a.id), await share(b.id), await share(c.id)]).toEqual([GAME, 500_000, GAME]);
      await advance(a.table, GAME + 1);
      await until(() => a.state.phase === "results", "the game's time is up");
      expect(await share(b.id)).toBe(500_000);
    }
  });

  it("a guest whose address has spent its requests is closed and holds no time", async () => {
    const [a, b] = await room();
    const at = await snapshot(a.table, (v) => v.now);
    const ip = await snapshot(a.table, (v) => v.state!.seats[1].ipKey);
    await counted(`ip:${ip}`, at, 0, tableBudgets({}).addressShare);
    a.send(START);
    await until(() => b.closedWith !== null, "the guest is closed");
    expect([a.closedWith, await share(b.id)]).toEqual([null, null]);
  });

  it("a deal held and then dealt to nobody gives the 20 minutes back to the player it held them for", async () => {
    const [a, b] = await room();
    await counted(b.id, await snapshot(a.table, (v) => v.now), TABLE_LIMITS.handsPerAccountDay, 0);
    a.send(START);
    await until(() => b.closedWith !== null, "the player past the day's hands is closed");
    await internals(a.table, (t) => t.exclusive(() => t.billSoftly(true), () => undefined));
    expect([a.closedWith, await phase(a.table), await share(a.id), await share(b.id), await holds()]).toEqual([null, "waiting", 0, null, []]);
  });

  it("the shared line still closes the whole table with 4006 when it is spent, and holds no share", async () => {
    const [a, b] = await room();
    await spent(await today(a.table), LINE);
    a.send(START);
    await until(() => a.closedWith !== null && b.closedWith !== null, "both are closed out");
    expect([a.closedWith, b.closedWith, await share(a.id), await share(b.id)]).toEqual([CLOSE_TABLES_FULL, CLOSE_TABLES_FULL, null, null]);
  });

  it("a game that ends early gives each player back the time it did not use, and its hold goes", async () => {
    const [a, b] = await room();
    await deal(a, START);
    expect([await share(a.id), await share(b.id)]).toEqual([GAME, GAME]);
    await skew(a.table, 60_000);
    await patch(a.table, (s) => {
      s.hand!.build = "none";
    });
    a.send({ t: "ping" });
    await until(() => a.state.phase === "results", "the game ends");
    expect(a.state.result.aborted).toBe("rules_changed");
    const left = [await share(a.id), await share(b.id)];
    expect(left[0]).toBe(left[1]);
    expect(left[0]).toBeGreaterThanOrEqual(60_000);
    expect(left[0]).toBeLessThan(GAME);
    expect(await holds()).toEqual([]);
  });
});
