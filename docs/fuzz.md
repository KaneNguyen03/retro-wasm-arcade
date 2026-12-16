# The bot squad: fuzzing the card tables

Bots play thousands of Tiến lên and Poker hands against the rules the
server runs. Some play fair and some try to break the table. After every
step the run checks the invariants below. A failed check names its seed,
the hand's setup and every move, so the hand can be replayed.

| Layer | Where | Status |
| --- | --- | --- |
| Rules, as the server calls them (`crates/core-wasm`: `new_table`, both games' seat-view JSON, `tl_points`, and `arcade_core::settle::payouts`) | `crates/core-wasm/tests/fuzz.rs` | in `cargo test` |
| The `CardTable` Durable Object with many sockets, points and coins in D1 | `server/test/table-fuzz.test.ts`, through `server/test/seams.ts` | in the server suite |
| Regression fixtures: each failure saved as seed plus moves, all replayed | `crates/core-wasm/tests/fixtures/`, `server/test/fixtures/fuzz/` | in `cargo test` and the server suite |
| Nightly long run on GitHub Actions | `.github/workflows/fuzz-nightly.yml` | every night, and by hand |

## Running it

`cargo test -p core-wasm --test fuzz` plays at least 300 hands of each
game from seed 65, in a few seconds. `scripts/check.sh` runs it with the rest of
`cargo test`. Two environment variables change a run:

- `FUZZ_HANDS`: the number of hands of each game (default 300);
- `FUZZ_SEED`: where the run starts (default 65). The same seed plays the
  same hands. It also seeds the deals of the deal-fairness test.

A value that is set, not empty and not a whole number stops the run,
rather than running the default. An empty value counts as unset.

A failed check panics with `FUZZ_SEED=<seed> FUZZ_HANDS=<n + 1>, hand <n>`,
the reason, the
setup and the moves, and writes the hand as a fixture (below). Each hand
runs inside `catch_unwind`, so a panic inside the rules or a bot is
reported the same way, as `panicked: <message>`. Run the same command
with that seed to repeat it. A fixture replays the recorded moves, not
the choice of them: a panic inside a bot's or the rules' choice of a
move (`bot_move`, `poker_bot`, `legal_moves`) is reported, but only
`FUZZ_SEED` repeats it.

## The players

The driver is one loop over the `cards::Game` trait. Each game adds a
small adapter that deals, picks moves and checks that game's invariants.
The players are:

- **Honest.** A random legal move. Sometimes it is the server's bot at a
  random level (`bot_move`, `poker_bot::choose`), or the Poker stand-in for
  an away player. It auto-finishes about half the times it can, and passes
  when auto-pass fires, as the server does.
- **Passive.** One seat in about three hands passes whenever it may (in
  Poker it checks or calls). This brings out cóng, and showdowns.
- **Hostile.** Before each honest move, zero to two of these:
  - playing out of turn;
  - an unknown seat (4, 6, 7, 9, 255);
  - another seat's cards;
  - a play with one card it does not hold;
  - an empty mask, the whole deck, `u64::MAX`, bit 52, or a random mask;
  - a random handful of its own cards, usually no combination;
  - a random play of its own, often one that does not beat the table;
  - passing the lead;
  - replaying an earlier accepted move;
  - in Poker: checking while owing, calling while owing nothing, raising
    to 0, 1, the current bet, one over its stack, one under the minimum,
    `u32::MAX` or a random amount, and raising the minimum or all in when
    raising is closed;
  - after the hand ends, one more move.

Tables run one to four hands. In Tiến lên the next starter is the last
winner, and seats and rule bits are random (every `Rules::bits` value
below 96, every seated mask). In Poker, two to six seats, the next
hand's stacks are the last hand's, the button moves on with
`next_button`, and some stacks are smaller than the blinds.

## The invariants

**Cards.**
- Tiến lên: the seed's deal is the 52 cards, 13 a seat.
- Tiến lên: what each seat held during the hand is exactly what the seed
  dealt it.
- No card is in two places.
- Tiến lên: the hands plus the cards played are 13 times the number of
  players.
- Tiến lên: a hand shrinks only by the cards its seat played; the other
  hands do not change.
- Tiến lên: the play on the table is the last play in the history, and
  makes the combination the table says.
- Poker: two hole cards per seat dealt in and none for a seat with no
  chips; the hole cards never change.
- Poker: the board has 0, 3, 4 or 5 cards by street, and it only grows.

**Turns.**
- While the hand runs, exactly one seat may act, and it is still in the
  hand (in Poker, not folded, with chips). After the end, none.
- `check` and `apply` agree on every move.
- Every move is held to an oracle both ways: a legal move is accepted and
  any other is refused.
  - Tiến lên uses the independent oracle of the property tests
    (`crates/cards/tests/shared/tien_len_oracle.rs`, shared with
    `properties.rs`); it reads the table's play from its cards, not from
    the engine's combo. It refuses: the hand is over, out of turn, cards
    not held, no combination, a first play without its card, a play that
    does not beat the table, passing the lead, and going out on 2s when
    the table forbids it.
  - Poker refuses: the hand is over, out of turn or a seat that does not
    exist, checking while owing, calling while owing nothing, and a raise
    when raising is closed (`can_raise`), at or below the current bet,
    above the stack, or below the minimum unless all in. This restates
    the engine's own `can_raise` and `min_raise`, which
    `crates/cards/tests/poker_cases.rs` pins.
- A refused move leaves the table byte for byte as it was (its `Debug`).
- A replayed Tiến lên play is always refused.
- The seed and the accepted moves rebuild the same table: this is how
  the server recovers a table it lost.
- Every hand ends.
- Auto-pass (Tiến lên) follows the owner's rule. When it fires, a pass
  is the seat's only legal move. Whether it fires never depends on which
  cards the seat holds, only on how many. A seat with enough cards but
  no beating play is not passed for (`docs/cards.md`, "auto-pass"). On a
  run of 300 hands or more it fires at least once per ten hands (seed 65:
  166 times in 300 hands).

**Hidden information.**
- Tiến lên: each seat's view JSON is the message the server sends
  (`seat_view_json`). It must not change when every card it may not see
  (the other hands and, with fewer than four players, the undealt cards)
  is dealt again at random into the other seats, keeping their sizes.
  This is checked for every seat after every move.
- Poker: each seat's view JSON (`core_wasm::poker::view_json`), less its
  own cards, the board and the shown cards, is the same as on a table
  dealt other cards with the same stacks and moves. Once the hand is
  over, the stacks, the settlement and what they give (`toCall`,
  `maxRaise`) are left out too. The moves are legal on both tables and
  both end together.
- Poker: a seat sees its own hole cards and the table's board. It sees
  the other hole cards only at a showdown with two or more players left,
  and then only those of the players who did not fold.

**Points** (`arcade_core::hand_points`, through `tl_points` replayed on
the server interface). Random masks are used for human, acted, left and
present, with "acted" limited to seats that really moved. A seat earns
nothing if any of these is true:
- it is a bot;
- it left during the hand;
- it made no move of its own;
- the hand was won at the deal, and the seat is not the winner present
  at the table.

**Coins** (`arcade_core::settle::payouts` on every finished hand's units).
Random stakes, caps per pair and caps per winner are used:
- what comes back from escrow equals what was held;
- nobody gets back less than zero;
- no flow is negative;
- with full stakes and no caps, each player gets exactly its units times
  the table's unit.

**Settlement.** Zero-sum over the seats. In Poker it equals the change in
stacks, and the chips at the table, stacks plus contributions, never
change. Poker pots, from the contributions alone, where a seat's risk is
the smaller of its contribution and the largest other one (uncalled chips
come back):
- a seat that folded loses exactly its risk;
- a live seat loses at most its risk, and wins at most the sum, over the
  other seats, of the smaller of their contribution and its own;
- the last seat left, and a seat whose hand is strictly the best at a
  showdown (`poker::rank`), win exactly that.

**Replay on the server interface.** Each finished hand is played again
through the functions the server calls: Tiến lên through `tl_new` and
`tl_apply`, Poker through `pk_new` and `pk_apply`. Every move is
accepted, and Poker's last move says the hand is over.

**Deal fairness.** A first hand of four players under the online rules
is won at the deal ("tới trắng") in about 1 in 22 deals.

The test deals 50,000 first hands and requires a rate between 3.9% and
5.2%, and every kind of outright win to come up (the rarest about 115
times). That band is more than six standard deviations on each side, so
the test does not fail by chance, whatever the seed.

Over 2,000,000 deals through `new_table`, measured once with a
throwaway loop from `Rng::new(12345)` (not checked in):

| Rules | Won at the deal |
| --- | --- |
| online defaults (`Rules::default()`, bits `0b10111`, one-colour on) | 4.53% |
| without the one-colour win | 4.22% |

With one-colour on, per 2,000,000 deals:

| Win | Deals |
| --- | --- |
| six pairs | 33,560 |
| four 2s | 21,055 |
| four 3s | 19,919 |
| one colour | 6,449 |
| five pairs | 4,985 |
| dragon | 4,695 |

Two outright wins in five live hands happen about 1.9% of the time at
4.53%. That is unusual but within chance.

## The server half

`server/test/table-fuzz.test.ts` drives the real `CardTable` through the
Worker, as a page does: accounts, joins and resumes over HTTP, moves over
WebSockets. It uses only the seams of `server/test/seams.ts` (`legalMoves` and
`drawSeeds` are added there for it). Each table
is a private room in the "standard" room, with two to four people
(most of them old enough, with coins, to stake). It has seeded deals
(`seeds`), bot moves at once (`timers`), and a clock held at the start of a
10-second socket window. The default run is every fixture in
`server/test/fixtures/fuzz/` (today two Tiến lên tables: seed 5, two
hands, and seed 49758216521, four hands) and one Poker table (seed 3,
two hands), plus the deal test: about 11 seconds. A run also notes what
it reached:
- `idle_auto_finish_present`: the idle seat went out by auto-finish
  while present, seen on the wire as `last.auto` with the seat not
  `away`;
- `banked`: a Tiến lên hand banked points;
- `two_stakes`: a hand held two or more stakes;
- `sat_again_start`: a room left with one at the table went back to the
  waiting room after a hand, someone sat down again there, and the host's
  START dealt the next hand.

A fixture can require any of these.

The players:
- **Honest.** A random legal move from the table's own list (Tiến lên),
  or fold, check or call, or a raise (Poker).
- **Idle.** In some tables, one person never plays or passes. It keeps
  auto-finish on, and on each of its turns it sends a reaction, which
  keeps it "present", before stand-ins play for it after the turn timer.
  It must earn nothing (item 67, below).
- **Hostile.** Before about every other move, one of these:
  - from another seated person, a move out of turn: one of the seat to
    move's own legal moves, naming that seat (`not_your_turn`);
  - from the seat to move, at the current `ply`:
    - a legal move with a stale or future `ply` (`stale`);
    - a card it does not hold (`not_in_hand`), or in Poker an amount out
      of range (`bad_input`, `bad_raise` or `raise_not_open`);
    - one of 14 malformed messages, each with its own answer
      (`error:bad_message`, `error:unknown_message`, `stale` or
      `bad_input`);
    - a second tab that sends a random legal move at the `ply` the first
      socket just played at (`stale`, or `not_playing` if that play ended
      the hand);
    - two moves at one `ply` on one socket (the same);
  - a message over `SOCKET_LIMITS.maxBytes`, or a binary one: the socket
    closes with `CLOSE_TOO_LARGE`, then a resume;
  - a second join by room code (200);
  - a dropped socket, then a resume;
  - leaving mid-hand;
  - a reaction, from the idle player when there is one (a `react` frame,
    or `too_soon`).

After each hostile message: one seat per person, and a refused message
changed no move and got exactly the answer it should.

After each hand:
- **Wire.** No frame any socket received holds a deal's seed, a `"seed"`
  or `"deck"` key, or (while the hand runs) `"hands"`.
- **Wire, Tiến lên.** No frame of any kind a socket received while the
  hand ran holds another seat's hand at any point of that hand, as a
  number of 2^20 or more. A hand that equals a public play (a seat going
  out) is not secret. The results, which show every hand left, are not
  checked for this.
- **Wire, Poker.** A state frame sent while the hand runs shows only the
  seat's own hole cards and no shown cards, and a board of 0, 3, 4 or 5
  cards by street, all from the final board.
- **Points, worked out apart from the table.** The fuzz records the moves
  each person's own socket made that the table accepted. It replays the
  stored moves through `Hand` (the server's rules) and asks `Hand.points`
  what each seat earns, from those own moves, the seats that left and
  who was present. The table's `earned` must equal that.
- **Points, in D1** (read through `banked()`). The hand's `hand_points`
  rows are exactly the seats that should earn: banked whole, once. Each
  row's `earned` is what they should earn. Its `points` are what the
  player is told and equal `min(earned, max(0, DAILY_POINTS - day points
  before this bank))`. Each account's `total` and its `weekly` rows equal
  the sum of its `hand_points`.
- **Coins, in D1** (`TABLE_STAKES` on in the test environment only):
  - every account's `coin_ledger` chains (`balance_after` is the last
    balance plus `amount`, never below zero) to its balance;
  - the coins of the table's people sum to what they started with;
  - each staked seat's result coins are its balance's change;
  - a hand with stakes settles once, with a zero mint guard.
- **Units.** Zero-sum.
- **Sockets.** Every socket that no hostile step closed is still open.

**Deals.** A spy on `crypto.getRandomValues` sees the table draw the
seed it deals with. A `seed` sent in a join or start body is ignored. Then
50,000 seeds drawn through the table's own `makeSeed` are dealt through
`Hand`, the class `CardTable` deals with. Their outright-win rate must
lie between 3.9% and 5.2% (the band above; real random draws, so it is
never seeded).

The turn timer runs (stand-ins move for the idle seat after it), but its
lengths are checked by `server/test/table-timeouts.test.ts`, not here.
Side pots and split pots are bounded by the pot checks of the Rust half,
but their shares are not pinned.

### Found and fixed: item 67 (#154)

At seed 5, hand 2, the idle player, with auto-finish left on, joined
again by room code. The new socket reset its timeouts, so the seat
counted as present. When the server's auto-finish then played its last
cards, the seat was marked `acted`: it finished 1st and banked 24 points
without one move of its own. A reaction resets timeouts too.

The owner's rule is that only a seat whose person made a move of their
own earns. #154 fixed it: an auto-finish never counts as one's own move.
The fuzz now keeps the case as its first fixture,
`server/test/fixtures/fuzz/item-67.json`. At seed 5 the idle seat reacts
on each of its turns, so it is "present", and goes out 1st by auto-finish
in both hands: the fixture requires `idle_auto_finish_present`. It earns
0. Restoring the old line in `table.ts` (`acted || present`) makes the
run fail. `crates/core-wasm/tests/fixtures/tien_len-item-67.txt` keeps
the original hand of the report, which still replays cleanly through the
rules. It does not catch the item-67 bug, which was in the table's
points, not in the rules: the server fixture does.

### Found, and the table was right: back to the waiting room

The nightly run 49758216515 failed at table seed 49758216521 with "hand
4 is dealt, unless fewer than two people are left". The check was wrong,
not the table:

1. Four people sat. One left in hand 1.
2. The idle player made no move of its own in hands 1 and 2. It reacted
   and pressed PLAY AGAIN, which do not count, so its seat was given up
   after hand 2 (the own-move rule, item 67). Its socket stayed open.
3. The other guest left in hand 3. The driver lets a player leave while
   three sockets are open, and the idle player's was one of them.
4. On the results the host's `again` came first. The host was alone at
   the table, so the room went back to the waiting room: a private room
   never deals to one (`docs/online-tables.md`, "Host bot controls").
5. The idle player's `again` came next. On the page that is SIT DOWN, and
   it sat down again. Two people were now in a waiting room, which deals
   at its host's START or after 3 minutes, not by itself.

The fuzz looked at the table only after step 5. It saw two people and no
hand 4, and failed. It now checks step 4 on the wire, checks that it is
the idle player who sat down, and plays on from step 5 ("Between hands",
below).
`server/test/fixtures/fuzz/sat-again-start.json` keeps the table and
requires `sat_again_start`. `server/test/host-bots.test.ts` plays the
same steps by hand ("a player whose seat was given up sits down again
beside a host left alone").

The fixture that run printed said `"hands":3`. That replays three hands
and stops before the step that failed, so it passed. A failure between
two hands now records `hands` as one more than `hand`.

## Fixtures: a failure kept as a test

**Rust.** A failed hand writes
`crates/core-wasm/tests/fixtures/new/<game>-<FUZZ_SEED>-<hand>.txt`. That
folder is git-ignored. The file is plain lines of `key value`:

```text
game tien_len
why FUZZ_SEED=65, hand 0: panicked: boom at play 30
checks 7394081598114061675
seed 5510476169869607759
starter -1
seated 7
rules 45
moves 2:1! 0:128! 1:262144! 2:36864 1:pass! 255:4294967296
```

- Poker has `stacks`, `button` and `blind` in place of `starter`,
  `seated` and `rules`.
- Each move is `seat:move`, every one the hand tried, accepted or not.
  Tiến lên moves are a card mask or `pass`. Poker moves are `fold`,
  `check`, `call` or a raise-to amount.
- A trailing `!` marks an honest move. Its refusal fails the replay as it
  failed the run.
- `checks` seeds the random inputs of the checks (reshuffles, point
  masks, stakes and caps). Each hand draws them from a generator of their
  own, apart from the one that picks the moves, so a replay draws exactly
  what the run drew.
- `every_fixture_replays_with_every_invariant` replays every `.txt` in
  `crates/core-wasm/tests/fixtures/` with the same checks:
  - each move is held to the oracle;
  - one seat is to act before each move while the hand runs;
  - the state is checked after each move;
  - a hand running past 2,000 moves fails;
  - the end checks run if the hand ends.

  A fixture of a failure in the middle of a hand passes once the bug is
  fixed, as long as its moves keep every invariant (one seat is to act
  after its last move too). A file without a `moves` line is refused.
- The replay does not re-run the choice of the honest moves (the bots,
  `legal_moves`): a failure there is repeated with `FUZZ_SEED`.

**Server.** The worker cannot write files. A failure prints `seed <n>,
hand <n>, setup {...}` and a line `fixture {...}`, a JSON fixture:

```json
{"game":"tien_len","seed":5,"hands":2,"hand":2,"deal":"8567271658094592","moves":[[3,6],[1,844424930131968],[2,-1]],"reaches":["idle_auto_finish_present"],"why":"..."}
```

- `moves` are `[seat, move]` as the table stores them: a card mask or -1
  for a pass; Poker -1 fold, -2 check, -3 call, or a raise-to amount.
- The test runs the fuzz again from `seed` for `hands` hands. It requires
  every flag in `reaches`, and requires hand `hand` to be dealt `deal`
  and played as `moves`. A fixture with neither `moves` nor `reaches`
  is refused, and so is an empty folder.
- A failure between two hands (the next deal) records `hands` as one more
  than `hand`, so the replay reaches that step.
- A failure in the middle of a hand records `"partial": true`. Its moves
  then only have to begin the replayed hand, since after the fix the hand
  plays on to its end.
- A change to the driver, or a fix that changes a move recorded before
  the failure, fails the fixture. Record it again from the new run (the
  `fixture` line of a deliberate failure, or the hand's moves), after
  checking that the case it keeps is still reached.

**Turning a failure into a fixture:**
1. Rust: move the file from `tests/fixtures/new/` up one level to
   `crates/core-wasm/tests/fixtures/`, give it a name that says what it
   keeps, and edit `why`.
2. Server: save the `fixture` line as
   `server/test/fixtures/fuzz/<name>.json`, add the `reaches` flags that
   prove the case, and edit `why`.
3. The replay fails until the bug is fixed. Commit the fixture with the
   fix, or before it as a failing test if the fix waits.

A failure from the nightly run comes the same way, from its artifact: the
Rust files are in `rust-fixtures/`, the server's lines in
`server-fixtures.jsonl`.

## The nightly run

`.github/workflows/fuzz-nightly.yml` runs both halves with far more hands,
every night at 19:17 UTC (02:17 in Vietnam). It can also be started by
hand: Actions > Nightly fuzz > Run workflow, or `gh workflow run
fuzz-nightly.yml`, from `main`. A workflow must be on the default branch
before it can be started.

**Seed and sizes.** `FUZZ_SEED` is the run's id unless a seed is given, so
each night plays different hands. A step checks every value as a whole
number and prints it:
- `FUZZ_HANDS`: 20,000 Rust hands of each game;
- `FUZZ_TABLES`: 60 server tables;
- `FUZZ_TABLE_HANDS`: 4 hands at each table.

Server table `i` plays seed `FUZZ_SEED + i`, as Poker when `i % 3 == 2`
and as Tiến lên otherwise. The server reads these values through the
test bindings in `server/vitest.config.ts`. Unset, the server suite runs
no nightly tables. Set but not a whole number, the test file fails at
load.

**Steps:**
1. The Rust fuzz (`cargo test -p core-wasm --test fuzz`).
2. The server's packages and the rules wasm.
3. The server fuzz (`vitest run test/table-fuzz.test.ts`). It runs even
   if the Rust fuzz failed, but not after a bad input.

Each fuzz step has its own limit inside the job's 50 minutes: 12 for the
Rust fuzz, 8 for the server's packages and rules, 22 for the server fuzz.
A step that runs out fails rather than being cancelled, so the failures
are still collected. The server prints each table's `fixture` line the
moment that table fails, not only in the summary at the end.

**On a failure, or a cancelled run,** the artifact `fuzz-failures` (kept
14 days) holds:
- `rust-fixtures/`: the files the Rust half wrote;
- `server-fixtures.jsonl`: the server's `fixture` lines, one per line;
- `server.log`: the server output;
- `run.txt`: the seed and sizes.

Turn each failure into a fixture as above. To repeat a Rust failure, use
the seed and `FUZZ_HANDS` its message names.

**What it is allowed to do.**
- Triggers: `schedule` and `workflow_dispatch` only.
- Its token may only read the repository (`contents: read`), and the
  checkout keeps no credentials.
- It uses no secrets.
- Its inputs reach scripts only through `env` and are checked as whole
  numbers.
- Every action is pinned to a commit, as in the PR check.
- It stops after 50 minutes.
- It writes only:
  - its artifact;
  - its own cargo cache (`fuzz-cargo-*`, apart from the PR check's);
  - `actions/setup-node`'s npm download cache, which is saved under
    `main` and keyed by `server/package-lock.json`.

  It never deploys, publishes, comments or pushes.

**Who checks it.** Nobody is paged: GitHub emails a failed scheduled run
only to the account that last changed its cron line. Look each morning
with `gh run list -w fuzz-nightly.yml`, or in the Actions tab. A failed
night's artifact holds what to keep as fixtures.

**Minutes.** About 15 minutes a night:
- about 5 minutes of setup;
- about 2 minutes for the Rust fuzz at 20,000 hands of each game;
- about 4 minutes for 60 tables of 4 hands.

Standard GitHub-hosted runners are free for a public repository, so it
costs nothing.

**For more than two hands at a table,** the server fuzz:
- drops the table's pending alarm before each skew of the clock;
- moves the table on with `alarmNow` where it waits for the turn timer or
  the results. This narrows the window for a real alarm to race the test
  on a slow runner, but does not close it: the next event may still set
  an alarm 500 ms out;
- uses `drop()` from `connection-helpers.ts` for a dropped socket;
- closes each table at its end: its sockets, then its alarm. A finished
  table, whose clock is held, then stops spinning its safety-net alarm
  while the run goes on.

**Between hands.** Every open socket sends `again`. The idle player's
does too, also after its seat was given up: on the page that is SIT DOWN.
Then one of three things happens:
- Two or more are at the table (people and bots) when the results end:
  hand n+1 is dealt at once.
- One is left (leavers, an idle seat given up): the room goes back to the
  waiting room. If nobody sits down there, the table ends its run: the
  fuzz requires `waiting` with fewer than two people. That is the only
  way "hand n+1 is dealt" may be false.
- Someone sits down again in that waiting room: the room waits for its
  host, like any waiting room. The fuzz then checks three things:
  - the first `waiting` state the table sent after the results shows
    fewer than two at the table;
  - the only person beside the host is the idle player, whose seat was
    given up. An honest player never loses a seat, so never sits again;
  - the host sends `start`, and hand n+1 is dealt (`sat_again_start`).
