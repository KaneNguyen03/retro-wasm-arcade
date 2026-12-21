// Storage writes per hand (state saves and alarms, `CardTable.writes`): the
// free plan's scarcest resource (docs/online-tables.md). One player against
// bots in a private room, from START to the results, for each game; Poker
// must stay near Tiến lên.
import { env, runDurableObjectAlarm } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { TABLE_JOIN_PATH } from "../src/gen/proto";
import { CLOCK } from "../src/tables/config";
import { TABLE_LIMITS } from "../src/limits/budgets";
import { utcDayOf } from "../src/shared/time";
import { billed, meterOf, tableWritesSentBy } from "./connection-helpers";
import { internals, snapshot, timers } from "./seams";
import { advance, plainDeals, Player, playOut, settle, skew, stubOf } from "./tables-helpers";
import { CALL, CHECK } from "../src/tables/rules";

async function started(game: "tien_len" | "poker"): Promise<Player> {
  const p = await Player.make();
  await p.join("/v1/tables/rooms", { room: "standard", game });
  if (game === "tien_len") await plainDeals(p.table);
  else
    await timers(p.table, (ms, f, c) => {
      c.skew += ms;
      setTimeout(f, 0);
    });
  await internals(p.table, (t) => {
    t.writes = 0;
  });
  p.send({ t: "start" });
  await settle(60);
  return p;
}

async function pokerOut(p: Player): Promise<void> {
  for (let i = 0; i < 400; i++) {
    const s = await p.latest();
    if (s.phase === "results") return;
    if (s.phase === "playing" && s.hand.turn === s.you) {
      p.send({ t: "act", move: s.hand.toCall > 0 ? CALL : CHECK, ply: s.hand.ply });
      await settle();
      await skew(p.table, 1_000);
    } else await advance(p.table, 1_000);
  }
  throw new Error("the Poker hand did not end");
}

describe("storage writes per hand", () => {
  it("Poker's hand costs about what Tiến lên's does", async () => {
    const tl: number[] = [];
    const pk: number[] = [];
    for (let k = 0; k < 3; k++) {
      const a = await started("tien_len");
      await playOut(a.table, [a]);
      tl.push(await snapshot(a.table, (v) => v.written));
      a.close();
      const b = await started("poker");
      await pokerOut(b);
      pk.push(await snapshot(b.table, (v) => v.written));
      b.close();
    }
    const avg = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;
    console.log(`writes per hand (one player, bots): Tiến lên ${tl.join(", ")} (avg ${avg(tl).toFixed(0)}); Poker six seats ${pk.join(", ")} (avg ${avg(pk).toFixed(0)})`);
    expect(avg(tl)).toBeLessThanOrEqual(20);
    expect(avg(pk)).toBeLessThanOrEqual(15);
    expect(avg(pk)).toBeLessThanOrEqual(Math.max(80, avg(tl) * 1.25));
  });
});

describe("four people at one Tiến lên table (code re-check B and D)", () => {
  async function fourHumans(): Promise<Player[]> {
    const ps = [await Player.make(), await Player.make(), await Player.make(), await Player.make()];
    const r = await ps[0].join("/v1/tables/rooms", { room: "standard" });
    for (const p of ps.slice(1)) expect((await p.join(TABLE_JOIN_PATH, { code: r.data.code })).status).toBe(200);
    await plainDeals(ps[0].table);
    await internals(ps[0].table, (t) => {
      t.writes = 0;
    });
    ps[0].send({ t: "start" });
    await settle(60);
    return ps;
  }

  it("alarms that run early (kept from an earlier deadline) never trip the alarm safety net", async () => {
    const ps = await fourHumans();
    const table = ps[0].table;
    const s = await ps[0].latest();
    expect(s.phase).toBe("playing");
    // Forty alarm runs in a row during a person's 20 s turn: each finds nothing due.
    for (let i = 0; i < 40; i++) await runDurableObjectAlarm(stubOf(table));
    const { runs, at } = await internals(table, async (t: any) => ({ runs: t.alarmRuns.n, at: await t.ctx.storage.getAlarm() }));
    expect(runs).toBe(0);
    // The alarm is still the turn's deadline, not pushed a minute away.
    expect(at).not.toBeNull();
    expect(at - Date.now()).toBeLessThan(CLOCK.turn.tien_len + 2_000);
    for (const p of ps) p.close();
  });

  it("a fast hand of four people plays through without a stall and is metered", async () => {
    const ps = await fourHumans();
    const table = ps[0].table;
    const counted = async () => ((await env.DB.prepare("SELECT hands FROM table_hands WHERE account_id = ?").bind(ps[0].id).first<{ hands: number }>())?.hands ?? 0);
    const day = await snapshot(table, (v) => utcDayOf(v.now));
    const before = await counted();
    const sent = await tableWritesSentBy(table);
    const start = await meterOf(table);
    const end = await playOut(table, ps);
    expect(end.phase).toBe("results");
    const { writes, runs, moves } = await internals(table, (t: any) => ({ writes: t.state.hand.writes, runs: t.alarmRuns.n, moves: t.state.hand.moves.length }));
    const after = await counted();
    console.log(`four people at Tiến lên: ${moves} moves, ${writes} writes, counted as ${after - before + 1} hands; empty alarm runs ${runs}`);
    expect(runs).toBeLessThan(5);
    // One hand counted at the deal (before `before`), the rest at its end.
    expect(after - before).toBe(Math.max(1, Math.ceil(writes / 80)) - 1);
    const meter = await meterOf(table);
    expect(sent.every((x) => x.day === day)).toBe(true);
    expect(billed(sent) + meter.unbilled - start.unbilled).toBe(meter.written - start.written);
    expect(billed(sent)).toBeGreaterThanOrEqual(writes - TABLE_LIMITS.writesBilledEvery);
    for (const p of ps) p.close();
  });
});
