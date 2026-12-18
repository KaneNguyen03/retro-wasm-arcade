# 0001. One no_std rules crate for client and server

- Status: Accepted; amended 2026-12-08 (its one exception, the Poker stand-in, is gone, below) and 2026-12-17 (the seeded generator moved to `crates/rng`, below)
- Date: 2026-11-28 (wasm boundary, `f4077d3`); the crate itself is older
- Source: `crates/cards/src/lib.rs`, `crates/core-wasm/src/lib.rs`, `server/src/tables/rules.ts`, `docs/overview.md` "Architecture", `docs/cards.md`; the drift reasoning in Context is inferred from the code

## Context

The card games (Tiến lên, Poker) are played offline against bots in the
browser and online at tables the server runs. Two copies of the rules, one in
Rust and one in TypeScript, would drift, and a drift online means a move the
client allows and the server refuses, or worse, the reverse.

## Decision

The rules live once, in `crates/cards`: `no_std` with `alloc`, no
dependencies, every random choice from a seeded `Rng`. Since 2026-12-17 it
has one dependency, the workspace's `crates/rng`: the generator moved there
unchanged, and `cards` re-exports it, when the bomb arena (`crates/arena`)
needed the same one. Copying it would break "nothing copied between
crates", and an arena that depends on the card rules would be worse. The client links it
directly. `crates/core-wasm` wraps it in a small C-like interface compiled
to `wasm32-unknown-unknown` (`scripts/build-rules-wasm.sh`), which
`server/src/tables/rules.ts` loads. There is no card rule and no move decision in TypeScript: the
last decision, the Poker stand-in policy, moved from
`server/src/tables/table.ts` into `cards::poker_bot::stand_in` in plan step
2.5. Table policy (seating, practice stacks, the button) stays in the
Durable Object.

## Consequences

- One source of truth; a parity fixture (`cargo run -p core-wasm --example
  parity`, `server/test/fixtures/*.json`) and property tests keep both sides
  equal.
- The crate cannot use I/O, a clock or std, and every exported call must not
  trap: a panic in the server's wasm wedges a table.
- The server's build needs the Rust toolchain.
- `tools/architecture/check.js` fails if `cards` gains a dependency other
  than `rng` or loses `#![no_std]`, or if `core-wasm` depends on anything but `cards`.
