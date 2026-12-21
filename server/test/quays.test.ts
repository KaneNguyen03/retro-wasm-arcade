import { evictDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { TABLE_JOIN_PATH, TABLE_RESUME_PATH } from "../src/gen/proto";
import { CLOCK } from "../src/tables/config";
import { snapshot, stubOf, vars } from "./seams";
import { advance, banked, coins, deal, plainDeals, Player, refusal, settle, skew, until } from "./tables-helpers";

const game = "lantern_quays";
const rooms = "/v1/tables/rooms";
const create = { game, room: "standard" };
const quays = (ply: number, choice = 0, hand = 1) => ({ t: "quays", hand, ply, choice });

async function open(n: number): Promise<Player[]> {
  const host = await Player.make({ aged: true });
  const res = await host.join(rooms, create);
  expect(res.status).toBe(200);
  await plainDeals(host.table);
  const code = (await host.latest()).code;
  expect(res.data.link).toMatch(new RegExp("[?]room=" + code + "&g=lantern_quays$"));
  expect(host.state).toMatchObject({ game, kind: "private", host: true, phase: "waiting", hand: null });
  expect(host.state.seats.map((x: any) => x.kind)).toEqual(["human", "empty", "empty", "empty"]);
  const all = [host];
  for (let i = 1; i < n; ++i) {
    const p = await Player.make({ aged: true });
    expect((await p.join(TABLE_JOIN_PATH, { code, game })).status).toBe(200);
    expect((await p.latest()).you).toBe(i);
    all.push(p);
  }
  return all;
}

describe("Lantern Quays private rooms", () => {
  it("allows only private rooms and four seats, checks game, host and minimum occupancy", async () => {
    const [a] = await open(1);
    const b = await Player.make();
    expect((await b.join("/v1/tables/quick", create)).status).toBe(400);
    expect((await b.join(rooms, { ...create, seats: 5 })).status).toBe(400);
    expect((await b.join(TABLE_JOIN_PATH, { code: a.state.code, game: "poker" })).data.error).toBe("wrong_game");
    expect(await refusal(a, { t: "start" })).toBe("too_few");
    expect(await refusal(a, { t: "practice", points: 20 })).toBe("bad_input");
    expect(await refusal(a, { t: "seat", seat: 1, bot: 2 })).toBe("bad_input");
    await b.join(TABLE_JOIN_PATH, { code: a.state.code, game });
    expect(await refusal(b, { t: "start" })).toBe("not_host");
    expect(await refusal(b, { t: "seat", seat: 2, bot: 0 })).toBe("not_host");
  });

  it("rejects a stale game, duplicate move, bad choice, wrong seat and other games' moves", async () => {
    const [a, b] = await open(2);
    await deal(a, { t: "start" });
    const before = (await a.latest()).hand;
    expect(before).toMatchObject({ n: 1, ply: 0, seated: 3, turn: 0 });
    expect(before.rolls).toHaveLength(0);
    expect(await refusal(b, quays(0))).toBe("not_your_turn");
    expect(await refusal(a, quays(0, 0, 2))).toBe("stale");
    for (const m of [quays(0, 4), quays(0, 96), quays(0, 256), quays(0, -1), quays(0, 2 ** 32), quays(0, 0.1), { t: "pass", ply: 0 }, { t: "act", move: 0, ply: 0 }]) {
      if ("choice" in m && m.choice === 2 ** 32) await skew(a.table, 10_000);
      expect(await refusal(a, m, { skew: 100 })).toBe("bad_input");
    }
    expect(a.state.hand.choices).toEqual([]);
    expect(a.state.hand.rolls).toEqual(before.rolls);
    a.send(quays(0));
    await until(() => b.state.hand?.ply === 1, "a's move");
    expect(await refusal(a, quays(0))).toBe("stale");
    expect(b.state.hand).toMatchObject({ choices: [0], turn: 0, ply: 1 });
    expect(b.state.hand.rolls).toHaveLength(1);
    const rolls = b.state.hand.rolls;
    await skew(a.table, 2_000);
    expect(await refusal(a, quays(1, 0))).toBe("bad_input");
    expect(await refusal(b, quays(1, 1))).toBe("not_your_turn");
    a.send(quays(1, 1));
    await until(() => b.state.hand?.ply === 2, "a finishes the property decision");
    expect(b.state.hand).toMatchObject({ choices: [0, 1], turn: 1, ply: 2, rolls });
  });

  it("keeps the same public history after reconnect and lets a bot move on timeout", async () => {
    const [a, b] = await open(2);
    a.send({ t: "seat", seat: 3, bot: 0 });
    await until(() => b.state.seats[3].kind === "bot", "a bot after a gap");
    await deal(a, { t: "start" });
    expect((await a.latest()).hand.seated).toBe(11);
    await advance(a.table, CLOCK.turn.lantern_quays + 5);
    await until(() => b.state.hand?.ply === 1, "timeout rolls for seat 0");
    await advance(a.table, CLOCK.turn.lantern_quays + 5);
    await until(() => b.state.hand?.turn === 1, "timeout decides for seat 0");
    b.send(quays(2));
    await until(() => a.state.hand?.ply === 3, "seat 1 has rolled");
    const { choices, rolls } = a.state.hand;
    b.close();
    await settle();
    await evictDurableObject(stubOf(a.table));
    expect((await b.join(TABLE_RESUME_PATH, { table: b.table })).data.game).toBe(game);
    expect(await b.latest()).toMatchObject({ you: 1, hand: { choices, rolls, turn: 1 } });
    b.send(quays(3, 1));
    await until(() => b.state.hand?.ply === 6, "a human and the bot move after restoring the room");
    expect(b.state.hand.choices.slice(0, 4)).toEqual([...choices, 1]);
    expect(b.state.hand.rolls.slice(0, 2)).toEqual(rolls);
  });

  it("keeps late arrivals out of the current game and its results until the next setup", async () => {
    const [host, second] = await open(2);
    const join = { code: host.state.code, game };
    host.send({ t: "seat", seat: 2, bot: 0 });
    await until(() => host.state.seats[2].kind === "bot", "host added a bot");
    await deal(host, { t: "start" });
    const late = await Player.make();
    expect((await late.join(TABLE_JOIN_PATH, join)).data).toMatchObject({ seat: -1, waiting: 3 });
    expect(await late.latest()).toMatchObject({ you: -1, waiting: 3, hand: { seated: 7 } });
    expect(await refusal(late, quays(0))).toBe("not_playing");
    for (let ply = 0; ply < 72; ++ply) {
      const seat = (Math.floor(ply / 2) + Math.floor(ply / 6)) % 3;
      if (seat === 2) continue;
      const p = seat === 0 ? host : second;
      await until(() => p.state.hand?.ply === ply, "a human turn");
      await skew(host.table, 1_000);
      p.send(quays(ply, ply % 2));
    }
    await until(() => late.state.phase === "results", "late guest sees the results");
    const bot = late.state.seats[2].name;
    const last = await Player.make();
    expect((await last.join(TABLE_JOIN_PATH, join)).data).toMatchObject({ seat: -1, waiting: 2 });
    expect((await last.latest()).seats[2]).toMatchObject({ kind: "bot", name: bot });
    host.send({ t: "setup" });
    await until(() => late.state.you === 3 && last.state.you === 2, "the reserved seats are filled");
    await deal(host, { t: "start" });
    await until(() => last.state.hand?.n === 2, "new game");
    expect(last.state.hand).toMatchObject({ seated: 15, ply: 0, choices: [] });
  });

  it("plays all 48 turns with four humans and resets without staking, moving coins or banking table points", async () => {
    const players = await open(4);
    const a = players[0];
    const fifth = await Player.make();
    expect((await fifth.join(TABLE_JOIN_PATH, { code: a.state.code, game })).data.error).toBe("table_full");
    await vars(a.table, { TABLE_STAKES: "on", TABLE_POINTS: "on" });
    await deal(a, { t: "start" });
    expect(await snapshot(a.table, (v) => v.state!.hand!.ref)).toBeNull();
    for (let ply = 0; ply < 96; ++ply) {
      const p = players[(Math.floor(ply / 2) + Math.floor(ply / 8)) % 4];
      await until(() => p.state.hand?.ply === ply, "all moves arrived");
      expect(p.state.hand.turn).toBe(p.state.you);
      expect(p.state.hand.rolls).toHaveLength(Math.ceil(ply / 2));
      await skew(a.table, 1_000);
      p.send(quays(ply, ply % 2));
    }
    await until(() => players.every((p) => p.state.phase === "results"), "shared results");
    expect(a.state.hand.rolls).toHaveLength(48);
    expect(a.state.hand.choices).toHaveLength(96);
    expect(a.state.result.winners).toBeGreaterThan(0);
    for (const p of players) {
      expect({ ...p.state.hand, matchLeft: 0, turnLeft: 0 }).toEqual({ ...a.state.hand, matchLeft: 0, turnLeft: 0 });
      expect(p.state.result).toEqual(a.state.result);
      expect(p.state.stake.on).toBe(false);
      expect(await coins(p.id)).toBe(1000);
      expect((await banked(p.id)).rows).toEqual([]);
      const all = p.log.join("");
      expect(all).not.toMatch(/"seed"|"keyHash"|"account"|"stacks"|"deck"/);
      expect(p.inbox.some((m) => m.hand && "mine" in m.hand)).toBe(false);
      for (const person of players) expect(all).not.toContain(person.id);
      p.send({ t: "again" });
    }
    await until(() => a.state.hand?.n === 2, "rematch");
    expect(a.state.hand.choices).toEqual([]);
    expect(await refusal(a, quays(0))).toBe("stale");
  });
});
