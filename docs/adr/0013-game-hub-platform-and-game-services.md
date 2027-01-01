# 0013. A game hub: one platform Worker, and a service per real-time game

- Status: Accepted; amended 2026-12-20 (what the PoC measured, and deferred code updates, below) and 2026-12-21 (where the contract's platform side lives, how a result reaches `bank()`, and the first game service with its two checks, below) and 2026-12-22 (what a game service's word can do to the quota; the platform's door, the admit routes and when production gets its first game service; and the PoC's pair, below) and 2026-12-31 (the client is no longer one page, below)
- Date: 2026-12-18
- Source: the owner's decisions of 2026-12-18 on the game-hub plan, after three designs were compared and judged (the one that keeps today's Worker as the platform scored highest on the safety of money and of the free plan); this PR. Replaces the "one Worker" decision of [ADR 0010](0010-modular-monolith-not-microservices.md) and keeps the rest of it.

## Context

The arcade becomes a game hub, and shipping games comes first. Five games
are live, Lantern Quays is on `main` with private rooms (it was removed
later, when the hub kept one property board game), and the bomb arena
has its rules and bots
([ADR 0011](0011-arena-lockstep-with-a-server-clock.md)) but no room on the
server.

ADR 0010 kept one Worker and named what that does not give: independent
deploys and fault isolation. Both now cost something real:

- A deploy of the Worker restarts every card table.
- A real-time room keeps its round in memory. A deploy or an eviction voids
  the rounds in play (ADR 0011), so a room deployed with everything else is
  voided by every server change.

What cannot be split is money. On the free plan a D1 batch is one
transaction in one database, and nothing is a transaction across Workers or
databases. Points and coins are credited in five places, each one batch:
`finishRun`, `bank`, `claimDaily`, `settleHand` and `refundHand`. A run's
ticket is spent in the batch that credits it, so score runs and the ledger
cannot be two services either.

Every free quota is the Cloudflare account's, not a service's
(ADR 0010, [ADR 0004](0004-cloudflare-free-plan-with-budgets.md)). A split
adds no room; it only changes what a deploy restarts and what a fault
reaches.

The client is one page and one wasm, 418,075 bytes gzipped on 2026-12-18.
Its ceiling in `scripts/check.sh` was raised that day as a bridge, from
420,000 to 520,000 bytes gzipped and from 1,000,000 to 1,200,000 raw
(#181), until the client is split.

## Decision

**The platform.** Today's Worker, with its name and its address, is the
platform. It keeps the gateway, accounts and sign-in, score runs, points,
coins, the weekly board, every quota, the cron, the migrations, the card
tables (`CardTable`) and the lobby (`TableLobby`). It is the only script
with a D1 binding. Inside it ADR 0010 stands as written: the domain
folders, their graph, their writers and the check that holds them.

**A game service.** A real-time game gets its own Worker script with one
Durable Object class. It has no D1 binding, no cron and no public address
(no `workers.dev` address, no route). The platform reaches it; players
never do. It speaks to the platform through the contract in
[`docs/game-services.md`](../game-services.md): open a round, report seats,
report a result. The first one is the bomb arena. None exists yet: this
record decides the shape, and the contract is a design until the first
service is built against it.

**The money invariant** is ADR 0010's, kept word for word:

> The money invariant, a hard rule: **one credit is never split across two
> batches, Workers, databases or domains.** A run's result stays one
> `db.batch`: the ticket spent, its points, the play coins capped from those
> points, the account, the coin ledger's row with `balance_after` read from
> the account in the same transaction, then the week. A table's `bank()` stays
> one batch too: the `hand_points` row, the account and the week only when
> that row is new, and the rows counted in the tables' tally. Moving code into
> folders keeps those statements, their order and their batch;
> `server/test/credit-batches.test.ts` pins both batches' SQL text and order.

In the hub this means a credit of points or coins happens entirely inside
one service, the platform, in one D1 batch. A game service sends ranks and
a random round key, for a round the platform opened and for the seats it
opened it with. The platform computes the points, for the seats whose
person played them, and credits them once, in the existing `bank()` batch;
a repeated result credits nothing more. It holds by construction: a script
without a D1 binding cannot write points or coins.

**The client** is one hub: one page, the Rust lobby, one address for the
server. It is split into bundles per game family when its size requires it,
not before, and the hub's file keeps its name.

**Deliberately not done:**

- **No ledger Worker.** Points and coins stay with score runs in the
  platform: the ticket's spend and the credit are one batch.
- **No second database.** The daily caps are read inside the credit's
  batch, and a batch is one database.
- **No moving of the card table classes.** `CardTable` and `TableLobby`
  stay in the platform's script. Handing a class to another Worker is four
  deploys, and a Worker cannot be rolled back past one
  ([Durable Object migrations](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/),
  read 2026-12-18). The page does not say that stored data and object
  names survive it, so open tables, room codes and queued weekly points
  would ride on an untried step.

## Consequences

- **Money is safe by where the binding is.** When the first game service
  lands, two checks pin it: a server test that only the platform's wrangler
  config declares `d1_databases` and that a game service has no public
  address, route or cron; and an architecture rule that a service's folder
  holds no SQL and does not import `auth`, `coins`, `runs`, `board` or
  `limits`. Neither exists yet, because no service does.
- **What a faulty game service can do at worst.** With points: have the
  platform credit its own game's registered points, per round the platform
  opened, to seats that sat in that round, inside each account's daily
  points cap. `own` is the room's word, whether or not the person played.
  It cannot name coins, totals, a day or a week, another game's rounds or
  another account's balance. With quota: its usage is its
  own word. A room that reports less than it used spends more of the
  account's Durable Object quota than the platform counts, and a spent day
  stops every object, card tables included. The platform counts every
  round at the game's registered most, whatever the room reports, which
  bounds the count, not the use.
- **Deploys.** A change to a game service restarts only its own rooms, and
  a platform deploy does not void its rounds. A platform deploy still
  restarts the card tables: that is not gained.
- **Deploy order.** A game service is deployed, switched off, before the
  platform that binds its class. A script the platform still binds is never
  deleted; it is switched off.
- **The free plan.** No quota is added. The account holds two Worker
  scripts today (production and the PoC) and four with the first game
  service and its PoC twin; D1 stays at two databases of ten.
- **One place counts.** The cap of two tables and two hosted rooms per
  account stays in the one lobby object; a game service reports its seats
  to it through the platform. The daily usage stays in the one
  `table_writes` row per UTC day.
- **Three platform facts are not verified** and are measured on the PoC
  before the first room is written (`docs/game-services.md`, "Not
  verified"): whether the free plan counts 20 socket messages as one
  Durable Object request; whether a service-binding call counts toward the
  100,000 Worker requests a day; and whether a socket can be handed to
  another Worker's object. If the third fails, the arena's room lives in
  the platform's script: the independence is lost and the game is kept.
- Revisit when: a measured fact above is false; a deploy of the platform
  dropping seated card players becomes a real complaint (then the class
  move, with its four deploys, is weighed again); or a paid plan makes a
  second database or a queue cheap enough to change what money can cross.

Amended 2026-12-20 (the PoC measurement:
[`docs/game-services.md`](../game-services.md), "Measured, and still
open"). Nothing above is rewritten; two things are new.

- **The facts.** A socket opened on the platform ends in another Worker's
  object, through a Durable Object binding with `script_name` and through
  a service binding, so the arena's room lives in its own Worker. A call
  from the platform to a room through the object binding showed in the
  analytics as a Durable Object request and no Worker invocation. How the
  free plan's daily count takes socket messages is still open, and so is
  whether a room's call to the platform counts as a Worker request:
  budgets take both as counted.
- **A deploy may not void the rounds in play.** Cloudflare's docs say, on
  a page dated 2026-10-30 that this record missed: "By default, Durable
  Objects defer code updates for up to 300 seconds (5 minutes) to give
  in-flight requests time to finish. An active object can keep running its
  current code until it hibernates or reaches this delay. Deferral is best
  effort and does not guarantee that every operation finishes."
  ([Durable Objects code updates](https://developers.cloudflare.com/durable-objects/deployments/durable-objects-code-updates/),
  read 2026-12-20.) A round is 120 s, and the delay can be set longer for
  a Worker. **This is read, not tried**: nothing here has deployed over a
  round in play, on the free plan or at all, and the same page would bear
  on a card table's sockets. If it holds, the Context's "a deploy or an
  eviction voids the rounds in play" is true of an eviction and of a
  fault, and no longer of every deploy; ADR 0011's "An eviction ends the
  round" (a deploy, a fault) is the same claim. Even then a round in play
  when a deploy lands can still be reset when the delay runs out, or
  earlier: "Deferral is best effort: it does not guarantee that every
  operation finishes, and the object can reset earlier"
  ([lifecycle](https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/)).
  The decision does not rest on it alone: a fault in a game service still
  cannot reach the platform's money, and each still deploys on its own.

Amended 2026-12-21 (Bomb Factory online, PR 2). The platform's side of the
contract is a domain of its own, `server/src/services/`: the games
registered for a service, `open`, `seats` and `revoked`. It may use `auth`
(is a key revoked) and `limits` (the meter), and it writes one table,
`service_rounds`. The meter stays where every other daily count is: the
statements that hold a round's most on the day's row are built by
`limits/` (`limits/arena.ts`, which owns `arena_holds`), and `open`
commits them with its own row in one batch, as a table commits `limits/`'
statements in its deal. Points stay in `runs/`: a result will end in
`bank()`, and `services/` writes no account, coin or points table.
Nothing routes to it yet. `docs/architecture.md`, `DOMAINS` and `WRITERS`
in `tools/architecture/check.js` and `.coderabbit.yaml` say the same.

Amended 2026-12-21 (Bomb Factory online, PR 3). `services/` may also use
`runs`: `result` takes a round's places, turns them to points by the
game's rule in `runs/` (`arenaPoints`, the rules wasm's `ar_points`) and
credits them with `runs/`' `bank()`, the batch an online card hand
already uses, unchanged. The money invariant above holds as written: the
credit is that one batch, and the meter's give-back that follows is a
batch of its own that can neither undo nor block it.

Amended 2026-12-21 (Bomb Factory online, PR 4). The first game service
exists: `services/arena`, a Worker of its own with one class,
`ArenaRoom`, not deployed and reached by no route yet. The two checks the
Consequences name are built:

- `server/test/wrangler-config.test.ts`: only the platform's config
  declares `d1_databases`; the service's config declares only its name,
  its code, its one class with its one migration and its binding to the
  platform, each pinned, with `workers_dev` and `preview_urls` false, and
  no route, cron, vars or secret; a line the test cannot read fails it;
- `tools/architecture/check.js`: a service's folder holds only `src` and
  `wrangler.toml` (Wrangler would take a `wrangler.json` or
  `wrangler.jsonc` first, in the folder or above it), and its source no
  SQL by its shapes, no object `sql` storage by name or by string, no
  `prepare`, no `fetch` or `WebSocket` of its own, no global object,
  `Function`, `navigator` or `EventSource`, no escape in a name; it
  imports only `cloudflare:workers`, its own files and, from
  `server/src`, `core.ts` and `gen/proto.ts`, which are held to the same
  rule on calls out. From `core.ts` it takes only `ArenaRound`,
  `ARENA_REPLAY_MOST` and `guarded`, because its room steps the same rules
  wasm the platform loads, by the one loader; so it never reaches `auth`,
  `coins`, `runs`, `board` or `limits`.

**What these checks are, and are not.** A game service is kept from the
database and from other hosts by three things, in this order: its config
gives it no binding but its own rooms and the platform; the checks refuse
the common spellings of a way round; and every pull request that touches
`services/` gets a security review. The checks catch mistakes; they do not
stop someone determined. These still pass them:

- a socket taken through another name, as in `{ W: WebSocket }`;
- a database call that only the config makes impossible, as in
  `env.DB.exec(q)`;
- SQL outside the listed shapes, and SQL joined from pieces;
- a name built at run time, as in
  `(() => {}).constructor("return fetch")()`;
- a `fetch` that the check reads as part of a string, after a regular
  expression's `constructor`;
- a deploy script that passes `--var`.

They also refuse some code that is fine, so that nobody is surprised: the
types `Map<string, WebSocket>` and `(task: Function)`, a README or a
`tsconfig.json` in a service's folder, and `.wrangler/cache`. Write around
those, or change the rule and its self-test in the same pull request.

Amended 2026-12-22 (Bomb Factory online, the meter before PR 6). The
Consequences say of quota that a game service's usage is its own word,
and that the platform counts every round at the game's registered most,
"which bounds the count, not the use". For the arena, contract v2 now
takes less on the room's word and measures more itself
([`docs/game-services.md`](../game-services.md), "The meter: contract
v2"):

- **awake time** is charged by the platform's own clock, from its `open`
  to its `result`, and 10 s (4 s since 2026-12-26, measured on the PoC:
  `docs/game-services.md`, "The PoC measurement of 2026-12-26"); nothing
  the room sends is read for it. A room that reports and stays awake is
  still counted low;
- **requests** are the room's count between a floor the platform works
  out and twice the hold it stored. Above the hold the count is added to
  the day's row, so a flood shows there; it is still the room's word,
  and it records a flood rather than bounding one;
- **each account has a share of both**, and the guests at one address
  share one account's caps together. Whether a seat is a guest is the
  platform's own read of its accounts. The address's hash is the room's
  word until PR 6.

Amended 2026-12-22 (Bomb Factory online, PR 6a: the platform's door and
the admit routes).

- **The platform's door exists.** `ArenaCalls`
  (`server/src/services/entry.ts`) is the named entrypoint a game
  service's binding carries: one entrypoint per game, the fallback this
  ADR named, so the game's id is the class's own and never read from a
  message.
- **The address is the platform's word now.** The admit route makes a
  guest's address key and records it; `open` reads that record and not
  the hash a room sends
  ([`docs/game-services.md`](../game-services.md), "`open`").
- **Production gets its first game service at the switch-on, not
  before.** The Consequences give the deploy order: a game service is
  deployed, switched off, before the platform that binds its class. That
  order stands and is followed at PR 11. Until then production's config
  binds no room class and the arena's production Worker is not deployed:
  a platform that bound it would fail every deploy until the owner had
  deployed the service by hand, and Jenkins deploys the platform on a
  push to `main`. The arena is off there by the binding's absence: its
  routes answer `arena_off` before a body is read. The PoC carries its
  own pair (PR 6b).
- **What a sitting costs outside a round is counted** by the platform,
  on a line of the UTC day, because limits per address do not hold the
  account's quota and the PoC spends the same quota as production
  ("The day's count outside a round").

Amended 2026-12-22 (Bomb Factory online, PR 6b: the PoC's pair).

- **The PoC twin.** The arena's config holds a PoC twin
  (`neon-arcade-arena-poc`, no address) whose `PLATFORM` binding names
  the PoC platform, and the PoC platform binds the twin's rooms by
  `script_name`. A test pins both names, and `scripts/deploy-arena.sh`
  refuses a twin that names any other platform: a PoC room bound to
  production would write production's points. The account then holds a
  third Worker script, with no address and no route.
- **The order when two Workers bind each other.** The first time: the
  platform that exports `ArenaCalls` and binds no rooms, then the game
  service, then the platform that binds them. After that, either first,
  unless a call's shape changes: then the platform first, since the
  contract only grows on its side.
- **The PoC can play rounds before the switch-on.** Two variables lift
  its round lines above the running split's 0, up to the switch-on
  split's and no further; production's config sets neither. For the
  PoC's trial week the owner gave them the room of the card tables'
  requests: production's split before the switch-on is lowered to a line
  of 65,000 and a stop of 75,000, so the PoC's 15,200 held (19,000 at
  most) fit the account's 100,000 exactly. That is a change to
  production. At switch-on these numbers would make 119,000: PR 11 sets
  the split anew and ends them. Ended on 2026-12-26 (PR 11): production runs
  the owner's split with the arena switched on, and the PoC's variables
  only lower production's lines, its 10,000 in all
  (`docs/game-services.md`, "The split at switch-on").

## Amendment (2026-12-31): the client is more than one page

"The client is one hub: one page" no longer holds. The hub is still one page
with the Rust lobby and one address for the server, and it is still the only
part of the client that reaches the platform. Beside it the site serves pages
of their own that call no server: the property board game's pages
([ADR 0015](0015-property-game-as-its-own-page.md)) and the small games at
`/choi/` ([ADR 0018](0018-small-games-in-one-package.md)).
