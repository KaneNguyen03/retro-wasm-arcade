# 0010. Modular monolith, not microservices

- Status: Accepted; its "one Worker" superseded by [0013](0013-game-hub-platform-and-game-services.md) on 2026-12-18 (the domain folders, the check and the money invariant stand)
- Date: 2026-12-13
- Source: the owner's choice of approach A after a comparison of three designs (one Worker split into domain folders; three Workers on one D1; nine Workers on seven D1 databases), scored 33, 23 and 7 of 40 by two independent judges; this PR (M1)

## Context

The owner asked for microservices to get tidy server code that several AI
agents can change at once without stepping on each other. Today one Worker
holds every route in `server/src/index.ts` (about 1,300 lines, touched by
almost every server PR), next to the two Durable Object classes and one D1
database.

On the Workers Free plan every quota belongs to the Cloudflare account, not
to a service, so splitting adds no room
([Workers limits](https://developers.cloudflare.com/workers/platform/limits/),
[pricing](https://developers.cloudflare.com/workers/platform/pricing/),
[D1 limits](https://developers.cloudflare.com/d1/platform/limits/)):

- **Worker requests, 100,000 a day.** A player-day costs 72 requests today
  (about 1,390 players a day) and 28 after the planned request cut (about
  3,570). Cloudflare does not say whether a Worker called through a service
  binding counts against the Free plan's 100,000
  ([service bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/));
  if it does, one hop doubles 28 to 56, about 1,790 players a day.
- **D1, 100,000 rows written a day.** A batch is one transaction inside one
  database only
  ([D1 database API](https://developers.cloudflare.com/d1/worker-api/d1-database/)).
  Databases per service would need an outbox and duplicate checks, about 4 to
  6 more rows per run: 20,000 to 60,000 rows a day at 5,000 to 10,000 runs,
  20 to 60% of the quota. The Free plan allows 10 databases per account; nine
  services on seven databases would need 14 with the PoC.
- **Queues, 10,000 operations a day** (about 3 per message,
  [changelog](https://developers.cloudflare.com/changelog/post/2026-02-04-queues-free-plan/)):
  two events a run would need 30,000 to 60,000.

What keeps points and coins right today is that each credit is one D1 batch:
the ticket's `spends` CHECK and `hand_points`' primary key make it happen
once, the daily caps read the rows inside the same transaction, and
`mint_guard` checks a settlement's conservation before it commits.

## Decision

Keep one API Worker, the `CardTable` and `TableLobby` Durable Objects and
one D1 database. Split `server/src` into domain folders: `shared`, `limits`,
`auth`, `board`, `coins`, `runs` and `tables`, with `index.ts` left as the
router. Another domain reaches a domain only through its `api.ts`, along a
graph without cycles; each D1 table has the domains that may write it. A
domain that owns a table exports functions that return statements; the
caller commits them in its own batch. `tools/architecture/check.js` holds
the graph and the writers, and kept the list of breaches still owed
(`DEBT`, with `LOOSE` for the top-level files not yet in a folder) until it
emptied; `docs/architecture.md` ("Server domains") states them.

The money invariant, a hard rule: **one credit is never split across two
batches, Workers, databases or domains.** A run's result stays one
`db.batch`: the ticket spent, its points, the play coins capped from those
points, the account, the coin ledger's row with `balance_after` read from
the account in the same transaction, then the week. A table's `bank()` stays
one batch too: the `hand_points` row, the account and the week only when
that row is new, and the rows counted in the tables' tally. Moving code into
folders keeps those statements, their order and their batch;
`server/test/credit-batches.test.ts` pins both batches' SQL text and order.

`finishRun`'s one `UPDATE accounts SET` writes both the points columns (owned
by `runs`) and the play-coin columns (owned by `coins`). It stays one
statement owned by `runs`: split, it would write the account's row twice
(one more D1 row per run) and could move the read that gives the ledger's
`balance_after`. It is named in `EXCEPTIONS` in the check, permanently, not
in `DEBT`.

The moves came one small PR each, behaviour unchanged, tests changed only
in their import paths: M2 `coins/`, M3 `auth/`, M4 `limits/`, M5 `board/`,
M6 `runs/`, M7 the thin router and the table budgets split by owner, M8
`time.ts` into `shared/` and `readOut` into `core.ts`.

The final map: `coins`, `auth`, `limits`, `board`, `runs` and `tables`, each
reached only through its `api.ts`; `shared` (four files, used by all, using
none); `index.ts` as the router; and `core.ts`, `gen/proto.ts` and
`wasm.d.ts` outside every domain. `DEBT` and `LOOSE` are empty, and the
check fails on any entry: a breach is fixed, not listed. A new domain
follows the rules in `docs/architecture.md` ("Server domains"): its own
folder and `api.ts`, a place in the graph without a cycle, its tables in
`WRITERS`, statements returned for the caller's batch, and its rows in the
docs and `.coderabbit.yaml`, in the PR that adds it.

## Consequences

- No quota is added: no request, D1 row, queue operation, database or
  Durable Object class. `wrangler.toml` and the migrations do not change.
- A write to another domain's table or a reach into another domain's files
  fails the lint step on every pull request; a PR usually touches one folder
  and its tests, and `.coderabbit.yaml` gives each folder its invariants.
- The check reads SQL as text: a write whose table it cannot read (a name
  made at run time, quoted or in another string) fails rather than passes.
  It does not see triggers in the migrations. Who writes which column of
  `accounts` (identity: `auth`; points: `runs`; coins: `coins`) is held by
  review, except the coin columns: outside `coins/` the check fails a
  statement that writes `accounts` and names one, `finishRun`'s credit aside
  (`docs/architecture.md`, "Server domains").
- Not gained: independent deploys and fault isolation. Every route still
  runs in one Worker; a bad deploy reaches them all, and an API deploy still
  restarts the tables.
- `server/test/wrangler-config.test.ts` pins the PoC's small table budgets,
  production's lack of them and the bindings both share, since the PoC
  spends the same account's quota.
- Revisit when: API deploys dropping seated players becomes a real
  complaint (move `CardTable` and `TableLobby` to their own Worker with
  `script_name`, after the table code's port; a call to a Durable Object is
  already a Durable Object request); Cloudflare documents, or an ordinary PoC
  day shows without made-up load, that service-binding calls do not count
  against the 100,000; on a paid plan, D1 nears its size limit or its single
  writer queues (then split data, such as coins, not compute); or the owner
  wants one real service to learn from (`TableLobby` first: no D1, no extra
  Worker request).
