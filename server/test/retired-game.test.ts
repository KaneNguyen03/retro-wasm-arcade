import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { CLOSE_TABLE_CLOSED, TABLE_JOIN_PATH, TABLE_RESUME_PATH } from "../src/gen/proto";
import { patch, snapshot } from "./seams";
import { banked, coins, deal, plainDeals, Player, until } from "./tables-helpers";

const GAME = "lantern_quays";
const holds = async () => (await env.DB.prepare("SELECT ref FROM table_holds").all<{ ref: string }>()).results.map((r) => r.ref);
const gone = (table: string) => snapshot(table, async (v) => [v.state, Object.keys(await v.stored()), await v.alarm()]);

async function stored(playing: boolean): Promise<Player> {
  const host = await Player.make({ aged: true });
  expect((await host.join("/v1/tables/rooms", { room: "standard" })).status).toBe(200);
  await plainDeals(host.table);
  await host.latest();
  if (playing) await deal(host, { t: "start" });
  await patch(host.table, (s) => Object.assign(s, { game: GAME }), true);
  return host;
}

describe("a room stored for a game this server no longer runs", () => {
  it("in play: the next message ends it, releases its hold, moves no points or coins, and closes the socket and the room", async () => {
    await env.DB.prepare("DELETE FROM table_holds").run();
    const host = await stored(true);
    const code = host.state.code;
    const owned = [await coins(host.id), await banked(host.id)];
    expect(await holds()).toHaveLength(1);
    host.send({ t: "quays", hand: 1, ply: 0, choice: 0 });
    await until(() => host.closedWith !== null, "the room to close");
    expect(host.closedWith).toBe(CLOSE_TABLE_CLOSED);
    expect(await gone(host.table)).toEqual([null, [], null]);
    expect(await holds()).toEqual([]);
    expect([await coins(host.id), await banked(host.id)]).toEqual(owned);
    const back = await host.join(TABLE_JOIN_PATH, { code, game: GAME });
    expect([back.status, back.data.error]).toEqual([400, "bad_game"]);
    const plain = await host.join(TABLE_JOIN_PATH, { code });
    expect([plain.status, plain.data.error]).toEqual([404, "unknown_room"]);
  });

  it("waiting: a join by its code or a resume closes it and is told there is no such room", async () => {
    const host = await stored(false);
    const friend = await Player.make({ aged: true });
    const join = await friend.join(TABLE_JOIN_PATH, { code: host.state.code });
    expect([join.status, join.data.error]).toEqual([404, "unknown_room"]);
    await until(() => host.closedWith !== null, "the host's socket to close");
    expect(host.closedWith).toBe(CLOSE_TABLE_CLOSED);
    expect(await gone(host.table)).toEqual([null, [], null]);
    const resume = await host.join(TABLE_RESUME_PATH, { table: host.table });
    expect(resume.status).toBe(404);
  });
});
