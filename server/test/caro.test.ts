import { env, evictDurableObject, runDurableObjectAlarm } from "cloudflare:test";
import { afterEach, describe, expect, it } from "vitest";
import { CLOSE_TABLE_CLOSED, CLOSE_TABLES_FULL, CLOSE_TOO_LARGE, CLOSE_TOO_MANY, DUEL_LATE, DUEL_LEFT, DUEL_LONG, GAME_IDS, TABLE_JOIN_PATH, TABLE_RESUME_PATH } from "../src/gen/proto";
import { core, coreGeneration } from "../src/core";
import { TABLE_LIMITS } from "../src/limits/budgets";
import { utcDayOf } from "../src/shared/time";
import { CLOCK, CLOSED_SWITCHED_OFF, DUELS, isTableId, SEATS, shareLink } from "../src/tables/config";
import { DuelHand, duelRules, isDuelMove } from "../src/tables/rules_duel";
import { freeze, resumeCall, setTableWrites } from "./connection-helpers";
import { call, NOW } from "./helpers";
import { billNow, drained, patch, seeds, snapshot, stubOf, timers, vars } from "./seams";
import { advance, banked, coins, deal, Player, settle, skew, until, withoutCounts } from "./tables-helpers";

const ROOMS = "/v1/tables/rooms";
const CREATE = { game: "caro", room: "beginner" };
const WIN = [112, 0, 113, 2, 114, 4, 115, 6, 116];
const ROW = 0;
const FULL = 1;
const GIVEN_UP = 2;

async function open(first = 0): Promise<[Player, Player]> {
  const a = await Player.make({ aged: true });
  expect((await a.join(ROOMS, CREATE)).status).toBe(200);
  await seeds(a.table, () => BigInt(first));
  const b = await Player.make({ aged: true });
  expect((await b.join(TABLE_JOIN_PATH, { code: a.state.code, game: "caro" })).status).toBe(200);
  await a.latest();
  return [a, b];
}

async function game(first = 0): Promise<[Player, Player]> {
  const both = await open(first);
  await freeze(both[0].table);
  await deal(both[0], { t: "start" });
  await skew(both[0].table, CLOCK.duelMove);
  return both;
}

const act = (move: unknown, ply: unknown) => ({ t: "act", move, ply });

async function play(players: Player[], moves: number[], between: () => Promise<void> = () => skew(players[0].table, 1_000)): Promise<void> {
  await players[0].latest();
  await skew(players[0].table, CLOCK.duelMove);
  for (const move of moves) {
    const { hand } = players[0].state;
    players.find((p) => p.state.you === hand.turn)!.send(act(move, hand.ply));
    await until(() => players.every((p) => p.state.phase === "results" || p.state.hand.ply > hand.ply), `move ${move}`);
    await between();
  }
}

async function refusal(p: Player, msg: unknown, by = { skew: 2_500 }): Promise<string | null> {
  const from = p.inbox.length;
  p.send(msg);
  p.send({ t: "ping" });
  await until(() => p.inbox.slice(from).some((m) => m.t === "pong"), `an answer to ${JSON.stringify(msg)}`);
  await skew(p.table, by.skew);
  return p.inbox.slice(from).find((m) => m.t === "refused")?.reason ?? null;
}

const stateOf = (table: string) => snapshot(table, (v) => withoutCounts(v.state));

afterEach(() => {
  env.TABLE_DUEL = "on";
});

describe("the games for two switched off", () => {
  it("answer no route and open no room or socket, and the board game's switch does not turn them on", async () => {
    const p = await Player.make();
    const { data } = await call("POST", ROOMS, { key: p.key, body: CREATE, now: NOW });
    for (const off of ["off", undefined, "ON", "true"]) {
      env.TABLE_DUEL = off;
      expect((await p.join(ROOMS, CREATE)).data.error).toBe("bad_game");
      expect((await p.join(TABLE_JOIN_PATH, { code: data.code, game: "caro" })).data.error).toBe("bad_game");
    }
    p.table = data.table;
    await vars(p.table, { TABLE_DUEL: "off" });
    await expect(p.connect(data.ticket)).rejects.toThrow("bad_ticket");
    expect((await p.join(TABLE_RESUME_PATH, { table: data.table })).status).toBe(404);
    expect((await p.join(TABLE_JOIN_PATH, { code: data.code })).status).toBe(404);
  });

  it("end a game in play with no winner and send both away", async () => {
    const [a, b] = await game();
    await play([a, b], WIN.slice(0, 3));
    await vars(a.table, { TABLE_DUEL: "off" });
    let why = "";
    b.ws!.addEventListener("close", (e) => (why = e.reason));
    b.send(act(2, 3));
    await until(() => a.closedWith !== null && b.closedWith !== null, "both leave");
    expect([a.closedWith, b.closedWith, why]).toEqual([CLOSE_TABLES_FULL, CLOSE_TABLES_FULL, CLOSED_SWITCHED_OFF]);
    const s = await snapshot(a.table, (v) => v.state!);
    expect(s.hand).toMatchObject({ result: { aborted: "tables_full", finish: [] } });
    expect([s.hand!.moves.length, s.seats.map((x) => x.kind)]).toEqual([3, ["empty", "empty"]]);
  });
});

describe("a private room for two", () => {
  it("has two seats, no bots and no public table, and no number of the page's changes that", async () => {
    expect([DUELS.caro, SEATS.caro, GAME_IDS.includes("caro")]).toEqual([0, 2, false]);
    const p = await Player.make();
    expect((await p.join("/v1/tables/quick", CREATE)).data.error).toBe("bad_game");
    for (const seats of [2, 3, 6]) expect((await p.join(ROOMS, { ...CREATE, seats })).data.error).toBe("bad_seats");
    for (const no of ["toString", "constructor", "CARO", "", 0, null, ["caro"]]) expect((await p.join(ROOMS, { ...CREATE, game: no })).data.error).toBe("bad_game");
    const r = await p.join(ROOMS, CREATE);
    expect(r.data).toMatchObject({ game: "caro", rules: duelRules(), seat: 0, waiting: -1 });
    expect(r.data.link).toMatch(new RegExp(`\\?room=${r.data.code}&g=caro$`));
    expect(shareLink("https://a.test/?room=", "C0DE", "caro")).toBe("https://a.test/?room=C0DE&g=caro");
    expect([isTableId(r.data.table), isTableId("c-beginner-0123456789")]).toEqual([true, false]);
    expect(await p.latest()).toMatchObject({ t: "state", game: "caro", rules: duelRules(), phase: "waiting", startsIn: null, hand: null, result: null, host: true });
    expect(p.state.seats.map((x: { kind: string }) => x.kind)).toEqual(["human", "empty"]);
    expect(await refusal(p, { t: "start" })).toBe("too_few");
    for (const m of [{ t: "seat", seat: 1, bot: 0 }, { t: "seat", seat: 1, bot: 2 }, { t: "practice", points: 5 }, { t: "practice", chips: 500, blind: 10 }, { t: "rules", rules: 1 }]) expect(await refusal(p, m, { skew: 10_000 })).toBe("bad_input");
    expect(p.state.seats.map((x: { kind: string }) => x.kind)).toEqual(["human", "empty"]);
  });

  it("starts when its host says so and both are there, and never by itself", async () => {
    const [a, b] = await open();
    expect(await refusal(b, { t: "start" })).toBe("not_host");
    await advance(a.table, CLOCK.privateFill + 1_000);
    expect((await a.latest()).phase).toBe("waiting");
    b.close();
    await settle();
    expect(await refusal(a, { t: "start" })).toBe("too_few");
    expect((await b.join(TABLE_RESUME_PATH, { table: b.table })).data).toMatchObject({ game: "caro", rules: duelRules(), seat: 1 });
    await deal(a, { t: "start" });
    expect(await b.latest()).toMatchObject({ phase: "playing", hand: { n: 1, ply: 0, first: 0, turn: 0, turnTotal: CLOCK.turn.caro, moves: "" } });
  });

  it("takes no third person, before the game, in it or after it, and no card game's code", async () => {
    const [a, b] = await open();
    const c = await Player.make();
    const join = () => c.join(TABLE_JOIN_PATH, { code: a.state.code, game: "caro" });
    expect((await c.join(TABLE_JOIN_PATH, { code: a.state.code, game: "tien_len" })).data.error).toBe("wrong_game");
    expect((await join()).data.error).toBe("table_full");
    await deal(a, { t: "start" });
    const before = await stateOf(a.table);
    expect((await join()).data.error).toBe("table_full");
    expect((await c.join(TABLE_RESUME_PATH, { table: a.table })).data.error).toBe("not_seated");
    expect(await stateOf(a.table)).toEqual(before);
    await play([a, b], WIN);
    expect((await join()).data.error).toBe("table_full");
    expect(a.state.seats.map((x: { next: unknown }) => x.next)).toEqual([null, null]);
  });

  it("closes after half an hour in which nobody started a game, though both sit there", async () => {
    const [a, b] = await open();
    await advance(a.table, CLOCK.lonely - 5_000);
    expect(a.closedWith).toBeNull();
    await advance(a.table, 6_000);
    await until(() => a.closedWith !== null && b.closedWith !== null, "the room closes");
    expect([a.closedWith, b.closedWith]).toEqual([CLOSE_TABLE_CLOSED, CLOSE_TABLE_CLOSED]);
    expect(await snapshot(a.table, (v) => v.state)).toBeNull();
  });
});

describe("a move in a game for two", () => {
  it("is taken only from its own seat's socket, on its turn, at its count, on an open square; a refusal changes nothing", async () => {
    const [a, b] = await game();
    await play([a, b], [112]);
    const before = await stateOf(a.table);
    const refused = async (p: Player, m: unknown, why: string) => {
      expect(await refusal(p, m, { skew: 10_000 }), JSON.stringify(m)).toBe(why);
      await patch(a.table, (s) => void (s.hand!.turnSince += 10_000));
    };
    await refused(a, act(0, 1), "not_your_turn");
    await refused(a, { ...act(0, 1), seat: 1, account: b.id }, "not_your_turn");
    await refused(a, act(-1, 1), "not_your_turn");
    for (const ply of [0, 2, -1, "1", null, undefined, 1.5]) await refused(b, act(0, ply), "stale");
    for (const move of [112, 225, -2, 0.5, 2 ** 31, 2 ** 32, 2 ** 53, 1e300, "0", null, undefined, true, [0], { move: 0 }]) await refused(b, act(move, 1), "bad_input");
    for (const m of [{ t: "play", cards: 1, ply: 1 }, { t: "pass", ply: 1 }, { t: "board", hand: 1, ply: 1, step: 0 }]) await refused(b, m, "bad_input");
    const after = await stateOf(a.table);
    expect(after.hand.turnSince).toBeGreaterThan(before.hand.turnSince);
    expect({ ...after, hand: { ...after.hand, turnSince: 0 } }).toEqual({ ...before, hand: { ...before.hand, turnSince: 0 } });
    expect(await refusal(b, act(0, 1))).toBeNull();
    expect((await a.latest()).hand).toMatchObject({ ply: 2, turn: 0, moves: "112,0" });
    expect([-1, 0, 224, 2 ** 31 - 1].every(isDuelMove) && ![-2, 0.5, NaN, Infinity, 2 ** 31, "1", null].some(isDuelMove)).toBe(true);
  });

  it("comes at least 300 ms after the last one, or the deal; one sooner is refused, costs no refusal and may be sent again", async () => {
    const [a, b] = await open();
    await freeze(a.table);
    await deal(a, { t: "start" });
    for (const [p, move, ply] of [[a, 112, 0], [b, 0, 1]] as const) {
      const before = await stateOf(a.table);
      for (let i = 0; i < 8; i++) expect(await refusal(p, act(move, ply), { skew: 0 })).toBe("too_fast");
      expect(await refusal(p === a ? b : a, act(1, ply), { skew: CLOCK.duelMove - 1 })).toBe("not_your_turn");
      expect(await refusal(p, act(move, ply), { skew: 1 })).toBe("too_fast");
      expect(await stateOf(a.table)).toEqual(before);
      expect(await refusal(p, act(move, ply), { skew: 0 })).toBeNull();
      await until(() => a.state.hand.ply === ply + 1, "the move");
    }
    expect([a.closedWith, b.closedWith, a.state.hand.moves]).toEqual([null, null, "112,0"]);
  });

  it("after the end changes nothing, and neither does one before the start", async () => {
    const [a, b] = await open();
    expect(await refusal(a, act(0, 0))).toBe("not_playing");
    await deal(a, { t: "start" });
    await play([a, b], WIN);
    const before = await stateOf(a.table);
    for (const p of [a, b]) for (const ply of [0, WIN.length]) for (const move of [5, -1]) expect(await refusal(p, act(move, ply))).toBe("not_playing");
    expect(await stateOf(a.table)).toEqual(before);
  });

  it("in a flood, a broken one or one too long closes the sender's socket at most, and the other plays on", async () => {
    const [a, b] = await game();
    for (const raw of ["", "{", "null", "[]", "7", '"act"']) b.ws!.send(raw);
    await settle(60);
    expect(b.inbox.filter((m) => m.t === "error" && m.code === "bad_message")).toHaveLength(6);
    const before = await stateOf(a.table);
    await skew(a.table, 10_000);
    for (let i = 0; i < 40; i++) if (b.closedWith === null) b.send(act(i, 0));
    await until(() => b.closedWith !== null, "the flood ends");
    expect(b.closedWith).toBe(CLOSE_TOO_MANY);
    await drained(a.table);
    const after = await stateOf(a.table);
    expect([after.hand, after.phase, a.closedWith]).toEqual([before.hand, "playing", null]);
    await skew(a.table, 10_000);
    expect((await b.join(TABLE_RESUME_PATH, { table: b.table })).status).toBe(200);
    b.ws!.send(JSON.stringify({ ...act(0, 0), pad: "x".repeat(1_100) }));
    await until(() => b.closedWith !== null, "the long one");
    expect(b.closedWith).toBe(CLOSE_TOO_LARGE);
    expect(await refusal(a, act(112, 0))).toBeNull();
    expect((await a.latest()).hand.moves).toBe("112");
  });
});

describe("the clock of a game for two", () => {
  it("gives 30 seconds a move, whoever is offline, and late means lost", async () => {
    for (const offline of [false, true]) {
      const [a, b] = await game();
      await play([a, b], [112]);
      if (offline) {
        b.close();
        await settle();
      }
      const since = await snapshot(a.table, (v) => v.now - v.state!.hand!.turnSince);
      await advance(a.table, CLOCK.turn.caro - since - 1);
      expect(await snapshot(a.table, (v) => [v.state!.phase, v.state!.hand!.moves.length])).toEqual(["playing", 1]);
      await advance(a.table, 1);
      await until(() => a.state.phase === "results", "the time is up");
      expect(a.state).toMatchObject({ hand: { ply: 1, moves: "112", turn: -1 }, result: { winner: 0, how: DUEL_LATE, aborted: null } });
    }
  });

  it("is not set back by coming back, and a move that arrives late is not taken though no alarm ran", async () => {
    const [a, b] = await game();
    await play([a, b], [112]);
    await skew(a.table, 20_000);
    b.close();
    await settle();
    expect((await b.join(TABLE_RESUME_PATH, { table: b.table })).status).toBe(200);
    expect(b.state.hand.turnLeft).toBeLessThanOrEqual(10_000);
    await skew(a.table, 10_000);
    expect(await refusal(b, act(0, 1))).toBe("not_playing");
    expect((await b.latest()).result).toEqual({ winner: 0, how: DUEL_LATE, aborted: null });
    expect(b.state.hand.moves).toBe("112");
  });

  it("has no loser when both are offline, and none when the table itself was away", async () => {
    const [a, b] = await game();
    await play([a, b], [112]);
    for (const p of [a, b]) p.close();
    await settle();
    await advance(a.table, CLOCK.turn.caro);
    expect(await snapshot(a.table, (v) => [v.state!.phase, v.state!.hand!.result!.aborted, v.state!.hand!.result!.finish])).toEqual(["results", "abandoned", []]);

    const [c, d] = await game();
    await play([c, d], [112]);
    await evictDurableObject(stubOf(c.table));
    await skew(c.table, CLOCK.turn.caro + CLOCK.cutShort + 120_000);
    c.send({ t: "ping" });
    await until(() => c.state.phase === "results", "the game is given up");
    expect(c.state.result).toEqual({ winner: -1, how: -1, aborted: "tables_full" });
  });

  it("ends a game at 20 minutes as a draw", async () => {
    const [a, b] = await game();
    await play([a, b], [112]);
    await patch(a.table, (s) => void (s.hand!.startedAt -= CLOCK.handMax));
    await advance(a.table, 1);
    await until(() => a.state.phase === "results", "the draw");
    expect(a.state.result).toEqual({ winner: -1, how: DUEL_LONG, aborted: null });
  });
});

describe("leaving and coming back", () => {
  it("leaving loses at once, on either's turn, and frees the seat", async () => {
    for (const leaver of [0, 1]) {
      const both = await game();
      await play(both, [112]);
      const [gone, stays] = [both[leaver], both[1 - leaver]];
      gone.send({ t: "leave" });
      await until(() => stays.state.phase === "results", "the end");
      expect(stays.state.result).toEqual({ winner: 1 - leaver, how: DUEL_LEFT, aborted: null });
      expect(stays.state.seats[leaver].kind).toBe("empty");
      expect(stays.state.host).toBe(true);
      expect((await resumeCall(gone)).status).toBe(404);
      stays.send({ t: "again" });
      await until(() => stays.state.phase === "waiting", "the room waits for somebody");
      expect(await snapshot(stays.table, (v) => v.state!.hands)).toBe(1);
      const next = await Player.make();
      expect((await next.join(TABLE_JOIN_PATH, { code: stays.state.code, game: "caro" })).data.seat).toBe(leaver);
    }
  });

  it("whoever stays keeps the seat and the room, though the other left before their first move in game after game", async () => {
    const [a, b] = await game();
    b.send({ t: "leave" });
    await until(() => a.state.phase === "results", "the first game's end");
    a.send({ t: "again" });
    await until(() => a.state.phase === "waiting", "the waiting room");
    const c = await Player.make();
    expect((await c.join(TABLE_JOIN_PATH, { code: a.state.code, game: "caro" })).data.seat).toBe(1);
    await deal(a, { t: "start" });
    await skew(a.table, CLOCK.duelMove);
    expect((await a.latest()).hand).toMatchObject({ n: 2, first: 1 });
    await play([a, c], [112]);
    c.send({ t: "leave" });
    await until(() => a.state.phase === "results", "the second game's end");
    a.send({ t: "again" });
    await until(() => a.state.phase === "waiting", "the waiting room again");
    expect(a.state).toMatchObject({ you: 0, host: true });
    expect(await snapshot(a.table, (v) => v.state!.seats[0].idleHands)).toBe(0);
  });

  it("who lets the time run out without a move in two games gives the seat up, and the other keeps theirs", async () => {
    const [a, b] = await game(1);
    await advance(a.table, CLOCK.turn.caro);
    await until(() => a.state.phase === "results", "the first time-out");
    for (const p of [a, b]) p.send({ t: "again" });
    await until(() => a.state.hand?.n === 2, "the second game");
    await play([a, b], [112]);
    await advance(a.table, CLOCK.turn.caro);
    await until(() => a.state.phase === "results", "the second time-out");
    for (const p of [a, b]) p.send({ t: "again" });
    await until(() => a.state.phase === "waiting", "the waiting room");
    expect(a.state.seats.map((x: { kind: string }) => x.kind)).toEqual(["human", "empty"]);
  });

  it("two who take turns at letting the time run out with no move hold the room for three games and no more", async () => {
    const [a, b] = await game();
    for (const n of [1, 2, 3]) {
      expect((await a.latest()).hand).toMatchObject({ n, ply: 0, turn: (n + 1) % 2 });
      await advance(a.table, CLOCK.turn.caro);
      await until(() => a.state.phase === "results" && b.state.phase === "results", `time-out ${n}`);
      for (const p of [a, b]) p.send({ t: "again" });
      await until(() => a.state.phase === "waiting" || a.state.hand?.n === n + 1, `what follows game ${n}`);
    }
    expect(a.state).toMatchObject({ phase: "waiting", you: -1 });
    expect(a.state.seats.map((x: { kind: string }) => x.kind)).toEqual(["empty", "human"]);
  });

  it("when both leave, one after the other, the first has lost and the room empties and closes", async () => {
    const [a, b] = await game();
    await play([a, b], [112]);
    a.send({ t: "leave" });
    b.send({ t: "leave" });
    await settle(60);
    await drained(a.table);
    const s = await snapshot(a.table, (v) => v.state!);
    expect([s.hand!.result!.finish, s.hand!.result!.how, s.seats.map((x) => x.kind), s.hands]).toEqual([[1], DUEL_LEFT, ["empty", "empty"], 1]);
    await advance(a.table, CLOCK.resultsPrivate + 1);
    await advance(a.table, CLOCK.idleClose + CLOCK.resultsPrivate);
    expect(await snapshot(a.table, (v) => v.state)).toBeNull();
  });

  it("giving up is a move of one's own turn", async () => {
    const [a, b] = await game(1);
    expect(await refusal(a, act(-1, 0))).toBe("not_your_turn");
    expect(await refusal(b, act(-1, 0))).toBeNull();
    await until(() => a.state.phase === "results", "the end");
    expect(a.state).toMatchObject({ hand: { moves: "-1" }, result: { winner: 0, how: GIVEN_UP, aborted: null } });
  });

  it("a ticket opens one socket, as the account it was made for, whoever holds it", async () => {
    const [a, b] = await game();
    b.close();
    await settle();
    const { data } = await resumeCall(b);
    const thief = await Player.make();
    thief.table = b.table;
    expect((await resumeCall(thief)).data.error).toBe("not_seated");
    await expect(thief.connect("A".repeat(32))).rejects.toThrow("bad_ticket");
    await thief.connect(data.ticket);
    expect(thief.state.you).toBe(1);
    await expect(b.connect(data.ticket)).rejects.toThrow("bad_ticket");
    expect(await refusal(thief, act(112, 0))).toBe("not_your_turn");
    expect((await b.join(TABLE_RESUME_PATH, { table: b.table })).data.seat).toBe(1);
    await until(() => thief.closedWith !== null, "the seat's own player takes it back");
  });

  it("an evicted table plays on from its moves, and one dealt under other rules ends with no winner", async () => {
    const [a, b] = await game();
    await play([a, b], WIN.slice(0, 8));
    const skewed = await snapshot(a.table, (v) => v.now - Date.now());
    await evictDurableObject(stubOf(a.table));
    await skew(a.table, skewed - (await snapshot(a.table, (v) => v.now - Date.now())));
    expect(await refusal(a, act(116, 8))).toBeNull();
    await until(() => b.state.phase === "results", "the row");
    expect(b.state).toMatchObject({ hand: { moves: WIN.join(",") }, result: { winner: 0, how: ROW, aborted: null } });

    const [c, d] = await game();
    await play([c, d], [112]);
    await patch(c.table, (s) => void (s.hand!.build = "0"));
    d.send(act(0, 1));
    await until(() => c.state.phase === "results", "the end");
    expect(c.state).toMatchObject({ hand: null, result: { winner: -1, how: -1, aborted: "rules_changed" } });
  });
});

describe("the next game for two", () => {
  it("is dealt only when both ask, and the other seat begins it", async () => {
    const [a, b] = await game(1);
    await play([a, b], WIN);
    expect(a.state.result).toEqual({ winner: 1, how: ROW, aborted: null });
    a.send({ t: "again" });
    await settle();
    await advance(a.table, CLOCK.resultsPrivate - 30_000);
    expect(a.state.phase).toBe("results");
    b.send({ t: "again" });
    await until(() => a.state.phase === "playing", "the second game");
    expect(a.state.hand).toMatchObject({ n: 2, first: 0, turn: 0, moves: "" });
  });

  it("never comes by itself: after a minute the room waits for its host", async () => {
    for (const asks of [0, 1]) {
      const [a, b] = await game();
      await play([a, b], WIN);
      if (asks) b.send({ t: "again" });
      await settle();
      await advance(a.table, CLOCK.resultsPrivate + 1_000);
      await until(() => a.state.phase === "waiting", "the waiting room");
      await advance(a.table, CLOCK.privateFill + 1_000);
      expect(await snapshot(a.table, (v) => [v.state!.phase, v.state!.hands])).toEqual(["waiting", 1]);
      expect(await refusal(a, { t: "start" })).toBeNull();
      expect((await b.latest()).hand).toMatchObject({ n: 2, first: 1 });
    }
  });

  it("is not dealt against somebody who is offline", async () => {
    const [a, b] = await game();
    await play([a, b], WIN);
    b.send({ t: "again" });
    await settle();
    b.close();
    await settle();
    a.send({ t: "again" });
    await settle();
    expect(await snapshot(a.table, (v) => v.state!.phase)).toBe("results");
    await advance(a.table, CLOCK.resultsPrivate + 1_000);
    expect(await snapshot(a.table, (v) => [v.state!.phase, v.state!.hands])).toEqual(["waiting", 1]);
  });
});

const LEDGERS = ["tickets", "bests", "weekly", "hand_points", "coin_claims", "coin_ledger", "coin_hands", "coin_holds", "coin_table_wins", "coin_pairs", "coin_flags"];

describe("what a game for two awards, tells and costs", () => {
  it("awards nothing with points and stakes on: no row of any ledger, no coin, no point, no score run", async () => {
    const [a, b] = await open();
    await vars(a.table, { TABLE_STAKES: "on", TABLE_POINTS: "on" });
    const rows = async () => Promise.all([...LEDGERS.map((t) => env.DB.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first<number>("n")), ...[a, b].flatMap((p) => [coins(p.id), banked(p.id)])]);
    const before = await rows();
    await deal(a, { t: "start" });
    await play([a, b], WIN);
    a.send({ t: "again" });
    b.send({ t: "again" });
    await until(() => a.state.hand?.n === 2, "a second game");
    b.send({ t: "leave" });
    await until(() => a.state.phase === "results", "its end");
    await drained(a.table);
    expect(await rows()).toEqual(before);
    const s = await snapshot(a.table, (v) => v.state!);
    expect([s.credits, s.tally, s.hand!.ref, s.hand!.escrow, s.hand!.staked, s.hand!.earned, s.hand!.result!.units, s.hand!.result!.coins]).toEqual([undefined, undefined, null, "none", [], undefined, [0, 0], [null, null]]);
    for (const game of ["caro", 0]) expect((await call("POST", "/v1/runs", { key: a.key, body: { game }, now: NOW })).data.error).toBe("unknown_game");
    for (const p of [a, b]) expect(p.log.join("")).not.toMatch(new RegExp(`"seed"|"keyHash"|"ipKey"|"account"|"build"|${a.id}|${b.id}`));
  });

  it("needs room for its own 300 writes at the deal, more than a full board takes, and not one more", async () => {
    expect(TABLE_LIMITS.duelWritesHold).toBe(300);
    for (const room of [299, 300]) {
      const [a] = await open();
      const day = await snapshot(a.table, (v) => utcDayOf(v.now));
      await env.DB.prepare("DELETE FROM table_holds").run();
      await setTableWrites(day, TABLE_LIMITS.writesAllTablesDay - room);
      a.send({ t: "start" });
      await until(() => a.closedWith !== null || a.state.phase === "playing", "a deal or none");
      expect([room, a.closedWith, a.state.phase === "playing"]).toEqual(room < 300 ? [room, CLOSE_TABLES_FULL, false] : [room, null, true]);
      await setTableWrites(day, 0);
    }
  });

  async function cost(moves: number[], seconds: number) {
    const day = async () => (await env.DB.prepare("SELECT writes, d1_rows, requests FROM table_writes WHERE day = ?").bind(utcDayOf(NOW)).first<{ writes: number; d1_rows: number; requests: number }>()) ?? { writes: 0, d1_rows: 0, requests: 0 };
    const from = await day();
    const [a, b] = await open();
    const { table } = a;
    let timed = 0;
    await timers(table, () => void timed++);
    let alarms = 0;
    let set: number | null = null;
    let due = Infinity;
    const look = async () => {
      const [alarm, now] = await snapshot(table, async (v) => [await v.alarm(), v.now] as const);
      if (alarm !== set) [set, due] = [alarm, alarm === null ? Infinity : now + alarm - Date.now()];
      return now;
    };
    const pass = async () => {
      await look();
      await skew(table, 1_000 * seconds);
      if ((await look()) < due) return;
      alarms++;
      await runDurableObjectAlarm(stubOf(table));
      set = null;
      await look();
    };
    const spent = async () => {
      await drained(table);
      await billNow(table);
      const now = await day();
      return { requests: now.requests - from.requests, writes: now.writes - from.writes, rows: now.d1_rows - from.d1_rows };
    };
    const seated = await spent();
    await deal(a, { t: "start" });
    await play([a, b], moves, pass);
    await until(() => a.state.phase === "results", "the end");
    const ended = await spent();
    return { result: a.state.result, game: { requests: ended.requests - seated.requests, writes: ended.writes - seated.writes, rows: ended.rows - seated.rows }, seated, alarms, timed, table };
  }

  const quiet = (n: number) => {
    const seat = (i: number) => (Math.floor(i / 30) + (i % 15)) % 2;
    const [mine, theirs] = [0, 1].map((s) => Array.from({ length: 225 }, (_, i) => i).filter((i) => seat(i) === s));
    return Array.from({ length: n }, (_, i) => (i % 2 ? theirs : mine)[i >> 1]);
  };

  it("costs about a request and a write a move, runs no timer between moves, and a full board stays under what the day's caps charge for", async () => {
    const usual = await cost([...quiet(49), -1], 6);
    const full = await cost(quiet(225), 5);
    console.log(`caro, 50 moves at 6 s: ${JSON.stringify(usual)}`);
    console.log(`caro, 225 moves at 5 s: ${JSON.stringify(full)}`);
    expect([usual.result, full.result]).toEqual([{ winner: 0, how: GIVEN_UP, aborted: null }, { winner: -1, how: FULL, aborted: null }]);
    for (const c of [usual, full]) expect(c.timed, "a timer would keep the table awake").toBe(0);
    expect(usual.game.requests).toBeLessThanOrEqual(75);
    expect(usual.game.writes).toBeLessThanOrEqual(TABLE_LIMITS.writesPerHand);
    expect(usual.game.rows).toBeLessThanOrEqual(25);
    expect(full.game.requests).toBeLessThanOrEqual(300);
    expect(full.game.writes).toBeLessThanOrEqual(TABLE_LIMITS.duelWritesHold);
    const hands = await env.DB.prepare("SELECT MAX(hands) AS n FROM table_hands").first<number>("n");
    expect(hands, "the full board is charged as the hands its writes are worth").toBe(Math.ceil(full.game.writes / TABLE_LIMITS.writesPerHand));
  });
});

describe("a game for two in the rules module", () => {
  it("frees the one its table held before, and throws the module away when abandoned ones fill it", () => {
    const before = coreGeneration();
    for (let i = 0; i < 80; i++) new DuelHand(0, 0, "test").now();
    expect(coreGeneration()).toBe(before);
    const first = new DuelHand(0, 0, "test");
    let left = 0;
    while (core().du_new(0, 0) >= 0) left++;
    expect(left).toBeLessThan(64);
    const next = new DuelHand(0, 1, "other");
    expect(coreGeneration()).toBe(before + 1);
    for (const use of [() => first.now(), () => first.apply(0, 0)]) expect(use).toThrow("lost");
    first.free();
    expect(next.now()).toEqual({ turn: 1, over: false, winner: -1, how: -1 });
    next.free();
    expect(() => next.now()).toThrow("lost");
    for (const [game, seat] of [[1, 0], [0, 2], [0, -1]]) expect(() => new DuelHand(game, seat, "test")).toThrow("no such");
  });

  it("refuses without a change, and says how a game ended", () => {
    const g = new DuelHand(0, 0, "test");
    for (const [i, move] of WIN.entries()) {
      for (const bad of [-2, 0.5, 225, 2 ** 32 + 1, NaN]) expect(g.apply(i % 2, bad)).toEqual({ ok: false, refusal: "bad_input" });
      expect(g.apply(1 - (i % 2), move)).toEqual({ ok: false, refusal: "not_your_turn" });
      expect(g.apply(i % 2, move)).toEqual({ ok: true });
    }
    expect(g.now()).toEqual({ turn: 0, over: true, winner: 0, how: ROW });
    expect(g.apply(1, 50)).toEqual({ ok: false, refusal: "hand_over" });
    g.free();
  });
});
