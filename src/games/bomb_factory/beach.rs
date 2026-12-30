use super::*;
use crate::pics::Pics;

const ROCK_PIC: usize = 4;
const BLOCKS: [usize; 4] = [5, 6, 7, 8];
const BALLOON: usize = 9;
const SPLASH: usize = 10;
const SAND_TILE: usize = 14;
const PETS: [f32; SEATS] = [56.0, 54.0, 51.0, 47.0];
const SKY: Color = art::hex(0xc8f1fb);
const WATER_TOP: Color = art::hex(0xbff1ff);
pub(super) const WATER: Color = art::hex(0x45c2ff);
const WATER_DEEP: Color = art::hex(0x1e97f2);
const WATER_LOW: Color = art::hex(0x6fd6ff);
pub(super) const SHALLOW: Color = art::hex(0x1a9aa6);
pub(super) const SHORE: Color = art::hex(0x14609a);
pub(super) const SAND: Color = art::hex(0xf3d9a4);
pub(super) const ROCK: Color = art::hex(0x7d8594);
pub(super) const WOOD: Color = art::hex(0xb8743c);

pub(super) const NAMES: [S; SEATS] = [S::BombCrab, S::BombWhale, S::BombTurtle, S::BombDuck];
pub(super) const HUES: [Color; SEATS] = [art::hex(0xff6b5b), art::hex(0x4fb3ff), art::hex(0x7fd36b), art::hex(0xffd84a)];
pub(super) const ON_SAND: [Color; SEATS] = [art::hex(0xc62f2a), art::hex(0x1f68c9), art::hex(0x2f7d35), art::hex(0x966300)];
pub(super) const CHECKER: Color = Color::new(0.84, 0.63, 0.29, 0.16);

thread_local! {
    static PICS: Pics<15> = const {
        Pics::new([
            "images/bomb_factory/pet-crab.webp",
            "images/bomb_factory/pet-whale.webp",
            "images/bomb_factory/pet-turtle.webp",
            "images/bomb_factory/pet-duck.webp",
            "images/bomb_factory/block-rock.webp",
            "images/bomb_factory/block-crate.webp",
            "images/bomb_factory/block-barrel.webp",
            "images/bomb_factory/block-shell.webp",
            "images/bomb_factory/block-palm.webp",
            "images/bomb_factory/bomb-balloon.webp",
            "images/bomb_factory/splash.webp",
            "images/bomb_factory/item-extra.webp",
            "images/bomb_factory/item-range.webp",
            "images/bomb_factory/item-speed.webp",
            "images/bomb_factory/tile-sand.webp",
        ])
    };
}

pub(super) fn poll() {
    PICS.with(Pics::poll);
}

fn pic(i: usize) -> Option<Texture2D> {
    PICS.with(|p| p.get(i))
}

fn stand(tex: &Texture2D, foot: Vec2, w: f32, flip: bool, c: Color) {
    let h = w * tex.height() / tex.width().max(1.0);
    draw_texture_ex(tex, foot.x - w / 2.0, foot.y - h, c, DrawTextureParams { dest_size: Some(vec2(w, h)), flip_x: flip, ..Default::default() });
}

fn fit(tex: &Texture2D, c: Vec2, side: f32, color: Color) {
    let k = side / tex.width().max(tex.height()).max(1.0);
    let (w, h) = (tex.width() * k, tex.height() * k);
    draw_texture_ex(tex, c.x - w / 2.0, c.y - h / 2.0, color, DrawTextureParams { dest_size: Some(vec2(w, h)), ..Default::default() });
}

pub(super) fn sand(r: Rect) -> bool {
    let Some(tex) = pic(SAND_TILE) else { return false };
    let (tw, th) = (tex.width(), tex.height());
    let k = (tw / r.w).min(th / r.h);
    let source = Rect::new((tw - r.w * k) / 2.0, (th - r.h * k) / 2.0, r.w * k, r.h * k);
    draw_texture_ex(&tex, r.x, r.y, WHITE, DrawTextureParams { dest_size: Some(r.size()), source: Some(source), ..Default::default() });
    true
}

pub(super) fn cell(at: Cell, closing: bool) {
    let r = Rect::new(at.0 as f32 * CELL, at.1 as f32 * CELL, CELL, CELL);
    if (at.0 + at.1) % 2 == 1 {
        art::rect(r.x, r.y, r.w, r.h, CHECKER);
    }
    if closing {
        art::rect(r.x, r.y, r.w, r.h, alpha(SHALLOW, 0.45));
    }
}

pub(super) fn block(c: Vec2, tile: Tile, look: u8, variant: f32, k: f32) -> bool {
    let crates = [(BLOCKS[0], 62.0, 0.0), (BLOCKS[1], 52.0, 0.0), (BLOCKS[2], 56.0, 0.0), (BLOCKS[3], 64.0, 5.0)];
    let (i, w, drop) = match tile {
        Tile::Pillar => (ROCK_PIC, 62.0, 0.0),
        Tile::Crate => match (look, (variant * 20.0) as u32) {
            (b'c', _) | (b'+', 0..=7) => crates[0],
            (b'b', _) | (b'+', 8..=12) => crates[1],
            (b's', _) | (b'+', 13..=16) => crates[2],
            _ => crates[3],
        },
        Tile::Stock => (11, 41.0, -9.0),
        Tile::Range => (12, 40.0, -9.0),
        Tile::Speed => (13, 41.0, -9.0),
        _ => return false,
    };
    let Some(tex) = pic(i) else { return false };
    stand(&tex, c + vec2(0.0, (26.0 + drop) * k), w * k, false, WHITE);
    true
}

pub(super) fn balloon(c: Vec2, ring: Color, left: f32, blink: bool, t: f32, k: f32, a: f32) -> bool {
    let Some(tex) = pic(BALLOON) else { return false };
    let urgent = 1.0 - left;
    let swell = 1.0 + 0.12 * urgent + 0.04 * (t * (5.0 + 10.0 * urgent)).sin();
    let foot = c + vec2(0.0, 22.0 * k);
    let shadow = art::Frame::at(foot);
    shadow.ellipse(0.0, 0.0, 19.0 * k, 6.5 * k, alpha(DARK, 0.55 * a));
    shadow.ellipse(0.0, 0.0, 16.0 * k, 4.5 * k, alpha(ring, a));
    let flash = left < 1.0 / 3.0 && !blink;
    stand(&tex, foot, 47.0 * k * swell, false, alpha(if flash { Color::new(1.0, 0.78, 0.74, 1.0) } else { WHITE }, a));
    true
}

pub(super) fn water(c: Vec2, left: f32, sides: [bool; 4], tick: u32) {
    let [l, r, u, d] = sides;
    let w = CELL * (0.3 + 0.32 * left);
    let across = l || r || !(u || d);
    let along = u || d || !(l || r);
    for (on, turn, a, b) in [(across, 0.0, l, r), (along, std::f32::consts::FRAC_PI_2, u, d)] {
        if !on {
            continue;
        }
        let f = Frame::new(c, turn, 1.0);
        let (x0, x1) = (if a { -CELL / 2.0 } else { 0.0 }, if b { CELL / 2.0 } else { 0.0 });
        f.rect(x0, -w / 2.0 - 2.0, x1 - x0, w + 4.0, alpha(WHITE, 0.75));
        f.rrect_v(x0, -w / 2.0, x1 - x0, w / 2.0, 0.0, WATER_TOP, WATER);
        f.rrect_v(x0, 0.0, x1 - x0, w / 2.0, 0.0, WATER_DEEP, WATER_LOW);
        f.rect(x0, -w / 10.0, x1 - x0, w / 5.0, alpha(WHITE, 0.8));
        if !a || !b {
            f.disc(0.0, 0.0, w / 2.0 + 2.0, alpha(WHITE, 0.75));
            f.disc_grad(0.0, 0.0, w / 2.0, WATER, WATER_DEEP);
            f.disc(0.0, -w / 8.0, w / 6.0, alpha(WHITE, 0.8));
        }
        if !b {
            let spin = hash2(c.x as u32, c.y as u32 ^ (tick / 6));
            f.disc(w / 2.0 + 6.0, (spin - 0.5) * w, 3.5, WATER_LOW);
        }
    }
    if (l || r) && (u || d) || !(l || r || u || d) {
        if let Some(tex) = pic(SPLASH) {
            fit(&tex, c, CELL * (1.2 + 0.4 * left), alpha(WHITE, (0.4 + left).min(1.0)));
        }
    }
}

pub(super) fn sea(c: Vec2, shore: [bool; 4], t: f32) {
    use std::f32::consts::{FRAC_PI_2, PI};
    let (f, h) = (Frame::at(c), CELL / 2.0);
    f.rect(-h, -h, CELL, CELL, SHALLOW);
    let phase = hash2(c.x as u32, c.y as u32) * 2.0 * PI;
    for (y, lag) in [(-10.0, 0.0), (14.0, 2.1)] {
        let x = 12.0 * (t * 0.9 + phase + lag).sin();
        for dx in [-6.0, 6.0] {
            f.arc(x + dx, y, 6.0, 2.5, 1.15 * PI, 1.85 * PI, alpha(WHITE, 0.7));
        }
    }
    let [l, r, u, d] = shore;
    for (on, turn) in [(l, PI), (r, 0.0), (u, -FRAC_PI_2), (d, FRAC_PI_2)] {
        if on {
            let g = Frame::new(c, turn, 1.0);
            g.rect(h - 6.0, -h, 4.0, CELL, alpha(WHITE, 0.9));
            for i in 0..3 {
                g.disc(h - 6.0, -h + 10.0 + 20.0 * i as f32, 4.0, alpha(WHITE, 0.9));
            }
            g.rect(h - 2.0, -h, 2.0, CELL, SHORE);
        }
    }
}

pub(super) fn animal(at: Vec2, animal: u8, ring: Color, gone: f32, flip: bool, walking: bool, t: f32, k: f32) -> bool {
    let Some(tex) = pic(usize::from(animal) % SEATS) else { return false };
    let shown = 1.0 - gone;
    let foot = at + vec2(0.0, (26.0 - 24.0 * gone) * k);
    let hop = if walking && gone == 0.0 { (t * 12.0).sin().abs() * 4.0 * k } else { 0.0 };
    let under = art::Frame::at(foot - vec2(0.0, 3.0 * k));
    under.ellipse(0.0, 0.0, 22.0 * k * shown, 8.0 * k * shown, alpha(DARK, 0.55 * shown));
    under.ellipse(0.0, 0.0, 19.0 * k * shown, 6.0 * k * shown, alpha(ring, shown));
    stand(&tex, foot - vec2(0.0, hop), PETS[usize::from(animal) % SEATS] * k * shown, flip, Color::new(1.0, 1.0, 1.0, shown));
    true
}

pub(crate) fn avatar(c: Vec2, r: f32, animal: u8, seat: u8, dim: bool) -> bool {
    let Some(tex) = pic(usize::from(animal) % SEATS) else { return false };
    art::disc(c, r + 2.5, hue(seat));
    art::disc(c, r, SKY);
    fit(&tex, c, r * 1.6, WHITE);
    if dim {
        art::disc(c, r + 3.0, alpha(PAL.s1, 0.7));
    }
    true
}
