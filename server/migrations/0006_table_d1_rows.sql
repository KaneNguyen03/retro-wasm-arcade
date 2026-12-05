ALTER TABLE table_writes ADD COLUMN d1_rows INTEGER NOT NULL DEFAULT 0;

UPDATE table_writes SET d1_rows = hands * 7;
