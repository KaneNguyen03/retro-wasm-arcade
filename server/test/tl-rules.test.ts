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
    // A practice table (the tests' server plays for stakes otherwise).
    await inside(host.table, (t: any) => {
      t.env = { ...t.env, TABLE_STAKES: "off" };
    });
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
    // Practice (TABLE_STAKES off for this table, set before the deal): no
    // stake is held from players who could stake, and no coins move.
    expect(end.result.coins).toEqual([null, null, null, null]);
    expect(await coins(host.id)).toBe(1000);
    expect(await coins(guest.id)).toBe(1000);
    // Between hands the host may change them again; the results show the
    // next hand's options (what the sheet edits) and the hand's own.
    expect(await send(host, { t: "rules", rules: RULES.defaults | (2 << RULES.payoutShift) })).toBeNull();
    const shown = await guest.latest();
    expect(shown.phase).toBe("results");
    expect(shown.rules).toBe(RULES.defaults | (2 << RULES.payoutShift));
    expect(shown.handRules).toBe(ALL);
    expect(await send(host, { t: "rules", rules: (RULES.defaults & ~RULES.cong) | (2 << RULES.payoutShift) })).toBeNull();
    expect((await host.latest()).rules).toBe((RULES.defaults & ~RULES.cong) | (2 << RULES.payoutShift));
    expect(await send(host, { t: "rules", rules: RULES.defaults | (2 << RULES.payoutShift) })).toBeNull();
    host.send({ t: "again" });
    guest.send({ t: "again" });
    await settle();
    await advance(host.table, CLOCK.results + 1);
    expect((await host.latest()).phase).toBe("playing");
    expect(await inside(host.table, (t) => t.state!.hand!.rules)).toBe(RULES.defaults | (2 << RULES.payoutShift));
  });

  it("while playing for coins, a hand is paid by place whatever payout the host chose", async () => {
    const [host, guest] = [await Player.make({ aged: true }), await Player.make({ aged: true })];
    await host.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(host.table);
    await guest.join(`/v1/tables/rooms/${host.state.code}`);
    // Only the two players: every unit moves between staked accounts.
    for (const seat of [1, 2, 3]) {
      const s = await host.latest();
      if (s.seats[seat].kind === "bot") expect(await send(host, { t: "seat", seat, bot: -1 })).toBeNull();
    }
    expect(await send(host, { t: "rules", rules: ALL })).toBeNull();
    host.send({ t: "start" });
    await settle(60);
    const dealt = await inside(host.table, (t) => t.state!.hand!);
    expect(dealt.rules).toBe(ALL & 31);
    expect(dealt.staked.length).toBe(2);
    const end = await playOut(host.table, [host, guest]);
    expect(end.result.units.reduce((a: number, b: number) => a + b, 0)).toBe(0);
    // Coins moved stay within the hold, both ways.
    const moved = [await coins(host.id), await coins(guest.id)].map((c) => c - 1000);
    expect(moved[0] + moved[1]).toBe(0);
    expect(Math.abs(moved[0])).toBeLessThanOrEqual(dealt.staked[0].hold);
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
