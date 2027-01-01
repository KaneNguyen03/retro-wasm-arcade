//! The contract between the hub (`main.rs`) and each game.

use crate::common::fixed;
use crate::i18n::{tr, S};
use macroquad::prelude::*;

pub mod hook_miner;
pub mod link_tiles;
pub mod star_flock;
pub mod tien_len;
pub mod poker;
pub mod bomb_factory;
pub mod caro;
pub mod solitaire;
pub mod xi_dach;

#[cfg(test)]
mod contract;

/// Which on-screen controls the hub shows once a touch has been seen.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum TouchControls {
    /// The game is played by tapping or dragging on the field itself.
    Pointer,
    /// The game needs a d-pad and an action button.
    Pad,
}

/// What the hub draws round a game's field.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Chrome {
    /// The arcade frame: a surround lit by the accent, a bezel, and the
    /// status panel beside or under the field.
    Arcade,
    /// A card table: one calm background, no bezel and no status panel; the
    /// field takes the room the panel would have kept.
    Table,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Status {
    Running,
    Won,
    Lost,
}

/// One item of a game's status, for the hub to draw: as a line in the HUD
/// bar, or large in the status panel beside or under the field.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Stat {
    /// The stage reached, with its name: `S::Level`, `S::Flock`.
    Stage(S, u32),
    /// Lives left, drawn as hearts.
    Lives(u32),
    /// Seconds left on a countdown (`down`), or seconds played.
    Time { secs: f32, down: bool },
    /// The score towards a target, drawn as a bar.
    Goal { score: u32, target: u32 },
    /// A number with its name, such as `S::PairsLeft`.
    Count(S, u32),
    /// The robots of seats 1 to `count`, each with its face, name and seat
    /// colour from `table_ui`; bit `seat` of `out` is set for each one
    /// knocked out, and `animals[seat]` is the animal it is drawn as.
    Robots { name: S, count: u8, out: u8, animals: [u8; 4] },
    /// Three small numbers under one name, such as a robot's speed,
    /// balloons and blast.
    Trio(S, [u8; 3]),
    /// The least and most a message takes to the server and back, in ms;
    /// `None` while there is nothing timed to go by.
    Ping(Option<(u32, u32)>),
}

impl Stat {
    /// The stat as text in the current language, as in the HUD line.
    pub fn write(&self, out: &mut String) {
        use std::fmt::Write;
        let _ = match *self {
            Stat::Stage(s, n) | Stat::Count(s, n) => write!(out, "{} {n}", tr(s)),
            Stat::Lives(n) => write!(out, "{} {n}", tr(S::Lives)),
            Stat::Time { secs, .. } => write!(out, "{}s", fixed(secs.max(0.0).ceil(), 0)),
            Stat::Goal { target, .. } => write!(out, "{} {target}", tr(S::Goal)),
            Stat::Ping(Some((least, most))) => write!(out, "{} {least}-{most} ms", tr(S::BfPing)),
            Stat::Ping(None) => write!(out, "{} —", tr(S::BfPing)),
            Stat::Trio(s, [a, b, c]) => write!(out, "{} {a} {b} {c}", tr(s)),
            Stat::Robots { name, count, out: gone, .. } => write!(out, "{} {}", tr(name), (1..=count).filter(|s| gone & 1 << s == 0).count()),
        };
    }
}

/// A hand a card table finished: the hub banks it as a run of its own.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct HandResult {
    pub score: u32,
    pub won: bool,
}

/// One frame of input, already merged from keyboard, mouse and touch.
/// Pointer coordinates are in the game's own field space.
#[derive(Clone, Copy, Debug, Default)]
pub struct Input {
    /// Horizontal axis: -1 left, 0 none, 1 right.
    pub dx: i32,
    /// Vertical axis: -1 up, 0 none, 1 down.
    pub dy: i32,
    pub action_pressed: bool,
    pub pointer: Vec2,
    pub pointer_pressed: bool,
    pub pointer_down: bool,
    /// The direction comes from the touch pad's stick.
    pub stick: bool,
}

pub trait ArcadeGame {
    /// Stable identifier, used as the high-score storage key.
    fn id(&self) -> &'static str;
    fn title(&self) -> &'static str;
    fn accent(&self) -> Color;
    /// Two short lines on the keyboard and mouse controls, which the hub
    /// shows on a desktop's wide featured card.
    fn controls_hint(&self) -> [&'static str; 2];
    fn touch_controls(&self) -> TouchControls;
    /// Played on its side on a phone (`hud::phone` for the window and for the
    /// screen, with a finger, so a narrow pane on a tablet is none): while the
    /// phone is upright the hub shows a card asking to turn it in place of
    /// the field and the pad, and the game does not run (`update` goes on
    /// with no input if it is `live_while_paused`). A tap that starts a round
    /// may ask for full screen and a landscape lock (`device::turn`).
    fn sideways(&self) -> bool {
        false
    }
    /// Draws an icon on the pad's action button, centred at `c` with radius
    /// `r` and opacity `a`, in place of `action_label`; returns false to show
    /// the label.
    fn action_icon(&self, _c: Vec2, _r: f32, _a: f32) -> bool {
        false
    }

    /// Caption of the on-screen action button, for games that use the pad,
    /// in the current language.
    fn action_label(&self) -> &'static str {
        tr(S::Fire)
    }

    /// Size of the field the game draws into, for the given orientation.
    /// Called every frame before `update` and `draw` unless `layout_fluid`
    /// takes the window.
    fn layout(&mut self, portrait: bool) -> Vec2;

    /// Lays the game out in the whole window of `size` dp with the safe
    /// area's `insets`, and says whether it draws there (1 field unit = 1
    /// dp, from the window's top left); `false` keeps `layout`'s field.
    /// Called every frame before `update` and again before `draw`.
    fn layout_fluid(&mut self, _size: Vec2, _insets: crate::ui::Insets) -> bool {
        false
    }

    /// Starts a fresh game.
    fn reset(&mut self);
    fn update(&mut self, dt: f32, input: &Input);
    /// Draws the field; the hub has already applied the field's view and
    /// clips to the field.
    fn draw(&self);
    /// Once the game is over: draws, in field units like `draw`, what the
    /// player must still read on the field, over the results card's scrim
    /// and under the card.
    fn draw_over_results(&self) {}
    /// Current screen-shake displacement, in field units.
    fn shake(&self) -> Vec2;
    /// The point (in field units) the hub's camera zooms in on and follows
    /// on a phone on its side, while there is one (`hud::Camera`); the game
    /// then reads the part in view from `common::seen`.
    fn focus(&self) -> Option<Vec2> {
        None
    }

    /// Height, in the game's own units, of the scene `preview` draws.
    fn preview_height(&self) -> f32;
    /// Draws a small looping scene for the menu card into
    /// `(0, 0)..(w, preview_height)`. `t` is the menu clock; the scene is a
    /// pure function of it and never touches the game's state.
    fn preview(&self, t: f32, w: f32);

    fn score(&self) -> u32;
    fn status(&self) -> Status;
    /// The game's status (level, time left, lives, goal), at most four
    /// items, most important first.
    fn hud_stats(&self, out: &mut Vec<Stat>);

    /// Once the game is over: one line saying why it ended, in the current
    /// language (see the "Why" strings in `i18n.rs`). Nothing while it runs.
    fn end_reason(&self, out: &mut String);

    /// Once the game is over: the headline of the results card, the game's
    /// own word for how it ended where it has one (`S::TimeUp`).
    fn end_word(&self) -> S {
        if self.status() == Status::Won {
            S::Won
        } else {
            S::Lost
        }
    }

    /// Test hook, optional: writes a compact text picture of the state that
    /// a scripted player in `tools/harness/plays` needs and cannot get from
    /// score and status, such as the board. Shown as `window.arcade.probe`
    /// in test runs only.
    fn probe(&self, _out: &mut String) {}

    /// The frame the hub draws round the field.
    fn chrome(&self) -> Chrome {
        Chrome::Arcade
    }

    /// The hub skipped this frame's update for the pause sheet: a press under
    /// way must not act once play resumes.
    fn interrupted(&mut self) {}

    /// The hub keeps calling `update`, with no input, while its pause sheet
    /// is up: an online table goes on being read.
    fn live_while_paused(&self) -> bool {
        false
    }

    /// Seconds the game can go without another frame, as nothing on it moves
    /// (`device::rest`); 0 while something does.
    fn rest(&self) -> f32 {
        0.0
    }

    /// Leaving now gives up a hand in play (a bot plays it on): the hub asks
    /// first.
    fn leave_asks(&self) -> bool {
        false
    }

    /// Whether the seat stays when the player leaves after the hub asked
    /// (`left_to_hub`); a game whose round a bot finishes says no.
    fn keeps_seat(&self) -> bool {
        self.leave_asks()
    }

    /// The leave sheet's title, its line and its leave button.
    fn leave_words(&self) -> [S; 3] {
        [S::LeaveAsk, S::LeaveBody, S::LeaveGo]
    }

    /// The player went back to the hub with no hand of their own in play
    /// (`left_to_hub`): an online table is given up as its LEAVE does, unless
    /// a hand is being played there, where a player waiting for a seat keeps
    /// their place.
    fn left(&mut self) {}

    /// The game's name as players write it, marks and all, for a card
    /// table's app bar.
    fn name(&self) -> &'static str {
        self.title()
    }

    /// A card table's app bar: writes where the table is, under the name,
    /// in the current language; returns the hand in play (0: none) and the
    /// session's result once a hand has ended, for its chip.
    fn bar_line(&self, _out: &mut String) -> (u32, Option<i32>) {
        (0, None)
    }

    /// A card table's hand that has just ended, given once: the hub banks it
    /// as a run, and the game runs on. Its status stays `Running` until the
    /// player leaves the table.
    fn take_hand_result(&mut self) -> Option<HandResult> {
        None
    }

    /// Whether the table has dealt its next hand since the last call: the
    /// hub starts that hand's run then, so time spent on the results does
    /// not age its ticket.
    fn take_hand_dealt(&mut self) -> bool {
        false
    }

    /// What the last hand the hub banked earned, in words ("+10 pts"; empty
    /// for nothing), for the table's results.
    fn hand_points(&mut self, _words: &str) {}

    /// Test hook: named rectangles, in field units, that the browser check
    /// finds as `window.arcade.targets` (the hub maps them to the page).
    /// Names are unique and every rectangle lies inside the field.
    fn targets(&self, _out: &mut Vec<(&'static str, Rect)>) {}

    /// The day the game joined the arcade (`day`): the hub tags it New for
    /// `NEW_DAYS` days.
    fn added(&self) -> u32 {
        0
    }

    /// Whether players can find the game. An unlisted game is in no lobby
    /// list, takes no run ticket and reports no run: it is in the build
    /// before the server knows its id. A test run opens it with `?game=`.
    fn listed(&self) -> bool {
        true
    }

    /// Whether this run takes a ticket and reports its score: a listed
    /// game's, unless a test's bot plays it.
    fn ranked(&self) -> bool {
        self.listed()
    }

    /// The sound the hub plays as the run ends, if any.
    fn end_sound(&self) -> Option<crate::sound::Sfx> {
        Some(if self.status() == Status::Won { crate::sound::Sfx::Win } else { crate::sound::Sfx::Lose })
    }

    /// How long the hub keeps a finished game in clear view before its
    /// results card, in seconds, where its own wait is too short to read the
    /// last moment; `None` for the hub's wait.
    fn results_wait(&self) -> Option<f32> {
        None
    }

    /// Whether the hub sounds a rise of the score; false for a game that
    /// sounds each gain itself.
    fn score_sound(&self) -> bool {
        true
    }

    /// Whether the results card shows the score and the best, as an arcade
    /// game's does; a card table's leaves them out unless it says so.
    fn shows_score(&self) -> bool {
        self.chrome() == Chrome::Arcade
    }

    /// The results card's line under the score in place of the record, such
    /// as the session's best; empty keeps the record.
    fn best_line(&self, _out: &mut String) {}
}

/// How many games of `games` are listed: they come first, in menu order.
pub fn listed(games: &[Box<dyn ArcadeGame>]) -> usize {
    games.iter().take_while(|g| g.listed()).count()
}

/// How long the hub tags a game New, in days.
pub const NEW_DAYS: u32 = 14;

/// Days from 1970-01-01 to the date `y`-`m`-`d`; the hub counts the
/// player's own days (`device::local_now`).
pub const fn day(y: u32, m: u32, d: u32) -> u32 {
    let y = if m <= 2 { y - 1 } else { y };
    let (era, yoe) = (y / 400, y % 400);
    let doy = (153 * ((m + 9) % 12) + 2) / 5 + d - 1;
    era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468
}

/// The stats as one line of text, in the current language: the HUD bar
/// shows it when there is no room for the status panel.
pub fn write_line(stats: &[Stat], out: &mut String) {
    for (i, stat) in stats.iter().enumerate() {
        if i > 0 {
            out.push_str("  ");
        }
        stat.write(out);
    }
}

/// The card games: the hub gives them a section of their own.
pub const CARD_GAMES: [&str; 2] = ["tien_len", "poker"];

/// The games the hub opens rooms of: the card games, then the games for two.
pub const ROOM_GAMES: [&str; 3] = ["tien_len", "poker", "caro"];

/// Selects the game named in a link or saved table and strips its prefix.
pub fn card_start(start: crate::tables::Start) -> (&'static str, crate::tables::Start) {
    use crate::tables::Start;
    let strip = |s: String| {
        if let Some(code) = s.strip_prefix("bomb_factory:") {
            ("bomb_factory", code.to_string())
        } else if let Some(code) = s.strip_prefix("poker:") {
            ("poker", code.to_string())
        } else if let Some(code) = s.strip_prefix("caro:") {
            ("caro", code.to_string())
        } else {
            ("tien_len", s)
        }
    };
    match start {
        Start::Room(s) => {
            let (game, code) = strip(s);
            (game, Start::Room(code))
        }
        Start::Table(s) => {
            let (game, table) = strip(s);
            (game, Start::Table(table))
        }
        s => ("tien_len", s),
    }
}

/// Opens the game `id` on `start` when it next starts.
pub fn open_online(id: &str, start: crate::tables::Start) {
    match id {
        "poker" => poker::open_online(start),
        "bomb_factory" => bomb_factory::open_online(start),
        "caro" => caro::open_online(start),
        _ => tien_len::open_online(start),
    }
}

/// All games, in menu order.
/// Leaves `game` for the hub: a hand in play keeps its seat and answers
/// `true` (the lobby says so); otherwise the game is told it was left.
pub fn left_to_hub(game: &mut dyn ArcadeGame) -> bool {
    let kept = game.keeps_seat();
    if !kept {
        game.left();
    }
    kept
}

pub fn all() -> Vec<Box<dyn ArcadeGame>> {
    vec![
        Box::new(hook_miner::HookMiner::new()),
        Box::new(link_tiles::LinkTiles::new()),
        Box::new(star_flock::StarFlock::new()),
        Box::new(tien_len::TienLen::new()),
        Box::new(poker::Poker::new()),
        Box::new(bomb_factory::BombFactory::new()),
        Box::new(solitaire::Solitaire::new()),
        Box::new(xi_dach::XiDach::new()),
        Box::new(caro::Caro::new()),
    ]
}
