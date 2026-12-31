use crate::art::{self, hex, WORLD};
use crate::games;
use crate::i18n::S;
use macroquad::prelude::*;

pub struct PageCard {
    pub id: &'static str,
    pub title: &'static str,
    pub path: &'static str,
    pub line: Option<S>,
    pub added: u32,
    look: Look,
}

struct Look {
    sky: [u32; 2],
    cloud: f32,
    ground: [u32; 3],
    seats: [u32; 4],
    wall: Option<u32>,
    lamp: u32,
}

const STREET: PageCard = PageCard {
    id: "pho_nghe",
    title: "Phố Nghề",
    path: "pho_nghe/",
    line: Some(S::LineStreet),
    added: games::day(2026, 12, 29),
    look: Look {
        sky: [0x9fd6ec, 0xe9f3d2],
        cloud: 0.75,
        ground: [0x5b4636, 0x9fcf7c, 0xefe3c6],
        seats: [0xe7a04b, 0x3f97d6, 0x4fa35a, 0xd64f86],
        wall: None,
        lamp: 0xffd23a,
    },
};

const RIM: PageCard = PageCard {
    id: "vanh_dem",
    title: "Vành Đêm",
    path: "vanh_dem/",
    line: None,
    added: games::day(2026, 12, 31),
    look: Look {
        sky: [0x07080d, 0x2b3a5c],
        cloud: 0.05,
        ground: [0x14161d, 0x4a332c, 0x333a49],
        seats: [0xe8a326, 0x35a7cf, 0x7fae3c, 0xd0446a],
        wall: Some(0x59637a),
        lamp: 0xffd98a,
    },
};

/// Pages with a card of their own, after the listed games.
pub const MORE: [&PageCard; 1] = [&RIM];

pub const PREVIEW_HEIGHT: f32 = 360.0;

pub fn in_place_of(game: &str) -> Option<&'static PageCard> {
    (game == "lantern_quays").then_some(&STREET)
}

/// The page's board seen from a corner, its buildings and two dice, `w` wide
/// and `PREVIEW_HEIGHT` tall.
pub fn preview(page: &PageCard, w: f32, t: f32) {
    let look = &page.look;
    art::vgrad(0.0, 0.0, w, PREVIEW_HEIGHT, hex(look.sky[0]), hex(look.sky[1]));
    for n in 0..5 {
        let x = (art::hash(n * 3) * w + t * (4.0 + n as f32)) % (w + 120.0) - 60.0;
        let y = 30.0 + art::hash(n * 3 + 1) * 80.0;
        for (dx, dy, r) in [(-22.0, 4.0, 13.0), (0.0, 0.0, 18.0), (22.0, 5.0, 12.0)] {
            art::disc(vec2(x + dx, y + dy), r, Color::new(1.0, 1.0, 1.0, look.cloud));
        }
    }
    let c = vec2(w / 2.0, 232.0);
    let half = (w * 0.44).min(230.0);
    let at = |u: f32, v: f32| (c.x + (u - v) * half / 2.0, c.y + (u + v) * half / 4.0);
    art::glow(c, half * 1.3, Color::new(1.0, 0.95, 0.75, 0.35));
    WORLD.quad(at(-1.08, -1.08), at(1.08, -1.08), at(1.08, 1.08), at(-1.08, 1.08), hex(look.ground[0]));
    WORLD.quad(at(-0.62, -0.62), at(0.62, -0.62), at(0.62, 0.62), at(-0.62, 0.62), hex(look.ground[1]));
    const TILES: usize = 6;
    let colours = look.seats.map(hex);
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
            WORLD.quad(spot(a, 0.0), spot(b, 0.0), spot(b, 0.3), spot(a, 0.3), hex(look.ground[2]));
            WORLD.quad(spot(a, 0.21), spot(b, 0.21), spot(b, 0.3), spot(a, 0.3), colours[side]);
        }
    }
    for (u, v, tall, colour) in [(-0.82, -0.5, 58.0, 0), (0.15, -0.82, 40.0, 1), (0.82, 0.2, 72.0, 2), (-0.5, 0.82, 48.0, 3)] {
        tower(at(u, v), half / 230.0, tall, colours[colour], look);
    }
    die(vec2(c.x - 30.0, 122.0 + (t * 2.2).sin() * 7.0), -0.25 + (t * 1.3).sin() * 0.12, 5);
    die(vec2(c.x + 34.0, 140.0 + (t * 2.2 + 1.9).sin() * 7.0), 0.3 + (t * 1.1).cos() * 0.12, 6);
}

fn tower(foot: (f32, f32), scale: f32, tall: f32, colour: Color, look: &Look) {
    let wall = look.wall.map_or(colour, hex);
    let f = WORLD.sub(foot.0, foot.1, 0.0, scale, scale);
    let h = -tall;
    f.quad((-18.0, h), (0.0, h + 9.0), (0.0, 9.0), (-18.0, 0.0), art::tint(wall, -0.15));
    f.quad((0.0, h + 9.0), (18.0, h), (18.0, 0.0), (0.0, 9.0), art::tint(wall, -0.4));
    f.quad((-18.0, h), (0.0, h - 9.0), (18.0, h), (0.0, h + 9.0), art::tint(colour, 0.3));
    for k in 0..(tall as usize / 18) {
        let y = h + 14.0 + k as f32 * 16.0;
        f.quad((-12.0, y), (-6.0, y + 3.0), (-6.0, y + 10.0), (-12.0, y + 7.0), hex(look.lamp));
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
        for page in [&STREET, &RIM] {
            assert_eq!(page.path, format!("{}/", page.id));
        }
        assert!(MORE.iter().all(|p| all().iter().all(|g| g.id() != p.id)) && MORE.iter().all(|p| p.id != STREET.id));
        assert!(in_place_of("hook_miner").is_none());
    }

    #[test]
    fn the_title_is_never_cut_on_the_narrowest_card() {
        for (w, h) in [(320.0, 568.0), (360.0, 740.0), (390.0, 844.0), (768.0, 1024.0), (844.0, 390.0), (1100.0, 700.0)] {
            let room = card_room(w, h);
            for page in [&STREET, &RIM] {
                assert!(font_width(page.title, ty::BODY) <= room, "{w}x{h}: {} cut in {room}", page.id);
            }
        }
    }

    #[test]
    fn the_line_is_written_in_both_languages() {
        let lines = [Lang::En, Lang::Vi].map(|lang| {
            i18n::set_lang(lang);
            STREET.line.map_or("", tr)
        });
        i18n::set_lang(Lang::En);
        assert!(lines.iter().all(|l| !l.is_empty()) && lines[0] != lines[1]);
    }
}
