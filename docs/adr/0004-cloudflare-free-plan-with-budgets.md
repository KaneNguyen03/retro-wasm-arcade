# 0004. Cloudflare free plan, with write budgets and daily caps

- Status: Accepted
- Date: 2026-11-28 (`60aafd7`, `f4077d3`)
- Source: AGENTS.md "Free services only", `docs/backend.md` "Platform and the free plan" and "Budget", `server/src/tables/config.ts`, `server/src/index.ts`

## Context

The owner allows free services only. Cloudflare Pages (free) hosts the site;
Workers, D1 and Durable Objects on the free plan host the server. The free
limits are per day (for D1, 100,000 rows written), and a request past them
fails rather than bills.

## Decision

Stay on the free plan and design to its limits: rows written are treated as
the scarcest resource, every route's writes are counted (`docs/backend.md`
"Budget"), and the server enforces daily caps and per-socket and per-table
rate limits so no client can spend the day's budget:
- points per account;
- hands per account and per address (on the Vietnam day, the day players
  see as "today");
- at all tables together, on Cloudflare's own day (UTC, when its limits
  reset), every storage write the tables make (`writesAllTablesDay`), the
  D1 rows of their deals and bills (`d1RowsAllTablesDay`) and the Durable
  Object requests they cause (`requestsAllTablesDay`).

The table limits are in `server/src/tables/config.ts`. The write count at
all tables only ever goes up, so a retried bill over-counts, never
under-counts.
Each deal holds room for its hand (`table_holds`) in the same D1 batch that
takes it, so tables dealt together cannot pass the cap together. Past the
cap tables bill at every event, and a hard stop (`writesStopDay`, 90,000)
ends every hand at a table that bills, sends its players away and refuses
comebacks for the rest of the UTC day, leaving 10,000 rows below the
account's 100,000: about 7,000 once the PoC's tables reach their 3,000 stop,
for both lobbies and for writes not yet billed. That margin is not metered:
nothing holds the lobbies
([#43](https://github.com/KaneNguyen03/retro-wasm-arcade/issues/43)) or the
unbilled writes
([#55](https://github.com/KaneNguyen03/retro-wasm-arcade/issues/55)) to it.
Deals stop when the tables' D1 rows reach 25,000 a day; with the hands still in
play and the bills that follow, the tables write about 40,000 at worst, the
PoC's tables about 2,500 (with their own small lines for storage writes too,
3,000 at most of the account's 100,000), so runs and accounts keep about
57,000.
Amended 2026-12-03 (PR #41): before, the total was 1,100 hands on the
Vietnam day, sized at 80 writes a hand.
Amended 2026-12-05 (PR #51): the stop is kept in each table's state and
acts at once; deals count D1 rows (25,000 a day) in place of 4,000 hands.
Amended 2026-12-05 (PR #54): the PoC's tables have lines of their own
(`TABLE_*` vars, 2,500 and 3,000 storage writes and 1,500 D1 rows), out of
production's margin, so both deployments fit the account's quotas.
Amended 2026-12-07: Durable Object requests (100,000 a day for the whole
Cloudflare account, the PoC's included) are counted by the tables and billed
in the same `table_writes` row. A held socket spends them without any Worker
request, so per-address limits alone let two addresses spend the day. Past
80,000 the Worker seats nobody new; at 90,000 the hard stop above (the PoC:
2,500 and 3,000). The request count is an estimate, not a bound: some paths
are not counted, and units can be lost on an eviction (`docs/online-tables.md`,
"Durable Object requests"). Two addresses of unused joins reach the 80,000
line in about 19 hours and close new seats for the rest of the UTC day.
Clarified 2026-12-08 (PR #60): the 7,000 left is a margin nothing meters,
not a limit; both deployments fit the storage-write quota only while the
lobbies and the unbilled writes stay within it.
Amended 2026-12-11 (PR #122): the leaderboard's budget for fresh rank
counts writes its D1 rows into the same tally (`table_writes.d1_rows`),
at most two fifths of it (`rank_writes`: 10,000 of 25,000, 600 of the PoC's
1,500), so board views alone never close the tables, which keep at least
15,000. The rows those counts read stop at 1,500,000 a UTC day
(`docs/backend.md`, "The budget for fresh rank counts").
Amended 2026-12-11 (plan step 0.3): when a daily quota is spent anyway,
the server says so instead of failing: `503 daily_limit` with when the
quotas reset, a table's sockets closed with 4006, and a table that writes
nothing while it answers from memory for 10 minutes (never past 00:00 UTC)
before it reads its state again; a hand still in play when it stopped is
voided at that read, its stakes refunded once, and a settlement the stop
cut short is retried. Storage-size
errors, which do not reset at 00:00 UTC, stay errors (`docs/backend.md`,
"The daily limit").
Amended 2026-12-21 (Bomb Factory online, PR 2): every incoming socket
message and every socket that closes is counted as one request, not 20
messages as one: billing takes 20 as one, but no page says the daily limit
does (`docs/game-services.md`, "What settles the count"). The account's
100,000 are shared out by their stops: the card tables, the lobby and
Lantern Quays 34,000 (nobody new is seated past 30,000), the bomb arena
60,000 (its `open` refuses a round past 48,000 held and counted), the PoC
3,000 (2,800 and 3,000; no arena round) and 3,000 kept back. The busiest
day of the first nine counted 1,876. What a socket sends after the server
has closed it is recorded (`stray_messages`), not counted: nothing can cut
it off, and counting it would let one client stop every table. Each
account (3,000) and each address (10,000) has a share of the counted
requests a Vietnam day, taken before a table counts; past it the socket is
closed with 4005 and the Worker refuses its joins, so one address is
counted at most about 25,700 times in a UTC day, under the line; a class
of 20 on one school address gets about 170 hands of four an evening
(`docs/online-tables.md`, "What one abuser can still do").

## Consequences

- An abusive client is refused before it exhausts the shared budget, at the
  cost of honest players being refused once a cap is reached. For Durable
  Object requests this holds only on the paths the tables count; the others
  cost the sender a Worker request each.
- New routes and table messages must state their write cost.
- The step up, if ever needed, is the Workers Paid plan; that is the owner's
  call.
