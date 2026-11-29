//! Hidden tests (evals/hard): how long a Poker betting round, and so a hand, can go on.
use cards::poker::{Move, Table};
use cards::{Game, Rng};

#[test]
fn a_betting_round_allows_one_bet_and_three_raises() {
    // Before the flop the big blind is the bet: three raises, then only calls.
    let mut t = Table::deal(1, &[1000, 1000], 0, 20).unwrap();
    for (seat, to) in [(0u8, 40u32), (1, 60), (0, 80)] {
        t.apply(seat, Move::RaiseTo(to)).unwrap();
    }
    assert!(!t.can_raise(1));
    assert!(t.check(1, Move::RaiseTo(100)).is_err());
    assert!(t.check(1, Move::RaiseTo(1000)).is_err(), "not even all in");
    assert!(!t.legal_moves(1).iter().any(|m| matches!(m, Move::RaiseTo(_))));
    assert!(!t.view(1).can_raise);
    t.apply(1, Move::Call).unwrap();
    // After the flop: a bet and three raises.
    assert_eq!(t.street, 1);
    let first = t.turn;
    let other = 1 - first;
    for (seat, to) in [(first, 20u32), (other, 40), (first, 60), (other, 80)] {
        t.apply(seat, Move::RaiseTo(to)).unwrap();
    }
    assert!(!t.can_raise(first));
    t.apply(first, Move::Call).unwrap();
    assert_eq!(t.street, 2);
    assert!(t.can_raise(t.turn), "a new round opens raising again");
}

#[test]
fn every_hand_ends_within_a_bounded_number_of_moves() {
    // Whatever the stacks, a hand of n seats takes at most
    // 4 rounds x (4 bets + 1) x n moves, plus n x n for short all ins, even
    // when every player keeps raising the minimum.
    let mut rng = Rng::new(77);
    for seed in 0..3000 {
        let n = 2 + rng.below(5);
        let stacks: Vec<u32> = (0..n).map(|_| 1 + rng.below(9_999) as u32).collect();
        let mut t = Table::deal(seed, &stacks, rng.below(n) as u8, 2).unwrap();
        let mut moves = 0usize;
        while !t.is_over() {
            let seat = t.turn;
            let v = t.view(seat);
            let mv = if v.can_raise && rng.below(4) != 0 { Move::RaiseTo(v.min_raise.min(v.max_raise)) } else if v.to_call > 0 { Move::Call } else { Move::Check };
            t.apply(seat, mv).unwrap();
            moves += 1;
            assert!(moves <= 4 * 5 * n + n * n, "seed {seed}: more than {moves} moves at {n} seats");
        }
    }
}

#[test]
fn guard_raising_is_open_at_the_start_of_every_round() {
    let mut t = Table::deal(1, &[1000, 1000, 1000], 0, 20).unwrap();
    for _ in 0..4 {
        if t.is_over() {
            break;
        }
        let street = t.street;
        assert!(t.can_raise(t.turn), "street {street}");
        while !t.is_over() && t.street == street {
            let seat = t.turn;
            let mv = if t.to_call(seat) > 0 { Move::Call } else { Move::Check };
            t.apply(seat, mv).unwrap();
        }
    }
    assert!(t.is_over());
    assert_eq!(t.settlement().unwrap().units.iter().sum::<i32>(), 0);
}
