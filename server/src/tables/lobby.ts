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
import { isRoom, RoomId } from "./config";

interface Listed {
  accounts: string[];
  /** Seats promised to players sent there but not yet reported (expire). */
  pending: { account: string; until: number }[];
  at: number;
}

type Rooms = Record<string, Record<string, Listed>>;

/** A table not heard from in this long is forgotten. */
const STALE_MS = 30 * 60_000;
const PENDING_MS = 30_000;

function tableId(room: RoomId): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const id = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "").slice(0, 10);
  return `p-${room}-${id}`;
}

export class TableLobby extends DurableObject<Env> {
  private rooms: Rooms | null = null;
  clockSkew = 0;

  private async load(): Promise<Rooms> {
    if (!this.rooms) this.rooms = (await this.ctx.storage.get<Rooms>("rooms")) ?? {};
    return this.rooms;
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const body = (await req.json()) as Record<string, unknown>;
    const rooms = await this.load();
    const now = Date.now() + this.clockSkew;
    if (url.pathname === "/report") {
      const room = String(body.room);
      const table = String(body.table);
      if (!isRoom(room)) return new Response("bad room", { status: 400 });
      const list = (rooms[room] ??= {});
      const accounts = Array.isArray(body.accounts) ? body.accounts.map(String) : [];
      if (body.closed || accounts.length === 0) delete list[table];
      else list[table] = { accounts, pending: (list[table]?.pending ?? []).filter((p) => p.until > now && !accounts.includes(p.account)), at: now };
      await this.ctx.storage.put("rooms", rooms);
      return Response.json({ ok: true });
    }
    if (url.pathname === "/assign") {
      const room = body.room;
      const account = String(body.account);
      const exclude = new Set(Array.isArray(body.exclude) ? body.exclude.map(String) : []);
      if (!isRoom(room)) return new Response("bad room", { status: 400 });
      const list = (rooms[room] ??= {});
      for (const [id, t] of Object.entries(list)) if (now - t.at > STALE_MS) delete list[id];
      // Already at a table of this room: back to it.
      for (const [id, t] of Object.entries(list)) {
        if (t.accounts.includes(account) && !exclude.has(id)) return Response.json({ table: id, resume: true });
      }
      let best: string | null = null;
      let bestCount = 0;
      for (const [id, t] of Object.entries(list)) {
        if (exclude.has(id)) continue;
        t.pending = t.pending.filter((p) => p.until > now);
        const n = t.accounts.length + t.pending.length;
        if (n < 4 && n > bestCount) {
          best = id;
          bestCount = n;
        }
      }
      const id = best ?? tableId(room);
      const entry = (list[id] ??= { accounts: [], pending: [], at: now });
      entry.pending.push({ account, until: now + PENDING_MS });
      await this.ctx.storage.put("rooms", rooms);
      return Response.json({ table: id, resume: false });
    }
    return new Response("not found", { status: 404 });
  }
}
