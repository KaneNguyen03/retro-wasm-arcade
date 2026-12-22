import { evictDurableObject } from "cloudflare:test";
import { expect, it } from "vitest";
import { QUAYS_VERSION, TABLE_JOIN_PATH } from "../src/gen/proto";
import { QuaysHand } from "../src/tables/rules";
import { clock, internals, seeds, snapshot, stubOf } from "./seams";
import { banked, coins, deal, Player, skew, until } from "./tables-helpers";

const game = "lantern_quays";
const SEATED = 3;
const TWELVE_ROUNDS = 12 * 2 * 2;
const LONGEST = 100;
const CREW = 96;
const STOPS = 32;

type View = ReturnType<QuaysHand["view"]>;

interface Script {
  seed: bigint;
  choices: number[];
  views: View[];
  bots: number[];
}

function script(seed: bigint): Script | null {
  const hand = new QuaysHand(seed, SEATED);
  const choices: number[] = [];
  const views = [hand.view()];
  const bots: number[] = [];
  try {
    while (!views[choices.length].over) {
      if (choices.length === LONGEST) return null;
      const { turn } = views[choices.length];
      const bot = hand.bot();
      const crews = choices.length % 2 ? Array.from({ length: STOPS }, (_, at) => CREW + at) : [];
      const choice = [...crews, bot].find((c) => hand.apply(turn, c).ok);
      if (choice === undefined) throw new Error(`seed ${seed}: the bot's choice ${bot} was refused`);
      bots.push(bot);
      choices.push(choice);
      views.push(hand.view());
    }
    return { seed, choices, views, bots };
  } finally {
    hand.free();
  }
}

function longGameWithCrew(): Script {
  for (let seed = 1n; seed <= 5_000n; seed++) {
    const s = script(seed);
    if (s && s.choices.length > TWELVE_ROUNDS + 2 && s.choices.some((c) => c >= CREW)) return s;
  }
  throw new Error("no seed plays past round 12 with a building crew");
}

it("Lantern Quays: a room evicted before rolls and decisions replays the same game to its end", async () => {
  const { seed, choices, views, bots } = longGameWithCrew();
  const a = await Player.make({ aged: true });
  expect((await a.join("/v1/tables/rooms", { game, room: "standard" })).status).toBe(200);
  const b = await Player.make({ aged: true });
  expect((await b.join(TABLE_JOIN_PATH, { code: (await a.latest()).code, game })).status).toBe(200);
  const players = [a, b];
  await seeds(a.table, () => seed);
  await clock(a.table, (c) => c.hold(c.now() - c.skew));
  await deal(a, { t: "start" });

  const seen = () => snapshot(a.table, (v) => players.map((p) => v.viewFor(p.id)));
  const evict = async () => {
    const before = await seen();
    const now = await snapshot(a.table, (v) => v.now);
    await evictDurableObject(stubOf(a.table));
    expect(await internals(a.table, (t) => t.game)).toBeNull();
    await clock(a.table, (c) => c.hold(now - c.skew));
    expect(await seen()).toEqual(before);
  };

  const crew = choices.findIndex((c) => c >= CREW);
  const evictions = new Set([1, 2, 3, crew, crew + 1, TWELVE_ROUNDS, TWELVE_ROUNDS + 1, choices.length - 1]);
  for (const [ply, choice] of choices.entries()) {
    const { turn, rolls } = views[ply];
    await until(() => players.every((p) => p.state.hand?.ply === ply), `ply ${ply}`);
    for (const p of players) expect(p.state).toMatchObject({ phase: "playing", hand: { turn, rolls, choices: choices.slice(0, ply) } });
    if (evictions.has(ply)) {
      await evict();
      expect(await internals(a.table, (t) => ({ view: t.market().view(), bot: t.market().bot() }))).toEqual({ view: views[ply], bot: bots[ply] });
    }
    await skew(a.table, 1_000);
    players[turn].send({ t: "quays", v: QUAYS_VERSION, hand: 1, ply, choice });
  }

  await until(() => players.every((p) => p.state.phase === "results"), "the results");
  await evict();
  const end = views[choices.length];
  for (const p of players) {
    expect(p.state.hand).toMatchObject({ ply: choices.length, turn: -1, rolls: end.rolls, choices });
    expect(p.state.result).toEqual({ winners: end.winners, aborted: null });
    expect(await coins(p.id)).toBe(1000);
    expect((await banked(p.id)).rows).toEqual([]);
    const all = p.log.join("");
    expect(all).not.toMatch(/"seed"|"keyHash"|"account"|"stacks"|"deck"/);
    for (const person of players) expect(all).not.toContain(person.id);
  }
});
