import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { judgeArena } from "../src/core";
import { ARENA_BOT_TAKES, ARENA_ROUND_OTHER_REQUESTS, ARENA_SEAT_MESSAGES, CLOSE_DAILY_HANDS, CLOSE_SIGNED_OUT, CLOSE_TOO_MANY } from "../src/gen/proto";
import { type ArenaTick, readTick } from "../../services/arena/src/wire";

type Call = { call: string; body: Record<string, any> };
type Client = { account: string; ws: WebSocket; inbox: any[]; ticks: ArenaTick[]; closed: number | null };

let made = 0;
const fresh = (prefix: string) => `${prefix}${String(++made).padStart(4, "0")}`.padEnd(22, "x");
const room = (code: string) => env.ARENA_ROOMS.get(env.ARENA_ROOMS.idFromName(code));
const control = (path: string, body?: unknown) => env.FAKE_PLATFORM.fetch(`https://fake${path}`, body === undefined ? undefined : { method: "POST", body: JSON.stringify(body) });
const program = (call: string, scope: string, ...answers: unknown[]) => control("/program", { call, scope, answers });
const calls = async (call: string, scope: string): Promise<Call[]> => ((await (await control("/calls")).json()) as Call[]).filter((c) => c.call === call && (c.body.room ?? c.body.key) === scope);
const keyOf = (account: string) => [...account].map((c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join("").padEnd(64, "0");

async function until(check: () => boolean | Promise<boolean>, what: string, ms = 20_000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    if (await check()) return;
    await new Promise((done) => setTimeout(done, 10));
  }
  throw new Error(`waited in vain for ${what}`);
}

function admit(code: string, account: string, create = false): Promise<Response> {
  return room(code).fetch("https://room/admit", { method: "POST", body: JSON.stringify({ account, name: account.slice(0, 6), keyHash: keyOf(account), ipKey: "b".repeat(32), code, create }) });
}

async function join(code: string, create = false, account = fresh("acct")): Promise<Client> {
  const ticket = ((await (await admit(code, account, create)).json()) as { ticket: string }).ticket;
  const res = await room(code).fetch(`https://room/socket?ticket=${ticket}`, { headers: { upgrade: "websocket" } });
  expect(res.status).toBe(101);
  const ws = res.webSocket!;
  ws.accept();
  const client: Client = { account, ws, inbox: [], ticks: [], closed: null };
  ws.addEventListener("message", (e) => {
    const raw = String(e.data);
    const m = JSON.parse(raw);
    if (m.t === "tick") client.ticks.push(readTick(raw)!);
    else client.inbox.push(m);
  });
  ws.addEventListener("close", (e) => {
    client.closed = e.code;
  });
  return client;
}

async function table(people: number, code = fresh("room").slice(0, 10)): Promise<{ code: string; clients: Client[] }> {
  const clients = [await join(code, true)];
  for (let i = 1; i < people; i++) clients.push(await join(code));
  await until(() => clients.every((c) => c.inbox.some((m) => m.t === "room" && m.seats.length === people)), "everyone seated");
  return { code, clients };
}

const said = (c: Client, t: string) => c.inbox.filter((m) => m.t === t);
const ended = (c: Client) => said(c, "end").length > 0 || said(c, "void").length > 0;

function logOf(ticks: ArenaTick[], players: number): Uint8Array {
  const log = new Uint8Array(10 + 7 * ticks.length);
  log.set([1, players]);
  ticks.forEach((t, i) => {
    const bits = t.codes.reduceRight((b, c) => (b << 6) | c, 0);
    log.set([bits & 255, (bits >> 8) & 255, (bits >> 16) & 255], 10 + 7 * i);
    new DataView(log.buffer).setUint32(13 + 7 * i, t.random, true);
  });
  return log;
}

async function played(code: string, clients: Client[], bots: number): Promise<{ result: Call; ticks: ArenaTick[] }> {
  clients[0].ws.send(JSON.stringify({ t: "start", bots }));
  await until(() => clients.some(ended), "the round's end", 30_000);
  await until(async () => (await calls("result", code)).length > 0, "the result");
  return { result: (await calls("result", code)).at(-1)!, ticks: clients[0].ticks };
}

describe("a bomb arena room: seats by ticket, the host and the code", () => {
  it("admits by one-use ticket, after asking the platform whether the key is revoked, and reports its seats", async () => {
    const code = fresh("room").slice(0, 10);
    expect((await admit(code, fresh("acct"))).status).toBe(404);
    const host = await join(code, true);
    expect((await admit(code, fresh("acct"), true)).status).toBe(409);
    const turned = fresh("acct");
    const ticket = ((await (await admit(code, turned)).json()) as { ticket: string }).ticket;
    await program("revoked", keyOf(turned), { answer: "ok", revoked: true });
    expect((await room(code).fetch(`https://room/socket?ticket=${ticket}`, { headers: { upgrade: "websocket" } })).status).toBe(401);
    expect((await room(code).fetch(`https://room/socket?ticket=${ticket}`, { headers: { upgrade: "websocket" } })).status).toBe(403);
    const late = fresh("acct");
    const other = ((await (await admit(code, late)).json()) as { ticket: string }).ticket;
    await program("revoked", keyOf(late), "fail");
    expect((await room(code).fetch(`https://room/socket?ticket=${other}`, { headers: { upgrade: "websocket" } })).status).toBe(503);
    const guests = [await join(code), await join(code), await join(code)];
    expect((await admit(code, fresh("acct"))).status).toBe(409);
    expect(await calls("revoked", keyOf(host.account))).toEqual([{ call: "revoked", body: { key: keyOf(host.account) } }]);
    const reports = await calls("seats", code);
    expect(reports.at(-1)!.body).toEqual({ room: code, accounts: [host, ...guests].map((c) => c.account), host: host.account, closed: false });
    for (const c of [host, ...guests]) c.ws.close();
    await until(async () => (await calls("seats", code)).some((c) => c.body.closed === true), "the room closed");
    for (const bad of [{ code: "" }, { account: "x" }, { keyHash: "A".repeat(64) }, { ipKey: "c" }, { name: "n".repeat(25) }]) {
      const res = await room(code).fetch("https://room/admit", { method: "POST", body: JSON.stringify({ account: fresh("acct"), name: "n", keyHash: "a".repeat(64), ipKey: "b".repeat(32), code, create: true, ...bad }) });
      expect(res.status, JSON.stringify(bad)).toBe(400);
    }
  });
});

describe("a bomb arena room asleep between rounds", () => {
  it("reports its seats again 20 minutes after its last report, on an alarm, and closes a socket that sends more than 30 messages a minute while no round runs", async () => {
    const { code, clients } = await table(2);
    const hook = (await (await room(code).fetch("https://room/test/retry")).json()) as { saved: unknown; alarm: number | null };
    expect(hook.saved).toBeNull();
    expect(hook.alarm! - Date.now()).toBeGreaterThan(19 * 60_000);
    expect(hook.alarm! - Date.now()).toBeLessThanOrEqual(20 * 60_000);
    for (let i = 0; i < 30; i++) clients[1].ws.send('{"t":"hello"}');
    await new Promise((done) => setTimeout(done, 50));
    expect(clients[1].closed).toBeNull();
    clients[1].ws.send('{"t":"hello"}');
    await until(() => clients[1].closed !== null, "the close");
    expect(clients[1].closed).toBe(CLOSE_TOO_MANY);
  });
});

describe("a round: open, the countdown, the clock, the log and the room's own arena", () => {
  it("opens with its seats laid out, people then bots, and its result is its own arena's verdict on the log every client was sent", async () => {
    const { code, clients } = await table(2);
    const { result, ticks } = await played(code, clients, 2);
    const [open] = await calls("open", code);
    expect(open.body).toEqual({ room: code, round: open.body.round, seats: [...clients.map((c) => ({ account: c.account, key: keyOf(c.account), address: "b".repeat(32) })), null, null] });
    expect(open.body.round).toMatch(/^[A-Za-z0-9_-]{16,32}$/);
    expect(said(clients[0], "count")[0]).toMatchObject({ players: 4 });
    expect(ticks.map((t) => t.n)).toEqual(ticks.map((_, i) => i));
    expect([ticks[0].codes[2], ticks[0].codes[3]]).toEqual([ARENA_BOT_TAKES + 1, ARENA_BOT_TAKES + 1]);
    expect(clients[1].ticks).toEqual(ticks);
    const verdict = JSON.parse(String(judgeArena(logOf(ticks, 4), false))) as { ranks: number[]; bots: number };
    expect(result.body).toEqual({
      room: code,
      round: open.body.round,
      ranks: [
        { account: clients[0].account, place: verdict.ranks[0], own: true },
        { account: clients[1].account, place: verdict.ranks[1], own: true },
        { place: verdict.ranks[2] },
        { place: verdict.ranks[3] },
      ],
      used: { requests: 1 },
    });
    expect(said(clients[0], "end")[0].ranks).toEqual(verdict.ranks);
  });

  it("counts in used every message and every socket that closes from the start, refused or not", async () => {
    const { code, clients } = await table(2);
    clients[0].ws.send(JSON.stringify({ t: "start", bots: 1 }));
    await until(() => clients[0].ticks.length > 10, "the clock");
    for (const raw of ['{"t":"in","i":"01010101"}', '{"t":"in","i":"06060606"}', "not json", '{"t":"in","i":"","k":"100","h":"0123456789abcdef"}']) clients[0].ws.send(raw);
    clients[1].ws.close();
    await until(async () => (await calls("result", code)).length > 0, "the result", 30_000);
    expect((await calls("result", code))[0].body.used).toEqual({ requests: 1 + 4 + 1 });
  });
});

describe("inputs: stamped, paced, capped", () => {
  it("plays a message's codes one a tick, a window after the previous message's began at the soonest, and holds the last code between messages", async () => {
    const { clients } = await table(2);
    clients[0].ws.send(JSON.stringify({ t: "start", bots: 0 }));
    await until(() => clients[0].ticks.length > 5, "the clock");
    clients[0].ws.send('{"t":"in","i":"01010102"}');
    clients[0].ws.send('{"t":"in","i":"03030304"}');
    const mine = () => clients[0].ticks.map((t) => t.codes[0]);
    await until(() => mine().indexOf(3) > 0 && mine().length > mine().indexOf(3) + 8, "both windows played");
    const [one, three] = [mine().indexOf(1), mine().indexOf(3)];
    expect(three - one).toBeGreaterThanOrEqual(4);
    expect(mine().slice(one, one + 4)).toEqual([1, 1, 1, 2]);
    expect(mine().slice(one + 4, three).every((c) => c === 2)).toBe(true);
    expect(mine().slice(three, three + 8)).toEqual([3, 3, 3, 4, 4, 4, 4, 4]);
    expect(mine().slice(0, one).every((c) => c === 0)).toBe(true);
  });

  it("refuses a same-axis pair and every message no honest client writes: they play nothing", async () => {
    const { clients } = await table(2);
    clients[0].ws.send(JSON.stringify({ t: "start", bots: 0 }));
    await until(() => clients[0].ticks.length > 5, "the clock");
    for (const raw of ['{"t":"in","i":"06060606"}', '{"t":"in","i":"50505050"}', '{"t":"in", "i":"01010101"}', '{"i":"01010101","t":"in"}', '{"t":"in","i":"01010101","x":1}', '{"t":"in","i":"0101010"}']) clients[0].ws.send(raw);
    clients[0].ws.send('{"t":"in","i":"02020202"}');
    await until(() => clients[0].ticks.some((t) => t.codes[0] === 2) || clients.some(ended), "the honest message");
    expect(new Set(clients[0].ticks.map((t) => t.codes[0]))).toEqual(new Set([0, 2]));
  });

  it("closes a seat's socket on its message past the cap, and past the cap plays its code 0, never its last code", async () => {
    const { clients } = await table(2);
    clients[0].ws.send(JSON.stringify({ t: "start", bots: 0 }));
    await until(() => clients[0].ticks.length > 5, "the clock");
    clients[0].ws.send('{"t":"in","i":"04040404"}');
    for (let i = 1; i < ARENA_SEAT_MESSAGES; i++) clients[0].ws.send('{"t":"in","i":"","k":1,"h":"0000000000000000"}');
    await until(() => clients[1].ticks.some((t) => t.codes[0] === 4), "the last codes");
    const first = clients[1].ticks.findIndex((t) => t.codes[0] === 4);
    const lastFour = first + 3;
    await until(() => clients[1].ticks.length > lastFour + 8 || clients.some(ended), "ticks after them");
    expect(clients[1].ticks.slice(first, lastFour + 1).map((t) => t.codes[0])).toEqual([4, 4, 4, 4]);
    expect([clients[0].closed, clients[1].ticks.slice(lastFour + 1, lastFour + 8).every((t) => t.codes[0] === 0)]).toEqual([null, true]);
    clients[0].ws.send('{"t":"in","i":"","k":1,"h":"0000000000000000"}');
    await until(() => clients[0].closed !== null, "the close");
    expect(clients[0].closed).toBe(CLOSE_TOO_MANY);
    expect(clients[1].ticks.slice(lastFour + 1).every((t) => t.codes[0] === 0)).toBe(true);
  });

  it("lets one end message through past the cap after the round, and no second", async () => {
    const { clients } = await table(2);
    clients[0].ws.send(JSON.stringify({ t: "start", bots: 0 }));
    await until(() => clients[0].ticks.length > 5, "the clock");
    for (let i = 0; i < ARENA_SEAT_MESSAGES; i++) clients[1].ws.send('{"t":"in","i":"","k":1,"h":"0000000000000000"}');
    await until(() => said(clients[1], "over").length > 0, "the round's last tick", 30_000);
    clients[1].ws.send(`{"t":"in","i":"","k":${said(clients[1], "over")[0].n},"h":"0000000000000000"}`);
    await new Promise((done) => setTimeout(done, 5));
    expect(clients[1].closed).toBeNull();
    clients[1].ws.send('{"t":"in","i":"","k":1,"h":"0000000000000000"}');
    await until(() => clients[1].closed !== null, "the second message's close");
    expect(clients[1].closed).toBe(CLOSE_TOO_MANY);
    expect(ARENA_ROUND_OTHER_REQUESTS).toBe(30);
  });

  it("tells a client whose hash differs from the room's own arena that it is out of step, and lets it play on", async () => {
    const { clients } = await table(2);
    clients[0].ws.send(JSON.stringify({ t: "start", bots: 0 }));
    await until(() => clients[0].ticks.length > 120, "tick 100");
    clients[0].ws.send('{"t":"in","i":"","k":100,"h":"0000000000000000"}');
    await until(() => said(clients[0], "step").length > 0, "the notice");
    expect(said(clients[0], "step")).toEqual([{ t: "step", k: 100 }]);
    clients[0].ws.send('{"t":"in","i":"02020202"}');
    await until(() => clients[0].ticks.some((t) => t.codes[0] === 2) || clients.some(ended), "its next input played");
    expect(clients[0].closed).toBeNull();
  });
});

describe("seats, bots and the platform's answers", () => {
  it("hands a dropped seat to a bot from the next tick; the seat keeps its place, with own false since its robot stood", async () => {
    const { code, clients } = await table(3);
    clients[0].ws.send(JSON.stringify({ t: "start", bots: 0 }));
    await until(() => clients[0].ticks.length > 20, "the clock");
    clients[2].ws.close();
    await until(() => clients[0].ticks.some((t) => t.codes[2] === ARENA_BOT_TAKES + 1), "the takeover");
    const taken = clients[0].ticks.findIndex((t) => t.codes[2] === ARENA_BOT_TAKES + 1);
    await until(async () => (await calls("result", code)).length > 0, "the result", 30_000);
    const result = (await calls("result", code))[0].body;
    expect([taken > 20, result.ranks[2].account, result.ranks[2].own]).toEqual([true, clients[2].account, false]);
    expect(clients[0].ticks.slice(taken + 1).every((t) => t.codes[2] === 0)).toBe(true);
  });

  it("does what open answers: revoked and daily_hands close the seats named, daily_limit tells everyone, and the room waits", async () => {
    const { code, clients } = await table(3);
    await program("open", code, { answer: "revoked", seats: [clients[1].account] }, { answer: "daily_hands", seats: [clients[2].account] }, { answer: "daily_limit" });
    clients[0].ws.send(JSON.stringify({ t: "start", bots: 1 }));
    await until(() => clients[1].closed !== null, "the revoked seat closed");
    clients[0].ws.send(JSON.stringify({ t: "start", bots: 1 }));
    await until(() => clients[2].closed !== null, "the spent seat closed");
    clients[0].ws.send(JSON.stringify({ t: "start", bots: 1 }));
    await until(() => said(clients[0], "refused").length === 3, "three refusals");
    expect([clients[1].closed, clients[2].closed, said(clients[0], "refused").map((m) => m.reason), clients[0].ticks.length]).toEqual([CLOSE_SIGNED_OUT, CLOSE_DAILY_HANDS, ["revoked", "daily_hands", "daily_limit"], 0]);
    expect((await calls("open", code)).map((c) => c.body.seats.length)).toEqual([4, 3, 2]);
  });

  it("refuses a start that is not the host's, too few or too many seats, and joins while a round runs", async () => {
    const { code, clients } = await table(2);
    clients[1].ws.send(JSON.stringify({ t: "start", bots: 1 }));
    clients[0].ws.send(JSON.stringify({ t: "start", bots: 3 }));
    clients[0].ws.send(JSON.stringify({ t: "start", bots: -2 }));
    await new Promise((done) => setTimeout(done, 100));
    expect(await calls("open", code)).toEqual([]);
    clients[0].ws.send(JSON.stringify({ t: "start", bots: 0 }));
    await until(() => clients[0].ticks.length > 0, "the clock");
    expect((await admit(code, clients[0].account)).status).toBe(409);
  });
});

describe("the result: saved before it is sent, retried with the contract's floor", () => {
  it("keeps a result the platform did not take and tries again later, twice as long after each failure; drops it on a permanent answer", async () => {
    const { code, clients } = await table(2);
    await program("result", code, "fail");
    await played(code, clients, 0);
    const retry = async () => (await (await room(code).fetch("https://room/test/retry")).json()) as { saved: { tries: number; next: number; body: { round: string } } | null; alarm: number | null };
    await program("result", code, "fail", { answer: "bad_result" });
    const first = await retry();
    expect(first.saved!.tries).toBe(2);
    expect(first.saved!.next - Date.now()).toBeGreaterThan(55_000);
    expect(first.alarm).toBe(first.saved!.next);
    expect((await retry()).saved).toBeNull();
    const sent = (await calls("result", code)).map((c) => c.body.round);
    expect(new Set(sent).size).toBe(1);
    expect(sent.length).toBe(3);
  });
});

describe("a lost arena never voids an intact round", () => {
  it("two rooms in one isolate lose their arenas to one trap mid-round, step them again from their own logs, and end in the judge's verdict", async () => {
    const tables = [await table(2), await table(2)];
    for (const t of tables) t.clients[0].ws.send(JSON.stringify({ t: "start", bots: 2 }));
    await until(() => tables.every((t) => t.clients[0].ticks.length > 400), "both rounds under way");
    const trap = (await (await room(tables[0].code).fetch("https://room/test/trap")).json()) as { lost: boolean | null };
    expect(trap.lost).toBe(true);
    await until(async () => (await Promise.all(tables.map((t) => calls("result", t.code)))).every((c) => c.length === 1), "both results", 40_000);
    for (const t of tables) {
      const [result] = await calls("result", t.code);
      const verdict = JSON.parse(String(judgeArena(logOf(t.clients[0].ticks, 4), false))) as { ranks: number[] };
      expect(result.body.ranks.map((r: { place: number }) => r.place)).toEqual(verdict.ranks);
    }
  });
});
