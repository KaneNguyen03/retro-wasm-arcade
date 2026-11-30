import { describe, expect, it } from "vitest";
import { CLOCK } from "../src/tables/config";
import { evict, ignoreStaleCloses, Inner, resume, start } from "./connection-helpers";
import { advance, inside, Player, playOut, privateRoom, settle, skew } from "./tables-helpers";

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ACTIONS = ["actH", "actG", "closeH", "closeG", "resumeH", "resumeG", "tabG", "evict", "tick", "away", "window", "ping", "again"] as const;

const open = (p: Player) => p.ws !== null && p.closedWith === null;
const withoutWrites = (x: unknown) => JSON.stringify(x, (k, v) => (k === "writes" ? undefined : v));
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

async function presence(table: string): Promise<string[]> {
  return inside(table, (t: Inner) => {
    const s = t.state;
    if (!s) return [];
    return s.seats
      .filter((x: any) => x.kind === "human")
      .filter((x: any) => (x.offlineSince === null) !== t.ctx.getWebSockets(x.account).some((w: WebSocket) => w.readyState === WebSocket.OPEN))
      .map((x: any) => x.account);
  });
}

async function invariants(table: string, step: string): Promise<void> {
  const r = await inside(table, async (t: Inner) => {
    const s = t.state;
    const stored = await t.ctx.storage.get("state");
    const alarm = await t.ctx.storage.getAlarm();
    let replay: number | string | null = null;
    if (s?.phase === "playing") {
      try {
        t.dropGame();
        replay = t.table().seatView(0).history.length;
      } catch (e) {
        replay = String(e);
      }
    }
    return { s, stored, alarm, replay };
  });
  const { s, stored, alarm, replay } = r;
  const where = `after ${step}`;
  if (s && s.phase !== "closed") expect(alarm, `I1 ${where}`).not.toBeNull();
  expect(withoutWrites(stored ?? null), `I2 ${where}`).toBe(withoutWrites(s));
  if (!s) return;
  let off: string[] = [];
  for (let i = 0; i < 20; i++) {
    off = await presence(table);
    if (off.length === 0) break;
    await settle(25);
  }
  expect(off, `I3 ${where}`).toEqual([]);
  if (s.phase === "playing") expect(replay, `I4 ${where}`).toBe(s.hand.moves.length);
  const seated = s.seats.filter((x: any) => x.kind === "human").map((x: any) => x.account);
  const waiting = s.seats.filter((x: any) => x.next).map((x: any) => x.next.account);
  expect(new Set(seated).size, `I5 ${where}`).toBe(seated.length);
  expect(waiting.filter((a: string) => seated.includes(a)), `I5 ${where}`).toEqual([]);
  if (s.hand?.result) expect(sum(s.hand.result.units), `I6 ${where}`).toBe(0);
  expect(sum((s.tally ?? []).map((x: any) => x.units)), `I6 ${where}`).toBe(0);
}

async function fuzz(seed: number): Promise<void> {
  const [h0, g0] = await privateRoom(1);
  const table = h0.table;
  await start(h0);
  const handles = { H: h0, G: g0 };
  ignoreStaleCloses(h0);
  ignoreStaleCloses(g0);
  const gone = new Set<string>();
  const rnd = mulberry32(seed);
  const nearHold = () =>
    inside(table, (t: Inner) => {
      const offs = (t.state?.seats ?? []).filter((x: any) => x.kind === "human" && x.offlineSince !== null).map((x: any) => x.offlineSince);
      return offs.length > 0 && t.now() - Math.min(...offs) > CLOCK.seatHold - 20_000;
    });
  const comeBack = async (who: "H" | "G", p: Player) => {
    const held = await inside(table, (t) => !!t.state?.seats.some((x) => (x.kind === "human" && x.account === p.id) || x.next?.account === p.id));
    const r = await resume(p);
    if (r.status === 404) {
      expect(held, `${who} still held a seat but the resume was refused`).toBe(false);
      gone.add(who);
    } else expect(r.status).toBe(200);
    return r.status === 200;
  };
  for (let i = 0; i < 80; i++) {
    const action = ACTIONS[Math.floor(rnd() * ACTIONS.length)];
    const who = action.endsWith("H") ? "H" : "G";
    const p = handles[who];
    switch (action) {
      case "actH":
      case "actG":
        if (open(p)) await p.act();
        break;
      case "closeH":
      case "closeG":
        if (open(p)) p.close();
        break;
      case "resumeH":
      case "resumeG":
        if (!open(p) && !gone.has(who)) await comeBack(who, p);
        break;
      case "tabG": {
        if (gone.has("G")) break;
        const tab = new Player(g0.id, g0.key);
        tab.table = table;
        ignoreStaleCloses(tab);
        if (await comeBack("G", tab)) handles.G = tab;
        break;
      }
      case "evict":
        await evict(table);
        break;
      case "tick":
        await advance(table, 1_000);
        break;
      case "away":
        if (!(await nearHold())) await advance(table, CLOCK.away + 1);
        break;
      case "window":
        if (!(await nearHold())) await skew(table, 5_000);
        break;
      case "ping": {
        await skew(table, 1_000);
        const q = [handles.H, handles.G].find(open);
        q?.send({ t: "ping" });
        break;
      }
      case "again": {
        const s = await inside(table, (t) => t.state);
        if (s?.phase !== "results") break;
        const q = [handles.H, handles.G].find((x) => open(x) && s.seats.some((y) => y.kind === "human" && y.account === x.id && !y.ready));
        q?.send({ t: "again" });
        break;
      }
    }
    await settle(60);
    await invariants(table, `step ${i} (${action})`);
  }
  const connected = [handles.H, handles.G].filter(open);
  const s = await inside(table, (t) => t.state);
  const seated = (p: Player) => !!s?.seats.some((x) => x.kind === "human" && x.account === p.id);
  const players = connected.filter(seated);
  if (players.length > 0 && s?.phase === "playing") {
    const end = await playOut(table, players);
    expect(sum(end.result.units)).toBe(0);
  } else if (players.length === 0) {
    const live = async () => ["playing", "results"].includes((await inside(table, (t) => t.state?.phase)) ?? "");
    for (let i = 0; i < 100 && (await live()); i++) await advance(table, 2_000);
    expect([null, "waiting"]).toContain(await inside(table, (t) => t.state?.phase ?? null));
  } else {
    expect(["results", "waiting"]).toContain(s!.phase);
  }
}

describe("SV-C-16: random connection events", () => {
  for (const seed of [1, 2, 3]) {
    it(`seed ${seed}: never leave a live table without an alarm, presence out of step, or a hand that cannot be replayed`, () => fuzz(seed), 180_000);
  }
});
