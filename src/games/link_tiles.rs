//! Link Tiles: clear an 8x12 board by picking two matching glyphs that can be
//! joined by a path of at most three straight segments through empty cells.
//!
//! The board is stored with a one-cell empty ring around it, so paths may
//! leave the board and run along its outside.

use super::{ArcadeGame, Input, Status, TouchControls};
use crate::common::*;
use macroquad::prelude::*;

pub const ROWS: usize = 8;
pub const COLS: usize = 12;
const SYMBOLS: u8 = 16;
const CELL: f32 = 52.0;
const TIME_LIMIT: f32 = 300.0;
const LASER_TIME: f32 = 0.32;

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
    symbols.sort_unstable();
    for &(r, c) in &cells {
        grid[r][c] = 0;
    }
    let inner_cols = grid[0].len() - 2;
    for (i, &sym) in symbols.iter().enumerate() {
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
    particles: Particles,
}

fn symbol_color(symbol: u8) -> Color {
    [pal::CYAN, pal::MAGENTA, pal::YELLOW, pal::GREEN][((symbol - 1) / 4) as usize % 4]
}

fn draw_glyph(symbol: u8, p: Vec2) {
    let c = symbol_color(symbol);
    match (symbol - 1) % 4 {
        0 => {
            draw_circle_lines(p.x, p.y, 14.0, 4.0, c);
            draw_circle(p.x, p.y, 5.0, c);
        }
        1 => {
            draw_poly(p.x, p.y + 3.0, 3, 17.0, 270.0, c);
            draw_poly(p.x, p.y + 3.0, 3, 6.0, 270.0, pal::BG);
        }
        2 => {
            draw_poly_lines(p.x, p.y, 4, 16.0, 0.0, 4.0, c);
            draw_line(p.x - 9.0, p.y, p.x + 9.0, p.y, 3.0, c);
        }
        _ => {
            draw_poly_lines(p.x, p.y, 6, 16.0, 0.0, 3.0, c);
            draw_poly(p.x, p.y, 6, 8.0, 30.0, c);
        }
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
            particles: Particles::default(),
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
            return;
        };

        let symbol = self.grid[cell.0][cell.1];
        self.grid[first.0][first.1] = 0;
        self.grid[cell.0][cell.1] = 0;
        self.selected = None;
        self.pairs_left -= 1;
        self.combo = if self.combo_timer > 0.0 { self.combo + 1 } else { 0 };
        self.combo_timer = 2.5;
        self.score += 20 + 5 * self.combo.min(10);
        for end in [first, cell] {
            self.particles.burst(self.center(end), symbol_color(symbol), 14, 170.0);
        }
        self.lasers.push(Laser {
            path,
            symbol,
            age: 0.0,
        });

        if self.pairs_left == 0 {
            self.score += self.time_left.max(0.0) as u32 * 5;
            self.status = Status::Won;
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
        "LINK TILES"
    }

    fn accent(&self) -> Color {
        pal::MAGENTA
    }

    fn controls_hint(&self) -> [&'static str; 2] {
        ["CLICK two matching tiles", "Path may turn twice at most"]
    }

    fn touch_hint(&self) -> [&'static str; 2] {
        ["TAP two matching tiles", "Path may turn twice at most"]
    }

    fn touch_controls(&self) -> TouchControls {
        TouchControls::Pointer
    }

    fn layout(&mut self, portrait: bool) -> Vec2 {
        self.portrait = portrait;
        let (w, h) = ((COLS + 2) as f32 * CELL, (ROWS + 2) as f32 * CELL);
        if portrait {
            vec2(h, w)
        } else {
            vec2(w, h)
        }
    }

    fn reset(&mut self) {
        let portrait = self.portrait;
        *self = Self::new();
        self.portrait = portrait;
    }

    fn update(&mut self, dt: f32, input: &Input) {
        self.particles.update(dt);
        for laser in &mut self.lasers {
            laser.age += dt;
        }
        self.lasers.retain(|l| l.age < LASER_TIME);
        self.notice = (self.notice - dt).max(0.0);
        self.miss = (self.miss - dt).max(0.0);
        self.combo_timer = (self.combo_timer - dt).max(0.0);
        if self.status != Status::Running {
            return;
        }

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
            }
        }
    }

    fn draw(&self) {
        let field = if self.portrait {
            vec2((ROWS + 2) as f32, (COLS + 2) as f32) * CELL
        } else {
            vec2((COLS + 2) as f32, (ROWS + 2) as f32) * CELL
        };
        draw_rectangle(0.0, 0.0, field.x, field.y, pal::PANEL);

        let tile = |cell: Cell, symbol: u8, lit: bool| {
            let p = self.center(cell);
            let half = CELL / 2.0 - 3.0;
            let edge = if lit { pal::WHITE } else { alpha(symbol_color(symbol), 0.45) };
            let fill = if lit { shade(symbol_color(symbol), 0.35) } else { pal::BG };
            draw_rectangle(p.x - half, p.y - half, half * 2.0, half * 2.0, fill);
            draw_rectangle_lines(p.x - half, p.y - half, half * 2.0, half * 2.0, if lit { 5.0 } else { 3.0 }, edge);
            draw_glyph(symbol, p);
        };

        for r in 1..=ROWS {
            for c in 1..=COLS {
                let symbol = self.grid[r][c];
                if symbol != 0 {
                    tile((r, c), symbol, self.selected == Some((r, c)));
                }
            }
        }

        // Cleared pairs stay visible while their laser is drawn.
        for laser in &self.lasers {
            let fade = 1.0 - laser.age / LASER_TIME;
            let color = symbol_color(laser.symbol);
            if let (Some(&a), Some(&b)) = (laser.path.first(), laser.path.last()) {
                tile(a, laser.symbol, true);
                tile(b, laser.symbol, true);
            }
            for pair in laser.path.windows(2) {
                let (a, b) = (self.center(pair[0]), self.center(pair[1]));
                draw_line(a.x, a.y, b.x, b.y, 9.0, alpha(color, 0.45 * fade));
                draw_line(a.x, a.y, b.x, b.y, 3.0, alpha(pal::WHITE, fade));
            }
        }

        self.particles.draw();

        // Time bar along the top edge of the ring.
        let frac = self.time_left / TIME_LIMIT;
        let bar = if frac < 0.2 { pal::RED } else { pal::MAGENTA };
        draw_rectangle(0.0, 0.0, field.x * frac, 6.0, bar);

        if self.combo > 0 && self.combo_timer > 0.0 {
            text_center(
                &format!("COMBO x{}", self.combo + 1),
                field.x / 2.0,
                34.0,
                26.0,
                alpha(pal::YELLOW, self.combo_timer.min(1.0)),
            );
        }
        if self.notice > 0.0 {
            text_center(
                "NO MOVES LEFT - RESHUFFLED",
                field.x / 2.0,
                field.y - 16.0,
                24.0,
                alpha(pal::CYAN, self.notice.min(1.0)),
            );
        }
        if self.miss > 0.0 {
            draw_rectangle_lines(0.0, 0.0, field.x, field.y, 6.0, alpha(pal::RED, self.miss * 3.0));
        }
    }

    fn score(&self) -> u32 {
        self.score
    }

    fn status(&self) -> Status {
        self.status
    }

    fn hud_line(&self) -> String {
        format!("PAIRS LEFT {}  {:.0}s", self.pairs_left, self.time_left.ceil())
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
    fn running_out_of_time_loses() {
        let mut game = LinkTiles::new();
        game.time_left = 0.01;
        game.update(0.02, &Input::default());
        assert_eq!(game.status(), Status::Lost);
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
