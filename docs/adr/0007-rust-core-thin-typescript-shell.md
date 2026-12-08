# 0007. A Rust core behind a thin TypeScript shell, with shared values in `crates/proto`

- Status: Accepted
- Date: 2026-12-03
- Source: the owner's decision of 2026-12-03; first step in [#44](https://github.com/KaneNguyen03/retro-wasm-arcade/pull/44)

## Context

The client is Rust and the server is TypeScript (a Worker and two Durable
Objects). The card rules are already shared
([0001](0001-shared-no-std-rules-crate.md)). Everything else the two sides
must agree on was written two or three times: limits, lists, the letters the
fonts draw, Poker move codes, the points rule, the shape of every message.
Seven Rust tests kept some of those copies equal by searching the other
side's source text; the rest had no check.

The owner wants the arcade to grow into a free platform for 10,000
registered accounts on the Cloudflare free plan
([0004](0004-cloudflare-free-plan-with-budgets.md)). The limits that bind
there count storage rows, requests and duration, never the language, so Rust
by itself adds no capacity. What it gives is one definition of each decision,
shared with the client and tested once.

Three ways were on the table: rewrite the Worker in Rust with workers-rs;
move the decisions into a Rust core and keep the TypeScript Worker as a
shell; or leave Cloudflare and host the server ourselves.

## Decision

Every server decision moves into Rust crates shared with the client: the
protocol, the table framework, scoring, limits, moderation, and the coin and
escrow decisions. The TypeScript Worker and Durable Objects stay as a thin
shell, the Cloudflare glue: bindings, sockets, storage, alarms and D1. There
is no full workers-rs rewrite and no self-hosting for now.

`crates/proto` (`no_std`, no dependencies) is the single source of the values
the client, the server and the page share, and of the points rule
`points_for`. `scripts/gen-proto.sh` generates `server/src/gen/proto.ts`,
`web/arcade_proto.js` and the points grid `server/test/fixtures/points.json`
from it. `scripts/gen-proto.sh --check`, in the `lint` step, fails when one
of them is out of date.

The move follows these principles:

- **Port first, change later.** No pull request changes language and
  behaviour together. The TypeScript stays until a differential test proves
  the Rust equal.
- **Main stays playable.** The production entry point stays the TypeScript
  shell, and every pull request is small and passes the full check.
- **Expand, then contract.** A reader of a new stored format ships before
  its writer. Wire changes are additive, and an old form is removed only
  after open pages have moved to the new one.
- **Risky behaviour sits behind a flag** that is off by default.

Not scheduled, and reconsidered only on these conditions:

- **A workers-rs shell.** All of these must hold: a Rust Worker's cold and
  warm CPU time measures well under the free plan's 10 ms; recovering from a
  panic on the stable toolchain no longer restarts every Durable Object in
  the isolate; workers-rs covers `transactionSync` and the hibernatable event
  timeout; and the owner wants the last of the TypeScript gone.
- **Self-hosting.** All of these must hold: the owner aims at 10,000 players
  a day, which the free plan reaches in no language; the hosting bill shows
  no cost, with room for one more small machine; and the owner accepts being
  paged. It never runs on a machine that builds or checks this project.

## Consequences

- A shared value has one definition. Changing it means editing the crate,
  running `scripts/gen-proto.sh` and committing the generated files. Six of
  the seven tests that searched source text are gone. The seventh compares
  the Google client id in `server/wrangler.toml` and `web/arcade_net.js`:
  that is deploy configuration, which nothing generated can replace.
- `tools/architecture/check.js` fails if `proto` gains a dependency or loses
  `#![no_std]`, and if a server leaf module imports anything but
  `gen/proto.ts`.
- Since plan step 2.3a the server calls `proto::points_for`, `day_of`,
  `week_of` and `week_start` in its wasm; `server/test/leaves.test.ts`
  keeps the TypeScript they replaced as its oracle, and
  `server/test/proto.test.ts` reads the generated grids through the wasm.
- Since plan step 2.3b each game's limits and the judge of a run's result
  are in `crates/core` (package `arcade-core`, `no_std`, depending on
  `proto` only), run in the server's wasm; `server/test/leaves.test.ts`
  keeps the TypeScript `judge` and `GAMES` they replaced as its oracle.
- Since plan step 2.4 the stake arithmetic (`apportion` and `payouts`) is
  `arcade_core::settle`, run in the server's wasm: `tables/settle.ts`
  writes its numbers into one input area (`st_in_ptr`) and reads the answer
  from the output buffer (`st_payouts`), so it is no longer a leaf.
  `server/test/settle.test.ts` keeps the TypeScript it replaced as its
  oracle, and checks that the coins held are conserved.
- `crates/core-wasm` depended on `cards` only, so it keeps its own Poker
  move numbers (-1, -2, -3); the server's Poker tests send the generated
  codes through it. Since plan step 2.1 it may also depend on `proto`, and
  `server/src/core.ts` is the server's one loader of it. It was
  `crates/cards-wasm`, built to `server/src/cards.wasm`, until it held more
  than the card rules; the rename changed no export and no behaviour.
- The shell stays, so the move needs no Durable Object migration and no
  change to class names, stored state, the D1 schema or the wire format.
- Two languages remain on the server until the shell is the only TypeScript
  left, and the server's build keeps needing the Rust toolchain.
