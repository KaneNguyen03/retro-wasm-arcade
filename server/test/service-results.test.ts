import { env as production } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { ARENA_ROUND_TICKS, ARENA_TICK_MS, DAILY_POINTS } from "../src/gen/proto";
import { bank, CREDIT_LASTS_MS } from "../src/runs/points";
import { open as realOpen, result, SERVICES } from "../src/services/calls";
import { sha256 } from "../src/shared/crypto";
import { dayOf, utcDayOf, weekOf } from "../src/shared/time";
import { admitted, DAY, HOUR, MONDAY, newAccount, NOW } from "./helpers";
import { banked } from "./tables-helpers";

const env = { ...production };

const GAME = "bomb_factory";
const ROUND_MS = ARENA_ROUND_TICKS * ARENA_TICK_MS;
const UTC_DAY = utcDayOf(NOW);

type Rank = { account?: string; place: number; own?: boolean };

const open: typeof realOpen = async (e, game, b, now, mint) => {
  await admitted(b.seats, now);
  return realOpen(e, game, b, now, mint);
};

let made = 0;
const roundKey = () => `result-${String(++made).padStart(6, "0")}-key`;

let addresses = 0;
const freshAddress = () => (++addresses).toString(16).padStart(32, "0");

async function opened(n: number, at = NOW, bots = 0, address: string | string[] = freshAddress()): Promise<{ accounts: string[]; round: string; keys: string[]; address: string }> {
  const accounts: string[] = [];
  const keys: string[] = [];
  const seats: ({ account: string; key: string; address: string } | null)[] = [];
  for (let i = 0; i < n; i++) {
    const a = await newAccount();
    accounts.push(a.id);
    keys.push(await sha256(a.key));
    seats.push({ account: a.id, key: keys[i], address: typeof address === "string" ? address : address[i] });
  }
  for (let i = 0; i < bots; i++) seats.push(null);
  const round = roundKey();
  expect(await open(env, GAME, { room: "room-1", round, seats }, at)).toEqual({ answer: "ok" });
  return { accounts, round, keys, address: typeof address === "string" ? address : address[0] };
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
const awake = async (day = UTC_DAY) => (await env.DB.prepare("SELECT arena_ms FROM table_writes WHERE day = ?").bind(day).first<{ arena_ms: number }>())?.arena_ms ?? null;
const counters = (key: string) => env.DB.prepare("SELECT count, awake_ms FROM rate_limits WHERE key = ?").bind(key).first<{ count: number; awake_ms: number }>();
const share = async (account: string) => (await counters(`arena:${account}`))?.count ?? null;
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

function noAddressRead(db: D1Database): D1Database {
  return new Proxy(db, {
    get(target, key) {
      const value = Reflect.get(target, key);
      if (key !== "prepare") return typeof value === "function" ? value.bind(target) : value;
      return (query: string) => {
        if (query.startsWith("SELECT addresses FROM arena_holds")) throw new Error("D1_ERROR: network connection lost");
        return target.prepare(query);
      };
    },
  });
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

  it("an empty result that races a result with own true also banks one outcome: the same answer for both, and the totals are that answer", async () => {
    const { accounts, round } = await opened(2);
    const answers = await Promise.all([result(env, GAME, report(round, []), NOW + ROUND_MS), result(env, GAME, report(round, people(accounts, [1, 2], [true, true])), NOW + ROUND_MS)]);
    const got = (answers[0] as { banked: Record<string, number> }).banked;
    expect(answers[0]).toEqual(answers[1]);
    expect([{}, { [accounts[0]]: 18 }]).toContainEqual(got);
    expect([(await banked(accounts[0])).total, (await banked(accounts[1])).total, await holds()]).toEqual([got[accounts[0]] ?? 0, 0, 0]);
  });

  it("racing copies of one result tally the give-back's rows once: 25 copies of a round that banks nothing leave the day's rows where one copy does, and a round that banks adds only the credit's own tally for each copy", async () => {
    const rows = async () => (await env.DB.prepare("SELECT d1_rows + arena_rows AS n FROM table_writes WHERE day = ?").bind(UTC_DAY).first<{ n: number }>())?.n ?? 0;
    const tallied = async (own: boolean, copies: number) => {
      const { accounts, round } = await opened(2);
      const before = await rows();
      const answers = await Promise.all(Array.from({ length: copies }, () => result(env, GAME, report(round, people(accounts, [1, 2], [own, own])), NOW + ROUND_MS)));
      expect(answers.every((a) => a.answer === "ok")).toBe(true);
      return (await rows()) - before;
    };
    const one = await tallied(false, 1);
    expect(one).toBeGreaterThan(0);
    expect(await tallied(false, 25)).toBe(one);
    const banking = await tallied(true, 25);
    expect([banking >= one + 5, banking <= one + 25 * 5]).toEqual([true, true]);
  });

  it("racing empty results tally the give-back's rows once: 25 copies leave the day's rows where one copy does, which is where one result that banks nothing leaves them", async () => {
    const rows = async () => (await env.DB.prepare("SELECT d1_rows + arena_rows AS n FROM table_writes WHERE day = ?").bind(UTC_DAY).first<{ n: number }>())?.n ?? 0;
    const tallied = async (ranks: (accounts: string[]) => Rank[], copies: number) => {
      const { accounts, round } = await opened(2);
      const before = await rows();
      const answers = await Promise.all(Array.from({ length: copies }, () => result(env, GAME, report(round, ranks(accounts)), NOW + ROUND_MS)));
      expect(answers).toEqual(answers.map(() => ({ answer: "ok", banked: {} })));
      return (await rows()) - before;
    };
    const one = await tallied(() => [], 1);
    expect(one).toBeGreaterThan(0);
    expect([await tallied(() => [], 25), await tallied((accounts) => people(accounts, [1, 2], [false, false]), 1)]).toEqual([one, one]);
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
      [GAME, { room: "room-1", round, ranks: "[]" }],
      [GAME, { room: "room-1", round, ranks: null }],
      [GAME, { room: "room-1", round, ranks: { length: 0 } }],
    ];
    for (const [game, call] of calls) expect(await result(env, game, call, NOW + ROUND_MS), `${game} ${JSON.stringify(call).slice(0, 90)}`).toEqual({ answer: "bad_request" });
    expect(await everything()).toEqual(before);
  });
});

describe("result gives back what a round did not use (contract v2), in a batch of its own, once", () => {
  const hashes = (ms: number) => Math.floor(Math.min(ARENA_ROUND_TICKS, ms / ARENA_TICK_MS) / 100);

  it("charges the room's own count, no lower than the floor and on the day's row no higher than twice the hold; a share and an address never above the hold; no count is the hold itself; and drops the hold", async () => {
    const floor = 4 * hashes(ROUND_MS) + 30;
    const charged: [unknown, number, number][] = [
      [{ requests: 0 }, floor, floor],
      [{ requests: -50 }, floor, floor],
      [{ requests: -1e300 }, floor, floor],
      [{ requests: 500.2 }, 501, 501],
      [{ requests: 900 }, 900, 900],
      [{ requests: 2_430 }, 2_430, 2_430],
      [{ requests: 2_431 }, 2_431, 2_430],
      [{ requests: 4_860 }, 4_860, 2_430],
      [{ requests: 4_861 }, 4_860, 2_430],
      [{ requests: 99_999 }, 4_860, 2_430],
      [{ requests: 1e300 }, 4_860, 2_430],
      [{ requests: NaN }, 2_430, 2_430],
      [{}, 2_430, 2_430],
      [{ requests: "100" }, 2_430, 2_430],
      [null, 2_430, 2_430],
    ];
    for (const [i, [used, day, each]] of charged.entries()) {
      await env.DB.prepare("DELETE FROM table_writes").run();
      const { accounts, round, address } = await opened(4);
      expect([await meter(), await share(accounts[0]), (await counters(`arena:ip:${address}`))!.count]).toEqual([2_430, 2_430, 2_430]);
      await result(env, GAME, report(round, people(accounts, [1, 2, 3, 4]), used), NOW + ROUND_MS);
      expect([i, await meter(), await share(accounts[0]), await share(accounts[3]), (await counters(`arena:ip:${address}`))!.count]).toEqual([i, day, each, each, each]);
    }
    expect(await holds()).toBe(0);
  });

  it("gives awake time back by the platform's own clock, whatever the room says", async () => {
    const { accounts, round, address } = await opened(1);
    expect([await awake(), (await counters(`arena:${accounts[0]}`))!.awake_ms, (await counters(`arena:ip:${address}`))!.awake_ms]).toEqual([130_000, 130_000, 130_000]);
    const said = { ...report(round, people(accounts, [1])), awakeMs: 1, at: NOW + 6 * HOUR, now: NOW, used: { requests: 0, awakeMs: 1 } };
    await result(env, GAME, said, NOW + 7_500);
    expect([await awake(), (await counters(`arena:${accounts[0]}`))!.awake_ms, (await counters(`arena:ip:${address}`))!.awake_ms]).toEqual([11_500, 11_500, 11_500]);
  });

  it("charges the time from open to result and 4 seconds, at least 4 seconds and at most the hold", async () => {
    const charged: [number, number][] = [[-1_000, 4_000], [0, 4_000], [7_500, 11_500], [125_999, 129_999], [126_000, 130_000], [6 * HOUR, 130_000]];
    for (const [ms, cost] of charged) {
      await env.DB.prepare("DELETE FROM table_writes").run();
      const { accounts, round, address } = await opened(1);
      await result(env, GAME, report(round, people(accounts, [1])), NOW + ms);
      expect([ms, await awake(), (await counters(`arena:${accounts[0]}`))!.awake_ms, (await counters(`arena:ip:${address}`))!.awake_ms]).toEqual([ms, cost, cost, cost]);
    }
  });

  it("a round charged above its hold shuts the next open by the day's line, and leaves each share at the hold", async () => {
    const { accounts, round, address } = await opened(4);
    await env.DB.prepare("UPDATE table_writes SET arena_requests = ?").bind(40_000 - 2_430).run();
    await result(env, GAME, report(round, people(accounts, [1, 2, 3, 4]), { requests: 99_999 }), NOW + ROUND_MS);
    expect([await meter(), await share(accounts[0]), await share(accounts[3]), (await counters(`arena:ip:${address}`))!.count]).toEqual([40_000, 2_430, 2_430, 2_430]);
    const next = await newAccount();
    const seat = { account: next.id, key: await sha256(next.key), address: freshAddress() };
    expect(await open(env, GAME, { room: "room-1", round: roundKey(), seats: [seat] }, NOW)).toEqual({ answer: "daily_limit" });
    await env.DB.prepare("UPDATE table_writes SET arena_requests = ?").bind(40_000 - 630).run();
    expect(await open(env, GAME, { room: "room-1", round: roundKey(), seats: [seat] }, NOW)).toEqual({ answer: "ok" });
  });

  it("gives back to the addresses the hold was charged to, never to one the body names", async () => {
    const other = await opened(1);
    const { accounts, round, address } = await opened(2);
    const named = { ...report(round, people(accounts, [1, 2]), { requests: 100 }), addresses: [other.address], seats: accounts.map((account) => ({ account, address: other.address })) };
    await result(env, GAME, named, NOW + 7_500);
    expect([await counters(`arena:ip:${address}`), await counters(`arena:ip:${other.address}`)]).toEqual([{ count: 100, awake_ms: 11_500 }, { count: 630, awake_ms: 130_000 }]);
  });

  it("gives back to every address the hold charged, also to that of a guest who has linked Google since", async () => {
    const [x, y] = [freshAddress(), freshAddress()];
    const { accounts, round } = await opened(2, NOW, 0, [x, y]);
    await env.DB.prepare("UPDATE accounts SET google_sub = ? WHERE id = ?").bind(`sub-${accounts[0]}`, accounts[0]).run();
    await result(env, GAME, report(round, people(accounts, [1, 2]), { requests: 100 }), NOW + 7_500);
    expect([await counters(`arena:ip:${x}`), await counters(`arena:ip:${y}`)]).toEqual([{ count: 100, awake_ms: 11_500 }, { count: 100, awake_ms: 11_500 }]);
  });

  it("a fault in the read of the hold's addresses does not block the credit: the points stand and the hold stays counted", async () => {
    const { accounts, round, address } = await opened(2);
    const failing = noAddressRead(env.DB);
    expect(await result({ ...env, DB: failing }, GAME, report(round, people(accounts, [1, 2]), { requests: 100 }), NOW + ROUND_MS)).toEqual({ answer: "ok", banked: { [accounts[0]]: 18 } });
    expect([(await banked(accounts[0])).total, await meter(), await awake(), await counters(`arena:ip:${address}`), await holds(), (await all("SELECT settled_at FROM service_rounds"))[0]]).toEqual([18, 1_230, 130_000, { count: 1_230, awake_ms: 130_000 }, 1, { settled_at: null }]);
    expect(await result(env, GAME, report(round, people(accounts, [1, 2]), { requests: 100 }), NOW + ROUND_MS)).toEqual({ answer: "ok", banked: { [accounts[0]]: 18 } });
    expect([await meter(), await counters(`arena:ip:${address}`), await holds()]).toEqual([100, { count: 100, awake_ms: 124_000 }, 0]);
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

  it("never takes the day's counts below 0", async () => {
    const { accounts, round, address } = await opened(4);
    await env.DB.prepare("UPDATE table_writes SET arena_requests = 10, arena_ms = 10").run();
    await result(env, GAME, report(round, people(accounts, [1, 2, 3, 4])), NOW + 7_500);
    expect([await meter(), await awake(), await counters(`arena:${accounts[0]}`), await counters(`arena:ip:${address}`)]).toEqual([0, 0, { count: 4 * 1 + 30, awake_ms: 11_500 }, { count: 4 * 1 + 30, awake_ms: 11_500 }]);
  });

  it("gives back nothing once the hold is gone, though the round was never settled, and settles it", async () => {
    const { accounts, round, address } = await opened(2);
    await env.DB.prepare("DELETE FROM arena_holds").run();
    await result(env, GAME, report(round, people(accounts, [1, 2]), { requests: 0 }), NOW + 7_500);
    expect([await meter(), await share(accounts[0]), await share(accounts[1])]).toEqual([1_230, 1_230, 1_230]);
    expect([await awake(), await counters(`arena:${accounts[0]}`), await counters(`arena:ip:${address}`)]).toEqual([130_000, { count: 1_230, awake_ms: 130_000 }, { count: 1_230, awake_ms: 130_000 }]);
    expect((await all("SELECT settled_at FROM service_rounds"))[0]).toEqual({ settled_at: NOW + 7_500 });
  });

  it("gives back once: a second copy, and a copy after the hold is gone, give back nothing more", async () => {
    const { accounts, round, address } = await opened(4);
    await result(env, GAME, report(round, people(accounts, [1, 2, 3, 4]), { requests: 1_000 }), NOW + 60_000);
    expect([await meter(), await awake()]).toEqual([1_000, 64_000]);
    await result(env, GAME, report(round, people(accounts, [1, 2, 3, 4]), { requests: 0 }), NOW + 7_500);
    expect([await meter(), await awake(), await counters(`arena:${accounts[0]}`), await counters(`arena:ip:${address}`), await holds()]).toEqual([1_000, 64_000, { count: 1_000, awake_ms: 64_000 }, { count: 1_000, awake_ms: 64_000 }, 0]);
  });

  it("after 00:00 UTC it gives back to the day the hold was counted on, and counts its own rows on the day it writes them", async () => {
    const midnight = (UTC_DAY + 1) * DAY;
    const { accounts, round, address } = await opened(2, midnight - 200_000);
    const r = recording(env.DB);
    await result({ ...env, DB: r.db }, GAME, report(round, people(accounts, [1, 2]), { requests: 300 }), midnight + 60_000);
    expect([await meter(UTC_DAY), await share(accounts[0]), await meter(UTC_DAY + 1)]).toEqual([300, 300, 0]);
    expect([await awake(UTC_DAY), await counters(`arena:ip:${address}`), await awake(UTC_DAY + 1)]).toEqual([130_000, { count: 300, awake_ms: 130_000 }, 0]);
    const rows = await env.DB.prepare("SELECT d1_rows, arena_rows FROM table_writes WHERE day = ?").bind(UTC_DAY + 1).first<{ d1_rows: number; arena_rows: number }>();
    expect([rows!.d1_rows + rows!.arena_rows, rows!.arena_rows > 0]).toEqual([r.rows.reduce((n, x) => n + x, 0), true]);
  });

  it("a share that has moved on to a later day gets nothing back", async () => {
    const { accounts, round, address } = await opened(2);
    await env.DB.prepare("UPDATE rate_limits SET window_start = window_start + 24, count = 77, awake_ms = 55 WHERE key IN (?, ?)").bind(`arena:${accounts[0]}`, `arena:ip:${address}`).run();
    await result(env, GAME, report(round, people(accounts, [1, 2]), { requests: 100 }), NOW + 7_500);
    expect([await counters(`arena:${accounts[0]}`), await counters(`arena:ip:${address}`), await counters(`arena:${accounts[1]}`), await meter(), await awake()]).toEqual([{ count: 77, awake_ms: 55 }, { count: 77, awake_ms: 55 }, { count: 100, awake_ms: 11_500 }, 100, 11_500]);
  });

  it("a credit stands when the give-back's batch fails; the next copy gives back, and credits nothing twice; a round over its hold then leaves its hold counted, not its excess", async () => {
    const { accounts, round } = await opened(2);
    const failing = recording(env.DB, (sql) => sql.some((q) => q.startsWith("DELETE FROM arena_holds")));
    const first = await result({ ...env, DB: failing.db }, GAME, report(round, people(accounts, [1, 2]), { requests: 100 }), NOW + ROUND_MS);
    expect(first).toEqual({ answer: "ok", banked: { [accounts[0]]: 18 } });
    expect([(await banked(accounts[0])).total, await meter(), await holds(), (await all("SELECT settled_at FROM service_rounds"))[0]]).toEqual([18, 1_230, 1, { settled_at: null }]);
    const again = recording(env.DB);
    expect(await result({ ...env, DB: again.db }, GAME, report(round, people(accounts, [1, 2]), { requests: 100 }), NOW + ROUND_MS)).toEqual(first);
    expect(again.batches.flat().filter((q) => q.startsWith("INSERT INTO hand_points"))).toEqual([]);
    expect([(await banked(accounts[0])).total, await meter(), await holds()]).toEqual([18, 100, 0]);
    const over = await opened(2);
    const before = [await meter(), await awake()];
    await result({ ...env, DB: failing.db }, GAME, report(over.round, people(over.accounts, [1, 2]), { requests: 99_999 }), NOW + 7_500);
    expect([await meter(), await awake(), await counters(`arena:ip:${over.address}`), await holds()]).toEqual([...before, { count: 1_230, awake_ms: 130_000 }, 1]);
    await result(env, GAME, report(over.round, people(over.accounts, [1, 2]), { requests: 99_999 }), NOW + 7_500);
    expect([await meter(), await awake(), await counters(`arena:ip:${over.address}`), await holds()]).toEqual([before[0]! + 1_230, before[1]! - 118_500, { count: 1_230, awake_ms: 11_500 }, 0]);
  });
});

describe("an empty result: a round that was opened and never began banks nothing and gives its hold back", () => {
  const stored = (round: string) => all("SELECT ranks, settled_at FROM service_rounds WHERE round = ?", round);

  it("a lone guest's round, reported within 5 seconds of its open with 30 requests or fewer: ok, nothing banked, the outcome stored as [], the round settled, the hold gone; 30 requests and the time since open plus 4 seconds stay on the day's row, the account's share and the address's share", async () => {
    for (const requests of [0, 7, 30]) {
      await env.DB.prepare("DELETE FROM table_writes").run();
      const { accounts, round, address } = await opened(1);
      expect([await meter(), await awake(), await counters(`arena:${accounts[0]}`), await counters(`arena:ip:${address}`), await holds()]).toEqual([630, 130_000, { count: 630, awake_ms: 130_000 }, { count: 630, awake_ms: 130_000 }, 1]);
      expect(await result(env, GAME, report(round, [], { requests }), NOW + 4_999)).toEqual({ answer: "ok", banked: {} });
      expect(await stored(round)).toEqual([{ ranks: "[]", settled_at: NOW + 4_999 }]);
      expect([requests, await meter(), await awake(), await counters(`arena:${accounts[0]}`), await counters(`arena:ip:${address}`), await holds()]).toEqual([requests, 30, 8_999, { count: 30, awake_ms: 8_999 }, { count: 30, awake_ms: 8_999 }, 0]);
      expect((await banked(accounts[0])).rows).toEqual([]);
    }
  });

  it("leaves every meter where a result with every own false and the same used leaves it at the same instant, whatever its used and its time", async () => {
    const left = async (ranks: (accounts: string[]) => Rank[], used: unknown, ms: number) => {
      await env.DB.batch(["DELETE FROM table_writes", "DELETE FROM rate_limits WHERE key LIKE 'arena:%'"].map((q) => env.DB.prepare(q)));
      const { accounts, round, address } = await opened(2, NOW, 1);
      const answer = await result(env, GAME, report(round, ranks(accounts), used), NOW + ms);
      return [answer, await all("SELECT arena_requests, arena_ms, d1_rows FROM table_writes ORDER BY day"), await counters(`arena:${accounts[0]}`), await counters(`arena:${accounts[1]}`), await counters(`arena:ip:${address}`), await holds(), (await stored(round)).map((r) => (r as { settled_at: number }).settled_at)];
    };
    const lost = (accounts: string[]) => [...people(accounts, [1, 2], [false, false]), { place: 3 }];
    for (const [used, ms] of [[{ requests: 0 }, 3_000], [{ requests: 345 }, 41_000], [{ requests: 99_999 }, ROUND_MS], [null, 6 * HOUR], [{ requests: -5 }, -1_000]] as [unknown, number][]) {
      const empty = await left(() => [], used, ms);
      expect([ms, empty[0], empty[5]]).toEqual([ms, { answer: "ok", banked: {} }, 0]);
      expect([ms, ...empty]).toEqual([ms, ...(await left(lost, used, ms))]);
    }
  });

  it("is final: a result after an empty result, and an empty result after a settled result, write nothing, and each answers what the first banked", async () => {
    const never = await opened(2);
    expect(await result(env, GAME, report(never.round, []), NOW + 3_000)).toEqual({ answer: "ok", banked: {} });
    const settled = await everything();
    expect(await result(env, GAME, report(never.round, people(never.accounts, [1, 2])), NOW + ROUND_MS)).toEqual({ answer: "ok", banked: {} });
    expect(await everything()).toEqual(settled);
    const played = await opened(2);
    const paid = await result(env, GAME, report(played.round, people(played.accounts, [1, 2])), NOW + ROUND_MS);
    const after = await everything();
    expect(paid).toEqual({ answer: "ok", banked: { [played.accounts[0]]: 18 } });
    expect(await result(env, GAME, report(played.round, []), NOW + ROUND_MS + 1_000)).toEqual(paid);
    expect(await everything()).toEqual(after);
  });

  it("a claimed outcome with places wins: after a result whose bank() batch failed, an empty result banks the outcome that copy claimed, gives back and settles", async () => {
    const { accounts, round } = await opened(2);
    const failing = recording(env.DB, (sql) => sql.some((q) => q.startsWith("INSERT INTO hand_points")));
    await expect(result({ ...env, DB: failing.db }, GAME, report(round, people(accounts, [1, 2]), { requests: 100 }), NOW + ROUND_MS)).rejects.toThrow(/network/);
    expect([(await banked(accounts[0])).total, await meter(), await holds()]).toEqual([0, 1_230, 1]);
    expect(await result(env, GAME, report(round, [], { requests: 100 }), NOW + ROUND_MS)).toEqual({ answer: "ok", banked: { [accounts[0]]: 18 } });
    expect([(await banked(accounts[0])).total, await meter(), await holds(), await stored(round)]).toEqual([18, 100, 0, [{ ranks: JSON.stringify(people(accounts, [1, 2])), settled_at: NOW + ROUND_MS }]]);
  });

  it("refuses, writing nothing: a key never opened is unknown_round, another room's empty result is bad_result, and a round older than 7 days is too_old", async () => {
    const { round } = await opened(2);
    const before = await everything();
    expect(await result(env, GAME, report(roundKey(), []), NOW + 3_000)).toEqual({ answer: "unknown_round" });
    expect(await result(env, GAME, report(round, [], undefined, "room-2"), NOW + 3_000)).toEqual({ answer: "bad_result" });
    expect(await result(env, GAME, report(round, []), NOW + CREDIT_LASTS_MS + 1)).toEqual({ answer: "too_old" });
    expect(await everything()).toEqual(before);
    expect(await result(env, GAME, report(round, []), NOW + CREDIT_LASTS_MS)).toEqual({ answer: "ok", banked: {} });
  });

  it("is not answered ok when its give-back fails, in the batch or in the read of the hold's addresses: the call rejects, the hold and the unsettled round stay, a copy with places rejects too while the claimed outcome is empty, and the next copy gives back", async () => {
    const faults: [string, () => D1Database][] = [
      ["the batch", () => recording(env.DB, (sql) => sql.some((q) => q.startsWith("DELETE FROM arena_holds"))).db],
      ["the read", () => noAddressRead(env.DB)],
    ];
    for (const [what, db] of faults) {
      await env.DB.prepare("DELETE FROM table_writes").run();
      const { accounts, round, address } = await opened(1);
      await expect(result({ ...env, DB: db() }, GAME, report(round, [], { requests: 0 }), NOW + 3_000), what).rejects.toThrow(/network/);
      await expect(result({ ...env, DB: db() }, GAME, report(round, people(accounts, [1]), { requests: 0 }), NOW + 3_000), what).rejects.toThrow(/network/);
      expect([what, await meter(), await awake(), await counters(`arena:ip:${address}`), await holds(), await stored(round)]).toEqual([what, 630, 130_000, { count: 630, awake_ms: 130_000 }, 1, [{ ranks: "[]", settled_at: null }]]);
      expect(await result(env, GAME, report(round, [], { requests: 0 }), NOW + 4_000), what).toEqual({ answer: "ok", banked: {} });
      expect([what, await meter(), await awake(), await counters(`arena:${accounts[0]}`), await counters(`arena:ip:${address}`), await holds(), await stored(round)]).toEqual([what, 30, 8_000, { count: 30, awake_ms: 8_000 }, { count: 30, awake_ms: 8_000 }, 0, [{ ranks: "[]", settled_at: NOW + 4_000 }]]);
    }
  });

  it("writes no money: the copy that claims the empty outcome never asks the game's points rule, sends no INSERT INTO hand_points and no statement but the claim, the give-back, the settle and the tally, and no points, total or week changes", async () => {
    const { round } = await opened(2);
    const money = async () => [await all("SELECT * FROM hand_points"), await all("SELECT id, total, day_points FROM accounts ORDER BY id"), await all("SELECT * FROM weekly ORDER BY account_id")];
    const [before, r, rule] = [await money(), recording(env.DB), SERVICES[GAME].points];
    let asked = 0;
    SERVICES[GAME].points = (places, own) => (asked++, rule(places, own));
    try {
      expect(await result({ ...env, DB: r.db }, GAME, report(round, []), NOW + 3_000)).toEqual({ answer: "ok", banked: {} });
    } finally {
      SERVICES[GAME].points = rule;
    }
    expect(asked).toBe(0);
    const written = r.batches.flat().filter((q) => !q.startsWith("SELECT"));
    expect(written.filter((q) => q.includes("hand_points"))).toEqual([]);
    expect(written.map((q) => q.split(" ").slice(0, 3).join(" "))).toEqual(["UPDATE service_rounds SET", "UPDATE table_writes SET", "UPDATE rate_limits SET", "UPDATE rate_limits SET", "UPDATE rate_limits SET", "DELETE FROM arena_holds", "UPDATE service_rounds SET", "INSERT INTO table_writes"]);
    expect(await money()).toEqual(before);
  });
});
