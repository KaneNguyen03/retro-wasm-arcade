-- Weekly points banked from hands at online card tables (docs/online-tables.md,
-- "Weekly points"): one row per hand and account, written in the same
-- transaction as the account's and the week's points. The primary key makes a
-- second credit of the same hand to the same account change nothing.
CREATE TABLE hand_points (
  -- The hand's key: random, made at the deal (never a room code).
  hand TEXT NOT NULL,
  account_id TEXT NOT NULL,
  -- A game id of proto::GAME_IDS.
  game TEXT NOT NULL,
  -- When the hand was dealt.
  at INTEGER NOT NULL,
  -- The hand's points before the daily cap, and those banked after it.
  earned INTEGER NOT NULL,
  points INTEGER NOT NULL,
  PRIMARY KEY (hand, account_id)
) WITHOUT ROWID;
