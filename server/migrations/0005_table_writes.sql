CREATE TABLE table_writes (
  day INTEGER PRIMARY KEY,
  writes INTEGER NOT NULL DEFAULT 0,
  hands INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE table_holds (
  ref TEXT PRIMARY KEY,
  at INTEGER NOT NULL
) WITHOUT ROWID;

INSERT INTO table_writes (day, writes, hands)
SELECT CAST(unixepoch() / 86400 AS INTEGER), SUM(hands) * 80, SUM(hands)
FROM table_hands
WHERE account_id = 'all' AND day IN (CAST(unixepoch() / 86400 AS INTEGER), CAST(unixepoch() / 86400 AS INTEGER) + 1)
HAVING SUM(hands) > 0;
