//! Hook Miner: a winch drone swings a hook over a cavern. Fire the line to
//! grab ore; heavy loads reel in slowly. Reach the level's goal before the
//! countdown ends.
//!
//! Theme: a dusk-lit dig site. A gantry stands on the surface, and below it
//! the cave drops through coloured strata dotted with pebbles and crystals.

use super::{ArcadeGame, Input, Status, TouchControls};
use crate::art::{self, ease_back, ease_out, hash, hash2, hex, mix, tint, Frame, WORLD};
use crate::common::*;
use crate::sound::{self, Sfx};
use macroquad::prelude::*;
use std::f32::consts::TAU;
use std::fmt::Write;

const FIELD: Vec2 = Vec2::new(720.0, 640.0);
const PIVOT: Vec2 = Vec2::new(360.0, 84.0);
const SURFACE_Y: f32 = 118.0;
const REST_LEN: f32 = 44.0;
const SWING_MAX: f32 = 1.25;
const SWING_RATE: f32 = 1.7;
const EXTEND_SPEED: f32 = 560.0;
const EMPTY_REEL_SPEED: f32 = 760.0;
const HOOK_RADIUS: f32 = 9.0;
const LEVEL_TIME: f32 = 45.0;

const SKY_TOP: Color = hex(0x1a1440);
const SKY_MID: Color = hex(0x6a2f73);
const SKY_LOW: Color = hex(0xf3894c);
const RIDGE_FAR: Color = hex(0x4a2c63);
const RIDGE_NEAR: Color = hex(0x26193f);
const SOIL: Color = hex(0x6b4330);
const GRASS: Color = hex(0x5d9c4a);
const STRATA: [Color; 5] = [hex(0x4d2f2c), hex(0x3c2836), hex(0x2b2340), hex(0x1c1b38), hex(0x10112a)];
const GOLD: Color = hex(0xffc531);
const GOLD_DARK: Color = hex(0xb46d14);
const GOLD_LIGHT: Color = hex(0xfff3a8);
const GEM: Color = hex(0xff4fb4);
const GEM_DARK: Color = hex(0x9c1f6c);
const ROCK: Color = hex(0x8a90a6);
const ROCK_DARK: Color = hex(0x4c5066);
const MOSS: Color = hex(0x6fae4f);
const STEEL: Color = hex(0xa9bbd0);
const STEEL_DARK: Color = hex(0x4c5c76);
const HULL: Color = hex(0x35c6c2);
const HULL_DARK: Color = hex(0x14707d);
const ROPE: Color = hex(0xe0c08c);
const ROPE_DARK: Color = hex(0x5e4326);
const LAMP: Color = hex(0xffe9a8);
const OUTLINE: Color = hex(0x140d1f);

#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    BigGold,
    SmallGold,
    Gem,
    Rock,
}

impl Kind {
    fn value(self) -> u32 {
        match self {
            Kind::BigGold => 500,
            Kind::SmallGold => 100,
            Kind::Gem => 600,
            Kind::Rock => 20,
        }
    }

    /// Heavier loads reel in slower: speed = EMPTY_REEL_SPEED / (1 + weight).
    fn weight(self) -> f32 {
        match self {
            Kind::BigGold => 6.0,
            Kind::SmallGold => 1.6,
            Kind::Gem => 0.8,
            Kind::Rock => 8.5,
        }
    }

    fn radius(self) -> f32 {
        match self {
            Kind::BigGold => 34.0,
            Kind::SmallGold => 16.0,
            Kind::Gem => 13.0,
            Kind::Rock => 28.0,
        }
    }

    fn color(self) -> Color {
        match self {
            Kind::BigGold | Kind::SmallGold => GOLD,
            Kind::Gem => GEM,
            Kind::Rock => ROCK,
        }
    }
}

struct Item {
    pos: Vec2,
    kind: Kind,
    spin: f32,
}

enum Hook {
    Swinging,
    Extending,
    /// Reeling back in, carrying the item if one was caught.
    Reeling(Option<Item>),
}

pub struct HookMiner {
    items: Vec<Item>,
    hook: Hook,
    swing_time: f32,
    angle: f32,
    len: f32,
    level: u32,
    target: u32,
    time_left: f32,
    score: u32,
    status: Status,
    banner: f32,
    // Presentation only.
    clock: f32,
    /// 1 with the jaws wide open, 0 clamped shut.
    claw: f32,
    /// Counts down after a load lands, squashing the drone.
    landed: f32,
    ended: f32,
    fx: Fx,
}

/// Points the level adds to the previous level's goal.
fn level_quota(level: u32) -> u32 {
    600 + 250 * (level - 1)
}

impl HookMiner {
    pub fn new() -> Self {
        let mut game = Self {
            items: Vec::new(),
            hook: Hook::Swinging,
            swing_time: 0.0,
            angle: 0.0,
            len: REST_LEN,
            level: 1,
            target: 0,
            time_left: LEVEL_TIME,
            score: 0,
            status: Status::Running,
            banner: 0.0,
            clock: 0.0,
            claw: 1.0,
            landed: 0.0,
            ended: 0.0,
            fx: Fx::default(),
        };
        game.reset();
        game
    }

    fn start_level(&mut self, level: u32) {
        self.level = level;
        self.target += level_quota(level);
        self.time_left = LEVEL_TIME;
        self.hook = Hook::Swinging;
        self.len = REST_LEN;
        self.banner = 2.0;
        self.items.clear();

        let gems = 2 + (level as usize) / 2;
        let mut kinds = vec![Kind::BigGold; 3];
        kinds.extend(vec![Kind::SmallGold; 5]);
        kinds.extend(vec![Kind::Gem; gems.min(6)]);
        kinds.extend(vec![Kind::Rock; 3 + (level as usize).min(4)]);
        for kind in kinds {
            let r = kind.radius();
            for _ in 0..200 {
                let pos = vec2(rnd(r + 12.0, FIELD.x - r - 12.0), rnd(210.0, FIELD.y - r - 12.0));
                let free = self
                    .items
                    .iter()
                    .all(|o| o.pos.distance(pos) > o.kind.radius() + r + 12.0);
                if free {
                    self.items.push(Item {
                        pos,
                        kind,
                        spin: rnd(0.0, 6.0),
                    });
                    break;
                }
            }
        }
    }

    fn direction(&self) -> Vec2 {
        vec2(self.angle.sin(), self.angle.cos())
    }

    fn tip(&self) -> Vec2 {
        PIVOT + self.direction() * self.len
    }

    fn finish_level(&mut self) {
        if self.score >= self.target {
            self.start_level(self.level + 1);
            self.fx.flash(GOLD_LIGHT, 0.6);
            self.fx.stars(PIVOT, GOLD_LIGHT, 18, 260.0);
            sound::play(Sfx::Bonus);
        } else {
            self.status = Status::Lost;
            self.fx.shake(5.0);
        }
    }

    /// Sideways bow of the rope, in field units.
    fn sag(&self) -> f32 {
        match &self.hook {
            // The line trails behind the swing.
            Hook::Swinging => -(self.swing_time * SWING_RATE).cos() * SWING_MAX * SWING_RATE * self.len * 0.07,
            Hook::Extending => (self.clock * 34.0).sin() * 3.0,
            Hook::Reeling(Some(_)) => 0.0,
            Hook::Reeling(None) => (self.clock * 13.0).sin() * 5.0 * (self.len / 400.0).min(1.0),
        }
    }
}

// ---------------------------------------------------------------------------
// Sprites
// ---------------------------------------------------------------------------

/// An irregular nine-sided lump around the frame's origin.
fn lump(f: &Frame, r: f32, seed: u32, rot: f32, c: Color) {
    let mut pts = [(0.0, 0.0); 9];
    for (i, p) in pts.iter_mut().enumerate() {
        let a = rot + i as f32 / 9.0 * TAU;
        let k = r * (0.8 + 0.22 * hash2(seed, i as u32));
        *p = (a.cos() * k, a.sin() * k);
    }
    f.blob(0.0, 0.0, &pts, c);
}

fn draw_item(kind: Kind, pos: Vec2, spin: f32, t: f32) {
    let r = kind.radius();
    let f = Frame::at(pos);
    let seed = (spin * 1000.0) as u32;
    match kind {
        Kind::BigGold | Kind::SmallGold => {
            art::glow(pos, r * 1.9, alpha(GOLD, 0.2));
            lump(&f, r + 2.5, seed, spin, OUTLINE);
            lump(&f, r, seed, spin, GOLD_DARK);
            lump(&Frame::at(pos + vec2(-0.08, -0.1) * r), r * 0.84, seed, spin, GOLD);
            lump(&Frame::at(pos + vec2(-0.24, -0.28) * r), r * 0.42, seed + 7, spin + 1.0, alpha(GOLD_LIGHT, 0.9));
            f.disc(r * 0.34, r * 0.3, r * 0.15, GOLD_DARK);
            f.disc(-r * 0.42, r * 0.36, r * 0.1, GOLD_DARK);
            f.disc(r * 0.05, -r * 0.5, r * 0.08, GOLD_DARK);
            let twinkle = (t * 2.3 + spin * 3.0).sin();
            if twinkle > 0.55 {
                let k = (twinkle - 0.55) / 0.45;
                art::sparkle(pos + vec2(-0.3, -0.36) * r, (6.0 + r * 0.35) * k, t * 1.5, pal::WHITE);
            }
        }
        Kind::Gem => {
            let pulse = 0.5 + 0.5 * (t * 3.0 + spin).sin();
            art::glow(pos, r * 2.4, alpha(GEM, 0.22 + 0.12 * pulse));
            let g = Frame::new(pos, 0.0, r);
            let o = Frame::new(pos, 0.0, r + 2.6);
            let shape = [(-0.62, -0.72), (0.62, -0.72), (1.0, -0.22), (0.0, 1.0), (-1.0, -0.22)];
            o.poly(&shape, OUTLINE);
            g.poly(&shape, GEM);
            g.quad((-0.62, -0.72), (0.62, -0.72), (1.0, -0.22), (-1.0, -0.22), tint(GEM, 0.45));
            g.tri((-1.0, -0.22), (-0.35, -0.22), (0.0, 1.0), GEM);
            g.tri((-0.35, -0.22), (0.35, -0.22), (0.0, 1.0), tint(GEM, 0.22));
            g.tri((0.35, -0.22), (1.0, -0.22), (0.0, 1.0), GEM_DARK);
            g.tri((-0.62, -0.72), (-0.15, -0.72), (-0.35, -0.22), alpha(pal::WHITE, 0.6));
            art::sparkle(pos + vec2(0.35, -0.5) * r, 4.0 + 5.0 * pulse, t, pal::WHITE);
        }
        Kind::Rock => {
            lump(&f, r + 2.5, seed, spin, OUTLINE);
            lump(&f, r, seed, spin, ROCK_DARK);
            lump(&Frame::at(pos + vec2(-0.07, -0.09) * r), r * 0.86, seed, spin, ROCK);
            lump(&Frame::at(pos + vec2(-0.26, -0.3) * r), r * 0.36, seed + 3, spin, tint(ROCK, 0.35));
            f.seg(-r * 0.1, -r * 0.05, r * 0.3, r * 0.3, 2.0, ROCK_DARK);
            f.seg(r * 0.3, r * 0.3, r * 0.22, r * 0.62, 2.0, ROCK_DARK);
            f.seg(-r * 0.5, r * 0.25, -r * 0.2, r * 0.5, 2.0, ROCK_DARK);
            for (x, y, s) in [(-0.3, -0.72, 0.2), (0.02, -0.8, 0.24), (0.34, -0.68, 0.17)] {
                f.disc(x * r, y * r, s * r, MOSS);
                f.disc(x * r - 1.0, y * r - 1.5, s * r * 0.5, tint(MOSS, 0.3));
            }
        }
    }
}

/// The dusk sky above `surface`, with two ridges, a low sun and clouds.
fn draw_sky(w: f32, surface: f32, t: f32) {
    art::vgrad(0.0, 0.0, w, surface * 0.55, SKY_TOP, SKY_MID);
    art::vgrad(0.0, surface * 0.55, w, surface * 0.45, SKY_MID, SKY_LOW);
    for i in 0..18u32 {
        let p = vec2(hash(i * 5 + 1) * w, hash(i * 5 + 2) * surface * 0.6);
        let twinkle = 0.45 + 0.55 * (t * (1.0 + hash(i) * 2.0) + i as f32).sin().abs();
        art::disc(p, 1.0 + hash(i * 5 + 3), alpha(pal::WHITE, 0.75 * twinkle));
    }
    let sun = vec2(w * 0.8, surface - 6.0);
    art::glow(sun, 90.0, alpha(hex(0xffd27a), 0.5));
    art::disc(sun, 20.0, hex(0xffe9a0));
    for i in 0..3u32 {
        let x = (hash(i + 40) * (w + 160.0) + t * (5.0 + i as f32 * 3.0)) % (w + 160.0) - 80.0;
        let y = surface * (0.3 + 0.16 * i as f32);
        WORLD.ellipse(x, y, 46.0, 5.0, alpha(hex(0xffb38a), 0.35));
        WORLD.ellipse(x + 24.0, y + 4.0, 30.0, 4.0, alpha(hex(0xffb38a), 0.25));
    }
    for (layer, color) in [(0u32, RIDGE_FAR), (1, RIDGE_NEAR)] {
        let steps = 14;
        let peak = |i: u32| surface - (10.0 + (30.0 - layer as f32 * 12.0) * hash2(layer + 3, i));
        for i in 0..steps {
            let (x0, x1) = (i as f32 / steps as f32 * w, (i + 1) as f32 / steps as f32 * w);
            WORLD.quad((x0, peak(i)), (x1, peak(i + 1)), (x1, surface), (x0, surface), color);
        }
    }
}

/// The cave below `surface`: strata, scattered detail, drifting dust.
fn draw_cave(w: f32, h: f32, surface: f32, t: f32) {
    let depth = h - surface;
    let cuts = [0.0, 0.16, 0.38, 0.64, 1.0];
    for band in 0..4 {
        let (y0, y1) = (surface + depth * cuts[band], surface + depth * cuts[band + 1]);
        art::vgrad(0.0, y0, w, y1 - y0, STRATA[band], STRATA[band + 1]);
    }
    // Wavy seams between the strata.
    for band in 1..4u32 {
        let base = surface + depth * cuts[band as usize];
        let steps = 12;
        let wave = |i: u32| base + (hash2(band, i) - 0.5) * 22.0;
        for i in 0..steps {
            let (x0, x1) = (i as f32 / steps as f32 * w, (i + 1) as f32 / steps as f32 * w);
            art::seg(vec2(x0, wave(i) + 3.0), vec2(x1, wave(i + 1) + 3.0), 3.0, alpha(OUTLINE, 0.35));
            art::seg(vec2(x0, wave(i)), vec2(x1, wave(i + 1)), 1.5, alpha(tint(STRATA[band as usize - 1], 0.25), 0.55));
        }
    }
    // Pebbles, fossils and crystal clusters, fixed in place by their index.
    let count = (w * depth / 6500.0) as u32;
    for i in 0..count {
        let p = vec2(hash(i * 7 + 11) * w, surface + 26.0 + hash(i * 7 + 12) * (depth - 36.0));
        let size = 3.0 + hash(i * 7 + 13) * 6.0;
        match i % 5 {
            0 | 1 => {
                WORLD.ellipse(p.x, p.y, size, size * 0.6, alpha(OUTLINE, 0.4));
                WORLD.ellipse(p.x - 1.0, p.y - 1.0, size * 0.7, size * 0.4, alpha(pal::WHITE, 0.07));
            }
            2 => {
                WORLD.arc(p.x, p.y, size, 1.5, 0.0, 4.4, alpha(pal::WHITE, 0.12));
                WORLD.arc(p.x, p.y, size * 0.45, 1.5, 2.0, 6.6, alpha(pal::WHITE, 0.12));
            }
            3 => {
                let glint = 0.5 + 0.5 * (t * 1.7 + i as f32).sin();
                let teal = hex(0x4fe0d0);
                art::glow(p, size * 3.0, alpha(teal, 0.1 + 0.1 * glint));
                let f = Frame::new(p, hash(i) - 0.5, size);
                f.tri((-0.5, 0.6), (-0.15, -1.2), (0.2, 0.6), alpha(teal, 0.55));
                f.tri((0.0, 0.6), (0.6, -0.6), (0.8, 0.6), alpha(tint(teal, 0.4), 0.5));
            }
            _ => {
                art::seg(p, p + vec2(size * 2.0, size * 0.6), 1.5, alpha(pal::WHITE, 0.07));
                art::seg(p + vec2(size, 0.3 * size), p + vec2(size * 1.4, size * 1.5), 1.5, alpha(pal::WHITE, 0.07));
            }
        }
    }
    // Topsoil and grass.
    art::vgrad(0.0, surface, w, 12.0, SOIL, STRATA[0]);
    let tufts = (w / 15.0) as u32;
    for i in 0..tufts {
        let x = (i as f32 + hash(i + 90)) * 15.0;
        let hgt = 4.0 + hash(i + 200) * 6.0;
        let sway = (t * 1.5 + i as f32).sin() * 1.5;
        WORLD.tri((x - 3.0, surface + 1.0), (x + sway, surface - hgt), (x + 3.0, surface + 1.0), GRASS);
    }
    // Dust motes drifting down through the lamp light.
    for i in 0..22u32 {
        let x = hash(i + 300) * w + (t * 0.4 + i as f32).sin() * 16.0;
        let y = surface + 18.0 + (hash(i + 330) * depth + t * (5.0 + hash(i + 360) * 9.0)) % (depth - 20.0);
        art::disc(vec2(x, y), 1.4, alpha(LAMP, 0.22));
    }
    art::hgrad(0.0, surface, w * 0.14, depth, alpha(OUTLINE, 0.55), alpha(OUTLINE, 0.0));
    art::hgrad(w * 0.86, surface, w * 0.14, depth, alpha(OUTLINE, 0.0), alpha(OUTLINE, 0.55));
    art::vgrad(0.0, h - depth * 0.2, w, depth * 0.2, alpha(OUTLINE, 0.0), alpha(OUTLINE, 0.5));
}

/// The gantry the drone rides on: a rail on two braced posts.
fn draw_gantry(w: f32, rail_y: f32, surface: f32, t: f32) {
    for side in [0.0f32, 1.0] {
        let x = 54.0 + side * (w - 108.0);
        for lean in [-16.0, 16.0] {
            art::seg(vec2(x, rail_y), vec2(x + lean, surface), 6.0, OUTLINE);
            art::seg(vec2(x, rail_y), vec2(x + lean, surface), 3.0, STEEL_DARK);
        }
        let mid = (rail_y + surface) / 2.0;
        art::seg(vec2(x - 8.0, mid), vec2(x + 8.0, mid), 2.5, STEEL_DARK);
        art::rrect(Rect::new(x - 22.0, surface - 4.0, 44.0, 6.0), 2.0, OUTLINE);
        let lit = (t * 2.0 + side * 1.6).sin() > 0.0;
        art::glow(vec2(x, rail_y - 9.0), 16.0, alpha(pal::ORANGE, if lit { 0.5 } else { 0.1 }));
        art::disc(vec2(x, rail_y - 9.0), 3.5, if lit { LAMP } else { STEEL_DARK });
    }
    art::rect(38.0, rail_y - 4.0, w - 76.0, 8.0, OUTLINE);
    art::vgrad(40.0, rail_y - 3.0, w - 80.0, 6.0, STEEL, STEEL_DARK);
    let bays = ((w - 80.0) / 48.0) as u32;
    for i in 0..bays {
        art::rect(40.0 + (i as f32 + 0.5) * (w - 80.0) / bays as f32, rail_y - 3.0, 1.5, 6.0, alpha(OUTLINE, 0.5));
    }
}

/// The winch drone. `pivot` is where the rope leaves it; `look` is the
/// direction of the hook; `spool` turns the reel; `squash` is 0..1.
fn draw_drone(pivot: Vec2, look: Vec2, spool: f32, squash: f32, alarm: bool, t: f32) {
    let rail_y = pivot.y - 44.0;
    let bob = (t * 2.6).sin() * 1.5;
    let c = pivot + vec2(0.0, -11.0 + bob + squash * 2.0);
    // Trolley and hangers.
    for s in [-1.0, 1.0] {
        art::seg(vec2(c.x + s * 12.0, rail_y), vec2(c.x + s * 10.0, c.y - 12.0), 3.0, STEEL_DARK);
        art::disc(vec2(c.x + s * 12.0, rail_y - 5.0), 5.0, OUTLINE);
        art::disc(vec2(c.x + s * 12.0, rail_y - 5.0), 3.0, STEEL);
    }
    let f = Frame::stretched(c, 0.0, 1.0 + squash * 0.08, 1.0 - squash * 0.12);
    // Side pods.
    for s in [-1.0, 1.0] {
        f.rrect(s * 31.0 - 6.0, -8.0, 12.0, 16.0, 4.0, OUTLINE);
        f.rrect(s * 31.0 - 4.5, -6.5, 9.0, 13.0, 3.0, STEEL_DARK);
        f.rect(s * 31.0 - 4.5, -1.0, 9.0, 3.0, pal::ORANGE);
    }
    // Hull.
    f.rrect(-28.0, -17.0, 56.0, 32.0, 12.0, OUTLINE);
    f.rrect_v(-26.0, -15.0, 52.0, 28.0, 10.0, tint(HULL, 0.25), HULL_DARK);
    f.rrect(-20.0, -13.0, 40.0, 4.0, 2.0, alpha(pal::WHITE, 0.3));
    f.rrect(-18.0, 8.0, 36.0, 4.0, 2.0, alpha(OUTLINE, 0.35));
    // Reel.
    f.disc(0.0, 0.0, 9.5, OUTLINE);
    f.disc(0.0, 0.0, 8.0, STEEL_DARK);
    for i in 0..3 {
        let (s, co) = (spool + i as f32 * TAU / 3.0).sin_cos();
        f.seg(0.0, 0.0, co * 7.0, s * 7.0, 2.0, ROPE);
    }
    f.disc(0.0, 0.0, 2.6, STEEL);
    // Eyes follow the hook; they blink now and then.
    let blink = if (t * 0.7).fract() > 0.95 { 0.15 } else { 1.0 };
    for s in [-1.0, 1.0] {
        f.ellipse(s * 16.5, -3.0, 5.2, 5.2 * blink, OUTLINE);
        f.ellipse(s * 16.5, -3.0, 4.2, 4.2 * blink, if alarm { hex(0xff8a8a) } else { pal::WHITE });
        f.ellipse(s * 16.5 + look.x * 1.8, -3.0 + look.y * 1.8, 2.0, 2.0 * blink, OUTLINE);
    }
    // Aerial with a status bulb.
    f.seg(19.0, -15.0, 23.0, -25.0, 2.0, STEEL);
    let bulb = if alarm || (t * 3.0).sin() > 0.0 { pal::RED } else { pal::GREEN };
    art::glow(f.p(23.0, -26.0), 9.0, alpha(bulb, 0.6));
    f.disc(23.0, -26.0, 2.6, bulb);
    // Rope outlet.
    f.rrect(-5.0, 12.0, 10.0, 7.0, 2.0, OUTLINE);
    f.rect(-3.0, 13.0, 6.0, 5.0, STEEL);
}

/// The rope from `a` to `b`, bowed sideways by `sag`.
fn draw_rope(a: Vec2, b: Vec2, sag: f32) {
    let along = (b - a).normalize_or_zero();
    let control = (a + b) / 2.0 + vec2(along.y, -along.x) * sag * 2.0;
    let point = |i: usize| {
        let u = i as f32 / 10.0;
        a.lerp(control, u).lerp(control.lerp(b, u), u)
    };
    for i in 0..10 {
        art::seg(point(i), point(i + 1), 5.0, ROPE_DARK);
    }
    for i in 0..10 {
        let c = if i % 2 == 0 { ROPE } else { tint(ROPE, 0.3) };
        art::seg(point(i), point(i + 1), 2.2, c);
    }
}

/// The grab: a hub with two hinged jaws. `open` is 1 wide, 0 shut.
fn draw_claw(tip: Vec2, dir: Vec2, open: f32) {
    let f = Frame::facing(tip, dir);
    let a = 0.25 + 0.75 * open;
    f.capsule(0.0, -10.0, 0.0, 0.0, 6.0, OUTLINE);
    f.capsule(0.0, -10.0, 0.0, 0.0, 3.0, STEEL);
    for s in [-1.0, 1.0] {
        let (ex, ey) = (s * (6.0 + 9.0 * a), 8.5 - 1.5 * a);
        let (tx, ty) = (s * (2.5 + 6.5 * a), 19.0 - 2.0 * a);
        for (width, color) in [(7.0, OUTLINE), (3.6, STEEL)] {
            f.capsule(s * 3.0, 1.0, ex, ey, width, color);
            f.capsule(ex, ey, tx, ty, width, color);
        }
        f.disc(ex, ey, 2.0, STEEL_DARK);
        f.tri((tx - s * 2.5, ty - 1.0), (tx + s * 1.0, ty - 3.0), (tx - s * 3.0, ty + 4.5), tint(STEEL, 0.4));
    }
    f.disc(0.0, 1.0, 6.5, OUTLINE);
    f.disc(0.0, 1.0, 5.0, HULL);
    f.disc(-1.2, -0.2, 1.8, tint(HULL, 0.6));
}

/// A soft cone of lamp light from the drone along the hook's direction.
fn draw_lamp_cone(pivot: Vec2, dir: Vec2, reach: f32) {
    let f = Frame::facing(pivot, dir);
    let (near, far) = (alpha(LAMP, 0.2), alpha(LAMP, 0.0));
    f.quad_grad((-8.0, 12.0), (8.0, 12.0), (reach * 0.3, reach), (-reach * 0.3, reach), [near, near, far, far]);
}

impl ArcadeGame for HookMiner {
    fn id(&self) -> &'static str {
        "hook_miner"
    }

    fn title(&self) -> &'static str {
        "HOOK MINER"
    }

    fn accent(&self) -> Color {
        pal::YELLOW
    }

    fn controls_hint(&self) -> [&'static str; 2] {
        ["SPACE or CLICK: fire hook", "Hit the goal by time-up"]
    }

    fn touch_hint(&self) -> [&'static str; 2] {
        ["TAP: fire the hook", "Hit the goal by time-up"]
    }

    fn touch_controls(&self) -> TouchControls {
        TouchControls::Pointer
    }

    fn layout(&mut self, _portrait: bool) -> Vec2 {
        FIELD
    }

    fn reset(&mut self) {
        self.score = 0;
        self.target = 0;
        self.status = Status::Running;
        self.swing_time = 0.0;
        self.angle = 0.0;
        self.claw = 1.0;
        self.landed = 0.0;
        self.ended = 0.0;
        self.fx.clear();
        self.start_level(1);
    }

    fn update(&mut self, dt: f32, input: &Input) {
        self.clock += dt;
        self.fx.update(dt);
        self.banner = (self.banner - dt).max(0.0);
        self.landed = (self.landed - dt).max(0.0);
        let jaws = match &self.hook {
            Hook::Swinging | Hook::Extending => 1.0,
            Hook::Reeling(Some(_)) => 0.12,
            Hook::Reeling(None) => 0.5,
        };
        self.claw += (jaws - self.claw) * (dt * 16.0).min(1.0);
        if self.status != Status::Running {
            self.ended += dt;
            return;
        }

        let fire = input.action_pressed || input.pointer_pressed;
        match std::mem::replace(&mut self.hook, Hook::Swinging) {
            Hook::Swinging => {
                self.swing_time += dt;
                self.angle = SWING_MAX * (self.swing_time * SWING_RATE).sin();
                if fire {
                    self.hook = Hook::Extending;
                    self.fx.burst(PIVOT + vec2(0.0, 8.0), LAMP, 5, 90.0);
                    sound::play_with(Sfx::Shoot, 0.6, 0.8);
                }
            }
            Hook::Extending => {
                self.len += EXTEND_SPEED * dt;
                let tip = self.tip();
                let hit = self
                    .items
                    .iter()
                    .position(|i| i.pos.distance(tip) < i.kind.radius() + HOOK_RADIUS);
                let outside = tip.x < 0.0 || tip.x > FIELD.x || tip.y > FIELD.y;
                self.hook = match hit {
                    Some(index) => {
                        let item = self.items.swap_remove(index);
                        self.fx.burst(tip, item.kind.color(), 12, 150.0);
                        self.fx.shards(item.pos, STRATA[1], 6, 120.0);
                        self.fx.smoke(item.pos, alpha(STRATA[0], 0.8), 4, item.kind.radius() * 0.6);
                        self.fx.ring(tip, tint(item.kind.color(), 0.4), item.kind.radius() + 16.0);
                        self.fx.shake(item.kind.weight() * 0.45);
                        sound::play_with(Sfx::Hit, 0.7, 1.6 - item.kind.weight() * 0.05);
                        Hook::Reeling(Some(item))
                    }
                    None if outside => {
                        self.fx.smoke(tip.clamp(Vec2::ZERO, FIELD), alpha(STRATA[1], 0.8), 4, 10.0);
                        Hook::Reeling(None)
                    }
                    None => Hook::Extending,
                };
            }
            Hook::Reeling(load) => {
                let weight = load.as_ref().map_or(0.0, |i| i.kind.weight());
                self.len -= EMPTY_REEL_SPEED / (1.0 + weight) * dt;
                if self.len > REST_LEN {
                    self.hook = Hook::Reeling(load);
                } else {
                    self.len = REST_LEN;
                    if let Some(item) = load {
                        self.score += item.kind.value();
                        self.fx.popup(
                            PIVOT + vec2(0.0, 84.0),
                            format!("+{}", item.kind.value()),
                            tint(item.kind.color(), 0.3),
                        );
                        self.fx.burst(self.tip(), item.kind.color(), 20, 230.0);
                        self.fx.stars(self.tip(), tint(item.kind.color(), 0.5), 6, 150.0);
                        self.landed = 0.25;
                    }
                }
            }
        }

        self.time_left -= dt;
        let idle = matches!(self.hook, Hook::Swinging);
        if self.time_left <= 0.0 || (self.items.is_empty() && idle) {
            self.time_left = self.time_left.max(0.0);
            // A load already on the hook when time runs out still counts.
            if let Hook::Reeling(Some(item)) = std::mem::replace(&mut self.hook, Hook::Swinging) {
                self.score += item.kind.value();
                self.fx.popup(self.tip(), format!("+{}", item.kind.value()), tint(item.kind.color(), 0.3));
            }
            self.finish_level();
        }
    }

    fn draw(&self) {
        let t = self.clock;
        let lost = self.status == Status::Lost;
        draw_sky(FIELD.x, SURFACE_Y, t);
        draw_cave(FIELD.x, FIELD.y, SURFACE_Y, t);

        let tip = self.tip();
        let dir = self.direction();
        if !lost {
            draw_lamp_cone(PIVOT, dir, 330.0);
        }

        // Countdown: a fuse strip along the surface with a spark at its head.
        let frac = (self.time_left / LEVEL_TIME).clamp(0.0, 1.0);
        let low = frac < 0.25;
        let bar = if low { pal::RED } else { mix(pal::ORANGE, pal::GREEN, (frac - 0.25) / 0.4) };
        art::rect(0.0, SURFACE_Y - 1.0, FIELD.x, 7.0, OUTLINE);
        art::vgrad(0.0, SURFACE_Y, FIELD.x * frac, 5.0, tint(bar, 0.4), bar);
        if frac > 0.0 && !lost {
            let head = vec2(FIELD.x * frac, SURFACE_Y + 2.5);
            art::glow(head, 16.0, alpha(bar, 0.7));
            art::sparkle(head, 7.0 + 3.0 * (t * 20.0).sin(), t * 6.0, pal::WHITE);
        }

        for item in &self.items {
            draw_item(item.kind, item.pos, item.spin, t);
        }

        draw_gantry(FIELD.x, PIVOT.y - 44.0, SURFACE_Y, t);
        draw_rope(PIVOT, tip, self.sag());
        if let Hook::Reeling(Some(item)) = &self.hook {
            draw_item(item.kind, tip + dir * (item.kind.radius() * 0.8), item.spin, t);
        }
        draw_claw(tip, dir, self.claw);
        draw_drone(PIVOT, dir, self.len / 9.0, self.landed / 0.25, lost || frac < 0.15, t);

        self.fx.draw();
        self.fx.draw_popups(30.0);

        // Level, goal and time on the sky strip.
        let reached = self.score >= self.target;
        label(format_args!("LEVEL {}", self.level), |s| text_shadow(s, 16.0, 30.0, 26.0, GOLD));
        let goal_color = if reached { pal::GREEN } else { pal::WHITE };
        let goal_w = label(format_args!("GOAL {}", self.target), |s| {
            let w = text_width(s, 26.0);
            text_shadow(s, FIELD.x - 16.0 - w, 30.0, 26.0, goal_color);
            w
        });
        let done = (self.score as f32 / self.target.max(1) as f32).min(1.0);
        art::rrect(Rect::new(FIELD.x - 16.0 - goal_w, 37.0, goal_w, 7.0), 3.5, alpha(OUTLINE, 0.8));
        if done > 0.0 {
            let fill = if reached { pal::GREEN } else { GOLD };
            art::rrect(Rect::new(FIELD.x - 15.0 - goal_w, 38.0, (goal_w - 2.0) * done, 5.0), 2.5, fill);
        }
        let beat = if low && !lost { 1.0 + 0.12 * (t * 9.0).sin().abs() } else { 1.0 };
        let time_color = if low { pal::RED } else { pal::WHITE };
        label(format_args!("{:.0}s", self.time_left.ceil()), |s| {
            text_scaled(s, FIELD.x - 40.0, 72.0, 26.0 * beat, 26.0, time_color)
        });

        if self.banner > 0.0 && self.status == Status::Running {
            let a = self.banner.min(1.0);
            let slide = ease_back((2.0 - self.banner) / 0.35);
            let y = 240.0 + 60.0 * slide;
            art::hgrad(0.0, y - 52.0, FIELD.x / 2.0, 96.0, alpha(OUTLINE, 0.0), alpha(OUTLINE, 0.7 * a));
            art::hgrad(FIELD.x / 2.0, y - 52.0, FIELD.x / 2.0, 96.0, alpha(OUTLINE, 0.7 * a), alpha(OUTLINE, 0.0));
            label(format_args!("LEVEL {}", self.level), |s| text_pop(s, FIELD.x / 2.0, y, 64.0, alpha(GOLD, a)));
            label(format_args!("have {} points at time-up", self.target), |s| {
                text_pop(s, FIELD.x / 2.0, y + 34.0, 26.0, alpha(pal::WHITE, a))
            });
        }

        if lost {
            let k = ease_out(self.ended / 0.6);
            art::rect(0.0, 0.0, FIELD.x, FIELD.y, alpha(OUTLINE, 0.5 * k));
            text_pop("TIME UP", FIELD.x / 2.0, 150.0 + 60.0 * ease_back(self.ended / 0.5), 60.0, alpha(pal::RED, k));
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
        // One loop: swing out and back, drop straight down on a nugget, reel
        // it in, then swing the other way while the nugget grows back.
        const SWING: f32 = std::f32::consts::PI / 1.7;
        const DROP: f32 = 0.38;
        const REEL: f32 = 1.3;
        const SHORT: f32 = 34.0;
        const LONG: f32 = 176.0;
        let (h, surface) = (300.0, 74.0);
        let pivot = vec2(w / 2.0, 52.0);
        let tau = t % (SWING * 2.0 + DROP + REEL);
        let (angle, len, carried, open) = if tau < SWING {
            (0.9 * (tau * 1.7).sin(), SHORT, false, 1.0)
        } else if tau < SWING + DROP {
            (0.0, SHORT + (LONG - SHORT) * (tau - SWING) / DROP, false, 1.0)
        } else if tau < SWING + DROP + REEL {
            (0.0, LONG - (LONG - SHORT) * (tau - SWING - DROP) / REEL, true, 0.12)
        } else {
            (-0.9 * ((tau - SWING - DROP - REEL) * 1.7).sin(), SHORT, false, 1.0)
        };
        let dir = vec2(angle.sin(), angle.cos());
        let tip = pivot + dir * len;
        let nugget = pivot + vec2(0.0, LONG + 22.0);

        draw_sky(w, surface, t);
        draw_cave(w, h, surface, t);
        draw_lamp_cone(pivot, dir, 210.0);
        draw_item(Kind::Rock, vec2(w / 2.0 - 96.0, 212.0), 2.2, t);
        draw_item(Kind::Gem, vec2(w / 2.0 + 84.0, 176.0), 1.0, t);
        draw_item(Kind::SmallGold, vec2(w / 2.0 + 58.0, 262.0), 4.1, t);
        draw_item(Kind::Gem, vec2(w / 2.0 - 46.0, 268.0), 3.3, t);
        draw_gantry(w, pivot.y - 44.0, surface, t);
        draw_rope(pivot, tip, if carried { 0.0 } else { -(tau * 1.7).cos() * 3.0 });
        if carried {
            draw_item(Kind::SmallGold, tip + dir * 13.0, 0.7, t);
        } else if tau < SWING + DROP {
            draw_item(Kind::SmallGold, nugget, 0.7, t);
        }
        draw_claw(tip, dir, open);
        let since_landing = tau - (SWING + DROP + REEL);
        draw_drone(pivot, dir, len / 9.0, (1.0 - since_landing / 0.25).clamp(0.0, 1.0) * (since_landing >= 0.0) as u8 as f32, false, t);
        if (0.0..0.7).contains(&since_landing) {
            let k = since_landing / 0.7;
            for i in 0..6 {
                let a = i as f32 * TAU / 6.0 + 0.4;
                art::sparkle(pivot + vec2(0.0, 30.0) + vec2(a.cos(), a.sin()) * 44.0 * ease_out(k), 9.0 * (1.0 - k), t * 3.0, GOLD_LIGHT);
            }
        }
    }

    fn score(&self) -> u32 {
        self.score
    }

    fn status(&self) -> Status {
        self.status
    }

    fn hud_line(&self, out: &mut String) {
        let _ = write!(out, "LV {}  GOAL {}  {:.0}s", self.level, self.target, self.time_left.ceil());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(kind: Kind) -> Item {
        Item {
            pos: Vec2::ZERO,
            kind,
            spin: 0.0,
        }
    }

    /// Line length reeled in during one 0.1 s step with the given load.
    fn reeled(load: Option<Kind>) -> f32 {
        let mut game = HookMiner::new();
        game.len = 400.0;
        game.hook = Hook::Reeling(load.map(item));
        game.update(0.1, &Input::default());
        400.0 - game.len
    }

    #[test]
    fn heavier_loads_reel_in_slower() {
        let (empty, gem, small, big, rock) = (
            reeled(None),
            reeled(Some(Kind::Gem)),
            reeled(Some(Kind::SmallGold)),
            reeled(Some(Kind::BigGold)),
            reeled(Some(Kind::Rock)),
        );
        assert!(empty > gem && gem > small && small > big && big > rock);
        assert!(rock > 0.0);
    }

    #[test]
    fn hook_swings_until_fired_then_extends() {
        let mut game = HookMiner::new();
        game.update(0.3, &Input::default());
        assert!(matches!(game.hook, Hook::Swinging));
        assert!(game.angle.abs() > 0.0 && game.angle.abs() <= SWING_MAX);
        let fire = Input {
            action_pressed: true,
            ..Default::default()
        };
        game.update(0.016, &fire);
        assert!(matches!(game.hook, Hook::Extending));
        game.update(0.016, &Input::default());
        assert!(game.len > REST_LEN);
    }

    #[test]
    fn landing_a_load_scores_its_value() {
        let mut game = HookMiner::new();
        game.len = REST_LEN + 1.0;
        game.hook = Hook::Reeling(Some(item(Kind::Gem)));
        game.update(0.1, &Input::default());
        assert_eq!(game.score(), Kind::Gem.value());
        assert!(matches!(game.hook, Hook::Swinging));
    }

    #[test]
    fn a_load_on_the_hook_at_time_up_is_scored_and_can_meet_the_goal() {
        let mut game = HookMiner::new();
        game.score = game.target - Kind::Gem.value();
        game.len = 300.0;
        game.hook = Hook::Reeling(Some(item(Kind::Gem)));
        game.time_left = 0.01;
        game.update(0.02, &Input::default());
        assert_eq!(game.status(), Status::Running, "the hooked gem met the goal");
        assert_eq!(game.level, 2);
    }

    #[test]
    fn countdown_advances_the_level_only_when_the_goal_is_met() {
        let mut game = HookMiner::new();
        let goal = game.target;
        game.score = goal;
        game.time_left = 0.01;
        game.update(0.02, &Input::default());
        assert_eq!(game.status(), Status::Running);
        assert_eq!(game.level, 2);
        assert!(game.target > goal);

        let mut game = HookMiner::new();
        game.time_left = 0.01;
        game.update(0.02, &Input::default());
        assert_eq!(game.status(), Status::Lost);
    }
}
