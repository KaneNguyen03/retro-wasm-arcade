//! Playing cards and card tables, drawn in code, for every card game.
//!
//! Two styles, picked in the settings sheet and kept in localStorage:
//!
//! - **Classic** (the default): white cards with a thin grey edge and a soft
//!   shadow, rank and suit in the top-left corner and turned round in the
//!   bottom-right, the usual pip layouts for 2 to 10, a large centre suit on
//!   aces, and court cards (J, Q, K) with motifs of our own: a framed panel,
//!   a crown, a tiara or a plumed cap, and the letter. Hearts and diamonds
//!   red, spades and clubs black; or the 4-colour deck (diamonds blue, clubs
//!   green). A green or deep red felt table with a wood rim.
//! - **Neon**: the dark glass faces, four suit colours and lattice backs the
//!   card games had first, on the night table.
//!
//! Ranks are drawn as strokes, not with the font: no glyph atlas to fill,
//! crisp at any size and pixel ratio, and a card can be squeezed for a flip.
//! Cards are described in local units, 64 wide and 92 tall, centred on the
//! card, and drawn through an `art::Frame`.

use crate::art::{hash, hex, mix, tint, Frame};
use crate::common::*;
use cards::{Card, Suit};
use macroquad::prelude::*;
use std::cell::Cell;
use std::f32::consts::{FRAC_PI_2, PI, TAU};

// --- Settings ----------------------------------------------------------------

/// What the player picked for the card games.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub struct Settings {
    /// The neon cards and table instead of the classic ones.
    pub neon: bool,
    /// A deep red felt instead of green (classic style).
    pub red_felt: bool,
    /// Diamonds blue and clubs green (classic style).
    pub four_colour: bool,
    /// Poker: turn the player's hole cards over as soon as they land,
    /// instead of waiting for a tap or a squeeze.
    pub auto_flip: bool,
}

const NEON_KEY: &str = "cards.neon";
const FELT_KEY: &str = "cards.red_felt";
const FOUR_KEY: &str = "cards.four";
const FLIP_KEY: &str = "cards.auto_flip";

thread_local! {
    static SETTINGS: Cell<Option<Settings>> = const { Cell::new(None) };
}

/// The settings, read from localStorage the first time. In a test run
/// (`?seed=`) the query can pick them: `?cards=1` neon, `?felt=1` red,
/// `?four=1` the 4-colour deck.
pub fn settings() -> Settings {
    SETTINGS.with(|s| {
        if let Some(v) = s.get() {
            return v;
        }
        let pick = |key: &str, query: &str| match crate::harness::param(query).filter(|_| crate::harness::testing()) {
            Some(v) => v == 1,
            None => store_get(key) == 1,
        };
        let v = Settings {
            neon: pick(NEON_KEY, "cards"),
            red_felt: pick(FELT_KEY, "felt"),
            four_colour: pick(FOUR_KEY, "four"),
            auto_flip: pick(FLIP_KEY, "flip"),
        };
        s.set(Some(v));
        v
    })
}

/// Changes and stores the settings.
pub fn set(v: Settings) {
    SETTINGS.with(|s| s.set(Some(v)));
    store_set(NEON_KEY, v.neon as i32);
    store_set(FELT_KEY, v.red_felt as i32);
    store_set(FOUR_KEY, v.four_colour as i32);
    store_set(FLIP_KEY, v.auto_flip as i32);
}

/// True when the classic cards and table are drawn.
pub fn classic() -> bool {
    !settings().neon
}

// --- How a card is drawn -------------------------------------------------------

/// How a card is drawn.
#[derive(Clone, Copy, Debug)]
pub struct Look {
    /// 0 plain, 1 picked: a bright edge.
    pub lit: f32,
    /// 0 bright, 1 sunk into the table (old plays, cards that cannot play).
    pub dim: f32,
    /// A gold ring: this card must be in the play.
    pub mark: bool,
    /// The keyboard cursor points at it.
    pub cursor: bool,
    pub alpha: f32,
    /// Width over its resting width, for a flip: 1 flat, 0 edge-on.
    pub squeeze: f32,
}

pub const PLAIN: Look = Look {
    lit: 0.0,
    dim: 0.0,
    mark: false,
    cursor: false,
    alpha: 1.0,
    squeeze: 1.0,
};

/// A card face, upright, centred at `c`, `w` wide, in the chosen style.
pub fn face(c: Vec2, w: f32, card: Card, look: Look, t: f32) {
    if settings().neon {
        neon_face(c, w, card, look, t);
    } else {
        classic_face(c, w, card, look, t);
    }
}

/// A card back, `w` wide, turned by `angle`.
pub fn back(c: Vec2, w: f32, angle: f32) {
    back_squeezed(c, w, angle, 1.0, 1.0);
}

/// A card turning over: `k` from 0 (its back up) to 1 (its face up), in a
/// flip about its upright axis. Snaps under reduced motion.
pub fn flip(c: Vec2, w: f32, card: Card, k: f32, look: Look, t: f32) {
    let k = if calm() { 1.0 } else { k.clamp(0.0, 1.0) };
    if k >= 1.0 {
        face(c, w, card, look, t);
    } else if k < 0.5 {
        back_squeezed(c, w, 0.0, 1.0 - k * 2.0, look.alpha);
    } else {
        face(c, w, card, Look { squeeze: k * 2.0 - 1.0, ..look }, t);
    }
}

/// A card squeezed open from its bottom edge: `k` 0 still face down, 1 open.
/// The back is lifted from the bottom, so the turned corner index shows
/// first, as when a player peeks at a hole card.
pub fn peek(c: Vec2, w: f32, card: Card, k: f32, t: f32) {
    let k = k.clamp(0.0, 1.0);
    if k > 0.0 {
        face(c, w, card, PLAIN, t);
    }
    if k < 1.0 {
        // The back hinges at the top edge and shortens towards it.
        let h = w * 92.0 / 64.0;
        let top = c.y - h / 2.0;
        let sy = 1.0 - k;
        let fold = vec2(c.x, top + h * sy / 2.0);
        let f = Frame::stretched(fold, 0.0, w / 64.0, w / 64.0 * sy);
        if settings().neon {
            neon_back(&f, 1.0);
        } else {
            classic_back(&f, 1.0);
        }
        if k > 0.02 {
            // The lifted edge catches the light.
            crate::art::rect(c.x - w / 2.0 + 2.0, top + h * sy - 1.5, w - 4.0, 3.0, alpha(pal::WHITE, 0.55));
        }
    }
}

/// Where a dealt or played card is after `k` (0 to 1) of its flight from
/// `from` to `to`: eased, along a short arc `lift` high.
pub fn flight(from: Vec2, to: Vec2, k: f32, lift: f32) -> Vec2 {
    let k = k.clamp(0.0, 1.0);
    from.lerp(to, crate::art::ease_out(k)) - vec2(0.0, lift * (k * PI).sin())
}

/// The colour a suit is printed in.
pub fn suit_color(s: Suit) -> Color {
    let v = settings();
    if v.neon {
        return match s {
            Suit::Spades => NEON_SPADE,
            Suit::Clubs => NEON_CLUB,
            Suit::Diamonds => NEON_DIAMOND,
            Suit::Hearts => NEON_HEART,
        };
    }
    match (s, v.four_colour) {
        (Suit::Hearts, _) | (Suit::Diamonds, false) => RED,
        (Suit::Spades, _) | (Suit::Clubs, false) => BLACK,
        (Suit::Diamonds, true) => BLUE,
        (Suit::Clubs, true) => GREEN,
    }
}

/// A suit mark centred at (x, y), `s` about half its height, in a frame.
pub fn suit_mark(f: &Frame, x: f32, y: f32, s: f32, suit: Suit, c: Color) {
    match suit {
        Suit::Hearts => {
            f.disc(x - 0.5 * s, y - 0.3 * s, 0.56 * s, c);
            f.disc(x + 0.5 * s, y - 0.3 * s, 0.56 * s, c);
            f.tri((x - 1.04 * s, y - 0.12 * s), (x + 1.04 * s, y - 0.12 * s), (x, y + 1.0 * s), c);
        }
        Suit::Diamonds => {
            f.quad((x, y - 1.1 * s), (x + 0.78 * s, y), (x, y + 1.1 * s), (x - 0.78 * s, y), c);
        }
        Suit::Spades => {
            f.tri((x - 1.02 * s, y + 0.22 * s), (x + 1.02 * s, y + 0.22 * s), (x, y - 1.05 * s), c);
            f.disc(x - 0.5 * s, y + 0.25 * s, 0.53 * s, c);
            f.disc(x + 0.5 * s, y + 0.25 * s, 0.53 * s, c);
            f.tri((x, y + 0.3 * s), (x + 0.42 * s, y + 1.05 * s), (x - 0.42 * s, y + 1.05 * s), c);
        }
        Suit::Clubs => {
            f.disc(x, y - 0.48 * s, 0.47 * s, c);
            f.disc(x - 0.52 * s, y + 0.2 * s, 0.47 * s, c);
            f.disc(x + 0.52 * s, y + 0.2 * s, 0.47 * s, c);
            f.tri((x, y + 0.05 * s), (x + 0.42 * s, y + 1.05 * s), (x - 0.42 * s, y + 1.05 * s), c);
        }
    }
}

// --- Classic cards ---------------------------------------------------------------

const RED: Color = hex(0xc62828);
const BLACK: Color = hex(0x1b1b1f);
const BLUE: Color = hex(0x1565c0);
const GREEN: Color = hex(0x2e7d32);
const PAPER: Color = hex(0xf6f4ef);
const PAPER_LOW: Color = hex(0xe9e6de);
const EDGE: Color = hex(0xa9acb4);
const CREAM: Color = hex(0xf8eed6);
const BRASS: Color = hex(0xc9a24a);
/// The bright edge of a picked card.
const PICKED: Color = hex(0xffd54f);
const SHADOW: Color = hex(0x050806);

/// Pip spots for 2 to 10 (index = count), as (x, y) in card units, the
/// lower half printed upside down as on a real card.
const PIPS: [&[(f32, f32)]; 11] = [
    &[],
    &[(0.0, 0.0)],
    &[(0.0, -21.0), (0.0, 21.0)],
    &[(0.0, -21.0), (0.0, 0.0), (0.0, 21.0)],
    &[(-9.0, -21.0), (9.0, -21.0), (-9.0, 21.0), (9.0, 21.0)],
    &[(-9.0, -21.0), (9.0, -21.0), (0.0, 0.0), (-9.0, 21.0), (9.0, 21.0)],
    &[(-9.0, -21.0), (9.0, -21.0), (-9.0, 0.0), (9.0, 0.0), (-9.0, 21.0), (9.0, 21.0)],
    &[(-9.0, -21.0), (9.0, -21.0), (0.0, -10.5), (-9.0, 0.0), (9.0, 0.0), (-9.0, 21.0), (9.0, 21.0)],
    &[(-9.0, -21.0), (9.0, -21.0), (0.0, -10.5), (-9.0, 0.0), (9.0, 0.0), (0.0, 10.5), (-9.0, 21.0), (9.0, 21.0)],
    &[(-9.0, -22.0), (9.0, -22.0), (-9.0, -7.3), (9.0, -7.3), (0.0, 0.0), (-9.0, 7.3), (9.0, 7.3), (-9.0, 22.0), (9.0, 22.0)],
    &[(-9.0, -22.0), (9.0, -22.0), (0.0, -14.6), (-9.0, -7.3), (9.0, -7.3), (-9.0, 7.3), (9.0, 7.3), (0.0, 14.6), (-9.0, 22.0), (9.0, 22.0)],
];

/// Rank (0 = 3 up to 12 = 2, as `cards::Rank`) to the count of pips, or 0
/// for a court card, 1 for an ace.
fn pips_of(rank: u8) -> usize {
    match rank {
        0..=7 => rank as usize + 3,
        11 => 1,
        12 => 2,
        _ => 0,
    }
}

fn classic_face(c: Vec2, w: f32, card: Card, look: Look, t: f32) {
    let k = w / 64.0;
    let f = Frame::stretched(c, 0.0, k * look.squeeze.max(0.02), k);
    let a = look.alpha;
    let fade = |col: Color| alpha(col, col.a * a);
    // Shadow, soft then close.
    f.rrect(-32.5, -44.0, 66.0, 93.0, 9.0, fade(alpha(SHADOW, 0.16)));
    f.rrect(-31.5, -44.5, 64.0, 92.5, 7.5, fade(alpha(SHADOW, 0.3)));
    if look.mark {
        let pulse = 0.6 + 0.4 * (t * 6.0).sin();
        f.rrect(-36.0, -50.0, 72.0, 100.0, 11.0, fade(alpha(PICKED, 0.75 * pulse)));
    }
    if look.lit > 0.0 {
        // A bright edge round a picked card, and a little light under it.
        f.glow(0.0, 0.0, 58.0, fade(alpha(PICKED, 0.22 * look.lit)));
        f.rrect(-34.5, -48.5, 69.0, 97.0, 9.5, fade(alpha(PICKED, look.lit)));
    }
    f.rrect(-32.0, -46.0, 64.0, 92.0, 7.0, fade(EDGE));
    f.rrect_v(-31.2, -45.2, 62.4, 90.4, 6.3, fade(PAPER), fade(PAPER_LOW));

    let suit = card.suit();
    let col = suit_color(suit);
    let ink = fade(col);
    let rank = card.rank().0;
    // Corners: the rank and the suit under it, top left and turned round
    // bottom right.
    let turned = f.sub(0.0, 0.0, PI, 1.0, 1.0);
    for g in [f, turned] {
        let rw = rank_width(rank, 18.0);
        rank_glyph(&g, -28.5, -42.5, 18.0, rank, ink);
        suit_mark(&g, -28.5 + rw.min(11.5) / 2.0, -15.5, 4.6, suit, ink);
    }
    // Centre.
    match pips_of(rank) {
        0 => court(&f, rank, suit, col, a),
        1 => {
            suit_mark(&f, 0.0, 1.0, 12.5, suit, ink);
            f.ring(0.0, 1.0, 19.5, 0.9, fade(alpha(col, 0.35)));
        }
        n => {
            for &(x, y) in PIPS[n] {
                let g = if y > 0.5 { f.sub(x, y, PI, 1.0, 1.0) } else { f.sub(x, y, 0.0, 1.0, 1.0) };
                suit_mark(&g, 0.0, 0.0, 4.3, suit, ink);
            }
        }
    }
    if look.dim > 0.0 {
        f.rrect(-32.0, -46.0, 64.0, 92.0, 7.0, fade(alpha(hex(0x14231c), 0.5 * look.dim)));
    }
    if look.cursor {
        f.tri((-8.0, 58.0), (8.0, 58.0), (0.0, 50.0), fade(pal::WHITE));
    }
}

/// J, Q and K: a cream panel framed in the suit's colour with a thin brass
/// line inside, the motif at both ends (one upside down, so the card reads
/// either way up), and the letter between two small suit marks.
fn court(f: &Frame, rank: u8, suit: Suit, col: Color, a: f32) {
    let fade = |c: Color| alpha(c, c.a * a);
    f.rrect(-14.0, -34.0, 28.0, 68.0, 3.5, fade(col));
    f.rrect(-12.8, -32.8, 25.6, 65.6, 2.6, fade(CREAM));
    f.rrect(-11.3, -31.3, 22.6, 62.6, 1.8, fade(alpha(BRASS, 0.8)));
    f.rrect(-10.5, -30.5, 21.0, 61.0, 1.4, fade(CREAM));
    // A band across the middle, behind the letter.
    f.rect(-10.5, -6.5, 21.0, 13.0, fade(alpha(col, 0.1)));
    for (y, angle) in [(-19.5, 0.0), (19.5, PI)] {
        motif(&f.sub(0.0, y, angle, 1.0, 1.0), rank, col, a);
    }
    let lw = rank_width(rank, 12.0);
    rank_glyph(f, -lw / 2.0, -6.0, 12.0, rank, fade(col));
    suit_mark(f, -8.2, 0.0, 1.7, suit, fade(col));
    suit_mark(f, 8.2, 0.0, 1.7, suit, fade(col));
}

/// The motif of a court card, about 18 wide and 18 tall round (0, 0).
fn motif(f: &Frame, rank: u8, col: Color, a: f32) {
    let fade = |c: Color| alpha(c, c.a * a);
    let gold = fade(BRASS);
    let ink = fade(col);
    match rank {
        // K: a crown of five points on a jewelled band.
        10 => {
            f.rect(-8.5, 2.5, 17.0, 4.5, ink);
            for (x, h) in [(-8.5, 8.0), (-4.25, 5.5), (0.0, 10.0), (4.25, 5.5), (8.5, 8.0)] {
                let x0 = (x - 2.4f32).max(-8.5);
                let x1 = (x + 2.4f32).min(8.5);
                f.tri((x0, 2.6), (x1, 2.6), (x, 2.6 - h), ink);
                f.disc(x, 2.0 - h, 1.2, gold);
            }
            for x in [-5.0, 0.0, 5.0] {
                f.disc(x, 4.75, 1.1, gold);
            }
        }
        // Q: an arched tiara with a ring jewel and two leaves.
        9 => {
            f.half(0.0, 6.0, 9.0, 11.0, true, ink);
            f.half(0.0, 6.0, 6.6, 8.4, true, fade(CREAM));
            f.rect(-9.0, 4.5, 18.0, 2.5, ink);
            f.ring(0.0, -1.5, 2.6, 1.3, gold);
            f.disc(0.0, -1.5, 1.1, ink);
            for s in [-1.0f32, 1.0] {
                let leaf = f.sub(s * 4.8, -6.4, s * 0.7, 1.0, 1.0);
                leaf.ellipse(0.0, 0.0, 1.2, 2.6, gold);
            }
            f.disc(0.0, -9.0, 1.3, gold);
        }
        // J: a soft cap with a band and a sweeping plume.
        _ => {
            let plume = f.sub(3.5, -3.0, 0.75, 1.0, 1.0);
            plume.ellipse(0.0, -3.0, 2.6, 7.0, gold);
            plume.seg(0.0, 3.5, 0.0, -9.5, 0.7, ink);
            f.quad((-8.5, 6.5), (8.5, 6.5), (6.5, -1.5), (-6.5, -1.5), ink);
            f.half(0.0, -1.0, 6.5, 5.5, true, ink);
            f.rect(-8.5, 3.0, 17.0, 2.0, gold);
            f.disc(-4.0, 1.2, 0.9, gold);
        }
    }
}

/// The classic back's colour follows the table: deep red on the green felt,
/// navy on the red one.
fn back_colour() -> Color {
    if settings().red_felt {
        hex(0x1f3a78)
    } else {
        hex(0x8a1f2e)
    }
}

fn back_squeezed(c: Vec2, w: f32, angle: f32, squeeze: f32, a: f32) {
    let k = w / 64.0;
    let f = Frame::stretched(c, angle, k * squeeze.max(0.02), k);
    if settings().neon {
        neon_back(&f, a)
    } else {
        classic_back(&f, a)
    }
}

fn classic_back(f: &Frame, a: f32) {
    let fade = |col: Color| alpha(col, col.a * a);
    f.rrect(-31.5, -44.5, 64.0, 92.5, 7.5, fade(alpha(SHADOW, 0.3)));
    f.rrect(-32.0, -46.0, 64.0, 92.0, 7.0, fade(EDGE));
    f.rrect(-31.2, -45.2, 62.4, 90.4, 6.3, fade(PAPER));
    let base = back_colour();
    f.rrect_v(-27.0, -41.0, 54.0, 82.0, 4.0, fade(tint(base, 0.08)), fade(shade(base, 0.8)));
    // A lattice of small diamonds, then a medallion.
    let line = fade(alpha(BRASS, 0.45));
    for row in 0..9 {
        for col in 0..6 {
            let x = -21.0 + col as f32 * 8.4 + if row % 2 == 1 { 4.2 } else { 0.0 };
            if x > 22.5 {
                continue;
            }
            let y = -34.0 + row as f32 * 8.5;
            f.quad((x, y - 3.4), (x + 3.4, y), (x, y + 3.4), (x - 3.4, y), line);
            f.quad((x, y - 2.0), (x + 2.0, y), (x, y + 2.0), (x - 2.0, y), fade(base));
        }
    }
    f.ring(0.0, 0.0, 13.5, 3.0, fade(base));
    f.disc(0.0, 0.0, 12.0, fade(shade(base, 0.85)));
    f.ring(0.0, 0.0, 12.0, 1.4, fade(BRASS));
    f.star(0.0, 0.0, 8.5, 2.6, 4, 0.0, fade(BRASS));
    f.star(0.0, 0.0, 5.0, 1.6, 4, PI / 4.0, fade(alpha(CREAM, 0.8)));
    // Inner border, in brass.
    for (x, y, w, h) in [(-25.0, -39.0, 50.0, 1.0), (-25.0, 38.0, 50.0, 1.0), (-25.0, -39.0, 1.0, 78.0), (24.0, -39.0, 1.0, 78.0)] {
        f.rect(x, y, w, h, fade(alpha(BRASS, 0.7)));
    }
}

// --- Ranks, drawn as strokes ---------------------------------------------------

/// Width of a rank `h` tall, for layout.
pub fn rank_width(rank: u8, h: f32) -> f32 {
    h / 10.0 * 0.95
        * match rank {
            7 => 4.4 * 0.8 + 0.2 + 6.4 * 0.8, // "10", condensed
            0 => 6.2,
            1 => 6.6,
            8 => 6.0,
            9 => 7.2,
            10 => 6.6,
            11 => 7.0,
            _ => 6.3,
        }
}

/// Draws a rank (0 = 3 up to 12 = 2, as `cards::Rank`) with its top-left
/// corner at (x, y), `h` tall, in strokes.
pub fn rank_glyph(f: &Frame, x: f32, y: f32, h: f32, rank: u8, c: Color) {
    let g = f.sub(x, y, 0.0, h / 10.0 * 0.95, h / 10.0);
    match rank {
        7 => {
            glyph(&g.sub(0.0, 0.0, 0.0, 0.8, 1.0), '1', c);
            glyph(&g.sub(4.4 * 0.8 + 0.2, 0.0, 0.0, 0.8, 1.0), '0', c);
        }
        _ => glyph(&g, b"3456789_JQKA2"[rank as usize % 13] as char, c),
    }
}

/// One character in a box 10 tall, strokes 1.7 thick.
fn glyph(g: &Frame, ch: char, c: Color) {
    const T: f32 = 1.7;
    let line = |x0: f32, y0: f32, x1: f32, y1: f32| g.capsule(x0, y0, x1, y1, T, c);
    let arc = |x: f32, y: f32, r: f32, a0: f32, a1: f32| {
        g.arc(x, y, r, T, a0, a1, c);
        // Round ends.
        g.disc(x + r * a0.cos(), y + r * a0.sin(), T / 2.0, c);
        g.disc(x + r * a1.cos(), y + r * a1.sin(), T / 2.0, c);
    };
    // An upright ellipse ring.
    let oval = |x: f32, y: f32, rx: f32, ry: f32| {
        let k = (rx + ry) / 2.0;
        g.sub(x, y, 0.0, rx / k, ry / k).ring(0.0, 0.0, k, T, c);
    };
    match ch {
        'A' => {
            line(0.9, 9.15, 3.5, 0.85);
            line(3.5, 0.85, 6.1, 9.15);
            g.seg(2.0, 6.3, 5.0, 6.3, T, c);
        }
        'K' => {
            line(0.9, 0.85, 0.9, 9.15);
            line(5.7, 0.85, 1.0, 5.7);
            line(2.8, 4.1, 5.8, 9.15);
        }
        'Q' => {
            oval(3.6, 4.7, 2.75, 3.85);
            line(4.4, 6.9, 6.4, 9.15);
        }
        'J' => {
            line(2.6, 0.85, 5.3, 0.85);
            line(4.6, 0.85, 4.6, 6.5);
            arc(2.85, 6.5, 1.75, 0.0, PI);
        }
        '1' => {
            line(2.9, 0.85, 2.9, 9.15);
            line(2.9, 0.85, 0.9, 2.7);
        }
        '0' => oval(3.2, 5.0, 2.35, 4.15),
        '2' => {
            arc(3.2, 3.2, 2.35, PI, TAU + 0.6);
            let (ex, ey) = (3.2 + 2.35 * 0.6f32.cos(), 3.2 + 2.35 * 0.6f32.sin());
            line(ex, ey, 0.9, 9.15);
            line(0.9, 9.15, 5.6, 9.15);
        }
        '3' => {
            arc(3.0, 2.85, 2.0, PI * 1.1, PI * 2.5);
            arc(3.0, 6.85, 2.3, -FRAC_PI_2, PI * 0.9);
        }
        '4' => {
            line(4.6, 0.85, 0.85, 6.6);
            line(0.85, 6.6, 5.9, 6.6);
            line(4.6, 0.85, 4.6, 9.15);
        }
        '5' => {
            line(5.3, 0.85, 1.3, 0.85);
            line(1.3, 0.85, 1.1, 4.6);
            arc(3.0, 6.55, 2.6, -PI * 0.75, PI * 0.8);
        }
        '6' => {
            g.ring(3.1, 6.65, 2.45, T, c);
            line(0.7, 6.4, 4.3, 0.85);
        }
        '9' => glyph(&g.sub(6.3, 10.0, PI, 1.0, 1.0), '6', c),
        '7' => {
            line(0.85, 0.85, 5.4, 0.85);
            line(5.4, 0.85, 2.2, 9.15);
        }
        '8' => {
            g.ring(3.1, 2.85, 1.95, T, c);
            g.ring(3.1, 6.8, 2.35, T, c);
        }
        _ => {}
    }
}

// --- Neon cards (the first look) ------------------------------------------------

const NEON_FACE_TOP: Color = hex(0x1d2554);
const NEON_FACE_BOTTOM: Color = hex(0x0c1030);
const NEON_BACK_TOP: Color = hex(0x2c1060);
const NEON_BACK_BOTTOM: Color = hex(0x13072b);
const NEON_BACK_LINE: Color = hex(0x2de2c8);
const NEON_BACK_STAR: Color = hex(0xff4fd8);
const NEON_SPADE: Color = hex(0x45d8ff);
const NEON_CLUB: Color = hex(0x8dff62);
const NEON_DIAMOND: Color = hex(0xffb230);
const NEON_HEART: Color = hex(0xff5aa5);
const NEON_GOLD: Color = hex(0xffd23f);
const NEON_INK: Color = hex(0x07061a);

fn neon_face(c: Vec2, w: f32, card: Card, look: Look, t: f32) {
    let k = w / 64.0;
    let f = Frame::stretched(c, 0.0, k * look.squeeze.max(0.02), k);
    let a = look.alpha;
    let fade = |col: Color| alpha(col, col.a * a);
    let suit = card.suit();
    let sc = mix(suit_color(suit), NEON_FACE_BOTTOM, look.dim * 0.55);
    if look.lit > 0.0 {
        f.glow(0.0, 0.0, 62.0, fade(alpha(sc, 0.3 * look.lit)));
    }
    if look.mark {
        let pulse = 0.6 + 0.4 * (t * 6.0).sin();
        f.rrect(-36.0, -50.0, 72.0, 100.0, 11.0, fade(alpha(NEON_GOLD, 0.7 * pulse)));
    }
    f.rrect(-32.0, -43.0, 64.0, 92.0, 8.0, fade(alpha(NEON_INK, 0.55)));
    let rim = mix(mix(sc, NEON_INK, 0.5), tint(sc, 0.3), look.lit);
    f.rrect(-32.0, -46.0, 64.0, 92.0, 8.0, fade(rim));
    let top = mix(mix(NEON_FACE_TOP, sc, 0.05 + 0.1 * look.lit), NEON_INK, look.dim * 0.5);
    let bottom = mix(NEON_FACE_BOTTOM, NEON_INK, look.dim * 0.5);
    f.rrect_v(-30.0, -44.0, 60.0, 88.0, 6.5, fade(top), fade(bottom));
    // A thin inner line in the suit's colour.
    f.rrect(-26.0, -40.0, 52.0, 80.0, 4.0, fade(alpha(sc, 0.22)));
    f.rrect_v(-25.0, -39.0, 50.0, 78.0, 3.5, fade(mix(top, NEON_INK, 0.1)), fade(bottom));
    f.rect(-22.0, -42.5, 44.0, 1.2, fade(alpha(pal::WHITE, 0.16)));

    // Corner: rank, and the suit under it; the suit again bottom right.
    let rank = card.rank();
    let rw = rank_width(rank.0, 17.0);
    rank_glyph(&f, -18.5 - rw / 2.0, -40.5, 17.0, rank.0, fade(tint(sc, 0.15)));
    suit_mark(&f, -21.0, -12.0, 5.2, suit, fade(sc));
    suit_mark(&f, 21.0, 34.0, 4.6, suit, fade(alpha(sc, 0.8)));

    // Centre: a large mark for 3 to 10, an emblem for J, Q, K, A and 2.
    let (cx, cy) = (5.0, 10.0);
    match rank.0 {
        8 => {
            // J: a lightning bolt.
            f.quad((cx - 4.0, cy - 20.0), (cx + 9.0, cy - 20.0), (cx + 1.0, cy - 2.0), (cx - 9.0, cy - 2.0), fade(sc));
            f.quad((cx - 1.0, cy - 4.0), (cx + 10.0, cy - 4.0), (cx - 6.0, cy + 20.0), (cx - 3.0, cy + 2.0), fade(sc));
            suit_mark(&f, cx + 11.0, cy + 15.0, 4.5, suit, fade(tint(sc, 0.4)));
        }
        9 => {
            // Q: a crescent moon holding a star.
            f.disc(cx, cy, 15.0, fade(sc));
            f.disc(cx + 6.5, cy - 4.0, 13.0, fade(mix(top, NEON_INK, 0.1)));
            f.star(cx + 7.0, cy - 3.0, 6.5, 2.6, 5, t * 0.5, fade(tint(sc, 0.5)));
            suit_mark(&f, cx - 7.0, cy + 19.0, 4.0, suit, fade(tint(sc, 0.4)));
        }
        10 => {
            // K: a crown of three points.
            f.rect(cx - 15.0, cy + 2.0, 30.0, 8.0, fade(sc));
            f.tri((cx - 15.0, cy + 3.0), (cx - 7.0, cy + 3.0), (cx - 15.0, cy - 13.0), fade(sc));
            f.tri((cx - 8.0, cy + 3.0), (cx + 8.0, cy + 3.0), (cx, cy - 17.0), fade(sc));
            f.tri((cx + 7.0, cy + 3.0), (cx + 15.0, cy + 3.0), (cx + 15.0, cy - 13.0), fade(sc));
            f.disc(cx, cy - 18.0, 2.4, fade(tint(sc, 0.6)));
            suit_mark(&f, cx, cy + 20.0, 4.5, suit, fade(tint(sc, 0.4)));
        }
        11 => {
            // A: the mark inside an orbit, a moon going round.
            f.ring(cx, cy, 17.0, 1.6, fade(alpha(sc, 0.7)));
            suit_mark(&f, cx, cy, 10.0, suit, fade(sc));
            let a0 = t * 1.2;
            f.disc(cx + 17.0 * a0.cos(), cy + 17.0 * a0.sin(), 2.6, fade(tint(sc, 0.6)));
        }
        12 => {
            // 2, the strongest card in Tiến lên: the mark in two golden
            // rings, a chevron.
            f.ring(cx, cy + 2.0, 17.5, 1.4, fade(alpha(NEON_GOLD, 0.8)));
            f.ring(cx, cy + 2.0, 13.5, 1.0, fade(alpha(NEON_GOLD, 0.45)));
            suit_mark(&f, cx, cy + 3.0, 8.5, suit, fade(sc));
            f.tri((cx - 9.0, cy - 13.0), (cx + 9.0, cy - 13.0), (cx, cy - 21.0), fade(NEON_GOLD));
        }
        _ => {
            suit_mark(&f, cx, cy, 13.0, suit, fade(sc));
            suit_mark(&f, cx - 3.0, cy - 4.0, 4.0, suit, fade(alpha(tint(sc, 0.6), 0.5)));
        }
    }
    if look.cursor {
        f.tri((-8.0, 56.0), (8.0, 56.0), (0.0, 48.0), fade(pal::WHITE));
    }
}

/// The neon back: a lattice of neon diamonds round a four-point star in a ring.
fn neon_back(f: &Frame, a: f32) {
    let fade = |col: Color| alpha(col, col.a * a);
    f.rrect(-32.0, -43.0, 64.0, 92.0, 8.0, fade(alpha(NEON_INK, 0.5)));
    f.rrect(-32.0, -46.0, 64.0, 92.0, 8.0, fade(mix(NEON_BACK_LINE, NEON_INK, 0.45)));
    f.rrect_v(-30.0, -44.0, 60.0, 88.0, 6.5, fade(NEON_BACK_TOP), fade(NEON_BACK_BOTTOM));
    for row in 0..7 {
        for col in 0..5 {
            let x = -20.0 + col as f32 * 10.0 + if row % 2 == 1 { 5.0 } else { 0.0 };
            if x > 24.0 {
                continue;
            }
            let y = -33.0 + row as f32 * 11.0;
            f.quad((x, y - 3.5), (x + 3.0, y), (x, y + 3.5), (x - 3.0, y), fade(alpha(NEON_BACK_LINE, 0.22)));
        }
    }
    f.disc(0.0, 0.0, 14.0, fade(NEON_BACK_BOTTOM));
    f.ring(0.0, 0.0, 14.0, 1.6, fade(alpha(NEON_BACK_LINE, 0.8)));
    f.star(0.0, 0.0, 9.0, 3.0, 4, 0.0, fade(NEON_BACK_STAR));
    f.rect(-24.0, -41.0, 48.0, 1.5, fade(alpha(pal::WHITE, 0.12)));
}

// --- Tables -------------------------------------------------------------------

const NEON_FELT_TOP: Color = hex(0x0b1733);
const NEON_FELT_BOTTOM: Color = hex(0x050817);
const NEON_RAIL: Color = crate::ui::ink::TEAL;

/// The room round the classic table: a dark, warm wall.
const ROOM_TOP: Color = hex(0x1d1713);
const ROOM_BOTTOM: Color = hex(0x0b0907);
const WOOD_LIGHT: Color = hex(0x9b6a3f);
const WOOD_DARK: Color = hex(0x452815);

/// The felt's colours: centre and rim.
fn felt_colours() -> (Color, Color) {
    if settings().red_felt {
        (hex(0x8c1d2a), hex(0x3d0a12))
    } else {
        (hex(0x1f7a55), hex(0x0c3a28))
    }
}

/// An oval table centred at `c` with radii `rx` and `ry` (the felt; the rim
/// goes round it). `room`: the size of a scene to fill with the room first
/// (a preview); `None` at a card table, which stands on the hub's
/// background.
pub fn table(room: Option<Vec2>, c: Vec2, rx: f32, ry: f32, t: f32) {
    if settings().neon {
        return neon_table(room, c, rx, ry, t);
    }
    if let Some(size) = room {
        crate::art::vgrad(0.0, 0.0, size.x, size.y, ROOM_TOP, ROOM_BOTTOM);
    }
    let oval = |grow: f32| Frame::stretched(c, 0.0, rx + grow, ry + grow);
    // Shadow under the table, then the wood rim, then the felt.
    oval(20.0).sub(0.0, 0.04, 0.0, 1.0, 1.0).disc(0.0, 0.0, 1.0, alpha(SHADOW, 0.55));
    oval(16.0).disc(0.0, 0.0, 1.0, WOOD_DARK);
    oval(14.0).disc_grad(0.0, 0.0, 1.0, WOOD_LIGHT, mix(WOOD_LIGHT, WOOD_DARK, 0.35));
    // Grain: a few thin darker rings, then a highlight along the top.
    for (i, g) in [11.0f32, 8.0, 5.0].into_iter().enumerate() {
        oval(g).ring(0.0, 0.0, 1.0, 0.6 / (rx + g), alpha(WOOD_DARK, 0.25 + 0.1 * hash(i as u32)));
    }
    oval(12.0).arc(0.0, 0.0, 1.0, 3.0 / (rx + 12.0), PI * 1.1, PI * 1.9, alpha(pal::WHITE, 0.12));
    oval(1.5).disc(0.0, 0.0, 1.0, WOOD_DARK);
    oval(0.5).ring(0.0, 0.0, 1.0, 1.2 / rx, alpha(BRASS, 0.8));
    let (centre, rim) = felt_colours();
    oval(0.0).disc_grad(0.0, 0.0, 1.0, centre, rim);
    // A printed line round the middle of the felt.
    let line = Frame::stretched(c, 0.0, rx * 0.8, ry * 0.76);
    line.ring(0.0, 0.0, 1.0, 1.4 / (rx * 0.8), alpha(hex(0xf3e6b8), 0.13));
}

/// Whether a card table may glow: in the Neon look, once the player
/// switched glow on; never in the Classic look.
pub fn glow() -> bool {
    settings().neon && crate::post::chosen()
}

/// The neon night table: dark felt, a neon rail and a slow ring of diamonds.
fn neon_table(room: Option<Vec2>, c: Vec2, rx: f32, ry: f32, t: f32) {
    use crate::art::WORLD;
    if let Some(size) = room {
        crate::art::vgrad(0.0, 0.0, size.x, size.y, NEON_FELT_TOP, NEON_FELT_BOTTOM);
    }
    WORLD.ellipse(c.x, c.y, rx + 6.0, ry + 6.0, alpha(NEON_RAIL, 0.16));
    WORLD.ellipse(c.x, c.y, rx, ry, mix(NEON_FELT_TOP, NEON_RAIL, 0.06));
    WORLD.ellipse(c.x, c.y, rx - 10.0, ry - 10.0, mix(NEON_FELT_TOP, NEON_INK, 0.25));
    for i in 0..26u32 {
        let a = i as f32 / 26.0 * TAU + t * 0.03;
        let p = c + vec2(a.cos() * (rx - 24.0), a.sin() * (ry - 22.0));
        let s = 2.0 + hash(i) * 1.5;
        WORLD.quad((p.x, p.y - s), (p.x + s, p.y), (p.x, p.y + s), (p.x - s, p.y), alpha(NEON_RAIL, 0.12 + 0.08 * (t * 1.5 + i as f32).sin()));
    }
}

// --- Seats -------------------------------------------------------------------

/// The frame behind a player's avatar at a classic table: a dark disc in a
/// brass ring, brighter (and pulsing) on the player whose turn it is.
/// Nothing in neon style, which has its own turn ring.
pub fn avatar_frame(c: Vec2, r: f32, accent: Color, turn: bool, t: f32) {
    if settings().neon {
        return;
    }
    crate::art::disc(c + vec2(0.0, 2.5), r + 4.0, alpha(SHADOW, 0.5));
    crate::art::disc(c, r + 3.5, if turn { PICKED } else { BRASS });
    crate::art::disc(c, r + 1.0, hex(0x1a1410));
    crate::art::WORLD.disc_grad(c.x, c.y, r, mix(accent, hex(0x1a1410), 0.55), hex(0x1a1410));
    if turn {
        let pulse = 0.5 + 0.5 * (t * 5.0).sin();
        crate::art::ring(c, r + 7.0 + pulse * 2.0, 2.0, alpha(PICKED, 0.4 + 0.5 * pulse));
    }
}

/// The plate under a seat's name (classic style): `r` round the text.
pub fn name_plate(r: Rect, lit: bool) {
    if settings().neon {
        return;
    }
    crate::art::rrect(Rect::new(r.x, r.y + 2.0, r.w, r.h), r.h * 0.3, alpha(SHADOW, 0.45));
    crate::art::rrect(r, r.h * 0.3, if lit { PICKED } else { alpha(BRASS, 0.7) });
    crate::art::rrect_v(Rect::new(r.x + 1.2, r.y + 1.2, r.w - 2.4, r.h - 2.4), r.h * 0.3 - 1.2, hex(0x2a211a), hex(0x15100c));
}

/// A count badge (cards left) beside a seat's fan of backs.
pub fn count_badge(p: Vec2, accent: Color) -> Color {
    if settings().neon {
        crate::art::disc(p, 13.0, NEON_INK);
        crate::art::ring(p, 13.0, 2.0, accent);
        pal::WHITE
    } else {
        crate::art::disc(p + vec2(0.0, 1.5), 13.5, alpha(SHADOW, 0.5));
        crate::art::disc(p, 13.0, PAPER);
        crate::art::ring(p, 12.0, 1.5, BRASS);
        BLACK
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pip_counts_match_the_ranks() {
        // 3 to 10 show their number of pips, the ace one, the two two.
        for rank in 0..13u8 {
            let n = pips_of(rank);
            match rank {
                8..=10 => assert_eq!(n, 0, "court {rank}"),
                _ => assert_eq!(PIPS[n].len(), n, "rank {rank}"),
            }
        }
    }

    #[test]
    fn pips_stay_inside_the_card_and_clear_of_the_corners() {
        // A pip is about 9 units across and 10 tall (`suit_mark` at 4.3);
        // the corner index takes x < -10 down to y = -9 (and its turn).
        for n in 2..=10 {
            for &(x, y) in PIPS[n] {
                assert!(x.abs() + 4.6 < 26.0 && y.abs() + 4.8 < 40.0, "{n}: ({x}, {y})");
                assert!(x - 4.6 > -14.0 || y - 4.8 > -9.0, "{n}: ({x}, {y}) under the corner");
            }
        }
    }

    #[test]
    fn corner_ranks_fit_their_corner() {
        // About 30% of the card's width tall, and no wider than the corner
        // (the 10, condensed, reaches the top pips' outer edge at most).
        for rank in 0..13u8 {
            let limit = if rank == 7 { 16.0 } else { 12.5 };
            assert!(rank_width(rank, 18.0) <= limit, "rank {rank}: {}", rank_width(rank, 18.0));
        }
    }

    #[test]
    fn suit_colours_follow_the_deck() {
        SETTINGS.with(|s| s.set(Some(Settings::default())));
        assert_eq!(suit_color(Suit::Diamonds), suit_color(Suit::Hearts));
        assert_eq!(suit_color(Suit::Clubs), suit_color(Suit::Spades));
        SETTINGS.with(|s| s.set(Some(Settings { four_colour: true, ..Settings::default() })));
        let four = [Suit::Spades, Suit::Clubs, Suit::Diamonds, Suit::Hearts].map(suit_color);
        for i in 0..4 {
            for j in i + 1..4 {
                assert_ne!(four[i], four[j]);
            }
        }
        SETTINGS.with(|s| s.set(None));
    }
}
