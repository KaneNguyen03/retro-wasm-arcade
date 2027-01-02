//! Rules every game must meet, checked for each entry of `games::all()`.
//! A new game is covered as soon as it is registered there; its own rules
//! still need tests in its own file (see docs/adding-a-game.md).

use super::{all, day, ArcadeGame, Chrome, Input, Status};
use macroquad::prelude::vec2;

/// A varied but repeatable stream of input: every direction, the action
/// button, and a pointer that wanders over and beyond the field.
fn input(step: usize, field: macroquad::prelude::Vec2) -> Input {
    let k = step / 7;
    let pressed = step % 5 == 0;
    Input {
        dx: [0, 1, 0, -1, 1, -1][k % 6],
        dy: [1, 0, -1, 0, 0, 1][(k / 2) % 6],
        action_pressed: pressed,
        pointer: vec2(
            field.x * ((step * 37 % 120) as f32 / 100.0 - 0.1),
            field.y * ((step * 53 % 120) as f32 / 100.0 - 0.1),
        ),
        pointer_pressed: step % 3 == 0,
        pointer_down: step % 3 < 2,
        stick: k % 2 == 0,
        touch: k % 3 == 0,
    }
}

/// The HUD line the hub would draw for the game's status.
fn hud(game: &dyn ArcadeGame) -> String {
    let mut stats = Vec::new();
    game.hud_stats(&mut stats);
    let mut out = String::new();
    super::write_line(&stats, &mut out);
    out
}

#[test]
fn ids_are_unique_and_snake_case() {
    let games = all();
    for (i, game) in games.iter().enumerate() {
        let id = game.id();
        let snake = id.starts_with(|c: char| c.is_ascii_lowercase())
            && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_');
        assert!(snake, "id {id:?} must be snake_case: it is a storage key and a URL parameter");
        assert!(games[..i].iter().all(|other| other.id() != id), "id {id:?} is used twice");
    }
}

#[test]
fn every_game_describes_itself() {
    for game in all() {
        let id = game.id();
        assert!(!game.title().trim().is_empty(), "{id}: empty title");
        assert!(game.title().chars().all(crate::common::drawable), "{id}: the font must draw every letter of the title");
        for line in game.controls_hint() {
            assert!(!line.trim().is_empty() && line.is_ascii(), "{id}: hint lines must be non-empty ASCII");
        }
        assert!(!game.action_label().is_empty(), "{id}: empty action label");
        assert!(game.accent().a == 1.0, "{id}: the accent colour must be opaque");
        assert!(game.preview_height() > 0.0, "{id}: preview_height must be positive");
    }
}

#[test]
fn every_game_has_a_line_for_the_featured_card_and_a_past_day_it_was_added() {
    assert_eq!((day(1970, 1, 1), day(2000, 2, 29), day(2026, 11, 28)), (0, 11_016, 20_785));
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).expect("a clock after 1970");
    let today = (now.as_secs() / 86_400) as u32;
    for game in all() {
        let id = game.id();
        assert!(crate::i18n::game_line(id).is_some(), "{id}: no line for the featured card in i18n::game_line");
        assert!(game.added() <= today + 1, "{id}: added in the future");
    }
}

#[test]
fn layout_gives_a_usable_field_in_both_orientations() {
    for mut game in all() {
        for portrait in [false, true] {
            let field = game.layout(portrait);
            assert!(field.x >= 100.0 && field.y >= 100.0, "{}: field {field} is too small", game.id());
            assert!(field.x.is_finite() && field.y.is_finite(), "{}: field {field}", game.id());
        }
    }
}

#[test]
fn reset_starts_a_running_game_with_no_score() {
    for mut game in all() {
        game.layout(false);
        game.reset();
        assert_eq!(game.status(), Status::Running, "{}", game.id());
        assert_eq!(game.score(), 0, "{}", game.id());
        if game.chrome() == Chrome::Arcade {
            assert!(!hud(game.as_ref()).is_empty(), "{}: empty HUD line", game.id());
        }
    }
}

/// Two minutes of game time under arbitrary input, in both orientations:
/// nothing may panic, the HUD line must stay short enough for the bar, and
/// the hub keeps calling `update` after the end, as it does in the browser.
#[test]
fn two_minutes_of_arbitrary_input_do_not_break_a_game() {
    for mut game in all() {
        for portrait in [false, true] {
            let field = game.layout(portrait);
            game.reset();
            for step in 0..3600 {
                game.layout(portrait);
                let over = game.status() != Status::Running;
                let frame = if over { Input::default() } else { input(step, field) };
                game.update(1.0 / 30.0, &frame);
                assert!(!over || game.status() != Status::Running, "{}: a finished game restarted itself", game.id());
                let shake = game.shake();
                assert!(shake.x.is_finite() && shake.y.is_finite(), "{}: shake {shake}", game.id());
                let line = hud(game.as_ref());
                assert!(line.len() <= 48 && line.is_ascii(), "{}: HUD line {line:?} is too long or not ASCII", game.id());
            }
        }
    }
}

#[test]
fn reset_after_play_gives_a_fresh_game() {
    for mut game in all() {
        let field = game.layout(false);
        game.reset();
        for step in 0..900 {
            game.update(1.0 / 30.0, &input(step, field));
        }
        game.reset();
        assert_eq!(game.status(), Status::Running, "{}", game.id());
        assert_eq!(game.score(), 0, "{}", game.id());
    }
}

#[test]
fn a_card_tables_app_bar_reads_in_both_languages() {
    use crate::common::drawable;
    use crate::i18n::{set_lang, Lang};
    for lang in [Lang::En, Lang::Vi] {
        set_lang(lang);
        for mut game in all() {
            let id = game.id();
            let field = game.layout(true);
            game.reset();
            let table = game.chrome() == Chrome::Table;
            assert!(!game.name().trim().is_empty() && game.name().chars().all(drawable), "{id}: name {:?}", game.name());
            let mut line = String::new();
            for step in 0..1800 {
                assert!(table || !(game.live_while_paused() || game.leave_asks()), "{id}: only a card table goes on under the pause sheet");
                line.clear();
                let (hand, _) = game.bar_line(&mut line);
                assert!(table || (line.is_empty() && hand == 0), "{id}: an arcade game has no app bar");
                assert!(line.chars().all(drawable) && line.chars().count() <= 40, "{id}: line {line:?}");
                game.update(1.0 / 30.0, &input(step, field));
            }
        }
    }
    set_lang(Lang::En);
}

/// A frame of zero length (a paused tab coming back) must be harmless.
#[test]
fn a_zero_length_frame_is_harmless() {
    for mut game in all() {
        game.layout(false);
        game.reset();
        let score = game.score();
        game.update(0.0, &Input::default());
        assert_eq!(game.status(), Status::Running, "{}", game.id());
        assert_eq!(game.score(), score, "{}", game.id());
    }
}

/// The status and the end reason are in the player's language, in letters
/// the fonts draw, and every game that ends says why.
#[test]
fn status_and_end_reason_read_in_both_languages() {
    use crate::common::drawable;
    use crate::i18n::{set_lang, tr, Lang};
    for lang in [Lang::En, Lang::Vi] {
        set_lang(lang);
        for mut game in all() {
            let field = game.layout(false);
            game.reset();
            let mut stats = Vec::new();
            game.hud_stats(&mut stats);
            let least = if game.chrome() == Chrome::Arcade { 1 } else { 0 };
            assert!((least..=4).contains(&stats.len()), "{}: {} stats", game.id(), stats.len());
            let mut reason = String::new();
            game.end_reason(&mut reason);
            assert!(reason.is_empty(), "{}: a reason before the end", game.id());
            for step in 0..3600 {
                if game.status() != Status::Running {
                    break;
                }
                game.update(1.0 / 30.0, &input(step, field));
            }
            let line = hud(game.as_ref());
            assert!(line.chars().all(drawable) && line.chars().count() <= 48, "{}: HUD line {line:?}", game.id());
            assert!(game.action_label().chars().all(drawable));
            if game.status() != Status::Running {
                game.end_reason(&mut reason);
                assert!(!reason.is_empty() && reason.chars().all(drawable), "{}: reason {reason:?}", game.id());
                assert!(!reason.contains("{}"), "{}: a template left unfilled: {reason:?}", game.id());
                let word = tr(game.end_word()).to_lowercase();
                assert!(!reason.to_lowercase().contains(&word), "{}: the reason {reason:?} repeats the title {word:?}", game.id());
            }
        }
    }
    set_lang(Lang::En);
}

/// The harness targets a game names itself: unique names, each wholly
/// inside the field, through a minute of play in both orientations.
#[test]
fn targets_are_unique_and_inside_the_field() {
    for mut game in all() {
        for portrait in [false, true] {
            let field = game.layout(portrait);
            game.reset();
            let mut out = Vec::new();
            for step in 0..1800 {
                game.layout(portrait);
                game.update(1.0 / 30.0, &input(step, field));
                out.clear();
                game.targets(&mut out);
                for (i, (name, r)) in out.iter().enumerate() {
                    assert!(out[..i].iter().all(|(n, _)| n != name), "{}: target {name:?} twice", game.id());
                    let inside = r.w > 0.0 && r.h > 0.0 && r.x >= -0.01 && r.y >= -0.01 && r.right() <= field.x + 0.01 && r.bottom() <= field.y + 0.01;
                    assert!(inside, "{}: target {name:?} {r:?} outside the field {field}", game.id());
                }
            }
        }
    }
}
