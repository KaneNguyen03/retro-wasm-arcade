import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { CLOSE_TABLE_CLOSED, TABLE_JOIN_PATH, TABLE_RESUME_PATH } from "../src/gen/proto";
import { TABLE_LIMITS } from "../src/limits/budgets";
import { AWAKE_HOLD, shareKey, shareWindow } from "../src/limits/tables";
import { CLOCK } from "../src/tables/config";
import { alarmOf } from "./connection-helpers";
import { clock, internals, patch, snapshot, vars } from "./seams";
import { advance, banked, coins, deal, plainDeals, Player, until } from "./tables-helpers";

const GAME = "lantern_quays";
const holds = async () => (await env.DB.prepare("SELECT ref FROM table_holds").all<{ ref: string }>()).results.map((r) => r.ref);
const gone = (table: string) => snapshot(table, async (v) => [v.state, Object.keys(await v.stored()), await v.alarm()]);
const share = (account: string) => env.DB.prepare("SELECT count FROM rate_limits WHERE key = ?").bind(shareKey(account)).first<number>("count");
const event = (table: string) => internals(table, (t) => t.exclusive(async () => "ran", () => "timed out", () => "limited"));

async function waiting(): Promise<Player> {
  const host = await Player.make({ aged: true });
  expect((await host.join("/v1/tables/rooms", { room: "standard" })).status).toBe(200);
  await plainDeals(host.table);
  await host.latest();
  return host;
}

function failing(db: D1Database, fail: { left: number }): D1Database {
  return new Proxy(db, {
    get(d, k) {
      const v = Reflect.get(d, k);
      if (k !== "batch") return typeof v === "function" ? v.bind(d) : v;
      return async (list: D1PreparedStatement[]) => {
        if (fail.left > 0) {
          fail.left -= 1;
          throw new Error("D1_ERROR: simulated");
        }
        return d.batch(list);
      };
    },
  });
}

describe("a room stored for a game this server no longer runs", () => {
  it("in play: the next message ends it, releases its hold, gives back the awake time it did not use, moves no points or coins, and closes the socket and the room", async () => {
    await env.DB.prepare("DELETE FROM table_holds").run();
    const host = await waiting();
    await deal(host, { t: "start" });
    expect(await holds()).toHaveLength(1);
    const startedAt = await snapshot(host.table, (v) => v.state!.hand!.startedAt);
    await env.DB.batch([
      env.DB.prepare("UPDATE table_holds SET ref = ? || ref").bind(AWAKE_HOLD),
      env.DB.prepare("INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, ?)").bind(shareKey(host.id), shareWindow(startedAt), CLOCK.handMax),
    ]);
    await patch(host.table, (s) => Object.assign(s, { game: GAME, hand: { ...s.hand!, hold: AWAKE_HOLD + s.hand!.hold } }), true);
    const code = host.state.code;
    const owned = [await coins(host.id), await banked(host.id)];
    host.send({ t: "quays", hand: 1, ply: 0, choice: 0 });
    await until(() => host.closedWith !== null, "the room to close");
    expect(host.closedWith).toBe(CLOSE_TABLE_CLOSED);
    expect(await gone(host.table)).toEqual([null, [], null]);
    expect(await holds()).toEqual([]);
    expect(await share(host.id)).toBeLessThan(CLOCK.handMax);
    expect([await coins(host.id), await banked(host.id)]).toEqual(owned);
    const back = await host.join(TABLE_JOIN_PATH, { code, game: GAME });
    expect([back.status, back.data.error]).toEqual([400, "bad_game"]);
    const plain = await host.join(TABLE_JOIN_PATH, { code });
    expect([plain.status, plain.data.error]).toEqual([404, "unknown_room"]);
  });

  it("waiting: a join by its code or a resume closes it and is told there is no such room", async () => {
    const host = await waiting();
    await patch(host.table, (s) => Object.assign(s, { game: GAME }), true);
    const friend = await Player.make({ aged: true });
    const join = await friend.join(TABLE_JOIN_PATH, { code: host.state.code });
    expect([join.status, join.data.error]).toEqual([404, "unknown_room"]);
    await until(() => host.closedWith !== null, "the host's socket to close");
    expect(host.closedWith).toBe(CLOSE_TABLE_CLOSED);
    expect(await gone(host.table)).toEqual([null, [], null]);
    const resume = await host.join(TABLE_RESUME_PATH, { table: host.table });
    expect(resume.status).toBe(404);
  });

  it("a last bill that fails twice: each try waits out the close's backoff with one alarm at its end, and events before it try nothing", async () => {
    const host = await waiting();
    await patch(host.table, (s) => Object.assign(s, { game: GAME }), true);
    const fail = { left: 2 };
    await vars(host.table, (e) => ({ DB: failing(e.DB, fail) }));
    const waits = async () => {
      const [tries, closeAt, now] = await snapshot(host.table, (v) => [v.state!.closeTries, v.state!.closeAt!, v.now]);
      expect(await alarmOf(host.table)).toBe(closeAt - (await clock(host.table, (c) => c.skew)));
      return [tries, Math.ceil((closeAt - now) / 60_000)];
    };
    const minutes = CLOCK.closeRetry / 60_000;
    expect(await event(host.table)).toBe("limited");
    expect([fail.left, await waits()]).toEqual([1, [1, minutes]]);
    const asked = () => snapshot(host.table, (v) => v.state!.requestUnits ?? 0);
    const before = await asked();
    for (let i = 0; i < 3; i++) expect(await event(host.table)).toBe("limited");
    expect((await asked()) - before).toBe(3 * TABLE_LIMITS.messagesPerRequest);
    expect([fail.left, await waits()]).toEqual([1, [1, minutes]]);
    await advance(host.table, CLOCK.closeRetry);
    expect([fail.left, await waits()]).toEqual([0, [2, 2 * minutes]]);
    expect(host.closedWith).toBeNull();
    await advance(host.table, 2 * CLOCK.closeRetry);
    expect(host.closedWith).toBe(CLOSE_TABLE_CLOSED);
    expect(await gone(host.table)).toEqual([null, [], null]);
  });
});
