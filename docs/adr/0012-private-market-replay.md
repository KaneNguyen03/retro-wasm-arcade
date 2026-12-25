# 0012. Share the property rules and replay public turns

- Status: Accepted; amended 2026-12-22 (no round limit, a ranked clock and a rules version, below)
- Date: 2026-12-18
- Source: the PR that adds Lantern Quays (`crates/quays`) and its private rooms

## Context

Friends need to play on a shared device or from a private room on separate devices. Each turn has a roll and a decision, and an online game has a bounded number of turns. All holdings are public. Only future dice and events must stay on the server. The existing service already handles room codes, identity, seat limits, timers, storage, reconnects and quotas.

## Decision

Keep the deterministic economics, turn order, bot and replay in `crates/quays`. The crate is `no_std` and depends only on `proto` for shared limits and scoring. The client links it for local play, previews and reconstruction. The server's existing `core-wasm` module exposes a separate set of game handles and supplies the seeded rolls. The Worker validates message shape, game number and move count and derives the seat from the socket. Only the Rust engine can commit a transaction.

Use the private-room path of the existing [server-authoritative tables](0002-server-authoritative-tables-on-durable-objects.md). The Durable Object stores the seed, occupied-seat mask and accepted moves. After eviction it replays these into a fresh handle. A public snapshot contains the occupied seats, the revealed rolls and the accepted actions, both bounded. A client can miss any number of broadcasts and still reconstruct the board. An invalid move consumes no random number. The server keeps future rolls, device keys and account identifiers private.

Only the first local seat submits an ordinary capped arcade run. The private game does not enter coin eligibility or settlement, issue table points or use the card games' practice balances.

## Consequences

The third game adds a branch to the shared table service. Reuse keeps the existing quota accounting, admission checks and one state writer, without another Durable Object, migration or per-move D1 write. A bounded public replay keeps the wire format small and avoids a second economy implementation in TypeScript. A change to the rules or roll encoding must account for games still in progress and clients using the previous build. Version or drain incompatible games before changing those semantics. Longer games or hidden holdings would require a different snapshot format.

`scripts/check.sh` enforces the crate boundary, runs deterministic simulations and protocol fixtures and plays a full private game in four browser contexts.

Amended 2026-12-22 (the second version of the rules). The first version
ended every game after 12 rounds, so a snapshot held at most 48 rolls and
96 actions, and a room that ran past 20 minutes was aborted.

- **No round limit.** A game goes on until a player meets a winning
  condition of [the rules](../lantern-quays.md). On one device the players
  may also settle by wealth once 20 minutes have passed, and need not.
- **At the room deadline, settle the last turn.** At 20 minutes no new
  roll starts. A bot makes any decision still open. A goal completed
  by that decision wins. Otherwise the game ranks by wealth, with ties.
- **The replay stays bounded** at 720 actions and 360 rolls
  (`proto::QUAYS_MAX_PLIES`), about 4 KB, and a room that reaches the bound
  ranks the same way. The snapshot format did not need to change for the
  longer game. The clock is not an action, so the results phase tells the
  client that a game was closed before its rules ended it.
- **The replay carries a rules version** (`proto::QUAYS_VERSION`, now 3),
  the "version" of the Consequences above. The table stores it at the deal,
  sends it as `hand.v` in play and in the results, and refuses a move
  without it. It aborts a stored game of another version and never replays
  it. The choice codes of version 1 keep their numbers and the new actions
  got free ones, yet the squares, prices and rents changed, so the same
  codes would lead to another board. Version 3 changes the order of forced
  sales, so a version 2 replay can leave different properties in play.
- **The seed stays on the table.** Longer games reveal more rolls and
  nothing else.
- **The server's module speaks interface 17.** `lq_new` now deals the
  bounded online game, and `lq_view` adds `leaders`, the seats ahead at the
  moment, which the table records as the winners however a game ends.

The client and the Worker must come from the same commit
([online tables](../online-tables.md), "Deploying a rules change").
