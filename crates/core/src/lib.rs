//! The server's decisions in Rust, run in the server's wasm
//! (`crates/cards-wasm`, loaded by `server/src/core.ts`): which results each
//! game's runs can produce ([`GAME_RULES`], [`judge`]).
//!
//! Single-player games run in the browser, so the server cannot know what
//! happened in a run: it can only refuse results that no real run could
//! produce. Each game's limits come from its scoring code (`src/games/*.rs`)
//! and are set at about twice the fastest play we could construct, so that a
//! good player is never refused. `docs/backend.md` explains each number.
#![no_std]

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
}

/// Every game's limits, in the order of `proto::GAME_IDS`.
pub const GAME_RULES: [GameRules; GAME_IDS.len()] = [
    // Loads of 20 to 600 (a gem); the quickest round trip for a gem is about
    // 1.5 s, so even all gems stay under 400/s. A load on the hook at time-up
    // counts (burst). Levels chain while the quota is met: no fixed maximum
    // beyond a generous ceiling. No win: the run ends at a missed quota.
    GameRules { id: "hook_miner", max_score: 200_000, per_second: 400, burst: 1_200, min_seconds: 2, min_win_seconds: None },
    // 100 a drone, 250 a cleared wave of four; one shot each 0.42 s. No win.
    GameRules { id: "tank_siege", max_score: 200_000, per_second: 150, burst: 500, min_seconds: 2, min_win_seconds: None },
    // 48 pairs at 20 + up to 50 combo bonus (3,360), plus 5 a second left of
    // 300 when the board is cleared (1,500): 4,860 at most.
    GameRules { id: "link_tiles", max_score: 4_860, per_second: 100, burst: 1_600, min_seconds: 2, min_win_seconds: Some(20) },
    // 40 to 120 a bird, 200 a spare power-up, 300 a cleared flock; three beams
    // every 0.27 s at full power. No win.
    GameRules { id: "star_flock", max_score: 500_000, per_second: 400, burst: 600, min_seconds: 2, min_win_seconds: None },
    // 300 for each of the three wisps, 10 a crate, and 5 a second under the
    // 180 s par at the win (900): about 3,000 at most.
    GameRules { id: "bomb_maze", max_score: 4_000, per_second: 150, burst: 1_000, min_seconds: 2, min_win_seconds: Some(8) },
    // Tiến lên against bots (practice, offline rules from crates/cards): 300,
    // 150, 60 or 0 for the place, 20 a round won and 50 a chop, all times the
    // room (x1, x2, x3). At most about (300 + 13 x 20 + 6 x 50) x 3 = 2,580
    // a hand; the place points land at once at the end (burst). A win means
    // playing out 13 cards against three bots: not under 15 s. These are
    // points only; offline card play never touches coins.
    GameRules { id: "tien_len", max_score: 3_000, per_second: 60, burst: 1_000, min_seconds: 2, min_win_seconds: Some(15) },
    // Poker against five bots (practice chips, src/games/poker.rs): 10 for the
    // first decision, then at the end 100 plus the chips won, at most 500: 610
    // at most, all at once (burst). The quickest hand (every bot folds to the
    // player) still takes five bot turns of 0.48 s: not under 2 s. Points only;
    // offline Poker never touches coins.
    GameRules { id: "poker", max_score: 610, per_second: 60, burst: 610, min_seconds: 2, min_win_seconds: Some(2) },
];

/// Why the server refuses a run's result. The number is the code
/// `run_judge` of `crates/cards-wasm` returns; `server/src/games.ts` turns it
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
    /// A win quicker than the game's `min_win_seconds`.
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
        if seconds < min as f64 {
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
        assert_eq!(judge(GAME_IDS.len(), 0.0, false, 60.0), Err(Refused::UnknownGame));
        assert_eq!(judge(usize::MAX, 0.0, false, 60.0), Err(Refused::UnknownGame));
    }
}
