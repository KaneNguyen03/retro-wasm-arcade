# 0016. The board game online: checked steps, public chances

- Status: Accepted, amended 2026-12-31 (private rooms, switched off)
- Date: 2026-12-31
- Source: the pull request that adds `crates/street-page` and `crates/core-wasm/src/board.rs`

## Context

The owner wants the property board game playable with friends. Its rules,
`crates/street`, already have no clock and no source of chance, but they were
written for one device whose players share a screen. Its C interface lived in
the same crate, so the server could not link the rules without exporting the
page's functions too. Two things that are fine on one device are not fine
between people who do not see each other:

- A roll was one number for the dice, the card and the luck of a contest. Who
  sees the roll knows how a contest will end before choosing an opponent.
- An invited player who is short of cash picks what to sell, and the pick is
  sent with the host's own decision. Online, the host could pick for them.

## Decision

`crates/street` holds the rules only, `no_std`. `crates/street-page` is the
pages' interface over it. `crates/core-wasm` links the rules and exports them
to the server as `bg_*`, one handle per game.

A host takes a step only through `Game::apply` (`src/rules/steps.rs`). A step
is one whole number below 2^50, so a table can store and send it like a card
mask. `apply` checks the seat, the choice, the aim of a card and the squares
sold. Only then does it ask for chance, at most once: the dice and the card for
a roll, or the luck of a contest when its opponent is named. A refused step
changes nothing and draws nothing. After 2,000 steps (`STEP_CAP`) the game ends
with the turn in play, for whoever is worth most, cash and what was spent on
their squares together; if two are worth the same, the later of them in the order
of play. It is a safety net, so that players
who never buy cannot keep a table and its record growing. It holds for steps
taken through `apply` only.

The seed stays in the table. The order of play is drawn from it too. The public
record is the seats, that order, the accepted steps and the chances used so
far. A host asks for the chances after those it has already sent. A page plays
the record again with `join` and `replay`.

The bill of an invited player online is settled by the rules' own pick, because
one step has one author. On one device the player still picks.

The names and figures of the game (its mode) are no part of the rules or of
this record.

**Amended 2026-12-31: private rooms.** Rooms run on the shared card table
([0002](0002-server-authoritative-tables-on-durable-objects.md)) through
`server/src/tables/rules_board.ts`, behind `TABLE_BOARD`, on for the
PoC only since the room's page exists (2027-01-01). A room has two or three people and
bots the host adds. By the owner's decision a game still open after 20 minutes
ends for whoever is worth most, by the rule and the tie rule of the step cap.

- **One version of the rules.** `street::rules::VERSION` goes up with any change
  to what a step, a chance or a square does; a test holds it to a fingerprint of
  twelve games. The join answer names it, and a page with another refuses to
  play. A game remembers the build it was dealt under (the interface version and
  the rules' version) and ends, unplayed, when the server's is another.
- **The record is sent once.** Each connection gets the steps and chances it has
  not had, with the index of the first. A new connection gets them all.
- **It uses the line of awake time built for Lantern Quays** (removed since), 20 minutes held at the deal and
  the unused part given back. It awards nothing.

## Consequences

- The page's game on one device does not change.
- A test plays whole games through the server's interface and again through the
  page's, and compares the players and squares at the end.
- The seed feeds SplitMix64 (`crates/rng`), as for every table. It is not a
  cryptographic generator: a player who recovered its state from the public
  chances would know the next rolls. No points or coins hang on this game.
  Revisit before anything does.
- A win by worth is a fifth kind of win (`Win::Worth`). A page needs words for it
  before it plays online games.
- A change to the rules, to a step's number or to what a chance means breaks
  games in play and older pages. The table must then drain or refuse them.
- Revisit the invited player's pick if players miss it: it needs a second
  author within a turn.
