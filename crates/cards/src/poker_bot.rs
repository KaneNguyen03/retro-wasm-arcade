//! Seeded bots using only SeatView. Normal estimates equity over sampled
//! unknown cards in small steps; it never examines opponents' real cards.
use alloc::vec::Vec;
use crate::{CardSet, Rng};
use crate::card::FULL_DECK;
use crate::poker::{rank, Move, SeatView};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Level { Easy, Normal }

pub struct Search {
    view: SeatView,
    seat: usize,
    rng: Rng,
    samples: u32,
    equity: u32,
}
impl Search {
    pub fn new(view: SeatView, seat: u8, seed: u64) -> Self {
        Self { view, seat: seat as usize, rng: Rng::new(seed), samples: 0, equity: 0 }
    }
    /// At most `count` small deals, fixed total 48. Splitting work differently
    /// never changes the answer. Call with 2 per browser frame.
    pub fn step(&mut self, count: u32) -> Option<Move> {
        for _ in 0..count.min(48 - self.samples) { self.sample(); }
        (self.samples == 48).then(|| self.decision())
    }
    fn sample(&mut self) {
        let v = &self.view;
        let mut unknown: Vec<_> = FULL_DECK.minus(v.mine.union(v.board)).iter().collect();
        self.rng.shuffle(&mut unknown);
        let mut pos = 0;
        let mut board = v.board;
        while board.len() < 5 { board = board.with(unknown[pos]); pos += 1; }
        let mine = rank(v.mine.union(board));
        let mut ties = 1;
        let mut beaten = false;
        for (i, &folded) in v.folded.iter().enumerate() {
            if i == self.seat || folded { continue; }
            let other = CardSet::of(&unknown[pos..pos + 2]); pos += 2;
            let score = rank(other.union(board));
            if score > mine { beaten = true; }
            if score == mine { ties += 1; }
        }
        if !beaten { self.equity += 600 / ties; }
        self.samples += 1;
    }
    fn decision(&self) -> Move {
        let v = &self.view;
        let eq = self.equity / 48;
        let call = v.to_call;
        let price = call * 600 / (v.pot + call).max(1);
        if call > 0 && eq + 35 < price { return Move::Fold; }
        if v.can_raise && eq > 390 {
            return Move::RaiseTo((v.min_raise.max(v.bets[self.seat] + call + v.pot / 2)).min(v.max_raise));
        }
        if call == 0 { Move::Check } else { Move::Call }
    }
}

pub fn choose(view: SeatView, seat: u8, level: Level, seed: u64) -> Move {
    if level == Level::Normal { return Search::new(view, seat, seed).step(48).unwrap(); }
    let mut rng = Rng::new(seed);
    if view.can_raise && rng.below(8) == 0 { return Move::RaiseTo(view.min_raise.min(view.max_raise)); }
    if view.to_call == 0 { Move::Check }
    else if view.to_call > view.max_raise / 3 && rng.below(3) == 0 { Move::Fold }
    else { Move::Call }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Game, poker::Table};
    #[test]
    fn search_partition_is_deterministic_and_bots_are_legal() {
        for seed in 0..100 {
            let mut t = Table::deal(seed, &[100; 6], 0, 2).unwrap();
            while !t.is_over() {
                let seat = t.turn;
                let v = t.view(seat);
                let mut search = Search::new(v.clone(), seat, seed);
                let mut stepped = None;
                for _ in 0..24 { stepped = search.step(2); }
                let whole = choose(v.clone(), seat, Level::Normal, seed);
                assert_eq!(stepped, Some(whole));
                assert!(t.check(seat, choose(v, seat, Level::Easy, seed)).is_ok());
                t.apply(seat, whole).unwrap();
            }
            assert!(t.settlement().unwrap().is_balanced());
        }
    }
}
