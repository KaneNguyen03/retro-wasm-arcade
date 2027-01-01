//! The rules of the property board game and the bots that play them. There is
//! no clock and no randomness here: the caller supplies every roll.

pub mod steps;

/// Goes up with any change to what a step, a chance or a square does. A table and
/// a page play together only on the same version.
pub const VERSION: u32 = 2;

pub const SEATS: usize = 4;
pub const STOPS: usize = 32;
pub const START_CASH: u32 = 2_000_000;
pub const SALARY: u32 = 500_000;
pub const START_BONUS: u32 = 100_000;
pub const FAIR_FEE: u32 = 50_000;
pub const NO_TARGET: u32 = 150_000;
pub const CARD_CASH: u32 = 300_000;
pub const FERRY_FARE: u32 = 150_000;
pub const AIR_FARE: u32 = 50_000;
pub const ISLE_TRIES: u8 = 2;
pub const FAIR_MAX: u8 = 5;
/// The tax on buying a square back from its owner, in percent of its value.
pub const TAKEOVER_TAX: u32 = 25;

/// A city is House 1 to 3 (levels 2 to 4) or a hotel (5). Level 1 is bare land,
/// which only a Leaky Roof leaves behind. A beach is always level 1.
pub const HOTEL: u8 = 5;

pub const ISLE: usize = 8;
pub const FAIR: usize = 16;
pub const AIRPORT: usize = 24;
/// One beach in the middle of each side; it splits the side into two groups.
pub const BEACHES: [usize; 4] = [4, 12, 20, 28];
/// How many whole groups win the game.
pub const WINNING_GROUPS: usize = 3;

/// The main action of a square: buy, build, pay, draw the card or carry on.
pub const MAIN: u8 = 1;
/// Leave a lot as it is, or pay the ferry and leave the isle by the same roll.
pub const OTHER: u8 = 2;
/// Buy a ticket at the airport.
pub const TICKET: u8 = 3;
pub const TAKEOVER: u8 = 4;
/// Challenge the owner of the square to a duel. Never a choice of
/// [`Game::offer`]: it is taken only as [`steps::Step::Duel`], with both picks.
pub const DUEL: u8 = 6;
/// `HOST + square` hosts the Street Fair there, or builds there from Start.
pub const HOST: u8 = 32;
const LAST: u8 = HOST + STOPS as u8;

pub const ROLLS: usize = 36 * 9 * 12;

/// Bit 4 of the seats of [`Game::dealt`]: a game with craft charms and duels.
pub const CHARMED: u32 = 1 << 4;

/// The craft charms, 0 to 4: Búa, Lưới, Đèn, Trống, Quạt.
pub const CHARMS: usize = 5;
/// The picks of a duel. A strike breaks a feint, a feint slips past a guard, a
/// guard stops a strike.
pub const STRIKE: u8 = 1;
pub const GUARD: u8 = 2;
pub const FEINT: u8 = 3;

/// Whether pick `a` wins against pick `b`.
pub fn pick_beats(a: u8, b: u8) -> bool {
    matches!((a, b), (STRIKE, FEINT) | (FEINT, GUARD) | (GUARD, STRIKE))
}

/// Whether charm `a` wins against charm `b` when the picks are the same: each
/// charm beats the next two round the ring of five and loses to the two before it.
pub fn charm_beats(a: u8, b: u8) -> bool {
    let ahead = (usize::from(b) + CHARMS - usize::from(a) % CHARMS) % CHARMS;
    ahead == 1 || ahead == 2
}

const BEACH_PRICE: u32 = 300_000;
const COST: [u32; 6] = [0, 1, 2, 3, 4, 5];
const RENT_THIRDS: [u32; 6] = [0, 1, 3, 5, 8, 13];
/// Rent of every beach of an owner, by how many the owner has.
pub const BEACH_RENT: [u32; 5] = [0, 50_000, 100_000, 200_000, 400_000];
const NEVER: u32 = 99;
const RESERVE: u32 = 400_000;
const TEMPO: i64 = 500_000;

const LANDED: Roll = Roll(0);
const INVITATION: usize = 3;
const CONTEST: usize = 4;

/// Two dice, a chance card and the luck of a contest in one number.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Roll(u16);

impl Roll {
    pub fn new(n: usize) -> Option<Self> {
        (n < ROLLS).then_some(Self(n as u16))
    }
    pub fn dice(self) -> [u8; 2] {
        [1 + (self.0 / 6 % 6) as u8, 1 + (self.0 % 6) as u8]
    }
    /// The only roll that leaves the isle free of charge.
    pub fn double_six(self) -> bool {
        self.dice() == [6, 6]
    }
    pub fn steps(self) -> usize {
        let [a, b] = self.dice();
        usize::from(a + b)
    }
    pub fn card(self) -> usize {
        usize::from(self.0) / 36 % 9
    }
    fn luck(self) -> usize {
        usize::from(self.0) / 324
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Square {
    Start,
    Isle,
    Fair,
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
        FAIR => Square::Fair,
        AIRPORT => Square::Airport,
        7 | 13 | 19 | 26 => Square::Chance,
        10 | 30 => Square::Tax,
        i if BEACHES.contains(&i) => Square::Beach,
        i => Square::City(i / 4),
    }
}

/// The unit price of a square; a city's levels cost multiples of it. It rises
/// with every group on the way round from Start.
pub fn price(at: usize) -> u32 {
    match square(at) {
        Square::Beach => BEACH_PRICE,
        Square::City(d) => 120_000 + 30_000 * d as u32,
        _ => 0,
    }
}

/// What a square is worth at `level`: everything spent on it so far.
pub fn value(at: usize, level: u8) -> u32 {
    price(at) * COST[usize::from(level)]
}

/// Rent of a city at `level`, before any doubling.
pub fn base_rent(at: usize, level: u8) -> u32 {
    price(at) / 3 * RENT_THIRDS[usize::from(level)]
}

fn side(d: usize) -> impl Iterator<Item = usize> {
    (d * 8..d * 8 + 8).filter(|&i| price(i) > 0)
}

fn cities(n: usize) -> impl Iterator<Item = usize> {
    (n * 4..n * 4 + 4).filter(|&i| matches!(square(i), Square::City(_)))
}

/// The group that `at` belongs to; nothing for a square that is no city.
pub fn group(at: usize) -> impl Iterator<Item = usize> {
    cities(at / 4).filter(move |_| matches!(square(at), Square::City(_)))
}

#[derive(Clone, Copy, Default, Debug, PartialEq, Eq)]
pub struct Plot {
    pub owner: Option<usize>,
    pub level: u8,
}

#[derive(Clone, Copy, Default, Debug, PartialEq, Eq)]
pub struct Player {
    pub at: usize,
    pub cash: u32,
    /// Failed rolls left before any roll leaves the isle.
    pub stuck: u8,
    /// Holds a ticket: the next turn may begin with a flight instead of a roll.
    pub flight: bool,
    pub guard: bool,
    /// The craft charm held, of [`CHARMS`]; everyone sees it.
    pub charm: Option<u8>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Action {
    Move,
    Fly,
    Buy,
    Build,
    Skip,
    Rent(usize),
    Takeover(usize),
    Tax,
    Reward,
    Ferry,
    Host,
    Flight,
    Card,
    /// A duel with the owner of the square; `amount` is what the loser paid.
    Duel(usize),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Win {
    Beaches,
    Side,
    LastStanding,
    Groups,
    /// The richest once [`steps::STEP_CAP`] stopped the game.
    Worth,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Hit {
    /// Nobody to aim at: the player takes `NO_TARGET`.
    Missed,
    Done,
    /// A Lucky Clover stopped it.
    Blocked,
}

/// What a chance card did.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Drawn {
    pub card: usize,
    /// The square or the seat it was aimed at.
    pub target: Option<usize>,
    /// The square an invited player is brought to.
    pub lot: Option<usize>,
    pub hit: Hit,
    /// Who paid whom, and how much.
    pub paid: Option<(usize, usize, u32)>,
    /// The rent the invited player owed.
    pub due: u32,
    /// The squares the invited player sold to pay.
    pub sold: u32,
}

/// What settled a duel.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Settled {
    /// The picks were different.
    Pick,
    /// The same pick, different charms.
    Charm,
    /// The same pick and the same charm: one draw.
    Draw,
}

/// A duel that was fought, with the owner in [`Action::Duel`]. The first of each
/// pair is the challenger's.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Duel {
    pub picks: [u8; 2],
    pub charms: [u8; 2],
    /// Whether the challenger won.
    pub won: bool,
    pub by: Settled,
}

/// A person's own aim for a card; the bots' pick is used where it is empty.
#[derive(Clone, Copy, Default, Debug, PartialEq, Eq)]
pub struct Aim {
    pub target: Option<usize>,
    pub lot: Option<usize>,
}

/// A bill that is more than the cash of the one who has to pay it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Dues {
    pub seat: usize,
    pub bill: u32,
    pub short: u32,
    /// The squares the rules would sell for it.
    pub sold: u32,
    /// Whether selling everything covers it, so that there is something to choose.
    pub open: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Receipt {
    pub seat: usize,
    pub from: usize,
    pub at: usize,
    pub action: Action,
    pub amount: u32,
    /// Bit i marks a square sold to pay this bill.
    pub sold: u32,
    pub drawn: Option<Drawn>,
    /// The charm drawn on the way past Start.
    pub charm: Option<u8>,
    pub duel: Option<Duel>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Game {
    alive: u8,
    order: [usize; SEATS],
    turn: usize,
    roll: Option<Roll>,
    plies: u32,
    steps: u32,
    players: [Player; SEATS],
    plots: [Plot; STOPS],
    fair: Option<(usize, u8)>,
    held: u8,
    road_works: Option<(usize, u32)>,
    victor: Option<(usize, Win)>,
    charms: bool,
}

impl Game {
    pub fn new(seats: usize, first: usize) -> Option<Self> {
        if !(2..=SEATS).contains(&seats) || first >= seats {
            return None;
        }
        Self::seated((1 << seats) - 1)?.in_order(core::array::from_fn(|k| if k < seats { (first + k) % seats } else { k }))
    }

    /// A game for the seats marked in `mask`, two or more, in the order of their
    /// numbers; the other seats hold nothing and never play.
    pub fn seated(mask: u8) -> Option<Self> {
        if mask >> SEATS != 0 || mask.count_ones() < 2 {
            return None;
        }
        let mut order: [usize; SEATS] = core::array::from_fn(|k| k);
        order.sort_unstable_by_key(|&s| (mask >> s & 1 == 0, s));
        Some(Self {
            alive: mask,
            order,
            turn: order[0],
            roll: None,
            plies: 0,
            steps: 0,
            players: core::array::from_fn(|s| Player {
                cash: if mask >> s & 1 == 1 { START_CASH } else { 0 },
                ..Player::default()
            }),
            plots: [Plot::default(); STOPS],
            fair: None,
            held: 0,
            road_works: None,
            victor: None,
            charms: false,
        })
    }

    /// A game for the seats in bits 0 to 3 of `mask`, as [`Game::seated`], with
    /// craft charms and duels if bit 4 ([`CHARMED`]) is set. Nothing for any
    /// other bit.
    pub fn dealt(mask: u32) -> Option<Self> {
        let game = Self::seated(u8::try_from(mask & !CHARMED).ok()?)?;
        Some(if mask & CHARMED == 0 { game } else { game.with_charms() })
    }

    /// The same game with the turns in another order, as the opening rolls decide.
    pub fn in_order(mut self, order: [usize; SEATS]) -> Option<Self> {
        let seats = self.alive.count_ones() as usize;
        let fits = (0..SEATS).all(|s| order.contains(&s)) && order[..seats].iter().all(|&s| self.alive >> s & 1 == 1);
        self.order = order;
        self.turn = order[0];
        fits.then_some(self)
    }

    /// The same game with craft charms and duels: [`steps::Step::Roll`] then
    /// draws a charm for whoever passes Start, and [`Game::duel`] may open.
    /// Without it nothing of either exists, as in every game before them.
    pub fn with_charms(mut self) -> Self {
        self.charms = true;
        self
    }
    /// Whether this game has craft charms and duels.
    pub fn charmed(&self) -> bool {
        self.charms
    }

    /// The seats in the order they play; those not dealt in come last.
    pub fn order(&self) -> [usize; SEATS] {
        self.order
    }
    pub fn turn(&self) -> usize {
        self.turn
    }
    pub fn roll(&self) -> Option<Roll> {
        self.roll
    }
    pub fn plies(&self) -> u32 {
        self.plies
    }
    pub fn players(&self) -> &[Player; SEATS] {
        &self.players
    }
    pub fn plots(&self) -> &[Plot; STOPS] {
        &self.plots
    }
    /// The multiplier of the next Street Fair: 2, then one more each time.
    pub fn next_fair(&self) -> u8 {
        self.held.saturating_add(2).min(FAIR_MAX)
    }
    /// The square hosting the Street Fair and how it multiplies the rent.
    pub fn fair(&self) -> Option<(usize, u8)> {
        self.fair
    }
    pub fn road_works(&self) -> Option<usize> {
        self.road_works.filter(|&(_, until)| self.plies < until).map(|(i, _)| i)
    }
    pub fn victory(&self) -> Option<(usize, Win)> {
        self.victor
    }
    pub fn over(&self) -> bool {
        self.victor.is_some()
    }
    pub fn seats(&self) -> impl Iterator<Item = usize> + '_ {
        (0..SEATS).filter(|s| self.alive >> s & 1 == 1)
    }
    pub fn holdings(&self, s: usize) -> impl Iterator<Item = usize> + '_ {
        (0..STOPS).filter(move |&i| self.owns(s, i))
    }
    pub fn worth(&self, s: usize) -> u32 {
        self.holdings(s).fold(self.players[s].cash, |n, i| n.saturating_add(value(i, self.plots[i].level)))
    }
    pub fn beaches(&self, s: usize) -> usize {
        BEACHES.iter().filter(|&&i| self.owns(s, i)).count()
    }

    fn owns(&self, s: usize, at: usize) -> bool {
        self.plots[at].owner == Some(s)
    }

    fn done(&self, s: usize, at: usize) -> bool {
        self.owns(s, at) && (self.plots[at].level > 1 || square(at) == Square::Beach)
    }

    /// The squares `s` has ready on its best side, and how many that side needs.
    pub fn best_side(&self, s: usize) -> (usize, usize) {
        (0..4)
            .map(|d| (side(d).filter(|&i| self.done(s, i)).count(), side(d).count()))
            .min_by_key(|&(have, need)| (need - have, core::cmp::Reverse(have)))
            .unwrap_or_default()
    }

    /// The whole groups of `s`, and the cities it still lacks for three of them.
    /// A group is whole when all its cities are owned, as for the rent: bare
    /// land counts here, although a side needs a house in every city.
    pub fn groups(&self, s: usize) -> (usize, usize) {
        let mut lacking: [usize; 8] = core::array::from_fn(|n| cities(n).filter(|&i| !self.owns(s, i)).count());
        lacking.sort_unstable();
        (lacking.iter().filter(|&&n| n == 0).count(), lacking[..WINNING_GROUPS].iter().sum())
    }

    fn won(&self, s: usize) -> Option<(usize, Win)> {
        let (have, need) = self.best_side(s);
        if self.beaches(s) == BEACHES.len() {
            Some((s, Win::Beaches))
        } else if have == need {
            Some((s, Win::Side))
        } else if self.groups(s).1 == 0 {
            Some((s, Win::Groups))
        } else {
            None
        }
    }

    /// Whether `at` is one of the squares that won the game.
    pub fn winning(&self, at: usize) -> bool {
        match self.victor {
            Some((s, Win::Beaches)) => self.owns(s, at) && square(at) == Square::Beach,
            Some((s, Win::Side)) => self.owns(s, at) && side(at / 8).all(|i| self.done(s, i)),
            Some((s, Win::Groups)) => self.owns(s, at) && self.grouped(at),
            _ => false,
        }
    }

    pub fn rent(&self, at: usize) -> u32 {
        let p = self.plots[at];
        let Some(owner) = p.owner else { return 0 };
        if self.road_works() == Some(at) {
            return 0;
        }
        if square(at) == Square::Beach {
            return BEACH_RENT[self.beaches(owner)];
        }
        let both = if self.grouped(at) { 2 } else { 1 };
        let fair = self.fair.filter(|&(i, _)| i == at).map_or(1, |(_, n)| u32::from(n));
        base_rent(at, p.level) * both * fair
    }

    /// Whether one player owns the whole group of `at`, which doubles its rent.
    pub fn grouped(&self, at: usize) -> bool {
        let owner = self.plots[at].owner;
        owner.is_some() && matches!(square(at), Square::City(_)) && group(at).all(|i| self.plots[i].owner == owner)
    }

    /// The owner the active player may challenge to a duel now, instead of
    /// paying the rent: both hold a charm, the square is no hotel and has a rent.
    pub fn duel(&self) -> Option<usize> {
        self.roll?;
        if self.over() || !self.charms {
            return None;
        }
        let seat = self.turn;
        let at = self.players[seat].at;
        let owner = self.plots[at].owner.filter(|&o| o != seat)?;
        let armed = self.players[seat].charm.is_some() && self.players[owner].charm.is_some();
        (armed && self.plots[at].level < HOTEL && self.rent(at) > 0).then_some(owner)
    }

    /// What a challenger who loses the duel at `at` pays: the rent and half of
    /// it again. Every rent is a multiple of 10,000, so the half is exact.
    pub fn duel_rent(&self, at: usize) -> u32 {
        let rent = self.rent(at);
        rent.saturating_add(rent / 2)
    }

    /// What a visitor pays to buy `at` from its owner: the rent first, then what
    /// was spent on it, both to the owner, and the tax, which goes to the bank.
    pub fn takeover(&self, at: usize) -> u32 {
        self.rent(at) + value(at, self.plots[at].level) / 100 * (100 + TAKEOVER_TAX)
    }

    /// What the bank pays for `at` when its owner is short of cash.
    pub fn sale(&self, at: usize) -> u32 {
        value(at, self.plots[at].level) * 3 / 4
    }

    /// The one level the active player may add here, and its cost. A visit
    /// never adds more than one: House 1, 2, 3, then the hotel.
    pub fn next_level(&self, seat: usize, at: usize) -> Option<(u8, u32)> {
        let p = self.plots[at];
        let to = match (square(at), p.owner) {
            (Square::Beach, None) => 1,
            (Square::City(_), None) => 2,
            (Square::City(_), Some(o)) if o == seat && p.level < HOTEL => p.level + 1,
            _ => return None,
        };
        Some((to, value(at, to) - value(at, p.level)))
    }

    /// The rent `seat` would earn at `at` with a building of `level`.
    pub fn rent_at(&self, seat: usize, at: usize, level: u8) -> u32 {
        let mut then = self.clone();
        then.plots[at] = Plot { owner: Some(seat), level };
        then.rent(at)
    }

    fn tax(&self, s: usize) -> u32 {
        let land = self.worth(s) - self.players[s].cash;
        (land / 100_000 * 10_000).max(50_000)
    }

    pub fn choices(&self) -> impl Iterator<Item = u8> + '_ {
        (1..LAST).filter(|&c| self.offer(c).is_some())
    }

    /// What `choice` would do now, if it is open.
    pub fn offer(&self, choice: u8) -> Option<Receipt> {
        let roll = self.roll?;
        let seat = self.turn;
        let Player { at, cash, stuck, .. } = self.players[seat];
        let mut target = at;
        let (action, amount) = match (square(at), choice) {
            (Square::Start, MAIN) => (Action::Reward, START_BONUS),
            (Square::Start, HOST..LAST) => {
                target = usize::from(choice - HOST);
                let (_, cost) = self.next_level(seat, target).filter(|n| self.owns(seat, target) && cash >= n.1)?;
                (Action::Build, cost)
            }
            (Square::Isle | Square::Airport | Square::Fair, MAIN) => (Action::Skip, 0),
            (Square::Isle, OTHER) if stuck < ISLE_TRIES && cash >= FERRY_FARE => {
                target = (at + roll.steps()) % STOPS;
                (Action::Ferry, FERRY_FARE)
            }
            (Square::Fair, HOST..LAST) if cash >= FAIR_FEE => {
                target = usize::from(choice - HOST);
                if !self.owns(seat, target) || square(target) == Square::Beach {
                    return None;
                }
                (Action::Host, FAIR_FEE)
            }
            (Square::Tax, MAIN) => (Action::Tax, self.tax(seat)),
            (Square::Chance, MAIN) => (Action::Card, 0),
            (Square::Airport, TICKET) if cash >= AIR_FARE && self.destinations(seat) != 0 => (Action::Flight, AIR_FARE),
            (Square::City(_) | Square::Beach, _) => match self.plots[at].owner {
                Some(o) if o != seat => match choice {
                    MAIN => (Action::Rent(o), self.rent(at)),
                    TAKEOVER if self.plots[at].level < HOTEL => {
                        let bill = self.takeover(at);
                        if cash < bill {
                            return None;
                        }
                        (Action::Takeover(o), bill)
                    }
                    _ => return None,
                },
                owner => match (choice, self.next_level(seat, at).filter(|n| cash >= n.1)) {
                    (MAIN, Some((_, cost))) if owner.is_none() => (Action::Buy, cost),
                    (MAIN, Some((_, cost))) => (Action::Build, cost),
                    (MAIN, None) | (OTHER, Some(_)) => (Action::Skip, 0),
                    _ => return None,
                },
            },
            _ => return None,
        };
        Some(Receipt { seat, from: at, at: target, action, amount, sold: 0, drawn: None, charm: None, duel: None })
    }

    /// Rolls the dice. A ticket that was not used by now is thrown away.
    pub fn start(&mut self, roll: Roll) -> Option<Receipt> {
        if self.over() || self.roll.is_some() {
            return None;
        }
        let seat = self.turn;
        let player = &mut self.players[seat];
        let from = player.at;
        player.flight = false;
        if player.stuck == 0 || roll.double_six() {
            player.stuck = 0;
            player.at = (from + roll.steps()) % STOPS;
        } else {
            player.stuck -= 1;
        }
        if player.at == ISLE && from != ISLE {
            player.stuck = ISLE_TRIES;
        }
        let amount = if player.at < from { SALARY } else { 0 };
        player.cash = player.cash.saturating_add(amount);
        let at = player.at;
        self.roll = Some(roll);
        self.plies += 1;
        Some(Receipt { seat, from, at, action: Action::Move, amount, sold: 0, drawn: None, charm: None, duel: None })
    }

    /// Rolls as [`Game::start`] and, in a game with charms, gives `charm` to a
    /// player who passes Start. Nothing for a charm that does not exist.
    pub fn start_with(&mut self, roll: Roll, charm: u8) -> Option<Receipt> {
        if usize::from(charm) >= CHARMS {
            return None;
        }
        let mut r = self.start(roll)?;
        if self.charms && r.amount > 0 {
            self.players[r.seat].charm = Some(charm);
            r.charm = Some(charm);
        }
        Some(r)
    }

    fn destinations(&self, seat: usize) -> u32 {
        (0..STOPS)
            .filter(|&i| price(i) > 0 && self.plots[i].owner.is_none_or(|o| o == seat))
            .fold(0, |m, i| m | 1 << i)
    }

    /// Where the active player may fly now: nowhere without a ticket, or once
    /// the turn has begun.
    pub fn flights(&self) -> u32 {
        if self.over() || self.roll.is_some() || !self.players[self.turn].flight {
            return 0;
        }
        self.destinations(self.turn)
    }

    /// Begins the turn with a flight to `to`, or to the bot's pick, instead of
    /// a roll. It pays no salary.
    pub fn depart(&mut self, to: Option<usize>) -> Option<Receipt> {
        let open = self.flights();
        let seat = self.turn;
        let at = match to {
            Some(i) => Some(i).filter(|&i| i < STOPS && open >> i & 1 == 1)?,
            None => self.pick(seat, open)?.0,
        };
        let player = &mut self.players[seat];
        let from = player.at;
        player.flight = false;
        player.stuck = 0;
        player.at = at;
        self.roll = Some(LANDED);
        self.plies += 1;
        Some(Receipt { seat, from, at, action: Action::Fly, amount: 0, sold: 0, drawn: None, charm: None, duel: None })
    }

    fn pick(&self, seat: usize, open: u32) -> Option<(usize, i64)> {
        (0..STOPS)
            .filter(|&i| open >> i & 1 == 1)
            .map(|i| {
                let mut there = self.clone();
                there.roll = Some(LANDED);
                there.players[seat].at = i;
                (i, there.deal(seat).1)
            })
            .max_by_key(|&(_, v)| v)
    }

    /// The bill that `choice` would hand to someone short of cash.
    pub fn dues(&self, choice: u8, aim: Aim) -> Option<Dues> {
        let offer = self.offer(choice)?;
        if !matches!(offer.action, Action::Rent(_) | Action::Tax | Action::Card) {
            return None;
        }
        let r = self.clone().decide(choice, aim, 0)?;
        let (seat, bill, sold) = match r.drawn {
            Some(d) => (d.paid.filter(|_| d.lot.is_some())?.0, d.due, d.sold),
            None => (r.seat, offer.amount, r.sold),
        };
        let cash = self.players[seat].cash;
        let all: u32 = self.holdings(seat).map(|i| self.sale(i)).sum();
        (cash < bill).then(|| Dues { seat, bill, short: bill - cash, sold, open: cash + all >= bill })
    }

    fn sale_of(&self, choice: u8, aim: Aim, sell: u32) -> Option<u32> {
        if sell == 0 {
            return Some(0);
        }
        let d = self.dues(choice, aim)?;
        if !d.open {
            return Some(0);
        }
        let lots = || (0..STOPS).filter(|&i| sell >> i & 1 == 1);
        (lots().all(|i| self.owns(d.seat, i)) && lots().map(|i| self.sale(i)).sum::<u32>() >= d.short).then_some(sell)
    }

    /// Carries out `choice`. A Balloon Ride card and the ferry leave the turn open:
    /// the player decides again on the new square. `sell` marks the squares the
    /// payer of a bill gives up when the cash is short; 0 leaves them to the rules.
    pub fn decide(&mut self, choice: u8, aim: Aim, sell: u32) -> Option<Receipt> {
        if self.over() {
            return None;
        }
        let sell = self.sale_of(choice, aim, sell)?;
        let mut r = self.offer(choice)?;
        let seat = r.seat;
        let roll = self.roll?;
        match r.action {
            Action::Buy | Action::Build => {
                let (level, cost) = self.next_level(seat, r.at)?;
                self.players[seat].cash -= cost;
                self.plots[r.at] = Plot { owner: Some(seat), level };
                self.victor = self.won(seat);
            }
            Action::Takeover(owner) => {
                self.players[seat].cash -= r.amount;
                self.earn(owner, self.rent(r.at) + value(r.at, self.plots[r.at].level));
                self.plots[r.at].owner = Some(seat);
                self.victor = self.won(seat);
            }
            Action::Tax => (r.amount, r.sold) = self.bill(seat, None, r.amount, sell),
            Action::Rent(owner) => (r.amount, r.sold) = self.bill(seat, Some(owner), r.amount, sell),
            Action::Ferry => {
                let player = &mut self.players[seat];
                player.cash -= r.amount;
                player.stuck = 0;
                player.at = r.at;
                return Some(r);
            }
            Action::Flight => {
                self.players[seat].cash -= r.amount;
                self.players[seat].flight = true;
            }
            Action::Host => {
                self.players[seat].cash -= r.amount;
                self.fair = Some((r.at, self.next_fair()));
                self.held = self.held.saturating_add(1);
            }
            Action::Card => {
                r.drawn = Some(self.play(seat, roll, aim, sell));
                if self.players[seat].at != r.from {
                    return Some(r);
                }
            }
            Action::Reward => self.earn(seat, r.amount),
            Action::Move | Action::Fly | Action::Skip | Action::Duel(_) => {}
        }
        self.pass(seat)?;
        Some(r)
    }

    fn pass(&mut self, seat: usize) -> Option<()> {
        self.roll = None;
        self.plies += 1;
        if !self.over() {
            let now = self.order.iter().position(|&s| s == seat)?;
            self.turn = (1..=SEATS).map(|k| self.order[(now + k) % SEATS]).find(|s| self.alive >> s & 1 == 1)?;
        }
        Some(())
    }

    fn earn(&mut self, seat: usize, n: u32) {
        let cash = &mut self.players[seat].cash;
        *cash = cash.saturating_add(n);
    }

    fn sell(&mut self, seat: usize, at: usize) {
        self.earn(seat, self.sale(at));
        self.vacate(at);
    }

    fn bill(&mut self, seat: usize, to: Option<usize>, due: u32, mut sold: u32) -> (u32, u32) {
        for i in (0..STOPS).filter(|&i| sold >> i & 1 == 1) {
            self.sell(seat, i);
        }
        while self.players[seat].cash < due {
            let short = due - self.players[seat].cash;
            let Some(i) = self.holdings(seat).min_by_key(|&i| {
                let v = self.sale(i);
                if v >= short { (0, v) } else { (1, u32::MAX - v) }
            }) else {
                break;
            };
            self.sell(seat, i);
            sold |= 1 << i;
        }
        let paid = due.min(self.players[seat].cash);
        self.players[seat].cash -= paid;
        if let Some(o) = to {
            self.earn(o, paid);
        }
        if paid < due {
            self.alive &= !(1 << seat);
            self.players[seat].charm = None;
            for i in 0..STOPS {
                if self.owns(seat, i) {
                    self.vacate(i);
                }
            }
            if self.alive.count_ones() == 1 {
                self.victor = Some((self.alive.trailing_zeros() as usize, Win::LastStanding));
            }
        }
        (paid, sold)
    }

    fn vacate(&mut self, at: usize) {
        self.plots[at] = Plot::default();
        if self.fair.is_some_and(|(i, _)| i == at) {
            self.fair = None;
        }
        if self.road_works.is_some_and(|(i, _)| i == at) {
            self.road_works = None;
        }
    }

    /// The squares (bits 0 to 31) or seats (bits 0 to 3) `card` may be aimed at.
    pub fn targets(&self, seat: usize, card: usize) -> u32 {
        let lots = |ok: &dyn Fn(usize, Plot) -> bool| {
            (0..STOPS).filter(|&i| price(i) > 0 && ok(i, self.plots[i])).fold(0, |m, i| m | 1 << i)
        };
        let others = |ok: &dyn Fn(&Player) -> bool| {
            self.seats().filter(|&o| o != seat && ok(&self.players[o])).fold(0, |m, o| m | 1 << o)
        };
        let theirs = |p: Plot| p.owner.is_some_and(|o| o != seat);
        match card {
            0 => lots(&|_, p| p.owner != Some(seat) && p.level != HOTEL),
            1 => lots(&|i, p| theirs(p) && (2..HOTEL).contains(&p.level) && square(i) != Square::Beach),
            2 => others(&|p| p.at != ISLE),
            3 if self.holdings(seat).next().is_some() => others(&|_| true),
            4 => others(&|_| true),
            5 => self.richest(seat).map_or(0, |o| 1 << o),
            6 => lots(&|_, p| theirs(p)),
            8 => lots(&|i, p| p.owner == Some(seat) && square(i) != Square::Beach && p.level < HOTEL - 1),
            _ => 0,
        }
    }

    fn richest(&self, seat: usize) -> Option<usize> {
        self.seats().filter(|&o| o != seat).max_by_key(|&o| self.worth(o))
    }

    fn threat(&self, s: usize) -> i64 {
        i64::from(self.worth(s)) + self.hope(s)
    }

    fn aim(&self, seat: usize, card: usize, open: u32) -> Option<usize> {
        let all = (0..STOPS).filter(|&i| open >> i & 1 == 1);
        match card {
            0 => self.pick(seat, open).map(|(i, _)| i),
            1 => all.max_by_key(|&i| {
                let owner = self.plots[i].owner.unwrap_or_default();
                let mut after = self.clone();
                after.plots[i].level -= 1;
                self.threat(owner) - after.threat(owner)
            }),
            2 | 3 => all.max_by_key(|&o| self.threat(o)),
            4 => all.max_by_key(|&o| self.players[o].cash),
            6 => all.max_by_key(|&i| self.rent(i)),
            8 => all.max_by_key(|&i| {
                let mut after = self.clone();
                after.plots[i].level += 1;
                after.threat(seat)
            }),
            _ => all.max(),
        }
    }

    fn play(&mut self, seat: usize, roll: Roll, aim: Aim, sell: u32) -> Drawn {
        let card = roll.card();
        let open = self.targets(seat, card);
        let target = aim.target.filter(|&t| t < STOPS && open >> t & 1 == 1).or_else(|| self.aim(seat, card, open));
        let mut d = Drawn { card, target, lot: None, hit: Hit::Done, paid: None, due: 0, sold: 0 };
        if card == 7 && !self.players[seat].guard {
            self.players[seat].guard = true;
            return d;
        }
        let Some(t) = target else {
            d.hit = Hit::Missed;
            self.earn(seat, NO_TARGET);
            return d;
        };
        let victim = match card {
            0 | 8 => None,
            1 | 6 => self.plots[t].owner,
            _ => Some(t),
        };
        if let Some(v) = victim.filter(|&v| self.players[v].guard) {
            self.players[v].guard = false;
            d.hit = Hit::Blocked;
            return d;
        }
        match card {
            0 => self.players[seat].at = t,
            1 => self.plots[t].level -= 1,
            2 => {
                let p = &mut self.players[t];
                p.at = ISLE;
                p.stuck = ISLE_TRIES;
                p.flight = false;
            }
            INVITATION => {
                let own = aim.lot.filter(|&i| i < STOPS && self.owns(seat, i));
                d.lot = own.or_else(|| self.holdings(seat).max_by_key(|&i| self.rent(i)));
                if let Some(i) = d.lot {
                    let guest = &mut self.players[t];
                    guest.at = i;
                    guest.stuck = 0;
                    d.due = self.rent(i);
                    let (paid, sold) = self.bill(t, Some(seat), d.due, sell);
                    d.paid = Some((t, seat, paid));
                    d.sold = sold;
                }
            }
            CONTEST => match roll.luck() {
                0..=4 => d.paid = Some(self.pay(t, seat)),
                5..=9 => d.paid = Some(self.pay(seat, t)),
                _ => {}
            },
            5 => d.paid = Some(self.pay(t, seat)),
            6 => self.road_works = Some((t, self.plies + 2 * self.alive.count_ones())),
            _ => {
                self.plots[t].level += 1;
                self.victor = self.won(seat);
            }
        }
        d
    }

    fn pay(&mut self, from: usize, to: usize) -> (usize, usize, u32) {
        let n = self.players[from].cash.min(CARD_CASH);
        self.players[from].cash -= n;
        self.earn(to, n);
        (from, to, n)
    }

    fn missing(&self, s: usize, at: usize) -> u32 {
        let p = self.plots[at];
        match p.owner {
            _ if self.done(s, at) => 0,
            Some(o) if o != s && p.level == HOTEL => NEVER,
            Some(o) if o != s => 2,
            _ => 1,
        }
    }

    fn hope(&self, s: usize) -> i64 {
        let worth = |visits| match visits {
            0 | 1 => 2_000_000,
            2 => 500_000,
            3 => 250_000,
            4 => 120_000,
            5 => 50_000,
            6 => 20_000,
            _ => 0,
        };
        let need = |i| self.missing(s, i);
        let mut groups: [u32; 8] = core::array::from_fn(|n| cities(n).filter(|&i| !self.owns(s, i)).map(need).sum());
        groups.sort_unstable();
        worth(BEACHES.into_iter().map(need).sum())
            + (0..4).map(|d| worth(side(d).map(need).sum())).sum::<i64>()
            + worth(groups[..WINNING_GROUPS].iter().sum())
    }

    fn outlook(&self, s: usize) -> i64 {
        if let Some((v, _)) = self.victor {
            return if v == s { i64::MAX } else { i64::MIN };
        }
        let income = |s| self.holdings(s).map(|i| i64::from(self.rent(i))).sum::<i64>();
        let others = || self.seats().filter(move |&o| o != s);
        let visits = i64::from(self.alive.count_ones()) - 1;
        let short = i64::from(RESERVE.saturating_sub(self.players[s].cash));
        i64::from(self.worth(s)) + self.hope(s) - 2 * short
            + (income(s) * visits - others().map(income).sum::<i64>()) * 3 / 4
            - others().map(|o| self.hope(o)).max().unwrap_or_default()
    }

    fn best(&self, seat: usize, from: impl IntoIterator<Item = u8>) -> (u8, i64) {
        let mut best = (MAIN, i64::MIN);
        for c in from {
            let mut after = self.clone();
            if after.decide(c, Aim::default(), 0).is_some() {
                let v = after.outlook(seat);
                if v > best.1 {
                    best = (c, v);
                }
            }
        }
        best
    }

    fn deal(&self, seat: usize) -> (u8, i64) {
        self.best(seat, [MAIN, OTHER, TAKEOVER])
    }

    fn leaves(&self, seat: usize) -> bool {
        let mut there = self.clone();
        if there.decide(OTHER, Aim::default(), 0).is_none() {
            return false;
        }
        let go = match square(there.players[seat].at) {
            Square::City(_) | Square::Beach => there.deal(seat).1,
            _ => there.outlook(seat),
        };
        go.saturating_add(TEMPO) > self.outlook(seat)
    }

    /// Whether a bot challenges the owner now: when it would otherwise pay the
    /// rent, its charm does not lose to the owner's, and its cash covers a loss.
    pub fn bot_duels(&self) -> bool {
        let seat = self.turn;
        let Player { at, cash, charm, .. } = self.players[seat];
        let theirs = self.duel().and_then(|o| self.players[o].charm);
        match (charm, theirs) {
            (Some(mine), Some(theirs)) => !charm_beats(theirs, mine) && cash >= self.duel_rent(at) && self.bot() == MAIN,
            _ => false,
        }
    }

    /// The choice a bot makes now.
    pub fn bot(&self) -> u8 {
        let seat = self.turn;
        match square(self.players[seat].at) {
            Square::Start => {
                let sites = self.holdings(seat).map(|i| HOST + i as u8).filter(|&c| self.offer(c).is_some());
                self.best(seat, core::iter::once(MAIN).chain(sites)).0
            }
            Square::Isle if self.leaves(seat) => OTHER,
            Square::Fair => self
                .holdings(seat)
                .filter(|&i| self.offer(HOST + i as u8).is_some())
                .max_by_key(|&i| base_rent(i, self.plots[i].level) * if self.grouped(i) { 2 } else { 1 })
                .map_or(MAIN, |i| self.best(seat, [MAIN, HOST + i as u8]).0),
            Square::Airport if self.offer(TICKET).is_some() => {
                let mut paid = self.clone();
                paid.players[seat].cash -= AIR_FARE;
                let stay = self.best(seat, [MAIN]).1.saturating_add(i64::from(AIR_FARE));
                match paid.pick(seat, self.destinations(seat)) {
                    Some((_, v)) if v > stay => TICKET,
                    _ => MAIN,
                }
            }
            Square::City(_) | Square::Beach => self.deal(seat).0,
            _ => MAIN,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{vec, vec::Vec};

    fn dice(a: usize, b: usize, card: usize) -> Roll {
        Roll::new((a - 1) * 6 + b - 1 + card * 36).expect("in range")
    }
    fn game() -> Game {
        Game::new(4, 0).expect("four seats")
    }
    fn stand(g: &mut Game, at: usize, card: usize) {
        g.players[g.turn].at = at;
        g.roll = Some(dice(1, 2, card));
    }
    fn own(g: &mut Game, s: usize, at: usize, level: u8) {
        g.plots[at] = Plot { owner: Some(s), level };
    }

    #[test]
    fn every_visit_adds_one_level_up_to_the_hotel() {
        let mut g = game();
        g.players[0].cash = 9_000_000;
        for (level, action) in [(2, Action::Buy), (3, Action::Build), (4, Action::Build), (5, Action::Build)] {
            g.turn = 0;
            stand(&mut g, 1, 0);
            let before = g.players[0].cash;
            let r = g.decide(MAIN, Aim::default(), 0).expect("can build");
            assert_eq!((r.action, g.plots[1].level), (action, level));
            assert_eq!(before - g.players[0].cash, r.amount);
        }
        assert_eq!(9_000_000 - g.players[0].cash, value(1, HOTEL));
        g.turn = 0;
        stand(&mut g, 1, 0);
        assert_eq!(g.choices().collect::<Vec<_>>(), [MAIN]);
        assert_eq!(g.offer(MAIN).map(|r| r.action), Some(Action::Skip));
    }

    #[test]
    fn a_first_visit_offers_house_one_and_nothing_bigger() {
        let mut g = game();
        stand(&mut g, 1, 0);
        assert_eq!(g.choices().collect::<Vec<_>>(), [MAIN, OTHER]);
        assert_eq!(g.next_level(0, 1), Some((2, value(1, 2))));
    }

    #[test]
    fn start_lets_a_player_raise_one_city_anywhere() {
        let mut g = game();
        own(&mut g, 0, 9, 3);
        own(&mut g, 0, 4, 1);
        own(&mut g, 1, 11, 2);
        stand(&mut g, 0, 0);
        assert_eq!(g.choices().collect::<Vec<_>>(), [MAIN, HOST + 9]);
        g.decide(HOST + 9, Aim::default(), 0).expect("enough cash");
        assert_eq!(g.plots[9].level, 4);
        assert_eq!(g.players[0].cash, START_CASH - (value(9, 4) - value(9, 3)));
    }

    #[test]
    fn a_hotel_cannot_be_bought_or_damaged() {
        let mut g = game();
        own(&mut g, 1, 1, HOTEL);
        g.players[0].cash = 9_000_000;
        stand(&mut g, 1, 0);
        assert_eq!(g.offer(TAKEOVER), None);
        assert_eq!(g.targets(0, 1), 0);
        assert_eq!(g.targets(0, 0) >> 1 & 1, 0);
        assert_eq!(g.targets(0, 6), 1 << 1);
    }

    #[test]
    fn a_takeover_pays_the_rent_first_and_then_the_price() {
        let mut g = game();
        own(&mut g, 1, 1, 2);
        g.fair = Some((1, 5));
        stand(&mut g, 1, 0);
        let (spent, rent, bill) = (value(1, 2), g.rent(1), g.takeover(1));
        assert_eq!(rent, 5 * base_rent(1, 2));
        assert_eq!(bill, rent + spent + spent / 4);
        g.decide(TAKEOVER, Aim::default(), 0).expect("enough cash");
        assert_eq!(g.plots[1], Plot { owner: Some(0), level: 2 });
        assert_eq!(g.players[0].cash, START_CASH - bill);
        assert_eq!(g.players[1].cash, START_CASH + spent + rent);
    }

    #[test]
    fn a_square_under_road_works_is_bought_without_any_rent() {
        let mut g = game();
        own(&mut g, 1, 1, 3);
        g.road_works = Some((1, 99));
        stand(&mut g, 1, 0);
        assert_eq!(g.offer(TAKEOVER).map(|r| r.amount), Some(value(1, 3) / 4 * 5));
    }

    #[test]
    fn a_takeover_is_never_cheaper_than_the_rent() {
        let mut g = game();
        for at in (0..STOPS).filter(|&i| price(i) > 0) {
            for level in 1..HOTEL {
                own(&mut g, 1, at, level);
                g.fair = Some((at, FAIR_MAX));
                assert!(g.takeover(at) > g.rent(at));
            }
        }
    }

    #[test]
    fn a_takeover_needs_the_whole_price_and_works_for_beaches_and_group_rents() {
        let mut g = game();
        own(&mut g, 1, 4, 1);
        stand(&mut g, 4, 0);
        g.players[0].cash = g.takeover(4) - 1;
        assert_eq!(g.offer(TAKEOVER), None);
        g.players[0].cash += 1;
        assert_eq!(g.offer(TAKEOVER).map(|r| r.amount), Some(BEACH_PRICE / 4 * 5 + BEACH_RENT[1]));
        for i in [5, 6] {
            own(&mut g, 1, i, 4);
        }
        stand(&mut g, 5, 0);
        g.players[0].cash = 9_000_000;
        g.decide(TAKEOVER, Aim::default(), 0).expect("enough cash");
        assert!(!g.grouped(5) && !g.grouped(6));
        assert_eq!(g.rent(5), base_rent(5, 4));
    }

    #[test]
    fn each_fair_is_worth_one_more_and_there_is_only_one() {
        let mut g = game();
        own(&mut g, 0, 1, 2);
        own(&mut g, 0, 9, 3);
        own(&mut g, 0, 4, 1);
        for (at, times) in [(1, 2), (9, 3), (9, 4), (1, 5), (1, 5)] {
            g.turn = 0;
            stand(&mut g, FAIR, 0);
            assert_eq!(g.choices().collect::<Vec<_>>(), [MAIN, HOST + 1, HOST + 9]);
            let before = g.players[0].cash;
            g.decide(HOST + at as u8, Aim::default(), 0).expect("hosts");
            assert_eq!(before - g.players[0].cash, FAIR_FEE);
            assert_eq!(g.fair(), Some((at, times)));
            assert_eq!(g.rent(at), base_rent(at, g.plots[at].level) * u32::from(times));
            let other = 10 - at;
            assert_eq!(g.rent(other), base_rent(other, g.plots[other].level));
        }
    }

    #[test]
    fn the_fair_stays_with_a_city_that_is_bought_and_ends_when_it_is_sold() {
        let mut g = game();
        own(&mut g, 1, 1, 2);
        g.fair = Some((1, 3));
        stand(&mut g, 1, 0);
        g.decide(TAKEOVER, Aim::default(), 0).expect("enough cash");
        assert_eq!((g.fair(), g.rent(1)), (Some((1, 3)), 3 * base_rent(1, 2)));
        g.vacate(1);
        assert_eq!(g.fair(), None);
    }

    #[test]
    fn nobody_hosts_without_a_city_or_the_fee() {
        let mut g = game();
        own(&mut g, 0, 4, 1);
        stand(&mut g, FAIR, 0);
        assert_eq!(g.choices().collect::<Vec<_>>(), [MAIN]);
        own(&mut g, 0, 1, 2);
        g.players[0].cash = FAIR_FEE - 1;
        assert_eq!(g.choices().collect::<Vec<_>>(), [MAIN]);
        assert_eq!(g.offer(MAIN).map(|r| (r.action, r.amount)), Some((Action::Skip, 0)));
    }

    #[test]
    fn a_chance_square_is_one_card_and_nothing_else() {
        for card in 0..9 {
            let mut g = game();
            own(&mut g, 1, 1, 3);
            stand(&mut g, 7, card);
            assert_eq!(g.choices().collect::<Vec<_>>(), [MAIN], "card {card}");
        }
    }

    #[test]
    fn a_landing_on_a_neighbour_city_asks_for_rent_or_a_takeover() {
        let mut g = game();
        own(&mut g, 1, 17, 3);
        own(&mut g, 2, 18, HOTEL);
        stand(&mut g, 26, 0);
        assert_eq!(g.targets(0, 0) >> 18 & 1, 0);
        g.decide(MAIN, Aim { target: Some(17), lot: None }, 0).expect("card");
        assert_eq!((g.turn, g.players[0].at, g.players[0].cash), (0, 17, START_CASH));
        assert_eq!(g.choices().collect::<Vec<_>>(), [MAIN, TAKEOVER]);
        let due = g.rent(17);
        g.decide(MAIN, Aim::default(), 0).expect("pays");
        assert_eq!((g.players[1].cash, g.turn), (START_CASH + due, 1));
    }

    #[test]
    fn the_airport_sells_a_ticket_and_names_no_square() {
        let mut g = game();
        stand(&mut g, AIRPORT, 0);
        assert_eq!(g.choices().collect::<Vec<_>>(), [MAIN, TICKET]);
        assert_eq!(g.offer(TICKET).map(|r| (r.action, r.amount, r.at)), Some((Action::Flight, AIR_FARE, AIRPORT)));
        g.players[0].cash = AIR_FARE - 1;
        assert_eq!(g.choices().collect::<Vec<_>>(), [MAIN]);
        g.players[0].cash = START_CASH;
        g.decide(TICKET, Aim::default(), 0).expect("buys the ticket");
        assert_eq!((g.players[0].cash, g.players[0].at, g.turn), (START_CASH - AIR_FARE, AIRPORT, 1));
        assert_eq!(g.flights(), 0, "the next player holds no ticket");
        g.turn = 0;
        assert_eq!(g.flights().count_ones(), 22, "every square that can be owned is empty");
    }

    fn boarding() -> Game {
        let mut g = game();
        own(&mut g, 0, 1, 2);
        own(&mut g, 0, 4, 1);
        own(&mut g, 0, 9, HOTEL);
        own(&mut g, 1, 17, 2);
        own(&mut g, 2, 12, 1);
        own(&mut g, 3, 18, HOTEL);
        stand(&mut g, AIRPORT, 0);
        g.decide(TICKET, Aim::default(), 0).expect("buys the ticket");
        g.turn = 0;
        g
    }

    #[test]
    fn a_flight_goes_to_an_empty_square_or_one_of_your_own() {
        let g = boarding();
        for at in 0..STOPS {
            let free = price(at) > 0 && ![12, 17, 18].contains(&at);
            assert_eq!(g.flights() >> at & 1 == 1, free, "square {at}");
            let mut there = g.clone();
            let r = there.depart(Some(at));
            assert_eq!(r.is_some(), free, "square {at}");
            if let Some(r) = r {
                assert_eq!((r.seat, r.action, r.from, r.at, r.amount), (0, Action::Fly, AIRPORT, at, 0));
                assert_eq!((there.players[0].at, there.players[0].cash, there.turn), (at, g.players[0].cash, 0));
                assert_eq!((there.flights(), there.depart(Some(at))), (0, None), "one ticket, one flight");
            } else {
                assert_eq!(there, g, "a refused flight changes nothing");
            }
        }
        assert_eq!(g.clone().depart(Some(99)), None);
    }

    #[test]
    fn a_flight_ends_with_the_question_of_the_square_and_the_next_turn_rolls() {
        for (at, action) in [(21, Action::Buy), (1, Action::Build), (9, Action::Skip), (4, Action::Skip)] {
            let mut g = boarding();
            g.depart(Some(at)).expect("flies");
            assert_eq!(g.offer(MAIN).map(|r| (r.action, r.at)), Some((action, at)));
            g.decide(MAIN, Aim::default(), 0).expect("open");
            assert_eq!(g.turn, 1);
            g.turn = 0;
            assert_eq!(g.flights(), 0);
            assert_eq!(g.start(dice(1, 2, 0)).map(|r| (r.action, r.at)), Some((Action::Move, at + 3)));
        }
    }

    #[test]
    fn a_square_bought_in_the_meantime_is_no_longer_a_destination() {
        let mut g = boarding();
        assert_eq!(g.flights() >> 21 & 1, 1);
        own(&mut g, 2, 21, 2);
        assert_eq!((g.flights() >> 21 & 1, g.depart(Some(21))), (0, None));
        assert!(g.depart(None).is_some_and(|r| r.at != 21));
    }

    #[test]
    fn rolling_throws_the_ticket_away() {
        let mut g = boarding();
        assert_eq!(g.start(dice(1, 2, 0)).map(|r| (r.action, r.at)), Some((Action::Move, AIRPORT + 3)));
        g.decide(MAIN, Aim::default(), 0).expect("open");
        g.turn = 0;
        assert_eq!((g.flights(), g.depart(None)), (0, None));
    }

    #[test]
    fn a_ticket_to_nowhere_is_lost_and_the_player_rolls() {
        let mut g = boarding();
        for i in (0..STOPS).filter(|&i| price(i) > 0) {
            own(&mut g, 1, i, 1);
        }
        assert_eq!((g.flights(), g.depart(None)), (0, None));
        assert_eq!(g.start(dice(1, 2, 0)).map(|r| r.action), Some(Action::Move));
        assert!(!g.players[0].flight);
        stand(&mut g, AIRPORT, 0);
        assert_eq!(g.offer(TICKET), None, "no ticket is sold when there is nowhere to go");
    }

    #[test]
    fn an_island_trip_takes_the_ticket_and_an_invitation_leaves_it() {
        for (card, left) in [(2, false), (3, true)] {
            let mut g = boarding();
            g.turn = 1;
            stand(&mut g, 7, card);
            g.decide(MAIN, Aim { target: Some(0), lot: None }, 0).expect("card");
            assert_eq!((g.players[0].flight, g.players[0].at), (left, if left { 17 } else { ISLE }));
        }
    }

    #[test]
    fn a_bot_flies_where_it_wins() {
        let mut g = game();
        for i in [4, 12, 20] {
            own(&mut g, 0, i, 1);
        }
        stand(&mut g, AIRPORT, 0);
        assert_eq!(g.bot(), TICKET);
        g.decide(g.bot(), Aim::default(), 0).expect("open");
        g.turn = 0;
        assert_eq!(g.depart(None).map(|r| r.at), Some(28));
        g.decide(g.bot(), Aim::default(), 0).expect("open");
        assert_eq!(g.victory(), Some((0, Win::Beaches)));
    }

    #[test]
    fn a_short_payer_sells_first_and_stays_in() {
        let mut g = game();
        own(&mut g, 1, 31, 4);
        own(&mut g, 0, 1, 4);
        g.players[0].cash = g.rent(31) - 100_000;
        stand(&mut g, 31, 0);
        let r = g.decide(MAIN, Aim::default(), 0).expect("pays");
        assert_eq!(r.sold, 1 << 1);
        assert_eq!(g.plots[1], Plot::default());
        assert!(g.seats().any(|s| s == 0));
    }

    fn debtor(short: u32) -> Game {
        let mut g = game();
        own(&mut g, 1, 31, HOTEL);
        for (i, level) in [(1, 2), (2, 3), (9, 4), (4, 1)] {
            own(&mut g, 0, i, level);
        }
        g.players[0].cash = g.rent(31) - short;
        stand(&mut g, 31, 0);
        g
    }

    #[test]
    fn a_short_payer_chooses_what_to_sell() {
        let g = debtor(200_000);
        let due = g.rent(31);
        for sell in [1 << 9, 1 << 4, 1 << 1 | 1 << 2, 1 << 1 | 1 << 9, 1 << 1 | 1 << 2 | 1 << 4 | 1 << 9] {
            let mut then = g.clone();
            let gain: u32 = (0..STOPS).filter(|&i| sell >> i & 1 == 1).map(|i| g.sale(i)).sum();
            let r = then.decide(MAIN, Aim::default(), sell).expect("enough for the bill");
            assert_eq!((r.sold, r.amount), (sell, due));
            assert_eq!(then.players[0].cash, g.players[0].cash + gain - due);
            assert_eq!(then.players[1].cash, g.players[1].cash + due);
            for i in [1, 2, 9, 4] {
                assert_eq!(then.plots[i].owner.is_none(), sell >> i & 1 == 1, "square {i}");
            }
        }
    }

    #[test]
    fn a_wrong_sale_is_refused_and_changes_nothing() {
        let g = debtor(200_000);
        assert!(g.sale(1) < 200_000);
        for sell in [1 << 1, 1 << 31, 1 << 9 | 1 << 31, 1 << 9 | 1 << 3, 1 << 9 | 1, u32::MAX] {
            let mut then = g.clone();
            assert_eq!(then.decide(MAIN, Aim::default(), sell), None, "{sell:b}");
            assert_eq!(then, g);
        }
        let mut rich = g.clone();
        rich.players[0].cash = rich.rent(31);
        assert_eq!(rich.decide(MAIN, Aim::default(), 1 << 9), None, "nothing is sold without need");
        rich.players[0].at = 3;
        assert_eq!(rich.decide(MAIN, Aim::default(), 1 << 9), None, "nor when nothing is owed");
        assert!(rich.decide(MAIN, Aim::default(), 0).is_some());
    }

    #[test]
    fn the_dues_say_who_is_short_and_what_the_rules_would_sell() {
        let g = debtor(200_000);
        let d = g.dues(MAIN, Aim::default()).expect("a bill");
        let mut then = g.clone();
        let sold = then.decide(MAIN, Aim::default(), 0).expect("pays").sold;
        assert_eq!(d, Dues { seat: 0, bill: g.rent(31), short: 200_000, sold, open: true });
        let mut rich = g.clone();
        rich.players[0].cash = rich.rent(31);
        assert_eq!(rich.dues(MAIN, Aim::default()), None);
        assert_eq!(g.dues(TAKEOVER, Aim::default()), None);
        let mut taxed = g.clone();
        taxed.players[0].cash = 0;
        stand(&mut taxed, 10, 0);
        assert_eq!(taxed.dues(MAIN, Aim::default()).map(|d| (d.seat, d.bill, d.short, d.open)), Some((0, taxed.tax(0), taxed.tax(0), true)));
        let r = taxed.decide(MAIN, Aim::default(), 1 << 9).expect("sells for the tax");
        assert_eq!((r.sold, taxed.plots[9].owner), (1 << 9, None));
    }

    #[test]
    fn a_sale_that_cannot_save_the_payer_is_ignored() {
        let mut g = debtor(200_000);
        g.players[0].cash = 0;
        for i in [2, 9, 4] {
            g.vacate(i);
        }
        assert_eq!(g.dues(MAIN, Aim::default()).map(|d| (d.sold, d.open)), Some((1 << 1, false)));
        let mut own_pick = g.clone();
        assert_eq!(own_pick.decide(MAIN, Aim::default(), 1 << 1), g.decide(MAIN, Aim::default(), 0));
        assert_eq!(own_pick, g);
        assert!(g.seats().all(|s| s != 0));
    }

    #[test]
    fn an_invited_neighbour_chooses_what_to_sell() {
        let mut g = debtor(0);
        own(&mut g, 0, 9, HOTEL);
        g.players[0].cash = g.rent(31) - 200_000;
        g.turn = 1;
        g.players[0].at = 0;
        stand(&mut g, 7, 3);
        let aim = Aim { target: Some(0), lot: None };
        let d = g.dues(MAIN, aim).expect("a bill");
        assert_eq!((d.seat, d.bill, d.short, d.open), (0, g.rent(31), 200_000, true));
        assert_eq!(g.clone().decide(MAIN, aim, 1 << 31), None, "not a square of the payer");
        let mut then = g.clone();
        let got = then.decide(MAIN, aim, 1 << 9).and_then(|r| r.drawn).expect("card");
        assert_eq!((got.sold, got.paid, then.plots[9].owner), (1 << 9, Some((0, 1, g.rent(31))), None));
        g.players[0].guard = true;
        assert_eq!(g.dues(MAIN, aim), None, "a Lucky Clover stops the card and the bill");
    }

    #[test]
    fn a_player_who_cannot_pay_is_out_and_the_last_one_wins() {
        let mut g = Game::new(2, 0).expect("two seats");
        own(&mut g, 1, 31, HOTEL);
        g.players[0].cash = 10_000;
        stand(&mut g, 31, 0);
        let r = g.decide(MAIN, Aim::default(), 0).expect("pays what is left");
        assert_eq!(r.amount, 10_000);
        assert_eq!(g.victory(), Some((1, Win::LastStanding)));
        assert_eq!(g.players[1].cash, START_CASH + 10_000);
    }

    #[test]
    fn a_bankrupt_owner_takes_the_fair_and_the_road_works_away() {
        let mut g = game();
        own(&mut g, 0, 1, 2);
        own(&mut g, 1, 31, HOTEL);
        g.fair = Some((1, 3));
        g.road_works = Some((1, 99));
        g.players[0].cash = 0;
        stand(&mut g, 31, 0);
        g.decide(MAIN, Aim::default(), 0).expect("pays");
        assert_eq!((g.fair, g.road_works()), (None, None));
        assert_eq!(g.turn, 1);
    }

    #[test]
    fn four_beaches_or_a_whole_side_win() {
        let mut g = game();
        for i in [4, 12, 20] {
            own(&mut g, 0, i, 1);
        }
        stand(&mut g, 28, 0);
        g.decide(MAIN, Aim::default(), 0).expect("buys");
        assert_eq!(g.victory(), Some((0, Win::Beaches)));
        let mut g = game();
        for i in side(0).filter(|&i| i != 1) {
            own(&mut g, 0, i, if i == 4 { 1 } else { 2 });
        }
        stand(&mut g, 1, 0);
        g.decide(MAIN, Aim::default(), 0).expect("buys");
        assert_eq!(g.victory(), Some((0, Win::Side)));
        assert!(g.winning(4) && g.winning(1) && !g.winning(9));
    }

    fn two_groups_and_a_half() -> Game {
        let mut g = game();
        for i in group(1).chain(group(9)).chain([17]) {
            own(&mut g, 0, i, 2);
        }
        g
    }
    fn lit(g: &Game) -> Vec<usize> {
        (0..STOPS).filter(|&i| g.winning(i)).collect()
    }

    #[test]
    fn the_third_whole_group_wins_when_its_last_city_is_bought() {
        let mut g = two_groups_and_a_half();
        own(&mut g, 0, 25, 2);
        own(&mut g, 0, 12, 1);
        assert_eq!((g.groups(0), g.groups(1)), ((2, 1), (0, 6)));
        stand(&mut g, 18, 0);
        g.decide(MAIN, Aim::default(), 0).expect("buys");
        assert_eq!((g.victory(), g.groups(0)), (Some((0, Win::Groups)), (3, 0)));
        assert_eq!(lit(&g), [1, 2, 3, 9, 11, 17, 18]);
    }

    #[test]
    fn the_third_whole_group_wins_when_its_last_city_is_taken_over_even_as_bare_land() {
        for level in 1..HOTEL {
            let mut g = two_groups_and_a_half();
            own(&mut g, 1, 18, level);
            g.players[0].cash = 9_000_000;
            stand(&mut g, 18, 0);
            g.decide(TAKEOVER, Aim::default(), 0).expect("enough cash");
            assert_eq!(g.victory(), Some((0, Win::Groups)), "level {level}");
            assert_eq!(lit(&g), [1, 2, 3, 9, 11, 17, 18]);
        }
    }

    #[test]
    fn a_landing_wins_with_three_groups_only_once_the_square_is_bought() {
        for owner in [None, Some(1)] {
            let mut g = two_groups_and_a_half();
            if let Some(o) = owner {
                own(&mut g, o, 18, 2);
            }
            stand(&mut g, 7, 0);
            g.decide(MAIN, Aim { target: Some(18), lot: None }, 0).expect("card");
            assert_eq!((g.players[0].at, g.victory()), (18, None));
            g.decide(if owner.is_some() { TAKEOVER } else { MAIN }, Aim::default(), 0).expect("open");
            assert_eq!(g.victory(), Some((0, Win::Groups)));
        }
    }

    #[test]
    fn a_neighbour_who_goes_bankrupt_hands_over_no_square_and_no_win() {
        let mut g = two_groups_and_a_half();
        own(&mut g, 1, 18, 2);
        g.turn = 1;
        g.players[1].cash = 0;
        g.plots[17].level = HOTEL;
        g.fair = Some((17, FAIR_MAX));
        stand(&mut g, 17, 0);
        g.decide(MAIN, Aim::default(), 0).expect("pays what there is");
        assert!(g.seats().all(|s| s != 1));
        assert_eq!((g.plots[18], g.victory(), g.groups(0)), (Plot::default(), None, (2, 1)));
        g.turn = 0;
        stand(&mut g, 18, 0);
        g.decide(MAIN, Aim::default(), 0).expect("buys");
        assert_eq!(g.victory(), Some((0, Win::Groups)));
    }

    #[test]
    fn two_whole_groups_do_not_win_and_a_group_broken_by_a_takeover_does_not_count() {
        let mut g = game();
        for i in [1, 2, 3, 9] {
            own(&mut g, 0, i, 2);
        }
        stand(&mut g, 11, 0);
        g.decide(MAIN, Aim::default(), 0).expect("buys");
        assert_eq!((g.victory(), g.groups(0)), (None, (2, 2)));

        let mut g = two_groups_and_a_half();
        g.turn = 1;
        stand(&mut g, 2, 0);
        g.decide(TAKEOVER, Aim::default(), 0).expect("enough cash");
        assert_eq!(g.groups(0), (1, 2));
        g.turn = 0;
        stand(&mut g, 18, 0);
        g.decide(MAIN, Aim::default(), 0).expect("buys");
        assert_eq!((g.victory(), g.groups(0)), (None, (2, 1)));
        g.turn = 0;
        g.players[0].cash = 9_000_000;
        stand(&mut g, 2, 0);
        g.decide(TAKEOVER, Aim::default(), 0).expect("enough cash");
        assert_eq!(g.victory(), Some((0, Win::Groups)));
    }

    #[test]
    fn a_move_that_finishes_a_side_and_a_third_group_wins_with_the_side() {
        let mut g = game();
        for i in side(0).filter(|&i| i != 6).chain(group(17)) {
            own(&mut g, 0, i, if i == 4 { 1 } else { 2 });
        }
        stand(&mut g, 6, 0);
        g.decide(MAIN, Aim::default(), 0).expect("buys");
        assert_eq!((g.groups(0).0, g.victory()), (3, Some((0, Win::Side))));
        assert_eq!(lit(&g), [1, 2, 3, 4, 5, 6]);
        g.plots[4] = Plot::default();
        g.victor = g.won(0);
        assert_eq!(g.victory(), Some((0, Win::Groups)), "without the beach it is three groups");
    }

    #[test]
    fn a_bot_flies_to_its_third_group_and_wins() {
        let mut g = two_groups_and_a_half();
        stand(&mut g, AIRPORT, 0);
        assert_eq!(g.bot(), TICKET);
        g.decide(g.bot(), Aim::default(), 0).expect("open");
        g.turn = 0;
        assert_eq!(g.depart(None).map(|r| r.at), Some(18));
        g.decide(g.bot(), Aim::default(), 0).expect("open");
        assert_eq!(g.victory(), Some((0, Win::Groups)));
    }

    #[test]
    fn a_bot_spends_its_last_cash_to_stop_a_neighbour_one_city_from_three_groups() {
        for (threat, choice) in [(true, MAIN), (false, OTHER)] {
            let mut g = two_groups_and_a_half();
            if !threat {
                g.vacate(2);
                g.vacate(11);
            }
            g.turn = 1;
            g.players[1].cash = value(18, 2);
            stand(&mut g, 18, 0);
            assert_eq!(g.bot(), choice, "neighbour one city away: {threat}");
        }
    }

    #[test]
    fn a_whole_group_beside_the_beach_doubles_its_rent() {
        let mut g = game();
        for i in [1, 2, 5] {
            own(&mut g, 0, i, 2);
        }
        assert_eq!((g.rent(1), g.grouped(1)), (base_rent(1, 2), false));
        own(&mut g, 0, 3, 3);
        for i in [1, 2, 3] {
            assert!(g.grouped(i));
            assert_eq!(g.rent(i), 2 * base_rent(i, g.plots[i].level));
        }
        assert_eq!((g.rent(5), g.grouped(5)), (base_rent(5, 2), false));
        g.plots[2].owner = Some(1);
        assert!(!g.grouped(1) && !g.grouped(2));
    }

    #[test]
    fn every_side_is_two_groups_with_the_beach_between_and_prices_rise() {
        let cities: Vec<usize> = (0..STOPS).filter(|&i| matches!(square(i), Square::City(_))).collect();
        assert_eq!(cities.len(), 18);
        for w in cities.windows(2) {
            let same = group(w[0]).any(|i| i == w[1]);
            let split = (w[0]..w[1]).any(|i| matches!(square(i), Square::Beach | Square::Start | Square::Isle | Square::Fair | Square::Airport));
            assert_eq!(same, !split, "{w:?}");
            assert!(if same { price(w[0]) == price(w[1]) } else { price(w[0]) < price(w[1]) });
        }
    }

    #[test]
    fn a_landing_moves_now_and_the_turn_goes_on() {
        let mut g = game();
        stand(&mut g, 7, 0);
        let r = g.decide(MAIN, Aim { target: Some(17), lot: None }, 0).expect("card");
        assert_eq!(r.drawn.map(|d| (d.target, d.hit)), Some((Some(17), Hit::Done)));
        assert_eq!((g.turn, g.players[0].at), (0, 17));
        assert_eq!(g.offer(MAIN).map(|r| r.action), Some(Action::Buy));
    }

    #[test]
    fn a_lucky_clover_stops_one_card() {
        let mut g = game();
        g.players[2].guard = true;
        stand(&mut g, 7, 2);
        let r = g.decide(MAIN, Aim { target: Some(2), lot: None }, 0).expect("card");
        assert_eq!(r.drawn.map(|d| d.hit), Some(Hit::Blocked));
        assert!(!g.players[2].guard && g.players[2].at == 0);
    }

    #[test]
    fn an_invitation_brings_the_neighbour_now_and_collects_the_rent() {
        let mut g = game();
        own(&mut g, 0, 1, 2);
        own(&mut g, 0, 31, 4);
        g.players[1].at = ISLE;
        g.players[1].stuck = 2;
        stand(&mut g, 7, 3);
        let due = g.rent(31);
        let d = g.decide(MAIN, Aim { target: Some(1), lot: None }, 0).and_then(|r| r.drawn).expect("card");
        assert_eq!((d.lot, d.paid, d.sold), (Some(31), Some((1, 0, due)), 0));
        assert_eq!((g.players[1].at, g.players[1].stuck, g.players[1].flight), (31, 0, false));
        assert_eq!((g.players[0].cash, g.players[1].cash), (START_CASH + due, START_CASH - due));
        assert_eq!(g.turn, 1);
    }

    #[test]
    fn an_invitation_can_make_the_neighbour_sell_or_go_bankrupt() {
        let mut g = Game::new(2, 0).expect("two seats");
        own(&mut g, 0, 31, HOTEL);
        own(&mut g, 1, 1, 2);
        g.players[1].cash = g.rent(31) - 1;
        stand(&mut g, 7, 3);
        let d = g.decide(MAIN, Aim { target: Some(1), lot: None }, 0).and_then(|r| r.drawn).expect("card");
        assert_eq!((d.sold, g.plots[1].owner, g.over()), (1 << 1, None, false));
        g.players[1].cash = 5;
        g.turn = 0;
        stand(&mut g, 7, 3);
        g.decide(MAIN, Aim { target: Some(1), lot: None }, 0).expect("card");
        assert_eq!(g.victory(), Some((0, Win::LastStanding)));
    }

    #[test]
    fn no_card_waits_for_another_turn() {
        for card in 0..9 {
            let mut g = game();
            own(&mut g, 0, 1, 2);
            own(&mut g, 1, 17, 3);
            stand(&mut g, 7, card);
            g.decide(MAIN, Aim::default(), 0).expect("card");
            assert!(g.players.iter().all(|p| !p.flight), "card {card}");
        }
    }

    #[test]
    fn a_road_works_lasts_one_round() {
        let mut g = game();
        own(&mut g, 1, 1, 4);
        let full = g.rent(1);
        stand(&mut g, 7, 6);
        g.decide(MAIN, Aim { target: Some(1), lot: None }, 0).expect("card");
        for _ in 0..3 {
            assert_eq!(g.rent(1), 0);
            g.start(dice(1, 1, 0));
            g.decide(MAIN, Aim::default(), 0);
        }
        g.start(dice(1, 1, 0));
        assert_eq!(g.rent(1), full);
    }

    #[test]
    fn the_isle_lets_go_after_two_failed_rolls() {
        let mut g = game();
        g.players[0] = Player { at: ISLE, stuck: ISLE_TRIES, ..g.players[0] };
        for left in [1, 0] {
            g.turn = 0;
            g.start(dice(1, 2, 0));
            assert_eq!((g.players[0].at, g.players[0].stuck), (ISLE, left));
            g.decide(MAIN, Aim::default(), 0);
        }
        g.turn = 0;
        g.start(dice(1, 2, 0));
        assert_eq!(g.players[0].at, ISLE + 3);
    }

    #[test]
    fn a_double_six_leaves_the_isle_at_once_and_no_other_double_does() {
        for n in 1..=6 {
            let mut g = game();
            g.players[0] = Player { at: ISLE, stuck: ISLE_TRIES, ..g.players[0] };
            g.start(dice(n, n, 0));
            let (at, stuck) = if n == 6 { (ISLE + 12, 0) } else { (ISLE, ISLE_TRIES - 1) };
            assert_eq!((g.players[0].at, g.players[0].stuck, g.players[0].cash), (at, stuck, START_CASH), "{n} and {n}");
            assert_eq!(g.offer(OTHER).is_some_and(|r| r.action == Action::Ferry), n != 6, "{n} and {n}");
        }
    }

    #[test]
    fn a_small_double_counts_as_a_failed_try_and_the_last_try_needs_no_double() {
        let mut g = game();
        g.players[0] = Player { at: ISLE, stuck: ISLE_TRIES, ..g.players[0] };
        for left in (0..ISLE_TRIES).rev() {
            g.turn = 0;
            g.start(dice(5, 5, 0));
            assert_eq!((g.players[0].at, g.players[0].stuck), (ISLE, left));
            g.decide(MAIN, Aim::default(), 0).expect("waits");
        }
        for (a, b) in [(1, 1), (1, 2), (6, 6)] {
            let mut then = g.clone();
            then.turn = 0;
            then.start(dice(a, b, 0));
            assert_eq!((then.players[0].at, then.players[0].cash), (ISLE + a + b, START_CASH), "{a} and {b}");
        }
    }

    #[test]
    fn a_bot_pays_the_ferry_by_what_waits_where_its_roll_ends() {
        let mut g = two_groups_and_a_half();
        g.players[0] = Player { at: ISLE, stuck: ISLE_TRIES, cash: FERRY_FARE + value(18, 2), ..g.players[0] };
        g.start(dice(4, 6, 0));
        assert_eq!(g.bot(), OTHER, "the roll ends on the city that wins");
        g.decide(g.bot(), Aim::default(), 0).expect("pays");
        g.decide(g.bot(), Aim::default(), 0).expect("buys");
        assert_eq!(g.victory(), Some((0, Win::Groups)));

        let mut g = game();
        own(&mut g, 1, 18, HOTEL);
        g.fair = Some((18, FAIR_MAX));
        g.players[0] = Player { at: ISLE, stuck: ISLE_TRIES, ..g.players[0] };
        g.start(dice(4, 6, 0));
        assert_eq!(g.bot(), MAIN, "the roll ends on a rent that ruins it");
    }

    #[test]
    fn paying_the_ferry_moves_on_by_the_same_roll_in_the_same_turn() {
        let mut g = game();
        g.players[0] = Player { at: ISLE, stuck: ISLE_TRIES, ..g.players[0] };
        g.start(dice(4, 5, 0));
        assert_eq!(g.players[0].at, ISLE);
        assert_eq!(g.offer(OTHER).map(|r| (r.action, r.amount, r.at)), Some((Action::Ferry, FERRY_FARE, ISLE + 9)));
        g.decide(OTHER, Aim::default(), 0).expect("pays");
        assert_eq!((g.turn, g.players[0].at, g.players[0].stuck), (0, ISLE + 9, 0));
        assert_eq!(g.players[0].cash, START_CASH - FERRY_FARE);
        assert_eq!(g.offer(MAIN).map(|r| (r.action, r.at)), Some((Action::Buy, ISLE + 9)));
        g.decide(MAIN, Aim::default(), 0).expect("buys");
        assert_eq!(g.turn, 1);
    }

    #[test]
    fn the_ferry_waits_for_a_failed_roll_and_is_there_after_every_one() {
        let mut g = game();
        g.players[0].at = ISLE - 3;
        g.start(dice(1, 2, 0));
        assert_eq!((g.players[0].at, g.choices().collect::<Vec<_>>()), (ISLE, vec![MAIN]));
        g.decide(MAIN, Aim::default(), 0).expect("ends the turn");
        for _ in 0..ISLE_TRIES {
            g.turn = 0;
            g.start(dice(1, 2, 0));
            assert_eq!(g.choices().collect::<Vec<_>>(), [MAIN, OTHER]);
            g.decide(MAIN, Aim::default(), 0).expect("waits");
        }
    }

    #[test]
    fn a_poor_player_on_the_isle_can_only_wait() {
        let mut g = game();
        g.players[0] = Player { at: ISLE, stuck: ISLE_TRIES, cash: FERRY_FARE - 1, ..g.players[0] };
        g.start(dice(4, 5, 0));
        assert_eq!(g.choices().collect::<Vec<_>>(), [MAIN]);
    }

    #[test]
    fn turns_follow_the_rolled_order_and_skip_the_ones_who_are_out() {
        let mut g = Game::new(4, 0).and_then(|g| g.in_order([2, 0, 3, 1])).expect("an order");
        let mut seen = vec![];
        for k in 0..8 {
            if k == 4 {
                g.alive &= !(1 << 3);
            }
            seen.push(g.turn);
            g.start(dice(1, 1, 0));
            while g.roll.is_some() {
                g.decide(MAIN, Aim::default(), 0).expect("open");
            }
        }
        assert_eq!(seen, [2, 0, 3, 1, 2, 0, 1, 2]);
        let three = |order| Game::new(3, 0).and_then(|g| g.in_order(order)).map(|g| g.turn);
        assert_eq!(three([1, 2, 0, 3]), Some(1));
        assert_eq!((three([1, 1, 0, 3]), three([3, 1, 0, 2])), (None, None));
    }

    #[test]
    fn random_play_keeps_every_total_in_order() {
        let mut x = 7u64;
        let mut rnd = move |n: usize| {
            x = x.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
            (x >> 33) as usize % n
        };
        for seats in [2, 3, 4, 4, 3, 2] {
            let mut g = Game::new(seats, rnd(seats)).expect("seats");
            for _ in 0..4_000 {
                if g.over() {
                    break;
                }
                g.start(Roll::new(rnd(ROLLS)).expect("in range")).expect("open");
                while g.roll.is_some() {
                    let open: Vec<u8> = g.choices().collect();
                    let c = open[rnd(open.len())];
                    let aim = Aim { target: Some(rnd(40)), lot: Some(rnd(40)) };
                    let offer = g.offer(c).expect("listed");
                    let r = g.decide(c, aim, 0).expect("an open choice works");
                    assert_eq!((offer.action, offer.at), (r.action, r.at));
                }
                for i in 0..STOPS {
                    let p = g.plots[i];
                    let top = if square(i) == Square::Beach { 1 } else { HOTEL };
                    assert_eq!(p.owner.is_some(), p.level > 0);
                    assert!(p.level <= top && (price(i) > 0 || p.level == 0));
                    assert!(p.owner.is_none_or(|o| g.alive >> o & 1 == 1));
                }
                assert!(g.fair.is_none_or(|(i, _)| g.plots[i].owner.is_some()));
            }
        }
    }

    #[test]
    fn three_thousand_random_games_end_without_a_refusal() {
        let mut x = 99u64;
        let mut rnd = move |n: usize| {
            x = x.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
            (x >> 33) as usize % n
        };
        let (mut chosen, mut invited, mut flown, mut thrown) = (0, 0, 0, 0);
        for game in 0..3_000 {
            let seats = 2 + game % 3;
            let mut g = Game::new(seats, rnd(seats)).expect("seats");
            while !g.over() {
                assert!(g.plies() < 20_000, "game {game} does not end");
                let open = g.flights();
                if open != 0 && rnd(4) > 0 {
                    assert!(g.clone().depart(None).is_some());
                    let list: Vec<usize> = (0..STOPS).filter(|&i| open >> i & 1 == 1).collect();
                    g.depart(Some(list[rnd(list.len())])).expect("an open square");
                    flown += 1;
                } else {
                    thrown += u32::from(g.players[g.turn].flight);
                    g.start(Roll::new(rnd(ROLLS)).expect("in range")).expect("open");
                }
                while g.roll.is_some() && !g.over() {
                    assert!(g.clone().decide(g.bot(), Aim::default(), 0).is_some());
                    let choices: Vec<u8> = g.choices().collect();
                    let c = choices[rnd(choices.len())];
                    let aim = Aim { target: Some(rnd(40)), lot: None };
                    let mut sell = 0;
                    if let Some(d) = g.dues(c, aim).filter(|d| d.open) {
                        let mut left: Vec<usize> = g.holdings(d.seat).collect();
                        let mut gain = 0;
                        while gain < d.short {
                            let i = left.swap_remove(rnd(left.len()));
                            gain += g.sale(i);
                            sell |= 1 << i;
                        }
                        chosen += 1;
                        invited += u32::from(d.seat != g.turn);
                    }
                    let r = g.decide(c, aim, sell).expect("a valid choice");
                    let sold = r.sold | r.drawn.map_or(0, |d| d.sold);
                    assert!(sell == 0 || sold == sell, "sells exactly what was chosen");
                }
            }
        }
        assert!(chosen > 1_000 && invited > 50 && flown > 1_000 && thrown > 100, "{chosen} {invited} {flown} {thrown}");
    }
}
