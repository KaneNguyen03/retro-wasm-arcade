use cards::tien_len::{Kind, Move, Table};
use cards::{Card, CardSet};

/// (kind, number of ranks, top card) by the oracle.
pub type Shape = (Kind, u8, Card);

pub fn oracle_shape(cards: CardSet) -> Option<Shape> {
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

pub fn oracle_beats(new: Shape, old: Shape) -> bool {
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

pub fn oracle_legal(t: &Table, seat: u8, mv: Move) -> bool {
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
                Some(tr) => oracle_shape(tr.cards).is_some_and(|old| oracle_beats(shape, old)),
            }
        }
    }
}
