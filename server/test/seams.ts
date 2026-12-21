import { env, runInDurableObject } from "cloudflare:test";
import type { Env } from "../src/index";
import type { CardTable, TableState } from "../src/tables/table";
import { dayOf } from "../src/shared/time";

/** Lets the table's messages arrive. */
export async function settle(ms = 30): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

export function stubOf(table: string): DurableObjectStub<CardTable> {
  return env.TABLES.get(env.TABLES.idFromName(table));
}

function inside<R>(table: string, f: (t: CardTable) => R | Promise<R>): Promise<R> {
  return runInDurableObject(stubOf(table), f);
}

interface Snapshot {
  state: TableState | null;
  now: number;
  written: number;
  alarm: () => Promise<number | null>;
  stored: () => Promise<Record<string, any>>;
  hand: (seat?: number) => any;
  viewFor: (account: string) => any;
  openSockets: (account: string) => number;
  carried: number;
  stray: number;
  strayCalls: number;
  shareRows: number;
  traffic: (account: string) => Record<string, number | boolean> | null;
  actions: number;
}

interface Clock {
  skew: number;
  readonly held: boolean;
  now(): number;
  hold(base: number): void;
  release(): void;
}

function clockOf(t: any): Clock {
  return {
    get skew() {
      return t.clockSkew;
    },
    set skew(ms: number) {
      t.clockSkew = ms;
    },
    get held() {
      return Object.hasOwn(t, "now");
    },
    now: () => t.now(),
    hold: (base) => {
      t.now = () => base + t.clockSkew;
    },
    release: () => {
      delete t.now;
    },
  };
}

/** Runs `f` on a copy of the table's state, its clock, write count, the requests its open sockets carry unbilled (`carried`), the messages it has not counted and not yet recorded (`stray`), the socket calls whose ticket failed and that it has not yet recorded (`strayCalls`), the D1 rows of share takes its next bill counts (`shareRows`) and actions this minute; `alarm`, `stored`, `hand`, `viewFor`, `openSockets` and `traffic` (an account's message counts this window, across its sockets) work only while `f` runs. */
export function snapshot<R>(table: string, f: (v: Snapshot) => R | Promise<R>): Promise<R> {
  return inside(table, (t: any) =>
    f({
      state: structuredClone(t.state),
      now: t.now(),
      written: t.writes,
      alarm: () => t.ctx.storage.getAlarm(),
      stored: async () => Object.fromEntries(await t.ctx.storage.list()),
      hand: (seat = 0) => t.live().view(seat),
      viewFor: (account) => t.viewFor(account),
      openSockets: (account) => t.ctx.getWebSockets(account).filter((w: WebSocket) => w.readyState === WebSocket.OPEN).length,
      carried: t.carrying().reduce((n: number, x: { meta: { units: number } }) => n + x.meta.units, 0),
      stray: t.stray.messages + t.ctx.getWebSockets().reduce((n: number, w: WebSocket) => n + ((w.deserializeAttachment() as { stray?: number } | null)?.stray ?? 0), 0),
      strayCalls: t.stray.calls,
      shareRows: t.shareRows,
      traffic: (account) => {
        const record = t.traffic.get(account);
        return record ? { ...record } : null;
      },
      actions: t.actions.minute === Math.floor(t.now() / 60_000) ? t.actions.n : 0,
    }),
  );
}

/** Edits the table's live state; with `save`, also writes it to storage. */
export function patch(table: string, f: (st: TableState) => void, save = false): Promise<void> {
  return inside(table, async (t: any) => {
    f(t.state!);
    if (save) await t.ctx.storage.put("state", t.state);
  });
}

/** Where the table's deal seeds come from (memory only, until an eviction). */
export function seeds(table: string, next: () => bigint): Promise<void> {
  return inside(table, (t) => {
    t.makeSeed = next;
  });
}

/** Runs the table's bot moves through `f`: the wait, the move, and the table's clock to move on. */
export function timers(table: string, f: (ms: number, run: () => void, c: Clock) => void): Promise<void> {
  return inside(table, (t) => {
    t.later = (ms, run) => f(ms, run, clockOf(t));
  });
}

/** Runs `f` with the table's clock: its skew, whether it is held, and holding or releasing it. */
export function clock<R>(table: string, f: (c: Clock) => R): Promise<R> {
  return inside(table, (t) => f(clockOf(t)));
}

/** How long the table waits for an awaited D1 or lobby call before its event gives up (memory only, until an eviction). */
export function ioTimeout(table: string, ms: number): Promise<void> {
  return inside(table, (t) => {
    t.ioTimeoutMs = ms;
  });
}

/** Removes the table's pending alarm: nothing it scheduled runs until a step runs the alarm. */
export function dropAlarm(table: string): Promise<void> {
  return inside(table, (t: any) => t.ctx.storage.deleteAlarm());
}

/** Waits until the table has handled every event it has taken in. */
export async function drained(table: string): Promise<void> {
  await inside(table, async (t: any) => {
    await t.queue;
  });
}

/** Changes this table's bindings and variables (memory only, until an eviction). */
export function vars(table: string, change: Partial<Env> | ((e: Env) => Partial<Env>)): Promise<void> {
  return inside(table, (t: any) => {
    t.env = { ...t.env, ...(typeof change === "function" ? change(t.env) : change) };
  });
}

/** Storage writes (`put` and `setAlarm`) the table makes while `f` runs and its messages settle. */
export async function writes(table: string, f: () => Promise<void>): Promise<number> {
  await inside(table, (t: any) => {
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
  const count = () => inside(table, (t: any) => (t.ctx.storage as any).__n ?? 0);
  const before = await count();
  await f();
  await settle(60);
  return (await count()) - before;
}

/**
 * Reaches the engine's own fields and methods. When the table engine moves
 * to Rust (docs/adr/0007-rust-core-thin-typescript-shell.md) each call needs
 * a test hook in the engine's test build, or is rewritten.
 */
export function internals<R>(table: string, f: (t: any) => R | Promise<R>): Promise<R> {
  return inside(table, f);
}

const STORAGE_WRITES = ["put", "setAlarm", "deleteAll", "delete"];

/**
 * Makes the table's storage calls `ops` (its writes, by default) fail with
 * `message`, as a spent daily quota does; `restoreStorage` undoes it.
 * `deleteAlarm` is never failed: `runDurableObjectAlarm` calls it itself.
 */
export function failStorage(table: string, message: string, ops: string[] = STORAGE_WRITES): Promise<void> {
  return inside(table, (t: any) => {
    const st = t.ctx.storage;
    st.__kept = st.__kept ?? Object.fromEntries([...STORAGE_WRITES, "get", "getAlarm"].map((op) => [op, st[op]]));
    for (const op of ops) st[op] = () => Promise.reject(new Error(message));
  });
}

/** Gives the table its storage calls back after `failStorage`. */
export function restoreStorage(table: string): Promise<void> {
  return inside(table, (t: any) => {
    const st = t.ctx.storage;
    for (const [op, f] of Object.entries(st.__kept ?? {})) st[op] = f;
  });
}

/** The table's stop for a spent daily quota (memory only): until when (the table's clock), whether it reads its state again first, whether that read voids a hand in play, and whether an alarm has come in since this instance began or the table last stopped. */
export function dailyStop(table: string): Promise<{ until: number; unread: boolean; voidPending: boolean; byAlarm: boolean }> {
  return inside(table, (t: any) => ({ until: t.limitedUntil as number, unread: t.unread as boolean, voidPending: t.voidOnReload as boolean, byAlarm: t.byAlarm as boolean }));
}

/** Reads the table's state from storage again, as its constructor does. */
export function reload(table: string): Promise<void> {
  return inside(table, (t: any) => t.load());
}

/** Runs the table's alarm handler now, whether or not an alarm is due. */
export function alarmNow(table: string): Promise<void> {
  return inside(table, (t: any) => t.alarm());
}

/** The moves the table's rules allow `seat` now (Tiến lên: card masks, -1 a pass). */
export function legalMoves(table: string, seat: number): Promise<number[]> {
  return inside(table, (t: any) => t.table().legal(seat));
}

/** Draws `n` deal seeds from the table's own source, as its next deals would. */
export function drawSeeds(table: string, n: number): Promise<bigint[]> {
  return inside(table, (t) => Array.from({ length: n }, () => t.makeSeed()));
}

/** How many chat lines the table keeps in memory for whoever joins next (chat is never stored). */
export function chatHistory(table: string): Promise<number> {
  return inside(table, (t: any) => (t.chatLog as unknown[]).length);
}

function standIn(meta: unknown) {
  const socket = { closed: null as number | null };
  const ws = {
    readyState: 1,
    close: (code: number) => {
      socket.closed = code;
    },
    send: () => {},
    deserializeAttachment: () => meta,
    serializeAttachment: () => {},
  };
  return { socket, ws };
}

/** Hands the table `raw` from a stand-in socket that is not its own, and gives back the code it closed that socket with, or null. */
export function messageFromStandIn(table: string, raw: string): Promise<number | null> {
  return inside(table, async (t: any) => {
    const { socket, ws } = standIn(null);
    await t.webSocketMessage(ws, raw);
    return socket.closed;
  });
}

/** Tells the table that a stand-in socket carrying `units` request units for `account` closed. */
export function closeOfStandIn(table: string, account: string, units: number): Promise<void> {
  return inside(table, async (t: any) => {
    const { ws } = standIn({ account, name: "", keyHash: "", ipKey: "", units });
    await t.webSocketClose(ws);
  });
}

/** Runs the table's bill now, whatever is waiting: what it owes the shares too. */
export function billNow(table: string): Promise<void> {
  return inside(table, async (t: any) => {
    const b = t.billing();
    if (b.statements.length > 0) b.done(await t.db.batch(b.statements));
  });
}

/** Moves every seat's address key and every open socket's join day to the table's own Vietnam day, as the players' comebacks would after its clock moved on by days. */
export function rekeyed(table: string): Promise<void> {
  return inside(table, (t: any) => {
    const day = dayOf(t.now());
    for (const x of t.state?.seats ?? []) if (x.ipKey) x.ipDay = day;
    for (const ws of t.ctx.getWebSockets() as WebSocket[]) {
      const meta = ws.deserializeAttachment() as Record<string, unknown> | null;
      if (meta) ws.serializeAttachment({ ...meta, day });
    }
  });
}
