//! Neon Arcade hub: the lobby (`lobby.rs`) and, for the running game, the
//! compact HUD, the pause sheet, the results card, input merging (keyboard,
//! mouse, touch) and high-score and points bookkeeping. Switching games
//! never reloads the page: every game lives in memory and is simply reset
//! when it is entered.

mod art;
mod chat;
mod card_lobby;
mod card_ui;
mod cards_art;
mod common;
mod device;
mod emoji;
mod fun;
mod games;
mod harness;
mod hud;
mod i18n;
mod kit;
mod lobby;
mod online;
mod points;
mod post;
mod sound;
mod table;
mod table_ui;
mod tables;
mod theme;
mod ui;

use art::{ease_back, ease_out, hex, mix, tint};
use common::*;
use games::{ArcadeGame, Chrome, Input, Stat, Status, TouchControls};
use hud::{Layout, GAP};
use i18n::{tr, S};
use lobby::Lobby;
use macroquad::prelude::*;
use points::{Earned, Ledger, Run, RunId};
use sound::{Setting, Sfx};
use std::f32::consts::TAU;
use ui::{ink, Icon, Insets, Look, Taps};

/// Seconds the transition takes to cover the old screen, and to uncover the
/// new one.
const COVER: f32 = 0.2;
const UNCOVER: f32 = 0.28;
/// Seconds a finished game keeps animating before its card drops in: long
/// enough to watch the wreck, longer to enjoy a win.
const LOSS_DELAY: f32 = 1.0;
const WIN_DELAY: f32 = 1.7;
/// Seconds the results card ignores input once it starts to drop in, so that
/// a key still being hammered from play (Space fires in three of the games)
/// cannot dismiss it unread.
const PANEL_GRACE: f32 = 0.3;

/// Seconds since the results card started to drop in; negative while the
/// finished game is still playing out underneath.
fn panel_shown(status: Status, age: f32) -> f32 {
    age - if status == Status::Won { WIN_DELAY } else { LOSS_DELAY }
}

/// Whether the pause sheet or results card answers Space, Enter and its
/// buttons.
fn panel_listens(paused: bool, shown: f32) -> bool {
    paused || shown > PANEL_GRACE
}

fn conf() -> macroquad::conf::Conf {
    // Every field is spelled out: miniquad's `Conf::default()` carries a
    // 21.5 KB window icon that the web build never reads
    // (https://docs.rs/miniquad/0.4.11/src/miniquad/conf.rs.html).
    macroquad::conf::Conf {
        miniquad_conf: Conf {
            window_title: "Neon Arcade".to_owned(),
            window_width: 1100,
            window_height: 700,
            high_dpi: true,
            fullscreen: false,
            sample_count: 1,
            window_resizable: true,
            icon: None,
            platform: Default::default(),
        },
        update_on: Some(Default::default()),
        default_filter_mode: FilterMode::Linear,
        // The sprites are many small triangles: larger batches keep the
        // number of draw calls per frame low.
        draw_call_vertex_capacity: 12_000,
        draw_call_index_capacity: 18_000,
    }
}

/// How a finished run ended, kept for the results card.
struct Outcome {
    status: Status,
    new_best: bool,
    /// The run as submitted to the ledger, for the points it earned.
    run: RunId,
    age: f32,
}

struct Session {
    game: usize,
    paused: bool,
    leave_sheet: bool,
    /// Seconds since the pause sheet opened.
    pause_age: f32,
    outcome: Option<Outcome>,
    /// Whether the touch action button was held last frame (for edge detection).
    action_held: bool,
}

enum Screen {
    Menu,
    Playing(Session),
}

/// A fade through the night between the lobby and a game.
struct Transition {
    age: f32,
    /// The game to start once covered, or `None` for the lobby.
    to: Option<usize>,
    swapped: bool,
    color: Color,
}

struct Hub {
    games: Vec<Box<dyn ArcadeGame>>,
    best: Vec<HighScore>,
    ledger: Box<dyn Ledger>,
    lobby: Lobby,
    screen: Screen,
    transition: Option<Transition>,
    taps: Taps,
    touch_seen: bool,
    clock: f32,
    /// Every active contact this frame: all touches, plus the mouse while held.
    contacts: Vec<Vec2>,
    /// Reused buffers for the game's HUD line, status and end reason.
    hud: String,
    stats: Vec<Stat>,
    reason: String,
    /// Reused buffer for the game's harness targets.
    targets: Vec<(&'static str, Rect)>,
    /// Back presses (browser Back, Android's back gesture) seen so far,
    /// and one that came during a transition, still to handle.
    backs: u32,
    back_queued: bool,
    /// Confetti over the win card.
    confetti: Fx,
}

impl Hub {
    fn new() -> Self {
        let games = games::all();
        let best: Vec<HighScore> = games.iter().map(|g| HighScore::load(g.id())).collect();
        for (game, best) in games.iter().zip(&best) {
            harness::game(game.id(), game.title(), best.best());
        }
        let lobby = Lobby::new(games.len());
        let ids: Vec<&'static str> = games.iter().map(|g| g.id()).collect();
        Self {
            games,
            best,
            // The one place that decides where points live: the arcade
            // server when web/arcade_net.js names one and it answers, this
            // device otherwise (src/online.rs).
            ledger: Box::new(online::OnlineLedger::load(device::local_now(), &ids)),
            lobby,
            screen: Screen::Menu,
            transition: None,
            taps: Taps::default(),
            // A phone or tablet gets touch hints and the pad from the start.
            touch_seen: device::coarse_pointer(),
            clock: 0.0,
            contacts: Vec::with_capacity(8),
            hud: String::with_capacity(64),
            stats: Vec::with_capacity(4),
            reason: String::with_capacity(64),
            targets: Vec::new(),
            backs: device::back_presses(),
            back_queued: false,
            confetti: Fx::default(),
        }
    }

    fn start(&mut self, game: usize) {
        self.games[game].reset();
        self.ledger.start(self.games[game].id());
        self.confetti.clear();
        self.screen = Screen::Playing(Session {
            game,
            paused: false,
            leave_sheet: false,
            pause_age: 0.0,
            outcome: None,
            action_held: false,
        });
    }

    /// Begins the transition towards a game or back to the lobby.
    fn go(&mut self, to: Option<usize>) {
        if self.transition.is_none() {
            sound::play(if to.is_some() { Sfx::Select } else { Sfx::Back });
            let color = to.map_or(pal::CYAN, |i| self.games[i].accent());
            self.transition = Some(Transition {
                age: 0.0,
                to,
                swapped: false,
                color,
            });
        }
    }

    fn read_pointer(&mut self, ui: &View, enabled: bool) {
        let dpi = screen_dpi_scale();
        let touches = touches();
        self.contacts.clear();
        self.contacts.extend(
            touches
                .iter()
                .filter(|t| !matches!(t.phase, TouchPhase::Ended | TouchPhase::Cancelled))
                .map(|t| ui.to_world(t.position / dpi)),
        );
        if !touches.is_empty() {
            self.touch_seen = true;
        }
        let pos = ui.to_world(mouse_position().into());
        let down = is_mouse_button_down(MouseButton::Left);
        if down {
            self.contacts.push(pos);
        }
        // Pixels from the browser, or lines (about 40 px each).
        let wy = -mouse_wheel().1;
        let wheel = if wy.abs() < 10.0 { wy * 40.0 } else { wy } / ui.scale;
        self.taps.update(
            pos,
            down,
            is_mouse_button_pressed(MouseButton::Left),
            is_mouse_button_released(MouseButton::Left),
            wheel,
            enabled,
        );
    }

    fn frame(&mut self) {
        let dt = harness::frame_time(get_frame_time().min(1.0 / 30.0));
        self.clock += dt;
        // Glow: draw this frame into the scene target, or straight out,
        // unless the running game holds it off.
        let hold = matches!(&self.screen, Screen::Playing(s) if !self.games[s.game].glow());
        post::begin(get_frame_time(), hold);
        // Builds the music loop a bar a frame once audio is unlocked.
        sound::update();
        // Collects answers about submitted runs (at once, while local).
        self.ledger.poll(device::local_now());
        prepare_fonts();
        let (ui, w, h) = ui::view();
        let inset = Insets::read(ui.scale);
        // While the transition runs nothing underneath can be pressed.
        let busy = self.transition.is_some();
        self.read_pointer(&ui, !busy);
        // A Back during a transition waits for it to end.
        let backs = device::back_presses();
        self.back_queued |= backs != self.backs;
        self.backs = backs;
        let back = self.back_queued && !busy;
        if back {
            self.back_queued = false;
        }
        ui.apply();
        // Keys M (sound) and G (glow) work everywhere.
        if !busy {
            if is_key_pressed(KeyCode::M) {
                sound::cycle();
            }
            if is_key_pressed(KeyCode::G) {
                post::toggle();
                sound::play(Sfx::Select);
            }
        }
        match self.screen {
            Screen::Menu => {
                let mut taps = self.taps;
                let cx = lobby::Ctx {
                    games: &self.games,
                    best: &self.best,
                    ledger: self.ledger.as_ref(),
                    ui: &ui,
                    w,
                    h,
                    inset,
                    clock: self.clock,
                    dt,
                    touch: self.touch_seen,
                    back: back && !busy,
                };
                if let Some(game) = self.lobby.frame(&cx, &mut taps) {
                    if !busy {
                        self.go(Some(game));
                    }
                }
            }
            Screen::Playing(_) => self.play(&ui, w, h, inset, dt, busy, back),
        }

        if let Some(t) = &mut self.transition {
            t.age += dt;
            let reduced = lobby::reduced_motion();
            let (cover, uncover) = if reduced { (0.1, 0.12) } else { (COVER, UNCOVER) };
            let swap = (!t.swapped && t.age >= cover).then_some(t.to);
            t.swapped |= swap.is_some();
            let k = if t.age < cover {
                ease_out(t.age / cover)
            } else {
                1.0 - ease_out(((t.age - cover) / uncover).min(1.0))
            };
            draw_transition(w, h, k, t.color, reduced);
            let done = t.age >= cover + uncover;
            if let Some(to) = swap {
                match to {
                    Some(game) => self.start(game),
                    None => self.screen = Screen::Menu,
                }
            }
            if done {
                self.transition = None;
            }
        }
        post::end();
        let live = matches!(&self.screen, Screen::Playing(s) if !s.paused && s.outcome.is_none()) && self.transition.is_none();
        chat::end_frame(live);

        // History entries stand between a run (or the open settings sheet)
        // and the page before, so Back comes to us instead of leaving: two
        // in a run (pause, then lobby), one on a sheet or card.
        let leaving = self.transition.as_ref().is_some_and(|t| t.to.is_none());
        device::guard_back(match &self.screen {
            Screen::Playing(_) if leaving => 0,
            Screen::Playing(s) if s.paused || s.outcome.is_some() => 1,
            Screen::Playing(_) => 2,
            Screen::Menu => self.lobby.sheet_open() as u32,
        });

        // Test hook: what is on screen now, for tools/harness.
        let moving = self.transition.is_some();
        match &self.screen {
            Screen::Menu => {
                let (scroll, max) = self.lobby.scroll_state();
                harness::ui(self.lobby.section as u32, self.lobby.sheet_open(), scroll, max);
                harness::state(None, 0, 0, false, moving, post::active(), false);
            }
            Screen::Playing(session) => {
                let game = &self.games[session.game];
                let status = match game.status() {
                    Status::Running => 0,
                    Status::Won => 1,
                    Status::Lost => 2,
                };
                if harness::testing() {
                    self.hud.clear();
                    game.probe(&mut self.hud);
                    harness::probe(&self.hud);
                }
                harness::ui(0, false, 0.0, 0.0);
                let table = game.chrome() == Chrome::Table;
                harness::state(Some(session.game), game.score(), status, session.paused, moving, post::active(), table);
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn play(&mut self, ui: &View, w: f32, h: f32, inset: Insets, dt: f32, busy: bool, back: bool) {
        let Screen::Playing(session) = &mut self.screen else {
            return;
        };
        let taps = self.taps;
        let index = session.game;
        let game = &mut self.games[index];
        let best = &mut self.best[index];
        let accent = game.accent();
        let portrait = h > w;
        let reduced = lobby::reduced_motion();
        let table = game.chrome() == Chrome::Table;

        // Layout (`hud.rs`): HUD bar or side columns, optional touch pad, the
        // field in what is left, the status panel beside or under it.
        let lay = if table { Layout::bar(w, h, inset) } else { Layout::new(w, h, inset, self.touch_seen && game.touch_controls() == TouchControls::Pad) };
        let hud_h = lay.hud_h;
        let pad = &lay.pad;
        let layout = game.layout(portrait);
        let field = lay.field_with(layout, !table);
        let field_view = ui.fit(field, layout);
        self.stats.clear();
        game.hud_stats(&mut self.stats);
        let status = if table { None } else { lay.status(field, self.stats.len()) };
        let over = session.outcome.is_some();
        let (menu_rect, restart_rect, pause_rect) = (lay.menu, lay.restart, lay.pause);
        harness::target("field", field, ui.scale);
        harness::target("menu", menu_rect, ui.scale);
        // Behind the results card, restart and pause are dimmed and off: the
        // card's PLAY AGAIN is the one way on.
        if !over {
            if !table {
                harness::target("restart", restart_rect, ui.scale);
            }
            harness::target("pause", pause_rect, ui.scale);
        }
        if let Some((panel, _)) = status {
            harness::target("status", panel, ui.scale);
        }
        if let Some(pad) = pad {
            let (s, a) = (pad.stick_radius, pad.action_radius);
            harness::target("stick", Rect::new(pad.stick.x - s, pad.stick.y - s, s * 2.0, s * 2.0), ui.scale);
            harness::target("action", Rect::new(pad.action.x - a, pad.action.y - a, a * 2.0, a * 2.0), ui.scale);
        }

        // Merge keyboard, mouse and touch into one Input for the game.
        let key = |keys: &[KeyCode]| !busy && keys.iter().any(|&k| is_key_down(k));
        let mut dx = key(&[KeyCode::Right, KeyCode::D]) as i32 - key(&[KeyCode::Left, KeyCode::A]) as i32;
        let mut dy = key(&[KeyCode::Down, KeyCode::S]) as i32 - key(&[KeyCode::Up, KeyCode::W]) as i32;
        let mut action_down = key(&[KeyCode::Space]);
        let mut action_pressed = !busy && is_key_pressed(KeyCode::Space);
        let mut pad_state = ((0, 0), false);
        if let (Some(pad), false) = (pad, busy) {
            pad_state = pad.read(&self.contacts);
            if pad_state.0 != (0, 0) {
                (dx, dy) = pad_state.0;
            }
            action_down |= pad_state.1;
            action_pressed |= pad_state.1 && !session.action_held;
        }
        session.action_held = pad_state.1;
        let on_hud = lay.on_hud(taps.pos, status.map(|s| s.0));
        let on_pad = pad.as_ref().is_some_and(|p| p.contains(taps.pos));
        let on_field = !on_hud && !on_pad && !busy;
        let input = Input {
            dx,
            dy,
            action_pressed,
            action_down,
            pointer: field_view.to_world(ui.offset + taps.pos * ui.scale),
            pointer_pressed: taps.pressed && on_field,
            pointer_down: held_this_frame(taps.down, taps.pressed) && on_field,
        };

        // Either the game runs, or a sheet is up and takes the input.
        let mut restart = false;
        let mut leave = false;
        let shown = session.outcome.as_ref().map_or(0.0, |o| panel_shown(o.status, o.age));
        if session.paused {
            session.pause_age += dt;
            game.interrupted();
            if game.live_while_paused() {
                for _ in 0..harness::speed() {
                    game.update(dt, &Input::default());
                }
            }
        }
        if session.paused || session.outcome.is_some() {
            if let (Some(outcome), false) = (&mut session.outcome, session.paused) {
                // A finished game keeps animating under its card.
                for _ in 0..harness::speed() {
                    outcome.age += dt;
                    game.update(dt, &Input::default());
                }
            }
        } else {
            let score_before = game.score();
            // One update a frame, unless the test hook fast-forwards.
            let mut step = input;
            for _ in 0..harness::speed() {
                game.update(dt, &step);
                step.action_pressed = false;
                step.pointer_pressed = false;
                if game.status() != Status::Running {
                    break;
                }
            }
            let gained = game.score().saturating_sub(score_before);
            if gained >= 250 {
                sound::play(Sfx::Bonus);
            } else if gained > 0 {
                sound::play(Sfx::Score);
            }
            let status = game.status();
            if status != Status::Running {
                sound::play(if status == Status::Won { Sfx::Win } else { Sfx::Lose });
                let new_best = best.submit(game.score());
                let run = self.ledger.submit(Run {
                    game: game.id(),
                    score: game.score(),
                    won: status == Status::Won,
                    new_best,
                });
                session.outcome = Some(Outcome {
                    status,
                    new_best,
                    run,
                    age: 0.0,
                });
            }
        }

        // Backdrop: one calm surface at a card table; otherwise a dim
        // surround lit by the game's colour, and a bezel.
        if table {
            art::rect(0.0, 0.0, w, h, theme::BG);
        } else {
            art::vgrad(0.0, 0.0, w, h, mix(ink::NIGHT, accent, 0.05), mix(ink::DUSK, accent, 0.03));
            art::glow(field.center(), field.w.max(field.h) * 0.9, alpha(accent, 0.12));
            let bezel = Rect::new(field.x - 6.0, field.y - 6.0, field.w + 12.0, field.h + 12.0);
            art::rrect(Rect::new(bezel.x + 1.0, bezel.y + 4.0, bezel.w, bezel.h), 10.0, alpha(pal::INK, 0.6));
            art::rrect_v(bezel, 10.0, mix(ink::LINE, accent, 0.4), shade(ink::LINE, 0.6));
            art::rect(field.x - 2.0, field.y - 2.0, field.w + 4.0, field.h + 4.0, shade(accent, 0.5));
        }

        // The field itself, clipped to its glass and shaken by the game.
        let shake = if session.paused || reduced { Vec2::ZERO } else { game.shake() };
        let shaken = View {
            scale: field_view.scale,
            offset: field_view.offset + shake * field_view.scale,
        };
        clip(Some(field));
        shaken.apply();
        art::Frame::smooth(table);
        game.draw();
        art::Frame::smooth(false);
        ui.apply();
        if !table {
            art::vgrad(field.x, field.y, field.w, 12.0, alpha(pal::INK, 0.3), alpha(pal::INK, 0.0));
            art::vgrad(field.x, field.bottom() - 12.0, field.w, 12.0, alpha(pal::INK, 0.0), alpha(pal::INK, 0.3));
        }
        clip(None);
        if harness::testing() {
            self.targets.clear();
            game.targets(&mut self.targets);
            let k = field.w / layout.x;
            for &(name, r) in &self.targets {
                harness::target(name, Rect::new(field.x + r.x * k, field.y + r.y * k, r.w * k, r.h * k), ui.scale);
            }
        }

        let sheet_up = session.paused || shown > 0.0;
        let mut hud_taps = taps;
        hud_taps.enabled = taps.enabled && !busy;
        let mut ask_leave = false;
        let toggle_pause;
        let score = game.score();
        let top = best.best().max(score);
        if table {
            let mut bar_taps = hud_taps;
            bar_taps.enabled &= !session.paused;
            self.hud.clear();
            let (hand, chip) = game.bar_line(&mut self.hud);
            if hand > 0 {
                use std::fmt::Write;
                let _ = write!(self.hud, " · {} {hand}", tr(S::PkHandNo));
            }
            let (back, more) = hud::app_bar(&bar_taps, &lay, game.name(), &self.hud, chip);
            ask_leave = back;
            toggle_pause = more;
        } else {
            // HUD: back, title (and the status line when the panel has no
            // room), score, restart, pause; across the top, or in side columns.
            match lay.columns {
                Some((left, right)) => {
                    for col in [left, right] {
                        art::rect(col.x, 0.0, col.w, h, alpha(ink::NIGHT, 0.55));
                    }
                    art::rect(left.right() - 1.0, 0.0, 1.0, h, alpha(accent, 0.35));
                    art::rect(right.x, 0.0, 1.0, h, alpha(accent, 0.35));
                }
                None => {
                    art::vgrad(0.0, 0.0, w, hud_h, alpha(ink::NIGHT, 0.97), alpha(mix(ink::NIGHT, accent, 0.08), 0.92));
                    art::rect(0.0, hud_h - 1.0, w, 1.0, alpha(accent, 0.5));
                }
            }
            leave |= ui::icon_button(&hud_taps, menu_rect, Icon::Back, pal::WHITE, self.clock);
            let mut live_taps = hud_taps;
            live_taps.enabled = hud_taps.enabled && !over;
            restart |= ui::icon_button(&live_taps, restart_rect, Icon::Restart, accent, self.clock);
            toggle_pause = ui::icon_button(&live_taps, pause_rect, Icon::Pause, accent, self.clock);
            if over {
                for r in [restart_rect, pause_rect] {
                    art::rrect(Rect::new(r.x - 1.0, r.y - 1.0, r.w + 2.0, r.h + 4.0), 14.0, alpha(ink::NIGHT, 0.65));
                }
            }
            // Score pill: the score, and the best under it.
            let pill = match lay.columns {
                Some(_) => lay.pill,
                None => {
                    let score_w = label(format_args!("{score}"), |s| text_width(s, 24.0));
                    let best_w = label(format_args!("{} {top}", tr(S::Best)), |s| text_width(s, ui::size::CAPTION));
                    let pill_w = score_w.max(best_w) + 26.0;
                    Rect::new(lay.pill.x - pill_w, lay.pill.y, pill_w, lay.pill.h)
                }
            };
            art::rrect(pill, 12.0, alpha(accent, 0.45));
            art::rrect_v(Rect::new(pill.x + 1.5, pill.y + 1.5, pill.w - 3.0, pill.h - 3.0), 10.5, hex(0x1a1536), ink::CARD_LOW);
            let (score_y, best_y, best_size) = if pill.h > 48.0 { (27.0, 44.0, ui::size::LABEL) } else { (25.0, 40.0, ui::size::CAPTION) };
            label(format_args!("{score}"), |s| ui::center_fit(s, pill.center().x, pill.y + score_y, 24.0, pill.w - 12.0, tint(accent, 0.45)));
            label(format_args!("{} {top}", tr(S::Best)), |s| ui::center_fit(s, pill.center().x, pill.y + best_y, best_size, pill.w - 10.0, ink::GOLD));
            if lay.title_room > 0.0 {
                let tx = lay.title.x;
                let room = (pill.x - 10.0 - tx).max(10.0);
                let title_size = ui::fit(game.title(), ui::size::TITLE, room);
                if status.is_some() {
                    // The status has its panel: the title alone, centred in the bar.
                    text_shadow(game.title(), tx, lay.title.y + 35.0, title_size, accent);
                } else {
                    text_shadow(game.title(), tx, lay.title.y + 25.0, title_size, accent);
                    self.hud.clear();
                    games::write_line(&self.stats, &mut self.hud);
                    let (line, line_size) = ui::fitted(&self.hud, ui::size::LABEL, room);
                    text(&line, tx, lay.title.y + 44.0, line_size, ink::SOFT);
                }
            } else if let (Some((left, _)), None) = (lay.columns, status) {
                // Side columns with no room for the panel anywhere: the status
                // as lines under the back button, never nowhere.
                for (i, stat) in self.stats.iter().enumerate() {
                    self.hud.clear();
                    stat.write(&mut self.hud);
                    ui::text_fit(&self.hud, left.x + 10.0, menu_rect.bottom() + 22.0 + i as f32 * 18.0, ui::size::LABEL, left.w - 20.0, ink::SOFT);
                }
            }
            if let Some((panel, column)) = status {
                hud::status_panel(panel, column, &self.stats, accent, self.clock);
            }
        }

        if let Some(pad) = pad {
            let label = game.action_label();
            pad.draw(pad_state.0, pad_state.1, label, accent);
        }

        // Pause sheet, or the results card.
        let mut close = false;
        if sheet_up && table && session.paused {
            let mut sheet_taps = taps;
            sheet_taps.enabled = taps.enabled && !busy;
            let rise = ui::opening(session.pause_age, theme::motion::SHEET_IN);
            let asked = if session.leave_sheet {
                hud::leave_sheet(&sheet_taps, w, h, inset, rise, ui.scale)
            } else {
                hud::table_sheet(&sheet_taps, w, h, inset, rise, game.live_while_paused(), ui.scale)
            };
            let confirm = !busy && (is_key_pressed(KeyCode::Space) || is_key_pressed(KeyCode::Enter));
            close = asked == hud::Asked::Close || (asked == hud::Asked::Nothing && confirm);
            ask_leave |= asked == hud::Asked::Leave;
        } else if sheet_up {
            let won = session.outcome.as_ref().is_some_and(|o| o.status == Status::Won);
            let lost = session.outcome.is_some() && !won;
            let rise = if session.paused { ui::opening(session.pause_age, 0.2) } else { (shown / 0.3).min(1.0) };
            // The veil leaves the HUD readable: under the bar, or between
            // the side columns.
            let shade_rect = match lay.columns {
                Some((l, r)) => Rect::new(l.right(), 0.0, r.x - l.right(), h),
                None => Rect::new(0.0, hud_h, w, h - hud_h),
            };
            ui::veil(shade_rect, 0.66 * rise, pal::INK);
            if won && !reduced {
                // Turning rays and falling confetti behind the card.
                let hub = vec2(w / 2.0, (hud_h + h) / 2.0);
                clip(Some(shade_rect));
                for i in 0..12 {
                    let a = self.clock * 0.5 + i as f32 * TAU / 12.0;
                    let f = art::Frame::new(hub, a, w.max(h));
                    f.tri((0.0, 0.0), (1.0, -0.09), (1.0, 0.09), alpha(pal::YELLOW, 0.045 * rise));
                }
                clip(None);
                if (self.clock * 30.0) as u32 % 2 == 0 {
                    let color = [pal::YELLOW, pal::CYAN, pal::MAGENTA, pal::GREEN][rnd_index(4)];
                    self.confetti.shards(vec2(rnd(0.0, w), hud_h), color, 1, 120.0);
                }
            }
            if lost {
                let throb = 0.14 + 0.06 * (self.clock * 3.0).sin() * (1.0 - reduced as u8 as f32);
                let (sx, sw) = (shade_rect.x, shade_rect.w);
                art::hgrad(sx, shade_rect.y, sw * 0.18, shade_rect.h, alpha(pal::RED, throb), alpha(pal::RED, 0.0));
                art::hgrad(sx + sw * 0.82, shade_rect.y, sw * 0.18, shade_rect.h, alpha(pal::RED, 0.0), alpha(pal::RED, throb));
            }
            self.confetti.update(dt);
            self.confetti.draw();

            let listening = panel_listens(session.paused, shown) && !busy;
            let mut card_taps = taps;
            card_taps.enabled = taps.enabled && listening;
            let confirm = listening && (is_key_pressed(KeyCode::Space) || is_key_pressed(KeyCode::Enter));
            if session.paused {
                let (resume, lobby) = pause_sheet(&card_taps, w, h, hud_h, accent, rise, reduced, self.clock, ui.scale);
                if resume || confirm {
                    sound::play(Sfx::Select);
                    session.paused = false;
                }
                leave |= lobby;
            } else if let Some(outcome) = &session.outcome {
                self.reason.clear();
                game.end_reason(&mut self.reason);
                let card = ResultCard {
                    reason: &self.reason,
                    status: outcome.status,
                    score,
                    best: top,
                    new_best: outcome.new_best,
                    earned: self.ledger.earned(outcome.run),
                    local: self.ledger.is_local(),
                    shown,
                    touch: self.touch_seen,
                    compact: compact(h, hud_h),
                };
                let (again, lobby) = card.draw(&card_taps, w, h, hud_h, accent, self.clock, ui.scale, reduced);
                if again || confirm {
                    sound::play(Sfx::Select);
                    restart = true;
                }
                leave |= lobby;
            }
        }

        // Shortcuts work in every state.
        let pressed = |k| !busy && is_key_pressed(k);
        if table {
            ask_leave |= pressed(KeyCode::Escape);
        } else {
            leave |= pressed(KeyCode::Escape);
            restart |= pressed(KeyCode::R);
        }
        // Back (the browser's button, Android's gesture) pauses a run first,
        // and leaves from the pause sheet or the results card.
        let back = back && !busy;
        let pause_by_back = back && !session.paused && !over;
        leave |= back && !pause_by_back;
        if (pressed(KeyCode::P) || toggle_pause || pause_by_back || close) && !over {
            session.paused = !session.paused;
            session.leave_sheet = false;
            session.pause_age = 0.0;
            sound::play(if session.paused { Sfx::Back } else { Sfx::Select });
        }
        if ask_leave && game.leave_asks() && !session.leave_sheet {
            session.paused = true;
            session.leave_sheet = true;
            session.pause_age = 0.0;
            sound::play(Sfx::Back);
        } else {
            leave |= ask_leave;
        }

        // Leaving or restarting mid-run still banks the score reached so far.
        if restart || leave {
            best.submit(game.score());
        }
        let kept = leave && game.leave_asks();
        if leave {
            if kept {
                self.lobby.toast(S::SeatKept);
            }
            self.go(None);
        } else if restart {
            self.start(index);
        }
    }
}

/// The cover between screens: the night with a bloom of the destination's
/// colour and a line sweeping up; a plain fade with reduced motion.
fn draw_transition(w: f32, h: f32, k: f32, color: Color, reduced: bool) {
    ui::veil(Rect::new(0.0, 0.0, w, h), k, mix(ink::NIGHT, color, 0.06));
    if !reduced && k > 0.02 {
        let c = vec2(w / 2.0, h / 2.0);
        art::glow(c, w.max(h) * 0.5 * (0.4 + 0.6 * k), alpha(color, 0.22 * k));
        let y = h * (1.0 - k);
        art::rect(0.0, y, w, 2.0, alpha(color, 0.6 * k));
    }
}

/// Whether the window is too short for the full results card.
fn compact(h: f32, hud_h: f32) -> bool {
    h - hud_h < 400.0
}

/// A centred card that drops in over the field.
fn sheet_rect(w: f32, h: f32, hud_h: f32, card_w: f32, card_h: f32) -> Rect {
    let card_w = card_w.min(w - 24.0);
    let card_h = card_h.min(h - hud_h - 16.0);
    Rect::new((w - card_w) / 2.0, hud_h + ((h - hud_h - card_h) / 2.0).max(8.0), card_w, card_h)
}

fn sheet_frame(r: Rect, tone: Color) {
    art::rrect(Rect::new(r.x + 2.0, r.y + 8.0, r.w, r.h), 22.0, alpha(pal::INK, 0.7));
    art::rrect(r, 22.0, alpha(tone, 0.85));
    art::rrect_v(Rect::new(r.x + 2.0, r.y + 2.0, r.w - 4.0, r.h - 4.0), 20.0, mix(ink::CARD, tone, 0.14), ink::CARD_LOW);
}

/// The pause sheet: resume, back to the lobby, sound and music. Returns
/// (resume, lobby).
#[allow(clippy::too_many_arguments)]
fn pause_sheet(taps: &Taps, w: f32, h: f32, hud_h: f32, accent: Color, rise: f32, reduced: bool, clock: f32, scale: f32) -> (bool, bool) {
    let r = sheet_rect(w, h, hud_h, 340.0, 196.0);
    let r = Rect::new(r.x, r.y + if reduced { 0.0 } else { (1.0 - rise) * 30.0 }, r.w, r.h);
    sheet_frame(r, accent);
    let cx = r.center().x;
    text_pop(tr(S::Paused), cx, r.y + 46.0, ui::size::HERO, pal::WHITE);
    let resume = Rect::new(r.x + 20.0, r.y + 66.0, r.w - 40.0, 52.0);
    harness::target("resume", resume, scale);
    let resumed = ui::button(taps, resume, tr(S::Resume), accent, Look::Primary);
    let row_y = resume.bottom() + 12.0;
    let sound_r = Rect::new(r.right() - 20.0 - 48.0 * 2.0 - 8.0, row_y, 48.0, 48.0);
    let music_r = Rect::new(r.right() - 20.0 - 48.0, row_y, 48.0, 48.0);
    let lobby = Rect::new(r.x + 20.0, row_y, sound_r.x - 10.0 - r.x - 20.0, 48.0);
    harness::target("lobby", lobby, scale);
    let left = ui::button(taps, lobby, tr(S::Lobby), pal::WHITE, Look::Ghost);
    let setting = sound::setting();
    harness::target("sound", sound_r, scale);
    let speaker = if setting == Setting::Silent { Icon::SpeakerOff } else { Icon::Speaker };
    if ui::icon_button(taps, sound_r, speaker, pal::CYAN, clock) {
        lobby::set_audio(if setting == Setting::Silent { Setting::All } else { Setting::Silent });
    }
    harness::target("music", music_r, scale);
    let music_on = setting == Setting::All;
    if ui::icon_button(taps, music_r, Icon::Music, if music_on { pal::CYAN } else { pal::DIM }, clock) {
        lobby::set_audio(if music_on { Setting::EffectsOnly } else { Setting::All });
    }
    if !music_on {
        art::seg(music_r.center() + vec2(-12.0, 12.0), music_r.center() + vec2(12.0, -12.0), 2.5, pal::DIM);
    }
    (resumed, left)
}

/// The card after a run: headline, score, best, points earned, play again
/// and back to the lobby.
struct ResultCard<'a> {
    status: Status,
    /// Why the run ended (`ArcadeGame::end_reason`), translated.
    reason: &'a str,
    score: u32,
    best: u32,
    new_best: bool,
    earned: Earned,
    /// Points are only kept on this device: say so.
    local: bool,
    /// Seconds since the card started to drop in.
    shown: f32,
    touch: bool,
    /// A short window (a phone on its side): less height.
    compact: bool,
}

impl ResultCard<'_> {
    fn height(compact: bool) -> f32 {
        if compact {
            256.0
        } else {
            382.0
        }
    }

    /// Draws it; returns (play again, lobby).
    #[allow(clippy::too_many_arguments)]
    fn draw(&self, taps: &Taps, w: f32, h: f32, hud_h: f32, accent: Color, clock: f32, scale: f32, reduced: bool) -> (bool, bool) {
        let won = self.status == Status::Won;
        let tone = if won { pal::GREEN } else { pal::RED };
        let r = sheet_rect(w, h, hud_h, 380.0, Self::height(self.compact));
        let drop = if reduced { 0.0 } else { (1.0 - ease_back((self.shown / 0.4).min(1.0))) * 120.0 };
        let r = Rect::new(r.x, r.y - drop, r.w, r.h);
        sheet_frame(r, tone);
        let cx = r.center().x;

        // Headline: letters hop in a wave on a win and shiver on a loss,
        // each at its own width so a proportional font keeps its spacing.
        let headline = tr(if won { S::Won } else { S::Lost });
        let size = ui::fit(headline, if self.compact { 34.0 } else { 42.0 }, r.w - 40.0);
        let base = r.y + if self.compact { 44.0 } else { 58.0 };
        // One typeface for the whole word, though it is drawn letter by letter.
        in_face_of(headline, || {
            let mut x = cx - text_width(headline, size) / 2.0;
            let mut buf = [0u8; 4];
            for (i, ch) in headline.chars().enumerate() {
                let letter: &str = ch.encode_utf8(&mut buf);
                let letter_w = text_width(letter, size);
                let wave = if reduced {
                    0.0
                } else if won {
                    -((clock * 5.0 - i as f32 * 0.6).sin().max(0.0)) * 8.0
                } else {
                    (clock * 31.0 + i as f32 * 1.9).sin() * (1.5 * (1.0 - self.shown / 1.2).max(0.0) * 4.0).min(3.0)
                };
                text_pop(letter, x + letter_w / 2.0, base + wave, size, tone);
                x += letter_w;
            }
        });

        // Why it ended, in one line under the headline.
        let (reason, reason_size) = ui::fitted(self.reason, if self.compact { ui::size::BODY } else { 17.0 }, r.w - 40.0);
        let reason_y = base + if self.compact { 26.0 } else { 32.0 };
        text_center(&reason, cx, reason_y, reason_size, pal::WHITE);
        if !reason.is_empty() {
            let rw = text_width(&reason, reason_size);
            harness::target("reason", Rect::new(cx - rw / 2.0, reason_y - reason_size, rw, reason_size * 1.3), scale);
        }
        // Everything under the reason moves down by its line.
        let r = Rect::new(r.x, r.y + if self.compact { 20.0 } else { 26.0 }, r.w, r.h);

        // The score counts up as the card lands.
        let counted = if reduced { self.score } else { (self.score as f32 * ease_out(self.shown / 0.9)) as u32 };
        let (score_y, best_y) = if self.compact { (r.y + 90.0, r.y + 116.0) } else { (r.y + 132.0, r.y + 164.0) };
        if !self.compact {
            text_center(tr(S::Score), cx, r.y + 88.0, 14.0, ink::SOFT);
        }
        label(format_args!("{counted}"), |s| text_pop(s, cx, score_y, if self.compact { 38.0 } else { 46.0 }, pal::WHITE));
        let beat = if reduced { 1.0 } else { 1.0 + 0.08 * (clock * 7.0).sin() };
        if self.new_best {
            text_scaled(tr(S::NewBest), cx, best_y, 20.0 * beat, 20.0, pal::YELLOW);
            let half = text_width(tr(S::NewBest), 20.0) / 2.0 + 16.0;
            for s in [-1.0, 1.0] {
                art::sparkle(vec2(cx + s * half, best_y - 7.0), 8.0 * beat, clock * 2.0, pal::YELLOW);
            }
        } else {
            label(format_args!("{} {}", tr(S::Best), self.best), |s| text_center(s, cx, best_y, 18.0, ink::GOLD));
        }

        // Points earned, and where they live; a server may still be
        // answering, or may have failed.
        let ramp = if reduced { 1.0 } else { ease_out((self.shown - 0.3).max(0.0) / 0.8) };
        let caption = match self.earned {
            Earned::Pending => tr(S::Saving),
            Earned::Failed => tr(S::NotSaved),
            Earned::Done(_) if self.local => tr(S::OnDevice),
            Earned::Done(_) => "",
        };
        let amount = |f: &mut dyn FnMut(&str)| match self.earned {
            Earned::Done(p) => label(format_args!("+{}", (p as f32 * ramp) as u32), |s| f(s)),
            Earned::Pending => f("…"),
            Earned::Failed => f("-"),
        };
        if self.compact {
            let y = best_y + 24.0;
            amount(&mut |a: &str| {
                let unit = tr(S::Pts);
                let size = ui::fit(caption, 15.0, (r.w - 120.0) / 2.0).min(15.0);
                let aw = text_width(a, size) + 6.0 + text_width(unit, size);
                let cw = if caption.is_empty() { 0.0 } else { 10.0 + text_width(caption, size) };
                let x0 = cx - (aw + cw) / 2.0 + 10.0;
                ui::coin(vec2(x0 - 14.0, y - 5.0), 8.0);
                text(a, x0, y, size, ink::GOLD);
                text(unit, x0 + text_width(a, size) + 6.0, y, size, ink::GOLD);
                text(caption, x0 + aw + 10.0, y, size, ink::SOFT);
            });
        } else {
            let row = Rect::new(r.x + 20.0, r.y + 182.0, r.w - 40.0, 60.0);
            art::rrect(row, 14.0, alpha(ink::GOLD, 0.3));
            art::rrect(Rect::new(row.x + 1.5, row.y + 1.5, row.w - 3.0, row.h - 3.0), 12.5, ink::CARD_LOW);
            ui::coin(vec2(row.x + 28.0, row.center().y), 14.0);
            amount(&mut |a: &str| text(a, row.x + 52.0, row.center().y + 10.0, 28.0, ink::GOLD));
            let room = row.w - 140.0;
            let e = tr(S::Earned);
            let ((e, es), (caption, cs)) = (ui::fitted(e, 14.0, room), ui::fitted(caption, ui::size::CAPTION, room));
            text(&e, row.right() - 14.0 - text_width(&e, es), row.y + 26.0, es, pal::WHITE);
            text(&caption, row.right() - 14.0 - text_width(&caption, cs), row.y + 44.0, cs, ink::SOFT);
        }

        // Buttons.
        let by = if self.compact { r.bottom() - 88.0 } else { r.y + 258.0 };
        let half = (r.w - 40.0 - GAP) / 2.0;
        let again = Rect::new(r.x + 20.0, by, half, 52.0);
        let lobby = Rect::new(again.right() + GAP, by, half, 52.0);
        harness::target("again", again, scale);
        harness::target("lobby", lobby, scale);
        let a = ui::button(taps, again, tr(S::PlayAgain), accent, Look::Primary);
        let l = ui::button(taps, lobby, tr(S::Lobby), pal::WHITE, Look::Ghost);
        if !self.touch && !self.compact {
            text_center(tr(S::KeysAgain), cx, r.bottom() - 44.0, ui::size::LABEL, ink::SOFT);
        }
        (a, l)
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_tap_inside_one_frame_is_down_for_that_frame() {
        assert!(super::held_this_frame(false, true));
        assert!(super::held_this_frame(true, false));
        assert!(!super::held_this_frame(false, false));
    }

    use super::*;

    #[test]
    fn end_panel_ignores_input_until_it_has_dropped_in() {
        // Space pressed on the frame the game ends, and all through the
        // delay, must not restart: the panel is not listening yet.
        for (status, delay) in [(Status::Lost, LOSS_DELAY), (Status::Won, WIN_DELAY)] {
            for age in [0.0, 0.5 * delay, delay, delay + PANEL_GRACE - 0.01] {
                assert!(!panel_listens(false, panel_shown(status, age)), "{status:?} at {age} s");
            }
            assert!(panel_listens(false, panel_shown(status, delay + PANEL_GRACE + 0.01)));
        }
        // The pause panel has no delay.
        assert!(panel_listens(true, 0.0));
    }

    const SHAPES: [(f32, f32); 6] = [(390.0, 844.0), (844.0, 390.0), (768.0, 1024.0), (1100.0, 700.0), (667.0, 375.0), (320.0, 568.0)];

    #[test]
    fn sheets_fit_between_the_hud_and_the_bottom() {
        for (w, h) in SHAPES {
            let hud_h = Layout::new(w, h, Insets::default(), true).hud_h;
            for card_h in [ResultCard::height(compact(h, hud_h)), 196.0] {
                let r = sheet_rect(w, h, hud_h, 380.0, card_h);
                assert!(r.x >= 0.0 && r.right() <= w && r.y >= hud_h && r.bottom() <= h, "{w}x{h}: {r:?}");
                assert!((r.h - card_h).abs() < 0.01, "{w}x{h}: a card is squeezed to {}", r.h);
            }
        }
    }
}

/// Whether the pointer counts as down for the games this frame: a tap whose
/// press and release fall in the same frame (a slow frame, a quick tap) is
/// down for that one frame, so games that act on release still see it.
fn held_this_frame(down: bool, pressed: bool) -> bool {
    down || pressed
}

#[macroquad::main(conf)]
async fn main() {
    // Test hooks: `?seed=` fixes the random sequence, `?game=` skips the menu.
    let seed = harness::param("seed").map_or(macroquad::miniquad::date::now() as u64, u64::from);
    macroquad::rand::srand(seed);
    load_font().await;
    // `?glow=0` or `?glow=1` pins glow off or on for tests; otherwise it
    // follows the player's setting and the frame rate.
    post::init(harness::param("glow").map(|g| g != 0));
    sound::init();
    i18n::init();
    // The fallback font holds only the letters in use: those of every UI
    // string from the start, others (a nickname) as they appear.
    for s in i18n::all_strings().chain(["…", "Tiến lên", "0123456789"]) {
        preload_letters(s);
    }
    lobby::init_motion();
    let mut hub = Hub::new();
    if let Some(game) = harness::param("game").filter(|&g| (g as usize) < hub.games.len()) {
        hub.start(game as usize);
    } else if let Some(start) = tables::take_start() {
        // A shared room link (`?room=CODE`), or a table this device sat at a
        // moment ago: straight to that table.
        let poker = match &start { tables::Start::Room(s) | tables::Start::Table(s) => s.starts_with("poker:") };
        let id = if poker { "poker" } else { "tien_len" };
        if let Some(i) = hub.games.iter().position(|g| g.id() == id) {
            if poker {
                let start = match start {
                    tables::Start::Room(s) => tables::Start::Room(s.trim_start_matches("poker:").into()),
                    tables::Start::Table(s) => tables::Start::Table(s.trim_start_matches("poker:").into()),
                };
                games::poker::open_online(start);
            } else { games::tien_len::open_online(start); }
            hub.start(i);
        }
    }
    loop {
        hub.frame();
        next_frame().await;
    }
}
