//! Hidden tests (evals/hard): a betting round's cap on bets and a short all in.
use cards::poker::{Move, Table};
use cards::{Game, Rng};

#[test]
fn a_short_all_in_does_not_take_one_of_the_rounds_raises() {
    // Big blind 20, four seats. Seat 3 (125 chips) calls, seat 0 raises to
    // 60, seat 1 makes a full raise to 120, the big blind folds, seat 3 goes
    // all in for 125 (5 more: short). The blind, 60 and 120 are three bets:
    // one full raise is left, and seat 0 (who faces a full raise) may make it.
    let mut t = Table::deal(1, &[1000, 1000, 1000, 125], 0, 20).unwrap();
    assert_eq!(t.turn, 3);
    t.apply(3, Move::Call).unwrap();
    t.apply(0, Move::RaiseTo(60)).unwrap();
    t.apply(1, Move::RaiseTo(120)).unwrap();
    t.apply(2, Move::Fold).unwrap();
    t.apply(3, Move::RaiseTo(125)).unwrap();
    assert!(t.can_raise(0), "the short all in used up the round's last raise");
    assert!(t.legal_moves(0).iter().any(|m| matches!(m, Move::RaiseTo(_))));
    t.apply(0, Move::RaiseTo(200)).unwrap();
    // That was the fourth full bet: now only calls.
    assert!(!t.can_raise(1));
}

#[test]
fn guard_a_round_still_stops_after_one_bet_and_three_full_raises() {
    let mut t = Table::deal(1, &[1000, 1000], 0, 20).unwrap();
    for (seat, to) in [(0u8, 40u32), (1, 60), (0, 80)] {
        t.apply(seat, Move::RaiseTo(to)).unwrap();
    }
    assert!(!t.can_raise(1));
    assert!(t.check(1, Move::RaiseTo(100)).is_err());
    assert!(t.check(1, Move::RaiseTo(1000)).is_err(), "not even all in");
    t.apply(1, Move::Call).unwrap();
    assert_eq!(t.street, 1);
    let first = t.turn;
    let other = 1 - first;
    for (seat, to) in [(first, 20u32), (other, 40), (first, 60), (other, 80)] {
        t.apply(seat, Move::RaiseTo(to)).unwrap();
    }
    assert!(!t.can_raise(first));
}

#[test]
fn guard_every_hand_still_ends_within_a_bounded_number_of_moves() {
    // 4 rounds x (4 bets + 1) x n moves, plus n x n for short all ins.
    let mut rng = Rng::new(77);
    for seed in 0..3000 {
        let n = 2 + rng.below(5);
        let stacks: Vec<u32> = (0..n).map(|_| 1 + rng.below(9_999) as u32).collect();
        let mut t = Table::deal(seed, &stacks, rng.below(n) as u8, 2).unwrap();
        let mut moves = 0usize;
        while !t.is_over() {
            let seat = t.turn;
            let v = t.view(seat);
            let mv = if v.can_raise && rng.below(4) != 0 {
                Move::RaiseTo(if rng.below(5) == 0 { v.max_raise } else { v.min_raise.min(v.max_raise) })
            } else if v.to_call > 0 {
                Move::Call
            } else {
                Move::Check
            };
            t.apply(seat, mv).unwrap();
            moves += 1;
        }
        assert!(moves <= 4 * 5 * n + n * n, "seed {seed}: {moves} moves at {n} seats");
    }
}
