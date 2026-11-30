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

const DEALT_FLOOR: u32 = 1410;
const TIES_FLOOR: u32 = 649;

fn runout(cards: &str) -> [crate::Card; 5] {
    let cs: alloc::vec::Vec<crate::Card> = cards.split_whitespace().map(|c| crate::Card::parse(c).unwrap()).collect();
    [cs[0], cs[1], cs[2], cs[3], cs[4]]
}

fn rigged(stacks: &[u32], button: u8, bb: u32, holes: &[&str], board: &str) -> Table {
    let mut t = Table::deal(1, stacks, button, bb).unwrap();
    t.holes = holes.iter().map(|h| if h.is_empty() { CardSet::EMPTY } else { set(h) }).collect();
    t.runout = runout(board);
    t
}

fn act(t: &mut Table, moves: &[(u8, Move)]) {
    for &(seat, mv) in moves {
        t.apply(seat, mv).unwrap_or_else(|r| panic!("{mv:?} by {seat}: {r:?}"));
    }
}

fn units(t: &Table) -> alloc::vec::Vec<i32> {
    t.settlement().unwrap().units
}

fn shown(t: &Table, s: u8) -> alloc::vec::Vec<CardSet> {
    t.view(s).shown
}

#[test]
fn tied_winners_split_an_even_pot_exactly_across_folded_layers() {
    use Move::*;
    let holes = ["2s 3s", "4s 5s", "6s 7s", "8s 9s", "2c 3c"];
    let mut t = rigged(&[100; 5], 0, 2, &holes, "Ah Kh Qh Jh Th");
    act(&mut t, &[(3, Call), (4, Call), (0, Call), (1, Fold), (2, Check)]);
    act(&mut t, &[(2, Check), (3, RaiseTo(3)), (4, Call), (0, Call), (2, Fold)]);
    act(&mut t, &[(3, RaiseTo(2)), (4, Call), (0, Fold)]);
    act(&mut t, &[(3, Check), (4, Check)]);
    assert_eq!(t.contributed, [5, 1, 2, 7, 7]);
    assert!(t.is_over());
    assert_eq!(t.stacks, [95, 99, 98, 104, 104]);
    assert_eq!(units(&t), [-5, -1, -2, 4, 4]);

    let mut t = Table::deal(1, &[1000; 5], 0, 20).unwrap();
    t.holes = holes.iter().map(|h| set(h)).collect();
    t.board = set("Ah Kh Qh Jh Th");
    t.contributed = vec![40, 10, 20, 40, 40];
    t.stacks = vec![960, 990, 980, 960, 960];
    t.folded = vec![false, true, true, false, false];
    t.finish(true);
    assert_eq!(t.stacks, [1010, 990, 980, 1010, 1010]);
}

#[test]
fn a_short_call_returns_the_unmatched_raise_to_the_losing_big_stack() {
    let mut t = rigged(&[100, 3], 0, 2, &["Ks Kd", "As Ad"], "2c 4h 6d 8c Tc");
    t.apply(0, Move::RaiseTo(50)).unwrap();
    assert_eq!(t.turn, 1);
    assert_eq!(t.legal_moves(1), [Move::Fold, Move::Call]);
    assert_eq!((t.view(1).to_call, t.view(1).max_raise), (1, 3));
    assert!(!t.can_raise(1));
    t.apply(1, Move::Call).unwrap();
    assert!(t.is_over());
    assert_eq!((t.street, t.board.len()), (3, 5));
    assert_eq!(t.contributed, [50, 3]);
    assert_eq!(t.stacks, [97, 6]);
    assert_eq!(units(&t), [-3, 3]);
    let both = [set("Ks Kd"), set("As Ad")];
    assert_eq!((shown(&t, 0), shown(&t, 1)), (both.to_vec(), both.to_vec()));
    assert_eq!(t.pot(), 0);
}

#[test]
fn side_pots_with_dead_money_and_an_uncalled_bet_pay_each_layer_its_best_live_hand() {
    use Move::*;
    let mut t = rigged(&[30, 60, 100, 100], 3, 10, &["As Ah", "Js Jh", "Qs Qh", "Ks Kh"], "2c 6d 9h 3c Td");
    act(&mut t, &[(2, RaiseTo(30)), (3, Call), (0, Call), (1, RaiseTo(60))]);
    assert_eq!((t.turn, t.min_raise()), (2, 90));
    act(&mut t, &[(2, Call), (3, Call), (2, RaiseTo(20)), (3, Fold)]);
    assert_eq!(t.contributed, [30, 60, 80, 60]);
    assert_eq!(t.stacks, [120, 0, 130, 40]);
    assert_eq!(units(&t), [90, -60, 30, -60]);
    for s in 0..4 {
        assert_eq!(shown(&t, s), [set("As Ah"), set("Js Jh"), set("Qs Qh"), CardSet::EMPTY]);
    }
    assert_eq!(t.next_button(), 0);
}

#[test]
fn a_short_all_in_wins_the_main_pot_while_the_covering_stacks_chop_the_side_pot() {
    use Move::*;
    let mut t = rigged(&[100, 100, 25, 100], 3, 10, &["Ks 2d", "Kh 3d", "As Ah", "Qs Qh"], "Kd 9c 7h 4s Jc");
    act(&mut t, &[(2, RaiseTo(25)), (3, Fold), (0, Call), (1, Call)]);
    act(&mut t, &[(0, RaiseTo(30)), (1, Call), (0, Check), (1, Check), (0, Check), (1, Check)]);
    assert!(t.is_over());
    assert_eq!(t.contributed, [55, 55, 25, 0]);
    assert_eq!(t.stacks, [75, 75, 75, 100]);
    assert_eq!(units(&t), [-25, -25, 50, 0]);
    for s in 0..4 {
        assert_eq!(shown(&t, s), [set("Ks 2d"), set("Kh 3d"), set("As Ah"), CardSet::EMPTY]);
    }
    assert_eq!(t.next_button(), 0);
}

fn merged_pot_oracle(t: &Table, start: &[u32]) -> alloc::vec::Vec<u32> {
    let n = start.len();
    let mut c = t.contributed.clone();
    let mut expected: alloc::vec::Vec<u32> = (0..n).map(|i| start[i] - c[i]).collect();
    let mut sorted = c.clone();
    sorted.sort_unstable_by(|a, b| b.cmp(a));
    if sorted[0] > sorted[1] {
        let x = (0..n).find(|&i| c[i] == sorted[0]).unwrap();
        expected[x] += c[x] - sorted[1];
        c[x] = sorted[1];
    }
    let live: alloc::vec::Vec<usize> = (0..n).filter(|&i| !t.folded[i]).collect();
    if live.len() == 1 {
        expected[live[0]] += c.iter().sum::<u32>();
        return expected;
    }
    let mut caps: alloc::vec::Vec<u32> = live.iter().map(|&i| c[i]).collect();
    caps.sort_unstable();
    caps.dedup();
    let (mut prev, mut paid_out) = (0, 0);
    for cap in caps {
        let pot: u32 = c.iter().map(|&cj| cj.min(cap) - cj.min(prev)).sum();
        let order = (1..=n).map(|d| (t.button as usize + d) % n).filter(|i| live.contains(i) && c[*i] >= cap);
        let elig: alloc::vec::Vec<usize> = order.collect();
        let best = elig.iter().map(|&i| rank(t.hand(i as u8).union(t.board))).max().unwrap();
        let winners: alloc::vec::Vec<usize> = elig.into_iter().filter(|&i| rank(t.hand(i as u8).union(t.board)) == best).collect();
        let w = winners.len() as u32;
        for (j, &i) in winners.iter().enumerate() {
            expected[i] += pot / w + u32::from((j as u32) < pot % w);
        }
        paid_out += pot;
        prev = cap;
    }
    assert_eq!(paid_out, c.iter().sum::<u32>(), "the pots add up");
    expected
}

#[test]
fn pots_match_an_independent_merged_pot_oracle_with_forced_board_ties() {
    let (mut ties, mut dealt) = (0, 0);
    for seed in 0..3000u64 {
        let mut r = Rng::new(seed);
        let n = 2 + r.below(5);
        let stacks: alloc::vec::Vec<u32> = (0..n).map(|_| if r.below(8) != 0 { r.below(300) as u32 } else { 0 }).collect();
        let button = r.below(n) as u8;
        let bb = 2 + r.below(9) as u32;
        let Ok(mut t) = Table::deal(seed, &stacks, button, bb) else { continue };
        dealt += 1;
        if seed % 2 == 0 && !t.is_over() {
            let held = (0..n as u8).fold(CardSet::EMPTY, |h, i| h.union(t.hand(i)));
            for suit in ["h", "d", "c", "s"] {
                let royal = runout(&["A", "K", "Q", "J", "T"].map(|face| alloc::format!("{face}{suit}")).join(" "));
                if royal.iter().all(|&c| !held.contains(c)) {
                    t.runout = royal;
                    ties += 1;
                    break;
                }
            }
        }
        while !t.is_over() {
            let s = t.turn;
            let v = t.view(s);
            let k = r.below(20);
            let mv = if k < 3 && (v.to_call > 0 || k == 0) {
                Move::Fold
            } else if k < 6 && v.can_raise {
                Move::RaiseTo(v.max_raise)
            } else if k < 10 && v.can_raise {
                Move::RaiseTo((v.min_raise + r.below(7) as u32).min(v.max_raise))
            } else if v.to_call > 0 {
                Move::Call
            } else {
                Move::Check
            };
            t.apply(s, mv).unwrap();
        }
        let c = &t.contributed;
        for i in 0..n {
            let covered: u32 = c.iter().map(|&cj| cj.min(c[i])).sum();
            assert!(t.stacks[i] - (stacks[i] - c[i]) <= covered, "seed {seed}: seat {i} won more than it covered");
        }
        let expected = merged_pot_oracle(&t, &stacks);
        assert_eq!(t.stacks, expected, "seed {seed}");
        assert_eq!(t.stacks.iter().sum::<u32>(), stacks.iter().sum::<u32>(), "seed {seed}");
        let u: alloc::vec::Vec<i32> = (0..n).map(|i| t.stacks[i] as i32 - stacks[i] as i32).collect();
        assert_eq!(units(&t), u, "seed {seed}");
    }
    assert!(dealt >= DEALT_FLOOR && ties >= TIES_FLOOR, "dealt {dealt}, tie boards {ties}");
}

#[test]
fn a_busted_small_blind_is_skipped_and_the_next_hand_is_heads_up() {
    use Move::*;
    let mut t = rigged(&[100, 5, 100], 0, 10, &["As Ah", "2c 7d", "Ks Kh"], "3s 8h 9d Jc 4h");
    act(&mut t, &[(0, Call), (2, Check)]);
    for _ in 0..3 {
        act(&mut t, &[(2, Check), (0, Check)]);
    }
    assert_eq!(t.stacks, [115, 0, 90]);
    assert_eq!(units(&t), [15, -5, -10]);
    assert_eq!(t.next_button(), 1);
    let mut t2 = Table::deal(9, &t.stacks.clone(), t.next_button(), 10).unwrap();
    assert_eq!((t2.button, t2.turn), (2, 2));
    assert_eq!(t2.bets, [10, 0, 5]);
    assert!(t2.hand(1).is_empty() && t2.folded[1]);
    act(&mut t2, &[(2, Call), (0, Check)]);
    assert_eq!((t2.street, t2.turn), (1, 0));
}

#[test]
fn four_all_ins_of_different_sizes_pay_each_layer_once() {
    use Move::*;
    let mut t = rigged(&[100, 10, 20, 30, 40], 0, 2, &["Ts Th", "Qs Qh", "6s 6h", "As Ah", "8s 8h"], "2c 5d 9h Jc Kd");
    t.apply(3, RaiseTo(30)).unwrap();
    assert_eq!(t.min_raise(), 58);
    t.apply(4, RaiseTo(40)).unwrap();
    assert_eq!(t.view(0).min_raise, 68);
    assert!(t.view(0).can_raise);
    act(&mut t, &[(0, Call), (1, Call), (2, Call)]);
    assert!(t.is_over());
    assert_eq!(t.contributed, [40, 10, 20, 30, 40]);
    assert_eq!(t.stacks, [80, 0, 0, 120, 0]);
    assert_eq!(units(&t), [-20, -10, -20, 90, -40]);
    assert!(shown(&t, 0).iter().all(|h| h.len() == 2));
    assert_eq!(t.next_button(), 1);
}

#[test]
fn a_short_big_blind_wins_only_what_it_covered() {
    use Move::*;
    let mut t = rigged(&[100, 100, 1], 0, 2, &["Ks Kd", "Qs Qd", "As Ad"], "2c 4h 6d 8c Tc");
    assert_eq!(t.bets, [0, 1, 1]);
    assert_eq!((t.stacks[2], t.turn, t.to_call(0), t.view(0).min_raise), (0, 0, 2, 4));
    act(&mut t, &[(0, Call), (1, Call)]);
    assert_eq!((t.street, t.turn), (1, 1));
    for _ in 0..3 {
        act(&mut t, &[(1, Check), (0, Check)]);
    }
    assert_eq!(t.stacks, [100, 98, 3]);
    assert_eq!(units(&t), [0, -2, 2]);
    assert!(shown(&t, 0).iter().all(|h| h.len() == 2));
}

#[test]
fn two_odd_chips_go_to_the_first_two_winners_left_of_the_button() {
    let mut t = Table::deal(1, &[100; 4], 2, 2).unwrap();
    t.holes = vec![set("2s 3s"), set("4s 5s"), set("6s 7s"), set("8s 9s")];
    t.board = set("Ah Kh Qh Jh Th");
    t.contributed = vec![5; 4];
    t.stacks = vec![95; 4];
    t.folded = vec![false, true, false, false];
    t.finish(true);
    assert_eq!(t.stacks, [102, 95, 101, 102]);
    assert_eq!(units(&t), [2, -5, 1, 2]);
}

#[test]
fn best_five_and_equity_edge_cases() {
    assert_eq!(best_five(set("As 2d 3h 4s 5c Kd Kh")), set("As 2d 3h 4s 5c"));
    assert_eq!(best_five(set("2h 4h 6h 8h Th Qh As")), set("4h 6h 8h Th Qh"));
    assert_eq!(best_five(set("2h 3h 4h 5h 6h Ah Kd")), set("2h 3h 4h 5h 6h"));
    assert_eq!(best_five(set("Ks Kd Kh Qs Qd Qh 2c")), set("Qd Qh Ks Kd Kh"));
    assert_eq!(equity(&[set("2s 3s"), set("2d 3d")], set("Ah Kh Qh Jh Th")), Some(alloc::vec![0.5, 0.5]));
    let e = equity(&[set("As Ad"), set("Ks Kd")], set("2c 7h 9d Kc")).unwrap();
    assert!((e[0] - 2.0 / 44.0).abs() < 1e-6 && (e[1] - 42.0 / 44.0).abs() < 1e-6, "{e:?}");
    assert_eq!(equity(&[set("As Ad")], set("2c 7h 9d")), None);
    assert_eq!(equity(&[set("As Ad"), set("Ks Kd")], set("2c 7h")), None);
    let e = equity(&[set("As Ad"), set("Ks Kd"), set("Qs Qd")], set("2c 7h 9d")).unwrap();
    assert!((e.iter().sum::<f32>() - 1.0).abs() < 1e-4, "{e:?}");
}

#[test]
fn heads_up_a_big_blind_all_in_below_the_small_blind_returns_the_unmatched_chip() {
    let fresh = |holes: [&str; 2]| rigged(&[100, 1], 0, 4, &holes, "2c 4h 6d 8c Tc");
    let mut t = fresh(["As Ad", "Ks Kd"]);
    assert_eq!((t.bets.clone(), t.stacks.clone(), t.turn), (alloc::vec![2, 1], alloc::vec![98, 0], 0));
    assert_eq!((t.to_call(0), t.view(0).to_call), (2, 2));
    assert!(!t.can_raise(0));
    t.apply(0, Move::Fold).unwrap();
    assert_eq!(t.stacks, [99, 2]);
    assert_eq!(units(&t), [-1, 1]);
    assert!(t.board.is_empty());
    for s in 0..2 {
        assert!(shown(&t, s).iter().all(|h| h.is_empty()));
    }

    let mut t = fresh(["As Ad", "Ks Kd"]);
    t.apply(0, Move::Call).unwrap();
    assert_eq!((t.street, t.board.len()), (3, 5));
    assert_eq!(t.contributed, [4, 1]);
    assert_eq!(t.stacks, [101, 0]);
    assert_eq!(units(&t), [1, -1]);
    assert!(shown(&t, 1).iter().all(|h| h.len() == 2));

    let mut t = fresh(["Ks Kd", "As Ad"]);
    t.apply(0, Move::Call).unwrap();
    assert_eq!(t.stacks, [99, 2]);
}

#[test]
fn a_short_all_in_ties_the_covering_stack_for_the_main_pot_only() {
    use Move::*;
    let mut t = rigged(&[25, 100, 100], 2, 10, &["Ah Kd", "As Kc", "Qs Qd"], "Ad Kh 7c 4s 2h");
    assert_eq!(t.turn, 2);
    assert_eq!(t.bets, [5, 10, 0]);
    act(&mut t, &[(2, RaiseTo(25)), (0, Call), (1, Call)]);
    assert_eq!((t.street, t.turn), (1, 1));
    act(&mut t, &[(1, RaiseTo(20)), (2, Call), (1, Check), (2, Check), (1, Check), (2, Check)]);
    assert!(t.is_over());
    assert_eq!(t.contributed, [25, 45, 45]);
    assert_eq!(t.stacks, [38, 132, 55]);
    assert_eq!(units(&t), [13, 32, -45]);
    assert!(shown(&t, 0).iter().all(|h| h.len() == 2));
}

#[test]
fn odd_chips_follow_the_button_after_the_deal_moves_it_off_an_empty_seat() {
    let mut t = Table::deal(1, &[0, 100, 100, 100, 100], 0, 2).unwrap();
    assert_eq!(t.button, 1);
    t.holes = vec![CardSet::EMPTY, set("2s 3s"), set("4s 5s"), set("6s 7s"), set("8s 9s")];
    t.board = set("Ah Kh Qh Jh Th");
    t.contributed = vec![0, 5, 5, 5, 5];
    t.stacks = vec![0, 95, 95, 95, 95];
    t.folded = vec![true, false, false, false, true];
    t.finish(true);
    assert_eq!(t.stacks, [0, 101, 102, 102, 95]);
    assert_eq!(units(&t), [0, 1, 2, 2, -5]);
}
