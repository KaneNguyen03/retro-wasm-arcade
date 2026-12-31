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
`Step::Duel { mine, theirs }`, taken for the challenger, whose turn it is: the
choice 6 with the challenger's pick in bits 6 to 11 and the owner's in bits 12
to 17. It is checked like every step (`Game::duel` says whether one is open and
against whom), and asks for chance only when the picks and the charms are the
same: one draw below 2.

Sealing is the host's work. A table keeps the challenger's pick to itself,
asks the owner, and writes the step when it has both. It tells the seats that a
duel was called, never a pick. It takes choice 6 from no client as a step. For
a bot, or a person who does not answer, it uses `bg_pick`: a number from the
seed, the count of moves and the seat, drawn apart from the game's chances, so
asking for it moves no roll and the same record still plays the same game.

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
- The rules cannot tell who chose the owner's pick. A table that passed a
  client's own choice 6 through would let the challenger choose both. The
  table adapter must build the step itself; its review starts there.
- `bg_pick` must reach no client before the step is accepted: it is the pick a
  bot is about to make.
- The picks come from SplitMix64 like the chances (ADR 0016): not a
  cryptographic generator. Nothing is awarded for this game. Revisit before
  anything is.
- With even picks a challenge costs the challenger half, three quarters or the
  whole of the rent on average, by the charms. A bot challenges unless its
  charm loses to the owner's. Watch the balance once people play.
- A loser of a duel does not choose what to sell, unlike a player who pays the
  plain rent.
