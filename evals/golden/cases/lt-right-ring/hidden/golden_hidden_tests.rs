//! Hidden tests: links that have to run round the outside of the board.
use super::*;

/// Padded grid from rows of text: `.` is empty, anything else is a tile.
fn board(rows: &[&str]) -> Grid {
    let width = rows[0].len();
    let mut grid = vec![vec![0u8; width + 2]];
    for row in rows {
        let mut line = vec![0u8];
        line.extend(row.bytes().map(|b| if b == b'.' { 0 } else { b }));
        line.push(0);
        grid.push(line);
    }
    grid.push(vec![0u8; width + 2]);
    grid
}

fn at(row: usize, col: usize) -> Cell {
    (row + 1, col + 1)
}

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
fn a_pair_in_the_last_column_links_round_the_right_side() {
    let grid = board(&["BA", "CD", "EA"]);
    let path = can_link(&grid, at(0, 1), at(2, 1)).expect("path round the right side");
    assert_valid(&grid, &path, at(0, 1), at(2, 1));
    let last_col = grid[0].len() - 1;
    assert!(path.iter().any(|&(_, c)| c == last_col));
    assert_eq!(path.len(), 5);
}

#[test]
fn left_and_right_sides_behave_the_same() {
    let left = board(&["AB", "CD", "AE"]);
    let right = board(&["BA", "DC", "EA"]);
    let l = can_link(&left, at(0, 0), at(2, 0)).expect("left side");
    let r = can_link(&right, at(0, 1), at(2, 1)).expect("right side");
    assert_eq!(l.len(), r.len());
    assert!(has_move(&left));
    assert!(has_move(&right), "the right-hand pair is a legal move");
}

#[test]
fn a_full_size_board_clears_a_pair_round_its_right_edge() {
    let mut game = LinkTiles::new();
    game.grid = empty_grid();
    // Column 12 holds 7, 9, 7; column 11 walls the pair in from the left.
    for (r, c, s) in [(3, 12, 7), (4, 12, 9), (5, 12, 7), (3, 11, 1), (4, 11, 2), (5, 11, 3)] {
        game.grid[r][c] = s;
    }
    game.grid[8][1] = 4;
    game.grid[8][2] = 4;
    game.pairs_left = 10;
    game.click((3, 12));
    game.click((5, 12));
    assert_eq!(game.grid[3][12], 0);
    assert_eq!(game.grid[5][12], 0);
    assert_eq!(game.pairs_left, 9);
    assert_eq!(game.score(), 20);
}

#[test]
fn guard_top_bottom_and_left_sides_still_link() {
    let top = board(&["AXA", "XXX"]);
    assert!(can_link(&top, at(0, 0), at(0, 2)).is_some());
    let bottom = board(&["XXX", "AXA"]);
    assert!(can_link(&bottom, at(1, 0), at(1, 2)).is_some());
    let left = board(&["AB", "CD", "AE"]);
    assert!(can_link(&left, at(0, 0), at(2, 0)).is_some());
}
