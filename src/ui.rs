//! Building blocks of the hub's interface: the view (one unit is one CSS
//! pixel on phones and laptops, so touch targets are sized in real pixels),
//! safe-area insets, taps with pressed states, scrolling, and the drawn
//! widgets and icons. Everything is drawn with `art` primitives; no images.

use crate::art::{self, ease_out, hash, hex, mix, tint, Frame};
use crate::common::*;
use macroquad::prelude::*;
use std::f32::consts::TAU;

/// Smallest side of a touch target, in CSS pixels.
pub const MIN_TARGET: f32 = 44.0;

/// The hub's text sizes, in CSS pixels. Nothing a player has to read is
/// drawn under `LABEL`; `CAPTION` is the floor for anything at all.
pub mod size {
    /// Small print: "on this device", chips.
    pub const CAPTION: f32 = 12.0;
    /// The smallest text a player needs: hints, stat names, nav labels.
    pub const LABEL: f32 = 13.0;
    pub const BODY: f32 = 15.0;
    pub const TITLE: f32 = 18.0;
    pub const HEAD: f32 = 24.0;
    pub const HERO: f32 = 30.0;
}

/// Smallest size `fit` shrinks text to; below it, `ellipsize` cuts it.
pub const FIT_FLOOR: f32 = 11.0;

/// Hub colours on top of `pal`.
pub mod ink {
    use crate::art::hex;
    use macroquad::prelude::Color;
    pub const NIGHT: Color = hex(0x07061a);
    pub const DUSK: Color = hex(0x1a0b2e);
    pub const CARD: Color = hex(0x141030);
    pub const CARD_LOW: Color = hex(0x0c0a1f);
    pub const LINE: Color = hex(0x2c2650);
    pub const SOFT: Color = hex(0xb4b2d8);
    pub const GOLD: Color = hex(0xffc93c);
    pub const TEAL: Color = hex(0x2de2c8);
}

/// The hub's view of the window: one unit per CSS pixel, scaled up on large
/// screens only.
pub fn view() -> (View, f32, f32) {
    let (sw, sh) = (screen_width().max(1.0), screen_height().max(1.0));
    let scale = (sw.min(sh) / 820.0).max(1.0);
    (
        View {
            scale,
            offset: Vec2::ZERO,
        },
        sw / scale,
        sh / scale,
    )
}

/// Safe-area insets in hub units, from the page: top, right, bottom, left.
#[derive(Clone, Copy, Debug, Default)]
pub struct Insets {
    pub top: f32,
    pub right: f32,
    pub bottom: f32,
    pub left: f32,
}

impl Insets {
    pub fn read(scale: f32) -> Self {
        let [top, right, bottom, left] = crate::device::insets();
        Insets {
            top: top / scale,
            right: right / scale,
            bottom: bottom / scale,
            left: left / scale,
        }
    }
}

// ---------------------------------------------------------------------------
// Taps
// ---------------------------------------------------------------------------

/// How far a press may travel and still be a tap rather than a drag.
const TAP_SLOP: f32 = 10.0;

/// The pointer for one frame (mouse, or the first finger: macroquad turns
/// touches into mouse events). A control fires when the press is released
/// over it, having started over it and not turned into a drag; while held it
/// shows as pressed.
#[derive(Clone, Copy, Debug, Default)]
pub struct Taps {
    pub pos: Vec2,
    pub down: bool,
    pub pressed: bool,
    pub released: bool,
    /// Where the current (or just released) press started.
    pub start: Option<Vec2>,
    /// The press moved further than a tap may.
    pub dragged: bool,
    /// Vertical movement since last frame while held, for scrolling.
    pub drag_dy: f32,
    /// Mouse wheel, in hub units (positive scrolls down).
    pub wheel: f32,
    /// False while a transition runs: nothing reacts.
    pub enabled: bool,
}

impl Taps {
    pub fn update(&mut self, pos: Vec2, down: bool, pressed: bool, released: bool, wheel: f32, enabled: bool) {
        let last = self.pos;
        if pressed {
            self.start = Some(pos);
            self.dragged = false;
        }
        if let (Some(start), true) = (self.start, down) {
            if pos.distance(start) > TAP_SLOP {
                self.dragged = true;
            }
        }
        self.drag_dy = if down && !pressed { pos.y - last.y } else { 0.0 };
        self.pos = pos;
        self.down = down;
        self.pressed = pressed;
        self.released = released;
        self.wheel = wheel;
        self.enabled = enabled;
    }

    fn began_in(&self, r: Rect) -> bool {
        self.start.is_some_and(|s| r.contains(s))
    }

    /// Held down on `r`: draw it pressed.
    pub fn held(&self, r: Rect) -> bool {
        self.enabled && self.down && !self.dragged && self.began_in(r) && r.contains(self.pos)
    }

    /// Released on `r` after a press that started there: it fires.
    pub fn tapped(&self, r: Rect) -> bool {
        self.enabled && self.released && !self.dragged && self.began_in(r) && r.contains(self.pos)
    }

    /// The mouse is over `r` (no press needed).
    pub fn over(&self, r: Rect) -> bool {
        self.enabled && r.contains(self.pos)
    }

    /// Takes the current press away from everything else this frame (after
    /// a sheet or overlay has used it).
    pub fn consume(&mut self) {
        self.released = false;
        self.pressed = false;
        self.start = None;
    }
}

// ---------------------------------------------------------------------------
// Scrolling
// ---------------------------------------------------------------------------

/// A vertical scroll position with fling and soft ends.
#[derive(Clone, Copy, Debug, Default)]
pub struct Scroll {
    pub offset: f32,
    vel: f32,
    pub max: f32,
}

impl Scroll {
    /// Moves with a drag that started inside `area`, the wheel over it, and
    /// momentum. `content` is the height of what scrolls.
    pub fn update(&mut self, taps: &Taps, area: Rect, content: f32, dt: f32, reduced: bool) {
        self.max = (content - area.h).max(0.0);
        let dragging = taps.enabled && taps.down && taps.dragged && taps.start.is_some_and(|s| area.contains(s));
        if dragging {
            self.offset -= taps.drag_dy;
            self.vel = if dt > 0.0 { -taps.drag_dy / dt } else { 0.0 };
        } else {
            if taps.enabled && taps.wheel != 0.0 && area.contains(taps.pos) {
                self.offset += taps.wheel;
                self.vel = 0.0;
            }
            if reduced {
                self.vel = 0.0;
            }
            self.offset += self.vel * dt;
            self.vel *= 1.0 - (4.0 * dt).min(1.0);
            if self.vel.abs() < 5.0 {
                self.vel = 0.0;
            }
            // Spring back from past either end.
            let target = self.offset.clamp(0.0, self.max);
            self.offset += (target - self.offset) * (14.0 * dt).min(1.0);
            if (self.offset - target).abs() < 0.5 {
                self.offset = target;
            }
        }
        self.offset = self.offset.clamp(-80.0, self.max + 80.0);
    }

    pub fn reset(&mut self) {
        *self = Scroll::default();
    }

    /// A thin bar at the right of `area` while there is something to scroll.
    pub fn draw_bar(&self, area: Rect) {
        if self.max <= 1.0 {
            return;
        }
        let k = area.h / (area.h + self.max);
        let bar = (area.h * k).max(36.0);
        let y = area.y + (area.h - bar) * (self.offset / self.max).clamp(0.0, 1.0);
        art::rrect(Rect::new(area.right() - 5.0, y, 3.0, bar), 1.5, alpha(pal::WHITE, 0.22));
    }
}

// ---------------------------------------------------------------------------
// Backdrop
// ---------------------------------------------------------------------------

/// The lobby's night: a deep sky, a far skyline with lit windows, a neon
/// floor grid and a few slow glows. `motion` 0 holds it still.
pub fn backdrop(w: f32, h: f32, clock: f32, motion: f32) {
    let t = clock * motion;
    art::vgrad(0.0, 0.0, w, h * 0.62, ink::NIGHT, ink::DUSK);
    art::vgrad(0.0, h * 0.62, w, h * 0.38 + 1.0, ink::DUSK, hex(0x0a0718));
    for (i, color) in [pal::MAGENTA, pal::CYAN, pal::PURPLE].into_iter().enumerate() {
        let x = w * (0.2 + 0.32 * i as f32) + (t * 0.15 + i as f32 * 2.0).sin() * w * 0.06;
        let y = h * (0.25 + 0.22 * i as f32) + (t * 0.11 + i as f32).cos() * h * 0.05;
        art::glow(vec2(x, y), w.max(h) * 0.42, alpha(color, 0.09));
    }
    // Skyline: blocks of varying height along the horizon, a few windows lit.
    let horizon = h * 0.62;
    let mut x = -10.0;
    let mut i = 0u32;
    while x < w {
        let bw = 28.0 + hash(i * 3 + 1) * 46.0;
        let bh = 40.0 + hash(i * 3 + 2) * h * 0.2;
        art::rect(x, horizon - bh, bw - 3.0, bh, hex(0x0d0a24));
        let mut wy = horizon - bh + 8.0;
        let mut j = 0u32;
        while wy < horizon - 6.0 {
            for k in 0..((bw - 10.0) / 9.0) as u32 {
                let seed = i * 97 + j * 13 + k;
                if hash(seed) > 0.72 {
                    let on = 0.25 + 0.2 * ((t * 0.7 + hash(seed + 5) * 9.0).sin() * 0.5 + 0.5);
                    let c = if hash(seed + 3) > 0.5 { pal::YELLOW } else { pal::CYAN };
                    art::rect(x + 5.0 + k as f32 * 9.0, wy, 4.0, 3.0, alpha(c, on * 0.5));
                }
            }
            wy += 9.0;
            j += 1;
        }
        x += bw;
        i += 1;
    }
    // Floor grid.
    let drift = (t * 0.2).fract();
    for n in 0..10 {
        let u = (n as f32 + drift) / 10.0;
        let y = horizon + (h - horizon) * u * u;
        art::rect(0.0, y, w, 1.0 + u, alpha(pal::MAGENTA, 0.04 + 0.12 * u));
    }
    for n in -8..=8 {
        let near = w / 2.0 + n as f32 * w * 0.14;
        art::seg(vec2(w / 2.0 + n as f32 * w * 0.025, horizon), vec2(near, h), 1.2, alpha(pal::PURPLE, 0.12));
    }
    art::rect(0.0, horizon - 1.0, w, 2.0, alpha(pal::MAGENTA, 0.3));
}

// ---------------------------------------------------------------------------
// Widgets
// ---------------------------------------------------------------------------

/// A raised glass card. `accent` lights its rim.
pub fn card(r: Rect, radius: f32, accent: Color, lit: f32) {
    art::rrect(Rect::new(r.x, r.y + 4.0, r.w, r.h), radius, alpha(pal::INK, 0.5));
    art::rrect(r, radius, mix(ink::LINE, accent, 0.25 + 0.5 * lit));
    let body = Rect::new(r.x + 1.5, r.y + 1.5, r.w - 3.0, r.h - 3.0);
    art::rrect_v(body, radius - 1.5, mix(ink::CARD, accent, 0.08 + 0.06 * lit), ink::CARD_LOW);
    art::rect(body.x + radius, body.y + 1.0, body.w - radius * 2.0, 1.0, alpha(pal::WHITE, 0.1));
}

/// Button looks.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Look {
    /// Filled with the accent: the main action.
    Primary,
    /// Outlined: other actions.
    Ghost,
}

/// A rounded button that sinks when pressed and lights on hover. Returns
/// true on the frame it fires.
pub fn button(taps: &Taps, r: Rect, label: &str, accent: Color, look: Look) -> bool {
    let held = taps.held(r);
    let hot = taps.over(r) || held;
    let sink = if held { 2.0 } else { 0.0 };
    let radius = (r.h * 0.5).min(14.0);
    let cap = Rect::new(r.x, r.y + sink, r.w, r.h - 2.0);
    art::rrect(Rect::new(r.x, r.y + 3.0, r.w, r.h - 2.0), radius, alpha(pal::INK, 0.6));
    let ink_color = match look {
        Look::Primary => {
            let (top, bottom) = if held {
                (shade(accent, 0.8), shade(accent, 0.55))
            } else if hot {
                (tint(accent, 0.35), accent)
            } else {
                (tint(accent, 0.15), shade(accent, 0.8))
            };
            art::rrect_v(cap, radius, top, bottom);
            art::rect(cap.x + radius, cap.y + 2.0, cap.w - radius * 2.0, 1.5, alpha(pal::WHITE, 0.35));
            pal::INK
        }
        Look::Ghost => {
            art::rrect(cap, radius, alpha(accent, if hot { 0.9 } else { 0.55 }));
            let inner = Rect::new(cap.x + 2.0, cap.y + 2.0, cap.w - 4.0, cap.h - 4.0);
            art::rrect_v(inner, radius - 2.0, mix(ink::CARD, accent, if held { 0.35 } else { 0.12 }), ink::CARD_LOW);
            tint(accent, 0.45)
        }
    };
    let (label, size) = fitted(label, (r.h * 0.42).min(22.0), r.w - 20.0);
    text_center(&label, cap.x + cap.w / 2.0, cap.y + cap.h / 2.0 + size * 0.34, size, ink_color);
    taps.tapped(r)
}

/// A filter pill: filled with `accent` when `on`, outlined otherwise.
/// Returns true when tapped.
pub fn pill(taps: &Taps, r: Rect, label: &str, accent: Color, on: bool) -> bool {
    let held = taps.held(r);
    let hot = taps.over(r) || held;
    let radius = r.h / 2.0;
    let cap = Rect::new(r.x, r.y + 4.0 + if held { 1.0 } else { 0.0 }, r.w, r.h - 8.0);
    let radius = radius.min(cap.h / 2.0);
    if on {
        art::rrect(cap, radius, if held { shade(accent, 0.8) } else { accent });
    } else {
        art::rrect(cap, radius, alpha(accent, if hot { 0.8 } else { 0.4 }));
        art::rrect(Rect::new(cap.x + 1.5, cap.y + 1.5, cap.w - 3.0, cap.h - 3.0), radius - 1.5, mix(ink::CARD_LOW, accent, if held { 0.3 } else { 0.08 }));
    }
    let (label, size) = fitted(label, size::BODY, r.w - 16.0);
    let color = if on { pal::INK } else if hot { pal::WHITE } else { tint(accent, 0.55) };
    text_center(&label, cap.center().x, cap.center().y + size * 0.34, size, color);
    taps.tapped(r)
}

/// A square button with a drawn icon. Returns true when it fires.
pub fn icon_button(taps: &Taps, r: Rect, icon: Icon, accent: Color, clock: f32) -> bool {
    let held = taps.held(r);
    let hot = taps.over(r) || held;
    let sink = if held { 2.0 } else { 0.0 };
    let radius = (r.h * 0.32).min(14.0);
    art::rrect(Rect::new(r.x, r.y + 3.0, r.w, r.h - 2.0), radius, alpha(pal::INK, 0.55));
    let cap = Rect::new(r.x, r.y + sink, r.w, r.h - 2.0);
    art::rrect(cap, radius, alpha(accent, if hot { 0.8 } else { 0.35 }));
    art::rrect_v(
        Rect::new(cap.x + 1.5, cap.y + 1.5, cap.w - 3.0, cap.h - 3.0),
        radius - 1.5,
        mix(ink::CARD, accent, if held { 0.4 } else if hot { 0.2 } else { 0.1 }),
        ink::CARD_LOW,
    );
    draw_icon(icon, cap.center(), cap.h * 0.42, if hot { tint(accent, 0.6) } else { tint(accent, 0.3) }, clock);
    taps.tapped(r)
}

/// An on/off switch. Returns true when tapped.
pub fn switch(taps: &Taps, hit: Rect, on: bool, accent: Color, enabled: bool) -> bool {
    let r = Rect::new(hit.right() - 56.0, hit.y + hit.h / 2.0 - 15.0, 52.0, 30.0);
    let held = taps.held(hit);
    let track = if on && enabled { mix(shade(accent, 0.6), accent, 0.4) } else { ink::LINE };
    art::rrect(Rect::new(r.x - 1.0, r.y - 1.0, r.w + 2.0, r.h + 2.0), 16.0, alpha(pal::INK, 0.8));
    art::rrect(r, 15.0, track);
    let knob_x = if on { r.right() - 15.0 } else { r.x + 15.0 };
    let knob = vec2(knob_x, r.y + 15.0);
    art::disc(knob + vec2(0.0, 2.0), 12.0, alpha(pal::INK, 0.6));
    art::disc(knob, if held { 13.0 } else { 12.0 }, if enabled { pal::WHITE } else { pal::DIM });
    enabled && taps.tapped(hit)
}

/// A small rounded label, such as NEW or COMING SOON. Returns its width.
pub fn chip(x: f32, y: f32, label: &str, color: Color, size: f32) -> f32 {
    let w = text_width(label, size) + size * 0.9;
    let h = size * 1.25;
    art::rrect(Rect::new(x, y, w, h), h / 2.0, color);
    text(label, x + size * 0.45, y + h * 0.5 + size * 0.33, size, pal::INK);
    w
}

/// The largest size up to `size` at which `s` is no wider than `room`, but
/// never under `FIT_FLOOR` (see `fitted` for text that must not overflow).
pub fn fit(s: &str, size: f32, room: f32) -> f32 {
    let w = text_width(s, size);
    if w > room && w > 0.0 {
        (size * room / w).floor().max(FIT_FLOOR.min(size))
    } else {
        size
    }
}

/// `s` at the largest size up to `size` that fits `room`; when even
/// `FIT_FLOOR` is too wide, cut with "…".
pub fn fitted(s: &str, size: f32, room: f32) -> (std::borrow::Cow<'_, str>, f32) {
    let size = fit(s, size, room);
    (ellipsize(s, size, room), size)
}

/// Text cut to fit `room` at `size`, with "…" (or "..." for plain ASCII, so
/// it stays in the display font). Borrows when it fits, which is the usual
/// case, and allocates once otherwise.
pub fn ellipsize(s: &str, size: f32, room: f32) -> std::borrow::Cow<'_, str> {
    if text_width(s, size) <= room {
        return std::borrow::Cow::Borrowed(s);
    }
    let dots = if s.is_ascii() { "..." } else { "…" };
    let mut out = String::with_capacity(s.len() + dots.len());
    for c in s.chars() {
        out.push(c);
        out.push_str(dots);
        let wide = text_width(&out, size) > room;
        out.truncate(out.len() - dots.len());
        if wide {
            out.pop();
            break;
        }
    }
    out.push_str(dots);
    std::borrow::Cow::Owned(out)
}

/// A coin: the points currency.
pub fn coin(c: Vec2, r: f32) {
    art::disc(c + vec2(0.0, r * 0.15), r, shade(ink::GOLD, 0.45));
    art::disc(c, r, ink::GOLD);
    art::ring(c, r * 0.68, (r * 0.16).max(1.0), shade(ink::GOLD, 0.7));
    art::disc(c + vec2(-r * 0.3, -r * 0.35), r * 0.22, alpha(pal::WHITE, 0.6));
}

/// Colour of a points tier's badge.
pub fn tier_color(index: usize) -> Color {
    [pal::CYAN, pal::GREEN, pal::MAGENTA, ink::GOLD, pal::PURPLE][index.min(4)]
}

/// The player's badge: a hexagonal emblem in the tier's colour with one
/// more star per tier.
pub fn badge(c: Vec2, r: f32, tier: usize, clock: f32) {
    let color = tier_color(tier);
    let hexagon = |radius: f32, col: Color| {
        let f = Frame::new(c, TAU / 12.0, radius);
        let pts: [(f32, f32); 6] = std::array::from_fn(|i| {
            let a = i as f32 * TAU / 6.0;
            (a.cos(), a.sin())
        });
        f.poly(&pts, col);
    };
    art::glow(c, r * 1.6, alpha(color, 0.18));
    hexagon(r * 1.05, pal::INK);
    hexagon(r, color);
    hexagon(r * 0.86, mix(pal::INK, color, 0.25));
    hexagon(r * 0.7, mix(pal::PANEL, color, 0.45));
    let stars = tier + 1;
    for i in 0..stars {
        let spread = if stars == 1 { 0.0 } else { (i as f32 / (stars - 1) as f32 - 0.5) * r * 0.9 };
        let y = if stars > 2 && i % 2 == 1 { r * 0.12 } else { -r * 0.05 };
        let p = c + vec2(spread, y);
        Frame::at(p).star(0.0, 0.0, r * if stars == 1 { 0.45 } else { 0.24 }, r * if stars == 1 { 0.2 } else { 0.1 }, 5, -TAU / 4.0, tint(color, 0.6));
    }
    art::sparkle(c + vec2(r * 0.55, -r * 0.6), r * 0.22, clock * 2.0, alpha(pal::WHITE, 0.7));
}

// ---------------------------------------------------------------------------
// Icons
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Icon {
    Games,
    Ranking,
    Shop,
    Profile,
    Gear,
    Back,
    Pause,
    Restart,
    Speaker,
    SpeakerOff,
    Music,
    Sun,
    Motion,
    Globe,
    Pencil,
    Lock,
    Close,
}

/// Draws `icon` centred on `c`, about `s` units across.
pub fn draw_icon(icon: Icon, c: Vec2, s: f32, color: Color, clock: f32) {
    let f = Frame::new(c, 0.0, s / 2.0);
    let line = (s * 0.11).max(1.6);
    let lw = line / (s / 2.0);
    match icon {
        Icon::Games => {
            // A handheld pad: body, d-pad, two buttons.
            f.rrect(-1.0, -0.55, 2.0, 1.1, 0.5, color);
            f.rrect(-0.92, -0.47, 1.84, 0.94, 0.42, mix(pal::INK, color, 0.15));
            f.rect(-0.66, -0.08, 0.5, 0.16, color);
            f.rect(-0.49, -0.25, 0.16, 0.5, color);
            f.disc(0.38, -0.12, 0.13, color);
            f.disc(0.64, 0.12, 0.13, color);
        }
        Icon::Ranking => {
            // A trophy cup.
            f.half(0.0, -0.45, 0.62, 0.75, false, color);
            f.arc(-0.62, -0.2, 0.25, lw, TAU * 0.25, TAU * 0.75, color);
            f.arc(0.62, -0.2, 0.25, lw, -TAU * 0.25, TAU * 0.25, color);
            f.rect(-0.1, 0.25, 0.2, 0.35, color);
            f.rrect(-0.45, 0.6, 0.9, 0.24, 0.08, color);
            f.star(0.0, -0.1, 0.22, 0.1, 5, -TAU / 4.0, mix(pal::INK, color, 0.2));
        }
        Icon::Shop => {
            // A shopping bag with a handle.
            f.arc(0.0, -0.4, 0.34, lw, TAU * 0.5, TAU, color);
            f.quad((-0.72, -0.4), (0.72, -0.4), (0.82, 0.85), (-0.82, 0.85), color);
            f.disc(-0.34, -0.15, 0.08, mix(pal::INK, color, 0.2));
            f.disc(0.34, -0.15, 0.08, mix(pal::INK, color, 0.2));
        }
        Icon::Profile => {
            f.disc(0.0, -0.38, 0.38, color);
            f.half(0.0, 0.85, 0.78, 0.7, true, color);
        }
        Icon::Gear => {
            let spin = clock * 0.0;
            for i in 0..8 {
                let a = spin + i as f32 * TAU / 8.0;
                let g = f.sub(0.0, 0.0, a, 1.0, 1.0);
                g.rect(-0.16, -0.95, 0.32, 0.4, color);
            }
            f.disc(0.0, 0.0, 0.7, color);
            f.disc(0.0, 0.0, 0.3, mix(pal::INK, color, 0.1));
        }
        Icon::Back => {
            art::capsule(f.p(0.25, -0.7), f.p(-0.4, 0.0), line * 1.2, color);
            art::capsule(f.p(-0.4, 0.0), f.p(0.25, 0.7), line * 1.2, color);
        }
        Icon::Pause => {
            f.rrect(-0.55, -0.7, 0.36, 1.4, 0.1, color);
            f.rrect(0.19, -0.7, 0.36, 1.4, 0.1, color);
        }
        Icon::Restart => {
            f.arc(0.0, 0.0, 0.62, lw * 1.2, -TAU * 0.12, TAU * 0.72, color);
            let tip = f.sub(0.0, 0.0, -TAU * 0.12, 1.0, 1.0);
            tip.tri((0.62, -0.42), (0.98, 0.05), (0.26, 0.05), color);
        }
        Icon::Speaker | Icon::SpeakerOff => {
            f.rect(-0.85, -0.25, 0.35, 0.5, color);
            f.quad((-0.5, -0.25), (0.05, -0.7), (0.05, 0.7), (-0.5, 0.25), color);
            if icon == Icon::Speaker {
                f.arc(0.1, 0.0, 0.38, lw, -0.9, 0.9, color);
                f.arc(0.1, 0.0, 0.72, lw, -0.9, 0.9, color);
            } else {
                art::seg(f.p(0.3, -0.35), f.p(0.9, 0.35), line, color);
                art::seg(f.p(0.3, 0.35), f.p(0.9, -0.35), line, color);
            }
        }
        Icon::Music => {
            f.ellipse(-0.45, 0.5, 0.3, 0.22, color);
            f.ellipse(0.5, 0.35, 0.3, 0.22, color);
            f.rect(-0.2, -0.75, 0.13, 1.25, color);
            f.rect(0.75, -0.9, 0.13, 1.25, color);
            f.quad((-0.2, -0.75), (0.88, -0.9), (0.88, -0.6), (-0.2, -0.45), color);
        }
        Icon::Sun => {
            f.disc(0.0, 0.0, 0.42, color);
            for i in 0..8 {
                let a = i as f32 * TAU / 8.0;
                art::seg(f.p(a.cos() * 0.6, a.sin() * 0.6), f.p(a.cos() * 0.9, a.sin() * 0.9), line, color);
            }
        }
        Icon::Motion => {
            for (i, y) in [-0.45f32, 0.0, 0.45].into_iter().enumerate() {
                let x0 = -0.85 + i as f32 * 0.15;
                art::capsule(f.p(x0, y), f.p(0.85, y), line, alpha(color, 1.0 - i as f32 * 0.25));
            }
        }
        Icon::Globe => {
            f.ring(0.0, 0.0, 0.82, lw, color);
            f.rect(-0.82, -0.04, 1.64, lw, color);
            Frame::stretched(c, 0.0, s * 0.18, s / 2.0).ring(0.0, 0.0, 0.82, lw * 2.4, color);
            art::seg(f.p(-0.7, -0.42), f.p(0.7, -0.42), line * 0.8, color);
            art::seg(f.p(-0.7, 0.42), f.p(0.7, 0.42), line * 0.8, color);
        }
        Icon::Pencil => {
            let g = f.sub(0.0, 0.0, TAU / 8.0, 1.0, 1.0);
            g.rect(-0.2, -0.85, 0.4, 1.3, color);
            g.tri((-0.2, 0.5), (0.2, 0.5), (0.0, 0.92), color);
            g.rect(-0.2, -0.85, 0.4, 0.22, mix(pal::INK, color, 0.4));
        }
        Icon::Lock => {
            f.arc(0.0, -0.2, 0.42, lw * 1.3, TAU * 0.5, TAU, color);
            f.rect(-0.42, -0.22, lw * 1.3, 0.2, color);
            f.rect(0.42 - lw * 1.3, -0.22, lw * 1.3, 0.2, color);
            f.rrect(-0.68, -0.05, 1.36, 0.95, 0.15, color);
            f.disc(0.0, 0.35, 0.12, mix(pal::INK, color, 0.2));
        }
        Icon::Close => {
            art::capsule(f.p(-0.6, -0.6), f.p(0.6, 0.6), line * 1.2, color);
            art::capsule(f.p(-0.6, 0.6), f.p(0.6, -0.6), line * 1.2, color);
        }
    }
}

/// A fan of playing cards for a card game's lobby card, given as (red,
/// rank): original faces (a suit mark and a corner rank), no real deck art.
pub fn card_fan(c: Vec2, s: f32, clock: f32, cards: &[(bool, &str)]) {
    let sway = (clock * 1.3).sin() * 0.04;
    let mid = (cards.len() as f32 - 1.0) / 2.0;
    for (i, &(red, rank)) in cards.iter().enumerate() {
        let color = if red { pal::RED } else { pal::INK };
        let color = &color;
        let a = (i as f32 - mid) * 0.32 + sway;
        let f = Frame::new(c + vec2(0.0, s * 0.35), a, s);
        let o = f.p(0.0, -0.45);
        let g = Frame::new(o, a, s);
        g.rrect(-0.31, -0.45, 0.62, 0.9, 0.07, pal::INK);
        g.rrect(-0.29, -0.43, 0.58, 0.86, 0.06, hex(0xf4f1ff));
        // The suit mark: a diamond for red, a spade-like leaf for dark.
        if *color == pal::RED {
            g.quad((0.0, -0.2), (0.14, 0.0), (0.0, 0.2), (-0.14, 0.0), *color);
        } else {
            g.disc(-0.07, 0.02, 0.09, *color);
            g.disc(0.07, 0.02, 0.09, *color);
            g.tri((-0.15, 0.0), (0.15, 0.0), (0.0, -0.2), *color);
            g.rect(-0.02, 0.05, 0.04, 0.14, *color);
        }
        let corner = g.p(-0.2, -0.24);
        // Corner rank in plain text, upright, small.
        text(rank, corner.x - s * 0.04, corner.y + s * 0.05, s * 0.2, *color);
    }
}

/// Fades the area in or out: `k` 0 shows it as drawn, 1 covers it.
pub fn veil(r: Rect, k: f32, color: Color) {
    if k > 0.001 {
        art::rect(r.x, r.y, r.w, r.h, alpha(color, k.min(1.0)));
    }
}

/// Eased opening of a sheet or card over `secs`.
pub fn opening(age: f32, secs: f32) -> f32 {
    ease_out((age / secs).clamp(0.0, 1.0))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn taps_after(events: &[(Vec2, bool, bool, bool)]) -> Taps {
        let mut t = Taps::default();
        for &(p, down, pressed, released) in events {
            t.update(p, down, pressed, released, 0.0, true);
        }
        t
    }

    #[test]
    fn a_tap_fires_on_release_over_the_control_it_started_on() {
        let r = Rect::new(0.0, 0.0, 50.0, 50.0);
        let p = vec2(20.0, 20.0);
        let t = taps_after(&[(p, true, true, false), (p, true, false, false)]);
        assert!(t.held(r) && !t.tapped(r));
        let t = taps_after(&[(p, true, true, false), (p, true, false, false), (p, false, false, true)]);
        assert!(t.tapped(r));
    }

    #[test]
    fn a_drag_or_a_press_from_elsewhere_does_not_fire() {
        let r = Rect::new(0.0, 0.0, 50.0, 50.0);
        let (a, b) = (vec2(20.0, 20.0), vec2(20.0, 45.0));
        let dragged = taps_after(&[(a, true, true, false), (b, true, false, false), (b, false, false, true)]);
        assert!(!dragged.tapped(r));
        let outside = vec2(80.0, 20.0);
        let slid_in = taps_after(&[(outside, true, true, false), (a, false, false, true)]);
        assert!(!slid_in.tapped(r));
    }

    #[test]
    fn scrolling_follows_a_drag_and_settles_inside_its_range() {
        let area = Rect::new(0.0, 100.0, 300.0, 400.0);
        let mut s = Scroll::default();
        let mut t = Taps::default();
        t.update(vec2(100.0, 400.0), true, true, false, 0.0, true);
        s.update(&t, area, 1000.0, 1.0 / 60.0, false);
        for y in [380.0, 340.0, 300.0, 260.0] {
            t.update(vec2(100.0, y), true, false, false, 0.0, true);
            s.update(&t, area, 1000.0, 1.0 / 60.0, false);
        }
        assert!(s.offset > 100.0, "offset {}", s.offset);
        t.update(vec2(100.0, 260.0), false, false, true, 0.0, true);
        for _ in 0..600 {
            s.update(&t, area, 1000.0, 1.0 / 60.0, false);
        }
        assert!((0.0..=600.0).contains(&s.offset), "offset {}", s.offset);
        // A list shorter than its area does not scroll.
        let mut s = Scroll::default();
        t.update(vec2(100.0, 200.0), false, false, false, 120.0, true);
        s.update(&t, area, 300.0, 1.0 / 60.0, false);
        t.update(vec2(100.0, 200.0), false, false, false, 0.0, true);
        for _ in 0..120 {
            s.update(&t, area, 300.0, 1.0 / 60.0, false);
        }
        assert_eq!(s.offset, 0.0);
    }
}
