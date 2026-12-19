//! Solitaire (Xếp bài): Klondike patience for one player, one seeded deal.
//!
//! Seven columns, four foundations, a stock and a waste. Column `n` (0 to 6)
//! is dealt `n + 1` cards, the last one face up; the other 24 are the stock.
//! One card is drawn at a time, and the waste goes back to the stock as often
//! as the player likes. A column takes a card one lower and of the other
//! colour, an empty column a king; a foundation takes its suit from the ace
//! up. The face-up cards of a column move as a run, and the card a move
//! bares is turned face up.
//!
//! A [`Table`] refuses a move that is not legal and changes nothing. It
//! keeps its seed and the moves it accepted, and a game is those two things:
//! [`Table::undo`] plays all but the last move again, and [`replay`] gives a
//! server the result of a run from the bytes a client sent ([`Move::byte`]).
//! Nothing here panics, whatever the moves or the bytes: the lints below
//! hold it to that.
//!
//! The score ([`Table::tally`]) is [`HOME_SCORE`] for each card on a
//! foundation and, for a win, [`WIN_SCORE`] less one for each move made, at
//! least [`WIN_FLOOR`]: it follows from the seed and the moves alone.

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
use crate::{Card, CardSet, Game, Rank, Rng, Settlement, Suit};
use alloc::vec::Vec;

pub const COLUMNS: u8 = 7;
/// A table accepts this many moves and is then over, so a replay is bounded.
pub const MAX_MOVES: usize = 1000;
pub const HOME_SCORE: u32 = 10;
pub const WIN_SCORE: u32 = 600;
pub const WIN_FLOOR: u32 = 100;
/// How many deals [`Table::winnable`] tries before it gives [`SURE_SEED`]'s.
pub const TRIES: u64 = 64;
/// A deal [`Table::hint`] wins (a test plays it).
pub const SURE_SEED: u64 = 7;

const WASTE: u8 = 7;
const STOCK: u8 = 8;
const HOME: u8 = 9;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Move {
    /// The stock's top card to the waste.
    Draw,
    /// The whole waste back to the stock, once the stock is empty.
    Recycle,
    /// The waste's top card to its foundation.
    WasteHome,
    /// The waste's top card to a column.
    WasteTo(u8),
    /// A column's top card to its foundation.
    Home(u8),
    /// From one column to another, the run that fits there. At most one
    /// does: a run holds one card of each rank.
    Run(u8, u8),
    /// A foundation's top card back to a column.
    Back(Suit, u8),
}

impl Move {
    /// One byte: the pile a card leaves in the high four bits and the pile
    /// it reaches in the low four. Columns are 0 to 6, the waste 7, the
    /// stock 8; 9 is the card's own foundation, and 9 to 12 the four
    /// foundations to take a card back from. A move on a column past the
    /// seventh has no byte of its own; [`Move::from_byte`] reads every other
    /// move back.
    pub fn byte(self) -> u8 {
        let (from, to) = match self {
            Move::Draw => (STOCK, WASTE),
            Move::Recycle => (WASTE, STOCK),
            Move::WasteHome => (WASTE, HOME),
            Move::WasteTo(to) => (WASTE, to),
            Move::Home(from) => (from, HOME),
            Move::Run(from, to) => (from, to),
            Move::Back(suit, to) => (HOME.wrapping_add(suit.index()), to),
        };
        (from << 4) | (to & 15)
    }

    pub fn from_byte(byte: u8) -> Option<Move> {
        let (from, to) = (byte >> 4, byte & 15);
        Some(match (from, to) {
            (STOCK, WASTE) => Move::Draw,
            (WASTE, STOCK) => Move::Recycle,
            (WASTE, HOME) => Move::WasteHome,
            (WASTE, 0..=6) => Move::WasteTo(to),
            (0..=6, HOME) => Move::Home(from),
            (0..=6, 0..=6) => Move::Run(from, to),
            (9..=12, 0..=6) => Move::Back(Suit::from_index(from.wrapping_sub(HOME)), to),
            _ => return None,
        })
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Refusal {
    /// The game is won, or has used its [`MAX_MOVES`].
    Over,
    /// No such column, seat or move byte.
    NoSuchMove,
    /// The pile to take from has no card.
    Empty,
    /// The stock still has cards to draw.
    StockLeft,
    /// The card does not go there.
    NoFit,
}

/// What an accepted move did.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Moved {
    /// It bared a face-down card, now face up.
    pub turned: bool,
    pub won: bool,
}

/// How a run stands or ended: what a server scores.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Tally {
    pub won: bool,
    pub score: u32,
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Table {
    seed: u64,
    stock: Vec<Card>,
    waste: Vec<Card>,
    home: [u8; 4],
    columns: [Vec<Card>; 7],
    hidden: [u8; 7],
    moves: Vec<Move>,
}

/// The card of `suit` whose printed value is `face`: 1 for an ace, 11 to 13
/// for J, Q and K (as [`Rank::face`] gives).
pub fn of_face(face: u8, suit: Suit) -> Card {
    Card::new(Rank(face.wrapping_add(10) % 13), suit)
}

impl Table {
    /// The deal of `seed`: the columns from the end of its shuffled deck,
    /// the rest in the stock.
    pub fn deal(seed: u64) -> Table {
        let mut stock = shuffled_deck(&mut Rng::new(seed)).to_vec();
        let mut columns: [Vec<Card>; 7] = Default::default();
        let mut hidden = [0; 7];
        for (n, (column, down)) in (1u8..).zip(columns.iter_mut().zip(&mut hidden)) {
            *column = stock.split_off(stock.len().saturating_sub(usize::from(n)));
            *down = n.saturating_sub(1);
        }
        Table { seed, stock, waste: Vec::new(), home: [0; 4], columns, hidden, moves: Vec::new() }
    }

    /// The table after `moves` from the deal of `seed`, or why one of them
    /// was refused.
    pub fn play(seed: u64, moves: &[Move]) -> Result<Table, Refusal> {
        let mut table = Table::deal(seed);
        for &mv in moves {
            table.apply(0, mv)?;
        }
        Ok(table)
    }

    /// A deal that can be won: of [`TRIES`] seeds drawn from an [`Rng`] of
    /// `seed`, the first whose deal [`Table::hint`] wins when it is followed
    /// from the first move, so the hints of a fresh table lead all the way
    /// home; if none, [`SURE_SEED`]'s. Neighbouring seeds give unrelated
    /// deals. Up to [`TRIES`] whole games: no server should call it.
    pub fn winnable(seed: u64) -> Table {
        let mut rng = Rng::new(seed);
        let found = (0..TRIES).map(|_| rng.next_u64()).find(|&seed| Table::deal(seed).solved());
        Table::deal(found.unwrap_or(SURE_SEED))
    }

    fn solved(mut self) -> bool {
        while let Some(mv) = self.hint() {
            if self.apply(0, mv).is_err() {
                break;
            }
        }
        self.won()
    }

    /// The seed of this deal: [`Table::deal`] of it gives the same cards.
    pub fn seed(&self) -> u64 {
        self.seed
    }

    /// The stock, face down; its last card is drawn next.
    pub fn stock(&self) -> &[Card] {
        &self.stock
    }

    /// The waste, face up; its last card is on top.
    pub fn waste(&self) -> &[Card] {
        &self.waste
    }

    /// How many cards of `suit` are on its foundation, from the ace up.
    pub fn home(&self, suit: Suit) -> u8 {
        self.home.get(usize::from(suit.index())).copied().unwrap_or(0)
    }

    /// A column's cards from the table up, and how many of them, the first
    /// ones, are face down.
    pub fn column(&self, n: u8) -> (&[Card], usize) {
        let n = usize::from(n);
        (self.columns.get(n).map_or(&[], Vec::as_slice), self.hidden.get(n).map_or(0, |&h| usize::from(h)))
    }

    /// The moves made, a byte each ([`Move::byte`]): what [`replay`] takes.
    pub fn bytes(&self) -> Vec<u8> {
        self.moves.iter().map(|mv| mv.byte()).collect()
    }

    pub fn won(&self) -> bool {
        self.home == [13; 4]
    }

    pub fn tally(&self) -> Tally {
        let won = self.won();
        let home: u32 = self.home.iter().map(|&n| u32::from(n)).sum();
        let moves = u32::try_from(self.moves.len()).unwrap_or(u32::MAX);
        let bonus = if won { WIN_SCORE.saturating_sub(moves).max(WIN_FLOOR) } else { 0 };
        Tally { won, score: home.saturating_mul(HOME_SCORE).saturating_add(bonus) }
    }

    /// Takes the last move back; false when there is none.
    pub fn undo(&mut self) -> bool {
        let Some((_, earlier)) = self.moves.split_last() else { return false };
        let Ok(table) = Table::play(self.seed, earlier) else { return false };
        *self = table;
        true
    }

    /// A number for where every card is: FNV-1a over the piles. The same
    /// position gives the same number, however it was reached; two
    /// different positions can share one.
    pub fn hash(&self) -> u64 {
        let mut hash = 0xcbf2_9ce4_8422_2325_u64;
        let mut eat = |byte: u8| hash = (hash ^ u64::from(byte)).wrapping_mul(0x0000_0100_0000_01b3);
        for pile in [&self.stock, &self.waste].into_iter().chain(&self.columns) {
            eat(u8::try_from(pile.len()).unwrap_or(u8::MAX));
            pile.iter().for_each(|card| eat(card.0));
        }
        self.home.iter().chain(&self.hidden).for_each(|&n| eat(n));
        hash
    }

    /// One move worth making, the same one for the same position, or `None`:
    /// a card to its foundation, else a column's whole face-up run to where
    /// it turns a card or empties the column, else the waste's card to a
    /// column, else a draw, or turning the waste over, while some card of
    /// the stock or the waste has a place. Following it always ends. `None`
    /// on a table that is not over means none of those is left, not that
    /// the deal is lost: splitting a run or taking a card back from a
    /// foundation can still open a game.
    pub fn hint(&self) -> Option<Move> {
        if self.is_over() {
            return None;
        }
        let legal = |mv: &Move| self.check(0, *mv).is_ok();
        let whole = |&(from, to): &(u8, u8)| {
            let hidden = self.column(from).1;
            self.run_start(from, to) == Some(hidden) && (hidden > 0 || !self.column(to).0.is_empty())
        };
        let mut pairs = (0..COLUMNS).flat_map(|from| (0..COLUMNS).map(move |to| (from, to)));
        let cycle = || {
            let mv = if self.stock.is_empty() { Move::Recycle } else { Move::Draw };
            (self.waiting() && legal(&mv)).then_some(mv)
        };
        (0..COLUMNS)
            .map(Move::Home)
            .chain([Move::WasteHome])
            .find(legal)
            .or_else(|| pairs.find(whole).map(|(from, to)| Move::Run(from, to)))
            .or_else(|| (0..COLUMNS).map(Move::WasteTo).find(legal))
            .or_else(cycle)
    }

    /// True when the deal is lost: nothing is left to do but draw and turn
    /// the waste over, and no card of the stock or the waste has a place,
    /// so going through them changes nothing. A lost deal can still have
    /// moves that only go round, such as a king's run from one empty column
    /// to another: then this is false.
    pub fn stuck(&self) -> bool {
        !self.won() && !self.waiting() && self.legal_moves(0).iter().all(|mv| matches!(mv, Move::Draw | Move::Recycle))
    }

    fn waiting(&self) -> bool {
        self.stock.iter().chain(&self.waste).any(|&card| self.goes_home(card) || (0..COLUMNS).any(|to| self.fits(card, to)))
    }

    fn fits(&self, card: Card, to: u8) -> bool {
        match self.columns.get(usize::from(to)).map(|column| column.last()) {
            None => false,
            Some(None) => card.rank().face() == 13,
            Some(Some(top)) => top.rank().face() == card.rank().face().wrapping_add(1) && top.suit().is_red() != card.suit().is_red(),
        }
    }

    fn goes_home(&self, card: Card) -> bool {
        card.rank().face() == self.home(card.suit()).wrapping_add(1)
    }

    fn run_start(&self, from: u8, to: u8) -> Option<usize> {
        let (cards, hidden) = self.column(from);
        cards.iter().enumerate().skip(hidden).find(|&(_, &card)| self.fits(card, to)).map(|(at, _)| at)
    }

    fn put(&mut self, to: u8, cards: impl IntoIterator<Item = Card>) {
        if let Some(column) = self.columns.get_mut(usize::from(to)) {
            column.extend(cards);
        }
    }

    fn send_home(&mut self, card: Option<Card>) {
        if let Some(count) = card.and_then(|card| self.home.get_mut(usize::from(card.suit().index()))) {
            *count = count.saturating_add(1);
        }
    }

    fn take(&mut self, from: u8, at: Option<usize>) -> Vec<Card> {
        let Some(column) = self.columns.get_mut(usize::from(from)) else { return Vec::new() };
        let left = at.unwrap_or(column.len().saturating_sub(1)).min(column.len());
        let run = column.split_off(left);
        if let Some(hidden) = self.hidden.get_mut(usize::from(from)) {
            if left > 0 && usize::from(*hidden) == left {
                *hidden = hidden.saturating_sub(1);
            }
        }
        run
    }
}

impl Game for Table {
    type Move = Move;
    type Refusal = Refusal;
    type Outcome = Moved;

    fn seats(&self) -> usize {
        1
    }

    fn may_act(&self, seat: u8) -> bool {
        seat == 0 && !self.is_over()
    }

    fn legal_moves(&self, seat: u8) -> Vec<Move> {
        (0..=u8::MAX).filter_map(Move::from_byte).filter(|&mv| self.check(seat, mv).is_ok()).collect()
    }

    fn check(&self, seat: u8, mv: Move) -> Result<(), Refusal> {
        if seat != 0 {
            return Err(Refusal::NoSuchMove);
        }
        if self.is_over() {
            return Err(Refusal::Over);
        }
        let top = |pile: &[Card]| pile.last().copied().ok_or(Refusal::Empty);
        let column = |n: u8| self.columns.get(usize::from(n)).ok_or(Refusal::NoSuchMove);
        let fit = |fits: bool| if fits { Ok(()) } else { Err(Refusal::NoFit) };
        match mv {
            Move::Draw => top(&self.stock).map(|_| ()),
            Move::Recycle if !self.stock.is_empty() => Err(Refusal::StockLeft),
            Move::Recycle => top(&self.waste).map(|_| ()),
            Move::WasteHome => fit(self.goes_home(top(&self.waste)?)),
            Move::WasteTo(to) => {
                column(to)?;
                fit(self.fits(top(&self.waste)?, to))
            }
            Move::Home(from) => fit(self.goes_home(top(column(from)?)?)),
            Move::Run(from, to) => {
                column(to)?;
                top(column(from)?)?;
                fit(self.run_start(from, to).is_some())
            }
            Move::Back(suit, to) => {
                column(to)?;
                match self.home(suit) {
                    0 => Err(Refusal::Empty),
                    count => fit(self.fits(of_face(count, suit), to)),
                }
            }
        }
    }

    fn apply(&mut self, seat: u8, mv: Move) -> Result<Moved, Refusal> {
        self.check(seat, mv)?;
        let hidden = self.hidden;
        match mv {
            Move::Draw => self.waste.extend(self.stock.pop()),
            Move::Recycle => {
                core::mem::swap(&mut self.stock, &mut self.waste);
                self.stock.reverse();
            }
            Move::WasteHome => {
                let card = self.waste.pop();
                self.send_home(card);
            }
            Move::WasteTo(to) => {
                let card = self.waste.pop();
                self.put(to, card);
            }
            Move::Home(from) => {
                let card = self.take(from, None).pop();
                self.send_home(card);
            }
            Move::Run(from, to) => {
                let run = self.take(from, self.run_start(from, to));
                self.put(to, run);
            }
            Move::Back(suit, to) => {
                let count = self.home(suit);
                if let Some(home) = self.home.get_mut(usize::from(suit.index())) {
                    *home = count.saturating_sub(1);
                }
                self.put(to, [of_face(count, suit)]);
            }
        }
        self.moves.push(mv);
        Ok(Moved { turned: self.hidden != hidden, won: self.won() })
    }

    fn is_over(&self) -> bool {
        self.won() || self.moves.len() >= MAX_MOVES
    }

    fn hand(&self, _seat: u8) -> CardSet {
        CardSet::EMPTY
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
