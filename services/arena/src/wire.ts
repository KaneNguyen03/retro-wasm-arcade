import { ARENA_BOT_TAKES, ARENA_INPUT_CODES, ARENA_ROUND_TICKS, ARENA_SEATS, ARENA_SEND_WINDOW, ARENA_TICK_CODES } from "../../../server/src/gen/proto";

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

function parsed(raw: string): Record<string, unknown> | null {
  if (raw.length > 200) return null;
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
