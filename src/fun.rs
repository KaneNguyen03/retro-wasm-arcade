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
            let age = if calm() { FLIGHT } else { 0.0 };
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
    /// come from and go to, kept clear of what `room` holds.
    pub fn draw(&self, room: &Room, seats: &[Spot]) {
        let still = calm();
        let spot = |seat: u8| seats.iter().find(|s| s.seat == seat);
        for &(seat, id, age) in &self.reactions {
            let Some(s) = spot(seat) else { continue };
            draw_reaction(room, s, id, pop(age, still), fade(age, REACT));
        }
        for &(seat, id, age) in &self.stickers {
            let Some(s) = spot(seat) else { continue };
            draw_sticker(room, s, id, pop(age, still), fade(age, STICK));
        }
        for th in &self.throws {
            let (Some(a), Some(b)) = (spot(th.from), spot(th.to)) else { continue };
            let r = 16.0 * room.scale;
            let (c, s) = hit_at(hit_box(room, b, th.item), th.item);
            if th.age < FLIGHT {
                let k = th.age / FLIGHT;
                let lift = (a.at.distance(c) * 0.35).max(80.0).min((a.at.y.min(c.y) - r - 6.0).max(0.0));
                let p = a.at.lerp(c, k) - vec2(0.0, lift * 4.0 * k * (1.0 - k));
                draw_item(p, r, th.item, th.age * 9.0);
            } else {
                let k = if still { 0.45 } else { ((th.age - FLIGHT) / HIT).min(1.0) };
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

fn pop(age: f32, still: bool) -> f32 {
    let k = (age / motion::CARD).min(1.0);
    if still {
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

/// What the effects at a table keep clear of, on a field of `size`: the
/// seats' plates, what the game draws that they must not cover, and the
/// chat's buttons. `measure` gives a text's width at a size.
pub struct Room<'a> {
    pub size: Vec2,
    /// The effects' size: 1 in portrait, larger in landscape.
    pub scale: f32,
    /// Every area the effects keep clear of.
    pub avoid: Vec<Rect>,
    pub measure: &'a dyn Fn(&str, f32) -> f32,
}

impl Room<'_> {
    /// Whether `r` is on the field and clear of everything to avoid.
    pub fn clear(&self, r: Rect) -> bool {
        r.x >= 0.0 && r.y >= 0.0 && r.right() <= self.size.x && r.bottom() <= self.size.y && !self.avoid.iter().any(|a| a.overlaps(&r))
    }

    fn pick(&self, options: &[Rect]) -> Rect {
        options.iter().copied().find(|&r| self.clear(r)).unwrap_or(options[0])
    }

    fn span(&self, left: f32, right: f32, mid: f32) -> (f32, f32) {
        let mut span = (0.0f32, self.size.y);
        for a in self.avoid.iter().filter(|a| a.x < right && a.right() > left) {
            if a.bottom() <= mid {
                span.0 = span.0.max(a.bottom() + 4.0);
            } else if a.y >= mid {
                span.1 = span.1.min(a.y - 4.0);
            }
        }
        span
    }
}

/// A reaction's phrase (4 to 7), or `None` for a face.
pub fn reaction_text(id: u8) -> Option<&'static str> {
    id.checked_sub(4).and_then(|i| REACT_PHRASES.get(i as usize)).map(|s| crate::i18n::tr(*s))
}

const REACT_SIDE: f32 = 32.0;
/// A bubble's tail.
pub const TAIL: f32 = 8.0;

/// Where reaction `id` goes for `spot` at full size: over the seat, or under
/// its plate (seats along the top edge), else the other one, else beside the
/// plate or the face, else along the face's row; and its tail: down (over),
/// up (under) or none (beside).
pub fn reaction_box(room: &Room, spot: &Spot, id: u8) -> (Rect, Option<bool>) {
    let w = reaction_text(id).map_or(REACT_SIDE, |s| (room.measure)(s, ty::LABEL) + 24.0);
    let (at, h) = (spot.at, REACT_SIDE);
    let x = (at.x - w / 2.0).min(room.size.x - 4.0 - w).max(4.0);
    let over = Rect::new(x, at.y - 34.0 - h, w, h);
    let under = Rect::new(x, spot.plate.map_or(at.y + 40.0, |p| p.bottom()) + TAIL + 4.0, w, h);
    let face = Rect::new(at.x - 30.0, at.y - 30.0, 60.0, 60.0);
    let side = spot.plate.unwrap_or(face);
    let (l, r) = free_span(&room.avoid, Rect::new(0.0, at.y - h / 2.0, room.size.x, h), (4.0, room.size.x - 4.0), at.x, w);
    let slid = Rect::new((at.x - w / 2.0).clamp(l, (r - w).max(l)), at.y - h / 2.0, w, h);
    let beside = [side, face].map(|s| [Rect::new(s.right() + 4.0, s.center().y - h / 2.0, w, h), Rect::new(s.x - 4.0 - w, s.center().y - h / 2.0, w, h)]).concat().into_iter().chain([slid]);
    let tailed = |r: Rect| Rect::new(r.x, r.y - TAIL, r.w, r.h + 2.0 * TAIL);
    let first = if spot.below || over.y - TAIL < 4.0 { [under, over] } else { [over, under] };
    let pick = first.into_iter().find(|&r| room.clear(tailed(r))).or_else(|| beside.into_iter().find(|&r| room.clear(r))).unwrap_or(first[0]);
    (pick, if pick == over { Some(true) } else if pick == under { Some(false) } else { None })
}

fn draw_reaction(room: &Room, s: &Spot, id: u8, k: f32, a: f32) {
    let (full, tail) = reaction_box(room, s, id);
    let c = full.center();
    let r = Rect::new(c.x - full.w * k / 2.0, c.y - full.h * k / 2.0, full.w * k, full.h * k);
    match reaction_text(id) {
        Some(text) => cream(r, s.at.x, tail, text, ty::LABEL * k, ty::LABEL, a),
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

fn cream(r: Rect, tip_x: f32, down: Option<bool>, text: &str, size: f32, rest: f32, a: f32) {
    let c = alpha(CREAM, a);
    art::rrect(r, 14.0f32.min(r.h / 2.0), c);
    if let Some(down) = down {
        let x = tail_x(r, tip_x);
        let t = TAIL * size / rest;
        let (edge, tip) = if down { (r.bottom() - 1.0, r.bottom() + t) } else { (r.y + 1.0, r.y - t) };
        WORLD.tri((x - t, edge), (x + t, edge), (x, tip), c);
    }
    crate::common::text_scaled(text, r.center().x, r.center().y + size * 0.35, size, rest, alpha(INK, a));
}

/// A sticker face's cell side at scale 1.
pub const FACE: f32 = 66.0;

const PHRASE: f32 = 18.0;

fn caption_text(id: u8) -> Option<&'static str> {
    match id {
        2 => Some(crate::i18n::tr(S::FunLost)),
        4 => Some(crate::i18n::tr(S::FunHurry)),
        _ => None,
    }
}

/// Where sticker `id` goes for `spot`: its face's cell or its phrase's
/// bubble (tail included), over the face and above the plate, smaller under
/// anything above it; and its caption (stickers 2 and 4): over the face,
/// else beside it, else under the plate.
pub fn sticker_boxes(room: &Room, spot: &Spot, id: u8) -> (Rect, Option<Rect>) {
    let wh = match PHRASES.get((id as usize).wrapping_sub(10)) {
        Some(&s) => vec2((room.measure)(crate::i18n::tr(s), PHRASE * room.scale) + 24.0, (PHRASE * 2.0 + TAIL) * room.scale),
        None => Vec2::splat(FACE * room.scale),
    };
    let at = spot.at;
    let mid = at.y - 10.0;
    let (left, right) = free_span(&room.avoid, Rect::new(0.0, mid, room.size.x, 0.0), (6.0, room.size.x - 6.0), at.x, wh.x / 2.0);
    let wide = wh.x.min(right - left);
    let x = (at.x - wide / 2.0).clamp(left, (right - wide).max(left));
    let (top, floor) = room.span(x, x + wide, mid);
    let bottom = (mid + wh.y / 2.0).min(floor);
    let k = ((bottom - top.max(6.0)) / wh.y).min(wide / wh.x).clamp(0.5, 1.0);
    let (w, h) = (wh.x * k, wh.y * k);
    let face = Rect::new(x + (wide - w) / 2.0, bottom - h, w, h);
    let caption = caption_text(id).map(|text| {
        let t = 15.0 * room.scale;
        let (w, h) = ((room.measure)(text, t) + 14.0, t * 1.5);
        let x = (face.center().x - w / 2.0).clamp(4.0, room.size.x - w - 4.0);
        let mid = face.bottom() - h;
        let plate = spot.plate.unwrap_or(face);
        let by_plate = plate.center().y - h / 2.0;
        room.pick(&[
            Rect::new(x, face.y - 4.0 - h, w, h),
            Rect::new(face.right() + 4.0, mid, w, h),
            Rect::new(face.x - 4.0 - w, mid, w, h),
            Rect::new(face.right() + 4.0, face.y, w, h),
            Rect::new(face.x - 4.0 - w, face.y, w, h),
            Rect::new(plate.right() + 4.0, by_plate, w, h),
            Rect::new(plate.x - 4.0 - w, by_plate, w, h),
            Rect::new(x, plate.bottom() + 4.0, w, h),
        ])
    });
    (face, caption)
}

/// The span of `(lo, hi)` free of every block crossing `band` (4 units
/// apart): the one nearest `near` at least `min` wide, else the widest.
pub fn free_span(blocks: &[Rect], band: Rect, (lo, hi): (f32, f32), near: f32, min: f32) -> (f32, f32) {
    let cuts: Vec<(f32, f32)> = blocks.iter().filter(|b| b.overlaps(&band)).map(|b| (b.x - 4.0, b.right() + 4.0)).collect();
    let spans: Vec<(f32, f32)> = std::iter::once(lo)
        .chain(cuts.iter().map(|c| c.1))
        .filter(|&x| x >= lo && !cuts.iter().any(|c| c.0 < x && x < c.1))
        .map(|x| (x, cuts.iter().map(|c| c.0).filter(|&f| f >= x).fold(hi, f32::min)))
        .filter(|s| s.1 > s.0)
        .collect();
    let off = |s: &(f32, f32)| (s.0 - near).max(near - s.1).max(0.0);
    let widest = spans.iter().copied().max_by(|a, b| (a.1 - a.0).total_cmp(&(b.1 - b.0)));
    spans.iter().copied().filter(|s| s.1 - s.0 >= min).min_by(|a, b| off(a).total_cmp(&off(b))).or(widest).unwrap_or((lo, lo))
}

const HIT_REACH: [(f32, f32); 7] = [(2.45, 3.25), (2.45, 3.25), (1.8, 1.6), (3.6, 3.6), (3.5, 0.5), (3.5, 0.5), (3.8, 3.0)];

/// What a throw's hit (`item`) fills at `spot`: over the face, narrowed or
/// moved along its middle row off anything there, raised at most to the top
/// of the face before it shrinks to stay clear of the plate and of what is
/// above and below it.
pub fn hit_box(room: &Room, spot: &Spot, item: u8) -> Rect {
    let r = 16.0 * room.scale;
    let (up, down) = HIT_REACH[item.min(6) as usize];
    let (at, mid) = (spot.at, spot.at.y - 10.0);
    let (left, right) = free_span(&room.avoid, Rect::new(0.0, mid, room.size.x, 0.0), (0.0, room.size.x), at.x, 0.0);
    let half = (3.6 * r).min((right - left) / 2.0);
    let x = at.x.clamp(left + half, right - half);
    let (ceiling, floor) = room.span(x - half, x + half, mid);
    let s = (half / 3.6).min((floor - ceiling) / (up + down)).min((floor - at.y + 20.0) / down).max(0.0);
    let c = mid.clamp(ceiling + up * s, (floor - down * s).max(ceiling + up * s));
    Rect::new(x - 3.6 * s, c - up * s, 7.2 * s, (up + down) * s)
}

fn hit_at(r: Rect, item: u8) -> (Vec2, f32) {
    let s = r.w / 7.2;
    (vec2(r.center().x, r.y + HIT_REACH[item.min(6) as usize].0 * s), s)
}

fn draw_sticker(room: &Room, spot: &Spot, id: u8, k: f32, a: f32) {
    if a <= 0.01 {
        return;
    }
    let (r, caption) = sticker_boxes(room, spot, id);
    if let Some(&phrase) = PHRASES.get((id as usize).wrapping_sub(10)) {
        let fit = r.h / ((PHRASE * 2.0 + TAIL) * room.scale);
        let tail = TAIL * room.scale * fit;
        let body = Rect::new(r.center().x - r.w * k / 2.0, r.bottom() - tail - (r.h - tail) * k, r.w * k, (r.h - tail) * k);
        cream(body, spot.at.x, Some(true), crate::i18n::tr(phrase), PHRASE * room.scale * fit * k, PHRASE, a);
        return;
    }
    face_sticker(r.center(), r.w * k, id, a);
    if let (Some(c), Some(text)) = (caption, caption_text(id)) {
        let t = 15.0 * room.scale;
        art::rrect(c, 8.0, alpha(INK, 0.85 * a));
        crate::common::text_center(text, c.center().x, c.y + t * 1.08, t, alpha(pal::WHITE, a));
    }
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
    fn a_free_span_is_found_among_blocks_in_any_order() {
        let band = Rect::new(0.0, 0.0, 100.0, 10.0);
        let b = |x: f32, w: f32| Rect::new(x, 0.0, w, 10.0);
        let blocks = [b(60.0, 10.0), b(0.0, 10.0), b(30.0, 5.0), b(32.0, 10.0), b(50.0, 5.0), b(20.0, 5.0).offset(vec2(0.0, 30.0))];
        let span = |near: f32, min: f32| free_span(&blocks, band, (0.0, 100.0), near, min);
        assert_eq!(span(20.0, 0.0), (14.0, 26.0));
        assert_eq!(span(20.0, 20.0), (74.0, 100.0));
        assert_eq!(span(20.0, 40.0), (74.0, 100.0));
        assert_eq!(span(52.0, 0.0), (74.0, 100.0));
        assert_eq!(span(48.0, 0.0), (14.0, 26.0));
        assert_eq!(free_span(&[], band, (0.0, 100.0), 20.0, 0.0), (0.0, 100.0));
    }

    #[test]
    fn a_sticker_pops_from_0_6_past_1_06_then_rests_and_fades_out_and_never_pops_under_reduced_motion() {
        assert!((pop(0.0, false) - 0.6).abs() < 1e-4);
        let peak = (0..=200).map(|i| pop(motion::CARD * i as f32 / 200.0, false)).fold(0.0, f32::max);
        assert!((peak - 1.06).abs() < 1e-3, "{peak}");
        assert!((pop(motion::CARD, false) - 1.0).abs() < 1e-5 && (pop(STICK, false) - 1.0).abs() < 1e-5);
        assert_eq!((pop(0.0, true), pop(0.1, true)), (1.0, 1.0), "reduced motion: no pop");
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
