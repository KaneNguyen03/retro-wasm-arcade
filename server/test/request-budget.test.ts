import { env } from "cloudflare:test";
import { afterEach, describe, expect, it } from "vitest";
import { TABLE_JOIN_PATH, TABLE_RESUME_PATH } from "../src/gen/proto";
import { CLOCK, SOCKET_LIMITS } from "../src/tables/config";
import { TABLE_LIMITS } from "../src/limits/budgets";
import { dayOf, utcDayOf } from "../src/shared/time";
import { drop, evict, handsOn, resumeCall, setTableRequests, tableRequests } from "./connection-helpers";
import { handle } from "../src/index";
import { call, freshIp, NOW } from "./helpers";
import { drained, patch, snapshot } from "./seams";
import { advance, deal, plainDeals, Player, privateRoom, skew, until } from "./tables-helpers";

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

function countingLobby(paths: string[]): typeof env.LOBBY {
  const bound = (target: object, prop: string | symbol) => {
    const value = Reflect.get(target, prop, target);
    return typeof value === "function" ? value.bind(target) : value;
  };
  return new Proxy(env.LOBBY, {
    get: (ns, prop) =>
      prop === "get"
        ? (id: DurableObjectId) =>
            new Proxy(ns.get(id), {
              get: (stub, p) =>
                p === "fetch"
                  ? (input: string, init?: RequestInit) => {
                      paths.push(new URL(input).pathname);
                      return stub.fetch(input, init);
                    }
                  : bound(stub, p),
            })
        : bound(ns, prop),
  });
}

async function halfOpen(p: Player): Promise<{ ws: WebSocket; closedWith: () => number; pongs: () => number }> {
  const back = await resumeCall(p);
  const res = await handle(new Request(`http://api.test/v1/tables/${p.table}/socket?ticket=${back.data.ticket}`, { headers: { upgrade: "websocket", "cf-connecting-ip": freshIp() } }), env, NOW);
  const ws = res.webSocket!;
  ws.accept({ allowHalfOpen: true });
  let code = 0;
  let pongs = 0;
  ws.addEventListener("close", (e) => {
    code = e.code;
  });
  ws.addEventListener("message", (e) => {
    if (String(e.data).includes('"pong"')) pongs += 1;
  });
  return { ws, closedWith: () => code, pongs: () => pongs };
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
    expect(await counted(q.table)).toBe(4 * UNIT);
    await drop(host);
    await zeroed(host.table);
    expect((await host.join(TABLE_RESUME_PATH, { table: host.table })).status).toBe(200);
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

  it("a socket that closes while another is open at the table hands its messages to it, so an eviction loses none", async () => {
    const [host, guest] = await privateRoom(1);
    open.push(host, guest);
    const day = await tableDay(host.table);
    await pings(guest, 30);
    await drop(guest);
    await evict(host.table);
    await patch(host.table, (st) => {
      st.requestUnits = TABLE_LIMITS.requestsBilledEvery * UNIT - 31;
    });
    await pings(host, 1);
    await until(async () => (await tableRequests(day)) > 0, "the bill");
    expect(await tableRequests(day)).toBe(TABLE_LIMITS.requestsBilledEvery);
  });
});

describe("what is spent before a table is asked", () => {
  it("messages from a peer that never answers the server's close still bill", async () => {
    const p = await room();
    const day = await tableDay(p.table);
    const { ws, closedWith, pongs } = await halfOpen(p);
    for (let i = 0; i < 9; i++) ws.send(JSON.stringify({ t: "ping" }));
    await until(() => pongs() === 9, "9 pongs");
    ws.send("x".repeat(SOCKET_LIMITS.maxBytes + 1));
    await until(() => closedWith() !== 0, "the close");
    await drained(p.table);
    expect(closedWith()).toBe(4009);
    await patch(p.table, (st) => {
      st.requestUnits = TABLE_LIMITS.requestsBilledEvery * UNIT - 10 - UNIT;
    });
    expect((await resumeCall(p)).status).toBe(200);
    expect(await tableRequests(day)).toBe(TABLE_LIMITS.requestsBilledEvery);
    ws.close();
  });

  it("messages from a peer that never answers still bill after its table has closed, and so does what it carries when it finally goes", async () => {
    const p = await room();
    const day = await tableDay(p.table);
    const { ws } = await halfOpen(p);
    ws.send(JSON.stringify({ t: "leave" }));
    await until(async () => !(await snapshot(p.table, (v) => v.state?.seats.some((x) => x.kind === "human") ?? false)), "the seat given up");
    await advance(p.table, CLOCK.idleClose + 1);
    await until(async () => (await snapshot(p.table, (v) => v.state)) === null, "the table closed");
    const before = await tableRequests(day);
    for (let i = 0; i < TABLE_LIMITS.requestsBilledEvery * UNIT; i++) ws.send("{}");
    await until(async () => (await tableRequests(day)) > before, "the bill");
    expect(await tableRequests(day)).toBe(before + TABLE_LIMITS.requestsBilledEvery);
    for (let i = 0; i < (TABLE_LIMITS.requestsBilledEvery - 1) * UNIT; i++) ws.send("{}");
    ws.close();
    await until(async () => (await tableRequests(day)) > before + TABLE_LIMITS.requestsBilledEvery, "the departing socket's bill");
    expect(await tableRequests(day)).toBe(before + 2 * TABLE_LIMITS.requestsBilledEvery - 1);
  });

  it("a quick join asks the lobby once, and an account already at two tables is refused at that one call", async () => {
    const paths: string[] = [];
    const lobby = countingLobby(paths);
    const p = await Player.make();
    for (let i = 0; i < 2; i++) expect((await call("POST", "/v1/tables/rooms", { key: p.key, body: { room: "beginner" }, now: NOW })).status).toBe(200);
    const refused = await call("POST", "/v1/tables/quick", { key: p.key, body: { room: "standard" }, now: NOW, env: { LOBBY: lobby } });
    expect([refused.status, refused.data.error, paths]).toEqual([409, "too_many_tables", ["/assign"]]);
    paths.length = 0;
    const q = await Player.make();
    expect((await call("POST", "/v1/tables/quick", { key: q.key, body: { room: "standard" }, now: NOW, env: { LOBBY: lobby } })).status).toBe(200);
    expect(paths).toEqual(["/assign"]);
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
      [TABLE_JOIN_PATH, { code }],
    ] as const) {
      const r = await call("POST", path, { key: q.key, body, now: NOW });
      expect([path, r.status, r.data.error]).toEqual([path, 429, "tables_full"]);
    }
    expect((await call("POST", TABLE_JOIN_PATH, { key: host.key, body: { code }, now: NOW })).status).toBe(200);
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
    const back = await call("POST", TABLE_RESUME_PATH, { key: host.key, body: { table: host.table }, now: NOW, env: poc });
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

  it("a deal whose own bill reaches the request stop deals nothing and charges no player a hand", async () => {
    const p = await room();
    const [day, vnDay] = await snapshot(p.table, (v) => [utcDayOf(v.now), dayOf(v.now)]);
    await setTableRequests(day, TABLE_LIMITS.requestsStopDay - 1);
    await patch(p.table, (st) => {
      st.requestUnits = UNIT;
    });
    await deal(p, { t: "start" });
    expect(p.closedWith).toBe(4006);
    expect(await tableRequests(day)).toBeGreaterThanOrEqual(TABLE_LIMITS.requestsStopDay);
    expect((await handsOn(vnDay)).get(p.id)).toBeUndefined();
    expect(await snapshot(p.table, (v) => v.state!.hands)).toBe(0);
  });
});
