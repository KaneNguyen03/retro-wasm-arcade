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

/// What a Poker player who did not act in time does: check when they can;
/// call when it cannot cost them chips (every other live seat is all in for
/// no more than this seat has in: the excess comes back); otherwise fold. A
/// stand-in never puts a person's chips at risk.
pub fn stand_in(v: &SeatView, seat: u8) -> Move {
    if v.to_call == 0 {
        return Move::Check;
    }
    let others = || (0..v.folded.len()).filter(|&i| !v.folded[i] && i != seat as usize);
    let most = others().map(|i| v.contributed[i]).max().unwrap_or(0);
    if others().all(|i| v.stacks[i] == 0) && v.contributed.get(seat as usize).is_some_and(|&c| c >= most) { Move::Call } else { Move::Fold }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Game, poker::Table};

    fn view(to_call: u32, stacks: &[u32], contributed: &[u32], folded: &[bool]) -> SeatView {
        SeatView {
            mine: CardSet::EMPTY,
            board: CardSet::EMPTY,
            shown: Vec::new(),
            stacks: stacks.to_vec(),
            bets: alloc::vec![0; stacks.len()],
            contributed: contributed.to_vec(),
            folded: folded.to_vec(),
            turn: 0,
            button: 0,
            street: 0,
            pot: 0,
            to_call,
            min_raise: 0,
            max_raise: 0,
            can_raise: false,
            over: false,
        }
    }

    #[test]
    fn a_stand_in_checks_calls_only_when_it_cannot_cost_chips_else_folds() {
        let live = [false, false];
        assert_eq!(stand_in(&view(0, &[100, 100], &[0, 0], &live), 0), Move::Check);
        assert_eq!(stand_in(&view(10, &[90, 100], &[10, 20], &live), 0), Move::Fold);
        assert_eq!(stand_in(&view(10, &[90, 0], &[10, 8], &live), 0), Move::Call, "the other seat is all in for less than this one has in");
        assert_eq!(stand_in(&view(10, &[90, 0], &[10, 15], &live), 0), Move::Fold, "the other seat is all in for more than this one has in");
        assert_eq!(stand_in(&view(10, &[90, 0], &[10, 10], &live), 0), Move::Call, "the other seat is all in for exactly what this one has in");
        assert_eq!(stand_in(&view(10, &[90, 0, 500], &[10, 8, 40], &[false, false, true]), 0), Move::Call, "a folded seat does not count");
        assert_eq!(stand_in(&view(10, &[90, 0], &[10, 8], &live), 7), Move::Fold, "no such seat");
    }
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

    #[test]
    fn bots_stay_legal_with_uneven_tiny_and_sitting_out_stacks() {
        let sets: [(&[u32], u8, u32); 6] = [
            (&[1000, 3, 0, 57], 3, 20),
            (&[5, 1000, 1000, 0, 7, 400], 0, 10),
            (&[60; 6], 2, 50),
            (&[2, 3], 1, 2),
            (&[20, 20], 0, 20),
            (&[10, 20], 0, 20),
        ];
        for (stacks, button, bb) in sets {
            for seed in 0..100u64 {
                let mut t = Table::deal(seed, stacks, button, bb).unwrap();
                let at = |ply: u64| alloc::format!("{stacks:?} seed {seed} ply {ply}");
                if stacks == [10, 20] {
                    assert!(t.is_over() && t.settlement().unwrap().is_balanced(), "{}", at(0));
                }
                let mut ply = 0u64;
                while !t.is_over() {
                    let s = t.turn;
                    let v = t.view(s);
                    if stacks == [20, 20] && ply == 0 {
                        assert!(!v.can_raise && v.to_call == 10, "{}", at(ply));
                    }
                    let level = if (seed + s as u64).is_multiple_of(2) { Level::Easy } else { Level::Normal };
                    let mv = choose(v.clone(), s, level, seed ^ ply);
                    assert_eq!(t.check(s, mv), Ok(()), "{}: {mv:?}", at(ply));
                    assert!(!(mv == Move::Fold && v.to_call == 0), "{}: folded a free check", at(ply));
                    let mut search = Search::new(v.clone(), s, seed ^ ply);
                    let mut stepped = None;
                    for _ in 0..24 { stepped = search.step(2); }
                    assert_eq!(stepped, Some(choose(v, s, Level::Normal, seed ^ ply)), "{}", at(ply));
                    t.apply(s, mv).unwrap();
                    ply += 1;
                }
                assert!(t.settlement().unwrap().is_balanced(), "{}", at(ply));
            }
        }
    }
}
