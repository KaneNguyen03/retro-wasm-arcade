//! Neon Arcade hub: a menu of five games, and for the running game the
//! cabinet HUD, pause and game-over overlays, input merging (keyboard, mouse,
//! touch) and high-score bookkeeping. Switching games never reloads the page:
//! every game lives in memory and is simply reset when it is entered.

mod art;
mod common;
mod games;
mod harness;
mod post;
mod sound;

use art::{ease_back, ease_out, hash, hex, mix, tint};
use common::*;
use games::{ArcadeGame, Input, Status, TouchControls};
use sound::{Setting, Sfx};
use macroquad::prelude::*;
use std::f32::consts::TAU;

const HUD_HEIGHT: f32 = 56.0;
const MENU_HEADER: f32 = 96.0;
const GAP: f32 = 12.0;
/// The shortest a full-width menu card can be and still fit its text beside
/// the screen.
const MIN_ROW_CARD: f32 = 172.0;
/// Height of the text block under the screen of a tall menu card: title, two
/// hint lines, then a row with BEST and PLAY that clears the hints.
const TALL_TEXT: f32 = 140.0;
/// A tall card whose screen would be lower than this goes without one.
const MIN_SCREEN: f32 = 48.0;

/// Height of the preview screen on a tall (screen on top) menu card of height
/// `card_h`, or `None` when the card is too short to show one.
fn tall_screen(card_h: f32) -> Option<f32> {
    let h = card_h - TALL_TEXT - 14.0;
    (h >= MIN_SCREEN).then_some(h)
}
/// Seconds the shutter takes to close, and again to open.
const SHUTTER: f32 = 0.24;
/// Seconds a finished game keeps animating before its panel drops in: long
/// enough to watch the wreck, longer to enjoy a win.
const LOSS_DELAY: f32 = 1.0;
const WIN_DELAY: f32 = 1.7;
/// Seconds the end panel ignores input once it starts to drop in, so that a
/// key still being hammered from play (Space fires in three of the games)
/// cannot dismiss it unread.
const PANEL_GRACE: f32 = 0.3;

/// Seconds since the end panel started to drop in; negative while the
/// finished game is still playing out underneath.
fn panel_shown(status: Status, age: f32) -> f32 {
    age - if status == Status::Won { WIN_DELAY } else { LOSS_DELAY }
}

/// Whether the pause or end panel answers Space, Enter and its buttons.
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

/// How a finished run ended, kept for the game-over overlay.
struct Outcome {
    status: Status,
    new_best: bool,
    age: f32,
}

struct Session {
    game: usize,
    paused: bool,
    outcome: Option<Outcome>,
    /// Whether the touch action button was held last frame (for edge detection).
    action_held: bool,
}

enum Screen {
    Menu,
    Playing(Session),
}

/// A shutter that closes over the old screen and opens on the new one.
struct Shutter {
    age: f32,
    /// The game to start once closed, or `None` for the menu.
    to: Option<usize>,
    swapped: bool,
    color: Color,
}

/// Pointer state for one frame, in hub coordinates.
#[derive(Clone, Copy)]
struct Pointer {
    pos: Vec2,
    pressed: bool,
    down: bool,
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
    fn place(w: f32, h: f32, portrait: bool, area: Rect) -> (Pad, Rect) {
        if portrait {
            let strip = 236.0;
            let y = h - strip / 2.0;
            let pad = Pad {
                stick: vec2(128.0, y),
                stick_radius: 92.0,
                action: vec2(w - 118.0, y),
                action_radius: 70.0,
            };
            (pad, Rect::new(area.x, area.y, area.w, area.h - strip))
        } else {
            let strip = 196.0;
            let y = h - 150.0;
            let pad = Pad {
                stick: vec2(strip / 2.0, y),
                stick_radius: 84.0,
                action: vec2(w - strip / 2.0, y),
                action_radius: 66.0,
            };
            (pad, Rect::new(area.x + strip, area.y, area.w - strip * 2.0, area.h))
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
        text_pop(label, cap.x, cap.y + 9.0, 30.0, pal::WHITE);
    }
}

struct Hub {
    games: Vec<Box<dyn ArcadeGame>>,
    best: Vec<HighScore>,
    screen: Screen,
    shutter: Option<Shutter>,
    touch_seen: bool,
    clock: f32,
    /// Every active contact this frame: all touches, plus the mouse while held.
    contacts: Vec<Vec2>,
    /// Reused buffer for the game's HUD line.
    hud: String,
    /// Confetti over the win panel.
    confetti: Fx,
    /// The menu card under the pointer last frame, for the move sound.
    hover: Option<usize>,
}

/// Card rectangle `i` of `count` for the menu: one column in portrait,
/// otherwise two or three columns with the last row centred.
fn card_rect(i: usize, count: usize, w: f32, h: f32) -> Rect {
    // One column in portrait, unless the screen is too short for five cards
    // of a usable height (tablets held upright): then two.
    let single = (h - MENU_HEADER - GAP * count as f32) / count as f32;
    let cols = if h > w && single >= MIN_ROW_CARD {
        1
    } else if w < 820.0 {
        2
    } else {
        3
    };
    let rows = count.div_ceil(cols);
    let card_w = ((w - GAP * (cols as f32 + 1.0)) / cols as f32).min(420.0);
    let card_h = ((h - MENU_HEADER - GAP * rows as f32) / rows as f32).min(300.0);
    let grid_h = rows as f32 * (card_h + GAP) - GAP;
    let top = MENU_HEADER + ((h - MENU_HEADER - GAP - grid_h) / 2.0).max(0.0);
    let (row, col) = (i / cols, i % cols);
    let in_row = if row == rows - 1 { count - row * cols } else { cols };
    let row_w = in_row as f32 * (card_w + GAP) - GAP;
    Rect::new(
        (w - row_w) / 2.0 + col as f32 * (card_w + GAP),
        top + row as f32 * (card_h + GAP),
        card_w,
        card_h,
    )
}

const ROOM_TOP: Color = hex(0x0b0a1e);
const ROOM_LOW: Color = hex(0x1a0f2e);

/// The arcade hall behind the menu: glow, drifting dust and a lit floor.
fn draw_hall(w: f32, h: f32, clock: f32) {
    art::vgrad(0.0, 0.0, w, h, ROOM_TOP, ROOM_LOW);
    for (i, color) in [pal::CYAN, pal::MAGENTA, pal::PURPLE].into_iter().enumerate() {
        let x = w * (0.15 + 0.35 * i as f32) + (clock * 0.2 + i as f32 * 2.0).sin() * w * 0.08;
        let y = h * (0.3 + 0.25 * i as f32) + (clock * 0.15 + i as f32).cos() * h * 0.06;
        art::glow(vec2(x, y), w.max(h) * 0.45, alpha(color, 0.13));
    }
    // A tiled floor running to a horizon just under the title.
    let horizon = MENU_HEADER - 6.0;
    let drift = (clock * 0.25).fract();
    for i in 0..14 {
        let u = (i as f32 + drift) / 14.0;
        let y = horizon + (h - horizon) * u * u;
        art::rect(0.0, y, w, 1.0 + u * 1.5, alpha(pal::PURPLE, 0.05 + 0.16 * u));
    }
    for i in -10..=10 {
        let x = w / 2.0 + i as f32 * w * 0.03;
        let far = w / 2.0 + i as f32 * w * 0.16;
        art::seg(vec2(x, horizon), vec2(far, h), 1.5, alpha(pal::PURPLE, 0.12));
    }
    for i in 0..40u32 {
        let p = vec2(hash(i * 2 + 1) * w, (hash(i * 2 + 2) * h + clock * (4.0 + hash(i) * 8.0)) % h);
        let twinkle = 0.4 + 0.6 * (clock * (1.0 + hash(i + 70)) + i as f32).sin().abs();
        art::disc(p, 1.2, alpha(pal::WHITE, 0.3 * twinkle));
    }
}

/// The marquee: the arcade's name in tube lettering over a row of chasing
/// bulbs.
fn draw_marquee(w: f32, clock: f32, touch: bool) {
    let flicker = if (clock * 0.37).fract() > 0.97 { 0.6 } else { 1.0 };
    let cx = w / 2.0;
    text_center("NEON ARCADE", cx + 3.0, 55.0, 54.0, alpha(pal::MAGENTA, 0.55 * flicker));
    text_center("NEON ARCADE", cx - 2.0, 51.0, 54.0, alpha(pal::PURPLE, 0.5));
    text_center("NEON ARCADE", cx, 52.0, 54.0, mix(pal::CYAN, pal::WHITE, 0.25 * flicker));
    let span = 360.0f32.min(w - 40.0);
    let bulbs = 19;
    for i in 0..bulbs {
        let x = cx - span / 2.0 + span * i as f32 / (bulbs - 1) as f32;
        let lit = (i as i32 - (clock * 9.0) as i32).rem_euclid(4) == 0;
        let color = if lit { pal::YELLOW } else { alpha(pal::PURPLE, 0.6) };
        if lit {
            art::glow(vec2(x, 62.0), 9.0, alpha(pal::YELLOW, 0.6));
        }
        art::disc(vec2(x, 62.0), 2.4, color);
    }
    let hint = if touch {
        "five mini-games  -  tap a card to play"
    } else {
        "five mini-games  -  click a card or press 1-5"
    };
    text_center(hint, cx, 86.0, 19.0, pal::DIM);
}

/// The largest size up to `size` at which `s` is no wider than `room`.
fn fit(s: &str, size: f32, room: f32) -> f32 {
    let w = text_width(s, size);
    if w > room {
        (size * room / w).floor().max(8.0)
    } else {
        size
    }
}

fn draw_shutter(w: f32, h: f32, shutter: &Shutter) {
    let closing = shutter.age < SHUTTER;
    let cover = if closing {
        ease_out(shutter.age / SHUTTER)
    } else {
        1.0 - ease_out((shutter.age - SHUTTER) / SHUTTER)
    };
    let slats = 8;
    let slat = h / slats as f32;
    for i in 0..slats {
        // Slats close from alternate sides and carry on across to open.
        let from_left = (i % 2 == 0) == closing;
        let width = (w + 8.0) * cover;
        let x = if from_left { 0.0 } else { w - width };
        let y = i as f32 * slat;
        art::vgrad(x, y, width, slat + 1.0, mix(pal::PANEL, shutter.color, 0.14), pal::INK);
        let edge = if from_left { x + width - 4.0 } else { x };
        art::rect(edge, y, 4.0, slat + 1.0, alpha(shutter.color, cover.min(1.0)));
    }
}

/// The speaker button (sound: all, effects only, off), on every screen, and
/// on the menu the glow button. Touch players have no M or G key.
struct Toggles {
    sound: Button,
    glow: Option<Button>,
}

impl Toggles {
    fn place(w: f32, menu: bool) -> Self {
        if menu {
            Toggles {
                sound: Button::new(Rect::new(w - 56.0, 10.0, 44.0, 40.0), "", pal::CYAN),
                glow: Some(Button::new(Rect::new(w - 108.0, 10.0, 44.0, 40.0), "", pal::MAGENTA)),
            }
        } else {
            // Left of the pause button in the HUD bar.
            Toggles {
                sound: Button::new(Rect::new(w - 228.0, 8.0, 44.0, 40.0), "", pal::CYAN),
                glow: None,
            }
        }
    }

    fn contains(&self, p: Vec2) -> bool {
        self.sound.hovered(p) || self.glow.as_ref().is_some_and(|g| g.hovered(p))
    }

    fn draw(&self, pointer: Vec2, down: bool, clock: f32) {
        let b = &self.sound;
        b.draw(pointer, down);
        let hot = b.hovered(pointer);
        let ink = if hot { pal::INK } else { tint(b.color, 0.35) };
        let setting = sound::setting();
        // A speaker: box and cone, then waves, or a cross when silent.
        let c = b.rect.center() + vec2(-5.0, if hot && down { 0.0 } else { -1.5 });
        art::rect(c.x - 9.0, c.y - 4.0, 6.0, 8.0, ink);
        let f = art::Frame::at(c);
        f.quad((-4.0, -4.0), (3.0, -10.0), (3.0, 10.0), (-4.0, 4.0), ink);
        match setting {
            Setting::Silent => {
                art::seg(c + vec2(7.0, -5.0), c + vec2(16.0, 5.0), 2.5, ink);
                art::seg(c + vec2(7.0, 5.0), c + vec2(16.0, -5.0), 2.5, ink);
            }
            _ => {
                f.arc(4.0, 0.0, 6.0, 2.2, -0.9, 0.9, ink);
                if setting == Setting::All {
                    f.arc(4.0, 0.0, 11.5, 2.2, -0.9, 0.9, ink);
                    // A small note: the music is on.
                    let bob = (clock * 3.0).sin() * 1.0;
                    art::disc(c + vec2(17.0, -6.0 + bob), 2.4, ink);
                    art::seg(c + vec2(19.0, -6.0 + bob), c + vec2(19.0, -14.0 + bob), 1.5, ink);
                }
            }
        }
        if let Some(g) = &self.glow {
            g.draw(pointer, down);
            let hot = g.hovered(pointer);
            let on = post::active();
            let ink = if hot { pal::INK } else { tint(g.color, 0.35) };
            let c = g.rect.center() + vec2(0.0, if hot && down { 0.0 } else { -1.5 });
            // A little sun: lit with rays when glow is on, hollow when off.
            if on && !hot {
                art::glow(c, 18.0, alpha(g.color, 0.45));
            }
            art::ring(c, 5.5, 2.2, ink);
            if on {
                art::disc(c, 3.0, ink);
                for i in 0..8 {
                    let d = vec2((i as f32 * TAU / 8.0).cos(), (i as f32 * TAU / 8.0).sin());
                    art::seg(c + d * 8.5, c + d * 12.0, 2.0, ink);
                }
            }
        }
    }
}

impl Hub {
    fn new() -> Self {
        let games = games::all();
        let best: Vec<HighScore> = games.iter().map(|g| HighScore::load(g.id())).collect();
        for (game, best) in games.iter().zip(&best) {
            harness::game(game.id(), game.title(), best.best());
        }
        Self {
            games,
            best,
            screen: Screen::Menu,
            shutter: None,
            touch_seen: false,
            clock: 0.0,
            contacts: Vec::with_capacity(8),
            hud: String::with_capacity(64),
            confetti: Fx::default(),
            hover: None,
        }
    }

    fn start(&mut self, game: usize) {
        self.games[game].reset();
        self.confetti.clear();
        self.screen = Screen::Playing(Session {
            game,
            paused: false,
            outcome: None,
            action_held: false,
        });
    }

    /// Begins the shutter towards a game or back to the menu.
    fn go(&mut self, to: Option<usize>) {
        if self.shutter.is_none() {
            sound::play(if to.is_some() { Sfx::Select } else { Sfx::Back });
            let color = to.map_or(pal::CYAN, |i| self.games[i].accent());
            self.shutter = Some(Shutter {
                age: 0.0,
                to,
                swapped: false,
                color,
            });
        }
    }

    fn read_pointer(&mut self, ui: &View) -> Pointer {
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
        Pointer {
            pos,
            pressed: is_mouse_button_pressed(MouseButton::Left),
            down,
        }
    }

    fn frame(&mut self) {
        let dt = harness::frame_time(get_frame_time().min(1.0 / 30.0));
        self.clock += dt;
        // Glow: draw this frame into the scene target, or straight out.
        post::begin(get_frame_time());
        // Builds the music loop a bar a frame once audio is unlocked.
        sound::update();
        prepare_fonts();
        let (ui, w, h) = View::ui();
        let mut pointer = self.read_pointer(&ui);
        // While the shutter is moving nothing underneath can be clicked.
        let busy = self.shutter.is_some();
        if busy {
            pointer.pressed = false;
            pointer.down = false;
        }
        ui.apply();
        // The speaker button and keys M (sound) and G (glow) work everywhere.
        let toggles = Toggles::place(w, matches!(self.screen, Screen::Menu));
        harness::target("sound", toggles.sound.rect, ui.scale);
        if let Some(glow) = &toggles.glow {
            harness::target("glow", glow.rect, ui.scale);
        }
        let mut pointer_for_screen = pointer;
        if !busy {
            if is_key_pressed(KeyCode::M) || (pointer.pressed && toggles.sound.hovered(pointer.pos)) {
                sound::cycle();
            }
            if is_key_pressed(KeyCode::G) || (pointer.pressed && toggles.glow.as_ref().is_some_and(|g| g.hovered(pointer.pos))) {
                post::toggle();
                sound::play(Sfx::Select);
            }
            // A press on a toggle is not also a press on what is under it.
            if toggles.contains(pointer.pos) {
                pointer_for_screen.pressed = false;
            }
        }
        match self.screen {
            Screen::Menu => self.menu(&ui, w, h, &pointer_for_screen, busy),
            Screen::Playing(_) => self.play(&ui, w, h, &pointer_for_screen, dt, busy),
        }
        toggles.draw(pointer.pos, pointer.down, self.clock);

        if let Some(shutter) = &mut self.shutter {
            shutter.age += dt;
            let swap = (!shutter.swapped && shutter.age >= SHUTTER).then_some(shutter.to);
            shutter.swapped |= swap.is_some();
            draw_shutter(w, h, shutter);
            let done = shutter.age >= SHUTTER * 2.0;
            if let Some(to) = swap {
                match to {
                    Some(game) => self.start(game),
                    None => self.screen = Screen::Menu,
                }
            }
            if done {
                self.shutter = None;
            }
        }
        post::end();

        // Test hook: what is on screen now, for tools/harness.
        let moving = self.shutter.is_some();
        match &self.screen {
            Screen::Menu => harness::state(None, 0, 0, false, moving, post::active()),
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
                harness::state(Some(session.game), game.score(), status, session.paused, moving, post::active());
            }
        }
    }

    fn menu(&mut self, ui: &View, w: f32, h: f32, pointer: &Pointer, busy: bool) {
        draw_hall(w, h, self.clock);
        draw_marquee(w, self.clock, self.touch_seen);

        let mut chosen = None;
        let number_keys = [KeyCode::Key1, KeyCode::Key2, KeyCode::Key3, KeyCode::Key4, KeyCode::Key5];
        let count = self.games.len();
        for i in 0..count {
            let slot = card_rect(i, count, w, h);
            let game = &self.games[i];
            let accent = game.accent();
            let hot = slot.contains(pointer.pos) && !busy;
            harness::target(game.id(), slot, ui.scale);
            // A hovered cabinet rises a little; all of them breathe.
            let lift = if hot { 4.0 } else { (self.clock * 1.4 + i as f32 * 1.1).sin() * 1.2 };
            let rect = Rect::new(slot.x, slot.y - lift, slot.w, slot.h);

            art::rrect(Rect::new(rect.x + 3.0, slot.y + 7.0, rect.w - 2.0, rect.h), 16.0, alpha(pal::INK, 0.55));
            if hot {
                art::glow(rect.center(), rect.w * 0.75, alpha(accent, 0.3));
            }
            art::rrect(rect, 16.0, if hot { tint(accent, 0.5) } else { shade(accent, 0.75) });
            let body = Rect::new(rect.x + 2.5, rect.y + 2.5, rect.w - 5.0, rect.h - 5.0);
            art::rrect_v(body, 13.5, mix(pal::PANEL, accent, 0.16), mix(pal::INK, accent, 0.05));

            // Screen on the left of a wide card, on top of a tall one.
            let wide = rect.w / rect.h > 1.9;
            let screen = if wide {
                Some(Rect::new(rect.x + 14.0, rect.y + 14.0, (rect.h * 1.5).min(rect.w * 0.46), rect.h - 28.0))
            } else {
                tall_screen(rect.h).map(|h| Rect::new(rect.x + 14.0, rect.y + 14.0, rect.w - 28.0, h))
            };
            if let Some(screen) = screen {
                art::rrect(Rect::new(screen.x - 5.0, screen.y - 5.0, screen.w + 10.0, screen.h + 10.0), 9.0, pal::INK);
                art::rrect(Rect::new(screen.x - 3.0, screen.y - 3.0, screen.w + 6.0, screen.h + 6.0), 7.0, shade(accent, 0.45));
                let units = game.preview_height();
                let view = View {
                    scale: ui.scale * screen.h / units,
                    offset: ui.offset + vec2(screen.x, screen.y) * ui.scale,
                };
                clip(Some(screen));
                view.apply();
                game.preview(self.clock + i as f32 * 1.7, units * screen.w / screen.h);
                ui.apply();
                // Glass: a soft sheen and shaded edges.
                art::WORLD.quad_grad(
                    (screen.x, screen.y),
                    (screen.x + screen.w * 0.55, screen.y),
                    (screen.x + screen.w * 0.3, screen.bottom()),
                    (screen.x, screen.bottom()),
                    [alpha(pal::WHITE, 0.1), alpha(pal::WHITE, 0.02), alpha(pal::WHITE, 0.0), alpha(pal::WHITE, 0.05)],
                );
                art::vgrad(screen.x, screen.y, screen.w, 10.0, alpha(pal::INK, 0.45), alpha(pal::INK, 0.0));
                art::vgrad(screen.x, screen.bottom() - 10.0, screen.w, 10.0, alpha(pal::INK, 0.0), alpha(pal::INK, 0.45));
                clip(None);
            }

            // Text block and PLAY button.
            let lines = if self.touch_seen { game.touch_hint() } else { game.controls_hint() };
            let (x, top, room) = match screen {
                Some(screen) if wide => (screen.right() + 16.0, rect.y + 8.0, rect.right() - screen.right() - 30.0),
                Some(screen) => (rect.x + 16.0, screen.bottom() + 4.0, rect.w - 32.0),
                // No screen: the text starts at the top of the card.
                None => (rect.x + 16.0, rect.y + 8.0, rect.w - 32.0),
            };
            let title_size = fit(game.title(), 30.0, room - 34.0);
            text_shadow(game.title(), x, top + 32.0, title_size, accent);
            let badge = vec2(x + room - 12.0, top + 22.0);
            art::disc(badge, 13.0, shade(accent, 0.35));
            art::ring(badge, 13.0, 2.0, accent);
            label(format_args!("{}", i + 1), |s| text_center(s, badge.x, badge.y + 6.5, 20.0, pal::WHITE));
            let hint_size = fit(lines[0], 16.0, room).min(fit(lines[1], 16.0, room));
            text(lines[0], x, top + 54.0, hint_size, pal::WHITE);
            text(lines[1], x, top + 72.0, hint_size, pal::DIM);

            let best = self.best[i].best();
            let play = if wide {
                let by = top + 100.0;
                art::sparkle(vec2(x + 8.0, by - 7.0), 8.0, self.clock + i as f32, pal::YELLOW);
                label(format_args!("BEST {best}"), |s| text(s, x + 22.0, by, 20.0, pal::YELLOW));
                Rect::new(x, rect.bottom() - 54.0, room, 40.0)
            } else {
                let by = rect.bottom() - 22.0;
                art::sparkle(vec2(x + 8.0, by - 7.0), 8.0, self.clock + i as f32, pal::YELLOW);
                let best_w = label(format_args!("BEST {best}"), |s| {
                    text(s, x + 22.0, by, 20.0, pal::YELLOW);
                    text_width(s, 20.0)
                });
                // On a narrow card the button gives way to a long score.
                let play_w = (room - 22.0 - best_w - 14.0).clamp(72.0, 118.0);
                Rect::new(rect.right() - 16.0 - play_w, rect.bottom() - 46.0, play_w, 36.0)
            };
            // The whole card starts the game, so the button lights with it.
            let play = Button::new(play, "PLAY", accent);
            play.draw(if hot { play.rect.center() } else { pointer.pos }, pointer.down);

            if (pointer.pressed && hot) || (!busy && number_keys.get(i).is_some_and(|&k| is_key_pressed(k))) {
                chosen = Some(i);
            }
        }
        // A tick when the pointer moves onto another card (not on touch
        // screens, where the press itself is the only move).
        let hover = (0..count).find(|&i| card_rect(i, count, w, h).contains(pointer.pos)).filter(|_| !busy);
        if hover.is_some() && hover != self.hover && !self.touch_seen {
            sound::play(Sfx::Move);
        }
        self.hover = hover;
        if let Some(i) = chosen {
            self.go(Some(i));
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn play(&mut self, ui: &View, w: f32, h: f32, pointer: &Pointer, dt: f32, busy: bool) {
        let Screen::Playing(session) = &mut self.screen else {
            return;
        };
        let index = session.game;
        let game = &mut self.games[index];
        let best = &mut self.best[index];
        let accent = game.accent();
        let portrait = h > w;

        // Layout: HUD bar on top, optional touch pad, the field in what is left.
        let mut area = Rect::new(GAP, HUD_HEIGHT + GAP, w - GAP * 2.0, h - HUD_HEIGHT - GAP * 2.0);
        let pad = if self.touch_seen && game.touch_controls() == TouchControls::Pad {
            let (pad, rest) = Pad::place(w, h, portrait, area);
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

        let menu_button = Button::new(Rect::new(8.0, 8.0, 100.0, 40.0), "< MENU", pal::WHITE);
        let restart_button = Button::new(Rect::new(w - 124.0, 8.0, 116.0, 40.0), "RESTART", accent);
        let pause_button = Button::new(Rect::new(w - 176.0, 8.0, 44.0, 40.0), "II", accent);
        let on_hud = pointer.pos.y < HUD_HEIGHT;
        for (name, rect) in [
            ("field", field),
            ("menu", menu_button.rect),
            ("restart", restart_button.rect),
            ("pause", pause_button.rect),
        ] {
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
        let on_pad = pad.as_ref().is_some_and(|p| p.contains(pointer.pos));
        let on_field = !on_hud && !on_pad;
        let input = Input {
            dx,
            dy,
            action_pressed,
            action_down,
            pointer: field_view.to_world(ui.offset + pointer.pos * ui.scale),
            pointer_pressed: pointer.pressed && on_field,
            pointer_down: pointer.down && on_field,
        };

        // Either the game runs, or an overlay is up and takes the input.
        let mut restart = false;
        let mut leave = false;
        let panel_w = 380.0f32.min(w - 32.0);
        let shown = session.outcome.as_ref().map_or(0.0, |o| panel_shown(o.status, o.age));
        let panel_up = session.paused || shown > 0.0;
        let drop = if session.paused { 0.0 } else { (1.0 - ease_back(shown / 0.4)) * 120.0 };
        let panel = Rect::new((w - panel_w) / 2.0, h / 2.0 - 140.0 - drop, panel_w, 280.0);
        let half = (panel.w - 48.0 - GAP) / 2.0;
        let primary_label = if session.paused { "RESUME" } else { "PLAY AGAIN" };
        let primary = Button::new(Rect::new(panel.x + 24.0, panel.bottom() - 68.0, half, 46.0), primary_label, accent);
        let secondary = Button::new(
            Rect::new(panel.x + 24.0 + half + GAP, panel.bottom() - 68.0, half, 46.0),
            "MENU",
            pal::WHITE,
        );
        if session.paused || session.outcome.is_some() {
            // The panel only answers once it has landed.
            if panel_listens(session.paused, shown) {
                let confirm = !busy && (is_key_pressed(KeyCode::Space) || is_key_pressed(KeyCode::Enter));
                if (pointer.pressed && primary.hovered(pointer.pos)) || confirm {
                    sound::play(Sfx::Select);
                    if session.paused {
                        session.paused = false;
                    } else {
                        restart = true;
                    }
                }
                leave |= pointer.pressed && secondary.hovered(pointer.pos);
            }
            if let (Some(outcome), false) = (&mut session.outcome, session.paused) {
                // A finished game keeps animating under its panel.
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
                session.outcome = Some(Outcome {
                    status,
                    new_best: best.submit(game.score()),
                    age: 0.0,
                });
            }
        }

        // HUD buttons and shortcuts work in every state.
        let pressed = |k| !busy && is_key_pressed(k);
        leave |= pressed(KeyCode::Escape) || (pointer.pressed && menu_button.hovered(pointer.pos));
        restart |= pressed(KeyCode::R) || (pointer.pressed && restart_button.hovered(pointer.pos));
        let toggle_pause = pressed(KeyCode::P) || (pointer.pressed && pause_button.hovered(pointer.pos));
        if toggle_pause && session.outcome.is_none() {
            session.paused = !session.paused;
            sound::play(if session.paused { Sfx::Back } else { Sfx::Select });
        }

        // Cabinet: a dim surround lit by the game's colour, and a bezel.
        art::vgrad(0.0, 0.0, w, h, mix(ROOM_TOP, accent, 0.05), mix(ROOM_LOW, accent, 0.03));
        art::glow(field.center(), field.w.max(field.h) * 0.9, alpha(accent, 0.12));
        let stripes = (h / 28.0) as i32 + 1;
        for i in 0..stripes {
            art::rect(0.0, HUD_HEIGHT + i as f32 * 28.0, w, 1.0, alpha(pal::WHITE, 0.025));
        }
        let bezel = Rect::new(field.x - 8.0, field.y - 8.0, field.w + 16.0, field.h + 16.0);
        art::rrect(Rect::new(bezel.x + 2.0, bezel.y + 5.0, bezel.w, bezel.h), 10.0, alpha(pal::INK, 0.6));
        art::rrect_v(bezel, 10.0, mix(pal::STONE, accent, 0.25), shade(pal::STONE, 0.35));
        art::rrect(Rect::new(field.x - 4.0, field.y - 4.0, field.w + 8.0, field.h + 8.0), 6.0, pal::INK);
        art::rect(field.x - 2.0, field.y - 2.0, field.w + 4.0, field.h + 4.0, shade(accent, 0.6));

        // The field itself, clipped to its glass and shaken by the game.
        let shake = if session.paused { Vec2::ZERO } else { game.shake() };
        let shaken = View {
            scale: field_view.scale,
            offset: field_view.offset + shake * field_view.scale,
        };
        clip(Some(field));
        shaken.apply();
        game.draw();
        ui.apply();
        art::vgrad(field.x, field.y, field.w, 14.0, alpha(pal::INK, 0.35), alpha(pal::INK, 0.0));
        art::vgrad(field.x, field.bottom() - 14.0, field.w, 14.0, alpha(pal::INK, 0.0), alpha(pal::INK, 0.35));
        art::hgrad(field.x, field.y, 14.0, field.h, alpha(pal::INK, 0.35), alpha(pal::INK, 0.0));
        art::hgrad(field.right() - 14.0, field.y, 14.0, field.h, alpha(pal::INK, 0.0), alpha(pal::INK, 0.35));
        clip(None);

        // HUD bar: title, score window, status line, best, buttons.
        art::vgrad(0.0, 0.0, w, HUD_HEIGHT, mix(pal::PANEL, accent, 0.12), pal::INK);
        art::rect(0.0, HUD_HEIGHT - 3.0, w, 3.0, shade(accent, 0.55));
        art::rect(0.0, HUD_HEIGHT - 2.0, w, 1.0, tint(accent, 0.3));
        art::vgrad(0.0, HUD_HEIGHT, w, 10.0, alpha(accent, 0.22), alpha(accent, 0.0));
        menu_button.draw(pointer.pos, pointer.down);
        restart_button.draw(pointer.pos, pointer.down);
        pause_button.draw(pointer.pos, pointer.down);
        text_shadow(game.title(), 120.0, 25.0, 24.0, accent);
        let title_w = text_width(game.title(), 24.0);
        let score = game.score();
        label(format_args!("{score:05}"), |s| {
            let score_w = text_width(s, 24.0);
            let window = Rect::new(128.0 + title_w, 5.0, score_w + 16.0, 26.0);
            art::rrect(window, 5.0, pal::INK);
            art::rrect(Rect::new(window.x + 1.5, window.y + 1.5, window.w - 3.0, window.h - 3.0), 4.0, hex(0x15122b));
            text(s, window.x + 8.0, 25.0, 24.0, tint(accent, 0.45));
        });
        self.hud.clear();
        game.hud_line(&mut self.hud);
        text(&self.hud, 120.0, 47.0, 17.0, pal::DIM);
        if w > 900.0 {
            let top = best.best().max(score);
            art::sparkle(vec2(w - 348.0, 27.0), 8.0, self.clock, pal::YELLOW);
            label(format_args!("BEST {top}"), |s| text(s, w - 336.0, 34.0, 22.0, pal::YELLOW));
        }

        if let Some(pad) = &pad {
            let label = game.action_label();
            pad.draw(pad_state.0, pad_state.1, label, accent);
        }

        if panel_up {
            let won = session.outcome.as_ref().is_some_and(|o| o.status == Status::Won);
            let lost = session.outcome.is_some() && !won;
            let rise = if session.paused { 1.0 } else { (shown / 0.3).min(1.0) };
            art::rect(0.0, HUD_HEIGHT, w, h - HUD_HEIGHT, alpha(pal::INK, 0.68 * rise));
            let cx = panel.x + panel.w / 2.0;
            if won {
                // Turning rays and falling confetti behind the panel.
                let hub = vec2(cx, h / 2.0);
                clip(Some(Rect::new(0.0, HUD_HEIGHT, w, h - HUD_HEIGHT)));
                for i in 0..12 {
                    let a = self.clock * 0.5 + i as f32 * TAU / 12.0;
                    let f = art::Frame::new(hub, a, w.max(h));
                    f.tri((0.0, 0.0), (1.0, -0.09), (1.0, 0.09), alpha(pal::YELLOW, 0.045 * rise));
                }
                clip(None);
                if (self.clock * 30.0) as u32 % 2 == 0 {
                    let color = [pal::YELLOW, pal::CYAN, pal::MAGENTA, pal::GREEN][rnd_index(4)];
                    self.confetti.shards(vec2(rnd(0.0, w), HUD_HEIGHT), color, 1, 120.0);
                }
            }
            if lost {
                let throb = 0.16 + 0.08 * (self.clock * 3.0).sin();
                art::hgrad(0.0, HUD_HEIGHT, w * 0.2, h, alpha(pal::RED, throb), alpha(pal::RED, 0.0));
                art::hgrad(w * 0.8, HUD_HEIGHT, w * 0.2, h, alpha(pal::RED, 0.0), alpha(pal::RED, throb));
            }
            self.confetti.update(dt);
            self.confetti.draw();

            let tone = if won {
                pal::GREEN
            } else if lost {
                pal::RED
            } else {
                accent
            };
            art::rrect(Rect::new(panel.x + 3.0, panel.y + 8.0, panel.w, panel.h), 18.0, alpha(pal::INK, 0.7));
            art::rrect(panel, 18.0, tone);
            art::rrect_v(
                Rect::new(panel.x + 3.0, panel.y + 3.0, panel.w - 6.0, panel.h - 6.0),
                15.0,
                mix(pal::PANEL, tone, 0.18),
                pal::INK,
            );
            let headline = match &session.outcome {
                None => "PAUSED",
                Some(o) if o.status == Status::Won => "YOU WIN!",
                Some(_) => "GAME OVER",
            };
            let color = if session.paused { pal::WHITE } else { tone };
            // Letters hop in a wave on a win and shiver on a loss.
            // Each letter at its own width, so the word keeps its natural
            // spacing in a proportional font.
            let mut x = cx - text_width(headline, 52.0) / 2.0;
            for i in 0..headline.len() {
                let letter_w = text_width(&headline[i..i + 1], 52.0);
                let wave = if won {
                    -((self.clock * 5.0 - i as f32 * 0.6).sin().max(0.0)) * 9.0
                } else if lost {
                    (self.clock * 31.0 + i as f32 * 1.9).sin() * (1.5 * (1.0 - shown / 1.2).max(0.0) * 4.0).min(3.0)
                } else {
                    0.0
                };
                text_pop(&headline[i..i + 1], x + letter_w / 2.0, panel.y + 62.0 + wave, 52.0, color);
                x += letter_w;
            }
            // The score counts up as the panel lands.
            let counted = if session.paused { score } else { (score as f32 * ease_out(shown / 0.9)) as u32 };
            label(format_args!("SCORE {counted}"), |s| text_center(s, cx, panel.y + 112.0, 32.0, pal::WHITE));
            if session.outcome.as_ref().is_some_and(|o| o.new_best) {
                let beat = 1.0 + 0.1 * (self.clock * 7.0).sin();
                text_scaled("NEW BEST!", cx, panel.y + 148.0, 24.0 * beat, 24.0, pal::YELLOW);
                for s in [-1.0, 1.0] {
                    art::sparkle(vec2(cx + s * 86.0, panel.y + 140.0), 9.0 * beat, self.clock * 2.0, pal::YELLOW);
                }
            } else {
                let top = best.best().max(score);
                label(format_args!("BEST {top}"), |s| text_center(s, cx, panel.y + 148.0, 24.0, pal::YELLOW));
            }
            let keys = if session.paused { "P or SPACE: resume" } else { "SPACE: play again" };
            if !self.touch_seen {
                text_center(keys, cx, panel.y + 182.0, 17.0, pal::DIM);
            }
            primary.draw(pointer.pos, pointer.down);
            secondary.draw(pointer.pos, pointer.down);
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

#[cfg(test)]
mod tests {
    use super::*;

    /// The hub's virtual size for a window of `sw` x `sh` pixels, as `View::ui` computes it.
    fn ui_size(sw: f32, sh: f32) -> (f32, f32) {
        let scale = sw.min(sh) / UI_SHORT_SIDE;
        (sw / scale, sh / scale)
    }

    fn cards(sw: f32, sh: f32) -> (Vec<Rect>, f32, f32) {
        let (w, h) = ui_size(sw, sh);
        ((0..5).map(|i| card_rect(i, 5, w, h)).collect(), w, h)
    }

    fn columns(cards: &[Rect]) -> usize {
        cards.iter().filter(|c| (c.y - cards[0].y).abs() < 0.5).count()
    }

    #[test]
    fn menu_cards_never_overlap_and_stay_on_screen_at_any_shape() {
        // From 2.5:1 landscape through square to 1:2.5 portrait.
        let mut shapes: Vec<(f32, f32)> = (0..=96).map(|i| (640.0 + i as f32 * 10.0, 640.0)).collect();
        shapes.extend((0..=96).map(|i| (640.0, 640.0 + i as f32 * 10.0)));
        shapes.extend([(390.0, 844.0), (844.0, 390.0), (768.0, 1024.0), (1024.0, 768.0), (1280.0, 720.0)]);
        for (sw, sh) in shapes {
            let (cards, w, h) = cards(sw, sh);
            for (i, a) in cards.iter().enumerate() {
                assert!(a.x >= 0.0 && a.right() <= w + 0.01, "{sw}x{sh}: card {i} leaves the sides");
                assert!(a.y >= MENU_HEADER - 0.01 && a.bottom() <= h + 0.01, "{sw}x{sh}: card {i} leaves the top or bottom");
                assert!(a.w >= 250.0 && a.h >= 150.0, "{sw}x{sh}: card {i} is {}x{}", a.w, a.h);
                for (j, b) in cards.iter().enumerate().skip(i + 1) {
                    assert!(a.intersect(*b).is_none(), "{sw}x{sh}: cards {i} and {j} overlap");
                }
            }
        }
    }

    #[test]
    fn menu_uses_one_column_on_phones_and_two_on_an_upright_tablet() {
        assert_eq!(columns(&cards(390.0, 844.0).0), 1, "phone portrait");
        // Five full-width rows would be under MIN_ROW_CARD tall here.
        assert_eq!(columns(&cards(768.0, 1024.0).0), 2, "tablet portrait");
        assert_eq!(columns(&cards(700.0, 760.0).0), 2, "near-square portrait");
        assert_eq!(columns(&cards(844.0, 390.0).0), 3, "phone landscape");
        assert_eq!(columns(&cards(1280.0, 720.0).0), 3, "desktop");
    }

    #[test]
    fn tall_cards_keep_the_hints_clear_of_the_play_button() {
        // Offsets from the card's bottom edge, as `Hub::menu` lays them out:
        // the text block starts 4 under the screen, the second hint line has
        // its baseline 72 below that, and PLAY starts 46 above the bottom.
        for card_h in [203.0, 240.0, 260.0, 300.0] {
            let screen_h = tall_screen(card_h).expect("tall enough for a screen");
            assert!(screen_h >= MIN_SCREEN);
            let hint_baseline = 14.0 + screen_h + 4.0 + 72.0;
            let play_top = card_h - 46.0;
            assert!(hint_baseline + 6.0 <= play_top, "{card_h}: hint at {hint_baseline}, PLAY at {play_top}");
        }
        // The 2x3 grid of a square window has cards too short for a screen.
        let (cards, _, _) = cards(720.0, 720.0);
        assert_eq!(tall_screen(cards[0].h), None);
        // Without a screen the same block starts 8 from the top.
        assert!(8.0 + 72.0 + 6.0 <= cards[0].h - 46.0);
    }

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
}

#[macroquad::main(conf)]
async fn main() {
    // Test hooks: `?seed=` fixes the random sequence, `?game=` skips the menu.
    let seed = harness::param("seed").map_or(macroquad::miniquad::date::now() as u64, u64::from);
    macroquad::rand::srand(seed);
    load_font();
    // `?glow=0` or `?glow=1` pins glow off or on for tests; otherwise it
    // follows the player's G key and the frame rate.
    post::init(harness::param("glow").map(|g| g != 0));
    sound::init();
    let mut hub = Hub::new();
    if let Some(game) = harness::param("game").filter(|&g| (g as usize) < hub.games.len()) {
        hub.start(game as usize);
    }
    loop {
        hub.frame();
        next_frame().await;
    }
}
