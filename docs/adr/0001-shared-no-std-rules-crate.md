# 0001. One no_std rules crate for client and server

- Status: Accepted
- Date: 2026-11-28 (wasm boundary, `f4077d3`); the crate itself is older
- Source: `crates/cards/src/lib.rs`, `crates/cards-wasm/src/lib.rs`, `server/src/tables/rules.ts`, README "Architecture", `docs/cards.md`; the drift reasoning in Context is inferred from the code

## Context

The card games (Tiến lên, Poker) are played offline against bots in the
browser and online at tables the server runs. Two copies of the rules, one in
Rust and one in TypeScript, would drift, and a drift online means a move the
client allows and the server refuses, or worse, the reverse.

## Decision

The rules live once, in `crates/cards`: `no_std` with `alloc`, no
dependencies, every random choice from a seeded `Rng`. The client links it
directly. `crates/cards-wasm` wraps it in a small C-like interface compiled
to `wasm32-unknown-unknown` (`scripts/build-rules-wasm.sh`), which
`server/src/tables/rules.ts` loads. There is no TypeScript copy of a card rule. The one piece of card-game logic
written in TypeScript is the Poker stand-in policy (`standIn` in
`server/src/tables/table.ts`), listed as a debt in `docs/architecture.md`.

## Consequences

- One source of truth; a parity fixture (`cargo run -p cards-wasm --example
  parity`, `server/test/fixtures/*.json`) and property tests keep both sides
  equal.
- The crate cannot use I/O, a clock or std, and every exported call must not
  trap: a panic in the server's wasm wedges a table.
- The server's build needs the Rust toolchain.
- `tools/architecture/check.js` fails if `cards` gains a dependency or loses
  `#![no_std]`, or if `cards-wasm` depends on anything but `cards`.
