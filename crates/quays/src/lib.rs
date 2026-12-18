//! Lantern Quays. A roll and a property decision form one turn. Only the
//! host of the simulation supplies randomness. Replays use revealed rolls.
#![no_std]
#![forbid(unsafe_code)]

#[cfg(test)]
extern crate std;

use proto::{QUAYS_BUILD_SCORE, QUAYS_RENT_SCORE, QUAYS_ROUNDS, QUAYS_SEATS, QUAYS_WIN_SCORE};

pub const STOPS: usize = 32;
pub const START_CASH: u32 = 2_000_000;
pub const SALARY: u32 = 300_000;
pub const MAX_LEVEL: u8 = 3;
pub const ROLLS: usize = 36 * 6;
pub const ISLE: usize = 8;
pub const ISLE_TRIES: u8 = 2;
pub const FERRY_FARE: u32 = 150_000;
pub const AIR_FARE: u32 = 50_000;
pub const FESTIVAL_MAX: u8 = 3;
pub const TAKEOVER: u8 = 4;
pub const HOST: u8 = 32;
pub const FLY: u8 = HOST + STOPS as u8;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Roll(u8);

impl Roll {
    pub fn new(n: usize) -> Option<Self> {
        (n < ROLLS).then_some(Self(n as u8))
    }
    pub fn index(self) -> u8 {
        self.0
    }
    pub fn dice(self) -> [u8; 2] {
        [1 + self.0 / 6 % 6, 1 + self.0 % 6]
    }
    pub fn double(self) -> bool {
        let [a, b] = self.dice();
        a == b
    }
    pub fn steps(self) -> usize {
        let [a, b] = self.dice();
        usize::from(a + b)
    }
    pub fn event(self) -> usize {
        self.0 as usize / 36
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Square {
    Start,
    Isle,
    Festival,
    Airport,
    Chance,
    Tax,
    City(usize),
}

pub fn square(at: usize) -> Square {
    match at % STOPS {
        0 => Square::Start,
        ISLE => Square::Isle,
        16 => Square::Festival,
        24 => Square::Airport,
        4 | 12 | 20 | 28 => Square::Chance,
        10 | 30 => Square::Tax,
        i => Square::City(i / 4),
    }
}

pub fn price(at: usize) -> u32 {
    match square(at) {
        Square::City(district) => 120_000 + 30_000 * district as u32,
        _ => 0,
    }
}

fn cities(from: usize, to: usize) -> impl Iterator<Item = usize> {
    (from..to).filter(|&i| matches!(square(i), Square::City(_)))
}

/// The cities of the colour group that `at` belongs to.
pub fn district(at: usize) -> impl Iterator<Item = usize> {
    let d = square(at);
    cities(0, STOPS).filter(move |&i| matches!(d, Square::City(_)) && square(i) == d)
}

#[derive(Clone, Copy, Default, Debug, PartialEq, Eq)]
pub struct Plot {
    pub owner: Option<usize>,
    pub level: u8,
}

impl Plot {
    pub fn value(self, at: usize) -> u32 {
        price(at) * u32::from(self.level)
    }
    fn resale(self, at: usize) -> u32 {
        self.value(at) * 3 / 4
    }
}

#[derive(Clone, Copy, Default, Debug, PartialEq, Eq)]
pub struct Player {
    pub at: usize,
    pub cash: u32,
    score: u32,
    /// Failed rolls left before leaving the isle on any roll.
    pub stuck: u8,
    /// The square a booked flight lands on at the next turn.
    pub flight: Option<u8>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Action {
    Move,
    Fly,
    Buy,
    Develop,
    Upgrade,
    Sell,
    Skip,
    Rent(usize),
    Takeover(usize),
    Tax,
    Reward,
    Fee,
    Ferry,
    Host,
    Flight,
}

impl Action {
    pub fn cost(self) -> bool {
        matches!(
            self,
            Self::Buy
                | Self::Develop
                | Self::Upgrade
                | Self::Rent(_)
                | Self::Takeover(_)
                | Self::Tax
                | Self::Fee
                | Self::Ferry
                | Self::Flight
        )
    }
    pub fn roll(self) -> bool {
        matches!(self, Self::Move | Self::Fly)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Win {
    /// Every city on one side of the board.
    Line,
    /// Three complete colour groups.
    Triple,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Receipt {
    pub seat: usize,
    pub from: usize,
    pub at: usize,
    pub action: Action,
    pub amount: u32,
    pub sold: u8,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Error {
    Invalid,
    Turn,
    Over,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Game {
    seated: u8,
    roll: Option<Roll>,
    plies: u8,
    players: [Player; QUAYS_SEATS],
    plots: [Plot; STOPS],
    festival: Option<(u8, u8)>,
    victor: Option<(u8, Win)>,
}

impl Game {
    pub fn new(seated: u8) -> Option<Self> {
        if seated.count_ones() < 2 || seated >> QUAYS_SEATS != 0 {
            return None;
        }
        Some(Self {
            seated,
            roll: None,
            plies: 0,
            players: core::array::from_fn(|s| Player {
                cash: if seated & (1 << s) != 0 {
                    START_CASH
                } else {
                    0
                },
                ..Player::default()
            }),
            plots: [Plot::default(); STOPS],
            festival: None,
            victor: None,
        })
    }

    pub fn replay(seated: u8, rolls: &[u8], choices: &[u8]) -> Option<(Self, Option<Receipt>)> {
        let mut g = Self::new(seated)?;
        let limit = 2 * QUAYS_ROUNDS as usize * seated.count_ones() as usize;
        if choices.len() > limit || rolls.len() != choices.len().div_ceil(2) {
            return None;
        }
        let mut last = None;
        for (i, &choice) in choices.iter().enumerate() {
            let roll = Roll::new(usize::from(rolls[i / 2]))?;
            last = Some(g.apply(g.turn(), choice, roll).ok()?);
        }
        Some((g, last))
    }

    pub fn roll(&self) -> Option<Roll> {
        self.roll
    }
    pub fn players(&self) -> &[Player; QUAYS_SEATS] {
        &self.players
    }
    pub fn plots(&self) -> &[Plot; STOPS] {
        &self.plots
    }
    pub fn plies(&self) -> u8 {
        self.plies
    }
    /// The square hosting the festival and its rent multiplier.
    pub fn festival(&self) -> Option<(usize, u8)> {
        self.festival.map(|(at, boost)| (usize::from(at), boost))
    }
    /// The seat that ended the game early and how.
    pub fn victory(&self) -> Option<(usize, Win)> {
        self.victor.map(|(s, w)| (usize::from(s), w))
    }
    pub fn seats(&self) -> impl Iterator<Item = usize> + '_ {
        (0..QUAYS_SEATS).filter(|s| self.seated & (1 << s) != 0)
    }
    pub fn round(&self) -> u8 {
        (self.plies / 2 / self.seated.count_ones() as u8 + 1).min(QUAYS_ROUNDS)
    }

    /// Each round starts one occupied seat further around the table.
    pub fn turn(&self) -> usize {
        let count = self.seated.count_ones() as usize;
        let turn = self.plies as usize / 2;
        self.seats()
            .nth((turn + turn / count) % count)
            .unwrap_or_default()
    }
    pub fn over(&self) -> bool {
        self.victor.is_some() || self.plies == 2 * QUAYS_ROUNDS * self.seated.count_ones() as u8
    }
    pub fn close(&mut self) {
        self.plies = 2 * QUAYS_ROUNDS * self.seated.count_ones() as u8;
        self.roll = None;
    }
    pub fn holdings(&self, s: usize) -> impl Iterator<Item = (usize, Plot)> + '_ {
        self.plots
            .iter()
            .copied()
            .enumerate()
            .filter(move |(_, p)| p.owner == Some(s))
    }
    pub fn worth(&self, s: usize) -> u32 {
        self.players[s].cash + self.holdings(s).map(|(i, p)| p.value(i)).sum::<u32>()
    }
    pub fn winners(&self) -> u8 {
        if let Some((s, _)) = self.victor {
            return 1 << s;
        }
        if !self.over() {
            return 0;
        }
        let best = self
            .seats()
            .map(|s| self.worth(s))
            .max()
            .unwrap_or_default();
        self.seats()
            .filter(|&s| self.worth(s) == best)
            .fold(0, |m, s| m | (1 << s))
    }
    pub fn score(&self, s: usize) -> u32 {
        self.players[s].score
            + if self.winners() & (1 << s) != 0 {
                QUAYS_WIN_SCORE
            } else {
                0
            }
    }

    fn owns(&self, s: usize, at: usize) -> bool {
        self.plots[at].owner == Some(s)
    }

    /// Whether `s` would hold the whole colour group of `at` if it held `at`.
    pub fn completes(&self, s: usize, at: usize) -> bool {
        matches!(square(at), Square::City(_)) && district(at).all(|i| i == at || self.owns(s, i))
    }

    fn won(&self, s: usize) -> Option<Win> {
        let owns = |i| self.owns(s, i);
        if (0..4).any(|side| cities(side * 8, side * 8 + 8).all(owns)) {
            return Some(Win::Line);
        }
        let groups = (0..8)
            .filter(|&d| cities(0, STOPS).filter(|&i| square(i) == Square::City(d)).all(owns))
            .count();
        (groups >= 3).then_some(Win::Triple)
    }

    pub fn rent(&self, at: usize) -> u32 {
        let Some(p) = self.plots.get(at) else {
            return 0;
        };
        let Some(owner) = p.owner else { return 0 };
        let base = match p.level {
            1 => price(at) / 3,
            2 => price(at),
            _ => price(at) * 2,
        };
        let full = if district(at).all(|i| self.owns(owner, i)) { 2 } else { 1 };
        let boost = match self.festival() {
            Some((f, boost)) if f == at => u32::from(boost),
            _ => 1,
        };
        base * full * boost
    }

    /// The price of taking over `at` from its owner, rent excluded.
    pub fn takeover(&self, at: usize) -> u32 {
        2 * self.plots[at].value(at)
    }

    fn tax(&self, s: usize) -> u32 {
        let value: u32 = self.holdings(s).map(|(i, p)| p.value(i)).sum();
        (value / 100_000 * 10_000).max(50_000)
    }

    /// Every choice the decision accepts now: 1 for the primary decision,
    /// 2 to decline, sell or take the ferry, 3 to buy with a house, 4 to pay
    /// rent and take the lot over, `HOST + at` to host the festival on a lot
    /// and `FLY + at` to book a flight.
    pub fn choices(&self) -> impl Iterator<Item = u8> + '_ {
        (1..FLY + STOPS as u8).filter(|&c| self.offer(c).is_some())
    }

    pub fn offer(&self, choice: u8) -> Option<Receipt> {
        let roll = self.roll?;
        let seat = self.turn();
        let Player { at, cash, stuck, .. } = self.players[seat];
        let p = self.plots[at];
        let cost = price(at);
        let mut target = at;
        let (action, amount) = match (square(at), choice) {
            (Square::Start, 1) => (Action::Reward, 100_000),
            (Square::Isle, 1) => (Action::Skip, 0),
            (Square::Isle, 2) if stuck > 0 && cash >= FERRY_FARE => (Action::Ferry, FERRY_FARE),
            (Square::Festival, 1) => (Action::Reward, 100_000),
            (Square::Festival, c) if (HOST..FLY).contains(&c) => {
                target = usize::from(c - HOST);
                if !self.owns(seat, target) {
                    return None;
                }
                (Action::Host, 0)
            }
            (Square::Airport, 1) => (Action::Skip, 0),
            (Square::Airport, c) if c >= FLY && cash >= AIR_FARE => {
                target = usize::from(c - FLY);
                if target >= STOPS {
                    return None;
                }
                let open = matches!(square(target), Square::City(_))
                    && self.plots[target].owner.is_none_or(|o| o == seat);
                if !open {
                    return None;
                }
                (Action::Flight, AIR_FARE)
            }
            (Square::Tax, 1) => (Action::Tax, self.tax(seat)),
            (Square::Chance, 1) => match roll.event() {
                0 => (Action::Reward, 250_000),
                1 => (Action::Reward, 150_000),
                2 => (Action::Fee, 80_000),
                3 => (
                    Action::Reward,
                    100_000 + 30_000 * self.holdings(seat).count() as u32,
                ),
                4 => (Action::Fee, 150_000),
                _ => (Action::Reward, 300_000),
            },
            (Square::City(_), _) => match (p.owner, choice) {
                (Some(s), 1) if s != seat => (Action::Rent(s), self.rent(at)),
                (Some(s), TAKEOVER)
                    if s != seat
                        && p.level < MAX_LEVEL
                        && cash >= self.rent(at) + self.takeover(at) =>
                {
                    (Action::Takeover(s), self.rent(at) + self.takeover(at))
                }
                (Some(s), 2) if s == seat => (Action::Sell, p.resale(at)),
                (Some(s), 1) if s == seat && p.level < MAX_LEVEL && cash >= cost => {
                    (Action::Upgrade, cost)
                }
                (None, 1) if cash >= cost => (Action::Buy, cost),
                (None, 2) if cash >= cost => (Action::Skip, 0),
                (None, 3) if cash >= 2 * cost => (Action::Develop, 2 * cost),
                (_, 1) => (Action::Skip, 0),
                _ => return None,
            },
            _ => return None,
        };
        Some(Receipt {
            seat,
            from: at,
            at: target,
            action,
            amount,
            sold: 0,
        })
    }

    fn step(&mut self, seat: usize, roll: Roll) -> Receipt {
        let player = &mut self.players[seat];
        let from = player.at;
        let mut action = Action::Move;
        if let Some(t) = player.flight.take() {
            player.at = usize::from(t);
            action = Action::Fly;
        } else if player.stuck == 0 || roll.double() {
            player.stuck = 0;
            player.at = (from + roll.steps()) % STOPS;
        } else {
            player.stuck -= 1;
        }
        if player.at == ISLE && from != ISLE {
            player.stuck = ISLE_TRIES;
        }
        let amount = if player.at < from { SALARY } else { 0 };
        player.cash += amount;
        Receipt {
            seat,
            from,
            at: player.at,
            action,
            amount,
            sold: 0,
        }
    }

    /// Only a roll (choice 0) consumes the supplied random draw.
    pub fn apply(&mut self, seat: usize, choice: u8, roll: Roll) -> Result<Receipt, Error> {
        if self.over() {
            return Err(Error::Over);
        }
        if self.turn() != seat {
            return Err(Error::Turn);
        }
        if self.roll.is_none() {
            if choice != 0 {
                return Err(Error::Invalid);
            }
            let r = self.step(seat, roll);
            self.roll = Some(roll);
            self.plies += 1;
            return Ok(r);
        }
        let mut r = self.offer(choice).ok_or(Error::Invalid)?;
        match r.action {
            Action::Buy | Action::Develop | Action::Upgrade => {
                self.players[seat].cash -= r.amount;
                self.players[seat].score += QUAYS_BUILD_SCORE;
                self.plots[r.at].owner = Some(seat);
                self.plots[r.at].level += if r.action == Action::Develop { 2 } else { 1 };
            }
            Action::Takeover(owner) => {
                self.players[seat].cash -= r.amount;
                self.players[seat].score += QUAYS_BUILD_SCORE;
                self.players[owner].cash += r.amount;
                self.players[owner].score += QUAYS_RENT_SCORE;
                self.plots[r.at].owner = Some(seat);
            }
            Action::Sell => {
                self.plots[r.at] = Plot::default();
                self.players[seat].cash += r.amount
            }
            Action::Tax | Action::Fee | Action::Rent(_) => {
                while self.players[seat].cash < r.amount {
                    let cheapest = self.holdings(seat).min_by_key(|(i, p)| p.value(*i));
                    let Some((i, p)) = cheapest else { break };
                    self.plots[i] = Plot::default();
                    self.players[seat].cash += p.resale(i);
                    r.sold += 1;
                }
                r.amount = r.amount.min(self.players[seat].cash);
                self.players[seat].cash -= r.amount;
                if let Action::Rent(owner) = r.action {
                    self.players[owner].cash += r.amount;
                    if r.amount > 0 {
                        self.players[owner].score += QUAYS_RENT_SCORE
                    }
                }
            }
            Action::Ferry => {
                self.players[seat].cash -= r.amount;
                self.players[seat].stuck = 0;
            }
            Action::Flight => {
                self.players[seat].cash -= r.amount;
                self.players[seat].flight = Some(r.at as u8);
            }
            Action::Host => {
                let boost = match self.festival {
                    Some((f, b)) if usize::from(f) == r.at => (b + 1).min(FESTIVAL_MAX),
                    _ => 2,
                };
                self.festival = Some((r.at as u8, boost));
            }
            Action::Reward => self.players[seat].cash += r.amount,
            Action::Move | Action::Fly | Action::Skip => {}
        }
        if matches!(r.action, Action::Buy | Action::Develop | Action::Takeover(_)) {
            self.victor = self.won(seat).map(|w| (seat as u8, w));
        }
        self.roll = None;
        self.plies += 1;
        Ok(r)
    }

    fn flight(&self, seat: usize, cash: u32) -> Option<u8> {
        let cash = cash.checked_sub(AIR_FARE)?;
        let best = |pick: &dyn Fn(usize) -> bool| {
            cities(0, STOPS).filter(|&i| pick(i)).max_by_key(|&i| price(i))
        };
        let free = |i: usize| self.plots[i].owner.is_none();
        let near = |i: usize| district(i).any(|j| self.owns(seat, j));
        best(&|i| free(i) && self.completes(seat, i) && cash >= price(i))
            .or_else(|| best(&|i| free(i) && near(i) && cash >= price(i) + 100_000))
            .or_else(|| {
                best(&|i| self.owns(seat, i) && self.plots[i].level < MAX_LEVEL && cash >= price(i) + 200_000)
            })
            .or_else(|| best(&|i| free(i) && cash >= price(i) + 300_000))
            .map(|i| FLY + i as u8)
    }

    pub fn bot(&self) -> u8 {
        if self.roll.is_none() {
            return 0;
        }
        let seat = self.turn();
        let p = self.players[seat];
        match square(p.at) {
            Square::Isle if self.offer(2).is_some() && p.cash >= FERRY_FARE + 500_000 => {
                return 2
            }
            Square::Festival => {
                let full = |i| self.festival() == Some((i, FESTIVAL_MAX));
                let best = self
                    .holdings(seat)
                    .filter(|&(i, _)| !full(i))
                    .max_by_key(|&(i, q)| q.value(i));
                return best.map_or(1, |(i, _)| HOST + i as u8);
            }
            Square::Airport => return self.flight(seat, p.cash).unwrap_or(1),
            Square::City(_) if self.offer(TAKEOVER).is_some() => {
                let mut after = self.clone();
                after.plots[p.at].owner = Some(seat);
                let cost = self.offer(TAKEOVER).map_or(0, |r| r.amount);
                let near = district(p.at).any(|i| self.owns(seat, i));
                let hosted = self.festival().is_some_and(|(f, _)| f == p.at);
                if self.completes(seat, p.at)
                    || after.won(seat).is_some()
                    || (near || hosted) && p.cash >= cost + 400_000
                {
                    return TAKEOVER;
                }
            }
            _ => {}
        }
        if self.offer(3).is_some_and(|r| p.cash >= r.amount + 250_000) {
            return 3;
        }
        if self.offer(1).is_some_and(|r| {
            r.action == Action::Buy && p.cash < r.amount + 100_000 && self.round() < QUAYS_ROUNDS
        }) {
            return 2;
        }
        1
    }
}

#[cfg(test)]
mod tests;
