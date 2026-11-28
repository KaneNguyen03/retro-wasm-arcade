use cards::{CardSet, Game, Rng};
use cards::poker::{Table, Move, rank};

fn set(s: &str) -> CardSet { CardSet::parse(s).unwrap() }

#[test]
fn ranking_categories_and_kickers() {
    let cases = ["As Jd 9h 6s 3c", "As Ad 9h 6s 3c", "As Ad 9h 9s 3c", "As Ad Ah 6s 3c", "As 2d 3h 4s 5c", "As Js 9s 6s 3s", "As Ad Ah 6s 6c", "As Ad Ah Ac 3c", "9s Ts Js Qs Ks"];
    for pair in cases.windows(2) { assert!(rank(set(pair[0])) < rank(set(pair[1])), "{pair:?}"); }
    assert!(rank(set("2s 3d 4h 5s 6c")) > rank(set("As 2d 3h 4s 5c")));
    assert_eq!(rank(set("As Kd Qh Js Tc")), rank(set("Ah Ks Qd Jc Ts")));
    assert!(rank(set("As Ad Kh 6s 3c")) > rank(set("As Ad Qh Js Tc")));
    assert_eq!(rank(set("As Ks Qs Js Ts 2c 3d")), rank(set("As Ks Qs Js Ts")));
}

#[test]
fn heads_up_blinds_and_four_rounds() {
    let mut t = Table::deal(5, &[100, 100], 0, 2).unwrap();
    assert_eq!(t.turn, 0);
    assert_eq!(t.bets, vec![1, 2]);
    t.apply(0, Move::Call).unwrap();
    t.apply(1, Move::Check).unwrap();
    assert_eq!(t.board.len(), 3);
    assert_eq!(t.turn, 1);
    for n in [4, 5, 5] {
        t.apply(1, Move::Check).unwrap();
        t.apply(0, Move::Check).unwrap();
        assert_eq!(t.board.len(), n);
    }
    assert!(t.is_over());
    assert!(t.settlement().unwrap().is_balanced());
}

#[test]
fn refusals_leave_state_unchanged_and_short_all_in_does_not_reopen() {
    let mut t = Table::deal(7, &[100, 100, 7], 0, 2).unwrap();
    t.apply(0, Move::RaiseTo(6)).unwrap();
    t.apply(1, Move::Call).unwrap();
    t.apply(2, Move::RaiseTo(7)).unwrap();
    let before = format!("{t:?}");
    assert!(t.apply(0, Move::RaiseTo(11)).is_err());
    assert_eq!(before, format!("{t:?}"));
    t.apply(0, Move::Call).unwrap();
    t.apply(1, Move::Call).unwrap();
    assert_eq!(t.board.len(), 3);
}

#[test]
fn random_hands_conserve_every_chip_and_hide_holes() {
    let mut rng = Rng::new(33);
    for seed in 0..2000 {
        let n = 2 + rng.below(5);
        let stacks: Vec<_> = (0..n).map(|_| 1 + rng.below(200) as u32).collect();
        let total: u32 = stacks.iter().sum();
        let mut t = Table::deal(seed, &stacks, rng.below(n) as u8, 2).unwrap();
        for _ in 0..1000 {
            assert_eq!(t.stacks.iter().sum::<u32>() + t.pot(), total);
            for seat in 0..n {
                let v = t.view(seat as u8);
                assert_eq!(v.mine, t.hand(seat as u8));
                if !t.is_over() { assert!(v.shown.iter().all(|s| s.is_empty())); }
                for other in 0..n {
                    if other != seat { assert!(v.mine.intersect(t.hand(other as u8)).is_empty()); }
                }
            }
            if t.is_over() { break; }
            let choices = t.legal_moves(t.turn);
            assert!(!choices.is_empty());
            let m = choices[rng.below(choices.len())];
            t.apply(t.turn, m).unwrap();
        }
        assert!(t.is_over(), "seed {seed}");
        assert_eq!(t.stacks.iter().sum::<u32>(), total);
        assert!(t.settlement().unwrap().is_balanced());
    }
}

#[test]
fn seven_card_ranking_matches_best_of_every_five_card_subset() {
    use cards::card::shuffled_deck;
    let mut rng = Rng::new(709);
    for _ in 0..5000 {
        let deck = shuffled_deck(&mut rng);
        let seven = CardSet::of(&deck[..7]);
        let mut best = 0;
        for a in 0..7 {
            for b in a + 1..7 {
                best = best.max(rank(seven.without(deck[a]).without(deck[b])));
            }
        }
        assert_eq!(rank(seven), best, "{seven:?}");
    }
}

#[test]
fn a_winner_can_carry_the_whole_table_into_the_next_hand() {
    let mut t = Table::deal(1, &[30_000, 30_000], 0, 2).unwrap();
    t.apply(0, Move::RaiseTo(30_000)).unwrap();
    t.apply(1, Move::Call).unwrap();
    assert_eq!(t.stacks.iter().sum::<u32>(), 60_000);
    assert!(Table::deal(1, &[59_999, 1], 0, 2).is_ok());
    assert!(Table::deal(1, &[60_000, 1], 0, 2).is_err());
    assert!(Table::deal(1, &[u32::MAX, u32::MAX], 0, 2).is_err());
}

#[test]
fn busted_and_sitting_out_seats_are_not_dealt() {
    let t = Table::deal(4, &[100, 0, 100, 0], 1, 2).unwrap();
    assert!(t.hand(1).is_empty() && t.hand(3).is_empty());
    assert_eq!(t.button, 2);
    assert_eq!(t.turn, 2);
    assert!(Table::deal(4, &[0, 100], 0, 2).is_err());
}
