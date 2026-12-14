# The bot squad: fuzzing the card tables

Bots play thousands of Tiến lên and Poker hands against the rules the
server runs. Some play fair and some try to break the table. After every
step the run checks the invariants below. A failure names its seed, the
hand's setup and every move, so the hand can be replayed.

| Layer | Where | Status |
| --- | --- | --- |
| Rules, as the server calls them (`crates/core-wasm`: `new_table`, the seat-view JSON, `tl_points`, and `arcade_core::settle::payouts`) | `crates/core-wasm/tests/fuzz.rs` | in `cargo test` |
| The `CardTable` Durable Object with many sockets, points and coins in D1 | `server/test/` through `server/test/seams.ts` | planned (PR 2) |
| Regression fixtures: each failure saved as seed plus moves, all replayed | a fixtures folder | planned (PR 3) |
| Nightly long run on GitHub Actions | `.github/workflows/` | planned (PR 4) |

## Running it

`cargo test -p core-wasm --test fuzz` plays 300 hands of each game from
seed 65, in a few seconds. `scripts/check.sh` runs it with the rest of
`cargo test`. Two environment variables change a run:

- `FUZZ_HANDS`: the number of hands of each game (default 300);
- `FUZZ_SEED`: where the run starts (default 65). The same seed plays the
  same hands.

A failure panics with `FUZZ_SEED=<seed>, hand <n>`, the reason, the
setup and the moves. Run the same command with that seed to repeat it.

## The players

The driver is one loop over the `cards::Game` trait. Each game adds a
small adapter that deals, picks moves and checks that game's invariants.
The players are:

- **Honest.** A random legal move. Sometimes it is the server's bot at a
  random level (`bot_move`, `poker_bot::choose`), or the Poker stand-in for
  an away player. It auto-finishes when it can and passes when auto-pass
  fires, as the server does.
- **Passive.** One seat in about three hands passes whenever it may (in
  Poker it checks or calls). This brings out cóng, and showdowns.
- **Hostile.** Before each honest move, zero to two of these:
  - playing out of turn;
  - an unknown seat (4, 6, 7, 9, 255);
  - another seat's cards;
  - a play with one card it does not hold;
  - an empty mask, the whole deck, `u64::MAX`, bit 52, or a random mask;
  - its own cards that make no combination;
  - its own play when it does not beat the table;
  - passing the lead;
  - replaying an earlier accepted move;
  - in Poker: checking while owing, calling while owing nothing, and
    raising to 0, 1, the current bet, one over its stack, one under the
    minimum, `u32::MAX` or a random amount.

Tables run one to four hands. In Tiến lên the next starter is the last
winner, and seats and rule bits are random (every `Rules::bits` value
below 96, every seated mask). In Poker, two to six seats, the next
hand's stacks are the last hand's, the button moves on with
`next_button`, and some stacks are smaller than the blinds.

## The invariants

**Cards.**
- The seed's deal is the 52 cards, 13 a seat.
- What each seat held during the hand is exactly what the seed dealt it.
- No card is in two places.
- The hands plus the cards played are 13 times the number of players.
- A hand shrinks only by the cards its seat played; the other hands do
  not change.
- The play on the table is the last play in the history, and makes the
  combination the table says.
- Poker: two hole cards per seat dealt in and none for a seat with no
  chips; the hole cards never change.
- Poker: the board has 0, 3, 4 or 5 cards by street, and it only grows.

**Turns.**
- While the hand runs, exactly one seat may act, and it is still in the
  hand (in Poker, not folded, with chips). After the end, none.
- `check` and `apply` agree on every move.
- A move it must refuse is refused: out of turn, a seat that does not
  exist, cards not held, no combination, passing the lead, a check that
  owes, a raise out of range.
- A refused move leaves the table byte for byte as it was (its `Debug`).
- A replayed play is always refused.
- The seed and the accepted moves rebuild the same table: this is how
  the server recovers a table it lost.
- Every hand ends.
- Auto-pass (Tiến lên) follows the owner's rule. When it fires, a pass
  is the seat's only legal move. Whether it fires never depends on which
  cards the seat holds, only on how many. A seat with enough cards but
  no beating play is not passed for (`docs/cards.md`, "auto-pass").

**Hidden information.**
- Each seat's view JSON is the message the server sends
  (`seat_view_json`). It must not change when all the hands it may not
  see are dealt again at random among the other seats, keeping their
  sizes. This is checked for every seat after every move.
- Poker: a seat sees its own hole cards. It sees the other hole cards
  only at a showdown with two or more players left, and then only those
  of the players who did not fold.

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
change.

**Deal fairness.** A first hand of four players under the online rules
is won at the deal ("tới trắng") in about 1 in 22 deals.

The test deals 50,000 first hands and requires a rate between 3.9% and
5.2%. That band is more than six standard deviations on each side, so
the test does not fail by chance, whatever the seed.

Over 2,000,000 seeded deals:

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

## Planned in PR 2

The server half will check what the rules cannot:
- that a socket acts only for its own seat;
- the `ply` guard against replays, malformed and oversized messages,
  double joins, leaving mid-hand, reconnecting with an old seat, and two
  sockets racing for one seat;
- the turn timer;
- that no message holds the seed or the deck;
- that deals come from `crypto.getRandomValues` and never from a caller's
  seed, with the outright-win rate measured on those deals;
- points against D1 (`hand_points`, the weekly total equal to the sum of
  its credits);
- coins with `TABLE_STAKES` on in tests only: the table sums to zero,
  `balance_after` chains, and one credit never spans two batches.
