import { env as production } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { ARENA_ROUND_TICKS, ARENA_TICK_MS, DAILY_POINTS } from "../src/gen/proto";
import { bank, CREDIT_LASTS_MS } from "../src/runs/points";
import { open, result } from "../src/services/calls";
import { sha256 } from "../src/shared/crypto";
import { dayOf, utcDayOf, weekOf } from "../src/shared/time";
import { DAY, HOUR, MONDAY, newAccount, NOW } from "./helpers";
import { banked } from "./tables-helpers";

const env = { ...production, REQUEST_SPLIT: "at-switch-on" };

const GAME = "bomb_factory";
const ROUND_MS = ARENA_ROUND_TICKS * ARENA_TICK_MS;
const UTC_DAY = utcDayOf(NOW);

type Rank = { account?: string; place: number; own?: boolean };

let made = 0;
const roundKey = () => `result-${String(++made).padStart(6, "0")}-key`;

async function opened(n: number, at = NOW, bots = 0): Promise<{ accounts: string[]; round: string; keys: string[] }> {
  const accounts: string[] = [];
  const keys: string[] = [];
  const seats: ({ account: string; key: string; address: string } | null)[] = [];
  for (let i = 0; i < n; i++) {
    const a = await newAccount();
    accounts.push(a.id);
    keys.push(await sha256(a.key));
    seats.push({ account: a.id, key: keys[i], address: "ab".repeat(16) });
  }
  for (let i = 0; i < bots; i++) seats.push(null);
  const round = roundKey();
  expect(await open(env, GAME, { room: "room-1", round, seats }, at)).toEqual({ answer: "ok" });
  return { accounts, round, keys };
}

const people = (accounts: string[], places: number[], own: boolean[] = places.map(() => true)): Rank[] => accounts.map((account, i) => ({ account, place: places[i], own: own[i] }));
const report = (round: string, ranks: Rank[], used: unknown = { requests: 0 }, room = "room-1") => ({ room, round, ranks, used });

async function all(sql: string, ...binds: unknown[]): Promise<unknown[]> {
  return (await env.DB.prepare(sql).bind(...binds).all()).results;
}

async function everything(): Promise<unknown> {
  return {
    points: await all("SELECT * FROM hand_points ORDER BY hand, account_id"),
    accounts: await all("SELECT id, total, day_points FROM accounts ORDER BY id"),
    weekly: await all("SELECT week, account_id, points FROM weekly ORDER BY account_id"),
    meter: await all("SELECT * FROM table_writes ORDER BY day"),
    holds: await all("SELECT * FROM arena_holds ORDER BY ref"),
    rounds: await all("SELECT * FROM service_rounds ORDER BY round"),
    shares: await all("SELECT * FROM rate_limits WHERE key LIKE 'arena:%' ORDER BY key"),
  };
}

const meter = async (day = UTC_DAY) => (await env.DB.prepare("SELECT arena_requests FROM table_writes WHERE day = ?").bind(day).first<{ arena_requests: number }>())?.arena_requests ?? null;
const share = async (account: string) => (await env.DB.prepare("SELECT count FROM rate_limits WHERE key = ?").bind(`arena:${account}`).first<{ count: number }>())?.count ?? null;
const holds = async () => (await all("SELECT ref FROM arena_holds")).length;

function recording(db: D1Database, fail?: (sql: string[]) => boolean): { db: D1Database; batches: string[][]; rows: number[] } {
  const sql = new WeakMap<D1PreparedStatement, string>();
  const batches: string[][] = [];
  const rows: number[] = [];
  const prepare = (query: string) => {
    const statement = db.prepare(query);
    const bind = statement.bind.bind(statement);
    statement.bind = (...values: unknown[]) => {
      const bound = bind(...values);
      sql.set(bound, query.replace(/\s+/g, " ").trim());
      return bound;
    };
    return statement;
  };
  const batch = async (statements: D1PreparedStatement[]) => {
    const text = statements.map((s) => sql.get(s) ?? "");
    if (fail?.(text)) throw new Error("D1_ERROR: network connection lost");
    batches.push(text);
    const out = await db.batch(statements);
    rows.push(out.reduce((n, r) => n + (r.meta?.rows_written ?? 0), 0));
    return out;
  };
  return { db: new Proxy(db, { get: (target, p) => (p === "prepare" ? prepare : p === "batch" ? batch : Reflect.get(target, p)) }), batches, rows };
}

beforeEach(async () => {
  await env.DB.batch(["DELETE FROM arena_holds", "DELETE FROM service_rounds", "DELETE FROM table_writes", "DELETE FROM rate_limits WHERE key LIKE 'arena:%'"].map((q) => env.DB.prepare(q)));
});

describe("migration 0012", () => {
  it("adds settled_at and ranks to the rounds already opened, empty", async () => {
    const migration = env.TEST_MIGRATIONS.find((m) => m.name.startsWith("0012_"))!;
    await env.DB.batch(["ALTER TABLE service_rounds DROP COLUMN settled_at", "ALTER TABLE service_rounds DROP COLUMN ranks"].map((q) => env.DB.prepare(q)));
    await env.DB.prepare("INSERT INTO service_rounds (game, round, room, seats, opened_at, hold) VALUES (?, 'an-older-round-key', 'room-0', '[]', ?, 'old')").bind(GAME, NOW).run();
    await env.DB.batch(migration.queries.map((q) => env.DB.prepare(q)));
    expect(await all("SELECT * FROM service_rounds")).toEqual([{ game: GAME, round: "an-older-round-key", room: "room-0", seats: "[]", opened_at: NOW, hold: "old", settled_at: null, ranks: null }]);
  });
});

describe("result: a game service reports how a round ended, and its seats are credited through bank()", () => {
  it("a round of four banks 23, 6, 3 and 0 from its places, in the one batch bank() sends, into the totals and the week", async () => {
    const { accounts, round } = await opened(4);
    const r = recording(env.DB);
    const answer = await result({ ...env, DB: r.db }, GAME, report(round, people(accounts, [1, 2, 3, 4])), NOW + ROUND_MS);
    expect(answer).toEqual({ answer: "ok", banked: { [accounts[0]]: 23, [accounts[1]]: 6, [accounts[2]]: 3 } });
    expect(await Promise.all(accounts.map(async (a) => (await banked(a)).total))).toEqual([23, 6, 3, 0]);
    expect(await Promise.all(accounts.map(async (a) => (await banked(a)).week))).toEqual([23, 6, 3, 0]);
    expect((await banked(accounts[0])).rows).toEqual([{ hand: `${GAME}:${round}`, earned: 23, points: 23 }]);
    const same = recording(env.DB);
    const [x, y, z] = (await opened(3)).accounts;
    await bank(same.db, [{ key: "a-hand-like-it", game: GAME, at: NOW, seats: [x, y, z].map((account, seat) => ({ seat, account, earned: 1 })) }], NOW);
    expect(r.batches.filter((b) => b.some((q) => q.startsWith("INSERT INTO hand_points")))).toEqual(same.batches);
  });

  it("a person's points count under the day's cap of 1,000, as any other points do", async () => {
    const { accounts, round } = await opened(2, NOW, 2);
    await env.DB.prepare("UPDATE accounts SET day = ?, day_points = ? WHERE id = ?").bind(dayOf(NOW), DAILY_POINTS - 5, accounts[0]).run();
    const answer = await result(env, GAME, report(round, [...people(accounts, [1, 2]), { place: 3 }, { place: 4 }]), NOW + ROUND_MS);
    expect(answer).toEqual({ answer: "ok", banked: { [accounts[0]]: 5, [accounts[1]]: 6 } });
    expect(await banked(accounts[0])).toMatchObject({ dayPoints: DAILY_POINTS, rows: [{ earned: 23, points: 5 }] });
  });

  it("bots are the seats open named: a person ahead of two bots earns for both, and a bot earns nothing", async () => {
    const { accounts, round } = await opened(2, NOW, 2);
    const ranks = [{ account: accounts[0], place: 1, own: true }, { account: accounts[1], place: 3, own: true }, { place: 2 }, { place: 4 }];
    expect(await result(env, GAME, report(round, ranks), NOW + ROUND_MS)).toEqual({ answer: "ok", banked: { [accounts[0]]: 23, [accounts[1]]: 3 } });
  });

  it("a round opened for one person cannot be reported with bots behind it, nor its bots moved", async () => {
    const solo = await opened(1);
    const pair = await opened(1, NOW, 1);
    const before = await everything();
    expect(await result(env, GAME, report(solo.round, [{ account: solo.accounts[0], place: 1, own: true }, { place: 2 }, { place: 3 }, { place: 4 }]), NOW + ROUND_MS)).toEqual({ answer: "bad_result" });
    expect(await result(env, GAME, report(pair.round, [{ place: 2 }, { account: pair.accounts[0], place: 1, own: true }]), NOW + ROUND_MS)).toEqual({ answer: "bad_result" });
    expect(await everything()).toEqual(before);
    expect(await result(env, GAME, report(solo.round, [{ account: solo.accounts[0], place: 1, own: true }]), NOW + ROUND_MS)).toEqual({ answer: "ok", banked: {} });
  });

  it("two copies that race with other places bank one outcome: the round's most at most, the same for both", async () => {
    const { accounts, round } = await opened(4);
    const answers = await Promise.all([
      result(env, GAME, report(round, people(accounts, [1, 2, 3, 4])), NOW + ROUND_MS),
      result(env, GAME, report(round, people(accounts, [4, 3, 2, 1])), NOW + ROUND_MS),
    ]);
    const totals = await Promise.all(accounts.map(async (a) => (await banked(a)).total));
    expect(answers[0]).toEqual(answers[1]);
    expect(totals.reduce((n, t) => n + t, 0)).toBe(32);
    expect([[23, 6, 3, 0], [0, 3, 6, 23]]).toContainEqual(totals);
  });

  it("a copy with every own false that races one with own true also banks one outcome", async () => {
    const { accounts, round } = await opened(2);
    const answers = await Promise.all([
      result(env, GAME, report(round, people(accounts, [1, 2], [false, false])), NOW + ROUND_MS),
      result(env, GAME, report(round, people(accounts, [1, 2], [true, true])), NOW + ROUND_MS),
    ]);
    expect(answers[0]).toEqual(answers[1]);
    expect([{}, { [accounts[0]]: 18 }]).toContainEqual((answers[0] as { banked: Record<string, number> }).banked);
  });

  it("points go to the account a seat was opened for, though its key was revoked since", async () => {
    const { accounts, round, keys } = await opened(2);
    await env.DB.prepare("DELETE FROM device_keys WHERE hash = ?").bind(keys[0]).run();
    expect(await result(env, GAME, report(round, people(accounts, [1, 2])), NOW + ROUND_MS)).toEqual({ answer: "ok", banked: { [accounts[0]]: 18 } });
  });

  it("a seat whose own is false banks nothing, and the others are credited", async () => {
    const { accounts, round } = await opened(4);
    const answer = await result(env, GAME, report(round, people(accounts, [1, 2, 3, 4], [true, false, true, true])), NOW + ROUND_MS);
    expect(answer).toEqual({ answer: "ok", banked: { [accounts[0]]: 23, [accounts[2]]: 3 } });
    expect((await banked(accounts[1])).rows).toEqual([]);
  });

  it("a repeat, its first answer lost, answers as the first did and writes nothing; so does a different copy", async () => {
    const { accounts, round } = await opened(3);
    const first = await result(env, GAME, report(round, people(accounts, [1, 2, 3]), { requests: 400 }), NOW + ROUND_MS);
    const after = await everything();
    expect(await result(env, GAME, report(round, people(accounts, [1, 2, 3]), { requests: 400 }), NOW + ROUND_MS + 60_000)).toEqual(first);
    expect(await result(env, GAME, report(round, people(accounts, [3, 2, 1]), { requests: 0 }), NOW + 2 * ROUND_MS)).toEqual(first);
    expect(await everything()).toEqual(after);
  });

  it("a round that banked nothing is settled too: a later copy with other places banks nothing", async () => {
    const { accounts, round } = await opened(2);
    expect(await result(env, GAME, report(round, people(accounts, [1, 1])), NOW + ROUND_MS)).toEqual({ answer: "ok", banked: {} });
    const after = await everything();
    expect(await result(env, GAME, report(round, people(accounts, [1, 2])), NOW + ROUND_MS)).toEqual({ answer: "ok", banked: {} });
    expect(await everything()).toEqual(after);
  });

  it("a banked round answers what it banked even after 7 days; one that banked nothing and never settled is too old", async () => {
    const paid = await opened(2);
    const first = await result(env, GAME, report(paid.round, people(paid.accounts, [1, 2])), NOW + ROUND_MS);
    await env.DB.prepare("UPDATE service_rounds SET settled_at = NULL").run();
    expect(await result(env, GAME, report(paid.round, people(paid.accounts, [1, 2])), NOW + CREDIT_LASTS_MS + 1)).toEqual(first);
    const nothing = await opened(2);
    expect(await result(env, GAME, report(nothing.round, people(nothing.accounts, [1, 2])), NOW + CREDIT_LASTS_MS + 1)).toEqual({ answer: "too_old" });
  });

  it("when bank()'s batch fails, result fails: nothing banked, nothing given back, not settled; the next copy banks the outcome the first claimed", async () => {
    const { accounts, round } = await opened(2);
    const failing = recording(env.DB, (sql) => sql.some((q) => q.startsWith("INSERT INTO hand_points")));
    await expect(result({ ...env, DB: failing.db }, GAME, report(round, people(accounts, [1, 2]), { requests: 100 }), NOW + ROUND_MS)).rejects.toThrow(/network/);
    expect([(await banked(accounts[0])).total, await meter(), await holds(), (await all("SELECT settled_at FROM service_rounds"))[0]]).toEqual([0, 1_230, 1, { settled_at: null }]);
    expect(await result(env, GAME, report(round, people(accounts, [2, 1]), { requests: 100 }), NOW + ROUND_MS)).toEqual({ answer: "ok", banked: { [accounts[0]]: 18 } });
    expect([await meter(), await holds()]).toEqual([100, 0]);
  });

  it("a retry across the week's reset banks once, in the week it is banked in, as any credit does", async () => {
    const sunday = MONDAY + 7 * DAY - 2 * HOUR;
    const { accounts, round } = await opened(2, sunday);
    const failing = recording(env.DB, (sql) => sql.some((q) => q.startsWith("INSERT INTO hand_points")));
    await expect(result({ ...env, DB: failing.db }, GAME, report(round, people(accounts, [1, 2])), sunday + ROUND_MS)).rejects.toThrow();
    const monday = MONDAY + 7 * DAY + HOUR;
    expect(weekOf(monday)).toBe(weekOf(sunday) + 1);
    expect(await result(env, GAME, report(round, people(accounts, [1, 2])), monday)).toEqual({ answer: "ok", banked: { [accounts[0]]: 18 } });
    expect(await result(env, GAME, report(round, people(accounts, [1, 2])), monday + HOUR)).toEqual({ answer: "ok", banked: { [accounts[0]]: 18 } });
    expect(await all("SELECT week, points FROM weekly WHERE account_id = ?", accounts[0])).toEqual([{ week: weekOf(monday), points: 18 }]);
  });

  it("refuses, writing nothing: a round never opened, one too old, seats or a room that are not the round's, and places the game cannot end in", async () => {
    const { accounts, round } = await opened(4);
    const [stranger] = (await opened(1)).accounts;
    const before = await everything();
    const end = NOW + ROUND_MS;
    const cases: [string, Record<string, unknown>, number, string][] = [
      ["never opened", report(roundKey(), people(accounts, [1, 2, 3, 4])), end, "unknown_round"],
      ["too old", report(round, people(accounts, [1, 2, 3, 4])), NOW + CREDIT_LASTS_MS + 1, "too_old"],
      ["a seat not opened", report(round, people([...accounts.slice(0, 3), stranger], [1, 2, 3, 4])), end, "bad_result"],
      ["a seat left out", report(round, people(accounts.slice(0, 3), [1, 2, 3])), end, "bad_result"],
      ["a person reported as a bot", report(round, [...people(accounts.slice(0, 3), [1, 2, 3]), { place: 4 }]), end, "bad_result"],
      ["another room", report(round, people(accounts, [1, 2, 3, 4]), undefined, "room-2"), end, "bad_result"],
      ["a place skipped", report(round, people(accounts, [1, 3, 4, 4])), end, "bad_result"],
      ["a tie not counted", report(round, people(accounts, [1, 1, 2, 3])), end, "bad_result"],
      ["no first place", report(round, people(accounts, [2, 2, 3, 4])), end, "bad_result"],
      ["a place past the seats", report(round, [...people(accounts, [1, 2, 3, 4])].map((r, i) => (i === 3 ? { ...r, place: 5 } : r))), end, "bad_request"],
    ];
    for (const [what, call, at, answer] of cases) expect(await result(env, GAME, call, at), what).toEqual({ answer });
    expect(await everything()).toEqual(before);
    expect((await result(env, GAME, report(round, people(accounts, [1, 2, 3, 4])), NOW + CREDIT_LASTS_MS)).answer).toBe("ok");
  });

  it("refuses at the door, writing nothing, what the contract names", async () => {
    const { accounts, round } = await opened(4);
    const four = people(accounts, [1, 2, 3, 4]);
    const before = await everything();
    const calls: [string, Record<string, unknown>][] = [
      ["tien_len", report(round, four)],
      ["toString", report(round, four)],
      [GAME, report(round, [])],
      [GAME, report(round, [...four, { place: 4 }])],
      [GAME, report(round, [{ ...four[0], place: 0 }, ...four.slice(1)])],
      [GAME, report(round, [{ ...four[0], place: 1.5 }, ...four.slice(1)])],
      [GAME, report(round, [{ ...four[0], account: "x" }, ...four.slice(1)])],
      [GAME, report(round, [{ account: accounts[0], place: 1 }, ...four.slice(1)])],
      [GAME, report(round, [{ place: 1, own: true }, ...four.slice(1)])],
      [GAME, report(round, [four[0], { ...four[1], account: accounts[0] }, ...four.slice(2)])],
      [GAME, report(round, [null as unknown as Rank, ...four.slice(1)])],
      [GAME, report("short-key", four)],
      [GAME, report(round, four, undefined, "")],
      [GAME, { room: "room-1", round }],
    ];
    for (const [game, call] of calls) expect(await result(env, game, call, NOW + ROUND_MS), `${game} ${JSON.stringify(call).slice(0, 90)}`).toEqual({ answer: "bad_request" });
    expect(await everything()).toEqual(before);
  });
});

describe("result gives back what a round did not use (contract v2), in a batch of its own, once", () => {
  const hashes = (ms: number) => Math.floor(Math.min(ARENA_ROUND_TICKS, ms / ARENA_TICK_MS) / 100);

  it("charges the room's own count, clamped between the floor and the hold, to the hold's day and each person's share, and drops the hold", async () => {
    const charged: [unknown, number][] = [
      [{ requests: 0 }, 4 * hashes(ROUND_MS) + 30],
      [{ requests: -50 }, 4 * hashes(ROUND_MS) + 30],
      [{ requests: 500.2 }, 501],
      [{ requests: 900 }, 900],
      [{ requests: 2_430 }, 2_430],
      [{ requests: 99_999 }, 2_430],
      [{ requests: "100" }, 2_430],
      [null, 2_430],
    ];
    for (const [used, cost] of charged) {
      await env.DB.prepare("DELETE FROM table_writes").run();
      const { accounts, round } = await opened(4);
      expect([await meter(), await share(accounts[0])]).toEqual([2_430, 2_430]);
      await result(env, GAME, report(round, people(accounts, [1, 2, 3, 4]), used), NOW + ROUND_MS);
      expect([JSON.stringify(used), await meter(), await share(accounts[0]), await share(accounts[3])]).toEqual([JSON.stringify(used), cost, cost, cost]);
    }
    expect(await holds()).toBe(0);
  });

  it("its floor counts the hash reports of the round as long as the platform's own clock says it ran, and the 30 others", async () => {
    const { accounts, round } = await opened(2);
    await result(env, GAME, report(round, people(accounts, [1, 2])), NOW + 30_000);
    expect(await meter()).toBe(42);
    const early = await opened(2);
    await env.DB.prepare("UPDATE table_writes SET arena_requests = 1230").run();
    await result(env, GAME, report(early.round, people(early.accounts, [1, 2])), NOW - 1_000);
    expect(await meter()).toBe(30);
    const late = await opened(2);
    await env.DB.prepare("UPDATE table_writes SET arena_requests = 1230").run();
    await result(env, GAME, report(late.round, people(late.accounts, [1, 2])), NOW + 6 * 60 * 60_000);
    expect(await meter()).toBe(2 * 24 + 30);
  });

  it("never takes the day's count below 0", async () => {
    const { accounts, round } = await opened(4);
    await env.DB.prepare("UPDATE table_writes SET arena_requests = 10").run();
    await result(env, GAME, report(round, people(accounts, [1, 2, 3, 4])), NOW + ROUND_MS);
    expect([await meter(), await share(accounts[0])]).toEqual([0, 4 * 24 + 30]);
  });

  it("gives back nothing once the hold is gone, though the round was never settled, and settles it", async () => {
    const { accounts, round } = await opened(2);
    await env.DB.prepare("DELETE FROM arena_holds").run();
    await result(env, GAME, report(round, people(accounts, [1, 2]), { requests: 0 }), NOW + ROUND_MS);
    expect([await meter(), await share(accounts[0]), await share(accounts[1])]).toEqual([1_230, 1_230, 1_230]);
    expect((await all("SELECT settled_at FROM service_rounds"))[0]).toEqual({ settled_at: NOW + ROUND_MS });
  });

  it("gives back once: a second copy, and a copy after the hold is gone, give back nothing more", async () => {
    const { accounts, round } = await opened(4);
    await result(env, GAME, report(round, people(accounts, [1, 2, 3, 4]), { requests: 1_000 }), NOW + ROUND_MS);
    expect(await meter()).toBe(1_000);
    await result(env, GAME, report(round, people(accounts, [1, 2, 3, 4]), { requests: 0 }), NOW + ROUND_MS);
    expect([await meter(), await share(accounts[0]), await holds()]).toEqual([1_000, 1_000, 0]);
  });

  it("after 00:00 UTC it gives back to the day the hold was counted on, and counts its own rows on the day it writes them", async () => {
    const midnight = (UTC_DAY + 1) * DAY;
    const { accounts, round } = await opened(2, midnight - 200_000);
    const r = recording(env.DB);
    await result({ ...env, DB: r.db }, GAME, report(round, people(accounts, [1, 2]), { requests: 300 }), midnight + 60_000);
    expect([await meter(UTC_DAY), await share(accounts[0]), await meter(UTC_DAY + 1)]).toEqual([300, 300, 0]);
    const rows = await env.DB.prepare("SELECT d1_rows FROM table_writes WHERE day = ?").bind(UTC_DAY + 1).first<{ d1_rows: number }>();
    expect(rows!.d1_rows).toBe(r.rows.reduce((n, x) => n + x, 0));
  });

  it("a share that has moved on to a later day gets nothing back", async () => {
    const { accounts, round } = await opened(2);
    await env.DB.prepare("UPDATE rate_limits SET window_start = window_start + 24, count = 77 WHERE key = ?").bind(`arena:${accounts[0]}`).run();
    await result(env, GAME, report(round, people(accounts, [1, 2]), { requests: 100 }), NOW + ROUND_MS);
    expect([await share(accounts[0]), await share(accounts[1]), await meter()]).toEqual([77, 100, 100]);
  });

  it("a credit stands when the give-back's batch fails; the next copy gives back, and credits nothing twice", async () => {
    const { accounts, round } = await opened(2);
    const failing = recording(env.DB, (sql) => sql.some((q) => q.startsWith("DELETE FROM arena_holds")));
    const first = await result({ ...env, DB: failing.db }, GAME, report(round, people(accounts, [1, 2]), { requests: 100 }), NOW + ROUND_MS);
    expect(first).toEqual({ answer: "ok", banked: { [accounts[0]]: 18 } });
    expect([(await banked(accounts[0])).total, await meter(), await holds(), (await all("SELECT settled_at FROM service_rounds"))[0]]).toEqual([18, 1_230, 1, { settled_at: null }]);
    const again = recording(env.DB);
    expect(await result({ ...env, DB: again.db }, GAME, report(round, people(accounts, [1, 2]), { requests: 100 }), NOW + ROUND_MS)).toEqual(first);
    expect(again.batches.flat().filter((q) => q.startsWith("INSERT INTO hand_points"))).toEqual([]);
    expect([(await banked(accounts[0])).total, await meter(), await holds()]).toEqual([18, 100, 0]);
  });
});
