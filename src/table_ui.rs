//! The parts of a card table that every card game shares: the seat ring
//! (avatar frame, face, name plate, tag, turn ring and timer, dealer mark),
//! the robots and people who sit there, bet chips and the table's buttons.
//! Games describe a seat as plain data (`Seat`) and call `seat`; the cards
//! and the felt are in `cards_art`. Classic or neon follows the settings.

use crate::art::{self, hex, mix, tint, Frame};
use crate::cards_art as deck;
use crate::common::*;
use macroquad::prelude::*;
use std::f32::consts::{FRAC_PI_2, TAU};

const INK: Color = hex(0x07061a);
/// A colour per seat, the player's first.
pub const SEAT_COLORS: [Color; 6] = [hex(0x2de2c8), hex(0xff9a3c), hex(0xc06bff), hex(0x7dff7a), hex(0xffc475), hex(0xff5aa5)];
const AMBER: Color = hex(0xffc475);

/// The only sizes table text is rasterised at; drawn scaled from the
/// nearest, so the shared font atlas stays small.
const RASTER: [f32; 4] = [12.0, 16.0, 22.0, 32.0];

pub fn rest_of(size: f32) -> f32 {
    RASTER.iter().copied().min_by(|a, b| (size / a).ln().abs().total_cmp(&(size / b).ln().abs())).unwrap_or(16.0)
}

fn width(s: &str, size: f32) -> f32 {
    text_width(s, rest_of(size)) * size / rest_of(size)
}

fn put(s: &str, cx: f32, y: f32, size: f32, color: Color) {
    in_face_of(s, || text_scaled(s, cx, y, size, rest_of(size), color));
}

/// Who sits in a seat.
#[derive(Clone, Copy, Debug)]
pub enum Face<'a> {
    /// A robot, by style 1 to 3.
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
    /// Text size multiplier (a game whose field shrinks more on a phone).
    pub text: f32,
    /// The field's width: the plate stays inside it.
    pub field_w: f32,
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
            text: 1.0,
            field_w: f32::MAX,
        }
    }
}

/// The plate under a seat's name and tag (`text_w` the wider of the two),
/// whose name's baseline is at `ny`, kept inside a field `field_w` wide.
pub fn plate_rect(cx: f32, ny: f32, text_w: f32, field_w: f32, k: f32) -> Rect {
    let w = text_w + 24.0;
    let x = (cx - w / 2.0).clamp(2.0, (field_w - w - 2.0).max(2.0));
    Rect::new(x, ny - 19.0 * k, w, 45.0 * k)
}

/// Draws a seat: frame, face, turn ring or timer, plate with name and tag,
/// dealer mark; dim when out. Returns the plate.
pub fn seat(s: &Seat, t: f32) -> Rect {
    let (av, r, col, k) = (s.pos, s.r, s.accent, s.text);
    if let Face::Empty = s.face {
        art::ring(av, r, 2.0, alpha(pal::DIM, 0.5 + 0.2 * (t * 2.0).sin()));
    } else {
        if s.turn && !deck::classic() && s.timer.is_none() {
            let pulse = 0.5 + 0.5 * (t * 5.0).sin();
            art::ring(av, r * 1.38 + pulse * 3.0, 2.5, alpha(col, 0.5 + 0.4 * pulse));
        }
        deck::avatar_frame(av, r * 1.15, col, s.turn, t);
        match s.face {
            Face::Bot(style) => robot(av, r, style, t, s.turn),
            Face::Human { name, here } => human(av, r, col, name, t, s.turn, here),
            Face::Empty => {}
        }
        if let Some(left) = s.timer {
            let c = if left < 0.25 { pal::RED } else { col };
            art::ring(av, r * 1.46, 4.0, alpha(INK, 0.6));
            art::WORLD.arc(av.x, av.y, r * 1.46, 4.0, -FRAC_PI_2, -FRAC_PI_2 + left.clamp(0.0, 1.0) * TAU, c);
        }
        if s.out {
            art::disc(av, r * 1.1, alpha(hex(0x000000), 0.5));
        }
    }
    let ny = av.y + r * 1.77;
    let size = (17.0 * k).min(17.0 * k * 130.0 / width(s.name, 17.0 * k).max(1.0));
    let tag_w = s.tag.map_or(0.0, |(tag, _)| width(tag, 11.0 * k) + 12.0);
    let plate = plate_rect(av.x, ny, width(s.name, size).max(tag_w).max(40.0), s.field_w, k);
    let a = if s.out { 0.5 } else { 1.0 };
    deck::name_plate(plate, s.turn);
    put(s.name, av.x, ny, size, alpha(tint(col, 0.3), a));
    if let Some((tag, c)) = s.tag {
        art::rrect(Rect::new(av.x - tag_w / 2.0, ny + 5.0 * k, tag_w, 16.0 * k), 8.0 * k, alpha(c, 0.25 * a));
        put(tag, av.x, ny + 17.0 * k, 11.0 * k, alpha(tint(c, 0.5), a));
    }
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
    let high = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"][((r >> 16) & 15).clamp(2, 14) as usize - 2];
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

    /// True once the river has turned and a beat has passed.
    pub fn done(&self, now: f32) -> bool {
        now >= self.time(4) + Self::turn(4) + 0.4
    }
}

/// Each hand's chance to win (ties split) from the cards in view: every
/// way the rest of the board can fall, from the cards nobody has shown.
/// `None` with more than two board cards to come (too many to count here).
pub fn equity(hands: &[cards::CardSet], board: cards::CardSet) -> Option<Vec<f32>> {
    let to_come = 5usize.checked_sub(board.len())?;
    if to_come > 2 || hands.len() < 2 {
        return None;
    }
    let seen = hands.iter().fold(board, |a, h| a.union(*h));
    let rest: Vec<cards::Card> = (0..52).map(cards::Card).filter(|c| !seen.contains(*c)).collect();
    let mut wins = vec![0.0f32; hands.len()];
    let mut deal = |extra: cards::CardSet| {
        let full = board.union(extra);
        let ranks: Vec<u32> = hands.iter().map(|h| cards::poker::rank(h.union(full))).collect();
        let best = ranks.iter().copied().max().unwrap_or(0);
        let ties = ranks.iter().filter(|&&r| r == best).count() as f32;
        for (w, r) in wins.iter_mut().zip(&ranks) {
            if *r == best {
                *w += 1.0 / ties;
            }
        }
    };
    match to_come {
        0 => deal(cards::CardSet::EMPTY),
        1 => rest.iter().for_each(|&c| deal(cards::CardSet::EMPTY.with(c))),
        _ => {
            for (i, &a) in rest.iter().enumerate() {
                for &b in &rest[i + 1..] {
                    deal(cards::CardSet::EMPTY.with(a).with(b));
                }
            }
        }
    }
    let total: f32 = wins.iter().sum();
    Some(wins.iter().map(|w| w / total.max(1.0)).collect())
}

/// The dealer button: a plain disc with a D.
pub fn dealer_mark(c: Vec2) {
    art::disc(c + vec2(0.0, 1.5), 11.0, alpha(hex(0x000000), 0.5));
    art::disc(c, 11.0, INK);
    art::disc(c, 9.5, if deck::classic() { hex(0xf6f4ef) } else { AMBER });
    put("D", c.x, c.y + 5.0, 13.0, INK);
}

/// A bet in front of a seat: a small stack of chips and the amount.
pub fn chip(c: Vec2, amount: u32, k: f32) {
    for i in 0..3 {
        let y = c.y - i as f32 * 3.0;
        art::disc(vec2(c.x - 12.0, y + 1.5), 9.0, alpha(hex(0x000000), 0.4));
        art::disc(vec2(c.x - 12.0, y), 9.0, AMBER);
        art::ring(vec2(c.x - 12.0, y), 6.0, 1.6, alpha(pal::WHITE, 0.7));
    }
    label(format_args!("{amount}"), |s| {
        let w = width(s, 13.0 * k);
        put(s, c.x + 2.0 + w / 2.0, c.y + 5.0, 13.0 * k, pal::WHITE)
    });
}

/// A robot face for a bot seat, `r` about its radius.
pub fn robot(c: Vec2, r: f32, seat: u8, t: f32, lit: bool) {
    let seat = (seat.max(1) - 1) % 3 + 1;
    let col = SEAT_COLORS[seat as usize];
    let f = Frame::new(c + vec2(0.0, (t * 2.2 + seat as f32).sin() * 1.5), 0.0, r / 30.0);
    if lit {
        art::glow(c, r * 2.1, alpha(col, 0.35));
    }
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
        _ => {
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
    }
}


pub fn button(r: Rect, label: &str, color: Color, enabled: bool, primary: bool) {
    let c = if enabled { color } else { mix(color, pal::DIM, 0.7) };
    let radius = (r.h * 0.4).min(16.0);
    art::rrect(Rect::new(r.x, r.y + 4.0, r.w, r.h - 2.0), radius, alpha(INK, 0.6));
    if primary && enabled {
        art::rrect_v(r, radius, tint(c, 0.2), shade(c, 0.75));
        art::rect(r.x + radius, r.y + 3.0, r.w - radius * 2.0, 1.5, alpha(pal::WHITE, 0.35));
    } else {
        art::rrect(r, radius, alpha(c, if enabled { 0.8 } else { 0.35 }));
        let inner = Rect::new(r.x + 2.5, r.y + 2.5, r.w - 5.0, r.h - 5.0);
        art::rrect_v(inner, radius - 2.5, mix(INK, c, 0.18), INK);
    }
    let ink = if primary && enabled { INK } else { tint(c, 0.35) };
    let base = (r.h * 0.38).min(24.0);
    let size = base.min(base * (r.w - 16.0) / text_width(label, rest_of(base)) * base / rest_of(base).max(1.0));
    text_scaled(label, r.center().x, r.center().y + size * 0.36, size, rest_of(size), alpha(ink, if enabled { 1.0 } else { 0.6 }));
}


/// A player at the table: a rounded visor helmet in the seat's colour with
/// the first letter of their name, drawn in code like the robots but plainly
/// a person's seat.
pub fn human(c: Vec2, r: f32, col: Color, name: &str, t: f32, lit: bool, here: bool) {
    let col = if here { col } else { mix(col, pal::DIM, 0.7) };
    let f = Frame::new(c + vec2(0.0, (t * 1.7).sin() * 1.2), 0.0, r / 30.0);
    if lit {
        art::glow(c, r * 2.1, alpha(col, 0.35));
    }
    // Shoulders, head, visor.
    f.half(0.0, 30.0, 26.0, 14.0, true, INK);
    f.half(0.0, 30.0, 24.0, 12.0, true, mix(col, INK, 0.45));
    f.disc(0.0, -2.0, 25.0, INK);
    f.disc_grad(0.0, -2.0, 23.0, mix(col, pal::WHITE, 0.15), mix(col, INK, 0.5));
    f.rrect(-17.0, -12.0, 34.0, 16.0, 8.0, INK);
    f.rrect_v(-15.0, -10.5, 30.0, 13.0, 6.5, alpha(tint(col, 0.6), 0.9), alpha(col, 0.5));
    f.rect(-11.0, -8.0, 9.0, 2.0, alpha(pal::WHITE, 0.6));
    let initial: String = name.chars().next().map(|ch| ch.to_uppercase().collect()).unwrap_or_default();
    if !initial.is_empty() {
        in_face_of(name, || text_center(&initial, c.x, c.y + r * 0.62, r * 0.55, INK));
    }
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hand_names_say_the_hand_and_its_rank() {
        let name = |s: &str| hand_name(cards::CardSet::parse(s).unwrap());
        assert_eq!(name("Kh Kd 2c 7s 9h"), "Pair of K");
        assert_eq!(name("Ah Kh Qh Jh Th 2c"), "Straight flush");
        assert_eq!(name("9s 9d 9h 4c 4d"), "Full house");
        assert_eq!(name("2c 3d 4h 5s 6c Kd"), "Straight");
    }

    #[test]
    fn equity_counts_the_cards_to_come() {
        let set = |s: &str| cards::CardSet::parse(s).unwrap();
        // Aces against kings on a dry flop: the aces are far ahead.
        let e = equity(&[set("As Ad"), set("Ks Kd")], set("2c 7h 9d")).unwrap();
        assert!(e[0] > 0.85 && (e[0] + e[1] - 1.0).abs() < 1e-4, "{e:?}");
        // On the river it is decided.
        let e = equity(&[set("As Ad"), set("Ks Kd")], set("2c 7h 9d Kc 3s")).unwrap();
        assert_eq!(e, vec![0.0, 1.0]);
        assert!(equity(&[set("As Ad"), set("Ks Kd")], cards::CardSet::EMPTY).is_none());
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
}
