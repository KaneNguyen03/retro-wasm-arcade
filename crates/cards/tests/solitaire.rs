use cards::card::FULL_DECK;
use cards::solitaire::{replay, Move, Moved, Refusal, Table, Tally, COLUMNS, HOME_SCORE, MAX_MOVES, SURE_SEED, TRIES, WIN_FLOOR, WIN_SCORE};
use cards::{Card, CardSet, Game, Rng, Suit};
use std::collections::BTreeSet;

const WIN_7: &str = "4919045059618787738787878775458779877616878771878787877070602626428774878787878771418779598779877987788787726236304064877929877387877959290959290929593239797951546565608787742487758779794909490909094949194919491987725287792909290929092909294919491949";

const ODD: [Move; 6] = [Move::WasteTo(7), Move::Home(7), Move::Run(7, 0), Move::Run(0, 7), Move::Back(Suit::Hearts, 7), Move::Run(255, 255)];

fn hex(s: &str) -> Vec<u8> {
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
}

fn moves(bytes: &[u8]) -> Vec<Move> {
    bytes.iter().map(|&b| Move::from_byte(b).unwrap()).collect()
}

fn hinted(seed: u64) -> Table {
    let mut t = Table::deal(seed);
    while let Some(mv) = t.hint() {
        t.apply(0, mv).unwrap();
    }
    t
}

#[derive(Clone, PartialEq, Debug)]
struct View {
    stock: Vec<Card>,
    waste: Vec<Card>,
    home: [u8; 4],
    columns: Vec<(Vec<Card>, usize)>,
}

fn view(t: &Table) -> View {
    View {
        stock: t.stock().to_vec(),
        waste: t.waste().to_vec(),
        home: Suit::ALL.map(|s| t.home(s)),
        columns: (0..COLUMNS).map(|n| (t.column(n).0.to_vec(), t.column(n).1)).collect(),
    }
}

fn face(c: Card) -> u8 {
    c.rank().face()
}

fn sits_on(card: Card, below: Option<&Card>) -> bool {
    match below {
        None => face(card) == 13,
        Some(&b) => face(b) == face(card) + 1 && b.suit().is_red() != card.suit().is_red(),
    }
}

fn go_home(w: &mut View, c: Card) -> Option<()> {
    let h = &mut w.home[c.suit().index() as usize];
    (face(c) == *h + 1).then(|| *h += 1)
}

fn turn(w: &mut View, column: u8) {
    let (cards, hidden) = &mut w.columns[column as usize];
    if *hidden > 0 && *hidden == cards.len() {
        *hidden -= 1;
    }
}

fn after(v: &View, mv: Move) -> Option<View> {
    let mut w = v.clone();
    let n = |c: u8| c as usize;
    match mv {
        Move::Draw => {
            let c = w.stock.pop()?;
            w.waste.push(c);
        }
        Move::Recycle => {
            if !w.stock.is_empty() || w.waste.is_empty() {
                return None;
            }
            w.stock = w.waste.drain(..).rev().collect();
        }
        Move::WasteHome => {
            let c = w.waste.pop()?;
            go_home(&mut w, c)?;
        }
        Move::WasteTo(to) => {
            let c = *w.waste.last()?;
            if !sits_on(c, w.columns.get(n(to))?.0.last()) {
                return None;
            }
            w.waste.pop();
            w.columns[n(to)].0.push(c);
        }
        Move::Home(from) => {
            let c = w.columns.get_mut(n(from))?.0.pop()?;
            go_home(&mut w, c)?;
            turn(&mut w, from);
        }
        Move::Run(from, to) => {
            let (cards, hidden) = w.columns.get(n(from))?;
            let below = w.columns.get(n(to))?.0.last();
            let starts: Vec<usize> = (*hidden..cards.len()).filter(|&i| sits_on(cards[i], below)).collect();
            assert!(starts.len() <= 1, "two runs fit: {v:?} {mv:?}");
            let run = w.columns[n(from)].0.split_off(*starts.first()?);
            w.columns[n(to)].0.extend(run);
            turn(&mut w, from);
        }
        Move::Back(suit, to) => {
            let count = w.home[suit.index() as usize];
            let c = (0..52).map(Card).find(|c| c.suit() == suit && face(*c) == count)?;
            if !sits_on(c, w.columns.get(n(to))?.0.last()) {
                return None;
            }
            w.home[suit.index() as usize] -= 1;
            w.columns[n(to)].0.push(c);
        }
    }
    Some(w)
}

fn every_card_once(t: &Table) {
    let v = view(t);
    let homes = (0..52).map(Card).filter(|c| face(*c) <= v.home[c.suit().index() as usize]);
    let all: Vec<Card> = v.stock.iter().chain(&v.waste).chain(v.columns.iter().flat_map(|c| &c.0)).copied().chain(homes).collect();
    assert_eq!(all.len(), 52);
    assert_eq!(CardSet::of(&all), FULL_DECK);
}

fn kind(mv: Move) -> usize {
    match mv {
        Move::Draw => 0,
        Move::Recycle => 1,
        Move::WasteHome => 2,
        Move::WasteTo(_) => 3,
        Move::Home(_) => 4,
        Move::Run(..) => 5,
        Move::Back(..) => 6,
    }
}

#[test]
fn a_solitaire_deal_has_every_card_once_28_in_the_columns_and_24_in_the_stock() {
    let mut hashes = BTreeSet::new();
    for seed in 0..500 {
        let t = Table::deal(seed);
        every_card_once(&t);
        assert_eq!(t.stock().len(), 24);
        assert!(t.waste().is_empty());
        for n in 0..COLUMNS {
            assert_eq!(t.column(n).0.len(), usize::from(n) + 1);
            assert_eq!(t.column(n).1, usize::from(n));
        }
        assert!(Suit::ALL.iter().all(|&s| t.home(s) == 0));
        assert_eq!(t, Table::deal(seed));
        assert_eq!(t.seed(), seed);
        assert_ne!(view(&t), view(&Table::deal(seed + 1)));
        hashes.insert(t.hash());
    }
    assert_eq!(hashes.len(), 500);
}

#[test]
fn each_solitaire_move_is_one_byte_and_back() {
    let valid: Vec<Move> = (0..=255).filter_map(Move::from_byte).collect();
    assert_eq!(valid.len(), 1 + 1 + 1 + 7 + 7 + 49 + 28);
    for b in 0..=255u8 {
        if let Some(mv) = Move::from_byte(b) {
            assert_eq!(mv.byte(), b, "{mv:?}");
        }
    }
    assert_eq!(Move::Draw.byte(), 0x87);
    assert_eq!(Move::Back(Suit::Hearts, 6).byte(), 0xc6);
}

#[test]
fn refused_solitaire_moves_say_why() {
    let mut t = Table::deal(SURE_SEED);
    assert_eq!(t.apply(0, Move::Recycle), Err(Refusal::StockLeft));
    assert_eq!(t.apply(0, Move::WasteHome), Err(Refusal::Empty));
    assert_eq!(t.apply(0, Move::WasteTo(0)), Err(Refusal::Empty));
    assert_eq!(t.apply(0, Move::Back(Suit::Spades, 0)), Err(Refusal::Empty));
    assert_eq!(t.apply(0, Move::Run(3, 3)), Err(Refusal::NoFit));
    for mv in ODD {
        assert_eq!(t.apply(0, mv), Err(Refusal::NoSuchMove), "{mv:?}");
    }
    assert_eq!(t.apply(1, Move::Draw), Err(Refusal::NoSuchMove));
    assert!(t.legal_moves(1).is_empty() && !t.may_act(1) && t.may_act(0));
    assert_eq!(t, Table::deal(SURE_SEED));
    for _ in 0..24 {
        t.apply(0, Move::Draw).unwrap();
    }
    assert_eq!(t.apply(0, Move::Draw), Err(Refusal::Empty));
    assert_eq!(t.apply(0, Move::Recycle), Ok(Moved { turned: false, won: false }));
    assert_eq!(t.stock(), Table::deal(SURE_SEED).stock());
    assert_eq!(replay(SURE_SEED, &[0xff]), Err(Refusal::NoSuchMove));
    assert_eq!(replay(SURE_SEED, &[Move::Recycle.byte()]), Err(Refusal::StockLeft));
    assert_eq!(replay(SURE_SEED, &[]), Ok(Tally { won: false, score: 0 }));
    assert_eq!((t.seats(), t.settlement(), t.hand(0)), (1, None, CardSet::EMPTY));
}

#[test]
fn a_scripted_solitaire_win_scores_every_card_and_the_moves_it_saved() {
    let bytes = hex(WIN_7);
    let mut t = Table::play(7, &moves(&bytes)).unwrap();
    assert!(t.won() && t.is_over() && !t.stuck());
    let score = 52 * HOME_SCORE + WIN_SCORE - bytes.len() as u32;
    assert_eq!((score, t.tally()), (995, Tally { won: true, score }));
    assert_eq!(replay(7, &bytes), Ok(t.tally()));
    assert_eq!(hinted(7).bytes(), bytes);
    assert_eq!(t.hint(), None);
    assert!(t.stock().is_empty() && t.waste().is_empty() && (0..COLUMNS).all(|n| t.column(n).0.is_empty()));
    let won = t.clone();
    for mv in (0..=255).filter_map(Move::from_byte) {
        assert_eq!(t.apply(0, mv), Err(Refusal::Over));
    }
    assert_eq!(t, won);
    assert_eq!(replay(7, &[&bytes[..], &[0x87]].concat()), Err(Refusal::Over));
    assert!(t.undo() && !t.won() && t.bytes() == bytes[..bytes.len() - 1]);
}

#[test]
fn a_solitaire_game_ends_after_its_last_move_and_undo_brings_it_back() {
    let cycle: Vec<u8> = [vec![Move::Draw.byte(); 24], vec![Move::Recycle.byte()]].concat();
    let bytes: Vec<u8> = cycle.iter().copied().cycle().take(MAX_MOVES).collect();
    let mut t = Table::play(SURE_SEED, &moves(&bytes)).unwrap();
    assert!(t.is_over() && !t.won() && t.legal_moves(0).is_empty() && t.hint().is_none());
    assert_eq!(t.apply(0, Move::Draw), Err(Refusal::Over));
    assert_eq!(replay(SURE_SEED, &bytes), Ok(Tally { won: false, score: 0 }));
    assert_eq!(replay(SURE_SEED, &[&bytes[..], &[Move::Draw.byte()]].concat()), Err(Refusal::Over));
    assert!(t.undo() && !t.is_over() && t.apply(0, Move::Recycle).is_ok());
}

#[test]
fn every_solitaire_move_follows_the_rules_and_a_refused_one_changes_nothing() {
    let mut accepted = [0u32; 7];
    let mut refused = Vec::new();
    for seed in 0..80 {
        let mut rng = Rng::new(seed);
        let mut t = Table::deal(seed);
        let mut earlier = Vec::new();
        for _ in 0..300 {
            every_card_once(&t);
            let before = t.clone();
            let v = view(&t);
            let over = t.won() || t.bytes().len() >= MAX_MOVES;
            let mut legal = Vec::new();
            for mv in (0..=255).filter_map(Move::from_byte).chain(ODD) {
                let expected = if over { None } else { after(&v, mv) };
                let result = t.apply(0, mv);
                assert_eq!(before.check(0, mv), result.map(|_| ()), "{mv:?}");
                match (result, expected) {
                    (Ok(moved), Some(w)) => {
                        accepted[kind(mv)] += 1;
                        assert_eq!(view(&t), w, "seed {seed} {mv:?}");
                        assert_eq!(t.bytes(), [&before.bytes()[..], &[mv.byte()]].concat());
                        let hidden = |t: &Table| (0..COLUMNS).map(|n| t.column(n).1).collect::<Vec<_>>();
                        assert_eq!(moved, Moved { turned: hidden(&t) != hidden(&before), won: t.won() });
                        legal.push(mv);
                        t = before.clone();
                    }
                    (Err(why), None) => {
                        let real = !ODD.contains(&mv) && !matches!(mv, Move::Run(a, b) if a == b);
                        if real && !refused.contains(&(kind(mv), why)) {
                            refused.push((kind(mv), why));
                        }
                        assert_eq!(t, before);
                        assert_eq!(t.hash(), before.hash());
                    }
                    (got, want) => panic!("seed {seed} {mv:?}: the table says {got:?}, the rules {want:?}"),
                }
            }
            assert_eq!(t.legal_moves(0), legal);
            if !t.won() {
                let home: u32 = Suit::ALL.iter().map(|&s| u32::from(t.home(s))).sum();
                assert_eq!(t.tally(), Tally { won: false, score: home * HOME_SCORE });
            }
            let hint = t.hint();
            assert!(hint.is_none_or(|h| legal.contains(&h)), "{hint:?}");
            if t.stuck() {
                assert!(legal.iter().all(|mv| matches!(mv, Move::Draw | Move::Recycle)));
            }
            let Some(&random) = legal.get(rng.below(legal.len().max(1))) else { break };
            earlier.push(t.clone());
            t.apply(0, if rng.below(10) < 6 { hint.unwrap_or(random) } else { random }).unwrap();
        }
        assert_eq!(replay(seed, &t.bytes()), Ok(t.tally()));
        assert_eq!(Table::play(seed, &moves(&t.bytes())).as_ref(), Ok(&t));
        while let Some(then) = earlier.pop() {
            assert!(t.undo());
            assert_eq!(t.hash(), then.hash());
            assert_eq!(t, then);
        }
        assert!(!t.undo());
        assert_eq!(t, Table::deal(seed));
    }
    assert!(accepted.iter().all(|&n| n > 0), "accepted {accepted:?}");
    for want in [(0, Refusal::Empty), (1, Refusal::StockLeft), (2, Refusal::NoFit), (3, Refusal::NoFit), (4, Refusal::NoFit), (5, Refusal::NoFit), (6, Refusal::NoFit), (6, Refusal::Empty)] {
        assert!(refused.contains(&want), "{want:?} never came up: {refused:?}");
    }
}

#[test]
fn solitaire_hints_win_every_deal_that_winnable_gives_and_next_seeds_give_other_deals() {
    assert!(hinted(SURE_SEED).won());
    let mut seen = BTreeSet::new();
    for seed in 0..1000u64 {
        let t = Table::winnable(seed);
        let mut rng = Rng::new(seed);
        let first = (0..TRIES).map(|_| rng.next_u64()).find(|&s| hinted(s).won());
        assert_eq!(t.seed(), first.unwrap_or(SURE_SEED), "{seed}");
        assert_eq!(t, Table::deal(t.seed()));
        assert!(hinted(t.seed()).won(), "{seed}");
        seen.insert(view(&t).columns);
    }
    assert!(seen.len() >= 995, "{} different deals of 1000", seen.len());
}

#[test]
fn a_slow_solitaire_win_still_scores_the_floor() {
    let cycle: Vec<u8> = [vec![Move::Draw.byte(); 24], vec![Move::Recycle.byte()]].concat();
    let bytes: Vec<u8> = [cycle.repeat(16), hex(WIN_7)].concat();
    assert_eq!(bytes.len(), 525);
    let tally = Tally { won: true, score: 52 * HOME_SCORE + WIN_FLOOR };
    assert_eq!((tally.score, replay(7, &bytes)), (620, Ok(tally)));
}

#[test]
fn a_stuck_solitaire_table_stays_stuck_however_the_stock_is_turned() {
    assert!(!Table::deal(SURE_SEED).stuck());
    let stuck: Vec<Table> = (0..300).map(hinted).filter(Table::stuck).collect();
    assert!(stuck.iter().any(|t| t.seed() == 40), "{:?}", stuck.iter().map(Table::seed).collect::<Vec<_>>());
    for mut t in stuck {
        assert!(!t.won() && t.hint().is_none());
        for _ in 0..2 * (t.stock().len() + t.waste().len()) + 2 {
            let legal = t.legal_moves(0);
            assert!(legal.iter().all(|mv| matches!(mv, Move::Draw | Move::Recycle)), "{legal:?}");
            let Some(&mv) = legal.first() else { break };
            t.apply(0, mv).unwrap();
            assert!(t.stuck());
        }
    }
}
