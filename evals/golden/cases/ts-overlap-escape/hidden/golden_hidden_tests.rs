//! Hidden tests: two tank bodies that already overlap.
use super::*;

fn open_arena() -> Grid {
    [[Tile::Open; N]; N]
}

const SPOT: Vec2 = Vec2::new(260.0, 260.0);

#[test]
fn overlapping_tanks_may_drive_apart_but_not_further_in() {
    let grid = open_arena();
    let other = SPOT + vec2(10.0, 0.0);
    let moved = step(&grid, SPOT, Dir::Left, 5.0, &[other]).expect("driving away is allowed");
    assert!((moved.x - 255.0).abs() < 0.01 && (moved.y - 260.0).abs() < 0.01);
    assert_eq!(step(&grid, SPOT, Dir::Right, 5.0, &[other]), None);

    // The same along the other axis.
    let other = SPOT + vec2(0.0, -12.0);
    assert!(step(&grid, SPOT, Dir::Down, 5.0, &[other]).is_some());
    assert_eq!(step(&grid, SPOT, Dir::Up, 5.0, &[other]), None);
}

#[test]
fn tanks_stacked_on_one_spot_can_leave_in_any_direction() {
    let grid = open_arena();
    for dir in [Dir::Up, Dir::Down, Dir::Left, Dir::Right] {
        assert!(step(&grid, SPOT, dir, 3.0, &[SPOT]).is_some());
    }
}

#[test]
fn the_player_can_drive_off_a_drone_parked_on_the_respawn_point() {
    let mut game = TankSiege::new();
    game.enemies.push(Enemy {
        pos: PLAYER_SPAWN,
        dir: Dir::Down,
        think: 10.0,
        reload: 10.0,
    });
    let up = Input { dy: -1, ..Default::default() };
    for _ in 0..30 {
        game.update_player(0.02, &up);
    }
    assert!(
        game.player.y < PLAYER_SPAWN.y - 30.0,
        "player is stuck at y = {}",
        game.player.y
    );
}

#[test]
fn guard_separate_tanks_still_cannot_drive_into_each_other() {
    let grid = open_arena();
    let other = SPOT + vec2(35.0, 0.0);
    assert_eq!(step(&grid, SPOT, Dir::Right, 10.0, &[other]), None);
    assert!(step(&grid, SPOT, Dir::Right, 4.0, &[other]).is_some());
    assert!(step(&grid, SPOT, Dir::Left, 10.0, &[other]).is_some());
    assert!(step(&grid, SPOT, Dir::Right, 10.0, &[]).is_some());
}
