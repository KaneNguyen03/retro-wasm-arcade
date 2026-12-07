//! The calm controls (Bàn Êm), drawn one way at every card table, entry
//! screen and in the hub: a button style and the press that drives it, a
//! flat surface for tiles and rows, and a small accent tag. A button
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
    on: Option<bool>,
    at: Vec2,
    up: Option<(Vec2, Vec2)>,
    fired: bool,
    down_age: f32,
    up_age: f32,
    ctx: Option<u64>,
}

impl Press {
    /// Takes one frame of pointer input.
    pub fn feed(&mut self, dt: f32, pointer: Vec2, pressed: bool, down: bool) {
        self.down_age += dt;
        self.up_age += dt;
        self.fired = false;
        self.at = pointer;
        if pressed {
            self.from = Some(pointer);
            self.on = None;
            self.down_age = 0.0;
        }
        if !down {
            if let Some(from) = self.from.take() {
                self.up = Some((from, pointer));
                self.fired = true;
                self.up_age = 0.0;
            }
        }
    }

    /// Forgets the press under way (the screen under it changed). A release
    /// it cancels does not spring back as if it had fired.
    pub fn cancel(&mut self) {
        if self.fired {
            self.up = None;
        }
        self.from = None;
        self.fired = false;
    }

    /// Ties the press to whether the button it went down on is on (`on`
    /// says which points are): a press whose button turns on or off before
    /// it is let go is dropped, so a grey button never fires because it
    /// turned on under the finger, and a tap on a grey button still reaches
    /// the game, to say why it is grey. Called like `guard`.
    pub fn track(&mut self, on: impl Fn(Vec2) -> bool) {
        let Some(from) = self.from.or(self.up.filter(|_| self.fired).map(|(a, _)| a)) else { return };
        match self.on {
            None => self.on = Some(on(from)),
            Some(was) if was != on(from) => self.cancel(),
            _ => {}
        }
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
            ease_out(self.down_age / SINK)
        } else if self.up_age < SPRING && self.up.is_some_and(|(a, b)| r.contains(a) && r.contains(b)) {
            let u = self.up_age / SPRING - 1.0;
            -u * u * (2.6 * u + 1.6)
        } else {
            0.0
        }
    }
}

/// Draws a button in `r` (`k` drawing units to the dp), pushed in by
/// `depth` (`Press::depth`). A disabled button is flat and grey and does
/// not move. `text` may hold shorter forms after a `\n`, tried in order
/// where the first does not fit (`label`).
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
    label(text, face.center().x, face.center().y + size * 0.36, size, face.w - 12.0 * k, FLOOR * k * s, ink, 0.5);
}

/// The smallest a button's label may be fitted to, in dp: 0.85 of the
/// label's size, never under 12.
pub const FLOOR: f32 = 0.85 * ty::BODY;

/// A flat surface (a tile, a card, a row): `fill` inside a 1 dp `edge`.
pub fn surface(r: Rect, radius: f32, fill: Color, edge: Color) {
    art::rrect(r, radius, edge);
    art::rrect(Rect::new(r.x + 1.0, r.y + 1.0, r.w - 2.0, r.h - 2.0), (radius - 1.0).max(0.0), fill);
}

/// A small accent pill such as New, its top-left at `x`, `y` (in dp).
/// Returns its width.
pub fn tag(x: f32, y: f32, text: &str) -> f32 {
    let p = crate::cards_art::pal();
    let size = ty::CAPTION;
    let (w, h) = (width(text, size) + 16.0, 21.0);
    art::rrect(Rect::new(x, y, w, h), h / 2.0, p.accent);
    table_ui::put(text, x + w / 2.0, y + h / 2.0 + size * 0.36, size, p.accent_ink);
    w
}

/// A ring round the button `r` (`k` drawing units to the dp): an action
/// chosen ahead, waiting for its turn. Drawn before the button.
pub fn armed(r: Rect, k: f32) {
    let p = crate::cards_art::pal();
    let g = 2.0 * k;
    art::rrect(Rect::new(r.x - g, r.y - g, r.w + 2.0 * g, r.h + 2.0 * k + 2.0 * g), (14.0 * k).min(r.h / 2.0) + g, p.accent);
}

/// Drawing units to the dp at a card table on a fixed field: a field
/// unit, but never less than a CSS pixel.
pub fn field_k() -> f32 {
    (1.0 / view_scale()).max(1.0)
}

/// Text at `size` with its baseline at `y`, smaller to fit `room` but never
/// under `floor`, then cut with an ellipsis. `s` may hold shorter forms
/// after a `\n` (a bet's words dropped before its amount): the first that
/// fits at `floor` is drawn, else the last. `align` 0 puts its left edge at
/// `x`, 0.5 its middle, 1 its right edge. Returns the width drawn.
pub fn label(s: &str, x: f32, y: f32, size: f32, room: f32, floor: f32, c: Color, align: f32) -> f32 {
    let s = pick(s, room, floor, width);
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

/// The first form of `s` (forms after a `\n`) that fits `room` at `floor`
/// by `measure`, else the last.
pub fn pick(s: &str, room: f32, floor: f32, measure: impl Fn(&str, f32) -> f32) -> &str {
    let mut forms = s.split('\n');
    let first = forms.next().unwrap_or("");
    std::iter::once(first).chain(forms).reduce(|fit, next| if measure(fit, floor) <= room + 0.5 { fit } else { next }).unwrap_or(first)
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
        assert_eq!(p.depth(b), 0.0, "a cancelled release does not spring");
    }

    #[test]
    fn a_grey_button_that_turns_on_under_the_finger_does_not_fire() {
        let b = Rect::new(0.0, 0.0, 100.0, 50.0);
        let mut p = Press::default();
        p.feed(0.016, vec2(10.0, 10.0), true, true);
        p.track(|_| false);
        p.feed(0.016, vec2(10.0, 10.0), false, true);
        p.track(|_| true);
        p.feed(0.016, vec2(10.0, 10.0), false, false);
        p.track(|_| true);
        assert!(!p.tapped(b) && p.depth(b) == 0.0, "the button came on before the release");
        p.feed(0.016, vec2(10.0, 10.0), true, true);
        p.track(|_| false);
        p.feed(0.016, vec2(10.0, 10.0), false, false);
        p.track(|_| false);
        assert!(p.tapped(b), "a tap on a button that stays grey reaches the game");
        p.feed(0.016, vec2(10.0, 10.0), true, false);
        p.track(|_| true);
        assert!(p.tapped(b), "so does a tap on one that is on");
        p.feed(0.05, vec2(300.0, 10.0), true, true);
        p.track(|_| true);
        p.cancel();
        assert!(p.depth(b) != 0.0, "dropping a new press elsewhere leaves the last spring alone");
    }

    #[test]
    fn a_label_drops_its_words_before_its_number() {
        let em = |s: &str, size: f32| s.chars().count() as f32 * size * 0.62;
        assert_eq!(pick("THEO 20 · 22%\nTHEO 20\n20", 200.0, 13.6, em), "THEO 20 · 22%");
        assert_eq!(pick("THEO 20 · 22%\nTHEO 20\n20", 68.0, 13.6, em), "THEO 20");
        assert_eq!(pick("TĂNG ĐẾN 10000\nTĂNG 10000\n10000", 68.0, 13.6, em), "10000");
        assert_eq!(pick("Mách nước", 40.0, 13.6, em), "Mách nước");
        assert!(FLOOR >= 12.0 && (FLOOR - 13.6).abs() < 1e-4);
    }
}
