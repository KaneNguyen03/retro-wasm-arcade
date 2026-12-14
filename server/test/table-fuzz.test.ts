import { env } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { CLOCK, SOCKET_LIMITS } from "../src/tables/config";
import { CALL, CHECK, FOLD, Hand, PASS } from "../src/tables/rules";
import type { HandState, TableState } from "../src/tables/table";
import { resume } from "./connection-helpers";
import { DAILY_POINTS } from "../src/gen/proto";
import { clock, drained, drawSeeds, legalMoves, seeds, snapshot, timers } from "./seams";
import { advance, coins, Msg, mulberry32, Player, settle, skew, until } from "./tables-helpers";

type Rnd = () => number;

const pick = <T>(rnd: Rnd, xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const lowest = (mask: number): number => Number(BigInt(mask) & -BigInt(mask));
const DECK = (1n << 52n) - 1n;
const LEAKABLE = 2 ** 20;
const MALFORMED = ["{", "null", "[]", '"play"', '{"t":7}', '{"t":"pass"}', '{"t":"play","cards":"1","ply":0}', '{"t":"play","cards":1.5,"ply":0}', '{"t":"play","cards":-4,"ply":0}', `{"t":"play","cards":${2 ** 52},"ply":0}`, '{"t":"act","move":-3,"ply":0}', `{"t":"${"x".repeat(40)}"}`, '{"__proto__":{"t":"play"},"t":"pass","ply":"0"}', "[".repeat(500)];
const HOSTILE = ["out_of_turn", "stale", "not_held", "malformed", "oversized", "double_join", "second_tab", "race", "drop", "leave"] as const;
const REFUSED = new Set<string>(["out_of_turn", "stale", "not_held", "malformed"]);

interface Run {
  table: string;
  rnd: Rnd;
  poker: boolean;
  players: Player[];
  sockets: Player[];
  idle: Player | null;
  left: Map<string, number>;
  seeds: string[];
  coins0: Map<string, number>;
}

const seatOf = (s: TableState, id: string) => s.seats.findIndex((x) => x.kind === "human" && x.account === id);
const live = (r: Run) => r.players.filter((p) => !r.left.has(p.id) && p.ws !== null && p.closedWith === null);
const stateOf = (table: string) => snapshot(table, (v) => v.state!);
const tableState = (r: Run) => stateOf(r.table);

async function soon(done: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 2_000; i++) {
    if (done()) return;
    await settle(1);
  }
  throw new Error(`waited in vain for ${what}`);
}

async function calm(r: Run): Promise<{ s: TableState; turn: number }> {
  for (let i = 0; i < 2_000; i++) {
    await drained(r.table);
    const now = await snapshot(r.table, (v) => ({ s: v.state!, turn: v.state!.phase === "playing" ? (v.hand(0).turn as number) : -1 }));
    if (now.turn < 0 || now.s.seats[now.turn].kind === "human") return now;
    await settle(1);
  }
  throw new Error("the bots never stopped");
}

async function seen(p: Player, s: TableState): Promise<Msg> {
  let m: Msg | undefined;
  const plies = s.hand?.moves.length;
  await soon(() => {
    m = [...p.inbox].reverse().find((x) => x.t === "state");
    return !!m && (m.phase !== "playing" || m.hand?.ply === plies);
  }, "the table's state at the player");
  return m!;
}

function message(r: Run, move: number, ply: number): Msg {
  if (r.poker) return { t: "act", move, ply };
  return move === PASS ? { t: "pass", ply } : { t: "play", cards: move, ply };
}

async function legal(r: Run, s: Msg): Promise<number[]> {
  if (!r.poker) return legalMoves(r.table, s.you);
  const h = s.hand;
  return [FOLD, h.toCall === 0 ? CHECK : CALL, ...(h.canRaise ? [Math.min(h.minRaise, h.maxRaise), h.maxRaise] : [])];
}

async function open(seed: number, poker: boolean): Promise<Run> {
  const rnd = mulberry32(seed);
  const deals = mulberry32(seed ^ 0x5eed);
  const n = 2 + Math.floor(rnd() * 3);
  const players: Player[] = [];
  for (let i = 0; i < n; i++) players.push(await Player.make({ aged: !poker && rnd() < 0.8 }));
  const [host, ...guests] = players;
  await host.join("/v1/tables/rooms", poker ? { room: "standard", game: "poker", seats: Math.min(6, n + 1) } : { room: "standard" });
  const r: Run = { table: host.table, rnd, poker, players, sockets: [...players], idle: null, left: new Map(), seeds: [], coins0: new Map() };
  for (const p of players) r.coins0.set(p.id, await coins(p.id));
  await seeds(r.table, () => {
    const s = BigInt(Math.floor(deals() * 2 ** 53));
    r.seeds.push(String(s));
    return s;
  });
  await timers(r.table, (ms, run, c) => {
    c.skew += ms;
    setTimeout(run, 0);
  });
  await clock(r.table, (c) => c.hold(Math.ceil(c.now() / 10_000) * 10_000 + 1 - c.skew));
  for (const g of guests) await g.join(`/v1/tables/rooms/${host.state.code}`);
  const empty = (await host.latest()).seats.findIndex((x: Msg) => x.kind === "empty");
  if (empty >= 0 && rnd() < 0.5) host.send({ t: "seat", seat: empty, bot: 0 });
  if (n > 2 && rnd() < 0.6) {
    r.idle = guests[guests.length - 1];
    r.idle.send({ t: "auto", on: false });
  }
  await settle();
  host.send({ t: "start" });
  await until(async () => (await tableState(r)).phase !== "waiting", "the first deal");
  return r;
}

async function reconnect(r: Run, p: Player): Promise<void> {
  expect((await resume(p)).status, "a held seat resumes").toBe(200);
  if (p === r.idle) p.send({ t: "auto", on: false });
}

async function honest(r: Run, p: Player, now: TableState): Promise<void> {
  const s = await seen(p, now);
  if (s.phase !== "playing" || s.hand.turn !== s.you) return;
  const from = p.inbox.length;
  const moves = await legal(r, s);
  p.send(message(r, pick(r.rnd, moves), s.hand.ply));
  await soon(() => p.inbox.length > from, "the answer to a move");
  await drained(r.table);
  const refused = p.inbox.slice(from).filter((m) => m.t === "refused");
  const passedFirst = moves.length === 1 && moves[0] === PASS && refused.every((m) => m.reason === "stale");
  expect(passedFirst ? [] : refused, "an honest move").toEqual([]);
}

async function hostile(r: Run, now: TableState): Promise<void> {
  const p = pick(r.rnd, live(r));
  const s = await seen(p, now);
  if (s.phase !== "playing" || s.you < 0) return;
  const ply = s.hand.ply;
  const before = now.hand!.moves.length;
  const kind = pick(r.rnd, HOSTILE);
  const from = p.inbox.length;
  switch (kind) {
    case "out_of_turn":
      if (s.hand.turn === s.you) return;
      p.send({ ...message(r, r.poker ? CALL : lowest(s.hand.mine) || 1, ply), seat: s.hand.turn });
      break;
    case "stale":
      if (s.hand.turn !== s.you || p === r.idle) return;
      p.send(message(r, pick(r.rnd, await legal(r, s)), ply > 0 && r.rnd() < 0.5 ? ply - 1 : ply + 1));
      break;
    case "not_held":
      p.send(message(r, r.poker ? pick(r.rnd, [0, 10 ** 7, s.hand.maxRaise + 1]) : lowest(Number(DECK & ~BigInt(s.hand.mine) & ~BigInt(s.hand.played))), ply));
      break;
    case "malformed":
      p.ws!.send(pick(r.rnd, MALFORMED));
      break;
    case "oversized":
      p.ws!.send(r.rnd() < 0.5 ? "x".repeat(SOCKET_LIMITS.maxBytes + 1) : new Uint8Array(8));
      await until(() => p.closedWith !== null, "the close of an oversized message");
      await reconnect(r, p);
      break;
    case "double_join":
      if ((await p.join(`/v1/tables/rooms/${s.code}`)).status === 200 && p === r.idle) p.send({ t: "auto", on: false });
      break;
    case "second_tab": {
      const moves = s.hand.turn === s.you && p !== r.idle ? await legal(r, s) : [];
      if (moves.length > 0) {
        p.send(message(r, pick(r.rnd, moves), ply));
        await soon(() => p.inbox.length > from, "the first socket's move");
      }
      const tab = new Player(p.id, p.key);
      tab.table = r.table;
      if ((await resume(tab)).status !== 200) break;
      if (moves.length > 0) {
        const at = tab.inbox.length;
        tab.send(message(r, pick(r.rnd, moves), ply));
        await soon(() => tab.inbox.slice(at).some((m) => m.t === "refused"), "the second socket's replay refused");
      }
      r.players[r.players.indexOf(p)] = tab;
      r.sockets.push(tab);
      if (p === r.idle) {
        r.idle = tab;
        tab.send({ t: "auto", on: false });
      }
      break;
    }
    case "race": {
      if (s.hand.turn !== s.you || p === r.idle) return;
      const moves = await legal(r, s);
      if (moves.length === 1 && moves[0] === PASS) return;
      p.send(message(r, pick(r.rnd, moves), ply));
      p.send(message(r, pick(r.rnd, moves), ply));
      await soon(() => p.inbox.slice(from).some((m) => m.t === "refused"), "the second move's refusal");
      await drained(r.table);
      expect(p.inbox.slice(from).filter((m) => m.t === "refused").length, "two moves at one ply").toBe(1);
      break;
    }
    case "drop":
      p.close();
      await settle();
      await reconnect(r, p);
      break;
    case "leave":
      if (live(r).length < 3 || p === r.idle) return;
      p.send({ t: "leave" });
      r.left.set(p.id, s.hand.n);
      break;
  }
  if (REFUSED.has(kind)) await soon(() => p.inbox.length > from || p.closedWith !== null, `the answer to ${kind}`);
  await drained(r.table);
  const after = await tableState(r);
  expect(after.seats.filter((x) => x.kind === "human" && x.account === p.id).length, `${kind}: one seat per person`).toBeLessThanOrEqual(1);
  if (REFUSED.has(kind)) {
    expect(after.hand!.moves.length, `${kind} changed the hand`).toBe(before);
    expect(p.inbox.slice(from).some((m) => m.t === "refused" || m.t === "error"), `${kind} got an answer`).toBe(true);
  }
  await skew(r.table, 2_500);
}

async function playHand(r: Run): Promise<void> {
  for (let guard = 0; guard < 400; guard++) {
    if ((await calm(r)).turn < 0) return;
    if (r.rnd() < 0.5) await hostile(r, (await calm(r)).s);
    const { s, turn } = await calm(r);
    if (turn < 0) return;
    const mover = live(r).find((p) => seatOf(s, p.id) === turn);
    if (mover && mover !== r.idle && !s.seats[turn].left) await honest(r, mover, s);
    else await advance(r.table, CLOCK.turn[r.poker ? "poker" : "tien_len"] + 1);
  }
  throw new Error("the hand did not end");
}

function secrets(r: Run, h: HandState, holes: number[]): number[][] {
  if (r.poker) return holes.map((x) => [x]);
  const shown = new Set(h.moves.map(([, mv]) => mv));
  return h.result!.hands!.map((left, seat) => {
    const plays = h.moves.filter(([by, mv]) => by === seat && mv !== PASS).map(([, mv]) => mv);
    let held = plays.reduce((a, b) => a + b, left);
    return [held, ...plays.map((mv) => (held -= mv))].filter((x) => !shown.has(x));
  });
}

function wire(r: Run, h: HandState, holes: number[]): void {
  const secret = secrets(r, h, holes);
  for (const p of r.sockets) {
    for (const text of p.log) {
      for (const seed of r.seeds) expect(text.includes(seed), "a deal's seed on the wire").toBe(false);
      expect(text, "a seed or deck key on the wire").not.toMatch(/"(seed|deck)"/);
      const m = JSON.parse(text);
      if (m.t !== "state" || m.phase !== "playing" || m.hand?.n !== h.n) continue;
      expect(text.includes('"hands"'), "every hand shown before the end").toBe(false);
      const numbers = new Set((text.match(/\d+/g) ?? []).map(Number));
      secret.forEach((masks, seat) => {
        if (seat === m.you) return;
        for (const x of masks) expect(x >= LEAKABLE && numbers.has(x), `seat ${m.you} was sent seat ${seat}'s cards`).toBe(false);
      });
      if (r.poker) {
        expect([0, holes[m.you] ?? 0], "a Poker seat's own cards").toContain(m.hand.mine);
        expect(m.hand.shown.every((x: number, j: number) => j === m.you || x === 0), "hole cards shown during play").toBe(true);
      }
    }
  }
}

async function points(r: Run, h: HandState): Promise<void> {
  await until(async () => ((await tableState(r)).credits ?? []).length === 0, "the hand's points banked");
  const banked = (await tableState(r)).hand!;
  const credits = (await env.DB.prepare("SELECT account_id AS id, earned, points, (SELECT day_points FROM accounts WHERE id = account_id) AS day FROM hand_points WHERE hand = ?").bind(h.key).all<{ id: string; earned: number; points: number; day: number }>()).results;
  const rows = credits.map((x) => x.id);
  const earners = (h.earned ?? []).flatMap((e, i) => (e > 0 ? [h.owners![i]!] : []));
  expect(rows.sort(), "a hand's credit is banked whole, once").toEqual(earners.sort());
  for (const c of credits) {
    const seat = h.owners!.indexOf(c.id);
    expect([c.earned, c.points, banked.credited?.[seat]], "a credit banks what the hand earned, less only the daily cap, and says so").toEqual([h.earned![seat], c.day >= DAILY_POINTS ? c.points : c.earned, c.points]);
  }
  const atDeal = h.moves.length === 0 ? h.owners![h.result!.finish[0]] : null;
  for (const id of rows) {
    expect(id === r.idle?.id && id !== atDeal, "points for a seat that never moved").toBe(false);
    expect(r.left.get(id), "points for a seat that left").not.toBe(h.n);
  }
  for (const id of r.coins0.keys()) {
    const sum = async (sql: string) => (await env.DB.prepare(sql).bind(id).first<{ n: number }>())!.n;
    const banked = await sum("SELECT COALESCE(SUM(points), 0) AS n FROM hand_points WHERE account_id = ?");
    expect([await sum("SELECT total AS n FROM accounts WHERE id = ?"), await sum("SELECT COALESCE(SUM(points), 0) AS n FROM weekly WHERE account_id = ?")], "total and weekly points are the sum of the credits").toEqual([banked, banked]);
  }
}

async function money(r: Run, h: HandState, before: Map<string, number>): Promise<void> {
  let total = 0;
  for (const [id, start] of r.coins0) {
    const rows = (await env.DB.prepare("SELECT amount, balance_after AS after FROM coin_ledger WHERE account_id = ? ORDER BY id").bind(id).all<{ amount: number; after: number }>()).results;
    let balance = start;
    for (const x of rows) {
      balance += x.amount;
      expect(x.after, "balance_after chains").toBe(balance);
      expect(balance).toBeGreaterThanOrEqual(0);
    }
    expect(await coins(id), "the ledger ends at the balance").toBe(balance);
    total += balance - start;
  }
  expect(total, "coins at the table sum to zero").toBe(0);
  for (const st of h.staked) expect(h.result!.coins[st.seat], "a seat's coins are its balance's change").toBe((await coins(st.account)) - before.get(st.account)!);
  if (h.ref) expect(await env.DB.prepare("SELECT settles, COALESCE(guard_off, 0) AS off FROM coin_hands WHERE ref = ?").bind(h.ref).first(), "a hand settles once").toEqual({ settles: 1, off: 0 });
}

async function nextHand(r: Run, n: number): Promise<boolean> {
  for (const p of live(r)) p.send({ t: "again" });
  for (let i = 0; i < 3; i++) {
    await settle();
    await drained(r.table);
    const s = await tableState(r);
    if ((s.hand?.n ?? 0) > n) return true;
    if (s.phase === "waiting") return false;
    await advance(r.table, CLOCK.resultsPrivate + 1);
  }
  return false;
}

async function fuzz(seed: number, poker: boolean, hands: number): Promise<void> {
  const r = await open(seed, poker);
  let before = new Map(r.coins0);
  for (let n = 1; n <= hands; n++) {
    await playHand(r);
    await until(async () => (await tableState(r)).phase === "results", "the results");
    const s = await tableState(r);
    const h = s.hand!;
    expect(h.result!.units.reduce((a, b) => a + b, 0), "a zero-sum hand").toBe(0);
    const holes = poker ? await snapshot(r.table, (v) => s.seats.map((_, i) => v.hand(i).mine as number)) : [];
    wire(r, h, holes);
    if (!poker) await points(r, h);
    await money(r, h, before);
    before = new Map(await Promise.all([...r.coins0.keys()].map(async (id) => [id, await coins(id)] as const)));
    if (n < hands && !(await nextHand(r, n))) return;
  }
}

describe("the bot squad at a table (docs/fuzz.md)", () => {
  it("Tiến lên, seed 5: honest, idle and hostile players; cards, points and coins hold", () => fuzz(5, false, 2), 120_000);
  it("Poker, seed 3: honest, idle and hostile players; no hole card leaks", () => fuzz(3, true, 2), 120_000);

  it("a table deals from crypto.getRandomValues, never a caller's seed; about 1 first hand in 22 is won at the deal", async () => {
    const [host, guest] = [await Player.make(), await Player.make()];
    const spy = vi.spyOn(crypto, "getRandomValues");
    try {
      await host.join("/v1/tables/rooms", { room: "beginner", seed: "7" });
      await guest.join(`/v1/tables/rooms/${host.state.code}`, { seed: "7" });
      host.send({ t: "start", seed: "7" });
      await until(async () => (await stateOf(host.table)).phase !== "waiting", "the deal");
      const dealt = (await stateOf(host.table)).hand!.seed;
      const drawn = spy.mock.calls.flatMap(([a]) => (a instanceof BigUint64Array ? [String(a[0])] : []));
      expect(drawn, "the deal's seed came from crypto.getRandomValues").toContain(dealt);
      expect(dealt).not.toBe("7");
    } finally {
      spy.mockRestore();
    }
    const deals = 50_000;
    const drawn = await drawSeeds(host.table, deals);
    let won = 0;
    for (const seed of drawn) {
      const h = new Hand(seed, -1);
      if (h.view().instant) won += 1;
      h.free();
    }
    expect(won / deals, `${won} of ${deals} first hands won at the deal`).toBeGreaterThan(0.039);
    expect(won / deals, `${won} of ${deals} first hands won at the deal`).toBeLessThan(0.052);
  });
});
