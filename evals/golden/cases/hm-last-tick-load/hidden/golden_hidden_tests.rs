//! Hidden tests: a load that reaches the winch as the countdown ends.
use super::*;

/// A game on its last frame of level time with `kind` on the line, `slack`
/// pixels short of the winch, and `banked` points already scored.
fn last_frame(kind: Kind, slack: f32, banked: u32) -> HookMiner {
    let mut game = HookMiner::new();
    game.score = banked;
    game.len = REST_LEN + slack;
    game.hook = Hook::Reeling(Some(Item {
        pos: Vec2::ZERO,
        kind,
        spin: 0.0,
    }));
    game.time_left = 0.01;
    game.update(0.02, &Input::default());
    game
}

#[test]
fn a_load_landing_on_the_final_frame_counts_towards_the_goal() {
    let game = last_frame(Kind::BigGold, 1.0, 100);
    assert_eq!(game.score(), 600);
    assert_eq!(game.status(), Status::Running);
    assert_eq!(game.level, 2);
}

#[test]
fn a_single_gem_on_the_final_frame_clears_level_one() {
    let game = last_frame(Kind::Gem, 5.0, 0);
    assert_eq!(game.score(), 600);
    assert_eq!(game.status(), Status::Running);
    assert_eq!(game.level, 2);
    assert!(matches!(game.hook, Hook::Swinging));
}

#[test]
fn guard_a_load_still_on_the_line_does_not_count() {
    let game = last_frame(Kind::BigGold, 300.0, 100);
    assert_eq!(game.status(), Status::Lost);
    assert_eq!(game.score(), 100);
}

#[test]
fn guard_a_final_frame_load_that_leaves_the_goal_short_still_loses() {
    let game = last_frame(Kind::SmallGold, 1.0, 0);
    assert_eq!(game.status(), Status::Lost);
    assert_eq!(game.score(), 100);
    assert_eq!(game.level, 1);
}
