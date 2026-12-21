import { env } from "cloudflare:test";
import { afterEach, describe, expect, it } from "vitest";
import { TABLE_LIMITS } from "../src/limits/budgets";
import { dayOf } from "../src/shared/time";
import { call, DAY, freshIp, NOW } from "./helpers";
import { drained, snapshot, stubOf } from "./seams";
import { plainDeals, Player, skew, until } from "./tables-helpers";

const L = TABLE_LIMITS;
const open: Player[] = [];

afterEach(() => {
  for (const p of open.splice(0)) p.close();
});

const share = async (key: string, day = dayOf(NOW)) =>
  (await env.DB.prepare("SELECT requests FROM table_hands WHERE account_id = ? AND day = ?").bind(key, day).first<{ requests: number }>())?.requests ?? 0;

const setShare = (key: string, n: number) =>
  env.DB.prepare("INSERT INTO table_hands (account_id, day, hands, requests) VALUES (?, ?, 0, ?) ON CONFLICT(account_id, day) DO UPDATE SET requests = excluded.requests").bind(key, dayOf(NOW), n).run();

async function seatedFrom(ip: string, p?: Player): Promise<Player> {
  p ??= await Player.make();
  open.push(p);
  const r = await call("POST", "/v1/tables/rooms", { key: p.key, body: { room: "beginner" }, now: NOW, ip });
  expect(r.status).toBe(200);
  p.table = r.data.table;
  await p.connect(r.data.ticket);
  await plainDeals(p.table);
  return p;
}

const addressOf = (p: Player) => snapshot(p.table, (v) => `ip:${v.state!.seats.find((x) => x.account === p.id)!.ipKey}`);
const units = (p: Player) => snapshot(p.table, (v) => v.state!.requestUnits ?? 0);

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

describe("each account's and each address's share of the tables' requests", () => {
  it("a join takes requestsPerJoin from both shares, and a socket's messages are taken requestsTakenEvery at a time, before they are counted", async () => {
    const p = await seatedFrom(freshIp());
    const address = await addressOf(p);
    expect([await share(p.id), await share(address)]).toEqual([L.requestsPerJoin, L.requestsPerJoin]);
    await pings(p, 1);
    expect([await share(p.id), await share(address)]).toEqual([7 + 20, 7 + 20]);
    await pings(p, 19);
    expect(await share(p.id)).toBe(27);
    await pings(p, 1);
    expect([await share(p.id), await share(address)]).toEqual([47, 47]);
  });

  it("past its account's share a socket is closed with 4005 and nothing more is taken; with no room for a join the Worker refuses the account's comebacks and joins before any table is asked", async () => {
    const p = await seatedFrom(freshIp());
    await setShare(p.id, L.requestsPerAccountDay - L.requestsPerJoin + 1);
    p.send({ t: "ping" });
    await until(() => p.closedWith !== null, "the close");
    await drained(p.table);
    expect([p.closedWith, p.inbox.some((m) => m.t === "pong")]).toEqual([4005, false]);
    expect(await share(p.id)).toBe(L.requestsPerAccountDay - L.requestsPerJoin + 1);
    const asked = await units(p);
    for (const [path, body] of [
      [`/v1/tables/${p.table}/resume`, {}],
      ["/v1/tables/quick", { room: "beginner" }],
      ["/v1/tables/rooms", { room: "beginner" }],
    ] as const) {
      const r = await call("POST", path, { key: p.key, body, now: NOW });
      expect([path, r.status, r.data.error]).toEqual([path, 429, "daily_hands"]);
    }
    expect(await units(p)).toBe(asked);
    await setShare(p.id, L.requestsPerAccountDay - L.requestsTakenEvery + 1);
    const back = await call("POST", `/v1/tables/${p.table}/resume`, { key: p.key, body: {}, now: NOW });
    expect(back.status).toBe(200);
    await p.connect(back.data.ticket);
    p.send({ t: "ping" });
    await until(() => p.closedWith !== null, "a comeback with room for its join and not for a message");
    expect([p.closedWith, await share(p.id)]).toEqual([4005, L.requestsPerAccountDay - L.requestsTakenEvery + 1 + L.requestsPerJoin]);
    await setShare(p.id, L.requestsPerAccountDay - L.requestsPerJoin);
    expect((await call("POST", `/v1/tables/${p.table}/resume`, { key: p.key, body: {}, now: NOW })).status).toBe(200);
    expect(await share(p.id)).toBe(L.requestsPerAccountDay);
  });

  it("an address's share binds every account from it: past it each socket is closed at its next take, and a new account from it is refused", async () => {
    const ip = freshIp();
    const [a, b] = [await seatedFrom(ip), await seatedFrom(ip)];
    const address = await addressOf(a);
    expect([await addressOf(b), await share(address)]).toEqual([address, 2 * L.requestsPerJoin]);
    await setShare(address, L.requestsPerAddressDay - L.requestsPerJoin + 1);
    a.send({ t: "ping" });
    b.send({ t: "ping" });
    await until(() => a.closedWith !== null && b.closedWith !== null, "both closes");
    expect([a.closedWith, b.closedWith, await share(a.id), await share(b.id)]).toEqual([4005, 4005, 7, 7]);
    const c = await Player.make();
    const r = await call("POST", "/v1/tables/rooms", { key: c.key, body: { room: "beginner" }, now: NOW, ip });
    expect([r.status, r.data.error, await share(c.id)]).toEqual([429, "daily_hands", 0]);
    await seatedFrom(freshIp(), c);
    expect(await share(c.id)).toBe(L.requestsPerJoin);
  });

  it("a socket takes from the shares of the Vietnam day it joined on, whose address key it holds; one that has outlived the clean-up is closed", async () => {
    const p = await seatedFrom(freshIp());
    const address = await addressOf(p);
    const day = dayOf(NOW);
    await skew(p.table, DAY);
    await pings(p, 1);
    expect([await share(p.id, day), await share(address, day), await share(p.id, day + 1), await share(address, day + 1)]).toEqual([27, 27, 0, 0]);
    await pings(p, 19);
    await skew(p.table, DAY);
    p.send({ t: "ping" });
    await until(() => p.closedWith !== null, "the close");
    expect([p.closedWith, await share(p.id, day), await share(p.id, day + 2)]).toEqual([4005, 27, 0]);
  });

  it("a table refuses an admit whose shares have no room, though the Worker let it through, and counts its request", async () => {
    const p = await seatedFrom(freshIp());
    const address = await addressOf(p);
    await setShare(address, L.requestsPerAddressDay - L.requestsPerJoin + 1);
    const ipKey = address.slice(3);
    const asked = await units(p);
    const res = await stubOf(p.table).fetch("https://table/admit", {
      method: "POST",
      body: JSON.stringify({ account: p.id, name: "", kind: "private", room: "standard", table: p.table, code: p.table.slice(2), resumeOnly: true, keyHash: "", ipKey }),
    });
    expect([res.status, await res.json()]).toEqual([429, { error: "daily_hands" }]);
    expect([await units(p), await share(p.id), await share(address)]).toEqual([asked + 1, L.requestsPerJoin, L.requestsPerAddressDay - L.requestsPerJoin + 1]);
  });
});
