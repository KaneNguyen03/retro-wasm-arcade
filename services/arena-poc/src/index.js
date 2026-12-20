import { DurableObject } from "cloudflare:workers";

const ROOM = /^[a-z0-9-]{1,32}$/;
const MAX_SOCKETS = 8;
const MAX_TICKS = 2_400;
const MAX_INCOMING = 2_500;
const MAX_CALLS = 20;

function calls(url) {
  const n = Number(url.searchParams.get("n"));
  return Number.isInteger(n) && n >= 1 && n <= MAX_CALLS ? n : null;
}

/**
 * The measurement room: not the game. While its clock runs it sends every
 * socket one packet a tick from a timer in memory, as the arena's room will
 * (docs/adr/0011), and it counts what its sockets send it.
 */
export class ArenaRoom extends DurableObject {
  incoming = 0;
  ticks = 0;
  startedAt = 0;
  clock = null;

  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/ping") return new Response("ok");
    if (url.pathname === "/back") {
      const n = calls(url);
      if (n === null) return new Response("bad n", { status: 400 });
      let ok = 0;
      for (let i = 0; i < n; i++) {
        const res = await this.env.PLATFORM.fetch("https://platform/v1/arena-poc/pong", { headers: { "x-arena-poc-key": req.headers.get("x-arena-poc-key") ?? "" } });
        if (res.ok) ok += 1;
        await res.body?.cancel();
      }
      return Response.json({ asked: n, ok });
    }
    if (url.pathname !== "/socket" || req.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response("not found", { status: 404 });
    if (this.ctx.getWebSockets().length >= MAX_SOCKETS) return new Response("full", { status: 429 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws, message) {
    this.incoming += 1;
    if (this.incoming > MAX_INCOMING) {
      this.stop("too many messages");
      return;
    }
    let m = null;
    try {
      m = typeof message === "string" ? JSON.parse(message) : null;
    } catch {
      m = null;
    }
    if (m?.t === "hello") ws.send(JSON.stringify({ t: "hello", sockets: this.ctx.getWebSockets().length, incoming: this.incoming }));
    if (m?.t !== "start" || this.clock !== null) return;
    const ticks = Number.isInteger(m.ticks) && m.ticks >= 1 && m.ticks <= MAX_TICKS ? m.ticks : null;
    const every = Number.isInteger(m.every) && m.every >= 50 && m.every <= 1_000 ? m.every : null;
    if (ticks === null || every === null) return;
    this.ticks = 0;
    this.startedAt = Date.now();
    this.clock = setInterval(() => {
      this.ticks += 1;
      this.say({ t: "tick", n: this.ticks, incoming: this.incoming });
      if (this.ticks >= ticks) this.stop("done");
    }, every);
  }

  webSocketClose(ws, code) {
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code);
    } catch {
      return;
    }
  }

  say(packet) {
    const text = JSON.stringify(packet);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(text);
      } catch {
        continue;
      }
    }
  }

  stop(why) {
    if (this.clock !== null) clearInterval(this.clock);
    this.clock = null;
    this.say({ t: "end", why, ticks: this.ticks, incoming: this.incoming, sockets: this.ctx.getWebSockets().length, clockMs: this.startedAt ? Date.now() - this.startedAt : 0 });
    if (why !== "done") for (const ws of this.ctx.getWebSockets()) ws.close(1008, why);
  }
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === "/ping") return new Response("ok");
    const room = url.searchParams.get("room") ?? "";
    if (url.pathname !== "/socket" || !ROOM.test(room)) return new Response("not found", { status: 404 });
    return env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(req);
  },
};
