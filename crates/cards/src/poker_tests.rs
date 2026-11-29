use super::*;

fn set(s: &str) -> CardSet { CardSet::parse(s).unwrap() }

#[test]
fn three_all_in_stacks_make_three_separate_pots() {
    let mut t = Table::deal(1, &[10, 20, 30], 0, 2).unwrap();
    t.holes = vec![set("As Ad"), set("Ks Kd"), set("Qs Qd")];
    t.runout = ["2s", "4h", "6d", "8c", "Tc"].map(|s| crate::Card::parse(s).unwrap());
    t.apply(0, Move::RaiseTo(10)).unwrap();
    t.apply(1, Move::RaiseTo(20)).unwrap();
    // Only one seat has chips now; it can call or fold, not bet into an
    // uncontested side pot. Its unused ten stay in its stack.
    assert!(!t.can_raise(2));
    t.apply(2, Move::Call).unwrap();
    assert!(t.is_over());
    assert_eq!(t.stacks, vec![30, 20, 10]);
    assert_eq!(t.settlement().unwrap().units, vec![20, 0, -20]);
}

#[test]
fn odd_chip_goes_to_first_tied_winner_left_of_button_and_folded_cards_stay_hidden() {
    let mut t = Table::deal(1, &[100; 3], 0, 2).unwrap();
    t.holes = vec![set("2s 3s"), set("4s 5s"), set("6s 7s")];
    t.board = set("Ah Kh Qh Jh Th");
    t.contributed = vec![5, 5, 5];
    t.stacks = vec![95, 95, 95];
    t.folded = vec![false, true, false];
    t.finish(true);
    assert_eq!(t.stacks, vec![102, 95, 103]);
    let v = t.view(0);
    assert_eq!(v.shown[1], CardSet::EMPTY);
    assert_eq!(v.shown[2], t.holes[2]);
    assert!(t.settlement().unwrap().is_balanced());
}

#[test]
fn uncontested_hand_never_exposes_other_holes() {
    let mut t = Table::deal(1, &[100; 3], 0, 2).unwrap();
    t.apply(0, Move::Fold).unwrap();
    t.apply(1, Move::Fold).unwrap();
    assert!(t.is_over());
    assert!(t.view(0).shown.iter().all(|h| h.is_empty()));
    assert_eq!(t.stacks, vec![100, 99, 101]);
}

#[test]
fn cumulative_short_raises_reopen_only_when_a_full_raise_is_faced() {
    let mut t = Table::deal(1, &[100, 100, 8, 10], 3, 2).unwrap();
    // First actor seat 2 is deliberately not the short stack here: build a
    // postflop starting point with seat 0 first and no board dependence.
    t.stacks = vec![100, 100, 8, 10]; t.initial = t.stacks.clone();
    t.bets.fill(0); t.contributed.fill(0); t.current = 0; t.bets_made = 0;
    t.turn = 0;
    t.apply(0, Move::RaiseTo(6)).unwrap();
    t.apply(1, Move::Call).unwrap();
    t.apply(2, Move::RaiseTo(8)).unwrap();
    t.apply(3, Move::RaiseTo(10)).unwrap();
    assert!(!t.can_raise(0)); // four more faced, less than full six
    t.apply(0, Move::Call).unwrap(); t.apply(1, Move::Call).unwrap();
    assert_eq!(t.street, 1);
}

#[test]
fn six_seat_short_raises_can_cumulatively_reopen() {
    let mut t = Table::deal(1, &[100, 100, 8, 12, 100, 100], 3, 2).unwrap();
    t.stacks = vec![100, 100, 8, 12, 100, 100]; t.initial = t.stacks.clone();
    t.bets.fill(0); t.contributed.fill(0); t.current = 0; t.bets_made = 0; t.turn = 0;
    t.apply(0, Move::RaiseTo(6)).unwrap();
    t.apply(1, Move::Call).unwrap();
    t.apply(2, Move::RaiseTo(8)).unwrap();
    t.apply(3, Move::RaiseTo(12)).unwrap();
    t.apply(4, Move::Call).unwrap(); t.apply(5, Move::Call).unwrap();
    assert!(t.can_raise(0));
    t.apply(0, Move::RaiseTo(18)).unwrap();
}

#[test]
fn five_card_category_frequencies_match_known_deck_counts() {
    // Exhaustive 2,598,960 hands, including every straight wheel, flush,
    // quads, full house and kicker configuration. No external dependency.
    let mut frequencies = [0u32; 9];
    for a in 0..48 {
        for b in a + 1..49 {
            for c in b + 1..50 {
                for d in c + 1..51 {
                    for e in d + 1..52 {
                        let hand = CardSet((1 << a) | (1 << b) | (1 << c) | (1 << d) | (1 << e));
                        frequencies[(rank(hand) >> 20) as usize] += 1;
                    }
                }
            }
        }
    }
    assert_eq!(frequencies, [1302540, 1098240, 123552, 54912, 10200, 5108, 3744, 624, 40]);
}

#[test]
fn a_betting_round_allows_one_bet_and_three_raises() {
    // Before the flop the big blind is the bet: three raises, then only calls.
    let mut t = Table::deal(1, &[1000, 1000], 0, 20).unwrap();
    for (seat, to) in [(0u8, 40u32), (1, 60), (0, 80)] {
        t.apply(seat, Move::RaiseTo(to)).unwrap();
    }
    assert!(!t.can_raise(1));
    assert_eq!(t.check(1, Move::RaiseTo(100)), Err(Refusal::RaiseNotReopened));
    assert_eq!(t.check(1, Move::RaiseTo(1000)), Err(Refusal::RaiseNotReopened), "not even all in");
    assert!(!t.legal_moves(1).iter().any(|m| matches!(m, Move::RaiseTo(_))));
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
    // The online tables pay storage writes per move: whatever the stacks, a
    // hand of n seats takes at most 4 rounds x (4 bets + 1) x n moves, plus
    // n x n for short all ins (one per seat a hand), even when every player
    // keeps raising the minimum or going all in.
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
                // Mostly the minimum, sometimes everything (often a short all in).
                Move::RaiseTo(if rng.below(5) == 0 { v.max_raise } else { v.min_raise.min(v.max_raise) })
            } else if v.to_call > 0 { Move::Call } else { Move::Check };
            t.apply(seat, mv).unwrap();
            moves += 1;
        }
        // Plus each seat's one short all in a hand, each answered by the others.
        assert!(moves <= 4 * 5 * n + n * n, "seed {seed}: {moves} moves at {n} seats");
    }
}

#[test]
fn a_short_all_in_does_not_use_up_a_bet_of_the_cap() {
    // The re-check's case: big blind 20, four seats. Seat 3 (125 chips) calls,
    // seat 0 raises to 60, seat 1 makes a full raise to 120, the big blind
    // folds, seat 3 goes all in for 125 (5 more: short). Seat 1's full raise
    // reopened raising for seat 0, and the short all in must not take it away.
    let mut t = Table::deal(1, &[1000, 1000, 1000, 125], 0, 20).unwrap();
    assert_eq!(t.turn, 3);
    t.apply(3, Move::Call).unwrap();
    t.apply(0, Move::RaiseTo(60)).unwrap();
    t.apply(1, Move::RaiseTo(120)).unwrap();
    t.apply(2, Move::Fold).unwrap();
    t.apply(3, Move::RaiseTo(125)).unwrap();
    assert_eq!(t.bets_made, 3, "the blind, 60 and 120; not the short 125");
    assert!(t.can_raise(0));
    t.apply(0, Move::RaiseTo(200)).unwrap();
    // That was the fourth full bet: now only calls.
    assert!(!t.can_raise(1));
}

#[test]
fn best_five_keeps_the_cards_that_make_the_hand() {
    let cards = CardSet::parse("Ah Kh Qh Jh Th 2c 3d").unwrap();
    assert_eq!(best_five(cards), CardSet::parse("Ah Kh Qh Jh Th").unwrap());
    let pair = CardSet::parse("9s 9d 2c 4h 7s Kd Qc").unwrap();
    let five = best_five(pair);
    assert_eq!(five.len(), 5);
    assert_eq!(rank(five), rank(pair));
}

#[test]
fn equity_counts_the_cards_to_come() {
    // Aces against kings on a dry flop: the aces are far ahead.
    let e = equity(&[set("As Ad"), set("Ks Kd")], set("2c 7h 9d")).unwrap();
    assert!(e[0] > 0.85 && (e[0] + e[1] - 1.0).abs() < 1e-4, "{e:?}");
    // On the river it is decided.
    let e = equity(&[set("As Ad"), set("Ks Kd")], set("2c 7h 9d Kc 3s")).unwrap();
    assert_eq!(e, vec![0.0, 1.0]);
    assert!(equity(&[set("As Ad"), set("Ks Kd")], CardSet::EMPTY).is_none());
}
