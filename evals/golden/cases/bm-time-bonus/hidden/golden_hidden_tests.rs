//! Hidden tests: the time bonus paid for clearing the maze.
use super::*;

/// Score after the last wisp is blasted `elapsed` seconds into the game.
fn win_at(elapsed: f32) -> u32 {
    let mut game = BombMaze::new();
    for t in &mut game.tiles {
        if *t == Tile::Crate {
            *t = Tile::Floor;
        }
    }
    game.player = Walker::at((12, 0));
    game.monsters.clear();
    game.monsters.push(Monster {
        walker: Walker::at((2, 2)),
        color: pal::GREEN,
    });
    game.elapsed = elapsed;
    game.bombs.push(Bomb { cell: (2, 2), fuse: 0.0 });
    game.update(0.0, &Input::default());
    assert_eq!(game.status(), Status::Won);
    game.score()
}

#[test]
fn an_instant_win_pays_the_full_bonus() {
    // 300 for the wisp plus 5 points for each of the 180 par seconds.
    assert_eq!(win_at(0.0), 300 + 900);
}

#[test]
fn a_one_minute_win_keeps_two_thirds_of_the_bonus() {
    assert_eq!(win_at(60.0), 300 + 600);
    assert_eq!(win_at(120.0), 300 + 300);
}

#[test]
fn every_whole_second_left_is_worth_five_points() {
    assert_eq!(win_at(50.0) - win_at(51.0), 5);
    assert_eq!(win_at(150.0) - win_at(160.0), 50);
    // Fractions of a second left are not paid: 79.1 s left counts as 79.
    assert_eq!(win_at(100.9), 300 + 79 * 5);
}

#[test]
fn guard_no_bonus_at_or_past_par_time() {
    assert_eq!(win_at(179.5), 300);
    assert_eq!(win_at(180.0), 300);
    assert_eq!(win_at(400.0), 300);
}
