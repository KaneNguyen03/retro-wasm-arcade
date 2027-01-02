import { env, evictDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BOARD_MODES, CLOSE_TABLES_FULL, TABLE_JOIN_PATH, TABLE_RESUME_PATH } from "../src/gen/proto";
import { TABLE_LIMITS } from "../src/limits/budgets";
import { utcDayOf } from "../src/shared/time";
import { BoardHand, boardBuild, boardRules, boardShownAt, isBoardStep } from "../src/tables/rules_board";
import { AWAY_AFTER, BOARD_BACKS, BOARD_MISSED_ANYWHERE, BOARD_MISSED_MOST, BOARD_TIME_UP, CLOCK, CLOSED_SWITCHED_OFF, shareLink } from "../src/tables/config";
import { core, coreGeneration } from "../src/core";
import type { TableState } from "../src/tables/table";
import { freeze, setTableWrites } from "./connection-helpers";
import { call, NOW } from "./helpers";
import { drained, internals, patch, seeds, snapshot, stubOf, vars, writes } from "./seams";
import { advance, banked, coins, deal, Player, plainDeals, refusal, settle, skew, until } from "./tables-helpers";

const ROOMS = "/v1/tables/rooms";
const CREATE = { game: "board", room: "beginner", mode: "dac_nhiem" };
const SEED = 37n;
const LONG = 11n;

interface Copy {
  n: number;
  steps: number[];
  chances: number[];
  again: number;
}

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

async function play(players: Player[], plies = Infinity): Promise<void> {
  const [a] = players;
  const { n, seated } = (await a.latest()).hand;
  const mirror = new BoardHand(SEED, seated, "mirror");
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

beforeEach(async () => {
  await env.DB.batch([env.DB.prepare("DELETE FROM table_writes"), env.DB.prepare("DELETE FROM table_holds")]);
});

afterEach(() => {
  env.TABLE_BOARD = "on";
});

describe("the board game switched off", () => {
  it("answers no route and opens no room", async () => {
    env.TABLE_BOARD = "off";
    const p = await Player.make();
    expect((await p.join(ROOMS, CREATE)).data.error).toBe("bad_game");
    expect((await p.join("/v1/tables/quick", CREATE)).data.error).toBe("bad_game");
    expect((await p.join(TABLE_JOIN_PATH, { code: "ABCDEFGH", game: "board" })).data.error).toBe("bad_game");
    env.TABLE_BOARD = "on";
    expect((await p.join(ROOMS, CREATE)).status).toBe(200);
  });

  it("opens no socket, not even with a ticket given before", async () => {
    const p = await Player.make();
    const { data } = await call("POST", ROOMS, { key: p.key, body: CREATE, now: NOW });
    p.table = data.table;
    await vars(p.table, { TABLE_BOARD: "off" });
    await expect(p.connect(data.ticket)).rejects.toThrow("bad_ticket");
  });

  it("ends a game in play, sends everyone away and lets nobody back, by code or by seat", async () => {
    const [a, b] = await open(2);
    const { code } = a.state;
    await deal(a, { t: "start" });
    await play([a, b], 4);
    await vars(a.table, { TABLE_BOARD: "off" });
    let why = "";
    a.ws!.addEventListener("close", (e) => (why = e.reason));
    a.send({ t: "board", hand: 1, ply: 4, step: 0 });
    await until(() => a.closedWith !== null && b.closedWith !== null, "both leave");
    expect(why).toBe(CLOSED_SWITCHED_OFF);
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
    expect(hand).toMatchObject({ n: 1, ply: 0, seated: 3, turnTotal: CLOCK.boardReplayMost + CLOCK.turn.board });
    const [mover, other] = hand.turn === 0 ? [a, b] : [b, a];
    await freeze(a.table);
    await skew(a.table, CLOCK.boardStep);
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
    expect(await refusal(mover, step(0), { skew: 0 })).toBe("stale");
    const next = (ply: number) => ({ t: "board", hand: 1, ply, step: 1 });
    expect(await refusal(mover, next(1), { skew: CLOCK.boardStep })).toBe("too_fast");
    expect(await refusal(mover, next(1), { skew: 0 })).toBeNull();
    expect(await snapshot(a.table, (v) => v.state!.hand!.moves.length)).toBe(2);
  });

  it("send each step and chance once, and all of them once to a new connection, after the table forgot everything", async () => {
    const players = await open(3);
    const [a, b] = players;
    await deal(a, { t: "start" });
    await play(players, 25);
    b.close();
    await settle();
    await evictDurableObject(stubOf(a.table));
    await skew(a.table, 30_000);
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
    const told: [number, number][] = [];
    await internals(a.table, (t) => {
      const tell = t.broadcast.bind(t);
      t.broadcast = () => {
        told.push([JSON.parse(t.lastSaved || "null")?.hand.moves.length ?? -1, t.state.hand.moves.length]);
        tell();
      };
    });
    for (let i = 0; i < 12; i++) {
      const s = await a.latest();
      if (s.hand.turn === s.you) await advance(a.table, s.hand.turnTotal + 1);
    }
    expect(a.state.hand.ply).toBeGreaterThan(6);
    expect(told.length).toBeGreaterThan(6);
    expect(told.filter(([saved, made]) => saved !== made)).toEqual([]);
    const waits = (mine: boolean) => [...new Set(a.inbox.filter((m) => m.hand && m.phase === "playing" && (m.hand.turn === m.you) === mine).map((m) => m.hand.turnTotal))];
    expect(waits(false)).toEqual([CLOCK.bot]);
    const mine = waits(true);
    expect(mine.pop()).toBe(CLOCK.away);
    expect(mine.length).toBeGreaterThan(0);
    for (const wait of mine) {
      expect(wait).toBeGreaterThanOrEqual(CLOCK.turn.board + CLOCK.boardReplay);
      expect(wait).toBeLessThanOrEqual(CLOCK.turn.board + CLOCK.boardReplayMost);
    }
  });
});

describe("the end of a board game", () => {
  it("a whole game of two: won, the same for both, and nothing is awarded", async () => {
    const [a, b] = await open(2);
    await vars(a.table, { TABLE_STAKES: "on", TABLE_POINTS: "on" });
    const before = await Promise.all([a, b].map(async (p) => [await coins(p.id), await banked(p.id)]));
    await deal(a, { t: "start" });
    const counted = () => snapshot(a.table, (v) => v.state!.hand!.writes!);
    const dealt = await counted();
    const first = await writes(a.table, async () => {
      await play([a, b], 40);
      await drained(a.table);
    });
    expect((await counted()) - dealt).toBe(first);
    expect(first).toBeGreaterThanOrEqual(40);
    const made = first + (await writes(a.table, () => play([a, b])));
    await until(() => a.state.phase === "results" && b.state.phase === "results", "the results");
    const { result, hand } = a.state;
    expect([hand.ply, result]).toEqual([41, { winner: 0, how: 0, aborted: null }]);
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
    const mirror = new BoardHand(SEED, 3, "test");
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

  it("a game nobody buys in ends at the 2,000th step for the richest, played again from its record on the way", async () => {
    const [a, b] = await open(2);
    await deal(a, { t: "start" });
    const mirror = new BoardHand(SEED, 3, "test");
    const moves: [number, number][] = [];
    while (!mirror.now().over) {
      const { turn } = mirror.now();
      const step = [2, 0, 1].find((x) => mirror.apply(turn, x).ok)!;
      moves.push([turn, step]);
    }
    const { winner, how } = mirror.now();
    mirror.free();
    expect([moves.length, how]).toEqual([2_000, 4]);
    const [seat, step] = moves.pop()!;
    await patch(a.table, (s) => {
      s.hand!.moves = moves;
    }, true);
    await evictDurableObject(stubOf(a.table));
    const before = Date.now();
    await skew(a.table, 10 * CLOCK.boardStep);
    expect(await refusal([a, b][seat], { t: "board", hand: 1, ply: moves.length, step }, { skew: 0 })).toBeNull();
    await until(() => a.state.phase === "results", "the cap");
    console.log(`a table played ${moves.length} steps again and answered in ${Date.now() - before} ms`);
    expect(a.state.result).toEqual({ winner, how: 4, aborted: null });
  });

  it("a game that wrote its most ends for the richest, and one at the day's line of writes ends for nobody", async () => {
    for (const [change, result] of [
      [(s: TableState) => (s.hand!.writes = TABLE_LIMITS.boardWritesMost), { how: BOARD_TIME_UP, aborted: null }],
      [(s: TableState, now: number) => (s.near = utcDayOf(now)), { how: -1, winner: -1, aborted: "tables_full" }],
    ] as const) {
      const [a] = await open(2);
      await deal(a, { t: "start" });
      const now = await snapshot(a.table, (v) => v.now);
      await patch(a.table, (s) => void change(s, now));
      await advance(a.table, 1);
      expect(a.state).toMatchObject({ phase: "results", result });
    }
  });

  it("the invite link opens the mode's page, whatever the base looks like", () => {
    for (const [base, mode, link] of [
      ["https://a.test/?room=", "dac_nhiem", "https://a.test/dac_nhiem/?room=C0DE"],
      ["https://a.test/", "pho_nghe", "https://a.test/pho_nghe/?room=C0DE"],
      ["https://a.test", "pho_nghe", "https://a.test/pho_nghe/?room=C0DE"],
      ["not an address", "pho_nghe", "not an address/pho_nghe/?room=C0DE"],
      ["https://a.test/?room=", undefined, `https://a.test/${BOARD_MODES[0]}/?room=C0DE`],
    ] as const) expect(shareLink(base, "C0DE", "board", mode)).toBe(link);
    expect(shareLink("https://a.test/?room=", "C0DE", "poker")).toBe("https://a.test/?room=C0DE&g=poker");
  });

  it("BOARD_WRITES_MOST only ever ends a game sooner", async () => {
    for (const [most, writes, phase] of [["24", 24, "results"], ["24", 20, "playing"], ["9000", TABLE_LIMITS.boardWritesMost, "results"], ["nonsense", 700, "playing"], ["-5", 700, "playing"]] as const) {
      const [a] = await open(2);
      await deal(a, { t: "start" });
      await vars(a.table, { BOARD_WRITES_MOST: most });
      await patch(a.table, (s) => void (s.hand!.writes = writes));
      await advance(a.table, 1);
      expect(await snapshot(a.table, (v) => v.state!.phase), `${most} at ${writes}`).toBe(phase);
    }
    const [live] = await open(2);
    await deal(live, { t: "start" });
    await vars(live.table, { BOARD_WRITES_MOST: "24", ALLOW_LOCALHOST: undefined });
    await patch(live.table, (s) => void (s.hand!.writes = 700));
    await advance(live.table, 1);
    expect(await snapshot(live.table, (v) => v.state!.phase), "a deployed server").toBe("playing");
  });

  it("needs room for its own 240 writes at the deal, and not one more", async () => {
    expect(TABLE_LIMITS.boardWritesHold).toBe(240);
    for (const room of [239, 240]) {
      const [a] = await open(2);
      const day = await snapshot(a.table, (v) => utcDayOf(v.now));
      await env.DB.prepare("DELETE FROM table_holds").run();
      await setTableWrites(day, TABLE_LIMITS.writesAllTablesDay - room);
      a.send({ t: "start" });
      await until(() => a.closedWith !== null || a.state.phase === "playing", "a deal or none");
      expect([room, a.closedWith, a.state.phase === "playing"]).toEqual(room < 240 ? [room, CLOSE_TABLES_FULL, false] : [room, null, true]);
      await setTableWrites(day, 0);
    }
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

  it("ends when everyone left, went offline or sits there without a move, and then deals no other", async () => {
    const ends: Record<string, (players: Player[]) => Promise<void>> = {
      left: async ([a, b]) => {
        a.send({ t: "leave" });
        await settle();
        expect(await snapshot(a.table, (v) => v.state!.phase)).toBe("playing");
        b.send({ t: "leave" });
        await settle();
        await advance(a.table, CLOCK.away + 1);
      },
      offline: async ([a, b]) => {
        a.close();
        b.close();
        await settle();
        await advance(a.table, CLOCK.seatHold + 1);
      },
      silent: async ([a, b]) => {
        let steps = 0;
        let waited = 0;
        for (; steps < 6 * BOARD_MISSED_MOST && a.state.phase === "playing"; steps++) {
          if (steps % 5 === 0) for (const p of [a, b]) expect(await refusal(p, { t: "start" }, { skew: 0 })).toMatch(/^not_(now|host)$/);
          waited += a.state.hand.turnTotal + 1;
          await advance(a.table, a.state.hand.turnTotal + 1);
        }
        expect(steps).toBeGreaterThan(BOARD_MISSED_MOST);
        const [full, short] = [2 * AWAY_AFTER, (steps - 2 * AWAY_AFTER) * (CLOCK.away + 1)];
        expect(waited).toBeGreaterThanOrEqual(full * (CLOCK.turn.board + CLOCK.boardReplay) + short);
        expect(waited).toBeLessThanOrEqual(full * (CLOCK.turn.board + CLOCK.boardReplayMost + 1) + short);
        console.log(`two silent players: gone after ${steps} steps and ${Math.round(waited / 1_000)} s`);
      },
    };
    for (const [how, end] of Object.entries(ends)) {
      const players = await open(2, LONG);
      const { table } = players[0];
      await deal(players[0], { t: "start" });
      await end(players);
      const idle = (s: TableState) => ({ phase: s.phase, hands: s.hands, asked: s.startRequested, seats: s.seats.map((x) => x.kind), end: s.hand!.result!.aborted });
      const left = { phase: "waiting", hands: 1, asked: false, seats: ["empty", "empty", "empty"], end: "abandoned" };
      expect(await snapshot(table, (v) => idle(v.state!)), how).toEqual(left);
      await advance(table, CLOCK.resultsPrivate + CLOCK.privateFill);
      expect(await snapshot(table, (v) => idle(v.state!)), how).toEqual(left);
      await advance(table, CLOCK.idleClose);
      expect(await snapshot(table, (v) => v.state), how).toBeNull();
    }
  });
});

describe("the clock of a connected player", () => {
  const seedOf = (squares: number): bigint => {
    for (let seed = 1n; ; seed++) {
      const g = new BoardHand(seed, 3, "search");
      g.apply(g.now().turn, 0);
      const [n] = g.view(0).chances;
      g.free();
      if (2 + (Math.floor(n / 6) % 6) + (n % 6) === squares) return seed;
    }
  };

  it("starts after the time allowed for showing the turn before, also for a walk of 12 squares, or one of 7 and its card", async () => {
    for (const squares of [12, 7]) {
      const seed = seedOf(squares);
      const players = await open(2, seed);
      const { table } = players[0];
      await freeze(table);
      await deal(players[0], { t: "start" });
      await skew(table, CLOCK.boardReplayMost);
      const mirror = new BoardHand(seed, 3, "mirror");
      const first = mirror.now().turn;
      let ply = 0;
      while (mirror.now().turn === first) {
        const step = mirror.bot();
        await skew(table, CLOCK.boardStep);
        players[first].send({ t: "board", hand: 1, ply, step });
        expect(mirror.apply(first, step).ok).toBe(true);
        ply++;
        await until(() => players[first].state.hand.ply === ply, `step ${ply}`);
      }
      mirror.free();
      const { turnTotal, turnLeft } = players[first].state.hand;
      expect(ply, `${squares} squares`).toBeGreaterThan(1);
      expect(turnTotal).toBe(Math.min(ply * CLOCK.boardReplay - (ply - 1) * CLOCK.boardStep, CLOCK.boardReplayMost) + CLOCK.turn.board);
      expect(turnLeft).toBe(turnTotal);
      const seen = () => snapshot(table, (v) => [v.state!.hand!.moves.length, v.state!.seats[1 - first].missed ?? 0]);
      await advance(table, turnTotal - 1_000);
      expect(await seen()).toEqual([ply, 0]);
      await advance(table, 1_001);
      await until(async () => (await seen())[0] > ply, "the server's step");
      expect(await seen()).toEqual([ply + 1, 1]);
    }
  });

  it("is moved by no message but an accepted step", async () => {
    const [a, b] = await open(2);
    await freeze(a.table);
    await deal(a, { t: "start" });
    const { hand, you } = await a.latest();
    const mover = hand.turn === you ? a : b;
    const clocks = () => snapshot(a.table, ({ state }) => [state!.hand!.turnSince, state!.hand!.shownAt]);
    const before = await clocks();
    expect(before[1]! - before[0]!).toBe(CLOCK.boardReplayMost);
    await skew(a.table, 10_000);
    for (const msg of [{ t: "react", id: 0 }, { t: "back" }, { t: "ping" }, { t: "ready", hand: 1, ply: 0 }, { t: "board", hand: 1, ply: 1, step: 0 }, { t: "board", hand: 1, ply: 0, step: 1, shownAt: 9e15 }]) {
      mover.send(msg);
      await settle();
    }
    expect(await clocks()).toEqual(before);
    await advance(a.table, CLOCK.boardReplayMost + CLOCK.turn.board - 11_000);
    expect(await snapshot(a.table, (v) => v.state!.hand!.moves.length)).toBe(0);
    await advance(a.table, 1_001);
    await until(() => snapshot(a.table, (v) => v.state!.hand!.moves.length === 1), "the server's step");
  });

  const FULL = CLOCK.boardReplayMost + CLOCK.turn.board;
  const dealt = async () => {
    const [a, b] = await open(2);
    const { table } = a;
    await freeze(table);
    await deal(a, { t: "start" });
    const { hand, you } = await a.latest();
    const mover = hand.turn === you ? a : b;
    const seat: number = hand.turn;
    const seen = () => snapshot(table, (v) => {
      const { timeouts, missed = 0, missedOffline = 0 } = v.state!.seats[seat];
      return { steps: v.state!.hand!.moves.length, total: v.viewFor(mover.id).hand.turnTotal as number, timeouts, missed, missedOffline };
    });
    const resume = async () => expect((await mover.join(TABLE_RESUME_PATH, { table })).status).toBe(200);
    return { a, b, table, mover, seat, seen, resume };
  };

  it("is short for a player who missed two in a row, whom only a step or saying they are back, three times until their next step, brings back", async () => {
    const { table, mover, seat, seen, resume } = await dealt();
    const away = () => patch(table, (s) => void Object.assign(s.seats[seat], { timeouts: AWAY_AFTER, missed: AWAY_AFTER }));
    expect(await refusal(mover, { t: "back" }, { skew: 0 })).toBe("already");
    await away();
    expect((await seen()).total).toBe(CLOCK.away);
    mover.send({ t: "react", id: 0 });
    await settle();
    expect(await seen()).toMatchObject({ total: CLOCK.away, timeouts: AWAY_AFTER });
    mover.close();
    await settle();
    await resume();
    expect(await seen()).toMatchObject({ total: CLOCK.away, timeouts: AWAY_AFTER });
    for (let i = 0; i < BOARD_BACKS; i++) {
      mover.send({ t: "back" });
      await until(async () => (await seen()).timeouts < AWAY_AFTER, "they are back");
      expect(await seen()).toMatchObject({ steps: 0, total: FULL, timeouts: AWAY_AFTER - 1, missed: AWAY_AFTER });
      await away();
    }
    expect(await refusal(mover, { t: "back" }, { skew: 0 })).toBe("spent");
    expect((await seen()).total).toBe(CLOCK.away);
    await skew(table, CLOCK.boardStep);
    mover.send({ t: "board", hand: 1, ply: 0, step: 0 });
    await until(async () => (await seen()).steps === 1, "a step");
    expect(await seen()).toMatchObject({ timeouts: 0, missed: 0 });
    await away();
    mover.send({ t: "back" });
    await until(async () => (await seen()).timeouts < AWAY_AFTER, "they are back after a step of their own");
  });

  it("counts how often they said they are back through an eviction", async () => {
    const { table, mover, seat } = await dealt();
    await patch(table, (s) => void Object.assign(s.seats[seat], { timeouts: AWAY_AFTER, missed: AWAY_AFTER, backs: BOARD_BACKS - 1 }));
    mover.send({ t: "back" });
    const counts = () => snapshot(table, (v) => [v.state!.seats[seat].backs, v.state!.seats[seat].timeouts]);
    await until(async () => (await counts())[0] === BOARD_BACKS, "the last time");
    await evictDurableObject(stubOf(table));
    mover.send({ t: "ping" });
    await until(() => mover.inbox.at(-1)?.t === "pong", "an answer");
    expect(await counts()).toEqual([BOARD_BACKS, AWAY_AFTER - 1]);
  });

  it("is given back only in a board game in play, to someone with a seat", async () => {
    const [waiting] = await open(1);
    expect(await refusal(waiting, { t: "back" }, { skew: 0 })).toBe("not_now");
    const { a } = await dealt();
    const late = await Player.make();
    expect((await late.join(TABLE_JOIN_PATH, { code: a.state.code })).data.seat).toBe(-1);
    expect(await refusal(late, { t: "back" }, { skew: 0 })).toBe("not_now");
    const cards = await Player.make({ aged: true });
    expect((await cards.join(ROOMS, { room: "beginner" })).status).toBe(200);
    await plainDeals(cards.table);
    await deal(cards, { t: "start" });
    expect(await refusal(cards, { t: "back" }, { skew: 0 })).toBe("not_now");
  });

  it("is short while they are offline, whole again once they return, and a step they let run down by leaving counts as missed", async () => {
    const { table, mover, seen, resume } = await dealt();
    mover.close();
    await settle();
    expect(await seen()).toMatchObject({ steps: 0, total: CLOCK.away });
    await resume();
    expect(await seen()).toMatchObject({ steps: 0, total: FULL, timeouts: 0 });
  });

  it("counts a step that ran out after they dropped or left, towards being away only past 3 seconds, and coming back clears nothing", async () => {
    for (const [how, held, timeouts] of [["drop", 10_000, 1], ["drop", 2_000, 0], ["leave", 10_000, 1], ["leave", 2_000, 0]] as const) {
      const { a, table, mover, seat, seen } = await dealt();
      const { code } = a.state;
      await skew(table, held);
      if (how === "drop") mover.close();
      else mover.send({ t: "leave" });
      await settle();
      await advance(table, 1);
      await until(async () => (await seen()).steps === 1, "the server's step");
      const counted = { timeouts, missed: 0, missedOffline: 1 };
      expect(await seen(), `${how} after ${held}`).toMatchObject(counted);
      expect((await mover.join(TABLE_JOIN_PATH, { code })).data.seat).toBe(seat);
      expect(await seen(), `${how} after ${held}, back`).toMatchObject(counted);
      expect(await snapshot(table, (v) => v.state!.seats[seat].left)).toBe(false);
    }
  });

  it("is kept through an eviction, and a game saved without it keeps its old clock until the next step", async () => {
    const { a, b, table, mover } = await dealt();
    await skew(table, CLOCK.boardStep);
    mover.send({ t: "board", hand: 1, ply: 0, step: 0 });
    await until(() => a.state.hand.ply === 1, "a step");
    const clocks = () => snapshot(table, ({ state }) => [state!.hand!.turnSince, state!.hand!.shownAt] as const);
    const before = await clocks();
    expect(before[1]! - before[0]).toBe(CLOCK.boardReplayMost);
    await evictDurableObject(stubOf(table));
    a.send({ t: "ping" });
    await until(() => a.inbox.at(-1)?.t === "pong", "an answer");
    expect(await clocks()).toEqual(before);

    await patch(table, (s) => void delete s.hand!.shownAt, true);
    await evictDurableObject(stubOf(table));
    a.send({ t: "ping" });
    await settle();
    expect(await snapshot(table, (v) => v.viewFor(a.id).hand.turnTotal)).toBe(CLOCK.turn.board);
    const mirror = new BoardHand(SEED, 3, "mirror");
    mirror.apply(mirror.now().turn, 0);
    const [turn, step] = [mirror.now().turn, mirror.bot()];
    mirror.free();
    await skew(table, 3 * CLOCK.boardStep);
    [a, b][turn].send({ t: "board", hand: 1, ply: 1, step });
    await until(() => a.state.hand.ply === 2, "the next step");
    const [since, shown] = await clocks();
    expect(shown! - since).toBe(CLOCK.boardReplay);
  });

  it("never starts later than its cap, however many steps come", () => {
    let now = 1_000_000;
    let shown = now;
    for (let i = 0; i < TABLE_LIMITS.boardWritesMost; i++) {
      now += i % 2 ? CLOCK.bot : CLOCK.boardStep;
      shown = boardShownAt(shown, now);
      expect(shown - now).toBeGreaterThanOrEqual(CLOCK.boardReplay);
      expect(shown - now).toBeLessThanOrEqual(CLOCK.boardReplayMost);
    }
    expect(shown - now).toBe(CLOCK.boardReplayMost);
    expect(boardShownAt(shown, shown + 60_000)).toBe(shown + 60_000 + CLOCK.boardReplay);
  });
});

describe("a player who keeps missing steps", () => {
  const playing = async () => {
    const [a] = await open(1, LONG);
    a.send({ t: "seat", seat: 1, bot: 0 });
    await until(() => a.state.seats[1].kind === "bot", "a bot");
    await deal(a, { t: "start" });
    const seat = () => snapshot(a.table, (v) => [v.state!.phase, v.state!.seats[0].missed ?? 0, v.state!.seats[0].missedOffline ?? 0] as const);
    const mine = () => until(async () => (await snapshot(a.table, (v) => v.hand().turn)) === 0, "the player's turn");
    await mine();
    return { a, seat, mine };
  };

  it("is counted while offline too, coming back does not clear it, a step they take does", async () => {
    const { a, seat, mine } = await playing();
    a.close();
    await settle();
    await advance(a.table, CLOCK.away + 1);
    await mine();
    const [, online, offline] = await seat();
    expect(online).toBe(0);
    expect(offline).toBeGreaterThan(0);
    expect((await a.join(TABLE_RESUME_PATH, { table: a.table })).status).toBe(200);
    expect(await seat()).toEqual(["playing", 0, offline]);
    await skew(a.table, CLOCK.boardStep);
    const { ply } = (await a.latest()).hand;
    for (const step of [0, 1, 2]) if ((await refusal(a, { t: "board", hand: 1, ply, step }, { skew: 0 })) === null) break;
    expect((await seat()).slice(1)).toEqual([0, 0]);
  });

  it("is gone after 80, online and offline together, and not at 79; a new game counts afresh", async () => {
    expect(BOARD_MISSED_ANYWHERE).toBe(80);
    for (const [missed, missedOffline] of [[0, 78], [19, 59]]) {
      const { a, seat, mine } = await playing();
      await patch(a.table, (s) => void Object.assign(s.seats[0], { missed, missedOffline }));
      a.close();
      await settle();
      await patch(a.table, (s) => void (s.seats[0].offlineSince! += 10 * CLOCK.seatHold));
      await advance(a.table, CLOCK.away + 1);
      await mine();
      expect((await seat())[0], "79").toBe("playing");
      await advance(a.table, CLOCK.away + 1);
      await until(async () => (await seat())[0] === "waiting", `${missed} and ${missedOffline}: the game is given up`);
      expect(await snapshot(a.table, (v) => v.state!.hand!.result!.aborted)).toBe("abandoned");
    }
    const [b] = await open(2);
    await patch(b.table, (s) => void Object.assign(s.seats[1], { missed: 19, missedOffline: 60 }));
    b.send({ t: "start" });
    await until(() => b.state.phase === "playing", "a game");
    expect(await snapshot(b.table, (v) => [v.state!.seats[1].missed, v.state!.seats[1].missedOffline])).toEqual([undefined, undefined]);
  });
});

describe("a board game everyone left with someone waiting for a seat", () => {
  it("seats them, and with a bot there deals after the wait of any private room, not before", async () => {
    const [a] = await open(1, LONG);
    for (const seat of [1, 2]) a.send({ t: "seat", seat, bot: 0 });
    await until(() => a.state.seats[2].kind === "bot", "two bots");
    await deal(a, { t: "start" });
    const late = await Player.make();
    expect((await late.join(TABLE_JOIN_PATH, { code: a.state.code })).data.seat).toBe(-1);
    a.send({ t: "leave" });
    await settle();
    await advance(a.table, CLOCK.away + 1);
    const now = () => snapshot(a.table, (v) => ({ phase: v.state!.phase, hands: v.state!.hands, seats: v.state!.seats.map((x) => x.kind).sort() }));
    const seated = { phase: "waiting", hands: 1, seats: ["bot", "empty", "human"] };
    expect(await now()).toEqual(seated);
    await advance(a.table, CLOCK.privateFill - 5_000);
    expect(await now()).toEqual(seated);
    await advance(a.table, 5_001);
    await until(() => late.state.phase === "playing", "a game for whoever waited");
    expect(late.state.hand.n).toBe(2);
  });
});

describe("a board in the rules module", () => {
  it("refuses an index that is none, and gives no chance past the last", () => {
    const g = new BoardHand(SEED, 3, "test");
    g.apply(g.now().turn, 0);
    for (const bad of [-1, NaN, 0.5, Infinity, -Infinity, 2 ** 32]) expect(() => g.view(bad)).toThrow(RangeError);
    expect([g.view(0), g.view(1), g.now()].map((v) => v.chances.length)).toEqual([1, 0, 0]);
    g.free();
    expect(() => g.now()).toThrow("lost");
    expect(() => new BoardHand(SEED, 1, "test")).toThrow("seats");
  });

  it("frees the board a table held before, so waking again and again fills nothing", () => {
    const before = coreGeneration();
    for (let i = 0; i < 80; i++) new BoardHand(SEED, 3, "test").now();
    expect(coreGeneration()).toBe(before);
    new BoardHand(SEED, 3, "test").free();
  });

  it("throws the module away when abandoned boards fill it, and a board from before is never used again", () => {
    const first = new BoardHand(SEED, 3, "test");
    const before = coreGeneration();
    let left = 0;
    while (core().bg_new(1, left, 3) >= 0) left++;
    expect(left).toBeLessThan(64);
    const next = new BoardHand(SEED, 3, "other");
    expect(coreGeneration()).toBe(before + 1);
    expect(next.now().over).toBe(false);
    for (const use of [() => first.now(), () => first.bot(), () => first.apply(0, 0)]) expect(use).toThrow("lost");
    first.free();
    expect(next.now().turn).toBeGreaterThanOrEqual(0);
    next.free();
  });
});
