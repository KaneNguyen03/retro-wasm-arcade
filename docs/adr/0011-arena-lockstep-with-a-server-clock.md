# 0011. The bomb arena runs in lockstep, with the server as the clock

- Status: Accepted
- Date: 2026-12-17
- Source: the PRs that add `crates/arena` (Bomb Factory, the simulation); the room and the client that carry this out are later PRs

## Context

Bomb Factory is a real-time game for two to four players: 20 ticks a
second, and a round of two minutes. The card tables are server-authoritative
([0002](0002-server-authoritative-tables-on-durable-objects.md)): the
Durable Object runs the rules and stores every move. That fits a game of
turns. A real-time round would have the server step a simulation 20 times a
second and send each player the result, on a free plan
([0004](0004-cloudflare-free-plan-with-budgets.md)) that meters the time a
Durable Object is awake and counts the messages sent to it, but not the
ones it sends. The options were a simulation on the server with prediction
on the client, lockstep through the server, and peer-to-peer (no: it needs
signalling, and nobody keeps the players honest).

## Decision

Lockstep. Every client runs the same simulation, `crates/arena`: the same
map, the same inputs and the same number per tick give the same state. The
room's Durable Object runs no rules. It is the clock: every 50 ms it sends
every client one packet with the tick, each seat's input for that tick and
the tick's random number, which decides what a broken crate leaves behind.
A client sends its input only when it changes (a direction, a plant), never
per tick, and the server stamps it with the tick it will count for: a client
cannot choose one. A client plays tick N when packet N arrives. Each client
reports `Arena::hash` every few seconds; a client that disagrees is sent the
round again (the map and every packet so far) and replays it.

If lockstep feels slow on real phones, the fallback is a simulation run by
the server: the Durable Object steps this same crate in the server's wasm,
as it does the card rules ([0001](0001-shared-no-std-rules-crate.md)), and
each client predicts its own robot and corrects to what the server sends.
The rules are not written again; only who steps them changes, at the cost
of the room's CPU time on every tick.

## Consequences

- The room is cheap: no simulation, no storage write per tick, and requests
  only when an input changes. The numbers are estimates until a proof of
  concept measures them.
- A changed client cannot move faster, jump or fake a knockout: it only
  falls out of step, is sent the round again and, if it still disagrees, is
  dropped. Pickups cannot be read ahead from a seed, since each tick's
  number is new. A program that dodges for a player is not stopped.
- Every input waits for the server's next tick before anyone sees it, the
  player included: about a round trip plus a tick. Real phones on mobile
  data decide whether that is good enough.
- The simulation must be the same on every machine, so the crate allows
  whole numbers only, no hash map, no clock and no panic. Clippy lints denied
  in `crates/arena/src/lib.rs` and `crates/arena/tests/determinism.rs` hold it
  to that; `tests/replay.rs` pins the state a full round ends in. That test
  runs natively; the same round was run once by hand as wasm32 and gave the
  same hash, and it becomes a check when the client links the crate.
- The map and the packets are the whole round: rejoining is replaying them,
  and a server that later awards points replays them too and trusts no
  client's result.
- We revisit this if the delay is too much on real phones, or if clients
  fall out of step in play for reasons the tests do not show.
