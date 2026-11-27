//! Hidden tests: a player shell meeting a drone shell.
use super::*;

/// An open tile in the middle of the arena, far from the player.
const MEET: Vec2 = Vec2::new(260.0, 260.0);

fn shell(pos: Vec2, from_player: bool) -> Bullet {
    Bullet {
        pos,
        dir: if from_player { Dir::Up } else { Dir::Down },
        from_player,
    }
}

fn after(bullets: Vec<Bullet>) -> TankSiege {
    let mut game = TankSiege::new();
    assert!(game.grid[6][6] == Tile::Open);
    game.bullets = bullets;
    game.update_bullets(0.0);
    game
}

#[test]
fn opposing_shells_destroy_each_other_whichever_was_fired_first() {
    let game = after(vec![shell(MEET, true), shell(MEET, false)]);
    assert!(game.bullets.is_empty(), "player shell fired first");
    let game = after(vec![shell(MEET, false), shell(MEET, true)]);
    assert!(game.bullets.is_empty(), "drone shell fired first");
}

#[test]
fn shells_passing_within_nine_pixels_cancel_and_others_fly_on() {
    let game = after(vec![
        shell(MEET, true),
        shell(MEET + vec2(0.0, 8.0), false),
        shell(MEET + vec2(120.0, 0.0), false),
    ]);
    assert_eq!(game.bullets.len(), 1);
    assert!(!game.bullets[0].from_player);
    assert_eq!(game.bullets[0].pos, MEET + vec2(120.0, 0.0));
}

#[test]
fn a_cancelled_drone_shell_cannot_go_on_to_hit_the_player() {
    let mut game = TankSiege::new();
    game.shield = 0.0;
    let at = game.player + vec2(0.0, -10.0);
    game.bullets = vec![shell(at, true), shell(at, false)];
    game.update_bullets(0.0);
    assert!(game.bullets.is_empty());
    assert_eq!(game.lives, 3);
}

#[test]
fn guard_near_misses_and_same_side_shells_do_not_cancel() {
    let game = after(vec![shell(MEET, true), shell(MEET + vec2(0.0, 12.0), false)]);
    assert_eq!(game.bullets.len(), 2);
    let game = after(vec![shell(MEET, false), shell(MEET, false)]);
    assert_eq!(game.bullets.len(), 2);
    let game = after(vec![shell(MEET, true), shell(MEET, true)]);
    assert_eq!(game.bullets.len(), 2);
}
