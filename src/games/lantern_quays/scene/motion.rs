use super::super::{DICE, TURN_END, WALK};
use crate::art::{ease_back, smooth};
use crate::common::clampf;
use quays::{Action, Receipt, STOPS};
use std::f32::consts::PI;

const TREAD: f32 = 0.72;
const ARRIVE: f32 = 0.88;

#[derive(Clone, Copy, Debug)]
pub(super) enum Beat {
    Dice(f32),
    Go(f32),
    Settle(f32),
}

#[derive(Clone, Copy, Debug)]
pub(super) struct Step {
    pub tile: usize,
    pub next: usize,
    pub across: f32,
    pub lift: f32,
    pub squash: f32,
    pub travel: f32,
}

fn part(left: f32, whole: f32) -> f32 {
    clampf(1. - left / whole, 0., 1.)
}

pub(super) fn beat(r: Receipt, moving: f32) -> Beat {
    if !r.action.roll() {
        Beat::Settle(part(moving, TURN_END))
    } else if moving > WALK - DICE {
        Beat::Dice(part(moving - (WALK - DICE), DICE))
    } else {
        Beat::Go(part(moving, WALK - DICE))
    }
}

pub(super) fn walk(from: usize, at: usize, k: f32) -> Step {
    let steps = (STOPS + at - from) % STOPS;
    let travel = clampf(k / ARRIVE, 0., 1.) * steps as f32;
    let done = travel as usize;
    if done >= steps {
        let rest = if steps == 0 { 0. } else { clampf((k - ARRIVE) / (1. - ARRIVE), 0., 1.) };
        return Step {
            tile: at,
            next: at,
            across: 1.,
            lift: 0.,
            squash: (rest * PI).sin(),
            travel,
        };
    }
    let part = travel.fract();
    let across = clampf(part / TREAD, 0., 1.);
    Step {
        tile: (from + done) % STOPS,
        next: (from + done + 1) % STOPS,
        across,
        lift: clampf((across * PI).sin(), 0., 1.),
        squash: (clampf((part - TREAD) / (1. - TREAD), 0., 1.) * PI).sin(),
        travel,
    }
}

pub(super) fn reach(s: Step) -> f32 {
    if s.tile == s.next {
        s.travel
    } else {
        s.travel.floor() + s.across
    }
}

pub(super) fn flight(k: f32) -> (f32, f32) {
    let along = smooth(clampf(k / ARRIVE, 0., 1.));
    (along, clampf((along * PI).sin(), 0., 1.))
}

pub(super) fn payday(r: Receipt) -> Option<(f32, f32)> {
    if r.amount == 0 || r.action != Action::Move {
        return None;
    }
    let start = if r.at == r.from {
        ARRIVE
    } else {
        let steps = (STOPS + r.at - r.from) % STOPS;
        let landing = (STOPS - r.from) as f32 - 1. + TREAD;
        landing / steps as f32 * ARRIVE
    };
    Some((start, (1. - start).min(0.35)))
}

pub(super) fn rise(old: f32, k: f32) -> f32 {
    old + (1. - old) * ease_back(clampf(k / 0.7, 0., 1.))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn receipt(action: Action, at: usize, amount: u32) -> Receipt {
        Receipt {
            seat: 0,
            from: at,
            at,
            action,
            amount,
            sold: 0,
            sold_plots: 0,
        }
    }

    #[test]
    fn a_walk_stands_on_every_square_in_order_and_ends_flat_on_the_last() {
        for (from, at) in [(0, 2), (3, 15), (29, 4)] {
            let mut stood = vec![from];
            let mut last = 0.;
            for i in 0..=4000 {
                let s = walk(from, at, i as f32 / 4000.);
                assert!((0. ..=1.).contains(&s.across) && (0. ..=1.).contains(&s.lift));
                assert!(s.travel >= last, "never steps back");
                assert!((reach(s) - s.travel).abs() < 1.);
                last = s.travel;
                if s.lift < 1e-4 && s.across >= 1. && stood.last() != Some(&s.next) {
                    stood.push(s.next);
                }
            }
            let steps = (STOPS + at - from) % STOPS;
            let path: Vec<_> = (0..=steps).map(|i| (from + i) % STOPS).collect();
            assert_eq!(stood, path);
            let end = walk(from, at, 1.);
            assert_eq!(reach(end), steps as f32);
            assert_eq!((end.tile, end.next), (at, at));
            assert!(end.lift < 1e-4 && end.squash < 1e-4);
        }
    }

    #[test]
    fn a_walk_starts_at_rest_and_pauses_between_two_hops() {
        let s = walk(6, 9, 0.);
        assert_eq!((s.tile, s.across, s.lift, s.squash), (6, 0., 0., 0.));
        let still = (0..1000)
            .map(|i| walk(6, 9, i as f32 / 1000.))
            .filter(|s| s.travel < 1. && s.across >= 1. && s.lift < 1e-4)
            .count();
        assert!(still > 50, "{still}");
    }

    #[test]
    fn a_failed_roll_on_the_isle_walks_nowhere() {
        for k in [0., 0.4, 1.] {
            let s = walk(8, 8, k);
            assert_eq!((s.tile, s.next, s.lift, s.travel), (8, 8, 0., 0.));
        }
    }

    #[test]
    fn a_flight_leaves_and_lands_on_the_ground_and_peaks_midway() {
        assert_eq!(flight(0.), (0., 0.));
        let (along, lift) = flight(1.);
        assert!(along == 1. && lift < 1e-4);
        assert!(flight(0.45).1 > 0.9);
    }

    #[test]
    fn a_beat_follows_the_clock_the_game_counts_down() {
        let mut r = receipt(Action::Move, 5, 0);
        assert!(matches!(beat(r, WALK), Beat::Dice(k) if k == 0.));
        assert!(matches!(beat(r, WALK - DICE), Beat::Go(k) if k == 0.));
        assert!(matches!(beat(r, 0.001), Beat::Go(k) if k > 0.99));
        r.action = Action::Buy;
        assert!(matches!(beat(r, TURN_END), Beat::Settle(k) if k == 0.));
        assert!(matches!(beat(r, 0.001), Beat::Settle(k) if k > 0.99));
    }

    #[test]
    fn the_lap_bonus_is_paid_as_the_walker_lands_on_start() {
        let mut r = receipt(Action::Move, 3, 300_000);
        for from in [22, 28, 31] {
            r.from = from;
            let (start, length) = payday(r).unwrap();
            let s = walk(from, 3, start);
            assert!(s.next == 0 && s.across > 0.99, "{s:?}");
            assert!(length > 0. && start + length <= 1.0001);
        }
        r.action = Action::Fly;
        assert!(payday(r).is_none(), "a flight earns nothing");
    }

    #[test]
    fn a_building_rises_from_what_stood_there_to_its_full_height() {
        assert!(rise(0., 0.) < 0.05);
        assert!((rise(0.6, 0.) - 0.6).abs() < 1e-4);
        assert!((rise(0., 1.) - 1.).abs() < 1e-4 && (rise(0.6, 1.) - 1.).abs() < 1e-4);
    }
}
