# 0012. Share the property rules and replay public turns

Proposed on 2026-12-18 for Lantern Quays. Retired on 2027-01-01: the owner folded the hub's property board games into one, and Lantern Quays, `crates/quays` and its exports were removed. The text below is kept as the record of that design; [ADR 0016](0016-board-game-steps-and-chances.md) is the board game's.

## Context

Friends need to play on a shared device or from a private room on separate devices. Each game lasts at most 48 turns, each with a roll and a decision. All holdings are public. Only future dice and events must stay on the server. The existing service already handles room codes, identity, seat limits, timers, storage, reconnects and quotas.

## Decision

Keep the deterministic economics, turn order, bot and replay in `crates/quays`. The crate is `no_std` and depends only on `proto` for shared limits and scoring. The client links it for local play, previews and reconstruction. The server's existing `core-wasm` module exposes a separate set of game handles and supplies the seeded rolls. The Worker validates message shape, game number and move count and derives the seat from the socket. Only the Rust engine can commit a transaction.

Use the private-room path of the existing [server-authoritative tables](0002-server-authoritative-tables-on-durable-objects.md). The Durable Object stores the seed, occupied-seat mask and accepted moves. After eviction it replays these into a fresh handle. A public snapshot contains the occupied seats, up to 48 revealed rolls and up to 96 accepted actions. A client can miss any number of broadcasts and still reconstruct the board. An invalid move consumes no random number. The server keeps future rolls, device keys and account identifiers private.

Only the first local seat submits an ordinary capped arcade run. The private game does not enter coin eligibility or settlement, issue table points or use the card games' practice balances.

## Consequences

The third game adds a branch to the shared table service. Reuse keeps the existing quota accounting, admission checks and one state writer, without another Durable Object, migration or per-move D1 write. A bounded public replay keeps the wire format small and avoids a second economy implementation in TypeScript. A change to the rules or roll encoding must account for games still in progress and clients using the previous build. Version or drain incompatible games before changing those semantics. Longer games or hidden holdings would require a different snapshot format.

`scripts/check.sh` enforces the crate boundary, runs deterministic simulations and protocol fixtures and plays a full private game in four browser contexts.
