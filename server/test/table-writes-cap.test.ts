import { env } from "cloudflare:test";
import { afterEach, describe, expect, it } from "vitest";
import { cleanUp } from "../src/index";
import { TABLE_LIMITS } from "../src/tables/config";
import { dayOf, utcDayOf, VN_OFFSET_MS } from "../src/time";
import { setHands, setTableWrites, tableWrites, tableWritesSentBy } from "./connection-helpers";
import { call, DAY, MINUTE, NOW } from "./helpers";
import { inside, plainDeals, Player, playOut, settle } from "./tables-helpers";

const nextVietnamMidnight = (dayOf(NOW) + 1) * DAY - VN_OFFSET_MS;
const nextUtcMidnight = (utcDayOf(NOW) + 1) * DAY;

afterEach(async () => {
  await env.DB.prepare("DELETE FROM table_writes").run();
});

async function room(): Promise<Player> {
  const p = await Player.make();
  await p.join("/v1/tables/rooms", { room: "beginner" });
  await plainDeals(p.table);
  return p;
}

describe("the cap at all tables counts storage writes on Cloudflare's day (UTC)", () => {
  it("00:00 in Vietnam is the same UTC day; 00:00 UTC (07:00 in Vietnam) is the next", () => {
    expect(dayOf(nextVietnamMidnight)).toBe(dayOf(nextVietnamMidnight - 1) + 1);
    expect(utcDayOf(nextVietnamMidnight)).toBe(utcDayOf(nextVietnamMidnight - 1));
    expect(utcDayOf(nextUtcMidnight)).toBe(utcDayOf(nextUtcMidnight - 1) + 1);
    expect(dayOf(nextUtcMidnight)).toBe(dayOf(nextUtcMidnight - 1));
    expect(new Date(nextUtcMidnight + VN_OFFSET_MS).getUTCHours()).toBe(7);
  });

  it("a hand holds writesPerHand from its deal, and its end counts what it really wrote", async () => {
    const p = await room();
    const day = await inside(p.table, (t) => utcDayOf(t.now()));
    const sent = await tableWritesSentBy(p.table);
    const before = await tableWrites(day);
    p.send({ t: "start" });
    await settle(60);
    expect(sent).toEqual([{ day, delta: TABLE_LIMITS.writesPerHand }]);
    expect(await tableWrites(day)).toBe(before + TABLE_LIMITS.writesPerHand);
    expect(await inside(p.table, (t) => t.state!.hand!.writesDay)).toBe(day);
    expect((await playOut(p.table, [p])).phase).toBe("results");
    const { writes, writesDay } = await inside(p.table, (t) => ({ writes: t.state!.hand!.writes!, writesDay: t.state!.hand!.writesDay }));
    expect(writes).toBeGreaterThan(0);
    expect(writesDay).toBeUndefined();
    expect(sent).toEqual([
      { day, delta: TABLE_LIMITS.writesPerHand },
      { day, delta: writes - TABLE_LIMITS.writesPerHand },
    ]);
    expect(await tableWrites(day)).toBe(before + writes);
    p.close();
  });

  it("a hand of more than writesPerHand writes counts what it wrote, not two hands' worth", async () => {
    const p = await room();
    const day = await inside(p.table, (t) => utcDayOf(t.now()));
    const sent = await tableWritesSentBy(p.table);
    p.send({ t: "start" });
    await settle(60);
    await inside(p.table, (t) => {
      t.state!.hand!.writes = TABLE_LIMITS.writesPerHand + 1;
    });
    await playOut(p.table, [p]);
    const writes = await inside(p.table, (t) => t.state!.hand!.writes!);
    expect(writes).toBeGreaterThan(TABLE_LIMITS.writesPerHand + 1);
    expect(sent.every((x) => x.day === day)).toBe(true);
    expect(sent.reduce((n, x) => n + x.delta, 0)).toBe(writes);
    p.close();
  });

  it("joins are refused past the cap for the rest of the UTC day, after midnight in Vietnam too, and taken again at 07:00 in Vietnam", async () => {
    const p = await Player.make();
    await setTableWrites(utcDayOf(NOW), TABLE_LIMITS.writesAllTablesDay);
    const join = (now: number) => call("POST", "/v1/tables/rooms", { key: p.key, body: { room: "beginner" }, now });
    const atNoon = await join(NOW);
    expect([atNoon.status, atNoon.data.error]).toEqual([429, "tables_full"]);
    const afterMidnightInVietnam = await join(nextVietnamMidnight + MINUTE);
    expect([afterMidnightInVietnam.status, afterMidnightInVietnam.data.error]).toEqual([429, "tables_full"]);
    const atSevenInVietnam = await join(nextUtcMidnight + MINUTE);
    expect(atSevenInVietnam.status).toBe(200);
  });

  it("just under the cap a join is taken; at the cap it is refused", async () => {
    const p = await Player.make();
    await setTableWrites(utcDayOf(NOW), TABLE_LIMITS.writesAllTablesDay - 1);
    expect((await p.join("/v1/tables/rooms", { room: "beginner" })).status).toBe(200);
    const q = await Player.make();
    await setTableWrites(utcDayOf(NOW), TABLE_LIMITS.writesAllTablesDay);
    const r = await q.join("/v1/tables/rooms", { room: "beginner" });
    expect([r.status, r.data.error]).toEqual([429, "tables_full"]);
  });

  it("past the cap, a seated player is closed at the next deal with 4006 (the tables are full), and no hand is dealt", async () => {
    const p = await room();
    const day = await inside(p.table, (t) => utcDayOf(t.now()));
    await setTableWrites(day, TABLE_LIMITS.writesAllTablesDay);
    p.send({ t: "start" });
    await settle(60);
    expect(p.closedWith).toBe(4006);
    expect(await inside(p.table, (t) => t.state!.phase)).toBe("waiting");
    expect(await inside(p.table, (t) => t.state!.seats.every((x) => x.kind !== "human"))).toBe(true);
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
