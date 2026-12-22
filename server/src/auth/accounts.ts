import type { Env } from "../index";
import { dailyLimitOf, limitIp } from "../limits/api";
import { HOUR_MS, LIMITS } from "../shared/config";
import { newDeviceKey, newId, newRecoveryCode, normalizeRecoveryCode, sha256 } from "../shared/crypto";
import { HttpError, json } from "../shared/http";
import { dayOf, weekOf, weekStart } from "../shared/time";
import { googleNonce, KeySource, TokenError, verifyIdToken } from "./google";
import { blockedNickname, cleanNickname } from "./names";

export interface Account {
  id: string;
  nickname: string;
  total: number;
  runs: number;
  day: number;
  day_points: number;
  nick_day: number;
  nick_changes: number;
  google_sub: string | null;
  coins: number;
  coin_day: number;
  coin_day_play: number;
}

const DEVICE_KEY = /^nak_[A-Za-z0-9_-]{43}$/;

export function keyOf(input: Record<string, unknown>): string {
  return typeof input.key === "string" && DEVICE_KEY.test(input.key) ? input.key : "";
}

export async function authed(env: Env, key: string): Promise<Account | null> {
  if (!key) {
    return null;
  }
  return env.DB.prepare(
    `SELECT a.id, a.nickname, a.total, a.runs, a.day, a.day_points, a.nick_day, a.nick_changes, a.google_sub,
            a.coins, a.coin_day, a.coin_day_play
     FROM device_keys k JOIN accounts a ON a.id = k.account_id WHERE k.hash = ?`,
  )
    .bind(await sha256(key))
    .first<Account>();
}

export async function requireAccount(env: Env, key: string): Promise<Account> {
  const account = await authed(env, key);
  if (!account) {
    // Only a well-formed key that is not (or no longer) known says
    // "key_revoked": it is what tells the page to forget its stored key.
    if (key) {
      throw new HttpError(401, "key_revoked", "this device key is not valid any more");
    }
    throw new HttpError(401, "unauthorized", "missing device key");
  }
  return account;
}

async function weekPoints(env: Env, id: string, week: number): Promise<number> {
  const row = await env.DB.prepare("SELECT points FROM weekly WHERE week = ? AND account_id = ?").bind(week, id).first<{ points: number }>();
  return row ? row.points : 0;
}

export async function profile(env: Env, a: Account, now: number) {
  const week = weekOf(now);
  return {
    id: a.id,
    nickname: a.nickname,
    total: a.total,
    week: await weekPoints(env, a.id, week),
    runs: a.runs,
    today: a.day === dayOf(now) ? a.day_points : 0,
    dailyCap: LIMITS.dailyPoints,
    weekId: week,
    weekEndsAt: weekStart(week + 1),
    google: a.google_sub !== null,
    coins: a.coins,
  };
}

/** Adds a device key to an account, dropping the oldest past the limit. */
async function addDeviceKey(env: Env, accountId: string, now: number): Promise<string> {
  const key = newDeviceKey();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO device_keys (hash, account_id, created_at) VALUES (?, ?, ?)").bind(await sha256(key), accountId, now),
    env.DB.prepare(
      `DELETE FROM device_keys WHERE account_id = ?1 AND hash NOT IN
       (SELECT hash FROM device_keys WHERE account_id = ?1 ORDER BY created_at DESC LIMIT ?2)`,
    ).bind(accountId, LIMITS.deviceKeys),
  ]);
  return key;
}

export async function createAccount(env: Env, req: Request, now: number): Promise<Response> {
  await limitIp(env, req, "account", LIMITS.accountsPerIpHour, now);
  await limitIp(env, req, "account_day", LIMITS.accountsPerIpDay, now, 24 * HOUR_MS);
  const id = newId();
  const recovery = newRecoveryCode();
  await env.DB.prepare("INSERT INTO accounts (id, recovery_hash, created_at) VALUES (?, ?, ?)")
    .bind(id, await recoveryHash(recovery), now)
    .run();
  const key = await addDeviceKey(env, id, now);
  return json({ id, key, recovery, nickname: "" }, 201);
}

export async function recover(env: Env, req: Request, input: Record<string, unknown>, now: number): Promise<Response> {
  await limitIp(env, req, "recover", LIMITS.recoveriesPerIpHour, now);
  const code = normalizeRecoveryCode(String(input.code ?? ""));
  const row = code
    ? await env.DB.prepare("SELECT id, nickname FROM accounts WHERE recovery_hash = ?").bind(await recoveryHash(code)).first<{ id: string; nickname: string }>()
    : null;
  if (!row || !code) {
    throw new HttpError(404, "unknown_code", "no account has this recovery code");
  }
  const key = await addDeviceKey(env, row.id, now);
  return json({ id: row.id, key, recovery: formatCode(code), nickname: row.nickname });
}

/** The stored form of a recovery code: the hash of its normalised form. */
async function recoveryHash(code: string): Promise<string> {
  return sha256(normalizeRecoveryCode(code) ?? code);
}

function formatCode(code: string): string {
  return code.match(/.{4}/g)!.join("-");
}

/**
 * A new recovery code. The old code stops working and every other device's
 * key is revoked too ("sign out everywhere else"), so a leaked code or a
 * key it gave cannot keep the account.
 */
export async function newRecovery(env: Env, req: Request, key: string, now: number): Promise<Response> {
  const a = await requireAccount(env, key);
  await limitIp(env, req, "write", LIMITS.writesPerIpHour, now);
  const recovery = newRecoveryCode();
  await env.DB.batch([
    env.DB.prepare("UPDATE accounts SET recovery_hash = ? WHERE id = ?").bind(await recoveryHash(recovery), a.id),
    env.DB.prepare("DELETE FROM device_keys WHERE account_id = ? AND hash <> ?").bind(a.id, await sha256(key)),
  ]);
  return json({ recovery, otherDevicesSignedOut: true });
}

export async function setNickname(env: Env, req: Request, key: string, input: Record<string, unknown>, now: number, renamed: () => void): Promise<Response> {
  const a = await requireAccount(env, key);
  await limitIp(env, req, "write", LIMITS.writesPerIpHour, now);
  const raw = input.nickname;
  if (typeof raw !== "string") {
    throw new HttpError(400, "bad_nickname", "nickname must be a string");
  }
  const nickname = cleanNickname(raw);
  if (!nickname) {
    throw new HttpError(400, "bad_nickname", "nickname is empty after cleaning");
  }
  if (blockedNickname(nickname)) {
    throw new HttpError(422, "nickname_refused", "please pick another nickname");
  }
  if (nickname === a.nickname) {
    return json({ nickname });
  }
  const today = dayOf(now);
  const changes = a.nick_day === today ? a.nick_changes : 0;
  if (changes >= LIMITS.nicknameChangesPerDay) {
    throw new HttpError(429, "rate_limited", "too many nickname changes today");
  }
  try {
    await env.DB.prepare("UPDATE accounts SET nickname = ?, nick_day = ?, nick_changes = ? WHERE id = ?")
      .bind(nickname, today, changes + 1, a.id)
      .run();
  } finally {
    renamed();
  }
  return json({ nickname });
}

/**
 * Links the Google account of an ID token to the caller's game account. When
 * that Google account already belongs to another game account (a second
 * device), it answers `other_account` with both totals and changes nothing;
 * asked again with `switch: true`, it gives this device a key to the linked
 * account. The caller's own account is never changed or merged: its points
 * stay on it, reachable with its key or recovery code.
 */
export async function googleLink(env: Env, req: Request, key: string, input: Record<string, unknown>, now: number, keys: KeySource): Promise<Response> {
  const a = await requireAccount(env, key);
  await limitIp(env, req, "write", LIMITS.writesPerIpHour, now);
  let sub: string;
  try {
    sub = await verifyIdToken(String(input.idToken ?? ""), env.GOOGLE_CLIENT_ID || "", keys, now, await googleNonce(key));
  } catch (e) {
    if (e instanceof TokenError) {
      if (e.message === "google_disabled") {
        throw new HttpError(404, "google_disabled", "Google sign-in is not set up on this server");
      }
      if (e.message === "google_keys_unavailable") {
        throw new HttpError(503, e.message, "Google's keys could not be fetched; try again");
      }
      throw new HttpError(401, "bad_token", e.message);
    }
    throw e;
  }
  if (a.google_sub === sub) {
    return json({ status: "linked", ...(await profile(env, a, now)) });
  }
  const owner = await env.DB.prepare("SELECT id, nickname, total FROM accounts WHERE google_sub = ?")
    .bind(sub)
    .first<{ id: string; nickname: string; total: number }>();
  if (!owner) {
    if (a.google_sub !== null) {
      throw new HttpError(409, "linked_to_another_google_account", "this game account is linked to another Google account");
    }
    const done = await env.DB.prepare("UPDATE accounts SET google_sub = ? WHERE id = ? AND google_sub IS NULL")
      .bind(sub, a.id)
      .run()
      .catch((e: unknown) => {
        if (dailyLimitOf(e)) throw e;
        return null;
      });
    if (!done || done.meta.changes !== 1) {
      throw new HttpError(409, "link_conflict", "linked elsewhere at the same moment; try again");
    }
    return json({ status: "linked", ...(await profile(env, { ...a, google_sub: sub }, now)) });
  }
  if (input.switch !== true) {
    return json({
      status: "other_account",
      other: { nickname: owner.nickname, total: owner.total },
      current: { nickname: a.nickname, total: a.total, google: a.google_sub !== null },
    });
  }
  const switched = await addDeviceKey(env, owner.id, now);
  return json({ status: "switched", id: owner.id, key: switched, nickname: owner.nickname });
}

/** Signs this device out of a Google-linked account: its key stops working. */
export async function signOut(env: Env, req: Request, key: string, now: number): Promise<Response> {
  const a = await requireAccount(env, key);
  await limitIp(env, req, "write", LIMITS.writesPerIpHour, now);
  if (a.google_sub === null) {
    // Without Google or the recovery code, a guest account would be lost.
    throw new HttpError(409, "not_signed_in", "only a Google-linked account can sign out");
  }
  await env.DB.prepare("DELETE FROM device_keys WHERE hash = ?").bind(await sha256(key)).run();
  return json({ ok: true });
}

/** The accounts among these that are linked to Google: any other is a guest. Reads only. */
export async function googleLinked(db: D1Database, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = (await db.prepare(`SELECT id FROM accounts WHERE id IN (${ids.map(() => "?").join(",")}) AND google_sub IS NOT NULL`).bind(...ids).all<{ id: string }>()).results;
  return new Set(rows.map((r) => r.id));
}

/** The key hashes among these that no device key matches any more. */
export async function isRevoked(db: D1Database, hashes: string[]): Promise<Set<string>> {
  const want = [...new Set(hashes.filter((h) => /^[0-9a-f]{64}$/.test(h)))];
  if (want.length === 0) return new Set();
  const rows = (await db.prepare(`SELECT hash FROM device_keys WHERE hash IN (${want.map(() => "?").join(",")})`).bind(...want).all<{ hash: string }>()).results;
  const live = new Set(rows.map((r) => r.hash));
  return new Set(want.filter((h) => !live.has(h)));
}
