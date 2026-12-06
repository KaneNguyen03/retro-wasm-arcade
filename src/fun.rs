use crate::art::{self, WORLD};
use crate::common::{alpha, calm, pal};
use crate::emoji;
use crate::i18n::S;
use crate::sound::{self, Sfx};
use crate::theme::emoji::{CREAM, INK};
use crate::theme::{motion, ty};
use macroquad::prelude::*;
use std::f32::consts::TAU;

pub use proto::{STICKERS, THROWABLES};

/// The phrases, stickers 10 to 13. Friendly teasing, no insults.
pub const PHRASES: [S; 4] = [S::FunEasy, S::FunIsThatAll, S::FunLucky, S::FunWatch];
/// What each throwable is called.
pub const ITEMS: [S; THROWABLES] = [S::FunTomato, S::FunEgg, S::FunSlipper, S::FunBalloon, S::FunFlower, S::FunHeart, S::FunBomb];

/// The faces of reactions 0 to 3: a smile, a laugh, surprise, a frown.
pub const REACT_FACES: [char; 4] = ['\u{1F642}', '\u{1F604}', '\u{1F62E}', '\u{1F641}'];
/// The preset reactions (the server's `react`, `tables::REACTIONS` of them):
/// four faces, then four short phrases.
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

/// One seat, as the chat and these effects see it.
#[derive(Clone, Copy, Debug)]
pub struct Spot {
    /// The server's seat number.
    pub seat: u8,
    /// Where bubbles, stickers and throws point.
    pub at: Vec2,
    /// What a tap opens the seat's sheet from (empty for one's own seat).
    pub area: Rect,
    /// Bubbles go under this seat (seats along the top edge), not over it.
    pub below: bool,
    /// The seat's name plate, which nothing at the seat covers.
    pub plate: Option<Rect>,
}

impl Spot {
    pub fn new(seat: u8, at: Vec2, area: Rect, below: bool, plate: Option<Rect>) -> Spot {
        Spot { seat, at, area, below, plate }
    }
}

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

    /// Reactions, stickers and throws over the table, at the `seats` they
    /// come from and go to, on a field of `size`.
    pub fn draw(&self, seats: &[Spot], size: Vec2, scale: f32) {
        let spot = |seat: u8| seats.iter().find(|s| s.seat == seat);
        for &(seat, id, age) in &self.reactions {
            let Some(s) = spot(seat) else { continue };
            draw_reaction(s, id, pop(age), fade(age, REACT), size);
        }
        for &(seat, id, age) in &self.stickers {
            let Some(s) = spot(seat) else { continue };
            draw_sticker(s, id, pop(age), fade(age, STICK), size, scale);
        }
        for th in &self.throws {
            let (Some(a), Some(b)) = (spot(th.from), spot(th.to)) else { continue };
            let r = 16.0 * scale;
            let (c, s) = hit_at(hit_rect(b.at, b.plate, r));
            if th.age < FLIGHT {
                let k = th.age / FLIGHT;
                let lift = (a.at.distance(c) * 0.35).max(80.0).min((a.at.y.min(c.y) - r - 6.0).max(0.0));
                let p = a.at.lerp(c, k) - vec2(0.0, lift * 4.0 * k * (1.0 - k));
                draw_item(p, r, th.item, th.age * 9.0);
            } else {
                let k = if calm() { 0.45 } else { ((th.age - FLIGHT) / HIT).min(1.0) };
                draw_hit(c, s, th.item, k, th.age);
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

/// How big a reaction or sticker is `age` seconds in: from 0.6 up to 1.06,
/// then 1 after `motion::CARD`; 1 at once under reduced motion.
pub fn pop(age: f32) -> f32 {
    let k = (age / motion::CARD).min(1.0);
    if calm() {
        1.0
    } else if k < 0.7 {
        0.6 + 0.46 * art::ease_out(k / 0.7)
    } else {
        1.06 - 0.06 * art::smooth((k - 0.7) / 0.3)
    }
}

fn fade(age: f32, life: f32) -> f32 {
    ((life - age) / 0.2).clamp(0.0, 1.0)
}

/// A reaction's phrase (4 to 7), or `None` for a face.
pub fn reaction_text(id: u8) -> Option<&'static str> {
    id.checked_sub(4).and_then(|i| REACT_PHRASES.get(i as usize)).map(|s| crate::i18n::tr(*s))
}

/// A reaction's width at full size: a 32 dp face, or a phrase's bubble.
pub fn reaction_width(id: u8) -> f32 {
    reaction_text(id).map_or(REACT_SIDE, |s| crate::common::text_width(s, ty::LABEL) + 24.0)
}

const REACT_SIDE: f32 = 32.0;
const TAIL: f32 = 8.0;

/// A reaction, `w` wide at full size, at scale `k` for the seat at `at`:
/// over the seat, or under its `plate` (seats along the top edge), on a
/// field of `size`.
pub fn reaction_rect(at: Vec2, plate: Option<Rect>, below: bool, w: f32, k: f32, size: Vec2) -> Rect {
    let (w, h) = (w * k, REACT_SIDE * k);
    let over = at.y - 34.0 * k - h;
    let y = if below || over - TAIL * k < 4.0 { plate.map_or(at.y + 40.0 * k, |p| p.bottom()) + TAIL * k + 4.0 } else { over };
    let x = (at.x - w / 2.0).min(size.x - 4.0 - w).max(4.0);
    Rect::new(x, y, w, h)
}

fn draw_reaction(s: &Spot, id: u8, k: f32, a: f32, size: Vec2) {
    let r = reaction_rect(s.at, s.plate, s.below, reaction_width(id), k, size);
    match reaction_text(id) {
        Some(text) => cream(r, s.at.x, r.y < s.at.y, text, ty::LABEL * k, ty::LABEL, a),
        None => {
            if let Some(g) = REACT_FACES.get(id as usize).and_then(|&c| emoji::glyph(c)) {
                emoji::draw(g, r.center(), r.h, a);
            }
        }
    }
}

fn tail_x(r: Rect, tip_x: f32) -> f32 {
    let inset = 12.0f32.min(r.w / 2.0);
    tip_x.clamp(r.x + inset, r.right() - inset)
}

fn cream(r: Rect, tip_x: f32, down: bool, text: &str, size: f32, rest: f32, a: f32) {
    let c = alpha(CREAM, a);
    art::rrect(r, 14.0f32.min(r.h / 2.0), c);
    let x = tail_x(r, tip_x);
    let t = TAIL * size / rest;
    let (edge, tip) = if down { (r.bottom() - 1.0, r.bottom() + t) } else { (r.y + 1.0, r.y - t) };
    WORLD.tri((x - t, edge), (x + t, edge), (x, tip), c);
    crate::common::text_scaled(text, r.center().x, r.center().y + size * 0.35, size, rest, alpha(INK, a));
}

/// A sticker's face, or a phrase's bubble with its tail (`w` by `h`), for
/// the seat at `at`: over the face, above the seat's `plate`, smaller when
/// the seat sits too near the top edge.
pub fn sticker_rect(at: Vec2, plate: Option<Rect>, w: f32, h: f32, size: Vec2) -> Rect {
    let bottom = (at.y - 10.0 + h / 2.0).min(plate.map_or(f32::MAX, |p| p.y - 4.0));
    let k = ((bottom - 6.0) / h).clamp(0.0, 1.0);
    let (w, h) = (w * k, h * k);
    let x = (at.x - w / 2.0).clamp(6.0, size.x - w - 6.0);
    Rect::new(x, bottom - h, w, h)
}

/// A sticker caption `w` by `h` over the `face`, or under the seat's
/// `plate` when the face sits at the top edge.
pub fn caption_rect(face: Rect, plate: Option<Rect>, w: f32, h: f32, size: Vec2) -> Rect {
    let x = (face.center().x - w / 2.0).clamp(4.0, size.x - w - 4.0);
    let y = face.y - 4.0 - h;
    Rect::new(x, if y >= 4.0 { y } else { plate.map_or(face.bottom(), |p| p.bottom()) + 4.0 }, w, h)
}

/// What a throw's hit fills for the seat at `at` (`r` the thrown thing's
/// size): over the face, above the seat's `plate`.
pub fn hit_rect(at: Vec2, plate: Option<Rect>, r: f32) -> Rect {
    let c = at - vec2(0.0, 10.0);
    let s = plate.map_or(r, |p| r.min((p.y - 4.0 - c.y) / 3.6)).max(0.0);
    Rect::new(c.x - 3.6 * s, c.y - 3.8 * s, 7.2 * s, 7.4 * s)
}

fn hit_at(r: Rect) -> (Vec2, f32) {
    let s = r.w / 7.2;
    (vec2(r.center().x, r.y + 3.8 * s), s)
}

/// A sticker face's cell side at scale 1.
pub const FACE: f32 = 66.0;

const PHRASE: f32 = 18.0;

fn sticker_size(id: u8, scale: f32) -> Vec2 {
    match PHRASES.get((id as usize).wrapping_sub(10)) {
        Some(&s) => vec2(crate::common::text_width(crate::i18n::tr(s), PHRASE * scale) + 24.0, (PHRASE * 2.0 + TAIL) * scale),
        None => Vec2::splat(FACE * scale),
    }
}

fn draw_sticker(spot: &Spot, id: u8, k: f32, a: f32, size: Vec2, scale: f32) {
    if a <= 0.01 {
        return;
    }
    let wh = sticker_size(id, scale);
    let r = sticker_rect(spot.at, spot.plate, wh.x, wh.y, size);
    if let Some(&phrase) = PHRASES.get((id as usize).wrapping_sub(10)) {
        let fit = r.h / wh.y;
        let tail = TAIL * scale * fit;
        let body = Rect::new(r.center().x - r.w * k / 2.0, r.bottom() - tail - (r.h - tail) * k, r.w * k, (r.h - tail) * k);
        cream(body, spot.at.x, true, crate::i18n::tr(phrase), PHRASE * scale * fit * k, PHRASE, a);
        return;
    }
    face_sticker(r.center(), r.w * k, id, a);
    let text = match id {
        2 => crate::i18n::tr(S::FunLost),
        4 => crate::i18n::tr(S::FunHurry),
        _ => return,
    };
    let t = 15.0 * scale;
    let c = caption_rect(r, spot.plate, crate::common::text_width(text, t) + 14.0, t * 1.5, size);
    art::rrect(c, 8.0, alpha(INK, 0.85 * a));
    crate::common::text_center(text, c.center().x, c.y + t * 1.08, t, alpha(pal::WHITE, a));
}

/// Sticker face `id` (0 to 9) in a cell `side` across, at alpha `a`.
pub fn face_sticker(c: Vec2, side: f32, id: u8, a: f32) {
    if let Some(g) = emoji::sticker(id) {
        emoji::draw(g, c, side, a);
    }
}

const TOMATO: Color = Color::new(0.95, 0.22, 0.18, 1.0);
const LEAF: Color = Color::new(0.30, 0.80, 0.30, 1.0);
const YOLK: Color = Color::new(1.0, 0.78, 0.15, 1.0);
const WATER: Color = Color::new(0.35, 0.70, 1.0, 1.0);
const SOLE: Color = Color::new(0.20, 0.55, 0.95, 1.0);

fn heart(c: Vec2, side: f32, a: f32) {
    if let Some(g) = emoji::glyph('\u{2764}') {
        emoji::draw(g, c, side, a);
    }
}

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
        5 => heart(p, r * 2.2, 1.0),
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
                    heart(f.p(x, y), r * 0.85, fade);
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
    fn a_sticker_pops_from_0_6_past_1_06_then_rests_and_fades_out() {
        assert!((pop(0.0) - 0.6).abs() < 1e-4);
        let peak = (0..=200).map(|i| pop(motion::CARD * i as f32 / 200.0)).fold(0.0, f32::max);
        assert!((peak - 1.06).abs() < 1e-3, "{peak}");
        assert!((pop(motion::CARD) - 1.0).abs() < 1e-5 && (pop(STICK) - 1.0).abs() < 1e-5);
        assert!(fade(1.0, STICK) == 1.0 && (fade(STICK - 0.1, STICK) - 0.5).abs() < 1e-4 && fade(STICK, STICK) == 0.0);
    }

    #[test]
    fn a_bubble_s_tail_stays_on_a_bubble_of_any_width() {
        for w in [0.0, 10.0, 23.7, 24.0, 80.0] {
            let r = Rect::new(100.0, 50.0, w, 20.0);
            for tip in [0.0, 105.0, 400.0] {
                let x = tail_x(r, tip);
                assert!(x >= r.x && x <= r.right(), "{w} {tip} {x}");
            }
        }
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
