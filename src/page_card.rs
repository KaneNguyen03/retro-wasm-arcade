use crate::art::{self, hex, WORLD};
use crate::common::clampf;
use crate::games;
use crate::i18n::S;
use macroquad::prelude::*;
use std::f32::consts::TAU;

/// A card of the lobby that opens a page of its own.
pub struct PageCard {
    pub id: &'static str,
    pub title: S,
    pub path: &'static str,
    pub line: S,
    pub added: u32,
    /// How many of the lobby's arcade games come before it.
    pub place: usize,
    /// Draws the picture at a width and a time, `PREVIEW_HEIGHT` tall.
    pub preview: fn(f32, f32),
}

/// The page cards, in the order of their number keys after the games'. One
/// with a later place comes first, so that the next does not move it.
pub static CARDS: [PageCard; 2] = [
    PageCard {
        id: "board",
        title: S::TitleBoard,
        path: "board/",
        line: S::LineBoard,
        added: games::day(2026, 12, 31),
        place: 3,
        preview: board_preview,
    },
    PageCard {
        id: "choi",
        title: S::TitleSmall,
        path: "choi/",
        line: S::LineSmall,
        added: games::day(2027, 1, 2),
        place: 0,
        preview: rope_preview,
    },
];

pub const PREVIEW_HEIGHT: f32 = 360.0;

/// A board seen from a corner, its houses and two dice, `w` wide and
/// `PREVIEW_HEIGHT` tall.
fn board_preview(w: f32, t: f32) {
    let towers = [(-0.82, -0.5, 58.0, 0), (0.15, -0.82, 40.0, 1), (0.82, 0.2, 72.0, 2), (-0.5, 0.82, 48.0, 3)];
    let colours = [hex(0xe7a04b), hex(0x3f97d6), hex(0x4fa35a), hex(0xd64f86)];
    art::vgrad(0.0, 0.0, w, PREVIEW_HEIGHT, hex(0x9fd6ec), hex(0xe9f3d2));
    for n in 0..5 {
        let x = (art::hash(n * 3) * w + t * (4.0 + n as f32)) % (w + 120.0) - 60.0;
        let y = 30.0 + art::hash(n * 3 + 1) * 80.0;
        for (dx, dy, r) in [(-22.0, 4.0, 13.0), (0.0, 0.0, 18.0), (22.0, 5.0, 12.0)] {
            art::disc(vec2(x + dx, y + dy), r, Color::new(1.0, 1.0, 1.0, 0.75));
        }
    }
    let half = board(w, colours);
    for (u, v, tall, colour) in towers {
        tower(on_board(w, u, v), half / 230.0, tall, colours[colour]);
    }
    dice(w, t);
}

fn half_of(w: f32) -> f32 {
    (w * 0.44).min(230.0)
}

fn on_board(w: f32, u: f32, v: f32) -> (f32, f32) {
    let half = half_of(w);
    (w / 2.0 + (u - v) * half / 2.0, 232.0 + (u + v) * half / 4.0)
}

fn board(w: f32, colours: [Color; 4]) -> f32 {
    let c = vec2(w / 2.0, 232.0);
    let half = half_of(w);
    let at = |u: f32, v: f32| on_board(w, u, v);
    art::glow(c, half * 1.3, Color::new(1.0, 0.95, 0.75, 0.35));
    WORLD.quad(at(-1.08, -1.08), at(1.08, -1.08), at(1.08, 1.08), at(-1.08, 1.08), hex(0x5b4636));
    WORLD.quad(at(-0.62, -0.62), at(0.62, -0.62), at(0.62, 0.62), at(-0.62, 0.62), hex(0x9fcf7c));
    const TILES: usize = 6;
    let step = 2.0 / TILES as f32;
    for side in 0..4 {
        for i in 0..TILES {
            let (a, b) = (-1.0 + i as f32 * step + 0.02, -1.0 + (i + 1) as f32 * step - 0.02);
            let spot = |along: f32, deep: f32| match side {
                0 => at(along, -1.0 + deep),
                1 => at(1.0 - deep, along),
                2 => at(-along, 1.0 - deep),
                _ => at(-1.0 + deep, -along),
            };
            WORLD.quad(spot(a, 0.0), spot(b, 0.0), spot(b, 0.3), spot(a, 0.3), hex(0xefe3c6));
            WORLD.quad(spot(a, 0.21), spot(b, 0.21), spot(b, 0.3), spot(a, 0.3), colours[side]);
        }
    }
    half
}

fn dice(w: f32, t: f32) {
    let c = vec2(w / 2.0, 232.0);
    die(vec2(c.x - 30.0, 122.0 + (t * 2.2).sin() * 7.0), -0.25 + (t * 1.3).sin() * 0.12, 5);
    die(vec2(c.x + 34.0, 140.0 + (t * 2.2 + 1.9).sin() * 7.0), 0.3 + (t * 1.1).cos() * 0.12, 6);
}

fn tower(foot: (f32, f32), scale: f32, tall: f32, colour: Color) {
    let f = WORLD.sub(foot.0, foot.1, 0.0, scale, scale);
    let h = -tall;
    f.quad((-18.0, h), (0.0, h + 9.0), (0.0, 9.0), (-18.0, 0.0), art::tint(colour, -0.15));
    f.quad((0.0, h + 9.0), (18.0, h), (18.0, 0.0), (0.0, 9.0), art::tint(colour, -0.4));
    f.quad((-18.0, h), (0.0, h - 9.0), (18.0, h), (0.0, h + 9.0), art::tint(colour, 0.3));
    for k in 0..(tall as usize / 18) {
        let y = h + 14.0 + k as f32 * 16.0;
        f.quad((-12.0, y), (-6.0, y + 3.0), (-6.0, y + 10.0), (-12.0, y + 7.0), hex(0xffd23a));
    }
}

fn die(at: Vec2, turn: f32, face: usize) {
    let f = art::Frame::new(at, turn, 1.0);
    f.rrect(-27.0, -27.0, 54.0, 54.0, 12.0, hex(0x07060c));
    f.rrect(-23.0, -23.0, 46.0, 46.0, 9.0, hex(0xefe3c6));
    let pips: &[(f32, f32)] = match face {
        5 => &[(-12.0, -12.0), (12.0, -12.0), (0.0, 0.0), (-12.0, 12.0), (12.0, 12.0)],
        _ => &[(-10.0, -13.0), (10.0, -13.0), (-10.0, 0.0), (10.0, 0.0), (-10.0, 13.0), (10.0, 13.0)],
    };
    for &(x, y) in pips {
        f.disc(x, y, 4.6, hex(0x07060c));
    }
}

const INK: Color = hex(0x07060c);
const SKIN: Color = hex(0xf2c193);
const SHIRT: Color = hex(0xfffdf5);
const SCARF: Color = hex(0xe03a2c);
const TURN: f32 = 1.7;

#[derive(Clone, Copy, PartialEq)]
enum Hair {
    Crop,
    Tails,
    Bun,
    Cap,
}

struct Pupil {
    style: Hair,
    hair: Color,
    bottom: Color,
    shoe: Color,
    skirt: bool,
}

const JUMPERS: [Pupil; 3] = [
    Pupil { style: Hair::Tails, hair: hex(0x2a2026), bottom: hex(0x2f5c9e), shoe: hex(0xe8a92c), skirt: true },
    Pupil { style: Hair::Cap, hair: hex(0x2f6fb5), bottom: hex(0x3a7d5c), shoe: hex(0xd8402f), skirt: false },
    Pupil { style: Hair::Bun, hair: hex(0x4a2f22), bottom: hex(0x8a4b9c), shoe: hex(0x3f97d6), skirt: true },
];
const TURNERS: [Pupil; 2] = [
    Pupil { style: Hair::Crop, hair: hex(0x2a2026), bottom: hex(0x2f4f7c), shoe: hex(0xffffff), skirt: false },
    Pupil { style: Hair::Tails, hair: hex(0x4a2f22), bottom: hex(0xc24f72), shoe: hex(0xffffff), skirt: true },
];

fn rope_preview(w: f32, t: f32) {
    yard(w, t);
    let turn = swing(t);
    let (c, span, lift) = (w / 2.0, clampf(w * 0.4, 190.0, 300.0), turn.cos().max(0.0));
    let gap = span * 0.385;
    let hand = 222.0 + 12.0 * turn.cos();
    let ends = (c - span + 46.0, c + span - 46.0, hand);
    for (x, y, r) in [(-span, 322.0, 32.0), (span, 322.0, 32.0), (-gap, 318.0, 30.0 - 8.0 * lift), (0.0, 318.0, 30.0 - 8.0 * lift), (gap, 318.0, 30.0 - 8.0 * lift)] {
        WORLD.ellipse(c + x, y, r, 8.0, Color::new(0.54, 0.24, 0.16, 0.35));
    }
    let behind = (turn - 0.35).sin() > 0.0;
    if behind {
        rope(ends, turn);
    }
    for (who, side) in JUMPERS.iter().zip([-1.0, 0.0, 1.0]) {
        let up = (turn - side * 0.12).cos().max(0.0);
        let f = WORLD.sub(c + side * gap, 316.0 - up * 36.0, side * 0.04 * lift, 1.0, 1.0);
        let y = -86.0 - 34.0 * lift;
        pupil(&f, who, 0.0, [(-38.0, y), (38.0, y)], up);
    }
    for (who, side) in TURNERS.iter().zip([-1.0, 1.0]) {
        let f = WORLD.sub(c + side * span, 322.0, 0.0, 1.04, 1.04);
        let (near, far) = ((-side * 44.0, (hand - 322.0) / 1.04), (side * 25.0, -70.0));
        pupil(&f, who, -side * 0.8, if side < 0.0 { [far, near] } else { [near, far] }, 0.0);
    }
    if !behind {
        rope(ends, turn);
    }
}

fn swing(t: f32) -> f32 {
    (t - 2.0) / TURN * TAU
}

fn rope((left, right, hand): (f32, f32, f32), turn: f32) {
    const PIECES: usize = 26;
    let reach = turn.cos() * if turn.cos() > 0.0 { 112.0 } else { 158.0 };
    let at = |i: usize| {
        let k = i as f32 / PIECES as f32;
        let u = (k * 2.0 - 1.0).abs();
        vec2(left + (right - left) * k, hand + reach * (1.0 - u * u * u.sqrt()))
    };
    for i in 0..PIECES {
        art::capsule(at(i), at(i + 1), 13.0, INK);
    }
    for i in 0..PIECES {
        art::capsule(at(i), at(i + 1), 6.0, if i / 2 % 2 == 0 { SCARF } else { hex(0xfff1c9) });
    }
}

fn inked(draw: impl Fn(f32, &dyn Fn(Color) -> Color)) {
    draw(4.0, &|_| INK);
    draw(0.0, &|c| c);
}

fn pupil(f: &art::Frame, who: &Pupil, look: f32, hands: [(f32, f32); 2], hop: f32) {
    const SIDES: [f32; 2] = [-1.0, 1.0];
    inked(|o, c| {
        for s in SIDES {
            f.capsule(s * 11.0, -44.0, s * (11.0 + hop * 3.0), -16.0 + hop * 6.0, 13.0 + 2.0 * o, c(SKIN));
            f.ellipse(s * (13.0 + hop * 3.0) + look * 3.0, -8.0 + hop * 6.0, 11.0 + o, 7.5 + o, c(who.shoe));
        }
        for (s, (x, y)) in SIDES.into_iter().zip(hands) {
            f.capsule(s * 17.0, -100.0, x, y, 11.0 + 2.0 * o, c(SKIN));
            f.disc(x, y, 7.0 + o, c(SKIN));
            f.capsule(s * 17.0, -100.0, s * 10.5 + x * 0.38, -62.0 + y * 0.38, 17.0 + 2.0 * o, c(SHIRT));
        }
        if who.skirt {
            f.quad((-15.0 - o, -74.0 - o), (15.0 + o, -74.0 - o), (29.0 + o * 1.4, -42.0 + o), (-29.0 - o * 1.4, -42.0 + o), c(who.bottom));
        } else {
            f.rrect(-20.0 - o, -74.0 - o, 40.0 + 2.0 * o, 36.0 + 2.0 * o, 8.0, c(who.bottom));
        }
        f.rrect(-20.0 - o, -112.0 - o, 40.0 + 2.0 * o, 44.0 + 2.0 * o, 12.0, c(SHIRT));
    });
    f.rect(-16.0, -78.0, 32.0, 3.0, hex(0xd9cdb8));

    let h = f.sub(0.0, -140.0, 0.0, 1.0, 1.0);
    let back = -look * 4.0;
    inked(|o, c| {
        for s in SIDES {
            if who.style == Hair::Tails {
                h.ellipse(s * 35.0 + back, 6.0, 9.0 + o, 15.0 + o, c(who.hair));
            }
            h.disc(s * 30.0, 4.0, 6.0 + o, c(SKIN));
        }
        if who.style == Hair::Bun {
            h.disc(back, -37.0, 13.0 + o, c(who.hair));
        }
        h.disc(0.0, 0.0, 31.0 + o, c(SKIN));
    });
    h.half(0.0, -3.0, 32.0, 30.0, true, who.hair);
    if who.style == Hair::Cap {
        h.rrect(-34.0, -8.0, 68.0, 9.0, 4.0, INK);
        h.rrect(-32.0, -7.0, 64.0, 6.0, 3.0, hex(0x245a96));
    } else {
        h.ellipse(-16.0 + look * 6.0, -4.0, 17.0, 8.0, who.hair);
        h.ellipse(17.0 + look * 6.0, -5.0, 15.0, 7.0, who.hair);
    }
    h.ellipse(-10.0, -21.0, 10.0, 4.0, Color::new(1.0, 1.0, 1.0, 0.2));
    if who.style == Hair::Bun {
        h.capsule(-9.0 + back, -27.0, 9.0 + back, -27.0, 6.0, hex(0xffc93c));
    }
    for s in SIDES {
        if who.style == Hair::Tails {
            h.disc(s * 31.0 + back, -7.0, 5.0, SCARF);
        }
        let x = look * 9.0 + s * 11.0;
        h.ellipse(x, 7.0, 3.8, 5.4, INK);
        h.disc(x + 1.2, 5.0, 1.4, SHIRT);
        h.ellipse(x + s * 8.0, 15.0, 5.5, 3.4, hex(0xee8f80));
        f.tri((s, -107.0), (s * 12.0, -88.0), (s * 3.0, -86.0), SCARF);
    }
    h.half(look * 9.0, 15.0, 6.0, 7.0, false, hex(0xa83a35));
    f.capsule(-13.0, -109.0, 13.0, -109.0, 7.0, SCARF);
    f.disc(0.0, -106.0, 5.0, hex(0xb52a20));
}

fn yard(w: f32, t: f32) {
    let c = w / 2.0;
    art::vgrad(0.0, 0.0, w, 190.0, hex(0x9fd9ef), hex(0xe4f5ee));
    for n in 0..4 {
        let k = n as f32;
        let x = (w * (0.1 + k * 0.29) + t * (3.0 + k)) % (w + 140.0) - 70.0;
        let y = 34.0 + art::hash(n + 40) * 40.0;
        for (dx, dy, r) in [(-24.0, 5.0, 14.0), (0.0, 0.0, 20.0), (24.0, 6.0, 13.0)] {
            art::disc(vec2(x + dx, y + dy), r, WHITE);
        }
        art::rect(x - 24.0, y + 5.0, 48.0, 14.0, WHITE);
    }

    for (y, h, colour) in [(137.0, 18.0, INK), (141.0, 11.0, hex(0xc8604a)), (155.0, 41.0, hex(0xfbe6a2)), (196.0, 17.0, hex(0x8fc4b4)), (213.0, 4.0, INK)] {
        art::rect(0.0, y, w, h, colour);
    }
    art::vgrad(0.0, 217.0, w, 143.0, hex(0xe58e6a), hex(0xf2a37c));
    let joint = hex(0xcd7656);
    for (y, thick) in [(236.0, 1.6), (266.0, 2.4), (308.0, 3.4)] {
        art::rect(0.0, y, w, thick, joint);
    }
    let across = (c / 62.0) as i32 + 1;
    for k in -across..=across {
        let k = k as f32;
        art::rrect(Rect::new(c + k * 86.0 - 21.0, 165.0, 42.0, 24.0), 5.0, hex(0xe5c878));
        WORLD.quad((c + k * 62.0 - 0.8, 217.0), (c + k * 62.0 + 0.8, 217.0), (c + k * 118.0 + 2.0, 360.0), (c + k * 118.0 - 2.0, 360.0), joint);
    }
    tree(2.0 + (t * 0.9).sin() * 2.0, 2.0);
    tree(w - 2.0 + (t * 0.9 + 1.0).sin() * 2.0, w - 2.0);
}

fn tree(top: f32, foot: f32) {
    WORLD.quad((foot - 13.0, 90.0), (foot + 13.0, 90.0), (foot + 18.0, 226.0), (foot - 18.0, 226.0), INK);
    WORLD.quad((foot - 9.0, 90.0), (foot + 9.0, 90.0), (foot + 14.0, 223.0), (foot - 14.0, 223.0), hex(0x8a5a3a));
    let f = art::Frame::at(vec2(top, 0.0));
    inked(|o, c| {
        for (x, y, r) in [(-64.0, 66.0, 30.0), (62.0, 66.0, 30.0), (-34.0, 42.0, 38.0), (34.0, 42.0, 38.0), (0.0, 24.0, 44.0), (0.0, 72.0, 36.0)] {
            f.ellipse(x, y, r * 1.2 + o, r * 0.86 + o, c(hex(0x5aa851)));
        }
    });
    for (x, y, r) in [(-40.0, 34.0, 24.0), (32.0, 30.0, 26.0), (-4.0, 14.0, 30.0)] {
        f.ellipse(x, y, r * 1.2, r * 0.7, hex(0x7cc062));
    }
    for (x, y) in [(-70.0, 60.0), (-48.0, 74.0), (-52.0, 34.0), (-20.0, 52.0), (-26.0, 16.0), (6.0, 76.0), (10.0, 36.0), (30.0, 58.0), (52.0, 34.0), (70.0, 66.0), (38.0, 10.0)] {
        f.ellipse(x, y, 11.0, 6.0, hex(0xe8502f));
        f.ellipse(x + 5.0, y - 5.0, 7.0, 4.5, hex(0xff8a4f));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::common::tests::font_width;
    use crate::games::all;
    use crate::i18n::{self, tr, Lang};
    use crate::lobby::card_room;
    use crate::theme::ty;

    #[test]
    fn the_pages_are_no_listed_games_and_each_opens_its_own_folder() {
        for card in &CARDS {
            assert!(all().iter().all(|g| g.id() != card.id));
            assert_eq!(card.path, format!("{}/", card.id));
        }
        assert_ne!(CARDS[0].path, CARDS[1].path);
        assert!(crate::games::listed(&all()) + CARDS.len() <= 10, "the lobby has ten number keys and the page cards take the ones after the games'");
    }

    #[test]
    fn a_still_picture_has_the_rope_under_the_jumpers() {
        for card in 0..12 {
            assert!(swing(2.0 + card as f32 * 1.7).cos() > 0.99, "card {card}");
        }
    }

    #[test]
    fn the_title_and_line_are_in_both_languages_and_the_title_is_never_cut() {
        for card in &CARDS {
            for lang in [Lang::En, Lang::Vi] {
                i18n::set_lang(lang);
                for (w, h) in [(320.0, 568.0), (360.0, 740.0), (390.0, 844.0), (768.0, 1024.0), (844.0, 390.0), (1100.0, 700.0)] {
                    let room = card_room(w, h);
                    assert!(font_width(tr(card.title), ty::BODY) <= room, "{w}x{h}: {} cut in {room}", tr(card.title));
                }
            }
            for s in [card.title, card.line] {
                let both = [Lang::En, Lang::Vi].map(|lang| {
                    i18n::set_lang(lang);
                    tr(s)
                });
                assert!(both.iter().all(|l| !l.is_empty()) && both[0] != both[1]);
            }
        }
        i18n::set_lang(Lang::En);
    }
}
