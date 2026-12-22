import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { TABLE_JOIN_PATH } from "../src/gen/proto";
import { handle } from "../src/index";
import { CLOCK } from "../src/tables/config";
import { TABLE_LIMITS } from "../src/limits/budgets";
import { CHECK } from "../src/tables/rules";
import { dayOf, utcDayOf } from "../src/shared/time";
import { againAll, drop, freeze, joinCode, movesOf, resume, resumeCall, seatOf, setHands, setTableWrites, solo, start, untilTurn, writes } from "./connection-helpers";
import { call, freshIp } from "./helpers";
import { clock, seeds, snapshot } from "./seams";
import { advance, NOW, plainDeals, Player, playOut, privateRoom, refusal, settle, skew, stubOf } from "./tables-helpers";

const turnClock = (table: string) => snapshot(table, (v) => ({ since: v.state!.hand!.turnSince, now: v.now }));

async function offline(p: Player): Promise<boolean> {
  for (let i = 0; i < 40; i++) {
    if ((await snapshot(p.table, (v) => v.state?.seats.find((x) => x.kind === "human" && x.account === p.id)?.offlineSince ?? null)) !== null) return true;
    await settle(25);
  }
  return false;
}

async function beginnerRoom(): Promise<Player> {
  const host = await Player.make();
  await host.join("/v1/tables/rooms", { room: "beginner" });
  await plainDeals(host.table);
  await freeze(host.table);
  return host;
}

describe("SV-C-03: daily caps never block the hand a player is in", () => {
  it("a player at the account cap or the all-tables cap resumes by table id and by room code; a new room is still refused", async () => {
    const p = await Player.make();
    await solo(p, "beginner");
    await freeze(p.table);
    const code = p.state.code;
    const seat = p.state.you;
    const day = dayOf(NOW);
    const other = await Player.make();
    const back = async () => {
      const r = await resumeCall(p);
      if (r.status === 200) await p.connect(r.data.ticket);
      return r;
    };
    const check = async () => {
      const s = await p.latest();
      expect(s.phase).toBe("playing");
      expect(s.hand.n).toBe(1);
      expect(s.you).toBe(seat);
      expect(s.seats[seat].connected).toBe(true);
    };
    try {
      await setHands(p.id, day, 150);
      await drop(p);
      const r1 = await back();
      expect([r1.status, r1.data.seat]).toEqual([200, seat]);
      await check();
      await setHands(p.id, day, 0);
      await setTableWrites(utcDayOf(NOW), TABLE_LIMITS.writesAllTablesDay);
      await drop(p);
      const r2 = await back();
      expect([r2.status, r2.data.seat]).toEqual([200, seat]);
      await check();
      const r2b = await joinCode(p.key, code);
      expect([r2b.status, r2b.data.seat]).toEqual([200, seat]);
      await check();
      const r3 = await call("POST", "/v1/tables/rooms", { key: p.key, body: { room: "beginner" }, now: NOW });
      expect([r3.status, r3.data.error]).toEqual([429, "tables_full"]);
      const r4 = await joinCode(other.key, code);
      expect([r4.status, r4.data.error]).toEqual([429, "tables_full"]);
      await setTableWrites(utcDayOf(NOW), 0);
      await setHands(other.id, day, 150);
      const r5 = await joinCode(other.key, code);
      expect([r5.status, r5.data.error]).toEqual([429, "daily_hands"]);
    } finally {
      await env.DB.prepare("DELETE FROM table_hands WHERE account_id IN (?, ?)").bind(p.id, other.id).run();
      await env.DB.prepare("DELETE FROM table_writes").run();
    }
  });
});

describe("turns across a reconnect", () => {
  it("SV-C-08: back on your own turn before the stand-in: the full turn, and no move made for you", async () => {
    const [a, b] = await privateRoom(1);
    await start(a);
    const s = await untilTurn(a.table, a, 1, [a]);
    const ply = s.hand.ply;
    const { since, now } = await turnClock(a.table);
    await drop(b);
    await skew(a.table, since + 1_000 - now);
    expect((await resume(b)).status).toBe(200);
    await advance(a.table, 1_000);
    const sB = await b.latest();
    expect((await movesOf(a.table)).length).toBe(ply);
    expect(sB.hand.turn).toBe(1);
    expect(sB.hand.turnTotal).toBe(CLOCK.turn.tien_len);
    expect(sB.hand.turnLeft).toBeGreaterThan(16_000);
    expect(sB.hand.turnLeft).toBeLessThanOrEqual(18_000);
    expect(sB.seats[1].connected).toBe(true);
    expect(sB.seats[1].away).toBe(false);
    expect((await seatOf(a.table, 1)).timeouts).toBe(0);
    await b.act();
    const moves = await movesOf(a.table);
    expect(moves[ply][0]).toBe(1);
    expect(b.inbox.find((m) => m.t === "state" && m.hand?.ply === ply + 1)?.last).toMatchObject({ seat: 1, bot: false });
  });

  it("a tab that closes its socket is answered at once with its own code; a close the table made first keeps the table's code", async () => {
    const [a, b] = await privateRoom(1);
    const answer = (ws: WebSocket) => Promise.race([new Promise<string>((done) => ws.addEventListener("close", (e) => done(`${e.code} ${e.reason}`))), new Promise<string>((done) => setTimeout(() => done("no answer"), 2_000))]);
    const gone = answer(b.ws!);
    b.ws!.close(1001, "going away");
    expect([await gone, await offline(b)]).toEqual(["1001 going away", true]);
    const left = answer(a.ws!);
    a.send({ t: "leave" });
    expect(await left).toBe("1000 left");
  });

  it("a close with no code is answered with none and the seat goes offline; a reply the runtime refuses is followed by a bare close", async () => {
    const [a, b] = await privateRoom(1);
    const answer = (ws: WebSocket) => Promise.race([new Promise<number>((done) => ws.addEventListener("close", (e) => done(e.code))), new Promise<number>((done) => setTimeout(() => done(-1), 2_000))]);
    const bare = answer(b.ws!);
    b.ws!.close();
    expect([await bare, await offline(b)]).toEqual([1005, true]);
    const sent: unknown[][] = [];
    const refusing = {
      deserializeAttachment: () => null,
      close: (...reply: unknown[]) => {
        sent.push(reply);
        if (reply.length > 0) throw new SyntaxError("a reason over 123 bytes");
      },
    } as unknown as WebSocket;
    await runInDurableObject(stubOf(a.table), (t) => t.webSocketClose(refusing, 1000, "r".repeat(124)));
    expect(sent).toEqual([[1000, "r".repeat(124)], []]);
  });

  it("SV-C-09: a tab closed on your turn shows offline and away, and the stand-in plays after 1.5 s", async () => {
    const [a, b] = await privateRoom(1);
    await start(a);
    const s = await untilTurn(a.table, a, 1, [a]);
    const ply = s.hand.ply;
    const { since, now } = await turnClock(a.table);
    await drop(b);
    const sA = await a.latest();
    expect(sA.seats[1].connected).toBe(false);
    expect(sA.seats[1].away).toBe(true);
    expect(sA.hand.turn).toBe(1);
    expect(sA.hand.turnTotal).toBe(CLOCK.away);
    if (since + 1_400 - now > 0) await advance(a.table, since + 1_400 - now);
    expect((await movesOf(a.table)).length).toBe(ply);
    await advance(a.table, 101);
    const moves = await movesOf(a.table);
    expect(moves.length).toBeGreaterThan(ply);
    expect(moves[ply][0]).toBe(1);
    expect((await seatOf(a.table, 1)).timeouts).toBe(0);
    await resume(b);
    const sB = await b.latest();
    expect(sB.you).toBe(1);
    expect(sB.seats[1].connected).toBe(true);
    expect(sB.seats[1].away).toBe(false);
  });

  it("SV-C-10: a second tab takes the seat over without it ever looking offline", async () => {
    const [a, b] = await privateRoom(1);
    await clock(a.table, (c) => c.release());
    await start(a);
    await untilTurn(a.table, a, a.state.you, [b]);
    const from = b.inbox.length;
    const tab = new Player(a.id, a.key);
    tab.table = a.table;
    const r = await resume(tab);
    await settle(60);
    expect([r.status, r.data.seat]).toEqual([200, a.state.you]);
    expect(a.closedWith).toBe(4001);
    expect((await seatOf(a.table, a.state.you)).offlineSince).toBeNull();
    expect(await snapshot(a.table, (v) => v.openSockets(a.id))).toBe(1);
    const s = await tab.latest();
    expect(s.you).toBe(a.state.you);
    expect(s.seats[s.you].connected).toBe(true);
    expect(s.seats[s.you].away).toBe(false);
    expect(s.hand.turn).toBe(s.you);
    expect(s.hand.turnTotal).toBe(CLOCK.turn.tien_len);
    expect(b.inbox.slice(from).filter((m) => m.t === "state" && m.seats[s.you].connected === false)).toEqual([]);
    const ply = s.hand.ply;
    await tab.act();
    expect((await movesOf(a.table))[ply][0]).toBe(s.you);
    expect((await snapshot(a.table, (v) => v.state!.hand!.last!)).bot).toBe(false);
  });

  it("SV-C-11: a hand dealt while a player is offline: dealt in, stand-in after 1.5 s, back into the same hand with their own cards", async () => {
    const [h, g] = await privateRoom(1);
    await start(h);
    await playOut(h.table, [h, g]);
    await drop(g);
    h.send({ t: "again" });
    await settle(60);
    const s = await h.latest();
    expect(s.phase).toBe("playing");
    expect(s.hand.n).toBe(2);
    expect(s.hand.seated).toBe(15);
    expect(s.seats[1]).toMatchObject({ kind: "human", connected: false, away: true });
    const dealt = await snapshot(h.table, (v) => v.hand().hands[1]);
    expect(await seatOf(h.table, 1)).toMatchObject({ acted: false, idleHands: 0, timeouts: 0, connectedOnce: true });
    const turn = await untilTurn(h.table, h, 1, [h]);
    const ply = turn.hand.ply;
    expect(turn.hand.turnTotal).toBe(CLOCK.away);
    await advance(h.table, CLOCK.away + 1);
    expect((await movesOf(h.table))[ply][0]).toBe(1);
    const r = await resume(g);
    expect([r.status, r.data.seat]).toEqual([200, 1]);
    const sG = await g.latest();
    expect(sG.you).toBe(1);
    expect(sG.hand.n).toBe(2);
    expect(sG.hand.mine).not.toBe(0);
    expect(BigInt(sG.hand.mine) & ~BigInt(dealt)).toBe(0n);
    expect(sG.seats[1].connected).toBe(true);
    const next = await untilTurn(h.table, g, 1, [h]);
    expect(next.hand.turnTotal).toBe(CLOCK.turn.tien_len);
    await playOut(h.table, [h, g]);
    await againAll([h, g]);
    const after = await g.latest();
    expect(after.hand.n).toBe(3);
    expect(after.you).toBe(1);
  });

  it("SV-T-17: offline longer than the seat hold during a hand: back to the same seat and hand, and kept afterwards", async () => {
    const [host, guest] = await privateRoom(1);
    await start(host);
    const before = await guest.latest();
    await drop(guest);
    await advance(host.table, CLOCK.seatHold + 30_000);
    expect(await snapshot(host.table, (v) => v.state!.phase)).toBe("playing");
    const r = await resume(guest);
    expect([r.status, r.data.seat]).toEqual([200, before.you]);
    const s = await guest.latest();
    expect(s.hand.n).toBe(before.hand.n);
    expect(BigInt(s.hand.mine) & ~BigInt(before.hand.mine)).toBe(0n);
    await playOut(host.table, [host, guest]);
    await againAll([host, guest]);
    const after = await guest.latest();
    expect(after.you).toBe(before.you);
    expect(after.hand.n).toBe(2);
  });
});

describe("seats held and given up", () => {
  it("SV-C-21: a resume in the last second of the seat hold keeps the seat until its socket opens", async () => {
    const [h, g] = await privateRoom(1);
    const table = h.table;
    await drop(g);
    await skew(table, CLOCK.seatHold - 500);
    const r = await resumeCall(g);
    expect([r.status, r.data.seat]).toEqual([200, 1]);
    await advance(table, 1_000);
    g.table = table;
    await g.connect(r.data.ticket);
    const s = await g.latest();
    expect(s.you).toBe(1);
    expect(s.seats[1].kind).toBe("human");
    expect(s.seats[1].connected).toBe(true);
  });

  it("SV-C-21: the grace a resume gives ends one ticket after the seat hold, however often it is asked for", async () => {
    const [h, g] = await privateRoom(1);
    await drop(g);
    await skew(h.table, CLOCK.seatHold - 500);
    expect((await resumeCall(g)).status).toBe(200);
    await skew(h.table, CLOCK.ticket - 500);
    expect((await resumeCall(g)).status).toBe(200);
    await advance(h.table, 1_500);
    expect((await seatOf(h.table, 1)).kind).toBe("empty");
    expect((await resumeCall(g)).status).toBe(404);
  });

  it("SV-C-21: a join whose socket never opens frees the seat after the ticket's minute, joined again or not", async () => {
    const host = await beginnerRoom();
    const code = host.state.code;
    const squatter = await Player.make();
    const j = await call("POST", TABLE_JOIN_PATH, { key: squatter.key, body: { code }, now: NOW });
    expect(j.status).toBe(200);
    await skew(host.table, CLOCK.ticket - 10_000);
    const again = await call("POST", TABLE_JOIN_PATH, { key: squatter.key, body: { code }, now: NOW });
    expect([again.status, again.data.seat]).toEqual([200, j.data.seat]);
    await advance(host.table, 11_000);
    expect((await seatOf(host.table, j.data.seat)).kind).toBe("empty");
  });

  it("SV-C-23: a player on the waiting list reconnects to it, and leaving clears it", async () => {
    const host = await beginnerRoom();
    await start(host);
    const late = await Player.make();
    const j = await late.join(TABLE_JOIN_PATH, { code: host.state.code });
    expect(j.data.seat).toBe(-1);
    const w = j.data.waiting;
    expect(w).toBeGreaterThan(0);
    late.close();
    await settle(60);
    const r = await resume(late);
    expect([r.status, r.data.seat, r.data.waiting]).toEqual([200, -1, w]);
    const s = await late.latest();
    expect([s.you, s.waiting, s.hand.mine]).toEqual([-1, w, 0]);
    late.send({ t: "leave" });
    await settle(60);
    expect(late.closedWith).toBe(1000);
    expect((await seatOf(host.table, w)).next).toBeNull();
    expect((await host.latest()).seats[w].next).toBeNull();
    await playOut(host.table, [host]);
    host.send({ t: "again" });
    await settle(60);
    expect((await seatOf(host.table, w)).kind).toBe("bot");
    const r2 = await resume(late);
    expect([r2.status, r2.data.error]).toEqual([404, "not_seated"]);
  });

  it("SV-C-29: LEAVE in the middle of a hand, then back by the room code in the same hand: the seat is kept", async () => {
    const [h, g] = await privateRoom(1);
    const code = h.state.code;
    await start(h);
    g.send({ t: "leave" });
    await settle(60);
    expect(g.closedWith).toBe(1000);
    expect((await seatOf(h.table, 1)).left).toBe(true);
    const sH = await h.latest();
    expect(sH.seats[1].away).toBe(true);
    expect(sH.host).toBe(true);
    const r = await g.join(TABLE_JOIN_PATH, { code });
    expect([r.status, r.data.seat, r.data.waiting]).toEqual([200, 1, -1]);
    expect((await g.latest()).hand.n).toBe(1);
    expect((await seatOf(h.table, 1)).left).toBe(false);
    const s = await untilTurn(h.table, h, 1, [h]);
    await g.act();
    expect((await movesOf(h.table))[s.hand.ply][0]).toBe(1);
    expect(g.inbox.find((m) => m.t === "state" && m.hand?.ply === s.hand.ply + 1)?.last).toMatchObject({ seat: 1, bot: false });
    await playOut(h.table, [h, g]);
    await againAll([h, g]);
    const after = await g.latest();
    expect(after.hand.n).toBe(2);
    expect(after.you).toBe(1);
  });

  it("SV-T-M1: a player seated from the waiting list while offline keeps the seat for the 2-minute hold", async () => {
    const host = await beginnerRoom();
    expect(await refusal(host, { t: "seat", seat: 3, bot: -1 })).toBeNull();
    expect((await host.latest()).seats.map((x: any) => x.kind)).toEqual(["human", "bot", "bot", "empty"]);
    await start(host);
    const late = await Player.make();
    const j = await late.join(TABLE_JOIN_PATH, { code: host.state.code });
    expect([j.data.seat, j.data.waiting]).toEqual([-1, 3]);
    late.close();
    await settle(60);
    await playOut(host.table, [host]);
    await drop(host);
    await advance(host.table, CLOCK.resultsPrivate + 1);
    const seat3 = await seatOf(host.table, 3);
    expect(seat3).toMatchObject({ kind: "human", account: late.id, connectedOnce: true });
    expect(seat3.offlineSince).not.toBeNull();
    await advance(host.table, CLOCK.ticket + 5_000);
    expect(await seatOf(host.table, 3)).toMatchObject({ kind: "human", account: late.id });
    const r = await resume(late);
    expect([r.status, r.data.seat]).toEqual([200, 3]);
    expect((await seatOf(host.table, 0)).kind).toBe("empty");
    expect((await late.latest()).host).toBe(true);
  });
});

describe("refusals", () => {
  it("SV-T-18: out-of-turn and seatless moves are refused with their reason; crate refusals are followed by a fresh state", async () => {
    const [host, guest] = await privateRoom(1);
    await start(host);
    const s = await untilTurn(host.table, host, host.state.you);
    const before = JSON.stringify(await movesOf(host.table));
    const mine = BigInt(guest.state.hand.mine);
    for (const msg of [{ t: "play", cards: Number(mine & -mine), ply: s.hand.ply }, { t: "pass", ply: s.hand.ply }]) {
      guest.inbox = [];
      guest.send(msg);
      await settle();
      expect(guest.inbox.map((m) => m.t)).toEqual(["refused", "state"]);
      expect(guest.inbox[0].reason).toBe("not_your_turn");
      expect(guest.inbox[1].hand.ply).toBe(s.hand.ply);
      expect(guest.inbox[1].you).toBe(1);
      expect(JSON.stringify(await movesOf(host.table))).toBe(before);
    }
    const late = await Player.make();
    await late.join(TABLE_JOIN_PATH, { code: host.state.code });
    late.inbox = [];
    late.send({ t: "play", cards: 1, ply: s.hand.ply });
    await settle();
    expect(late.inbox).toEqual([expect.objectContaining({ t: "refused", reason: "not_playing" })]);
  });

  it("SV-T-18: Poker: the seat not on turn is refused not_your_turn, then sent the state", async () => {
    const a = await Player.make({ aged: true });
    const b = await Player.make({ aged: true });
    const r = await a.join("/v1/tables/rooms", { room: "beginner", game: "poker", seats: 2 });
    await b.join(TABLE_JOIN_PATH, { code: r.data.code });
    await seeds(a.table, () => 42n);
    await start(a);
    const s = await a.latest();
    const off = [a, b].find((p) => p.state.you !== s.hand.turn)!;
    off.inbox = [];
    off.send({ t: "act", move: CHECK, ply: s.hand.ply });
    await settle();
    expect(off.inbox.map((m) => m.t)).toEqual(["refused", "state"]);
    expect(off.inbox[0].reason).toBe("not_your_turn");
  });
});

describe("tickets, origins and the join limit", () => {
  it("SV-C-26: an expired ticket and bad socket requests are refused without touching the seat", async () => {
    const p = await beginnerRoom();
    await drop(p);
    const off = (await seatOf(p.table, 0)).offlineSince;
    const r = await resumeCall(p);
    expect(r.status).toBe(200);
    await skew(p.table, CLOCK.ticket + 1);
    await expect(p.connect(r.data.ticket)).rejects.toThrow(/403/);
    expect(await seatOf(p.table, 0)).toMatchObject({ kind: "human", account: p.id, offlineSince: off });
    const tab = new Player(p.id, p.key);
    tab.table = p.table;
    expect((await resume(tab)).status).toBe(200);
    expect(tab.state.you).toBe(0);
    expect(tab.state.seats[0].connected).toBe(true);
    const ws = { upgrade: "websocket" };
    const bad = [
      [new Request(`http://api.test/v1/tables/${p.table}/socket?ticket=${"a".repeat(32)}`), 400, "bad_request"],
      [new Request(`http://api.test/v1/tables/zz/socket?ticket=${"a".repeat(32)}`, { headers: ws }), 400, "bad_request"],
      [new Request(`http://api.test/v1/tables/${p.table}/socket?ticket=abc`, { headers: ws }), 403, "bad_ticket"],
    ] as const;
    for (const [req, status, error] of bad) {
      const res = await handle(req, env, NOW);
      expect([res.status, ((await res.json()) as any).error]).toEqual([status, error]);
    }
    const direct = await stubOf(p.table).fetch("https://table/socket?ticket=x");
    expect([direct.status, ((await direct.json()) as any).error]).toEqual([426, "expected_websocket"]);
  });

  it("SV-T-M6: a table socket from another site's origin is refused and its ticket stays good", async () => {
    const p = await Player.make();
    const r = await call("POST", "/v1/tables/rooms", { key: p.key, body: { room: "beginner" }, now: NOW });
    const url = `http://api.test/v1/tables/${r.data.table}/socket?ticket=${r.data.ticket}`;
    const res1 = await handle(new Request(url, { headers: { upgrade: "websocket", origin: "https://evil.example", "cf-connecting-ip": freshIp() } }), env, NOW);
    expect([res1.status, ((await res1.json()) as any).error]).toEqual([403, "origin_not_allowed"]);
    const res2 = await handle(new Request(url, { headers: { upgrade: "websocket", origin: "https://arcade.tropicalphim.com", "cf-connecting-ip": freshIp() } }), env, NOW);
    expect(res2.status).toBe(101);
    res2.webSocket!.accept();
    res2.webSocket!.close(1000, "bye");
  });

  it("comebacks while the last ticket is fresh get that ticket again, with no storage write", async () => {
    const [h, g] = await privateRoom(1);
    await drop(g);
    const ip = "203.0.113.160";
    const tickets = new Set<string>();
    const n = await writes(h.table, async () => {
      for (let i = 0; i < 50; i++) {
        const r = await resumeCall(g, ip);
        expect(r.status).toBe(200);
        tickets.add(r.data.ticket);
      }
    });
    expect(tickets.size).toBe(1);
    expect(n).toBeLessThanOrEqual(2);
  });

  it("the resume bucket refuses the 301st resume from one address in an hour", async () => {
    const [h, g] = await privateRoom(1);
    await env.DB.prepare("UPDATE accounts SET google_sub = 'sub-resume-bucket' WHERE id = ?").bind(g.id).run();
    await drop(g);
    const ip = "203.0.113.161";
    for (let i = 0; i < 300; i++) expect((await resumeCall(g, ip)).status).toBe(200);
    const r = await resumeCall(g, ip);
    expect([r.status, r.data.error]).toEqual([429, "rate_limited"]);
    expect((await seatOf(h.table, 1)).account).toBe(g.id);
  });

  it("a comeback that needs a new ticket also counts as a join, without ever being refused for it", async () => {
    const [h, g] = await privateRoom(1);
    await env.DB.prepare("UPDATE accounts SET google_sub = 'sub-comeback-join' WHERE id = ?").bind(g.id).run();
    const ip = "203.0.113.163";
    for (let i = 0; i < 150; i++) expect((await call("POST", "/v1/tables/quick", { key: g.key, body: { room: "casino" }, now: NOW, ip })).status).toBe(400);
    for (let i = 0; i < 150; i++) {
      await drop(g);
      const r = await resumeCall(g, ip);
      expect(r.status).toBe(200);
      await g.connect(r.data.ticket);
    }
    const join = await call("POST", "/v1/tables/quick", { key: g.key, body: { room: "casino" }, now: NOW, ip });
    expect([join.status, join.data.error]).toEqual([429, "rate_limited"]);
    await drop(g);
    expect((await resumeCall(g, ip)).status).toBe(200);
    expect((await seatOf(h.table, 1)).account).toBe(g.id);
  });

  it("B-SV-6: once an address has used its joins, a room code still takes a player back to a held seat, and only that", async () => {
    const [h, g] = await privateRoom(1);
    const code = h.state.code;
    await drop(g);
    const ip = "203.0.113.172";
    for (let i = 0; i < 300; i++) expect((await call("POST", "/v1/tables/quick", { key: g.key, body: { room: "casino" }, now: NOW, ip })).status).toBe(400);
    const back = await joinCode(g.key, code, ip);
    expect([back.status, back.data.seat]).toEqual([200, 1]);
    const other = await Player.make();
    const r = await joinCode(other.key, code, ip);
    expect([r.status, r.data.error]).toEqual([429, "rate_limited"]);
  });

  it("SV-T-M2: a resume to a held seat is not refused by the per-address join limit", async () => {
    const p = await Player.make();
    const ip = "203.0.113.173";
    const r = await call("POST", "/v1/tables/rooms", { key: p.key, body: { room: "beginner" }, now: NOW, ip });
    expect(r.status).toBe(200);
    p.table = r.data.table;
    await p.connect(r.data.ticket);
    for (let i = 0; i < 299; i++) {
      const q = await call("POST", "/v1/tables/quick", { key: p.key, body: { room: "casino" }, now: NOW, ip });
      expect(q.status).toBe(400);
    }
    const rs = await resumeCall(p, ip);
    expect([rs.status, rs.data.seat]).toEqual([200, 0]);
    const other = await Player.make();
    const control = await call("POST", "/v1/tables/rooms", { key: other.key, body: { room: "beginner" }, now: NOW, ip });
    expect([control.status, control.data.error]).toEqual([429, "rate_limited"]);
  });
});
