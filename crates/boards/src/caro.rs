//! Cờ caro: a move is the square a stone goes on, `row * SIDE + column`.
//! Five or more in a row win, across, down or on a diagonal, unless the other
//! player's stones stand at both ends of the row; the edge of the board
//! blocks nothing. A full board without such a row is a draw.

use crate::{End, Reason};
use alloc::vec::Vec;
use core::iter::successors;

/// Squares along a side of the board.
pub const SIDE: usize = 15;
/// Squares on the board.
pub const SQUARES: usize = SIDE * SIDE;

const ROW: usize = 5;
const DIRECTIONS: [(isize, isize); 4] = [(0, 1), (1, 0), (1, 1), (1, -1)];

pub(crate) fn place(cells: &mut [u8], at: usize, seat: u8) -> Option<End> {
    let stone = seat + 1;
    if let Some(cell) = cells.get_mut(at) {
        *cell = stone;
    }
    let line = won(cells, at, stone);
    if !line.is_empty() {
        return Some(End { winner: Some(seat), reason: Reason::Line, line });
    }
    (!cells.contains(&0)).then_some(End { winner: None, reason: Reason::Full, line })
}

fn won(cells: &[u8], at: usize, stone: u8) -> Vec<usize> {
    let mut line = Vec::new();
    for (down, across) in DIRECTIONS {
        let (ahead, shut_ahead) = run(cells, at, (down, across), stone);
        let (behind, shut_behind) = run(cells, at, (-down, -across), stone);
        if ahead.len() + 1 + behind.len() >= ROW && !(shut_ahead && shut_behind) {
            line.extend(ahead);
            line.extend(behind);
        }
    }
    if !line.is_empty() {
        line.push(at);
    }
    line
}

fn run(cells: &[u8], at: usize, step: (isize, isize), stone: u8) -> (Vec<usize>, bool) {
    let mut stones = Vec::new();
    for i in successors(next(at, step), |i| next(*i, step)) {
        let cell = cells.get(i).copied().unwrap_or(0);
        if cell != stone {
            return (stones, cell != 0);
        }
        stones.push(i);
    }
    (stones, false)
}

fn next(at: usize, (down, across): (isize, isize)) -> Option<usize> {
    let on = |x: usize, by: isize| x.checked_add_signed(by).filter(|x| *x < SIDE);
    Some(on(at / SIDE, down)? * SIDE + on(at % SIDE, across)?)
}
