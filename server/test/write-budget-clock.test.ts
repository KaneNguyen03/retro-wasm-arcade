import { runDurableObjectAlarm } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { TABLE_JOIN_PATH } from "../src/gen/proto";
import { AWAY_AFTER, CLOCK } from "../src/tables/config";
import { TABLE_LIMITS } from "../src/limits/budgets";
import { CALL, CHECK } from "../src/tables/rules";
import { drained, internals, snapshot } from "./seams";
import { Msg, plainDeals, Player, settle, stubOf } from "./tables-helpers";

const THINK_MS = 2_000;
const AGAIN_MS = 3_000;
const ALARM_FLOOR_MS = 500;

interface Wait {
  kind: "bot" | "stand-in" | "auto" | "person";
  seat: number;
  hand: number;
  waited: number;
}

interface HandCost {
  rows: number;
  alarmsSet: number;
  alarmRuns: number;
  messages: number;
  metered: number;
  moves: number;
}

interface Clock {
  at: number;
}

function cardsOf(mask: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < 52; i++) if (Math.floor(mask / 2 ** i) % 2 === 1) out.push(i);
  return out;
}

function moveFor(s: Msg): Record<string, unknown> {
  const h = s.hand;
  if (s.game === "poker") return { t: "act", move: h.toCall > 0 ? CALL : CHECK, ply: h.ply };
  const mine = cardsOf(h.mine);
  if (!h.trick) {
    const must = h.mustInclude ? cardsOf(h.mustInclude)[0] : undefined;
    return { t: "play", cards: 2 ** (must ?? mine[0]), ply: h.ply };
  }
  const led = cardsOf(h.trick.cards);
  const higher = led.length === 1 ? mine.find((c) => c > led[0]) : undefined;
  return higher === undefined ? { t: "pass", ply: h.ply } : { t: "play", cards: 2 ** higher, ply: h.ply };
}

function handNumber(s: Msg): number | undefined {
  return s.result?.n ?? s.hand?.n;
}

function seen(s: Msg): string {
  const dealt = s.phase === "playing" || s.phase === "results";
  return `${s.phase}:${dealt ? (s.hand?.ply ?? s.result?.plies) : "-"}`;
}

async function onTheClock<R>(f: (clock: Clock) => Promise<R>): Promise<R> {
  const real = Date.now;
  const clock = { at: real() + 3_600_000 };
  Date.now = () => clock.at;
  try {
    return await f(clock);
  } finally {
    Date.now = real;
  }
}

class ClockedTable {
  readonly timers: { at: number; f: () => void }[] = [];
  readonly count = { alarmsSet: 0, alarmRuns: 0, messages: 0 };
  readonly unguarded: string[] = [];
  readonly hands: HandCost[] = [];
  readonly waits: Wait[] = [];
  readonly idle = new Set<Player>();
  farthestInPlay = 0;
  seated = true;
  private planned = new Map<Player, { key: string; at: number }>();
  private done = new Set<string>();
  private counted = new Set<number>();
  private last = { rows: 0, alarmsSet: 0, alarmRuns: 0, messages: 0 };

  private constructor(
    readonly game: "tien_len" | "poker",
    readonly ps: Player[],
    readonly clock: Clock,
  ) {}

  static async open(game: "tien_len" | "poker", people: number, clock: Clock, idle = 0): Promise<ClockedTable> {
    const ps = [await Player.make()];
    await ps[0].join("/v1/tables/rooms", { room: "standard", game });
    for (let i = 1; i < people; i++) {
      const p = await Player.make();
      expect((await p.join(TABLE_JOIN_PATH, { code: ps[0].state.code, game })).status).toBe(200);
      ps.push(p);
    }
    await plainDeals(ps[0].table);
    const sim = new ClockedTable(game, ps, clock);
    for (const p of ps.slice(people - idle)) sim.idle.add(p);
    const { timers, count, waits } = sim;
    await internals(sim.table, (t: any) => {
      const move = t.move.bind(t);
      t.move = (seat: number, m: number, bot: boolean) => {
        const h = t.state.hand;
        const kind: Wait["kind"] = t.state.seats[seat].kind === "bot" ? "bot" : bot ? "stand-in" : t.autoKey === t.gameKey && t.autoPlay === m ? "auto" : "person";
        const wait = { kind, seat, hand: h.n, waited: t.now() - h.turnSince };
        const refused = move(seat, m, bot);
        if (!refused) waits.push(wait);
        return refused;
      };
      t.env = { ...t.env, TABLE_STAKES: "off" };
      t.later = (ms: number, f: () => void) => {
        timers.push({ at: Date.now() + ms, f });
      };
      const storage = t.ctx.storage;
      const setAlarm = storage.setAlarm.bind(storage);
      storage.setAlarm = (at: number) => {
        count.alarmsSet += 1;
        return setAlarm(at);
      };
      t.writes = 0;
    });
    await sim.guarded();
    return sim;
  }

  get table(): string {
    return this.ps[0].table;
  }

  send(p: Player, msg: Record<string, unknown>): void {
    p.send(msg);
    this.count.messages += 1;
  }

  async live(): Promise<boolean> {
    return snapshot(this.table, (v) => v.state !== null && v.state.phase !== "closed");
  }

  async alarm(): Promise<number | null> {
    return snapshot(this.table, (v) => v.alarm());
  }

  private async guarded(): Promise<number | null> {
    const { alarm, live, playing } = await snapshot(this.table, async (v) => ({
      alarm: (await v.alarm()) as number | null,
      live: v.state !== null && v.state.phase !== "closed",
      playing: v.state?.phase === "playing",
    }));
    if (live && alarm === null) this.unguarded.push(`no alarm at +${this.clock.at} (${this.seated ? seen(this.ps[0].state) : "nobody seated"})`);
    if (playing && alarm !== null) this.farthestInPlay = Math.max(this.farthestInPlay, alarm - this.clock.at);
    return alarm;
  }

  private async synced(): Promise<void> {
    await settle();
    await drained(this.table);
    if (!this.seated) return;
    for (let i = 0; i < 200; i++) {
      const want = await snapshot(this.table, (v) => {
        const s = v.state;
        if (!s) return null;
        const dealt = s.phase === "playing" || s.phase === "results";
        return `${s.phase}:${dealt ? s.hand!.moves.length : "-"}`;
      });
      if (want === null || this.ps.every((p) => seen(p.state) === want)) return;
      await settle(10);
    }
    throw new Error("the pages never caught up with the table");
  }

  private plan(): void {
    for (const p of this.ps) {
      const s = p.state;
      let key: string | null = null;
      let wait = 0;
      if (s.phase === "results" && s.result) {
        key = `again:${handNumber(s)}`;
        wait = AGAIN_MS;
      } else if (s.phase === "playing" && s.hand && s.hand.turn === s.you && !s.hand.auto) {
        key = `${s.hand.n}:${s.hand.ply}`;
        wait = THINK_MS + ((s.hand.ply * 7_919) % 500);
      }
      if (!this.seated || this.idle.has(p) || key === null || this.done.has(key + p.id)) this.planned.delete(p);
      else if (this.planned.get(p)?.key !== key) this.planned.set(p, { key, at: this.clock.at + wait });
    }
  }

  async start(): Promise<void> {
    this.send(this.ps[0], { t: "start" });
    await this.synced();
  }

  async step(): Promise<void> {
    this.plan();
    const alarm = await this.guarded();
    this.timers.sort((a, b) => a.at - b.at);
    const person = [...this.planned.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    const next = Math.min(this.timers[0]?.at ?? Infinity, alarm ?? Infinity, person?.[1].at ?? Infinity);
    if (next === Infinity) throw new Error(`the table stalled: ${JSON.stringify(this.ps[0].state).slice(0, 300)}`);
    this.clock.at = Math.max(this.clock.at, next);
    if (this.timers.length > 0 && this.timers[0].at === next) {
      const timer = this.timers.shift()!;
      await internals(this.table, async (t: any) => {
        timer.f();
        await t.queue;
      });
    } else if (alarm !== null && alarm === next) {
      this.count.alarmRuns += 1;
      await runDurableObjectAlarm(stubOf(this.table));
    } else {
      const [p, plan] = person!;
      this.planned.delete(p);
      this.done.add(plan.key + p.id);
      const s = p.state;
      this.send(p, s.phase === "results" ? { t: "again" } : moveFor(s));
    }
    await this.synced();
    await this.guarded();
  }

  private async tally(): Promise<void> {
    const s = this.ps[0].state;
    const n = handNumber(s);
    if (s.phase !== "results" || n === undefined || this.counted.has(n)) return;
    this.counted.add(n);
    const { rows, metered, moves } = await snapshot(this.table, (v) => ({ rows: v.written, metered: v.state!.hand!.writes ?? 0, moves: v.state!.hand!.moves.length }));
    this.hands.push({
      rows: rows - this.last.rows,
      alarmsSet: this.count.alarmsSet - this.last.alarmsSet,
      alarmRuns: this.count.alarmRuns - this.last.alarmRuns,
      messages: this.count.messages - this.last.messages,
      metered,
      moves,
    });
    this.last = { rows, ...this.count };
  }

  async play(hands: number): Promise<HandCost[]> {
    for (let guard = 0; guard < 5_000 && this.hands.length < hands; guard++) {
      await this.step();
      await this.tally();
    }
    if (this.hands.length < hands) throw new Error("the hands did not end");
    return this.hands;
  }

  async leaveAndClose(): Promise<void> {
    for (const p of this.ps) this.send(p, { t: "leave" });
    this.seated = false;
    await this.synced();
    await this.guarded();
    for (let guard = 0; guard < 100 && (await this.live()); guard++) await this.step();
  }
}

function summary(label: string, hands: HandCost[]): string {
  const avg = (k: keyof HandCost) => (hands.reduce((a, h) => a + h[k], 0) / hands.length).toFixed(1);
  const each = hands.map((h) => `${h.rows} rows (${h.alarmsSet} alarms set, ${h.alarmRuns} alarm runs, ${h.messages} messages, metered ${h.metered}, ${h.moves} moves)`).join("; ");
  return `${label}: avg ${avg("rows")} rows, ${avg("alarmsSet")} alarms set, ${avg("alarmRuns")} alarm runs a hand: ${each}`;
}

const average = (hands: HandCost[], k: keyof HandCost) => hands.reduce((a, h) => a + h[k], 0) / hands.length;

function onTime(sim: ClockedTable): Record<Wait["kind"], number> {
  const seen = { bot: 0, "stand-in": 0, auto: 0, person: 0 };
  const standIns = new Map<string, number>();
  for (const w of sim.waits) {
    seen[w.kind] += 1;
    let due: number;
    if (w.kind === "bot") due = CLOCK.bot;
    else if (w.kind === "auto") due = CLOCK.auto;
    else if (w.kind === "stand-in") {
      const k = standIns.get(`${w.hand}:${w.seat}`) ?? 0;
      standIns.set(`${w.hand}:${w.seat}`, k + 1);
      due = k < AWAY_AFTER ? CLOCK.turn[sim.game] : CLOCK.away;
    } else continue;
    expect(w.waited, `${w.kind} at seat ${w.seat} in hand ${w.hand}`).toBeGreaterThanOrEqual(due);
    expect(w.waited, `${w.kind} at seat ${w.seat} in hand ${w.hand}`).toBeLessThan(due + ALARM_FLOOR_MS);
  }
  return seen;
}

describe("storage writes per hand on a simulated real clock: bot timers and alarms fire when due, people think 2 to 2.5 s", () => {
  it("one player and three bots at Tiến lên: no hand is metered as two, few alarm runs", async () => {
    const sim = await onTheClock(async (clock) => {
      const t = await ClockedTable.open("tien_len", 1, clock);
      await t.start();
      await t.play(3);
      return t;
    });
    console.log(summary("Tiến lên, one player and three bots", sim.hands), onTime(sim));
    expect(sim.unguarded).toEqual([]);
    expect(average(sim.hands, "rows")).toBeLessThanOrEqual(60);
    for (const h of sim.hands) {
      expect(h.metered).toBeLessThanOrEqual(TABLE_LIMITS.writesPerHand);
      expect(h.alarmRuns).toBeLessThanOrEqual(8);
    }
  });

  it("one player and five bots at Poker", async () => {
    const sim = await onTheClock(async (clock) => {
      const t = await ClockedTable.open("poker", 1, clock);
      await t.start();
      await t.play(3);
      return t;
    });
    console.log(summary("Poker, one player and five bots", sim.hands), onTime(sim));
    expect(sim.unguarded).toEqual([]);
    expect(average(sim.hands, "rows")).toBeLessThanOrEqual(20);
    for (const h of sim.hands) expect(h.alarmRuns).toBeLessThanOrEqual(3);
  });

  it("four people at Tiến lên: about a write per move", async () => {
    const sim = await onTheClock(async (clock) => {
      const t = await ClockedTable.open("tien_len", 4, clock);
      await t.start();
      await t.play(1);
      return t;
    });
    console.log(summary("Tiến lên, four people", sim.hands), onTime(sim));
    expect(sim.unguarded).toEqual([]);
    const [h] = sim.hands;
    expect(h.rows).toBeLessThanOrEqual(h.moves + 20);
    expect(h.alarmsSet).toBeLessThanOrEqual(16);
  });
});

describe("the alarm on a simulated real clock", () => {
  for (const game of ["tien_len", "poker"] as const) {
    it(`${game}: one alarm is pending at every step from the room's opening to its close, never more than a turn ahead during a hand, and none after`, async () => {
      const sim = await onTheClock(async (clock) => {
        const t = await ClockedTable.open(game, 1, clock);
        await t.start();
        await t.play(2);
        await t.leaveAndClose();
        return t;
      });
      expect(sim.unguarded).toEqual([]);
      onTime(sim);
      expect(sim.farthestInPlay).toBeGreaterThan(0);
      expect(sim.farthestInPlay).toBeLessThanOrEqual(CLOCK.turn[game]);
      expect(await sim.live()).toBe(false);
      expect(await sim.alarm()).toBeNull();
    });
  }
});

describe("turns on a simulated real clock keep their times: a bot's pause, a person's turn, away, auto-finish", () => {
  for (const game of ["tien_len", "poker"] as const) {
    it(`${game}: two people and bots, one of them never moves`, async () => {
      const sim = await onTheClock(async (clock) => {
        const t = await ClockedTable.open(game, 2, clock, 1);
        await t.start();
        await t.play(2);
        return t;
      });
      const seen = onTime(sim);
      console.log(`${game}, one person idle:`, seen);
      expect(sim.unguarded).toEqual([]);
      expect(seen.bot).toBeGreaterThan(0);
      if (game === "poker") expect(seen["stand-in"]).toBeGreaterThan(0);
      else {
        expect(seen["stand-in"]).toBeGreaterThan(AWAY_AFTER);
        expect(seen.auto).toBeGreaterThan(0);
      }
    });
  }
});
