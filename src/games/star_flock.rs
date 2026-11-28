//! Star Flock: a glider slides along the bottom and fires on its own while a
//! flock of 24 space creatures sweeps overhead and spits spores.
//!
//! Theme: deep space. Three layers of stars drift past a ringed planet and
//! slow nebula clouds; each row of the flock is its own species.

use super::{ArcadeGame, Genre, Input, Stat, Status, TouchControls};
use crate::i18n::{fill, tr, S};
use crate::art::{self, ease_back, ease_out, hash, hex, tint, Frame, WORLD};
use crate::common::*;
use crate::sound::{self, Sfx};
use macroquad::prelude::*;
use std::f32::consts::{PI, TAU};

const FIELD: Vec2 = Vec2::new(600.0, 700.0);
const FLOCK_ROWS: usize = 4;
const FLOCK_COLS: usize = 6;
const SPACING: Vec2 = Vec2::new(78.0, 58.0);
const SHIP_Y: f32 = 648.0;
const SHIP_SPEED: f32 = 390.0;
const DRAG_SPEED: f32 = 760.0;
const BEAM_SPEED: f32 = 640.0;
const FIRE_INTERVAL: f32 = 0.27;
const ENEMY_RADIUS: f32 = 20.0;
const MAX_SHOT_LEVEL: u32 = 3;

const SPACE_TOP: Color = hex(0x060a1e);
const SPACE_LOW: Color = hex(0x1c1036);
const INK: Color = hex(0x0a0b1c);
const SHIP: Color = hex(0xf0f6ff);
const SHIP_SHADE: Color = hex(0xb4c8e2);
const SHIP_TRIM: Color = hex(0x1d8fd0);
const BEAM: Color = hex(0x58e8ff);
const FLAME: Color = hex(0xff8a2a);
const CELL_GREEN: Color = hex(0x39d98a);
const SPORE: Color = hex(0xff4a52);
const ROW_COLORS: [Color; FLOCK_ROWS] = [hex(0xff5fb5), hex(0xffa23a), hex(0x9be04a), hex(0xa77bff)];

struct Enemy {
    row: usize,
    col: usize,
    phase: f32,
}

struct Beam {
    pos: Vec2,
    vel: Vec2,
}

pub struct StarFlock {
    ship_x: f32,
    lives: u32,
    shot_level: u32,
    fire_timer: f32,
    shield: f32,
    enemies: Vec<Enemy>,
    beams: Vec<Beam>,
    spores: Vec<Beam>,
    pickups: Vec<Vec2>,
    spore_timer: f32,
    wave: u32,
    banner: f32,
    clock: f32,
    score: u32,
    status: Status,
    // Presentation only.
    /// -1..1: how far the glider leans into its slide.
    bank: f32,
    ended: f32,
    /// Scratch buffers reused every frame by `update`.
    positions: Vec<Vec2>,
    killed: Vec<bool>,
    fx: Fx,
}

fn row_color(row: usize) -> Color {
    ROW_COLORS[row % FLOCK_ROWS]
}

impl StarFlock {
    pub fn new() -> Self {
        let mut game = Self {
            ship_x: FIELD.x / 2.0,
            lives: 3,
            shot_level: 1,
            fire_timer: 0.0,
            shield: 0.0,
            enemies: Vec::new(),
            beams: Vec::new(),
            spores: Vec::new(),
            pickups: Vec::new(),
            spore_timer: 1.5,
            wave: 1,
            banner: 0.0,
            clock: 0.0,
            score: 0,
            status: Status::Running,
            bank: 0.0,
            ended: 0.0,
            positions: Vec::new(),
            killed: Vec::new(),
            fx: Fx::default(),
        };
        game.reset();
        game
    }

    fn spawn_flock(&mut self) {
        self.enemies.clear();
        for row in 0..FLOCK_ROWS {
            for col in 0..FLOCK_COLS {
                self.enemies.push(Enemy {
                    row,
                    col,
                    phase: rnd(0.0, 6.28),
                });
            }
        }
        self.banner = 2.0;
        self.spore_timer = 1.5;
    }

    /// Where a flock member is right now: its slot in the formation plus the
    /// side-to-side sweep and a small bob.
    fn enemy_pos(&self, e: &Enemy) -> Vec2 {
        let rate = 0.85 + self.wave as f32 * 0.08;
        let sweep = 96.0 * (self.clock * rate).sin();
        let origin = vec2(
            (FIELD.x - (FLOCK_COLS - 1) as f32 * SPACING.x) / 2.0,
            84.0 + (self.wave.min(8) - 1) as f32 * 14.0,
        );
        origin
            + vec2(e.col as f32 * SPACING.x, e.row as f32 * SPACING.y)
            + vec2(sweep, 7.0 * (self.clock * 2.2 + e.phase).sin())
    }

    fn fire(&mut self) {
        let muzzle = vec2(self.ship_x, SHIP_Y - 22.0);
        let up = vec2(0.0, -BEAM_SPEED);
        let shots: &[(f32, f32)] = match self.shot_level {
            1 => &[(0.0, 0.0)],
            2 => &[(-11.0, 0.0), (11.0, 0.0)],
            _ => &[(-15.0, -70.0), (0.0, 0.0), (15.0, 70.0)],
        };
        for &(offset, drift) in shots {
            self.beams.push(Beam {
                pos: muzzle + vec2(offset, 0.0),
                vel: up + vec2(drift, 0.0),
            });
        }
        self.fx.puff(Bit::Dot, muzzle + vec2(0.0, -4.0), vec2(0.0, -60.0), 0.08, 7.0, alpha(BEAM, 0.9));
        sound::play_with(Sfx::Shoot, 0.55, 1.5);
    }

    fn hit_ship(&mut self) {
        let ship = vec2(self.ship_x, SHIP_Y);
        self.fx.explosion(ship, BEAM, 28.0);
        self.fx.shake(9.0);
        self.fx.flash(SPORE, 0.7);
        sound::play(Sfx::Hit);
        self.lives -= 1;
        self.shot_level = (self.shot_level - 1).max(1);
        self.shield = 2.0;
        if self.lives == 0 {
            self.status = Status::Lost;
            self.fx.explosion(ship, FLAME, 44.0);
            self.fx.shards(ship, SHIP, 14, 320.0);
            self.fx.shake(16.0);
        }
    }
}

// ---------------------------------------------------------------------------
// Scenery
// ---------------------------------------------------------------------------

/// Nebula, planet and three layers of drifting stars.
fn draw_space(w: f32, h: f32, t: f32) {
    art::vgrad(0.0, 0.0, w, h, SPACE_TOP, SPACE_LOW);
    for (i, (color, size)) in [(hex(0x2a6fd8), 0.55), (hex(0xd83fa0), 0.45), (hex(0x2fc9a8), 0.4)].into_iter().enumerate() {
        let drift = (hash(i as u32 + 5) * h * 2.0 + t * (5.0 + i as f32 * 2.0)) % (h * 2.0) - h * 0.5;
        let x = w * (0.2 + 0.3 * i as f32) + (t * 0.1 + i as f32).sin() * 30.0;
        art::glow(vec2(x, drift), h * size, alpha(color, 0.2));
    }
    // A ringed planet low on one side; the ring passes behind, then in front.
    let planet = vec2(w * 0.84, h * 0.3);
    let body = hex(0x3a4fae);
    let ring = WORLD.sub(planet.x, planet.y, -0.4, 1.0, 0.28);
    ring.arc(0.0, 0.0, 62.0, 9.0, PI, TAU, alpha(hex(0xc9b8ff), 0.55));
    art::glow(planet, 70.0, alpha(body, 0.3));
    art::disc(planet, 36.0, shade(body, 0.55));
    art::disc(planet + vec2(-5.0, -5.0), 30.0, body);
    WORLD.ellipse(planet.x - 4.0, planet.y - 12.0, 24.0, 5.0, alpha(tint(body, 0.4), 0.5));
    WORLD.ellipse(planet.x - 2.0, planet.y + 8.0, 28.0, 4.0, alpha(shade(body, 0.6), 0.6));
    ring.arc(0.0, 0.0, 62.0, 9.0, 0.0, PI, alpha(hex(0xc9b8ff), 0.75));
    ring.arc(0.0, 0.0, 52.0, 3.0, 0.0, PI, alpha(hex(0x8f7ad8), 0.6));
    // Near stars are bigger, brighter and faster.
    for i in 0..84u32 {
        let layer = (i % 3) as f32;
        let speed = 10.0 + layer * layer * 14.0;
        let p = vec2(hash(i * 3 + 1) * w, (hash(i * 3 + 2) * h + t * speed) % h);
        let twinkle = 0.55 + 0.45 * (t * (1.5 + hash(i)) + i as f32).sin();
        let c = if i % 7 == 0 { hex(0xffe9b0) } else { pal::WHITE };
        art::disc(p, 0.8 + layer * 0.55, alpha(c, (0.35 + layer * 0.3) * twinkle));
        if layer > 1.5 {
            art::seg(p, p - vec2(0.0, 7.0), 1.0, alpha(c, 0.15));
        }
    }
}

// ---------------------------------------------------------------------------
// Sprites
// ---------------------------------------------------------------------------

/// The glider, nose up, drawn through `f`. `flash` paints it for the
/// post-hit shield blink.
fn draw_glider(f: &Frame, flash: bool, t: f32) {
    let (hull, shade_c, trim) = if flash { (pal::WHITE, hex(0xd8f6ff), BEAM) } else { (SHIP, SHIP_SHADE, SHIP_TRIM) };
    // Engine flame.
    let len = 13.0 + 4.0 * (t * 31.0).sin();
    art::glow(f.p(0.0, 20.0), 20.0, alpha(FLAME, 0.6));
    f.tri((-5.5, 13.0), (5.5, 13.0), (0.0, 13.0 + len), FLAME);
    f.tri((-2.8, 13.0), (2.8, 13.0), (0.0, 13.0 + len * 0.6), hex(0xfff2b0));
    // Swept wings with a stripe and a blinking tip light.
    for s in [-1.0, 1.0] {
        f.quad((s * 5.0, -4.0), (s * 31.0, 12.5), (s * 28.0, 20.0), (s * 5.0, 15.0), INK);
        f.quad((s * 6.0, 0.0), (s * 27.5, 13.0), (s * 25.5, 17.2), (s * 6.0, 12.5), trim);
        f.quad((s * 6.0, 0.0), (s * 27.5, 13.0), (s * 26.6, 14.6), (s * 6.0, 4.0), tint(trim, 0.4));
        f.quad((s * 13.0, 6.4), (s * 17.0, 9.0), (s * 16.4, 14.4), (s * 12.4, 13.4), alpha(pal::WHITE, 0.85));
        let lit = (t * 3.0 + s).sin() > 0.0;
        if lit {
            art::glow(f.p(s * 27.0, 15.0), 8.0, alpha(SPORE, 0.7));
        }
        f.disc(s * 27.0, 15.0, 1.9, if lit { hex(0xffb0b0) } else { INK });
    }
    // Fuselage, lit from the left.
    f.poly(&[(0.0, -27.0), (9.6, 5.5), (8.0, 16.0), (-8.0, 16.0), (-9.6, 5.5)], INK);
    f.poly(&[(0.0, -23.0), (7.6, 6.0), (6.0, 14.0), (-6.0, 14.0), (-7.6, 6.0)], hull);
    f.poly(&[(0.0, -23.0), (7.6, 6.0), (6.0, 14.0), (0.0, 14.0)], shade_c);
    f.tri((0.0, -23.0), (-2.6, -15.0), (2.6, -15.0), trim);
    f.rrect(-5.0, 11.0, 10.0, 5.0, 1.5, INK);
    // Canopy.
    f.ellipse(0.0, -3.5, 3.9, 7.4, INK);
    f.ellipse(0.0, -3.5, 2.7, 6.0, hex(0x16306a));
    f.ellipse(-0.8, -6.0, 0.9, 2.2, BEAM);
}

fn draw_shield(p: Vec2, t: f32) {
    let r = 34.0 + (t * 7.0).sin();
    art::glow(p, r + 10.0, alpha(BEAM, 0.15));
    art::ring(p, r, 1.5, alpha(pal::WHITE, 0.5));
    for i in 0..3 {
        let a = t * 3.5 + i as f32 * TAU / 3.0;
        WORLD.arc(p.x, p.y, r, 3.0, a, a + 1.0, alpha(BEAM, 0.9));
    }
}

/// One member of the flock. Each row is a different species.
fn draw_creature(row: usize, p: Vec2, t: f32) {
    let c = row_color(row);
    art::glow(p, 34.0, alpha(c, 0.2));
    match row % FLOCK_ROWS {
        // Lantern jelly: a pulsing bell trailing four feelers.
        0 => {
            let pulse = (t * 4.0).sin();
            for i in 0..4 {
                let x = (i as f32 - 1.5) * 6.4;
                let mut from = vec2(p.x + x, p.y + 5.0);
                for joint in 1..=3 {
                    let sway = (t * 5.0 + i as f32 * 0.9 + joint as f32 * 0.8).sin() * 2.6 * joint as f32 * 0.5;
                    let to = vec2(p.x + x + sway, p.y + 5.0 + joint as f32 * (6.0 + pulse));
                    art::capsule(from, to, 2.6 - joint as f32 * 0.4, tint(c, 0.35));
                    from = to;
                }
            }
            let f = Frame::stretched(p, 0.0, 1.0 - pulse * 0.06, 1.0 + pulse * 0.08);
            f.half(0.0, 4.0, 18.0, 17.0, true, INK);
            for x in [-12.0f32, -4.0, 4.0, 12.0] {
                f.disc(x, 4.5, 5.8, INK);
            }
            f.half(0.0, 4.0, 16.4, 15.4, true, c);
            for x in [-12.0f32, -4.0, 4.0, 12.0] {
                f.disc(x, 4.5, 4.2, shade(c, 0.8));
            }
            f.half(0.0, 2.0, 11.0, 10.0, true, tint(c, 0.35));
            f.ellipse(-7.0, -7.0, 3.2, 1.8, alpha(pal::WHITE, 0.6));
            f.disc(-5.4, -1.5, 3.5, pal::WHITE);
            f.disc(5.4, -1.5, 3.5, pal::WHITE);
            f.disc(-5.4, -0.5, 1.8, INK);
            f.disc(5.4, -0.5, 1.8, INK);
        }
        // Prism moth: two pairs of beating wings with eye spots.
        1 => {
            let beat = 0.5 + 0.5 * (t * 9.0).sin().abs();
            let f = Frame::at(p);
            for s in [-1.0, 1.0] {
                let wing = f.sub(s * 2.0, 0.0, 0.0, s * beat, 1.0);
                wing.ellipse(11.0, -5.0, 12.4, 10.2, INK);
                wing.ellipse(9.0, 7.5, 9.0, 7.0, INK);
                wing.ellipse(9.0, 7.5, 7.4, 5.4, shade(c, 0.72));
                wing.ellipse(11.0, -5.0, 10.8, 8.6, c);
                wing.ellipse(10.0, -7.5, 7.0, 3.4, tint(c, 0.4));
                wing.disc(13.5, -4.0, 3.8, hex(0xfff0c8));
                wing.disc(13.5, -4.0, 2.0, hex(0x5a2a6e));
                wing.disc(9.5, 8.0, 1.6, hex(0xfff0c8));
            }
            let fur = hex(0x6b3d2a);
            f.capsule(0.0, -7.0, 0.0, 10.0, 9.4, INK);
            f.capsule(0.0, -7.0, 0.0, 10.0, 6.6, fur);
            f.rect(-3.3, 0.0, 6.6, 2.2, hex(0xfff0c8));
            f.rect(-3.3, 5.0, 6.6, 2.2, hex(0xfff0c8));
            f.disc(0.0, -10.0, 5.0, INK);
            f.disc(0.0, -10.0, 3.7, tint(fur, 0.2));
            f.disc(-1.6, -10.5, 1.0, pal::WHITE);
            f.disc(1.6, -10.5, 1.0, pal::WHITE);
            for s in [-1.0, 1.0] {
                f.capsule(s * 1.8, -13.5, s * 7.0, -20.0, 1.3, INK);
                f.disc(s * 7.0, -20.0, 1.8, c);
            }
        }
        // Puff comet: a spiny ball with one big eye that swells and shrinks.
        2 => {
            let swell = 1.0 + 0.09 * (t * 3.0).sin();
            let f = Frame::new(p, 0.0, swell);
            f.star(0.0, 0.0, 21.0, 13.0, 10, t * 0.5, INK);
            f.star(0.0, 0.0, 19.0, 12.0, 10, t * 0.5, shade(c, 0.7));
            f.disc(0.0, 0.0, 14.0, INK);
            f.disc(0.0, 0.0, 12.4, c);
            f.ellipse(0.0, 5.0, 8.4, 5.6, tint(c, 0.4));
            f.disc(0.0, -2.0, 6.6, INK);
            f.disc(0.0, -2.0, 5.6, pal::WHITE);
            f.disc((t * 1.3).sin() * 1.6, -0.6, 2.9, INK);
            f.disc(-1.6, -3.6, 1.2, pal::WHITE);
            f.disc(0.0, 8.0, 1.8, INK);
        }
        // Orbiter: a cyclops core circled by three moons on a tilted ring.
        _ => {
            let orbit = Frame::new(p, 0.35, 1.0);
            let moon = |i: usize| {
                let a = t * 3.0 + i as f32 * TAU / 3.0;
                (a.sin() < 0.0, orbit.p(a.cos() * 20.0, a.sin() * 7.0))
            };
            let tilted = orbit.sub(0.0, 0.0, 0.0, 1.0, 0.35);
            tilted.arc(0.0, 0.0, 20.0, 1.6, PI, TAU, alpha(tint(c, 0.4), 0.7));
            for i in 0..3 {
                let (behind, at) = moon(i);
                if behind {
                    art::disc(at, 3.8, INK);
                    art::disc(at, 2.6, shade(c, 0.75));
                }
            }
            let f = Frame::at(p);
            f.disc(0.0, 0.0, 12.2, INK);
            f.disc(0.0, 0.0, 10.6, c);
            f.ellipse(1.5, 3.0, 8.0, 6.0, shade(c, 0.75));
            f.ellipse(-3.5, -5.5, 3.6, 2.0, tint(c, 0.5));
            f.ellipse(0.0, 0.0, 6.4, 5.0, INK);
            f.ellipse(0.0, 0.0, 5.4, 4.0, pal::WHITE);
            let look = (t * 1.7).sin() * 1.8;
            f.disc(look, 0.3, 2.8, BEAM);
            f.disc(look, 0.3, 1.4, INK);
            tilted.arc(0.0, 0.0, 20.0, 1.6, 0.0, PI, alpha(tint(c, 0.4), 0.9));
            for i in 0..3 {
                let (behind, at) = moon(i);
                if !behind {
                    art::disc(at, 4.2, INK);
                    art::disc(at, 3.0, tint(c, 0.45));
                }
            }
        }
    }
}

fn draw_beam(pos: Vec2, vel: Vec2) {
    let f = Frame::facing(pos, -vel.normalize_or_zero());
    art::glow(pos, 12.0, alpha(BEAM, 0.5));
    f.capsule(0.0, 0.0, 0.0, 17.0, 8.0, alpha(BEAM, 0.3));
    f.capsule(0.0, 0.0, 0.0, 16.0, 4.4, BEAM);
    f.capsule(0.0, 0.0, 0.0, 11.0, 1.8, pal::WHITE);
}

fn draw_spore(pos: Vec2, vel: Vec2, t: f32) {
    for i in 1..=3 {
        let p = pos - vel * 0.028 * i as f32;
        art::disc(p, 4.6 - i as f32, alpha(SPORE, 0.5 - 0.13 * i as f32));
    }
    art::glow(pos, 14.0, alpha(SPORE, 0.6));
    for i in 0..3 {
        let a = t * 7.0 + pos.x * 0.1 + i as f32 * TAU / 3.0;
        art::disc(pos + vec2(a.cos(), a.sin()) * 3.4, 3.4, SPORE);
    }
    art::disc(pos, 3.4, hex(0xffd84a));
    art::disc(pos + vec2(-1.0, -1.0), 1.2, pal::WHITE);
}

/// A power cell tumbling as it falls.
fn draw_cell(p: Vec2, t: f32) {
    let turn = (t * 4.0 + p.x * 0.05).cos();
    let p = p + vec2(0.0, (t * 5.0).sin() * 2.0);
    art::glow(p, 26.0, alpha(CELL_GREEN, 0.45));
    art::ring(p, 17.0 + (t * 6.0).sin() * 1.5, 1.5, alpha(CELL_GREEN, 0.6));
    let side = if turn.abs() < 0.12 { 0.12 } else { turn };
    let f = Frame::stretched(p, 0.0, side, 1.0);
    f.rrect(-3.5, -14.0, 7.0, 5.0, 1.5, INK);
    f.rrect(-8.0, -11.0, 16.0, 23.0, 4.5, INK);
    f.rrect_v(-6.4, -9.4, 12.8, 19.8, 3.2, tint(CELL_GREEN, 0.4), shade(CELL_GREEN, 0.75));
    f.rect(-2.2, -12.8, 4.4, 2.6, SHIP_SHADE);
    f.quad((1.6, -7.0), (-4.0, 1.4), (-0.4, 1.4), (-1.8, 7.6), hex(0xfff2b0));
    f.quad((-0.4, 1.4), (3.8, -0.8), (-1.8, 7.6), (-1.8, 7.6), hex(0xfff2b0));
    f.rect(-5.0, -8.0, 1.6, 15.0, alpha(pal::WHITE, 0.45));
}

impl ArcadeGame for StarFlock {
    fn id(&self) -> &'static str {
        "star_flock"
    }

    fn title(&self) -> &'static str {
        "STAR FLOCK"
    }

    fn accent(&self) -> Color {
        pal::CYAN
    }

    fn controls_hint(&self) -> [&'static str; 2] {
        ["A/D or ARROWS: slide", "Auto-fire, grab power cells"]
    }

    fn touch_hint(&self) -> [&'static str; 2] {
        ["DRAG: slide the glider", "Auto-fire, grab power cells"]
    }

    fn touch_controls(&self) -> TouchControls {
        TouchControls::Pointer
    }

    fn genre(&self) -> Genre {
        Genre::Shooter
    }

    fn layout(&mut self, _portrait: bool) -> Vec2 {
        FIELD
    }

    fn reset(&mut self) {
        self.ship_x = FIELD.x / 2.0;
        self.lives = 3;
        self.shot_level = 1;
        self.fire_timer = 0.4;
        self.shield = 1.5;
        self.beams.clear();
        self.spores.clear();
        self.pickups.clear();
        self.wave = 1;
        self.score = 0;
        self.status = Status::Running;
        self.bank = 0.0;
        self.ended = 0.0;
        self.fx.clear();
        self.spawn_flock();
    }

    fn update(&mut self, dt: f32, input: &Input) {
        self.clock += dt;
        self.fx.update(dt);
        self.banner = (self.banner - dt).max(0.0);
        if self.status != Status::Running {
            self.ended += dt;
            return;
        }

        // Ship: keys slide it, a held pointer pulls it towards the finger.
        let before = self.ship_x;
        if input.dx != 0 {
            self.ship_x += input.dx as f32 * SHIP_SPEED * dt;
        } else if input.pointer_down {
            let gap = input.pointer.x - self.ship_x;
            self.ship_x += gap.clamp(-DRAG_SPEED * dt, DRAG_SPEED * dt);
        }
        self.ship_x = self.ship_x.clamp(26.0, FIELD.x - 26.0);
        self.shield = (self.shield - dt).max(0.0);
        let lean = if dt > 0.0 { ((self.ship_x - before) / dt / SHIP_SPEED).clamp(-1.0, 1.0) } else { 0.0 };
        self.bank += (lean - self.bank) * (dt * 10.0).min(1.0);

        self.fire_timer -= dt;
        if self.fire_timer <= 0.0 {
            self.fire_timer = FIRE_INTERVAL;
            self.fire();
        }

        // Beams against the flock.
        for b in &mut self.beams {
            b.pos += b.vel * dt;
        }
        let mut positions = std::mem::take(&mut self.positions);
        let mut killed = std::mem::take(&mut self.killed);
        positions.clear();
        positions.extend(self.enemies.iter().map(|e| self.enemy_pos(e)));
        killed.clear();
        killed.resize(self.enemies.len(), false);
        self.beams.retain(|b| {
            if b.pos.y < -20.0 {
                return false;
            }
            let hit = positions
                .iter()
                .enumerate()
                .position(|(i, p)| !killed[i] && p.distance(b.pos) < ENEMY_RADIUS);
            match hit {
                Some(i) => {
                    killed[i] = true;
                    false
                }
                None => true,
            }
        });
        for i in (0..self.enemies.len()).rev() {
            if killed[i] {
                let e = self.enemies.swap_remove(i);
                let gain = 40 + 20 * (FLOCK_ROWS - e.row) as u32;
                self.fx.explosion(positions[i], row_color(e.row), 20.0);
                self.fx.popup(positions[i], format!("+{gain}"), tint(row_color(e.row), 0.5));
                self.fx.shake(2.0);
                self.score += gain;
                if chance(0.12) {
                    self.pickups.push(positions[i]);
                }
            }
        }
        self.positions = positions;
        self.killed = killed;

        // The flock spits spores, faster each wave.
        self.spore_timer -= dt;
        if self.spore_timer <= 0.0 && !self.enemies.is_empty() {
            self.spore_timer = (0.95 - self.wave as f32 * 0.08).max(0.3) * rnd(0.7, 1.3);
            let shooter = &self.enemies[rnd_index(self.enemies.len())];
            let from = self.enemy_pos(shooter) + vec2(0.0, 16.0);
            let fall = 210.0 + self.wave as f32 * 14.0;
            // Most spores lead towards where the glider is now; the rest scatter.
            let drift = if chance(0.6) {
                ((self.ship_x - from.x) / ((SHIP_Y - from.y) / fall)).clamp(-130.0, 130.0)
            } else {
                rnd(-45.0, 45.0)
            };
            self.spores.push(Beam {
                pos: from,
                vel: vec2(drift, fall),
            });
            self.fx.ring(from, SPORE, 14.0);
        }
        let ship = vec2(self.ship_x, SHIP_Y);
        let mut struck = false;
        self.spores.retain_mut(|s| {
            s.pos += s.vel * dt;
            if s.pos.distance(ship) < 17.0 {
                struck = true;
                return false;
            }
            s.pos.y < FIELD.y + 20.0
        });
        if struck {
            if self.shield <= 0.0 {
                self.hit_ship();
            } else {
                self.fx.ring(ship, pal::WHITE, 40.0);
            }
        }

        // Power cells widen the shot; a full gun turns them into points.
        let mut collected = 0;
        self.pickups.retain_mut(|p| {
            p.y += 135.0 * dt;
            if (p.x - ship.x).abs() < 30.0 && (p.y - ship.y).abs() < 26.0 {
                collected += 1;
                return false;
            }
            p.y < FIELD.y + 20.0
        });
        for _ in 0..collected {
            let note = if self.shot_level < MAX_SHOT_LEVEL {
                self.shot_level += 1;
                tr(S::GunUp)
            } else {
                self.score += 200;
                "+200"
            };
            self.fx.popup(ship - vec2(0.0, 30.0), note.to_owned(), tint(CELL_GREEN, 0.4));
            self.fx.stars(ship, CELL_GREEN, 10, 200.0);
            self.fx.ring(ship, CELL_GREEN, 50.0);
        }

        if self.status == Status::Running && self.enemies.is_empty() {
            self.wave += 1;
            self.score += 300;
            self.fx.popup(vec2(FIELD.x / 2.0, FIELD.y / 2.0 - 20.0), crate::i18n::filled(S::FlockCleared, &[300]), BEAM);
            self.fx.flash(BEAM, 0.3);
            self.spawn_flock();
        }
    }

    fn draw(&self) {
        let t = self.clock;
        draw_space(FIELD.x, FIELD.y, t);

        // A new flock swoops in from above while its banner shows.
        let entry = (1.0 - ease_out((2.0 - self.banner) / 0.7)) * -260.0;
        for e in &self.enemies {
            draw_creature(e.row, self.enemy_pos(e) + vec2(0.0, entry), t + e.phase);
        }
        for b in &self.beams {
            draw_beam(b.pos, b.vel);
        }
        for s in &self.spores {
            draw_spore(s.pos, s.vel, t);
        }
        for p in &self.pickups {
            draw_cell(*p, t);
        }

        if self.lives > 0 {
            let ship = vec2(self.ship_x, SHIP_Y + (t * 2.4).sin() * 1.5);
            let blink = self.shield > 0.0 && (t * 16.0).sin() > 0.0;
            let f = Frame::stretched(ship, self.bank * 0.28, 1.0 - self.bank.abs() * 0.2, 1.0);
            draw_glider(&f, blink, t);
            if self.shield > 0.0 {
                draw_shield(ship, t);
            }
        }

        self.fx.draw();
        self.fx.draw_popups(24.0);

        // Lives and gun level along the bottom edge.
        for i in 0..self.lives {
            draw_glider(&Frame::new(vec2(22.0 + i as f32 * 28.0, FIELD.y - 20.0), 0.0, 0.42), false, 0.0);
        }
        for i in 0..MAX_SHOT_LEVEL {
            let lit = i < self.shot_level;
            let x = FIELD.x - 22.0 - i as f32 * 15.0;
            art::rrect(Rect::new(x - 5.0, FIELD.y - 32.0, 10.0, 22.0), 3.0, INK);
            let c = if lit { CELL_GREEN } else { hex(0x24304a) };
            art::rrect(Rect::new(x - 3.5, FIELD.y - 30.5, 7.0, 19.0), 2.0, c);
            if lit {
                art::glow(vec2(x, FIELD.y - 21.0), 12.0, alpha(CELL_GREEN, 0.4));
            }
        }

        if self.banner > 0.0 && self.status == Status::Running {
            let a = self.banner.min(1.0);
            let y = FIELD.y / 2.0 + 20.0 + 30.0 * drop_in((2.0 - self.banner) / 0.35);
            label(format_args!("{} {}", tr(S::Flock), self.wave), |s| banner(s, None, FIELD.x / 2.0, y, FIELD.x, 52.0, BEAM, a));
        }
        if self.status == Status::Lost {
            let k = ease_out(self.ended / 0.6);
            art::rect(0.0, 0.0, FIELD.x, FIELD.y, alpha(INK, 0.45 * k));
            banner(tr(S::GliderLost), None, FIELD.x / 2.0, 210.0 + 50.0 * drop_in(self.ended / 0.5), FIELD.x, 52.0, SPORE, k);
        }
        self.fx.draw_flash(FIELD);
    }

    fn shake(&self) -> Vec2 {
        self.fx.offset()
    }

    fn preview_height(&self) -> f32 {
        300.0
    }

    fn preview(&self, t: f32, w: f32) {
        // One species pops every few seconds while the glider weaves below.
        const TURN: f32 = 2.4;
        const POP: f32 = 1.1;
        draw_space(w, 300.0, t);
        let target = ((t / TURN) as usize) % FLOCK_ROWS;
        let phase = t % TURN;
        let sweep = (t * 0.9).sin() * 16.0;
        let slot = |i: usize| vec2(w / 2.0 + (i as f32 - 1.5) * 62.0 + sweep, 70.0 + 5.0 * (t * 2.2 + i as f32).sin());
        for i in 0..FLOCK_ROWS {
            if i == target && phase >= POP {
                let back = ease_back((phase - POP - 0.8) / 0.3);
                if back > 0.0 {
                    let p = slot(i) + vec2(0.0, (1.0 - back) * -60.0);
                    draw_creature(i, p, t + i as f32);
                }
                boom(slot(i), (phase - POP) / 0.5, row_color(i), 24.0);
            } else {
                draw_creature(i, slot(i), t + i as f32);
            }
        }
        // The glider steers under whichever creature it is about to hit.
        let aim = slot(target).x;
        let ship = vec2(aim + (t * 2.0).sin() * 6.0, 248.0);
        for k in 0..3 {
            let age = (t * 2.2 + k as f32 / 3.0).fract();
            let y = ship.y - 26.0 - age * 150.0;
            if !(phase >= POP && y < 110.0) {
                draw_beam(vec2(ship.x, y), vec2(0.0, -1.0));
            }
        }
        draw_spore(vec2(w * 0.24, 110.0 + (t * 0.5).fract() * 190.0), vec2(0.0, 210.0), t);
        draw_cell(vec2(w * 0.8, 96.0 + (t * 0.3).fract() * 210.0), t);
        draw_glider(&Frame::stretched(ship, (t * 2.0).cos() * 0.12, 1.0, 1.0), false, t);
    }

    fn score(&self) -> u32 {
        self.score
    }

    fn status(&self) -> Status {
        self.status
    }

    fn hud_stats(&self, out: &mut Vec<Stat>) {
        out.extend([Stat::Lives(self.lives), Stat::Stage(S::Flock, self.wave), Stat::Count(S::Gun, self.shot_level)]);
    }

    fn end_reason(&self, out: &mut String) {
        if self.status == Status::Lost {
            fill(out, tr(S::WhyGliderLost), &[self.wave]);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_flock_has_24_creatures() {
        assert_eq!(StarFlock::new().enemies.len(), 24);
    }

    #[test]
    fn shot_grows_from_one_beam_to_three() {
        let mut game = StarFlock::new();
        for beams in 1..=3 {
            game.shot_level = beams as u32;
            game.beams.clear();
            game.fire();
            assert_eq!(game.beams.len(), beams);
        }
    }

    #[test]
    fn pickups_upgrade_the_gun_then_pay_points() {
        let mut game = StarFlock::new();
        game.fire_timer = 10.0;
        for expected in [2, 3, 3] {
            game.pickups.push(vec2(game.ship_x, SHIP_Y));
            game.update(0.001, &Input::default());
            assert_eq!(game.shot_level, expected);
        }
        assert_eq!(game.score(), 200);
    }

    #[test]
    fn a_beam_destroys_the_creature_it_hits() {
        let mut game = StarFlock::new();
        game.fire_timer = 10.0;
        let target = game.enemy_pos(&game.enemies[0]);
        game.beams.push(Beam {
            pos: target,
            vel: Vec2::ZERO,
        });
        game.update(0.0, &Input::default());
        assert_eq!(game.enemies.len(), 23);
        assert!(game.score() > 0);
        assert!(game.beams.is_empty());
    }

    #[test]
    fn three_spore_hits_end_the_game() {
        let mut game = StarFlock::new();
        game.fire_timer = 1000.0;
        game.spore_timer = 1000.0;
        for expected in [Status::Running, Status::Running, Status::Lost] {
            game.shield = 0.0;
            game.spores.push(Beam {
                pos: vec2(game.ship_x, SHIP_Y),
                vel: Vec2::ZERO,
            });
            game.update(0.0, &Input::default());
            assert_eq!(game.status(), expected);
        }
    }

    #[test]
    fn ship_follows_keys_and_a_held_pointer_and_stays_in_the_field() {
        let mut game = StarFlock::new();
        let start = game.ship_x;
        game.update(0.1, &Input { dx: -1, ..Default::default() });
        assert!(game.ship_x < start);
        let drag = Input {
            pointer: vec2(10_000.0, 0.0),
            pointer_down: true,
            ..Default::default()
        };
        for _ in 0..100 {
            game.update(0.03, &drag);
        }
        assert!(game.ship_x > start && game.ship_x <= FIELD.x);
    }
}
