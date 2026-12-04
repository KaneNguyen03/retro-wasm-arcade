//! The card rooms' controls (Bàn Êm), drawn one way at every card table and
//! entry screen: a button style and the press that drives it. A button
//! fires when the finger or mouse is let go over the button it went down
//! on; while held, its face sinks and shrinks a little, and springs back.

use crate::art::{self, ease_out};
use crate::common::view_scale;
use crate::table_ui::{self, width};
use crate::theme::ty;
use macroquad::prelude::*;

const SINK: f32 = 0.08;
const SPRING: f32 = 0.14;

/// What a button is for, as its look says it.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    /// The one main action: the accent face on a lip.
    Primary,
    /// Everything else: a quiet face.
    Secondary,
    /// A step that gives something up (leave, fold, remove): a quiet face
    /// with the label in the warning colour.
    Danger,
}

/// A pointer's press, for buttons that fire on release.
#[derive(Clone, Copy, Debug, Default)]
pub struct Press {
    from: Option<Vec2>,
    at: Vec2,
    up: Option<(Vec2, Vec2)>,
    fired: bool,
    age: f32,
    ctx: Option<u64>,
}

impl Press {
    /// Takes one frame of pointer input.
    pub fn feed(&mut self, dt: f32, pointer: Vec2, pressed: bool, down: bool) {
        self.age += dt;
        self.fired = false;
        self.at = pointer;
        if pressed {
            self.from = Some(pointer);
            self.age = 0.0;
        }
        if !down {
            if let Some(from) = self.from.take() {
                self.up = Some((from, pointer));
                self.fired = true;
                self.age = 0.0;
            }
        }
    }

    /// Forgets the press under way (the screen under it changed).
    pub fn cancel(&mut self) {
        self.from = None;
        self.fired = false;
    }

    /// Forgets the press under way when `ctx` (what the buttons stand for:
    /// the screen, whose turn it is, who sits where) differs from the last
    /// one given. Called after each update (the state the player then sees)
    /// and again before input is handled, a press never acts on a state
    /// other than the one it was made on.
    pub fn guard(&mut self, ctx: u64) {
        if self.ctx.is_some_and(|c| c != ctx) {
            self.cancel();
        }
        self.ctx = Some(ctx);
    }

    /// True on the frame a press that went down in `r` is let go in `r`.
    pub fn tapped(&self, r: Rect) -> bool {
        self.fired && self.up.is_some_and(|(a, b)| r.contains(a) && r.contains(b))
    }

    /// Where the press that ended this frame came up, if one did.
    pub fn released(&self) -> Option<Vec2> {
        self.up.filter(|_| self.fired).map(|(_, b)| b)
    }

    /// True while a press that went down in `r` is held over `r`.
    pub fn held(&self, r: Rect) -> bool {
        self.from.is_some_and(|a| r.contains(a) && r.contains(self.at))
    }

    /// How far the button `r` is pushed in, 0 at rest to 1, a little under
    /// 0 as it springs back.
    pub fn depth(&self, r: Rect) -> f32 {
        if self.held(r) {
            ease_out(self.age / SINK)
        } else if self.age < SPRING && self.up.is_some_and(|(a, b)| r.contains(a) && r.contains(b)) {
            let u = self.age / SPRING - 1.0;
            -u * u * (2.6 * u + 1.6)
        } else {
            0.0
        }
    }
}

/// Draws a button in `r` (`k` drawing units to the dp), pushed in by
/// `depth` (`Press::depth`). A disabled button is flat and grey and does
/// not move.
pub fn button(r: Rect, text: &str, kind: Kind, enabled: bool, depth: f32, k: f32) {
    let p = crate::cards_art::pal();
    let depth = if enabled { depth } else { 0.0 };
    let pushed = depth > 0.3;
    let radius = (14.0 * k).min(r.h / 2.0);
    let primary = enabled && kind == Kind::Primary;
    if primary {
        art::rrect(Rect::new(r.x, r.y + 2.0 * k, r.w, r.h), radius, p.accent_lip);
    }
    let s = 1.0 - 0.04 * depth;
    let c = r.center() + vec2(0.0, 2.0 * k * depth.max(0.0));
    let face = Rect::new(c.x - r.w * s / 2.0, c.y - r.h * s / 2.0, r.w * s, r.h * s);
    let (fill, ink) = match (enabled, kind) {
        (false, _) => (p.s2, p.text_off),
        (true, Kind::Primary) => (if pushed { p.accent_press } else { p.accent }, p.accent_ink),
        (true, Kind::Secondary) => (if pushed { p.s3 } else { p.s2 }, p.text_hi),
        (true, Kind::Danger) => (if pushed { p.s3 } else { p.s2 }, p.neg),
    };
    art::rrect(face, radius * s, fill);
    let size = ty::BODY * k * s;
    label(text, face.center().x, face.center().y + size * 0.36, size, face.w - 12.0 * k, 12.0 * k * s, ink, 0.5);
}

/// Drawing units to the dp at a card table on a fixed field: a field
/// unit, but never less than a CSS pixel.
pub fn field_k() -> f32 {
    (1.0 / view_scale()).max(1.0)
}

/// Text at `size` with its baseline at `y`, smaller to fit `room` but never
/// under `floor`, then cut with an ellipsis. `align` 0 puts its left edge
/// at `x`, 0.5 its middle, 1 its right edge. Returns the width drawn.
#[allow(clippy::too_many_arguments)]
pub fn label(s: &str, x: f32, y: f32, size: f32, room: f32, floor: f32, c: Color, align: f32) -> f32 {
    let size = table_ui::fit(s, size, room).max(floor);
    let cut;
    let text = if width(s, size) <= room + 0.5 {
        s
    } else {
        let mut t = String::new();
        for ch in s.chars() {
            t.push(ch);
            t.push('…');
            let over = width(&t, size) > room;
            t.pop();
            if over {
                t.pop();
                break;
            }
        }
        t.push('…');
        cut = t;
        cut.as_str()
    };
    let w = width(text, size);
    table_ui::put(text, x + (0.5 - align) * w, y, size, c);
    w
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_button_fires_when_let_go_over_it() {
        let b = Rect::new(0.0, 0.0, 100.0, 50.0);
        let mut p = Press::default();
        p.feed(0.016, vec2(10.0, 10.0), true, true);
        assert!(p.held(b) && !p.tapped(b));
        p.feed(0.04, vec2(12.0, 12.0), false, true);
        assert!(p.depth(b) > 0.5, "sinks while held");
        p.feed(0.016, vec2(12.0, 12.0), false, false);
        assert!(p.tapped(b) && !p.held(b));
        p.feed(0.016, vec2(12.0, 12.0), false, false);
        assert!(!p.tapped(b), "once");
        p.feed(1.0, vec2(12.0, 12.0), false, false);
        assert_eq!(p.depth(b), 0.0);
    }

    #[test]
    fn sliding_off_or_starting_elsewhere_does_not_fire() {
        let b = Rect::new(0.0, 0.0, 100.0, 50.0);
        let mut p = Press::default();
        p.feed(0.016, vec2(10.0, 10.0), true, true);
        p.feed(0.016, vec2(200.0, 10.0), false, false);
        assert!(!p.tapped(b) && p.released() == Some(vec2(200.0, 10.0)));
        p.feed(0.016, vec2(200.0, 10.0), true, true);
        p.feed(0.016, vec2(10.0, 10.0), false, false);
        assert!(!p.tapped(b));
        p.feed(0.016, vec2(10.0, 10.0), true, false);
        assert!(p.tapped(b));
        p.feed(0.016, vec2(10.0, 10.0), true, true);
        p.cancel();
        p.feed(0.016, vec2(10.0, 10.0), false, false);
        assert!(!p.tapped(b));
    }

    #[test]
    fn a_press_held_across_a_change_does_not_fire() {
        let b = Rect::new(0.0, 0.0, 100.0, 50.0);
        let mut p = Press::default();
        p.feed(0.016, vec2(10.0, 10.0), true, true);
        p.guard(1);
        p.feed(0.016, vec2(10.0, 10.0), false, false);
        p.guard(1);
        assert!(p.tapped(b), "the same context, from the first frame");
        p.feed(0.016, vec2(10.0, 10.0), true, true);
        p.guard(1);
        p.feed(0.016, vec2(10.0, 10.0), false, false);
        p.guard(2);
        assert!(!p.tapped(b), "the turn changed under the finger");
        p.feed(0.016, vec2(10.0, 10.0), true, false);
        p.guard(3);
        assert!(!p.tapped(b), "the state changed in the frame of the press");
    }
}
