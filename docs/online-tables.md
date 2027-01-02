# Online tables

The table service runs two card games, Tiến lên and Poker, and the
[property board game's private rooms](#board-game-private-rooms), and private
rooms of [games for two](#games-for-two), cờ caro first. Lantern
Quays' private rooms ran on it until the game was removed:
[what is left of them](#rooms-of-a-game-that-was-removed).

Friends sit at one Tiến lên or Poker table from their own phones: one opens a private
room and sends the link in Zalo or Messenger, or anyone takes a seat at a
public table of a room. Bots fill a public table's empty seats; the host
of a private room chooses its bots (how many, which level) and presses
START. The server deals, checks every move and plays for anyone who does not
move in time.

Code: `server/src/tables/` (the Durable Objects), `crates/core-wasm` (the
rules as WebAssembly), `src/tables.rs` and `src/games/tien_len/online.rs` (the
game's side), `web/arcade_tables.js` (the WebSocket plugin). It builds on
the arcade server (`docs/backend.md`: accounts, coins, escrow) and on the
cards crate (`docs/cards.md`).

**Card table status** — deployed with the arcade server. The live site's tables run on
the production Worker's `CardTable` and `TableLobby` objects. A separate
PoC environment exists as well (below). Coins are off (`TABLE_STAKES = "off"`): tables are practice
tables until the owner turns stakes on after the security review.

## What Cloudflare's free plan allows

From Cloudflare's documentation on 2026-11-28 (Durable Objects: Pricing,
Limits, "Use WebSockets"):

- **Durable Objects are on Workers Free, SQLite-backed only.** "Durable
  Objects are available both on Workers Free and Workers Paid plans"; on Free
  "Only Durable Objects with SQLite storage backend are available". Both
  classes here are declared with `new_sqlite_classes`.
- **The WebSocket Hibernation API works on Free.** The docs recommend it
  and name no plan restriction. With `ctx.acceptWebSocket`, clients stay
  connected while the object leaves memory; "Billable Duration (GB-s) charges
  do not accrue during hibernation", and objects that are "idle and eligible
  for hibernation are not billed for duration". In-memory state is reset on
  hibernation, so everything a table needs is in its storage (below).
- **Free limits:** 100,000 Durable Object requests a day (billing counts
  a WebSocket's incoming messages 20:1, but the tables count each one, as
  the owner decided, since no page says the daily limit takes 20 as one;
  outgoing messages and protocol pings are free), 13,000 GB-s of duration a day, 5 million rows read and 100,000
  written a day, 5 GB stored per account (1 GB per object by the FAQ, 10 GB by
  the table: a table needs a few kilobytes), 100 classes, 30 s of CPU per
  request or message. Past any limit, operations of that kind fail until
  00:00 UTC.
- **Checked again on 2026-12-07** (the pricing page as of 2026-11-13): the
  same numbers. Requests "Include HTTP requests, RPC sessions, WebSocket
  messages, and alarm invocations", and "A request is needed to create a
  WebSocket connection". The Workers' own 100,000 requests a day are
  separate. All of these are the Cloudflare account's: production and the
  PoC share them.

### What that means for tables

| Resource | Per hand of four, about | So a day of the free plan holds about |
| --- | --- | --- |
| Rows written (table storage: a save per player move and per run of bot moves, and alarms) | about 80 | 1,200 hands |
| Requests (joins, 1 per incoming move, ping or reaction, an alarm per timed-out move and now and then one that runs early; bot moves go by timer) | about 100 for four people (65 messages and 9 alarm runs measured); about 25 for one player and bots | 1,200 hands of one player and bots under the tables' 30,000 since the arena's switch-on (2,600 under the trial week's 65,000, 3,200 under the 80,000 before it) |
| Duration (128 MB while awake; an object with a move due every second may stay awake for the whole hand) | up to 25 GB-s | 500 hands |
| Duration, a metered game (up to 20 minutes; the table counts it from the deal to the end: "Awake time") | up to about 154 GB-s | 15 games of the longest length under the game's line of 2,400 GB-s; 84 would use the whole day's 13,000 |

So plan on **about 500 hands a day** on the free plan, worst case; a class
playing all evening plays a few hundred. The D1 side adds the deal's and
the bills' rows ("Writes per hand" below), 4 rows for each person who earned
a Tiến lên hand's weekly points and 1 for their bank ("Weekly points";
about 15 for four people), and about 15 per staked hand. The routing Worker does no rule
work (its 10 ms CPU limit): it authenticates, rate-limits and forwards.

### When a daily quota is spent

The caps above keep the tables inside the free plan, but a quota can still
run out (the PoC on the same account, an estimate missed). A table that
meets a spent daily quota (`dailyLimitOf`, `docs/backend.md`, "The daily
limit"), in its storage or in D1 at a deal, a bill or the escrow, stops
for the day instead of failing the event. A bill counts too: a table that
went on after its bills failed would write unmetered. A bill's spent quota
lets its event finish first, its save included, so what the event decided
is kept (a host's removal, say); then the table stops.

- **Nothing is written.** It closes every socket with 4006, and from then
  on answers from memory: an admit or a socket `503 daily_limit` (the
  Worker closes the socket with 4006), a message by closing its socket, an
  alarm by doing nothing. Its storage stays its last good save, and a move
  it could not save is gone; so is anything else that event decided when
  the failing write was its own save (a host's removal, say: only a bill's
  stop lets the event save first). It forgets the room's chat (kept in
  memory only), so a room that reopens shows no one the lines from before.
  It sets no new alarm. One already set that fires during the stop does
  nothing; one that fires after it wakes the table like a call. With
  neither, it sleeps until it is next called.
- **Its first read too.** The state's read (`load`, which the constructor
  runs) goes through the same stop, sockets it holds closed with 4006: a
  spent quota stops the table instead of letting `blockConcurrencyWhile`
  reset the object, which no code could have answered. Any other error
  still resets it.
- **Ten minutes, in memory.** The stop lasts `CLOCK.limitRecheck` (10
  minutes), never past 00:00 UTC (07:00 in Vietnam). The stop itself
  writes nothing. Then the next call reads the state again and goes on like
  any call, so it may write (the void below, a refund): if the quota is
  back that works, and if it is still spent the first write stops the
  table again. So a table is open again within about 10 minutes of Cloudflare's
  reset, however late that comes. The stop lives in the instance's memory
  only: an instance made after an eviction has none, and tries for real
  from its first call. Quick join treats a table that answers
  `daily_limit` like a busy one and asks the lobby for another; it
  answers `daily_limit` only when every table it tried did.
- **When it reads again.** It goes on as after an eviction: holds being
  taken are refunded, a settlement cut short is sent again (the escrow
  settles a hand once, and a payout D1 already made is honoured), and a
  seated person with no open socket (the stop closed it) is marked offline,
  so the seat hold runs and then frees the seat. Every reload does this,
  after an eviction too.
- **The hand it was stopped in is voided.** A hand still in play when the
  stop came is aborted at that read (`tables_full`), whatever its age:
  every stake refunded, nothing settled, because its players were closed
  out with 4006 and told to leave, so stand-ins do not play it on for them
  (an evicted table called again soon is the one exception, below). A void
  that runs again after its own save failed refunds nothing more: the
  escrow refuses a second finish of the same hand. An instance made after
  an eviction does not know the hand was stopped (the stop was in memory),
  but it can tell from what was stored, with no write: an alarm runs every
  turn when it is due, and a failed event tries again within 30 s, so a
  hand in play whose turn began more than a full turn (`CLOCK.turn`: 20 s
  in Tiến lên, 15 s in Poker; in the board game it counts from `shownAt`)
  plus `CLOCK.cutShort` (2 minutes) before the
  next instance's first call was cut short, and is voided the same way.
  The rule runs only where recovery runs: at a new instance's first call,
  at the first call after a timed-out event, and at the call that reads
  its state again after a stop (and again at the next call if recovery
  itself failed). It is measured from the start of the turn,
  not from its deadline: a shorter deadline (an offline player,
  auto-finish) depends on the player's socket, which the eviction may have
  lost. Called sooner, the hand goes on. It also voids a hand that an outage held back that long
  before such a call; a live instance whose alarms were merely late plays
  its hand on.

When no Durable Object code can run at all (their requests or duration
spent), the Worker answers instead: `503 daily_limit` to every table route,
and a socket closed with 4006.

## How it fits together

```
phone ── HTTPS POST /v1/tables/... ──> Worker (auth: device key; rate limits)
  │                                     │  asks the table to admit the account
  │                                     ▼
  │                           CardTable Durable Object "r-CODE" / "p-room-id"
  │                             - rules: crates/cards in wasm (core.wasm)
  │  <── ticket (one use, 60 s) ────────┘
  └── WebSocket /v1/tables/<id>/socket?ticket=… ──> the same object
                                        (hibernation API; alarm for clocks)
                                        └── D1: coins escrow (coins/)
TableLobby Durable Object "lobby": which public tables have seats (quick join)
```

- **The rules are the Rust crate's,** compiled to `wasm32-unknown-unknown`
  through `crates/core-wasm` (a C-like interface: deal, check, apply, bot
  move, state as JSON; card sets as 52-bit masks in doubles). No rule is
  written in TypeScript. `scripts/build-rules-wasm.sh` builds
  `server/src/core.wasm` (git-ignored), which `server/src/core.ts`
  loads; Wrangler bundles it.
- **The table keeps:** seats, the hand's secret 64-bit seed (from
  `crypto.getRandomValues`), its starter and the moves so far. After an
  eviction it rebuilds the hand in the wasm module by dealing from the seed
  and replaying the moves (same seed, same moves, same table).
- **What a client sees:** its own hand, every seat's card count, the cards
  on the table and played, whose turn and the time left, names. Another
  seat's cards only when the rules show them (the end of a Tiến lên hand, a
  contested Poker showdown); never the seed or the deck order.
  `viewFor` in `table.ts` is the only thing that writes a state message,
  and its hand part is the crate's own `SeatView` (`Table::view(seat)`,
  exported as `tl_seat_view`); the parity test checks it byte for byte
  against the crate. A player waiting for a seat gets that seat's view
  without its cards.

## Rooms of a game that was removed

Lantern Quays, a property board game with private rooms on this service,
was removed: the owner folded the hub's property board
games into one (the chooser at `pages/board/`), whose online rooms
take over the awake-time line below. The removal added no migration and
changed no row.

- **Requests.** A request that names the game (`"game":"lantern_quays"`)
  is refused with 400 `bad_game`, and a `{"t":"quays"}` message at a table
  with `unknown_message`.
- **A room stored from before.** A table object whose stored game the
  server no longer runs closes at its next event, a join, a message or its
  alarm (`CardTable.retire`; the stored id is `lantern_quays`). A game in play
  ends first as an aborted hand, with the reason `game_removed`: that releases its hold and gives each player's share back the
  awake time the game did not use, in the bill a table always sent. Then
  the table closes as any table does: its last bill, sockets closed with
  4002, the lobby told, its storage deleted. While that last bill fails
  the table waits out the close's usual backoff (`closeAt`, 15 minutes,
  doubling) with one alarm set for it, and answers 503 until then. A
  crash after that bill and before the storage is deleted repeats the
  abort and its bill once: the shared budgets are counted twice, nothing
  is given back twice. A join by its code is then
  404 `unknown_room` and a resume 404 `not_seated`. The game never held
  coins and never banked table points, so there is nothing else to give
  back.
- **A run of the one-device game.** A new ticket is refused with 400
  `unknown_game`. A ticket taken before the removal and finished after it
  is spent once with the verdict `unknown_game` (422) and credits nothing.
  Points and coins already credited are untouched, and the game's
  `tickets` and `bests` rows stay.
- **The page.** A link `?room=<CODE>&g=lantern_quays` opens the hub.

### Awake time: a metered game's daily line

The property board game's rooms take this hold (behind `TABLE_BOARD`).
The meter was built for Lantern Quays, since removed, and keeps its names
(`quays_ms`, `quaysAwakeMsDay`). A metered game can keep its table's Durable
Object awake for the whole 20 minutes: about 154 GB-s at the 128 MB an awake object is billed
for. The free plan gives the account's objects 13,000 GB-s a day
together, and a spent day stops every object, card tables included. So the
tables count this game's awake time and stop dealing it at a line.

| Share of the 13,000 GB-s a day | GB-s | Metered |
| --- | --- | --- |
| Metered games | 3,000; deals stop at 80%, 2,400 (`TABLE_LIMITS.quaysAwakeMsDay`, 18,750,000 ms) | yes |
| Card tables (Tiến lên, Poker) | 2,000 | no (below) |
| Kept back (the lobby, the PoC, the next game) | 8,000 | no |

- **It is an estimate, not Cloudflare's bill.** A table cannot read what it
  is billed. It counts each game from its deal to its end (`chargeHand`),
  never more than 20 minutes, as if the object were awake all that time.
  An object that slept between turns was billed less; the time before the
  deal and after the results is not counted.
- **Where it is recorded.** In the UTC day's `table_writes` row, column
  `quays_ms`, by the bill the table already sends when a game ends: the
  statement that adds the table's writes and requests also adds the time,
  in the batch that deletes the game's hold. No batch and no Worker call
  is added. Until that bill goes through, the time waits in the table's
  state (`TableState.awakeMs`).
- **A game in play counts as 20 minutes.** Its hold in `table_holds`
  starts with `q:`. A deal needs room for the day's recorded time, 20
  minutes for every such hold, and 20 minutes for itself. The check is in
  the deal's own batch (`reserve`), so games dealt at the same moment
  cannot pass the line together.
- **Each account has a quarter of the line**
  (`TABLE_LIMITS.quaysAwakeMsPerAccountDay`, 4,687,500 ms: about 78
  minutes a day), on the same UTC day as the line, so both turn at 00:00
  UTC.
  - A deal holds 20 minutes in the share of each of its players (a
    `rate_limits` row keyed `quays:` and the account, its window the UTC
    day), in the deal's own batch. An account sits at two tables at most
    (`ACCOUNT_LIMITS.tables`), so it holds 40 minutes at most at once.
  - The deal's own `UPDATE` refuses when any player would pass their
    share. Then only those players are closed out, with 4005
    (`CLOSE_DAILY_HANDS`, as for the day's hands); the others keep their
    seats and the host stays host. Nothing is dealt in that event: the
    room waits for the host's next start.
  - **The room remembers who it closed** (`TableState.shareClosed`) and
    refuses their join until 00:00 UTC with 429 `daily_hands`, as it
    refuses a player the host removed. Without that, a player past their
    share who opened the room's link again would cancel every start.
    Another room does not know them: they can sit there, and its start
    closes them again. A resume of that room gets 404 `not_seated`, so the
    page forgets it, and the tickets they took before the start are
    dropped. The room remembers them even when everyone at the start was
    closed.
  - **That lockout lasts the day, even when the time comes back.** A
    player refused only because a game at their other table still held its
    20 minutes stays out of this room until 00:00 UTC, even after that game
    ends and gives the time back.
  - A player the same deal counts past the day's hands is not dealt in and
    holds no time.
  - When the game ends, the bill gives back what it did not use, so a
    share keeps the game's estimate. The give-back happens once: its
    statement runs only while the game's hold is there, before the
    statement that deletes that hold, in the same batch. A deal that held
    and then dealt to nobody gives all 20 minutes back the same way.
  - **A player pays for the whole game.** One who leaves in the middle,
    or whose seat a bot plays after they drop, has the game's whole time
    in their share, as the players who stay do.
  - **Guest accounts are free to make**, so the share stops one careless
    player, not a determined one: a script with five accounts still
    spends the line, and metered deals then stop until 00:00 UTC.
    Card tables are not affected: their deals do not read the line.
  - **Addresses get no share.** Classmates play on one school address,
    and the address limits are sized so that a school has room
    (`handsPerAddressDay`).
- **Past the line** a deal is refused as at any spent budget: everyone at
  the table is closed out with 4006 (`CLOSE_TABLES_FULL`), nothing is
  held or counted, and the room waits. The line is the UTC day's: it
  starts again at 00:00 UTC, and a game is counted on the UTC day its bill
  goes through: the day it ends, or a later one when D1 did not answer
  until then. A room can still be opened and joined past the line; the
  refusal comes at the deal.
- **The PoC counts its own.** Its database is its own, with the same line,
  so both deployments together stay under 4,800 GB-s.
- **Card tables are not metered.** Their bills and deals are the
  statements they were. A card hand's time from deal to end says little
  about the object: it sleeps between turns and stays up between hands.
- **What can make it wrong**, and which way each errs: for the line, then
  for a share.
  - A bill that D1 commits but whose answer is lost is sent again at the
    next bill. The line: the game's time is added again, up to 20 minutes
    (6.4% of the line) for each lost answer: too high. A share: right,
    because the give-back finds its hold gone the second time.
  - A deal's batch carries the table's waiting bill too. When that batch
    commits and its answer is lost, the hold stands once and the table
    deals again from it. The line: a time that waited in that bill is
    added again (too high), and the hold, now older than the game, stops
    counting 21 minutes after the first try, which can be before the
    game's 20 minutes are over (too low for that while). A share: held
    once; the second try holds nothing more.
  - A table that dies between the bill and the save that follows it (the
    bill goes to D1 first): its stored state still has the game in play,
    and the game ends again when the table comes back. The line: its time
    is counted again from the same deal, up to 20 minutes more: too high.
    A share: it keeps the first count, so it is too low by what was
    played after.
  - A bill that keeps failing for more than 21 minutes. The line: the
    game's hold has stopped counting and its time is not yet recorded, so
    for that while it is counted neither way: too low. A share: it holds
    the whole 20 minutes until the bill goes through: too high. If the
    daily clean-up deleted the old hold first, nothing is given back and
    it stays too high.
  - A game whose table was lost for good. The line: never counted; its
    hold stops counting after 21 minutes: too low. A share: it keeps the
    20 minutes held: too high.
  - A game in play when the share was first deployed: its end gives back
    to shares that held nothing for it. A share never goes below zero,
    but one that held another game is too low by that much, once.

## Board game private rooms

The property board game ([ADR 0016](adr/0016-board-game-steps-and-chances.md))
uses the same routes, tickets, socket, clocks and limits. It is behind
`TABLE_BOARD`, "off" in `server/wrangler.toml` for production and "on" for the PoC.
While it is off the routes answer `bad_game`, a table refuses (404
`unknown_room`), and a room still open ends its game and closes its sockets
(4006, with the reason `switched off`) at its next event.

The game's own pages play it (`pages/shared/client/room.js`, "Play with
friends"). They hold the hub's account and table client (`web/arcade_net.js`,
`web/arcade_tables.js`), put in by the page's build, so the key, the name, the
invite link, the ticket, the heartbeat and the reconnecting are the card tables'
own. The seat is remembered apart from a card table's (`net.board`), and nothing
of the one-device game is touched. The button shows on every server but the live
one (`arcadeNet.board`): switching production on takes that line as well as
`TABLE_BOARD`.

- **Steps come from the server only.** The page asks its player, sends the
  step's number and plays the step once the record has it. It waits out the
  one-second pace before it sends and says that it is sending. A step the server
  took first (time ran out) is played in place of the answer, and said. A page
  that falls behind plays faster, and at six steps behind goes straight to the
  present.
- **The link** opens the mode's page: `/<mode>/?room=CODE`. A code typed on the
  other mode's page moves the player to the right one.

- **Open:** `POST /v1/tables/rooms` with `{"game":"board","room":"beginner",
  "mode":"pho_nghe"}`. `mode` is one of `BOARD_MODES` (`crates/proto`), stays
  with the room and changes no rule. `seats` is refused: a room has three.
  There is no public table. Join by code or resume as any room. The host adds
  bots with `{"t":"seat","seat":1,"bot":0}` and starts with two or three.
- **The answer** to a create, join or resume also has `mode` and `rules`, the
  version of the rules. A page whose `rules_version()` is another must not play.
  Every `state` repeats both.
- **A step:** `{"t":"board","hand":1,"ply":12,"step":1}`. `hand` is the game's
  number, `ply` the steps accepted so far, `step` the number the page's
  `step()` gives (0: roll). The seat is the socket's. A wrong `hand` or `ply` is
  `stale`, another player's turn `not_your_turn`, a step that is not open
  `bad_input`, and one less than a second after the last accepted step
  `too_fast`: nothing changed, and the page sends it again. Only `ply` tells a repeat; the step's number does not.
- **`state.hand`:** `n`, `ply`, `seated` (a mask), `order` (the seats as they
  play, those not dealt in last), `turn`, `turnLeft`, `turnTotal` and `gameLeft`
  in milliseconds.
- **`state.last`:** the last step's `seat` and whether the server took it
  (`bot`), so a page can say that a person's time ran out.
- **`state.record`:** `{"n","from":[step,chance],"steps","chances"}`: what this
  connection has not had yet, and the index of the first of each. The page keeps
  what is before `from` and puts the rest after it. It starts a game with
  `join(seated, order)` and plays each step with `replay(step, chance)`.
- **`state.result`:** `winner` (a seat, or -1), `how` and `aborted`. `how` 0 to 3
  are the rules' wins (beaches, a side, the last one left, groups), 4 the
  richest at the cap of 2,000 steps, 5 the richest when the table
  stopped the game: after 20 minutes, or after about 800 storage writes. An aborted
  game has no winner, no hand and no record: `rules_changed` (a deploy),
  `tables_full` (the day's line of writes is reached, or the game was switched
  off), or a table's own reasons.
- **Nobody there:** when everyone left, was offline for two minutes or missed 20
  steps in a row, the game ends and the room goes back to waiting with their
  seats free. During a game only an accepted step counts as being there, not a
  START or another command. Steps missed while offline or after leaving count too: after 80 since
  the last one they took or the deal, a player is not there even if they keep
  reconnecting (80 is the most the two minutes a seat is held can hold). Whoever was waiting for a seat gets it, and the room
  then waits as before any first game: for START, or three minutes with two at
  the table. With nobody waiting, no new game is dealt.
- **Writes:** each accepted step is saved, about a write a step and an alarm
  a step that is waited for (35 seconds at most). A person's step comes at least a second after the last, and
  a game stops at about 800 writes (`TABLE_LIMITS.boardWritesMost`, looked at
  between steps). A deal needs room for 240 (`boardWritesHold`) and the
  writes are billed 40 at a time while the game goes on. Once a bill finds the
  day's line reached, board games end at once, so they do not eat into what is
  left before the hard stop. By the awake-time line, all board games of a day
  together write at most about 25,000 of the tables' 80,000.
- **Time:** 20 seconds a step, then the server's bot takes it; 1.5 seconds for a
  player who left, is offline or missed two in a row ("away").
- **The fair clock:** the 20 seconds start when the pages have had time to show
  what happened, not when the server took the last step. Each accepted step adds
  5 seconds (`CLOCK.boardReplay`), what is not used up yet carries over, and the
  clock never starts more than 15 seconds after the last accepted step
  (`CLOCK.boardReplayMost`), which is also the wait after the deal, while the
  page builds its board. So a step lasts at most 35 seconds. The server alone
  works it out (`boardShownAt`) and keeps it with the game (`shownAt`); only an
  accepted step moves it. `turnLeft` and `turnTotal` include it. Bots and
  players who left, are offline or are away get none of it: their wait counts
  from the last step.
- **Coming back:** an away player's 1.5 seconds end before their page can ask
  them, so the page sends `{"t":"back"}` when they tap. They then get one step at
  the full clock; taking it makes them a player like any other, missing it makes
  them away again. It works three times for each seat (`BOARD_BACKS`), then the
  answer is `spent` until that seat takes a step. So between two steps of its own
  a seat gains at most 3 x 33.5, about 100 seconds, and holds the others up for at
  most five full steps, 175 seconds, besides the short ones. It does not clear
  the missed steps. A player who is not away is answered `already`, and outside
  a board game in play, or without a seat, the answer is `not_now`. During a
  game a reaction or a new connection does not end being away either, and a step
  that ran out after the player went offline or left counts towards it if it took
  more than 3 seconds.
- **How long a game without steps lasts:** two silent connected players are gone
  after about 20 missed steps each: four steps of at most 35 seconds and the rest
  of 1.5, at most about 3.3 minutes, or 6.6 if each also sends `back` three
  times. A bot in the third seat adds only its own steps, about half a minute.
  Scripts that also drop and reconnect, or leave and rejoin, can miss 80 steps
  each: about 13 minutes for two. Three can reach the 20 minutes that end every game.
- **After an eviction** the table plays the stored steps again from the seed: at
  most about 800, since each was a write. That took 0.3 s for 2,000 steps
  in Node on a busy machine.
- **Awake time** counts on the metered games' line and shares ("Awake time" above),
  with a hold of the same kind.
- It moves no coins and banks no points. The table's own meter still writes its
  D1 rows (hands, holds, requests), as for every table.

## Games for two

Games two people play by turns ([ADR 0019](adr/0019-two-person-board-games.md)),
cờ caro first, in private rooms on the same routes, tickets, socket and limits.
`DUELS` in `server/src/tables/config.ts` lists them, each by its number in
`crates/boards`. They are behind `TABLE_DUEL`, "off" in `server/wrangler.toml`
for production and "on" for the PoC, which does what `TABLE_BOARD` does: while
it is off the routes answer `bad_game`, a table 404 `unknown_room`, and a room
still open ends its game with no winner and closes its sockets (4006,
`switched off`) at its next event.

The hub plays them (`src/games/caro.rs`), on every server but the live one
(`arcadeNet.duel`, as `arcadeNet.board`): switching production on takes that
line as well as `TABLE_DUEL`. Where the server has no rooms for two the hub does
not list the game. Its page:

- **Starts the first game by itself,** as the host's, a second after both are
  connected. Later games take PLAY AGAIN from both, or the host's START.
- **Draws the player's stone at once** and takes it back when the table refuses
  it or the line drops.
- **Aims on a small board.** With a finger on squares under 44 px a tap only aims;
  a loupe shows the aimed square and its eight neighbours, each 44 px or more,
  while the finger is down, and Place plays.
  A mouse, or a finger on larger squares, plays at once.
- **Sends a move again** by itself when the table found it `too_fast`.
- **Tries again what failed:** opening a room, or joining one by its link or code.
- **Counts the time a state waited unread** (a hidden tab draws no frames):
  `web/arcade_tables.js` takes it off `hand.turnLeft`, at every table.
- **Gives up after two taps,** and asks before it leaves a game, as leaving loses.
- **Takes its seat again by the room's code,** once, when the table gave it up
  while the page was away (`seat_lost`), such as in a messenger.
- **Draws about once a second while nothing happens** (`ArcadeGame::rest`,
  `arcadeRest` in `web/arcade_device.js`): input and messages wake it.


- **Open:** `POST /v1/tables/rooms` with `{"game":"caro","room":"beginner"}`.
  `seats` is refused: a room has two. There is no public table, no bot and no
  seat to wait for: a third person gets `table_full`. The answer to a create,
  join or resume, and every `state`, has `rules`, the version of the rules; a
  client of another version must not play.
- **Start:** only the host's START, and only while both are connected
  (`too_few`). No timer deals a game. A room in which nobody starts one for 30
  minutes closes, whoever sits there.
- **A move:** `{"t":"act","move":112,"ply":4}`, Poker's message. `move` is the
  rules' number (caro: `row * 15 + column`), -1 gives up, on one's own turn.
  The seat is the socket's. Refusals: `not_playing`, `stale` (another `ply`),
  `not_your_turn`, `bad_input`. They change nothing.
  A move less than 300 ms after the last one, or the deal, is `too_fast`
  (`CLOCK.duelMove`), which is not counted as a refusal: send it again.
- **`state.hand`:** `n`, `ply`, `first` (the seat that began), `turn`,
  `turnLeft`, `turnTotal` and `gameLeft` in milliseconds, and `moves`, every
  move so far in one text ("112,0,113"), from which a client plays the game
  again with the same crate. Nothing is hidden in these games.
- **`state.result`:** `winner` (a seat, or -1), `how` and `aborted`. `how` 0 to
  2 are the rules' (`boards::Reason`: a row, a full board, given up); the
  table's own are `DUEL_LATE` 16, `DUEL_LEFT` 17 and `DUEL_LONG` 18
  (`crates/proto`).
- **Time:** 30 seconds a move (`CLOCK.turn`), the same for a player who is
  offline, and coming back does not set it back. Past it the player to move has
  lost; the table looks before it reads any message, so a late move is not
  taken even when the alarm is late. After 20 minutes the game is a draw. A
  player who is losing can therefore stall a long game into a draw: a time bank
  for each player is the answer, and is not built.
- **Leaving** gives the game up at once, on either's turn, and frees the seat.
- **No winner:** when the turn runs out with both offline (`abandoned`), when
  the table itself was away for more than two minutes past a turn, at a daily
  stop or a switch-off (`tables_full`), and when the rules have another version
  than the game was dealt under (`rules_changed`).
- **The next game** is dealt when both pressed PLAY AGAIN and are connected.
  After a minute without that the room waits for its host's START. The other
  seat begins it; who begins the first is drawn.
- **It awards nothing:** no points, coins, stakes or session scoreboard,
  whatever `TABLE_POINTS` and `TABLE_STAKES` say, and no score run: its id is
  not in `GAME_IDS`.
- **Cost,** as the table counts it, for 50 moves at 6 seconds between two guests
  at two addresses: about 63 requests, 64 storage writes and 19 D1 rows, and 8,
  7 and 9 for opening and joining the room. A full board of 225 moves: 270, 272
  and 44, charged as 4 of the day's hands (`server/test/caro.test.ts` prints them). The
  joins' rate-limit rows come on top. A deal needs room for 300 writes
  (`duelWritesHold`).
- **Awake time** is not metered, as at the card tables. The table runs no timer
  between moves, only its alarm, so it may hibernate there. What Cloudflare
  bills has to be read on the PoC before production is switched on.

## Poker tables

Poker runs inside the same `CardTable` and `TableLobby` objects, request routes,
tickets, sockets, rate limits, reconnect rules and daily hand counters as
Tiến lên. A table's game is fixed when it opens and stored in `TableState.game`;
old stored tables with no field remain Tiến lên.

- Public Poker tables have ids `h-<room>-<id>`; quick join keeps separate lobby
  lists per game. Private rooms remain `r-CODE`; joining a code from the wrong
  game returns 409 `wrong_game`. Share links append `&g=poker`.
- Public Poker tables have six seats; bots fill empty seats at deal time. A
  private Poker room opens with six seats (Tạo phòng on the entry screen;
  the server still takes 2 to 6), and the host takes bots off or puts them
  back like Tiến lên (below); an empty seat gets 0 chips, which the rules
  treat as sitting out.
- Join bodies add `{"game":"poker"}` and private-room creation may add
  `{"seats":2..6}`. A Poker move is `{"t":"act","move":-1|-2|-3|n,"ply":p}`:
  fold, check, call, or raise to the whole street amount `n`.
- The hand stores its secret seed, dealt stacks, button, blind, dealt seat
  owners and moves. It rebuilds through `pk_new` and replays moves after
  eviction. No whole-table export exists.
- Each player's state contains only that player's two hole cards, public stacks,
  bets, board and pot. A replacement who joins during results never receives the
  previous occupant's hand. A contested showdown reveals non-folded hands; folded
  hands and fold wins reveal none.
- Chips are practice chips: each seat gets 1,000 at sit-down; empty stacks are
  refilled between hands, with no purchase, and the button moves to the next
  seat dealt into the last hand, a refilled one included (`next_button`). Carried stacks cap at 10,000 so a
  six-seat table stays within the rules limit. Poker never holds or settles coins
  in this release, even when `TABLE_STAKES` is set: no stake is held for Poker,
  and should one ever be, `endHand` refunds it and settles nothing (fails
  closed; review L1). Enabling Poker stakes later needs another review and
  must use the existing escrow, caps and settlement.
- Turn timer: 15 s (Tiến lên's is 20 s). An idle human checks when
  possible, calls when calling cannot cost chips (every other live seat is
  all in for no more than this seat has in), otherwise folds
  (`cards::poker_bot::stand_in`, through `PokerHand.standIn`). Poker bots
  use the crate's Easy or Normal bot. Leave, reconnect, reactions, kick, start,
  play again, account/address/day caps and global cap are unchanged.
- Storage cost is measured by `CardTable.writes` (state saves and alarms):
  one player and bots, START to results, three hands each. On a simulated
  real clock (`server/test/write-budget-clock.test.ts`: bot timers and
  alarms fire when due, the player thinks 2 to 2.5 s) Tiến lên costs 41 to
  56 writes a hand (49 on average) and Poker at six seats 14 to 16; four
  people at Tiến lên about a write per move (82 for 68 moves). On the
  clock of `write-budget.test.ts`, where bot timers jump the clock and no
  alarm runs early, Tiến lên costs 15 and Poker 11: a lower bound.

### Writes per hand, in both games (security review H1)

The daily caps per account and per address (`TABLE_LIMITS`, Vietnam day)
count hands, sized on `writesPerHand` = 80 storage writes a hand; the cap at
all tables counts the writes themselves, per UTC day (below). Players who
move a lot cost more (each move of a person is a save), so:

- **Poker's rules bound a hand:** one bet and three raises a betting round
  (`docs/cards.md`). Two accounts min-raising each other used to cost 112
  writes a hand at 1,000-chip stacks and 1,012 at 10,000; now 19 moves and
  20 writes either way (`poker-tables.test.ts`).
- **An alarm already set for earlier is kept** (`schedule`): it runs, finds
  nothing due and sets the next. While players move quickly this saves the
  alarm write per move (Tiến lên 66 -> 59 writes a hand, Poker 31 -> 21).
- **Auto-pass (Tiến lên) adds about 1 to 3 writes a hand:** each time it
  fires for a person, their turn is due 0.8 s ahead (`CLOCK.auto`), sooner
  than the alarm kept from earlier, so the alarm is set again (a `setAlarm`
  write) and runs (a request); the pass is then saved as their own pass
  would have been. Over all seats it fires about 1.3 times a hand (129 times
  in the parity fixture's 96 hands); for a bot it costs nothing more (bots
  move by timer). Well within the 80 writes a hand the caps are sized on.
- **A run of bot moves keeps the pending alarm** (`tick`, `schedule`): a bot
  moves within a second, so its move comes from a short timer (`later`), not
  from an alarm (a write and a request each). The run starts by timer from the
  move before it (a person's, the deal's, an alarm's), one run at a time
  (`runPending`), and saves when it starts (the move before it must survive an
  eviction) and every `CHAIN_MOVES` (6) bot moves. The event queue is free
  meanwhile: reactions, leaving and a player's own move are handled at once.
  Between its bot moves a run waits for nothing else; when it starts (as a
  commit does) it saves, sets its alarm, and then tells the lobby if the seats
  changed (a bot-first deal), so the lobby is never told of seats the table
  has not saved. A seat of a player (away, offline or auto-finishing) ends the
  run, so their own move is never kept waiting. The alarm already pending is
  the run's fallback should the object be evicted: it is kept while it fires
  no later than `RUN_FALLBACK_MS` (10.4 s: `CHAIN_MOVES` bot pauses and
  `FALLBACK_MS`) after the next bot move is due, worked out again at every bot
  move, and never past the hand's 20-minute limit. Otherwise, or after it ran,
  it goes to that fallback time, not to the next bot move, so an alarm that
  ran early does not start a chain of alarms. An eviction in the middle of a
  run stalls the table at most about 11 s, as before. An alarm that runs while
  a run is under way counts as early for the safety net below. On a simulated
  real clock, one player and three bots at Tiến lên went from 83 writes a hand
  (68 to 98) and 19 alarm runs to 49 (41 to 56) and 5, so no such hand is
  metered as two; Poker at six seats from 25 to 15 writes and from 5 alarm
  runs to 1.
- **Metering:** each hand counts its writes (`HandState.writes`) and the keys
  it was counted under at the deal (`HandState.keys`). At its end (or abort) a
  hand that cost more than 80 writes is charged `ceil(writes / 80) - 1` more
  hands on every one of those counters (`chargeWrites`), so the caps keep the
  free plan's 100,000 writes a day true whatever the players do. The charge
  waits in the table's state (`TableState.charges`) and goes with its next
  bill, in the same D1 batch; a bill that fails keeps it for the next one,
  and the save after a bill that went records it as sent. This also
  covers four people at a Tiến lên table (up to about 200 moves a hand, the
  review's L2), which before was counted as one hand.
- **All tables together count every write, on Cloudflare's day:** the free
  plan's limits reset at 00:00 UTC (07:00 in Vietnam), so the caps at all
  tables are kept per UTC day (`table_writes`, `utcDayOf`).
  - **Every storage write a table makes is counted**, in every phase: the
    deal, play, the results, PLAY AGAIN, joins in the waiting room, alarms
    and the close. It is counted on the UTC day it is made
    (`TableState.unbilled`), so a hand that crosses 00:00 UTC counts its
    later writes on the new day.
  - A table adds what it has counted to `table_writes` at every deal (in
    the deal's own batch), at the end of every hand, when it closes, and
    whenever `writesBilledEvery` (40) are waiting. Once a bill finds
    80,000 billed that day, the table bills at every event what the event
    before it wrote (`TableState.near`), so it is never more than an event
    behind.
  - A bill goes to D1 before the table saves, and the save right after it
    records what was billed, so a table restored after an eviction or
    hibernation never bills the same writes again. Only a crash between
    the two could, or a stop for a spent daily quota whose failing write
    is that save (the table then reads the state from before the bill);
    either counts them twice, the safe side.
  - An alarm set in an event that changes nothing else is a write the
    table counts in memory, with no save to keep the count. So the saved
    state says which alarm its counts include (`TableState.alarmAt`). A
    table that wakes to another alarm stored, other than one that has run,
    counts the write that set it at its first event. A table woken by that
    alarm itself sees none stored (it is running), so it counts the write
    unless the saved alarm is the one firing (due within 5 s); one
    delivered later than that is counted once more, the safe side. Two or
    more such alarm writes between two saves still lose all but one.
  - The count only ever goes up: a bill that is sent again after a failure
    counts twice, the safe side, and nothing is ever taken back. A bill
    that fails is logged and stays waiting for the next one, so a D1 error
    never stops a hand from ending, except a spent daily quota, which stops
    the table ("When a daily quota is spent"). A table that closes sends
    its last bill first (its last two writes included, once); when that
    fails, the table stays and tries again on its own alarm after
    `CLOCK.closeRetry` (15 minutes), or, for a spent daily quota, stops,
    and a stopped table that nobody calls again keeps its storage.
  - **Hands in play hold their writes.** A deal adds a hold for its hand
    (`table_holds`, one row keyed by table and hand) in the same D1 batch
    that takes the deal, so a deal sent again after a lost answer holds
    once. Each hold stands for `writesPerHand` (80) writes until the hand
    ends or is aborted (the table's next bill deletes it), or until
    `holdLastsMs` (21 minutes, just past the longest hand) when its table
    is gone. So tables dealt together near the cap cannot all pass: each
    deal sees the others' holds.
  - **Three lines.**
    - `writesAllTablesDay` = 80,000: a deal (and a join) needs room for
      its own 80 writes on top of what is billed and every open hold. Past
      it, tables bill at every event.
    - `writesStopDay` = 90,000, the hard stop. In the event whose bill
      finds the day's billed total there, the table aborts any hand in
      play (nothing settles, stakes go back), closes every socket with
      4006 and seats nobody, and it keeps that in its state until 00:00
      UTC (`TableState.stop`): it admits nobody, and the Worker refuses
      resumes and room codes. This ends every hand at a table that bills,
      a usual one too (holds only reserve room for new deals), so long
      hands (a Poker hand of many small raises) cannot run past it. The
      10,000 rows left below Cloudflare's 100,000 are shared with the PoC
      (below), whose tables stop at 3,000: that leaves about 7,000 for
      both deployments' lobbies, not metered yet
      ([#43](https://github.com/KaneNguyen03/retro-wasm-arcade/issues/43)),
      and for the writes tables have not billed. These lines count billed
      writes: a table waiting for players can hold up to 39 more it has
      not billed, which no join test sees, so many open rooms can pass
      them ([#55](https://github.com/KaneNguyen03/retro-wasm-arcade/issues/55)).
    - `d1RowsAllTablesDay` = 25,000: the D1 rows the tables write. Each
      deal counts the rows of its own batch (`dealRows`: one per account
      and per address counted, the count at all tables, the hold) and each
      bill its own (the bill, the holds it releases, the extra hands it
      charges). The leaderboard's budget for fresh rank counts adds its own
      D1 writes to the same tally, at most 10,000 of it (two fifths:
      `LIMITS.rankWritesShare`; 600 of the PoC's 1,500), so the tables
      always keep at least 15,000 (`docs/backend.md`, "The budget for
      fresh rank counts"). That is about 7 rows a hand for one player and 17 for six
      people at six addresses. A Tiến lên hand's weekly points
      (`TABLE_POINTS` on, "Weekly points") count their own bank in the
      same tally: 4 rows for each person who earned and 1 for the tally,
      so about 12 a hand for one player and bots and 27 for four people
      at one address. Deals and joins stop at 25,000, on one
      test: what is counted before the deal, plus room for a deal of one
      player. The hands still in play and the bills still come after it:
      a few rows a hand (typically about 3,000 in all; more when many
      hands of over 80 writes are in play, each charging a row per key),
      a bill every 40 writes up to 80,000 storage writes (about 2,000),
      and past 80,000 one bill a table event (at most 10,000), and the
      weekly points of each Tiến lên hand still in play (up to 4 for
      each person who earned, plus 1). At worst the
      tables write about 40,000, plus those points. The PoC Worker's database shares the
      account's quota, so its deals stop at 1,500 (`TABLE_D1_ROWS_DAY` in
      its `wrangler.toml` vars) and its tables write about 2,500 at worst
      by the same count. That leaves about 57,000 of D1's 100,000 for
      runs (about 12 rows each, their rate counters included), new
      accounts (5 each) and the one rate-limit row of each table join; the
      PoC's own runs and accounts come out of the same rows, which is the
      owner's to watch. Stake holds and settlements (behind
      `TABLE_STAKES`, off) are not counted here. A refused deal writes no
      player's count: a deal counts its players only once it holds its
      hand. A folded hand costs about 2.5 to 3
      storage writes (the security review measured 2.5;
      `table-writes-cap.test.ts` counts 17 in 6 hands) but still about 7
      D1 rows, so a few accounts can fill this budget in minutes and close
      the tables for the rest of the UTC day, though not the quota
      ([#45](https://github.com/KaneNguyen03/retro-wasm-arcade/issues/45)).
  - **Durable Object requests, in the same row.** The free plan's 100,000
    a day go on every call to a table or the lobby, every alarm, and every
    incoming socket message, counted one to one (`messagesPerRequest` 1).
    A socket held open costs no Worker request at all, and an unused quick
    join sets off about 7 (the lobby, the admit, the socket's open and
    close, reports and the table's alarms until it closes).
    - Each table counts what it causes (`TableState.requestUnits`): 1 for
      each call it serves (an admit; a socket call once its ticket checks
      out) and each alarm, 1 for each call to the lobby made by it
      (report, check) or by the Worker for its admit (the admit's `lobby`),
      1 for each message of an open socket at a table that holds state,
      and 1 for each socket that closes.
    - Not counted, only recorded in the same row when the table next
      bills: a socket call whose ticket fails (`table_writes.stray`), and a
      message from a socket that is not open (the server is closing it, and
      a peer that never answers the close can keep sending) or at a table
      that holds nothing (`stray_messages`, billed when the socket goes).
      Counting them would let a made-up ticket, or a client that ignores
      the close, walk the count to the stop; recording them keeps them in
      view. Both records are best effort: a table that holds nothing never
      bills, so what a made-up ticket costs there is not recorded at all,
      and a table evicted before its next bill loses what it had not
      billed.
    - A socket keeps its own messages in its attachment (no storage write,
      kept through hibernation and evictions) until a bill takes them.
      When it closes, they and its close go to another open socket at the
      table, or to the table's state, saved with the close.
    - Whole requests go with the table's bills, in the same `table_writes`
      row (`requests`, migration `0007`), so they cost no extra row. A
      table whose requests come without writes bills them once 50 wait
      (`requestsBilledEvery`) and saves what it billed: one D1 row and one
      storage write per 50 requests billed this way, about 1,800 of each
      for the 90,000 up to the stop (700 at the 35,000 of the switch-on). Only calls
      and messages with nothing else going on bill this way.
    - `requestsAllTablesDay`: the Worker seats nobody new past it
      (`tables_full`: a quick join, a new room, a room code from someone
      without a seat there). A comeback to a seat still held goes on, and
      tables already playing deal on.
    - `requestsStopDay`: the hard stop above, found the same way by a
      table's bill. A deal whose own batch bills the count to the stop is
      refused as full (4006) and charges no player a hand.
    - **The owner's split** of the account's 100,000 (`REQUEST_SPLIT` in
      `server/src/limits/budgets.ts`, set on 2026-12-26 for the bomb
      arena's switch-on; `docs/game-services.md`, "The split at
      switch-on"): the tables' line 30,000 and stop 35,000, the arena
      50,000 (its rounds' line 40,000), the PoC 10,000 for all of its
      lines, and 5,000 kept back: exactly 100,000. It was 65,000 and 75,000
      in the PoC's trial week, with the arena 0, and 80,000 and 90,000
      before it. One address of guests of 20 accounts, on two Vietnam days
      each overrun and past its comeback margin, stays under the tables'
      line, and of 50 under their stop (`server/test/wrangler-config.test.ts`;
      "What one abuser can still do", below). The PoC's tables have
      their own lines (`TABLE_REQUESTS_DAY` 2,800, `TABLE_REQUESTS_STOP_DAY`
      3,000) and shares (600 a guest, 700 linked to Google, 1,200 a guest
      address: two guests or one address make at most 2,400 in a UTC day).
    - Not counted, in practice: a call to a table that holds nothing, and
      a lobby call refused
      before a table is asked (an account
      already at two tables, or hosting two rooms: the lobby refuses at the
      first call, `/assign` for a quick join, `/check` for a room). Each
      costs the sender one Worker request per DO request, and the Worker's
      own 100,000 a day run out with them; no table can guard those.
    - Counted, but lost if the table is evicted before its next save or
      bill: events that change nothing at a table that holds state (a
      ticket handed back again, an alarm with nothing to do): about one
      bill period at a time while events end normally and bills go
      through, more while D1 refuses bills or events time out (a timed-out
      event skips its bill). Saving each would cost a storage write per
      request. With repeated evictions these add up, so the margin above is
      an estimate, not a bound. In memory the same way, and lost the same
      way: the D1 rows of share takes not yet billed (the D1 tally reads
      low by them), the stray records (best effort: a made-up ticket at a
      table that holds nothing is never recorded), and what a table owes
      the shares for joins since its last bill (`TableState.owed`).
    - **Daily shares** (`table_hands.requests`, beside the hands, on the
      Vietnam day): each account has its own, 2,000 for a guest and 5,000
      for an account linked to Google, and guests also share one per
      address key, 7,500 since the arena's switch-on (27,500 in the PoC's
      trial week, 30,000 before it): 30 guests on one school address have
      about 8 hands each alone with bots (about 31 a hand: 21 messages and
      the deal's 10) or 13 at tables of four (about 74 a table's hand: 4 ×
      16 messages and the address's 10); signed in with Google, each has
      its own 5,000. An account
      linked to Google takes nothing from its address's share, nor from its
      address's hands for the day (`handsPerAddressDay`): its own 150 hands
      a day stay (the owner's rule, item 76). What takes from them:
      - a socket's messages, `requestsTakenEvery` (20) at a time: at its
        open, then each time they run out, before any is counted;
      - any join or comeback the table counted something for,
        `requestsPerJoin` (7) at least, written with the table's next bill
        (`TableState.owed`, kept over an event that times out) rather than
        a D1 batch for each; a wrong room code at a table that holds
        nothing takes nothing;
      - a deal, `requestsPerHand` (10) for each person it deals in and once
        for each guest address, and at the hand's end what its alarm runs
        and lobby reports made beyond that (a hand with an idle player runs
        up to 23 alarms: `write-budget-clock.test.ts`).

      Counted at the table and taken from no share: the alarm that ends
      the results screen, a table's alarms while it waits for players or
      closes, and each socket's close.
    - **Where the shares refuse:** a share is spent when its count reaches
      its cap, for all three: the Worker refuses a join, the next deal does
      not deal the player in, and a socket's take finds no room. A take is
      allowed while the count is under the cap, so it may pass it by one
      take (20 for a socket, 10 for a deal). A socket whose take finds no
      room is closed unless its player is in the hand in play, which plays
      out: its messages after that are recorded as `stray_messages`, not
      counted, and its next message after the hand closes it.
      - **What the player is told:** a guest stopped by its own share, its
        address's share or its address's hands, where Google sign-in is on,
        gets `guest_share` (close 4007): "No hands left today for guests:
        sign in with Google to play on, or come back tomorrow", "Đã hết lượt
        hôm nay cho khách: hãy đăng nhập bằng Google để chơi tiếp, hoặc quay
        lại vào ngày mai". Signing in lifts all three. The Tiến lên error
        screen wraps it (four lines at full size, 16.8 px on a 320-px
        phone), and Poker's entry panel gives it three lines. Everyone else
        gets `daily_hands` (close 4005), "You've played today's hands, come
        back tomorrow": an account linked to Google at its own share, any
        player at 150 hands, a metered game's player out of awake time, and
        every guest on the PoC, where Google sign-in is off.
      - **Comebacks:** a comeback (a resume, or a room code, which may be a
        seated player's: the page reloads by code) past a spent share is let
        through to the table while each spent row is within its own margin:
        `requestsComebackMargin` (70) for the account's,
        `requestsAddressComebackMargin` (500) for the address's, which every
        guest there shares and which the other tables' refused deals (10
        each) and comebacks (7 each) also fill. The table takes back only a
        player in the hand in play. So a phone that slept does not lose its
        hand, even when its address was spent by others: no honest player
        is cut mid-hand by a share.
      - A player who links Google while seated stays a guest on that socket
        until their next comeback, which reads the flag again.
    - **One UTC day touches two Vietnam days,** 17:00 UTC being midnight in
      Vietnam. An address key is salted with the Vietnam day of the join
      that made it, by the Worker's clock, and the admit carries that day
      to the table (`AdmitRequest.ipDay`), so a join timed across midnight
      cannot file yesterday's key on today's row. Everything counted under
      the key stays on that day: a socket's takes, and a deal's count of
      the seat's address, which keeps that day with the key (`Seat.ipDay`).
      A socket or seat whose key is from a day older than the UTC day takes
      and is dealt nothing: the socket is closed with 1013, so the page
      comes back with today's key, and a deal closes such a seat with 1013
      and leaves it out. So in one UTC day an account or address draws on
      two daily rows at most, never three. A spent socket past midnight in
      Vietnam is closed with 1013 too, and so is a guest at a deal past
      midnight whose only reason to be left out is its address's row from
      the day before: today's row is fresh.
      - **What the player sees** when a deal closes the seat with 1013: the
        seat is given up, so the page's comeback is answered 404 and it
        shows "seat lost"; a quick join or the room's code seats the player
        again, with today's key. It happens to a guest seated with no
        comeback since before midnight in Vietnam, at the first deal after
        00:00 UTC (07:00 in Vietnam), and to one whose address's row was
        spent the day before. A socket closed with 1013 by its own message
        keeps its seat: its comeback salts today's key.
    - **What a take costs:** a D1 batch of a row (an account linked to
      Google) or two (a guest: its account and its address) at a socket's
      open and on every 20th message; a join's cost is a row per account
      and address in the table's next bill. All count in the tables' D1
      tally. One address of guests writes at most about 2,750 rows a
      Vietnam day for its messages (7,500 / 20 × 2 = 750), so about
      sixteen addresses at full tilt could bring the D1 rows to their
      25,000 line, where deals stop. A D1 that fails or gives no answer in 5 s refuses nothing: the
      message waits up to 5 s and goes on, so a hand in play sees at most a
      5-second pause on one move in 20, never a lost move or a close.
    - **What one abuser can still do**, in one UTC day (two Vietnam days),
      with the switch-on split (the tables' line 30,000, stop 35,000, and
      an address's share of 7,500):
      - one guest account: 2 × 2,000 = 4,000, and on each Vietnam day its
        comeback margin (70) and at most a take, a hand's floor and its
        idle extra past it at each of its two tables;
      - one address of guests, any number of accounts: the address's share
        binds them all, 2 × 7,500 = 15,000. Each Vietnam day's row is
        overrun once it runs out, by a socket's take, a deal's floor, an
        idle hand's extra and a bill's owed joins at each table (93), and
        its comebacks by up to its margin (500). With the 20 accounts an
        address may make in an hour, at two tables each: 40 × 93 = 3,720 a
        row, so 2 × (7,500 + 3,720 + 500) = 23,440, under the line. An
        address may make 50 accounts in a day: 100 × 93 = 9,300 a row, so
        2 × (7,500 + 9,300 + 500) = 34,600: over the line, and under the
        stop of 35,000, which is why the share is 7,500 and not 8,000
        (35,600). A test holds both cases. **These are limits on making
        accounts, not on one address:** guest accounts last, and take
        their address when they play. Accounts made on earlier days can sit
        at one address too: at two tables each, 38 pass the line
        (2 × (7,500 + 38 × 186 + 500) = 30,136), so new seats are refused
        for everyone, and 52 pass the stop (35,344);
      - that address and accounts linked to Google: each adds up to 10,000
        (2 × 5,000) outside the address's share, so with 20 accounts at the
        address one reaches the line and two the stop;
      - several addresses: 7,500 each in a Vietnam day, so three with their
        overrun reach the stop within one Vietnam day (3 × 11,720 = 35,160;
        five without it) and two across 17:00 UTC. Many addresses are
        cheap: mobile data gives a new one on reconnecting, and an IPv6 /48
        holds 256 keys of a /56. The shares keep the stop from one address,
        not from an abuser who has many;
      - accounts linked to Google alone: 5,000 each in a Vietnam day, 10,000
        in a UTC day: seven reach the stop within one Vietnam day, four
        across 17:00 UTC. Each needs its own real Google account (one game
        account per Google account);
      - at the message rate a socket may keep (12 every 10 s), 20 accounts
        at two tables each spend an address's 7,500 in about 3 minutes;
      - **lock out the guests who share its address:** one abuser on a
        school Wi-Fi or a carrier's shared address (CGNAT) can spend that
        address's share in minutes; every guest there is then refused at
        their next deal, join or comeback that is not to a hand in play,
        until midnight in Vietnam, and told to sign in with Google: players
        signed in are not affected. That is the way out to tell a class. A
        class of 30 guests on one address playing together spends its
        share in about 45 minutes.
    - **What the shares protect, and what they cannot:** they keep **our
      own stop** (which shuts every card table until 00:00 UTC) out of
      reach of one address of guests and of any one account. They cannot
      protect **Cloudflare's own 100,000 a day** against a client that
      floods a socket: once its share is spent its messages are not
      counted, but they are real requests. A socket in a hand in play may
      send up to 12 every 10 s until the hand ends (at most 20 minutes,
      about 1,440), and one that ignores the server's close can keep
      sending. The shares only make that visible (`stray_messages`) and
      refuse the account and address their next deal, join and comeback.
    - **Still open (the next PR):**
      - a reconnect costs 27 from the account and 27 from the address (the
        join's 7 and the new socket's take of 20); keeping the closing
        socket's unused take on the seat would make it 7, so a phone that
        sleeps often does not run a guest out early;
      - a 1013 close at a deal gives the seat up, so a guest seated all
        night sees "seat lost" after 07:00 in Vietnam and joins again;
      - a join whose own commit bills the table takes nothing;
      - a guest who links Google while seated counts as a guest until their
        next comeback;
      - taking the heartbeat out of the count, if Cloudflare's limit leaves
        auto-answered messages out (`setWebSocketAutoResponse`).
  - **The deploy day:** migration `0005` seeds today's row from the old
    count at all tables (`table_hands`, key `"all"`: hands times 80, on both
    Vietnam days the UTC day touches), so a deploy in the middle of a day
    does not start from zero.
  - **One threshold:** a deal is taken only while the day has room for
    `writesPerHand` (80) more writes beside the billed ones and the open
    holds, and for the D1 rows of a deal of one player, decided in one D1
    statement. A join is refused on exactly the same test, so a player is
    never seated for a deal that would be refused. All the table still has
    to bill, release or charge goes first in the same batch, so a hold it
    has not released yet never passes for the new hand's; the test leaves
    out what that batch bills, so the deal sees the totals a join sees.
    What a deal really writes (its players' rows, and a hand that writes
    more than 80) comes out of the margins above.
  - **Before:** the cap counted hands on the Vietnam day. A night in
    Vietnam (17:00 to 24:00 UTC) counted against a new day of the app but
    the same Cloudflare day, so up to twice the cap could land on one
    Cloudflare day, and a hand of 81 writes counted as 160.
  - The caps per account and per address stay on the Vietnam day, the day
    players know: "come back tomorrow" is right for them at midnight in
    Vietnam.
  - The lobby's own writes are not counted yet: they are the margin above,
    and a follow-up
    ([#43](https://github.com/KaneNguyen03/retro-wasm-arcade/issues/43)).
- **Alarms that run early** (a kept alarm whose deadline moved on) do not
  count toward the alarm safety net (`ALARMS_PER_MINUTE`): only runs that
  find something due now and do nothing do. So a fast table of people is never
  pushed a minute back (`write-budget.test.ts`: forty early runs in a row
  leave the count at 0; a fast hand of four people has no empty runs). The
  hand's write counter rides along with real saves and never causes one.

**What the metering means for a class.** Four people at one Tiến lên table,
playing a slow hand (116 moves, every move a person's): 117 writes, counted
as 2 hands; a usual hand of about 70 moves stays near 80 writes and 1 hand.
A class of 20 (five tables of four) playing for three hours at about 4 to 5
minutes a hand plays about 40 hands a table. Counted at 2 hands each, at worst:

| Cap | Limit | A class of 20, one evening, at worst |
| --- | --- | --- |
| Hands per account | 150 | 80 per player |
| Hands per address (one school Wi-Fi) | 1,000 | 400 (one count per address per hand, five tables) |
| Writes at all tables | 80,000 a UTC day | about 17,000 to 33,000 (200 hands of 80 to 160 writes, and what each table writes between hands), leaving 47,000 or more for everyone else that day |
| D1 rows at all tables | 25,000 a UTC day | about 6,400 (200 hands of four people at one address: 7 rows at the deal, about 10 in bills, the hold's release and the extra hand charged to each of the 5 keys; with weekly points on, about 15 more a hand: 4 for each of the about 3.4 people who earn, and 1) |

That is what the class really costs, which is why it is counted. One player
and bots at Tiến lên writes about 50 a hand, so the tables hold about 1,600
such hands a day; by D1 rows (about 12 a hand with weekly points) they would
hold about 2,000, so the storage writes still come first. Poker with bots
writes about 15 a hand, so the D1 rows come first for it (about 3,600 such
hands). One address can fill the D1 rows alone, as it can the writes: about
930 hands of four people at 27 rows.

## Host bot controls (private rooms)

The host of a private room decides who plays: a new room opens with bots in
every other seat (levels by room, as before), and the host can take a bot
away, put one on an empty seat, or change its level before START. Public
quick-join tables are unchanged: bots fill their empty seats at the deal.

- **Who is host:** the player who opened the room, until their own seat
  is away. Then the room goes to another person at the table whose own
  seat is not away, and every page is sent the new view at once. The host's
  seat is away when it is:
  - left (LEAVE);
  - offline for 30 seconds (`CLOCK.hostOffline`): a phone that sleeps or
    changes network for less keeps the room;
  - played by a bot for two turns in a row because its time ran out
    (`AWAY_AFTER`). This is counted across hands while connected, and only
    the seat's own socket sets it back: a move, PLAY AGAIN or a host's
    command (`Seat.missed`). It is the hub's
    "a bot plays for you": a host who goes to the hub during a hand
    leaves the table open, so the seat is not offline.

  The check runs whenever the table saves (a turn's deadline, a move, a
  bot's move, the hand's end or an aborted hand, between hands, a join, a
  socket that opens or closes) and at every message from any seat, a ping
  included. An offline host also sets the table's alarm for their 30 s
  mark, while another person is seated or waiting, so the room is handed
  on then even in a quiet waiting room.

  What it costs: each host change is two state writes and one counted
  request to the lobby (its listing names the host). During a hand both are
  charged to the hand. The 30 s alarm, when it comes earlier than the
  table's own next alarm, runs once.

  It goes to a seated person who is not away, else to a person waiting for
  a seat whose socket is open; an away host keeps the room while there is
  nobody like that. When the host's seat is emptied (LEAVE, the hold, two
  idle hands, a revoked key, a spent share) and nobody is present, it falls
  back to a seated person who is connected, then to any seated person, so a
  room with a person in it always has a host. A host chosen from the
  waiting list whose socket is not open counts as gone too. A host who inherited the room cannot remove the
  person who opened it (`TableState.opener`). A seat freed by its hold, two idle hands, a revoked key or a
  spent share hands the room on the same way. The old host does not get it
  back when they return.

  The new host's page reacts to the flag at once. Every state carries it,
  so the seat and bot controls, the rules, the practice amounts, START,
  SETUP and the chat switch appear. The chat's note line says "You are the
  host now" / "Giờ bạn là chủ phòng" (`ChatHostNow`), but not to the room's
  creator.

  The hub's back arrow, Esc or the ⋯ sheet's leave, with no hand in play
  (the waiting room, the results), gives the table up as LEAVE does
  (`ArcadeGame::left`), so the server knows the host has gone. During a
  hand the seat is kept and a bot plays it, as before, and a player waiting
  for a seat keeps their place. The hub decides once (`games::left_to_hub`);
  each game knows whether a hand is being played. A LEAVE is not counted against the table's actions a
  minute: a socket sends it once, and a refused LEAVE would leave the seat
  held while the page forgets the table.

  Not built yet: handing the room over by choice.

- **The message:** `{"t":"seat","seat":s,"bot":level}` with level 0 Easy,
  1 Normal, 2 Hard (Tiến lên; Poker 0 to 1), or `-1` for no bot. Checked on
  the server: the sender's socket must be the room's host (the account comes
  from the socket's ticket, never from the message), private rooms only,
  not during a hand nor once START was pressed, the seat must exist and be
  empty or a bot, and nobody may be waiting for it. Refusals: `not_host`,
  `not_now`, `bad_seat`, `bad_input`, `busy`. A change that changes nothing
  is answered `already`, without a write.
- **Limits:** each change is a storage write, so besides the table's 30
  actions a minute and the socket limits, a room takes at most
  `TABLE_LIMITS.seatChangesPerHand` (40) changes between one deal and the
  next. A host who shuffles bots without ever dealing makes 40 writes, then
  is refused (`busy`). The next hand carries those writes (`HandState.writes`
  starts at the number of changes), so the daily caps count them (security
  review M1). The cap never blocks the way to a hand: a bot added while
  fewer than two sit is always taken. A private room that cannot deal
  (fewer than two at the table) closes after 30 minutes of waiting
  (`CLOCK.lonely`), and a start kept for players who were all offline is
  dropped when one alone comes back, so the host can set up again.
- **START** deals exactly the setup: empty seats stay empty. It needs two at
  the table (people and bots); with one it is refused (`too_few`), the page
  greys it out and says so, and the 3-minute auto-start waits too (no alarm
  is set for it). A room that becomes able to deal (a bot or a friend
  joins a host who waited alone) waits the full 3 minutes from then.
  Tiến lên is then played by two, three or four (`docs/cards.md`,
  "Tiến lên for two or three"; the hand stores the mask of seats dealt in,
  `HandState.seated`, to rebuild after an eviction). Poker deals the seats
  with chips.
- **People who join** take an empty seat at once (or a bot's seat when there
  is none) while the room waits; during a hand they wait for an empty seat
  (or a bot's) and sit when it ends. A seat promised to such a player is
  never taken by someone who joins or sits down during the results.
  Between hands, a player who leaves or gives up the seat leaves it empty
  (not a bot); a host left alone goes back to the waiting room.
- **What everyone sees:** every seat, with each bot's `level` in the state
  (-1 for other seats); the buttons are drawn for the host only.
- **Coins and farming:** unchanged. Bots never stake, earn or hold coins
  (stakes need two staking people; Poker plays for practice chips only); a
  hand of one person and bots counts toward the daily hand caps like any
  other, IDLE_HANDS still gives up idle seats, and no hand is dealt without
  a person. The write metering per hand is unchanged.

### A name first

A player with no nickname would sit at a table as "Guest 1". So before a new
table (CREATE ROOM, quick join, a room code or a `?room=` link; not a
reconnect), `web/arcade_tables.js` checks the device's nickname and, when
there is none, shows a small sheet: a text field (16 characters, the phone's
own keyboard) filled with a suggestion of our own making (an animal, a
colour and a number: "Mèo Xanh 27", "Blue Fox 27"), ANOTHER NAME for a new
one, and OK. OK cleans the name like Profile does (`arcade_device.js`),
saves it on the device and sends it through the existing nickname route
(`POST /v1/me/nickname`: the server cleans and filters it, 16 characters,
ten changes a day), then the join goes on. CANCEL closes the sheet and opens
no table ("No name chosen", back to the lobby). A name the server refuses (its
filter) asks again, and the device keeps the name it had (none), so the same
name is refused again rather than slipping through; past the day's changes or offline the name stays on the
device and is sent later, and the join goes on. Once a nickname exists the
sheet never shows; Profile still changes it. English or Vietnamese by the
arcade's language. The `online` harness step drives it: the desktop keeps a
suggestion (after asking for another), the phone types "Minh Châu", which
must reach the table's messages, and nobody who has a name is asked again.

### Practice amounts (private rooms)

Before a hand the host may also pick the room's practice amounts, shown to
everyone and locked from START to the end of the hand:

- **Tiến lên:** points per settlement unit on the practice results
  (`{"t":"practice","points":n}`, n from 1, 2, 5, 10, 20, 50, 100; default
  10). The results show units × points ("+20", footer "practice pts");
  nothing is kept.
- **Poker:** the practice chips each seat starts with and the big blind
  (`{"t":"practice","chips":c,"blind":b}`, c from 500, 1,000, 2,000, 5,000,
  10,000 and b from 10, 20, 50, 100, 200, with b at most a tenth of c; the
  page steps through 500/10, 1,000/20, 2,000/20, 5,000/50, 10,000/100). New
  starting chips reset every seat's stack to them; the blind applies from
  the next hand.
- Checked on the server like seat changes (host only, private rooms,
  between hands, values from `PRACTICE` in `config.ts` only, a change that
  changes nothing refused without a write, and the same 40 changes per hand).
  These are practice numbers only: they never touch coins, points or the
  board, and with `TABLE_STAKES = "on"` stakes keep the room's tier caps
  (`ROOMS`), whatever the practice amounts say.

### Rule options (private Tiến lên rooms)

The host also picks the Tiến lên rule options for the next hand
(`docs/cards.md`, "Host rule options"): về 3 bích doubling, cóng, bombs in
left-overs, no finish on 2s, the one-colour outright win, and the payout (by
place, nhất ăn tất, by cards left).

- **The message:** `{"t":"rules","rules":bits}`, `bits` being
  `Rules::bits` of the rules crate (`RULES` in `server/src/tables/rules.ts`):
  an integer 0 to 95; anything else is `bad_input`. Host only, private
  Tiến lên rooms only (a Poker room answers `bad_input`, a public table
  `not_host`); refused (`not_now`) during a hand, once START was pressed,
  or when it changes nothing; it shares the 40 changes a hand with seat
  changes (each is one storage write).
- **Locked at the deal:** the hand stores its options (`hand.rules`) and is
  replayed with them after an eviction; a change waits for the next hand.
  Public tables always deal `Rules::default()`. A hand stored before the
  options existed replays with what the rules did then (`LEGACY_RULES`).
- **Shown to everyone:** every state carries `rules` (the hand's while it is
  dealt; in the waiting room and on the results, the next hand's, which is
  what the host's sheet edits) and `handRules` (those the last hand was
  played by, for its results). The waiting room
  has a line of them and a RULES button opening the sheet, where the host
  changes them. On the results everyone has RULES (read only); in a private
  room the host's sheet also has SETUP, which takes the room back to the
  waiting room (`{"t":"setup"}`) where the rules, the bots and the points
  can all be changed before START deals the next hand. Quick taps on the
  sheet go on from the options last tapped, sent as one message (see "Host
  setup taps" below); nothing is sent while the page is reconnecting (no
  play or pass either: PLAY waits for the connection, and the auto-finish
  choice is sent again on the new socket).
- **Settled on the server:** the units are the rules crate's own
  `settlement` (computed in the wasm, never by the page); with
  `TABLE_STAKES = "on"` the coins follow from them through `payouts`
  exactly as before (the room's tier caps, hold, pair and daily caps).
- **Coins and the payout:** while the server plays for coins
  (`TABLE_STAKES = "on"`), every hand is dealt paying by place whatever
  payout the host chose (`dealtRules` in `table.ts`; the states show what is
  dealt). Nhất ăn tất and by cards make a loser owe far more units (a cóng
  player up to 26 x 2), which would let a colluding pair move a whole hold
  every hand; by place it stays a few units, and every coin flow still
  counts against the same pair, daily win and loss caps (security review of
  PR #17). Practice rooms keep the host's payout.

### The end of a hand and the session scoreboard

Once a Tiến lên hand is over (and only then: no state before it carries
another seat's cards), `result` adds `hands` (every seat's cards left, as
masks), `outWith` (the play each seat went out with, from the rules
crate's `Table::out_with`: its last play, for a seat with no cards left; 0
otherwise; every play was public) and `breakdown` (`places`, `chops`,
`leftovers` per seat, `cong`, `stuck`, `doubled`). Every result (both games,
aborted ones too) carries `n` (the hand's number) and `plies` (its moves),
so a page tells a new result from the one it shows. The play that ends a
hand is never in a "playing" state (the hand ends in the same step): a page
that saw the move before it lands it on the pile from the results' `last`,
and the settlement sheet waits until it has landed and been on the pile for
1.4 s; any other page shows it on the pile at rest and waits the same 1.4 s.
Every page shows each seat's cards left face up, or
the play it went out with (gold glow for the winner, its medal beside it),
and the breakdown on a sheet; a seat emptied during the results (its
player left or was removed) keeps its cards face up under its name until
the next deal. A result of another hand with no `last` (an outright win
at the deal) clears the pile. A private room's results stay up for a minute
(`CLOCK.resultsPrivate`, Poker's too) unless everyone presses PLAY AGAIN; a
public table's for 15 s. When the last player not ready leaves, is removed
or drops off, the others are dealt at once; a start kept while everyone was
offline goes ahead as soon as a player comes back. `tally` is the session scoreboard: per player (a
person by account, a bot by name; names and units only, never an account)
the units summed over this table's hands, at most 8 lines (those still
seated kept first), in storage with the table and forgotten when it closes.

On the page (Tiến lên): under each other seat, the host sees `+ BOT` (an
empty seat), or the bot's level (tap for the next) and `X`, or `REMOVE` (a
person). Poker: one row per other seat in the middle of the table, `+ BOT`
or the level and `X`, every button 60 field units across (phone landscape
shrinks the field). On the results the Poker host of a private room has
SETUP beside PLAY AGAIN (`{"t":"setup"}`, sent once), back to that setup.

### Host setup taps

Every message counts toward the player's 12 per 10 seconds at the table
(past 12, a message is dropped and answered `too_fast`, and the socket
stays open),
every refusal toward its 5, and every change toward the table's 30 actions
a minute, so the page never sends one message per tap. More than 36
messages, a 6th refusal, or a second window past 12 within a minute close
the socket (4008).
Both games keep the host's setup in `tables::HostSetup` (`src/tables.rs`):

- **A tap shows at once,** on the button, the points line or the rules
  sheet, and the next tap goes on from it: two quick taps on `+`, or on a
  bot's level, are two steps. The value stays shown until the table's state
  shows it, 3 seconds at most (of game time, so longer when frames are
  slow; a message lost with a socket the page never saw drop, a hidden tab:
  the table's value shows again). A person taking the seat drops the host's
  taps on it.
- **One message per control, with its latest value,** 0.4 s after the
  control's last tap (the rules, the points or chips, each seat), one at a
  time per control (the next waits for the table to show the last). The
  page stays under the socket's limits: at most 7 of its messages other
  than moves in any 12 seconds, setup values counted with START, SETUP and
  every other tap ("Repeat taps and the soft limit"), at most 4 setup
  values unanswered, none for 12 seconds
  after the table refuses one, and none after a value left unanswered for
  3 seconds until 30 seconds after it went (its refusal may still come; by
  then the page has replaced a stalled socket, and a new socket starts the
  table's counts again), so the table refuses at most 4 setup messages in
  a window, one fewer than closes the socket. A normal setup (5
  bots and the chips, or 3 seats, the points and the rules) fits, so it
  reaches the table within a round trip or two of the last tap. A value
  waiting longer goes when the budget allows. Taps that come back to what
  the table shows send nothing.
- **START** sends the values waiting at once (within the same budget), then
  goes when the table's state shows every one of them, so the hand is dealt
  with what the host sees; meanwhile it is greyed and says "Saving…". A
  refusal, a value the table does not show within 3 seconds, a person
  taking a seat the host was setting up, or the link going down drops it:
  START lights again and the host presses it again. Once sent, START stays
  "Saving…" until the deal, a refusal or 3 seconds, and another press or
  Space sends nothing. Dropped as `too_fast`, it stays "Saving…" and goes
  again by itself once the table's 10-second window has turned.
- **Refused** setup (`busy`, `not_now`, `bad_input`, `not_host`, `bad_seat`
  for a `seat`, `practice` or `rules` message, by the refusal's `for`): the
  values of that kind are dropped (every seat, the points or chips, or the
  rules) and the table's show again; values of other kinds wait for the
  table, as the table takes each message on its own. The link down drops
  everything; nothing tapped while the page is reconnecting is sent later.
  A refused REMOVE, START or auto-finish choice leaves the setup alone.
  Dropped as `too_fast`, a value stays shown and goes again once the
  table's 10-second window has turned (unless the host tapped it back to
  what the table shows); setup, and a START waiting for it, wait until then.
- **SETUP** on the results is sent once and greyed until the table's
  waiting room comes back, for 3 seconds at most (lost on the way); a
  refusal lights it again, and so does a dropped link once it is back
  (greyed while the page is reconnecting, as nothing could be sent).
- **Leaving** the table drops everything the host had waiting there.

### Repeat taps and the soft limit

The table drops what a player sends past 12 messages in 10 seconds and
answers each one `too_fast`, with its `for` ("Messages from the page"). The
page keeps well under that, and makes good what was dropped:

- **One of each on its way** (`tables::InFlight`): START, REMOVE, PLAY AGAIN
  and SIT DOWN, the auto-finish choice, and the chat and fun switches. The
  same message is not sent again until the table refuses its kind, the link
  drops, or 3 seconds pass (3 seconds from a `too_fast`); another message
  of the kind (a switch turned back) goes at once. SETUP and Tiến lên's
  PLAY AGAIN on the results keep their own guards. Moves are never held.
- **One social gap:** chat lines, reactions, stickers, throws and the chat
  and fun switches share one 3-second gap, so the page sends at most 4 of
  them in any 10 seconds; a line typed during the gap goes when it ends.
  The per-minute caps stay.
- **One budget for the page** (`tables::HostSetup`, `send_once`): every
  message other than a move counts, setup values, START, SETUP, REMOVE,
  PLAY AGAIN and SIT DOWN, the auto-finish choice, chat, reactions,
  stickers, throws and the switches alike: at most 7 in any 12 seconds.
  With at most 2 keep-alive pings (the page pings after 20 seconds without
  a word from the table, or when the tab comes back, never twice within 5
  seconds), that is at most 9 of the table's 12 in any 10 seconds, in the
  waiting room as in a hand. A normal setup (6 values and START) fits in
  it; what does not fit waits, a chat line included.
- **Three refusals in 10 seconds** (the table closes the socket at the
  6th): the page holds every message other than a move until 10 seconds
  after the first, with "Wait a moment". `already` and `too_fast` are no
  refusals to the table and do not count. A refused SIT DOWN says why (the
  room is full, ...) in the waiting room, or in Poker's status line, rather
  than "wait for your turn".
- **`too_fast`, by its `for`:** "Wait a moment" shows by the fun button (in
  the chat panel when it is open); a chat line goes back into the field;
  START stays "Saving…" and a setup value stays shown, and both go again
  once the table's 10-second window has turned; the auto-finish choice
  goes again at the first state 3 seconds on; Poker's PLAY AGAIN lights
  again; a move on its way still waits for its answer (the table never
  drops a move). No "not your turn", no error.

## The protocol

### HTTP (with the device key in the body, `docs/backend.md`, "API")

| Call | Body | Answer |
| --- | --- | --- |
| `POST /v1/tables/quick` | `{"room": "beginner" \| "standard" \| "masters"}` | a seat at a public table of that room (the lobby picks it) |
| `POST /v1/tables/rooms` | `{"room": …}` | a new private room; you are its host; 503 `busy` when the table gave up on a call (the page shows "The table is busy: try again") |
| `POST /v1/tables/join` | `{"code": "<CODE>", "game"?}` | a seat in that private room, or yours again; 503 `busy` when the table gave up on a call (the page shows "The table is busy: try again") |
| `POST /v1/tables/resume` | `{"table": "<id>"}` | back to the seat you hold; 404 `not_seated` when it was given up; 503 `busy` when the table gave up on a call (the page keeps the seat and tries again) |

The limits are decided before any limit is counted. Wrong codes have one
count per address. A join or resume with the code or the table id in the
path (an old page) is no route since plan 0.9b: with a key in the body it
still costs one `table:` count, the day's address salt and a daily-cap read
before its 404, and answers 429 when that address or account is capped.
A resume is never refused by the join limit or a daily hands cap. It has its
own limit per address (300 an hour, 429 `rate_limited`, which a later try can
pass while the seat is still held), and the hard stop refuses one (429
`tables_full`). A code that is
missing or not a string counts as a wrong code; a table id that is missing
or malformed is 400 `bad_table`, before any limit.

Each answers `{"table", "ticket", "seat", "waiting", "code", "link", "socket"}`.
`seat` is -1 and `waiting` a seat number when the hand is already going: you
take that bot's seat when it ends. Errors, beside those any call with a key
can get (`docs/backend.md`, "API"): 400 `bad_json`, `bad_room`, `bad_game`,
`bad_seats` or `bad_table`; 403 `removed` (the host removed you); 404 `unknown_room`; 409
`table_full`, `wrong_game`, `too_many_tables` or `too_many_rooms`; 413
`body_too_large`; 429 `rate_limited`, `tables_full` or `daily_hands`; 503
`busy` (the table gave up on a call), `no_table` or `no_code` (no table took
the join, or no room code was free, after a few tries).

The page then opens `GET <socket>?ticket=<ticket>` as a WebSocket. A ticket
is 32 random characters, works once and for 60 seconds, and is checked by the
table itself; the Worker also checks the page's `Origin` (the same list as
CORS). A second connection for the same account closes the first (code
4001).

### Messages from the page

The game builds each one as a `proto::ClientMsg` and writes it with
`ClientMsg::write_json`; the page writes `ping` and `leave` itself.

| Message | When |
| --- | --- |
| `{"t":"play","cards":<mask>,"ply":<n>}` | your turn; `ply` is the move count you saw (a stale move is refused) |
| `{"t":"pass","ply":<n>}` | your turn, not leading |
| `{"t":"start"}` | the host of a private room, while waiting, with two or more at the table |
| `{"t":"practice","points":n}` or `{"t":"practice","chips":c,"blind":b}` | the host of a private room, between hands: practice amounts; see "Practice amounts" |
| `{"t":"seat","seat":s,"bot":-1..2}` | the host of a private room, between hands: a bot of that level on seat `s`, or none (-1); see "Host bot controls" |
| `{"t":"rules","rules":0..95}` | the host of a private Tiến lên room, between hands: the rule options; see "Rule options" |
| `{"t":"again"}` | after a hand: play again (also sits you down again if your seat was given up) |
| `{"t":"auto","on":true\|false}` | Tiến lên: auto-finish on or off for this connection (kept with the socket, never in storage: no write; the page sends its setting when it differs from `autoFinish`) |
| `{"t":"react","id":0..7}` | a preset reaction: four drawn emotes, four short phrases |
| `{"t":"chat","text":"…"}` | a private room only: a line of text, at most 250 characters ("Chat" below) |
| `{"t":"chatcfg","on":bool}` | the host of a private room: chat on or off |
| `{"t":"sticker","id":0..13}` | any table: a sticker at your seat ("Stickers and throwables" below) |
| `{"t":"throw","item":0..6,"to":s}` | any table: throw something at seat `s` (a person or a bot, not yourself) |
| `{"t":"funcfg","on":bool}` | the host of a private room: stickers and throwables on or off |
| `{"t":"leave"}` | leave for good (during a hand a bot plays it out for you) |
| `{"t":"kick","seat":s}` | the host of a private room, between hands: removes that player, who cannot rejoin the room (a ticket fetched before the kick opens no socket) |
| `{"t":"setup"}` | the host of a private room, on the results: back to the waiting room, to change the setup before START (charged as a setup change) |
| `{"t":"ping"}` | keep-alive: always answered `{"t":"pong"}`; counts toward both limits below |

12 messages are handled per 10 seconds per player at a table, across the
player's sockets. An accepted move is given back once its event completes;
a move whose event fails or times out is not, even when it was saved. Past
12, every message except pings, moves and a leave (until one is handled) is
dropped, and each one is answered `too_fast` (with `for`, the message's
`t`), which is not counted as a refusal. The socket is closed (code 4008) at
more than 36 messages of any kind in a window, at more than 5 refusals, or
as soon as a window less than a minute after another one goes past 12, once
the message that took it past 12 is answered; a new socket in that window
is then closed at its first message. The counts are kept in the table's
memory by player, so a reconnect goes on with them. The last window past 12
is also kept with the player's socket (its attachment: no storage write),
so hibernation keeps it; the window's count starts afresh after
hibernation, and the last window past 12 is lost only if the table
hibernates while the player has no socket open. One address can still
rotate several players, bounded only by the per-address limits on joins
and resumes (300 of each an hour). A message holds at most 1,100 characters
(room for a chat line of 250 characters with every one escaped); one
reaction per 2.5 s. How the page stays under these limits and what it does
with a `too_fast`: "Repeat taps and the soft limit".
Actions other than moves (play again, start, remove, leave) are also capped
per table at 30 a minute, from all its sockets together (then `busy`).
Messages that change nothing are refused without touching storage; a
repeat of what is already done (a second PLAY AGAIN, START or SETUP, the
same option, bot level or amount again) is answered `already` and not
counted as a refusal, so a double tap never closes the socket (it still
counts as a message).

A socket the page closes (a tab closed, a reconnect that drops the old
socket, a leave) is answered by the table at once, in `webSocketClose`,
with the page's own code and reason. A hibernating socket's close is not
answered by the runtime, and Cloudflare's docs put the answer on the
object
(<https://developers.cloudflare.com/workers/runtime-apis/websockets/#state-and-error-behavior>):
before the answer was there the page got no answer and saw 1006 about
10 s later. A socket the table closed first keeps the table's code: the
table's later answer to the page's echo sends nothing. A close with no
code is answered with none (the page sees 1005), and so is one whose
reason the runtime refuses to send back. The unanswered close cost the
table nothing more that was seen: after a Close frame the runtime reads
no further from the socket and drops it, so no second close event
follows.

The table closes a socket for good with: 4001 another tab took the seat,
4002 the table closed, 4003 the device key was revoked, 4004 the host removed
the player, 4005 the player's or the address's daily number of hands was
reached, or at a metered game's start the player's share of the day's awake
time, 4006 the writes or the D1 rows at all tables were, or the hard
stop, or a daily quota of the free plan was spent ("When a daily quota is
spent"): the tables are full until 07:00 in Vietnam. The page does not retry these. 4008/4009 (too many or
too large messages) close only the connection and the seat is kept: the
page comes back once, after 10 s; a second such close within two minutes
is final (the game says "Too many taps: wait a moment" for 4008, not that
the table closed). The codes are the `CLOSE_*` constants of `crates/proto`, which
the table and the page both read. The page hands a final code's number to
the game, and `tables::error_text` (`src/tables.rs`) says why to the
player, through `proto::CloseCode`; refused joins and messages go through
`proto::Refusal` the same way.

**The page's keep-alive** (`web/arcade_tables.js`, on the monotonic
`performance.now()` clock): after 20 s without a word from the table it
pings (never twice within 5 s, well under the limits); a ping unanswered
for 10 s means the connection died without closing (a phone that slept or
changed network), and so does a socket still opening after 10 s: the page
opens a new one to the same seat. Reconnects back off (1, 2, 4, 8, then 10
s, with jitter; the count resets only after 30 s connected) and stop after
20 tries. Back on screen
([`visibilitychange`](https://developer.mozilla.org/docs/Web/API/Document/visibilitychange_event),
[`pageshow`](https://developer.mozilla.org/docs/Web/API/Window/pageshow_event))
or back [`online`](https://developer.mozilla.org/docs/Web/API/Window/online_event),
it pings at once, makes a waiting reconnect go now (never before a 4008
pause ends), or tries again after it gave up. Only one join is ever in
flight: a newer one supersedes it, and an older socket is closed.

**A Bomb Factory room** goes through the same plugin
(`docs/game-services.md`, "The page") and gets no ping and no leave: the
arena's room has neither message, and each message it gets counts, one of
ten a sitting between rounds (the eleventh closes 4008) or of a seat's
600 in a round. Leaving a room is closing its socket with 1000. A card
table is unchanged (`tools/harness/lib/arena-page.test.js`, "A card table
is as before").

**One socket, two games.** The page has one socket, and each game holds a
`JsConn`. The last `JsConn` to join a table, or to begin one from the code
prompt, owns the socket (`Conn::current`). A game whose table is still the
page's and still active (joining, connecting, connected or reconnecting)
keeps it when the player goes to the lobby and comes back (both games'
`reset`). A table of its own that failed or was left is forgotten after
`leave()`. A table the other game has since taken over is forgotten, and it is
never left or read.

### Messages from the table

The page parses each one, keeps `pong` to itself (`web/arcade_tables.js`),
and hands the rest to the game as `key=value` lines (`flatten` in
`web/arcade_net.js`: `seats.2.name=Lan`, `null` left out); the game reads
them through `proto::Fields`.

- `{"t":"state", …}` after every change, to every player, each with their own
  view: `table`, `kind` (public or private), `room`, `code`, `link`,
  `phase` (waiting, playing, results), `you` (your seat or -1), `waiting`,
  `host`, `autoFinish` (your seat's auto-finish), `practice` (`points` per
  unit; Poker states carry `chips` and `blind` instead), `rules` (Tiến lên
  rule options, `Rules::bits`), `tally` (the session scoreboard: name,
  units, seat or -1), `startsIn` (ms), `seats` (kind human/bot/empty, name, connected,
  away, cards, staked, host, ready, level: a bot's level or -1), `hand` (n, ply, turn, turnLeft, turnTotal,
  trick, passed, finish, mustInclude, played, **mine**, auto: true only in
  the mover's own state while the server is about to finish their hand;
  cong, stuck: seats already sent to the bottom),
  `last` (the move just made: seat, move, chop, round won by, finished
  place, whether a bot made it, `auto` for an auto-finish play), `result` (units per seat, coins per seat or null, finish order,
  outright win, aborted; Tiến lên, once the hand is over: `hands`, every
  seat's cards left, and `breakdown`; with weekly points on, the player's
  own `earned` (before the daily cap) and, once banked, `points`, only when
  they sat in that seat at the deal), `stake` (on, unit, hold, your stake, why none).
- `{"t":"refused","reason":…}`: `not_your_turn`, `not_in_hand`,
  `not_a_combination`, `must_include_lowest`, `does_not_beat`,
  `cannot_pass_lead`, `no_finish_on_twos`, `stale`, `bad_input`,
  `not_host`, `too_soon`, `too_fast`, …
  Nothing changed. A move the rules refuse (`not_your_turn`,
  `not_a_combination`, `must_include_lowest`, `does_not_beat`,
  `cannot_pass_lead`, `no_finish_on_twos`) is followed by a fresh state;
  other refusals send none.
- `{"t":"react","seat":s,"id":k}` to everyone.
- `{"t":"chat","seat":s,"name":…,"text":…,"at":ms}` to everyone (private
  rooms); `seat` is -1 for a player waiting for a seat. `name` is the
  table's own name for that seat, never one the page sent.
- `{"t":"chatlog","lines":[…]}` to a player whose socket opens in a private
  room with chat on: the last 20 lines, oldest first.
- `{"t":"sticker","seat":s,"id":k}` and `{"t":"throw","seat":s,"to":t,"item":k}`
  to everyone.
- The state also says `chat` ("on", "off", or "none" at a public table) and
  `fun` ("on" or "off").

## Chat

Private rooms only (the owner's decision, 2026-11-29): friends who opened a
room together can type to each other. Public tables keep the preset
reactions, stickers and throwables: strangers get nothing typed. Code:
`server/src/tables/chat.ts` and the `chat` and `chatcfg` cases in `table.ts`;
`src/chat.rs` (panel, bubbles, mute) and `web/arcade_chat.js` (the text
field) on the page.

- **What may be sent:** more than 250 characters (code points of the NFC
  text as sent, before any cleaning) is refused (`too_long`; the page's
  field stops at 250, so this only happens to a crafted message). The field
  cuts between whole graphemes with `Intl.Segmenter`; a browser without it
  cuts at 250 code points, which can split a joined emoji or a flag (the
  half flag left is refused, `emoji_unsupported`). Then, after NFC, every
  kind of whitespace becomes one space; letters the game's fonts draw
  (ASCII, Latin-1 and every Vietnamese letter: `NAME_LETTERS`), digits,
  ASCII punctuation and `· • … –`; curly quotes and dashes become ASCII; the
  35 chat emoji and the card suits (`CHAT_EMOJI` in `crates/proto`: 🙂 😂 👍
  ❤ 🔥 ... and ♠ ♥ ♦ ♣ ♤ ♡ ♢ ♧) travel as themselves. Any other emoji (Unicode counts © ® ™ among them), flag or
  keycap refuses the whole message (`emoji_unsupported`); variation
  selectors, skin tones, joiners and tags are dropped, so 👍🏽 arrives as 👍
  and the two parts of a joined emoji (❤️‍🔥) arrive as two emoji (❤🔥).
  Control, format and bidi characters and any other script are dropped. A
  run of one character is kept to six. Then trimmed; empty is refused
  (`empty`). Cleaning never makes the text longer (a test holds it). A test
  keeps the server's set, emoji aside, inside what `common::EXTRA_CHARS`
  rasterises.
- **The word filter** (`maskChat`) replaces each blocked word's letters with
  `*`, same length. Words are compared lower-case in two forms: *plain*
  (tones and marks removed, đ as d, 0 1 3 4 5 7 @ $ ! read as o i e a s t a
  s i) and *exact* (tones kept, for Vietnamese words that are harmless
  without them: lồn/lớn, cặc/các, buồi/buổi). Separators inside a word
  (`f.u.c.k`, `đ-m`) are ignored. A line with emoji is read twice, and
  what either reading blocks is starred: once with each emoji as the text
  the server used to send in its place (`:)`, `xD`, `(y)`; a suit as
  nothing), so nothing the filter stopped before gets through (`fu🙂ck`,
  `fu♠ck`, `d😀ick`; its old false stars stay too: `đc🙂mà`, `😀 m`), and
  once with each emoji as a word break (`đm😀a` is `đm` and `a`). That text
  is the filter's own table (`EMOJI_AS_TEXT`), separate on purpose from how the
  client draws them. No emoji is ever starred; a whole run of single
  letters (`f u c k`,
  `d m`; but not part of one: `t d m`, `a d m i n` pass) is read as one
  word, repeated letters match whole words (`fuuuck`, `dmmm`), and some
  parts are found inside longer words after runs of three or more letters
  are squeezed (`motherfucker`, `fuuucking`, `ditmemay`; `shiitake` passes).
  The work is linear in the message: one check per word and per run, and
  word patterns that cannot backtrack (a test bounds worst-case lines at
  a few milliseconds; the security review's H1). English
  and Vietnamese (with and without tones, teen code such as `dm`, `vcl`,
  `clgt`, `loz`).
- **The filter is a speed bump, not a guard:** spaced-out (`fu ck`) and
  unaccented variants (`lon`, `cac`, `dit`) of blocked words are not masked.
- **What the filter does not catch:** words split into multi-letter pieces
  (`fu ck`), letters swapped for other letters or look-alikes beyond the
  digits above, new teen code, insults made of ordinary words, and
  anything said in another way. Vietnamese words that are only rude with
  tones are not caught when typed without them (`lon`, `cac`: they are
  everyday words), nor is `dit` without tones (it would mask đít and the
  name Dịt). It can mask a harmless word that contains a blocked part. It is a speed bump for friends' rooms; the host's tools
  (chat off, remove a player) and mute are the real answer.
- **Rate limits:** one message per 3 s and 15 a minute per account; 60 a
  minute for the whole table. Counted by account (one socket per account:
  a second tab closes the first) and also kept in the socket's attachment,
  which survives hibernation without a storage write, so a table that slept
  still remembers; a new socket for the same player takes over the old
  one's times. What is left (a reconnect after the table was evicted from
  memory starts afresh) needs a new join through the Worker each time (300
  an hour per address). The page mirrors the limits (gap and per minute)
  and puts a refused line back in its field. Refusals say which message
  they answer (`"for":"chat"`), so the page never mistakes a chat refusal
  for a move's, and count toward the socket's 5 a 10 s.
- **Who hears it:** chat and its history go only to players seated or
  waiting at the table. A removed player's tickets are voided and their
  account cannot open a socket there again (the security review's M1).
- **No storage:** a message is never written to storage and never logged.
  The last 20 are kept in memory for a player who joins or reconnects; a
  table that is evicted from memory (idle for a while) forgets them, which
  is fine for chat. A message costs no storage write (a test counts); only
  the host's switch saves the state, and each flip shares the host's setup
  budget with seat, practice and rules changes
  (`TABLE_LIMITS.seatChangesPerHand`, then `busy`), so a room that never
  deals cannot turn the switches into a stream of writes (a test counts).
- **Host:** CHAT OFF / CHAT ON in the panel (`chatcfg`; turning it off also
  forgets the history); REMOVE between hands is the existing kick.
- **Mute** is the page's own: a tap on a seat opens its sheet with MUTE.
  The muted player's lines, bubbles, stickers and throws are not shown on
  this page; nobody else learns of it. It lasts while the page is open.
- **The page:** canvas text only, filtered again to the fonts' letters; no
  message is ever HTML. The text field is a plain `<input>` laid over the
  panel, at its top so an on-screen keyboard does not cover it (16 px, so
  iOS does not zoom; Enter sends; the viewport asks Android to resize for
  the keyboard, `interactive-widget=resizes-content`); on a phone a tap on
  it brings up the keyboard. What is typed is sent as NFC and cleaned by
  the server only (emoji are kept or refused, never mapped). The fonts
  cannot draw emoji, so the client draws each `CHAT_EMOJI` in code
  (`src/emoji.rs`): one face style on a rounded-square head, hearts and
  suits from the card art (a suit on a small card chip). The words of a
  line keep one typeface whatever emoji it holds; one message takes at
  most 8 rows of the panel, cut with `…`. Each message also shows for 4.5 s as a bubble at the
  sender's seat (not at one's own: the panel shows it); seats along the
  top edge get theirs underneath.
- **Font:** the font (a Be Vietnam Pro subset) holds every Vietnamese
  letter; letters of free text are rasterised only at the
  glyph sizes they are drawn at (`EXTRA_AT` in `src/common.rs`), so a chat
  full of different letters does not fill the atlas at every size.

## Stickers and throwables

Presets by number, so at every table, public ones included (`src/fun.rs`).
Both games share one module for all of it (`src/chat.rs` with `src/fun.rs`):
the game hands it a `chat::Ctx` (its field size, the two buttons, and each
seat's face centre, tap area and name plate by the server's seat number)
and passes it the table's messages and the frame's input first. One sheet,
behind the star button, holds the preset reactions (`react`: four faces
and four phrases), the stickers and the phrases; Tiến lên's own reaction
picker and Poker's NICE button are gone. It is a card-room bottom sheet
(`chat::sheet_lay`, drawn with `kit::Sheet`): quiet tiles of at least 44 dp
(checked down to 360x640 and 667x375), a sentence-case title, and close and
the host's on/off as `kit` buttons, under the app bar and clear of the star
and chat buttons.

- **One face style:** the reaction faces (a smile, a laugh, surprise, a
  frown) and the ten sticker faces are drawn by `src/emoji.rs` from the
  chat emoji's parts, plus a few kept for stickers (lidded and shut eyes,
  a smirk, a kiss, gritted teeth, a "!", a "z", a party hat). A reaction
  face is a bare 32 dp drawing; a phrase sits in a cream bubble with a
  tail. Each pops from 0.6 past 1.06 to 1 over 0.26 s, holds, and fades
  over 0.2 s; nothing loops; under reduced motion there is no pop.
- **Clear of the name plates and the game's text:** a seat's sticker and
  its caption, a throw's hit, its reactions and its chat bubble keep clear
  of every seat's name plate (`table_ui::plate_area`), of the areas the
  game declares busy in every phase (`chat::Ctx::busy`), of the host's
  controls (`chat::Ctx::keep`) and of the star and chat buttons.
  - Tiến lên: the waiting panel, points row, LEAVE and RULES and the
    host's REMOVE buttons; during a hand the pile (as wide as the widest
    play), the note line, PLAY, PASS, HINT and SORT, and the other seats'
    cards and cards-left badges; at the end the results sheet, its buttons
    and the cards each seat still holds.
  - Poker: SHARE LINK and LEAVE always; during a hand the pot label, the
    board, the turn line and the player's cards and hand name; in setup
    the hint line, with +BOT, level, X, chips -/+ and START kept clear.
    Setup still places effects at the table's seat positions, not at the
    rows it draws (a follow-up issue).

  One box function per kind (`fun::sticker_boxes`, `hit_box`,
  `reaction_box`, the chat's bubble) places the drawing from one
  `fun::Room`, built by `chat::room` for the drawing and the tests alike.
  A sticker shrinks under what is above it and moves along its row to the
  nearest free place; a caption goes over the face, else beside it, else
  beside or under the plate; a reaction over the seat or under its plate,
  else beside it, else along the face's row; a splat moves along its row
  off anything there and rises to the top of the face before it shrinks.
  A chat bubble is 200 dp wide in landscape where it fits and never under
  150: over the seat, under its plate (and under the cards just below
  it), beside the seat on one of two rows (centred on the face above the
  seat's own plate, or ending at the face's centre), or under the game's
  things below the seat, always next to the seat it belongs to. Where
  none fits, a 150 dp bubble takes the first of those places clear of all
  but the other seats' plates, and the test holds it to covering nothing
  else. Only Poker's two upper side seats in portrait with six players,
  and Tiến lên's top seat on the host's phone in the waiting room (its
  REMOVE under the plate), do that. The test
  `nothing_at_a_seat_covers_its_name_plate` checks every seat in both
  games, portrait and landscape, in the waiting room or setup, during a
  hand and at the results, the player's own seat and a spectator's view
  included.
- **Stickers:** ten original faces (laughing, smug, crying "lost again",
  shocked, sleepy "hurry up", angry, cool, a kiss, party, a wink) and four
  friendly teasing phrases, played for 3 s at the sender's seat with a
  synth sound.
- **Throwables:** a tap on another seat (a person or a bot) opens its sheet:
  tomato, egg, slipper, water balloon, flower, heart, little bomb. The item
  flies on an arc to that seat and leaves its hit (splat, bonk stars,
  splash, petals, hearts, a puff of smoke), each with its sound.
- **Limits:** one per 2 s and 15 a minute per account (stickers and throws
  together; the socket attachment again), 60 a minute per table; the page
  sends one social message per 3 s, all kinds together, chat included
  ("Repeat taps and the soft limit"); never stored; the host of a private room turns them off for the room (`funcfg`;
  one save, in the same setup budget as `chatcfg`). Mute per player as for chat.
- **Reduced motion:** stickers and reactions show at once, without the pop,
  and throws show their hit at the target at once, without the flight.

## The state machine

```
waiting ──(public: 8 s after the first player sits │ private: host START or 3 min)──> playing
playing ──(the last card)──> results ──(everyone still at the table pressed PLAY AGAIN, or 15 s; a private room 60 s)──> playing (next hand)
results ──(private room: the host's SETUP)──> waiting ──(START)──> playing
playing ──(20 minutes and not over)──> results (aborted, stakes refunded)
playing ──(a spent daily quota stopped the table, or a new instance's first call, or the first after a timed-out event, finds its turn begun more than a full turn plus 2 min before)──> results (aborted, stakes refunded)
results ──(no one left)──> waiting ──(10 min empty)──> closed (storage deleted; a private code is free again; a table stopped by a spent daily quota that nobody calls again keeps its storage)
```

- **Bots fill** a public table's empty seats when a hand starts (ECHO, VOLT,
  BIT; levels by room as offline). A private room deals its host's setup
  (above). A player who joins during a hand waits for an empty seat or a
  bot's seat and sits when the hand ends, if their socket has opened or
  their ticket is still good (seated offline until the socket opens); one
  who never connected and whose ticket ran out is dropped, rather than dealt
  in for stand-ins to play. A private room whose host is dropped that way,
  or leaves while waiting, is handed on to a seated player.
- **Auto-finish (Tiến lên):** when the whole hand of the player to move is
  one play accepted now (`docs/cards.md`, "auto-finish"), the server plays
  it for them 0.8 s into the turn (`CLOCK.auto`), as their play on the wire
  (`last.auto`, `last.bot` false), unless they turned it off. It depends
  only on what that player sees. It is not a move of their own: on its own it
  earns no weekly points and does not keep the seat (see "Between hands" and "Who
  earns").
- **Auto-pass (Tiến lên):** when the person to move holds fewer cards than
  any play that could beat the one on the table (`docs/cards.md`,
  "auto-pass"), the server passes for them 0.8 s into the turn
  (`CLOCK.auto`), connected, away or offline, whatever their auto-finish
  setting. It reads only card counts and the trick, so every player sees
  the short turn. It is an ordinary pass on the wire (`last.bot` false, no
  `last.auto`), not a timeout, and not the person's own move for the idle
  rule. If their own pass reaches the table first it is theirs, and the
  table's then finds the turn gone; if the table's comes first, theirs is
  refused as `stale`: a pass is never made twice. The page sends no pass
  while auto-pass fires for its seat, so a tap during the beat is quiet.
- **Turn timer:** 20 s for a connected player at Tiến lên, 15 s at Poker
  (`CLOCK.turn`, by game; the page shows the `turnTotal` the table sends);
  then a bot (Normal) moves for them. After two timeouts in a row the seat
  is "away" and the bot moves after 1.5 s, as for a player who is offline or
  left; the player's own next move brings the seat back. Bots move after
  0.9 s.
- **Reconnect:** an offline player keeps the seat for 2 minutes (and always
  until the end of a hand they are in), counted from the last time their
  socket closed; a player seated from the waiting list while offline gets
  the hold from the moment they are seated (2 minutes if their socket opened
  while they waited, else the ticket's minute). A resume by a player whose
  socket had opened leaves the ticket's minute to open its socket, even in
  the last second of the hold, once per disconnect: the seat goes at most a
  minute after the hold, however often they resume. A join whose socket
  never opens still frees the seat after 60 s. The daily hands caps never
  refuse a comeback: a resume skips them, and a room code goes back to a seat
  already held. The page remembers the table
  (`net.table` in localStorage) and retries with backoff (1, 2, 4, 8, then
  every 10 s); reopening the page, or the share link, returns to the same
  table and hand.
- **Between hands:** players who left, who have been offline past the hold,
  or who had a turn but made no move of their own for two hands in a row
  (PLAY AGAIN or not) give up their seat, so nobody is staked hand after
  hand while asleep and no script keeps bot hands running. One missed hand
  (a timeout on a slow phone, PLAY AGAIN not pressed) keeps the seat, and a
  hand with no turn for the player (a Poker walk) does not count (Poker bug
  3: one missed hand used to empty the seat and could strand a room). A move
  of their own is a play or a pass sent from their socket; an auto-finish,
  an auto-pass and a stand-in's move are not. So a player who never plays
  or passes for two hands is idle, even if connected or reacting. This
  replaces code review #4's "a watching winner keeps the seat", under which
  an auto-finish counted while the player was connected and not away; a
  reconnect or a reaction lifts "away", so a script could keep a seat, and
  earn, that way (bot squad, item 67). A
  player without a seat sees SIT DOWN (it sends `again`); in a private room
  with no host left, the first to sit again becomes the host. Waiting players sit; the winner of the last hand leads the
  next. Nobody starts a hand "away". A friend who joins during the results
  counts as having pressed PLAY AGAIN. A table with nobody seated closes
  after 10 minutes, closing any socket still open on it.
- **The lobby hears again** from a table where anyone sits (or waits for a
  seat) at least every 20 minutes (`LOBBY_REFRESH_MS`), even when nothing
  changed. The lobby forgets a table it has not heard from in 30 minutes
  (`STALE_MS`, both in `config.ts`); then quick join would seat the table's
  own players at a second table, and the cap of two tables would stop
  counting it
  ([#29](https://github.com/KaneNguyen03/retro-wasm-arcade/issues/29)).
  The 10 minutes between them are room for a late alarm and for tries again.
  - **When it goes out:** a table's commit sends a refresh that is due
    before it sets its alarm and saves, so the save stores the time of the
    report (`TableState.reportedAt`) with the event's own change, and the
    alarm counts from it. It goes out early only when the seats are both
    the ones in storage and the ones last reported, so the lobby is never
    told of seats the table has not saved. Otherwise the report goes after
    the save, as before, and a change of seats on its way counts as the
    latest report.
  - **On the alarm:** a waiting room with anyone in it (a host alone in a
    private room, players whose seats are held) has an alarm for the
    refresh, no later than 20 minutes after the last report. In a hand and
    its results an alarm comes anyway (every turn, 35 s at most, and at the
    end of the results, 60 s at most), and the refresh goes with the first
    event or alarm after it falls due.
  - **It stops** once nobody sits there: an empty table waiting to close has
    no alarm for it, and a closed one has none at all.
  - **After a hibernation** the table reads the time of its last report from
    storage, so a woken table does not send the refresh again.
  - **A report that fails,** gives up or finds the lobby busy is logged, and
    the game goes on.
    - A change of seats that failed is tried again at the table's next
      event or alarm, as before.
    - A refresh that failed is tried again after 30 s, then 1, 2 and 4
      minutes, then every 5 minutes (`LOBBY_RETRY_MAX_MS`), and after 30 s
      again once a report goes through: at most 15 tries in the first hour
      of an outage, then 12 an hour. Events before the next try skip it. The
      back-off is part of the table's state (`TableState.lobbyRetry`) and is
      saved with the event that records a failure (or the next save), so a
      table that sleeps between tries keeps it, and a move made after a sleep
      does not try early.
    - A lobby that does not answer holds the event that asked for up to
      5 s (`ioTimeoutMs`), as any report did before; a refresh adds one such
      wait per try.
  - **Cost, with a lobby that answers:** a refresh every 20 minutes at most,
    about 3 an hour per table with players.
    - **The lobby:** 2 writes a refresh for a public table (who sits where,
      and its quick-join list), 1 for a private room: at most 6 an hour, 144
      a day for a public table in play around the clock. They are not on
      the tables' meter yet
      ([#43](https://github.com/KaneNguyen03/retro-wasm-arcade/issues/43)).
    - **The table, in a hand:** no alarm of its own. The time of the report
      goes with the save of the event that sends it, which a move or a
      timeout makes anyway; at most 1 state write a refresh when that event
      changes nothing else: at most 3 an hour, 72 a day.
    - **The table, in a quiet waiting room:** 2 writes a refresh, its save
      and its next alarm. A room that hibernated (the usual case) writes its
      whole state at its first save anyway. A host alone closes after 30
      minutes, so such a room gets one refresh.
    - The table's writes are billed like all its other writes.
  - **Cost, with a lobby that fails:** in a quiet waiting room each try wakes
    the table, asleep or not: up to 2 writes (the save that records the
    failure, which a woken table makes anyway, and its next alarm), at most
    30 in the first hour, then 24 an hour. A lobby slower
    than 5 s that still applies the reports writes for each try: at most 30
    lobby writes in the first hour for a public table. In a hand the tries
    go with events.
  - Reporting at every deal instead would cost about 2 lobby writes a hand.
- **Seats reserved by a join** count only once their socket opens: a join
  whose socket never opens frees the seat after 60 s (no squatting a room
  with joins). The host of a private room can remove a player between hands.
- **Revoked keys:** the table keeps the SHA-256 of the device key each player
  joined with (never the key). A socket whose key was revoked in the
  meantime (signed out, a new recovery code) does not open (401), and at
  every deal players whose key is gone are closed out (4003) and their seat
  freed.
- **Every event runs alone** (a queue in the object), including its awaits on
  D1, so a move cannot slip in while stakes are being held. A call the table
  stopped waiting for (below) can still reach D1 later; what such a late
  call can do is listed there.
- **No awaited call holds the queue for long** (`tables/deadline.ts`): every
  D1 statement and batch of the table, and every call to the lobby, gives up
  after 5 s (`CardTable.ioTimeoutMs`). On 2026-11-29 one table stayed awake
  15 minutes, every event waiting behind a call that never came back, and
  used 73% of that day's Durable Object duration. An event that gives up,
  START included, goes back to what the table last saved, as after an
  eviction:
  - Stakes held then are refunded, and a settlement cut short is sent again
    (see Coins).
  - It keeps what only its memory knew: the writes counted but not yet
    billed, the holds to release and the extra hands to charge (a bill
    clears them only once D1 has applied it).
  - It marks offline any player whose socket closed meanwhile, sends every
    page the state, and tries again by alarm no sooner than 30 s later.
  - A socket that could not open is answered 503 (one accepted already is
    closed) and its ticket still works.
  - A new room, a join by code or a resume whose table call gave up is
    answered 503 `busy`. The page tries a resume again and keeps the seat.
    For a new room or a join it shows "The table is busy: try again".
  - A PLAY AGAIN that cannot ask the lobby is refused as `busy`.

  A call the table gave up on is not cancelled, and D1 may still apply it
  late:
  - A deal batch applied late counts the hand once: the counts at all
    tables, and each player's and address's, are added only while the
    hand's hold is new. That goes by the hand, not by the player, so one
    who sits down between the late batch and the table's next try plays
    that one hand uncounted (the security review of #42, N2): one hand,
    and only when D1 commits a write after the 5 s limit.
  - Extra hands charged in a bill D1 applies late are charged again, the
    safe side.
  - A stake hold applied late holds nothing: a refund of a hand that holds
    nothing yet closes the hand for good (`refundHand`), and the late hold
    is refused.
  - A settlement applied late still pays once (`settles` is at most 1).
  - A settlement sent again for a hand D1 has already settled answers
    `already` from the ledger, even if the payout wasm throws on the retry:
    when it throws, the escrow first asks D1 whether the hand still holds
    stakes, so a finished hand never stays `settling`.
  - A hand cut short in settlement that the rules can no longer replay (a
    deploy changed them) is aborted (`rules_error`); if D1 had settled it,
    even just before the abort's refund, the result shows the ledger's
    payouts, not 0 coins.
  - A hand still in play when a spent daily quota stopped the table, or
    whose turn an instance finds begun more than `CLOCK.turn` plus
    `CLOCK.cutShort` ago at its first call, or the first after a timed-out
    event, is aborted (`tables_full`), its stakes refunded once;
    one already over is ended with its results instead, its stakes settled
    or, if their hold was cut short, refunded ("When a daily quota is
    spent").

  A lobby report that gives up is only logged, as before; the table tries
  a change of seats again at its next event or alarm, and a refresh after
  30 s, then longer (see "The lobby hears again" above). A late one can still arrive after a newer one
  ([#50](https://github.com/KaneNguyen03/retro-wasm-arcade/issues/50)). A bill of the table's writes
  that gives up is treated like one that failed: it is logged, the writes
  wait for the next bill, and the event goes on (a hand still ends). If D1
  applied that bill late after all, the next one counts those writes
  again, the safe side.

## Weekly points

A person who plays an online Tiến lên hand banks its weekly points, like a
finished run, while `TABLE_POINTS` is "on" (`server/wrangler.toml`: on in
production, the PoC and the tests, once the PoC's hands showed about 15 D1
rows each in the tables' tally). Set back to off, it is a kill switch: no hand
queues a credit, and a table drops the credits it still holds the next time
it would send them (they are never banked, and its close does not wait for
them).
[ADR 0009](adr/0009-online-hands-earn-weekly-points.md) has the decision.

- **The rule is offline Bàn tập's (×1).** A seat scores its place (300,
  150, 60 and 0 by finishing order; a hand of two or three pays its places
  the same way), 20 for each round it won and 50 for each chop it made,
  counted from each move's outcome as the offline game counts them. Its
  points are `proto::points_for(score, place == 1, false)`: the win bonus,
  no new-best bonus (an online score depends on the other people, and
  `bests` is the single-player record). The host's practice points per unit,
  the room and any stakes never enter. Rust decides it all
  (`arcade_core::hand_points::tien_len`, through `tl_points` of the server's
  wasm) from counters the wasm keeps as the moves are applied, so a hand
  rebuilt after an eviction counts the same.
- **Who earns:** a person who did not leave and made a move of their own in
  the hand (`acted`: a play or a pass from their socket, as for the idle
  rule). An auto-finish earns only for a seat that has already made a move
  of its own in the hand; a reconnect or a reaction just before it makes no
  difference. A seat played only by stand-ins, auto-pass or auto-finish, a
  seat away all hand, a seat whose person
  left and was not back in it when the hand ended, and bots earn nothing (a
  person who comes back to their seat and plays on earns); so does a hand cut short or voided. A hand
  won at the deal has no moves: only its winner earns, and only while
  connected at the deal (the other places are only the turn order). Nobody
  starts a hand away, so a socket open at the deal is what counts; one
  opened after it earns nothing.
- **One cap with runs:** 1,000 a Vietnam day (`proto::DAILY_POINTS`),
  applied from the account's row inside the bank's transaction; a hand past
  it banks 0 (and is recorded). Guests earn. No coins, no `runs`, no best
  score.
- **Exactly once.** The deal gives the hand a random key (`HandState.key`,
  never the room's code). When the hand ends, the seats that earned are
  queued as a credit in the table's state (`TableState.credits`); the table
  saves the hand's end first, then banks it (`server/src/runs/points.ts`):
  per seat a `hand_points` row (primary key: hand and account, so a repeat
  changes nothing) and, only when that row is new and banked anything, the
  account (`total`, `day_points`) and the week (`weekly`), as `finishRun`
  does; then what was banked is read back, and the rows are added to the
  tables' D1 tally. One batch banks at most 3 credits, oldest first. A
  credit that fails stays queued and is sent again at the next hand's end,
  when the table recovers (a new instance after an eviction, or the first
  call after a stop or a timed-out event: the players are sent what was
  banked at once, and a daily limit met there stops the table before the
  call does anything else), or at the table's close, which waits for it as
  for a failed bill. A bank never writes over an account whose daily
  counter is already on a later day (a run banked across Vietnam midnight
  first): that seat stays queued and banks on the later day; a close that
  meets such a credit tries again later, as after a failed bill. A
  credit for a hand dealt more than 7 days ago is dropped, and the daily
  clean-up deletes `hand_points` rows 8 days after their deal, so a hand's
  key is never banked again once its rows are gone.
- **What a player is told:** in the results, their own `result.earned` and,
  once banked, `result.points`; only the account that sat in the seat at
  the deal (`HandState.owners`), never another seat's numbers, and nothing
  while `TABLE_POINTS` is off (a credit it drops never shows as saving).
  The page ends the results sheet's title with "+N điểm" ("+N pts") once
  banked and "Đang lưu…" before, and nothing for 0, as offline; a socket
  closed before the bank (4006, say) puts "Chưa lưu được" on the error
  panel. Back at the menu the hub asks for its numbers and the board again,
  so the total and "Tuần này" include the hand.
- **A daily limit met while banking** stops the table as a bill's does: the
  event has already saved (the credit with it), the sockets close with
  4006, and nothing more is written. The credit is banked at the table's
  next hand end or close after the stop, if the table is called again.
- **D1 rows:** 4 for each person who earned (the `hand_points` row, the
  account, the week's row and its board index) and 1 for the tally, in
  `d1RowsAllTablesDay`; a seat past the cap writes 1 but counts 4. The
  clean-up's delete adds 1 a row later, outside the tally.
- **The board** shows banked points within its 60 s cache in each Worker.
- **Abuse,** weighed against offline, where one account already banks 1,000
  a day against bots (about 44 practice hands): two accounts trading wins
  in a private room, many guest accounts, a host dealing to bots, or a
  player idling while stand-ins play are each held by the daily cap, the
  150 hands an account a day, the 36 messages a socket per 10 s and the
  turns; points never move between accounts, and no coins are involved. A
  loser always 2nd of two banks 6 a hand, so needs 167 hands to reach the
  cap, more than the 150 allowed. `hand_points` keeps which accounts earned
  in each hand.

## Coins

Off by default (`TABLE_STAKES = "off"` in `server/wrangler.toml`): every hand
is practice, nothing is held or paid, and the table says "No weekly points
yet · no coins". With `"on"`:

- **When:** a hand is staked only when two or more of its players can stake
  (bots never stake; one player against bots risks nothing).
- **How much:** each staked seat holds `hold` coins in escrow at the deal
  (`holdStakes`, all or none): Beginner 50 (5 a unit), Standard 100 (10 a
  unit), Masters 150 (15 a unit); within the tiers' caps in `coins/coins.ts`
  (bronze 50, silver 200, gold 1,000) and the daily loss cap (2,000), both
  also enforced by the database.
- **Settlement:** the rules crate's units (places, chops, left-overs,
  outright win; `docs/cards.md`) times the unit, between staked players only
  (`arcade_core::settle::payouts` in the server's wasm, through `coins/settle.ts`): a loser pays at most its stake; when one cannot pay
  in full the winners share what was paid in proportion; payouts add up to
  exactly the stakes held. `settleHand` runs once per hand (database CHECK).
- **Abort:** a hand that cannot finish (20 minutes, a rules error, a stored
  hand the rules no longer replay, a bot move that fails, an eviction while
  stakes were being held) gives every stake back
  (`refundHand`); the daily clean-up refunds anything older than 2 hours.
  A hand cut short in settlement (`settling`) is refunded the same way, which
  moves nothing if D1 had already settled it; the ledger is read after the
  refund, and if it paid the hand, the aborted result shows those coins and
  the escrow is marked settled. Read after the refund, it also catches a
  settlement that committed just before it.
- **Who may stake:** an account at least a day old, with 3 finished runs,
  with the coins and room under the daily loss cap. Others sit and play
  without a stake ("No coins for you this hand").
- **The daily top-up** (to 500, `POST /v1/coins/daily`) keeps everyone able
  to play; coins are never bought, sold, cashed out or sent (docs/backend.md,
  "Coins are not money").

### Chip dumping (the security review's M1)

One person with puppet accounts could lose on purpose to feed a main account.
Against it, as `docs/backend.md` planned:

- **Account age and runs** to stake: each puppet costs a day and three runs.
- **Pair caps:** at most 200 coins a day and 600 a week may move between any
  two accounts at tables (`coin_pairs`, enforced in the settlement's own
  transaction by a named CHECK; two tables settling the same pair at once
  retry with fresh numbers).
- **A daily win cap at every table:** one account wins at most 400 coins a
  day at tables, public or private, from any number of other accounts
  (`coin_table_wins`, migration `0004`, the same transaction and a named
  CHECK). So N puppets cannot feed one account more than 400 a day, however
  they reach its table.
- **Public tables:** no choosing a table or tablemates. Quick join picks at
  random among open tables (not "the fullest", which seated back-to-back
  joiners together), and never seats two joins from the same address (its
  salted hash) within a minute at the same table.
- **Flags:** every flow a cap cut is written to `coin_flags` (winner, loser,
  hand) for the owner to look at.

What is not prevented: friends in a private room can tell each other their
cards by phone or across the room. The server makes sure nothing it sends
lets a client see another hand, but it does not claim to stop collusion
between people who talk; the caps above bound what collusion can move.

## Abuse limits

| Limit | Value |
| --- | --- |
| Table joins (quick join, a new room, a room code) | 300 per address an hour |
| Resumes (back to a seat already held) | 300 per address an hour, counted apart from joins and never refused because of them; a resume that needs a new ticket (not the one it already holds) also counts as a join; once the joins are used up, a room code counts as a resume and only goes back to a seat already held |
| Private rooms opened | 10 per address an hour; an account hosts at most 2 open rooms |
| Tables at once | an account sits at most at 2 tables (the lobby tracks every table's players) |
| Wrong room codes | 20 per address an hour; past that, every code (even a right one) is refused for the hour, so guessing learns nothing |
| Room codes | 8 characters from 31 (no 0 O 1 I L), about 2^39.6; one address finding one of a hundred open rooms takes millions of years |
| WebSocket | per player at a table, across its sockets: 12 messages per 10 s (past 12, all but pings, moves and a leave until one is handled are dropped and answered `too_fast`; more than 36, or a second window past 12 within a minute, close it), 5 refused, 1,100 characters each; one reaction per 2.5 s |
| Chat (private rooms) | 1 message per 3 s and 15 a minute per account, 60 a minute per table; 250 characters; never stored |
| Stickers and throws | 1 per 2 s and 15 a minute per account, 60 a minute per table; never stored |
| Storage writes | only when the state changed; bot moves go by short timers, outside the event queue, from the move before them, with a save when a run starts and every 6 bot moves, and the alarm already pending as the run's fallback (one player and three bots at Tiến lên: about 50 writes a hand, 83 before); non-move actions 30 a minute per table; a comeback while its last ticket has 30 s left gets that ticket again, at no write; alarms never in the past, and past 30 alarm runs in a minute that made no move, the next waits a minute |
| Address keys | the tables count hands by a hash of the address with a salt made fresh each day; the daily clean-up deletes the day-old counts and salts, so an old key cannot be turned back into an address |
| Hands per account | 150 a day (Vietnam clock); past it the player gets no new seat (429 `daily_hands`) and is closed out at the next deal (4005); the hand in play can still be resumed |
| A metered game's awake time per account | a quarter of the game's line a day (UTC day); past it the player is closed out at the start (4005) and that room refuses them until 00:00 UTC (429 `daily_hands`): "Awake time" |
| Hands per address | 1,000 a day for the guests from one address (IPv4, or IPv6 by /56): room for a school on one Wi-Fi address or many players behind one mobile carrier address (CGNAT); accounts linked to Google count only their own 150. No hand is dealt to bots alone |
| Writes and D1 rows at all tables | 80,000 storage writes and 25,000 D1 rows a UTC day together (Cloudflare's day, which ends at 07:00 in Vietnam): every write a table makes, in every phase, on the day it is made; a deal needs room for 80 more writes beside the billed ones and every hand in play's hold of 80, and for the D1 rows of a deal of one player, and a join is refused on the same test, with `tables_full`; a table past it closes its sockets at the next deal with 4006 ("the tables are full until 7:00 Vietnam time"); past 80,000 tables bill at every event; at 90,000 billed (the hard stop) a table ends its hand, closes every socket with 4006 and admits nobody until 00:00 UTC, and the Worker refuses resumes; the other 10,000 of the free plan's 100,000 are room for the lobby and for writes not yet billed |
| Durable Object requests at all tables | 30,000 a UTC day as the tables count them (calls, alarms, lobby calls, socket opens and closes, and every incoming socket message) since the bomb arena's switch-on (65,000 in the PoC's trial week, 80,000 before it): past it the Worker seats nobody new (`tables_full`), while comebacks to a seat still held and tables already playing go on; at 35,000 the hard stop above. The split sums to the account's 100,000 exactly: 35,000 + the arena's 50,000 + the PoC's 10,000 + 5,000 kept back. Made-up tickets and messages from sockets that are not open are recorded where a table holds state, not counted |
| Daily shares of those requests | per Vietnam day (`table_hands.requests`): 2,000 per guest account, 5,000 per account linked to Google, and 7,500 per address for its guests together since the arena's switch-on (27,500 in the PoC's trial week, 30,000 before it); accounts linked to Google take nothing from their address's share or hands. Taken 20 at a time by a socket, at least 7 by a join or comeback the table counted, and 10 per person and guest address by a deal, plus a hand's extra alarms and reports. Spent: the Worker refuses joins, the next deal closes the player, and a spent socket outside a hand is closed: a guest is told to sign in with Google (429 `guest_share`, close 4007) where that lifts the share, everyone else `daily_hands` (4005); a hand in play plays out, its messages recorded, not counted; a comeback to it, by resume or room code, passes while the account's row is within 70 of its share and the address's within 500 |
| New guest accounts | 20 per address an hour and 50 a day (with 150 hands per account, what bounds one address) |

## Tests

- `crates/core-wasm`: the interface (refusals change nothing, handles,
  settlement balanced), and `the_checked_in_parity_fixture_is_current`.
- `server/test/awake-meter.test.ts`: the awake-time meter without a game:
  the line and the share as numbers, and the statements of a metered deal
  and bill beside the card tables', pinned as they were.
- `server/test/board-awake.test.ts`: the meter at a board game's table: a
  deal takes the awake hold and is refused at the day's line with nothing
  else changed; games in play count as their longest; a player past their
  share is closed alone, refused by that room for the day, and the next
  start deals to the rest; one millisecond less and they are dealt in; they
  may join again once the UTC day has turned; a player the deal does not
  take (past the day's hands, or the requests of their share or address
  spent) holds no time; a deal held and then dealt to nobody gives its time
  back; a spent line closes the whole table and holds
  no share; a game that ends early gives back what it did not use. The
  cases Lantern Quays' tests had beyond these (D1 stuck for whole events,
  a bill sent twice, a game that crosses 00:00 UTC, a share spent just before
  it, everyone at the start past the share, a clock that moves back) are in the
  history at 384eb4e (`quays-awake.test.ts`, `quays-share.test.ts`).
- `server/test/caro.test.ts`: the games for two: the switch, two seats and no
  third person, hostile moves (wrong seat, turn, count or number, after the
  end, floods, broken and oversize messages), another account's ticket, the
  clock, leaving, both gone, an eviction, the next game, no row in any ledger,
  and what a game costs.
- `server/test/retired-game.test.ts`: a room stored for a removed game, in
  play and waiting: it closes at the next event, its hold released, no
  points or coins moved, the code free again.
- `server/test/rules.test.ts`: **parity** — 96 whole hands played natively
  by the crate's bots (`server/test/fixtures/parity.json`, written by
  `cargo run -p core-wasm --example parity`) replayed through `core.wasm`:
  same deal, same verdict on a random play before every move, same bot
  choice, same outcome, same state after every move (hashed), same end and
  settlement; illegal moves refused without change.
- `server/test/settle.test.ts`: units to coins, zero-sum, stake limits,
  bots and unstaked seats left out, caps; and the wasm's
  `arcade_core::settle::payouts` held to the TypeScript it replaced on
  10,000 seeded settlements, each checked to conserve the coins held, with
  ties, pair cuts, fractional win rooms and seats out of range all reached.
- `server/test/escrow.test.ts`: a failing statement rolls back the whole
  settlement; a wasm trap in the payouts (`paytrap.wasm`) writes nothing
  and the hand settles once afterwards; a hand already settled answers
  `already` when a retry's payouts trap; settle once; the pair cap stops a puppet feeding a main
  account at 200 a day and flags it; the daily win cap holds against six
  puppets; who may stake.
- `server/test/table-points.test.ts` (weekly points, "Weekly points"): two
  people bank what the test reckons from the stored seed and moves, on the
  account, the day, the week and `/v1/me`; an idle person, one who left and
  a hand cut short bank nothing; the cap shared with runs; a failed bank
  kept and banked once at the next hand's end; the hand's end saved before
  the bank (an eviction after it banks nothing twice, a deal won outright
  too); a settlement replayed after a stop; a daily limit met while banking
  (stop, nothing written, banked once at the close); each player told only
  their own points, a newcomer in a leaver's seat none; a deal won outright
  pays its winner only when connected at the deal, back on a new socket
  before it but not after; old credits dropped and old rows
  deleted; a bank failing at the close keeps the table; Poker banks
  nothing; the tally equal to D1's `rows_written`; `TABLE_POINTS` off and
  on, off dropping queued credits and telling no points; a wake with a
  credit that still waits writes nothing to storage. `host-bots.test.ts`: an auto-finish earns nothing and leaves an idle hand
  for a player with no move of their own, even back on a new socket or
  after a reaction just before it; after one play of their own it earns,
  even while away. `crates/core` `hand_points` and `crates/core-wasm` `tl_points`:
  the rule, the counters against each outcome, a rebuilt hand, a deal win.
- `server/test/table-daily-limit.test.ts`: a table whose storage writes
  are spent mid-hand closes both sockets with 4006, keeps its stored state
  byte for byte, and, with its storage working again, answers an admit, a
  new socket, a message and an alarm from memory with no storage write and
  no alarm set, for 10 minutes, forgetting that the stop came in an alarm;
  a stop 15 minutes before the reset reads again 10 minutes later and
  voids the hand it was stopped in, its closed out players offline, the
  void then no longer pending; a stop about a minute before the reset
  reads again at the reset and voids the hand although its turn is too
  recent for the eviction rule; after an eviction forgot the stop, the hand
  is still voided and refunded once when its turn began more than a full
  turn plus 2 minutes before, and an evicted table with no stop called
  sooner plays its hand on, also when the players' sockets closed during
  the eviction; a hand already over (an outright win at the deal whose
  stake hold landed but whose answer was lost) is ended with its results,
  not voided, and its hold refunded exactly once; a
  waiting join whose socket never opened is not dealt in once its ticket
  ran out, and is seated offline while its ticket is still good; a private
  room whose host is such a join, or whose waiting host leaves, is handed
  on to a seated player; D1 spent at the deal stops it the same way, with no
  state stored and no alarm set; a bill, the closing bill, and a closed
  table's last bill that meet a spent D1 stop it, the bill's event first
  finishing and saving (a host's removal kept); its chat is forgotten; a
  player's message carrying the quota's own words stops nothing; a quota
  met while reading the state back after a timed-out event stops it; its
  read of the state stops it rather than resetting it, closing the sockets
  it holds, while any other error still throws; a hand whose settlement a
  stop cut short is settled again rather than voided, and a payout D1
  already made is honoured; and a staked hand it was stopped in is voided
  when it reads again, every stake refunded once, even when the void's own
  save fails and it runs again.
- `server/test/tables.test.ts` (Miniflare, the Durable Objects for real):
  quick join puts four at one table and a fifth at another; bots fill after
  the wait; illegal moves (not in hand, not a combination, stale, bad input,
  passing the lead) are refused and change nothing; timeouts and "away";
  **a client never sees another hand or the seed** (every message checked
  against the table's own hands); private rooms (code, link, only the host
  starts, full at four, a late player takes a bot's seat between hands);
  reconnect with an eviction in between; a second tab replaces the first;
  a seat given up after the hold; single-use tickets; stakes held and settled
  zero-sum for two and for four players; refund on abort and after an
  eviction mid-hold; no stake for new accounts or at the loss cap; play
  again; idle seats given up; reactions; practice mode moves no coins; the
  wrong-code limit.
- Rust (`src/tables.rs`, `src/games/tien_len/online.rs`): messages read into
  views (bad values cleaned), the lobby, the waiting room, a hand from seat 2
  turned to the bottom with stand-in cards, a refused play sent nowhere, a
  play sent once and shown when the table answers, a reconnect, results and
  play again, reactions, a failed join, button sizes in both orientations,
  every seat's reaction bubble inside the field.
- `server/test/host-bots.test.ts`: host bot controls: a new room's bots and
  levels; only the host, only bot or empty seats, only valid levels (and a
  no-op costs nothing); START needs two and deals exactly the setup, a
  two-player then a three-player hand to the end (empty seats settle 0); two
  people and a bot to the end, no other hand seen; a late joiner takes an
  empty seat at the next hand; alone again, back to waiting; the 40 changes
  cap; public tables still fill; Poker at three of six seats (empty seats no
  chips, no coins).
- `tools/harness/online.js` (`scripts/check.sh` step `online`; alone with
  `--table-only`): a desktop and a phone against a local `wrangler dev`: the
  online lobby from the picker's Tạo phòng, CREATE ROOM (bots in every seat), the
  share link on the phone (seated across the table: a third player from
  Node takes seat 1 and the host removes it), chat across (filtered, a long
  one cut at 250, the host's switch, a muted player's line and bubble not
  shown), a tomato thrown from one page landing at the other's seat on
  both, a sticker across, the host takes the last bot away, adds one, makes it
  Hard, START deals a three-player hand, played to the end on both, a
  reaction each way with its bubble at the seat across inside the field, PLAY AGAIN deals hand 2; a host on a phone (its setup, and
  alone with START off); Poker the same (Tạo phòng straight from its entry screen) at three of six seats, a phone
  host of a six-seat room, and a third page whose Nhập mã prompt is cancelled
  once (it stays on the entry screen) and then answered with that host's code
  (both at the same table); every WebSocket message both pages received is checked
  for the other's hand, a seed or the deck. Screenshots in
  `harness-out/online/`.

Free-plan quotas are per Cloudflare account: the PoC's traffic counts
against the same daily limits as production. The PoC's tables therefore
have lines of their own, set in its `wrangler.toml` vars and read by
`tableBudgets`: deals stop at 2,500 storage writes (`TABLE_WRITES_DAY`),
the hard stop is at 3,000 (`TABLE_WRITES_STOP_DAY`) and deals stop at
1,500 D1 rows (`TABLE_D1_ROWS_DAY`); new seats stop at 2,800 Durable
Object requests (`TABLE_REQUESTS_DAY`) and their hard stop is at 3,000
(`TABLE_REQUESTS_STOP_DAY`); a guest's share is 600
(`TABLE_REQUESTS_GUEST_DAY`), an account linked to Google's 700
(`TABLE_REQUESTS_SIGNED_IN_DAY`) and a guest address's 1,200
(`TABLE_REQUESTS_ADDRESS_DAY`), so two guests or one address count at most
2,400 in a UTC day, under the line. The bomb arena's rounds may hold
5,600 requests and 5,200,000 ms awake there (`ARENA_REQUESTS_DAY`,
`ARENA_AWAKE_MS_DAY`), its sittings outside a round may cost 1,400
requests a day (`ARENA_OUTSIDE_DAY`), its rounds may write 1,000 D1 rows
(`ARENA_D1_ROWS_DAY`), and it opens 48 rounds a day, 48 a key
(`ARENA_OPENS_DAY`, `ARENA_OPENS_KEY_DAY`): the tables' 3,000 and the
arena's 5,600 / 0.8 = 7,000, which holds the 1,400 outside rounds, are
the PoC's 10,000 (`docs/game-services.md`, "The split at switch-on"). A var set to anything but a positive
whole number stops the PoC's tables instead of lifting their budget, no
var goes above production's line, and no line sits above its stop. A var
left out would give the PoC production's lines, so
`scripts/deploy-api-poc.sh` refuses to deploy unless all thirteen it names are in
`[env.poc.vars]`. So the PoC's tables bill at most about 3,000 of the
account's 100,000 storage writes, out of production's 10,000 margin (above),
and write about 2,500 D1 rows a day at worst; open rooms can hold more
they have not billed
([#55](https://github.com/KaneNguyen03/retro-wasm-arcade/issues/55)).
Its runs and accounts are not capped this way: keep the PoC short-lived and
delete it after the demo (below), or give it its own Cloudflare account.

## The PoC environment

An isolated copy for showing friends before production: its own Worker,
its own D1 database and its own Durable Objects, reachable only from the Pages preview
`https://poc.neon-arcade-f2w.pages.dev` (`[env.poc]` in
`server/wrangler.toml`). Practice tables only. It shares nothing with
production, and nothing touches `tropicalphim.com` or its DNS (the Worker
is on `workers.dev`, the page on `pages.dev`).

For the owner, with your own Cloudflare login (the agent never uses
credentials):

```sh
# 1. Install the server's packages and sign in.
cd server && npm ci
npx wrangler login                                  # or CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID in the environment
cd ..

# 2 and 3. The rules, the migrations of the PoC's database and the PoC's
#    Worker (with its two Durable Object classes), every wrangler call with
#    --env poc. The database's id is not in the repository (docs/backend.md,
#    "Provisioning and deploy"): the script takes it from D1_DATABASE_ID_POC
#    and stops unless Cloudflare says it is the database named
#    neon-arcade-poc.
D1_DATABASE_ID_POC=<uuid> scripts/deploy-api-poc.sh  # prints https://neon-arcade-api-poc.<subdomain>.workers.dev
curl https://neon-arcade-api-poc.<subdomain>.workers.dev/v1/health    # {"ok":true}

# 3b. The bomb arena's PoC twin (neon-arcade-arena-poc: no D1, no address).
#    The PoC's lines together fit its 10,000 of the owner's split
#    (docs/game-services.md, "The split at switch-on"); an older PoC config
#    with the trial week's 15,200 must not run beside production's
#    switch-on. The first time, three deploys in this order, since each Worker binds
#    the other: the PoC platform from a commit that exports ArenaCalls and
#    does not yet bind the rooms (PR 6a's head, ed0d371), then the twin,
#    then the PoC platform that binds them (this config). After that,
#    either first.
scripts/deploy-arena.sh --poc

# 4. The PoC's page (POC_API_BASE in web/arcade_net.js is already that URL;
#    it is used only on poc.neon-arcade-f2w.pages.dev, never on the live site):
#    build, and upload to the "poc" preview branch of the Pages project.
trunk build --release
npx --prefix server wrangler pages deploy dist --project-name neon-arcade --branch poc
#    -> https://poc.neon-arcade-f2w.pages.dev
```

Then open `https://poc.neon-arcade-f2w.pages.dev`, Tiến lên, the Online
room, CREATE ROOM, SHARE LINK. The share links point at the PoC page
(`SHARE_BASE` in `[env.poc.vars]`). To take it down:
`npx wrangler delete --env poc` in `server/` and in `services/arena/` (`--config wrangler.toml`), and `npx wrangler d1 delete` with the PoC database's name.

## Production deploy

The production API is provisioned and live (`docs/backend.md`; its D1 id
is the owner's `D1_DATABASE_ID`, not in the repository, and `API_BASE` is in
`web/arcade_net.js`). Since
`API_BASE` is set, **merging this pull request unlocks the Online room on the
live site**, so the Worker with the tables must be deployed with it (before,
or right after Jenkins deploys the site); until then the Online room answers
"Something went wrong".

```sh
D1_DATABASE_ID=<uuid> scripts/deploy-api.sh
#   builds server/src/core.wasm (scripts/build-rules-wasm.sh),
#   applies migrations/0003_tables.sql and 0004_table_limits.sql to the
#   production D1 (--remote),
#   and deploys the Worker, which creates the CardTable and TableLobby
#   Durable Object classes (migration tag tables-v1)
```

The script is the only way: `server/wrangler.toml` holds a placeholder
database id, and the script is what puts the real one in.
With `DEPLOY_API=true` in Jenkins, its `Deploy API` stage runs
`scripts/deploy-api.sh` after the site on every push to `main`.

Coins stay off (`TABLE_STAKES = "off"`). Before they go on, a private
room's handover needs a rule for stakes: today a host who inherited the room
can deal hands in which the old host's held seat is staked and played by a
stand-in. To turn stakes on later: set
`TABLE_STAKES = "on"` in `[vars]` of `server/wrangler.toml`, merge, deploy the
Worker. Weekly points for online hands ("Weekly points") are on
(`TABLE_POINTS = "on"`, `migrations/0009_hand_points.sql` applied with the
others); to stop them, set it to "off", merge and deploy the Worker.
Jenkins deploys the site, then the Worker, so a change that turns them on
and changes the page with it leaves a few minutes when the page says hands
earn weekly points and the old Worker banks none; deploying the Worker by
hand first (`scripts/deploy-api.sh`) closes that gap.

## Not covered

- Real phones on real networks (tested in headless Chromium at phone sizes
  only), iOS Safari's WebSocket behaviour in the background, Zalo's and
  Messenger's in-app browsers (the share link opens the page; whether they
  keep a socket open while switching apps is untested).
- The free plan's real numbers under load (the table above is computed from
  the code, not measured on Cloudflare).
- The metered awake time is the tables' estimate (deal to end), not
  Cloudflare's billed duration; the two were not compared on Cloudflare.
  Card tables' and the lobby's duration is not metered.
- A leave still in the table's queue when its own socket's close arrives
  is dropped as a stray message: the page sends `leave` and closes at
  once, so at a busy table the seat goes offline instead of leaving, and
  a host's room waits out the 30 s clock before it is handed on. On
  `main` before the table answered closes, and after alike.
- The Durable Object request count is the tables' own, not Cloudflare's:
  whether a socket's close is billed, and how often a server-closed socket's
  close never comes back, were not seen on Cloudflare.
- Weekly points for online Poker hands: Poker earns none.
- Spectators: a player who joins during a hand waits for a seat; there is no
  watching without a seat.
- Chat on real phones: the on-screen keyboard over the panel, Vietnamese
  input methods (Telex/VNI composition) and iOS Safari's handling of a
  field over a canvas were tested only in headless Chromium.
