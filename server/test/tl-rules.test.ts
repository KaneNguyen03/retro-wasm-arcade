// Tiến lên rule options a private room's host chooses (docs/cards.md, "Host
// rule options"; docs/online-tables.md): host only, before a hand, from the
// rules' own list (RULES), shown to every player, locked once a hand is
// dealt; the settlement is the rules crate's, computed here; the results
// show every seat's cards left and the session scoreboard.
import { describe, expect, it } from "vitest";
import { TABLE_LIMITS } from "../src/tables/config";
import { RULES } from "../src/tables/rules";
import { advance, coins, inside, Msg, plainDeals, Player, playOut, settle, skew } from "./tables-helpers";
import { CLOCK } from "../src/tables/config";

async function send(p: Player, msg: unknown): Promise<string | null> {
  const from = p.inbox.length;
  p.send(msg);
  await settle();
  await skew(p.table, 2_500);
  return p.inbox.slice(from).find((m) => m.t === "refused")?.reason ?? null;
}

const ALL = RULES.spadeThree | RULES.cong | RULES.leftoverBombs | (1 << RULES.payoutShift);

describe("Tiến lên host rule options", () => {
  it("only the host, only valid options, shown to all, locked during a hand", async () => {
    const [host, guest] = [await Player.make({ aged: true }), await Player.make({ aged: true })];
    await host.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(host.table);
    await guest.join(`/v1/tables/rooms/${host.state.code}`);
    expect((await guest.latest()).rules).toBe(RULES.defaults);
    expect(await send(guest, { t: "rules", rules: ALL })).toBe("not_host");
    for (const bad of [96, 127, 128, -1, 1.5, "3", null, 2 ** 40]) expect(await send(host, { t: "rules", rules: bad })).toBe("bad_input");
    expect(await send(host, { t: "rules", rules: RULES.defaults })).toBe("not_now");
    expect(await send(host, { t: "rules", rules: ALL })).toBeNull();
    expect((await guest.latest()).rules).toBe(ALL);
    host.send({ t: "start" });
    await settle(60);
    expect(await send(host, { t: "rules", rules: RULES.defaults })).toBe("not_now");
    expect(await inside(host.table, (t) => t.state!.hand!.rules)).toBe(ALL);
    // The hand is played and settled by the chosen rules: nhất ăn tất pays
    // only 1st, and the units are the crate's own settlement.
    const end = await playOut(host.table, [host, guest]);
    const view = await inside(host.table, (t) => (t as any).table().view());
    expect(view.rules).toBe(ALL);
    expect(end.result.units).toEqual(view.settlement);
    const first = end.result.finish[0];
    for (let s = 0; s < 4; s++) if (s !== first) expect(end.result.units[s] - end.result.breakdown.chops[s]).toBeLessThan(0);
    expect(end.result.units.reduce((a: number, b: number) => a + b, 0)).toBe(0);
    expect(end.rules).toBe(ALL);
    // Coins untouched (practice).
    expect(await coins(host.id)).toBe(1000);
    // Between hands the host may change them again; the next hand uses them.
    expect(await send(host, { t: "rules", rules: RULES.defaults | (2 << RULES.payoutShift) })).toBeNull();
    host.send({ t: "again" });
    guest.send({ t: "again" });
    await settle();
    await advance(host.table, CLOCK.results + 1);
    expect((await host.latest()).phase).toBe("playing");
    expect(await inside(host.table, (t) => t.state!.hand!.rules)).toBe(RULES.defaults | (2 << RULES.payoutShift));
  });

  it("public tables always play the defaults and take no options", async () => {
    const p = await Player.make({ aged: true });
    await p.join("/v1/tables/quick", { room: "beginner" });
    expect((await p.latest()).rules).toBe(RULES.defaults);
    expect(await send(p, { t: "rules", rules: ALL })).toBe("not_host");
  });

  it("option changes share the seat changes' write budget", async () => {
    const host = await Player.make({ aged: true });
    await host.join("/v1/tables/rooms", { room: "beginner" });
    await inside(host.table, (t) => {
      t.state!.seatChanges = TABLE_LIMITS.seatChangesPerHand;
    });
    expect(await send(host, { t: "rules", rules: ALL })).toBe("busy");
  });

  it("Poker tables take no Tiến lên options", async () => {
    const host = await Player.make({ aged: true });
    await host.join("/v1/tables/rooms", { room: "beginner", game: "poker" });
    expect(await send(host, { t: "rules", rules: ALL })).toBe("bad_input");
  });

  it("the session scoreboard adds up each hand's units by player, names only", async () => {
    const [host, guest] = [await Player.make({ aged: true }), await Player.make({ aged: true })];
    await host.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(host.table);
    await guest.join(`/v1/tables/rooms/${host.state.code}`);
    host.send({ t: "start" });
    await settle(60);
    const one = await playOut(host.table, [host, guest]);
    expect(one.tally.length).toBe(4);
    for (const line of one.tally) expect(line.units).toBe(one.result.units[line.seat]);
    // Names and units only: no account ids.
    expect(JSON.stringify(one.tally)).not.toContain(host.id);
    host.send({ t: "again" });
    guest.send({ t: "again" });
    await settle();
    await advance(host.table, CLOCK.results + 1);
    const two: Msg = await playOut(host.table, [host, guest]);
    for (const line of two.tally) {
      expect(line.units).toBe(one.result.units[line.seat] + two.result.units[line.seat]);
    }
    expect(two.tally.reduce((a: number, l: any) => a + l.units, 0)).toBe(0);
  });
});
