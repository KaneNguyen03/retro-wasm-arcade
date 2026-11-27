//! Hidden tests: the combo bonus for clearing pairs in quick succession.
use super::*;

/// A board of `pairs` side-by-side pairs plus one spare pair, so the board
/// never empties and always has a move.
fn rack(pairs: usize) -> LinkTiles {
    let mut game = LinkTiles::new();
    game.grid = empty_grid();
    for i in 0..=pairs {
        let (r, c) = slot(i);
        let symbol = (i % SYMBOLS as usize) as u8 + 1;
        game.grid[r][c] = symbol;
        game.grid[r][c + 1] = symbol;
    }
    game.pairs_left = pairs as u32 + 1;
    game
}

fn slot(i: usize) -> Cell {
    (1 + i / 6, 1 + 2 * (i % 6))
}

/// Clears pair `i` and returns the points it paid.
fn clear(game: &mut LinkTiles, i: usize) -> u32 {
    let before = game.score();
    let (r, c) = slot(i);
    game.click((r, c));
    game.click((r, c + 1));
    assert_eq!(game.grid[r][c], 0, "pair {i} should have been cleared");
    game.score() - before
}

fn wait(game: &mut LinkTiles, seconds: f32) {
    let steps = (seconds / 0.1).round() as usize;
    for _ in 0..steps {
        game.update(0.1, &Input::default());
    }
}

#[test]
fn a_pause_ends_the_combo() {
    let mut game = rack(4);
    assert_eq!(clear(&mut game, 0), 20);
    assert_eq!(clear(&mut game, 1), 25);
    wait(&mut game, 3.0);
    assert_eq!(clear(&mut game, 2), 20, "the bonus must be gone after a 3 s pause");
    assert_eq!(clear(&mut game, 3), 25, "and a new combo starts from the bottom");
}

#[test]
fn a_long_combo_is_forgotten_just_after_the_window_closes() {
    let mut game = rack(6);
    for (i, expected) in [20, 25, 30, 35].into_iter().enumerate() {
        assert_eq!(clear(&mut game, i), expected);
    }
    wait(&mut game, 2.6);
    assert_eq!(clear(&mut game, 4), 20);
    assert_eq!(game.score(), 20 + 25 + 30 + 35 + 20);
}

#[test]
fn guard_a_combo_survives_a_pause_inside_the_window() {
    let mut game = rack(3);
    assert_eq!(clear(&mut game, 0), 20);
    assert_eq!(clear(&mut game, 1), 25);
    wait(&mut game, 2.0);
    assert_eq!(clear(&mut game, 2), 30);
}

#[test]
fn guard_the_combo_bonus_stops_growing_at_fifty() {
    let mut game = rack(13);
    let paid: Vec<u32> = (0..13).map(|i| clear(&mut game, i)).collect();
    assert_eq!(paid, vec![20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 70, 70]);
}
