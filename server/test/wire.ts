import { env } from "cloudflare:test";

type Line = Record<string, unknown>;

let tape: { lines: Line[]; step: number; sockets: number } | null = null;

function payload(data: unknown): unknown {
  if (typeof data === "string") return data;
  const view = data as ArrayBufferView;
  return { binary: Array.from(data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(view.buffer, view.byteOffset, view.byteLength)) };
}

/** Starts a recording: every call, socket and test step until `endWire`. */
export function beginWire(): void {
  tape = { lines: [], step: 0, sockets: 0 };
}

/** A test step a replay needs: the clock held or moved, an alarm run, how a table deals. */
export function wireControl(control: Record<string, unknown>): void {
  if (tape) tape.lines.push({ dir: "control", step: ++tape.step, ...control });
}

/** One HTTP exchange with the Worker; `at` is the request's clock less the tests' NOW. */
export function wireHttp(route: string, req: { at: number; ip: string; key?: string; origin?: string | null; body?: unknown }, res: { status: number; text: string }): void {
  if (!tape) return;
  const step = ++tape.step;
  const body = req.body === undefined ? null : typeof req.body === "string" ? req.body : JSON.stringify(req.body);
  tape.lines.push({ dir: "req", step, route, at: req.at, ip: req.ip, auth: req.key ?? null, origin: req.origin ?? null, payload: body });
  tape.lines.push({ dir: "res", step, route, status: res.status, payload: res.text });
}

/** A socket opened through the Worker; what it says is recorded into the recording it was opened in. */
export function wireSocket(route: string, status: number) {
  const rec = tape;
  const sock = rec ? ++rec.sockets : 0;
  rec?.lines.push({ dir: "open", step: ++rec.step, sock, route, status });
  return {
    up: (data: unknown) => void rec?.lines.push({ dir: "up", step: ++rec.step, sock, payload: payload(data) }),
    down: (data: unknown) => void rec?.lines.push({ dir: "down", sock, payload: payload(data) }),
    close: (by: "client" | "server", code: number, reason: string) =>
      void rec?.lines.push(by === "client" ? { dir: "close", step: ++rec.step, sock, by, code, reason } : { dir: "close", sock, by, code, reason }),
  };
}

function slug(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 100)
    .replace(/-$/, "");
}

/**
 * Ends the recording and hands it to the `WIRE` binding (test/wire-fixtures.mjs),
 * which compares a golden or writes one; another test's recording goes there
 * only with `WIRE=all`. A failed test sends nothing.
 */
export async function endWire(file: string, names: string[], failed: boolean): Promise<void> {
  const rec = tape;
  tape = null;
  if (!rec || failed || !rec.lines.some((l) => l.dir !== "control")) return;
  if (file !== "wire.test.ts" && env.WIRE_ALL !== "1") return;
  const name = `${slug(file.replace(/\.test\.ts$/, ""))}/${slug(names.join(" ")) || "unnamed"}`;
  const res = await env.WIRE.fetch(`http://wire/${name}`, { method: "PUT", body: JSON.stringify({ scenario: names.join(" > "), lines: rec.lines }) });
  if (!res.ok) throw new Error(await res.text());
}
