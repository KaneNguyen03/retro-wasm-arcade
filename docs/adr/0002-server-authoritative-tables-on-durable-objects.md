# 0002. Server-authoritative card tables on Durable Objects

- Status: Accepted
- Date: 2026-11-28 (`f4077d3`)
- Source: `server/src/tables/table.ts`, `server/src/tables/lobby.ts`, `docs/online-tables.md`, `docs/overview.md` "Architecture"

## Context

Online tables have hidden information (other hands, the deck) and, behind a
switch, coin stakes. A client cannot be trusted with either. The hosting is
Cloudflare's free plan (ADR 0004), which offers Workers, D1 and SQLite-backed
Durable Objects, but no long-running server.

## Decision

Each table is one `CardTable` Durable Object holding its seats, a secret seed
and the moves so far; it deals, checks every move with the rules wasm
(ADR 0001), plays bots and stand-ins, and settles. Clients connect over
hibernating WebSockets. A single function, `viewFor`, writes every state a
client receives, so another hand, the seed and the deck order never leave the
object except when the rules reveal them. After an eviction the object
rebuilds the hand by replaying the stored moves from the seed. A `TableLobby`
Durable Object handles quick join and who sits where.

## Consequences

- Cheating by editing the page cannot see hidden cards or forge a move.
- Every message may cost a storage write, so writes per hand are budgeted
  (`writesPerHand`, socket and table limits in `server/src/tables/config.ts`).
- Replay from the seed requires the rules to stay deterministic (ADR 0001).
- `table.ts` holds both games today; see "Known debts" in
  `docs/architecture.md`.
