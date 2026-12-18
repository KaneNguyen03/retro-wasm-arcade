-- Lantern Quays: the milliseconds its games kept table objects awake in a UTC
-- day, as the tables estimate them (a game counts from its deal to its end).
-- An estimate, not Cloudflare's bill. A deal is refused once it and the
-- games in play would pass TABLE_LIMITS.quaysAwakeMsDay
-- (limits/budgets.ts; docs/online-tables.md, "Awake time").
ALTER TABLE table_writes ADD COLUMN quays_ms INTEGER NOT NULL DEFAULT 0;
