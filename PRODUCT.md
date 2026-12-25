# Neon Arcade

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Lantern Quays supports two to four seats on one device or in a private room.
For this pass we assume friends on phones need to understand the first turn
without a host explaining it. This is a design hypothesis awaiting playtesting.

## Product Purpose

Players roll, choose where to invest and race to own four beaches or develop
every city on one side and own its beach. The ledger compares both paths.
Local play awards arcade score for buying, building, takeovers, receiving
payments and finishing first. A private room awards no arcade score or coins.
Reaching either goal ends play immediately. Timed settlement ranks by wealth.

## Operating Context

The same Rust rules drive the browser and room. See [the rules](docs/lantern-quays.md)
and [room lifecycle](docs/online-tables.md). Server deadlines keep running
while a player reads the guide. Local players can take their time.

## Capabilities and Constraints

Keep the artwork original and draw it in macroquad. Preserve the shared
arcade controls, Be Vietnam Pro, English and Vietnamese, reduced motion,
keyboard and touch, and the existing compressed WebAssembly budget.
The smallest control is 44 CSS pixels. Keep the turn, costs, ownership
and progress legible without relying on colour alone.

## Evidence on Hand

The rules tests, browser scenarios and [review of PR 220](https://github.com/KaneNguyen03/retro-wasm-arcade/pull/220)
cover these flows. Simulations describe bot play. First-turn comprehension
and real-device performance still need human observation.
