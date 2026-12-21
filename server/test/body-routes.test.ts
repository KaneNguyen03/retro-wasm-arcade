import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { RUN_FINISH_PATH, TABLE_JOIN_PATH, TABLE_RESUME_PATH } from "../src/gen/proto";
import { call, CallOptions, freshIp, MINUTE, newAccount, NOW } from "./helpers";
import { Form, joinCode, resumeIn } from "./connection-helpers";
import { D1_WRITES } from "./quota-texts";
import { plainDeals, Player, until } from "./tables-helpers";

const body = (method: string, path: string, opts: CallOptions = {}) => call(method, path, { ...opts, form: "body" });
const result = { score: 400, seconds: 60 };
const later = NOW + MINUTE;
const forms: Form[] = ["path", "body"];

async function ticketFor(key: string): Promise<string> {
  const t = await call("POST", "/v1/runs", { key, body: { game: "hook_miner" } });
  expect(t.status).toBe(201);
  return t.data.ticket;
}

function finish(form: Form, key: string | undefined, ticket: unknown, opts: CallOptions = {}) {
  return form === "path" ? call("POST", `/v1/runs/${ticket}/finish`, { key, body: result, now: later, form: "header", ...opts }) : body("POST", RUN_FINISH_PATH, { key, body: { ticket, ...result }, now: later, ...opts });
}

const outcome = (r: { status: number; data: any }) => [r.status, r.data.error];
const rateRows = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM rate_limits").first<{ n: number }>())!.n;

describe("a run's finish with the ticket in the body", () => {
  it("counts with the key in the header or in the body, as the path form does", async () => {
    const a = await newAccount();
    const header = await call("POST", RUN_FINISH_PATH, { key: a.key, body: { ticket: await ticketFor(a.key), ...result }, now: later, form: "header" });
    const inBody = await finish("body", a.key, await ticketFor(a.key));
    const path = await finish("path", a.key, await ticketFor(a.key));
    for (const r of [header, inBody, path]) expect([r.status, r.data.id, r.data.points > 0]).toEqual([200, a.id, true]);
    expect(path.data.runs).toBe(3);
  });

  it("spends a ticket once across the two forms, in either order", async () => {
    for (const [first, second] of [["path", "body"], ["body", "path"]] as const) {
      const a = await newAccount();
      const ticket = await ticketFor(a.key);
      expect((await finish(first, a.key, ticket)).status).toBe(200);
      expect(outcome(await finish(second, a.key, ticket)), `${first} then ${second}`).toEqual([409, "ticket_used"]);
    }
  });

  it("asks for the key before the ticket, then refuses a missing, malformed or non-string ticket with 400 and another account's with 404", async () => {
    const [a, b] = [await newAccount(), await newAccount()];
    const theirs = await ticketFor(b.key);
    for (const ticket of [undefined, "short", 42, ["x"], "A".repeat(23), theirs]) {
      expect(outcome(await finish("body", undefined, ticket)), `no key, ticket ${ticket}`).toEqual([401, "unauthorized"]);
    }
    for (const ticket of [undefined, "short", 42, ["x"], "A".repeat(23), "A/../" + "A".repeat(17)]) {
      expect(outcome(await finish("body", a.key, ticket)), `ticket ${ticket}`).toEqual([400, "bad_ticket"]);
    }
    expect(outcome(await finish("body", a.key, theirs))).toEqual([404, "unknown_ticket"]);
    expect(outcome(await finish("body", a.key, "A".repeat(22)))).toEqual([404, "unknown_ticket"]);
    expect((await finish("body", b.key, theirs)).status).toBe(200);
  });

  it("answers daily_limit when D1's writes are spent, and the ticket stays unspent", async () => {
    const a = await newAccount();
    const ticket = await ticketFor(a.key);
    const db = env.DB;
    const DB = { prepare: (sql: string) => db.prepare(sql), batch: () => Promise.reject(new Error(D1_WRITES)) } as unknown as D1Database;
    expect(outcome(await finish("body", a.key, ticket, { env: { DB } }))).toEqual([503, "daily_limit"]);
    expect((await finish("body", a.key, ticket)).status).toBe(200);
  });
});

describe("a private room by its code in the body", () => {
  it("answers as the path form does: a seat, an unknown or malformed code, a removed player, a full room, the wrong game", async () => {
    const host = await Player.make();
    await host.join("/v1/tables/rooms", { room: "beginner" });
    await plainDeals(host.table);
    const code = host.state.code;
    const both = async (key: string, typed: unknown) => Promise.all(forms.map((form) => joinCode(form, key, typed).then(outcome)));
    const [viaPath, viaBody] = [await Player.make(), await Player.make()];
    for (const [form, p] of [["path", viaPath], ["body", viaBody]] as const) {
      const r = await joinCode(form, p.key, code);
      expect([r.status, r.data.table], form).toEqual([200, host.table]);
      p.table = r.data.table;
      await p.connect(r.data.ticket);
    }
    expect(viaBody.state.you).not.toBe(viaPath.state.you);
    expect(await both(viaPath.key, "ABCDEFGH")).toEqual([[404, "unknown_room"], [404, "unknown_room"]]);
    expect(await both(viaPath.key, "ABC")).toEqual([[404, "unknown_room"], [404, "unknown_room"]]);
    for (const typed of [undefined, 42, "A".repeat(500)]) expect(outcome(await joinCode("body", viaPath.key, typed))).toEqual([404, "unknown_room"]);
    host.send({ t: "kick", seat: viaBody.state.you });
    await until(() => viaBody.closedWith !== null, "the removed player's socket closed");
    expect(viaBody.closedWith).toBe(4004);
    expect(await both(viaBody.key, code)).toEqual([[403, "removed"], [403, "removed"]]);
    for (const p of [await Player.make(), await Player.make()]) expect((await joinCode("path", p.key, code)).status).toBe(200);
    const outsider = await Player.make();
    expect(await both(outsider.key, code)).toEqual([[409, "table_full"], [409, "table_full"]]);
    const wrongGame = await Promise.all([
      call("POST", `/v1/tables/rooms/${code}`, { key: outsider.key, body: { game: "poker" }, now: NOW }),
      body("POST", TABLE_JOIN_PATH, { key: outsider.key, body: { code, game: "poker" }, now: NOW }),
    ]);
    expect(wrongGame.map(outcome)).toEqual([[409, "wrong_game"], [409, "wrong_game"]]);
  });

  it("counts wrong codes once per address across the two forms: after 20 in one, the 21st in the other is 429", async () => {
    const p = await Player.make();
    for (const [first, second] of [["path", "body"], ["body", "path"]] as const) {
      const ip = freshIp();
      for (let i = 0; i < 20; i++) expect(outcome(await joinCode(first, p.key, "ABCDEFGH", ip))).toEqual([404, "unknown_room"]);
      expect(outcome(await joinCode(second, p.key, "ABCDEFGH", ip)), `${first} then ${second}`).toEqual([429, "rate_limited"]);
    }
  });

  it("counts a body code that is not a string or is too long as a wrong guess", async () => {
    const p = await Player.make();
    const ip = freshIp();
    for (let i = 0; i < 20; i++) expect(outcome(await joinCode("body", p.key, i % 2 ? 42 : "A".repeat(500), ip))).toEqual([404, "unknown_room"]);
    expect(outcome(await joinCode("body", p.key, "ABCDEFGH", ip))).toEqual([429, "rate_limited"]);
  });
});

describe("back to a held seat with the table in the body", () => {
  it("seats the player again; someone without a seat there is not_seated; a missing or bad id is 400 bad_table before any limit is counted", async () => {
    const p = await Player.make();
    await p.join("/v1/tables/rooms", { room: "beginner" });
    const back = await resumeIn("body", p);
    expect([back.status, back.data.table, back.data.seat]).toEqual([200, p.table, 0]);
    const q = await Player.make();
    expect(outcome(await body("POST", TABLE_RESUME_PATH, { key: q.key, body: { table: p.table } }))).toEqual([404, "not_seated"]);
    expect(outcome(await body("POST", TABLE_RESUME_PATH, { body: { table: 42 } }))).toEqual([401, "unauthorized"]);
    const ip = freshIp();
    const before = await rateRows();
    for (const table of [undefined, 42, "x".repeat(41), "r-ABC", "../r-ABCDEFGH", "q-beginner-AAAAAAAAAA"]) {
      expect(outcome(await body("POST", TABLE_RESUME_PATH, { key: p.key, body: { table }, ip })), `table ${table}`).toEqual([400, "bad_table"]);
    }
    expect(await rateRows()).toBe(before);
  });
});
