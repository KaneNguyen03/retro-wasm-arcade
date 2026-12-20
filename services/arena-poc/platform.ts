import platform, { type Env } from "../../server/src/index";

export { CardTable, TableLobby } from "../../server/src/index";

export interface PocEnv extends Env {
  /** "on" only in a deploy made by scripts/deploy-arena-poc.sh; no committed config sets it. */
  ARENA_POC?: string;
  /** What a caller of the measurement routes must show; set at that deploy, from the environment. */
  ARENA_POC_KEY?: string;
  /** The Arena PoC Worker's rooms: its Durable Object class, bound across scripts with `script_name`. */
  ARENA_ROOMS?: DurableObjectNamespace;
  /** The Arena PoC Worker, as a service binding. */
  ARENA?: Fetcher;
}

const ROOM = /^[a-z0-9-]{1,32}$/;
const KEY = /^[A-Za-z0-9_-]{24,64}$/;
const MAX_CALLS = 20;

const refuse = (status: number, error: string) => Response.json({ error }, { status });

/**
 * The measurement routes of the PoC platform (docs/arena-poc.md), or null
 * for every other path. `via` picks how the platform reaches Arena:
 * `object` is the room's Durable Object through the cross-script binding,
 * `service` is the Arena Worker through the service binding, and `back` (calls
 * only) has the room call the platform through its own service binding.
 */
export async function arenaPoc(req: Request, env: PocEnv): Promise<Response | null> {
  const url = new URL(req.url);
  if (!url.pathname.startsWith("/v1/arena-poc/")) return null;
  const { ARENA_POC_KEY: key, ARENA_ROOMS: rooms, ARENA: arena } = env;
  if (env.ARENA_POC !== "on" || !key || !KEY.test(key) || !rooms || !arena) return refuse(404, "not_found");
  if ((url.searchParams.get("key") ?? req.headers.get("x-arena-poc-key")) !== key) return refuse(403, "bad_key");
  if (url.pathname === "/v1/arena-poc/pong") return new Response("pong");
  const room = url.searchParams.get("room") ?? "";
  const via = url.searchParams.get("via");
  if (!ROOM.test(room)) return refuse(400, "bad_room");
  const stub = rooms.get(rooms.idFromName(room));
  if (url.pathname === "/v1/arena-poc/socket" && req.method === "GET" && req.headers.get("upgrade")?.toLowerCase() === "websocket") {
    if (via === "object") return stub.fetch(new Request("https://arena/socket", { headers: req.headers }));
    if (via === "service") return arena.fetch(new Request(`https://arena/socket?room=${room}`, { headers: req.headers }));
    return refuse(400, "bad_via");
  }
  if (url.pathname === "/v1/arena-poc/calls" && req.method === "POST") {
    const n = Number(url.searchParams.get("n"));
    if (!Number.isInteger(n) || n < 1 || n > MAX_CALLS) return refuse(400, "bad_n");
    if (via === "back") return stub.fetch(`https://arena/back?n=${n}`, { headers: { "x-arena-poc-key": key } });
    if (via !== "object" && via !== "service") return refuse(400, "bad_via");
    let ok = 0;
    for (let i = 0; i < n; i++) {
      const res = await (via === "object" ? stub : arena).fetch("https://arena/ping");
      if (res.ok) ok += 1;
      await res.body?.cancel();
    }
    return Response.json({ asked: n, ok });
  }
  return refuse(404, "not_found");
}

export default {
  async fetch(req: Request, env: PocEnv, ctx: ExecutionContext): Promise<Response> {
    return (await arenaPoc(req, env)) ?? platform.fetch(req, env, ctx);
  },
  scheduled: platform.scheduled,
} satisfies ExportedHandler<PocEnv>;
