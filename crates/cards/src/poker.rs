//! No-limit Texas Hold'em, one seeded hand. Amounts are whole practice
//! units, never currency. A zero starting stack represents a sitting-out or
//! busted seat. Only `view` is suitable for a client; never serialize Table.
use alloc::{vec, vec::Vec};
use crate::{CardSet, Game, Rng, Settlement};
use crate::card::shuffled_deck;

/// Maximum total chips at a table, so every resulting stack remains valid
/// for the next hand and settlement arithmetic cannot overflow.
pub const MAX_STACK: u32 = 60_000;

/// Full bets in one betting round: one bet and three raises (before the flop
/// the big blind is the bet); a short all in does not count. After that, only
/// fold, check or call. Bounds the moves in a hand (a cost the online tables
/// pay in storage writes) whatever the stacks.
pub const MAX_BETS_PER_ROUND: u8 = 4;

#[cfg(test)]
#[path = "poker_tests.rs"]
mod tests;

/// The five of `cards` (five to seven) that make its best hand, for
/// showing which cards won. The first best subset in card order.
pub fn best_five(cards: CardSet) -> CardSet {
    let all: alloc::vec::Vec<crate::Card> = cards.iter().collect();
    let n = all.len();
    let mut best = (0, CardSet::EMPTY);
    for skip in 0u32..(1 << n) {
        if (n as u32).saturating_sub(skip.count_ones()) != 5 {
            continue;
        }
        let five = CardSet::of(&all.iter().enumerate().filter(|(i, _)| skip & (1 << i) == 0).map(|(_, &c)| c).collect::<alloc::vec::Vec<_>>());
        let r = rank(five);
        if r > best.0 || best.1.is_empty() {
            best = (r, five);
        }
    }
    best.1
}

/// Each hand's chance to win (ties split) from the cards in view: every
/// way the rest of the board can fall, from the cards nobody has shown.
/// `None` with more than two board cards to come (too many to count here).
pub fn equity(hands: &[CardSet], board: CardSet) -> Option<Vec<f32>> {
    let to_come = 5usize.checked_sub(board.len())?;
    if to_come > 2 || hands.len() < 2 {
        return None;
    }
    let seen = hands.iter().fold(board, |a, h| a.union(*h));
    let rest: Vec<crate::Card> = (0..52).map(crate::Card).filter(|c| !seen.contains(*c)).collect();
    let mut wins = vec![0.0f32; hands.len()];
    let mut deal = |extra: CardSet| {
        let full = board.union(extra);
        let ranks: Vec<u32> = hands.iter().map(|h| rank(h.union(full))).collect();
        let best = ranks.iter().copied().max().unwrap_or(0);
        let ties = ranks.iter().filter(|&&r| r == best).count() as f32;
        for (w, r) in wins.iter_mut().zip(&ranks) {
            if *r == best {
                *w += 1.0 / ties;
            }
        }
    };
    match to_come {
        0 => deal(CardSet::EMPTY),
        1 => rest.iter().for_each(|&c| deal(CardSet::EMPTY.with(c))),
        _ => {
            for (i, &a) in rest.iter().enumerate() {
                for &b in &rest[i + 1..] {
                    deal(CardSet::EMPTY.with(a).with(b));
                }
            }
        }
    }
    let total: f32 = wins.iter().sum();
    Some(wins.iter().map(|w| w / total.max(1.0)).collect())
}

/// Strength in lexicographic order: category then five rank kickers.
/// Accepts five to seven distinct cards; suits never break a tie.
pub fn rank(cards: CardSet) -> u32 {
    let mut counts = [0u8; 15];
    let mut suits = [0u16; 4];
    let mut mask = 0u16;
    for c in cards {
        let r = c.rank().ace_high() as usize + 2;
        counts[r] += 1;
        mask |= 1 << r;
        suits[c.suit().index() as usize] |= 1 << r;
    }
    fn straight(mut mask: u16) -> u8 {
        if mask & (1 << 14) != 0 { mask |= 1 << 1; }
        for high in (5..=14).rev() {
            if mask & (31 << (high - 4)) == 31 << (high - 4) { return high; }
        }
        0
    }
    fn value(category: u32, ranks: &[u8]) -> u32 {
        let mut v = category << 20;
        for (i, r) in ranks.iter().take(5).enumerate() { v |= (*r as u32) << (16 - i * 4); }
        v
    }
    let flush = suits.iter().find(|s| s.count_ones() >= 5).copied();
    if let Some(s) = flush {
        let high = straight(s);
        if high > 0 { return value(8, &[high]); }
    }
    let mut buf = [(0u8, 0u8); 13];
    let mut len = 0;
    for n in (1..=4).rev() {
        for r in (2..=14).rev() {
            if counts[r] == n { buf[len] = (n, r as u8); len += 1; }
        }
    }
    let groups = &buf[..len];
    if groups.is_empty() { return 0; }
    if groups[0].0 == 4 {
        let kicker = groups.iter().skip(1).map(|g| g.1).max().unwrap_or(0);
        return value(7, &[groups[0].1, kicker]);
    }
    if groups[0].0 == 3 && groups.get(1).is_some_and(|g| g.0 >= 2) {
        return value(6, &[groups[0].1, groups[1].1]);
    }
    let high: Vec<u8> = (2..=14).rev().filter(|&r| counts[r] > 0).map(|r| r as u8).collect();
    if let Some(s) = flush {
        return value(5, &(2..=14).rev().filter(|r| s & (1 << r) != 0).collect::<Vec<_>>());
    }
    let run = straight(mask);
    if run > 0 { return value(4, &[run]); }
    if groups[0].0 == 3 {
        let mut rs = vec![groups[0].1];
        rs.extend(high.iter().filter(|&&r| r != groups[0].1));
        return value(3, &rs[..rs.len().min(3)]);
    }
    if groups[0].0 == 2 {
        if groups.get(1).is_some_and(|g| g.0 == 2) {
            let kicker = high.iter().find(|&&r| r != groups[0].1 && r != groups[1].1).copied().unwrap_or(0);
            return value(2, &[groups[0].1, groups[1].1, kicker]);
        }
        let mut rs = vec![groups[0].1];
        rs.extend(high.iter().filter(|&&r| r != groups[0].1));
        return value(1, &rs[..rs.len().min(4)]);
    }
    value(0, &high)
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Move { Fold, Check, Call, RaiseTo(u32) }
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Refusal { HandOver, NotYourTurn, CannotCheck, CannotCall, BadRaise, RaiseNotReopened }
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Outcome { pub hand_over: bool }

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SeatView {
    pub mine: CardSet,
    pub board: CardSet,
    /// Non-folded hole cards at a contested showdown only.
    pub shown: Vec<CardSet>,
    pub stacks: Vec<u32>,
    pub bets: Vec<u32>,
    pub contributed: Vec<u32>,
    pub folded: Vec<bool>,
    pub turn: u8,
    pub button: u8,
    pub street: u8,
    pub pot: u32,
    pub to_call: u32,
    pub min_raise: u32,
    pub max_raise: u32,
    pub can_raise: bool,
    pub over: bool,
}

#[derive(Clone, Debug)]
pub struct Table {
    holes: Vec<CardSet>,
    runout: [crate::Card; 5],
    initial: Vec<u32>,
    pub stacks: Vec<u32>,
    pub bets: Vec<u32>,
    pub contributed: Vec<u32>,
    pub folded: Vec<bool>,
    pub board: CardSet,
    pub turn: u8,
    pub button: u8,
    pub street: u8,
    pub big_blind: u32,
    current: u32,
    last_raise: u32,
    /// Bets and raises in this betting round (the big blind counts before the flop).
    bets_made: u8,
    acted: Vec<bool>,
    faced: Vec<u32>,
    over: bool,
    showdown: bool,
}

impl Table {
    pub fn deal(seed: u64, stacks: &[u32], button: u8, big_blind: u32) -> Result<Self, &'static str> {
        let n = stacks.len();
        if !(2..=6).contains(&n) || button as usize >= n || !(2..=MAX_STACK).contains(&big_blind) || stacks.iter().map(|&s| s as u64).sum::<u64>() > MAX_STACK as u64 || stacks.iter().filter(|&&s| s > 0).count() < 2 { return Err("invalid table"); }
        let deck = shuffled_deck(&mut Rng::new(seed));
        let mut t = Self {
            holes: vec![CardSet::EMPTY; n], runout: [crate::Card(0); 5], initial: stacks.to_vec(),
            stacks: stacks.to_vec(), bets: vec![0; n], contributed: vec![0; n], folded: stacks.iter().map(|&s| s == 0).collect(),
            board: CardSet::EMPTY, turn: 0, button, street: 0, big_blind, current: big_blind, last_raise: big_blind, bets_made: 1,
            acted: vec![false; n], faced: vec![0; n], over: false, showdown: false,
        };
        if t.folded[button as usize] { t.button = t.next_live(button); }
        let mut pos = 0;
        for _ in 0..2 {
            let mut seat = t.button;
            for _ in 0..n {
                seat = (seat + 1) % n as u8;
                if !t.folded[seat as usize] {
                    t.holes[seat as usize] = t.holes[seat as usize].with(deck[pos]); pos += 1;
                }
            }
        }
        // Burn before flop, turn and river; no burned card is exposed.
        t.runout = [deck[pos + 1], deck[pos + 2], deck[pos + 3], deck[pos + 5], deck[pos + 7]];
        let heads_up = t.folded.iter().filter(|&&f| !f).count() == 2;
        let small = if heads_up { t.button } else { t.next_live(t.button) };
        let big = t.next_live(small);
        t.pay(small, big_blind / 2);
        t.pay(big, big_blind);
        t.turn = big;
        t.advance();
        Ok(t)
    }
    fn next_live(&self, seat: u8) -> u8 {
        let n = self.stacks.len();
        (1..=n).map(|d| (seat as usize + d) % n).find(|&i| !self.folded[i]).unwrap_or(seat as usize) as u8
    }
    pub fn next_button(&self) -> u8 {
        let n = self.stacks.len();
        (1..=n).map(|d| (self.button as usize + d) % n).find(|&i| self.initial[i] > 0).unwrap_or(self.button as usize) as u8
    }
    pub fn pot(&self) -> u32 { if self.over { 0 } else { self.contributed.iter().sum() } }
    pub fn to_call(&self, seat: u8) -> u32 { self.current.saturating_sub(self.bets.get(seat as usize).copied().unwrap_or(0)) }
    pub fn min_raise(&self) -> u32 { self.current + self.last_raise }
    pub fn can_raise(&self, seat: u8) -> bool {
        let i = seat as usize;
        self.may_act(seat) && self.stacks.iter().enumerate().any(|(j, &s)| j != i && !self.folded[j] && s > 0)
            && self.bets_made < MAX_BETS_PER_ROUND
            && (!self.acted[i] || self.current.saturating_sub(self.faced[i]) >= self.last_raise)
            && self.bets[i] + self.stacks[i] > self.current
    }
    fn pay(&mut self, seat: u8, amount: u32) {
        let i = seat as usize;
        let paid = amount.min(self.stacks[i]);
        self.stacks[i] -= paid; self.bets[i] += paid; self.contributed[i] += paid;
    }
    fn advance(&mut self) {
        loop {
            let live = self.folded.iter().filter(|&&f| !f).count();
            if live == 1 { self.finish(false); return; }
            let active = self.stacks.iter().enumerate().filter(|&(i, s)| *s > 0 && !self.folded[i]).count();
            let n = self.stacks.len();
            for d in 1..=n {
                let i = (self.turn as usize + d) % n;
                if !self.folded[i] && self.stacks[i] > 0 && (self.bets[i] < self.current || (!self.acted[i] && active > 1)) {
                    self.turn = i as u8; return;
                }
            }
            if self.street == 3 { self.finish(true); return; }
            self.street += 1;
            let count = (self.street as usize + 2).min(5);
            self.board = CardSet::of(&self.runout[..count]);
            self.bets.fill(0); self.acted.fill(false); self.faced.fill(0);
            self.current = 0; self.last_raise = self.big_blind; self.bets_made = 0; self.turn = self.button;
        }
    }
    fn finish(&mut self, showdown: bool) {
        self.showdown = showdown;
        self.over = true;
        let n = self.stacks.len();
        let mut paid = self.contributed.clone();
        let top = paid.iter().copied().max().unwrap_or(0);
        if let [x] = (0..n).filter(|&i| paid[i] == top).collect::<Vec<_>>()[..] {
            let second = (0..n).filter(|&i| i != x).map(|i| paid[i]).max().unwrap_or(0);
            self.stacks[x] += top - second;
            paid[x] = second;
        }
        let live: Vec<usize> = (0..n).filter(|&i| !self.folded[i]).collect();
        let mut caps: Vec<u32> = Vec::new();
        loop {
            let next = live.iter().map(|&i| paid[i]).filter(|&c| caps.last().is_none_or(|&l| c > l)).min();
            let Some(c) = next else { break };
            caps.push(c);
        }
        let highest = caps.last().copied().unwrap_or(0);
        debug_assert!(!live.is_empty() && paid.iter().all(|&c| c <= highest), "chips above every live contribution");
        let strength = |i: usize| rank(self.holes[i].union(self.board));
        let mut previous = 0;
        for cap in caps {
            let upto = if cap == highest { u32::MAX } else { cap };
            let pot: u32 = paid.iter().map(|&c| c.min(upto) - c.min(previous)).sum();
            let eligible: Vec<usize> = live.iter().copied().filter(|&i| paid[i] >= cap).collect();
            previous = cap;
            if pot == 0 { continue; }
            let best = eligible.iter().map(|&i| strength(i)).max().unwrap_or(0);
            let winners: Vec<usize> = (1..=n).map(|d| (self.button as usize + d) % n)
                .filter(|i| eligible.contains(i) && (!showdown || strength(*i) == best)).collect();
            let each = pot / winners.len() as u32;
            let odd = pot % winners.len() as u32;
            for (j, &i) in winners.iter().enumerate() { self.stacks[i] += each + u32::from((j as u32) < odd); }
        }
    }
    pub fn view(&self, seat: u8) -> SeatView {
        let i = seat as usize;
        SeatView {
            mine: self.hand(seat), board: self.board,
            shown: self.holes.iter().enumerate().map(|(i, &h)| if self.showdown && !self.folded[i] { h } else { CardSet::EMPTY }).collect(),
            stacks: self.stacks.clone(), bets: self.bets.clone(), contributed: self.contributed.clone(), folded: self.folded.clone(),
            turn: self.turn, button: self.button, street: self.street, pot: self.pot(),
            to_call: self.to_call(seat).min(self.stacks.get(i).copied().unwrap_or(0)), min_raise: self.min_raise(),
            max_raise: self.bets.get(i).copied().unwrap_or(0) + self.stacks.get(i).copied().unwrap_or(0), can_raise: self.can_raise(seat), over: self.over,
        }
    }
}

impl Game for Table {
    type Move = Move; type Refusal = Refusal; type Outcome = Outcome;
    fn seats(&self) -> usize { self.stacks.len() }
    fn may_act(&self, seat: u8) -> bool { !self.over && seat == self.turn && (seat as usize) < self.seats() }
    /// All integer raise amounts are legal; callers rendering an amount
    /// picker should use SeatView's bounds instead of enumerating them.
    fn legal_moves(&self, seat: u8) -> Vec<Move> {
        if !self.may_act(seat) { return Vec::new(); }
        let mut moves = vec![Move::Fold, if self.to_call(seat) == 0 { Move::Check } else { Move::Call }];
        if self.can_raise(seat) {
            let max = self.bets[seat as usize] + self.stacks[seat as usize];
            let min = self.min_raise().min(max);
            moves.extend((min..=max).map(Move::RaiseTo));
        }
        moves
    }
    fn check(&self, seat: u8, mv: Move) -> Result<(), Refusal> {
        if self.over { return Err(Refusal::HandOver); }
        if !self.may_act(seat) { return Err(Refusal::NotYourTurn); }
        let i = seat as usize;
        match mv {
            Move::Check if self.to_call(seat) != 0 => Err(Refusal::CannotCheck),
            Move::Call if self.to_call(seat) == 0 => Err(Refusal::CannotCall),
            Move::RaiseTo(amount) => {
                if !self.can_raise(seat) { return Err(Refusal::RaiseNotReopened); }
                let max = self.bets[i] + self.stacks[i];
                if amount <= self.current || amount > max || (amount < self.min_raise() && amount != max) { Err(Refusal::BadRaise) } else { Ok(()) }
            }
            _ => Ok(()),
        }
    }
    fn apply(&mut self, seat: u8, mv: Move) -> Result<Outcome, Refusal> {
        self.check(seat, mv)?;
        let i = seat as usize;
        match mv {
            Move::Fold => self.folded[i] = true,
            Move::Check => {},
            Move::Call => self.pay(seat, self.to_call(seat)),
            Move::RaiseTo(amount) => {
                let raise = amount - self.current;
                self.pay(seat, amount - self.bets[i]);
                // Only a full raise takes one of the round's bets: a short all in
                // neither reopens raising nor uses up the cap (each seat can go
                // all in once a hand, so the moves stay bounded).
                if raise >= self.last_raise { self.last_raise = raise; self.bets_made += 1; }
                self.current = amount;
            }
        }
        self.acted[i] = true; self.faced[i] = self.current;
        self.advance();
        Ok(Outcome { hand_over: self.over })
    }
    fn is_over(&self) -> bool { self.over }
    fn hand(&self, seat: u8) -> CardSet { self.holes.get(seat as usize).copied().unwrap_or_default() }
    fn settlement(&self) -> Option<Settlement> {
        self.over.then(|| Settlement { units: self.stacks.iter().zip(&self.initial).map(|(&end, &start)| end as i32 - start as i32).collect() })
    }
}
