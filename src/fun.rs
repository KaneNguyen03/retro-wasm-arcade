
use crate::art::{self, WORLD};
use crate::common::{alpha, pal};
use crate::i18n::S;
use crate::sound::{self, Sfx};
use macroquad::prelude::*;
use std::f32::consts::{PI, TAU};

/// Stickers: ten faces, then four teasing phrases (STICKERS on the server).
pub const STICKERS: usize = 14;
/// Things to throw (THROWABLES on the server).
pub const THROWABLES: usize = 7;
/// The phrases, stickers 10 to 13. Friendly teasing, no insults.
pub const PHRASES: [S; 4] = [S::FunEasy, S::FunIsThatAll, S::FunLucky, S::FunWatch];
/// What each throwable is called.
pub const ITEMS: [S; THROWABLES] = [S::FunTomato, S::FunEgg, S::FunSlipper, S::FunBalloon, S::FunFlower, S::FunHeart, S::FunBomb];

/// The preset reactions (the server's `react`, `tables::REACTIONS` of them):
/// four drawn emotes, then four short phrases.
pub const REACT_PHRASES: [S; 4] = [S::TlReactNice, S::TlReactHurry, S::TlReactGg, S::TlReactOops];
/// Seconds a reaction stays at a seat.
pub const REACT: f32 = 3.0;
/// Seconds between two of this page's own reactions (REACTION_GAP_MS).
pub const REACT_GAP: f32 = 2.5;

/// Seconds a sticker stays at a seat, a throw flies, and its hit shows.
pub const STICK: f32 = 3.0;
pub const FLIGHT: f32 = 0.7;
pub const HIT: f32 = 1.4;
/// Seconds between two of this page's own (FUN_LIMITS.gapMs).
pub const GAP: f32 = 2.0;
/// Stickers and throws a minute (FUN_LIMITS.perMinute).
pub const PER_MINUTE: usize = 15;

#[derive(Clone, Debug, PartialEq)]
pub struct Throw {
    pub from: u8,
    pub to: u8,
    pub item: u8,
    pub age: f32,
}

#[derive(Default)]
pub struct Fun {
    /// Turned on at this table (off when the host turned them off).
    pub on: bool,
    /// The sticker sheet is open.
    pub sheet: bool,
    /// Stickers at seats: seat, sticker, age.
    pub stickers: Vec<(u8, u8, f32)>,
    /// Reactions at seats: seat, reaction, age.
    pub reactions: Vec<(u8, u8, f32)>,
    pub throws: Vec<Throw>,
    /// The last throw that landed (target seat, item), for the browser check.
    pub last_hit: Option<(u8, u8)>,
    pub cooldown: f32,
}

impl Fun {
    pub fn update(&mut self, dt: f32) {
        self.cooldown = (self.cooldown - dt).max(0.0);
        for s in &mut self.stickers {
            s.2 += dt;
        }
        self.stickers.retain(|s| s.2 < STICK);
        for r in &mut self.reactions {
            r.2 += dt;
        }
        self.reactions.retain(|r| r.2 < REACT);
        for t in &mut self.throws {
            let before = t.age;
            t.age += dt;
            if before < FLIGHT && t.age >= FLIGHT {
                self.last_hit = Some((t.to, t.item));
                hit_sound(t.item);
            }
        }
        self.throws.retain(|t| t.age < FLIGHT + HIT);
    }

    pub fn sticker(&mut self, seat: u8, id: u8) {
        if (id as usize) < STICKERS {
            self.stickers.retain(|s| s.0 != seat);
            self.stickers.push((seat, id, 0.0));
            let pitch = [1.3, 1.0, 0.7, 1.5, 0.6, 0.8, 1.1, 1.4, 1.2, 1.6, 1.2, 1.0, 1.1, 0.9][id as usize];
            sound::play_with(if id == 2 { Sfx::Lose } else { Sfx::Select }, 0.45, pitch);
        }
    }

    pub fn reaction(&mut self, seat: u8, id: u8) {
        if (id as usize) < crate::tables::REACTIONS {
            self.reactions.retain(|r| r.0 != seat);
            self.reactions.push((seat, id, 0.0));
            sound::play_with(Sfx::Select, 0.5, 1.4);
        }
    }

    pub fn throw(&mut self, from: u8, to: u8, item: u8) {
        if (item as usize) < THROWABLES && from != to {
            sound::play_with(Sfx::Shoot, 0.4, 1.4 + item as f32 * 0.05);
            let age = if crate::lobby::reduced_motion() { FLIGHT } else { 0.0 };
            if age >= FLIGHT {
                self.last_hit = Some((to, item));
                hit_sound(item);
            }
            self.throws.push(Throw { from, to, item, age });
        }
    }

    /// Forgets what came from a seat (muted).
    pub fn drop_from(&mut self, seat: u8) {
        self.stickers.retain(|s| s.0 != seat);
        self.reactions.retain(|r| r.0 != seat);
        self.throws.retain(|t| t.from != seat);
    }

    /// Stickers and throws over the table; `at` gives a seat's anchor.
    /// `at` gives a seat's anchor, and whether things go under it.
    pub fn draw(&self, at: &dyn Fn(u8) -> Option<(Vec2, bool)>, size: Vec2, scale: f32, _t: f32) {
        let still = crate::lobby::reduced_motion();
        for &(seat, id, age) in &self.reactions {
            let Some((p, below)) = at(seat) else { continue };
            let k = if still { 1.0 } else { crate::art::ease_back((age / 0.25).min(1.0)) };
            let a = (REACT - age).min(1.0);
            reaction_bubble(p, below, id, k * scale, a, if still { 0.0 } else { age }, size);
        }
        for (seat, id, age) in &self.stickers {
            let Some((p, _)) = at(*seat) else { continue };
            let pop = if still { 1.0 } else { crate::art::ease_back((age / 0.3).min(1.0)) };
            let fade = ((STICK - age) / 0.4).clamp(0.0, 1.0);
            let r = 30.0 * scale * pop;
            let p = vec2(p.x.clamp(r + 6.0, size.x - r - 6.0), (p.y - 10.0).clamp(r + 6.0, size.y - r - 6.0));
            draw_sticker(p, r, *id, if still { 0.4 } else { *age }, fade, scale);
        }
        for th in &self.throws {
            let (Some((a, _)), Some((b, _))) = (at(th.from), at(th.to)) else { continue };
            let r = 16.0 * scale;
            if th.age < FLIGHT {
                let k = th.age / FLIGHT;
                let lift = (a.distance(b) * 0.35).max(80.0).min((a.y.min(b.y) - r - 6.0).max(0.0));
                let p = a.lerp(b, k) - vec2(0.0, lift * 4.0 * k * (1.0 - k));
                draw_item(p, r, th.item, th.age * 9.0);
            } else {
                let k = if still { 0.45 } else { ((th.age - FLIGHT) / HIT).min(1.0) };
                draw_hit(b, r, th.item, k, th.age);
            }
        }
    }
}

fn hit_sound(item: u8) {
    match item {
        4 | 5 => sound::play_with(Sfx::Score, 0.4, 1.3),
        6 => sound::play_with(Sfx::Explosion, 0.35, 1.2),
        2 => sound::play_with(Sfx::Hit, 0.5, 0.7),
        _ => sound::play_with(Sfx::Hit, 0.5, 1.2 + item as f32 * 0.1),
    }
}


/// The drawn emotes (reactions 0 to 3): a grin, a laugh, surprise, a frown.
pub fn draw_emote(c: Vec2, r: f32, id: u8, t: f32) {
    let f = art::Frame::new(c, 0.0, r / 20.0);
    let yellow = Color::new(1.0, 0.88, 0.40, 1.0);
    f.disc(0.0, 0.0, 20.0, INK);
    f.disc_grad(0.0, 0.0, 18.5, yellow, Color::new(1.0, 0.70, 0.19, 1.0));
    let blink = if (t * 0.7).fract() > 0.95 { 0.2 } else { 1.0 };
    match id {
        1 => {
            f.arc(-7.0, -3.0, 4.0, 2.0, PI, TAU, INK);
            f.arc(7.0, -3.0, 4.0, 2.0, PI, TAU, INK);
            f.half(0.0, 4.0, 10.0, 9.0, false, INK);
            f.half(0.0, 6.0, 6.0, 4.0, false, PINK);
        }
        2 => {
            f.ellipse(-7.0, -5.0, 2.8, 3.8 * blink, INK);
            f.ellipse(7.0, -5.0, 2.8, 3.8 * blink, INK);
            f.ellipse(0.0, 8.0, 4.5, 5.5, INK);
        }
        3 => {
            f.ellipse(-7.0, -4.0, 2.5, 3.2 * blink, INK);
            f.ellipse(7.0, -4.0, 2.5, 3.2 * blink, INK);
            f.arc(0.0, 13.0, 7.0, 2.2, PI * 1.15, PI * 1.85, INK);
        }
        _ => {
            f.ellipse(-7.0, -4.0, 2.5, 3.2 * blink, INK);
            f.ellipse(7.0, -4.0, 2.5, 3.2 * blink, INK);
            f.arc(0.0, 1.0, 9.0, 2.4, PI * 0.15, PI * 0.85, INK);
        }
    }
}

/// A reaction's phrase (4 to 7), or `None` for a drawn emote.
pub fn reaction_text(id: u8) -> Option<&'static str> {
    id.checked_sub(4).and_then(|i| REACT_PHRASES.get(i as usize)).map(|s| crate::i18n::tr(*s))
}

fn hangs_below(at: Vec2, below: bool, k: f32) -> bool {
    below || at.y - 56.0 * k - 22.0 * k - 9.0 * k < 4.0
}

/// A reaction's bubble width at full size.
pub fn reaction_width(id: u8) -> f32 {
    reaction_text(id).map_or(52.0, |s| crate::common::text_width(s, 16.0) + 26.0)
}

/// A reaction's bubble, `w` wide at full size, at scale `k` for the seat at
/// `at`: kept on a field of `size`.
pub fn reaction_rect(at: Vec2, below: bool, w: f32, k: f32, size: Vec2) -> Rect {
    let w = w * k;
    let y = if hangs_below(at, below, k) { at.y + 56.0 * k } else { at.y - 56.0 * k };
    let x = (at.x - w / 2.0).min(size.x - 4.0 - w).max(4.0);
    Rect::new(x, y - 22.0 * k, w, 44.0 * k)
}

fn reaction_bubble(at: Vec2, below: bool, id: u8, k: f32, a: f32, t: f32, size: Vec2) {
    if k < 0.05 {
        return;
    }
    let r = reaction_rect(at, below, reaction_width(id), k, size);
    let c = r.center();
    let tip = at.x.clamp(r.x + 10.0, r.right() - 10.0);
    art::rrect(Rect::new(r.x, r.y + 3.0, r.w, r.h), 18.0 * k, alpha(INK, 0.6 * a));
    art::rrect(r, 18.0 * k, alpha(pal::WHITE, 0.95 * a));
    if hangs_below(at, below, k) {
        WORLD.tri((tip - 6.0, r.y + 1.0), (tip + 6.0, r.y + 1.0), (tip, r.y - 9.0 * k), alpha(pal::WHITE, 0.95 * a));
    } else {
        WORLD.tri((tip - 6.0, r.bottom() - 1.0), (tip + 6.0, r.bottom() - 1.0), (tip, r.bottom() + 9.0 * k), alpha(pal::WHITE, 0.95 * a));
    }
    match reaction_text(id) {
        Some(s) => crate::common::text_scaled(s, c.x, c.y + 6.0 * k, 16.0 * k, 16.0, alpha(INK, a)),
        None => draw_emote(c, 16.0 * k, id, t),
    }
}


const FACES: [Color; 10] = [
    Color::new(1.0, 0.85, 0.30, 1.0),
    Color::new(0.65, 0.90, 0.40, 1.0),
    Color::new(0.55, 0.75, 1.0, 1.0),
    Color::new(1.0, 0.80, 0.45, 1.0),
    Color::new(0.75, 0.70, 1.0, 1.0),
    Color::new(1.0, 0.42, 0.35, 1.0),
    Color::new(0.40, 0.95, 0.90, 1.0),
    Color::new(1.0, 0.60, 0.78, 1.0),
    Color::new(1.0, 0.75, 0.30, 1.0),
    Color::new(0.95, 0.85, 0.50, 1.0),
];
const INK: Color = Color::new(0.08, 0.06, 0.14, 1.0);
const PINK: Color = Color::new(1.0, 0.35, 0.55, 1.0);
const TEAR: Color = Color::new(0.45, 0.80, 1.0, 1.0);

fn heart(f: &art::Frame, x: f32, y: f32, s: f32, c: Color) {
    f.disc(x - s * 0.5, y - s * 0.2, s * 0.55, c);
    f.disc(x + s * 0.5, y - s * 0.2, s * 0.55, c);
    f.tri((x - s * 1.02, y), (x + s * 1.02, y), (x, y + s * 1.15), c);
}

/// One sticker, a face of radius `r` (or a phrase balloon), `age` into its animation.
pub fn draw_sticker(p: Vec2, r: f32, id: u8, age: f32, a: f32, scale: f32) {
    if a <= 0.01 {
        return;
    }
    if id >= 10 {
        let s = crate::i18n::tr(PHRASES[(id - 10) as usize]);
        let size = 18.0 * scale;
        let w = crate::common::text_width(s, size) + 24.0;
        let rect = Rect::new(p.x - w / 2.0, p.y - size, w, size * 2.0);
        art::rrect(Rect::new(rect.x, rect.y + 3.0, rect.w, rect.h), 14.0, alpha(INK, 0.5 * a));
        art::rrect_v(rect, 14.0, alpha(Color::new(1.0, 0.85, 0.35, 1.0), a), alpha(Color::new(1.0, 0.6, 0.3, 1.0), a));
        WORLD.tri((p.x - 8.0, rect.bottom() - 1.0), (p.x + 4.0, rect.bottom() - 1.0), (p.x - 10.0, rect.bottom() + 10.0), alpha(Color::new(1.0, 0.6, 0.3, 1.0), a));
        let _ = age;
        crate::common::text_center(s, p.x, p.y + size * 0.35, size, alpha(INK, a));
        return;
    }
    let t = age;
    let face = alpha(FACES[id as usize], a);
    let ink = alpha(INK, a);
    let (dx, rot) = match id {
        3 => ((t * 40.0).sin() * r * 0.05 * (1.0 - t / STICK), 0.0),
        1 | 9 => (0.0, (t * 3.0).sin() * 0.12),
        5 => ((t * 30.0).sin() * r * 0.03, 0.0),
        _ => (0.0, (t * 4.0).sin() * 0.05),
    };
    let bob = if id == 0 { -(t * 12.0).sin().abs() * r * 0.12 } else { 0.0 };
    let f = WORLD.sub(p.x + dx, p.y + bob, rot, r, r);
    art::glow(p, r * 1.6, alpha(FACES[id as usize], 0.25 * a));
    f.disc(0.0, 0.06, 1.0, alpha(INK, 0.5 * a));
    f.disc_grad(0.0, 0.0, 1.0, alpha(Color::new(1.0, 1.0, 0.95, 1.0), a), face);
    f.disc(0.0, 0.0, 0.92, face);
    f.ring(0.0, 0.0, 0.97, 0.07, ink);
    let eye = |x: f32| f.disc(x, -0.2, 0.13, ink);
    match id {
        0 => {
            for s in [-1.0, 1.0] {
                f.seg(s * 0.5, -0.32, s * 0.25, -0.22, 0.09, ink);
                f.seg(s * 0.25, -0.22, s * 0.5, -0.12, 0.09, ink);
                let k = (t * 2.5).fract();
                f.disc(s * (0.85 + k * 0.5), -0.2 - k * 0.3 + k * k * 0.6, 0.1, alpha(TEAR, a * (1.0 - k)));
            }
            f.half(0.0, 0.2, 0.55, 0.45, false, ink);
            f.half(0.0, 0.42, 0.3, 0.16, false, alpha(PINK, a));
        }
        1 => {
            for s in [-1.0f32, 1.0] {
                f.half(s * 0.35, -0.18, 0.18, 0.12, false, ink);
                f.seg(s * 0.35 - 0.2, -0.2, s * 0.35 + 0.2, -0.2, 0.06, ink);
            }
            f.seg(0.15, -0.52 - (t * 3.0).sin().abs() * 0.08, 0.55, -0.45, 0.08, ink);
            f.seg(-0.55, -0.4, -0.15, -0.42, 0.08, ink);
            f.arc(0.12, 0.2, 0.32, 0.09, 0.3, 1.6, ink);
        }
        2 => {
            for s in [-1.0f32, 1.0] {
                f.arc(s * 0.35, -0.12, 0.16, 0.08, PI + 0.3, TAU - 0.3, ink);
                let len = 0.4 + 0.35 * ((t * 6.0 + s).sin() * 0.5 + 0.5);
                f.rect(s * 0.35 - 0.07, -0.08, 0.14, len, alpha(TEAR, a * 0.9));
                f.disc(s * 0.35, -0.08 + len, 0.1, alpha(TEAR, a));
            }
            f.arc(0.0, 0.55 + (t * 14.0).sin() * 0.02, 0.3, 0.09, PI + 0.4, TAU - 0.4, ink);
            caption(p, r, S::FunLost, a, scale);
        }
        3 => {
            for s in [-1.0f32, 1.0] {
                f.disc(s * 0.33, -0.2, 0.2, alpha(pal::WHITE, a));
                f.disc(s * 0.33, -0.2, 0.09, ink);
            }
            f.ellipse(0.0, 0.38, 0.17, 0.24, ink);
            let k = (t * 5.0).sin() * 0.05;
            f.rect(1.05, -1.0 + k, 0.14, 0.5, alpha(pal::RED, a));
            f.disc(1.12, -0.32 + k, 0.08, alpha(pal::RED, a));
        }
        4 => {
            for s in [-1.0f32, 1.0] {
                f.arc(s * 0.35, -0.22, 0.16, 0.08, 0.3, PI - 0.3, ink);
            }
            f.ellipse(0.0, 0.4, 0.12 + (t * 2.0).sin().abs() * 0.05, 0.1, ink);
            for i in 0..3 {
                let k = ((t * 0.7 + i as f32 / 3.0) % 1.0) as f32;
                let zx = 0.8 + k * 0.6;
                let zy = -0.7 - k * 0.9;
                let s = 0.12 + k * 0.1;
                let c = alpha(pal::WHITE, a * (1.0 - k));
                f.seg(zx - s, zy - s, zx + s, zy - s, 0.06, c);
                f.seg(zx + s, zy - s, zx - s, zy + s, 0.06, c);
                f.seg(zx - s, zy + s, zx + s, zy + s, 0.06, c);
            }
            caption(p, r, S::FunHurry, a, scale);
        }
        5 => {
            for s in [-1.0f32, 1.0] {
                eye(s * 0.33);
                f.seg(s * 0.6, -0.5, s * 0.15, -0.32, 0.1, ink);
                let k = (t * 1.8 + s).fract();
                f.disc(s * (0.9 + k * 0.3), -0.7 - k * 0.6, 0.12 + k * 0.15, alpha(pal::WHITE, a * 0.7 * (1.0 - k)));
            }
            f.rect(-0.38, 0.25, 0.76, 0.24, alpha(pal::WHITE, a));
            for i in 0..4 {
                f.rect(-0.38 + i as f32 * 0.19, 0.25, 0.03, 0.24, ink);
            }
            f.seg(-0.38, 0.37, 0.38, 0.37, 0.03, ink);
        }
        6 => {
            f.rrect(-0.72, -0.4, 0.62, 0.34, 0.1, ink);
            f.rrect(0.1, -0.4, 0.62, 0.34, 0.1, ink);
            f.seg(-0.1, -0.3, 0.1, -0.3, 0.07, ink);
            let g = ((t * 0.8) % 1.6) - 0.3;
            if (0.0..1.0).contains(&g) {
                art::sparkle(f.p(-0.6 + g * 1.2, -0.28), r * 0.22, t, alpha(pal::WHITE, a));
            }
            f.arc(0.0, 0.1, 0.42, 0.09, 0.35, PI - 0.35, ink);
        }
        7 => {
            for s in [-1.0f32, 1.0] {
                f.arc(s * 0.35, -0.22, 0.16, 0.08, 0.3, PI - 0.3, ink);
                f.disc(s * 0.55, 0.15, 0.13, alpha(PINK, a * 0.5));
            }
            f.disc(0.12, 0.38, 0.13, alpha(PINK, a));
            f.ring(0.12, 0.38, 0.13, 0.05, ink);
            for i in 0..2 {
                let k = ((t * 0.9 + i as f32 * 0.5) % 1.0) as f32;
                heart(&f, 0.7 + k * 0.4 + (k * 9.0).sin() * 0.1, -0.2 - k * 1.1, 0.16, alpha(PINK, a * (1.0 - k)));
            }
        }
        8 => {
            eye(-0.33);
            eye(0.33);
            f.arc(0.0, 0.1, 0.4, 0.09, 0.3, PI - 0.3, ink);
            f.tri((-0.45, -0.75), (0.15, -0.95), (-0.3, -1.65), alpha(Color::new(0.4, 0.9, 1.0, 1.0), a));
            f.disc(-0.3, -1.65, 0.1, alpha(pal::YELLOW, a));
            let blow = 0.3 + 0.4 * ((t * 4.0).sin() * 0.5 + 0.5);
            f.capsule(0.15, 0.4, 0.15 + blow, 0.45, 0.12, alpha(pal::MAGENTA, a));
            for i in 0..8 {
                let k = ((t * 0.6 + art::hash(i) * 1.0) % 1.0) as f32;
                let x = (art::hash(i + 20) - 0.5) * 2.6;
                let cols = [pal::YELLOW, pal::CYAN, pal::MAGENTA, pal::GREEN];
                f.rect(x, -1.3 + k * 2.4, 0.1, 0.1, alpha(cols[i as usize % 4], a * (1.0 - k)));
            }
        }
        _ => {
            eye(-0.33);
            f.arc(0.33, -0.2, 0.15, 0.08, PI + 0.3, TAU - 0.3, ink);
            f.half(0.0, 0.22, 0.42, 0.28, false, ink);
            let wag = (t * 8.0).sin() * 0.06;
            f.ellipse(0.12 + wag, 0.42, 0.16, 0.2, alpha(PINK, a));
        }
    }
}

fn caption(p: Vec2, r: f32, s: S, a: f32, scale: f32) {
    let text = crate::i18n::tr(s);
    let size = 15.0 * scale;
    let w = crate::common::text_width(text, size) + 14.0;
    let rect = Rect::new(p.x - w / 2.0, p.y + r * 0.95, w, size * 1.5);
    art::rrect(rect, 8.0, alpha(INK, 0.85 * a));
    crate::common::text_center(text, p.x, rect.y + size * 1.08, size, alpha(pal::WHITE, a));
}


const TOMATO: Color = Color::new(0.95, 0.22, 0.18, 1.0);
const LEAF: Color = Color::new(0.30, 0.80, 0.30, 1.0);
const YOLK: Color = Color::new(1.0, 0.78, 0.15, 1.0);
const WATER: Color = Color::new(0.35, 0.70, 1.0, 1.0);
const SOLE: Color = Color::new(0.20, 0.55, 0.95, 1.0);

/// One thing to throw, radius `r`, turned by `rot`.
pub fn draw_item(p: Vec2, r: f32, item: u8, rot: f32) {
    let f = WORLD.sub(p.x, p.y, rot, r, r);
    art::disc(p + vec2(0.0, r * 0.15), r * 1.05, alpha(INK, 0.35));
    match item {
        0 => {
            f.disc(0.0, 0.0, 1.0, TOMATO);
            f.disc(-0.3, -0.3, 0.3, alpha(pal::WHITE, 0.35));
            f.star(0.0, -0.85, 0.5, 0.18, 5, 0.0, LEAF);
        }
        1 => {
            f.ellipse(0.0, 0.0, 0.78, 1.0, Color::new(0.98, 0.95, 0.88, 1.0));
            f.ellipse(-0.25, -0.35, 0.18, 0.25, alpha(pal::WHITE, 0.8));
        }
        2 => {
            f.rrect(-0.55, -1.1, 1.1, 2.2, 0.5, SOLE);
            f.rrect(-0.42, -0.95, 0.84, 1.9, 0.4, Color::new(0.55, 0.80, 1.0, 1.0));
            f.seg(0.0, -0.7, -0.45, 0.1, 0.18, pal::ORANGE);
            f.seg(0.0, -0.7, 0.45, 0.1, 0.18, pal::ORANGE);
            f.disc(0.0, -0.7, 0.12, pal::ORANGE);
        }
        3 => {
            f.disc(0.0, 0.0, 1.0, WATER);
            f.tri((-0.18, 1.18), (0.18, 1.18), (0.0, 0.92), WATER);
            f.disc(-0.35, -0.35, 0.25, alpha(pal::WHITE, 0.5));
        }
        4 => {
            for i in 0..5 {
                let a = i as f32 * TAU / 5.0;
                f.disc(a.cos() * 0.55, a.sin() * 0.55, 0.45, Color::new(1.0, 0.55, 0.75, 1.0));
            }
            f.disc(0.0, 0.0, 0.38, pal::YELLOW);
        }
        5 => heart(&f, 0.0, -0.1, 0.9, PINK),
        _ => {
            f.disc(0.0, 0.15, 0.9, Color::new(0.15, 0.13, 0.22, 1.0));
            f.disc(-0.3, -0.15, 0.22, alpha(pal::WHITE, 0.3));
            f.rect(-0.15, -0.95, 0.3, 0.25, pal::DIM);
            f.seg(0.0, -0.95, 0.3, -1.35, 0.1, Color::new(0.8, 0.6, 0.3, 1.0));
            f.star(0.3, -1.4, 0.35, 0.12, 6, rot * 3.0, pal::YELLOW);
        }
    }
}

/// What a throw leaves at the seat it hit, `k` (0 to 1) through it.
pub fn draw_hit(p: Vec2, r: f32, item: u8, k: f32, t: f32) {
    let fade = (1.0 - (k - 0.7).max(0.0) / 0.3).clamp(0.0, 1.0);
    let grow = crate::art::ease_out((k / 0.15).min(1.0));
    let f = WORLD.sub(p.x, p.y, 0.0, r, r);
    match item {
        0 | 1 | 3 => {
            let c = [TOMATO, Color::new(0.98, 0.95, 0.88, 1.0), WATER][[0, 1, 0, 2][item as usize]];
            for i in 0..9 {
                let a = art::hash(i + item as u32 * 13) * TAU;
                let d = (0.6 + art::hash(i + 40) * 1.3) * grow;
                f.disc(a.cos() * d, a.sin() * d + k * 0.8 * art::hash(i + 7), 0.25 + art::hash(i + 3) * 0.3, alpha(c, 0.9 * fade));
            }
            f.disc(0.0, 0.0, 1.1 * grow, alpha(c, 0.95 * fade));
            if item == 1 {
                f.disc(0.1, 0.0, 0.5 * grow, alpha(YOLK, fade));
            }
            if item == 3 {
                f.ring(0.0, 0.0, 1.0 + k * 2.5, 0.12, alpha(WATER, 0.7 * (1.0 - k)));
            }
        }
        2 => {
            art::sparkle(p, r * 1.6 * grow, 0.0, alpha(pal::WHITE, fade));
            for i in 0..3 {
                let a = t * 6.0 + i as f32 * TAU / 3.0;
                f.star(a.cos() * 1.6, -0.9 + a.sin() * 0.5, 0.4, 0.16, 5, a, alpha(pal::YELLOW, fade));
            }
        }
        4 | 5 => {
            for i in 0..7 {
                let a = art::hash(i + 70) * TAU;
                let x = a.cos() * 1.4 * grow + (t * 3.0 + i as f32).sin() * 0.2;
                let y = -0.4 - k * 2.2 * (0.6 + art::hash(i + 90) * 0.6);
                if item == 4 {
                    f.ellipse(x, y, 0.3, 0.2, alpha(Color::new(1.0, 0.55, 0.75, 1.0), fade));
                } else {
                    heart(&f, x, y, 0.35, alpha(PINK, fade));
                }
            }
        }
        _ => {
            if k < 0.2 {
                art::sparkle(p, r * 3.0 * (k / 0.2), k * 4.0, alpha(pal::YELLOW, 1.0 - k / 0.2));
            }
            for i in 0..6 {
                let a = i as f32 * TAU / 6.0 + 0.3;
                let d = 0.6 + k * 1.4;
                f.disc(a.cos() * d, a.sin() * d - k * 0.6, 0.6 + k * 0.6, alpha(Color::new(0.55, 0.55, 0.6, 1.0), 0.7 * fade));
            }
            f.disc(0.0, -k * 0.6, 0.9 + k * 0.5, alpha(Color::new(0.7, 0.7, 0.75, 1.0), 0.6 * fade));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_counts_match_the_server() {
        let ts = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/server/src/tables/chat.ts")).expect("chat.ts");
        assert!(ts.contains(&format!("export const STICKERS = {STICKERS};")));
        assert!(ts.contains(&format!("export const THROWABLES = {THROWABLES};")));
    }

    #[test]
    fn a_throw_flies_then_lands_at_its_target_then_goes() {
        let mut f = Fun::default();
        f.throw(1, 2, 0);
        f.throw(1, 1, 0);
        f.throw(1, 2, 99);
        assert_eq!(f.throws.len(), 1);
        f.update(FLIGHT * 0.5);
        assert_eq!(f.last_hit, None);
        f.update(FLIGHT * 0.6);
        assert_eq!(f.last_hit, Some((2, 0)));
        f.update(HIT);
        assert!(f.throws.is_empty());
        f.sticker(3, 5);
        f.sticker(3, 6);
        assert_eq!(f.stickers, vec![(3, 6, 0.0)]);
        f.drop_from(3);
        assert!(f.stickers.is_empty());
    }
}
