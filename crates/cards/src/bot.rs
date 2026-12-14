//! Computer players for Tiến lên, at three levels.
//!
//! - **Easy** plays the lowest card that works, often passes, and never
//!   saves a 2 or a bomb for later on purpose.
//! - **Normal** splits its hand into a plan of combinations (straights,
//!   runs of pairs, sets) and plays to keep that plan intact: it sheds low
//!   cards first, passes rather than break a pair or spend a 2 early, chops
//!   a 2 when it can, and blocks a player about to go out.
//! - **Hard** plays like Normal and also counts cards: it knows which plays
//!   nobody can still beat, keeps those for the end, and runs out its hand
//!   when every play but the last is unbeatable.
//!
//! Every choice is a pure function of the table, the seat and the [`Rng`],
//! so a seeded game repeats. A choice takes well under a millisecond
//! natively.

use crate::card::{Card, CardSet, Rank};
use crate::rng::Rng;
use crate::tien_len::{classify, plays, Combo, Kind, Move, Table, SEATS};
use alloc::vec::Vec;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Level {
    Easy,
    Normal,
    Hard,
}

impl Level {
    pub const ALL: [Level; 3] = [Level::Easy, Level::Normal, Level::Hard];
}

/// Picks a move for `seat`, whose turn it must be. Always a legal move.
pub fn choose(t: &Table, seat: u8, level: Level, rng: &mut Rng) -> Move {
    let moves = sensible_moves(t, seat);
    if moves.is_empty() {
        return Move::Pass;
    }
    let pick = match level {
        Level::Easy => easy(t, seat, &moves, rng),
        Level::Normal => planned(t, seat, &moves, None),
        Level::Hard => {
            let mut search = HardSearch::new(t, seat, rng);
            loop {
                if let Some(m) = search.step(usize::MAX) {
                    break m;
                }
            }
        }
    };
    debug_assert!(t.check(seat, pick).is_ok());
    pick
}

/// The legal moves a bot considers: all of them, except that under "no
/// finish on 2s" a play that strands the seat (see [`strands`]) is dropped
/// while some other move, a pass included, exists.
pub fn sensible_moves(t: &Table, seat: u8) -> Vec<Move> {
    let mut moves = t.legal_moves(seat);
    let keeps = |m: &Move| !matches!(*m, Move::Play(p) if strands(t, seat, p));
    if moves.iter().any(keeps) {
        moves.retain(keeps);
    }
    moves
}

fn strands(t: &Table, seat: u8, p: CardSet) -> bool {
    let rest = t.hands[seat as usize].minus(p);
    t.rules.no_two_finish && !rest.is_empty() && rest.len() <= 3 && rest.of_rank(Rank::TWO) == rest
}

fn combo(p: CardSet) -> Combo {
    classify(p).expect("plays are combinations")
}

fn is_control(c: Combo) -> bool {
    c.is_twos() || c.is_bomb()
}

fn easy(t: &Table, seat: u8, moves: &[Move], rng: &mut Rng) -> Move {
    let hand = t.hands[seat as usize];
    let mut ps: Vec<CardSet> = moves.iter().filter_map(|m| if let Move::Play(p) = m { Some(*p) } else { None }).collect();
    if t.trick.is_none() {
        let low = hand.lowest().expect("a player to move has cards");
        let with_low: Vec<CardSet> = ps.iter().copied().filter(|p| p.contains(low)).collect();
        let single = CardSet::EMPTY.with(low);
        if with_low.contains(&single) && (rng.chance(0.5) || with_low.len() == 1) {
            return Move::Play(single);
        }
        // The lowest card alone is not on offer (it would leave only 2s
        // under "no finish on 2s"): something with it, or anything.
        let from = if with_low.is_empty() { &ps } else { &with_low };
        return Move::Play(from[rng.below(from.len())]);
    }
    if hand.len() > 3 {
        ps.retain(|p| !is_control(combo(*p)));
    }
    if ps.is_empty() || rng.chance(0.25) {
        return Move::Pass;
    }
    Move::Play(*ps.iter().min_by_key(|p| combo(**p).top).expect("not empty"))
}

/// What the cards a player cannot see could still play, for card counting:
/// the highest top card for every kind and length of combination in them.
pub struct Threats {
    best: Vec<Combo>,
}

impl Threats {
    pub fn of(unseen: CardSet) -> Threats {
        let mut best: Vec<Combo> = Vec::new();
        for p in plays(unseen) {
            let c = combo(p);
            match best.iter_mut().find(|b| b.kind == c.kind && b.len == c.len) {
                Some(b) if b.top < c.top => b.top = c.top,
                Some(_) => {}
                None => best.push(c),
            }
        }
        Threats { best }
    }

    /// True when nothing in the unseen cards beats `c`.
    pub fn boss(&self, c: Combo) -> bool {
        !self.best.iter().any(|&b| crate::tien_len::beats(b, c))
    }
}

/// How costly a group is to keep in hand: about one turn, less for
/// controls (2s, bombs, and with card counting, plays no one can beat),
/// more for low singles and pairs that will be hard to get rid of.
fn group_cost(c: Combo, threats: Option<&Threats>) -> f32 {
    if is_control(c) || threats.is_some_and(|th| th.boss(c)) {
        return 0.25;
    }
    let low = 1.0 - c.top.rank().0 as f32 / 11.0;
    match c.kind {
        Kind::Single => 1.0 + 0.6 * low,
        Kind::Pair => 1.0 + 0.35 * low,
        Kind::Triple => 1.0 + 0.2 * low,
        _ => 1.0 + 0.1 * low,
    }
}

/// The ranks present in `hand`, counted.
fn counts(hand: CardSet) -> [u8; 13] {
    let mut n = [0u8; 13];
    for c in hand {
        n[c.rank().0 as usize] += 1;
    }
    n
}

/// Takes the longest run (at least three ranks, no 2s) in which every rank
/// has at least `k` cards, using the lowest `k` cards of each rank.
fn take_run(hand: &mut CardSet, k: u8, groups: &mut Vec<CardSet>) -> bool {
    let n = counts(*hand);
    let mut best = (0usize, 0usize);
    let mut start = 0;
    for r in 0..=12usize {
        if r == 12 || n[r] < k {
            if r - start > best.1 - best.0 {
                best = (start, r);
            }
            start = r + 1;
        }
    }
    if best.1 - best.0 < 3 {
        return false;
    }
    let mut g = CardSet::EMPTY;
    for r in best.0..best.1 {
        for c in hand.of_rank(Rank(r as u8)).iter().take(k as usize) {
            g = g.with(c);
        }
    }
    *hand = hand.minus(g);
    groups.push(g);
    true
}

fn take_sets(hand: CardSet, groups: &mut Vec<CardSet>) {
    for r in 0..13u8 {
        let of = hand.of_rank(Rank(r));
        if !of.is_empty() {
            groups.push(of);
        }
    }
}

/// Splits a hand into combinations to play one per turn, choosing among a
/// few greedy splits the one that is cheapest to play out.
pub fn plan(hand: CardSet, threats: Option<&Threats>) -> (Vec<CardSet>, f32) {
    let mut best: Option<(Vec<CardSet>, f32)> = None;
    for strategy in 0..4 {
        let mut rest = hand;
        let mut groups = Vec::new();
        match strategy {
            0 => {}
            1 => {
                while take_run(&mut rest, 2, &mut groups) {}
                while take_run(&mut rest, 1, &mut groups) {}
            }
            2 => while take_run(&mut rest, 1, &mut groups) {},
            _ => {
                // Straights only through ranks that are not pairs.
                let n = counts(rest);
                let lone = rest.iter().filter(|c| n[c.rank().0 as usize] != 2).fold(CardSet::EMPTY, CardSet::with);
                let mut l = lone;
                while take_run(&mut l, 1, &mut groups) {}
                rest = rest.minus(lone).union(l);
            }
        }
        take_sets(rest, &mut groups);
        let cost: f32 = groups.iter().map(|g| group_cost(combo(*g), threats)).sum();
        if best.as_ref().is_none_or(|b| cost < b.1) {
            best = Some((groups, cost));
        }
    }
    best.expect("four strategies")
}

fn cost(hand: CardSet, threats: Option<&Threats>) -> f32 {
    if hand.is_empty() {
        -10.0
    } else {
        plan(hand, threats).1
    }
}

fn planned(t: &Table, seat: u8, moves: &[Move], threats: Option<&Threats>) -> Move {
    let mut scored = Vec::new();
    if let Some(m) = scored_moves(t, seat, moves, threats, &mut scored) {
        return m;
    }
    scored[0].1
}

/// How many moves Hard looks ahead at, and how many deals it imagines.
const HARD_CANDIDATES: usize = 4;
const HARD_ROLLOUTS: usize = 12;
/// Plies an imagined deal is played before its outcome is guessed.
const HARD_DEPTH: usize = 20;

/// Hard's search, which a game can spread over frames: the Normal
/// heuristic with card counting proposes a few moves; each is tried in a
/// dozen imagined deals of the unseen cards (the same deals for every
/// move), played out by Normal bots for up to `HARD_DEPTH` plies, and the
/// move with the best average place for this seat wins.
///
/// `step(n)` plays at most `n` imagined deals for one move each (one deal
/// is up to 21 bot choices, about a millisecond natively at worst) and
/// returns the move once all are done. The result does not depend on how
/// the work is split into steps, so a seeded game still repeats.
pub struct HardSearch {
    table: Table,
    seat: u8,
    rng: Rng,
    unseen: CardSet,
    candidates: Vec<Move>,
    totals: Vec<f32>,
    world: Option<Table>,
    next: usize,
    worlds: usize,
    result: Option<Move>,
}

impl HardSearch {
    /// Starts a search for `seat`, whose turn it must be. Takes one number
    /// from `rng` for the imagined deals.
    pub fn new(t: &Table, seat: u8, rng: &mut Rng) -> HardSearch {
        let child = Rng::new(rng.next_u64());
        let moves = sensible_moves(t, seat);
        let unseen = t.unseen(seat);
        let mut search = HardSearch {
            table: t.clone(),
            seat,
            rng: child,
            unseen,
            candidates: Vec::new(),
            totals: Vec::new(),
            world: None,
            next: 0,
            worlds: 0,
            result: None,
        };
        if moves.is_empty() {
            search.result = Some(Move::Pass);
            return search;
        }
        let threats = Threats::of(unseen);
        let mut scored = Vec::new();
        if let Some(m) = scored_moves(t, seat, &moves, Some(&threats), &mut scored) {
            search.result = Some(m);
        } else if scored.len() == 1 {
            search.result = Some(scored[0].1);
        } else {
            search.candidates = scored.iter().take(HARD_CANDIDATES).map(|c| c.1).collect();
            search.totals = alloc::vec![0.0; search.candidates.len()];
        }
        search
    }

    /// Does up to `rollouts` imagined plays; the chosen move once done.
    pub fn step(&mut self, rollouts: usize) -> Option<Move> {
        let mut left = rollouts;
        while self.result.is_none() && left > 0 {
            left -= 1;
            if self.world.is_none() {
                self.world = Some(imagine(&self.table, self.seat, self.unseen, &mut self.rng));
            }
            let world = self.world.as_ref().expect("just made");
            self.totals[self.next] += rollout(world, self.seat, self.candidates[self.next]);
            self.next += 1;
            if self.next == self.candidates.len() {
                self.next = 0;
                self.world = None;
                self.worlds += 1;
                if self.worlds == HARD_ROLLOUTS {
                    let mut best = 0;
                    for i in 1..self.totals.len() {
                        // Ties keep the heuristic's order.
                        if self.totals[i] < self.totals[best] - 1e-3 {
                            best = i;
                        }
                    }
                    self.result = Some(self.candidates[best]);
                }
            }
        }
        self.result
    }
}

/// The table with the unseen cards dealt again at random among the other
/// players still in, each keeping their number of cards.
fn imagine(t: &Table, seat: u8, unseen: CardSet, rng: &mut Rng) -> Table {
    let mut pool: Vec<Card> = unseen.iter().collect();
    rng.shuffle(&mut pool);
    let mut w = t.clone();
    let mut at = 0;
    for s in 0..SEATS as u8 {
        if s == seat || t.is_out(s) {
            continue;
        }
        let n = t.cards_left(s);
        w.hands[s as usize] = pool[at..at + n].iter().fold(CardSet::EMPTY, |h, &c| h.with(c));
        at += n;
    }
    w
}

/// Plays `first` for `seat`, then Normal for everyone until `seat` is
/// placed or `HARD_DEPTH` plies have passed; returns its (guessed) place.
fn rollout(world: &Table, seat: u8, first: Move) -> f32 {
    let mut w = world.clone();
    if w.apply(seat, first).is_err() {
        return 9.0;
    }
    let mut depth = 0;
    while w.place(seat).is_none() && !w.is_over() && depth < HARD_DEPTH {
        let s = w.turn;
        let moves = sensible_moves(&w, s);
        let m = planned(&w, s, &moves, None);
        if w.apply(s, m).is_err() {
            break;
        }
        depth += 1;
    }
    match w.place(seat) {
        Some(p) => p as f32,
        None => {
            // Cut off: guess the place from how far each player is from
            // going out, by the cost of their plans.
            let mine = plan(w.hands[seat as usize], None).1;
            let ahead = (0..SEATS as u8)
                .filter(|&s| s != seat && !w.is_out(s))
                .filter(|&s| plan(w.hands[s as usize], None).1 < mine)
                .count();
            (w.finish.len() + ahead + 1) as f32 + 0.25
        }
    }
}

/// Scores every move by the plan heuristic into `out`, best first, or
/// returns a move decided outright.
fn scored_moves(t: &Table, seat: u8, moves: &[Move], threats: Option<&Threats>, out: &mut Vec<(f32, Move)>) -> Option<Move> {
    let hand = t.hands[seat as usize];
    let others = (0..SEATS as u8).filter(|&s| s != seat && !t.is_out(s));
    let short = others.map(|s| t.cards_left(s)).min().unwrap_or(13);
    let leading = t.trick.is_none();
    let (my_plan, base) = plan(hand, threats);
    let urgent = short <= 2 || my_plan.len() <= 2;

    // Hard: when every group but one is unbeatable, play those first and
    // finish with the last.
    if let (Some(th), true) = (threats, leading) {
        let weak: Vec<&CardSet> = my_plan.iter().filter(|g| !th.boss(combo(**g))).collect();
        if weak.len() <= 1 && my_plan.len() > 1 {
            if let Some(g) = my_plan.iter().find(|g| th.boss(combo(**g)) && !strands(t, seat, **g)) {
                if t.check(seat, Move::Play(*g)).is_ok() {
                    return Some(Move::Play(*g));
                }
            }
        }
    }

    for &m in moves {
        let score = match m {
            Move::Pass => {
                let mut s = base;
                if short <= 2 {
                    // Someone is about to go out: block if at all possible.
                    s += 1.5;
                }
                if short <= 1 {
                    s += 1.5;
                }
                s
            }
            Move::Play(p) => {
                let c = combo(p);
                let rest = hand.minus(p);
                let mut s = cost(rest, threats) + 0.02 * c.top.rank().0 as f32;
                if is_control(c) && !rest.is_empty() && !urgent {
                    s += if t.trick.is_some_and(|tr| tr.combo.is_twos()) && c.is_bomb() { -0.4 } else { 0.9 };
                }
                if !rest.is_empty() {
                    let open = |k: Kind| c.kind == k && threats.is_none_or(|th| !th.boss(c));
                    if short == 1 && open(Kind::Single) {
                        // A low single would let the last card out: go high.
                        s += 2.0 - 0.15 * c.top.rank().0 as f32;
                    }
                    if leading && short == 2 && open(Kind::Pair) {
                        s += 1.0;
                    }
                }
                s
            }
        };
        out.push((score, m));
    }
    crate::stable_sort(out, |a, b| best_first(a, b).is_lt());
    None
}

// Best score first; between equal scores, the lower top card.
fn best_first(a: &(f32, Move), b: &(f32, Move)) -> core::cmp::Ordering {
    let top = |m: &Move| match m {
        Move::Play(p) => combo(*p).top,
        Move::Pass => Card(254),
    };
    let q = |x: f32| (x * 1000.0 + 0.5) as i64;
    q(a.0).cmp(&q(b.0)).then(top(&a.1).cmp(&top(&b.1)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tien_len::Rules;
    use crate::Game;

    fn set(s: &str) -> CardSet {
        CardSet::parse(s).unwrap()
    }

    fn table(hands: [&str; 4], starter: Option<u8>) -> Table {
        Table::new([set(hands[0]), set(hands[1]), set(hands[2]), set(hands[3])], starter, Rules::BARE)
    }

    fn random_plays(rng: &mut Rng) -> Vec<CardSet> {
        let n = 13 + rng.below(14);
        let hand = crate::card::deal(rng, 1, n)[0];
        let mut v = crate::tien_len::plays(hand);
        rng.shuffle(&mut v);
        v
    }

    #[test]
    fn scored_moves_sort_in_the_order_of_slice_sort_by() {
        let mut rng = Rng::new(5);
        for round in 0..400 {
            let mut v: Vec<(f32, Move)> = Vec::new();
            for p in random_plays(&mut rng) {
                let step = rng.below(40) as f32 * 0.25 - 5.0;
                let nudge = [0.0, 0.0004, 0.0005, -0.0004][rng.below(4)];
                let m = if rng.chance(0.05) { Move::Pass } else { Move::Play(p) };
                v.push((step + nudge, m));
            }
            let mut old = v.clone();
            old.sort_by(best_first);
            let mut new = v;
            crate::stable_sort(&mut new, |a, b| best_first(a, b).is_lt());
            assert_eq!(new, old, "round {round}");
        }
    }

    #[test]
    fn the_easy_bot_s_lowest_play_is_the_first_after_a_stable_sort() {
        let mut rng = Rng::new(9);
        for _ in 0..400 {
            let ps = random_plays(&mut rng);
            let mut sorted = ps.clone();
            sorted.sort_by_key(|p| combo(*p).top);
            assert_eq!(ps.iter().min_by_key(|p| combo(**p).top), sorted.first());
        }
    }

    #[test]
    fn a_plan_keeps_straights_and_pairs_together() {
        let (groups, _) = plan(set("3s 4d 5h 6c 9s 9h Kd"), None);
        assert!(groups.contains(&set("3s 4d 5h 6c")), "{groups:?}");
        assert!(groups.contains(&set("9s 9h")), "{groups:?}");
        assert_eq!(groups.len(), 3);
        let (groups, _) = plan(set("5s 5h 6d 6c 7s 7h 2h"), None);
        assert!(groups.contains(&set("5s 5h 6d 6c 7s 7h")), "{groups:?}");
    }

    #[test]
    fn every_level_plays_the_only_move_when_there_is_one() {
        for level in Level::ALL {
            let t = table(["3s", "4s 5s", "6s 7s", "8s 9s"], None);
            assert_eq!(choose(&t, 0, level, &mut Rng::new(1)), Move::Play(set("3s")), "{level:?}");
        }
    }

    #[test]
    fn normal_does_not_break_a_pair_for_a_single_early() {
        // Seat 1 holds 9s 9h and low cards; on a 5 it should pass rather than
        // split the nines (it has no single above 5).
        let mut t = table(["3s 5d Qs Kd 4h 6h 7h 8h", "9s 9h 3c 4c Jd Js 10c 10h", "3d 4d 6d 7d", "3h 4s 6s 7s"], Some(0));
        t.apply(0, Move::Play(set("5d"))).unwrap();
        assert_eq!(choose(&t, 1, Level::Normal, &mut Rng::new(1)), Move::Pass);
    }

    #[test]
    fn normal_blocks_a_player_with_one_card() {
        let mut t = table(["3s 5d 6c Qs Kd 2h", "9s 9h 3c Ad 8c", "Jd", "Jh 4s 7s"], Some(0));
        t.apply(0, Move::Play(set("5d"))).unwrap();
        // Seat 1 must not pass: seat 2 holds one card.
        let m = choose(&t, 1, Level::Normal, &mut Rng::new(1));
        assert!(matches!(m, Move::Play(p) if combo(p).top >= Card::parse("Jh").unwrap()), "{m:?}");
    }

    #[test]
    fn bots_chop_a_two_with_a_bomb() {
        let mut t = table(["3s 2h 5d", "9s 9h 9d 9c 4s 6s", "Jd Qd", "Jh Qh"], Some(0));
        t.apply(0, Move::Play(set("2h"))).unwrap();
        for level in [Level::Normal, Level::Hard] {
            assert_eq!(choose(&t, 1, level, &mut Rng::new(1)), Move::Play(set("9s 9h 9d 9c")), "{level:?}");
        }
    }

    #[test]
    fn hard_runs_out_with_unbeatable_plays_first() {
        // Seat 0: 2h is unbeatable (no bombs out), then the 4 finishes.
        let t = table(["4c 2h", "3s 5s 7s 9s", "3d 5d 7d 9d", "3h 5h 7h 9h"], Some(0));
        assert_eq!(choose(&t, 0, Level::Hard, &mut Rng::new(1)), Move::Play(set("2h")));
    }

    #[test]
    fn a_hard_search_gives_the_same_move_however_it_is_split() {
        for seed in 0..6 {
            let mut t = Table::deal(seed, Rules::default());
            let mut rng = Rng::new(seed);
            // A few moves in, so there is a real choice.
            for _ in 0..6 {
                if t.is_over() {
                    break;
                }
                let m = choose(&t, t.turn, Level::Normal, &mut rng);
                t.apply(t.turn, m).unwrap();
            }
            if t.is_over() {
                continue;
            }
            let whole = choose(&t, t.turn, Level::Hard, &mut Rng::new(9));
            let mut search = HardSearch::new(&t, t.turn, &mut Rng::new(9));
            let mut steps = 0;
            let split = loop {
                steps += 1;
                if let Some(m) = search.step(1) {
                    break m;
                }
            };
            assert_eq!(whole, split, "seed {seed}");
            assert!(steps <= HARD_CANDIDATES * HARD_ROLLOUTS + 1);
        }
    }

    #[test]
    fn under_no_finish_on_twos_hard_leads_the_lone_two_before_its_last_card() {
        let rules = Rules { no_two_finish: true, ..Rules::BARE };
        let mut t = Table::new([set("Ah 2s"), set("3c 4c"), set("5c 6c"), set("7c 8c")], Some(0), rules);
        for level in Level::ALL {
            assert_eq!(choose(&t, 0, level, &mut Rng::new(1)), Move::Play(set("2s")), "{level:?}");
        }
        t.apply(0, Move::Play(set("2s"))).unwrap();
        for s in 1..4 {
            assert_eq!(t.legal_moves(s), [Move::Pass]);
            t.apply(s, Move::Pass).unwrap();
        }
        assert_eq!((t.trick, t.turn, t.stuck), (None, 0, [false; 4]));
        let m2 = choose(&t, 0, Level::Hard, &mut Rng::new(1));
        assert_eq!(m2, Move::Play(set("Ah")));
        t.apply(0, m2).unwrap();
        assert_eq!(t.place(0), Some(1));
    }

    #[test]
    fn under_no_finish_on_twos_a_following_bot_passes_rather_than_keep_a_lone_two() {
        let rules = Rules { no_two_finish: true, ..Rules::BARE };
        let mut t = Table::new([set("Qs Qh 3c"), set("Kd Kh 2s"), set("4c 6d"), set("5c 8d")], Some(0), rules);
        t.apply(0, Move::Play(set("Qs Qh"))).unwrap();
        assert_eq!(t.legal_moves(1), [Move::Play(set("Kd Kh")), Move::Pass]);
        for level in Level::ALL {
            assert_eq!(choose(&t, 1, level, &mut Rng::new(1)), Move::Pass, "{level:?}");
        }
        let mut played = t.clone();
        for (s, m) in [(1, Move::Play(set("Kd Kh"))), (2, Move::Pass), (3, Move::Pass), (0, Move::Pass)] {
            played.apply(s, m).unwrap();
        }
        assert!(played.stuck[1]);
        while !played.is_over() {
            let s = played.turn;
            let m = played.legal_moves(s)[0];
            played.apply(s, m).unwrap();
        }
        assert_eq!(played.place(1), Some(4));
        let mut passed = t.clone();
        let script = [(1, ""), (2, ""), (3, ""), (0, "3c"), (1, "2s"), (2, ""), (3, ""), (1, "Kd Kh")];
        for (s, cards) in script {
            let m = if cards.is_empty() { Move::Pass } else { Move::Play(set(cards)) };
            passed.apply(s, m).unwrap();
        }
        assert_eq!(passed.place(1), Some(2));
    }

    #[test]
    fn bots_at_every_level_and_option_set_play_legally_and_never_strand_themselves() {
        let masks = [[true; 4], [true, true, true, false], [true, false, true, false]];
        let mut exposed = [0u32; 3];
        for seed in 0..48u64 {
            let seated = masks[seed as usize % 3];
            let bits = 0b0001000 | (seed % 8) as u32 | ((seed / 8 % 3) as u32) << 5;
            let rules = Rules::default().with_bits(bits).unwrap();
            let starter = if seed % 2 == 0 { None } else { Some((seed % 4) as u8) };
            let mut t = Table::deal_seated(seed, starter, seated, rules);
            let mut rng = Rng::new(seed ^ 0x5717);
            let mut n = 0;
            while !t.is_over() {
                assert!(n < 400, "seed {seed}: the hand does not end");
                let s = t.turn;
                let level = Level::ALL[(s as usize + seed as usize) % 3];
                if t.legal_moves(s).iter().any(|&x| matches!(x, Move::Play(q) if strands(&t, s, q))) {
                    exposed[level as usize] += 1;
                }
                let m = choose(&t, s, level, &mut rng);
                assert_eq!(t.check(s, m), Ok(()), "seed {seed} move {n}: {m:?}");
                if let Move::Play(p) = m {
                    let h = t.hands[s as usize];
                    let bad = |q: CardSet| {
                        let r = h.minus(q);
                        !r.is_empty() && r.len() <= 3 && r.iter().all(|c| c.rank() == Rank::TWO)
                    };
                    let other = t.legal_moves(s).iter().any(|&x| !matches!(x, Move::Play(q) if bad(q)));
                    assert!(!(bad(p) && other), "seed {seed} move {n}: {m:?} leaves only 2s");
                }
                t.apply(s, m).unwrap();
                n += 1;
            }
            let mut finish = t.finish.clone();
            finish.sort();
            assert_eq!(finish, (0..4u8).filter(|&s| seated[s as usize]).collect::<Vec<_>>(), "seed {seed}");
            assert!(t.settlement().unwrap().is_balanced(), "seed {seed}");
        }
        assert!(exposed[0] >= 22 && exposed[1] >= 10 && exposed[2] >= 4, "turns with a stranding play on offer, by level: {exposed:?}");
    }

    #[test]
    fn under_no_finish_on_twos_four_twos_left_is_fine_and_hard_leads_a_pair_of_twos_first() {
        let rules = Rules { no_two_finish: true, ..Rules::BARE };
        let quad = Table::new([set("3c 2s 2c 2d 2h"), set("4c 5c"), set("6c 7c"), set("8c 9c")], Some(0), rules);
        assert!(sensible_moves(&quad, 0).contains(&Move::Play(set("3c"))));
        assert_eq!(choose(&quad, 0, Level::Easy, &mut Rng::new(1)), Move::Play(set("3c")));
        let three = Table::new([set("3c 2s 2c 2d"), set("4c 5c"), set("6c 7c"), set("8c 9c")], Some(0), rules);
        assert!(!sensible_moves(&three, 0).contains(&Move::Play(set("3c"))));
        let pair = Table::new([set("Ah 2s 2h"), set("3c 4c"), set("5c 6c"), set("7c 8c")], Some(0), rules);
        assert!(!sensible_moves(&pair, 0).contains(&Move::Play(set("Ah"))));
        assert_eq!(choose(&pair, 0, Level::Hard, &mut Rng::new(1)), Move::Play(set("2s 2h")));
    }

    #[test]
    fn a_choice_depends_only_on_what_the_seat_can_see() {
        let mine = "3s 5d 9h Kd 2c Ac";
        let four = |h1: &str, h2: &str, h3: &str| {
            let mut t = table([mine, h1, h2, h3], Some(3));
            t.apply(3, Move::Play(set("Qs"))).unwrap();
            t
        };
        let a = four("4s 6s 7c 8d", "10c Jh 9s 4h", "Qs 5s 6h");
        let b = four("10c Jh 9s 4h", "4s 6s 7c 8d", "Qs 5s 6h");
        let a2 = four("4s 6s 7c 8d", "10c Jh 9s 4h", "Qs 5s 6h Js");
        let b2 = four("Js 6h 9s 8d", "10c Jh 5s 4h", "Qs 4s 6s 7c");
        let three = |h1: &str| {
            let hands = [set(mine), set(h1), CardSet::EMPTY, set("Qs 5s 6h")];
            let mut t = Table::new_seated(hands, [true, true, false, true], Some(3), Rules::BARE);
            t.apply(3, Move::Play(set("Qs"))).unwrap();
            t
        };
        let a3 = three("4s 6s 7c 8d");
        let b3 = three("10c Jh 9s 4h");
        assert_eq!(a3.view(0).cards_left, [6, 4, 0, 2]);
        assert_eq!(a3.view(0).turn, 0);
        assert_eq!(a3.view(0).trick.map(|tr| (tr.cards, tr.by)), Some((set("Qs"), 3)));
        let unseen = crate::card::FULL_DECK.minus(set("3s 5d 9h Kd 2c Ac Qs"));
        assert_eq!((a3.unseen(0), b3.unseen(0)), (unseen, unseen));
        for (x, y) in [(&a, &b), (&a2, &b2), (&a3, &b3)] {
            assert_eq!(x.view(0), y.view(0));
            for level in Level::ALL {
                for s in 0..8 {
                    assert_eq!(choose(x, 0, level, &mut Rng::new(s)), choose(y, 0, level, &mut Rng::new(s)), "{level:?} {s}");
                }
            }
        }
    }

    #[test]
    fn choices_repeat_under_a_seed() {
        for seed in 0..5 {
            let play = |seed| {
                let mut t = Table::deal(seed, Rules::default());
                let mut rng = Rng::new(seed);
                let mut log = Vec::new();
                while !t.is_over() {
                    let s = t.turn;
                    let m = choose(&t, s, Level::ALL[s as usize % 3], &mut rng);
                    t.apply(s, m).unwrap();
                    log.push(m);
                }
                (log, t.finish.clone())
            };
            assert_eq!(play(seed), play(seed));
        }
    }
}
