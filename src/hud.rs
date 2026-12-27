//! The in-game screen around the field: where the HUD, the touch pad, the
//! field and the status panel go for a window of `w` x `h` hub units, the
//! touch pad itself, and the status panel (lives, time, goal, drawn large
//! beside or under the field).
//!
//! Two arrangements:
//! - **Bar**: a HUD bar across the top (back, title, score, pause).
//!   Upright phones and tablets put the field at the top of what is left and
//!   the status panel under it; wide windows put the panel beside the field.
//! - **Columns**: a phone on its side (short and wide). The HUD moves into a
//!   column on each side, so the field gets the full height; with the pad,
//!   the stick rests low in the left column and the action button low in
//!   the right, so nothing is drawn over the field. There the [`Camera`]
//!   can zoom the field in and follow a point on it.
//!
//! A card table (`Chrome::Table`) has none of them: an app bar across the
//! top (`Layout::bar`, `app_bar`) with its ⋯ and leave sheets, and the field
//! right under it.

use crate::art::{self, tint};
use crate::common::*;
use crate::games::Stat;
use crate::i18n::{tr, S};
use crate::kit;
use crate::sound::{self, Setting};
use crate::theme::{ty, CHROME};
use crate::ui::{self, size, Icon, Insets, Taps};
use macroquad::prelude::*;
use std::f32::consts::TAU;

/// Height of the in-game bar under the safe area.
pub const HUD_BAR: f32 = 56.0;
pub const GAP: f32 = 10.0;
/// Width of each side column on a phone on its side (before tablet scaling).
const COLUMN: f32 = 124.0;
/// A window whose short side is under this is a phone's: on its side it gets
/// side columns, not a bar ([`phone`]).
const SHORT: f32 = 480.0;

/// How far the thumb must lead on the other axis before the stick turns to
/// it (about 52 degrees from the axis held), so a thumb on the line between
/// two directions does not flicker the heading, and a turn acts at once.
pub const TURN_LEAD: f32 = 1.3;

const STICK_ZONE: f32 = 0.45;
const DEAD: f32 = 0.2;
const FIRST_DEAD: f32 = 0.3;
const LEASH: f32 = 0.5;
const REACH: f32 = 1.4;
/// The most stats a game with the pad may give (`ArcadeGame::hud_stats`):
/// on a phone on its side the left column keeps room for them in full rows
/// above the stick's ring.
pub const PAD_STATS: usize = 2;
const STATUS_ROOM: f32 = PAD_STATS as f32 * 64.0 + 12.0;
// Android's system Back is a swipe in from the screen's side edge:
// https://developer.android.com/develop/ui/views/touch-and-input/gestures/gesturenav
const EDGE: f32 = 24.0;

/// Whether a window of `w` x `h` hub units is a phone's, upright or on its
/// side.
pub fn phone(w: f32, h: f32) -> bool {
    w.min(h) < SHORT
}

/// Geometry of the on-screen controls: a stick that takes a thumb coming
/// down anywhere in `zone`, and the action button.
pub struct Pad {
    pub zone: Rect,
    pub stick_radius: f32,
    /// The centres the stick's ring may take: under the thumb as far as it
    /// can, and at rest the middle of the bottom edge.
    pub ring: Rect,
    /// Whether the ring is drawn at rest too (in a phone's column), or only
    /// under a thumb.
    pub rests: bool,
    pub action: Vec2,
    pub action_radius: f32,
}

/// A finger on the screen: its touch id, where it is, and whether it came
/// down this frame.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Contact {
    pub id: u64,
    pub at: Vec2,
    pub fresh: bool,
}

/// The stick from frame to frame: the touch holding it, the point the
/// thumb's lean is measured from, where the thumb is, and the direction
/// they give.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Stick {
    pub touch: Option<u64>,
    pub centre: Vec2,
    pub thumb: Vec2,
    pub dir: (i32, i32),
}

impl Pad {
    /// Returns the pad and the play area left over once the pad has its room.
    /// Sizes are in CSS pixels, a little larger on tablets.
    pub fn place(w: f32, h: f32, portrait: bool, area: Rect, inset: Insets) -> (Pad, Rect) {
        let k = clampf(w.min(h) / 390.0, 1.0, 1.6);
        if portrait {
            let strip = 150.0 * k;
            let y = h - inset.bottom - 76.0 * k;
            let bottom = h - inset.bottom - strip;
            let zone = Rect::new(inset.left + EDGE, bottom, w / 2.0 - inset.left - EDGE, strip);
            let pad = Pad {
                zone,
                stick_radius: 58.0 * k,
                ring: zone,
                rests: false,
                action: vec2(w - inset.right - 72.0 * k, y),
                action_radius: 46.0 * k,
            };
            (pad, Rect::new(area.x, area.y, area.w, (bottom - area.y).max(40.0)))
        } else {
            let strip = COLUMN * k;
            let zone = Rect::new(inset.left + EDGE, area.y, w * STICK_ZONE - inset.left - EDGE, h - inset.bottom - area.y);
            let pad = Pad {
                zone,
                stick_radius: 52.0 * k,
                ring: zone,
                rests: false,
                action: vec2(w - inset.right - strip / 2.0, h - inset.bottom - 96.0 * k),
                action_radius: 42.0 * k,
            };
            let left = (inset.left + strip).max(area.x);
            let right = (w - inset.right - strip).min(area.right());
            (pad, Rect::new(left, area.y, right - left, area.h))
        }
    }

    fn columns(left: Rect, right: Rect, top: f32, w: f32, k: f32) -> Pad {
        let r = (52.0 * k).min(left.w / 2.0 - 10.0);
        let rest = left.bottom() - 10.0 - r;
        let high = rest.min(top + STATUS_ROOM + 8.0 + r);
        Pad {
            zone: Rect::new(left.x + EDGE, top, (w * STICK_ZONE).max(left.right()) - left.x - EDGE, left.bottom() - top),
            stick_radius: r,
            ring: Rect::new(left.center().x, high, 0.0, rest - high),
            rests: true,
            action: vec2(right.center().x, rest),
            action_radius: (46.0 * k).min(right.w / 2.0 - 8.0),
        }
    }

    /// Where the stick's ring is drawn: as near the point the thumb's lean
    /// is measured from as `ring` allows, or at rest.
    pub fn base(&self, stick: &Stick) -> Vec2 {
        let r = self.ring;
        match stick.touch {
            Some(_) => vec2(clampf(stick.centre.x, r.x, r.right()), clampf(stick.centre.y, r.y, r.bottom())),
            None => vec2(r.center().x, r.bottom()),
        }
    }

    /// Moves the `stick` with the `contacts` and returns whether the action
    /// button is held. A touch coming down (in its first frame) in the zone
    /// where `free` takes the stick, measured from where it came down;
    /// sliding gives the larger axis, a turn away from the direction held
    /// waiting for the thumb to lead by [`TURN_LEAD`]. The point it is
    /// measured from follows the thumb [`LEASH`] radii behind, so a turn or
    /// a reversal is a short slide however far the thumb went. Back in the
    /// middle the direction held stays; lifting the thumb lets the stick go.
    pub fn read(&self, contacts: &[Contact], stick: &mut Stick, free: impl Fn(Vec2) -> bool) -> bool {
        match stick.touch.and_then(|id| contacts.iter().find(|c| c.id == id)) {
            Some(c) => {
                let off = c.at - stick.centre;
                stick.centre += off - off.clamp_length_max(self.stick_radius * LEASH);
                stick.thumb = c.at;
            }
            None => {
                let down = contacts.iter().find(|c| c.fresh && self.zone.contains(c.at) && free(c.at));
                *stick = down.map_or(Stick::default(), |c| Stick { touch: Some(c.id), centre: c.at, thumb: c.at, dir: (0, 0) });
            }
        }
        let (was, v) = (stick.dir, stick.thumb - stick.centre);
        let lead = |held: i32| if held != 0 { TURN_LEAD } else { 1.0 };
        let dead = if was == (0, 0) { FIRST_DEAD } else { DEAD };
        stick.dir = if v.length() <= self.stick_radius * dead {
            was
        } else if v.x.abs() * lead(was.0) > v.y.abs() * lead(was.1) {
            (v.x.signum() as i32, 0)
        } else {
            (0, v.y.signum() as i32)
        };
        contacts.iter().any(|c| Some(c.id) != stick.touch && self.on_button(c.at))
    }

    /// Whether `p` is on the action button. The stick's zone lets a press
    /// through to the field.
    pub fn on_button(&self, p: Vec2) -> bool {
        p.distance(self.action) < self.action_radius * REACH
    }

    /// Draws the stick's ring (near the thumb while one holds it, and at
    /// rest if it `rests`), its arrow for the direction held lit and its knob
    /// leaning as far as the thumb leads, and the action button, lit while
    /// `action` is held, with `icon`'s drawing (given its centre and radius;
    /// false if it drew nothing) or else `label`.
    pub fn draw(&self, stick: &Stick, action: bool, label: &str, icon: impl Fn(Vec2, f32) -> bool) {
        let p = CHROME;
        let (c, r) = (self.base(stick), self.stick_radius);
        let held = stick.touch.is_some();
        if held || self.rests {
            self.draw_stick(stick, c, r, held);
        }

        let (c, r) = (self.action, self.action_radius);
        art::disc(c, r, if action { p.accent } else { alpha(p.line, 0.85) });
        art::disc(c, r - if action { 2.0 } else { 1.0 }, if action { p.accent_soft } else { alpha(if label.is_empty() { p.s1 } else { p.s2 }, 0.8) });
        if !icon(c, r) {
            kit::label(label, c.x, c.y + ty::BODY * 0.36, ty::BODY, r * 1.6, ty::META, p.text_hi, 0.5);
        }
    }

    fn draw_stick(&self, stick: &Stick, c: Vec2, r: f32, held: bool) {
        let p = CHROME;
        art::disc(c, r, alpha(p.s2, if held { 0.5 } else { 0.35 }));
        art::Frame::at(c).arc(0.0, 0.0, r - 1.5, 3.0, 0.0, TAU, alpha(p.text_hi, if held { 0.6 } else { 0.35 }));
        for (d, turn) in [((1, 0), 0.0), ((0, 1), TAU / 4.0), ((-1, 0), TAU / 2.0), ((0, -1), TAU * 0.75)] {
            let f = art::Frame::new(c, turn, r);
            f.tri((0.86, 0.0), (0.62, -0.18), (0.62, 0.18), if d == stick.dir { p.accent } else { alpha(p.text_hi, 0.45) });
        }
        let lean = (stick.thumb - stick.centre) / (r * LEASH);
        let knob = c + lean.clamp_length_max(1.0) * r * 0.5;
        art::disc(knob, r * 0.4, alpha(if stick.dir == (0, 0) { p.s3 } else { p.text_mid }, if held { 0.85 } else { 0.6 }));
    }
}

/// How much larger than the whole field fits the [`Camera`] draws it, zoomed
/// in: Bomb Factory's tiles from 43 to 61 CSS px at 844x390, about 9.5
/// columns by 6.4 rows of its 13 by 9.
pub const ZOOM: f32 = 1.4;
const FOLLOW: f32 = 12.0;
const ZOOM_SECONDS: f32 = 0.35;

/// The view of the field on a phone on its side: the whole field, or
/// [`ZOOM`] times larger following a point on it (`ArcadeGame::focus`),
/// never showing past the field's edges.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Camera {
    centre: Vec2,
    zoom: f32,
}

impl Camera {
    /// Moves over `dt` toward `focus`, zooming in, or back out to the whole
    /// `size` field (`None`), as drawn in `view`. Under reduced motion
    /// (`calm`) it cuts instead: the zoom at once, and the view along an
    /// axis only once `focus` is a quarter of a view off its middle.
    pub fn follow(&mut self, focus: Option<Vec2>, size: Vec2, view: Rect, dt: f32, calm: bool) {
        let fit = fit(size, view);
        if !fit.is_finite() || fit <= 0.0 {
            return;
        }
        let goal = if focus.is_some() { 1.0 } else { 0.0 };
        let zoom = if calm { goal } else { self.zoom + (goal - self.zoom).clamp(-dt / ZOOM_SECONDS, dt / ZOOM_SECONDS) };
        let seen = view.size() / (fit * ZOOM);
        let target = clamp_centre(focus.unwrap_or(size / 2.0), seen, size);
        let at = focus.unwrap_or(target);
        let cut = |c: f32, at: f32, to: f32, seen: f32| if zoom != self.zoom || (at - c).abs() > seen / 4.0 { to } else { c };
        self.centre = match (calm, self.zoom) {
            (true, _) => vec2(cut(self.centre.x, at.x, target.x, seen.x), cut(self.centre.y, at.y, target.y, seen.y)),
            (false, z) if z == 0.0 => target,
            (false, _) if ((target - self.centre) * fit * ZOOM).length() < 0.25 => target,
            (false, _) => self.centre + (target - self.centre) * (1.0 - (-FOLLOW * dt).exp()),
        };
        self.zoom = zoom;
    }

    /// Where the `size` field falls when drawn in `view`: its whole
    /// rectangle, which reaches past `view` (which clips it) when zoomed.
    pub fn place(&self, size: Vec2, view: Rect) -> Rect {
        let fit = fit(size, view);
        if !fit.is_finite() || fit <= 0.0 {
            return Rect::new(view.x, view.y, size.x, size.y);
        }
        let e = self.zoom * self.zoom * (3.0 - 2.0 * self.zoom);
        let k = fit * (1.0 + (ZOOM - 1.0) * e);
        let centre = clamp_centre(size / 2.0 + (self.centre - size / 2.0) * e, view.size() / k, size);
        let origin = view.center() - centre * k;
        Rect::new(origin.x, origin.y, size.x * k, size.y * k)
    }
}

fn fit(size: Vec2, view: Rect) -> f32 {
    (view.w / size.x).min(view.h / size.y)
}

fn clamp_centre(c: Vec2, seen: Vec2, size: Vec2) -> Vec2 {
    let axis = |c: f32, seen: f32, size: f32| if seen >= size { size / 2.0 } else { clampf(c, seen / 2.0, size - seen / 2.0) };
    vec2(axis(c.x, seen.x, size.x), axis(c.y, seen.y, size.y))
}

/// Where everything around the field goes.
pub struct Layout {
    /// HUD in two side columns (a phone on its side) rather than a bar.
    pub columns: Option<(Rect, Rect)>,
    /// Bottom of the HUD bar; the top of the safe area with columns.
    pub hud_h: f32,
    pub menu: Rect,
    pub pause: Rect,
    /// The score pill (score and best), at its widest.
    pub pill: Rect,
    /// Where the title starts, and how wide it may be (0: no title).
    pub title: Vec2,
    pub title_room: f32,
    /// Room for the field.
    pub area: Rect,
    pub pad: Option<Pad>,
    pub portrait: bool,
}

impl Layout {
    pub fn new(w: f32, h: f32, inset: Insets, with_pad: bool) -> Layout {
        let portrait = h > w;
        let b = ui::MIN_TARGET;
        if !portrait && phone(w, h) {
            let k = clampf(w.min(h) / 390.0, 1.0, 1.6);
            let col_w = COLUMN * k;
            let top = inset.top;
            let tall = h - inset.top - inset.bottom;
            let left = Rect::new(inset.left, top, col_w, tall);
            let right = Rect::new(w - inset.right - col_w, top, col_w, tall);
            let menu = Rect::new(left.x + 10.0, top + 8.0, b, b);
            let pause = Rect::new(right.right() - 10.0 - b, top + 8.0, b, b);
            let pill = Rect::new(right.x + 10.0, menu.bottom() + 10.0, col_w - 20.0, 52.0);
            let area = Rect::new(left.right() + 6.0, top + 8.0, right.x - left.right() - 12.0, tall - 16.0);
            return Layout {
                columns: Some((left, right)),
                hud_h: top,
                menu,
                pause,
                pill,
                title: vec2(menu.right() + 8.0, 0.0),
                title_room: 0.0,
                area: if with_pad { Rect::new(left.right(), top, right.x - left.right(), tall) } else { area },
                pad: with_pad.then(|| Pad::columns(left, right, menu.bottom() + 12.0, w, k)),
                portrait,
            };
        }
        let hud_h = inset.top + HUD_BAR;
        let bar_y = inset.top + (HUD_BAR - b) / 2.0;
        let menu = Rect::new(inset.left + 8.0, bar_y, b, b);
        let pause = Rect::new(w - inset.right - 8.0 - b, bar_y, b, b);
        let pill = Rect::new(pause.x - 8.0, bar_y, 0.0, 44.0);
        let mut area = Rect::new(inset.left + GAP, hud_h + GAP, w - inset.left - inset.right - GAP * 2.0, h - hud_h - inset.bottom - GAP * 2.0);
        let pad = with_pad.then(|| {
            let (pad, rest) = Pad::place(w, h, portrait, area, inset);
            area = rest;
            pad
        });
        Layout {
            columns: None,
            hud_h,
            menu,
            pause,
            pill,
            title: vec2(menu.right() + 10.0, inset.top),
            title_room: 1.0,
            area,
            pad,
            portrait,
        }
    }

    /// A card table's (`Chrome::Table`): the app bar across the top, the
    /// field right under it.
    pub fn bar(w: f32, h: f32, inset: Insets) -> Layout {
        let bar = crate::table::bar(vec2(w, h));
        let b = ui::MIN_TARGET;
        let hud_h = inset.top + bar;
        let y = inset.top + ((bar - b) / 2.0).max(0.0);
        let menu = Rect::new(inset.left + 6.0, y, b, b);
        let pause = Rect::new(w - inset.right - 6.0 - b, y, b, b);
        Layout {
            columns: None,
            hud_h,
            menu,
            pause,
            pill: Rect::new(pause.x - 10.0, inset.top + (bar - 28.0) / 2.0, 0.0, 28.0),
            title: vec2(menu.right() + 6.0, inset.top),
            title_room: 1.0,
            area: Rect::new(inset.left + 4.0, hud_h + 4.0, w - inset.left - inset.right - 8.0, h - hud_h - inset.bottom - 8.0),
            pad: None,
            portrait: h > w,
        }
    }

    /// The field's rectangle for a field of `size` units: as large as fits,
    /// at the top of the area on an upright screen, centred otherwise.
    /// `reserve_status` keeps a band for the status panel under an upright
    /// field; a card table (`Chrome::Table`) has no panel and takes it.
    pub fn field_with(&self, size: Vec2, reserve_status: bool) -> Rect {
        let a = self.area;
        let mut k = (a.w / size.x).min(a.h / size.y);
        if self.portrait && reserve_status {
            // Keep a band for the status panel under the field (and clear of
            // the pad's reach), if that costs the field at most a fifth of
            // its size.
            let reserve = 124.0;
            let kept = (a.w / size.x).min((a.h - reserve) / size.y);
            if a.h - size.y * k < reserve && kept >= k * 0.8 {
                k = kept;
            }
        }
        let (fw, fh) = (size.x * k, size.y * k);
        let y = if self.portrait { a.y } else { a.y + (a.h - fh) / 2.0 };
        Rect::new(a.x + (a.w - fw) / 2.0, y, fw, fh)
    }

    /// Whether `p` is on the HUD (a press there is not a press on the
    /// field). In side columns only the controls, the score and the status
    /// panel count, so a drag or tap that strays into a column still plays.
    pub fn on_hud(&self, p: Vec2, status: Option<Rect>) -> bool {
        if self.columns.is_none() {
            return p.y < self.hud_h;
        }
        let pill = Rect::new(self.pill.x, self.pill.y, self.pill.w.max(1.0), self.pill.h);
        [self.menu, self.pause, pill].iter().chain(status.as_ref()).any(|r| r.contains(p))
    }

    /// Where the status panel goes for `items` stats, and whether it is a
    /// column (true) or a row: under the field on an upright screen, beside
    /// it on a wide one, in the left column on a phone on its side. `None`
    /// when there is no room; the HUD bar then shows the status as a line.
    pub fn status(&self, field: Rect, items: usize) -> Option<(Rect, bool)> {
        if items == 0 {
            return None;
        }
        // The bezel takes 6 around the field.
        let row_h = 52.0;
        if let Some((left, _)) = self.columns {
            // In the left column (above the stick's ring): rows of 64, down
            // to 30 (name and value on one line, see `draw_stat`).
            let top = self.menu.bottom() + 12.0;
            let bottom = self.pad.as_ref().map_or(left.bottom() - 8.0, |p| p.ring.y - p.stick_radius - 8.0);
            let h = (bottom - top).min(items as f32 * 64.0 + 12.0);
            if h >= items as f32 * COMPACT_ROW + 12.0 {
                return Some((Rect::new(left.x + 8.0, top, left.w - 16.0, h), true));
            }
            // A very short window: right of the field, inside the play area.
            let x = field.right() + 6.0 + 10.0;
            let room = self.area.right() - x;
            let h = items as f32 * COMPACT_ROW + 12.0;
            return (room >= SIDE_PANEL - 12.0).then(|| (Rect::new(x, self.area.y, room.min(140.0), h), true));
        }
        if self.portrait {
            let top = field.bottom() + 6.0 + 12.0;
            let bottom = self.pad.as_ref().map_or(self.area.bottom(), |p| self.area.bottom().min(p.zone.y - 6.0));
            let h = (bottom - top).min(120.0);
            return (h >= 68.0).then(|| Rect::new(field.x - 6.0, top, field.w + 12.0, h)).map(|r| (r, false));
        }
        let room = field.x - 6.0 - 16.0 - self.area.x;
        if room >= 140.0 {
            let w = room.min(200.0);
            let h = (items as f32 * (row_h + 12.0) + 12.0).min(field.h + 12.0);
            return Some((Rect::new(field.x - 6.0 - 16.0 - w, field.y - 6.0, w, h), true));
        }
        None
    }
}

/// The name of a stat, as its label in the panel.
fn stat_name(stat: &Stat) -> &'static str {
    match *stat {
        Stat::Stage(s, _) | Stat::Count(s, _) | Stat::Robots { name: s, .. } => tr(s),
        Stat::Lives(_) => tr(S::Lives),
        Stat::Time { .. } => tr(S::Time),
        Stat::Goal { .. } => tr(S::Goal),
    }
}

/// Width of the status panel beside the field when the side column has no
/// room for it.
const SIDE_PANEL: f32 = 96.0;

/// Smallest row of the status column: the name and the value side by side.
const COMPACT_ROW: f32 = 30.0;

/// Seconds left at which a countdown turns red.
const LOW_TIME: f32 = 10.0;

/// The status panel: each stat with its name over a large value; lives as
/// hearts, a countdown that turns red in its last seconds, the goal as a
/// bar. `column` stacks them; otherwise they sit side by side.
pub fn status_panel(r: Rect, column: bool, stats: &[Stat], clock: f32) {
    kit::surface(r, 14.0, CHROME.s1, CHROME.line);
    let n = stats.len().max(1) as f32;
    // The goal (a number pair and a bar) gets a wider cell in a row.
    let weight = |s: &Stat| match s {
        Stat::Goal { .. } => 1.5,
        Stat::Robots { .. } => 2.2,
        _ => 1.0,
    };
    let total: f32 = stats.iter().map(weight).sum();
    let mut x = r.x + 8.0;
    let mut y = r.y + 6.0;
    for (i, stat) in stats.iter().enumerate() {
        let cell = if column {
            let ch = (r.h - 12.0) / n;
            Rect::new(r.x + 12.0, y, r.w - 24.0, ch)
        } else {
            let cw = (r.w - 16.0) * weight(stat) / total;
            Rect::new(x, r.y + 6.0, cw, r.h - 12.0)
        };
        if i > 0 {
            if column {
                art::rect(cell.x, cell.y, cell.w, 1.0, CHROME.line);
            } else {
                art::rect(cell.x, cell.y + 8.0, 1.0, cell.h - 16.0, CHROME.line);
            }
        }
        draw_stat(stat, cell, column, clock);
        x += cell.w;
        y += cell.h;
    }
}

fn draw_stat(stat: &Stat, c: Rect, column: bool, clock: f32) {
    let p = CHROME;
    let pad = if column { 0.0 } else { 10.0 };
    let (lx, room) = (c.x + pad, c.w - pad * 2.0);
    let name = stat_name(stat);
    // A short row (a small phone on its side): the name, then the value on
    // the same line.
    let inline = column && c.h < 48.0;
    let split = room * 0.58;
    let name_room = if inline { split - 4.0 } else { room };
    let (name, label_size) = ui::fitted(name, size::LABEL, name_room);
    let label_y = if inline { c.center().y + 5.0 } else { c.y + if column { 19.0 } else { 22.0 } };
    text(&name, lx, label_y, label_size, p.text_mid);
    // The value fills what is left under the label: up to 30 px in a
    // column, 38 in a row; 18 beside the name.
    let (lx, room, vs, vy) = if inline {
        (lx + split, room - split, 18.0, c.center().y + 7.0)
    } else {
        let vs = clampf(c.bottom() - label_y - if column { 8.0 } else { 18.0 }, 18.0, if column { 30.0 } else { 38.0 });
        (lx, room, vs, label_y + 6.0 + vs * 0.9)
    };
    match *stat {
        Stat::Lives(n) => {
            let r = (vs * 0.36).min(11.0);
            let step = r * 2.6;
            if n as f32 * step <= room && n <= 6 {
                for i in 0..n {
                    heart(vec2(lx + r * 1.2 + i as f32 * step, vy - vs * 0.32), r, p.neg);
                }
            } else {
                heart(vec2(lx + r * 1.2, vy - vs * 0.32), r, p.neg);
                label(format_args!("x{n}"), |s| text(s, lx + r * 2.8, vy, ui::fit_number(s, vs, room - r * 2.8), p.text_hi));
            }
            if n == 0 {
                label(format_args!("0"), |s| text(s, lx, vy, vs, p.neg));
            }
        }
        Stat::Time { secs, down } => {
            let low = down && secs <= LOW_TIME && secs > 0.0;
            let beat = if low && !calm() { 1.0 + 0.1 * (clock * 9.0).sin().abs() } else { 1.0 };
            let color = if low || (down && secs <= 0.0) { p.neg } else { p.text_hi };
            label(format_args!("{}s", fixed(secs.max(0.0).ceil(), 0)), |s| {
                let fs = ui::fit_number(s, vs, room);
                text_scaled(s, lx + text_width(s, fs) / 2.0, vy, fs * beat, fs, color)
            });
        }
        Stat::Goal { score, target } => {
            let reached = score >= target;
            let color = if reached { p.pos } else { p.gold };
            let vs = vs.min(26.0);
            label(format_args!("{score} / {target}"), |s| text(s, lx, vy, ui::fit_number(s, vs, room), color));
            let bar = Rect::new(lx, vy + 6.0, room, 6.0);
            if bar.bottom() <= c.bottom() + 2.0 {
                art::rrect(bar, 3.0, p.s3);
                let k = (score as f32 / target.max(1) as f32).min(1.0);
                if k > 0.0 {
                    art::rrect(Rect::new(bar.x, bar.y, (bar.w * k).max(6.0), bar.h), 3.0, color);
                }
            }
        }
        Stat::Stage(_, n) | Stat::Count(_, n) => {
            label(format_args!("{n}"), |s| text(s, lx, vy, ui::fit_number(s, vs, room), p.text_hi));
        }
        Stat::Robots { count, out, .. } if inline => {
            let standing = (1..=count).filter(|s| out & 1 << s == 0).count();
            label(format_args!("{standing}"), |s| text(s, lx, vy, ui::fit_number(s, vs, room), p.text_hi));
        }
        Stat::Robots { count, out, .. } => robots(count, out, Rect::new(lx, label_y + 6.0, room, c.bottom() - label_y - 6.0)),
    }
}

/// The rivals of seats 1 to `count` side by side in `r`: Bomb Factory's
/// animal of each seat on its seat colour over the animal's name; dimmed,
/// the name struck through, once knocked out (bit `seat` of `out`).
fn robots(count: u8, out: u8, r: Rect) {
    let p = CHROME;
    let w = r.w / f32::from(count.max(1));
    let radius = clampf((r.h - size::LABEL * 1.6) / 2.4, 7.0, 13.0).min(w / 2.0 - 4.0);
    for seat in 1..=count {
        let gone = out & 1 << seat != 0;
        let c = vec2(r.x + w * (f32::from(seat) - 0.5), r.y + radius + 5.0);
        crate::games::bomb_factory::avatar(c, radius, seat, gone);
        let (name, fs) = ui::fitted(crate::games::bomb_factory::seat_name(seat), size::LABEL, w - 6.0);
        let y = c.y + radius + 6.0 + fs;
        text_center(&name, c.x, y, fs, if gone { p.text_low } else { p.text_hi });
        if gone {
            let half = text_width(&name, fs) / 2.0 + 2.0;
            art::rect(c.x - half, y - fs * 0.36, half * 2.0, 1.5, p.text_low);
        }
    }
}

/// What a tap on a card table's sheet asks for.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Asked {
    Nothing,
    Close,
    Leave,
    Restart,
}

/// A card table's app bar (`Layout::bar`): back, the game's `name` with
/// `line` under it, the session's `chip`, and ⋯. Returns whether back and
/// ⋯ were tapped.
pub fn app_bar(taps: &Taps, lay: &Layout, name: &str, line: &str, chip: Option<i32>) -> (bool, bool) {
    let p = crate::cards_art::pal();
    let (top, bar) = (lay.title.y, lay.hud_h - lay.title.y);
    kit::icon_button(lay.menu, Icon::Back, taps.held(lay.menu));
    kit::icon_button(lay.pause, Icon::More, taps.held(lay.pause));
    let right = match chip {
        Some(n) => {
            let ink = match n.signum() {
                1 => p.pos,
                -1 => p.neg,
                _ => p.text_mid,
            };
            let s = kit::num(n.into(), true);
            kit::chip(lay.pill.x, top + bar / 2.0, &s, ink).x - 8.0
        }
        None => lay.pill.x,
    };
    let (x, room) = (lay.title.x, right - lay.title.x);
    if line.is_empty() {
        kit::label(name, x, top + bar / 2.0 + 6.0, ty::BODY, room, kit::FLOOR, p.text_hi, 0.0);
    } else {
        let y = top + bar * 0.46;
        kit::label(name, x, y, ty::BODY, room, kit::FLOOR, p.text_hi, 0.0);
        kit::label(line, x, y + 15.0, ty::META, room, ty::CAPTION, p.text_mid, 0.0);
    }
    (taps.tapped(lay.menu), taps.tapped(lay.pause))
}

/// The pause sheet: back to the game, sound, music, and leave; an arcade
/// game's is titled and ends in two buttons, play again and back to the
/// lobby. A card table's ⋯ sheet says over a `live` (online) table that it
/// does not stop.
#[allow(clippy::too_many_arguments)]
pub fn pause_sheet(taps: &Taps, w: f32, h: f32, inset: Insets, rise: f32, arcade: bool, live: bool, going: bool, leave: S, scale: f32) -> Asked {
    let p = crate::cards_art::pal();
    let head = if arcade { 36.0 } else if live { 40.0 } else { 16.0 };
    let s = if arcade { arcade_sheet(w, h, inset.bottom, head) } else { kit::Sheet::new(w, h, inset.bottom, head, 4) };
    s.draw(w, h, rise);
    let top = s.panel;
    if arcade {
        kit::label(tr(if going { S::BfLive } else { S::Paused }), top.x + 20.0, top.y + 29.0, ty::TITLE, top.w - 40.0, kit::FLOOR, p.text_hi, 0.0);
    } else if live {
        kit::label(tr(S::SheetLive), top.x + 20.0, top.y + 30.0, ty::META, top.w - 40.0, ty::CAPTION, p.amber, 0.0);
    }
    let setting = sound::setting();
    let (silent, music) = (setting == Setting::Silent, setting == Setting::All);
    let rows = [
        ("resume", if arcade { Icon::Games } else { Icon::Table }, if arcade { S::Resume } else { S::SheetBack }),
        ("sound", if silent { Icon::SpeakerOff } else { Icon::Speaker }, S::SheetSound),
        ("music", Icon::Music, S::SheetMusic),
        ("lobby", Icon::Back, leave),
    ];
    let mut asked = Asked::Nothing;
    for (i, (target, icon, label)) in rows.into_iter().enumerate() {
        let r = s.row(i);
        if arcade && !live && target == "lobby" {
            let (bh, half) = (r.h.min(52.0), (r.w - 52.0) / 2.0);
            let again = Rect::new(r.x + 20.0, r.center().y - bh / 2.0, half, bh);
            let lobby = Rect::new(again.right() + 12.0, again.y, half, bh);
            crate::harness::target("restart", again, scale);
            crate::harness::target("lobby", lobby, scale);
            kit::button(again, tr(S::PlayAgain), kit::Kind::Secondary, true, taps.held(again) as u8 as f32, 1.0);
            kit::button(lobby, tr(S::Lobby), kit::Kind::Secondary, true, taps.held(lobby) as u8 as f32, 1.0);
            if taps.tapped(again) {
                asked = Asked::Restart;
            } else if taps.tapped(lobby) {
                asked = Asked::Leave;
            }
            continue;
        }
        crate::harness::target(target, r, scale);
        kit::row(r, icon, tr(label), if target == "lobby" { p.neg } else { p.text_hi }, taps.held(r));
        let tapped = taps.tapped(r);
        match target {
            "sound" => {
                kit::switch(r, !silent);
                if tapped {
                    crate::lobby::set_audio(if silent { Setting::All } else { Setting::Silent });
                }
            }
            "music" => {
                kit::switch(r, music);
                if tapped {
                    crate::lobby::set_audio(if music { Setting::EffectsOnly } else { Setting::All });
                }
            }
            "resume" if tapped => asked = Asked::Close,
            "lobby" if tapped => asked = Asked::Leave,
            _ => {}
        }
    }
    if asked == Asked::Nothing && s.outside(taps) {
        Asked::Close
    } else {
        asked
    }
}

fn arcade_sheet(w: f32, h: f32, bottom: f32, head: f32) -> kit::Sheet {
    let room = kit::Sheet::new(w, h, bottom, head, 4).panel.y;
    kit::Sheet::new(w, h, bottom + clampf(room, 0.0, 10.0), head, 4)
}

/// Asks before a hand in play is left: stay, or leave.
pub fn leave_sheet(taps: &Taps, w: f32, h: f32, inset: Insets, rise: f32, [ask, body, go_word]: [S; 3], scale: f32) -> Asked {
    let p = crate::cards_art::pal();
    let s = kit::Sheet::new(w, h, inset.bottom, 84.0, 1);
    s.draw(w, h, rise);
    let top = s.panel;
    let (x, room) = (top.x + 20.0, top.w - 40.0);
    kit::label(tr(ask), x, top.y + 44.0, ty::TITLE, room, kit::FLOOR, p.text_hi, 0.0);
    kit::label(tr(body), x, top.y + 70.0, ty::LABEL, room, ty::CAPTION, p.text_mid, 0.0);
    let r = s.row(0);
    let half = (r.w - 40.0 - 12.0) / 2.0;
    let stay = Rect::new(r.x + 20.0, r.y + 2.0, half, r.h - 4.0);
    let go = Rect::new(stay.right() + 12.0, stay.y, half, stay.h);
    crate::harness::target("stay", stay, scale);
    crate::harness::target("lobby", go, scale);
    kit::button(stay, tr(S::LeaveStay), kit::Kind::Secondary, true, taps.held(stay) as u8 as f32, 1.0);
    kit::button(go, tr(go_word), kit::Kind::Danger, true, taps.held(go) as u8 as f32, 1.0);
    if taps.tapped(stay) || s.outside(taps) {
        Asked::Close
    } else if taps.tapped(go) {
        Asked::Leave
    } else {
        Asked::Nothing
    }
}

/// The card a game played on its side (`ArcadeGame::sideways`) shows on an
/// upright phone in place of its field and pad, centred in `area`: a phone
/// turning on its side, the words, and (`button`, where the page can lock
/// the screen) a button for full screen on its side. True when that button
/// is tapped.
pub fn turn_card(taps: &Taps, area: Rect, clock: f32, button: bool, scale: f32) -> bool {
    let p = CHROME;
    let w = (area.w - 32.0).min(360.0);
    let h = 220.0 + if button { 68.0 } else { 0.0 };
    let card = Rect::new(area.center().x - w / 2.0, area.y + ((area.h - h) / 2.0).max(0.0), w, h);
    crate::harness::target("turn", card, scale);
    kit::surface(card, 20.0, p.s1, p.line);
    let c = vec2(card.center().x, card.y + 92.0);
    let t = (clock % 2.8) / 1.4;
    let turned = if calm() { 0.0 } else { art::smooth(clampf(1.0 - (t - 1.0).abs() * 2.5 + 0.75, 0.0, 1.0)) };
    let set = art::Frame::new(c, turned * TAU / 4.0, 1.0);
    set.rrect(-26.0, -46.0, 52.0, 92.0, 10.0, p.text_hi);
    set.rrect(-21.0, -38.0, 42.0, 72.0, 5.0, p.s3);
    set.rect(-7.0, -43.0, 14.0, 2.5, p.s1);
    set.disc(0.0, 40.0, 3.0, p.s1);
    set.tri((-7.0, -10.0), (-7.0, 10.0), (10.0, 0.0), p.accent);
    let (r, a0, a1) = (64.0, -TAU * 0.22, -TAU * 0.03);
    art::Frame::at(c).arc(0.0, 0.0, r, 4.0, a0, a1, p.accent);
    let head = art::Frame::new(c + Vec2::from_angle(a1) * r, a1, 1.0);
    head.tri((0.0, 10.0), (8.0, -2.0), (-8.0, -2.0), p.accent);
    kit::label(tr(S::TurnSideways), c.x, card.y + 186.0, ty::TITLE, w - 32.0, ty::LABEL, p.text_hi, 0.5);
    if !button {
        return false;
    }
    let go = Rect::new(card.x + 20.0, card.y + 212.0, w - 40.0, 52.0);
    crate::harness::target("fullscreen", go, scale);
    kit::button(go, tr(S::FullScreen), kit::Kind::Primary, true, taps.held(go) as u8 as f32, 1.0);
    taps.tapped(go)
}

/// A heart: two lobes and a point.
fn heart(c: Vec2, r: f32, color: Color) {
    let f = art::Frame::at(c);
    f.disc(-r * 0.5, -r * 0.15, r * 0.62, color);
    f.disc(r * 0.5, -r * 0.15, r * 0.62, color);
    f.tri((-r * 1.08, 0.05 * r), (r * 1.08, 0.05 * r), (0.0, r * 1.15), color);
    f.disc(-r * 0.62, -r * 0.35, r * 0.18, alpha(tint(color, 0.7), 0.9));
}

#[cfg(test)]
mod tests {
    use super::*;

    const DOWN_AT: Vec2 = Vec2::new(100.0, 200.0);

    fn test_pad() -> Pad {
        Pad { zone: Rect::new(0.0, 0.0, 380.0, 390.0), stick_radius: 50.0, ring: Rect::new(62.0, 200.0, 0.0, 120.0), rests: true, action: vec2(760.0, 300.0), action_radius: 40.0 }
    }

    fn finger(id: u64, at: Vec2, fresh: bool) -> Contact {
        Contact { id, at, fresh }
    }

    fn slid(pad: &Pad, to: &[Vec2]) -> Stick {
        let mut stick = Stick::default();
        pad.read(&[finger(7, DOWN_AT, true)], &mut stick, |_| true);
        for &p in to {
            pad.read(&[finger(7, p, false)], &mut stick, |_| true);
        }
        stick
    }

    fn towards(degrees: f32, far: f32) -> Vec2 {
        DOWN_AT + Vec2::from_angle(degrees.to_radians()) * far
    }

    fn slide_until(pad: &Pad, mut stick: Stick, way: Vec2, dir: (i32, i32)) -> f32 {
        let from = stick.thumb;
        let mut far = 0.0;
        while stick.dir != dir && far < 500.0 {
            far += 1.0;
            pad.read(&[finger(7, from + way * far, false)], &mut stick, |_| true);
        }
        far
    }

    #[test]
    fn the_stick_takes_the_thumb_where_it_comes_down_and_turns_once_the_thumb_leads_on_the_other_axis() {
        let pad = test_pad();
        let down = slid(&pad, &[]);
        assert_eq!((down.touch, down.centre, down.dir), (Some(7), DOWN_AT, (0, 0)), "a thumb coming down is measured from there: no direction yet");
        let at = |degrees: f32| slid(&pad, &[towards(degrees, 20.0)]).dir;
        assert_eq!((at(40.0), at(50.0)), ((1, 0), (0, 1)), "from rest, the nearer axis");
        let from = |held: f32, degrees: f32| slid(&pad, &[towards(held, 20.0), towards(degrees, 20.0)]).dir;
        assert_eq!((from(0.0, 50.0), from(90.0, 40.0)), ((1, 0), (0, 1)), "a thumb near the line keeps the direction held");
        assert_eq!((from(0.0, 56.0), from(90.0, 34.0)), ((0, 1), (1, 0)), "past the lead it turns in the same frame");
        assert_eq!(from(0.0, 180.0), (-1, 0), "a reversal acts at once");
        assert_eq!(slid(&pad, &[towards(0.0, 40.0), towards(0.0, 9.0)]).dir, (1, 0), "back in the middle, the direction held stays");
        assert_eq!(slid(&pad, &[towards(0.0, 9.0)]).dir, (0, 0), "a thumb that never left the middle gives none");
    }

    #[test]
    fn from_a_full_lean_a_turn_or_a_reversal_is_a_short_slide() {
        let pad = test_pad();
        for far in [40.0, 300.0] {
            let leaning = slid(&pad, &(1..=far as i32).map(|x| towards(0.0, x as f32)).collect::<Vec<_>>());
            assert_eq!(leaning.dir, (1, 0));
            let turn = slide_until(&pad, leaning, vec2(0.0, -1.0), (0, -1));
            let back = slide_until(&pad, leaning, vec2(-1.0, 0.0), (-1, 0));
            assert!(turn <= pad.stick_radius * 0.6, "a turn up after {far} px right takes {turn} px");
            assert!(back <= pad.stick_radius * 0.75, "a reversal after {far} px right takes {back} px");
        }
    }

    #[test]
    fn a_thumb_may_drift_far_and_lifting_it_lets_the_stick_go() {
        let pad = test_pad();
        let far = slid(&pad, &[towards(0.0, 40.0), towards(0.0, 300.0), towards(10.0, 600.0)]);
        assert_eq!(far.dir, (1, 0), "far past the ring and out of the zone, still steering");
        assert!((far.thumb.distance(far.centre) - pad.stick_radius * LEASH).abs() < 0.01, "what the lean is measured from follows the thumb: {far:?}");
        let mut lifted = far;
        assert!(!pad.read(&[], &mut lifted, |_| true));
        assert_eq!(lifted, Stick::default(), "lifting the thumb stops");
    }

    #[test]
    fn the_ring_rests_low_and_moves_under_the_thumb_only_inside_its_room() {
        let pad = test_pad();
        assert_eq!(pad.base(&Stick::default()), vec2(62.0, 320.0), "at rest, the bottom of its room");
        assert_eq!(pad.base(&slid(&pad, &[])), vec2(62.0, 200.0), "a thumb above its room: as high as it goes");
        let low = Stick { touch: Some(1), centre: vec2(30.0, 260.0), thumb: vec2(30.0, 260.0), dir: (0, 0) };
        assert_eq!(pad.base(&low), vec2(62.0, 260.0), "under the thumb, as far as the column allows");
    }

    #[test]
    fn only_a_free_touch_coming_down_in_the_zone_takes_the_stick_and_the_button_is_a_second_thumb() {
        let pad = test_pad();
        let mut stick = Stick::default();
        pad.read(&[finger(1, vec2(500.0, 200.0), true)], &mut stick, |_| true);
        assert_eq!(stick.touch, None, "right of the zone");
        pad.read(&[finger(1, DOWN_AT, true)], &mut stick, |p| p != DOWN_AT);
        assert_eq!(stick.touch, None, "on the HUD");
        pad.read(&[finger(1, DOWN_AT, false)], &mut stick, |_| true);
        assert_eq!(stick.touch, None, "a thumb that came down elsewhere (on back, on the button) and slid in");
        let both = [finger(1, DOWN_AT, true), finger(2, pad.action + vec2(pad.action_radius * 1.3, 0.0), true)];
        assert!(pad.read(&both, &mut stick, |_| true), "the button answers a little past its edge");
        assert_eq!(stick.touch, Some(1), "while the other thumb holds the stick");
        assert!(!pad.read(&[finger(1, pad.action, false)], &mut stick, |_| true), "the stick's own thumb drifting onto the button is no press");
        assert_eq!(stick.dir, (1, 0));
    }

    #[test]
    fn a_phone_is_a_short_side_under_480_upright_or_on_its_side() {
        for (w, h) in [(390.0, 844.0), (844.0, 390.0), (360.0, 780.0), (932.0, 430.0), (667.0, 375.0)] {
            assert!(phone(w, h), "{w}x{h}");
        }
        for (w, h) in [(768.0, 1024.0), (1024.0, 768.0), (1100.0, 700.0)] {
            assert!(!phone(w, h), "{w}x{h}");
        }
    }

    #[test]
    fn card_games_entry_screens_are_tested_at_every_real_window_scale() {
        let notch = Insets { top: 0.0, right: 47.0, bottom: 21.0, left: 47.0 };
        let none = Insets { top: 0.0, right: 0.0, bottom: 0.0, left: 0.0 };
        let windows = [
            (320.0, 568.0, none, true),
            (360.0, 640.0, none, true),
            (375.0, 667.0, none, true),
            (390.0, 844.0, none, true),
            (412.0, 915.0, none, true),
            (768.0, 1024.0, none, true),
            (844.0, 390.0, none, true),
            (844.0, 390.0, notch, true),
            (667.0, 375.0, none, true),
            (740.0, 300.0, none, true),
            (1100.0, 700.0, none, true),
            (1440.0, 900.0, none, true),
            (1920.0, 1080.0, none, true),
            (2560.0, 1440.0, none, true),
            (320.0, 460.0, none, false),
            (360.0, 512.0, none, false),
            (568.0, 320.0, none, false),
            (592.0, 360.0, none, false),
        ];
        for mut game in crate::games::all().into_iter().filter(|g| ["tien_len", "poker"].contains(&g.id())) {
            for (w, h, inset, fingertips) in windows {
                let (w, h): (f32, f32) = (w, h);
                let up = h > w;
                let hub = (w.min(h) / 820.0).max(1.0);
                let size = game.layout(up);
                let field = Layout::bar(w / hub, h / hub, inset).field_with(size, false);
                let u = field.w / size.x * hub;
                let (_, lo, hi) = crate::card_lobby::SCALES[if up { 0 } else { 1 }];
                let lo = if fingertips { lo } else { crate::card_lobby::SMALLEST };
                assert!((lo..=hi).contains(&u), "{} at {w}x{h}: {u} CSS px per unit, outside {lo}..{hi}", game.id());
            }
        }
    }

    const SHAPES: [(f32, f32); 7] = [(390.0, 844.0), (844.0, 390.0), (768.0, 1024.0), (1100.0, 700.0), (667.0, 375.0), (320.0, 568.0), (740.0, 300.0)];

    fn insets(w: f32, h: f32) -> [Insets; 2] {
        // A notch sits at the top of a phone held upright, at a side of one
        // on its side.
        let notch = if h > w {
            Insets { top: 47.0, right: 0.0, bottom: 34.0, left: 0.0 }
        } else {
            Insets { top: 0.0, right: 47.0, bottom: 21.0, left: 47.0 }
        };
        [Insets::default(), notch]
    }

    const ARENA: Vec2 = Vec2::new(780.0, 540.0);

    #[test]
    fn the_pad_stays_on_screen_its_button_large_and_beside_the_field() {
        for (w, h) in SHAPES {
            for inset in insets(w, h) {
                let lay = Layout::new(w, h, inset, true);
                let rest = lay.area;
                let pad = lay.pad.as_ref().unwrap();
                assert!(rest.w > 150.0 && rest.h > 150.0, "{w}x{h}: field area {rest:?}");
                let z = pad.zone;
                assert!(z.x >= inset.left + EDGE - 0.01 && z.right() <= w / 2.0 + 0.01 && z.y >= lay.hud_h - 0.01 && z.bottom() <= h - inset.bottom + 0.01, "{w}x{h}: zone {z:?}");
                assert!(z.w >= 100.0 - 0.01 && z.h >= 100.0 && pad.stick_radius * 2.0 >= 104.0, "{w}x{h}: zone {z:?}");
                let ring = pad.ring;
                assert!(!pad.rests || (ring.x - pad.stick_radius >= inset.left - 0.01 && ring.bottom() + pad.stick_radius <= h - inset.bottom + 0.01), "{w}x{h}: ring off the screen {ring:?}");
                let (c, r) = (pad.action, pad.action_radius);
                assert!(r * 2.0 >= 80.0, "{w}x{h}: button {r}");
                assert!(c.x - r >= inset.left - 0.01 && c.x + r <= w - inset.right + 0.01, "{w}x{h}: button off the side");
                assert!(c.y + r <= h - inset.bottom + 0.01 && c.y - r >= lay.hud_h, "{w}x{h}: button off the bottom");
                assert!(!pad.on_button(vec2(z.right(), c.y)), "{w}x{h}: the button reaches into the stick's zone");
                let field = lay.field_with(ARENA, true);
                let framed = Rect::new(field.x - 6.0, field.y - 6.0, field.w + 12.0, field.h + 12.0);
                let button = Rect::new(c.x - r, c.y - r, r * 2.0, r * 2.0);
                assert!(!framed.overlaps(&button), "{w}x{h} {inset:?}: button over the field {field:?}");
            }
        }
    }

    #[test]
    fn on_a_phone_on_its_side_nothing_is_drawn_over_the_field_and_the_stick_rests_under_the_status() {
        for (w, h) in [(844.0, 390.0), (780.0, 360.0), (932.0, 430.0), (667.0, 375.0), (740.0, 300.0)] {
            for inset in insets(w, h) {
                let lay = Layout::new(w, h, inset, true);
                let (view, pad) = (lay.area, lay.pad.as_ref().unwrap());
                let (left, right) = lay.columns.unwrap();
                let near = |a: f32, b: f32| (a - b).abs() < 0.01;
                assert!(near(view.x, left.right()) && near(view.right(), right.x) && near(view.h, h - inset.top - inset.bottom), "{w}x{h}: the field gets all between the columns {view:?}");
                let (panel, _) = lay.status(view, 2).unwrap();
                let r = pad.stick_radius;
                let ring = Rect::new(pad.ring.x - r, pad.ring.y - r, pad.ring.w + r * 2.0, pad.ring.h + r * 2.0);
                let a = pad.action_radius;
                let button = Rect::new(pad.action.x - a, pad.action.y - a, a * 2.0, a * 2.0);
                let over = |b: Rect| b.x < view.right() - 0.5 && view.x < b.right() - 0.5 && b.y < view.bottom() - 0.5 && view.y < b.bottom() - 0.5;
                for (name, b) in [("back", lay.menu), ("pause", lay.pause), ("score", lay.pill), ("status", panel), ("ring", ring), ("button", button)] {
                    assert!(pad.rests && !over(b), "{w}x{h} {inset:?}: {name} {b:?} over the field {view:?}");
                }
                assert!(pad.zone.x >= left.x + EDGE - 0.01 && pad.zone.right() >= left.right() && pad.zone.right() <= (w * STICK_ZONE).max(left.right()) + 0.01, "{w}x{h}: the stick's zone (not drawn) {:?} reaches into the left of the field", pad.zone);
                assert!(ring.x >= left.x - 0.01 && ring.right() <= left.right() + 0.01 && ring.bottom() <= left.bottom() + 0.01, "{w}x{h}: ring {ring:?} out of its column {left:?}");
                assert!(button.x >= right.x && button.right() <= right.right() && button.bottom() <= right.bottom(), "{w}x{h}: button {button:?} out of its column");
                assert!(!panel.overlaps(&ring) && panel.h >= 2.0 * COMPACT_ROW + 12.0, "{w}x{h}: panel {panel:?}, ring {ring:?}");
                assert!(lay.on_hud(panel.center(), Some(panel)) && !lay.on_hud(pad.ring.center(), Some(panel)) && pad.zone.contains(pad.ring.center()), "{w}x{h}: the stick starts on its ring, not on the HUD");
            }
        }
    }

    #[test]
    fn zoomed_in_on_a_phone_on_its_side_about_nine_and_a_half_columns_by_six_and_a_half_rows_show() {
        for (w, h, whole, zoomed) in [(844.0, 390.0, 43.3, 60.7), (780.0, 360.0, 40.0, 56.0), (932.0, 430.0, 47.8, 66.9), (740.0, 300.0, 33.3, 46.7)] {
            let view = Layout::new(w, h, Insets::default(), true).area;
            let mut camera = Camera::default();
            let tile = |c: &Camera| c.place(ARENA, view).w / 13.0;
            assert!((tile(&camera) - whole).abs() < 0.05, "{w}x{h}: whole field, tile {}", tile(&camera));
            camera.follow(Some(ARENA / 2.0), ARENA, view, 1.0, false);
            let k = tile(&camera);
            assert!((k - zoomed).abs() < 0.05, "{w}x{h}: zoomed, tile {k}");
            let (cols, rows) = (view.w / k, view.h / k);
            assert!((9.0..=10.6).contains(&cols) && (6.0..=7.0).contains(&rows), "{w}x{h}: {cols:.1} x {rows:.1} tiles in view");
        }
    }

    #[test]
    fn the_camera_zooms_in_follows_quickly_and_never_shows_past_the_field() {
        let view = Layout::new(844.0, 390.0, Insets::default(), true).area;
        let covers = |c: &Camera| {
            let f = c.place(ARENA, view);
            f.x <= view.x + 0.01 && f.y <= view.y + 0.01 && f.right() >= view.right() - 0.01 && f.bottom() >= view.bottom() - 0.01
        };
        let mut camera = Camera::default();
        let corner = vec2(30.0, 30.0);
        camera.follow(Some(corner), ARENA, view, 1.0 / 60.0, false);
        assert!(camera.zoom > 0.0 && camera.zoom < 0.1, "zooming in, not at once: {camera:?}");
        for _ in 0..30 {
            camera.follow(Some(corner), ARENA, view, 1.0 / 60.0, false);
        }
        assert_eq!(camera.zoom, 1.0, "in within a third of a second or so");
        let f = camera.place(ARENA, view);
        assert!(covers(&camera) && (f.x - view.x).abs() < 0.01 && (f.y - view.y).abs() < 0.01, "at a corner the field's corner meets the view's: {f:?}");
        let mut walk = vec2(300.0, 270.0);
        for _ in 0..30 {
            walk.x += 4.0;
            camera.follow(Some(walk), ARENA, view, 1.0 / 60.0, false);
            assert!(covers(&camera), "no void at {walk}");
        }
        let f = camera.place(ARENA, view);
        let behind = view.center().x - (f.x + walk.x * f.w / ARENA.x);
        assert!(behind.abs() < 25.0, "walking four tiles a second, the player {behind} px from the middle");
        for _ in 0..30 {
            camera.follow(None, ARENA, view, 1.0 / 60.0, false);
        }
        let f = camera.place(ARENA, view);
        let inside = f.x >= view.x - 0.01 && f.y >= view.y - 0.01 && f.right() <= view.right() + 0.01 && f.bottom() <= view.bottom() + 0.01;
        assert!(camera.zoom == 0.0 && inside, "out again, the whole field in view: {f:?}");
    }

    #[test]
    fn under_reduced_motion_the_camera_cuts_and_holds_still_until_a_quarter_view_behind() {
        let view = Layout::new(844.0, 390.0, Insets::default(), true).area;
        let mut camera = Camera::default();
        let start = vec2(390.0, 270.0);
        camera.follow(Some(start), ARENA, view, 1.0 / 60.0, true);
        assert_eq!((camera.zoom, camera.centre), (1.0, start), "zoomed in at once, on the player");
        let held = camera.place(ARENA, view);
        camera.follow(Some(start + vec2(60.0, 30.0)), ARENA, view, 1.0 / 60.0, true);
        assert_eq!(camera.place(ARENA, view), held, "a tile's walk moves nothing");
        camera.follow(Some(start + vec2(160.0, 30.0)), ARENA, view, 1.0 / 60.0, true);
        assert!(camera.centre.x > start.x + 90.0 && camera.centre.y == start.y, "a quarter of a view off across, it cuts across (to the field's edge): {camera:?}");
        camera.follow(Some(vec2(760.0, 270.0)), ARENA, view, 1.0 / 60.0, true);
        let f = camera.place(ARENA, view);
        assert!(f.x + 760.0 * f.w / ARENA.x < view.right(), "the player at the field's edge stays in view: {f:?}");
        camera.follow(None, ARENA, view, 1.0 / 60.0, true);
        assert_eq!(camera.zoom, 0.0, "and out at once");
    }

    #[test]
    fn the_pause_sheet_keeps_a_gap_under_its_buttons_and_never_climbs_higher() {
        for (w, h) in SHAPES.into_iter().chain([(740.0, 200.0)]) {
            for inset in insets(w, h) {
                let plain = kit::Sheet::new(w, h, inset.bottom, 36.0, 4);
                let s = arcade_sheet(w, h, inset.bottom, 36.0);
                assert!(s.panel.y >= plain.panel.y.min(0.0) - 0.01, "{w}x{h}: {:?} climbs over {:?}", s.panel, plain.panel);
                let row = s.row(3);
                let gap = h - inset.bottom - (row.center().y + row.h.min(52.0) / 2.0);
                assert!(plain.panel.y < 10.0 || gap >= 18.0 - 0.01, "{w}x{h}: {gap} dp under the buttons");
            }
        }
    }

    #[test]
    fn hud_buttons_are_targets_inside_the_safe_area_and_clear_of_each_other() {
        for (w, h) in SHAPES {
            for inset in insets(w, h) {
                for with_pad in [false, true] {
                    let lay = Layout::new(w, h, inset, with_pad);
                    let field = lay.field_with(vec2(600.0, 600.0), true);
                    let buttons = [lay.menu, lay.pause];
                    for (i, b) in buttons.iter().enumerate() {
                        assert!(b.w >= ui::MIN_TARGET && b.h >= ui::MIN_TARGET);
                        assert!(b.x >= inset.left - 0.01 && b.right() <= w - inset.right + 0.01 && b.y >= inset.top - 0.01, "{w}x{h}: button {i} {b:?}");
                        assert!(!b.overlaps(&field), "{w}x{h}: button {i} over the field");
                        for c in buttons.iter().skip(i + 1) {
                            assert!(!b.overlaps(c), "{w}x{h}: buttons overlap");
                        }
                        if let Some(pad) = &lay.pad {
                            assert!(lay.on_hud(b.center(), None) && !pad.on_button(b.center()), "{w}x{h}: button {i} in the pad's reach");
                        }
                    }
                    if let Some((panel, _)) = lay.status(field, 3) {
                        assert!(!panel.overlaps(&field), "{w}x{h}: status panel over the field");
                        assert!(panel.x >= inset.left - 0.01 && panel.right() <= w - inset.right + 0.01 && panel.bottom() <= h - inset.bottom + 0.01, "{w}x{h}: panel {panel:?}");
                        for b in buttons {
                            assert!(!panel.overlaps(&b), "{w}x{h}: panel under a button");
                        }
                        if let Some(pad) = &lay.pad {
                            let reach = pad.action_radius * REACH;
                            let button = Rect::new(pad.action.x - reach, pad.action.y - reach, reach * 2.0, reach * 2.0);
                            assert!(!panel.overlaps(&button), "{w}x{h}: panel in the button's reach");
                            assert!(lay.columns.is_none() || lay.on_hud(panel.center(), Some(panel)), "{w}x{h}: the stick starts on the panel");
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn the_status_always_has_a_panel_on_a_phone_on_its_side() {
        // Real phones: notch insets, a short iPhone SE, a phone under the
        // browser's bar; three stats, with and without the pad.
        for (w, h) in [(844.0, 390.0), (667.0, 375.0), (740.0, 300.0)] {
            for inset in insets(w, h) {
                for with_pad in [false, true] {
                    let lay = Layout::new(w, h, inset, with_pad);
                    for size in [vec2(520.0, 520.0), vec2(572.0, 484.0), vec2(600.0, 700.0), vec2(728.0, 520.0)] {
                        let field = lay.field_with(size, true);
                        let items = if with_pad { PAD_STATS } else { 3 };
                        let panel = lay.status(field, items);
                        assert!(panel.is_some(), "{w}x{h} {inset:?} pad {with_pad} field {size}: no status panel");
                        let (r, _) = panel.unwrap();
                        assert!(r.h >= items as f32 * COMPACT_ROW, "{w}x{h}: panel {r:?}");
                        assert!(!r.overlaps(&field), "{w}x{h}: panel over the field");
                    }
                }
            }
        }
    }

    #[test]
    fn phones_get_the_status_panel_and_a_bigger_field_on_their_side() {
        // Upright: the field at the top, the panel under it.
        let lay = Layout::new(390.0, 844.0, Insets::default(), true);
        let field = lay.field_with(vec2(520.0, 520.0), true);
        assert!((field.y - lay.area.y).abs() < 0.01, "the field is not at the top: {field:?}");
        assert!(lay.status(field, 3).is_some_and(|(r, column)| !column && r.y > field.bottom()));
        // On its side: no bar, the field as tall as the window allows.
        let before = 390.0 - HUD_BAR - GAP * 2.0;
        for with_pad in [false, true] {
            let lay = Layout::new(844.0, 390.0, Insets::default(), with_pad);
            let field = lay.field_with(vec2(520.0, 520.0), true);
            assert!(lay.columns.is_some() && field.h >= before + 40.0, "field {field:?}");
            assert!(lay.status(field, 3).is_some_and(|(_, column)| column));
        }
        // A laptop: the panel beside the field.
        let lay = Layout::new(1100.0, 700.0, Insets::default(), false);
        let field = lay.field_with(vec2(720.0, 640.0), true);
        assert!(lay.status(field, 3).is_some_and(|(r, column)| column && r.right() < field.x));
    }

    #[test]
    fn a_card_table_gets_an_app_bar_and_the_field_right_under_it() {
        let windows = [
            (390.0, 844.0, 52.0),
            (412.0, 915.0, 52.0),
            (360.0, 640.0, 44.0),
            (320.0, 568.0, 44.0),
            (768.0, 1024.0, 52.0),
            (844.0, 390.0, 40.0),
            (667.0, 375.0, 40.0),
            (740.0, 300.0, 40.0),
            (1100.0, 700.0, 52.0),
            (1440.0, 900.0, 52.0),
        ];
        for (w, h, bar) in windows {
            for inset in insets(w, h) {
                let lay = Layout::bar(w, h, inset);
                assert!(lay.columns.is_none() && lay.pad.is_none(), "{w}x{h}: no side columns at a table");
                assert!((lay.hud_h - inset.top - bar).abs() < 0.01, "{w}x{h}: bar {}", lay.hud_h - inset.top);
                assert!(lay.area.y - lay.hud_h <= 4.01 && lay.area.y >= lay.hud_h, "{w}x{h}: the field starts right under the bar");
                for b in [lay.menu, lay.pause] {
                    assert!(b.w >= ui::MIN_TARGET && b.h >= ui::MIN_TARGET, "{w}x{h}: {b:?}");
                    assert!(b.x >= inset.left - 0.01 && b.right() <= w - inset.right + 0.01 && b.y >= inset.top - 0.01, "{w}x{h}: {b:?} off the safe area");
                    assert!(b.bottom() <= lay.area.y + 0.01, "{w}x{h}: {b:?} reaches the field");
                }
                assert!(lay.menu.right() < lay.pause.x);
                for size in [vec2(420.0, 860.0), vec2(1000.0, 520.0), vec2(420.0, 760.0), vec2(940.0, 520.0)] {
                    let f = lay.field_with(size, false);
                    let a = lay.area;
                    assert!(f.x >= a.x - 0.01 && f.right() <= a.right() + 0.01 && f.y >= a.y - 0.01 && f.bottom() <= a.bottom() + 0.01, "{w}x{h}: {f:?} outside {a:?}");
                }
            }
        }
        for (size, gain) in [(vec2(1000.0, 520.0), 1.12), (vec2(940.0, 520.0), 1.05)] {
            let columns = Layout::new(844.0, 390.0, Insets::default(), false).field_with(size, false);
            let lay = Layout::bar(844.0, 390.0, Insets::default());
            let bar = lay.field_with(size, false);
            assert!(bar.w >= columns.w * gain && (bar.h - lay.area.h).abs() < 0.01, "{size}: {bar:?} against {columns:?}");
        }
        let size = vec2(420.0, 860.0);
        let hud = Layout::new(390.0, 844.0, Insets::default(), false).field_with(size, false);
        let bar = Layout::bar(390.0, 844.0, Insets::default()).field_with(size, false);
        assert!(bar.y < hud.y - 8.0 && bar.w >= hud.w, "{bar:?} against {hud:?}");
    }

    #[test]
    fn a_card_table_takes_the_band_the_status_panel_would_keep() {
        // Tiến lên upright on a 390x844 phone: 0.749 of its units with the
        // band, 0.881 without (the field is as wide as the screen allows).
        let lay = Layout::new(390.0, 844.0, Insets::default(), false);
        let size = vec2(420.0, 860.0);
        let arcade = lay.field_with(size, true);
        let table = lay.field_with(size, false);
        assert!((arcade.w / size.x - 0.749).abs() < 0.002, "{arcade:?}");
        assert!((table.w / size.x - 0.881).abs() < 0.002, "{table:?}");
        for (w, h) in SHAPES {
            for inset in insets(w, h) {
                for with_pad in [false, true] {
                    let lay = Layout::new(w, h, inset, with_pad);
                    for size in [vec2(420.0, 860.0), vec2(420.0, 760.0), vec2(1000.0, 520.0)] {
                        let (arcade, table) = (lay.field_with(size, true), lay.field_with(size, false));
                        assert!(table.w >= arcade.w - 0.01, "{w}x{h}: {table:?} smaller than {arcade:?}");
                        let a = lay.area;
                        assert!(table.x >= a.x - 0.01 && table.right() <= a.right() + 0.01 && table.y >= a.y - 0.01 && table.bottom() <= a.bottom() + 0.01, "{w}x{h}: {table:?} outside {a:?}");
                    }
                }
            }
        }
    }
}
