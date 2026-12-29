use crate::art::{self, hex, WORLD};
use crate::games;
use crate::i18n::S;
use macroquad::prelude::*;

pub struct PageCard {
    pub id: &'static str,
    pub title: &'static str,
    pub path: &'static str,
    pub line: S,
    pub added: u32,
}

const MILLENNIUM: PageCard = PageCard {
    id: "thien_nien_ky_41",
    title: "Cờ Tỷ Phú: Thiên Niên Kỷ 41",
    path: "thien_nien_ky_41/",
    line: S::LineMillennium,
    added: games::day(2026, 12, 29),
};

pub const PREVIEW_HEIGHT: f32 = 360.0;

pub fn in_place_of(game: &str) -> Option<&'static PageCard> {
    (game == "lantern_quays").then_some(&MILLENNIUM)
}

/// A board seen from a corner, its towers and two dice, `w` wide and
/// `PREVIEW_HEIGHT` tall.
pub fn preview(w: f32, t: f32) {
    art::vgrad(0.0, 0.0, w, PREVIEW_HEIGHT, hex(0x0c0b16), hex(0x3a1c3f));
    for n in 0..36 {
        let at = vec2(art::hash(n * 3) * w, art::hash(n * 3 + 1) * 190.0);
        art::disc(at, 1.0 + art::hash(n * 3 + 2) * 1.6, Color::new(1.0, 0.9, 0.7, 0.35 + 0.3 * (t * 2.0 + n as f32).sin().abs()));
    }
    let c = vec2(w / 2.0, 232.0);
    let half = (w * 0.44).min(230.0);
    let at = |u: f32, v: f32| (c.x + (u - v) * half / 2.0, c.y + (u + v) * half / 4.0);
    art::glow(c, half * 1.3, Color::new(0.93, 0.42, 0.12, 0.3));
    WORLD.quad(at(-1.08, -1.08), at(1.08, -1.08), at(1.08, 1.08), at(-1.08, 1.08), hex(0x07060c));
    WORLD.quad(at(-0.62, -0.62), at(0.62, -0.62), at(0.62, 0.62), at(-0.62, 0.62), hex(0x1d2136));
    const TILES: usize = 6;
    let colours = [hex(0xd8262a), hex(0x2f6fd0), hex(0x2e9e5b), hex(0xd99a1e)];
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
    for (u, v, tall, colour) in [(-0.82, -0.5, 58.0, 0), (0.15, -0.82, 40.0, 1), (0.82, 0.2, 72.0, 2), (-0.5, 0.82, 48.0, 3)] {
        tower(at(u, v), half / 230.0, tall, colours[colour]);
    }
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
