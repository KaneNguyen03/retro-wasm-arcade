//! The parts of a card table that every card game shares: the seat ring
//! (avatar frame, face, name plate, tag, turn ring and timer, dealer mark),
//! the robots and people who sit there, bet chips and the table's buttons.
//! Games describe a seat as plain data (`Seat`) and call `seat`; the cards
//! and the felt are in `cards_art`.

use crate::art::{self, hex, mix, tint, Frame};
use crate::cards_art as deck;
use crate::common::*;
use crate::theme;
use macroquad::prelude::*;
use std::f32::consts::{FRAC_PI_2, TAU};

const INK: Color = hex(0x07061a);
/// A colour per seat, the player's first: the accent, then the robots' muted
/// hues (ECHO, VOLT, BIT, NOVA, ZIP).
pub const SEAT_COLORS: [Color; 6] = [theme::ACCENT, theme::SEAT_HUES[0], theme::SEAT_HUES[1], theme::SEAT_HUES[2], theme::SEAT_HUES[3], theme::SEAT_HUES[4]];
const AMBER: Color = hex(0xffc475);

/// The only sizes table text is rasterised at, in field units: every size
/// rasterised fills the shared font atlas with a whole alphabet (and
/// `text_width` rasterises too), and at a phone's small field scale a dozen
/// sizes overflowed the GPU's texture limit; so all table text is drawn
/// from the nearest of these and scaled. Every card game uses these.
const RASTER: [f32; 4] = [12.0, 16.0, 22.0, 32.0];

pub fn rest_of(size: f32) -> f32 {
    RASTER.iter().copied().min_by(|a, b| (size / a).ln().abs().total_cmp(&(size / b).ln().abs())).unwrap_or(16.0)
}

pub fn width(s: &str, size: f32) -> f32 {
    text_width(s, rest_of(size)) * size / rest_of(size)
}

/// `size`, or smaller so `s` is at most `room` wide.
pub fn fit(s: &str, size: f32, room: f32) -> f32 {
    size.min(size * room / width(s, size).max(1.0))
}

/// Centred text at `size`, from the nearest raster size.
pub fn put(s: &str, cx: f32, y: f32, size: f32, color: Color) {
    text_scaled(s, cx, y, size, rest_of(size), color);
}

/// Text centred on `cx`, its baseline at `y`, with every digit in a cell as
/// wide as a zero (tabular figures), so an amount that changes stays put.
pub fn figures(s: &str, cx: f32, y: f32, size: f32, c: Color) {
    let cell = width("0", size);
    let mut x = cx - figures_width(s, size, width) / 2.0;
    for run in runs(s) {
        if run.starts_with(|ch: char| ch.is_ascii_digit()) {
            for i in 0..run.len() {
                put(&run[i..i + 1], x + cell / 2.0, y, size, c);
                x += cell;
            }
        } else {
            let w = width(run, size);
            put(run, x + w / 2.0, y, size, c);
            x += w;
        }
    }
}

/// How wide `figures` draws `s`, by `measure`.
pub fn figures_width(s: &str, size: f32, measure: impl Fn(&str, f32) -> f32) -> f32 {
    let cell = measure("0", size);
    runs(s).map(|run| if run.starts_with(|ch: char| ch.is_ascii_digit()) { cell * run.len() as f32 } else { measure(run, size) }).sum()
}

fn runs(s: &str) -> impl Iterator<Item = &str> {
    let mut rest = s;
    std::iter::from_fn(move || {
        let digit = rest.chars().next()?.is_ascii_digit();
        let (run, tail) = rest.split_at(rest.find(|ch: char| ch.is_ascii_digit() != digit).unwrap_or(rest.len()));
        rest = tail;
        Some(run)
    })
}

/// Centred text whose size changes from frame to frame (a pop, a card in
/// flight): rasterised at the one size nearest `rest`, whatever its size now.
pub fn put_moving(s: &str, cx: f32, y: f32, size: f32, rest: f32, color: Color) {
    text_scaled(s, cx, y, size, rest_of(rest), color);
}

/// Who sits in a seat.
#[derive(Clone, Copy, Debug)]
pub enum Face<'a> {
    /// A robot, by style 1 to 5, as in [`ROBOT_NAMES`].
    Bot(u8),
    /// A person; `here` is false while they are away or offline.
    Human { name: &'a str, here: bool },
    /// Nobody yet.
    Empty,
}

/// One seat at the table, as data.
#[derive(Clone, Copy, Debug)]
pub struct Seat<'a> {
    pub pos: Vec2,
    /// The face's radius.
    pub r: f32,
    pub accent: Color,
    pub face: Face<'a>,
    pub name: &'a str,
    /// A line under the name: the level, a stack, a tag such as HOST.
    pub tag: Option<(&'a str, Color)>,
    /// Their turn: a bright frame.
    pub turn: bool,
    /// Online: the share of the turn timer left (0 to 1).
    pub timer: Option<f32>,
    /// Out of the hand (folded): drawn dim.
    pub out: bool,
    pub dealer: bool,
    /// The field's width: the plate stays inside it.
    pub field_w: f32,
    /// A plate laid out by the table (`table::Pod`): the name at 14 and the
    /// tag at 13 in it, fitted, never under 13.
    pub plate: Option<Rect>,
}

impl Default for Seat<'_> {
    fn default() -> Self {
        Seat {
            pos: Vec2::ZERO,
            r: 26.0,
            accent: SEAT_COLORS[0],
            face: Face::Empty,
            name: "",
            tag: None,
            turn: false,
            timer: None,
            out: false,
            dealer: false,
            field_w: f32::MAX,
            plate: None,
        }
    }
}

/// The plate under a seat's name and tag (`text_w` the wider of the two),
/// whose name's baseline is at `ny`, kept inside a field `field_w` wide.
pub fn plate_rect(cx: f32, ny: f32, text_w: f32, field_w: f32) -> Rect {
    let w = text_w + 24.0;
    let x = clampf(cx - w / 2.0, 2.0, (field_w - w - 2.0).max(2.0));
    Rect::new(x, ny - 19.0, w, 45.0)
}

/// The widest plate a seat at `pos` (face radius `r`) can draw: what
/// bubbles, stickers and throws keep clear of.
pub fn plate_area(pos: Vec2, r: f32, field_w: f32) -> Rect {
    plate_rect(pos.x, pos.y + r * NAME_DROP, NAME_MAX, field_w)
}

const NAME_DROP: f32 = 1.77;
const NAME_MAX: f32 = 130.0;

/// Draws a seat: frame, face, turn ring or timer, plate with name and tag,
/// dealer mark; dim when out. Returns the plate.
pub fn seat(s: &Seat, t: f32) -> Rect {
    let (av, r, col) = (s.pos, s.r, s.accent);
    if let Face::Empty = s.face {
        art::ring(av, r, 2.0, alpha(pal::DIM, 0.5 + 0.2 * (t * 2.0).sin()));
    } else {
        deck::avatar_frame(av, r * 1.15, col, s.turn && s.timer.is_none(), t);
        match s.face {
            Face::Bot(style) => robot(av, r, style, t),
            Face::Human { name, here } => human(av, r, col, name, t, here),
            Face::Empty => {}
        }
        if let Some(left) = s.timer {
            let p = deck::pal();
            let c = if left < 0.25 { p.neg } else { p.accent };
            art::ring(av, r * 1.46, 4.0, alpha(INK, 0.6));
            art::WORLD.arc(av.x, av.y, r * 1.46, 4.0, -FRAC_PI_2, -FRAC_PI_2 + clampf(left, 0.0, 1.0) * TAU, c);
        }
        if s.out {
            art::disc(av, r * 1.1, alpha(hex(0x000000), 0.5));
        }
    }
    let a = if s.out { 0.5 } else { 1.0 };
    let plate = if let Some(p) = s.plate {
        deck::name_plate(p, s.turn);
        let ny = if s.tag.is_some() { p.y + 15.0 } else { p.center().y + 5.0 };
        let least = crate::ui::size::LABEL;
        crate::kit::label(s.name, p.center().x, ny, 14.0, p.w - 12.0, least, alpha(deck::pal().text_hi, a), 0.5);
        if let Some((tag, c)) = s.tag {
            crate::kit::label(tag, p.center().x, p.y + 29.0, least, p.w - 12.0, least, alpha(c, a), 0.5);
        }
        p
    } else {
        let ny = av.y + r * NAME_DROP;
        let size = 17.0f32.min(17.0 * NAME_MAX / width(s.name, 17.0).max(1.0));
        let tag = s.tag.map(|(tag, c)| (crate::kit::pick(tag, f32::MAX, 13.0, width), c));
        let tag_w = tag.map_or(0.0, |(tag, _)| width(tag, 13.0));
        let plate = plate_rect(av.x, ny, width(s.name, size).max(tag_w).max(40.0), s.field_w);
        deck::name_plate(plate, s.turn);
        put(s.name, plate.center().x, ny, size, alpha(deck::pal().text_hi, a));
        if let Some((tag, c)) = tag {
            put(tag, plate.center().x, ny + 18.0, 13.0, alpha(c, a));
        }
        plate
    };
    if s.dealer {
        dealer_mark(av + vec2(r * 1.2, -r * 0.8));
    }
    plate
}

/// A poker hand's name from five to seven cards ("Pair of K", "Đôi K"):
/// drawn from the player's own cards and the board only.
pub fn hand_name(cards: cards::CardSet) -> String {
    use crate::i18n::{tr, S};
    let r = cards::poker::rank(cards);
    let high = cards::Rank((((r >> 16) & 15).clamp(2, 14) as u8 + 10) % 13).label();
    let s = [S::PkHigh, S::PkPair, S::PkTwoPair, S::PkTrips, S::PkStraight, S::PkFlush, S::PkFullHouse, S::PkQuads, S::PkStraightFlush][(r >> 20).min(8) as usize];
    tr(s).replace("{}", high)
}

/// An all-in runout: once no more betting can happen, the rest of the
/// board comes one card at a time with growing pauses, the river slowest,
/// and only then the winner. Plain timing, so any card game can pace a
/// reveal with it; `from` cards were on the board before it began.
#[derive(Clone, Copy, Debug)]
pub struct Runout {
    pub from: usize,
    pub start: f32,
}

impl Runout {
    /// The pause before each board card (by index) after the previous one;
    /// shorter under reduced motion.
    fn gap(i: usize) -> f32 {
        let g = match i {
            0 => 0.7,
            1 | 2 => 0.4,
            3 => 1.2,
            _ => 1.8,
        };
        if calm() {
            g * 0.35
        } else {
            g
        }
    }

    /// When board card `i` starts to turn, in clock time.
    pub fn time(&self, i: usize) -> f32 {
        self.start + (self.from..=i.max(self.from)).map(Self::gap).sum::<f32>()
    }

    /// How long card `i` takes to turn: the river is squeezed slowly.
    pub fn turn(i: usize) -> f32 {
        if i == 4 && !calm() {
            0.9
        } else {
            0.28
        }
    }

    /// Board cards face up at `now`.
    pub fn shown(&self, now: f32) -> usize {
        (self.from..5).take_while(|&i| now >= self.time(i)).count() + self.from
    }

    /// Board cards fully turned at `now`: only these may name hands, move
    /// the odds or mark a lead.
    pub fn revealed(&self, now: f32) -> usize {
        (self.from..5).take_while(|&i| now >= self.time(i) + Self::turn(i)).count() + self.from
    }

    /// True once the river has turned and a beat has passed.
    pub fn done(&self, now: f32) -> bool {
        now >= self.time(4) + Self::turn(4) + 0.4
    }
}

/// The dealer button: a cream disc with a D.
pub fn dealer_mark(c: Vec2) {
    let p = theme::pal(false);
    art::disc(c + vec2(0.0, 1.5), 10.5, alpha(hex(0x000000), 0.3));
    art::disc(c, 10.0, p.face);
    put("D", c.x, c.y + 4.5, 12.0, p.black);
}

/// A bet in front of a seat: a small stack of chips and the amount.
pub fn chip(c: Vec2, amount: u32, k: f32) {
    for i in 0..3 {
        let y = c.y - i as f32 * 3.0;
        art::disc(vec2(c.x - 12.0, y + 1.5), 9.0, alpha(hex(0x000000), 0.4));
        art::disc(vec2(c.x - 12.0, y), 9.0, AMBER);
        art::ring(vec2(c.x - 12.0, y), 6.0, 1.6, alpha(pal::WHITE, 0.7));
    }
    let s = crate::i18n::num(amount.into(), false);
    let w = figures_width(&s, 13.0 * k, width);
    figures(&s, c.x + 2.0 + w / 2.0, c.y + 5.0, 13.0 * k, pal::WHITE);
}

/// The robots' names by seat; seat 0 is a person.
pub const ROBOT_NAMES: [&str; 6] = ["", "ECHO", "VOLT", "BIT", "NOVA", "ZIP"];

/// The face of the robot called `name`: its seat in [`ROBOT_NAMES`], and
/// BIT's for a name that is not there.
pub fn robot_of(name: &str) -> u8 {
    ROBOT_NAMES.iter().skip(1).position(|n| *n == name).map_or(3, |i| i as u8 + 1)
}

/// A robot face for a bot seat from 1, `r` about its radius: one face for
/// each of [`ROBOT_NAMES`].
pub fn robot(c: Vec2, r: f32, seat: u8, t: f32) {
    let seat = (seat.max(1) - 1) % 5 + 1;
    let col = SEAT_COLORS[seat as usize];
    let f = Frame::new(c + vec2(0.0, (t * 2.2 + seat as f32).sin() * 1.5), 0.0, r / 30.0);
    let open = 1.0 - 0.85 * ((t * 0.9 + seat as f32 * 1.7).fract() > 0.95) as u8 as f32;
    match seat {
        1 => {
            // ECHO: a round head with two dish ears.
            f.disc(-27.0, 0.0, 8.0, INK);
            f.disc(27.0, 0.0, 8.0, INK);
            f.disc(-27.0, 0.0, 6.5, shade(col, 0.7));
            f.disc(27.0, 0.0, 6.5, shade(col, 0.7));
            f.disc(0.0, 0.0, 26.0, INK);
            f.disc(0.0, 0.0, 24.0, mix(col, INK, 0.35));
            f.disc(-6.0, -8.0, 9.0, alpha(tint(col, 0.5), 0.4));
            f.rrect(-17.0, -9.0, 34.0, 15.0, 7.0, INK);
            f.ellipse(-7.0, -1.5, 3.5, 4.5 * open, col);
            f.ellipse(7.0, -1.5, 3.5, 4.5 * open, col);
            f.rect(-6.0, 12.0, 12.0, 2.5, INK);
        }
        2 => {
            // VOLT: a square head with a bolt for an antenna and a scanning eye.
            f.quad((-3.0, -40.0), (5.0, -40.0), (0.0, -31.0), (-6.0, -31.0), col);
            f.quad((-1.0, -33.0), (6.0, -33.0), (-3.0, -24.0), (-2.0, -30.0), col);
            f.rrect(-25.0, -24.0, 50.0, 48.0, 9.0, INK);
            f.rrect_v(-23.0, -22.0, 46.0, 44.0, 8.0, mix(col, INK, 0.3), mix(col, INK, 0.55));
            f.rrect(-18.0, -10.0, 36.0, 12.0, 4.0, INK);
            f.rect(-5.0 + (t * 1.8).sin() * 9.0, -7.0, 10.0, 6.0 * open, tint(col, 0.5));
            f.rect(-12.0, 10.0, 24.0, 3.0, INK);
            f.rect(-12.0, 10.0, 8.0, 3.0, alpha(col, 0.8));
        }
        3 => {
            // BIT: a small cube with one big eye.
            f.seg(0.0, -22.0, 0.0, -30.0, 2.0, INK);
            f.disc(0.0, -31.0, 3.5, tint(col, 0.4));
            f.rrect(-22.0, -22.0, 44.0, 44.0, 12.0, INK);
            f.rrect_v(-20.0, -20.0, 40.0, 40.0, 11.0, mix(col, INK, 0.25), mix(col, INK, 0.55));
            f.disc(0.0, -2.0, 11.0, INK);
            f.ellipse(0.0, -2.0, 9.0, 9.0 * open, pal::WHITE);
            f.ellipse(2.0 * (t * 0.7).sin(), -2.0, 4.5, 4.5 * open, INK);
            f.rect(-5.0, 12.0, 10.0, 2.5, INK);
        }
        4 => {
            f.star(0.0, -30.0, 9.0, 4.0, 4, t * 0.6, tint(col, 0.3));
            f.half(0.0, 4.0, 27.0, 29.0, true, INK);
            f.half(0.0, 4.0, 25.0, 27.0, true, mix(col, INK, 0.3));
            f.rrect(-27.0, 2.0, 54.0, 20.0, 8.0, INK);
            f.rrect(-25.0, 4.0, 50.0, 16.0, 7.0, mix(col, INK, 0.5));
            for x in [-10.0, 10.0] {
                f.disc(x, -7.0, 7.5, INK);
                f.ellipse(x, -7.0, 5.0, 5.0 * open, tint(col, 0.55));
            }
            f.rect(-9.0, 11.0, 18.0, 2.5, INK);
        }
        _ => {
            for side in [-1.0, 1.0] {
                f.tri((side * 31.0, -3.0), (side * 24.0, -10.0), (side * 24.0, 4.0), shade(col, 0.7));
            }
            f.rrect(-27.0, -19.0, 54.0, 38.0, 19.0, INK);
            f.rrect_v(-25.0, -17.0, 50.0, 34.0, 17.0, mix(col, INK, 0.25), mix(col, INK, 0.55));
            for x in [-12.0, 6.0] {
                f.rrect(x, -11.0, 6.0, 13.0 * open.max(0.2), 3.0, pal::WHITE);
            }
            for (i, x) in [-10.0, -5.0, 0.0, 5.0].into_iter().enumerate() {
                let (a, b) = if i % 2 == 0 { (10.0, 6.0) } else { (6.0, 10.0) };
                f.seg(x, a, x + 5.0, b, 2.0, INK);
            }
        }
    }
}


/// A player at the table: a rounded visor helmet in the seat's colour with
/// the first letter of their name, drawn in code like the robots but plainly
/// a person's seat.
pub fn human(c: Vec2, r: f32, col: Color, name: &str, t: f32, here: bool) {
    let col = if here { col } else { mix(col, pal::DIM, 0.7) };
    let f = Frame::new(c + vec2(0.0, (t * 1.7).sin() * 1.2), 0.0, r / 30.0);
    // Shoulders, head, visor.
    f.half(0.0, 30.0, 26.0, 14.0, true, INK);
    f.half(0.0, 30.0, 24.0, 12.0, true, mix(col, INK, 0.45));
    f.disc(0.0, -2.0, 25.0, INK);
    f.disc_grad(0.0, -2.0, 23.0, mix(col, pal::WHITE, 0.15), mix(col, INK, 0.5));
    f.rrect(-17.0, -12.0, 34.0, 16.0, 8.0, INK);
    f.rrect_v(-15.0, -10.5, 30.0, 13.0, 6.5, alpha(tint(col, 0.6), 0.9), alpha(col, 0.5));
    f.rect(-11.0, -8.0, 9.0, 2.0, alpha(pal::WHITE, 0.6));
    let initial = name.chars().next().map(|ch| upper(&name[..ch.len_utf8()])).unwrap_or_default();
    if !initial.is_empty() {
        text_center(&initial, c.x, c.y + r * 0.62, r * 0.55, INK);
    }
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hand_names_say_the_hand_and_its_rank() {
        let name = |s: &str| hand_name(cards::CardSet::parse(s).unwrap());
        assert_eq!(name("Kh Kd 2c 7s 9h"), "Pair of Ks");
        assert_eq!(name("Ah Kh Qh Jh Th 2c"), "Straight flush");
        assert_eq!(name("9s 9d 9h 4c 4d"), "Full house");
        assert_eq!(name("2c 3d 4h 5s 6c Kd"), "Straight");
    }

    #[test]
    fn a_runout_slows_down_towards_the_river() {
        let r = Runout { from: 0, start: 0.0 };
        assert_eq!(r.shown(0.0), 0);
        assert_eq!(r.shown(r.time(2)), 3);
        assert!(r.time(4) - r.time(3) > r.time(3) - r.time(2));
        assert!(r.time(3) - r.time(2) > r.time(2) - r.time(1));
        assert_eq!(r.shown(r.time(4)), 5);
        assert!(!r.done(r.time(4)) && r.done(r.time(4) + 2.0));
        assert_eq!(Runout { from: 3, start: 0.0 }.shown(0.0), 3);
    }

    #[test]
    fn every_robot_name_has_its_own_face_and_an_unknown_name_gets_bits() {
        let faces: Vec<u8> = ROBOT_NAMES.iter().skip(1).map(|n| robot_of(n)).collect();
        assert_eq!(faces, [1, 2, 3, 4, 5]);
        assert_eq!((robot_of("Ánh"), robot_of("")), (3, 3));
    }
}
