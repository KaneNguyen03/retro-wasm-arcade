import type { Env } from "../index";
import { requireAccount } from "../auth/api";
import { CLOSE_TABLES_FULL, TABLE_JOIN_PATH, TABLE_RESUME_PATH } from "../gen/proto";
import { countIp, dailyCap, dailyLimitOf, limitIp, overIpLimit, requestsSpent, sharesSpent, tableAddressKey, tablesFull, tablesStopped } from "../limits/api";
import { LIMITS } from "../shared/config";
import { sha256 } from "../shared/crypto";
import { dayOf } from "../shared/time";
import { dailyLimitReached, HttpError, json } from "../shared/http";
import { gameOfId, isBoardMode, isDuel, isGame, isRoom, isRoomCode, isTableId, newRoomCode, SHARE_BASE, shareLink } from "./config";
import type { AdmitRequest } from "./table";

function closedSocket(code: number, reason: string): Response {
  const [client, server] = Object.values(new WebSocketPair());
  server.accept();
  server.close(code, reason);
  return new Response(null, { status: 101, webSocket: client });
}

async function saysDailyLimit(res: Response): Promise<boolean> {
  if (res.status !== 503) return false;
  const body = (await res.clone().json().catch(() => null)) as { error?: unknown } | null;
  return body?.error === "daily_limit";
}

export async function tableSocket(req: Request, env: Env, id: string, cors: (res: Response) => Response): Promise<Response> {
  if (!isTableId(id) || req.headers.get("upgrade")?.toLowerCase() !== "websocket") {
    return cors(json({ error: "bad_request" }, 400));
  }
  const ticket = new URL(req.url).searchParams.get("ticket") || "";
  if (!/^[A-Za-z0-9_-]{32}$/.test(ticket)) {
    return cors(json({ error: "bad_ticket" }, 403));
  }
  const stub = env.TABLES.get(env.TABLES.idFromName(id));
  try {
    const res = await stub.fetch(new Request(`https://table/socket?ticket=${ticket}`, { headers: req.headers }));
    return (await saysDailyLimit(res)) ? closedSocket(CLOSE_TABLES_FULL, "daily limit") : res;
  } catch (e) {
    if (dailyLimitOf(e)) return closedSocket(CLOSE_TABLES_FULL, "daily limit");
    console.error("internal error", e instanceof Error ? e.message : String(e));
    return cors(json({ error: "internal" }, 500));
  }
}

function tableBusy(): HttpError {
  return new HttpError(503, "busy", "the table is busy; try again");
}

/** Asks a table to seat (or re-seat) the account; the answer carries a one-use socket ticket. */
async function admit(env: Env, a: AdmitRequest): Promise<{ status: number; data: Record<string, unknown> }> {
  const stub = env.TABLES.get(env.TABLES.idFromName(a.table));
  const res = await stub.fetch("https://table/admit", { method: "POST", body: JSON.stringify(a) });
  if (await saysDailyLimit(res)) throw dailyLimitReached();
  return { status: res.status, data: (await res.json()) as Record<string, unknown> };
}

function joined(env: Env, data: Record<string, unknown>): Response {
  const table = String(data.table);
  const code = typeof data.code === "string" ? data.code : null;
  return json({
    table,
    ticket: data.ticket,
    game: data.game ?? "tien_len",
    seat: data.seat,
    waiting: data.waiting,
    code,
    link: code ? shareLink(env.SHARE_BASE || SHARE_BASE, code, isGame(data.game) ? data.game : "tien_len", isBoardMode(data.mode) ? data.mode : undefined) : null,
    ...(data.game === "board" ? { mode: data.mode } : {}),
    ...(data.rules === undefined ? {} : { rules: data.rules }),
    socket: `/v1/tables/${table}/socket`,
  });
}

/**
 * POST /v1/tables/quick {room}: a seat at a public table of that room.
 * POST /v1/tables/rooms {room}: opens a private room (a short code to share).
 * POST /v1/tables/join {code}: joins a private room, or comes back to it.
 * POST /v1/tables/resume {table}: back to a table where this account sits.
 */
export async function tables(env: Env, req: Request, key: string, b: Record<string, unknown>, path: string, now: number): Promise<Response> {
  const account = await requireAccount(env, key);
  const room = path === TABLE_JOIN_PATH ? (typeof b.code === "string" ? b.code : "") : null;
  const heldAt = path === TABLE_RESUME_PATH ? b.table : null;
  if (path === TABLE_RESUME_PATH && !(typeof heldAt === "string" && isTableId(heldAt))) throw new HttpError(400, "bad_table");
  const resume = typeof heldAt === "string" && isTableId(heldAt) ? heldAt : null;
  const joinsSpent = room !== null && (await overIpLimit(env, req, "table", LIMITS.tableJoinsPerIpHour, now));
  const comeback = resume !== null || joinsSpent;
  await limitIp(env, req, comeback ? "resume" : "table", comeback ? LIMITS.tableResumesPerIpHour : LIMITS.tableJoinsPerIpHour, now);
  const name = account.nickname;
  if (b.game !== undefined && !isGame(b.game)) throw new HttpError(400, "bad_game");
  const game = isGame(b.game) ? b.game : "tien_len";
  if (game === "board" && (env.TABLE_BOARD !== "on" || path === "/v1/tables/quick")) throw new HttpError(400, "bad_game");
  if (isDuel(game) && (env.TABLE_DUEL !== "on" || path === "/v1/tables/quick")) throw new HttpError(400, "bad_game");
  if ((game === "board" || isDuel(game)) && b.seats !== undefined) throw new HttpError(400, "bad_seats");
  if (b.seats !== undefined && (!Number.isInteger(b.seats) || Number(b.seats) < 2 || Number(b.seats) > 6)) throw new HttpError(400, "bad_seats");
  // The table keeps the key's hash (never the key) to notice a revocation,
  // and the address's salted hash (IPv6 by /56; never the address) for the
  // daily hands cap per address.
  const keyHash = await sha256(key);
  const ipKey = await tableAddressKey(env, req, now);
  const ipDay = dayOf(now);
  const guest = account.google_sub === null;
  const share = await requestsSpent(env, account.id, guest, ipKey, now, resume !== null || room !== null);
  if (share === "refused") throw sharesSpent(env, guest);
  const capped = (resume !== null ? null : joinsSpent ? new HttpError(429, "rate_limited", "too many table requests from this address; try again later") : await dailyCap(env, account.id, guest, ipKey, now)) ?? (share === "over" && room !== null ? sharesSpent(env, guest) : null);
  if (capped && room === null) throw capped;
  if ((resume !== null || capped) && (await tablesStopped(env, now))) throw tablesFull();
  const lobby = env.LOBBY.get(env.LOBBY.idFromName("lobby"));
  // One account, at most two tables at once and two private rooms hosted.
  const allowed = async (table: string, creating = false) => {
    const r = (await (await lobby.fetch("https://lobby/check", { method: "POST", body: JSON.stringify({ account: account.id, table, creating }) })).json()) as { ok: boolean; error?: string };
    if (!r.ok) throw new HttpError(409, r.error ?? "too_many_tables", r.error === "too_many_rooms" ? "you already host two open rooms" : "you are already at two tables");
  };
  if (path === "/v1/tables/quick") {
    if (!isRoom(b.room)) throw new HttpError(400, "bad_room");
    const exclude: string[] = [];
    const tries = 4;
    let limited = 0;
    for (let attempt = 0; attempt < tries; attempt++) {
      const pick = (await (await lobby.fetch("https://lobby/assign", { method: "POST", body: JSON.stringify({ room: b.room, game, account: account.id, exclude, ip: ipKey }) })).json()) as { table: string; error?: string; checked?: boolean };
      if (pick.error) throw new HttpError(409, pick.error, "you are already at two tables");
      if (!pick.checked) await allowed(pick.table);
      const r = await admit(env, { account: account.id, name, kind: "public", game, room: b.room, table: pick.table, keyHash, ipKey, ipDay, guest, lobby: pick.checked ? 1 : 2 }).catch((e: unknown) => {
        if (!(e instanceof HttpError && e.code === "daily_limit")) throw e;
        limited += 1;
        return null;
      });
      if (r?.status === 200) return joined(env, r.data);
      if (r?.status === 429) throw tablesFull();
      exclude.push(pick.table);
    }
    if (limited === tries) throw dailyLimitReached();
    throw new HttpError(503, "no_table", "no table could take you; try again");
  }
  if (path === "/v1/tables/rooms") {
    if (!isRoom(b.room)) throw new HttpError(400, "bad_room");
    if (game === "board" && !isBoardMode(b.mode)) throw new HttpError(400, "bad_mode");
    await allowed("", true);
    await limitIp(env, req, "room", LIMITS.roomsPerIpHour, now);
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = newRoomCode();
      const r = await admit(env, { account: account.id, name, kind: "private", game, size: b.seats === undefined ? undefined : Number(b.seats), mode: isBoardMode(b.mode) ? b.mode : undefined, room: b.room, table: `r-${code}`, code, create: true, keyHash, ipKey, ipDay, guest, lobby: attempt === 0 ? 1 : 0 });
      if (r.status === 200) return joined(env, r.data);
      if (r.status !== 409) throw new HttpError(r.status, String(r.data.error ?? "table_error"));
    }
    throw new HttpError(503, "no_code", "try again");
  }
  if (room !== null) {
    const code = room.replace(/[a-z]/g, (c) => c.toUpperCase());
    // Past the wrong-code limit, every code is refused, so guessing learns nothing.
    if (await overIpLimit(env, req, "guess", LIMITS.codeGuessesPerIpHour, now)) {
      throw new HttpError(429, "rate_limited", "too many wrong room codes from this address; try again later");
    }
    if (!isRoomCode(code)) {
      await limitIp(env, req, "guess", LIMITS.codeGuessesPerIpHour + 1, now);
      throw new HttpError(404, "unknown_room", "no room has this code");
    }
    await allowed(`r-${code}`);
    if (capped) {
      const back = await admit(env, { account: account.id, name, kind: "private", game: b.game === undefined ? undefined : game, room: "standard", table: `r-${code}`, code, resumeOnly: true, keyHash, ipKey, ipDay, guest, overShare: share === "over", lobby: 1 });
      if (back.status === 200) {
        if (joinsSpent && !back.data.reused) await countIp(env, req, "table", now);
        return joined(env, back.data);
      }
      if (back.status === 503) throw tableBusy();
      if (back.status === 404 && back.data.error === "unknown_room") await limitIp(env, req, "guess", LIMITS.codeGuessesPerIpHour + 1, now);
      throw capped;
    }
    // The room's tier is the host's choice; the table keeps it, so any value does here.
    const r = await admit(env, { account: account.id, name, kind: "private", game: b.game === undefined ? undefined : game, room: "standard", table: `r-${code}`, code, keyHash, ipKey, ipDay, guest, lobby: 1 });
    if (r.status === 200) return joined(env, r.data);
    if (r.status === 429) throw r.data.error === "daily_hands" || r.data.error === "guest_share" ? new HttpError(429, String(r.data.error), "that is all the hands for today") : tablesFull();
    if (r.status === 503) throw tableBusy();
    if (r.status === 404) await limitIp(env, req, "guess", LIMITS.codeGuessesPerIpHour + 1, now);
    const err = String(r.data.error ?? "table_error");
    throw new HttpError(r.status, err, r.status === 404 ? "no room has this code" : err === "removed" ? "the host removed you from this room" : err === "wrong_game" ? "this code is for another game" : "this room is full");
  }
  if (resume !== null) {
    const id = resume;
    const kind = id.startsWith("r-") ? "private" : "public";
    const roomId = kind === "public" ? id.split("-")[1] : "standard";
    if (!isRoom(roomId)) throw new HttpError(404, "not_seated");
    const r = await admit(env, { account: account.id, name, kind, game: gameOfId(id) ?? undefined, room: roomId, table: id, code: kind === "private" ? id.slice(2) : null, resumeOnly: true, keyHash, ipKey, ipDay, guest, overShare: share === "over" });
    if (r.status === 200) {
      if (!r.data.reused) await countIp(env, req, "table", now);
      return joined(env, r.data);
    }
    if (r.status === 429) throw r.data.error === "daily_hands" || r.data.error === "guest_share" ? new HttpError(429, String(r.data.error), "that is all the hands for today") : tablesFull();
    if (r.status === 503) throw tableBusy();
    throw new HttpError(404, "not_seated", "you no longer have a seat at this table");
  }
  throw new HttpError(404, "not_found");
}
