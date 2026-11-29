//! Tiến lên, southern rules, for four players (two or three at an online
//! table whose host leaves seats empty: [`Table::new_seated`]).
//!
//! The rules in short (the full list, with every variant chosen, is in
//! `docs/cards.md`):
//!
//! - 52 cards, 13 each. Cards rank 3 (lowest) ... K, A, 2 (highest); within
//!   a rank ♠ < ♣ < ♦ < ♥.
//! - Combinations: single, pair, triple, four of a kind, straight (three or
//!   more consecutive ranks, never a 2), consecutive pairs (three or more
//!   pairs of consecutive ranks, never 2s).
//! - A play beats the one on the table when it is the same kind and length
//!   and its highest card is higher; or when it is a "chop" (see [`beats`]).
//! - Whoever passes is out of the round until someone takes it; the last
//!   player to play then leads anything. In the first hand the lowest card
//!   (the 3♠ unless someone has won outright) leads and must be in the play.
//! - Players leave the hand as they run out of cards; their order is the
//!   ranking. The hand is over when one player is left.

use crate::card::{deal, Card, CardSet, Rank};
use crate::game::{Game, Settlement};
use crate::rng::Rng;
use alloc::vec::Vec;

pub const SEATS: usize = 4;
pub const HAND: usize = 13;

/// The kind of a combination.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Hash)]
pub enum Kind {
    Single,
    Pair,
    Triple,
    /// Four of a kind (tứ quý).
    Quad,
    /// Three or more consecutive ranks, any suits, no 2 (sảnh).
    Straight,
    /// Three or more pairs of consecutive ranks, no 2s (đôi thông).
    Pairs,
}

/// A valid combination: its kind, how many ranks it spans (1 for singles,
/// pairs, triples and quads; the number of ranks for straights and
/// consecutive pairs) and its highest card, which decides between two
/// combinations of the same kind and length.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Hash)]
pub struct Combo {
    pub kind: Kind,
    pub len: u8,
    pub top: Card,
}

impl Combo {
    /// True for the combinations that can chop a 2: four of a kind and
    /// three or more consecutive pairs.
    pub fn is_bomb(self) -> bool {
        self.kind == Kind::Quad || self.kind == Kind::Pairs
    }

    /// True when this is a single 2, a pair of 2s or a triple of 2s.
    pub fn is_twos(self) -> bool {
        self.top.rank() == Rank::TWO && matches!(self.kind, Kind::Single | Kind::Pair | Kind::Triple)
    }
}

/// Whether `new` beats `old` as a bomb on 2s or on another bomb: the shape
/// of a chop. At the table a play on a bomb is a chop ("chặt") only when
/// that bomb was itself chopping (a chain); a higher bomb on a bomb that
/// was led is an ordinary play. [`Table::apply`] applies that rule.
pub fn is_chop(new: Combo, old: Combo) -> bool {
    new.is_bomb() && (old.is_twos() || old.is_bomb()) && beats(new, old)
}

/// What chopped or left-over cards are worth in settlement units: a black
/// 2 (♠ ♣) 1, a red 2 (♦ ♥) 2; three consecutive pairs 3, four of a kind
/// 4, n consecutive pairs (n >= 4) n + 1. Other plays are worth nothing.
pub fn penalty(cards: CardSet, combo: Combo) -> i32 {
    if combo.is_twos() {
        return cards.iter().map(|c| if c.suit().is_red() { 2 } else { 1 }).sum();
    }
    match combo.kind {
        Kind::Quad => 4,
        Kind::Pairs if combo.len >= 4 => combo.len as i32 + 1,
        Kind::Pairs => 3,
        _ => 0,
    }
}

/// What 2s and bombs left in a hand are worth ("thối"): every 2, then four
/// of a kinds, then the longest runs of three or more pairs in what is left.
pub fn leftover(hand: CardSet) -> i32 {
    let mut value: i32 = hand.of_rank(Rank::TWO).iter().map(|c| if c.suit().is_red() { 2 } else { 1 }).sum();
    let mut rest = hand.minus(hand.of_rank(Rank::TWO));
    for r in 0..12u8 {
        if rest.count_rank(Rank(r)) == 4 {
            value += 4;
            rest = rest.minus(rest.of_rank(Rank(r)));
        }
    }
    let counts = rank_counts(rest);
    let mut r = 0;
    while r < 12 {
        let start = r;
        while r < 12 && counts[r] >= 2 {
            r += 1;
        }
        let n = r - start;
        if n >= 3 {
            value += if n >= 4 { n as i32 + 1 } else { 3 };
        }
        r += 1;
    }
    value
}

/// Counts per rank, and the lowest and highest rank present.
fn rank_counts(cards: CardSet) -> [u8; 13] {
    let mut counts = [0u8; 13];
    for c in cards {
        counts[c.rank().0 as usize] += 1;
    }
    counts
}

/// What combination `cards` make, or `None` if they make none.
pub fn classify(cards: CardSet) -> Option<Combo> {
    let n = cards.len();
    let top = cards.highest()?;
    let low = cards.lowest()?;
    if low.rank() == top.rank() {
        let kind = match n {
            1 => Kind::Single,
            2 => Kind::Pair,
            3 => Kind::Triple,
            4 => Kind::Quad,
            _ => return None,
        };
        return Some(Combo { kind, len: 1, top });
    }
    if top.rank() == Rank::TWO {
        return None;
    }
    let counts = rank_counts(cards);
    let (lo, hi) = (low.rank().0 as usize, top.rank().0 as usize);
    let span = hi - lo + 1;
    let each = |k: u8| counts[lo..=hi].iter().all(|&c| c == k);
    if n >= 3 && span == n && each(1) {
        return Some(Combo { kind: Kind::Straight, len: n as u8, top });
    }
    if n >= 6 && span * 2 == n && each(2) {
        return Some(Combo { kind: Kind::Pairs, len: span as u8, top });
    }
    None
}

/// Whether `new` may be played on `old`.
///
/// The same kind and length with a higher top card always beats. Besides
/// that, the chops ("chặt"):
///
/// | On the table          | Beaten also by                                 |
/// | --------------------- | ---------------------------------------------- |
/// | a single 2            | three or more consecutive pairs, four of a kind |
/// | a pair of 2s          | four or more consecutive pairs, four of a kind  |
/// | three consecutive pairs | four of a kind, four or more consecutive pairs |
/// | four of a kind        | four or more consecutive pairs                  |
/// | n consecutive pairs (n >= 4) | more than n consecutive pairs           |
///
/// Nothing beats a triple of 2s.
pub fn beats(new: Combo, old: Combo) -> bool {
    if new.kind == old.kind && new.len == old.len {
        return new.top > old.top;
    }
    let two = old.top.rank() == Rank::TWO;
    match (old.kind, new.kind) {
        (Kind::Single, Kind::Pairs) if two => new.len >= 3,
        (Kind::Single, Kind::Quad) if two => true,
        (Kind::Pair, Kind::Quad) if two => true,
        (Kind::Pair, Kind::Pairs) if two => new.len >= 4,
        (Kind::Pairs, Kind::Quad) => old.len == 3,
        (Kind::Pairs, Kind::Pairs) => new.len > old.len && new.len >= 4,
        (Kind::Quad, Kind::Pairs) => new.len >= 4,
        _ => false,
    }
}

/// A hand won outright at the deal ("tới trắng").
#[derive(Clone, Copy, PartialEq, Eq, Debug, PartialOrd, Ord)]
pub enum Instant {
    /// Four 3s, first hand of a game only.
    FourThrees,
    /// Six pairs of any ranks (four of a kind counts as two pairs).
    SixPairs,
    /// Five pairs of consecutive ranks, no 2s.
    FivePairs,
    /// All four 2s.
    FourTwos,
    /// One card of every rank from 3 to A (the dragon, "sảnh rồng").
    Dragon,
}

/// The best outright win in a 13-card hand, if there is one.
pub fn instant_win(hand: CardSet, first_hand: bool) -> Option<Instant> {
    if hand.len() != HAND {
        return None;
    }
    let counts = rank_counts(hand);
    if counts[..12].iter().all(|&c| c >= 1) {
        return Some(Instant::Dragon);
    }
    if counts[12] == 4 {
        return Some(Instant::FourTwos);
    }
    if (0..=7).any(|s| counts[s..s + 5].iter().all(|&c| c >= 2)) {
        return Some(Instant::FivePairs);
    }
    if counts.iter().map(|&c| c / 2).sum::<u8>() >= 6 {
        return Some(Instant::SixPairs);
    }
    if first_hand && counts[0] == 4 {
        return Some(Instant::FourThrees);
    }
    None
}

/// Choices a table can be dealt with.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Rules {
    /// Check the deal for outright wins.
    pub instant_wins: bool,
    /// After an outright win the other three play on for 2nd to 4th (the
    /// arcade's practice table); otherwise the hand ends at once, as at an
    /// online table.
    pub play_on: bool,
}

impl Default for Rules {
    /// The rules of an online table.
    fn default() -> Self {
        Rules { instant_wins: true, play_on: false }
    }
}

impl Rules {
    /// The arcade's practice table against bots.
    pub const PRACTICE: Rules = Rules { instant_wins: true, play_on: true };
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Move {
    Play(CardSet),
    Pass,
}

/// Why a move was refused.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Refusal {
    HandOver,
    NotYourTurn,
    /// The play is empty or holds cards the player does not have.
    NotInHand,
    /// The cards make no combination.
    NotACombination,
    /// The first play of the game must include this card.
    MustInclude(Card),
    /// The play does not beat what is on the table (wrong kind, length or
    /// too low).
    DoesNotBeat,
    /// The player leads the round and must play something.
    CannotPassLead,
}

/// The play on top of the current round.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Trick {
    pub combo: Combo,
    pub cards: CardSet,
    pub by: u8,
}

/// What a move did, for the table's display.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub struct Outcome {
    /// The play chopped: a bomb on 2s, or a bomb on a bomb that was itself
    /// chopping. A bomb on a led bomb is not a chop.
    pub chop: bool,
    /// The player ran out of cards and finished in this place (1 to 4).
    pub finished: Option<u8>,
    /// Everyone else passed: this seat won the round.
    pub round_won_by: Option<u8>,
    /// The last player was placed and the hand is over.
    pub hand_over: bool,
}

/// One hand of Tiến lên.
#[derive(Clone, Debug)]
pub struct Table {
    pub hands: [CardSet; SEATS],
    /// Whose turn it is.
    pub turn: u8,
    /// What is on the table in this round; `None` when `turn` leads.
    pub trick: Option<Trick>,
    /// Who has passed in this round.
    pub passed: [bool; SEATS],
    /// Seats in the order they ran out of cards; the outright winner, if
    /// any, first. Full (four seats) once the hand is over.
    pub finish: Vec<u8>,
    /// The first play of a first hand must include this card.
    pub must_include: Option<Card>,
    /// Every card played so far.
    pub played: CardSet,
    /// An outright win at the deal.
    pub instant: Option<(u8, Instant)>,
    /// Plays made in this hand.
    pub plays: u32,
    /// Chops in the current round: the last chopper, the last chopped, and
    /// the value of everything chopped in the chain so far. Settled when
    /// the round ends: the last one chopped pays it all ("chặt chồng").
    pub chain: Option<(u8, u8, i32)>,
    /// Chops settled so far in this hand, in units, per seat.
    pub chops: [i32; SEATS],
    /// Every accepted move of the hand, in order: public information.
    pub history: Vec<(u8, Move)>,
    /// Seats dealt into this hand (all four, or two or three at an online
    /// table with empty seats). A seat not dealt in holds no cards, never
    /// has a turn and takes no place.
    pub seated: [bool; SEATS],
}

/// What one seat may know of the table: its own hand, and what everyone
/// sees. A server sends each player only their view. Built by
/// [`Table::view`]; it never holds a card of another player's hand.
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct SeatView {
    pub seat: u8,
    pub hand: CardSet,
    pub cards_left: [u8; SEATS],
    pub turn: u8,
    pub trick: Option<Trick>,
    pub passed: [bool; SEATS],
    pub finish: Vec<u8>,
    /// The card this seat's first play must include, if it is this seat's
    /// turn to make the first play of a game.
    pub must_include: Option<Card>,
    pub played: CardSet,
    pub history: Vec<(u8, Move)>,
    pub instant: Option<(u8, Instant)>,
    pub over: bool,
}

impl Table {
    /// The first hand of a game: deals from `seed`; the lowest card leads.
    pub fn deal(seed: u64, rules: Rules) -> Table {
        Table::deal_seated(seed, None, [true; SEATS], rules)
    }

    /// A hand for the seats in `seated` (two to four of them): the deck is
    /// dealt as for four, 13 cards to every seat, and the hands of seats
    /// not dealt in stay out of play, unseen by anyone. With all four
    /// seated this is [`Table::deal`] (with a starter).
    pub fn deal_seated(seed: u64, starter: Option<u8>, seated: [bool; SEATS], rules: Rules) -> Table {
        let seated = if seated.iter().filter(|&&x| x).count() < 2 { [true; SEATS] } else { seated };
        let hands = deal(&mut Rng::new(seed), SEATS, HAND);
        let hands = core::array::from_fn(|s| if seated[s] { hands[s] } else { CardSet::EMPTY });
        Table::new_seated(hands, seated, starter, rules)
    }

    /// A hand from given cards. `starter` is the winner of the previous
    /// hand, who leads anything; `None` for the first hand of a game, where
    /// the holder of the lowest card leads and must play it.
    pub fn new(hands: [CardSet; SEATS], starter: Option<u8>, rules: Rules) -> Table {
        Table::new_seated(hands, [true; SEATS], starter, rules)
    }

    /// [`Table::new`] for the seats in `seated` only (fewer than two count
    /// as all four). The holder of the lowest card dealt leads the first
    /// hand (the 3♠ may be undealt); a starter not dealt in hands the lead
    /// to the next seat that is.
    pub fn new_seated(hands: [CardSet; SEATS], seated: [bool; SEATS], starter: Option<u8>, rules: Rules) -> Table {
        let seated = if seated.iter().filter(|&&x| x).count() < 2 { [true; SEATS] } else { seated };
        let hands = core::array::from_fn(|s| if seated[s] { hands[s] } else { CardSet::EMPTY });
        let mut t = Table {
            hands,
            turn: 0,
            trick: None,
            passed: [false; SEATS],
            finish: Vec::new(),
            must_include: None,
            played: CardSet::EMPTY,
            instant: None,
            plays: 0,
            chain: None,
            chops: [0; SEATS],
            history: Vec::new(),
            seated,
        };
        if rules.instant_wins {
            let first = starter.is_none();
            let mut best: Option<(u8, Instant)> = None;
            // Ties go to the first seat in turn order from the starter.
            let from = starter.unwrap_or_else(|| t.holder_of_lowest());
            for k in 0..SEATS as u8 {
                let s = (from + k) % SEATS as u8;
                if !seated[s as usize] {
                    continue;
                }
                if let Some(w) = instant_win(hands[s as usize], first) {
                    if best.is_none_or(|(_, b)| w > b) {
                        best = Some((s, w));
                    }
                }
            }
            if let Some((s, w)) = best {
                t.instant = Some((s, w));
                t.finish.push(s);
                if !rules.play_on {
                    // The hand is over; the others are listed in turn order.
                    for k in 1..SEATS as u8 {
                        let o = (s + k) % SEATS as u8;
                        if seated[o as usize] {
                            t.finish.push(o);
                        }
                    }
                    t.turn = (s + 1) % SEATS as u8;
                    return t;
                }
            }
        }
        match starter {
            Some(s) if !t.is_out(s) => t.turn = s,
            Some(s) => t.turn = t.next_in(s),
            None => {
                t.turn = t.holder_of_lowest();
                t.must_include = t.lowest_in_play();
            }
        }
        t
    }

    fn lowest_in_play(&self) -> Option<Card> {
        (0..SEATS as u8)
            .filter(|&s| !self.is_out(s))
            .filter_map(|s| self.hands[s as usize].lowest())
            .min()
    }

    fn holder_of_lowest(&self) -> u8 {
        let low = self.lowest_in_play();
        (0..SEATS as u8)
            .find(|&s| !self.is_out(s) && low.is_some_and(|c| self.hands[s as usize].contains(c)))
            .unwrap_or(0)
    }

    /// Placed, or not dealt into this hand.
    pub fn is_out(&self, seat: u8) -> bool {
        !self.seated[seat as usize] || self.finish.contains(&seat)
    }

    /// Seats dealt into this hand.
    pub fn players(&self) -> usize {
        self.seated.iter().filter(|&&x| x).count()
    }

    pub fn is_over(&self) -> bool {
        self.finish.len() >= self.players()
    }

    pub fn cards_left(&self, seat: u8) -> usize {
        self.hands[seat as usize].len()
    }

    /// The place (1 to 4) a seat finished in, once it has.
    pub fn place(&self, seat: u8) -> Option<u8> {
        self.finish.iter().position(|&s| s == seat).map(|i| i as u8 + 1)
    }

    /// The next seat after `seat` still holding cards.
    fn next_in(&self, seat: u8) -> u8 {
        (1..=SEATS as u8).map(|k| (seat + k) % SEATS as u8).find(|&s| !self.is_out(s)).unwrap_or(seat)
    }

    /// The next seat after `seat` still in this round, if any.
    fn next_to_act(&self, seat: u8) -> Option<u8> {
        (1..SEATS as u8)
            .map(|k| (seat + k) % SEATS as u8)
            .find(|&s| !self.is_out(s) && !self.passed[s as usize])
    }

    /// Whether `seat` may make `mv` now, and if not, why.
    pub fn check(&self, seat: u8, mv: Move) -> Result<(), Refusal> {
        if self.is_over() {
            return Err(Refusal::HandOver);
        }
        if seat != self.turn {
            return Err(Refusal::NotYourTurn);
        }
        let cards = match mv {
            Move::Pass => {
                return if self.trick.is_some() { Ok(()) } else { Err(Refusal::CannotPassLead) };
            }
            Move::Play(cards) => cards,
        };
        if cards.is_empty() || !cards.is_subset(self.hands[seat as usize]) {
            return Err(Refusal::NotInHand);
        }
        let combo = classify(cards).ok_or(Refusal::NotACombination)?;
        if let Some(c) = self.must_include {
            if !cards.contains(c) {
                return Err(Refusal::MustInclude(c));
            }
        }
        match self.trick {
            Some(t) if !beats(combo, t.combo) => Err(Refusal::DoesNotBeat),
            _ => Ok(()),
        }
    }

    /// Makes a move, or refuses it and changes nothing.
    pub fn apply(&mut self, seat: u8, mv: Move) -> Result<Outcome, Refusal> {
        self.check(seat, mv)?;
        let mut out = Outcome::default();
        self.history.push((seat, mv));
        match mv {
            Move::Pass => {
                self.passed[seat as usize] = true;
            }
            Move::Play(cards) => {
                let combo = classify(cards).expect("checked");
                // A chop: a bomb on 2s, or on a bomb that was itself chopping.
                let chained = self.chain.is_some();
                if let Some(t) = self.trick.filter(|t| is_chop(combo, t.combo) && (t.combo.is_twos() || chained)) {
                    out.chop = true;
                    let before = self.chain.map_or(0, |c| c.2);
                    self.chain = Some((seat, t.by, before + penalty(t.cards, t.combo)));
                }
                self.hands[seat as usize] = self.hands[seat as usize].minus(cards);
                self.played = self.played.union(cards);
                self.trick = Some(Trick { combo, cards, by: seat });
                self.must_include = None;
                self.plays += 1;
                if self.hands[seat as usize].is_empty() {
                    self.finish.push(seat);
                    out.finished = Some(self.finish.len() as u8);
                    let left: Vec<u8> = (0..SEATS as u8).filter(|&s| !self.is_out(s)).collect();
                    if left.len() == 1 {
                        self.finish.push(left[0]);
                        self.trick = None;
                        self.settle_chain();
                        out.hand_over = true;
                        return Ok(out);
                    }
                }
            }
        }
        // The round goes on until play comes back to whoever made the last
        // play, or no one else is left in it.
        match self.next_to_act(seat).filter(|&n| self.trick.is_none_or(|t| t.by != n)) {
            Some(next) => self.turn = next,
            None => {
                // Everyone else has passed (or is out): the round is won.
                let winner = self.trick.map_or(seat, |t| t.by);
                out.round_won_by = Some(winner);
                self.trick = None;
                self.settle_chain();
                self.passed = [false; SEATS];
                self.turn = if self.is_out(winner) { self.next_in(winner) } else { winner };
            }
        }
        Ok(out)
    }

    /// Every move `seat` may make now. Plays are listed once per distinct
    /// outcome: for straights and consecutive pairs, the cards below the
    /// top rank are the lowest of their rank (the choice of those suits
    /// never changes what the play beats). Any play [`Table::check`]
    /// accepts has an entry here of the same kind, length and top card.
    pub fn legal_moves(&self, seat: u8) -> Vec<Move> {
        let mut moves = Vec::new();
        if self.is_over() || seat != self.turn {
            return moves;
        }
        for p in plays(self.hands[seat as usize]) {
            if self.check(seat, Move::Play(p)).is_ok() {
                moves.push(Move::Play(p));
            }
        }
        if self.trick.is_some() {
            moves.push(Move::Pass);
        }
        moves
    }

    /// What `seat` may see; see [`SeatView`].
    pub fn view(&self, seat: u8) -> SeatView {
        SeatView {
            seat,
            hand: self.hands[seat as usize],
            cards_left: core::array::from_fn(|s| self.hands[s].len() as u8),
            turn: self.turn,
            trick: self.trick,
            passed: self.passed,
            finish: self.finish.clone(),
            must_include: self.must_include.filter(|&c| self.hands[seat as usize].contains(c)),
            played: self.played,
            history: self.history.clone(),
            instant: self.instant,
            over: self.is_over(),
        }
    }

    /// Auto-finish ("về"): the next play of a finish that cannot fail, for
    /// the seat to move, or `None`. Either the whole hand is one play the
    /// table accepts now (the seat goes out with it), or the hand splits
    /// into plays none of the other players still in can beat with what they
    /// hold, the first accepted now: the others can only pass, so the seat
    /// takes every round and leads the next play until it is out. Needs
    /// every hand, so only a server or the offline engine may ask; a
    /// client of an online table never can. The search is bounded; past
    /// the bound it answers `None` (no auto-finish, never a wrong one).
    pub fn auto_finish(&self, seat: u8) -> Option<CardSet> {
        if self.is_over() || seat != self.turn {
            return None;
        }
        let hand = self.hands[seat as usize];
        if self.check(seat, Move::Play(hand)).is_ok() {
            return Some(hand);
        }
        let others: Vec<CardSet> = (0..SEATS as u8).filter(|&s| s != seat && !self.is_out(s)).map(|s| self.hands[s as usize]).collect();
        let safe = |p: CardSet| classify(p).is_some_and(|c| others.iter().all(|&o| !can_beat(o, c)));
        let mut budget = 2_000u32;
        plays(hand).into_iter().find(|&p| self.check(seat, Move::Play(p)).is_ok() && safe(p) && clears(hand.minus(p), &safe, &mut budget))
    }

    fn settle_chain(&mut self) {
        if let Some((chopper, chopped, value)) = self.chain.take() {
            self.chops[chopped as usize] -= value;
            self.chops[chopper as usize] += value;
        }
    }

    /// The cards `seat` cannot see, as one set: what a player who counts
    /// cards knows (the deck less their own hand, the cards played and an
    /// outright winner's shown hand). With all four seated these are the
    /// hands of the others still in play; with fewer, the undealt cards
    /// too, since nobody knows which those are. It says nothing about who
    /// holds what.
    pub fn unseen(&self, seat: u8) -> CardSet {
        if self.players() == SEATS {
            return (0..SEATS as u8)
                .filter(|&s| s != seat && !self.is_out(s))
                .fold(CardSet::EMPTY, |u, s| u.union(self.hands[s as usize]));
        }
        let seen = (0..SEATS as u8)
            .filter(|&s| s == seat || self.finish.contains(&s))
            .fold(self.played, |u, s| u.union(self.hands[s as usize]));
        crate::card::FULL_DECK.minus(seen)
    }
}

/// Units for finishing 1st to 4th: 4th pays 1st two, 3rd pays 2nd one.
/// With three players last pays 1st two and 2nd neither pays nor takes;
/// with two the loser pays the winner two.
pub const PLACE_UNITS: [i32; SEATS] = [2, 1, -1, -2];
/// Units each other player pays an outright winner.
pub const INSTANT_UNITS: i32 = 2;

impl Game for Table {
    type Move = Move;
    type Refusal = Refusal;
    type Outcome = Outcome;

    fn seats(&self) -> usize {
        SEATS
    }

    fn may_act(&self, seat: u8) -> bool {
        !self.is_over() && self.turn == seat
    }

    fn legal_moves(&self, seat: u8) -> Vec<Move> {
        Table::legal_moves(self, seat)
    }

    fn check(&self, seat: u8, mv: Move) -> Result<(), Refusal> {
        Table::check(self, seat, mv)
    }

    fn apply(&mut self, seat: u8, mv: Move) -> Result<Outcome, Refusal> {
        Table::apply(self, seat, mv)
    }

    fn is_over(&self) -> bool {
        Table::is_over(self)
    }

    fn hand(&self, seat: u8) -> CardSet {
        self.hands[seat as usize]
    }

    /// Places ([`PLACE_UNITS`]), chops (the last one chopped in a round
    /// pays the chopper the [`penalty`] of everything chopped in it), and
    /// left-overs (last place pays 1st the [`leftover`] value of the 2s and
    /// bombs still in hand). An outright winner instead takes
    /// [`INSTANT_UNITS`] from each of the others, and nothing else counts.
    fn settlement(&self) -> Option<Settlement> {
        if !self.is_over() {
            return None;
        }
        let mut s = Settlement::new(SEATS);
        if let Some((w, _)) = self.instant {
            for other in (0..SEATS as u8).filter(|&o| o != w && self.seated[o as usize]) {
                s.pay(other, w, INSTANT_UNITS);
            }
            return Some(s);
        }
        let f = &self.finish;
        let last = f[f.len() - 1];
        s.pay(last, f[0], PLACE_UNITS[0]);
        if f.len() == SEATS {
            s.pay(f[2], f[1], PLACE_UNITS[1]);
        }
        for seat in 0..SEATS {
            s.units[seat] += self.chops[seat];
        }
        let left = leftover(self.hands[last as usize]);
        if left > 0 {
            s.pay(last, f[0], left);
        }
        Some(s)
    }
}

/// Whether `rest` splits into plays that are all `safe` (a partition is
/// searched by the play holding the lowest card first), within `budget` steps.
fn clears(rest: CardSet, safe: &impl Fn(CardSet) -> bool, budget: &mut u32) -> bool {
    let Some(low) = rest.lowest() else { return true };
    if *budget == 0 {
        return false;
    }
    *budget -= 1;
    plays(rest).into_iter().filter(|p| p.contains(low)).any(|p| safe(p) && clears(rest.minus(p), safe, budget))
}

/// The lowest `k` cards of a set.
fn lowest_k(set: CardSet, k: usize) -> CardSet {
    set.iter().take(k).fold(CardSet::EMPTY, CardSet::with)
}

/// Every subset of size `k` of a set of at most four cards.
fn subsets(set: CardSet, k: usize, out: &mut Vec<CardSet>) {
    let cards: Vec<Card> = set.iter().collect();
    let n = cards.len();
    for mask in 0u32..(1 << n) {
        if mask.count_ones() as usize == k {
            out.push((0..n).filter(|i| mask >> i & 1 == 1).fold(CardSet::EMPTY, |s, i| s.with(cards[i])));
        }
    }
}

/// Every combination that can be made from `hand`, once per distinct
/// outcome (see [`Table::legal_moves`]).
pub fn plays(hand: CardSet) -> Vec<CardSet> {
    let mut out = Vec::new();
    let counts = rank_counts(hand);
    for r in 0..13u8 {
        let of = hand.of_rank(Rank(r));
        for k in 1..=of.len() {
            subsets(of, k, &mut out);
        }
    }
    let mut tops = Vec::new();
    // Straights: ranks lo..=hi, at most an ace.
    for lo in 0..10usize {
        let mut base = CardSet::EMPTY;
        for hi in lo..12usize {
            if counts[hi] == 0 {
                break;
            }
            if hi - lo >= 2 {
                for top in hand.of_rank(Rank(hi as u8)) {
                    out.push(base.with(top));
                }
            }
            base = base.union(lowest_k(hand.of_rank(Rank(hi as u8)), 1));
        }
    }
    // Consecutive pairs.
    for lo in 0..10usize {
        let mut base = CardSet::EMPTY;
        for hi in lo..12usize {
            if counts[hi] < 2 {
                break;
            }
            if hi - lo >= 2 {
                tops.clear();
                subsets(hand.of_rank(Rank(hi as u8)), 2, &mut tops);
                for &pair in &tops {
                    out.push(base.union(pair));
                }
            }
            base = base.union(lowest_k(hand.of_rank(Rank(hi as u8)), 2));
        }
    }
    out
}

/// Whether some combination in `cards` beats `combo`. Used by bots to tell
/// whether a play can still be beaten by the cards they cannot see.
pub fn can_beat(cards: CardSet, combo: Combo) -> bool {
    plays(cards).into_iter().any(|p| classify(p).is_some_and(|c| beats(c, combo)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::game::Game;
    use alloc::format;

    fn set(s: &str) -> CardSet {
        CardSet::parse(s).unwrap_or_else(|| panic!("bad cards {s}"))
    }

    fn combo(s: &str) -> Combo {
        classify(set(s)).unwrap_or_else(|| panic!("{s} is not a combination"))
    }

    #[test]
    fn combinations_are_recognised() {
        assert_eq!(combo("7d").kind, Kind::Single);
        assert_eq!(combo("7d 7s").kind, Kind::Pair);
        assert_eq!(combo("7d 7s 7h").kind, Kind::Triple);
        assert_eq!(combo("7d 7s 7h 7c").kind, Kind::Quad);
        assert_eq!(combo("2d 2s").kind, Kind::Pair);
        let s = combo("3s 4h 5d");
        assert_eq!((s.kind, s.len, s.top), (Kind::Straight, 3, Card::parse("5d").unwrap()));
        assert_eq!(combo("10s Jh Qd Kc As").len, 5);
        let p = combo("3s 3h 4d 4c 5s 5h");
        assert_eq!((p.kind, p.len, p.top), (Kind::Pairs, 3, Card::parse("5h").unwrap()));
        assert_eq!(combo("Js Jh Qd Qc Ks Kh As Ad").len, 4);
    }

    #[test]
    fn non_combinations_are_refused() {
        for bad in [
            "3s 4s",             // two ranks, two cards
            "3s 4s 6s",          // a gap
            "Qs Ks As 2s",       // a 2 in a straight
            "Ks As 2s",          // a 2 in a straight
            "As 2s 3s",          // no wrapping
            "3s 3h 4d 4c",       // two pairs are not a combination
            "3s 3h 4d 4c 6s 6h", // a gap in the pairs
            "As Ah 2d 2c 3s 3h", // 2s in consecutive pairs
            "3s 3h 3d 4c 5s",    // a triple inside a straight
            "3s 3h 4d 4c 5s",    // pairs and a single
            "",
        ] {
            assert_eq!(classify(set(bad)), None, "{bad}");
        }
    }

    #[test]
    fn same_kind_compares_by_top_card_and_suit() {
        assert!(beats(combo("7h"), combo("7d")));
        assert!(!beats(combo("7d"), combo("7h")));
        assert!(beats(combo("2s"), combo("Ah")));
        assert!(beats(combo("7s 7h"), combo("7c 7d")), "the pair with the heart wins");
        assert!(!beats(combo("7s 7d"), combo("7c 7h")));
        assert!(beats(combo("8s 8c"), combo("7d 7h")));
        assert!(beats(combo("4s 5s 6h"), combo("4c 5c 6d")));
        assert!(beats(combo("5s 6s 7s"), combo("4c 5c 6h")));
        assert!(!beats(combo("4s 5s 6s 7s"), combo("4c 5c 6h")), "a longer straight is a different play");
        assert!(!beats(combo("4s 5s 6s"), combo("4c 5c 6h 7h")));
        assert!(!beats(combo("8s 8c"), combo("9d")), "a pair does not beat a single");
        assert!(!beats(combo("8s 8c 8d"), combo("9d 9s")));
    }

    #[test]
    fn chops_follow_the_table() {
        let three_pairs = combo("3s 3h 4d 4c 5s 5h");
        let four_pairs = combo("3s 3h 4d 4c 5s 5h 6s 6h");
        let five_pairs = combo("3s 3h 4d 4c 5s 5h 6s 6h 7c 7d");
        let quad = combo("9s 9h 9d 9c");
        let two = combo("2s");
        let pair_two = combo("2s 2c");
        assert!(beats(three_pairs, two));
        assert!(beats(quad, two));
        assert!(beats(four_pairs, two));
        assert!(!beats(three_pairs, pair_two), "three pairs do not beat a pair of 2s");
        assert!(beats(quad, pair_two));
        assert!(beats(four_pairs, pair_two));
        assert!(beats(quad, three_pairs));
        assert!(beats(four_pairs, three_pairs));
        assert!(beats(four_pairs, quad));
        assert!(beats(five_pairs, four_pairs));
        assert!(!beats(quad, four_pairs));
        assert!(!beats(three_pairs, quad));
        assert!(!beats(quad, combo("2s 2c 2d")), "nothing beats three 2s");
        assert!(!beats(four_pairs, combo("2s 2c 2d")));
        assert!(!beats(quad, combo("Ah")), "bombs chop 2s, not other singles");
        assert!(!beats(three_pairs, combo("As Ah")));
        assert!(beats(combo("10s 10h 10d 10c"), quad), "a higher four of a kind");
        assert!(beats(combo("4s 4h 5d 5c 6s 6h"), three_pairs));
    }

    #[test]
    fn instant_wins_are_found() {
        let dragon = set("3s 4s 5s 6s 7s 8s 9s 10s Js Qs Ks As 2h");
        assert_eq!(instant_win(dragon, false), Some(Instant::Dragon));
        let twos = set("2s 2c 2d 2h 3s 5d 7h 9c Jd Ks As 4h 8d");
        assert_eq!(instant_win(twos, false), Some(Instant::FourTwos));
        let five = set("4s 4h 5s 5h 6s 6h 7s 7h 8s 8h 10c Qd 2c");
        assert_eq!(instant_win(five, false), Some(Instant::FivePairs));
        let six = set("3s 3h 6s 6h 8s 8h 10s 10h Qc Qd 2s 2h Ac");
        assert_eq!(instant_win(six, false), Some(Instant::SixPairs));
        let quad_counts_twice = set("3s 3h 3d 3c 8s 8h 10s 10h Qc Qd Ks Kh Ac");
        assert_eq!(instant_win(quad_counts_twice, false), Some(Instant::SixPairs));
        let threes = set("3s 3h 3d 3c 5s 7h 9d Jc Ks 2d 4h 6c 8d");
        assert_eq!(instant_win(threes, true), Some(Instant::FourThrees));
        assert_eq!(instant_win(threes, false), None, "four 3s only win the first hand");
        let plain = set("3s 4h 6d 7c 9s 10h Qd Kc As 2d 9d 8c Jd");
        assert_eq!(instant_win(plain, true), None);
    }

    fn table(hands: [&str; 4], starter: Option<u8>) -> Table {
        Table::new([set(hands[0]), set(hands[1]), set(hands[2]), set(hands[3])], starter, Rules { instant_wins: false, play_on: false })
    }

    #[test]
    fn the_three_of_spades_leads_the_first_hand_and_must_be_played() {
        let t = Table::deal(1, Rules { instant_wins: false, play_on: false });
        let s = t.turn;
        assert!(t.hands[s as usize].contains(Card(0)), "the holder of 3s leads");
        assert_eq!(t.must_include, Some(Card(0)));
        let other = t.hands[s as usize].highest().unwrap();
        assert_eq!(t.check(s, Move::Play(CardSet::of(&[other]))), Err(Refusal::MustInclude(Card(0))));
        assert_eq!(t.check(s, Move::Pass), Err(Refusal::CannotPassLead));
        assert!(t.check(s, Move::Play(CardSet::of(&[Card(0)]))).is_ok());
        assert!(t.legal_moves(s).iter().all(|m| matches!(m, Move::Play(p) if p.contains(Card(0)))));
        assert_eq!(t.check((s + 1) % 4, Move::Play(CardSet::of(&[Card(0)]))), Err(Refusal::NotYourTurn));
    }

    #[test]
    fn a_later_hand_is_led_freely_by_the_last_winner() {
        let t = table(["3s 5d", "3c 5h", "4s 6d", "4c 6h"], Some(2));
        assert_eq!(t.turn, 2);
        assert_eq!(t.must_include, None);
        assert!(t.check(2, Move::Play(set("6d"))).is_ok());
    }

    #[test]
    fn passing_drops_a_player_from_the_round_and_the_last_player_leads() {
        let mut t = table(["3s 9d Kd", "4s 10d Kh", "5s Jd Ah", "6s Qd 2h"], None);
        assert_eq!(t.turn, 0);
        t.apply(0, Move::Play(set("3s"))).unwrap();
        t.apply(1, Move::Pass).unwrap();
        t.apply(2, Move::Play(set("5s"))).unwrap();
        t.apply(3, Move::Pass).unwrap();
        assert_eq!(t.turn, 0, "seat 1 passed and is skipped");
        assert_eq!(t.check(1, Move::Play(set("10d"))), Err(Refusal::NotYourTurn));
        t.apply(0, Move::Play(set("9d"))).unwrap();
        let out = t.apply(2, Move::Pass).unwrap();
        assert_eq!(out.round_won_by, Some(0));
        assert_eq!(t.turn, 0);
        assert!(t.trick.is_none());
        assert_eq!(t.passed, [false; 4], "a new round clears the passes");
        assert!(t.check(0, Move::Play(set("Kd"))).is_ok());
    }

    #[test]
    fn going_out_ranks_players_and_the_next_player_takes_an_orphan_round() {
        let mut t = table(["3s 2h", "4s 5s", "6s 7s", "8s 9s"], None);
        t.apply(0, Move::Play(set("3s"))).unwrap();
        t.apply(1, Move::Play(set("4s"))).unwrap();
        t.apply(2, Move::Pass).unwrap();
        t.apply(3, Move::Pass).unwrap();
        let out = t.apply(0, Move::Play(set("2h"))).unwrap();
        assert_eq!(out.finished, Some(1));
        assert_eq!(t.place(0), Some(1));
        // Seat 1 is still in the round and may answer; it cannot beat a 2.
        assert_eq!(t.turn, 1);
        let out = t.apply(1, Move::Pass).unwrap();
        assert_eq!(out.round_won_by, Some(0));
        assert_eq!(t.turn, 1, "the winner is out, the next seat in leads");
        t.apply(1, Move::Play(set("5s"))).unwrap();
        assert_eq!(t.place(1), Some(2));
        assert_eq!(t.turn, 2);
        t.apply(2, Move::Play(set("7s"))).unwrap();
        t.apply(3, Move::Play(set("9s"))).unwrap();
        t.apply(2, Move::Pass).unwrap();
        assert_eq!(t.turn, 3);
        t.apply(3, Move::Play(set("8s"))).unwrap();
        // 3 has run out; 2 is the only one left: last place, the hand is over.
        assert!(t.is_over());
        assert_eq!(t.finish, [0, 1, 3, 2]);
        assert_eq!(t.check(2, Move::Play(set("6s"))), Err(Refusal::HandOver));
    }

    #[test]
    fn a_chop_is_reported_and_chops_stack() {
        let mut t = table(["3s 2h Ks", "4s 4h 5s 5h 6s 6h", "9s 9h 9d 9c Qs", "7s 7h 8s 8h 10s 10h Js Jh"], Some(0));
        t.apply(0, Move::Play(set("2h"))).unwrap();
        let out = t.apply(1, Move::Play(set("4s 4h 5s 5h 6s 6h"))).unwrap();
        assert!(out.chop);
        assert_eq!(out.finished, Some(1));
        let out = t.apply(2, Move::Play(set("9s 9h 9d 9c"))).unwrap();
        assert!(out.chop, "four of a kind over three pairs");
        let out = t.apply(3, Move::Play(set("7s 7h 8s 8h 10s 10h Js Jh"))).unwrap_err();
        assert_eq!(out, Refusal::NotACombination, "7 8 10 J is not consecutive");
    }

    #[test]
    fn refusals_say_why() {
        let mut t = table(["3s 3h 5d 6d 7d", "4s 9h", "8s 10h", "Js Qh"], None);
        assert_eq!(t.check(0, Move::Play(set("4s"))), Err(Refusal::NotInHand));
        assert_eq!(t.check(0, Move::Play(CardSet::EMPTY)), Err(Refusal::NotInHand));
        assert_eq!(t.check(0, Move::Play(set("3s 5d"))), Err(Refusal::NotACombination));
        t.apply(0, Move::Play(set("3s 3h"))).unwrap();
        assert_eq!(t.check(1, Move::Play(set("9h"))), Err(Refusal::DoesNotBeat));
        assert!(t.apply(1, Move::Play(set("9h"))).is_err());
        assert_eq!(t.turn, 1, "a refused move changes nothing");
        assert_eq!(t.cards_left(1), 2);
    }

    #[test]
    fn an_instant_win_takes_first_place_and_the_rest_play_on() {
        let dragon = "3s 4s 5s 6s 7s 8s 9s 10s Js Qs Ks As 2h";
        let t = Table::new(
            [set(dragon), set("3c 4c 5c"), set("3d 4d 5d"), set("3h 4h 5h")],
            None,
            Rules::PRACTICE,
        );
        assert_eq!(t.instant, Some((0, Instant::Dragon)));
        assert_eq!(t.finish, [0]);
        assert_eq!(t.turn, 1, "the lowest card left (3c) leads");
        assert_eq!(t.must_include, Card::parse("3c"));
    }

    #[test]
    fn legal_moves_cover_straight_and_pair_runs_once_per_top_card() {
        let hand = set("3s 3h 4s 4d 5c 5h 6s");
        let ps = plays(hand);
        let straights: Vec<_> = ps.iter().filter(|p| classify(**p).unwrap().kind == Kind::Straight).collect();
        // 3-4-5 (tops 5c, 5h), 4-5-6 (top 6s), 3-4-5-6 (6s).
        assert_eq!(straights.len(), 4, "{straights:?}");
        let pairs: Vec<_> = ps.iter().filter(|p| classify(**p).unwrap().kind == Kind::Pairs).collect();
        assert_eq!(pairs.len(), 1);
        for p in &ps {
            assert!(classify(*p).is_some(), "{p:?}");
            assert!(p.is_subset(hand));
        }
        assert_eq!(format!("{:?}", set("3s 2h")), "[3s 2h]");
    }

    #[test]
    fn penalties_and_leftovers_follow_the_table() {
        assert_eq!(penalty(set("2s"), combo("2s")), 1);
        assert_eq!(penalty(set("2h"), combo("2h")), 2);
        assert_eq!(penalty(set("2c 2d"), combo("2c 2d")), 3);
        assert_eq!(penalty(set("3s 3h 4d 4c 5s 5h"), combo("3s 3h 4d 4c 5s 5h")), 3);
        assert_eq!(penalty(set("9s 9h 9d 9c"), combo("9s 9h 9d 9c")), 4);
        assert_eq!(penalty(set("3s 3h 4d 4c 5s 5h 6s 6h"), combo("3s 3h 4d 4c 5s 5h 6s 6h")), 5);
        assert_eq!(penalty(set("As"), combo("As")), 0);
        assert_eq!(leftover(set("2s 2h 9s 9h 9d 9c 3s")), 1 + 2 + 4);
        assert_eq!(leftover(set("4s 4h 5d 5c 6s 6h Kd")), 3);
        assert_eq!(leftover(set("4s 4h 5d 5c 6s 6h 7s 7h")), 5);
        assert_eq!(leftover(set("4s 4h 5d 5c Kd")), 0);
        assert!(is_chop(combo("9s 9h 9d 9c"), combo("2s")));
        assert!(is_chop(combo("10s 10h 10d 10c"), combo("9s 9h 9d 9c")), "a higher bomb over a bomb");
        assert!(!is_chop(combo("2h"), combo("2s")));
        assert!(!is_chop(combo("9s 9h 9d 9c"), combo("Ah")), "not a legal play at all");
    }

    #[test]
    fn a_hand_settles_places_chops_and_leftovers() {
        // 0 leads 2h, 1 chops with three pairs, 2 chops that with four of a
        // kind: 2 pays nobody, 1 pays 2 for the 2 (2) and the pairs (3).
        let mut t = table(
            ["2h 3d", "4s 4h 5d 5c 6s 6h Jd", "9s 9h 9d 9c 7c", "2s Ks Qd Kh 10c 10d 3c 8h 8d"],
            Some(0),
        );
        t.apply(0, Move::Play(set("2h"))).unwrap();
        assert!(t.apply(1, Move::Play(set("4s 4h 5d 5c 6s 6h"))).unwrap().chop);
        assert!(t.apply(2, Move::Play(set("9s 9h 9d 9c"))).unwrap().chop);
        t.apply(3, Move::Pass).unwrap();
        t.apply(0, Move::Pass).unwrap();
        let out = t.apply(1, Move::Pass).unwrap();
        assert_eq!(out.round_won_by, Some(2));
        assert_eq!(t.chops, [0, -5, 5, 0]);
        // 2 goes out first, then 0, then 1; 3 is last with a black 2 left.
        t.apply(2, Move::Play(set("7c"))).unwrap();
        t.apply(3, Move::Play(set("Ks"))).unwrap();
        t.apply(0, Move::Pass).unwrap();
        t.apply(1, Move::Pass).unwrap();
        t.apply(3, Move::Play(set("3c"))).unwrap();
        t.apply(0, Move::Play(set("3d"))).unwrap();
        t.apply(1, Move::Play(set("Jd"))).unwrap();
        assert!(t.is_over());
        assert_eq!(t.finish, [2, 0, 1, 3]);
        let s = t.settlement().unwrap();
        // Places: 3 pays 2 two, 1 pays 0 one. Chops: 1 pays 2 five.
        // Left-over: 3 holds a black 2 (1) and pays 2.
        assert_eq!(s.units, alloc::vec![1, -6, 2 + 5 + 1, -3]);
        assert!(s.is_balanced());
    }

    #[test]
    fn a_higher_bomb_on_a_led_bomb_is_not_a_chop() {
        let mut t = table(["3s 3h 4d 4c 5s 5h 9d", "6s 6h 7d 7c 8s 8h Kd", "Js", "Qs"], Some(0));
        t.apply(0, Move::Play(set("3s 3h 4d 4c 5s 5h"))).unwrap();
        let out = t.apply(1, Move::Play(set("6s 6h 7d 7c 8s 8h"))).unwrap();
        assert!(!out.chop, "three pairs over led three pairs is an ordinary play");
        assert_eq!(t.chain, None);
        // But on a bomb that chopped a 2, the same play is a chop.
        let mut t = table(["2h 9d", "3s 3h 4d 4c 5s 5h Kd", "6s 6h 7d 7c 8s 8h Js", "Qs"], Some(0));
        t.apply(0, Move::Play(set("2h"))).unwrap();
        assert!(t.apply(1, Move::Play(set("3s 3h 4d 4c 5s 5h"))).unwrap().chop);
        assert!(t.apply(2, Move::Play(set("6s 6h 7d 7c 8s 8h"))).unwrap().chop);
        assert_eq!(t.chain, Some((2, 1, 2 + 3)));
    }

    #[test]
    fn a_seat_view_shows_its_own_hand_and_public_play_only() {
        let mut t = table(["3s 2h 9d", "4s 5s", "6s 7s", "8s 10s"], None);
        t.apply(0, Move::Play(set("3s"))).unwrap();
        t.apply(1, Move::Play(set("5s"))).unwrap();
        let v = t.view(2);
        assert_eq!(v.hand, set("6s 7s"));
        assert_eq!(v.cards_left, [2, 1, 2, 2]);
        assert_eq!(v.history, alloc::vec![(0, Move::Play(set("3s"))), (1, Move::Play(set("5s")))]);
        assert_eq!(v.played, set("3s 5s"));
        assert_eq!(v.turn, 2);
        assert_eq!(table(["3s 4h", "5s", "6s", "7s"], None).view(1).must_include, None, "seat 1 is not told who holds the 3s");
    }

    #[test]
    fn auto_finish_plays_a_whole_hand_or_a_sure_run_out() {
        let r = Rules { instant_wins: false, play_on: false };
        // The whole hand is one play that beats the table: go out with it.
        let mut t = Table::new([set("9s 9h"), set("3s 4s 5d"), set("Kd"), set("Ah")], Some(1), r);
        t.apply(1, Move::Play(set("3s"))).unwrap();
        t.apply(2, Move::Pass).unwrap();
        t.apply(3, Move::Pass).unwrap();
        assert_eq!(t.auto_finish(0), None, "a pair cannot follow a single");
        let t = Table::new([set("9s 9h"), set("3s 4s"), set("Kd"), set("Ah")], Some(0), r);
        assert_eq!(t.auto_finish(0), Some(set("9s 9h")));
        assert_eq!(t.auto_finish(1), None, "not this seat's turn");
        // 2h and two aces: nobody holds a bomb or a 2, so any order of
        // those plays wins every round.
        let t = Table::new([set("2h As Ad"), set("3s 4s 5c"), set("Kd Kh"), set("6h 7h")], Some(0), r);
        let first = t.auto_finish(0).unwrap();
        assert!(first.is_subset(set("2h As Ad")) && classify(first).is_some(), "{first:?}");
        // But a quad out there chops the 2: no sure finish (the aces are
        // safe, the 2 is not).
        let t = Table::new([set("2h As Ad"), set("9s 9h 9d 9c"), set("Kd Kh"), set("6h 7h")], Some(0), r);
        assert_eq!(t.auto_finish(0), None);
        // A low single someone can beat: no.
        let t = Table::new([set("3d As Ad"), set("4s"), set("Kd Kh"), set("6h 7h")], Some(0), r);
        assert_eq!(t.auto_finish(0), None);
    }

    #[test]
    fn three_players_without_the_three_of_spades() {
        // Seat 1 is empty (its hand would hold the 3s): the 4d is the lowest
        // card dealt, so seat 2 leads with it. Turns skip seat 1.
        let seated = [true, false, true, true];
        let mut t = Table::new_seated([set("5s 2h"), set("3s"), set("4d Ks"), set("6c 7c 2s")], seated, None, Rules { instant_wins: false, play_on: false });
        assert_eq!(t.hands[1], CardSet::EMPTY, "an empty seat holds no cards");
        assert_eq!((t.turn, t.must_include), (2, Card::parse("4d")));
        t.apply(2, Move::Play(set("4d"))).unwrap();
        assert_eq!(t.turn, 3);
        t.apply(3, Move::Play(set("6c"))).unwrap();
        assert_eq!(t.turn, 0);
        t.apply(0, Move::Play(set("2h"))).unwrap();
        t.apply(2, Move::Pass).unwrap();
        t.apply(3, Move::Pass).unwrap();
        t.apply(0, Move::Play(set("5s"))).unwrap();
        assert_eq!(t.place(0), Some(1));
        t.apply(2, Move::Play(set("Ks"))).unwrap();
        assert_eq!(t.place(2), Some(2));
        assert!(t.is_over());
        assert_eq!(t.finish, [0, 2, 3]);
        // Last pays first two, and its black 2 left over one more; second
        // and the empty seat settle nothing.
        assert_eq!(t.settlement().unwrap().units, alloc::vec![3, 0, 0, -3]);
    }

    #[test]
    fn two_players_and_an_outright_win() {
        let dragon = set("3s 4s 5s 6s 7s 8s 9s 10s Js Qs Ks As 2h");
        let t = Table::new_seated([CardSet::EMPTY, dragon, CardSet::EMPTY, set("3h 4h 5h 6h 7h 8h 9h 10h Jh Qh Kh Ah 2s")], [false, true, false, true], Some(0), Rules::default());
        assert!(t.is_over());
        assert_eq!(t.finish, [1, 3]);
        assert_eq!(t.settlement().unwrap().units, alloc::vec![0, 2, 0, -2]);
    }

    #[test]
    fn a_running_hand_does_not_settle() {
        let t = Table::deal(3, Rules::default());
        assert!(t.settlement().is_none() || t.instant.is_some());
        assert!(Game::may_act(&t, t.turn) || t.is_over());
        assert_eq!(Game::seats(&t), 4);
    }

    #[test]
    fn can_beat_sees_bombs_and_higher_cards() {
        assert!(can_beat(set("9s 9h 9d 9c"), combo("2h")));
        assert!(!can_beat(set("Ah Kd"), combo("2s")));
        assert!(can_beat(set("4s 5d 6h"), combo("3s 4h 5c")));
        assert!(!can_beat(set("4s 5d 7h"), combo("3s 4h 5c")));
    }
}
