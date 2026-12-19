//! Xì dách: the Vietnamese twenty-one, one player against a dealer bot, a
//! run of [`HANDS`] hands with practice chips.
//!
//! A card counts its face, a J, Q or K 10. An ace counts 10 or 11 in a hand
//! of two cards, 1 or 10 in a hand of three and 1 in a longer one; a hand
//! makes the most points it can without going over 21 ([`value`]). Above
//! the points stand three special hands, and below them quắc, over 21
//! ([`Kind`]): xì bàng (two aces), then xì dách (an ace and a 10, J, Q or
//! K), then ngũ linh (five cards at 21 or less; of two, the lower total
//! wins).
//!
//! Each hand comes from a fresh shuffled deck of its own ([`hand_seed`]):
//! two cards each, the player first. A xì bàng or xì dách settles the hand
//! at once. Otherwise the player draws ([`Move::Hit`]) and may stand
//! ([`Move::Stand`]) from [`MIN_STAND`] points; at five cards or over 21 the
//! turn ends by itself. The dealer then plays by a fixed policy that reads
//! its own cards alone ([`dealer_hits`]), and the hand is settled
//! ([`settle`]): the better hand wins its [`Kind::pays`] in stakes, equal
//! hands tie, and so do two hands over 21.
//!
//! A [`Table`] is one run. It refuses a move that is not legal and changes
//! nothing. It keeps its seed and the moves it accepted, and a run is those
//! two things: [`replay`] gives a server the result of a run from the bytes
//! a client sent ([`Move::byte`]). Nothing here panics, whatever the moves
//! or the bytes: the lints below hold it to that.
//!
//! The score ([`Table::tally`]) is [`HAND_SCORE`] for each hand the player
//! wins and, at the end of the run, the chips won over it, at most
//! [`PROFIT_CAP`]: it follows from the seed and the moves alone.

#![forbid(unsafe_code)]
#![deny(
    clippy::arithmetic_side_effects,
    clippy::expect_used,
    clippy::float_arithmetic,
    clippy::indexing_slicing,
    clippy::panic,
    clippy::unwrap_used
)]

use crate::card::shuffled_deck;
use crate::{Card, CardSet, Game, Rank, Rng, Settlement};
use alloc::vec::Vec;

/// Hands in a run.
pub const HANDS: u32 = 10;
/// The practice chips a run starts with.
pub const START_CHIPS: u32 = 1000;
/// The practice chips at stake on each hand.
pub const STAKE: u32 = 100;
/// The fewest points a hand may stand on, the player's as the dealer's.
pub const MIN_STAND: u8 = 16;
/// The dealer bot stands from this many points.
pub const DEALER_STANDS: u8 = 17;
/// A hand holds at most this many cards.
pub const MAX_CARDS: usize = 5;
/// The score for each hand the player wins.
pub const HAND_SCORE: u32 = 10;
/// The most the chips won over a run add to its score, at its end.
pub const PROFIT_CAP: u32 = 500;
/// The most a run scores.
pub const MAX_SCORE: u32 = HANDS * HAND_SCORE + PROFIT_CAP;

/// What a hand is, weakest first: comparing two kinds compares the hands.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    /// Over 21: quắc.
    Quac,
    /// 21 or less, by its points.
    Points(u8),
    /// Five cards at 21 or less, by its points: ngũ linh. Of two, the
    /// lower total wins.
    NguLinh(u8),
    /// Two cards, an ace and a 10, J, Q or K: xì dách.
    XiDach,
    /// Two cards, both aces: xì bàng.
    XiBang,
}

impl Kind {
    /// What a hand of this kind wins, in stakes, when it wins.
    pub fn pays(self) -> i32 {
        match self {
            Kind::XiBang => 3,
            Kind::XiDach | Kind::NguLinh(_) => 2,
            Kind::Quac | Kind::Points(_) => 1,
        }
    }

    fn strength(self) -> (u8, u8) {
        match self {
            Kind::Quac => (0, 0),
            Kind::Points(points) => (1, points),
            Kind::NguLinh(points) => (2, u8::MAX.saturating_sub(points)),
            Kind::XiDach => (3, 0),
            Kind::XiBang => (4, 0),
        }
    }
}

impl Ord for Kind {
    fn cmp(&self, other: &Kind) -> core::cmp::Ordering {
        self.strength().cmp(&other.strength())
    }
}

impl PartialOrd for Kind {
    fn partial_cmp(&self, other: &Kind) -> Option<core::cmp::Ordering> {
        Some(self.cmp(other))
    }
}

/// How many points a hand makes, and whether an ace counts more than 1 in
/// them.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Value {
    pub points: u8,
    pub soft: bool,
}

/// The player's side of a settled hand.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Verdict {
    Won,
    Tie,
    Lost,
}

/// A settled hand.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Settled {
    pub player: Kind,
    pub dealer: Kind,
    pub verdict: Verdict,
    /// What the player wins (positive) or pays (negative), in stakes: the
    /// winning hand's [`Kind::pays`].
    pub units: i32,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Move {
    /// The player takes a card.
    Hit,
    /// The player stands, and the dealer plays.
    Stand,
    /// The next hand is dealt, once this one is settled.
    Next,
}

impl Move {
    pub const ALL: [Move; 3] = [Move::Hit, Move::Stand, Move::Next];

    /// One byte: `h`, `s` or `n`.
    pub fn byte(self) -> u8 {
        match self {
            Move::Hit => b'h',
            Move::Stand => b's',
            Move::Next => b'n',
        }
    }

    pub fn from_byte(byte: u8) -> Option<Move> {
        Move::ALL.into_iter().find(|mv| mv.byte() == byte)
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Refusal {
    /// The run is over.
    Over,
    /// No such seat or move byte.
    NoSuchMove,
    /// The hand is settled: only [`Move::Next`] goes on.
    Settled,
    /// The hand is still in play.
    InPlay,
    /// Under [`MIN_STAND`] points: the hand must draw.
    TooLow,
}

/// How a run stands or ended: what a server scores.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Tally {
    pub won: bool,
    pub score: u32,
}

/// The most points `cards` make without going over 21 or, when every count
/// goes over, the fewest. Each ace counts 11 or 10 in two cards, 10 in
/// three, or else 1.
pub fn value(cards: &[Card]) -> Value {
    let hard = cards.iter().fold(0u8, |sum, card| sum.saturating_add(card.rank().face().min(10)));
    let raises: &[u8] = match cards.len() {
        2 => &[10, 9],
        3 => &[9],
        _ => &[],
    };
    let mut points = hard;
    for _ in cards.iter().filter(|card| card.rank() == Rank::ACE) {
        if let Some(&raise) = raises.iter().find(|&&raise| points.saturating_add(raise) <= 21) {
            points = points.saturating_add(raise);
        }
    }
    Value { points, soft: points != hard }
}

pub fn kind(cards: &[Card]) -> Kind {
    let aces = cards.iter().filter(|card| card.rank() == Rank::ACE).count();
    let tens = cards.iter().filter(|card| card.rank().face() >= 10).count();
    let points = value(cards).points;
    match (cards.len(), aces, tens) {
        (2, 2, _) => Kind::XiBang,
        (2, 1, 1) => Kind::XiDach,
        _ if points > 21 => Kind::Quac,
        (n, ..) if n >= MAX_CARDS => Kind::NguLinh(points),
        _ => Kind::Points(points),
    }
}

/// The hand of `player` against the hand of `dealer`.
pub fn settle(player: &[Card], dealer: &[Card]) -> Settled {
    let (player, dealer) = (kind(player), kind(dealer));
    let (verdict, units) = match player.cmp(&dealer) {
        core::cmp::Ordering::Greater => (Verdict::Won, player.pays()),
        core::cmp::Ordering::Equal => (Verdict::Tie, 0),
        core::cmp::Ordering::Less => (Verdict::Lost, dealer.pays().saturating_neg()),
    };
    Settled { player, dealer, verdict, units }
}

/// The dealer bot: true to take a card. It draws while its hand has fewer
/// than five cards, is not over 21 and makes under [`DEALER_STANDS`]
/// points, and reads nothing but its own cards: not the player's, not the
/// deck and not earlier hands.
pub fn dealer_hits(cards: &[Card]) -> bool {
    matches!(kind(cards), Kind::Points(points) if points < DEALER_STANDS)
}

/// The seed of the deck of hand `n` (from 1 to [`HANDS`]; a larger `n`
/// counts as [`HANDS`]) of the run of `seed`: the `n`th number an [`Rng`]
/// of `seed` gives, so every hand has a fresh deck and neighbouring runs
/// deal unrelated hands.
pub fn hand_seed(seed: u64, n: u32) -> u64 {
    let mut rng = Rng::new(seed);
    (0..n.min(HANDS)).fold(0, |_, _| rng.next_u64())
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Table {
    seed: u64,
    hand: u32,
    chips: u32,
    wins: u32,
    shoe: Vec<Card>,
    player: Vec<Card>,
    dealer: Vec<Card>,
    settled: Option<Settled>,
    moves: Vec<Move>,
}

impl Table {
    /// The run of `seed`, its first hand dealt.
    pub fn deal(seed: u64) -> Table {
        let mut table = Table { seed, hand: 0, chips: START_CHIPS, wins: 0, shoe: Vec::new(), player: Vec::new(), dealer: Vec::new(), settled: None, moves: Vec::new() };
        table.deal_hand();
        table
    }

    /// The run after `moves` from the deal of `seed`, or why one of them
    /// was refused.
    pub fn play(seed: u64, moves: &[Move]) -> Result<Table, Refusal> {
        let mut table = Table::deal(seed);
        for &mv in moves {
            table.apply(0, mv)?;
        }
        Ok(table)
    }

    pub fn seed(&self) -> u64 {
        self.seed
    }

    /// The hand in play or last settled, from 1 to [`HANDS`].
    pub fn hand_no(&self) -> u32 {
        self.hand
    }

    /// The player's practice chips, never below 0: a hand takes at most
    /// what the player holds.
    pub fn chips(&self) -> u32 {
        self.chips
    }

    /// The hands the player has won in this run.
    pub fn wins(&self) -> u32 {
        self.wins
    }

    /// The player's cards in the order they came.
    pub fn player(&self) -> &[Card] {
        &self.player
    }

    /// The dealer's cards in the order they came. Until the hand is settled
    /// a client shows them face down.
    pub fn dealer(&self) -> &[Card] {
        &self.dealer
    }

    /// The rest of this hand's deck, the next card last. A client shows
    /// none of it.
    pub fn shoe(&self) -> &[Card] {
        &self.shoe
    }

    /// The hand's result once it is settled.
    pub fn settled(&self) -> Option<Settled> {
        self.settled
    }

    /// The moves made, a byte each ([`Move::byte`]): what [`replay`] takes.
    pub fn bytes(&self) -> Vec<u8> {
        self.moves.iter().map(|mv| mv.byte()).collect()
    }

    pub fn tally(&self) -> Tally {
        let over = self.is_over();
        let profit = if over { self.chips.saturating_sub(START_CHIPS).min(PROFIT_CAP) } else { 0 };
        Tally { won: over && self.chips > START_CHIPS, score: HAND_SCORE.saturating_mul(self.wins).saturating_add(profit) }
    }

    /// A number for where the run stands: FNV-1a over its counts and the
    /// cards of the hand. The same position gives the same number, however
    /// it was reached; two different positions can share one.
    pub fn hash(&self) -> u64 {
        let mut hash = 0xcbf2_9ce4_8422_2325_u64;
        let mut eat = |byte: u8| hash = (hash ^ u64::from(byte)).wrapping_mul(0x0000_0100_0000_01b3);
        [self.hand, self.chips, self.wins].iter().flat_map(|n| n.to_le_bytes()).for_each(&mut eat);
        eat(u8::from(self.settled.is_some()));
        for pile in [&self.player, &self.dealer, &self.shoe] {
            eat(u8::try_from(pile.len()).unwrap_or(u8::MAX));
            pile.iter().for_each(|card| eat(card.0));
        }
        hash
    }

    fn deal_hand(&mut self) {
        self.hand = self.hand.saturating_add(1);
        self.shoe = shuffled_deck(&mut Rng::new(hand_seed(self.seed, self.hand))).to_vec();
        self.player.clear();
        self.dealer.clear();
        self.settled = None;
        for _ in 0..2 {
            self.player.extend(self.shoe.pop());
            self.dealer.extend(self.shoe.pop());
        }
        if kind(&self.player) >= Kind::XiDach || kind(&self.dealer) >= Kind::XiDach {
            self.settle_hand();
        }
    }

    fn dealer_turn(&mut self) {
        while dealer_hits(&self.dealer) {
            let Some(card) = self.shoe.pop() else { break };
            self.dealer.push(card);
        }
        self.settle_hand();
    }

    fn settle_hand(&mut self) {
        let settled = settle(&self.player, &self.dealer);
        let chips = STAKE.saturating_mul(settled.units.unsigned_abs());
        self.chips = if settled.units > 0 { self.chips.saturating_add(chips) } else { self.chips.saturating_sub(chips) };
        if settled.verdict == Verdict::Won {
            self.wins = self.wins.saturating_add(1);
        }
        self.settled = Some(settled);
    }
}

impl Game for Table {
    type Move = Move;
    type Refusal = Refusal;
    type Outcome = Option<Settled>;

    fn seats(&self) -> usize {
        1
    }

    fn may_act(&self, seat: u8) -> bool {
        seat == 0 && !self.is_over()
    }

    fn legal_moves(&self, seat: u8) -> Vec<Move> {
        Move::ALL.into_iter().filter(|&mv| self.check(seat, mv).is_ok()).collect()
    }

    fn check(&self, seat: u8, mv: Move) -> Result<(), Refusal> {
        if seat != 0 {
            return Err(Refusal::NoSuchMove);
        }
        if self.is_over() {
            return Err(Refusal::Over);
        }
        match (mv, self.settled) {
            (Move::Next, None) => Err(Refusal::InPlay),
            (Move::Next, Some(_)) => Ok(()),
            (_, Some(_)) => Err(Refusal::Settled),
            (Move::Stand, None) if value(&self.player).points < MIN_STAND => Err(Refusal::TooLow),
            _ => Ok(()),
        }
    }

    /// Makes a move, or refuses it and changes nothing. Gives the hand's
    /// result when the move settled it.
    fn apply(&mut self, seat: u8, mv: Move) -> Result<Option<Settled>, Refusal> {
        self.check(seat, mv)?;
        match mv {
            Move::Hit => {
                self.player.extend(self.shoe.pop());
                if !matches!(kind(&self.player), Kind::Points(_)) {
                    self.dealer_turn();
                }
            }
            Move::Stand => self.dealer_turn(),
            Move::Next => self.deal_hand(),
        }
        self.moves.push(mv);
        Ok(self.settled)
    }

    /// Over once the last hand is settled, or a settled hand leaves the
    /// player less than a [`STAKE`].
    fn is_over(&self) -> bool {
        self.settled.is_some() && (self.hand >= HANDS || self.chips < STAKE)
    }

    fn hand(&self, seat: u8) -> CardSet {
        if seat == 0 {
            CardSet::of(&self.player)
        } else {
            CardSet::EMPTY
        }
    }

    fn settlement(&self) -> Option<Settlement> {
        None
    }
}

/// The result of the run a client reports: the deal of `seed`, then one
/// move a byte ([`Table::bytes`]). An error for a byte that is no move, a
/// move the table refuses, or a move after the end.
pub fn replay(seed: u64, bytes: &[u8]) -> Result<Tally, Refusal> {
    let mut table = Table::deal(seed);
    for &byte in bytes {
        table.apply(0, Move::from_byte(byte).ok_or(Refusal::NoSuchMove)?)?;
    }
    Ok(table.tally())
}
