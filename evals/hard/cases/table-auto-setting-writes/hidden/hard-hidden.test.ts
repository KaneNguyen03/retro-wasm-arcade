// Hidden tests (evals/hard): the auto-finish setting of an online Tiến lên table.
import { describe, expect, it } from "vitest";
import { inside, Player, settle, skew } from "./tables-helpers";

async function send(p: Player, msg: unknown): Promise<string | null> {
  const from = p.inbox.length;
  p.send(msg);
  await settle();
  // A person's pace, so the socket limits never trip.
  await skew(p.table, 2_500);
  return p.inbox.slice(from).find((m) => m.t === "refused")?.reason ?? null;
}

async function room(): Promise<Player> {
  const host = await Player.make();
  await host.join("/v1/tables/rooms", { room: "beginner" });
  for (const seat of [1, 2, 3]) expect(await send(host, { t: "seat", seat, bot: -1 })).toBeNull();
  return host;
}

describe("hard hidden: auto-finish setting", () => {
  it("changing the setting writes nothing to storage, however often", async () => {
    const host = await room();
    const before = await inside(host.table, (t) => t.writes);
    const puts: string[] = [];
    await inside(host.table, (t: any) => {
      const storage = t.ctx.storage;
      const put = storage.put.bind(storage);
      storage.put = (...args: any[]) => {
        puts.push(String(args[0]));
        return put(...args);
      };
    });
    for (let i = 0; i < 20; i++) expect(await send(host, { t: "auto", on: i % 2 === 1 })).toBeNull();
    expect(await inside(host.table, (t) => t.writes)).toBe(before);
    expect(puts).toEqual([]);
  });

  it("guard: the setting is taken, shown to the player and a repeat is refused", async () => {
    const host = await room();
    expect((await host.latest()).autoFinish).toBe(true);
    expect(await send(host, { t: "auto", on: true })).toBe("not_now");
    expect(await send(host, { t: "auto", on: false })).toBeNull();
    expect((await host.latest()).autoFinish).toBe(false);
    expect(await send(host, { t: "auto", on: false })).toBe("not_now");
    expect(await send(host, { t: "auto", on: "yes" })).toBe("bad_input");
    expect(await send(host, { t: "auto", on: true })).toBeNull();
    expect((await host.latest()).autoFinish).toBe(true);
  });
});
