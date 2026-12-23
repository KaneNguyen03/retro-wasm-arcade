// Quick join for public tables: one Durable Object ("lobby") that knows which
// public tables have players and free seats, per room. Players never choose
// a public table or their tablemates (against chip dumping): the lobby puts
// them at the open table with the most players, or opens a new one.
//
// Tables report who sits there (tables/table.ts, report()) whenever that
// changes; the lobby keeps one storage key per room. Its knowledge can lag a
// moment behind the tables: a table that turns out full answers 409 and the
// Worker asks again, leaving that table out.

import { DurableObject } from "cloudflare:workers";
import type { Env } from "../index";
import { ACCOUNT_LIMITS, GameId, isGame, isRoom, RoomId, SEAT_PROMISE_MS, SEATS, STALE_MS } from "./config";

interface Listed {
  accounts: string[];
  /** Seats promised to players sent there but not yet reported (expire). */
  pending: { account: string; until: number }[];
  at: number;
  /** Salted address hashes of recent joins, so a burst from one address spreads out. */
  ips?: { ip: string; until: number }[];
}

/** Joins from one address within this long are not seated at the same public table. */
const SAME_IP_MS = 60_000;

type Rooms = Record<string, Record<string, Listed>>;

/** Every live table (public and private): who sits there, who hosts it. */
type Live = Record<string, { accounts: string[]; host: string | null; at: number }>;

/** Seats a check held (`hold`) for an account at a table no report has named it at yet; `host` when it made the room. */
type Promised = { table: string; account: string; host: boolean; until: number }[];

const PENDING_MS = 30_000;

function tableId(room: RoomId, game: GameId): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const id = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "").slice(0, 10);
  return `${game === "poker" ? "h" : "p"}-${room}-${id}`;
}

export class TableLobby extends DurableObject<Env> {
  private rooms: Rooms | null = null;
  private live: Live | null = null;
  private promised: Promised | null = null;
  clockSkew = 0;

  private async load(): Promise<Rooms> {
    if (!this.rooms) this.rooms = (await this.ctx.storage.get<Rooms>("rooms")) ?? {};
    if (!this.live) this.live = (await this.ctx.storage.get<Live>("live")) ?? {};
    if (!this.promised) this.promised = (await this.ctx.storage.get<Promised>("promised")) ?? [];
    return this.rooms;
  }

  /** Tables (other than `except`) where the account sits or is promised a seat, and private rooms it hosts or was promised as their maker; a table counts once. */
  private holdings(account: string, except: string, now: number): { tables: number; rooms: number } {
    const [tables, rooms] = [new Set<string>(), new Set<string>()];
    for (const [id, t] of Object.entries(this.live!)) {
      if (now - t.at > STALE_MS) {
        delete this.live![id];
        continue;
      }
      if (id === except) continue;
      if (t.accounts.includes(account)) tables.add(id);
      if (t.host === account) rooms.add(id);
    }
    for (const p of this.promised!) {
      if (p.account !== account || p.table === except || p.until <= now) continue;
      tables.add(p.table);
      if (p.host) rooms.add(p.table);
    }
    return { tables: tables.size, rooms: rooms.size };
  }

  private async release(drop: (p: Promised[number]) => boolean): Promise<void> {
    const kept = this.promised!.filter((p) => !drop(p));
    if (kept.length === this.promised!.length) return;
    this.promised = kept;
    await this.ctx.storage.put("promised", kept);
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const body = (await req.json()) as Record<string, unknown>;
    const rooms = await this.load();
    const now = Date.now() + this.clockSkew;
    if (url.pathname === "/report") {
      if (body.game === "lantern_quays" && body.kind !== "private") return new Response("bad game", { status: 400 });
      const room = String(body.room);
      const table = String(body.table);
      if (!isRoom(room)) return new Response("bad room", { status: 400 });
      const accounts0 = Array.isArray(body.accounts) ? body.accounts.map(String) : [];
      if (body.closed || (accounts0.length === 0 && !body.host)) delete this.live![table];
      else this.live![table] = { accounts: accounts0, host: typeof body.host === "string" ? body.host : null, at: now };
      await this.ctx.storage.put("live", this.live);
      await this.release((p) => p.table === table && (body.closed === true || accounts0.includes(p.account)));
      if (body.kind === "private") return Response.json({ ok: true });
      const game: GameId = isGame(body.game) ? body.game : "tien_len";
      const key = game === "poker" ? `poker:${room}` : room;
      const list = (rooms[key] ??= {});
      const accounts = Array.isArray(body.accounts) ? body.accounts.map(String) : [];
      if (body.closed || accounts.length === 0) delete list[table];
      else list[table] = { accounts, pending: (list[table]?.pending ?? []).filter((p) => p.until > now && !accounts.includes(p.account)), at: now, ips: (list[table]?.ips ?? []).filter((x) => x.until > now) };
      await this.ctx.storage.put("rooms", rooms);
      return Response.json({ ok: true });
    }
    if (url.pathname === "/check") {
      // Before a join: one account may sit at ACCOUNT_LIMITS.tables tables
      // and host ACCOUNT_LIMITS.rooms private rooms at once.
      const [account, table] = [String(body.account), String(body.table ?? "")];
      const h = this.holdings(account, table, now);
      if (body.creating && h.rooms >= ACCOUNT_LIMITS.rooms) return Response.json({ ok: false, error: "too_many_rooms" });
      if (h.tables >= ACCOUNT_LIMITS.tables) return Response.json({ ok: false, error: "too_many_tables" });
      if (body.hold === true) {
        const same = (p: Promised[number]) => p.table === table && p.account === account;
        const host = body.creating === true || this.promised!.some((p) => same(p) && p.host && p.until > now);
        this.promised = [...this.promised!.filter((p) => p.until > now && !same(p)), { table, account, host, until: now + SEAT_PROMISE_MS }];
        await this.ctx.storage.put("promised", this.promised);
      }
      return Response.json({ ok: true });
    }
    if (url.pathname === "/release") {
      await this.release((p) => p.table === String(body.table) && p.account === String(body.account));
      return Response.json({ ok: true });
    }
    if (url.pathname === "/assign") {
      if (body.game === "lantern_quays") return new Response("bad game", { status: 400 });
      const room = body.room;
      const account = String(body.account);
      const exclude = new Set(Array.isArray(body.exclude) ? body.exclude.map(String) : []);
      if (!isRoom(room)) return new Response("bad room", { status: 400 });
      const game: GameId = isGame(body.game) ? body.game : "tien_len";
      const key = game === "poker" ? `poker:${room}` : room;
      const list = (rooms[key] ??= {});
      for (const [id, t] of Object.entries(list)) if (now - t.at > STALE_MS) delete list[id];
      const capped = (table: string) => this.holdings(account, table, now).tables >= ACCOUNT_LIMITS.tables;
      // Already at a table of this room: back to it.
      for (const [id, t] of Object.entries(list)) {
        if (t.accounts.includes(account) && !exclude.has(id)) return Response.json(capped(id) ? { error: "too_many_tables" } : { table: id, resume: true, checked: true });
      }
      // Any open table with a free seat, at random (not "the fullest", which
      // seats back-to-back joiners together), and never one an account from
      // the same address joined a moment ago (puppets feeding one account;
      // the coin caps in escrow.ts bound what is left).
      const ip = typeof body.ip === "string" ? body.ip : "";
      const open: string[] = [];
      for (const [id, t] of Object.entries(list)) {
        if (exclude.has(id)) continue;
        t.pending = t.pending.filter((p) => p.until > now);
        t.ips = (t.ips ?? []).filter((x) => x.until > now);
        const n = t.accounts.length + t.pending.length;
        if (n >= 1 && n < SEATS[game] && !(ip && t.ips.some((x) => x.ip === ip))) open.push(id);
      }
      const pickBytes = new Uint32Array(1);
      crypto.getRandomValues(pickBytes);
      const id = open.length > 0 ? open[pickBytes[0] % open.length] : tableId(room, game);
      if (capped(id)) return Response.json({ error: "too_many_tables" });
      const entry = (list[id] ??= { accounts: [], pending: [], at: now });
      entry.pending.push({ account, until: now + PENDING_MS });
      if (ip) (entry.ips ??= []).push({ ip, until: now + SAME_IP_MS });
      await this.ctx.storage.put("rooms", rooms);
      return Response.json({ table: id, resume: false, checked: true });
    }
    return new Response("not found", { status: 404 });
  }
}
