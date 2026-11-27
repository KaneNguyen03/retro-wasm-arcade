//! Hidden tests: points paid for each row of the flock.
use super::*;

/// Points paid for destroying the creature at (`row`, `col`) of a new flock.
fn points_for(row: usize, col: usize) -> u32 {
    let mut game = StarFlock::new();
    game.fire_timer = 10.0;
    game.spore_timer = 1000.0;
    let index = game
        .enemies
        .iter()
        .position(|e| e.row == row && e.col == col)
        .expect("creature in the flock");
    let target = game.enemy_pos(&game.enemies[index]);
    game.beams.push(Beam {
        pos: target,
        vel: Vec2::ZERO,
    });
    game.update(0.0, &Input::default());
    assert_eq!(game.enemies.len(), 23);
    game.score()
}

#[test]
fn the_top_row_pays_most_and_the_bottom_row_least() {
    assert_eq!(points_for(0, 0), 120);
    assert_eq!(points_for(3, 0), 60);
    assert_eq!(points_for(0, 5), 120);
    assert_eq!(points_for(3, 5), 60);
}

#[test]
fn the_middle_rows_step_down_by_twenty() {
    assert_eq!(points_for(1, 2), 100);
    assert_eq!(points_for(2, 2), 80);
}

#[test]
fn rows_further_from_the_glider_are_always_worth_more() {
    let by_row: Vec<u32> = (0..FLOCK_ROWS).map(|row| points_for(row, 3)).collect();
    assert!(by_row.windows(2).all(|w| w[0] > w[1]), "points by row, top first: {by_row:?}");
}
