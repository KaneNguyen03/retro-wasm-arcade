//! The server's decisions in Rust, run in the server's wasm
//! (`crates/core-wasm`, loaded by `server/src/core.ts`): which results each
//! game's runs can produce ([`GAME_RULES`], [`judge`]), the coins each
//! staked player gets back from a hand ([`settle::payouts`]), the weekly
//! points each seat of a finished online hand earns ([`hand_points`]), and
//! the places a bomb arena round ended in, from its log ([`arena::judge`]).
//!
//! Single-player games run in the browser, so the server cannot know what
//! happened in a run: it can only refuse results that no real run could
//! produce. Each game's limits come from its scoring code (`src/games/*.rs`)
//! and are set at about twice the fastest play we could construct, so that a
//! good player is never refused. `docs/backend.md` explains each number.
#![no_std]

extern crate alloc;

pub mod arena;
pub mod hand_points;
pub mod settle;

use proto::GAME_IDS;

/// What the server accepts from one game's runs.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct GameRules {
    /// The game's id, at the same place in `proto::GAME_IDS`.
    pub id: &'static str,
    /// Highest score a run can reach.
    pub max_score: u32,
    /// Score per second of the run, sustained...
    pub per_second: u32,
    /// ...plus this much at once (an end-of-run bonus, a last load).
    pub burst: u32,
    /// A run that scored must last at least this many seconds.
    pub min_seconds: u32,
    /// Shortest win in seconds; `None` when the game has no win.
    pub min_win_seconds: Option<u32>,
    /// A win shorter than `min_win_seconds` still passes when it scores at
    /// most this: the most a win at the deal can score. `None` when no game
    /// rule ends a run that early.
    pub quick_win_score: Option<u32>,
}

/// Every game's limits, in the order of `proto::GAME_IDS`.
pub const GAME_RULES: [GameRules; GAME_IDS.len()] = [
    GameRules { id: "hook_miner", max_score: 200_000, per_second: 400, burst: 1_200, min_seconds: proto::MIN_RUN_SECONDS, min_win_seconds: None, quick_win_score: None },
    GameRules { id: "link_tiles", max_score: 4_860, per_second: 100, burst: 1_600, min_seconds: proto::MIN_RUN_SECONDS, min_win_seconds: Some(20), quick_win_score: None },
    GameRules { id: "star_flock", max_score: 500_000, per_second: 400, burst: 600, min_seconds: proto::MIN_RUN_SECONDS, min_win_seconds: None, quick_win_score: None },
    GameRules { id: "tien_len", max_score: 3_000, per_second: 60, burst: 1_000, min_seconds: proto::MIN_RUN_SECONDS, min_win_seconds: Some(15), quick_win_score: Some(proto::TIEN_LEN_QUICK_WIN_SCORE) },
    GameRules { id: "poker", max_score: 610, per_second: 60, burst: 610, min_seconds: proto::MIN_RUN_SECONDS, min_win_seconds: Some(2), quick_win_score: None },
    GameRules { id: "lantern_quays", max_score: proto::QUAYS_MAX_SCORE, per_second: 90, burst: 240, min_seconds: proto::MIN_RUN_SECONDS, min_win_seconds: Some(10), quick_win_score: None },
    GameRules { id: "bomb_factory", max_score: proto::BOMB_MAX_SCORE, per_second: (proto::BOMB_MAX_SCORE - proto::BOMB_TAKE_PART) / proto::BOMB_MIN_WIN_SECONDS, burst: proto::BOMB_TAKE_PART, min_seconds: proto::MIN_RUN_SECONDS, min_win_seconds: Some(proto::BOMB_MIN_WIN_SECONDS), quick_win_score: None },
    GameRules { id: "solitaire", max_score: proto::SOLITAIRE_MAX_SCORE, per_second: (proto::SOLITAIRE_MAX_SCORE - proto::SOLITAIRE_WIN_BONUS).div_ceil(proto::SOLITAIRE_MIN_WIN_SECONDS), burst: proto::SOLITAIRE_WIN_BONUS, min_seconds: proto::MIN_RUN_SECONDS, min_win_seconds: Some(proto::SOLITAIRE_MIN_WIN_SECONDS), quick_win_score: None },
    GameRules { id: "xi_dach", max_score: proto::XI_DACH_MAX_SCORE, per_second: (proto::XI_DACH_MAX_SCORE - proto::XI_DACH_LAST_HAND).div_ceil(proto::XI_DACH_MIN_WIN_SECONDS), burst: proto::XI_DACH_LAST_HAND, min_seconds: proto::MIN_RUN_SECONDS, min_win_seconds: Some(proto::XI_DACH_MIN_WIN_SECONDS), quick_win_score: None },
];

/// Why the server refuses a run's result. The number is the code
/// `run_judge` of `crates/core-wasm` returns; `server/src/runs/games.ts` turns it
/// into the reason the client gets.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Refused {
    /// Not a whole number from 0 to the game's `max_score`.
    ScoreOutOfRange = 1,
    /// A win, in a game that has none.
    GameHasNoWin = 2,
    /// A score above 0 in less than the game's `min_seconds`.
    TooShort = 3,
    /// A win quicker than the game's `min_win_seconds`, unless it scores no
    /// more than its `quick_win_score` (Tiến lên's win at the deal).
    WinTooFast = 4,
    /// A score above `burst + per_second × seconds`.
    ScoredTooFast = 5,
    /// No game at that place in [`GAME_RULES`].
    UnknownGame = 6,
}

/// Why a run of the game at place `game` of [`GAME_RULES`], with `score`,
/// `won` and its length in `seconds`, is refused, or `Ok` when a real run
/// could produce it. Every `f64` reads as it did in the server's TypeScript:
/// a score that is not a whole number is out of range, and a comparison
/// with `NaN` is false.
pub fn judge(game: usize, score: f64, won: bool, seconds: f64) -> Result<(), Refused> {
    let Some(rules) = GAME_RULES.get(game) else {
        return Err(Refused::UnknownGame);
    };
    if !(0.0..=rules.max_score as f64).contains(&score) || score as u32 as f64 != score {
        return Err(Refused::ScoreOutOfRange);
    }
    if won && rules.min_win_seconds.is_none() {
        return Err(Refused::GameHasNoWin);
    }
    if score > 0.0 && seconds < rules.min_seconds as f64 {
        return Err(Refused::TooShort);
    }
    if let (true, Some(min)) = (won, rules.min_win_seconds) {
        if seconds < min as f64 && !rules.quick_win_score.is_some_and(|quick| score <= quick as f64) {
            return Err(Refused::WinTooFast);
        }
    }
    if score > rules.burst as f64 + rules.per_second as f64 * seconds {
        return Err(Refused::ScoredTooFast);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(id: &str) -> usize {
        GAME_IDS.iter().position(|g| *g == id).unwrap()
    }

    #[test]
    fn game_rules_cover_exactly_the_games_that_earn_points_in_order() {
        for (rules, id) in GAME_RULES.iter().zip(GAME_IDS) {
            assert_eq!(rules.id, id);
        }
    }

    #[test]
    fn every_game_needs_exactly_the_run_the_client_holds_its_finish_for() {
        for r in GAME_RULES {
            assert_eq!(r.min_seconds, proto::MIN_RUN_SECONDS, "{}", r.id);
        }
    }

    #[test]
    fn a_short_tien_len_win_passes_only_as_small_as_a_win_at_the_deal() {
        let tl = at("tien_len");
        let quick = proto::TIEN_LEN_QUICK_WIN_SCORE as f64;
        assert_eq!(GAME_RULES[tl].quick_win_score, Some(900));
        assert_eq!(judge(tl, quick, true, 2.5), Ok(()));
        assert_eq!(judge(tl, 300.0, true, 2.0), Ok(()));
        assert_eq!(judge(tl, quick, true, 14.9), Ok(()));
        assert_eq!(judge(tl, quick + 1.0, true, 2.5), Err(Refused::WinTooFast));
        assert_eq!(judge(tl, quick + 1.0, true, 15.0), Ok(()));
        assert_eq!(judge(tl, quick, true, 1.9), Err(Refused::TooShort));
        assert_eq!(judge(tl, 3_000.0, true, 15.0), Err(Refused::ScoredTooFast));
        assert!(GAME_RULES.iter().filter(|r| r.id != "tien_len").all(|r| r.quick_win_score.is_none()));
    }

    #[test]
    fn quays_checks_the_win_time_the_burst_and_the_score_ceiling() {
        let i = at("lantern_quays");
        assert_eq!(judge(i, 40.0, false, 1.99), Err(Refused::TooShort));
        assert_eq!(judge(i, 300.0, true, 9.99), Err(Refused::WinTooFast));
        assert_eq!(judge(i, 300.0, true, 10.0), Ok(()));
        assert_eq!(judge(i, 420.0, false, 2.0), Ok(()));
        assert_eq!(judge(i, 421.0, false, 2.0), Err(Refused::ScoredTooFast));
        assert_eq!(judge(i, 1_320.0, true, 12.0), Ok(()));
        assert_eq!(judge(i, 1_321.0, true, 120.0), Err(Refused::ScoreOutOfRange));
    }

    #[test]
    fn bomb_factory_checks_the_score_ceiling_the_win_time_and_the_rate() {
        let i = at("bomb_factory");
        assert_eq!((GAME_RULES[i].max_score, GAME_RULES[i].per_second, GAME_RULES[i].burst, GAME_RULES[i].min_win_seconds), (625, 150, 25, Some(4)));
        assert_eq!(judge(i, 625.0, true, 4.0), Ok(()));
        assert_eq!(judge(i, 626.0, true, 120.0), Err(Refused::ScoreOutOfRange));
        assert_eq!(judge(i, 225.0, true, 3.99), Err(Refused::WinTooFast));
        assert_eq!(judge(i, 225.0, true, 4.0), Ok(()));
        assert_eq!(judge(i, 25.0, false, 2.0), Ok(()));
        assert_eq!(judge(i, 25.0, false, 1.99), Err(Refused::TooShort));
        assert_eq!(judge(i, 325.0, false, 2.0), Ok(()));
        assert_eq!(judge(i, 326.0, false, 2.0), Err(Refused::ScoredTooFast));
        assert_eq!(judge(i, 0.0, false, 0.0), Ok(()));
    }

    #[test]
    fn solitaire_checks_the_score_ceiling_and_the_win_time() {
        let i = at("solitaire");
        assert_eq!((GAME_RULES[i].max_score, GAME_RULES[i].per_second, GAME_RULES[i].burst, GAME_RULES[i].min_win_seconds), (1_044, 30, 600, Some(15)));
        assert_eq!(judge(i, 1_044.0, true, 15.0), Ok(()));
        assert_eq!(judge(i, 1_045.0, true, 600.0), Err(Refused::ScoreOutOfRange));
        assert_eq!(judge(i, 995.0, true, 14.99), Err(Refused::WinTooFast));
        assert_eq!(judge(i, 510.0, false, 2.0), Ok(()));
        assert_eq!(judge(i, 510.0, false, 1.99), Err(Refused::TooShort));
        assert_eq!(judge(i, 1_044.0, false, 14.0), Err(Refused::ScoredTooFast));
        assert_eq!(judge(i, 0.0, false, 0.0), Ok(()));
    }

    #[test]
    fn xi_dach_checks_the_score_ceiling_the_win_time_and_the_rate() {
        let i = at("xi_dach");
        assert_eq!((GAME_RULES[i].max_score, GAME_RULES[i].per_second, GAME_RULES[i].burst, GAME_RULES[i].min_win_seconds), (600, 23, 510, Some(4)));
        assert_eq!(judge(i, 600.0, true, 4.0), Ok(()));
        assert_eq!(judge(i, 601.0, true, 600.0), Err(Refused::ScoreOutOfRange));
        assert_eq!(judge(i, 520.0, true, 3.99), Err(Refused::WinTooFast));
        assert_eq!(judge(i, 70.0, false, 2.0), Ok(()));
        assert_eq!(judge(i, 70.0, false, 1.99), Err(Refused::TooShort));
        assert_eq!(judge(i, 600.0, false, 3.0), Err(Refused::ScoredTooFast));
        assert_eq!(judge(i, 0.0, false, 0.0), Ok(()));
    }

    #[test]
    fn refuses_what_no_run_can_produce() {
        let link = at("link_tiles");
        assert_eq!(judge(link, 300.0, false, 60.0), Ok(()));
        assert_eq!(judge(link, 4_861.0, true, 300.0), Err(Refused::ScoreOutOfRange));
        assert_eq!(judge(link, -1.0, false, 60.0), Err(Refused::ScoreOutOfRange));
        assert_eq!(judge(link, 1.5, false, 60.0), Err(Refused::ScoreOutOfRange));
        assert_eq!(judge(link, f64::NAN, false, 60.0), Err(Refused::ScoreOutOfRange));
        assert_eq!(judge(link, 20.0, false, 1.0), Err(Refused::TooShort));
        assert_eq!(judge(link, 0.0, false, 0.0), Ok(()));
        assert_eq!(judge(link, 4_000.0, true, 10.0), Err(Refused::WinTooFast));
        assert_eq!(judge(link, 4_000.0, true, 40.0), Ok(()));
        assert_eq!(judge(link, 2_600.0, false, 10.0), Ok(()));
        assert_eq!(judge(link, 2_601.0, false, 10.0), Err(Refused::ScoredTooFast));
        assert_eq!(judge(at("star_flock"), 500.0, true, 60.0), Err(Refused::GameHasNoWin));
        assert_eq!(judge(link, 300.0, true, 10.0), Err(Refused::WinTooFast));
        assert_eq!(judge(GAME_IDS.len(), 0.0, false, 60.0), Err(Refused::UnknownGame));
        assert_eq!(judge(usize::MAX, 0.0, false, 60.0), Err(Refused::UnknownGame));
    }
}
