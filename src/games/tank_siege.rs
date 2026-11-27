//! Tank Siege: defend the reactor core at the bottom of a 13x13 arena from
//! waves of four wedge drones that roll in from the top.

use super::{ArcadeGame, Input, Status, TouchControls};
use crate::common::*;
use macroquad::prelude::*;

const N: usize = 13;
const TILE: f32 = 40.0;
const SIZE: f32 = N as f32 * TILE;
/// Half the side of a tank's square body.
const HALF: f32 = 15.0;
const PLAYER_SPEED: f32 = 115.0;
const BULLET_SPEED: f32 = 330.0;
const PLAYER_RELOAD: f32 = 0.42;
const WAVE_SIZE: u32 = 4;
const PLAYER_SPAWN: Vec2 = Vec2::new(4.0 * TILE + TILE / 2.0, 12.0 * TILE + TILE / 2.0);
const ENEMY_SPAWNS: [Vec2; 3] = [
    Vec2::new(TILE / 2.0, TILE / 2.0),
    Vec2::new(6.0 * TILE + TILE / 2.0, TILE / 2.0),
    Vec2::new(12.0 * TILE + TILE / 2.0, TILE / 2.0),
];

/// `.` open, `B` brick, `S` steel, `G` bush, `C` the reactor core.
const MAP: [&str; N] = [
    ".............",
    ".BB..GGG..BB.",
    ".B...GSG...B.",
    "...BB...BB...",
    "GG.B.....B.GG",
    "S...BBSBB...S",
    "..G.......G..",
    ".BB.S.B.S.BB.",
    ".B..B.G.B..B.",
    "....GGGGG....",
    ".BB.......BB.",
    ".B...BBB...B.",
    ".....BCB.....",
];

#[derive(Clone, Copy, PartialEq, Eq)]
enum Tile {
    Open,
    Brick,
    Steel,
    Bush,
    Core,
}

impl Tile {
    fn solid(self) -> bool {
        matches!(self, Tile::Brick | Tile::Steel | Tile::Core)
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Dir {
    Up,
    Down,
    Left,
    Right,
}

impl Dir {
    fn vec(self) -> Vec2 {
        match self {
            Dir::Up => vec2(0.0, -1.0),
            Dir::Down => vec2(0.0, 1.0),
            Dir::Left => vec2(-1.0, 0.0),
            Dir::Right => vec2(1.0, 0.0),
        }
    }

    fn degrees(self) -> f32 {
        match self {
            Dir::Right => 0.0,
            Dir::Down => 90.0,
            Dir::Left => 180.0,
            Dir::Up => 270.0,
        }
    }

    fn vertical(self) -> bool {
        matches!(self, Dir::Up | Dir::Down)
    }

    /// Random heading, biased downwards so drones drift towards the core.
    fn random() -> Dir {
        match rnd_index(10) {
            0..=3 => Dir::Down,
            4..=5 => Dir::Left,
            6..=7 => Dir::Right,
            _ => Dir::Up,
        }
    }
}

type Grid = [[Tile; N]; N];

/// (row, column) of the tile under a point, or `None` outside the arena.
fn tile_at(p: Vec2) -> Option<(usize, usize)> {
    if p.x < 0.0 || p.y < 0.0 || p.x >= SIZE || p.y >= SIZE {
        return None;
    }
    Some(((p.y / TILE) as usize, (p.x / TILE) as usize))
}

/// True when a tank body centred on `pos` is inside the arena and clear of
/// solid tiles.
fn body_fits(grid: &Grid, pos: Vec2) -> bool {
    if pos.x - HALF < 0.0 || pos.y - HALF < 0.0 || pos.x + HALF > SIZE || pos.y + HALF > SIZE {
        return false;
    }
    let (c0, c1) = (((pos.x - HALF) / TILE) as usize, ((pos.x + HALF - 0.01) / TILE) as usize);
    let (r0, r1) = (((pos.y - HALF) / TILE) as usize, ((pos.y + HALF - 0.01) / TILE) as usize);
    (r0..=r1).all(|r| (c0..=c1).all(|c| !grid[r][c].solid()))
}

fn chebyshev(a: Vec2, b: Vec2) -> f32 {
    (a.x - b.x).abs().max((a.y - b.y).abs())
}

/// Moves a tank body `dist` along `dir`, snapping the other axis to the
/// half-tile lattice so bodies line up with corridors. Returns the new
/// position, or `None` when walls or another tank block the way.
fn step(grid: &Grid, pos: Vec2, dir: Dir, dist: f32, others: &[Vec2]) -> Option<Vec2> {
    let snap = |v: f32| (v / (TILE / 2.0)).round() * (TILE / 2.0);
    let moved = pos + dir.vec() * dist;
    let snapped = if dir.vertical() {
        vec2(snap(pos.x), moved.y)
    } else {
        vec2(moved.x, snap(pos.y))
    };
    [snapped, moved].into_iter().find(|&target| {
        body_fits(grid, target)
            && others.iter().all(|&o| {
                let now = chebyshev(pos, o);
                let then = chebyshev(target, o);
                then >= HALF * 2.0 || then >= now
            })
    })
}

struct Enemy {
    pos: Vec2,
    dir: Dir,
    think: f32,
    reload: f32,
}

struct Bullet {
    pos: Vec2,
    dir: Dir,
    from_player: bool,
}

pub struct TankSiege {
    grid: Grid,
    player: Vec2,
    player_dir: Dir,
    reload: f32,
    shield: f32,
    lives: u32,
    enemies: Vec<Enemy>,
    bullets: Vec<Bullet>,
    to_spawn: u32,
    spawn_timer: f32,
    next_spawn: usize,
    wave: u32,
    banner: f32,
    score: u32,
    status: Status,
    clock: f32,
    particles: Particles,
}

impl TankSiege {
    pub fn new() -> Self {
        let mut game = Self {
            grid: [[Tile::Open; N]; N],
            player: PLAYER_SPAWN,
            player_dir: Dir::Up,
            reload: 0.0,
            shield: 0.0,
            lives: 3,
            enemies: Vec::new(),
            bullets: Vec::new(),
            to_spawn: 0,
            spawn_timer: 0.0,
            next_spawn: 0,
            wave: 1,
            banner: 0.0,
            score: 0,
            status: Status::Running,
            clock: 0.0,
            particles: Particles::default(),
        };
        game.reset();
        game
    }

    fn enemy_speed(&self) -> f32 {
        (55.0 + self.wave as f32 * 9.0).min(125.0)
    }

    fn spawn_enemies(&mut self, dt: f32) {
        if self.to_spawn == 0 {
            return;
        }
        self.spawn_timer -= dt;
        if self.spawn_timer > 0.0 {
            return;
        }
        let at = ENEMY_SPAWNS[self.next_spawn % ENEMY_SPAWNS.len()];
        self.next_spawn += 1;
        let clear = chebyshev(at, self.player) >= HALF * 2.0
            && self.enemies.iter().all(|e| chebyshev(at, e.pos) >= HALF * 2.0);
        if clear {
            self.enemies.push(Enemy {
                pos: at,
                dir: Dir::Down,
                think: rnd(0.6, 1.6),
                reload: rnd(0.8, 1.8),
            });
            self.particles.burst(at, pal::MAGENTA, 14, 140.0);
            self.to_spawn -= 1;
            self.spawn_timer = 1.4;
        }
    }

    fn update_player(&mut self, dt: f32, input: &Input) {
        self.reload -= dt;
        self.shield = (self.shield - dt).max(0.0);
        let dir = match (input.dx, input.dy) {
            (-1, _) => Some(Dir::Left),
            (1, _) => Some(Dir::Right),
            (_, -1) => Some(Dir::Up),
            (_, 1) => Some(Dir::Down),
            _ => None,
        };
        if let Some(dir) = dir {
            self.player_dir = dir;
            let others: Vec<Vec2> = self.enemies.iter().map(|e| e.pos).collect();
            if let Some(p) = step(&self.grid, self.player, dir, PLAYER_SPEED * dt, &others) {
                self.player = p;
            }
        }
        if input.action_down && self.reload <= 0.0 {
            self.reload = PLAYER_RELOAD;
            self.bullets.push(Bullet {
                pos: self.player + self.player_dir.vec() * (HALF + 4.0),
                dir: self.player_dir,
                from_player: true,
            });
        }
    }

    fn update_enemies(&mut self, dt: f32) {
        let speed = self.enemy_speed();
        for i in 0..self.enemies.len() {
            let mut others: Vec<Vec2> = vec![self.player];
            others.extend(
                self.enemies
                    .iter()
                    .enumerate()
                    .filter(|(j, _)| *j != i)
                    .map(|(_, e)| e.pos),
            );
            let e = &mut self.enemies[i];
            e.think -= dt;
            match step(&self.grid, e.pos, e.dir, speed * dt, &others) {
                Some(p) if e.think > 0.0 => e.pos = p,
                _ => {
                    e.dir = Dir::random();
                    e.think = rnd(0.5, 2.2);
                }
            }
            e.reload -= dt;
            if e.reload <= 0.0 {
                e.reload = rnd(0.9, 2.3);
                self.bullets.push(Bullet {
                    pos: e.pos + e.dir.vec() * (HALF + 4.0),
                    dir: e.dir,
                    from_player: false,
                });
            }
        }
    }

    fn update_bullets(&mut self, dt: f32) {
        for b in &mut self.bullets {
            b.pos += b.dir.vec() * BULLET_SPEED * dt;
        }

        // Opposing bullets cancel each other.
        let mut dead = vec![false; self.bullets.len()];
        for i in 0..self.bullets.len() {
            for j in (i + 1)..self.bullets.len() {
                let (a, b) = (&self.bullets[i], &self.bullets[j]);
                if a.from_player != b.from_player && a.pos.distance(b.pos) < 9.0 {
                    dead[i] = true;
                    dead[j] = true;
                }
            }
        }

        for (i, b) in self.bullets.iter().enumerate() {
            if dead[i] {
                continue;
            }
            let Some((r, c)) = tile_at(b.pos) else {
                dead[i] = true;
                continue;
            };
            match self.grid[r][c] {
                Tile::Brick => {
                    self.grid[r][c] = Tile::Open;
                    self.particles.burst(b.pos, pal::ORANGE, 10, 130.0);
                    dead[i] = true;
                }
                Tile::Steel => {
                    self.particles.burst(b.pos, pal::WHITE, 4, 80.0);
                    dead[i] = true;
                }
                Tile::Core => {
                    dead[i] = true;
                    if !b.from_player {
                        self.grid[r][c] = Tile::Open;
                        self.particles.burst(b.pos, pal::GREEN, 60, 320.0);
                        self.status = Status::Lost;
                    }
                }
                Tile::Open | Tile::Bush => {}
            }
            if dead[i] {
                continue;
            }
            if b.from_player {
                if let Some(k) = self
                    .enemies
                    .iter()
                    .position(|e| chebyshev(e.pos, b.pos) < HALF + 3.0)
                {
                    let e = self.enemies.swap_remove(k);
                    self.particles.burst(e.pos, pal::MAGENTA, 30, 240.0);
                    self.score += 100;
                    dead[i] = true;
                }
            } else if chebyshev(self.player, b.pos) < HALF + 3.0 {
                dead[i] = true;
                if self.shield <= 0.0 {
                    self.particles.burst(self.player, pal::CYAN, 40, 260.0);
                    self.lives -= 1;
                    if self.lives == 0 {
                        self.status = Status::Lost;
                    } else {
                        self.player = PLAYER_SPAWN;
                        self.player_dir = Dir::Up;
                        self.shield = 2.5;
                    }
                }
            }
        }

        let mut flags = dead.into_iter();
        self.bullets.retain(|_| !flags.next().unwrap_or(false));
    }
}

fn draw_tile(tile: Tile, x: f32, y: f32, clock: f32) {
    match tile {
        Tile::Open | Tile::Bush => {}
        Tile::Brick => {
            draw_rectangle(x + 1.0, y + 1.0, TILE - 2.0, TILE - 2.0, shade(pal::ORANGE, 0.30));
            draw_rectangle_lines(x + 1.0, y + 1.0, TILE - 2.0, TILE - 2.0, 3.0, pal::ORANGE);
            draw_line(x + 1.0, y + TILE / 2.0, x + TILE - 1.0, y + TILE / 2.0, 1.5, pal::ORANGE);
            draw_line(x + 13.0, y + 1.0, x + 13.0, y + TILE / 2.0, 1.5, pal::ORANGE);
            draw_line(x + 27.0, y + TILE / 2.0, x + 27.0, y + TILE - 1.0, 1.5, pal::ORANGE);
        }
        Tile::Steel => {
            draw_rectangle(x + 1.0, y + 1.0, TILE - 2.0, TILE - 2.0, shade(pal::STONE, 0.55));
            draw_rectangle_lines(x + 1.0, y + 1.0, TILE - 2.0, TILE - 2.0, 3.0, pal::WHITE);
            for (dx, dy) in [(9.0, 9.0), (31.0, 9.0), (9.0, 31.0), (31.0, 31.0)] {
                draw_circle(x + dx, y + dy, 2.5, pal::WHITE);
            }
            draw_poly_lines(x + TILE / 2.0, y + TILE / 2.0, 4, 8.0, 0.0, 1.5, pal::WHITE);
        }
        Tile::Core => {
            let (cx, cy) = (x + TILE / 2.0, y + TILE / 2.0);
            let pulse = 0.6 + 0.4 * (clock * 4.0).sin();
            draw_circle(cx, cy, 18.0, shade(pal::GREEN, 0.18));
            draw_circle_lines(cx, cy, 18.0, 2.0, pal::GREEN);
            draw_poly_lines(cx, cy, 4, 13.0, clock * 60.0, 2.0, pal::GREEN);
            draw_poly(cx, cy, 4, 7.0, -clock * 90.0, alpha(pal::WHITE, pulse));
        }
    }
}

fn draw_player(pos: Vec2, dir: Dir, shield: f32, clock: f32) {
    let body = if shield > 0.0 && (clock * 14.0).sin() > 0.0 {
        pal::WHITE
    } else {
        pal::CYAN
    };
    draw_poly(pos.x, pos.y, 8, HALF + 1.0, 22.5, shade(body, 0.28));
    draw_poly_lines(pos.x, pos.y, 8, HALF + 1.0, 22.5, 2.5, body);
    let muzzle = pos + dir.vec() * (HALF + 6.0);
    draw_line(pos.x, pos.y, muzzle.x, muzzle.y, 5.0, body);
    draw_circle(pos.x, pos.y, 6.0, pal::WHITE);
    if shield > 0.0 {
        draw_circle_lines(pos.x, pos.y, HALF + 7.0, 1.5, alpha(pal::WHITE, 0.6));
    }
}

fn draw_enemy(pos: Vec2, dir: Dir) {
    draw_poly(pos.x, pos.y, 3, HALF + 4.0, dir.degrees(), shade(pal::MAGENTA, 0.30));
    draw_poly_lines(pos.x, pos.y, 3, HALF + 4.0, dir.degrees(), 2.5, pal::MAGENTA);
    let muzzle = pos + dir.vec() * (HALF + 6.0);
    draw_line(pos.x, pos.y, muzzle.x, muzzle.y, 4.0, pal::RED);
    draw_circle(pos.x, pos.y, 4.5, pal::YELLOW);
}

impl ArcadeGame for TankSiege {
    fn id(&self) -> &'static str {
        "tank_siege"
    }

    fn title(&self) -> &'static str {
        "TANK SIEGE"
    }

    fn accent(&self) -> Color {
        pal::GREEN
    }

    fn controls_hint(&self) -> [&'static str; 2] {
        ["WASD / ARROWS: drive", "SPACE: fire, guard the core"]
    }

    fn touch_hint(&self) -> [&'static str; 2] {
        ["D-PAD: drive", "FIRE button, guard the core"]
    }

    fn touch_controls(&self) -> TouchControls {
        TouchControls::Pad
    }

    fn layout(&mut self, _portrait: bool) -> Vec2 {
        vec2(SIZE, SIZE)
    }

    fn reset(&mut self) {
        for (r, row) in MAP.iter().enumerate() {
            for (c, ch) in row.bytes().enumerate() {
                self.grid[r][c] = match ch {
                    b'B' => Tile::Brick,
                    b'S' => Tile::Steel,
                    b'G' => Tile::Bush,
                    b'C' => Tile::Core,
                    _ => Tile::Open,
                };
            }
        }
        self.player = PLAYER_SPAWN;
        self.player_dir = Dir::Up;
        self.reload = 0.0;
        self.shield = 2.0;
        self.lives = 3;
        self.enemies.clear();
        self.bullets.clear();
        self.to_spawn = WAVE_SIZE;
        self.spawn_timer = 0.8;
        self.next_spawn = 0;
        self.wave = 1;
        self.banner = 2.0;
        self.score = 0;
        self.status = Status::Running;
        self.particles.clear();
    }

    fn update(&mut self, dt: f32, input: &Input) {
        self.clock += dt;
        self.particles.update(dt);
        self.banner = (self.banner - dt).max(0.0);
        if self.status != Status::Running {
            return;
        }
        self.spawn_enemies(dt);
        self.update_player(dt, input);
        self.update_enemies(dt);
        self.update_bullets(dt);

        if self.status == Status::Running && self.to_spawn == 0 && self.enemies.is_empty() {
            self.wave += 1;
            self.score += 250;
            self.to_spawn = WAVE_SIZE;
            self.spawn_timer = 1.5;
            self.banner = 2.0;
        }
    }

    fn draw(&self) {
        draw_rectangle(0.0, 0.0, SIZE, SIZE, pal::PANEL);
        for i in 1..N {
            let p = i as f32 * TILE;
            draw_line(p, 0.0, p, SIZE, 1.0, alpha(pal::GRID, 0.6));
            draw_line(0.0, p, SIZE, p, 1.0, alpha(pal::GRID, 0.6));
        }
        for r in 0..N {
            for c in 0..N {
                draw_tile(self.grid[r][c], c as f32 * TILE, r as f32 * TILE, self.clock);
            }
        }

        if self.status == Status::Running || self.lives > 0 {
            draw_player(self.player, self.player_dir, self.shield, self.clock);
        }
        for e in &self.enemies {
            draw_enemy(e.pos, e.dir);
        }
        for b in &self.bullets {
            let c = if b.from_player { pal::CYAN } else { pal::RED };
            draw_circle(b.pos.x, b.pos.y, 4.0, c);
            draw_circle(b.pos.x, b.pos.y, 2.0, pal::WHITE);
        }

        // Bush cover is drawn last so it hides whatever drives under it.
        for r in 0..N {
            for c in 0..N {
                if self.grid[r][c] == Tile::Bush {
                    let (x, y) = (c as f32 * TILE, r as f32 * TILE);
                    for (dx, dy, rad) in [(11.0, 12.0, 11.0), (28.0, 14.0, 12.0), (14.0, 28.0, 12.0), (29.0, 29.0, 10.0)] {
                        draw_circle(x + dx, y + dy, rad, alpha(shade(pal::GREEN, 0.45), 0.92));
                        draw_circle_lines(x + dx, y + dy, rad, 1.5, alpha(pal::GREEN, 0.9));
                    }
                }
            }
        }

        self.particles.draw();
        draw_rectangle_lines(0.0, 0.0, SIZE, SIZE, 4.0, pal::GREEN);

        if self.banner > 0.0 && self.status == Status::Running {
            text_center(
                &format!("WAVE {}", self.wave),
                SIZE / 2.0,
                SIZE / 2.0,
                56.0,
                alpha(pal::GREEN, self.banner.min(1.0)),
            );
        }
    }

    fn score(&self) -> u32 {
        self.score
    }

    fn status(&self) -> Status {
        self.status
    }

    fn hud_line(&self) -> String {
        format!(
            "WAVE {}  LIVES {}  FOES {}",
            self.wave,
            self.lives,
            self.to_spawn as usize + self.enemies.len()
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tile_center(row: usize, col: usize) -> Vec2 {
        vec2(col as f32 * TILE + TILE / 2.0, row as f32 * TILE + TILE / 2.0)
    }

    fn find(game: &TankSiege, tile: Tile) -> (usize, usize) {
        for r in 0..N {
            for c in 0..N {
                if game.grid[r][c] == tile {
                    return (r, c);
                }
            }
        }
        panic!("map has no such tile");
    }

    fn shoot_at(game: &mut TankSiege, row: usize, col: usize, from_player: bool) {
        game.bullets.push(Bullet {
            pos: tile_center(row, col),
            dir: Dir::Up,
            from_player,
        });
        game.update_bullets(0.0);
    }

    #[test]
    fn map_is_13_by_13_with_one_core_on_the_bottom_row() {
        assert!(MAP.iter().all(|row| row.len() == N));
        let cores: usize = MAP.iter().map(|r| r.matches('C').count()).sum();
        assert_eq!(cores, 1);
        assert!(MAP[N - 1].contains('C'));
    }

    #[test]
    fn bullets_break_brick_but_not_steel() {
        let mut game = TankSiege::new();
        let (br, bc) = find(&game, Tile::Brick);
        shoot_at(&mut game, br, bc, true);
        assert!(game.grid[br][bc] == Tile::Open);
        assert!(game.bullets.is_empty());

        let (sr, sc) = find(&game, Tile::Steel);
        shoot_at(&mut game, sr, sc, true);
        assert!(game.grid[sr][sc] == Tile::Steel);
        assert!(game.bullets.is_empty());
    }

    #[test]
    fn bullets_fly_through_bush() {
        let mut game = TankSiege::new();
        let (r, c) = find(&game, Tile::Bush);
        shoot_at(&mut game, r, c, true);
        assert_eq!(game.bullets.len(), 1);
    }

    #[test]
    fn enemy_fire_on_the_core_ends_the_game_but_friendly_fire_does_not() {
        let mut game = TankSiege::new();
        let (r, c) = find(&game, Tile::Core);
        shoot_at(&mut game, r, c, true);
        assert_eq!(game.status(), Status::Running);
        shoot_at(&mut game, r, c, false);
        assert_eq!(game.status(), Status::Lost);
    }

    #[test]
    fn shooting_an_enemy_scores_and_removes_it() {
        let mut game = TankSiege::new();
        game.enemies.push(Enemy {
            pos: tile_center(0, 3),
            dir: Dir::Down,
            think: 1.0,
            reload: 1.0,
        });
        shoot_at(&mut game, 0, 3, true);
        assert!(game.enemies.is_empty());
        assert_eq!(game.score(), 100);
    }

    #[test]
    fn three_hits_cost_all_lives() {
        let mut game = TankSiege::new();
        game.shield = 0.0;
        for expected in [Status::Running, Status::Running, Status::Lost] {
            game.shield = 0.0;
            game.bullets.push(Bullet {
                pos: game.player,
                dir: Dir::Down,
                from_player: false,
            });
            game.update_bullets(0.0);
            assert_eq!(game.status(), expected);
        }
        assert_eq!(game.lives, 0);
    }

    #[test]
    fn tanks_are_stopped_by_walls_and_the_arena_edge() {
        let game = TankSiege::new();
        // Player spawn is on the bottom row: it cannot drive further down.
        assert_eq!(step(&game.grid, PLAYER_SPAWN, Dir::Down, 10.0, &[]), None);
        // The tile to its right is brick.
        assert!(game.grid[12][5] == Tile::Brick);
        assert_eq!(step(&game.grid, PLAYER_SPAWN, Dir::Right, 10.0, &[]), None);
        assert!(step(&game.grid, PLAYER_SPAWN, Dir::Up, 10.0, &[]).is_some());
    }

    #[test]
    fn a_wave_spawns_four_enemies_from_the_top_row() {
        let mut game = TankSiege::new();
        // Enemies drive off their spawn point, which frees it for the next.
        for _ in 0..400 {
            game.spawn_enemies(0.05);
            game.update_enemies(0.05);
        }
        assert_eq!(game.enemies.len(), WAVE_SIZE as usize);
        assert_eq!(game.to_spawn, 0);
        assert!(ENEMY_SPAWNS.iter().all(|p| p.y < TILE), "spawn points are on the top row");
    }
}
