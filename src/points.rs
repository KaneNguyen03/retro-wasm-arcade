//! Player points: earned by finishing runs, shown in the top bar, on the
//! results card and on the profile, and later spent in the shop.
//!
//! Everything else talks to points through the [`Ledger`] trait. Today the
//! only ledger is [`LocalLedger`], which keeps the numbers in this browser's
//! localStorage: anyone can edit them, clearing site data loses them, and
//! they are not shared between devices. That is why the UI always labels
//! them "on this device". A server-backed ledger (accounts, a weekly
//! leaderboard) implements the same trait and replaces it in `Hub::new`;
//! then [`Ledger::is_local`] turns false and the labels go.

use crate::common::{store_get, store_set};

/// The rule for points, shared by every ledger so that the server can apply
/// the same one: a little for finishing, more for a higher score (square
/// root, so the games' different score scales stay close), a bonus for a
/// win and for a new best.
pub fn points_for(score: u32, won: bool, new_best: bool) -> u32 {
    let from_score = ((score as f32).sqrt() / 2.0).floor().min(MAX_FROM_SCORE as f32) as u32;
    FINISH + from_score + if won { WIN_BONUS } else { 0 } + if new_best && score > 0 { BEST_BONUS } else { 0 }
}

/// Points for finishing a run at all.
pub const FINISH: u32 = 2;
/// Most points a score alone can give.
pub const MAX_FROM_SCORE: u32 = 50;
pub const WIN_BONUS: u32 = 15;
pub const BEST_BONUS: u32 = 5;

/// A player's rank by total points: the badge in the top bar and profile.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Tier {
    /// 0 for the first tier.
    pub index: usize,
    /// Points where this tier starts.
    pub from: u32,
    /// Points where the next starts, `None` at the top.
    pub next: Option<u32>,
}

/// Where each tier starts.
pub const TIERS: [u32; 5] = [0, 150, 500, 1500, 4000];

pub fn tier(total: u32) -> Tier {
    let index = TIERS.iter().rposition(|&from| total >= from).unwrap_or(0);
    Tier {
        index,
        from: TIERS[index],
        next: TIERS.get(index + 1).copied(),
    }
}

impl Tier {
    /// Progress to the next tier, 0..1 (1 at the top).
    pub fn progress(&self, total: u32) -> f32 {
        match self.next {
            Some(next) => (total.saturating_sub(self.from)) as f32 / (next - self.from) as f32,
            None => 1.0,
        }
        .clamp(0.0, 1.0)
    }
}

/// Monday-based week number since 1970 for a time in seconds since 1970
/// (1 January 1970 was a Thursday).
pub fn week_of(unix_seconds: f64) -> u32 {
    let days = (unix_seconds.max(0.0) / 86_400.0).floor() as u32;
    (days + 3) / 7
}

/// The interface the UI uses. See the module comment.
pub trait Ledger {
    /// Points held.
    fn total(&self) -> u32;
    /// Points earned this week (Monday to Sunday).
    fn this_week(&self) -> u32;
    /// Runs finished, in all games.
    fn runs(&self) -> u32;
    /// Runs finished of one game.
    fn plays(&self, game: &str) -> u32;
    /// Records a finished run and returns the points it earned.
    fn finish_run(&mut self, game: &str, score: u32, won: bool, new_best: bool) -> u32;
    /// True while points are only kept on this device and so can be lost or
    /// edited; the UI says so wherever it shows them.
    fn is_local(&self) -> bool;
}

/// Points in localStorage (`points.total`, `points.week`, `points.week_id`,
/// `points.runs`, `plays.<game id>`).
pub struct LocalLedger {
    total: u32,
    week: u32,
    week_id: u32,
    runs: u32,
    /// The current week, from the clock when the ledger was made.
    now_week: u32,
}

impl LocalLedger {
    /// Loads the ledger; `now` is the time in seconds since 1970.
    pub fn load(now: f64) -> Self {
        let now_week = week_of(now);
        let week_id = store_get("points.week_id").max(0) as u32;
        let week = if week_id == now_week { store_get("points.week").max(0) as u32 } else { 0 };
        Self {
            total: store_get("points.total").max(0) as u32,
            week,
            week_id: now_week,
            runs: store_get("points.runs").max(0) as u32,
            now_week,
        }
    }

    fn save(&self) {
        let int = |v: u32| v.min(i32::MAX as u32) as i32;
        store_set("points.total", int(self.total));
        store_set("points.week", int(self.week));
        store_set("points.week_id", int(self.week_id));
        store_set("points.runs", int(self.runs));
    }
}

impl Ledger for LocalLedger {
    fn total(&self) -> u32 {
        self.total
    }

    fn this_week(&self) -> u32 {
        if self.week_id == self.now_week {
            self.week
        } else {
            0
        }
    }

    fn runs(&self) -> u32 {
        self.runs
    }

    fn plays(&self, game: &str) -> u32 {
        crate::common::label(format_args!("plays.{game}"), |key| store_get(key).max(0) as u32)
    }

    fn finish_run(&mut self, game: &str, score: u32, won: bool, new_best: bool) -> u32 {
        let earned = points_for(score, won, new_best);
        self.total = self.total.saturating_add(earned);
        self.week = self.this_week().saturating_add(earned);
        self.week_id = self.now_week;
        self.runs = self.runs.saturating_add(1);
        self.save();
        let plays = self.plays(game).saturating_add(1);
        crate::common::label(format_args!("plays.{game}"), |key| store_set(key, plays.min(i32::MAX as u32) as i32));
        earned
    }

    fn is_local(&self) -> bool {
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn points_grow_with_score_and_stay_capped() {
        let mut last = 0;
        for score in [0, 1, 4, 100, 900, 2_500, 10_000, 1_000_000, u32::MAX] {
            let p = points_for(score, false, false);
            assert!(p >= last, "{score}: {p} < {last}");
            last = p;
        }
        assert_eq!(points_for(0, false, false), FINISH);
        assert_eq!(points_for(u32::MAX, false, false), FINISH + MAX_FROM_SCORE);
        assert_eq!(points_for(400, false, false), FINISH + 10);
    }

    #[test]
    fn a_win_and_a_new_best_add_their_bonus() {
        assert_eq!(points_for(400, true, false), points_for(400, false, false) + WIN_BONUS);
        assert_eq!(points_for(400, false, true), points_for(400, false, false) + BEST_BONUS);
        // A score of 0 is never a best worth a bonus.
        assert_eq!(points_for(0, false, true), FINISH);
    }

    #[test]
    fn tiers_follow_the_thresholds() {
        assert_eq!(tier(0).index, 0);
        assert_eq!(tier(149).index, 0);
        assert_eq!(tier(150).index, 1);
        assert_eq!(tier(4000).index, 4);
        assert_eq!(tier(4000).next, None);
        assert_eq!(tier(4000).progress(9999), 1.0);
        assert!((tier(325).progress(325) - 0.5).abs() < 1e-6);
    }

    #[test]
    fn weeks_start_on_monday() {
        // 2026-11-23 was a Monday, 2026-11-29 a Sunday, 2026-11-30 a Monday.
        let day = |y_m_d_days_since_epoch: f64| y_m_d_days_since_epoch * 86_400.0 + 3600.0;
        let monday = 20_780.0;
        assert_eq!(week_of(day(monday)), week_of(day(monday + 6.0)));
        assert_eq!(week_of(day(monday + 7.0)), week_of(day(monday)) + 1);
        assert_ne!(week_of(day(monday - 1.0)), week_of(day(monday)));
    }

    #[test]
    fn the_local_ledger_banks_runs_and_survives_a_reload() {
        let now = 20_780.0 * 86_400.0;
        let mut ledger = LocalLedger::load(now);
        let before = ledger.total();
        let earned = ledger.finish_run("test_game", 400, true, true);
        assert_eq!(earned, FINISH + 10 + WIN_BONUS + BEST_BONUS);
        assert_eq!(ledger.total(), before + earned);
        assert_eq!(ledger.plays("test_game"), 1);
        assert!(ledger.is_local());
        let reloaded = LocalLedger::load(now);
        assert_eq!(reloaded.total(), ledger.total());
        assert_eq!(reloaded.this_week(), ledger.this_week());
        // A week later the weekly count starts again, the total does not.
        let later = LocalLedger::load(now + 7.0 * 86_400.0);
        assert_eq!(later.this_week(), 0);
        assert_eq!(later.total(), ledger.total());
    }
}
