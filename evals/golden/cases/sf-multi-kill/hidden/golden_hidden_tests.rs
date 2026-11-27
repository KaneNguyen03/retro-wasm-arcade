//! Hidden tests: several creatures destroyed in the same frame.
use super::*;

/// Destroys the creatures at the given flock indices in a single frame and
/// returns the game afterwards.
fn destroy(indices: &[usize]) -> StarFlock {
    let mut game = StarFlock::new();
    game.fire_timer = 10.0;
    game.spore_timer = 1000.0;
    for &i in indices {
        let target = game.enemy_pos(&game.enemies[i]);
        game.beams.push(Beam {
            pos: target,
            vel: Vec2::ZERO,
        });
    }
    game.update(0.0, &Input::default());
    game
}

fn slots(game: &StarFlock) -> Vec<(usize, usize)> {
    let mut out: Vec<(usize, usize)> = game.enemies.iter().map(|e| (e.row, e.col)).collect();
    out.sort_unstable();
    out
}

fn all_but(gone: &[(usize, usize)]) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    for row in 0..FLOCK_ROWS {
        for col in 0..FLOCK_COLS {
            if !gone.contains(&(row, col)) {
                out.push((row, col));
            }
        }
    }
    out
}

#[test]
fn first_and_last_creature_can_die_in_the_same_frame() {
    let game = destroy(&[0, 23]);
    assert_eq!(slots(&game), all_but(&[(0, 0), (3, 5)]));
    assert_eq!(game.score(), 120 + 60);
    assert!(game.beams.is_empty());
}

#[test]
fn a_triple_shot_can_take_three_at_once() {
    let game = destroy(&[5, 22, 23]);
    assert_eq!(slots(&game), all_but(&[(0, 5), (3, 4), (3, 5)]));
    assert_eq!(game.score(), 120 + 60 + 60);
}

#[test]
fn the_whole_bottom_row_can_go_in_one_frame() {
    let game = destroy(&[18, 19, 20, 21, 22, 23]);
    assert_eq!(game.enemies.len(), 18);
    assert!(game.enemies.iter().all(|e| e.row < 3));
    assert_eq!(game.score(), 6 * 60);
    assert_eq!(game.status(), Status::Running);
}

#[test]
fn guard_neighbours_at_the_front_of_the_flock() {
    let game = destroy(&[0, 1]);
    assert_eq!(slots(&game), all_but(&[(0, 0), (0, 1)]));
    let game = destroy(&[7]);
    assert_eq!(slots(&game), all_but(&[(1, 1)]));
}
