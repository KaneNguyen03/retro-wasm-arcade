//! Hooks for the browser check in `tools/harness`, reached through the
//! miniquad plugin `web/arcade_hooks.js`.
//!
//! Outbound, every frame: the hub reports the game list, the running game's
//! score and status, and where its click targets are. The page exposes them
//! as `window.arcade`, so a test can assert "scored" or "game over" and find
//! a button without reading pixels.
//!
//! Inbound, from the URL query, read once at start:
//!   `?game=<id>`  open that game instead of the menu
//!   `?seed=<n>`   seed the random generator with `n` instead of the clock
//!   `?step=<ms>`  advance every frame by exactly `ms` (1..=100) of game time
//!   `?seats=<n>`  deal offline Poker to `n` seats (2..=6); local pages only
//!   `?auto=<n>`   with `?seed=`: Bomb Factory's round `n`, a bot on the player's seat;
//!                 local pages only, and such a run takes no ticket
//!   `?replay=<n>` with `?seed=`: Bomb Factory's probe gives the golden round's hash
//!   `?map=<n>`    Bomb Factory's beach `n` (`arena::MAPS`, or their count for Random)
//! and, while running, `window.arcade.speed`: game updates per frame (1..=64),
//! so a test can fast-forward through a wait.
//!
//! Without a query string, and with nobody writing to `window.arcade`,
//! nothing here changes what the player sees. Native builds (`cargo test`)
//! get no-ops.

use macroquad::prelude::Rect;

#[cfg(target_arch = "wasm32")]
mod js {
    /// Read by miniquad's loader and compared with the `version` that
    /// `web/arcade_hooks.js` registers; bump both together.
    #[no_mangle]
    pub extern "C" fn arcade_hooks_crate_version() -> u32 {
        3
    }

    #[link(wasm_import_module = "env")]
    extern "C" {
        pub fn arcade_hook_game(id: *const u8, id_len: u32, title: *const u8, title_len: u32, best: u32);
        pub fn arcade_hook_unlisted(id: *const u8, id_len: u32);
        pub fn arcade_hook_param(key: *const u8, len: u32) -> i32;
        pub fn arcade_hook_target(name: *const u8, len: u32, x: f32, y: f32, w: f32, h: f32);
        pub fn arcade_hook_state(game: i32, score: u32, status: u32, flags: u32);
        pub fn arcade_hook_probe(text: *const u8, len: u32);
        pub fn arcade_hook_speed() -> u32;
        pub fn arcade_hook_ui(section: u32, sheet: u32, scroll: f32, scroll_max: f32);
    }
}

/// Announces one game, in menu order, with the best score the hub loaded.
/// Call for every game before the first `param("game")`.
pub fn game(id: &str, title: &str, best: u32) {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: the pointer/length pairs describe `id` and `title`, which
    // outlive the call; the JS side only reads those bytes.
    unsafe {
        js::arcade_hook_game(id.as_ptr(), id.len() as u32, title.as_ptr(), title.len() as u32, best)
    }
    #[cfg(not(target_arch = "wasm32"))]
    let _ = (id, title, best);
}

/// Names an unlisted game, after every listed one: `?game=` finds it, and
/// `window.arcade.games` does not have it.
pub fn unlisted(id: &str) {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: as in `game`.
    unsafe {
        js::arcade_hook_unlisted(id.as_ptr(), id.len() as u32)
    }
    #[cfg(not(target_arch = "wasm32"))]
    let _ = id;
}

/// A URL query parameter: `seed` and `step` as written, `game` as the index
/// of the game with that id. `None` when absent or not valid.
pub fn param(key: &str) -> Option<u32> {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: as in `game`.
    let value = unsafe { js::arcade_hook_param(key.as_ptr(), key.len() as u32) };
    #[cfg(not(target_arch = "wasm32"))]
    let value = {
        let _ = key;
        -1
    };
    u32::try_from(value).ok()
}

/// The time to advance this frame (`real` clamped to 1/30 s) and the
/// frame's real length; both the fixed step when `?step=` set one.
pub fn frame_time(real: f32) -> (f32, f32) {
    thread_local! {
        static STEP: Option<f32> = param("step").filter(|ms| (1..=100).contains(ms)).map(|ms| ms as f32 / 1000.0);
    }
    STEP.with(|step| step.map_or((real.min(1.0 / 30.0), real), |s| (s, s)))
}

/// True in a test run, that is when the page was opened with `?seed=`.
pub fn testing() -> bool {
    thread_local! {
        static TESTING: bool = param("seed").is_some();
    }
    TESTING.with(|t| *t)
}

/// Game updates to run this frame: 1, unless a test set `window.arcade.speed`.
pub fn speed() -> u32 {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: no arguments; the JS side returns a number.
    let speed = unsafe { js::arcade_hook_speed() };
    #[cfg(not(target_arch = "wasm32"))]
    let speed = 1;
    speed.clamp(1, 64)
}

/// Publishes the running game's `ArcadeGame::probe` text.
pub fn probe(text: &str) {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: as in `game`.
    unsafe {
        js::arcade_hook_probe(text.as_ptr(), text.len() as u32)
    }
    #[cfg(not(target_arch = "wasm32"))]
    let _ = text;
}

/// Names a rectangle, in CSS pixels, that takes clicks and taps this frame.
pub fn target(name: &str, rect: Rect, scale: f32) {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: as in `game`.
    unsafe {
        js::arcade_hook_target(
            name.as_ptr(),
            name.len() as u32,
            rect.x * scale,
            rect.y * scale,
            rect.w * scale,
            rect.h * scale,
        )
    }
    #[cfg(not(target_arch = "wasm32"))]
    let _ = (name, rect, scale);
}

/// The lobby's state this frame: the section (0 games, 1 ranking, 2
/// profile), whether the settings sheet is open, and how far the section
/// is scrolled out of how far it can be. Call before `state`.
pub fn ui(section: u32, sheet: bool, scroll: f32, scroll_max: f32) {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: plain numbers only.
    unsafe {
        js::arcade_hook_ui(section, sheet as u32, scroll, scroll_max)
    }
    #[cfg(not(target_arch = "wasm32"))]
    let _ = (section, sheet, scroll, scroll_max);
}

/// Ends a frame's report. `game` is the running game's index, `None` on the
/// menu; `status` is 0 running, 1 won, 2 lost; `moving` is the shutter;
/// `table` that the game runs under `Chrome::Table`.
pub fn state(game: Option<usize>, score: u32, status: u32, paused: bool, moving: bool, table: bool) {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: plain numbers only.
    unsafe {
        js::arcade_hook_state(
            game.map_or(-1, |g| g as i32),
            score,
            status,
            paused as u32 | (moving as u32) << 1 | (table as u32) << 3,
        )
    }
    #[cfg(not(target_arch = "wasm32"))]
    let _ = (game, score, status, paused, moving, table);
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_slow_frame_is_clamped_for_the_game_but_not_for_the_guard() {
        assert_eq!(super::frame_time(0.1), (1.0 / 30.0, 0.1));
        assert_eq!(super::frame_time(0.01), (0.01, 0.01));
    }
}
