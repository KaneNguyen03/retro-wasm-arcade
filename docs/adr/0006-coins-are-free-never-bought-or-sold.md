# 0006. Coins are earned free, never bought, sold or transferred

- Status: Accepted
- Date: 2026-11-28 (`60aafd7`)
- Source: `docs/backend.md` "Coins are not money", `server/src/coins/coins.ts`, `server/migrations/0002_coins.sql`, AGENTS.md; the legal and abuse reasoning in Context is inferred

## Context

The card tables are more fun with something at stake, but anything that can
be bought, sold or moved between players turns a game into gambling or a
market, with legal and abuse consequences the owner does not want.

## Decision

Coins are a free in-game currency, separate from points. They are only
earned by playing, the daily bonus, the daily top-up and (future)
challenges; never sold, bought,
exchanged or cashed out; never transferable between players; and wagered only
at server-run tables, whose settlement is zero-sum over the hand's stakes.
Stakes stay behind `TABLE_STAKES`, which is off.

## Consequences

- There is no payment code and there must never be a route that sends, sells
  or cashes out coins; a server test checks those routes do not exist.
- Every PR touching coins or wagers needs the security review
  (`docs/security.md`).
- Chip dumping between accounts is limited by pair caps in the escrow
  (`server/src/coins/escrow.ts`).
