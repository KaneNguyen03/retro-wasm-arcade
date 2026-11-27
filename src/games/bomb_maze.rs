//! Bomb Maze: a sapper bot plants pulse charges in a 13x11 maze of fixed
//! pillars and random crates. Blast all three wisps without being caught by
//! them or by your own explosion.

use super::{ArcadeGame, Input, Status, TouchControls};
use crate::common::*;
use macroquad::prelude::*;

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
    score: u32,
    status: Status,
    particles: Particles,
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

impl BombMaze {
    pub fn new() -> Self {
        let mut game = Self {
            tiles: Vec::new(),
            player: Walker::at(PLAYER_START),
            monsters: Vec::new(),
            bombs: Vec::new(),
            flames: Vec::new(),
            elapsed: 0.0,
            score: 0,
            status: Status::Running,
            particles: Particles::default(),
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
                    self.particles.burst(center(c), pal::ORANGE, 14, 170.0);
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
        }
        self.particles.burst(center(origin), pal::YELLOW, 30, 260.0);
    }

    fn update_player(&mut self, dt: f32, input: &Input) {
        if input.action_pressed && self.bombs.len() < MAX_BOMBS {
            let cell = self.player.standing_on();
            if self.bombs.iter().all(|b| b.cell != cell) {
                self.bombs.push(Bomb { cell, fuse: FUSE });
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
            let open: Vec<Cell> = STEPS
                .iter()
                .map(|s| (here.0 + s.0, here.1 + s.1))
                .filter(|&c| self.walkable(c))
                .collect();
            // Wander: any open neighbour, turning back only at dead ends.
            let onward: Vec<Cell> = open.iter().copied().filter(|&c| c != back).collect();
            let choice = if !onward.is_empty() && !chance(0.1) {
                Some(onward[rnd_index(onward.len())])
            } else if !open.is_empty() {
                Some(open[rnd_index(open.len())])
            } else {
                None
            };
            if let Some(to) = choice {
                self.monsters[i].walker.go(to);
            }
        }
    }
}

fn draw_wisp(p: Vec2, color: Color, t: f32) {
    draw_poly(p.x, p.y, 5, 17.0, t * 140.0, alpha(color, 0.35));
    draw_poly_lines(p.x, p.y, 5, 17.0, -t * 90.0, 2.0, color);
    draw_circle(p.x, p.y, 10.0, shade(color, 0.5));
    for s in [-1.0, 1.0] {
        draw_circle(p.x + s * 4.5, p.y - 2.0, 3.0, pal::WHITE);
        draw_circle(p.x + s * 4.5, p.y - 1.0, 1.4, pal::BG);
    }
}

fn draw_sapper(p: Vec2, t: f32) {
    draw_line(p.x, p.y - 12.0, p.x, p.y - 19.0, 2.0, pal::CYAN);
    draw_circle(p.x, p.y - 19.0, 2.5, if (t * 6.0).sin() > 0.0 { pal::RED } else { pal::YELLOW });
    draw_rectangle(p.x - 13.0, p.y - 12.0, 26.0, 26.0, shade(pal::CYAN, 0.3));
    draw_rectangle_lines(p.x - 13.0, p.y - 12.0, 26.0, 26.0, 4.0, pal::CYAN);
    draw_rectangle(p.x - 8.0, p.y - 6.0, 16.0, 6.0, pal::WHITE);
    draw_rectangle(p.x - 9.0, p.y + 14.0, 6.0, 4.0, pal::CYAN);
    draw_rectangle(p.x + 3.0, p.y + 14.0, 6.0, 4.0, pal::CYAN);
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
        self.score = 0;
        self.status = Status::Running;
        self.particles.clear();
    }

    fn update(&mut self, dt: f32, input: &Input) {
        self.particles.update(dt);
        for flame in &mut self.flames {
            flame.1 -= dt;
        }
        self.flames.retain(|f| f.1 > 0.0);
        if self.status != Status::Running {
            return;
        }
        self.elapsed += dt;

        self.update_player(dt, input);
        self.update_monsters(dt);

        for b in &mut self.bombs {
            b.fuse -= dt;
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
                self.particles.burst(to_field(m.walker.pos()), m.color, 36, 260.0);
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
            self.particles.burst(to_field(player_pos), pal::CYAN, 50, 300.0);
            self.status = Status::Lost;
        } else if self.monsters.is_empty() {
            self.score += (PAR_TIME - self.elapsed).max(0.0) as u32 * 5;
            self.status = Status::Won;
        }
    }

    fn draw(&self) {
        draw_rectangle(0.0, 0.0, FIELD.x, FIELD.y, pal::PANEL);
        for r in 0..ROWS {
            for c in 0..COLS {
                let (x, y) = (c as f32 * TILE, r as f32 * TILE);
                match self.tile((c, r)) {
                    Tile::Floor => {
                        draw_rectangle_lines(x, y, TILE, TILE, 1.0, alpha(pal::GRID, 0.7));
                    }
                    Tile::Pillar => {
                        draw_rectangle(x + 2.0, y + 2.0, TILE - 4.0, TILE - 4.0, shade(pal::PURPLE, 0.35));
                        draw_rectangle_lines(x + 2.0, y + 2.0, TILE - 4.0, TILE - 4.0, 3.0, pal::PURPLE);
                        draw_poly_lines(x + TILE / 2.0, y + TILE / 2.0, 4, 10.0, 0.0, 2.0, pal::PURPLE);
                    }
                    Tile::Crate => {
                        draw_rectangle(x + 4.0, y + 4.0, TILE - 8.0, TILE - 8.0, shade(pal::ORANGE, 0.28));
                        draw_rectangle_lines(x + 4.0, y + 4.0, TILE - 8.0, TILE - 8.0, 3.0, pal::ORANGE);
                        draw_line(x + 6.0, y + 6.0, x + TILE - 6.0, y + TILE - 6.0, 1.5, pal::ORANGE);
                        draw_line(x + TILE - 6.0, y + 6.0, x + 6.0, y + TILE - 6.0, 1.5, pal::ORANGE);
                    }
                }
            }
        }

        for b in &self.bombs {
            let p = center(b.cell);
            let left = (b.fuse / FUSE).clamp(0.0, 1.0);
            // The pulse quickens as the fuse runs down.
            let pulse = 1.0 + 0.14 * ((1.0 - left) * (1.0 - left) * 40.0).sin();
            draw_poly(p.x, p.y, 6, 13.0 * pulse, 30.0, shade(pal::RED, 0.45));
            draw_poly_lines(p.x, p.y, 6, 13.0 * pulse, 30.0, 2.5, pal::RED);
            draw_circle(p.x, p.y, 4.0, pal::YELLOW);
            draw_rectangle(p.x - 16.0, p.y + 17.0, 32.0 * left, 3.0, pal::YELLOW);
        }

        for (cell, ttl) in &self.flames {
            let p = center(*cell);
            let k = ttl / FLAME_TIME;
            let half = TILE / 2.0 - 2.0;
            draw_rectangle(p.x - half, p.y - half, half * 2.0, half * 2.0, alpha(pal::ORANGE, 0.75 * k));
            draw_rectangle(p.x - half * 0.6, p.y - half * 0.6, half * 1.2, half * 1.2, alpha(pal::YELLOW, k));
            draw_rectangle(p.x - half * 0.25, p.y - half * 0.25, half * 0.5, half * 0.5, alpha(pal::WHITE, k));
        }

        for m in &self.monsters {
            draw_wisp(to_field(m.walker.pos()), m.color, self.elapsed);
        }
        if self.status != Status::Lost {
            draw_sapper(to_field(self.player.pos()), self.elapsed);
        }

        self.particles.draw();
        draw_rectangle_lines(0.0, 0.0, FIELD.x, FIELD.y, 4.0, pal::ORANGE);
    }

    fn score(&self) -> u32 {
        self.score
    }

    fn status(&self) -> Status {
        self.status
    }

    fn hud_line(&self) -> String {
        format!(
            "WISPS {}  CHARGES {}  {:.0}s",
            self.monsters.len(),
            MAX_BOMBS - self.bombs.len(),
            self.elapsed
        )
    }
}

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
