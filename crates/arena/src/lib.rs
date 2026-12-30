//! The Bomb Factory arena: a deterministic simulation, with no rendering and
//! no dependency but the workspace's seeded generator, `crates/rng`.
//!
//! The same code is meant to run a round offline, on every client of an
//! online room and on a server that checks a result: the same map, the same
//! inputs and the same number per tick give the same state on every machine
//! (`docs/adr/0011-arena-lockstep-with-a-server-clock.md`). So the crate is
//! `no_std`, holds no clock and no generator of its own, and counts in whole
//! numbers of a fixed width, wrapping or saturating. Nothing here may panic:
//! a release build aborts on one. The lints below and `tests/determinism.rs`
//! hold it to that.
//!
//! A position is in units, [`TILE`] of them to a tile, and a speed is a
//! whole number of units per tick. A robot starts with the speed, the
//! canisters and the range of its animal ([`ANIMALS`], [`Arena::of`]). A robot is always on a lane (the line
//! through a row's or a column's tile centres) and its tile is the one its
//! position falls in.
//!
//! One [`Arena::step`] is one tick, [`TICKS_PER_SECOND`] of them a second:
//!
//! 1. Overtime starts at [`OVERTIME_TICK`]: a canister planted from then on
//!    has the short fuse and one more tile of range.
//! 2. Each robot walks, then takes the pickup on its tile and plants. The
//!    seats take their turns in an order that changes with the tick and
//!    comes round every four: seats 0 1 2 3, then 1 0 3 2, 2 3 0 1 and
//!    3 2 1 0. So each seat goes before each other one two ticks in four,
//!    however many play: into a tile a canister was just planted on, onto a
//!    pickup two robots reach together, and in which of two canisters
//!    planted in one tick goes off first. With four seated, each also goes
//!    first one tick in four; with three, seat 2 goes first on two. Turning
//!    between two lanes, a robot first slides to the nearer lane that is
//!    open ahead and spends what is left of the step on the turn.
//!    The slide never heads for floor that is switched off: a robot only
//!    walks onto it straight. Robots walk through each other; a canister
//!    stops every robot but the one standing on it. A robot that walks into
//!    a beam, or onto floor that is switched off, does neither.
//! 3. The shutdown ends a round that the robots do not. From
//!    [`SHUTDOWN_TICK`] the floor is switched off ring by ring, the outer
//!    edge first, a ring every [`SHUTDOWN_EVERY`] ticks and
//!    [`SHUTDOWN_RINGS`] of them: on a map of 13 by 9 that leaves five
//!    tiles of the middle row for the last ten seconds. A ring goes all at
//!    once, before that tick's canisters go off: its crates, pickups and
//!    canisters are gone, and no canister of it goes off. Its pillars
//!    stay. It never comes on again.
//! 4. A canister whose fuse has run out, or whose tile a beam covers, goes
//!    off. Of those ready at once the one planted first goes next, and each
//!    blast sees the crates the one before it broke. A beam passes over a
//!    pickup and leaves it, and stops at floor that is switched off.
//! 5. A robot on a tile a beam covers is knocked out, by the seat whose beam
//!    reached that tile last; of two that reach it in one tick, by the one
//!    whose canister went off first. That seat scores it, also when it
//!    goes out in the same tick; its own knockout never counts. A robot on
//!    floor that is switched off is knocked out too, whenever it got
//!    there, and nobody scores it.
//! 6. The round ends with one robot standing, or none, or at [`ROUND_TICKS`].
//!    Robots that go out in the same tick share a place, whatever they
//!    scored; robots standing at time up are ranked by their knockouts.
//!
//! [`Arena::danger`] says when a beam will next cover each tile, and when
//! a ring is about to be switched off, for the client's warning stripes and
//! for the computer players in [`bot`].

#![no_std]
#![forbid(unsafe_code)]
#![deny(
    clippy::arithmetic_side_effects,
    clippy::expect_used,
    clippy::float_arithmetic,
    clippy::indexing_slicing,
    clippy::panic,
    clippy::unwrap_used
)]

extern crate alloc;

pub mod bot;

use alloc::vec::Vec;
use rng::Rng;

pub const COLS: i32 = 13;
pub const ROWS: i32 = 9;
pub const CELLS: usize = (COLS * ROWS) as usize;
pub const SEATS: usize = 4;
/// Units to a tile: at 20 ticks a second, 3 units a tick is one tile a second.
pub const TILE: i32 = 60;
pub const TICKS_PER_SECOND: u32 = 20;
/// What a speed pickup adds, in units a tick: one more tile a second.
pub const SPEED_STEP: u8 = (TILE / TICKS_PER_SECOND as i32) as u8;
pub const FUSE_TICKS: u32 = 48;
pub const OVERTIME_FUSE_TICKS: u32 = 32;
pub const BEAM_TICKS: u32 = 10;
pub const OVERTIME_TICK: u32 = 90 * TICKS_PER_SECOND;
pub const ROUND_TICKS: u32 = 120 * TICKS_PER_SECOND;
/// The tick the shutdown switches the outer ring of the floor off.
pub const SHUTDOWN_TICK: u32 = OVERTIME_TICK + 5 * TICKS_PER_SECOND;
/// Ticks from one ring to the next one in.
pub const SHUTDOWN_EVERY: u32 = 5 * TICKS_PER_SECOND;
/// The rings that are switched off; the tiles inside the last one stay on.
pub const SHUTDOWN_RINGS: u32 = 4;
/// A ring is in [`Arena::danger`] from this many ticks before it goes.
pub const SHUTDOWN_WARNING: u32 = 3 * TICKS_PER_SECOND;
/// In [`Event::Ko`]: no seat's beam did it, the floor was switched off.
pub const NOBODY: u8 = u8::MAX;
pub const MAX_STOCK: u8 = 5;
pub const MAX_RANGE: u8 = 6;
/// In units a tick: seven tiles a second.
pub const MAX_SPEED: u8 = 7 * SPEED_STEP;

/// What a robot starts a round with. A pickup adds one canister, one tile
/// of range or [`SPEED_STEP`] units a tick of speed, up to [`MAX_STOCK`],
/// [`MAX_RANGE`] and [`MAX_SPEED`], the same for every animal: a profile is
/// a head start, and robots at all three caps are alike.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Profile {
    /// Units a tick ([`SPEED_STEP`] of them are a tile a second).
    pub speed: u8,
    /// Canisters it may have out at once.
    pub stock: u8,
    pub range: u8,
}

/// The all-rounder, and what every robot of [`Arena::new`] is.
pub const CRAB: Profile = Profile { speed: 12, stock: 1, range: 2 };
/// Slow, with the long blast.
pub const WHALE: Profile = Profile { speed: 11, stock: 1, range: 3 };
/// Slow, with two canisters.
pub const TURTLE: Profile = Profile { speed: 10, stock: 2, range: 2 };
/// Fast, with the short blast.
pub const DUCK: Profile = Profile { speed: 13, stock: 1, range: 1 };
/// The animals by number, as a round's start and its log name them. None is
/// best at everything, and over many rounds of the bots none wins far more
/// than another (`tests/bots.rs`).
pub const ANIMALS: [Profile; 4] = [CRAB, WHALE, TURTLE, DUCK];
/// In [`Arena::danger`]: no beam is coming.
pub const NEVER: u32 = u32::MAX;

/// A direction of [`Input::dir`] and [`Seat::facing`]; 0 is standing still.
pub const UP: u8 = 1;
pub const DOWN: u8 = 2;
pub const LEFT: u8 = 3;
pub const RIGHT: u8 = 4;

/// (column, row) of a tile, from the top left.
pub type Cell = (i32, i32);

/// A map: [`ROWS`] lines of [`COLS`] characters. `#` is a pillar and `~`
/// one the client draws as water; `+` is a crate, and `c`, `b`, `s` and `p`
/// are crates it draws as a crate, a barrel, a shell and a palm; `1` to `4`
/// the tile a seat starts on, anything else floor.
pub type Map = [&'static str; ROWS as usize];

/// The first map. Seats 1 and 2 face each other, so do 3 and 4, both halves
/// mirror and every seat starts with eight open tiles: a round of two is
/// even, and no seat of four has more room than another.
pub const ASSEMBLY_HALL: Map = [
    "..#+..1..+#..",
    "+#++#...#++#+",
    ".+.#.+#+.#.+.",
    "#..+.#+#.+..#",
    "3.#++...++#.4",
    "#..+.#+#.+..#",
    ".+.#.+#+.#.+.",
    "+#++#...#++#+",
    "..#+..2..+#..",
];

/// The maps a round may be played on, by number: the [`ASSEMBLY_HALL`]
/// first. Every one mirrors both ways, starts each seat in a closed pocket
/// of as many tiles as every other seat's with a way out of its first
/// blast, opens every tile once its crates break, has a way from every tile
/// to the five the shutdown leaves that never steps outward, keeps those
/// five free of pillars, and has 28 to 42 crates. Every one but
/// the Assembly Hall, kept as it was for its golden rounds, also gives each
/// seat as many crates in reach of its pocket and as many tiles safe from
/// its first canister (`tests/rules.rs`).
pub const MAPS: [Map; 6] = [
    ASSEMBLY_HALL,
    [
        "b.b.c.1.c.b.b",
        ".###c.#.c###.",
        "cb###.c.###bc",
        "...~~~c~~~...",
        "3#c.b...b.c#4",
        "...~~~c~~~...",
        "cb###.c.###bc",
        ".###c.#.c###.",
        "b.b.c.2.c.b.b",
    ],
    [
        "..s#s.1.s#s..",
        ".##.s.#.s.##.",
        "ss###.s.###ss",
        "...#s#.#s#...",
        "3#s..s.s..s#4",
        "...#s#.#s#...",
        "ss###.s.###ss",
        ".##.s.#.s.##.",
        "..s#s.2.s#s..",
    ],
    [
        "...p..1..p...",
        "p.p.p...p.p.p",
        ".p.p.p#p.p.p.",
        "..p.p...p.p..",
        "3.#.p...p.#.4",
        "..p.p...p.p..",
        ".p.p.p#p.p.p.",
        "p.p.p...p.p.p",
        "...p..2..p...",
    ],
    [
        "c...b.1.b...c",
        ".#.#c.#.c#.#.",
        "cc.#bc.cb#.cc",
        "..b.c.#.c.b..",
        "3#.cb...bc.#4",
        "..b.c.#.c.b..",
        "cc.#bc.cb#.cc",
        ".#.#c.#.c#.#.",
        "c...b.2.b...c",
    ],
    [
        "..c.b.1.b.c..",
        ".###b.~.b###.",
        "cb#.#.~.#.#bc",
        "...c.c~c.c...",
        "3##.b...b.##4",
        "...c.c~c.c...",
        "cb#.#.~.#.#bc",
        ".###b.~.b###.",
        "..c.b.2.b.c..",
    ],
];

/// What a tile holds. [`Tile::Stock`], [`Tile::Range`] and [`Tile::Speed`]
/// are pickups: one more canister out at once, one more tile of range, one
/// more tile a second.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum Tile {
    Floor,
    Pillar,
    Crate,
    Stock,
    Range,
    Speed,
    /// Floor the shutdown switched off: a robot on it is knocked out and a
    /// beam stops at it.
    Shut,
}

/// What one seat holds down during one tick.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Input {
    /// 0, or [`UP`], [`DOWN`], [`LEFT`], [`RIGHT`]; anything else is 0.
    pub dir: u8,
    pub plant: bool,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Seat {
    pub x: i32,
    pub y: i32,
    pub facing: u8,
    pub alive: bool,
    /// Canisters it may have out at once.
    pub stock: u8,
    pub range: u8,
    /// Units a tick.
    pub speed: u8,
    /// Other robots its beams knocked out.
    pub kos: u8,
    /// The tick it was knocked out on.
    pub out: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Canister {
    pub at: Cell,
    pub owner: u8,
    pub range: u8,
    /// The tick it goes off on.
    pub due: u32,
}

/// The beam over a tile: it burns while the tick is below `until`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Hot {
    pub until: u32,
    pub by: u8,
}

/// What happened in a tick, in order, for the client to draw and sound.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Event {
    Planted { seat: u8, at: Cell },
    /// A canister went off: the tiles its beam covers up, down, left and
    /// right of `at`. It follows the crates it broke.
    Beam { seat: u8, at: Cell, arms: [u8; 4] },
    /// `drop` is the pickup left behind, or [`Tile::Floor`].
    CrateBroken { at: Cell, drop: Tile },
    Pickup { seat: u8, at: Cell, kind: Tile },
    /// `by` is the seat whose beam it was, or [`NOBODY`] on floor that is
    /// switched off.
    Ko { seat: u8, by: u8 },
    Overtime,
    /// Ring `ring` of the floor, 0 the outer edge, will be switched off in
    /// [`SHUTDOWN_WARNING`] ticks.
    ShutdownWarning { ring: u8 },
    /// Ring `ring` of the floor was switched off. It precedes the tick's
    /// beams.
    Shutdown { ring: u8 },
    /// Each seat's place, 1 the best and shared when even; 0 for an empty
    /// seat. A robot standing beats one knocked out. Among those standing
    /// more knockouts are better. Among the rest only the tick counts: later
    /// is better, and robots knocked out in the same tick share a place
    /// whatever they scored, so the last ones going out together draw.
    End { ranks: [u8; SEATS] },
}

#[derive(Clone, Debug)]
pub struct Arena {
    pub tick: u32,
    pub over: bool,
    pub players: u8,
    pub tiles: [Tile; CELLS],
    pub hot: [Hot; CELLS],
    pub seats: [Seat; SEATS],
    /// In the order they were planted.
    pub canisters: Vec<Canister>,
}

fn delta(dir: u8) -> Option<Cell> {
    match dir {
        UP => Some((0, -1)),
        DOWN => Some((0, 1)),
        LEFT => Some((-1, 0)),
        RIGHT => Some((1, 0)),
        _ => None,
    }
}

fn centre(tile: i32) -> i32 {
    tile.wrapping_mul(TILE).wrapping_add(TILE / 2)
}

fn along(at: Cell, dir: u8, range: u8) -> impl Iterator<Item = (u8, Cell)> {
    let (dx, dy) = delta(dir).unwrap_or((0, 0));
    (1..=range).map(move |n| (n, (at.0.wrapping_add(dx.wrapping_mul(i32::from(n))), at.1.wrapping_add(dy.wrapping_mul(i32::from(n))))))
}

/// The tick the shutdown switches the tile `at` off: its ring's, counted
/// from the nearest edge of the map. [`NEVER`] inside the last ring.
pub fn shutdown_tick(at: Cell) -> u32 {
    let edge = at.0.min(COLS.wrapping_sub(1).wrapping_sub(at.0)).min(at.1).min(ROWS.wrapping_sub(1).wrapping_sub(at.1));
    let ring = u32::try_from(edge).ok().filter(|ring| *ring < SHUTDOWN_RINGS);
    ring.map_or(NEVER, |ring| SHUTDOWN_TICK.wrapping_add(ring.wrapping_mul(SHUTDOWN_EVERY)))
}

fn ring_going(tick: u32) -> Option<u8> {
    let ring = (0..SHUTDOWN_RINGS).find(|ring| SHUTDOWN_TICK.wrapping_add(ring.wrapping_mul(SHUTDOWN_EVERY)) == tick);
    ring.and_then(|ring| u8::try_from(ring).ok())
}

fn index((col, row): Cell) -> Option<usize> {
    let inside = (0..COLS).contains(&col) && (0..ROWS).contains(&row);
    u16::try_from(row.wrapping_mul(COLS).wrapping_add(col)).ok().filter(|_| inside).map(usize::from)
}

impl Arena {
    /// A round on `map` for seats `0..players`, each robot on its start tile
    /// and every one a [`CRAB`].
    pub fn new(map: &Map, players: u8) -> Arena {
        Arena::of(map, [0; SEATS].get(..usize::from(players).min(SEATS)).unwrap_or(&[]))
    }

    /// A round on `map` for one seat an animal of `animals` (a number of
    /// [`ANIMALS`]; any other is the [`CRAB`]), at most [`SEATS`] of them
    /// from seat 0, each robot on its start tile with its animal's
    /// [`Profile`].
    pub fn of(map: &Map, animals: &[u8]) -> Arena {
        let mut arena = Arena {
            tick: 0,
            over: false,
            players: animals.len().min(SEATS) as u8,
            tiles: [Tile::Floor; CELLS],
            hot: [Hot::default(); CELLS],
            seats: [Seat::default(); SEATS],
            canisters: Vec::new(),
        };
        let bytes = map.iter().flat_map(|row| row.bytes().chain(core::iter::repeat(b'#')).take(COLS as usize));
        for ((tile, byte), i) in arena.tiles.iter_mut().zip(bytes).zip(0i32..) {
            *tile = match byte {
                b'#' | b'~' => Tile::Pillar,
                b'+' | b'c' | b'b' | b's' | b'p' => Tile::Crate,
                _ => Tile::Floor,
            };
            let seat = byte.wrapping_sub(b'1');
            if let Some(p) = arena.seats.get_mut(usize::from(seat)).filter(|_| seat < arena.players) {
                let (x, y) = (centre(i.rem_euclid(COLS)), centre(i.div_euclid(COLS)));
                let Profile { speed, stock, range } = animals.get(usize::from(seat)).and_then(|animal| ANIMALS.get(usize::from(*animal))).copied().unwrap_or(CRAB);
                *p = Seat { x, y, facing: DOWN, alive: true, stock, range, speed, kos: 0, out: 0 };
            }
        }
        arena
    }

    /// The tile at `at`; a pillar outside the map.
    pub fn tile(&self, at: Cell) -> Tile {
        index(at).and_then(|i| self.tiles.get(i)).copied().unwrap_or(Tile::Pillar)
    }

    /// True while a beam covers `at`.
    pub fn is_hot(&self, at: Cell) -> bool {
        index(at).and_then(|i| self.hot.get(i)).is_some_and(|h| h.until > self.tick)
    }

    fn set(&mut self, at: Cell, tile: Tile) {
        if let Some(t) = index(at).and_then(|i| self.tiles.get_mut(i)) {
            *t = tile;
        }
    }

    fn open(&self, at: Cell) -> bool {
        !matches!(self.tile(at), Tile::Pillar | Tile::Crate) && self.canisters.iter().all(|c| c.at != at)
    }

    /// Whether the robot on `seat` would move this tick if it walked `dir`:
    /// false where a pillar, a crate or a canister stops it.
    pub fn moves(&self, seat: u8, dir: u8) -> bool {
        self.seats.get(usize::from(seat)).is_some_and(|p| {
            let next = self.walked(*p, dir);
            (next.x, next.y) != (p.x, p.y)
        })
    }

    /// `p` once it has walked `dir` for a tick on the arena as it is now,
    /// with nothing taken, planted or burnt.
    pub fn walked(&self, mut p: Seat, dir: u8) -> Seat {
        self.walk(&mut p, dir);
        p
    }

    /// The direction the robot on `seat` walks when the one pressed last is
    /// `newest` and `also` is still held on the other axis (0 for none):
    /// `newest` where it moves, else `also` where that moves, else
    /// `newest`. So a player holding two keys turns at the first junction
    /// either opens. An `also` on the same axis as `newest` is ignored: no
    /// player holds up and down at once. Asked on the state a tick starts
    /// from, it plays the same offline, on every client of a room and in
    /// its judge.
    pub fn heading(&self, seat: u8, newest: u8, also: u8) -> u8 {
        let across = |d: u8| matches!(d, LEFT | RIGHT);
        let along = |d: u8| matches!(d, UP | DOWN);
        let crossed = (across(newest) && along(also)) || (along(newest) && across(also));
        if !crossed || self.moves(seat, newest) {
            newest
        } else if self.moves(seat, also) {
            also
        } else {
            newest
        }
    }

    fn walk(&self, p: &mut Seat, dir: u8) {
        let Some((dx, dy)) = delta(dir) else { return };
        let forward = matches!(p.facing, DOWN | RIGHT);
        p.facing = dir;
        let (mut along, mut across, sign) = if dx == 0 { (p.y, p.x, dy) } else { (p.x, p.y, dx) };
        let open = |a: i32, c: i32| self.open(if dx == 0 { (c, a) } else { (a, c) });
        let mut left = i32::from(p.speed);

        let lane = across.div_euclid(TILE);
        let off = across.wrapping_sub(centre(lane));
        if off != 0 {
            let here = along.div_euclid(TILE);
            let other = lane.wrapping_add(off.signum());
            let halfway = across.rem_euclid(TILE) == 0;
            let lanes = if halfway && !forward { [other, lane] } else { [lane, other] };
            let lit = |a: i32, c: i32| open(a, c) && self.tile(if dx == 0 { (c, a) } else { (a, c) }) != Tile::Shut;
            let clear = |l: i32| lit(here.wrapping_add(sign), l) && (l == lane || lit(here, l));
            let Some(to) = lanes.into_iter().find(|&l| clear(l)) else { return };
            let slide = centre(to).wrapping_sub(across).max(left.wrapping_neg()).min(left);
            across = across.wrapping_add(slide);
            left = left.wrapping_sub(slide.wrapping_abs());
        }
        while left > 0 {
            let tile = along.div_euclid(TILE);
            let ahead = centre(tile).wrapping_sub(along).wrapping_mul(sign);
            let run = if ahead > 0 {
                ahead
            } else if open(tile.wrapping_add(sign), across.div_euclid(TILE)) {
                ahead.wrapping_add(TILE)
            } else {
                0
            };
            let go = run.min(left);
            if go <= 0 {
                break;
            }
            along = along.wrapping_add(go.wrapping_mul(sign));
            left = left.wrapping_sub(go);
        }
        (p.x, p.y) = if dx == 0 { (across, along) } else { (along, across) };
    }

    fn canister(&self, owner: u8, p: &Seat, at: Cell) -> Canister {
        let (fuse, range) = if self.tick >= OVERTIME_TICK { (OVERTIME_FUSE_TICKS, p.range.saturating_add(1)) } else { (FUSE_TICKS, p.range) };
        Canister { at, owner, range, due: self.tick.wrapping_add(fuse) }
    }

    fn forecast(&self, plan: Option<Canister>, chains: bool, due: impl Fn(&Canister) -> u32) -> ([u32; CELLS], [Tile; CELLS]) {
        let now = self.tick;
        let (mut when, mut tiles, mut done) = ([NEVER; CELLS], self.tiles, 0u64);
        for (w, h) in when.iter_mut().zip(&self.hot) {
            if h.until > now {
                *w = now;
            }
        }
        let goes = |cell: Cell| Some(shutdown_tick(cell)).filter(|tick| *tick >= now).unwrap_or(NEVER);
        loop {
            let waiting = self.canisters.iter().chain(&plan).zip(0u32..64).filter(|(_, i)| done.wrapping_shr(*i) & 1 == 0);
            let timed = waiting.map(|(c, i)| {
                let touched = index(c.at).and_then(|k| when.get(k)).copied().filter(|_| chains).unwrap_or(NEVER);
                let at = due(c).min(touched).max(now);
                (if at < goes(c.at) { at } else { NEVER }, i, *c)
            });
            let Some((at, i, c)) = timed.filter(|(t, ..)| *t != NEVER).min_by_key(|(t, i, _)| (*t, *i)) else { break };
            done |= 1u64.wrapping_shl(i);
            let mut cover = |cell: Cell| {
                if let Some(w) = index(cell).and_then(|k| when.get_mut(k)) {
                    *w = (*w).min(at);
                }
            };
            cover(c.at);
            for dir in UP..=RIGHT {
                for (_, cell) in along(c.at, dir, c.range) {
                    match index(cell).and_then(|k| tiles.get_mut(k)).filter(|_| goes(cell) > at) {
                        None | Some(Tile::Pillar | Tile::Shut) => break,
                        Some(t @ Tile::Crate) => {
                            *t = Tile::Floor;
                            break;
                        }
                        Some(_) => cover(cell),
                    }
                }
            }
        }
        for ((w, tile), i) in when.iter_mut().zip(&self.tiles).zip(0i32..) {
            let going = goes((i.rem_euclid(COLS), i.div_euclid(COLS)));
            if *tile == Tile::Shut {
                *w = now;
            } else if *tile != Tile::Pillar && going.saturating_sub(now) <= SHUTDOWN_WARNING {
                *w = (*w).min(going);
            }
        }
        (when, tiles)
    }

    /// For every tile, the tick from which a robot on it is knocked out if
    /// nobody plants again: the present tick where a beam burns now or the
    /// floor is switched off, the tick the first canister to reach it goes
    /// off (chains, the crates they break and the canisters the shutdown
    /// takes away counted), the tick its ring is switched off once that is
    /// [`SHUTDOWN_WARNING`] ticks away or less, [`NEVER`] where nothing is
    /// coming. Tiles are in rows from the top, [`COLS`] to a row.
    pub fn danger(&self) -> [u32; CELLS] {
        self.forecast(None, true, |c| c.due).0
    }

    fn scorch(&mut self, at: Cell, by: u8) {
        let now = self.tick;
        if let Some(h) = index(at).and_then(|i| self.hot.get_mut(i)) {
            let until = now.wrapping_add(BEAM_TICKS);
            if h.until != until {
                h.by = by;
            }
            h.until = until;
        }
    }

    fn blast(&mut self, c: Canister, rng: &mut Rng, events: &mut Vec<Event>) {
        let mut arms = [0; 4];
        self.scorch(c.at, c.owner);
        for (arm, dir) in arms.iter_mut().zip(UP..) {
            for (n, at) in along(c.at, dir, c.range) {
                match self.tile(at) {
                    Tile::Pillar | Tile::Shut => break,
                    Tile::Crate => {
                        let drop = match rng.below(12) {
                            0 => Tile::Stock,
                            1 => Tile::Range,
                            2 => Tile::Speed,
                            _ => Tile::Floor,
                        };
                        self.set(at, drop);
                        events.push(Event::CrateBroken { at, drop });
                        break;
                    }
                    _ => {
                        self.scorch(at, c.owner);
                        *arm = n;
                    }
                }
            }
        }
        events.push(Event::Beam { seat: c.owner, at: c.at, arms });
    }

    fn ranks(&self) -> [u8; SEATS] {
        let playing = usize::from(self.players);
        let key = |p: &Seat| if p.alive { ROUND_TICKS.saturating_add(u32::from(p.kos)) } else { p.out };
        let mut ranks = [0; SEATS];
        for (rank, p) in ranks.iter_mut().zip(&self.seats).take(playing) {
            let better = self.seats.iter().take(playing).filter(|q| key(q) > key(p)).count();
            *rank = (better as u8).saturating_add(1);
        }
        ranks
    }

    /// Plays one tick: `inputs` by seat, and `random`, the tick's number,
    /// which decides what each crate broken in it leaves behind: it seeds an
    /// [`Rng`], one draw a crate, a pickup one time in four. Online
    /// the server sends that number, so no seed gives the pickups away. What
    /// happened is added to `events`. A round that is over stays as it is.
    pub fn step(&mut self, inputs: &[Input; SEATS], random: u32, events: &mut Vec<Event>) {
        if self.over {
            return;
        }
        if self.tick == OVERTIME_TICK {
            events.push(Event::Overtime);
        }
        if let Some(ring) = ring_going(self.tick.wrapping_add(SHUTDOWN_WARNING)) {
            events.push(Event::ShutdownWarning { ring });
        }

        let mut seats = self.seats;
        for turn in 0..SEATS as u8 {
            let seat = turn ^ (self.tick & 3) as u8;
            let (Some(p), Some(input)) = (seats.get_mut(usize::from(seat)), inputs.get(usize::from(seat))) else { continue };
            if !p.alive {
                continue;
            }
            self.walk(p, input.dir);
            let at = (p.x.div_euclid(TILE), p.y.div_euclid(TILE));
            let kind = self.tile(at);
            if self.is_hot(at) || kind == Tile::Shut {
                continue;
            }
            let stat = match kind {
                Tile::Stock => Some((&mut p.stock, 1, MAX_STOCK)),
                Tile::Range => Some((&mut p.range, 1, MAX_RANGE)),
                Tile::Speed => Some((&mut p.speed, SPEED_STEP, MAX_SPEED)),
                _ => None,
            };
            if let Some((stat, more, max)) = stat {
                *stat = stat.saturating_add(more).min(max);
                self.set(at, Tile::Floor);
                events.push(Event::Pickup { seat, at, kind });
            }
            let out = self.canisters.iter().filter(|c| c.owner == seat).count();
            if input.plant && out < usize::from(p.stock) && self.open(at) {
                self.canisters.push(self.canister(seat, p, at));
                events.push(Event::Planted { seat, at });
            }
        }

        if let Some(ring) = ring_going(self.tick) {
            let now = self.tick;
            for (tile, i) in self.tiles.iter_mut().zip(0i32..) {
                if *tile != Tile::Pillar && shutdown_tick((i.rem_euclid(COLS), i.div_euclid(COLS))) == now {
                    *tile = Tile::Shut;
                }
            }
            self.canisters.retain(|c| shutdown_tick(c.at) != now);
            events.push(Event::Shutdown { ring });
        }

        let mut rng = Rng::new(u64::from(random));
        while let Some(i) = self.canisters.iter().position(|c| c.due <= self.tick || self.is_hot(c.at)) {
            let c = self.canisters.remove(i);
            self.blast(c, &mut rng, events);
        }

        let before = seats;
        for (p, seat) in before.iter().zip(0u8..) {
            let at = (p.x.div_euclid(TILE), p.y.div_euclid(TILE));
            let shut = self.tile(at) == Tile::Shut;
            let Some(h) = index(at).and_then(|i| self.hot.get(i)).filter(|_| p.alive && (shut || self.is_hot(at))) else { continue };
            let by = if shut { NOBODY } else { h.by };
            if let Some(victim) = seats.get_mut(usize::from(seat)) {
                victim.alive = false;
                victim.out = self.tick;
            }
            if let Some(scorer) = seats.get_mut(usize::from(by)).filter(|_| by != seat) {
                scorer.kos = scorer.kos.saturating_add(1);
            }
            events.push(Event::Ko { seat, by });
        }
        self.seats = seats;

        self.tick = self.tick.wrapping_add(1);
        let standing = self.seats.iter().filter(|p| p.alive).count();
        if standing < usize::from(self.players.min(2)) || self.tick >= ROUND_TICKS {
            self.over = true;
            events.push(Event::End { ranks: self.ranks() });
        }
    }

    /// FNV-1a (64-bit) over the whole state, each number as 4 little-endian
    /// bytes: two machines that agree on it agree on the round.
    pub fn hash(&self) -> u64 {
        let head = [self.tick, u32::from(self.over), u32::from(self.players)];
        let tiles = self.tiles.iter().zip(&self.hot).flat_map(|(t, h)| [*t as u32, h.until, u32::from(h.by)]);
        let seats = self.seats.iter().flat_map(|p| {
            let small = [p.facing, u8::from(p.alive), p.stock, p.range, p.speed, p.kos].map(u32::from);
            [p.x as u32, p.y as u32, p.out].into_iter().chain(small)
        });
        let canisters = self.canisters.iter().flat_map(|c| [c.at.0 as u32, c.at.1 as u32, u32::from(c.owner), u32::from(c.range), c.due]);
        let numbers = head.into_iter().chain(tiles).chain(seats).chain(canisters);
        numbers.flat_map(u32::to_le_bytes).fold(0xcbf2_9ce4_8422_2325, |h, b| (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3))
    }
}
