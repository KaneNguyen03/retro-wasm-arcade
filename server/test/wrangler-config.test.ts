import { describe, expect, it } from "vitest";
import config from "../wrangler.toml?raw";
import arenaConfig from "../../services/arena/wrangler.toml?raw";
import { REQUEST_SPLIT, REQUEST_SPLITS, TABLE_LIMITS, tableBudgets } from "../src/limits/budgets";

const BUDGETS = ["TABLE_D1_ROWS_DAY", "TABLE_WRITES_DAY", "TABLE_WRITES_STOP_DAY", "TABLE_REQUESTS_DAY", "TABLE_REQUESTS_STOP_DAY", "TABLE_REQUESTS_GUEST_DAY", "TABLE_REQUESTS_SIGNED_IN_DAY", "TABLE_REQUESTS_ADDRESS_DAY", "ARENA_REQUESTS_DAY", "ARENA_AWAKE_MS_DAY", "ARENA_OUTSIDE_DAY", "ARENA_OPENS_DAY", "ARENA_OPENS_KEY_DAY"];

const header = (line: string) => /^\[\[?\s*([\w.-]+)\s*\]\]?\s*(?:#.*)?$/.exec(line)?.[1];

function sections(toml: string): Map<string, Record<string, string>[]> {
  const out = new Map<string, Record<string, string>[]>();
  let current: Record<string, string> = {};
  out.set("", [current]);
  for (const line of toml.split("\n").map((l) => l.trim())) {
    const head = header(line);
    const pair = /^([\w.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|(\[[^\]]*\]|[^\s#"'[{]+))\s*(?:#.*)?$/.exec(line);
    if (head) {
      current = {};
      out.set(head, [...(out.get(head) ?? []), current]);
    } else if (pair) current[pair[1]] = pair[2] ?? pair[3] ?? pair[4];
    else if (line !== "" && !line.startsWith("#")) throw new Error(`a line this test cannot read: ${line}`);
  }
  return out;
}

function budgetLinesOutsidePoc(toml: string): string[] {
  const found: string[] = [];
  let section = "";
  for (const line of toml.split("\n").map((l) => l.trim())) {
    const head = header(line);
    if (head) section = head;
    else if (!line.startsWith("#") && section !== "env.poc.vars" && BUDGETS.some((k) => line.includes(k))) found.push(line);
  }
  return found;
}

const toml = sections(config);
const one = (name: string) => toml.get(name)?.[0] ?? {};
const bindings = (env: string) => ({
  d1: (toml.get(`${env}d1_databases`) ?? []).map((d) => d.binding),
  objects: (toml.get(`${env}durable_objects.bindings`) ?? []).map((b) => `${b.name}=${b.class_name}${b.script_name ? `@${b.script_name}` : ""}`),
});

describe("server/wrangler.toml: production and the PoC share one account's daily quota", () => {
  it("production sets no table budget, so it runs on TABLE_LIMITS", () => {
    expect(budgetLinesOutsidePoc(config)).toEqual([]);
    expect(tableBudgets(one("vars"))).toEqual(tableBudgets({}));
  });

  it("the PoC keeps its small budgets", () => {
    const poc = one("env.poc.vars");
    expect(Object.fromEntries(BUDGETS.map((k) => [k, poc[k]]))).toEqual({
      TABLE_D1_ROWS_DAY: "1500",
      TABLE_WRITES_DAY: "2500",
      TABLE_WRITES_STOP_DAY: "3000",
      TABLE_REQUESTS_DAY: "2800",
      TABLE_REQUESTS_STOP_DAY: "3000",
      TABLE_REQUESTS_GUEST_DAY: "600",
      TABLE_REQUESTS_SIGNED_IN_DAY: "700",
      TABLE_REQUESTS_ADDRESS_DAY: "1200",
      ARENA_REQUESTS_DAY: "15200",
      ARENA_AWAKE_MS_DAY: "5200000",
      ARENA_OUTSIDE_DAY: "1000",
      ARENA_OPENS_DAY: "80",
      ARENA_OPENS_KEY_DAY: "80",
    });
    const budgets = tableBudgets(poc);
    expect(budgets).toEqual({ writes: 2_500, stop: 3_000, d1Rows: 1_500, requests: 2_800, requestsStop: 3_000, guestShare: 600, signedInShare: 700, addressShare: 1_200, arenaRequests: 15_200, arenaAwakeMs: 5_200_000, arenaOutside: 1_000, arenaOpens: 80, arenaOpensKey: 80 });
    for (const most of [2 * 2 * budgets.guestShare, 2 * budgets.addressShare, 2 * 2 * budgets.signedInShare]) expect(most).toBeLessThanOrEqual(budgets.requests);
  });

  it("each split of the account's 100,000 Durable Object requests a day sums to it at most, exactly so before the switch-on with the PoC's arena rounds (at switch-on they would make 119,000: PR 11 sets the split anew), and one address of guests of 20 accounts, on two Vietnam days each overrun and past its comeback margin, stays under the tables' line", () => {
    expect(REQUEST_SPLITS).toEqual({
      beforeSwitchOn: { tablesLine: 65_000, tablesStop: 75_000, addressShare: 27_500, arenaRequests: 0, arenaAwakeMs: 0, keptBack: 3_000 },
      atSwitchOn: { tablesLine: 30_000, tablesStop: 34_000, addressShare: 10_000, arenaRequests: 48_000, arenaAwakeMs: 21_875_000, keptBack: 3_000 },
    });
    expect(REQUEST_SPLIT).toBe(REQUEST_SPLITS.beforeSwitchOn);
    const idleExtra = 23 - TABLE_LIMITS.requestsPerHand;
    const overrun = 40 * (TABLE_LIMITS.requestsTakenEvery + TABLE_LIMITS.requestsPerHand + idleExtra + TABLE_LIMITS.requestsBilledEvery);
    const poc = tableBudgets(one("env.poc.vars"));
    for (const [name, split] of Object.entries(REQUEST_SPLITS)) {
      const pocArena = split === REQUEST_SPLIT ? poc.arenaRequests / 0.8 : 0;
      expect(split.tablesStop + split.arenaRequests / 0.8 + poc.requestsStop + pocArena + split.keptBack, name).toBeLessThanOrEqual(100_000);
      expect(2 * (split.addressShare + overrun + TABLE_LIMITS.requestsAddressComebackMargin), name).toBe(name === "atSwitchOn" ? 2 * (10_000 + 3_720 + 500) : 2 * (27_500 + 3_720 + 500));
      expect(poc.arenaOutside, name).toBeLessThanOrEqual(split.keptBack);
      expect(2 * (split.addressShare + overrun + TABLE_LIMITS.requestsAddressComebackMargin), name).toBeLessThan(split.tablesLine);
      expect(tableBudgets(name === "atSwitchOn" ? { REQUEST_SPLIT: "at-switch-on" } : {}), name).toMatchObject({ requests: split.tablesLine, requestsStop: split.tablesStop, addressShare: split.addressShare, arenaRequests: split.arenaRequests, arenaAwakeMs: split.arenaAwakeMs });
    }
    expect(config).not.toContain("REQUEST_SPLIT");
    const fiftyAccounts = 2 * (REQUEST_SPLIT.addressShare + (100 * overrun) / 40 + TABLE_LIMITS.requestsAddressComebackMargin);
    expect([fiftyAccounts, fiftyAccounts < REQUEST_SPLIT.tablesStop]).toEqual([2 * (27_500 + 9_300 + 500), true]);
    expect(REQUEST_SPLIT.tablesStop + poc.requestsStop + poc.arenaRequests / 0.8 + REQUEST_SPLIT.keptBack).toBe(100_000);
    expect(REQUEST_SPLITS.atSwitchOn.tablesStop + REQUEST_SPLITS.atSwitchOn.arenaRequests / 0.8 + poc.requestsStop + poc.arenaRequests / 0.8 + REQUEST_SPLITS.atSwitchOn.keptBack).toBe(119_000);
    const gbs = (ms: number) => (ms / 1000) * 0.128;
    expect(gbs(2 * TABLE_LIMITS.quaysAwakeMsDay) + 2_000 + gbs(REQUEST_SPLIT.arenaAwakeMs + poc.arenaAwakeMs), "the free plan's 13,000 GB-s: Lantern Quays on both deployments, the card tables' 2,000, the arena").toBeLessThanOrEqual(13_000);
    const bindsArena = bindings("").objects.some((o) => o.startsWith("ARENA_ROOMS="));
    expect(!bindsArena || tableBudgets(one("vars")).arenaOutside <= REQUEST_SPLIT.keptBack, "production binds the arena with a line outside a round above what is kept back").toBe(true);
  });

  it("both bind the same names, the PoC to its own database; and the PoC binds one more, the arena's rooms in the PoC's own game service, which production does not until the switch-on", () => {
    expect(bindings("")).toEqual({ d1: ["DB"], objects: ["TABLES=CardTable", "LOBBY=TableLobby"] });
    expect(bindings("env.poc.")).toEqual({ d1: ["DB"], objects: [...bindings("").objects, "ARENA_ROOMS=ArenaRoom@neon-arcade-arena-poc"] });
    expect(config.split("[env.poc]")[0]).not.toMatch(/ARENA_ROOMS|script_name|neon-arcade-arena/);
    expect(one("env.poc.d1_databases").database_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(one("env.poc.d1_databases").database_id).not.toBe(one("d1_databases").database_id);
  });

  it("holds placeholders, never a real database id: the deploy scripts take it from the environment", () => {
    expect(one("d1_databases").database_id).toBe("00000000-0000-0000-0000-000000000000");
    expect(one("env.poc.d1_databases").database_id).toBe("00000000-0000-0000-0000-000000000001");
  });
});

describe("a game service's config (docs/adr/0013): no database, no address, no route, no cron, no secret", () => {
  const arena = sections(arenaConfig);
  const keys = (name: string) => Object.keys(arena.get(name)?.[0] ?? {}).sort();

  it("declares only its name, its code, its one class and its binding to the platform", () => {
    expect([...arena.keys()].sort()).toEqual(["", "durable_objects.bindings", "env.poc", "env.poc.durable_objects.bindings", "env.poc.migrations", "env.poc.services", "migrations", "services"]);
    expect(keys("")).toEqual(["compatibility_date", "main", "name", "preview_urls", "workers_dev"]);
    expect(arena.get("")![0]).toMatchObject({ name: "neon-arcade-arena", main: "src/index.ts", compatibility_date: "2026-11-01", workers_dev: "false", preview_urls: "false" });
    expect(arena.get("migrations")).toEqual([{ tag: "arena-v1", new_sqlite_classes: '["ArenaRoom"]' }]);
    expect(arena.get("durable_objects.bindings")).toEqual([{ name: "ROOMS", class_name: "ArenaRoom" }]);
    expect(arena.get("services")).toEqual([{ binding: "PLATFORM", service: "neon-arcade-api", entrypoint: "ArenaCalls" }]);
  });

  it("its PoC twin is the same service under the PoC's names, bound to the PoC's platform and never production's", () => {
    expect(arena.get("env.poc")).toEqual([{ name: "neon-arcade-arena-poc", workers_dev: "false", preview_urls: "false" }]);
    expect([arena.get("env.poc.durable_objects.bindings"), arena.get("env.poc.migrations")]).toEqual([arena.get("durable_objects.bindings"), arena.get("migrations")]);
    expect(arena.get("env.poc.services")).toEqual([{ binding: "PLATFORM", service: one("env.poc").name, entrypoint: "ArenaCalls" }]);
    expect(arena.get("services")![0].service).toBe(one("").name);
    expect([one("env.poc").name, one("").name]).toEqual(["neon-arcade-api-poc", "neon-arcade-api"]);
    expect([one("triggers").crons, one("env.poc.triggers").crons]).toEqual(['["17 20 * * *"]', '["17 20 * * *"]']);
    expect(toml.get("env.poc.durable_objects.bindings")!.at(-1)).toEqual({ name: "ARENA_ROOMS", class_name: "ArenaRoom", script_name: arena.get("env.poc")![0].name });
  });

  it("only the platform's config declares d1_databases, and the reading misses no spelling of a section and passes over no line", () => {
    expect([toml.has("d1_databases"), arena.has("d1_databases")]).toEqual([true, false]);
    expect([...sections('[[ routes ]]\npattern = "a.example/*" # note\n[[d1_databases]] # note\n[ vars ]\nA = 1\n').keys()]).toEqual(["", "routes", "d1_databases", "vars"]);
    for (const line of ['"routes" = []', "routes = [", "[vars", "vars = { A = 1 }", "route: a.example"]) expect(() => sections(line), line).toThrow("cannot read");
    expect(/secret|d1_databases|TEST_HOOKS|TICK_MS/i.test(arenaConfig)).toBe(false);
  });
});
