//! Neon Arcade hub: the lobby (`lobby.rs`) and, for the running game, the
//! compact HUD, the pause sheet, the results card, input merging (keyboard,
//! mouse, touch) and high-score and points bookkeeping. Switching games
//! never reloads the page: every game lives in memory and is simply reset
//! when it is entered.

mod art;
mod common;
mod device;
mod games;
mod harness;
mod i18n;
mod lobby;
mod online;
mod points;
mod post;
mod sound;
mod tables;
mod ui;

use art::{ease_back, ease_out, hex, mix, tint};
use common::*;
use games::{ArcadeGame, Input, Status, TouchControls};
use i18n::{tr, S};
use lobby::Lobby;
use macroquad::prelude::*;
use points::{Earned, Ledger, Run, RunId};
use sound::{Setting, Sfx};
use std::f32::consts::TAU;
use ui::{ink, Icon, Insets, Look, Taps};

/// Height of the in-game bar under the safe area.
const HUD_BAR: f32 = 56.0;
const GAP: f32 = 10.0;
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
    macroquad::conf::Conf {
        miniquad_conf: Conf {
            window_title: "Neon Arcade".to_owned(),
            window_width: 1100,
            window_height: 700,
            high_dpi: true,
            ..Default::default()
        },
        // The sprites are many small triangles: larger batches keep the
        // number of draw calls per frame low.
        draw_call_vertex_capacity: 12_000,
        draw_call_index_capacity: 18_000,
        ..Default::default()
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

/// Geometry of the on-screen d-pad and action button.
struct Pad {
    stick: Vec2,
    stick_radius: f32,
    action: Vec2,
    action_radius: f32,
}

impl Pad {
    /// Returns the pad and the play area left over once the pad has its room.
    /// Sizes are in CSS pixels, a little larger on tablets.
    fn place(w: f32, h: f32, portrait: bool, area: Rect, inset: Insets) -> (Pad, Rect) {
        let k = (w.min(h) / 390.0).clamp(1.0, 1.6);
        if portrait {
            let strip = 150.0 * k;
            let y = h - inset.bottom - 76.0 * k;
            let pad = Pad {
                stick: vec2(inset.left + 82.0 * k, y),
                stick_radius: 58.0 * k,
                action: vec2(w - inset.right - 72.0 * k, y),
                action_radius: 46.0 * k,
            };
            let bottom = h - inset.bottom - strip;
            (pad, Rect::new(area.x, area.y, area.w, (bottom - area.y).max(40.0)))
        } else {
            let strip = 124.0 * k;
            let y = h - inset.bottom - 96.0 * k;
            let pad = Pad {
                stick: vec2(inset.left + strip / 2.0, y),
                stick_radius: 52.0 * k,
                action: vec2(w - inset.right - strip / 2.0, y),
                action_radius: 42.0 * k,
            };
            let left = inset.left + strip;
            let right = w - inset.right - strip;
            (pad, Rect::new(left, area.y, right - left, area.h))
        }
    }

    /// Direction held on the d-pad as (dx, dy), and whether the action
    /// button is held.
    fn read(&self, contacts: &[Vec2]) -> ((i32, i32), bool) {
        let mut dir = (0, 0);
        let mut action = false;
        for &p in contacts {
            let v = p - self.stick;
            if v.length() < self.stick_radius * 1.5 && v.length() > self.stick_radius * 0.18 {
                dir = if v.x.abs() > v.y.abs() {
                    (v.x.signum() as i32, 0)
                } else {
                    (0, v.y.signum() as i32)
                };
            }
            if p.distance(self.action) < self.action_radius * 1.25 {
                action = true;
            }
        }
        (dir, action)
    }

    fn contains(&self, p: Vec2) -> bool {
        p.distance(self.stick) < self.stick_radius * 1.5 || p.distance(self.action) < self.action_radius * 1.25
    }

    fn draw(&self, dir: (i32, i32), action: bool, label: &str, accent: Color) {
        // The stick: a dished base, four arrows, and a cap that leans.
        let (c, r) = (self.stick, self.stick_radius);
        art::disc(c + vec2(0.0, 4.0), r + 3.0, alpha(pal::INK, 0.6));
        art::WORLD.disc_grad(c.x, c.y, r, alpha(pal::PANEL, 0.92), alpha(mix(pal::PANEL, accent, 0.25), 0.92));
        art::ring(c, r, 3.0, alpha(accent, 0.8));
        for (d, turn) in [((1, 0), 0.0), ((0, 1), TAU / 4.0), ((-1, 0), TAU / 2.0), ((0, -1), TAU * 0.75)] {
            let f = art::Frame::new(c, turn, r);
            let color = if d == dir { pal::WHITE } else { alpha(accent, 0.75) };
            f.tri((0.86, 0.0), (0.58, -0.2), (0.58, 0.2), color);
        }
        let lean = vec2(dir.0 as f32, dir.1 as f32) * r * 0.22;
        art::disc(c + lean + vec2(0.0, 5.0), r * 0.36, alpha(pal::INK, 0.6));
        art::WORLD.disc_grad(c.x + lean.x, c.y + lean.y, r * 0.36, tint(accent, 0.35), shade(accent, 0.6));
        art::disc(c + lean + vec2(-r * 0.1, -r * 0.12), r * 0.1, alpha(pal::WHITE, 0.5));

        // The action button: a domed cap that sinks when held.
        let (c, r) = (self.action, self.action_radius);
        let sink = if action { 4.0 } else { 0.0 };
        art::disc(c + vec2(0.0, 6.0), r + 2.0, alpha(pal::INK, 0.7));
        art::disc(c + vec2(0.0, 4.0), r, shade(accent, 0.35));
        let cap = c + vec2(0.0, sink - 2.0);
        art::WORLD.disc_grad(cap.x, cap.y, r - 3.0, tint(accent, if action { 0.55 } else { 0.2 }), shade(accent, 0.7));
        art::WORLD.ellipse(cap.x - r * 0.25, cap.y - r * 0.42, r * 0.4, r * 0.16, alpha(pal::WHITE, 0.4));
        let size = ui::fit(label, r * 0.46, r * 1.6);
        text_pop(label, cap.x, cap.y + size * 0.32, size, pal::WHITE);
    }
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
    /// Reused buffer for the game's HUD line.
    hud: String,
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
        // Glow: draw this frame into the scene target, or straight out.
        post::begin(get_frame_time());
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
                };
                if let Some(game) = self.lobby.frame(&cx, &mut taps) {
                    if !busy {
                        self.go(Some(game));
                    }
                }
            }
            Screen::Playing(_) => self.play(&ui, w, h, inset, dt, busy),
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

        // Test hook: what is on screen now, for tools/harness.
        let moving = self.transition.is_some();
        match &self.screen {
            Screen::Menu => {
                let (scroll, max) = self.lobby.scroll_state();
                harness::ui(self.lobby.section as u32, self.lobby.sheet_open(), scroll, max);
                harness::state(None, 0, 0, false, moving, post::active());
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
                harness::state(Some(session.game), game.score(), status, session.paused, moving, post::active());
            }
        }
    }

    fn play(&mut self, ui: &View, w: f32, h: f32, inset: Insets, dt: f32, busy: bool) {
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

        // Layout: HUD bar on top, optional touch pad, the field in what is left.
        let hud_h = inset.top + HUD_BAR;
        let mut area = Rect::new(
            inset.left + GAP,
            hud_h + GAP,
            w - inset.left - inset.right - GAP * 2.0,
            h - hud_h - inset.bottom - GAP * 2.0,
        );
        let pad = if self.touch_seen && game.touch_controls() == TouchControls::Pad {
            let (pad, rest) = Pad::place(w, h, portrait, area, inset);
            area = rest;
            Some(pad)
        } else {
            None
        };
        let layout = game.layout(portrait);
        let field_view = ui.fit(area, layout);
        // The field's rectangle in hub coordinates.
        let field = Rect::new(
            (field_view.offset.x - ui.offset.x) / ui.scale,
            (field_view.offset.y - ui.offset.y) / ui.scale,
            layout.x * field_view.scale / ui.scale,
            layout.y * field_view.scale / ui.scale,
        );

        let b = ui::MIN_TARGET;
        let bar_y = inset.top + (HUD_BAR - b) / 2.0;
        let menu_rect = Rect::new(inset.left + 8.0, bar_y, b, b);
        let pause_rect = Rect::new(w - inset.right - 8.0 - b, bar_y, b, b);
        let restart_rect = Rect::new(pause_rect.x - 8.0 - b, bar_y, b, b);
        for (name, rect) in [("field", field), ("menu", menu_rect), ("restart", restart_rect), ("pause", pause_rect)] {
            harness::target(name, rect, ui.scale);
        }
        if let Some(pad) = &pad {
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
        if let (Some(pad), false) = (&pad, busy) {
            pad_state = pad.read(&self.contacts);
            if pad_state.0 != (0, 0) {
                (dx, dy) = pad_state.0;
            }
            action_down |= pad_state.1;
            action_pressed |= pad_state.1 && !session.action_held;
        }
        session.action_held = pad_state.1;
        let on_hud = taps.pos.y < hud_h;
        let on_pad = pad.as_ref().is_some_and(|p| p.contains(taps.pos));
        let on_field = !on_hud && !on_pad && !busy;
        let input = Input {
            dx,
            dy,
            action_pressed,
            action_down,
            pointer: field_view.to_world(ui.offset + taps.pos * ui.scale),
            pointer_pressed: taps.pressed && on_field,
            pointer_down: taps.down && on_field,
        };

        // Either the game runs, or a sheet is up and takes the input.
        let mut restart = false;
        let mut leave = false;
        let shown = session.outcome.as_ref().map_or(0.0, |o| panel_shown(o.status, o.age));
        if session.paused {
            session.pause_age += dt;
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

        // Backdrop: a dim surround lit by the game's colour, and a bezel.
        art::vgrad(0.0, 0.0, w, h, mix(ink::NIGHT, accent, 0.05), mix(ink::DUSK, accent, 0.03));
        art::glow(field.center(), field.w.max(field.h) * 0.9, alpha(accent, 0.12));
        let bezel = Rect::new(field.x - 6.0, field.y - 6.0, field.w + 12.0, field.h + 12.0);
        art::rrect(Rect::new(bezel.x + 1.0, bezel.y + 4.0, bezel.w, bezel.h), 10.0, alpha(pal::INK, 0.6));
        art::rrect_v(bezel, 10.0, mix(ink::LINE, accent, 0.4), shade(ink::LINE, 0.6));
        art::rect(field.x - 2.0, field.y - 2.0, field.w + 4.0, field.h + 4.0, shade(accent, 0.5));

        // The field itself, clipped to its glass and shaken by the game.
        let shake = if session.paused || reduced { Vec2::ZERO } else { game.shake() };
        let shaken = View {
            scale: field_view.scale,
            offset: field_view.offset + shake * field_view.scale,
        };
        clip(Some(field));
        shaken.apply();
        game.draw();
        ui.apply();
        art::vgrad(field.x, field.y, field.w, 12.0, alpha(pal::INK, 0.3), alpha(pal::INK, 0.0));
        art::vgrad(field.x, field.bottom() - 12.0, field.w, 12.0, alpha(pal::INK, 0.0), alpha(pal::INK, 0.3));
        clip(None);

        // HUD bar: back, title and status line, score, restart, pause.
        art::vgrad(0.0, 0.0, w, hud_h, alpha(ink::NIGHT, 0.97), alpha(mix(ink::NIGHT, accent, 0.08), 0.92));
        art::rect(0.0, hud_h - 1.0, w, 1.0, alpha(accent, 0.5));
        let sheet_up = session.paused || shown > 0.0;
        let mut hud_taps = taps;
        hud_taps.enabled = taps.enabled && !busy;
        leave |= ui::icon_button(&hud_taps, menu_rect, Icon::Back, pal::WHITE, self.clock);
        restart |= ui::icon_button(&hud_taps, restart_rect, Icon::Restart, accent, self.clock);
        let toggle_pause = ui::icon_button(&hud_taps, pause_rect, Icon::Pause, accent, self.clock);
        let score = game.score();
        let top = best.best().max(score);
        // Score pill: the score, and the best under it.
        let score_w = label(format_args!("{score}"), |s| text_width(s, 24.0));
        let best_w = label(format_args!("{} {top}", tr(S::Best)), |s| text_width(s, 11.0));
        let pill_w = score_w.max(best_w) + 26.0;
        let pill = Rect::new(restart_rect.x - 8.0 - pill_w, bar_y, pill_w, 44.0);
        art::rrect(pill, 12.0, alpha(accent, 0.45));
        art::rrect_v(Rect::new(pill.x + 1.5, pill.y + 1.5, pill.w - 3.0, pill.h - 3.0), 10.5, hex(0x1a1536), ink::CARD_LOW);
        label(format_args!("{score}"), |s| text_center(s, pill.center().x, pill.y + 25.0, 24.0, tint(accent, 0.45)));
        label(format_args!("{} {top}", tr(S::Best)), |s| text_center(s, pill.center().x, pill.y + 39.0, 11.0, ink::GOLD));
        let tx = menu_rect.right() + 10.0;
        let room = (pill.x - 10.0 - tx).max(10.0);
        let title_size = ui::fit(game.title(), 18.0, room);
        text_shadow(game.title(), tx, inset.top + 25.0, title_size, accent);
        self.hud.clear();
        game.hud_line(&mut self.hud);
        let line_size = ui::fit(&self.hud, 13.0, room);
        text(&self.hud, tx, inset.top + 44.0, line_size, ink::SOFT);

        if let Some(pad) = &pad {
            let label = game.action_label();
            pad.draw(pad_state.0, pad_state.1, label, accent);
        }

        // Pause sheet, or the results card.
        if sheet_up {
            let won = session.outcome.as_ref().is_some_and(|o| o.status == Status::Won);
            let lost = session.outcome.is_some() && !won;
            let rise = if session.paused { ui::opening(session.pause_age, 0.2) } else { (shown / 0.3).min(1.0) };
            let shade_rect = Rect::new(0.0, hud_h, w, h - hud_h);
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
                art::hgrad(0.0, hud_h, w * 0.18, h, alpha(pal::RED, throb), alpha(pal::RED, 0.0));
                art::hgrad(w * 0.82, hud_h, w * 0.18, h, alpha(pal::RED, 0.0), alpha(pal::RED, throb));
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
                let card = ResultCard {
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
        leave |= pressed(KeyCode::Escape);
        restart |= pressed(KeyCode::R);
        if (pressed(KeyCode::P) || toggle_pause) && session.outcome.is_none() {
            session.paused = !session.paused;
            session.pause_age = 0.0;
            sound::play(if session.paused { Sfx::Back } else { Sfx::Select });
        }

        // Leaving or restarting mid-run still banks the score reached so far.
        if restart || leave {
            best.submit(game.score());
        }
        if leave {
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
    text_pop(tr(S::Paused), cx, r.y + 46.0, 30.0, pal::WHITE);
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
struct ResultCard {
    status: Status,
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

impl ResultCard {
    fn height(compact: bool) -> f32 {
        if compact {
            236.0
        } else {
            356.0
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
            let (es, cs) = (ui::fit(e, 14.0, room), ui::fit(caption, 12.0, room));
            text(e, row.right() - 14.0 - text_width(e, es), row.y + 26.0, es, pal::WHITE);
            text(caption, row.right() - 14.0 - text_width(caption, cs), row.y + 44.0, cs, ink::SOFT);
        }

        // Buttons.
        let by = if self.compact { r.bottom() - 68.0 } else { r.y + 258.0 };
        let half = (r.w - 40.0 - GAP) / 2.0;
        let again = Rect::new(r.x + 20.0, by, half, 52.0);
        let lobby = Rect::new(again.right() + GAP, by, half, 52.0);
        harness::target("again", again, scale);
        harness::target("lobby", lobby, scale);
        let a = ui::button(taps, again, tr(S::PlayAgain), accent, Look::Primary);
        let l = ui::button(taps, lobby, tr(S::Lobby), pal::WHITE, Look::Ghost);
        if !self.touch && !self.compact {
            text_center(tr(S::KeysAgain), cx, r.bottom() - 18.0, 13.0, ink::SOFT);
        }
        (a, l)
    }
}

#[cfg(test)]
mod tests {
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
    fn the_pad_leaves_room_for_the_field_and_stays_on_screen() {
        for (w, h) in SHAPES {
            let portrait = h > w;
            // A notch sits at the top of a phone held upright, at a side of one
            // on its side.
            let notch = if portrait {
                Insets { top: 47.0, right: 0.0, bottom: 34.0, left: 0.0 }
            } else {
                Insets { top: 0.0, right: 47.0, bottom: 21.0, left: 47.0 }
            };
            for inset in [Insets::default(), notch] {
                let hud_h = inset.top + HUD_BAR;
                let area = Rect::new(inset.left + GAP, hud_h + GAP, w - inset.left - inset.right - GAP * 2.0, h - hud_h - inset.bottom - GAP * 2.0);
                let (pad, rest) = Pad::place(w, h, portrait, area, inset);
                assert!(rest.w > 150.0 && rest.h > 150.0, "{w}x{h}: field area {rest:?}");
                for (c, r) in [(pad.stick, pad.stick_radius), (pad.action, pad.action_radius)] {
                    assert!(r * 2.0 >= ui::MIN_TARGET);
                    assert!(c.x - r >= inset.left - 0.01 && c.x + r <= w - inset.right + 0.01, "{w}x{h}: pad off the side");
                    assert!(c.y + r <= h - inset.bottom + 0.01 && c.y - r >= hud_h, "{w}x{h}: pad off the bottom");
                }
                assert!(pad.stick.distance(pad.action) > pad.stick_radius * 1.5 + pad.action_radius * 1.25, "{w}x{h}: stick and button overlap");
            }
        }
    }

    #[test]
    fn sheets_fit_between_the_hud_and_the_bottom() {
        for (w, h) in SHAPES {
            let hud_h = HUD_BAR;
            for card_h in [ResultCard::height(compact(h, hud_h)), 196.0] {
                let r = sheet_rect(w, h, hud_h, 380.0, card_h);
                assert!(r.x >= 0.0 && r.right() <= w && r.y >= hud_h && r.bottom() <= h, "{w}x{h}: {r:?}");
                assert!((r.h - card_h).abs() < 0.01, "{w}x{h}: a card is squeezed to {}", r.h);
            }
        }
    }
}

#[macroquad::main(conf)]
async fn main() {
    // Test hooks: `?seed=` fixes the random sequence, `?game=` skips the menu.
    let seed = harness::param("seed").map_or(macroquad::miniquad::date::now() as u64, u64::from);
    macroquad::rand::srand(seed);
    load_font();
    // `?glow=0` or `?glow=1` pins glow off or on for tests; otherwise it
    // follows the player's setting and the frame rate.
    post::init(harness::param("glow").map(|g| g != 0));
    sound::init();
    i18n::init();
    // The fallback font holds only the letters in use: those of every UI
    // string from the start, others (a nickname) as they appear.
    for s in i18n::all_strings().chain(["…", "Tiến lên"]) {
        preload_letters(s);
    }
    lobby::init_motion();
    let mut hub = Hub::new();
    if let Some(game) = harness::param("game").filter(|&g| (g as usize) < hub.games.len()) {
        hub.start(game as usize);
    } else if let Some(start) = tables::take_start() {
        // A shared room link (`?room=CODE`), or a table this device sat at a
        // moment ago: straight to that table.
        if let Some(i) = hub.games.iter().position(|g| g.id() == "tien_len") {
            games::tien_len::open_online(start);
            hub.start(i);
        }
    }
    loop {
        hub.frame();
        next_frame().await;
    }
}
