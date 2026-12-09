//! The calm controls (Bàn Êm), drawn one way at every card table, entry
//! screen and in the hub: a button style and the press that drives it, a
//! flat surface for tiles and rows, and a small accent tag. A button
//! fires when the finger or mouse is let go over the button it went down
//! on; while held, its face sinks and shrinks a little, and springs back.

use crate::art::{self, ease_out};
use crate::common::{clampf, view_scale};
use crate::table_ui::{self, width};
use crate::theme::ty;
use crate::ui::{self, Icon, Taps};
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

/// A 44-unit icon button `r`: the icon on the background, on an s2 disc
/// while `held`.
pub fn icon_button(r: Rect, icon: Icon, held: bool) {
    let p = crate::cards_art::pal();
    if held {
        art::disc(r.center(), 18.0, p.s2);
    }
    ui::draw_icon(icon, r.center(), 20.0, p.text_hi, 0.0);
}

/// A 28-tall pill of `text` in `ink`, its right edge at `right`, centred on
/// `cy`, its digits tabular (`figures`). Returns where it is.
pub fn chip(right: f32, cy: f32, text: &str, ink: Color) -> Rect {
    let w = figures_width(text, ty::LABEL, width) + 24.0;
    let r = Rect::new(right - w, cy - 14.0, w, 28.0);
    art::rrect(r, 14.0, crate::cards_art::pal().s2);
    figures(text, r.center().x, cy + 5.0, ty::LABEL, ink);
    r
}

/// An amount as the card screens write it: thousands grouped the current
/// language's way ("5.010" in Vietnamese, "5,010" in English), a minus sign
/// (U+2212) under zero and, when `sign`, a plus over it.
pub fn num(n: i64, sign: bool) -> String {
    let digits = n.unsigned_abs().to_string();
    let sep = if crate::i18n::lang() == crate::i18n::Lang::Vi { '.' } else { ',' };
    let mut out = String::from(if n < 0 { "−" } else if sign && n > 0 { "+" } else { "" });
    for (i, d) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            out.push(sep);
        }
        out.push(d);
    }
    out
}

/// Text centred on `cx`, its baseline at `y`, with every digit in a cell as
/// wide as a zero (tabular figures), so an amount that changes stays put.
pub fn figures(s: &str, cx: f32, y: f32, size: f32, c: Color) {
    let cell = width("0", size);
    let mut x = cx - figures_width(s, size, width) / 2.0;
    for run in runs(s) {
        if run.starts_with(|ch: char| ch.is_ascii_digit()) {
            for i in 0..run.len() {
                table_ui::put(&run[i..i + 1], x + cell / 2.0, y, size, c);
                x += cell;
            }
        } else {
            let w = width(run, size);
            table_ui::put(run, x + w / 2.0, y, size, c);
            x += w;
        }
    }
}

/// How wide `figures` draws `s`, by `measure`.
pub fn figures_width(s: &str, size: f32, measure: impl Fn(&str, f32) -> f32) -> f32 {
    let cell = measure("0", size);
    runs(s).map(|run| if run.starts_with(|ch: char| ch.is_ascii_digit()) { cell * run.len() as f32 } else { measure(run, size) }).sum()
}

fn runs(s: &str) -> impl Iterator<Item = &str> {
    let mut rest = s;
    std::iter::from_fn(move || {
        let digit = rest.chars().next()?.is_ascii_digit();
        let (run, tail) = rest.split_at(rest.find(|ch: char| ch.is_ascii_digit() != digit).unwrap_or(rest.len()));
        rest = tail;
        Some(run)
    })
}

/// A bottom sheet over the whole window: at most 480 wide and, while its
/// rows can stay 44 tall, 85% of the window high; a `head` over rows of 44
/// to 56, the whole width. It does not move as it opens (only its scrim
/// fades in), so a row is always where it is drawn.
pub struct Sheet {
    pub panel: Rect,
    head: f32,
    row_h: f32,
}

impl Sheet {
    /// A sheet of `rows` rows under `head` for a `w` x `h` window whose
    /// bottom `bottom` is the safe area's.
    pub fn new(w: f32, h: f32, bottom: f32, head: f32, rows: usize) -> Sheet {
        let row_h = clampf((h * 0.85 - bottom - head - 8.0) / rows.max(1) as f32, 44.0, 56.0);
        let ph = head + rows as f32 * row_h + 8.0 + bottom;
        let pw = w.min(480.0);
        Sheet { panel: Rect::new((w - pw) / 2.0, h - ph, pw, ph), head, row_h }
    }

    /// Row `i`.
    pub fn row(&self, i: usize) -> Rect {
        Rect::new(self.panel.x, self.panel.y + self.head + i as f32 * self.row_h, self.panel.w, self.row_h)
    }

    /// The scrim over the `w` x `h` window, `rise` of the way in (0 to 1),
    /// then the sheet.
    pub fn draw(&self, w: f32, h: f32, rise: f32) {
        let p = crate::cards_art::pal();
        art::rect(0.0, 0.0, w, h, Color { a: p.scrim.a * rise, ..p.scrim });
        let r = self.panel;
        for (dy, grow, a) in [(-2.0, 4.0, 0.18), (-6.0, 10.0, 0.08)] {
            art::rrect(Rect::new(r.x - grow, r.y + dy - grow, r.w + 2.0 * grow, r.h + 24.0 + grow), 24.0 + grow, Color { a: a * rise, ..BLACK });
        }
        art::rrect(Rect::new(r.x, r.y, r.w, r.h + 24.0), 24.0, p.s1);
    }

    /// A press that started and ended off the sheet: it closes.
    pub fn outside(&self, taps: &Taps) -> bool {
        taps.enabled && taps.released && !taps.dragged && taps.start.is_some_and(|s| !self.panel.contains(s)) && !self.panel.contains(taps.pos)
    }
}

/// A sheet's row `r`: an icon and a label in `ink`; s2 while `held`.
pub fn row(r: Rect, icon: Icon, text: &str, ink: Color, held: bool) {
    if held {
        art::rect(r.x, r.y, r.w, r.h, crate::cards_art::pal().s2);
    }
    ui::draw_icon(icon, vec2(r.x + 30.0, r.center().y), 20.0, ink, 0.0);
    label(text, r.x + 56.0, r.center().y + 6.0, ty::BODY, r.w - 136.0, FLOOR, ink, 0.0);
}

/// An on/off switch at the right end of the row `r`.
pub fn switch(r: Rect, on: bool) {
    let p = crate::cards_art::pal();
    let t = Rect::new(r.right() - 64.0, r.center().y - 12.0, 44.0, 24.0);
    art::rrect(t, 12.0, if on { p.accent } else { p.s3 });
    art::disc(vec2(if on { t.right() - 12.0 } else { t.x + 12.0 }, t.center().y), 9.0, p.text_hi);
}

/// Seconds a toast stays up.
pub const TOAST: f32 = 2.4;

/// How much of a toast shows `age` seconds after it came: in over a
/// quarter second, out over the last 0.3.
pub fn toast_fade(age: f32) -> f32 {
    ease_out((age / 0.25).min(1.0)) * clampf((TOAST - age) / 0.3, 0.0, 1.0)
}

/// A short message on an s2 plate, centred on `x` with its bottom at `y`, at
/// most `room` wide, `age` seconds after it came.
pub fn toast(x: f32, y: f32, room: f32, msg: &str, age: f32) {
    let k = toast_fade(age);
    if k <= 0.0 {
        return;
    }
    let p = crate::cards_art::pal();
    let w = (width(msg, ty::LABEL) + 32.0).min(room);
    let r = Rect::new(x - w / 2.0, y - 44.0 + (1.0 - k) * 12.0, w, 44.0);
    art::rrect(Rect::new(r.x, r.y + 3.0, r.w, r.h), 22.0, Color { a: 0.25 * k, ..BLACK });
    art::rrect(r, 22.0, Color { a: k, ..p.s2 });
    label(msg, r.center().x, r.center().y + 5.0, ty::LABEL, r.w - 24.0, ty::CAPTION, Color { a: k, ..p.text_hi }, 0.5);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_sheet_fits_every_window_and_its_rows_stay_targets() {
        for (w, h) in [(320.0, 568.0), (360.0, 640.0), (390.0, 844.0), (412.0, 915.0), (844.0, 390.0), (740.0, 300.0), (1100.0, 700.0), (1440.0, 900.0)] {
            for bottom in [0.0, 21.0, 34.0] {
                for (head, rows) in [(36.0, 4), (0.0, 4), (84.0, 1)] {
                    let s = Sheet::new(w, h, bottom, head, rows);
                    let p = s.panel;
                    assert!(p.x >= 0.0 && p.right() <= w + 0.01 && p.w <= 480.0 && p.w >= w.min(480.0) - 0.01, "{w}x{h}: {p:?}");
                    assert!((p.bottom() - h).abs() < 0.01 && p.y >= h * 0.15 - 0.01, "{w}x{h}: {p:?} is not a bottom sheet in reach");
                    for i in 0..rows {
                        let r = s.row(i);
                        assert!((44.0..=56.0).contains(&r.h) && r.w >= 200.0, "{w}x{h}: row {i} {r:?}");
                        assert!(r.y >= p.y + head - 0.01 && r.bottom() <= h - bottom + 0.01, "{w}x{h}: row {i} {r:?} out of {p:?}");
                        assert!(i == 0 || r.y >= s.row(i - 1).bottom() - 0.01);
                    }
                }
            }
        }
    }

    #[test]
    fn a_toast_fades_in_stays_and_fades_out() {
        assert_eq!(toast_fade(0.0), 0.0);
        assert!((toast_fade(1.0) - 1.0).abs() < 1e-6);
        let late = toast_fade(TOAST - 0.15);
        assert!(late > 0.0 && late < 1.0);
        assert_eq!(toast_fade(TOAST), 0.0);
    }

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

    #[test]
    fn an_amount_is_grouped_the_languages_way_with_a_true_minus() {
        use crate::i18n::{set_lang, Lang};
        set_lang(Lang::Vi);
        assert_eq!(num(5010, false), "5.010");
        assert_eq!(num(-1_234_567, false), "−1.234.567");
        assert_eq!(num(40, true), "+40");
        set_lang(Lang::En);
        assert_eq!(num(5010, false), "5,010");
        assert_eq!(num(-20, true), "−20");
        assert_eq!((num(0, true), num(999, false), num(1000, true)), ("0".into(), "999".into(), "+1,000".into()));
        assert_eq!(num(i64::MIN, false), "−9,223,372,036,854,775,808");
        assert!(num(-1000, true).chars().all(crate::common::drawable));
    }

    #[test]
    fn digits_take_equal_cells_so_an_amount_does_not_shift() {
        let em = |s: &str, size: f32| s.chars().map(|c| if c == '1' { 0.4 } else { 0.7 }).sum::<f32>() * size;
        assert_eq!(figures_width("1.111", 10.0, em), figures_width("8.888", 10.0, em));
        assert!((figures_width("Pot 1.000", 10.0, em) - (em("Pot ", 10.0) + 4.0 * 7.0 + em(".", 10.0))).abs() < 1e-4);
    }
}
