import { env, evictDurableObject } from "cloudflare:test";
import { afterEach, describe, expect, it } from "vitest";
import { BOARD_MODES, TABLE_JOIN_PATH, TABLE_RESUME_PATH } from "../src/gen/proto";
import { TABLE_LIMITS } from "../src/limits/budgets";
import { utcDayOf } from "../src/shared/time";
import { BoardHand, boardBuild, boardRules, isBoardStep } from "../src/tables/board";
import { BOARD_MISSED_MOST, BOARD_TIME_UP, CLOCK } from "../src/tables/config";
import { core, coreGeneration } from "../src/core";
import { patch, seeds, snapshot, stubOf, vars, writes } from "./seams";
import { advance, banked, coins, deal, Player, plainDeals, refusal, settle, skew, until } from "./tables-helpers";

const ROOMS = "/v1/tables/rooms";
const CREATE = { game: "board", room: "beginner", mode: "dac_nhiem" };
const SEED = 11n;

interface Copy {
  n: number;
  steps: number[];
  chances: number[];
  /** How many steps and chances came more than once. */
  again: number;
}

/** What a page holds after every record it was sent: each must begin where the last one ended, or at none on a new connection. */
function copyOf(p: Player, from = 0): Copy {
  const c: Copy = { n: 0, steps: [], chances: [], again: 0 };
  for (const { record } of p.inbox.slice(from)) {
    if (!record) continue;
    if (record.n !== c.n) Object.assign(c, { n: record.n, steps: [], chances: [] });
    const [step, chance] = record.from;
    expect(step).toBeLessThanOrEqual(c.steps.length);
    expect(chance).toBeLessThanOrEqual(c.chances.length);
    c.again += c.steps.length - step + c.chances.length - chance;
    c.steps = [...c.steps.slice(0, step), ...record.steps];
    c.chances = [...c.chances.slice(0, chance), ...record.chances];
  }
  return c;
}

async function open(people: number, seed = SEED): Promise<Player[]> {
  const host = await Player.make({ aged: true });
  expect((await host.join(ROOMS, CREATE)).status).toBe(200);
  await plainDeals(host.table);
  await seeds(host.table, () => seed);
  const all = [host];
  for (let i = 1; i < people; i++) {
    const p = await Player.make({ aged: true });
    expect((await p.join(TABLE_JOIN_PATH, { code: host.state.code, game: "board" })).status).toBe(200);
    all.push(p);
  }
  return all;
}

/** Plays by the rules' own bot, from each person's own socket, until `ply` steps or the end. */
async function play(players: Player[], plies = Infinity): Promise<void> {
  const [a] = players;
  const { n, seated } = (await a.latest()).hand;
  const mirror = new BoardHand(SEED, seated);
  for (const step of copyOf(a).steps) mirror.apply(mirror.now().turn, step);
  for (let ply = a.state.hand.ply; ply < plies && !mirror.now().over; ply++) {
    const { turn } = mirror.now();
    const p = players.find((x) => x.state.you === turn)!;
    const step = mirror.bot();
    await skew(a.table, 1_000);
    p.send({ t: "board", hand: n, ply, step });
    expect(mirror.apply(turn, step).ok).toBe(true);
    await until(() => players.every((x) => x.state.phase !== "playing" || x.state.hand.ply > ply), `step ${ply}`);
  }
  mirror.free();
}

afterEach(() => {
  env.TABLE_BOARD = "on";
});

describe("the board game switched off", () => {
  it("answers no route, opens no room and takes no message", async () => {
    env.TABLE_BOARD = "off";
    const p = await Player.make();
    expect((await p.join(ROOMS, CREATE)).data.error).toBe("bad_game");
    expect((await p.join("/v1/tables/quick", CREATE)).data.error).toBe("bad_game");
    expect((await p.join(TABLE_JOIN_PATH, { code: "ABCDEFGH", game: "board" })).data.error).toBe("bad_game");
    expect((await p.join(ROOMS, { room: "beginner" })).status).toBe(200);
    expect(await refusal(p, { t: "board", hand: 1, ply: 0, step: 0 })).toBe("not_playing");
  });

  it("ends a game in play, sends everyone away and lets nobody back, by code or by seat", async () => {
    const [a, b] = await open(2);
    const { code } = a.state;
    await deal(a, { t: "start" });
    await play([a, b], 4);
    await vars(a.table, { TABLE_BOARD: "off" });
    a.send({ t: "board", hand: 1, ply: 4, step: 0 });
    await until(() => a.closedWith !== null && b.closedWith !== null, "both leave");
    const s = await snapshot(a.table, (v) => v.state!);
    expect(s.hand).toMatchObject({ result: { aborted: "tables_full" } });
    expect(s.hand!.moves).toHaveLength(4);
    expect(s.seats.every((x) => x.kind === "empty")).toBe(true);
    expect((await b.join(TABLE_JOIN_PATH, { code })).status).toBe(404);
    expect((await a.join(TABLE_RESUME_PATH, { table: a.table })).status).toBe(404);
  });
});

describe("the board game's private rooms", () => {
  it("seat three at most, by code only, and tell the mode and the rules to whoever joins", async () => {
    const host = await Player.make();
    for (const mode of [undefined, "", "toString", 1, ["pho_nghe"]]) expect((await host.join(ROOMS, { ...CREATE, mode })).data.error).toBe("bad_mode");
    expect((await host.join(ROOMS, { ...CREATE, seats: 4 })).data.error).toBe("bad_seats");
    expect((await host.join("/v1/tables/quick", CREATE)).data.error).toBe("bad_game");
    for (const mode of BOARD_MODES) {
      const p = await Player.make();
      expect((await p.join(ROOMS, { ...CREATE, mode })).data).toMatchObject({ game: "board", mode, rules: boardRules(), seat: 0 });
      expect(await p.latest()).toMatchObject({ game: "board", mode, rules: boardRules(), phase: "waiting", hand: null });
    }
    const [a, b, c] = await open(3);
    expect(a.state.seats).toHaveLength(3);
    const d = await Player.make();
    expect((await d.join(TABLE_JOIN_PATH, { code: a.state.code })).data.error).toBe("table_full");
    b.close();
    expect((await b.join(TABLE_JOIN_PATH, { code: a.state.code })).data).toMatchObject({ mode: "dac_nhiem", rules: boardRules(), seat: 1 });
    expect(await refusal(c, { t: "start" })).toBe("not_host");
    for (const m of [{ t: "practice", points: 5 }, { t: "rules", rules: 1 }, { t: "seat", seat: 1, bot: 1 }]) expect(await refusal(a, m)).toBe("bad_input");
  });

  it("take a step only from its seat's own socket, for this game and this count, and only a number the rules know", async () => {
    const [a, b] = await open(2);
    await deal(a, { t: "start" });
    const { hand } = await a.latest();
    expect(hand).toMatchObject({ n: 1, ply: 0, seated: 3, turnTotal: CLOCK.turn.board });
    const [mover, other] = hand.turn === 0 ? [a, b] : [b, a];
    const step = (x: unknown, more: object = {}) => ({ t: "board", hand: 1, ply: 0, step: x, ...more });
    expect(await refusal(other, step(0, { seat: hand.turn }))).toBe("not_your_turn");
    expect(await refusal(mover, step(0, { hand: 2 }))).toBe("stale");
    expect(await refusal(mover, step(0, { ply: 1 }))).toBe("stale");
    for (const bad of [-1, 0.5, 2 ** 50, 2 ** 60, "0", null, undefined, [0], true, 1, 5]) {
      await skew(a.table, 10_000);
      expect(await refusal(mover, step(bad), { skew: 0 })).toBe("bad_input");
      expect(isBoardStep(bad)).toBe(bad === 1 || bad === 5);
    }
    expect(await refusal(mover, { t: "pass", ply: 0 }, { skew: 10_000 })).toBe("bad_input");
    expect(copyOf(a)).toEqual({ n: 1, steps: [], chances: [], again: 0 });
    mover.send(step(0));
    await until(() => other.state.hand.ply === 1, "the roll");
    expect(copyOf(other)).toMatchObject({ steps: [0], again: 0 });
    expect(copyOf(other).chances).toHaveLength(1);
    expect(await refusal(mover, step(0))).toBe("stale");
  });

  it("send each step and chance once, and all of them once to a new connection, after the table forgot everything", async () => {
    const players = await open(3);
    const [a, b] = players;
    await deal(a, { t: "start" });
    await play(players, 25);
    b.close();
    await settle();
    await evictDurableObject(stubOf(a.table));
    const from = b.inbox.length;
    expect((await b.join(TABLE_RESUME_PATH, { table: b.table })).data).toMatchObject({ game: "board", mode: "dac_nhiem", rules: boardRules() });
    await seeds(a.table, () => SEED);
    await play(players, 40);
    const [mine, theirs] = [copyOf(a), copyOf(b, from)];
    expect(mine).toMatchObject({ n: 1, again: 0 });
    expect(theirs).toEqual(mine);
    expect(mine.steps).toHaveLength(40);
    expect(await snapshot(a.table, (v) => v.state!.hand!.moves.map(([, x]) => x))).toEqual(mine.steps);
  });

  it("are saved before anyone is told, also when a bot moves", async () => {
    const [a] = await open(1);
    a.send({ t: "seat", seat: 1, bot: 0 });
    await until(() => a.state.seats[1].kind === "bot", "a bot");
    await deal(a, { t: "start" });
    for (let i = 0; i < 12; i++) {
      const s = await a.latest();
      const kept = await snapshot(a.table, async (v) => ((await v.stored()).state.hand.moves as unknown[]).length);
      expect(kept).toBeGreaterThanOrEqual(s.hand.ply);
      if (s.hand.turn === s.you) await advance(a.table, CLOCK.turn.board + 1);
    }
    expect(a.state.hand.ply).toBeGreaterThan(6);
  });
});

describe("the end of a board game", () => {
  it("a whole game of two: won, the same for both, and nothing is awarded", async () => {
    const [a, b] = await open(2);
    await vars(a.table, { TABLE_STAKES: "on", TABLE_POINTS: "on" });
    const before = await Promise.all([a, b].map(async (p) => [await coins(p.id), await banked(p.id)]));
    await deal(a, { t: "start" });
    const made = await writes(a.table, () => play([a, b]));
    await until(() => a.state.phase === "results" && b.state.phase === "results", "the results");
    const { result, hand } = a.state;
    expect(result.aborted).toBeNull();
    expect([0, 1, 2, 3]).toContain(result.how);
    expect(b.state.result).toEqual(result);
    expect(copyOf(a)).toEqual(copyOf(b));
    expect(copyOf(a)).toMatchObject({ again: 0 });
    expect(await Promise.all([a, b].map(async (p) => [await coins(p.id), await banked(p.id)]))).toEqual(before);
    const s = await snapshot(a.table, (v) => v.state!);
    expect([s.credits, s.tally, s.hand!.ref, s.hand!.staked]).toEqual([undefined, undefined, null, []]);
    console.log(`board game of two: ${hand.ply} steps, ${made} storage writes, ${s.hand!.requests ?? 0} requests beside its messages`);
    for (const p of [a, b]) expect(p.log.join("")).not.toMatch(new RegExp(`"seed"|"keyHash"|"account"|"build"|${a.id}|${b.id}`));
    const late = await Player.make();
    expect((await late.join(TABLE_JOIN_PATH, { code: a.state.code })).data).toMatchObject({ seat: -1, waiting: 2 });
    a.send({ t: "again" });
    b.send({ t: "again" });
    await until(() => a.state.hand?.n === 2, "a second game");
    await until(() => late.state.you === 2, "the third seat is filled between games");
    expect(copyOf(a).n).toBe(2);
  });

  it("after 20 minutes the richest wins, and its awake time is what the day is charged", async () => {
    const [a, b] = await open(2);
    await deal(a, { t: "start" });
    await play([a, b], 30);
    const mirror = new BoardHand(SEED, 3);
    for (const step of copyOf(a).steps) mirror.apply(mirror.now().turn, step);
    const { leader } = mirror.now();
    mirror.free();
    const day = await snapshot(a.table, (v) => utcDayOf(v.now));
    const used = async () => (await env.DB.prepare("SELECT quays_ms FROM table_writes WHERE day = ?").bind(day).first<{ quays_ms: number }>())?.quays_ms ?? 0;
    const start = await used();
    await patch(a.table, (s) => {
      s.hand!.startedAt -= CLOCK.handMax;
    });
    await advance(a.table, 1);
    await until(() => a.state.phase === "results", "the time is up");
    expect(a.state.result).toEqual({ winner: leader, how: BOARD_TIME_UP, aborted: null });
    expect(await used()).toBe(start + CLOCK.handMax);
    expect(TABLE_LIMITS.quaysAwakeMsDay).toBeGreaterThan(15 * CLOCK.handMax);
  });

  it("a game dealt under another build of the rules ends and is never replayed", async () => {
    const [a, b] = await open(2);
    await deal(a, { t: "start" });
    await play([a, b], 6);
    await patch(a.table, (s) => {
      s.hand!.build = "19.1";
      s.hand!.moves[0][1] = 3;
    }, true);
    await evictDurableObject(stubOf(a.table));
    a.send({ t: "ping" });
    await until(() => a.state.phase === "results", "the game ends");
    expect(a.state).toMatchObject({ hand: null, result: { winner: -1, how: -1, aborted: "rules_changed" } });
    expect(a.state.record).toBeUndefined();
    await seeds(a.table, () => SEED);
    a.send({ t: "again" });
    b.send({ t: "again" });
    await until(() => a.state.hand?.n === 2, "a new game");
    expect(await snapshot(a.table, (v) => v.state!.hand!.build)).toBe(boardBuild());
  });

  it("ends when everyone left, or sits there without a move", async () => {
    const [a, b] = await open(2);
    await deal(a, { t: "start" });
    a.send({ t: "leave" });
    await settle();
    expect(await snapshot(a.table, (v) => v.state!.phase)).toBe("playing");
    b.send({ t: "leave" });
    await settle();
    await advance(a.table, CLOCK.away + 1);
    expect(await snapshot(a.table, (v) => v.state!.hand!.result!.aborted)).toBe("abandoned");

    const [c, d] = await open(2);
    await deal(c, { t: "start" });
    let turns = 0;
    for (; turns < 6 * BOARD_MISSED_MOST && c.state.phase === "playing"; turns++) await advance(c.table, CLOCK.turn.board + 1);
    expect(d.state.result.aborted).toBe("abandoned");
    expect(turns).toBeGreaterThan(BOARD_MISSED_MOST);
  });
});

describe("a board in the rules module", () => {
  it("refuses an index that is none, and gives no chance past the last", () => {
    const g = new BoardHand(SEED, 3);
    g.apply(g.now().turn, 0);
    for (const bad of [-1, NaN, 0.5, Infinity, -Infinity, 2 ** 32]) expect(() => g.view(bad)).toThrow(RangeError);
    expect([g.view(0), g.view(1), g.now()].map((v) => v.chances.length)).toEqual([1, 0, 0]);
    g.free();
    expect(() => g.now()).toThrow("lost");
    expect(() => new BoardHand(SEED, 1)).toThrow("seats");
  });

  it("throws the module away when abandoned boards fill it, and a board from before is never used again", () => {
    const first = new BoardHand(SEED, 3);
    const before = coreGeneration();
    let left = 0;
    while (core().bg_new(1, left, 3) >= 0) left++;
    expect(left).toBeLessThan(64);
    const next = new BoardHand(SEED, 3);
    expect(coreGeneration()).toBe(before + 1);
    expect(next.now().over).toBe(false);
    for (const use of [() => first.now(), () => first.bot(), () => first.apply(0, 0)]) expect(use).toThrow("lost");
    first.free();
    expect(next.now().turn).toBeGreaterThanOrEqual(0);
    next.free();
  });
});
