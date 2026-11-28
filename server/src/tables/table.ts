// One online Tiến lên table: a Durable Object (SQLite-backed, as the Workers
// Free plan requires) per table, addressed by name ("p-<room>-<id>" for a
// public table, "r-<CODE>" for a private room). docs/online-tables.md has the
// protocol and the state machine.
//
// The object is the authority. It deals from a seed it makes and never
// sends, checks every move with the rules crate (./rules.ts, the Rust crate
// compiled to wasm), keeps the state in its storage, sends each player only
// their own hand, and plays for anyone who does not move in time (a bot).
// Coins: stakes are held through ../coins.ts when a hand starts and settled
// when it ends (./escrow.ts), or refunded if it is aborted.
//
// It uses the WebSocket Hibernation API (ctx.acceptWebSocket): an idle table
// costs no duration and may be evicted from memory at any time. Everything
// needed to go on is in storage (one key, "state"): the seats, and for the
// hand in play its seed and the moves so far, from which the table is
// rebuilt in the wasm module after an eviction.

import { DurableObject } from "cloudflare:workers";
import type { Env } from "../index";
import { AWAY_AFTER, BOT_NAMES, CLOCK, isRoom, REACTION_GAP_MS, REACTIONS, RoomId, ROOMS, SHARE_BASE, SOCKET_LIMITS } from "./config";
import { eligibility, hold, NoStake, refund, settle } from "./escrow";
import { Hand, isMask, PASS, View } from "./rules";

type SeatKind = "empty" | "human" | "bot";

export interface Seat {
  kind: SeatKind;
  /** The account of a human seat. */
  account: string | null;
  name: string;
  /** A bot's level (0 easy, 1 normal, 2 hard). */
  level: number;
  /** When the human's last socket closed; null while connected. */
  offlineSince: number | null;
  /** Turns in a row a bot played for this human because they did not move. */
  timeouts: number;
  /** The human left during the hand: a bot plays it out, then the seat is freed. */
  left: boolean;
  /** A human waiting to take this bot's seat when the hand ends. */
  next: { account: string; name: string } | null;
  /** The human made a move of their own in this hand. */
  acted: boolean;
  /** The human pressed "play again" after this hand. */
  ready: boolean;
}

export interface Staked {
  seat: number;
  account: string;
  hold: number;
}

export interface HandState {
  n: number;
  /** The deal's seed, a decimal u64. Never sent to anyone. */
  seed: string;
  starter: number;
  /** [seat, move] in order; a move is a card mask or -1 for a pass. */
  moves: [number, number][];
  startedAt: number;
  turnSince: number;
  /** The escrow reference, when stakes are held. */
  ref: string | null;
  escrow: "none" | "holding" | "held" | "settling" | "settled" | "refunded";
  staked: Staked[];
  noStake: Record<string, NoStake>;
  last: { seat: number; move: number; chop: boolean; round: number; finished: number; bot: boolean } | null;
  result: { units: number[]; coins: (number | null)[]; finish: number[]; instant: { seat: number; kind: string } | null; aborted: string | null } | null;
}

export interface TableState {
  id: string;
  kind: "public" | "private";
  room: RoomId;
  code: string | null;
  host: string | null;
  createdAt: number;
  seats: Seat[];
  phase: "waiting" | "playing" | "results" | "closed";
  /** When the phase began (waiting: when the first player sat). */
  since: number;
  startRequested: boolean;
  hand: HandState | null;
  hands: number;
  lastWinner: number;
  tickets: Record<string, { account: string; name: string; exp: number }>;
  /** The last time anyone was seated or connected. */
  touched: number;
  /** Humans last reported to the lobby (public tables). */
  reported: string;
}

/** What the Worker sends to admit a player. */
export interface AdmitRequest {
  account: string;
  name: string;
  kind: "public" | "private";
  room: RoomId;
  code?: string | null;
  /** Create the private room (the host's first join). */
  create?: boolean;
  /** Only come back to a seat already held; never take a new one. */
  resumeOnly?: boolean;
  /** The table's id (the object's name). */
  table: string;
}

function emptySeat(): Seat {
  return { kind: "empty", account: null, name: "", level: 1, offlineSince: null, timeouts: 0, left: false, next: null, acted: false, ready: false };
}

function randomSeed(): bigint {
  const b = new BigUint64Array(1);
  crypto.getRandomValues(b);
  return b[0];
}

function token(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** A per-move seed for bots, from the hand's secret seed. */
function botSeed(seed: string, ply: number): bigint {
  return BigInt.asUintN(64, BigInt(seed) ^ BigInt.asUintN(64, BigInt(ply + 1) * 0x9e3779b97f4a7c15n));
}

interface SocketMeta {
  account: string;
  name?: string;
}

export class CardTable extends DurableObject<Env> {
  state: TableState | null = null;
  private game: Hand | null = null;
  private gameKey = "";
  private recovered = false;
  /** Tests move the table's clock with this (milliseconds). */
  clockSkew = 0;
  /** Where deal seeds come from; tests replace it (memory only) to choose deals. */
  makeSeed: () => bigint = randomSeed;
  /** Messages per socket in the current 10-second window (memory only). */
  private traffic = new Map<WebSocket, { window: number; n: number }>();
  /** When each account last reacted (memory only). */
  private reacted = new Map<string, number>();
  /** Every event runs alone, start to end, even across its awaits on D1. */
  private queue: Promise<unknown> = Promise.resolve();

  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(async () => {
      await this.recover();
      return fn();
    });
    this.queue = run.catch(() => {});
    return run;
  }

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.state = (await ctx.storage.get<TableState>("state")) ?? null;
    });
  }

  now(): number {
    return Date.now() + this.clockSkew;
  }

  private async save(): Promise<void> {
    await this.ctx.storage.put("state", this.state);
  }

  // --- The hand in the wasm module ---------------------------------------

  /** The hand in play, rebuilt from its seed and moves when the module lost it. */
  private table(): Hand {
    const h = this.state!.hand!;
    const key = `${h.n}:${h.seed}:${h.moves.length}`;
    if (this.game && this.gameKey === key) return this.game;
    this.game?.free();
    const g = new Hand(BigInt(h.seed), h.starter);
    for (const [seat, move] of h.moves) {
      const r = g.apply(seat, move);
      if (!r.ok) throw new Error(`replay refused: ${r.refusal}`);
    }
    this.game = g;
    this.gameKey = key;
    return g;
  }

  private dropGame(): void {
    this.game?.free();
    this.game = null;
    this.gameKey = "";
  }

  // --- HTTP from the Worker -----------------------------------------------

  async fetch(req: Request): Promise<Response> {
    return this.exclusive(() => this.serve(req));
  }

  private async serve(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/admit" && req.method === "POST") {
      return this.admit((await req.json()) as AdmitRequest);
    }
    if (url.pathname === "/socket") {
      return this.socket(req, url.searchParams.get("ticket") || "");
    }
    if (url.pathname === "/peek") {
      // For the Worker: whether this private room exists.
      return json({ open: this.state !== null && this.state.phase !== "closed" });
    }
    return json({ error: "not_found" }, 404);
  }

  private async admit(a: AdmitRequest): Promise<Response> {
    const now = this.now();
    if (!a || typeof a.account !== "string" || !isRoom(a.room)) return json({ error: "bad_request" }, 400);
    let s = this.state;
    if (!s || s.phase === "closed") {
      if (a.resumeOnly || (a.kind === "private" && !a.create)) return json({ error: "unknown_room" }, 404);
      s = this.state = {
        id: a.table,
        kind: a.kind,
        room: a.room,
        code: a.kind === "private" ? (a.code ?? null) : null,
        host: a.kind === "private" ? a.account : null,
        createdAt: now,
        seats: [emptySeat(), emptySeat(), emptySeat(), emptySeat()],
        phase: "waiting",
        since: now,
        startRequested: false,
        hand: null,
        hands: 0,
        lastWinner: -1,
        tickets: {},
        touched: now,
        reported: "",
      };
    } else if (a.create) {
      return json({ error: "room_exists" }, 409);
    }
    // Already here: the same seat (a reconnect, another tab).
    let seat = s.seats.findIndex((x) => x.kind === "human" && x.account === a.account);
    let waiting = s.seats.findIndex((x) => x.next?.account === a.account);
    if (seat < 0 && waiting < 0) {
      if (a.resumeOnly) return json({ error: "not_seated" }, 404);
      if (s.phase === "playing") {
        // Between hands only: wait for a bot's seat.
        waiting = s.seats.findIndex((x) => x.kind === "bot" && !x.next);
        if (waiting < 0) return json({ error: "table_full" }, 409);
        s.seats[waiting].next = { account: a.account, name: a.name };
      } else {
        seat = s.seats.findIndex((x) => x.kind === "empty");
        if (seat < 0) seat = s.seats.findIndex((x) => x.kind === "bot");
        if (seat < 0) return json({ error: "table_full" }, 409);
        const first = !s.seats.some((x) => x.kind === "human");
        s.seats[seat] = { ...emptySeat(), kind: "human", account: a.account, name: a.name, offlineSince: now };
        if (s.phase === "waiting" && first) s.since = now;
      }
    } else if (seat >= 0) {
      s.seats[seat].name = a.name || s.seats[seat].name;
      s.seats[seat].left = false;
    }
    if (s.kind === "private" && !s.host) s.host = a.account;
    for (const [t, v] of Object.entries(s.tickets)) if (v.exp < now) delete s.tickets[t];
    const ticket = token();
    s.tickets[ticket] = { account: a.account, name: a.name, exp: now + CLOCK.ticket };
    s.touched = now;
    await this.commit();
    return json({ ticket, seat, waiting, table: s.id, code: s.code });
  }

  private async socket(req: Request, ticket: string): Promise<Response> {
    if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") return json({ error: "expected_websocket" }, 426);
    const s = this.state;
    const t = s?.tickets[ticket];
    if (!s || !t || t.exp < this.now()) return json({ error: "bad_ticket" }, 403);
    delete s.tickets[ticket];
    // One connection per player: a new tab replaces the old one.
    for (const old of this.ctx.getWebSockets(t.account)) {
      try {
        old.close(4001, "replaced");
      } catch {
        /* already closed */
      }
    }
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server, [t.account]);
    server.serializeAttachment({ account: t.account, name: t.name } satisfies SocketMeta);
    const seat = s.seats.find((x) => x.kind === "human" && x.account === t.account);
    if (seat) {
      seat.offlineSince = null;
      seat.timeouts = 0;
    }
    s.touched = this.now();
    await this.commit();
    this.send(server, t.account);
    return new Response(null, { status: 101, webSocket: client });
  }

  // --- WebSocket events (hibernation API) ---------------------------------

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    return this.exclusive(() => this.message(ws, raw));
  }

  private async message(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const meta = ws.deserializeAttachment() as SocketMeta | null;
    const s = this.state;
    if (!meta || !s) return ws.close(4000, "no table");
    const now = this.now();
    const window = Math.floor(now / 10_000);
    const tr = this.traffic.get(ws);
    if (!tr || tr.window !== window) this.traffic.set(ws, { window, n: 1 });
    else if (++tr.n > SOCKET_LIMITS.messagesPer10s) return ws.close(4008, "too many messages");
    const size = typeof raw === "string" ? raw.length : raw.byteLength;
    if (size > SOCKET_LIMITS.maxBytes || typeof raw !== "string") return ws.close(4009, "message too large");
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw);
      if (!msg || typeof msg !== "object" || Array.isArray(msg)) throw new Error();
    } catch {
      return this.reply(ws, { t: "error", code: "bad_message" });
    }
    const seatIndex = s.seats.findIndex((x) => x.kind === "human" && x.account === meta.account);
    switch (msg.t) {
      case "ping":
        return this.reply(ws, { t: "pong" });
      case "play":
      case "pass": {
        if (seatIndex < 0 || s.phase !== "playing" || !s.hand) return this.reply(ws, { t: "refused", reason: "not_playing" });
        if (msg.ply !== s.hand.moves.length) return this.reply(ws, { t: "refused", reason: "stale" });
        let move: number;
        if (msg.t === "pass") move = PASS;
        else if (isMask(msg.cards)) move = msg.cards;
        else return this.reply(ws, { t: "refused", reason: "bad_input" });
        const seat = s.seats[seatIndex];
        seat.timeouts = 0;
        seat.left = false;
        const r = this.move(seatIndex, move, false);
        if (r) {
          // Refused: nothing changed. Send the state again so the page is in step.
          this.reply(ws, { t: "refused", reason: r });
          return this.send(ws, meta.account);
        }
        return this.tick();
      }
      case "start":
        if (s.phase === "waiting" && s.kind === "private" && s.host === meta.account) {
          s.startRequested = true;
          await this.tick();
          return;
        }
        return this.reply(ws, { t: "refused", reason: "not_host" });
      case "react": {
        // A preset reaction, by number: nothing typed, nothing to moderate.
        if (seatIndex < 0 || !Number.isInteger(msg.id) || (msg.id as number) < 0 || (msg.id as number) >= REACTIONS) {
          return this.reply(ws, { t: "refused", reason: "bad_reaction" });
        }
        const last = this.reacted.get(meta.account) ?? 0;
        if (now - last < REACTION_GAP_MS) return this.reply(ws, { t: "refused", reason: "too_soon" });
        this.reacted.set(meta.account, now);
        const out = JSON.stringify({ t: "react", seat: seatIndex, id: msg.id });
        for (const w of this.ctx.getWebSockets()) {
          try {
            w.send(out);
          } catch {
            /* closed */
          }
        }
        return;
      }
      case "again": {
        // "Play again": the same table and seats. Also how someone whose seat
        // was given up sits down again.
        if (s.phase !== "results" && s.phase !== "waiting") return this.reply(ws, { t: "refused", reason: "not_now" });
        if (seatIndex >= 0) {
          s.seats[seatIndex].ready = true;
        } else if (!s.seats.some((x) => x.next?.account === meta.account)) {
          let free = s.seats.findIndex((x) => x.kind === "empty");
          if (free < 0) free = s.seats.findIndex((x) => x.kind === "bot");
          if (free < 0) return this.reply(ws, { t: "refused", reason: "table_full" });
          s.seats[free] = { ...emptySeat(), kind: "human", account: meta.account, name: meta.name ?? "", ready: true };
          if (s.phase === "waiting" && !s.seats.some((x, i) => i !== free && x.kind === "human")) s.since = now;
        }
        return this.tick();
      }
      case "leave":
        await this.leave(meta.account);
        try {
          ws.close(1000, "left");
        } catch {
          /* closed */
        }
        return;
      default:
        return this.reply(ws, { t: "error", code: "unknown_message" });
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    return this.exclusive(() => this.closed(ws));
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    return this.exclusive(() => this.closed(ws));
  }

  private async closed(ws: WebSocket): Promise<void> {
    this.traffic.delete(ws);
    const meta = ws.deserializeAttachment() as SocketMeta | null;
    const s = this.state;
    if (!meta || !s) return;
    const open = this.ctx.getWebSockets(meta.account).filter((w) => w !== ws && w.readyState === WebSocket.OPEN);
    if (open.length > 0) return;
    const seat = s.seats.find((x) => x.kind === "human" && x.account === meta.account);
    if (seat && seat.offlineSince === null) seat.offlineSince = this.now();
    await this.commit(true);
  }

  async alarm(): Promise<void> {
    return this.exclusive(() => this.tick());
  }

  // --- The state machine ---------------------------------------------------

  /**
   * After an eviction: finishes what was cut short. Stakes being held when
   * the object stopped are refunded (the hand goes on without stakes); a
   * settlement cut short is sent again (settling twice is refused by the
   * escrow, so this is safe).
   */
  private async recover(): Promise<void> {
    if (this.recovered) return;
    this.recovered = true;
    const h = this.state?.hand;
    if (!h) return;
    if (h.escrow === "holding" && h.ref) {
      await refund(this.env.DB, h.ref, this.now());
      h.escrow = "refunded";
      h.staked = [];
      await this.save();
    } else if (h.escrow === "settling") {
      await this.endHand();
    }
  }

  /** Runs everything that is due, then sets the alarm for what comes next. */
  async tick(): Promise<void> {
    const s = this.state;
    if (!s) return;
    for (let guard = 0; guard < 200; guard++) {
      const now = this.now();
      if (s.phase === "closed") break;
      if (s.phase === "waiting") {
        this.freeOfflineSeats(now);
        const humans = s.seats.filter((x) => x.kind === "human");
        if (humans.length === 0) {
          if (now - s.touched > CLOCK.idleClose && this.ctx.getWebSockets().length === 0) await this.close();
          break;
        }
        const fill = s.kind === "public" ? CLOCK.publicFill : CLOCK.privateFill;
        const someoneHere = humans.some((x) => x.offlineSince === null);
        if (someoneHere && (s.startRequested || now - s.since >= fill)) {
          await this.startHand();
          continue;
        }
        break;
      }
      if (s.phase === "playing") {
        const h = s.hand!;
        if (this.handOver()) {
          await this.endHand();
          continue;
        }
        if (now - h.startedAt > CLOCK.handMax) {
          await this.abort("too_long");
          continue;
        }
        const turn = this.table().view().turn;
        const due = this.dueAt(turn);
        if (now < due) break;
        const seat = s.seats[turn];
        if (seat.kind === "human" && seat.offlineSince === null && !seat.left && seat.timeouts < AWAY_AFTER) seat.timeouts += 1;
        const level = seat.kind === "bot" ? seat.level : 1;
        const move = this.table().bot(level, botSeed(h.seed, h.moves.length));
        const refused = this.move(turn, move, true);
        if (refused) {
          await this.abort("rules_error");
        }
        continue;
      }
      if (s.phase === "results") {
        const here = s.seats.filter((x) => x.kind === "human" && x.offlineSince === null && !x.left);
        const allReady = here.length > 0 && here.every((x) => x.ready);
        if (now - s.since < CLOCK.results && !allReady) break;
        this.betweenHands(now);
        if (s.seats.some((x) => x.kind === "human")) {
          if (s.seats.some((x) => x.kind === "human" && x.offlineSince === null)) {
            await this.startHand();
            continue;
          }
          // Everyone is offline: wait for them (their seats are held).
          s.phase = "waiting";
          s.since = now;
          s.startRequested = true;
          continue;
        }
        s.phase = "waiting";
        s.since = now;
        s.startRequested = false;
        for (let i = 0; i < 4; i++) if (s.seats[i].kind === "bot") s.seats[i] = emptySeat();
        continue;
      }
      break;
    }
    await this.commit(true);
  }

  /** When the seat to move must have moved (or a bot moves for it). */
  private dueAt(turn: number): number {
    const s = this.state!;
    const seat = s.seats[turn];
    const since = s.hand!.turnSince;
    if (seat.kind === "bot") return since + CLOCK.bot;
    if (seat.left || seat.offlineSince !== null || seat.timeouts >= AWAY_AFTER) return since + CLOCK.away;
    return since + CLOCK.turn;
  }

  private handOver(): boolean {
    return this.table().view().over;
  }

  /** Applies a move for a seat; returns the refusal, or null. */
  private move(seat: number, move: number, bot: boolean): string | null {
    const s = this.state!;
    const h = s.hand!;
    const t = this.table();
    const r = t.apply(seat, move);
    if (!r.ok) return r.refusal;
    h.moves.push([seat, move]);
    this.gameKey = `${h.n}:${h.seed}:${h.moves.length}`;
    h.turnSince = this.now();
    h.last = { seat, move, chop: r.outcome.chop, round: r.outcome.roundWonBy, finished: r.outcome.finished, bot };
    if (!bot) s.seats[seat].acted = true;
    return null;
  }

  private freeOfflineSeats(now: number): void {
    const s = this.state!;
    for (let i = 0; i < 4; i++) {
      const x = s.seats[i];
      if (x.kind === "human" && x.offlineSince !== null && now - x.offlineSince > CLOCK.seatHold) {
        s.seats[i] = emptySeat();
        if (s.host === x.account) s.host = this.nextHost();
      }
    }
  }

  private nextHost(): string | null {
    const s = this.state!;
    if (s.kind !== "private") return null;
    return s.seats.find((x) => x.kind === "human" && x.offlineSince === null)?.account ?? s.seats.find((x) => x.kind === "human")?.account ?? null;
  }

  /**
   * Seat changes wait for the end of a hand: leavers go, waiting players sit.
   * A player who neither moved in the hand nor pressed "play again" (asleep at
   * the table, or gone) gives the seat up, so nobody stakes hand after hand
   * without playing; one who went offline only a moment ago keeps it.
   */
  private betweenHands(now: number): void {
    const s = this.state!;
    for (let i = 0; i < 4; i++) {
      const x = s.seats[i];
      const offline = x.offlineSince !== null;
      const gone = x.left || (offline && now - x.offlineSince! > CLOCK.seatHold) || (!x.acted && !x.ready && !offline);
      if (x.kind === "human" && gone) {
        s.seats[i] = emptySeat();
        if (s.host === x.account) s.host = null;
      }
      const y = s.seats[i];
      if (y.next && (y.kind === "bot" || y.kind === "empty")) {
        const connected = this.ctx.getWebSockets(y.next.account).length > 0;
        s.seats[i] = { ...emptySeat(), kind: "human", account: y.next.account, name: y.next.name, offlineSince: connected ? null : now };
      }
      if (s.seats[i].kind === "human") {
        s.seats[i].acted = false;
        s.seats[i].ready = false;
      }
    }
    if (s.kind === "private" && !s.host) s.host = this.nextHost();
  }

  private async startHand(): Promise<void> {
    const s = this.state!;
    const now = this.now();
    const rules = ROOMS[s.room];
    // Bots fill the empty seats, with names not already at the table.
    let k = 0;
    for (let i = 0; i < 4; i++) {
      if (s.seats[i].kind === "empty") {
        const used = new Set(s.seats.map((x) => x.name));
        const name = BOT_NAMES.find((n) => !used.has(n)) ?? `BOT ${i + 1}`;
        s.seats[i] = { ...emptySeat(), kind: "bot", name, level: rules.bots[k % rules.bots.length] };
        k += 1;
      }
    }
    this.dropGame();
    const n = s.hands + 1;
    s.hand = {
      n,
      seed: this.makeSeed().toString(),
      starter: s.hands === 0 ? -1 : s.lastWinner,
      moves: [],
      startedAt: now,
      turnSince: now,
      ref: null,
      escrow: "none",
      staked: [],
      noStake: {},
      last: null,
      result: null,
    };
    s.phase = "playing";
    s.since = now;
    s.startRequested = false;
    // Coins: only when the server plays for stakes (TABLE_STAKES = "on"), and
    // only when two or more players can stake (bots never stake).
    const humans = s.seats.map((x, seat) => ({ x, seat })).filter((h) => h.x.kind === "human" && h.x.account);
    if (this.env.TABLE_STAKES === "on" && humans.length >= 2) {
      const { stakes, refused } = await eligibility(
        this.env.DB,
        humans.map((h) => h.x.account!),
        rules,
        now,
      );
      s.hand.noStake = Object.fromEntries(refused);
      if (stakes.length >= 2) {
        const ref = `${s.id}:${n}:${token().slice(0, 8)}`;
        s.hand.ref = ref;
        s.hand.escrow = "holding";
        s.hand.staked = stakes.map((st) => ({ seat: humans.find((h) => h.x.account === st.account)!.seat, account: st.account, hold: st.amount }));
        await this.save();
        const ok = await hold(this.env.DB, ref, rules, stakes, now);
        s.hand.escrow = ok ? "held" : "none";
        if (!ok) {
          s.hand.staked = [];
          s.hand.ref = null;
          for (const st of stakes) s.hand.noStake[st.account] = "escrow_refused";
        }
      }
    }
    // An outright win at the deal ends the hand at once.
    if (this.table().view().over) await this.endHand();
  }

  private async endHand(): Promise<void> {
    const s = this.state!;
    const h = s.hand!;
    const v: View = this.table().view();
    const units = v.settlement ?? [0, 0, 0, 0];
    const coins: (number | null)[] = [null, null, null, null];
    if ((h.escrow === "held" || h.escrow === "settling") && h.ref) {
      h.escrow = "settling";
      await this.save();
      const r = await settle(this.env.DB, h.ref, units, ROOMS[s.room], h.staked, s.kind === "private", this.now());
      for (const st of h.staked) {
        const p = r.payouts.find((x) => x.account === st.account);
        coins[st.seat] = p ? p.amount - st.hold : 0;
      }
      h.escrow = "settled";
    }
    h.result = { units, coins, finish: v.finish, instant: v.instant, aborted: null };
    s.lastWinner = v.finish[0] ?? -1;
    s.hands = h.n;
    s.phase = "results";
    s.since = this.now();
  }

  /** Ends a hand that cannot go on, and gives every stake back. */
  private async abort(reason: string): Promise<void> {
    const s = this.state!;
    const h = s.hand!;
    if (h.ref && (h.escrow === "held" || h.escrow === "holding")) {
      await refund(this.env.DB, h.ref, this.now());
      h.escrow = "refunded";
    }
    h.result = { units: [0, 0, 0, 0], coins: h.staked.length ? [0, 0, 0, 0] : [null, null, null, null], finish: [], instant: null, aborted: reason };
    // Nobody loses their seat over a hand that did not count.
    for (const x of s.seats) if (x.kind === "human") x.acted = true;
    this.dropGame();
    s.hands = h.n;
    s.phase = "results";
    s.since = this.now();
  }

  private async leave(account: string): Promise<void> {
    const s = this.state!;
    for (let i = 0; i < 4; i++) {
      const x = s.seats[i];
      if (x.next?.account === account) x.next = null;
      if (x.kind === "human" && x.account === account) {
        if (s.phase === "playing") x.left = true;
        else if (s.phase === "results") s.seats[i] = { ...emptySeat(), kind: "bot", name: BOT_NAMES.find((n) => !s.seats.some((y) => y.name === n)) ?? "BOT", level: ROOMS[s.room].bots[0] };
        else s.seats[i] = emptySeat();
        if (s.host === account) s.host = this.nextHost();
      }
    }
    await this.commit(true);
  }

  private async close(): Promise<void> {
    const s = this.state!;
    s.phase = "closed";
    this.dropGame();
    await this.report();
    // Nothing is kept: a closed private room's code is free again.
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    this.state = null;
  }

  // --- Persistence, alarm, the lobby, sending ----------------------------

  /** Saves, sets the alarm for the next thing due, tells the lobby, and (if asked) sends everyone the state. */
  private async commit(broadcast = true): Promise<void> {
    const s = this.state;
    if (!s) return;
    await this.save();
    await this.schedule();
    await this.report();
    if (broadcast) this.broadcast();
  }

  private async schedule(): Promise<void> {
    const s = this.state!;
    let next: number | null = null;
    const at = (t: number) => {
      next = next === null ? t : Math.min(next, t);
    };
    if (s.phase === "waiting") {
      const humans = s.seats.filter((x) => x.kind === "human");
      if (humans.length === 0) at(s.touched + CLOCK.idleClose);
      else {
        at(s.since + (s.kind === "public" ? CLOCK.publicFill : CLOCK.privateFill));
        for (const x of humans) if (x.offlineSince !== null) at(x.offlineSince + CLOCK.seatHold + 1);
      }
    } else if (s.phase === "playing" && s.hand) {
      at(Math.min(this.dueAt(this.table().view().turn), s.hand.startedAt + CLOCK.handMax + 1));
    } else if (s.phase === "results") {
      at(s.since + CLOCK.results);
    }
    // Alarms run on the real clock; tests move `clockSkew` and run the alarm themselves.
    if (next === null) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(Math.max(Date.now() + 10, (next as number) - this.clockSkew));
  }

  /** Public tables tell the lobby who sits there, so quick join can fill them. */
  private async report(): Promise<void> {
    const s = this.state!;
    if (s.kind !== "public" || !this.env.LOBBY) return;
    const accounts = s.phase === "closed" ? [] : s.seats.flatMap((x) => [x.kind === "human" ? x.account : null, x.next?.account ?? null]).filter((a): a is string => !!a);
    const key = `${s.phase === "closed"}|${accounts.join(",")}`;
    if (key === s.reported) return;
    s.reported = key;
    const lobby = this.env.LOBBY.get(this.env.LOBBY.idFromName("lobby"));
    await lobby.fetch("https://lobby/report", {
      method: "POST",
      body: JSON.stringify({ table: s.id, room: s.room, accounts, closed: s.phase === "closed" }),
    });
    if (s.phase !== "closed") await this.save();
  }

  private reply(ws: WebSocket, msg: unknown): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      /* closed */
    }
  }

  private broadcast(): void {
    for (const ws of this.ctx.getWebSockets()) {
      const meta = ws.deserializeAttachment() as SocketMeta | null;
      if (meta) this.send(ws, meta.account);
    }
  }

  private send(ws: WebSocket, account: string): void {
    if (!this.state) return;
    this.reply(ws, this.viewFor(account));
  }

  /** What one player may see: never another player's hand, never the seed. */
  viewFor(account: string): Record<string, unknown> {
    const s = this.state!;
    const now = this.now();
    const you = s.seats.findIndex((x) => x.kind === "human" && x.account === account);
    const waiting = s.seats.findIndex((x) => x.next?.account === account);
    const h = s.hand;
    // The crate's own per-seat view is all a player learns of the hand. One
    // waiting for a seat sees the table as from that seat, without its cards.
    const seen = you >= 0 ? you : Math.max(0, waiting);
    const sv = h && s.phase === "playing" ? this.table().seatView(seen) : null;
    const v = sv ? { ...sv, hand: you >= 0 ? sv.hand : 0, mustInclude: you >= 0 ? sv.mustInclude : null } : null;
    const rules = ROOMS[s.room];
    const staked = h?.staked.find((x) => x.account === account);
    const seats = s.seats.map((x, i) => ({
      kind: x.kind,
      name: x.name,
      connected: x.kind === "bot" || (x.kind === "human" && x.offlineSince === null),
      away: x.kind === "human" && (x.left || x.timeouts >= AWAY_AFTER || x.offlineSince !== null),
      cards: v ? v.cardsLeft[i] : 0,
      staked: !!h?.staked.some((st) => st.seat === i),
      host: s.kind === "private" && x.kind === "human" && x.account === s.host,
      next: x.next ? x.next.name : null,
      ready: x.kind === "human" && x.ready,
    }));
    let startsIn: number | null = null;
    if (s.phase === "waiting" && s.seats.some((x) => x.kind === "human")) {
      startsIn = Math.max(0, s.since + (s.kind === "public" ? CLOCK.publicFill : CLOCK.privateFill) - now);
    } else if (s.phase === "results") startsIn = Math.max(0, s.since + CLOCK.results - now);
    return {
      t: "state",
      table: s.id,
      kind: s.kind,
      room: s.room,
      code: s.code,
      link: s.code ? (this.env.SHARE_BASE || SHARE_BASE) + s.code : null,
      phase: s.phase,
      you,
      waiting,
      host: s.kind === "private" && s.host === account,
      startsIn,
      seats,
      hand:
        h && v
          ? {
              n: h.n,
              ply: h.moves.length,
              turn: v.turn,
              turnLeft: Math.max(0, this.dueAt(v.turn) - now),
              turnTotal: this.dueAt(v.turn) - h.turnSince,
              trick: v.trick ? { cards: v.trick.cards, by: v.trick.by, kind: v.trick.kind } : null,
              passed: v.passed,
              finish: v.finish,
              mustInclude: v.mustInclude,
              played: v.played,
              history: v.history,
              mine: v.hand,
            }
          : null,
      last: h?.last ?? null,
      result: s.phase === "results" && h?.result ? h.result : null,
      stake: { on: this.env.TABLE_STAKES === "on", unit: rules.unit, hold: rules.hold, mine: staked ? staked.hold : 0, reason: h?.noStake[account] ?? null },
    };
  }
}
