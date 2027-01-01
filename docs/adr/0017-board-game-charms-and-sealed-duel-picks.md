# 0017. Craft charms and duels: the rules take both picks in one step

- Status: Accepted (the rules side; no page and no table plays it yet)
- Date: 2026-12-31
- Source: the pull request that adds `Step::Duel` to `crates/street`

## Context

The owner chose a power draw and a duel for the property board game: a free
craft charm (Búa, Lưới, Đèn, Trống, Quạt) for passing Start, and a duel on
another player's plot in which both sides pick strike, guard or feint.
A duel is fair only if nobody sees the other's pick before choosing.

By [ADR 0016](0016-board-game-steps-and-chances.md) the public record of a game
is its accepted steps and the chances they used, and every page plays that
record again. Whatever a step holds, every seat reads. So a first pick that the
rules accepted as a step of its own would be public before the second was
made. The rules have no private state to keep it in, and should not get one:
one step has one author, and a refused step changes nothing.

## Decision

The rules never hold one pick without the other. A duel is one step,
`Step::Duel { mine, theirs }`, taken for the challenger, whose turn it is. Its
number is choice 6 with the two picks; `Step::number` in
`crates/street/src/rules/steps.rs` is the one place that says where they sit.
It is checked like every step (`Game::duel` says whether one is open and
against whom), and asks for chance only when the picks and the charms are the
same: one draw below 2.

Sealing is the host's work, and the server's rules module leaves it one way
in. `bg_apply`, which takes the steps that seats send, refuses every duel,
whatever the number. `bg_fight(h, mine, theirs)` fights the open duel for the
seat on turn, and only the table calls it: it keeps the challenger's pick to
itself, asks the owner, and calls it when it has both. It tells the seats that
a duel was called, never a pick. The record still holds the duel as one step
number, which a page plays again like any other.

The rules module gives no pick. The pick of a bot, and of a person who does not
answer in time, is the table's to draw from the platform's cryptographic
source. A pick derived from the game's seed would be known to anyone who
recovered the seed from the public chances, and a game with charms shows more
of each roll (a number below 1,620, not 324). The picks are in the step, so the
record plays the same game again whatever drew them. `bg_bot` answers 6 when a
bot calls a duel; the table then draws for the bot. When the owner is a
person, the table asks the owner: a bot's duel never fixes a person's pick.

A charm is drawn with the roll: in a game with charms `Step::Roll` asks for one
number below 324 × 5, the roll and the charm, and gives the charm only to a
player who passes Start. Charms are public.

Charms and duels exist only in a game dealt with them (`Game::with_charms`, bit
4 of the seats of `bg_new` and of the page's `join`). Without the bit a game,
its record and its chances are what they were.

The challenger who wins pays no rent for the stop. The one who loses pays the
rent and half of it again (`Game::duel_rent`; every rent is a multiple of
10,000, so the half is exact), and the rules pick what is sold if the cash is
short. Both charms are spent either way.

## Consequences

- A page of before this record plays on unchanged: it deals no game with
  charms, so no charm is drawn and no duel opens.
- `Game::apply` in the rules crate still takes `Step::Duel` from the seat on
  turn: one device and a replay need it. Only the server's module tells a
  seat's step from the table's, so a host other than `crates/core-wasm` must
  make the same split.
- The owner does not agree to a duel: the charm is spent when another player
  calls one. And calling is never worse on average than paying, so a player
  with a charm that does not lose calls every time. Both are the design the
  owner chose; watch them once people play.
- Charms and duels raise the rules to version 2 (`street::rules::VERSION`): a
  page and a table play together only on the same version.
- No client sends choice 6 through the plain step path. The server's module
  refuses it there; the page's `step` writes no number for it. A table that
  takes steps from seats must keep both true.
- On one device the page deals every game with charms (`join` with bit 4). Its
  `roll(n)` gives the charm `n` modulo 5 to a player who passes Start, its
  `bot()` answers 6 when a bot calls a duel, and `fight(mine, theirs, chance)`
  fights one. The page draws a bot's pick from its own random source, which a
  `?seed=` fixes, so a seeded game plays the same way again. Nobody hides a
  pick from a bot, so nothing is sealed there.
- With even picks a challenge costs the challenger half, three quarters or the
  whole of the rent on average, by the charms. A bot challenges unless its
  charm loses to the owner's. Watch the balance once people play.
- A loser of a duel does not choose what to sell, unlike a player who pays the
  plain rent.
