import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { weekOf, weekStart } from "../src/shared/time";
import { call, HOUR, MONDAY, newAccount, play } from "./helpers";

const FILL = "FROM weekly w JOIN accounts a ON a.id = w.account_id";

function watched(rename: "fail" | (() => Promise<unknown>) | null = null): { db: D1Database; fills: () => number } {
  let fills = 0;
  const prepare = (query: string) => {
    if (query.includes(FILL)) fills += 1;
    if (rename === "fail" && query.startsWith("UPDATE accounts SET nickname")) {
      return { bind: () => ({ run: () => Promise.reject(new Error("D1_ERROR: simulated")) }) } as unknown as D1PreparedStatement;
    }
    if (typeof rename === "function" && query.startsWith("UPDATE accounts SET nickname")) {
      const before = rename;
      return { bind: (...values: unknown[]) => ({ run: async () => (await before(), env.DB.prepare(query).bind(...values).run()) }) } as unknown as D1PreparedStatement;
    }
    return env.DB.prepare(query);
  };
  return { db: new Proxy(env.DB, { get: (target, p) => (p === "prepare" ? prepare : Reflect.get(target, p)) }), fills: () => fills };
}

describe("a nickname change makes this isolate's board stale, as the router asks", () => {
  it("after a rename, and after a rename that throws; not after an empty, blocked or unchanged name", async () => {
    const t = weekStart(weekOf(MONDAY) + 31) + HOUR;
    const now = t + 2 * HOUR;
    const a = await newAccount(t);
    await play(a.key, "hook_miner", 900, { start: t, seconds: 60 });
    const rename = (nickname: string, how: "fail" | (() => Promise<unknown>) | null = null) => call("POST", "/v1/me/nickname", { key: a.key, body: { nickname }, now, env: { DB: watched(how).db } });
    const view = async () => {
      const w = watched();
      const board = await call("POST", "/v1/leaderboard", { key: a.key, now, env: { DB: w.db } });
      return { fills: w.fills(), names: (board.data.top as { nickname: string }[]).map((r) => r.nickname) };
    };

    expect((await rename("Alpha")).status).toBe(200);
    expect((await view()).names).toContain("Alpha");
    expect((await view()).fills, "a second view within the cache's life reads nothing").toBe(0);

    expect((await rename("Bravo", view)).status, "the board is viewed while the rename is being written").toBe(200);
    expect(await view(), "so it is made stale after the write, not before").toEqual({ fills: 1, names: ["Bravo"] });

    expect((await rename("Charlie", "fail")).status).toBe(500);
    expect((await view()).fills, "a rename that threw still makes the board stale").toBe(1);

    expect((await rename("   ")).status).toBe(400);
    expect((await view()).fills, "an empty name changes nothing").toBe(0);
    expect((await rename("Admin")).status).toBe(422);
    expect((await view()).fills, "a blocked name changes nothing").toBe(0);
    expect((await rename("Bravo")).status).toBe(200);
    expect((await view()).fills, "the same name changes nothing").toBe(0);
  });
});
