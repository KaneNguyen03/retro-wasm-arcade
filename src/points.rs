//! Player points: earned by finishing runs, shown in the top bar, on the
//! results card and on the profile, and later spent in the shop.
//!
//! Everything else talks to points through the [`Ledger`] trait, which is
//! shaped for a server: a finished run is *submitted* and its points arrive
//! later ([`Earned::Pending`] until then, or [`Earned::Failed`]); balances
//! are `Option`s that are `None` until known; [`Ledger::poll`] runs once a
//! frame to collect answers. The UI shows a pending state for each of these,
//! so a server ledger replaces [`LocalLedger`] in `Hub::new` without UI
//! changes.
//!
//! [`LocalLedger`] keeps the numbers in this browser's localStorage and
//! answers at once: anyone can edit them, clearing site data loses them, and
//! they are not shared between devices. That is why the UI labels them "on
//! this device" while [`Ledger::is_local`] is true. The hub uses
//! `online::OnlineLedger`, which records points on the arcade server
//! (server/, docs/backend.md) and falls back to a `LocalLedger` when no
//! server is set or it cannot be reached. The server does not trust the
//! client's arithmetic: it recomputes points from what it can check, with the
//! same rule ([`points_for`], copied in server/src/games.ts).

use crate::common::{store_get, store_set};

/// The rule for points: nothing for a run that scored nothing (so starting
/// and ending rounds cannot be farmed), otherwise half the square root of
/// the score (so the games' different score scales stay close), at least 1
/// and at most `MAX_FROM_SCORE`, plus a bonus for a win and for a new best.
pub fn points_for(score: u32, won: bool, new_best: bool) -> u32 {
    if score == 0 {
        return 0;
    }
    let from_score = ((score as f64).sqrt() / 2.0).floor().clamp(1.0, MAX_FROM_SCORE as f64) as u32;
    from_score + if won { WIN_BONUS } else { 0 } + if new_best { BEST_BONUS } else { 0 }
}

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

/// Monday-based week number since 1970 for a time in seconds since 1970 on
/// the player's local clock (1 January 1970 was a Thursday).
pub fn week_of(local_seconds: f64) -> u32 {
    let days = (local_seconds.max(0.0) / 86_400.0).floor() as u32;
    (days + 3) / 7
}

/// A finished run, as submitted.
#[derive(Clone, Copy, Debug)]
pub struct Run {
    pub game: &'static str,
    pub score: u32,
    pub won: bool,
    pub new_best: bool,
}

/// Handle for a submitted run.
pub type RunId = u32;

/// What a submitted run earned, as far as the ledger knows.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Earned {
    /// Sent, no answer yet: the UI shows a waiting mark. Only a server
    /// ledger produces it; the local one answers at once.
    #[cfg_attr(not(test), allow(dead_code))]
    Pending,
    Done(u32),
    /// Not recorded (offline, refused): the UI says so.
    Failed,
}

/// One row of the weekly leaderboard.
#[derive(Clone, Debug, PartialEq)]
pub struct BoardRow {
    pub rank: u32,
    pub name: String,
    /// Points this week.
    pub points: u32,
    /// Points of all time, for the badge.
    pub total: u32,
    /// The player's own row.
    pub me: bool,
}

/// The weekly leaderboard, as far as the ledger knows.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Board<'a> {
    /// No server: the Ranking tab shows its preview.
    Off,
    /// A server is set but cannot be reached.
    Offline,
    Loading,
    /// The week's top players, best first, and the player's own rank and
    /// points (`None` before their first points this week).
    Ready { rows: &'a [BoardRow], me: Option<(u32, u32)> },
}

/// The interface the UI uses. See the module comment.
pub trait Ledger {
    /// Called once a frame with the local time in seconds since 1970;
    /// collects answers that have arrived.
    fn poll(&mut self, local_now: f64);
    /// Points held, `None` until known.
    fn total(&self) -> Option<u32>;
    /// Points earned this week (Monday to Sunday), `None` until known.
    fn this_week(&self) -> Option<u32>;
    /// Runs finished, in all games, `None` until known.
    fn runs(&self) -> Option<u32>;
    /// Runs finished of one game on this device (for the NEW tag).
    fn plays(&self, game: &str) -> u32;
    /// Submits a finished run; its points come through `earned`.
    fn submit(&mut self, run: Run) -> RunId;
    fn earned(&self, run: RunId) -> Earned;
    /// A request is on its way: the top bar shows it.
    fn busy(&self) -> bool;
    /// True while points are only kept on this device and so can be lost or
    /// edited; the UI says so wherever it shows them.
    fn is_local(&self) -> bool;
    /// A run of `game` begins (a server ledger asks for its run ticket).
    fn start(&mut self, _game: &'static str) {}
    /// The weekly leaderboard. Asking for it is what keeps it fresh.
    fn board(&self) -> Board<'_> {
        Board::Off
    }
}

/// Points in localStorage (`points.total`, `points.week`, `points.week_id`,
/// `points.runs`, `plays.<game id>`). Answers at once.
pub struct LocalLedger {
    total: u32,
    week: u32,
    week_id: u32,
    runs: u32,
    /// The current week, from the last `poll`.
    now_week: u32,
    /// Plays per game, read once.
    plays: Vec<(&'static str, u32)>,
    /// The last few runs' points, newest last.
    earned: Vec<(RunId, u32)>,
    next_id: RunId,
}

impl LocalLedger {
    /// Loads the ledger for `games`; `local_now` is the local time in
    /// seconds since 1970.
    pub fn load(local_now: f64, games: &[&'static str]) -> Self {
        Self {
            total: store_get("points.total").max(0) as u32,
            week: store_get("points.week").max(0) as u32,
            week_id: store_get("points.week_id").max(0) as u32,
            runs: store_get("points.runs").max(0) as u32,
            now_week: week_of(local_now),
            plays: games.iter().map(|&g| (g, crate::common::label(format_args!("plays.{g}"), |key| store_get(key).max(0) as u32))).collect(),
            earned: Vec::new(),
            next_id: 1,
        }
    }

    fn save(&self) {
        let int = |v: u32| v.min(i32::MAX as u32) as i32;
        store_set("points.total", int(self.total));
        store_set("points.week", int(self.week));
        store_set("points.week_id", int(self.week_id));
        store_set("points.runs", int(self.runs));
    }

    /// Banks a run's points (total, week, runs) and returns them, without
    /// counting the play: what an online ledger does when the server cannot
    /// be reached.
    pub fn bank(&mut self, run: Run) -> u32 {
        let earned = points_for(run.score, run.won, run.new_best);
        self.total = self.total.saturating_add(earned);
        self.week = self.week_points().saturating_add(earned);
        self.week_id = self.now_week;
        self.runs = self.runs.saturating_add(1);
        self.save();
        earned
    }

    /// Counts a finished run of `game` on this device (the NEW tag), without
    /// banking points: what an online ledger keeps locally.
    pub fn count_play(&mut self, game: &'static str) {
        let plays = self.plays(game).saturating_add(1);
        match self.plays.iter_mut().find(|(g, _)| *g == game) {
            Some(entry) => entry.1 = plays,
            None => self.plays.push((game, plays)),
        }
        crate::common::label(format_args!("plays.{game}"), |key| store_set(key, plays.min(i32::MAX as u32) as i32));
    }

    fn week_points(&self) -> u32 {
        if self.week_id == self.now_week {
            self.week
        } else {
            0
        }
    }
}

impl Ledger for LocalLedger {
    fn poll(&mut self, local_now: f64) {
        self.now_week = week_of(local_now);
    }

    fn total(&self) -> Option<u32> {
        Some(self.total)
    }

    fn this_week(&self) -> Option<u32> {
        Some(self.week_points())
    }

    fn runs(&self) -> Option<u32> {
        Some(self.runs)
    }

    fn plays(&self, game: &str) -> u32 {
        self.plays.iter().find(|(g, _)| *g == game).map_or(0, |&(_, n)| n)
    }

    fn submit(&mut self, run: Run) -> RunId {
        let earned = self.bank(run);
        self.count_play(run.game);
        let id = self.next_id;
        self.next_id += 1;
        if self.earned.len() >= 8 {
            self.earned.remove(0);
        }
        self.earned.push((id, earned));
        id
    }

    fn earned(&self, run: RunId) -> Earned {
        self.earned.iter().find(|(id, _)| *id == run).map_or(Earned::Failed, |&(_, p)| Earned::Done(p))
    }

    fn busy(&self) -> bool {
        false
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
        assert_eq!(points_for(1, false, false), 1);
        assert_eq!(points_for(u32::MAX, false, false), MAX_FROM_SCORE);
        assert_eq!(points_for(400, false, false), 10);
    }

    #[test]
    fn a_round_that_scores_nothing_earns_nothing() {
        // Not even with a win or a "best" of 0: starting and ending empty
        // rounds cannot be farmed.
        assert_eq!(points_for(0, false, false), 0);
        assert_eq!(points_for(0, true, true), 0);
        // Ten empty rounds earn less than one round that scored.
        assert!((0..10).map(|_| points_for(0, false, false)).sum::<u32>() < points_for(1, false, false));
    }

    #[test]
    fn a_win_and_a_new_best_add_their_bonus() {
        assert_eq!(points_for(400, true, false), points_for(400, false, false) + WIN_BONUS);
        assert_eq!(points_for(400, false, true), points_for(400, false, false) + BEST_BONUS);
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
        let day = |days_since_epoch: f64| days_since_epoch * 86_400.0 + 3600.0;
        let monday = 20_780.0;
        assert_eq!(week_of(day(monday)), week_of(day(monday + 6.0)));
        assert_eq!(week_of(day(monday + 7.0)), week_of(day(monday)) + 1);
        assert_ne!(week_of(day(monday - 1.0)), week_of(day(monday)));
    }

    #[test]
    fn the_local_ledger_banks_runs_and_survives_a_reload() {
        let now = 20_780.0 * 86_400.0;
        let games = ["test_game"];
        let mut ledger = LocalLedger::load(now, &games);
        let before = ledger.total().unwrap();
        let id = ledger.submit(Run { game: "test_game", score: 400, won: true, new_best: true });
        let earned = 10 + WIN_BONUS + BEST_BONUS;
        assert_eq!(ledger.earned(id), Earned::Done(earned));
        assert_eq!(ledger.total(), Some(before + earned));
        assert_eq!(ledger.plays("test_game"), 1);
        assert!(ledger.is_local() && !ledger.busy());
        let reloaded = LocalLedger::load(now, &games);
        assert_eq!(reloaded.total(), ledger.total());
        assert_eq!(reloaded.this_week(), ledger.this_week());
        assert_eq!(reloaded.plays("test_game"), 1);
        // A week later the weekly count starts again, the total does not.
        let later = LocalLedger::load(now + 7.0 * 86_400.0, &games);
        assert_eq!(later.this_week(), Some(0));
        assert_eq!(later.total(), ledger.total());
    }

    #[test]
    fn a_tab_left_open_over_sunday_night_starts_a_new_week() {
        let sunday = 20_786.0 * 86_400.0 + 82_800.0;
        let mut ledger = LocalLedger::load(sunday, &["wk_game"]);
        ledger.submit(Run { game: "wk_game", score: 100, won: false, new_best: false });
        let week = ledger.this_week().unwrap();
        assert!(week >= 5);
        ledger.poll(sunday + 7200.0);
        assert_eq!(ledger.this_week(), Some(0));
        ledger.submit(Run { game: "wk_game", score: 100, won: false, new_best: false });
        assert_eq!(ledger.this_week(), Some(5));
    }

    /// A ledger that answers a frame later, as a server would: the shape the
    /// UI has to handle.
    struct SlowLedger {
        total: Option<u32>,
        waiting: Vec<(RunId, u32)>,
        done: Vec<(RunId, Earned)>,
    }

    impl Ledger for SlowLedger {
        fn poll(&mut self, _now: f64) {
            for (id, p) in self.waiting.drain(..) {
                self.total = Some(self.total.unwrap_or(0) + p);
                self.done.push((id, Earned::Done(p)));
            }
        }
        fn total(&self) -> Option<u32> {
            self.total
        }
        fn this_week(&self) -> Option<u32> {
            None
        }
        fn runs(&self) -> Option<u32> {
            None
        }
        fn plays(&self, _game: &str) -> u32 {
            0
        }
        fn submit(&mut self, run: Run) -> RunId {
            let id = self.done.len() as RunId + self.waiting.len() as RunId + 1;
            self.waiting.push((id, points_for(run.score, run.won, run.new_best)));
            id
        }
        fn earned(&self, run: RunId) -> Earned {
            self.done.iter().find(|(id, _)| *id == run).map_or(Earned::Pending, |&(_, e)| e)
        }
        fn busy(&self) -> bool {
            !self.waiting.is_empty()
        }
        fn is_local(&self) -> bool {
            false
        }
    }

    #[test]
    fn a_server_shaped_ledger_answers_later_through_the_same_interface() {
        let mut ledger: Box<dyn Ledger> = Box::new(SlowLedger { total: None, waiting: Vec::new(), done: Vec::new() });
        assert_eq!(ledger.total(), None);
        let id = ledger.submit(Run { game: "g", score: 400, won: false, new_best: false });
        assert_eq!(ledger.earned(id), Earned::Pending);
        assert!(ledger.busy());
        ledger.poll(0.0);
        assert_eq!(ledger.earned(id), Earned::Done(10));
        assert_eq!(ledger.total(), Some(10));
        assert!(!ledger.busy());
    }
}
