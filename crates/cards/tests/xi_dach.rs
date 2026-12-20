use cards::card::FULL_DECK;
use cards::xi_dach::{
    dealer_hits, hand_seed, kind, replay, settle, value, Kind, Move, Refusal, Settled, Table, Tally, Value, Verdict, DEALER_STANDS, HANDS, HAND_SCORE, MAX_CARDS,
    MAX_SCORE, MIN_STAND, PROFIT_CAP, STAKE, START_CHIPS,
};
use cards::{Card, CardSet, Game, Rank, Rng};
use std::collections::BTreeSet;

fn hand(s: &str) -> Vec<Card> {
    s.split_whitespace().map(|w| Card::parse(w).unwrap()).collect()
}

fn moves(bytes: &[u8]) -> Vec<Move> {
    bytes.iter().map(|&b| Move::from_byte(b).unwrap()).collect()
}

fn points(cards: &[Card]) -> u32 {
    cards.iter().map(|c| u32::from(c.rank().face().min(10))).sum()
}

fn best(cards: &[Card]) -> u32 {
    let ace_counts: &[u32] = match cards.len() {
        2 => &[1, 10, 11],
        3 => &[1, 10],
        _ => &[1],
    };
    let aces = cards.iter().filter(|c| c.rank() == Rank::ACE).count() as u32;
    let rest = points(cards) - aces;
    let mut totals = vec![rest];
    for _ in 0..aces {
        totals = totals.iter().flat_map(|t| ace_counts.iter().map(move |a| t + a)).collect();
    }
    totals.iter().copied().filter(|&t| t <= 21).max().unwrap_or_else(|| *totals.iter().min().unwrap())
}

fn order(cards: &[Card]) -> u32 {
    let aces = cards.iter().filter(|c| c.rank() == Rank::ACE).count();
    let tens = cards.iter().filter(|c| c.rank().face() >= 10).count();
    match (cards.len(), aces, tens) {
        (2, 2, _) => 300,
        (2, 1, 1) => 200,
        _ if best(cards) > 21 => 0,
        (5, ..) => 121 - best(cards),
        _ => best(cards),
    }
}

fn pays(order: u32) -> i32 {
    match order {
        300 => 3,
        100..=200 => 2,
        _ => 1,
    }
}

fn random_hand(rng: &mut Rng, len: usize) -> Vec<Card> {
    let mut deck: Vec<Card> = (0..52).map(Card).collect();
    rng.shuffle(&mut deck);
    deck.truncate(len);
    deck
}

fn every_card_once(t: &Table) {
    let all: Vec<Card> = t.player().iter().chain(t.dealer()).chain(t.shoe()).copied().collect();
    assert_eq!(all.len(), 52);
    assert_eq!(CardSet::of(&all), FULL_DECK);
}

fn stand_from(t: &Table, at: u32) -> Move {
    if t.settled().is_some() {
        Move::Next
    } else if best(t.player()) < at {
        Move::Hit
    } else {
        Move::Stand
    }
}

fn played(seed: u64, at: u32) -> Table {
    let mut t = Table::deal(seed);
    while !t.is_over() {
        let mv = stand_from(&t, at);
        t.apply(0, mv).unwrap();
    }
    t
}

#[test]
fn xi_dach_aces_count_11_or_10_in_two_cards_10_or_1_in_three_and_1_in_more() {
    let cases = [
        ("As 9h", 20, true),
        ("As 5h", 16, true),
        ("Ks Qh", 20, false),
        ("As 5h 5d", 20, true),
        ("As 5h 6d", 21, true),
        ("As 6h 6d", 13, false),
        ("As Ah 9d", 20, true),
        ("As Ah Ad", 21, true),
        ("As Ah 10d", 21, true),
        ("As 2h 3d 4c", 10, false),
        ("As Ah 2d 3c 4s", 11, false),
        ("Ks Qh 5d", 25, false),
        ("As Ks Qh", 21, false),
        ("2s 3h", 5, false),
    ];
    for (s, points, soft) in cases {
        assert_eq!(value(&hand(s)), Value { points, soft }, "{s}");
    }
    let mut rng = Rng::new(1);
    for round in 0..20000 {
        let cards = random_hand(&mut rng, 1 + round % 6);
        let v = value(&cards);
        assert_eq!(u32::from(v.points), best(&cards), "{cards:?}");
        assert_eq!(v.soft, u32::from(v.points) != points(&cards), "{cards:?}");
    }
}

#[test]
fn xi_dach_special_hands_rank_xi_bang_xi_dach_ngu_linh_then_points_then_quac() {
    let ladder = [
        ("Ah Ad", Kind::XiBang),
        ("As Kh", Kind::XiDach),
        ("10s Ah", Kind::XiDach),
        ("2s 2h 2d 2c As", Kind::NguLinh(9)),
        ("2s 3h 4d 5c 6s", Kind::NguLinh(20)),
        ("Ks 3h 2d 2c 4s", Kind::NguLinh(21)),
        ("7s 7h 7d", Kind::Points(21)),
        ("As Ks Qh", Kind::Points(21)),
        ("As 9h", Kind::Points(20)),
        ("Ks 6h", Kind::Points(16)),
        ("2s 3h", Kind::Points(5)),
        ("Ks Qh 2d", Kind::Quac),
        ("Ks 9h 2d 3c 4s", Kind::Quac),
    ];
    for (s, k) in ladder {
        assert_eq!(kind(&hand(s)), k, "{s}");
    }
    for pair in ladder.windows(2) {
        assert!(kind(&hand(pair[0].0)) >= kind(&hand(pair[1].0)), "{pair:?}");
    }
    let wins = [("Ah Ad", "As Kh", 3), ("As Kh", "2s 3h 4d 5c 6s", 2), ("2s 3h 4d 5c 6s", "7s 7h 7d", 2), ("7s 7h 7d", "As 9h", 1), ("Kd 6h", "Ks Qh 2d", 1), ("2s 2h 2d 2c As", "Ac Ks Qh", 2), ("As Ah 2d 2c 3s", "2s 3h 4d 5c 6s", 2), ("2h 3d 4c 5s 5h", "Ks 3c 2s 3s 3d", 2)];
    for (better, worse, units) in wins {
        let (b, w) = (kind(&hand(better)), kind(&hand(worse)));
        assert_eq!(settle(&hand(better), &hand(worse)), Settled { player: b, dealer: w, verdict: Verdict::Won, units }, "{better} v {worse}");
        assert_eq!(settle(&hand(worse), &hand(better)), Settled { player: w, dealer: b, verdict: Verdict::Lost, units: -units }, "{worse} v {better}");
    }
    let mut rng = Rng::new(2);
    for round in 0..20000 {
        let deck = random_hand(&mut rng, 10);
        let (p, d) = (&deck[..2 + round % 4], &deck[5..7 + (round / 4) % 4]);
        let (op, od) = (order(p), order(d));
        let s = settle(p, d);
        let want = if op > od { pays(op) } else if op < od { -pays(od) } else { 0 };
        assert_eq!(s.units, want, "{p:?} v {d:?}");
        assert_eq!(s.verdict, [Verdict::Lost, Verdict::Tie, Verdict::Won][(want.signum() + 1) as usize]);
    }
}

#[test]
fn xi_dach_equal_hands_tie_and_two_hands_over_21_tie() {
    let ties = [
        ("Ks 8h", "9s 9h"),
        ("Ks Qh 5d", "9s 9h 9d"),
        ("Ah Ad", "As Ac"),
        ("As Kh", "Jd Ac"),
        ("2s 3h 4d 5c 6s", "2h 3d 4c 5s 6h"),
        ("As Ks Qh", "7s 7h 7d"),
    ];
    for (a, b) in ties {
        let s = settle(&hand(a), &hand(b));
        assert_eq!((s.verdict, s.units), (Verdict::Tie, 0), "{a} v {b}");
    }
}

#[test]
fn xi_dach_dealer_draws_under_17_and_never_stands_under_16() {
    let mut rng = Rng::new(3);
    for round in 0..20000 {
        let cards = random_hand(&mut rng, 2 + round % 4);
        let open = cards.len() < MAX_CARDS && best(&cards) <= 21 && order(&cards) < 200;
        assert_eq!(dealer_hits(&cards), open && best(&cards) < u32::from(DEALER_STANDS), "{cards:?}");
        if open && best(&cards) < u32::from(MIN_STAND) {
            assert!(dealer_hits(&cards), "{cards:?}");
        }
    }
    let mut seen = [0u32; 4];
    for seed in 0..3000 {
        let mut t = Table::deal(seed);
        while !t.is_over() {
            let mv = stand_from(&t, 16);
            let before = t.clone();
            t.apply(0, mv).unwrap();
            let Some(s) = t.settled().filter(|_| before.settled().is_none() && mv != Move::Next) else { continue };
            let dealt = &t.dealer()[..2];
            assert_eq!(dealt, before.dealer(), "the dealer's first two cards stay");
            let mut drawn = dealt.to_vec();
            for &card in &t.dealer()[2..] {
                assert!(dealer_hits(&drawn), "seed {seed}: drew on {drawn:?}");
                drawn.push(card);
            }
            assert!(!dealer_hits(t.dealer()), "seed {seed}: stood on {:?}", t.dealer());
            assert_eq!(s, settle(t.player(), t.dealer()));
            seen[match s.dealer {
                Kind::Quac => 0,
                Kind::NguLinh(_) => 1,
                Kind::Points(p) if p >= DEALER_STANDS => 2,
                k => panic!("seed {seed}: the dealer stood on {k:?}"),
            }] += 1;
            if t.dealer().len() > 2 {
                seen[3] += 1;
            }
        }
    }
    assert!(seen.iter().all(|&n| n > 0), "{seen:?}");
}

#[test]
fn xi_dach_a_natural_settles_the_hand_at_the_deal() {
    let mut found = [false; 3];
    for seed in 0..3000 {
        let t = Table::deal(seed);
        let (p, d) = (kind(t.player()), kind(t.dealer()));
        let natural = p >= Kind::XiDach || d >= Kind::XiDach;
        assert_eq!(t.settled().is_some(), natural, "seed {seed}");
        if natural {
            assert_eq!(t.player().len() + t.dealer().len(), 4);
            assert_eq!(t.settled(), Some(settle(t.player(), t.dealer())));
            assert_eq!(t.legal_moves(0), [Move::Next]);
            for mv in [Move::Hit, Move::Stand] {
                assert_eq!(t.check(0, mv), Err(Refusal::Settled));
            }
            found[t.settled().unwrap().verdict as usize] = true;
        }
    }
    assert_eq!(found, [true; 3], "a natural won, tied and lost");
}

#[test]
fn xi_dach_refused_moves_say_why_and_change_nothing() {
    let seed = (0..).find(|&s| best(Table::deal(s).player()) < 16 && Table::deal(s).settled().is_none()).unwrap();
    let mut t = Table::deal(seed);
    let fresh = t.clone();
    for (seat, mv, why) in [(0, Move::Stand, Refusal::TooLow), (0, Move::Next, Refusal::InPlay), (1, Move::Hit, Refusal::NoSuchMove), (7, Move::Next, Refusal::NoSuchMove)] {
        assert_eq!(t.apply(seat, mv), Err(why), "{mv:?}");
        assert_eq!(t, fresh);
        assert_eq!(t.hash(), fresh.hash());
    }
    assert_eq!(t.legal_moves(0), [Move::Hit]);
    assert!(t.legal_moves(1).is_empty() && !t.may_act(1) && t.may_act(0));
    assert_eq!((t.seats(), t.settlement(), t.hand(0), t.hand(1)), (1, None, CardSet::of(t.player()), CardSet::EMPTY));
    let valid: Vec<Move> = (0..=255).filter_map(Move::from_byte).collect();
    assert_eq!(valid, [Move::Hit, Move::Next, Move::Stand]);
    assert_eq!(Move::ALL.map(Move::byte), *b"hsn");
    for bad in [0u8, b'H', b'x', 255] {
        assert_eq!(replay(seed, &[bad]), Err(Refusal::NoSuchMove));
    }
    assert_eq!(replay(seed, b"s"), Err(Refusal::TooLow));
    assert_eq!(replay(seed, b"n"), Err(Refusal::InPlay));
    assert_eq!(replay(seed, b""), Ok(Tally { won: false, score: 0 }));
    let t = played(seed, 17);
    let over = t.clone();
    for mv in Move::ALL {
        assert_eq!(t.check(0, mv), Err(Refusal::Over));
    }
    let mut t = t;
    assert_eq!(t.apply(0, Move::Next), Err(Refusal::Over));
    assert_eq!(t, over);
    assert_eq!(replay(seed, &[&over.bytes()[..], b"n"].concat()), Err(Refusal::Over));
}

#[test]
fn xi_dach_random_play_keeps_52_cards_follows_the_rules_and_replays() {
    let mut accepted = [0u32; 3];
    let mut refused = BTreeSet::new();
    let mut most_moves = 0;
    for seed in 0..2000 {
        let mut rng = Rng::new(seed);
        let mut t = Table::deal(seed);
        let (mut chips, mut wins, mut hands) = (START_CHIPS, 0, 1);
        if let Some(s) = t.settled() {
            chips = pay(chips, s.units);
            wins += u32::from(s.verdict == Verdict::Won);
        }
        loop {
            every_card_once(&t);
            assert_eq!((t.chips(), t.wins(), t.hand_no()), (chips, wins, hands), "seed {seed}");
            let over = t.settled().is_some() && (hands == HANDS || chips < STAKE);
            assert_eq!(t.is_over(), over);
            let before = t.clone();
            let mut legal = Vec::new();
            for mv in Move::ALL {
                let result = t.apply(0, mv);
                assert_eq!(before.check(0, mv), result.map(|_| ()), "{mv:?}");
                match result {
                    Ok(settled) => {
                        assert_eq!(settled, t.settled());
                        assert_eq!(t.bytes(), [&before.bytes()[..], &[mv.byte()]].concat());
                        legal.push(mv);
                        t = before.clone();
                    }
                    Err(why) => {
                        refused.insert(format!("{mv:?} {why:?}"));
                        assert_eq!(t, before);
                        assert_eq!(t.hash(), before.hash());
                    }
                }
            }
            assert_eq!(t.legal_moves(0), legal);
            let want: Vec<Move> = if over {
                vec![]
            } else if t.settled().is_some() {
                vec![Move::Next]
            } else if best(t.player()) < 16 {
                vec![Move::Hit]
            } else {
                vec![Move::Hit, Move::Stand]
            };
            assert_eq!(legal, want, "seed {seed}");
            let Some(&mv) = legal.get(rng.below(legal.len().max(1))) else { break };
            accepted[mv as usize] += 1;
            let cards = t.player().len();
            let settled = t.apply(0, mv).unwrap();
            match mv {
                Move::Hit => {
                    assert_eq!(t.player().len(), cards + 1);
                    assert_eq!(settled.is_some(), best(t.player()) > 21 || t.player().len() == MAX_CARDS);
                }
                Move::Stand => assert!(settled.is_some()),
                Move::Next => {
                    hands += 1;
                    assert_eq!((t.player().len(), t.dealer().len()), (2, 2));
                }
            }
            if let (Some(s), true) = (settled, before.settled().is_none() || mv == Move::Next) {
                assert_eq!(s, settle(t.player(), t.dealer()));
                chips = pay(chips, s.units);
                wins += u32::from(s.verdict == Verdict::Won);
            }
        }
        assert!(t.player().len() <= MAX_CARDS && t.dealer().len() <= MAX_CARDS);
        let tally = t.tally();
        let profit = if t.is_over() { chips.saturating_sub(START_CHIPS).min(PROFIT_CAP) } else { 0 };
        assert_eq!(tally, Tally { won: chips > START_CHIPS, score: wins * HAND_SCORE + profit });
        assert!(tally.score <= MAX_SCORE);
        assert_eq!(replay(seed, &t.bytes()), Ok(tally));
        assert_eq!(Table::play(seed, &moves(&t.bytes())).as_ref(), Ok(&t));
        most_moves = most_moves.max(t.bytes().len());
    }
    assert!(accepted.iter().all(|&n| n > 1000), "{accepted:?}");
    for want in ["Hit Settled", "Stand Settled", "Stand TooLow", "Next InPlay", "Hit Over", "Stand Over", "Next Over"] {
        assert!(refused.contains(want), "{want} never came up: {refused:?}");
    }
    assert!(most_moves < HANDS as usize * 4, "{most_moves}: a run takes at most 39 moves");
}

fn pay(chips: u32, units: i32) -> u32 {
    let amount = STAKE * units.unsigned_abs();
    if units > 0 {
        chips + amount
    } else {
        chips.saturating_sub(amount)
    }
}

#[test]
fn xi_dach_replay_equals_step_by_step_play() {
    for seed in 0..300 {
        for at in [16, 17, 19, 21] {
            let t = played(seed, at);
            let bytes = t.bytes();
            let mut step = Table::deal(seed);
            for (n, &b) in bytes.iter().enumerate() {
                assert_eq!(replay(seed, &bytes[..n]), Ok(step.tally()));
                step.apply(0, Move::from_byte(b).unwrap()).unwrap();
            }
            assert_eq!(step, t);
            assert_eq!(replay(seed, &bytes), Ok(t.tally()));
        }
    }
}

#[test]
fn xi_dach_a_run_scores_its_wins_then_its_profit_up_to_the_cap_at_the_end() {
    assert_eq!(MAX_SCORE, HANDS * HAND_SCORE + PROFIT_CAP);
    let (mut capped, mut broke, mut lost) = (None, None, None);
    for seed in 0..5000 {
        let t = played(seed, 17);
        let tally = t.tally();
        assert!(t.is_over() && tally.score <= MAX_SCORE);
        let profit = t.chips().saturating_sub(START_CHIPS);
        assert_eq!(tally, Tally { won: profit > 0, score: t.wins() * HAND_SCORE + profit.min(PROFIT_CAP) });
        if profit > PROFIT_CAP {
            capped.get_or_insert(seed);
        }
        if t.hand_no() < HANDS {
            assert!(t.chips() < STAKE && !tally.won, "seed {seed}");
            broke.get_or_insert(seed);
        } else if profit == 0 && t.wins() > 0 {
            lost.get_or_insert(seed);
        }
    }
    let capped = played(capped.expect("a run past the cap"), 17);
    assert_eq!(capped.tally().score, capped.wins() * HAND_SCORE + PROFIT_CAP);
    let bytes = capped.bytes();
    let (&last, earlier) = bytes.split_last().unwrap();
    let mut mid = Table::play(capped.seed(), &moves(earlier)).unwrap();
    assert!(!mid.is_over());
    assert_eq!(mid.tally(), Tally { won: false, score: mid.wins() * HAND_SCORE });
    mid.apply(0, Move::from_byte(last).unwrap()).unwrap();
    assert_eq!(mid, capped);
    assert!(broke.is_some(), "no run ran out of chips");
    let lost = played(lost.expect("a lost run that won hands"), 17);
    assert_eq!(lost.tally(), Tally { won: false, score: lost.wins() * HAND_SCORE });
}

#[test]
fn xi_dach_hands_and_runs_deal_different_cards_and_hash_differently() {
    let mut hashes = BTreeSet::new();
    let mut decks = BTreeSet::new();
    for seed in 0..1000 {
        let t = Table::deal(seed);
        every_card_once(&t);
        assert_eq!((t.hand_no(), t.player().len(), t.dealer().len(), t.shoe().len()), (1, 2, 2, 48));
        let units = t.settled().map_or(0, |s| s.units);
        assert_eq!((t.chips(), t.wins()), (pay(START_CHIPS, units), u32::from(units > 0)));
        assert_eq!(t, Table::deal(seed));
        assert_eq!(t.seed(), seed);
        hashes.insert(t.hash());
        for n in 1..=HANDS {
            decks.insert(cards::card::shuffled_deck(&mut Rng::new(hand_seed(seed, n))).map(|c| c.0));
        }
    }
    assert_eq!(hashes.len(), 1000);
    assert_eq!(decks.len(), 1000 * HANDS as usize);
    assert_eq!(hand_seed(7, HANDS + 1), hand_seed(7, HANDS));
    assert_eq!(hand_seed(7, u32::MAX), hand_seed(7, HANDS));
    let t = played(5, 17);
    let mut seen = BTreeSet::new();
    for n in 0..=t.bytes().len() {
        let step = Table::play(5, &moves(&t.bytes()[..n])).unwrap();
        assert!(seen.insert(step.hash()), "move {n}");
    }
}
