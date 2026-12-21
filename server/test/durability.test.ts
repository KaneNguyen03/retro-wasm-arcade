import { env, evictDurableObject, runDurableObjectAlarm } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { TABLE_JOIN_PATH, TABLE_RESUME_PATH } from "../src/gen/proto";
import { CLOCK, ROOMS, SOCKET_LIMITS } from "../src/tables/config";
import { TABLE_LIMITS } from "../src/limits/budgets";
import { settle as settleStakes } from "../src/coins/escrow";
import { dayOf, utcDayOf } from "../src/shared/time";
import { alarmOf, evict, freeze, handsOn, inLobby, movesOf, resume, solo, start, storedOf, billed, meterOf, tableWritesSentBy, untilTurn, writes } from "./connection-helpers";
import { call } from "./helpers";
import { Hand } from "../src/tables/rules";
import { clock, drained, internals, patch, snapshot, timers, vars } from "./seams";
import { advance, coins, NOW, plainDeals, Player, playOut, privateRoom, settle, skew, stubOf } from "./tables-helpers";

async function liveRoom(): Promise<Player> {
  const p = await Player.make();
  await p.join("/v1/tables/rooms", { room: "beginner" });
  await plainDeals(p.table);
  return p;
}

const replayed = (table: string) =>
  internals(table, (t) => {
    t.dropGame();
    return t.table().seatView(0).history.length;
  });

async function playUntil(players: Player[], done: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 200 && !(await done()); i++) {
    let moved = false;
    for (const p of players) {
      try {
        if (await p.act()) moved = true;
      } catch {
        await settle();
      }
    }
    if (!moved) {
      try {
        await advance(players[0].table, 1_000);
      } catch {
        await settle();
      }
    }
  }
}

describe("evictions and hibernation", () => {
  it("SV-C-12: hibernation with sockets open keeps the alarm, the socket's moves and its auto-finish setting", async () => {
    const [h] = await privateRoom(0);
    h.send({ t: "auto", on: false });
    await settle();
    await start(h);
    await untilTurn(h.table, h, h.state.you);
    const ply = h.state.hand.ply;
    await evict(h.table);
    const after = await alarmOf(h.table);
    const stored = (await storedOf(h.table)).hand.moves.length;
    const noAuto = await internals(h.table, (t) => t.ctx.getWebSockets(h.id)[0].deserializeAttachment().noAuto);
    expect(after).not.toBeNull();
    expect(after!).toBeGreaterThanOrEqual(Date.now() - 1_000);
    expect(stored).toBe(ply);
    expect(noAuto).toBe(true);
    expect(h.closedWith).toBeNull();
    const from = h.inbox.length;
    await h.act();
    const s = await h.latest();
    expect(s.hand.history[ply][0]).toBe(h.state.you);
    expect(s.autoFinish).toBe(false);
    const since = h.inbox.slice(from);
    expect(since.some((m) => m.t === "refused")).toBe(false);
    expect(since.find((m) => m.t === "state")!.hand.history[ply][0]).toBe(h.state.you);
    expect((await playOut(h.table, [h])).phase).toBe("results");
  });

  it("SV-C-13: an eviction in the middle of a run of bot moves: the fallback alarm picks the run up and the hand ends normally", async () => {
    const p = await liveRoom();
    await freeze(p.table);
    let pending: (() => void) | null = null;
    await timers(p.table, (ms, run, c) => {
      c.skew += ms;
      pending = run;
    });
    await start(p);
    for (let i = 0; i < 40 && !pending; i++) if (!(await p.act())) await advance(p.table, 1_000);
    expect(pending).not.toBeNull();
    const m = (await movesOf(p.table)).length;
    const at = await alarmOf(p.table);
    const t0 = Date.now();
    await evict(p.table, 12_000);
    const ran = await runDurableObjectAlarm(stubOf(p.table));
    await settle(60);
    expect(at).not.toBeNull();
    expect(at!).toBeLessThanOrEqual(t0 + 12_000);
    expect(ran).toBe(true);
    const memory = (await movesOf(p.table)).length;
    expect(memory).toBeGreaterThan(m);
    expect((await storedOf(p.table)).hand.moves.length).toBe(memory);
    const end = await playOut(p.table, [p]);
    expect(end.result.aborted).toBeNull();
    expect(end.result.finish.length).toBe(4);
  });

  for (const looping of [false, true])
  it(`a run's fallback alarm never waits past the hand's time limit${looping ? ", with the alarm safety net engaged" : ""}`, async () => {
    const p = await liveRoom();
    await start(p);
    await untilTurn(p.table, p, p.state.you);
    const held: (() => void)[] = [];
    await internals(p.table, (t) => {
      t.later = (_ms: number, f: () => void) => {
        held.push(f);
      };
      t.clockSkew += t.state.hand.startedAt + CLOCK.handMax - 3_000 - t.now();
      if (looping) t.alarmRuns = { minute: Math.floor(Date.now() / 60_000), n: 31 };
    });
    const limit = (await snapshot(p.table, (v) => v.state!.hand!.startedAt)) + CLOCK.handMax + 1 - (await clock(p.table, (c) => c.skew));
    await p.act();
    expect(await snapshot(p.table, (v) => v.state!.seats[v.hand().turn].kind)).toBe("bot");
    expect(held.length).toBe(1);
    const at = await alarmOf(p.table);
    expect(at).not.toBeNull();
    expect(at!).toBeLessThanOrEqual(limit);
  });

  it("a run whose timer was lost does not stop later runs, nor exempt alarms from the safety net", async () => {
    const p = await liveRoom();
    await freeze(p.table);
    const held: (() => void)[] = [];
    await timers(p.table, (ms, run, c) => {
      c.skew += ms;
      held.push(run);
    });
    await start(p);
    for (let i = 0; i < 40 && held.length === 0; i++) if (!(await p.act())) await advance(p.table, 1_000);
    expect(held.length).toBe(1);
    held.length = 0;
    const m = (await movesOf(p.table)).length;
    await internals(p.table, (t) => {
      t.runAt = Date.now() - 6_000;
      expect(t.runPending()).toBe(false);
    });
    await skew(p.table, CLOCK.bot + 1);
    expect(await runDurableObjectAlarm(stubOf(p.table))).toBe(true);
    await settle(60);
    expect((await movesOf(p.table)).length).toBeGreaterThan(m);
    const next = await snapshot(p.table, (v) => v.state!.seats[v.hand().turn].kind);
    if (next === "bot") expect(held.length).toBe(1);
  });

  it("a run timer that fires late, after another run started, does not let two runs go at once", async () => {
    const p = await liveRoom();
    const held: (() => void)[] = [];
    await timers(p.table, (_ms, run) => {
      held.push(run);
    });
    await start(p);
    for (let i = 0; i < 40 && held.length === 0; i++) if (!(await p.act())) await advance(p.table, 1_000);
    expect(held.length).toBe(1);
    const late = held.shift()!;
    const real = Date.now;
    try {
      Date.now = () => real() + 12_000;
      expect(await runDurableObjectAlarm(stubOf(p.table))).toBe(true);
      await drained(p.table);
      if (held.length === 0) await p.act();
      expect(held.length).toBe(1);
      const runAt = await internals(p.table, (t) => t.runAt);
      await internals(p.table, async (t) => {
        late();
        await t.queue;
      });
      expect(held.length).toBe(1);
      expect(await internals(p.table, (t) => ({ at: t.runAt, pending: t.runPending() }))).toEqual({ at: runAt, pending: true });
    } finally {
      Date.now = real;
    }
  });

  it("a slow lobby report as a run starts does not lengthen the bot's pause", async () => {
    const p = await Player.make();
    await p.join("/v1/tables/rooms", { room: "beginner" });
    const delays: number[] = [];
    await internals(p.table, (t) => {
      let next = 1000n;
      t.makeSeed = () => {
        for (;;) {
          const seed = next++;
          const h = new Hand(seed, -1);
          const v = h.view();
          h.free();
          if (!v.over && v.turn !== 0) return seed;
        }
      };
      t.later = (ms: number) => {
        delays.push(ms);
      };
      const slow = async () => {
        t.clockSkew += 700;
        return new Response(JSON.stringify({ ok: true }));
      };
      t.env = { ...t.env, LOBBY: { idFromName: (name: string) => env.LOBBY.idFromName(name), get: () => ({ fetch: slow }) } };
      t.state.reported = "";
    });
    p.send({ t: "start" });
    await settle(60);
    expect(delays.length).toBe(1);
    expect(delays[0]).toBeLessThanOrEqual(CLOCK.bot - 600);
  });

  it("a run timer that reaches the next deal saves the new hand and tells the lobby", async () => {
    const p = await liveRoom();
    await start(p);
    expect((await playOut(p.table, [p])).phase).toBe("results");
    await timers(p.table, () => {});
    await clock(p.table, (c) => {
      c.skew += CLOCK.resultsPrivate + 1;
    });
    await patch(p.table, (st) => {
      st.reported = "";
    });
    const n = await snapshot(p.table, (v) => v.state!.hand!.n);
    await internals(p.table, (t) => t.exclusive(() => t.tick(3, n)));
    const after = await snapshot(p.table, async (v) => ({
      n: v.state!.hand!.n,
      bot: v.state!.seats[v.hand().turn].kind === "bot",
      stored: (await v.stored()).state.hand.n,
      reported: v.state!.reported,
    }));
    expect(after).toEqual({ n: n + 1, bot: true, stored: n + 1, reported: expect.not.stringMatching(/^$/) });
  });

  it("SV-C-14: the chain timer and the alarm firing for the same bot turn make exactly one move", async () => {
    const p = await liveRoom();
    await freeze(p.table);
    const pendings: (() => void)[] = [];
    await timers(p.table, (_ms, run) => {
      pendings.push(run);
    });
    await start(p);
    for (let i = 0; i < 40 && pendings.length === 0; i++) if (!(await p.act())) await advance(p.table, 1_000);
    expect(pendings.length).toBeGreaterThan(0);
    const count = async () => {
      const n = (await movesOf(p.table)).length;
      expect(await replayed(p.table)).toBe(n);
      return n;
    };
    const run = async (f: () => void) => {
      await internals(p.table, () => f());
      await settle(60);
    };
    const n0 = await count();
    await skew(p.table, CLOCK.bot + 1);
    const ran = await runDurableObjectAlarm(stubOf(p.table));
    await settle(60);
    const n1 = await count();
    await run(pendings[0]);
    const n2 = await count();
    await run(pendings.at(-1)!);
    const n3 = await count();
    const botNext = await snapshot(p.table, (v) => v.state!.seats[v.hand().turn].kind === "bot");
    await skew(p.table, CLOCK.bot + 1);
    await run(pendings.at(-1)!);
    const n4 = await count();
    expect(ran).toBe(true);
    expect([n1, n2, n3, n4]).toEqual([n0 + 1, n0 + 1, n0 + 1, n0 + 1 + (botNext ? 1 : 0)]);
  });

  it("SV-C-15: evicted in the middle of a settlement: the next event settles once, saves, schedules and tells every page", async () => {
    const [a, b] = [await Player.make({ aged: true }), await Player.make({ aged: true })];
    await a.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(a.table);
    await b.join(TABLE_JOIN_PATH, { code: a.state.code });
    await start(a);
    await internals(a.table, (t) => {
      const orig = t.endHand.bind(t);
      let n = 0;
      t.endHand = async () => {
        if (n++ === 0) {
          t.state.hand.escrow = "settling";
          await t.ctx.storage.put("state", t.state);
          throw new Error("stopped");
        }
        return orig();
      };
    });
    const escrow = () => snapshot(a.table, (v) => v.state!.hand!.escrow);
    await playUntil([a, b], async () => (await escrow()) === "settling");
    expect(await escrow()).toBe("settling");
    const ref = await snapshot(a.table, (v) => v.state!.hand!.ref!);
    await evictDurableObject(stubOf(a.table));
    a.inbox = [];
    b.inbox = [];
    a.send({ t: "ping" });
    await settle(60);
    expect(a.inbox.some((m) => m.t === "pong")).toBe(true);
    expect(a.inbox.some((m) => m.t === "state" && m.phase === "results")).toBe(true);
    expect(b.inbox.some((m) => m.t === "state" && m.phase === "results")).toBe(true);
    expect((await coins(a.id)) + (await coins(b.id))).toBe(2000);
    expect(await env.DB.prepare("SELECT settles, outcome FROM coin_hands WHERE ref = ?").bind(ref).first()).toEqual({ settles: 1, outcome: "settled" });
    const stored = await storedOf(a.table);
    expect([stored.phase, stored.hand.escrow]).toEqual(["results", "settled"]);
    const alarm = await alarmOf(a.table);
    expect(alarm).not.toBeNull();
    expect(alarm!).toBeLessThanOrEqual(Date.now() + CLOCK.resultsPrivate + 1_000);
    expect(alarm!).toBeGreaterThanOrEqual(Date.now() + CLOCK.resultsPrivate - 5_000);
  });
});

describe("hands that cannot go on", () => {
  it("SV-C-M3: a stored hand that no longer replays is aborted (rules_error) instead of wedging the table", async () => {
    const p = await Player.make();
    await solo(p, "beginner");
    for (let i = 0; i < 60 && (await movesOf(p.table)).length < 4; i++) if (!(await p.act())) await advance(p.table, 1_000);
    const seat = p.state.you;
    await internals(p.table, async (t) => {
      const h = t.state.hand;
      const turn = t.table().view().turn;
      h.moves.push([(turn + 1) % 4, -1]);
      await t.ctx.storage.put("state", t.state);
    });
    await evict(p.table);
    let threw = false;
    try {
      await advance(p.table, 1_000);
    } catch {
      threw = true;
    }
    const s = await p.latest();
    const st = await snapshot(p.table, (v) => v.state!);
    expect(threw).toBe(false);
    expect(st.phase).toBe("results");
    expect(st.hand!.result!.aborted).toBe("rules_error");
    expect(st.hand!.result!.units).toEqual([0, 0, 0, 0]);
    expect(s.phase).toBe("results");
    expect(s.result.aborted).toBe("rules_error");
    p.close();
    await settle(60);
    const r = await resume(p);
    expect([r.status, r.data.seat]).toEqual([200, seat]);
    await advance(p.table, CLOCK.resultsPrivate + 1);
    const next = await p.latest();
    expect(next.phase).toBe("playing");
    expect(next.hand.n).toBe(2);
  });

  const stakedHandThatNoLongerReplays = async () => {
    const [a, b] = [await Player.make({ aged: true }), await Player.make({ aged: true })];
    await a.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(a.table);
    await b.join(TABLE_JOIN_PATH, { code: a.state.code });
    await start(a);
    expect([await coins(a.id), await coins(b.id)]).toEqual([950, 950]);
    const hand = await internals(a.table, async (t) => {
      const h = t.state.hand;
      h.moves.push([(t.table().view().turn + 1) % 4, -1]);
      h.escrow = "settling";
      await t.ctx.storage.put("state", t.state);
      return { ref: h.ref as string, staked: h.staked as { seat: number; account: string; hold: number }[], seats: t.state.seats.length as number };
    });
    const [sa, sb] = [a.id, b.id].map((id) => hand.staked.find((x) => x.account === id)!);
    const units = Array.from({ length: hand.seats }, () => 0);
    units[sa.seat] = 2;
    units[sb.seat] = -2;
    const pay = () => settleStakes(env.DB, hand.ref, units, ROOMS.beginner, hand.staked, NOW);
    const recover = async () => {
      let threw = false;
      try {
        await advance(a.table, 1_000);
      } catch {
        threw = true;
      }
      expect(threw).toBe(false);
      return snapshot(a.table, (v) => v.state!);
    };
    return { a, b, sa, sb, pay, recover };
  };

  it("SV-C-M3: a hand cut short in settlement that no longer replays is aborted and every stake given back", async () => {
    const { a, b, recover } = await stakedHandThatNoLongerReplays();
    await evict(a.table);
    const st = await recover();
    expect([st.phase, st.hand!.result!.aborted, st.hand!.escrow]).toEqual(["results", "rules_error", "refunded"]);
    expect([await coins(a.id), await coins(b.id)]).toEqual([1000, 1000]);
  });

  it("SV-C-M3: a hand D1 already settled that no longer replays is aborted with what it paid, and nothing moves again", async () => {
    const { a, b, sa, sb, pay, recover } = await stakedHandThatNoLongerReplays();
    const paid = await pay();
    expect(paid.status).toBe("settled");
    const gain = (x: { account: string; hold: number }) => paid.payouts.find((p) => p.account === x.account)!.amount - x.hold;
    expect(gain(sa)).toBeGreaterThan(0);
    const after = [await coins(a.id), await coins(b.id)];
    expect(after).toEqual([950 + sa.hold + gain(sa), 950 + sb.hold + gain(sb)]);
    await evict(a.table);
    const st = await recover();
    expect([st.phase, st.hand!.result!.aborted, st.hand!.escrow]).toEqual(["results", "rules_error", "settled"]);
    expect([st.hand!.result!.coins[sa.seat], st.hand!.result!.coins[sb.seat]]).toEqual([gain(sa), gain(sb)]);
    expect([await coins(a.id), await coins(b.id)]).toEqual(after);
  });

  it("SV-C-M3: a settlement that commits just before the abort's refund is shown as paid, not refunded", async () => {
    const { a, b, sa, sb, pay, recover } = await stakedHandThatNoLongerReplays();
    await evict(a.table);
    let paid: Awaited<ReturnType<typeof pay>> | null = null;
    await vars(a.table, (e) => {
      const db = e.DB;
      return {
        DB: {
          prepare: (query: string) => {
            const statement = db.prepare(query);
            if (!query.includes("INSERT OR IGNORE INTO coin_hands")) return statement;
            return {
              bind: (...args: unknown[]) => {
                const bound = statement.bind(...args);
                return { run: async () => ((paid ??= await pay()), bound.run()) };
              },
            };
          },
          batch: (statements: D1PreparedStatement[]) => db.batch(statements),
        } as unknown as D1Database,
      };
    });
    const st = await recover();
    expect(paid!.status).toBe("settled");
    const gain = (x: { account: string; hold: number }) => paid!.payouts.find((p) => p.account === x.account)!.amount - x.hold;
    expect([st.phase, st.hand!.result!.aborted, st.hand!.escrow]).toEqual(["results", "rules_error", "settled"]);
    expect([st.hand!.result!.coins[sa.seat], st.hand!.result!.coins[sb.seat]]).toEqual([gain(sa), gain(sb)]);
    expect([await coins(a.id), await coins(b.id)]).toEqual([950 + sa.hold + gain(sa), 950 + sb.hold + gain(sb)]);
  });

  it("SV-C-M4: an auto-finish that throws is skipped, and the hand plays on to its end", async () => {
    const p = await Player.make();
    await solo(p, "beginner");
    await internals(p.table, (t) => {
      t.table().auto = () => {
        throw new Error("unreachable executed");
      };
    });
    const end = await playOut(p.table, [p]);
    expect(end.phase).toBe("results");
    expect(end.result.aborted).toBeNull();
  });

  it("SV-C-M4: a bot move that throws aborts the hand instead of failing every alarm", async () => {
    const p = await Player.make();
    await solo(p, "beginner");
    await internals(p.table, (t) => {
      const g = t.table();
      g.bot = () => {
        throw new Error("unreachable executed");
      };
    });
    for (let i = 0; i < 40 && (await p.latest()).phase === "playing"; i++) {
      if (!(await p.act())) {
        try {
          await advance(p.table, 1_000);
        } catch {
          await settle();
        }
      }
    }
    const s = await p.latest();
    expect(s.phase).toBe("results");
    expect(s.result.aborted).toBe("rules_error");
    expect(s.result.units).toEqual([0, 0, 0, 0]);
    expect((await snapshot(p.table, (v) => v.state!.seats.filter((x) => x.kind === "human").map((x) => x.acted)))).toEqual([true]);
  });

  it("SV-T-22: an aborted hand that cost more than its write budget is charged as more hands on every counter, once", async () => {
    const [a, b] = await privateRoom(1);
    await start(a);
    const { startedAt, ips } = await snapshot(a.table, (v) => ({ startedAt: v.state!.hand!.startedAt, ips: [0, 1].map((i) => v.state!.seats[i].ipKey) }));
    const day = dayOf(startedAt);
    const exact = [a.id, b.id, ...ips.map((ip) => `ip:${ip}`)];
    const before = await handsOn(day);
    const sent = await tableWritesSentBy(a.table);
    const meter = await meterOf(a.table);
    await patch(a.table, (st) => {
      st.hand!.writes = 200;
    });
    await advance(a.table, CLOCK.handMax + 10);
    expect((await a.latest()).result.aborted).toBe("too_long");
    const after = await handsOn(day);
    expect(TABLE_LIMITS.writesPerHand).toBe(80);
    const extra = 2;
    for (const k of exact) expect((after.get(k) ?? 0) - (before.get(k) ?? 0)).toBe(extra);
    const ended = await meterOf(a.table);
    expect(sent.every((x) => x.day === utcDayOf(startedAt))).toBe(true);
    expect(billed(sent) + ended.unbilled - meter.unbilled).toBe(ended.written - meter.written);
    expect(await snapshot(a.table, (v) => v.state!.hand!.keys)).toEqual([]);
    await advance(a.table, 1_000);
    const again = await handsOn(day);
    for (const k of exact) expect(again.get(k)).toBe(after.get(k));
  });

  it("SV-C-27: nothing brings a closed table back", async () => {
    const p = await liveRoom();
    const code = p.state.code;
    p.send({ t: "leave" });
    await settle(60);
    await advance(p.table, CLOCK.idleClose + 1);
    expect(await snapshot(p.table, (v) => v.state)).toBeNull();
    const codes: number[] = [];
    const ws = { deserializeAttachment: () => ({ account: p.id }), serializeAttachment: () => {}, close: (c: number) => {
        codes.push(c);
      }, send: () => {}, readyState: 1 };
    await internals(p.table, (t) => t.message(ws, JSON.stringify({ t: "ping" })));
    expect(codes).toEqual([4000]);
    await internals(p.table, (t) => t.closed(ws));
    await internals(p.table, (t) => t.tick());
    await internals(p.table, (t) => t.alarm());
    expect(await snapshot(p.table, (v) => v.state)).toBeNull();
    expect(await storedOf(p.table)).toBeUndefined();
    expect(await alarmOf(p.table)).toBeNull();
    const r1 = await call("POST", TABLE_RESUME_PATH, { key: p.key, body: { table: p.table }, now: NOW });
    expect([r1.status, r1.data.error]).toEqual([404, "not_seated"]);
    const other = await Player.make();
    const r2 = await call("POST", TABLE_JOIN_PATH, { key: other.key, body: { code }, now: NOW });
    expect([r2.status, r2.data.error]).toEqual([404, "unknown_room"]);
    const r3 = await call("POST", "/v1/tables/rooms", { key: p.key, body: { room: "beginner" }, now: NOW });
    expect(r3.status).toBe(200);
  });
});

describe("the socket's limits", () => {
  it("SV-C-25: pong only and no write, windows reset, bad JSON answered, a frame at the size limit accepted, one byte more or binary closed with 4009", async () => {
    const [p, q] = await privateRoom(1);
    const pings = (n: number) => {
      for (let i = 0; i < n; i++) p.ws!.send(JSON.stringify({ t: "ping" }));
    };
    p.inbox = [];
    pings(12);
    await settle(60);
    expect(p.inbox.map((m) => m.t)).toEqual(Array(12).fill("pong"));
    expect(p.closedWith).toBeNull();
    await skew(p.table, 10_000);
    pings(12);
    await settle(60);
    expect(p.closedWith).toBeNull();
    await skew(p.table, 10_000);
    expect(await writes(p.table, async () => pings(5))).toBe(0);
    await skew(p.table, 10_000);
    p.inbox = [];
    for (const raw of ["[]", "null", "5", '"x"', "[1]", "true"]) p.ws!.send(raw);
    await settle(60);
    expect(p.inbox).toEqual(Array(6).fill({ t: "error", code: "bad_message" }));
    expect(p.closedWith).toBeNull();
    await skew(p.table, 10_000);
    const big = (n: number) => '{"t":"ping","x":"' + "a".repeat(n) + '"}';
    const most = SOCKET_LIMITS.maxBytes - big(0).length;
    expect(big(most).length).toBe(SOCKET_LIMITS.maxBytes);
    p.ws!.send(big(most));
    await settle(60);
    expect(p.inbox.at(-1)).toEqual({ t: "pong" });
    expect(p.closedWith).toBeNull();
    p.ws!.send(big(most + 1));
    await settle(60);
    expect(p.closedWith).toBe(4009);
    q.ws!.send(new Uint8Array([1]));
    await settle(60);
    expect(q.closedWith).toBe(4009);
    const seats = async () => snapshot(p.table, (v) => v.state!.seats.slice(0, 2).map((x) => [x.kind, x.offlineSince !== null]));
    for (let i = 0; i < 40 && JSON.stringify(await seats()) !== JSON.stringify([["human", true], ["human", true]]); i++) await settle(25);
    expect(await seats()).toEqual([["human", true], ["human", true]]);
  });
});

describe("the lobby going wrong", () => {
  it("SV-T-M7: a failing lobby report neither swallows the table's broadcast nor leaves the lobby stale", async () => {
    const host = await liveRoom();
    const guest = await Player.make();
    let realLobby: typeof env.LOBBY | undefined;
    await vars(host.table, (e) => {
      realLobby = e.LOBBY;
      return { LOBBY: { idFromName: () => ({}), get: () => ({ fetch: () => Promise.reject(new Error("lobby down")) }) } as any };
    });
    const code = host.state.code;
    host.inbox = [];
    const r = await call("POST", TABLE_JOIN_PATH, { key: guest.key, body: { code }, now: NOW });
    await settle();
    expect(r.status).toBe(200);
    expect(host.inbox.some((m) => m.t === "state" && m.seats[1].kind === "human")).toBe(true);
    expect(await snapshot(host.table, (v) => v.state!.seats.map((x) => x.kind))).toEqual(["human", "human", "bot", "bot"]);
    await vars(host.table, { LOBBY: realLobby });
    const level = (await host.latest()).seats[2].level;
    host.send({ t: "seat", seat: 2, bot: (level + 1) % 3 });
    await settle(60);
    const live = await inLobby((l) => l.live?.[host.table]);
    expect(live.accounts).toContain(guest.id);
  });
});
