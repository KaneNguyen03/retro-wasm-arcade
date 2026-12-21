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

/** How long the room counts down after `open` answers `ok`, before tick 0, in ticks: 3 s, so the round ends within 123 s of the `ok`, inside the 130 s the platform holds and its midnight guard allows. */
export const COUNTDOWN_TICKS = 60;
/** How long the room waits after the round's end for each seat's end message before it reports the result, in ticks: 2 s. */
export const END_WAIT_TICKS = 40;
export const TICKET_MS = 60_000;
export const REPORT_EVERY_MS = 20 * 60_000;
export const RETRY_FLOOR_MS = 30_000;
export const RETRY_MOST_MS = 6 * 60 * 60_000;
export const RETRY_FOR_MS = 7 * DAY_MS;
/** The most messages a socket may send in a minute while no round runs: only a start means anything there. */
export const WAITING_MESSAGES_MINUTE = 30;
const CALL_MS = 10_000;
const BOT_LEVEL = 1;
const ROOM = /^[A-Za-z0-9_-]{1,40}$/;
const ACCOUNT = /^[A-Za-z0-9_-]{22}$/;

interface Meta {
  account: string;
  name: string;
  keyHash: string;
  ipKey: string;
  seat: number;
  quiet?: [number, number];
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
  timer: ReturnType<typeof setTimeout> | null;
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

  private tickMs(): number {
    const ms = Number(this.env.TICK_MS);
    return Number.isInteger(ms) && ms >= 1 && ms <= ARENA_TICK_MS ? ms : ARENA_TICK_MS;
  }

  private metas(): { ws: WebSocket; meta: Meta }[] {
    return this.ctx
      .getWebSockets()
      .filter((ws) => ws.readyState === WebSocket.OPEN)
      .map((ws) => ({ ws, meta: ws.deserializeAttachment() as Meta }))
      .filter((x) => x.meta)
      .sort((a, b) => a.meta.seat - b.meta.seat);
  }

  private async call(path: string, body: unknown): Promise<Record<string, unknown> | null> {
    try {
      const late = new Promise<null>((done) => setTimeout(() => done(null), CALL_MS));
      const res = await Promise.race([this.env.PLATFORM.fetch(`https://platform/${path}`, { method: "POST", body: JSON.stringify(body) }), late]);
      return res ? ((await res.json()) as Record<string, unknown>) : null;
    } catch {
      return null;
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

  private async state(): Promise<void> {
    const room = await this.ctx.storage.get<{ code: string; host: string }>("room");
    const seated = this.metas();
    for (const { ws, meta } of seated) {
      this.say({ t: "room", code: room?.code ?? "", host: room?.host === meta.account, you: meta.seat, seats: seated.map((x) => ({ seat: x.meta.seat, name: x.meta.name })), playing: this.play !== null }, [ws]);
    }
  }

  private async report(closed = false): Promise<void> {
    const room = await this.ctx.storage.get<{ code: string; host: string }>("room");
    if (!room) return;
    await this.call("seats", { room: room.code, accounts: this.metas().map((x) => x.meta.account), host: room.host, closed });
    await this.ctx.storage.put("reported", Date.now());
    await this.schedule();
  }

  private async schedule(): Promise<void> {
    const saved = await this.ctx.storage.get<Saved>("result");
    const reported = await this.ctx.storage.get<number>("reported");
    const due = [saved?.next, this.metas().length > 0 && reported !== undefined ? reported + REPORT_EVERY_MS : undefined].filter((t): t is number => t !== undefined);
    if (due.length) await this.ctx.storage.setAlarm(Math.min(...due));
    else await this.ctx.storage.deleteAlarm();
  }

  async fetch(req: Request): Promise<Response> {
    this.used += 1;
    const url = new URL(req.url);
    if (url.pathname === "/admit" && req.method === "POST") return this.admit((await req.json().catch(() => null)) as Record<string, unknown> | null);
    if (url.pathname === "/socket") return this.socket(req, url.searchParams.get("ticket") ?? "");
    if (this.env.TEST_HOOKS === "1" && url.pathname === "/test/retry") {
      await this.send();
      return Response.json({ saved: (await this.ctx.storage.get<Saved>("result")) ?? null, alarm: await this.ctx.storage.getAlarm() });
    }
    if (this.env.TEST_HOOKS === "1" && url.pathname === "/test/trap") {
      try {
        guarded(() => {
          throw new WebAssembly.RuntimeError("a trap for the test");
        });
      } catch {}
      return Response.json({ lost: this.play?.round.lost ?? null });
    }
    return Response.json({ error: "not_found" }, { status: 404 });
  }

  private async admit(a: Record<string, unknown> | null): Promise<Response> {
    const text = (x: unknown, shape: RegExp) => typeof x === "string" && shape.test(x);
    if (!a || !text(a.account, ACCOUNT) || !text(a.keyHash, /^[0-9a-f]{64}$/) || !text(a.ipKey, /^[0-9a-f]{32}$/) || !text(a.code, ROOM) || typeof a.name !== "string" || a.name.length > 24) {
      return Response.json({ error: "bad_request" }, { status: 400 });
    }
    const room = await this.ctx.storage.get<{ code: string; host: string }>("room");
    if (!room && a.create !== true) return Response.json({ error: "unknown_room" }, { status: 404 });
    if (room && a.create === true) return Response.json({ error: "room_exists" }, { status: 409 });
    if (this.play || this.opening) return Response.json({ error: "playing" }, { status: 409 });
    const seated = this.metas().map((x) => x.meta.account);
    if (!seated.includes(a.account as string) && seated.length >= ARENA_SEATS) return Response.json({ error: "room_full" }, { status: 409 });
    if (!room) await this.ctx.storage.put("room", { code: a.code, host: a.account });
    const tickets = Object.fromEntries(Object.entries((await this.ctx.storage.get<Record<string, Meta & { exp: number }>>("tickets")) ?? {}).filter(([, t]) => t.exp > Date.now()));
    const ticket = randomKey(18);
    tickets[ticket] = { account: a.account as string, name: a.name, keyHash: a.keyHash as string, ipKey: a.ipKey as string, seat: -1, exp: Date.now() + TICKET_MS };
    await this.ctx.storage.put("tickets", tickets);
    return Response.json({ ticket });
  }

  private async socket(req: Request, ticket: string): Promise<Response> {
    if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") return Response.json({ error: "expected_websocket" }, { status: 426 });
    const tickets = (await this.ctx.storage.get<Record<string, Meta & { exp: number }>>("tickets")) ?? {};
    const t = tickets[ticket];
    if (!t || t.exp < Date.now()) return Response.json({ error: "bad_ticket" }, { status: 403 });
    delete tickets[ticket];
    await this.ctx.storage.put("tickets", tickets);
    const checked = await this.call("revoked", { key: t.keyHash });
    if (!checked || checked.answer !== "ok") return Response.json({ error: "busy" }, { status: 503 });
    if (checked.revoked !== false) return Response.json({ error: "key_revoked" }, { status: 401 });
    if (this.play || this.opening) return Response.json({ error: "playing" }, { status: 409 });
    const seated = this.metas();
    const old = seated.filter((x) => x.meta.account === t.account);
    const taken = new Set(seated.filter((x) => x.meta.account !== t.account).map((x) => x.meta.seat));
    const seat = old[0]?.meta.seat ?? [0, 1, 2, 3].find((s) => !taken.has(s));
    if (seat === undefined) return Response.json({ error: "room_full" }, { status: 409 });
    for (const x of old) x.ws.close(CLOSE_REPLACED, "replaced");
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server, [t.account]);
    server.serializeAttachment({ account: t.account, name: t.name, keyHash: t.keyHash, ipKey: t.ipKey, seat } satisfies Meta);
    await this.report();
    await this.state();
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    this.used += 1;
    const meta = ws.deserializeAttachment() as Meta | null;
    if (!meta) return;
    if (typeof raw !== "string" || raw.length > 200) return ws.close(CLOSE_TOO_LARGE, "message too large");
    const p = this.play;
    const s = p ? p.layout.indexOf(meta.account) : -1;
    if (p && s >= 0) return this.input(ws, p, p.seats[s], raw);
    const minute = Math.floor(Date.now() / 60_000);
    const quiet: [number, number] = meta.quiet?.[0] === minute ? [minute, meta.quiet[1] + 1] : [minute, 1];
    ws.serializeAttachment({ ...meta, quiet } satisfies Meta);
    if (quiet[1] > WAITING_MESSAGES_MINUTE) return ws.close(CLOSE_TOO_MANY, "too many messages");
    if (!p && !this.opening) return this.command(meta, raw);
  }

  private input(ws: WebSocket, p: Play, seat: Seat, raw: string): void {
    const input = readInput(raw);
    if (p.over && !seat.ended && input && !input.codes && input.hash) {
      seat.ended = true;
      this.compare(ws, p, input.hash);
      return;
    }
    seat.sent += 1;
    if (seat.sent > ARENA_SEAT_MESSAGES) {
      seat.capped = true;
      return ws.close(CLOSE_TOO_MANY, "too many messages");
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
    const room = await this.ctx.storage.get<{ code: string; host: string }>("room");
    if (!m || m.t !== "start" || !room || room.host !== meta.account || !Number.isInteger(m.bots) || (m.bots as number) < 0) return;
    const people = this.metas();
    const layout = [...people.map((x) => x.meta.account), ...Array.from({ length: m.bots as number }, () => null)];
    if (layout.length < 2 || layout.length > ARENA_SEATS) return;
    this.opening = true;
    this.used = 1;
    const key = randomKey(16);
    const openedAt = Date.now();
    const answer = await this.call("open", { room: room.code, round: key, seats: [...people.map((x) => ({ account: x.meta.account, key: x.meta.keyHash, address: x.meta.ipKey })), ...layout.slice(people.length)] });
    this.opening = false;
    if (answer?.answer === "ok") return this.begin(key, layout, openedAt);
    const close = answer?.answer === "revoked" ? CLOSE_SIGNED_OUT : answer?.answer === "daily_hands" ? CLOSE_DAILY_HANDS : 0;
    const named = Array.isArray(answer?.seats) ? (answer.seats as string[]) : [];
    for (const x of people) if (close && named.includes(x.meta.account)) x.ws.close(close, String(answer?.answer));
    this.say({ t: "refused", reason: answer?.answer ?? "busy" });
  }

  private begin(key: string, layout: (string | null)[], openedAt: number): void {
    const seat = (account: string | null): Seat => ({ account, sent: 0, next: 0, codes: new Int8Array(ARENA_ROUND_TICKS).fill(-1), held: 0, take: false, bot: account === null, capped: false, ended: account === null });
    const p: Play = { key, layout, seats: layout.map(seat), round: new ArenaRound(layout.length), log: new Uint32Array(2 * ARENA_ROUND_TICKS), ticks: 0, start: 0, openedAt, hashes: new Map(), over: false, broken: false, timer: null };
    this.play = p;
    this.say({ t: "count", ms: COUNTDOWN_TICKS * this.tickMs(), players: layout.length });
    p.timer = setTimeout(() => {
      p.start = Date.now();
      this.tick(p);
    }, COUNTDOWN_TICKS * this.tickMs());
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
    const over = this.stepArena(p);
    if (over || p.broken || p.ticks >= ARENA_ROUND_TICKS) {
      p.over = true;
      if (over) this.say({ t: "over", n: p.ticks });
      p.timer = setTimeout(() => void this.finish(p), END_WAIT_TICKS * this.tickMs());
      return;
    }
    p.timer = setTimeout(() => this.tick(p), Math.max(0, p.start + p.ticks * this.tickMs() - Date.now()));
  }

  private stepArena(p: Play): boolean {
    try {
      if (p.round.lost) p.round = new ArenaRound(p.layout.length);
      p.round.replay(p.log, p.ticks);
      const state = p.round.state();
      if (state.tick % ARENA_HASH_EVERY === 0 || state.over) p.hashes.set(state.tick, state.hash);
      return state.over;
    } catch (e) {
      if (!p.round.lost) p.broken = true;
      console.error("the room's arena failed", e instanceof Error ? e.message : String(e));
      return false;
    }
  }

  private async finish(p: Play): Promise<void> {
    if (this.play !== p) return;
    let state = null;
    for (let tries = 0; !p.broken && tries <= ARENA_ROUND_TICKS / ARENA_REPLAY_MOST + 2; tries++) {
      this.stepArena(p);
      state = p.round.lost ? null : p.round.state();
      if (state?.over) break;
      await new Promise((done) => setTimeout(done, 0));
    }
    this.play = null;
    p.round.free();
    const room = await this.ctx.storage.get<{ code: string; host: string }>("room");
    if (!state?.over || !room) {
      this.say({ t: "void" });
      await this.state();
      return;
    }
    const ranks = p.layout.map((account, s) => (account === null ? { place: state.ranks[s] } : { account, place: state.ranks[s], own: ((state.bots >> s) & 1) === 0 }));
    this.say({ t: "end", ranks: state.ranks.slice(0, p.layout.length) });
    const body = { room: room.code, round: p.key, ranks, used: { requests: this.used } };
    await this.ctx.storage.put("result", { body, openedAt: p.openedAt, tries: 0, next: Date.now() } satisfies Saved);
    await this.send();
    await this.state();
  }

  private async send(): Promise<void> {
    const saved = await this.ctx.storage.get<Saved>("result");
    if (!saved) return;
    const answer = await this.call("result", saved.body);
    const final = ["ok", "unknown_round", "too_old", "bad_result", "bad_request"].includes(String(answer?.answer));
    const next = Date.now() + Math.min(RETRY_FLOOR_MS * 2 ** saved.tries, RETRY_MOST_MS);
    if (final || next > saved.openedAt + RETRY_FOR_MS) await this.ctx.storage.delete("result");
    else await this.ctx.storage.put("result", { ...saved, tries: saved.tries + 1, next } satisfies Saved);
    await this.schedule();
  }

  async alarm(): Promise<void> {
    this.used += 1;
    const saved = await this.ctx.storage.get<Saved>("result");
    if (saved && saved.next <= Date.now()) await this.send();
    const reported = await this.ctx.storage.get<number>("reported");
    if (this.metas().length > 0 && reported !== undefined && reported + REPORT_EVERY_MS <= Date.now()) await this.report();
    await this.schedule();
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    this.used += 1;
    const meta = ws.deserializeAttachment() as Meta | null;
    if (!meta) return;
    const p = this.play;
    const s = p ? p.layout.indexOf(meta.account) : -1;
    if (p && s >= 0 && !p.over && !p.seats[s].capped && !p.seats[s].bot) p.seats[s].take = true;
    const room = await this.ctx.storage.get<{ code: string; host: string }>("room");
    const left = this.metas().filter((x) => x.ws !== ws);
    if (room && room.host === meta.account && !left.some((x) => x.meta.account === meta.account)) {
      const next = left.sort((a, b) => a.meta.seat - b.meta.seat)[0];
      if (next) await this.ctx.storage.put("room", { ...room, host: next.meta.account });
    }
    if (left.length === 0 && !p) {
      await this.report(true);
      await this.ctx.storage.delete(["room", "tickets", "reported"]);
      await this.schedule();
      return;
    }
    await this.report();
    await this.state();
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    return this.webSocketClose(ws);
  }
}
