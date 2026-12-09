//! Link Tiles: clear an 8x12 board by picking two matching glyphs that can be
//! joined by a path of at most three straight segments through empty cells.
//!
//! The board is stored with a one-cell empty ring around it, so paths may
//! leave the board and run along its outside.
//!
//! Theme: a night garden. Sixteen hand-drawn creatures and objects sit on
//! paper tiles; fireflies drift over the quilted cloth behind them.

use super::{ArcadeGame, Input, Stat, Status, TouchControls};
use crate::i18n::{fill, tr, S};
use crate::art::{self, ease_back, hash, hash2, hex, mix, smooth, tint, Frame};
use crate::common::*;
use crate::sound::{self, Sfx};
use macroquad::prelude::*;
use std::f32::consts::{PI, TAU};

pub const ROWS: usize = 8;
pub const COLS: usize = 12;
const SYMBOLS: u8 = 16;
const CELL: f32 = 52.0;
const TIME_LIMIT: f32 = 300.0;
const LASER_TIME: f32 = 0.45;

/// (row, column) in padded coordinates: the board occupies rows `1..=ROWS`
/// and columns `1..=COLS`; row/column 0 and the last ones are the outer ring.
pub type Cell = (usize, usize);
/// Padded grid; 0 is an empty cell, any other value is a symbol.
pub type Grid = Vec<Vec<u8>>;

const DIRS: [(i32, i32); 4] = [(-1, 0), (1, 0), (0, -1), (0, 1)];
const MAX_TURNS: usize = 2;

/// Finds a path from `from` to `to` that passes only through empty cells and
/// turns at most twice, by breadth-first search over (cell, direction, turns).
/// Returns every cell on the path, both ends included. The symbols on the two
/// end cells are not compared; see [`can_link`].
pub fn find_path(grid: &[Vec<u8>], from: Cell, to: Cell) -> Option<Vec<Cell>> {
    if from == to {
        return None;
    }
    let (rows, cols) = (grid.len(), grid[0].len());
    let key = |cell: Cell, dir: usize, turns: usize| {
        ((cell.0 * cols + cell.1) * DIRS.len() + dir) * (MAX_TURNS + 1) + turns
    };
    let mut seen = vec![false; rows * cols * DIRS.len() * (MAX_TURNS + 1)];
    // Each node: cell, direction of travel, turns used, index of its parent.
    let mut nodes: Vec<(Cell, usize, usize, usize)> = Vec::new();
    for dir in 0..DIRS.len() {
        seen[key(from, dir, 0)] = true;
        nodes.push((from, dir, 0, usize::MAX));
    }

    let mut head = 0;
    while head < nodes.len() {
        let (cell, dir, turns, _) = nodes[head];

        // Keep going straight.
        let (nr, nc) = (cell.0 as i32 + DIRS[dir].0, cell.1 as i32 + DIRS[dir].1);
        if nr >= 0 && nc >= 0 && (nr as usize) < rows && (nc as usize) < cols {
            let next = (nr as usize, nc as usize);
            if next == to {
                let mut path = vec![to];
                let mut at = head;
                while at != usize::MAX {
                    if path.last() != Some(&nodes[at].0) {
                        path.push(nodes[at].0);
                    }
                    at = nodes[at].3;
                }
                path.reverse();
                return Some(path);
            }
            if grid[next.0][next.1] == 0 && !seen[key(next, dir, turns)] {
                seen[key(next, dir, turns)] = true;
                nodes.push((next, dir, turns, head));
            }
        }

        // Turn on the spot (never back the way we came).
        if turns < MAX_TURNS {
            for turned in 0..DIRS.len() {
                let reverse = DIRS[turned].0 == -DIRS[dir].0 && DIRS[turned].1 == -DIRS[dir].1;
                if turned != dir && !reverse && !seen[key(cell, turned, turns + 1)] {
                    seen[key(cell, turned, turns + 1)] = true;
                    nodes.push((cell, turned, turns + 1, head));
                }
            }
        }
        head += 1;
    }
    None
}

/// The path joining two tiles, if they carry the same symbol and can be linked.
pub fn can_link(grid: &[Vec<u8>], a: Cell, b: Cell) -> Option<Vec<Cell>> {
    let (sa, sb) = (grid[a.0][a.1], grid[b.0][b.1]);
    if sa == 0 || sa != sb {
        return None;
    }
    find_path(grid, a, b)
}

fn tiles(grid: &[Vec<u8>]) -> Vec<Cell> {
    let mut out = Vec::new();
    for (r, row) in grid.iter().enumerate() {
        for (c, &sym) in row.iter().enumerate() {
            if sym != 0 {
                out.push((r, c));
            }
        }
    }
    out
}

/// True when at least one pair of tiles can be linked.
pub fn has_move(grid: &[Vec<u8>]) -> bool {
    let cells = tiles(grid);
    cells
        .iter()
        .enumerate()
        .any(|(i, &a)| cells[i + 1..].iter().any(|&b| can_link(grid, a, b).is_some()))
}

/// Rearranges the remaining tiles so that a move exists. Tiles keep their
/// positions where possible; only the symbols are permuted.
pub fn reshuffle(grid: &mut Grid) {
    let cells = tiles(grid);
    if cells.len() < 2 {
        return;
    }
    let mut symbols: Vec<u8> = cells.iter().map(|&(r, c)| grid[r][c]).collect();
    for _ in 0..100 {
        shuffle(&mut symbols);
        for (&(r, c), &sym) in cells.iter().zip(&symbols) {
            grid[r][c] = sym;
        }
        if has_move(grid) {
            return;
        }
    }

    // Random permutations kept failing: build a move by hand. Find two tile
    // positions that can be joined and give them the same symbol.
    for (i, &a) in cells.iter().enumerate() {
        for &b in &cells[i + 1..] {
            if find_path(grid, a, b).is_none() {
                continue;
            }
            let wanted = grid[a.0][a.1];
            if let Some(&(r, c)) = cells
                .iter()
                .find(|&&d| d != a && d != b && grid[d.0][d.1] == wanted)
            {
                grid[r][c] = grid[b.0][b.1];
                grid[b.0][b.1] = wanted;
            }
            if has_move(grid) {
                return;
            }
        }
    }

    // No two positions can be joined at all: pack the tiles into a block,
    // sorted so that equal symbols sit side by side.
    for &(r, c) in &cells {
        grid[r][c] = 0;
    }
    let inner_cols = grid[0].len() - 2;
    let sorted = (0..=u8::MAX).flat_map(|s| symbols.iter().copied().filter(move |&x| x == s));
    for (i, sym) in sorted.enumerate() {
        grid[1 + i / inner_cols][1 + i % inner_cols] = sym;
    }
}

fn empty_grid() -> Grid {
    vec![vec![0; COLS + 2]; ROWS + 2]
}

/// A full, playable board: every symbol appears an even number of times.
fn deal() -> Grid {
    let per_symbol = ROWS * COLS / SYMBOLS as usize;
    let mut symbols: Vec<u8> = (1..=SYMBOLS)
        .flat_map(|s| std::iter::repeat(s).take(per_symbol))
        .collect();
    shuffle(&mut symbols);
    let mut grid = empty_grid();
    for (i, sym) in symbols.into_iter().enumerate() {
        grid[1 + i / COLS][1 + i % COLS] = sym;
    }
    if !has_move(&grid) {
        reshuffle(&mut grid);
    }
    grid
}

/// A cleared pair, shown for a moment with the laser that joined it.
struct Laser {
    path: Vec<Cell>,
    symbol: u8,
    age: f32,
}

pub struct LinkTiles {
    grid: Grid,
    selected: Option<Cell>,
    lasers: Vec<Laser>,
    pairs_left: u32,
    time_left: f32,
    combo: u32,
    combo_timer: f32,
    notice: f32,
    miss: f32,
    score: u32,
    status: Status,
    portrait: bool,
    // Presentation only.
    veiled: bool,
    clock: f32,
    /// Seconds since the board was dealt; tiles pop in one after another.
    dealt: f32,
    hover: Option<Cell>,
    ended: f32,
    fx: Fx,
}

// ---------------------------------------------------------------------------
// Tile art
// ---------------------------------------------------------------------------

const BG_TOP: Color = hex(0x1b1a47);
const BG_LOW: Color = hex(0x33173f);
const TRAY: Color = hex(0x140f2c);
const FACE_TOP: Color = hex(0xfff8e6);
const FACE_LOW: Color = hex(0xecdfc0);
const INK: Color = hex(0x1d1530);
const CREAM: Color = hex(0xf6e7c8);

/// The signature colour of each symbol: tile rim, laser and sparks.
const SYMBOL_COLORS: [Color; SYMBOLS as usize] = [
    hex(0xe8483f), // mushroom
    hex(0x1fb5a8), // fish
    hex(0xf2b21c), // moon
    hex(0x3fae5a), // cactus
    hex(0x9a5be0), // octopus
    hex(0x3d8bff), // raindrop
    hex(0xff6fa8), // flower
    hex(0x8fa6d8), // storm cloud
    hex(0x2f4a8a), // anchor
    hex(0xb5713a), // acorn
    hex(0x7fcc35), // frog
    hex(0x29c4ee), // crystal
    hex(0xff8a1f), // sun
    hex(0xe34fd0), // potion
    hex(0xd9a400), // bee
    hex(0x4a4266), // cat
];

fn symbol_color(symbol: u8) -> Color {
    SYMBOL_COLORS[(symbol as usize + SYMBOLS as usize - 1) % SYMBOLS as usize]
}

/// An ellipse with an ink outline.
fn inked(f: &Frame, x: f32, y: f32, rx: f32, ry: f32, c: Color) {
    f.ellipse(x, y, rx + 1.6, ry + 1.6, INK);
    f.ellipse(x, y, rx, ry, c);
}

fn eyes(f: &Frame, x: f32, y: f32, r: f32) {
    f.disc(-x, y, r, INK);
    f.disc(x, y, r, INK);
}

fn smile(f: &Frame, x: f32, y: f32, r: f32) {
    f.arc(x, y, r, 1.4, 0.5, PI - 0.5, INK);
}

/// Draws symbol `1..=16` centred on the frame, within about 17 units.
fn draw_symbol(symbol: u8, f: &Frame, t: f32) {
    let c = symbol_color(symbol);
    match (symbol as usize + SYMBOLS as usize - 1) % SYMBOLS as usize {
        // Mushroom: a spotted red dome on a cream stalk.
        0 => {
            f.rrect(-7.0, -2.0, 14.0, 18.0, 5.0, INK);
            f.rrect(-5.4, -2.0, 10.8, 16.4, 4.0, CREAM);
            f.half(0.0, 0.0, 16.6, 14.6, true, INK);
            f.rect(-16.6, -0.5, 33.2, 2.6, INK);
            f.half(0.0, 0.0, 15.0, 13.0, true, c);
            f.ellipse(0.0, 0.2, 15.0, 2.2, shade(c, 0.7));
            f.disc(-7.5, -6.5, 3.0, CREAM);
            f.disc(3.5, -9.0, 2.4, CREAM);
            f.disc(9.0, -4.0, 1.9, CREAM);
            eyes(f, 2.4, 6.0, 1.2);
            smile(f, 0.0, 7.5, 2.4);
        }
        // Fish: a teal body with a fan tail.
        1 => {
            f.tri((-18.0, -10.0), (-18.0, 10.0), (-5.0, 0.0), INK);
            f.tri((-16.0, -7.0), (-16.0, 7.0), (-7.0, 0.0), shade(c, 0.75));
            f.tri((-2.0, -8.0), (5.0, -14.0), (7.0, -7.0), INK);
            f.tri((-0.5, -8.0), (4.4, -12.0), (5.5, -7.5), shade(c, 0.75));
            inked(f, 2.5, 0.0, 12.0, 8.5, c);
            f.ellipse(2.5, 3.6, 9.0, 4.2, tint(c, 0.45));
            f.arc(5.0, 0.0, 6.0, 1.3, 2.2, 4.1, shade(c, 0.6));
            f.disc(9.0, -2.0, 3.2, pal::WHITE);
            f.disc(9.8, -2.0, 1.6, INK);
            f.disc(-2.0, -3.0, 1.2, tint(c, 0.6));
            f.disc(1.5, -4.5, 1.0, tint(c, 0.6));
        }
        // Moon: a golden crescent with a sleepy eye and a star.
        2 => {
            let m = f.sub(-1.0, 1.0, -0.45, 1.0, 1.0);
            crescent(&m, 15.6, 9.9, INK);
            crescent(&m, 14.0, 11.5, c);
            m.arc(-8.5, -2.0, 2.4, 1.4, 0.3, PI - 0.3, INK);
            f.star(9.5, -8.5, 5.0, 2.0, 5, t * 0.6, tint(c, 0.35));
        }
        // Cactus: two arms, a flower, a terracotta pot.
        3 => {
            let pot = hex(0xc9683d);
            for (w, col) in [(3.2, INK), (0.0, c)] {
                f.capsule(0.0, -10.0, 0.0, 6.0, 11.0 + w, col);
                f.capsule(-9.5, -1.0, -9.5, -6.0, 5.0 + w, col);
                f.capsule(-9.5, -1.0, -3.0, -1.0, 5.0 + w, col);
                f.capsule(9.5, -4.0, 9.5, -9.0, 5.0 + w, col);
                f.capsule(9.5, -4.0, 3.0, -4.0, 5.0 + w, col);
            }
            f.capsule(-2.2, -10.0, -2.2, 3.0, 1.6, tint(c, 0.45));
            f.quad((-9.6, 6.0), (9.6, 6.0), (7.4, 16.6), (-7.4, 16.6), INK);
            f.quad((-7.8, 7.6), (7.8, 7.6), (6.0, 15.0), (-6.0, 15.0), pot);
            f.rrect(-10.5, 4.4, 21.0, 5.0, 2.0, INK);
            f.rect(-9.0, 5.6, 18.0, 2.6, tint(pot, 0.3));
            f.disc(0.0, -15.5, 3.6, INK);
            f.disc(0.0, -15.5, 2.6, hex(0xff8fc0));
            f.disc(0.0, -15.5, 1.0, hex(0xffe066));
        }
        // Octopus: a purple dome on four curling legs.
        4 => {
            for (w, col) in [(3.2, INK), (0.0, shade(c, 0.8))] {
                for (i, x) in [-9.0f32, -3.0, 3.0, 9.0].iter().enumerate() {
                    let sway = (t * 3.0 + i as f32 * 1.4).sin() * 1.6;
                    f.capsule(*x, 2.0, *x + sway, 13.0, 4.6 + w, col);
                }
            }
            inked(f, 0.0, -3.0, 13.5, 11.5, c);
            f.ellipse(-5.5, -9.0, 4.0, 2.4, tint(c, 0.5));
            f.disc(-5.0, -2.0, 3.4, pal::WHITE);
            f.disc(5.0, -2.0, 3.4, pal::WHITE);
            eyes(f, 5.0, -1.4, 1.7);
            f.arc(0.0, 2.6, 2.2, 1.3, 0.3, PI - 0.3, INK);
        }
        // Raindrop: a blue teardrop with a face.
        5 => {
            f.disc(0.0, 5.0, 12.2, INK);
            f.tri((-10.6, -1.0), (10.6, -1.0), (0.0, -18.0), INK);
            f.tri((-8.6, 0.6), (8.6, 0.6), (0.0, -14.6), c);
            f.disc(0.0, 5.0, 10.6, c);
            f.ellipse(-4.6, 1.0, 2.2, 4.2, alpha(pal::WHITE, 0.75));
            f.ellipse(0.0, 9.0, 8.0, 5.0, shade(c, 0.86));
            eyes(f, 3.6, 5.0, 1.4);
            smile(f, 0.0, 6.6, 2.8);
        }
        // Flower: five pink petals round a yellow heart.
        6 => {
            let turn = (t * 0.8).sin() * 0.12;
            for (grow, col) in [(1.6, INK), (0.0, c)] {
                for i in 0..5 {
                    let (s, co) = (turn + i as f32 * TAU / 5.0 - PI / 2.0).sin_cos();
                    f.disc(co * 9.0, s * 9.0, 6.2 + grow, col);
                }
            }
            for i in 0..5 {
                let (s, co) = (turn + i as f32 * TAU / 5.0 - PI / 2.0).sin_cos();
                f.disc(co * 10.5, s * 10.5, 2.4, tint(c, 0.45));
            }
            inked(f, 0.0, 0.0, 5.6, 5.6, hex(0xffd23f));
            eyes(f, 2.0, -0.6, 1.0);
        }
        // Storm cloud: pale and puffy, with a lightning bolt.
        7 => {
            let puffs = [(-8.0, -5.0, 7.0), (2.0, -9.0, 8.6), (10.0, -4.0, 6.4)];
            for (x, y, r) in puffs {
                f.disc(x, y, r + 1.6, INK);
            }
            f.rrect(-17.6, -6.0, 35.2, 11.6, 5.8, INK);
            f.rrect(-16.0, -4.4, 32.0, 8.4, 4.2, c);
            for (x, y, r) in puffs {
                f.disc(x, y, r, hex(0xeef3ff));
            }
            f.rrect(-15.0, -5.4, 30.0, 6.0, 3.0, hex(0xeef3ff));
            let bolt = hex(0xffd23f);
            f.quad((-0.6, 4.0), (6.6, 4.0), (1.0, 12.4), (-5.6, 12.4), INK);
            f.tri((-3.6, 10.0), (5.0, 10.0), (-3.0, 19.6), INK);
            f.quad((1.0, 5.4), (4.4, 5.4), (0.2, 11.2), (-3.2, 11.2), bolt);
            f.tri((-2.0, 11.0), (2.6, 11.0), (-1.8, 16.6), bolt);
        }
        // Anchor: navy, with a ring and two flukes.
        8 => {
            f.ring(0.0, -12.0, 3.6, 2.8, c);
            f.capsule(0.0, -8.0, 0.0, 12.0, 4.0, c);
            f.capsule(-7.0, -4.0, 7.0, -4.0, 3.2, c);
            f.arc(0.0, 2.0, 11.0, 4.0, 0.25, PI - 0.25, c);
            f.tri((-15.5, 0.0), (-7.5, 3.0), (-12.5, 8.6), c);
            f.tri((15.5, 0.0), (7.5, 3.0), (12.5, 8.6), c);
            f.capsule(-1.0, -7.0, -1.0, 9.0, 1.2, tint(c, 0.45));
        }
        // Acorn: a brown nut under a cross-hatched cap.
        9 => {
            let cap = hex(0x6e4424);
            f.tri((-4.2, 12.0), (4.2, 12.0), (0.0, 18.6), INK);
            inked(f, 0.0, 4.0, 9.8, 10.6, c);
            f.tri((-2.6, 12.6), (2.6, 12.6), (0.0, 16.6), c);
            f.ellipse(-3.8, 3.0, 2.0, 5.4, tint(c, 0.4));
            f.half(0.0, -1.0, 14.0, 10.6, true, INK);
            f.rect(-14.0, -1.6, 28.0, 2.6, INK);
            f.half(0.0, -1.4, 12.4, 9.0, true, cap);
            for (x, y) in [(-6.0, -4.0), (0.0, -6.5), (6.0, -4.0), (-3.0, -8.0), (3.0, -8.0)] {
                f.disc(x, y, 1.1, tint(cap, 0.35));
            }
            f.capsule(0.0, -10.0, 2.4, -15.0, 3.0, INK);
        }
        // Frog: wide lime head with two eye bumps.
        10 => {
            f.disc(-7.5, -7.0, 7.4, INK);
            f.disc(7.5, -7.0, 7.4, INK);
            inked(f, 0.0, 3.0, 14.4, 10.4, c);
            f.disc(-7.5, -7.0, 5.8, c);
            f.disc(7.5, -7.0, 5.8, c);
            f.ellipse(0.0, 7.0, 10.0, 4.6, tint(c, 0.4));
            f.disc(-7.5, -7.0, 3.8, pal::WHITE);
            f.disc(7.5, -7.0, 3.8, pal::WHITE);
            let blink = if (t * 0.5 + symbol as f32).fract() > 0.94 { 0.2 } else { 1.0 };
            f.ellipse(-7.5, -6.6, 2.0, 2.0 * blink, INK);
            f.ellipse(7.5, -6.6, 2.0, 2.0 * blink, INK);
            f.arc(0.0, 0.0, 8.0, 1.5, 0.45, PI - 0.45, INK);
            f.disc(-10.5, 4.6, 1.8, alpha(hex(0xff8fa8), 0.8));
            f.disc(10.5, 4.6, 1.8, alpha(hex(0xff8fa8), 0.8));
        }
        // Crystal: three cyan shards on a slab.
        11 => {
            let o = f.sub(0.0, -1.0, 0.0, 1.14, 1.14);
            o.poly(&[(-5.0, 10.0), (-6.0, -6.0), (0.0, -15.0), (6.0, -6.0), (5.0, 10.0)], INK);
            o.poly(&[(-13.0, 10.0), (-12.0, 0.0), (-8.0, -5.0), (-5.0, 2.0), (-5.0, 10.0)], INK);
            o.poly(&[(5.0, 10.0), (5.0, 0.0), (9.0, -7.0), (13.0, -1.0), (12.0, 10.0)], INK);
            f.poly(&[(-13.0, 10.0), (-12.0, 0.0), (-8.0, -5.0), (-5.0, 2.0), (-5.0, 10.0)], shade(c, 0.72));
            f.poly(&[(5.0, 10.0), (5.0, 0.0), (9.0, -7.0), (13.0, -1.0), (12.0, 10.0)], tint(c, 0.35));
            f.poly(&[(-5.0, 10.0), (-6.0, -6.0), (0.0, -15.0), (6.0, -6.0), (5.0, 10.0)], c);
            f.poly(&[(-5.0, 10.0), (-6.0, -6.0), (0.0, -15.0), (0.0, 10.0)], tint(c, 0.5));
            f.rrect(-15.0, 9.0, 30.0, 6.0, 3.0, INK);
            f.rrect(-13.6, 10.2, 27.2, 3.4, 1.7, hex(0x8b8fa6));
            let glint = 0.5 + 0.5 * (t * 2.5 + symbol as f32).sin();
            f.star(-2.5, -8.0, 2.0 + 3.0 * glint, 0.8, 4, 0.0, pal::WHITE);
        }
        // Sun: an orange disc with turning rays.
        12 => {
            f.star(0.0, 0.0, 17.6, 11.6, 9, t * 0.4, INK);
            f.star(0.0, 0.0, 15.6, 10.6, 9, t * 0.4, c);
            inked(f, 0.0, 0.0, 9.4, 9.4, hex(0xffd84a));
            f.disc(-3.0, -3.4, 3.0, alpha(pal::WHITE, 0.4));
            eyes(f, 3.2, -1.0, 1.3);
            smile(f, 0.0, 0.8, 3.4);
        }
        // Potion: a round flask of fizzing magenta.
        13 => {
            let glass = hex(0xdcecf7);
            f.rrect(-5.2, -15.0, 10.4, 14.0, 2.0, INK);
            f.disc(0.0, 5.0, 12.4, INK);
            f.disc(0.0, 5.0, 10.8, glass);
            f.rect(-3.6, -13.4, 7.2, 12.0, glass);
            f.half(0.0, 5.6, 10.0, 10.0, false, c);
            f.ellipse(0.0, 5.6, 10.0, 2.4, tint(c, 0.4));
            for i in 0..3 {
                let rise = (t * 0.7 + i as f32 * 0.37).fract();
                f.disc(-4.0 + i as f32 * 4.0, 13.0 - rise * 8.0, 1.5 * (1.0 - rise) + 0.4, tint(c, 0.65));
            }
            f.arc(0.0, 5.0, 8.4, 1.6, 3.5, 4.5, alpha(pal::WHITE, 0.85));
            f.rrect(-6.2, -18.0, 12.4, 5.6, 2.0, INK);
            f.rect(-4.8, -16.8, 9.6, 3.2, hex(0xb5713a));
        }
        // Bee: a striped body under two beating wings.
        14 => {
            let beat = 1.0 + 0.18 * (t * 22.0 + symbol as f32).sin();
            for s in [-1.0, 1.0] {
                let wing = f.sub(s * 4.5, -6.0, s * 0.35, 1.0, beat);
                wing.ellipse(0.0, -5.0, 6.0, 8.0, INK);
                wing.ellipse(0.0, -5.0, 4.6, 6.6, hex(0xdff3ff));
            }
            f.tri((11.0, 0.0), (11.0, 7.0), (17.6, 3.5), INK);
            inked(f, 0.0, 3.5, 12.4, 9.0, hex(0xffcf33));
            f.ellipse(1.5, 3.5, 2.4, 8.7, INK);
            f.ellipse(7.0, 3.5, 2.0, 6.9, INK);
            f.ellipse(-4.5, -1.0, 4.0, 2.0, alpha(pal::WHITE, 0.45));
            f.disc(-7.6, 2.4, 1.6, INK);
            f.arc(-7.0, 4.4, 2.2, 1.2, 0.4, PI - 0.6, INK);
            f.capsule(-8.0, -4.6, -11.0, -9.0, 1.4, INK);
            f.capsule(-5.0, -5.4, -6.0, -10.4, 1.4, INK);
        }
        // Cat: a charcoal face with bright eyes.
        _ => {
            for s in [-1.0, 1.0] {
                f.tri((s * 14.0, -2.0), (s * 11.6, -17.6), (s * 1.6, -9.0), INK);
                f.tri((s * 12.0, -4.0), (s * 10.6, -14.0), (s * 4.0, -8.6), c);
                f.tri((s * 10.6, -6.0), (s * 9.8, -11.6), (s * 6.0, -8.0), hex(0xff8fa8));
            }
            inked(f, 0.0, 2.0, 13.4, 11.0, c);
            f.ellipse(0.0, 6.6, 7.0, 4.6, tint(c, 0.16));
            let blink = if (t * 0.4 + symbol as f32 * 0.3).fract() > 0.95 { 0.15 } else { 1.0 };
            for s in [-1.0, 1.0] {
                f.ellipse(s * 5.4, 0.0, 3.2, 3.8 * blink, hex(0xd8f25a));
                f.ellipse(s * 5.4, 0.0, 1.0, 3.2 * blink, INK);
                f.capsule(s * 7.0, 6.0, s * 15.0, 4.6, 0.9, CREAM);
                f.capsule(s * 7.0, 7.6, s * 14.6, 9.0, 0.9, CREAM);
            }
            f.tri((-1.8, 4.2), (1.8, 4.2), (0.0, 6.2), hex(0xff8fa8));
        }
    }
}

/// A crescent opening to the right: the part of a disc of radius `outer`
/// left over when a disc of radius `inner`, shifted right, is cut from it.
fn crescent(f: &Frame, outer: f32, inner: f32, c: Color) {
    let shift = 5.0;
    // Where the two circles cross.
    let x = (outer * outer - inner * inner + shift * shift) / (2.0 * shift);
    let y = (outer * outer - x * x).max(0.0).sqrt();
    let (a0, b0) = (y.atan2(x), y.atan2(x - shift));
    let steps = 12;
    let at = |i: usize| {
        let u = i as f32 / steps as f32;
        let (a, b) = (a0 + (TAU - 2.0 * a0) * u, b0 + (TAU - 2.0 * b0) * u);
        ((a.cos() * outer, a.sin() * outer), (shift + b.cos() * inner, b.sin() * inner))
    };
    for i in 0..steps {
        let ((o0, i0), (o1, i1)) = (at(i), at(i + 1));
        f.quad(o0, o1, i1, i0, c);
    }
}

/// How one tile is shown this frame.
#[derive(Clone, Copy)]
struct Look {
    /// Horizontal and vertical scale; 1 at rest.
    sx: f32,
    sy: f32,
    /// 0..1: how strongly the tile is highlighted as selected.
    lit: f32,
    hover: bool,
    tilt: f32,
}

const REST: Look = Look {
    sx: 1.0,
    sy: 1.0,
    lit: 0.0,
    hover: false,
    tilt: 0.0,
};

fn draw_tile(p: Vec2, symbol: u8, look: Look, t: f32) {
    if look.sx <= 0.02 || look.sy <= 0.02 {
        return;
    }
    let c = symbol_color(symbol);
    let half = CELL / 2.0 - 3.0;
    let lift = 2.0 * look.lit + if look.hover { 1.5 } else { 0.0 };
    let f = Frame::stretched(p, look.tilt, look.sx, look.sy);
    if look.lit > 0.0 {
        let pulse = 0.5 + 0.5 * (t * 7.0).sin();
        art::glow(p, 44.0 + 6.0 * pulse, alpha(c, 0.55 * look.lit));
        f.rrect(-half - 4.0 - pulse * 1.5, -half - 4.0 - lift - pulse * 1.5, (half + 4.0 + pulse * 1.5) * 2.0, (half + 4.0 + pulse * 1.5) * 2.0, 12.0, alpha(pal::WHITE, 0.9 * look.lit));
    }
    f.rrect(-half + 1.0, -half + 5.0, half * 2.0, half * 2.0, 9.0, alpha(INK, 0.45));
    f.rrect(-half, -half + 3.0, half * 2.0, half * 2.0, 9.0, mix(shade(c, 0.6), FACE_LOW, 0.35));
    f.rrect(-half, -half - lift, half * 2.0, half * 2.0 - 1.0, 9.0, mix(c, FACE_LOW, 0.45 - 0.45 * look.lit));
    let glow = if look.hover { 0.5 } else { 0.0 };
    f.rrect_v(
        -half + 2.5,
        -half + 2.5 - lift,
        half * 2.0 - 5.0,
        half * 2.0 - 6.0,
        7.0,
        mix(tint(FACE_TOP, glow), c, 0.14 * look.lit),
        mix(tint(FACE_LOW, glow), c, 0.22 * look.lit),
    );
    f.rrect(-half + 6.0, -half + 4.5 - lift, half * 2.0 - 12.0, 2.0, 1.0, alpha(pal::WHITE, 0.7));
    let wiggle = look.lit * (t * 9.0).sin() * 0.07;
    draw_symbol(symbol, &f.sub(0.0, 0.5 - lift, wiggle, 0.96, 0.96), t);
}

/// The link beam along `pts`. `k` runs 0..1 over the beam's life: the head
/// races along the path first, then the whole line fades.
fn draw_beam(pts: &[Vec2], k: f32, c: Color, t: f32) {
    let total: f32 = pts.windows(2).map(|w| w[0].distance(w[1])).sum();
    let reach = total * (k / 0.4).min(1.0);
    let fade = 1.0 - clampf((k - 0.4) / 0.6, 0.0, 1.0).powi(2);
    let mut done = 0.0;
    let mut head = pts[0];
    for w in pts.windows(2) {
        let len = w[0].distance(w[1]);
        if done >= reach || len <= 0.0 {
            break;
        }
        let end = w[0].lerp(w[1], ((reach - done) / len).min(1.0));
        art::capsule(w[0], end, 13.0, alpha(c, 0.3 * fade));
        art::capsule(w[0], end, 6.5, alpha(tint(c, 0.25), 0.9 * fade));
        art::capsule(w[0], end, 2.4, alpha(pal::WHITE, fade));
        head = end;
        done += len;
    }
    for (i, p) in pts.iter().enumerate() {
        if i > 0 && i + 1 < pts.len() {
            art::sparkle(*p, 5.0 * fade, t * 5.0 + i as f32, alpha(pal::WHITE, fade * 0.7));
        }
    }
    if k < 0.45 {
        art::glow(head, 22.0, alpha(pal::WHITE, 0.8));
        art::sparkle(head, 13.0, t * 9.0, pal::WHITE);
    }
}

/// The night-garden backdrop behind a board of the given size.
fn draw_backdrop(field: Vec2, t: f32) {
    art::vgrad(0.0, 0.0, field.x, field.y, BG_TOP, BG_LOW);
    art::glow(vec2(field.x * 0.12, field.y * 0.1), field.y * 0.6, alpha(hex(0x2f6fd8), 0.2));
    art::glow(vec2(field.x * 0.9, field.y * 0.92), field.y * 0.6, alpha(hex(0xe34fd0), 0.16));
    // A lattice of small stitches, like quilted cloth.
    let (cols, rows) = ((field.x / CELL) as u32, (field.y / CELL) as u32);
    for r in 0..=rows {
        for c in 0..=cols {
            let p = vec2(c as f32, r as f32) * CELL;
            art::rect(p.x - 3.0, p.y - 0.5, 6.0, 1.0, alpha(pal::WHITE, 0.08));
            art::rect(p.x - 0.5, p.y - 3.0, 1.0, 6.0, alpha(pal::WHITE, 0.08));
        }
    }
    // Fireflies wander on slow loops.
    for i in 0..12u32 {
        let (a, b) = (hash(i * 3 + 1), hash(i * 3 + 2));
        let p = vec2(
            field.x * a + (t * (0.2 + b * 0.3) + i as f32).sin() * 40.0,
            field.y * b + (t * (0.25 + a * 0.3) + i as f32 * 2.0).cos() * 30.0,
        );
        let blink = 0.4 + 0.6 * (t * (1.0 + a) + i as f32).sin().abs();
        art::glow(p, 9.0, alpha(hex(0xd8ff7a), 0.5 * blink));
        art::disc(p, 1.4, alpha(hex(0xf4ffc8), blink));
    }
}

impl LinkTiles {
    pub fn new() -> Self {
        Self {
            grid: deal(),
            selected: None,
            lasers: Vec::new(),
            pairs_left: (ROWS * COLS / 2) as u32,
            time_left: TIME_LIMIT,
            combo: 0,
            combo_timer: 0.0,
            notice: 0.0,
            miss: 0.0,
            score: 0,
            status: Status::Running,
            portrait: false,
            veiled: false,
            clock: 0.0,
            dealt: 0.0,
            hover: None,
            ended: 0.0,
            fx: Fx::default(),
        }
    }

    fn field(&self) -> Vec2 {
        let (w, h) = ((COLS + 2) as f32 * CELL, (ROWS + 2) as f32 * CELL);
        if self.portrait {
            vec2(h, w)
        } else {
            vec2(w, h)
        }
    }

    /// Centre of a padded cell in field coordinates. In portrait the board is
    /// shown transposed (12 rows of 8) so the tiles stay large.
    fn center(&self, cell: Cell) -> Vec2 {
        let (r, c) = (cell.0 as f32 + 0.5, cell.1 as f32 + 0.5);
        if self.portrait {
            vec2(r, c) * CELL
        } else {
            vec2(c, r) * CELL
        }
    }

    fn shown(&self) -> impl Iterator<Item = (Cell, u8)> + '_ {
        let rows = if self.veiled { 1..1 } else { 1..ROWS + 1 };
        rows.flat_map(move |r| (1..=COLS).map(move |c| ((r, c), self.grid[r][c]))).filter(|&(_, symbol)| symbol != 0)
    }

    fn pops(&self) -> &[Laser] {
        if self.veiled {
            &[]
        } else {
            &self.lasers
        }
    }

    /// The board tile under a field position, if any.
    fn tile_under(&self, p: Vec2) -> Option<Cell> {
        if p.x < 0.0 || p.y < 0.0 {
            return None;
        }
        let (a, b) = ((p.x / CELL) as usize, (p.y / CELL) as usize);
        let (r, c) = if self.portrait { (a, b) } else { (b, a) };
        ((1..=ROWS).contains(&r) && (1..=COLS).contains(&c) && self.grid[r][c] != 0).then_some((r, c))
    }

    fn click(&mut self, cell: Cell) {
        let Some(first) = self.selected else {
            sound::play(Sfx::Move);
            self.selected = Some(cell);
            return;
        };
        if first == cell {
            self.selected = None;
            return;
        }
        let Some(path) = can_link(&self.grid, first, cell) else {
            // Not a legal pair: the new tile becomes the selection.
            self.selected = Some(cell);
            self.miss = 0.25;
            sound::play_with(Sfx::Hit, 0.45, 1.4);
            return;
        };

        let symbol = self.grid[cell.0][cell.1];
        self.grid[first.0][first.1] = 0;
        self.grid[cell.0][cell.1] = 0;
        self.selected = None;
        self.pairs_left -= 1;
        self.combo = if self.combo_timer > 0.0 { self.combo + 1 } else { 0 };
        self.combo_timer = 2.5;
        let gain = 20 + 5 * self.combo.min(10);
        self.score += gain;
        let color = symbol_color(symbol);
        for end in [first, cell] {
            let at = self.center(end);
            self.fx.burst(at, color, 12, 190.0);
            self.fx.stars(at, tint(color, 0.5), 5, 120.0);
            self.fx.ring(at, tint(color, 0.3), 38.0);
        }
        let middle = (self.center(first) + self.center(cell)) / 2.0;
        self.fx.popup(middle, format!("+{gain}"), tint(color, 0.55));
        self.lasers.push(Laser {
            path,
            symbol,
            age: 0.0,
        });

        if self.pairs_left == 0 {
            self.score += self.time_left.max(0.0) as u32 * 5;
            self.status = Status::Won;
            self.fx.flash(pal::WHITE, 0.6);
        } else if !has_move(&self.grid) {
            reshuffle(&mut self.grid);
            self.notice = 1.6;
        }
    }
}

impl ArcadeGame for LinkTiles {
    fn id(&self) -> &'static str {
        "link_tiles"
    }

    fn title(&self) -> &'static str {
        "Link Tiles"
    }

    fn accent(&self) -> Color {
        pal::MAGENTA
    }

    fn controls_hint(&self) -> [&'static str; 2] {
        ["Click two matching tiles", "Path may turn twice at most"]
    }


    fn touch_controls(&self) -> TouchControls {
        TouchControls::Pointer
    }

    fn layout(&mut self, portrait: bool) -> Vec2 {
        self.portrait = portrait;
        self.field()
    }

    fn reset(&mut self) {
        let portrait = self.portrait;
        *self = Self::new();
        self.portrait = portrait;
    }

    fn update(&mut self, dt: f32, input: &Input) {
        self.veiled = false;
        self.clock += dt;
        self.dealt += dt;
        self.fx.update(dt);
        for laser in &mut self.lasers {
            laser.age += dt;
        }
        self.lasers.retain(|l| l.age < LASER_TIME);
        self.notice = (self.notice - dt).max(0.0);
        self.miss = (self.miss - dt).max(0.0);
        self.combo_timer = (self.combo_timer - dt).max(0.0);
        if self.status != Status::Running {
            let before = self.ended;
            self.ended += dt;
            // Fireworks over a cleared board.
            if self.status == Status::Won && (before * 4.0) as u32 != (self.ended * 4.0) as u32 && self.ended < 4.0 {
                let field = self.field();
                let at = vec2(rnd(0.15, 0.85) * field.x, rnd(0.15, 0.7) * field.y);
                self.fx.explosion(at, SYMBOL_COLORS[rnd_index(SYMBOLS as usize)], 26.0);
            }
            return;
        }

        self.hover = self.tile_under(input.pointer);
        if input.pointer_pressed {
            if let Some(cell) = self.tile_under(input.pointer) {
                self.click(cell);
            }
        }

        if self.status == Status::Running {
            self.time_left -= dt;
            if self.time_left <= 0.0 {
                self.time_left = 0.0;
                self.status = Status::Lost;
                self.fx.shake(5.0);
            }
        }
    }

    fn draw(&self) {
        let t = self.clock;
        let field = self.field();
        draw_backdrop(field, t);
        // The tray the tiles sit in.
        let tray = Rect::new(CELL - 6.0, CELL - 6.0, field.x - CELL * 2.0 + 12.0, field.y - CELL * 2.0 + 12.0);
        art::rrect(tray, 14.0, alpha(TRAY, 0.55));

        let lost = self.status == Status::Lost;
        // A reshuffle flips every tile over once.
        let flip = if self.notice > 1.15 {
            (PI * (1.6 - self.notice) / 0.45).cos().abs().max(0.05)
        } else {
            1.0
        };
        for (cell, symbol) in self.shown() {
            let (r, c) = cell;
            let mut p = self.center(cell);
            let arrive = ease_back((self.dealt - (r + c) as f32 * 0.022) / 0.28);
            let mut look = Look {
                sx: arrive * flip,
                sy: arrive,
                hover: self.hover == Some(cell) && !lost,
                ..REST
            };
            if self.selected == Some(cell) {
                look.lit = 1.0;
                p.x += (self.miss * 60.0).sin() * 12.0 * self.miss;
            }
            if lost {
                // Time is up: the tiles drop out of the tray.
                let fall = (self.ended - c as f32 * 0.035 - hash2(r as u32, c as u32) * 0.2).max(0.0);
                p.y += fall * fall * 900.0;
                look.tilt = fall * (hash2(c as u32, r as u32) - 0.5) * 3.0;
            }
            draw_tile(p, symbol, look, t);
        }

        // Cleared pairs pop while their beam is drawn.
        for laser in self.pops() {
            let k = laser.age / LASER_TIME;
            let pop = if k < 0.3 { 1.0 + 0.22 * (k / 0.3) } else { 1.22 * (1.0 - (k - 0.3) / 0.7) };
            let look = Look {
                sx: pop,
                sy: pop,
                lit: 1.0,
                ..REST
            };
            if let (Some(&a), Some(&b)) = (laser.path.first(), laser.path.last()) {
                draw_tile(self.center(a), laser.symbol, look, t);
                draw_tile(self.center(b), laser.symbol, look, t);
            }
            let mut pts = [Vec2::ZERO; 48];
            let n = laser.path.len().min(pts.len());
            for (p, cell) in pts.iter_mut().zip(&laser.path) {
                *p = self.center(*cell);
            }
            draw_beam(&pts[..n], k, symbol_color(laser.symbol), t);
        }

        self.fx.draw();
        self.fx.draw_popups(26.0);

        // Time: a ribbon along the top edge that burns down from the right.
        let frac = clampf(self.time_left / TIME_LIMIT, 0.0, 1.0);
        let low = frac < 0.2;
        let bar = if low { pal::RED } else { pal::MAGENTA };
        let track = Rect::new(14.0, 12.0, field.x - 28.0, 10.0);
        art::rrect(track, 5.0, alpha(TRAY, 0.9));
        if frac > 0.0 {
            let fill = Rect::new(track.x + 2.0, track.y + 2.0, (track.w - 4.0) * frac, track.h - 4.0);
            art::rrect_v(fill, 3.0, tint(bar, 0.45), bar);
            let head = vec2(fill.right(), fill.y + fill.h / 2.0);
            art::glow(head, 13.0, alpha(bar, 0.8));
            art::sparkle(head, 6.0 + 2.0 * (t * 18.0).sin(), t * 5.0, pal::WHITE);
        }

        if self.combo > 0 && self.combo_timer > 0.0 {
            let pop = 1.0 + 0.35 * (1.0 - (2.5 - self.combo_timer) / 0.18).max(0.0);
            let a = self.combo_timer.min(1.0);
            crate::i18n::with_filled(S::Combo, &[self.combo + 1], |s| {
                text_scaled(s, field.x / 2.0 + 2.0, 44.0, 26.0 * pop, 26.0, alpha(INK, a));
                text_scaled(s, field.x / 2.0, 42.0, 26.0 * pop, 26.0, alpha(pal::YELLOW, a));
            });
        }
        if self.notice > 0.0 {
            let line = tr(S::Reshuffled);
            let size = 24.0f32.min(24.0 * (field.x - 24.0) / text_width(line, 24.0).max(1.0));
            text_pop(line, field.x / 2.0, field.y - 16.0, size, alpha(pal::CYAN, self.notice.min(1.0)));
        }
        if self.miss > 0.0 {
            art::frame_lines(Rect::new(0.0, 0.0, field.x, field.y), 6.0, alpha(pal::RED, self.miss * 3.0));
        }
        self.fx.draw_flash(field);
    }

    fn shake(&self) -> Vec2 {
        self.fx.offset()
    }

    fn preview_height(&self) -> f32 {
        CELL * 3.3
    }

    fn preview(&self, t: f32, w: f32) {
        // One loop: two fish are picked, a two-turn beam joins them over the
        // top, they pop, and a new pair drops in.
        const LOOP: f32 = 5.0;
        const PICK_A: f32 = 0.9;
        const PICK_B: f32 = 1.6;
        const BEAM: f32 = 0.6;
        const BACK: f32 = 4.2;
        let tau = t % LOOP;
        let h = CELL * 3.3;
        draw_backdrop(vec2(w, h), t);
        let origin = vec2(w / 2.0 - CELL * 2.0, h / 2.0 + CELL * 0.75);
        let at = |col: i32, row: i32| origin + vec2(col as f32, -row as f32) * CELL;
        art::rrect(Rect::new(origin.x - CELL / 2.0 - 5.0, origin.y - CELL * 1.5 - 5.0, CELL * 5.0 + 10.0, CELL * 2.0 + 10.0), 14.0, alpha(TRAY, 0.55));

        // Bottom row: mushroom, fish, cat, fish, sun. Top row: moon and frog
        // at the ends, leaving a gap for the beam.
        for (col, row, symbol) in [(0, 0, 1u8), (2, 0, 16), (4, 0, 13), (0, 1, 3), (4, 1, 11)] {
            draw_tile(at(col, row), symbol, REST, t);
        }
        let (a, b) = (at(1, 0), at(3, 0));
        let fish = 2u8;
        if tau < PICK_B {
            let lit = |from: f32| Look {
                lit: if tau >= from { 1.0 } else { 0.0 },
                ..REST
            };
            draw_tile(a, fish, lit(PICK_A), t);
            draw_tile(b, fish, lit(PICK_B), t);
        } else if tau < PICK_B + BEAM {
            let k = (tau - PICK_B) / BEAM;
            let pop = if k < 0.3 { 1.0 + 0.22 * (k / 0.3) } else { 1.22 * (1.0 - (k - 0.3) / 0.7) };
            let look = Look {
                sx: pop,
                sy: pop,
                lit: 1.0,
                ..REST
            };
            draw_tile(a, fish, look, t);
            draw_tile(b, fish, look, t);
            draw_beam(&[a, at(1, 1), at(2, 1), at(3, 1), b], k, symbol_color(fish), t);
            boom(a, k, symbol_color(fish), 22.0);
            boom(b, k, symbol_color(fish), 22.0);
        } else if tau >= BACK {
            let s = ease_back((tau - BACK) / 0.3);
            let look = Look { sx: s, sy: s, ..REST };
            draw_tile(a, fish, look, t);
            draw_tile(b, fish, look, t);
        }
        // A pointer taps the two tiles.
        let finger = if tau < PICK_A {
            a + vec2(60.0, 50.0) * (1.0 - smooth(tau / PICK_A))
        } else if tau < PICK_B {
            a.lerp(b, smooth((tau - PICK_A) / (PICK_B - PICK_A)))
        } else {
            b + vec2(40.0, 60.0) * smooth((tau - PICK_B) / 0.8)
        };
        if tau < PICK_B + 0.8 {
            let f = Frame::new(finger + vec2(6.0, 8.0), -0.5, 1.0);
            f.tri((0.0, -2.0), (9.0, 19.0), (-9.0, 19.0), INK);
            f.tri((0.0, 2.0), (6.0, 16.6), (-6.0, 16.6), pal::WHITE);
        }
    }

    fn score(&self) -> u32 {
        self.score
    }

    fn status(&self) -> Status {
        self.status
    }

    fn hud_stats(&self, out: &mut Vec<Stat>) {
        out.extend([Stat::Time { secs: self.time_left, down: true }, Stat::Count(S::PairsLeft, self.pairs_left)]);
    }

    fn end_reason(&self, out: &mut String) {
        match self.status {
            Status::Lost => fill(out, tr(S::WhyPairsLeft), &[self.pairs_left]),
            Status::Won => fill(out, tr(S::WhyBoardCleared), &[self.time_left.max(0.0).ceil() as u32]),
            Status::Running => {}
        }
    }

    fn interrupted(&mut self) {
        self.veiled = true;
    }

    fn end_word(&self) -> S {
        if self.status == Status::Won {
            S::BoardCleared
        } else {
            S::TimeUp
        }
    }

    /// The board, one text row per board row: `.` for a gap, a letter per symbol.
    fn probe(&self, out: &mut String) {
        for row in &self.grid[1..=ROWS] {
            out.extend(row[1..=COLS].iter().map(|&s| if s == 0 { '.' } else { (b'a' + s - 1) as char }));
            out.push('/');
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Builds a padded grid from rows of text: `.` is empty, any other
    /// character is a tile with that symbol. Returned cells are padded.
    fn board(rows: &[&str]) -> Grid {
        let width = rows[0].len();
        let mut grid = vec![vec![0u8; width + 2]];
        for row in rows {
            assert_eq!(row.len(), width, "rows must have equal length");
            let mut line = vec![0u8];
            line.extend(row.bytes().map(|b| if b == b'.' { 0 } else { b }));
            line.push(0);
            grid.push(line);
        }
        grid.push(vec![0u8; width + 2]);
        grid
    }

    /// Padded cell of the board position (row, col).
    fn at(row: usize, col: usize) -> Cell {
        (row + 1, col + 1)
    }

    fn turns(path: &[Cell]) -> usize {
        let step = |a: Cell, b: Cell| (b.0 as i32 - a.0 as i32, b.1 as i32 - a.1 as i32);
        path.windows(3)
            .filter(|w| step(w[0], w[1]) != step(w[1], w[2]))
            .count()
    }

    /// Every step moves one cell, and every cell strictly between the two
    /// ends is empty.
    fn assert_valid(grid: &Grid, path: &[Cell], from: Cell, to: Cell) {
        assert_eq!(path.first(), Some(&from));
        assert_eq!(path.last(), Some(&to));
        for w in path.windows(2) {
            let d = (w[0].0 as i32 - w[1].0 as i32).abs() + (w[0].1 as i32 - w[1].1 as i32).abs();
            assert_eq!(d, 1, "path must move one cell at a time: {path:?}");
        }
        for &(r, c) in &path[1..path.len() - 1] {
            assert_eq!(grid[r][c], 0, "path crosses a tile at {:?}", (r, c));
        }
    }

    #[test]
    fn straight_line_links_with_no_turn() {
        let grid = board(&["XXXXX", "A...A", "XXXXX"]);
        let path = can_link(&grid, at(1, 0), at(1, 4)).expect("straight path");
        assert_valid(&grid, &path, at(1, 0), at(1, 4));
        assert_eq!(turns(&path), 0);
    }

    #[test]
    fn adjacent_tiles_link() {
        let grid = board(&["AA"]);
        let path = can_link(&grid, at(0, 0), at(0, 1)).expect("adjacent tiles");
        assert_eq!(path, vec![at(0, 0), at(0, 1)]);
    }

    #[test]
    fn one_turn_links() {
        // The only open route is right along the top row, then down.
        let grid = board(&["XXXXX", "XA..X", "XXX.X", "XXXAX", "XXXXX"]);
        let path = can_link(&grid, at(1, 1), at(3, 3)).expect("one-turn path");
        assert_valid(&grid, &path, at(1, 1), at(3, 3));
        assert_eq!(turns(&path), 1);
    }

    #[test]
    fn two_turns_link() {
        // Enclosed board: down, across, up is the only route.
        let grid = board(&["XXXXX", "XAXAX", "X...X", "XXXXX"]);
        let path = can_link(&grid, at(1, 1), at(1, 3)).expect("two-turn path");
        assert_valid(&grid, &path, at(1, 1), at(1, 3));
        assert_eq!(turns(&path), 2);
    }

    #[test]
    fn three_turns_are_rejected() {
        // The corridor right, down, right, down needs three turns, and so
        // does the way round the outside (left, down, right, up).
        let grid = board(&["A.XX", "X.XX", "X..X", "XXAX"]);
        assert_eq!(can_link(&grid, at(0, 0), at(3, 2)), None);
    }

    #[test]
    fn path_may_use_the_outer_ring() {
        // A tile sits between the pair, so the path must leave the board.
        let grid = board(&["AXA"]);
        let path = can_link(&grid, at(0, 0), at(0, 2)).expect("path round the outside");
        assert_valid(&grid, &path, at(0, 0), at(0, 2));
        assert_eq!(turns(&path), 2);
        let last_row = grid.len() - 1;
        assert!(path.iter().any(|&(r, _)| r == 0 || r == last_row));
    }

    #[test]
    fn enclosed_tile_is_blocked() {
        let grid = board(&["XXX..", "XAX.A", "XXX.."]);
        assert_eq!(can_link(&grid, at(1, 1), at(1, 4)), None);
    }

    #[test]
    fn different_symbols_never_link() {
        let grid = board(&["AB"]);
        assert_eq!(can_link(&grid, at(0, 0), at(0, 1)), None);
    }

    #[test]
    fn has_move_detects_stuck_and_playable_boards() {
        // Each tile's only free neighbour leads to a route with three turns.
        assert!(!has_move(&board(&["AB", "BA"])));
        assert!(has_move(&board(&["AB", "AB"])));
    }

    #[test]
    fn reshuffle_always_leaves_a_move() {
        for _ in 0..50 {
            let mut grid = board(&["AB", "BA"]);
            reshuffle(&mut grid);
            assert!(has_move(&grid));
            let mut symbols: Vec<u8> = tiles(&grid).iter().map(|&(r, c)| grid[r][c]).collect();
            symbols.sort_unstable();
            assert_eq!(symbols, b"AABB");
        }
    }

    #[test]
    fn clicking_a_linkable_pair_clears_it_and_the_last_pair_wins() {
        let mut game = LinkTiles::new();
        game.grid = empty_grid();
        game.grid[1][1] = 5;
        game.grid[1][3] = 5;
        game.grid[4][4] = 9;
        game.grid[8][12] = 9;
        game.pairs_left = 2;

        game.click((1, 1));
        assert_eq!(game.selected, Some((1, 1)));
        // A different symbol does not clear; it becomes the selection.
        game.click((4, 4));
        assert_eq!(game.selected, Some((4, 4)));
        assert_eq!(game.pairs_left, 2);

        game.click((8, 12));
        assert_eq!(game.grid[4][4], 0);
        assert_eq!(game.grid[8][12], 0);
        assert_eq!(game.lasers.len(), 1, "the joining path is kept for drawing");
        assert_eq!(game.status(), Status::Running);

        game.click((1, 1));
        game.click((1, 3));
        assert_eq!(game.status(), Status::Won);
        assert!(game.score() >= 40);
    }

    #[test]
    fn the_board_is_hidden_while_the_pause_sheet_is_up() {
        let mut game = LinkTiles::new();
        game.grid = empty_grid();
        game.grid[1][1] = 5;
        game.grid[1][2] = 5;
        game.grid[4][4] = 9;
        game.grid[4][6] = 9;
        game.pairs_left = 2;
        game.click((1, 1));
        game.click((1, 2));
        let drawn = |g: &LinkTiles| (g.shown().count(), g.pops().len());
        assert_eq!(drawn(&game), (2, 1), "in play: two tiles and the pair popping");
        game.interrupted();
        assert_eq!(drawn(&game), (0, 0), "paused: no tile is drawn");
        game.update(0.016, &Input::default());
        assert_eq!(drawn(&game), (2, 1), "playing again: the tiles are back");
    }

    #[test]
    fn running_out_of_time_loses() {
        let mut game = LinkTiles::new();
        game.time_left = 0.01;
        game.update(0.02, &Input::default());
        assert_eq!(game.status(), Status::Lost);
        for lang in [crate::i18n::Lang::En, crate::i18n::Lang::Vi] {
            crate::i18n::set_lang(lang);
            let mut reason = String::new();
            game.end_reason(&mut reason);
            let word = tr(game.end_word()).to_lowercase();
            assert!(!reason.is_empty() && !reason.contains("{}") && !reason.to_lowercase().contains(&word), "{reason:?} under {word:?}");
        }
        crate::i18n::set_lang(crate::i18n::Lang::En);
    }

    #[test]
    fn dealt_board_is_full_paired_and_playable() {
        let grid = deal();
        assert_eq!(tiles(&grid).len(), ROWS * COLS);
        for symbol in 1..=SYMBOLS {
            let count = grid.iter().flatten().filter(|&&s| s == symbol).count();
            assert_eq!(count % 2, 0, "symbol {symbol} must come in pairs");
        }
        assert!(grid[0].iter().all(|&s| s == 0), "outer ring stays empty");
        assert!(has_move(&grid));
    }
}
