//! Tank Siege: defend the reactor core at the bottom of a 13x13 arena from
//! waves of four wedge drones that roll in from the top.
//!
//! Theme: a factory floor. Cargo containers can be shot away, bulkhead
//! blocks cannot, and steam vents hide whatever drives through them.

use super::{ArcadeGame, Genre, Input, Stat, Status, TouchControls};
use crate::i18n::{fill, tr, S};
use crate::art::{self, ease_out, hash2, hex, mix, tint, Frame, WORLD};
use crate::common::*;
use crate::sound::{self, Sfx};
use macroquad::prelude::*;
use std::f32::consts::TAU;
use std::fmt::Write;

const N: usize = 13;
const TILE: f32 = 40.0;
const SIZE: f32 = N as f32 * TILE;
/// Half the side of a tank's square body.
const HALF: f32 = 15.0;
const PLAYER_SPEED: f32 = 115.0;
const BULLET_SPEED: f32 = 330.0;
const PLAYER_RELOAD: f32 = 0.42;
const WAVE_SIZE: u32 = 4;
const PLAYER_SPAWN: Vec2 = Vec2::new(4.0 * TILE + TILE / 2.0, 12.0 * TILE + TILE / 2.0);
const ENEMY_SPAWNS: [Vec2; 3] = [
    Vec2::new(TILE / 2.0, TILE / 2.0),
    Vec2::new(6.0 * TILE + TILE / 2.0, TILE / 2.0),
    Vec2::new(12.0 * TILE + TILE / 2.0, TILE / 2.0),
];
/// Centre of the reactor core's tile, for the wreck drawn once it is gone.
const CORE_POS: Vec2 = Vec2::new(6.0 * TILE + TILE / 2.0, 12.0 * TILE + TILE / 2.0);

/// `.` open, `B` brick, `S` steel, `G` bush, `C` the reactor core.
const MAP: [&str; N] = [
    ".............",
    ".BB..GGG..BB.",
    ".B...GSG...B.",
    "...BB...BB...",
    "GG.B.....B.GG",
    "S...BBSBB...S",
    "..G.......G..",
    ".BB.S.B.S.BB.",
    ".B..B.G.B..B.",
    "....GGGGG....",
    ".BB.......BB.",
    ".B...BBB...B.",
    ".....BCB.....",
];

const FLOOR_A: Color = hex(0x26303f);
const FLOOR_B: Color = hex(0x212a38);
const SEAM: Color = hex(0x141a25);
const RIVET: Color = hex(0x4a586e);
const HAZARD: Color = hex(0xf4c430);
const CRATE: Color = hex(0xd9652e);
const CRATE_ALT: Color = hex(0xc79a2e);
const BULK: Color = hex(0xb9c6d6);
const BULK_DARK: Color = hex(0x5d6b80);
const STEAM: Color = hex(0xdcebf7);
const STEAM_SHADE: Color = hex(0x8ea8c2);
const CORE_GLOW: Color = hex(0x49f2b4);
const HULL: Color = hex(0x3fd4b8);
const HULL_DARK: Color = hex(0x187a70);
const TREAD: Color = hex(0x1a202b);
const GUN: Color = hex(0xa8b8ca);
const FOE: [Color; 3] = [hex(0xe5483d), hex(0xd8439c), hex(0xe9822c)];
const EYE: Color = hex(0xffdc4d);
const OUTLINE: Color = hex(0x0c1018);
const SHELL: Color = hex(0x7ff6ff);
const BOLT: Color = hex(0xff8a3c);

#[derive(Clone, Copy, PartialEq, Eq)]
enum Tile {
    Open,
    Brick,
    Steel,
    Bush,
    Core,
}

impl Tile {
    fn solid(self) -> bool {
        matches!(self, Tile::Brick | Tile::Steel | Tile::Core)
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Dir {
    Up,
    Down,
    Left,
    Right,
}

impl Dir {
    fn vec(self) -> Vec2 {
        match self {
            Dir::Up => vec2(0.0, -1.0),
            Dir::Down => vec2(0.0, 1.0),
            Dir::Left => vec2(-1.0, 0.0),
            Dir::Right => vec2(1.0, 0.0),
        }
    }

    fn vertical(self) -> bool {
        matches!(self, Dir::Up | Dir::Down)
    }

    /// Random heading, biased downwards so drones drift towards the core.
    fn random() -> Dir {
        match rnd_index(10) {
            0..=3 => Dir::Down,
            4..=5 => Dir::Left,
            6..=7 => Dir::Right,
            _ => Dir::Up,
        }
    }
}

type Grid = [[Tile; N]; N];

/// (row, column) of the tile under a point, or `None` outside the arena.
fn tile_at(p: Vec2) -> Option<(usize, usize)> {
    if p.x < 0.0 || p.y < 0.0 || p.x >= SIZE || p.y >= SIZE {
        return None;
    }
    Some(((p.y / TILE) as usize, (p.x / TILE) as usize))
}

/// True when a tank body centred on `pos` is inside the arena and clear of
/// solid tiles.
fn body_fits(grid: &Grid, pos: Vec2) -> bool {
    if pos.x - HALF < 0.0 || pos.y - HALF < 0.0 || pos.x + HALF > SIZE || pos.y + HALF > SIZE {
        return false;
    }
    let (c0, c1) = (((pos.x - HALF) / TILE) as usize, ((pos.x + HALF - 0.01) / TILE) as usize);
    let (r0, r1) = (((pos.y - HALF) / TILE) as usize, ((pos.y + HALF - 0.01) / TILE) as usize);
    (r0..=r1).all(|r| (c0..=c1).all(|c| !grid[r][c].solid()))
}

fn chebyshev(a: Vec2, b: Vec2) -> f32 {
    (a.x - b.x).abs().max((a.y - b.y).abs())
}

/// Moves a tank body `dist` along `dir`, snapping the other axis to the
/// half-tile lattice so bodies line up with corridors. Returns the new
/// position, or `None` when walls or another tank block the way.
fn step(grid: &Grid, pos: Vec2, dir: Dir, dist: f32, others: &[Vec2]) -> Option<Vec2> {
    let snap = |v: f32| (v / (TILE / 2.0)).round() * (TILE / 2.0);
    let moved = pos + dir.vec() * dist;
    let snapped = if dir.vertical() {
        vec2(snap(pos.x), moved.y)
    } else {
        vec2(moved.x, snap(pos.y))
    };
    [snapped, moved].into_iter().find(|&target| {
        body_fits(grid, target)
            && others.iter().all(|&o| {
                let now = chebyshev(pos, o);
                let then = chebyshev(target, o);
                then >= HALF * 2.0 || then >= now
            })
    })
}

struct Enemy {
    pos: Vec2,
    dir: Dir,
    think: f32,
    reload: f32,
}

struct Bullet {
    pos: Vec2,
    dir: Dir,
    from_player: bool,
}

/// The positions of every body except one, without allocating.
struct Others {
    at: [Vec2; 8],
    count: usize,
}

impl Others {
    fn new() -> Self {
        Self {
            at: [Vec2::ZERO; 8],
            count: 0,
        }
    }

    fn push(&mut self, p: Vec2) {
        if self.count < self.at.len() {
            self.at[self.count] = p;
            self.count += 1;
        }
    }

    fn as_slice(&self) -> &[Vec2] {
        &self.at[..self.count]
    }
}

pub struct TankSiege {
    grid: Grid,
    player: Vec2,
    player_dir: Dir,
    reload: f32,
    shield: f32,
    lives: u32,
    enemies: Vec<Enemy>,
    bullets: Vec<Bullet>,
    to_spawn: u32,
    spawn_timer: f32,
    next_spawn: usize,
    wave: u32,
    banner: f32,
    score: u32,
    status: Status,
    clock: f32,
    // Presentation only.
    /// Distance driven, which scrolls the tread cleats.
    tread: f32,
    /// 1 just after firing, easing back to 0.
    recoil: f32,
    exhaust: f32,
    /// Beam-in effects at spawn points: position and age.
    arrivals: Vec<(Vec2, f32)>,
    ended: f32,
    /// Scratch flags reused by `update_bullets`.
    dead: Vec<bool>,
    fx: Fx,
}

impl TankSiege {
    /// Whether the core still stands (it is the tile at row 12, column 6).
    fn core_standing(&self) -> bool {
        self.grid[12][6] == Tile::Core
    }

    pub fn new() -> Self {
        let mut game = Self {
            grid: [[Tile::Open; N]; N],
            player: PLAYER_SPAWN,
            player_dir: Dir::Up,
            reload: 0.0,
            shield: 0.0,
            lives: 3,
            enemies: Vec::new(),
            bullets: Vec::new(),
            to_spawn: 0,
            spawn_timer: 0.0,
            next_spawn: 0,
            wave: 1,
            banner: 0.0,
            score: 0,
            status: Status::Running,
            clock: 0.0,
            tread: 0.0,
            recoil: 0.0,
            exhaust: 0.0,
            arrivals: Vec::new(),
            ended: 0.0,
            dead: Vec::new(),
            fx: Fx::default(),
        };
        game.reset();
        game
    }

    fn enemy_speed(&self) -> f32 {
        (55.0 + self.wave as f32 * 9.0).min(125.0)
    }

    fn foe_color(&self) -> Color {
        FOE[(self.wave as usize + 2) % FOE.len()]
    }

    fn spawn_enemies(&mut self, dt: f32) {
        if self.to_spawn == 0 {
            return;
        }
        self.spawn_timer -= dt;
        if self.spawn_timer > 0.0 {
            return;
        }
        let at = ENEMY_SPAWNS[self.next_spawn % ENEMY_SPAWNS.len()];
        self.next_spawn += 1;
        let clear = chebyshev(at, self.player) >= HALF * 2.0
            && self.enemies.iter().all(|e| chebyshev(at, e.pos) >= HALF * 2.0);
        if clear {
            self.enemies.push(Enemy {
                pos: at,
                dir: Dir::Down,
                think: rnd(0.6, 1.6),
                reload: rnd(0.8, 1.8),
            });
            let color = self.foe_color();
            self.fx.burst(at, color, 14, 140.0);
            self.fx.ring(at, tint(color, 0.4), 34.0);
            self.arrivals.push((at, 0.0));
            self.to_spawn -= 1;
            self.spawn_timer = 1.4;
        }
    }

    fn update_player(&mut self, dt: f32, input: &Input) {
        self.reload -= dt;
        self.shield = (self.shield - dt).max(0.0);
        let dir = match (input.dx, input.dy) {
            (-1, _) => Some(Dir::Left),
            (1, _) => Some(Dir::Right),
            (_, -1) => Some(Dir::Up),
            (_, 1) => Some(Dir::Down),
            _ => None,
        };
        if let Some(dir) = dir {
            self.player_dir = dir;
            let mut others = Others::new();
            for e in &self.enemies {
                others.push(e.pos);
            }
            if let Some(p) = step(&self.grid, self.player, dir, PLAYER_SPEED * dt, others.as_slice()) {
                self.tread += p.distance(self.player);
                self.player = p;
                self.exhaust -= dt;
                if self.exhaust <= 0.0 {
                    self.exhaust = 0.09;
                    let back = self.player - dir.vec() * (HALF - 2.0);
                    self.fx.puff(Bit::Smoke, back, -dir.vec() * 18.0, 0.5, 4.0, alpha(BULK_DARK, 0.55));
                }
            }
        }
        if input.action_down && self.reload <= 0.0 {
            self.reload = PLAYER_RELOAD;
            let muzzle = self.player + self.player_dir.vec() * (HALF + 4.0);
            self.bullets.push(Bullet {
                pos: muzzle,
                dir: self.player_dir,
                from_player: true,
            });
            self.recoil = 1.0;
            self.muzzle_flash(muzzle, self.player_dir, SHELL);
            sound::play(Sfx::Shoot);
        }
    }

    fn muzzle_flash(&mut self, at: Vec2, dir: Dir, color: Color) {
        self.fx.puff(Bit::Dot, at + dir.vec() * 4.0, dir.vec() * 30.0, 0.1, 8.0, pal::WHITE);
        self.fx.puff(Bit::Star, at + dir.vec() * 4.0, dir.vec() * 30.0, 0.16, 15.0, color);
    }

    fn update_enemies(&mut self, dt: f32) {
        let speed = self.enemy_speed();
        for i in 0..self.enemies.len() {
            let mut others = Others::new();
            others.push(self.player);
            for (j, e) in self.enemies.iter().enumerate() {
                if j != i {
                    others.push(e.pos);
                }
            }
            let e = &mut self.enemies[i];
            e.think -= dt;
            match step(&self.grid, e.pos, e.dir, speed * dt, others.as_slice()) {
                Some(p) if e.think > 0.0 => e.pos = p,
                _ => {
                    e.dir = Dir::random();
                    e.think = rnd(0.5, 2.2);
                }
            }
            e.reload -= dt;
            if e.reload <= 0.0 {
                e.reload = rnd(0.9, 2.3);
                let (muzzle, dir) = (e.pos + e.dir.vec() * (HALF + 4.0), e.dir);
                self.bullets.push(Bullet {
                    pos: muzzle,
                    dir,
                    from_player: false,
                });
                self.muzzle_flash(muzzle, dir, BOLT);
            }
        }
    }

    fn update_bullets(&mut self, dt: f32) {
        for b in &mut self.bullets {
            b.pos += b.dir.vec() * BULLET_SPEED * dt;
        }

        let mut dead = std::mem::take(&mut self.dead);
        dead.clear();
        dead.resize(self.bullets.len(), false);

        // Opposing bullets cancel each other.
        for i in 0..self.bullets.len() {
            for j in (i + 1)..self.bullets.len() {
                let (a, b) = (&self.bullets[i], &self.bullets[j]);
                if a.from_player != b.from_player && a.pos.distance(b.pos) < 9.0 {
                    dead[i] = true;
                    dead[j] = true;
                    self.fx.stars((a.pos + b.pos) / 2.0, pal::WHITE, 4, 90.0);
                }
            }
        }

        let foe = self.foe_color();
        for (i, b) in self.bullets.iter().enumerate() {
            if dead[i] {
                continue;
            }
            let Some((r, c)) = tile_at(b.pos) else {
                dead[i] = true;
                continue;
            };
            match self.grid[r][c] {
                Tile::Brick => {
                    self.grid[r][c] = Tile::Open;
                    let at = vec2(c as f32 + 0.5, r as f32 + 0.5) * TILE;
                    self.fx.shards(at, crate_color(r, c), 9, 190.0);
                    self.fx.burst(b.pos, HAZARD, 8, 150.0);
                    self.fx.smoke(at, alpha(BULK_DARK, 0.7), 4, 14.0);
                    self.fx.shake(1.5);
                    sound::play_with(Sfx::Hit, 0.5, 1.3);
                    dead[i] = true;
                }
                Tile::Steel => {
                    self.fx.burst(b.pos, pal::WHITE, 6, 110.0);
                    self.fx.ring(b.pos, pal::WHITE, 12.0);
                    sound::play_with(Sfx::Hit, 0.4, 1.8);
                    dead[i] = true;
                }
                Tile::Core => {
                    dead[i] = true;
                    if !b.from_player {
                        self.grid[r][c] = Tile::Open;
                        self.fx.explosion(CORE_POS, CORE_GLOW, 46.0);
                        self.fx.explosion(CORE_POS, HAZARD, 30.0);
                        self.fx.shake(16.0);
                        self.fx.flash(pal::WHITE, 1.0);
                        self.status = Status::Lost;
                    } else {
                        self.fx.burst(b.pos, CORE_GLOW, 4, 80.0);
                    }
                }
                Tile::Open | Tile::Bush => {}
            }
            if dead[i] {
                continue;
            }
            if b.from_player {
                if let Some(k) = self
                    .enemies
                    .iter()
                    .position(|e| chebyshev(e.pos, b.pos) < HALF + 3.0)
                {
                    let e = self.enemies.swap_remove(k);
                    self.fx.explosion(e.pos, foe, 24.0);
                    self.fx.shake(4.0);
                    self.fx.popup(e.pos, "+100".to_owned(), EYE);
                    self.score += 100;
                    dead[i] = true;
                }
            } else if chebyshev(self.player, b.pos) < HALF + 3.0 {
                dead[i] = true;
                // A second shell landing in the frame that ended the game
                // must not take another life.
                if self.status != Status::Running {
                    continue;
                }
                if self.shield <= 0.0 {
                    self.fx.explosion(self.player, HULL, 30.0);
                    self.fx.shake(9.0);
                    self.fx.flash(pal::RED, 0.7);
                    sound::play(Sfx::Hit);
                    self.lives = self.lives.saturating_sub(1);
                    if self.lives == 0 {
                        self.status = Status::Lost;
                    } else {
                        self.player = PLAYER_SPAWN;
                        self.player_dir = Dir::Up;
                        self.shield = 2.5;
                    }
                } else {
                    self.fx.ring(self.player, pal::WHITE, HALF + 14.0);
                }
            }
        }

        let mut flags = dead.iter();
        self.bullets.retain(|_| !flags.next().copied().unwrap_or(false));
        self.dead = dead;
    }
}

// ---------------------------------------------------------------------------
// Scenery
// ---------------------------------------------------------------------------

fn crate_color(r: usize, c: usize) -> Color {
    mix(CRATE, CRATE_ALT, hash2(r as u32, c as u32) * 0.7)
}

/// Floor plates for `cols` x `rows` tiles, with seams, rivets and stains.
fn draw_floor(cols: usize, rows: usize) {
    for r in 0..rows {
        for c in 0..cols {
            let (x, y) = (c as f32 * TILE, r as f32 * TILE);
            let base = if (r + c) % 2 == 0 { FLOOR_A } else { FLOOR_B };
            art::rect(x, y, TILE, TILE, base);
            art::rect(x + 2.0, y + 2.0, TILE - 4.0, 1.5, alpha(pal::WHITE, 0.035));
            let n = hash2(r as u32 + 50, c as u32);
            if n > 0.82 {
                WORLD.ellipse(x + 20.0, y + 22.0, 13.0, 8.0, alpha(SEAM, 0.45));
            } else if n < 0.12 {
                for i in 0..4 {
                    art::rect(x + 9.0, y + 10.0 + i as f32 * 6.0, 22.0, 2.0, alpha(SEAM, 0.7));
                }
            }
        }
    }
    for i in 0..=cols {
        art::rect(i as f32 * TILE - 1.0, 0.0, 2.0, rows as f32 * TILE, SEAM);
    }
    for i in 0..=rows {
        art::rect(0.0, i as f32 * TILE - 1.0, cols as f32 * TILE, 2.0, SEAM);
    }
    for r in 0..rows {
        for c in 0..cols {
            art::disc(vec2(c as f32 * TILE + 5.0, r as f32 * TILE + 5.0), 1.3, RIVET);
            art::disc(vec2((c + 1) as f32 * TILE - 5.0, (r + 1) as f32 * TILE - 5.0), 1.3, RIVET);
        }
    }
}

/// A painted hatch where drones arrive; `armed` lights it up.
fn draw_pad(p: Vec2, armed: bool, t: f32) {
    art::ring(p, 16.0, 2.5, alpha(FOE[0], 0.55));
    for i in 0..4 {
        let a = i as f32 * TAU / 4.0 + TAU / 8.0;
        WORLD.arc(p.x, p.y, 16.0, 5.0, a - 0.25, a + 0.25, alpha(HAZARD, 0.7));
    }
    let lit = armed && (t * 6.0).sin() > 0.0;
    if lit {
        art::glow(p, 26.0, alpha(FOE[0], 0.45));
    }
    art::disc(p, 3.0, if lit { hex(0xffb0a8) } else { alpha(FOE[0], 0.5) });
}

fn draw_container(x: f32, y: f32, color: Color, seed: f32) {
    art::rrect(Rect::new(x + 3.0, y + 5.0, TILE - 3.0, TILE - 3.0), 4.0, alpha(OUTLINE, 0.45));
    art::rrect(Rect::new(x + 1.0, y + 1.0, TILE - 2.0, TILE - 2.0), 4.0, OUTLINE);
    art::rrect_v(Rect::new(x + 2.5, y + 2.5, TILE - 5.0, TILE - 5.0), 3.0, tint(color, 0.22), shade(color, 0.78));
    for i in 0..5 {
        let lx = x + 8.0 + i as f32 * 6.0;
        art::rect(lx, y + 8.0, 2.0, TILE - 16.0, alpha(OUTLINE, 0.28));
        art::rect(lx + 2.0, y + 8.0, 1.0, TILE - 16.0, alpha(pal::WHITE, 0.16));
    }
    art::rect(x + 2.5, y + 2.5, TILE - 5.0, 4.5, shade(color, 0.6));
    art::rect(x + 2.5, y + TILE - 7.0, TILE - 5.0, 4.5, shade(color, 0.5));
    art::rect(x + 4.0, y + 3.0, TILE - 8.0, 1.2, alpha(pal::WHITE, 0.3));
    if seed > 0.5 {
        WORLD.quad((x + 20.0, y + 13.0), (x + 27.0, y + 20.0), (x + 20.0, y + 27.0), (x + 13.0, y + 20.0), alpha(pal::WHITE, 0.82));
        WORLD.quad((x + 20.0, y + 16.0), (x + 24.0, y + 20.0), (x + 20.0, y + 24.0), (x + 16.0, y + 20.0), shade(color, 0.55));
    } else {
        art::rect(x + 9.0, y + 17.0, 22.0, 6.0, alpha(pal::WHITE, 0.8));
        art::rect(x + 12.0, y + 19.0, 9.0, 2.0, shade(color, 0.55));
    }
}

fn draw_bulkhead(x: f32, y: f32) {
    art::rrect(Rect::new(x + 3.0, y + 5.0, TILE - 3.0, TILE - 3.0), 3.0, alpha(OUTLINE, 0.45));
    art::rrect(Rect::new(x + 0.5, y + 0.5, TILE - 1.0, TILE - 1.0), 3.0, OUTLINE);
    art::rrect_v(Rect::new(x + 2.0, y + 2.0, TILE - 4.0, TILE - 4.0), 2.5, tint(BULK, 0.5), BULK);
    art::rrect(Rect::new(x + 7.0, y + 7.0, TILE - 14.0, TILE - 14.0), 2.0, BULK_DARK);
    art::rrect_v(Rect::new(x + 8.5, y + 8.5, TILE - 17.0, TILE - 17.0), 1.5, BULK, tint(BULK_DARK, 0.25));
    art::seg(vec2(x + 10.0, y + 10.0), vec2(x + 30.0, y + 30.0), 2.5, BULK_DARK);
    art::seg(vec2(x + 30.0, y + 10.0), vec2(x + 10.0, y + 30.0), 2.5, BULK_DARK);
    art::disc(vec2(x + 20.0, y + 20.0), 4.0, BULK_DARK);
    art::disc(vec2(x + 20.0, y + 20.0), 2.4, HAZARD);
    for (dx, dy) in [(5.0, 5.0), (35.0, 5.0), (5.0, 35.0), (35.0, 35.0)] {
        art::disc(vec2(x + dx, y + dy), 2.2, BULK_DARK);
        art::disc(vec2(x + dx - 0.5, y + dy - 0.5), 1.0, pal::WHITE);
    }
}

/// The grate a steam vent sits on.
fn draw_vent(x: f32, y: f32) {
    art::rrect(Rect::new(x + 6.0, y + 6.0, TILE - 12.0, TILE - 12.0), 5.0, SEAM);
    for i in 0..4 {
        art::rrect(Rect::new(x + 10.0, y + 10.5 + i as f32 * 5.5, TILE - 20.0, 2.5), 1.2, RIVET);
    }
}

/// The billowing cloud over a vent. It is nearly opaque: it is cover.
fn draw_steam(x: f32, y: f32, seed: u32, t: f32) {
    let puffs = [(11.0, 13.0, 12.0), (28.0, 12.0, 12.5), (13.0, 28.0, 12.5), (29.0, 28.0, 11.5), (20.0, 20.0, 13.5)];
    for (i, (dx, dy, r)) in puffs.iter().enumerate() {
        let phase = t * 1.3 + hash2(seed, i as u32) * TAU;
        let p = vec2(x + dx + phase.sin() * 2.0, y + dy + (phase * 0.8).cos() * 2.0);
        let swell = 1.0 + 0.08 * (phase * 1.7).sin();
        art::disc(p + vec2(1.5, 2.5), r * swell, alpha(STEAM_SHADE, 0.93));
        art::disc(p, r * swell * 0.9, alpha(STEAM, 0.95));
        art::disc(p + vec2(-r * 0.3, -r * 0.3), r * 0.4, alpha(pal::WHITE, 0.75));
    }
    // A wisp rising off the top.
    let rise = (t * 0.6 + hash2(seed, 9)).fract();
    art::disc(vec2(x + 20.0 + (rise * 6.0).sin() * 4.0, y + 12.0 - rise * 16.0), 5.0 + 4.0 * rise, alpha(STEAM, 0.5 * (1.0 - rise)));
}

fn draw_core(p: Vec2, t: f32) {
    let pulse = 0.5 + 0.5 * (t * 4.0).sin();
    art::glow(p, 52.0, alpha(CORE_GLOW, 0.2 + 0.12 * pulse));
    art::disc(p, 19.0, OUTLINE);
    art::disc(p, 17.5, BULK_DARK);
    for i in 0..8 {
        let a = t * 0.6 + i as f32 * TAU / 8.0;
        let c = if i % 2 == 0 { HAZARD } else { OUTLINE };
        WORLD.arc(p.x, p.y, 15.0, 3.5, a, a + TAU / 8.0, c);
    }
    art::disc(p, 12.0, hex(0x0d2e2a));
    WORLD.disc_grad(p.x, p.y, 11.0, tint(CORE_GLOW, 0.5 + 0.5 * pulse), shade(CORE_GLOW, 0.55));
    for i in 0..3 {
        let a = -t * 2.2 + i as f32 * TAU / 3.0;
        WORLD.arc(p.x, p.y, 8.0, 2.0, a, a + 1.2, alpha(pal::WHITE, 0.85));
    }
    art::sparkle(p, 5.0 + 3.0 * pulse, t * 2.0, pal::WHITE);
    art::disc(p + vec2(-4.0, -5.0), 2.2, alpha(pal::WHITE, 0.55));
}

/// What is left where the core stood.
fn draw_core_wreck(p: Vec2, t: f32) {
    art::disc(p, 21.0, alpha(OUTLINE, 0.9));
    art::disc(p, 15.0, hex(0x2a1a14));
    for i in 0..5 {
        let a = i as f32 * 1.3;
        art::seg(p, p + vec2(a.cos(), a.sin()) * (16.0 + 6.0 * hash2(7, i)), 2.5, hex(0x4a2b1c));
    }
    art::glow(p, 16.0, alpha(BOLT, 0.3 + 0.2 * (t * 9.0).sin()));
}

// ---------------------------------------------------------------------------
// Vehicles
// ---------------------------------------------------------------------------

/// The player's tank, facing `dir`. `tread` scrolls the cleats, `recoil`
/// (0..1) pulls the barrel back, `flash` paints it white.
fn draw_tank(pos: Vec2, dir: Vec2, tread: f32, recoil: f32, flash: bool, t: f32) {
    art::rrect(Rect::new(pos.x - 14.0, pos.y - 11.0, 32.0, 30.0), 6.0, alpha(OUTLINE, 0.4));
    let f = Frame::facing(pos + dir * (t * 31.0).sin() * 0.35, dir);
    let (body, dark) = if flash { (pal::WHITE, STEAM_SHADE) } else { (HULL, HULL_DARK) };
    for s in [-1.0, 1.0] {
        f.rrect(s * 11.5 - 5.0, -15.5, 10.0, 31.0, 3.5, OUTLINE);
        f.rrect(s * 11.5 - 3.8, -14.3, 7.6, 28.6, 2.5, TREAD);
        for i in 0..6 {
            let y = -14.0 + (i as f32 * 4.7 + tread).rem_euclid(28.0);
            f.rect(s * 11.5 - 3.8, y.min(12.5), 7.6, 1.6, RIVET);
        }
    }
    f.rrect(-9.5, -12.5, 19.0, 25.0, 4.5, OUTLINE);
    f.rrect_v(-8.2, -11.2, 16.4, 22.4, 3.5, dark, tint(body, 0.2));
    f.rect(-6.0, -10.0, 12.0, 5.0, shade(dark, 0.6));
    for i in 0..3 {
        f.rect(-5.0 + i as f32 * 4.0, -9.5, 2.0, 4.0, OUTLINE);
    }
    f.rrect(-6.5, 7.0, 13.0, 2.6, 1.3, tint(body, 0.55));
    f.disc(-5.5, 9.5, 1.4, LIGHT);
    f.disc(5.5, 9.5, 1.4, LIGHT);
    // Barrel slides back under recoil; the turret nudges with it.
    let kick = recoil * 4.5;
    f.rrect(-3.4, 2.0 - kick, 6.8, 17.5, 1.5, OUTLINE);
    f.rect(-2.2, 3.0 - kick, 4.4, 15.5, GUN);
    f.rect(-2.2, 3.0 - kick, 1.3, 15.5, tint(GUN, 0.5));
    f.rrect(-4.2, 16.0 - kick, 8.4, 5.0, 1.5, OUTLINE);
    f.rect(-3.0, 17.0 - kick, 6.0, 3.0, BULK_DARK);
    f.disc(0.0, -0.5 - kick * 0.25, 7.6, OUTLINE);
    f.disc(0.0, -0.5 - kick * 0.25, 6.3, body);
    f.disc(-1.8, -2.4 - kick * 0.25, 2.6, tint(body, 0.55));
    f.disc(2.0, -2.5 - kick * 0.25, 1.9, dark);
}

const LIGHT: Color = hex(0xfff3b8);

fn draw_shield(pos: Vec2, t: f32) {
    let r = HALF + 8.0 + (t * 6.0).sin();
    art::glow(pos, r + 8.0, alpha(SHELL, 0.16));
    art::ring(pos, r, 1.5, alpha(pal::WHITE, 0.55));
    for i in 0..3 {
        let a = t * 4.0 + i as f32 * TAU / 3.0;
        WORLD.arc(pos.x, pos.y, r, 3.0, a, a + 0.9, alpha(SHELL, 0.9));
    }
}

/// A wedge drone hovering over the floor, facing `dir`.
fn draw_drone(pos: Vec2, dir: Vec2, color: Color, phase: f32, t: f32) {
    let hover = (t * 3.4 + phase).sin();
    WORLD.ellipse(pos.x + 3.0, pos.y + 7.0, 15.0 - hover, 11.0 - hover, alpha(OUTLINE, 0.38));
    let f = Frame::new(pos - vec2(0.0, 1.5 + hover * 1.2), 0.0, 1.0);
    let f = Frame {
        ax: vec2(dir.y, -dir.x) * (1.0 + hover * 0.02),
        ay: dir * (1.0 + hover * 0.02),
        ..f
    };
    let dark = shade(color, 0.55);
    // Thruster pods with flickering jets.
    for s in [-1.0, 1.0] {
        let jet = 5.0 + 3.0 * (t * 37.0 + s + phase).sin().abs();
        art::glow(f.p(s * 11.0, -15.0), jet + 4.0, alpha(BOLT, 0.7));
        f.tri((s * 11.0 - 3.0, -14.0), (s * 11.0 + 3.0, -14.0), (s * 11.0, -14.0 - jet), EYE);
        f.rrect(s * 11.0 - 4.5, -15.0, 9.0, 13.0, 3.0, OUTLINE);
        f.rrect(s * 11.0 - 3.2, -13.7, 6.4, 10.4, 2.0, dark);
        f.rect(s * 11.0 - 3.2, -8.0, 6.4, 2.0, HAZARD);
    }
    let hull = [(0.0, 18.0), (11.0, 3.0), (12.5, -8.0), (6.0, -13.0), (-6.0, -13.0), (-12.5, -8.0), (-11.0, 3.0)];
    let mut out = hull;
    for p in &mut out {
        *p = (p.0 * 1.14, p.1 * 1.1 + 0.2);
    }
    f.blob(0.0, 0.0, &out, OUTLINE);
    f.blob(0.0, 0.0, &hull, dark);
    let mut top = hull;
    for p in &mut top {
        *p = (p.0 * 0.76, p.1 * 0.8 - 1.2);
    }
    f.blob(0.0, -1.0, &top, color);
    f.tri((-7.5, 1.5), (-1.0, 12.0), (-1.0, 1.5), tint(color, 0.35));
    // Nose gun.
    f.rrect(-2.8, 11.0, 5.6, 10.5, 1.5, OUTLINE);
    f.rect(-1.6, 12.0, 3.2, 8.5, BULK_DARK);
    // The eye looks where it is going.
    art::glow(f.p(0.0, -2.0), 11.0, alpha(EYE, 0.45));
    f.disc(0.0, -2.0, 5.4, OUTLINE);
    f.disc(0.0, -2.0, 4.2, EYE);
    f.disc(0.0, -0.4, 1.9, OUTLINE);
    f.disc(-1.4, -3.4, 1.1, pal::WHITE);
}

fn draw_bullet(pos: Vec2, dir: Vec2, from_player: bool) {
    let f = Frame::facing(pos, dir);
    let color = if from_player { SHELL } else { BOLT };
    let clear = alpha(color, 0.0);
    f.quad_grad((-2.5, -20.0), (2.5, -20.0), (3.2, 0.0), (-3.2, 0.0), [clear, clear, alpha(color, 0.8), alpha(color, 0.8)]);
    art::glow(pos, 11.0, alpha(color, 0.55));
    if from_player {
        f.capsule(0.0, -4.0, 0.0, 3.0, 5.5, color);
        f.capsule(0.0, -2.0, 0.0, 3.0, 2.6, pal::WHITE);
    } else {
        f.disc(0.0, 0.0, 4.4, color);
        f.disc(0.0, 0.5, 2.3, EYE);
    }
}

/// A drone beaming in: `k` runs 0..1.
fn draw_arrival(p: Vec2, k: f32, color: Color) {
    let fade = 1.0 - k;
    art::vgrad(p.x - 13.0 * fade, p.y - 60.0, 26.0 * fade, 78.0, alpha(color, 0.0), alpha(tint(color, 0.5), 0.75 * fade));
    art::ring(p, 30.0 * fade + 4.0, 2.5, alpha(pal::WHITE, fade));
    art::ring(p, 44.0 * fade + 8.0, 2.0, alpha(color, 0.7 * fade));
}

impl ArcadeGame for TankSiege {
    fn id(&self) -> &'static str {
        "tank_siege"
    }

    fn title(&self) -> &'static str {
        "TANK SIEGE"
    }

    fn accent(&self) -> Color {
        pal::GREEN
    }

    fn controls_hint(&self) -> [&'static str; 2] {
        ["WASD / ARROWS: drive", "SPACE: fire, guard the core"]
    }

    fn touch_hint(&self) -> [&'static str; 2] {
        ["D-PAD: drive", "FIRE button, guard the core"]
    }

    fn touch_controls(&self) -> TouchControls {
        TouchControls::Pad
    }

    fn genre(&self) -> Genre {
        Genre::Action
    }

    fn layout(&mut self, _portrait: bool) -> Vec2 {
        vec2(SIZE, SIZE)
    }

    fn reset(&mut self) {
        for (r, row) in MAP.iter().enumerate() {
            for (c, ch) in row.bytes().enumerate() {
                self.grid[r][c] = match ch {
                    b'B' => Tile::Brick,
                    b'S' => Tile::Steel,
                    b'G' => Tile::Bush,
                    b'C' => Tile::Core,
                    _ => Tile::Open,
                };
            }
        }
        self.player = PLAYER_SPAWN;
        self.player_dir = Dir::Up;
        self.reload = 0.0;
        self.shield = 2.0;
        self.lives = 3;
        self.enemies.clear();
        self.bullets.clear();
        self.to_spawn = WAVE_SIZE;
        self.spawn_timer = 0.8;
        self.next_spawn = 0;
        self.wave = 1;
        self.banner = 2.0;
        self.score = 0;
        self.status = Status::Running;
        self.recoil = 0.0;
        self.arrivals.clear();
        self.ended = 0.0;
        self.fx.clear();
    }

    fn update(&mut self, dt: f32, input: &Input) {
        self.clock += dt;
        self.fx.update(dt);
        self.banner = (self.banner - dt).max(0.0);
        self.recoil = (self.recoil - dt * 6.0).max(0.0);
        for a in &mut self.arrivals {
            a.1 += dt;
        }
        self.arrivals.retain(|a| a.1 < 0.5);
        if self.status != Status::Running {
            // The wreck keeps smoking while the game-over panel comes up.
            let before = self.ended;
            self.ended += dt;
            if (before * 9.0) as u32 != (self.ended * 9.0) as u32 && self.ended < 3.0 {
                let at = if self.grid[12][6] == Tile::Core { self.player } else { CORE_POS };
                self.fx.smoke(at, alpha(SEAM, 0.8), 1, 12.0);
                self.fx.burst(at, BOLT, 1, 90.0);
            }
            return;
        }
        self.spawn_enemies(dt);
        self.update_player(dt, input);
        self.update_enemies(dt);
        self.update_bullets(dt);

        if self.status == Status::Running && self.to_spawn == 0 && self.enemies.is_empty() {
            self.wave += 1;
            self.score += 250;
            self.to_spawn = WAVE_SIZE;
            self.spawn_timer = 1.5;
            self.banner = 2.0;
            self.fx.popup(vec2(SIZE / 2.0, SIZE / 2.0 + 60.0), crate::i18n::filled(S::WaveClear, &[250]), pal::GREEN);
            self.fx.flash(pal::GREEN, 0.3);
        }
    }

    fn draw(&self) {
        let t = self.clock;
        draw_floor(N, N);

        // Painted markings: a hazard box round the core and the arrival pads.
        let yard = Rect::new(5.0 * TILE - 4.0, 11.0 * TILE - 4.0, 3.0 * TILE + 8.0, 2.0 * TILE + 8.0);
        for i in 0..14 {
            let x = yard.x + i as f32 * (yard.w / 14.0);
            art::rect(x, yard.y, yard.w / 28.0, 3.0, alpha(HAZARD, 0.55));
        }
        for i in 0..10 {
            let y = yard.y + i as f32 * (yard.h / 10.0);
            art::rect(yard.x, y, 3.0, yard.h / 20.0, alpha(HAZARD, 0.55));
            art::rect(yard.right() - 3.0, y, 3.0, yard.h / 20.0, alpha(HAZARD, 0.55));
        }
        for (i, p) in ENEMY_SPAWNS.iter().enumerate() {
            let next = self.to_spawn > 0 && self.next_spawn % ENEMY_SPAWNS.len() == i;
            draw_pad(*p, next, t);
        }
        for s in [-1.0, 1.0] {
            let x = PLAYER_SPAWN.x + s * 15.0;
            art::rect(x - 1.5, PLAYER_SPAWN.y - 15.0, 3.0, 9.0, alpha(HULL, 0.4));
            art::rect(x - 1.5, PLAYER_SPAWN.y + 6.0, 3.0, 9.0, alpha(HULL, 0.4));
        }

        for r in 0..N {
            for c in 0..N {
                let (x, y) = (c as f32 * TILE, r as f32 * TILE);
                match self.grid[r][c] {
                    Tile::Open => {}
                    Tile::Bush => draw_vent(x, y),
                    Tile::Brick => draw_container(x, y, crate_color(r, c), hash2(c as u32 + 9, r as u32)),
                    Tile::Steel => draw_bulkhead(x, y),
                    Tile::Core => draw_core(vec2(x + TILE / 2.0, y + TILE / 2.0), t),
                }
            }
        }
        if self.grid[12][6] != Tile::Core {
            draw_core_wreck(CORE_POS, t);
        }

        if self.status == Status::Running || self.lives > 0 {
            let flash = self.shield > 0.0 && (t * 14.0).sin() > 0.0;
            draw_tank(self.player, self.player_dir.vec(), self.tread, self.recoil, flash, t);
            if self.shield > 0.0 {
                draw_shield(self.player, t);
            }
        } else {
            art::disc(self.player, 17.0, alpha(OUTLINE, 0.75));
            art::disc(self.player, 9.0, hex(0x2a1a14));
        }
        let foe = self.foe_color();
        for e in &self.enemies {
            draw_drone(e.pos, e.dir.vec(), foe, e.pos.x * 0.07 + e.pos.y * 0.05, t);
        }
        for a in &self.arrivals {
            draw_arrival(a.0, a.1 / 0.5, foe);
        }
        for b in &self.bullets {
            draw_bullet(b.pos, b.dir.vec(), b.from_player);
        }

        // Steam is drawn last so it hides whatever drives under it.
        for r in 0..N {
            for c in 0..N {
                if self.grid[r][c] == Tile::Bush {
                    draw_steam(c as f32 * TILE, r as f32 * TILE, (r * N + c) as u32, t);
                }
            }
        }

        self.fx.draw();
        self.fx.draw_popups(24.0);
        art::frame_lines(Rect::new(0.0, 0.0, SIZE, SIZE), 3.0, OUTLINE);

        if self.banner > 0.0 && self.status == Status::Running {
            let a = self.banner.min(1.0);
            let y = SIZE / 2.0 - 30.0 + 30.0 * drop_in((2.0 - self.banner) / 0.35);
            label(format_args!("{} {}", tr(S::Wave), self.wave), |s| banner(s, None, SIZE / 2.0, y, SIZE, 56.0, pal::GREEN, a));
        }
        if self.status == Status::Lost {
            let k = ease_out(self.ended / 0.6);
            art::rect(0.0, 0.0, SIZE, SIZE, alpha(OUTLINE, 0.45 * k));
            let line = tr(if self.core_standing() { S::TankLost } else { S::CoreBreached });
            banner(line, None, SIZE / 2.0, 170.0 + 50.0 * drop_in(self.ended / 0.5), SIZE, 48.0, pal::RED, k);
        }
        self.fx.draw_flash(vec2(SIZE, SIZE));
    }

    fn shake(&self) -> Vec2 {
        self.fx.offset()
    }

    fn preview_height(&self) -> f32 {
        TILE * 4.0
    }

    fn preview(&self, t: f32, w: f32) {
        // One loop: the tank fires, the shell crosses the floor, the drone
        // bursts, and a new one beams in.
        const LOOP: f32 = 4.0;
        const FIRE: f32 = 0.7;
        let tau = t % LOOP;
        let cols = (w / TILE).ceil() as usize;
        let lane = TILE * 2.0;
        let tank = vec2(TILE * 1.5 + 6.0 * (t * 1.3).sin(), lane);
        let drone = vec2(w - TILE * 1.3, lane);
        let flight = (drone.x - tank.x - 40.0) / BULLET_SPEED;
        let hit = FIRE + flight;

        draw_floor(cols, 4);
        draw_pad(drone, tau > hit + 1.0 && tau < hit + 1.7, t);
        let mid = (cols / 2) as f32 * TILE;
        draw_vent(mid, TILE * 3.0);
        draw_container(mid - TILE, 0.0, crate_color(1, 2), 0.9);
        draw_container(mid, 0.0, crate_color(3, 1), 0.2);
        draw_bulkhead(mid + TILE, 0.0);
        draw_core(vec2(TILE * 0.5, TILE * 3.5), t);

        let recoil = (1.0 - (tau - FIRE) * 6.0).clamp(0.0, 1.0) * (tau >= FIRE) as u8 as f32;
        draw_tank(tank, Vec2::X, t * 20.0, recoil, false, t);
        if tau >= FIRE && tau < hit {
            draw_bullet(tank + vec2(20.0 + (tau - FIRE) * BULLET_SPEED, 0.0), Vec2::X, true);
        }
        let back = hit + 1.7;
        if tau < hit || tau >= back {
            draw_drone(drone, -Vec2::X, FOE[0], 0.0, t);
        }
        boom(drone, (tau - hit) / 0.55, FOE[0], 26.0);
        if tau >= back {
            draw_arrival(drone, (tau - back) / 0.5, FOE[0]);
        }
        draw_steam(mid, TILE * 3.0, 5, t);
    }

    fn score(&self) -> u32 {
        self.score
    }

    fn status(&self) -> Status {
        self.status
    }

    fn hud_stats(&self, out: &mut Vec<Stat>) {
        out.extend([
            Stat::Lives(self.lives),
            Stat::Stage(S::Wave, self.wave),
            Stat::Count(S::Foes, self.to_spawn + self.enemies.len() as u32),
        ]);
    }

    fn end_reason(&self, out: &mut String) {
        if self.status == Status::Lost {
            let why = if self.core_standing() { S::WhyTankLost } else { S::WhyCoreLost };
            fill(out, tr(why), &[self.wave]);
        }
    }

    /// Positions in tiles: `p x y` for the player, then `e x y` per enemy.
    fn probe(&self, out: &mut String) {
        for (tag, p) in std::iter::once(("p", self.player)).chain(self.enemies.iter().map(|e| ("e", e.pos))) {
            let _ = write!(out, "{} {:.2} {:.2};", tag, p.x / TILE, p.y / TILE);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tile_center(row: usize, col: usize) -> Vec2 {
        vec2(col as f32 * TILE + TILE / 2.0, row as f32 * TILE + TILE / 2.0)
    }

    fn find(game: &TankSiege, tile: Tile) -> (usize, usize) {
        for r in 0..N {
            for c in 0..N {
                if game.grid[r][c] == tile {
                    return (r, c);
                }
            }
        }
        panic!("map has no such tile");
    }

    fn shoot_at(game: &mut TankSiege, row: usize, col: usize, from_player: bool) {
        game.bullets.push(Bullet {
            pos: tile_center(row, col),
            dir: Dir::Up,
            from_player,
        });
        game.update_bullets(0.0);
    }

    #[test]
    fn map_is_13_by_13_with_one_core_on_the_bottom_row() {
        assert!(MAP.iter().all(|row| row.len() == N));
        let cores: usize = MAP.iter().map(|r| r.matches('C').count()).sum();
        assert_eq!(cores, 1);
        assert!(MAP[N - 1].contains('C'));
    }

    #[test]
    fn bullets_break_brick_but_not_steel() {
        let mut game = TankSiege::new();
        let (br, bc) = find(&game, Tile::Brick);
        shoot_at(&mut game, br, bc, true);
        assert!(game.grid[br][bc] == Tile::Open);
        assert!(game.bullets.is_empty());

        let (sr, sc) = find(&game, Tile::Steel);
        shoot_at(&mut game, sr, sc, true);
        assert!(game.grid[sr][sc] == Tile::Steel);
        assert!(game.bullets.is_empty());
    }

    #[test]
    fn bullets_fly_through_bush() {
        let mut game = TankSiege::new();
        let (r, c) = find(&game, Tile::Bush);
        shoot_at(&mut game, r, c, true);
        assert_eq!(game.bullets.len(), 1);
    }

    #[test]
    fn enemy_fire_on_the_core_ends_the_game_but_friendly_fire_does_not() {
        let mut game = TankSiege::new();
        let (r, c) = find(&game, Tile::Core);
        shoot_at(&mut game, r, c, true);
        assert_eq!(game.status(), Status::Running);
        shoot_at(&mut game, r, c, false);
        assert_eq!(game.status(), Status::Lost);
    }

    #[test]
    fn shooting_an_enemy_scores_and_removes_it() {
        let mut game = TankSiege::new();
        game.enemies.push(Enemy {
            pos: tile_center(0, 3),
            dir: Dir::Down,
            think: 1.0,
            reload: 1.0,
        });
        shoot_at(&mut game, 0, 3, true);
        assert!(game.enemies.is_empty());
        assert_eq!(game.score(), 100);
    }

    #[test]
    fn three_hits_cost_all_lives() {
        let mut game = TankSiege::new();
        game.shield = 0.0;
        for expected in [Status::Running, Status::Running, Status::Lost] {
            game.shield = 0.0;
            game.bullets.push(Bullet {
                pos: game.player,
                dir: Dir::Down,
                from_player: false,
            });
            game.update_bullets(0.0);
            assert_eq!(game.status(), expected);
        }
        assert_eq!(game.lives, 0);
    }

    #[test]
    fn two_hits_in_one_frame_on_the_last_life_leave_zero_lives() {
        let mut game = TankSiege::new();
        game.shield = 0.0;
        game.lives = 1;
        for _ in 0..2 {
            game.bullets.push(Bullet {
                pos: game.player,
                dir: Dir::Down,
                from_player: false,
            });
        }
        game.update_bullets(0.0);
        assert_eq!(game.status(), Status::Lost);
        assert_eq!(game.lives, 0);
        assert!(game.bullets.is_empty());
    }

    #[test]
    fn tanks_are_stopped_by_walls_and_the_arena_edge() {
        let game = TankSiege::new();
        // Player spawn is on the bottom row: it cannot drive further down.
        assert_eq!(step(&game.grid, PLAYER_SPAWN, Dir::Down, 10.0, &[]), None);
        // The tile to its right is brick.
        assert!(game.grid[12][5] == Tile::Brick);
        assert_eq!(step(&game.grid, PLAYER_SPAWN, Dir::Right, 10.0, &[]), None);
        assert!(step(&game.grid, PLAYER_SPAWN, Dir::Up, 10.0, &[]).is_some());
    }

    #[test]
    fn a_wave_spawns_four_enemies_from_the_top_row() {
        let mut game = TankSiege::new();
        // Enemies drive off their spawn point, which frees it for the next.
        for _ in 0..400 {
            game.spawn_enemies(0.05);
            game.update_enemies(0.05);
        }
        assert_eq!(game.enemies.len(), WAVE_SIZE as usize);
        assert_eq!(game.to_spawn, 0);
        assert!(ENEMY_SPAWNS.iter().all(|p| p.y < TILE), "spawn points are on the top row");
    }
}
