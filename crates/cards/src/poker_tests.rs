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
    t.bets.fill(0); t.contributed.fill(0); t.current = 0;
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
    t.bets.fill(0); t.contributed.fill(0); t.current = 0; t.turn = 0;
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
