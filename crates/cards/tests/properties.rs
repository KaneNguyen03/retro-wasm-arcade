//! Property tests: thousands of seeded games, checked against an oracle
//! written separately from the engine (sorted ranks rather than bit sets,
//! and the chop table spelled out as a list).
//!
//! - every move the engine offers is accepted, and the oracle agrees it is
//!   legal;
//! - every move the engine refuses is illegal by the oracle, and every
//!   move it accepts is legal by the oracle;
//! - every accepted play has an offered move of the same kind, length and
//!   top card (the offered list is complete);
//! - no card is lost or duplicated, turns only go to players still in, and
//!   every hand ends with all four players ranked (or the two or three
//!   dealt in, at a table with empty seats).

use cards::bot::{self, Level};
use cards::card::FULL_DECK;
use cards::tien_len::{classify, leftover_with, min_beat_len, plays, Kind, Move, Payout, Refusal, Rules, Table, Trick, SEATS};
use cards::{Card, CardSet, Game, Rng};

/// (kind, number of ranks, top card) by the oracle.
type Shape = (Kind, u8, Card);

fn oracle_shape(cards: CardSet) -> Option<Shape> {
    let mut cs: Vec<Card> = cards.iter().collect();
    cs.sort();
    let n = cs.len();
    if n == 0 {
        return None;
    }
    let top = *cs.last().unwrap();
    let ranks: Vec<u8> = cs.iter().map(|c| c.0 / 4).collect();
    if ranks.iter().all(|&r| r == ranks[0]) {
        let kind = match n {
            1 => Kind::Single,
            2 => Kind::Pair,
            3 => Kind::Triple,
            4 => Kind::Quad,
            _ => return None,
        };
        return Some((kind, 1, top));
    }
    if ranks.contains(&12) {
        return None;
    }
    let mut distinct = ranks.clone();
    distinct.dedup();
    let consecutive = distinct.windows(2).all(|w| w[1] == w[0] + 1);
    if !consecutive {
        return None;
    }
    if n >= 3 && distinct.len() == n {
        return Some((Kind::Straight, n as u8, top));
    }
    let twice = distinct.iter().all(|r| ranks.iter().filter(|x| *x == r).count() == 2);
    if n >= 6 && twice && distinct.len() * 2 == n {
        return Some((Kind::Pairs, distinct.len() as u8, top));
    }
    None
}

fn oracle_beats(new: Shape, old: Shape) -> bool {
    if new.0 == old.0 && new.1 == old.1 {
        return new.2 > old.2;
    }
    let old_two = old.2 .0 / 4 == 12;
    // The chop table of docs/cards.md, row by row.
    let pairs = |n: u8| new.0 == Kind::Pairs && new.1 >= n;
    let quad = new.0 == Kind::Quad;
    match old.0 {
        Kind::Single if old_two => pairs(3) || quad,
        Kind::Pair if old_two => pairs(4) || quad,
        Kind::Pairs if old.1 == 3 => quad || pairs(4),
        Kind::Quad => pairs(4),
        Kind::Pairs => pairs(old.1 + 1),
        _ => false,
    }
}

fn oracle_legal(t: &Table, seat: u8, mv: Move) -> bool {
    if t.finish.len() >= t.seated.iter().filter(|&&x| x).count() || seat != t.turn {
        return false;
    }
    match mv {
        Move::Pass => t.trick.is_some(),
        Move::Play(cards) => {
            if cards.is_empty() || cards.iter().any(|c| !t.hands[seat as usize].contains(c)) {
                return false;
            }
            let Some(shape) = oracle_shape(cards) else { return false };
            if t.must_include.is_some_and(|c| !cards.contains(c)) {
                return false;
            }
            // No going out with a single, pair or triple of 2s, when forbidden.
            if t.rules.no_two_finish && cards == t.hands[seat as usize] && cards.len() <= 3 && cards.iter().all(|c| c.0 / 4 == 12) {
                return false;
            }
            match t.trick {
                None => true,
                Some(tr) => oracle_beats(shape, (tr.combo.kind, tr.combo.len, tr.combo.top)),
            }
        }
    }
}

/// A random set of cards, biased towards things that might be combinations:
/// some cards of one rank, runs, runs of pairs, or anything.
fn candidate(hand: CardSet, rng: &mut Rng) -> CardSet {
    let cards: Vec<Card> = hand.iter().collect();
    if cards.is_empty() {
        return CardSet::EMPTY;
    }
    let pick = |rng: &mut Rng| cards[rng.below(cards.len())];
    match rng.below(5) {
        0 => {
            let c = pick(rng);
            let same = hand.of_rank(c.rank());
            same.iter().filter(|_| rng.chance(0.7)).fold(CardSet::EMPTY.with(c), CardSet::with)
        }
        1 | 2 => {
            // A run from a random card, one or two per rank.
            let start = pick(rng).rank().0;
            let len = 3 + rng.below(6) as u8;
            let per = 1 + rng.below(2);
            let mut s = CardSet::EMPTY;
            for r in start..(start + len).min(13) {
                for c in hand.of_rank(cards::Rank(r)).iter().take(per) {
                    s = s.with(c);
                }
            }
            s
        }
        3 => {
            let n = 1 + rng.below(6);
            (0..n).fold(CardSet::EMPTY, |s, _| s.with(pick(rng)))
        }
        _ => CardSet::EMPTY.with(pick(rng)),
    }
}

fn shape_of(m: Move) -> Option<Shape> {
    match m {
        Move::Play(p) => oracle_shape(p),
        Move::Pass => None,
    }
}

/// No seat's view holds a card of another seat's hand.
fn check_views(t: &Table) {
    for seat in 0..4u8 {
        let v = t.view(seat);
        assert_eq!(v.hand, t.hands[seat as usize]);
        let others = (0..4u8).filter(|&s| s != seat).fold(CardSet::EMPTY, |u, s| u.union(t.hands[s as usize]));
        let mut shown = v.hand.union(v.played);
        if let Some(tr) = v.trick {
            shown = shown.union(tr.cards);
        }
        for &(_, m) in &v.history {
            if let Move::Play(p) = m {
                shown = shown.union(p);
            }
        }
        if let Some(c) = v.must_include {
            shown = shown.with(c);
        }
        assert!(shown.intersect(others).is_empty(), "seat {seat} sees {:?}", shown.intersect(others));
        for s in 0..4 {
            assert_eq!(v.cards_left[s] as usize, t.hands[s].len());
        }
    }
}

fn check_invariants(t: &Table) {
    check_views(t);
    let mut seen = t.played;
    for h in &t.hands {
        assert!(h.intersect(seen).is_empty(), "a card is in two places");
        seen = seen.union(*h);
    }
    assert_eq!(seen, FULL_DECK, "a card went missing");
    if t.is_over() {
        let mut f = t.finish.clone();
        f.sort();
        assert_eq!(f, [0, 1, 2, 3], "every player is ranked once");
    } else {
        assert!(!t.is_out(t.turn), "the turn went to a player who is out");
        assert!(!t.hands[t.turn as usize].is_empty());
    }
}

#[test]
fn offered_moves_are_accepted_and_refusals_agree_with_the_oracle() {
    let mut checked = 0u32;
    for seed in 0..1500u64 {
        let rules = Rules { instant_wins: seed % 3 != 0, play_on: seed % 2 == 0, ..Rules::BARE };
        let mut t = Table::deal(seed, rules);
        let mut rng = Rng::new(seed ^ 0xC0FFEE);
        let mut moves = 0;
        while !t.is_over() {
            check_invariants(&t);
            let seat = t.turn;
            let offered = t.legal_moves(seat);
            assert!(!offered.is_empty(), "seed {seed}: no move offered");
            for &m in &offered {
                assert_eq!(t.check(seat, m), Ok(()), "seed {seed}: offered {m:?} refused");
                assert!(oracle_legal(&t, seat, m), "seed {seed}: offered {m:?} is illegal");
            }
            // Random candidates from the player's hand and from others.
            for k in 0..24 {
                let from = if k % 6 == 5 { (seat + 1 + rng.below(3) as u8) % 4 } else { seat };
                let mv = if k == 0 { Move::Pass } else { Move::Play(candidate(t.hands[from as usize], &mut rng)) };
                let who = if k == 23 { (seat + 1) % 4 } else { seat };
                let engine = t.check(who, mv);
                assert_eq!(engine.is_ok(), oracle_legal(&t, who, mv), "seed {seed}: {mv:?} by {who}: {engine:?}");
                if engine.is_ok() {
                    if let Some(shape) = shape_of(mv) {
                        assert!(
                            offered.iter().any(|&o| shape_of(o) == Some(shape)),
                            "seed {seed}: accepted {mv:?} has no offered move of its shape"
                        );
                    }
                }
                checked += 1;
            }
            // Mostly the bots' choices, sometimes a random offered move.
            let mv = if rng.chance(0.4) {
                offered[rng.below(offered.len())]
            } else {
                // Easy and Normal: Hard is slower and has its own test below.
                bot::choose(&t, seat, Level::ALL[rng.below(2)], &mut rng)
            };
            assert!(offered.contains(&mv) || t.check(seat, mv).is_ok());
            t.apply(seat, mv).unwrap();
            moves += 1;
            assert!(moves < 400, "seed {seed}: the hand does not end");
        }
        check_invariants(&t);
        let s = t.settlement().expect("a finished hand settles");
        assert!(s.is_balanced(), "seed {seed}: {s:?}");
        if t.instant.is_none() && t.chops == [0; 4] && cards::tien_len::leftover(t.hands[t.finish[3] as usize]) == 0 {
            // Nothing but places: 2, 1, -1, -2 down the finishing order.
            let by_place: Vec<i32> = t.finish.iter().map(|&p| s.units[p as usize]).collect();
            assert_eq!(by_place, [2, 1, -1, -2], "seed {seed}");
        }
    }
    assert!(checked > 100_000, "{checked}");
}

#[test]
fn a_refused_move_changes_nothing() {
    for seed in 0..200u64 {
        let mut t = Table::deal(seed, Rules::default());
        let mut rng = Rng::new(seed);
        while !t.is_over() {
            let seat = t.turn;
            let mv = Move::Play(candidate(t.hands[seat as usize], &mut rng));
            let before = t.clone();
            if t.apply(seat, mv).is_err() {
                assert_eq!(format!("{before:?}"), format!("{t:?}"));
                let m = bot::choose(&t, seat, Level::Normal, &mut rng);
                t.apply(seat, m).unwrap();
            }
        }
    }
}

#[test]
fn every_bot_level_finishes_every_hand_legally() {
    for seed in 0..200u64 {
        for level in Level::ALL {
            if level == Level::Hard && seed >= 40 {
                continue;
            }
            let mut t = Table::deal(seed, Rules::default());
            let mut rng = Rng::new(seed);
            let mut n = 0;
            while !t.is_over() {
                let m = bot::choose(&t, t.turn, level, &mut rng);
                assert_eq!(t.check(t.turn, m), Ok(()), "seed {seed} {level:?}");
                t.apply(t.turn, m).unwrap();
                n += 1;
                assert!(n < 300);
            }
        }
    }
}

#[test]
fn the_deal_spreads_the_three_of_spades_evenly() {
    let mut first = [0u32; 4];
    for seed in 0..4000u64 {
        let t = Table::deal(seed, Rules::BARE);
        first[t.turn as usize] += 1;
        assert!(t.hands[t.turn as usize].contains(Card(0)));
    }
    assert!(first.iter().all(|&n| (850..1150).contains(&n)), "{first:?}");
}

#[test]
fn instant_wins_are_rare_and_the_winner_is_placed_first() {
    let mut wins = 0;
    for seed in 0..4000u64 {
        let t = Table::deal(seed, Rules::PRACTICE);
        if let Some((s, _)) = t.instant {
            wins += 1;
            assert_eq!(t.finish, [s], "practice: the others play on");
            assert_ne!(t.turn, s);
            assert_eq!(t.must_include, t.hands[t.turn as usize].lowest());
            let online = Table::deal(seed, Rules::default());
            assert!(online.is_over(), "online: the hand ends at once");
            assert_eq!(online.finish[0], s);
            let pay = online.settlement().unwrap();
            assert_eq!(pay.units[s as usize], 6);
            assert!(pay.is_balanced());
        }
    }
    // Six pairs is by far the most common; a few percent of deals.
    assert!(wins < 4000 / 10, "{wins} instant wins in 4000 deals");
    let t = Table::deal(3, Rules::default());
    assert_eq!(t.check((t.turn + 1) % 4, Move::Pass), Err(Refusal::NotYourTurn));
}

/// Tables with empty seats (two or three players): the deck is dealt as for
/// four and the empty seats' cards stay out; the lowest card dealt leads the
/// first hand; empty seats never move, are never ranked and settle nothing;
/// every hand ends; the offered moves agree with the oracle.
#[test]
fn two_and_three_player_hands_play_to_a_balanced_end() {
    let masks: [[bool; SEATS]; 6] = [
        [true, true, true, false],
        [true, false, true, true],
        [false, true, true, true],
        [true, true, false, false],
        [true, false, true, false],
        [false, true, false, true],
    ];
    for seed in 0..600u64 {
        let seated = masks[seed as usize % masks.len()];
        let players = seated.iter().filter(|&&x| x).count();
        let starter = if seed % 3 == 0 { None } else { Some((seed % 4) as u8) };
        let rules = Rules { instant_wins: seed % 5 != 0, ..Rules::BARE };
        let mut t = Table::deal_seated(seed, starter, seated, rules);
        let full = Table::deal(seed, rules);
        for s in 0..SEATS {
            assert_eq!(t.hands[s], if seated[s] { full.hands[s] } else { CardSet::EMPTY }, "seed {seed}: the deal is the four-seat deal");
        }
        if starter.is_none() && t.instant.is_none() {
            let low = (0..SEATS).filter(|&s| seated[s]).filter_map(|s| t.hands[s].lowest()).min().unwrap();
            assert!(t.hands[t.turn as usize].contains(low), "seed {seed}: the lowest card dealt leads");
            assert_eq!(t.must_include, Some(low));
        }
        if let Some(s) = starter.filter(|&s| t.instant.is_none() && !seated[s as usize]) {
            assert_eq!(t.turn, (1..4).map(|k| (s + k) % 4).find(|&x| seated[x as usize]).unwrap(), "seed {seed}");
        }
        let mut rng = Rng::new(seed ^ 0xBEEF);
        let mut moves = 0;
        while !t.is_over() {
            let seat = t.turn;
            assert!(seated[seat as usize] && !t.hands[seat as usize].is_empty(), "seed {seed}");
            let offered = t.legal_moves(seat);
            for &m in &offered {
                assert!(oracle_legal(&t, seat, m), "seed {seed}: offered {m:?} is illegal");
            }
            for s in (0..4u8).filter(|&s| !seated[s as usize]) {
                assert_eq!(t.check(s, Move::Pass), Err(Refusal::NotYourTurn));
            }
            // What a seat may not know: the undealt cards are unseen too.
            let u = t.unseen(seat);
            for s in (0..4usize).filter(|&s| !seated[s]) {
                assert!(full.hands[s].minus(t.played).is_subset(u));
            }
            let mv = if rng.chance(0.3) { offered[rng.below(offered.len())] } else { bot::choose(&t, seat, Level::ALL[rng.below(2)], &mut rng) };
            t.apply(seat, mv).unwrap();
            moves += 1;
            assert!(moves < 300, "seed {seed}: the hand does not end");
        }
        let mut f = t.finish.clone();
        f.sort();
        assert_eq!(f, (0..4u8).filter(|&s| seated[s as usize]).collect::<Vec<_>>(), "seed {seed}: each player ranked once");
        let pay = t.settlement().unwrap();
        assert!(pay.is_balanced(), "seed {seed}: {pay:?}");
        for s in (0..4).filter(|&s| !seated[s]) {
            assert_eq!(pay.units[s], 0, "seed {seed}: an empty seat settles nothing");
        }
        if let Some((w, _)) = t.instant {
            assert_eq!(pay.units[w as usize], 2 * (players as i32 - 1));
        } else if t.chops == [0; 4] && cards::tien_len::leftover(t.hands[*t.finish.last().unwrap() as usize]) == 0 {
            let by_place: Vec<i32> = t.finish.iter().map(|&p| pay.units[p as usize]).collect();
            assert_eq!(by_place, if players == 3 { vec![2, 0, -2] } else { vec![2, -2] }, "seed {seed}");
        }
    }
}

/// Auto-finish answers exactly when the seat's whole hand is one play the
/// table accepts now (nothing else, so it reveals nothing), and that play
/// takes the seat out.
#[test]
fn auto_finish_is_the_whole_hand_when_legal() {
    let mut found = 0;
    for seed in 0..1500u64 {
        let seated = if seed % 3 == 0 { [true, true, true, false] } else { [true; SEATS] };
        let mut t = Table::deal_seated(seed, None, seated, Rules::BARE);
        let mut rng = Rng::new(seed ^ 0xA070);
        let mut n = 0;
        while !t.is_over() {
            let seat = t.turn;
            let hand = t.hands[seat as usize];
            let legal = t.check(seat, Move::Play(hand)).is_ok();
            assert_eq!(t.auto_finish(seat), legal.then_some(hand), "seed {seed}");
            for other in (0..4u8).filter(|&s| s != seat) {
                assert_eq!(t.auto_finish(other), None, "seed {seed}: not {other}'s turn");
            }
            if let Some(p) = t.auto_finish(seat) {
                found += 1;
                let mut w = t.clone();
                w.apply(seat, Move::Play(p)).unwrap();
                assert!(w.is_out(seat), "seed {seed}: the play did not take the seat out");
            }
            let m = bot::choose(&t, seat, Level::Normal, &mut rng);
            t.apply(seat, m).unwrap();
            n += 1;
            assert!(n < 300);
        }
    }
    assert!(found > 500, "{found} whole-hand finishes seen");
}

/// The settlement of a finished hand worked out again from the docs'
/// description (docs/cards.md, "Settlement"), payment by payment, written
/// apart from the engine's `breakdown`.
fn oracle_settlement(t: &Table) -> Vec<i32> {
    let mut u = vec![0i32; SEATS];
    let mut pay = |from: u8, to: u8, n: i32| {
        u[from as usize] -= n;
        u[to as usize] += n;
    };
    let r = t.rules;
    if let Some((w, _)) = t.instant {
        let each = if r.payout == Payout::ByCards { 13 } else { 2 };
        for o in 0..SEATS as u8 {
            if o != w && t.seated[o as usize] {
                pay(o, w, each);
            }
        }
        return u;
    }
    let f = &t.finish;
    let (w, last) = (f[0], *f.last().unwrap());
    let x = if r.spade_three && t.spade_out { 2 } else { 1 };
    for (i, &o) in f.iter().enumerate().skip(1) {
        let cong = t.cong[o as usize];
        let k = if cong { 2 } else { 1 };
        match r.payout {
            Payout::ByPlace => {
                if cong {
                    pay(o, w, 4 * x);
                } else if o == last {
                    pay(o, w, 2 * x);
                } else if f.len() == 4 && i == 2 {
                    pay(o, f[1], 1);
                }
            }
            Payout::WinnerTakesAll => pay(o, w, 2 * k * x),
            Payout::ByCards => pay(o, w, t.hands[o as usize].len() as i32 * k * x),
        }
        if o == last || cong {
            pay(o, w, leftover_with(t.hands[o as usize], r.leftover_bombs) * x);
        }
    }
    for s in 0..SEATS {
        u[s] += t.chops[s];
    }
    u
}

/// Every combination of the host's rule options (all 96), over many seeded
/// hands at four, three and two seats, first hands and later ones: offered
/// moves agree with the oracle (no finish on 2s included), every hand ends
/// with everyone dealt in ranked once, cóng and stuck players are at the
/// bottom, and the settlement balances and matches the oracle's.
#[test]
fn every_rule_option_combination_settles_to_a_balanced_end() {
    let masks: [[bool; SEATS]; 4] = [[true; SEATS], [true; SEATS], [true, true, true, false], [false, true, false, true]];
    let (mut congs, mut stucks, mut doubled) = (0, 0, 0);
    for bits in 0..96u32 {
        for k in 0..24u64 {
            let seed = bits as u64 * 1000 + k;
            let seated = masks[k as usize % masks.len()];
            let base = Rules { instant_wins: k % 4 != 0, play_on: k % 5 == 0, ..Rules::default() };
            let rules = base.with_bits(bits).unwrap();
            let starter = if k % 3 == 0 { None } else { Some((k % 4) as u8) };
            let mut t = Table::deal_seated(seed, starter, seated, rules);
            let mut rng = Rng::new(seed ^ 0x0B75);
            let mut moves = 0;
            while !t.is_over() {
                let seat = t.turn;
                assert!(!t.is_out(seat) && !t.hands[seat as usize].is_empty(), "bits {bits} seed {seed}");
                let offered = t.legal_moves(seat);
                assert!(!offered.is_empty(), "bits {bits} seed {seed}: nothing offered");
                for &m in &offered {
                    assert!(oracle_legal(&t, seat, m), "bits {bits} seed {seed}: offered {m:?} is illegal");
                }
                for _ in 0..6 {
                    let mv = Move::Play(candidate(t.hands[seat as usize], &mut rng));
                    assert_eq!(t.check(seat, mv).is_ok(), oracle_legal(&t, seat, mv), "bits {bits} seed {seed}: {mv:?}");
                }
                let mv = if rng.chance(0.3) { offered[rng.below(offered.len())] } else { bot::choose(&t, seat, Level::ALL[rng.below(2)], &mut rng) };
                t.apply(seat, mv).unwrap();
                moves += 1;
                assert!(moves < 400, "bits {bits} seed {seed}: the hand does not end");
            }
            let mut f = t.finish.clone();
            f.sort();
            assert_eq!(f, (0..4u8).filter(|&s| seated[s as usize]).collect::<Vec<_>>(), "bits {bits} seed {seed}");
            // Cóng and stuck seats are the last places, cóng below stuck
            // whatever happened first (docs/cards.md).
            let n = t.finish.len();
            let tail: Vec<u8> = t.finish[n - t.bottom.len()..].to_vec();
            let cong_at = tail.iter().position(|&s| t.cong[s as usize]).unwrap_or(tail.len());
            assert!(tail[..cong_at].iter().all(|&s| t.stuck[s as usize]) && tail[cong_at..].iter().all(|&s| t.cong[s as usize]), "bits {bits} seed {seed}: {tail:?}");
            for s in 0..SEATS {
                if t.cong[s] {
                    congs += 1;
                    assert!(rules.cong && t.hands[s].len() == 13, "bits {bits} seed {seed}: cóng with cards played");
                }
                if t.stuck[s] {
                    stucks += 1;
                    assert!(rules.no_two_finish && t.hands[s].len() == 1 && t.hands[s].iter().all(|c| c.0 / 4 == 12), "bits {bits} seed {seed}");
                }
            }
            if t.spade_out && rules.spade_three && t.instant.is_none() {
                doubled += 1;
            }
            let pay = t.settlement().unwrap();
            assert!(pay.is_balanced(), "bits {bits} seed {seed}: {pay:?}");
            assert_eq!(pay.units, oracle_settlement(&t), "bits {bits} seed {seed}: {:?}", t.breakdown());
            let b = t.breakdown().unwrap();
            for s in 0..SEATS {
                assert_eq!(b.total(s), pay.units[s]);
                if !seated[s] {
                    assert_eq!(pay.units[s], 0);
                }
            }
        }
    }
    // Every rule was seen at work.
    assert!(congs > 3 && stucks > 0 && doubled > 5, "cóng {congs}, stuck {stucks}, 3s doubled {doubled}");
}

#[test]
fn the_fewest_cards_that_beat_any_trick_agree_with_the_oracle() {
    let mut unbeatable = 0;
    for cards in plays(FULL_DECK) {
        let shape = oracle_shape(cards).expect("a combination");
        let trick = Trick { combo: classify(cards).unwrap(), cards, by: 0 };
        let shortest = plays(FULL_DECK.minus(cards)).into_iter().filter(|&p| oracle_beats(oracle_shape(p).unwrap(), shape)).map(|p| p.len()).min();
        assert_eq!(min_beat_len(trick), shortest, "{cards:?}");
        unbeatable += shortest.is_none() as u32;
        if shortest.is_some_and(|n| n < cards.len()) {
            assert_eq!((shape.0, shape.1), (Kind::Pairs, 3), "{cards:?}: only three pairs fall to fewer cards");
        }
    }
    assert!(unbeatable > 0);
}

#[test]
fn auto_pass_never_passes_a_seat_with_a_legal_play() {
    let masks: [[bool; SEATS]; 3] = [[true; SEATS], [true, true, true, false], [false, true, false, true]];
    let mut fired = 0;
    for bits in 0..96u32 {
        for k in 0..8u64 {
            let seed = bits as u64 * 977 + k;
            let mut t = Table::deal_seated(seed, None, masks[k as usize % masks.len()], Rules::default().with_bits(bits).unwrap());
            let mut rng = Rng::new(seed ^ 0x9A55);
            let mut moves = 0;
            while !t.is_over() {
                let seat = t.turn;
                assert!((0..SEATS as u8).filter(|&s| s != seat).all(|s| !t.auto_pass(s)), "bits {bits} seed {seed}");
                if t.auto_pass(seat) {
                    fired += 1;
                    let hand: Vec<Card> = t.hands[seat as usize].iter().collect();
                    for mask in 1u32..1 << hand.len() {
                        let p = (0..hand.len()).filter(|i| mask >> i & 1 == 1).fold(CardSet::EMPTY, |s, i| s.with(hand[i]));
                        assert!(!oracle_legal(&t, seat, Move::Play(p)), "bits {bits} seed {seed}: {p:?} beats {:?}", t.trick);
                    }
                    assert_eq!(t.legal_moves(seat), [Move::Pass], "bits {bits} seed {seed}");
                    assert_eq!(bot::choose(&t, seat, Level::Normal, &mut rng), Move::Pass, "bits {bits} seed {seed}");
                }
                let offered = t.legal_moves(seat);
                let mv = if rng.chance(0.3) { offered[rng.below(offered.len())] } else { bot::choose(&t, seat, Level::ALL[rng.below(2)], &mut rng) };
                t.apply(seat, mv).unwrap();
                moves += 1;
                assert!(moves < 400, "bits {bits} seed {seed}: the hand does not end");
            }
        }
    }
    assert!(fired > 300, "auto-pass fired {fired} times");
}
