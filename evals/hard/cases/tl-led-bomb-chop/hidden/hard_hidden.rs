//! Hidden tests (evals/hard): what counts as a chop in Tiến lên.
use cards::tien_len::{Move, Rules, Table};
use cards::{CardSet, Game};

fn set(s: &str) -> CardSet {
    CardSet::parse(s).unwrap()
}
fn table(hands: [&str; 4], starter: Option<u8>) -> Table {
    Table::new(hands.map(set), starter, Rules::BARE)
}

#[test]
fn a_higher_bomb_on_a_led_bomb_is_an_ordinary_play() {
    let mut t = table(["3s 3h 4d 4c 5s 5h 9d", "6s 6h 7d 7c 8s 8h Kd", "Js", "Qs"], Some(0));
    t.apply(0, Move::Play(set("3s 3h 4d 4c 5s 5h"))).unwrap();
    let out = t.apply(1, Move::Play(set("6s 6h 7d 7c 8s 8h"))).unwrap();
    assert!(!out.chop, "three pairs over led three pairs is not a chop");
    assert_eq!(t.chain, None);
}

#[test]
fn a_led_four_of_a_kind_beaten_by_a_higher_one_costs_nothing() {
    // Seat 0 leads four 5s, seat 1 beats them with four 9s, everyone passes,
    // then the hand is played out with singles: nobody was chopped.
    let mut t = table(["5s 5c 5d 5h 3s", "9s 9c 9d 9h 4s", "6s 7d", "8s Jd"], Some(0));
    t.apply(0, Move::Play(set("5s 5c 5d 5h"))).unwrap();
    assert!(!t.apply(1, Move::Play(set("9s 9c 9d 9h"))).unwrap().chop);
    for s in [2, 3, 0] {
        t.apply(s, Move::Pass).unwrap();
    }
    assert_eq!(t.chops, [0; 4], "no chop to settle when the round ends");
    assert_eq!(t.chain, None);
}

#[test]
fn guard_a_bomb_on_a_two_and_a_bomb_on_that_bomb_are_chops() {
    let mut t = table(["2h 9d", "3s 3h 4d 4c 5s 5h Kd", "6s 6h 7d 7c 8s 8h Js", "Qs"], Some(0));
    t.apply(0, Move::Play(set("2h"))).unwrap();
    assert!(t.apply(1, Move::Play(set("3s 3h 4d 4c 5s 5h"))).unwrap().chop);
    assert!(t.apply(2, Move::Play(set("6s 6h 7d 7c 8s 8h"))).unwrap().chop);
    assert_eq!(t.chain, Some((2, 1, 2 + 3)));
}

#[test]
fn guard_a_higher_bomb_still_beats_a_led_bomb() {
    let mut t = table(["3s 3h 4d 4c 5s 5h 9d", "6s 6h 7d 7c 8s 8h Kd", "Js", "Qs"], Some(0));
    t.apply(0, Move::Play(set("3s 3h 4d 4c 5s 5h"))).unwrap();
    assert_eq!(t.check(1, Move::Play(set("6s 6h 7d 7c 8s 8h"))), Ok(()));
}
