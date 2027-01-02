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
mod page_card;
mod pics;
mod points;
mod sound;
mod table;
mod table_ui;
mod tables;
mod theme;
mod ui;

use art::{ease_out, mix};
use common::*;
use games::{ArcadeGame, Chrome, Input, Stat, Status, TouchControls};
use hud::Layout;
use i18n::{tr, S};
use lobby::Lobby;
use macroquad::prelude::*;
use points::{Earned, Ledger, Run, RunId};
use sound::Sfx;
use theme::{ty, CHROME};
use ui::{ink, Icon, Insets, Taps};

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
const RESULTS_SCRIM: f32 = 0.75;
const TABLE_CUT: f32 = 56.0;
const HAND_LEFT_REFRESH: f64 = 180.0;

/// Seconds since the results card started to drop in; negative while the
/// finished game is still playing out underneath.
fn panel_shown(status: Status, age: f32) -> f32 {
    age - if status == Status::Won { WIN_DELAY } else { LOSS_DELAY }
}

fn outcome_age(game: &dyn ArcadeGame, status: Status) -> f32 {
    game.results_wait().map_or(0.0, |wait| -panel_shown(status, wait))
}

fn score_sfx(game: &dyn ArcadeGame, gained: u32) -> Option<Sfx> {
    match gained {
        0 => None,
        _ if !game.score_sound() => None,
        250.. => Some(Sfx::Bonus),
        _ => Some(Sfx::Score),
    }
}

fn leave_run(game: &mut dyn ArcadeGame, best: &mut HighScore) {
    game.interrupted();
    best.submit(game.score());
}

/// Whether the pause sheet or results card answers Space, Enter and its
/// buttons.
fn panel_listens(paused: bool, shown: f32) -> bool {
    paused || shown > PANEL_GRACE
}

fn conf() -> macroquad::conf::Conf {
    device::phone_canvas(hud::SHORT);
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
    run: Option<RunId>,
    age: f32,
}

struct Session {
    game: usize,
    paused: bool,
    leave_sheet: bool,
    /// Seconds since the pause sheet opened.
    pause_age: f32,
    outcome: Option<Outcome>,
    fresh_press: bool,
    online: bool,
    hands: HandRuns,
    stick: hud::Stick,
    camera: hud::Camera,
    words: SheetWords,
}

type SheetWords = ([S; 3], bool, bool);

fn sheet_words(kept: &mut SheetWords, game: &dyn ArcadeGame, busy: bool) -> SheetWords {
    if !busy {
        *kept = (game.leave_words(), game.live_while_paused(), game.leave_asks());
    }
    *kept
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
    listed: usize,
    best: Vec<HighScore>,
    ledger: Box<dyn Ledger>,
    lobby: Lobby,
    screen: Screen,
    transition: Option<Transition>,
    taps: Taps,
    touch_seen: bool,
    clock: f32,
    /// Every active contact this frame: all touches, plus the mouse while held.
    contacts: Vec<hud::Contact>,
    seen: Vec<u64>,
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
}

impl Hub {
    fn new() -> Self {
        let games = games::all();
        let best: Vec<HighScore> = games.iter().map(|g| HighScore::load(g.id())).collect();
        let listed = games::listed(&games);
        for (game, best) in games.iter().zip(&best) {
            if game.listed() {
                harness::game(game.id(), game.title(), best.best());
            } else {
                harness::unlisted(game.id());
            }
        }
        let lobby = Lobby::new();
        let ids: Vec<&'static str> = games[..listed].iter().map(|g| g.id()).filter(|id| proto::GAME_IDS.contains(id)).collect();
        Self {
            games,
            listed,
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
            seen: Vec::with_capacity(8),
            hud: String::with_capacity(64),
            stats: Vec::with_capacity(4),
            reason: String::with_capacity(64),
            targets: Vec::new(),
            backs: device::back_presses(),
            back_queued: false,
        }
    }

    fn start(&mut self, game: usize) {
        self.games[game].reset();
        start_run(self.games[game].as_ref(), self.ledger.as_mut());
        self.screen = Screen::Playing(Session {
            game,
            paused: false,
            leave_sheet: false,
            pause_age: 0.0,
            outcome: None,
            fresh_press: false,
            online: false,
            hands: HandRuns::default(),
            stick: hud::Stick::default(),
            camera: hud::Camera::default(),
            words: ([S::LeaveAsk, S::LeaveBody, S::LeaveGo], false, false),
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
        self.seen.clear();
        self.seen.extend(self.contacts.iter().map(|c| c.id));
        self.contacts.clear();
        self.contacts.extend(touches.iter().filter(|t| t.phase != TouchPhase::Cancelled).map(|t| hud::Contact {
            id: t.id,
            at: ui.to_world(t.position / dpi),
            fresh: t.phase == TouchPhase::Started || !self.seen.contains(&t.id),
        }));
        if !touches.is_empty() {
            self.touch_seen = true;
        }
        let pos = ui.to_world(mouse_position().into());
        let down = is_mouse_button_down(MouseButton::Left);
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
        let (dt, real) = harness::frame_time(get_frame_time());
        common::set_real_dt(real);
        self.clock += dt;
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
        if !busy && is_key_pressed(KeyCode::M) {
            sound::cycle();
        }
        match self.screen {
            Screen::Menu => {
                let mut taps = self.taps;
                let cx = lobby::Ctx {
                    games: &self.games[..self.listed],
                    best: &self.best[..self.listed],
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
                    None => {
                        let online = matches!(&self.screen, Screen::Playing(s) if s.online);
                        self.screen = Screen::Menu;
                        self.lobby.back_from_game();
                        if online {
                            self.ledger.refresh();
                        }
                    }
                }
            }
            if done {
                self.transition = None;
            }
        }
        let live = matches!(&self.screen, Screen::Playing(s) if !s.paused && s.outcome.is_none()) && self.transition.is_none();
        chat::end_frame(live);
        if let (true, Screen::Playing(s)) = (live, &self.screen) {
            device::rest(self.games[s.game].rest());
        }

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
                harness::state(None, 0, 0, false, moving, false);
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
                harness::state(Some(session.game), game.score(), status, session.paused, moving, table);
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
        let reduced = lobby::reduced_motion();
        let table = game.chrome() == Chrome::Table;
        let [sw, sh] = device::screen();
        let phone = self.touch_seen && hud::phone(w, h) && hud::phone(sw, sh);
        device::set_phone(phone);
        let upright = phone && h > w && game.sideways();

        // Layout (`hud.rs`): HUD bar or side columns, optional touch pad, the
        // field in what is left, the status panel beside or under it.
        let lay = if table { Layout::bar(w, h, inset) } else { Layout::new(w, h, inset, self.touch_seen && game.touch_controls() == TouchControls::Pad && !upright) };
        let hud_h = lay.hud_h;
        let camera = lay.overlay;
        let (layout, field, field_target) = field_of(game.as_mut(), &lay, w, h, inset, table);
        let (field, field_target) = match camera {
            true => {
                let placed = session.camera.place(layout, lay.area);
                (placed, placed.intersect(lay.area).unwrap_or(placed))
            }
            false => (field, field_target),
        };
        let field_view = ui.fit(field, layout);
        self.stats.clear();
        game.hud_stats(&mut self.stats);
        let status = if table || upright { None } else { lay.status(field, self.stats.len()) };
        let over = session.outcome.is_some();
        let shown = session.outcome.as_ref().map_or(0.0, |o| panel_shown(o.status, o.age));
        let sheet_up = session.paused || shown > 0.0;
        let pad = lay.pad.as_ref().filter(|_| !over);
        let (menu_rect, pause_rect) = (lay.menu, lay.pause);
        if !upright {
            harness::target("field", field_target, ui.scale);
        }
        if !sheet_up {
            harness::target("menu", menu_rect, ui.scale);
        }
        if !over {
            harness::target("pause", pause_rect, ui.scale);
        }
        if let Some((panel, _)) = status {
            harness::target("status", panel, ui.scale);
        }
        if let Some(pad) = pad {
            let a = pad.action_radius;
            harness::target("stick", pad.zone, ui.scale);
            harness::target("action", Rect::new(pad.action.x - a, pad.action.y - a, a * 2.0, a * 2.0), ui.scale);
        }

        // Merge keyboard, mouse and touch into one Input for the game.
        let key = |keys: &[KeyCode]| !busy && keys.iter().any(|&k| is_key_down(k));
        let mut dx = key(&[KeyCode::Right, KeyCode::D]) as i32 - key(&[KeyCode::Left, KeyCode::A]) as i32;
        let mut dy = key(&[KeyCode::Down, KeyCode::S]) as i32 - key(&[KeyCode::Up, KeyCode::W]) as i32;
        let mut action_pressed = !busy && action_key(is_key_pressed(KeyCode::Space), is_key_pressed(KeyCode::Enter), table);
        let mut held_action = false;
        let mut steered = false;
        match (pad, busy) {
            (Some(pad), false) => {
                let playing = game.focus().is_some();
                held_action = pad.read(&self.contacts, &mut session.stick, |p| playing && !lay.near_hud(p, status.map(|s| s.0)), |p| !lay.on_hud(p, status.map(|s| s.0)));
                if session.stick.dir != (0, 0) {
                    (dx, dy) = session.stick.dir;
                    steered = true;
                }
                action_pressed |= session.stick.tapped;
            }
            _ => session.stick = hud::Stick::default(),
        }
        let stick = session.stick;
        let on_hud = lay.on_hud(taps.pos, status.map(|s| s.0));
        let on_pad = pad.is_some_and(|p| p.on_button(taps.pos));
        let on_field = !on_hud && !on_pad && !busy;
        let input = Input {
            dx,
            dy,
            action_pressed,
            pointer: field_view.to_world(ui.offset + taps.pos * ui.scale),
            pointer_pressed: taps.pressed && on_field,
            pointer_down: held_this_frame(taps.down, taps.pressed) && on_field,
            stick: steered,
            touch: self.touch_seen,
        };

        session.online |= game.live_while_paused();
        // Either the game runs, or a sheet is up and takes the input.
        let mut restart = false;
        let mut leave = false;
        let held = session.paused || upright;
        if held {
            session.pause_age += dt;
            game.interrupted();
            if game.live_while_paused() {
                for _ in 0..harness::speed() {
                    game.update(dt, &Input::default());
                }
            }
        }
        if held || session.outcome.is_some() {
            if let (Some(outcome), false) = (&mut session.outcome, held) {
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
            bank_hands(game.as_mut(), self.ledger.as_mut(), best, &mut session.hands);
            if let Some(sfx) = score_sfx(game.as_ref(), game.score().saturating_sub(score_before)) {
                sound::play(sfx);
            }
            let status = game.status();
            if status != Status::Running {
                if let Some(sfx) = game.end_sound() {
                    sound::play(sfx);
                }
                let (new_best, run) = bank_end(game.as_ref(), self.ledger.as_mut(), best, &session.hands);
                session.fresh_press = false;
                session.outcome = Some(Outcome {
                    status,
                    new_best,
                    run,
                    age: outcome_age(game.as_ref(), status),
                });
            }
        }

        session.hands.settle(self.ledger.as_ref());
        if let Some(run) = session.hands.last {
            self.reason.clear();
            hand_words(&mut self.reason, self.ledger.earned(run), self.ledger.banked_here(run));
            game.hand_points(&self.reason);
        }
        let (layout, field, _) = if table { field_of(game.as_mut(), &lay, w, h, inset, table) } else { (layout, field, field_target) };
        if camera {
            session.camera.follow(game.focus(), layout, lay.area, dt * harness::speed() as f32, reduced);
        }
        let field = match camera {
            true => {
                let (placed, dpi) = (session.camera.place(layout, lay.area), screen_dpi_scale());
                let snap = |v: f32, o: f32| ((o * dpi + v * ui.scale * dpi).round() - o * dpi) / (ui.scale * dpi);
                Rect::new(snap(placed.x, ui.offset.x), snap(placed.y, ui.offset.y), placed.w, placed.h)
            }
            false => field,
        };
        let visible = if camera { field.intersect(lay.area).unwrap_or(field) } else { field };
        let k = field.w / layout.x;
        let in_field = |r: Rect| Rect::new((r.x - field.x) / k, (r.y - field.y) / k, r.w / k, r.h / k);
        let action = pad.map(|p| Rect::new(p.action.x - p.action_radius, p.action.y - p.action_radius, p.action_radius * 2.0, p.action_radius * 2.0));
        let covers: Vec<Rect> = match lay.overlay {
            true => [Some(lay.menu), Some(lay.pause), Some(lay.pill), status.map(|s| s.0), action].into_iter().flatten().collect(),
            false => Vec::new(),
        };
        let covered: Vec<Rect> = covers.iter().map(|&r| in_field(r)).collect();
        common::set_seen(in_field(visible), &covered);
        let focus = game.focus().filter(|_| lay.overlay);
        let under = |r: Rect| {
            let grow = 30.0 * k;
            focus.is_some_and(|f| Rect::new(r.x - grow, r.y - grow, r.w + grow * 2.0, r.h + grow * 2.0).contains(field.point() + f * k))
        };
        let plate = |r: Rect| if under(r) { 0.25 } else { 0.8 };
        let field_view = ui.fit(field, layout);
        art::rect(0.0, 0.0, w, h, theme::BG);
        let shake = if session.paused || reduced { Vec2::ZERO } else { game.shake() };
        let shaken = View {
            scale: field_view.scale,
            offset: field_view.offset + shake * field_view.scale,
        };
        if upright {
            let mut card_taps = taps;
            card_taps.enabled = taps.enabled && !busy && !sheet_up;
            if hud::turn_card(&card_taps, lay.area, self.clock, device::can_turn(), ui.scale) {
                device::turn(true);
            }
        } else {
            let filled = camera && visible.w >= lay.area.w - 0.5 && visible.h >= lay.area.h - 0.5;
            if !table && !filled {
                kit::surface(Rect::new(visible.x - 6.0, visible.y - 6.0, visible.w + 12.0, visible.h + 12.0), 10.0, CHROME.s1, CHROME.line);
                art::rect(visible.x - 1.0, visible.y - 1.0, visible.w + 2.0, visible.h + 2.0, accent);
            }
            clip(Some(visible));
            shaken.apply();
            art::Frame::smooth(table);
            game.draw();
            art::Frame::smooth(false);
            clip(None);
            ui.apply();
        }
        if harness::testing() && !upright {
            self.targets.clear();
            game.targets(&mut self.targets);
            for &(name, r) in &self.targets {
                harness::target(name, Rect::new(field.x + r.x * k, field.y + r.y * k, r.w * k, r.h * k), ui.scale);
            }
        }

        let mut hud_taps = taps;
        hud_taps.enabled = taps.enabled && !busy && !sheet_up;
        let mut ask_leave = false;
        let toggle_pause;
        let score = game.score();
        let top = best.best().max(score);
        if table {
            self.hud.clear();
            let (hand, chip) = game.bar_line(&mut self.hud);
            if hand > 0 {
                use std::fmt::Write;
                let _ = write!(self.hud, " · {} {hand}", tr(S::PkHandNo));
            }
            let (back, more) = hud::app_bar(&hud_taps, &lay, game.name(), &self.hud, chip);
            ask_leave = back;
            toggle_pause = more;
        } else {
            let p = CHROME;
            match lay.columns {
                Some((left, right)) => {
                    for col in [left, right] {
                        art::rect(col.x, 0.0, col.w, h, p.s1);
                    }
                    art::rect(left.right() - 1.0, 0.0, 1.0, h, p.line);
                    art::rect(right.x, 0.0, 1.0, h, p.line);
                }
                None if lay.overlay => {}
                None => {
                    art::rect(0.0, 0.0, w, hud_h, p.s1);
                    art::rect(0.0, hud_h - 1.0, w, 1.0, p.line);
                }
            }
            if lay.overlay {
                for (r, shown) in [(menu_rect, true), (pause_rect, !over)] {
                    if shown {
                        art::disc(r.center(), 20.0, alpha(p.s1, plate(r)));
                    }
                }
            }
            kit::icon_button(menu_rect, Icon::Back, hud_taps.held(menu_rect));
            ask_leave |= hud_taps.tapped(menu_rect);
            if !over {
                kit::icon_button(pause_rect, Icon::Pause, hud_taps.held(pause_rect));
            }
            toggle_pause = hud_taps.tapped(pause_rect);
            // Score pill: the score, and the best under it.
            let best_line = |f: &mut dyn FnMut(&str) -> f32| label(format_args!("{} {top}", tr(S::Record)), |s| f(s));
            let pill = match lay.columns {
                Some(_) => lay.pill,
                None if lay.overlay => lay.pill,
                None => {
                    let score_w = label(format_args!("{score}"), |s| table_ui::width(s, ty::TITLE));
                    let pill_w = score_w.max(best_line(&mut |s| table_ui::width(s, ty::META))) + 24.0;
                    Rect::new(lay.pill.x - pill_w, lay.pill.y, pill_w, lay.pill.h)
                }
            };
            harness::target("score", pill, ui.scale);
            art::rrect(pill, 12.0, if lay.overlay { alpha(p.s1, plate(pill)) } else { p.s2 });
            let (score_y, best_y) = if pill.h > 48.0 { (25.0, 42.0) } else { (21.0, 37.0) };
            let (cx, room) = (pill.center().x, pill.w - 12.0);
            label(format_args!("{score}"), |s| kit::label(s, cx, pill.y + score_y, ty::TITLE, room, ty::LABEL, p.text_hi, 0.5));
            best_line(&mut |s| kit::label(s, cx, pill.y + best_y, ty::META, room, ty::META, p.text_mid, 0.5));
            if lay.title_room > 0.0 {
                let tx = lay.title.x;
                let room = (pill.x - 10.0 - tx).max(10.0);
                if status.is_some() {
                    // The status has its panel: the title alone, centred in the bar.
                    kit::label(game.title(), tx, lay.title.y + 34.0, ty::HEAD, room, ty::LABEL, p.text_hi, 0.0);
                } else {
                    kit::label(game.title(), tx, lay.title.y + 25.0, ty::HEAD, room, ty::LABEL, p.text_hi, 0.0);
                    self.hud.clear();
                    games::write_line(&self.stats, &mut self.hud);
                    kit::label(&self.hud, tx, lay.title.y + 44.0, ty::META, room, ty::META, p.text_mid, 0.0);
                }
            } else if let (Some((left, _)), None) = (lay.columns, status) {
                // Side columns with no room for the panel anywhere: the status
                // as lines under the back button, never nowhere.
                for (i, stat) in self.stats.iter().enumerate() {
                    self.hud.clear();
                    stat.write(&mut self.hud);
                    kit::label(&self.hud, left.x + 10.0, menu_rect.bottom() + 22.0 + i as f32 * 18.0, ty::LABEL, left.w - 20.0, ty::META, p.text_mid, 0.0);
                }
            }
            if let Some((panel, column)) = status {
                hud::status_panel(panel, column, &self.stats, self.clock, lay.overlay.then(|| plate(panel)));
            }
        }

        if let Some(pad) = pad {
            pad.draw(&stick, held_action, game.action_label(), action.is_some_and(under), |c, r, a| game.action_icon(c, r, a));
        }

        // Pause sheet, or the results card.
        let mut close = false;
        let listening = panel_listens(session.paused, shown) && !busy;
        let confirm = listening && (is_key_pressed(KeyCode::Space) || is_key_pressed(KeyCode::Enter));
        if taps.pressed {
            session.fresh_press = sheet_up && listening;
        }
        let (words, live, going) = sheet_words(&mut session.words, game.as_ref(), busy);
        if session.paused {
            let mut sheet_taps = taps;
            sheet_taps.enabled = taps.enabled && !busy && session.fresh_press;
            let rise = ui::opening(session.pause_age, theme::motion::SHEET_IN);
            let asked = if session.leave_sheet {
                hud::leave_sheet(&sheet_taps, w, h, inset, rise, words, ui.scale)
            } else {
                hud::pause_sheet(&sheet_taps, w, h, inset, rise, !table, live, going, if table { S::SheetLeave } else { words[2] }, ui.scale)
            };
            close = asked == hud::Asked::Close || (asked == hud::Asked::Nothing && confirm);
            ask_leave |= asked == hud::Asked::Leave;
            if asked == hud::Asked::Restart {
                sound::play(Sfx::Select);
                restart = true;
            }
        } else if let (Some(outcome), true) = (&session.outcome, sheet_up) {
            let mut card_taps = taps;
            card_taps.enabled = taps.enabled && listening && session.fresh_press;
            self.reason.clear();
            game.end_reason(&mut self.reason);
            let mut best_line = String::new();
            game.best_line(&mut best_line);
            let card = ResultCard {
                word: game.end_word(),
                reason: &self.reason,
                score,
                best: top,
                new_best: outcome.new_best,
                earned: outcome.run.map_or_else(|| session.hands.earned(), |run| self.ledger.earned(run)),
                local: if outcome.run.is_some() { self.ledger.is_local() } else { session.hands.local },
                shown,
                touch: self.touch_seen,
                table: !game.shows_score(),
                best_line: &best_line,
            };
            let (again, lobby) = card.draw(&card_taps, w, h, ui.scale, reduced, || {
                if upright {
                    return;
                }
                clip(Some(field));
                shaken.apply();
                game.draw_over_results();
                clip(None);
                ui.apply();
            });
            if again || confirm {
                sound::play(Sfx::Select);
                restart = true;
            }
            leave |= lobby;
        }

        // Shortcuts work in every state.
        let pressed = |k| !busy && is_key_pressed(k);
        ask_leave |= pressed(KeyCode::Escape);
        // Back (the browser's button, Android's gesture) pauses a run first,
        // and leaves from the pause sheet or the results card.
        let back = back && !busy;
        let over = session.outcome.is_some();
        let pause_by_back = back && !session.paused && !over;
        if game.leave_asks() && !game.keeps_seat() {
            ask_leave |= back && !pause_by_back;
        } else {
            leave |= back && !pause_by_back;
        }
        if (pressed(KeyCode::P) || toggle_pause || pause_by_back || close) && (session.paused || !over) {
            session.paused = !session.paused;
            session.leave_sheet = false;
            session.pause_age = 0.0;
            session.fresh_press = false;
            self.taps.start = None;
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

        if restart || leave {
            leave_run(game.as_mut(), best);
        }
        if leave {
            if game.sideways() {
                device::turn(false);
            }
            if games::left_to_hub(game.as_mut()) {
                self.lobby.toast(S::SeatKept);
                self.ledger.refresh_after(HAND_LEFT_REFRESH);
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

struct ResultCard<'a> {
    word: S,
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
    table: bool,
    best_line: &'a str,
}

impl ResultCard<'_> {
    fn hint(touch: bool, h: f32) -> bool {
        !touch && h >= 294.0
    }

    fn rect(w: f32, h: f32, hint: bool, table: bool) -> Rect {
        let cw = w.min(392.0) - 32.0;
        let ch = (h - 16.0).min(if hint { 278.0 } else { 254.0 } - if table { TABLE_CUT } else { 0.0 });
        Rect::new((w - cw) / 2.0, (h - ch) / 2.0, cw, ch)
    }

    fn buttons(r: Rect, hint: bool) -> (Rect, Rect) {
        let half = (r.w - 52.0) / 2.0;
        let again = Rect::new(r.x + 20.0, r.bottom() - if hint { 96.0 } else { 72.0 }, half, 52.0);
        (again, Rect::new(again.right() + 12.0, again.y, half, 52.0))
    }

    fn draw(&self, taps: &Taps, w: f32, h: f32, scale: f32, reduced: bool, over_scrim: impl FnOnce()) -> (bool, bool) {
        let p = CHROME;
        let rise = if reduced { 1.0 } else { ui::opening(self.shown, theme::motion::SHEET_IN) };
        art::rect(0.0, 0.0, w, h, Color { a: RESULTS_SCRIM * rise, ..p.scrim });
        over_scrim();
        let hint = Self::hint(self.touch, h);
        let mut r = Self::rect(w, h, hint, self.table);
        r.y += (1.0 - rise) * 16.0;
        kit::surface(r, 18.0, p.s1, p.line);
        let (cx, room) = (r.center().x, r.w - 40.0);
        kit::label(tr(self.word), cx, r.y + 46.0, ty::TITLE_L, room, ty::TITLE, p.text_hi, 0.5);
        if !self.reason.is_empty() {
            let rw = kit::label(self.reason, cx, r.y + 72.0, ty::LABEL, room, ty::META, p.text_mid, 0.5);
            harness::target("reason", Rect::new(cx - rw / 2.0, r.y + 58.0, rw, 18.0), scale);
        }
        if !self.table {
            // The score counts up as the card lands.
            let counted = if reduced { self.score } else { (self.score as f32 * ease_out(self.shown / 0.9)) as u32 };
            label(format_args!("{counted}"), |s| kit::label(s, cx, r.y + 116.0, ty::DISPLAY, room, ty::TITLE, p.text_hi, 0.5));
            if self.new_best {
                kit::label(tr(S::NewBest), cx, r.y + 140.0, ty::META, room, ty::META, p.gold, 0.5);
            } else if !self.best_line.is_empty() {
                kit::label(self.best_line, cx, r.y + 140.0, ty::META, room, ty::META, p.text_mid, 0.5);
            } else {
                label(format_args!("{} {}", tr(S::Record), self.best), |s| kit::label(s, cx, r.y + 140.0, ty::META, room, ty::META, p.text_mid, 0.5));
            }
        }
        let y = r.y + 162.0 - if self.table { TABLE_CUT } else { 0.0 };
        match self.earned {
            Earned::Done(0) => {}
            Earned::Done(n) => label(format_args!("+{n} {}", tr(S::Pts)), |s| {
                let place = if self.local { tr(S::OnDevice) } else { "" };
                let aw = table_ui::width(s, ty::META);
                let x = cx - (aw + if self.local { 8.0 + table_ui::width(place, ty::META) } else { 0.0 }) / 2.0;
                kit::label(s, x, y, ty::META, room, ty::META, p.gold, 0.0);
                if self.local {
                    kit::label(place, x + aw + 8.0, y, ty::META, room - aw - 8.0, ty::META, p.text_mid, 0.0);
                }
            }),
            Earned::Pending | Earned::Failed => {
                let failed = matches!(self.earned, Earned::Failed);
                kit::label(tr(if failed { S::NotSaved } else { S::Saving }), cx, y, ty::META, room, ty::META, if failed { p.amber } else { p.text_mid }, 0.5);
            }
        }
        let (again, lobby) = Self::buttons(r, hint);
        harness::target("again", again, scale);
        harness::target("lobby", lobby, scale);
        kit::button(again, tr(S::PlayAgain), kit::Kind::Primary, true, taps.held(again) as u8 as f32, 1.0);
        kit::button(lobby, tr(S::Lobby), kit::Kind::Secondary, true, taps.held(lobby) as u8 as f32, 1.0);
        if hint {
            kit::label(tr(S::KeysAgain), cx, r.bottom() - 16.0, ty::META, room, ty::META, p.text_low, 0.5);
        }
        (taps.tapped(again), taps.tapped(lobby))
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

    #[test]
    fn space_is_the_action_everywhere_and_enter_in_arcade_games_only() {
        assert!(action_key(true, false, false) && action_key(true, false, true));
        assert!(action_key(false, true, false), "Enter fires in an arcade game");
        assert!(!action_key(false, true, true), "and not at a card table");
        assert!(!action_key(false, false, false) && !action_key(false, false, true));
    }

    #[derive(Default)]
    struct Counting {
        started: Vec<&'static str>,
        submitted: Vec<&'static str>,
    }

    impl Ledger for Counting {
        fn poll(&mut self, _now: f64) {}
        fn total(&self) -> Option<u32> {
            None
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
            self.submitted.push(run.game);
            self.submitted.len() as RunId
        }
        fn earned(&self, _run: RunId) -> Earned {
            Earned::Pending
        }
        fn busy(&self) -> bool {
            false
        }
        fn is_local(&self) -> bool {
            false
        }
        fn start(&mut self, game: &'static str) {
            self.started.push(game);
        }
    }

    #[test]
    fn every_game_is_listed_and_its_runs_take_a_ticket_and_are_reported() {
        let mut games = games::all();
        assert_eq!(games.iter().skip(games::listed(&games)).map(|g| g.id()).collect::<Vec<_>>(), ["caro"], "listed only where the server has rooms for two; one that is not must come last, where the lobby's slice leaves it out");
        games.truncate(games.len() - 1);
        assert!(["bomb_factory", "solitaire", "xi_dach"].iter().all(|id| !games::ROOM_GAMES.contains(id)), "the card hub holds the games with online rooms");
        let mut ledger = Counting::default();
        for game in &mut games {
            let (id, is_listed) = (game.id(), game.listed());
            assert!(is_listed && game.ranked(), "{id}: outside a test run, a listed game's run counts");
            let mut best = HighScore::load("test.listed");
            start_run(game.as_ref(), &mut ledger);
            bank_hands(game.as_mut(), &mut ledger, &mut best, &mut HandRuns::default());
            let (_, run) = bank_end(game.as_ref(), &mut ledger, &mut best, &HandRuns::default());
            assert!(ledger.started.contains(&id) && ledger.submitted.contains(&id) && run.is_some(), "{id}");
        }
    }

    #[test]
    fn xi_dachs_last_result_stays_clear_of_the_results_card() {
        for (w, h) in SHAPES.into_iter().chain([(360.0, 640.0)]) {
            let spot = games::xi_dach::XiDach::last_spot(vec2(w, h));
            for touch in [false, true] {
                let card = ResultCard::rect(w, h, ResultCard::hint(touch, h), false);
                assert!(!card.overlaps(&spot), "{w}x{h}, touch {touch}: the card {card:?} covers {spot:?}");
            }
        }
    }

    #[test]
    fn a_xi_dach_run_is_reported_as_its_last_hand_settles_and_its_card_comes_later() {
        let game = games::xi_dach::XiDach::finished(3);
        let status = game.status();
        assert_ne!(status, Status::Running, "over with its last hand");
        let (mut ledger, mut best) = (Counting::default(), HighScore::load("test.xi_dach.end"));
        let (_, run) = bank_end(&game, &mut ledger, &mut best, &HandRuns::default());
        assert!(run.is_some() && ledger.submitted == ["xi_dach"], "reported at once");
        let age = outcome_age(&game, status);
        assert!(panel_shown(status, age + 2.4) < 0.0 && panel_shown(status, age + 2.6) > 0.0, "the card comes 2.5 s later: {age}");
        for other in games::all().iter().filter(|g| g.id() != "xi_dach") {
            assert_eq!((outcome_age(other.as_ref(), Status::Won), outcome_age(other.as_ref(), Status::Lost)), (0.0, 0.0), "{}: the hub's own wait", other.id());
        }
    }

    #[test]
    fn the_hub_sounds_a_rising_score_unless_the_game_sounds_its_own() {
        let games = games::all();
        let of = |id: &str| games.iter().find(|g| g.id() == id).unwrap().as_ref();
        assert_eq!([score_sfx(of("hook_miner"), 0), score_sfx(of("hook_miner"), 10), score_sfx(of("hook_miner"), 250)], [None, Some(Sfx::Score), Some(Sfx::Bonus)]);
        assert_eq!([score_sfx(of("xi_dach"), 10), score_sfx(of("xi_dach"), 510)], [None, None]);
        assert!(games.iter().filter(|g| !g.score_sound()).map(|g| g.id()).eq(["xi_dach"]), "every other game keeps the hub's sound");
    }

    #[test]
    fn leaving_drops_a_press_held_on_the_table_so_it_cannot_act_as_the_game_goes() {
        let press = |leave: bool| {
            let mut game = games::xi_dach::XiDach::in_a_test_run();
            game.layout(true);
            game.reset();
            let mut targets = Vec::new();
            game.targets(&mut targets);
            let deal = targets.iter().find(|t| t.0 == "next").expect("Deal").1.center();
            game.update(1.0 / 60.0, &Input { pointer: deal, pointer_pressed: true, pointer_down: true, ..Input::default() });
            if leave {
                leave_run(&mut game, &mut HighScore::load("test.xi_dach.leave"));
            }
            game.update(1.0 / 60.0, &Input { pointer: deal, ..Input::default() });
            let mut probe = String::new();
            game.probe(&mut probe);
            probe.contains("\"hand\":1")
        };
        assert!(press(false), "let go on Deal, the press deals");
        assert!(!press(true), "held through a leave, it deals nothing");
    }

    #[test]
    fn a_xi_dach_test_run_takes_no_ticket_and_reports_no_run() {
        let mut game = games::xi_dach::XiDach::in_a_test_run();
        assert!(game.listed() && !game.ranked());
        let (mut ledger, mut best) = (Counting::default(), HighScore::load("test.xi_dach"));
        start_run(&game, &mut ledger);
        bank_hands(&mut game, &mut ledger, &mut best, &mut HandRuns::default());
        let (_, run) = bank_end(&game, &mut ledger, &mut best, &HandRuns::default());
        assert!(ledger.started.is_empty() && ledger.submitted.is_empty() && run.is_none());
    }

    #[test]
    fn a_solitaire_test_run_takes_no_ticket_and_reports_no_run() {
        let mut game = games::solitaire::Solitaire::in_a_test_run();
        assert!(game.listed() && !game.ranked(), "its probe shows the next hint");
        let (mut ledger, mut best) = (Counting::default(), HighScore::load("test.solitaire"));
        start_run(&game, &mut ledger);
        bank_hands(&mut game, &mut ledger, &mut best, &mut HandRuns::default());
        let (_, run) = bank_end(&game, &mut ledger, &mut best, &HandRuns::default());
        assert!(ledger.started.is_empty() && ledger.submitted.is_empty() && run.is_none());
    }

    #[test]
    fn a_round_a_tests_bot_plays_in_a_listed_game_takes_no_ticket_and_reports_no_run() {
        let mut game = games::bomb_factory::BombFactory::played_by_a_bot();
        assert!(game.listed() && !game.ranked());
        let (mut ledger, mut best) = (Counting::default(), HighScore::load("test.bot"));
        start_run(&game, &mut ledger);
        bank_hands(&mut game, &mut ledger, &mut best, &mut HandRuns::default());
        let (_, run) = bank_end(&game, &mut ledger, &mut best, &HandRuns::default());
        assert!(ledger.started.is_empty() && ledger.submitted.is_empty() && run.is_none());
    }

    const SHAPES: [(f32, f32); 6] = [(390.0, 844.0), (844.0, 390.0), (768.0, 1024.0), (1100.0, 700.0), (667.0, 375.0), (320.0, 568.0)];

    #[test]
    fn the_card_games_end_reasons_fit_the_results_card_on_the_smallest_phone_in_both_languages() {
        use crate::common::tests::font_width;
        use crate::i18n::{set_lang, Lang};
        let room = ResultCard::rect(320.0, 568.0, false, true).w - 40.0;
        for lang in [Lang::En, Lang::Vi] {
            set_lang(lang);
            let left = tr(S::TlLeftAfter).replacen("{}", "888", 1).replacen("{}", &crate::i18n::num(-88_888, true), 1);
            let fill = crate::i18n::filled;
            let solitaire = [fill(S::SolWhyWon, &[888]), fill(S::SolWhyStuck, &[51]), fill(S::SolWhyCap, &[1000, 51]), fill(S::SolWhyDealt, &[51])].map(|s| s + " · 59:59");
            let xi_dach = [format!("{} · {} {}", fill(S::XdWhy, &[10, 10]), crate::i18n::num(10_000, false), tr(S::PkStartChips)), fill(S::XdWhyBroke, &[9])];
            for s in [tr(S::PkWhyWin).to_string(), tr(S::PkWhyLoss).to_string(), left].into_iter().chain(solitaire).chain(xi_dach) {
                assert!(font_width(&s, ty::META) <= room, "{lang:?}: {s:?} is cut in {room}");
            }
            for word in [S::XdRunWon, S::XdRunEven, S::XdRunLost] {
                assert!(font_width(tr(word), ty::TITLE) <= room, "{lang:?}: {:?} is cut in {room}", tr(word));
            }
        }
        set_lang(Lang::En);
    }

    #[test]
    fn the_results_card_and_its_buttons_fit_every_window() {
        for (w, h) in SHAPES.into_iter().chain([(740.0, 260.0), (740.0, 200.0)]) {
            for (touch, table) in [(false, false), (true, false), (false, true), (true, true)] {
                let hint = ResultCard::hint(touch, h);
                let r = ResultCard::rect(w, h, hint, table);
                assert!(r.x >= 0.0 && r.right() <= w && r.y >= 0.0 && r.bottom() <= h, "{w}x{h}: {r:?}");
                let full = if hint { 278.0 } else { 254.0 } - if table { TABLE_CUT } else { 0.0 };
                assert!(h < full + 16.0 || (r.h - full).abs() < 0.01, "{w}x{h}: the card is squeezed to {}", r.h);
                let (again, lobby) = ResultCard::buttons(r, hint);
                for b in [again, lobby] {
                    assert!(b.w >= ui::MIN_TARGET && b.h >= ui::MIN_TARGET, "{w}x{h}: {b:?}");
                    assert!(b.x >= r.x + 16.0 && b.right() <= r.right() - 16.0 && b.y >= r.y + 16.0 && b.bottom() <= r.bottom() - 16.0, "{w}x{h}: {b:?} off {r:?}");
                }
                assert!(!again.overlaps(&lobby), "{w}x{h}");
                assert!(h < 260.0 || r.y + 166.0 - if table { TABLE_CUT } else { 0.0 } <= again.y, "{w}x{h}: the points line runs into {again:?}");
            }
        }
    }
}

#[derive(Default)]
struct HandRuns {
    last: Option<RunId>,
    open: Vec<RunId>,
    points: u32,
    failed: bool,
    local: bool,
}

impl HandRuns {
    fn push(&mut self, run: RunId) {
        self.last = Some(run);
        self.open.push(run);
    }

    fn settle(&mut self, ledger: &dyn Ledger) {
        let (points, failed, local) = (&mut self.points, &mut self.failed, &mut self.local);
        self.open.retain(|&run| match ledger.earned(run) {
            Earned::Pending => true,
            Earned::Done(n) => {
                *points += n;
                *local |= n > 0 && ledger.banked_here(run);
                false
            }
            Earned::Failed => {
                *failed = true;
                false
            }
        });
    }

    fn earned(&self) -> Earned {
        match (self.open.is_empty(), self.failed) {
            (false, _) => Earned::Pending,
            (true, true) => Earned::Failed,
            (true, false) => Earned::Done(self.points),
        }
    }
}

fn action_key(space: bool, enter: bool, table: bool) -> bool {
    space || (enter && !table)
}

fn start_run(game: &dyn ArcadeGame, ledger: &mut dyn Ledger) {
    if game.ranked() {
        ledger.start(game.id());
    }
}

fn bank_hands(game: &mut dyn ArcadeGame, ledger: &mut dyn Ledger, best: &mut HighScore, hands: &mut HandRuns) {
    if !game.ranked() {
        return;
    }
    if let Some(hand) = game.take_hand_result() {
        let new_best = best.submit(hand.score);
        hands.push(ledger.submit(Run {
            game: game.id(),
            score: hand.score,
            won: hand.won,
            new_best,
        }));
    }
    if game.take_hand_dealt() {
        ledger.start(game.id());
    }
}

fn bank_end(game: &dyn ArcadeGame, ledger: &mut dyn Ledger, best: &mut HighScore, hands: &HandRuns) -> (bool, Option<RunId>) {
    if hands.last.is_some() {
        return (false, None);
    }
    let new_best = best.submit(game.score());
    if !game.ranked() {
        return (new_best, None);
    }
    let run = ledger.submit(Run {
        game: game.id(),
        score: game.score(),
        won: game.status() == Status::Won,
        new_best,
    });
    (new_best, Some(run))
}

fn hand_words(out: &mut String, earned: Earned, local: bool) {
    match earned {
        Earned::Done(0) => {}
        Earned::Done(n) => {
            i18n::fill(out, tr(S::HandPts), &[n]);
            if local {
                out.push_str(" · ");
                out.push_str(tr(S::OnDevice));
            }
        }
        Earned::Pending => out.push_str(tr(S::Saving)),
        Earned::Failed => out.push_str(tr(S::NotSaved)),
    }
}

fn field_of(game: &mut dyn ArcadeGame, lay: &Layout, w: f32, h: f32, inset: Insets, table: bool) -> (Vec2, Rect, Rect) {
    if game.layout_fluid(vec2(w, h), inset) {
        return (vec2(w, h), Rect::new(0.0, 0.0, w, h), Rect::new(0.0, lay.hud_h, w, h - lay.hud_h));
    }
    let size = game.layout(h > w);
    let field = lay.field_with(size, !table);
    (size, field, field)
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
    i18n::init();
    let [font, en, vi] = load_files([FONT_FILE, i18n::CARD_FILES[0], i18n::CARD_FILES[1]]).await;
    set_font(font);
    if !(i18n::set_cards([en, vi]) || i18n::set_cards(load_files(i18n::CARD_FILES).await)) {
        device::load_failed(tr(S::LoadFailed), tr(S::LoadRetry));
        loop {
            next_frame().await;
        }
    }
    sound::init();
    for s in i18n::all_strings().chain(["…", "−", "Tiến lên", "0123456789"]) {
        preload_letters(s);
    }
    lobby::init_motion();
    let mut hub = Hub::new();
    let by_id = harness::param("game").map(|g| g as usize).filter(|&g| g < hub.listed || (g < hub.games.len() && harness::testing()));
    if let Some(game) = by_id {
        hub.start(game);
    } else if let Some((id, start)) = tables::take_start().map(games::card_start) {
        // A shared room link (`?room=CODE`), or a table this device sat at a
        // moment ago: straight to that table.
        if let Some(i) = hub.games.iter().position(|g| g.id() == id) {
            games::open_online(id, start);
            hub.start(i);
        }
    }
    loop {
        hub.frame();
        next_frame().await;
    }
}
