//! The contract between the hub (`main.rs`) and each game.

use macroquad::prelude::*;

pub mod bomb_maze;
pub mod hook_miner;
pub mod link_tiles;
pub mod star_flock;
pub mod tank_siege;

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

    /// Size of the field the game draws into, for the given orientation.
    /// Called every frame before `update` and `draw`.
    fn layout(&mut self, portrait: bool) -> Vec2;

    /// Starts a fresh game.
    fn reset(&mut self);
    fn update(&mut self, dt: f32, input: &Input);
    /// Draws the field; the hub has already applied the field's view.
    fn draw(&self);

    fn score(&self) -> u32;
    fn status(&self) -> Status;
    /// Game-specific HUD text such as level, time left or lives.
    fn hud_line(&self) -> String;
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
