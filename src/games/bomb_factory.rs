//! Bomb Factory: the player's robot against one to three computer robots on
//! the floor of the Assembly Hall. The rules are `arena::Arena`'s; this file
//! steps it from frame time, turns the keys into seat 0's input, keeps the
//! score, and draws and sounds what the arena reports. It is drawn as a
//! beach (`beach.rs`): sea animals for the seats, rocks and crates, water
//! balloons and their splash on sand, from pictures the page loads
//! (docs/adr/0014). Until a picture has come, or if it fails, that thing is
//! drawn in code as before, each by one function (`floor`, `pad`,
//! `stripes`, `pillar`, `crate_box`, `chip`, `canister`, `robot`, `tag`,
//! `chevron`, `rim`); the blast's water and the tide's sea are drawn in
//! code. On tiles under `SMALL_TILE` CSS pixels the field shows no name
//! tags: a chevron marks the player, and the status panel lists the
//! rivals. A round starts from a chooser (one to three rivals, Easy or
//! Normal) and a three-second countdown, and ends with the places across the
//! top of the field; the chooser keeps the session's wins. Once the player's
//! robot is knocked out, the bots' round is played out fast, a bounded number
//! of ticks an update: the run ends at the round's end, with every place
//! known.

use super::{ArcadeGame, Input, Stat, Status, TouchControls};
use crate::art::{self, hash2, mix, tint, Frame};
use crate::common::{self, alpha, Fx};
use crate::common::label;
use crate::i18n::{fill, tr, S};
use crate::kit;
use crate::sound::{self, Sfx};
use crate::table_ui;
use crate::theme::{self, Palette};
use crate::ui;
use arena::bot::{Bot, Level, EASY, NORMAL};
use arena::{Arena, Canister, Cell, Event, Map, Tile, ASSEMBLY_HALL, BEAM_TICKS, COLS, DOWN, FUSE_TICKS, LEFT, MAPS, NEVER, NOBODY, RIGHT, ROUND_TICKS, ROWS, SEATS, SHUTDOWN_WARNING, SPEED_STEP, TICKS_PER_SECOND, TILE, UP};
use cards::Rng;
use macroquad::prelude::*;

const FIELD: Vec2 = Vec2::new((COLS * TILE) as f32, (ROWS * TILE) as f32);
const CELL: f32 = TILE as f32;
const LEVELS: [Level; 2] = [EASY, NORMAL];
const LEVEL_NAMES: [S; 2] = [S::BombEasy, S::BombNormal];
const PLAY_OUT_TICKS: u32 = 200;
const GLIDE_SECONDS: f32 = 1.0 / TICKS_PER_SECOND as f32;
const LEAVE_SECONDS: f32 = 0.6;
const CHASE: f32 = 3.0;
const STARTED: f32 = 0.01;
const BANNER_SECONDS: f32 = 3.5;
const TAG_MOST: f32 = 2.0 * CELL;
const SMALL_TILE: f32 = 36.0;
const COUNT_SECONDS: f32 = 3.0;
const SETUP: [&str; 9] = ["rivals_1", "rivals_2", "rivals_3", "level_easy", "level_normal", "map_back", "map", "start", "animal"];
const PICKER: [&str; SEATS] = ["animal_0", "animal_1", "animal_2", "animal_3"];
const PET_KEY: &str = "bomb.animal";
const BARS: u8 = 4;
const TRAITS: [(S, Tile); 3] = [(S::BombSpeed, Tile::Speed), (S::BombBalloons, Tile::Stock), (S::BombBlast, Tile::Range)];
const RANDOM: u8 = proto::ARENA_RANDOM_MAP;
const MAP_NAMES: [S; RANDOM as usize + 1] = [S::BombMap0, S::BombMap1, S::BombMap2, S::BombMap3, S::BombMap4, S::BombMap5, S::BombRandom];
const PLACES: [S; 4] = [S::BombPlace1, S::BombPlace2, S::BombPlace3, S::BombPlace4];
const PAL: &Palette = theme::CHROME;
const FLOOR: Color = PAL.s3;
const STEEL: Color = PAL.text_low;
const TAPE: Color = PAL.face_edge;
const DARK: Color = theme::BUMPER_EDGE;
const STRIP: f32 = 0.88;
const LULL: u8 = 8;
const TURN_AHEAD_LANES: i32 = 2;
const TURN_BEHIND_LANES: i32 = 1;
const BOARD: f32 = 0.45;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Phase {
    Choose,
    Count,
    Play,
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct Lane {
    to: i32,
    along: i32,
    way: u8,
}

pub struct BombFactory {
    phase: Phase,
    wait: f32,
    taps: kit::Press,
    rounds: u32,
    wins: [u32; SEATS],
    ranks: [u8; SEATS],
    portrait: bool,
    px: std::cell::Cell<f32>,
    golden: std::cell::OnceCell<u64>,
    arena: Arena,
    bots: Vec<Bot>,
    auto: Option<Bot>,
    rng: Rng,
    rivals: u8,
    level: usize,
    pick: u8,
    map: u8,
    me: u8,
    clock: f64,
    stepped: u32,
    axis: (i32, i32),
    dir: u8,
    carry: u8,
    plant: bool,
    assist: bool,
    lull: u8,
    lane: Option<Lane>,
    asked_at: i32,
    shown: u8,
    score: u32,
    status: Status,
    events: Vec<Event>,
    fuses: Vec<(Cell, u32)>,
    starts: [Cell; SEATS],
    left_at: [f32; SEATS],
    fell: Option<u8>,
    broke: u32,
    banner: (f32, S, S),
    fx: Fx,
    name: String,
    small: std::cell::Cell<bool>,
    pills: std::cell::Cell<u8>,
    net: Option<online::Net>,
    friends: bool,
    rooms: bool,
    names: Vec<String>,
    animals: [u8; SEATS],
    pet: Option<u8>,
    picking: bool,
    cursor: u8,
    had: [u8; 3],
    botted: u8,
    // Presentation only.
    lag: [Vec2; SEATS],
    glide: f32,
    ahead: Option<(Vec2, arena::Seat)>,
    flipped: std::cell::Cell<[bool; SEATS]>,
    marks: std::cell::Cell<(u8, u8, u8)>,
}

fn board_of(start: Rect, y: f32, u: f32, count: u8) -> impl Iterator<Item = (u8, Vec2, f32)> {
    let w = (start.w + 8.0 * u) / f32::from(count.max(1));
    let room = (w - (48.0 * BOARD + 5.0) * u).min(62.0 * u);
    (0..count).map(move |seat| (seat, vec2(start.x - 4.0 * u + w * f32::from(seat) + 12.0 * u, y + 28.0 * u), room))
}

fn hue(seat: u8) -> Color {
    beach::HUES[usize::from(seat) % SEATS]
}

fn traits(speed: u8, stock: u8, range: u8) -> [u8; 3] {
    let slowest = arena::ANIMALS.map(|animal| animal.speed).into_iter().min().unwrap_or(0);
    [speed.saturating_sub(slowest) + 1, stock, range]
}

fn pill(seen: Rect, k: f32) -> Rect {
    Rect::new(seen.x + 8.0 * k, seen.bottom() - 36.0 * k, 126.0 * k, 28.0 * k)
}

fn pill_fades(pill: Rect, spot: Vec2, k: f32) -> bool {
    Rect::new(pill.x - 30.0 * k, pill.y - 30.0 * k, pill.w + 60.0 * k, pill.h + 60.0 * k).contains(spot)
}

fn pickup_line(word: &str, gain: u8) -> String {
    match gain {
        0 => format!("{word} {}", tr(S::BombMax)),
        _ => format!("{word} +{gain}"),
    }
}

fn lineup(pet: u8) -> [u8; SEATS] {
    let mut rest = (0..SEATS as u8).filter(|animal| *animal != pet);
    std::array::from_fn(|seat| if seat == 0 { pet } else { rest.next().unwrap_or(0) })
}

/// `animal` as an avatar on the colour of `seat`, `r` its radius, dimmed
/// when `dim`; or the seat's robot face until its picture has come.
pub(crate) fn avatar(c: Vec2, r: f32, animal: u8, seat: u8, dim: bool) {
    if !beach::avatar(c, r, animal, seat, dim) {
        art::disc(c, r + 2.5, hue(seat));
        art::disc(c, r, PAL.s1);
        table_ui::robot(c - vec2(0.0, r * 0.12), r * 0.8, seat, 0.0);
        if dim {
            art::disc(c, r + 3.0, alpha(PAL.s1, 0.7));
        }
    }
}

/// The name of an animal (Crab, Whale, Turtle, Duck), which a bot that
/// plays it goes by: a seat's own animal until a round names another.
pub(crate) fn seat_name(seat: u8) -> &'static str {
    tr(beach::NAMES[usize::from(seat) % SEATS])
}

fn turned(mut flipped: [bool; SEATS], seats: &[arena::Seat]) -> [bool; SEATS] {
    for (flip, p) in flipped.iter_mut().zip(seats) {
        *flip = match p.facing {
            LEFT => true,
            RIGHT => false,
            _ => *flip,
        };
    }
    flipped
}

fn threatens(seen: Rect, at: Vec2, range: u8) -> bool {
    let (half, far) = (CELL / 2.0, (f32::from(range) + 0.5) * CELL);
    [(2.0 * CELL, 2.0 * CELL), (far, half), (half, far)].iter().any(|&(x, y)| Rect::new(seen.x - x, seen.y - y, seen.w + 2.0 * x, seen.h + 2.0 * y).contains(at))
}

fn walking(p: &arena::Seat) -> bool {
    (p.x - TILE / 2).rem_euclid(TILE) != 0 || (p.y - TILE / 2).rem_euclid(TILE) != 0
}

fn closing(at: Cell, tile: Tile, tick: u32, lit: bool) -> bool {
    arena::shutdown_tick(at).saturating_sub(tick) <= SHUTDOWN_WARNING && lit && tile != Tile::Pillar
}

fn center(at: Cell) -> Vec2 {
    vec2((at.0 as f32 + 0.5) * CELL, (at.1 as f32 + 0.5) * CELL)
}

fn ground(at: Cell) -> Color {
    let edge = at.0.min(COLS - 1 - at.0).min(at.1).min(ROWS - 1 - at.1);
    mix(PAL.s2, FLOOR, (edge as f32 / 3.0).min(1.0))
}

fn under(at: Cell, tile: Tile, tick: u32, lit: bool) -> Color {
    if closing(at, tile, tick, lit) {
        mix(ground(at), DARK, 0.4)
    } else {
        ground(at)
    }
}

fn floor(f: &Frame, c: Color) {
    f.rrect(-28.0, -28.0, 56.0, 56.0, 5.0, c);
    f.rect(-23.0, -28.0, 46.0, 1.5, tint(c, 0.07));
    for (x, y) in [(-23.0, -23.0), (21.0, -23.0), (-23.0, 21.0), (21.0, 21.0)] {
        f.rect(x, y, 2.5, 2.5, mix(c, PAL.text_off, 0.35));
    }
}

fn pad(f: &Frame, paint: Color, rim: bool) {
    for turn in 0..4 {
        let g = f.sub(0.0, 0.0, turn as f32 * std::f32::consts::FRAC_PI_2, 1.0, 1.0);
        if rim {
            g.rect(-22.5, -22.5, 17.0, 6.0, DARK);
            g.rect(-22.5, -22.5, 6.0, 17.0, DARK);
        }
        g.rect(-21.0, -21.0, 14.0, 3.0, paint);
        g.rect(-21.0, -21.0, 3.0, 14.0, paint);
    }
}

fn on_floor(seat: u8, sand: bool) -> Color {
    if sand {
        beach::ON_SAND[usize::from(seat) % SEATS]
    } else {
        hue(seat)
    }
}

fn stripes(f: &Frame) {
    for x in [-13.0, 0.0, 13.0] {
        f.quad((x, -25.0), (x + 12.0, -25.0), (x, 25.0), (x - 12.0, 25.0), DARK);
        f.quad((x + 2.0, -23.0), (x + 10.0, -23.0), (x - 2.0, 23.0), (x - 10.0, 23.0), TAPE);
    }
}

fn pillar(f: &Frame, kind: u32) {
    f.rrect(-27.0, -26.0, 54.0, 54.0, 6.0, DARK);
    f.rrect(-25.0, -27.0, 50.0, 50.0, 5.0, STEEL);
    f.rrect(-25.0, -27.0, 50.0, 12.0, 5.0, PAL.text_mid);
    match kind {
        0 => {
            for y in [-6.0, 1.0, 8.0] {
                f.rrect(-14.0, y, 28.0, 3.5, 1.5, PAL.s2);
            }
        }
        1 => {
            f.disc(0.0, 4.0, 10.0, PAL.s2);
            f.disc(0.0, 4.0, 7.5, PAL.face_edge);
            f.seg(0.0, 4.0, 4.5, -0.5, 2.0, PAL.black);
        }
        _ => {
            f.rrect(-12.0, -6.0, 24.0, 20.0, 3.0, PAL.text_off);
            for (x, y) in [(-18.0, -9.0), (18.0, -9.0), (-18.0, 17.0), (18.0, 17.0)] {
                f.disc(x, y, 2.5, PAL.s2);
            }
        }
    }
}

fn crate_box(f: &Frame) {
    f.rrect(-26.0, -25.0, 52.0, 52.0, 6.0, DARK);
    f.rrect(-25.0, -26.0, 50.0, 49.0, 5.0, TAPE);
    f.rrect(-25.0, -26.0, 50.0, 8.0, 5.0, PAL.face);
    f.rrect(-19.0, -16.0, 38.0, 34.0, 2.0, PAL.text_mid);
    f.rrect(-16.5, -13.5, 33.0, 29.0, 1.5, TAPE);
    f.seg(-15.0, 14.0, 15.0, -12.0, 3.0, PAL.text_mid);
}

fn chip(f: &Frame, kind: Tile) {
    f.disc(0.0, 0.0, 18.0, PAL.black);
    f.disc(0.0, 0.0, 16.0, PAL.face);
    match kind {
        Tile::Stock => {
            f.rect(-1.5, -12.0, 3.0, 4.0, PAL.black);
            f.half(0.0, -5.0, 6.0, 4.0, true, PAL.black);
            f.rrect(-6.0, -5.0, 12.0, 15.0, 3.0, PAL.black);
        }
        Tile::Range => {
            f.rect(-6.0, -1.5, 12.0, 3.0, PAL.black);
            for s in [-1.0, 1.0] {
                f.tri((s * 12.0, 0.0), (s * 5.0, -6.0), (s * 5.0, 6.0), PAL.black);
            }
        }
        _ => {
            for x in [-9.0, 0.0] {
                f.tri((x, -8.0), (x + 9.0, 0.0), (x, 8.0), PAL.black);
            }
        }
    }
}

fn canister(f: &Frame, hue: Color, left: f32, blink: bool) {
    f.ellipse(7.0, 15.0, 13.0, 6.0, alpha(DARK, 0.5));
    f.half(0.0, -10.0, 15.0, 10.0, true, DARK);
    f.rect(-15.0, -10.0, 30.0, 18.0, DARK);
    f.rrect(-15.0, 2.0, 30.0, 20.0, 7.0, DARK);
    f.half(0.0, -10.0, 13.0, 8.0, true, PAL.face);
    f.rect(-13.0, -10.0, 26.0, 18.0, PAL.face);
    f.rrect(-13.0, 2.0, 26.0, 18.0, 6.0, PAL.face);
    f.rect(7.0, -9.0, 4.0, 26.0, PAL.face_edge);
    f.rect(-13.0, 14.0, 26.0, 2.5, PAL.face_edge);
    f.rect(-2.5, -23.0, 5.0, 6.0, STEEL);
    f.ring(0.0, -25.0, 6.0, 2.5, hue);
    f.seg(-6.0, -25.0, 6.0, -25.0, 2.0, hue);
    f.seg(0.0, -31.0, 0.0, -19.0, 2.0, hue);
    f.rrect(-3.5, -7.0, 7.0, 19.0, 3.0, DARK);
    if left > 1.0 / 3.0 || blink {
        let h = 15.0 * left.max(0.12);
        f.rrect(-2.0, 10.0 - h, 4.0, h, 2.0, hue);
    }
}

fn step_of(dir: u8) -> Vec2 {
    match dir {
        UP => vec2(0.0, -1.0),
        DOWN => vec2(0.0, 1.0),
        LEFT => vec2(-1.0, 0.0),
        RIGHT => vec2(1.0, 0.0),
        _ => Vec2::ZERO,
    }
}

fn robot(c: Vec2, seat: u8, mine: bool, size: f32, t: f32, lean: Vec2) {
    art::disc(c, 24.0 * size, hue(seat));
    art::disc(c, 20.5 * size, PAL.s1);
    let head = c - vec2(0.0, 4.0 * size) + lean;
    if mine {
        ui::buddy_in(head, 19.0 * size, hue(seat), t);
    } else {
        table_ui::robot(head, 17.5 * size, seat, t);
    }
}

const BADGE_LINES: [f32; 2] = [-2.0, 14.0];

fn badge(c: Vec2, animal: u8, seat: u8, mine: bool, lines: [&str; 2], u: f32, t: f32, scale: f32, room: f32) {
    if !beach::avatar(c, (24.0 * scale - 2.5) * u, animal, seat, false) {
        robot(c, seat, mine, scale * u, t, Vec2::ZERO);
    }
    let (size, x) = (ui::size::LABEL * u, c.x + (24.0 * scale + 4.0) * u);
    kit::label(lines[0], x, c.y + BADGE_LINES[0] * u, size, room, size, PAL.text_hi, 0.0);
    kit::label(lines[1], x, c.y + BADGE_LINES[1] * u, size, room, size, PAL.text_mid, 0.0);
}

fn mini(map: &Map, r: Rect) {
    let (w, h) = (r.w / COLS as f32, r.h / ROWS as f32);
    for (row, line) in map.iter().enumerate() {
        for (col, b) in line.bytes().enumerate() {
            let c = match b {
                b'#' => beach::ROCK,
                b'~' => beach::WATER,
                b'1'..=b'4' => hue(b - b'1'),
                b'.' => beach::SAND,
                _ => beach::WOOD,
            };
            art::rect(r.x + col as f32 * w, r.y + row as f32 * h, w + 0.5, h + 0.5, c);
        }
    }
}

fn in_view() -> (Rect, f32) {
    let seen = common::seen();
    match seen.w > 0.0 {
        true => (seen, seen.h / FIELD.y),
        false => (Rect::new(0.0, 0.0, FIELD.x, FIELD.y), 1.0),
    }
}

fn rim() {
    art::frame_lines(Rect::new(0.0, 0.0, FIELD.x, FIELD.y), 5.0, PAL.bumper);
    art::frame_lines(Rect::new(5.0, 5.0, FIELD.x - 10.0, FIELD.y - 10.0), 1.5, PAL.bumper_hi);
}

fn place_tag(placed: &[Rect], at: Vec2, w: f32, h: f32) -> Rect {
    let x = common::clampf(at.x - w / 2.0, 0.0, FIELD.x - w);
    let above = at.y - 30.0 - h;
    let (mut y, mut step) = if at.y + 26.0 + h <= FIELD.y { (at.y + 26.0, h + 2.0) } else { (above, -(h + 2.0)) };
    while placed.iter().any(|p| p.overlaps(&Rect::new(x, y, w, h))) {
        if step > 0.0 && y + step + h > FIELD.y {
            (y, step) = (above, -(h + 2.0));
        } else {
            y += step;
        }
    }
    Rect::new(x, y.max(0.0), w, h)
}

fn chevron(at: Vec2, px: f32) {
    let below = at.y < 28.0 + 11.0 * px;
    let f = Frame::new(at, if below { std::f32::consts::PI } else { 0.0 }, 1.0);
    let (w, base, apex) = (8.0 * px, -27.0 - 9.0 * px, -27.0 - 2.0 * px);
    f.tri((-w - 2.0 * px, base - 1.5 * px), (w + 2.0 * px, base - 1.5 * px), (0.0, apex + 2.0 * px), DARK);
    f.tri((-w, base), (w, base), (0.0, apex), theme::ACCENT);
}

fn tag(r: Rect, size: f32, name: &str) {
    art::rrect(r, size * 0.65, DARK);
    common::text_center(name, r.x + r.w / 2.0, r.y + size * 0.97, size, PAL.text_hi);
}

impl BombFactory {
    pub fn new() -> Self {
        let mut game = Self {
            phase: Phase::Choose,
            wait: 0.0,
            taps: kit::Press::default(),
            rounds: 0,
            wins: [0; SEATS],
            ranks: [0; SEATS],
            portrait: false,
            px: std::cell::Cell::new(1.0),
            golden: std::cell::OnceCell::new(),
            arena: Arena::new(&ASSEMBLY_HALL, 1),
            bots: Vec::new(),
            auto: None,
            rng: Rng::new(0),
            rivals: proto::BOMB_BOTS as u8,
            level: 1,
            pick: 0,
            map: 0,
            me: 0,
            clock: 0.0,
            stepped: 0,
            axis: (0, 0),
            dir: 0,
            carry: 0,
            plant: false,
            assist: false,
            lull: u8::MAX,
            lane: None,
            asked_at: 0,
            shown: 0,
            score: 0,
            status: Status::Running,
            events: Vec::new(),
            fuses: Vec::new(),
            starts: [(0, 0); SEATS],
            left_at: [f32::NEG_INFINITY; SEATS],
            fell: None,
            broke: 0,
            banner: (BANNER_SECONDS, S::LineBombFactory, S::BombNormal),
            fx: Fx::default(),
            name: String::new(),
            small: std::cell::Cell::new(false),
            pills: std::cell::Cell::new(0),
            net: None,
            friends: false,
            rooms: false,
            names: Vec::new(),
            animals: [0, 1, 2, 3],
            pet: common::store_get(PET_KEY).checked_sub(1).and_then(|pet| u8::try_from(pet).ok()).filter(|pet| usize::from(*pet) < SEATS),
            picking: false,
            cursor: 0,
            had: [0; 3],
            botted: 0,
            lag: [Vec2::ZERO; SEATS],
            glide: 0.0,
            ahead: None,
            flipped: std::cell::Cell::new([false; SEATS]),
            marks: std::cell::Cell::new((0, 0, 0)),
        };
        game.reset();
        game
    }

    #[cfg(test)]
    pub(crate) fn played_by_a_bot() -> Self {
        Self { auto: Some(Bot::new(NORMAL)), ..Self::new() }
    }

    fn steer(&mut self, input: &Input) {
        let axis = (input.dx, input.dy);
        let turned_x = axis.0 != 0 && axis.0 != self.axis.0;
        let turned_y = axis.1 != 0 && axis.1 != self.axis.1;
        let across = if axis.0 < 0 { LEFT } else { RIGHT };
        let along = if axis.1 < 0 { UP } else { DOWN };
        let dir = match axis {
            (0, 0) => 0,
            (_, 0) => across,
            (0, _) => along,
            _ if turned_x && !turned_y => across,
            _ if turned_y && !turned_x => along,
            _ if self.dir == across || self.dir == along => self.dir,
            _ => across,
        };
        let alone = |(x, y): (i32, i32)| (x == 0) != (y == 0);
        let horizontal = |d: u8| matches!(d, LEFT | RIGHT);
        let me = self.arena.seats.get(usize::from(self.me)).copied().unwrap_or_default();
        let along = if horizontal(dir) { me.x } else { me.y };
        if dir != self.dir {
            self.asked_at = along;
        }
        let taken = me.facing == dir && (!input.stick || along != self.asked_at);
        let lull = dir == 0 && self.lull < LULL;
        self.carry = match self.carry {
            _ if lull && self.dir != 0 => self.dir,
            carry if lull => carry,
            _ if alone(axis) && alone(self.axis) && horizontal(self.dir) != horizontal(dir) => self.dir,
            _ if dir == 0 || taken || horizontal(self.carry) == horizontal(dir) => 0,
            carry => carry,
        };
        self.lane = self.lane.filter(|_| dir == self.dir && input.stick);
        (self.dir, self.axis) = (dir, axis);
        self.plant |= input.action_pressed;
        self.assist = input.stick;
        self.lull = if input.stick { 0 } else { self.lull.saturating_add(1) };
    }

    fn held(&self) -> u8 {
        let (x, y) = self.axis;
        let held = match self.dir {
            _ if x == 0 || y == 0 => self.carry,
            LEFT | RIGHT if y < 0 => UP,
            LEFT | RIGHT => DOWN,
            _ if x < 0 => LEFT,
            _ => RIGHT,
        };
        match self.lane {
            Some(lane) => lane.way,
            None if self.assist && self.dir != 0 && !self.arena.moves(self.me, self.dir) => 0,
            None => held,
        }
    }

    fn aim(&mut self) {
        let Some(p) = self.arena.seats.get(usize::from(self.me)).filter(|_| self.assist && self.dir != 0) else {
            self.lane = None;
            return;
        };
        let upright = matches!(self.dir, UP | DOWN);
        let (across, along) = if upright { (p.x, p.y) } else { (p.y, p.x) };
        let towards = |to: i32, still: u8| match (upright, (to * TILE + TILE / 2 - across).signum()) {
            (_, 0) => still,
            (true, -1) => LEFT,
            (true, _) => RIGHT,
            (false, -1) => UP,
            (false, _) => DOWN,
        };
        let kept = self.lane.filter(|lane| lane.along == along && self.opens(lane.to));
        self.lane = match kept {
            Some(lane) => Some(Lane { way: towards(lane.to, lane.way), ..lane }),
            None if self.arena.moves(self.me, self.dir) => None,
            None => self.opening().map(|to| Lane { to, along, way: towards(to, 0) }),
        };
    }

    fn opening(&self) -> Option<i32> {
        let p = self.arena.seats.get(usize::from(self.me))?;
        let across = if matches!(self.dir, UP | DOWN) { p.x } else { p.y };
        let here = across.div_euclid(TILE);
        let near = if across > here * TILE + TILE / 2 { 1 } else { -1 };
        let ahead = match self.carry {
            LEFT | UP => -1,
            RIGHT | DOWN => 1,
            _ => return [here + near, here - near].into_iter().find(|&lane| self.opens(lane)),
        };
        let first = (1..=TURN_AHEAD_LANES).map(|k| k * ahead);
        let behind = (1..=TURN_BEHIND_LANES).map(|k| -k * ahead);
        let further = (TURN_AHEAD_LANES + 1..COLS).map(|k| k * ahead);
        first.chain(behind).chain(further).map(|k| here + k).find(|&lane| self.opens(lane))
    }

    fn opens(&self, to: i32) -> bool {
        let Some(p) = self.arena.seats.get(usize::from(self.me)) else { return false };
        let upright = matches!(self.dir, UP | DOWN);
        let (here, row) = if upright { (p.x.div_euclid(TILE), p.y.div_euclid(TILE)) } else { (p.y.div_euclid(TILE), p.x.div_euclid(TILE)) };
        let beyond = row + if matches!(self.dir, UP | LEFT) { -1 } else { 1 };
        let free = |lane: i32, row: i32| {
            let at = if upright { (lane, row) } else { (row, lane) };
            !matches!(self.arena.tile(at), Tile::Pillar | Tile::Crate | Tile::Shut) && !self.arena.is_hot(at) && self.arena.canisters.iter().all(|c| c.at != at)
        };
        free(to, beyond) && (here.min(to)..=here.max(to)).filter(|lane| *lane != here).all(|lane| free(lane, row))
    }

    fn heading(&self) -> u8 {
        self.arena.heading(0, self.dir, self.held())
    }

    fn going(&self) -> u8 {
        match self.heading() {
            0 => self.shown,
            dir => dir,
        }
    }

    fn lead(&mut self, dt: f32) {
        let me = usize::from(self.me);
        let p = self.arena.seats[me];
        let stood = vec2(p.x as f32, p.y as f32);
        if self.net.is_some() || self.auto.is_some() || self.status != Status::Running || !p.alive {
            self.shown = 0;
            if let Some((at, _)) = self.ahead.take() {
                self.lag[me] = at - stood;
            }
            return;
        }
        let chosen = self.lane;
        self.aim();
        let part = (self.clock * f64::from(TICKS_PER_SECOND) - f64::from(self.stepped)).clamp(0.0, 1.0) as f32;
        self.shown = if part > STARTED { self.going() } else { 0 };
        let next = self.arena.walked(p, self.going());
        self.lane = chosen;
        let gap = stood + (vec2(next.x as f32, next.y as f32) - stood) * part - self.stands(self.me);
        let most = CHASE * CELL * f32::from(p.speed) / f32::from(SPEED_STEP) * dt;
        let left = if gap.length() > CELL { Vec2::ZERO } else { gap - gap.clamp_length_max(most) };
        self.ahead = Some((self.stands(self.me) + gap - left, next));
    }

    fn planting(&self) -> Option<Canister> {
        let (_, next) = self.ahead.filter(|_| self.plant)?;
        let at = (next.x.div_euclid(TILE), next.y.div_euclid(TILE));
        let out = self.arena.canisters.iter().filter(|c| c.owner == self.me).count();
        let free = !self.arena.is_hot(at) && !matches!(self.arena.tile(at), Tile::Pillar | Tile::Crate | Tile::Shut) && self.arena.canisters.iter().all(|c| c.at != at);
        (free && out < usize::from(next.stock)).then(|| Canister { at, owner: self.me, range: next.range, due: self.arena.tick + FUSE_TICKS })
    }

    fn name_of(&self, seat: u8) -> &str {
        if seat == self.me {
            &self.name
        } else {
            self.names.get(usize::from(seat)).map_or(seat_name(self.animal(seat)), String::as_str)
        }
    }

    fn animal(&self, seat: u8) -> u8 {
        self.animals[usize::from(seat) % SEATS]
    }

    fn look(&self, at: Cell) -> u8 {
        let line = MAPS.get(usize::from(self.map)).and_then(|m| m.get(usize::try_from(at.1).ok()?));
        line.and_then(|l| l.as_bytes().get(usize::try_from(at.0).ok()?)).copied().unwrap_or(b'#')
    }

    fn map_parts(r: Rect, u: f32) -> (Rect, Rect) {
        let h = r.h - 16.0 * u;
        let board = Rect::new(r.x + 20.0 * u, r.y + 8.0 * u, h * COLS as f32 / ROWS as f32, h);
        (board, Rect::new(board.right() + 8.0 * u, r.y, r.right() - 20.0 * u - board.right() - 8.0 * u, r.h))
    }

    fn map_chip(&self, r: Rect, pick: u8, live: bool, u: f32) {
        let [back, next] = self.halves(r);
        match live {
            true => kit::button(r, "", kit::Kind::Secondary, true, self.taps.depth(back).max(self.taps.depth(next)), u),
            false => kit::surface(r, (14.0 * u).min(r.h / 2.0), PAL.s2, PAL.line),
        }
        let size = ui::size::LABEL * u;
        let (board, name) = Self::map_parts(r, u);
        match MAPS.get(usize::from(pick)) {
            Some(map) => mini(map, board),
            None => {
                art::rrect(board, 3.0 * u, alpha(beach::WATER, 0.45));
                kit::label("?", board.center().x, board.center().y + size * 0.5, size * 1.4, board.w, size, PAL.text_hi, 0.5);
            }
        }
        kit::label(tr(MAP_NAMES[usize::from(pick.min(RANDOM))]), name.x, r.center().y + size * 0.36, size, name.w, 12.0 * u, PAL.text_hi, 0.0);
        if live {
            let f = Frame::at(r.center());
            let (x, w) = (r.w / 2.0 - 10.0 * u, 5.0 * u);
            f.tri((-x, 0.0), (-x + w, -1.6 * w), (-x + w, 1.6 * w), PAL.text_mid);
            f.tri((x, 0.0), (x - w, -1.6 * w), (x - w, 1.6 * w), PAL.text_mid);
        }
    }

    fn setup_targets(&self) -> [Rect; 9] {
        let [one, two, three, easy, normal, map, _] = self.setup_rects();
        let [back, next] = self.halves(map);
        [one, two, three, easy, normal, back, next, self.start_buttons().0, self.pet_button()]
    }

    fn pet_button(&self) -> Rect {
        let start = self.setup_rects()[6];
        Rect::new(start.x, start.y, start.h, start.h)
    }

    fn picker_cards(&self) -> [Rect; SEATS] {
        let u = self.setup_unit();
        let gap = 10.0 * u;
        let (w, h) = ((FIELD.x - 5.0 * gap) / SEATS as f32, (FIELD.y - 70.0 * u).min(260.0 * u));
        let w = w.min(170.0 * u);
        let x = (FIELD.x - SEATS as f32 * w - 3.0 * gap) / 2.0;
        std::array::from_fn(|i| Rect::new(x + i as f32 * (w + gap), (FIELD.y - h) / 2.0 + 16.0 * u, w, h))
    }

    fn seat_animal(&self) -> u8 {
        self.room_animal().unwrap_or(self.pet.unwrap_or(0))
    }

    fn open_picker(&mut self) {
        (self.picking, self.cursor) = (true, self.seat_animal());
    }

    fn pick_animal(&mut self, dt: f32, input: &Input) -> Option<u8> {
        self.taps.feed(dt, input.pointer, input.pointer_pressed, input.pointer_down);
        let dx = if input.pointer_down { 0 } else { input.dx };
        if dx != 0 && dx != self.axis.0 {
            self.cursor = (i32::from(self.cursor) + dx).rem_euclid(SEATS as i32) as u8;
            sound::play(Sfx::Select);
        }
        self.axis.0 = dx;
        let tapped = self.picker_cards().iter().position(|r| self.taps.tapped(*r)).map(|i| i as u8);
        let outside = tapped.is_none() && self.taps.tapped(Rect::new(0.0, 0.0, FIELD.x, FIELD.y));
        let closed = tapped.or(input.action_pressed.then_some(self.cursor));
        self.picking = closed.is_none() && !outside;
        let seat = self.seat_animal();
        let chosen = closed.filter(|animal| self.pet != Some(*animal) && (self.pet.is_some() || *animal != seat))?;
        self.pet = Some(chosen);
        common::store_set(PET_KEY, i32::from(chosen) + 1);
        sound::play(Sfx::Select);
        Some(chosen)
    }

    fn draw_traits(&self) {
        let (seen, k) = (in_view().0, self.px.get());
        let me = self.arena.seats[usize::from(self.me) % SEATS];
        let r = pill(seen, k);
        let faded = pill_fades(r, self.stands(self.me), k);
        art::rrect(r, 14.0 * k, alpha(DARK, if faded { 0.25 } else { STRIP }));
        for (i, ((_, kind), level)) in TRAITS.into_iter().zip(traits(me.speed, me.stock, me.range)).enumerate() {
            let x = r.x + (17.0 + 40.0 * i as f32) * k;
            if !faded {
                chip(&Frame::new(vec2(x, r.center().y), 0.0, 0.55 * k), kind);
            }
            label(format_args!("{level}"), |s| common::text(s, x + 12.0 * k, r.center().y + 5.0 * k, ui::size::LABEL * k, alpha(PAL.text_hi, if faded { 0.5 } else { 1.0 })));
        }
    }

    fn draw_picker(&self, colour: u8) {
        art::rect(0.0, 0.0, FIELD.x, FIELD.y, alpha(DARK, 0.82));
        let u = self.setup_unit();
        let cards = self.picker_cards();
        let (size, small) = ((ui::size::LABEL * u).max(ui::size::LABEL * self.px.get()), ui::size::CAPTION * u);
        kit::label(tr(S::BombPick), FIELD.x / 2.0, cards[0].y - 14.0 * u, ui::size::HEAD * u, FIELD.x - 24.0 * u, size, PAL.text_hi, 0.5);
        for (animal, r) in (0u8..).zip(cards) {
            if animal == self.cursor {
                kit::armed(r, u);
            }
            kit::surface(r, 14.0 * u, PAL.s2, PAL.line);
            let lift = 3.0 * u * self.taps.depth(r);
            let face = (r.h * 0.2).min(r.w * 0.3);
            avatar(vec2(r.center().x, r.y + r.h * 0.26 + lift), face, animal, colour, false);
            kit::label(seat_name(animal), r.center().x, r.y + r.h * 0.26 + face + 8.0 * u + size, size, r.w - 12.0 * u, small, PAL.text_hi, 0.5);
            let p = arena::ANIMALS[usize::from(animal) % SEATS];
            let rows = r.h * 0.4;
            for (k, ((word, kind), level)) in TRAITS.into_iter().zip(traits(p.speed, p.stock, p.range)).enumerate() {
                let y = r.bottom() - rows - 6.0 * u + rows * (k as f32 + 0.5) / 3.0;
                chip(&Frame::new(vec2(r.x + 16.0 * u, y), 0.0, 0.5 * u), kind);
                let (x, w) = (r.x + 30.0 * u, r.w - 40.0 * u);
                kit::label(tr(word), x, y - 3.0 * u, size, w, size, PAL.text_mid, 0.0);
                let cell = (w - 3.0 * 3.0 * u) / f32::from(BARS);
                for b in 0..BARS {
                    let bar = Rect::new(x + f32::from(b) * (cell + 3.0 * u), y + 2.0 * u, cell, 5.0 * u);
                    art::rrect(bar, 2.0 * u, if b < level { theme::ACCENT } else { PAL.s3 });
                }
            }
        }
    }

    fn prepare(&mut self) {
        self.flipped.set([false; SEATS]);
        self.lag = [Vec2::ZERO; SEATS];
        (self.lane, self.ahead, self.shown) = (None, None, 0);
        self.map = if self.pick == RANDOM { self.rng.below(MAPS.len()) as u8 } else { self.pick };
        self.animals = lineup(self.pet.unwrap_or(0));
        self.arena = Arena::of(MAPS.get(usize::from(self.map)).unwrap_or(&ASSEMBLY_HALL), &self.animals[..usize::from(1 + self.rivals).min(SEATS)]);
        self.bots = vec![Bot::new(LEVELS[self.level]); usize::from(self.rivals)];
        (self.clock, self.stepped) = (0.0, 0);
        (self.axis, self.dir, self.carry, self.plant) = ((0, 0), 0, 0, false);
        (self.score, self.status) = (0, Status::Running);
        self.events.clear();
        self.fuses.clear();
        self.starts = self.arena.seats.map(|p| (p.x / TILE, p.y / TILE));
        (self.left_at, self.fell, self.broke, self.ranks) = ([f32::NEG_INFINITY; SEATS], None, 0, [0; SEATS]);
        self.banner.0 = BANNER_SECONDS;
    }

    fn begin(&mut self) {
        (self.phase, self.clock, self.stepped) = (Phase::Play, 0.0, 0);
        (self.axis, self.dir, self.carry, self.plant) = ((0, 0), 0, 0, false);
        self.banner = (1.5, S::LineBombFactory, LEVEL_NAMES[self.level]);
    }

    fn setup_extra(&self) -> f32 {
        if self.net.is_some() && self.places_shown() {
            47.0
        } else if self.net.is_some() || self.friends {
            22.0
        } else if self.rounds > 0 {
            44.0
        } else if self.portrait {
            22.0
        } else {
            0.0
        }
    }

    fn board(&self, start: Rect, y: f32, u: f32) -> impl Iterator<Item = (u8, Vec2, f32)> {
        board_of(start, y, u, 1 + self.rivals)
    }

    fn setup_rows(&self) -> f32 {
        if (self.net.is_some() || self.friends) && self.screen() != online::Screen::Waiting {
            3.0
        } else {
            4.0
        }
    }

    fn setup_unit(&self) -> f32 {
        self.px.get().max(1.0).min(FIELD.y / (15.0 + 61.0 * self.setup_rows() + self.setup_extra()))
    }

    fn setup_rects(&self) -> [Rect; 7] {
        let u = self.setup_unit();
        let (chip, gap, name_w) = (52.0 * u, 9.0 * u, 96.0 * u);
        let row_w = name_w + 3.0 * chip + 2.0 * gap;
        let rows = self.setup_rows();
        let (x, y) = ((FIELD.x - row_w) / 2.0 + name_w, (FIELD.y - rows * chip - (rows - 1.0) * gap - self.setup_extra() * u) / 2.0);
        let rivals = |i: f32| Rect::new(x + i * (chip + gap), y, chip, chip);
        let half = (3.0 * chip + gap) / 2.0;
        let level = |i: f32| Rect::new(x + i * (half + gap), y + chip + gap, half, chip);
        let map = Rect::new(x, y + 2.0 * (chip + gap), 3.0 * chip + 2.0 * gap, chip);
        [rivals(0.0), rivals(1.0), rivals(2.0), level(0.0), level(1.0), map, Rect::new(x - name_w, y + 3.0 * (chip + gap), row_w, chip)]
    }

    fn start_buttons(&self) -> (Rect, Option<Rect>) {
        let (row, pet) = (self.setup_rects()[6], self.pet_button());
        let gap = 9.0 * self.setup_unit();
        let start = Rect::new(pet.right() + gap, row.y, row.w - pet.w - gap, row.h);
        match self.rooms {
            true => {
                let [start, friends] = self.halves(start);
                (start, Some(friends))
            }
            false => (start, None),
        }
    }

    fn setup(&mut self, dt: f32, input: &Input) {
        if self.picking {
            if self.pick_animal(dt, input).is_some() {
                let held = self.axis;
                self.prepare();
                self.axis = held;
            }
            return;
        }
        self.taps.feed(dt, input.pointer, input.pointer_pressed, input.pointer_down);
        let friends = self.start_buttons().1;
        let tapped = self.setup_targets().iter().position(|r| self.taps.tapped(*r));
        if friends.is_some_and(|r| self.taps.tapped(r)) {
            self.friends = true;
            return;
        }
        let (mut rivals, mut level) = (self.rivals, self.level);
        let (dx, dy) = if input.pointer_down { (0, 0) } else { (input.dx, input.dy) };
        if dx != 0 && dx != self.axis.0 {
            rivals = (i32::from(rivals) + dx).clamp(1, proto::BOMB_BOTS as i32) as u8;
        }
        if dy != 0 && dy != self.axis.1 {
            level = usize::from(dy > 0);
        }
        let mut pick = self.pick;
        match tapped {
            Some(i @ 0..=2) => rivals = i as u8 + 1,
            Some(i @ 3..=4) => level = i - 3,
            Some(5) => pick = (pick + RANDOM) % (RANDOM + 1),
            Some(6) => pick = (pick + 1) % (RANDOM + 1),
            _ => {}
        }
        if (rivals, level, pick) != (self.rivals, self.level, self.pick) {
            (self.rivals, self.level, self.pick) = (rivals, level, pick);
            self.prepare();
            sound::play(Sfx::Select);
        }
        self.axis = (dx, dy);
        if tapped == Some(8) && !input.action_pressed {
            self.open_picker();
        }
        if tapped == Some(7) || input.action_pressed {
            (self.phase, self.wait) = (Phase::Count, 0.0);
        }
        if tapped == Some(7) {
            crate::device::turn(true);
        }
    }

    fn draw_setup(&self, t: f32) {
        art::rect(0.0, 0.0, FIELD.x, FIELD.y, alpha(DARK, 0.6));
        let u = self.setup_unit();
        let [one, two, three, easy, normal, map, start] = self.setup_rects();
        let bottom = start.bottom() + self.setup_extra() * u;
        kit::surface(Rect::new(start.x - 12.0 * u, one.y - 12.0 * u, start.w + 24.0 * u, bottom - one.y + 24.0 * u), 14.0 * u, PAL.s1, PAL.line);
        let size = ui::size::LABEL * u;
        for (word, row) in [(S::BombRivals, one), (S::BombLevel, easy), (S::BombMap, map)] {
            kit::label(tr(word), start.x, row.center().y + size * 0.36, size, row.x - start.x - 8.0 * u, size, PAL.text_mid, 0.0);
        }
        for (i, (r, on)) in [(one, 1), (two, 2), (three, 3)].into_iter().enumerate() {
            if self.rivals == on {
                kit::armed(r, u);
            }
            label(format_args!("{}", i + 1), |s| kit::button(r, s, kit::Kind::Secondary, true, self.taps.depth(r), u));
        }
        for (i, (r, word)) in [(easy, S::TlEasy), (normal, S::TlNormal)].into_iter().enumerate() {
            if self.level == i {
                kit::armed(r, u);
            }
            kit::button(r, tr(word), kit::Kind::Secondary, true, self.taps.depth(r), u);
        }
        self.map_chip(map, self.pick, true, u);
        let (go, friends) = self.start_buttons();
        let pet = self.pet_button();
        kit::button(pet, "", kit::Kind::Secondary, true, self.taps.depth(pet), u);
        avatar(pet.center() + vec2(0.0, 3.0 * u * self.taps.depth(pet)), pet.h * 0.34, self.animal(0), 0, false);
        kit::button(go, tr(S::TlStart), kit::Kind::Primary, true, self.taps.depth(go), u);
        if let Some(r) = friends {
            kit::button(r, tr(S::LbFriends), kit::Kind::Secondary, true, self.taps.depth(r), u);
        }
        let y = start.bottom() + 6.0 * u;
        if self.rounds > 0 {
            kit::label(tr(S::BombSession), start.x, y + size, size, start.w, size, PAL.text_mid, 0.0);
            for (seat, c, room) in self.board(start, y, u) {
                label(format_args!("{}", self.wins[usize::from(seat)]), |s| badge(c, self.animal(seat), seat, seat == self.me, [self.name_of(seat), s], u, t, BOARD, room));
            }
        } else if self.portrait {
            kit::label(tr(S::BombRotate), FIELD.x / 2.0, y + size, size, start.w + 20.0 * u, 12.0 * u, PAL.text_mid, 0.5);
        }
    }

    fn draw_places(&self, u: f32, t: f32) {
        let players = self.arena.players;
        art::rect(0.0, 0.0, FIELD.x, 58.0 * u, alpha(DARK, STRIP));
        let w = FIELD.x / f32::from(players.max(1));
        let room = (w - 40.0 * u).min(62.0 * u);
        let order = (1..=SEATS as u8).flat_map(|place| (0..players).filter(move |&s| self.ranks[usize::from(s)] == place));
        for (k, seat) in order.enumerate() {
            let place = PLACES[usize::from(self.ranks[usize::from(seat)].clamp(1, 4) - 1)];
            badge(vec2(w * k as f32 + 22.0 * u, 29.0 * u), self.animal(seat), seat, seat == self.me, [tr(place), self.name_of(seat)], u, t, 0.7, room);
        }
    }

    fn tick(&mut self, quiet: bool) {
        let random = self.rng.next_u64() as u32;
        let mut inputs = [arena::Input::default(); SEATS];
        self.aim();
        let dir = self.going();
        self.shown = 0;
        inputs[0] = match &mut self.auto {
            Some(bot) => bot.input(&self.arena, 0, random),
            None => arena::Input { dir, plant: self.plant },
        };
        self.plant = false;
        for ((bot, input), seat) in self.bots.iter_mut().zip(&mut inputs[1..]).zip(1u8..) {
            *input = bot.input(&self.arena, seat, random);
        }
        let mut events = std::mem::take(&mut self.events);
        events.clear();
        let from = self.arena.seats;
        self.arena.step(&inputs, random, &mut events);
        let since = (self.clock - f64::from(self.stepped) / f64::from(TICKS_PER_SECOND)).max(0.0);
        self.lag_behind(&from, since as f32);
        let (worth, take_part) = if self.auto.is_some() { (0, 0) } else { (proto::BOMB_BOT_SCORE[self.level], proto::BOMB_TAKE_PART) };
        self.stepped_through(&from, &events, quiet);
        for &event in &events {
            match event {
                Event::Ko { seat, by } if seat != 0 => {
                    self.score += if by == 0 { worth } else { 0 } + if self.arena.seats[0].alive { worth } else { 0 };
                }
                Event::End { ranks } => {
                    self.score += take_part;
                    (self.ranks, self.rounds) = (ranks, self.rounds + 1);
                    for (wins, _) in self.wins.iter_mut().zip(ranks).filter(|(_, r)| *r == 1) {
                        *wins += 1;
                    }
                    let alone_on_top = ranks[0] == 1 && ranks[1..].iter().all(|r| *r != 1);
                    self.status = if alone_on_top { Status::Won } else { Status::Lost };
                }
                _ => {}
            }
        }
        self.events = events;
    }

    fn stepped_through(&mut self, from: &[arena::Seat; SEATS], events: &[Event], quiet: bool) {
        let me = from[usize::from(self.me) % SEATS];
        self.had = traits(me.speed, me.stock, me.range);
        for &event in events {
            match event {
                Event::Planted { at, .. } => {
                    self.fuses.retain(|fuse| fuse.0 != at);
                    let due = self.arena.canisters.iter().find(|c| c.at == at).map_or(0, |c| c.due);
                    self.fuses.push((at, due.saturating_sub(self.arena.tick).max(1)));
                }
                Event::Beam { at, .. } => self.fuses.retain(|fuse| fuse.0 != at),
                Event::CrateBroken { .. } => self.broke = self.arena.tick,
                Event::Ko { seat, by } => {
                    self.left_at[usize::from(seat)] = self.clock as f32;
                    if seat == self.me {
                        self.fell = Some(by);
                    }
                }
                _ => {}
            }
            if !quiet {
                self.show(event);
            }
        }
    }

    fn show(&mut self, event: Event) {
        match event {
            Event::Planted { seat, .. } if seat == self.me => sound::play(Sfx::Knock),
            Event::Beam { seat, at, .. } => {
                self.fx.ring(center(at), hue(seat), CELL * 0.8);
                self.fx.shake(3.0);
                sound::play(Sfx::Explosion);
            }
            Event::CrateBroken { at, .. } => self.fx.shards(center(at), TAPE, 6, 160.0),
            Event::Pickup { seat, at, kind } => {
                self.fx.ring(center(at), PAL.face, CELL * 0.5);
                if seat == self.me {
                    sound::play(Sfx::Pick(2));
                    let which = TRAITS.iter().position(|t| t.1 == kind).unwrap_or(0);
                    let me = self.arena.seats[usize::from(seat) % SEATS];
                    let gain = traits(me.speed, me.stock, me.range)[which].saturating_sub(self.had[which]);
                    self.fx.ring(center(at), hue(seat), CELL * 0.9);
                    self.fx.popup(center(at) - vec2(0.0, CELL * 0.6), pickup_line(tr(TRAITS[which].0), gain), PAL.text_hi);
                }
            }
            Event::Ko { seat, .. } => {
                let p = self.arena.seats[usize::from(seat)];
                self.fx.shards(vec2(p.x as f32, p.y as f32), hue(seat), 8, 200.0);
                sound::play(Sfx::Hit);
            }
            Event::Overtime => {
                self.banner = (0.0, S::BombOvertime, S::BombShutdown);
                sound::play(Sfx::YourTurn);
            }
            Event::ShutdownWarning { .. } => sound::play(Sfx::TimerLast),
            _ => {}
        }
    }

    fn draw_marks(&self, px: f32, t: f32, sand: bool) {
        let seen = common::seen();
        self.marks.set((0, 0, 0));
        let some = seen.w > 0.0 && seen.h > 0.0;
        if !some || (seen.w >= FIELD.x && seen.h >= FIELD.y) {
            return;
        }
        let (r, tick) = (11.0 * px, self.arena.tick);
        let mark = |at: Vec2, range: u8| common::edge(seen, at, 16.0 * px).filter(|_| threatens(seen, at, range));
        let mut rivals = 0;
        let half = Rect::new(seen.x - CELL / 2.0, seen.y - CELL / 2.0, seen.w + CELL, seen.h + CELL);
        for (seat, p) in self.arena.seats.iter().enumerate().take(usize::from(self.arena.players)) {
            let (seat, at) = (seat as u8, self.stands(seat as u8));
            let Some((at, way)) = common::edge(seen, at, 16.0 * px).filter(|_| p.alive && seat != self.me && !half.contains(at)) else { continue };
            let f = Frame::new(at, way.y.atan2(way.x), px);
            f.tri((17.0, 0.0), (8.0, -7.0), (8.0, 7.0), hue(seat));
            if !beach::avatar(at, r, self.animal(seat), seat, false) {
                art::disc(at, r, hue(seat));
            }
            rivals += 1;
        }
        let cells = (0..ROWS).flat_map(|row| (0..COLS).map(move |col| (col, row)));
        let splashes = cells.zip(&self.arena.hot).filter(|(_, h)| h.until > tick).map(|(at, h)| (at, None, h.by));
        let balloons = self.arena.canisters.iter().map(|c| (c.at, Some(c), c.owner));
        let mut drawn = [Vec2::ZERO; 8];
        let (mut threats, mut held) = (0, 0);
        for (at, balloon, seat) in balloons.chain(splashes) {
            let Some((p, _)) = mark(center(at), balloon.map_or(0, |c| c.range)) else { continue };
            if threats == drawn.len() || drawn[..threats].iter().any(|d| d.distance(p) < r * 2.0) {
                continue;
            }
            (drawn[threats], threats, held) = (p, threats + 1, held + u8::from(balloon.is_some()));
            art::disc(p, r, alpha(DARK, 0.7));
            match balloon {
                Some(c) if beach::balloon(p, on_floor(seat, sand), self.fuse_left(c), true, t, r / 30.0, 1.0) => {}
                Some(c) => canister(&Frame::new(p, 0.0, r / 36.0), hue(seat), self.fuse_left(c), true),
                None => art::Frame::at(p).arc(0.0, 0.0, r * 0.62, 2.5 * px, 0.0, std::f32::consts::TAU, hue(seat)),
            }
        }
        self.marks.set((threats as u8, held, rivals));
    }

    fn fuse_left(&self, c: &Canister) -> f32 {
        let full = self.fuses.iter().find(|fuse| fuse.0 == c.at).map_or(FUSE_TICKS, |fuse| fuse.1);
        (c.due.saturating_sub(self.arena.tick) as f32 / full as f32).min(1.0)
    }

    fn warned(&self, at: Cell, due: u32) -> bool {
        due != NEVER && !self.arena.is_hot(at) && !matches!(self.arena.tile(at), Tile::Pillar | Tile::Shut)
    }

    fn stands(&self, seat: u8) -> Vec2 {
        let p = &self.arena.seats[usize::from(seat)];
        match self.ahead {
            Some((at, _)) if seat == self.me => at,
            _ => vec2(p.x as f32, p.y as f32) + self.lag[usize::from(seat)],
        }
    }

    fn lag_behind(&mut self, from: &[arena::Seat; SEATS], since: f32) {
        for ((lag, a), b) in self.lag.iter_mut().zip(from).zip(&self.arena.seats) {
            let back = vec2((a.x - b.x) as f32, (a.y - b.y) as f32);
            let most = if back.length() > CELL { 0.0 } else { back.length() };
            *lag = (*lag + back).clamp_length_max(most);
        }
        self.glide = GLIDE_SECONDS;
        self.catch_up(since);
    }

    fn catch_up(&mut self, dt: f32) {
        let left = if dt < self.glide { 1.0 - dt / self.glide } else { 0.0 };
        self.lag = self.lag.map(|lag| lag * left);
        self.glide -= dt;
    }

    fn spots(&self) -> impl Iterator<Item = (Vec2, u8, f32)> + '_ {
        let now = self.clock as f32;
        let calm = common::calm();
        let shown = move |seat: u8| {
            let p = self.arena.seats[usize::from(seat)];
            let gone = if p.alive { 0.0 } else if calm { 1.0 } else { (now - self.left_at[usize::from(seat)]) / LEAVE_SECONDS };
            (self.stands(seat), gone)
        };
        let players = if self.waits_online() { 0 } else { self.arena.players };
        (0..players).filter_map(move |seat| {
            let (at, gone) = shown(seat);
            let crowded = (0..players).any(|other| other != seat && shown(other).1 < 1.0 && shown(other).0.distance(at) < 20.0);
            let at = if crowded { at + vec2((f32::from(seat) - 1.5) * 8.0, 0.0) } else { at };
            (gone < 1.0).then_some((at, seat, gone))
        })
    }
}

impl Default for BombFactory {
    fn default() -> Self {
        Self::new()
    }
}

impl ArcadeGame for BombFactory {
    fn id(&self) -> &'static str {
        "bomb_factory"
    }

    fn title(&self) -> &'static str {
        "Bomb Factory"
    }

    fn accent(&self) -> Color {
        theme::ACCENT
    }

    fn controls_hint(&self) -> [&'static str; 2] {
        ["Arrows or WASD: walk", "Space/Enter: water balloon"]
    }

    fn touch_controls(&self) -> TouchControls {
        TouchControls::Pad
    }

    fn sideways(&self) -> bool {
        true
    }

    fn action_label(&self) -> &'static str {
        match self.net.is_some() || self.friends {
            true if self.phase != Phase::Choose => tr(S::BombCanister),
            true if self.can_start() => tr(S::TlStart),
            true => "",
            false => tr(if self.phase == Phase::Choose { S::TlStart } else { S::BombCanister }),
        }
    }

    fn action_icon(&self, c: Vec2, r: f32, a: f32) -> bool {
        if self.phase == Phase::Choose {
            return false;
        }
        if !beach::balloon(c - vec2(0.0, r * 0.05), hue(self.me), 1.0, true, 0.0, r / 34.0, a) && a >= 1.0 {
            canister(&Frame::new(c + vec2(0.0, r * 0.08), 0.0, r / 42.0), hue(self.me), 1.0, true);
        }
        true
    }

    fn added(&self) -> u32 {
        super::day(2026, 12, 19)
    }

    fn ranked(&self) -> bool {
        self.listed() && self.auto.is_none() && self.net.is_none()
    }

    fn live_while_paused(&self) -> bool {
        self.net.is_some()
    }

    fn leave_asks(&self) -> bool {
        self.screen() == online::Screen::Round
    }

    fn keeps_seat(&self) -> bool {
        false
    }

    fn leave_words(&self) -> [S; 3] {
        if self.net.is_some() {
            [S::BfLeaveAsk, S::BfLeaveBody, S::BfLeave]
        } else {
            [S::LeaveAsk, S::LeaveBody, S::LeaveGo]
        }
    }

    fn left(&mut self) {
        if self.net.is_some() || self.friends {
            self.close();
        }
    }

    fn layout(&mut self, portrait: bool) -> Vec2 {
        self.portrait = portrait;
        FIELD
    }

    fn reset(&mut self) {
        let start = online::take_start();
        self.close();
        self.rooms = crate::online::flags() & crate::online::flag::ARENA != 0;
        let auto = crate::harness::param("auto").filter(|_| crate::harness::testing());
        let seed = auto.or(crate::harness::param("seed"));
        self.rng = Rng::new(seed.map_or_else(|| u64::from(macroquad::rand::rand()) << 32 | u64::from(macroquad::rand::rand()), u64::from));
        self.auto = auto.map(|_| Bot::new(NORMAL));
        if let Some(map) = crate::harness::param("map") {
            self.pick = map.min(RANDOM.into()) as u8;
        }
        self.prepare();
        (self.phase, self.wait, self.taps) = (Phase::Choose, 0.0, kit::Press::default());
        self.fx.clear();
        self.name = crate::device::nickname().chars().take(10).collect();
        if self.name.is_empty() {
            self.name.push_str(tr(S::You));
        }
        if self.auto.is_some() {
            self.begin();
        }
        if let Some(start) = start.filter(|_| self.rooms) {
            self.start_online(start);
        }
    }

    fn update(&mut self, dt: f32, input: &Input) {
        let dt = common::slow_dt(dt);
        self.clock += f64::from(dt);
        self.banner.0 += dt;
        self.fx.update(dt);
        self.catch_up(dt);
        if self.net.is_some() || self.friends {
            return self.update_online(dt, input);
        }
        if self.status != Status::Running {
            return;
        }
        match self.phase {
            Phase::Choose => return self.setup(dt, input),
            Phase::Count => {
                let before = self.wait;
                self.wait += dt;
                if before == 0.0 || before.floor() != self.wait.floor() {
                    sound::play(Sfx::TimerTick);
                }
                if self.wait < COUNT_SECONDS {
                    return;
                }
                self.begin();
                self.clock = f64::from(self.wait - COUNT_SECONDS);
            }
            Phase::Play => {}
        }
        self.steer(input);
        let due = (self.clock * f64::from(TICKS_PER_SECOND) + 1e-4) as u32;
        while self.stepped < due && self.status == Status::Running {
            self.stepped += 1;
            let left = !self.arena.seats[0].alive && self.clock as f32 - self.left_at[0] >= LEAVE_SECONDS;
            self.tick(left);
        }
        self.lead(dt);
        if self.clock as f32 - self.left_at[0] < LEAVE_SECONDS {
            return;
        }
        for _ in 0..PLAY_OUT_TICKS {
            if self.status != Status::Running || self.arena.seats[0].alive {
                break;
            }
            self.tick(true);
        }
    }

    fn draw(&self) {
        let (calm, tick) = (common::calm(), self.arena.tick);
        let t = if calm { 0.0 } else { self.clock as f32 };
        beach::poll();
        let sand = beach::sand(Rect::new(0.0, 0.0, FIELD.x, FIELD.y));
        if !sand {
            art::rect(0.0, 0.0, FIELD.x, FIELD.y, PAL.s1);
        }
        let danger = self.arena.danger();
        let inside = |at: Cell| (0..COLS).contains(&at.0) && (0..ROWS).contains(&at.1);
        let flooded = |at: Cell| self.arena.tile(at) == Tile::Shut || tick > arena::shutdown_tick(at);
        let cells = (0..ROWS).flat_map(|row| (0..COLS).map(move |col| (col, row)));
        let (seen, _) = in_view();
        let near = Rect::new(seen.x - CELL, seen.y - CELL, seen.w + 2.0 * CELL, seen.h + 2.0 * CELL);
        for ((at, &tile), &due) in cells.clone().zip(&self.arena.tiles).zip(&danger) {
            if !near.contains(center(at)) {
                continue;
            }
            let f = Frame::at(center(at));
            let lit = calm || tick / 4 % 2 == 0;
            let water = self.look(at) == b'~';
            if water || flooded(at) {
                let shore = |dx, dy| inside((at.0 + dx, at.1 + dy)) && !flooded((at.0 + dx, at.1 + dy)) && self.look((at.0 + dx, at.1 + dy)) != b'~';
                beach::sea(center(at), [shore(-1, 0), shore(1, 0), shore(0, -1), shore(0, 1)], t);
            } else {
                if sand {
                    beach::cell(at, closing(at, tile, tick, lit));
                } else {
                    floor(&f, under(at, tile, tick, lit));
                }
                if let Some(seat) = (0..self.arena.players).find(|&s| self.starts[usize::from(s)] == at) {
                    pad(&f, if sand { on_floor(seat, true) } else { mix(hue(seat), FLOOR, 0.5) }, sand);
                }
                if self.warned(at, due) {
                    stripes(&f);
                }
            }
            let variant = hash2(at.0 as u32, at.1 as u32);
            if !water && !beach::block(center(at), tile, self.look(at), variant, 1.0) {
                match tile {
                    Tile::Pillar => pillar(&f, (variant * 3.0) as u32),
                    Tile::Crate => crate_box(&f),
                    Tile::Stock | Tile::Range | Tile::Speed => chip(&f, tile),
                    _ => {}
                }
            }
        }
        rim();
        let px = 1.0 / common::view_scale();
        self.px.set(px);
        let small = CELL < SMALL_TILE * px;
        self.small.set(small);
        let size = (ui::size::LABEL * px).max(12.0);
        let mut placed = [Rect::default(); SEATS];
        let mut pills = 0;
        for ((at, seat, _), n) in self.spots().filter(|s| s.2 == 0.0 && !small).zip(0..) {
            pills += 1;
            let name = ui::ellipsize(self.name_of(seat), size, TAG_MOST - size);
            let w = common::text_width(&name, size) + size;
            placed[n] = place_tag(&placed[..n], at, w, size * 1.3);
            tag(placed[n], size, &name);
        }
        for (at, h) in cells.zip(&self.arena.hot).filter(|(at, h)| h.until > tick && near.contains(center(*at))) {
            let hot = |dx, dy| self.arena.is_hot((at.0 + dx, at.1 + dy));
            beach::water(center(at), (h.until - tick) as f32 / BEAM_TICKS as f32, [hot(-1, 0), hot(1, 0), hot(0, -1), hot(0, 1)], tick);
        }
        for c in self.arena.canisters.iter().chain(&self.planting()) {
            let (left, blink) = (self.fuse_left(c), calm || tick / 4 % 2 == 0);
            if !beach::balloon(center(c.at), on_floor(c.owner, sand), left, blink, t, 1.0, 1.0) {
                canister(&Frame::at(center(c.at)), hue(c.owner), left, blink);
            }
        }
        let mut spots = [(Vec2::ZERO, 0, 1.0); SEATS];
        let mut n = 0;
        for spot in self.spots() {
            (spots[n], n) = (spot, n + 1);
        }
        let lean = step_of(self.dir) * 4.0;
        let mut seats = self.arena.seats;
        if let Some((_, next)) = self.ahead {
            seats[usize::from(self.me)] = next;
        }
        let flipped = turned(self.flipped.get(), &seats);
        self.flipped.set(flipped);
        for &(at, seat, gone) in spots[..n].iter().rev() {
            let p = &seats[usize::from(seat)];
            if !beach::animal(at, self.animal(seat), on_floor(seat, sand), gone, flipped[usize::from(seat)], walking(p), t, 1.0) {
                robot(at - vec2(0.0, 24.0 * gone), seat, seat == self.me, 1.0 - gone, t, if seat == self.me { lean } else { Vec2::ZERO });
            }
            if small && seat == self.me && gone == 0.0 {
                chevron(at, px);
            }
        }
        self.pills.set(pills);
        self.fx.draw();
        self.fx.draw_popups(ui::size::LABEL * px.max(1.0));
        self.draw_marks(px, t, sand);
        let u = px.max(1.0);
        match self.phase {
            Phase::Choose if self.net.is_none() && !self.friends => self.draw_setup(t),
            Phase::Choose => {}
            Phase::Count => {
                if common::overlaid() {
                    self.draw_traits();
                }
                let n = (COUNT_SECONDS - self.wait).ceil().max(1.0) as u32;
                let level = Some(tr(if self.net.is_none() { LEVEL_NAMES[self.level] } else { MAP_NAMES[usize::from(self.map.min(RANDOM))] }));
                label(format_args!("{n}"), |s| common::banner(s, level, FIELD.x / 2.0, FIELD.y / 2.0, FIELD.x, 96.0, PAL.text_hi, 1.0));
            }
            Phase::Play if self.status != Status::Running => self.draw_places(u, t),
            Phase::Play if common::overlaid() => self.draw_traits(),
            Phase::Play => {}
        }
        let (shown, title, sub) = self.banner;
        if shown < BANNER_SECONDS {
            let (seen, k) = in_view();
            let y = seen.y + (190.0 + 60.0 * common::drop_in(shown / 0.35)) * k;
            common::banner(tr(title), Some(tr(sub)), seen.center().x, y, seen.w, 56.0 * k, PAL.text_hi, (BANNER_SECONDS - shown).min(1.0));
        }
        if self.net.is_some() || self.friends {
            self.draw_online(t);
        }
        if self.picking {
            self.draw_picker(self.my_colour());
        }
    }

    fn draw_over_results(&self) {
        if self.phase == Phase::Play && self.status != Status::Running {
            self.draw_places(self.px.get().max(1.0), if common::calm() { 0.0 } else { self.clock as f32 });
        }
    }

    fn shake(&self) -> Vec2 {
        self.fx.offset()
    }

    fn focus(&self) -> Option<Vec2> {
        let p = &self.arena.seats[usize::from(self.me)];
        (self.phase == Phase::Play && self.status == Status::Running && p.alive && !self.arena.over && !self.waits_online()).then(|| self.stands(self.me))
    }

    fn preview_height(&self) -> f32 {
        90.0
    }

    fn preview(&self, t: f32, w: f32) {
        beach::poll();
        let k = (w / 7.0).min(30.0) / CELL;
        let at = |col: f32, row: f32| vec2((w - 7.0 * CELL * k) / 2.0 + (col + 0.5) * CELL * k, (row + 0.5) * CELL * k);
        let sand = beach::sand(Rect::new((w - 7.0 * CELL * k) / 2.0, 0.0, 7.0 * CELL * k, 3.0 * CELL * k));
        for (i, tile) in ".......+#.#+#+..+.o..".bytes().enumerate() {
            let c = at((i % 7) as f32, (i / 7) as f32);
            let f = Frame::new(c, 0.0, k);
            if !sand {
                floor(&f, FLOOR);
            }
            let left = 1.0 - (t * 0.3).fract();
            let drawn = match tile {
                b'#' => beach::block(c, Tile::Pillar, b'#', 0.0, k),
                b'+' => beach::block(c, Tile::Crate, b'+', (i as f32 * 0.29).fract(), k),
                b'o' => beach::balloon(c, on_floor(1, sand), left, true, t, k, 1.0),
                _ => true,
            };
            match tile {
                _ if drawn => {}
                b'#' => pillar(&f, i as u32 % 3),
                b'+' => crate_box(&f),
                _ => canister(&f, hue(1), left, true),
            }
        }
        let runner = at((t * 0.25).fract() * 6.0, 0.0);
        if !beach::animal(runner, 0, on_floor(0, sand), 0.0, false, true, t, k) {
            robot(runner, 0, true, k, t, Vec2::ZERO);
        }
    }

    fn score(&self) -> u32 {
        self.score
    }

    fn status(&self) -> Status {
        self.status
    }

    fn hud_stats(&self, out: &mut Vec<Stat>) {
        if self.waits_online() {
            out.push(Stat::Time { secs: (ROUND_TICKS / TICKS_PER_SECOND) as f32, down: true });
            if self.screen() == online::Screen::Waiting {
                out.push(Stat::Count(S::BfPlayers, self.seated()));
            }
            return;
        }
        let left = ROUND_TICKS.saturating_sub(self.arena.tick) as f32 / TICKS_PER_SECOND as f32;
        let rivals = (0..self.arena.players).filter(|&s| s != self.me);
        let standing = rivals.clone().filter(|&s| self.arena.seats[usize::from(s)].alive).count() as u32;
        out.push(Stat::Time { secs: left, down: true });
        if self.small.get() && self.net.is_none() {
            let out_mask = rivals.filter(|&s| !self.arena.seats[usize::from(s)].alive).fold(0u8, |m, s| m | 1 << s);
            out.push(Stat::Robots { name: S::BombRivals, count: self.rivals, out: out_mask, animals: self.animals });
        } else {
            out.push(Stat::Count(S::BombRivals, standing));
        }
        if !common::overlaid() {
            let me = self.arena.seats[usize::from(self.me) % SEATS];
            out.push(Stat::Trio(S::BombTrio, traits(me.speed, me.stock, me.range)));
        }
        out.extend(self.ping().map(Stat::Ping));
    }

    fn end_word(&self) -> S {
        match (self.status, self.ranks[0]) {
            (Status::Won, _) => S::Won,
            (_, 1) => S::BombShared,
            (_, 2) => S::BombSecond,
            (_, 3) => S::BombThird,
            _ => S::BombFourth,
        }
    }

    fn targets(&self, out: &mut Vec<(&'static str, Rect)>) {
        if self.picking {
            out.extend(PICKER.into_iter().zip(self.picker_cards()));
        } else if self.net.is_some() || self.friends {
            self.online_targets(out);
        } else if self.phase == Phase::Choose && self.status == Status::Running {
            out.extend(SETUP.into_iter().zip(self.setup_targets()));
            let friends = self.start_buttons().1;
            out.extend(friends.map(|r| ("friends", r)));
        }
    }

    fn end_reason(&self, out: &mut String) {
        match (self.status, self.fell) {
            (Status::Running, _) => {}
            (Status::Lost, Some(by)) if by == self.me => out.push_str(tr(S::BombOwnCanister)),
            (Status::Lost, Some(NOBODY)) => out.push_str(tr(S::BombDarkFloor)),
            (Status::Lost, Some(_)) => out.push_str(tr(S::BombBeamed)),
            (Status::Lost, None) => {
                let standing = self.arena.seats[1..].iter().filter(|p| p.alive).count() as u32;
                fill(out, tr(S::BombTimeUp), &[standing, u32::from(self.rivals)]);
            }
            _ => fill(out, tr(S::WhyBombFactory), &[u32::from(self.arena.seats[0].kos), u32::from(self.rivals)]),
        }
    }

    fn probe(&self, out: &mut String) {
        use std::fmt::Write;
        let standing: Vec<Vec2> = self.arena.seats.iter().filter(|p| p.alive).map(|p| vec2(p.x as f32, p.y as f32)).collect();
        let apart = standing.iter().enumerate().flat_map(|(i, a)| standing[i + 1..].iter().map(move |b| a.distance(*b))).fold(f32::MAX, f32::min).min(9999.0);
        let broke = if self.broke == 0 { 9999 } else { self.arena.tick - self.broke };
        let (seen, _) = in_view();
        let tenths = |v: f32| {
            let t = (v * 10.0).round().max(0.0) as u32;
            (t / 10, t % 10)
        };
        let _ = write!(
            out,
            "{{\"tick\":{},\"standing\":{},\"canisters\":{},\"me\":{},\"apart\":{},\"broke\":{broke},\"pills\":{},\"listed\":{},\"phase\":\"{:?}\",\"rivals\":{},\"level\":{},\"map\":{},\"pick\":{},\"x\":{},\"y\":{},\"dir\":{},\"mine\":{},\"tile\":{}.{},\"cols\":{}.{},\"rows\":{}.{},\"threats\":{},\"balloons\":{},\"marked\":{},\"seen\":[{},{},{},{}]",
            self.arena.tick,
            standing.len(),
            self.arena.canisters.len(),
            self.arena.seats[0].alive,
            apart as u32,
            self.pills.get(),
            self.small.get(),
            self.phase,
            self.rivals,
            self.level,
            self.map,
            self.net.as_ref().map_or(self.pick, online::Net::shown_map),
            self.arena.seats[usize::from(self.me)].x,
            self.arena.seats[usize::from(self.me)].y,
            self.dir,
            self.arena.canisters.iter().filter(|c| c.owner == self.me).count(),
            tenths(CELL / self.px.get()).0,
            tenths(CELL / self.px.get()).1,
            tenths(seen.w / CELL).0,
            tenths(seen.w / CELL).1,
            tenths(seen.h / CELL).0,
            tenths(seen.h / CELL).1,
            self.marks.get().0,
            self.marks.get().1,
            self.marks.get().2,
            seen.x as i32,
            seen.y as i32,
            seen.w as i32,
            seen.h as i32
        );
        let seats = self.arena.seats.iter().take(usize::from(self.arena.players));
        out.push_str(",\"seats\":[");
        for (i, p) in seats.enumerate() {
            let _ = write!(out, "{}[{},{},{}]", if i > 0 { "," } else { "" }, p.x, p.y, p.alive);
        }
        out.push_str("],\"drawn\":[");
        for seat in 0..self.arena.players {
            let at = (self.stands(seat) * 10.0).round().as_ivec2();
            let _ = write!(out, "{}[{},{}]", if seat > 0 { "," } else { "" }, at.x, at.y);
        }
        let at = (self.stands(self.me) * 1000.0).round().as_ivec2();
        let _ = write!(out, "],\"at\":[{},{}],\"laid\":{}", at.x, at.y, self.arena.canisters.iter().chain(&self.planting()).filter(|c| c.owner == self.me).count());
        if let Some(Some((least, most))) = self.ping() {
            let _ = write!(out, ",\"ping\":[{least},{most}]");
        }
        if crate::harness::param("replay").is_some() {
            let replay = *self.golden.get_or_init(|| arena::bot::golden_round().hash());
            let _ = write!(out, ",\"replay\":\"{replay:016x}\",\"golden\":\"{:016x}\"", arena::bot::GOLDEN_HASH);
        }
        out.push('}');
    }
}

mod beach;
mod lockstep;
mod online;
pub use online::open_online;

#[cfg(test)]
mod tests {
    use super::*;
    use arena::{OVERTIME_FUSE_TICKS, OVERTIME_TICK, SHUTDOWN_TICK};

    #[test]
    fn the_seat_on_screen_is_me_its_name_and_the_rivals_standing() {
        let mut game = game(3, 1);
        game.me = 2;
        game.arena.seats[0].alive = false;
        let mut stats = Vec::new();
        game.hud_stats(&mut stats);
        assert_eq!((game.name_of(2), game.name_of(0)), (game.name.as_str(), "Crab"), "a bot goes by its seat's animal");
        assert!(matches!(stats[1], Stat::Count(S::BombRivals, 2)), "seats 1 and 3 stand; seat 0 is out and seat 2 is mine");
        let conn = std::rc::Rc::new(std::cell::RefCell::new(crate::tables::fake::FakeConn::default()));
        game.net = Some(online::Net::new(crate::tables::Start::Create, Box::new(conn)));
        (game.me, game.arena.seats[0].alive) = (1, true);
        game.small.set(true);
        stats.clear();
        game.hud_stats(&mut stats);
        assert_eq!(stats.len(), 1, "connecting to a room: 120 s and no count, never the chooser's robots");
    }

    #[test]
    fn leaving_an_offline_round_for_the_lobby_leaves_it_as_it_is() {
        let mut game = game(2, 1);
        for _ in 0..40 {
            step(&mut game, Input::default());
        }
        game.score = 7;
        let before = (game.phase, game.arena.tick, game.score, game.status);
        game.left();
        assert_eq!((game.phase, game.arena.tick, game.score, game.status), before);
    }

    fn game(rivals: u8, level: usize) -> BombFactory {
        let mut game = BombFactory::new();
        (game.rivals, game.level) = (rivals, level);
        game.reset();
        game.begin();
        game
    }

    fn tap(game: &mut BombFactory, i: usize) {
        let at = game.setup_targets()[i].center();
        game.update(0.02, &Input { pointer: at, pointer_pressed: true, pointer_down: true, ..Input::default() });
        game.update(0.02, &Input { pointer: at, ..Input::default() });
    }

    fn step(game: &mut BombFactory, input: Input) {
        game.update(1.0 / TICKS_PER_SECOND as f32, &input);
    }

    #[test]
    fn the_chooser_opens_four_animal_cards_and_the_one_tapped_is_kept_and_played() {
        let mut g = BombFactory::new();
        let start = |g: &BombFactory, seat: usize| arena::Profile { speed: g.arena.seats[seat].speed, stock: g.arena.seats[seat].stock, range: g.arena.seats[seat].range };
        assert_eq!((g.pet, g.animals, start(&g, 0)), (None, [0, 1, 2, 3], arena::CRAB), "nothing chosen yet: the Crab");
        let shown = |g: &BombFactory| {
            let mut targets = Vec::new();
            g.targets(&mut targets);
            targets
        };
        assert!(shown(&g).iter().any(|t| t.0 == "animal" && t.1.w >= ui::MIN_TARGET && t.1.h >= ui::MIN_TARGET) && !g.picking);
        let (go, friends) = g.start_buttons();
        assert!(!go.overlaps(&g.pet_button()) && friends.is_none_or(|r| !r.overlaps(&go)) && go.w >= 2.0 * ui::MIN_TARGET, "Start keeps its room beside the animal: {go:?}");
        tap(&mut g, 8);
        let cards = shown(&g);
        assert_eq!((g.picking, cards.iter().map(|t| t.0).collect::<Vec<_>>()), (true, PICKER.to_vec()), "only the four cards take a tap");
        let field = Rect::new(0.0, 0.0, FIELD.x, FIELD.y);
        for (i, (_, card)) in cards.iter().enumerate() {
            assert!(card.w >= 2.0 * ui::MIN_TARGET && card.h >= 3.0 * ui::MIN_TARGET && field.contains(card.point()) && field.contains(vec2(card.right(), card.bottom())), "a large card on the field: {card:?}");
            assert!(cards[..i].iter().all(|other| !other.1.overlaps(card)));
        }
        let press = |g: &mut BombFactory, at: Vec2| {
            g.update(0.02, &Input { pointer: at, pointer_pressed: true, pointer_down: true, ..Input::default() });
            g.update(0.02, &Input { pointer: at, ..Input::default() });
        };
        press(&mut g, vec2(2.0, 2.0));
        assert_eq!((g.picking, g.pet, common::store_get(PET_KEY)), (false, None, 0), "a tap beside the cards closes the picker and chooses nothing");
        tap(&mut g, 8);
        press(&mut g, cards[0].1.center());
        assert_eq!((g.picking, g.pet, common::store_get(PET_KEY)), (false, None, 0), "the card of the animal it has is no change: nothing is kept");
        tap(&mut g, 8);
        press(&mut g, cards[3].1.center());
        assert_eq!((g.picking, g.pet, common::store_get(PET_KEY)), (false, Some(3), 4), "the Duck, kept on the device");
        assert_eq!((g.animals, [0, 1, 2, 3].map(|seat| start(&g, seat))), ([3, 0, 1, 2], [arena::DUCK, arena::CRAB, arena::WHALE, arena::TURTLE]), "the round is the Duck's, and the rivals are the other three");
        assert_eq!((g.phase, BombFactory::new().pet), (Phase::Choose, Some(3)), "still in the chooser; the next visit remembers");
        tap(&mut g, 8);
        g.update(0.02, &Input { action_pressed: true, ..Input::default() });
        assert_eq!((g.picking, g.phase, g.pet), (false, Phase::Choose, Some(3)), "the action key closes the picker as it was and starts no round");
        tap(&mut g, 8);
        g.update(0.02, &Input { dx: 1, ..Input::default() });
        assert_eq!((g.picking, g.cursor, g.pet), (true, 0, Some(3)), "the keys step through the cards, round to the Crab, and keep nothing yet");
        g.update(0.02, &Input { dx: 1, ..Input::default() });
        assert_eq!(g.cursor, 0, "a key held steps once");
        g.update(0.02, &Input { action_pressed: true, ..Input::default() });
        assert_eq!((g.picking, g.phase, g.pet, start(&g, 0)), (false, Phase::Choose, Some(0), arena::CRAB), "the action key takes the card the keys are on and starts no round");
        let at = g.pet_button().center();
        g.update(0.02, &Input { pointer: at, pointer_pressed: true, pointer_down: true, ..Input::default() });
        g.update(0.02, &Input { pointer: at, action_pressed: true, ..Input::default() });
        assert_eq!((g.picking, g.phase), (false, Phase::Count), "the animal button let go on the frame of the action key: the round starts with no picker over it");
        g.picking = true;
        g.reset();
        assert!(!g.picking, "a new visit starts with the picker shut");
        for stored in [0, 5, -1, i32::MIN] {
            common::store_set(PET_KEY, stored);
            assert_eq!(BombFactory::new().pet, None, "{stored} on the device is no animal");
        }
    }

    #[test]
    fn the_bars_and_the_hud_count_each_animal_from_the_slowest_and_a_pickup_shows() {
        assert_eq!(arena::ANIMALS.map(|a| traits(a.speed, a.stock, a.range)), [[3, 1, 2], [2, 1, 3], [1, 2, 2], [4, 1, 1]], "Crab, Whale, Turtle, Duck: speed, balloons, splash");
        assert!(arena::ANIMALS.iter().all(|a| traits(a.speed, a.stock, a.range).iter().all(|level| (1..=BARS).contains(level))), "every start fits the picker's bars");
        crate::i18n::set_lang(crate::i18n::Lang::En);
        let mut game = game(1, 0);
        let stats = |game: &BombFactory| {
            let mut out = Vec::new();
            game.hud_stats(&mut out);
            out
        };
        assert!(stats(&game).contains(&Stat::Trio(S::BombTrio, [3, 1, 2])), "{:?}", stats(&game));
        game.bots.clear();
        let at = (game.arena.seats[0].x / TILE, game.arena.seats[0].y / TILE);
        game.arena.tiles[(at.1 * COLS + at.0) as usize] = Tile::Speed;
        step(&mut game, Input::default());
        assert!(stats(&game).contains(&Stat::Trio(S::BombTrio, [3 + arena::SPEED_STEP, 1, 2])), "a tile a second more: {:?}", stats(&game));
        assert_eq!(game.fx.popup_labels(), ["Speed +3"], "the pickup says what it gave, in the status's own numbers");
        game.arena.seats[0].speed = arena::MAX_SPEED - 2;
        for (tile, said) in [(Tile::Speed, "Speed +2"), (Tile::Speed, "Speed max"), (Tile::Stock, "Balloons +1")] {
            game.arena.tiles[(at.1 * COLS + at.0) as usize] = tile;
            step(&mut game, Input::default());
            assert_eq!(game.fx.popup_labels().last(), Some(&said), "what was gained, or that there is no more to gain");
        }
        let (r, k) = (pill(Rect::new(100.0, 50.0, 400.0, 300.0), 2.0), 2.0);
        assert_eq!((r.x, r.bottom(), r.w, r.h), (116.0, 334.0, 252.0, 56.0), "the pill sits in the view's bottom left, in CSS pixels");
        assert!(pill_fades(r, vec2(r.right() + 59.0, r.y - 59.0), k) && pill_fades(r, r.center(), k), "it fades over a player within 30 px of it");
        assert!(!pill_fades(r, vec2(r.right() + 61.0, r.center().y), k) && !pill_fades(r, vec2(r.center().x, r.y - 61.0), k), "and not further off");
        common::set_seen(Rect::new(0.0, 0.0, FIELD.x, FIELD.y), &[Rect::new(0.0, 0.0, 120.0, 90.0)]);
        assert!(!stats(&game).iter().any(|s| matches!(s, Stat::Trio(..))), "under the hub's controls on a phone on its side the status keeps its two lines: the numbers are drawn on the field's corner");
        common::set_seen(Rect::new(0.0, 0.0, FIELD.x, FIELD.y), &[]);
    }

    fn at_tick(mut game: BombFactory, tick: u32) -> BombFactory {
        (game.arena.tick, game.stepped, game.clock) = (tick, tick, f64::from(tick) / f64::from(TICKS_PER_SECOND));
        game
    }

    fn contrast(a: Color, b: Color) -> f32 {
        let light = |c: Color| {
            let linear = |v: f32| if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) };
            0.2126 * linear(c.r) + 0.7152 * linear(c.g) + 0.0722 * linear(c.b) + 0.05
        };
        light(a).max(light(b)) / light(a).min(light(b))
    }

    fn tile_of(game: &BombFactory, seat: usize) -> arena::Cell {
        (game.arena.seats[seat].x / TILE, game.arena.seats[seat].y / TILE)
    }

    fn play_out(game: &mut BombFactory, seed: u64) {
        let (mut me, mut numbers) = (Bot::new(NORMAL), Rng::new(!seed));
        game.rng = Rng::new(seed);
        while game.status == Status::Running {
            let plan = me.input(&game.arena, 0, numbers.next_u64() as u32);
            let (dx, dy) = match plan.dir {
                UP => (0, -1),
                DOWN => (0, 1),
                LEFT => (-1, 0),
                RIGHT => (1, 0),
                _ => (0, 0),
            };
            step(game, Input { dx, dy, action_pressed: plan.plant, ..Input::default() });
        }
    }

    fn pocket(arena: &Arena, seat: usize) -> Vec<Cell> {
        let mut found = vec![(arena.seats[seat].x / TILE, arena.seats[seat].y / TILE)];
        let mut next = 0;
        while let Some(&(col, row)) = found.get(next) {
            for to in [(col, row - 1), (col, row + 1), (col - 1, row), (col + 1, row)] {
                if arena.tile(to) == Tile::Floor && !found.contains(&to) {
                    found.push(to);
                }
            }
            next += 1;
        }
        found
    }

    #[test]
    fn the_round_steps_twenty_ticks_a_second_whatever_the_frame_rate() {
        for seconds in [1u32, 7, 12] {
            for fps in [30u32, 60, 144] {
                let mut game = game(1, 0);
                game.arena.players = 1;
                game.arena.seats[1].alive = false;
                for _ in 0..fps * seconds {
                    game.update(1.0 / fps as f32, &Input::default());
                }
                assert_eq!(game.arena.tick, seconds * TICKS_PER_SECOND, "{seconds} s at {fps} frames a second");
            }
        }
        let mut uneven = game(1, 0);
        uneven.arena.players = 1;
        uneven.arena.seats[1].alive = false;
        for frame in 0..900 {
            uneven.update([1.0 / 30.0, 1.0 / 144.0, 1.0 / 60.0][frame % 3], &Input::default());
        }
        let elapsed = 300.0 * (1.0 / 30.0 + 1.0 / 144.0 + 1.0 / 60.0);
        assert_eq!(uneven.arena.tick, (elapsed * TICKS_PER_SECOND as f64) as u32, "frames of three lengths in turn");
        uneven.update(0.0, &Input::default());
        assert_eq!(uneven.arena.tick, (elapsed * TICKS_PER_SECOND as f64) as u32, "a frame of no length steps nothing");
    }

    #[test]
    fn a_bot_gives_its_level_once_for_the_knockout_and_once_for_being_outlasted() {
        for (level, worth) in [(0, 50), (1, 100)] {
            let mut mine = game(1, level);
            let at = tile_of(&mine, 1);
            mine.arena.canisters.push(Canister { at, owner: 0, range: 0, due: 0 });
            step(&mut mine, Input::default());
            assert_eq!((mine.score, mine.status), (2 * worth + 25, Status::Won), "level {level}: my beam, and I still stand");

            let mut its_own = game(1, level);
            its_own.arena.canisters.push(Canister { at, owner: 1, range: 0, due: 0 });
            step(&mut its_own, Input::default());
            assert_eq!((its_own.score, its_own.status), (worth + 25, Status::Won), "level {level}: its own beam: outlasted only");

            let mut both = game(1, level);
            let me = tile_of(&both, 0);
            both.arena.canisters.push(Canister { at, owner: 0, range: 0, due: 0 });
            both.arena.canisters.push(Canister { at: me, owner: 1, range: 0, due: 0 });
            step(&mut both, Input::default());
            assert_eq!((both.score, both.status), (worth + 25, Status::Lost), "level {level}: out in the same tick: the knockout counts, outlasting does not");
        }
    }

    #[test]
    fn the_round_is_played_out_a_bounded_number_of_ticks_an_update_once_the_player_has_left() {
        let mut game = game(3, 1);
        game.rng = Rng::new(1);
        let me = tile_of(&game, 0);
        game.arena.canisters.push(Canister { at: me, owner: 1, range: 0, due: 0 });
        let (mut updates, mut most, mut leaving) = (0, 0, 0);
        while game.status == Status::Running {
            let before = game.arena.tick;
            step(&mut game, Input::default());
            let stepped = game.arena.tick - before;
            (updates, most, leaving) = (updates + 1, most.max(stepped), leaving + u32::from(stepped == 1));
            assert!(game.status == Status::Running || game.arena.over, "the run ends at the round's end, not before");
            assert!(updates <= leaving + ROUND_TICKS / PLAY_OUT_TICKS + 1, "the round is over within {updates} updates");
        }
        let seen = (LEAVE_SECONDS * TICKS_PER_SECOND as f32) as u32;
        assert!(leaving.abs_diff(seen) <= 1, "the round goes on at its own pace for {leaving} updates while the player's robot leaves, about {seen}");
        assert_eq!(most, 1 + PLAY_OUT_TICKS, "then an update steps its own tick and at most {PLAY_OUT_TICKS} more");
        assert!(updates > leaving + 1 && game.arena.tick > 2 * PLAY_OUT_TICKS, "seed 1 plays on for {} ticks: more than one update's worth", game.arena.tick);
        assert_eq!((game.score, game.status), (25, Status::Lost), "out first: taking part only, and the bots' places are settled");
        assert!(game.events.iter().any(|e| matches!(e, Event::End { ranks } if ranks[0] != 1)));
    }

    #[test]
    fn three_normal_bots_all_knocked_out_by_the_player_is_the_most_a_round_scores() {
        let mut game = game(3, 1);
        for seat in 1..=3 {
            let at = tile_of(&game, seat);
            game.arena.canisters.push(Canister { at, owner: 0, range: 0, due: 0 });
        }
        step(&mut game, Input::default());
        assert_eq!((game.score, game.status), (proto::BOMB_MAX_SCORE, Status::Won));
        assert_eq!(proto::BOMB_MAX_SCORE, 625);
    }

    #[test]
    fn the_shutdown_and_time_up_score_by_the_same_rule() {
        let mut dark = at_tick(game(2, 1), SHUTDOWN_TICK);
        dark.arena.seats[0].x = 6 * TILE + TILE / 2;
        dark.arena.seats[0].y = 4 * TILE + TILE / 2;
        dark.bots.clear();
        step(&mut dark, Input::default());
        assert!(dark.events.contains(&Event::Ko { seat: 1, by: NOBODY }) && dark.events.contains(&Event::Ko { seat: 2, by: NOBODY }));
        assert_eq!((dark.score, dark.status), (2 * 100 + 25, Status::Won), "two bots taken by the shutdown while I stand in the middle: outlasted, not knocked out by me");

        let mut late = at_tick(game(1, 1), ROUND_TICKS - 1);
        late.bots.clear();
        step(&mut late, Input::default());
        assert_eq!((late.score, late.status), (25, Status::Lost), "time up with the bot standing: taking part only, and no win");
    }

    #[test]
    fn a_lost_round_says_what_ended_it() {
        let caught = |owner: Option<u8>| {
            let mut game = at_tick(game(1, 1), if owner.is_some() { 0 } else { SHUTDOWN_TICK });
            game.bots.clear();
            let me = tile_of(&game, 0);
            game.arena.canisters.extend(owner.map(|owner| Canister { at: me, owner, range: 0, due: 0 }));
            step(&mut game, Input::default());
            let mut reason = String::new();
            game.end_reason(&mut reason);
            (game.status, reason)
        };
        assert_eq!(caught(Some(0)), (Status::Lost, tr(S::BombOwnCanister).to_string()));
        assert_eq!(caught(Some(1)), (Status::Lost, tr(S::BombBeamed).to_string()));
        assert_eq!(caught(None), (Status::Lost, tr(S::BombDarkFloor).to_string()), "on the outer ring when it is switched off");
        let mut late = at_tick(game(2, 1), ROUND_TICKS - 1);
        late.bots.clear();
        late.arena.seats[2].alive = false;
        step(&mut late, Input::default());
        let mut reason = String::new();
        late.end_reason(&mut reason);
        assert_eq!((late.status, reason), (Status::Lost, crate::i18n::filled(S::BombTimeUp, &[1, 2])), "time up with a rival still standing");
    }

    #[test]
    fn a_tide_knock_out_says_so_in_both_languages() {
        use crate::i18n::{set_lang, Lang};
        let mut game = at_tick(game(1, 1), SHUTDOWN_TICK);
        game.bots.clear();
        step(&mut game, Input::default());
        let mut said = Vec::new();
        for lang in [Lang::En, Lang::Vi] {
            set_lang(lang);
            let mut reason = String::new();
            game.end_reason(&mut reason);
            said.push((tr(S::BombOvertime), tr(S::BombShutdown), reason));
        }
        set_lang(Lang::En);
        assert_eq!(game.status, Status::Lost);
        assert_eq!(said, [
            ("Rising tide", "The tide comes in from the edge", "Swept away by the tide".to_string()),
            ("Triều lên", "Nước tràn dần từ ngoài vào", "Bị nước cuốn trôi".to_string()),
        ]);
    }

    #[test]
    fn name_tags_stack_down_turn_upward_at_the_bottom_and_stay_on_the_field() {
        let place = |spots: &[(f32, f32)]| {
            let mut placed: Vec<Rect> = Vec::new();
            for &(x, y) in spots {
                let r = place_tag(&placed, vec2(x, y), 50.0, 16.0);
                placed.push(r);
            }
            assert!(placed.iter().enumerate().all(|(i, a)| placed[..i].iter().all(|b| !a.overlaps(b)) && a.y >= 0.0 && a.bottom() <= FIELD.y));
            placed.iter().map(|r| (r.x, r.y)).collect::<Vec<_>>()
        };
        assert_eq!(place(&[(300.0, 200.0), (305.0, 200.0), (310.0, 200.0), (420.0, 200.0)]), [(275.0, 226.0), (280.0, 244.0), (285.0, 262.0), (395.0, 226.0)], "three on one spot stack down under it; one apart keeps its place");
        assert_eq!(place(&[(300.0, 510.0), (300.0, 510.0)]), [(275.0, 464.0), (275.0, 446.0)], "on the bottom row the tags go above and stack upward");
        assert_eq!(place(&[(300.0, 490.0), (300.0, 490.0)]), [(275.0, 516.0), (275.0, 444.0)], "the next slot down would leave the field: it goes above instead");
        assert_eq!(place(&[(10.0, 200.0), (FIELD.x - 5.0, 200.0)]), [(0.0, 226.0), (FIELD.x - 50.0, 226.0)], "a tag is kept inside the field's sides");
    }

    #[test]
    fn warning_stripes_stay_up_to_the_tick_before_a_blast() {
        let mut game = game(1, 1);
        game.bots.clear();
        let (at, left) = ((6, 4), (5, 4));
        game.arena.canisters.push(Canister { at, owner: 1, range: 1, due: 2 });
        let index = |c: Cell| (c.1 * COLS + c.0) as usize;
        while game.arena.tick < 2 {
            step(&mut game, Input::default());
            let due = game.arena.danger()[index(left)];
            assert!(game.warned(left, due), "tick {}: the canister goes off at tick 2", game.arena.tick);
        }
        assert_eq!((game.arena.canisters.len(), game.arena.danger()[index(left)]), (1, 2), "on tick 2 the canister is still there, and the tile's danger is the present tick");
        step(&mut game, Input::default());
        assert!(game.arena.is_hot(left) && !game.warned(left, game.arena.danger()[index(left)]), "then the beam burns there, drawn as a beam");
    }

    #[test]
    fn the_knockout_that_ends_a_round_still_plays_after_its_end() {
        let mut game = game(1, 1);
        let at = tile_of(&game, 1);
        game.arena.canisters.push(Canister { at, owner: 0, range: 0, due: 0 });
        step(&mut game, Input::default());
        assert_eq!(game.status, Status::Won);
        let (tick, out_at) = (game.arena.tick, game.left_at[1]);
        assert!(common::calm() || game.spots().any(|s| s.1 == 1), "the knocked-out robot is still on its way out");
        for _ in 0..12 {
            step(&mut game, Input::default());
        }
        assert_eq!(game.arena.tick, tick, "the round stays over");
        assert!(game.clock as f32 - out_at >= LEAVE_SECONDS && !game.spots().any(|s| s.1 == 1), "the hub keeps updating a finished round, and its last knockout plays to its end");
    }

    #[test]
    fn robots_on_one_spot_are_drawn_apart_and_the_arena_is_left_as_it_is() {
        let mut game = game(2, 1);
        let (x, y) = (game.arena.seats[0].x, game.arena.seats[0].y);
        for seat in 1..=2 {
            (game.arena.seats[seat].x, game.arena.seats[seat].y) = (x, y);
        }
        let before = game.arena.hash();
        let drawn: Vec<Vec2> = game.spots().map(|s| s.0).collect();
        assert_eq!(drawn.len(), 3);
        assert!(drawn.iter().enumerate().all(|(i, a)| drawn[..i].iter().all(|b| a.distance(*b) >= 8.0)), "{drawn:?}");
        assert_eq!(game.arena.hash(), before);
        let apart = self::game(2, 1);
        assert!(apart.spots().all(|(at, seat, _)| at == vec2(apart.arena.seats[usize::from(seat)].x as f32, apart.arena.seats[usize::from(seat)].y as f32)), "robots apart are drawn where they stand");
    }

    fn speeds() -> [u8; 4] {
        let animals = arena::ANIMALS.map(|animal| animal.speed);
        [animals.into_iter().min().unwrap(), arena::CRAB.speed, animals.into_iter().max().unwrap(), arena::MAX_SPEED]
    }

    #[test]
    fn an_animal_glides_between_ticks_and_the_round_steps_as_if_it_did_not() {
        let right = Input { dx: 1, ..Input::default() };
        let rates = [[1.0 / 60.0; 4], [1.0 / 90.0; 4], [1.0 / 24.0; 4], [0.012, 0.021, 0.017, 0.030]];
        for (frames, speed) in rates.into_iter().flat_map(|frames| speeds().map(|speed| (frames, speed))) {
            let (mut smooth, mut plain) = (game(1, 0), game(1, 0));
            let (tick, second) = (f32::from(speed), f32::from(speed) * TICKS_PER_SECOND as f32);
            for g in [&mut smooth, &mut plain] {
                (g.arena.seats[0].x, g.arena.seats[0].y, g.arena.seats[0].speed) = (TILE / 2, 4 * TILE + TILE / 2, speed);
                g.arena.tiles = [Tile::Floor; arena::CELLS];
                g.rng = Rng::new(1);
            }
            let mut steps = Vec::new();
            let mut seconds = 0.0;
            for dt in frames.into_iter().cycle() {
                let before = smooth.stands(0);
                smooth.update(dt, &right);
                seconds += dt;
                if seconds > 0.2 {
                    steps.push((smooth.stands(0).x - before.x) / dt);
                    let behind = smooth.arena.seats[0].x as f32 - smooth.stands(0).x;
                    assert!((-tick - 0.01..=0.01).contains(&behind), "{frames:?}: {behind} units behind, a tick is {tick}: it is drawn on its way to the next one");
                }
                if seconds > 1.5 {
                    break;
                }
            }
            while plain.arena.tick < smooth.arena.tick {
                step(&mut plain, right);
            }
            assert_eq!(smooth.arena.hash(), plain.arena.hash(), "{frames:?}, speed {speed}: the drawing leaves the round alone");
            let (least, most) = steps.iter().fold((f32::MAX, 0.0f32), |(a, b), s| (a.min(*s), b.max(*s)));
            assert!(least > second * 0.98 && most < second * 1.02, "{frames:?}: {second} units a second, drawn at {least:.0} to {most:.0}");
        }
    }

    #[test]
    fn a_press_moves_the_animal_on_the_frame_that_reads_it_and_a_release_never_draws_it_back() {
        for ((frame, fps), speed) in (0..12).flat_map(|frame| [30.0f32, 60.0, 144.0].map(|fps| (frame, fps))).flat_map(|at| speeds().map(|speed| (at, speed))) {
            let mut g = in_corridor(2);
            g.arena.seats[0].speed = speed;
            let go = |g: &mut BombFactory, input: Input| {
                g.update(1.0 / fps, &input);
                g.stands(0).x
            };
            for _ in 0..frame {
                go(&mut g, Input::default());
            }
            let from = g.stands(0).x;
            let mut last = go(&mut g, thumb(1, 0));
            assert!(last > from + 0.5, "{fps} frames a second, speed {speed}, pressed on frame {frame}: drawn at {last}, from {from}");
            for i in 0..fps as u32 {
                let x = go(&mut g, if i < fps as u32 / 8 { thumb(1, 0) } else { Input::default() });
                assert!(x > last - 0.05, "{fps} frames a second, speed {speed}, pressed on frame {frame}: from {last} back to {x}");
                last = x;
            }
            assert!((last - g.arena.seats[0].x as f32).abs() < 0.05, "it stops where the round has it: {last}");
        }
    }

    #[test]
    fn the_lane_of_a_turn_is_chosen_at_the_tick_whatever_the_frame_rate() {
        for (fps, speed) in [20.0f32, 30.0, 60.0, 144.0].into_iter().flat_map(|fps| speeds().map(|speed| (fps, speed))) {
            let mut g = in_corridor(4);
            g.arena.tiles[(3 * COLS + 3) as usize] = Tile::Floor;
            g.arena.seats[0].y += 5;
            g.arena.seats[0].speed = speed;
            if fps > TICKS_PER_SECOND as f32 {
                g.update(1.0 / fps, &thumb(1, 0));
            }
            let mut lanes = Vec::new();
            for _ in 0..fps as u32 {
                g.update(1.0 / fps, &thumb(0, -1));
                lanes.extend(g.lane.map(|lane| lane.to));
            }
            lanes.dedup();
            assert_eq!((lanes, g.arena.seats[0].x / TILE), (vec![3], 3), "{fps} frames a second, speed {speed}: the nearest opening, not the one two lanes on the way walked before");
        }
    }

    #[test]
    fn a_balloon_is_drawn_on_the_frame_of_its_press_and_stays_where_it_was_drawn() {
        for frame in 0..6 {
            let mut g = in_corridor(2);
            for _ in 0..frame {
                g.update(1.0 / 60.0, &thumb(1, 0));
            }
            let laid = |g: &BombFactory| g.arena.canisters.iter().chain(&g.planting()).map(|c| c.at).collect::<Vec<_>>();
            g.update(1.0 / 60.0, &Input { action_pressed: true, ..thumb(1, 0) });
            let at = laid(&g);
            assert_eq!(at.len(), 1, "pressed on frame {frame}");
            for _ in 0..4 {
                g.update(1.0 / 60.0, &thumb(1, 0));
                assert_eq!(laid(&g), at, "pressed on frame {frame}");
            }
            assert_eq!(g.arena.canisters.len(), 1);
        }
    }

    #[test]
    fn a_round_keeps_time_on_a_page_that_draws_ten_frames_a_second() {
        let mut g = in_corridor(2);
        common::set_real_dt(0.1);
        for _ in 0..30 {
            g.update(1.0 / 30.0, &Input::default());
        }
        common::set_real_dt(0.0);
        assert_eq!(g.arena.tick, 60, "3 s");
    }

    #[test]
    fn the_view_stops_following_once_the_arena_is_over() {
        let mut g = in_corridor(2);
        assert!(g.focus().is_some());
        g.arena.over = true;
        assert_eq!(g.focus(), None);
    }

    #[test]
    fn whenever_ticks_come_an_animal_is_drawn_at_most_one_tick_behind_and_a_jump_is_taken_at_once() {
        let mut game = game(1, 0);
        let walk = |game: &mut BombFactory, units: i32| {
            let before = game.arena.seats;
            game.arena.seats[0].x += units;
            game.lag_behind(&before, 0.0);
            game.arena.seats[0].x as f32 - game.stands(0).x
        };
        for wait in [0.05, 0.03, 0.07, 0.0, 0.0, 0.05] {
            let behind = walk(&mut game, 12);
            assert!((behind - 12.0).abs() < 0.01, "{behind} units behind");
            game.catch_up(wait);
        }
        walk(&mut game, 12);
        game.catch_up(0.02);
        assert_eq!(walk(&mut game, 0), 0.0, "one that stops is drawn in its place");
        assert_eq!(walk(&mut game, TILE + 1), 0.0, "no slide over more than a tile");
        walk(&mut game, 12);
        game.prepare();
        assert_eq!(game.lag, [Vec2::ZERO; SEATS], "a new round starts in its place");
    }

    #[test]
    fn a_balloon_out_of_view_is_a_threat_near_it_or_where_its_splash_comes_into_it() {
        let seen = Rect::new(250.0, 120.0, 500.0, 300.0);
        let cases = [((5, 0), 1, true), ((5, 8), 2, true), ((0, 4), 3, false), ((0, 4), 4, true), ((1, 0), 7, false)];
        let tall = Rect::new(250.0, 490.0, 500.0, 50.0);
        for (at, range, want) in cases {
            assert_eq!(threatens(seen, center(at), range), want, "{at:?} reaching {range}");
        }
        assert!(!threatens(tall, center((5, 2)), 5) && threatens(tall, center((5, 2)), 6), "six rows away it takes a splash of six");
    }

    #[test]
    fn on_small_tiles_the_status_panel_lists_the_rivals_and_who_is_out() {
        let mut game = game(3, 1);
        game.arena.seats[2].alive = false;
        let stats = |game: &BombFactory| {
            let mut out = Vec::new();
            game.hud_stats(&mut out);
            out
        };
        assert_eq!(stats(&game)[1], Stat::Count(S::BombRivals, 2), "on larger tiles: the count");
        game.small.set(true);
        assert_eq!(stats(&game)[1], Stat::Robots { name: S::BombRivals, count: 3, out: 1 << 2, animals: [0, 1, 2, 3] }, "on small tiles: each rival, the Turtle knocked out");
        let mut line = String::new();
        stats(&game)[1].write(&mut line);
        assert_eq!(line, format!("{} 2", tr(S::BombRivals)), "as a line of the HUD bar, the count standing");
    }

    #[test]
    fn a_tap_on_the_chooser_that_slides_under_the_stick_is_only_a_tap() {
        let mut game = BombFactory::new();
        tap(&mut game, 3);
        let at = game.setup_rects()[1].center();
        game.update(0.02, &Input { pointer: at, pointer_pressed: true, pointer_down: true, ..Input::default() });
        game.update(0.02, &Input { pointer: at + vec2(0.0, 14.0), pointer_down: true, dy: 1, ..Input::default() });
        game.update(0.02, &Input { pointer: at + vec2(0.0, 14.0), ..Input::default() });
        assert_eq!((game.rivals, game.level), (2, 0), "two rivals, still Easy: the stick under the finger did not pick Normal");
        game.update(0.02, &Input { dy: 1, ..Input::default() });
        assert_eq!(game.level, 1, "the keys still choose");
    }

    #[test]
    fn a_round_starts_from_the_chooser_after_a_three_second_countdown() {
        let mut game = BombFactory::new();
        assert_eq!((game.phase, game.status), (Phase::Choose, Status::Running));
        tap(&mut game, 0);
        tap(&mut game, 3);
        assert_eq!((game.rivals, game.level, game.arena.players), (1, 0, 2), "one Easy rival, tapped");
        for _ in 0..3 {
            game.update(0.02, &Input { dx: 1, ..Input::default() });
        }
        game.update(0.02, &Input::default());
        game.update(0.02, &Input { dy: 1, ..Input::default() });
        assert_eq!((game.rivals, game.level, game.arena.players), (2, 1, 3), "a held key steps once; down picks Normal");
        let mut targets = Vec::new();
        game.targets(&mut targets);
        assert_eq!(targets.iter().map(|t| t.0).collect::<Vec<_>>(), SETUP);
        assert!(targets.iter().all(|(_, r)| r.w >= 48.0 && r.h >= 48.0 && Rect::new(0.0, 0.0, FIELD.x, FIELD.y).contains(r.point()) && r.right() <= FIELD.x && r.bottom() <= FIELD.y));
        assert!(targets.iter().enumerate().all(|(i, a)| targets[..i].iter().all(|b| !a.1.overlaps(&Rect::new(b.1.x - 7.5, b.1.y - 7.5, b.1.w + 15.0, b.1.h + 15.0)))), "48 px or more, 8 px apart");
        game.portrait = true;
        assert_eq!(game.action_label(), tr(S::TlStart), "the pad's button starts the round from the chooser");
        for rounds in [0, 1] {
            game.rounds = rounds;
            for px in [1.0, 1.6, 1.9, 2.1, 2.6] {
                game.px.set(px);
                let (u, rects) = (game.setup_unit(), game.setup_rects());
                let (top, bottom) = (rects[0].y - 12.0 * u, rects[6].bottom() + game.setup_extra() * u + 12.0 * u);
                assert!(top >= -0.01 && bottom <= FIELD.y + 0.01, "{px} units a CSS px, {rounds} rounds: the chooser with the hint or the session fits the field ({top} to {bottom})");
                assert!(rects.iter().all(|r| r.w / px >= 48.0 && r.h / px >= 48.0) && 9.0 * u / px >= 8.0 || px > 1.95, "{px} units a CSS px, {rounds} rounds: 48 px buttons, 8 px apart");
                assert!(rects.iter().all(|r| r.h / px >= 44.0) || px > 2.15, "{px} units a CSS px, {rounds} rounds: 44 px buttons on a field 250 px tall");
            }
        }
        assert_eq!(game.setup_extra(), 44.0, "after a round the session board takes the hint's place");
        tap(&mut game, 7);
        assert_eq!(game.phase, Phase::Count);
        for _ in 0..59 {
            game.update(0.05, &Input { dx: 1, action_pressed: true, ..Input::default() });
        }
        assert_eq!((game.phase, game.arena.tick, game.arena.canisters.len()), (Phase::Count, 0, 0), "nothing moves in the countdown");
        for _ in 0..3 {
            game.update(0.05, &Input::default());
        }
        assert_eq!((game.phase, game.arena.tick), (Phase::Play, 2), "then the round runs at twenty ticks a second from the countdown's end");
        assert_eq!(game.action_label(), tr(S::BombCanister));
    }

    #[test]
    fn the_map_chip_steps_both_ways_through_every_map_and_random_and_the_pick_lasts_the_session() {
        let mut game = BombFactory::new();
        assert_eq!((game.pick, game.map, game.arena.tiles), (0, 0, Arena::new(&ASSEMBLY_HALL, game.arena.players).tiles), "the Assembly Hall first");
        for want in 1..=RANDOM {
            tap(&mut game, 6);
            assert_eq!(game.pick, want);
            if want < RANDOM {
                assert_eq!((game.map, game.arena.tiles), (want, Arena::new(&MAPS[usize::from(want)], game.arena.players).tiles), "the beach behind the chooser is the one picked");
            }
        }
        tap(&mut game, 5);
        tap(&mut game, 6);
        assert_eq!(game.pick, RANDOM, "the left half steps back, the right half on");
        let drawn: std::collections::BTreeSet<u8> = (0..80)
            .map(|_| {
                game.prepare();
                game.map
            })
            .collect();
        assert_eq!(drawn.len(), MAPS.len(), "Random draws every map");
        tap(&mut game, 7);
        assert_eq!((game.phase, game.arena.tiles), (Phase::Count, Arena::new(&MAPS[usize::from(game.map)], game.arena.players).tiles), "the round is on the map drawn");
        game.reset();
        assert_eq!((game.pick, game.phase), (RANDOM, Phase::Choose), "the pick lasts the session");
        tap(&mut game, 6);
        assert_eq!((game.pick, game.map), (0, 0), "and comes round to the first map");
        tap(&mut game, 5);
        assert_eq!(game.pick, RANDOM, "and back to Random");
        assert_eq!(MAP_NAMES.len(), MAPS.len() + 1, "a name for each map and for Random");
    }

    #[test]
    fn every_beach_s_name_fits_its_chip_at_12_px_in_both_languages() {
        use crate::common::tests::font_width;
        use crate::i18n::{set_lang, Lang};
        let game = BombFactory::new();
        let mut long = Vec::new();
        for lang in [Lang::En, Lang::Vi] {
            set_lang(lang);
            for px in [1.0, 1.6] {
                game.px.set(px);
                let u = game.setup_unit();
                let (_, room) = BombFactory::map_parts(game.setup_rects()[5], u);
                long.extend(MAP_NAMES.iter().map(|&s| tr(s)).filter(|name| font_width(name, 12.0 * u) > room.w + 0.5).map(|name| format!("{lang:?} at {px}: {name}")));
            }
        }
        set_lang(Lang::En);
        assert!(long.is_empty(), "{long:?}");
    }

    #[test]
    fn every_name_on_the_session_board_stops_before_the_next_robot() {
        use crate::common::tests::font_width;
        for rivals in 1..=proto::BOMB_BOTS as u8 {
            let mut game = game(rivals, 1);
            game.rounds = 1;
            for px in [1.0, 1.6, 2.3] {
                game.px.set(px);
                let (u, start) = (game.setup_unit(), game.setup_rects()[6]);
                let spots: Vec<_> = game.board(start, 0.0, u).collect();
                for (i, &(seat, c, room)) in spots.iter().enumerate() {
                    let next = spots.get(i + 1).map_or(start.right() + 12.0 * u, |n| n.1.x - 24.0 * BOARD * u);
                    assert!(c.x + (24.0 * BOARD + 4.0) * u + room <= next, "{rivals} rivals at {px}: seat {seat}'s lines run into what comes next");
                    let name = game.name_of(seat);
                    assert!(font_width(name, ui::size::LABEL * u) <= room + 0.5, "{rivals} rivals at {px}: {name} is cut to {room}");
                }
            }
        }
    }

    #[test]
    fn a_blocked_newest_direction_falls_back_to_the_one_still_held() {
        let mut game = game(1, 0);
        game.bots.clear();
        let hold = |dx, dy| Input { dx, dy, ..Input::default() };
        step(&mut game, hold(1, 0));
        let x = game.arena.seats[0].x;
        step(&mut game, hold(1, -1));
        assert_eq!((game.dir, game.heading()), (UP, RIGHT), "up, the newest, is the floor's edge: right, still held, steers");
        assert!(game.arena.seats[0].x > x, "and the robot goes on moving");
        step(&mut game, hold(0, -1));
        assert_eq!(game.heading(), UP, "up alone stays up, blocked or not");
    }

    #[test]
    fn every_choice_of_rivals_and_level_scores_within_the_servers_limit() {
        for rivals in 1..=proto::BOMB_BOTS as u8 {
            for level in 0..LEVELS.len() {
                let mut game = game(rivals, level);
                for seat in 1..=usize::from(rivals) {
                    let at = tile_of(&game, seat);
                    game.arena.canisters.push(Canister { at, owner: 0, range: 0, due: 0 });
                }
                step(&mut game, Input::default());
                let most = proto::BOMB_TAKE_PART + 2 * u32::from(rivals) * proto::BOMB_BOT_SCORE[level];
                assert_eq!((game.score, game.status), (most, Status::Won), "{rivals} rivals at level {level}: every rival knocked out by the player");
                assert!(most <= proto::BOMB_MAX_SCORE, "{rivals} rivals at level {level}: {most} over the server's {}", proto::BOMB_MAX_SCORE);
            }
        }
        assert_eq!(proto::BOMB_TAKE_PART + 2 * proto::BOMB_BOTS * proto::BOMB_BOT_SCORE[1], proto::BOMB_MAX_SCORE, "three Normal rivals reach the server's most");
    }

    #[test]
    fn a_round_puts_the_places_on_the_results_and_its_winners_on_the_session_board() {
        let mut game = game(2, 1);
        game.rng = Rng::new(1);
        let me = tile_of(&game, 0);
        game.arena.canisters.push(Canister { at: me, owner: 1, range: 0, due: 0 });
        while game.status == Status::Running {
            step(&mut game, Input::default());
        }
        let first = game.ranks[1..3].iter().position(|&r| r == 1).map(|i| i + 1);
        assert_eq!((game.ranks[0], game.end_word(), game.rounds), (3, S::BombThird, 1), "out first of three: 3rd place");
        assert!(first.is_some_and(|s| game.wins[s] == 1) && game.wins[0] == 0, "the round's winner gets a win on the board: {:?}", game.wins);
        game.reset();
        assert_eq!((game.phase, game.rounds, game.wins.iter().sum::<u32>()), (Phase::Choose, 1, 1), "a new round starts from the chooser, the session kept");
        game.begin();
        let at = tile_of(&game, 1);
        game.arena.canisters.push(Canister { at, owner: 0, range: 0, due: 0 });
        let at = tile_of(&game, 2);
        game.arena.canisters.push(Canister { at, owner: 0, range: 0, due: 0 });
        step(&mut game, Input::default());
        assert_eq!((game.status, game.end_word(), game.rounds, game.wins[0]), (Status::Won, S::Won, 2, 1));
    }

    #[test]
    fn a_round_a_bot_plays_is_never_ranked() {
        let mut game = game(1, 1);
        assert!(game.listed() && game.ranked(), "a round the player plays takes a ticket and reports its run");
        game.auto = Some(Bot::new(NORMAL));
        assert!(!game.ranked(), "no ticket and no run, listed or not");
    }

    #[test]
    fn the_slowest_play_out_update_is_timed() {
        let mut most = std::time::Duration::ZERO;
        for seed in 0..6u64 {
            let mut game = game(3, 1);
            game.rng = Rng::new(seed);
            let me = tile_of(&game, 0);
            game.arena.canisters.push(Canister { at: me, owner: 1, range: 0, due: 0 });
            while game.status == Status::Running {
                let start = std::time::Instant::now();
                step(&mut game, Input::default());
                most = most.max(start.elapsed());
            }
        }
        println!("the slowest update of six play-outs ({PLAY_OUT_TICKS} ticks, three Normal bots): {:.2} ms", most.as_secs_f64() * 1000.0);
    }

    #[test]
    fn a_canister_counts_down_from_the_fuse_it_was_planted_with() {
        for (start, fuse) in [(OVERTIME_TICK - 2, FUSE_TICKS), (OVERTIME_TICK + 5, OVERTIME_FUSE_TICKS)] {
            let mut game = at_tick(game(1, 1), start);
            game.bots.clear();
            step(&mut game, Input { action_pressed: true, ..Input::default() });
            assert_eq!(game.fuses, [(tile_of(&game, 0), fuse - 1)], "planted at tick {start}: the ticks it has left, kept beside the arena");
            let mut lefts = Vec::new();
            for _ in 0..6 {
                lefts.push(game.fuse_left(&game.arena.canisters[0]));
                step(&mut game, Input::default());
            }
            assert!(lefts[0] == 1.0 && lefts.windows(2).all(|w| w[1] < w[0]), "planted at tick {start}: full, then lower every tick: {lefts:?}");
        }
    }

    #[test]
    fn an_animal_faces_where_it_last_went_sideways_and_bounces_only_between_tiles() {
        let mut arena = Arena::new(&ASSEMBLY_HALL, 4);
        let mut flipped = turned([false; SEATS], &arena.seats);
        assert_eq!(flipped, [false; SEATS], "facing down at the start: as drawn");
        assert!(!walking(&arena.seats[0]), "standing on its tile");
        arena.seats[0].facing = LEFT;
        arena.seats[1].facing = RIGHT;
        flipped = turned(flipped, &arena.seats);
        assert_eq!(flipped[..2], [true, false]);
        arena.seats[0].facing = UP;
        arena.seats[0].x += 5;
        flipped = turned(flipped, &arena.seats);
        assert!(flipped[0] && walking(&arena.seats[0]), "going up keeps the last sideways turn; between two tiles it walks");
        assert_eq!((seat_name(1), seat_name(3)), ("Whale", "Duck"));
        crate::i18n::set_lang(crate::i18n::Lang::Vi);
        let vi = (seat_name(0), seat_name(2));
        crate::i18n::set_lang(crate::i18n::Lang::En);
        assert_eq!(vi, ("Cua", "Rùa"));
    }

    #[test]
    fn shapes_stand_out_from_the_floor_at_three_to_one_and_text_at_four_and_a_half() {
        let lightest = (0..ROWS).flat_map(|row| (0..COLS).map(move |col| ground((col, row)))).fold(PAL.s1, |a, b| if contrast(b, DARK) > contrast(a, DARK) { b } else { a });
        assert_eq!(lightest, FLOOR, "the middle of the floor is its lightest part, so pairs are measured there");
        let inner = (3, 4);
        let warned = arena::shutdown_tick(inner) - 10;
        let mut pairs = vec![
            ("a crate on the floor", TAPE, FLOOR, 3.0),
            ("a pillar on the floor", STEEL, FLOOR, 3.0),
            ("a pillar on a tile that is closing", STEEL, under(inner, Tile::Pillar, warned, true), 3.0),
            ("a chip or a canister on the floor", PAL.face, FLOOR, 3.0),
            ("a chip's icon on the chip", PAL.black, PAL.face, 3.0),
            ("a warning stripe on the floor", TAPE, FLOOR, 3.0),
            ("a warning stripe on a tile that is closing", TAPE, under(inner, Tile::Floor, warned, true), 3.0),
            ("a crate on a tile that is closing", TAPE, under(inner, Tile::Crate, warned, true), 3.0),
            ("a name on its tag", PAL.text_hi, DARK, 4.5),
            ("a rival's name in the status panel", PAL.text_hi, PAL.s1, 4.5),
            ("a knocked-out rival's name, struck through", PAL.text_low, PAL.s1, 4.5),
            ("the player's chevron on the floor", theme::ACCENT, FLOOR, 3.0),
            ("a place in the standings over the results, white under the strip", PAL.text_hi, mix(WHITE, DARK, STRIP), 4.5),
            ("a name in the standings over the results, white under the strip", PAL.text_mid, mix(WHITE, DARK, STRIP), 4.5),
        ];
        const SAND: Color = art::hex(0xfdd46b);
        let cell = mix(SAND, Color { a: 1.0, ..beach::CHECKER }, beach::CHECKER.a);
        pairs.push(("a dark rim (pad, shadow, ring) on a checker cell of the sand", DARK, cell, 3.0));
        pairs.push(("the tide's shoreline on the sand", beach::SHORE, SAND, 3.0));
        pairs.push(("the tide's shoreline on a checker cell of the sand", beach::SHORE, cell, 3.0));
        pairs.push(("foam on the sea", mix(beach::SHALLOW, WHITE, 0.9), beach::SHALLOW, 3.0));
        for (on_sand, what) in beach::ON_SAND.into_iter().zip(["the crab's colour on the sand", "the whale's colour on the sand", "the turtle's colour on the sand", "the duck's colour on the sand"]) {
            pairs.push((what, on_sand, SAND, 3.0));
            pairs.push((what, on_sand, cell, 3.0));
        }
        let fixed = pairs.len();
        for seat in 0..SEATS {
            let name = if seat == 0 { "the player" } else { seat_name(seat as u8) };
            let hue = hue(seat as u8);
            pairs.push((name, hue, FLOOR, 3.0));
            pairs.push((name, hue, PAL.s1, 3.0));
            pairs.push((name, tint(hue, 0.6), FLOOR, 3.0));
            pairs.push((name, hue, DARK, 3.0));
        }
        for (i, (what, a, b, least)) in pairs.iter().enumerate() {
            let what = match (i.checked_sub(fixed).map(|k| k % 4), *what) {
                (Some(0), robot) => format!("{robot}'s ring on the floor"),
                (Some(1), robot) => format!("{robot}'s ring around its dark disc"),
                (Some(2), robot) => format!("{robot}'s beam core on the floor"),
                (Some(_), robot) => format!("{robot}'s gauge in its canister's slot"),
                (None, what) => what.to_string(),
            };
            println!("{what}: {:.2}:1 (at least {least}:1)", contrast(*a, *b));
            assert!(contrast(*a, *b) >= *least, "{what}: {:.2}:1, under {least}:1", contrast(*a, *b));
        }
        println!("the sea beside the sand: {:.2}:1 (a shoreline and foam between them)", contrast(beach::SHALLOW, SAND));
        println!("a blast's water on the sea: {:.2}:1 (blue on teal)", contrast(beach::WATER, beach::SHALLOW));
    }

    #[test]
    fn in_a_test_runs_auto_round_a_bot_plays_the_players_seat_the_round_repeats_and_scores_nothing() {
        let play = |auto: bool| {
            let mut game = game(3, 1);
            (game.auto, game.rng) = (auto.then(|| Bot::new(NORMAL)), Rng::new(7));
            while game.status == Status::Running {
                step(&mut game, Input::default());
                assert!(!auto || game.score == 0, "nothing is scored while a bot plays the player's seat");
            }
            (game.arena.hash(), game.arena.seats[0].kos, game.status, game.score)
        };
        let (_, knockouts, status, score) = play(true);
        assert_eq!(play(true), play(true));
        assert_eq!((knockouts, status, score), (0, Status::Lost, 0), "round 7: the bot, a Crab, loses it to the Whale and the Turtle, and a round a bot played scores nothing");
        assert_eq!(play(false).1, 0, "left alone the player's robot plants nothing");
    }

    #[test]
    fn a_whole_round_scores_what_the_rule_says_for_fixed_seeds() {
        for (seed, rivals, level) in [(1u64, 3u8, 1usize), (2, 2, 0), (3, 1, 1), (4, 3, 0)] {
            let mut game = game(rivals, level);
            play_out(&mut game, seed);
            let me = game.arena.seats[0];
            let outlasted = game.arena.seats[1..=usize::from(rivals)].iter().filter(|p| !p.alive && (me.alive || p.out < me.out)).count() as u32;
            let worth = proto::BOMB_BOT_SCORE[level];
            let setup = format!("seed {seed}, {rivals} rivals, level {level}");
            assert_eq!(game.score, 25 + worth * (u32::from(me.kos) + outlasted), "{setup}: {} knockouts, {outlasted} outlasted", me.kos);
            assert!(game.score <= 25 + 2 * worth * u32::from(rivals) && game.arena.tick <= ROUND_TICKS, "{setup}");
            let before = (game.score, game.arena.tick, game.arena.hash());
            step(&mut game, Input { action_pressed: true, ..Input::default() });
            assert_eq!((game.score, game.arena.tick, game.arena.hash()), before, "{setup}: a finished round stays as it is");
            let mut again = self::game(rivals, level);
            play_out(&mut again, seed);
            assert_eq!((again.score, again.arena.tick, again.arena.hash()), before, "{setup}: the same seed plays the same round again");
        }
    }

    #[test]
    fn the_keys_steer_seat_one_and_a_newly_pressed_direction_takes_over() {
        let mut game = game(1, 0);
        game.bots.clear();
        let hold = |dx, dy| Input { dx, dy, ..Input::default() };
        step(&mut game, hold(1, 0));
        assert_eq!((game.dir, game.arena.seats[0].x), (RIGHT, 6 * TILE + TILE / 2 + 12));
        step(&mut game, hold(1, 1));
        assert_eq!(game.dir, DOWN, "down pressed while right is held");
        step(&mut game, hold(1, 1));
        assert_eq!(game.dir, DOWN, "and kept while both are held");
        step(&mut game, hold(-1, 1));
        assert_eq!(game.dir, LEFT);
        step(&mut game, hold(0, 0));
        assert_eq!(game.dir, 0);
        game.update(0.01, &Input { action_pressed: true, ..Input::default() });
        assert!(game.arena.canisters.is_empty() && game.plant, "a press between two ticks is kept for the next one");
        step(&mut game, Input::default());
        assert_eq!(game.arena.canisters.len(), 1);
    }

    #[test]
    fn every_start_pocket_on_every_map_is_closed_and_no_first_canister_in_one_reaches_another() {
        for map in &MAPS {
            start_pockets(&Arena::new(map, SEATS as u8));
        }
    }

    fn start_pockets(arena: &Arena) {
        let start = arena.seats[0];
        assert!(arena.seats.iter().all(|p| (p.stock, p.range, p.speed) == (start.stock, start.range, start.speed)), "every seat starts alike");
        assert_eq!(start.stock, 1, "one canister each at the start");
        let longest = arena::ANIMALS.map(|animal| animal.range).into_iter().max().unwrap();
        assert!(longest >= start.range, "the longest first blast any animal has");
        let pockets: Vec<Vec<Cell>> = (0..SEATS).map(|seat| pocket(arena, seat)).collect();
        for (seat, own) in pockets.iter().enumerate() {
            assert!(own.len() < 20, "seat {seat}'s start pocket is not closed: the floor it can walk has {} tiles", own.len());
            for (other, theirs) in pockets.iter().enumerate().filter(|(other, _)| *other != seat) {
                assert!(own.iter().all(|tile| !theirs.contains(tile)), "seats {seat} and {other} start in one pocket");
                for (reach, margin) in [(start.range, 1), (longest, 0)] {
                    for &(col, row) in own {
                        for (dx, dy) in [(0, -1), (0, 1), (-1, 0), (1, 0)] {
                            let arm = (1..=i32::from(reach)).map(|n| (col + dx * n, row + dy * n));
                            for at in arm.take_while(|at| arena.tile(*at) != Tile::Pillar) {
                                let near = theirs.iter().any(|t| (t.0 - at.0).abs() + (t.1 - at.1).abs() <= margin);
                                assert!(!near, "a canister of range {reach} of seat {seat} on ({col}, {row}) reaches {at:?}, within {margin} of seat {other}'s pocket, crates broken or not: the Crab's blast, the one the maps were laid out for, must stay a tile clear of a pocket, and the longest any animal starts with out of it");
                            }
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn a_robot_that_stands_on_its_own_canister_is_out_at_tick_48() {
        let mut own = game(1, 1);
        own.bots.clear();
        let (me, range) = (tile_of(&own, 0), own.arena.seats[0].range);
        own.arena.canisters.push(Canister { at: me, owner: 0, range, due: FUSE_TICKS });
        while own.status == Status::Running {
            step(&mut own, Input::default());
        }
        assert_eq!((own.arena.seats[0].out, own.arena.seats[1].alive), (FUSE_TICKS, true), "the constants allow it: only how the bots play keeps them from it");
        const { assert!(FUSE_TICKS < proto::BOMB_MIN_WIN_SECONDS * TICKS_PER_SECOND, "the server's shortest win is a judgment, not a floor of the simulation") };
    }

    #[test]
    fn the_shipped_bots_lose_no_robot_and_no_round_as_early_as_the_servers_limit() {
        let limit = proto::BOMB_MIN_WIN_SECONDS * TICKS_PER_SECOND;
        let (mut first_out, mut first_win, mut wins, mut rounds) = ((u32::MAX, 0, 0, 0, 0), (u32::MAX, 0, 0, 0, 0), 0, 0);
        for (m, map) in MAPS.iter().enumerate() {
            for rivals in 1..=proto::BOMB_BOTS as u8 {
                for level in 0..LEVELS.len() {
                    for seed in 0..if m == 0 { 10 } else { 4 } {
                        let mut numbers = Rng::new(seed);
                        let mut arena = Arena::new(map, 1 + rivals);
                        let mut bots = vec![Bot::new(NORMAL)];
                        bots.resize(1 + usize::from(rivals), Bot::new(LEVELS[level]));
                        let mut events = Vec::new();
                        while !arena.over {
                            let random = numbers.next_u64() as u32;
                            let mut inputs = [arena::Input::default(); SEATS];
                            for ((bot, input), seat) in bots.iter_mut().zip(&mut inputs).zip(0u8..) {
                                *input = bot.input(&arena, seat, random);
                            }
                            arena.step(&inputs, random, &mut events);
                        }
                        rounds += 1;
                        let setup = (m, rivals, level, seed);
                        let out = arena.seats[1..=usize::from(rivals)].iter().filter(|p| !p.alive).map(|p| p.out).min();
                        first_out = first_out.min((out.unwrap_or(u32::MAX), setup.0, setup.1, setup.2, setup.3));
                        let won = matches!(events.last(), Some(Event::End { ranks }) if ranks[0] == 1 && ranks[1..].iter().all(|r| *r != 1));
                        if won {
                            (first_win, wins) = (first_win.min((arena.tick, setup.0, setup.1, setup.2, setup.3)), wins + 1);
                        }
                    }
                }
            }
        }
        println!("{rounds} rounds with the shipped bots on every map: the earliest bot out at tick {}, the earliest of {wins} wins at tick {} (tick, map, rivals, level, seed: {first_out:?} and {first_win:?})", first_out.0, first_win.0);
        assert!(wins >= 5, "{wins} wins in {rounds} rounds: too few to say when the earliest comes");
        assert!(first_out.0 > limit && first_win.0 > limit, "a bot out at {first_out:?}, a win at {first_win:?} (tick, map, rivals, level, seed): not after the server's {limit} ticks");
    }

    #[test]
    fn a_turn_slid_to_on_the_pad_before_its_corner_goes_on_and_takes_it() {
        speeds().into_iter().for_each(turn_slid_to);
    }

    fn turn_slid_to(speed: u8) {
        let mut game = game(1, 0);
        game.bots.clear();
        game.arena.seats[0].speed = speed;
        for (i, t) in game.arena.tiles.iter_mut().enumerate() {
            *t = if i as i32 / COLS == 3 && i as i32 % COLS != 6 { Tile::Pillar } else { Tile::Floor };
        }
        (game.arena.seats[0].x, game.arena.seats[0].y) = (TILE / 2, 4 * TILE + TILE / 2);
        (game.arena.seats[1].x, game.arena.seats[1].y) = (12 * TILE + TILE / 2, 8 * TILE + TILE / 2);
        let hold = |dx, dy| Input { dx, dy, ..Input::default() };
        step(&mut game, hold(1, 0));
        step(&mut game, hold(0, -1));
        assert_eq!((game.dir, game.held()), (UP, RIGHT), "up, five tiles early, is blocked: the robot goes on right");
        step(&mut game, Input::default());
        step(&mut game, hold(0, -1));
        assert_eq!(game.held(), 0, "a thumb lifted and put down again is up alone");
        let x = game.arena.seats[0].x;
        step(&mut game, hold(0, -1));
        assert_eq!(game.arena.seats[0].x, x, "and up alone stands at the rocks");
        step(&mut game, hold(1, 0));
        for _ in 0..60 {
            step(&mut game, hold(0, -1));
        }
        let p = game.arena.seats[0];
        assert!(p.x == 6 * TILE + TILE / 2 && p.y < 3 * TILE, "it turned up through the gap: {:?}", (p.x, p.y));
        for _ in 0..40 {
            step(&mut game, hold(0, -1));
        }
        let p = game.arena.seats[0];
        assert_eq!((p.x, p.y, game.held()), (6 * TILE + TILE / 2, TILE / 2, 0), "the corner taken, it stops at the top and never turns right again");
    }

    const CORRIDOR: arena::Map = ["#############", "#############", "#############", "######.######", "1.......#####", "#############", "#############", "#############", "2############"];

    fn thumb(dx: i32, dy: i32) -> Input {
        Input { dx, dy, stick: true, ..Input::default() }
    }

    fn in_corridor(col: i32) -> BombFactory {
        let mut game = game(1, 0);
        game.bots.clear();
        game.arena = Arena::new(&CORRIDOR, 2);
        game.arena.seats[0].x = col * TILE + TILE / 2;
        game
    }

    fn walk_to(game: &mut BombFactory, x: i32) {
        for _ in 0..80 {
            if game.arena.seats[0].x >= x {
                break;
            }
            step(game, thumb(1, 0));
        }
    }

    fn ask(game: &mut BombFactory, input: Input, ticks: usize) -> &'static str {
        let start = (game.arena.seats[0].x, game.arena.seats[0].y);
        for _ in 0..ticks {
            step(game, input);
        }
        let p = &game.arena.seats[0];
        match (p.y < 4 * TILE, (p.x, p.y) == start) {
            (true, _) => "turned up",
            (false, true) => "stood",
            (false, false) => "walked on",
        }
    }

    #[test]
    fn a_turn_near_an_opening_takes_as_long_as_the_walk_there_early_or_late() {
        let up = thumb(0, -1);
        let took = |units: i32| {
            let mut g = in_corridor(1);
            g.arena.tiles[4 * COLS as usize..][..COLS as usize].fill(Tile::Floor);
            walk_to(&mut g, 6 * TILE + TILE / 2 + units);
            (1..=60).find(|_| {
                step(&mut g, up);
                g.arena.seats[0].y < 4 * TILE
            })
        };
        assert_eq!([-150, -120, -60, -24, 0, 24, 48].map(took), [15, 13, 8, 5, 3, 5, 7].map(Some));
        assert_eq!([60, 72, 84].map(took), [8, 9, 10].map(Some), "a tile late and more: until 2026-12-29 it walked on to the corridor's end");
        assert_eq!((took(-240), took(120)), (Some(23), None), "four tiles early it walks there; past the last one it stops");
    }

    #[test]
    fn stopped_at_a_wall_the_thumb_still_down_the_animal_faces_it_and_goes_on_at_a_new_way_or_a_new_opening() {
        let up = thumb(0, -1);
        let stopped = || {
            let mut g = in_corridor(1);
            g.arena.tiles[(3 * COLS + 6) as usize] = Tile::Pillar;
            walk_to(&mut g, 3 * TILE + TILE / 2);
            step(&mut g, up);
            assert_eq!((g.arena.seats[0].facing, g.held()), (UP, 0), "no opening in reach: it faces the way asked at once, and stops");
            let x = g.arena.seats[0].x;
            assert_eq!(ask(&mut g, up, 20), "stood");
            assert_eq!(g.arena.seats[0].x, x);
            g
        };
        let mut g = stopped();
        let x = g.arena.seats[0].x;
        step(&mut g, thumb(1, 0));
        assert!(g.arena.seats[0].x > x, "another way, the thumb never lifted: it walks on the same tick");
        for side in [0, 1, -1] {
            let mut g = stopped();
            let col = g.arena.seats[0].x / TILE + side;
            g.arena.tiles[(3 * COLS + col) as usize] = Tile::Floor;
            assert_eq!(ask(&mut g, up, 12), "turned up", "a crate gone {side} tiles aside");
        }
    }

    struct Asked {
        ticks: Option<u32>,
        reversals: u32,
        messages: u32,
    }

    fn page_code(game: &mut BombFactory) -> u8 {
        game.aim();
        proto::arena_code(game.dir, game.held(), false)
    }

    fn asked_online(gaps: &[i32], late: i32, speed: u8, (up, down): (usize, usize), steers: bool, shuts: &dyn Fn(&mut Arena, Option<u32>)) -> Asked {
        let gap = |col: i32| (3 * COLS + col) as usize;
        let mut room = Arena::new(&CORRIDOR, 2);
        room.tiles[3 * COLS as usize..][..COLS as usize].fill(Tile::Pillar);
        room.tiles[4 * COLS as usize..][..COLS as usize].fill(Tile::Floor);
        for &col in gaps {
            room.tiles[gap(col)] = Tile::Floor;
        }
        (room.seats[0].x, room.seats[0].facing, room.seats[0].speed) = (TILE + TILE / 2, RIGHT, speed);
        let mut game = in_corridor(1);
        let (mut past, mut sender, mut inbox) = (vec![room.clone()], proto::ArenaSender::default(), Vec::new());
        let (mut plan, mut last, mut next) = ([None; 200], proto::arena_code(RIGHT, 0, false), 0);
        let (mut asked, mut heading, mut out) = (None::<u32>, 0, Asked { ticks: None, reversals: 0, messages: 0 });
        for n in 0..180usize {
            for (_, codes) in inbox.iter().filter(|m: &&(usize, [u8; proto::ARENA_SEND_WINDOW])| m.0 == n) {
                let start = n.max(next);
                next = start + codes.len();
                plan[start..next].copy_from_slice(&codes.map(Some));
            }
            last = plan[n].unwrap_or(last % 25);
            let since = asked.map(|at| n as u32 - at);
            shuts(&mut room, since);
            let (newest, also, _) = proto::arena_input(last);
            let mut inputs = [arena::Input::default(); SEATS];
            inputs[0].dir = room.heading(0, newest, also);
            let x = room.seats[0].x;
            room.step(&inputs, 0, &mut Vec::new());
            if room.seats[0].y < 4 * TILE {
                out.ticks = since;
                return out;
            }
            let way = (room.seats[0].x - x).signum();
            if since.is_some() && way != 0 {
                out.reversals += u32::from(heading == -way);
                heading = way;
            }
            past.push(room.clone());
            game.arena = past[past.len() - 1 - down.min(past.len() - 1)].clone();
            if game.arena.seats[0].x >= gaps[0] * TILE + TILE / 2 + late {
                asked = asked.or(Some(n as u32));
            }
            game.steer(&if asked.is_some() { thumb(0, -1) } else { thumb(1, 0) });
            let code = if steers || asked.is_none() { page_code(&mut game) } else { proto::arena_code(UP, RIGHT, false) };
            if let Some(codes) = sender.tick(code).and_then(|m| m.codes) {
                out.messages += u32::from(asked.is_some());
                inbox.push((n + 1 + up, codes));
            }
        }
        out
    }

    const ROUND_TRIPS: [(u32, (usize, usize)); 3] = [(50, (1, 0)), (100, (1, 1)), (150, (2, 1))];

    #[test]
    fn a_turn_asked_early_or_late_in_a_delayed_room_never_hunts_nor_loses_one_the_old_steering_took() {
        let (mut asks, mut hunts, mut lost, mut missed, mut old_missed, mut most) = (0, 0, 0, 0, 0, 0);
        for gaps in [&[4][..], &[4, 6], &[4, 7], &[4, 8], &[4, 9], &[4, 10]] {
            for speed in speeds() {
                for (_, trip) in ROUND_TRIPS {
                    for late in (-120..=156).step_by(6) {
                        let old = asked_online(gaps, late, speed, trip, false, &|_, _| {});
                        let new = asked_online(gaps, late, speed, trip, true, &|_, _| {});
                        asks += 1;
                        hunts += u32::from(new.reversals > 1);
                        lost += u32::from(old.ticks.is_some() && new.ticks.is_none());
                        missed += u32::from(new.ticks.is_none());
                        old_missed += u32::from(old.ticks.is_none());
                        most = most.max(new.messages);
                    }
                }
            }
        }
        let mut out = format!("{asks} asks: {hunts} hunt, {lost} lost that the old steering took, {missed} never turn (old steering {old_missed}), {most} messages at most\n");
        for (ms, trip) in ROUND_TRIPS {
            for late in [0, 24, 48, 60, 72, 84] {
                let took = |steers| asked_online(&[4], late, arena::CRAB.speed, trip, steers, &|_, _| {}).ticks.map_or("never".to_string(), |t| t.to_string());
                out += &format!("{ms} ms, one opening, {:.1} tiles late: {} ticks, old steering {}\n", late as f32 / TILE as f32, took(true), took(false));
            }
        }
        println!("{out}");
        assert_eq!((hunts, lost), (0, 0));
        assert!(most <= 3, "{most} messages for one turn");
    }

    #[test]
    fn a_turn_asked_while_its_opening_still_burns_or_is_crated_is_taken_once_it_clears() {
        let at = (3 * COLS + 7) as usize;
        let shut = |arena: &mut Arena, burns: bool, shut: bool| match burns {
            true => arena.hot[at] = arena::Hot { until: if shut { NEVER } else { 0 }, by: 1 },
            false => arena.tiles[at] = if shut { Tile::Crate } else { Tile::Floor },
        };
        let (mut stuck, mut slower) = (Vec::new(), 0);
        for burns in [true, false] {
            for early in (-240..=-120).step_by(12) {
                for wait in 3..=9 {
                    let mut g = in_corridor(1);
                    g.arena.tiles[4 * COLS as usize..][..COLS as usize].fill(Tile::Floor);
                    g.arena.tiles[(3 * COLS + 6) as usize] = Tile::Pillar;
                    g.arena.tiles[at] = Tile::Floor;
                    shut(&mut g.arena, burns, true);
                    walk_to(&mut g, 7 * TILE + TILE / 2 + early);
                    ask(&mut g, thumb(0, -1), wait);
                    shut(&mut g.arena, burns, false);
                    if ask(&mut g, thumb(0, -1), 40) != "turned up" {
                        stuck.push(("offline", burns, early, wait));
                    }
                    for (_, trip) in ROUND_TRIPS {
                        let play = |steers: bool| asked_online(&[7], early, arena::CRAB.speed, trip, steers, &|room, since| shut(room, burns, since.is_none_or(|t| t < wait as u32)));
                        let (new, old) = (play(true), play(false));
                        if new.ticks.is_none() || new.reversals > 1 || new.messages > 3 {
                            stuck.push(("online", burns, early, wait));
                        }
                        slower = slower.max(new.ticks.unwrap_or(0).saturating_sub(old.ticks.unwrap_or(0)));
                    }
                }
            }
        }
        assert!(stuck.is_empty(), "{} of {} never turn, swing or send too much, the first {:?}", stuck.len(), 2 * 11 * 7 * 4, &stuck[..stuck.len().min(4)]);
        assert!(slower <= 10, "{slower} ticks slower than walking on");
    }

    #[test]
    fn an_opening_that_shuts_and_opens_again_does_not_swing_the_animal() {
        let (mut reversals, mut messages, mut never) = (0, 0, 0);
        for every in [10, 14, 20, 48] {
            for col in [4, 8] {
                for (_, trip) in ROUND_TRIPS {
                    for late in (18..=120).step_by(6) {
                        let asked = asked_online(&[4, 8], late, arena::CRAB.speed, trip, true, &|room, since| {
                            if let Some(since) = since {
                                room.tiles[(3 * COLS + col) as usize] = if since / every % 2 == 0 { Tile::Pillar } else { Tile::Floor };
                            }
                        });
                        (reversals, messages) = (reversals.max(asked.reversals), messages.max(asked.messages));
                        never += u32::from(asked.ticks.is_none());
                    }
                }
            }
        }
        println!("a blocker every 10 to 48 ticks: {reversals} reversals and {messages} messages at most, {never} never turn");
        assert!(reversals <= 2 && messages <= 5 && never == 0, "{reversals} reversals, {messages} messages, {never} never turned");
    }

    #[test]
    fn a_turn_asked_with_the_stick_near_an_opening_is_taken_there() {
        let up = thumb(0, -1);
        let late = |units: i32| {
            let mut g = in_corridor(1);
            g.arena.tiles[4 * COLS as usize..][..COLS as usize].fill(Tile::Floor);
            walk_to(&mut g, 6 * TILE + TILE / 2 + units);
            ask(&mut g, up, 12)
        };
        let cases: [(&str, &str, &dyn Fn() -> &'static str); 15] = [
            ("moving right, up asked half a tile past it", "turned up", &|| late(24)),
            ("moving right, up asked a tile past it", "turned up", &|| late(60)),
            ("moving right, up asked 1.2 tiles past it", "turned up", &|| late(72)),
            ("moving right, up asked 1.4 tiles past it", "turned up", &|| late(84)),
            ("moving right, up asked 4 tiles before it", "turned up", &|| {
                let mut g = in_corridor(1);
                walk_to(&mut g, 2 * TILE + TILE / 2);
                ask(&mut g, up, 40)
            }),
            ("moving right past the last opening, up asked 2 tiles on: it stops", "stood", &|| late(120)),
            ("moving right, up asked 2 tiles before the opening", "turned up", &|| {
                let mut g = in_corridor(1);
                walk_to(&mut g, 4 * TILE + TILE / 2);
                ask(&mut g, up, 40)
            }),
            ("moving right, up asked 1 tile before it", "turned up", &|| {
                let mut g = in_corridor(1);
                walk_to(&mut g, 5 * TILE + TILE / 2);
                ask(&mut g, up, 40)
            }),
            ("stopped a tile left of the opening, up asked", "turned up", &|| ask(&mut in_corridor(5), up, 40)),
            ("stopped a tile right of the opening, up asked", "turned up", &|| ask(&mut in_corridor(7), up, 40)),
            ("moving right, the thumb lifted a frame, up asked 1.5 tiles before", "turned up", &|| {
                let mut g = in_corridor(1);
                walk_to(&mut g, 4 * TILE + TILE);
                step(&mut g, Input::default());
                ask(&mut g, up, 40)
            }),
            ("moving right, a tick with no direction, up asked 2 tiles before", "turned up", &|| {
                let mut g = in_corridor(1);
                walk_to(&mut g, 4 * TILE + TILE / 2);
                step(&mut g, Input::default());
                ask(&mut g, up, 40)
            }),
            ("ran into the corridor's end, the opening a tile back, up asked", "turned up", &|| {
                let mut g = in_corridor(4);
                walk_to(&mut g, 7 * TILE + TILE / 2);
                for _ in 0..5 {
                    step(&mut g, thumb(1, 0));
                }
                ask(&mut g, up, 40)
            }),
            ("stopped, down asked, no opening near", "stood", &|| ask(&mut in_corridor(3), thumb(0, 1), 40)),
            ("keys: up alone beside the opening (unchanged)", "stood", &|| ask(&mut in_corridor(5), Input { dy: -1, ..Input::default() }, 40)),
        ];
        let mut missed = Vec::new();
        for (name, want, run) in cases {
            let got = run();
            println!("  {name:66} wants {want:9} got {got}");
            if got != want {
                missed.push(name);
            }
        }
        assert!(missed.is_empty(), "{missed:?}");
    }

}
