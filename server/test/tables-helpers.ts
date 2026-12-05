// Players at online tables, in tests: join through the Worker (helpers.call),
// open the table's WebSocket through the Worker too, and read what the table
// sends. The table's clock is moved with `advance` (its `clockSkew`), and its
// alarm is run by hand.
import { env, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { handle } from "../src/index";
import type { CardTable } from "../src/tables/table";
import { Hand } from "../src/tables/rules";
import { call, freshIp, newAccount, NOW } from "./helpers";
import { wireControl, wireHttp, wireSocket } from "./wire";

export { NOW };

export interface Msg {
  t: string;
  [k: string]: any;
}

export const joinedTables = new Set<string>();

export class Player {
  ws: WebSocket | null = null;
  inbox: Msg[] = [];
  /** Every message ever received, for the "never sees another hand" check. */
  log: string[] = [];
  table = "";
  closedWith: number | null = null;

  constructor(
    readonly id: string,
    readonly key: string,
  ) {}

  static async make(opts: { aged?: boolean; coins?: number } = {}): Promise<Player> {
    const a = await newAccount(NOW);
    if (opts.aged) {
      const aged = { runs: 10, coins: opts.coins ?? 1000 };
      wireControl({ account: "aged", ...aged });
      // Old enough, with runs and coins, to stake at a table.
      await env.DB.prepare("UPDATE accounts SET created_at = 0, runs = ?, coins = ? WHERE id = ?").bind(aged.runs, aged.coins, a.id).run();
    }
    return new Player(a.id, a.key);
  }

  async join(path: string, body: unknown = {}): Promise<{ status: number; data: any }> {
    const res = await call("POST", path, { key: this.key, body, now: NOW });
    if (res.status === 200) {
      this.table = res.data.table;
      await this.connect(res.data.ticket);
    }
    return res;
  }

  async connect(ticket: string): Promise<void> {
    joinedTables.add(this.table);
    const ip = freshIp();
    const route = `GET /v1/tables/${this.table}/socket?ticket=${ticket}`;
    const req = new Request(`http://api.test/v1/tables/${this.table}/socket?ticket=${ticket}`, {
      headers: { upgrade: "websocket", "cf-connecting-ip": ip },
    });
    const res = await handle(req, env, NOW);
    if (res.status !== 101 || !res.webSocket) {
      const text = await res.text();
      wireHttp(route, { at: 0, ip }, { status: res.status, text });
      throw new Error(`socket: ${res.status} ${text}`);
    }
    const ws = res.webSocket;
    ws.accept();
    const wire = wireSocket(route, res.status);
    const send = ws.send.bind(ws);
    const close = ws.close.bind(ws);
    let closedHere = false;
    ws.send = (data) => {
      wire.up(data);
      send(data);
    };
    ws.close = (code, reason) => {
      closedHere = true;
      wire.close("client", code ?? 1005, reason ?? "");
      close(code, reason);
    };
    ws.addEventListener("message", (e) => {
      const text = String(e.data);
      wire.down(text);
      this.log.push(text);
      this.inbox.push(JSON.parse(text));
    });
    ws.addEventListener("close", (e) => {
      if (!closedHere) wire.close("server", e.code, e.reason);
      if (this.ws === ws) this.closedWith = e.code;
    });
    this.ws = ws;
    this.closedWith = null;
    await settle();
  }

  send(msg: unknown): void {
    if (this.closedWith !== null) throw new Error(`socket closed with ${this.closedWith}; last: ${JSON.stringify(this.inbox.slice(-3))}`);
    this.ws!.send(JSON.stringify(msg));
  }

  /** The latest state the table sent. */
  get state(): Msg {
    for (let i = this.inbox.length - 1; i >= 0; i--) if (this.inbox[i].t === "state") return this.inbox[i];
    throw new Error("no state yet");
  }

  /** Waits a little for messages in flight, then returns the latest state. */
  async latest(): Promise<Msg> {
    await settle();
    return this.state;
  }

  close(): void {
    this.ws?.close(1000, "bye");
    this.ws = null;
  }

  /** A simple legal move from what this player sees: lead the lowest card, else pass. */
  async act(): Promise<boolean> {
    const s = await this.latest();
    if (s.phase !== "playing" || !s.hand || s.hand.turn !== s.you) return false;
    if (s.hand.trick === null) {
      const mine = BigInt(s.hand.mine);
      const low = mine & -mine;
      this.send({ t: "play", cards: Number(low), ply: s.hand.ply });
    } else {
      this.send({ t: "pass", ply: s.hand.ply });
    }
    await settle();
    // A person takes a moment to move (and the socket limit counts per 10 s).
    await skew(this.table, 1_000);
    return true;
  }
}

/** Lets the table's messages arrive. */
export async function settle(ms = 30): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

export function stubOf(table: string): DurableObjectStub<CardTable> {
  return env.TABLES.get(env.TABLES.idFromName(table));
}

export async function stateWhere(p: Player, test: (s: Msg) => boolean, from = 0): Promise<Msg> {
  for (let i = 0; i < 400; i++) {
    for (let j = p.inbox.length - 1; j >= from; j--) {
      if (p.inbox[j].t === "state" && test(p.inbox[j])) return p.inbox[j];
    }
    await settle(25);
  }
  throw new Error(`no such state; last: ${JSON.stringify(p.inbox.slice(-2))}`);
}

export const withoutCounts = (state: unknown) => JSON.parse(JSON.stringify(state ?? null, (k, v) => (k === "writes" || k === "unbilled" || k === "alarmAt" ? undefined : v)));

export async function until(check: () => boolean | Promise<boolean>, what: string): Promise<void> {
  for (let i = 0; i < 500; i++) {
    if (await check()) return;
    await settle(10);
  }
  throw new Error(`waited in vain for ${what}`);
}

export async function deal(p: Player, msg: { t: "start" | "again" }): Promise<void> {
  const n = (await inside(p.table, (t) => t.state?.hands ?? 0)) + 1;
  p.send(msg);
  await until(async () => p.closedWith !== null || (await inside(p.table, (t) => t.state?.phase === "playing" && t.state.hand?.n === n)), `hand ${n} or a close`);
  await drained(p.table);
}

export async function drained(table: string): Promise<void> {
  await inside(table, (t) => (t as unknown as { queue: Promise<unknown> }).queue);
}

/** Moves the table's clock on by `ms`, without running its alarm. */
export async function skew(table: string, ms: number): Promise<void> {
  wireControl({ table, skew: ms });
  await runInDurableObject(stubOf(table), (t: CardTable) => {
    t.clockSkew += ms;
  });
}

/** Moves the table's clock on by `ms` and runs its alarm. */
export async function advance(table: string, ms: number): Promise<void> {
  wireControl({ table, skew: ms, alarm: true });
  const stub = stubOf(table);
  await runInDurableObject(stub, (t: CardTable) => {
    t.clockSkew += ms;
  });
  await runDurableObjectAlarm(stub);
  await settle();
}

/** The table's own state (every hand), for checks no player could make. */
export async function inside<R>(table: string, f: (t: CardTable) => R | Promise<R>): Promise<R> {
  return runInDurableObject(stubOf(table), f);
}

/** Plays the hand to its end: players move when it is their turn, bots when the clock says. */
export async function playOut(table: string, players: Player[], opts: { idle?: Player[] } = {}): Promise<Msg> {
  for (let guard = 0; guard < 600; guard++) {
    const s = await players[0].latest();
    if (s.phase === "results") return s;
    let moved = false;
    for (const p of players) {
      if (opts.idle?.includes(p)) continue;
      if (await p.act()) moved = true;
    }
    if (!moved) await advance(table, 1_000);
  }
  throw new Error("the hand did not end");
}

export async function coins(id: string): Promise<number> {
  const row = await env.DB.prepare("SELECT coins FROM accounts WHERE id = ?").bind(id).first<{ coins: number }>();
  return row!.coins;
}

const SEED_TRIES = 100_000;

/** Deals at this table from seeds without an outright win (which would end a hand at the deal), or with `outright` only from seeds with one (four seats, the default rules). */
export async function plainDeals(table: string, outright = false): Promise<void> {
  wireControl({ table, deals: outright ? "outright" : "plain" });
  await inside(table, (t) => {
    // Bot moves come on the table's clock, not the real one.
    t.later = (ms: number, f: () => void) => {
      t.clockSkew += ms;
      setTimeout(f, 0);
    };
    let next = 1000n;
    t.makeSeed = () => {
      for (let tried = 0; tried < SEED_TRIES; tried++) {
        const seed = next++;
        const h = new Hand(seed, -1);
        const over = h.view().over;
        h.free();
        if (over === outright) return seed;
      }
      throw new Error(`plainDeals: none of ${SEED_TRIES} seeds deals ${outright ? "an" : "no"} outright win`);
    };
  });
}

/** Sends a message and returns the refusal, or null; then moves the table's clock on by `skew` (a person's pace). */
export async function refusal(p: Player, msg: unknown, opts: { skew?: number } = {}): Promise<string | null> {
  const from = p.inbox.length;
  p.send(msg);
  await settle();
  const skewBy = opts.skew ?? 2_500;
  if (skewBy > 0) await skew(p.table, skewBy);
  return p.inbox.slice(from).find((m) => m.t === "refused")?.reason ?? null;
}

/**
 * A private practice room: the host and `guests` more people (seats 0, 1...),
 * bots in the rest, deals without an outright win, and the table's clock
 * held at the start of a 10-second socket window (it moves only by skew).
 */
export async function privateRoom(guests = 1): Promise<Player[]> {
  const host = await Player.make();
  await host.join("/v1/tables/rooms", { room: "beginner" });
  await plainDeals(host.table);
  wireControl({ table: host.table, stakes: "off", clock: "held at the next 10 s, +1 ms" });
  await inside(host.table, (t: any) => {
    t.env = { ...t.env, TABLE_STAKES: "off" };
    const base = Math.ceil(t.now() / 10_000) * 10_000 + 1 - t.clockSkew;
    t.now = () => base + t.clockSkew;
  });
  const players = [host];
  for (let i = 0; i < guests; i++) {
    const p = await Player.make();
    await p.join(`/v1/tables/rooms/${host.state.code}`);
    players.push(p);
  }
  return players;
}
