//! Lantern Quays. A roll and a property decision form one turn. Only the
//! host of the simulation supplies randomness. Replays use revealed rolls.
#![no_std]
#![forbid(unsafe_code)]

#[cfg(test)]
extern crate std;

use proto::{QUAYS_BUILD_SCORE, QUAYS_MAX_PLIES, QUAYS_MAX_SCORE, QUAYS_RENT_SCORE, QUAYS_SEATS, QUAYS_WIN_SCORE};

pub const STOPS: usize = 32;
pub const START_CASH: u32 = 2_000_000;
pub const SALARY: u32 = 500_000;
/// Bare land or a beach is level 1, one to three houses are 2 to 4 and a
/// hotel is 5.
pub const MAX_LEVEL: u8 = 5;
pub const ROLLS: usize = 36 * 6;
pub const AIRPORT: usize = 4;
pub const ISLE: usize = 12;
pub const FESTIVAL: usize = 20;
pub const ISLE_TRIES: u8 = 2;
pub const FERRY_FARE: u32 = 150_000;
pub const AIR_FARE: u32 = 50_000;
pub const FESTIVAL_MAX: u8 = 3;
pub const TAKEOVER: u8 = 4;
/// Build up to two houses in one decision.
pub const HOUSE2: u8 = 5;
/// Build up to three houses in one decision.
pub const HOUSE3: u8 = 6;
/// Leave a lot as it is when it could be upgraded.
pub const KEEP: u8 = 7;
pub const BEACHES: [usize; 4] = [7, 13, 19, 26];
pub const BEACH_PRICE: u32 = 200_000;
pub const HOST: u8 = 32;
pub const FLY: u8 = HOST + STOPS as u8;
pub const CREW: u8 = FLY + STOPS as u8;

const COST: [u32; MAX_LEVEL as usize + 1] = [0, 1, 2, 3, 4, 6];
const RENT_THIRDS: [u32; MAX_LEVEL as usize + 1] = [0, 1, 3, 5, 8, 13];
const BEACH_RENT: [u32; 5] = [0, 50_000, 100_000, 200_000, 400_000];
const BEACH_TAKEOVER: u32 = 3;
const SCORE_CAP: u32 = QUAYS_MAX_SCORE - QUAYS_WIN_SCORE;
const NEVER: u32 = 99;
const RESERVE: u32 = 400_000;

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
    Beach,
}

pub fn square(at: usize) -> Square {
    match at % STOPS {
        0 => Square::Start,
        ISLE => Square::Isle,
        FESTIVAL => Square::Festival,
        AIRPORT => Square::Airport,
        8 | 16 | 24 | 28 => Square::Chance,
        10 | 30 => Square::Tax,
        i if BEACHES.contains(&i) => Square::Beach,
        i => Square::City(i / 4),
    }
}

/// The price of bare land or a beach.
pub fn price(at: usize) -> u32 {
    match square(at) {
        Square::Beach => BEACH_PRICE,
        Square::City(district) => 120_000 + 30_000 * district as u32,
        _ => 0,
    }
}

fn group(d: usize) -> impl Iterator<Item = usize> {
    cities(d * 4, d * 4 + 4)
}

fn side(d: usize) -> impl Iterator<Item = usize> {
    (d * 8..d * 8 + 8).filter(|&i| price(i) > 0)
}

fn cities(from: usize, to: usize) -> impl Iterator<Item = usize> {
    (from..to).filter(|&i| matches!(square(i), Square::City(_)))
}

/// The cities of the colour group that `at` belongs to.
pub fn district(at: usize) -> impl Iterator<Item = usize> {
    let d = match square(at) {
        Square::City(d) => Some(d),
        _ => None,
    };
    d.into_iter().flat_map(group)
}

#[derive(Clone, Copy, Default, Debug, PartialEq, Eq)]
pub struct Plot {
    pub owner: Option<usize>,
    pub level: u8,
}

impl Plot {
    pub fn value(self, at: usize) -> u32 {
        price(at) * COST[usize::from(self.level)]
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
    /// Whether the player has reached Start since the game began.
    pub lapped: bool,
}

impl Player {
    fn earn(&mut self, amount: u32) {
        self.cash = self.cash.saturating_add(amount);
    }
    fn award(&mut self, score: u32) {
        self.score = (self.score + score).min(SCORE_CAP);
    }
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
    /// Every beach on the board.
    Beaches,
    /// The beach and every city on one side, with a house in each city.
    Line,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Receipt {
    pub seat: usize,
    pub from: usize,
    pub at: usize,
    pub action: Action,
    pub amount: u32,
    pub sold: u8,
    /// Bit i marks a property sold automatically to pay this bill.
    pub sold_plots: u32,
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
    plies: u32,
    room: bool,
    closed: bool,
    players: [Player; QUAYS_SEATS],
    plots: [Plot; STOPS],
    festival: Option<(u8, u8)>,
    victor: Option<(u8, Win)>,
}

impl Game {
    /// A game without a round limit, for one device.
    pub fn new(seated: u8) -> Option<Self> {
        if seated.count_ones() < 2 || seated >> QUAYS_SEATS != 0 {
            return None;
        }
        Some(Self {
            seated,
            roll: None,
            plies: 0,
            room: false,
            closed: false,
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

    /// An online game, which stops after `QUAYS_MAX_PLIES` actions.
    pub fn room(seated: u8) -> Option<Self> {
        Self::new(seated).map(|g| Self { room: true, ..g })
    }

    /// The position of an online game after `choices`.
    pub fn replay(seated: u8, rolls: &[u8], choices: &[u8]) -> Option<(Self, Option<Receipt>)> {
        let mut g = Self::room(seated)?;
        if choices.len() > QUAYS_MAX_PLIES as usize || rolls.len() != choices.len().div_ceil(2) {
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
    pub fn plies(&self) -> u32 {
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
    pub fn round(&self) -> u32 {
        self.plies.saturating_sub(u32::from(self.over())) / 2 / self.seated.count_ones() + 1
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
        self.victor.is_some() || self.closed || self.room && self.plies >= QUAYS_MAX_PLIES
    }
    /// Ends the game now, ranked by wealth.
    pub fn close(&mut self) {
        if !self.over() {
            self.closed = true;
            self.roll = None;
        }
    }
    pub fn holdings(&self, s: usize) -> impl Iterator<Item = (usize, Plot)> + '_ {
        self.plots
            .iter()
            .copied()
            .enumerate()
            .filter(move |(_, p)| p.owner == Some(s))
    }
    pub fn worth(&self, s: usize) -> u32 {
        self.holdings(s).fold(self.players[s].cash, |sum, (i, p)| sum.saturating_add(p.value(i)))
    }
    pub fn winners(&self) -> u8 {
        if self.over() {
            self.leaders()
        } else {
            0
        }
    }
    /// The seats ahead now: the victor, or everyone tied for the most wealth.
    pub fn leaders(&self) -> u8 {
        if let Some((s, _)) = self.victor {
            return 1 << s;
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

    fn done(&self, s: usize, at: usize) -> bool {
        self.owns(s, at) && (self.plots[at].level > 1 || square(at) == Square::Beach)
    }

    pub fn beaches(&self, seat: usize) -> usize {
        BEACHES.iter().filter(|&&i| self.owns(seat, i)).count()
    }

    /// The colour groups `seat` owns whole with a house in every city.
    pub fn groups(&self, seat: usize) -> usize {
        (0..8).filter(|&d| group(d).all(|i| self.done(seat, i))).count()
    }

    /// The squares `seat` has ready on its closest side to a win, and how
    /// many that side needs.
    pub fn best_line(&self, seat: usize) -> (usize, usize) {
        (0..4)
            .map(|d| (side(d).filter(|&i| self.done(seat, i)).count(), side(d).count()))
            .min_by_key(|&(have, need)| (need - have, core::cmp::Reverse(have)))
            .unwrap_or_default()
    }

    fn won(&self, s: usize) -> Option<Win> {
        let (have, need) = self.best_line(s);
        if self.beaches(s) == BEACHES.len() {
            Some(Win::Beaches)
        } else if have == need {
            Some(Win::Line)
        } else {
            None
        }
    }

    /// Whether `at` is one of the squares that won the game.
    pub fn winning(&self, at: usize) -> bool {
        at < STOPS && self.victory().is_some_and(|(s, how)| {
            self.done(s, at)
                && match how {
                    Win::Beaches => square(at) == Square::Beach,
                    Win::Line => side(at / 8).all(|i| self.done(s, i)),
                }
        })
    }

    pub fn rent(&self, at: usize) -> u32 {
        let Some(p) = self.plots.get(at) else {
            return 0;
        };
        let Some(owner) = p.owner else { return 0 };
        if square(at) == Square::Beach {
            return BEACH_RENT[self.beaches(owner)];
        }
        let base = price(at) / 3 * RENT_THIRDS[usize::from(p.level)];
        let full = if district(at).all(|i| self.owns(owner, i)) { 2 } else { 1 };
        let boost = match self.festival() {
            Some((f, boost)) if f == at => u32::from(boost),
            _ => 1,
        };
        base * full * boost
    }

    /// Rent if the active seat buys this vacant lot without building.
    pub fn purchase_rent(&self, at: usize) -> u32 {
        if at >= STOPS || price(at) == 0 || self.plots[at].owner.is_some() {
            return 0;
        }
        let mut after = self.clone();
        after.plots[at] = Plot { owner: Some(self.turn()), level: 1 };
        after.rent(at)
    }

    /// The price of taking over `at` from its owner, rent excluded.
    pub fn takeover(&self, at: usize) -> u32 {
        let times = if square(at) == Square::Beach { BEACH_TAKEOVER } else { 2 };
        self.plots.get(at).map_or(0, |p| times * p.value(at))
    }

    fn tax(&self, s: usize) -> u32 {
        let value: u32 = self.holdings(s).map(|(i, p)| p.value(i)).sum();
        (value / 100_000 * 10_000).max(50_000)
    }

    fn raise(&self, seat: usize, at: usize, choice: u8) -> Option<u8> {
        let p = self.plots[at];
        let next = p.level + 1;
        let to = match choice {
            1 => next,
            3 => 2,
            HOUSE2 => 3,
            HOUSE3 => 4,
            _ => return None,
        };
        let top = match square(at) {
            Square::Beach => 1,
            Square::City(_) if !self.players[seat].lapped => 3,
            Square::City(_) => MAX_LEVEL,
            _ => 0,
        };
        let open = p.owner.is_none_or(|o| o == seat);
        let distinct = choice == 1 || to > next;
        (open && distinct && to <= top).then_some(to)
    }

    /// Every choice the decision accepts now: 1 for the primary decision,
    /// 2 to decline, sell or take the ferry, 3, `HOUSE2` and `HOUSE3` to build
    /// straight to one, two or three houses, `TAKEOVER` to pay rent and take
    /// the lot over, `KEEP` to leave an upgradable lot, `HOST + at` to host
    /// the festival on a lot, `FLY + at` to book a flight from the airport or
    /// in place of a fortune, and `CREW + at` to send a building crew from the
    /// festival to a lot beside an own beach.
    pub fn choices(&self) -> impl Iterator<Item = u8> + '_ {
        (1..CREW + STOPS as u8).filter(|&c| self.offer(c).is_some())
    }

    pub fn offer(&self, choice: u8) -> Option<Receipt> {
        let roll = self.roll?;
        let seat = self.turn();
        let Player { at, cash, stuck, .. } = self.players[seat];
        let p = self.plots[at];
        let build = |at: usize, c| {
            let p = self.plots[at];
            let to = Plot { level: self.raise(seat, at, c)?, ..p };
            let cost = to.value(at) - p.value(at);
            (cash >= cost).then_some(cost)
        };
        let mut target = at;
        let (action, amount) = match (square(at), choice) {
            (Square::Start, 1) => (Action::Reward, 100_000),
            (Square::Isle, 1) => (Action::Skip, 0),
            (Square::Isle, 2) if stuck > 0 && cash >= FERRY_FARE => (Action::Ferry, FERRY_FARE),
            (Square::Festival, 1) => (Action::Reward, 100_000),
            (Square::Festival, c) if (HOST..FLY).contains(&c) => {
                target = usize::from(c - HOST);
                if !self.owns(seat, target) || square(target) == Square::Beach {
                    return None;
                }
                (Action::Host, 0)
            }
            (Square::Festival, c) if (CREW..CREW + STOPS as u8).contains(&c) => {
                target = usize::from(c - CREW);
                if !self.owns(seat, target) || !self.owns(seat, BEACHES[target / 8]) {
                    return None;
                }
                (Action::Upgrade, build(target, 1)?)
            }
            (Square::Airport, 1) => (Action::Skip, 0),
            (Square::Airport | Square::Chance, c) if (FLY..CREW).contains(&c) && cash >= AIR_FARE => {
                target = usize::from(c - FLY);
                let lot = self.plots[target];
                let hotel = lot.level == MAX_LEVEL && !self.owns(seat, target);
                if price(target) == 0 || hotel {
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
            (Square::City(_) | Square::Beach, _) => match (p.owner, choice, build(at, choice)) {
                (Some(s), 1, _) if s != seat => (Action::Rent(s), self.rent(at)),
                (Some(s), TAKEOVER, _)
                    if s != seat
                        && p.level < MAX_LEVEL
                        && cash >= self.rent(at) + self.takeover(at) =>
                {
                    (Action::Takeover(s), self.rent(at) + self.takeover(at))
                }
                (Some(s), 2, _) if s == seat => (Action::Sell, p.resale(at)),
                (Some(s), KEEP, _) if s == seat && build(at, 1).is_some() => (Action::Skip, 0),
                (Some(_), _, Some(cost)) => (Action::Upgrade, cost),
                (None, 1, Some(cost)) => (Action::Buy, cost),
                (None, _, Some(cost)) => (Action::Develop, cost),
                (None, 2, _) if build(at, 1).is_some() => (Action::Skip, 0),
                (_, 1, _) => (Action::Skip, 0),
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
            sold_plots: 0,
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
        let amount = if action == Action::Move && player.at < from { SALARY } else { 0 };
        player.lapped |= amount > 0;
        player.earn(amount);
        Receipt {
            seat,
            from,
            at: player.at,
            action,
            amount,
            sold: 0,
            sold_plots: 0,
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
                let choice = if choice >= CREW { 1 } else { choice };
                let level = self.raise(seat, r.at, choice).ok_or(Error::Invalid)?;
                self.players[seat].cash -= r.amount;
                self.players[seat].award(QUAYS_BUILD_SCORE);
                self.plots[r.at] = Plot { owner: Some(seat), level };
            }
            Action::Takeover(owner) => {
                self.players[seat].cash -= r.amount;
                self.players[seat].award(QUAYS_BUILD_SCORE);
                self.players[owner].earn(r.amount);
                self.players[owner].award(QUAYS_RENT_SCORE);
                self.plots[r.at].owner = Some(seat);
            }
            Action::Sell => {
                self.plots[r.at] = Plot::default();
                self.players[seat].earn(r.amount);
            }
            Action::Tax | Action::Fee | Action::Rent(_) => {
                while self.players[seat].cash < r.amount {
                    let short = r.amount - self.players[seat].cash;
                    let sale = self.holdings(seat).min_by_key(|(i, p)| {
                        let value = p.resale(*i);
                        if value >= short { (0, value) } else { (1, u32::MAX - value) }
                    });
                    let Some((i, p)) = sale else { break };
                    r.sold_plots |= 1 << i;
                    self.plots[i] = Plot::default();
                    self.players[seat].earn(p.resale(i));
                    r.sold += 1;
                }
                r.amount = r.amount.min(self.players[seat].cash);
                self.players[seat].cash -= r.amount;
                if let Action::Rent(owner) = r.action {
                    self.players[owner].earn(r.amount);
                    if r.amount > 0 {
                        self.players[owner].award(QUAYS_RENT_SCORE);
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
            Action::Reward => self.players[seat].earn(r.amount),
            Action::Move | Action::Fly | Action::Skip => {}
        }
        if matches!(r.action, Action::Buy | Action::Develop | Action::Upgrade | Action::Takeover(_)) {
            self.victor = self.won(seat).map(|w| (seat as u8, w));
        }
        self.roll = None;
        self.plies += 1;
        Ok(r)
    }

    fn missing(&self, s: usize, at: usize) -> u32 {
        let p = self.plots[at];
        match p.owner {
            _ if self.done(s, at) => 0,
            Some(o) if o != s && p.level == MAX_LEVEL => NEVER,
            Some(o) if o != s => 2 + u32::from(square(at) != Square::Beach && p.level == 1),
            _ => 1,
        }
    }

    fn hope(&self, s: usize) -> i64 {
        let value = |visits| match visits {
            0 | 1 => 2_000_000,
            2 => 500_000,
            3 => 250_000,
            4 => 120_000,
            5 => 50_000,
            6 => 20_000,
            _ => 0,
        };
        let need = |i| self.missing(s, i);
        value(BEACHES.into_iter().map(need).sum())
            + (0..4).map(|d| value(side(d).map(need).sum())).sum::<i64>()
    }

    fn outlook(&self, s: usize) -> i64 {
        if let Some((v, _)) = self.victor {
            return if usize::from(v) == s { i64::MAX } else { i64::MIN };
        }
        let income = |s| self.holdings(s).map(|(i, _)| i64::from(self.rent(i))).sum::<i64>();
        let rivals = || self.seats().filter(move |&o| o != s);
        let visits = i64::from(self.seated.count_ones()) - 1;
        let short = i64::from(RESERVE.saturating_sub(self.players[s].cash));
        i64::from(self.worth(s)) + self.hope(s) - 2 * short
            + (income(s) * visits - rivals().map(income).sum::<i64>()) * 3 / 4
            - rivals().map(|o| self.hope(o)).max().unwrap_or_default()
    }

    fn best(&self, seat: usize, from: impl Iterator<Item = u8>) -> (u8, i64) {
        let mut best = (1, i64::MIN);
        for c in from {
            let mut after = self.clone();
            match after.apply(seat, c, Roll(0)) {
                Ok(r) if r.action != Action::Sell => {}
                _ => continue,
            }
            let v = after.outlook(seat);
            if v > best.1 {
                best = (c, v);
            }
        }
        best
    }

    fn deal(&self, seat: usize) -> (u8, i64) {
        self.best(seat, 1..=KEEP)
    }

    fn flight(&self, seat: usize) -> u8 {
        let stay = self.best(seat, core::iter::once(1)).1;
        let mut best = (1, stay.saturating_add(i64::from(AIR_FARE)));
        for i in 0..STOPS as u8 {
            if self.offer(FLY + i).is_none() {
                continue;
            }
            let mut there = self.clone();
            let p = &mut there.players[seat];
            p.cash -= AIR_FARE;
            p.at = usize::from(i);
            let v = there.deal(seat).1;
            if v > best.1 {
                best = (FLY + i, v);
            }
        }
        best.0
    }

    pub fn bot(&self) -> u8 {
        if self.roll.is_none() {
            return 0;
        }
        let seat = self.turn();
        let p = self.players[seat];
        match square(p.at) {
            Square::Isle if self.offer(2).is_some() && p.cash >= FERRY_FARE + 500_000 => 2,
            Square::Festival => {
                let full = |i| self.festival() == Some((i, FESTIVAL_MAX));
                let host = self
                    .holdings(seat)
                    .filter(|&(i, _)| !full(i) && square(i) != Square::Beach)
                    .max_by_key(|&(i, q)| q.value(i))
                    .map_or(1, |(i, _)| HOST + i as u8);
                self.best(seat, core::iter::once(host).chain(CREW..CREW + STOPS as u8)).0
            }
            Square::Airport | Square::Chance => self.flight(seat),
            Square::City(_) | Square::Beach => self.deal(seat).0,
            _ => 1,
        }
    }
}

#[cfg(test)]
mod tests;
