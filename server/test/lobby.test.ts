import { env, evictDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { TABLE_JOIN_PATH } from "../src/gen/proto";
import { CLOCK, LOBBY_REFRESH_MS, LOBBY_RETRY_MAX_MS, SEAT_PROMISE_MS, STALE_MS } from "../src/tables/config";
import { alarmOf, evict, inLobby, meterOf } from "./connection-helpers";
import { HOUR, MINUTE } from "./helpers";
import { clock, drained, ioTimeout, patch, snapshot, vars } from "./seams";
import { advance, deal, plainDeals, Player, playOut, skew, until } from "./tables-helpers";

let lobbies = 0;

function lobby() {
  const name = `lobby-unit-${++lobbies}`;
  const l = env.LOBBY.get(env.LOBBY.idFromName(name));
  const post = async (path: string, body: unknown) => {
    const res = await l.fetch(`https://lobby${path}`, { method: "POST", body: JSON.stringify(body) });
    return { status: res.status, data: res.status === 200 ? ((await res.json()) as any) : null };
  };
  const skew = (ms: number) =>
    inLobby((x) => {
      x.clockSkew += ms;
    }, name);
  const assign = async (account: string, ip: string, more: Record<string, unknown> = {}) => (await post("/assign", { room: "beginner", game: "tien_len", account, ip, ...more })).data;
  const report = (table: string, accounts: string[], more: Record<string, unknown> = {}) =>
    post("/report", { table, room: "beginner", kind: "public", game: "tien_len", seats: 4, host: null, accounts, closed: false, ...more });
  const puts = () =>
    inLobby((x) => {
      const written: string[] = (x.written ??= []);
      if (!x.spied) {
        const state = x.ctx;
        x.ctx = new Proxy(state, {
          get: (t, k) => {
            if (k !== "storage") return typeof t[k] === "function" ? t[k].bind(t) : t[k];
            return new Proxy(t.storage, { get: (st, m) => (m === "put" ? (key: string, value: unknown) => (written.push(key), st.put(key, value)) : typeof st[m] === "function" ? st[m].bind(st) : st[m]) });
          },
        });
        x.spied = true;
      }
      return written.splice(0);
    }, name);
  return { post, skew, assign, report, puts, evict: () => evictDurableObject(l) };
}

describe("SV-T-26: the lobby on its own", () => {
  it("new ids, filling, the same-address spread, resume, exclude, expiry and closing", async () => {
    const l = lobby();
    const first = await l.assign("a", "i1");
    expect(first.table).toMatch(/^p-beginner-[A-Za-z0-9_-]{10}$/);
    expect(first.resume).toBe(false);
    expect((await l.assign("a", "i1", { game: "poker" })).table).toMatch(/^h-beginner-/);
    const t = first.table;
    expect((await l.assign("b", "i2")).table).toBe(t);
    const t2 = (await l.assign("c", "i1")).table;
    expect(t2).not.toBe(t);
    await l.report(t, ["a", "b"]);
    await l.report(t2, ["c"]);
    expect(await l.assign("a", "i1")).toEqual({ table: t, resume: true, checked: true });
    expect((await l.assign("a", "i1", { exclude: [t] })).table).not.toBe(t);
    await l.skew(60_001);
    expect([t, t2]).toContain((await l.assign("d", "i1")).table);
    await l.report(t, ["a", "b"], { closed: true });
    expect((await l.assign("e", "i9")).table).toBe(t2);
  });

  it("a promised seat expires: an empty table nobody reported is not offered again", async () => {
    const l = lobby();
    const t5 = (await l.assign("f", "i4")).table;
    await l.skew(30_001);
    expect((await l.assign("g", "i5")).table).not.toBe(t5);
  });

  it("the per-account caps on rooms hosted and tables sat at", async () => {
    const l = lobby();
    for (const id of ["r-ROOMONE1", "r-ROOMTWO2"]) await l.report(id, ["x"], { kind: "private", room: "standard", host: "x" });
    expect((await l.post("/check", { account: "x", creating: true })).data).toEqual({ ok: false, error: "too_many_rooms" });
    expect((await l.post("/check", { account: "x", table: "r-ROOMONE1" })).data).toEqual({ ok: true });
    expect((await l.post("/check", { account: "x" })).data).toEqual({ ok: false, error: "too_many_tables" });
    expect(await l.assign("x", "i7")).toEqual({ error: "too_many_tables" });
  });

  it("a check that holds promises the seat: racing checks count each other, a table counts once, the promises are read again after an eviction, and a promise ends with a release or its time only, never with a report", async () => {
    const l = lobby();
    const at = (c: string) => `bomb_factory:${c.repeat(8)}`;
    const hold = async (account: string, table: string, creating = false) => (await l.post("/check", { account, table, creating, hold: true })).data;
    const seated = (table: string, accounts: string[], more: Record<string, unknown> = {}) => l.report(table, accounts, { kind: "private", room: "standard", host: accounts[0] ?? null, ...more });
    expect(await hold("x", at("A"), true)).toEqual({ ok: true });
    await l.evict();
    expect(await hold("x", at("B"), true)).toEqual({ ok: true });
    await l.evict();
    expect([await hold("x", at("C"), true), await hold("x", at("C"))]).toEqual([{ ok: false, error: "too_many_rooms" }, { ok: false, error: "too_many_tables" }]);
    expect(await hold("x", at("A"))).toEqual({ ok: true });
    expect((await l.post("/check", { account: "x", creating: true })).data).toEqual({ ok: false, error: "too_many_rooms" });
    expect(await l.assign("x", "i1")).toEqual({ error: "too_many_tables" });
    expect((await Promise.all(["D", "E", "F"].map((c) => hold("y", at(c), true)))).map((r) => r.ok).sort()).toEqual([false, true, true]);
    expect((await Promise.all(["D", "E", "F"].map((c) => hold("z", at(c))))).map((r) => r.ok).sort()).toEqual([false, true, true]);

    await seated(at("A"), ["x"]);
    await seated(at("A"), []);
    await seated(at("B"), [], { closed: true });
    expect(await hold("x", at("C"))).toEqual({ ok: false, error: "too_many_tables" });
    expect((await l.post("/release", { account: "y", table: at("B") })).data).toEqual({ ok: true });
    expect(await hold("x", at("C"))).toEqual({ ok: false, error: "too_many_tables" });
    expect((await l.post("/release", { account: "x", table: at("B") })).data).toEqual({ ok: true });
    expect([await hold("x", at("G")), await hold("x", at("H"))]).toEqual([{ ok: true }, { ok: false, error: "too_many_tables" }]);
    await l.skew(SEAT_PROMISE_MS - 10_000);
    expect(await hold("x", at("H"))).toEqual({ ok: false, error: "too_many_tables" });
    await l.skew(10_001);
    expect([await hold("x", at("H")), await hold("x", at("I")), await hold("x", at("J"))]).toEqual([{ ok: true }, { ok: true }, { ok: false, error: "too_many_tables" }]);
  });

  it("a seat report ends no promise made after the sitting it tells of: an account that sits, is admitted again, is reported and leaves cannot take two more tables while its second ticket lives", async () => {
    const l = lobby();
    const at = (c: string) => `bomb_factory:${c.repeat(8)}`;
    const hold = async (table: string) => (await l.post("/check", { account: "x", table, hold: true })).data;
    const seated = (accounts: string[]) => l.report(at("A"), accounts, { kind: "private", room: "standard", host: "h" });
    expect(await hold(at("A"))).toEqual({ ok: true });
    await seated(["h", "x"]);
    await l.skew(SEAT_PROMISE_MS + 1);
    expect(await hold(at("A"))).toEqual({ ok: true });
    await seated(["h", "x"]);
    await seated(["h"]);
    expect([await hold(at("B")), await hold(at("C"))]).toEqual([{ ok: true }, { ok: false, error: "too_many_tables" }]);
    await l.skew(SEAT_PROMISE_MS + 1);
    expect(await hold(at("C"))).toEqual({ ok: true });
  });

  it("a check that holds nothing stores nothing and a card table's report writes what it wrote: the promises' key is written only when a seat is held or given back, and by no report", async () => {
    const l = lobby();
    await l.puts();
    expect((await l.post("/check", { account: "x", table: "r-ROOMONE1", creating: true })).data).toEqual({ ok: true });
    await l.report("r-ROOMONE1", ["x"], { kind: "private", room: "standard", host: "x" });
    await l.report("p-beginner-0123456789", ["x", "y"]);
    await l.assign("z", "i1");
    expect((await l.post("/release", { account: "x", table: "r-ROOMONE1" })).data).toEqual({ ok: true });
    expect(await l.puts()).toEqual(["live", "live", "rooms", "rooms"]);
    expect((await l.post("/check", { account: "q", table: "bomb_factory:AAAAAAAA", hold: true })).data).toEqual({ ok: true });
    expect(await l.puts()).toEqual(["promised"]);
    await l.report("bomb_factory:AAAAAAAA", ["w"], { kind: "private", room: "standard", host: "w" });
    expect(await l.puts()).toEqual(["live"]);
    await l.report("bomb_factory:AAAAAAAA", ["w", "q"], { kind: "private", room: "standard", host: "w" });
    await l.report("bomb_factory:AAAAAAAA", [], { kind: "private", room: "standard", closed: true });
    expect(await l.puts()).toEqual(["live", "live"]);
    expect((await l.post("/release", { account: "q", table: "bomb_factory:AAAAAAAA" })).data).toEqual({ ok: true });
    expect((await l.post("/release", { account: "q", table: "bomb_factory:AAAAAAAA" })).data).toEqual({ ok: true });
    expect(await l.puts()).toEqual(["promised"]);
  });

  it("refuses an unknown room and an unknown path", async () => {
    const l = lobby();
    expect((await l.post("/assign", { room: "casino", account: "a" })).status).toBe(400);
    expect((await l.post("/nope", {})).status).toBe(404);
  });
});

async function clocksTogether(table: string): Promise<(ms: number) => Promise<void>> {
  const table0 = await clock(table, (c) => c.skew);
  const lobby0 = await inLobby((l) => l.clockSkew);
  return async (ms) => {
    await skew(table, ms);
    const moved = (await clock(table, (c) => c.skew)) - table0;
    await inLobby((l) => {
      l.clockSkew = lobby0 + moved;
    });
    await advance(table, 0);
  };
}

async function reportsOf(table: string): Promise<{ accounts: string[]; closed: boolean }[]> {
  const sent: { accounts: string[]; closed: boolean }[] = [];
  await vars(table, (e) => ({
    LOBBY: {
      idFromName: (n: string) => e.LOBBY.idFromName(n),
      get: (id: DurableObjectId) => ({
        fetch: (url: string, init: RequestInit) => {
          if (url.endsWith("/report")) sent.push(JSON.parse(String(init.body)));
          return e.LOBBY.get(id).fetch(url, init);
        },
      }),
    } as any,
  }));
  return sent;
}

async function lobbyAnswering(table: string, answer: (url: string, init: RequestInit) => Promise<Response>): Promise<number[]> {
  const tries: number[] = [];
  await vars(table, (e) => ({
    LOBBY: {
      idFromName: (n: string) => e.LOBBY.idFromName(n),
      get: () => ({
        fetch: (url: string, init: RequestInit) => {
          tries.push(Date.now());
          return answer(url, init);
        },
      }),
    } as any,
  }));
  return tries;
}

async function quietRoom(): Promise<Player> {
  const host = await Player.make();
  await host.join("/v1/tables/rooms", { room: "beginner" });
  await plainDeals(host.table);
  for (const seat of [1, 2, 3]) {
    host.send({ t: "seat", seat, bot: -1 });
    await until(async () => (await snapshot(host.table, (v) => v.state!.seats[seat].kind)) === "empty", `seat ${seat} empty`);
    await drained(host.table);
    await skew(host.table, 2_500);
  }
  expect((await host.latest()).seats.map((x: { kind: string }) => x.kind)).toEqual(["human", "empty", "empty", "empty"]);
  return host;
}

const now = (table: string) => snapshot(table, (v) => v.now);

const seated = (st: any): string[] => (st?.seats ?? []).flatMap((x: any) => [x.kind === "human" ? x.account : null, x.next?.account ?? null]).filter(Boolean);

async function guestHere(table: string): Promise<void> {
  await until(async () => (await snapshot(table, (v) => v.state!.seats[1].offlineSince)) === null, "the guest connected");
  await drained(table);
}

async function alarmAt(table: string): Promise<number | null> {
  const at = await alarmOf(table);
  return at === null ? null : at + (await clock(table, (c) => c.skew));
}

async function writesDuring(table: string, f: () => Promise<void>): Promise<number> {
  const before = (await meterOf(table)).written;
  await f();
  await drained(table);
  return (await meterOf(table)).written - before;
}

async function alarmsUntil(table: string, end: number): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const at = await alarmAt(table);
    if (at === null || at > end) return;
    await advance(table, Math.max(0, at - (await now(table))) + 1);
  }
  throw new Error("alarms without end");
}

describe("SV-T-19: the lobby keeps a stable public table", () => {
  it("bug B-SV-8 (https://github.com/KaneNguyen03/retro-wasm-arcade/issues/29): after more than 30 minutes of hands with the same player, quick join still finds the table and the cap of two tables still counts it", async () => {
    expect(LOBBY_REFRESH_MS + 5 * MINUTE).toBeLessThanOrEqual(STALE_MS);
    const p1 = await Player.make();
    await p1.join("/v1/tables/quick", { room: "standard" });
    await plainDeals(p1.table);
    await advance(p1.table, CLOCK.publicFill + 1);
    await inLobby((l) => {
      for (const id of Object.keys(l.rooms?.standard ?? {})) if (id !== p1.table) delete l.rooms.standard[id];
    });
    const lobby0 = await inLobby((l) => l.clockSkew);
    const extra: Player[] = [];
    try {
      const wait = await clocksTogether(p1.table);
      const start = await now(p1.table);
      for (let i = 0; i < 4; i++) {
        await wait(8 * MINUTE);
        await playOut(p1.table, [p1]);
        await deal(p1, { t: "again" });
      }
      await wait(0);
      expect((await now(p1.table)) - start).toBeGreaterThan(31 * MINUTE);
      const e = await inLobby((l) => ({ entry: l.rooms?.standard?.[p1.table], live: l.live?.[p1.table], now: Date.now() + l.clockSkew }));
      expect(e.entry).toBeDefined();
      expect(e.now - e.entry.at).toBeLessThan(STALE_MS);
      expect(e.now - e.live.at).toBeLessThan(STALE_MS);
      const room = new Player(p1.id, p1.key);
      extra.push(room);
      expect((await room.join("/v1/tables/rooms", { room: "beginner" })).status).toBe(200);
      const third = await new Player(p1.id, p1.key).join("/v1/tables/quick", { room: "masters" });
      expect([third.status, third.data.error]).toEqual([409, "too_many_tables"]);
      const p2 = await Player.make();
      extra.push(p2);
      const r = await p2.join("/v1/tables/quick", { room: "standard" });
      expect([r.data.table, r.data.seat]).toEqual([p1.table, -1]);
      expect(r.data.waiting).toBeGreaterThanOrEqual(0);
      const seat = p1.state.you;
      p1.close();
      await until(async () => (await snapshot(p1.table, (v) => v.state!.seats[seat].offlineSince)) !== null, "p1 offline");
      const r1 = await p1.join("/v1/tables/quick", { room: "standard" });
      expect([r1.data.table, r1.data.seat]).toEqual([p1.table, seat]);
    } finally {
      for (const p of [p1, ...extra]) p.close();
      await inLobby((l) => {
        l.clockSkew = lobby0;
      });
    }
  });
});

describe("the table tells the lobby again while anyone sits there (#29)", () => {
  it("a quiet room wakes on its own alarm to tell the lobby again, LOBBY_REFRESH_MS after it last did: two writes after a hibernation, the time of the report and the next alarm", async () => {
    const host = await quietRoom();
    const t0 = await now(host.table);
    await alarmsUntil(host.table, t0 + LOBBY_REFRESH_MS - MINUTE);
    await evict(host.table);
    const sent = await reportsOf(host.table);
    const written = await writesDuring(host.table, () => alarmsUntil(host.table, t0 + LOBBY_REFRESH_MS));
    expect(sent).toEqual([expect.objectContaining({ accounts: [host.id], closed: false })]);
    expect(written).toBe(2);
    expect(await snapshot(host.table, async (v) => (await v.stored()).state.alarmAt)).toBe(await alarmOf(host.table));
    const s = await snapshot(host.table, (v) => v.state!);
    expect(await alarmAt(host.table)).toBe(Math.min(s.since + CLOCK.lonely + 1, s.reportedAt! + LOBBY_REFRESH_MS));
    host.close();
  });

  it("keeps the time of a refresh through a hibernation that comes before any other save: the woken room does not tell the lobby again, nor sets a 0.5 s alarm", async () => {
    const host = await quietRoom();
    const first = await reportsOf(host.table);
    await alarmsUntil(host.table, (await now(host.table)) + LOBBY_REFRESH_MS);
    expect(first).toHaveLength(1);
    for (const on of [false, true]) {
      await evict(host.table);
      const sent = await reportsOf(host.table);
      host.send({ t: "funcfg", on });
      await until(async () => (await snapshot(host.table, (v) => v.state!.funOff)) === !on, "the change after the hibernation");
      await drained(host.table);
      expect(sent).toEqual([]);
      expect((await alarmAt(host.table))! - (await now(host.table))).toBeGreaterThan(MINUTE);
      await skew(host.table, 2_500);
    }
    host.close();
  });

  it("stops once the room is empty, even while it waits to close, and leaves no alarm once it closed", async () => {
    const host = await quietRoom();
    const sent = await reportsOf(host.table);
    host.send({ t: "leave" });
    await until(async () => sent.length === 1 && host.closedWith !== null, "the report of the empty room and the socket closed");
    await drained(host.table);
    expect(sent[0]).toMatchObject({ accounts: [], closed: false });
    const bills = { failing: true };
    await vars(host.table, (e) => ({
      DB: new Proxy(e.DB, {
        get: (db, prop) => {
          if (prop === "batch" && bills.failing) return () => Promise.reject(new Error("D1_ERROR: simulated"));
          const value = Reflect.get(db, prop, db);
          return typeof value === "function" ? value.bind(db) : value;
        },
      }),
    }));
    const end = (await now(host.table)) + LOBBY_REFRESH_MS + MINUTE;
    const written = await writesDuring(host.table, () => alarmsUntil(host.table, end));
    expect(await snapshot(host.table, (v) => [v.state?.phase, v.state?.closeTries])).toEqual(["waiting", 1]);
    expect(written).toBe(3);
    expect(sent).toHaveLength(1);
    bills.failing = false;
    await alarmsUntil(host.table, Infinity);
    expect(sent.slice(1)).toEqual([expect.objectContaining({ accounts: [], closed: true })]);
    expect(await snapshot(host.table, (v) => v.state)).toBeNull();
    expect(await alarmOf(host.table)).toBeNull();
  });

  it.each([
    ["down", () => Promise.reject(new Error("lobby down"))],
    ["busy", () => Promise.resolve(new Response("overloaded", { status: 503 }))],
    ["silent", () => new Promise<Response>(() => {})],
  ] as const)("a lobby that is %s: the table tries again 30 s later, not sooner, and still deals; the next try tells the lobby", async (_, answer) => {
    const host = await quietRoom();
    const tries = await lobbyAnswering(host.table, answer);
    await ioTimeout(host.table, 200);
    await alarmsUntil(host.table, (await now(host.table)) + LOBBY_REFRESH_MS);
    expect(tries).toHaveLength(1);
    const wait = (await alarmAt(host.table))! - (await now(host.table));
    expect(wait).toBeGreaterThan(20_000);
    expect(wait).toBeLessThanOrEqual(30_000);
    await ioTimeout(host.table, 5_000);
    host.send({ t: "seat", seat: 1, bot: 0 });
    await until(async () => (await snapshot(host.table, (v) => v.state!.seats[1].kind)) === "bot", "the bot seated");
    await drained(host.table);
    await skew(host.table, 2_500);
    host.send({ t: "start" });
    await until(async () => (await snapshot(host.table, (v) => v.state!.phase)) === "playing", "the deal");
    expect(tries).toHaveLength(1);
    await vars(host.table, { LOBBY: env.LOBBY });
    const before = await inLobby((l) => Date.now() + l.clockSkew);
    await alarmsUntil(host.table, (await now(host.table)) + MINUTE);
    const live = await inLobby((l) => l.live?.[host.table]);
    expect(live.accounts).toEqual([host.id]);
    expect(live.at).toBeGreaterThanOrEqual(before);
    host.close();
  });

  it("while a change of seats fails to reach the lobby, an alarm tries it once, as any other event does", async () => {
    const host = await quietRoom();
    const tries = await lobbyAnswering(host.table, () => Promise.reject(new Error("lobby down")));
    const guest = await Player.make();
    expect((await guest.join(TABLE_JOIN_PATH, { code: host.state.code })).status).toBe(200);
    await guestHere(host.table);
    const n = tries.length;
    expect(n).toBeGreaterThan(0);
    await advance(host.table, 0);
    expect(tries).toHaveLength(n + 1);
    host.close();
    guest.close();
  });

  it("a change of seats the lobby missed, with a refresh overdue: no early send and no 0.5 s alarm; the next alarm sends both in one report, after its save", async () => {
    const host = await quietRoom();
    const t0 = await now(host.table);
    await alarmsUntil(host.table, t0 + LOBBY_REFRESH_MS - MINUTE);
    await evict(host.table);
    await skew(host.table, t0 + LOBBY_REFRESH_MS + 1_000 - (await now(host.table)));
    const tries = await lobbyAnswering(host.table, () => Promise.reject(new Error("lobby down")));
    const guest = await Player.make();
    expect((await guest.join(TABLE_JOIN_PATH, { code: host.state.code })).status).toBe(200);
    await guestHere(host.table);
    expect(tries).toHaveLength(2);
    const next = (await alarmAt(host.table))! - (await now(host.table));
    expect(next).toBeGreaterThan(10_000);
    await vars(host.table, { LOBBY: env.LOBBY });
    const sent = await reportsOf(host.table);
    await alarmsUntil(host.table, (await now(host.table)) + next);
    expect(sent).toEqual([expect.objectContaining({ accounts: [host.id, guest.id], closed: false })]);
    expect(await snapshot(host.table, async (v) => (await v.stored()).state.reported)).toBe(await snapshot(host.table, (v) => v.state!.reported));
    expect((await inLobby((l) => l.live?.[host.table])).accounts).toEqual([host.id, guest.id]);
    host.close();
    guest.close();
  });

  it("never tells the lobby of seats its storage does not hold: a change the lobby took without its answer coming back, then the seats as before, goes out after the save", async () => {
    const host = await quietRoom();
    const t0 = await now(host.table);
    await alarmsUntil(host.table, t0 + LOBBY_REFRESH_MS - MINUTE);
    await skew(host.table, t0 + LOBBY_REFRESH_MS + 1_000 - (await now(host.table)));
    const log: { sent: string[]; stored: string[] }[] = [];
    let answers = false;
    await lobbyAnswering(host.table, async (url, init) => {
      const stored = await snapshot(host.table, async (v) => (await v.stored()).state);
      log.push({ sent: JSON.parse(String(init.body)).accounts, stored: seated(stored) });
      const res = await env.LOBBY.get(env.LOBBY.idFromName("lobby")).fetch(url, init);
      if (!answers) throw new Error("the answer was lost");
      return res;
    });
    const guest = await Player.make();
    expect((await guest.join(TABLE_JOIN_PATH, { code: host.state.code })).status).toBe(200);
    await guestHere(host.table);
    await skew(host.table, 2 * MINUTE);
    answers = true;
    guest.send({ t: "leave" });
    await until(async () => (await snapshot(host.table, (v) => v.state!.seats[1].kind)) === "empty", "the guest gone");
    await drained(host.table);
    expect(log.map((x) => x.sent)).toEqual([[host.id, guest.id], [host.id, guest.id], [host.id]]);
    for (const x of log) expect(x.sent).toEqual(x.stored);
    expect((await inLobby((l) => l.live?.[host.table])).accounts).toEqual([host.id]);
    host.close();
    guest.close();
  });

  it("a refresh that goes out after the save and fails is tried again after its back-off, not at the alarm already chosen", async () => {
    const host = await quietRoom();
    const t0 = await now(host.table);
    await alarmsUntil(host.table, t0 + LOBBY_REFRESH_MS - MINUTE);
    await skew(host.table, t0 + LOBBY_REFRESH_MS + 1_000 - (await now(host.table)));
    await lobbyAnswering(host.table, async (url, init) => {
      await env.LOBBY.get(env.LOBBY.idFromName("lobby")).fetch(url, init);
      throw new Error("the answer was lost");
    });
    const guest = await Player.make();
    expect((await guest.join(TABLE_JOIN_PATH, { code: host.state.code })).status).toBe(200);
    await guestHere(host.table);
    guest.close();
    await until(async () => (await snapshot(host.table, (v) => v.state!.seats[1].offlineSince)) !== null, "the guest offline");
    await drained(host.table);
    const held = (await snapshot(host.table, (v) => v.state!.seats[1].offlineSince!)) + CLOCK.seatHold + 1;
    await evict(host.table);
    await patch(
      host.table,
      (st) => {
        delete st.lobbyRetry;
      },
      true,
    );
    let up = false;
    const tries = await lobbyAnswering(host.table, (url, init) => (up ? env.LOBBY.get(env.LOBBY.idFromName("lobby")).fetch(url, init) : Promise.reject(new Error("lobby down"))));
    await alarmsUntil(host.table, held);
    expect(await snapshot(host.table, (v) => v.state!.seats[1].kind)).toBe("empty");
    const n = tries.length;
    expect(n).toBeGreaterThan(0);
    const wait = (await alarmAt(host.table))! - (await now(host.table));
    expect(wait).toBeGreaterThan(20_000);
    expect(wait).toBeLessThanOrEqual(LOBBY_RETRY_MAX_MS);
    up = true;
    await advance(host.table, wait);
    expect(tries).toHaveLength(n + 1);
    expect((await inLobby((l) => l.live?.[host.table])).accounts).toEqual([host.id]);
    host.close();
  });

  it("a lobby that stays down, with the table asleep between tries: 30 s, then 1, 2 and 4 minutes apart, then every LOBBY_RETRY_MAX_MS; once it answers, 30 s again", async () => {
    const host = await quietRoom();
    await patch(
      host.table,
      (st) => {
        st.since += HOUR;
      },
      true,
    );
    let up = false;
    let tries = 0;
    const lobby = (url: string, init: RequestInit) => {
      tries += 1;
      return up ? env.LOBBY.get(env.LOBBY.idFromName("lobby")).fetch(url, init) : Promise.reject(new Error("lobby down"));
    };
    const asleep = async () => {
      await evict(host.table);
      await lobbyAnswering(host.table, lobby);
    };
    await lobbyAnswering(host.table, lobby);
    const nextIn = async () => (await alarmAt(host.table))! - (await now(host.table));
    const waitIs = async (ms: number) => {
      const wait = await nextIn();
      expect(wait).toBeLessThanOrEqual(ms);
      expect(wait).toBeGreaterThan(ms - 5_000);
    };
    await alarmsUntil(host.table, (await now(host.table)) + LOBBY_REFRESH_MS);
    for (const ms of [30_000, 60_000, 120_000, 240_000, LOBBY_RETRY_MAX_MS, LOBBY_RETRY_MAX_MS]) {
      await waitIs(ms);
      await asleep();
      await advance(host.table, await nextIn());
    }
    expect(tries).toBe(7);
    up = true;
    await asleep();
    await advance(host.table, await nextIn());
    expect(tries).toBe(8);
    await waitIs(LOBBY_REFRESH_MS);
    up = false;
    await asleep();
    await advance(host.table, await nextIn());
    expect(tries).toBe(9);
    await waitIs(30_000);
    host.close();
  });

  it("comes at least five minutes before the lobby forgets: room for a late alarm and for two tries again at the longest wait", () => {
    expect(STALE_MS - LOBBY_REFRESH_MS).toBeGreaterThanOrEqual(5 * MINUTE);
    expect(STALE_MS - LOBBY_REFRESH_MS).toBeGreaterThanOrEqual(2 * LOBBY_RETRY_MAX_MS);
  });
});
