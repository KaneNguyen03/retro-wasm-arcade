# Card games

The card games share one rules engine, the crate `crates/cards` (no
drawing, no dependencies, `no_std` with `alloc`), so that the browser game
and the server behind the online tables run exactly the same rules.
On it: **Tiến lên**, **Poker**, **Xếp bài** (Solitaire) and **Xì dách** (done),
then planned **Phỏm** and **Mậu binh**.

Card games here are for fun. Offline, against bots, they are practice:
the arcade score is the only reward and no coins are won or lost. At
online tables (not built yet) players will stake free in-game coins; the
rules never see coins, only whole *units* of the table's stake (see
"Settlement"). No chips, no casino look.

## The crate

| Module | What it holds |
| --- | --- |
| `card` | `Card` (0 to 51, `rank * 4 + suit`), `Rank`, `Suit`, `CardSet` (a 52-bit set), `shuffled_deck` and `deal` from a seed |
| `rng` | `Rng`, SplitMix64: the same seed gives the same deal and the same bot choices on every platform. It is the crate `crates/rng`, re-exported: the bomb arena draws from it too |
| `game` | the `Game` trait every game implements, and `Settlement` |
| `tien_len` | `Table` (one hand of Tiến lên), `classify`, `beats`, `is_chop`, `penalty`, `leftover`, `instant_win`, `plays` |
| `bot` | `choose(table, seat, level, rng)` for `Level::Easy`, `Normal`, `Hard` |
| `solitaire` | `Table` (one game of Klondike patience), `Move` and its byte, `replay`; see "Solitaire (Xếp bài)" |
| `xi_dach` | `Table` (a run of ten hands of Xì dách against the dealer bot), `value`, `kind`, `settle`, `dealer_hits`, `Move` and its byte, `replay`; see "Xì dách" |

Card numbers follow Tiến lên order (3 lowest ... A, 2 highest; ♠ < ♣ < ♦
< ♥), so comparing numbers compares cards there. Other games use
`Rank::face` (an ace is 1, as in Phỏm) or `Rank::ace_high` (poker order,
for Mậu binh).

**The `Game` trait** (`crates/cards/src/game.rs`): `seats`, `may_act(seat)`
(one seat at a time in Tiến lên and Phỏm; every seat at once in Mậu binh,
where each arranges their own thirteen cards), `legal_moves`, `check`
(refuse with a reason), `apply` (refused moves change nothing), `is_over`,
`hand(seat)` (what a server shows that seat alone) and `settlement`. Move,
refusal and outcome are associated types, since a move is a play or pass
in Tiến lên, a draw, a meld or a discard in Phỏm, and an arrangement in
Mậu binh.

**Settlement.** A finished hand gives every seat a whole number of units,
positive or negative, summing to zero (`Settlement::is_balanced`, checked
on every hand of the property tests). A server multiplies by the table's
stake. A solo game has no settlement.

Run `cargo test` at the root (the workspace's default members include the
crate) and `cargo run --release -p cards --example arena 2000` for the
bots' strength. Honest and hostile bots play whole hands of both games
against the rules the server runs, with the invariants in `docs/fuzz.md`.

## Tiến lên: the rules chosen

Southern rules (Tiến lên miền Nam), four players, the variants below.

**Cards and deal.** 52 cards, 13 each, dealt one at a time round the table
from a seeded shuffle. Ranks from low to high: 3 4 5 6 7 8 9 10 J Q K A 2.
Suits from low to high: ♠ spades (bích), ♣ clubs (chuồn), ♦ diamonds (rô),
♥ hearts (cơ). The 3♠ is the lowest card and the 2♥ the highest.

**Combinations.**

| Kind | Vietnamese | What |
| --- | --- | --- |
| Single | lẻ | one card |
| Pair | đôi | two of a rank |
| Triple | sám cô | three of a rank |
| Four of a kind | tứ quý | four of a rank |
| Straight | sảnh | three or more consecutive ranks, any suits; never a 2; no wrapping (A 2 3 is not a straight) |
| Consecutive pairs | đôi thông | three or more pairs of consecutive ranks; never 2s |

**Beating.** A play beats the one on the table when it is the same kind
*and* the same length and its highest card is higher (rank, then suit). So
a pair with the ♥ beats the pair of the same rank with the ♦, a 5-card
straight only beats a 5-card straight, and triples and fours of a kind
compare by rank.

**Chops (chặt).** Besides that, bombs (four of a kind, and runs of three or
more pairs) beat 2s and each other:

| On the table | Also beaten by |
| --- | --- |
| a single 2 | three or more consecutive pairs; four of a kind |
| a pair of 2s | four or more consecutive pairs; four of a kind |
| three consecutive pairs | four of a kind; four or more consecutive pairs |
| four of a kind | four or more consecutive pairs (and a higher four of a kind) |
| n consecutive pairs, n ≥ 4 | more than n consecutive pairs (and a higher run of n) |
| three 2s | nothing |

A chop is a bomb played on 2s, or on a bomb that was itself chopping
("chặt chồng": chops can follow chops in the same round). A higher bomb on a
bomb that was *led* (not chopping) beats it as an ordinary play: no "CHOP!",
no chop points, no settlement (unit test
`a_higher_bomb_on_a_led_bomb_is_not_a_chop`). Bombs chop only in turn, like any play: there is
no playing out of turn.

**Turns.** Play goes round the table (seat 0, 1, 2, 3; in the arcade from
you to the right, the top and the left, counter-clockwise as in Vietnam).
On your turn you play something that beats the table, or pass. **A player
who passes is out of the round** until it ends, even if they could chop
later. The round ends when play comes back to the player who made the last
play (everyone else passed, or is out): that player clears the table and
leads anything. If they went out with that play, the lead goes to the next
player still holding cards. You cannot pass when you lead. A player who
holds fewer cards than any play that could beat the table's passes by
themselves ("auto-pass", below).

**Who starts.** In the first hand of a game, the holder of the lowest card
(the 3♠) leads, and the first play must include that card (a single 3♠, a
pair or straight with it, ...). In later hands the winner of the previous
hand leads anything. (The arcade plays one hand per run, so every run is a
first hand.)

**Winning order.** Players leave the hand as they run out of cards; the
order is the ranking: 1st (nhất), 2nd (nhì), 3rd (ba), last (bét). The hand
is over when one player is left. Going out with a 2 or a bomb is allowed.

**Outright wins (tới trắng)**, checked at the deal, best first:

1. dragon (sảnh rồng): one card of every rank from 3 to A;
2. all four 2s (tứ quý heo);
3. five pairs of consecutive ranks, no 2s (5 đôi thông);
4. one colour (đồng màu, a host option, on by default): at least 12 of the
   13 cards red (♦ ♥), or at least 12 black (♠ ♣); stated this way it is
   unambiguous (13 of one colour is the same win);
5. six pairs of any ranks, a four of a kind counting as two (6 đôi);
6. four 3s (tứ quý 3), in the first hand of a game only.

The first five keep their order from before; one colour sits between five
pairs and six pairs (it is far rarer than six pairs, about 0.3% of hands
against a few percent, and rarer kinds rank higher).

Two players with outright wins: the better kind wins; the same kind, the
first in turn order from the 3♠ (or from the starter in a later hand). At
an online table (`Rules::default()`) the hand ends at once; in the arcade
(`Rules::PRACTICE`) the winner is 1st and the other three play on for 2nd
to 4th, the lowest card left leading and being played first. About 2% of
deals have one (mostly six pairs).

### Tiến lên for two or three (online private rooms)

The host of an online private room may leave seats empty (see
`docs/online-tables.md`, "Host bot controls"), so a hand can be dealt to
two, three or four players. The arcade's offline table is always four.
`Table::deal_seated(seed, starter, seated, rules)` (and
`Table::new_seated`; the wasm `tl_new` takes the mask of seats dealt in):

- **The deal:** the deck is shuffled and dealt exactly as for four (13 a
  seat, the same seed giving the same four hands); the hands of the empty
  seats are put aside unseen and play no part. So 13 or 26 cards stay out
  of play and nobody, bots included, knows which (`Table::unseen` counts
  them as unseen; at four seats it is unchanged).
- **Who starts:** the first hand, the holder of the **lowest card dealt**
  leads with it (the 3♠ may be among the cards put aside: then the 3♣, or
  whichever is lowest). A later hand, the previous winner leads; if their
  seat is now empty, the next seat dealt in.
- **Turns** go round the seats dealt in; an empty seat never has a turn,
  never passes and takes no place. The hand is over when one player is
  left; the finishing order has two or three entries.
- **Outright wins** as at four (checked for the seats dealt in only); the
  winner takes 2 units from each of the others (2 or 4 in all).
- **Settlement:** last place pays 1st 2 units (with three, 2nd neither
  pays nor takes: +2, 0, −2; with two, +2, −2); chops and left-overs as at
  four (the last player pays 1st for 2s and bombs left). The units always
  add up to zero and an empty seat settles 0.

Tests: `three_players_without_the_three_of_spades`,
`two_players_and_an_outright_win` (unit), and the property test
`two_and_three_player_hands_play_to_a_balanced_end` (600 hands over six
seat masks: the deal is the four-seat deal, the lowest dealt card leads,
offered moves agree with the oracle, the undealt cards are unseen,
everyone dealt in is ranked once, units balance, places-only hands pay
+2/0/−2 or +2/−2). The parity fixture (`server/test/fixtures/parity.json`)
has hands at four, three and two seats.

### Tiến lên: auto-finish ("về")

`Table::auto_finish(seat)` is the seat's whole remaining hand when that
hand is one play the table accepts now (it beats the trick, holds the 3♠ in
a first hand), so the seat goes out with it; otherwise nothing. It reads
only the seat's own hand and the public table, so whether it fires tells
the player nothing about other hands. A stronger "nobody still in can beat
the rest" run-out was built and then removed on purpose (code and security
review of PR #15): whether it fired told the player about the other hands.

Offline, the player's turn shows "VỀ!" ("OUT!") and the play is made after
0.8 s; any key or tap during that beat cancels it for the turn. Online, the
server makes the play 0.8 s into the turn (`CLOCK.auto`), as their play on
the wire (`last.auto`, `last.bot` false); only the mover's state says it is coming
(`hand.auto`, and the mover's own `turnTotal`; everyone else sees the usual
turn). It is never the player's own move: on its own it neither keeps their
seat nor earns the hand's weekly points, which need a play or a pass from their
socket (`docs/online-tables.md`, "Who earns"). The settings sheet turns it off
("Auto-finish (Tiến lên)", stored as `tl.auto`); online the page tells the
table (`{"t":"auto"}`), which keeps it with the connection, never in
storage. Tests: `auto_finish_plays_only_a_whole_hand_accepted_now` and
`auto_finish_depends_only_on_what_the_seat_sees` (unit, the second the
security review's case), `auto_finish_is_the_whole_hand_when_legal`
(property, 1,500 hands), the parity fixture (the answer before each move),
`server/test/host-bots.test.ts` ("auto-finish") and the client tests.

### Tiến lên: auto-pass ("tự qua lượt")

`min_beat_len(trick)` is the fewest cards of a play that beats the trick,
made from the cards not in it (`plays` of the rest of the deck, kept when
`beats` says so); `None` when nothing can. `Table::auto_pass(seat)` is true
when it is that seat's turn, there is a trick, and the seat holds fewer
cards than that (or nothing can beat it): a pass is then its only move. It
reads the trick and the seat's card count, which every player sees, so
whether it fires tells nobody anything about a hand. A seat that holds
enough cards but none that beat is not passed for: that would tell the
table about its hand.

Who is passed for, by the trick on the table:

| On the table | Fewest cards that beat it | Passed for |
| --- | --- | --- |
| a single (but the 2♥) | 1 | nobody |
| a single 2♥ | 4 (four of a kind) | 1 to 3 cards |
| a pair (but a pair holding the 2♥) | 2 | 1 card |
| a pair holding the 2♥ | 4 (four of a kind) | 1 to 3 cards |
| a triple (not of 2s) | 3 | 1 or 2 cards |
| a triple of 2s | none | everyone |
| four of a kind (not of 2s) | 4 | 1 to 3 cards |
| four 2s | 8 (four consecutive pairs) | 1 to 7 cards |
| a straight of n (top below the A♥) | n | fewer than n cards |
| a straight up to the A♥ | none | everyone |
| three consecutive pairs | 4 (four of a kind chops them) | 1 to 3 cards |
| n ≥ 4 consecutive pairs (top below the A♥) | 2n | fewer than 2n cards |
| n ≥ 4 consecutive pairs up to the A♥ | 2n + 2 | fewer than 2n + 2 cards |

Three consecutive pairs are the only play beaten by fewer cards than its
own (four of a kind on six cards): passing whoever holds fewer cards than
the play would have passed a seat of four or five cards that could chop.
No host option changes `beats`; "no finish on 2s" only removes moves.

Offline, the player's pass is made after 0.8 s (the auto-finish beat) and
shows as any pass. Online, the server passes for a person (connected, away
or offline) 0.8 s into the turn (`CLOCK.auto`; every player's `turnTotal`
says so, since it is public); bots pass at their usual 0.9 s, as they
always did with nothing to play. On the wire it is an ordinary pass:
`last` with the seat, move -1, `bot: false` and no `auto`; it is not a
timeout (no "away" strike) and not the person's own move for the idle
rule. A pass is made once: if the player's own pass reaches the table first
it is theirs, and auto-pass no longer fires (the turn has moved on); if
auto-pass comes first, the player's late message is refused as `stale` by
the ply check. The table's own pass is never refused. The page sends no pass
of its own while auto-pass fires for its seat (`Table::auto_pass` on the
page's copy of the table), so a tap during the beat is quiet.
Tests: `the_fewest_cards_that_beat_a_trick_follow_the_chop_table` and
`a_hand_smaller_than_any_beating_play_passes_whatever_its_size` (unit,
hands of 1 to 13 cards on 25 tricks),
`the_fewest_cards_that_beat_any_trick_agree_with_the_oracle` (every trick
shape, against the oracle's chop table), `auto_pass_never_passes_a_seat_with_a_legal_play`
(property, 768 hands over all 96 host options: whenever it fires, no set of
the seat's cards is legal by the oracle), the parity fixture (the answer
before each move), `server/test/host-bots.test.ts` ("auto-pass") and the
client tests `a_hand_too_small_to_beat_the_play_passes_after_a_beat` and
`a_pass_is_not_sent_while_the_table_passes_for_this_seat` (online).

**Not implemented:** playing a bomb out of turn, the northern rules (same
suit or colour to follow). Cóng and no finish on 2s are host options now
(below).

### Tiến lên: host rule options

`Rules` holds, besides where the hand is played (`instant_wins`,
`play_on`), the options a private room's host chooses before a hand
(`Rules::bits` is their wire format, 0 to 95; `with_bits` refuses anything
else). The same engine plays them offline (at their defaults), on the
server (the rules wasm) and in the tests.

| Option | Vietnamese | Default | What it does |
| --- | --- | --- | --- |
| `spade_three` | về 3 bích | on | 1st goes out with a play holding the 3♠: everything 1st collects for places (or the payout mode's payments), cóng and left-overs is doubled; chops are not (they are settled as they happen). "The 3♠ as the very last card played" is read as: the play that empties 1st's hand holds the 3♠ (a single 3♠, or a pair, straight... with it). In a first hand the 3♠ is in the first play, so it only happens in a later hand (online) |
| `cong` | cóng | on | when 1st goes out, every player who has not played a single card is sent to the bottom at once (the first in turn order after 1st highest), takes no more turns, pays double (by place: 4 units to 1st instead of a place payment; nhất ăn tất and by cards: twice that mode's payment) and pays left-overs on their 2s and bombs; the others play on for the places above |
| `leftover_bombs` | thối hàng | on | left-overs count bombs (four of a kind, runs of pairs) as well as 2s; off: 2s only |
| `no_two_finish` | cấm về bằng heo | off | a play of 2s (a single, pair or triple of 2s) that would empty the hand is refused (`NoFinishOnTwos`, wasm code 8); legal moves, the hint, tap to complete, the bots and auto-finish never offer it. The bots (and the hint) also never play down to only a single, pair or triple of 2s while any other move, a pass included, is open; four 2s may still go out. A player who leads holding only one 2 (nothing they may play) is stuck: sent to the bottom above any cóng, the lead passing on |
| `one_colour` | đồng màu tới trắng | on | the one-colour outright win above |
| `payout` | cách tính | by place | `ByPlace` (as before), `WinnerTakesAll` (nhất ăn tất: 1st takes 2 units from every other player, 4 from a cóng player; places 2 to 4 pay each other nothing), `ByCards` (đếm lá: every other player pays 1st one unit per card left, a cóng player 13 x 2 = 26) |

**Settlement with the options** (`Table::breakdown`, summed by
`Game::settlement`): places (by the payout mode, cóng doubled), chops (as
before), left-overs (the last player and every cóng player pay 1st the
value of what they hold: 2s, and bombs when `leftover_bombs`); what 1st
collects for places and left-overs doubled by về 3 bích. An outright win
pays 2 units from each other player (13 when paying by cards, what a full
hand would pay) and nothing else counts. Every payment is from one seat to
another, so the units always sum to zero.

Examples (unit tests in `crates/cards/src/tien_len.rs`):

- `going_out_with_the_three_of_spades_doubles_what_first_collects`: seat 0
  leads 2♥ (nobody beats it), then goes out on the 3♠; the order is 0, 3,
  1, 2 and seat 2 holds one card. By place +4, −1, −4, +1 (last pays 2 x 2,
  3rd pays 2nd 1, not doubled); nhất ăn tất +12, −4, −4, −4; by cards +2,
  0, −2, 0. Without về 3 bích: +2, −1, −2, +1.
- `cong_players_go_to_the_bottom_and_pay_double_and_their_leftovers`: seat
  0 goes out with nobody else having played: all three are cóng, the hand
  ends, each pays 4, and the one holding a black 2 pays 1 more: +13, −5,
  −4, −4. With two cóng (seats 2 and 3, seat 1 went out first): 0, +8, −4,
  −4 (2nd neither pays nor takes).
- `no_finish_on_twos_refuses_the_play_and_a_lone_two_is_stuck`: holding
  only 2♥ when leading, seat 0 is stuck and placed last.
- `a_seat_stuck_before_anyone_is_out_still_ranks_above_cong`: seat 0 is
  stuck before anyone goes out, seat 3 is cóng when seat 2 goes out: the
  order is 2, 1, 0, 3 (cóng is always the bottom), units −1, +1, +4, −4.

Bots count cards only from what a player could know: a cóng or stuck
seat's cards are out of play but stay among the unseen cards
(`Table::unseen`).

Tests: a unit test per option (above, plus `leftover_bombs_are_a_host_option`,
`twelve_cards_of_one_colour_win_outright_when_on`,
`rule_bits_round_trip_and_bad_bits_are_refused`); the property test
`every_rule_option_combination_settles_to_a_balanced_end` (all 96 option
sets x 24 hands = 2,304 hands at four, three and two seats, first and later
hands, bots and random offered moves: offered and checked moves agree with
the oracle, which knows the no-finish-on-2s rule; everyone dealt in is
ranked once; cóng and stuck seats are the last places; the units sum to
zero and equal a settlement worked out again from the docs by
`oracle_settlement`); the parity fixture (96 hands over a spread of the
option sets, replayed through the server's wasm); the server's
`test/tl-rules.test.ts`.

### Tap to complete

`Table::completions(seat, card)`: every play the seat may make now that
holds `card`, smallest first (not bombs before bombs, then fewer cards,
then the lower top card), the other cards the lowest of their rank. The
arcade uses it on the player's turn to beat a play: one tap picks the first
(opponent plays 3-4-5: tapping the 4, 5 or 6 picks 4-5-6); tapping it (or
another card of it) again picks the next, and after the last, nothing. On
a 2 a bomb that chops it comes whole whichever of its cards is tapped, and
glows for a moment when the 2 lands ("A bomb can chop it"). Leading, a tap
picks or drops one card as before, and holding a card down (0.45 s) picks
the next combination of two or more cards holding it. It reads only the
seat's own hand and the play on the table, so the online page runs it on
its mirror of the table (with the table's rule options).

### Tiến lên: settlement (online tables)

In units of the table's stake, from `Table::settlement`:

- **Places:** 4th pays 1st 2 units; 3rd pays 2nd 1 unit (+2, +1, −1, −2).
- **Chops** (a bomb on 2s, or on a bomb that was chopping; see above): a
  chopped play is worth: a black 2 (♠ ♣) 1, a red 2 (♦ ♥) 2,
  three consecutive pairs 3, four of a kind 4, n consecutive pairs (n ≥ 4)
  n + 1; a pair of 2s the sum of its two. In a chain of chops within one
  round the values add up, and when the round ends **the last player
  chopped pays the last chopper the whole chain**; earlier links pay
  nothing.
- **Left-overs (thối):** the player in last place pays 1st the value of the
  2s and bombs still in hand (the same values; four of a kinds counted
  before runs of pairs).
- **Outright win:** the winner takes 2 units from each of the others, and
  nothing else is counted.

Example (unit test `a_hand_settles_places_chops_and_leftovers`): a red 2 is
chopped by three pairs, which are chopped by four of a kind; the three
pairs' owner pays 5 (2 + 3) to the owner of the four. Later the order is
seat 2, 0, 1, 3, and seat 3 still holds a black 2: units 0: +1, 1: −1 − 5,
2: +2 + 5 + 1, 3: −2 − 1.

In the arcade nothing is wagered; the score is: 1st 300, 2nd 150, 3rd 60,
4th 0, plus 20 for each round you win and 50 for each chop you make, all
multiplied by the room's multiplier (see "Rooms" below). Once your place is
known the bots play the hand to its end in view (FAST runs them five times
quicker); then every hand left is shown face up at its seat (a bot's last
play shows there once the pile has faded, not beside it; you get no medal:
the sheet gives your place). The hand's last play stays on the pile, with its
player's name, for about 1.4 s after it lands (with no play on the pile, at
once); then the sheet comes up with the settlement in units (places, chops,
left-overs, cóng, về 3 bích) and the session's totals, and the pile fades
under it. Each hand is banked as a points run of its own once its buttons
come on (`ArcadeGame::take_hand_result`). What it earned shows on a line of
its own off the sheet, as weekly points ("Điểm tuần +28", with "trên máy
này" while they are only on this device; "Đang lưu…" or "Chưa lưu được"
until the server answers), apart from the table's units. The next hand's
run starts with its deal. Ván tiếp deals the next hand in the same room with one tap;
Rời bàn ends the session, a win when you are ahead at the table (units)
and a loss otherwise, and the results card then sums it up: no score or
best, the session's points as on the other results cards. A new session, or another room, starts the totals afresh. The
offline table plays the options at their defaults (`Rules::PRACTICE`).

## Tiến lên: the bots

| Level | How it plays |
| --- | --- |
| Easy | the lowest card that works; leads its lowest card, alone or in a random combination; passes a quarter of the time; keeps no 2s or bombs back on purpose |
| Normal (and the HINT button) | splits its hand into a plan (straights, runs of pairs, sets) by four greedy splits and keeps the cheapest; plays what keeps the plan intact and sheds low cards first; passes rather than break a pair or spend a 2 early; chops a 2 when it can; plays high against a player with one card left |
| Hard | Normal's plan with card counting (it knows which plays no one can still beat and treats them as sure winners); when every group but one is unbeatable it runs them out; otherwise it tries Normal's four best moves in twelve imagined deals of the unseen cards, played out by Normal bots for 20 plies, and takes the best average place. `bot::HardSearch` does this in steps: the arcade plays two imagined deals per update from the start of the bot's turn, so no frame stalls; the move does not depend on how the work is split |

Each choice is a function of the table, the seat and the seeded `Rng`.
Strength, from `cargo run --release -p cards --example arena 1000` (one
level against three of another, the lone seat rotating; equal strength
would finish first 25% of the time with an average place of 2.5) is in
the pull request. Times per choice natively: a few microseconds for Easy
and Normal; Hard in one go about 0.3 to 1 ms median, about 10 to 15 ms at
the 99th percentile and up to about 130 ms at worst on the 2-core build
server, which is why the arcade spreads it over frames (one step of two
imagined deals is at most about 2 to 3 ms natively).

## Tiến lên in the arcade

- **Look:** the cards and the felt are in "How cards look" (below). The three bots are robots drawn in code: ECHO (round, dish ears),
  VOLT (square, bolt antenna, scanning eye), BIT (a cube with one eye). No
  image files; nothing copies a commercial deck or card app.
- **Rooms:** every hand starts with the room picker (`src/card_lobby.rs`):
  "Chơi với bạn bè" on top (Tạo phòng and Nhập mã open the online tables,
  `docs/online-tables.md`; without an arcade server both are grey and the
  card says it needs a connection), then a card per practice room: Bàn tập
  (ECHO Easy, VOLT Normal, BIT Easy; points x1), Bàn thường (ECHO Normal,
  VOLT Hard, BIT Easy; x2), Bàn cao thủ (ECHO Hard, VOLT Hard, BIT Normal;
  x3). The last room played is remembered (`tl.room` in localStorage: 1 =
  first room, 0 = none yet; the old `tien_len.room` is read when there is
  no `tl.room`) and marked "Lần trước". Keyboard: left and right pick,
  space sits down.
- **Controls:** tap or click cards to pick them (they rise), then PLAY;
  PASS; HINT picks what a Normal bot would play. Keyboard: left and right
  move a cursor, up picks, space plays, down passes. A refused play stays
  picked, shakes, and the line under the table says why (not a
  combination, does not beat the table, must include your lowest card,
  you lead so you cannot pass).
- **Layout:** offline play fills the window in dp (`table::layout`,
  `ArcadeGame::layout_fluid`). The hand rests on the felt's near edge;
  today's four buttons sit in one row below it on an upright phone, or
  in the column on its right on a wide window. Cards are 0.17 of the
  width on an upright screen (48–72 dp), 0.14 of the height on a phone on
  its side (48–60) and 0.13 of the height on a desktop (64–96); two
  overlapping rows only when one row's step falls under 20 dp. The hand follows a shallow arc; taps pick a visible strip,
  from the last card back. The layout's native tests cover seven sizes
  from 320x568 to 1440x900, with and without a notch. The room picker and
  online still use the fixed 420x860 / 1000x520 fields for now (Bàn Êm
  PR13a); PR13b moves online play and results to the fluid layout and
  removes that fixed table geometry. The waiting room stays fixed until
  PR24. Prompt, combo and action behaviour is unchanged here (PR14).
- **Test hooks:** with `?seed=n` the k-th hand dealt is seed n + k − 1, so
  the browser check sees the same deal; `probe` gives the hand, the
  buttons and the hint as JSON for `tools/harness/plays/tien_len.js`.

## The API online tables will use

A follow-up task builds online tables (Cloudflare Durable Objects running
this crate compiled to wasm). Keep these stable, and change this list when
you change them:

- `tien_len::Table::deal(seed, Rules::default())` and `Table::new(hands,
  starter, rules)`; `Rules::default()` are the online rules (outright wins
  end the hand), `Rules::PRACTICE` the arcade's.
- `Table::check(seat, Move) -> Result<(), Refusal>` and `Table::apply(seat,
  Move) -> Result<Outcome, Refusal>`: a refused move changes nothing.
- `Table::view(seat) -> SeatView`: what to send that seat, and only
  that: its own hand, every seat's card count, whose turn, the trick, the
  passes, the finishing order, the cards played, the move history, an
  outright win, and the card its first play must include if it holds it.
  A property test checks on every move of 1,500 games that no view holds a
  card of another player's hand. Never send or log a whole `Table` (its
  fields and `Debug` show every hand).
- `Table::legal_moves`, `turn`, `trick`, `passed`, `finish`, `place`,
  `cards_left`, `history`, `instant` for the server's own use.
- `Game::settlement() -> Option<Settlement>`: whole units of the stake,
  zero-sum, `None` until the hand is over; `Table::breakdown()` the same
  piece by piece (places, chops, left-overs, cóng, stuck, doubled).
- `Rules::bits()` / `Rules::with_bits(bits)`: the host's rule options on
  the wire; `Table::rules`, `cong`, `stuck`, `bottom`, `spade_out`.
- `Table::completions(seat, card)`: tap to complete.
- `bot::choose(table, seat, level, rng)` to fill empty or dropped seats,
  and `bot::HardSearch::new(table, seat, rng)` / `step(n)` to spread a
  Hard bot's thinking over several calls (same result as `choose`).

## Poker (Texas Hold'em)

`poker::Table` implements `Game` for seeded no-limit Texas Hold'em with two
through six seats. The hub uses it for offline practice and the shared online
tables use the same crate through `crates/core-wasm`.

- Each hand takes starting stacks, a button and a big blind (at least two
  units); the small blind is half the big blind rounded down. Heads-up,
  the button posts the small blind and acts first before the flop, last
  afterwards. Zero-stack seats sit out and are not dealt cards; a button on
  an inactive seat advances. `next_button` advances to the next seat dealt
  into the hand, a busted one included (callers refill it before the deal).
- Four streets, one burn before each community-card deal, no ante or rake.
  `RaiseTo` is a total street contribution, not an increment. Full raises
  increase the minimum increment; short all-ins do not reopen raising until
  the cumulative increase a previously acting seat faces reaches a full
  raise. No raising into an uncontested side pot. **At most one bet and
  three raises a betting round** (`MAX_BETS_PER_ROUND` = 4; before the flop
  the big blind is the bet; a short all in does not count): after that only
  fold, check or call, all in included. This bounds a hand of n seats to
  4 x 5 x n moves, plus n x n for short all ins (one per seat a hand),
  whatever the stacks (property test `every_hand_ends_within_a_bounded_number_of_moves`),
  which bounds what a hand costs the online tables in storage writes
  (security review H1). All-in hands run out the remaining board
  automatically when no further decision is possible.
- First, any unmatched excess (the largest contribution above the second
  largest) is returned, even to a folded seat. Then there is one pot per
  distinct contribution of a seat still in the hand; folded chips stay in
  the pots they reach and never cut a pot, and folded seats cannot win.
  Each pot is split among its best hands, with that pot's odd units
  assigned in seat order starting left of the button. Suits never break a tie. Settlement is
  the final stack minus the starting stack, in whole units summing to zero.
- `Table::view` contains only the viewer's hole cards and public data until
  showdown. Contested showdown reveals non-folded hands only; a fold win
  reveals none. It never contains the seed, burned cards or unused deck.
  `Table` and its Debug output are private server state, not a wire format.
- Total table chips are capped at 60,000 so arithmetic is bounded and a
  winning stack remains valid for another hand. Zero chips at a seat means
  it must sit out or be explicitly refilled by a practice-table host; the
  rules engine never mints chips. Coins are not part of this engine.
- `poker_bot::Easy` checks/calls with occasional raises and folds expensive
  calls. `Normal` estimates equity using 48 seeded sampled unseen deals and
  pot odds, not opponents' real cards. `Search::step(2)` spreads this work
  over frames; changing the partition does not change the answer. These
  are basic practice bots, not a claim of competitive playing strength.
  `poker_bot::stand_in` moves for a person who did not act in time at an
  online table: it checks when it can, calls only when calling cannot cost
  chips, otherwise folds, and never raises (`pk_stand_in` in
  `crates/core-wasm`).
  Strength (`cargo run --release -p cards --example poker_arena 2000`, one
  Normal against Easy bots, 1,000 chips, big blind 20): +5.59 big blinds a
  hand at six seats, +2.84 heads-up. A Normal choice takes about 0.09 ms
  natively (median; p99 about 0.11 ms) at the arcade's profile; the arcade
  does two of its 48 deals per frame.
- `core-wasm::poker` adds `pk_new/free/check/apply/bot/stand_in/view` exports using
  the existing output buffer. Numeric actions are -1 fold, -2 check,
  -3 call, positive raise-to. Poker has no whole-state JSON export. These
  exports have native replay tests and the server's 80-hand parity fixture.

Tests include all 2,598,960 five-card category frequencies, 5,000 seven-card
hands compared against all 21 five-card subsets, 2,000 randomized hands
checking per-move conservation/privacy, 3,000 min-raising hands checking the
move bound, the bet cap, targeted side pots and odd chips, short-raise
reopening, heads-up turns, refused-move immutability, and seeded bot
partition determinism. The server replays 80 native hands through `core.wasm`; table and browser
checks inspect online messages for privacy.

**Build profiles** (root `Cargo.toml`). The arcade is built at `opt-level
= "z"` (874,066 -> 812,074 bytes before Poker, on rustc 1.100.0) except the
card crate, kept at `"s"` because it is hot code (the bots search, ranking
runs thousands of times a decision): at `"z"` it ran about twice as slow (code
review), at 3 the arcade went over its budget (902,742 bytes). With Poker the
arcade is 862,535 bytes, 95.8% of the unchanged 900,000 budget. With the Tiến lên rule options, the reveal and tap to complete it is 918,163 bytes; the budget (`WASM_BUDGET_BYTES` in `scripts/check.sh`) was then raised to 1,000,000, the ceiling agreed for the card-game work, and to 1,200,000 on 2026-12-18 (a temporary bridge; `docs/project-notes.md`). The server's
rules wasm (`scripts/build-rules-wasm.sh`) uses its own `rules` profile with
the card code at `opt-level = 3` (about 176 KB): every server bot move is
Durable Object CPU time. `cargo run --release -p cards --example speed`
(native, release profile): 2 million Poker rankings 939 ms at `"z"`, 524 ms
at `"s"`, 475 ms at 3; a Tiến lên Hard bot move 2.43 ms, 1.82 ms, 1.37 ms.

## Trap: new Vietnamese letters

Every size of the font rasterises every non-ASCII
letter used by any UI string (`common::preload_letters`). The first draft
of the Tiến lên strings added twelve new letters (Ỏ, Ý, ủ, ỳ, ...) and the
font atlas then overflowed the GPU's texture limit on the browser check's
reload screen (`WebGL: texImage2D: width or height out of range`). The
strings were reworded to use only letters already in the table ("Qua"
rather than "Bỏ", "Mách nước" rather than "Gợi ý"). Check new strings
the same way before adding them.

## Poker offline: a run of hands

Poker opens on one entry screen, not a room picker: "Chơi với bạn bè" with
Tạo phòng (a private six-seat room at once; the host takes bots off in the
waiting room) and Nhập mã (the code prompt), then "Chơi thử với máy" (one
tap deals an offline run against five Easy bots, blinds 10/20, 1000 chips;
Space does the same) and "Vào bàn nhanh" (a public table). Without
an arcade server the three online actions are grey and say why. A room
link still opens that room directly.

An offline run is `poker::HANDS` (5) hands against the five bots, the
stacks carried from hand to hand (a busted bot sits down again with 1000),
the button moving with `Table::next_button`. Between hands NEXT HAND deals
the next one; after the last hand, or when the player is out of chips, the
result stays up for 2.5 s before the run ends: won with more chips than
the 1000 it started with. Score: 10 for each hand the player chose to play
(anything but a fold), plus the chips won over the run at the end (0 to
500); at most 550, inside the server's 610 for Poker. Folding every hand
scores 0.

With a hand on the table (offline or online) Poker fills the window in dp
(`table::layout` with `Kind::Poker`, `ArcadeGame::layout_fluid`), sharing
Tiến lên's felt, action area and seat pods:
- the opponents sit on fixed slots upright (one to five: N; NW, NE; NW, N,
  NE; W, NW, NE, E; all five), round an ellipse on a wide window; on
  compact and small phones W and E sit just over the prompt;
- their two cards are tucked behind the porthole on the table's side; at a
  showdown they turn face up in a spot the layout keeps for them (`Pod::cards`:
  beside the porthole, over it, beside the plate, or, when nothing else is
  free, on the porthole), the hand's name on the plate and, during an
  all-in runout, a bar with its chance to win (`Pod::odds`: under the plate,
  or where the status chip goes, which shows no chip in a runout);
- each seat's bet has its own spot (`Pod::bet`), under the plate of a seat
  at the top or the side, else beside the porthole;
- the pot and board fill the band the seats, their cards, odds and bets
  leave free, the board's cards shrinking to fit; anything beside the pot's
  words may reach into their row;
- the player's cards rest on the near edge, the prompt over them, the
  hand's name over its odds (`combo`) and the player's line over and under
  them on a regular phone, beside them on compact phones and wide windows;
  every line is fitted to its rect (`kit::label`);
- the raise presets and FOLD, CALL, RAISE sit in two rows under the felt
  (a column on its right on a wide window); between hands LEAVE sits beside
  NEXT HAND (and SETUP) and gives up the seat, though a tap in the first
  0.5 s after the results arrive does nothing (`card_ui::LEAVE_GUARD`, so
  a quick second tap meant for the last move cannot leave; Tiến lên's
  LEAVE has the same guard); START, NEXT HAND and SIT DOWN sit where RAISE
  comes, so for 0.5 s of real time after any tap on them (greyed or not)
  the moves are greyed too and a second tap cannot bet; during a hand the
  app bar's leave sheet goes to the hub and keeps the seat (a bot plays
  for you);
- the online waiting room fills the window too: the host's setup rows (one
  per other seat, then the practice chips) lie on the felt, one column
  upright and two on a wide window, with the room code over them and the
  hint under them; a guest sees the seats round the felt as at a hand,
  the waiting line over the room code, countdown and chips where the board
  goes, between the side seats. LEAVE, SEND LINK and START take the bottom
  row (the column on a wide window), the chat and sticker buttons its top.
The entry screen keeps the fixed field for now.
During an online hand LEAVE and SHARE are off the table: the app bar's
back asks before leaving.

## Solitaire (Xếp bài)

Klondike, the public-domain patience game, for one player:
`crates/cards/src/solitaire.rs`. The rules engine is in, and a client
played by clicking, tapping or dragging, with hints and undo (below), in
the lobby since 2026-12-19. It is this hub's own game: none of another
product's names, card backs, layout or win animation.

**Rules chosen.** Seven columns dealt one to seven cards, the top one face
up; the other 24 are the stock. One card is drawn at a time and the waste
is turned over as often as the player likes. A column takes a card one rank
lower and of the other colour, an empty column only a king; a foundation
takes its suit from the ace up. A column's face-up cards move as a run: the
run that moves is the one whose first card fits where it goes (there is at
most one). A card may come back from a foundation to a column. A bared card
turns face up by itself. A game is over when it is won or after
`MAX_MOVES` (1,000) moves.

**Moves, undo and replay.** A move is one byte: the pile a card leaves in
the high four bits, the pile it reaches in the low four (columns 0 to 6,
the waste 7, the stock 8, the card's own foundation 9; 9 to 12 are the four
foundations a card comes back from). A `Table` keeps its seed and the moves
it accepted. Undo plays all but the last move again from the deal;
`replay(seed, bytes)` gives the `Tally` (won, score) or the first refusal.
`Table::hash` is FNV-1a over the piles: the same position gives the same
number however it was reached. The module denies the lints `crates/arena`
denies (no index, unwrap or arithmetic that can panic, no float arithmetic)
and forbids unsafe code.

**Score.** 10 for each card on a foundation; a win adds 600 less one for
each move, at least 100. A win takes at least 76 moves (52 cards home and
24 draws), so no game scores more than 1,044; almost no deal allows a win
that short, and the hints win in 97 to 198 moves (125 on average, a score
of 995). The server checks a run against limits, not by replaying it: any
client can solve its own deal in under a millisecond, so a replay would
stop no forger (`docs/backend.md`, the limits table).

**Hint and stuck.** `hint` gives one move, always the same for the same
position: a card to its foundation; else a column's whole face-up run to
where it turns a card or empties the column; else the waste's card to a
column; else a draw (or turning the waste over) while some card of the
stock or the waste has a place. `None` does not mean the deal is lost:
splitting a run or taking a card back can still open a game. `stuck` does:
nothing is left but drawing and turning over, and no stock or waste card
has a place. It is rare: of the 7,478 deals among seeds 0 to 9,999 that the
hints lose, 38 end stuck (0.5%). The review of #189 counted 23 of 3,707 on
seeds 0 to 4,999, and found only column-to-column runs left in 380 of the
others and only moves that go round in 55. So a client cannot wait for
`stuck` alone. This one ends the run when the table is stuck, at the
1,000-move cap and with New deal, and offers "No useful move left: New
deal" whenever `hint` is `None` (below, "Endings").

**Every deal `winnable` gives can be won.** `Table::winnable(seed)` draws
`TRIES` (64) seeds from an `Rng` of `seed` and deals the first whose deal
the hints win from the first move, or else the deal of `SURE_SEED`.
Neighbouring seeds give unrelated deals: 1,000 consecutive seeds give at
least 995 different ones (a test). From `cargo run --release -p cards
--example solitaire 10000` (native, release): the hints win 25.2% of deals;
the longest run of lost deals in a row is 39, so the chance of falling back
is about 0.75^64, 10^-8; `winnable` takes 0.33 ms on average. When none of
its 64 deals is won it plays 64 whole games: at most 6.0 ms over 20 groups
of 64 lost deals here (the review measured 8.5 ms), so no server calls it
(a Worker has 10 ms of CPU a request). A replay of a won game takes 7 µs,
of 1,000 moves 50 µs in WebAssembly. Since the hints win every deal
`winnable` gives, the client must give hints a cost or a limit.

Tests (`crates/cards/tests/solitaire.rs`, every name holds `solitaire`, so
`cargo test -p cards solitaire` finds them): the deal, and 500 deals with
500 different hashes; each move's byte; every refusal; a scripted win from
seed 7 and its score; a slow win (16 passes through the stock, then the
same win, 525 moves) scores the floor, 620; the end at `MAX_MOVES`; random
and hinted play on 80 seeds, where every move byte at every step is checked
against the rules written again plainly in the test, a refused move changes
nothing, 52 cards stay, the hint is legal, `replay` gives the same as
playing, and undo brings back each earlier table; `winnable` gives the
first of its draws the hints win; a stuck table stays stuck.

### Solitaire in the arcade

`src/games/solitaire.rs`, in the lobby's grid of games, after the card
hub (whose games have online rooms) and tagged New from 2026-12-19; its
card shows the felt with three cards. A run takes a ticket and is reported
like any game's. `?game=solitaire` opens it (and `&deal=N`, in a test run,
the deal of seed N as it is). A link with `?seed=` is a test run: its
probe shows the next hint, so such a run is never ranked (`ranked` is
false there, as for Bomb Factory's bots). Its title follows the language,
"Xếp bài" in Vietnamese and "Solitaire" in English, in the lobby as in the
app bar: it is a common name, not a brand. The hub's start deals it, from
`?seed=` or the clock through `Table::winnable`. The deal's seed is the
client's own: the server does not replay a run, and any client
can win its own deal by machine, so a seed from the run's ticket would buy
nothing. It is a card table (`Chrome::Table`, the felt, `cards_art` faces
and backs) laid out in the window (`layout_fluid`):

- **Upright:** the stock, the waste and the four foundations across the
  top, the seven columns under them, and Undo, Hint and New deal in a row
  at the bottom. Cards are as wide as seven fit with gaps of 1.4% of the
  width, at most 90 px: 46 px on a 360 px phone, 50 px at 390 px. A
  face-down card shows 15% of a card's height, a face-up one 56% of its
  width (rank and suit). A column that runs out of room steps its face-up
  cards down to 39% (the rank alone), then its face-down ones to 11% of
  its width. A 360 x 640 phone keeps full steps even for the longest
  column (6 face down, K to A).
- **Wide:** the stock and the waste at the left with Undo and Hint side by
  side and New deal under them, the seven columns, the foundations
  stacked at the right. The card is the largest at which the longest
  column still shows its ranks (at most 80 px): 50 px on a phone on its
  side. On a short window the gaps grow so that each pile's target stays
  44 px wide. The left part takes up to 200 px of the spare width, so that
  Undo and Hint keep their cost on the label; a test fits every label,
  cost included, at the harness
  sizes and 667 x 375, 360 x 640 and 320 x 568, in both languages.
- **Play:** a tap on a column, the stock or the waste plays its best move:
  a card home, else a run that turns a card or empties its column, else
  the rest, each in column order. For a move the hints make, that is the
  hint. A second tap within a second, on the pile the card went to, plays
  that card's next place, and round again. A tap on a foundation does
  nothing, and a king's run never moves from a column of its own to
  another empty one. A drag from a pile to another plays the move that
  carries the card picked up there, or nothing; a drag may take a card
  back from a foundation. A tapped move slides its cards into place in
  0.12 s (not under reduced motion); a tap with no move shakes the table
  3 px for 0.2 s and plays a soft refusal. Every pile's target is its card
  and the gap beside it, a column's down to one card's height below its
  last card: 44 px or more in every window the tests try, notch margins
  included.
- **Hint and undo:** Hint lights the card and tints where it goes; it
  never plays the move, and costs 10 points of score, once, however often
  it is tapped before the move ("Hint −10"). Undo takes the last move back
  through the engine (`Table::undo`: the same position, its hash and its
  tally) and costs 5 ("Undo −5"). An undone move no longer counts as a
  move, so undoing gives back exactly what the move gave, a card off a
  foundation included, and the 5 is what the look at the card it showed
  costs. The score is the engine's tally less those costs, never below 0,
  so it never passes 1,044. A game won on the hints alone (a hint before
  every move) scores 1,120 less 11 a move, never below 0: 53 for the hints'
  shortest win (97 moves), 0 from 102 moves on, their average win (125)
  included, where the same game played without them scores its tally. In
  points that is 16 to 18 for a hint-only win of 97 to 101 moves (the win's
  15 and 1 to 3 for the score) and none from 102 moves on.
- **Endings:** a win; out of moves at the 1,000-move cap; stuck. When
  `hint` is `None` and the run goes on, a calm banner says "No useful move
  left", taps on it reach no pile, and New deal turns to the accent; one
  tap on New deal ends the run. Otherwise, past 10 moves, New deal asks
  for a second tap within 3 s ("Tap again to deal", "Tap again" where that
  does not fit). A hint forgets the quick second tap of the move before
  it, so the move tapped next is the one paid for.
  New deal ends the run with the cards home so far; one deal is one run,
  and the results card's Play again deals the next.
- **Results:** the results card shows the score (`ArcadeGame::shows_score`)
  and, in place of the record, the session's best (`best_line`); its
  reason says how the game ended, with the moves for a win or the move cap
  and the cards home otherwise, and the time the game took, which stops
  with it ("All 52 home in 131 moves · 3:12"). The app bar says the moves
  and the score.
- **Sounds** (`src/sound.rs`): a card placed (`CardDeal`), a card turned
  or drawn (`Flip`), a card home (`Score`: the hub's when the score rises,
  the game's own while the costs hold the score down), a refused tap
  (`Invalid`, at half volume), an undo (`Unpick`), a hint (`Pick`), the
  first tap of a New deal that asks (`Knock`), the win (the hub's `Win`,
  after its `Bonus` when the last card gains 250 or more). New deal plays
  a quiet `CardDeal` and no lose sound (`ArcadeGame::end_sound`).
- **Tests** (in the file): tapping each hint's pile plays the hint and wins
  20 deals with the score the engine gives; a second tap moves the card
  on, and a quick tap on a pile always plays something; a drag from the
  waste plays there, and a dragged card that does not fit moves nothing; a
  thousand taps on the stock end the run out of moves, and the engine's
  stuck deal (seed 40) ends it stuck; a hint plays nothing and costs once,
  and a game won on hints scores far less; an undo brings back the hash and
  the tally and costs 5; a deal the hints cannot win shows the banner and
  deals on one tap; New deal asks for a second tap past 10 moves; the
  results carry the moves, the time (which stops with the game) and the
  session's best; a refused tap
  shakes and a played one slides; a tap on a foundation or below a
  column's reach moves nothing; the layout in the hub's test windows, with
  and without notch margins. The browser check opens it at the four sizes,
  shows a hint, wins the deal by tapping the hints' piles with one undo on
  the way, checks the score paid for both and the results card, then plays
  a deal the hints lose in Vietnamese to its banner. Pictures: `solitaire`
  (a fresh deal with its buttons), `solitaire-hint`, `solitaire-confirm`
  (New deal asking again), `solitaire-won` and `solitaire-nomove` (in
  Vietnamese).

## Xì dách

The Vietnamese form of twenty-one, one player against a dealer bot:
`crates/cards/src/xi_dach.rs`. The rules engine is in; the client comes
next, unlisted at first as Solitaire's was. It is a traditional public
game drawn with this hub's own card art: none of another product's names,
layout or sounds.

**Rules chosen.** House rules vary from table to table. These are one
common set:
- A card counts its face, a J, Q or K 10. An ace counts 11 or 10 in a
  hand of two cards, 10 or 1 in a hand of three, and 1 in a hand of four
  or five. A hand makes the most points it can without going over 21
  (`value`), and is soft when an ace counts more than 1 in them. So a
  third or fourth card can lower a hand: A 5 is 16, A 5 3 is 18, A 5 3 2
  is 11.
- The hands, strongest first (`Kind`, whose order compares two hands):
  xì bàng (two aces, the first two cards), xì dách (an ace and a 10, J, Q
  or K, the first two cards), ngũ linh (five cards at 21 or less), points
  from 21 down, then quắc (over 21). Three cards making 21 are 21 points,
  not xì dách. Of two ngũ linh the lower total wins, as at many
  Vietnamese tables.
- Each hand is dealt from a fresh deck: two cards each, the player first.
  A xì bàng or xì dách on either side settles the hand at once: nothing
  the other side could still draw would change the result.
- The player draws one card at a time and may stand from 16 points (đủ
  tuổi). Under 16 (non) `Stand` is refused and the hand must draw, so no
  hand reaches the reveal non: it draws to 16 or more, goes over 21, or
  reaches five cards, which at 21 or less is ngũ linh. At five cards or
  over 21 the turn ends by itself. Tables that let a non hand stop make it
  lose; here it cannot stop.
- The dealer then plays by the same rules and the bot's policy (below),
  and the hands are compared: the better hand wins; equal hands tie (the
  same points, two xì dách, two xì bàng, two ngũ linh of the same total);
  two hands over 21 tie, since the player's quắc stays face down until
  the reveal.
- The winning hand takes `Kind::pays` stakes: 3 for xì bàng, 2 for xì
  dách and ngũ linh, 1 otherwise. It is the same both ways: a dealer's xì
  bàng takes 3 from the player.

**The dealer bot** (`dealer_hits`) is a fixed policy: it draws while its
hand has under five cards, is not over 21 and makes under
`DEALER_STANDS` (17) points. It reads its own cards only: not the
player's, not the deck and not earlier hands, and counts nothing. It never
stands under the 16 the rules ask. As both sides play by the same rules
and the bot knows nothing the player does not, a player who plays as the
bot does breaks even on average (below).

**Randomness.** Hand `n` of the run of seed `s` is dealt from
`shuffled_deck` of `Rng::new(hand_seed(s, n))`, where `hand_seed` is the
`n`th number `Rng::new(s)` gives. A fresh deck each hand is simpler (no
shoe to keep or reshuffle; a hand needs only its seed) and fairer (nothing
carries from hand to hand to count). A hand uses at most ten cards, so one
deck is always enough. 1,000 runs deal 10,000 different decks (a test).

**A run** is `HANDS` (10) hands with practice chips: `START_CHIPS` (1,000)
to start and a `STAKE` of 100 on each hand. A hand takes at most what the
player holds. The run ends after the tenth hand, or once a settled hand
leaves the player under one stake, and is won when it ends with more chips
than it started with. Score: `HAND_SCORE` (10) for each hand won and, at
the end, the chips won over the run, at most `PROFIT_CAP` (500): at most
`MAX_SCORE`, 600. A lost run scores at most 70 (seven hands won and three
lost at 3 stakes), and a run that reaches the cap 520 to 600 (two xì bàng
wins are the fewest that make 500). No coins: offline play is practice, as Poker's run
(above) is, and `Game::settlement` is `None`.

**Moves and replay.** A move is one byte: `h` (Hit), `s` (Stand) or `n`
(Next: the next hand, once this one is settled). A run takes at most 39
(three a hand and nine Nexts). A `Table` keeps its seed and the moves it
accepted; `replay(seed, bytes)` gives the `Tally` (won, score) or the
first refusal (`Over`, `NoSuchMove`, `Settled`, `InPlay`, `TooLow`), and a
refused move changes nothing. `Table::hash` is FNV-1a over the run's
counts and the hand's cards. The module denies the lints Solitaire's
denies and forbids unsafe code.

**Measured** (`cargo run --release -p cards --example xi_dach 100000`,
seeds 0 to 99,999):

| Player | Hands won, tied, lost | Stakes a hand | Runs won | Profit capped | Score: mean, median, p99, most |
| --- | --- | --- | --- | --- | --- |
| stands from 16 | 42.1%, 13.8%, 44.0% | -0.025 | 41.9% | 9.5% | 163, 40, 580, 600 |
| stands from 17, as the bot | 41.7%, 16.6%, 41.6% | +0.001 | 44.6% | 10.7% | 173, 40, 580, 600 |
| stands from 18 | 41.0%, 17.8%, 41.2% | +0.006 | 45.0% | 11.1% | 174, 40, 580, 600 |
| stands from 19 | 37.8%, 19.2%, 43.0% | -0.038 | 40.2% | 9.1% | 153, 40, 570, 600 |
| reads the deck (a cheat) | 50.8%, 16.7%, 32.5% | +0.223 | 68.7% | 27.0% | 290, 260, 590, 600 |

About 0.3% of runs end out of chips. Per hand, a xì bàng comes up on
either side 0.9% of the time and a xì dách 9.6%. Playing and replaying a
run takes 14 µs natively.

Tests (`crates/cards/tests/xi_dach.rs`; every name holds `xi_dach`, so
`cargo test -p cards xi_dach` finds all ten): the aces' counts by the
number of cards, and 20,000 hands against a count written again plainly
in the test; the order of every kind, its payout, and 20,000 hands
settled against that test's own order, the lower of two ngũ linh
winning; ties, both over 21 among them; the
bot against its rule on 20,000 hands, and the dealer's draws in 3,000 runs;
a natural settles at the deal; every refusal, and that it changes
nothing; random play over 2,000 seeds, where every move at every step is
checked, 52 cards stay, the chips, wins and score follow the rules
written again in the test, and `replay` and `Table::play` give the same
run; replay equals play move by move; the score of a capped, a lost and an
out-of-chips run; 1,000 runs with 1,000 hashes and 10,000 decks, and every
position of a run with its own hash.

### Xì dách in the arcade

`src/games/xi_dach.rs`, in the lobby's grid of games after Solitaire (key
9) and tagged New from 2026-12-20; its card shows the felt with an ace and
a king, the game's own preview. A run takes a ticket and is reported like
any game's (`proto::GAME_IDS`, its row in `docs/backend.md`'s limits
table). `?game=xi_dach` opens it; a link with `?seed=` is a test run, never
ranked, and `&deal=N` there deals the run of seed N. It is a card table in the Bàn Êm look
(`Chrome::Table`, the felt, `cards_art` faces and backs), laid out in the
window (`layout_fluid`):

- **Upright:** the dealer's hand towards the top, face down until the
  hand is settled, and the player's at the bottom, each under its line
  ("Nhà cái · 19 điểm", its total shown at the reveal; "17 điểm", "Ngũ
  linh 18", "Xì dách", "Quắc"). A hand of points whose ace counts 1 says so
  ("11 điểm · A = 1"), for the player and the dealer: A 5 2 is 17 and
  stands, then a fourth card counts the ace as 1 and Stand greys again. The
  note shows only while the ace counts 1: two cards (11 or 10) and three
  cards making 21 or less with the ace as 10 never show it, and a special
  hand or quắc never does. Between the hands, on a dark plate, the hand's
  result with what decided it, the dealer's hands named as the dealer's:
  "Xì dách · Thắng +200", "Ngũ linh 19 · Thắng +200", "Nhà cái quắc · Thắng
  +100", "Quắc · Thua −100", "Nhà cái xì dách · Thua −200", "Nhà cái ngũ
  linh 18 · Thua −200", "Hòa" (a shorter form without the name where it
  does not fit), the chips it actually
  moved; or "Đủ 16 điểm mới được dằn" while the hand is under 16; before the
  first Deal, what a run is ("10 ván · 1.000 chip tập · mỗi ván cược 100"). Hit and Stand sit side by side at the bottom; between
  hands Next (Deal before the first) takes their place. Cards are as wide
  as five fit across at a step of 72% of a card, at most 96 px (88 px on a
  360 px phone), and the dealer's are 80% of that.
- **Colour:** the result's green, coral and white read at 4.5:1 or more on
  their plate over both felts (a test computes it); straight on the felt
  the coral was about 2.9:1.
- **Wide:** the same table on the left and the buttons in a column on the
  right, 220 px wide at most.
- The app bar says where the run stands: "Ván 3/10 · 1.200 chip", and
  before the first Deal what it is: "10 ván · 1.000 chip".
- **Motion,** none under reduced motion: a dealt or drawn card slides in
  from the top of the felt in 0.15 s; at the reveal the dealer's two
  face-down cards turn in 0.18 s (`cards_art::flip`), its drawn cards
  sliding in face up; the chips a hand won or lost move as a stack
  (`table_ui::chip`) from the dealer to the player or back in 0.18 s.
- **Sounds** (`src/sound.rs`, as at the other tables), one a moment: a
  card dealt or drawn that leaves the hand in play, `CardDeal`; a move that
  settles a hand, `Flip` as the cards turn (`CardDeal` for a hand settled at
  the deal, where none turns) and, 0.18 s later (at once under reduced
  motion), the hand's own sound: `Score` for a win, `Bonus` when the
  player's xì dách or xì bàng won it, `Fold` for a loss, `Knock` for a tie.
  The move that ends the run makes neither: that moment is the hub's Win
  or Lose. The hub adds no
  sound of its own as the score rises (`ArcadeGame::score_sound` is false
  here), or a lost last hand would sound `Fold` with `Score` as the run's
  profit lands. No sound file.
- The music fades at the table, as at Tiến lên, Poker and Solitaire.
- **Pacing:** a tap that deals or settles a hand greys the buttons for
  0.5 s (`card_ui::LEAVE_GUARD`), and a Hit that does not settle it for
  0.25 s, so a bounced double tap draws one card. Next comes where Stand
  was, so a quick second tap cannot skip a hand's result. A press that went
  down on a grey button is dropped if the button turns on under it
  (`Press::track`, as at Poker and Tiến lên).
- **The end:** the run is over, and reported, on the frame its last hand
  settles; a run left before that reports nothing, as in every game. (Until
  2026-12-20 the table itself held the last result 2 s before it ended, and
  a back tap in that hold lost the run.) The table then stays in clear view
  for 2.5 s before the results card (`ArcadeGame::results_wait`; the hub's
  own wait, 1 s lost and 1.7 s won, is every other game's). A press still
  held when the player leaves is dropped (`leave_run` calls
  `interrupted`), so it cannot settle a hand as the game goes. The card's
  title names the run, not the hand, by the chips against the 1,000 it
  started with: "Thắng chung cuộc", "Hòa vốn" on exactly 1,000, or "Thua
  chung cuộc" ("Overall win", "Broke even", "Overall loss"). It gives the
  hands won and the chips ("Thắng 6/10 ván · 1.400 chip", or "Hết chip sau
  7 ván"), the score and, when the run set no new record, "Best this
  session" (`ArcadeGame::best_line`); Play again deals a fresh run. The
  last hand's result is drawn once, where the card leaves it in view, from
  the moment that hand settles (`draw_over_results` keeps it over the
  card's scrim): at the top of the felt, or on a wide window in the
  buttons' column, where the name sits on a line of its own over the
  result.

Tests (`src/games/xi_dach.rs`): the server's limits are the engine's
constants; 60 runs played by taps score the engine's tally, and after every
frame the client's table is the replay of its own moves (it changes only
through `apply`), and their end reason is whole; cards slide, the
dealer's turn and the chips move, each under 0.2 s and not at all under
reduced motion; a settled hand names what decided it and plays its sound;
the harness's deals open on a xì dách and on a ngũ linh; the app bar says
what a run is before the first Deal; Play again starts a fresh run and the
card keeps the session's best; a run that runs out of
chips ends early, lost, and says after how many hands; the quickest
possible taps never win faster than the pacing allows (4.5 s: every deal
of every run is checked to come a guard after the one before), which is at
least the server's shortest win (over 1,500 runs the quickest win took
8.6 s; the 10.2 s measured for #198 predates the 0.25 s Hit guard and
counted the 2 s hold); a run is over on the frame its last hand settles
and running on every frame before, some of the forty ending early for lack
of chips; the cards turn, then the hand sounds once, and the run's last
hand leaves the moment to the hub; the card is titled ahead, level or
behind; a Hit in the guard after Deal draws nothing, Stand waits
for 16, a bounced second Hit draws no card, a second tap where Stand was
does not deal, and a press held through the guard does not fire; a listed
run would be ranked except in a test run; a hand says when its ace counts
1; the first screen's line holds the engine's numbers; every result ink
reads at 4.5:1 on its plate over both felts; every button label, line and
target fits, 44 px or more, at the harness's sizes and the hub's test
windows with and without notch margins, in both languages. The hub's own
tests hold that every game is listed and its runs take a ticket, that a
Xì dách test run takes none and reports none, that a finished run is
reported at once and its card comes 2.5 s later while every other game
keeps the hub's wait, that the hub sounds a rising score for every game
but this one, that a press held through a leave deals nothing, and that
the last hand's result stays clear of the results card. `src/online.rs`
tests the hold of a won finish.

## How cards look (`src/cards_art.rs`)

- **Cards**: white cards, grey edge, soft shadow; rank (drawn as
  strokes, about 28% of the card's width, crisp at any pixel ratio and
  using no font atlas) and suit top left and turned bottom right; the usual
  pip layouts for 2 to 10, a large centre suit on aces; J, Q and K are our
  own design (a framed cream panel, a crown, an arched tiara or a plumed
  cap at both ends, the letter between two suit marks). Red and black, or
  the 4-colour deck (diamonds blue, clubs green).
- **The back** (every felt): a field of small diamonds framed in the
  face's colour, and in the middle our four-point spark in a gold ring.
- **The table** (`src/table.rs`, both games, offline and online): a felt
  with rounded corners (in portrait the far corners round, the near ones
  tight), lit from a little above its middle, a quiet 6-unit bumper round
  its edge and a soft three-layer shadow; one mesh per size and colour,
  built once and kept. Felts: Xanh lá (green, default) and Xanh biển
  (blue). Seats sit in a quiet porthole ringed in their own muted hue,
  names on a plain plate; whose turn it is gets the accent ring. A card
  table stands on the hub's one background (`theme::BG`).
- **Buttons** (`src/kit.rs`): one style at every card table and entry
  screen: the main action on the accent with a lip under it, everything
  else quiet, a step that gives something up with its label in the warning
  colour. They fire on release over the button they went down on and sink
  a little while held.
- **App bar** (`hud::app_bar`): the arcade HUD is gone from the tables and
  their entry screens: back, "Tiến lên" or "Poker" with the room (or room
  code) and the hand under it, the session as a chip, and ⋯ for back to
  the table, sound, music and leave. An online table goes on under the ⋯
  sheet; leaving a hand in play by the back button, Esc or the leave row asks
  first (a second Back leaves at once), and the seat is kept.
- **Settings**: Felt (Green, Blue), Drag (Move,
  Select; "Kéo bài: Xếp / Chọn", Tiến lên only), 4-colour deck, flip my
  cards (Poker only); stored as `cards.red_felt` (1: blue;
  the key keeps the name of the felt it replaced), `cards.drag` (1:
  select), `cards.four`,
  `cards.flip2` (0 never set and 1 on, 2 off). Test runs can pin them with
  `?felt=1`, `?drag=1`, `?four=1`, `?flip=0`. The Neon look and the glow
  pass are gone: a browser that stored `cards.neon` or `fx.glow` loads as
  any other, since neither key is read.
- **Feel**: picked cards glide up with a bright edge; in Tiến lên the cards
  in no legal play dim on your turn; Poker cards turn over as they come;
  stars on a win. Reduced motion snaps flights, flips and lifts. A refused
  play shakes the picked cards and the amber reason line (out 6, back 4,
  out 2 over 240 ms; not under reduced motion). "Rung" (Vibration,
  `ui.vibrate`, on unless switched off; disabled where the browser cannot
  vibrate, as on iOS) buzzes when the turn comes (25 ms), on the player's
  play (12), a refusal (12-40-12), a chop (20-40-30), first place (40) and
  five seconds left (15); never on card taps.
- **Arranging the hand** (Tiến lên): hold or drag a card to move it; SORT
  cycles suit, combinations and rank, the cards sliding to their places
  (220 ms, 12 ms apart; a SORT during the slide sorts at once, and a sort
  that changes nothing does not slide). A drag ends at the place under the
  finger. With Drag: Select, a sideways drag picks the cards it crosses
  instead (or drops them, when it starts on a picked card). The order lives
  only in the client; online the move still sends just the chosen cards.
- **Hint** (Tiến lên): the first press picks the Normal bot's move (a pass
  says why), each next press the next play the bots would consider (none
  that leaves only 2s under cấm về bằng heo): plain plays before bombs,
  the lower top card first, at the same top card the longer play (the order
  of DeskPark's hint, MIT; no code taken). The button reads "Hint 2/5"; a
  change at the table or a pick of the player's own starts again. Newly
  hinted cards rise 25 ms apart.
- Browser screens: `tien_len-classic` and `tien_len-four` (blue felt),
  the same for `poker`, at every size; `settings-cards`.

## Screenshots

From the browser check on 07733c8 (headless Chromium, SwiftShader):
`docs/screenshots/tien-len-rooms.png`, `tien-len.png`, `tien-len-lost.png`
(desktop), `phone-portrait-tien-len-rooms.png`, `phone-portrait-tien-len.png`,
`phone-landscape-tien-len.png`, `tablet-portrait-tien-len.png`; the lobby with
the new card in `menu-all-games.png` and `phone-portrait-menu-all-games.png`.
