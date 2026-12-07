//! Design tokens of the card rooms ("Bàn Êm"): the colours, type sizes and
//! motion times every card screen draws with. Constants only; the card
//! screens move their colour literals here as they are redrawn.
#![allow(dead_code)] // The full token set lands at once; the card screens adopt it one pull request at a time.

use crate::art::hex;
use macroquad::prelude::Color;

/// The colours of one look (Classic or Neon) on one felt.
pub struct Palette {
    pub bg: Color,
    pub s1: Color,
    pub s2: Color,
    pub s3: Color,
    pub line: Color,
    pub text_hi: Color,
    pub text_mid: Color,
    pub text_low: Color,
    pub text_off: Color,
    pub accent: Color,
    pub accent_ink: Color,
    pub accent_press: Color,
    pub accent_lip: Color,
    pub accent_soft: Color,
    pub accent_deep: Color,
    pub gold: Color,
    pub gold_ink: Color,
    pub gold_soft: Color,
    pub pos: Color,
    pub neg: Color,
    pub neg_ink: Color,
    pub neg_soft: Color,
    pub amber: Color,
    pub scrim: Color,
    pub felt_c: Color,
    pub felt_e: Color,
    pub bumper: Color,
    pub bumper_hi: Color,
    pub face: Color,
    pub face_edge: Color,
    pub red: Color,
    pub black: Color,
    /// Spades, hearts, diamonds, clubs in the four-colour deck.
    pub suit4: [Color; 4],
    pub court: Color,
    pub back_field: Color,
    pub neon: bool,
}

/// The page and table background, the same in both looks.
pub const BG: Color = hex(0x121628);
/// 1 dp decorative hairlines.
pub const LINE: Color = hex(0x343b5a);
/// The one accent: act here, selected, your turn.
pub const ACCENT: Color = hex(0x4ec5d4);
/// Pot and stack amounts, 1st place.
pub const GOLD: Color = hex(0xeeb24d);
/// The 1 dp outer edge of the table's bumper.
pub const BUMPER_EDGE: Color = hex(0x0c0e1a);

const CLASSIC_GREEN: Palette = Palette {
    bg: BG,
    s1: hex(0x1a1f35),
    s2: hex(0x232946),
    s3: hex(0x2d3452),
    line: LINE,
    text_hi: hex(0xeceef6),
    text_mid: hex(0xa9afc8),
    text_low: hex(0x8189a6),
    text_off: hex(0x727a96),
    accent: ACCENT,
    accent_ink: hex(0x06242a),
    accent_press: hex(0x3aaaba),
    accent_lip: hex(0x2a8796),
    accent_soft: hex(0x21364b),
    accent_deep: hex(0x1f7e8c),
    gold: GOLD,
    gold_ink: hex(0x2a1d05),
    gold_soft: hex(0x3c3739),
    pos: hex(0x6cd39c),
    neg: hex(0xf07a72),
    neg_ink: hex(0x2a0b0a),
    neg_soft: hex(0x3c2e3f),
    amber: hex(0xf59e4c),
    scrim: Color::new(0.027, 0.035, 0.078, 0.55),
    felt_c: hex(0x1e5a4e),
    felt_e: hex(0x133b34),
    bumper: hex(0x3a4163),
    bumper_hi: hex(0x4c5480),
    face: hex(0xf6f3ec),
    face_edge: hex(0xd6d0c2),
    red: hex(0xc02436),
    black: hex(0x1c1f2a),
    suit4: [hex(0x1c1f2a), hex(0xc02436), hex(0xa35200), hex(0x1f5fa8)],
    court: hex(0xefe6d6),
    back_field: hex(0x2f3a7a),
    neon: false,
};

const CLASSIC_BLUE: Palette = Palette {
    felt_c: hex(0x1d4b66),
    felt_e: hex(0x12324a),
    ..CLASSIC_GREEN
};

const NEON: Palette = Palette {
    felt_c: hex(0x33376a),
    felt_e: hex(0x20244a),
    face: hex(0x2e3866),
    face_edge: hex(0x8a94d0),
    red: hex(0xf07a93),
    black: hex(0xe8eaf6),
    suit4: [hex(0x6cc3ee), hex(0xf07a93), hex(0xf2b35a), hex(0x7fd39a)],
    court: hex(0x2e3866),
    back_field: hex(0x1d2747),
    neon: true,
    ..CLASSIC_GREEN
};

/// The palette of a card look (`neon`) on a felt (`blue`: the second
/// swatch, stored as `cards.red_felt`). The Neon look has one felt.
pub fn pal(neon: bool, blue: bool) -> &'static Palette {
    match (neon, blue) {
        (true, _) => &NEON,
        (false, true) => &CLASSIC_BLUE,
        (false, false) => &CLASSIC_GREEN,
    }
}

/// The surfaces, text and accent of the hub and every screen round the
/// tables: the same in both card looks.
pub const CHROME: &Palette = &CLASSIC_GREEN;

/// The soft light behind the hub's header.
pub const HEADER_GLOW: Color = hex(0x172033);

/// Robot body hues: ECHO, VOLT, BIT, NOVA, ZIP.
pub const SEAT_HUES: [Color; 5] = [hex(0xefa05e), hex(0xa98bf2), hex(0x86cf7f), hex(0xee8db6), hex(0x6fb6f0)];

/// A person's buddy hue, picked by their name (`ui::buddy_hue`).
pub const BUDDY_HUES: [Color; 8] = [
    SEAT_HUES[0],
    SEAT_HUES[1],
    SEAT_HUES[2],
    SEAT_HUES[3],
    SEAT_HUES[4],
    hex(0xd9b36a),
    hex(0x8fc9c0),
    hex(0xc79b8b),
];

/// Type sizes, in dp.
pub mod ty {
    pub const CAPTION: f32 = 12.0;
    pub const META: f32 = 13.0;
    pub const LABEL: f32 = 14.0;
    pub const BODY: f32 = 16.0;
    pub const HEAD: f32 = 18.0;
    pub const TITLE: f32 = 20.0;
    pub const TITLE_L: f32 = 25.0;
    pub const DISPLAY: f32 = 32.0;
}

/// Motion times, in seconds.
pub mod motion {
    pub const FAST: f32 = 0.10;
    pub const SELECT: f32 = 0.12;
    pub const BASE: f32 = 0.20;
    pub const CARD: f32 = 0.26;
    pub const SHEET_IN: f32 = 0.32;
    pub const SHEET_OUT: f32 = 0.20;
    pub const SWEEP: f32 = 0.38;
}

/// The colours of the emoji drawn in code (`src/emoji.rs`), the same in both looks.
pub mod emoji {
    use super::{hex, Color, CLASSIC_GREEN, SEAT_HUES};
    /// Every head: a pale butter, apart from the gold kept for amounts.
    pub const HEAD: Color = hex(0xf4d58a);
    /// Contours and features.
    pub const INK: Color = CLASSIC_GREEN.black;
    /// Hearts and the pouting head.
    pub const RED: Color = CLASSIC_GREEN.neg;
    /// Tears and a streamer.
    pub const BLUE: Color = SEAT_HUES[4];
    /// Tongues, cheeks and a streamer.
    pub const PINK: Color = SEAT_HUES[3];
    /// Eye whites and teeth.
    pub const WHITE: Color = CLASSIC_GREEN.text_hi;
    /// Fire and a streamer.
    pub const FLAME: Color = CLASSIC_GREEN.amber;
    /// Reaction and sticker phrase bubbles: the Classic card face.
    pub const CREAM: Color = CLASSIC_GREEN.face;
}
