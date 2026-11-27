//! Hidden tests: what a spore hit does to the glider's gun.
use super::*;

fn quiet_game(shot_level: u32) -> StarFlock {
    let mut game = StarFlock::new();
    game.fire_timer = 1000.0;
    game.spore_timer = 1000.0;
    game.shot_level = shot_level;
    game
}

/// Lands one spore on the glider; `shield` is the protection left.
fn hit(game: &mut StarFlock, shield: f32) {
    game.shield = shield;
    game.spores.push(Beam {
        pos: vec2(game.ship_x, SHIP_Y),
        vel: Vec2::ZERO,
    });
    game.update(0.0, &Input::default());
}

fn beams_per_shot(game: &mut StarFlock) -> usize {
    game.beams.clear();
    game.fire();
    game.beams.len()
}

#[test]
fn a_hit_on_the_basic_gun_leaves_the_basic_gun() {
    let mut game = quiet_game(1);
    hit(&mut game, 0.0);
    assert_eq!(game.lives, 2);
    assert_eq!(game.shot_level, 1);
    assert_eq!(beams_per_shot(&mut game), 1);
    assert!(game.hud_line().contains("GUN 1"), "hud: {}", game.hud_line());
}

#[test]
fn two_hits_in_a_row_never_go_below_the_basic_gun() {
    let mut game = quiet_game(2);
    hit(&mut game, 0.0);
    assert_eq!(game.shot_level, 1);
    hit(&mut game, 0.0);
    assert_eq!(game.shot_level, 1);
    assert_eq!(game.lives, 1);
    assert_eq!(game.status(), Status::Running);
    assert_eq!(beams_per_shot(&mut game), 1);
}

#[test]
fn guard_a_hit_costs_one_gun_level_and_a_shield_costs_none() {
    let mut game = quiet_game(3);
    hit(&mut game, 0.0);
    assert_eq!(game.shot_level, 2);
    assert_eq!(beams_per_shot(&mut game), 2);

    let mut game = quiet_game(3);
    hit(&mut game, 1.0);
    assert_eq!((game.shot_level, game.lives), (3, 3));
    assert!(game.spores.is_empty(), "the shield still absorbs the spore");
}
