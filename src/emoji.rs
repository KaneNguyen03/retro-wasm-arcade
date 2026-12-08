//! The chat emoji (`proto::CHAT_EMOJI`), drawn in code: one calm face style
//! on a rounded-square head, hearts and suits from the card art. Each glyph
//! is data on a 24-unit cell centred on the glyph, drawn through one
//! `art::Frame`; nothing animates itself.

use crate::art::Frame;
use crate::cards_art::{pal, suit_color, suit_mark};
use crate::common::alpha;
use crate::theme::emoji as tok;
use cards::Suit;
use macroquad::prelude::*;
use std::f32::consts::PI;

/// The cell's side, in text sizes (the `size` text is drawn at).
pub const CELL: f32 = 1.0;
/// How far an emoji moves the pen, in text sizes.
pub const ADVANCE: f32 = 1.1;
/// How far above the baseline the cell's centre sits, in text sizes.
pub const LIFT: f32 = 0.3;

/// A drawing: a chat emoji's or a sticker's.
#[derive(Clone, Copy, Debug)]
pub struct Glyph {
    turn: f32,
    parts: &'static [Part],
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Paint {
    Ink,
    Head,
    Red,
    Blue,
    Pink,
    White,
    Flame,
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Shape {
    Disc(f32, f32, f32, Paint),
    Oval(f32, f32, f32, f32, Paint),
    Rrect(f32, f32, f32, f32, f32, Paint),
    Arc(f32, f32, f32, f32, f32, f32, Paint),
    Pill(f32, f32, f32, f32, f32, Paint),
    Half(f32, f32, f32, f32, bool, Paint),
    Tri([(f32, f32); 3], Paint),
    Blob(f32, f32, f32, &'static [(f32, f32)], Paint),
    Heart(f32, f32, f32, Paint),
    Chip(Suit, bool),
}

use Paint::*;
use Shape::*;

type Part = &'static [Shape];

const FACE: Part = &[Rrect(-10.5, -10.5, 21.0, 21.0, 7.5, Ink), Rrect(-9.5, -9.5, 19.0, 19.0, 6.5, Head)];
const HOT_FACE: Part = &[Rrect(-10.5, -10.5, 21.0, 21.0, 7.5, Ink), Rrect(-9.5, -9.5, 19.0, 19.0, 6.5, Red)];

const DOT: Part = &[Disc(-4.5, -2.0, 1.8, Ink), Disc(4.5, -2.0, 1.8, Ink)];
const TALL: Part = &[Oval(-4.5, -2.0, 1.6, 2.8, Ink), Oval(4.5, -2.0, 1.6, 2.8, Ink)];
const SMILE_EYES: Part = &[Arc(-4.5, -0.5, 2.4, 1.1, 1.9, 2.0, Ink), Arc(4.5, -0.5, 2.4, 1.1, 1.9, 2.0, Ink)];
const SQUINT: Part = &[
    Pill(-6.5, -4.0, -3.0, -2.0, 2.0, Ink),
    Pill(-3.0, -2.0, -6.5, 0.0, 2.0, Ink),
    Pill(6.5, -4.0, 3.0, -2.0, 2.0, Ink),
    Pill(3.0, -2.0, 6.5, 0.0, 2.0, Ink),
];
const WINK: Part = &[Arc(-4.5, -0.5, 2.4, 1.1, 1.9, 2.0, Ink), Disc(4.5, -2.0, 1.8, Ink)];
const WIDE: Part = &[
    Disc(-4.5, -2.0, 3.6, Ink),
    Disc(-4.5, -2.0, 2.8, White),
    Disc(-4.5, -2.0, 1.3, Ink),
    Disc(4.5, -2.0, 3.6, Ink),
    Disc(4.5, -2.0, 2.8, White),
    Disc(4.5, -2.0, 1.3, Ink),
];
const DOWN: Part = &[Pill(-3.0, -2.5, -6.5, -1.0, 2.0, Ink), Pill(3.0, -2.5, 6.5, -1.0, 2.0, Ink)];
const HEART_EYES: Part = &[Heart(-4.5, -2.0, 3.4, Ink), Heart(-4.5, -2.0, 2.4, Red), Heart(4.5, -2.0, 3.4, Ink), Heart(4.5, -2.0, 2.4, Red)];
const SHADES: Part = &[Rrect(-8.5, -5.0, 7.5, 5.0, 2.0, Ink), Rrect(1.0, -5.0, 7.5, 5.0, 2.0, Ink), Pill(-2.0, -3.5, 2.0, -3.5, 2.0, Ink)];

const ANGRY: Part = &[Pill(-6.5, -7.0, -2.5, -5.0, 2.0, Ink), Pill(6.5, -7.0, 2.5, -5.0, 2.0, Ink)];
const WORRIED: Part = &[Pill(-6.5, -5.5, -2.5, -7.0, 2.0, Ink), Pill(6.5, -5.5, 2.5, -7.0, 2.0, Ink)];

const SMILE: Part = &[Arc(0.0, 0.5, 5.0, 0.2, 0.8, 2.0, Ink)];
const GRIN: Part = &[Half(0.0, 2.5, 5.0, 4.0, false, Ink), Rrect(-3.5, 3.0, 7.0, 2.0, 0.5, White)];
const LAUGH: Part = &[Half(0.0, 2.0, 5.5, 5.0, false, Ink), Half(0.0, 6.0, 2.5, 1.8, true, Pink)];
const FLAT: Part = &[Pill(-3.5, 4.5, 3.5, 4.5, 2.0, Ink)];
const FROWN: Part = &[Arc(0.0, 8.5, 4.5, 1.2, 1.8, 2.0, Ink)];
const FROWN_BIG: Part = &[Arc(0.0, 9.0, 6.0, 1.15, 1.85, 2.0, Ink)];
const O: Part = &[Oval(0.0, 5.0, 1.8, 2.2, Ink)];
const BIG_O: Part = &[Oval(0.0, 5.5, 2.5, 3.0, Ink)];
const TONGUE: Part = &[Pill(2.0, 5.5, 2.0, 7.0, 6.0, Ink), Pill(2.0, 5.5, 2.0, 7.0, 4.0, Pink), Arc(0.0, 0.5, 5.0, 0.2, 0.8, 2.0, Ink)];
const WAIL: Part = &[Half(0.0, 8.0, 3.5, 4.0, true, Ink)];

const DROP: &[(f32, f32)] = &[(0.0, -1.2), (0.5, -0.4), (0.8, 0.2), (0.6, 0.75), (0.0, 1.0), (-0.6, 0.75), (-0.8, 0.2), (-0.5, -0.4)];
const BLUSH: Part = &[Oval(-7.0, 3.5, 1.8, 1.3, Pink), Oval(7.0, 3.5, 1.8, 1.3, Pink)];
const TEAR: Part = &[Blob(-6.0, 3.0, 3.2, DROP, Ink), Blob(-6.0, 3.0, 2.2, DROP, Blue)];
const STREAMS: Part = &[
    Pill(-6.5, 0.0, -6.5, 6.5, 5.0, Ink),
    Pill(-6.5, 0.0, -6.5, 6.5, 3.0, Blue),
    Pill(6.5, 0.0, 6.5, 6.5, 5.0, Ink),
    Pill(6.5, 0.0, 6.5, 6.5, 3.0, Blue),
];
const JOY_TEARS: Part = &[Blob(-9.0, -0.5, 3.2, DROP, Ink), Blob(-9.0, -0.5, 2.2, DROP, Blue), Blob(9.0, -0.5, 3.2, DROP, Ink), Blob(9.0, -0.5, 2.2, DROP, Blue)];

const HEART: Part = &[Heart(0.0, -0.5, 10.0, Ink), Heart(0.0, -0.5, 9.0, Red)];
const TWO_HEARTS: Part = &[Heart(5.0, -5.0, 5.0, Ink), Heart(5.0, -5.0, 4.0, Red), Heart(-3.0, 2.0, 7.0, Ink), Heart(-3.0, 2.0, 6.0, Red)];
const SPARKLING: Part = &[
    Heart(-1.5, 1.5, 8.0, Ink),
    Heart(-1.5, 1.5, 7.0, Red),
    Pill(3.0, -7.0, 3.5, -9.5, 4.0, Ink),
    Pill(3.0, -7.0, 3.5, -9.5, 2.0, Head),
    Pill(6.5, -5.0, 8.5, -7.0, 4.0, Ink),
    Pill(6.5, -5.0, 8.5, -7.0, 2.0, Head),
    Pill(8.5, -1.5, 10.0, -2.0, 4.0, Ink),
    Pill(8.5, -1.5, 10.0, -2.0, 2.0, Head),
];
const THUMB: Part = &[
    Rrect(-10.5, -1.5, 5.0, 12.0, 2.0, Ink),
    Rrect(-9.5, -0.5, 3.0, 10.0, 1.0, Blue),
    Rrect(-7.0, -2.5, 15.5, 13.0, 4.5, Ink),
    Pill(-2.5, -2.0, -1.5, -8.0, 7.0, Ink),
    Rrect(-6.0, -1.5, 13.5, 11.0, 3.5, Head),
    Pill(-2.5, -2.0, -1.5, -8.0, 5.0, Head),
    Pill(3.0, 2.5, 7.5, 2.5, 2.0, Ink),
    Pill(3.0, 6.0, 7.5, 6.0, 2.0, Ink),
];
const CLAP: Part = &[
    Pill(-6.5, 6.5, -2.0, -5.5, 8.0, Ink),
    Pill(-6.0, 2.0, -9.0, -0.5, 5.5, Ink),
    Pill(-6.5, 6.5, -2.0, -5.5, 6.0, Head),
    Pill(-6.0, 2.0, -9.0, -0.5, 3.5, Head),
    Pill(-1.5, 7.5, 3.5, -2.5, 8.0, Ink),
    Pill(2.5, 3.5, 6.0, 2.0, 5.5, Ink),
    Pill(-1.5, 7.5, 3.5, -2.5, 6.0, Head),
    Pill(2.5, 3.5, 6.0, 2.0, 3.5, Head),
    Pill(5.5, -7.5, 6.5, -10.0, 4.0, Ink),
    Pill(5.5, -7.5, 6.5, -10.0, 2.0, Flame),
    Pill(7.5, -5.0, 9.5, -6.5, 4.0, Ink),
    Pill(7.5, -5.0, 9.5, -6.5, 2.0, Flame),
    Pill(8.0, -2.0, 9.5, -2.0, 4.0, Ink),
    Pill(8.0, -2.0, 9.5, -2.0, 2.0, Flame),
];
const POPPER: Part = &[
    Tri([(-10.5, 10.5), (-5.0, -4.0), (4.0, 5.0)], Ink),
    Tri([(-9.0, 9.0), (-4.5, -2.5), (2.5, 4.5)], Head),
    Pill(-6.0, 1.5, -1.5, 6.0, 2.0, Ink),
    Pill(-7.5, 5.0, -5.0, 7.5, 2.0, Ink),
    Arc(-1.0, -5.0, 5.0, 1.55, 1.95, 2.0, Flame),
    Arc(4.0, -1.0, 5.0, 1.55, 1.95, 2.0, Pink),
    Arc(5.0, 5.0, 4.0, 1.55, 1.95, 2.0, Blue),
    Disc(9.0, -9.0, 1.5, Blue),
    Disc(1.0, -10.0, 1.5, Pink),
    Disc(10.0, 0.0, 1.5, Flame),
];
const FLAME_PTS: &[(f32, f32)] = &[(0.0, -11.0), (2.5, -5.0), (6.5, -8.0), (5.5, 0.0), (0.0, 4.0), (-5.5, 0.0), (-6.5, -6.0), (-2.5, -5.0)];
const FIRE: Part = &[
    Disc(0.0, 4.0, 7.0, Ink),
    Blob(0.0, 1.0, 1.15, FLAME_PTS, Ink),
    Disc(0.0, 4.0, 6.0, Flame),
    Blob(0.0, 1.0, 1.0, FLAME_PTS, Flame),
    Blob(0.0, 5.0, 2.4, DROP, Head),
];

const LIDDED: Part = &[
    Half(-4.5, -2.0, 2.2, 1.8, false, Ink),
    Half(4.5, -2.0, 2.2, 1.8, false, Ink),
    Pill(-7.0, -2.0, -2.0, -2.0, 2.0, Ink),
    Pill(2.0, -2.0, 7.0, -2.0, 2.0, Ink),
];
const SHUT: Part = &[Arc(-4.5, -3.5, 2.4, 0.1, 0.9, 2.0, Ink), Arc(4.5, -3.5, 2.4, 0.1, 0.9, 2.0, Ink)];
const RAISED: Part = &[Pill(2.5, -6.5, 6.0, -7.5, 2.0, Ink)];
const SMIRK: Part = &[Pill(-3.5, 4.5, 1.0, 4.5, 2.0, Ink), Arc(1.0, 0.5, 4.0, 0.1, 0.5, 2.0, Ink)];
const KISS: Part = &[Oval(1.0, 5.0, 2.6, 2.3, Ink), Oval(1.0, 5.0, 1.6, 1.3, Pink)];
const TEETH: Part = &[
    Rrect(-5.5, 2.5, 11.0, 6.0, 2.0, Ink),
    Rrect(-4.5, 3.5, 9.0, 4.0, 1.0, White),
    Pill(0.0, 3.5, 0.0, 7.5, 2.0, Ink),
    Pill(-4.5, 5.5, 4.5, 5.5, 2.0, Ink),
];
const BANG: Part = &[
    Pill(9.5, -9.5, 9.5, -5.5, 4.5, Ink),
    Disc(9.5, -1.5, 2.3, Ink),
    Pill(9.5, -9.5, 9.5, -5.5, 2.5, Red),
    Disc(9.5, -1.5, 1.3, Red),
];
const ZED: Part = &[
    Pill(5.0, -9.5, 9.5, -9.5, 4.0, Ink),
    Pill(9.5, -9.5, 5.0, -5.5, 4.0, Ink),
    Pill(5.0, -5.5, 9.5, -5.5, 4.0, Ink),
    Pill(5.0, -9.5, 9.5, -9.5, 2.0, Blue),
    Pill(9.5, -9.5, 5.0, -5.5, 2.0, Blue),
    Pill(5.0, -5.5, 9.5, -5.5, 2.0, Blue),
];
const LOVE: Part = &[Heart(8.5, -8.5, 3.0, Ink), Heart(8.5, -8.5, 2.0, Red)];
const HAT: Part = &[
    Tri([(1.0, -8.5), (8.5, -1.0), (10.0, -10.0)], Ink),
    Tri([(2.5, -8.0), (8.0, -2.5), (9.5, -9.5)], Flame),
    Pill(5.5, -8.5, 8.5, -5.5, 2.0, Ink),
    Disc(9.5, -9.5, 2.3, Ink),
    Disc(9.5, -9.5, 1.3, Pink),
];

const STICKERS: &[&[Part]] = &[
    &[FACE, SQUINT, LAUGH, JOY_TEARS],
    &[FACE, LIDDED, RAISED, SMIRK],
    &[FACE, DOWN, WORRIED, WAIL, STREAMS],
    &[FACE, WIDE, O, BANG],
    &[FACE, SHUT, O, ZED],
    &[HOT_FACE, DOT, ANGRY, TEETH],
    &[FACE, SHADES, SMIRK],
    &[FACE, SHUT, BLUSH, KISS, LOVE],
    &[FACE, HAT, DOT, LAUGH],
    &[FACE, WINK, TONGUE],
];

const GLYPHS: &[(char, f32, &[Part])] = &[
    ('\u{1F642}', 0.0, &[FACE, DOT, SMILE]),
    ('\u{1F60A}', 0.0, &[FACE, SMILE_EYES, BLUSH, SMILE]),
    ('\u{263A}', 0.0, &[FACE, SMILE_EYES, SMILE]),
    ('\u{1F600}', 0.0, &[FACE, DOT, GRIN]),
    ('\u{1F603}', 0.0, &[FACE, TALL, LAUGH]),
    ('\u{1F604}', 0.0, &[FACE, SMILE_EYES, LAUGH]),
    ('\u{1F601}', 0.0, &[FACE, SMILE_EYES, GRIN]),
    ('\u{1F606}', 0.0, &[FACE, SQUINT, LAUGH]),
    ('\u{1F602}', 0.0, &[FACE, SMILE_EYES, LAUGH, JOY_TEARS]),
    ('\u{1F923}', -0.35, &[FACE, SQUINT, LAUGH, JOY_TEARS]),
    ('\u{1F609}', 0.0, &[FACE, WINK, SMILE]),
    ('\u{1F61B}', 0.0, &[FACE, DOT, TONGUE]),
    ('\u{1F61C}', 0.0, &[FACE, WINK, TONGUE]),
    ('\u{1F61D}', 0.0, &[FACE, SQUINT, TONGUE]),
    ('\u{1F62E}', 0.0, &[FACE, DOT, O]),
    ('\u{1F632}', 0.0, &[FACE, WIDE, BIG_O]),
    ('\u{1F622}', 0.0, &[FACE, DOT, WORRIED, FROWN, TEAR]),
    ('\u{1F62D}', 0.0, &[FACE, DOWN, WORRIED, WAIL, STREAMS]),
    ('\u{1F641}', 0.0, &[FACE, DOT, FROWN]),
    ('\u{2639}', 0.0, &[FACE, DOT, FROWN_BIG]),
    ('\u{1F61E}', 0.0, &[FACE, DOWN, FROWN]),
    ('\u{1F621}', 0.0, &[HOT_FACE, DOT, ANGRY, FROWN]),
    ('\u{1F620}', 0.0, &[FACE, DOT, ANGRY, FROWN]),
    ('\u{1F610}', 0.0, &[FACE, DOT, FLAT]),
    ('\u{1F60E}', 0.0, &[FACE, SHADES, SMILE]),
    ('\u{2764}', 0.0, &[HEART]),
    ('\u{2665}', 0.0, &[&[Chip(Suit::Hearts, false)]]),
    ('\u{1F495}', 0.0, &[TWO_HEARTS]),
    ('\u{1F496}', 0.0, &[SPARKLING]),
    ('\u{1F60D}', 0.0, &[FACE, HEART_EYES, LAUGH]),
    ('\u{1F44D}', 0.0, &[THUMB]),
    ('\u{1F44E}', PI, &[THUMB]),
    ('\u{1F44F}', 0.0, &[CLAP]),
    ('\u{1F389}', 0.0, &[POPPER]),
    ('\u{1F525}', 0.0, &[FIRE]),
    ('\u{2660}', 0.0, &[&[Chip(Suit::Spades, false)]]),
    ('\u{2663}', 0.0, &[&[Chip(Suit::Clubs, false)]]),
    ('\u{2666}', 0.0, &[&[Chip(Suit::Diamonds, false)]]),
    ('\u{2664}', 0.0, &[&[Chip(Suit::Spades, true)]]),
    ('\u{2661}', 0.0, &[&[Chip(Suit::Hearts, true)]]),
    ('\u{2662}', 0.0, &[&[Chip(Suit::Diamonds, true)]]),
    ('\u{2667}', 0.0, &[&[Chip(Suit::Clubs, true)]]),
];

/// The drawing of `c`, if it is one of `proto::CHAT_EMOJI`.
pub fn glyph(c: char) -> Option<Glyph> {
    if c.is_ascii() {
        return None;
    }
    GLYPHS.iter().find(|g| g.0 == c).map(|&(_, turn, parts)| Glyph { turn, parts })
}

/// The drawing of sticker `id`, if it is one of the ten faces.
pub fn sticker(id: u8) -> Option<Glyph> {
    STICKERS.get(id as usize).map(|&parts| Glyph { turn: 0.0, parts })
}

/// Draws `g` in a cell `side` across centred at `centre`, at alpha `a`.
pub fn draw(g: Glyph, centre: Vec2, side: f32, a: f32) {
    let f = Frame::new(centre, g.turn, side / 24.0);
    for s in g.parts.iter().copied().flatten() {
        paint(&f, s, a);
    }
}

fn paint(f: &Frame, s: &Shape, a: f32) {
    let c = |p: Paint| {
        let c = match p {
            Ink => tok::INK,
            Head => tok::HEAD,
            Red => tok::RED,
            Blue => tok::BLUE,
            Pink => tok::PINK,
            White => tok::WHITE,
            Flame => tok::FLAME,
        };
        alpha(c, a)
    };
    match *s {
        Disc(x, y, r, p) => f.disc(x, y, r, c(p)),
        Oval(x, y, rx, ry, p) => f.ellipse(x, y, rx, ry, c(p)),
        Rrect(x, y, w, h, r, p) => f.rrect(x, y, w, h, r, c(p)),
        Arc(x, y, r, a0, a1, w, p) => f.arc(x, y, r, w, a0 * PI, a1 * PI, c(p)),
        Pill(x0, y0, x1, y1, w, p) => f.capsule(x0, y0, x1, y1, w, c(p)),
        Half(x, y, rx, ry, up, p) => f.half(x, y, rx, ry, up, c(p)),
        Tri([p0, p1, p2], p) => f.tri(p0, p1, p2, c(p)),
        Blob(x, y, k, pts, p) => {
            let mut at = [(0.0, 0.0); 8];
            for (o, q) in at.iter_mut().zip(pts) {
                *o = (x + q.0 * k, y + q.1 * k);
            }
            f.blob(x, y, &at[..pts.len().min(8)], c(p));
        }
        Heart(x, y, s, p) => suit_mark(f, x, y, s, Suit::Hearts, c(p)),
        Chip(suit, hollow) => {
            let card = pal();
            f.rrect(-7.5, -10.0, 15.0, 20.0, 3.0, alpha(card.face_edge, a));
            f.rrect(-6.5, -9.0, 13.0, 18.0, 2.0, alpha(card.face, a));
            suit_mark(f, 0.0, 0.0, 5.0, suit, alpha(suit_color(suit), a));
            if hollow {
                suit_mark(f, 0.0, 0.0, 3.0, suit, alpha(card.face, a));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn shapes(g: &(char, f32, &[Part])) -> Vec<Shape> {
        g.2.iter().copied().flatten().copied().collect()
    }

    fn drawings() -> Vec<(String, f32, Vec<Shape>, bool)> {
        let chat = GLYPHS.iter().enumerate().map(|(i, g)| (g.0.to_string(), g.1, shapes(g), i < 25 || i == 29));
        let stickers = STICKERS.iter().enumerate().map(|(i, parts)| (format!("sticker {i}"), 0.0, parts.iter().copied().flatten().copied().collect(), true));
        chat.chain(stickers).collect()
    }

    fn outline(s: &Shape) -> Vec<Vec2> {
        let round = |x: f32, y: f32, rx: f32, ry: f32, from: f32, to: f32| {
            (0..=32).map(move |i| {
                let t = (from + (to - from) * i as f32 / 32.0) * PI;
                vec2(x + t.cos() * rx, y + t.sin() * ry)
            })
        };
        match *s {
            Disc(x, y, r, _) => round(x, y, r, r, 0.0, 2.0).collect(),
            Oval(x, y, rx, ry, _) => round(x, y, rx, ry, 0.0, 2.0).collect(),
            Rrect(x, y, w, h, r, _) => [(x + r, y + r), (x + w - r, y + r), (x + r, y + h - r), (x + w - r, y + h - r)]
                .into_iter()
                .flat_map(|(cx, cy)| round(cx, cy, r, r, 0.0, 2.0))
                .collect(),
            Arc(x, y, r, from, to, w, _) => round(x, y, r + w / 2.0, r + w / 2.0, from, to).collect(),
            Pill(x0, y0, x1, y1, w, _) => round(x0, y0, w / 2.0, w / 2.0, 0.0, 2.0).chain(round(x1, y1, w / 2.0, w / 2.0, 0.0, 2.0)).collect(),
            Half(x, y, rx, ry, up, _) => round(x, y, rx, ry, up as u8 as f32, up as u8 as f32 + 1.0).collect(),
            Tri(p, _) => p.iter().map(|&(x, y)| vec2(x, y)).collect(),
            Blob(x, y, k, pts, _) => pts.iter().map(|&(px, py)| vec2(x + px * k, y + py * k)).collect(),
            Heart(x, y, s, _) => [(-1.06, -0.86), (1.06, -0.86), (-1.06, 1.0), (1.06, 1.0)].iter().map(|&(px, py)| vec2(x + px * s, y + py * s)).collect(),
            Chip(..) => [(-7.5, -10.0), (7.5, -10.0), (-7.5, 10.0), (7.5, 10.0)].iter().map(|&(x, y)| vec2(x, y)).collect(),
        }
    }

    #[test]
    fn every_chat_emoji_has_its_own_drawing() {
        assert_eq!(GLYPHS.len(), 42);
        assert!(GLYPHS.iter().map(|g| g.0).eq(proto::CHAT_EMOJI.chars()));
        for e in GLYPHS {
            assert!(glyph(e.0).is_some_and(|g| g.turn == e.1 && g.parts.iter().copied().flatten().eq(e.2.iter().copied().flatten())), "{}", e.0);
        }
        for (i, a) in GLYPHS.iter().enumerate() {
            for b in &GLYPHS[..i] {
                assert!(a.1 != b.1 || shapes(a) != shapes(b), "{} is drawn as {}", a.0, b.0);
            }
        }
    }

    #[test]
    fn nothing_else_is_an_emoji() {
        let others = ['\u{1F984}', '\u{FE0F}', '\u{1F3FD}', '\u{200D}', '\u{1F1FB}'];
        for c in (' '..='~').chain(proto::EXTRA_CHARS.chars()).chain(others) {
            assert!(glyph(c).is_none(), "{c}");
        }
    }

    #[test]
    fn every_sticker_face_has_its_own_drawing() {
        assert_eq!(STICKERS.len(), 10);
        for id in 0..proto::STICKERS as u8 {
            assert_eq!(sticker(id).is_some(), id < 10, "sticker {id}");
        }
        let all = drawings();
        for (i, a) in all.iter().enumerate().skip(GLYPHS.len()) {
            for b in &all[GLYPHS.len()..i] {
                assert!(a.2 != b.2, "{} is drawn as {}", a.0, b.0);
            }
        }
    }

    #[test]
    fn every_drawing_keeps_the_style() {
        for (name, turn, all, face) in drawings() {
            assert!(all.len() <= 14, "{name} has {} shapes", all.len());
            let turn = Vec2::from_angle(turn);
            for s in &all {
                for p in outline(s) {
                    let q = turn.rotate(p);
                    assert!(q.x.abs() <= 12.001 && q.y.abs() <= 12.001, "{name} {s:?} reaches {q}");
                }
                match *s {
                    Arc(.., w, _) | Pill(.., w, _) => assert!(w >= 2.0, "{name} {s:?}"),
                    Disc(_, _, r, _) => assert!(r >= 1.3, "{name} {s:?}"),
                    Oval(_, _, rx, ry, _) => assert!(rx.min(ry) >= 1.3, "{name} {s:?}"),
                    _ => {}
                }
            }
            if face {
                for (s, (side, ink)) in all[..2].iter().zip([(21.0, true), (19.0, false)]) {
                    let Rrect(_, _, w, h, r, p) = *s else { panic!("{name} starts with {s:?}") };
                    assert!(w == side && h == side && r <= 0.4 * side && (p == Ink) == ink, "{name}: {s:?}");
                }
            }
        }
    }
}
