-- Coins ("xu"): free in-game currency for the server-run card tables.
-- Separate from points (the leaderboard). docs/backend.md, "Coins are not
-- money", has the safeguards; the database enforces the hard ones itself.

ALTER TABLE accounts ADD COLUMN coins INTEGER NOT NULL DEFAULT 0 CHECK (coins >= 0);
-- Coins lost at tables on `coin_day` (Vietnam clock), stakes in play
-- counted as lost until settled. The cap is in `coin_settings` (below).
ALTER TABLE accounts ADD COLUMN coin_day INTEGER NOT NULL DEFAULT 0;
ALTER TABLE accounts ADD COLUMN coin_day_loss INTEGER NOT NULL DEFAULT 0;

-- Tunable coin limits the database itself enforces. Keep max_loss_per_day
-- equal to COINS.maxLossPerDay in server/src/coins.ts (a test checks); to
-- change it, a migration updates the row (no table rebuild).
CREATE TABLE coin_settings (
  key TEXT PRIMARY KEY,
  value INTEGER NOT NULL
) WITHOUT ROWID;
INSERT INTO coin_settings (key, value) VALUES ('max_loss_per_day', 2000);
-- Raising a day's loss past the cap aborts the statement, and so its whole
-- batch (the error text contains "CHECK", which the code reads).
CREATE TRIGGER accounts_coin_loss_cap BEFORE UPDATE OF coin_day_loss ON accounts
WHEN NEW.coin_day_loss > OLD.coin_day_loss
  AND NEW.coin_day_loss > (SELECT value FROM coin_settings WHERE key = 'max_loss_per_day')
BEGIN SELECT RAISE(ABORT, 'CHECK failed: daily coin loss cap'); END;
-- Coins earned from single-player runs on `coin_day`, for their daily cap.
ALTER TABLE accounts ADD COLUMN coin_day_play INTEGER NOT NULL DEFAULT 0;

-- A run's outcome, decided inside its result's transaction: points before
-- the daily cap (`earned`), and coins given for it.
ALTER TABLE tickets ADD COLUMN earned INTEGER;
ALTER TABLE tickets ADD COLUMN coins INTEGER;

-- One row per account and day the daily bonus was claimed. The primary key
-- makes a second claim fail and roll its whole batch back.
CREATE TABLE coin_claims (
  account_id TEXT NOT NULL,
  day INTEGER NOT NULL,
  PRIMARY KEY (account_id, day)
) WITHOUT ROWID;

-- Every change to a balance, append-only (the triggers refuse changes).
CREATE TABLE coin_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  -- play, daily_login, topup, challenge, stake_hold, stake_refund, settle
  reason TEXT NOT NULL,
  amount INTEGER NOT NULL,
  balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
  -- What it belongs to: a run ticket, a day, a table hand.
  ref TEXT NOT NULL DEFAULT ''
);
CREATE INDEX coin_ledger_account ON coin_ledger(account_id, id);
CREATE TRIGGER coin_ledger_no_update BEFORE UPDATE ON coin_ledger
BEGIN SELECT RAISE(ABORT, 'coin_ledger is append-only'); END;
CREATE TRIGGER coin_ledger_no_delete BEFORE DELETE ON coin_ledger
BEGIN SELECT RAISE(ABORT, 'coin_ledger is append-only'); END;

-- One row per table hand with stakes held. `settles` may reach 1 once: a
-- second settlement or refund breaks the CHECK and rolls its whole batch back.
CREATE TABLE coin_hands (
  ref TEXT PRIMARY KEY,
  tier TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  settles INTEGER NOT NULL DEFAULT 0 CONSTRAINT once_only CHECK (settles <= 1),
  outcome TEXT,
  -- Conservation guard of the settlement's transaction: the seated players'
  -- coins before it, then, as its last statement, how far the result is
  -- from "balances up by exactly the pot, the hand's ledger sums to zero".
  guard_before INTEGER,
  guard_off INTEGER CONSTRAINT mint_guard CHECK (guard_off IS NULL OR guard_off = 0)
) WITHOUT ROWID;
-- For the clean-up of hands left open.
CREATE INDEX coin_hands_open ON coin_hands(settles, created_at);

-- The stakes of a hand while it is played.
CREATE TABLE coin_holds (
  ref TEXT NOT NULL,
  account_id TEXT NOT NULL,
  stake INTEGER NOT NULL CHECK (stake > 0),
  -- The day the stake was counted against the daily loss cap.
  day INTEGER NOT NULL,
  PRIMARY KEY (ref, account_id)
) WITHOUT ROWID;
-- "Is this player staked anywhere?", the first question a table asks.
CREATE INDEX coin_holds_account ON coin_holds(account_id);
