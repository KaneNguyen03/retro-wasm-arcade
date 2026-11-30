import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { CLOCK } from "../src/tables/config";
import { inLobby } from "./connection-helpers";
import { advance, plainDeals, Player, playOut, settle } from "./tables-helpers";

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
  return { post, skew, assign, report };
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
    expect(await l.assign("a", "i1")).toEqual({ table: t, resume: true });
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
  });

  it("refuses an unknown room and an unknown path", async () => {
    const l = lobby();
    expect((await l.post("/assign", { room: "casino", account: "a" })).status).toBe(400);
    expect((await l.post("/nope", {})).status).toBe(404);
  });
});

describe("SV-T-19: the lobby keeps a stable public table", () => {
  it.fails("bug B-SV-8 (https://github.com/KaneNguyen03/retro-wasm-arcade/issues/29): quick join still finds a table dealing for more than 30 minutes with the same players", async () => {
    const p1 = await Player.make();
    await p1.join("/v1/tables/quick", { room: "standard" });
    await plainDeals(p1.table);
    await advance(p1.table, CLOCK.publicFill + 1);
    await inLobby((l) => {
      for (const id of Object.keys(l.rooms?.standard ?? {})) if (id !== p1.table) delete l.rooms.standard[id];
    });
    try {
      await inLobby((l) => {
        l.clockSkew += 30 * 60_000 + 1;
      });
      await playOut(p1.table, [p1]);
      p1.send({ t: "again" });
      await settle(60);
      const e = await inLobby((l) => ({ entry: l.rooms?.standard?.[p1.table], now: Date.now() + l.clockSkew }));
      expect(e.entry).toBeDefined();
      expect(e.now - e.entry.at).toBeLessThan(30 * 60_000);
      const p2 = await Player.make();
      const r = await p2.join("/v1/tables/quick", { room: "standard" });
      expect([r.data.table, r.data.seat]).toEqual([p1.table, -1]);
      expect(r.data.waiting).toBeGreaterThanOrEqual(0);
      const seat = p1.state.you;
      p1.close();
      await settle();
      const r1 = await p1.join("/v1/tables/quick", { room: "standard" });
      expect([r1.data.table, r1.data.seat]).toEqual([p1.table, seat]);
    } finally {
      await inLobby((l) => {
        l.clockSkew = 0;
      });
    }
  });
});
