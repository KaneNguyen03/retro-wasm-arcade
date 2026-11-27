//! Shared pieces used by the hub and every game: palette, the
//! virtual-resolution view, crisp scaled text, buttons, particles, random
//! helpers and persisted high scores.

use macroquad::prelude::*;
use std::cell::{Cell, RefCell};

/// Retro neon palette. Every colour drawn by the arcade comes from here.
pub mod pal {
    use macroquad::prelude::Color;

    pub const BG: Color = Color::new(0.027, 0.024, 0.059, 1.0);
    pub const PANEL: Color = Color::new(0.071, 0.063, 0.141, 1.0);
    pub const GRID: Color = Color::new(0.137, 0.122, 0.259, 1.0);
    pub const DIM: Color = Color::new(0.45, 0.45, 0.62, 1.0);
    pub const WHITE: Color = Color::new(0.93, 0.95, 1.0, 1.0);
    pub const CYAN: Color = Color::new(0.10, 0.95, 1.0, 1.0);
    pub const MAGENTA: Color = Color::new(1.0, 0.16, 0.78, 1.0);
    pub const YELLOW: Color = Color::new(1.0, 0.90, 0.16, 1.0);
    pub const GREEN: Color = Color::new(0.22, 1.0, 0.42, 1.0);
    pub const ORANGE: Color = Color::new(1.0, 0.55, 0.10, 1.0);
    pub const PURPLE: Color = Color::new(0.64, 0.36, 1.0, 1.0);
    pub const RED: Color = Color::new(1.0, 0.22, 0.30, 1.0);
    pub const STONE: Color = Color::new(0.42, 0.40, 0.58, 1.0);
}

/// The same colour with another alpha.
pub fn alpha(c: Color, a: f32) -> Color {
    Color::new(c.r, c.g, c.b, a)
}

/// The colour scaled towards black, keeping alpha.
pub fn shade(c: Color, k: f32) -> Color {
    Color::new(c.r * k, c.g * k, c.b * k, c.a)
}

// ---------------------------------------------------------------------------
// Virtual resolution
// ---------------------------------------------------------------------------

/// Length of the short side of the hub's virtual screen. The long side grows
/// with the window's aspect ratio, so layouts adapt to portrait and landscape.
pub const UI_SHORT_SIDE: f32 = 640.0;

thread_local! {
    /// Screen pixels per world unit of the view applied last; `text` uses it
    /// to rasterise glyphs at their real on-screen size.
    static VIEW_SCALE: Cell<f32> = const { Cell::new(1.0) };
}

/// Maps a virtual ("world") coordinate space onto the window:
/// `screen = offset + world * scale`.
#[derive(Clone, Copy, Debug)]
pub struct View {
    pub scale: f32,
    pub offset: Vec2,
}

impl View {
    /// The hub view. Returns it with the virtual width and height.
    pub fn ui() -> (View, f32, f32) {
        let (sw, sh) = (screen_width().max(1.0), screen_height().max(1.0));
        let scale = sw.min(sh) / UI_SHORT_SIDE;
        (
            View {
                scale,
                offset: Vec2::ZERO,
            },
            sw / scale,
            sh / scale,
        )
    }

    /// A view that letterboxes a `field` of the given size into `area`, a
    /// rectangle expressed in this view's coordinates.
    pub fn fit(&self, area: Rect, field: Vec2) -> View {
        let k = (area.w / field.x).min(area.h / field.y);
        let origin = vec2(
            area.x + (area.w - field.x * k) / 2.0,
            area.y + (area.h - field.y * k) / 2.0,
        );
        View {
            scale: self.scale * k,
            offset: self.offset + origin * self.scale,
        }
    }

    /// Makes this view current for all following draw calls.
    pub fn apply(&self) {
        let (sw, sh) = (screen_width(), screen_height());
        // Built by hand: `Camera2D::from_display_rect` in macroquad 0.4 negates
        // the Y zoom, which draws the screen upside down.
        let visible = vec2(sw, sh) / self.scale;
        set_camera(&Camera2D {
            target: -self.offset / self.scale + visible / 2.0,
            zoom: vec2(2.0 / visible.x, 2.0 / visible.y),
            ..Default::default()
        });
        VIEW_SCALE.with(|s| s.set(self.scale));
    }

    pub fn to_world(&self, screen: Vec2) -> Vec2 {
        (screen - self.offset) / self.scale
    }
}

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

/// Glyph sizes (in logical pixels) whose printable-ASCII glyphs are already
/// in macroquad's font atlas, and sizes waiting to be added.
///
/// macroquad replaces the atlas texture when it grows. If that happens in the
/// middle of a frame, text batched earlier in the frame still points at the
/// deleted texture. So new sizes are only ever rasterised by `prepare_fonts`,
/// at the start of a frame, before anything is drawn; until then text falls
/// back to the nearest size that is ready.
#[derive(Default)]
struct FontSizes {
    ready: Vec<u16>,
    pending: Vec<u16>,
}

thread_local! {
    static FONT_SIZES: RefCell<FontSizes> = RefCell::new(FontSizes::default());
}

fn rasterise(font_size: u16) {
    let printable: String = (32u8..127).map(char::from).collect();
    measure_text(&printable, None, font_size, 1.0);
}

/// Rasterises the glyph sizes requested during the previous frame. Call once
/// per frame before drawing.
pub fn prepare_fonts() {
    FONT_SIZES.with(|sizes| {
        let mut sizes = sizes.borrow_mut();
        let pending = std::mem::take(&mut sizes.pending);
        for font_size in pending {
            rasterise(font_size);
            sizes.ready.push(font_size);
        }
    });
}

fn text_params(size: f32, color: Color) -> TextParams<'static> {
    // Rasterise at the on-screen size (macroquad applies the DPI factor
    // itself), in steps of 2 px and capped at 64 px to keep the atlas small,
    // then scale to the requested world size.
    let px = size * VIEW_SCALE.with(|s| s.get());
    let wanted = ((px / 2.0).round() * 2.0).clamp(8.0, 64.0) as u16;
    let font_size = FONT_SIZES.with(|sizes| {
        let mut sizes = sizes.borrow_mut();
        if sizes.ready.contains(&wanted) {
            return wanted;
        }
        let nearest = sizes.ready.iter().copied().min_by_key(|s| s.abs_diff(wanted));
        match nearest {
            Some(nearest) => {
                if !sizes.pending.contains(&wanted) {
                    sizes.pending.push(wanted);
                }
                nearest
            }
            // Very first text of the program: nothing is batched yet.
            None => {
                rasterise(wanted);
                sizes.ready.push(wanted);
                wanted
            }
        }
    });
    TextParams {
        font_size,
        font_scale: size / font_size as f32,
        color,
        ..Default::default()
    }
}

pub fn text_width(s: &str, size: f32) -> f32 {
    let p = text_params(size, pal::WHITE);
    measure_text(s, None, p.font_size, p.font_scale).width
}

/// Draws text with its baseline at `y`, starting at `x`.
pub fn text(s: &str, x: f32, y: f32, size: f32, color: Color) {
    draw_text_ex(s, x, y, text_params(size, color));
}

pub fn text_center(s: &str, cx: f32, y: f32, size: f32, color: Color) {
    text(s, cx - text_width(s, size) / 2.0, y, size, color);
}

pub fn text_right(s: &str, right: f32, y: f32, size: f32, color: Color) {
    text(s, right - text_width(s, size), y, size, color);
}

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

/// A filled panel with a neon outline.
pub fn neon_rect(r: Rect, fill: Color, line: Color, thickness: f32) {
    draw_rectangle(r.x, r.y, r.w, r.h, fill);
    draw_rectangle_lines(r.x, r.y, r.w, r.h, thickness * 2.0, line);
}

// ---------------------------------------------------------------------------
// Button
// ---------------------------------------------------------------------------

pub struct Button {
    pub rect: Rect,
    pub label: &'static str,
    pub color: Color,
}

impl Button {
    pub fn new(rect: Rect, label: &'static str, color: Color) -> Self {
        Self { rect, label, color }
    }

    pub fn hovered(&self, pointer: Vec2) -> bool {
        self.rect.contains(pointer)
    }

    pub fn draw(&self, pointer: Vec2) {
        let hot = self.hovered(pointer);
        let fill = if hot {
            alpha(self.color, 0.30)
        } else {
            alpha(self.color, 0.10)
        };
        neon_rect(self.rect, fill, self.color, 1.5);
        let size = (self.rect.h * 0.52).min(30.0);
        text_center(
            self.label,
            self.rect.x + self.rect.w / 2.0,
            self.rect.y + self.rect.h / 2.0 + size * 0.28,
            size,
            if hot { pal::WHITE } else { self.color },
        );
    }
}

// ---------------------------------------------------------------------------
// Particles
// ---------------------------------------------------------------------------

struct Particle {
    pos: Vec2,
    vel: Vec2,
    life: f32,
    max_life: f32,
    size: f32,
    color: Color,
}

#[derive(Default)]
pub struct Particles {
    items: Vec<Particle>,
}

impl Particles {
    pub fn clear(&mut self) {
        self.items.clear();
    }

    /// Emits `count` square sparks flying outwards from `pos`.
    pub fn burst(&mut self, pos: Vec2, color: Color, count: usize, speed: f32) {
        for _ in 0..count {
            let angle = rnd(0.0, std::f32::consts::TAU);
            let v = rnd(0.25, 1.0) * speed;
            let life = rnd(0.25, 0.7);
            self.items.push(Particle {
                pos,
                vel: vec2(angle.cos(), angle.sin()) * v,
                life,
                max_life: life,
                size: rnd(2.0, 5.0),
                color,
            });
        }
    }

    pub fn update(&mut self, dt: f32) {
        for p in &mut self.items {
            p.pos += p.vel * dt;
            p.vel *= 1.0 - (2.5 * dt).min(1.0);
            p.life -= dt;
        }
        self.items.retain(|p| p.life > 0.0);
    }

    pub fn draw(&self) {
        for p in &self.items {
            let k = p.life / p.max_life;
            let s = p.size * (0.4 + 0.6 * k);
            draw_rectangle(p.pos.x - s / 2.0, p.pos.y - s / 2.0, s, s, alpha(p.color, k));
        }
    }
}

/// Short floating score labels ("+500").
#[derive(Default)]
pub struct Popups {
    items: Vec<(Vec2, String, Color, f32)>,
}

impl Popups {
    pub fn clear(&mut self) {
        self.items.clear();
    }

    pub fn add(&mut self, pos: Vec2, label: String, color: Color) {
        self.items.push((pos, label, color, 1.0));
    }

    pub fn update(&mut self, dt: f32) {
        for p in &mut self.items {
            p.0.y -= 40.0 * dt;
            p.3 -= dt;
        }
        self.items.retain(|p| p.3 > 0.0);
    }

    pub fn draw(&self, size: f32) {
        for (pos, label, color, life) in &self.items {
            text_center(label, pos.x, pos.y, size, alpha(*color, life.min(1.0)));
        }
    }
}

// ---------------------------------------------------------------------------
// Random helpers
// ---------------------------------------------------------------------------

pub fn rnd(low: f32, high: f32) -> f32 {
    macroquad::rand::gen_range(low, high)
}

/// A random index in `0..n` (`n` must be at least 1).
pub fn rnd_index(n: usize) -> usize {
    (macroquad::rand::rand() as usize) % n
}

pub fn chance(p: f32) -> bool {
    rnd(0.0, 1.0) < p
}

pub fn shuffle<T>(items: &mut [T]) {
    for i in (1..items.len()).rev() {
        items.swap(i, rnd_index(i + 1));
    }
}

// ---------------------------------------------------------------------------
// High scores
// ---------------------------------------------------------------------------

/// Integer key/value storage. In the browser it is window.localStorage,
/// reached through the miniquad plugin in `web/arcade_storage.js`; native
/// builds keep the values in memory for the lifetime of the process.
#[cfg(target_arch = "wasm32")]
mod store {
    #[link(wasm_import_module = "env")]
    extern "C" {
        fn arcade_store_get(key: *const u8, len: u32) -> i32;
        fn arcade_store_set(key: *const u8, len: u32, value: i32);
    }

    pub fn get(key: &str) -> i32 {
        // SAFETY: the pointer/length pair describes `key`, which outlives the
        // call; the JS side only reads those bytes.
        unsafe { arcade_store_get(key.as_ptr(), key.len() as u32) }
    }

    pub fn set(key: &str, value: i32) {
        // SAFETY: as in `get`.
        unsafe { arcade_store_set(key.as_ptr(), key.len() as u32, value) }
    }
}

#[cfg(not(target_arch = "wasm32"))]
mod store {
    use std::cell::RefCell;
    use std::collections::HashMap;

    thread_local! {
        static VALUES: RefCell<HashMap<String, i32>> = RefCell::new(HashMap::new());
    }

    pub fn get(key: &str) -> i32 {
        VALUES.with(|v| v.borrow().get(key).copied().unwrap_or(0))
    }

    pub fn set(key: &str, value: i32) {
        VALUES.with(|v| v.borrow_mut().insert(key.to_owned(), value));
    }
}

/// Best score of one game, persisted under `best.<game id>`.
pub struct HighScore {
    key: String,
    best: u32,
}

impl HighScore {
    pub fn load(game_id: &str) -> Self {
        let key = format!("best.{game_id}");
        let best = store::get(&key).max(0) as u32;
        Self { key, best }
    }

    pub fn best(&self) -> u32 {
        self.best
    }

    /// Records `score` if it beats the stored best. Returns true when it did.
    pub fn submit(&mut self, score: u32) -> bool {
        if score <= self.best {
            return false;
        }
        self.best = score;
        store::set(&self.key, score.min(i32::MAX as u32) as i32);
        true
    }
}
