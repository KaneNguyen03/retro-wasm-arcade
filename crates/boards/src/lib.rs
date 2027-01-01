//! Board games for two people, by turns, without a screen, a clock or a
//! source of chance: the hub and the server's tables are meant to run the
//! same rules (`docs/adr/0019-two-person-board-games.md`).
//!
//! A game is its [`Game`], the seat that began and its moves, one whole
//! number each: played again they give an equal [`Duel`]. Whose turn it is
//! comes from [`Duel::turn`]; a host never works it out.
#![no_std]
#![forbid(unsafe_code)]
#![deny(clippy::expect_used, clippy::indexing_slicing, clippy::panic, clippy::unwrap_used)]

extern crate alloc;

pub mod caro;

use alloc::vec;
use alloc::vec::Vec;

/// Raised by every change to a rule: two hosts play one game only on the same version.
pub const VERSION: u32 = 1;

/// The move that gives the game up, in every game.
pub const RESIGN: i32 = -1;

/// The games, by the number a table and a page name them with.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u8)]
pub enum Game {
    /// Cờ caro, five in a row ([`caro`]).
    Caro = 0,
}

impl Game {
    /// The game that `n` names, or none.
    pub fn from_number(n: u32) -> Option<Game> {
        match n {
            0 => Some(Game::Caro),
            _ => None,
        }
    }
}

/// Why a move was refused. Nothing changed.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Refused {
    /// The game is over.
    Over,
    /// It is not this seat's turn.
    Turn,
    /// No such move is open.
    Invalid,
}

/// Why a game ended.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u8)]
pub enum Reason {
    /// A row that wins.
    Line = 0,
    /// No square is free and nobody won: a draw.
    Full = 1,
    /// The seat to move gave up.
    Resigned = 2,
}

/// How a game ended.
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct End {
    /// The seat that won, or none for a draw.
    pub winner: Option<u8>,
    /// What ended it.
    pub reason: Reason,
    /// The squares of every line that won, each once and in no set order; empty unless the reason is a line.
    pub line: Vec<usize>,
}

/// One game between seats 0 and 1.
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Duel {
    game: Game,
    turn: u8,
    cells: Vec<u8>,
    moves: Vec<i32>,
    end: Option<End>,
}

impl Duel {
    /// A new game that seat `first` begins; none for a seat other than 0 or 1.
    pub fn new(game: Game, first: u8) -> Option<Duel> {
        let squares = match game {
            Game::Caro => caro::SQUARES,
        };
        (first < 2).then(|| Duel { game, turn: first, cells: vec![0; squares], moves: Vec::new(), end: None })
    }

    /// Which game this is.
    pub fn game(&self) -> Game {
        self.game
    }

    /// The seat to move; once the game is over, the seat that moved last.
    pub fn turn(&self) -> u8 {
        self.turn
    }

    /// Every move so far, a resignation included.
    pub fn moves(&self) -> &[i32] {
        &self.moves
    }

    /// What square `i` holds, as a number: in caro 0 for nothing, else the seat plus 1. A square off the board holds nothing.
    pub fn cell(&self, i: usize) -> u8 {
        self.cells.get(i).copied().unwrap_or(0)
    }

    /// How the game ended, or none while it goes on.
    pub fn result(&self) -> Option<End> {
        self.end.clone()
    }

    /// Whether the seat to move may make the move `mv` now.
    pub fn legal(&self, mv: i32) -> bool {
        self.check(self.turn, mv).is_ok()
    }

    /// Makes the move `mv` for `seat`, or refuses it and changes nothing.
    pub fn apply(&mut self, seat: u8, mv: i32) -> Result<(), Refused> {
        let at = self.check(seat, mv)?;
        self.moves.push(mv);
        self.end = match at {
            None => Some(End { winner: Some(1 - seat), reason: Reason::Resigned, line: Vec::new() }),
            Some(at) => match self.game {
                Game::Caro => caro::place(&mut self.cells, at, seat),
            },
        };
        if self.end.is_none() {
            self.turn = 1 - seat;
        }
        Ok(())
    }

    fn check(&self, seat: u8, mv: i32) -> Result<Option<usize>, Refused> {
        if self.end.is_some() {
            return Err(Refused::Over);
        }
        if seat != self.turn {
            return Err(Refused::Turn);
        }
        if mv == RESIGN {
            return Ok(None);
        }
        let at = usize::try_from(mv).map_err(|_| Refused::Invalid)?;
        match self.game {
            Game::Caro if self.cells.get(at) == Some(&0) => Ok(Some(at)),
            Game::Caro => Err(Refused::Invalid),
        }
    }
}
