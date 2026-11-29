// Hidden tests (evals/hard): points for a run that scored nothing, on the device.
use super::*;

#[test]
fn a_round_that_scores_nothing_earns_nothing_on_the_device() {
    assert_eq!(points_for(0, false, false), 0);
    assert_eq!(points_for(0, true, true), 0, "not even with a win or a best of 0");
    assert!((0..10).map(|_| points_for(0, false, false)).sum::<u32>() < points_for(1, false, false));
}

#[test]
fn guard_a_round_that_scored_still_earns_at_least_one_point_and_the_bonuses() {
    assert_eq!(points_for(1, false, false), 1);
    assert_eq!(points_for(3, false, false), 1);
    assert_eq!(points_for(400, false, false), 10);
    assert_eq!(points_for(400, true, true), 10 + WIN_BONUS + BEST_BONUS);
    assert_eq!(points_for(u32::MAX, false, false), MAX_FROM_SCORE);
}
