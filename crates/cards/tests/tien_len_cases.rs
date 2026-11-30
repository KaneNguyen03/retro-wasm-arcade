//! Tiến lên rules, case by case: chop chains, refusals, outright wins and
//! the settlement of rigged hands, each with its exact expected units.

use cards::tien_len::{
    beats, classify, instant_win_with, leftover, leftover_with, Breakdown, Combo, Instant, Kind, Move, Outcome, Payout, Refusal, Rules, Table,
};
use cards::{Card, CardSet, Game};

const EMPTY: CardSet = CardSet::EMPTY;

fn set(s: &str) -> CardSet {
    CardSet::parse(s).unwrap_or_else(|| panic!("bad cards {s}"))
}

fn card(s: &str) -> Card {
    Card::parse(s).unwrap_or_else(|| panic!("bad card {s}"))
}

fn combo(s: &str) -> Combo {
    classify(set(s)).unwrap_or_else(|| panic!("{s} is not a combination"))
}

fn table(hands: [&str; 4], starter: Option<u8>) -> Table {
    with(hands, starter, Rules::BARE)
}

fn with(hands: [&str; 4], starter: Option<u8>, rules: Rules) -> Table {
    Table::new(hands.map(set), starter, rules)
}

fn play(t: &mut Table, seat: u8, cards: &str) -> Outcome {
    let mv = if cards.is_empty() { Move::Pass } else { Move::Play(set(cards)) };
    t.apply(seat, mv).unwrap_or_else(|r| panic!("{seat} {cards}: {r:?}"))
}

fn run(t: &mut Table, moves: &[(u8, &str)]) -> Outcome {
    moves.iter().fold(Outcome::default(), |_, &(s, c)| play(t, s, c))
}

fn units(t: &Table) -> Vec<i32> {
    let s = t.settlement().expect("the hand is over");
    assert!(s.is_balanced(), "{s:?}");
    let b = t.breakdown().unwrap();
    for (seat, &u) in s.units.iter().enumerate() {
        assert_eq!(u, b.total(seat));
    }
    s.units
}

fn breakdown(t: &Table) -> Breakdown {
    t.breakdown().expect("the hand is over")
}

fn bits(b: u32) -> Rules {
    Rules::BARE.with_bits(b).unwrap()
}

fn no_two_finish() -> Rules {
    Rules { no_two_finish: true, ..Rules::BARE }
}

#[test]
fn a_three_link_chop_chain_is_paid_whole_by_the_last_one_chopped() {
    let mut t = table(["2h 3d", "4s 4h 5d 5c 6s 6h Jd", "9s 9h 9d 9c 7c", "10s 10h Js Jh Qs Qh Ks Kh 3c"], Some(0));
    play(&mut t, 0, "2h");
    let o2 = play(&mut t, 1, "4s 4h 5d 5c 6s 6h");
    assert!(o2.chop);
    assert_eq!(t.chain, Some((1, 0, 2)));
    let o3 = play(&mut t, 2, "9s 9h 9d 9c");
    assert!(o3.chop);
    assert_eq!(t.chain, Some((2, 1, 5)));
    let o4 = play(&mut t, 3, "10s 10h Js Jh Qs Qh Ks Kh");
    assert!(o4.chop);
    assert_eq!(t.chain, Some((3, 2, 9)));
    play(&mut t, 0, "");
    play(&mut t, 1, "");
    assert_eq!(t.chops, [0; 4]);
    let o7 = play(&mut t, 2, "");
    assert_eq!(o7.round_won_by, Some(3));
    assert_eq!(t.chops, [0, 0, -9, 9]);
    assert_eq!(t.chain, None);
    assert_eq!(t.turn, 3);
}

#[test]
fn the_first_one_chopped_chops_back_and_collects_the_whole_chain() {
    let mut t = table(["2h 3s 3h 4s 4h 5s 5h 6s 6h Kd", "9s 9h 9d 9c 7c", "Js", "Qs"], Some(0));
    play(&mut t, 0, "2h");
    let o1 = play(&mut t, 1, "9s 9h 9d 9c");
    assert!(o1.chop);
    assert_eq!(t.chain, Some((1, 0, 2)));
    play(&mut t, 2, "");
    play(&mut t, 3, "");
    assert_eq!(t.turn, 0);
    let o2 = play(&mut t, 0, "3s 3h 4s 4h 5s 5h 6s 6h");
    assert!(o2.chop);
    assert_eq!(t.chain, Some((0, 1, 6)));
    let o3 = play(&mut t, 1, "");
    assert_eq!(o3.round_won_by, Some(0));
    assert_eq!(t.chops, [6, -6, 0, 0]);
    assert_eq!(t.turn, 0);
}

#[test]
fn a_seat_out_on_a_2_is_still_chopped_and_the_last_seat_in_wins_the_round_at_once() {
    let mut t = table(["2h", "5s 6s", "7s 8s", "4s 4h 5d 5c 6d 6h 9c"], Some(0));
    let o1 = play(&mut t, 0, "2h");
    assert_eq!(o1.finished, Some(1));
    run(&mut t, &[(1, ""), (2, "")]);
    let o4 = play(&mut t, 3, "4s 4h 5d 5c 6d 6h");
    assert_eq!(o4, Outcome { chop: true, finished: None, round_won_by: Some(3), hand_over: false });
    assert_eq!(t.trick, None);
    assert_eq!(t.chain, None);
    assert_eq!(t.chops, [-2, 0, 0, 2]);
    assert_eq!(t.turn, 3);
    run(&mut t, &[(3, "9c"), (1, ""), (2, ""), (1, "5s"), (2, "8s"), (1, ""), (2, "7s")]);
    assert!(t.is_over());
    assert_eq!(t.finish, [0, 3, 2, 1]);
    let b = breakdown(&t);
    assert_eq!((b.places, b.chops, b.leftovers), ([2, -2, -1, 1], [-2, 0, 0, 2], [0; 4]));
    assert_eq!(units(&t), [0, -2, -1, 3]);
}

#[test]
fn only_the_2_on_the_table_is_chopped_not_an_earlier_2_it_beat() {
    let mut t = table(["2s 3c", "2h 4c", "5s 5h 6d 6c 7s 7h 8c", "9s"], Some(0));
    play(&mut t, 0, "2s");
    let o1 = play(&mut t, 1, "2h");
    assert!(!o1.chop);
    assert_eq!(t.chain, None);
    let o2 = play(&mut t, 2, "5s 5h 6d 6c 7s 7h");
    assert!(o2.chop);
    assert_eq!(t.chain, Some((2, 1, 2)));
    let o5 = run(&mut t, &[(3, ""), (0, ""), (1, "")]);
    assert_eq!(o5.round_won_by, Some(2));
    assert_eq!(t.chops, [0, -2, 2, 0]);
}

#[test]
fn two_leaders_stuck_from_one_round_end_rank_the_last_stuck_higher() {
    let mut t = with(["Ah", "2s", "2c", "4s 5s"], Some(0), no_two_finish());
    let o1 = play(&mut t, 0, "Ah");
    assert_eq!(o1.finished, Some(1));
    assert_eq!(t.check(1, Move::Play(set("2s"))), Err(Refusal::NoFinishOnTwos));
    assert_eq!(t.legal_moves(1), [Move::Pass]);
    play(&mut t, 1, "");
    assert_eq!(t.check(2, Move::Play(set("2c"))), Err(Refusal::NoFinishOnTwos));
    play(&mut t, 2, "");
    let o = play(&mut t, 3, "");
    assert_eq!(o, Outcome { chop: false, finished: None, round_won_by: Some(0), hand_over: true });
    assert_eq!(t.stuck, [false, true, true, false]);
    assert_eq!(t.bottom, [1, 2]);
    assert_eq!(t.finish, [0, 3, 2, 1]);
    assert_eq!(t.hands[3], set("4s 5s"));
    let b = breakdown(&t);
    assert_eq!((b.places, b.chops, b.leftovers), ([2, -2, -1, 1], [0; 4], [1, -1, 0, 0]));
    assert_eq!(units(&t), [3, -3, -1, 1]);
}

#[test]
fn a_refusal_names_the_first_reason_in_order() {
    let t = table(["3s 4s 6s 9d", "5s", "7s", "8s"], None);
    assert_eq!(t.check(0, Move::Play(set("4s 6s"))), Err(Refusal::NotACombination));
    assert_eq!(t.check(0, Move::Play(set("4s"))), Err(Refusal::MustInclude(Card(0))));
    assert_eq!(t.check(0, Move::Play(set("3s 5s"))), Err(Refusal::NotInHand));
    assert_eq!(t.check(0, Move::Play(set("3s 4s 6s"))), Err(Refusal::NotACombination));
    assert_eq!(t.check(1, Move::Pass), Err(Refusal::NotYourTurn));

    let mut u = with(["2h 3c", "2s", "6s", "7s"], Some(0), no_two_finish());
    play(&mut u, 0, "2h");
    assert_eq!(u.check(1, Move::Play(set("2s"))), Err(Refusal::DoesNotBeat));
    assert_eq!(u.legal_moves(1), [Move::Pass]);

    let mut v = with(["2s 3c", "2h", "6s", "7s"], Some(0), no_two_finish());
    play(&mut v, 0, "2s");
    assert_eq!(v.check(1, Move::Play(set("2h"))), Err(Refusal::NoFinishOnTwos));
    assert_eq!(v.legal_moves(1), [Move::Pass]);
}

#[test]
fn practice_plays_on_after_an_outright_win_at_a_first_deal() {
    let hands = [set("3c 4c 5c"), set("3s 4s 5s 6s 7s 8s 9s 10s Js Qs Ks As 2h"), set("3d 4d 5d"), set("3h 4h 5h")];
    let mut t = Table::new(hands, None, Rules::PRACTICE);
    assert_eq!(t.instant, Some((1, Instant::Dragon)));
    assert_eq!(t.finish, [1]);
    assert_eq!(t.turn, 0);
    assert_eq!(t.must_include, Some(card("3c")));
    assert!(!t.is_over());
    assert_eq!(t.unseen(0), set("3d 4d 5d 3h 4h 5h"));
    let o1 = play(&mut t, 0, "3c 4c 5c");
    assert_eq!(o1.finished, Some(2));
    assert_eq!(t.turn, 2);
    assert_eq!(t.must_include, None);
    let o = play(&mut t, 2, "3d 4d 5d");
    assert_eq!(o.finished, Some(3));
    assert!(o.hand_over);
    assert_eq!(t.finish, [1, 0, 2, 3]);
    assert_eq!(t.cong, [false; 4]);
    assert!(!t.spade_out);
    assert_eq!(units(&t), [-2, 6, -2, -2]);
    assert_eq!(t.out_with()[1], EMPTY);
}

fn two_seat_chop_at_the_end() -> (Table, Outcome) {
    let mut u = Table::new_seated([set("2h 5d"), set("9s 9h 9d 9c"), EMPTY, EMPTY], [true, true, false, false], Some(0), Rules::BARE);
    play(&mut u, 0, "2h");
    let out = play(&mut u, 1, "9s 9h 9d 9c");
    (u, out)
}

#[test]
fn after_the_hand_is_over_nothing_is_offered_and_nothing_changes() {
    let (mut t, _) = two_seat_chop_at_the_end();
    assert_eq!(t.finish, [1, 0]);
    assert_eq!(t.hands[0], set("5d"));
    for s in 0..4 {
        assert!(t.legal_moves(s).is_empty(), "{s}");
        assert_eq!(t.auto_finish(s), None, "{s}");
        assert!(!Game::may_act(&t, s), "{s}");
    }
    assert!(t.completions(0, card("5d")).is_empty());
    assert_eq!(t.check(0, Move::Pass), Err(Refusal::HandOver));
    assert_eq!(t.check(0, Move::Play(set("5d"))), Err(Refusal::HandOver));
    let before = format!("{t:?}");
    assert!(t.apply(0, Move::Play(set("5d"))).is_err());
    assert_eq!(format!("{t:?}"), before);
}

#[test]
fn a_bomb_on_a_led_bomb_and_a_longer_bomb_on_that_never_start_a_chain() {
    let mut t = table(["3s 3h 4d 4c 5s 5h 6d", "9s 9h 9d 9c 7s", "Js Jh Qd Qc Ks Kh As Ad 8c", "10s"], Some(0));
    for (s, c) in [(0, "3s 3h 4d 4c 5s 5h"), (1, "9s 9h 9d 9c"), (2, "Js Jh Qd Qc Ks Kh As Ad")] {
        assert!(!play(&mut t, s, c).chop, "{s} {c}");
        assert_eq!(t.chain, None);
    }
    let o6 = run(&mut t, &[(3, ""), (0, ""), (1, "")]);
    assert_eq!(o6.round_won_by, Some(2));
    assert_eq!(t.chops, [0; 4]);
    assert_eq!(t.turn, 2);
}

#[test]
fn fewer_than_two_seats_dealt_in_means_all_four() {
    let full = Table::deal(1, Rules::BARE);
    for mask in [[true, false, false, false], [false; 4]] {
        let a = Table::deal_seated(1, None, mask, Rules::BARE);
        assert_eq!(a.players(), 4);
        assert_eq!(a.seated, [true; 4]);
        assert_eq!(a.hands, full.hands);
        assert_eq!(a.turn, full.turn);
        assert_eq!(a.must_include, Some(Card(0)));
    }
    let hands = [set("3s"), set("4s"), set("5s"), set("6s")];
    let c = Table::new_seated(hands, [false, true, false, false], None, Rules::BARE);
    assert_eq!(c.seated, [true; 4]);
    assert_eq!(c.hands, hands);
    assert_eq!(c.turn, 0);
}

#[test]
fn a_chop_chain_starts_from_zero_in_each_new_round() {
    let mut t = table(["2h 3d", "9s 9h 9d 9c 2c 3h", "4s 4h 5s 5h 6s 6h 8d", "Js Qs"], Some(0));
    play(&mut t, 0, "2h");
    play(&mut t, 1, "9s 9h 9d 9c");
    assert_eq!(t.chain, Some((1, 0, 2)));
    let r = run(&mut t, &[(2, ""), (3, ""), (0, "")]);
    assert_eq!(r.round_won_by, Some(1));
    assert_eq!(t.chops, [-2, 2, 0, 0]);
    assert_eq!(t.chain, None);
    assert_eq!(t.turn, 1);
    play(&mut t, 1, "2c");
    let o = play(&mut t, 2, "4s 4h 5s 5h 6s 6h");
    assert!(o.chop);
    assert_eq!(t.chain, Some((2, 1, 1)));
    let o2 = run(&mut t, &[(3, ""), (0, ""), (1, "")]);
    assert_eq!(o2.round_won_by, Some(2));
    assert_eq!(t.chops, [-2, 1, 1, 0]);
    assert_eq!(t.turn, 2);
}

#[test]
fn combination_edges_long_straights_ace_high_and_broken_runs_of_pairs() {
    let twelve = "3s 4s 5s 6s 7s 8s 9s 10s Js Qs Ks As";
    assert_eq!(classify(set(twelve)), Some(Combo { kind: Kind::Straight, len: 12, top: Card(44) }));
    assert_eq!(classify(set("Js Qd Kc Ah")), Some(Combo { kind: Kind::Straight, len: 4, top: Card(47) }));
    assert_eq!(classify(set("Qs Qh Ks Kh As Ad")), Some(Combo { kind: Kind::Pairs, len: 3, top: Card(46) }));
    for bad in ["3s 3h 3d 4s 4h 5s 5h", "5s 5h 5d 5c 6s 6h", "3s 3h 4s 4h 5s 5h 6s", "Ks As 2s 3s"] {
        assert_eq!(classify(set(bad)), None, "{bad}");
    }
    assert!(beats(combo("3c 4c 5c 6c 7c 8c 9c 10c Jc Qc Kc Ah"), combo(twelve)));
    assert!(!beats(combo(twelve), combo("3c 4c 5c 6c 7c 8c 9c 10c Jc Qc Kc")));
}

#[test]
fn a_chop_on_the_last_play_settles_its_chain_and_every_seat_sees_that_play() {
    let mut t = table(["3s", "4s", "9s 9h 9d 9c 5c", "2h 6d 7d"], Some(0));
    run(&mut t, &[(0, "3s"), (1, "4s"), (2, "5c"), (3, "6d"), (2, ""), (3, "2h")]);
    let out = play(&mut t, 2, "9s 9h 9d 9c");
    assert!(out.chop);
    assert_eq!(out.finished, Some(3));
    assert!(out.hand_over);
    assert_eq!(t.finish, [0, 1, 2, 3]);
    assert_eq!(t.chain, None);
    assert_eq!(t.chops, [0, 0, 2, -2]);
    for s in 0..4 {
        let v = t.view(s);
        assert_eq!(v.history.last(), Some(&(2, Move::Play(set("9s 9h 9d 9c")))));
        assert!(v.over);
    }
    let b = breakdown(&t);
    assert_eq!((b.places, b.chops, b.leftovers), ([2, 1, -1, -2], [0, 0, 2, -2], [0; 4]));
    assert_eq!(units(&t), [2, 1, 1, -4]);
    assert_eq!(t.out_with(), [set("3s"), set("4s"), set("9s 9h 9d 9c"), EMPTY]);

    let (u, out2) = two_seat_chop_at_the_end();
    assert!(out2.chop);
    assert_eq!(out2.finished, Some(1));
    assert!(out2.hand_over);
    assert_eq!(u.finish, [1, 0]);
    assert_eq!(u.chain, None);
    assert_eq!(u.chops, [-2, 2, 0, 0]);
    let b = breakdown(&u);
    assert_eq!((b.places, b.chops, b.leftovers), ([-2, 2, 0, 0], [-2, 2, 0, 0], [0; 4]));
    assert_eq!(units(&u), [-4, 4, 0, 0]);
    for s in 0..4 {
        let v = u.view(s);
        assert!(v.over);
        assert_eq!(v.history, [(0, Move::Play(set("2h"))), (1, Move::Play(set("9s 9h 9d 9c")))]);
        assert_eq!(v.played, set("2h 9s 9h 9d 9c"));
        assert_eq!(v.cards_left, [1, 0, 0, 0]);
    }
}

#[test]
fn a_chop_that_empties_the_hand_makes_the_untouched_seats_cong_and_settles_the_chain() {
    let mut t = with(["2h 2d", "9s 9h 9d 9c", "6s 7s", "8s 2c"], Some(0), Rules { cong: true, ..Rules::BARE });
    play(&mut t, 0, "2h");
    let out = play(&mut t, 1, "9s 9h 9d 9c");
    assert!(out.chop);
    assert_eq!(out.finished, Some(1));
    assert!(out.hand_over);
    assert_eq!(t.cong, [false, false, true, true]);
    assert_eq!(t.finish, [1, 0, 2, 3]);
    assert_eq!(t.chops, [-2, 2, 0, 0]);
    assert_eq!(t.chain, None);
    let b = breakdown(&t);
    assert_eq!((b.places, b.chops, b.leftovers), ([0, 8, -4, -4], [-2, 2, 0, 0], [0, 1, 0, -1]));
    assert!(!t.spade_out);
    assert!(!b.doubled);
    assert_eq!(units(&t), [-2, 11, -4, -5]);
}

#[test]
fn cong_spade_three_payout_and_bomb_leftovers_compose_to_exact_units() {
    type Row = (u32, Option<[i32; 4]>, Option<[i32; 4]>, [i32; 4], bool);
    let rows: [Row; 6] = [
        (7, Some([24, -8, -8, -8]), Some([10, -2, 0, -8]), [34, -10, -8, -16], true),
        (39, None, None, [34, -10, -8, -16], true),
        (71, Some([44, -12, -12, -20]), None, [54, -14, -12, -28], true),
        (6, Some([12, -4, -4, -4]), Some([5, -1, 0, -4]), [17, -5, -4, -8], false),
        (3, None, Some([2, -2, 0, 0]), [26, -10, -8, -8], true),
        (66, Some([22, -6, -6, -10]), Some([1, -1, 0, 0]), [23, -7, -6, -10], false),
    ];
    for (b, places, leftovers, want, doubled) in rows {
        let mut t = with(["2h 3s", "4s 5s 2c", "6s 7s 8d", "9s 9h 9d 9c Js"], Some(0), bits(b));
        let out = run(&mut t, &[(0, "2h"), (1, ""), (2, ""), (3, ""), (0, "3s")]);
        assert!(out.hand_over, "{b}");
        assert_eq!(t.finish, [0, 1, 2, 3], "{b}");
        assert_eq!(t.cong, [false, true, true, true], "{b}");
        assert!(t.spade_out, "{b}");
        let bd = breakdown(&t);
        if let Some(p) = places {
            assert_eq!(bd.places, p, "{b}");
        }
        if let Some(l) = leftovers {
            assert_eq!(bd.leftovers, l, "{b}");
        }
        assert_eq!(bd.doubled, doubled, "{b}");
        assert_eq!(units(&t), want, "{b}");
    }
}

#[test]
fn spade_three_doubles_places_but_never_chops() {
    let hand_a = ["3s 3h 4d 4c 5s 5h", "2h 9d", "6s 7s", "8s 10s"];
    let moves_a = [(1, "2h"), (2, ""), (3, "")];
    let rest_a = [(1, ""), (1, "9d"), (2, ""), (3, "10s"), (3, "8s")];
    for (rules, places, want, doubled) in [
        (Rules { spade_three: true, ..Rules::BARE }, [4, 1, -4, -1], [6, -1, -4, -1], true),
        (Rules::BARE, [2, 1, -2, -1], [4, -1, -2, -1], false),
    ] {
        let mut t = with(hand_a, Some(1), rules);
        run(&mut t, &moves_a);
        let out = play(&mut t, 0, "3s 3h 4d 4c 5s 5h");
        assert!(out.chop);
        assert_eq!(out.finished, Some(1));
        run(&mut t, &rest_a);
        assert_eq!(t.finish, [0, 1, 3, 2]);
        assert_eq!(t.chops, [2, -2, 0, 0]);
        assert!(t.spade_out);
        let b = breakdown(&t);
        assert_eq!(b.places, places);
        assert_eq!(b.doubled, doubled);
        assert_eq!(units(&t), want);
    }

    let mut t = with(["9s 9h 9d 9c 3s", "4s 5s", "6s 7s", "2h 8s"], Some(3), Rules { spade_three: true, ..Rules::BARE });
    run(&mut t, &[(3, "2h"), (0, "9s 9h 9d 9c"), (1, ""), (2, ""), (3, "")]);
    assert_eq!(t.chops, [2, 0, 0, -2]);
    run(&mut t, &[(0, "3s"), (1, "4s"), (2, "6s"), (3, "8s"), (1, ""), (2, ""), (1, "5s")]);
    assert_eq!(t.finish, [0, 3, 1, 2]);
    assert!(t.spade_out);
    let b = breakdown(&t);
    assert!(b.doubled);
    assert_eq!((b.places, b.chops, b.leftovers), ([4, -1, -4, 1], [2, 0, 0, -2], [0; 4]));
    assert_eq!(units(&t), [6, -1, -4, -1]);
}

#[test]
fn spade_three_counts_a_going_out_straight_that_holds_it_but_not_second_place() {
    let rules = Rules { spade_three: true, ..Rules::BARE };
    let mut a = with(["3s 4d 5c 9h", "6s", "7s", "8s"], Some(0), rules);
    run(&mut a, &[(0, "9h"), (1, ""), (2, ""), (3, ""), (0, "3s 4d 5c"), (1, ""), (2, ""), (3, ""), (1, "6s"), (2, "7s")]);
    assert!(a.spade_out);
    assert_eq!(a.finish, [0, 1, 2, 3]);
    assert!(breakdown(&a).doubled);
    assert_eq!(units(&a), [4, 1, -1, -4]);

    let mut b = with(["Ks", "3s", "5s 6s", "7s 8s"], Some(0), rules);
    run(&mut b, &[(0, "Ks"), (1, ""), (2, ""), (3, ""), (1, "3s"), (2, "6s"), (3, "8s"), (2, ""), (3, "7s")]);
    assert!(!b.spade_out);
    assert_eq!(b.finish, [0, 1, 3, 2]);
    assert!(!breakdown(&b).doubled);
    assert_eq!(units(&b), [2, 1, -2, -1]);
}

#[test]
fn one_cong_seat_is_last_and_the_third_with_a_red_2_pays_second_one_unit() {
    let mut t = with(["3c Ac", "5d 6d", "Ks Kh Kd Kc 6h", "7d 2d 8s"], Some(0), Rules { cong: true, ..Rules::BARE });
    run(&mut t, &[(0, "3c"), (1, "5d"), (2, ""), (3, "7d"), (0, "Ac")]);
    assert_eq!(t.cong, [false, false, true, false]);
    assert_eq!(t.bottom, [2]);
    assert!(!t.is_over());
    run(&mut t, &[(1, ""), (3, ""), (1, "6d")]);
    assert_eq!(t.finish, [0, 1, 3, 2]);
    let b = breakdown(&t);
    assert_eq!((b.places, b.chops, b.leftovers), ([4, 1, -4, -1], [0; 4], [4, 0, -4, 0]));
    assert_eq!(units(&t), [8, 1, -8, -1]);
}

#[test]
fn no_finish_on_2s_a_stuck_last_seat_pays_its_2() {
    let mut t = with(["4s 2h", "3s 5c", "6s 7s", "Js Qs"], Some(0), no_two_finish());
    run(&mut t, &[(0, "4s"), (1, "5c"), (2, "7s"), (3, "Qs"), (0, ""), (1, ""), (2, ""), (3, "Js"), (0, ""), (1, ""), (2, ""), (1, "3s")]);
    assert_eq!(t.finish, [3, 1, 2, 0]);
    assert_eq!(t.stuck, [true, false, false, false]);
    let b = breakdown(&t);
    assert_eq!((b.places, b.leftovers), ([-2, 1, -1, 2], [-2, 0, 0, 2]));
    assert_eq!(units(&t), [-4, 1, -1, 4]);
}

#[test]
fn no_finish_on_2s_a_stuck_seat_ends_a_two_player_hand_on_a_pass() {
    let mut t = Table::new_seated([set("4s 2h"), set("3s Ks"), EMPTY, EMPTY], [true, true, false, false], Some(1), no_two_finish());
    run(&mut t, &[(1, "3s"), (0, "4s")]);
    let out = t.apply(1, Move::Pass).unwrap();
    assert_eq!(out, Outcome { chop: false, finished: None, round_won_by: Some(0), hand_over: true });
    assert!(t.stuck[0]);
    assert_eq!(t.finish, [1, 0]);
    assert_eq!(t.history.last(), Some(&(1, Move::Pass)));
    let b = breakdown(&t);
    assert_eq!((b.places, b.leftovers, b.chops), ([-2, 2, 0, 0], [-2, 2, 0, 0], [0; 4]));
    assert!(!b.doubled);
    assert_eq!(units(&t), [-4, 4, 0, 0]);
    assert_eq!(t.out_with(), [EMPTY; 4]);
}

#[test]
fn no_finish_on_2s_a_triple_of_2s_cannot_finish() {
    let t = with(["2s 2c 2d", "3s", "4s", "5s"], Some(0), no_two_finish());
    assert_eq!(t.check(0, Move::Play(set("2s 2c 2d"))), Err(Refusal::NoFinishOnTwos));
    assert_eq!(t.check(0, Move::Play(set("2s 2c"))), Ok(()));
    assert!(!t.legal_moves(0).contains(&Move::Play(set("2s 2c 2d"))));
}

#[test]
fn an_outright_win_pays_by_payout_and_seat_count_never_doubled_nor_left_overs() {
    let dragon = "3s 4s 5s 6s 7s 8s 9s 10s Js Qs Ks As 2h";
    let hands = ["2c 3c 4c", dragon, "2d 3d 4d", "2s 3h 4h"].map(set);
    let rules = |b| Rules::default().with_bits(b).unwrap();
    for (b, want) in [(23, [-2, 6, -2, -2]), (55, [-2, 6, -2, -2]), (87, [-13, 39, -13, -13])] {
        let t = Table::new(hands, Some(0), rules(b));
        assert_eq!(t.instant, Some((1, Instant::Dragon)), "{b}");
        assert!(t.is_over());
        assert_eq!(t.finish, [1, 2, 3, 0]);
        assert_eq!(t.turn, 2);
        assert_eq!(t.cong, [false; 4]);
        let bd = breakdown(&t);
        assert_eq!((bd.leftovers, bd.chops, bd.doubled), ([0; 4], [0; 4], false), "{b}");
        assert_eq!(units(&t), want, "{b}");
    }
    let three = Table::new_seated(hands, [true, true, false, true], Some(0), rules(87));
    assert_eq!(three.finish, [1, 3, 0]);
    assert_eq!(units(&three), [-13, 26, 0, -13]);
}

#[test]
fn of_two_outright_wins_the_better_kind_wins_and_a_tie_goes_first_from_the_starter() {
    const S1: &str = "3s 3d 5s 5d 7s 7d 9s 9d Js Jd Ks Kd Ah";
    const S3: &str = "4c 4h 6c 6h 8c 8h 10c 10h Qc Qh 2c 2h Ac";
    const C3: &str = "3h 4h 5h 6h 7h 8h 9h 10h Jh Qh Kh 2h 4c";
    const D3: &str = "3c 4c 5c 6c 7c 8c 9c 10c Jc Qc Kc Ac 2c";
    let rules = Rules::default();
    let pairs = |starter| with(["5c 6d", S1, "7c 8d", S3], starter, rules);

    let t = pairs(Some(2));
    assert_eq!(t.instant, Some((3, Instant::SixPairs)));
    assert_eq!(t.finish, [3, 0, 1, 2]);
    assert_eq!(units(&t), [-2, -2, -2, 6]);
    let t = pairs(Some(0));
    assert_eq!(t.instant, Some((1, Instant::SixPairs)));
    assert_eq!(t.finish, [1, 2, 3, 0]);
    assert_eq!(units(&t), [-2, 6, -2, -2]);
    assert_eq!(pairs(None).instant, Some((1, Instant::SixPairs)));
    assert_eq!(pairs(Some(3)).instant, Some((3, Instant::SixPairs)));

    let colour = |r| with(["5c 6d", S1, "7c 8d", C3], Some(0), r);
    assert_eq!(colour(rules).instant, Some((3, Instant::OneColour)));
    assert_eq!(colour(Rules::default().with_bits(7).unwrap()).instant, Some((1, Instant::SixPairs)));

    let d = Table::new_seated([EMPTY, set(S1), EMPTY, set(D3)], [false, true, false, true], Some(1), rules);
    assert_eq!(d.instant, Some((3, Instant::Dragon)));
    assert_eq!(d.finish, [3, 1]);
    assert_eq!(units(&d), [0, -2, 0, 2]);
}

#[test]
fn one_colour_ranks_above_six_pairs_and_below_the_dragon() {
    let red6 = set("3d 3h 4d 4h 6d 6h 8d 8h 10d 10h Qd Qh As");
    let black12 = set("3s 4c 5s 6c 7s 8c 9s 10c Js Qc Ks 2s 5h");
    let black13 = set("3s 3c 4s 4c 5s 6c 7s 8c 9s 10c Js Qc 2s");
    let black_dragon = set("3s 4c 5s 6c 7s 8c 9s 10c Js Qc Ks Ac 2s");
    let other = set("3c 4d 5c 6d 7c 8d 9c 10d Jc Qd Kc 2h 4s");
    assert_eq!(instant_win_with(red6, false, true), Some(Instant::OneColour));
    assert_eq!(instant_win_with(red6, false, false), Some(Instant::SixPairs));
    assert_eq!(instant_win_with(black12, false, true), Some(Instant::OneColour));
    assert_eq!(instant_win_with(black12, false, false), None);
    assert_eq!(instant_win_with(black13, false, true), Some(Instant::OneColour));
    assert_eq!(instant_win_with(black_dragon, false, true), Some(Instant::Dragon));
    assert_eq!(instant_win_with(black_dragon, false, false), Some(Instant::Dragon));
    assert_eq!(instant_win_with(other, false, true), None);

    let seat = |rules| Table::new_seated([black12, other, EMPTY, EMPTY], [true, true, false, false], Some(0), rules);
    let t = seat(Rules::default());
    assert_eq!(t.instant, Some((0, Instant::OneColour)));
    assert_eq!(t.finish, [0, 1]);
    assert_eq!(units(&t), [2, -2, 0, 0]);
    let off = seat(Rules::default().with_bits(0b00111).unwrap());
    assert_eq!(off.instant, None);
    assert_eq!(off.turn, 0);
    assert!(!off.is_over());
}

#[test]
fn a_quad_chops_a_pair_of_2s_and_four_pairs_chop_the_quad_for_seven() {
    let mut t = table(["2c 2d 6s", "9s 9h 9d 9c 7s", "3s 3h 4s 4h 5s 5h 6d 6h Jd", "Qs"], Some(0));
    play(&mut t, 0, "2c 2d");
    let out1 = play(&mut t, 1, "9s 9h 9d 9c");
    assert!(out1.chop);
    assert_eq!(t.chain, Some((1, 0, 3)));
    let out2 = play(&mut t, 2, "3s 3h 4s 4h 5s 5h 6d 6h");
    assert!(out2.chop);
    assert_eq!(t.chain, Some((2, 1, 7)));
    let out3 = run(&mut t, &[(3, ""), (0, ""), (1, "")]);
    assert_eq!(out3.round_won_by, Some(2));
    assert_eq!(t.chops, [0, -7, 7, 0]);
    assert_eq!(t.chain, None);
}

#[test]
fn three_pairs_cannot_touch_a_pair_of_2s_but_a_quad_chops_it() {
    let mut t = table(["2c 2d 6s", "4s 4h 5s 5h 6c 6h 9s 9h 9d 9c 7s", "Js", "Qs"], Some(0));
    play(&mut t, 0, "2c 2d");
    assert_eq!(t.check(1, Move::Play(set("4s 4h 5s 5h 6c 6h"))), Err(Refusal::DoesNotBeat));
    let moves = t.legal_moves(1);
    assert!(moves.contains(&Move::Play(set("9s 9h 9d 9c"))));
    assert!(!moves.iter().any(|m| matches!(m, Move::Play(p) if classify(*p).is_some_and(|c| c.kind == Kind::Pairs))));
    let o = play(&mut t, 1, "9s 9h 9d 9c");
    assert!(o.chop);
    assert_eq!(t.chain, Some((1, 0, 3)));
    let o2 = run(&mut t, &[(2, ""), (3, ""), (0, "")]);
    assert_eq!(o2.round_won_by, Some(1));
    assert_eq!(t.chops, [-3, 3, 0, 0]);
    assert_eq!(t.turn, 1);
}

#[test]
fn left_overs_count_quads_before_runs_separate_runs_and_runs_up_to_the_ace() {
    for (hand, value) in [
        ("4s 4h 5s 5h 5d 5c 6s 6h 7s 7h", 4),
        ("4s 4h 5s 5h 5d 5c 6s 6h", 4),
        ("3s 3h 4s 4h 5s 5h 7s 7h 8s 8h 9s 9h", 6),
        ("3s 3h 4s 4h 5s 5h 6s 6h 7s 7h 8s 8h", 7),
        ("Qs Qh Ks Kh As Ah", 3),
        ("Ks Kh As Ah 2s 2h", 3),
        ("4s 4h 4d 5s 5h 6s 6h", 3),
        ("9s 9h 9d 9c 10s 10h Js Jh", 4),
        ("9s 9h 9d 9c 10s 10h 10d 10c", 8),
    ] {
        assert_eq!(leftover(set(hand)), value, "{hand}");
    }
    assert_eq!(leftover_with(set("4s 4h 5d 5c 6s 6h 7s 7h 8s 8h"), true), 6);
    assert_eq!(leftover_with(set("4s 4h 5d 5c 6s 6h 7s 7h 8s 8h"), false), 0);
}

#[test]
#[ignore = "owner decision U-TL-1: four 2s left in hand are worth 6 (as 2s), not 4 as a quad"]
fn four_2s_left_in_hand_count_as_2s() {
    assert_eq!(leftover(set("2s 2c 2d 2h")), 6);
}

#[test]
fn chopping_the_2_first_went_out_with_charges_first_who_keeps_first_place() {
    let mut t = table(["2h", "9s 9h 9d 9c 5c", "6s", "7s"], Some(0));
    play(&mut t, 0, "2h");
    let out = play(&mut t, 1, "9s 9h 9d 9c");
    assert!(out.chop);
    assert_eq!(t.chain, Some((1, 0, 2)));
    play(&mut t, 2, "");
    let out2 = play(&mut t, 3, "");
    assert_eq!(out2.round_won_by, Some(1));
    assert_eq!(t.chops, [-2, 2, 0, 0]);
    run(&mut t, &[(1, "5c"), (2, "6s")]);
    assert_eq!(t.finish, [0, 1, 2, 3]);
    let b = breakdown(&t);
    assert_eq!((b.places, b.chops), ([2, 1, -1, -2], [-2, 2, 0, 0]));
    assert_eq!(units(&t), [0, 3, -1, -2]);
}

#[test]
fn a_chain_settled_at_round_end_does_not_make_a_later_bomb_on_a_led_bomb_a_chop() {
    let mut t = table(["2h 3c", "9s 9h 9d 9c 4s 4h 5s 5h 6s 6h", "Js Jh Jd Jc 7c", "8c"], Some(0));
    let r = run(&mut t, &[(0, "2h"), (1, "9s 9h 9d 9c"), (2, ""), (3, ""), (0, "")]);
    assert_eq!(r.round_won_by, Some(1));
    assert_eq!(t.chops, [-2, 2, 0, 0]);
    assert_eq!(t.chain, None);
    play(&mut t, 1, "4s 4h 5s 5h 6s 6h");
    let q = play(&mut t, 2, "Js Jh Jd Jc");
    assert!(!q.chop);
    assert_eq!(t.chain, None);
    let r2 = run(&mut t, &[(3, ""), (0, "")]);
    assert_eq!(r2.round_won_by, Some(2));
    assert_eq!(t.chops, [-2, 2, 0, 0]);
}

#[test]
fn three_seats_with_one_cong_cong_pays_four_and_left_overs_second_pays_nothing() {
    let mut t = Table::new_seated([set("3c Ac"), set("5d 6d"), set("Ks 2s"), EMPTY], [true, true, true, false], Some(0), Rules { cong: true, ..Rules::BARE });
    let out = run(&mut t, &[(0, "3c"), (1, "5d"), (2, ""), (0, "Ac")]);
    assert!(out.hand_over);
    assert_eq!(out.finished, Some(1));
    assert_eq!(t.cong, [false, false, true, false]);
    assert_eq!(t.finish, [0, 1, 2]);
    let b = breakdown(&t);
    assert_eq!((b.places, b.leftovers), ([4, 0, -4, 0], [1, 0, -1, 0]));
    assert_eq!(units(&t), [5, 0, -5, 0]);
}

#[test]
fn four_3s_win_outright_only_in_a_first_hand() {
    let h0 = set("3s 3c 3d 3h 5s 7h 9d Jc Ks 2d 4h 6c 8d");
    let h1 = set("4s 5c 6h 7c 8h 9c 10d Js Qh Kc Ad 2s 5d");
    let deal = |starter| Table::new_seated([h0, h1, EMPTY, EMPTY], [true, true, false, false], starter, Rules::default());
    let first = deal(None);
    assert_eq!(first.instant, Some((0, Instant::FourThrees)));
    assert!(first.is_over());
    assert_eq!(first.finish, [0, 1]);
    assert_eq!(units(&first), [2, -2, 0, 0]);
    let later = deal(Some(1));
    assert_eq!(later.instant, None);
    assert_eq!(later.turn, 1);
    assert_eq!(later.must_include, None);
    assert!(!later.is_over());
    let own = deal(Some(0));
    assert_eq!(own.instant, None);
    assert_eq!(own.turn, 0);
}

#[test]
fn rule_bits_keep_the_table_context_and_refuse_payout_three() {
    for b in 0..96 {
        let r = Rules::PRACTICE.with_bits(b).unwrap();
        assert!(r.play_on && r.instant_wins, "{b}");
        assert_eq!(r.bits(), b);
    }
    for b in 96..=127 {
        assert_eq!(Rules::default().with_bits(b), None, "{b}");
    }
    assert_eq!(Rules::BARE.with_bits(0).unwrap(), Rules { leftover_bombs: false, ..Rules::BARE });
    assert_eq!(Rules { payout: Payout::WinnerTakesAll, ..Rules::default() }.bits(), 55);
    assert_eq!(Rules { payout: Payout::ByCards, ..Rules::default() }.bits(), 87);
    assert_eq!(Rules::PRACTICE.bits(), 23);
    assert_eq!(Rules::BARE.bits(), 4);
}

#[test]
fn a_stuck_last_seat_is_doubled_and_pays_left_overs_under_every_payout() {
    for (b, places, want) in [(13, [-4, 4, -1, 1], [-8, 8, -1, 1]), (45, [-4, 12, -4, -4], [-8, 16, -4, -4]), (77, [-2, 4, -2, 0], [-6, 8, -2, 0])] {
        let mut t = with(["2h", "3s", "6s 7s", "8d 9d"], Some(1), bits(b));
        let out = run(&mut t, &[(1, "3s"), (2, "6s"), (3, "8d"), (0, ""), (2, ""), (3, "9d"), (0, ""), (2, "")]);
        assert_eq!(out.round_won_by, Some(3), "{b}");
        assert!(out.hand_over, "{b}");
        assert_eq!(t.stuck, [true, false, false, false], "{b}");
        assert_eq!(t.finish, [1, 3, 2, 0], "{b}");
        assert!(t.spade_out, "{b}");
        let bd = breakdown(&t);
        assert!(bd.doubled, "{b}");
        assert_eq!(bd.leftovers, [-4, 4, 0, 0], "{b}");
        assert_eq!(bd.places, places, "{b}");
        assert_eq!(units(&t), want, "{b}");
    }
}

#[test]
fn two_seats_with_cong_and_spade_three_the_loser_pays_eight_and_doubled_left_overs() {
    let hand = |rules| {
        let mut t = Table::new_seated([set("3s 4s"), set("5s 2c"), EMPTY, EMPTY], [true, true, false, false], Some(0), rules);
        let out = run(&mut t, &[(0, "4s"), (1, ""), (0, "3s")]);
        (t, out)
    };
    let (t, out) = hand(Rules { cong: true, spade_three: true, ..Rules::BARE });
    assert_eq!(out.finished, Some(1));
    assert!(out.hand_over);
    assert_eq!(t.cong, [false, true, false, false]);
    assert_eq!(t.finish, [0, 1]);
    assert!(t.spade_out);
    let b = breakdown(&t);
    assert_eq!((b.places, b.leftovers, b.doubled), ([8, -8, 0, 0], [2, -2, 0, 0], true));
    assert_eq!(units(&t), [10, -10, 0, 0]);

    let (control, _) = hand(Rules { spade_three: true, ..Rules::BARE });
    assert_eq!(control.cong, [false; 4]);
    assert_eq!(units(&control), [6, -6, 0, 0]);
}

#[test]
fn first_place_pays_a_chop_chain_and_ends_with_negative_units() {
    let mut t = table(["2h 3c", "4s 4h 5s 5h 6s 6h", "9s 9h 9d 9c 7c", "8c"], Some(0));
    play(&mut t, 0, "2h");
    let a = play(&mut t, 1, "4s 4h 5s 5h 6s 6h");
    assert!(a.chop);
    assert_eq!(a.finished, Some(1));
    let b = play(&mut t, 2, "9s 9h 9d 9c");
    assert!(b.chop);
    assert_eq!(t.chain, Some((2, 1, 5)));
    let r = run(&mut t, &[(3, ""), (0, "")]);
    assert_eq!(r.round_won_by, Some(2));
    assert_eq!(t.chops, [0, -5, 5, 0]);
    run(&mut t, &[(2, "7c"), (3, "8c")]);
    assert_eq!(t.finish, [1, 2, 3, 0]);
    let bd = breakdown(&t);
    assert_eq!((bd.places, bd.chops), ([-2, 2, 1, -1], [0, -5, 5, 0]));
    assert_eq!(units(&t), [-2, -3, 6, -1]);
}

#[test]
fn no_finish_on_2s_a_pair_of_2s_cannot_finish_and_the_lone_2_left_is_stuck() {
    let mut t = with(["2s 2c", "3s", "4s", "5s"], Some(0), no_two_finish());
    assert_eq!(t.check(0, Move::Play(set("2s 2c"))), Err(Refusal::NoFinishOnTwos));
    let moves = t.legal_moves(0);
    assert!(moves.contains(&Move::Play(set("2s"))));
    assert!(moves.contains(&Move::Play(set("2c"))));
    assert!(!moves.contains(&Move::Play(set("2s 2c"))));
    let o = run(&mut t, &[(0, "2s"), (1, ""), (2, ""), (3, "")]);
    assert_eq!(o.round_won_by, Some(0));
    assert!(!o.hand_over);
    assert!(t.stuck[0]);
    assert_eq!(t.turn, 1);
    run(&mut t, &[(1, "3s"), (2, "4s")]);
    assert_eq!(t.finish, [1, 2, 3, 0]);
    let b = breakdown(&t);
    assert_eq!((b.places, b.leftovers), ([-2, 2, 1, -1], [-1, 1, 0, 0]));
    assert_eq!(units(&t), [-3, 3, 1, -1]);
}

#[test]
fn no_finish_on_2s_a_four_of_2s_may_finish() {
    let mut t = with(["2s 2c 2d 2h", "3s", "4s", "5s"], Some(0), no_two_finish());
    assert_eq!(t.check(0, Move::Play(set("2s 2c 2d 2h"))), Ok(()));
    let o = play(&mut t, 0, "2s 2c 2d 2h");
    assert_eq!(o.finished, Some(1));
    assert!(!o.hand_over);
    assert_eq!(t.place(0), Some(1));
}

#[test]
#[ignore = "owner decision U-TL-2: four pairs on a led four of 2s is not a chop, on a led pair of 2s it is"]
fn four_pairs_chop_a_pair_of_2s_but_not_a_led_four_of_2s() {
    let pairs = "3s 3h 4s 4h 5s 5h 6s 6h";
    let mut a = table(["2s 2c 2d 2h 5c", "3s 3h 4s 4h 5s 5h 6s 6h 7d", "Js", "Qs"], Some(0));
    play(&mut a, 0, "2s 2c 2d 2h");
    let o = play(&mut a, 1, pairs);
    assert!(!o.chop);
    assert_eq!(a.chain, None);
    let r = run(&mut a, &[(2, ""), (3, ""), (0, "")]);
    assert_eq!(r.round_won_by, Some(1));
    assert_eq!(a.chops, [0; 4]);

    let mut b = table(["2s 2c 5c", "3s 3h 4s 4h 5s 5h 6s 6h 7d", "Js", "Qs"], Some(0));
    play(&mut b, 0, "2s 2c");
    let p = play(&mut b, 1, pairs);
    assert!(p.chop);
    assert_eq!(b.chain, Some((1, 0, 2)));
    run(&mut b, &[(2, ""), (3, ""), (0, "")]);
    assert_eq!(b.chops, [-2, 2, 0, 0]);
}
