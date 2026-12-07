import { env } from "cloudflare:test";
import { afterEach, describe, expect, it } from "vitest";
import { TABLE_LIMITS } from "../src/tables/config";
import { utcDayOf } from "../src/time";
import { drop, evict, resumeCall, setTableRequests, tableRequests } from "./connection-helpers";
import { call, NOW } from "./helpers";
import { drained, patch, snapshot } from "./seams";
import { advance, deal, plainDeals, Player, settle, skew, until } from "./tables-helpers";

const UNIT = TABLE_LIMITS.messagesPerRequest;
const open: Player[] = [];

afterEach(async () => {
  for (const p of open.splice(0)) p.close();
  await env.DB.prepare("DELETE FROM table_writes").run();
});

async function seated(path: string, body: unknown): Promise<Player> {
  const p = await Player.make();
  open.push(p);
  expect((await p.join(path, body)).status).toBe(200);
  await plainDeals(p.table);
  return p;
}

const room = () => seated("/v1/tables/rooms", { room: "beginner" });
const counted = (table: string) => snapshot(table, (v) => v.state!.requestUnits ?? 0);
const tableDay = (table: string) => snapshot(table, (v) => utcDayOf(v.now));

async function zeroed(table: string): Promise<void> {
  await patch(
    table,
    (st) => {
      st.requestUnits = 0;
    },
    true,
  );
}

async function pings(p: Player, n: number): Promise<void> {
  const pongs = () => p.inbox.filter((m) => m.t === "pong").length;
  for (let sent = 0; sent < n; ) {
    const k = Math.min(10, n - sent);
    const want = pongs() + k;
    for (let i = 0; i < k; i++) p.send({ t: "ping" });
    sent += k;
    await until(() => pongs() >= want, `${want} pongs`);
    await skew(p.table, 10_000);
  }
}

describe("what a table counts", () => {
  it("a new room, a quick join, a comeback and an alarm each count the requests they cost", async () => {
    const host = await room();
    expect(await counted(host.table)).toBe(4 * UNIT);
    const q = await seated("/v1/tables/quick", { room: "beginner" });
    expect(await counted(q.table)).toBe(5 * UNIT);
    await drop(host);
    await zeroed(host.table);
    expect((await host.join(`/v1/tables/${host.table}/resume`)).status).toBe(200);
    expect(await counted(host.table)).toBe(2 * UNIT);
    await zeroed(host.table);
    await advance(host.table, 1_000);
    expect(await counted(host.table)).toBe(UNIT);
  });

  it("a socket's messages are kept with the socket, so an eviction loses none; enough of them bill on their own, and the bill is saved", async () => {
    const p = await room();
    const day = await tableDay(p.table);
    await zeroed(p.table);
    await pings(p, 200);
    await evict(p.table);
    await pings(p, 199);
    await patch(
      p.table,
      (st) => {
        st.requestUnits = TABLE_LIMITS.requestsBilledEvery * UNIT - 401;
      },
      true,
    );
    await pings(p, 1);
    expect(await tableRequests(day)).toBe(0);
    await pings(p, 1);
    await until(async () => (await tableRequests(day)) > 0, "the bill");
    expect(await tableRequests(day)).toBe(TABLE_LIMITS.requestsBilledEvery);
    await drained(p.table);
    await evict(p.table);
    expect(await counted(p.table)).toBe(0);
    await patch(p.table, (st) => {
      st.requestUnits = TABLE_LIMITS.requestsBilledEvery * UNIT - 2;
    });
    await pings(p, 1);
    expect(await tableRequests(day)).toBe(TABLE_LIMITS.requestsBilledEvery);
  });

  it("a socket that closes hands its messages to the table, which keeps them through an eviction", async () => {
    const p = await room();
    await zeroed(p.table);
    await pings(p, 30);
    await drop(p);
    expect(await counted(p.table)).toBe(30);
    await evict(p.table);
    expect(await counted(p.table)).toBe(30);
  });

  it("a socket replaced by another hands its messages to it, so an eviction loses none", async () => {
    const p = await room();
    const day = await tableDay(p.table);
    await zeroed(p.table);
    await pings(p, 30);
    expect((await p.join(`/v1/tables/${p.table}/resume`)).status).toBe(200);
    await settle(60);
    await drained(p.table);
    await evict(p.table);
    await patch(p.table, (st) => {
      st.requestUnits = TABLE_LIMITS.requestsBilledEvery * UNIT - 31;
    });
    await pings(p, 1);
    await until(async () => (await tableRequests(day)) > 0, "the bill");
    expect(await tableRequests(day)).toBe(TABLE_LIMITS.requestsBilledEvery);
  });
});

describe("the request line and the stop", () => {
  it("past the line the Worker seats nobody new; a comeback to a seat still held goes on until the stop", async () => {
    const host = await room();
    const code = await snapshot(host.table, (v) => v.state!.code);
    const day = utcDayOf(NOW);
    await setTableRequests(day, TABLE_LIMITS.requestsAllTablesDay);
    const q = await Player.make();
    for (const [path, body] of [
      ["/v1/tables/quick", { room: "beginner" }],
      ["/v1/tables/rooms", { room: "beginner" }],
      [`/v1/tables/rooms/${code}`, {}],
    ] as const) {
      const r = await call("POST", path, { key: q.key, body, now: NOW });
      expect([path, r.status, r.data.error]).toEqual([path, 429, "tables_full"]);
    }
    expect((await call("POST", `/v1/tables/rooms/${code}`, { key: host.key, body: {}, now: NOW })).status).toBe(200);
    expect((await resumeCall(host)).status).toBe(200);
    await setTableRequests(day, TABLE_LIMITS.requestsAllTablesDay - 1);
    expect((await call("POST", "/v1/tables/rooms", { key: q.key, body: { room: "beginner" }, now: NOW })).status).toBe(200);
    await setTableRequests(day, TABLE_LIMITS.requestsStopDay);
    const back = await resumeCall(host);
    expect([back.status, back.data.error]).toEqual([429, "tables_full"]);
  });

  it("the Worker reads a deployment's own request lines (the PoC's vars)", async () => {
    const poc = { TABLE_REQUESTS_DAY: "2500", TABLE_REQUESTS_STOP_DAY: "3000" };
    const host = await room();
    await setTableRequests(utcDayOf(NOW), 2_500);
    const q = await Player.make();
    const refused = await call("POST", "/v1/tables/rooms", { key: q.key, body: { room: "beginner" }, now: NOW, env: poc });
    expect([refused.status, refused.data.error]).toEqual([429, "tables_full"]);
    expect((await call("POST", "/v1/tables/rooms", { key: q.key, body: { room: "beginner" }, now: NOW })).status).toBe(200);
    await setTableRequests(utcDayOf(NOW), 3_000);
    const back = await call("POST", `/v1/tables/${host.table}/resume`, { key: host.key, body: {}, now: NOW, env: poc });
    expect([back.status, back.data.error]).toEqual([429, "tables_full"]);
  });

  it("past the line a table already playing deals on", async () => {
    const p = await room();
    await setTableRequests(await tableDay(p.table), TABLE_LIMITS.requestsAllTablesDay + 5_000);
    await deal(p, { t: "start" });
    expect(p.closedWith).toBeNull();
    expect(await snapshot(p.table, (v) => v.state!.phase)).toBe("playing");
  });

  it("a table whose bill finds the request stop ends its hand, closes every socket with 4006 and keeps the stop", async () => {
    const p = await room();
    await deal(p, { t: "start" });
    const day = await tableDay(p.table);
    await setTableRequests(day, TABLE_LIMITS.requestsStopDay - 1);
    await patch(p.table, (st) => {
      st.requestUnits = TABLE_LIMITS.requestsBilledEvery * UNIT - 1;
    });
    p.send({ t: "ping" });
    await until(() => p.closedWith !== null, "the close");
    expect(p.closedWith).toBe(4006);
    expect(await snapshot(p.table, (v) => [v.state!.stop, v.state!.phase, v.state!.hand?.result?.aborted])).toEqual([day, "results", "tables_full"]);
  });
});
