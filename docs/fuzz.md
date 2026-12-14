# The bot squad: fuzzing the card tables

Bots play thousands of Tiến lên and Poker hands against the rules the
server runs. Some play fair and some try to break the table. After every
step the run checks the invariants below. A failed check names its seed,
the hand's setup and every move, so the hand can be replayed.

| Layer | Where | Status |
| --- | --- | --- |
| Rules, as the server calls them (`crates/core-wasm`: `new_table`, both games' seat-view JSON, `tl_points`, and `arcade_core::settle::payouts`) | `crates/core-wasm/tests/fuzz.rs` | in `cargo test` |
| The `CardTable` Durable Object with many sockets, points and coins in D1 | `server/test/` through `server/test/seams.ts` | planned (PR 2) |
| Regression fixtures: each failure saved as seed plus moves, all replayed | a fixtures folder | planned (PR 3) |
| Nightly long run on GitHub Actions | `.github/workflows/` | planned (PR 4) |

## Running it

`cargo test -p core-wasm --test fuzz` plays at least 300 hands of each
game from seed 65, in a few seconds. `scripts/check.sh` runs it with the rest of
`cargo test`. Two environment variables change a run:

- `FUZZ_HANDS`: the number of hands of each game (default 300);
- `FUZZ_SEED`: where the run starts (default 65). The same seed plays the
  same hands. It also seeds the deals of the deal-fairness test.

A failed check panics with `FUZZ_SEED=<seed>, hand <n>`, the reason, the
setup and the moves. Run the same command with that seed to repeat it.
A panic inside the rules or a bot does not print the seed yet; PR 3
catches it per hand.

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
  - its own cards that make no combination;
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
- Every move is held to an oracle both ways: a legal move is accepted and
  any other is refused.
  - Tiến lên uses the independent oracle of the property tests
    (`crates/cards/tests/shared/tien_len_oracle.rs`, shared with
    `properties.rs`). It refuses: the hand is over, out of turn, cards
    not held, no combination, a first play without its card, a play that
    does not beat the table, passing the lead, and going out on 2s when
    the table forbids it.
  - Poker refuses: the hand is over, out of turn or a seat that does not
    exist, checking while owing, calling while owing nothing, and a raise
    when raising is closed (`can_raise`), at or below the current bet,
    above the stack, or below the minimum unless all in.
- A refused move leaves the table byte for byte as it was (its `Debug`).
- A replayed Tiến lên play is always refused.
- The seed and the accepted moves rebuild the same table: this is how
  the server recovers a table it lost.
- Every hand ends.
- Auto-pass (Tiến lên) follows the owner's rule. When it fires, a pass
  is the seat's only legal move. Whether it fires never depends on which
  cards the seat holds, only on how many. A seat with enough cards but
  no beating play is not passed for (`docs/cards.md`, "auto-pass"). It
  fires at least once per ten hands over a run.

**Hidden information.**
- Tiến lên: each seat's view JSON is the message the server sends
  (`seat_view_json`). It must not change when every card it may not see
  (the other hands and, with fewer than four players, the undealt cards)
  is dealt again at random into the other seats, keeping their sizes.
  This is checked for every seat after every move.
- Poker: each seat's view JSON (`core_wasm::poker::view_json`), less its
  own cards, the board and the shown cards, is the same as on a table
  dealt other cards with the same stacks and moves, while the hand runs.
  The moves are legal on both tables and both end together.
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
- the last seat left wins exactly that.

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
  `balance_after` chains, and one credit never spans two batches;
- each finished Poker hand replayed through `pk_new` and `pk_apply`, as
  Tiến lên is through `tl_new` and `tl_apply`.

PR 3 catches a panic per hand so that it still names the hand, and PR 4
prints `FUZZ_HANDS` in the failure and refuses a `FUZZ_*` value that does
not parse.
