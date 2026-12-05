import { env, evictDurableObject, runInDurableObject } from "cloudflare:test";
import { expect } from "vitest";
import { call } from "./helpers";
import { advance, inside, Msg, NOW, plainDeals, Player, settle, stubOf } from "./tables-helpers";

export type Inner = any;

export async function solo(p: Player, room = "beginner"): Promise<void> {
  await p.join("/v1/tables/rooms", { room });
  await plainDeals(p.table);
  p.send({ t: "start" });
  await settle(60);
  expect((await p.latest()).phase).toBe("playing");
}

export async function freeze(table: string): Promise<void> {
  await inside(table, (t: Inner) => {
    const at = Date.now();
    t.now = () => at + t.clockSkew;
  });
}

export function resume(p: Player): Promise<{ status: number; data: any }> {
  return p.join(`/v1/tables/${p.table}/resume`);
}

export function resumeCall(p: Player, ip?: string) {
  return call("POST", `/v1/tables/${p.table}/resume`, { key: p.key, body: {}, now: NOW, ip });
}

export async function start(host: Player): Promise<Msg> {
  host.send({ t: "start" });
  await settle(60);
  const s = await host.latest();
  expect(s.phase).toBe("playing");
  return s;
}

export async function drop(p: Player): Promise<void> {
  const table = p.table;
  p.close();
  for (let i = 0; i < 40; i++) {
    await settle(25);
    const off = await inside(table, (t) => t.state?.seats.find((x) => x.kind === "human" && x.account === p.id)?.offlineSince ?? null);
    if (off !== null) return;
  }
  throw new Error("the seat never went offline");
}

export async function untilTurn(table: string, watcher: Player, seat: number, movers: Player[] = []): Promise<Msg> {
  for (let i = 0; i < 80; i++) {
    const s = await watcher.latest();
    if (s.phase !== "playing") throw new Error(`the hand ended before seat ${seat}'s turn`);
    if (s.hand.turn === seat) return s;
    let moved = false;
    for (const m of movers) if (await m.act()) moved = true;
    if (!moved) await advance(table, 1_000);
  }
  throw new Error(`seat ${seat} never got the turn`);
}

export async function againAll(players: Player[]): Promise<void> {
  for (const p of players) p.send({ t: "again" });
  await settle(60);
}

export async function evict(table: string, extraSkew = 0): Promise<void> {
  const { k, at } = await inside(table, (t: Inner) => ({ k: t.clockSkew, at: Object.hasOwn(t, "now") ? t.now() : null }));
  await evictDurableObject(stubOf(table));
  await inside(table, (t: Inner) => {
    t.clockSkew = k + extraSkew;
    if (at !== null) t.now = () => at - k + t.clockSkew;
  });
  await plainDeals(table);
}

export const seatOf = (table: string, i: number) => inside(table, (t) => t.state!.seats[i]);
export const movesOf = (table: string) => inside(table, (t) => t.state!.hand!.moves);
export const alarmOf = (table: string) => inside(table, (t: Inner) => t.ctx.storage.getAlarm());
export const storedOf = (table: string) => inside(table, (t: Inner) => t.ctx.storage.get("state"));

export async function handsOn(day: number): Promise<Map<string, number>> {
  const rows = (await env.DB.prepare("SELECT account_id, hands FROM table_hands WHERE day = ?").bind(day).all<{ account_id: string; hands: number }>()).results;
  return new Map(rows.map((r) => [r.account_id, r.hands]));
}

export async function setHands(account: string, day: number, hands: number): Promise<void> {
  await env.DB.prepare("INSERT INTO table_hands (account_id, day, hands) VALUES (?, ?, ?) ON CONFLICT(account_id, day) DO UPDATE SET hands = excluded.hands").bind(account, day, hands).run();
}

export async function setTableWrites(day: number, writes: number, d1Rows = 0): Promise<void> {
  await env.DB.prepare("INSERT INTO table_writes (day, writes, d1_rows) VALUES (?, ?, ?) ON CONFLICT(day) DO UPDATE SET writes = excluded.writes, d1_rows = excluded.d1_rows").bind(day, writes, d1Rows).run();
}

export async function tableRows(day: number): Promise<number> {
  return (await env.DB.prepare("SELECT d1_rows FROM table_writes WHERE day = ?").bind(day).first<{ d1_rows: number }>())?.d1_rows ?? 0;
}

export async function tableWrites(day: number): Promise<number> {
  return (await env.DB.prepare("SELECT writes FROM table_writes WHERE day = ?").bind(day).first<{ writes: number }>())?.writes ?? 0;
}

export async function tableHands(day: number): Promise<number> {
  return (await env.DB.prepare("SELECT hands FROM table_writes WHERE day = ?").bind(day).first<{ hands: number }>())?.hands ?? 0;
}

export async function meterOf(table: string): Promise<{ written: number; unbilled: number }> {
  return inside(table, (t: Inner) => ({ written: t.writes, unbilled: Object.values((t.state?.unbilled ?? {}) as Record<string, number>).reduce((a, b) => a + b, 0) }));
}

export const billed = (sent: { delta: number }[]) => sent.reduce((n, x) => n + x.delta, 0);

export async function tableWritesSentBy(table: string): Promise<{ day: number; delta: number }[]> {
  const sent: { day: number; delta: number }[] = [];
  await inside(table, (t: Inner) => {
    const db: D1Database = t.env.DB;
    const prepare = (sql: string) => {
      const statement = db.prepare(sql);
      if (!sql.startsWith("INSERT INTO table_writes (day, writes, d1_rows) VALUES")) return statement;
      const bind = statement.bind.bind(statement);
      statement.bind = (...values: unknown[]) => {
        sent.push({ day: values[0] as number, delta: values[1] as number });
        return bind(...values);
      };
      return statement;
    };
    const get = (target: D1Database, prop: string | symbol) => {
      if (prop === "prepare") return prepare;
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    };
    t.env = { ...t.env, DB: new Proxy(db, { get }) };
  });
  return sent;
}

export async function writes(table: string, f: () => Promise<void>): Promise<number> {
  await inside(table, (t: Inner) => {
    const st = t.ctx.storage as any;
    if (st.__counting) return;
    const put = st.put.bind(st);
    const setAlarm = st.setAlarm.bind(st);
    st.put = (...args: unknown[]) => {
      st.__n = (st.__n ?? 0) + 1;
      return put(...args);
    };
    st.setAlarm = (...args: unknown[]) => {
      st.__n = (st.__n ?? 0) + 1;
      return setAlarm(...args);
    };
    st.__counting = true;
  });
  const count = () => inside(table, (t: Inner) => (t.ctx.storage as any).__n ?? 0);
  const before = await count();
  await f();
  await settle(60);
  return (await count()) - before;
}

export function inLobby<R>(f: (l: any) => R | Promise<R>, name = "lobby"): Promise<R> {
  return runInDurableObject(env.LOBBY.get(env.LOBBY.idFromName(name)), f);
}
