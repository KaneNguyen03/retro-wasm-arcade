use crate::art::{self, hex, WORLD};
use crate::games;
use crate::i18n::S;
use macroquad::prelude::*;

pub struct PageCard {
    pub id: &'static str,
    pub title: S,
    pub path: &'static str,
    pub line: S,
    pub added: u32,
}

/// The property board game: a page that offers its modes, each a page of its own.
const BOARD: PageCard = PageCard {
    id: "board",
    title: S::TitleBoard,
    path: "board/",
    line: S::LineBoard,
    added: games::day(2026, 12, 31),
};

pub const PREVIEW_HEIGHT: f32 = 360.0;

pub fn in_place_of(game: &str) -> Option<&'static PageCard> {
    (game == "lantern_quays").then_some(&BOARD)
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
        assert_eq!(taken, [("lantern_quays", "board")]);
        assert_eq!(BOARD.path, format!("{}/", BOARD.id));
        assert!(in_place_of("hook_miner").is_none());
    }

    #[test]
    fn the_title_and_line_are_in_both_languages_and_the_title_is_never_cut() {
        for lang in [Lang::En, Lang::Vi] {
            i18n::set_lang(lang);
            for (w, h) in [(320.0, 568.0), (360.0, 740.0), (390.0, 844.0), (768.0, 1024.0), (844.0, 390.0), (1100.0, 700.0)] {
                let room = card_room(w, h);
                assert!(font_width(tr(BOARD.title), ty::BODY) <= room, "{w}x{h}: cut in {room}");
            }
        }
        for s in [BOARD.title, BOARD.line] {
            let both = [Lang::En, Lang::Vi].map(|lang| {
                i18n::set_lang(lang);
                tr(s)
            });
            assert!(both.iter().all(|l| !l.is_empty()) && both[0] != both[1]);
        }
        i18n::set_lang(Lang::En);
    }
}
