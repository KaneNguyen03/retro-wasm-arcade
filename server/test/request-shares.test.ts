import { env } from "cloudflare:test";
import { afterEach, describe, expect, it } from "vitest";
import { TABLE_JOIN_PATH, TABLE_RESUME_PATH } from "../src/gen/proto";
import { TABLE_LIMITS, tableBudgets } from "../src/limits/budgets";
import { sharesSpent, tableAddressKey } from "../src/limits/api";
import { dayOf } from "../src/shared/time";
import { call, HOUR, newAccount, NOW } from "./helpers";
import { billNow, drained, ioTimeout, patch, snapshot, vars } from "./seams";
import { advance, deal, plainDeals, playOut, Player, skew, until } from "./tables-helpers";

const DAY = dayOf(NOW);
const SHARES = tableBudgets({});
const open: Player[] = [];

afterEach(async () => {
  for (const p of open.splice(0)) p.close();
});

async function addressKey(ip: string): Promise<string> {
  return `ip:${await tableAddressKey(env, new Request("http://api.test/", { headers: { "cf-connecting-ip": ip } }), NOW)}`;
}

async function asked(key: string, day = DAY): Promise<number> {
  return (await env.DB.prepare("SELECT requests FROM table_hands WHERE account_id = ? AND day = ?").bind(key, day).first<{ requests: number }>())?.requests ?? 0;
}

async function setAsked(key: string, n: number, day = DAY): Promise<void> {
  await env.DB.prepare("INSERT INTO table_hands (account_id, day, hands, requests) VALUES (?, ?, 0, ?) ON CONFLICT(account_id, day) DO UPDATE SET requests = excluded.requests").bind(key, day, n).run();
}

async function signedIn(id: string): Promise<void> {
  await env.DB.prepare("UPDATE accounts SET google_sub = ? WHERE id = ?").bind(`sub-${id}`, id).run();
}

async function room(ip: string, opts: { google?: boolean; before?: (host: Player) => Promise<void> } = {}): Promise<{ host: Player; code: string }> {
  const host = await Player.make();
  open.push(host);
  if (opts.google) await signedIn(host.id);
  const r = await call("POST", "/v1/tables/rooms", { key: host.key, body: { room: "beginner" }, now: NOW, ip });
  expect(r.status).toBe(200);
  host.table = r.data.table;
  await billNow(host.table);
  await opts.before?.(host);
  await host.connect(r.data.ticket);
  await plainDeals(host.table);
  return { host, code: r.data.code };
}

function only(db: D1Database, batch: (real: D1Database["batch"]) => D1Database["batch"]): D1Database {
  return new Proxy(db, {
    get: (target, prop) => {
      const value = Reflect.get(target, prop, target);
      if (prop === "batch") return batch(value.bind(target));
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

async function pings(p: Player, n: number): Promise<void> {
  const pongs = () => p.inbox.filter((m) => m.t === "pong").length;
  for (let sent = 0; sent < n; ) {
    const k = Math.min(10, n - sent);
    const want = pongs() + k;
    for (let i = 0; i < k; i++) p.send({ t: "ping" });
    sent += k;
    await until(() => pongs() >= want || p.closedWith !== null, `${want} pongs`);
  }
  await drained(p.table);
}

describe("the numbers", () => {
  it("are 2,000 for a guest, 5,000 linked to Google and 27,500 for a guest address before the arena is switched on (30,000 until the PoC's trial week); 7 a join, 10 a hand, 20 a take, 70 past a share for a comeback", () => {
    expect([SHARES.guestShare, SHARES.signedInShare, SHARES.addressShare]).toEqual([2_000, 5_000, 27_500]);
    expect([TABLE_LIMITS.requestsPerJoin, TABLE_LIMITS.requestsPerHand, TABLE_LIMITS.requestsTakenEvery, TABLE_LIMITS.requestsComebackMargin, TABLE_LIMITS.requestsAddressComebackMargin]).toEqual([7, 10, 20, 70, 500]);
  });
});

describe("each account's share, and each guest address's", () => {
  it("a guest's joins are refused once its share is spent; a signed-in account's only at its own larger share", async () => {
    const [guest, google] = [await newAccount(), await newAccount()];
    await signedIn(google.id);
    const join = (key: string) => call("POST", "/v1/tables/quick", { key, body: { room: "beginner" }, now: NOW });
    await setAsked(guest.id, SHARES.guestShare);
    expect((await join(guest.key)).data.error).toBe("guest_share");
    await setAsked(guest.id, SHARES.guestShare - 1);
    expect((await join(guest.key)).status).toBe(200);
    await setAsked(google.id, SHARES.signedInShare - 1);
    expect((await join(google.key)).status).toBe(200);
    await setAsked(google.id, SHARES.signedInShare);
    expect((await join(google.key)).data.error).toBe("daily_hands");
  });

  it("a spent guest address refuses every guest there; an account linked to Google there still joins and is dealt in", async () => {
    const ip = "203.0.113.90";
    const { host, code } = await room(ip);
    await setAsked(await addressKey(ip), SHARES.addressShare - 1);
    const [guest, google] = [await newAccount(), await newAccount()];
    await signedIn(google.id);
    expect((await call("POST", TABLE_JOIN_PATH, { key: guest.key, body: { code }, now: NOW, ip })).status).toBe(200);
    await setAsked(await addressKey(ip), SHARES.addressShare);
    const third = await newAccount();
    expect((await call("POST", TABLE_JOIN_PATH, { key: third.key, body: { code }, now: NOW, ip })).data.error).toBe("guest_share");
    const r = await call("POST", TABLE_JOIN_PATH, { key: google.key, body: { code }, now: NOW, ip });
    expect(r.status).toBe(200);
    const g = new Player(google.id, google.key);
    open.push(g);
    g.table = r.data.table;
    await g.connect(r.data.ticket);
    await deal(host, { t: "start" });
    expect([host.closedWith, g.closedWith]).toEqual([4007, null]);
    expect(await snapshot(host.table, (v) => v.state!.hand!.owners!.includes(google.id))).toBe(true);
  });

  it("an address past its hands for the day refuses its guests, but an account linked to Google there joins and is dealt in", async () => {
    const ip = "203.0.113.89";
    const { host, code } = await room(ip, { google: true });
    await env.DB.prepare("INSERT INTO table_hands (account_id, day, hands) VALUES (?, ?, ?) ON CONFLICT(account_id, day) DO UPDATE SET hands = excluded.hands").bind(await addressKey(ip), DAY, TABLE_LIMITS.handsPerAddressDay).run();
    const guest = await newAccount();
    expect((await call("POST", TABLE_JOIN_PATH, { key: guest.key, body: { code }, now: NOW, ip })).data.error).toBe("guest_share");
    await deal(host, { t: "start" });
    expect([host.closedWith, await snapshot(host.table, (v) => v.state!.phase)]).toEqual([null, "playing"]);
    const linked = await newAccount();
    await signedIn(linked.id);
    expect((await call("POST", TABLE_JOIN_PATH, { key: linked.key, body: { code }, now: NOW, ip })).status).toBe(200);
  });
});

describe("the edges agree: a share is spent at its cap, for the Worker, a socket's take and the deal", () => {
  it("21 below the cap: the socket takes and the deal deals; 20, 19 or 10 below: the socket's open takes it to the cap or past, and the deal does not deal in (4007: sign in to play on), never a seat with its socket closed", async () => {
    for (const [below, dealt] of [[21, true], [20, false], [19, false], [10, false]] as const) {
      const { host } = await room(`203.0.113.${100 + below}`, { before: (h) => setAsked(h.id, SHARES.guestShare - below) });
      await deal(host, { t: "start" });
      const inHand = await snapshot(host.table, (v) => v.state!.phase === "playing" && v.state!.hand!.owners!.includes(host.id));
      expect([below, inHand, host.closedWith], `${below} below`).toEqual([below, dealt, dealt ? null : 4007]);
    }
  });
});

describe("what each thing takes", () => {
  it("any admit the table counted takes requestsPerJoin at least, written with the table's next bill and not one batch each; a wrong room code takes nothing", async () => {
    const ip = "203.0.113.91";
    const a = await newAccount();
    expect((await call("POST", TABLE_JOIN_PATH, { key: a.key, body: { code: "ZZZZZZZZ" }, now: NOW, ip })).data.error).toBe("unknown_room");
    expect(await asked(a.id)).toBe(0);
    const r = await call("POST", "/v1/tables/quick", { key: a.key, body: { room: "beginner" }, now: NOW, ip });
    expect(r.status).toBe(200);
    expect(await asked(a.id)).toBe(0);
    await billNow(r.data.table);
    const took = await asked(a.id);
    expect(took).toBeGreaterThanOrEqual(TABLE_LIMITS.requestsPerJoin);
    expect(await asked(await addressKey(ip))).toBe(took);
  });

  it("ten refused comebacks to a table where the account has no seat take 7 each, in one write at the next bill", async () => {
    const { host } = await room("203.0.113.92");
    const other = await newAccount();
    for (let i = 0; i < 10; i++) expect((await call("POST", TABLE_RESUME_PATH, { key: other.key, body: { table: host.table }, now: NOW })).data.error).toBe("not_seated");
    expect(await asked(other.id)).toBe(0);
    await billNow(host.table);
    expect(await asked(other.id)).toBe(10 * TABLE_LIMITS.requestsPerJoin);
  });

  it("a socket takes requestsTakenEvery at its open, and again only when they run out", async () => {
    const { host } = await room("203.0.113.93");
    const at = await asked(host.id);
    await pings(host, TABLE_LIMITS.requestsTakenEvery - 1);
    expect(await asked(host.id)).toBe(at);
    await pings(host, 2);
    expect(await asked(host.id)).toBe(at + TABLE_LIMITS.requestsTakenEvery);
  });

  it("a socket's take that finds D1 down refuses nothing: the messages go on", async () => {
    const { host } = await room("203.0.113.94");
    await vars(host.table, (e) => ({ DB: only(e.DB, (real) => real) }));
    const before = await asked(host.id);
    await pings(host, TABLE_LIMITS.requestsTakenEvery + 1);
    expect(await asked(host.id)).toBe(before + TABLE_LIMITS.requestsTakenEvery);
    await vars(host.table, (e) => ({ DB: only(e.DB, () => () => Promise.reject(new Error("D1 is down"))) }));
    await skew(host.table, 61_000);
    await pings(host, TABLE_LIMITS.requestsTakenEvery + 5);
    expect([host.closedWith, host.inbox.filter((m) => m.t === "pong").length, await asked(host.id)]).toEqual([null, 2 * TABLE_LIMITS.requestsTakenEvery + 6, before + TABLE_LIMITS.requestsTakenEvery]);
  });

  it("a socket's take that gets no answer from D1 in time refuses nothing: the message waits for the time-out and goes on", async () => {
    const { host } = await room("203.0.113.81");
    await ioTimeout(host.table, 300);
    await vars(host.table, (e) => ({ DB: only(e.DB, () => () => new Promise(() => {})) }));
    const before = await asked(host.id);
    await pings(host, TABLE_LIMITS.requestsTakenEvery + 5);
    expect([host.closedWith, host.inbox.filter((m) => m.t === "pong").length, await asked(host.id)]).toEqual([null, TABLE_LIMITS.requestsTakenEvery + 5, before]);
  });

  it("a deal takes requestsPerHand for each person dealt in, and once for a guest's address but nothing from a signed-in player's", async () => {
    const ip = "203.0.113.95";
    const { host } = await room(ip);
    const address = await addressKey(ip);
    const [mine, theirs] = [await asked(host.id), await asked(address)];
    await deal(host, { t: "start" });
    expect([(await asked(host.id)) - mine, (await asked(address)) - theirs]).toEqual([TABLE_LIMITS.requestsPerHand, TABLE_LIMITS.requestsPerHand]);
    const other = "203.0.113.96";
    const signed = await room(other, { google: true });
    const before = await asked(await addressKey(other));
    await deal(signed.host, { t: "start" });
    expect(await asked(await addressKey(other))).toBe(before);
  });
});

describe("a hand's own requests", () => {
  it("a hand that makes more alarm runs and reports than requestsPerHand (an idle player) is charged the rest when it ends", async () => {
    const { host } = await room("203.0.113.97");
    await deal(host, { t: "start" });
    const at = (await asked(host.id)) - TABLE_LIMITS.requestsPerHand;
    await playOut(host.table, [host], { idle: [host] });
    const made = await snapshot(host.table, (v) => v.state!.hand?.requests ?? 0);
    expect(made).toBeGreaterThan(TABLE_LIMITS.requestsPerHand);
    await until(async () => (await asked(host.id)) - at === made, `${made} taken`);
  });
});

describe("a share spent during a hand", () => {
  it("a guest whose address is spent mid-hand plays it out, not counted, and its next message after the hand closes it (4007: sign in to play on)", async () => {
    const ip = "203.0.113.98";
    const { host } = await room(ip);
    await deal(host, { t: "start" });
    await setAsked(await addressKey(ip), SHARES.addressShare);
    const units = () => snapshot(host.table, (v) => (v.state!.requestUnits ?? 0) + v.carried);
    const stray = () => snapshot(host.table, (v) => v.stray);
    await pings(host, TABLE_LIMITS.requestsTakenEvery);
    const [counted, before] = [await units(), await stray()];
    await pings(host, 5);
    expect([host.closedWith, before > 0, await units(), (await stray()) - before]).toEqual([null, true, counted, 5]);
    await playOut(host.table, [host]);
    host.send({ t: "again" });
    await until(() => host.closedWith !== null, "the close after the hand");
    expect(host.closedWith).toBe(4007);
  });

  it("where Google sign-in is off (the PoC), a guest whose share is spent is told no more hands (4005, daily_hands), never to sign in; an account linked to Google never is", async () => {
    const { host } = await room("203.0.113.79");
    await vars(host.table, { GOOGLE_CLIENT_ID: "" });
    await setAsked(host.id, SHARES.guestShare);
    await pings(host, TABLE_LIMITS.requestsTakenEvery + 1);
    expect(host.closedWith).toBe(4005);
    expect([sharesSpent({ ...env, GOOGLE_CLIENT_ID: "" }, true), sharesSpent(env, true), sharesSpent(env, false)].map((e) => e.code)).toEqual(["daily_hands", "guest_share", "daily_hands"]);
  });

  it("a comeback with a spent share, by resume or by room code, is let through to a hand the player is in and plays it out; refused to a player waiting for the next hand, and to one with no seat", async () => {
    const ip = "203.0.113.99";
    const { host, code } = await room(ip);
    await deal(host, { t: "start" });
    await setAsked(host.id, SHARES.guestShare);
    const back = await call("POST", TABLE_RESUME_PATH, { key: host.key, body: { table: host.table }, now: NOW, ip });
    expect(back.status).toBe(200);
    expect((await call("POST", TABLE_JOIN_PATH, { key: host.key, body: { code }, now: NOW, ip })).status).toBe(200);
    const waiter = await newAccount();
    expect((await call("POST", TABLE_JOIN_PATH, { key: waiter.key, body: { code }, now: NOW, ip: "203.0.113.76" })).data.waiting).toBeGreaterThanOrEqual(0);
    await setAsked(waiter.id, SHARES.guestShare);
    expect((await call("POST", TABLE_JOIN_PATH, { key: waiter.key, body: { code }, now: NOW, ip: "203.0.113.76" })).data.error).toBe("guest_share");
    await host.connect(back.data.ticket);
    expect([host.closedWith, (await playOut(host.table, [host])).phase]).toEqual([null, "results"]);
    const late = await newAccount();
    await setAsked(late.id, SHARES.guestShare);
    expect((await call("POST", TABLE_JOIN_PATH, { key: late.key, body: { code }, now: NOW, ip })).data.error).toBe("guest_share");
    const stranger = await room("203.0.113.88");
    await setAsked(stranger.host.id, SHARES.guestShare);
    const refused = await call("POST", TABLE_RESUME_PATH, { key: stranger.host.key, body: { table: stranger.host.table }, now: NOW });
    expect(refused.data.error).toBe("guest_share");
    await setAsked(host.id, SHARES.guestShare + TABLE_LIMITS.requestsComebackMargin);
    expect((await call("POST", TABLE_RESUME_PATH, { key: host.key, body: { table: host.table }, now: NOW, ip })).data.error).toBe("guest_share");
  });

  it("a comeback to a hand in play, by resume or by room code, passes a spent address up to its own margin; a guest not in the hand does not, nor anyone past either margin", async () => {
    const ip = "203.0.113.80";
    const { host, code } = await room(ip);
    await deal(host, { t: "start" });
    const key = await addressKey(ip);
    await setAsked(key, SHARES.addressShare + TABLE_LIMITS.requestsComebackMargin);
    expect((await call("POST", TABLE_RESUME_PATH, { key: host.key, body: { table: host.table }, now: NOW, ip })).status).toBe(200);
    expect((await call("POST", TABLE_JOIN_PATH, { key: host.key, body: { code }, now: NOW, ip })).status).toBe(200);
    expect((await call("POST", TABLE_JOIN_PATH, { key: (await newAccount()).key, body: { code }, now: NOW, ip })).data.error).toBe("guest_share");
    await setAsked(key, SHARES.addressShare + TABLE_LIMITS.requestsAddressComebackMargin - 1);
    expect((await call("POST", TABLE_RESUME_PATH, { key: host.key, body: { table: host.table }, now: NOW, ip })).status).toBe(200);
    await setAsked(key, SHARES.addressShare + TABLE_LIMITS.requestsAddressComebackMargin);
    expect((await call("POST", TABLE_RESUME_PATH, { key: host.key, body: { table: host.table }, now: NOW, ip })).data.error).toBe("guest_share");
    await setAsked(key, 0);
    await setAsked(host.id, SHARES.guestShare + TABLE_LIMITS.requestsComebackMargin);
    expect((await call("POST", TABLE_JOIN_PATH, { key: host.key, body: { code }, now: NOW, ip })).data.error).toBe("guest_share");
  });

  it("nine guests at nine tables on one address: once it is spent, eight tables' refused deals take its row 80 past the share, and the ninth player's comeback to its hand in play still answers 200", async () => {
    const ip = "203.0.113.77";
    const hosts: Player[] = [];
    for (let i = 0; i < 9; i++) hosts.push((await room(ip)).host);
    for (const p of hosts) await deal(p, { t: "start" });
    const key = await addressKey(ip);
    await setAsked(key, SHARES.addressShare);
    for (const p of hosts.slice(0, 8)) {
      await playOut(p.table, [p]);
      await advance(p.table, 61_000);
      await until(() => p.closedWith !== null, "the next deal's close");
    }
    await billNow(hosts[0].table);
    expect(await asked(key)).toBeGreaterThanOrEqual(SHARES.addressShare + 8 * TABLE_LIMITS.requestsPerHand);
    const ninth = hosts[8];
    expect((await call("POST", TABLE_RESUME_PATH, { key: ninth.key, body: { table: ninth.table }, now: NOW, ip })).status).toBe(200);
  });

  it("PLAY AGAIN after losing the seat keeps a signed-in player's exemption: on a spent address it is dealt in", async () => {
    const ip = "203.0.113.87";
    const { host } = await room(ip, { google: true });
    await patch(host.table, (st) => {
      st.seats[0] = { ...st.seats[0], kind: "empty", account: null, name: "", keyHash: null, ipKey: null, guest: undefined, ipDay: undefined };
    });
    await setAsked(await addressKey(ip), SHARES.addressShare);
    host.send({ t: "again" });
    await until(async () => (await snapshot(host.table, (v) => v.state!.seats.some((x) => x.account === host.id))) || host.closedWith !== null, "the seat again");
    await deal(host, { t: "start" });
    expect([host.closedWith, await snapshot(host.table, (v) => v.state!.phase === "playing" && v.state!.hand!.owners!.includes(host.id))]).toEqual([null, true]);
  });
});

describe("one UTC day draws on two daily rows at most", () => {
  it("a socket takes nothing from its join day once the UTC day is past it (8 hours past the day's end), and is closed to come back with today's", async () => {
    const { host } = await room("203.0.113.86");
    const at = await asked(host.id);
    const dayEnd = (DAY + 1) * 24 * HOUR - 7 * HOUR;
    await skew(host.table, dayEnd + 8 * HOUR - NOW);
    await pings(host, TABLE_LIMITS.requestsTakenEvery + 1);
    expect([host.closedWith, await asked(host.id)]).toEqual([1013, at]);
  });

  it("a socket whose join day's share is spent, after midnight in Vietnam but in the same UTC day, is closed to come back to today's (1013), not told no more hands", async () => {
    const { host } = await room("203.0.113.83");
    await setAsked(host.id, SHARES.guestShare);
    const dayEnd = (DAY + 1) * 24 * HOUR - 7 * HOUR;
    await skew(host.table, dayEnd + HOUR - NOW);
    await pings(host, TABLE_LIMITS.requestsTakenEvery + 1);
    expect([host.closedWith, await asked(host.id, DAY + 1)]).toEqual([1013, 0]);
  });

  it("a deal after midnight in Vietnam counts a seated guest's address on the day its key is salted with, whose row is full: not dealt in, and closed to come back to today's (1013)", async () => {
    const ip = "203.0.113.85";
    const { host } = await room(ip);
    await setAsked(await addressKey(ip), SHARES.addressShare, DAY);
    const dayEnd = (DAY + 1) * 24 * HOUR - 7 * HOUR;
    await skew(host.table, dayEnd + HOUR - NOW);
    await deal(host, { t: "start" });
    expect([host.closedWith, await asked(await addressKey(ip), DAY + 1)]).toEqual([1013, 0]);
  });

  it("a join the Worker salts just before midnight in Vietnam keeps that day on the seat, though the table's clock has passed midnight", async () => {
    const ip = "203.0.113.78";
    const { host, code } = await room(ip);
    const dayEnd = (DAY + 1) * 24 * HOUR - 7 * HOUR;
    await skew(host.table, dayEnd + 1_000 - NOW);
    const late = await newAccount();
    expect((await call("POST", TABLE_JOIN_PATH, { key: late.key, body: { code }, now: dayEnd - 1_000, ip })).status).toBe(200);
    expect(await snapshot(host.table, (v) => v.state!.seats.find((x) => x.account === late.id)?.ipDay)).toBe(DAY);
  });

  it("a seated guest whose key is from a day older than the UTC day is closed to come back (1013) and not dealt in", async () => {
    const { host } = await room("203.0.113.84");
    const dayEnd = (DAY + 1) * 24 * HOUR - 7 * HOUR;
    await skew(host.table, dayEnd + 8 * HOUR - NOW);
    await deal(host, { t: "start" });
    expect([host.closedWith, await snapshot(host.table, (v) => v.state!.phase)]).toEqual([1013, "waiting"]);
  });
});
