import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import arenaConfig from "../../services/arena-poc/wrangler.toml?raw";
import platformBindings from "../../services/arena-poc/platform-bindings.toml?raw";
import pocEntry, { arenaPoc, type PocEnv } from "../../services/arena-poc/platform";
import platformConfig from "../wrangler.toml?raw";
import * as pocModule from "../../services/arena-poc/platform";

const KEY = "local-test-key-0123456789abcdef";
const BASE = "https://platform.test/v1/arena-poc";
const on = (): PocEnv => ({ ...env, ARENA_POC: "on", ARENA_POC_KEY: KEY });

type Packet = { t: string; n?: number; sockets?: number; incoming?: number; ticks?: number; why?: string };

async function open(room: string, via: string, poc: PocEnv = on()): Promise<{ ws: WebSocket; next: (t: string) => Promise<Packet> }> {
  const res = await arenaPoc(new Request(`${BASE}/socket?room=${room}&via=${via}&key=${KEY}`, { headers: { upgrade: "websocket" } }), poc);
  expect(res?.status).toBe(101);
  const ws = res!.webSocket!;
  const got: Packet[] = [];
  let wake = () => {};
  ws.addEventListener("message", (e) => {
    got.push(JSON.parse(String(e.data)));
    wake();
  });
  ws.accept();
  const next = async (t: string) => {
    for (;;) {
      const at = got.findIndex((p) => p.t === t);
      if (at >= 0) return got.splice(0, at + 1).pop()!;
      await new Promise<void>((r) => (wake = r));
    }
  };
  return { ws, next };
}

async function hello(room: string, via: string): Promise<Packet> {
  const { ws, next } = await open(room, via);
  ws.send(JSON.stringify({ t: "hello" }));
  const said = await next("hello");
  ws.close(1000);
  return said;
}

describe("a player's socket, opened on the platform, ends in a Durable Object of another Worker", () => {
  it("through the room's class bound across scripts (script_name)", async () => {
    expect(await hello("by-object", "object")).toEqual({ t: "hello", sockets: 1, incoming: 1 });
  });

  it("through the Arena Worker bound as a service, which passes the upgrade to its own room", async () => {
    expect(await hello("by-service", "service")).toEqual({ t: "hello", sockets: 1, incoming: 1 });
  });

  it("both routes reach the same room, and its clock ticks to every socket", async () => {
    const a = await open("shared", "object");
    const b = await open("shared", "service");
    a.ws.send(JSON.stringify({ t: "hello" }));
    expect((await a.next("hello")).sockets).toBe(2);
    b.ws.send(JSON.stringify({ t: "in" }));
    a.ws.send(JSON.stringify({ t: "start", ticks: 3, every: 50 }));
    for (const s of [a, b]) {
      expect((await s.next("tick")).n).toBe(1);
      expect(await s.next("end")).toMatchObject({ why: "done", ticks: 3, incoming: 3, sockets: 2 });
    }
    a.ws.close(1000);
    b.ws.close(1000);
  });
});

describe("the measurement calls", () => {
  const calls = async (via: string, n: number) => {
    const res = await arenaPoc(new Request(`${BASE}/calls?room=calls&via=${via}&n=${n}`, { method: "POST", headers: { "x-arena-poc-key": KEY } }), on());
    return { status: res!.status, body: await res!.json() };
  };

  it("reach Arena through the service binding and through the object, and the room reaches the platform", async () => {
    for (const via of ["service", "object", "back"]) expect(await calls(via, 3)).toEqual({ status: 200, body: { asked: 3, ok: 3 } });
  });

  it("are capped per request", async () => {
    for (const via of ["service", "object", "back"]) expect((await calls(via, 21)).status).toBe(400);
    expect((await calls("elsewhere", 1)).status).toBe(400);
  });
});

describe("the routes are off unless a PoC deploy turns them on", () => {
  const socket = (poc: PocEnv, key = KEY) => arenaPoc(new Request(`${BASE}/socket?room=off&via=object&key=${key}`, { headers: { upgrade: "websocket" } }), poc);

  it("off without the switch, without a key, and with the wrong key", async () => {
    expect((await socket({ ...env, ARENA_POC_KEY: KEY }))?.status).toBe(404);
    expect((await socket({ ...env, ARENA_POC: "on" }))?.status).toBe(404);
    expect((await socket({ ...env, ARENA_POC: "on", ARENA_POC_KEY: "short" }, "short"))?.status).toBe(404);
    expect((await socket(on(), `${KEY}x`))?.status).toBe(403);
  });

  it("the entry exports only what a Worker module may: handlers, functions and classes", () => {
    for (const [name, value] of Object.entries(pocModule)) expect(["function", "object"], name).toContain(typeof value);
  });

  it("every other path is the platform's own", async () => {
    expect(await arenaPoc(new Request("https://platform.test/v1/health"), on())).toBeNull();
    const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
    expect(await (await pocEntry.fetch(new Request("https://platform.test/v1/health"), on(), ctx)).json()).toEqual({ ok: true });
  });

  it("no committed config of the platform names Arena: the bindings exist only in the PoC deploy's copy", () => {
    expect(platformConfig).not.toMatch(/arena/i);
    expect(platformBindings.match(/^\[\[?[\w.]+\]\]?$/gm)).toEqual(["[[env.poc.durable_objects.bindings]]", "[[env.poc.services]]"]);
  });

  it("the Arena PoC Worker has no database, no secret, no cron and no public address", () => {
    expect(arenaConfig).toMatch(/^workers_dev = false$/m);
    expect(arenaConfig).toMatch(/^preview_urls = false$/m);
    expect(arenaConfig).not.toMatch(/^\s*\[*\s*(env\.|d1_databases|triggers|routes?\b|vars|kv_namespaces|r2_buckets)|^\s*(route|routes|crons)\s*=/m);
    expect(arenaConfig.match(/^\[\[?[\w.]+\]\]?$/gm)).toEqual(["[[durable_objects.bindings]]", "[[migrations]]", "[[services]]"]);
  });
});
