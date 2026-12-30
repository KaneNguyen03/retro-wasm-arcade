import { ARENA_ANIMALS, ARENA_BOT_TAKES, ARENA_INPUT_CODES, ARENA_MAPS, ARENA_RANDOM_MAP, ARENA_ROUND_TICKS, ARENA_SEATS, ARENA_SEND_WINDOW, ARENA_TICK_CODES } from "../../../server/src/gen/proto";

/** What a seat's client sends (proto `ArenaInput`): its codes for one send window, its hash at a tick, or both. */
export interface ArenaInput {
  codes: number[] | null;
  hash: { tick: number; hash: string } | null;
}

/** The room's packet for one tick (proto `ArenaTick`). */
export interface ArenaTick {
  n: number;
  codes: number[];
  random: number;
}

/** What a room sends its seats besides the tick (proto `ArenaRoomMsg`), with the wire's keys in the wire's order. */
export type RoomMsg =
  | { t: "room"; code: string; host: boolean; you: number; seats: { seat: number; name: string; animal: number }[]; playing: boolean; map: number }
  | { t: "step"; k: number }
  | { t: "refused"; reason: string }
  | { t: "count"; ms: number; players: number; index: number; map: number; animals: number[] }
  | { t: "over"; n: number }
  | { t: "void" }
  | { t: "end"; ranks: number[] };

const across = (d: number) => d === 3 || d === 4;
const along = (d: number) => d === 1 || d === 2;

/** A client's code (proto `arena_is_input`): the direction held, if any, on the other axis from the one pressed. */
export function isInput(code: number): boolean {
  const [dir, held] = [code % 5, Math.floor(code / 5) % 5];
  return Number.isInteger(code) && code >= 0 && code < ARENA_INPUT_CODES && (held === 0 || (across(dir) && along(held)) || (along(dir) && across(held)));
}

/** A code a room's tick may hold for a seat that plays (proto `arena_is_tick_code`). */
export function isTickCode(code: number): boolean {
  return isInput(code) || (code >= ARENA_BOT_TAKES && code < ARENA_TICK_CODES);
}

const digits = (codes: number[]) => codes.map((c) => String(c).padStart(2, "0")).join("");

function codesOf(text: string, n: number, ok: (code: number) => boolean): number[] | null {
  if (!new RegExp(`^[0-9]{${2 * n}}$`).test(text)) return null;
  const codes = Array.from({ length: n }, (_, i) => Number(text.slice(2 * i, 2 * i + 2)));
  return codes.every(ok) ? codes : null;
}

function parsed(raw: string, most = 200): Record<string, unknown> | null {
  if (raw.length > most) return null;
  try {
    const m = JSON.parse(raw) as unknown;
    return m !== null && typeof m === "object" && !Array.isArray(m) ? (m as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function inputJson(input: ArenaInput): string {
  return `{"t":"in","i":"${input.codes ? digits(input.codes) : ""}"${input.hash ? `,"k":${input.hash.tick},"h":"${input.hash.hash}"` : ""}}`;
}

export function tickJson(tick: ArenaTick): string {
  return `{"t":"tick","n":${tick.n},"i":"${digits(tick.codes.map((c) => (isTickCode(c) ? c : 0)))}","r":${tick.random}}`;
}

/**
 * A client's message, only as its writer (proto `ArenaInput::write_json`)
 * writes one: the same keys in the same order, numbers as numbers, a code
 * no honest client writes (a same-axis pair, anything 50 or more) refused.
 * Anything else is null.
 */
export function readInput(raw: string): ArenaInput | null {
  const m = parsed(raw);
  if (!m || m.t !== "in" || typeof m.i !== "string") return null;
  const codes = m.i === "" ? null : codesOf(m.i, ARENA_SEND_WINDOW, isInput);
  if (m.i !== "" && !codes) return null;
  const reported = "k" in m || "h" in m;
  if (reported && !(Number.isInteger(m.k) && (m.k as number) >= 1 && (m.k as number) <= ARENA_ROUND_TICKS && typeof m.h === "string" && /^[0-9a-f]{16}$/.test(m.h))) return null;
  const input = { codes, hash: reported ? { tick: m.k as number, hash: m.h as string } : null };
  return (codes || input.hash) && inputJson(input) === raw ? input : null;
}

/** A room's tick packet, only as `tickJson` writes one; anything else is null. */
export function readTick(raw: string): ArenaTick | null {
  const m = parsed(raw);
  if (!m || m.t !== "tick" || !Number.isInteger(m.n) || (m.n as number) < 0 || (m.n as number) >= ARENA_ROUND_TICKS) return null;
  if (typeof m.i !== "string" || !Number.isInteger(m.r) || (m.r as number) < 0 || (m.r as number) > 0xffffffff) return null;
  const codes = codesOf(m.i, ARENA_SEATS, isTickCode);
  const tick = codes ? { n: m.n as number, codes, random: m.r as number } : null;
  return tick && tickJson(tick) === raw ? tick : null;
}

const whole = (x: unknown, least: number, most: number) => Number.isInteger(x) && (x as number) >= least && (x as number) <= most;

/** The host's pick of map (proto `ArenaPick`): a map below `ARENA_MAPS` or `ARENA_RANDOM_MAP`, only as its writer writes it; anything else, an unknown map among it, is null. */
export function readPick(raw: string): { map: number } | null {
  const m = parsed(raw);
  return m && m.t === "pick" && whole(m.map, 0, ARENA_RANDOM_MAP) && `{"t":"pick","map":${m.map}}` === raw ? { map: m.map as number } : null;
}

/** A seat's choice of animal (proto `ArenaAnimal`): an animal below `ARENA_ANIMALS` and nothing else, only as its writer writes it; anything else, an unknown animal or a key more among it, is null. */
export function readAnimal(raw: string): { id: number } | null {
  const m = parsed(raw);
  return m && m.t === "animal" && whole(m.id, 0, ARENA_ANIMALS - 1) && `{"t":"animal","id":${m.id}}` === raw ? { id: m.id as number } : null;
}

/** The host's start (proto `ArenaStart`), only as its writer writes it; anything else is null. */
export function readStart(raw: string): { bots: number } | null {
  const m = parsed(raw);
  return m && m.t === "start" && whole(m.bots, 0, ARENA_SEATS - 1) && `{"t":"start","bots":${m.bots}}` === raw ? { bots: m.bots as number } : null;
}

function roomMsgOf(m: Record<string, unknown>): RoomMsg | null {
  const text = (x: unknown, shape: RegExp) => typeof x === "string" && shape.test(x);
  const flags = typeof m.host === "boolean" && typeof m.playing === "boolean";
  const seats = Array.isArray(m.seats) ? m.seats.map((s) => ({ seat: s?.seat, name: s?.name, animal: s?.animal })) : [];
  const animal = (x: unknown) => whole(x, 0, ARENA_ANIMALS - 1);
  const animals = Array.isArray(m.animals) ? m.animals : [];
  const ranks = Array.isArray(m.ranks) ? m.ranks : [];
  switch (m.t) {
    case "room": {
      const seated = seats.length > 0 && seats.every((s, i) => whole(s.seat, i > 0 ? seats[i - 1].seat + 1 : 0, ARENA_SEATS - 1) && typeof s.name === "string" && s.name.length <= 24 && animal(s.animal));
      const ok = seated && flags && text(m.code, /^[A-Za-z0-9_-]{1,40}$/) && whole(m.you, 0, ARENA_SEATS - 1) && whole(m.map, 0, ARENA_RANDOM_MAP);
      return ok ? { t: "room", code: m.code as string, host: m.host as boolean, you: m.you as number, seats, playing: m.playing as boolean, map: m.map as number } : null;
    }
    case "step":
      return whole(m.k, 1, ARENA_ROUND_TICKS) ? { t: "step", k: m.k as number } : null;
    case "refused":
      return text(m.reason, /^[a-z_]{1,32}$/) ? { t: "refused", reason: m.reason as string } : null;
    case "count":
      return whole(m.ms, 0, 0xffffffff) && whole(m.players, 2, ARENA_SEATS) && whole(m.index, 0, (m.players as number) - 1) && whole(m.map, 0, ARENA_MAPS - 1) && animals.length === m.players && animals.every(animal)
        ? { t: "count", ms: m.ms as number, players: m.players as number, index: m.index as number, map: m.map as number, animals }
        : null;
    case "over":
      return whole(m.n, 1, ARENA_ROUND_TICKS) ? { t: "over", n: m.n as number } : null;
    case "void":
      return { t: "void" };
    case "end":
      return ranks.length >= 2 && ranks.length <= ARENA_SEATS && ranks.every((r) => whole(r, 1, ranks.length)) ? { t: "end", ranks } : null;
  }
  return null;
}

/**
 * A room's message, only as its `say` writes one (`JSON.stringify` of a
 * `RoomMsg`) and proto's `ArenaRoomMsg` reads it: no key more or less, the
 * keys in their order, numbers as numbers. Anything else is null.
 */
export function readRoomMsg(raw: string): RoomMsg | null {
  const m = parsed(raw, 1_000);
  const msg = m && roomMsgOf(m);
  return msg && JSON.stringify(msg) === raw ? msg : null;
}
