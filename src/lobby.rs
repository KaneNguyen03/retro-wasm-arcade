//! The lobby: the shell (top bar, and three sections as a bottom tab bar
//! on phones or a side rail on wide screens), the Games, Ranking and
//! Profile sections, and the settings sheet.
//!
//! Ranking shows the server's weekly board when the ledger has one
//! (`online::draw_board`), and its preview otherwise. Points come from
//! `points::Ledger`; the profile and the ranking say when they are kept on
//! this device only.

use crate::art::{self, ease_out, hash, hex, Frame};
use crate::common::*;
use crate::cards_art as deck;
use crate::games::{self, ArcadeGame};
use crate::i18n::{self, tr, Lang, S};
use crate::kit;
use crate::online;
use crate::page_card::{self, PageCard};
use crate::points::{self, Board, Ledger};
use crate::sound::{self, Setting, Sfx};
use crate::theme::{self, ty};
use crate::ui::{self, ink, Icon, Insets, Scroll, Taps};
use crate::{device, harness, table, table_ui, tables};
use cards::{Card, Rank, Suit};
use macroquad::prelude::*;
use std::f32::consts::TAU;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Section {
    Games,
    Ranking,
    Profile,
}

pub const SECTIONS: [Section; 3] = [Section::Games, Section::Ranking, Section::Profile];

impl Section {
    fn index(self) -> usize {
        self as usize
    }

    fn label(self) -> &'static str {
        tr([S::Games, S::Ranking, S::Profile][self.index()])
    }

    fn icon(self) -> Icon {
        [Icon::Games, Icon::Ranking, Icon::Profile][self.index()]
    }

    fn target(self) -> &'static str {
        ["tab_games", "tab_ranking", "tab_profile"][self.index()]
    }
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

/// Height of the top bar under the safe area.
pub const TOP_BAR: f32 = 64.0;
/// Height of the bottom tab bar above the safe area.
pub const TAB_BAR: f32 = 64.0;
/// Width of the side rail beside the safe area.
pub const RAIL: f32 = 88.0;

/// Where the shell puts things for a window of `w` x `h` hub units.
#[derive(Clone, Copy, Debug)]
pub struct Shell {
    /// Side rail (wide screens) rather than a bottom tab bar.
    pub rail: bool,
    pub nav: Rect,
    pub top: Rect,
    pub content: Rect,
    pub tabs: [Rect; 3],
}

/// A side rail once the window is wide (tablets, laptops) or a phone lies
/// on its side; a bottom tab bar on phones held upright.
pub fn shell(w: f32, h: f32, inset: Insets) -> Shell {
    let rail = w >= 700.0 || w > h * 1.2;
    if rail {
        let nav = Rect::new(0.0, 0.0, inset.left + RAIL, h);
        let top = Rect::new(nav.right(), 0.0, w - nav.w, inset.top + TOP_BAR);
        let content = Rect::new(nav.right(), top.bottom(), w - nav.w - inset.right, h - top.bottom() - inset.bottom);
        // Tabs from the top; on a short window they share the height.
        let tab_h = ((h - inset.top - inset.bottom - 20.0) / 3.0).min(76.0);
        let tabs = std::array::from_fn(|i| Rect::new(inset.left + 6.0, inset.top + 10.0 + i as f32 * tab_h, RAIL - 12.0, tab_h - 6.0));
        Shell { rail, nav, top, content, tabs }
    } else {
        let top = Rect::new(0.0, 0.0, w, inset.top + TOP_BAR);
        let nav = Rect::new(0.0, h - TAB_BAR - inset.bottom, w, TAB_BAR + inset.bottom);
        let content = Rect::new(inset.left, top.bottom(), w - inset.left - inset.right, nav.y - top.bottom());
        let room = w - inset.left - inset.right;
        let tab_w = room / 3.0;
        let tabs = std::array::from_fn(|i| Rect::new(inset.left + i as f32 * tab_w + 3.0, nav.y + 4.0, tab_w - 6.0, TAB_BAR - 8.0));
        Shell { rail, nav, top, content, tabs }
    }
}

const GAP: f32 = 12.0;

/// Widest the content of any section gets, so headers do not jump between
/// tabs on a wide screen.
pub const CONTENT_MAX: f32 = 900.0;

/// The content column for a content area `width` wide: its left edge and
/// width, centred, with the side padding.
pub fn column(width: f32) -> (f32, f32) {
    let p = if width >= 600.0 { 24.0 } else { 16.0 };
    let w = (width - p * 2.0).min(CONTENT_MAX);
    ((width - w) / 2.0, w)
}

/// A balance for display: the number, or "…" while the ledger does not
/// know it yet.
struct Amount(Option<u32>);

impl std::fmt::Display for Amount {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        match self.0 {
            Some(n) => write!(f, "{n}"),
            None => f.write_str("…"),
        }
    }
}

/// The grid of game cards of the Games section,
/// relative to the top of the content: rectangles for `count` cards, given
/// the width of the content and where the grid starts.
pub fn grid(count: usize, width: f32, top: f32) -> Vec<Rect> {
    let (p, room) = column(width);
    let cols = if room < 520.0 { 2 } else { 3 };
    let card_w = (room - GAP * (cols as f32 - 1.0)) / cols as f32;
    let card_h = card_w * 0.56 + 66.0;
    let mut cards: Vec<Rect> = (0..count)
        .map(|i| {
            let (row, col) = (i / cols, i % cols);
            Rect::new(p + col as f32 * (card_w + GAP), top + row as f32 * (card_h + GAP), card_w, card_h)
        })
        .collect();
    let short = count % cols;
    if short > 0 {
        let w = (room - GAP * (short as f32 - 1.0)) / short as f32;
        for (k, card) in cards[count - short..].iter_mut().enumerate() {
            (card.x, card.w) = (p + k as f32 * (w + GAP), w);
        }
    }
    cards
}

/// The width a game card leaves its title in a window of `w` by `h`.
#[cfg(test)]
pub fn card_room(w: f32, h: f32) -> f32 {
    let scale = (w.min(h) / 820.0).max(1.0);
    grid(6, shell(w / scale, h / scale, Insets::default()).content.w, 0.0)[0].w - 24.0
}

/// The card games' section on top of the Games tab, relative to the
/// content: the row back to a table that waits, the heading's baseline,
/// "Nhập mã", the two game tiles, the private-room button (a third tile on
/// a wide screen), and where the section ends.
pub struct CardHub {
    pub resume: Option<Rect>,
    pub head: f32,
    pub code: Rect,
    pub tiles: [Rect; 2],
    pub room: Rect,
    /// The row of the game for two, where the server has rooms for it.
    pub duel: Option<Rect>,
    pub bottom: f32,
}

pub fn card_hub(width: f32, height: f32, resume: bool, duel: bool) -> CardHub {
    let (p, w) = column(width);
    let resume = resume.then(|| Rect::new(p, 12.0, w, 60.0));
    let top = if resume.is_some() { 84.0 } else { 12.0 };
    let y = top + 48.0;
    let wide = w >= 600.0;
    let th = if height < 500.0 { clampf(height - y - 20.0, 150.0, 236.0) } else if wide { 236.0 } else { 200.0 };
    let (tiles, room) = if wide {
        let tw = ((w - 32.0) / 3.0).min(300.0);
        let x = p + (w - 3.0 * tw - 32.0) / 2.0;
        let at = |k: f32| Rect::new(x + k * (tw + 16.0), y, tw, th);
        ([at(0.0), at(1.0)], at(2.0))
    } else {
        let tw = (w - 16.0) / 2.0;
        ([Rect::new(p, y, tw, th), Rect::new(p + tw + 16.0, y, tw, th)], Rect::new(p, y + th + 12.0, w, 52.0))
    };
    let end = room.bottom().max(y + th);
    let duel = duel.then(|| Rect::new(p, end + 12.0, w, 72.0));
    CardHub { resume, head: top + 30.0, code: Rect::new(p + w - 110.0, top + 2.0, 110.0, 44.0), tiles, room, duel, bottom: duel.map_or(end, |r| r.bottom()) }
}

fn card_tile(r: Rect, poker: bool, title: &str, meta: [S; 2], held: bool) {
    let (p, f) = (theme::CHROME, deck::pal());
    let r = if held { r.offset(vec2(0.0, 2.0)) } else { r };
    kit::surface(r, 18.0, p.s1, p.line);
    let band = Rect::new(r.x + 1.0, r.y + 1.0, r.w - 2.0, (r.h - 96.0).max(48.0));
    art::rrect_v(Rect::new(band.x, band.y, band.w, band.h + 18.0), 17.0, f.felt_c, f.felt_e);
    art::rect(band.x, band.bottom(), band.w, 18.0, p.s1);
    art::rect(band.x, band.bottom() - 1.5, band.w, 1.5, f.bumper);
    let c = band.center();
    let cw = clampf((band.h - 24.0) / table::CARD_RATIO, 24.0, 38.0);
    let card = |rank: u8, suit: Suit, dx: f32, turn: f32| {
        let look = deck::Look { turn: turn.to_radians(), ..deck::PLAIN };
        deck::face(c + vec2(dx, 0.0), cw, Card::new(Rank(rank), suit), look, 0.0);
    };
    if poker {
        table_ui::robot(c + vec2(-cw * 1.25, cw * 0.1), 14.0, 1, 0.0);
        card(Rank::ACE.0, Suit::Spades, -cw * 0.32, -8.0);
        card(10, Suit::Hearts, cw * 0.32, 8.0);
        for i in 0..2 {
            let d = c + vec2(cw * 1.2, band.h * 0.3 - i as f32 * 4.0);
            art::disc(d, 9.0, p.gold);
            art::ring(d, 6.0, 1.6, alpha(pal::WHITE, 0.7));
        }
    } else {
        table_ui::robot(c + vec2(22.0 + cw * 0.75, cw * 0.15), 14.0, 3, 0.0);
        for (suit, dx, turn) in [(Suit::Spades, -22.0, -9.0), (Suit::Hearts, 0.0, 0.0), (Suit::Diamonds, 22.0, 10.0)] {
            card(Rank::TWO.0, suit, dx, turn);
        }
    }
    let room = r.w - 70.0;
    ui::text_fit(title, r.x + 14.0, band.bottom() + 30.0, 18.0, r.w - 28.0, p.text_hi);
    for (k, s) in meta.into_iter().enumerate() {
        ui::text_fit(tr(s), r.x + 14.0, band.bottom() + 52.0 + k as f32 * 18.0, ty::LABEL, room, p.text_mid);
    }
    let d = vec2(r.right() - 32.0, r.bottom() - 32.0);
    art::disc(d, 18.0, p.accent);
    Frame::new(d, 0.0, 1.0).tri((-4.0, -7.0), (-4.0, 7.0), (8.0, 0.0), p.accent_ink);
}

/// The featured card: its rectangle (relative to the content) and whether
/// the preview sits beside the text rather than above it. On a short
/// window (a phone on its side) it stays under half the height.
fn featured(width: f32, height: f32, top: f32) -> (Rect, bool) {
    let (p, w) = column(width);
    let side = w >= 600.0 || (height < 500.0 && w >= 420.0);
    let h = if height < 500.0 && side {
        FEATURED_STRIP
    } else if side {
        clampf(w * 0.3, 180.0, 260.0)
    } else {
        clampf(w * 0.42, 130.0, 200.0) + 140.0
    };
    (Rect::new(p, top + 16.0, w, h), side)
}

const FEATURED_STRIP: f32 = 120.0;

fn heading_gap(height: f32) -> f32 {
    if height < 500.0 {
        44.0
    } else {
        52.0
    }
}

fn is_new(added: u32, today: u32) -> bool {
    added > 0 && (added..added + games::NEW_DAYS).contains(&today)
}

// ---------------------------------------------------------------------------
// Settings that the hub keeps
// ---------------------------------------------------------------------------

thread_local! {
    static REDUCED: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}
const MOTION_KEY: &str = "ui.motion";
const AUTO_KEY: &str = "tl.auto";

/// Auto-finish in Tiến lên (on unless turned off in the settings sheet):
/// a hand that cannot fail is played out for the player.
pub fn auto_finish_on() -> bool {
    store_get(AUTO_KEY) != 2
}
const SETTINGS_ROWS: f32 = 10.0;

/// Reads the reduced-motion choice: the stored one, else the system's.
pub fn init_motion() {
    let reduced = match store_get(MOTION_KEY) {
        1 => false,
        2 => true,
        _ => crate::device::prefers_reduced_motion(),
    };
    REDUCED.with(|r| r.set(reduced));
}

/// Whether the player asked for less motion.
pub fn reduced_motion() -> bool {
    REDUCED.with(|r| r.get())
}

pub(crate) fn set_reduced_motion(on: bool) {
    REDUCED.with(|r| r.set(on));
    store_set(MOTION_KEY, if on { 2 } else { 1 });
}

/// Steps `sound::cycle` until the setting is `want` (at most three steps).
pub fn set_audio(want: Setting) {
    for _ in 0..3 {
        if sound::setting() == want {
            break;
        }
        sound::cycle();
    }
}

// ---------------------------------------------------------------------------
// The lobby
// ---------------------------------------------------------------------------

/// What the lobby needs from the hub each frame.
pub struct Ctx<'a> {
    pub games: &'a [Box<dyn ArcadeGame>],
    pub best: &'a [HighScore],
    pub ledger: &'a dyn Ledger,
    pub ui: &'a View,
    pub w: f32,
    pub h: f32,
    pub inset: Insets,
    pub clock: f32,
    pub dt: f32,
    pub touch: bool,
    /// Back was pressed (browser or system) this frame.
    pub back: bool,
}

pub struct Lobby {
    pub section: Section,
    /// Seconds since the section changed, and the one before.
    switch_age: f32,
    from: Section,
    scroll: [Scroll; 3],
    /// The settings sheet: seconds since it opened, or since it started to
    /// close (negative), `None` when shut.
    sheet: Option<f32>,
    /// Scroll of the sheet's rows, on a window too short for all of them.
    sheet_scroll: Scroll,
    toast: Option<(S, f32)>,
    nickname: String,
    nick_changes: u32,
    /// Music on when sound comes back on.
    music_wanted: bool,
    /// The card under the mouse last frame, for the move sound.
    hover: Option<usize>,
    /// Which game the featured card shows.
    pub featured: usize,
    pick: Option<bool>,
    table: (f32, Option<(&'static str, String)>),
}

impl Lobby {
    pub fn new() -> Self {
        // A different card each day; the first game in test runs.
        let day = (crate::device::local_now() / 86_400.0) as usize;
        let featured = if harness::testing() { 1 } else { day };
        Self {
            section: Section::Games,
            switch_age: 10.0,
            from: Section::Games,
            scroll: [Scroll::default(); 3],
            sheet: None,
            sheet_scroll: Scroll::default(),
            toast: None,
            nickname: crate::device::nickname(),
            nick_changes: crate::device::nickname_changes(),
            music_wanted: sound::setting() != Setting::EffectsOnly,
            hover: None,
            featured,
            pick: None,
            table: (0.0, None),
        }
    }

    /// Shows `s` for a moment over the lobby.
    pub fn toast(&mut self, s: S) {
        self.toast = Some((s, 0.0));
    }

    pub fn sheet_open(&self) -> bool {
        self.sheet.is_some_and(|a| a >= 0.0) || self.pick.is_some()
    }

    /// Back on screen from a game: the table this device sits at is read
    /// again at once.
    pub fn back_from_game(&mut self) {
        self.table.0 = 0.0;
    }

    /// The scroll the player sees: the sheet's while it is open, else the
    /// section's.
    pub fn scroll_state(&self) -> (f32, f32) {
        let s = if self.sheet.is_some_and(|a| a >= 0.0) { &self.sheet_scroll } else { &self.scroll[self.section.index()] };
        (s.offset, s.max)
    }

    fn display_name(&self) -> &str {
        if self.nickname.is_empty() {
            tr(S::Player)
        } else {
            &self.nickname
        }
    }

    fn go_to(&mut self, section: Section) {
        if section != self.section {
            sound::play(Sfx::Move);
            self.from = self.section;
            self.section = section;
            self.switch_age = 0.0;
        } else {
            // A second tap on the current tab goes back to the top.
            self.scroll[section.index()].reset();
        }
    }

    fn open_settings(&mut self) {
        sound::play(Sfx::Select);
        self.sheet = Some(0.0);
        self.sheet_scroll.reset();
    }

    fn close_settings(&mut self) {
        if self.sheet_open() {
            sound::play(Sfx::Back);
            self.sheet = Some(-0.0001);
        }
    }

    /// Runs and draws the lobby. Returns the game to start, if any.
    pub fn frame(&mut self, cx: &Ctx, taps: &mut Taps) -> Option<usize> {
        let (w, h) = (cx.w, cx.h);
        let reduced = reduced_motion();
        self.switch_age += cx.dt;
        if let Some((_, age)) = &mut self.toast {
            *age += cx.dt;
        }
        if self.toast.is_some_and(|(_, a)| a > crate::kit::TOAST) {
            self.toast = None;
        }
        let changes = crate::device::nickname_changes();
        if changes != self.nick_changes {
            self.nick_changes = changes;
            self.nickname = crate::device::nickname();
        }

        let picking = self.pick.is_some();
        self.table.0 -= cx.dt;
        if self.table.0 <= 0.0 {
            let stored = tables::take_start().map(games::card_start);
            self.table = (1.0, stored.and_then(|(id, s)| if let tables::Start::Table(t) = s { Some((id, t)) } else { None }));
        }

        // The sheet takes the input while it is up.
        let mut under = *taps;
        if self.sheet.is_some() || self.pick.is_some() {
            under.enabled = false;
        }

        let shell = shell(w, h, cx.inset);
        ui::backdrop(w, h);

        // Content of the current section, scrolled and clipped.
        let area = shell.content;
        let content_h = self.content_height(cx, area);
        let index = self.section.index();
        self.scroll[index].update(&under, area, content_h, cx.dt, reduced);
        let offset = self.scroll[index].offset;
        clip(Some(area));
        let slide = if reduced { 0.0 } else { (1.0 - ease_out((self.switch_age / 0.28).min(1.0))) * 28.0 };
        let dir = if self.section.index() >= self.from.index() { 1.0 } else { -1.0 };
        let origin = vec2(area.x + slide * dir, area.y - offset);
        // Content scrolls under the bars: it only reacts to presses that
        // start and stay inside its area.
        let mut content = under;
        if !area.contains(content.pos) || content.start.is_some_and(|s| !area.contains(s)) {
            content.enabled = false;
        }
        let chosen = match self.section {
            Section::Games => self.games(cx, &content, area, origin),
            Section::Ranking => {
                self.ranking(cx, area, origin);
                None
            }
            Section::Profile => {
                self.profile(cx, &content, area, origin);
                None
            }
        };
        ui::veil(area, (1.0 - (self.switch_age / if reduced { 0.15 } else { 0.28 })).max(0.0) * 0.85, theme::BG);
        clip(None);
        self.scroll[index].draw_bar(area);

        self.top_bar(cx, &under, &shell);
        self.nav(cx, &under, &shell);
        self.draw_toast(cx, &shell);

        let mut start = chosen;
        if picking {
            start = self.pick_sheet(cx, taps);
        }
        if self.sheet.is_none() && self.pick.is_none() && taps.enabled {
            let keys = [KeyCode::Key1, KeyCode::Key2, KeyCode::Key3, KeyCode::Key4, KeyCode::Key5, KeyCode::Key6, KeyCode::Key7, KeyCode::Key8, KeyCode::Key9, KeyCode::Key0];
            for (i, k) in numbered(cx.games).zip(keys) {
                if is_key_pressed(k) {
                    start = open(cx.games, i);
                }
            }
        }
        if self.sheet.is_some() {
            if taps.enabled && (is_key_pressed(KeyCode::Escape) || cx.back) {
                self.close_settings();
            }
            self.settings_sheet(cx, taps, &shell);
        }
        start
    }

    fn content_height(&self, cx: &Ctx, area: Rect) -> f32 {
        match self.section {
            Section::Games => {
                let (f, _) = featured(area.w, area.h, card_hub(area.w, area.h, self.table.1.is_some(), duel_at(cx.games).is_some()).bottom);
                let cards = grid(arcade(cx.games).len() - 1, area.w, f.bottom() + heading_gap(area.h));
                cards.last().map_or(f.bottom(), |c| c.bottom()) + 24.0
            }
            Section::Ranking => match cx.ledger.board() {
                Board::Ready { rows, .. } => online::board_height(area.w, rows.len()),
                _ => ranking_layout(area.w).height,
            },
            Section::Profile => profile_height(area.w, cx.games.iter().filter(|g| scored(g.as_ref())).count(), profile_note_height(cx.ledger)),
        }
    }

    // --- Top bar and navigation -------------------------------------------

    fn top_bar(&mut self, cx: &Ctx, taps: &Taps, shell: &Shell) {
        let p = theme::CHROME;
        let bar = shell.top;
        art::rect(bar.x, bar.bottom() - 1.0, bar.w, 1.0, p.line);
        let y = cx.inset.top + TOP_BAR / 2.0;
        let left = bar.x + if shell.rail { 16.0 } else { cx.inset.left + 12.0 };
        let right = bar.right() - cx.inset.right - 10.0;

        // Settings, then the points pill, from the right.
        let gear = Rect::new(right - 44.0, y - 22.0, 44.0, 44.0);
        harness::target("settings", gear, cx.ui.scale);
        kit::icon_button(gear, Icon::Gear, taps.held(gear));
        if taps.tapped(gear) || (taps.enabled && self.sheet.is_none() && is_key_pressed(KeyCode::Comma)) {
            self.open_settings();
        }
        let total = Amount(cx.ledger.total());
        let pill_w = label(format_args!("{total}"), |s| text_width(s, 18.0)) + 46.0;
        let hit = Rect::new(gear.x - 8.0 - pill_w, y - 22.0, pill_w, 44.0);
        let pill = Rect::new(hit.x, y - 18.0, hit.w, 36.0);
        kit::surface(pill, 18.0, if taps.held(hit) { p.s2 } else { p.s1 }, p.line);
        art::sparkle(vec2(pill.x + 19.0, y), 7.0, 0.0, p.gold);
        label(format_args!("{total}"), |s| text(s, pill.x + 32.0, y + 6.5, 18.0, p.gold));
        if cx.ledger.busy() {
            let k = 0.5 + 0.5 * (cx.clock * 6.0).sin();
            art::disc(vec2(pill.x + 27.0, y - 9.0), 3.0, alpha(p.accent, 0.4 + 0.6 * k));
        }
        harness::target("points", hit, cx.ui.scale);
        let pill_tapped = taps.tapped(hit);

        let tier = points::tier(total.0.unwrap_or(0));
        let who = Rect::new(left, y - 22.0, (hit.x - 10.0 - left).max(44.0), 44.0);
        harness::target("me", who, cx.ui.scale);
        let held = taps.held(who);
        let t = if reduced_motion() { 0.0 } else { cx.clock };
        ui::buddy(vec2(left + 20.0, y + if held { 1.0 } else { 0.0 }), 18.0, &self.nickname, t);
        let room = who.w - 50.0;
        if room > 30.0 {
            let name = ui::ellipsize(self.display_name(), 17.0, room);
            text(&name, left + 48.0, y - 2.0, 17.0, p.text_hi);
            text(i18n::tier_name(tier.index), left + 48.0, y + 15.0, ui::size::LABEL, p.text_mid);
        }
        if taps.tapped(who) || pill_tapped {
            self.go_to(Section::Profile);
        }
    }

    fn nav(&mut self, cx: &Ctx, taps: &Taps, shell: &Shell) {
        let p = theme::CHROME;
        let nav = shell.nav;
        art::rect(nav.x, nav.y, nav.w, nav.h, p.bg);
        if shell.rail {
            art::rect(nav.right() - 1.0, nav.y, 1.0, nav.h, p.line);
        } else {
            art::rect(nav.x, nav.y, nav.w, 1.0, p.line);
        }
        let grow = if reduced_motion() { 1.0 } else { ease_out((self.switch_age / 0.25).min(1.0)) };
        for (i, section) in SECTIONS.into_iter().enumerate() {
            let r = shell.tabs[i];
            harness::target(section.target(), r, cx.ui.scale);
            let on = section == self.section;
            let held = taps.held(r);
            if held {
                art::rrect(r, 12.0, p.s1);
            }
            if on && shell.rail {
                let bar_h = r.h * 0.5 * grow;
                art::rrect(Rect::new(nav.right() - 3.0, r.center().y - bar_h / 2.0, 3.0, bar_h), 1.5, p.accent);
            } else if on {
                let bar_w = r.w * 0.5 * grow;
                art::rrect(Rect::new(r.center().x - bar_w / 2.0, nav.y, bar_w, 3.0), 1.5, p.accent);
            }
            let color = if on {
                p.accent
            } else if taps.over(r) && !cx.touch {
                p.text_mid
            } else {
                p.text_low
            };
            let icon_c = vec2(r.center().x, r.y + r.h * 0.4 + if held { 1.0 } else { 0.0 });
            ui::draw_icon(section.icon(), icon_c, 22.0, color, 0.0);
            ui::center_fit(section.label(), r.center().x, r.bottom() - 7.0, ui::size::LABEL, r.w - 4.0, color);
            if taps.tapped(r) {
                self.go_to(section);
            }
        }
    }

    fn pick_sheet(&mut self, cx: &Ctx, taps: &Taps) -> Option<usize> {
        let (create, p) = (self.pick?, theme::CHROME);
        let rooms: Vec<usize> = (0..cx.games.len()).filter(|&i| games::ROOM_GAMES.contains(&cx.games[i].id())).collect();
        let s = kit::Sheet::new(cx.w, cx.h, cx.inset.bottom, 72.0, rooms.len());
        s.draw(cx.w, cx.h, 1.0);
        text(tr(if create { S::CardsRoomShort } else { S::LbCode }), s.panel.x + 20.0, s.panel.y + 34.0, 20.0, p.text_hi);
        text(tr(S::CardsPick), s.panel.x + 20.0, s.panel.y + 58.0, ty::LABEL, p.text_mid);
        let mut chosen = None;
        for (k, i) in rooms.into_iter().enumerate() {
            let (r, game) = (s.row(k), &cx.games[i]);
            kit::row(r, [Icon::Cards, Icon::Table, Icon::Games][k.min(2)], game.title(), p.text_hi, taps.held(r));
            harness::target(["pick_tien_len", "pick_poker", "pick_caro"][k.min(2)], r, cx.ui.scale);
            if taps.tapped(r) {
                games::open_online(game.id(), if create { tables::Start::Create } else { tables::Start::Ask });
                chosen = Some(i);
            }
        }
        if chosen.is_some() || s.outside(taps) || (taps.enabled && (is_key_pressed(KeyCode::Escape) || cx.back)) {
            self.pick = None;
        }
        chosen
    }

    fn draw_toast(&self, cx: &Ctx, shell: &Shell) {
        let Some((s, age)) = self.toast else { return };
        let y = if shell.rail { cx.h - cx.inset.bottom - 24.0 } else { shell.nav.y - 16.0 };
        crate::kit::toast(shell.content.center().x, y, shell.content.w - 24.0, tr(s), age);
    }

    // --- Games -------------------------------------------------------------

    fn games(&mut self, cx: &Ctx, taps: &Taps, area: Rect, o: Vec2) -> Option<usize> {
        let p = theme::CHROME;
        let reduced = reduced_motion();
        let mut chosen = None;
        let at = |r: Rect| Rect::new(o.x + r.x, o.y + r.y, r.w, r.h);
        // Buttons are reported to tests only when wholly in view; cards by
        // the part in view, when at least a fingertip of it shows.
        let visible = |r: Rect| r.y >= area.y - 0.5 && r.bottom() <= area.bottom() + 0.5;
        let shown = |r: Rect| r.intersect(area).filter(|v| v.h >= ui::MIN_TARGET);
        let preview_t = |i: usize| if reduced { 2.0 + i as f32 * 1.7 } else { cx.clock + i as f32 * 1.7 };
        let today = (crate::device::local_now() / 86_400.0) as u32;

        let card = |i: &usize| games::ROOM_GAMES.contains(&cx.games[*i].id());
        let duel = duel_at(cx.games);
        let hub = card_hub(area.w, area.h, self.table.1.is_some(), duel.is_some());
        let (cx0, cw) = column(area.w);
        if let (Some(r), Some((id, t))) = (hub.resume.map(at), &self.table.1) {
            let held = taps.held(r);
            kit::surface(r, 18.0, if held { p.accent_soft } else { alpha(p.accent_soft, 0.7) }, p.accent);
            art::disc(vec2(r.x + 20.0, r.center().y), 4.0, p.accent);
            let title = cx.games.iter().find(|g| g.id() == *id).map_or("", |g| g.title());
            label(format_args!("{} · {title}", tr(S::SheetBack)), |s| ui::text_fit(s, r.x + 36.0, r.y + 26.0, 16.0, r.w - 72.0, p.text_hi));
            let live = tr(S::SheetLive).split(" · ").next().unwrap_or_default();
            ui::text_fit(live, r.x + 36.0, r.y + 46.0, ty::LABEL, r.w - 72.0, p.text_mid);
            let v = vec2(r.right() - 22.0, r.center().y);
            art::seg(v + vec2(-4.0, -7.0), v, 2.0, p.text_mid);
            art::seg(v + vec2(-4.0, 7.0), v, 2.0, p.text_mid);
            if visible(r) {
                harness::target("card_resume", r, cx.ui.scale);
            }
            if taps.tapped(r) {
                chosen = cx.games.iter().position(|g| g.id() == *id);
                games::open_online(id, tables::Start::Table(t.clone()));
            }
        }
        let online = tables::available();
        text(tr(S::CardsHead), o.x + cx0, o.y + hub.head, 20.0, p.text_hi);
        let code = at(hub.code);
        let code_w = text_width(tr(S::LbCode), ty::BODY);
        let ink = if !online { p.text_off } else if taps.held(code) { p.accent_press } else { p.accent };
        text(tr(S::LbCode), code.right() - code_w - 4.0, code.center().y + 5.0, ty::BODY, ink);
        if visible(code) {
            harness::target("card_code", code, cx.ui.scale);
        }
        if taps.tapped(code) && online {
            self.pick = Some(false);
        }
        for (k, (i, game)) in cx.games.iter().enumerate().filter(|(i, _)| card(i)).enumerate().take(2) {
            let r = at(hub.tiles[k]);
            let poker = game.id() == "poker";
            let meta = if poker { [S::CardsPkMeta, S::CardsPkMeta2] } else { [S::CardsTlMeta, S::CardsTlMeta2] };
            card_tile(r, poker, game.title(), meta, taps.held(r));
            if let Some(v) = shown(r) {
                harness::target(game.id(), v, cx.ui.scale);
            }
            if taps.tapped(r) {
                chosen = Some(i);
            }
        }
        let room = at(hub.room);
        let held = taps.held(room) && online;
        if room.h > 60.0 {
            let r = if held { room.offset(vec2(0.0, 2.0)) } else { room };
            kit::surface(r, 18.0, if held { p.s2 } else { p.s1 }, p.line);
            let edge = if online { p.accent } else { p.text_off };
            for side in 0..4 {
                let (a, b) = [(r.point(), vec2(r.right(), r.y)), (vec2(r.right(), r.y), vec2(r.right(), r.bottom())), (vec2(r.x, r.bottom()), vec2(r.right(), r.bottom())), (r.point(), vec2(r.x, r.bottom()))][side];
                let n = ((b - a).length() / 12.0) as usize;
                for d in 1..n.saturating_sub(1) {
                    let k = d as f32 / n as f32;
                    art::seg(a.lerp(b, k), a.lerp(b, k + 0.5 / n as f32), 1.5, edge);
                }
            }
            art::disc(r.center() - vec2(0.0, 20.0), 22.0, p.accent_soft);
            art::seg(r.center() - vec2(9.0, 20.0), r.center() - vec2(-9.0, 20.0), 3.0, edge);
            art::seg(r.center() - vec2(0.0, 29.0), r.center() - vec2(0.0, 11.0), 3.0, edge);
            ui::center_fit(tr(S::CardsRoomShort), r.center().x, r.center().y + 30.0, 18.0, r.w - 28.0, if online { p.text_hi } else { p.text_off });
        } else {
            kit::button(room, tr(S::CardsRoom), kit::Kind::Secondary, online, if held { 1.0 } else { 0.0 }, 1.0);
        }
        if visible(room) {
            harness::target("card_room", room, cx.ui.scale);
        }
        if taps.tapped(room) && online {
            self.pick = Some(true);
        }
        if let (Some(r), Some(i)) = (hub.duel.map(at), duel) {
            games::caro::tile(r, cx.games[i].title(), taps.held(r));
            if let Some(v) = shown(r) {
                harness::target(cx.games[i].id(), v, cx.ui.scale);
            }
            if taps.tapped(r) {
                chosen = Some(i);
            }
        }

        // Featured.
        let (f, side) = featured(area.w, area.h, hub.bottom);
        let f = at(f);
        let arcade = arcade(cx.games);
        let fi = arcade[self.featured % arcade.len()];
        let shown_card = card_at(cx.games, fi);
        let strip = side && f.h <= FEATURED_STRIP;
        let pad = if strip { 8.0 } else { 12.0 };
        let screen = if side {
            let sh = f.h - pad * 2.0;
            Rect::new(f.x + pad, f.y + pad, (sh * 1.45).min(f.w * 0.5), sh)
        } else {
            Rect::new(f.x + pad, f.y + pad, f.w - pad * 2.0, f.h - pad - 128.0)
        };
        let (tx, room) = if side { (screen.right() + 16.0, f.right() - screen.right() - 32.0) } else { (f.x + 16.0, f.w - 32.0) };
        let tall = side && !strip;
        let keys = tall && !cx.touch;
        let top = f.y + ((f.h - if keys { 150.0 } else { 124.0 }) / 2.0).max(pad);
        let (title_y, title_size, line_y, line_size) = if strip {
            (f.y + 30.0, ty::TITLE, f.y + 52.0, ty::LABEL)
        } else if tall {
            (top + 28.0, 28.0, top + 56.0, ty::BODY)
        } else {
            (screen.bottom() + 32.0, ty::TITLE, screen.bottom() + 54.0, ty::LABEL)
        };
        let play_h = if strip { 44.0 } else { 48.0 };
        let play_w = room.min(if tall { 140.0 } else { 120.0 });
        let play_x = if side { tx } else { f.right() - 16.0 - play_w };
        let play_y = if tall { line_y + if keys { 46.0 } else { 20.0 } } else { f.bottom() - pad - play_h };
        let play = Rect::new(play_x, play_y, play_w, play_h);
        let held_play = taps.held(play);
        kit::surface(f, 16.0, if taps.held(f) && !held_play { p.s2 } else { p.s1 }, p.line);
        draw_card(shown_card, cx.ui, screen, area, preview_t(fi));
        let chip = tr(S::Featured);
        let chip_r = kit::chip(screen.x + 8.0 + text_width(chip, ty::LABEL) + 24.0, screen.y + 22.0, chip, p.text_hi);
        if is_new(shown_card.map_or_else(|p| p.added, |g| g.added()), today) {
            kit::tag(chip_r.right() + 6.0, chip_r.center().y - 10.5, tr(S::New));
        }
        if !cx.touch {
            key_number(screen, cx.games, fi);
        }
        ui::text_fit(shown_card.map_or_else(|p| tr(p.title), |g| g.title()), tx, title_y, title_size, room, p.text_hi);
        ui::text_fit(shown_card.map_or_else(|p| Some(p.line), |g| i18n::game_line(g.id())).map_or("", tr), tx, line_y, line_size, room, p.text_mid);
        if let (true, Ok(game)) = (keys, shown_card) {
            let [keys, more] = i18n::game_hint(game.id(), game.controls_hint());
            label(format_args!("{keys} · {more}"), |s| ui::text_fit(s, tx, line_y + 26.0, ty::LABEL, room, p.text_low));
        }
        let best = cx.best.get(fi).map_or(0, |b| b.best());
        let (bx, best_room) = if side { (play.right() + 14.0, f.right() - play.right() - 30.0) } else { (tx, play.x - tx - 12.0) };
        if best > 0 && best_room > 40.0 {
            label(format_args!("{} {best}", tr(S::Record)), |s| ui::text_fit(s, bx, play.center().y + 5.0, ty::LABEL, best_room, p.text_mid));
        }
        kit::button(play, tr(S::Play), kit::Kind::Primary, true, if held_play { 1.0 } else { 0.0 }, 1.0);
        if visible(play) {
            harness::target("featured", play, cx.ui.scale);
        }
        if let Some(v) = shown(f) {
            harness::target("featured_card", v, cx.ui.scale);
        }
        if taps.tapped(f) {
            chosen = open(cx.games, fi);
        }

        // Heading.
        let gap = heading_gap(area.h);
        let head_y = f.bottom() + gap - 16.0;
        text(tr(S::MoreGames), o.x + cx0, head_y, ty::LABEL, p.text_mid);
        if !cx.touch {
            let hint = tr(S::HintKeys);
            let hw = text_width(hint, ui::size::LABEL);
            if hw < cw - text_width(tr(S::MoreGames), ty::LABEL) - 16.0 {
                text(hint, o.x + cx0 + cw - hw, head_y, ui::size::LABEL, p.text_low);
            }
        }

        let listed: Vec<usize> = arcade.into_iter().filter(|&i| i != fi).collect();
        let cards = grid(listed.len(), area.w, f.bottom() - o.y + gap);
        let mut hover = None;
        for (rel, &i) in cards.iter().zip(&listed) {
            let r = at(*rel);
            if r.bottom() < area.y || r.y > area.bottom() {
                continue;
            }
            let held = taps.held(r);
            let hot = taps.over(r) && !cx.touch;
            let entry = card_at(cx.games, i);
            if hot {
                hover = Some(i);
            }
            kit::surface(r, 16.0, if held { p.s2 } else { p.s1 }, if hot { p.text_low } else { p.line });
            let screen = Rect::new(r.x + 6.0, r.y + 6.0, r.w - 12.0, r.h - 72.0);
            draw_card(entry, cx.ui, screen, area, preview_t(i));
            if held {
                art::rect(screen.x, screen.y, screen.w, screen.h, alpha(p.bg, 0.3));
            }
            if !cx.touch {
                key_number(screen, cx.games, i);
            }
            ui::text_fit(entry.map_or_else(|p| tr(p.title), |g| g.title()), r.x + 12.0, screen.bottom() + 26.0, ty::BODY, r.w - 24.0, p.text_hi);
            let row = screen.bottom() + 34.0;
            let best = cx.best.get(i).map_or(0, |b| b.best());
            let mut x = r.x + 12.0;
            if best > 0 {
                x += label(format_args!("{} {best}", tr(S::Record)), |s| {
                    let size = ui::fit_number(s, ui::size::LABEL, r.w - 24.0);
                    text(s, x, row + 15.0, size, p.text_mid);
                    text_width(s, size) + 8.0
                });
            }
            if is_new(entry.map_or_else(|p| p.added, |g| g.added()), today) && x + 48.0 < r.right() {
                kit::tag(x, row, tr(S::New));
            }
            if let Some(v) = shown(r) {
                harness::target(entry.map_or_else(|p| p.id, |g| g.id()), v, cx.ui.scale);
            }
            if taps.tapped(r) {
                chosen = open(cx.games, i);
            }
        }
        if hover.is_some() && hover != self.hover && !cx.touch {
            sound::play(Sfx::Move);
        }
        self.hover = hover;
        chosen
    }

    // --- Ranking -----------------------------------------------------------

    fn ranking(&self, cx: &Ctx, area: Rect, o: Vec2) {
        let p = theme::CHROME;
        let l = ranking_layout(area.w);
        let at = |r: Rect| Rect::new(o.x + r.x, o.y + r.y, r.w, r.h);
        let t = if reduced_motion() { 0.0 } else { cx.clock };

        // Header.
        let head = at(l.head);
        kit::surface(head, 16.0, p.s1, p.line);
        ui::draw_icon(Icon::Ranking, vec2(head.x + 36.0, head.y + 38.0), 30.0, p.gold, 0.0);
        let room = head.w - 84.0;
        ui::text_fit(tr(S::RankTitle), head.x + 68.0, head.y + 38.0, ty::TITLE, room, p.text_hi);
        ui::text_fit(tr(S::RankLine), head.x + 68.0, head.y + 62.0, ty::LABEL, room, p.text_mid);
        let board = cx.ledger.board();
        let (chip, chip_color) = match board {
            Board::Off => (tr(S::ComingSoon), p.text_low),
            Board::Offline => (tr(S::OfflineChip), p.text_low),
            Board::Loading => (tr(S::Loading), p.text_mid),
            Board::Ready { .. } => (tr(S::Live), p.accent),
        };
        let cw = ui::chip(head.x + 68.0, head.y + 76.0, chip, chip_color, ui::size::CAPTION);
        let rw = text_width(tr(S::RankResets), ui::size::CAPTION);
        if cw + rw + 30.0 < room {
            text(tr(S::RankResets), head.x + 80.0 + cw, head.y + 89.0, ui::size::CAPTION, p.text_low);
        }
        if let Board::Ready { rows, me } = board {
            let total = cx.ledger.total().unwrap_or(0);
            online::draw_board(rows, me, self.display_name(), total, o, area, area.w, t);
            return;
        }

        // Podium with unknown players, the week's top three.
        let pod = at(l.podium);
        let colors = [hex(0xc0c8e0), p.gold, hex(0xd9884a)];
        let heights = [0.62, 0.85, 0.48];
        let col_w = pod.w / 3.0;
        for (i, (&color, &hk)) in colors.iter().zip(&heights).enumerate() {
            let x = pod.x + i as f32 * col_w + 8.0;
            let w = col_w - 16.0;
            let ph = (pod.h - 70.0) * hk;
            let top = pod.bottom() - ph;
            kit::surface(Rect::new(x, top, w, ph), 10.0, p.s1, p.line);
            art::rect(x + 10.0, top + 2.0, w - 20.0, 2.0, color);
            label(format_args!("{}", [2, 1, 3][i]), |s| text_center(s, x + w / 2.0, top + 38.0, 28.0, color));
            let head_c = vec2(x + w / 2.0, top - 30.0);
            art::disc(head_c, 22.0, p.s2);
            art::ring(head_c, 22.0, 2.0, color);
            text_center("?", head_c.x, head_c.y + 8.0, 24.0, p.text_mid);
            if i == 1 {
                Frame::at(head_c + vec2(0.0, -30.0)).star(0.0, 0.0, 9.0, 4.0, 5, -TAU / 4.0, p.gold);
            }
        }
        // Empty places, still (nothing is loading), then the player's own row.
        for (n, row) in l.rows.iter().enumerate() {
            let r = at(*row);
            art::rrect(r, 12.0, alpha(p.s1, 0.6));
            label(format_args!("{}", n + 4), |s| text_center(s, r.x + 22.0, r.y + r.h / 2.0 + 6.0, 17.0, p.text_off));
            art::disc(vec2(r.x + 58.0, r.center().y), 14.0, p.s2);
            art::rrect(Rect::new(r.x + 82.0, r.center().y - 6.0, (r.w * 0.35) * (0.6 + 0.4 * hash(n as u32 + 9)), 12.0), 6.0, p.s2);
            art::rrect(Rect::new(r.right() - 76.0, r.center().y - 6.0, 60.0, 12.0), 6.0, p.s2);
        }
        let me = at(l.me);
        kit::surface(me, 14.0, p.accent_soft, p.accent);
        // No rank yet.
        text_center("–", me.x + 22.0, me.center().y + 6.0, 20.0, p.text_mid);
        ui::buddy(vec2(me.x + 58.0, me.center().y), 16.0, &self.nickname, t);
        let week = Amount(cx.ledger.this_week());
        let (pw, _) = label(format_args!("{week} {}", tr(S::Pts)), |s| {
            let w = text_width(s, 19.0);
            text(s, me.right() - 16.0 - w, me.center().y + 2.0, 19.0, p.gold);
            (w, 0)
        });
        let small = if cx.ledger.is_local() { tr(S::OnDevice) } else { "" };
        let sw = text_width(small, ui::size::CAPTION);
        text(small, me.right() - 16.0 - sw, me.center().y + 19.0, ui::size::CAPTION, p.text_mid);
        let room = me.w - 100.0 - pw.max(sw) - 20.0;
        // "Name (You)": the name gives way, the "(You)" stays.
        let you = tr(S::You);
        let you_w = text_width(you, 17.0) + text_width(" ()", 17.0);
        let name = ui::ellipsize(self.display_name(), 17.0, (room - you_w).max(30.0));
        text(&name, me.x + 82.0, me.center().y - 1.0, 17.0, p.text_hi);
        let nx = me.x + 82.0 + text_width(&name, 17.0) + text_width(" ", 17.0);
        text("(", nx, me.center().y - 1.0, 17.0, p.text_hi);
        let yx = nx + text_width("(", 17.0);
        text(you, yx, me.center().y - 1.0, 17.0, p.text_hi);
        text(")", yx + text_width(you, 17.0), me.center().y - 1.0, 17.0, p.text_hi);
        text(tr(S::ThisWeek), me.x + 82.0, me.center().y + 17.0, ui::size::CAPTION, p.text_mid);

        // Why the board is empty, and how to get on it: right under the
        // header (`ranking_layout`).
        if board == Board::Offline {
            note(at(l.note), &[tr(S::RankOffline), tr(S::RankOfflineLocal)]);
        } else if cx.ledger.is_local() {
            note(at(l.note), &[tr(S::RankOpens), tr(S::RankEmpty), tr(S::LocalPoints), tr(S::LocalReset)]);
        } else {
            note(at(l.note), &[tr(S::RankEmpty)]);
        }
    }

    // --- Profile -----------------------------------------------------------

    fn profile(&mut self, cx: &Ctx, taps: &Taps, area: Rect, o: Vec2) {
        let p = theme::CHROME;
        let (pad, w) = column(area.w);
        let x = o.x + pad;
        let t = if reduced_motion() { 0.0 } else { cx.clock };
        let total = cx.ledger.total().unwrap_or(0);
        let tier = points::tier(total);

        let head = Rect::new(x, o.y + 16.0, w, 168.0);
        kit::surface(head, 16.0, p.s1, p.line);
        ui::buddy(vec2(head.x + 52.0, head.y + 60.0), 34.0, &self.nickname, t);
        let edit = Rect::new(head.right() - 14.0 - 96.0, head.y + 16.0, 96.0, 44.0);
        let room = edit.x - head.x - 112.0;
        let name = ui::ellipsize(self.display_name(), 24.0, room);
        text(&name, head.x + 102.0, head.y + 48.0, 24.0, p.text_hi);
        text(i18n::tier_name(tier.index), head.x + 102.0, head.y + 72.0, 15.0, p.text_mid);
        if edit.bottom() <= area.bottom() && edit.y >= area.y {
            harness::target("nickname", edit, cx.ui.scale);
        }
        let held = taps.held(edit);
        kit::button(edit, tr(S::Edit), kit::Kind::Secondary, true, if held { 1.0 } else { 0.0 }, 1.0);
        ui::draw_icon(Icon::Pencil, vec2(edit.x + 18.0, edit.center().y + if held { 2.0 } else { 0.0 }), 12.0, p.text_mid, t);
        if taps.tapped(edit) {
            sound::play(Sfx::Select);
            crate::device::edit_nickname();
        }
        let bar = Rect::new(head.x + 20.0, head.bottom() - 34.0, head.w - 40.0, 8.0);
        let progress = tier.progress(total);
        let (caption, value) = match tier.next {
            Some(next) => (tr(S::NextRank), Some((total, next))),
            None => (tr(S::TopRank), None),
        };
        text(caption, bar.x, bar.y - 10.0, ui::size::LABEL, p.text_low);
        if let Some((have, need)) = value {
            label(format_args!("{have} / {need}"), |s| {
                text(s, bar.right() - text_width(s, ui::size::LABEL), bar.y - 10.0, ui::size::LABEL, p.text_mid)
            });
        }
        art::rrect(bar, 4.0, p.s3);
        if progress > 0.0 {
            art::rrect(Rect::new(bar.x, bar.y, (bar.w * progress).max(8.0), bar.h), 4.0, p.accent);
        }

        // Stats.
        let stats = [
            (tr(S::Points), Amount(cx.ledger.total())),
            (tr(S::ThisWeek), Amount(cx.ledger.this_week())),
            (tr(S::Runs), Amount(cx.ledger.runs())),
        ];
        let sw = (w - GAP * 2.0) / 3.0;
        for (i, (name, value)) in stats.into_iter().enumerate() {
            let r = Rect::new(x + i as f32 * (sw + GAP), head.bottom() + 12.0, sw, 78.0);
            kit::surface(r, 14.0, p.s1, p.line);
            label(format_args!("{value}"), |s| ui::center_fit(s, r.center().x, r.y + 38.0, 24.0, sw - 16.0, p.text_hi));
            ui::center_fit(name, r.center().x, r.y + 62.0, ui::size::LABEL, sw - 12.0, p.text_low);
        }
        let note_r = Rect::new(x, head.bottom() + 102.0, w, profile_note_height(cx.ledger));
        if cx.ledger.is_local() {
            note(note_r, &[tr(S::LocalPoints), tr(S::LocalReset)]);
        } else {
            online::account_card(taps, note_r, area, cx.ui.scale, p.accent);
        }

        // Best per game.
        let mut y = note_r.bottom() + 36.0;
        text(tr(S::BestScores), x, y, ty::HEAD, p.text_hi);
        y += 12.0;
        for (i, game) in cx.games.iter().enumerate().filter(|(_, g)| scored(g.as_ref())) {
            let r = Rect::new(x, y, w, 56.0);
            kit::surface(r, 14.0, p.s1, p.line);
            let best = cx.best[i].best();
            let plays = cx.ledger.plays(game.id());
            if best == 0 && plays == 0 {
                let not = tr(S::NotPlayed);
                let nw = text_width(not, ui::size::LABEL);
                text(not, r.right() - 16.0 - nw, r.center().y + 5.0, ui::size::LABEL, p.text_low);
                ui::text_fit(game.title(), r.x + 16.0, r.center().y + 6.0, ty::BODY, r.w - nw - 48.0, p.text_hi);
            } else {
                let bw = label(format_args!("{best}"), |s| {
                    let bw = text_width(s, 20.0);
                    text(s, r.right() - 16.0 - bw, r.y + 36.0, 20.0, p.text_hi);
                    bw
                });
                ui::text_fit(game.title(), r.x + 16.0, r.y + 26.0, ty::BODY, r.w - bw - 48.0, p.text_hi);
                label(format_args!("{plays} {}", tr(S::Plays)), |s| text(s, r.x + 16.0, r.y + 45.0, ui::size::LABEL, p.text_low));
            }
            y += 64.0;
        }
    }

    // --- Settings ------------------------------------------------------------

    fn settings_sheet(&mut self, cx: &Ctx, taps: &mut Taps, shell: &Shell) {
        let Some(age) = self.sheet else { return };
        let closing = age < 0.0;
        let age = if closing { age - cx.dt } else { age + cx.dt };
        self.sheet = Some(age);
        let reduced = reduced_motion();
        let secs = if reduced { 0.12 } else { 0.26 };
        let k = if closing { 1.0 - ui::opening(-age, secs * 0.8) } else { ui::opening(age, secs) };
        if closing && k <= 0.0 {
            self.sheet = None;
            return;
        }
        let (w, h) = (cx.w, cx.h);
        ui::veil(Rect::new(0.0, 0.0, w, h), 0.6 * k, pal::INK);

        let (panel, from_below, row_h, region) = sheet_geometry(w, h, cx.inset, shell.rail);
        let slide = if reduced { 0.0 } else { (1.0 - k) * if from_below { panel.h } else { 40.0 } };
        let panel = Rect::new(panel.x, panel.y + slide, panel.w, panel.h);
        art::rrect(Rect::new(panel.x, panel.y - 2.0, panel.w, panel.h + 2.0), 22.0, alpha(pal::CYAN, 0.45 * k.max(0.3)));
        art::rrect_v(Rect::new(panel.x + 1.5, panel.y, panel.w - 3.0, panel.h - 1.5), 21.0, ink::CARD, ink::CARD_LOW);
        if from_below {
            art::rrect(Rect::new(panel.center().x - 20.0, panel.y + 8.0, 40.0, 4.0), 2.0, ink::LINE);
        }

        let active = !closing && k > 0.6;
        let mut t = *taps;
        t.enabled = taps.enabled && active;
        let left = panel.x + 20.0 + if from_below { cx.inset.left } else { 0.0 };
        let right = panel.right() - 20.0 - if from_below { cx.inset.right } else { 0.0 };
        text(tr(S::Settings), left, panel.y + 46.0, ui::size::HEAD, pal::WHITE);
        let close = Rect::new(right - 44.0, panel.y + 14.0, 44.0, 44.0);
        harness::target("settings_close", close, cx.ui.scale);
        if ui::icon_button(&t, close, Icon::Close, pal::WHITE, cx.clock) {
            self.close_settings();
        }

        // The rows, scrolled and clipped to the part of the panel under the
        // title; only presses that start and stay there reach them.
        // The region slides with the panel.
        let region = Rect::new(region.x, region.y + slide, region.w, region.h);
        self.sheet_scroll.update(&t, region, SETTINGS_ROWS * row_h, cx.dt, reduced);
        let off = self.sheet_scroll.offset;
        let outside = !region.contains(t.pos) || t.start.is_some_and(|s| !region.contains(s));
        let close_t = t;
        if outside {
            t.enabled = false;
        }
        let visible = |r: Rect| r.y >= region.y - 0.5 && r.bottom() <= region.bottom() + 0.5;
        clip(Some(region));
        let setting = sound::setting();
        let sound_on = setting != Setting::Silent;
        let music_on = setting == Setting::All;
        let mut y = region.y + 4.0 - off;
        let rows: [(Icon, S, &str, bool, bool); 5] = [
            (Icon::Speaker, S::Sound, "sound", sound_on, true),
            (Icon::Music, S::Music, "music", music_on, sound_on),
            (Icon::Vibrate, S::Vibrate, "vibrate", crate::device::vibration() && crate::device::can_vibrate(), crate::device::can_vibrate()),
            (Icon::Motion, S::Motion, "motion", reduced, true),
            (Icon::Games, S::AutoFinish, "auto_finish", auto_finish_on(), true),
        ];
        for (icon, name, target, on, enabled) in rows {
            let r = Rect::new(left, y, right - left, row_h - 6.0);
            if t.held(r) && enabled {
                art::rrect(r, 12.0, alpha(pal::WHITE, 0.06));
            }
            ui::draw_icon(icon, vec2(r.x + 18.0, r.center().y), 20.0, if enabled { pal::CYAN } else { pal::DIM }, cx.clock);
            let why = match name {
                S::Music if !enabled => Some(tr(S::MusicNeedsSound)),
                S::Vibrate if !enabled => Some(tr(S::NoVibrate)),
                S::AutoFinish => Some("Tiến lên"),
                _ => None,
            };
            row_title(tr(name), why, r, r.w - 114.0, if enabled { pal::WHITE } else { pal::DIM });
            if visible(r) {
                harness::target(target, r, cx.ui.scale);
            }
            if ui::switch(&t, r, on, pal::CYAN, enabled) {
                match target {
                    "sound" => {
                        if on {
                            self.music_wanted = music_on;
                            set_audio(Setting::Silent);
                        } else {
                            set_audio(if self.music_wanted { Setting::All } else { Setting::EffectsOnly });
                        }
                    }
                    "music" => {
                        self.music_wanted = !on;
                        set_audio(if on { Setting::EffectsOnly } else { Setting::All });
                    }
                    "vibrate" => {
                        crate::device::set_vibration(!on);
                        crate::device::vibrate([30, 0, 0]);
                        sound::play(Sfx::Select);
                    }
                    "auto_finish" => {
                        store_set(AUTO_KEY, if on { 2 } else { 1 });
                        sound::play(Sfx::Select);
                    }
                    _ => {
                        set_reduced_motion(!on);
                        sound::play(Sfx::Select);
                    }
                }
            }
            art::rect(r.x, r.bottom() + 2.0, r.w, 1.0, alpha(ink::LINE, 0.7));
            y += row_h;
        }
        // Language: two segments.
        let r = Rect::new(left, y, right - left, row_h - 6.0);
        ui::draw_icon(Icon::Globe, vec2(r.x + 18.0, r.center().y), 20.0, pal::CYAN, cx.clock);
        let (seg_w, titled) = segments(r.w, tr(S::Language), [tr(S::English), tr(S::Vietnamese)], text_width);
        if titled {
            row_title(tr(S::Language), None, r, r.w - 54.0 - seg_w, pal::WHITE);
        }
        let seg = Rect::new(r.right() - seg_w, r.center().y - 22.0, seg_w, 44.0);
        art::rrect(seg, 22.0, ink::LINE);
        for (i, (lang, name, target)) in [(Lang::En, S::English, "lang_en"), (Lang::Vi, S::Vietnamese, "lang_vi")].into_iter().enumerate() {
            let half = Rect::new(seg.x + i as f32 * seg.w / 2.0, seg.y, seg.w / 2.0, seg.h);
            let on = i18n::lang() == lang;
            let held = t.held(half);
            if on {
                art::rrect(Rect::new(half.x + 3.0, half.y + 3.0, half.w - 6.0, half.h - 6.0), 19.0, if held { shade(pal::CYAN, 0.8) } else { pal::CYAN });
            } else if held {
                art::rrect(Rect::new(half.x + 3.0, half.y + 3.0, half.w - 6.0, half.h - 6.0), 19.0, alpha(pal::WHITE, 0.12));
            }
            let s = tr(name);
            ui::center_fit(s, half.center().x, half.center().y + 5.0, 15.0, half.w - 14.0, if on { pal::INK } else { ink::SOFT });
            if visible(half) {
                harness::target(target, half, cx.ui.scale);
            }
            if t.tapped(half) && !on {
                i18n::set_lang(lang);
                sound::play(Sfx::Select);
            }
        }

        y += row_h;
        let mut cards = deck::settings();
        let mut changed = false;
        for (icon, name, names, targets, on) in [
            (Icon::Table, S::TableFelt, [S::FeltGreen, S::FeltBlue], ["felt_green", "felt_red"], cards.red_felt),
            (Icon::Cards, S::DragMode, [S::DragArrange, S::DragSelect], ["drag_arrange", "drag_select"], cards.drag_select),
        ] {
            let r = Rect::new(left, y, right - left, row_h - 6.0);
            ui::draw_icon(icon, vec2(r.x + 18.0, r.center().y), 20.0, pal::CYAN, cx.clock);
            let (seg_w, titled) = segments(r.w, tr(name), names.map(tr), text_width);
            if titled {
                row_title(tr(name), (name == S::DragMode).then_some("Tiến lên"), r, r.w - 54.0 - seg_w, pal::WHITE);
            }
            let seg = Rect::new(r.right() - seg_w, r.center().y - 22.0, seg_w, 44.0);
            art::rrect(seg, 22.0, ink::LINE);
            for (i, label) in names.into_iter().enumerate() {
                let half = Rect::new(seg.x + i as f32 * seg.w / 2.0, seg.y, seg.w / 2.0, seg.h);
                let picked = on == (i == 1);
                if picked {
                    art::rrect(Rect::new(half.x + 3.0, half.y + 3.0, half.w - 6.0, half.h - 6.0), 19.0, if t.held(half) { shade(pal::CYAN, 0.8) } else { pal::CYAN });
                } else if t.held(half) {
                    art::rrect(Rect::new(half.x + 3.0, half.y + 3.0, half.w - 6.0, half.h - 6.0), 19.0, alpha(pal::WHITE, 0.12));
                }
                ui::center_fit(tr(label), half.center().x, half.center().y + 5.0, 15.0, half.w - 14.0, if picked { pal::INK } else { ink::SOFT });
                if visible(half) {
                    harness::target(targets[i], half, cx.ui.scale);
                }
                if t.tapped(half) && !picked {
                    match name {
                        S::TableFelt => cards.red_felt = i == 1,
                        _ => cards.drag_select = i == 1,
                    }
                    changed = true;
                }
            }
            art::rect(r.x, r.bottom() + 2.0, r.w, 1.0, alpha(ink::LINE, 0.7));
            y += row_h;
        }
        let r = Rect::new(left, y, right - left, row_h - 6.0);
        ui::draw_icon(Icon::Cards, vec2(r.x + 18.0, r.center().y), 20.0, pal::CYAN, cx.clock);
        row_title(tr(S::FourColour), None, r, r.w - 114.0, pal::WHITE);
        if visible(r) {
            harness::target("cards_four", r, cx.ui.scale);
        }
        if ui::switch(&t, r, cards.four_colour, pal::CYAN, true) {
            cards.four_colour = !cards.four_colour;
            changed = true;
        }
        art::rect(r.x, r.bottom() + 2.0, r.w, 1.0, alpha(ink::LINE, 0.7));
        y += row_h;
        let r = Rect::new(left, y, right - left, row_h - 6.0);
        ui::draw_icon(Icon::Cards, vec2(r.x + 18.0, r.center().y), 20.0, pal::CYAN, cx.clock);
        row_title(tr(S::AutoFlip), Some("Poker"), r, r.w - 114.0, pal::WHITE);
        if visible(r) {
            harness::target("cards_flip", r, cx.ui.scale);
        }
        if ui::switch(&t, r, cards.auto_flip, pal::CYAN, true) {
            cards.auto_flip = !cards.auto_flip;
            changed = true;
        }
        if changed {
            deck::set(cards);
            sound::play(Sfx::Select);
        }

        clip(None);
        self.sheet_scroll.draw_bar(region);

        // A tap outside the sheet closes it; nothing under it reacts.
        let t = close_t;
        if t.tapped(Rect::new(0.0, 0.0, w, h)) && !panel.contains(t.pos) && t.start.is_some_and(|s| !panel.contains(s)) {
            self.close_settings();
        }
        taps.consume();
    }
}

/// The settings sheet at rest: the panel, whether it rises from the bottom
/// (phones held upright) rather than sitting in the middle, the row height,
/// and the region under the title where the rows scroll. Rows of 60,
/// closer together on a short window, within the safe area; on a window too
/// short even for rows of 50 (a phone on its side under the browser's bar)
/// the rows scroll inside the region.
fn sheet_geometry(w: f32, h: f32, inset: Insets, rail: bool) -> (Rect, bool, f32, Rect) {
    let (top_room, bottom_room) = (inset.top + 8.0, inset.bottom + 8.0);
    let room = h - top_room - bottom_room;
    let row_h: f32 = clampf((room - 86.0) / SETTINGS_ROWS, 50.0, 60.0);
    let sheet_h: f32 = (70.0 + SETTINGS_ROWS * row_h + 16.0).min(room);
    let (panel, from_below) = if rail {
        let pw = 460.0f32.min(w - 32.0 - inset.left - inset.right);
        (Rect::new((w - pw) / 2.0, top_room + (room - sheet_h) / 2.0, pw, sheet_h), false)
    } else {
        let ph = sheet_h + inset.bottom;
        (Rect::new(0.0, h - ph, w, ph + 20.0), true)
    };
    let shown_bottom = panel.bottom().min(h - inset.bottom) - 8.0;
    let region = Rect::new(panel.x, panel.y + 66.0, panel.w, (shown_bottom - panel.y - 66.0).max(row_h));
    (panel, from_below, row_h, region)
}

fn seg_width(row: f32) -> f32 {
    ((row - 44.0) * 0.62).min(250.0)
}

fn segments(row: f32, title: &str, labels: [&str; 2], measure: impl Fn(&str, f32) -> f32) -> (f32, bool) {
    let need = 2.0 * (labels.iter().map(|s| measure(s, 0.85 * 15.0)).fold(0.0, f32::max) + 14.0);
    let seg = seg_width(row).max(need).min(row - 44.0);
    (seg, measure(title, 0.85 * 18.0) <= row - 54.0 - seg)
}

fn row_title(title: &str, caption: Option<&str>, r: Rect, room: f32, c: Color) {
    let y = r.center().y + if caption.is_some() { -2.0 } else { 6.0 };
    ui::text_fit(title, r.x + 44.0, y, 18.0, room, c);
    if let Some(s) = caption {
        ui::text_fit(s, r.x + 44.0, r.center().y + 15.0, 12.0, room, pal::DIM);
    }
}

// ---------------------------------------------------------------------------
// Section layouts (relative to the top-left of the content)
// ---------------------------------------------------------------------------

pub struct RankingLayout {
    pub head: Rect,
    pub podium: Rect,
    pub rows: [Rect; 4],
    pub me: Rect,
    pub note: Rect,
    pub height: f32,
}

/// Ranking: the header, then straight away the card that says why the
/// board is empty and how to get on it, then the podium and rows as a
/// still preview, and the player's own row.
pub fn ranking_layout(width: f32) -> RankingLayout {
    let (x, w) = column(width);
    let head = Rect::new(x, 16.0, w, 104.0);
    let note = Rect::new(x, head.bottom() + 12.0, w, 104.0);
    let podium = Rect::new(x, note.bottom() + 16.0, w, 210.0);
    let rows = std::array::from_fn(|i| Rect::new(x, podium.bottom() + 14.0 + i as f32 * 58.0, w, 50.0));
    let me = Rect::new(x, podium.bottom() + 14.0 + 4.0 * 58.0 + 6.0, w, 62.0);
    RankingLayout { head, podium, rows, me, note, height: me.bottom() + 24.0 }
}

fn profile_height(width: f32, games: usize, note: f32) -> f32 {
    let _ = width;
    16.0 + 168.0 + 102.0 + note + 48.0 + games as f32 * 64.0 + 24.0
}

/// The card under the profile's stats: the local-points note, or the online
/// account card.
fn profile_note_height(ledger: &dyn Ledger) -> f32 {
    if ledger.is_local() {
        62.0
    } else {
        online::account_card_height(online::flags())
    }
}

// ---------------------------------------------------------------------------
// Drawing helpers
// ---------------------------------------------------------------------------

/// A game's live preview in `screen`, clipped to it and to `area`.
pub fn draw_preview(game: &dyn ArcadeGame, ui: &View, screen: Rect, area: Rect, t: f32) {
    draw_scene(ui, screen, area, game.preview_height(), |w| game.preview(t, w));
}

fn arcade(games: &[Box<dyn ArcadeGame>]) -> Vec<usize> {
    let mut list: Vec<usize> = (0..games.len()).filter(|&i| !games::ROOM_GAMES.contains(&games[i].id())).collect();
    for (k, page) in page_card::CARDS.iter().enumerate() {
        list.insert(page.place.min(list.len()), games.len() + k);
    }
    list
}

fn card_at(games: &[Box<dyn ArcadeGame>], i: usize) -> Result<&dyn ArcadeGame, &'static PageCard> {
    games.get(i).map(|g| g.as_ref()).ok_or_else(|| &page_card::CARDS[i - games.len()])
}

fn draw_card(card: Result<&dyn ArcadeGame, &PageCard>, ui: &View, screen: Rect, area: Rect, t: f32) {
    match card {
        Err(page) => draw_scene(ui, screen, area, page_card::PREVIEW_HEIGHT, |w| (page.preview)(w, t)),
        Ok(game) => draw_preview(game, ui, screen, area, t),
    }
}

fn open(games: &[Box<dyn ArcadeGame>], i: usize) -> Option<usize> {
    match card_at(games, i) {
        Ok(_) => Some(i),
        Err(page) => {
            device::open_page(page.path);
            None
        }
    }
}

fn draw_scene(ui: &View, screen: Rect, area: Rect, units: f32, scene: impl FnOnce(f32)) {
    let Some(visible) = screen.intersect(area) else { return };
    art::rect(screen.x, screen.y, screen.w, screen.h, theme::BG);
    let view = View {
        scale: ui.scale * screen.h / units,
        offset: ui.offset + vec2(screen.x, screen.y) * ui.scale,
    };
    clip(Some(visible));
    view.apply();
    scene(units * screen.w / screen.h);
    ui.apply();
    clip(Some(area));
}

/// Where the game for two is among `games`, if it is listed.
fn duel_at(games: &[Box<dyn ArcadeGame>]) -> Option<usize> {
    games.iter().position(|g| proto::UNSCORED_GAMES.contains(&g.id()))
}

fn scored(game: &dyn ArcadeGame) -> bool {
    proto::GAME_IDS.contains(&game.id())
}

fn numbered(games: &[Box<dyn ArcadeGame>]) -> impl Iterator<Item = usize> + '_ {
    let duel = duel_at(games);
    (0..games.len() + page_card::CARDS.len()).filter(move |&i| Some(i) != duel)
}

fn key_number(screen: Rect, games: &[Box<dyn ArcadeGame>], i: usize) {
    let Some(n) = numbered(games).take(10).position(|k| k == i) else { return };
    let p = theme::CHROME;
    let key = vec2(screen.right() - 15.0, screen.y + 15.0);
    art::disc(key, 11.0, alpha(p.bg, 0.8));
    label(format_args!("{}", (n + 1) % 10), |s| text_center(s, key.x, key.y + 4.5, 13.0, p.text_mid));
}

/// A small card of explanatory lines.
fn note(r: Rect, lines: &[&str]) {
    let p = theme::CHROME;
    kit::surface(r, 14.0, p.s1, p.line);
    art::disc(vec2(r.x + 22.0, r.y + 24.0), 10.0, p.s3);
    text_center("i", r.x + 22.0, r.y + 29.0, 15.0, p.text_mid);
    for (i, line) in lines.iter().enumerate() {
        ui::text_fit(line, r.x + 42.0, r.y + 29.0 + i as f32 * 20.0, 14.0, r.w - 56.0, if i == 0 { p.text_hi } else { p.text_mid });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SHAPES: [(f32, f32); 9] = [
        (390.0, 844.0),
        (844.0, 390.0),
        (768.0, 1024.0),
        (1100.0, 700.0),
        (320.0, 568.0),
        (360.0, 740.0),
        (1280.0, 720.0),
        (1024.0, 768.0),
        (667.0, 375.0),
    ];

    fn view_size(sw: f32, sh: f32) -> (f32, f32) {
        let scale = (sw.min(sh) / 820.0).max(1.0);
        (sw / scale, sh / scale)
    }

    #[test]
    fn phones_upright_get_a_tab_bar_and_wide_screens_a_rail() {
        let s = shell(390.0, 844.0, Insets::default());
        assert!(!s.rail);
        for (w, h) in [(844.0, 390.0), (768.0, 1024.0), (1100.0, 700.0), (667.0, 375.0)] {
            assert!(shell(w, h, Insets::default()).rail, "{w}x{h}");
        }
    }

    #[test]
    fn tabs_are_big_enough_to_touch_and_stay_on_screen() {
        for (sw, sh) in SHAPES {
            let (w, h) = view_size(sw, sh);
            for inset in [Insets::default(), Insets { top: 47.0, right: 0.0, bottom: 34.0, left: 0.0 }, Insets { top: 0.0, right: 47.0, bottom: 21.0, left: 47.0 }] {
                let s = shell(w, h, inset);
                for (i, t) in s.tabs.iter().enumerate() {
                    assert!(t.w >= ui::MIN_TARGET && t.h >= ui::MIN_TARGET, "{sw}x{sh} tab {i} is {}x{}", t.w, t.h);
                    assert!(t.x >= inset.left - 0.01 && t.right() <= w - inset.right + 0.01, "{sw}x{sh} tab {i} leaves the safe area");
                    assert!(t.y >= inset.top - 0.01 && t.bottom() <= h - inset.bottom + 0.01, "{sw}x{sh} tab {i} leaves the safe area");
                    for u in s.tabs.iter().skip(i + 1) {
                        assert!(t.intersect(*u).is_none(), "{sw}x{sh}: tabs overlap");
                    }
                }
                assert!(s.content.w > 200.0 && s.content.h > 150.0, "{sw}x{sh}: content {:?}", s.content);
                assert!(s.content.x >= inset.left - 0.01 && s.content.right() <= w - inset.right + 0.01);
            }
        }
    }

    #[test]
    fn game_cards_never_overlap_and_fit_the_width() {
        for (sw, sh) in SHAPES {
            let (w, h) = view_size(sw, sh);
            let content = shell(w, h, Insets::default()).content;
            let (f, _) = featured(content.w, content.h, 0.0);
            assert!(f.x >= 0.0 && f.right() <= content.w + 0.01);
            let cards = grid(arcade(&games::all()).len() - 1, content.w, f.bottom() + 56.0);
            for (i, a) in cards.iter().enumerate() {
                assert!(a.x >= 0.0 && a.right() <= content.w + 0.01, "{sw}x{sh}: card {i} leaves the sides");
                assert!(a.y >= f.bottom(), "{sw}x{sh}: card {i} runs into the featured card");
                assert!(a.w >= 130.0 && a.h >= ui::MIN_TARGET, "{sw}x{sh}: card {i} is {}x{}", a.w, a.h);
                for b in cards.iter().skip(i + 1) {
                    assert!(a.intersect(*b).is_none(), "{sw}x{sh}: cards overlap");
                }
            }
        }
        // Two columns on a phone, three on a tablet and a laptop.
        let cols = |w: f32| grid(6, w, 0.0).iter().filter(|r| r.y == 0.0).count();
        assert_eq!(cols(390.0), 2);
        assert_eq!(cols(768.0 - RAIL), 3);
        assert_eq!(cols(1100.0 - RAIL), 3);
    }

    #[test]
    fn both_page_cards_are_in_the_lobby_and_neither_covers_the_other() {
        let all = games::all();
        let games = &all[..games::listed(&all)];
        let order = arcade(games);
        let ids: Vec<&str> = order.iter().map(|&i| card_at(games, i).map_or_else(|p| p.id, |g| g.id())).collect();
        assert_eq!(ids, ["choi", "hook_miner", "link_tiles", "star_flock", "board", "bomb_factory", "solitaire", "xi_dach"]);
        for (k, page) in page_card::CARDS.iter().enumerate() {
            assert!(card_at(games, games.len() + k).is_err_and(|p| p.path == page.path));
            assert_eq!(open(games, games.len() + k), None, "{} opens a page, not a game", page.id);
        }
        assert_eq!(open(games, 0), Some(0));
        for (sw, sh) in SHAPES {
            let (w, h) = view_size(sw, sh);
            let content = shell(w, h, Insets::default()).content;
            let (f, _) = featured(content.w, content.h, 0.0);
            for day in 0..order.len() {
                let rest: Vec<&str> = ids.iter().enumerate().filter(|&(i, _)| i != day).map(|(_, &id)| id).collect();
                let cards = grid(rest.len(), content.w, f.bottom() + heading_gap(content.h));
                let place = |id: &str| rest.iter().position(|&other| other == id).map_or(f, |i| cards[i]);
                let (small, board) = (place("choi"), place("board"));
                assert!(small.intersect(board).is_none(), "{sw}x{sh}, day {day}: {small:?} meets {board:?}");
            }
        }
    }

    #[test]
    fn the_number_keys_stay_the_same_where_the_server_lists_caro() {
        let all = games::all();
        let listed = games::listed(&all);
        assert_eq!((listed, duel_at(&all)), (all.len() - 1, Some(all.len() - 1)));
        for games in [&all[..listed], &all[..]] {
            let ids: Vec<&str> = numbered(games).map(|i| card_at(games, i).map_or_else(|p| p.id, |g| g.id())).collect();
            assert_eq!(ids, ["hook_miner", "link_tiles", "star_flock", "tien_len", "poker", "bomb_factory", "solitaire", "xi_dach", "board", "choi"]);
        }
    }

    #[test]
    fn every_section_uses_one_content_width() {
        for width in [358.0, 680.0, 1012.0, 1400.0] {
            let (x, w) = column(width);
            let (f, _) = featured(width, 700.0, 0.0);
            let rank = ranking_layout(width);
            for r in [f, rank.head, rank.note] {
                assert!((r.x - x).abs() < 0.01 && (r.w - w).abs() < 0.01, "{width}: {r:?}");
            }
            assert!(w <= CONTENT_MAX);
        }
    }

    #[test]
    fn the_card_games_open_the_hub_whole_upright_and_on_its_side() {
        for (sw, sh) in [(390.0, 844.0), (844.0, 390.0), (667.0, 375.0), (740.0, 300.0), (1100.0, 700.0)] {
            let (w, h) = view_size(sw, sh);
            let content = shell(w, h, Insets::default()).content;
            let hub = card_hub(content.w, content.h, false, false);
            for t in hub.tiles {
                assert!(t.bottom() <= content.h, "{sw}x{sh}: a card game's tile ends at {} of {}", t.bottom(), content.h);
            }
            if sh > sw {
                assert!(hub.bottom <= content.h, "{sw}x{sh}: the private-room button is below the fold");
            }
            let (f, _) = featured(content.w, content.h, hub.bottom);
            assert!(f.y >= hub.bottom && (content.h >= 500.0 || f.h <= 120.0), "{sw}x{sh}: featured {f:?} after {}", hub.bottom);
        }
    }

    #[test]
    fn the_card_section_fits_the_column_and_its_targets_are_apart() {
        for (sw, sh) in SHAPES {
            let (w, h) = view_size(sw, sh);
            let content = shell(w, h, Insets::default()).content;
            let (x, cw) = column(content.w);
            for (resume, duel) in [(false, false), (true, false), (false, true), (true, true)] {
                let hub = card_hub(content.w, content.h, resume, duel);
                let mut all = vec![hub.code, hub.room];
                all.extend(hub.duel);
                assert!(all.iter().all(|r| r.bottom() <= hub.bottom), "{sw}x{sh}");
                all.extend(hub.tiles);
                all.extend(hub.resume);
                for (i, a) in all.iter().enumerate() {
                    assert!(a.x >= x - 0.01 && a.right() <= x + cw + 0.01, "{sw}x{sh}: {a:?} leaves the column");
                    assert!(a.w >= ui::MIN_TARGET && a.h >= ui::MIN_TARGET, "{sw}x{sh}: {a:?} is too small");
                    for b in all.iter().skip(i + 1) {
                        assert!(a.intersect(*b).is_none(), "{sw}x{sh}: {a:?} meets {b:?}");
                    }
                }
                assert!(hub.tiles[0].y >= hub.head && hub.bottom >= hub.tiles[0].bottom());
            }
        }
    }

    #[test]
    fn the_pick_sheet_holds_back_but_not_the_scroll() {
        let mut l = Lobby::new();
        l.scroll[0].offset = 40.0;
        l.pick = Some(true);
        assert!(l.sheet_open(), "Back closes the sheet, not the page");
        assert_eq!(l.scroll_state().0, 40.0, "the section's own scroll");
    }

    #[test]
    fn an_odd_last_game_card_takes_the_whole_row() {
        let (x, w) = column(390.0);
        assert_eq!((grid(5, 390.0, 0.0)[4].x, grid(5, 390.0, 0.0)[4].w), (x, w));
        assert!(grid(4, 390.0, 0.0)[3].w < w / 2.0, "an even row stays in two columns");
        let (x, w) = column(1012.0);
        let wide = grid(4, 1012.0, 0.0);
        assert_eq!((wide[3].x, wide[3].w), (x, w));
        assert_eq!(wide[3].h, wide[0].h);
    }

    #[test]
    fn every_row_of_game_cards_fills_the_column_with_no_hole() {
        for width in [358.0, 390.0, 680.0, 1012.0, 1400.0] {
            let (x, w) = column(width);
            for count in 1..=7 {
                let cards = grid(count, width, 0.0);
                for (i, card) in cards.iter().enumerate() {
                    let left = if i > 0 && cards[i - 1].y == card.y { cards[i - 1].right() + GAP } else { x };
                    assert!((card.x - left).abs() < 0.01, "{width}: card {i} of {count} starts at {}, not {left}", card.x);
                    let ends_row = cards.get(i + 1).is_none_or(|next| next.y != card.y);
                    assert!(!ends_row || (card.right() - (x + w)).abs() < 0.01, "{width}: the row of card {i} of {count} ends at {}", card.right());
                    assert_eq!(card.h, cards[0].h);
                }
            }
        }
    }

    #[test]
    fn a_stored_table_or_link_names_its_game() {
        use crate::tables::Start;
        assert_eq!(games::card_start(Start::Table("poker:t-1".into())), ("poker", Start::Table("t-1".into())));
        assert_eq!(games::card_start(Start::Room("ABCDEFGH".into())), ("tien_len", Start::Room("ABCDEFGH".into())));
        assert_eq!(games::card_start(Start::Create), ("tien_len", Start::Create));
        assert_eq!(games::card_start(Start::Table("caro:r-ABCDEFGH".into())), ("caro", Start::Table("r-ABCDEFGH".into())));
        assert_eq!(games::card_start(Start::Room("bomb_factory:ABCDEFGH".into())), ("bomb_factory", Start::Room("ABCDEFGH".into())));
    }

    #[test]
    fn a_game_is_new_for_fourteen_days_from_the_day_it_joined() {
        let joined = games::day(2026, 11, 28);
        assert!(is_new(joined, joined) && is_new(joined, games::day(2026, 12, 11)));
        assert!(!is_new(joined, joined - 1), "not before it joined");
        assert!(!is_new(joined, games::day(2026, 12, 12)));
        assert!(!is_new(0, games::day(2026, 12, 7)), "a game with no day is not new");
        for game in games::all().iter().filter(|g| g.added() > 0) {
            let joined = game.added();
            assert!(is_new(joined, joined) && !is_new(joined, joined + games::NEW_DAYS), "{}", game.id());
        }
    }

    #[test]
    fn the_ranking_explains_itself_before_the_preview() {
        let l = ranking_layout(358.0);
        assert!(l.note.y < l.podium.y && l.note.y < l.rows[0].y);
    }

    #[test]
    fn the_settings_sheet_stays_on_screen_and_every_row_can_be_reached() {
        let shapes = [(740.0, 300.0), (667.0, 320.0), (844.0, 390.0), (390.0, 844.0), (320.0, 480.0), (1100.0, 700.0)];
        for (sw, sh) in shapes {
            let (w, h) = view_size(sw, sh);
            for inset in [Insets::default(), Insets { top: 0.0, right: 47.0, bottom: 21.0, left: 47.0 }] {
                let rail = shell(w, h, inset).rail;
                let (panel, _, row_h, region) = sheet_geometry(w, h, inset, rail);
                assert!(row_h - 6.0 >= ui::MIN_TARGET, "{sw}x{sh}: rows of {row_h}");
                assert!(panel.y >= inset.top - 0.01 && panel.x >= -0.01 && panel.right() <= w + 0.01, "{sw}x{sh}: panel {panel:?}");
                assert!(region.bottom() <= h - inset.bottom + 0.01, "{sw}x{sh}: rows run off the bottom");
                // Each row fits in the region, so scrolling brings it wholly into view.
                assert!(region.h >= row_h, "{sw}x{sh}: region {region:?}");
                // At full size nothing needs scrolling.
                if h - inset.top - inset.bottom >= 70.0 + SETTINGS_ROWS * row_h + 32.0 {
                    assert!(region.h + 0.01 >= SETTINGS_ROWS * row_h, "{sw}x{sh}: a tall window should not scroll");
                }
            }
        }
    }

    #[test]
    fn every_settings_row_fits_a_phone_320_wide() {
        use crate::common::tests::font_width;
        let fits = |s: &str, size: f32, room: f32| font_width(s, (0.85 * size).max(12.0).min(size)) <= room;
        for lang in [Lang::En, Lang::Vi] {
            i18n::set_lang(lang);
            for sw in [320.0, 360.0] {
                let (w, h) = view_size(sw, 640.0);
                let rail = shell(w, h, Insets::default()).rail;
                let row = sheet_geometry(w, h, Insets::default(), rail).0.w - 40.0;
                for s in [S::Sound, S::Music, S::Vibrate, S::Motion, S::AutoFinish, S::FourColour, S::AutoFlip] {
                    assert!(fits(tr(s), 18.0, row - 114.0), "{lang:?} {sw}: {:?}", tr(s));
                }
                for s in [tr(S::MusicNeedsSound), tr(S::NoVibrate), "Tiến lên", "Poker"] {
                    assert!(fits(s, 12.0, row - 114.0), "{lang:?} {sw}: {s:?}");
                }
                for (title, labels) in [(S::Language, [S::English, S::Vietnamese]), (S::TableFelt, [S::FeltGreen, S::FeltBlue]), (S::DragMode, [S::DragArrange, S::DragSelect])] {
                    let (seg, titled) = segments(row, tr(title), labels.map(tr), font_width);
                    for l in labels {
                        assert!(fits(tr(l), 15.0, seg / 2.0 - 14.0), "{lang:?} {sw}: {:?}", tr(l));
                    }
                    assert!(titled || (title == S::Language && sw == 320.0), "{lang:?} {sw}: {:?} has no room", tr(title));
                    assert!(!titled || fits("Tiến lên", 12.0, row - 54.0 - seg));
                }
            }
        }
        i18n::set_lang(Lang::En);
    }

    #[test]
    fn the_ranking_fits_the_width() {
        for (sw, sh) in SHAPES {
            let (w, h) = view_size(sw, sh);
            let width = shell(w, h, Insets::default()).content.w;
            let rank = ranking_layout(width);
            for r in [rank.head, rank.podium, rank.me, rank.note] {
                assert!(r.x >= 0.0 && r.right() <= width + 0.01, "{sw}x{sh}");
            }
        }
    }
}
