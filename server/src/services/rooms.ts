import type { Env } from "../index";
import { requireAccount } from "../auth/api";
import { ARENA_JOIN_PATH, ARENA_ROOMS_PATH, ARENA_SOCKET_END, ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from "../gen/proto";
import { arenaAddressKey, countSitting, limitIp, overIpLimit, tableBudgets } from "../limits/api";
import { LIMITS } from "../shared/config";
import { sha256 } from "../shared/crypto";
import { dailyLimitReached, HttpError, json } from "../shared/http";

const GAME = "bomb_factory";
const REFUSED: Record<string, string> = { room_full: "this room is full", playing: "a round is being played in this room", room_exists: "a room with this code exists; try again" };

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
 * POST /v1/arena/rooms {key}: opens a bomb arena room and admits its host.
 * POST /v1/arena/join {key, code}: admits the account to the room of that code.
 * Both answer `{room, ticket, socket}`: the room's code, a one-use ticket
 * and the path its socket opens on (docs/game-services.md, "The path of a
 * player"). `rooms` is the binding to the game service's rooms. In order:
 * the key, the address's hourly limits, a join's code, the day's count of
 * the arena's requests outside a round and a guest's address record
 * (`countSitting`), the lobby's cap of two tables and two hosted rooms, and
 * only then the room. Nothing is written before the hourly limits, and no
 * object is touched before the day's count.
 */
export async function arenaRooms(env: Env, rooms: DurableObjectNamespace, req: Request, key: string, b: Record<string, unknown>, path: string, now: number): Promise<Response> {
  const create = path === ARENA_ROOMS_PATH;
  if (!create && path !== ARENA_JOIN_PATH) throw new HttpError(404, "not_found");
  const account = await requireAccount(env, key);
  await limitIp(env, req, "arena-admit", LIMITS.arenaAdmitsPerIpHour, now);
  if (create) await limitIp(env, req, "arena-room", LIMITS.arenaRoomsPerIpHour, now);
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
  if (!(await countSitting(env.DB, { account: account.id, address: account.google_sub === null ? ipKey : null, line: tableBudgets(env).arenaOutside, now }))) {
    throw dailyLimitReached();
  }
  const lobby = env.LOBBY.get(env.LOBBY.idFromName("lobby"));
  const cap = (await (await lobby.fetch("https://lobby/check", { method: "POST", body: JSON.stringify({ account: account.id, table: create ? "" : `${GAME}:${code}`, creating: create }) })).json()) as { ok: boolean; error?: string };
  if (!cap.ok) throw new HttpError(409, cap.error ?? "too_many_tables", cap.error === "too_many_rooms" ? "you already host two open rooms" : "you are already at two tables");
  const res = await rooms.get(rooms.idFromName(code)).fetch("https://room/admit", { method: "POST", body: JSON.stringify({ account: account.id, name: account.nickname, keyHash: await sha256(key), ipKey, code, create }) });
  const data = (await res.json()) as { ticket?: unknown; error?: unknown };
  if (res.status === 200 && typeof data.ticket === "string" && /^[A-Za-z0-9_-]{24}$/.test(data.ticket)) return json({ room: code, ticket: data.ticket, socket: `${ARENA_ROOMS_PATH}/${code}${ARENA_SOCKET_END}` });
  if (res.status === 404) {
    await limitIp(env, req, "guess", LIMITS.codeGuessesPerIpHour + 1, now);
    throw new HttpError(404, "unknown_room", "no room has this code");
  }
  if (res.status === 409 && typeof data.error === "string" && Object.hasOwn(REFUSED, data.error)) throw new HttpError(409, data.error, REFUSED[data.error]);
  if (res.status === 429) throw new HttpError(429, "busy", "the room is busy; try again");
  throw new Error(`the room answered ${res.status}`);
}
