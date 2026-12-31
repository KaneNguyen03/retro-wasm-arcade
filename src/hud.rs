//! The in-game screen around the field: where the HUD, the touch pad, the
//! field and the status panel go for a window of `w` x `h` hub units, the
//! touch pad itself, and the status panel (lives, time, goal, drawn large
//! beside or under the field).
//!
//! Three arrangements:
//! - **Bar**: a HUD bar across the top (back, title, score, pause).
//!   Upright phones and tablets put the field at the top of what is left and
//!   the status panel under it; wide windows put the panel beside the field.
//! - **Columns**: a phone on its side (short and wide) without the pad. The
//!   HUD moves into a column on each side, so the field gets the full
//!   height.
//! - **Overlay**: a phone on its side with the pad. The field fills the
//!   safe area; back and the status sit small and see-through in the top
//!   left, pause and the score in the top right, the action button low on
//!   the right, and the stick is not drawn until a thumb holds it. There the
//!   [`Camera`] can zoom the field in and follow a point on it.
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
pub const SHORT: f32 = 480.0;

/// How far the thumb must lead on the other axis before the stick turns to
/// it (about 49 degrees from the axis held), so a thumb on the line between
/// two directions does not flicker the heading, and a turn acts at once.
pub const TURN_LEAD: f32 = 1.15;

const STICK_ZONE: f32 = 0.45;
const DEAD: f32 = 0.15;
const FIRST_DEAD: f32 = 0.3;
const LEASH: f32 = 0.58;
const NEAR_LEASH: f32 = 0.35;
const NEAR_MOVE: f32 = 0.27;
const BACK_LEAD: f32 = 1.6;
const HOLD_DEAD: f32 = 0.1;
const REACH: f32 = 1.4;
const PILL_W: f32 = 74.0;
const NEAR_MISS: f32 = 12.0;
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
    /// Where a touch coming down also presses the action button, while the
    /// game takes it ([`Pad::read`]): the right half of a phone on its side.
    pub wide: Rect,
    pub stick_radius: f32,
    /// Over a field that fills the screen (a phone on its side): the stick
    /// shows only a faint dot where it is measured from and the way it
    /// points, and the action button is see-through.
    pub faint: bool,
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
/// thumb's lean is measured from (where it came down, until the thumb goes
/// far), a second one closer behind it that a turn is read from, where the
/// thumb is, the direction they give and the one held before the last turn;
/// and the touch pressing the action button.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Stick {
    pub touch: Option<u64>,
    pub centre: Vec2,
    pub near: Vec2,
    pub thumb: Vec2,
    pub dir: (i32, i32),
    pub before: (i32, i32),
    pub action: Option<u64>,
    /// Whether a touch pressed the action button this frame.
    pub tapped: bool,
    /// Whether it has given a direction since the thumb came down.
    pub went: bool,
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
                wide: Rect::default(),
                stick_radius: 58.0 * k,
                faint: false,
                action: vec2(w - inset.right - 72.0 * k, y),
                action_radius: 46.0 * k,
            };
            (pad, Rect::new(area.x, area.y, area.w, (bottom - area.y).max(40.0)))
        } else {
            let strip = COLUMN * k;
            let zone = Rect::new(inset.left + EDGE, area.y, w * STICK_ZONE - inset.left - EDGE, h - inset.bottom - area.y);
            let pad = Pad {
                zone,
                wide: Rect::default(),
                stick_radius: 52.0 * k,
                faint: false,
                action: vec2(w - inset.right - strip / 2.0, h - inset.bottom - 96.0 * k),
                action_radius: 42.0 * k,
            };
            let left = (inset.left + strip).max(area.x);
            let right = (w - inset.right - strip).min(area.right());
            (pad, Rect::new(left, area.y, right - left, area.h))
        }
    }

    fn overlay(w: f32, h: f32, inset: Insets, top: f32, k: f32) -> Pad {
        let r = 46.0 * k;
        Pad {
            zone: Rect::new(inset.left + EDGE, top, w / 2.0 - inset.left - EDGE, h - inset.bottom - top),
            wide: Rect::new(w / 2.0, 0.0, w / 2.0 - inset.right - EDGE, h),
            stick_radius: 52.0,
            faint: true,
            action: vec2(w - inset.right - 24.0 * k - r, h - inset.bottom - 28.0 * k - r),
            action_radius: r,
        }
    }

    /// Moves the `stick` with the `contacts` and returns whether the action
    /// button is held. A touch coming down (in its first frame) in the zone
    /// where `free` takes the stick, measured from where it came down;
    /// sliding gives the larger axis of the thumb's offset from there, a turn
    /// away from the direction held waiting for the thumb to lead by
    /// [`TURN_LEAD`]. A thumb that goes further than `LEASH` radii pulls that
    /// point along. A turn to the other axis is also read from the thumb's
    /// last `NEAR_LEASH` radii, so it takes a short slide however far the
    /// thumb went; one back to where the turn before came from needs a
    /// clearer lead, so a thumb going round a corner keeps its new way. After
    /// a turn both points are level with the thumb on the old axis, so a
    /// thumb that relaxes does not fall back to it. Back
    /// within `HOLD_DEAD` radii of the first point it stops; lifting the
    /// thumb lets the stick go.
    ///
    /// The action button takes a touch that comes down on it or, where
    /// `wide` allows, in [`Pad::wide`], each one a press of its own, and is
    /// held until the newest of them lifts: never the stick's, nor one that
    /// came down elsewhere and slid there.
    pub fn read(&self, contacts: &[Contact], stick: &mut Stick, wide: impl Fn(Vec2) -> bool, free: impl Fn(Vec2) -> bool) -> bool {
        match stick.touch.and_then(|id| contacts.iter().find(|c| c.id == id && !c.fresh)) {
            Some(c) => {
                let off = c.at - stick.centre;
                stick.centre += off - off.clamp_length_max(self.stick_radius * LEASH);
                let off = c.at - stick.near;
                stick.near += off - off.clamp_length_max(self.stick_radius * NEAR_LEASH);
                stick.thumb = c.at;
            }
            None => {
                let down = contacts.iter().find(|c| c.fresh && self.zone.contains(c.at) && free(c.at));
                let action = stick.action;
                *stick = down.map_or(Stick::default(), |c| Stick { touch: Some(c.id), centre: c.at, near: c.at, thumb: c.at, ..Stick::default() });
                stick.action = action;
            }
        }
        let (was, v, moved) = (stick.dir, stick.thumb - stick.centre, stick.thumb - stick.near);
        let crosses = |d: (i32, i32)| d != (0, 0) && was != (0, 0) && d.0 * was.0 + d.1 * was.1 == 0;
        let before = stick.before;
        let axis = |v: Vec2| {
            let (across, along) = ((v.x.signum() as i32, 0), (0, v.y.signum() as i32));
            let turn = if was.0 != 0 { along } else { across };
            let lead = match was {
                (0, 0) => 1.0,
                _ if before != (0, 0) && turn == (-before.0, -before.1) => BACK_LEAD,
                _ => TURN_LEAD,
            };
            let (x, y) = (v.x.abs() * if was.0 != 0 { lead } else { 1.0 }, v.y.abs() * if was.1 != 0 { lead } else { 1.0 });
            if x > y { across } else { along }
        };
        let dead = match (was, stick.went) {
            (held, _) if held != (0, 0) => HOLD_DEAD,
            (_, true) => DEAD,
            _ => FIRST_DEAD,
        };
        stick.dir = if v.length() <= self.stick_radius * dead {
            (0, 0)
        } else {
            axis(v)
        };
        if moved.length() >= self.stick_radius * NEAR_MOVE && crosses(axis(moved)) {
            stick.dir = axis(moved);
        }
        if crosses(stick.dir) {
            stick.near = if stick.dir.0 == 0 { vec2(stick.thumb.x, stick.near.y) } else { vec2(stick.near.x, stick.thumb.y) };
            stick.centre = stick.near;
        }
        stick.before = match stick.dir {
            d if d == was => before,
            d if crosses(d) => was,
            _ => (0, 0),
        };
        stick.went |= stick.dir != (0, 0);
        let presses = |c: &&Contact| c.fresh && Some(c.id) != stick.touch && (self.on_button(c.at) || (self.wide.contains(c.at) && wide(c.at)));
        let press = contacts.iter().find(presses).map(|c| c.id);
        stick.tapped = press.is_some();
        stick.action = press.or(stick.action.filter(|id| contacts.iter().any(|c| c.id == *id)));
        stick.action.is_some()
    }

    /// Whether `p` is on the action button. The stick's zone lets a press
    /// through to the field.
    pub fn on_button(&self, p: Vec2) -> bool {
        p.distance(self.action) < self.action_radius * REACH
    }

    /// Draws the stick while a thumb holds it, where it is measured from:
    /// its ring, the arrow for the direction held lit and its knob leaning
    /// as far as the thumb leads, or, `faint`, a small dot and the arrow;
    /// and the action button, lit while `action` is held, with `icon`'s
    /// drawing (given its centre, radius and opacity; false if it drew nothing) or
    /// else `label`; `faint`, a see-through disc with a rim, fainter still
    /// while `dim` (something the player must see is under it).
    pub fn draw(&self, stick: &Stick, action: bool, label: &str, dim: bool, icon: impl Fn(Vec2, f32, f32) -> bool) {
        let p = CHROME;
        let (c, r) = (stick.centre, self.stick_radius);
        match (stick.touch, self.faint) {
            (None, _) => {}
            (Some(_), false) => self.draw_stick(stick, c, r),
            (Some(_), true) => {
                art::disc(c, 7.0, alpha(p.s1, 0.35));
                art::disc(c, 4.0, alpha(p.text_hi, 0.55));
                if stick.dir != (0, 0) {
                    let f = art::Frame::new(c, (stick.dir.1 as f32).atan2(stick.dir.0 as f32), 1.0);
                    f.tri((26.0, 0.0), (15.0, -7.0), (15.0, 7.0), alpha(p.text_hi, 0.6));
                }
            }
        }

        let (c, r) = (self.action, self.action_radius);
        match (self.faint, action) {
            (true, false) => {
                art::disc(c, r, alpha(p.s1, if dim { 0.15 } else { 0.4 }));
                art::Frame::at(c).arc(0.0, 0.0, r - 1.0, 2.0, 0.0, TAU, alpha(p.text_hi, if dim { 0.3 } else { 0.7 }));
            }
            _ => {
                art::disc(c, r, if action { p.accent } else { alpha(p.line, 0.85) });
                art::disc(c, r - if action { 2.0 } else { 1.0 }, if action { p.accent_soft } else { alpha(if label.is_empty() { p.s1 } else { p.s2 }, 0.8) });
            }
        }
        if !icon(c, r, if dim && !action { 0.25 } else { 1.0 }) {
            kit::label(label, c.x, c.y + ty::BODY * 0.36, ty::BODY, r * 1.6, ty::META, p.text_hi, 0.5);
        }
    }

    fn draw_stick(&self, stick: &Stick, c: Vec2, r: f32) {
        let p = CHROME;
        art::disc(c, r, alpha(p.s2, 0.5));
        art::Frame::at(c).arc(0.0, 0.0, r - 1.5, 3.0, 0.0, TAU, alpha(p.text_hi, 0.6));
        for (d, turn) in [((1, 0), 0.0), ((0, 1), TAU / 4.0), ((-1, 0), TAU / 2.0), ((0, -1), TAU * 0.75)] {
            let f = art::Frame::new(c, turn, r);
            f.tri((0.86, 0.0), (0.62, -0.18), (0.62, 0.18), if d == stick.dir { p.accent } else { alpha(p.text_hi, 0.45) });
        }
        let lean = (stick.thumb - stick.centre) / (r * LEASH);
        let knob = c + lean.clamp_length_max(1.0) * r * 0.5;
        art::disc(knob, r * 0.4, alpha(if stick.dir == (0, 0) { p.s3 } else { p.text_mid }, 0.85));
    }
}

/// How much larger than the whole field fits the [`Camera`] draws it, zoomed
/// in, at least: as much more as it takes for the field to cover the view
/// (Bomb Factory's tiles from 43.3 to 78 CSS px at 844x390, 5 of its 9 rows
/// in view: the animal's and the two its first splashes reach each way).
pub const ZOOM: f32 = 1.8;
const FOLLOW: f32 = 12.0;
const AIM: Vec2 = Vec2::new(0.12, -0.1);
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
    /// axis only once `focus` is a quarter of a view off its place, which is
    /// `AIM` views off the middle, right of it and above, clear of the left
    /// thumb. On a slow page it takes the frame's real time
    /// (`common::slow_dt`), as the round it follows does.
    pub fn follow(&mut self, focus: Option<Vec2>, size: Vec2, view: Rect, dt: f32, calm: bool) {
        let dt = crate::common::slow_dt(dt);
        let fit = fit(size, view);
        if !fit.is_finite() || fit <= 0.0 {
            return;
        }
        let goal = if focus.is_some() { 1.0 } else { 0.0 };
        let zoom = if calm { goal } else { self.zoom + clampf(goal - self.zoom, -dt / ZOOM_SECONDS, dt / ZOOM_SECONDS) };
        let seen = view.size() / zoomed(size, view);
        let focus = focus.map(|f| f - seen * AIM);
        let target = clamp_centre(focus.unwrap_or(size / 2.0), seen, size);
        let at = focus.unwrap_or(target);
        let cut = |c: f32, at: f32, to: f32, seen: f32| if zoom != self.zoom || (at - c).abs() > seen / 4.0 { to } else { c };
        self.centre = match (calm, self.zoom) {
            (true, _) => vec2(cut(self.centre.x, at.x, target.x, seen.x), cut(self.centre.y, at.y, target.y, seen.y)),
            (false, 0.0) => target,
            (false, _) if ((target - self.centre) * zoomed(size, view)).length() < 0.25 => target,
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
        let k = fit + (zoomed(size, view) - fit) * e;
        let centre = clamp_centre(size / 2.0 + (self.centre - size / 2.0) * e, view.size() / k, size);
        let origin = view.center() - centre * k;
        Rect::new(origin.x, origin.y, size.x * k, size.y * k)
    }
}

fn fit(size: Vec2, view: Rect) -> f32 {
    (view.w / size.x).min(view.h / size.y)
}

fn zoomed(size: Vec2, view: Rect) -> f32 {
    (fit(size, view) * ZOOM).max((view.w / size.x).max(view.h / size.y))
}

fn clamp_centre(c: Vec2, seen: Vec2, size: Vec2) -> Vec2 {
    let axis = |c: f32, seen: f32, size: f32| if seen >= size { size / 2.0 } else { clampf(c, seen / 2.0, size - seen / 2.0) };
    vec2(axis(c.x, seen.x, size.x), axis(c.y, seen.y, size.y))
}

/// Where everything around the field goes.
pub struct Layout {
    /// HUD in two side columns (a phone on its side) rather than a bar.
    pub columns: Option<(Rect, Rect)>,
    /// HUD small and see-through over a field that fills the safe area (a
    /// phone on its side with the pad).
    pub overlay: bool,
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
            if with_pad {
                return Layout::overlay(w, h, inset, k);
            }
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
                overlay: false,
                hud_h: top,
                menu,
                pause,
                pill,
                title: vec2(menu.right() + 8.0, 0.0),
                title_room: 0.0,
                area,
                pad: None,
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
            overlay: false,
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

    fn overlay(w: f32, h: f32, inset: Insets, k: f32) -> Layout {
        let b = ui::MIN_TARGET;
        let menu = Rect::new(inset.left + 8.0, inset.top + 8.0, b, b);
        let pause = Rect::new(w - inset.right - 8.0 - b, inset.top + 8.0, b, b);
        Layout {
            columns: None,
            overlay: true,
            hud_h: inset.top,
            menu,
            pause,
            pill: Rect::new(pause.x - 8.0 - PILL_W, pause.y, PILL_W, b),
            title: vec2(menu.right() + 8.0, 0.0),
            title_room: 0.0,
            area: Rect::new(inset.left, inset.top, w - inset.left - inset.right, h - inset.top - inset.bottom),
            pad: Some(Pad::overlay(w, h, inset, menu.bottom() + 8.0, k)),
            portrait: false,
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
            overlay: false,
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
        if self.columns.is_none() && !self.overlay {
            return p.y < self.hud_h;
        }
        let pill = Rect::new(self.pill.x, self.pill.y, self.pill.w.max(1.0), self.pill.h);
        [self.menu, self.pause, pill].iter().chain(status.as_ref()).any(|r| r.contains(p))
    }

    /// Whether `p` is on the HUD or within a near miss of it, where a tap is
    /// not meant for the field.
    pub fn near_hud(&self, p: Vec2, status: Option<Rect>) -> bool {
        let m = NEAR_MISS;
        [self.menu, self.pause, self.pill].iter().chain(status.as_ref()).any(|r| Rect::new(r.x - m, r.y - m, r.w + 2.0 * m, r.h + 2.0 * m).contains(p))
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
        if self.overlay {
            let r = Rect::new(self.menu.right() + 8.0, self.menu.y, 132.0, items as f32 * COMPACT_ROW + 12.0);
            return Some((r, true));
        }
        if let Some((left, _)) = self.columns {
            // In the left column: rows of 64, down to 30 (name and value on
            // one line, see `draw_stat`).
            let top = self.menu.bottom() + 12.0;
            let bottom = left.bottom() - 8.0;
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
        Stat::Stage(s, _) | Stat::Count(s, _) | Stat::Trio(s, _) | Stat::Robots { name: s, .. } => tr(s),
        Stat::Lives(_) => tr(S::Lives),
        Stat::Time { .. } => tr(S::Time),
        Stat::Goal { .. } => tr(S::Goal),
        Stat::Ping(_) => tr(S::BfPing),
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
pub fn status_panel(r: Rect, column: bool, stats: &[Stat], clock: f32, plate: Option<f32>) {
    match plate {
        Some(a) => art::rrect(r, 12.0, alpha(CHROME.s1, a)),
        None => kit::surface(r, 14.0, CHROME.s1, CHROME.line),
    }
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
    let split = room * if matches!(stat, Stat::Ping(_)) { 0.34 } else { 0.58 };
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
        Stat::Ping(ms) => {
            let line = |s: &str| text(s, lx, vy, ui::fit_number(s, vs, room), p.text_hi);
            match ms {
                Some((least, most)) => label(format_args!("{least}-{most} ms"), line),
                None => line("—"),
            };
        }
        Stat::Trio(_, [a, b, c]) => {
            label(format_args!("{a} {b} {c}"), |s| text(s, lx, vy, ui::fit_number(s, vs, room), p.text_hi));
        }
        Stat::Robots { count, out, .. } if inline => {
            let standing = (1..=count).filter(|s| out & 1 << s == 0).count();
            label(format_args!("{standing}"), |s| text(s, lx, vy, ui::fit_number(s, vs, room), p.text_hi));
        }
        Stat::Robots { count, out, animals, .. } => robots(count, out, animals, Rect::new(lx, label_y + 6.0, room, c.bottom() - label_y - 6.0)),
    }
}

/// The rivals of seats 1 to `count` side by side in `r`: Bomb Factory's
/// animal of each seat on its seat colour over the animal's name; dimmed,
/// the name struck through, once knocked out (bit `seat` of `out`).
fn robots(count: u8, out: u8, animals: [u8; 4], r: Rect) {
    let p = CHROME;
    let w = r.w / f32::from(count.max(1));
    let radius = clampf((r.h - size::LABEL * 1.6) / 2.4, 7.0, 13.0).min(w / 2.0 - 4.0);
    for seat in 1..=count {
        let gone = out & 1 << seat != 0;
        let c = vec2(r.x + w * (f32::from(seat) - 0.5), r.y + radius + 5.0);
        let animal = animals[usize::from(seat) % 4];
        crate::games::bomb_factory::avatar(c, radius, animal, seat, gone);
        let (name, fs) = ui::fitted(crate::games::bomb_factory::seat_name(animal), size::LABEL, w - 6.0);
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
        Pad { zone: Rect::new(0.0, 0.0, 380.0, 390.0), wide: Rect::new(422.0, 0.0, 422.0, 390.0), stick_radius: 50.0, faint: true, action: vec2(760.0, 300.0), action_radius: 40.0 }
    }

    fn finger(id: u64, at: Vec2, fresh: bool) -> Contact {
        Contact { id, at, fresh }
    }

    fn slid(pad: &Pad, to: &[Vec2]) -> Stick {
        let mut stick = Stick::default();
        pad.read(&[finger(7, DOWN_AT, true)], &mut stick, |_| false, |_| true);
        for &p in to {
            pad.read(&[finger(7, p, false)], &mut stick, |_| false, |_| true);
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
            pad.read(&[finger(7, from + way * far, false)], &mut stick, |_| false, |_| true);
        }
        far
    }

    #[test]
    fn the_stick_takes_the_thumb_where_it_comes_down_and_turns_once_the_thumb_leads_on_the_other_axis() {
        let pad = test_pad();
        let down = slid(&pad, &[]);
        assert_eq!((down.touch, down.centre, down.dir), (Some(7), DOWN_AT, (0, 0)), "a thumb coming down is measured from there: no direction yet");
        let at = |degrees: f32| slid(&pad, &[towards(degrees, 25.0)]).dir;
        assert_eq!((at(40.0), at(50.0)), ((1, 0), (0, 1)), "from rest, the nearer axis");
        let from = |held: f32, degrees: f32| slid(&pad, &[towards(held, 25.0), towards(degrees, 25.0)]).dir;
        let on = |held: f32, degrees: f32| {
            let bent = towards(held, 25.0);
            slid(&pad, &[bent].into_iter().chain((1..=10).map(|i| bent + Vec2::from_angle(degrees.to_radians()) * 4.0 * i as f32)).collect::<Vec<_>>()).dir
        };
        assert_eq!((on(0.0, 40.0), on(0.0, 47.0), on(90.0, 50.0), on(90.0, 43.0)), ((1, 0), (1, 0), (0, 1), (0, 1)), "a thumb sliding on near the line keeps the direction held");
        assert_eq!((on(0.0, 60.0), on(90.0, 30.0)), ((0, 1), (1, 0)), "and past the lead it turns");
        assert_eq!((from(0.0, 52.0), from(90.0, 38.0)), ((0, 1), (1, 0)), "past the lead it turns in the same frame");
        assert_eq!(from(0.0, 180.0), (-1, 0), "a reversal acts at once");
        assert_eq!(slid(&pad, &[towards(0.0, 30.0), towards(0.0, 4.0)]).dir, (0, 0), "back where it came down, it stops");
        assert_eq!(slid(&pad, &[towards(0.0, 12.0)]).dir, (0, 0), "a thumb rolling as it comes down gives none");
    }

    #[test]
    fn from_a_full_lean_a_turn_or_a_reversal_is_a_short_slide() {
        let pad = test_pad();
        for far in [40.0, 300.0] {
            let leaning = slid(&pad, &(1..=far as i32).map(|x| towards(0.0, x as f32)).collect::<Vec<_>>());
            assert_eq!(leaning.dir, (1, 0));
            let turn = slide_until(&pad, leaning, vec2(0.0, -1.0), (0, -1));
            let back = slide_until(&pad, leaning, vec2(-1.0, 0.0), (-1, 0));
            assert!(turn <= pad.stick_radius * 0.4, "a turn up after {far} px right takes {turn} px");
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
        assert!(!pad.read(&[], &mut lifted, |_| false, |_| true));
        assert_eq!(lifted, Stick::default(), "lifting the thumb stops");
    }

    #[test]
    fn only_a_free_touch_coming_down_in_the_zone_takes_the_stick_and_the_button_is_a_second_thumb() {
        let pad = test_pad();
        let mut stick = Stick::default();
        pad.read(&[finger(1, vec2(500.0, 200.0), true)], &mut stick, |_| false, |_| true);
        assert_eq!(stick.touch, None, "right of the zone");
        pad.read(&[finger(1, DOWN_AT, true)], &mut stick, |_| false, |p| p != DOWN_AT);
        assert_eq!(stick.touch, None, "on the HUD");
        pad.read(&[finger(1, DOWN_AT, false)], &mut stick, |_| false, |_| true);
        assert_eq!(stick.touch, None, "a thumb that came down elsewhere (on back, on the button) and slid in");
        let both = [finger(1, DOWN_AT, true), finger(2, pad.action + vec2(pad.action_radius * 1.3, 0.0), true)];
        assert!(pad.read(&both, &mut stick, |_| false, |_| true), "the button answers a little past its edge");
        assert_eq!(stick.touch, Some(1), "while the other thumb holds the stick");
        assert!(!pad.read(&[finger(1, pad.action, false)], &mut stick, |_| false, |_| true), "the stick's own thumb drifting onto the button is no press");
        assert_eq!(stick.dir, (1, 0));
    }

    #[test]
    fn a_turn_takes_19_px_a_reversal_38_and_the_camera_keeps_the_animal_out_of_the_thumb_s_corner_where_it_can() {
        let pad = Layout::new(844.0, 390.0, Insets::default(), true).pad.unwrap();
        let from = pad.zone.center();
        let lean = |far: i32| {
            let mut stick = Stick::default();
            for x in 0..=far {
                pad.read(&[finger(7, from + vec2(x as f32, 0.0), x == 0)], &mut stick, |_| false, |_| true);
            }
            stick
        };
        let turn = |far: i32| slide_until(&pad, lean(far), vec2(0.0, -1.0), (0, -1));
        let back = |far: i32| slide_until(&pad, lean(far), vec2(-1.0, 0.0), (-1, 0));
        assert_eq!([20, 30, 60, 300].map(turn), [19.0; 4], "until 2026-12-29: 23, 30, 30, 30");
        assert_eq!([20, 30, 60, 300].map(back), [28.0, 38.0, 38.0, 38.0], "a relaxing thumb goes back up to 20 px");
        let view = Layout::new(844.0, 390.0, Insets::default(), true).area;
        let covered = (0..13 * 9).filter(|i| {
            let at = vec2((i % 13) as f32 * 60.0 + 30.0, (i / 13) as f32 * 60.0 + 30.0);
            let mut camera = Camera::default();
            camera.follow(Some(at), ARENA, view, 1.0, true);
            let f = camera.place(ARENA, view);
            let on = f.point() + at * (f.w / ARENA.x);
            on.x < 230.0 && on.y > 170.0
        });
        assert_eq!(covered.count(), 9, "tiles of 117, those at the field's left and bottom edge; 21 with the animal in the middle");
    }

    #[test]
    fn while_the_game_takes_it_a_tap_on_the_right_half_is_the_button_and_no_finger_from_the_left_ever_is() {
        let pad = test_pad();
        let read = |frames: &[&[Contact]], wide: bool| {
            let mut stick = Stick::default();
            frames.iter().map(|c| pad.read(c, &mut stick, |p| wide && p.y > 60.0, |_| true)).collect::<Vec<_>>()
        };
        let taps = |frames: &[&[Contact]]| {
            let mut stick = Stick::default();
            frames.iter().filter(|c| pad.read(c, &mut stick, |_| true, |_| true) && stick.tapped).count()
        };
        let (left, right, button) = (vec2(200.0, 200.0), vec2(500.0, 150.0), pad.action);
        assert_eq!((read(&[&[finger(1, right, true)]], true), read(&[&[finger(1, right, true)]], false)), (vec![true], vec![false]), "only while the game takes it");
        assert_eq!(read(&[&[finger(1, button, true)]], false), [true], "the button itself always");
        assert_eq!(read(&[&[finger(1, vec2(500.0, 30.0), true)]], true), [false], "not on the HUD");
        assert_eq!(read(&[&[finger(1, right, true)], &[finger(1, left, false)], &[]], true), [true, true, false], "held until it lifts, wherever it slides");
        let two = [finger(1, left, true), finger(2, vec2(300.0, 200.0), true)];
        assert_eq!(read(&[&two, &[finger(1, button, false), finger(2, right, false)]], true), [false, false], "neither the stick's finger nor a second one from the left, though both slide right");
        assert_eq!(read(&[&two, &[two[0], finger(3, right, true)]], true), [false, true], "a thumb of its own while the stick is held");
        assert_eq!(taps(&[&[finger(1, right, true)], &[finger(1, right, false)], &[finger(1, right, false)]]), 1, "a finger that stays down presses once");
        assert_eq!(taps(&[&[finger(1, right, true)], &[finger(1, right, false), finger(2, button, true)], &[finger(1, right, false)], &[finger(1, right, false), finger(3, button, true)]]), 3, "one resting on the right does not block the next taps");
        let mut stick = Stick::default();
        pad.read(&[finger(1, left, true)], &mut stick, |_| true, |_| true);
        assert!(pad.read(&[finger(1, right, true)], &mut stick, |_| true, |_| true) && stick.tapped && stick.touch.is_none(), "a tap that gets the lifted thumb's id is a tap: {stick:?}");
        let lay = Layout::new(844.0, 390.0, Insets::default(), true);
        for miss in [vec2(800.0, 56.0), vec2(787.0, 30.0), vec2(700.0, 30.0)] {
            assert!(!lay.on_hud(miss, None) && lay.near_hud(miss, None), "{miss} is a near miss of pause or the score");
        }
        assert!(!lay.near_hud(vec2(760.0, 80.0), None) && !lay.near_hud(lay.pad.as_ref().unwrap().action, None));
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
                let (c, r) = (pad.action, pad.action_radius);
                assert!(r * 2.0 >= 80.0, "{w}x{h}: button {r}");
                assert!(c.x - r >= inset.left - 0.01 && c.x + r <= w - inset.right + 0.01, "{w}x{h}: button off the side");
                assert!(c.y + r <= h - inset.bottom + 0.01 && c.y - r >= lay.hud_h, "{w}x{h}: button off the bottom");
                assert!(!pad.on_button(vec2(z.right(), c.y)), "{w}x{h}: the button reaches into the stick's zone");
                if !lay.overlay {
                    let field = lay.field_with(ARENA, true);
                    let framed = Rect::new(field.x - 6.0, field.y - 6.0, field.w + 12.0, field.h + 12.0);
                    let button = Rect::new(c.x - r, c.y - r, r * 2.0, r * 2.0);
                    assert!(!framed.overlaps(&button), "{w}x{h} {inset:?}: button over the field {field:?}");
                }
            }
        }
    }

    #[test]
    fn on_a_phone_on_its_side_the_field_fills_the_screen_under_a_small_hud_and_the_stick_has_the_left() {
        for (w, h) in [(844.0, 390.0), (780.0, 360.0), (932.0, 430.0), (667.0, 375.0), (740.0, 300.0)] {
            for inset in insets(w, h) {
                let lay = Layout::new(w, h, inset, true);
                let (view, pad) = (lay.area, lay.pad.as_ref().unwrap());
                assert!(lay.overlay && lay.columns.is_none(), "{w}x{h}: no columns");
                assert_eq!(view, Rect::new(inset.left, inset.top, w - inset.left - inset.right, h - inset.top - inset.bottom), "{w}x{h}: the field gets the whole safe area");
                let (panel, _) = lay.status(view, 2).unwrap();
                let a = pad.action_radius;
                let button = Rect::new(pad.action.x - a, pad.action.y - a, a * 2.0, a * 2.0);
                let hud = [("back", lay.menu), ("pause", lay.pause), ("score", lay.pill), ("status", panel), ("button", button)];
                for (i, (name, b)) in hud.iter().enumerate() {
                    assert!(b.x >= inset.left - 0.01 && b.right() <= w - inset.right + 0.01 && b.y >= inset.top - 0.01 && b.bottom() <= h - inset.bottom + 0.01, "{w}x{h} {inset:?}: {name} {b:?} off the safe area");
                    for (other, c) in &hud[i + 1..] {
                        assert!(!b.overlaps(c), "{w}x{h}: {name} over {other}");
                    }
                }
                assert!(panel.bottom() <= view.y + 90.0 && lay.pill.bottom() <= view.y + 60.0, "{w}x{h}: the status and the score stay along the top");
                assert!(button.w >= 80.0 && button.right() >= w - inset.right - 40.0 && button.bottom() >= h - inset.bottom - 40.0, "{w}x{h}: the button large, low on the right {button:?}");
                let z = pad.zone;
                assert!(z.x >= inset.left + EDGE - 0.01 && (z.right() - w / 2.0).abs() < 0.01 && z.y >= lay.menu.bottom() && z.bottom() <= h - inset.bottom + 0.01, "{w}x{h}: the stick's zone {z:?}");
                assert!(!pad.on_button(z.center()) && !lay.on_hud(z.center(), Some(panel)), "{w}x{h}: the stick starts anywhere in the left");
                assert!(lay.on_hud(panel.center(), Some(panel)) && lay.on_hud(lay.pill.center(), None) && lay.on_hud(lay.menu.center(), None), "{w}x{h}: a press on the HUD is not the stick's");
            }
        }
    }

    #[test]
    fn zoomed_in_on_a_phone_on_its_side_the_field_covers_the_screen_all_13_columns_by_about_6_rows() {
        for (w, h, whole, zoomed) in [(844.0, 390.0, 43.3, 78.0), (740.0, 360.0, 40.0, 72.0), (667.0, 375.0, 41.7, 75.0), (780.0, 360.0, 40.0, 72.0), (932.0, 430.0, 47.8, 86.0), (740.0, 300.0, 33.3, 60.0)] {
            let view = Layout::new(w, h, Insets::default(), true).area;
            let mut camera = Camera::default();
            let tile = |c: &Camera| c.place(ARENA, view).w / 13.0;
            assert!((tile(&camera) - whole).abs() < 0.05, "{w}x{h}: whole field, tile {}", tile(&camera));
            camera.follow(Some(ARENA / 2.0), ARENA, view, 1.0, false);
            let k = tile(&camera);
            assert!((k - zoomed).abs() < 0.05, "{w}x{h}: zoomed, tile {k}");
            let (cols, rows) = (view.w / k, view.h / k);
            assert!((8.8..=12.4).contains(&cols) && (rows - 5.0).abs() < 0.05, "{w}x{h}: {cols:.1} x {rows:.1} tiles in view");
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
        let mut walk = vec2(300.0, 200.0);
        for _ in 0..30 {
            walk.y += 4.0;
            camera.follow(Some(walk), ARENA, view, 1.0 / 60.0, false);
            assert!(covers(&camera), "no void at {walk}");
        }
        let f = camera.place(ARENA, view);
        let behind = view.center().y - (f.y + walk.y * f.h / ARENA.y);
        assert!(behind.abs() < 30.0, "walking four tiles a second, the player {behind} px from the middle");
        for _ in 0..30 {
            camera.follow(None, ARENA, view, 1.0 / 60.0, false);
        }
        let f = camera.place(ARENA, view);
        let inside = f.x >= view.x - 0.01 && f.y >= view.y - 0.01 && f.right() <= view.right() + 0.01 && f.bottom() <= view.bottom() + 0.01;
        assert!(camera.zoom == 0.0 && inside, "out again, the whole field in view: {f:?}");
    }

    #[test]
    fn at_ten_frames_a_second_the_view_trails_a_walking_animal_by_under_a_third_of_a_tile() {
        let view = Layout::new(844.0, 390.0, Insets::default(), true).area;
        let mut camera = Camera::default();
        let mut walk = vec2(390.0, 130.0);
        crate::common::set_real_dt(0.1);
        for frame in 0..28 {
            walk.y += if frame < 20 { 0.0 } else { 24.0 };
            camera.follow(Some(walk), ARENA, view, 1.0 / 30.0, false);
        }
        crate::common::set_real_dt(0.0);
        let aimed = walk.y - (view.size() / zoomed(ARENA, view)).y * AIM.y;
        let behind = aimed - camera.centre.y;
        assert!((0.0..20.0).contains(&behind), "{behind} units behind, a tile is 60");
    }

    #[test]
    fn under_reduced_motion_the_camera_cuts_and_holds_still_until_a_quarter_view_behind() {
        let view = Layout::new(844.0, 390.0, Insets::default(), true).area;
        let mut camera = Camera::default();
        let start = vec2(390.0, 270.0);
        camera.follow(Some(start), ARENA, view, 1.0 / 60.0, true);
        assert_eq!(camera.zoom, 1.0, "zoomed in at once");
        let aimed = camera.centre;
        assert!((aimed.y - start.y - 30.0).abs() < 0.01 && aimed.x < start.x - 60.0, "the player right of the view's middle and above it: {camera:?}");
        let held = camera.place(ARENA, view);
        camera.follow(Some(start + vec2(60.0, 30.0)), ARENA, view, 1.0 / 60.0, true);
        assert_eq!(camera.place(ARENA, view), held, "a tile's walk moves nothing");
        camera.follow(Some(start + vec2(160.0, 100.0)), ARENA, view, 1.0 / 60.0, true);
        assert!(camera.centre.y > start.y + 80.0 && camera.centre.x == aimed.x, "a quarter of a view off down, it cuts down (to the field's edge): {camera:?}");
        camera.follow(Some(vec2(390.0, 520.0)), ARENA, view, 1.0 / 60.0, true);
        let f = camera.place(ARENA, view);
        assert!(f.y + 520.0 * f.h / ARENA.y < view.bottom(), "the player at the field's edge stays in view: {f:?}");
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
                        assert!(lay.overlay || !b.overlaps(&field), "{w}x{h}: button {i} over the field");
                        for c in buttons.iter().skip(i + 1) {
                            assert!(!b.overlaps(c), "{w}x{h}: buttons overlap");
                        }
                        if let Some(pad) = &lay.pad {
                            assert!(lay.on_hud(b.center(), None) && !pad.on_button(b.center()), "{w}x{h}: button {i} in the pad's reach");
                        }
                    }
                    if let Some((panel, _)) = lay.status(field, 3) {
                        assert!(lay.overlay || !panel.overlaps(&field), "{w}x{h}: status panel over the field");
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
                        let items = 3;
                        let panel = lay.status(field, items);
                        assert!(panel.is_some(), "{w}x{h} {inset:?} pad {with_pad} field {size}: no status panel");
                        let (r, _) = panel.unwrap();
                        assert!(r.h >= items as f32 * COMPACT_ROW, "{w}x{h}: panel {r:?}");
                        assert!(lay.overlay || !r.overlaps(&field), "{w}x{h}: panel over the field");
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
            assert!(lay.columns.is_some() != with_pad && lay.overlay == with_pad && field.h >= before + 40.0, "field {field:?}");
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

    type Want = Option<(i32, i32)>;
    type ThumbPath = (&'static str, Vec<(Vec2, Want)>, bool);

    struct Pen {
        at: Vec2,
        path: Vec<(Vec2, Want)>,
    }

    impl Pen {
        fn down(at: Vec2) -> Pen {
            Pen { at, path: vec![(at, None)] }
        }

        fn shake(&self) -> Vec2 {
            let n = self.path.len() as f32;
            vec2((n * 2.3).sin(), (n * 1.7).cos()) * 1.5
        }

        fn slide(mut self, way: Vec2, px: f32, step: f32, want: Want, after: f32) -> Pen {
            let mut gone = 0.0;
            while gone < px {
                gone = (gone + step).min(px);
                let at = self.at + way * gone;
                let judged = if gone >= after { want } else { None };
                self.path.push((at + self.shake(), judged));
            }
            self.at += way * px;
            self
        }

        fn arc(mut self, d: Vec2, px: f32, sweep: f32, want: Want, after: f32) -> Pen {
            let steps = (px / 8.0).ceil() as usize;
            let mut gone = 0.0;
            for i in 0..steps {
                let turn = (-sweep + 2.0 * sweep * i as f32 / steps as f32).to_radians();
                self.at += Vec2::from_angle(turn).rotate(d) * (px / steps as f32);
                gone += px / steps as f32;
                self.path.push((self.at + self.shake(), if gone >= after { want } else { None }));
            }
            self
        }

        fn hold(mut self, frames: usize, want: Want) -> Pen {
            for _ in 0..frames {
                let at = self.at + self.shake();
                self.path.push((at, want));
            }
            self
        }
    }

    fn way(d: (i32, i32), degrees: f32) -> Vec2 {
        Vec2::from_angle(degrees.to_radians()).rotate(vec2(d.0 as f32, d.1 as f32))
    }

    fn thumb_paths(zone: Rect) -> Vec<ThumbPath> {
        let mut out = Vec::new();
        let origins = [(0.25, 0.5), (0.5, 0.5), (0.75, 0.75), (0.9, 0.35)].map(|(fx, fy)| vec2(zone.x + zone.w * fx, zone.y + zone.h * fy));
        for o in origins {
            for d in [(1, 0), (0, 1), (-1, 0), (0, -1)] {
                let side = (-d.1, d.0);
                let back = (-d.0, -d.1);
                let lean = |o: Vec2| Pen::down(o).slide(way(d, 0.0), 60.0, 8.0, Some(d), 18.0).hold(8, Some(d));
                out.push(("land and slide, 10 degrees off", Pen::down(o).slide(way(d, 10.0), 60.0, 8.0, Some(d), 18.0).hold(20, Some(d)).path, true));
                out.push(("sloppy, 32 degrees off", Pen::down(o).slide(way(d, -32.0), 60.0, 8.0, Some(d), 18.0).hold(20, Some(d)).path, true));
                out.push(("arc, sweeping 56 degrees", Pen::down(o).arc(way(d, 0.0), 80.0, 28.0, Some(d), 18.0).hold(20, Some(d)).path, true));
                out.push(("lean, then relax 20 px back", lean(o).slide(way(back, 0.0), 20.0, 4.0, Some(d), 0.0).hold(20, Some(d)).path, true));
                out.push(("lean, then the thumb rolls 10 px", lean(o).slide(way(side, 0.0), 10.0, 3.0, Some(d), 0.0).slide(way(side, 180.0), 20.0, 3.0, Some(d), 0.0).slide(way(side, 0.0), 10.0, 3.0, Some(d), 0.0).hold(10, Some(d)).path, true));
                out.push(("L: lean, then 50 px across", lean(o).slide(way(side, -8.0), 50.0, 8.0, Some(side), 34.0).hold(20, Some(side)).path, true));
                out.push(("short re-aim, 36 px across", lean(o).slide(way(side, 0.0), 36.0, 6.0, Some(side), 34.0).hold(20, Some(side)).path, true));
                out.push(("quick reversal", lean(o).slide(way(back, 0.0), 110.0, 12.0, Some(back), 80.0).hold(20, Some(back)).path, true));
                let still = Pen::down(o).slide(way(d, 0.0), 30.0, 6.0, Some(d), 18.0).hold(8, Some(d));
                out.push(("lean 30 px, back to the touch: stop", still.slide(way(back, 0.0), 30.0, 5.0, None, 0.0).hold(20, Some((0, 0))).path, true));
                let beside = vec2(side.0 as f32, side.1 as f32) * 45.0 - vec2(d.0 as f32, d.1 as f32) * 60.0;
                out.push(("re-aim to beside the touch", lean(o).slide(beside.normalize(), beside.length(), 6.0, None, 0.0).hold(20, Some(side)).path, true));
                let mut round = lean(o);
                for i in 1..=10 {
                    let a = i as f32 * 9.0;
                    round.at = o + way(d, -a * (side.0 * d.1 - side.1 * d.0) as f32) * 60.0;
                    round.path.push((round.at, if a >= 55.0 { Some(side) } else { None }));
                }
                out.push(("round the touch to beside it", round.hold(20, Some(side)).path, false));
                for (far, name) in [(50.0, "lean 50 px, back to the touch: stop"), (60.0, "lean 60 px, back to the touch: stop"), (80.0, "lean 80 px, back to the touch: stop")] {
                    let long = Pen::down(o).slide(way(d, 0.0), far, 8.0, Some(d), 18.0).hold(8, Some(d));
                    out.push((name, long.slide(way(back, 0.0), far, 5.0, None, 0.0).hold(20, Some((0, 0))).path, false));
                }
                for (by, name) in [(26.0, "lean, then relax 26 px back"), (32.0, "lean, then relax 32 px back"), (40.0, "lean, then relax 40 px back")] {
                    out.push((name, lean(o).slide(way(back, 0.0), by, 4.0, Some(d), 0.0).hold(20, Some(d)).path, false));
                }
                for (across, name) in [(24.0, "short re-aim, 24 px across"), (20.0, "short re-aim, 20 px across")] {
                    out.push((name, lean(o).slide(way(side, 0.0), across, 4.0, Some(side), across).hold(20, Some(side)).path, true));
                }
                for (across, back, name) in [(22.0, 8.0, "re-aim 22 px, then relax 8"), (20.0, 5.0, "re-aim 20 px, then relax 5")] {
                    let turned = lean(o).slide(way(side, 0.0), across, 2.0, None, 0.0).hold(3, Some(side));
                    out.push((name, turned.slide(way(side, 180.0), back, 2.0, None, 0.0).hold(20, Some(side)).path, true));
                }
                out.push(("short re-aim, 32 px across", lean(o).slide(way(side, 0.0), 32.0, 4.0, Some(side), 32.0).hold(20, Some(side)).path, true));
            }
        }
        out
    }

    #[test]
    fn replayed_thumb_paths_steer_the_way_the_thumb_means_at_the_three_phone_sizes() {
        let mut worst: f32 = 0.0;
        for (w, h) in [(844.0, 390.0), (780.0, 360.0), (932.0, 430.0)] {
            let pad = Layout::new(w, h, Insets::default(), true).pad.unwrap();
            let mut rows: Vec<(&str, u32, u32, u32, u32, bool)> = Vec::new();
            for (name, path, asserted) in thumb_paths(pad.zone) {
                let mut stick = Stick::default();
                let (mut judged, mut wrong, mut stopped, mut back) = (0, 0, 0, 0);
                for (i, &(at, want)) in path.iter().enumerate() {
                    pad.read(&[finger(7, at, i == 0)], &mut stick, |_| false, |_| true);
                    if let Some(want) = want {
                        judged += 1;
                        if stick.dir != want {
                            wrong += 1;
                            stopped += u32::from(stick.dir == (0, 0));
                            back += u32::from(want != (0, 0) && stick.dir == (-want.0, -want.1));
                        }
                    }
                }
                match rows.iter_mut().find(|r| r.0 == name) {
                    Some(r) => (r.1, r.2, r.3, r.4) = (r.1 + judged, r.2 + wrong, r.3 + stopped, r.4 + back),
                    None => rows.push((name, judged, wrong, stopped, back, asserted)),
                }
            }
            println!("{w}x{h} (stick radius {}):", pad.stick_radius);
            let (mut all, mut bad) = (0, 0);
            for (name, judged, wrong, stopped, back, asserted) in &rows {
                let pct = |n: u32| 100.0 * n as f32 / *judged as f32;
                let kept = if *asserted { "" } else { "  (reported, not asserted)" };
                println!("  {name:36} wrong {:5.1}% (stopped {:5.1}%, the other way {:5.1}%, any other {:5.1}%){kept}", pct(*wrong), pct(*stopped), pct(*back), pct(*wrong - *stopped - *back));
                (all, bad) = (all + judged, bad + wrong);
                if *asserted {
                    worst = worst.max(pct(*wrong));
                }
            }
            println!("  {:34} wrong {:5.1}%", "all", 100.0 * bad as f32 / all as f32);
        }
        assert!(worst <= 5.0, "a kind of thumb path read wrong {worst:.1}% of its frames");
    }

}
