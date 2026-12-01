//! The room picker both card games share ("Chọn bàn"): a card per practice
//! room that says who you play and for what, with the friends card above
//! them. Drawn in field units on the calm card-room tokens (`theme`); the
//! games give plain data (`RoomSpec`) and route the taps.

use crate::art::{self, Frame};
use crate::common::*;
use crate::i18n::{self, tr, S};
use crate::table_ui::{self, width};
use crate::theme::{self, ty, Palette};
use macroquad::prelude::*;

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

/// The most room cards a picker has.
pub const MAX_ROOMS: usize = 3;
const GAP: f32 = 10.0;
const ROOM_H: f32 = 110.0;
const TALL_ROOM_H: f32 = 178.0;
const BUTTON_H: f32 = 82.0;

/// Where the picker's parts sit in a field.
#[derive(Clone, Copy, Debug)]
pub struct Picker {
    pub title_y: f32,
    pub tagline_y: f32,
    pub friends: Rect,
    /// The friends card's buttons: create a room, enter a code.
    pub create: Rect,
    pub code: Rect,
    pub label_y: f32,
    rooms: [Rect; MAX_ROOMS],
    count: usize,
    /// The baseline of the line under the cards (notes, errors).
    pub note_y: f32,
    portrait: bool,
}

impl Picker {
    /// The picker for a field `size` with `rooms` room cards (at most
    /// `MAX_ROOMS`). The stack starts at the top in portrait and is centred
    /// in landscape, then moved so that the middle of the field falls outside
    /// every target (the browser check's first tap lands there).
    pub fn new(size: Vec2, rooms: usize, portrait: bool) -> Picker {
        let mid = size / 2.0;
        let height = Self::at(size, rooms, portrait, 0.0).note_y + 8.0;
        let dy = if portrait { 0.0 } else { ((size.y - height) / 2.0).max(0.0).floor() };
        let p = Self::at(size, rooms, portrait, dy);
        let hit = p.targets().find(|r| r.contains(mid));
        match hit {
            Some(r) if dy >= r.bottom() - mid.y + 4.0 => Self::at(size, rooms, portrait, dy - (r.bottom() - mid.y + 4.0)),
            Some(r) => Self::at(size, rooms, portrait, dy + mid.y - r.y + 4.0),
            None => p,
        }
    }

    #[inline(never)]
    fn at(size: Vec2, n: usize, portrait: bool, dy: f32) -> Picker {
        let n = n.clamp(1, MAX_ROOMS);
        let m = if portrait { 20.0 } else { 30.0 };
        let w = size.x - 2.0 * m;
        let (friends, create, code, rooms);
        if portrait {
            friends = Rect::new(m, dy + 80.0, w, 102.0 + BUTTON_H);
            let bw = (w - 40.0) / 2.0;
            let by = friends.bottom() - 14.0 - BUTTON_H;
            create = Rect::new(m + 16.0, by, bw, BUTTON_H);
            code = Rect::new(m + 24.0 + bw, by, bw, BUTTON_H);
            let top = friends.bottom() + 44.0;
            rooms = std::array::from_fn(|i| Rect::new(m, top + i as f32 * (ROOM_H + GAP), w, ROOM_H));
        } else {
            friends = Rect::new(m, dy + 84.0, w, BUTTON_H + 40.0);
            let by = friends.y + 20.0;
            code = Rect::new(friends.right() - 186.0, by, 170.0, BUTTON_H);
            create = Rect::new(code.x - 212.0, by, 200.0, BUTTON_H);
            let cw = (w - (n - 1) as f32 * GAP * 2.0) / n as f32;
            let top = friends.bottom() + 44.0;
            rooms = std::array::from_fn(|i| Rect::new(m + i as f32 * (cw + GAP * 2.0), top, cw, TALL_ROOM_H));
        }
        Picker {
            title_y: dy + if portrait { 32.0 } else { 36.0 },
            tagline_y: dy + if portrait { 60.0 } else { 64.0 },
            friends,
            create,
            code,
            label_y: friends.bottom() + 30.0,
            rooms,
            count: n,
            note_y: rooms[n - 1].bottom() + 28.0,
            portrait,
        }
    }

    /// The room cards, in order.
    pub fn rooms(&self) -> &[Rect] {
        &self.rooms[..self.count]
    }

    /// Everything a tap picks: the room cards and the friends card's buttons.
    pub fn targets(&self) -> impl Iterator<Item = Rect> + '_ {
        self.rooms().iter().copied().chain([self.create, self.code])
    }

    /// Registers all picker controls in field units for touch-target checks.
    pub fn register(&self, out: &mut Vec<(&'static str, Rect)>) {
        for (name, r) in ["room0", "room1", "room2"].into_iter().zip(self.rooms()) {
            out.push((name, *r));
        }
        out.extend([("create", self.create), ("code", self.code)]);
    }

    /// The room card under `p`, if any.
    pub fn room_at(&self, p: Vec2) -> Option<usize> {
        self.rooms().iter().position(|r| r.contains(p))
    }

    /// The header, the section label and every card. `focus`: the room the
    /// keyboard is on (drawn with the accent edge); `last`: the room played
    /// last, if any; `online`: whether the friends card's buttons work;
    /// `note`: a line under the cards, amber when `warn`.
    pub fn draw(&self, tagline: S, rooms: &[RoomSpec], focus: Option<usize>, last: Option<usize>, online: bool, note: Option<(&str, bool)>) {
        let p = pal();
        let (w, x, cx) = (self.friends.w, self.friends.x, self.friends.center().x);
        say(tr(S::LbPick), cx, self.title_y, ty::TITLE_L, w, p.text_hi, 0.5);
        say(tr(tagline), cx, self.tagline_y, ty::LABEL, w, p.text_mid, 0.5);
        friends_card(p, self.friends, self.create, self.code, online, self.portrait);
        let label = say(tr(S::LbPractice), x + 4.0, self.label_y, ty::LABEL, w, p.text_mid, 0.0);
        say(tr(S::LbNoCoins), self.friends.right() - 4.0, self.label_y, ty::CAPTION, w - label - 24.0, p.text_low, 1.0);
        for (i, (r, spec)) in self.rooms().iter().zip(rooms).enumerate() {
            room_card(p, *r, spec, focus == Some(i), last == Some(i));
        }
        if let Some((s, warn)) = note {
            say(s, cx, self.note_y, ty::META, w, if warn { p.amber } else { p.text_mid }, 0.5);
        }
    }
}

/// The palette of the card look in the settings.
pub fn pal() -> &'static Palette {
    let s = crate::cards_art::settings();
    theme::pal(s.neon, s.red_felt)
}

fn say(s: &str, x: f32, y: f32, dp: f32, room: f32, c: Color, align: f32) -> f32 {
    let k = 1.0 / view_scale().max(0.1);
    let size = table_ui::fit(s, dp * k, room).max(13.0 * k);
    let mut w = width(s, size);
    if w <= room {
        table_ui::put(s, x + (0.5 - align) * w, y, size, c);
        return w;
    }
    let mut cut = String::with_capacity(s.len());
    for ch in s.chars() {
        cut.push(ch);
        cut.push('…');
        if width(&cut, size) > room {
            cut.pop();
            cut.pop();
            break;
        }
        cut.pop();
    }
    cut.push('…');
    w = width(&cut, size);
    table_ui::put(&cut, x + (0.5 - align) * w, y, size, c);
    w
}

fn tile(r: Rect, edge: f32, edge_c: Color, fill: Color) {
    art::rrect(Rect::new(r.x - 2.0, r.y + 1.0, r.w + 4.0, r.h + 4.0), 20.0, Color::new(0.0, 0.0, 0.0, 0.12));
    art::rrect(Rect::new(r.x, r.y + 1.0, r.w, r.h), 18.0, Color::new(0.0, 0.0, 0.0, 0.25));
    art::rrect(r, 18.0, edge_c);
    art::rrect(Rect::new(r.x + edge, r.y + edge, r.w - 2.0 * edge, r.h - 2.0 * edge), 18.0 - edge, fill);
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



/// One practice room: who you play (the bots' heads and levels), how hard
/// (the dots), what for, and a play disc. One tap deals.
pub fn room_card(p: &Palette, r: Rect, spec: &RoomSpec, focus: bool, last: bool) {
    let k = 1.0 / view_scale().max(0.1);
    tile(r, if focus { 1.5 } else { 1.0 }, if focus { p.accent } else { p.line }, p.s1);
    let tall = r.h >= TALL_ROOM_H;
    let top = r.y + ((r.h - 54.0 - 59.0 * k) / 2.0).max(8.0);
    let row = if tall { top + 19.0 } else { r.center().y };
    let heads = if tall || k < 1.5 { spec.bots.len().clamp(1, 3) } else { 0 };
    for i in 0..heads {
        let c = vec2(r.x + 30.0 + i as f32 * 26.0, row);
        art::disc(c, 19.0, p.s1);
        art::disc(c, 17.0, p.s2);
        table_ui::robot(c + vec2(0.0, 1.0), 13.0, i as u8 + 1, 0.0, false);
    }
    let play = vec2(r.right() - 34.0, row + if tall { 0.0 } else { 6.0 });
    let (x, room, y) = if tall {
        (r.x + 18.0, r.w - 36.0, top + 54.0 + 14.0 * k)
    } else {
        let x = if heads == 0 { r.x + 20.0 } else { r.x + 30.0 + heads as f32 * 26.0 };
        (x, play.x - 30.0 - x, r.center().y - 15.0 * k)
    };
    let nw = say(tr(spec.name), x, y, ty::HEAD, room, p.text_hi, 0.0);
    if last {
        let chip = tr(S::LbLast);
        let cs = ty::CAPTION * k;
        let at = vec2(x + nw + 8.0, y - cs * 0.95);
        let cw = width(chip, cs) + 14.0;
        if at.x + cw <= x + room {
            art::rrect(Rect::new(at.x, at.y, cw, cs * 1.45), cs * 0.72, p.accent_soft);
            say(chip, at.x + 7.0, y - cs * 0.06, ty::CAPTION, cw, p.accent, 0.0);
        }
    }
    say(&who(spec), x, y + 22.0 * k, ty::LABEL, room, p.text_mid, 0.0);
    say(&i18n::filled(S::LbReward, &[spec.mult]), x, y + 41.0 * k, ty::CAPTION, room, p.text_low, 0.0);
    for d in 0..3u8 {
        let at = if tall { vec2(play.x - 66.0, row) } else { vec2(r.right() - 50.0, r.y + 16.0) };
        art::disc(at + vec2(d as f32 * 12.0, 0.0), 4.0, if d < spec.level { p.accent } else { p.s3 });
    }
    art::disc(play, 20.0, p.accent);
    Frame::at(play).tri((-5.0, -8.0), (-5.0, 8.0), (9.0, 0.0), p.accent_ink);
}

fn button(p: &Palette, r: Rect, label: &str, primary: bool, enabled: bool) {
    let (fill, ink) = match (enabled, primary) {
        (false, _) => (p.s2, p.text_off),
        (true, true) => (p.accent, p.accent_ink),
        (true, false) => (p.s2, p.text_hi),
    };
    if primary && enabled {
        art::rrect(Rect::new(r.x, r.y + 2.0, r.w, r.h), 14.0, p.accent_lip);
    }
    art::rrect(r, 14.0, fill);
    let k = 1.0 / view_scale().max(0.1);
    say(label, r.center().x, r.center().y + ty::BODY * k * 0.36, ty::BODY, r.w - 16.0, ink, 0.5);
}

/// A screen's title and one quiet line under it, centred on `cx`.
pub fn header(p: &Palette, cx: f32, y: f32, title: &str, line: &str, w: f32) {
    say(title, cx, y, ty::TITLE, w, p.text_hi, 0.5);
    say(line, cx, y + 26.0, ty::META, w, p.text_mid, 0.5);
}

/// A secondary action as a whole tappable row: a title, a quiet line under
/// it and a play disc. Grey while it cannot be used; `focus` draws the
/// accent edge (what Space or Enter does).
pub fn action_row(p: &Palette, r: Rect, title: &str, line: &str, enabled: bool, focus: bool) {
    let k = 1.0 / view_scale().max(0.1);
    tile(r, if focus { 1.5 } else { 1.0 }, if focus { p.accent } else { p.line }, p.s1);
    let disc = vec2(r.right() - 34.0, r.center().y);
    let room = disc.x - 30.0 - (r.x + 20.0);
    let y = r.center().y - 4.0 * k;
    say(title, r.x + 20.0, y, ty::BODY, room, if enabled { p.text_hi } else { p.text_off }, 0.0);
    say(line, r.x + 20.0, y + 20.0 * k, ty::META, room, if enabled { p.text_mid } else { p.text_off }, 0.0);
    art::disc(disc, 20.0, if enabled { p.accent } else { p.s2 });
    Frame::at(disc).tri((-5.0, -8.0), (-5.0, 8.0), (9.0, 0.0), if enabled { p.accent_ink } else { p.text_off });
}

/// The way to play with friends: make a private room or enter a code.
/// Without a server both buttons are grey and the last line says why.
pub fn friends_card(p: &Palette, r: Rect, create: Rect, code: Rect, online: bool, portrait: bool) {
    let k = 1.0 / view_scale().max(0.1);
    tile(r, 1.5, p.accent, p.accent_soft);
    let icon = Frame::at(vec2(r.x + 36.0, r.y + if portrait { 36.0 } else { r.h / 2.0 }));
    icon.disc(0.0, 0.0, 20.0, p.accent);
    icon.disc(5.0, -5.0, 4.0, p.accent_ink);
    icon.half(5.0, 7.0, 7.0, 6.0, true, p.accent_ink);
    icon.disc(-4.0, -4.0, 5.0, p.accent_ink);
    icon.half(-4.0, 9.0, 8.5, 8.0, true, p.accent_ink);
    let x = r.x + 68.0;
    let room = if portrait { r.right() - 16.0 } else { create.x - 16.0 } - x;
    let y = if portrait { r.y + 32.0 } else { r.y + r.h / 2.0 - 8.0 * k };
    say(tr(S::LbFriends), x, y, ty::HEAD, room, p.text_hi, 0.0);
    let why = if online { (tr(S::LbFriendsBots), p.text_mid) } else { (tr(S::LbOffline), p.amber) };
    if portrait {
        say(tr(S::LbFriendsBody), x, y + 22.0, ty::LABEL, room, p.text_mid, 0.0);
        say(why.0, x, y + 42.0, ty::LABEL, room, why.1, 0.0);
    } else {
        let line = if online { (tr(S::LbFriendsBody), p.text_mid) } else { why };
        say(line.0, x, y + 22.0 * k, ty::LABEL, room, line.1, 0.0);
    }
    button(p, create, tr(S::LbCreate), true, online);
    button(p, code, tr(S::LbCode), false, online);
}

#[cfg(test)]
mod tests {
    use super::*;

    const FIELDS: [(Vec2, bool); 2] = [(Vec2::new(420.0, 860.0), true), (Vec2::new(1000.0, 520.0), false)];

    #[test]
    fn the_picker_fits_and_keeps_the_middle_clear() {
        for (size, portrait) in FIELDS {
            for n in 1..=MAX_ROOMS {
                let p = Picker::new(size, n, portrait);
                assert_eq!(p.rooms().len(), n);
                assert!(p.title_y > 20.0 && p.note_y <= size.y, "{size} {n}");
                for r in p.targets() {
                    assert!(r.x >= 0.0 && r.y >= 0.0 && r.right() <= size.x && r.bottom() <= size.y, "{size} {n}: {r:?}");
                    assert!(r.w >= 60.0 && r.h >= 60.0, "{size} {n}: {r:?}");
                    assert!(!r.contains(size / 2.0), "{size} {n}: the middle is on {r:?}");
                }
                let all: Vec<Rect> = p.targets().collect();
                for (i, a) in all.iter().enumerate() {
                    assert!(all[i + 1..].iter().all(|b| a.intersect(*b).is_none()), "{size} {n}: overlap");
                }
                assert!(p.rooms().iter().all(|r| r.intersect(p.friends).is_none()), "{size} {n}");
                assert!(p.friends.contains(p.create.center()) && p.friends.contains(p.code.center()));
                assert!(p.label_y > p.friends.bottom() && p.label_y < p.rooms()[0].y, "{size} {n}");
            }
        }
    }

    #[test]
    fn picker_targets_are_at_least_44_css_pixels() {
        for (size, portrait) in FIELDS {
            for k in [0.56, 0.584, 0.62, 0.88] {
                for r in Picker::new(size, 3, portrait).targets() {
                    assert!(r.w * k >= 44.0 && r.h * k >= 44.0, "{size} {k}: {r:?}");
                }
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
