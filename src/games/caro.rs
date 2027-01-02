//! Cờ caro with a friend: a private room for two at the server's tables
//! (`docs/online-tables.md`, "Games for two"), opened from the hub, by a code
//! or by a link. The server decides every move; the page plays the game again
//! from its moves with the same rules (`crates/boards`).
//!
//! On a board whose squares are smaller than a finger a tap only aims: a
//! stone of pencil on the nearest square, a loupe over the finger while it is
//! down, and the Place button to play it. A mouse, or a large square, plays
//! at once.

use super::{ArcadeGame, Chrome, Input, Stat, Status, TouchControls};
use crate::art::{self, hex, Frame};
use crate::cards_art::pal;
use crate::common::{alpha, clampf, real_dt, text_width};
use crate::i18n::{self, tr, S};
use crate::kit::{self, Kind, Press};
use crate::sound::{self, Sfx};
use crate::tables::{self, Answer, Asked, Conn, InFlight, Join, JsConn, Start};
use crate::theme::ty;
use crate::ui::{Insets, MIN_TARGET};
use crate::{device, table, table_ui};
use boards::caro::{SIDE, SQUARES};
use boards::{Duel, Game, RESIGN};
use macroquad::prelude::*;
use proto::{ClientMsg, DuelResult, DuelView, Fields, Phase, SeatKind};
use std::cell::RefCell;
use std::fmt::Write;

const ID: &str = "caro";
const PAPER: Color = hex(0xf3eddc);
const PAPER_EDGE: Color = hex(0xcfc4a6);
const LINE: Color = hex(0xa9bfd6);
const MARGIN_LINE: Color = hex(0xe2a29a);
const LAST: Color = hex(0xf7dc8a);
const WON: Color = hex(0xbfe3a8);
const PENS: [Color; 2] = [hex(0xc23a33), hex(0x2456a8)];

const PORT: Vec2 = Vec2::new(390.0, 760.0);
const LAND: Vec2 = Vec2::new(844.0, 390.0);
const INK: f32 = 0.12;
const LIVELY: f32 = 0.6;
const SURE: f32 = 3.0;
const START_AFTER: f32 = 1.0;
const ANSWER: f32 = 6.0;
const AGAIN: f32 = 0.35;
const NOTE: f32 = 3.0;
const HINT: f32 = 13.0;
const SECONDS: &str = " · ";
const LOUPE: f32 = 56.0;
const LOUPE_SQUARES: i32 = 3;
const FINGER: f32 = 36.0;
const EDGE: f32 = 6.0;

thread_local! {
    static START: RefCell<Option<Start>> = const { RefCell::new(None) };
}

pub fn open_online(start: Start) {
    START.with(|s| *s.borrow_mut() = Some(start));
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Act {
    Create,
    Code,
    Back,
    Retry,
    Share,
    Leave,
    Start,
    Again,
    Place,
    GiveUp,
}

impl Act {
    fn name(self) -> &'static str {
        match self {
            Act::Create => "create",
            Act::Code => "code",
            Act::Back => "back",
            Act::Retry => "retry",
            Act::Share => "share",
            Act::Leave => "leave",
            Act::Start => "start",
            Act::Again => "again",
            Act::Place => "place",
            Act::GiveUp => "giveup",
        }
    }
}

struct Button {
    act: Act,
    rect: Rect,
    label: S,
    kind: Kind,
    on: bool,
}

#[derive(Clone, Copy, Debug)]
struct Lay {
    size: Vec2,
    area: Rect,
    upright: bool,
    board: Rect,
    seats: [Rect; 2],
    words: Rect,
    side: Rect,
    main: Rect,
}

impl Lay {
    fn new(size: Vec2, inset: Insets) -> Lay {
        let (x0, x1) = (inset.left + 8.0, size.x - inset.right - 8.0);
        let (top, bottom) = (inset.top + table::bar(size) + 4.0, size.y - inset.bottom - 8.0);
        let area = Rect::new(x0, top, x1 - x0, bottom - top);
        let upright = size.y > size.x;
        let two = |r: Rect, left: f32| {
            let w = (r.w - 8.0) * left;
            [Rect::new(r.x, r.y, w, r.h), Rect::new(r.x + w + 8.0, r.y, r.w - w - 8.0, r.h)]
        };
        let (board, seats, words, [side, main]);
        if upright {
            let edge = area.w.min(area.h - 44.0 - 134.0).min(760.0);
            let spare = (area.h - edge - 44.0 - 134.0).max(0.0);
            let grow = (spare / 80.0).min(1.0);
            let rest = (spare - 60.0 * grow).min(280.0);
            let (x, seat) = (area.center().x - edge / 2.0, 44.0 + 12.0 * grow);
            seats = two(Rect::new(x, top + rest * 0.4, edge, seat), 0.5);
            board = Rect::new(x, seats[0].bottom() + 6.0 + rest * 0.05, edge, edge);
            words = Rect::new(x, board.bottom() + 8.0 + rest * 0.15, edge, 60.0 + 36.0 * grow);
            [side, main] = two(Rect::new(x, words.bottom() + 8.0 + rest * 0.15, edge, 52.0 + 12.0 * grow), 0.34);
        } else {
            let edge = area.h.min(area.w - 236.0);
            let w = (area.w - edge - 16.0).min(340.0);
            let x = area.center().x - (edge + 16.0 + w) / 2.0;
            board = Rect::new(x, top + (area.h - edge) / 2.0, edge, edge);
            let px = board.right() + 16.0;
            seats = [Rect::new(px, board.y, w, 40.0), Rect::new(px, board.y + 44.0, w, 40.0)];
            [side, main] = two(Rect::new(px, board.bottom() - 52.0, w, 52.0), 0.38);
            let (from, to) = (seats[1].bottom() + 8.0, side.y - 8.0);
            let h = (to - from).min(200.0);
            words = Rect::new(px, (from + to - h) / 2.0, w, h);
        }
        Lay { size, area, upright, board, seats, words, side, main }
    }

    fn cell(&self) -> f32 {
        self.board.w / SIDE as f32
    }

    fn square(&self, i: i32) -> Rect {
        let (c, n) = (self.cell(), SIDE as i32);
        Rect::new(self.board.x + (i % n) as f32 * c, self.board.y + (i / n) as f32 * c, c, c)
    }

    fn at(&self, p: Vec2) -> Option<i32> {
        let (c, last) = (self.cell(), SIDE as f32 - 1.0);
        let (x, y) = ((p.x - self.board.x) / c, (p.y - self.board.y) / c);
        let on = |v: f32| (-0.3..=last + 1.3).contains(&v);
        (on(x) && on(y)).then(|| clampf(y.floor(), 0.0, last) as i32 * SIDE as i32 + clampf(x.floor(), 0.0, last) as i32)
    }

    fn clock_and_text(&self) -> (Rect, Rect) {
        let w = self.words;
        if w.h >= 130.0 {
            return (Rect::new(w.x, w.y, w.w, w.h * 0.5), Rect::new(w.x, w.y + w.h * 0.5, w.w, w.h * 0.5));
        }
        (Rect::new(self.side.x, w.y, self.side.w, w.h), Rect::new(self.main.x, w.y, self.main.w, w.h))
    }

    fn loupe(&self, p: Vec2, mv: i32) -> Rect {
        let (aimed, n) = (self.square(mv), LOUPE_SQUARES as f32);
        let p = if self.at(p).is_some() { p } else { aimed.center() };
        let side = (self.cell() * 2.0).max(LOUPE) * n;
        let over = (p.y - FINGER).min(aimed.y - EDGE) - side;
        if over >= EDGE {
            return Rect::new(clampf(p.x - side / 2.0, EDGE, self.size.x - EDGE - side), over, side, side);
        }
        let clear = clampf(self.size.x / 2.0 - EDGE - MIN_TARGET * n, 22.0, FINGER);
        let (left, right) = ((p.x - clear).min(aimed.x - EDGE), (p.x + clear).max(aimed.right() + EDGE));
        let on_left = left > self.size.x - right;
        let side = side.min(if on_left { left } else { self.size.x - right } - EDGE);
        let y = clampf(p.y - side / 2.0, EDGE, self.size.y - EDGE - side);
        Rect::new(if on_left { left - side } else { right }, y, side, side)
    }

    fn card(&self) -> Rect {
        let (w, h) = (self.area.w.min(440.0), 216.0f32.min(self.area.h));
        let c = self.area.center();
        Rect::new(c.x - w / 2.0, c.y - h / 2.0 - if self.upright { 40.0f32.min((self.area.h - h) / 2.0) } else { 0.0 }, w, h)
    }
}

#[derive(Clone, Copy)]
struct Sent {
    n: u32,
    ply: usize,
    mv: i32,
    at: f32,
    again: Option<f32>,
}

pub struct Caro {
    lay: Lay,
    conn: Option<Box<dyn Conn>>,
    asked: Option<(Asked, f32)>,
    view: Option<DuelView>,
    duel: Option<Duel>,
    won: Vec<i32>,
    clock: f32,
    heard: f32,
    stirred: f32,
    aim: Option<i32>,
    finger: Option<Vec2>,
    hover: Option<i32>,
    sent: Option<Sent>,
    note: Option<(S, f32)>,
    giving: Option<f32>,
    again: Option<u32>,
    flying: InFlight,
    together: Option<f32>,
    started: bool,
    code: String,
    tried: Option<(Join, String)>,
    sat_again: bool,
    old_page: bool,
    touch: bool,
    taps: Press,
    stone_at: f32,
    warned: f32,
    steer: (i32, i32),
}

impl Default for Caro {
    fn default() -> Self {
        Self::new()
    }
}

fn paper(r: Rect) {
    art::rrect(Rect::new(r.x - 3.0, r.y - 1.0, r.w + 6.0, r.h + 6.0), 7.0, alpha(BLACK, 0.28));
    art::rrect(Rect::new(r.x - 3.0, r.y - 3.0, r.w + 6.0, r.h + 6.0), 7.0, PAPER_EDGE);
    art::rect(r.x, r.y, r.w, r.h, PAPER);
}

fn grid(r: Rect, n: usize) {
    let c = r.w / n as f32;
    for i in 0..=n {
        let d = i as f32 * c;
        let line = if i == 0 || i == n { MARGIN_LINE } else { LINE };
        art::rect(r.x + d - 0.5, r.y, 1.0, r.h, line);
        art::rect(r.x, r.y + d - 0.5, r.w, 1.0, line);
    }
}

fn stone(r: Rect, seat: u8, k: f32, a: f32) {
    let (c, s) = (r.center(), r.w * 0.29);
    let (ink, t) = (alpha(PENS[usize::from(seat.min(1))], a), (r.w * 0.13).max(1.8));
    if seat == 0 {
        let stroke = |from: Vec2, to: Vec2, k: f32| {
            if k > 0.0 {
                art::capsule(c + from * s, c + from * s + (to - from) * s * k.min(1.0), t, ink);
            }
        };
        stroke(vec2(-1.0, -1.0), vec2(1.0, 1.0), k * 2.0);
        stroke(vec2(1.0, -1.0), vec2(-1.0, 1.0), k * 2.0 - 1.0);
    } else {
        let from = -std::f32::consts::FRAC_PI_2;
        Frame::new(c, 0.0, 1.0).arc(0.0, 0.0, s * 1.08, t, from, from + std::f32::consts::TAU * k.min(1.0), ink);
    }
}

/// The hub's row for this game: a corner of a board, its name and a line.
pub fn tile(r: Rect, title: &str, held: bool) {
    let p = crate::theme::CHROME;
    let r = if held { r.offset(vec2(0.0, 2.0)) } else { r };
    kit::surface(r, 18.0, if held { p.s2 } else { p.s1 }, p.line);
    let b = Rect::new(r.x + 14.0, r.center().y - 24.0, 48.0, 48.0);
    paper(b);
    grid(b, 3);
    for (i, seat) in [(0, 1), (2, 0), (4, 0), (6, 0), (5, 1)] {
        stone(Rect::new(b.x + (i % 3) as f32 * 16.0, b.y + (i / 3) as f32 * 16.0, 16.0, 16.0), seat, 1.0, 1.0);
    }
    let (x, room) = (b.right() + 16.0, r.w - 78.0 - 60.0);
    crate::ui::text_fit(title, x, r.y + 32.0, 18.0, room, p.text_hi);
    crate::ui::text_fit(tr(S::CaLine), x, r.y + 53.0, ty::LABEL, room, p.text_mid);
    let d = vec2(r.right() - 32.0, r.center().y);
    art::disc(d, 18.0, p.accent);
    Frame::new(d, 0.0, 1.0).tri((-4.0, -7.0), (-4.0, 7.0), (8.0, 0.0), p.accent_ink);
}

fn say(s: &str, r: Rect, y: f32, size: f32, c: Color) {
    kit::label(s, r.center().x, y, size, r.w - 8.0, 12.0f32.min(size), c, 0.5);
}

fn lines(s: &str, r: Rect, y: f32, size: f32, c: Color) -> f32 {
    let starts = crate::ui::wrap(s, r.w - 32.0, |t| text_width(t, size));
    for (i, &from) in starts.iter().enumerate().take(2) {
        let to = if i == 1 { s.len() } else { starts.get(i + 1).copied().unwrap_or(s.len()) };
        say(s[from..to].trim_end(), Rect::new(r.x + 12.0, r.y, r.w - 24.0, r.h), y + i as f32 * (size + 5.0), size, c);
    }
    y + starts.len().min(2) as f32 * (size + 5.0)
}

impl Caro {
    pub fn new() -> Self {
        Self {
            lay: Lay::new(LAND, Insets::default()),
            conn: None,
            asked: None,
            view: None,
            duel: None,
            won: Vec::new(),
            clock: 0.0,
            heard: 0.0,
            stirred: 0.0,
            aim: None,
            finger: None,
            hover: None,
            sent: None,
            note: None,
            giving: None,
            again: None,
            flying: InFlight::default(),
            together: None,
            started: false,
            code: String::new(),
            tried: None,
            sat_again: false,
            old_page: false,
            touch: device::coarse_pointer(),
            taps: Press::default(),
            stone_at: -1.0,
            warned: 6.0,
            steer: (0, 0),
        }
    }

    fn join(&mut self, how: Join, arg: &str) {
        let (lay, touch, clock) = (self.lay, self.touch, self.clock);
        let mut conn = self.conn.take().unwrap_or_else(|| Box::new(JsConn::new()));
        conn.join(how, arg);
        let code = if how == Join::Code { arg.strip_prefix("caro:").unwrap_or(arg).to_string() } else { String::new() };
        *self = Self { lay, touch, clock, stirred: clock, conn: Some(conn), code, tried: Some((how, arg.to_string())), ..Self::new() };
    }

    fn join_code(&mut self) {
        let arg = format!("caro:{}", self.code);
        self.join(Join::Code, &arg);
    }

    fn retry(&mut self) {
        if !self.code.is_empty() {
            return self.join_code();
        }
        let (how, arg) = self.tried.take().unwrap_or((Join::Again, String::new()));
        self.join(how, &arg);
    }

    fn failed(&self) -> Option<String> {
        self.conn.as_ref().filter(|c| c.status() == tables::Status::Failed && self.asked.is_none() && !self.old_page).map(|c| c.error())
    }

    fn ask(&mut self) {
        let mut conn = self.conn.take().unwrap_or_else(|| Box::new(JsConn::new()));
        self.asked = Some((Asked::duel(conn.as_mut()), self.clock));
        self.conn = Some(conn);
    }

    fn quit(&mut self) {
        if let Some(c) = self.conn.as_mut().filter(|c| c.current()) {
            c.leave();
        }
        let (lay, touch, clock) = (self.lay, self.touch, self.clock);
        *self = Self { lay, touch, clock, stirred: clock, ..Self::new() };
    }

    fn phase(&self) -> Option<Phase> {
        self.view.as_ref().map(|v| v.table.phase)
    }

    fn you(&self) -> Option<u8> {
        self.view.as_ref().and_then(|v| v.table.you)
    }

    fn connected(&self) -> bool {
        self.conn.as_ref().is_some_and(|c| c.status() == tables::Status::Connected)
    }

    fn in_room(&self) -> bool {
        self.view.is_some() && self.asked.is_none() && self.conn.as_ref().is_some_and(|c| c.status().active()) && !self.old_page
    }

    fn playing(&self) -> bool {
        self.in_room() && self.phase() == Some(Phase::Playing) && self.you().is_some()
    }

    fn my_turn(&self) -> bool {
        self.playing() && self.sent.is_none() && self.view.as_ref().and_then(|v| v.hand.as_ref()).is_some_and(|h| h.turn == self.you())
    }

    fn open(&self, mv: i32) -> bool {
        self.duel.as_ref().is_some_and(|d| mv != RESIGN && d.legal(mv)) && self.sent.is_none_or(|s| s.mv != mv)
    }

    fn aims(&self) -> bool {
        self.touch && self.lay.cell() < MIN_TARGET
    }

    fn seconds(&self) -> u32 {
        let left = self.view.as_ref().and_then(|v| v.hand.as_ref()).map_or(0.0, |h| h.turn_left);
        (left - (self.clock - self.heard)).max(0.0).ceil() as u32
    }

    fn other(&self) -> Option<&proto::SeatView> {
        let you = self.you()?;
        self.view.as_ref()?.table.seats.get(usize::from(1 - you.min(1)))
    }

    fn both(&self) -> bool {
        self.view.as_ref().is_some_and(|v| v.table.seats.iter().all(|s| s.kind == SeatKind::Human && s.connected))
    }

    fn host(&self) -> bool {
        self.view.as_ref().is_some_and(|v| v.table.host)
    }

    fn place(&mut self, mv: i32) {
        if !self.my_turn() || !self.connected() || !(mv == RESIGN || self.open(mv)) {
            return;
        }
        let (Some(h), Some(c)) = (self.view.as_ref().and_then(|v| v.hand.as_ref()), self.conn.as_mut()) else { return };
        let ply = h.moves.len();
        c.send(ClientMsg::Act { mv, ply: ply as u32 });
        self.sent = Some(Sent { n: h.n, ply, mv, at: self.clock, again: None });
        self.aim = None;
        self.note = None;
        self.stone_at = self.clock;
        self.stirred = self.clock;
        if mv != RESIGN {
            sound::play(Sfx::Knock);
        }
    }

    fn press(&mut self, act: Act) {
        self.stirred = self.clock;
        match act {
            Act::Create => self.join(Join::Create, "caro:beginner"),
            Act::Code => self.ask(),
            Act::Back => self.quit(),
            Act::Retry => self.retry(),
            Act::Share => {
                if let Some(c) = &mut self.conn {
                    c.share();
                }
            }
            Act::Leave => self.quit(),
            Act::Start | Act::Again => {
                let n = self.view.as_ref().and_then(|v| v.hand.as_ref()).map(|h| h.n);
                let msg = if act == Act::Start { ClientMsg::Start } else { ClientMsg::Again };
                if let Some(c) = &mut self.conn {
                    if self.flying.send(c.as_mut(), msg) && act == Act::Again {
                        self.again = Some(n.unwrap_or(0));
                    }
                }
            }
            Act::Place => {
                if let Some(mv) = self.aim {
                    self.place(mv);
                }
            }
            Act::GiveUp if self.giving.is_some() => {
                self.giving = None;
                self.place(RESIGN);
            }
            Act::GiveUp => self.giving = Some(self.clock),
        }
    }

    fn buttons(&self) -> Vec<Button> {
        let (l, mut out) = (&self.lay, Vec::new());
        let mut add = |act, rect, label, kind, on| out.push(Button { act, rect, label, kind, on });
        let card = l.card();
        let row = Rect::new(card.x + 16.0, card.bottom() - 68.0, card.w - 32.0, 52.0);
        let half = (row.w - 8.0) / 2.0;
        let (left, right) = (Rect::new(row.x, row.y, half, row.h), Rect::new(row.x + half + 8.0, row.y, half, row.h));
        if !self.in_room() {
            if self.conn.is_none() {
                let on = tables::duel_rooms();
                add(Act::Code, left, S::LbCode, Kind::Secondary, on);
                add(Act::Create, right, S::LbCreate, Kind::Primary, on);
                return out;
            }
            match self.failed().as_deref() {
                None | Some("unknown_room" | "not_found" | "wrong_game") => add(Act::Back, row, S::LbBack, Kind::Secondary, true),
                Some(why) => {
                    let sit = why != "unreachable" && !self.code.is_empty();
                    add(Act::Back, left, S::LbBack, Kind::Secondary, true);
                    add(Act::Retry, right, if sit { S::TlSitDown } else { S::LoadRetry }, Kind::Primary, true);
                }
            }
            return out;
        }
        match self.phase() {
            Some(Phase::Playing) => {
                let mine = self.my_turn();
                add(Act::GiveUp, l.side, if self.giving.is_some() { S::CaSure } else { S::CaGiveUp }, Kind::Danger, mine && self.connected());
                if self.aims() {
                    add(Act::Place, l.main, if self.aim.is_some() { S::CaPlace } else { S::CaPick }, Kind::Primary, mine && self.aim.is_some() && self.connected());
                }
            }
            Some(Phase::Results) => {
                let gone = self.other().is_none_or(|s| s.kind != SeatKind::Human);
                let asked = self.again.is_some();
                add(Act::Leave, l.side, S::TlLeave, Kind::Danger, true);
                add(Act::Again, l.main, if asked { S::CaAsked } else if gone { S::CaNewFriend } else { S::CaAgain }, Kind::Primary, !asked && self.connected());
            }
            _ => {
                let start = self.host() && self.both() && self.started;
                add(Act::Leave, left, S::TlLeave, Kind::Danger, true);
                if start {
                    add(Act::Start, right, S::TlStart, Kind::Primary, self.connected());
                } else {
                    add(Act::Share, right, S::CaShare, if self.both() { Kind::Secondary } else { Kind::Primary }, true);
                }
            }
        }
        out
    }

    fn words(&self) -> (String, String, Color) {
        let p = pal();
        let Some(v) = &self.view else { return (String::new(), String::new(), p.text_hi) };
        if !self.connected() {
            return (tr(S::CaBack).into(), String::new(), p.amber);
        }
        if let Some((s, _)) = self.note {
            return (tr(s).into(), String::new(), p.amber);
        }
        let away = self.other().is_some_and(|s| s.kind == SeatKind::Human && !s.connected);
        match v.table.phase {
            Phase::Playing => {
                let secs = self.seconds();
                let pen = tr(S::CaYouAre).replace("{}", if self.you() == Some(0) { "X" } else { "O" });
                if self.sent.is_some() {
                    return (tr(S::CaSending).into(), pen, p.text_mid);
                }
                if self.my_turn() {
                    let hint = match (self.aims(), self.aim) {
                        (true, None) => S::CaAim,
                        (true, Some(_)) => S::CaAimed,
                        _ => S::CaClick,
                    };
                    return (i18n::filled(S::CaMine, &[secs]), tr(hint).into(), if secs <= 5 { p.neg } else { p.accent });
                }
                let hint = if self.aims() { tr(S::CaAhead).into() } else { pen };
                (i18n::filled(if away { S::CaOffline } else { S::CaTheirs }, &[secs]), hint, p.text_mid)
            }
            Phase::Results => {
                let (title, why) = self.ending(v.result.as_ref());
                let wants = self.again.is_none() && self.other().is_some_and(|s| s.ready);
                let c = if title == S::CaWon { p.pos } else { p.text_hi };
                (tr(title).into(), tr(if wants { S::CaWants } else { why }).into(), c)
            }
            _ if self.other().is_none_or(|s| s.kind != SeatKind::Human) => (tr(S::CaWait).into(), tr(S::CaSend).into(), p.text_hi),
            _ if away => (tr(S::CaAway).into(), String::new(), p.text_hi),
            _ if !self.host() => (tr(S::CaHost).into(), String::new(), p.text_hi),
            _ if self.started => (tr(S::CaReadyStart).into(), String::new(), p.text_hi),
            _ => (tr(S::CaBoth).into(), String::new(), p.accent),
        }
    }

    fn ending(&self, r: Option<&DuelResult>) -> (S, S) {
        let Some(r) = r.filter(|r| !r.aborted) else { return (S::CaStopped, S::CaVoid) };
        let mine = r.winner.is_some() && r.winner == self.you();
        let title = match r.winner {
            None => S::CaDraw,
            Some(_) if mine => S::CaWon,
            Some(_) => S::CaLost,
        };
        let why = match (u32::try_from(r.how), mine) {
            (Ok(0), _) => S::CaWhyRow,
            (Ok(1), _) => S::CaWhyFull,
            (Ok(2), true) => S::CaThemUp,
            (Ok(2), false) => S::CaYouUp,
            (Ok(proto::DUEL_LATE), true) => S::CaThemLate,
            (Ok(proto::DUEL_LATE), false) => S::CaYouLate,
            (Ok(proto::DUEL_LEFT), true) => S::CaThemLeft,
            (Ok(proto::DUEL_LEFT), false) => S::CaYouLeft,
            (Ok(proto::DUEL_LONG), _) => S::CaLong,
            _ => S::CaVoid,
        };
        (title, why)
    }

    fn receive(&mut self) {
        for _ in 0..32 {
            let Some(text) = self.conn.as_mut().and_then(|c| c.next()) else { break };
            self.stirred = self.clock;
            let f = Fields::parse(&text);
            match f.str("t") {
                Some("refused") => self.refused(f.str("reason").unwrap_or("").into(), f.str("for")),
                Some("state") => self.take(DuelView::from_fields(&f, ID)),
                _ => {}
            }
        }
    }

    fn refused(&mut self, reason: proto::Refusal, about: Option<&str>) {
        self.flying.refused(reason, about);
        match about {
            Some("act") if reason == proto::Refusal::TooFast => {
                if let Some(s) = &mut self.sent {
                    s.again = Some(self.clock + AGAIN);
                }
            }
            Some("act") if self.sent.take().is_some() => {
                self.note = Some((S::CaRefused, self.clock));
                sound::play(Sfx::Invalid);
            }
            Some("again") if reason != proto::Refusal::Already => self.again = None,
            _ => {}
        }
    }

    fn outdated(&mut self) {
        self.old_page = true;
        if let Some(c) = &mut self.conn {
            c.leave();
        }
    }

    fn take(&mut self, view: Option<DuelView>) {
        let Some(view) = view.filter(|v| v.rules == i64::from(boards::VERSION)) else {
            return self.outdated();
        };
        let (was, turned) = (self.view.take(), self.duel.as_ref().map_or(0, |d| d.moves().len()));
        let same = was.as_ref().and_then(|v| v.hand.as_ref()).zip(view.hand.as_ref()).is_some_and(|(a, b)| a.n == b.n);
        let mine = view.table.you;
        self.heard = self.clock;
        if let Some(code) = &view.table.code {
            self.code.clone_from(code);
        }
        if let Some(h) = &view.hand {
            let Some(duel) = replay(self.duel.take().filter(|_| same), h.first, &h.moves) else {
                return self.outdated();
            };
            let fresh = !same || duel.moves().len() > turned;
            let answered = self.sent.is_some_and(|s| s.n != h.n || s.ply != h.moves.len());
            if fresh && !h.moves.is_empty() && !answered && was.is_some() {
                self.stone_at = self.clock;
                sound::play(Sfx::Knock);
            }
            if answered || view.table.phase != Phase::Playing {
                self.sent = None;
            }
            self.won = duel.result().map_or_else(Vec::new, |e| e.line.iter().map(|&i| i as i32).collect());
            self.duel = Some(duel);
            if !same {
                self.again = None;
                self.giving = None;
                self.aim = None;
                self.started = true;
            }
            if fresh && h.turn.is_some() && h.turn == mine {
                sound::play(Sfx::YourTurn);
                device::vibrate([15, 0, 0]);
            }
        } else {
            self.duel = None;
            self.won.clear();
            self.sent = None;
        }
        let ended = view.table.phase == Phase::Results && was.as_ref().is_some_and(|v| v.table.phase == Phase::Playing);
        if view.table.phase == Phase::Waiting {
            self.again = None;
        }
        self.view = Some(view);
        if self.aim.is_some_and(|mv| !self.open(mv)) {
            self.aim = None;
        }
        if ended {
            self.giving = None;
            self.aim = None;
            let won = self.view.as_ref().and_then(|v| v.result.as_ref()).is_some_and(|r| r.winner.is_some() && r.winner == mine);
            sound::play(if won { Sfx::Win } else { Sfx::Lose });
        }
    }

    fn follow(&mut self) {
        let Some(c) = &self.conn else { return };
        if let Some((asked, at)) = &self.asked {
            match asked.answer(c.as_ref(), self.clock - at) {
                Some(Answer::Joined) => {
                    self.asked = None;
                    self.view = None;
                    self.duel = None;
                    self.started = false;
                    self.code.clear();
                    self.tried = None;
                }
                Some(Answer::Cancelled) => {
                    self.asked = None;
                    if !c.status().active() {
                        self.conn = None;
                    }
                }
                _ => {}
            }
            return;
        }
        if c.status().down() {
            self.sent = None;
            self.again = None;
        }
        if c.status() == tables::Status::Failed && c.error() == "seat_lost" && !self.code.is_empty() && !self.sat_again {
            self.join_code();
            self.sat_again = true;
        }
    }

    fn begin(&mut self) {
        if !(self.in_room() && self.connected() && self.phase() == Some(Phase::Waiting) && self.host() && self.both()) {
            self.together = None;
            return;
        }
        let since = *self.together.get_or_insert(self.clock);
        if !self.started && self.clock - since >= START_AFTER {
            self.started = true;
            self.press(Act::Start);
        }
    }

    fn point(&mut self, input: &Input) {
        self.hover = None;
        if !self.playing() {
            self.finger = None;
            return;
        }
        let at = self.lay.at(input.pointer).filter(|&mv| self.open(mv));
        if input.pointer_pressed && self.lay.at(input.pointer).is_some() {
            self.finger = Some(input.pointer);
            self.giving = None;
        }
        if self.aims() {
            if self.finger.is_some() {
                self.finger = input.pointer_down.then_some(input.pointer);
                if (input.pointer_down || input.pointer_pressed) && self.lay.at(input.pointer).is_some() {
                    if at.is_some() {
                        self.note = None;
                    } else if input.pointer_pressed {
                        self.note = Some((S::CaTaken, self.clock));
                    }
                    self.aim = at;
                }
            }
            return;
        }
        if self.my_turn() && !self.touch {
            self.hover = at;
        }
        if let (Some(from), false) = (self.finger, input.pointer_down) {
            self.finger = None;
            if let Some(mv) = at.filter(|_| at == self.lay.at(from)) {
                self.place(mv);
            }
        }
    }

    fn keys(&mut self, input: &Input) {
        let was = std::mem::replace(&mut self.steer, (input.dx, input.dy));
        if !self.playing() {
            return;
        }
        if (input.dx, input.dy) != (0, 0) && was != self.steer {
            let n = SIDE as i32;
            let (row, column) = self.aim.map_or((n / 2, n / 2), |a| ((a / n + input.dy).clamp(0, n - 1), (a % n + input.dx).clamp(0, n - 1)));
            self.aim = Some(row * n + column);
            self.stirred = self.clock;
        }
        if let (true, Some(mv)) = (input.action_pressed, self.aim) {
            if self.open(mv) {
                self.place(mv);
            } else {
                self.note = Some((S::CaTaken, self.clock));
            }
        }
    }

    fn tick_down(&mut self) {
        let secs = if self.my_turn() { self.seconds() as f32 } else { 6.0 };
        if (1.0..=5.0).contains(&secs) && secs < self.warned {
            sound::play(if secs <= 1.0 { Sfx::TimerLast } else { Sfx::TimerTick });
        }
        self.warned = secs;
    }

    fn cell_ink(&self, i: i32) -> Option<(u8, f32)> {
        let last = self.duel.as_ref().and_then(|d| d.moves().iter().rev().find(|m| **m != RESIGN).copied());
        let drawn = clampf((self.clock - self.stone_at) / INK, 0.0, 1.0);
        if let Some(s) = self.sent.filter(|s| s.mv == i) {
            return self.you().map(|you| (you, if s.at >= self.stone_at { drawn } else { 1.0 }));
        }
        let held = self.duel.as_ref()?.cell(usize::try_from(i).ok()?);
        (held > 0).then(|| (held - 1, if last == Some(i) && self.sent.is_none() { drawn } else { 1.0 }))
    }

    fn draw_square(&self, r: Rect, i: i32) {
        let last = self.duel.as_ref().and_then(|d| d.moves().last()) == Some(&i);
        if self.won.contains(&i) {
            art::rect(r.x + 0.5, r.y + 0.5, r.w - 1.0, r.h - 1.0, WON);
        } else if last && self.sent.is_none() {
            art::rect(r.x + 0.5, r.y + 0.5, r.w - 1.0, r.h - 1.0, LAST);
        }
        if let Some((seat, k)) = self.cell_ink(i) {
            stone(r, seat, k, 1.0);
        }
    }

    fn draw_board(&self) {
        let b = self.lay.board;
        paper(b);
        grid(b, SIDE);
        for i in 0..SQUARES as i32 {
            if self.won.contains(&i) || self.cell_ink(i).is_some() {
                self.draw_square(self.lay.square(i), i);
            }
        }
        if let Some((from, to)) = one_row(&self.won) {
            let (a, z) = (self.lay.square(from).center(), self.lay.square(to).center());
            art::capsule(a, z, (self.lay.cell() * 0.16).max(3.0), alpha(hex(0x2f7d32), 0.75));
        }
        let you = self.you().unwrap_or(0);
        for (mv, a) in [(self.hover, 0.35), (self.aim, 0.6)] {
            let Some(mv) = mv else { continue };
            let r = self.lay.square(mv);
            if self.aim == Some(mv) {
                let (c, line) = (r.center(), alpha(pal().accent_deep, 0.35));
                art::rect(b.x, c.y - 1.0, b.w, 2.0, line);
                art::rect(c.x - 1.0, b.y, 2.0, b.h, line);
                art::rect(r.x, r.y, r.w, r.h, alpha(pal().accent, 0.55));
            }
            if self.open(mv) {
                stone(r, you, 1.0, a);
            }
        }
    }

    fn draw_loupe(&self) {
        let (Some(p), Some(mid), true) = (self.finger, self.finger.and_then(|p| self.lay.at(p)).or(self.aim), self.aims()) else { return };
        let (r, n) = (self.lay.loupe(p, mid), SIDE as i32);
        art::rrect(Rect::new(r.x - 5.0, r.y - 3.0, r.w + 10.0, r.h + 12.0), 16.0, alpha(BLACK, 0.35));
        art::rrect(Rect::new(r.x - 5.0, r.y - 5.0, r.w + 10.0, r.h + 10.0), 16.0, pal().accent);
        art::rect(r.x, r.y, r.w, r.h, hex(0x8d8468));
        let (c, half) = (r.w / LOUPE_SQUARES as f32, LOUPE_SQUARES / 2);
        for dy in -half..=half {
            for dx in -half..=half {
                let (row, column) = (mid / n + dy, mid % n + dx);
                if !(0..n).contains(&row) || !(0..n).contains(&column) {
                    continue;
                }
                let s = Rect::new(r.x + (dx + half) as f32 * c, r.y + (dy + half) as f32 * c, c, c);
                art::rect(s.x, s.y, s.w, s.h, LINE);
                art::rect(s.x + 0.5, s.y + 0.5, s.w - 1.0, s.h - 1.0, PAPER);
                self.draw_square(s, row * n + column);
            }
        }
        let s = Rect::new(r.x + half as f32 * c, r.y + half as f32 * c, c, c);
        art::frame_lines(s, 3.0, if self.aim.is_some() { pal().accent_deep } else { pal().neg });
        if self.aim.is_some() {
            stone(s, self.you().unwrap_or(0), 1.0, 0.7);
        }
    }

    fn draw_seat(&self, r: Rect, seat: u8) {
        let (p, Some(v)) = (pal(), &self.view) else { return };
        let Some(s) = v.table.seats.get(usize::from(seat)) else { return };
        let turn = v.table.phase == Phase::Playing && v.hand.as_ref().is_some_and(|h| h.turn == Some(seat)) && self.sent.is_none();
        kit::surface(r, 12.0, if turn { p.accent_soft } else { p.s1 }, if turn { p.accent } else { p.line });
        let at = vec2(r.x + 22.0, r.center().y);
        let here = s.kind == SeatKind::Human;
        let name = match (here, s.name.is_empty()) {
            (false, _) => tr(S::TlEmptySeat),
            (true, true) => tr(S::TlGuest),
            _ => s.name.as_str(),
        };
        if here {
            table_ui::human(at, 13.0, PENS[usize::from(seat)], name, 0.0, s.connected);
        } else {
            art::ring(at, 12.0, 1.5, p.text_off);
        }
        let pen = Rect::new(r.right() - 32.0, r.center().y - 12.0, 24.0, 24.0);
        art::rrect(pen, 5.0, PAPER);
        stone(pen, seat, 1.0, 1.0);
        let you = Some(seat) == v.table.you;
        let room = pen.x - r.x - 48.0;
        let (y, sub) = (r.center().y, if you { Some(S::You) } else if here && !s.connected { Some(S::TlOfflineTag) } else if here && s.ready { Some(S::TlReadyTag) } else { None });
        kit::label(name, r.x + 42.0, if sub.is_some() { y - 1.0 } else { y + 5.0 }, ty::LABEL, room, 12.0, if here { p.text_hi } else { p.text_low }, 0.0);
        if let Some(s) = sub {
            kit::label(tr(s), r.x + 42.0, y + 14.0, 12.0, room, 12.0, p.text_mid, 0.0);
        }
    }

    fn draw_entry(&self) {
        let (p, r) = (pal(), self.lay.card());
        kit::surface(r, 18.0, p.s1, p.line);
        say(self.title(), r, r.y + 38.0, ty::TITLE, p.text_hi);
        let failed = self.failed().map(|e| tables::error_text(&e));
        let invalid = self.asked.as_ref().zip(self.conn.as_ref()).is_some_and(|((a, at), c)| a.answer(c.as_ref(), self.clock - at) == Some(Answer::Invalid));
        let y = r.y + 66.0;
        match () {
            _ if self.old_page => lines(tr(S::CaOld), r, y, ty::LABEL, p.amber),
            _ if invalid => lines(tables::error_text("unknown_room"), r, y, ty::LABEL, p.amber),
            _ if failed.is_some() => lines(failed.unwrap_or(""), r, y, ty::LABEL, p.amber),
            _ if self.conn.is_some() => lines(tr(S::TlConnecting), r, y, ty::LABEL, p.text_mid),
            _ if !tables::duel_rooms() => lines(tr(S::LbOffline), r, y, ty::LABEL, p.amber),
            _ => {
                let y = lines(tr(S::CaRules), r, y, ty::LABEL, p.text_mid);
                lines(tr(S::CaHow), r, y + 4.0, ty::LABEL, p.text_hi)
            }
        };
    }

    fn draw_waiting(&self) {
        let (p, r) = (pal(), self.lay.card());
        kit::surface(r, 18.0, p.s1, p.line);
        let (first, second, c) = self.words();
        say(&first, r, r.y + 32.0, ty::HEAD, c);
        say(if second.is_empty() { tr(S::TlRoomCode) } else { &second }, r, r.y + 54.0, ty::LABEL, p.text_mid);
        let spot = self.code_spot();
        art::rrect(spot, 12.0, p.s2);
        let spaced: String = self.code.chars().enumerate().flat_map(|(i, ch)| [(i == 4).then_some(' '), Some(ch)]).flatten().collect();
        kit::label(&spaced, spot.center().x, spot.center().y + 13.0, 36.0, spot.w - 24.0, 20.0, p.gold, 0.5);
    }

    fn ticking(&self) -> bool {
        self.playing() && self.connected() && self.note.is_none() && self.sent.is_none()
    }

    fn draw_words(&self) {
        let (p, (first, second, c), (clock, text)) = (pal(), self.words(), self.lay.clock_and_text());
        let (title, r) = match first.split_once(SECONDS).filter(|_| self.ticking()) {
            Some((title, _)) => {
                let size = (clock.h * 0.72).min(64.0);
                kit::label(&self.seconds().to_string(), clock.center().x, clock.center().y + size * 0.36, size, clock.w, 20.0, c, 0.5);
                (title, text)
            }
            None => (first.as_str(), self.lay.words),
        };
        let size = if r.h >= 70.0 { 24.0 } else { 20.0 };
        let hint = if second.is_empty() { 0.0 } else { HINT + 5.0 };
        let y = r.y + (r.h - size - 2.0 * hint).max(0.0) / 2.0 + size * 0.85;
        say(title, r, y, size, c);
        lines(&second, r, y + HINT + 7.0, HINT, p.text_mid);
    }

    fn code_spot(&self) -> Rect {
        let r = self.lay.card();
        Rect::new(r.x + 16.0, r.y + 70.0, r.w - 32.0, r.h - 70.0 - 80.0)
    }

    fn waiting_seats(&self) -> Option<[Rect; 2]> {
        let r = self.lay.card();
        let w = (r.w - 8.0) / 2.0;
        let y = r.y - 52.0;
        (y >= self.lay.area.y).then(|| [Rect::new(r.x, y, w, 44.0), Rect::new(r.x + w + 8.0, y, w, 44.0)])
    }

    fn screen(&self) -> &'static str {
        match self.phase().filter(|_| self.in_room()) {
            None if self.conn.is_none() => "entry",
            None => "joining",
            Some(Phase::Playing) => "playing",
            Some(Phase::Results) => "results",
            Some(_) => "waiting",
        }
    }
}

fn one_row(won: &[i32]) -> Option<(i32, i32)> {
    let (from, to) = (*won.iter().min()?, *won.iter().max()?);
    let n = won.len() as i32 - 1;
    let step = (to - from) / n.max(1);
    (n > 0 && from + step * n == to && won.iter().all(|i| (i - from) % step == 0)).then_some((from, to))
}

fn replay(duel: Option<Duel>, first: u8, moves: &[i32]) -> Option<Duel> {
    let mut duel = duel.filter(|d| moves.starts_with(d.moves())).or_else(|| Duel::new(Game::Caro, first))?;
    for &mv in &moves[duel.moves().len()..] {
        duel.apply(duel.turn(), mv).ok()?;
    }
    Some(duel)
}

impl ArcadeGame for Caro {
    fn id(&self) -> &'static str {
        ID
    }

    fn title(&self) -> &'static str {
        "Cờ caro"
    }

    fn accent(&self) -> Color {
        crate::theme::ACCENT
    }

    fn controls_hint(&self) -> [&'static str; 2] {
        ["Click a square to play", "Five in a row win"]
    }

    fn touch_controls(&self) -> TouchControls {
        TouchControls::Pointer
    }

    fn layout(&mut self, portrait: bool) -> Vec2 {
        self.lay = Lay::new(if portrait { PORT } else { LAND }, Insets::default());
        self.lay.size
    }

    fn layout_fluid(&mut self, size: Vec2, insets: Insets) -> bool {
        self.lay = Lay::new(size, insets);
        true
    }

    fn reset(&mut self) {
        let start = START.with(|s| s.borrow_mut().take());
        if let Some(c) = self.conn.as_mut().filter(|c| c.current()) {
            c.leave();
        }
        let lay = self.lay;
        *self = Self { lay, ..Self::new() };
        match start {
            Some(Start::Room(code)) => self.join(Join::Code, &format!("caro:{code}")),
            Some(Start::Table(id)) => self.join(Join::Resume, &id),
            Some(Start::Create) => self.join(Join::Create, "caro:beginner"),
            Some(Start::Ask) => self.ask(),
            None => {}
        }
    }

    fn update(&mut self, dt: f32, input: &Input) {
        let dt = dt.max(real_dt());
        self.clock += dt;
        self.touch |= input.touch;
        let status = self.conn.as_ref().map(|c| c.status());
        self.taps.feed(dt, input.pointer, input.pointer_pressed, input.pointer_down);
        self.receive();
        self.follow();
        if let Some(c) = &self.conn {
            self.flying.tick(dt, c.as_ref());
        }
        if self.note.is_some_and(|(_, at)| self.clock - at > NOTE) {
            self.note = None;
        }
        if self.giving.is_some_and(|at| self.clock - at > SURE) {
            self.giving = None;
        }
        if self.sent.is_some_and(|s| self.clock - s.at > ANSWER) {
            self.sent = None;
        }
        if let (Some(s), Some(c)) = (&mut self.sent, &mut self.conn) {
            if s.again.take_if(|at| self.clock >= *at).is_some() {
                c.send(ClientMsg::Act { mv: s.mv, ply: s.ply as u32 });
            }
        }
        self.begin();
        self.tick_down();
        let buttons = self.buttons();
        self.taps.track(|p| buttons.iter().any(|b| b.on && b.rect.contains(p)));
        let tapped = buttons.iter().find(|b| b.on && self.taps.tapped(b.rect)).map(|b| b.act);
        match tapped {
            Some(act) => self.press(act),
            None => {
                self.point(input);
                self.keys(input);
            }
        }
        if input.pointer_down || input.pointer_pressed || self.taps.released().is_some() || status != self.conn.as_ref().map(|c| c.status()) {
            self.stirred = self.clock;
        }
    }

    fn draw(&self) {
        sound::hush_music();
        let (p, l) = (pal(), &self.lay);
        art::rect(0.0, 0.0, l.size.x, l.size.y, p.bg);
        match self.phase().filter(|_| self.in_room()) {
            None => self.draw_entry(),
            Some(Phase::Playing | Phase::Results) => {
                let you = self.you().unwrap_or(0);
                for (r, seat) in l.seats.into_iter().zip([you, 1 - you.min(1)]) {
                    self.draw_seat(r, seat);
                }
                self.draw_board();
                self.draw_words();
            }
            Some(_) => {
                for (r, seat) in self.waiting_seats().into_iter().flatten().zip([0, 1]) {
                    self.draw_seat(r, seat);
                }
                self.draw_waiting();
            }
        }
        for b in self.buttons() {
            kit::button(b.rect, tr(b.label), b.kind, b.on, self.taps.depth(b.rect), 1.0);
        }
        self.draw_loupe();
    }

    fn shake(&self) -> Vec2 {
        Vec2::ZERO
    }

    fn preview_height(&self) -> f32 {
        200.0
    }

    fn preview(&self, _t: f32, w: f32) {
        art::rect(0.0, 0.0, w, 200.0, crate::theme::BG);
        let b = Rect::new(w / 2.0 - 84.0, 16.0, 168.0, 168.0);
        paper(b);
        grid(b, 7);
        for (i, seat) in [(9, 1), (16, 0), (17, 1), (24, 0), (25, 1), (32, 0), (30, 1), (40, 0)] {
            stone(Rect::new(b.x + (i % 7) as f32 * 24.0, b.y + (i / 7) as f32 * 24.0, 24.0, 24.0), seat, 1.0, 1.0);
        }
    }

    fn score(&self) -> u32 {
        0
    }

    fn status(&self) -> Status {
        Status::Running
    }

    fn hud_stats(&self, _out: &mut Vec<Stat>) {}

    fn end_reason(&self, _out: &mut String) {}

    fn chrome(&self) -> Chrome {
        Chrome::Table
    }

    fn added(&self) -> u32 {
        super::day(2027, 1, 2)
    }

    fn listed(&self) -> bool {
        tables::duel_rooms()
    }

    fn ranked(&self) -> bool {
        false
    }

    fn interrupted(&mut self) {
        self.taps.cancel();
        self.finger = None;
    }

    fn live_while_paused(&self) -> bool {
        self.conn.is_some()
    }

    fn leave_asks(&self) -> bool {
        self.playing()
    }

    fn keeps_seat(&self) -> bool {
        false
    }

    fn leave_words(&self) -> [S; 3] {
        [S::CaLeaveAsk, S::CaLeaveBody, S::LeaveGo]
    }

    fn left(&mut self) {
        self.quit();
    }

    fn rest(&self) -> f32 {
        if self.clock - self.stirred < LIVELY || self.finger.is_some() || self.sent.is_some_and(|s| s.again.is_some()) {
            return 0.0;
        }
        if self.phase() != Some(Phase::Playing) {
            return 0.5;
        }
        let left = self.view.as_ref().and_then(|v| v.hand.as_ref()).map_or(0.0, |h| h.turn_left - (self.clock - self.heard));
        clampf(left - left.floor() + 0.02, 0.05, 1.0)
    }

    fn bar_line(&self, out: &mut String) -> (u32, Option<i32>) {
        if self.in_room() && !self.code.is_empty() {
            let _ = write!(out, "{} {}", tr(S::BarRoom), self.code);
        }
        (0, None)
    }

    fn targets(&self, out: &mut Vec<(&'static str, Rect)>) {
        out.extend(self.buttons().into_iter().map(|b| (b.act.name(), b.rect)));
        if matches!(self.screen(), "playing" | "results") {
            out.extend([("board", self.lay.board), ("status", self.lay.words)]);
        }
    }

    fn probe(&self, out: &mut String) {
        let hand = self.view.as_ref().and_then(|v| v.hand.as_ref());
        let num = |v: Option<i32>| v.unwrap_or(-1);
        let (first, second, _) = self.words();
        let _ = write!(
            out,
            "{{\"screen\":\"{}\",\"code\":\"{}\",\"you\":{},\"host\":{},\"n\":{},\"ply\":{},\"myTurn\":{},\"aims\":{},\"aim\":{},\"sent\":{},\"won\":{:?},\"loupe\":{},\"resting\":{},\"words\":",
            self.screen(),
            self.code,
            num(self.you().map(i32::from)),
            self.host(),
            hand.map_or(0, |h| h.n),
            hand.map_or(0, |h| h.moves.len()),
            self.my_turn(),
            self.aims(),
            num(self.aim),
            num(self.sent.map(|s| s.mv)),
            self.won,
            self.finger.is_some() && self.aims(),
            self.rest() > 0.0,
        );
        out.push_str(&proto::json_string(&format!("{first} | {second}")));
        out.push('}');
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::common::tests::font_width;
    use crate::i18n::{set_lang, Lang};
    use crate::tables::fake::FakeConn;
    use crate::tables::Status as Net;
    use std::rc::Rc;

    type Fake = Rc<RefCell<FakeConn>>;

    const PHONES: [(f32, f32); 5] = [(360.0, 640.0), (360.0, 740.0), (390.0, 844.0), (412.0, 915.0), (320.0, 568.0)];
    const OTHERS: [(f32, f32); 7] = [(844.0, 390.0), (740.0, 300.0), (667.0, 375.0), (568.0, 320.0), (768.0, 1024.0), (1100.0, 700.0), (1920.0, 1080.0)];
    const DT: f32 = 1.0 / 30.0;

    fn state(phase: &str, you: u8, more: &str) -> String {
        format!("t=state\ngame=caro\nrules={}\nkind=private\ncode=ABCDEFGH\nphase={phase}\nyou={you}\nhost={}\nseats.0.kind=human\nseats.0.name=Lan\nseats.0.connected=true\nseats.1.kind=human\nseats.1.name=Bảo\nseats.1.connected=true\n{more}", boards::VERSION, you == 0)
    }

    fn hand(n: u32, turn: i32, moves: &[i32]) -> String {
        let list: Vec<String> = moves.iter().map(i32::to_string).collect();
        format!("hand.n={n}\nhand.ply={}\nhand.first=0\nhand.turn={turn}\nhand.turnLeft=30000\nhand.moves={}", moves.len(), list.join(","))
    }

    fn room(size: (f32, f32), touch: bool) -> (Caro, Fake) {
        let fake = Fake::default();
        fake.borrow_mut().status = Some(Net::Connected);
        let mut g = Caro::new();
        g.touch = touch;
        g.conn = Some(Box::new(fake.clone()));
        g.layout_fluid(vec2(size.0, size.1), Insets::default());
        (g, fake)
    }

    fn hear(g: &mut Caro, fake: &Fake, text: String) {
        fake.borrow_mut().inbox.push(text);
        g.update(DT, &Input::default());
    }

    fn wait(g: &mut Caro, secs: f32) {
        for _ in 0..(secs / DT).ceil() as u32 {
            g.update(DT, &Input::default());
        }
    }

    fn tap(g: &mut Caro, p: Vec2) {
        g.update(DT, &Input { pointer: p, pointer_pressed: true, pointer_down: true, ..Input::default() });
        g.update(DT, &Input { pointer: p, ..Input::default() });
    }

    fn button(g: &Caro, act: Act) -> Option<Button> {
        g.buttons().into_iter().find(|b| b.act == act)
    }

    fn push(g: &mut Caro, act: Act) {
        let b = button(g, act).unwrap_or_else(|| panic!("no {act:?}"));
        assert!(b.on, "{act:?} is off");
        tap(g, b.rect.center());
    }

    fn acts(fake: &Fake) -> Vec<String> {
        fake.borrow().sent.iter().filter(|m| m.contains("\"act\"")).cloned().collect()
    }

    fn game(size: (f32, f32), touch: bool, you: u8) -> (Caro, Fake) {
        let (mut g, fake) = room(size, touch);
        hear(&mut g, &fake, state("waiting", you, ""));
        hear(&mut g, &fake, state("playing", you, &hand(1, 0, &[])));
        (g, fake)
    }

    #[test]
    fn everything_fits_apart_and_every_button_takes_a_finger_at_every_size() {
        for (w, h) in PHONES.into_iter().chain(OTHERS) {
            for inset in [Insets::default(), Insets { top: 0.0, right: 47.0, bottom: 21.0, left: 47.0 }] {
                if inset.left > 0.0 && h > w {
                    continue;
                }
                let l = Lay::new(vec2(w, h), inset);
                let parts = [l.board, l.seats[0], l.seats[1], l.words, l.side, l.main];
                for (i, a) in parts.iter().enumerate() {
                    assert!(a.x >= l.area.x - 0.01 && a.right() <= l.area.right() + 0.01 && a.y >= l.area.y - 0.01 && a.bottom() <= l.area.bottom() + 0.01, "{w}x{h}: part {i} {a:?} leaves {:?}", l.area);
                    assert!(parts[i + 1..].iter().all(|b| a.intersect(*b).is_none_or(|o| o.w < 0.01 || o.h < 0.01)), "{w}x{h}: part {i} {a:?} meets another");
                }
                let (mut g, fake) = room((w, h), true);
                g.layout_fluid(vec2(w, h), inset);
                for phase in ["", "waiting", "playing", "results"] {
                    if !phase.is_empty() {
                        hear(&mut g, &fake, state(phase, 0, if phase == "waiting" { "" } else { "hand.n=1\nhand.ply=0\nhand.first=0\nhand.turn=0\nhand.moves=" }));
                    }
                    for b in g.buttons() {
                        assert!(b.rect.w >= MIN_TARGET && b.rect.h >= MIN_TARGET && b.rect.y >= l.area.y && b.rect.bottom() <= l.area.bottom() + 0.01, "{w}x{h} {phase}: {:?} {:?}", b.act, b.rect);
                    }
                }
                assert!(g.code_spot().h >= 40.0 && g.lay.card().y >= l.area.y - 0.01);
            }
        }
        for (w, h) in PHONES {
            let l = Lay::new(vec2(w, h), Insets::default());
            assert!(l.board.w >= w - 17.0, "{w}x{h}: the board is as wide as the phone: {}", l.board.w);
        }
    }

    #[test]
    fn a_tap_aims_at_the_square_it_is_in_and_the_loupe_is_never_under_the_finger() {
        for (w, h) in PHONES.into_iter().chain([(844.0, 390.0), (568.0, 320.0), (667.0, 375.0)]) {
            let l = Lay::new(vec2(w, h), Insets::default());
            let b = l.board;
            let off = [vec2(l.main.center().x, b.center().y), l.main.center(), vec2(b.center().x, 0.0), vec2(b.center().x, h), vec2(0.0, 0.0), vec2(w, 0.0), vec2(0.0, h), vec2(w, h)];
            for i in 0..SQUARES as i32 {
                let r = l.square(i);
                for (x, y) in [(0.5, 0.5), (0.05, 0.05), (0.95, 0.05), (0.05, 0.95), (0.95, 0.95)] {
                    let p = vec2(r.x + r.w * x, r.y + r.h * y);
                    assert_eq!(l.at(p), Some(i));
                    let loupe = l.loupe(p, i);
                    let finger = Rect::new(p.x - 20.0, p.y - 20.0, 40.0, 40.0);
                    assert!(!loupe.overlaps(&r) && !loupe.overlaps(&finger), "{w}x{h}: {loupe:?} hides square {i} or is under {p}");
                    assert!(loupe.x >= 5.0 && loupe.right() <= w - 5.0 && loupe.y >= 5.0 && loupe.bottom() <= h - 5.0, "{w}x{h}: {loupe:?} at {p}");
                    let square = loupe.w / LOUPE_SQUARES as f32;
                    assert!(square >= MIN_TARGET - 0.01 && square >= 1.95 * l.cell(), "{w}x{h}: squares of {square} over {}", l.cell());
                }
                for p in off.into_iter().filter(|&p| l.at(p).is_none()) {
                    let loupe = l.loupe(p, i);
                    assert!(!loupe.overlaps(&r) && loupe.w >= LOUPE_SQUARES as f32 * MIN_TARGET - 0.01, "{w}x{h}: {loupe:?} for square {i} with the finger at {p}");
                    assert!(loupe.x >= 5.0 && loupe.right() <= w - 5.0 && loupe.y >= 5.0 && loupe.bottom() <= h - 5.0, "{w}x{h}: {loupe:?} with the finger at {p}");
                }
            }
            assert_eq!(l.at(l.main.center()), None);
        }
    }

    #[test]
    fn a_finger_aims_then_places_and_the_stone_shows_before_the_table_answers() {
        let (mut g, fake) = game((360.0, 740.0), true, 0);
        assert!(g.aims() && g.my_turn() && !button(&g, Act::Place).expect("Place").on);
        let at = |i: i32| g.lay.square(i).center();
        let (first, second) = (at(112), at(113));
        g.update(DT, &Input { pointer: first, pointer_pressed: true, pointer_down: true, ..Input::default() });
        assert!(g.finger.is_some() && g.aim == Some(112), "the loupe is up");
        g.update(DT, &Input { pointer: second, pointer_down: true, ..Input::default() });
        g.update(DT, &Input { pointer: second - vec2(0.0, 2000.0), pointer_down: true, ..Input::default() });
        assert!(g.aim == Some(113) && g.finger.is_some(), "off the board the last aim stays");
        g.update(DT, &Input { pointer: second, ..Input::default() });
        assert_eq!((g.aim, g.finger, acts(&fake).len()), (Some(113), None, 0), "dragged on, and nothing is played yet");
        push(&mut g, Act::Place);
        assert_eq!(acts(&fake), [r#"{"t":"act","move":113,"ply":0}"#]);
        assert_eq!(g.cell_ink(113).map(|c| c.0), Some(0), "drawn at once");
        assert!(!g.my_turn() && button(&g, Act::Place).is_some_and(|b| !b.on));
        tap(&mut g, first);
        assert_eq!(acts(&fake).len(), 1, "one move a turn");
        hear(&mut g, &fake, state("playing", 0, &hand(1, 1, &[113])));
        assert!(g.sent.is_none() && g.cell_ink(113).is_some() && g.aim == Some(112), "aiming ahead stays");
        hear(&mut g, &fake, state("playing", 0, &hand(1, 0, &[113, 112])));
        assert_eq!((g.aim, g.cell_ink(112).map(|c| c.0)), (None, Some(1)), "their stone took the aimed square");
        tap(&mut g, first);
        assert!(g.aim.is_none() && g.note.is_some_and(|n| n.0 == S::CaTaken));
    }

    #[test]
    fn a_refused_move_is_taken_back_and_said() {
        let (mut g, fake) = game((1100.0, 700.0), false, 0);
        let p = g.lay.square(7).center();
        tap(&mut g, p);
        assert_eq!(acts(&fake), [r#"{"t":"act","move":7,"ply":0}"#], "a click plays at once");
        hear(&mut g, &fake, "t=refused\nreason=not_your_turn\nfor=act".into());
        assert!(g.sent.is_none() && g.cell_ink(7).is_none() && g.words().0 == tr(S::CaRefused));
        tap(&mut g, p);
        assert_eq!(acts(&fake).len(), 2);
        fake.borrow_mut().status = Some(Net::Reconnecting);
        g.update(DT, &Input::default());
        assert!(g.cell_ink(7).is_none() && g.words().0 == tr(S::CaBack), "a dropped line says so and forgets the move");
        fake.borrow_mut().status = Some(Net::Connected);
        hear(&mut g, &fake, state("playing", 0, &hand(1, 1, &[7])));
        assert!(g.cell_ink(7).is_some(), "the table had it");
    }

    #[test]
    fn a_move_that_came_too_soon_stays_on_the_board_and_goes_again_by_itself() {
        let (mut g, fake) = game((1100.0, 700.0), false, 0);
        let p = g.lay.square(7).center();
        tap(&mut g, p);
        hear(&mut g, &fake, "t=refused\nreason=too_fast\nfor=act".into());
        assert!(g.cell_ink(7).is_some() && g.note.is_none() && acts(&fake).len() == 1);
        wait(&mut g, AGAIN + 0.1);
        assert_eq!(acts(&fake), [r#"{"t":"act","move":7,"ply":0}"#; 2]);
        wait(&mut g, 1.0);
        assert_eq!(acts(&fake).len(), 2, "once for each refusal");
    }

    #[test]
    fn a_click_that_slides_off_its_square_or_lands_on_a_stone_plays_nothing() {
        let (mut g, fake) = game((1100.0, 700.0), false, 0);
        hear(&mut g, &fake, state("playing", 0, &hand(1, 0, &[0, 1])));
        let (a, b, taken) = (g.lay.square(40).center(), g.lay.square(41).center(), g.lay.square(1).center());
        g.update(DT, &Input { pointer: a, pointer_pressed: true, pointer_down: true, ..Input::default() });
        g.update(DT, &Input { pointer: b, ..Input::default() });
        tap(&mut g, taken);
        assert!(acts(&fake).is_empty());
        g.update(DT, &Input { pointer: a, ..Input::default() });
        assert_eq!(g.hover, Some(40), "the mouse shows where the stone would go");
    }

    #[test]
    fn the_host_s_page_starts_the_first_game_once_and_says_what_it_waits_for() {
        set_lang(Lang::En);
        let (mut g, fake) = room((360.0, 740.0), true);
        let alone = state("waiting", 0, "").replace("seats.1.kind=human", "seats.1.kind=empty").replace("seats.1.connected=true\n", "");
        hear(&mut g, &fake, alone);
        assert_eq!((g.words().0.as_str(), g.code.as_str(), g.screen()), ("Waiting for your friend…", "ABCDEFGH", "waiting"));
        push(&mut g, Act::Share);
        assert_eq!(fake.borrow().shared, 1);
        wait(&mut g, 5.0);
        assert!(fake.borrow().sent.is_empty(), "nobody to play with");
        hear(&mut g, &fake, state("waiting", 0, ""));
        assert_eq!(g.words().0, tr(S::CaBoth));
        wait(&mut g, START_AFTER + 1.0);
        assert_eq!(fake.borrow().sent, [r#"{"t":"start"}"#]);
        wait(&mut g, 4.0);
        assert_eq!(fake.borrow().sent.len(), 1, "once: after that the button is there");
        push(&mut g, Act::Start);
        assert_eq!(fake.borrow().sent.len(), 2);
        let (mut guest, other) = room((360.0, 740.0), true);
        hear(&mut guest, &other, state("waiting", 1, ""));
        wait(&mut guest, 5.0);
        assert!(other.borrow().sent.is_empty() && button(&guest, Act::Start).is_none() && guest.words().0 == tr(S::CaHost));
    }

    #[test]
    fn every_ending_says_who_won_and_why() {
        set_lang(Lang::En);
        let moves = [112, 0, 113, 2, 114, 4, 115, 6, 116];
        for (winner, how, mine, theirs) in [
            (0, 0, "You win! | Five in a row", "You lose | Five in a row"),
            (-1, 1, "A draw | The board is full", "A draw | The board is full"),
            (0, 2, "You win! | They gave up", "You lose | You gave up"),
            (0, 16, "You win! | Their time ran out", "You lose | Your time ran out"),
            (0, 17, "You win! | They left the room", "You lose | You left the room"),
            (-1, 18, "A draw | 20 minutes are up", "A draw | 20 minutes are up"),
        ] {
            for (you, want) in [(0, mine), (1, theirs)] {
                let (mut g, fake) = game((390.0, 844.0), true, you);
                hear(&mut g, &fake, state("results", you, &format!("{}\nresult.winner={winner}\nresult.how={how}", hand(1, -1, &moves))));
                let (a, b, _) = g.words();
                assert_eq!(format!("{a} | {b}"), want, "{how}");
                let mut line = g.won.clone();
                line.sort_unstable();
                assert_eq!(line, [112, 113, 114, 115, 116], "the row is marked");
            }
        }
        let (mut g, fake) = game((390.0, 844.0), true, 0);
        hear(&mut g, &fake, state("results", 0, "result.winner=-1\nresult.how=-1\nresult.aborted=abandoned"));
        assert_eq!(g.words().0, tr(S::CaStopped));
    }

    #[test]
    fn playing_again_asks_once_and_says_what_the_other_wants() {
        let (mut g, fake) = game((390.0, 844.0), true, 0);
        let end = |ready: &str| state("results", 0, &format!("{}\nresult.winner=1\nresult.how=16\n{ready}", hand(1, -1, &[112])));
        hear(&mut g, &fake, end("seats.1.ready=true"));
        assert_eq!(g.words().1, tr(S::CaWants));
        push(&mut g, Act::Again);
        assert_eq!(fake.borrow().sent.last().map(String::as_str), Some(r#"{"t":"again"}"#));
        assert!(button(&g, Act::Again).is_some_and(|b| !b.on && b.label == S::CaAsked));
        hear(&mut g, &fake, state("playing", 0, &hand(2, 1, &[])));
        assert!(g.again.is_none() && g.won.is_empty() && g.cell_ink(112).is_none(), "a clean board");
    }

    #[test]
    fn giving_up_takes_two_taps_and_leaving_a_game_warns_first() {
        let (mut g, fake) = game((390.0, 844.0), true, 0);
        push(&mut g, Act::GiveUp);
        assert!(acts(&fake).is_empty() && button(&g, Act::GiveUp).is_some_and(|b| b.label == S::CaSure));
        wait(&mut g, SURE + 0.1);
        push(&mut g, Act::GiveUp);
        assert!(acts(&fake).is_empty(), "the first tap was too long ago");
        push(&mut g, Act::GiveUp);
        assert_eq!(acts(&fake), [r#"{"t":"act","move":-1,"ply":0}"#]);
        assert!(g.leave_asks() && !g.keeps_seat());
        g.left();
        assert!(fake.borrow().left && g.conn.is_none() && g.screen() == "entry");
    }

    #[test]
    fn a_seat_given_up_while_the_page_was_away_is_taken_again_by_the_code_once() {
        let (mut g, fake) = room((390.0, 844.0), true);
        hear(&mut g, &fake, state("waiting", 0, ""));
        let lose = |fake: &Fake| {
            let mut c = fake.borrow_mut();
            c.status = Some(Net::Failed);
            c.error = "seat_lost".into();
        };
        lose(&fake);
        g.update(DT, &Input::default());
        assert_eq!(fake.borrow().joins, [(Join::Code, "caro:ABCDEFGH".to_string())]);
        lose(&fake);
        wait(&mut g, 1.0);
        assert_eq!(fake.borrow().joins.len(), 1);
        assert_eq!(button(&g, Act::Retry).map(|b| b.label), Some(S::TlSitDown));
        push(&mut g, Act::Retry);
        assert_eq!(fake.borrow().joins.len(), 2);
    }

    #[test]
    fn a_table_of_other_rules_or_moves_that_do_not_replay_ask_for_a_new_page() {
        for bad in [state("playing", 0, &hand(1, 0, &[])).replace("rules=1", "rules=2"), state("playing", 0, &hand(1, 0, &[5, 5])), state("playing", 0, &hand(1, 0, &[900]))] {
            let (mut g, fake) = room((390.0, 844.0), true);
            hear(&mut g, &fake, bad);
            assert!(g.old_page && g.screen() != "playing" && g.buttons().iter().all(|b| b.act == Act::Back));
            assert!(fake.borrow().left, "the seat is given up");
        }
    }

    #[test]
    fn what_failed_is_tried_again_and_a_link_keeps_its_code() {
        let code = (Join::Code, "caro:ABCDEFGH".to_string());
        for (how, arg, error, label, again) in [
            (Join::Create, "caro:beginner", "unreachable", S::LoadRetry, (Join::Create, "caro:beginner".to_string())),
            (Join::Resume, "r-1", "unreachable", S::LoadRetry, (Join::Resume, "r-1".to_string())),
            (Join::Code, "caro:ABCDEFGH", "unreachable", S::LoadRetry, code.clone()),
            (Join::Code, "caro:ABCDEFGH", "table_full", S::TlSitDown, code.clone()),
        ] {
            let (mut g, fake) = room((390.0, 844.0), true);
            g.join(how, arg);
            assert!(button(&g, Act::Retry).is_none(), "still joining");
            for tries in 1..3 {
                fake.borrow_mut().status = Some(Net::Failed);
                fake.borrow_mut().error = error.into();
                g.update(DT, &Input::default());
                assert_eq!(button(&g, Act::Retry).map(|b| b.label), Some(label), "{error}");
                push(&mut g, Act::Retry);
                assert_eq!((fake.borrow().joins.len(), fake.borrow().joins.last()), (tries + 1, Some(&again)));
            }
            fake.borrow_mut().status = Some(Net::Failed);
            fake.borrow_mut().error = "unknown_room".into();
            g.update(DT, &Input::default());
            assert!(button(&g, Act::Retry).is_none(), "no such room: nothing to try again");
        }
        let (mut g, fake) = room((390.0, 844.0), true);
        fake.borrow_mut().code = Some("ABCDEFGH".into());
        g.ask();
        wait(&mut g, 0.1);
        fake.borrow_mut().status = Some(Net::Failed);
        fake.borrow_mut().error = "unreachable".into();
        g.update(DT, &Input::default());
        push(&mut g, Act::Retry);
        assert_eq!(fake.borrow().joins.last().map(|j| j.0), Some(Join::Again), "a typed code: the page knows it");
    }

    #[test]
    fn a_finger_on_a_laptop_s_screen_aims_from_its_first_touch() {
        let (mut g, fake) = game((568.0, 320.0), false, 0);
        let p = g.lay.square(7).center();
        g.update(DT, &Input { pointer: p, pointer_pressed: true, pointer_down: true, touch: true, ..Input::default() });
        g.update(DT, &Input { pointer: p, touch: true, ..Input::default() });
        assert!(g.aims() && g.aim == Some(7) && acts(&fake).is_empty());
    }

    #[test]
    fn one_row_is_struck_through_however_long_and_two_are_not() {
        for (won, want) in [
            (vec![114, 112, 113, 116, 115], Some((112, 116))),
            ((0..9).map(|i| 16 * i).collect(), Some((0, 128))),
            ((0..9).collect(), Some((0, 8))),
            (vec![112, 111, 110, 113, 114, 97, 82, 127, 142], None),
            (vec![], None),
        ] {
            assert_eq!(one_row(&won), want, "{won:?}");
        }
    }

    #[test]
    fn the_page_rests_between_seconds_and_wakes_for_what_happens() {
        let (mut g, fake) = game((390.0, 844.0), true, 0);
        assert_eq!(g.rest(), 0.0, "a game has just begun");
        wait(&mut g, LIVELY + 0.1);
        assert!(g.rest() > 0.0 && g.rest() <= 1.0);
        let p = g.lay.square(30).center();
        g.update(DT, &Input { pointer: p, pointer_pressed: true, pointer_down: true, ..Input::default() });
        assert_eq!(g.rest(), 0.0);
        g.update(DT, &Input { pointer: p, ..Input::default() });
        wait(&mut g, LIVELY + 0.1);
        assert!(g.rest() > 0.0, "an aimed stone stands still");
        hear(&mut g, &fake, state("playing", 0, &hand(1, 0, &[1, 2])));
        assert_eq!(g.rest(), 0.0);
        let before = g.seconds();
        g.clock += 2.5;
        assert_eq!(g.seconds(), before - 2, "the seconds follow the clock, not the frames");
    }

    #[test]
    fn a_code_prompt_cancelled_leaves_the_entry_and_a_code_joins_its_room() {
        let (mut g, fake) = room((390.0, 844.0), true);
        fake.borrow_mut().status = Some(Net::Idle);
        g.ask();
        wait(&mut g, 0.1);
        assert_eq!(g.screen(), "entry");
        let (mut g, fake) = room((390.0, 844.0), true);
        fake.borrow_mut().code = Some("ABCDEFGH".into());
        g.ask();
        wait(&mut g, 0.1);
        assert_eq!((g.screen(), fake.borrow().joins.len()), ("joining", 1));
        assert_eq!(fake.borrow().joins[0], (Join::Code, "caro:ABCDEFGH".to_string()));
    }

    #[test]
    fn every_word_fits_the_smallest_phone_in_both_languages() {
        let l = Lay::new(vec2(320.0, 568.0), Insets::default());
        let half = (l.card().w - 40.0) / 2.0;
        for lang in [Lang::En, Lang::Vi] {
            set_lang(lang);
            let fits = |s: S, room: f32| font_width(kit::pick(tr(s), room, kit::FLOOR, font_width), kit::FLOOR) <= room + 0.5;
            for s in [S::CaPlace, S::CaPick, S::CaAgain, S::CaAsked, S::CaNewFriend] {
                assert!(fits(s, l.main.w - 12.0), "{lang:?} {s:?}");
            }
            for s in [S::CaGiveUp, S::CaSure, S::TlLeave] {
                assert!(fits(s, l.side.w - 12.0), "{lang:?} {s:?}");
            }
            for s in [S::LbCreate, S::LbCode, S::CaShare, S::TlStart, S::TlSitDown] {
                assert!(fits(s, half - 12.0), "{lang:?} {s:?}");
            }
            let (_, text) = l.clock_and_text();
            for s in [S::CaAim, S::CaAimed, S::CaClick, S::CaAhead] {
                assert!(crate::ui::wrap(tr(s), text.w - 32.0, |t| font_width(t, HINT)).len() <= 2, "{lang:?} {s:?}");
            }
            for s in [S::CaSend, S::CaWants, S::CaLong, S::CaRefused, S::CaBack, S::CaAway, S::CaReadyStart, S::CaYouLeft] {
                assert!(font_width(tr(s), 12.0) <= l.words.w - 8.0, "{lang:?} {s:?}");
            }
            for s in [S::CaMine, S::CaTheirs, S::CaOffline] {
                let title = tr(s).split_once(SECONDS).expect("the seconds come last").0;
                assert!(font_width(title, 14.0) <= text.w - 8.0, "{lang:?} {s:?}");
            }
        }
        set_lang(Lang::En);
    }
}
