//! The entry screens both card games share ("Chọn bàn"): the friends card
//! (make a room, enter a code) and, under it, a card per practice room
//! (Tiến lên) or a row per action (Poker). Set out in CSS pixels from the
//! field's size and scale, so a button is the same size on every screen and
//! never smaller than a fingertip, then kept in field units; drawn on the
//! calm card-room tokens (`theme`). The games give plain data and route the
//! taps.

use crate::art::{self, Frame};
use crate::i18n::{self, tr, S};
use crate::table_ui::{self, width};
use crate::theme::{self, ty, Palette};
use macroquad::prelude::*;
use std::cell::Cell;

/// A bot's level, as the room card names it.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Bot {
    Easy,
    Normal,
    Hard,
}

/// A practice room as its card shows it.
#[derive(Clone, Copy, Debug)]
pub struct RoomSpec<'a> {
    pub name: S,
    /// The bots at the table, one per seat.
    pub bots: &'a [Bot],
    /// How hard the room is, 1 to 3 (the level dots).
    pub level: u8,
    /// Reward points multiplied by this.
    pub mult: u32,
}

/// What the tiles under the friends card are.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    /// Practice rooms: a card of three lines each.
    Rooms,
    /// Actions: a row of two lines each.
    Actions,
}

/// The most tiles a picker has.
pub const MAX_TILES: usize = 3;
const MAX_WIDTH: f32 = 720.0;
const NARROW: f32 = 300.0;
const SHORT: f32 = 280.0;
const LINE: f32 = 18.0;
const CLEAR: f32 = 2.0;

type Key = (f32, f32, f32, bool, Kind, usize);

thread_local! {
    static LAST: Cell<Option<(Key, Picker)>> = const { Cell::new(None) };
}

/// Where the parts of an entry screen sit, in field units.
#[derive(Clone, Copy, Debug)]
pub struct Picker {
    k: f32,
    portrait: bool,
    kind: Kind,
    centre: f32,
    title_y: f32,
    tagline_y: f32,
    tag_lines: usize,
    /// The friends card and its buttons: create a room, enter a code.
    pub friends: Rect,
    pub create: Rect,
    pub code: Rect,
    label_y: f32,
    tiles: [Rect; MAX_TILES],
    count: usize,
}

impl Picker {
    /// The picker for a field `size` drawn at `unit_px` CSS pixels per field
    /// unit, with `tiles` tiles of `kind` (at most `MAX_TILES`). Buttons are
    /// 46 to 52 px tall and tiles at least 52 px. The stack is then moved, or
    /// the tiles pushed down, until the middle of the field lies on no target
    /// (the browser check's first tap lands there). A field too small for
    /// that (a phone under its browser's bars) gets the same screen shrunk to
    /// fit, smaller than a fingertip rather than cut off.
    pub fn new(size: Vec2, unit_px: f32, portrait: bool, kind: Kind, tiles: usize) -> Picker {
        let key = (size.x, size.y, unit_px, portrait, kind, tiles);
        if let Some((k, p)) = LAST.with(|c| c.get()) {
            if k == key {
                return p;
            }
        }
        let p = Self::search(size, unit_px, portrait, kind, tiles);
        LAST.with(|c| c.set(Some((key, p))));
        p
    }

    fn search(size: Vec2, unit_px: f32, portrait: bool, kind: Kind, tiles: usize) -> Picker {
        let n = tiles.clamp(1, MAX_TILES);
        let mut u = unit_px.max(0.05);
        let p = loop {
            if let Some(p) = Self::place(size * u, portrait, kind, n) {
                break p;
            }
            if u >= 4.0 {
                break Self::lay(size.x * u, size.y * u, portrait, kind, n, 0.0, 0.0).0;
            }
            u += 0.02;
        };
        let k = 1.0 / u;
        let unit = |r: Rect| Rect::new(r.x * k, r.y * k, r.w * k, r.h * k);
        Picker {
            k,
            centre: p.centre * k,
            title_y: p.title_y * k,
            tagline_y: p.tagline_y * k,
            friends: unit(p.friends),
            create: unit(p.create),
            code: unit(p.code),
            label_y: p.label_y * k,
            tiles: p.tiles.map(unit),
            ..p
        }
    }

    fn place(field: Vec2, portrait: bool, kind: Kind, n: usize) -> Option<Picker> {
        if !Self::lay(field.x, field.y, portrait, kind, n, 0.0, 0.0).1 {
            return None;
        }
        let mid = field / 2.0;
        for push in 0..48 {
            for step in 0..40 {
                let shift = if step % 2 == 0 { step / 2 } else { -(step / 2 + 1) };
                let (p, fits) = Self::lay(field.x, field.y, portrait, kind, n, shift as f32 * 2.0, push as f32 * 2.0);
                if fits && !p.targets().any(|r| grown(r, CLEAR).contains(mid)) {
                    return Some(p);
                }
            }
        }
        None
    }

    #[inline(never)]
    fn lay(w: f32, h: f32, portrait: bool, kind: Kind, n: usize, shift: f32, push: f32) -> (Picker, bool) {
        let rooms = kind == Kind::Rooms;
        let margin = if w < NARROW { 12.0 } else { 16.0 };
        let cw = (w - 2.0 * margin).min(MAX_WIDTH);
        let x0 = (w - cw) / 2.0;
        let narrow = cw < NARROW;
        let short = !portrait && h < SHORT;
        let big = rooms && !narrow && !short;
        let tag_lines = if short { 0 } else if rooms && narrow { 2 } else { 1 };
        let title = if big { 34.0 } else { 28.0 };
        let head = title + tag_lines as f32 * LINE + 12.0;
        let (fh, create, code);
        if portrait {
            let pad = if narrow { 12.0 } else { 16.0 };
            let by = if narrow { pad + 32.0 + 17.0 + 2.0 * LINE + 11.0 } else { pad + 35.0 + LINE + 11.0 };
            let bh = if narrow { 48.0 } else { 52.0 };
            let bw = cw - 2.0 * pad - 8.0;
            let share = if narrow { 0.5 } else { 0.56 };
            fh = by + bh + pad;
            create = Rect::new(pad, by, bw * share, bh);
            code = Rect::new(pad + bw * share + 8.0, by, bw * (1.0 - share), bh);
        } else {
            let (bh, pv) = if short { (46.0, 7.0) } else { (52.0, 10.0) };
            fh = bh + 2.0 * pv;
            let code_w = (cw * 0.2).clamp(96.0, 150.0);
            let create_w = (cw * 0.26).clamp(110.0, 190.0);
            code = Rect::new(cw - 12.0 - code_w, pv, code_w, bh);
            create = Rect::new(code.x - 8.0 - create_w, pv, create_w, bh);
        }
        let label = if !rooms { 10.0 } else if short { 22.0 } else { 26.0 };
        let gap = if portrait || short { 8.0 } else { 12.0 };
        let (lo, hi) = match (kind, portrait) {
            (Kind::Rooms, true) => (60.0, 92.0),
            (Kind::Rooms, false) => (74.0, 150.0),
            (Kind::Actions, _) => (52.0, 64.0),
        };
        let nn = n as f32;
        let stacked = if portrait { nn } else { 1.0 };
        let fixed = head + fh + label + push;
        let slack = (h - fixed - stacked * hi - (stacked - 1.0) * gap - 8.0).max(0.0);
        let rest = if portrait { (slack * 0.3).min(32.0) } else { slack / 2.0 };
        let top = (rest.floor() + shift).clamp(0.0, slack);
        let fy = top + head;
        let ty = top + fixed;
        let room = (h - ty - 8.0 - (stacked - 1.0) * gap) / stacked;
        let th = room.clamp(lo, hi);
        let tw = if portrait { cw } else { (cw - (nn - 1.0) * gap) / nn };
        let tiles = std::array::from_fn(|i| {
            let i = i.min(n - 1) as f32;
            if portrait {
                Rect::new(x0, ty + i * (th + gap), cw, th)
            } else {
                Rect::new(x0 + i * (tw + gap), ty, tw, th)
            }
        });
        let picker = Picker {
            k: 1.0,
            portrait,
            kind,
            centre: w / 2.0,
            title_y: top + title - 7.0,
            tagline_y: top + title + 14.0,
            tag_lines,
            friends: Rect::new(x0, fy, cw, fh),
            create: create.offset(vec2(x0, fy)),
            code: code.offset(vec2(x0, fy)),
            label_y: fy + fh + label - 8.0 + push,
            tiles,
            count: n,
        };
        (picker, room >= lo - 0.01)
    }

    /// The tiles, in order.
    pub fn tiles(&self) -> &[Rect] {
        &self.tiles[..self.count]
    }

    /// Everything a tap picks: the tiles and the friends card's buttons.
    pub fn targets(&self) -> impl Iterator<Item = Rect> + '_ {
        self.tiles().iter().copied().chain([self.create, self.code])
    }

    /// The tile under `p`, if any.
    pub fn tile_at(&self, p: Vec2) -> Option<usize> {
        self.tiles().iter().position(|r| r.contains(p))
    }

    /// The baseline of the line a card table reports as its status: the
    /// line under the title, or the title where there is no room for one.
    pub fn status_y(&self) -> f32 {
        if self.tag_lines == 0 {
            self.title_y
        } else {
            self.tagline_y
        }
    }

    /// Names the tiles, and the friends card's buttons while they work, as
    /// hub targets (in field units).
    pub fn register(&self, out: &mut Vec<(&'static str, Rect)>, tiles: &[&'static str], online: bool) {
        out.extend(tiles.iter().copied().zip(self.tiles().iter().copied()));
        if online {
            out.extend([("create", self.create), ("code", self.code)]);
        }
    }

    fn pen<'a>(&self, p: &'a Palette, r: Rect) -> (Pen<'a>, f32, f32) {
        (Pen { p, o: r.point(), k: self.k }, r.w / self.k, r.h / self.k)
    }

    /// The title and the quiet line under it (broken in two at its " · "
    /// where the screen is narrow, left out where it is short).
    pub fn header(&self, p: &Palette, title: &str, line: &str) {
        let w = self.friends.w / self.k;
        let pen = Pen { p, o: vec2(self.centre, 0.0), k: self.k };
        let big = self.kind == Kind::Rooms && self.tag_lines == 1;
        pen.say(title, 0.0, self.title_y / self.k, if big { ty::TITLE_L } else { ty::TITLE }, w, p.text_hi, 0.5);
        let y = self.tagline_y / self.k;
        match (self.tag_lines, line.split_once(" · ")) {
            (0, _) => {}
            (2, Some((a, b))) => {
                pen.say(a, 0.0, y, ty::LABEL, w, p.text_mid, 0.5);
                pen.say(b, 0.0, y + LINE, ty::LABEL, w, p.text_mid, 0.5);
            }
            _ => {
                pen.say(line, 0.0, y, ty::LABEL, w, p.text_mid, 0.5);
            }
        }
    }

    /// The way to play with friends: make a private room or enter a code.
    /// Without a server (`online` false) both buttons are grey and the card
    /// says why first, in amber.
    pub fn friends(&self, p: &Palette, online: bool) {
        let (pen, w, h) = self.pen(p, self.friends);
        pen.tile(w, h, 1.5, p.accent, p.accent_soft);
        let on = [(tr(S::LbFriendsBody), p.text_mid), (tr(S::LbFriendsBots), p.text_mid)];
        let off = [(tr(S::LbOffline), p.amber), (tr(S::LbFriendsBody), p.text_low)];
        let parts = if online { &on } else { &off };
        let title = tr(S::LbFriends);
        if self.portrait {
            let narrow = w < NARROW;
            let (pad, d) = if narrow { (12.0, 32.0) } else { (16.0, 40.0) };
            pen.people(pad + d / 2.0, pad + d / 2.0, d / 2.0);
            let x = pad + d + 12.0;
            pen.say(title, x, if narrow { pad + 22.0 } else { pad + 13.0 }, ty::HEAD, w - x - pad, p.text_hi, 0.0);
            if narrow {
                pen.para(parts, pad, pad + d + 17.0, w - 2.0 * pad, 3, 0.0);
            } else {
                pen.para(parts, x, pad + 35.0, w - x - pad, 2, 0.0);
            }
        } else {
            let icon = w >= 480.0;
            if icon {
                pen.people(32.0, h / 2.0, 20.0);
            }
            let x = if icon { 64.0 } else { 14.0 };
            let room = (self.create.x - self.friends.x) / self.k - 12.0 - x;
            pen.say(title, x, h / 2.0 - 4.0, ty::HEAD, room, p.text_hi, 0.0);
            pen.para(&parts[..1], x, h / 2.0 + 15.0, room, 1, 0.0);
        }
        self.button(p, self.create, tr(S::LbCreate), true, online);
        self.button(p, self.code, tr(S::LbCode), false, online);
    }

    fn button(&self, p: &Palette, r: Rect, label: &str, primary: bool, on: bool) {
        let (pen, w, h) = self.pen(p, r);
        let (fill, ink) = match (on, primary) {
            (false, _) => (p.s2, p.text_off),
            (true, true) => (p.accent, p.accent_ink),
            (true, false) => (p.s2, p.text_hi),
        };
        if primary && on {
            pen.rrect(0.0, 2.0, w, h, 14.0, p.accent_lip);
        }
        pen.rrect(0.0, 0.0, w, h, 14.0, fill);
        pen.say(label, w / 2.0, h / 2.0 + 5.5, ty::BODY, w - 16.0, ink, 0.5);
    }

    /// The practice rooms: the line over them, then a card per room saying
    /// who you play (the bots' heads and levels), how hard (the dots) and
    /// what for. `focus`: the room Space deals (the accent edge); `last`:
    /// the room played last, marked where there is room for the word.
    pub fn rooms(&self, p: &Palette, rooms: &[RoomSpec], focus: Option<usize>, last: Option<usize>) {
        let (pen, w, _) = self.pen(p, Rect::new(self.friends.x, self.label_y, self.friends.w, 0.0));
        if w >= 330.0 {
            pen.say(tr(S::LbPractice), 4.0, 0.0, ty::LABEL, w / 2.0, p.text_mid, 0.0);
            pen.say(tr(S::LbNoCoins), w - 4.0, 0.0, ty::META, w / 2.0 - 12.0, p.text_low, 1.0);
        } else {
            pen.say(tr(S::LbNoCoins), 4.0, 0.0, ty::META, w - 8.0, p.text_low, 0.0);
        }
        for (i, (r, spec)) in self.tiles().iter().zip(rooms).enumerate() {
            self.room(p, *r, spec, focus == Some(i), last == Some(i));
        }
    }

    fn room(&self, p: &Palette, r: Rect, spec: &RoomSpec, focus: bool, last: bool) {
        let (pen, w, h) = self.pen(p, r);
        pen.tile(w, h, if focus { 1.5 } else { 1.0 }, if focus { p.accent } else { p.line }, p.s1);
        let block = (h - 55.0) / 2.0 + 14.0;
        let (heads, head_y, disc, disc_r, x, y, right, dots);
        if self.portrait {
            heads = h >= 76.0 && w >= 300.0;
            head_y = h / 2.0;
            disc_r = if h >= 76.0 { 20.0 } else { 16.0 };
            disc = Some(vec2(w - 14.0 - disc_r, h / 2.0 + if h >= 84.0 { 6.0 } else { 0.0 }));
            x = if heads { 108.0 } else { 16.0 };
            y = block;
            right = w - 24.0 - 2.0 * disc_r;
            dots = (h >= 84.0).then_some(vec2(w - 40.0, 15.0));
        } else {
            heads = h >= 120.0 && w >= 150.0;
            head_y = 30.0;
            disc_r = if heads { 16.0 } else { 14.0 };
            disc = if heads {
                Some(vec2(w - 28.0, 30.0))
            } else {
                (w >= 150.0).then_some(vec2(w - 26.0, h / 2.0))
            };
            x = 14.0;
            y = if heads { 49.0 + (h - 104.0) / 2.0 + 14.0 } else { block };
            right = if heads || disc.is_none() { w - 14.0 } else { w - 48.0 };
            dots = (heads && w >= 188.0).then_some(vec2(w - 78.0, 30.0));
        }
        if heads {
            for i in 0..spec.bots.len().min(3) {
                let c = pen.at(30.0 + i as f32 * 26.0, head_y);
                art::disc(c, 19.0 * self.k, p.s1);
                art::disc(c, 17.0 * self.k, p.s2);
                table_ui::robot(c + vec2(0.0, self.k), 13.0 * self.k, i as u8 + 1, 0.0, false);
            }
        }
        let inline = dots.is_none() && right - x >= 140.0;
        let name_right = if inline { right - 36.0 } else { right };
        let dots = dots.or(inline.then_some(vec2(right - 24.0, y - 5.0)));
        for d in dots.iter().flat_map(|at| (0..3u8).map(move |d| (*at, d))) {
            pen.disc(d.0.x + d.1 as f32 * 12.0, d.0.y, 4.0, if d.1 < spec.level { p.accent } else { p.s3 });
        }
        if let Some(c) = disc {
            pen.play(c.x, c.y, disc_r, true);
        }
        let name = pen.say(tr(spec.name), x, y, ty::HEAD, name_right - x, p.text_hi, 0.0);
        pen.say(&who(spec), x, y + 20.0, ty::LABEL, right - x, p.text_mid, 0.0);
        let reward = pen.say(&i18n::filled(S::LbReward, &[spec.mult]), x, y + 38.0, ty::META, right - x, p.text_low, 0.0);
        if last {
            let word = tr(S::LbLast);
            let cw = width(word, ty::META * self.k) / self.k + 14.0;
            let at = if x + name + 8.0 + cw <= name_right {
                Some(vec2(x + name + 8.0, y))
            } else if x + reward + 8.0 + cw <= right {
                Some(vec2(right - cw, y + 38.0))
            } else {
                None
            };
            if let Some(at) = at {
                pen.rrect(at.x, at.y - 13.5, cw, 19.0, 9.5, p.accent_soft);
                pen.say(word, at.x + cw / 2.0, at.y, ty::META, cw, p.accent, 0.5);
            }
        }
    }

    /// Tile `i` as an action: a title, a quiet line under it and a play
    /// disc; the whole row is the target. While it cannot be used it is
    /// grey and its line, in amber, says why; `focus` draws the accent edge
    /// (the action Space takes).
    pub fn action(&self, p: &Palette, i: usize, title: &str, line: &str, on: bool, focus: bool) {
        let Some(&r) = self.tiles().get(i) else { return };
        let (pen, w, h) = self.pen(p, r);
        pen.tile(w, h, if focus { 1.5 } else { 1.0 }, if focus { p.accent } else { p.line }, p.s1);
        let disc_r = if w >= NARROW { 18.0 } else { 14.0 };
        let room = w - 38.0 - 2.0 * disc_r;
        pen.say(title, 16.0, h / 2.0 - 3.0, ty::BODY, room, if on { p.text_hi } else { p.text_off }, 0.0);
        pen.say(line, 16.0, h / 2.0 + 15.0, ty::META, room, if on { p.text_mid } else { p.amber }, 0.0);
        pen.play(w - 12.0 - disc_r, h / 2.0, disc_r, on);
    }

    /// In place of the friends card and the tiles: `text` (amber when
    /// `warn`) and, where the first tile is, a button to go back.
    pub fn waiting(&self, p: &Palette, text: &str, warn: bool, back: &str) {
        let (pen, w, h) = self.pen(p, self.friends);
        pen.tile(w, h, 1.0, p.line, p.s1);
        pen.para(&[(text, if warn { p.amber } else { p.text_mid })], w / 2.0, h / 2.0 - 4.0, w - 32.0, 2, 0.5);
        self.button(p, self.tiles[0], back, false, true);
    }
}

/// The palette of the card look in the settings.
pub fn pal() -> &'static Palette {
    let s = crate::cards_art::settings();
    theme::pal(s.neon, s.red_felt)
}

fn grown(r: Rect, by: f32) -> Rect {
    Rect::new(r.x - by, r.y - by, r.w + 2.0 * by, r.h + 2.0 * by)
}

struct Pen<'a> {
    p: &'a Palette,
    o: Vec2,
    k: f32,
}

impl Pen<'_> {
    fn at(&self, x: f32, y: f32) -> Vec2 {
        self.o + vec2(x, y) * self.k
    }

    fn rrect(&self, x: f32, y: f32, w: f32, h: f32, radius: f32, c: Color) {
        let at = self.at(x, y);
        art::rrect(Rect::new(at.x, at.y, w * self.k, h * self.k), radius * self.k, c);
    }

    fn disc(&self, x: f32, y: f32, r: f32, c: Color) {
        art::disc(self.at(x, y), r * self.k, c);
    }

    fn tile(&self, w: f32, h: f32, edge: f32, edge_c: Color, fill: Color) {
        self.rrect(0.0, 2.0, w, h, 18.0, Color::new(0.0, 0.0, 0.0, 0.22));
        self.rrect(0.0, 0.0, w, h, 18.0, edge_c);
        self.rrect(edge, edge, w - 2.0 * edge, h - 2.0 * edge, 18.0 - edge, fill);
    }

    fn play(&self, x: f32, y: f32, r: f32, on: bool) {
        self.disc(x, y, r, if on { self.p.accent } else { self.p.s2 });
        let ink = if on { self.p.accent_ink } else { self.p.text_off };
        Frame::new(self.at(x, y), 0.0, self.k * r / 20.0).tri((-5.0, -8.0), (-5.0, 8.0), (9.0, 0.0), ink);
    }

    fn people(&self, x: f32, y: f32, r: f32) {
        let f = Frame::new(self.at(x, y), 0.0, self.k * r / 20.0);
        let ink = self.p.accent_ink;
        f.disc(0.0, 0.0, 20.0, self.p.accent);
        f.disc(5.0, -5.0, 4.0, ink);
        f.half(5.0, 7.0, 7.0, 6.0, true, ink);
        f.disc(-4.0, -4.0, 5.0, ink);
        f.half(-4.0, 9.0, 8.5, 8.0, true, ink);
    }

    fn say(&self, s: &str, x: f32, y: f32, dp: f32, room: f32, c: Color, align: f32) -> f32 {
        let k = self.k;
        let size = table_ui::fit(s, dp * k, room * k).max(13.0 * k);
        let cut;
        let text = if width(s, size) <= (room + 0.5) * k {
            s
        } else {
            let mut t = String::new();
            for ch in s.chars() {
                t.push(ch);
                t.push('…');
                let over = width(&t, size) > room * k;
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
        let at = self.at(x, y);
        table_ui::put(text, at.x + (0.5 - align) * w, at.y, size, c);
        w / k
    }

    fn para(&self, parts: &[(&str, Color)], x: f32, y: f32, room: f32, max: usize, align: f32) {
        let mut row = 0;
        for &(s, c) in parts {
            let starts = wrap(s, 13.0 * self.k, room * self.k);
            for (i, &a) in starts.iter().enumerate() {
                if row == max {
                    return;
                }
                let b = if row + 1 == max { s.len() } else { starts.get(i + 1).copied().unwrap_or(s.len()) };
                self.say(s[a..b].trim_end(), x, y + row as f32 * LINE, ty::LABEL, room, c, align);
                row += 1;
                if b == s.len() {
                    break;
                }
            }
        }
    }
}

fn wrap(s: &str, size: f32, room: f32) -> Vec<usize> {
    let mut starts = vec![0];
    let mut space = None;
    for (i, c) in s.char_indices().chain([(s.len(), ' ')]) {
        if c != ' ' {
            continue;
        }
        let start = *starts.last().unwrap_or(&0);
        if let Some(at) = space.filter(|&at| at > start && width(&s[start..i], size) > room) {
            starts.push(at + 1);
        }
        space = Some(i);
    }
    starts
}

fn bot_name(b: Bot) -> &'static str {
    tr([S::LbEasy, S::LbNormal, S::LbHard][b as usize])
}

fn who(spec: &RoomSpec) -> String {
    let mut out = i18n::filled(S::LbBots, &[spec.bots.len() as u32]);
    let same = spec.bots.windows(2).all(|p| p[0] == p[1]);
    for (i, &b) in spec.bots.iter().enumerate().take(if same { 1 } else { spec.bots.len() }) {
        out.push_str(if i == 0 { " · " } else { ", " });
        out.push_str(bot_name(b));
    }
    out
}

#[cfg(test)]
pub const SCALES: [(bool, f32, f32); 2] = [(true, 0.57, 1.3), (false, 0.4, 2.6)];

#[cfg(test)]
pub const SMALLEST: f32 = 0.3;

#[cfg(test)]
pub fn scales(portrait: bool) -> impl Iterator<Item = f32> {
    let (_, lo, hi) = SCALES[if portrait { 0 } else { 1 }];
    (0..).map(move |i| lo + i as f32 * 0.01).take_while(move |&u| u <= hi + 1e-4)
}

#[cfg(test)]
pub fn check(p: &Picker, size: Vec2, unit_px: f32) {
    within(p, size, &format!("{size} at {unit_px}"));
    for r in p.targets() {
        assert!(r.w * unit_px >= 44.0 && r.h * unit_px >= 44.0, "{size} at {unit_px}: {r:?} is under 44 px");
    }
}

#[cfg(test)]
fn within(p: &Picker, size: Vec2, what: &str) {
    let all: Vec<Rect> = p.targets().collect();
    for (i, r) in all.iter().enumerate() {
        assert!(r.x >= 0.0 && r.y >= 0.0 && r.right() <= size.x + 0.01 && r.bottom() <= size.y + 0.01, "{what}: {r:?} leaves the field");
        assert!(!r.contains(size / 2.0), "{what}: the middle is on {r:?}");
        assert!(all[i + 1..].iter().all(|b| r.intersect(*b).is_none()), "{what}: {r:?} overlaps another target");
    }
    assert!(p.tiles().iter().all(|r| r.intersect(p.friends).is_none()), "{what}: a tile under the friends card");
    assert!(p.friends.contains(p.create.center()) && p.friends.contains(p.code.center()), "{what}");
    assert!(p.status_y() > 0.0 && p.status_y() < p.friends.y, "{what}: the status line");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pickers_fit_every_window_with_targets_of_44_px() {
        for (kind, n, portrait, landscape) in
            [(Kind::Rooms, 3, vec2(420.0, 860.0), vec2(1000.0, 520.0)), (Kind::Actions, 2, vec2(420.0, 760.0), vec2(940.0, 520.0))]
        {
            for (up, size) in [(true, portrait), (false, landscape)] {
                for u in scales(up) {
                    let p = Picker::new(size, u, up, kind, n);
                    assert_eq!(p.tiles().len(), n);
                    check(&p, size, u);
                    let (_, fits) = Picker::lay(size.x * u, size.y * u, up, kind, n, 0.0, 0.0);
                    assert!(fits, "{kind:?} {size} at {u}: the tiles do not fit");
                }
            }
        }
    }

    #[test]
    fn a_field_too_small_for_fingertips_still_shows_everything() {
        for (kind, n, portrait, landscape) in
            [(Kind::Rooms, 3, vec2(420.0, 860.0), vec2(1000.0, 520.0)), (Kind::Actions, 2, vec2(420.0, 760.0), vec2(940.0, 520.0))]
        {
            for (up, size) in [(true, portrait), (false, landscape)] {
                let lo = SCALES[if up { 0 } else { 1 }].1;
                for u in (0..).map(|i| SMALLEST + i as f32 * 0.02).take_while(|&u| u < lo) {
                    let p = Picker::new(size, u, up, kind, n);
                    within(&p, size, &format!("{kind:?} {size} at {u}"));
                    assert!(p.tiles().last().is_some_and(|r| r.bottom() <= size.y), "{kind:?} {size} at {u}");
                }
            }
        }
    }

    #[test]
    fn buttons_are_the_same_size_on_every_screen() {
        for (up, size) in [(true, vec2(420.0, 860.0)), (false, vec2(1000.0, 520.0))] {
            for u in scales(up) {
                let p = Picker::new(size, u, up, Kind::Rooms, 3);
                let px = p.create.h * u;
                assert!((45.99..=52.01).contains(&px), "{size} at {u}: a button {px} px tall");
            }
        }
    }

    #[test]
    fn room_lines_say_who_and_what_for() {
        use Bot::*;
        let mixed = RoomSpec { name: S::TlRoomBeginner, bots: &[Easy, Normal, Easy], level: 1, mult: 3 };
        let same = RoomSpec { name: S::TlRoomStandard, bots: &[Normal; 5], level: 2, mult: 1 };
        crate::i18n::set_lang(crate::i18n::Lang::Vi);
        assert_eq!(who(&mixed), "3 máy · Dễ, Vừa, Dễ");
        assert_eq!(who(&same), "5 máy · Vừa");
        assert_eq!(i18n::filled(S::LbReward, &[mixed.mult]), "Điểm thưởng x3");
        crate::i18n::set_lang(crate::i18n::Lang::En);
        assert_eq!(who(&mixed), "3 bots · Easy, Normal, Easy");
    }
}
