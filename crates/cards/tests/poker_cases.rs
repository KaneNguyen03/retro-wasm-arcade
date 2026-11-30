//! Poker cases through the public API: blinds and turn order, raise sizes,
//! fold wins, offered actions, the hand ranking against an independent
//! evaluator, and multi-hand runs.

use cards::card::shuffled_deck;
use cards::poker::{rank, Move, Refusal, Table};
use cards::{Card, CardSet, Game, Rng};
use Move::*;

type BlindRow = (&'static [u32], u8, u32, u8, &'static [u32], u8, u8);

fn set(s: &str) -> CardSet {
    CardSet::parse(s).unwrap()
}

fn to_flop(t: &mut Table) {
    while t.street == 0 && !t.is_over() {
        let s = t.turn;
        t.apply(s, if t.to_call(s) > 0 { Call } else { Check }).unwrap();
    }
}

fn act(t: &mut Table, moves: &[(u8, Move)]) {
    for &(seat, mv) in moves {
        t.apply(seat, mv).unwrap_or_else(|r| panic!("{mv:?} by {seat}: {r:?}"));
    }
}

#[test]
fn blinds_and_first_to_act_by_seats_button_dead_seats_and_short_blinds() {
    let rows: [BlindRow; 9] = [
        (&[100, 100], 0, 2, 0, &[1, 2], 0, 1),
        (&[100, 100], 1, 2, 1, &[2, 1], 1, 0),
        (&[100; 3], 0, 2, 0, &[0, 1, 2], 0, 1),
        (&[100; 4], 1, 2, 1, &[0, 0, 1, 2], 0, 2),
        (&[100, 0, 100, 100], 0, 2, 0, &[0, 0, 1, 2], 0, 2),
        (&[100, 100, 0, 100], 0, 2, 0, &[0, 1, 0, 2], 0, 1),
        (&[0, 100, 100], 1, 2, 1, &[0, 1, 2], 1, 2),
        (&[100, 0, 100], 1, 2, 2, &[2, 0, 1], 2, 0),
        (&[100; 6], 5, 2, 5, &[1, 2, 0, 0, 0, 0], 2, 0),
    ];
    for (i, (stacks, button, bb, at_button, bets, pre, flop)) in rows.into_iter().enumerate() {
        let mut t = Table::deal(1, stacks, button, bb).unwrap();
        assert_eq!((t.button, t.bets.as_slice(), t.turn), (at_button, bets, pre), "row {}", i + 1);
        to_flop(&mut t);
        assert_eq!((t.street, t.turn), (1, flop), "row {}", i + 1);
    }
    let t = Table::deal(1, &[100; 3], 0, 5).unwrap();
    assert_eq!((t.bets.as_slice(), t.min_raise()), (&[0, 2, 5][..], 10));
    let t = Table::deal(1, &[100; 3], 0, 3).unwrap();
    assert_eq!((t.bets.as_slice(), t.min_raise()), (&[0, 1, 3][..], 6));
    let mut t = Table::deal(1, &[100, 1, 100], 0, 4).unwrap();
    assert_eq!((t.bets.as_slice(), t.stacks.as_slice(), t.turn), (&[0, 1, 4][..], &[100, 0, 96][..], 0));
    to_flop(&mut t);
    assert_eq!(t.turn, 2);
    let t = Table::deal(3, &[1, 100], 0, 4).unwrap();
    assert!(t.is_over());
    assert_eq!(t.board.len(), 5);
    assert_eq!(t.contributed, [1, 4]);
    assert_eq!(t.stacks.iter().sum::<u32>(), 101);
    assert!(t.view(0).shown.iter().all(|h| !h.is_empty()));
    assert!(t.legal_moves(0).is_empty() && t.legal_moves(1).is_empty());
    for (stacks, button, bb) in [(&[100][..], 0, 2), (&[100; 7], 0, 2), (&[100; 3], 3, 2), (&[100; 3], 0, 1), (&[100; 3], 0, 60_001), (&[100, 0, 0], 0, 2)] {
        assert!(Table::deal(1, stacks, button, bb).is_err(), "{stacks:?} {button} {bb}");
    }
}

fn next_live(stacks: &[u32], seat: usize) -> usize {
    (1..=stacks.len()).map(|d| (seat + d) % stacks.len()).find(|&i| stacks[i] > 0).unwrap()
}

#[test]
fn a_multi_hand_run_conserves_chips_moves_the_button_and_posts_the_right_blinds() {
    let mut folded_refunds = 0;
    for game in 0..150u64 {
        let mut r = Rng::new(9000 + game);
        let n = 2 + r.below(5);
        let mut stacks: Vec<u32> = (0..n).map(|_| if game % 2 == 0 { 1 + r.below(40) as u32 } else { 20 + r.below(300) as u32 }).collect();
        let total: u32 = stacks.iter().sum();
        let mut button = r.below(n) as u8;
        let bb = 10;
        for hand in 0..300u64 {
            if stacks.iter().filter(|&&s| s > 0).count() < 2 {
                break;
            }
            let at = format!("game {game} hand {hand}");
            let mut t = Table::deal(game * 1000 + hand, &stacks, button, bb).unwrap();
            let expect_button = if stacks[button as usize] > 0 { button as usize } else { next_live(&stacks, button as usize) };
            assert_eq!(t.button as usize, expect_button, "{at}");
            let live = stacks.iter().filter(|&&s| s > 0).count();
            let sb = if live == 2 { expect_button } else { next_live(&stacks, expect_button) };
            let bbs = next_live(&stacks, sb);
            for i in 0..n {
                let posted = if i == sb { (bb / 2).min(stacks[i]) } else if i == bbs { bb.min(stacks[i]) } else { 0 };
                assert_eq!(t.contributed[i], posted, "{at}: seat {i}");
                if stacks[i] == 0 {
                    assert!(t.folded[i] && t.hand(i as u8).is_empty(), "{at}: seat {i}");
                }
            }
            while !t.is_over() {
                let s = t.turn;
                assert!(t.stacks[s as usize] > 0 && !t.folded[s as usize], "{at}");
                assert_eq!(t.stacks.iter().sum::<u32>() + t.pot(), total, "{at}");
                let v = t.view(s);
                let k = r.below(20);
                let mv = if k < 4 && v.can_raise {
                    RaiseTo(v.max_raise)
                } else if k < 7 && v.to_call > 0 {
                    Fold
                } else if k < 10 && v.can_raise {
                    RaiseTo((v.min_raise + r.below(7) as u32).min(v.max_raise))
                } else if v.to_call > 0 {
                    Call
                } else {
                    Check
                };
                t.apply(s, mv).unwrap();
            }
            assert_eq!(t.stacks.iter().sum::<u32>(), total, "{at}");
            let c = &t.contributed;
            for i in 0..n {
                let others = (0..n).filter(|&j| j != i).map(|j| c[j]).max().unwrap();
                if t.folded[i] {
                    assert_eq!(t.stacks[i], stacks[i] - c[i] + c[i].saturating_sub(others), "{at}: folded seat {i}");
                    if c[i] > others {
                        folded_refunds += 1;
                    }
                }
                let won = t.stacks[i] - (stacks[i] - c[i]);
                let covered: u32 = c.iter().map(|&cj| cj.min(c[i])).sum();
                assert!(won <= covered, "{at}: seat {i} won {won}, covered {covered}");
            }
            button = t.next_button();
            stacks = t.stacks.clone();
        }
    }
    assert!(folded_refunds > 0);
}

#[test]
fn minimum_raises_follow_the_last_full_raise_and_reset_after_the_flop() {
    let mut t = Table::deal(1, &[1000, 1000], 0, 20).unwrap();
    assert_eq!(t.min_raise(), 40);
    assert_eq!(t.check(0, RaiseTo(39)), Err(Refusal::BadRaise));
    t.apply(0, RaiseTo(100)).unwrap();
    assert_eq!(t.min_raise(), 180);
    assert_eq!((t.check(1, RaiseTo(179)), t.check(1, RaiseTo(180))), (Err(Refusal::BadRaise), Ok(())));
    t.apply(1, RaiseTo(300)).unwrap();
    assert_eq!(t.min_raise(), 500);
    assert_eq!((t.check(0, RaiseTo(499)), t.check(0, RaiseTo(500))), (Err(Refusal::BadRaise), Ok(())));
    t.apply(0, Call).unwrap();
    assert_eq!((t.street, t.turn), (1, 1));
    assert_eq!(t.view(1).min_raise, 20);
    assert_eq!(t.check(1, RaiseTo(19)), Err(Refusal::BadRaise));
    t.apply(1, Check).unwrap();
    assert_eq!((t.check(0, RaiseTo(19)), t.check(0, RaiseTo(20))), (Err(Refusal::BadRaise), Ok(())));
    t.apply(0, RaiseTo(50)).unwrap();
    assert!(t.can_raise(1));
    assert_eq!(t.min_raise(), 100);
    assert_eq!((t.check(1, RaiseTo(99)), t.check(1, RaiseTo(100))), (Err(Refusal::BadRaise), Ok(())));
}

#[test]
fn after_an_incomplete_all_in_raise_seats_yet_to_act_may_still_raise() {
    let mut t = Table::deal(1, &[15, 100, 100], 0, 10).unwrap();
    assert_eq!(t.check(0, RaiseTo(15)), Ok(()));
    t.apply(0, RaiseTo(15)).unwrap();
    assert_eq!(t.turn, 1);
    assert!(t.can_raise(1));
    assert_eq!(t.view(1).min_raise, 25);
    assert_eq!((t.check(1, RaiseTo(16)), t.check(1, RaiseTo(24)), t.check(1, RaiseTo(25))), (Err(Refusal::BadRaise), Err(Refusal::BadRaise), Ok(())));
    t.apply(1, RaiseTo(25)).unwrap();
    assert_eq!(t.turn, 2);
    assert!(t.can_raise(2));
    assert_eq!(t.view(2).min_raise, 35);
    t.apply(2, Call).unwrap();
    assert_eq!(t.street, 1);
}

#[test]
fn fold_wins_show_nothing_and_return_the_uncalled_bet() {
    let mut t = Table::deal(1, &[100, 100], 0, 2).unwrap();
    act(&mut t, &[(0, RaiseTo(100)), (1, Fold)]);
    assert!(t.is_over());
    assert_eq!(t.stacks, [102, 98]);
    assert!(t.board.is_empty());
    assert_eq!(t.street, 0);
    assert!(t.view(0).shown.iter().all(|h| h.is_empty()));
    assert_eq!(t.settlement().unwrap().units, [2, -2]);
    assert_eq!(t.pot(), 0);

    let mut t = Table::deal(1, &[100, 100], 0, 2).unwrap();
    act(&mut t, &[(0, Call), (1, Check)]);
    assert!(t.settlement().is_none());
    t.apply(1, RaiseTo(10)).unwrap();
    assert_eq!(t.pot(), 14);
    t.apply(0, Fold).unwrap();
    assert_eq!(t.stacks, [98, 102]);
    assert_eq!((t.board.len(), t.street), (3, 1));
    for s in 0..2 {
        assert!(t.view(s).shown.iter().all(|h| h.is_empty()));
        assert!(t.view(s).over);
    }
    assert_eq!(t.pot(), 0);
}

fn oracle5(five: &[Card]) -> (u32, Vec<u8>) {
    let ranks: Vec<u8> = five.iter().map(|c| c.rank().ace_high() + 2).collect();
    let flush = five.iter().all(|c| c.suit() == five[0].suit());
    let mut distinct = ranks.clone();
    distinct.sort_unstable();
    distinct.dedup();
    let straight = if distinct.len() == 5 && distinct[4] - distinct[0] == 4 {
        Some(distinct[4])
    } else if distinct == [2, 3, 4, 5, 14] {
        Some(5)
    } else {
        None
    };
    let mut groups: Vec<(usize, u8)> = distinct.iter().map(|&r| (ranks.iter().filter(|&&x| x == r).count(), r)).collect();
    groups.sort_unstable_by(|a, b| b.cmp(a));
    let counts: Vec<usize> = groups.iter().map(|g| g.0).collect();
    let by_group: Vec<u8> = groups.iter().map(|g| g.1).collect();
    let cat = match (straight, flush, counts.as_slice()) {
        (Some(_), true, _) => 8,
        (_, _, [4, 1]) => 7,
        (_, _, [3, 2]) => 6,
        (_, true, _) => 5,
        (Some(_), _, _) => 4,
        (_, _, [3, 1, 1]) => 3,
        (_, _, [2, 2, 1]) => 2,
        (_, _, [2, 1, 1, 1]) => 1,
        _ => 0,
    };
    match straight {
        Some(high) if cat == 8 || cat == 4 => (cat, vec![high]),
        _ => (cat, by_group),
    }
}

fn oracle7(seven: CardSet) -> (u32, Vec<u8>) {
    let cards: Vec<Card> = seven.iter().collect();
    let mut best = (0, Vec::new());
    for a in 0..7 {
        for b in a + 1..7 {
            let five: Vec<Card> = (0..7).filter(|&i| i != a && i != b).map(|i| cards[i]).collect();
            best = best.max(oracle5(&five));
        }
    }
    best
}

#[test]
fn the_seven_card_ranking_agrees_with_an_independent_evaluator() {
    let mut rng = Rng::new(4242);
    for _ in 0..20_000 {
        let deck = shuffled_deck(&mut rng);
        let board = CardSet::of(&deck[0..5]);
        let a = board.with(deck[5]).with(deck[6]);
        let b = board.with(deck[7]).with(deck[8]);
        let (oa, ob) = (oracle7(a), oracle7(b));
        assert_eq!(rank(a).cmp(&rank(b)), oa.cmp(&ob), "{a:?} {b:?}: {oa:?} {ob:?}");
        assert_eq!(rank(a) >> 20, oa.0, "{a:?}");
    }
}

fn v(cat: u32, ranks: &[u32]) -> u32 {
    ranks.iter().enumerate().fold(cat << 20, |acc, (i, r)| acc | r << (16 - 4 * i))
}

#[test]
fn seven_card_ranking_edge_cases() {
    let r = |s: &str| rank(set(s));
    assert_eq!(r("As 2s 3s 4s 5s Kd Qc"), v(8, &[5]));
    assert_eq!(r("2h 3h 4h 5h 6h Ah Kd"), v(8, &[6]));
    assert_eq!(r("Ac Ad Ah As Kd 2c 3c"), v(7, &[14, 13]));
    assert!(r("Ac Ad Ah As Kd 2c 3c") < r("As 2s 3s 4s 5s Kd Qc"));
    assert_eq!(r("Ac 2d 3h 4s 5c Kd 9h"), v(4, &[5]));
    assert_eq!(r("Ac 2d 3h 4s 5c 6d Kh"), v(4, &[6]));
    assert_eq!(r("As Kd Qh Js Tc 9c 8d"), v(4, &[14]));
    assert_eq!(r("Qs Kd Ah 2c 3d 8h 9s") >> 20, 0);
    assert_eq!(r("4h 5h 6h 7h 9h 8c 3d"), v(5, &[9, 7, 6, 5, 4]));
    assert_eq!(r("4h 5h 6h 7h 8h 9c Tc"), v(8, &[8]));
    assert_eq!(r("2h 4h 6h 8h Th Qh As"), v(5, &[12, 10, 8, 6, 4]));
    assert_eq!(r("Ks Kd Kh Qs Qd Qh 2c"), v(6, &[13, 12]));
    assert_eq!(r("Qs Qd Qh As Ad 2c 3c"), v(6, &[12, 14]));
    assert_eq!(r("Ks Kd Kh 2s 2d Ac Qc"), v(6, &[13, 2]));
    assert!(r("Qs Qd Qh As Ad 2c 3c") < r("Ks Kd Kh 2s 2d Ac Qc"));
    assert_eq!(r("5s 5d 5h 9s 9d Ks Kd"), v(6, &[5, 13]));
    assert_eq!(r("9s 9d 9h 9c 2s 3d Kh"), v(7, &[9, 13]));
    assert_eq!(r("9s 9d 9h 9c As Ad Ah"), v(7, &[9, 14]));
    assert_eq!(r("As Ad Ks Kd Qs Qd 2c"), v(2, &[14, 13, 12]));
    assert_eq!(r("As Ad Ks Kd Qh 3c 4c"), v(2, &[14, 13, 12]));
    assert_eq!(r("As Ad Ks Kd 2s 2d Jc"), v(2, &[14, 13, 11]));
    assert!(r("As Jc Ad Kc Qh 7s 4d") > r("Ah Tc Ad Kc Qh 7s 4d"));
    assert_eq!(r("As 2c Ad Kc Qh 7s 4d"), r("Ah 3c Ad Kc Qh 7s 4d"));
    assert!(r("As Kd 9h 7c 5s 3d 2c") > r("Ah Kc 9d 7s 4h 3c 2d"));
    assert_eq!(r("As Kd 9h 7c 5s 3d 2c"), r("Ah Kc 9d 7s 5h 4c 2d"));
    assert!(r("7s 7d 7h Ac Kd 3s 2c") > r("7s 7d 7h Ac Qd 3s 2c"));
    assert_eq!(r("Ah Kd 5c 6d 7h 8s 9c"), v(4, &[9]));
    assert_eq!(r("2s 3d 5c 6d 7h 8s 9c"), v(4, &[9]));
    assert!(r("2s 3d 5c 6d 7h 8s 9c") < r("Ts 2d 5c 6d 7h 8s 9c"));
}

#[test]
fn offered_actions_facing_the_blind_the_big_blind_option_and_after_the_hand() {
    let mut t = Table::deal(5, &[100; 3], 0, 2).unwrap();
    let moves = t.legal_moves(0);
    assert_eq!((&moves[..3], moves.last(), moves.len()), (&[Fold, Call, RaiseTo(4)][..], Some(&RaiseTo(100)), 99));
    assert_eq!(t.check(0, Check), Err(Refusal::CannotCheck));
    assert_eq!(t.check(1, Call), Err(Refusal::NotYourTurn));
    assert!(t.legal_moves(1).is_empty() && t.legal_moves(7).is_empty());
    assert!(!t.may_act(7));
    act(&mut t, &[(0, Call), (1, Call)]);
    let moves = t.legal_moves(2);
    assert_eq!(&moves[..3], &[Fold, Check, RaiseTo(4)]);
    assert_eq!(t.check(2, Call), Err(Refusal::CannotCall));
    assert_eq!(t.to_call(2), 0);
    act(&mut t, &[(2, RaiseTo(10)), (0, Fold), (1, Fold)]);
    assert_eq!(t.stacks, [98, 98, 104]);
    for s in 0..3 {
        assert!(t.legal_moves(s).is_empty());
        assert_eq!(t.check(s, Fold), Err(Refusal::HandOver));
        assert!(!t.may_act(s));
        assert!(t.view(s).over);
    }
}

#[test]
fn seat_view_raise_bounds_are_exactly_what_check_accepts() {
    let mut rng = Rng::new(33);
    for seed in 0..2000 {
        let n = 2 + rng.below(5);
        let stacks: Vec<u32> = (0..n).map(|_| 1 + rng.below(200) as u32).collect();
        let mut t = Table::deal(seed, &stacks, rng.below(n) as u8, 2).unwrap();
        while !t.is_over() {
            let s = t.turn;
            let i = s as usize;
            let v = t.view(s);
            let at = format!("seed {seed} seat {s}");
            let current = t.bets[i] + t.to_call(s);
            let lo = v.min_raise.min(v.max_raise);
            assert_eq!(v.to_call, t.to_call(s).min(t.stacks[i]), "{at}");
            assert_eq!(v.max_raise, t.bets[i] + t.stacks[i], "{at}");
            if t.to_call(s) == 0 {
                assert_eq!((t.check(s, Check), t.check(s, Call)), (Ok(()), Err(Refusal::CannotCall)), "{at}");
            } else {
                assert_eq!((t.check(s, Call), t.check(s, Check)), (Ok(()), Err(Refusal::CannotCheck)), "{at}");
            }
            if v.can_raise {
                for amount in [lo, v.max_raise, (lo + v.max_raise) / 2] {
                    assert_eq!(t.check(s, RaiseTo(amount)), Ok(()), "{at}: {amount}");
                }
                assert_eq!(t.check(s, RaiseTo(v.max_raise + 1)), Err(Refusal::BadRaise), "{at}");
                if lo - 1 > current {
                    assert_eq!(t.check(s, RaiseTo(lo - 1)), Err(Refusal::BadRaise), "{at}");
                }
            } else {
                assert!(t.check(s, RaiseTo(v.max_raise)).is_err(), "{at}");
                assert!(!t.legal_moves(s).iter().any(|m| matches!(m, RaiseTo(_))), "{at}");
            }
            for o in (0..n as u8).filter(|&o| o != s) {
                assert!(!t.view(o).can_raise && t.legal_moves(o).is_empty(), "{at}: seat {o}");
            }
            let choices = t.legal_moves(s);
            t.apply(s, choices[rng.below(choices.len())]).unwrap();
        }
    }
}

#[test]
fn an_all_in_raise_the_size_of_the_last_raise_reopens_betting_and_one_chip_less_does_not() {
    let mut t = Table::deal(1, &[100, 100, 30], 0, 10).unwrap();
    act(&mut t, &[(0, RaiseTo(20)), (1, Call), (2, RaiseTo(30))]);
    assert_eq!(t.turn, 0);
    assert!(t.can_raise(0));
    assert_eq!(t.min_raise(), 40);
    assert_eq!(t.legal_moves(0)[2], RaiseTo(40));
    assert_eq!(t.check(0, RaiseTo(40)), Ok(()));
    t.apply(0, Call).unwrap();
    assert_eq!(t.turn, 1);
    assert!(t.can_raise(1));
    t.apply(1, Call).unwrap();
    assert_eq!(t.street, 1);

    let mut t = Table::deal(1, &[100, 100, 29], 0, 10).unwrap();
    act(&mut t, &[(0, RaiseTo(20)), (1, Call), (2, RaiseTo(29))]);
    assert!(!t.can_raise(0));
    assert_eq!(t.min_raise(), 39);
    assert_eq!(t.legal_moves(0), [Fold, Call]);
    assert_eq!(t.check(0, RaiseTo(40)), Err(Refusal::RaiseNotReopened));
    t.apply(0, Call).unwrap();
    assert!(!t.can_raise(1));
    assert_eq!(t.check(1, RaiseTo(40)), Err(Refusal::RaiseNotReopened));
    t.apply(1, Call).unwrap();
    assert_eq!(t.street, 1);
}

#[test]
fn a_postflop_all_in_below_the_blind_reopens_only_for_seats_yet_to_act() {
    let up_to_the_all_in = || {
        let mut t = Table::deal(1, &[100, 100, 13], 0, 10).unwrap();
        act(&mut t, &[(0, Call), (1, Call), (2, Check)]);
        assert_eq!((t.street, t.turn), (1, 1));
        t.apply(1, Check).unwrap();
        assert_eq!(t.check(2, RaiseTo(3)), Ok(()));
        t.apply(2, RaiseTo(3)).unwrap();
        assert_eq!(t.turn, 0);
        assert!(t.can_raise(0));
        assert_eq!(t.min_raise(), 13);
        assert_eq!((t.check(0, RaiseTo(12)), t.check(0, RaiseTo(13))), (Err(Refusal::BadRaise), Ok(())));
        t
    };
    let mut t = up_to_the_all_in();
    t.apply(0, Call).unwrap();
    assert_eq!(t.turn, 1);
    assert!(!t.can_raise(1));
    assert_eq!(t.legal_moves(1), [Fold, Call]);
    assert_eq!(t.check(1, RaiseTo(13)), Err(Refusal::RaiseNotReopened));
    t.apply(1, Call).unwrap();
    assert_eq!((t.street, t.turn), (2, 1));

    let mut t = up_to_the_all_in();
    t.apply(0, RaiseTo(13)).unwrap();
    assert_eq!(t.turn, 1);
    assert!(t.can_raise(1));
    assert_eq!(t.min_raise(), 23);
    assert_eq!((t.check(1, RaiseTo(22)), t.check(1, RaiseTo(23))), (Err(Refusal::BadRaise), Ok(())));
}
