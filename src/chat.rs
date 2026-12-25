use crate::art;
use crate::common::{alpha, clampf, clean_nickname, pal, text_ready, text_scaled, text_width, EXTRA_CHARS};
use crate::emoji;
use crate::games::Input;
use crate::i18n::{tr, S};
use crate::sound::{self, Sfx};
use crate::fun::{self, Fun};
use crate::kit;
use crate::theme::ty;
pub use crate::fun::Spot;
use macroquad::prelude::*;
use proto::{ClientMsg, Fields};
use std::cell::{Cell, RefCell};
use std::collections::VecDeque;

pub use proto::CHAT_MAX_CHARS as MAX_CHARS;
const GAP: f32 = 3.0;
const CHAT_PER_MINUTE: usize = 15;
const KEEP: usize = 40;
const BUBBLE: f32 = 4.5;
const PANEL_ROWS: usize = 8;

const TEAL: Color = Color::new(0.18, 0.89, 0.78, 1.0);
const DEEP: Color = Color::new(0.04, 0.07, 0.15, 0.97);
const SEAT_COLORS: [Color; 6] = [
    Color::new(0.18, 0.89, 0.78, 1.0),
    Color::new(1.0, 0.77, 0.46, 1.0),
    Color::new(0.64, 0.56, 1.0, 1.0),
    Color::new(1.0, 0.45, 0.62, 1.0),
    Color::new(0.55, 0.95, 0.42, 1.0),
    Color::new(0.45, 0.75, 1.0, 1.0),
];

/// Chat in this room: none (a public table), on, or turned off by the host.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub enum Mode {
    #[default]
    None,
    On,
    Off,
}

/// One message as shown.
#[derive(Clone, Debug, PartialEq)]
pub struct Line {
    pub seat: i8,
    pub name: String,
    pub text: String,
    /// Local time, "HH:MM".
    pub stamp: String,
    rows: RefCell<Option<(f32, f32, Vec<String>)>>,
}

impl Line {
    fn rows(&self, w: f32, size: f32) -> Vec<String> {
        let ready = text_ready(&without_emoji(&self.text), rest_of(size));
        self.rows_by(w, size, ready, |s| wrap(s, w, size))
    }

    fn rows_by(&self, w: f32, size: f32, ready: bool, cut: impl Fn(&str) -> Vec<String>) -> Vec<String> {
        let mut cache = self.rows.borrow_mut();
        if let Some((cw, cs, rows)) = &*cache {
            if *cw == w && *cs == size {
                return rows.clone();
            }
        }
        let mut rows = cut(&self.text);
        if rows.len() > PANEL_ROWS {
            clip(&mut rows, PANEL_ROWS, &cut);
        }
        *cache = ready.then(|| (w, size, rows.clone()));
        rows
    }
}

/// What the game tells the chat about the table, every frame (field units).
pub struct Ctx {
    pub size: Vec2,
    pub portrait: bool,
    /// The table's middle across: a muted seat's mark goes on its far side
    /// (`f32::MAX` keeps every mark on the left, clear of Poker's dealer mark
    /// and face-down cards).
    pub mid: f32,
    /// Where a mark may go across, (left, right): the felt at a card table,
    /// inside a notch's insets.
    pub safe_x: (f32, f32),
    /// Where the field starts under the window's app bar (0 on a fixed field).
    pub top: f32,
    /// The chat button (private rooms).
    pub button: Rect,
    /// The stickers button (every table).
    pub fun_button: Rect,
    /// Seats by the server's number: where a bubble goes, and the area a
    /// tap opens the mute pop-up from.
    pub seats: Vec<Spot>,
    /// Areas whose taps stay the game's (the host's seat controls); the
    /// effects keep clear of them too.
    pub keep: Vec<Rect>,
    /// What bubbles, stickers, reactions and throws keep clear of besides
    /// the plates: the game's text and buttons under them.
    pub busy: Vec<Rect>,
}

/// Where the panel's pieces are.
pub struct Lay {
    pub panel: Rect,
    pub close: Rect,
    pub toggle: Rect,
    pub field: Rect,
    pub send: Rect,
    pub list: Rect,
}

/// The seat sheet: the things to throw, and mute.
pub struct MenuLay {
    pub panel: Rect,
    pub items: [Rect; fun::THROWABLES],
    pub mute: Rect,
}

pub fn menu_lay(cx: &Ctx) -> MenuLay {
    let size = cx.size;
    if cx.portrait {
        let panel = Rect::new(16.0, (size.y * 0.28).min(size.y - 308.0).max(cx.top + 8.0), size.x - 32.0, 300.0);
        let w = (panel.w - 24.0 - 3.0 * 8.0) / 4.0;
        let items = std::array::from_fn(|i| Rect::new(panel.x + 12.0 + (i % 4) as f32 * (w + 8.0), panel.y + 56.0 + (i / 4) as f32 * 84.0, w, 76.0));
        MenuLay { panel, items, mute: Rect::new(panel.x + 12.0, panel.bottom() - 66.0, panel.w - 24.0, 54.0) }
    } else {
        let w = 640.0f32.min(size.x - 24.0);
        let panel = Rect::new((size.x - w) / 2.0, 110.0f32.min(size.y - 258.0).max(cx.top + 8.0), w, 250.0);
        let cw = (w - 24.0 - 6.0 * 8.0) / 7.0;
        let items = std::array::from_fn(|i| Rect::new(panel.x + 12.0 + i as f32 * (cw + 8.0), panel.y + 62.0, cw, 92.0));
        MenuLay { panel, items, mute: Rect::new(panel.center().x - 140.0, panel.bottom() - 74.0, 280.0, 62.0) }
    }
}

/// The sticker sheet, a bottom sheet over the field: the reactions, then
/// ten faces, then four phrases.
pub struct SheetLay {
    pub panel: Rect,
    pub close: Rect,
    pub toggle: Rect,
    /// The preset reactions, first row(s).
    pub reacts: [Rect; crate::tables::REACTIONS],
    pub cells: [Rect; fun::STICKERS],
}

const SHEET_PAD: f32 = 16.0;
const SHEET_GAP: f32 = 8.0;
const SHEET_MAX_W: f32 = 908.0;
const TILE_TALL: f32 = 66.0;
const TILE_WIDE: f32 = 72.0;
const TOGGLE_SPAN: f32 = 3.25;

pub fn sheet_lay(cx: &Ctx) -> SheetLay {
    let (size, portrait) = (cx.size, cx.portrait);
    let (w, tile, cols) = if portrait { (size.x, TILE_TALL, [4, 2, 5, 2]) } else { ((size.x - 2.0 * SHEET_PAD).min(SHEET_MAX_W), TILE_WIDE, [4, 4, 10, 4]) };
    let x = (size.x - w) / 2.0;
    let faces = fun::REACT_FACES.len();
    let groups = [faces, crate::tables::REACTIONS - faces, fun::STICKERS - fun::PHRASES.len(), fun::PHRASES.len()];
    let rows = 1 + groups.iter().zip(&cols).map(|(&n, &c)| n.div_ceil(c)).sum::<usize>();
    let fit = |pad: f32, gap: f32| (size.y - cx.top - 2.0 * pad - (rows - 1) as f32 * gap) / rows as f32;
    let (pad, gap) = if fit(SHEET_PAD, SHEET_GAP) >= 44.0 { (SHEET_PAD, SHEET_GAP) } else { (8.0, 4.0) };
    let h = tile.min(fit(pad, gap)).max(44.0);
    let (mut tiles, mut y) = (Vec::new(), pad + h + gap);
    for (&n, &c) in groups.iter().zip(&cols) {
        let tw = (w - 2.0 * pad - (c - 1) as f32 * gap) / c as f32;
        tiles.extend((0..n).map(|i| Rect::new(x + pad + (i % c) as f32 * (tw + gap), y + (i / c) as f32 * (h + gap), tw, h)));
        y = tiles.last().map_or(y, |t: &Rect| t.bottom() + gap);
    }
    let ph = y - gap + pad;
    let b = cx.button.combine_with(cx.fun_button);
    let top = if size.y - ph < b.bottom() && b.y - 8.0 - ph >= cx.top { b.y - 8.0 - ph } else { size.y - ph };
    let close = Rect::new(x + w - pad - h, top + pad, h, h);
    let at = |i: usize| tiles[i].offset(vec2(0.0, top));
    SheetLay {
        panel: Rect::new(x, top, w, ph),
        close,
        toggle: Rect::new(close.x - gap - TOGGLE_SPAN * h, close.y, TOGGLE_SPAN * h, h),
        reacts: std::array::from_fn(at),
        cells: std::array::from_fn(|i| at(crate::tables::REACTIONS + i)),
    }
}

pub fn lay(cx: &Ctx) -> Lay {
    let size = cx.size;
    if cx.portrait {
        let y = (cx.top + 12.0).max(70.0);
        let panel = Rect::new(10.0, y, size.x - 20.0, (size.y - y - 100.0).min(600.0));
        let b = 52.0;
        let close = Rect::new(panel.right() - 12.0 - b, panel.y + 10.0, b, b);
        let toggle = Rect::new(close.x - 10.0 - 140.0, panel.y + 10.0, 140.0, b);
        let send = Rect::new(panel.right() - 12.0 - 96.0, close.bottom() + 10.0, 96.0, b);
        let field = Rect::new(panel.x + 12.0, send.y, send.x - 10.0 - panel.x - 12.0, b);
        let list = Rect::new(panel.x + 14.0, send.bottom() + 34.0, panel.w - 28.0, panel.bottom() - 14.0 - send.bottom() - 34.0);
        Lay { panel, close, toggle, field, send, list }
    } else {
        let w = 480.0f32.min(size.x - 24.0);
        let panel = Rect::new(size.x - 12.0 - w, cx.top + 12.0, w, size.y - 24.0 - cx.top);
        let b = 60.0;
        let close = Rect::new(panel.right() - 12.0 - b, panel.y + 10.0, b, b);
        let toggle = Rect::new(close.x - 10.0 - 150.0, panel.y + 10.0, 150.0, b);
        let send = Rect::new(panel.right() - 12.0 - 110.0, close.bottom() + 8.0, 110.0, b);
        let field = Rect::new(panel.x + 12.0, send.y, send.x - 10.0 - panel.x - 12.0, b);
        let list = Rect::new(panel.x + 16.0, send.bottom() + 34.0, panel.w - 32.0, panel.bottom() - 14.0 - send.bottom() - 34.0);
        Lay { panel, close, toggle, field, send, list }
    }
}

#[derive(Default)]
pub struct Chat {
    pub mode: Mode,
    pub open: bool,
    pub lines: VecDeque<Line>,
    /// Bubbles at seats: seat, text, age.
    pub bubbles: Vec<(u8, String, f32)>,
    /// Muted players, as "seat:name".
    pub muted: Vec<String>,
    pub unread: u32,
    host: bool,
    you: Option<u8>,
    seats: Vec<(u8, String)>,
    /// The seat whose sheet (throw at, mute) is open.
    pub menu: Option<u8>,
    /// Stickers and throwables (src/fun.rs).
    pub fun: Fun,
    press: kit::Press,
    clock: f32,
    chat_times: Vec<f32>,
    fun_times: Vec<f32>,
    last_sent: Option<String>,
    cooldown: f32,
    queued: Option<String>,
    note: Option<(S, f32)>,
    table: Option<String>,
}

/// Where a note of `w` by `h` goes while the panel is shut: by the fun
/// button, above it when there is room, else below it, inside the field.
pub fn note_rect(cx: &Ctx, w: f32, h: f32) -> Rect {
    let b = cx.fun_button;
    let y = if b.y >= h + 12.0 { b.y - h - 4.0 } else { b.bottom() + 4.0 };
    Rect::new(clampf(b.center().x - w / 2.0, 8.0, (cx.size.x - w - 8.0).max(8.0)), y, w, h)
}

fn drawable(s: &str) -> String {
    s.chars()
        .map(|c| if c.is_whitespace() { ' ' } else { c })
        .filter(|&c| (' '..='~').contains(&c) || EXTRA_CHARS.contains(c) || proto::CHAT_EMOJI.contains(c))
        .take(MAX_CHARS)
        .collect()
}

fn stamp(at_ms: f64) -> String {
    let offset = crate::device::local_now() - macroquad::miniquad::date::now();
    let secs = (at_ms / 1000.0 + offset).max(0.0) as u64;
    format!("{:02}:{:02}", secs / 3600 % 24, secs / 60 % 60)
}

impl Chat {
    fn key(seat: i8, name: &str) -> String {
        format!("{seat}:{name}")
    }

    pub fn is_muted(&self, seat: i8, name: &str) -> bool {
        self.muted.contains(&Self::key(seat, name))
    }

    fn line_of(f: &Fields, prefix: &str) -> Option<Line> {
        let seat = f.int(&format!("{prefix}seat"))?.clamp(-1, 5) as i8;
        Some(Line {
            seat,
            name: clean_nickname(f.str(&format!("{prefix}name")).unwrap_or("")),
            text: drawable(f.str(&format!("{prefix}text"))?),
            stamp: stamp(f.num(&format!("{prefix}at")).unwrap_or(0.0)),
            rows: RefCell::new(None),
        })
    }

    fn push(&mut self, line: Line, fresh: bool) {
        if line.text.trim().is_empty() {
            return;
        }
        let mine = self.you.is_some_and(|y| y as i8 == line.seat);
        if fresh && !self.is_muted(line.seat, &line.name) {
            if line.seat >= 0 {
                let seat = line.seat as u8;
                self.bubbles.retain(|b| b.0 != seat);
                self.bubbles.push((seat, line.text.clone(), 0.0));
            }
            if !self.open && !mine {
                self.unread += 1;
                sound::play(Sfx::Move);
            }
        }
        self.lines.push_back(line);
        while self.lines.len() > KEEP {
            self.lines.pop_front();
        }
    }

    /// Reads a message from the table. `true` when it was the chat's (the
    /// game skips it); a state is read for the chat's part and left to the game.
    pub fn receive(&mut self, text: &str) -> bool {
        let f = Fields::parse(text);
        if f.str("t") == Some("refused") && f.str("reason") == Some("too_fast") {
            self.note = Some((S::ChatSlow, 0.0));
        }
        match f.str("t") {
            Some("state") => {
                self.mode = match f.str("chat") {
                    Some("on") => Mode::On,
                    Some("off") => Mode::Off,
                    _ => Mode::None,
                };
                if self.mode != Mode::On {
                    self.bubbles.clear();
                }
                if self.mode == Mode::None {
                    self.open = false;
                    self.lines.clear();
                }
                let (host, table) = (f.flag("host"), f.str("table").map(str::to_string));
                if host && !self.host && table.is_some() && table == self.table {
                    self.note = Some((S::ChatHostNow, 0.0));
                }
                (self.host, self.table) = (host, table);
                self.fun.on = f.str("fun") == Some("on");
                self.you = f.int("you").filter(|s| (0..6).contains(s)).map(|s| s as u8);
                self.seats = (0..6)
                    .map_while(|i| {
                        let kind = f.str(&format!("seats.{i}.kind"))?;
                        let k = match kind {
                            "human" => 1,
                            "bot" => 2,
                            _ => 0,
                        };
                        Some((k, clean_nickname(f.str(&format!("seats.{i}.name")).unwrap_or(""))))
                    })
                    .collect();
                false
            }
            Some("chat") => {
                if let Some(line) = Self::line_of(&f, "") {
                    self.push(line, true);
                }
                true
            }
            Some("react") => {
                let seat = f.int("seat").filter(|s| (0..6).contains(s)).map(|s| s as u8);
                let id = f.int("id").filter(|i| (0..crate::tables::REACTIONS as i64).contains(i)).map(|i| i as u8);
                if let (Some(seat), Some(id)) = (seat, id) {
                    if !self.muted_seat(seat) {
                        self.fun.reaction(seat, id);
                    }
                }
                true
            }
            Some("sticker") => {
                let seat = f.int("seat").filter(|s| (0..6).contains(s)).map(|s| s as u8);
                if let (Some(seat), Some(id)) = (seat, f.int("id").filter(|i| (0..fun::STICKERS as i64).contains(i))) {
                    if !self.muted_seat(seat) {
                        self.fun.sticker(seat, id as u8);
                    }
                }
                true
            }
            Some("throw") => {
                let seat = |k: &str| f.int(k).filter(|s| (0..6).contains(s)).map(|s| s as u8);
                if let (Some(from), Some(to), Some(item)) = (seat("seat"), seat("to"), f.int("item").filter(|i| (0..fun::THROWABLES as i64).contains(i))) {
                    if !self.muted_seat(from) {
                        self.fun.throw(from, to, item as u8);
                    }
                }
                true
            }
            Some("refused") if matches!(f.str("for"), Some("sticker" | "throw" | "funcfg" | "react")) => true,
            Some("chatlog") => {
                self.lines.clear();
                for i in 0..20 {
                    match Self::line_of(&f, &format!("lines.{i}.")) {
                        Some(line) => self.push(line, false),
                        None => break,
                    }
                }
                true
            }
            Some("refused") if matches!(f.str("for"), Some("chat" | "chatcfg")) => {
                use proto::Refusal as R;
                let note = match f.str("reason").map(R::from) {
                    Some(R::TooSoon | R::Busy | R::TooFast) => Some(S::ChatSlow),
                    Some(R::TooLong) => Some(S::ChatTooLong),
                    Some(R::Empty) => Some(S::ChatEmpty),
                    Some(R::EmojiUnsupported) => Some(S::ChatEmoji),
                    Some(R::ChatOff | R::ChatPrivateOnly) => Some(S::ChatIsOff),
                    Some(R::NotSeated) => Some(S::ChatNotSeated),
                    _ => None,
                };
                self.note = note.map(|n| (n, 0.0));
                if let Some(text) = self.last_sent.take().filter(|_| f.str("for") == Some("chat")) {
                    restore_typed(&text);
                }
                true
            }
            _ => false,
        }
    }

    fn chat_ready(&self) -> bool {
        self.cooldown <= 0.0 && self.chat_times.len() < CHAT_PER_MINUTE
    }

    fn fun_ready(&self) -> bool {
        self.fun.on && self.cooldown <= 0.0 && self.you.is_some() && self.fun_times.len() < fun::PER_MINUTE
    }

    fn seat_name(&self, seat: u8) -> Option<&str> {
        self.seats.get(seat as usize).filter(|s| s.0 == 1).map(|s| s.1.as_str())
    }

    fn occupied(&self, seat: u8) -> bool {
        self.seats.get(seat as usize).is_some_and(|s| s.0 != 0)
    }

    fn muted_seat(&self, seat: u8) -> bool {
        self.seat_name(seat).is_some_and(|n| self.is_muted(seat as i8, n))
    }

    /// One frame: timers, the text field, taps. `send` takes the JSON for
    /// the table. `true` when the tap (or the frame's input) was the chat's.
    /// Whether the panel, a sheet or a seat's menu is up: every tap is the chat's.
    pub fn modal(&self) -> bool {
        self.open || self.fun.sheet || self.menu.is_some()
    }

    /// The page holds its messages for `secs` (its budget is spent, or the
    /// table refused three in 10 s): chat, reactions, stickers, throws and
    /// the switches wait; with `say`, "Wait a moment" shows.
    pub fn hold(&mut self, secs: f32, say: bool) {
        self.cooldown = self.cooldown.max(secs);
        if say {
            self.note = Some((S::ChatSlow, 0.0));
        }
    }

    /// The hub's pause sheet is up: the sticker and seat sheets close and a
    /// press under way is dropped.
    pub fn interrupted(&mut self) {
        self.fun.sheet = false;
        self.menu = None;
        self.press.cancel();
    }

    /// The clocks alone (bubbles, stickers, limits), for frames the game keeps the input.
    pub fn tick(&mut self, dt: f32) {
        self.cooldown = (self.cooldown - dt).max(0.0);
        self.clock += dt;
        let now = self.clock;
        self.chat_times.retain(|t| now - t < 60.0);
        self.fun_times.retain(|t| now - t < 60.0);
        self.fun.update(dt);
        for b in &mut self.bubbles {
            b.2 += dt;
        }
        self.bubbles.retain(|b| b.2 < BUBBLE);
        if let Some(n) = &mut self.note {
            n.1 += dt;
            if n.1 > 3.0 {
                self.note = None;
            }
        }
    }

    pub fn update(&mut self, dt: f32, input: &Input, cx: &Ctx, send: &mut dyn FnMut(ClientMsg) -> bool) -> bool {
        self.tick(dt);
        self.press.guard((cx.size.x.to_bits() as u64) << 35 | (cx.size.y.to_bits() as u64) << 3 | (cx.portrait as u64) << 2 | (self.fun.on as u64) << 1 | self.host as u64);
        self.press.feed(dt, input.pointer, input.pointer_pressed, input.pointer_down);
        let now = self.clock;
        if self.mode == Mode::None {
            self.open = false;
        }
        if self.open && self.mode == Mode::On && self.queued.is_none() {
            self.queued = take_typed();
        }
        if self.mode != Mode::On {
            self.queued = None;
        }
        if self.chat_ready() {
            if let Some(text) = self.queued.take() {
                let text = text.trim();
                if text.chars().count() > MAX_CHARS {
                    self.note = Some((S::ChatTooLong, 0.0));
                    restore_typed(text);
                } else if !text.is_empty() {
                    if send(ClientMsg::Chat { text }) {
                        self.cooldown = GAP;
                        self.chat_times.push(now);
                        self.last_sent = Some(text.to_string());
                    } else {
                        self.queued = Some(text.to_string());
                    }
                }
            }
        } else if self.queued.is_some() && self.cooldown <= 0.0 {
            self.note = Some((S::ChatSlow, 0.0));
        }
        let tap = input.pointer_pressed.then_some(input.pointer);
        let hit = |r: Rect| tap.is_some_and(|p| r.contains(p));
        let ready = self.fun_ready();
        if self.open {
            let l = lay(cx);
            if hit(l.close) {
                self.open = false;
                sound::play(Sfx::Back);
            } else if self.host && hit(l.toggle) {
                if self.cooldown <= 0.0 && send(ClientMsg::ChatCfg { on: self.mode != Mode::On }) {
                    self.cooldown = GAP;
                    sound::play(Sfx::Select);
                } else {
                    self.note = Some((S::ChatSlow, 0.0));
                }
            } else if self.mode == Mode::On && hit(l.send) {
                submit_typed();
                sound::play(Sfx::Select);
            } else if tap.is_some_and(|p| !l.panel.contains(p)) {
                self.open = false;
            }
            return true;
        }
        if self.fun.sheet {
            let (s, press) = (sheet_lay(cx), self.press);
            let up = |r: Rect| press.tapped(r);
            if let Some(i) = s.reacts.iter().position(|r| up(*r)) {
                if self.cooldown <= 0.0 && self.you.is_some() && send(ClientMsg::React { id: i as u8 }) {
                    self.cooldown = GAP;
                    self.fun.sheet = false;
                }
            } else if let Some(i) = s.cells.iter().position(|r| up(*r)) {
                if ready && send(ClientMsg::Sticker { id: i as u8 }) {
                    self.cooldown = GAP;
                    self.fun_times.push(now);
                    self.fun.sheet = false;
                }
            } else if up(s.close) || tap.is_some_and(|p| !s.panel.contains(p)) {
                self.fun.sheet = false;
                sound::play(Sfx::Back);
            } else if self.host && self.mode != Mode::None && up(s.toggle) {
                if self.cooldown <= 0.0 && send(ClientMsg::FunCfg { on: !self.fun.on }) {
                    self.cooldown = GAP;
                    sound::play(Sfx::Select);
                } else {
                    self.note = Some((S::ChatSlow, 0.0));
                }
            }
            return true;
        }
        if let Some(seat) = self.menu {
            let m = menu_lay(cx);
            if let Some(i) = m.items.iter().position(|r| hit(*r)) {
                if ready && send(ClientMsg::Throw { item: i as u8, to: seat }) {
                    self.cooldown = GAP;
                    self.fun_times.push(now);
                    self.menu = None;
                }
            } else if hit(m.mute) {
                if let Some(name) = self.seat_name(seat).map(str::to_string) {
                    let key = Self::key(seat as i8, &name);
                    if let Some(i) = self.muted.iter().position(|m| *m == key) {
                        self.muted.remove(i);
                    } else {
                        self.muted.push(key);
                        self.bubbles.retain(|b| b.0 != seat);
                        self.fun.drop_from(seat);
                    }
                    sound::play(Sfx::Select);
                }
                self.menu = None;
            } else if tap.is_some_and(|p| !m.panel.contains(p)) {
                self.menu = None;
            }
            return true;
        }
        if self.mode != Mode::None && hit(cx.button) {
            self.open = true;
            self.unread = 0;
            sound::play(Sfx::Move);
            return true;
        }
        if hit(cx.fun_button) {
            self.fun.sheet = true;
            self.press.cancel();
            sound::play(Sfx::Move);
            return true;
        }
        if let Some(p) = tap.filter(|p| !cx.keep.iter().any(|r| r.contains(*p))) {
            let seat = cx.seats.iter().find(|s| s.area.contains(p) && Some(s.seat) != self.you && self.occupied(s.seat)).map(|s| s.seat);
            if let Some(seat) = seat {
                self.menu = Some(seat);
                sound::play(Sfx::Move);
                return true;
            }
        }
        false
    }

    /// For the browser check: `,"chat":{...},"fun":{...}`.
    pub fn probe(&self, out: &mut String) {
        use std::fmt::Write;
        let mode = match self.mode {
            Mode::None => "none",
            Mode::On => "on",
            Mode::Off => "off",
        };
        let lines: Vec<String> = self.lines.iter().filter(|l| !self.is_muted(l.seat, &l.name)).map(|l| proto::json_string(&l.text)).collect();
        let bubbles: Vec<String> = self.bubbles.iter().map(|b| b.0.to_string()).collect();
        let _ = write!(
            out,
            ",\"chat\":{{\"mode\":\"{mode}\",\"you\":{},\"open\":{},\"lines\":[{}],\"bubbles\":[{}],\"muted\":{},\"unread\":{},\"menu\":{}}}",
            self.you.map_or(-1, |y| y as i32),
            self.open,
            lines.join(","),
            bubbles.join(","),
            self.muted.len(),
            self.unread,
            self.menu.map_or(-1, |m| m as i32)
        );
        let stickers: Vec<String> = self.fun.stickers.iter().map(|s| format!("[{},{}]", s.0, s.1)).collect();
        let reactions: Vec<String> = self.fun.reactions.iter().map(|s| format!("[{},{}]", s.0, s.1)).collect();
        let throws: Vec<String> = self.fun.throws.iter().map(|t| format!("[{},{},{}]", t.from, t.to, t.item)).collect();
        let hit = self.fun.last_hit.map_or("null".to_string(), |(to, item)| format!("[{to},{item}]"));
        let _ = write!(
            out,
            ",\"fun\":{{\"on\":{},\"sheet\":{},\"reactions\":[{}],\"stickers\":[{}],\"throws\":[{}],\"hit\":{hit}}}",
            self.fun.on,
            self.fun.sheet,
            reactions.join(","),
            stickers.join(","),
            throws.join(",")
        );
    }

    /// Named tap targets for the browser check (field units).
    pub fn probe_buttons(&self, cx: &Ctx) -> Vec<(String, Rect)> {
        let mut out = vec![("fun_open".to_string(), cx.fun_button)];
        if self.mode != Mode::None {
            out.push(("chat_open".into(), cx.button));
        }
        for s in cx.seats.iter().filter(|s| s.area.w > 0.0) {
            out.push((format!("seat_{}", s.seat), s.area));
        }
        if self.open {
            let l = lay(cx);
            out.extend([("chat_send".into(), l.send), ("chat_close".into(), l.close), ("chat_toggle".into(), l.toggle)]);
        }
        if self.menu.is_some() {
            let m = menu_lay(cx);
            out.push(("mute".into(), m.mute));
            out.extend(m.items.iter().enumerate().map(|(i, r)| (format!("throw_{i}"), *r)));
        }
        if self.fun.sheet {
            let s = sheet_lay(cx);
            out.extend([("fun_close".into(), s.close), ("fun_toggle".into(), s.toggle)]);
            out.extend(s.reacts.iter().enumerate().map(|(i, r)| (format!("react_{i}"), *r)));
            out.extend(s.cells.iter().enumerate().map(|(i, r)| (format!("sticker_{i}"), *r)));
        }
        out
    }

    /// Draws the buttons, bubbles, stickers and throws, mute marks, the
    /// seat sheet, the sticker sheet and the panel.
    pub fn draw(&self, cx: &Ctx, t: f32) {
        let (text, small) = if cx.portrait { (17.0, 15.0) } else { (20.0, 18.0) };
        let measure = |s: &str, size: f32| text_width(s, size);
        let room = room(cx, &measure);
        for s in &cx.seats {
            if let Some(p) = muted_at(cx, s).filter(|_| self.muted_seat(s.seat)) {
                muted_mark(p, MUTED);
            }
        }
        if self.mode == Mode::On {
            for (seat, words, age) in &self.bubbles {
                if let Some(spot) = cx.seats.iter().find(|s| s.seat == *seat && Some(s.seat) != self.you) {
                    let a = clampf(1.0 - (age - (BUBBLE - 0.5)).max(0.0) / 0.5, 0.0, 1.0) * (age / 0.15).min(1.0);
                    bubble(&room, spot, &cx.seats, words, cx.portrait, text, a);
                }
            }
        }
        self.fun.draw(&room, &cx.seats);
        draw_fun_button(cx.fun_button, self.fun.on, t);
        if self.mode != Mode::None {
            draw_chat_button(cx.button, self.mode == Mode::On, self.unread, t);
        }
        if let Some(seat) = self.menu {
            self.draw_menu(cx, seat, text, small);
        }
        if self.fun.sheet {
            self.draw_sheet(cx);
        }
        if self.open {
            self.draw_panel(cx, text, small, t);
        } else if let Some((note, _)) = self.note.filter(|_| !self.fun.sheet && self.menu.is_none()) {
            let note = tr(note);
            let r = note_rect(cx, width(note, small) + small, small * 1.8);
            art::rrect(r, small * 0.6, DEEP);
            put(note, r.x + small / 2.0, r.y + small * 1.3, small, Color::new(1.0, 0.77, 0.46, 1.0));
        }
    }

    fn draw_menu(&self, cx: &Ctx, seat: u8, text: f32, small: f32) {
        let m = menu_lay(cx);
        sheet_back(cx, m.panel);
        let name = match self.seats.get(seat as usize) {
            Some((_, n)) if !n.is_empty() => n.clone(),
            _ => tr(S::TlGuest).to_string(),
        };
        put(&name, m.panel.x + 18.0, m.panel.y + 36.0, text * 1.1, TEAL);
        let off = if self.fun.on { tr(S::FunThrowAt) } else { tr(S::FunIsOff) };
        put(off, m.panel.x + 22.0 + width(&name, text * 1.1), m.panel.y + 35.0, small, pal::DIM);
        let ready = self.fun_ready();
        for (i, r) in m.items.iter().enumerate() {
            cell(*r, ready);
            fun::draw_item(vec2(r.center().x, r.y + r.h * 0.4), r.h * 0.22, i as u8, 0.0);
            let label = tr(fun::ITEMS[i]);
            let size = small.min(small * (r.w - 8.0) / width(label, small).max(1.0));
            put_center(label, r.center().x, r.bottom() - 8.0, size, if ready { pal::WHITE } else { pal::DIM });
        }
        if let Some(name) = self.seat_name(seat) {
            let label = if self.is_muted(seat as i8, name) { tr(S::ChatUnmute) } else { tr(S::ChatMute) };
            small_button(m.mute, label, pal::WHITE, true, text);
        }
    }

    fn draw_sheet(&self, cx: &Ctx) {
        let (s, p, k) = (sheet_lay(cx), crate::cards_art::pal(), kit::field_k());
        let mut sheet = kit::Sheet::new(cx.size.x, cx.size.y, 0.0, 0.0, 0);
        sheet.panel = s.panel;
        sheet.draw(cx.size.x, cx.size.y, 1.0);
        let host = self.host && self.mode != Mode::None;
        let (head, ink, end) = if self.fun.on || host { (S::FunTitle, p.text_hi, s.toggle.x) } else { (S::FunIsOff, p.amber, s.close.x) };
        kit::label(tr(head), s.panel.x + SHEET_PAD, s.close.center().y + 0.36 * ty::TITLE * k, ty::TITLE * k, end - s.panel.x - SHEET_PAD - SHEET_GAP, kit::FLOOR * k, ink, 0.0);
        kit::button(s.close, "X", kit::Kind::Secondary, true, self.press.depth(s.close), k);
        if host {
            kit::button(s.toggle, tr(if self.fun.on { S::FunTurnOff } else { S::FunTurnOn }), kit::Kind::Secondary, true, self.press.depth(s.toggle), k);
        }
        let (react_ready, ready) = (self.cooldown <= 0.0 && self.you.is_some(), self.fun_ready());
        for (i, r) in s.reacts.into_iter().chain(s.cells).enumerate() {
            let sticker = i.checked_sub(s.reacts.len());
            let on = if sticker.is_some() { ready } else { react_ready };
            art::rrect(r, 18.0 * k, p.s2);
            let (face, text) = match sticker {
                Some(j) => (emoji::sticker(j as u8), j.checked_sub(fun::STICKERS - fun::PHRASES.len()).and_then(|i| fun::PHRASES.get(i)).map(|s| tr(*s))),
                None => (fun::REACT_FACES.get(i).and_then(|&c| emoji::glyph(c)), fun::reaction_text(i as u8)),
            };
            if let Some(g) = face {
                emoji::draw(g, r.center(), r.h * 0.68, if on { 1.0 } else { 0.4 });
            }
            if let Some(text) = text {
                kit::label(text, r.center().x, r.center().y + 0.36 * ty::BODY * k, ty::BODY * k, r.w - 8.0 * k, kit::FLOOR * k, if on { p.text_hi } else { p.text_off }, 0.5);
            }
        }
    }

    fn draw_panel(&self, cx: &Ctx, text: f32, small: f32, t: f32) {
        let l = lay(cx);
        art::rect(0.0, 0.0, cx.size.x, cx.size.y, alpha(pal::INK, 0.45));
        let p = l.panel;
        art::rrect(Rect::new(p.x, p.y + 6.0, p.w, p.h), 18.0, alpha(pal::INK, 0.7));
        art::rrect_v(p, 18.0, Color::new(0.07, 0.13, 0.24, 0.98), DEEP);
        art::frame_lines(Rect::new(p.x + 5.0, p.y + 5.0, p.w - 10.0, p.h - 10.0), 1.5, alpha(TEAL, 0.35 + 0.1 * (t * 2.0).sin()));
        put(tr(S::ChatTitle), p.x + 18.0, l.close.center().y + text * 0.36, text * 1.15, TEAL);
        small_button(l.close, "X", pal::WHITE, true, text);
        if self.host {
            let label = if self.mode == Mode::On { tr(S::ChatTurnOff) } else { tr(S::ChatTurnOn) };
            small_button(l.toggle, label, if self.mode == Mode::On { Color::new(1.0, 0.77, 0.46, 1.0) } else { TEAL }, true, small);
        }
        let r = l.list;
        art::rrect(Rect::new(r.x - 6.0, r.y - 4.0, r.w + 12.0, r.h + 8.0), 10.0, alpha(pal::INK, 0.35));
        if self.mode == Mode::Off {
            put_center(tr(S::ChatIsOff), r.center().x, r.center().y, text, pal::DIM);
        } else {
            let shown: Vec<&Line> = self.lines.iter().filter(|l| !self.is_muted(l.seat, &l.name)).collect();
            if shown.is_empty() {
                put_center(tr(S::ChatNothingYet), r.center().x, r.center().y, small, pal::DIM);
            }
            let step = text * 1.3;
            let mut y = r.bottom() - 6.0;
            'lines: for line in shown.iter().rev() {
                let rows = line.rows(r.w - 8.0, text);
                let need = rows.len() as f32 * step + small * 1.3;
                if y - need < r.y && y < r.bottom() - 6.0 {
                    break;
                }
                for row in rows.iter().rev() {
                    if y - step * 0.25 < r.y + text {
                        break 'lines;
                    }
                    put(row, r.x + 4.0, y, text, pal::WHITE);
                    y -= step;
                }
                let who = if line.name.is_empty() { tr(S::TlGuest) } else { &line.name };
                let color = SEAT_COLORS[line.seat.max(0) as usize % SEAT_COLORS.len()];
                let head = format!("{}  {}", who, line.stamp);
                put(&head, r.x + 4.0, y + 2.0, small, color);
                y -= small * 1.3 + 6.0;
                if y < r.y + small {
                    break;
                }
            }
        }
        if self.mode == Mode::On {
            art::rrect(l.field, 12.0, Color::new(0.04, 0.09, 0.19, 1.0));
            let n = typed_length();
            let counter = format!("{n}/{MAX_CHARS}");
            let note = self.note.map(|(s, _)| tr(s));
            let y = l.field.bottom() + small * 1.3;
            if let Some(note) = note {
                put(note, l.field.x + 4.0, y, small, Color::new(1.0, 0.77, 0.46, 1.0));
            }
            let w = width(&counter, small);
            put(&counter, l.send.right() - w, y, small, if n >= MAX_CHARS { Color::new(1.0, 0.45, 0.5, 1.0) } else { pal::DIM });
            small_button(l.send, tr(S::ChatSend), TEAL, self.chat_ready(), text);
            place_field(l.field);
        }
    }
}


thread_local! {
    static FIELD: Cell<Option<Rect>> = const { Cell::new(None) };
    static FIELD_UP: Cell<bool> = const { Cell::new(false) };
    static TYPED: RefCell<VecDeque<String>> = const { RefCell::new(VecDeque::new()) };
    static RESTORED: RefCell<Option<String>> = const { RefCell::new(None) };
}

#[cfg(target_arch = "wasm32")]
mod js {
    /// The plugin version miniquad checks against the one
    /// `web/arcade_chat.js` registers; bump both together.
    #[no_mangle]
    pub extern "C" fn arcade_chat_crate_version() -> u32 {
        1
    }

    #[link(wasm_import_module = "env")]
    extern "C" {
        pub fn arcade_chat_show(x: f32, y: f32, w: f32, h: f32, sw: f32, sh: f32, lang: u32, max: u32);
        pub fn arcade_chat_hide();
        pub fn arcade_chat_length() -> u32;
        pub fn arcade_chat_submit();
        pub fn arcade_chat_take(ptr: *mut u8, cap: u32) -> u32;
        pub fn arcade_chat_restore(ptr: *const u8, len: u32);
    }
}

fn place_field(r: Rect) {
    let a = crate::common::to_screen(vec2(r.x, r.y));
    let b = crate::common::to_screen(vec2(r.right(), r.bottom()));
    FIELD.with(|f| f.set(Some(Rect::new(a.x, a.y, b.x - a.x, b.y - a.y))));
}

/// After the frame is drawn: shows the field where the panel put it, or
/// hides it (no panel, or the game is paused or ending).
pub fn end_frame(live: bool) {
    let want = FIELD.with(|f| f.take()).filter(|_| live);
    let was = FIELD_UP.with(|u| u.replace(want.is_some()));
    #[cfg(target_arch = "wasm32")]
    match want {
        Some(r) => {
            let lang = (crate::i18n::lang() == crate::i18n::Lang::Vi) as u32;
            // SAFETY: plain numbers.
            unsafe { js::arcade_chat_show(r.x, r.y, r.w, r.h, screen_width(), screen_height(), lang, MAX_CHARS as u32) }
        }
        // SAFETY: no arguments.
        None if was => unsafe { js::arcade_chat_hide() },
        None => {}
    }
    #[cfg(not(target_arch = "wasm32"))]
    let _ = (want, was);
}

fn typed_length() -> usize {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: no arguments.
    return unsafe { js::arcade_chat_length() } as usize;
    #[cfg(not(target_arch = "wasm32"))]
    0
}

fn restore_typed(text: &str) {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: the pointer and length are this string's.
    unsafe {
        js::arcade_chat_restore(text.as_ptr(), text.len() as u32)
    }
    #[cfg(not(target_arch = "wasm32"))]
    RESTORED.with(|r| *r.borrow_mut() = Some(text.to_string()));
}

fn submit_typed() {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: no arguments.
    unsafe {
        js::arcade_chat_submit()
    }
}

#[cfg(target_arch = "wasm32")]
fn take_typed() -> Option<String> {
    {
        let mut buf = vec![0u8; 1024];
        // SAFETY: the buffer is ours and `cap` is its length; JS writes only when it fits.
        let mut len = unsafe { js::arcade_chat_take(buf.as_mut_ptr(), buf.len() as u32) } as usize;
        if len == 0 {
            return None;
        }
        if len > buf.len() {
            if len > 8192 {
                return None;
            }
            buf.resize(len, 0);
            // SAFETY: as above, with the bigger buffer.
            len = unsafe { js::arcade_chat_take(buf.as_mut_ptr(), buf.len() as u32) } as usize;
        }
        buf.truncate(len.min(buf.len()));
        String::from_utf8(buf).ok()
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn take_typed() -> Option<String> {
    TYPED.with(|t| t.borrow_mut().pop_front())
}

/// Native tests: the player types `text` and presses Enter.
#[cfg(test)]
pub fn type_and_send(text: &str) {
    TYPED.with(|t| t.borrow_mut().push_back(text.to_string()));
}


const RASTER: [f32; 3] = [12.0, 16.0, 22.0];

fn rest_of(size: f32) -> f32 {
    RASTER.iter().copied().min_by(|a, b| (size / a).ln().abs().total_cmp(&(size / b).ln().abs())).unwrap_or(16.0)
}

fn runs(s: &str) -> Vec<(&str, Option<emoji::Glyph>)> {
    let mut out = Vec::new();
    let mut start = 0;
    for (i, c) in s.char_indices() {
        if let Some(g) = emoji::glyph(c) {
            if start < i {
                out.push((&s[start..i], None));
            }
            start = i + c.len_utf8();
            out.push((&s[i..start], Some(g)));
        }
    }
    if start < s.len() {
        out.push((&s[start..], None));
    }
    out
}

fn without_emoji(s: &str) -> String {
    s.chars().filter(|&c| emoji::glyph(c).is_none()).collect()
}

fn measure(s: &str, size: f32) -> f32 {
    let r = rest_of(size);
    text_width(s, r) * size / r
}

fn pieces(s: &str, size: f32, measure: impl Fn(&str) -> f32) -> Vec<(&str, Option<emoji::Glyph>, f32)> {
    runs(s).into_iter().map(|(w, g)| (w, g, if g.is_some() { emoji::ADVANCE * size } else { measure(w) })).collect()
}

fn width_by(s: &str, size: f32, measure: impl Fn(&str) -> f32) -> f32 {
    pieces(s, size, measure).iter().map(|p| p.2).sum()
}

fn width(s: &str, size: f32) -> f32 {
    width_by(s, size, |w| measure(w, size))
}

fn put_center(s: &str, cx: f32, y: f32, size: f32, color: Color) {
    text_scaled(s, cx, y, size, rest_of(size), color);
}

fn put(s: &str, mut x: f32, y: f32, size: f32, color: Color) {
    let parts = pieces(s, size, |w| measure(w, size));
    if parts.iter().any(|&(w, g, _)| g.is_none() && !text_ready(w, rest_of(size))) {
        return;
    }
    for (w, g, step) in parts {
        match g {
            Some(g) => emoji::draw(g, vec2(x + step / 2.0, y - emoji::LIFT * size), emoji::CELL * size, color.a),
            None => put_center(w, x + step / 2.0, y, size, color),
        }
        x += step;
    }
}

fn wrap(s: &str, w: f32, size: f32) -> Vec<String> {
    wrap_by(s, w, |row| width(row, size))
}

fn wrap_by(s: &str, w: f32, width: impl Fn(&str) -> f32) -> Vec<String> {
    let mut rows = Vec::new();
    let mut row = String::new();
    for word in s.split(' ').filter(|x| !x.is_empty()) {
        let joined = if row.is_empty() { word.to_string() } else { format!("{row} {word}") };
        if width(&joined) <= w {
            row = joined;
            continue;
        }
        if !row.is_empty() {
            rows.push(std::mem::take(&mut row));
        }
        for c in word.chars() {
            row.push(c);
            if width(&row) > w {
                row.pop();
                rows.push(std::mem::take(&mut row));
                row.push(c);
            }
        }
    }
    if !row.is_empty() {
        rows.push(row);
    }
    rows
}

fn clip(rows: &mut Vec<String>, n: usize, cut: impl Fn(&str) -> Vec<String>) {
    rows.truncate(n);
    if let Some(last) = rows.last_mut() {
        while !last.is_empty() && cut(&format!("{last}…")).len() > 1 {
            last.pop();
        }
        last.push('…');
    }
}

fn small_button(r: Rect, label: &str, color: Color, enabled: bool, size: f32) {
    let c = if enabled { color } else { alpha(color, 0.35) };
    art::rrect(Rect::new(r.x, r.y + 3.0, r.w, r.h), 12.0, alpha(pal::INK, 0.6));
    art::rrect_v(r, 12.0, Color::new(0.10, 0.18, 0.30, 1.0), Color::new(0.05, 0.10, 0.19, 1.0));
    art::frame_lines(Rect::new(r.x + 3.0, r.y + 3.0, r.w - 6.0, r.h - 6.0), 2.0, alpha(c, 0.8));
    let size = size.min(size * (r.w - 16.0) / width(label, size).max(1.0));
    put_center(label, r.center().x, r.center().y + size * 0.35, size, c);
}

fn draw_chat_button(r: Rect, on: bool, unread: u32, t: f32) {
    let color = if on { TEAL } else { pal::DIM };
    small_button(r, "", color, true, 16.0);
    let c = r.center();
    let s = (r.w.min(r.h) * 0.24).min(16.0);
    let body = Rect::new(c.x - s * 1.2, c.y - s * 0.85, s * 2.4, s * 1.6);
    art::rrect(body, s * 0.5, color);
    art::seg(vec2(body.x + s * 0.5, body.bottom() - 1.0), vec2(body.x + s * 0.2, body.bottom() + s * 0.6), s * 0.35, color);
    for i in 0..3 {
        art::disc(vec2(c.x - s * 0.6 + i as f32 * s * 0.6, c.y - s * 0.05), s * 0.14, Color::new(0.05, 0.10, 0.19, 1.0));
    }
    if !on {
        art::seg(vec2(body.x - 2.0, body.bottom() + 2.0), vec2(body.right() + 2.0, body.y - 2.0), 3.0, pal::RED);
    }
    if unread > 0 {
        let p = vec2(r.right() - 8.0, r.y + 8.0);
        let pulse = 1.0 + 0.08 * (t * 6.0).sin();
        art::disc(p, 11.0 * pulse, pal::MAGENTA);
        let n = if unread > 9 { "9+".to_string() } else { unread.to_string() };
        put_center(&n, p.x, p.y + 4.5, 13.0, pal::WHITE);
    }
}

fn sheet_back(cx: &Ctx, p: Rect) {
    art::rect(0.0, 0.0, cx.size.x, cx.size.y, alpha(pal::INK, 0.45));
    art::rrect(Rect::new(p.x, p.y + 6.0, p.w, p.h), 18.0, alpha(pal::INK, 0.7));
    art::rrect_v(p, 18.0, Color::new(0.07, 0.13, 0.24, 0.98), DEEP);
    art::frame_lines(Rect::new(p.x + 5.0, p.y + 5.0, p.w - 10.0, p.h - 10.0), 1.5, alpha(TEAL, 0.4));
}

fn cell(r: Rect, enabled: bool) {
    art::rrect(r, 12.0, Color::new(0.10, 0.17, 0.30, if enabled { 1.0 } else { 0.5 }));
    art::frame_lines(Rect::new(r.x + 3.0, r.y + 3.0, r.w - 6.0, r.h - 6.0), 1.5, alpha(TEAL, if enabled { 0.45 } else { 0.15 }));
}

fn draw_fun_button(r: Rect, on: bool, t: f32) {
    small_button(r, "", if on { Color::new(1.0, 0.77, 0.46, 1.0) } else { pal::DIM }, true, 16.0);
    let s = (r.w.min(r.h) * 0.3).min(18.0);
    let c = r.center();
    art::WORLD.star(c.x, c.y, s, s * 0.55, 5, (t * 0.8).sin() * 0.2, if on { Color::new(1.0, 0.85, 0.35, 1.0) } else { pal::DIM });
    art::disc(c + vec2(-s * 0.22, -s * 0.08), s * 0.1, Color::new(0.08, 0.06, 0.14, 1.0));
    art::disc(c + vec2(s * 0.22, -s * 0.08), s * 0.1, Color::new(0.08, 0.06, 0.14, 1.0));
    art::WORLD.arc(c.x, c.y + s * 0.08, s * 0.25, s * 0.08, 0.4, 2.7, Color::new(0.08, 0.06, 0.14, 1.0));
}

/// Where a muted seat's mark goes: on the avatar's edge, on the side away
/// from the table's middle, under the seat's markers (PASS) and away from
/// its count of cards.
pub fn muted_at(cx: &Ctx, s: &Spot) -> Option<Vec2> {
    if s.area.w <= 0.0 {
        return None;
    }
    let out = if s.at.x > cx.mid { 1.0 } else { -1.0 };
    let r = MUTED * 1.25;
    let at = |(dx, dy): (f32, f32)| vec2(clampf(s.at.x + dx * out, cx.safe_x.0 + r, cx.safe_x.1 - r), s.at.y + dy);
    let clear = |p: Vec2| {
        let m = Rect::new(p.x - r, p.y - r, 2.0 * r, 2.0 * r);
        p.distance(s.at) >= 15.0 && ![cx.button, cx.fun_button].iter().chain(&cx.busy).any(|b| b.overlaps(&m))
    };
    let spots = [(26.0, 4.0), (-26.0, 4.0), (16.0, 4.0), (-16.0, 4.0), (20.0, -14.0), (-20.0, -14.0), (22.0, 14.0), (-22.0, 14.0)].map(at);
    Some(spots.into_iter().find(|&p| clear(p)).unwrap_or(spots[0]))
}

/// A muted seat's mark: its size; its disc's radius is 1.25 times that.
pub const MUTED: f32 = 11.0;

fn muted_mark(p: Vec2, s: f32) {
    art::disc(p, s * 1.25, alpha(pal::INK, 0.85));
    art::rrect(Rect::new(p.x - s * 0.7, p.y - s * 0.5, s * 1.4, s), s * 0.3, pal::DIM);
    art::seg(vec2(p.x - s * 0.9, p.y + s * 0.8), vec2(p.x + s * 0.9, p.y - s * 0.8), 2.5, pal::RED);
}

/// The effects' room at the table `cx` describes, texts measured by
/// `measure`: every seat's plate, the game's busy areas and the chat's
/// buttons to keep clear of.
pub fn room<'a>(cx: &Ctx, measure: &'a dyn Fn(&str, f32) -> f32) -> fun::Room<'a> {
    let avoid = cx.seats.iter().filter_map(|s| s.plate).chain(cx.busy.iter().chain(&cx.keep).copied()).chain([cx.button, cx.fun_button]).collect();
    fun::Room { size: cx.size, scale: if cx.portrait { 1.0 } else { 1.15 }, avoid, measure }
}

/// Tests: at every seat of `cx`, every throw's hit, sticker, caption and
/// reaction, and the two-row chat bubble of every seat but the `viewer`'s,
/// is on the field and clear of every plate, of the game's busy areas and
/// host controls and of the chat's buttons, and a bubble is readable (text
/// widths a generous 0.6 em a letter); a hit only where a seat can be aimed
/// at, and only its part on the field. The `cramped` seats have no clear
/// place for a bubble: there it must find none, and may cover only another
/// seat's plate.
#[cfg(test)]
pub fn assert_effects_keep_clear(cx: &Ctx, viewer: Option<u8>, cramped: &[u8], what: &str) {
    let est = |s: &str, size: f32| s.chars().count() as f32 * size * 0.6;
    let room = room(cx, &est);
    let avoid: Vec<Rect> = cx.seats.iter().filter_map(|s| s.plate).chain(cx.busy.iter().chain(&cx.keep).copied()).chain([cx.button, cx.fun_button]).collect();
    let field = Rect::new(0.0, 0.0, cx.size.x, cx.size.y);
    let clear = |r: Rect| field.contains(r.point()) && field.contains(r.point() + r.size()) && !avoid.iter().any(|a| a.overlaps(&r));
    let grow = |r: Rect, d: f32| Rect::new(r.x, r.y - d, r.w, r.h + 2.0 * d);
    let text = if cx.portrait { 17.0 } else { 20.0 };
    let mut bad = Vec::new();
    for spot in &cx.seats {
        let mut boxes: Vec<(String, Rect)> = (0..fun::THROWABLES as u8).map(|item| (format!("throw {item}'s hit"), fun::hit_box(&room, spot, item).intersect(field).unwrap_or_default())).collect();
        for id in 0..fun::STICKERS as u8 {
            let (r, caption) = fun::sticker_boxes(&room, spot, id);
            boxes.push((format!("sticker {id}"), r));
            boxes.extend(caption.map(|c| (format!("sticker {id}'s caption"), c)));
        }
        for id in 0..crate::tables::REACTIONS as u8 {
            let (r, tail) = fun::reaction_box(&room, spot, id);
            boxes.push((format!("reaction {id}"), if tail.is_some() { grow(r, fun::TAIL) } else { r }));
        }
        if Some(spot.seat) != viewer {
            let fit = bubble_fit(&room, spot, &cx.seats, cx.portrait, text);
            let w = bubble_max(fit, cx.portrait);
            if w < bubble_min(true) {
                bad.push(format!("seat {}'s chat bubble is {w} wide", spot.seat));
            }
            let (r, side) = bubble_rect(spot, fit, w, 2.0 * text * 1.25 + 14.0);
            let r = bubble_tail(r, side);
            if !cramped.contains(&spot.seat) {
                boxes.push(("a two-row chat bubble".into(), r));
            } else if fit.2 {
                bad.push(format!("seat {} is named cramped but its bubble fits", spot.seat));
            } else {
                let others: Vec<Rect> = cx.seats.iter().filter(|s| s.seat != spot.seat).filter_map(|s| s.plate).collect();
                if let Some(a) = avoid.iter().find(|a| !others.contains(a) && a.overlaps(&r)) {
                    bad.push(format!("seat {}'s cramped chat bubble {r:?} covers {a:?}", spot.seat));
                }
            }
        }
        for (name, r) in boxes.into_iter().filter(|b| !clear(b.1)) {
            bad.push(format!("seat {} {name} {r:?} is off the field or covers {:?}", spot.seat, avoid.iter().find(|a| a.overlaps(&r))));
        }
    }
    assert!(bad.is_empty(), "{what}:\n{}", bad.join("\n"));
}

fn bubble_min(portrait: bool) -> f32 {
    if portrait {
        150.0
    } else {
        200.0
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Side {
    Over,
    Under,
    Right,
    Left,
}

fn side_y(spot: &Spot, h: f32, size: Vec2) -> f32 {
    clampf((spot.at.y - h / 2.0).min(spot.plate.map_or(f32::MAX, |p| p.y - 4.0 - h)), 6.0, (size.y - h - 6.0).max(6.0))
}

fn bubble_y(spot: &Spot, side: Side, h: f32, size: Vec2) -> f32 {
    match side {
        Side::Over => spot.at.y - 46.0 - h,
        Side::Under => spot.plate.map_or(spot.at.y + 40.0, |p| p.bottom() + 13.0).min(size.y - h - 6.0),
        _ => side_y(spot, h, size),
    }
}

fn bubble_frame(room: &fun::Room, spot: &Spot, walls: &[Rect], (side, mut y): (Side, f32), h: f32, min: f32) -> Rect {
    let (at, size) = (spot.at, room.size);
    while let Some(a) = room.avoid.iter().find(|a| side == Side::Under && a.y < y && a.bottom() > y - 9.0 && a.x < at.x + 20.0 && a.right() > at.x - 20.0) {
        y = a.bottom() + 13.0;
    }
    y = y.min(size.y - h - 6.0);
    let band = match side {
        Side::Over => Rect::new(0.0, y, size.x, h + 9.0),
        Side::Under => Rect::new(0.0, y - 9.0, size.x, h + 9.0),
        _ => Rect::new(0.0, y, size.x, h),
    };
    let tail = match side {
        Side::Right => (9.0, 0.0),
        Side::Left => (0.0, 9.0),
        _ => (0.0, 0.0),
    };
    let span = match side {
        Side::Right => (at.x + 31.0, size.x - 6.0),
        Side::Left => (6.0, at.x - 31.0),
        _ => (6.0, size.x - 6.0),
    };
    let blocks: Vec<Rect> = room.avoid.iter().chain(walls).copied().collect();
    let drawn = spot.area.w > 0.0;
    let (left, right) = fun::free_span(&blocks, band, span, at.x, if drawn { 0.0 } else { min + tail.0 + tail.1 });
    if drawn && (left - at.x).max(at.x - right) > 40.0 {
        return Rect::new(at.x, y, 0.0, h);
    }
    Rect::new(left + tail.0, y, right - left - tail.0 - tail.1, h)
}

type Fit = (Rect, Side, bool);

fn bubble_fit(room: &fun::Room, spot: &Spot, seats: &[Spot], portrait: bool, size: f32) -> Fit {
    let (h, min) = (2.0 * size * 1.25 + 14.0, bubble_min(portrait));
    let walls: Vec<Rect> = seats.iter().filter(|s| s.seat != spot.seat && s.area.w > 0.0).map(|s| s.area).collect();
    let first = if !spot.below && spot.at.y - 46.0 - h >= 6.0 { [Side::Over, Side::Under] } else { [Side::Under, Side::Over] };
    let (y, high) = (|s| (s, bubble_y(spot, s, h, room.size)), spot.at.y - h);
    let others: Vec<Rect> = seats.iter().filter(|s| s.seat != spot.seat).filter_map(|s| s.plate).collect();
    let under = bubble_y(spot, Side::Under, h, room.size);
    let wx = clampf(spot.at.x - min / 2.0, 6.0, room.size.x - 6.0 - min);
    let column = |a: &&Rect| !others.contains(a) && Some(**a) != spot.plate && a.x < wx + min && a.right() > wx;
    let deep = room.avoid.iter().filter(column).filter(|a| a.y < under + h && a.bottom() > under - 9.0).fold(under, |y, a| y.max(a.bottom() + 13.0));
    let over = bubble_y(spot, Side::Over, h, room.size);
    let lofty = room.avoid.iter().filter(column).filter(|a| a.y < over + h + 9.0 && a.bottom() > over).fold(over, |y, a| y.min(a.y - 13.0 - h));
    let rows = [y(first[0]), y(first[1]), y(Side::Right), y(Side::Left), (Side::Right, high), (Side::Left, high), (Side::Under, deep), (Side::Over, lofty)];
    let frames_in = |room: &fun::Room| -> Vec<(Rect, Side)> { rows.into_iter().map(|row| (bubble_frame(room, spot, &walls, row, h, min), row.0)).filter(|f| f.0.y >= 6.0).collect() };
    let frames = frames_in(room);
    let widest = frames.iter().copied().max_by(|a, b| a.0.w.total_cmp(&b.0.w)).unwrap_or((Rect::new(6.0, 6.0, 0.0, h), first[0]));
    let floor = bubble_min(true);
    if let Some(&(frame, side)) = frames.iter().find(|f| f.0.w >= min).or(Some(&widest).filter(|f| f.0.w >= floor)) {
        return (frame, side, true);
    }
    let loose = fun::Room { avoid: room.avoid.iter().filter(|a| !others.contains(a)).copied().collect(), ..*room };
    let (frame, side) = frames_in(&loose).into_iter().find(|f| f.0.w >= floor).unwrap_or(widest);
    let mid = frame.center().x - floor / 2.0;
    let left = clampf(clampf(spot.at.x - floor / 2.0, frame.x.min(mid), (frame.right() - floor).max(mid)), 6.0, room.size.x - 6.0 - floor);
    (Rect::new(left, frame.y, floor, h), side, false)
}

fn bubble_max(fit: Fit, portrait: bool) -> f32 {
    (if portrait { 190.0f32 } else { 260.0 }).min(fit.0.w)
}

fn bubble_rect(spot: &Spot, (frame, side, _): Fit, w: f32, h: f32) -> (Rect, Side) {
    let x = match side {
        Side::Right => frame.x,
        Side::Left => frame.right() - w,
        _ => clampf(spot.at.x - w / 2.0, frame.x, (frame.right() - w).max(frame.x)),
    };
    (Rect::new(x, if side == Side::Under { frame.y } else { frame.bottom() - h }, w, h), side)
}

#[cfg(test)]
fn bubble_tail(r: Rect, side: Side) -> Rect {
    match side {
        Side::Over => Rect::new(r.x, r.y, r.w, r.h + 9.0),
        Side::Under => Rect::new(r.x, r.y - 9.0, r.w, r.h + 9.0),
        Side::Right => Rect::new(r.x - 9.0, r.y, r.w + 9.0, r.h),
        Side::Left => Rect::new(r.x, r.y, r.w + 9.0, r.h),
    }
}

fn bubble(room: &fun::Room, spot: &Spot, seats: &[Spot], words: &str, portrait: bool, size: f32, a: f32) {
    let at = spot.at;
    if a <= 0.01 {
        return;
    }
    let fit = bubble_fit(room, spot, seats, portrait, size);
    let max_w = bubble_max(fit, portrait);
    let start: String = words.chars().take(64).collect();
    let mut rows = wrap(&start, max_w - 20.0, size);
    if rows.len() > 2 || words.chars().nth(64).is_some() {
        clip(&mut rows, 2, |s| wrap(s, max_w - 20.0, size));
    }
    let w = rows.iter().map(|r| width(r, size)).fold(0.0, f32::max) + 20.0;
    let h = rows.len() as f32 * size * 1.25 + 14.0;
    let (r, side) = bubble_rect(spot, fit, w, h);
    art::rrect(Rect::new(r.x, r.y + 3.0, r.w, r.h), 12.0, alpha(pal::INK, 0.5 * a));
    art::rrect(r, 12.0, alpha(pal::WHITE, 0.96 * a));
    let tip_x = clampf(at.x, r.x + 14.0, r.right() - 14.0);
    let mid = clampf(at.y, r.y + 10.0, r.bottom() - 10.0);
    let (base, point) = match side {
        Side::Over => (vec2(tip_x - 6.0, r.bottom() - 2.0), vec2(tip_x, r.bottom() + 9.0)),
        Side::Under => (vec2(tip_x - 6.0, r.y + 2.0), vec2(tip_x, r.y - 9.0)),
        Side::Right => (vec2(r.x + 2.0, mid - 6.0), vec2(r.x - 9.0, mid)),
        Side::Left => (vec2(r.right() - 2.0, mid - 6.0), vec2(r.right() + 9.0, mid)),
    };
    art::seg(base, point, 6.0, alpha(pal::WHITE, 0.96 * a));
    for (i, row) in rows.iter().enumerate() {
        put(row, r.x + 10.0, r.y + 7.0 + size * (0.95 + 1.25 * i as f32), size, alpha(pal::INK, a));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ctx(portrait: bool) -> Ctx {
        let size = if portrait { vec2(420.0, 860.0) } else { vec2(1000.0, 520.0) };
        Ctx {
            size,
            portrait,
            mid: size.x / 2.0,
            safe_x: (0.0, size.x),
            top: 0.0,
            button: Rect::new(300.0, 300.0, 60.0, 60.0),
            fun_button: Rect::new(220.0, 300.0, 60.0, 60.0),
            seats: vec![Spot::new(1, vec2(100.0, 100.0), Rect::new(60.0, 60.0, 80.0, 80.0), false, None), Spot::new(2, vec2(200.0, 100.0), Rect::new(160.0, 60.0, 80.0, 80.0), false, None)],
            keep: vec![],
            busy: vec![],
        }
    }

    const STATE: &str = "t=state\nchat=on\nhost=true\nyou=0\nseats.0.kind=human\nseats.0.name=Lan\nseats.1.kind=human\nseats.1.name=Minh\nseats.2.kind=bot\nseats.2.name=ECHO";

    fn tap(p: Vec2) -> Input {
        Input { pointer: p, pointer_pressed: true, pointer_down: true, ..Default::default() }
    }

    fn click(c: &mut Chat, dt: f32, p: Vec2, cx: &Ctx, send: &mut dyn FnMut(ClientMsg) -> bool) {
        c.update(dt, &tap(p), cx, send);
        c.update(0.0, &Input { pointer: p, ..Default::default() }, cx, send);
    }

    #[test]
    fn messages_are_read_shown_as_bubbles_and_kept_in_order() {
        let mut c = Chat::default();
        assert!(!c.receive(STATE));
        assert_eq!(c.mode, Mode::On);
        assert!(c.receive("t=chat\nseat=1\nname=Minh\ntext=Chào cả nhà\nat=0"));
        assert_eq!(c.lines.back().unwrap().text, "Chào cả nhà");
        assert_eq!(c.bubbles[0].0, 1);
        assert_eq!(c.unread, 1);
        assert!(c.receive("t=chat\nseat=1\nname=Minh\ntext=hi \u{202e}你好🦄\nat=0"));
        assert_eq!(c.lines.back().unwrap().text, "hi ");
        assert!(c.receive("t=chatlog\nlines.0.seat=0\nlines.0.name=Lan\nlines.0.text=a\nlines.0.at=0\nlines.1.seat=1\nlines.1.name=Minh\nlines.1.text=b\nlines.1.at=0"));
        assert_eq!(c.lines.iter().map(|l| l.text.as_str()).collect::<Vec<_>>(), ["a", "b"]);
        assert_eq!(c.unread, 2);
    }

    #[test]
    fn chat_emoji_arrive_as_themselves() {
        for sent in ["nice \u{1F602}\u{1F44D}\u{2764}", "hay\u{1F602}qu\u{E1}", "A\u{2660} K\u{2666} \u{2663}\u{2661} \u{110}\u{1EB9}p"] {
            assert_eq!(drawable(sent), sent);
        }
        assert_eq!(drawable("\u{2764}\u{FE0F} \u{1F44D}\u{1F3FD} \u{1F984}\u{200D}ok"), "\u{2764} \u{1F44D} ok");
    }

    #[test]
    fn a_row_splits_into_words_and_emoji() {
        let long: String = "Chào \u{1F642} gg \u{1F44F}\u{1F44F} A\u{2660} ".chars().cycle().take(MAX_CHARS).collect();
        for s in ["Tiến lên miền Nam", "\u{1F602}\u{1F44D}\u{2764}", "gg \u{1F44F}\u{1F44F} ok\u{1F525}", &long, proto::CHAT_EMOJI] {
            let parts = runs(s);
            assert_eq!(parts.iter().map(|p| p.0).collect::<String>(), s);
            for (w, g) in &parts {
                match g {
                    Some(_) => assert_eq!(w.chars().count(), 1, "{w}"),
                    None => assert!(w.chars().all(|c| emoji::glyph(c).is_none()), "{w}"),
                }
            }
        }
        assert_eq!(runs(proto::CHAT_EMOJI).iter().filter(|p| p.1.is_some()).count(), 42);
    }

    #[test]
    fn emoji_take_their_own_width() {
        let one = |s: &str| s.chars().count() as f32;
        let size = 16.0;
        assert!((width_by("ab\u{1F602}", size, one) - (2.0 + emoji::ADVANCE * size)).abs() < 1e-3);
        assert!((width_by(&"\u{1F602}".repeat(3), size, one) - 3.0 * emoji::ADVANCE * size).abs() < 1e-3);
        let (top, bottom) = (-emoji::LIFT - emoji::CELL / 2.0, -emoji::LIFT + emoji::CELL / 2.0);
        assert!(top >= -1.0 && bottom <= 0.25, "{top}..{bottom}");
    }

    #[test]
    fn a_run_of_emoji_wraps_between_emoji() {
        let size = 10.0;
        let measure = |s: &str| width_by(s, size, |w| w.chars().count() as f32 * size * 0.5);
        let joy = "\u{1F602}".repeat(30);
        let rows = wrap_by(&joy, 5.5 * emoji::ADVANCE * size, measure);
        assert_eq!(rows.len(), 6);
        assert!(rows.iter().all(|r| r.chars().count() == 5));
        assert_eq!(rows.concat(), joy);
        assert_eq!(wrap_by("gg \u{1F44F}\u{1F44F} ok", 3.0 * emoji::ADVANCE * size, measure), ["gg", "\u{1F44F}\u{1F44F}", "ok"]);
    }

    #[test]
    fn a_line_the_table_cannot_take_goes_back_to_the_field_with_its_reason() {
        let mut c = Chat::default();
        c.receive(STATE);
        let cx = ctx(true);
        c.update(0.1, &tap(cx.button.center()), &cx, &mut |_| true);
        let long: String = ('a'..='z').cycle().take(MAX_CHARS + 1).collect();
        type_and_send(&long);
        c.update(0.1, &Input::default(), &cx, &mut |_| panic!("nothing is sent"));
        assert_eq!(c.note.map(|n| n.0), Some(S::ChatTooLong));
        assert_eq!(RESTORED.with(|r| r.borrow_mut().take()), Some(long));
        let mut sent = Vec::new();
        type_and_send("ok \u{1F984}");
        c.update(0.1, &Input::default(), &cx, &mut |msg| { sent.push(msg.to_json()); true });
        assert_eq!(sent.len(), 1);
        assert!(c.receive("t=refused\nreason=emoji_unsupported\nfor=chat"));
        assert_eq!(c.note.map(|n| n.0), Some(S::ChatEmoji));
        assert_eq!(RESTORED.with(|r| r.borrow_mut().take()).as_deref(), Some("ok \u{1F984}"));
    }

    #[test]
    fn a_public_table_has_no_chat() {
        let mut c = Chat::default();
        c.receive("t=state\nchat=none\nyou=0");
        assert_eq!(c.mode, Mode::None);
        let cx = ctx(true);
        assert!(!c.update(0.1, &tap(cx.button.center()), &cx, &mut |_| panic!("nothing is sent")));
        assert!(!c.open);
    }

    #[test]
    fn the_panel_sends_what_was_typed_once_per_gap_and_eats_its_refusals() {
        let mut c = Chat::default();
        c.receive(STATE);
        let cx = ctx(true);
        let mut sent = Vec::new();
        assert!(c.update(0.1, &tap(cx.button.center()), &cx, &mut |msg| { sent.push(msg.to_json()); true }));
        assert!(c.open);
        type_and_send("xin chào \"bạn\"");
        c.update(0.1, &Input::default(), &cx, &mut |msg| { sent.push(msg.to_json()); true });
        assert_eq!(sent, [r#"{"t":"chat","text":"xin chào \"bạn\""}"#]);
        type_and_send("again");
        c.update(1.0, &Input::default(), &cx, &mut |msg| { sent.push(msg.to_json()); true });
        assert_eq!(sent.len(), 1);
        c.update(2.5, &Input::default(), &cx, &mut |msg| { sent.push(msg.to_json()); true });
        assert_eq!(sent.len(), 2);
        assert!(!c.receive("t=refused\nreason=too_soon\nfor=play"));
        assert!(c.receive("t=refused\nreason=too_soon\nfor=chat"));
        assert_eq!(c.note.map(|n| n.0), Some(S::ChatSlow));
        assert_eq!(RESTORED.with(|r| r.borrow_mut().take()).as_deref(), Some("again"));
        for (reason, note) in [("busy", S::ChatSlow), ("too_long", S::ChatTooLong), ("empty", S::ChatEmpty), ("emoji_unsupported", S::ChatEmoji), ("chat_off", S::ChatIsOff), ("chat_private_only", S::ChatIsOff), ("not_seated", S::ChatNotSeated)] {
            assert!(c.receive(&format!("t=refused\nreason={reason}\nfor=chat")));
            assert_eq!(c.note.map(|n| n.0), Some(note), "{reason}");
        }
        let l = lay(&cx);
        c.update(3.0, &Input::default(), &cx, &mut |_| true);
        c.update(0.1, &tap(l.toggle.center()), &cx, &mut |msg| { sent.push(msg.to_json()); true });
        assert_eq!(sent.last().unwrap(), r#"{"t":"chatcfg","on":false}"#);
        c.update(0.1, &tap(vec2(2.0, 2.0)), &cx, &mut |_| true);
        assert!(!c.open);
    }

    #[test]
    fn a_muted_player_shows_no_bubble_no_line_no_sticker_and_no_throw() {
        let mut c = Chat::default();
        c.receive(STATE);
        let cx = ctx(false);
        assert!(c.update(0.1, &tap(vec2(100.0, 100.0)), &cx, &mut |_| true));
        assert_eq!(c.menu, Some(1));
        let r = menu_lay(&cx).mute;
        assert!(c.update(0.1, &tap(r.center()), &cx, &mut |_| true));
        assert!(c.is_muted(1, "Minh"));
        c.receive("t=chat\nseat=1\nname=Minh\ntext=spam\nat=0");
        assert!(c.bubbles.is_empty());
        assert_eq!(c.unread, 0);
        c.receive("t=sticker\nseat=1\nid=3");
        c.receive("t=throw\nseat=1\nto=0\nitem=0");
        assert!(c.fun.stickers.is_empty() && c.fun.throws.is_empty());
        c.receive("t=throw\nseat=0\nto=1\nitem=1");
        assert_eq!(c.fun.throws.len(), 1);
        assert!(c.update(0.1, &tap(vec2(200.0, 100.0)), &cx, &mut |_| true));
        assert_eq!(c.menu, Some(2));
        c.update(0.1, &tap(r.center()), &cx, &mut |_| true);
        assert_eq!(c.muted.len(), 1);
        assert_eq!(c.menu, None);
        c.update(0.1, &tap(vec2(100.0, 100.0)), &cx, &mut |_| true);
        c.update(0.1, &tap(r.center()), &cx, &mut |_| true);
        assert!(!c.is_muted(1, "Minh"));
    }

    #[test]
    fn stickers_and_throws_are_sent_by_number_and_paced() {
        let mut c = Chat::default();
        c.receive(&format!("{STATE}\nfun=on"));
        let cx = ctx(true);
        let mut sent = Vec::new();
        assert!(c.update(0.1, &tap(cx.fun_button.center()), &cx, &mut |msg| { sent.push(msg.to_json()); true }));
        let s = sheet_lay(&cx);
        click(&mut c, 0.1, s.cells[6].center(), &cx, &mut |msg| { sent.push(msg.to_json()); true });
        assert_eq!(sent, [r#"{"t":"sticker","id":6}"#]);
        assert!(!c.fun.sheet);
        let m = menu_lay(&cx);
        c.update(0.1, &tap(vec2(100.0, 100.0)), &cx, &mut |_| true);
        c.update(0.1, &tap(m.items[0].center()), &cx, &mut |msg| { sent.push(msg.to_json()); true });
        assert_eq!(sent.len(), 1);
        c.update(3.0, &Input::default(), &cx, &mut |_| true);
        c.update(0.1, &tap(m.items[0].center()), &cx, &mut |msg| { sent.push(msg.to_json()); true });
        assert_eq!(sent[1], r#"{"t":"throw","item":0,"to":1}"#);
        c.update(0.1, &tap(cx.fun_button.center()), &cx, &mut |_| true);
        click(&mut c, 0.1, s.toggle.center(), &cx, &mut |msg| { sent.push(msg.to_json()); true });
        assert_eq!(sent.len(), 2, "the switch waits out the social gap");
        c.update(3.0, &Input::default(), &cx, &mut |_| true);
        click(&mut c, 0.1, s.toggle.center(), &cx, &mut |msg| { sent.push(msg.to_json()); true });
        assert_eq!(sent[2], r#"{"t":"funcfg","on":false}"#);
        c.receive(STATE);
        click(&mut c, 3.0, s.cells[0].center(), &cx, &mut |msg| { sent.push(msg.to_json()); true });
        assert!(sent.len() == 3 && c.fun.sheet, "with stickers off a sticker is not sent and the sheet stays");
        click(&mut c, 0.1, s.reacts[5].center(), &cx, &mut |msg| { sent.push(msg.to_json()); true });
        assert_eq!(sent[3], ClientMsg::React { id: 5 }.to_json());
        assert!(c.receive("t=react\nseat=1\nid=1"));
        assert_eq!(c.fun.reactions, vec![(1, 1, 0.0)]);
        // Poker has six seats: seats 4 and 5 react too.
        assert!(c.receive("t=react\nseat=5\nid=4"));
        assert!(c.fun.reactions.contains(&(5, 4, 0.0)));
        assert!(c.receive("t=react\nseat=6\nid=4"));
        assert!(!c.fun.reactions.iter().any(|r| r.0 == 6));
    }

    #[test]
    fn the_sticker_sheet_and_the_panel_fit_under_the_app_bar_of_a_window() {
        for (w, h, top) in [(320.0, 568.0, 44.0), (360.0, 640.0, 48.0), (390.0, 844.0, 99.0), (844.0, 390.0, 40.0), (667.0, 375.0, 40.0), (740.0, 300.0, 40.0), (568.0, 320.0, 40.0)] {
            let cx = Ctx { size: vec2(w, h), top, ..ctx(h > w) };
            let s = sheet_lay(&cx);
            assert!(s.panel.y >= top && s.panel.bottom() <= h, "{w}x{h}: {:?}", s.panel);
            for r in [s.close, s.toggle].into_iter().chain(s.reacts).chain(s.cells) {
                assert!(r.w >= 44.0 && r.h >= 44.0 && r.y >= top, "{w}x{h}: {r:?}");
            }
            let l = lay(&cx);
            assert!(l.close.y >= top && l.toggle.y >= top && l.panel.bottom() <= h, "{w}x{h}: {:?}", l.panel);
        }
        for (w, h, top) in [(320.0, 568.0, 44.0), (360.0, 640.0, 48.0), (390.0, 844.0, 99.0), (844.0, 390.0, 40.0), (667.0, 375.0, 40.0), (740.0, 300.0, 40.0), (568.0, 320.0, 40.0), (360.0, 380.0, 40.0)] {
            let m = menu_lay(&Ctx { size: vec2(w, h), top, ..ctx(h > w) });
            assert!(m.panel.y >= top && m.panel.bottom() <= h, "{w}x{h}: seat sheet {:?}", m.panel);
            for r in m.items.into_iter().chain([m.mute]) {
                assert!(r.w >= 44.0 && r.h >= 44.0 && r.y >= m.panel.y && r.bottom() <= m.panel.bottom(), "{w}x{h}: seat sheet {r:?} in {:?}", m.panel);
            }
        }
    }

    #[test]
    fn panel_buttons_are_big_enough_in_both_orientations() {
        for (portrait, k) in [(true, 0.93), (false, 0.75)] {
            let size = if portrait { vec2(420.0, 760.0) } else { vec2(940.0, 520.0) };
            let l = lay(&Ctx { size, ..ctx(portrait) });
            let m = menu_lay(&Ctx { size, ..ctx(portrait) });
            let s = sheet_lay(&Ctx { size, ..ctx(portrait) });
            let all = [l.close, l.toggle, l.send, l.field, m.mute, s.close, s.toggle].into_iter().chain(m.items).chain(s.cells);
            for r in all {
                assert!(r.w * k >= 44.0 && r.h * k >= 44.0, "{r:?}");
                assert!(r.x >= 0.0 && r.right() <= size.x && r.y >= 0.0 && r.bottom() <= size.y, "{r:?}");
            }
            for r in m.items {
                assert!(m.panel.contains(r.point()) && m.panel.contains(vec2(r.right(), r.bottom())) && !r.overlaps(&m.mute));
            }
            for r in s.cells.into_iter().chain(s.reacts) {
                assert!(s.panel.contains(vec2(r.right(), r.bottom())), "{r:?}");
                assert!(r.w * k >= 44.0 && r.h * k >= 44.0, "{r:?}");
            }
            assert!(s.panel.bottom() <= size.y, "{:?}", s.panel);
            assert!(l.list.h > 150.0);
        }
        for (w, h) in [(390.0, 844.0), (360.0, 640.0), (768.0, 1024.0), (844.0, 390.0), (667.0, 375.0), (1100.0, 700.0)] {
            let (portrait, bar) = (h > w, crate::hud::Layout::bar(w, h, Default::default()));
            for size in if portrait { [vec2(420.0, 860.0), vec2(420.0, 760.0)] } else { [vec2(1000.0, 520.0), vec2(940.0, 520.0)] } {
                let (f, s) = (bar.field_with(size, false), sheet_lay(&Ctx { size, ..ctx(portrait) }));
                let k = f.w / size.x;
                let all: Vec<Rect> = [s.close, s.toggle].into_iter().chain(s.reacts).chain(s.cells).collect();
                for (i, r) in all.iter().enumerate() {
                    let what = format!("{w}x{h}, field {size}: {r:?}");
                    assert!(r.w * k >= 44.0 && r.h * k >= 44.0, "{what} is {} x {} dp", r.w * k, r.h * k);
                    assert!(s.panel.contains(r.point()) && r.right() <= s.panel.right() && r.bottom() <= s.panel.bottom(), "{what} is off the sheet {:?}", s.panel);
                    assert!(f.y + r.y * k >= bar.hud_h, "{what} reaches the app bar");
                    assert!(all[i + 1..].iter().all(|o| !o.overlaps(r)), "{what} overlaps another");
                }
                assert!(s.panel.x >= 0.0 && s.panel.y >= 0.0 && s.panel.right() <= size.x && (s.panel.bottom() - size.y).abs() < 0.01, "{w}x{h}: {:?}", s.panel);
                for lang in [crate::i18n::Lang::En, crate::i18n::Lang::Vi] {
                    crate::i18n::set_lang(lang);
                    let phrases = (0..crate::tables::REACTIONS).filter_map(|i| fun::reaction_text(i as u8).map(|t| (s.reacts[i], t)));
                    let fits = |text: &str, room: f32| {
                        let need = text.chars().count() as f32 * 0.55 * kit::FLOOR;
                        assert!(need <= room, "{w}x{h}: \"{text}\" needs {need} dp in {room} dp");
                    };
                    for (r, text) in phrases.chain(fun::PHRASES.iter().zip(&s.cells[fun::STICKERS - fun::PHRASES.len()..]).map(|(p, r)| (*r, tr(*p)))) {
                        fits(text, r.w * k - 8.0);
                    }
                    let head = |end: f32| (end - s.panel.x - SHEET_PAD - SHEET_GAP) * k;
                    fits(tr(S::FunTurnOn), s.toggle.w * k - 12.0);
                    fits(tr(S::FunTurnOff), s.toggle.w * k - 12.0);
                    fits(tr(S::FunTitle), head(s.toggle.x));
                    fits(tr(S::FunIsOff), head(s.close.x));
                }
                crate::i18n::set_lang(crate::i18n::Lang::En);
            }
        }
    }

    #[test]
    fn a_sticker_goes_on_release_a_swipe_off_its_tile_sends_nothing_and_a_pause_closes_the_sheet() {
        let mut c = Chat::default();
        c.receive(&format!("{STATE}\nfun=on"));
        let (cx, mut sent) = (ctx(true), Vec::new());
        let s = sheet_lay(&cx);
        let (r, off) = (s.cells[3], s.cells[3].center() - vec2(0.0, s.cells[3].h));
        c.update(0.1, &tap(cx.fun_button.center()), &cx, &mut |_| true);
        c.update(0.1, &tap(r.center()), &cx, &mut |m| { sent.push(m.to_json()); true });
        assert!(sent.is_empty() && c.fun.sheet, "nothing goes on the press");
        c.update(0.1, &Input { pointer: off, pointer_down: true, ..Default::default() }, &cx, &mut |_| true);
        c.update(0.0, &Input { pointer: off, ..Default::default() }, &cx, &mut |m| { sent.push(m.to_json()); true });
        assert!(sent.is_empty() && c.fun.sheet, "a swipe off the tile sends nothing and the sheet stays");
        click(&mut c, 0.1, r.center(), &cx, &mut |m| { sent.push(m.to_json()); true });
        assert_eq!(sent, [ClientMsg::Sticker { id: 3 }.to_json()]);
        c.update(3.0, &tap(cx.fun_button.center()), &cx, &mut |_| true);
        let wide = ctx(false);
        let l = sheet_lay(&wide);
        let p = s.reacts.iter().chain(&s.cells).map(|r| r.center()).find(|p| l.reacts.iter().chain(&l.cells).any(|r| r.contains(*p))).expect("a point on a tile both ways");
        c.update(0.1, &tap(p), &cx, &mut |_| true);
        c.update(0.0, &Input { pointer: p, ..Default::default() }, &wide, &mut |m| { sent.push(m.to_json()); true });
        assert!(sent.len() == 1 && c.fun.sheet, "a press the screen turned under sends nothing");
        c.interrupted();
        assert!(!c.fun.sheet, "the hub's pause sheet closes the sticker sheet");
    }

    #[test]
    fn a_guest_who_becomes_host_at_the_same_table_is_told_and_the_room_s_creator_is_not() {
        let at = |host: bool, table: &str| format!("{}\ntable={table}", STATE.replace("host=true", &format!("host={host}")));
        let mut c = Chat::default();
        c.receive(&at(true, "r-ABCDEFGH"));
        assert_eq!(c.note, None, "the room's creator, on its first state");
        let mut g = Chat::default();
        g.receive(&at(false, "r-ABCDEFGH"));
        g.receive(&at(false, "r-ABCDEFGH"));
        assert_eq!(g.note, None);
        g.receive(&at(true, "r-ABCDEFGH"));
        assert_eq!(g.note.map(|n| n.0), Some(S::ChatHostNow));
        g.note = None;
        g.receive(&at(true, "r-ABCDEFGH"));
        assert_eq!(g.note, None, "told once, not at every state");
        let mut n = Chat::default();
        n.receive(&at(false, "r-ABCDEFGH"));
        n.receive(&at(true, "r-HJKMNPQR"));
        assert_eq!(n.note, None, "the host of another table, on its first state");
    }

    #[test]
    fn the_host_s_toggle_held_while_the_table_turns_stickers_off_sends_nothing() {
        let mut c = Chat::default();
        c.receive(&format!("{STATE}\nfun=on"));
        let (cx, mut sent) = (ctx(true), Vec::new());
        let t = sheet_lay(&cx).toggle.center();
        c.update(0.1, &tap(cx.fun_button.center()), &cx, &mut |_| true);
        c.update(3.0, &tap(t), &cx, &mut |_| true);
        c.receive(STATE);
        c.update(0.0, &Input { pointer: t, ..Default::default() }, &cx, &mut |m| { sent.push(m.to_json()); true });
        assert!(sent.is_empty(), "a press on the toggle is dropped when what it would do changes: {sent:?}");
        c.receive(&format!("{STATE}\nfun=on"));
        click(&mut c, 0.1, t, &cx, &mut |m| { sent.push(m.to_json()); true });
        assert_eq!(sent, [r#"{"t":"funcfg","on":false}"#], "a tap right after the change goes through");
        let mut g = Chat::default();
        g.receive(&format!("{}\nfun=on", STATE.replace("host=true", "host=false")));
        g.update(0.1, &tap(cx.fun_button.center()), &cx, &mut |_| true);
        g.update(3.0, &tap(t), &cx, &mut |_| true);
        g.receive(&format!("{STATE}\nfun=on"));
        g.update(0.0, &Input { pointer: t, ..Default::default() }, &cx, &mut |m| { sent.push(m.to_json()); true });
        assert_eq!(sent.len(), 1, "a guest who becomes host mid-press does not switch stickers: {sent:?}");
    }

    #[test]
    fn every_reaction_and_sticker_on_the_sheet_has_a_drawing() {
        for id in 0..crate::tables::REACTIONS {
            let face = fun::REACT_FACES.get(id).and_then(|&c| emoji::glyph(c));
            assert!(fun::reaction_text(id as u8).is_some() != face.is_some(), "reaction {id}: one phrase or one face");
        }
        let faces = fun::STICKERS - fun::PHRASES.len();
        for id in 0..fun::STICKERS {
            assert_eq!(emoji::sticker(id as u8).is_some(), id < faces, "sticker {id}");
        }
    }

    #[test]
    fn rows_are_kept_only_once_measured() {
        let line = Line { seat: 0, name: String::new(), text: "Tiến lên".into(), stamp: String::new(), rows: RefCell::new(None) };
        let calls = Cell::new(0);
        let cut = |s: &str| {
            calls.set(calls.get() + 1);
            vec![s.to_string()]
        };
        line.rows_by(100.0, 16.0, false, cut);
        line.rows_by(100.0, 16.0, false, cut);
        assert_eq!(calls.get(), 2);
        line.rows_by(100.0, 16.0, true, cut);
        line.rows_by(100.0, 16.0, true, cut);
        assert_eq!(calls.get(), 3);
        line.rows_by(120.0, 16.0, true, cut);
        assert_eq!(calls.get(), 4);
    }

    #[test]
    fn a_cut_line_ends_in_a_mark_the_font_holds_at_every_size() {
        let mut rows = vec!["x".repeat(30), "y".repeat(30)];
        clip(&mut rows, 1, |s| s.chars().collect::<Vec<_>>().chunks(20).map(|c| c.iter().collect()).collect());
        let mark = rows[0].chars().last().unwrap();
        assert!(crate::common::atlas_letters().contains(mark) && EXTRA_CHARS.contains(mark), "{mark}");
    }

    #[test]
    fn one_message_takes_at_most_eight_rows_of_the_panel() {
        let line = |text: String| Line { seat: 0, name: String::new(), text, stamp: String::new(), rows: RefCell::new(None) };
        let cut = |s: &str| s.chars().collect::<Vec<_>>().chunks(20).map(|c| c.iter().collect()).collect::<Vec<String>>();
        let rows = line(drawable(&"\u{1F44F}\u{1F525}".repeat(125))).rows_by(100.0, 16.0, true, cut);
        assert_eq!(rows.len(), PANEL_ROWS);
        assert!(rows[..PANEL_ROWS - 1].iter().all(|r| r.chars().count() == 20));
        assert!(rows[PANEL_ROWS - 1].ends_with('\u{2026}') && rows[PANEL_ROWS - 1].chars().count() <= 20);
        let full = line("x".repeat(20 * PANEL_ROWS)).rows_by(100.0, 16.0, true, cut);
        assert_eq!(full, vec!["x".repeat(20); PANEL_ROWS]);
    }

    #[test]
    fn social_messages_share_one_gap() {
        let mut c = Chat::default();
        c.receive(&format!("{STATE}\nfun=on"));
        let cx = ctx(true);
        let (s, m) = (sheet_lay(&cx), menu_lay(&cx));
        let (mut at, mut next): (Vec<(f32, String)>, usize) = (Vec::new(), 0);
        for frame in 0..30 * 30 {
            let input = match (next % 4, frame % 2) {
                (0, 0) => {
                    c.fun.sheet = true;
                    tap(s.reacts[0].center())
                }
                (0, _) => Input { pointer: s.reacts[0].center(), ..Default::default() },
                (1, 0) => {
                    c.fun.sheet = true;
                    tap(s.cells[1].center())
                }
                (1, _) => Input { pointer: s.cells[1].center(), ..Default::default() },
                (2, 0) => {
                    c.menu = Some(1);
                    tap(m.items[0].center())
                }
                (3, 0) => {
                    c.queued = Some("hi".into());
                    Input::default()
                }
                _ => Input::default(),
            };
            let (now, sent) = (frame as f32 / 30.0, at.len());
            c.update(1.0 / 30.0, &input, &cx, &mut |msg| { at.push((now, msg.to_json())); true });
            next += (at.len() > sent) as usize;
            if frame % 2 == 1 {
                c.fun.sheet = false;
            }
            c.menu = None;
            c.queued = None;
        }
        for kind in ["react", "sticker", "throw", "chat"] {
            assert!(at.iter().any(|x| x.1.contains(&format!("\"t\":\"{kind}\""))), "a {kind} among them: {at:?}");
        }
        for (i, &(t, _)) in at.iter().enumerate() {
            assert!(at[i..].iter().filter(|x| x.0 < t + 10.0).count() <= 4, "at most 4 social messages in any 10 s: {at:?}");
        }
        assert!(at.len() >= 9 && at.iter().any(|x| x.1.contains("\"chat\"")), "one every 3 s, a typed line among them: {at:?}");
    }

    #[test]
    fn a_message_dropped_too_fast_says_wait_and_gives_back_the_line() {
        let mut c = Chat::default();
        c.receive(STATE);
        let cx = ctx(true);
        c.update(0.1, &tap(cx.button.center()), &cx, &mut |_| true);
        type_and_send("chào");
        let mut sent = Vec::new();
        c.update(0.1, &Input::default(), &cx, &mut |msg| { sent.push(msg.to_json()); true });
        assert_eq!(sent.len(), 1);
        assert!(c.receive("t=refused\nreason=too_fast\nfor=chat"));
        assert_eq!(c.note.map(|n| n.0), Some(S::ChatSlow));
        assert_eq!(RESTORED.with(|r| r.borrow_mut().take()).as_deref(), Some("chào"), "the line goes back to the field");
        c.note = None;
        assert!(c.receive("t=refused\nreason=too_fast\nfor=sticker"));
        assert_eq!(c.note.map(|n| n.0), Some(S::ChatSlow));
        c.note = None;
        assert!(!c.receive("t=refused\nreason=too_fast\nfor=start"), "the game reads the rest");
        assert_eq!(c.note.map(|n| n.0), Some(S::ChatSlow), "with the note, by the fun button while the panel is shut");
    }

    #[test]
    fn a_line_the_page_cannot_send_yet_stays_queued() {
        let mut c = Chat::default();
        c.receive(STATE);
        let cx = ctx(true);
        c.update(0.1, &tap(cx.button.center()), &cx, &mut |_| true);
        type_and_send("later");
        c.update(0.1, &Input::default(), &cx, &mut |_| false);
        let mut sent = Vec::new();
        c.update(0.1, &Input::default(), &cx, &mut |msg| {
            sent.push(msg.to_json());
            true
        });
        assert_eq!(sent, [r#"{"t":"chat","text":"later"}"#], "held by the page's budget, not lost");
    }
}
