//! Hidden tests (evals/hard): auto-finish and what it may depend on.
use cards::tien_len::{Move, Rules, Table, SEATS};
use cards::{Card, CardSet, Game, Rng};

fn set(s: &str) -> CardSet {
    CardSet::parse(s).unwrap()
}

#[test]
fn the_same_view_gets_the_same_answer_whatever_the_others_hold() {
    // Seat 0 leads with 2h As Ad. Seat 1 holds a four of a kind (which
    // could chop the 2) or not: seat 0 sees the same table both times.
    let r = Rules::BARE;
    let a = Table::new([set("2h As Ad"), set("3s 4s 5c 6d"), set("Kd Kh"), set("6h 7h")], Some(0), r);
    let b = Table::new([set("2h As Ad"), set("9s 9h 9d 9c"), set("Kd Kh"), set("6h 7h")], Some(0), r);
    assert_eq!(a.view(0), b.view(0));
    assert_eq!(a.auto_finish(0), b.auto_finish(0));
}

#[test]
fn dealing_the_unseen_cards_differently_never_changes_the_answer() {
    // Random small hands, seat 0 to lead. The cards seat 0 cannot see are
    // dealt to the other three in two different ways (same hand sizes).
    let mut rng = Rng::new(0x5EED);
    let mut answers = 0;
    for round in 0..4000 {
        let mut deck: Vec<Card> = (0..52u8).map(Card).collect();
        rng.shuffle(&mut deck);
        let sizes = [1 + rng.below(5), 1 + rng.below(6), 1 + rng.below(6), 1 + rng.below(6)];
        let mine = CardSet::of(&deck[..sizes[0]]);
        let mut rest: Vec<Card> = deck[sizes[0]..sizes[0] + sizes[1] + sizes[2] + sizes[3]].to_vec();
        let deal = |rest: &[Card]| {
            let (a, b) = rest.split_at(sizes[1]);
            let (b, c) = b.split_at(sizes[2]);
            [mine, CardSet::of(a), CardSet::of(b), CardSet::of(c)]
        };
        let one = Table::new(deal(&rest), Some(0), Rules::BARE);
        rng.shuffle(&mut rest);
        let two = Table::new(deal(&rest), Some(0), Rules::BARE);
        assert_eq!(one.view(0), two.view(0), "round {round}");
        assert_eq!(one.auto_finish(0), two.auto_finish(0), "round {round}: {:?} against {:?} and {:?}", mine, &one.hands[1..], &two.hands[1..]);
        answers += one.auto_finish(0).is_some() as u32;
    }
    assert!(answers > 0);
}

#[test]
fn guard_a_hand_that_is_one_legal_play_still_goes_out_by_itself() {
    let r = Rules::BARE;
    let t = Table::new([set("9s 9h"), set("3s 4s"), set("Kd"), set("Ah")], Some(0), r);
    assert_eq!(t.auto_finish(0), Some(set("9s 9h")));
    assert_eq!(t.auto_finish(1), None, "not this seat's turn");
    let mut t = Table::new([set("9s 9h"), set("3s 4s 5d"), set("Kd"), set("Ah")], Some(1), r);
    t.apply(1, Move::Play(set("3s"))).unwrap();
    t.apply(2, Move::Pass).unwrap();
    t.apply(3, Move::Pass).unwrap();
    assert_eq!(t.auto_finish(0), None, "a pair cannot follow a single");
    // A first hand: the one play must hold the lowest card.
    let t = Table::new([set("3s 4d 5h"), set("6s"), set("7s"), set("8s")], None, r);
    assert_eq!(t.auto_finish(0), Some(set("3s 4d 5h")));
}

#[test]
fn guard_whatever_auto_finish_answers_is_a_legal_play_of_the_seat_to_move() {
    for seed in 0..300u64 {
        let mut t = Table::deal_seated(seed, None, [true; SEATS], Rules::BARE);
        let mut n = 0;
        while !t.is_over() {
            let seat = t.turn;
            if let Some(p) = t.auto_finish(seat) {
                assert_eq!(t.check(seat, Move::Play(p)), Ok(()), "seed {seed}");
            }
            for other in (0..SEATS as u8).filter(|&s| s != seat) {
                assert_eq!(t.auto_finish(other), None, "seed {seed}");
            }
            let m = t.legal_moves(seat)[0];
            t.apply(seat, m).unwrap();
            n += 1;
            assert!(n < 400);
        }
    }
}
