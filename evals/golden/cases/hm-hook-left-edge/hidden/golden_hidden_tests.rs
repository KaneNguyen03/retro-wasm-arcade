//! Hidden tests: a hook that misses everything and leaves the cavern.
use super::*;

/// Fires the line at a fixed angle (negative is left) into a cavern with a
/// single nugget far out of the way. Returns where the hook tip was when the
/// line stopped paying out, and how long the whole throw took.
fn throw(angle: f32) -> (Vec2, f32) {
    let mut game = HookMiner::new();
    game.items.clear();
    game.items.push(Item {
        pos: vec2(700.0, 620.0),
        kind: Kind::SmallGold,
        spin: 0.0,
    });
    game.angle = angle;
    game.len = REST_LEN;
    game.hook = Hook::Extending;
    let dt = 0.01;
    let mut turned = None;
    let mut time = 0.0;
    for _ in 0..1000 {
        game.update(dt, &Input::default());
        time += dt;
        if turned.is_none() && !matches!(game.hook, Hook::Extending) {
            assert!(matches!(game.hook, Hook::Reeling(None)), "nothing was there to grab");
            turned = Some(game.tip());
        }
        if matches!(game.hook, Hook::Swinging) {
            break;
        }
    }
    assert!(matches!(game.hook, Hook::Swinging), "the hook never came back");
    assert_eq!(game.score(), 0);
    (turned.expect("the line turned round"), time)
}

#[test]
fn a_miss_to_the_left_turns_round_at_the_left_wall() {
    let (tip, time) = throw(-1.2);
    assert!(tip.x > -10.0, "hook flew on to x = {}", tip.x);
    assert!(tip.y < FIELD.y);
    assert!(time < 1.5, "throw took {time} s");
}

#[test]
fn left_and_right_misses_take_the_same_time() {
    for angle in [1.2f32, 0.9, 0.7] {
        let (left, left_time) = throw(-angle);
        let (right, right_time) = throw(angle);
        assert!((left_time - right_time).abs() < 0.05, "{left_time} s left, {right_time} s right");
        assert!((left.x + right.x - FIELD.x).abs() < 1.0, "turning points must mirror each other");
    }
}

#[test]
fn guard_right_wall_and_floor_still_turn_the_hook() {
    let (tip, _) = throw(1.2);
    assert!(tip.x < FIELD.x + 10.0 && tip.x > FIELD.x - 1.0);
    let (tip, _) = throw(0.0);
    assert!(tip.y < FIELD.y + 10.0 && tip.y > FIELD.y - 1.0);
}
