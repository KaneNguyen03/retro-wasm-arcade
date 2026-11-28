//! What every card game on this engine offers, so that one host (the
//! browser game against bots, or later the server running online tables)
//! can run any of them the same way: deal, ask who may move, list and check
//! moves, apply them, and once the hand is over, settle it.
//!
//! The four games planned on it: Tiến lên ([`crate::tien_len::Table`]),
//! Phỏm, Mậu binh and a solo patience game. They differ in how many seats
//! there are, who may move (one seat at a time in Tiến lên and Phỏm, every
//! seat at once in Mậu binh, where each arranges their own cards), and what
//! a move is, so those are associated types and methods here. What they
//! share is in [`crate::card`]: cards, sets of cards, the seeded shuffle
//! and deal.
//!
//! **Settlement.** At online tables players stake free in-game coins, for
//! fun. Rules never see coins: a finished hand gives each seat a whole
//! number of *units* (the table's stake), positive or negative, summing to
//! zero; the server multiplies by the stake. Offline play against bots is
//! practice and settles nothing. A solo game has no settlement.

use crate::card::CardSet;
use alloc::vec::Vec;

/// What each seat wins (positive) or pays (negative) for one hand, in
/// whole units of the table's stake. Always sums to zero.
#[derive(Clone, PartialEq, Eq, Debug, Default)]
pub struct Settlement {
    pub units: Vec<i32>,
}

impl Settlement {
    pub fn new(seats: usize) -> Settlement {
        Settlement { units: alloc::vec![0; seats] }
    }

    /// Moves `units` from `from` to `to`.
    pub fn pay(&mut self, from: u8, to: u8, units: i32) {
        self.units[from as usize] -= units;
        self.units[to as usize] += units;
    }

    /// True when nothing is created or lost: the units sum to zero.
    pub fn is_balanced(&self) -> bool {
        self.units.iter().sum::<i32>() == 0
    }
}

/// One hand of a card game, as a host drives it.
pub trait Game {
    /// A move: a play, a pass, a draw, an arrangement...
    type Move: Copy + PartialEq + core::fmt::Debug;
    /// Why a move was refused.
    type Refusal: Copy + PartialEq + core::fmt::Debug;
    /// What an accepted move did, for the host's display.
    type Outcome: Copy + core::fmt::Debug;

    /// Seats at the table (1 for a solo game).
    fn seats(&self) -> usize;
    /// Whether `seat` may move now.
    fn may_act(&self, seat: u8) -> bool;
    /// Every move `seat` may make now (empty when it may not move).
    fn legal_moves(&self, seat: u8) -> Vec<Self::Move>;
    /// Whether `seat` may make `mv` now, and if not, why.
    fn check(&self, seat: u8, mv: Self::Move) -> Result<(), Self::Refusal>;
    /// Makes a move, or refuses it and changes nothing.
    fn apply(&mut self, seat: u8, mv: Self::Move) -> Result<Self::Outcome, Self::Refusal>;
    fn is_over(&self) -> bool;
    /// The cards in `seat`'s hand: what a server shows that seat alone.
    fn hand(&self, seat: u8) -> CardSet;
    /// Once the hand is over, what each seat wins or pays; `None` before,
    /// and always for a solo game.
    fn settlement(&self) -> Option<Settlement>;
}
