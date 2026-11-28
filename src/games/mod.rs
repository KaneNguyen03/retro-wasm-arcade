//! The contract between the hub (`main.rs`) and each game.

use crate::i18n::{tr, S};
use macroquad::prelude::*;

pub mod bomb_maze;
pub mod hook_miner;
pub mod link_tiles;
pub mod star_flock;
pub mod tank_siege;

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

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Status {
    Running,
    Won,
    Lost,
}

/// A game's kind, for the genre filter in the lobby. Every game picks one;
/// add a variant (and its `S::` name) when a port fits none.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Genre {
    Action,
    Shooter,
    Puzzle,
    Casual,
    Card,
}

impl Genre {
    /// Every genre, in the order of the filter chips.
    pub const ALL: [Genre; 5] = [Genre::Action, Genre::Shooter, Genre::Puzzle, Genre::Casual, Genre::Card];

    /// Its name in the current language.
    pub fn name(self) -> &'static str {
        tr([S::GenreAction, S::GenreShooter, S::GenrePuzzle, S::GenreCasual, S::GenreCard][self as usize])
    }

    /// Test target name of its filter chip.
    pub fn target(self) -> &'static str {
        ["genre_action", "genre_shooter", "genre_puzzle", "genre_casual", "genre_card"][self as usize]
    }
}

/// One item of a game's status, for the hub to draw: as a line in the HUD
/// bar, or large in the status panel beside or under the field.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Stat {
    /// The stage reached, with its name: `S::Level`, `S::Wave`, `S::Flock`.
    Stage(S, u32),
    /// Lives left, drawn as hearts.
    Lives(u32),
    /// Seconds left on a countdown (`down`), or seconds played.
    Time { secs: f32, down: bool },
    /// The score towards a target, drawn as a bar.
    Goal { score: u32, target: u32 },
    /// A number with its name, such as `S::Foes`.
    Count(S, u32),
}

impl Stat {
    /// The stat as text in the current language, as in the HUD line.
    pub fn write(&self, out: &mut String) {
        use std::fmt::Write;
        let _ = match *self {
            Stat::Stage(s, n) | Stat::Count(s, n) => write!(out, "{} {n}", tr(s)),
            Stat::Lives(n) => write!(out, "{} {n}", tr(S::Lives)),
            Stat::Time { secs, .. } => write!(out, "{:.0}s", secs.max(0.0).ceil()),
            Stat::Goal { target, .. } => write!(out, "{} {target}", tr(S::Goal)),
        };
    }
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
    pub action_down: bool,
    pub pointer: Vec2,
    pub pointer_pressed: bool,
    pub pointer_down: bool,
}

pub trait ArcadeGame {
    /// Stable identifier, used as the high-score storage key.
    fn id(&self) -> &'static str;
    fn title(&self) -> &'static str;
    fn accent(&self) -> Color;
    /// Two short lines for the menu card: keyboard/mouse controls.
    fn controls_hint(&self) -> [&'static str; 2];
    /// Two short lines for the menu card: touch controls.
    fn touch_hint(&self) -> [&'static str; 2];
    fn touch_controls(&self) -> TouchControls;
    /// The game's genre: the lobby files it under it and filters by it.
    fn genre(&self) -> Genre;
    /// Played with others online (the Multiplayer list) rather than alone
    /// on this device (Single player).
    fn multiplayer(&self) -> bool {
        false
    }
    /// Caption of the on-screen action button, for games that use the pad,
    /// in the current language.
    fn action_label(&self) -> &'static str {
        tr(S::Fire)
    }

    /// Size of the field the game draws into, for the given orientation.
    /// Called every frame before `update` and `draw`.
    fn layout(&mut self, portrait: bool) -> Vec2;

    /// Starts a fresh game.
    fn reset(&mut self);
    fn update(&mut self, dt: f32, input: &Input);
    /// Draws the field; the hub has already applied the field's view and
    /// clips to the field.
    fn draw(&self);
    /// Current screen-shake displacement, in field units.
    fn shake(&self) -> Vec2;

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

    /// The status as one line of text, in the current language: the HUD
    /// bar shows it when there is no room for the status panel.
    fn hud_line(&self, out: &mut String) {
        let mut stats = Vec::with_capacity(4);
        self.hud_stats(&mut stats);
        for (i, stat) in stats.iter().enumerate() {
            if i > 0 {
                out.push_str("  ");
            }
            stat.write(out);
        }
    }

    /// Once the game is over: one line saying why it ended, in the current
    /// language (see the "Why" strings in `i18n.rs`). Nothing while it runs.
    fn end_reason(&self, out: &mut String);

    /// Test hook, optional: writes a compact text picture of the state that
    /// a scripted player in `tools/harness/plays` needs and cannot get from
    /// score and status, such as the board. Shown as `window.arcade.probe`
    /// in test runs only.
    fn probe(&self, _out: &mut String) {}
}

/// All games, in menu order.
pub fn all() -> Vec<Box<dyn ArcadeGame>> {
    vec![
        Box::new(hook_miner::HookMiner::new()),
        Box::new(tank_siege::TankSiege::new()),
        Box::new(link_tiles::LinkTiles::new()),
        Box::new(star_flock::StarFlock::new()),
        Box::new(bomb_maze::BombMaze::new()),
    ]
}
