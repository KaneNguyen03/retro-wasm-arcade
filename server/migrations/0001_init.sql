-- Neon Arcade API, first schema. docs/backend.md describes every table.
-- Times are milliseconds since 1970 (UTC). Days and weeks are numbered on the
-- Asia/Ho_Chi_Minh clock (UTC+7, no daylight saving): see src/time.ts.

-- One row per player. No personal data: the nickname is the only thing a
-- player types in, and the secrets are stored as SHA-256 hashes.
CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  nickname TEXT NOT NULL DEFAULT '',
  recovery_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  total INTEGER NOT NULL DEFAULT 0,
  runs INTEGER NOT NULL DEFAULT 0,
  -- Points banked on `day`, for the daily cap.
  day INTEGER NOT NULL DEFAULT 0,
  day_points INTEGER NOT NULL DEFAULT 0,
  -- Nickname changes made on `nick_day`, for their daily limit.
  nick_day INTEGER NOT NULL DEFAULT 0,
  nick_changes INTEGER NOT NULL DEFAULT 0,
  -- The Google account's subject id once the player signs in with Google;
  -- nothing else from Google is kept. One Google account, one game account.
  google_sub TEXT UNIQUE
);

-- Device keys: the bearer tokens, hashed. A new device joins an account with
-- its recovery code and gets its own key; the others keep working.
CREATE TABLE device_keys (
  hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  created_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX device_keys_account ON device_keys(account_id, created_at);

-- Run tickets: one per started run, spent by the run's result.
CREATE TABLE tickets (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  game TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  finished_at INTEGER,
  score INTEGER,
  points INTEGER,
  -- 'ok', 'capped', 'abandoned' or the reason it was refused.
  verdict TEXT,
  -- Set to 1 when the ticket is spent, in the same transaction as the
  -- result's credit; the CHECK makes a second spend roll its batch back.
  spends INTEGER NOT NULL DEFAULT 0 CHECK (spends <= 1)
) WITHOUT ROWID;
CREATE INDEX tickets_account ON tickets(account_id, created_at);

-- Best score per account and game, for the new-best bonus.
CREATE TABLE bests (
  account_id TEXT NOT NULL,
  game TEXT NOT NULL,
  score INTEGER NOT NULL,
  PRIMARY KEY (account_id, game)
) WITHOUT ROWID;

-- Points earned per account and week. `reached_at` breaks ties: who got
-- there first ranks first.
CREATE TABLE weekly (
  week INTEGER NOT NULL,
  account_id TEXT NOT NULL,
  points INTEGER NOT NULL,
  reached_at INTEGER NOT NULL,
  PRIMARY KEY (week, account_id)
) WITHOUT ROWID;
CREATE INDEX weekly_board ON weekly(week, points DESC, reached_at);

-- Fixed-window request counters for rate limits by IP. `key` holds a salted
-- hash of the address, never the address; rows are deleted daily.
CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
) WITHOUT ROWID;

-- Server settings made on first use (the salt for IP hashes).
CREATE TABLE meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) WITHOUT ROWID;
