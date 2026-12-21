import { env } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { CLOSE_TOO_LARGE, DAILY_POINTS, TABLE_JOIN_PATH } from "../src/gen/proto";
import { AWAY_AFTER, CLOCK, SOCKET_LIMITS } from "../src/tables/config";
import { CALL, CHECK, count, FOLD, Hand, PASS } from "../src/tables/rules";
import type { HandState, TableState } from "../src/tables/table";
import { drop, resume } from "./connection-helpers";
import { alarmNow, clock, drained, drawSeeds, dropAlarm, legalMoves, seeds, snapshot, timers } from "./seams";
import { banked, coins, Msg, mulberry32, Player, settle, skew, until } from "./tables-helpers";

type Rnd = () => number;

interface Fixture {
  game: "tien_len" | "poker";
  seed: number;
  hands: number;
  hand: number;
  deal: string;
  moves: [number, number][];
  partial?: boolean;
  reaches: string[];
  why: string;
}

const FIXTURES = import.meta.glob<Fixture>("./fixtures/fuzz/*.json", { eager: true, import: "default" });

function whole(name: "FUZZ_SEED" | "FUZZ_TABLES" | "FUZZ_TABLE_HANDS", fallback: number): number {
  const v = env[name];
  if (!v) return fallback;
  if (!/^\d{1,15}$/.test(v)) throw new Error(`${name}=${JSON.stringify(v)} is not a whole number`);
  return Number(v);
}

const NIGHTLY = { seed: whole("FUZZ_SEED", 1), tables: whole("FUZZ_TABLES", 0), hands: whole("FUZZ_TABLE_HANDS", 4) };

const pick = <T>(rnd: Rnd, xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
const lowest = (mask: number): number => Number(BigInt(mask) & -BigInt(mask));
const DECK = (1n << 52n) - 1n;
const LEAKABLE = 2 ** 20;
const MALFORMED: ((ply: number) => [string, string])[] = [
  () => ["{", "error:bad_message"],
  () => ["null", "error:bad_message"],
  () => ["[]", "error:bad_message"],
  () => ['"play"', "error:bad_message"],
  () => ["[".repeat(500), "error:bad_message"],
  () => ['{"t":7}', "error:unknown_message"],
  () => [`{"t":"${"x".repeat(40)}"}`, "error:unknown_message"],
  () => ['{"t":"pass"}', "stale"],
  (ply) => [`{"__proto__":{"t":"play"},"t":"pass","ply":"${ply}"}`, "stale"],
  (ply) => [`{"t":"play","cards":"1","ply":${ply}}`, "bad_input"],
  (ply) => [`{"t":"play","cards":1.5,"ply":${ply}}`, "bad_input"],
  (ply) => [`{"t":"play","cards":-4,"ply":${ply}}`, "bad_input"],
  (ply) => [`{"t":"play","cards":${2 ** 52},"ply":${ply}}`, "bad_input"],
  (ply) => [`{"t":"act","move":-4,"ply":${ply}}`, "bad_input"],
];
const HOSTILE = ["out_of_turn", "stale", "not_held", "malformed", "oversized", "double_join", "second_tab", "race", "drop", "leave", "react"] as const;
const ON_TURN = new Set<string>(["stale", "not_held", "malformed", "race", "second_tab"]);

interface Run {
  table: string;
  rnd: Rnd;
  poker: boolean;
  players: Player[];
  sockets: Player[];
  idle: Player | null;
  left: Map<string, number>;
  acted: Set<string>;
  seeds: string[];
  coins0: Map<string, number>;
  hands: { deal: string; moves: [number, number][] }[];
  reached: Set<string>;
}

const seatOf = (s: TableState, id: string) => s.seats.findIndex((x) => x.kind === "human" && x.account === id);
const atTable = (seats: { kind: string }[]) => seats.filter((x) => x.kind !== "empty").length;
const live = (r: Run) => r.players.filter((p) => !r.left.has(p.id) && p.ws !== null && p.closedWith === null);
const stateOf = (table: string) => snapshot(table, (v) => v.state!);
const tableState = (r: Run) => stateOf(r.table);
const answer = (m: Msg): string | null => (m.t === "refused" ? m.reason : m.t === "error" ? `error:${m.code}` : null);
const answers = (p: Player, from: number) => p.inbox.slice(from).map(answer).filter((x) => x !== null);

async function oneRefusal(r: Run, got: (string | null)[], what: string): Promise<void> {
  const ended = (await tableState(r)).phase !== "playing";
  expect(got.length === 1 && (got[0] === "stale" || (got[0] === "not_playing" && ended)), `${what}: ${got}`).toBe(true);
}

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
  const r: Run = { table: host.table, rnd, poker, players, sockets: [...players], idle: null, left: new Map(), acted: new Set(), seeds: [], coins0: new Map(), hands: [], reached: new Set() };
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
  for (const g of guests) await g.join(TABLE_JOIN_PATH, { code: host.state.code });
  const empty = (await host.latest()).seats.findIndex((x: Msg) => x.kind === "empty");
  if (empty >= 0 && rnd() < 0.5) host.send({ t: "seat", seat: empty, bot: 0 });
  if (n > 2 && rnd() < 0.6) r.idle = guests[guests.length - 1];
  await settle();
  host.send({ t: "start" });
  await until(async () => (await tableState(r)).phase !== "waiting", "the first deal");
  return r;
}

async function reconnect(p: Player): Promise<void> {
  expect((await resume(p)).status, "a held seat resumes").toBe(200);
}

async function react(p: Player): Promise<void> {
  const from = p.inbox.length;
  p.send({ t: "react", id: 0 });
  await soon(() => p.inbox.slice(from).some((m) => m.t === "react" || m.t === "refused"), "the answer to a reaction");
  expect(answers(p, from).every((x) => x === "too_soon"), "a reaction").toBe(true);
}

async function own(r: Run, p: Player, move: number, ply: number): Promise<string[]> {
  const from = p.inbox.length;
  p.send(message(r, move, ply));
  await soon(() => p.inbox.length > from, "the answer to a move");
  await drained(r.table);
  const got = answers(p, from);
  if (got.length === 0) r.acted.add(p.id);
  return got;
}

async function honest(r: Run, p: Player, now: TableState): Promise<void> {
  const s = await seen(p, now);
  if (s.phase !== "playing" || s.hand.turn !== s.you) return;
  const moves = await legal(r, s);
  const got = await own(r, p, pick(r.rnd, moves), s.hand.ply);
  const passedFirst = moves.length === 1 && moves[0] === PASS && got.every((x) => x === "stale");
  expect(passedFirst ? [] : got, "an honest move").toEqual([]);
}

async function hostile(r: Run, now: TableState, turn: number): Promise<void> {
  const kind = pick(r.rnd, HOSTILE);
  const mover = live(r).find((p) => seatOf(now, p.id) === turn && p !== r.idle);
  const others = live(r).filter((p) => seatOf(now, p.id) >= 0 && seatOf(now, p.id) !== turn);
  const p = ON_TURN.has(kind) ? mover : kind === "out_of_turn" ? pick(r.rnd, others) : kind === "react" ? (r.idle ?? pick(r.rnd, live(r))) : pick(r.rnd, live(r));
  if (!p) return;
  const s = await seen(p, now);
  if (s.phase !== "playing" || s.you < 0) return;
  const ply = s.hand.ply;
  const before = now.hand!.moves.length;
  const from = p.inbox.length;
  let expected: string[] = [];
  switch (kind) {
    case "out_of_turn": {
      const theirs = r.poker ? ((await snapshot(r.table, (v) => v.hand(turn).toCall as number)) === 0 ? CHECK : CALL) : pick(r.rnd, await legalMoves(r.table, turn));
      p.send({ ...message(r, theirs, ply), seat: turn });
      expected = ["not_your_turn"];
      break;
    }
    case "stale":
      p.send(message(r, pick(r.rnd, await legal(r, s)), ply > 0 && r.rnd() < 0.5 ? ply - 1 : ply + 1));
      expected = ["stale"];
      break;
    case "not_held": {
      if (!r.poker) {
        p.send(message(r, lowest(Number(DECK & ~BigInt(s.hand.mine) & ~BigInt(s.hand.played))), ply));
        expected = ["not_in_hand"];
        break;
      }
      const amount = pick(r.rnd, [0, 10 ** 7, s.hand.maxRaise + 1]);
      p.send(message(r, amount, ply));
      expected = [amount === s.hand.maxRaise + 1 ? (s.hand.canRaise ? "bad_raise" : "raise_not_open") : "bad_input"];
      break;
    }
    case "malformed": {
      const [raw, reason] = pick(r.rnd, MALFORMED)(ply);
      p.ws!.send(raw);
      expected = [reason];
      break;
    }
    case "oversized":
      p.ws!.send(r.rnd() < 0.5 ? "x".repeat(SOCKET_LIMITS.maxBytes + 1) : new Uint8Array(8));
      await until(() => p.closedWith !== null, "the close of an oversized message");
      expect(p.closedWith, "an oversized message closes its socket").toBe(CLOSE_TOO_LARGE);
      await reconnect(p);
      break;
    case "double_join":
      expect((await p.join(TABLE_JOIN_PATH, { code: s.code })).status, "a second join by the room code").toBe(200);
      break;
    case "second_tab": {
      const moves = await legal(r, s);
      const first = await own(r, p, pick(r.rnd, moves), ply);
      if (first.length > 0) {
        expect(moves.length === 1 && moves[0] === PASS && first.every((x) => x === "stale"), `a legal move from the first socket: ${first}`).toBe(true);
        return;
      }
      const tab = new Player(p.id, p.key);
      tab.table = r.table;
      expect((await resume(tab)).status, "a second tab").toBe(200);
      const at = tab.inbox.length;
      tab.send(message(r, pick(r.rnd, moves), ply));
      await soon(() => answers(tab, at).length > 0, "the second socket's replay refused");
      await oneRefusal(r, answers(tab, at), "the second socket replays the first's ply");
      r.players[r.players.indexOf(p)] = tab;
      r.sockets.push(tab);
      break;
    }
    case "race": {
      const moves = await legal(r, s);
      if (moves.length === 1 && moves[0] === PASS) return;
      p.send(message(r, pick(r.rnd, moves), ply));
      p.send(message(r, pick(r.rnd, moves), ply));
      await soon(() => answers(p, from).length > 0, "the second move's refusal");
      await drained(r.table);
      await oneRefusal(r, answers(p, from), "two moves at one ply");
      r.acted.add(p.id);
      break;
    }
    case "drop":
      await drop(p);
      await reconnect(p);
      break;
    case "leave":
      if (live(r).length < 3 || p === r.idle) return;
      p.send({ t: "leave" });
      r.left.set(p.id, s.hand.n);
      break;
    case "react":
      await react(p);
      break;
  }
  if (expected.length > 0) {
    await soon(() => answers(p, from).length > 0, `the answer to ${kind}`);
    expect(answers(p, from), `${kind} at ply ${ply}`).toEqual(expected);
  }
  await drained(r.table);
  const after = await tableState(r);
  expect(after.seats.filter((x) => x.kind === "human" && x.account === p.id).length, `${kind}: one seat per person`).toBeLessThanOrEqual(1);
  if (expected.length > 0) expect(after.hand!.moves.length, `${kind} changed the hand`).toBe(before);
  await dropAlarm(r.table);
  await skew(r.table, 2_500);
}

async function playHand(r: Run): Promise<void> {
  r.acted.clear();
  for (let guard = 0; guard < 400; guard++) {
    const at = await calm(r);
    if (at.turn < 0) return;
    if (r.rnd() < 0.5) await hostile(r, at.s, at.turn);
    const { s, turn } = await calm(r);
    if (turn < 0) return;
    const mover = live(r).find((p) => seatOf(s, p.id) === turn);
    if (mover && mover !== r.idle && !s.seats[turn].left) await honest(r, mover, s);
    else {
      if (mover && mover === r.idle) await react(mover);
      await later(r, CLOCK.turn[r.poker ? "poker" : "tien_len"] + 1);
    }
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

function wire(r: Run, s: TableState, holes: number[], board: number): void {
  const h = s.hand!;
  const secret = secrets(r, h, holes);
  const idleSeat = r.idle ? seatOf(s, r.idle.id) : -1;
  for (const p of r.sockets) {
    let you = -1;
    let during = false;
    for (const text of p.log) {
      for (const seed of r.seeds) expect(text.includes(seed), "a deal's seed on the wire").toBe(false);
      expect(text, "a seed or deck key on the wire").not.toMatch(/"(seed|deck)"/);
      const m = JSON.parse(text);
      if (m.t === "state") {
        during = m.phase === "playing" && m.hand?.n === h.n;
        you = m.you;
        if (m.hand?.n === h.n && m.last?.auto && m.last.seat === idleSeat && idleSeat >= 0 && !m.seats[idleSeat].away) r.reached.add("idle_auto_finish_present");
      }
      if (!during) continue;
      expect(text.includes('"hands"'), "every hand shown before the end").toBe(false);
      const numbers = new Set((text.match(/\d+/g) ?? []).map(Number));
      secret.forEach((masks, seat) => {
        if (seat === you) return;
        for (const x of masks) expect(x >= LEAKABLE && numbers.has(x), `seat ${you} was sent seat ${seat}'s cards`).toBe(false);
      });
      if (r.poker && m.t === "state") {
        expect([0, holes[m.you] ?? 0], "a Poker seat's own cards").toContain(m.hand.mine);
        expect(m.hand.shown.every((x: number, j: number) => j === m.you || x === 0), "hole cards shown during play").toBe(true);
        expect([count(m.hand.board), BigInt(m.hand.board) & ~BigInt(board)], "a board of its street, from the final board").toEqual([[0, 3, 4, 5][m.hand.street], 0n]);
      }
    }
  }
}

async function points(r: Run, s: TableState): Promise<void> {
  const h = s.hand!;
  const g = new Hand(BigInt(h.seed), h.starter, h.seated ?? 15, h.rules);
  for (const [seat, mv] of h.moves) expect(g.apply(seat, mv).ok, "the stored moves replay on the rules").toBe(true);
  const mask = (f: (i: number) => boolean) => s.seats.reduce((m, _, i) => (f(i) ? m | (1 << i) : m), 0);
  const owner = (i: number) => h.owners![i] ?? "";
  const human = mask((i) => s.seats[i].kind === "human" && s.seats[i].account === owner(i));
  const present = mask((i) => s.seats[i].offlineSince === null && s.seats[i].timeouts < AWAY_AFTER && !s.seats[i].left);
  const expected = g.points(human, mask((i) => r.acted.has(owner(i))), mask((i) => r.left.get(owner(i)) === h.n), present)!;
  g.free();
  expect(h.earned ?? [0, 0, 0, 0], "the hand earns what the rules give the seats' own moves").toEqual(expected);
  await until(async () => ((await tableState(r)).credits ?? []).length === 0, "the hand's points banked");
  const told = (await tableState(r)).hand!;
  const rows: string[] = [];
  for (const id of r.coins0.keys()) {
    const b = await banked(id);
    const sum = b.rows.reduce((a, x) => a + x.points, 0);
    expect([b.total, b.week], "total and weekly points are the sum of the credits").toEqual([sum, sum]);
    const c = b.rows.find((x) => x.hand === h.key);
    if (!c) continue;
    rows.push(id);
    const seat = h.owners!.indexOf(id);
    const capped = Math.min(c.earned, Math.max(0, DAILY_POINTS - (b.dayPoints - c.points)));
    expect([c.earned, c.points, told.credited?.[seat]], "a credit banks what the hand earned, less only the daily cap, and says so").toEqual([expected[seat], capped, c.points]);
  }
  expect(rows.sort(), "a hand's credit is banked whole, once").toEqual(expected.flatMap((e, i) => (e > 0 ? [owner(i)] : [])).sort());
  if (rows.length > 0) r.reached.add("banked");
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
  if (h.staked.length >= 2) r.reached.add("two_stakes");
}

async function later(r: Run, ms: number): Promise<void> {
  await dropAlarm(r.table);
  await skew(r.table, ms);
  await alarmNow(r.table);
  await settle();
}

async function startFromWaiting(r: Run, n: number, s: TableState, sent: Msg[]): Promise<boolean> {
  if (atTable(s.seats) < 2) return false;
  const back = sent.find((m) => m.t === "state" && m.phase === "waiting");
  expect(back, "the table's first waiting state after the results").toBeDefined();
  expect(atTable(back!.seats), "with people connected, a room goes back to waiting after a hand only with fewer than two at the table").toBeLessThan(2);
  const beside = s.seats.flatMap((x) => (x.kind === "human" && x.account !== s.host ? [x.account] : []));
  expect(beside, "beside the host, only the idle player, whose seat was given up, sits down again").toEqual([r.idle?.id]);
  const host = live(r).find((p) => p.id === s.host);
  expect(host, "the room's host has an open socket").toBeDefined();
  host!.send({ t: "start" });
  await until(async () => ((await tableState(r)).hand?.n ?? 0) > n, `hand ${n + 1} at the host's START`);
  r.reached.add("sat_again_start");
  return true;
}

async function nextHand(r: Run, n: number): Promise<boolean> {
  const watcher = live(r)[0];
  const from = watcher.inbox.length;
  for (const p of live(r)) p.send({ t: "again" });
  for (let i = 0; i < 3; i++) {
    await settle();
    await drained(r.table);
    const s = await tableState(r);
    if ((s.hand?.n ?? 0) > n) return true;
    if (s.phase === "waiting") return startFromWaiting(r, n, s, watcher.inbox.slice(from));
    await later(r, CLOCK.resultsPrivate + 1);
  }
  return false;
}

async function checkHand(r: Run, before: Map<string, number>): Promise<void> {
  await until(async () => (await tableState(r)).phase === "results", "the results");
  const s = await tableState(r);
  const h = s.hand!;
  r.hands.push({ deal: h.seed, moves: h.moves });
  expect(h.result!.units.reduce((a, b) => a + b, 0), "a zero-sum hand").toBe(0);
  const holes = r.poker ? await snapshot(r.table, (v) => s.seats.map((_, i) => v.hand(i).mine as number)) : [];
  const board = r.poker ? await snapshot(r.table, (v) => v.hand(0).board as number) : 0;
  wire(r, s, holes, board);
  if (!r.poker) await points(r, s);
  await money(r, h, before);
  for (const p of r.players) if (!r.left.has(p.id)) expect(p.closedWith, "a socket no hostile step closed is open at the end").toBe(null);
}

async function close(r: Run): Promise<void> {
  for (const p of r.sockets) p.close();
  await settle();
  await drained(r.table);
  await dropAlarm(r.table);
}

async function fuzz(seed: number, poker: boolean, hands: number): Promise<Run> {
  const r = await open(seed, poker);
  let before = new Map(r.coins0);
  for (let n = 1; n <= hands; n++) {
    let replay = n;
    try {
      await playHand(r);
      await checkHand(r, before);
      before = new Map(await Promise.all([...r.coins0.keys()].map(async (id) => [id, await coins(id)] as const)));
      replay = n + 1;
      if (n < hands && !(await nextHand(r, n))) {
        const s = await tableState(r);
        expect(s.phase === "waiting" && s.seats.filter((x) => x.kind === "human").length < 2, `hand ${n + 1} is dealt, unless fewer than two people are left`).toBe(true);
        break;
      }
    } catch (e) {
      const h = (await tableState(r).catch(() => null))?.hand;
      const fixture: Fixture = { game: poker ? "poker" : "tien_len", seed, hands: replay, hand: n, deal: h?.seed ?? "", moves: h?.moves ?? [], partial: !h?.result, reaches: [], why: String((e as Error).message).split("\n")[0] };
      console.error(`fixture ${JSON.stringify(fixture)}`);
      await close(r).catch(() => undefined);
      throw new Error(`${(e as Error).message}\nseed ${seed}, hand ${n}, setup ${JSON.stringify({ starter: h?.starter, seated: h?.seated, rules: h?.rules })}\nfixture ${JSON.stringify(fixture)}`, { cause: e });
    }
  }
  await close(r);
  return r;
}

describe("the bot squad at a table (docs/fuzz.md)", () => {
  it("the fixtures folder holds fixtures", () => expect(Object.keys(FIXTURES).length).toBeGreaterThan(0));
  for (const [file, f] of Object.entries(FIXTURES)) {
    it(`${file}: ${f.why}`, async () => {
      expect(f.moves.length + f.reaches.length, "a fixture records moves or required flags").toBeGreaterThan(0);
      const r = await fuzz(f.seed, f.game === "poker", f.hands);
      for (const x of f.reaches) expect([...r.reached], `the run reaches ${x}`).toContain(x);
      const got = r.hands[f.hand - 1];
      expect({ deal: got.deal, moves: f.partial ? got.moves.slice(0, f.moves.length) : got.moves }, `hand ${f.hand} plays again as recorded (re-record the fixture if the driver or the fix changed it)`).toEqual({ deal: f.deal, moves: f.moves });
    }, 120_000);
  }
  it("Poker, seed 3: honest, idle and hostile players; no hole card leaks", () => fuzz(3, true, 2), 120_000);
  for (let i = 0; i < NIGHTLY.tables; i++) {
    const seed = NIGHTLY.seed + i;
    const poker = i % 3 === 2;
    it(`nightly: ${poker ? "Poker" : "Tiến lên"}, seed ${seed}, ${NIGHTLY.hands} hands`, () => fuzz(seed, poker, NIGHTLY.hands), 600_000);
  }

  it("a table deals from crypto.getRandomValues, never a caller's seed; about 1 first hand in 22 is won at the deal", async () => {
    const [host, guest] = [await Player.make(), await Player.make()];
    const spy = vi.spyOn(crypto, "getRandomValues");
    try {
      await host.join("/v1/tables/rooms", { room: "beginner", seed: "7" });
      await guest.join(TABLE_JOIN_PATH, { code: host.state.code, seed: "7" });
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
