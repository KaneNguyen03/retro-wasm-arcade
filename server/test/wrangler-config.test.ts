import { describe, expect, it } from "vitest";
import config from "../wrangler.toml?raw";
import { tableBudgets } from "../src/limits/budgets";

const BUDGETS = ["TABLE_D1_ROWS_DAY", "TABLE_WRITES_DAY", "TABLE_WRITES_STOP_DAY", "TABLE_REQUESTS_DAY", "TABLE_REQUESTS_STOP_DAY", "ARENA_REQUESTS_DAY"];

function sections(toml: string): Map<string, Record<string, string>[]> {
  const out = new Map<string, Record<string, string>[]>();
  let current: Record<string, string> = {};
  out.set("", [current]);
  for (const line of toml.split("\n").map((l) => l.trim())) {
    const head = /^\[\[?([\w.]+)\]\]?$/.exec(line);
    if (head) {
      current = {};
      out.set(head[1], [...(out.get(head[1]) ?? []), current]);
      continue;
    }
    const pair = /^([\w.]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|(\S+))/.exec(line);
    if (pair) current[pair[1]] = pair[2] ?? pair[3] ?? pair[4];
  }
  return out;
}

function budgetLinesOutsidePoc(toml: string): string[] {
  const found: string[] = [];
  let section = "";
  for (const line of toml.split("\n").map((l) => l.trim())) {
    const head = /^\[\[?([\w.]+)\]\]?/.exec(line);
    if (head) section = head[1];
    else if (!line.startsWith("#") && section !== "env.poc.vars" && BUDGETS.some((k) => line.includes(k))) found.push(line);
  }
  return found;
}

const toml = sections(config);
const one = (name: string) => toml.get(name)?.[0] ?? {};
const bindings = (env: string) => ({
  d1: (toml.get(`${env}d1_databases`) ?? []).map((d) => d.binding),
  objects: (toml.get(`${env}durable_objects.bindings`) ?? []).map((b) => `${b.name}=${b.class_name}`),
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
      ARENA_REQUESTS_DAY: "0",
    });
    expect(tableBudgets(poc)).toEqual({ writes: 2_500, stop: 3_000, d1Rows: 1_500, requests: 2_800, requestsStop: 3_000, arenaRequests: 0 });
  });

  it("production's request lines and the stops of everything on the account fit the free plan's 100,000 a day", () => {
    const production = tableBudgets({});
    expect([production.requests, production.requestsStop, production.arenaRequests]).toEqual([30_000, 34_000, 48_000]);
    const pocStop = Number(one("env.poc.vars").TABLE_REQUESTS_STOP_DAY);
    expect(production.requestsStop + production.arenaRequests / 0.8 + pocStop + 3_000).toBeLessThanOrEqual(100_000);
  });

  it("both bind the same names, the PoC to its own database", () => {
    expect(bindings("")).toEqual({ d1: ["DB"], objects: ["TABLES=CardTable", "LOBBY=TableLobby"] });
    expect(bindings("env.poc.")).toEqual(bindings(""));
    expect(one("env.poc.d1_databases").database_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(one("env.poc.d1_databases").database_id).not.toBe(one("d1_databases").database_id);
  });

  it("holds placeholders, never a real database id: the deploy scripts take it from the environment", () => {
    expect(one("d1_databases").database_id).toBe("00000000-0000-0000-0000-000000000000");
    expect(one("env.poc.d1_databases").database_id).toBe("00000000-0000-0000-0000-000000000001");
  });
});
