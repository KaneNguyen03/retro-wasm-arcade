import type { Env } from "../index";
import { requireAccount } from "../auth/api";
import { ARENA_JOIN_PATH, ARENA_ROOMS_PATH, ARENA_SOCKET_END, ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from "../gen/proto";
import { arenaAddressKey, countOutside, dailyLimitOf, limitIp, overIpLimit, recordAddress, tableBudgets, TABLE_LIMITS, uncountOutside } from "../limits/api";
import { HOUR_MS, LIMITS } from "../shared/config";
import { sha256 } from "../shared/crypto";
import { dailyLimitReached, HttpError, json } from "../shared/http";

const GAME = "bomb_factory";
// Only the first get of an object places it, and the hint is a wish: https://developers.cloudflare.com/durable-objects/reference/data-location/#provide-a-location-hint
const ROOM_NEAR: DurableObjectLocationHint = "apac-se";
const REFUSED: Record<string, string> = { room_full: "this room is full", playing: "a round is being played in this room", room_exists: "a room with this code exists; try again", old_page: "this page is older than the room; reload it" };

function newCode(): string {
  const [letters, bytes] = [ROOM_CODE_ALPHABET.length, new Uint8Array(ROOM_CODE_LENGTH)];
  let out = "";
  while (out.length < ROOM_CODE_LENGTH) {
    crypto.getRandomValues(bytes);
    for (const b of bytes) if (b < 256 - (256 % letters) && out.length < ROOM_CODE_LENGTH) out += ROOM_CODE_ALPHABET[b % letters];
  }
  return out;
}

/**
 * POST /v1/arena/rooms {key, v}: opens a bomb arena room and admits its host.
 * POST /v1/arena/join {key, code, v}: admits the account to the room of that code.
 * `v` is the page's wire (proto `ARENA_WIRE_VERSION`), passed to the room as
 * it came when it is a whole number from 0 to 255, else as null: the room
 * refuses any other wire than its own (`old_page`). For a new room the
 * lobby's hold is given back then, as for a code the room does not know; a
 * join keeps it, since an earlier join of the same table may hold a ticket
 * it promised.
 * Both answer `{room, ticket, socket}`: the room's code, a one-use ticket
 * and the path its socket opens on (docs/game-services.md, "The path of a
 * player"). `rooms` is the binding to the game service's rooms. In order:
 * the key, the address's hourly limits (by the IPv6 /56, the key its daily
 * shares count by; wrong codes by the /64, as the card tables count
 * them), a join's code, the day's count of
 * the arena's requests outside a round and its address's part
 * (`countOutside`), the lobby's cap of two tables and two hosted rooms, and
 * only then the room. The lobby holds the seat it passes
 * (`SEAT_PROMISE_MS`), so admits raced inside a ticket's life count each
 * other; a code the room does not know gives that promise back. Nothing
 * is written before the hourly limits, and no
 * object is touched before the day's count. A guest's address record is
 * written only when the room has taken the admit; a linked account's
 * address key is not sent to the room.
 */
export async function arenaRooms(env: Env, rooms: DurableObjectNamespace, req: Request, key: string, b: Record<string, unknown>, path: string, now: number): Promise<Response> {
  const create = path === ARENA_ROOMS_PATH;
  if (!create && path !== ARENA_JOIN_PATH) throw new HttpError(404, "not_found");
  const account = await requireAccount(env, key);
  await limitIp(env, req, "arena-admit", LIMITS.arenaAdmitsPerIpHour, now, HOUR_MS, "network");
  if (create) await limitIp(env, req, "arena-room", LIMITS.arenaRoomsPerIpHour, now, HOUR_MS, "network");
  const code = create ? newCode() : (typeof b.code === "string" ? b.code : "").replace(/[a-z]/g, (c) => c.toUpperCase());
  if (!create) {
    if (await overIpLimit(env, req, "guess", LIMITS.codeGuessesPerIpHour, now)) {
      throw new HttpError(429, "rate_limited", "too many wrong room codes from this address; try again later");
    }
    if (code.length !== ROOM_CODE_LENGTH || ![...code].every((c) => ROOM_CODE_ALPHABET.includes(c))) {
      await limitIp(env, req, "guess", LIMITS.codeGuessesPerIpHour + 1, now);
      throw new HttpError(404, "unknown_room", "no room has this code");
    }
  }
  const ipKey = await arenaAddressKey(env, req, now);
  const guest = account.google_sub === null;
  if (!(await countOutside(env.DB, { cost: TABLE_LIMITS.arenaAdmitRequests, line: tableBudgets(env).arenaOutside, address: ipKey, now }))) {
    throw dailyLimitReached();
  }
  const lobby = env.LOBBY.get(env.LOBBY.idFromName("lobby"));
  const cap = (await (await lobby.fetch("https://lobby/check", { method: "POST", body: JSON.stringify({ account: account.id, table: `${GAME}:${code}`, creating: create, hold: true }) })).json()) as { ok: boolean; error?: string };
  if (!cap.ok) throw new HttpError(409, cap.error ?? "too_many_tables", cap.error === "too_many_rooms" ? "you already host two open rooms" : "you are already at two tables");
  const res = await rooms.get(rooms.idFromName(code), create ? { locationHint: ROOM_NEAR } : undefined).fetch("https://room/admit", { method: "POST", body: JSON.stringify({ account: account.id, name: account.nickname, keyHash: await sha256(key), ipKey: guest ? ipKey : null, code, create, v: Number.isInteger(b.v) && (b.v as number) >= 0 && (b.v as number) <= 255 ? b.v : null }) });
  const data = (await res.json()) as { ticket?: unknown; error?: unknown };
  if (res.status === 200 && typeof data.ticket === "string" && /^[A-Za-z0-9_-]{24}$/.test(data.ticket)) {
    if (guest) await recordAddress(env.DB, account.id, ipKey, now);
    return json({ room: code, ticket: data.ticket, socket: `${ARENA_ROOMS_PATH}/${code}${ARENA_SOCKET_END}` });
  }
  const old = res.status === 409 && data.error === "old_page";
  if (res.status === 404 || (old && create)) await lobby.fetch("https://lobby/release", { method: "POST", body: JSON.stringify({ account: account.id, table: `${GAME}:${code}` }) }).catch(() => undefined);
  if (old) throw new HttpError(409, "old_page", REFUSED.old_page);
  if (res.status === 404) {
    await limitIp(env, req, "guess", LIMITS.codeGuessesPerIpHour + 1, now);
    throw new HttpError(404, "unknown_room", "no room has this code");
  }
  if (res.status === 409 && typeof data.error === "string" && Object.hasOwn(REFUSED, data.error)) throw new HttpError(409, data.error, REFUSED[data.error]);
  if (res.status === 429) throw new HttpError(429, "busy", "the room is busy; try again");
  throw new Error(`the room answered ${res.status}`);
}

/**
 * GET /v1/arena/rooms/<code>/socket?ticket=...: a room's socket, passed on
 * to the room untouched (a 101 answer's headers cannot be changed), as a
 * card table's is. In order, before a room is touched: an upgrade and the
 * code's shape, the ticket's shape, the arena's presence, the address's
 * hourly limit (by the IPv6 /56), and the day's count of the arena's requests outside a
 * round with its address's part, which a socket the room refuses gets back
 * but for 1. The room is asked for `/socket` with the
 * ticket alone, in a URL written here, and with one header, `upgrade`: no
 * part of the client's path, query or headers goes on, so the room never
 * sees an address. The room's answer comes back as it is. A browser sees no
 * status of a refused upgrade: the page asks for a ticket again, and the
 * admit says why.
 */
export async function arenaSocket(req: Request, env: Env, code: string, now: number, cors: (res: Response) => Response): Promise<Response> {
  try {
    const ticket = new URL(req.url).searchParams.get("ticket") ?? "";
    if (req.headers.get("upgrade")?.toLowerCase() !== "websocket" || code.length !== ROOM_CODE_LENGTH || ![...code].every((c) => ROOM_CODE_ALPHABET.includes(c))) throw new HttpError(400, "bad_request");
    if (!/^[A-Za-z0-9_-]{24}$/.test(ticket)) throw new HttpError(403, "bad_ticket");
    if (!env.ARENA_ROOMS) throw new HttpError(503, "arena_off", "the bomb arena is not switched on");
    await limitIp(env, req, "arena-socket", LIMITS.arenaSocketsPerIpHour, now, HOUR_MS, "network");
    const address = await arenaAddressKey(env, req, now);
    if (!(await countOutside(env.DB, { cost: TABLE_LIMITS.arenaSocketRequests, line: tableBudgets(env).arenaOutside, address, now }))) throw dailyLimitReached();
    const res = await env.ARENA_ROOMS.get(env.ARENA_ROOMS.idFromName(code)).fetch(new Request(`https://room/socket?ticket=${ticket}`, { headers: { upgrade: "websocket" } }));
    if (res.status !== 101) await uncountOutside(env.DB, { cost: TABLE_LIMITS.arenaSocketRequests - 1, address, now }).catch(() => undefined);
    return res;
  } catch (e) {
    const known = e instanceof HttpError ? e : dailyLimitOf(e) ? dailyLimitReached() : null;
    if (!known) console.error("internal error", e instanceof Error ? e.message : String(e));
    return cors(json(known ? { error: known.code, message: known.message } : { error: "internal" }, known ? known.status : 500));
  }
}
