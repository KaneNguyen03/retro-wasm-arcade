-- Online tables, after the security review of PR #13.

-- Coins won at tables per account and day, at any table (public or private):
-- the cap on what any number of puppet accounts can feed one account by
-- losing on purpose (tables/escrow.ts, STAKE_RULES.tableWinPerDay). Replaces
-- coin_private_wins, which covered private rooms only (never used with
-- stakes on, so it holds nothing).
CREATE TABLE coin_table_wins (
  account_id TEXT NOT NULL,
  day INTEGER NOT NULL,
  won INTEGER NOT NULL DEFAULT 0,
  cap INTEGER NOT NULL,
  CONSTRAINT cap_table_win CHECK (won <= cap),
  PRIMARY KEY (account_id, day)
) WITHOUT ROWID;
DROP TABLE coin_private_wins;

-- Hands dealt to each account per day (Vietnam clock), for the daily cap on
-- hands (tables/config.ts, TABLE_LIMITS.handsPerAccountDay).
CREATE TABLE table_hands (
  account_id TEXT NOT NULL,
  day INTEGER NOT NULL,
  hands INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, day)
) WITHOUT ROWID;
