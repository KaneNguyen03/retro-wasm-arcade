-- Online card tables (docs/online-tables.md): what the D1 side needs beyond
-- the escrow of 0002_coins.sql. The tables themselves (seats, the hand, the
-- move log) live in each table's Durable Object, not here.

-- Coins moved between two accounts at tables, per day and per week, against
-- chip dumping (one person feeding a main account from puppet accounts by
-- losing on purpose). `a` < `b`; `net` is what moved from a to b (negative:
-- from b to a). The named CHECK refuses a settlement that would pass the cap;
-- tables/escrow.ts reads the rows first and only sends flows that fit, so
-- the CHECK only fires when two tables settle the same pair at once, and the
-- table then retries with fresh numbers.
CREATE TABLE coin_pairs (
  -- "d:<day>" or "w:<week>" on the Vietnam clock.
  period TEXT NOT NULL,
  a TEXT NOT NULL,
  b TEXT NOT NULL,
  net INTEGER NOT NULL DEFAULT 0,
  cap INTEGER NOT NULL,
  CONSTRAINT cap_pair CHECK (net BETWEEN -cap AND cap),
  PRIMARY KEY (period, a, b)
) WITHOUT ROWID;

-- Coins won in private rooms (where players choose their tablemates) per
-- account and day: the cap on what any number of puppets can feed one
-- account there.
CREATE TABLE coin_private_wins (
  account_id TEXT NOT NULL,
  day INTEGER NOT NULL,
  won INTEGER NOT NULL DEFAULT 0,
  cap INTEGER NOT NULL,
  CONSTRAINT cap_private CHECK (won <= cap),
  PRIMARY KEY (account_id, day)
) WITHOUT ROWID;

-- Pairs whose flows were cut by a cap, for the owner to look at
-- (docs/online-tables.md, "Chip dumping"). Nothing reads it automatically.
CREATE TABLE coin_flags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  winner TEXT NOT NULL,
  loser TEXT NOT NULL,
  ref TEXT NOT NULL,
  reason TEXT NOT NULL
);
CREATE INDEX coin_flags_at ON coin_flags(at);
