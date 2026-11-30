//! Property tests of Tiến lên against oracles written apart from the
//! engine: chops and chains, turns and rounds, settlement options, seat
//! numbering, and hints that must not see hidden hands.

use cards::bot::{self, Level};
use cards::card::shuffled_deck;
use cards::tien_len::{leftover_with, Kind, Move, Outcome, Payout, Rules, Table, SEATS};
use cards::{Card, CardSet, Game, Rng};

type Shape = (Kind, u8, Card);
type Script<'a> = (&'a str, [&'a str; SEATS], [bool; SEATS], &'a [(u8, &'a str)]);

fn set(s: &str) -> CardSet {
    CardSet::parse(s).unwrap()
}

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

fn shape_of(m: Move) -> Option<Shape> {
    match m {
        Move::Play(p) => oracle_shape(p),
        Move::Pass => None,
    }
}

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

fn is_two(c: Card) -> bool {
    c.0 / 4 == 12
}

fn is_red(c: Card) -> bool {
    c.0 % 4 >= 2
}

fn oracle_bomb(s: Shape) -> bool {
    matches!(s.0, Kind::Quad | Kind::Pairs)
}

fn oracle_twos(s: Shape) -> bool {
    is_two(s.2) && matches!(s.0, Kind::Single | Kind::Pair | Kind::Triple)
}

fn oracle_penalty(cards: CardSet, s: Shape) -> i32 {
    if oracle_twos(s) {
        return cards.iter().map(|c| if is_red(c) { 2 } else { 1 }).sum();
    }
    match s.0 {
        Kind::Quad => 4,
        Kind::Pairs if s.1 >= 4 => s.1 as i32 + 1,
        Kind::Pairs => 3,
        _ => 0,
    }
}

#[derive(Default)]
struct ChopOracle {
    trick: Option<(Shape, CardSet, u8, bool)>,
    chain: Option<(u8, u8, i32)>,
    chops: [i32; SEATS],
    chop_moves: u32,
    long_chains: u32,
}

impl ChopOracle {
    fn would_chop(&self, mv: Move) -> bool {
        let Some(shape) = shape_of(mv) else { return false };
        self.trick.is_some_and(|(old, _, _, was)| oracle_bomb(shape) && (oracle_twos(old) || (oracle_bomb(old) && was)))
    }

    fn step(&mut self, t: &mut Table, seat: u8, mv: Move, at: &str) -> Outcome {
        let chop = self.would_chop(mv);
        let out = t.apply(seat, mv).unwrap_or_else(|r| panic!("{at}: {mv:?} by {seat} refused: {r:?}"));
        if let Move::Play(p) = mv {
            if chop {
                let (old, cards, by, _) = self.trick.unwrap();
                let links = self.chain.map_or(0, |_| 1) + 1;
                self.chain = Some((seat, by, self.chain.map_or(0, |c| c.2) + oracle_penalty(cards, old)));
                self.chop_moves += 1;
                if links == 2 {
                    self.long_chains += 1;
                }
            }
            self.trick = Some((shape_of(mv).unwrap(), p, seat, chop));
        }
        assert_eq!(out.chop, chop, "{at}: chop flag of {mv:?} by {seat}");
        if out.round_won_by.is_some() || t.is_over() {
            if let Some((a, b, v)) = self.chain.take() {
                self.chops[b as usize] -= v;
                self.chops[a as usize] += v;
            }
            self.trick = None;
        }
        assert_eq!(t.chain, self.chain, "{at}: chain after {mv:?} by {seat}");
        out
    }

    fn finish(&self, t: &Table, at: &str) {
        assert!(t.is_over(), "{at}");
        assert_eq!(t.chops, self.chops, "{at}");
        assert_eq!(t.breakdown().unwrap().chops, self.chops, "{at}");
        assert!(t.settlement().unwrap().is_balanced(), "{at}");
    }
}

fn play_script(hands: [&str; SEATS], seated: [bool; SEATS], moves: &[(u8, &str)], oracle: &mut ChopOracle, at: &str) -> Table {
    let mut t = Table::new_seated(hands.map(|h| CardSet::parse(h).unwrap()), seated, Some(0), Rules::BARE);
    for &(seat, cards) in moves {
        let mv = if cards.is_empty() { Move::Pass } else { Move::Play(set(cards)) };
        oracle.step(&mut t, seat, mv, at);
    }
    t
}

#[test]
fn chops_and_chains_match_an_independent_replay() {
    let all = [true; SEATS];
    let scripts: [Script; 7] = [
        (
            "TL-R-04",
            ["2h 3d", "4s 4h 5d 5c 6s 6h Jd", "9s 9h 9d 9c 7c", "10s 10h Js Jh Qs Qh Ks Kh 3c"],
            all,
            &[(0, "2h"), (1, "4s 4h 5d 5c 6s 6h"), (2, "9s 9h 9d 9c"), (3, "10s 10h Js Jh Qs Qh Ks Kh"), (0, ""), (1, ""), (2, "")],
        ),
        (
            "TL-R-05",
            ["2h 3s 3h 4s 4h 5s 5h 6s 6h Kd", "9s 9h 9d 9c 7c", "Js", "Qs"],
            all,
            &[(0, "2h"), (1, "9s 9h 9d 9c"), (2, ""), (3, ""), (0, "3s 3h 4s 4h 5s 5h 6s 6h"), (1, "")],
        ),
        (
            "TL-R-06",
            ["2h", "5s 6s", "7s 8s", "4s 4h 5d 5c 6d 6h 9c"],
            all,
            &[(0, "2h"), (1, ""), (2, ""), (3, "4s 4h 5d 5c 6d 6h"), (3, "9c"), (1, ""), (2, ""), (1, "5s"), (2, "8s"), (1, ""), (2, "7s")],
        ),
        (
            "TL-R-07",
            ["2s 3c", "2h 4c", "5s 5h 6d 6c 7s 7h 8c", "9s"],
            all,
            &[(0, "2s"), (1, "2h"), (2, "5s 5h 6d 6c 7s 7h"), (3, ""), (0, ""), (1, "")],
        ),
        (
            "TL-S-17a",
            ["2c 2d 6s", "9s 9h 9d 9c 7s", "3s 3h 4s 4h 5s 5h 6d 6h Jd", "Qs"],
            all,
            &[(0, "2c 2d"), (1, "9s 9h 9d 9c"), (2, "3s 3h 4s 4h 5s 5h 6d 6h"), (3, ""), (0, ""), (1, "")],
        ),
        (
            "TL-S-04",
            ["3s", "4s", "9s 9h 9d 9c 5c", "2h 6d 7d"],
            all,
            &[(0, "3s"), (1, "4s"), (2, "5c"), (3, "6d"), (2, ""), (3, "2h"), (2, "9s 9h 9d 9c")],
        ),
        ("TL-S-04 two seats", ["2h 5d", "9s 9h 9d 9c", "", ""], [true, true, false, false], &[(0, "2h"), (1, "9s 9h 9d 9c")]),
    ];
    let mut scripted_long = 0;
    for (name, hands, seated, moves) in scripts {
        let mut oracle = ChopOracle::default();
        let t = play_script(hands, seated, moves, &mut oracle, name);
        scripted_long += oracle.long_chains;
        if t.is_over() {
            oracle.finish(&t, name);
        } else {
            assert_eq!(t.chops, oracle.chops, "{name}");
        }
    }
    assert!(scripted_long >= 3, "scripted multi-link chains: {scripted_long}");

    let masks = [[true; SEATS], [true; SEATS], [true, true, true, false], [true, false, true, false]];
    let (mut chop_moves, mut long_chains) = (0, 0);
    for seed in 0..2000u64 {
        let seated = masks[seed as usize % 4];
        let rules = Rules { instant_wins: false, ..Rules::BARE };
        let starter = if seed % 3 == 0 { None } else { Some((seed % 4) as u8) };
        let mut t = Table::deal_seated(seed, starter, seated, rules);
        let mut rng = Rng::new(seed ^ 0xC4A1);
        let mut oracle = ChopOracle::default();
        let at = format!("seed {seed}");
        let mut n = 0;
        while !t.is_over() {
            let seat = t.turn;
            let offered = t.legal_moves(seat);
            let chop = offered.iter().copied().find(|&m| oracle.would_chop(m));
            let mv = match chop {
                Some(m) if rng.chance(0.8) => m,
                _ if rng.chance(0.6) => bot::choose(&t, seat, Level::ALL[rng.below(2)], &mut rng),
                _ => offered[rng.below(offered.len())],
            };
            oracle.step(&mut t, seat, mv, &at);
            n += 1;
            assert!(n < 400, "{at}: the hand does not end");
        }
        oracle.finish(&t, &at);
        chop_moves += oracle.chop_moves;
        long_chains += oracle.long_chains;
    }
    assert!(chop_moves >= 123 && long_chains >= 6, "chops {chop_moves}, chains of two or more links {long_chains}");
}

#[test]
fn turns_and_rounds_follow_an_independent_oracle() {
    let masks = [[true; SEATS], [true, true, true, false], [true, false, true, true], [false, true, false, true]];
    for seed in 0..1500u64 {
        let rules = Rules { instant_wins: false, cong: seed % 2 == 0, spade_three: true, ..Rules::BARE };
        let seated = masks[seed as usize % 4];
        let starter = if seed % 3 == 0 { None } else { Some((seed % 4) as u8) };
        let mut t = Table::deal_seated(seed, starter, seated, rules);
        let mut rng = Rng::new(seed ^ 0x70A5);
        let mut n = 0;
        while !t.is_over() {
            let seat = t.turn;
            let before = t.clone();
            let offered = t.legal_moves(seat);
            let mv = if rng.chance(0.3) { offered[rng.below(offered.len())] } else { bot::choose(&t, seat, Level::ALL[rng.below(2)], &mut rng) };
            let out = t.apply(seat, mv).unwrap();
            let at = format!("seed {seed} move {n}: {mv:?} by {seat}");
            match mv {
                Move::Play(p) => {
                    let emptied = before.hands[seat as usize].minus(p).is_empty();
                    assert_eq!(out.finished.is_some(), emptied, "{at}");
                    if emptied {
                        assert_eq!(out.finished, Some(before.finish.len() as u8 + 1), "{at}");
                        assert_eq!(out.finished, t.place(seat), "{at}");
                    }
                    if out.finished == Some(1) {
                        assert_eq!(t.spade_out, p.contains(Card(0)), "{at}");
                        if rules.cong {
                            for o in (0..SEATS as u8).filter(|&o| o != seat && seated[o as usize]) {
                                let played = before.history.iter().any(|&(s, m)| s == o && matches!(m, Move::Play(_)));
                                assert_eq!(t.cong[o as usize], !played, "{at}: cóng of {o}");
                                if t.cong[o as usize] {
                                    assert!(t.is_out(o), "{at}");
                                }
                            }
                        }
                    }
                }
                Move::Pass => assert_eq!(out.finished, None, "{at}"),
            }
            assert_eq!(out.hand_over, t.is_over(), "{at}");
            if !t.is_over() {
                let by = match mv {
                    Move::Play(_) => seat,
                    Move::Pass => before.trick.unwrap().by,
                };
                let mut passed = before.passed;
                if mv == Move::Pass {
                    passed[seat as usize] = true;
                }
                let next = (1..SEATS as u8).map(|k| (seat + k) % 4).find(|&s| !t.is_out(s) && !passed[s as usize]);
                match next.filter(|&s| s != by) {
                    None => {
                        assert_eq!(out.round_won_by, Some(by), "{at}");
                        assert_eq!(t.trick, None, "{at}");
                        assert_eq!(t.passed, [false; SEATS], "{at}");
                        let lead = if t.is_out(by) { (1..SEATS as u8).map(|k| (by + k) % 4).find(|&s| !t.is_out(s)).unwrap() } else { by };
                        assert_eq!(t.turn, lead, "{at}");
                    }
                    Some(next) => {
                        assert_eq!(out.round_won_by, None, "{at}");
                        assert_eq!(t.turn, next, "{at}");
                        assert_eq!(t.trick.unwrap().by, by, "{at}");
                        assert_eq!(t.passed, passed, "{at}");
                    }
                }
            }
            n += 1;
            assert!(n < 400, "seed {seed}: the hand does not end");
        }
    }
}

fn spade_factor(r: Rules, spade_out: bool) -> i32 {
    if r.spade_three && spade_out {
        2
    } else {
        1
    }
}

fn twos_value(hand: CardSet) -> i32 {
    hand.iter().filter(|&c| is_two(c)).map(|c| if is_red(c) { 2 } else { 1 }).sum()
}

#[test]
fn options_that_only_pay_change_only_the_pay() {
    let masks = [[true; SEATS], [true; SEATS], [true, true, true, false], [true, false, true, false]];
    for seed in 0..800u64 {
        let bits = (seed * 37 % 96) as u32;
        let base = Rules { instant_wins: seed % 5 != 0, play_on: false, ..Rules::default() }.with_bits(bits).unwrap();
        let seated = masks[seed as usize % 4];
        let starter = if seed % 3 == 0 { None } else { Some((seed % 4) as u8) };
        let mut t = Table::deal_seated(seed, starter, seated, base);
        let mut rng = Rng::new(seed ^ 0x5EED);
        while !t.is_over() {
            let m = bot::choose(&t, t.turn, Level::ALL[rng.below(2)], &mut rng);
            t.apply(t.turn, m).unwrap();
        }
        let a = t.breakdown().unwrap();
        let w = t.finish[0];
        let variants = [
            Rules { spade_three: !base.spade_three, ..base },
            Rules { leftover_bombs: !base.leftover_bombs, ..base },
            Rules { payout: Payout::ByPlace, ..base },
            Rules { payout: Payout::WinnerTakesAll, ..base },
            Rules { payout: Payout::ByCards, ..base },
        ];
        for (i, v) in variants.into_iter().enumerate() {
            let at = format!("seed {seed} bits {bits} variant {i}");
            let mut u = Table::deal_seated(seed, starter, seated, v);
            for &(s, m) in &t.history {
                u.apply(s, m).expect("legality must not depend on the option");
            }
            assert!(u.is_over(), "{at}");
            assert_eq!((&u.finish, u.cong, u.stuck, u.chops, u.spade_out, u.instant), (&t.finish, t.cong, t.stuck, t.chops, t.spade_out, t.instant), "{at}");
            assert!(u.settlement().unwrap().is_balanced(), "{at}");
            let b = u.breakdown().unwrap();
            if let Some((iw, _)) = u.instant {
                for r in [(&a, base), (&b, v)] {
                    let each = if r.1.payout == Payout::ByCards { 13 } else { 2 };
                    for o in (0..SEATS).filter(|&o| o != iw as usize) {
                        assert_eq!(r.0.places[o], if seated[o] { -each } else { 0 }, "{at}");
                    }
                    assert_eq!((r.0.leftovers, r.0.chops, r.0.doubled), ([0; SEATS], [0; SEATS], false), "{at}");
                }
                continue;
            }
            let (xb, xv) = (spade_factor(base, t.spade_out), spade_factor(v, t.spade_out));
            if i == 0 {
                for s in 0..SEATS {
                    assert_eq!(a.leftovers[s] * xv, b.leftovers[s] * xb, "{at}: left-overs of {s}");
                }
                assert_eq!(a.places[w as usize] * xv, b.places[w as usize] * xb, "{at}");
                if base.payout != Payout::ByPlace {
                    for s in 0..SEATS {
                        assert_eq!(a.places[s] * xv, b.places[s] * xb, "{at}: places of {s}");
                    }
                } else if t.finish.len() == 4 && !t.cong[t.finish[2] as usize] {
                    assert_eq!(a.places[t.finish[1] as usize], b.places[t.finish[1] as usize], "{at}");
                }
            } else if i == 1 {
                assert_eq!(a.places, b.places, "{at}");
                let (on, off) = if base.leftover_bombs { (&a, &b) } else { (&b, &a) };
                let last = *t.finish.last().unwrap();
                for s in (0..SEATS).filter(|&s| s != w as usize) {
                    assert!(on.leftovers[s] <= off.leftovers[s] && off.leftovers[s] <= 0, "{at}: seat {s}");
                    let pays = s == last as usize || t.cong[s];
                    let expect = if pays { -xb * twos_value(t.hands[s]) } else { 0 };
                    assert_eq!(off.leftovers[s], expect, "{at}: bombs off, seat {s}");
                }
            } else {
                assert_eq!((a.chops, a.leftovers), (b.chops, b.leftovers), "{at}");
                for &o in &t.finish[1..] {
                    let k = if t.cong[o as usize] { 2 } else { 1 };
                    match v.payout {
                        Payout::WinnerTakesAll => assert_eq!(b.places[o as usize], -2 * k * xv, "{at}: seat {o}"),
                        Payout::ByCards => assert_eq!(b.places[o as usize], -(u.hands[o as usize].len() as i32) * k * xv, "{at}: seat {o}"),
                        Payout::ByPlace => {}
                    }
                }
            }
        }
    }
}

#[test]
fn short_hands_under_every_option_balance() {
    let masks = [[true; SEATS], [true, true, true, false], [false, true, false, true], [true, false, true, true]];
    let (mut congs, mut stucks, mut doubled) = (0, 0, 0);
    for i in 0..20000u64 {
        let mut rng = Rng::new(i);
        let deck = shuffled_deck(&mut rng);
        let k = 2 + rng.below(4);
        let seated = masks[rng.below(4)];
        let hands: [CardSet; SEATS] = core::array::from_fn(|s| if seated[s] { CardSet::of(&deck[s * k..(s + 1) * k]) } else { CardSet::EMPTY });
        let rules = Rules::BARE.with_bits(rng.below(96) as u32).unwrap();
        let starter = if rng.chance(0.4) { None } else { Some(rng.below(4) as u8) };
        let mut t = Table::new_seated(hands, seated, starter, rules);
        let mut n = 0;
        while !t.is_over() {
            let seat = t.turn;
            let mv = if rng.chance(0.5) {
                let offered = t.legal_moves(seat);
                offered[rng.below(offered.len())]
            } else {
                bot::choose(&t, seat, Level::Normal, &mut rng)
            };
            t.apply(seat, mv).unwrap();
            n += 1;
            assert!(n < 200, "hand {i}: the hand does not end");
        }
        let at = format!("hand {i} rules {rules:?}");
        let b = t.breakdown().unwrap();
        let w = t.finish[0] as usize;
        let second = t.finish.get(1).map(|&s| s as usize);
        for s in 0..SEATS {
            if t.stuck[s] {
                stucks += 1;
                assert!(t.hands[s].len() == 1 && t.hands[s].iter().all(is_two), "{at}: stuck seat {s}");
            }
            if t.cong[s] {
                congs += 1;
                assert!(!t.history.iter().any(|&(o, m)| o as usize == s && matches!(m, Move::Play(_))), "{at}: cóng seat {s} played");
                assert_eq!(t.hands[s], hands[s], "{at}: cóng seat {s}");
            }
            if s != w && Some(s) != second {
                assert!(b.places[s] <= 0, "{at}: places of {s}");
            }
            if s != w {
                assert!(b.leftovers[s] <= 0, "{at}: left-overs of {s}");
            }
        }
        let rank_of = |s: u8| t.place(s).unwrap();
        for s in (0..SEATS as u8).filter(|&s| t.stuck[s as usize]) {
            for c in (0..SEATS as u8).filter(|&c| t.cong[c as usize]) {
                assert!(rank_of(s) < rank_of(c), "{at}: stuck {s} below cóng {c}");
            }
        }
        assert_eq!(b.doubled, rules.spade_three && t.spade_out, "{at}");
        if b.doubled {
            doubled += 1;
        }
        let pay = t.settlement().unwrap();
        assert!(pay.is_balanced(), "{at}");
        assert_eq!(pay.units, oracle_settlement(&t), "{at}: {b:?}");
    }
    assert!(congs >= 2359 && stucks >= 201 && doubled >= 56, "cóng {congs}, stuck {stucks}, doubled {doubled}");
}

#[test]
fn settlement_does_not_depend_on_seat_numbers() {
    let masks = [[true; SEATS], [true, true, true, false], [false, true, false, true], [true, false, true, true]];
    for seed in 0..600u64 {
        let bits = (seed * 29 % 96) as u32;
        let rules = Rules { instant_wins: seed % 4 != 0, play_on: false, ..Rules::default() }.with_bits(bits).unwrap();
        let seated = masks[seed as usize % 4];
        let starter = if seed % 3 == 0 { None } else { Some((seed % 4) as u8) };
        let mut t = Table::deal_seated(seed, starter, seated, rules);
        let dealt = t.hands;
        let mut rng = Rng::new(seed ^ 0x707);
        while !t.is_over() {
            let m = bot::choose(&t, t.turn, Level::Normal, &mut rng);
            t.apply(t.turn, m).unwrap();
        }
        let units = t.settlement().unwrap().units;
        for k in 1..4u8 {
            let at = format!("seed {seed} turned by {k}");
            let rot = |s: u8| (s + k) % 4;
            let mut hands_k = [CardSet::EMPTY; SEATS];
            let mut seated_k = [false; SEATS];
            for s in 0..SEATS as u8 {
                hands_k[rot(s) as usize] = dealt[s as usize];
                seated_k[rot(s) as usize] = seated[s as usize];
            }
            let mut u = Table::new_seated(hands_k, seated_k, starter.map(rot), rules);
            for &(s, m) in &t.history {
                u.apply(rot(s), m).unwrap_or_else(|r| panic!("{at}: {m:?} by {s} refused: {r:?}"));
            }
            assert!(u.is_over(), "{at}");
            assert_eq!(u.finish, t.finish.iter().map(|&s| rot(s)).collect::<Vec<_>>(), "{at}");
            assert_eq!(u.instant, t.instant.map(|(s, w)| (rot(s), w)), "{at}");
            assert_eq!(u.spade_out, t.spade_out, "{at}");
            let units_k = u.settlement().unwrap().units;
            for s in 0..SEATS as u8 {
                let (i, j) = (s as usize, rot(s) as usize);
                assert_eq!((u.cong[j], u.stuck[j], u.chops[j], units_k[j]), (t.cong[i], t.stuck[i], t.chops[i], units[i]), "{at}: seat {s}");
            }
        }
    }
}

#[test]
fn hints_and_auto_finish_do_not_depend_on_hidden_hands() {
    let mut compared = 0;
    for seed in 0..300u64 {
        let mut t = Table::deal(seed, Rules::PRACTICE);
        let mut rng = Rng::new(seed ^ 0xC0FFEE);
        while !t.is_over() {
            if t.turn == 0 {
                let mut s = t.clone();
                let mut pool = t.unseen(0).iter();
                for o in (1..SEATS as u8).filter(|o| !t.finish.contains(o)) {
                    s.hands[o as usize] = (0..t.cards_left(o)).fold(CardSet::EMPTY, |h, _| h.with(pool.next().unwrap()));
                }
                assert_eq!(pool.next(), None, "seed {seed}");
                let seed_now = t.plays as u64;
                assert_eq!(
                    bot::choose(&t, 0, Level::Normal, &mut Rng::new(seed_now)),
                    bot::choose(&s, 0, Level::Normal, &mut Rng::new(seed_now)),
                    "seed {seed}"
                );
                for c in t.hands[0] {
                    assert_eq!(t.completions(0, c), s.completions(0, c), "seed {seed}");
                }
                assert_eq!(t.auto_finish(0), s.auto_finish(0), "seed {seed}");
                compared += 1;
            }
            let offered = t.legal_moves(t.turn);
            t.apply(t.turn, offered[rng.below(offered.len())]).unwrap();
        }
    }
    assert!(compared > 1000, "{compared}");
}
