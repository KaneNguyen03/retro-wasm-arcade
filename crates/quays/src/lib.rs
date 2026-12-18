//! Lantern Quays. A roll and a property decision form one turn. Only the
//! host of the simulation supplies randomness. Replays use revealed rolls.
#![no_std]
#![forbid(unsafe_code)]

use proto::{QUAYS_BUILD_SCORE, QUAYS_RENT_SCORE, QUAYS_ROUNDS, QUAYS_SEATS, QUAYS_WIN_SCORE};

pub const STOPS: usize = 32;
pub const START_CASH: u32 = 2_000_000;
pub const SALARY: u32 = 300_000;
pub const MAX_LEVEL: u8 = 3;
pub const ROLLS: usize = 36 * 6;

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
    Beach,
    Fair,
    Airport,
    Chance,
    Tax,
    City(usize),
}

pub fn square(at: usize) -> Square {
    match at % STOPS {
        0 => Square::Start,
        8 => Square::Beach,
        16 => Square::Fair,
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
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Action {
    Move,
    Buy,
    Develop,
    Upgrade,
    Sell,
    Skip,
    Rent(usize),
    Tax,
    Reward,
    Fee,
}

impl Action {
    pub fn cost(self) -> bool {
        matches!(
            self,
            Self::Buy | Self::Develop | Self::Upgrade | Self::Rent(_) | Self::Tax | Self::Fee
        )
    }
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
        self.plies == 2 * QUAYS_ROUNDS * self.seated.count_ones() as u8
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

    pub fn rent(&self, at: usize) -> u32 {
        let Some(p) = self.plots.get(at) else {
            return 0;
        };
        let Some(owner) = p.owner else { return 0 };
        let district = square(at);
        let full = (0..STOPS)
            .filter(|&i| square(i) == district)
            .all(|i| self.plots[i].owner == Some(owner));
        let base = match p.level {
            1 => price(at) / 3,
            2 => price(at),
            _ => price(at) * 2,
        };
        if full {
            base * 2
        } else {
            base
        }
    }

    /// Choose 1 for the primary decision, 2 to decline or sell, 3 to buy with a house.
    pub fn offer(&self, choice: u8) -> Option<Receipt> {
        let roll = self.roll?;
        let seat = self.turn();
        let Player { at, cash, .. } = self.players[seat];
        let p = self.plots[at];
        let cost = price(at);
        let (action, amount) = match (square(at), choice) {
            (Square::Start, 1) => (Action::Reward, 100_000),
            (Square::Beach, 1) => (Action::Reward, 180_000),
            (Square::Fair, 1) => (
                Action::Reward,
                100_000 + 60_000 * self.holdings(seat).count() as u32,
            ),
            (Square::Airport, 1) => (Action::Reward, 250_000),
            (Square::Tax, 1) => (Action::Tax, 120_000),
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
                (Some(s), 2) if s == seat => (Action::Sell, p.resale(at)),
                (Some(_), 1) if p.level < MAX_LEVEL && cash >= cost => (Action::Upgrade, cost),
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
            at,
            action,
            amount,
            sold: 0,
        })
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
            let player = &mut self.players[seat];
            let from = player.at;
            player.at = (from + roll.steps()) % STOPS;
            let amount = if player.at < from { SALARY } else { 0 };
            player.cash += amount;
            self.roll = Some(roll);
            self.plies += 1;
            return Ok(Receipt {
                seat,
                from,
                at: player.at,
                action: Action::Move,
                amount,
                sold: 0,
            });
        }
        let mut r = self.offer(choice).ok_or(Error::Invalid)?;
        match r.action {
            Action::Buy | Action::Develop | Action::Upgrade => {
                self.players[seat].cash -= r.amount;
                self.players[seat].score += QUAYS_BUILD_SCORE;
                self.plots[r.at].owner = Some(seat);
                self.plots[r.at].level += if r.action == Action::Develop { 2 } else { 1 };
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
            Action::Reward => self.players[seat].cash += r.amount,
            Action::Move | Action::Skip => {}
        }
        self.roll = None;
        self.plies += 1;
        Ok(r)
    }

    pub fn bot(&self) -> u8 {
        if self.roll.is_none() {
            return 0;
        }
        let p = self.players[self.turn()];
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
