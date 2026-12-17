//! The computer players: one seat's [`Input`] for a tick, from the arena's
//! state and nothing else.
//!
//! A bot draws no random number and reads no clock. Its only memory is the
//! tick from which it may plant again, so the same round gives the same bot
//! moves on every machine, and a bot can take a seat over at any tick.
//!
//! That memory is not in [`Arena::hash`]: it follows from the log. Online
//! the room steps no rules, so it only adds to the log the tick from which
//! a seat is a bot's and the [`Level`]; every client, and the judge's
//! replay, then starts that seat's [`Bot::new`] at that tick and feeds its
//! input in as it would a player's.
//!
//! Each tick, in this order:
//!
//! 1. If a beam is coming to its tile, it walks to the nearest tile no beam
//!    is coming to, through tiles it reckons to have left before their
//!    beams, its own first: timed from where it stands, in units, the slide
//!    to a lane counted. It prefers a way with two ticks to spare.
//! 2. It walks to a pickup at most [`NEAR`] tiles away.
//! 3. On a tile where a canister would break a crate or catch a rival, it
//!    plants, but only if it could still walk out of the blast afterwards
//!    with two ticks to spare and without passing a rival, who could plant
//!    in its way.
//! 4. Otherwise it walks to the nearest such tile, trying the four nearest
//!    for a way out.
//!
//! Outside step 1 it never enters a tile a beam is coming to. A [`Level`] is
//! what a bot sees of the danger and how often it plants: nothing hidden.
//!
//! Step 3 is no promise against rivals. One that is not on the bot's way
//! out when it plants can still seal it in: by planting in the same tick,
//! or by walking into the way and planting later.
//!
//! Halfway between two lanes the sim may slide a robot to the other lane;
//! there the bot centres itself first, so it walks the way it planned.
//!
//! The work of a tick is bounded and uses no heap: at most five forecasts
//! (each canister out goes off once in one, at most 64 of them) and five
//! searches over the [`CELLS`] tiles.

use crate::{along, centre, index, Arena, Canister, Cell, Input, Seat, Tile, CELLS, COLS, DOWN, NEVER, RIGHT, TILE, UNITS_PER_TICK, UP};

/// How far a bot goes for a pickup, in tiles.
pub const NEAR: u8 = 6;
const TRIES: usize = 4;

/// What makes one level play worse than another.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Level {
    /// It heeds a rival's canister only this many ticks before it goes off.
    /// Its own it always heeds.
    pub notice: u32,
    /// Ticks it lets pass after planting before it plants again.
    pub rest: u32,
    /// Whether it sees that one canister will set another off early.
    pub chains: bool,
}

/// Heeds a rival's canister a second before it goes off, plants once in
/// four seconds at most, and is fooled by chains.
pub const EASY: Level = Level { notice: 20, rest: 80, chains: false };
/// Sees every canister and every chain, and plants whenever it is worth it.
pub const NORMAL: Level = Level { notice: NEVER, rest: 0, chains: true };

/// One seat's computer player.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Bot {
    pub level: Level,
    /// The tick from which it may plant again.
    pub rested: u32,
}

struct Reach {
    order: [u8; CELLS],
    steps: [u8; CELLS],
    first: [u8; CELLS],
    found: usize,
}

impl Reach {
    fn add(&mut self, k: usize, steps: u8, first: u8) {
        let slots = (self.steps.get_mut(k), self.first.get_mut(k), self.order.get_mut(self.found));
        if let ((Some(s), Some(f), Some(o)), Ok(id)) = (slots, u8::try_from(k)) {
            (*s, *f, *o) = (steps, first, id);
            self.found = self.found.saturating_add(1);
        }
    }

    fn nearest(&self) -> impl Iterator<Item = usize> + '_ {
        self.order.iter().take(self.found).map(|id| usize::from(*id))
    }

    fn steps(&self, k: usize) -> u8 {
        self.steps.get(k).copied().unwrap_or(u8::MAX)
    }

    fn dir(&self, k: usize) -> u8 {
        self.first.get(k).copied().unwrap_or(0)
    }
}

fn cell(k: usize) -> Cell {
    let k = i32::from(u8::try_from(k).unwrap_or(0));
    (k.rem_euclid(COLS), k.div_euclid(COLS))
}

fn tile_of(p: &Seat) -> Cell {
    (p.x.div_euclid(TILE), p.y.div_euclid(TILE))
}

fn reach(arena: &Arena, from: Cell, pass: impl Fn(usize, u8, u8) -> bool) -> Reach {
    let mut reach = Reach { order: [0; CELLS], steps: [u8::MAX; CELLS], first: [0; CELLS], found: 0 };
    if let Some(k) = index(from) {
        reach.add(k, 0, 0);
    }
    let mut next = 0;
    while let Some(k) = reach.order.get(next).filter(|_| next < reach.found).map(|id| usize::from(*id)) {
        let (steps, came) = (reach.steps(k).saturating_add(1), reach.dir(k));
        for dir in UP..=RIGHT {
            let Some((_, to)) = along(cell(k), dir, 1).next() else { continue };
            let Some(j) = index(to).filter(|j| reach.steps(*j) == u8::MAX) else { continue };
            let first = if came == 0 { dir } else { came };
            if arena.open(to) && pass(j, steps, first) {
                reach.add(j, steps, first);
            }
        }
        next = next.saturating_add(1);
    }
    reach
}

impl Bot {
    pub fn new(level: Level) -> Bot {
        Bot { level, rested: 0 }
    }

    fn sees(&self, arena: &Arena, seat: u8, plan: Option<Canister>) -> ([u32; CELLS], [Tile; CELLS]) {
        let (now, notice) = (arena.tick, self.level.notice);
        arena.forecast(plan, self.level.chains, |c| if c.owner == seat || c.due.saturating_sub(now) <= notice { c.due } else { NEVER })
    }

    /// [`Arena::danger`] as this level sees it for `seat`: a level may miss
    /// a rival's canister that is not about to go off, or a chain.
    pub fn danger(&self, arena: &Arena, seat: u8) -> [u32; CELLS] {
        self.sees(arena, seat, None).0
    }

    /// What `seat` holds down this tick. Nothing if the seat is empty or
    /// knocked out, or the round is over.
    ///
    /// It moves the bot's memory on, so ask it exactly once for every tick
    /// stepped, the seats in order, before [`Arena::step`]: machines that
    /// do so get the same moves, and one that asks twice does not.
    pub fn input(&mut self, arena: &Arena, seat: u8) -> Input {
        let Some(me) = arena.seats.get(usize::from(seat)).filter(|p| p.alive && !arena.over) else { return Input::default() };
        let (now, here, at) = (arena.tick, tile_of(me), (me.x, me.y));
        let units = i32::from(me.speed.max(1)).wrapping_mul(UNITS_PER_TICK);
        let rival = |at: Cell| arena.seats.iter().zip(0u8..).any(|(p, s)| s != seat && p.alive && tile_of(p) == at);
        let gone = |from: (i32, i32), first: u8, steps: u8| {
            let start = (from.0.div_euclid(TILE), from.1.div_euclid(TILE));
            let to = along(start, first, 1).next().map_or(start, |(_, to)| to);
            let lead = from.0.wrapping_sub(centre(to.0)).wrapping_abs().wrapping_add(from.1.wrapping_sub(centre(to.1)).wrapping_abs());
            let far = lead.wrapping_add(i32::from(steps).wrapping_sub(1).wrapping_mul(TILE)).wrapping_add(TILE / 2).wrapping_add(units);
            u32::try_from(far.div_euclid(units)).unwrap_or(0)
        };
        let way_out = |danger: &[u32; CELLS], from: (i32, i32), spare: u32, past_rivals: bool| {
            let start = (from.0.div_euclid(TILE), from.1.div_euclid(TILE));
            let left_by = |k: usize, first: u8, steps: u8| {
                let last_move = now.saturating_add(gone(from, first, steps)).saturating_add(spare);
                danger.get(k).is_some_and(|beam| beam.saturating_add(2) > last_move)
            };
            let in_time = |k: usize, steps: u8, first: u8| {
                let off_its_tile = index(start).is_some_and(|own| left_by(own, first, 0));
                off_its_tile && left_by(k, first, steps) && (past_rivals || !rival(cell(k)))
            };
            let ways = reach(arena, start, in_time);
            let safe = ways.nearest().find(|k| danger.get(*k) == Some(&NEVER));
            (ways, safe)
        };
        let walk = |dir: u8| {
            let (mut after, to) = (*me, along(here, dir, 1).next().map_or(here, |(_, to)| to));
            arena.walk(&mut after, dir);
            let strays = ![here, to].contains(&tile_of(&after));
            let centring = if me.x.rem_euclid(TILE) == 0 { RIGHT } else { DOWN };
            Input { dir: if strays { centring } else { dir }, plant: false }
        };

        let (danger, left) = self.sees(arena, seat, None);
        let safe = |k: usize| danger.get(k) == Some(&NEVER);
        if !index(here).is_some_and(safe) {
            let (ways, out) = match way_out(&danger, at, 2, true) {
                (_, None) => way_out(&danger, at, 0, true),
                found => found,
            };
            let last = ways.nearest().max_by_key(|k| danger.get(*k).copied().unwrap_or(0));
            return walk(out.or(last).map_or(0, |k| ways.dir(k)));
        }

        let ways = reach(arena, here, |k, _, _| safe(k));
        let wanted = |k: &usize| matches!(arena.tile(cell(*k)), Tile::Stock | Tile::Range | Tile::Speed);
        if let Some(k) = ways.nearest().take_while(|k| ways.steps(*k) <= NEAR).find(wanted) {
            return walk(ways.dir(k));
        }

        let worth = |k: &usize| {
            let plan = arena.canister(seat, me, cell(*k));
            let catches = |dir: u8| {
                let reached = along(plan.at, dir, plan.range).map(|(_, at)| at);
                let mut tiles = reached.map(|at| (at, index(at).and_then(|i| left.get(i)).copied().unwrap_or(Tile::Pillar)));
                tiles.find(|(at, tile)| matches!(tile, Tile::Pillar | Tile::Crate) || rival(*at)).is_some_and(|(_, tile)| tile != Tile::Pillar)
            };
            rival(plan.at) || (UP..=RIGHT).any(catches)
        };
        let escapes = |k: &usize| {
            let plan = arena.canister(seat, me, cell(*k));
            let from = if plan.at == here { at } else { (centre(plan.at.0), centre(plan.at.1)) };
            way_out(&self.sees(arena, seat, Some(plan)).0, from, 3, false).1.is_some()
        };
        let Some(goal) = ways.nearest().filter(worth).take(TRIES).find(escapes) else { return Input::default() };
        if ways.steps(goal) > 0 {
            return walk(ways.dir(goal));
        }
        let out = arena.canisters.iter().filter(|c| c.owner == seat).count();
        let plant = out < usize::from(me.stock) && now >= self.rested && arena.open(here);
        if plant {
            self.rested = now.saturating_add(self.level.rest);
        }
        Input { dir: 0, plant }
    }
}
