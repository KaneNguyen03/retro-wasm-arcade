//! The lobby: the shell (top bar, and four sections as a bottom tab bar on
//! phones or a side rail on wide screens), the Games, Ranking, Shop and
//! Profile sections, and the settings sheet.
//!
//! Ranking and Shop have no backend yet: they preview what they will hold
//! and say so. Points come from `points::Ledger` and are labelled as kept on
//! this device.

use crate::art::{self, ease_out, hash, hex, mix, tint, Frame};
use crate::common::*;
use crate::games::{ArcadeGame, Genre};
use crate::i18n::{self, tr, Lang, S};
use crate::points::{self, Ledger};
use crate::sound::{self, Setting, Sfx};
use crate::ui::{self, ink, Icon, Insets, Look, Scroll, Taps};
use crate::{harness, post};
use macroquad::prelude::*;
use std::f32::consts::TAU;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Section {
    Games,
    Ranking,
    Shop,
    Profile,
}

pub const SECTIONS: [Section; 4] = [Section::Games, Section::Ranking, Section::Shop, Section::Profile];

impl Section {
    fn index(self) -> usize {
        self as usize
    }

    fn label(self) -> &'static str {
        tr([S::Games, S::Ranking, S::Shop, S::Profile][self.index()])
    }

    fn icon(self) -> Icon {
        [Icon::Games, Icon::Ranking, Icon::Shop, Icon::Profile][self.index()]
    }

    fn target(self) -> &'static str {
        ["tab_games", "tab_ranking", "tab_shop", "tab_profile"][self.index()]
    }

    fn accent(self) -> Color {
        [pal::CYAN, ink::GOLD, pal::MAGENTA, pal::GREEN][self.index()]
    }

    /// A section that needs online accounts to work (only a preview today).
    fn soon(self) -> bool {
        matches!(self, Section::Ranking | Section::Shop)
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
    pub tabs: [Rect; 4],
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
        let tab_h = ((h - inset.top - inset.bottom - 20.0) / 4.0).min(76.0);
        let tabs = std::array::from_fn(|i| Rect::new(inset.left + 6.0, inset.top + 10.0 + i as f32 * tab_h, RAIL - 12.0, tab_h - 6.0));
        Shell { rail, nav, top, content, tabs }
    } else {
        let top = Rect::new(0.0, 0.0, w, inset.top + TOP_BAR);
        let nav = Rect::new(0.0, h - TAB_BAR - inset.bottom, w, TAB_BAR + inset.bottom);
        let content = Rect::new(inset.left, top.bottom(), w - inset.left - inset.right, nav.y - top.bottom());
        let room = w - inset.left - inset.right;
        let tab_w = room / 4.0;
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

/// The grid of game cards (and the coming-soon card) of the Games section,
/// relative to the top of the content: rectangles for `count` cards, given
/// the width of the content and where the grid starts.
pub fn grid(count: usize, width: f32, top: f32) -> Vec<Rect> {
    let (p, room) = column(width);
    let cols = if room < 520.0 { 2 } else { 3 };
    let card_w = (room - GAP * (cols as f32 - 1.0)) / cols as f32;
    let card_h = card_w * 0.56 + 74.0;
    (0..count)
        .map(|i| {
            let (row, col) = (i / cols, i % cols);
            Rect::new(p + col as f32 * (card_w + GAP), top + row as f32 * (card_h + GAP), card_w, card_h)
        })
        .collect()
}

/// The featured card: its rectangle (relative to the content) and whether
/// the preview sits beside the text rather than above it. On a short
/// window (a phone on its side) it stays under half the height, so the
/// first row of game cards shows.
fn featured(width: f32, height: f32) -> (Rect, bool) {
    let (p, w) = column(width);
    let side = w >= 600.0 || (height < 500.0 && w >= 420.0);
    let h = if side { (w * 0.36).clamp(210.0, 290.0) } else { (w * 0.5).clamp(150.0, 230.0) + 112.0 };
    let h = if height < 500.0 && side { h.min((height * 0.5).max(128.0)) } else { h };
    (Rect::new(p, 16.0, w, h), side)
}

/// Whether the featured card is the short kind (no best line, smaller title).
fn featured_short(f: Rect) -> bool {
    f.h < 200.0
}

/// Room above a grid for its heading (title and note); less on a short
/// window.
fn heading_gap(height: f32) -> f32 {
    if height < 500.0 {
        56.0
    } else {
        72.0
    }
}

/// A multiplayer game shown in the lobby before it exists: a card game
/// played online, coming once there are accounts and a server. Its genre
/// is `Genre::Card`. When one becomes playable, it is an `ArcadeGame` with
/// `multiplayer()` true, and its entry here goes.
pub struct CardGame {
    /// Test target name.
    pub id: &'static str,
    /// Its name, the same in both languages.
    pub title: &'static str,
    felt: u32,
    accent: Color,
    /// The cards on its picture, as (red, rank).
    cards: &'static [(bool, &'static str)],
}

/// The Multiplayer list: traditional card games, all coming soon.
pub const MULTIPLAYER: [CardGame; 3] = [
    CardGame { id: "tien_len", title: "Tiến lên", felt: 0x0f5a43, accent: ink::TEAL, cards: &[(true, "2"), (false, "A"), (true, "K")] },
    CardGame { id: "phom", title: "Phỏm", felt: 0x123a6b, accent: pal::CYAN, cards: &[(false, "5"), (true, "6"), (false, "7")] },
    CardGame { id: "xi_dach", title: "Xì dách", felt: 0x5a1430, accent: pal::MAGENTA, cards: &[(false, "A"), (true, "K")] },
];

/// One card in the Games lists.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Entry {
    /// A playable game, by index in `games::all()`.
    Game(usize),
    /// A coming-soon card game, by index in `MULTIPLAYER`.
    Soon(usize),
}

/// Height of a genre chip, and the room between chips.
const CHIP_H: f32 = 44.0;
const CHIP_GAP: f32 = 8.0;

/// The genre filter chips for these labels, wrapped into rows from `top`
/// (relative to the content). Widths come from the number of letters, so
/// the layout does not depend on the font.
fn chip_rects(labels: &[&str], width: f32, top: f32) -> Vec<Rect> {
    let (x0, w) = column(width);
    let (mut x, mut y) = (x0, top);
    labels
        .iter()
        .map(|l| {
            let cw = (l.chars().count() as f32 * 8.2 + 28.0).max(ui::MIN_TARGET + 20.0).min(w);
            if x > x0 && x + cw > x0 + w {
                x = x0;
                y += CHIP_H + CHIP_GAP;
            }
            let r = Rect::new(x, y, cw, CHIP_H);
            x += cw + CHIP_GAP;
            r
        })
        .collect()
}

/// The Games section, relative to the content: the featured card, the
/// genre chips, then the Single player and Multiplayer grids, each under
/// its heading (a list with no entries has neither).
struct GamesLayout {
    featured: Rect,
    side: bool,
    chips: Vec<(Option<Genre>, Rect)>,
    solo: Vec<(Entry, Rect)>,
    multi: Vec<(Entry, Rect)>,
    height: f32,
}

/// Which entries go in which list under the filter `genre` (`None`: all),
/// and which genres have any entry at all (the chips to show).
fn sort_entries(games: &[Box<dyn ArcadeGame>], genre: Option<Genre>) -> (Vec<Entry>, Vec<Entry>, Vec<Genre>) {
    let all = games
        .iter()
        .enumerate()
        .map(|(i, g)| (Entry::Game(i), g.genre(), g.multiplayer()))
        .chain((0..MULTIPLAYER.len()).map(|k| (Entry::Soon(k), Genre::Card, true)));
    let (mut solo, mut multi, mut genres) = (Vec::new(), Vec::new(), Vec::new());
    for (entry, g, many) in all {
        if !genres.contains(&g) {
            genres.push(g);
        }
        if genre.is_none_or(|want| want == g) {
            if many { &mut multi } else { &mut solo }.push(entry);
        }
    }
    genres.sort_by_key(|g| Genre::ALL.iter().position(|x| x == g));
    (solo, multi, genres)
}

fn games_layout(games: &[Box<dyn ArcadeGame>], genre: Option<Genre>, width: f32, height: f32) -> GamesLayout {
    let (featured, side) = featured(width, height);
    let (solo, multi, genres) = sort_entries(games, genre);
    let filters: Vec<Option<Genre>> = std::iter::once(None).chain(genres.into_iter().map(Some)).collect();
    let labels: Vec<&str> = filters.iter().map(|g| g.map_or(tr(S::AllGenres), |g| g.name())).collect();
    let rects = chip_rects(&labels, width, featured.bottom() + 12.0);
    let mut bottom = rects.last().map_or(featured.bottom(), |r| r.bottom());
    let mut place = |entries: Vec<Entry>, gap: f32| {
        if entries.is_empty() {
            return Vec::new();
        }
        let cards = grid(entries.len(), width, bottom + gap);
        bottom = cards.last().map_or(bottom, |c| c.bottom());
        entries.into_iter().zip(cards).collect::<Vec<_>>()
    };
    let solo = place(solo, heading_gap(height));
    let multi = place(multi, heading_gap(height.max(500.0)));
    GamesLayout { featured, side, chips: filters.into_iter().zip(rects).collect(), solo, multi, height: bottom + 24.0 }
}

// ---------------------------------------------------------------------------
// Settings that the hub keeps
// ---------------------------------------------------------------------------

thread_local! {
    static REDUCED: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}
const MOTION_KEY: &str = "ui.motion";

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

fn set_reduced_motion(on: bool) {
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
    scroll: [Scroll; 4],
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
    /// The genre filter on Games; `None` shows every genre.
    genre: Option<Genre>,
}

impl Lobby {
    pub fn new(games: usize) -> Self {
        // A different game each day; the first one in test runs.
        let day = (macroquad::miniquad::date::now() / 86_400.0) as usize;
        let featured = if harness::testing() { 0 } else { day % games.max(1) };
        Self {
            section: Section::Games,
            switch_age: 10.0,
            from: Section::Games,
            scroll: [Scroll::default(); 4],
            sheet: None,
            sheet_scroll: Scroll::default(),
            toast: None,
            nickname: crate::device::nickname(),
            nick_changes: crate::device::nickname_changes(),
            music_wanted: sound::setting() != Setting::EffectsOnly,
            hover: None,
            featured,
            genre: None,
        }
    }

    pub fn sheet_open(&self) -> bool {
        self.sheet.is_some_and(|a| a >= 0.0)
    }

    /// The scroll the player sees: the sheet's while it is open, else the
    /// section's.
    pub fn scroll_state(&self) -> (f32, f32) {
        let s = if self.sheet_open() { &self.sheet_scroll } else { &self.scroll[self.section.index()] };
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
        let motion = if reduced { 0.0 } else { 1.0 };
        self.switch_age += cx.dt;
        if let Some((_, age)) = &mut self.toast {
            *age += cx.dt;
        }
        if self.toast.is_some_and(|(_, a)| a > 2.4) {
            self.toast = None;
        }
        let changes = crate::device::nickname_changes();
        if changes != self.nick_changes {
            self.nick_changes = changes;
            self.nickname = crate::device::nickname();
        }

        // The sheet takes the input while it is up.
        let mut under = *taps;
        if self.sheet.is_some() {
            under.enabled = false;
        }

        let shell = shell(w, h, cx.inset);
        ui::backdrop(w, h, cx.clock, motion);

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
            Section::Shop => {
                self.shop(cx, area, origin);
                None
            }
            Section::Profile => {
                self.profile(cx, &content, area, origin);
                None
            }
        };
        ui::veil(area, (1.0 - (self.switch_age / if reduced { 0.15 } else { 0.28 })).max(0.0) * 0.85, ink::NIGHT);
        clip(None);
        self.scroll[index].draw_bar(area);

        self.top_bar(cx, &under, &shell);
        self.nav(cx, &under, &shell);
        self.draw_toast(cx, &shell);

        // Keys: 1-5 start a game, Esc closes the sheet.
        let mut start = chosen;
        if self.sheet.is_none() && taps.enabled {
            let keys = [KeyCode::Key1, KeyCode::Key2, KeyCode::Key3, KeyCode::Key4, KeyCode::Key5];
            for (i, k) in keys.iter().enumerate().take(cx.games.len()) {
                if is_key_pressed(*k) {
                    start = Some(i);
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
            Section::Games => games_layout(cx.games, self.genre, area.w, area.h).height,
            Section::Ranking => ranking_layout(area.w).height,
            Section::Shop => shop_layout(area.w).height,
            Section::Profile => profile_height(area.w, cx.games.len()),
        }
    }

    // --- Top bar and navigation -------------------------------------------

    fn top_bar(&mut self, cx: &Ctx, taps: &Taps, shell: &Shell) {
        let bar = shell.top;
        art::vgrad(bar.x, bar.y, bar.w, bar.h, alpha(ink::NIGHT, 0.96), alpha(ink::NIGHT, 0.82));
        art::rect(bar.x, bar.bottom() - 1.0, bar.w, 1.0, alpha(pal::PURPLE, 0.35));
        let y = cx.inset.top + TOP_BAR / 2.0;
        let left = bar.x + if shell.rail { 16.0 } else { cx.inset.left + 12.0 };
        let right = bar.right() - cx.inset.right - 10.0;

        // Settings, then the points pill, from the right.
        let gear = Rect::new(right - 44.0, y - 22.0, 44.0, 44.0);
        harness::target("settings", gear, cx.ui.scale);
        if ui::icon_button(taps, gear, Icon::Gear, pal::CYAN, cx.clock) || (taps.enabled && self.sheet.is_none() && is_key_pressed(KeyCode::Comma)) {
            self.open_settings();
        }
        let total = Amount(cx.ledger.total());
        // Points that only live here say so, right where they are shown.
        let caption = if cx.ledger.is_local() { tr(S::OnDevice) } else { "" };
        let pill_w = label(format_args!("{total}"), |s| text_width(s, 20.0).max(text_width(caption, ui::size::CAPTION)) + 50.0);
        let pill = Rect::new(gear.x - 10.0 - pill_w, y - 22.0, pill_w, 44.0);
        art::rrect(pill, 22.0, alpha(ink::GOLD, 0.45));
        art::rrect_v(Rect::new(pill.x + 1.5, pill.y + 1.5, pill.w - 3.0, pill.h - 3.0), 20.5, hex(0x2a2140), ink::CARD_LOW);
        ui::coin(vec2(pill.x + 21.0, y), 11.0);
        label(format_args!("{total}"), |s| text(s, pill.x + 38.0, y + 2.0, 20.0, ink::GOLD));
        text(caption, pill.x + 38.0, y + 16.0, ui::size::CAPTION, ink::SOFT);
        if cx.ledger.busy() {
            // A request on its way: a dot that pulses on the coin.
            let k = 0.5 + 0.5 * (cx.clock * 6.0).sin();
            art::disc(vec2(pill.x + 30.0, y - 9.0), 3.5, alpha(pal::CYAN, 0.4 + 0.6 * k));
        }
        harness::target("points", pill, cx.ui.scale);
        let pill_tapped = taps.tapped(pill);

        // Badge and name: a shortcut to the profile.
        let tier = points::tier(total.0.unwrap_or(0));
        let who = Rect::new(left, y - 22.0, (pill.x - 10.0 - left).max(44.0), 44.0);
        harness::target("me", who, cx.ui.scale);
        let held = taps.held(who);
        ui::badge(vec2(left + 20.0, y + if held { 1.0 } else { 0.0 }), 18.0, tier.index, cx.clock);
        let room = who.w - 50.0;
        if room > 30.0 {
            let name = ui::ellipsize(self.display_name(), 19.0, room);
            text(&name, left + 48.0, y - 1.0, 19.0, pal::WHITE);
            text(i18n::tier_name(tier.index), left + 48.0, y + 16.0, 13.0, ui::tier_color(tier.index));
        }
        if taps.tapped(who) || pill_tapped {
            self.go_to(Section::Profile);
        }
    }

    fn nav(&mut self, cx: &Ctx, taps: &Taps, shell: &Shell) {
        let nav = shell.nav;
        if shell.rail {
            art::hgrad(nav.x, nav.y, nav.w, nav.h, alpha(ink::NIGHT, 0.96), alpha(ink::NIGHT, 0.88));
            art::rect(nav.right() - 1.0, nav.y, 1.0, nav.h, alpha(pal::PURPLE, 0.35));
        } else {
            art::vgrad(nav.x, nav.y, nav.w, nav.h, alpha(ink::NIGHT, 0.9), alpha(ink::NIGHT, 0.98));
            art::rect(nav.x, nav.y, nav.w, 1.0, alpha(pal::PURPLE, 0.35));
        }
        for (i, section) in SECTIONS.into_iter().enumerate() {
            let r = shell.tabs[i];
            harness::target(section.target(), r, cx.ui.scale);
            let on = section == self.section;
            let held = taps.held(r);
            let hot = taps.over(r);
            let accent = section.accent();
            let icon_c = vec2(r.center().x, r.y + r.h * 0.4 + if held { 2.0 } else { 0.0 });
            if on {
                let k = ease_out((self.switch_age / 0.25).min(1.0));
                art::glow(icon_c, 34.0, alpha(accent, 0.25 * k));
                art::rrect(Rect::new(icon_c.x - 26.0 * k, icon_c.y - 15.0, 52.0 * k, 30.0), 15.0, alpha(accent, 0.18));
            }
            if held {
                art::rrect(r, 12.0, alpha(pal::WHITE, 0.08));
            } else if hot && !on {
                art::rrect(r, 12.0, alpha(pal::WHITE, 0.04));
            }
            // Ranking and Shop wait for online accounts: a step dimmer, with
            // a SOON tag, so the player knows before the tap.
            let soon = section.soon() && cx.ledger.is_local();
            let idle = if soon { mix(ink::SOFT, ink::NIGHT, 0.1) } else { ink::SOFT };
            let color = if on { tint(accent, 0.3) } else if hot { pal::WHITE } else { idle };
            ui::draw_icon(section.icon(), icon_c, 22.0, color, cx.clock);
            let name = section.label();
            let size = ui::fit(name, ui::size::LABEL, r.w - 4.0);
            text_center(name, r.center().x, r.bottom() - 7.0, size, color);
            if soon {
                let tag = tr(S::Soon);
                let cw = text_width(tag, ui::size::CAPTION) + ui::size::CAPTION * 0.9;
                // A badge on the icon's top-right corner, inside the tab.
                let x = (icon_c.x - 6.0).min(r.right() - cw - 2.0);
                ui::chip(x, (icon_c.y - 23.0).max(r.y - 2.0), tag, mix(ink::SOFT, accent, 0.45), ui::size::CAPTION);
            }
            if taps.tapped(r) {
                self.go_to(section);
            }
        }
    }

    fn draw_toast(&self, cx: &Ctx, shell: &Shell) {
        let Some((s, age)) = self.toast else { return };
        let k = ease_out((age / 0.25).min(1.0)) * ((2.4 - age) / 0.3).clamp(0.0, 1.0);
        let msg = tr(s);
        let size = 16.0;
        let w = (text_width(msg, size) + 36.0).min(shell.content.w - 24.0);
        let y = if shell.rail { cx.h - cx.inset.bottom - 70.0 } else { shell.nav.y - 62.0 } + (1.0 - k) * 16.0;
        let r = Rect::new(shell.content.center().x - w / 2.0, y, w, 46.0);
        art::rrect(r, 23.0, alpha(pal::MAGENTA, 0.7 * k));
        art::rrect(Rect::new(r.x + 1.5, r.y + 1.5, r.w - 3.0, r.h - 3.0), 21.5, alpha(ink::CARD, 0.96 * k));
        let size = ui::fit(msg, size, w - 24.0);
        text_center(msg, r.center().x, r.y + 29.0, size, alpha(pal::WHITE, k));
    }

    // --- Games -------------------------------------------------------------

    fn games(&mut self, cx: &Ctx, taps: &Taps, area: Rect, o: Vec2) -> Option<usize> {
        let reduced = reduced_motion();
        let mut chosen = None;
        let at = |r: Rect| Rect::new(o.x + r.x, o.y + r.y, r.w, r.h);
        // Buttons are reported to tests only when wholly in view; cards by
        // the part in view, when at least a fingertip of it shows.
        let visible = |r: Rect| r.y >= area.y - 0.5 && r.bottom() <= area.bottom() + 0.5;
        let shown = |r: Rect| r.intersect(area).filter(|v| v.h >= ui::MIN_TARGET);
        let preview_t = |i: usize| if reduced { 2.0 + i as f32 * 1.7 } else { cx.clock + i as f32 * 1.7 };

        // Featured.
        let lay = games_layout(cx.games, self.genre, area.w, area.h);
        let (f, side) = (lay.featured, lay.side);
        let short = featured_short(f);
        let f = at(f);
        let fi = self.featured.min(cx.games.len() - 1);
        let game = &cx.games[fi];
        let accent = game.accent();
        let lit = 0.5 + 0.5 * (cx.clock * 2.0 * (1.0 - reduced as u8 as f32)).sin();
        ui::card(f, 18.0, accent, 0.6 + 0.4 * lit);
        let screen = if side {
            let sw = (f.h - 20.0) * 1.45;
            Rect::new(f.x + 10.0, f.y + 10.0, sw.min(f.w * 0.6), f.h - 20.0)
        } else {
            Rect::new(f.x + 10.0, f.y + 10.0, f.w - 20.0, f.h - 122.0)
        };
        draw_preview(game.as_ref(), cx.ui, screen, area, preview_t(fi));
        ui::chip(screen.x + 10.0, screen.y + 10.0, tr(S::Featured), accent, 13.0);
        let (tx, ty, room) = if side {
            (screen.right() + 18.0, f.y + 22.0, f.right() - screen.right() - 36.0)
        } else {
            (f.x + 16.0, screen.bottom() + 6.0, f.w - 32.0)
        };
        let hint = i18n::game_hint(game.id(), cx.touch, if cx.touch { game.touch_hint() } else { game.controls_hint() });
        let play_w = 120.0f32.min(room);
        let title_room = if side { room } else { room - play_w - 12.0 };
        let ts = ui::fit(game.title(), if short { 26.0 } else if side { 34.0 } else { 26.0 }, title_room);
        let ty = if short { f.y + 14.0 } else { ty };
        text_shadow(game.title(), tx, ty + ts, ts, tint(accent, 0.2));
        let hs = ui::fit(hint[0], ui::size::BODY, title_room).min(ui::fit(hint[1], ui::size::BODY, title_room));
        text(hint[0], tx, ty + ts + 22.0, hs, ink::SOFT);
        // A very short card keeps one hint line.
        if !short || f.h >= 150.0 {
            text(hint[1], tx, ty + ts + 41.0, hs, alpha(ink::SOFT, 0.8));
        }
        let best = cx.best[fi].best();
        let play = if short {
            // Play at the bottom, the best beside it.
            let play = Rect::new(tx, f.bottom() - 56.0, 140.0f32.min(room), 44.0);
            label(format_args!("{} {best}", tr(S::Best)), |s| {
                let room = f.right() - play.right() - 40.0;
                if text_width(s, ui::size::BODY) < room {
                    art::sparkle(vec2(play.right() + 22.0, play.center().y - 5.0), 6.0, cx.clock, ink::GOLD);
                    text(s, play.right() + 32.0, play.center().y + 5.0, ui::size::BODY, ink::GOLD);
                }
            });
            play
        } else if side {
            label(format_args!("{} {best}", tr(S::Best)), |s| text(s, tx + 20.0, ty + ts + 78.0, 17.0, ink::GOLD));
            art::sparkle(vec2(tx + 7.0, ty + ts + 72.0), 7.0, cx.clock, ink::GOLD);
            Rect::new(tx, f.bottom() - 70.0, play_w.max(160.0).min(room), 52.0)
        } else {
            Rect::new(f.right() - 16.0 - play_w, f.bottom() - 66.0, play_w, 50.0)
        };
        if visible(play) {
            harness::target("featured", play, cx.ui.scale);
        }
        let tapped_screen = taps.tapped(screen);
        if ui::button(taps, play, tr(S::Play), accent, Look::Primary) || tapped_screen {
            chosen = Some(fi);
        }

        // Genre filter: All, then each genre that has a game.
        for (genre, rel) in &lay.chips {
            let r = at(*rel);
            if r.bottom() < area.y || r.y > area.bottom() {
                continue;
            }
            if visible(r) {
                harness::target(genre.map_or("genre_all", |g| g.target()), r, cx.ui.scale);
            }
            let on = self.genre == *genre;
            let name = genre.map_or(tr(S::AllGenres), |g| g.name());
            if ui::pill(taps, r, name, pal::CYAN, on) && !on {
                sound::play(Sfx::Move);
                self.genre = *genre;
            }
        }

        // Two lists: Single player (offline, on this device) and
        // Multiplayer (online), each under its heading; a game goes in by its
        // own `multiplayer()`, and the filter by its `genre()`.
        let (cx0, cw) = column(area.w);
        let hint = tr(if cx.touch { S::HintTouch } else { S::HintKeys });
        let heads = [
            (lay.solo.first().map(|e| e.1.y), S::SinglePlayer, S::SinglePlayerNote, Some(hint), 1),
            (lay.multi.first().map(|e| e.1.y), S::Multiplayer, S::MultiplayerNote, None, 2),
        ];
        for (top, name, note, hint, people) in heads {
            let Some(top) = top else { continue };
            let y = o.y + top;
            if y < area.y - 60.0 || y - 60.0 > area.bottom() {
                continue;
            }
            let x = o.x + cx0;
            for k in 0..people {
                let c = vec2(x + 11.0 + k as f32 * 10.0, y - 41.0);
                ui::draw_icon(Icon::Profile, c, 18.0, if people == 1 { pal::CYAN } else { pal::MAGENTA }, cx.clock);
            }
            let tx = x + 14.0 + people as f32 * 12.0;
            text(tr(name), tx, y - 34.0, 22.0, pal::WHITE);
            text(tr(note), x, y - 12.0, ui::size::LABEL, ink::SOFT);
            if let Some(hint) = hint {
                let hw = text_width(hint, ui::size::LABEL);
                if hw < cw - (tx - x) - text_width(tr(name), 22.0) - 16.0 {
                    text(hint, x + cw - hw, y - 34.0, ui::size::LABEL, ink::SOFT);
                }
            }
        }

        let mut hover = None;
        for (entry, rel) in lay.solo.iter().chain(&lay.multi) {
            let r = at(*rel);
            if r.bottom() < area.y || r.y > area.bottom() {
                continue;
            }
            let held = taps.held(r);
            let hot = taps.over(r) && !cx.touch;
            match *entry {
                Entry::Soon(k) => {
                    let game = &MULTIPLAYER[k];
                    self.card_game(cx, game, k, r, held, hot);
                    if let Some(v) = shown(r) {
                        harness::target(game.id, v, cx.ui.scale);
                    }
                    if taps.tapped(r) {
                        sound::play(Sfx::Back);
                        self.toast = Some((S::CardGameToast, 0.0));
                    }
                }
                Entry::Game(i) => {
                    if hot {
                        hover = Some(i);
                    }
                    self.game_card(cx, i, fi, r, held, hot, lit, area, preview_t(i));
                    if let Some(v) = shown(r) {
                        harness::target(cx.games[i].id(), v, cx.ui.scale);
                    }
                    if taps.tapped(r) {
                        chosen = Some(i);
                    }
                }
            }
        }
        if hover.is_some() && hover != self.hover && !cx.touch {
            sound::play(Sfx::Move);
        }
        self.hover = hover;
        chosen
    }

    /// A playable game's card: preview, title, best score, NEW or FEATURED,
    /// and its key on desktop.
    #[allow(clippy::too_many_arguments)]
    fn game_card(&self, cx: &Ctx, i: usize, fi: usize, r: Rect, held: bool, hot: bool, lit: f32, area: Rect, t: f32) {
        let game = &cx.games[i];
        let accent = game.accent();
        let lift = if held { -2.0 } else if hot { 3.0 } else { 0.0 };
        let r2 = Rect::new(r.x, r.y - lift, r.w, r.h);
        if hot {
            art::glow(r2.center(), r2.w * 0.7, alpha(accent, 0.18));
        }
        // The featured game's card keeps a lit rim, like the hero above.
        let rim = if hot || held { 1.0 } else if i == fi { 0.6 + 0.4 * lit } else { 0.0 };
        if i == fi && !hot {
            art::glow(r2.center(), r2.w * 0.62, alpha(accent, 0.1));
        }
        ui::card(r2, 14.0, accent, rim);
        let screen = Rect::new(r2.x + 6.0, r2.y + 6.0, r2.w - 12.0, r2.w * 0.56 - 6.0);
        draw_preview(game.as_ref(), cx.ui, screen, area, t);
        if held {
            art::rect(screen.x, screen.y, screen.w, screen.h, alpha(pal::INK, 0.25));
        }
        let plays = cx.ledger.plays(game.id());
        let best = cx.best[i].best();
        if i == fi {
            // The featured game again, on purpose: lit and tagged.
            ui::chip(screen.x + 8.0, screen.y + 8.0, tr(S::Featured), accent, ui::size::CAPTION);
        } else if plays == 0 && best == 0 {
            ui::chip(screen.x + 8.0, screen.y + 8.0, tr(S::New), pal::YELLOW, ui::size::CAPTION);
        }
        if !cx.touch && i < 5 {
            let key = vec2(screen.right() - 16.0, screen.y + 16.0);
            art::disc(key, 12.0, alpha(pal::INK, 0.75));
            art::ring(key, 12.0, 1.5, alpha(accent, 0.9));
            label(format_args!("{}", i + 1), |s| text_center(s, key.x, key.y + 5.0, 14.0, pal::WHITE));
        }
        let title_size = ui::fit(game.title(), 19.0, r2.w - 24.0);
        text(game.title(), r2.x + 12.0, screen.bottom() + 30.0, title_size, tint(accent, 0.25));
        // The genre, small, at the right of the title line.
        let g = game.genre().name();
        let gw = text_width(g, ui::size::CAPTION);
        if title_size >= 17.0 && 24.0 + text_width(game.title(), title_size) + 12.0 + gw < r2.w {
            text(g, r2.right() - 12.0 - gw, screen.bottom() + 29.0, ui::size::CAPTION, ink::SOFT);
        }
        art::sparkle(vec2(r2.x + 18.0, screen.bottom() + 52.0), 6.0, cx.clock + i as f32, ink::GOLD);
        label(format_args!("{} {best}", tr(S::Best)), |s| {
            let size = ui::fit(s, 15.0, r2.w - 44.0);
            text(s, r2.x + 30.0, screen.bottom() + 57.0, size, alpha(ink::GOLD, 0.9))
        });
    }

    /// A Multiplayer card: an online card game, not playable yet.
    fn card_game(&self, cx: &Ctx, game: &CardGame, k: usize, r: Rect, held: bool, hot: bool) {
        let felt = hex(game.felt);
        ui::card(r, 14.0, game.accent, if hot || held { 0.7 } else { 0.2 });
        let screen = Rect::new(r.x + 6.0, r.y + 6.0, r.w - 12.0, r.w * 0.56 - 6.0);
        art::rrect_v(screen, 8.0, mix(felt, pal::WHITE, 0.06), shade(felt, 0.6));
        art::ring(screen.center(), screen.h * 0.55, 1.5, alpha(pal::WHITE, 0.08));
        let t = if reduced_motion() { 0.0 } else { cx.clock + k as f32 * 1.3 };
        ui::card_fan(screen.center() + vec2(0.0, -screen.h * 0.12), screen.h * 0.5, t, game.cards);
        if held {
            art::rect(screen.x, screen.y, screen.w, screen.h, alpha(pal::INK, 0.25));
        }
        ui::chip(screen.x + 8.0, screen.y + 8.0, tr(S::ComingSoon), game.accent, ui::size::CAPTION);
        let title = game.title;
        let size = ui::fit(title, 19.0, r.w - 44.0);
        text(title, r.x + 12.0, screen.bottom() + 30.0, size, tint(game.accent, 0.3));
        ui::draw_icon(Icon::Lock, vec2(r.right() - 22.0, screen.bottom() + 24.0), 16.0, ink::SOFT, cx.clock);
        let sub = tr(S::CardGame);
        text(sub, r.x + 12.0, screen.bottom() + 56.0, ui::fit(sub, 14.0, r.w - 24.0), ink::SOFT);
    }

    // --- Ranking -----------------------------------------------------------

    fn ranking(&self, cx: &Ctx, area: Rect, o: Vec2) {
        let l = ranking_layout(area.w);
        let at = |r: Rect| Rect::new(o.x + r.x, o.y + r.y, r.w, r.h);
        let t = if reduced_motion() { 0.0 } else { cx.clock };
        let gold = ink::GOLD;

        // Header.
        let head = at(l.head);
        ui::card(head, 18.0, gold, 0.4);
        ui::draw_icon(Icon::Ranking, vec2(head.x + 36.0, head.y + 38.0), 34.0, gold, t);
        let room = head.w - 84.0;
        text(tr(S::RankTitle), head.x + 68.0, head.y + 38.0, ui::fit(tr(S::RankTitle), ui::size::HEAD, room), pal::WHITE);
        text(tr(S::RankLine), head.x + 68.0, head.y + 62.0, ui::fit(tr(S::RankLine), 15.0, room), ink::SOFT);
        let cw = ui::chip(head.x + 68.0, head.y + 76.0, tr(S::ComingSoon), gold, 12.0);
        let rw = text_width(tr(S::RankResets), 12.0);
        if cw + rw + 30.0 < room {
            text(tr(S::RankResets), head.x + 80.0 + cw, head.y + 89.0, 12.0, ink::SOFT);
        }

        // Podium with unknown players, the week's top three.
        let pod = at(l.podium);
        let colors = [hex(0xc0c8e0), gold, hex(0xd9884a)];
        let heights = [0.62, 0.85, 0.48];
        let col_w = pod.w / 3.0;
        for (i, (&color, &hk)) in colors.iter().zip(&heights).enumerate() {
            let x = pod.x + i as f32 * col_w + 8.0;
            let w = col_w - 16.0;
            let ph = (pod.h - 70.0) * hk;
            let top = pod.bottom() - ph;
            art::rrect_v(Rect::new(x, top, w, ph), 10.0, mix(ink::CARD, color, 0.35), ink::CARD_LOW);
            art::rect(x + 10.0, top + 2.0, w - 20.0, 2.0, alpha(color, 0.8));
            label(format_args!("{}", [2, 1, 3][i]), |s| text_center(s, x + w / 2.0, top + 38.0, 30.0, alpha(color, 0.9)));
            let head_c = vec2(x + w / 2.0, top - 30.0 + (t * 1.8 + i as f32).sin() * 2.0);
            art::glow(head_c, 34.0, alpha(color, 0.2));
            art::disc(head_c, 22.0, mix(ink::CARD, color, 0.5));
            art::ring(head_c, 22.0, 2.0, color);
            text_center("?", head_c.x, head_c.y + 8.0, 24.0, pal::WHITE);
            if i == 1 {
                Frame::at(head_c + vec2(0.0, -30.0)).star(0.0, 0.0, 9.0, 4.0, 5, -TAU / 4.0, gold);
            }
        }
        // Empty places, still (nothing is loading), then the player's own row.
        for (n, row) in l.rows.iter().enumerate() {
            let r = at(*row);
            let a = 0.4;
            art::rrect(r, 12.0, alpha(ink::CARD, 0.85 * a));
            label(format_args!("{}", n + 4), |s| text_center(s, r.x + 22.0, r.y + r.h / 2.0 + 6.0, 17.0, alpha(ink::SOFT, 0.6)));
            art::disc(vec2(r.x + 58.0, r.center().y), 14.0, alpha(ink::LINE, a + 0.2));
            art::rrect(Rect::new(r.x + 82.0, r.center().y - 6.0, (r.w * 0.35) * (0.6 + 0.4 * hash(n as u32 + 9)), 12.0), 6.0, alpha(ink::LINE, a + 0.2));
            art::rrect(Rect::new(r.right() - 76.0, r.center().y - 6.0, 60.0, 12.0), 6.0, alpha(ink::LINE, a + 0.2));
        }
        let me = at(l.me);
        ui::card(me, 14.0, pal::CYAN, 0.9);
        // No rank yet.
        text_center("–", me.x + 22.0, me.center().y + 6.0, 20.0, ink::SOFT);
        let tier = points::tier(cx.ledger.total().unwrap_or(0));
        ui::badge(vec2(me.x + 58.0, me.center().y), 16.0, tier.index, t);
        let week = Amount(cx.ledger.this_week());
        let (pw, _) = label(format_args!("{week} {}", tr(S::Pts)), |s| {
            let w = text_width(s, 19.0);
            text(s, me.right() - 16.0 - w, me.center().y + 2.0, 19.0, ink::GOLD);
            (w, 0)
        });
        let small = if cx.ledger.is_local() { tr(S::OnDevice) } else { "" };
        let sw = text_width(small, ui::size::CAPTION);
        text(small, me.right() - 16.0 - sw, me.center().y + 19.0, ui::size::CAPTION, ink::SOFT);
        let room = me.w - 100.0 - pw.max(sw) - 20.0;
        // "Name (You)": the name gives way, the "(You)" stays.
        let you = tr(S::You);
        let you_w = text_width(you, 17.0) + text_width(" ()", 17.0);
        let name = ui::ellipsize(self.display_name(), 17.0, (room - you_w).max(30.0));
        text(&name, me.x + 82.0, me.center().y - 1.0, 17.0, pal::WHITE);
        let nx = me.x + 82.0 + text_width(&name, 17.0) + text_width(" ", 17.0);
        text("(", nx, me.center().y - 1.0, 17.0, pal::WHITE);
        let yx = nx + text_width("(", 17.0);
        text(you, yx, me.center().y - 1.0, 17.0, pal::WHITE);
        text(")", yx + text_width(you, 17.0), me.center().y - 1.0, 17.0, pal::WHITE);
        text(tr(S::ThisWeek), me.x + 82.0, me.center().y + 17.0, 12.0, ink::SOFT);

        // Why the board is empty, and how to get on it.
        if cx.ledger.is_local() {
            note(at(l.note), &[tr(S::RankOpens), tr(S::RankEmpty), tr(S::LocalPoints), tr(S::LocalReset)], gold);
        } else {
            note(at(l.note), &[tr(S::RankEmpty)], gold);
        }
    }

    // --- Shop ------------------------------------------------------------

    fn shop(&self, cx: &Ctx, area: Rect, o: Vec2) {
        let l = shop_layout(area.w);
        let at = |r: Rect| Rect::new(o.x + r.x, o.y + r.y, r.w, r.h);
        let t = if reduced_motion() { 0.0 } else { cx.clock };
        let accent = pal::MAGENTA;

        let head = at(l.head);
        ui::card(head, 18.0, accent, 0.4);
        ui::draw_icon(Icon::Shop, vec2(head.x + 36.0, head.y + 38.0), 32.0, accent, t);
        let room = head.w - 84.0;
        text(tr(S::ShopTitle), head.x + 68.0, head.y + 38.0, ui::fit(tr(S::ShopTitle), ui::size::HEAD, room), pal::WHITE);
        text(tr(S::ShopLine), head.x + 68.0, head.y + 62.0, ui::fit(tr(S::ShopLine), 15.0, room), ink::SOFT);
        let cw = ui::chip(head.x + 68.0, head.y + 76.0, tr(S::ComingSoon), accent, 12.0);
        // Balance.
        let total = Amount(cx.ledger.total());
        label(format_args!("{} {total} {}", tr(S::YouHave), tr(S::Pts)), |s| {
            let x = head.x + 80.0 + cw;
            if x + 18.0 + text_width(s, 13.0) < head.right() - 10.0 {
                ui::coin(vec2(x + 7.0, head.y + 84.0), 7.0);
                text(s, x + 18.0, head.y + 89.0, 13.0, ink::GOLD);
            }
        });

        for (k, (heading, rect)) in [(S::Skins, l.heads[0]), (S::Badges, l.heads[1]), (S::Titles, l.heads[2])].into_iter().enumerate() {
            let r = at(rect);
            text(tr(heading), r.x, r.y + 20.0, 19.0, [pal::ORANGE, pal::CYAN, pal::YELLOW][k]);
        }
        for (i, tile) in l.tiles.iter().enumerate() {
            let r = at(*tile);
            let item = &SHOP[i];
            ui::card(r, 14.0, item.color, 0.15);
            let stage = Rect::new(r.x + 6.0, r.y + 6.0, r.w - 12.0, r.h - 62.0);
            art::rrect_v(stage, 10.0, mix(ink::CARD, item.color, 0.15), ink::CARD_LOW);
            draw_item(item.kind, stage, item.color, t + i as f32);
            ui::draw_icon(Icon::Lock, vec2(stage.right() - 14.0, stage.y + 14.0), 14.0, alpha(pal::WHITE, 0.7), t);
            let name = tr(item.name);
            text(name, r.x + 10.0, stage.bottom() + 22.0, ui::fit(name, 15.0, r.w - 20.0), pal::WHITE);
            ui::coin(vec2(r.x + 18.0, stage.bottom() + 41.0), 7.0);
            label(format_args!("{}", item.price), |s| text(s, r.x + 30.0, stage.bottom() + 46.0, 15.0, ink::GOLD));
        }
        if cx.ledger.is_local() {
            note(at(l.note), &[tr(S::LocalPoints), tr(S::LocalReset)], accent);
        }
    }

    // --- Profile -----------------------------------------------------------

    fn profile(&mut self, cx: &Ctx, taps: &Taps, area: Rect, o: Vec2) {
        let (p, w) = column(area.w);
        let x = o.x + p;
        let t = if reduced_motion() { 0.0 } else { cx.clock };
        let total = cx.ledger.total().unwrap_or(0);
        let tier = points::tier(total);
        let color = ui::tier_color(tier.index);

        // Header: badge, name and edit, rank and progress.
        let head = Rect::new(x, o.y + 16.0, w, 168.0);
        ui::card(head, 18.0, color, 0.5);
        ui::badge(vec2(head.x + 52.0, head.y + 60.0), 36.0, tier.index, t);
        let edit = Rect::new(head.right() - 14.0 - 96.0, head.y + 16.0, 96.0, 44.0);
        let room = edit.x - head.x - 112.0;
        let name = ui::ellipsize(self.display_name(), 26.0, room);
        text(&name, head.x + 102.0, head.y + 48.0, 26.0, pal::WHITE);
        text(i18n::tier_name(tier.index), head.x + 102.0, head.y + 74.0, 17.0, color);
        if edit.bottom() <= area.bottom() && edit.y >= area.y {
            harness::target("nickname", edit, cx.ui.scale);
        }
        let held = taps.held(edit);
        if ui::button(taps, edit, tr(S::Edit), pal::CYAN, Look::Ghost) {
            sound::play(Sfx::Select);
            crate::device::edit_nickname();
        }
        ui::draw_icon(Icon::Pencil, vec2(edit.x + 16.0, edit.center().y + if held { 2.0 } else { 0.0 }), 12.0, pal::CYAN, t);
        let bar = Rect::new(head.x + 20.0, head.bottom() - 34.0, head.w - 40.0, 10.0);
        let progress = tier.progress(total);
        let (caption, value) = match tier.next {
            Some(next) => (tr(S::NextRank), Some((total, next))),
            None => (tr(S::TopRank), None),
        };
        text(caption, bar.x, bar.y - 10.0, 13.0, ink::SOFT);
        if let Some((have, need)) = value {
            label(format_args!("{have} / {need}"), |s| {
                text(s, bar.right() - text_width(s, 13.0), bar.y - 10.0, 13.0, ink::SOFT)
            });
        }
        art::rrect(bar, 5.0, ink::LINE);
        if progress > 0.0 {
            art::rrect(Rect::new(bar.x, bar.y, (bar.w * progress).max(10.0), bar.h), 5.0, color);
        }

        // Stats.
        let stats = [
            (tr(S::Points), Amount(cx.ledger.total()), ink::GOLD),
            (tr(S::ThisWeek), Amount(cx.ledger.this_week()), pal::CYAN),
            (tr(S::Runs), Amount(cx.ledger.runs()), pal::MAGENTA),
        ];
        let sw = (w - GAP * 2.0) / 3.0;
        for (i, (name, value, c)) in stats.into_iter().enumerate() {
            let r = Rect::new(x + i as f32 * (sw + GAP), head.bottom() + 12.0, sw, 78.0);
            ui::card(r, 14.0, c, 0.1);
            label(format_args!("{value}"), |s| text_center(s, r.center().x, r.y + 38.0, ui::fit(s, 26.0, sw - 16.0), c));
            text_center(name, r.center().x, r.y + 62.0, ui::fit(name, 13.0, sw - 12.0), ink::SOFT);
        }
        let note_r = Rect::new(x, head.bottom() + 102.0, w, 62.0);
        if cx.ledger.is_local() {
            note(note_r, &[tr(S::LocalPoints), tr(S::LocalReset)], color);
        }

        // Best per game.
        let mut y = note_r.bottom() + 36.0;
        text(tr(S::BestScores), x, y, 20.0, pal::WHITE);
        y += 12.0;
        for (i, game) in cx.games.iter().enumerate() {
            let r = Rect::new(x, y, w, 56.0);
            art::rrect(r, 12.0, alpha(ink::CARD, 0.9));
            art::rrect(Rect::new(r.x, r.y, 5.0, r.h), 2.5, game.accent());
            let best = cx.best[i].best();
            let plays = cx.ledger.plays(game.id());
            let bw = label(format_args!("{best}"), |s| {
                let bw = text_width(s, 21.0);
                text(s, r.right() - 16.0 - bw, r.y + 36.0, 21.0, ink::GOLD);
                bw
            });
            let room = r.w - bw - 50.0;
            text(game.title(), r.x + 18.0, r.y + 26.0, ui::fit(game.title(), 17.0, room), tint(game.accent(), 0.3));
            label(format_args!("{plays} {}", tr(S::Plays)), |s| text(s, r.x + 18.0, r.y + 45.0, 12.0, ink::SOFT));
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
        self.sheet_scroll.update(&t, region, 5.0 * row_h, cx.dt, reduced);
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
        let glow_on = post::active();
        let mut y = region.y + 4.0 - off;
        let rows: [(Icon, S, &str, bool, bool); 4] = [
            (Icon::Speaker, S::Sound, "sound", sound_on, true),
            (Icon::Music, S::Music, "music", music_on, sound_on),
            (Icon::Sun, S::Glow, "glow", glow_on, true),
            (Icon::Motion, S::Motion, "motion", reduced, true),
        ];
        for (icon, name, target, on, enabled) in rows {
            let r = Rect::new(left, y, right - left, row_h - 6.0);
            if t.held(r) && enabled {
                art::rrect(r, 12.0, alpha(pal::WHITE, 0.06));
            }
            ui::draw_icon(icon, vec2(r.x + 18.0, r.center().y), 20.0, if enabled { pal::CYAN } else { pal::DIM }, cx.clock);
            let label_s = tr(name);
            let room = r.w - 44.0 - 70.0;
            let c = if enabled { pal::WHITE } else { pal::DIM };
            if !enabled && name == S::Music {
                text(label_s, r.x + 44.0, r.center().y - 2.0, ui::fit(label_s, 18.0, room), c);
                let why = tr(S::MusicNeedsSound);
                text(why, r.x + 44.0, r.center().y + 15.0, ui::fit(why, 12.0, room), pal::DIM);
            } else {
                text(label_s, r.x + 44.0, r.center().y + 6.0, ui::fit(label_s, 18.0, room), c);
            }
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
                    "glow" => {
                        post::toggle();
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
        let seg_w = ((r.w - 44.0) * 0.62).min(250.0);
        let label_room = r.w - 44.0 - seg_w - 10.0;
        text(tr(S::Language), r.x + 44.0, r.center().y + 6.0, ui::fit(tr(S::Language), 18.0, label_room), pal::WHITE);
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
            let size = ui::fit(s, 15.0, half.w - 14.0);
            text_center(s, half.center().x, half.center().y + 5.0, size, if on { pal::INK } else { ink::SOFT });
            if visible(half) {
                harness::target(target, half, cx.ui.scale);
            }
            if t.tapped(half) && !on {
                i18n::set_lang(lang);
                sound::play(Sfx::Select);
            }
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
/// and the region under the title where the rows scroll. Five rows of 60,
/// closer together on a short window, within the safe area; on a window too
/// short even for rows of 50 (a phone on its side under the browser's bar)
/// the rows scroll inside the region.
fn sheet_geometry(w: f32, h: f32, inset: Insets, rail: bool) -> (Rect, bool, f32, Rect) {
    let (top_room, bottom_room) = (inset.top + 8.0, inset.bottom + 8.0);
    let room = h - top_room - bottom_room;
    let row_h: f32 = ((room - 86.0) / 5.0).clamp(50.0, 60.0);
    let sheet_h: f32 = (70.0 + 5.0 * row_h + 16.0).min(room);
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

pub struct ShopLayout {
    pub head: Rect,
    pub heads: [Rect; 3],
    pub tiles: Vec<Rect>,
    pub note: Rect,
    pub height: f32,
}

#[derive(Clone, Copy)]
enum ItemKind {
    Glider,
    Tank,
    Orbit,
    Crown,
    Plate,
}

struct Item {
    kind: ItemKind,
    name: S,
    price: u32,
    color: Color,
}

const SHOP: [Item; 7] = [
    Item { kind: ItemKind::Glider, name: S::ItemEmber, price: 300, color: pal::ORANGE },
    Item { kind: ItemKind::Glider, name: S::ItemFrost, price: 300, color: pal::CYAN },
    Item { kind: ItemKind::Tank, name: S::ItemJade, price: 450, color: pal::GREEN },
    Item { kind: ItemKind::Orbit, name: S::ItemOrbit, price: 600, color: pal::PURPLE },
    Item { kind: ItemKind::Crown, name: S::ItemCrown, price: 1200, color: ink::GOLD },
    Item { kind: ItemKind::Plate, name: S::ItemOwl, price: 200, color: pal::MAGENTA },
    Item { kind: ItemKind::Plate, name: S::ItemChef, price: 250, color: pal::YELLOW },
];

/// Items per shop group, in `SHOP` order.
const GROUPS: [usize; 3] = [3, 2, 2];

pub fn shop_layout(width: f32) -> ShopLayout {
    let (x, w) = column(width);
    let head = Rect::new(x, 16.0, w, 104.0);
    let cols = if w >= 560.0 { 4 } else { 3 };
    let tile_w = (w - GAP * (cols as f32 - 1.0)) / cols as f32;
    let tile_h = tile_w * 0.62 + 62.0;
    let mut y = head.bottom() + 20.0;
    let mut heads = [Rect::new(0.0, 0.0, 0.0, 0.0); 3];
    let mut tiles = Vec::new();
    for (g, &n) in GROUPS.iter().enumerate() {
        heads[g] = Rect::new(x, y, w, 28.0);
        y += 34.0;
        for i in 0..n {
            tiles.push(Rect::new(x + (i % cols) as f32 * (tile_w + GAP), y + (i / cols) as f32 * (tile_h + GAP), tile_w, tile_h));
        }
        y += n.div_ceil(cols) as f32 * (tile_h + GAP) + 8.0;
    }
    let note = Rect::new(x, y + 4.0, w, 62.0);
    ShopLayout { head, heads, tiles, note, height: note.bottom() + 24.0 }
}

fn profile_height(width: f32, games: usize) -> f32 {
    let _ = width;
    16.0 + 168.0 + 102.0 + 62.0 + 48.0 + games as f32 * 64.0 + 24.0
}

// ---------------------------------------------------------------------------
// Drawing helpers
// ---------------------------------------------------------------------------

/// A game's live preview in `screen`, clipped to it and to `area`.
pub fn draw_preview(game: &dyn ArcadeGame, ui: &View, screen: Rect, area: Rect, t: f32) {
    let Some(visible) = screen.intersect(area) else { return };
    art::rrect(Rect::new(screen.x - 2.0, screen.y - 2.0, screen.w + 4.0, screen.h + 4.0), 9.0, pal::INK);
    let units = game.preview_height();
    let view = View {
        scale: ui.scale * screen.h / units,
        offset: ui.offset + vec2(screen.x, screen.y) * ui.scale,
    };
    clip(Some(visible));
    view.apply();
    game.preview(t, units * screen.w / screen.h);
    ui.apply();
    art::WORLD.quad_grad(
        (screen.x, screen.y),
        (screen.x + screen.w * 0.5, screen.y),
        (screen.x + screen.w * 0.28, screen.bottom()),
        (screen.x, screen.bottom()),
        [alpha(pal::WHITE, 0.08), alpha(pal::WHITE, 0.02), alpha(pal::WHITE, 0.0), alpha(pal::WHITE, 0.04)],
    );
    art::vgrad(screen.x, screen.bottom() - 24.0, screen.w, 24.0, alpha(pal::INK, 0.0), alpha(pal::INK, 0.5));
    clip(Some(area));
}

/// A small card of explanatory lines.
fn note(r: Rect, lines: &[&str], accent: Color) {
    art::rrect(r, 14.0, alpha(accent, 0.3));
    art::rrect(Rect::new(r.x + 1.5, r.y + 1.5, r.w - 3.0, r.h - 3.0), 12.5, alpha(ink::CARD_LOW, 0.95));
    art::disc(vec2(r.x + 22.0, r.y + 24.0), 10.0, alpha(accent, 0.85));
    text_center("i", r.x + 22.0, r.y + 29.0, 15.0, pal::INK);
    for (i, line) in lines.iter().enumerate() {
        let size = ui::fit(line, 14.0, r.w - 56.0);
        text(line, r.x + 42.0, r.y + 29.0 + i as f32 * 20.0, size, if i == 0 { pal::WHITE } else { ink::SOFT });
    }
}

/// A shop item's picture.
fn draw_item(kind: ItemKind, stage: Rect, color: Color, t: f32) {
    let c = stage.center();
    let s = stage.h.min(stage.w) * 0.36;
    art::glow(c, s * 2.0, alpha(color, 0.22));
    match kind {
        ItemKind::Glider => {
            let bob = (t * 2.2).sin() * 2.0;
            let f = Frame::new(c + vec2(0.0, bob), 0.0, s);
            f.tri((0.0, -1.0), (0.9, 0.7), (-0.9, 0.7), pal::INK);
            f.tri((0.0, -0.86), (0.75, 0.6), (-0.75, 0.6), color);
            f.tri((0.0, -0.5), (0.3, 0.45), (-0.3, 0.45), tint(color, 0.5));
            f.ellipse(0.0, -0.1, 0.14, 0.24, hex(0x1a1440));
            f.glow(0.0, 0.85, 0.35, alpha(tint(color, 0.4), 0.8));
        }
        ItemKind::Tank => {
            let f = Frame::new(c + vec2(0.0, s * 0.15), 0.0, s);
            f.rrect(-0.95, -0.55, 1.9, 1.1, 0.2, pal::INK);
            f.rrect(-0.85, -0.45, 1.7, 0.9, 0.15, color);
            for i in 0..5 {
                let x = -0.75 + i as f32 * 0.375 + ((t * 0.8).fract() * 0.375);
                if x < 0.85 {
                    f.rect(x, -0.45, 0.06, 0.9, shade(color, 0.6));
                }
            }
            f.disc(0.0, 0.0, 0.42, tint(color, 0.3));
            f.rect(-0.08, -1.15, 0.16, 0.8, tint(color, 0.3));
        }
        ItemKind::Orbit => {
            let f = Frame::new(c, 0.0, s);
            f.ring(0.0, 0.0, 0.9, 0.08, alpha(color, 0.8));
            f.disc(0.0, 0.0, 0.45, color);
            f.disc(-0.12, -0.12, 0.15, tint(color, 0.6));
            let a = t * 1.6;
            f.disc(a.cos() * 0.9, a.sin() * 0.9, 0.16, pal::WHITE);
        }
        ItemKind::Crown => {
            let f = Frame::new(c + vec2(0.0, s * 0.1), 0.0, s);
            f.poly(&[(-0.9, 0.5), (-0.9, -0.4), (-0.45, 0.05), (0.0, -0.7), (0.45, 0.05), (0.9, -0.4), (0.9, 0.5)], color);
            f.rect(-0.9, 0.35, 1.8, 0.25, shade(color, 0.7));
            for x in [-0.5f32, 0.0, 0.5] {
                f.disc(x, 0.47, 0.08, pal::MAGENTA);
            }
            art::sparkle(c + vec2(s * 0.6, -s * 0.6), s * 0.25, t * 2.0, pal::WHITE);
        }
        ItemKind::Plate => {
            let r = Rect::new(stage.x + 12.0, c.y - 14.0, stage.w - 24.0, 28.0);
            art::rrect(r, 14.0, color);
            art::rrect(Rect::new(r.x + 2.0, r.y + 2.0, r.w - 4.0, r.h - 4.0), 12.0, mix(pal::INK, color, 0.3));
            for i in 0..3 {
                let x = r.x + 16.0 + i as f32 * 10.0;
                art::disc(vec2(x, c.y), 3.0, alpha(color, 0.5 + 0.5 * ((t * 3.0 + i as f32).sin() * 0.5 + 0.5)));
            }
            art::rect(r.x + 50.0, c.y - 3.0, (r.w - 66.0).max(4.0), 6.0, alpha(color, 0.6));
        }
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
            let (f, _) = featured(content.w, content.h);
            assert!(f.x >= 0.0 && f.right() <= content.w + 0.01);
            let cards = grid(6, content.w, f.bottom() + 56.0);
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
    fn every_section_uses_one_content_width() {
        for width in [358.0, 680.0, 1012.0, 1400.0] {
            let (x, w) = column(width);
            let (f, _) = featured(width, 700.0);
            let rank = ranking_layout(width);
            let shop = shop_layout(width);
            for r in [f, rank.head, rank.note, shop.head] {
                assert!((r.x - x).abs() < 0.01 && (r.w - w).abs() < 0.01, "{width}: {r:?}");
            }
            assert!(w <= CONTENT_MAX);
        }
    }

    #[test]
    fn on_a_phone_on_its_side_the_first_row_of_cards_shows() {
        for (sw, sh) in [(844.0, 390.0), (667.0, 375.0), (740.0, 300.0)] {
            let (w, h) = view_size(sw, sh);
            let content = shell(w, h, Insets::default()).content;
            let lay = games_layout(&crate::games::all(), None, content.w, content.h);
            let (f, first) = (lay.featured, lay.solo[0].1);
            assert!(f.h <= content.h * 0.55, "{sw}x{sh}: featured {} of {}", f.h, content.h);
            // The genre chips are in the first screen, and the first row of
            // cards starts in it unless the window is very short.
            assert!(lay.chips.iter().all(|c| c.1.bottom() < content.h), "{sw}x{sh}: chips below the fold");
            if content.h >= 300.0 {
                assert!(first.y + 24.0 < content.h, "{sw}x{sh}: the first card starts at {} of {}", first.y, content.h);
            }
        }
    }

    #[test]
    fn games_sort_themselves_into_lists_by_their_own_genre_and_mode() {
        let games = crate::games::all();
        let (solo, multi, genres) = sort_entries(&games, None);
        assert_eq!(solo.len(), games.len(), "every game today is single player");
        assert_eq!(multi.len(), MULTIPLAYER.len());
        assert_eq!(genres, Genre::ALL.to_vec(), "every genre has a game");
        // A filter keeps only that genre, in both lists.
        let (solo, multi, _) = sort_entries(&games, Some(Genre::Puzzle));
        assert!(multi.is_empty() && !solo.is_empty());
        assert!(solo.iter().all(|e| matches!(e, Entry::Game(i) if games[*i].genre() == Genre::Puzzle)));
        let (solo, multi, _) = sort_entries(&games, Some(Genre::Card));
        assert!(solo.is_empty() && multi.len() == MULTIPLAYER.len());
    }

    #[test]
    fn chips_then_single_player_then_multiplayer_without_overlap() {
        let games = crate::games::all();
        for (sw, sh) in SHAPES {
            let (w, h) = view_size(sw, sh);
            let content = shell(w, h, Insets::default()).content;
            for genre in std::iter::once(None).chain(Genre::ALL.map(Some)) {
                let lay = games_layout(&games, genre, content.w, content.h);
                let chips: Vec<Rect> = lay.chips.iter().map(|c| c.1).collect();
                for (i, c) in chips.iter().enumerate() {
                    assert!(c.h >= ui::MIN_TARGET && c.w >= ui::MIN_TARGET && c.x >= 0.0 && c.right() <= content.w + 0.01, "{sw}x{sh}: chip {c:?}");
                    assert!(c.y >= lay.featured.bottom());
                    for d in chips.iter().skip(i + 1) {
                        assert!(c.intersect(*d).is_none(), "{sw}x{sh}: chips overlap");
                    }
                }
                let chips_bottom = chips.iter().map(|c| c.bottom()).fold(0.0, f32::max);
                let solo_bottom = lay.solo.iter().map(|e| e.1.bottom()).fold(chips_bottom, f32::max);
                // Room for each heading (title and note) above its grid.
                if let Some((_, r)) = lay.solo.first() {
                    assert!(r.y >= chips_bottom + 56.0, "{sw}x{sh}");
                }
                if let Some((_, r)) = lay.multi.first() {
                    assert!(r.y >= solo_bottom + 56.0, "{sw}x{sh}: multiplayer runs into single player");
                }
                for (_, r) in lay.solo.iter().chain(&lay.multi) {
                    assert!(r.x >= 0.0 && r.right() <= content.w + 0.01, "{sw}x{sh}");
                }
            }
        }
        assert!(MULTIPLAYER.iter().all(|g| g.title.chars().all(crate::common::drawable)));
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
                if h >= 420.0 {
                    assert!(region.h + 0.01 >= 5.0 * row_h, "{sw}x{sh}: a tall window should not scroll");
                }
            }
        }
    }

    #[test]
    fn shop_and_ranking_fit_the_width() {
        for (sw, sh) in SHAPES {
            let (w, h) = view_size(sw, sh);
            let width = shell(w, h, Insets::default()).content.w;
            let shop = shop_layout(width);
            assert_eq!(shop.tiles.len(), SHOP.len());
            for (i, t) in shop.tiles.iter().enumerate() {
                assert!(t.x >= 0.0 && t.right() <= width + 0.01, "{sw}x{sh}: tile {i}");
                for u in shop.tiles.iter().skip(i + 1) {
                    assert!(t.intersect(*u).is_none(), "{sw}x{sh}: tiles overlap");
                }
            }
            let rank = ranking_layout(width);
            for r in [rank.head, rank.podium, rank.me, rank.note] {
                assert!(r.x >= 0.0 && r.right() <= width + 0.01, "{sw}x{sh}");
            }
        }
    }
}
