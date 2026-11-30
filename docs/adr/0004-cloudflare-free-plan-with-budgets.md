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
"Budget"), and the server enforces daily caps (points per account, hands per
account, per address and in total) and per-socket and per-table rate limits
so no client can spend the day's budget. The table limits are in
`server/src/tables/config.ts` (`writesPerHand` and the daily hand caps).

## Consequences

- An abusive client is refused before it exhausts the shared budget, at the
  cost of honest players being refused once a cap is reached (and today also
  when they try to rejoin a table they dropped from, which is a known bug).
- New routes and table messages must state their write cost.
- The step up, if ever needed, is the Workers Paid plan; that is the owner's
  call.
