import { DurableObject } from "cloudflare:workers";
import { ARENA_REPLAY_MOST, ArenaRound, guarded } from "../../../server/src/core";
import {
  ARENA_BOT_TAKES,
  ARENA_HASH_EVERY,
  ARENA_ROUND_TICKS,
  ARENA_SEAT_MESSAGES,
  ARENA_SEATS,
  ARENA_SEND_WINDOW,
  ARENA_TICK_MS,
  CLOSE_DAILY_HANDS,
  CLOSE_REPLACED,
  CLOSE_SIGNED_OUT,
  CLOSE_TOO_LARGE,
  CLOSE_TOO_MANY,
  DAY_MS,
} from "../../../server/src/gen/proto";
import { readInput, tickJson } from "./wire";

export interface Env {
  ROOMS: DurableObjectNamespace;
  PLATFORM: Fetcher;
  TICK_MS?: string;
  TEST_HOOKS?: string;
}

/** The most the room waits for `open`'s answer. With the countdown and a round's 120 s, the last tick comes at most 127 s after the room sent `open`: inside the 130 s the platform holds and its midnight guard allows. */
export const OPEN_MS = 4_000;
/** How long the room counts down after `open` answers `ok`, before tick 0, in ticks: 3 s. */
export const COUNTDOWN_TICKS = 60;
/** How long the room waits after the round's end for each seat's end message before it reports the result, in ticks: 2 s. */
export const END_WAIT_TICKS = 40;
/** The least the countdown and that wait last, whatever the tick. */
export const WAIT_LEAST_MS = 500;
export const TICKET_MS = 60_000;
/** The most tickets that wait at once; an account holds one. */
export const TICKETS_MOST = 8;
export const REPORT_EVERY_MS = 20 * 60_000;
export const RETRY_FLOOR_MS = 30_000;
export const RETRY_MOST_MS = 6 * 60 * 60_000;
export const RETRY_FOR_MS = 7 * DAY_MS;
/** The most results a room keeps unsent: with that many it starts no round. */
export const UNSENT_MOST = 2;
/** The most messages a sitting may send between two rounds: only a start means anything there. */
export const WAITING_MESSAGES = 10;
const PERMANENT = ["unknown_round", "too_old", "bad_result", "bad_request"];
const CALL_MS = 10_000;
const BOT_LEVEL = 1;
const ROOM = /^[A-Za-z0-9_-]{1,40}$/;
const ACCOUNT = /^[A-Za-z0-9_-]{22}$/;

interface Room {
  code: string;
  host: string;
}

interface Ticket {
  account: string;
  name: string;
  keyHash: string;
  ipKey: string;
  exp: number;
}

interface Meta {
  account: string;
  name: string;
  keyHash: string;
  ipKey: string;
  seat: number;
  cost: number;
  waited: number;
  gone?: boolean;
}

interface Seat {
  account: string | null;
  sent: number;
  next: number;
  codes: Int8Array;
  held: number;
  take: boolean;
  bot: boolean;
  capped: boolean;
  ended: boolean;
}

interface Play {
  key: string;
  layout: (string | null)[];
  seats: Seat[];
  round: ArenaRound;
  log: Uint32Array;
  ticks: number;
  start: number;
  openedAt: number;
  hashes: Map<number, string>;
  over: boolean;
  broken: boolean;
  made: number;
}

interface Saved {
  body: Record<string, unknown>;
  openedAt: number;
  tries: number;
  next: number;
}

const randomKey = (bytes: number) => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/**
 * A bomb arena room (docs/game-services.md, docs/adr/0011): seats by
 * ticket, the host and the code, the countdown, the clock, stamped inputs,
 * each seat's cap and pace, the log in memory and the reference arena it
 * steps a tick at a time. Asleep (no timer) in the waiting room and on the
 * results; a round runs on a timer in memory, so an eviction voids it. It
 * reaches the platform only through `PLATFORM`, with the contract's calls.
 */
export class ArenaRoom extends DurableObject<Env> {
  play: Play | null = null;
  opening = false;
  used = 0;
  skew = 0;
  reports: Promise<void> = Promise.resolve();

  private tickMs(): number {
    const ms = Number(this.env.TICK_MS);
    return Number.isInteger(ms) && ms >= 1 && ms <= ARENA_TICK_MS ? ms : ARENA_TICK_MS;
  }

  private now(): number {
    return Date.now() + this.skew;
  }

  private metas(): { ws: WebSocket; meta: Meta }[] {
    return this.ctx
      .getWebSockets()
      .filter((ws) => ws.readyState === WebSocket.OPEN)
      .map((ws) => ({ ws, meta: ws.deserializeAttachment() as Meta }))
      .filter((x) => x.meta)
      .sort((a, b) => a.meta.seat - b.meta.seat);
  }

  private async call(path: string, body: unknown, ms = CALL_MS): Promise<Record<string, unknown> | null> {
    const cut = new AbortController();
    const timer = setTimeout(() => cut.abort(), ms);
    try {
      const res = await this.env.PLATFORM.fetch(`https://platform/${path}`, { method: "POST", body: JSON.stringify(body), signal: cut.signal });
      return (await res.json()) as Record<string, unknown>;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private say(message: unknown, to = this.metas().map((x) => x.ws)): void {
    const text = JSON.stringify(message);
    for (const ws of to) {
      try {
        ws.send(text);
      } catch {}
    }
  }

  private state(room: Room, seated = this.metas()): void {
    const seats = seated.map((x) => ({ seat: x.meta.seat, name: x.meta.name }));
    for (const { ws, meta } of seated) this.say({ t: "room", code: room.code, host: room.host === meta.account, you: meta.seat, seats, playing: this.play !== null }, [ws]);
  }

  private settle(): Promise<void> {
    return (this.reports = this.reports.catch(() => {}).then(() => this.report()));
  }

  private async report(): Promise<void> {
    const room = await this.ctx.storage.get<Room>("room");
    if (!room) return this.schedule();
    const seated = this.metas();
    const accounts = seated.map((x) => x.meta.account);
    const host = accounts.includes(room.host) ? room.host : (accounts[0] ?? null);
    if (host !== null && host !== room.host) await this.ctx.storage.put("room", { ...room, host });
    const closed = accounts.length === 0 && !this.play && !this.opening;
    const answer = await this.call("seats", { room: room.code, accounts, host, closed });
    if (closed && this.metas().length === 0) await this.ctx.storage.delete(["room", "tickets", "reported"]);
    else await this.ctx.storage.put("reported", this.now() - (answer?.answer === "ok" ? 0 : REPORT_EVERY_MS - RETRY_FLOOR_MS));
    await this.schedule();
    this.state({ ...room, host: host ?? room.host }, seated);
  }

  private async schedule(): Promise<void> {
    const due = [...(await this.ctx.storage.list<Saved>({ prefix: "result:" })).values()].map((saved) => saved.next);
    const reported = await this.ctx.storage.get<number>("reported");
    const tickets = Object.values((await this.ctx.storage.get<Record<string, Ticket>>("tickets")) ?? {});
    if (this.metas().length === 0) due.push(...tickets.map((t) => t.exp).sort((a, b) => b - a).slice(0, 1));
    else if (reported !== undefined) due.push(reported + REPORT_EVERY_MS);
    if (due.length) await this.ctx.storage.setAlarm(Math.min(...due) - this.skew);
    else await this.ctx.storage.deleteAlarm();
  }

  async fetch(req: Request): Promise<Response> {
    this.used += 1;
    const url = new URL(req.url);
    if (url.pathname === "/admit" && req.method === "POST") return this.admit((await req.json().catch(() => null)) as Record<string, unknown> | null);
    if (url.pathname === "/socket") return this.socket(req, url.searchParams.get("ticket") ?? "");
    if (url.pathname === "/test" && this.env.TEST_HOOKS === "1") return this.hook(url.searchParams);
    return Response.json({ error: "not_found" }, { status: 404 });
  }

  private async hook(q: URLSearchParams): Promise<Response> {
    this.skew += Number(q.get("add") ?? 0);
    if (q.has("trap")) {
      try {
        guarded(() => {
          throw new WebAssembly.RuntimeError("a trap for the test");
        });
      } catch {}
    }
    const lost = this.play?.round.lost ?? null;
    if (q.has("alarm")) await this.alarm();
    const alarm = await this.ctx.storage.getAlarm();
    const saved = [...(await this.ctx.storage.list<Saved>({ prefix: "result:" })).values()];
    return Response.json({ lost, made: this.play?.made ?? null, room: (await this.ctx.storage.get<Room>("room")) ?? null, saved, alarm: alarm === null ? null : alarm + this.skew, now: this.now() });
  }

  private async admit(a: Record<string, unknown> | null): Promise<Response> {
    const text = (x: unknown, shape: RegExp) => typeof x === "string" && shape.test(x);
    if (!a || !text(a.account, ACCOUNT) || !text(a.keyHash, /^[0-9a-f]{64}$/) || !text(a.ipKey, /^[0-9a-f]{32}$/) || !text(a.code, ROOM) || typeof a.name !== "string" || a.name.length > 24) {
      return Response.json({ error: "bad_request" }, { status: 400 });
    }
    const room = await this.ctx.storage.get<Room>("room");
    if (!room && a.create !== true) return Response.json({ error: "unknown_room" }, { status: 404 });
    if (room && a.create === true) return Response.json({ error: "room_exists" }, { status: 409 });
    if (this.play || this.opening) return Response.json({ error: "playing" }, { status: 409 });
    const seated = this.metas().map((x) => x.meta.account);
    if (!seated.includes(a.account as string) && seated.length >= ARENA_SEATS) return Response.json({ error: "room_full" }, { status: 409 });
    const waiting = Object.entries((await this.ctx.storage.get<Record<string, Ticket>>("tickets")) ?? {}).filter(([, t]) => t.exp > this.now() && t.account !== a.account);
    if (waiting.length >= TICKETS_MOST) return Response.json({ error: "busy" }, { status: 429 });
    if (!room) await this.ctx.storage.put("room", { code: a.code, host: a.account } as Room);
    const ticket = randomKey(18);
    await this.ctx.storage.put("tickets", Object.fromEntries([...waiting, [ticket, { account: a.account, name: a.name, keyHash: a.keyHash, ipKey: a.ipKey, exp: this.now() + TICKET_MS }]]));
    await this.schedule();
    return Response.json({ ticket });
  }

  private async socket(req: Request, ticket: string): Promise<Response> {
    if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") return Response.json({ error: "expected_websocket" }, { status: 426 });
    const tickets = (await this.ctx.storage.get<Record<string, Ticket>>("tickets")) ?? {};
    const t = Object.hasOwn(tickets, ticket) ? tickets[ticket] : null;
    if (!t || t.exp < this.now()) return Response.json({ error: "bad_ticket" }, { status: 403 });
    delete tickets[ticket];
    await this.ctx.storage.put("tickets", tickets);
    const checked = await this.call("revoked", { key: t.keyHash });
    if (!checked || checked.answer !== "ok") return Response.json({ error: "busy" }, { status: 503 });
    if (checked.revoked !== false) return Response.json({ error: "key_revoked" }, { status: 401 });
    if (this.play || this.opening) return Response.json({ error: "playing" }, { status: 409 });
    if (!(await this.ctx.storage.get<Room>("room"))) return Response.json({ error: "unknown_room" }, { status: 404 });
    const seated = this.metas();
    const old = seated.filter((x) => x.meta.account === t.account);
    const taken = new Set(seated.filter((x) => x.meta.account !== t.account).map((x) => x.meta.seat));
    const seat = old[0]?.meta.seat ?? [0, 1, 2, 3].find((s) => !taken.has(s));
    if (seat === undefined) return Response.json({ error: "room_full" }, { status: 409 });
    for (const x of old) x.ws.close(CLOSE_REPLACED, "replaced");
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server, [t.account]);
    server.serializeAttachment({ account: t.account, name: t.name, keyHash: t.keyHash, ipKey: t.ipKey, seat, cost: 2, waited: 0 } satisfies Meta);
    await this.settle();
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    this.used += 1;
    const meta = ws.deserializeAttachment() as Meta | null;
    if (!meta || ws.readyState !== WebSocket.OPEN) return;
    if (typeof raw !== "string" || raw.length > 200) return this.shut(ws, CLOSE_TOO_LARGE, "message too large");
    const p = this.play;
    const s = p ? p.layout.indexOf(meta.account) : -1;
    if (p && s >= 0) return this.input(ws, p, p.seats[s], raw);
    ws.serializeAttachment({ ...meta, cost: meta.cost + 1, waited: meta.waited + 1 } satisfies Meta);
    if (meta.waited >= WAITING_MESSAGES) return this.shut(ws, CLOSE_TOO_MANY, "too many messages");
    if (!p && !this.opening) return this.command(meta, raw);
  }

  private close(ws: WebSocket, code: number, reason: string): void {
    ws.serializeAttachment({ ...(ws.deserializeAttachment() as Meta), gone: true } satisfies Meta);
    ws.close(code, reason);
  }

  private shut(ws: WebSocket, code: number, reason: string): Promise<void> {
    this.close(ws, code, reason);
    return this.left(ws);
  }

  private async left(ws: WebSocket): Promise<void> {
    const meta = ws.deserializeAttachment() as Meta | null;
    if (!meta) return;
    const p = this.play;
    const s = p ? p.layout.indexOf(meta.account) : -1;
    const again = this.ctx.getWebSockets(meta.account).some((w) => w !== ws && w.readyState === WebSocket.OPEN);
    if (p && s >= 0 && !again && !p.over && !p.seats[s].capped && !p.seats[s].bot) p.seats[s].take = true;
    await this.settle();
  }

  private input(ws: WebSocket, p: Play, seat: Seat, raw: string): Promise<void> | void {
    const input = readInput(raw);
    if (p.over && !seat.ended && input && !input.codes && input.hash) {
      seat.ended = true;
      this.compare(ws, p, input.hash);
      return;
    }
    seat.sent += 1;
    if (seat.sent > ARENA_SEAT_MESSAGES) {
      seat.capped = true;
      return this.shut(ws, CLOSE_TOO_MANY, "too many messages");
    }
    if (seat.sent === ARENA_SEAT_MESSAGES) seat.capped = true;
    if (!input || p.over) return;
    if (input.codes) {
      const start = Math.max(p.ticks, seat.next);
      seat.next = start + ARENA_SEND_WINDOW;
      input.codes.forEach((code, k) => {
        if (start + k < ARENA_ROUND_TICKS) seat.codes[start + k] = code;
      });
    }
    if (input.hash) this.compare(ws, p, input.hash);
  }

  private compare(ws: WebSocket, p: Play, hash: { tick: number; hash: string }): void {
    const ours = p.hashes.get(hash.tick);
    if (ours !== undefined && ours !== hash.hash) this.say({ t: "step", k: hash.tick }, [ws]);
  }

  private async command(meta: Meta, raw: string): Promise<void> {
    let m: Record<string, unknown> | null = null;
    try {
      m = JSON.parse(raw) as Record<string, unknown>;
    } catch {}
    const room = await this.ctx.storage.get<Room>("room");
    if (!m || m.t !== "start" || !room || room.host !== meta.account || !Number.isInteger(m.bots) || (m.bots as number) < 0 || (m.bots as number) > ARENA_SEATS) return;
    const people = this.metas();
    const layout = [...people.map((x) => x.meta.account), ...Array.from({ length: m.bots as number }, () => null)];
    if (layout.length < 2 || layout.length > ARENA_SEATS) return;
    if ((await this.ctx.storage.list({ prefix: "result:", limit: UNSENT_MOST })).size >= UNSENT_MOST) return this.say({ t: "refused", reason: "busy" });
    this.opening = true;
    this.used = people.reduce((n, x) => n + x.meta.cost, 0);
    const key = randomKey(16);
    const at = Date.now();
    const body = { room: room.code, round: key, seats: [...people.map((x) => ({ account: x.meta.account, key: x.meta.keyHash, address: x.meta.ipKey })), ...layout.slice(people.length)] };
    const open = () => this.call("open", body, at + OPEN_MS - Date.now());
    const answer = (await open()) ?? (Date.now() - at < OPEN_MS / 2 ? await open() : null);
    this.opening = false;
    if (answer?.answer === "ok") return this.begin(key, layout, at + this.skew);
    const close = answer?.answer === "revoked" ? CLOSE_SIGNED_OUT : answer?.answer === "daily_hands" ? CLOSE_DAILY_HANDS : 0;
    const named = Array.isArray(answer?.seats) ? (answer.seats as string[]) : [];
    for (const x of people) if (close && named.includes(x.meta.account) && x.ws.readyState === WebSocket.OPEN) this.close(x.ws, close, String(answer?.answer));
    this.say({ t: "refused", reason: answer?.answer ?? "busy" });
    if (close || this.metas().length === 0) await this.settle();
  }

  private begin(key: string, layout: (string | null)[], openedAt: number): Promise<void> | void {
    const here = this.metas();
    const sits = (account: string | null) => here.some((x) => x.meta.account === account);
    if (!layout.some(sits)) return this.settle();
    for (const x of here) x.ws.serializeAttachment({ ...x.meta, cost: 0, waited: 0 } satisfies Meta);
    const seat = (account: string | null): Seat => ({ account, sent: 0, next: 0, codes: new Int8Array(ARENA_ROUND_TICKS).fill(-1), held: 0, take: account !== null && !sits(account), bot: account === null, capped: false, ended: account === null });
    const p: Play = { key, layout, seats: layout.map(seat), round: new ArenaRound(layout.length), log: new Uint32Array(2 * ARENA_ROUND_TICKS), ticks: 0, start: 0, openedAt, hashes: new Map(), over: false, broken: false, made: 1 };
    this.play = p;
    const ms = Math.max(COUNTDOWN_TICKS * this.tickMs(), WAIT_LEAST_MS);
    this.say({ t: "count", ms, players: layout.length });
    setTimeout(() => {
      p.start = Date.now();
      this.tick(p);
    }, ms);
  }

  private codeAt(seat: Seat, n: number): number {
    if (seat.account === null) return n === 0 ? ARENA_BOT_TAKES + BOT_LEVEL : 0;
    if (seat.take) {
      seat.take = false;
      seat.bot = true;
      return ARENA_BOT_TAKES + BOT_LEVEL;
    }
    if (seat.bot) return 0;
    const code = seat.codes[n];
    if (code >= 0) seat.held = code;
    else if (seat.capped) seat.held = 0;
    return seat.held;
  }

  private tick(p: Play): void {
    if (this.play !== p || p.over) return;
    const n = p.ticks;
    const codes = p.seats.map((seat) => this.codeAt(seat, n));
    while (codes.length < ARENA_SEATS) codes.push(0);
    const random = crypto.getRandomValues(new Uint32Array(1))[0];
    p.log[2 * n] = codes.reduceRight((bits, code) => (bits << 6) | code, 0);
    p.log[2 * n + 1] = random;
    p.ticks = n + 1;
    const packet = tickJson({ n, codes, random });
    for (const { ws } of this.metas()) {
      try {
        ws.send(packet);
      } catch {}
    }
    const over = this.stepArena(p)?.over === true;
    if (over || p.broken || p.ticks >= ARENA_ROUND_TICKS) {
      p.over = true;
      if (over) this.say({ t: "over", n: p.ticks });
      setTimeout(() => void this.finish(p), Math.max(END_WAIT_TICKS * this.tickMs(), WAIT_LEAST_MS));
      return;
    }
    setTimeout(() => this.tick(p), Math.max(0, p.start + p.ticks * this.tickMs() - Date.now()));
  }

  private stepArena(p: Play): ReturnType<ArenaRound["state"]> | null {
    try {
      if (p.round.lost) {
        p.round = new ArenaRound(p.layout.length);
        p.made += 1;
      }
      p.round.replay(p.log, p.ticks);
      const state = p.round.state();
      if (state.tick % ARENA_HASH_EVERY === 0 || state.over) p.hashes.set(state.tick, state.hash);
      return state;
    } catch (e) {
      if (!p.round.lost) p.broken = true;
      console.error("the room's arena failed", e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  private async finish(p: Play): Promise<void> {
    if (this.play !== p) return;
    let state = null;
    for (let tries = 0; !p.broken && tries <= ARENA_ROUND_TICKS / ARENA_REPLAY_MOST + 2; tries++) {
      state = this.stepArena(p);
      if (state?.over) break;
      await new Promise((done) => setTimeout(done, 0));
    }
    this.play = null;
    try {
      p.round.free();
    } catch {}
    const room = await this.ctx.storage.get<Room>("room");
    if (!state?.over || !room) this.say({ t: "void" });
    else {
      const ranks = p.layout.map((account, s) => (account === null ? { place: state.ranks[s] } : { account, place: state.ranks[s], own: ((state.bots >> s) & 1) === 0 }));
      this.say({ t: "end", ranks: state.ranks.slice(0, p.layout.length) });
      const name = `result:${p.key}`;
      await this.ctx.storage.put(name, { body: { room: room.code, round: p.key, ranks, used: { requests: this.used } }, openedAt: p.openedAt, tries: 0, next: this.now() + RETRY_FLOOR_MS } satisfies Saved);
      await this.schedule();
      await this.send((n) => n === name);
      await this.schedule();
    }
    if (room && this.metas().length > 0) this.state(room);
    else await this.settle();
  }

  private async send(which: (name: string, saved: Saved) => boolean): Promise<void> {
    for (const [name, saved] of await this.ctx.storage.list<Saved>({ prefix: "result:" })) {
      if (!which(name, saved)) continue;
      const answer = await this.call("result", saved.body);
      const next = this.now() + Math.min(RETRY_FLOOR_MS * 2 ** saved.tries, RETRY_MOST_MS);
      const dropped = PERMANENT.includes(String(answer?.answer)) ? String(answer?.answer) : next > saved.openedAt + RETRY_FOR_MS ? "no answer in 7 days" : null;
      if (dropped) console.error("a round's result is dropped for good:", dropped);
      if (dropped || answer?.answer === "ok") await this.ctx.storage.delete(name);
      else await this.ctx.storage.put(name, { ...saved, tries: saved.tries + 1, next } satisfies Saved);
    }
  }

  async alarm(): Promise<void> {
    this.used += 1;
    const now = this.now();
    await this.send((_, saved) => saved.next <= now);
    const reported = await this.ctx.storage.get<number>("reported");
    const tickets = Object.values((await this.ctx.storage.get<Record<string, Ticket>>("tickets")) ?? {});
    const due = this.metas().length > 0 ? reported !== undefined && reported + REPORT_EVERY_MS <= now : !this.play && !this.opening && tickets.every((t) => t.exp <= now);
    if (due) await this.settle();
    else await this.schedule();
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    this.used += 1;
    if (!(ws.deserializeAttachment() as Meta | null)?.gone) await this.left(ws);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    return this.webSocketClose(ws);
  }
}
