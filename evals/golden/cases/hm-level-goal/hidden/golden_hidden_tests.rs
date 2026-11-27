//! Hidden tests: how the goal grows from level to level.
use super::*;

/// Lets the countdown run out on the next frame.
fn run_out_the_clock(game: &mut HookMiner) {
    game.time_left = 0.01;
    game.update(0.02, &Input::default());
}

#[test]
fn each_level_adds_its_quota_to_the_previous_goal() {
    let mut game = HookMiner::new();
    assert_eq!(game.target, 600);
    game.score = 600;
    run_out_the_clock(&mut game);
    assert_eq!((game.level, game.target), (2, 1450));
    assert!(game.hud_line().contains("GOAL 1450"), "hud: {}", game.hud_line());
    game.score = 1450;
    run_out_the_clock(&mut game);
    assert_eq!((game.level, game.target), (3, 2550));
    game.score = 2550;
    run_out_the_clock(&mut game);
    assert_eq!((game.level, game.target), (4, 3900));
}

#[test]
fn points_from_earlier_levels_do_not_clear_the_next_goal() {
    let mut game = HookMiner::new();
    game.score = 900;
    run_out_the_clock(&mut game);
    assert_eq!(game.level, 2);
    assert_eq!(game.status(), Status::Running);
    // 900 points are short of the level 2 goal of 1450.
    run_out_the_clock(&mut game);
    assert_eq!(game.status(), Status::Lost);
    assert_eq!(game.level, 2);
}

#[test]
fn guard_restart_goes_back_to_the_first_goal() {
    let mut game = HookMiner::new();
    game.score = 600;
    run_out_the_clock(&mut game);
    game.reset();
    assert_eq!((game.level, game.target, game.score()), (1, 600, 0));
}
