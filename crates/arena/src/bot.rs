//! The computer players: one seat's [`Input`] for a tick, from the arena's
//! state and the tick's number, the one [`Arena::step`] takes too.
//!
//! A bot reads no clock and keeps no generator: what it does by chance comes
//! from the tick, the tick's number and its seat, so the same number on every
//! tick still varies it. It remembers two things, the tick from which it may
//! plant again and its whim, so the same log gives the same bot moves on
//! every machine, and a bot can take a seat over at any tick.
//!
//! That memory is not in [`Arena::hash`]: it follows from the log. Online
//! the room adds to the log the tick from which a seat is a bot's and the
//! [`Level`]; every client, the room's own arena and the judge's replay
//! then start that seat's [`Bot::new`] at that tick and feed its input in
//! as they would a player's.
//!
//! Each tick, in this order:
//!
//! 1. If a beam is coming to its tile, it walks to the nearest tile no beam
//!    is coming to, through tiles it will have left before their beams, its
//!    own first: timed from where it stands, in units, the slide to a lane
//!    and the side it leaves a tile by counted. It prefers a way with two
//!    ticks to spare. With no way out it stays on the tile whose beam comes
//!    last.
//! 2. It walks to a pickup at most [`NEAR`] tiles away.
//! 3. On a tile where a canister would break a crate or catch a rival, it
//!    plants, but only if it could still walk out of the blast afterwards
//!    with two ticks to spare and without passing a rival, who could plant
//!    in its way.
//! 4. Otherwise it walks to the nearest such tile, trying the four nearest
//!    for a way out; if none has one, it walks to its nearest rival.
//!
//! Outside step 1 it never enters a tile a beam is coming to. The shutdown
//! needs no rule of its own: a ring about to be switched off is in the
//! danger map like a beam, at every level, so the bot leaves it in time,
//! and floor that is off stays danger, so it never goes back. A [`Level`] is
//! what a bot sees of the danger, how often it plants and how often it
//! dawdles: nothing hidden.
//!
//! That chance does two things. Every [`WHIM_TICKS`] it gives the
//! bot a whim: which way it looks first, so that of equally near tiles and
//! ways two bots do not take the same; and, for a level that has them, how
//! late it heeds a rival's canister and whether it sees chains. Each tick
//! it may make the bot wait in steps 3 and 4 ([`Level::pause`]), which
//! parts two equal bots that would mirror each other for ever. A whim holds
//! for seconds, so a bot does not change its mind every tick.
//!
//! What it does not do. Step 3 is no promise against rivals: one that is not
//! on the bot's way out when it plants can still seal it in, by planting in
//! the same tick or by walking into the way and planting later. Step 1 may
//! take a way past a rival, though step 3 counted on one that passes none,
//! and a rival who plants there shuts it in. And it does not plan to wait
//! for a beam to end and then cross.
//!
//! Halfway between two lanes the sim may slide a robot to the other lane;
//! there the bot centres itself first, so it walks the way it planned.
//!
//! The work of a tick is bounded and uses no heap: at most five forecasts
//! (each canister out goes off once in one, at most 64 of them) and five
//! searches over the [`CELLS`] tiles.

use crate::{along, centre, index, Arena, Canister, Cell, Input, Map, Seat, Tile, ASSEMBLY_HALL, CELLS, COLS, DOWN, LEFT, NEVER, RIGHT, SEATS, TILE, UP};
use alloc::vec::Vec;
use rng::Rng;

/// [`Arena::hash`] of [`golden_round`] once it is over, on every target.
pub const GOLDEN_HASH: u64 = 0x4861_ff76_75cd_8b34;

/// The round of bots the tests pin and the client plays again in the
/// browser: Normal, Easy, Normal and Easy on the Assembly Hall from seed 7.
pub fn golden_round() -> Arena {
    round_of_bots(&[NORMAL, EASY, NORMAL, EASY], 7)
}

/// A whole round of bots at `levels`, one a seat from seat 0, drawing one
/// number a tick from a generator seeded with `seed`.
pub fn round_of_bots(levels: &[Level], seed: u64) -> Arena {
    play_round(&ASSEMBLY_HALL, levels, seed, |_, _, _| {})
}

/// [`round_of_bots`] on `map`, with `each` shown the arena before every
/// tick, the bots' inputs for it, which it may change, and the tick's
/// number.
pub fn play_round(map: &Map, levels: &[Level], seed: u64, each: impl FnMut(&Arena, &mut [Input; SEATS], u32)) -> Arena {
    play_from(Arena::new(map, levels.len().min(SEATS) as u8), levels, seed, each)
}

/// [`play_round`] from `arena` on, which says who plays which animal
/// ([`Arena::of`]): a bot of `levels` for each of its seats from seat 0.
pub fn play_from(mut arena: Arena, levels: &[Level], seed: u64, mut each: impl FnMut(&Arena, &mut [Input; SEATS], u32)) -> Arena {
    let mut bots: Vec<Bot> = levels.iter().map(|level| Bot::new(*level)).collect();
    let (mut rng, mut events) = (Rng::new(seed), Vec::new());
    while !arena.over {
        let random = rng.next_u64() as u32;
        let mut inputs = [Input::default(); SEATS];
        for ((input, bot), seat) in inputs.iter_mut().zip(&mut bots).zip(0u8..) {
            *input = bot.input(&arena, seat, random);
        }
        each(&arena, &mut inputs, random);
        events.clear();
        arena.step(&inputs, random, &mut events);
    }
    arena
}

/// How far a bot goes for a pickup, in tiles.
pub const NEAR: u8 = 6;
const TRIES: usize = 4;
/// A bot takes a new whim every this many ticks.
pub const WHIM_TICKS: u32 = 64;

/// What makes one level play worse than another.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Level {
    /// It heeds a rival's canister only this many ticks before it goes off.
    /// Its own it always heeds.
    pub notice: u32,
    /// Its whim makes that up to this many ticks later.
    pub late: u32,
    /// Ticks it lets pass after planting before it plants again.
    pub rest: u32,
    /// It sees that one canister will set another off early under one whim
    /// in this many: 1 always, 0 never.
    pub chains: u32,
    /// With no beam to flee and no pickup to fetch, it waits one tick in
    /// this many, by its chance: 0 never. It is what parts two bots
    /// that would mirror each other.
    pub pause: u8,
}

/// Heeds a rival's canister between 1.2 s and 0.6 s before it goes off,
/// plants once in four seconds at most, is fooled by chains half the time
/// and dawdles one tick in four.
pub const EASY: Level = Level { notice: 24, late: 12, rest: 80, chains: 2, pause: 4 };
/// Sees every canister and every chain, and plants whenever it is worth it,
/// bar one tick in eight.
pub const NORMAL: Level = Level { notice: NEVER, late: 0, rest: 0, chains: 1, pause: 8 };
/// The levels by number, as an online room names the bot it seats.
pub const LEVELS: [Level; 2] = [EASY, NORMAL];

/// One seat's computer player.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Bot {
    pub level: Level,
    /// The tick from which it may plant again.
    pub rested: u32,
    /// What it took from its chance last: which way it looks first
    /// (bits 0 to 2), how late it heeds a rival's canister (bits 8 to 15)
    /// and whether it sees chains (from bit 16). Bit 3 is always set, so it
    /// is 0 only until its first tick.
    pub whim: u32,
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

    fn nearest(&self) -> impl DoubleEndedIterator<Item = usize> + '_ {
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

fn reach(arena: &Arena, from: Cell, dirs: [u8; 4], pass: impl Fn(usize, usize, u8, u8, u8) -> bool) -> Reach {
    let mut reach = Reach { order: [0; CELLS], steps: [u8::MAX; CELLS], first: [0; CELLS], found: 0 };
    if let Some(k) = index(from) {
        reach.add(k, 0, 0);
    }
    let mut next = 0;
    while let Some(k) = reach.order.get(next).filter(|_| next < reach.found).map(|id| usize::from(*id)) {
        let (steps, came) = (reach.steps(k), reach.dir(k));
        for dir in dirs {
            let Some((_, to)) = along(cell(k), dir, 1).next() else { continue };
            let Some(j) = index(to).filter(|j| reach.steps(*j) == u8::MAX) else { continue };
            let first = if came == 0 { dir } else { came };
            if arena.open(to) && pass(k, j, steps, first, dir) {
                reach.add(j, steps.saturating_add(1), first);
            }
        }
        next = next.saturating_add(1);
    }
    reach
}

impl Bot {
    pub fn new(level: Level) -> Bot {
        Bot { level, rested: 0, whim: 0 }
    }

    fn sees(&self, arena: &Arena, seat: u8, plan: Option<Canister>) -> ([u32; CELLS], [Tile; CELLS]) {
        let late = (self.whim >> 8 & 0xff).checked_rem(self.level.late.saturating_add(1)).unwrap_or(0);
        let (now, notice) = (arena.tick, self.level.notice.saturating_sub(late));
        let chains = (self.whim >> 16).checked_rem(self.level.chains) == Some(0);
        arena.forecast(plan, chains, |c| if c.owner == seat || c.due.saturating_sub(now) <= notice { c.due } else { NEVER })
    }

    /// [`Arena::danger`] as this level sees it for `seat`: a level may miss
    /// a rival's canister that is not about to go off, or a chain.
    pub fn danger(&self, arena: &Arena, seat: u8) -> [u32; CELLS] {
        self.sees(arena, seat, None).0
    }

    /// What `seat` holds down this tick, `random` being the tick's number
    /// that [`Arena::step`] takes too. Nothing if the seat is empty or
    /// knocked out, or the round is over.
    ///
    /// It moves the bot's memory on, so ask it exactly once for every tick
    /// stepped, before [`Arena::step`] and with the same number: machines
    /// that do so get the same moves, and one that asks twice does not. In
    /// which order the seats are asked does not matter.
    pub fn input(&mut self, arena: &Arena, seat: u8, random: u32) -> Input {
        let Some(me) = arena.seats.get(usize::from(seat)).filter(|p| p.alive && !arena.over) else { return Input::default() };
        let (now, here, at) = (arena.tick, tile_of(me), (me.x, me.y));
        let mut noise = Rng::new(u64::from(now) << 40 | u64::from(seat) << 32 | u64::from(random));
        let (whim, pause) = (noise.next_u64() as u32 | 8, self.level.pause != 0 && noise.below(usize::from(self.level.pause)) == 0);
        if self.whim == 0 || now.checked_rem(WHIM_TICKS) == Some(0) {
            self.whim = whim;
        }
        let units = i32::from(me.speed.max(1));
        let rival = |at: Cell| arena.seats.iter().zip(0u8..).any(|(p, s)| s != seat && p.alive && tile_of(p) == at);
        let lead = |from: (i32, i32), dir: u8| {
            let start = (from.0.div_euclid(TILE), from.1.div_euclid(TILE));
            let to = along(start, dir, 1).next().map_or(start, |(_, to)| to);
            from.0.wrapping_sub(centre(to.0)).wrapping_abs().wrapping_add(from.1.wrapping_sub(centre(to.1)).wrapping_abs())
        };
        let nearest_first = |from: (i32, i32)| {
            let mut dirs = [UP, DOWN, LEFT, RIGHT];
            dirs.rotate_left(usize::from((self.whim & 3) as u8));
            if self.whim & 4 != 0 {
                dirs.reverse();
            }
            for _ in 0..3 {
                for i in 0..3 {
                    let pair = (dirs.get(i).copied().unwrap_or(0), dirs.get(i.saturating_add(1)).copied().unwrap_or(0));
                    if lead(from, pair.1) < lead(from, pair.0) {
                        dirs.swap(i, i.saturating_add(1));
                    }
                }
            }
            dirs
        };
        let gone = |from: (i32, i32), first: u8, steps: u8, dir: u8| {
            let on = i32::from(steps).wrapping_sub(1).wrapping_mul(TILE).wrapping_add(TILE / 2).wrapping_add(i32::from(matches!(dir, UP | LEFT)));
            let far = lead(from, first).wrapping_add(on).wrapping_add(units).wrapping_sub(1);
            u32::try_from(far.div_euclid(units)).unwrap_or(0)
        };
        let way_out = |danger: &[u32; CELLS], from: (i32, i32), spare: u32, past_rivals: bool| {
            let in_time = |k: usize, j: usize, steps: u8, first: u8, dir: u8| {
                let last_move = now.saturating_add(gone(from, first, steps, dir)).saturating_add(spare);
                danger.get(k).is_some_and(|beam| beam.saturating_add(2) > last_move) && (past_rivals || !rival(cell(j)))
            };
            let ways = reach(arena, (from.0.div_euclid(TILE), from.1.div_euclid(TILE)), nearest_first(from), in_time);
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
            let last = ways.nearest().rev().max_by_key(|k| danger.get(*k).copied().unwrap_or(0));
            return walk(out.or(last).map_or(0, |k| ways.dir(k)));
        }

        let ways = reach(arena, here, nearest_first(at), |_, k, _, _, _| safe(k));
        let wanted = |k: &usize| matches!(arena.tile(cell(*k)), Tile::Stock | Tile::Range | Tile::Speed);
        if let Some(k) = ways.nearest().take_while(|k| ways.steps(*k) <= NEAR).find(wanted) {
            return walk(ways.dir(k));
        }

        if pause {
            return Input::default();
        }
        let worth = |k: &usize| {
            let plan = arena.canister(seat, me, cell(*k));
            let catches = |dir: u8| {
                let reached = along(plan.at, dir, plan.range).map(|(_, at)| at);
                let mut tiles = reached.map(|at| (at, index(at).and_then(|i| left.get(i)).copied().unwrap_or(Tile::Pillar)));
                tiles.find(|(at, tile)| matches!(tile, Tile::Pillar | Tile::Crate | Tile::Shut) || rival(*at)).is_some_and(|(_, tile)| !matches!(tile, Tile::Pillar | Tile::Shut))
            };
            rival(plan.at) || (UP..=RIGHT).any(catches)
        };
        let escapes = |k: &usize| {
            let plan = arena.canister(seat, me, cell(*k));
            let from = if plan.at == here { at } else { (centre(plan.at.0), centre(plan.at.1)) };
            way_out(&self.sees(arena, seat, Some(plan)).0, from, 3, false).1.is_some()
        };
        let Some(goal) = ways.nearest().filter(worth).take(TRIES).find(escapes) else {
            return walk(ways.nearest().find(|k| rival(cell(*k))).map_or(0, |k| ways.dir(k)));
        };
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
