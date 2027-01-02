# 0019. Two-person board games run on the card tables, in the hub, and award nothing

- Status: Accepted (cờ caro, on the trial site)
- Date: 2027-01-02
- Source: the pull request that adds `crates/boards`

## Context

The owner asked for traditional board games playable online, first cờ caro
(five in a row), then others in the public domain that two people play by
turns. He turned down the property board game's rooms on the trial site: slow
to load, heavy on a phone, and a page that felt like another site. He wants to
go straight from the hub to a room, with the hub's name and account.

The options for the client were the hub's wasm, a light page under `pages/`,
and an HTML layer over the hub. The hub's wasm was 456,891 bytes gzip of its
520,000 when this was decided. On the server the options were the card tables'
Durable Object, or a game service of its own
([0013](0013-game-hub-platform-and-game-services.md)).

## Decision

**Rules.** They live once, in `crates/boards`: `no_std`, no dependencies, no
clock, no chance. A game is a number (`Game`), the seat that began and its
moves, one whole number each, which played again give the same game. Whose turn
it is comes from the rules (`Duel::turn`): a game may give one seat two turns
in a row. `VERSION` goes up with every change to a rule.

**Server.** The games run on `CardTable`, like the card tables, with its
accounts, tickets, seats, clocks, limits and daily budgets. They hold no
real-time simulation, so they need no service of their own.

**Client.** They are drawn in the hub's wasm, beside the card games. If the
first game adds more than 20 KB gzip, or the hub passes 500,000 bytes, the hub
is split by game family first, as 0013 plans.

**Nothing is awarded.** No points, no coins, no ranking. Their ids stay out of
`proto::GAME_IDS`, so the server refuses a score run for one.

**Cờ caro** is played on 15 × 15 squares. Five or more in a row win, unless the
other player's stones stand at both ends; the edge of the board blocks
nothing. A full board without such a row is a draw.

## Consequences

- The client and the server cannot disagree about a move, and the next game on
  a grid is mostly a module of `crates/boards`.
- `tools/architecture/check.js` holds the crate to no dependencies and to the
  source rules of `crates/cards`. Its tests may use `crates/rng`.
- The games share the tables' daily budgets. What one costs in requests and
  awake time must be measured on the trial site before production.
- A player can ask a chess program for moves, and nothing here stops that.
  Points or a ranking for these games would need a new record and a security
  review.
- The client links `crates/boards` to play a game again from its moves and to
  know which squares are open. The table still decides every move.
- A room is private, for two people, with no bots, and behind `TABLE_DUEL`. A
  move that is late loses, as does leaving; the table, not the rules, decides
  both. When nobody is there to win, or the table was away, nobody loses.
- Revisit when the hub's wasm reaches the line above, or when a game needs
  more than two seats, hidden information or chance.
