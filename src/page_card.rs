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

const STREET: PageCard = PageCard {
    id: "pho_nghe",
    title: "Phố Nghề",
    path: "pho_nghe/",
    line: S::LineStreet,
    added: games::day(2026, 12, 29),
};

const OPS: PageCard = PageCard {
    id: "dac_nhiem",
    title: "Cờ Tỷ Phú: Đặc Nhiệm",
    path: "dac_nhiem/",
    line: S::LineOps,
    added: games::day(2026, 12, 31),
};

const LEGION: PageCard = PageCard {
    id: "thien_nien_ky_41",
    title: "Cờ Tỷ Phú: Thiên Niên Kỷ 41",
    path: "thien_nien_ky_41/",
    line: S::LineLegion,
    added: games::day(2026, 12, 31),
};

/// Pages listed after the games, each with a card of its own.
pub const EXTRA: [PageCard; 2] = [OPS, LEGION];

pub const PREVIEW_HEIGHT: f32 = 360.0;

/// A title too wide for its card breaks after its colon.
pub fn title_lines(title: &str, wide: bool) -> impl Iterator<Item = &str> {
    let (head, tail) = match title.find(": ") {
        Some(i) if wide => (&title[..=i], Some(&title[i + 2..])),
        _ => (title, None),
    };
    std::iter::once(head).chain(tail)
}

pub fn in_place_of(game: &str) -> Option<&'static PageCard> {
    (game == "lantern_quays").then_some(&STREET)
}

/// A board seen from a corner, its houses and two dice, `w` wide and
/// `PREVIEW_HEIGHT` tall.
pub fn preview(w: f32, t: f32) {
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

/// The same board at night with four helmeted figures, one per team colour.
pub fn preview_ops(w: f32, t: f32) {
    let teams = [hex(0x1f9496), hex(0xab3a2b), hex(0xd5762c), hex(0x9aaa3e)];
    art::vgrad(0.0, 0.0, w, PREVIEW_HEIGHT, hex(0x141a2e), hex(0x4a3a52));
    for n in 0..24 {
        let at = vec2(art::hash(n * 3) * w, art::hash(n * 3 + 1) * 120.0);
        art::disc(at, 1.6, Color::new(1.0, 1.0, 1.0, 0.45 + 0.3 * (t * 1.7 + n as f32).sin()));
    }
    let half = board(w, teams);
    for (i, (u, v)) in [(-0.82, -0.5), (0.3, -0.82), (0.82, 0.3), (-0.3, 0.82)].into_iter().enumerate() {
        let foot = on_board(w, u, v);
        let bob = (t * 2.0 + i as f32 * 1.6).sin() * 3.0;
        trooper(foot, half / 230.0 * 1.25, bob, teams[i]);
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

fn trooper(foot: (f32, f32), scale: f32, bob: f32, colour: Color) {
    let f = art::Frame::new(vec2(foot.0, foot.1), 0.0, scale);
    let ink = hex(0x07060c);
    let dark = art::tint(colour, -0.35);
    for x in [-14.0, 3.0] {
        f.rrect(x - 2.0, -26.0, 15.0, 30.0, 6.0, ink);
        f.rrect(x, -24.0, 11.0, 26.0, 5.0, dark);
    }
    f.rrect(-23.0, -66.0 + bob, 46.0, 46.0, 14.0, ink);
    f.rrect(-20.0, -63.0 + bob, 40.0, 40.0, 12.0, colour);
    f.rrect(-13.0, -50.0 + bob, 26.0, 18.0, 5.0, dark);
    f.disc(0.0, -78.0 + bob, 19.0, ink);
    f.disc(0.0, -78.0 + bob, 16.0, colour);
    f.rrect(-12.0, -81.0 + bob, 24.0, 10.0, 4.0, ink);
    f.disc(-5.0, -76.0 + bob, 3.4, hex(0x9fe8ff));
    f.disc(5.0, -76.0 + bob, 3.4, hex(0x9fe8ff));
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::common::tests::font_width;
    use crate::games::all;
    use crate::i18n::{self, tr, Lang};
    use crate::lobby::card_room;
    use crate::theme::ty;

    #[test]
    fn the_page_takes_the_place_of_one_listed_game_and_opens_its_own_folder() {
        let taken: Vec<_> = all().iter().filter_map(|g| in_place_of(g.id()).map(|p| (g.id(), p.id))).collect();
        assert_eq!(taken, [("lantern_quays", "pho_nghe")]);
        assert_eq!(STREET.path, format!("{}/", STREET.id));
        assert!(in_place_of("hook_miner").is_none());
    }

    #[test]
    fn an_extra_page_opens_its_own_folder_and_takes_no_game_away() {
        for page in &EXTRA {
            assert_eq!(page.path, format!("{}/", page.id));
            assert!(all().iter().all(|g| g.id() != page.id));
        }
    }

    #[test]
    fn an_extra_title_fits_in_two_lines_on_the_narrowest_card() {
        for (w, h) in [(320.0, 568.0), (360.0, 740.0), (390.0, 844.0), (768.0, 1024.0), (844.0, 390.0), (1100.0, 700.0)] {
            let room = card_room(w, h);
            for page in &EXTRA {
                for line in title_lines(page.title, font_width(page.title, ty::BODY) > room) {
                    assert!(font_width(line, ty::BODY) <= room, "{w}x{h}: {line} cut in {room}");
                }
            }
        }
    }

    #[test]
    fn the_title_is_never_cut_on_the_narrowest_card() {
        for (w, h) in [(320.0, 568.0), (360.0, 740.0), (390.0, 844.0), (768.0, 1024.0), (844.0, 390.0), (1100.0, 700.0)] {
            let room = card_room(w, h);
            assert!(font_width(STREET.title, ty::BODY) <= room, "{w}x{h}: cut in {room}");
        }
    }

    #[test]
    fn the_line_is_written_in_both_languages() {
        for page in EXTRA.iter().chain([&STREET]) {
            let lines = [Lang::En, Lang::Vi].map(|lang| {
                i18n::set_lang(lang);
                tr(page.line)
            });
            i18n::set_lang(Lang::En);
            assert!(lines.iter().all(|l| !l.is_empty()) && lines[0] != lines[1]);
        }
    }
}
