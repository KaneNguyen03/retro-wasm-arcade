//! Neon Arcade hub: a menu of five games, and for the running game the HUD,
//! pause and game-over overlays, input merging (keyboard, mouse, touch) and
//! high-score bookkeeping. Switching games never reloads the page: every game
//! lives in memory and is simply reset when it is entered.

mod common;
mod games;

use common::*;
use games::{ArcadeGame, Input, Status, TouchControls};
use macroquad::prelude::*;

const HUD_HEIGHT: f32 = 56.0;
const MENU_HEADER: f32 = 96.0;
const GAP: f32 = 12.0;

fn conf() -> Conf {
    Conf {
        window_title: "Neon Arcade".to_owned(),
        window_width: 1100,
        window_height: 700,
        high_dpi: true,
        ..Default::default()
    }
}

/// How a finished run ended, kept for the game-over overlay.
struct Outcome {
    status: Status,
    new_best: bool,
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

/// Pointer and touch state for one frame, in hub coordinates.
struct Pointer {
    pos: Vec2,
    pressed: bool,
    down: bool,
    /// Every active contact: all touches, plus the mouse while it is held.
    contacts: Vec<Vec2>,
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
        let (c, r) = (self.stick, self.stick_radius);
        draw_circle(c.x, c.y, r, alpha(pal::PANEL, 0.8));
        draw_circle_lines(c.x, c.y, r, 2.5, alpha(accent, 0.7));
        for (d, degrees) in [((1, 0), 0.0), ((0, 1), 90.0), ((-1, 0), 180.0), ((0, -1), 270.0)] {
            let at = c + vec2(d.0 as f32, d.1 as f32) * r * 0.6;
            let color = if d == dir { pal::WHITE } else { alpha(accent, 0.75) };
            draw_poly(at.x, at.y, 3, r * 0.26, degrees, color);
        }
        let (c, r) = (self.action, self.action_radius);
        draw_circle(c.x, c.y, r, alpha(accent, if action { 0.55 } else { 0.18 }));
        draw_circle_lines(c.x, c.y, r, 3.0, accent);
        text_center(label, c.x, c.y + 9.0, 30.0, pal::WHITE);
    }
}

struct Hub {
    games: Vec<Box<dyn ArcadeGame>>,
    best: Vec<HighScore>,
    screen: Screen,
    touch_seen: bool,
    clock: f32,
}

/// Card rectangles for the menu: one column in portrait, otherwise two or
/// three columns with the last row centred.
fn card_rects(count: usize, w: f32, h: f32) -> Vec<Rect> {
    let cols = if h > w {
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
    (0..count)
        .map(|i| {
            let (row, col) = (i / cols, i % cols);
            let in_row = if row == rows - 1 { count - row * cols } else { cols };
            let row_w = in_row as f32 * (card_w + GAP) - GAP;
            Rect::new(
                (w - row_w) / 2.0 + col as f32 * (card_w + GAP),
                top + row as f32 * (card_h + GAP),
                card_w,
                card_h,
            )
        })
        .collect()
}

fn draw_backdrop(w: f32, h: f32, clock: f32) {
    clear_background(pal::BG);
    let step = 40.0;
    let drift = (clock * 12.0) % step;
    let mut x = -step + drift;
    while x < w {
        draw_line(x, 0.0, x, h, 1.0, alpha(pal::GRID, 0.35));
        x += step;
    }
    let mut y = -step + drift;
    while y < h {
        draw_line(0.0, y, w, y, 1.0, alpha(pal::GRID, 0.35));
        y += step;
    }
}

impl Hub {
    fn new() -> Self {
        let games = games::all();
        let best = games.iter().map(|g| HighScore::load(g.id())).collect();
        Self {
            games,
            best,
            screen: Screen::Menu,
            touch_seen: false,
            clock: 0.0,
        }
    }

    fn start(&mut self, game: usize) {
        self.games[game].reset();
        self.screen = Screen::Playing(Session {
            game,
            paused: false,
            outcome: None,
            action_held: false,
        });
    }

    fn read_pointer(&mut self, ui: &View) -> Pointer {
        let dpi = screen_dpi_scale();
        let mut contacts: Vec<Vec2> = touches()
            .iter()
            .filter(|t| !matches!(t.phase, TouchPhase::Ended | TouchPhase::Cancelled))
            .map(|t| ui.to_world(t.position / dpi))
            .collect();
        if !touches().is_empty() {
            self.touch_seen = true;
        }
        let pos = ui.to_world(mouse_position().into());
        let down = is_mouse_button_down(MouseButton::Left);
        if down {
            contacts.push(pos);
        }
        Pointer {
            pos,
            pressed: is_mouse_button_pressed(MouseButton::Left),
            down,
            contacts,
        }
    }

    fn frame(&mut self) {
        let dt = get_frame_time().min(1.0 / 30.0);
        self.clock += dt;
        prepare_fonts();
        let (ui, w, h) = View::ui();
        let pointer = self.read_pointer(&ui);
        ui.apply();
        match self.screen {
            Screen::Menu => self.menu(w, h, &pointer),
            Screen::Playing(_) => self.play(&ui, w, h, &pointer, dt),
        }
    }

    fn menu(&mut self, w: f32, h: f32, pointer: &Pointer) {
        draw_backdrop(w, h, self.clock);
        text_center("NEON ARCADE", w / 2.0, 52.0, 54.0, pal::CYAN);
        let hint = if self.touch_seen {
            "five mini-games  -  tap a card to play"
        } else {
            "five mini-games  -  click a card or press 1-5"
        };
        text_center(hint, w / 2.0, 80.0, 20.0, pal::DIM);

        let mut chosen = None;
        let number_keys = [KeyCode::Key1, KeyCode::Key2, KeyCode::Key3, KeyCode::Key4, KeyCode::Key5];
        for (i, rect) in card_rects(self.games.len(), w, h).into_iter().enumerate() {
            let game = &self.games[i];
            let accent = game.accent();
            let hot = rect.contains(pointer.pos);
            neon_rect(rect, alpha(pal::PANEL, 0.94), if hot { pal::WHITE } else { accent }, 1.5);
            draw_rectangle(rect.x, rect.y, rect.w, 6.0, accent);

            let x = rect.x + 16.0;
            text(game.title(), x, rect.y + 44.0, 32.0, accent);
            text_right(&format!("{}", i + 1), rect.right() - 14.0, rect.y + 42.0, 28.0, alpha(accent, 0.45));
            let lines = if self.touch_seen { game.touch_hint() } else { game.controls_hint() };
            text(lines[0], x, rect.y + 70.0, 17.0, pal::WHITE);
            text(lines[1], x, rect.y + 90.0, 17.0, pal::DIM);
            text(&format!("BEST {}", self.best[i].best()), x, rect.y + 116.0, 20.0, pal::YELLOW);

            let play = Button::new(
                Rect::new(rect.x + 16.0, rect.bottom() - 46.0, rect.w - 32.0, 34.0),
                "PLAY",
                accent,
            );
            play.draw(pointer.pos);

            if (pointer.pressed && hot) || number_keys.get(i).is_some_and(|&k| is_key_pressed(k)) {
                chosen = Some(i);
            }
        }
        if let Some(i) = chosen {
            self.start(i);
        }
    }

    fn play(&mut self, ui: &View, w: f32, h: f32, pointer: &Pointer, dt: f32) {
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
        let field_view = ui.fit(area, game.layout(portrait));

        let menu_button = Button::new(Rect::new(8.0, 8.0, 100.0, 40.0), "< MENU", pal::WHITE);
        let restart_button = Button::new(Rect::new(w - 124.0, 8.0, 116.0, 40.0), "RESTART", accent);
        let pause_button = Button::new(Rect::new(w - 176.0, 8.0, 44.0, 40.0), "II", accent);
        let on_hud = pointer.pos.y < HUD_HEIGHT;

        // Merge keyboard, mouse and touch into one Input for the game.
        let key = |keys: &[KeyCode]| keys.iter().any(|&k| is_key_down(k));
        let mut dx = key(&[KeyCode::Right, KeyCode::D]) as i32 - key(&[KeyCode::Left, KeyCode::A]) as i32;
        let mut dy = key(&[KeyCode::Down, KeyCode::S]) as i32 - key(&[KeyCode::Up, KeyCode::W]) as i32;
        let mut action_down = is_key_down(KeyCode::Space);
        let mut action_pressed = is_key_pressed(KeyCode::Space);
        let mut pad_state = ((0, 0), false);
        if let Some(pad) = &pad {
            pad_state = pad.read(&pointer.contacts);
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
        let blocked = session.paused || session.outcome.is_some();
        let panel = Rect::new((w - 380.0f32.min(w - 32.0)) / 2.0, h / 2.0 - 140.0, 380.0f32.min(w - 32.0), 280.0);
        let half = (panel.w - 48.0 - GAP) / 2.0;
        let primary_label = if session.paused { "RESUME" } else { "PLAY AGAIN" };
        let primary = Button::new(Rect::new(panel.x + 24.0, panel.bottom() - 68.0, half, 46.0), primary_label, accent);
        let secondary = Button::new(
            Rect::new(panel.x + 24.0 + half + GAP, panel.bottom() - 68.0, half, 46.0),
            "MENU",
            pal::WHITE,
        );
        if blocked {
            let confirm = is_key_pressed(KeyCode::Space) || is_key_pressed(KeyCode::Enter);
            if (pointer.pressed && primary.hovered(pointer.pos)) || confirm {
                if session.paused {
                    session.paused = false;
                } else {
                    restart = true;
                }
            }
            leave |= pointer.pressed && secondary.hovered(pointer.pos);
        } else {
            game.update(dt, &input);
            let status = game.status();
            if status != Status::Running {
                session.outcome = Some(Outcome {
                    status,
                    new_best: best.submit(game.score()),
                });
            }
        }

        // HUD buttons and shortcuts work in every state.
        leave |= is_key_pressed(KeyCode::Escape) || (pointer.pressed && menu_button.hovered(pointer.pos));
        restart |= is_key_pressed(KeyCode::R) || (pointer.pressed && restart_button.hovered(pointer.pos));
        let toggle_pause = is_key_pressed(KeyCode::P) || (pointer.pressed && pause_button.hovered(pointer.pos));
        if toggle_pause && session.outcome.is_none() {
            session.paused = !session.paused;
        }

        // Draw: field, HUD, pad, overlay.
        clear_background(pal::BG);
        field_view.apply();
        game.draw();
        ui.apply();

        draw_rectangle(0.0, 0.0, w, HUD_HEIGHT, pal::PANEL);
        draw_line(0.0, HUD_HEIGHT, w, HUD_HEIGHT, 2.0, accent);
        menu_button.draw(pointer.pos);
        restart_button.draw(pointer.pos);
        pause_button.draw(pointer.pos);
        text(game.title(), 120.0, 25.0, 24.0, accent);
        let title_w = text_width(game.title(), 24.0);
        text(&format!("SCORE {}", game.score()), 134.0 + title_w, 25.0, 24.0, pal::WHITE);
        text(&game.hud_line(), 120.0, 46.0, 17.0, pal::DIM);
        if w > 900.0 {
            text_right(&format!("BEST {}", best.best().max(game.score())), w - 190.0, 34.0, 22.0, pal::YELLOW);
        }

        if let Some(pad) = &pad {
            let label = if game.id() == "bomb_maze" { "BOMB" } else { "FIRE" };
            pad.draw(pad_state.0, pad_state.1, label, accent);
        }

        if session.paused || session.outcome.is_some() {
            draw_rectangle(0.0, HUD_HEIGHT, w, h - HUD_HEIGHT, alpha(pal::BG, 0.72));
            neon_rect(panel, pal::PANEL, accent, 2.0);
            let cx = panel.x + panel.w / 2.0;
            let (headline, color) = match &session.outcome {
                None => ("PAUSED", pal::WHITE),
                Some(o) if o.status == Status::Won => ("YOU WIN!", pal::GREEN),
                Some(_) => ("GAME OVER", pal::RED),
            };
            text_center(headline, cx, panel.y + 62.0, 52.0, color);
            text_center(&format!("SCORE {}", game.score()), cx, panel.y + 112.0, 32.0, pal::WHITE);
            let record = if session.outcome.as_ref().is_some_and(|o| o.new_best) {
                "NEW BEST!".to_owned()
            } else {
                format!("BEST {}", best.best().max(game.score()))
            };
            text_center(&record, cx, panel.y + 148.0, 24.0, pal::YELLOW);
            let keys = if session.paused { "P or SPACE: resume" } else { "SPACE: play again" };
            if !self.touch_seen {
                text_center(keys, cx, panel.y + 182.0, 17.0, pal::DIM);
            }
            primary.draw(pointer.pos);
            secondary.draw(pointer.pos);
        }

        // Leaving or restarting mid-run still banks the score reached so far.
        if restart || leave {
            best.submit(game.score());
        }
        if leave {
            self.screen = Screen::Menu;
        } else if restart {
            self.start(index);
        }
    }
}

#[macroquad::main(conf)]
async fn main() {
    macroquad::rand::srand(macroquad::miniquad::date::now() as u64);
    let mut hub = Hub::new();
    loop {
        hub.frame();
        next_frame().await;
    }
}
