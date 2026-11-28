//! Bomb Maze: a sapper bot plants pulse charges in a 13x11 maze of fixed
//! pillars and random crates. Blast all three wisps without being caught by
//! them or by your own explosion.
//!
//! Theme: a moonlit ruin. Mossy flagstones, carved stone pillars, wooden
//! crates, and flame spirits drifting between them.

use super::{ArcadeGame, Genre, Input, Stat, Status, TouchControls};
use crate::i18n::{fill, tr, S};
use crate::art::{self, ease_back, ease_out, hash2, hex, mix, tint, Frame, WORLD};
use crate::common::*;
use crate::sound::{self, Sfx};
use macroquad::prelude::*;
use std::f32::consts::{PI, TAU};

const COLS: i32 = 13;
const ROWS: i32 = 11;
const TILE: f32 = 44.0;
const FIELD: Vec2 = Vec2::new(COLS as f32 * TILE, ROWS as f32 * TILE);
const FUSE: f32 = 2.5;
const BLAST_REACH: i32 = 2;
const FLAME_TIME: f32 = 0.45;
const MAX_BOMBS: usize = 2;
/// Speeds in tiles per second.
const PLAYER_SPEED: f32 = 4.6;
const MONSTER_SPEED: f32 = 2.1;
const CRATE_CHANCE: f32 = 0.5;
const PAR_TIME: f32 = 180.0;

const FLOOR_A: Color = hex(0x2e443b);
const FLOOR_B: Color = hex(0x293c34);
const SEAM: Color = hex(0x17241f);
const STONE: Color = hex(0x8a90a8);
const STONE_TOP: Color = hex(0xb9bfd3);
const STONE_DARK: Color = hex(0x555b72);
const MOSS: Color = hex(0x74c455);
const WOOD: Color = hex(0xbd7c40);
const WOOD_DARK: Color = hex(0x774524);
const WOOD_LIGHT: Color = hex(0xe0ad6c);
const IRON: Color = hex(0x4b5061);
const BOT: Color = hex(0xffc93c);
const BOT_DARK: Color = hex(0xc27f14);
const VISOR: Color = hex(0x1a2038);
const EYE: Color = hex(0x7ff6ff);
const CHARGE: Color = hex(0x353b55);
const FIRE: Color = hex(0xff6a1f);
const FIRE_HOT: Color = hex(0xffd23f);
const INK: Color = hex(0x0e1410);

type Cell = (i32, i32); // (column, row)

const STEPS: [Cell; 4] = [(1, 0), (-1, 0), (0, 1), (0, -1)];
const PLAYER_START: Cell = (0, 0);
const MONSTER_STARTS: [Cell; 3] = [(COLS - 1, ROWS - 1), (COLS - 1, 0), (0, ROWS - 1)];

#[derive(Clone, Copy, PartialEq, Eq)]
enum Tile {
    Floor,
    Pillar,
    Crate,
}

/// Something that walks from cell to cell.
struct Walker {
    from: Cell,
    cell: Cell,
    /// 0 at `from`, 1 on arrival at `cell`.
    progress: f32,
}

impl Walker {
    fn at(cell: Cell) -> Self {
        Self {
            from: cell,
            cell,
            progress: 1.0,
        }
    }

    fn arrived(&self) -> bool {
        self.progress >= 1.0
    }

    fn go(&mut self, to: Cell) {
        self.from = self.cell;
        self.cell = to;
        self.progress = 0.0;
    }

    /// Position in tile units (cell centres are whole numbers).
    fn pos(&self) -> Vec2 {
        let (a, b) = (
            vec2(self.from.0 as f32, self.from.1 as f32),
            vec2(self.cell.0 as f32, self.cell.1 as f32),
        );
        a.lerp(b, self.progress.min(1.0))
    }

    /// The cell the walker's centre is over.
    fn standing_on(&self) -> Cell {
        let p = self.pos();
        (p.x.round() as i32, p.y.round() as i32)
    }

    /// Unit direction of the current step, or zero when standing.
    fn heading(&self) -> Vec2 {
        vec2((self.cell.0 - self.from.0) as f32, (self.cell.1 - self.from.1) as f32)
    }
}

struct Bomb {
    cell: Cell,
    fuse: f32,
}

struct Monster {
    walker: Walker,
    color: Color,
}

pub struct BombMaze {
    tiles: Vec<Tile>,
    player: Walker,
    monsters: Vec<Monster>,
    bombs: Vec<Bomb>,
    flames: Vec<(Cell, f32)>,
    elapsed: f32,
    /// The run ended in a wisp's grip rather than a blast.
    caught: bool,
    score: u32,
    status: Status,
    // Presentation only.
    clock: f32,
    /// Counts down after a charge is planted, squashing the sapper.
    planted: f32,
    spark: f32,
    ended: f32,
    fx: Fx,
}

fn in_bounds(c: Cell) -> bool {
    (0..COLS).contains(&c.0) && (0..ROWS).contains(&c.1)
}

fn index(c: Cell) -> usize {
    (c.1 * COLS + c.0) as usize
}

fn center(c: Cell) -> Vec2 {
    vec2((c.0 as f32 + 0.5) * TILE, (c.1 as f32 + 0.5) * TILE)
}

fn to_field(tile_pos: Vec2) -> Vec2 {
    (tile_pos + vec2(0.5, 0.5)) * TILE
}

/// Cells kept free of crates around a start corner, so that whoever starts
/// there has an L-shaped pocket to move (and dodge a first bomb) in.
fn pocket(corner: Cell) -> Vec<Cell> {
    let sx = if corner.0 == 0 { 1 } else { -1 };
    let sy = if corner.1 == 0 { 1 } else { -1 };
    vec![
        corner,
        (corner.0 + sx, corner.1),
        (corner.0 + 2 * sx, corner.1),
        (corner.0, corner.1 + sy),
        (corner.0, corner.1 + 2 * sy),
    ]
}

/// Where the lit end of a charge's fuse is, relative to its centre.
fn fuse_tip(left: f32) -> Vec2 {
    vec2(2.0 + 7.0 * left, -15.0 - 8.0 * left)
}

impl BombMaze {
    pub fn new() -> Self {
        let mut game = Self {
            tiles: Vec::new(),
            player: Walker::at(PLAYER_START),
            monsters: Vec::new(),
            bombs: Vec::new(),
            flames: Vec::new(),
            elapsed: 0.0,
            caught: false,
            score: 0,
            status: Status::Running,
            clock: 0.0,
            planted: 0.0,
            spark: 0.0,
            ended: 0.0,
            fx: Fx::default(),
        };
        game.reset();
        game
    }

    fn tile(&self, c: Cell) -> Tile {
        self.tiles[index(c)]
    }

    fn walkable(&self, c: Cell) -> bool {
        in_bounds(c) && self.tile(c) == Tile::Floor && self.bombs.iter().all(|b| b.cell != c)
    }

    fn explode(&mut self, origin: Cell) {
        let mut cells = vec![origin];
        for step in STEPS {
            for reach in 1..=BLAST_REACH {
                let c = (origin.0 + step.0 * reach, origin.1 + step.1 * reach);
                if !in_bounds(c) || self.tile(c) == Tile::Pillar {
                    break;
                }
                cells.push(c);
                if self.tile(c) == Tile::Crate {
                    self.tiles[index(c)] = Tile::Floor;
                    self.score += 10;
                    self.fx.shards(center(c), WOOD, 10, 230.0);
                    self.fx.shards(center(c), WOOD_LIGHT, 5, 170.0);
                    self.fx.popup(center(c), "+10".to_owned(), WOOD_LIGHT);
                    break;
                }
            }
        }
        for c in cells {
            // A blast sets off any other charge it reaches.
            for b in &mut self.bombs {
                if b.cell == c {
                    b.fuse = 0.0;
                }
            }
            self.flames.push((c, FLAME_TIME));
            self.fx.smoke(center(c), alpha(INK, 0.5), 1, 16.0);
        }
        self.fx.burst(center(origin), FIRE_HOT, 28, 300.0);
        self.fx.ring(center(origin), tint(FIRE_HOT, 0.4), TILE * 2.4);
        self.fx.shake(7.0);
        self.fx.flash(FIRE, 0.35);
        sound::explosion(30.0);
    }

    fn update_player(&mut self, dt: f32, input: &Input) {
        if input.action_pressed && self.bombs.len() < MAX_BOMBS {
            let cell = self.player.standing_on();
            if self.bombs.iter().all(|b| b.cell != cell) {
                self.bombs.push(Bomb { cell, fuse: FUSE });
                self.planted = 0.2;
                self.fx.ring(center(cell), EYE, 24.0);
                sound::play_with(Sfx::Shoot, 0.7, 0.6);
            }
        }
        self.player.progress += PLAYER_SPEED * dt;
        if self.player.arrived() {
            let here = self.player.cell;
            let wanted = [(input.dx, 0), (0, input.dy)]
                .into_iter()
                .filter(|&d| d != (0, 0))
                .map(|d| (here.0 + d.0, here.1 + d.1))
                .find(|&c| self.walkable(c));
            if let Some(to) = wanted {
                self.player.go(to);
            }
        }
    }

    fn update_monsters(&mut self, dt: f32) {
        for i in 0..self.monsters.len() {
            self.monsters[i].walker.progress += MONSTER_SPEED * dt;
            if !self.monsters[i].walker.arrived() {
                continue;
            }
            let (here, back) = (self.monsters[i].walker.cell, self.monsters[i].walker.from);
            let mut open = [(0, 0); 4];
            let mut onward = [(0, 0); 4];
            let (mut n_open, mut n_onward) = (0, 0);
            for s in STEPS {
                let c = (here.0 + s.0, here.1 + s.1);
                if self.walkable(c) {
                    open[n_open] = c;
                    n_open += 1;
                    if c != back {
                        onward[n_onward] = c;
                        n_onward += 1;
                    }
                }
            }
            // Wander: any open neighbour, turning back only at dead ends.
            let choice = if n_onward > 0 && !chance(0.1) {
                Some(onward[rnd_index(n_onward)])
            } else if n_open > 0 {
                Some(open[rnd_index(n_open)])
            } else {
                None
            };
            if let Some(to) = choice {
                self.monsters[i].walker.go(to);
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Scenery
// ---------------------------------------------------------------------------

/// One flagstone with its share of cracks, tufts and flowers.
fn draw_flagstone(x: f32, y: f32, c: i32, r: i32, t: f32) {
    let base = if (c + r).rem_euclid(2) == 0 { FLOOR_A } else { FLOOR_B };
    art::rect(x, y, TILE, TILE, SEAM);
    art::rrect(Rect::new(x + 1.5, y + 1.5, TILE - 3.0, TILE - 3.0), 5.0, base);
    art::rrect(Rect::new(x + 4.0, y + 3.0, TILE - 8.0, 2.0), 1.0, alpha(pal::WHITE, 0.05));
    let (a, b) = (c.rem_euclid(97) as u32, r.rem_euclid(89) as u32);
    let n = hash2(a + 3, b + 5);
    let p = vec2(x + 8.0 + hash2(a, b) * 28.0, y + 10.0 + hash2(b, a) * 26.0);
    if n < 0.22 {
        for i in 0..3 {
            let sway = (t * 1.6 + i as f32 + n * 20.0).sin() * 1.4;
            let bx = p.x + (i as f32 - 1.0) * 3.2;
            WORLD.tri((bx - 1.6, p.y + 4.0), (bx + sway, p.y - 5.0 - i as f32), (bx + 1.6, p.y + 4.0), mix(MOSS, FLOOR_A, 0.35));
        }
    } else if n < 0.36 {
        art::seg(p, p + vec2(9.0, 4.0), 1.5, SEAM);
        art::seg(p + vec2(9.0, 4.0), p + vec2(12.0, 11.0), 1.5, SEAM);
    } else if n < 0.44 {
        let petal = if n < 0.4 { hex(0xff9ac2) } else { hex(0xfff0a0) };
        for i in 0..4 {
            let a = i as f32 * TAU / 4.0;
            art::disc(p + vec2(a.cos(), a.sin()) * 2.4, 1.7, petal);
        }
        art::disc(p, 1.3, hex(0xffc93c));
    } else if n > 0.9 {
        WORLD.ellipse(p.x, p.y, 4.0, 2.6, alpha(INK, 0.4));
    }
}

fn draw_pillar(x: f32, y: f32, seed: u32) {
    art::rrect(Rect::new(x + 5.0, y + 7.0, TILE - 4.0, TILE - 3.0), 5.0, alpha(INK, 0.45));
    art::rrect(Rect::new(x + 1.0, y + 0.5, TILE - 2.0, TILE - 1.0), 5.0, INK);
    art::rrect_v(Rect::new(x + 2.6, y + 12.0, TILE - 5.2, TILE - 14.0), 3.5, STONE, STONE_DARK);
    art::rrect_v(Rect::new(x + 2.6, y + 2.0, TILE - 5.2, TILE - 16.0), 4.0, STONE_TOP, tint(STONE, 0.25));
    art::rect(x + 4.0, y + 28.0, TILE - 8.0, 1.5, alpha(INK, 0.3));
    // A carved swirl on the cap.
    let cap = vec2(x + TILE / 2.0, y + 15.0);
    WORLD.arc(cap.x, cap.y, 7.5, 2.2, 0.6, 5.4, STONE_DARK);
    WORLD.arc(cap.x + 1.5, cap.y, 3.4, 2.0, 3.0, 8.0, STONE_DARK);
    art::seg(vec2(x + 9.0, y + 33.0), vec2(x + 15.0, y + 39.0), 1.5, alpha(INK, 0.35));
    // Moss creeping over the edge.
    for i in 0..4u32 {
        let mx = x + 6.0 + hash2(seed, i) * (TILE - 12.0);
        let size = 3.0 + hash2(seed + 9, i) * 3.0;
        art::disc(vec2(mx, y + 4.0 + hash2(i, seed) * 3.0), size, MOSS);
        art::disc(vec2(mx - 1.0, y + 3.0), size * 0.5, tint(MOSS, 0.35));
    }
}

fn draw_crate(x: f32, y: f32) {
    art::rrect(Rect::new(x + 6.0, y + 8.0, TILE - 7.0, TILE - 7.0), 4.0, alpha(INK, 0.45));
    art::rrect(Rect::new(x + 2.5, y + 2.5, TILE - 5.0, TILE - 5.0), 4.0, INK);
    art::rrect_v(Rect::new(x + 4.0, y + 4.0, TILE - 8.0, TILE - 8.0), 2.5, WOOD_LIGHT, WOOD);
    for i in 1..3 {
        art::rect(x + 4.0, y + 4.0 + i as f32 * 12.0 - 1.0, TILE - 8.0, 1.6, alpha(WOOD_DARK, 0.7));
    }
    // Brace and frame.
    art::seg(vec2(x + 9.0, y + 9.0), vec2(x + TILE - 9.0, y + TILE - 9.0), 6.5, WOOD_DARK);
    art::seg(vec2(x + 9.0, y + 9.0), vec2(x + TILE - 9.0, y + TILE - 9.0), 3.5, WOOD);
    art::frame_lines(Rect::new(x + 4.0, y + 4.0, TILE - 8.0, TILE - 8.0), 5.0, WOOD_DARK);
    art::frame_lines(Rect::new(x + 5.0, y + 5.0, TILE - 10.0, TILE - 10.0), 2.0, WOOD);
    art::rect(x + 5.0, y + 5.0, TILE - 10.0, 1.2, alpha(pal::WHITE, 0.35));
    for (dx, dy) in [(7.5, 7.5), (TILE - 7.5, 7.5), (7.5, TILE - 7.5), (TILE - 7.5, TILE - 7.5)] {
        art::disc(vec2(x + dx, y + dy), 2.4, IRON);
        art::disc(vec2(x + dx - 0.5, y + dy - 0.5), 0.9, tint(IRON, 0.5));
    }
}

// ---------------------------------------------------------------------------
// Sprites
// ---------------------------------------------------------------------------

/// The sapper bot. `heading` is its step direction (zero when standing),
/// `stride` runs 0..1 across one step, `squash` 0..1 flattens it, `hop`
/// lifts it off the ground.
fn draw_sapper(p: Vec2, heading: Vec2, stride: f32, squash: f32, hop: f32, t: f32) {
    let moving = heading != Vec2::ZERO;
    let bob = if moving { (stride * PI).sin() * 2.0 } else { (t * 3.0).sin() * 0.9 };
    WORLD.ellipse(p.x, p.y + 16.0, 12.0 - hop * 0.2, 4.0, alpha(INK, 0.45));
    let f = Frame::stretched(p - vec2(0.0, bob + hop), 0.0, 1.0 + squash * 0.14, 1.0 - squash * 0.16);
    // Feet step in turn.
    for s in [-1.0, 1.0] {
        let lift = if moving { ((stride * TAU).sin() * s).max(0.0) * 3.0 } else { 0.0 };
        let reach = if moving { (stride * TAU).cos() * s * 2.0 } else { 0.0 };
        let foot = vec2(p.x + s * 6.0 + heading.x * reach, p.y + 13.0 + heading.y * reach - lift - hop);
        art::rrect(Rect::new(foot.x - 5.0, foot.y - 3.0, 10.0, 7.0), 3.0, INK);
        art::rrect(Rect::new(foot.x - 3.8, foot.y - 2.0, 7.6, 4.6), 2.0, IRON);
    }
    // Arms.
    for s in [-1.0, 1.0] {
        let raise = if hop > 0.5 { -9.0 } else { (t * 3.0 + s).sin() * 0.8 };
        f.disc(s * 13.5, 3.0 + raise, 4.2, INK);
        f.disc(s * 13.5, 3.0 + raise, 3.0, BOT_DARK);
    }
    // Aerial with a blinking bulb, trailing behind the walk.
    let tip = (-heading.x * 3.0, -19.0);
    f.capsule(0.0, -11.0, tip.0, tip.1, 2.0, IRON);
    let bulb = if (t * 6.0).sin() > 0.0 { pal::RED } else { FIRE_HOT };
    art::glow(f.p(tip.0, tip.1), 9.0, alpha(bulb, 0.6));
    f.disc(tip.0, tip.1, 2.8, bulb);
    // Body.
    f.rrect(-13.0, -12.0, 26.0, 25.0, 9.0, INK);
    f.rrect_v(-11.4, -10.4, 22.8, 21.8, 7.5, tint(BOT, 0.3), BOT_DARK);
    f.rrect(-8.0, -9.0, 16.0, 2.4, 1.2, alpha(pal::WHITE, 0.5));
    f.rect(-11.4, 5.0, 22.8, 3.2, INK);
    for i in 0..4 {
        let x = -9.0 + i as f32 * 5.4;
        f.quad((x, 5.0), (x + 2.6, 5.0), (x + 4.4, 8.2), (x + 1.8, 8.2), BOT);
    }
    // Visor: the eyes slide towards where it is heading.
    f.rrect(-9.6, -6.6, 19.2, 10.0, 4.6, INK);
    f.rrect(-8.4, -5.4, 16.8, 7.6, 3.6, VISOR);
    let look = heading * vec2(2.4, 1.4);
    let blink = if (t * 0.6).fract() > 0.94 { 0.2 } else { 1.0 };
    for s in [-1.0, 1.0] {
        art::glow(f.p(s * 4.0 + look.x, -1.6 + look.y), 6.0, alpha(EYE, 0.6));
        f.ellipse(s * 4.0 + look.x, -1.6 + look.y, 2.2, 2.4 * blink, EYE);
    }
}

/// A flame spirit; its eyes follow `look` (a unit vector).
fn draw_wisp(p: Vec2, color: Color, look: Vec2, phase: f32, t: f32) {
    let p = p + vec2(0.0, (t * 4.0 + phase).sin() * 2.0);
    let dark = shade(color, 0.3);
    art::glow(p, 34.0, alpha(color, 0.3));
    WORLD.ellipse(p.x, p.y + 17.0, 10.0, 3.2, alpha(INK, 0.35));
    let lick = |i: usize| {
        let sway = (t * 7.0 + phase + i as f32 * 1.1).sin() * (1.0 + i as f32 * 1.3);
        (vec2(p.x + sway, p.y - 5.0 - i as f32 * 6.0), 10.0 - i as f32 * 2.4)
    };
    for i in 0..4 {
        let (at, r) = lick(i);
        art::disc(at, r + 1.7, dark);
    }
    art::disc(p + vec2(0.0, 1.0), 13.3, dark);
    for i in 0..3 {
        let x = (i as f32 - 1.0) * 7.6;
        art::disc(p + vec2(x, 10.0 + (t * 9.0 + i as f32 * 2.0 + phase).sin() * 1.4), 5.6, dark);
    }
    for i in 0..4 {
        let (at, r) = lick(i);
        art::disc(at, r, color);
    }
    art::disc(p + vec2(0.0, 1.0), 11.6, color);
    for i in 0..3 {
        let x = (i as f32 - 1.0) * 7.6;
        art::disc(p + vec2(x, 10.0 + (t * 9.0 + i as f32 * 2.0 + phase).sin() * 1.4), 4.0, color);
    }
    art::disc(p + vec2(-1.0, 0.0), 7.6, tint(color, 0.4));
    art::disc(lick(1).0, 3.6, tint(color, 0.55));
    for s in [-1.0, 1.0] {
        let eye = p + vec2(s * 4.4, -1.0);
        art::disc(eye, 3.4, pal::WHITE);
        art::disc(eye + look * 1.4, 1.7, INK);
        art::seg(eye + vec2(-s * 3.4, -5.4), eye + vec2(s * 2.6, -3.4), 1.6, dark);
    }
}

/// A pulse charge with `left` (1..0) of its fuse still to burn.
fn draw_charge(p: Vec2, left: f32, t: f32) {
    // The pulse quickens as the fuse runs down.
    let pulse = 1.0 + 0.12 * ((1.0 - left) * (1.0 - left) * 40.0).sin();
    let danger = mix(pal::RED, FIRE_HOT, (1.0 - left) * 0.6 + 0.4 * (pulse - 1.0) / 0.12);
    art::glow(p, 30.0 + 16.0 * (1.0 - left), alpha(pal::RED, 0.2 + 0.25 * (1.0 - left)));
    WORLD.ellipse(p.x, p.y + 13.0, 12.0, 4.0, alpha(INK, 0.45));
    let f = Frame::new(p, 0.0, pulse);
    f.rrect(-4.4, -17.0, 8.8, 7.0, 2.0, INK);
    f.disc(0.0, 0.0, 13.6, INK);
    f.disc(0.0, 0.0, 12.0, CHARGE);
    f.disc(-3.0, -3.0, 8.0, tint(CHARGE, 0.14));
    f.ellipse(-5.0, -6.4, 3.2, 1.9, alpha(pal::WHITE, 0.5));
    f.rect(-3.0, -15.6, 6.0, 4.0, IRON);
    f.ring(0.0, 0.5, 7.4, 2.6, INK);
    f.disc(0.0, 0.5, 6.0, danger);
    f.disc(0.0, 0.5, 2.8, tint(danger, 0.6));
    // Fuse cord and the spark eating its way down it.
    let tip = p + fuse_tip(left) * pulse;
    let root = p + vec2(0.0, -16.0) * pulse;
    let bend = (root + tip) / 2.0 + vec2(-3.0, -3.0) * left;
    art::seg(root, bend, 2.6, hex(0xe8d8b0));
    art::seg(bend, tip, 2.6, hex(0xe8d8b0));
    art::glow(tip, 13.0, alpha(FIRE_HOT, 0.8));
    art::sparkle(tip, 6.0 + 3.0 * (t * 31.0).sin().abs(), t * 12.0, pal::WHITE);
    art::sparkle(tip, 9.0, -t * 9.0, alpha(FIRE, 0.9));
}

/// One cell of a blast: `k` is the share of its life still left (1..0).
fn draw_flame(p: Vec2, k: f32, t: f32) {
    let grow = ease_out((1.0 - k) / 0.22);
    let fade = k.sqrt();
    let flicker = 1.0 + 0.07 * (t * 43.0 + p.x * 0.3 + p.y * 0.2).sin();
    let half = TILE * 0.56 * grow * flicker;
    art::glow(p, TILE * 1.3 * grow, alpha(FIRE, 0.45 * fade));
    art::rrect(Rect::new(p.x - half, p.y - half, half * 2.0, half * 2.0), half * 0.55, alpha(mix(pal::RED, FIRE, k), 0.92 * fade));
    for i in 0..4 {
        let a = t * 5.0 + i as f32 * TAU / 4.0 + p.x;
        art::disc(p + vec2(a.cos(), a.sin()) * half * 0.5, half * 0.42, alpha(FIRE, 0.9 * fade));
    }
    art::disc(p, half * 0.72, alpha(FIRE_HOT, fade));
    art::disc(p, half * 0.4 * k, alpha(pal::WHITE, fade));
}

impl ArcadeGame for BombMaze {
    fn id(&self) -> &'static str {
        "bomb_maze"
    }

    fn title(&self) -> &'static str {
        "BOMB MAZE"
    }

    fn accent(&self) -> Color {
        pal::ORANGE
    }

    fn controls_hint(&self) -> [&'static str; 2] {
        ["WASD / ARROWS: move", "SPACE: bomb, blast 3 wisps"]
    }

    fn touch_hint(&self) -> [&'static str; 2] {
        ["D-PAD: move", "BOMB button, blast 3 wisps"]
    }

    fn touch_controls(&self) -> TouchControls {
        TouchControls::Pad
    }

    fn genre(&self) -> Genre {
        Genre::Action
    }

    fn action_label(&self) -> &'static str {
        tr(S::Bomb)
    }

    fn layout(&mut self, _portrait: bool) -> Vec2 {
        FIELD
    }

    fn reset(&mut self) {
        let mut keep_clear = pocket(PLAYER_START);
        for start in MONSTER_STARTS {
            keep_clear.extend(pocket(start));
        }
        self.tiles = (0..ROWS)
            .flat_map(|r| (0..COLS).map(move |c| (c, r)))
            .map(|cell| {
                if cell.0 % 2 == 1 && cell.1 % 2 == 1 {
                    Tile::Pillar
                } else if !keep_clear.contains(&cell) && chance(CRATE_CHANCE) {
                    Tile::Crate
                } else {
                    Tile::Floor
                }
            })
            .collect();
        self.player = Walker::at(PLAYER_START);
        let colors = [pal::MAGENTA, pal::PURPLE, pal::GREEN];
        self.monsters = MONSTER_STARTS
            .iter()
            .zip(colors)
            .map(|(&cell, color)| Monster {
                walker: Walker::at(cell),
                color,
            })
            .collect();
        self.bombs.clear();
        self.flames.clear();
        self.elapsed = 0.0;
        self.caught = false;
        self.score = 0;
        self.status = Status::Running;
        self.planted = 0.0;
        self.ended = 0.0;
        self.fx.clear();
    }

    fn update(&mut self, dt: f32, input: &Input) {
        self.clock += dt;
        self.fx.update(dt);
        self.planted = (self.planted - dt).max(0.0);
        for flame in &mut self.flames {
            flame.1 -= dt;
        }
        self.flames.retain(|f| f.1 > 0.0);
        if self.status != Status::Running {
            let before = self.ended;
            self.ended += dt;
            if self.status == Status::Won && (before * 5.0) as u32 != (self.ended * 5.0) as u32 && self.ended < 3.0 {
                let at = to_field(self.player.pos()) + vec2(rnd(-70.0, 70.0), rnd(-90.0, -20.0));
                self.fx.stars(at, [FIRE_HOT, EYE, MOSS][rnd_index(3)], 8, 170.0);
            }
            return;
        }
        self.elapsed += dt;

        self.update_player(dt, input);
        self.update_monsters(dt);

        for b in &mut self.bombs {
            b.fuse -= dt;
        }
        // Sparks spit from every burning fuse.
        self.spark -= dt;
        if self.spark <= 0.0 {
            self.spark = 0.05;
            for i in 0..self.bombs.len() {
                let b = &self.bombs[i];
                let tip = center(b.cell) + fuse_tip((b.fuse / FUSE).clamp(0.0, 1.0));
                let vel = vec2(rnd(-60.0, 60.0), rnd(-90.0, -10.0));
                self.fx.puff(Bit::Spark, tip, vel, rnd(0.15, 0.35), 2.6, FIRE_HOT);
            }
        }
        // Chain reactions: an explosion may zero another fuse.
        while let Some(i) = self.bombs.iter().position(|b| b.fuse <= 0.0) {
            let bomb = self.bombs.swap_remove(i);
            self.explode(bomb.cell);
        }

        // Flames burn monsters and the player alike.
        let burning = |cell: Cell, flames: &[(Cell, f32)]| flames.iter().any(|f| f.0 == cell);
        let mut i = 0;
        while i < self.monsters.len() {
            if burning(self.monsters[i].walker.standing_on(), &self.flames) {
                let m = self.monsters.swap_remove(i);
                let at = to_field(m.walker.pos());
                self.fx.explosion(at, m.color, 24.0);
                self.fx.popup(at, "+300".to_owned(), tint(m.color, 0.5));
                self.fx.shake(5.0);
                self.score += 300;
            } else {
                i += 1;
            }
        }
        let player_pos = self.player.pos();
        let caught = self
            .monsters
            .iter()
            .any(|m| m.walker.pos().distance(player_pos) < 0.62);
        if caught || burning(self.player.standing_on(), &self.flames) {
            self.caught = caught;
            self.fx.explosion(to_field(player_pos), BOT, 32.0);
            self.fx.shards(to_field(player_pos), IRON, 8, 260.0);
            self.fx.shake(11.0);
            self.fx.flash(pal::RED, 0.7);
            self.status = Status::Lost;
        } else if self.monsters.is_empty() {
            let bonus = (PAR_TIME - self.elapsed).max(0.0) as u32 * 5;
            self.score += bonus;
            self.fx.popup(to_field(player_pos) - vec2(0.0, 30.0), crate::i18n::filled(S::TimeBonus, &[bonus]), FIRE_HOT);
            self.fx.flash(pal::WHITE, 0.5);
            self.status = Status::Won;
        }
    }

    fn draw(&self) {
        let t = self.clock;
        for r in 0..ROWS {
            for c in 0..COLS {
                draw_flagstone(c as f32 * TILE, r as f32 * TILE, c, r, t);
            }
        }
        // Pools of light: the sapper's lamp and every lit fuse.
        let player = to_field(self.player.pos());
        if self.status != Status::Lost {
            art::glow(player, 120.0, alpha(hex(0xfff0c0), 0.12));
        }
        for r in 0..ROWS {
            for c in 0..COLS {
                let (x, y) = (c as f32 * TILE, r as f32 * TILE);
                match self.tile((c, r)) {
                    Tile::Floor => {}
                    Tile::Pillar => draw_pillar(x, y, (r * COLS + c) as u32),
                    Tile::Crate => draw_crate(x, y),
                }
            }
        }

        for b in &self.bombs {
            draw_charge(center(b.cell), (b.fuse / FUSE).clamp(0.0, 1.0), t);
        }
        for (cell, ttl) in &self.flames {
            draw_flame(center(*cell), ttl / FLAME_TIME, t);
        }

        for (i, m) in self.monsters.iter().enumerate() {
            let at = to_field(m.walker.pos());
            draw_wisp(at, m.color, (player - at).normalize_or_zero(), i as f32 * 2.1, t);
        }
        if self.status != Status::Lost {
            let moving = !self.player.arrived();
            let heading = if moving { self.player.heading() } else { Vec2::ZERO };
            let hop = if self.status == Status::Won { (self.ended * 9.0).sin().abs() * 9.0 } else { 0.0 };
            draw_sapper(player, heading, self.player.progress.min(1.0), self.planted / 0.2, hop, t);
        }

        self.fx.draw();
        self.fx.draw_popups(22.0);
        art::frame_lines(Rect::new(0.0, 0.0, FIELD.x, FIELD.y), 3.0, INK);

        if self.status != Status::Running {
            let k = ease_out(self.ended / 0.6);
            let won = self.status == Status::Won;
            if !won {
                art::rect(0.0, 0.0, FIELD.x, FIELD.y, alpha(INK, 0.45 * k));
            }
            let (line, color) = if won { (tr(S::MazeCleared), FIRE_HOT) } else { (tr(S::SapperDown), pal::RED) };
            banner(line, None, FIELD.x / 2.0, 110.0 + 40.0 * drop_in(self.ended / 0.5), FIELD.x, 48.0, color, k);
        }
        self.fx.draw_flash(FIELD);
    }

    fn shake(&self) -> Vec2 {
        self.fx.offset()
    }

    fn preview_height(&self) -> f32 {
        TILE * 3.0
    }

    fn preview(&self, t: f32, w: f32) {
        // One loop: walk in, plant a charge, back off round the corner, and
        // the blast takes the wisp that wandered into the corridor.
        const LOOP: f32 = 6.4;
        const PLANT: f32 = 0.9;
        const SAFE: f32 = 1.9;
        const BLAST: f32 = PLANT + FUSE;
        const RETURN: f32 = 4.6;
        let tau = t % LOOP;
        let left = w / 2.0 - TILE * 3.0;
        let cell = |c: f32, r: f32| vec2(left + (c + 0.5) * TILE, (r + 0.5) * TILE);
        let first = (-left / TILE).floor() as i32 - 1;
        let last = ((w - left) / TILE).ceil() as i32;
        for r in 0..3 {
            for c in first..=last {
                draw_flagstone(left + c as f32 * TILE, r as f32 * TILE, c, r, t);
            }
        }
        for c in first..=last {
            if c.rem_euclid(2) == 1 {
                draw_pillar(left + c as f32 * TILE, TILE, c.rem_euclid(50) as u32);
            }
        }
        draw_crate(left + TILE * 2.0, 0.0);
        draw_crate(left + TILE * 5.0, 0.0);

        // Sapper: (1,2) -> (3,2), plant, back to (0,2) and up to (0,1); later
        // back to (1,2).
        let (pos, heading, stride) = if tau < PLANT {
            let u = tau / PLANT;
            (cell(1.0 + 2.0 * u, 2.0), Vec2::X, (u * 2.0).fract())
        } else if tau < SAFE {
            let u = (tau - PLANT) / (SAFE - PLANT);
            if u < 0.75 {
                (cell(3.0 - 4.0 * u, 2.0), -Vec2::X, (u * 4.0).fract())
            } else {
                (cell(0.0, 2.0 - (u - 0.75) * 4.0), -Vec2::Y, ((u - 0.75) * 4.0).fract())
            }
        } else if tau < RETURN {
            (cell(0.0, 1.0), Vec2::ZERO, 0.0)
        } else {
            let u = ((tau - RETURN) / 0.6).min(1.0);
            if u < 0.5 {
                (cell(0.0, 1.0 + u * 2.0), Vec2::Y, (u * 2.0).fract())
            } else if u < 1.0 {
                (cell((u - 0.5) * 2.0, 2.0), Vec2::X, ((u - 0.5) * 2.0).fract())
            } else {
                (cell(1.0, 2.0), Vec2::ZERO, 0.0)
            }
        };
        art::glow(pos, 100.0, alpha(hex(0xfff0c0), 0.12));
        if (PLANT..BLAST).contains(&tau) {
            draw_charge(cell(3.0, 2.0), 1.0 - (tau - PLANT) / FUSE, t);
        }
        if (BLAST..BLAST + FLAME_TIME).contains(&tau) {
            for c in 1..=5 {
                draw_flame(cell(c as f32, 2.0), 1.0 - (tau - BLAST) / FLAME_TIME, t);
            }
        }
        let wisp = cell(4.6 + 0.4 * (t * 1.3).sin(), 2.0);
        if tau < BLAST {
            draw_wisp(wisp, pal::MAGENTA, (pos - wisp).normalize_or_zero(), 0.0, t);
        } else if tau > 5.2 {
            let s = ease_back((tau - 5.2) / 0.4);
            draw_wisp(wisp + vec2(0.0, (1.0 - s) * 50.0), pal::MAGENTA, Vec2::ZERO, 0.0, t);
        }
        boom(wisp, (tau - BLAST) / 0.6, pal::MAGENTA, 26.0);
        let squash = (1.0 - (tau - PLANT) / 0.2).clamp(0.0, 1.0) * (tau >= PLANT) as u8 as f32;
        draw_sapper(pos, heading, stride, squash, 0.0, t);
    }

    fn score(&self) -> u32 {
        self.score
    }

    fn status(&self) -> Status {
        self.status
    }

    fn hud_stats(&self, out: &mut Vec<Stat>) {
        out.extend([
            Stat::Count(S::Wisps, self.monsters.len() as u32),
            Stat::Count(S::Charges, (MAX_BOMBS - self.bombs.len()) as u32),
            Stat::Time { secs: self.elapsed, down: false },
        ]);
    }

    fn end_reason(&self, out: &mut String) {
        match self.status {
            Status::Won => fill(out, tr(S::WhyMazeCleared), &[self.elapsed.ceil() as u32]),
            Status::Lost => out.push_str(tr(if self.caught { S::WhyCaught } else { S::WhyOwnBlast })),
            Status::Running => {}
        }
    }}

#[cfg(test)]
mod tests {
    use super::*;

    /// A maze with pillars only, the player at its start and no monsters
    /// near it.
    fn open_maze() -> BombMaze {
        let mut game = BombMaze::new();
        for t in &mut game.tiles {
            if *t == Tile::Crate {
                *t = Tile::Floor;
            }
        }
        game
    }

    fn flame_cells(game: &BombMaze) -> Vec<Cell> {
        let mut cells: Vec<Cell> = game.flames.iter().map(|f| f.0).collect();
        cells.sort_unstable();
        cells
    }

    #[test]
    fn maze_is_13_by_11_with_pillars_on_odd_cells_and_three_monsters() {
        let game = BombMaze::new();
        assert_eq!(game.tiles.len(), 13 * 11);
        for r in 0..ROWS {
            for c in 0..COLS {
                assert_eq!(game.tile((c, r)) == Tile::Pillar, c % 2 == 1 && r % 2 == 1);
            }
        }
        assert_eq!(game.monsters.len(), 3);
        assert!(game.walkable((1, 0)) && game.walkable((0, 1)));
    }

    #[test]
    fn blast_is_a_cross_of_reach_two_stopped_by_pillars_and_the_edge() {
        let mut game = open_maze();
        // (2, 2) has open floor on all four sides.
        game.explode((2, 2));
        let mut expected = vec![(2, 2), (0, 2), (1, 2), (3, 2), (4, 2), (2, 0), (2, 1), (2, 3), (2, 4)];
        expected.sort_unstable();
        assert_eq!(flame_cells(&game), expected);

        let mut game = open_maze();
        // (1, 0) sits above a pillar at (1, 1) and on the top edge.
        game.explode((1, 0));
        let mut expected = vec![(1, 0), (0, 0), (2, 0), (3, 0)];
        expected.sort_unstable();
        assert_eq!(flame_cells(&game), expected);
    }

    #[test]
    fn blast_destroys_the_first_crate_and_goes_no_further() {
        let mut game = open_maze();
        game.tiles[index((3, 2))] = Tile::Crate;
        game.tiles[index((4, 2))] = Tile::Crate;
        game.explode((2, 2));
        assert!(game.tile((3, 2)) == Tile::Floor);
        assert!(game.tile((4, 2)) == Tile::Crate);
        assert!(!flame_cells(&game).contains(&(4, 2)));
        assert_eq!(game.score(), 10);
    }

    #[test]
    fn bomb_explodes_after_two_and_a_half_seconds() {
        let mut game = open_maze();
        game.monsters.clear();
        game.monsters.push(Monster {
            walker: Walker::at((12, 10)),
            color: pal::GREEN,
        });
        game.bombs.push(Bomb { cell: (6, 4), fuse: FUSE });
        let idle = Input::default();
        for _ in 0..24 {
            game.update(0.1, &idle);
        }
        assert_eq!(game.bombs.len(), 1, "still fusing at 2.4 s");
        assert!(game.flames.is_empty());
        for _ in 0..2 {
            game.update(0.1, &idle);
        }
        assert!(game.bombs.is_empty(), "gone by 2.6 s");
        assert!(flame_cells(&game).contains(&(6, 4)));
    }

    #[test]
    fn space_places_a_bomb_under_the_player_and_movement_follows_input() {
        let mut game = open_maze();
        let place = Input {
            action_pressed: true,
            ..Default::default()
        };
        game.update(0.01, &place);
        assert_eq!(game.bombs.len(), 1);
        assert_eq!(game.bombs[0].cell, PLAYER_START);
        let right = Input { dx: 1, ..Default::default() };
        for _ in 0..30 {
            game.update(0.02, &right);
        }
        assert!(game.player.pos().x >= 2.0);
    }

    #[test]
    fn blasting_every_monster_wins() {
        let mut game = open_maze();
        game.player = Walker::at((12, 0));
        game.monsters.clear();
        for cell in [(2, 2), (3, 2), (2, 4)] {
            game.monsters.push(Monster {
                walker: Walker::at(cell),
                color: pal::GREEN,
            });
        }
        game.bombs.push(Bomb { cell: (2, 2), fuse: 0.0 });
        game.update(0.0, &Input::default());
        assert!(game.monsters.is_empty());
        assert_eq!(game.status(), Status::Won);
        assert!(game.score() >= 900);
    }

    #[test]
    fn own_blast_kills_the_player() {
        let mut game = open_maze();
        game.bombs.push(Bomb { cell: (2, 0), fuse: 0.0 });
        game.update(0.0, &Input::default());
        assert_eq!(game.status(), Status::Lost);
    }

    #[test]
    fn touching_a_monster_kills_the_player() {
        let mut game = open_maze();
        game.monsters[0].walker = Walker::at(PLAYER_START);
        game.update(0.0, &Input::default());
        assert_eq!(game.status(), Status::Lost);
    }
}
