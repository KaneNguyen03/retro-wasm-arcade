# 0011. The bomb arena runs in lockstep, with the server as the clock

- Status: Accepted; amended 2026-12-20 (the wire, the judge and the send window, below), 2026-12-21 (the room steps the arena, and what the room does with a client out of step, below) and 2026-12-22 (no log leaves the room, and when one would need a signature, below)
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
room's Durable Object steps no rules while a round runs (amended
2026-12-21: it steps a reference arena, below). It is the clock:
every 50 ms it sends every client one packet with the tick, each seat's
input for that tick and the tick's random number, which decides what a
broken crate leaves behind. A client sends its input only when it changes (a
direction, a plant), never per tick, and the server stamps it with the tick
it will count for: a client cannot choose one. A client plays tick N when
packet N arrives.

The clock is a timer in the room's memory, not an alarm per tick: an alarm
is a request and a row written each, 2,400 of them a round. The room keeps
the round's log, the map and every packet it sent, in memory too.

The server is the judge. Each client reports `Arena::hash` every few
seconds, but the room trusts no client's hash and does not count votes: with
two clients it could not tell which one is right. When hashes disagree, the
server replays the log with this crate, in its wasm as it runs the card
rules ([0001](0001-shared-no-std-rules-crate.md)), and its state decides. A
client that differs from it is sent the log and replays it; one that still
differs is dropped.

If lockstep feels slow on real phones, the fallback is a simulation run by
the server: the Durable Object steps the same crate on every tick, and each
client predicts its own robot and corrects to what the server sends. The
rules are not written again; only who steps them changes. It costs the room
CPU time on every tick and state sent instead of inputs; the time the room
is awake, below, is the same.

## Consequences

- **Duration is the meter that binds first, not requests.** A room that
  sends every 50 ms is awake for the whole round: 128 MB for 120 s is about
  15 GB-s a round, out of the 13,000 GB-s a day that every Durable Object on
  the free plan shares, the card tables included
  ([online-tables.md](../online-tables.md), "What Cloudflare's free plan
  allows"). That is at most about 850 rounds a day with nothing else
  running. Lockstep and the fallback cost the same there, so the rooms need
  a daily cap of their own inside that budget before they open, and the
  room must sleep in the lobby and on the results screen.
- Beyond that the room is cheap: no storage write per tick, and requests
  only when an input changes. All of these numbers are estimates until a
  proof of concept measures them.
- **An eviction ends the round.** If the platform restarts the room (a
  deploy, a fault), the timer and the log in memory are gone: the round
  cannot go on and cannot be judged, so it is void and nobody scores.
  Writing the log to storage as it grows would cost what the alarms would.
- A changed client cannot move faster, jump or fake a knockout: it only
  falls out of step and the judge's replay shows it. Pickups cannot be read
  ahead from a seed, since each tick's number is new. A program that dodges
  for a player is not stopped.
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
  and a server that later awards points replays them too, as the judge does.
  So the server's wasm must link this crate before online rounds open.
- A seat whose player drops out is played by a bot (`arena::bot`), which
  every client runs from the log: the room adds the tick, the seat and the
  level to it (and since 2026-12-21 runs that bot in its own arena too). A
  bot's chance comes from the tick,
  the tick's number and its seat, all of which the log has, and what it
  remembers starts at that tick, so the judge's replay gets the same moves.
- We revisit this if the delay is too much on real phones, or if clients
  fall out of step in play for reasons the tests do not show.

Amended 2026-12-20 (the first pull request of the online rooms): the wire,
the judge and the round's registered values exist, and nothing calls them
yet (`docs/game-services.md`, "The registered round").

- **A client sends at most one message every 4 ticks**, not one for each
  change: it holds its codes for a window of 4 ticks and sends them
  together, only when one differs from the last it sent
  (`proto::ArenaSender`). The room plays them one a tick from the
  message's arrival and then holds the last, without its plant (a plant
  is played on its own tick only; the sender remembers the same). After
  the round's last tick the room takes one end message: the hash report
  of that tick. So every input reaches the
  simulation 3 ticks, 150 ms, later than "a round trip plus a tick"
  (the delay at each window: `docs/game-services.md`, "The registered
  round"). The reason for a window at all is the free plan: socket
  messages are budgeted one request each.
- **A room takes 600 messages from a seat in a round**, one a window
  (`proto::ARENA_SEAT_MESSAGES`), so a round holds 2,430 requests
  (`ARENA_ROUND_REQUESTS`) until its result gives back what it did not
  use. Over 3,000 rounds of the bots a seat sent 202 on average and 441
  at most (`crates/core/tests/arena.rs`, which `scripts/check.sh` runs);
  since 2026-12-28 it sends a little more (the last amendment).
- **The two-key assist is the simulation's** (`Arena::heading`): a code
  carries the direction pressed last and the one still held, and the
  heading is chosen on the state of the tick it is played in, the same
  offline, on every client and in the judge.
- **The hash report rides with the inputs**: every 100 ticks and at the
  end, in the next message the client sends, or in one of its own.
- **What the room says besides the tick is proto's too** (2026-12-22, PR
  7a): `proto::ArenaRoomMsg` (`room`, `count`, `step`, `over`, `end`,
  `void`, `refused`) and the host's `proto::ArenaStart`, each read only as
  its writer writes it (`docs/game-services.md`, "The arena's room").
- **A bot that takes a seat is in the log**: a code of its tick names it
  and its level, the seat has code 0 while it plays, and another code
  gives the seat back. Every client runs that bot, and so does the judge,
  so a round in which a phone dropped can still be judged.
- **The log** is `proto::ArenaLog`: the seats that play, then each tick's
  four codes and its number, 7 bytes a tick, with the hash of the state
  the round ended in. **The judge** is `arcade_core::arena::judge`, in the
  server's wasm as `ar_judge`, which the room loads: it plays the log
  again with `crates/arena`, and refuses one that is malformed, too long,
  not finished, that goes on past the round's end or that does not end in
  the state it names. `arena::replay` plays it to the round's end and
  ignores what follows, for a room that has lost its own arena (2026-12-21,
  below).
- **The end hash is no authenticator**: anyone can seal a log. The room
  decides with its own arena, and treats a client whose hash differs as
  out of step, never as a reason to void the round. A log that
  leaves the room is cut at the round's end, sealed with the verdict's
  hash and signed with an HMAC under a Worker secret. (2026-12-22: none
  leaves it, and the rule is narrower than this; below.)

Amended 2026-12-21 (the reviews of the first pull request of the online
rooms; nothing of it is built yet): **the room steps the arena itself.**

- **The room holds a reference arena** in the rules wasm (a handle, as a
  card table has) and steps it a tick at a time as it sends each tick,
  with the codes it sends and the bots of the seats a bot plays. Its
  state at the round's end is the verdict, and a client's hash is
  compared with it. No event carries more than a few ticks of it, about
  20 µs a tick in the wasm with four bots, so the room does not depend on
  how much CPU an event may use on the free plan, which Cloudflare's docs
  leave open (`docs/game-services.md`, "Where the judge runs").
  `arena::replay` is only for a lost arena.
- **A lost arena never voids an intact round.** A room's arena lives in
  the module instance every room in the isolate shares, so a trap makes
  `guarded()` drop all their handles. Re-stepping each round from its log
  in one event could pass a 10 ms limit and void them all: whoever found
  a trap could void every round in the isolate. So a lost arena is
  stepped again from the log a few hundred ticks an event, never in one
  call.
- **The end hash past the cap.** A seat that used all of its 600 messages
  sends the hash of the round's end as its 601st (`ArenaSender::end`): the
  room lets exactly one end message through past the cap without closing
  the socket. It counts among the round's 30 other requests.
- **What the phone trial measures** (PR 10). The CPU risk on the free
  plan is the quiet stretches, not the judge: the CPU allowance is reset
  by each incoming message, so the timer's work between messages adds up.
  Sending the ticks cost about 3.3 ms of CPU a second in the PoC, and
  stepping the arena adds about 0.4 ms; a stretch in which only the
  5-second hash reports come in is about 18 ms. So the trial measures a
  mostly idle round, not only a whole-log judge call.

Amended 2026-12-21 (the room, PR 4: `services/arena`). A client that is
out of step is not dropped, as the Decision first said ("one that still
differs is dropped"). The room's own arena, stepped a tick at a time,
decides the round, so a client's hash changes nothing whichever way it
goes: the room tells the seat (`{"t":"step","k":tick}`) and lets it play
on. Dropping it would hand an honest player's glitch to a bot. Sending the
log to a client that asks for it, so it can step again, is the client's
part (PR 7). (2026-12-22: it will not, and the client does not step
again; below.)

Amended 2026-12-22 (PR 5 of the online rooms). **No sealed, signed log is
built, and the room keeps no secret.**

- **No log leaves the room today.** `result` carries places and a count,
  never a log. The room's log lives in its memory, serves only the room's
  own stepping, and goes when the round ends; an eviction voids the round.
  Each client steps the ticks it is sent over its own socket as they
  come, and keeps none (PR 7b).
- **The rule stands for the day one does, and it is narrower than
  written.** A signature is needed when a log comes back from outside the
  binding: a client that uploads its copy, or a replay kept where others
  can write. A log the room sends the platform over its service binding
  needs none: the binding says who sent it.
- **The judge of a whole log stays an oracle.** `arena::judge`, `ar_judge`
  and the sealed form of the log are called by no Worker, only by tests,
  which hold the room's own verdict to them.
- **A client out of step says so and plays on** (PR 7b): it keeps no
  ticks and does not step again, and the room's places count, so the
  room's notice stays `{"t":"step","k":tick}`.
- **The client sends from the live tick only** (PR 7b,
  `src/games/bomb_factory/lockstep.rs`): one message a window, as
  `proto::ArenaSender` gives it, when the tick it steps is the last one
  the page holds. A page that catches up (a hidden tab, a slow frame)
  steps and sends nothing, not even a hash report: past the round each
  message would be one of the sitting's ten. The round's last tick gets
  no reply, so the end message is the one hash the room takes after it.

Amended 2026-12-26 (PR 10, the PoC measurement; `docs/game-services.md`,
"The PoC measurement of 2026-12-26"). The quiet stretches are not a CPU
risk on the free plan: rounds people played cost 4.2 to 5.2 ms of CPU a
second, their largest event 25.9 ms, and the rest of a round nobody
watched ran in one event of 63.0 ms with two bots and 106.2 ms with four;
no event was stopped. So the Decision's caution about a 10 ms limit does
not bind an object, and the room's way of stepping the arena a tick at a
time stays for its own sake. A round's room is awake from its `open` to
its `result` and 0.1 s more; one nobody watched 2.6 to 2.9 s more, the
countdown's timer.

Amended 2026-12-27 (beach maps). A round is played on one of
`arena::MAPS`, by number, which the room names in `count` and writes in
the log (`proto::ArenaLog`, version 2: a map byte after the seats). The
host picks it, or Random, which the room draws from its own numbers when
`open` answers, so no client chooses the map it plays and every client,
the room's arena and the judge build the same board from the number. A
page of another wire is refused before it sits (`old_page`), so no client
that cannot read the map reaches a round.

Amended 2026-12-30 (animals). Each seat plays one of `arena::ANIMALS`,
by number, which sets the speed, the canisters and the range its robot
starts with; the room names each round seat's animal in `count` and
writes them in the log (`proto::ArenaLog`, version 3: an animals byte
after the map). A person chooses the animal and nothing else: the room
takes a known number from the seat's own socket, and every number of the
robot after that comes from the arena each machine steps, never from a
message. A speed is whole units a tick, not whole tiles a second, so
animals can differ by less than a tile a second and stay exact on every
machine. The wire is 3: a page of wire 2 is refused before it sits.

What the profiles are and are not. Every animal has the same caps (5
canisters, range 6, 21 units a tick), so a profile is a head start:
robots at all three caps are alike, and nothing of an animal stays
distinct there. Among the bots the order of wins follows speed: over 864
rounds of four Normal bots the Duck won 31.1% and the Turtle 19.7%, each
about 4 standard errors from the fair 25%. The bots value only speed
(at one speed, every mix of canisters and range came out at 23 to 29%),
so what a second canister or a longer blast is worth is not measured.
Whether the four are fair for people is the owner's call, from play.
The maps were laid out for a first blast of range 2, which stays a tile
clear of every other start pocket. The Whale's range 3 does not on the
last map: from a pocket it reaches crates that border two others (never a
pocket's own floor, on any map, with every crate broken). A robot in its
pocket is not on a reached tile, and a beam stops at a crate, so nobody
standing in a pocket can be hit by a first blast; what the Whale can do
there that the others cannot is open a neighbour's pocket from outside,
once the crate before it is gone (`every_start_pocket_on_every_map...`
holds both rules).

Amended 2026-12-28 (sending at once when idle). The owner found the game
slow to answer a press. The page no longer holds every code for a window:
after a window with nothing sent, a change goes out on its own tick, its
direction held for the message's four codes, and only a change inside the
window that message opens waits for its end. A press from standing or from
a straight walk reaches the simulation 3 ticks, 150 ms, sooner; none is
later than before. The window, the wire, the room and its cap are as they
were. The cost is 5.4% more messages a seat (over 3,000 rounds of the bots
213 on average, from 202, and 459 at most, from 441; 5.6% more requests a
round of four), and that a tap shorter than the window walks 4 ticks
(`docs/game-services.md`, "The registered round").
