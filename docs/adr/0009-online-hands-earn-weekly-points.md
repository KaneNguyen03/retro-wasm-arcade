# 0009. Online hands earn weekly points

- Status: Accepted; amended 2026-12-14 (an auto-finish is never a move of one's own, below)
- Date: 2026-12-12
- Source: this PR (B1 of "online Tiến lên hands earn weekly points"); the plan and its review in the coordinator's reports

## Context

Only offline runs banked points: a run asks the server for a ticket, plays in
the browser and sends its score, which the server can only judge, not check.
Online Tiến lên hands were played entirely on the server, yet earned
nothing (`docs/online-tables.md`, "Not covered"), so a class playing together
saw their points stand still. The owner chose to make online hands earn
weekly points, with these constraints: the same rule and the same daily cap
as offline; nothing for a seat the player did not play; never twice for one
hand, whatever the table's retries, evictions or daily-limit stops; the D1
rows inside the tables' budget; the decisions in Rust (ADR 0007).

## Decision

When a Tiến lên hand ends, `arcade_core::hand_points::tien_len` (through
`tl_points` in the server's wasm) gives each seat its points: the offline
Bàn tập score (place, rounds won, chops; multiplier 1) through
`proto::points_for` with the win bonus and no new-best bonus, for a person
who did not leave and made a move of their own (a play or a pass from their
socket); at a hand won at the deal, its winner only, when present.

The table queues the seats that earned as a credit in its state, saves the
hand's end, then banks the credit in one D1 batch (`server/src/tables/points.ts`):
a `hand_points` row per account (its primary key makes a repeat change
nothing), the account's and the week's points only when that row is new,
under the daily cap shared with runs (`proto::DAILY_POINTS`), and the rows
counted in the tables' D1 tally. A credit that fails stays queued for the
next hand's end or the table's close. It all sits behind `TABLE_POINTS`,
on in production and in the PoC (the PoC's hands showed about 15 D1 rows
each first); set back to off, it also drops the credits tables still hold,
unsent.

## Consequences

- Online and offline hands score the same, and share the 1,000 a day and the
  weekly board. Abuse is bounded as offline is: the daily cap, 150 hands an
  account a day, the turns' pace; points never move between accounts.
- The tables write more D1 rows: 4 per person who earned and 1 per bank, in
  `d1RowsAllTablesDay`, so the deals stop sooner on a busy day; for Tiến lên
  the storage writes and duration of the Durable Objects still bind first.
- `hand_points` is kept 8 days (the daily clean-up), and a credit for a hand
  dealt more than 7 days ago is never banked, so a key can never be banked
  again once its row is gone.
- Poker earns nothing yet: it needs its own function beside
  `hand_points::tien_len` and nothing else in the table's frame.
- Revisit if the board needs online and offline points apart, or if a game's
  online score should differ from its offline one.

Amended 2026-12-14 (item 67): an auto-finish made while the player was
connected and not away used to count as their own move. A reconnect or a
reaction lifts "away", so a seat whose every turn was played for it could
reconnect or react just before its auto-finish and earn (found by the bot
squad's server fuzz). Now only a play or a pass from the player's socket is
a move of their own, for the points and for the idle rule alike.
