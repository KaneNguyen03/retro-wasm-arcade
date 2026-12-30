import { DurableObject } from "cloudflare:workers";
import { ARENA_REPLAY_MOST, ArenaRound, guarded } from "../../../server/src/core";
import {
  ARENA_ANIMALS,
  ARENA_BOT_TAKES,
  ARENA_HASH_EVERY,
  ARENA_INPUT_CODES,
  ARENA_MAPS,
  ARENA_RANDOM_MAP,
  ARENA_ROUND_AWAKE_MS,
  ARENA_ROUND_TICKS,
  ARENA_SEAT_MESSAGES,
  ARENA_SEATS,
  ARENA_SEND_WINDOW,
  ARENA_TICK_MS,
  ARENA_WIRE_VERSION,
  CLOSE_DAILY_HANDS,
  CLOSE_REPLACED,
  CLOSE_SIGNED_OUT,
  CLOSE_TABLE_CLOSED,
  CLOSE_TOO_LARGE,
  CLOSE_TOO_MANY,
  DAY_MS,
} from "../../../server/src/gen/proto";
import { readAnimal, readInput, readPick, readStart, type RoomMsg, tickJson } from "./wire";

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
/** The most ticks the room plays in one go once nobody of the round's layout watches it: a quarter of what one replay call plays (`ARENA_REPLAY_MOST`), since a tick played live also reads the round's state. It bounds how long a turn holds the room's thread, not its CPU allowance: the turns follow on timers, which may all count on the last incoming event's (docs/game-services.md, "Still open"). */
export const UNWATCHED_TICKS = 50;
export const TICKET_MS = 60_000;
/** The most tickets that wait at once; an account holds one. */
export const TICKETS_MOST = 8;
export const REPORT_EVERY_MS = 20 * 60_000;
export const RETRY_FLOOR_MS = 30_000;
export const RETRY_MOST_MS = 6 * 60 * 60_000;
export const RETRY_FOR_MS = 7 * DAY_MS;
/** No alarm is set sooner than this from now, whatever is due: an alarm that set itself again could not fire more often. */
export const ALARM_LEAST_MS = 10_000;
/** The most results a room keeps unsent: with that many it starts no round. */
export const UNSENT_MOST = 2;
/** The most messages a sitting may send between two rounds: only a start, the host's pick of map and a seat's choice of animal mean anything there. */
export const WAITING_MESSAGES = 10;
/** The most messages a socket the room closed may still send: the next resets the room, once, which alone ends that connection. */
export const AFTER_CLOSE_MOST = 8;
const PERMANENT = ["unknown_round", "too_old", "bad_result", "bad_request"];
const CALL_MS = 10_000;
const BOT_LEVEL = 1;
const ROOM = /^[A-Za-z0-9_-]{1,40}$/;
const ACCOUNT = /^[A-Za-z0-9_-]{22}$/;

interface Room {
  code: string;
  host: string;
  map?: number;
}

interface Ticket {
  account: string;
  name: string;
  keyHash: string;
  ipKey: string | null;
  exp: number;
  v?: number;
}

interface Meta {
  account: string;
  name: string;
  keyHash: string;
  ipKey: string | null;
  seat: number;
  animal: number;
  cost: number;
  waited: number;
  since: number;
  gone?: boolean;
  after?: number;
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
  map: number;
  animals: number[];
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
}

interface Reported {
  at: number;
  tries: number;
}

interface Pending {
  key: string;
  seats: string;
  day: number;
}

interface Test {
  skew: number;
  made: number;
  hold: boolean;
  tick: number;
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
 * results; a round runs on a timer in memory, so an eviction voids it. A
 * round nobody of its layout sits for when its `open` is answered does not
 * begin: the room reports it with an empty result. A round nobody of its
 * layout watches any more is played to its end at once, without the clock,
 * and reported as any round is. It reaches the platform only through
 * `PLATFORM`, with the contract's calls.
 */
export class ArenaRoom extends DurableObject<Env> {
  play: Play | null = null;
  opening = false;
  openingRound: { key: string; openedAt: number } | null = null;
  used = 0;
  countdown: ReturnType<typeof setTimeout> | null = null;
  reports: Promise<void> = Promise.resolve();
  private test: Test | null = this.env.TEST_HOOKS === "1" ? { skew: 0, made: 0, hold: false, tick: 0 } : null;

  private tickMs(): number {
    if (this.test?.tick) return this.test.tick;
    const ms = this.test ? Number(this.env.TICK_MS) : NaN;
    return Number.isInteger(ms) && ms >= 1 && ms <= ARENA_TICK_MS ? ms : ARENA_TICK_MS;
  }

  private now(): number {
    return Date.now() + (this.test?.skew ?? 0);
  }

  private after(ms: number, run: () => void): ReturnType<typeof setTimeout> {
    return setTimeout(() => (this.test?.hold ? this.after(20, run) : run()), ms);
  }

  private metas(): { ws: WebSocket; meta: Meta }[] {
    return this.ctx
      .getWebSockets()
      .filter((ws) => ws.readyState === WebSocket.OPEN)
      .map((ws) => ({ ws, meta: ws.deserializeAttachment() as Meta }))
      .filter((x) => x.meta && !x.meta.gone)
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

  private say(message: RoomMsg, to = this.metas().map((x) => x.ws)): void {
    const text = JSON.stringify(message);
    for (const ws of to) {
      try {
        ws.send(text);
      } catch {}
    }
  }

  private host(room: Room, seated = this.metas()): string | null {
    const accounts = seated.map((x) => x.meta.account);
    return accounts.includes(room.host) ? room.host : (accounts[0] ?? null);
  }

  private state(room: Room, seated = this.metas()): void {
    const [host, seats] = [this.host(room, seated), seated.map((x) => ({ seat: x.meta.seat, name: x.meta.name, animal: x.meta.animal }))];
    for (const { ws, meta } of seated) this.say({ t: "room", code: room.code, host: host === meta.account, you: meta.seat, seats, playing: this.play !== null, map: room.map ?? 0 }, [ws]);
  }

  private async empty(): Promise<boolean> {
    const tickets = Object.values((await this.ctx.storage.get<Record<string, Ticket>>("tickets")) ?? {});
    return this.metas().length === 0 && !this.play && !this.opening && tickets.every((t) => t.exp <= this.now()) && ((await this.ctx.storage.get<number>("kept")) ?? 0) <= this.now();
  }

  private settle(): Promise<void> {
    return (this.reports = this.reports.catch(() => {}).then(() => this.report()));
  }

  private async report(): Promise<void> {
    const room = await this.ctx.storage.get<Room>("room");
    if (!room) return this.schedule();
    const seated = this.metas();
    const host = this.host(room, seated);
    if (host !== null && host !== room.host) await this.ctx.storage.put("room", { ...room, host });
    const closed = await this.empty();
    const answer = await this.call("seats", { room: room.code, accounts: seated.map((x) => x.meta.account), host, closed });
    if (answer?.answer === "bad_request") console.error("a seat report was refused for good");
    const tries = answer?.answer === "ok" || answer?.answer === "bad_request" ? 0 : ((await this.ctx.storage.get<Reported>("reported"))?.tries ?? 0) + 1;
    if (closed && (await this.empty())) await this.ctx.storage.delete(["room", "tickets", "reported", "pending", "kept"]);
    else await this.ctx.storage.put("reported", { at: this.now(), tries } satisfies Reported);
    await this.schedule();
    this.state((await this.ctx.storage.get<Room>("room")) ?? room, seated);
  }

  private async due(): Promise<{ saved: Map<string, Saved>; report: number }> {
    const saved = await this.ctx.storage.list<Saved>({ prefix: "result:" });
    if (this.metas().length > 0) {
      const reported = await this.ctx.storage.get<Reported>("reported");
      const wait = reported?.tries ? Math.min(RETRY_FLOOR_MS * 2 ** (reported.tries - 1), REPORT_EVERY_MS) : REPORT_EVERY_MS;
      return { saved, report: reported ? reported.at + wait : Infinity };
    }
    if (!(await this.ctx.storage.get<Room>("room"))) return { saved, report: Infinity };
    if (this.play || this.opening) return { saved, report: (this.play?.openedAt ?? this.now()) + ARENA_ROUND_AWAKE_MS };
    const tickets = Object.values((await this.ctx.storage.get<Record<string, Ticket>>("tickets")) ?? {});
    return { saved, report: Math.max(0, ...tickets.map((t) => t.exp), (await this.ctx.storage.get<number>("kept")) ?? 0) };
  }

  private async schedule(): Promise<void> {
    const { saved, report } = await this.due();
    const next = Math.min(report, ...[...saved.values()].map((s) => s.next));
    if (next === Infinity) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(Math.max(next, this.now() + ALARM_LEAST_MS) - (this.test?.skew ?? 0));
  }

  async fetch(req: Request): Promise<Response> {
    this.used += 1;
    const url = new URL(req.url);
    if (url.pathname === "/admit" && req.method === "POST") return this.admit((await req.json().catch(() => null)) as Record<string, unknown> | null);
    if (url.pathname === "/socket") return this.socket(req, url.searchParams.get("ticket") ?? "");
    if (url.pathname === "/test" && this.test) return this.hook(this.test, url.searchParams);
    return Response.json({ error: "not_found" }, { status: 404 });
  }

  private async hook(test: Test, q: URLSearchParams): Promise<Response> {
    test.skew += Number(q.get("add") ?? 0);
    if (q.has("hold")) test.hold = q.get("hold") === "1";
    if (q.has("tick")) test.tick = Number(q.get("tick"));
    if (q.has("evict")) this.play = null;
    if (q.has("unwire")) {
      const tickets = (await this.ctx.storage.get<Record<string, Ticket>>("tickets")) ?? {};
      for (const t of Object.values(tickets)) delete t.v;
      await this.ctx.storage.put("tickets", tickets);
    }
    for (const x of this.metas()) if (x.meta.account === q.get("vanish")) this.close(x.ws, 1000, "vanished");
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
    return Response.json({ lost, made: this.play ? test.made : null, room: (await this.ctx.storage.get<Room>("room")) ?? null, saved, alarm: alarm === null ? null : alarm + test.skew, now: this.now(), countdown: this.countdown !== null });
  }

  private async admit(a: Record<string, unknown> | null): Promise<Response> {
    const text = (x: unknown, shape: RegExp) => typeof x === "string" && shape.test(x);
    if (!a || !text(a.account, ACCOUNT) || !text(a.keyHash, /^[0-9a-f]{64}$/) || (a.ipKey !== null && !text(a.ipKey, /^[0-9a-f]{32}$/)) || !text(a.code, ROOM) || typeof a.name !== "string" || a.name.length > 24) {
      return Response.json({ error: "bad_request" }, { status: 400 });
    }
    if (a.v !== ARENA_WIRE_VERSION) return Response.json({ error: "old_page" }, { status: 409 });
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
    await this.ctx.storage.put("tickets", Object.fromEntries([...waiting, [ticket, { account: a.account, name: a.name, keyHash: a.keyHash, ipKey: a.ipKey, exp: this.now() + TICKET_MS, v: ARENA_WIRE_VERSION }]]));
    await this.schedule();
    return Response.json({ ticket });
  }

  private async socket(req: Request, ticket: string): Promise<Response> {
    if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") return Response.json({ error: "expected_websocket" }, { status: 426 });
    const tickets = (await this.ctx.storage.get<Record<string, Ticket>>("tickets")) ?? {};
    const t = Object.hasOwn(tickets, ticket) ? tickets[ticket] : null;
    if (!t || t.exp < this.now() || t.v !== ARENA_WIRE_VERSION) return Response.json({ error: "bad_ticket" }, { status: 403 });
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
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ account: t.account, name: t.name, keyHash: t.keyHash, ipKey: t.ipKey, seat, animal: old[0]?.meta.animal ?? seat % ARENA_ANIMALS, cost: 2, waited: 0, since: this.now() } satisfies Meta);
    await this.settle();
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    this.used += 1;
    const meta = ws.deserializeAttachment() as Meta | null;
    if (!meta) return;
    if (meta.gone || ws.readyState !== WebSocket.OPEN) return this.afterClose(ws, meta);
    if (typeof raw !== "string" || raw.length > 200) return this.shut(ws, CLOSE_TOO_LARGE, "message too large");
    const p = this.play;
    const s = p ? p.layout.indexOf(meta.account) : -1;
    if (p && s >= 0) return this.input(ws, p, p.seats[s], raw);
    const counted = { ...meta, cost: meta.cost + 1, waited: meta.waited + 1 } satisfies Meta;
    ws.serializeAttachment(counted);
    if (meta.waited >= WAITING_MESSAGES) return this.shut(ws, CLOSE_TOO_MANY, "too many messages");
    if (!p && !this.opening) return this.command(ws, counted, raw);
  }

  private async afterClose(ws: WebSocket, meta: Meta): Promise<void> {
    const after = (meta.after ?? 0) + 1;
    ws.serializeAttachment({ ...meta, after } satisfies Meta);
    if (after === AFTER_CLOSE_MOST + 1) await this.reset();
  }

  private async reset(): Promise<void> {
    try {
      const p = this.play;
      const round = p ? { key: p.key, openedAt: p.openedAt } : this.openingRound;
      const room = await this.ctx.storage.get<Room>("room");
      if (round && room && !(await this.ctx.storage.get(`result:${round.key}`))) {
        const state = p?.over ? this.stepArena(p) : null;
        const ranks = p && state?.over ? this.ranksOf(p, state) : [];
        await this.ctx.storage.put(`result:${round.key}`, { body: { room: room.code, round: round.key, ranks, used: { requests: this.used } }, openedAt: round.openedAt, tries: 0, next: this.now() } satisfies Saved);
        await this.schedule();
      }
      await this.ctx.storage.sync();
    } finally {
      // The edge keeps delivering from a socket the room closed while its peer never answers the Close (docs/game-services.md, "The PoC measurement of 2026-12-26"); a reset ends every connection: https://developers.cloudflare.com/durable-objects/api/state/#abort
      this.ctx.abort("a socket the room closed kept sending");
    }
  }

  private close(ws: WebSocket, code: number, reason: string): void {
    ws.serializeAttachment({ ...(ws.deserializeAttachment() as Meta), gone: true } satisfies Meta);
    ws.close(code, reason);
    if (code === CLOSE_SIGNED_OUT) void this.ctx.storage.put("kept", this.now() + TICKET_MS);
  }

  private shut(ws: WebSocket, code: number, reason: string): Promise<void> {
    const meta = ws.deserializeAttachment() as Meta | null;
    this.close(ws, code, reason);
    return this.left(ws, meta);
  }

  private async left(ws: WebSocket, meta: Meta | null): Promise<void> {
    if (!meta) return;
    const p = this.play;
    const s = p ? p.layout.indexOf(meta.account) : -1;
    if (p && s >= 0) this.take(p, p.seats[s], ws);
    if (p && !this.watched(p)) this.tick(p);
    await this.settle();
  }

  private take(p: Play, seat: Seat, but?: WebSocket): void {
    const again = this.metas().some((x) => x.ws !== but && x.meta.account === seat.account);
    if (seat.account !== null && !again && !p.over && !seat.capped && !seat.bot) seat.take = true;
  }

  private input(ws: WebSocket, p: Play, seat: Seat, raw: string): Promise<void> | void {
    const input = readInput(raw);
    if (p.over && !seat.ended && input && !input.codes && input.hash?.tick === p.ticks) {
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

  private async command(ws: WebSocket, meta: Meta, raw: string): Promise<void> {
    const [start, pick, animal] = [readStart(raw), readPick(raw), readAnimal(raw)];
    const room = await this.ctx.storage.get<Room>("room");
    if (animal && room && animal.id !== meta.animal) {
      ws.serializeAttachment({ ...meta, animal: animal.id } satisfies Meta);
      return this.state(room);
    }
    const people = this.metas();
    if (!room || this.host(room, people) !== meta.account) return;
    if (pick) {
      if ((room.map ?? 0) === pick.map) return;
      const picked = { ...room, map: pick.map };
      await this.ctx.storage.put("room", picked);
      return this.state(picked, people);
    }
    if (!start) return;
    const seats = people.length + start.bots;
    if (seats < 2 || seats > ARENA_SEATS) return;
    if ((await this.ctx.storage.list({ prefix: "result:", limit: UNSENT_MOST })).size >= UNSENT_MOST) return this.say({ t: "refused", reason: "busy" });
    const layout = [...people.map((x) => x.meta.account), ...Array.from({ length: start.bots }, () => null)];
    const animals = people.map((x) => x.meta.animal);
    while (animals.length < layout.length) animals.push(Array.from({ length: ARENA_ANIMALS }, (_, a) => a).find((a) => !animals.includes(a)) ?? 0);
    const sent = [...people.map((x) => ({ account: x.meta.account, key: x.meta.keyHash, address: x.meta.ipKey })), ...layout.slice(people.length)];
    const [wire, at, pending] = [JSON.stringify(sent), this.now(), await this.ctx.storage.get<Pending>("pending")];
    const day = Math.floor(at / DAY_MS);
    const key = pending?.seats === wire && pending.day === day && at % DAY_MS < DAY_MS - ARENA_ROUND_AWAKE_MS ? pending.key : randomKey(16);
    this.opening = true;
    this.openingRound = { key, openedAt: at };
    this.used = people.reduce((n, x) => n + x.meta.cost, 0);
    const answer = await this.call("open", { room: room.code, round: key, seats: sent }, OPEN_MS);
    if (!answer) await this.ctx.storage.put("pending", { key, seats: wire, day } satisfies Pending);
    else if (pending) await this.ctx.storage.delete("pending");
    this.opening = false;
    this.openingRound = null;
    if (answer?.answer === "ok") return this.begin(room.code, key, layout, animals, at, room.map ?? 0);
    const close = answer?.answer === "revoked" ? CLOSE_SIGNED_OUT : answer?.answer === "daily_hands" ? CLOSE_DAILY_HANDS : 0;
    const named = Array.isArray(answer?.seats) ? (answer.seats as string[]) : [];
    for (const x of people) if (close && named.includes(x.meta.account) && x.ws.readyState === WebSocket.OPEN) this.close(x.ws, close, String(answer?.answer));
    this.say({ t: "refused", reason: (answer?.answer as string | undefined) ?? "busy" });
    if (close || this.metas().length === 0) await this.settle();
  }

  private begin(code: string, key: string, layout: (string | null)[], animals: number[], openedAt: number, pick: number): Promise<void> | void {
    const here = this.metas();
    const sits = (account: string | null) => here.some((x) => x.meta.account === account);
    if (!layout.some(sits)) return this.tell(code, key, [], openedAt).finally(() => this.settle());
    for (const x of here) x.ws.serializeAttachment({ ...x.meta, cost: 0, waited: 0, since: this.now() } satisfies Meta);
    const seat = (account: string | null): Seat => ({ account, sent: 0, next: 0, codes: new Int8Array(ARENA_ROUND_TICKS).fill(-1), held: 0, take: account !== null && !sits(account), bot: account === null, capped: false, ended: account === null });
    const map = pick === ARENA_RANDOM_MAP ? crypto.getRandomValues(new Uint32Array(1))[0] % ARENA_MAPS : pick;
    const p: Play = { key, map, animals, layout, seats: layout.map(seat), round: this.round(layout.length, map, animals), log: new Uint32Array(2 * ARENA_ROUND_TICKS), ticks: 0, start: 0, openedAt, hashes: new Map(), over: false, broken: false };
    this.play = p;
    if (this.test) this.test.made = 1;
    for (const { ws, meta } of here) this.say({ t: "count", ms: COUNTDOWN_TICKS * this.tickMs(), players: layout.length, index: layout.indexOf(meta.account), map, animals }, [ws]);
    this.countdown = this.after(COUNTDOWN_TICKS * this.tickMs(), () => this.tick(p));
  }

  private round(players: number, map: number, animals: number[]): ArenaRound {
    return new ArenaRound(players, map, animals.reduceRight((bits, animal) => (bits << 2) | animal, 0));
  }

  private watched(p: Play): boolean {
    return this.metas().some((x) => p.layout.includes(x.meta.account));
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
    if (code >= 0) seat.held = code % (ARENA_INPUT_CODES / 2);
    else if (seat.capped) seat.held = 0;
    return code >= 0 ? code : seat.held;
  }

  private tick(p: Play): void {
    if (this.play !== p || p.over) return;
    if (this.countdown !== null) clearTimeout(this.countdown);
    this.countdown = null;
    const watched = this.watched(p);
    if (!watched) for (const seat of p.seats) this.take(p, seat);
    p.start ||= Date.now();
    for (let most = watched ? 1 : UNWATCHED_TICKS; most > 0; most--) {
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
      const state = this.stepArena(p);
      if (state?.over || p.broken || p.ticks >= ARENA_ROUND_TICKS) {
        p.over = true;
        if (state?.over) this.say({ t: "over", n: p.ticks });
        this.after(watched ? END_WAIT_TICKS * this.tickMs() : 0, () => void this.finish(p));
        return;
      }
      if (!state || state.tick < p.ticks) break;
    }
    if (watched) setTimeout(() => this.tick(p), Math.max(0, p.start + p.ticks * this.tickMs() - Date.now()));
    else this.after(0, () => this.tick(p));
  }

  private stepArena(p: Play): ReturnType<ArenaRound["state"]> | null {
    try {
      if (p.round.lost) {
        p.round = this.round(p.layout.length, p.map, p.animals);
        if (this.test) this.test.made += 1;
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
      this.say({ t: "end", ranks: state.ranks.slice(0, p.layout.length) });
      await this.tell(room.code, p.key, this.ranksOf(p, state), p.openedAt);
    }
    if (room && this.metas().length > 0) this.state(room);
    else await this.settle();
  }

  private ranksOf(p: Play, state: { ranks: number[]; bots: number }): unknown[] {
    return p.layout.map((account, s) => (account === null ? { place: state.ranks[s] } : { account, place: state.ranks[s], own: ((state.bots >> s) & 1) === 0 }));
  }

  private async tell(code: string, key: string, ranks: unknown[], openedAt: number): Promise<void> {
    const name = `result:${key}`;
    await this.ctx.storage.put(name, { body: { room: code, round: key, ranks, used: { requests: this.used } }, openedAt, tries: 0, next: this.now() + RETRY_FLOOR_MS } satisfies Saved);
    await this.schedule();
    await this.send((n) => n === name);
    await this.schedule();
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
    if ((await this.due()).report <= now) {
      if (!this.opening) for (const x of this.metas()) if (now - x.meta.since >= REPORT_EVERY_MS) this.close(x.ws, CLOSE_TABLE_CLOSED, "idle");
      await this.settle();
    } else await this.schedule();
  }

  async webSocketClose(ws: WebSocket, code?: number, reason?: string): Promise<void> {
    this.used += 1;
    const meta = ws.deserializeAttachment() as Meta | null;
    if (meta?.gone) return;
    // A hibernating socket's close is answered by the object, or the page waits and sees 1006: https://developers.cloudflare.com/workers/runtime-apis/websockets/#state-and-error-behavior
    try {
      if (code !== undefined && code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code)) ws.close(code, reason);
      else ws.close();
    } catch {
      try {
        ws.close();
      } catch {}
    }
    await this.left(ws, meta);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    return this.webSocketClose(ws);
  }
}
