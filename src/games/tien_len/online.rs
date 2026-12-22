//! Tiến lên at an online table: the screens and the input, on top of the
//! offline game's drawing. The table on the server is the authority
//! (`server/src/tables/table.ts`); this page shows what it is told
//! ([`TienLenView`], read by `proto`) and sends moves.
//!
//! To draw a hand it builds a local copy of the table (`mirror`) from the
//! view, turned so that this player sits at the bottom (seat 0), with
//! stand-in cards for the others' hands (only their number is known: the
//! server never sends another player's cards). The offline drawing of cards,
//! the pile and the hand then works unchanged.
//!
//! Screens: the online lobby (quick join by room, create a private room,
//! enter a code), joining, the table (waiting for players, the hand, the
//! results with PLAY AGAIN), and an error card.

use super::*;
use crate::table_ui;
use crate::tables::{self, error_text, Conn, Join, JsConn, SetupKey, Status as CStatus};
use cards::card::FULL_DECK;
use cards::tien_len::{classify, Breakdown, Trick};
use proto::{ClientMsg, Fields, HandView, LastMove, Phase as TPhase, SeatKind, SeatView, TienLenView};

#[derive(Clone, Debug, PartialEq)]
pub(super) enum Screen {
    Lobby,
    Joining,
    Table,
    Error(String),
}

pub(super) struct Online {
    conn: Box<dyn Conn>,
    pub(super) screen: Screen,
    /// The room picked in the online lobby (0 beginner, 1 standard, 2 masters).
    pick: usize,
    pub(super) view: Option<TienLenView>,
    /// The hand and move last shown: (hand number, plies).
    shown: Option<(u32, u32)>,
    /// Seconds left for the seat to move, counted down here between messages.
    timer: f32,
    timer_total: f32,
    starts_in: Option<f32>,
    /// The auto-finish choice last sent to the table.
    auto_sent: Option<bool>,
    /// A move was sent at this ply; nothing more is sent until the table answers.
    sent: Option<u32>,
    /// Since the results came.
    result_age: f32,
    age: f32,
    /// Text chat in a private room (src/chat.rs).
    pub(super) chat: crate::chat::Chat,
    /// The rules sheet is open (anyone may read it; the host changes it).
    rules_open: bool,
    host_setup: tables::HostSetup,
    flying: tables::InFlight,
    sit_refused: Option<&'static str>,
    again_at: Option<f32>,
    asked: Option<tables::Asked>,
    from_picker: bool,
}

thread_local! {
    /// Where to go when the game next starts: a shared room, or a table to return to.
    static START: std::cell::RefCell<Option<tables::Start>> = const { std::cell::RefCell::new(None) };
}

/// Asks the game to open this online table when it starts (see `main`).
pub fn open_online(start: tables::Start) {
    START.with(|s| *s.borrow_mut() = Some(start));
}

fn take_pending() -> Option<tables::Start> {
    START.with(|s| s.borrow_mut().take())
}

/// Whether the page has a server for online tables.
pub(super) fn available() -> bool {
    tables::available()
}

const ROOM_IDS: [&str; 3] = ["beginner", "standard", "masters"];

// --- Layout --------------------------------------------------------------------

struct Lay {
    rooms: [Rect; 3],
    /// The RULES button in the waiting room, and the rules sheet with its CLOSE button.
    rules: Rect,
    sheet: Rect,
    close: Rect,
    quick: Rect,
    create: Rect,
    code: Rect,
    back: Rect,
    note_y: f32,
    panel: Rect,
    share: Rect,
    start: Rect,
    leave: Rect,
    /// The host's practice points stepper in the waiting room: - and +.
    less: Rect,
    more: Rect,
}

/// Baseline of the waiting room's status line, near the panel's foot.
fn waiting_status_y(l: &Lay) -> f32 {
    l.panel.bottom() - 16.0
}

fn lay(portrait: bool) -> Lay {
    if portrait {
        Lay {
            rooms: std::array::from_fn(|i| Rect::new(20.0, 120.0 + i as f32 * 118.0, 380.0, 104.0)),
            rules: Rect::new(250.0, 790.0, 150.0, 56.0),
            sheet: Rect::new(20.0, 140.0, 380.0, 500.0),
            close: Rect::new(140.0, 656.0, 140.0, 50.0),
            quick: Rect::new(20.0, 490.0, 380.0, 64.0),
            create: Rect::new(20.0, 566.0, 185.0, 60.0),
            code: Rect::new(215.0, 566.0, 185.0, 60.0),
            back: Rect::new(20.0, 770.0, 150.0, 56.0),
            note_y: 690.0,
            panel: Rect::new(30.0, 330.0, 360.0, 260.0),
            share: Rect::new(44.0, 460.0, 160.0, 58.0),
            start: Rect::new(216.0, 460.0, 160.0, 58.0),
            leave: Rect::new(20.0, 790.0, 150.0, 56.0),
            less: Rect::new(70.0, 592.0, 48.0, 48.0),
            more: Rect::new(302.0, 592.0, 48.0, 48.0),
        }
    } else {
        Lay {
            rooms: std::array::from_fn(|i| Rect::new(110.0 + i as f32 * 270.0, 104.0, 240.0, 160.0)),
            rules: Rect::new(790.0, 444.0, 180.0, 56.0),
            sheet: Rect::new(270.0, 20.0, 460.0, 420.0),
            close: Rect::new(430.0, 452.0, 140.0, 50.0),
            quick: Rect::new(110.0, 296.0, 240.0, 64.0),
            create: Rect::new(380.0, 296.0, 240.0, 64.0),
            code: Rect::new(650.0, 296.0, 240.0, 64.0),
            back: Rect::new(30.0, 444.0, 160.0, 56.0),
            note_y: 410.0,
            panel: Rect::new(290.0, 172.0, 420.0, 250.0),
            share: Rect::new(316.0, 296.0, 176.0, 58.0),
            start: Rect::new(508.0, 296.0, 176.0, 58.0),
            leave: Rect::new(30.0, 444.0, 160.0, 56.0),
            less: Rect::new(22.0, 316.0, 48.0, 48.0),
            more: Rect::new(222.0, 316.0, 48.0, 48.0),
        }
    }
}

impl Online {
    pub(super) fn seated_at_play(&self) -> bool {
        self.screen == Screen::Table && self.view.as_ref().is_some_and(|v| v.table.phase == TPhase::Playing && v.hand.is_some() && v.table.you.is_some())
    }

    pub(super) fn hand_on(&self) -> bool {
        self.view.as_ref().is_some_and(|v| v.table.phase == TPhase::Playing)
    }

    pub(super) fn on_table(&self) -> bool {
        self.screen == Screen::Table && self.view.as_ref().is_some_and(|v| v.table.phase != TPhase::Waiting)
    }

    pub(super) fn context(&self, h: &mut impl std::hash::Hasher) {
        use std::hash::Hash;
        std::mem::discriminant(&self.screen).hash(h);
        if let Some(v) = &self.view {
            (v.table.phase as u8, v.table.you, v.result.as_ref().map(|r| r.n), v.hand.as_ref().map(|x| (x.n, x.ply, x.turn))).hash(h);
            (self.host_setup.value(SetupKey::Practice, v.points.into()), self.host_setup.value(SetupKey::Rules, v.rules.into())).hash(h);
            for (i, s) in v.table.seats.iter().enumerate() {
                (s.kind as u8, self.host_setup.value(SetupKey::Seat(i as u8), seat_value(s)), &s.name).hash(h);
            }
        }
    }

    pub(super) fn new(conn: Box<dyn Conn>, pick: usize) -> Online {
        Online {
            conn,
            screen: Screen::Lobby,
            pick: pick.min(2),
            view: None,
            shown: None,
            timer: 0.0,
            timer_total: 0.0,
            starts_in: None,
            auto_sent: None,
            sent: None,
            result_age: 0.0,
            age: 0.0,
            rules_open: false,
            host_setup: tables::HostSetup::default(),
            flying: tables::InFlight::default(),
            sit_refused: None,
            again_at: None,
            asked: None,
            from_picker: false,
            chat: crate::chat::Chat::default(),
        }
    }

    pub(super) fn drop_table(&mut self) {
        if self.conn.current() {
            self.conn.leave();
        }
    }

    pub(super) fn asking(&self) -> bool {
        self.asked.is_some()
    }

    fn ready(&self, v: &TienLenView) -> bool {
        v.table.you.is_some_and(|y| v.table.seats[y as usize].ready) || self.again_at.is_some_and(|a| self.age - a < AGAIN_WAIT)
    }

    /// A seat's name, by local seat (turned so this player is 0).
    pub(super) fn label_of(&self, local: u8) -> String {
        let Some(v) = &self.view else { return String::new() };
        let s = self.server_seat(local) as usize;
        let seat = &v.table.seats[s];
        if seat.name.is_empty() {
            format!("{} {}", tr(S::TlGuest), s + 1)
        } else {
            seat.name.clone()
        }
    }

    /// Joining, at a table, or trying to get back to it, on the page's
    /// socket.
    pub(super) fn active(&self) -> bool {
        self.conn.status().active() && self.conn.current()
    }

    fn ask_code(&mut self) {
        self.asked = Some(tables::Asked::new(self.conn.as_mut(), false));
        self.screen = Screen::Joining;
        self.age = 0.0;
    }

    fn fresh_table(&mut self) {
        self.view = None;
        self.host_setup = tables::HostSetup::default();
        self.shown = None;
        self.sent = None;
        self.chat = crate::chat::Chat::default();
    }

    fn join(&mut self, how: Join, arg: &str) {
        self.conn.join(how, arg);
        self.screen = Screen::Joining;
        self.fresh_table();
        self.age = 0.0;
    }

    fn send(&mut self, msg: ClientMsg) {
        self.conn.send(msg);
    }

    fn rot(&self, server_seat: u8) -> u8 {
        let me = self.view.as_ref().map_or(0, |v| v.table.me());
        (server_seat + SEATS as u8 - me) % SEATS as u8
    }

    fn server_seat(&self, local: u8) -> u8 {
        let me = self.view.as_ref().map_or(0, |v| v.table.me());
        (local + me) % SEATS as u8
    }
}

/// The local copy of the hand, turned so that `me` is seat 0, with stand-in
/// cards for the others (their number is all that is known).
fn mirror(v: &TienLenView, h: &HandView) -> Table {
    let me = v.table.me();
    let rot = |s: u8| (s + SEATS as u8 - me) % SEATS as u8;
    let mut hands = [CardSet::EMPTY; SEATS];
    hands[0] = CardSet(h.mine);
    let mut pool = FULL_DECK.minus(CardSet(h.mine)).minus(CardSet(h.played)).iter();
    for s in 0..SEATS as u8 {
        let l = rot(s) as usize;
        if l == 0 {
            continue;
        }
        for _ in 0..v.table.seats[s as usize].cards {
            if let Some(c) = pool.next() {
                hands[l] = hands[l].with(c);
            }
        }
    }
    let mut passed = [false; SEATS];
    for s in 0..SEATS {
        passed[rot(s as u8) as usize] = h.passed[s];
    }
    // Seats left empty by the host are not dealt in (two or three players):
    // the hand says who was (a seat emptied since still counts), else the seats.
    let seated: [bool; SEATS] = core::array::from_fn(|l| {
        let s = (l + me as usize) % SEATS;
        if h.seated != 0 {
            h.seated & (1 << s) != 0
        } else {
            v.table.seats[s].kind != SeatKind::Empty
        }
    });
    let seated = if seated.iter().filter(|&&x| x).count() < 2 { [true; SEATS] } else { seated };
    let local = |a: [bool; SEATS]| -> [bool; SEATS] { core::array::from_fn(|l| a[(l + me as usize) % SEATS]) };
    let (cong, stuck) = (local(h.cong), local(h.stuck));
    Table {
        hands,
        turn: rot(h.turn),
        trick: h.trick.and_then(|(cards, by)| classify(CardSet(cards)).map(|combo| Trick { combo, cards: CardSet(cards), by: rot(by) })),
        passed,
        finish: h.finish.iter().map(|&s| rot(s)).collect(),
        must_include: h.must_include.map(Card),
        played: CardSet(h.played),
        instant: None,
        plays: h.ply,
        chain: None,
        chops: [0; SEATS],
        history: Vec::new(),
        seated,
        // The table's rule options: the page checks a play as the server will
        // (no finish on 2s), and tap to complete offers only what it accepts.
        rules: rules_of(v.rules),
        bottom: (0..SEATS as u8).filter(|&l| cong[l as usize] || stuck[l as usize]).collect(),
        cong,
        stuck,
        spade_out: false,
    }
}

const AGAIN_WAIT: f32 = 3.0;
const ERROR_SIZE: f32 = 22.0;
const ERROR_LINE: f32 = 28.0;

fn error_lines(s: &str, room: f32, measure: impl Fn(&str) -> f32) -> Vec<&str> {
    let starts = crate::ui::wrap(s, room, measure);
    let ends = starts.iter().skip(1).copied().chain([s.len()]);
    starts.iter().zip(ends).map(|(&a, b)| s[a..b].trim()).collect()
}

pub(super) fn halves(s: &str) -> Option<(&str, &str)> {
    s.split_once(" · ").or_else(|| s.match_indices(' ').min_by_key(|m| m.0.abs_diff(s.len() / 2)).map(|(i, _)| (&s[..i], &s[i + 1..])))
}

fn beside(l: &Lay) -> bool {
    l.close.y < l.sheet.bottom()
}

fn sheet_close(l: &Lay, setup: bool) -> Rect {
    if setup && !beside(l) {
        Rect::new(l.close.x - 80.0, l.close.y, l.close.w, l.close.h)
    } else {
        l.close
    }
}

fn sheet_setup(l: &Lay) -> Rect {
    if beside(l) {
        Rect::new(l.close.x, l.close.y - l.close.h - 8.0, l.close.w, l.close.h)
    } else {
        Rect::new(l.close.x + 80.0, l.close.y, l.close.w, l.close.h)
    }
}

fn waiting_seat(portrait: bool, local: u8) -> Vec2 {
    let at = if portrait { [vec2(210.0, 680.0), vec2(368.0, 210.0), vec2(150.0, 62.0), vec2(52.0, 210.0)] } else { [vec2(500.0, 440.0), vec2(920.0, 166.0), vec2(436.0, 52.0), vec2(80.0, 166.0)] };
    at[local as usize]
}

fn host_setup(v: &TienLenView) -> bool {
    v.table.host && v.table.private && v.table.phase == TPhase::Results
}

fn host_edits(v: &TienLenView) -> bool {
    v.table.host && v.table.private && v.table.phase == TPhase::Waiting
}

fn seat_value(x: &SeatView) -> i64 {
    match x.kind {
        SeatKind::Bot => x.level.into(),
        SeatKind::Human => -1,
        SeatKind::Empty => -2,
    }
}

/// The online table's rules: `Rules::default()` with the host's options.
fn rules_of(bits: u32) -> Rules {
    Rules::default().with_bits(bits).unwrap_or_default()
}

/// The rule options as rows of the rules sheet, in `RULE_ROWS` order.
const RULE_ROWS: usize = 6;

fn rule_rows(r: Rules) -> [(S, Option<bool>); RULE_ROWS] {
    [
        (S::TlRuleSpade, Some(r.spade_three)),
        (S::TlRuleCong, Some(r.cong)),
        (S::TlRuleBombs, Some(r.leftover_bombs)),
        (S::TlRuleNoTwo, Some(r.no_two_finish)),
        (S::TlRuleColour, Some(r.one_colour)),
        (S::TlRulePay, None),
    ]
}

/// The rule options with row `i` of the rules sheet changed: a switch
/// flipped, or the payout moved on to the next mode.
fn rules_after_tap(r: Rules, i: usize) -> Rules {
    let mut r = r;
    match i {
        0 => r.spade_three = !r.spade_three,
        1 => r.cong = !r.cong,
        2 => r.leftover_bombs = !r.leftover_bombs,
        3 => r.no_two_finish = !r.no_two_finish,
        4 => r.one_colour = !r.one_colour,
        _ => {
            r.payout = match r.payout {
                Payout::ByPlace => Payout::WinnerTakesAll,
                Payout::WinnerTakesAll => Payout::ByCards,
                Payout::ByCards => Payout::ByPlace,
            }
        }
    }
    r
}

impl TienLen {
    pub(super) fn again_rect(&self) -> Rect {
        let g = self.geo();
        if self.lay.mode.upright() {
            let from = if self.online.is_some() { g.sort.x } else { g.hint.x };
            Rect::new(from, g.play.y, g.play.right() - from, g.play.h)
        } else {
            g.play
        }
    }

    pub(super) fn sheet_cover(&self) -> f32 {
        if self.phase != Phase::Over {
            return 0.0;
        }
        self.sheet_k(self.online.as_ref().map_or(self.phase_age, |o| o.result_age))
    }

    fn table_lay(&self) -> Lay {
        let mut l = lay(self.portrait);
        if self.fluid() {
            let t = &self.lay;
            let r = Rect::new(t.felt.x, t.app_bar.bottom() + 8.0, t.actions.right().max(t.felt.right()) - t.felt.x, t.felt.bottom().max(t.actions.bottom()) - t.app_bar.bottom() - 8.0);
            let side = r.h < 400.0 && r.w >= 568.0;
            let (dx, dy) = if side { (148.0, 0.0) } else { (0.0, 50.0) };
            let (w, h) = ((r.w - dx).min(if side { 620.0 } else { l.sheet.w }), l.sheet.h.min(r.h - dy));
            l.sheet = Rect::new(r.center().x - (w + dx) / 2.0, r.center().y - (h + dy) / 2.0, w, h);
            l.close = if side { Rect::new(l.sheet.right() + 8.0, l.sheet.bottom() - 44.0, 140.0, 44.0) } else { Rect::new(l.sheet.center().x - 70.0, l.sheet.bottom() + 6.0, 140.0, 44.0) };
        }
        l
    }

    /// Opens the online lobby (from the room picker), asking for a room's
    /// code at once when `code`.
    pub(super) fn enter_online(&mut self, code: bool) {
        self.enter_online_with(Box::new(JsConn::new()), code);
    }

    fn enter_online_with(&mut self, conn: Box<dyn Conn>, code: bool) {
        let mut o = Online::new(conn, self.room);
        if code {
            o.ask_code();
            o.from_picker = true;
        }
        self.online = Some(o);
        self.phase = Phase::Rooms;
        self.phase_age = 0.0;
        sound::play(Sfx::Select);
    }

    fn online_back(&mut self, leave: bool) {
        let Some(o) = self.online.as_mut() else { return };
        o.asked = None;
        if leave {
            o.conn.leave();
            sound::play(Sfx::Back);
        }
        if o.from_picker {
            self.online = None;
            self.phase = Phase::Rooms;
            self.phase_age = 0.0;
        } else {
            o.screen = Screen::Lobby;
            o.view = None;
            o.host_setup = tables::HostSetup::default();
        }
    }

    pub(super) fn open_table_stays(&mut self) -> bool {
        let Some(o) = self.online.as_mut().filter(|o| !o.asking() && o.active()) else { return false };
        START.with(|s| {
            let mut s = s.borrow_mut();
            match s.take() {
                None | Some(tables::Start::Table(_)) => true,
                Some(tables::Start::Ask) => {
                    o.ask_code();
                    true
                }
                other => {
                    *s = other;
                    false
                }
            }
        })
    }

    /// At the game's start: an online table to open, if the page asked for one.
    pub(super) fn start_pending_online(&mut self) -> bool {
        let Some(start) = take_pending() else { return false };
        let mut o = Online::new(Box::new(JsConn::new()), self.room);
        match start {
            tables::Start::Room(code) => o.join(Join::Code, &code),
            tables::Start::Table(id) => o.join(Join::Resume, &id),
            tables::Start::Create => o.join(Join::Create, ROOM_IDS[0]),
            tables::Start::Ask => o.ask_code(),
        }
        self.online = Some(o);
        true
    }

    #[cfg(test)]
    pub(super) fn with_conn(&mut self, conn: Box<dyn Conn>) {
        self.online = Some(Online::new(conn, self.room));
    }

    fn online_reset_hand(&mut self) {
        // The player's own order is for one hand only.
        self.order.clear();
        self.drag = None;
        self.slide = None;
        self.sort_mode = 1;
        self.pile.clear();
        self.sweep = None;
        self.selected = CardSet::EMPTY;
        self.out_at = [0.0; SEATS];
        self.banner = None;
        self.note = None;
        self.reveal = None;
        self.bomb_glow = None;
    }

    /// Reads what the table sent and shows it.
    fn online_receive(&mut self) {
        loop {
            let Some(o) = self.online.as_mut() else { return };
            let Some(text) = o.conn.next() else { break };
            let refusal = tables::parse_refusal(&text);
            let about = refusal.and_then(|_| proto::Fields::parse(&text).str("for").map(str::to_string));
            if let Some(reason) = refusal {
                o.flying.refused(reason, about.as_deref());
                o.host_setup.refused(reason, about.as_deref());
                if o.host_setup.braked() {
                    o.chat.hold(o.host_setup.wait(), true);
                }
            }
            if o.chat.receive(&text) {
                continue;
            }
            if let Some(reason) = refusal {
                use proto::Refusal as R;
                if reason != R::TooFast {
                    o.sent = None;
                }
                if reason == R::TooFast && about.as_deref() == Some("auto") {
                    o.auto_sent = None;
                }
                if reason != R::Already {
                    o.again_at = None;
                }
                let sitting_down = about.as_deref() == Some("again") && o.view.as_ref().is_some_and(|v| v.table.you.is_none());
                if sitting_down && !tables::harmless_refusal(reason) {
                    o.sit_refused = Some(tables::error_text(reason.into()));
                }
                let r = match reason {
                    _ if sitting_down => None,
                    R::DoesNotBeat => Some(Refusal::DoesNotBeat),
                    R::NotACombination => Some(Refusal::NotACombination),
                    R::CannotPassLead => Some(Refusal::CannotPassLead),
                    R::NoFinishOnTwos => Some(Refusal::NoFinishOnTwos),
                    R::MustIncludeLowest => self.table.must_include.map(Refusal::MustInclude),
                    R::TooSoon | R::BadReaction => None,
                    x if tables::harmless_refusal(x) => None,
                    _ => Some(Refusal::NotYourTurn),
                };
                if let Some(r) = r {
                    self.refuse(Note::Refused(r));
                }
                continue;
            }
            if let Some(v) = TienLenView::from_fields(&Fields::parse(&text)) {
                self.online_apply(v);
                self.taps.guard(self.press_context());
            }
        }
    }

    fn online_apply(&mut self, v: TienLenView) {
        let o = self.online.as_mut().expect("online");
        o.screen = Screen::Table;
        o.sent = None;
        if host_edits(&v) {
            o.host_setup.shown(|k| match k {
                SetupKey::Rules => Some(v.rules.into()),
                SetupKey::Practice => Some(v.points.into()),
                SetupKey::Seat(s) => v.table.seats.get(s as usize).filter(|x| x.kind != SeatKind::Human).map(seat_value),
            });
        } else {
            o.host_setup.clear();
        }
        o.starts_in = v.table.starts_in;
        let result_n = |x: &TienLenView| x.result.as_ref().map(|r| r.n);
        let was_results = o.view.as_ref().is_some_and(|p| p.table.phase == TPhase::Results && result_n(p) == result_n(&v));
        if v.table.phase != TPhase::Results || !was_results {
            o.again_at = None;
        }
        if v.table.phase == TPhase::Results && !was_results {
            o.result_age = 0.0;
        }
        let before = o.shown;
        // Auto-finish is the player's setting: the seat follows it.
        let want = crate::lobby::auto_finish_on();
        if v.table.you.is_some() {
            o.sit_refused = None;
        }
        if v.auto_finish == want { o.auto_sent = None; }
        let home = v.hand.as_ref().is_some_and(|h| h.auto) && !o.view.as_ref().and_then(|p| p.hand.as_ref()).is_some_and(|h| h.auto);
        o.view = Some(v);
        let v = o.view.as_ref().expect("just set");
        let Some(h) = v.hand.clone() else {
            if v.table.phase == TPhase::Results && !was_results {
                self.online_land(before);
                self.online_results_moment();
            }
            return;
        };
        o.timer = h.turn_left;
        o.timer_total = h.turn_total.max(0.1);
        o.shown = Some((h.n, h.ply));
        let last = v.last;
        let new_hand = before.is_none_or(|(n, _)| n != h.n);
        let next_move = !new_hand && before.is_some_and(|(_, p)| p + 1 == h.ply);
        let same_move = before == Some((h.n, h.ply));
        let table = mirror(v, &h);
        if new_hand {
            self.online_reset_hand();
            self.runs += 1;
            if h.ply == 0 {
                self.phase = Phase::Deal;
                self.phase_age = 0.0;
            } else {
                self.phase = Phase::Play;
            }
        } else if self.phase != Phase::Deal {
            self.phase = Phase::Play;
        }
        if home {
            sound::play(Sfx::Bonus);
        }
        if next_move {
            if let Some(m) = last {
                self.online_animate(m);
            }
        } else if (!new_hand || h.ply > 0) && !same_move {
            // A jump (back after a reconnect): the pile is what is on the table now.
            self.pile.clear();
            self.sweep = None;
            if let Some(t) = table.trick {
                self.pile.push(Played { cards: t.cards.iter().map(|c| (c, self.geo().pile)).collect(), seat: t.by, age: FLY });
            }
        }
        self.selected = self.selected.intersect(table.hands[0]);
        self.table = table;
        self.cursor = self.cursor.min(self.hand().len().saturating_sub(1));
    }

    /// One move just made at the table, shown as the offline game shows it.
    fn online_animate(&mut self, m: LastMove) {
        let o = self.online.as_ref().expect("online");
        let seat = o.rot(m.seat);
        let seated = o.view.as_ref().is_some_and(|v| v.table.you.is_some());
        let g = self.geo();
        match m.cards.map(CardSet) {
            Some(cards) => {
                let froms: Vec<(Card, Vec2)> = if seat == 0 {
                    let hand = self.hand_cards();
                    let slots = self.slots(hand.len());
                    cards.iter().map(|c| (c, hand.iter().position(|&x| x == c).map_or(g.pile, |i| slots[i] - vec2(0.0, self.lift(c))))).collect()
                } else {
                    cards.iter().map(|c| (c, g.fan[seat as usize])).collect()
                };
                if self.sweep.take().is_some() {
                    self.pile.clear();
                }
                self.pile.push(Played { cards: froms, seat, age: 0.0 });
                sound::slap(cards.len(), if seat == 0 { 1.0 } else { 0.7 });
                if seat == 0 && seated {
                    crate::device::vibrate([12, 0, 0]);
                }
            }
            None => sound::play_card(Sfx::Knock, if seat == 0 { 1.0 } else { 0.7 }),
        }
        if seat == 0 && m.bot && seated {
            self.note = Some((Note::PlayedForYou, 0.0));
        }
        if m.chop {
            crate::device::vibrate([20, 40, 30]);
            let col = BOT_COLORS[seat as usize];
            self.banner = Some((Banner::Chop(seat), 0.0));
            self.fx.shake(7.0);
            self.fx.flash(col, 0.35);
            self.fx.explosion(g.pile, col, 30.0);
        }
        if m.finished > 0 {
            self.out_at[seat as usize] = self.clock;
        }
        if let Some(w) = m.round_won_by {
            let o = self.online.as_ref().expect("online");
            self.sweep = Some((o.rot(w), -FLY));
        }
    }

    fn online_land(&mut self, before: Option<(u32, u32)>) {
        let o = self.online.as_mut().expect("online");
        let Some(v) = &o.view else { return };
        let Some(r) = v.result.as_ref().filter(|r| !r.aborted && !r.finish.is_empty()) else { return };
        let Some(m) = v.last.filter(|m| m.cards.is_some()) else {
            if before.is_some_and(|(n, _)| n != r.n) {
                self.pile.clear();
                self.sweep = None;
            }
            return;
        };
        if before == Some((r.n, r.plies.wrapping_sub(1))) && r.plies > 0 {
            self.online_animate(m);
            self.sweep = None;
            return;
        }
        let seat = o.rot(m.seat);
        let pile = self.geo().pile;
        self.pile.clear();
        self.sweep = None;
        if let Some(cards) = m.cards.map(CardSet) {
            self.pile.push(Played { cards: cards.iter().map(|c| (c, pile)).collect(), seat, age: FLY });
        }
    }

    /// The end of a hand: who won, with a burst of light at their seat.
    fn online_results_moment(&mut self) {
        // The other seats' cards in the local table are stand-ins (only
        // their number was known): never shown. They are replaced by the
        // real cards left only when the server reveals them (a hand that
        // ended, not one aborted).
        for l in 1..SEATS {
            self.table.hands[l] = CardSet::EMPTY;
        }
        self.reveal = None;
        self.table.trick = None;
        self.phase = Phase::Over;
        self.phase_age = 0.0;
        let o = self.online.as_ref().expect("online");
        let Some(v) = &o.view else { return };
        let Some(r) = &v.result else { return };
        let Some(&w) = r.finish.first().filter(|_| !r.aborted) else { return };
        let l = o.rot(w);
        // The hand is over: every seat's cards left, turned to this seat.
        for s in 0..SEATS as u8 {
            self.table.hands[o.rot(s) as usize] = CardSet(r.hands[s as usize]);
            self.out_with[o.rot(s) as usize] = CardSet(r.out_with[s as usize]);
        }
        self.table.finish = r.finish.iter().map(|&s| o.rot(s)).collect();
        if self.table.finish.len() >= 2 {
            self.table.seated = std::array::from_fn(|l| self.table.finish.contains(&(l as u8)));
        }
        // The breakdown and the session, turned to local seats.
        let mut b = Breakdown::default();
        let mut session = [0i32; SEATS];
        for s in 0..SEATS {
            let ls = o.rot(s as u8) as usize;
            self.table.cong[ls] = r.cong[s];
            self.table.stuck[ls] = r.stuck[s];
            // An older server sends no breakdown: everything under places.
            let parts = r.places[s] != 0 || r.chops[s] != 0 || r.leftovers[s] != 0;
            b.places[ls] = if parts { r.places[s] } else { r.units[s] };
            b.chops[ls] = r.chops[s];
            b.leftovers[ls] = r.leftovers[s];
            b.cong[ls] = r.cong[s];
            b.stuck[ls] = r.stuck[s];
        }
        for line in &v.tally {
            if let Some(seat) = line.seat {
                session[o.rot(seat) as usize] = line.units;
            }
        }
        let scale = if v.points > 0 { v.points as i32 } else { 1 };
        let foot = if r.coins.iter().any(|c| c.is_some()) {
            let paid: Vec<String> = r.finish.iter().filter_map(|&s| r.coins[s as usize].map(|c| format!("{} {}", self.seat_label(o.rot(s)).chars().take(6).collect::<String>(), kit::num(c.into(), true)))).collect();
            if self.portrait {
                paid.join(" · ")
            } else {
                format!("{}: {}", tr(S::TlStakeThisHand), paid.join(" · "))
            }
        } else if r.doubled {
            tr(S::TlSpadeDouble).to_string()
        } else {
            format!("{} · {}", rules_line(rules_of(v.hand_rules)), if v.points > 0 { tr(S::TlPointsShort) } else { tr(S::TlUnits) })
        };
        let finish = self.table.finish.clone();
        let doubled = r.doubled;
        let rows = self.sheet_rows(&finish, &b, scale, Some(session));
        self.reveal = Some((rows, Some(foot)));
        if doubled {
            self.banner = Some((Banner::Spade(l), 0.0));
        }
        let p = if l == 0 { vec2(self.geo().pile.x, self.geo().note_y) } else { self.geo().avatar[l as usize] };
        self.fx.flash(GOLD, if l == 0 { 0.5 } else { 0.25 });
        self.fx.stars(p, GOLD, 26, 220.0);
        self.fx.ring(p, GOLD, 60.0);
        sound::play(if l == 0 { Sfx::Bonus } else { Sfx::Select });
        if l == 0 && self.seated() {
            crate::device::vibrate([40, 0, 0]);
        }
    }

    /// A play or pass from this player: checked here (to explain a refusal
    /// at once), then sent; the table decides.
    pub(super) fn online_move(&mut self, mv: Move) {
        if mv == Move::Pass && self.table.auto_pass(0) {
            return;
        }
        if let Err(r) = self.table.check(0, mv) {
            self.refuse(Note::Refused(r));
            return;
        }
        let Some(o) = self.online.as_mut() else { return };
        let Some(ply) = o.view.as_ref().and_then(|v| v.hand.as_ref()).map(|h| h.ply) else { return };
        let msg = match mv {
            Move::Play(c) => ClientMsg::Play { cards: c.0, ply },
            Move::Pass => ClientMsg::Pass { ply },
        };
        o.send(msg);
        o.sent = Some(ply);
        self.note = None;
    }

    pub(super) fn online_bar_line(&self, out: &mut String) -> (u32, Option<i32>) {
        let Some(v) = self.online.as_ref().filter(|o| o.screen == Screen::Table).and_then(|o| o.view.as_ref()) else { return (0, None) };
        match &v.table.code {
            Some(code) if v.table.private => {
                out.push_str(tr(S::BarRoom));
                out.push(' ');
                out.push_str(code);
            }
            _ => out.push_str(tr(ROOMS[v.table.room.min(ROOMS.len() - 1)].name)),
        }
        let scale = if v.points > 0 { v.points as i32 } else { 1 };
        let hand = v.hand.as_ref().map(|h| h.n).or(v.result.as_ref().map(|r| r.n)).unwrap_or(0);
        (hand, v.tally.iter().find(|l| l.seat.is_some() && l.seat == v.table.you).map(|l| l.units * scale))
    }

    /// True while a move is on its way to the table, or nothing sent now would reach it.
    pub(super) fn online_waiting(&self) -> bool {
        self.online.as_ref().is_some_and(|o| o.sent.is_some() || o.conn.status().down())
    }

    pub(super) fn online_update(&mut self, dt: f32, input: &Input) {
        if self.online.as_ref().is_some_and(|o| o.asked.is_none()) {
            self.online_receive();
        }
        if let Some(o) = self.online.as_mut() {
            o.host_setup.tick(dt, o.conn.as_mut());
            o.flying.tick(dt, o.conn.as_ref());
            let want = crate::lobby::auto_finish_on();
            let differs = o.view.as_ref().is_some_and(|v| v.table.you.is_some() && v.auto_finish != want);
            if differs && o.auto_sent != Some(want) && !o.conn.status().down() && o.host_setup.send_once(&mut o.flying, o.conn.as_mut(), ClientMsg::Auto { on: want }) {
                o.auto_sent = Some(want);
            }
        }
        self.taps.guard(self.press_context());
        self.track_controls();
        let l = self.table_lay();
        let mine = self.your_turn() && self.seated();
        let Some(o) = self.online.as_mut() else { return };
        o.age += dt;
        let left = o.timer;
        o.timer = (o.timer - dt).max(0.0);
        if let Some(sfx) = tick(left, o.timer).filter(|_| mine) {
            sound::play(sfx);
            if left.floor() == 5.0 {
                crate::device::vibrate([15, 0, 0]);
            }
        }
        o.result_age += dt;
        if let Some(s) = &mut o.starts_in {
            *s = (*s - dt).max(0.0);
        }
        let status = o.conn.status();
        if status.down() {
            o.again_at = None;
            o.auto_sent = None;
        }
        match o.asked.as_ref().and_then(|a| a.answer(o.conn.as_ref(), o.age)) {
            Some(tables::Answer::Joined) => {
                o.asked = None;
                o.fresh_table();
                self.online_reset_hand();
                return;
            }
            Some(tables::Answer::Cancelled) if o.view.is_some() && o.active() => {
                o.asked = None;
                o.screen = Screen::Table;
            }
            Some(tables::Answer::Cancelled) => {
                self.online_back(false);
                return;
            }
            Some(tables::Answer::Invalid) => o.screen = Screen::Error("unknown_room".into()),
            None => {}
        }
        if o.asked.is_none() && matches!(o.screen, Screen::Joining | Screen::Table) && status == CStatus::Failed {
            o.screen = Screen::Error(o.conn.error());
        }
        let taps = self.taps;
        let hit = |r: Rect| taps.tapped(r);
        match o.screen.clone() {
            Screen::Lobby => {
                if input.dx != 0 && input.dx != self.last_dx {
                    o.pick = (o.pick as i32 + input.dx).clamp(0, 2) as usize;
                    sound::play(Sfx::Move);
                }
                self.last_dx = input.dx;
                if let Some(i) = l.rooms.iter().position(|r| hit(*r)) {
                    o.pick = i;
                    sound::play(Sfx::Move);
                } else if hit(l.quick) || input.action_pressed {
                    let room = ROOM_IDS[o.pick];
                    o.join(Join::Quick, room);
                    sound::play(Sfx::Select);
                } else if hit(l.create) {
                    let room = ROOM_IDS[o.pick];
                    o.join(Join::Create, room);
                    sound::play(Sfx::Select);
                } else if hit(l.code) {
                    o.ask_code();
                } else if hit(l.back) {
                    self.online = None;
                    self.phase = Phase::Rooms;
                    self.phase_age = 0.0;
                    sound::play(Sfx::Back);
                }
            }
            Screen::Joining => {
                // After ENTER CODE, a cancelled prompt leaves nothing going on.
                if o.asked.is_none() && tables::came_to_nothing(o.conn.as_ref(), o.age) {
                    self.online_back(false);
                } else if hit(l.back) {
                    let ours = o.asked.is_none();
                    self.online_back(ours);
                }
            }
            Screen::Error(_) => {
                if hit(l.back) || input.action_pressed {
                    let ours = o.asked.is_none();
                    self.online_back(ours);
                }
            }
            Screen::Table => self.online_table_input(dt, input, &l),
        }
    }

    fn chat_ctx(&self) -> crate::chat::Ctx {
        let (g, t) = (self.geo(), &self.lay);
        let o = self.online.as_ref().expect("online");
        let v = o.view.as_ref();
        let phase = v.map(|v| v.table.phase);
        let fluid = self.fluid();
        let plate = |at: Vec2| table_ui::plate_area(at, 26.0, g.size.x);
        let mut seats = Vec::new();
        for local in 0..SEATS as u8 {
            let seat = o.server_seat(local);
            let spot = match (fluid, self.pod(local)) {
                (false, _) => {
                    let (at, top) = (waiting_seat(self.portrait, local), local == 2);
                    let p = plate(at);
                    let area = if local == 0 { Rect::default() } else { Rect::new(at.x - 44.0, at.y - 44.0, 88.0, p.bottom() - at.y + 44.0) };
                    crate::chat::Spot::new(seat, at, area, top, Some(p))
                }
                (true, Some(pod)) => crate::chat::Spot::new(seat, pod.at, pod.rects()[1].combine_with(pod.plate), pod.at.y < t.pile.y, Some(pod.plate)),
                (true, None) if local == 0 => {
                    let y = if phase == Some(TPhase::Playing) { t.prompt.y } else { t.hand.y };
                    let at = if t.mode.upright() { vec2(t.felt.center().x, y + 9.0) } else { vec2((t.felt.x + t.hand.x) / 2.0, t.hand.bottom() - 8.0) };
                    crate::chat::Spot::new(seat, at, Rect::default(), false, None)
                }
                _ => continue,
            };
            seats.push(spot);
        }
        let host_kicks = phase == Some(TPhase::Waiting) && v.is_some_and(|v| v.table.host && v.table.private);
        let l = self.table_lay();
        let tools = self.tools_rect();
        let half = (tools.w - 8.0) / 2.0;
        let (fun_button, button) = if fluid {
            (Rect::new(tools.x, tools.y, half, tools.h), Rect::new(tools.right() - half, tools.y, half, tools.h))
        } else if self.portrait {
            (Rect::new(286.0, 10.0, 58.0, 58.0), Rect::new(352.0, 10.0, 58.0, 58.0))
        } else {
            (Rect::new(804.0, 10.0, 88.0, 60.0), Rect::new(900.0, 10.0, 88.0, 60.0))
        };
        let mut busy = match phase {
            _ if !fluid => vec![l.panel, Rect::new(l.less.x, l.less.y, l.more.right() - l.less.x, l.less.h), l.leave, l.rules],
            Some(TPhase::Playing) => self.play_busy(),
            _ => [self.sheet_rect(), self.again_rect(), g.pass, g.hint].into_iter().chain(self.end_rects().into_iter().map(|e| e.1)).collect(),
        };
        busy.extend(fluid.then_some(t.app_bar));
        crate::chat::Ctx {
            size: g.size,
            portrait: self.portrait,
            mid: if fluid { t.felt.center().x } else { g.size.x / 2.0 },
            safe_x: if fluid { (t.felt.x, t.felt.right()) } else { (0.0, g.size.x) },
            top: if fluid { t.app_bar.bottom() } else { 0.0 },
            button,
            fun_button,
            seats,
            keep: if host_kicks {
                let mut keep = Vec::new();
                for s in 1..SEATS as u8 {
                    keep.push(kick_rect(waiting_seat(self.portrait, s)));
                    keep.extend(seat_buttons(self.portrait, s));
                }
                keep
            } else {
                Vec::new()
            },
            busy,
        }
    }

    pub(super) fn tools_rect(&self) -> Rect {
        let (t, sheet) = (&self.lay, self.sheet_rect());
        let results = self.online.as_ref().and_then(|o| o.view.as_ref()).is_some_and(|v| v.table.phase != TPhase::Playing);
        if !(self.fluid() && results && t.tools.overlaps(&sheet)) {
            return t.tools;
        }
        let (w, _, own, _) = self.end_spot(0);
        let top = own.y - w * CARD_RATIO / 2.0;
        Rect::new(t.hand.right() - t.tools.w, t.hand.y.max(sheet.bottom() + 4.0).min(top - 4.0 - t.tools.h), t.tools.w, t.tools.h)
    }

    pub(super) fn next_hand_spot(&self, sheet: Rect) -> Rect {
        let (l, again) = (&self.lay, self.again_rect());
        match l.prompt {
            p if !p.overlaps(&sheet) => p,
            _ if l.mode.upright() => Rect::new(again.x, again.y - 22.0, again.w, 22.0),
            _ => self.geo().sort,
        }
    }

    fn play_busy(&self) -> Vec<Rect> {
        let mut busy = Vec::new();
        for (name, r) in self.lay.zones() {
            if name != "hand" {
                busy.push(r);
            }
        }
        for s in 1..SEATS as u8 {
            if let Some(p) = self.pod(s) {
                busy.push(p.rects()[3]);
            }
        }
        busy
    }

    fn online_table_input(&mut self, dt: f32, input: &Input, l: &Lay) {
        let taps = self.taps;
        let hit = |r: Rect| taps.tapped(r);
        let g = self.geo();
        let again = self.again_rect();
        let cx = self.chat_ctx();
        let o = self.online.as_mut().expect("online");
        let Some(v) = o.view.clone() else { return };
        // The rules sheet: the host taps a row to change it; a tap on CLOSE
        // or outside it closes it.
        let up = !o.conn.status().down();
        if o.rules_open {
            o.chat.tick(dt);
            if let Some(p) = taps.released() {
                let rows = card_ui::option_rects(l.sheet, RULE_ROWS);
                let setup = host_setup(&v);
                match rows.iter().position(|&r| taps.tapped(r)) {
                    // Played for coins, the payout is always by place (the server's rule).
                    Some(i) if host_edits(&v) && up && !(i == RULE_ROWS - 1 && v.table.stakes_on) => {
                        let next = rules_after_tap(rules_of(o.host_setup.value(SetupKey::Rules, v.rules.into()) as u32), i).bits();
                        o.host_setup.tap(SetupKey::Rules, v.rules.into(), next.into(), ClientMsg::Rules { rules: next });
                        sound::play(Sfx::Select);
                    }
                    Some(_) => {}
                    None if setup && taps.tapped(sheet_setup(l)) => {
                        if o.host_setup.reopen(o.conn.as_mut()) {
                            o.rules_open = false;
                            sound::play(Sfx::Select);
                        }
                    }
                    None if l.sheet.contains(p) && !sheet_close(l, setup).contains(p) => {}
                    None => {
                        o.rules_open = false;
                        sound::play(Sfx::Back);
                    }
                }
            }
            if v.table.phase == TPhase::Playing {
                o.rules_open = false;
            }
            return;
        }
        let Online { chat, conn, flying, host_setup, .. } = o;
        chat.hold(host_setup.wait(), false);
        if chat.update(dt, input, &cx, &mut |msg| host_setup.send_once(flying, conn.as_mut(), msg)) {
            return;
        }
        let rules_button = match v.table.phase {
            TPhase::Waiting => Some(l.rules),
            TPhase::Results => Some(g.hint),
            _ => None,
        };
        if rules_button.is_some_and(hit) {
            o.rules_open = true;
            sound::play(Sfx::Move);
            return;
        }
        let seated = v.table.you.is_some();
        match v.table.phase {
            TPhase::Waiting if v.table.host && v.table.private && (1..SEATS as u8).any(|s| hit(kick_rect(waiting_seat(self.portrait, s))) && v.table.seats[o.server_seat(s) as usize].kind == SeatKind::Human) => {
                // The host removes a player (between hands).
                let local = (1..SEATS as u8).find(|&s| hit(kick_rect(waiting_seat(self.portrait, s)))).unwrap_or(1);
                let seat = o.server_seat(local);
                o.host_setup.send_once(&mut o.flying, o.conn.as_mut(), ClientMsg::Kick { seat });
                sound::play(Sfx::Back);
            }
            TPhase::Waiting if v.table.host && v.table.private && (1..SEATS as u8).any(|s| seat_buttons(self.portrait, s).iter().any(|r| hit(*r))) => {
                // The host sets up a seat: + BOT on an empty one; on a bot,
                // its level (tap for the next) or X to take it away.
                let local = (1..SEATS as u8).find(|&s| seat_buttons(self.portrait, s).iter().any(|r| hit(*r))).unwrap_or(1);
                let seat = o.server_seat(local);
                let table = seat_value(&v.table.seats[seat as usize]);
                let [level, remove, add] = seat_buttons(self.portrait, local);
                let next = match o.host_setup.value(SetupKey::Seat(seat), table) {
                    -2 if hit(add) => Some(Some(1)),
                    l if l >= 0 && hit(level) => Some(Some(tables::next_level(l as u8, 2))),
                    l if l >= 0 && hit(remove) => Some(None),
                    _ => None,
                };
                if let Some(bot) = next {
                    o.host_setup.tap(SetupKey::Seat(seat), table, bot.map_or(-2, i64::from), ClientMsg::Seat { seat, bot });
                    sound::play(Sfx::Select);
                }
            }
            TPhase::Waiting if v.table.host && v.table.private && (hit(l.less) || hit(l.more)) => {
                // The host's practice points per unit.
                let now = o.host_setup.value(SetupKey::Practice, v.points.into()) as u32;
                let points = tables::step(&tables::PRACTICE_POINTS, now, hit(l.more));
                if points != now {
                    o.host_setup.tap(SetupKey::Practice, v.points.into(), points.into(), ClientMsg::PracticePoints { points });
                    sound::play(Sfx::Select);
                }
            }
            TPhase::Waiting => {
                if v.table.private && hit(l.share) {
                    o.conn.share();
                    sound::play(Sfx::Select);
                } else if v.table.you.is_none() && v.table.waiting.is_none() && hit(l.start) {
                    // The seat was given up (idle hands): sit down again (Poker bug 3).
                    o.host_setup.send_once(&mut o.flying, o.conn.as_mut(), ClientMsg::Again);
                    sound::play(Sfx::Select);
                } else if v.table.host && v.table.players() >= 2 && (hit(l.start) || input.action_pressed) {
                    o.host_setup.start(o.conn.as_mut());
                    sound::play(Sfx::Select);
                } else if hit(l.leave) {
                    self.online_leave();
                }
            }
            TPhase::Results | TPhase::Closed => {
                let ready = o.ready(&v);
                if hit(again) || input.action_pressed {
                    if !ready && up && o.host_setup.take() {
                        o.send(ClientMsg::Again);
                        o.again_at = Some(o.age);
                        sound::play(Sfx::Select);
                    }
                } else if hit(g.pass) && o.result_age >= card_ui::LEAVE_GUARD {
                    self.online_leave();
                }
            }
            TPhase::Playing => {
                if self.phase == Phase::Deal {
                    if self.phase_age >= DEAL_TIME {
                        self.phase = Phase::Play;
                        self.phase_age = 0.0;
                    }
                    return;
                }
                if !seated {
                    return;
                }
                self.watch_bombs(dt);
                if self.table.turn == 0 {
                    self.track_press(dt, input);
                    self.player_input(input);
                } else {
                    self.last_dx = input.dx;
                    self.last_dy = input.dy;
                    if input.pointer_pressed {
                        if let Some(i) = self.card_at(input.pointer) {
                            self.toggle(i);
                        }
                    }
                }
            }
        }
    }

    fn online_leave(&mut self) {
        if let Some(o) = self.online.as_mut() {
            o.conn.leave();
            o.screen = Screen::Lobby;
            o.fresh_table();
            if o.from_picker {
                self.online = None;
            }
        }
        self.online_reset_hand();
        self.phase = Phase::Rooms;
        sound::play(Sfx::Back);
    }

    // --- Drawing -------------------------------------------------------------------

    pub(super) fn online_draw(&self) {
        let t = if calm() { 0.0 } else { self.clock };
        let g = self.geo();
        let l = self.table_lay();
        let o = self.online.as_ref().expect("online");
        if self.fluid() {
            table::felt(self.lay.felt, self.lay.mode.upright(), deck::pal());
        } else if o.screen == Screen::Table {
            draw_felt(self.portrait);
        }
        match &o.screen {
            Screen::Lobby => self.draw_online_lobby(o, &l, t),
            Screen::Joining => {
                put_pop(tr(S::TlConnecting), g.size.x / 2.0, g.size.y * 0.45, 26.0, alpha(pal::WHITE, 0.7 + 0.3 * (t * 4.0).sin()));
                spinner(vec2(g.size.x / 2.0, g.size.y * 0.45 + 50.0), t);
                self.button(l.back, tr(S::TlCancel), Kind::Secondary, true);
            }
            Screen::Error(code) => {
                let r = l.panel;
                card_panel(r, pal::RED);
                let lines = error_lines(error_text(code), r.w - 30.0, |t| text_width(t, ERROR_SIZE));
                let top = r.center().y - ERROR_LINE * (lines.len() as f32 - 1.0) / 2.0;
                for (i, line) in lines.iter().enumerate() {
                    crate::ui::center_fit(line, r.center().x, top + ERROR_LINE * i as f32, ERROR_SIZE, r.w - 30.0, pal::WHITE);
                }
                if unsaved(o.view.as_ref()) {
                    text_center(tr(S::NotSaved), r.center().x, top + ERROR_LINE * (lines.len() as f32 - 1.0) + 32.0, 15.0, GOLD);
                }
                self.button(l.back, tr(S::TlBack), Kind::Secondary, true);
            }
            Screen::Table => self.draw_online_table(o, &l, t),
        }
        self.fx.draw();
        self.fx.draw_popups(26.0);
        self.fx.draw_flash(g.size);
        // The connection, when it is not simply connected.
        if o.screen == Screen::Table && o.conn.status() == CStatus::Reconnecting {
            let (r, s, size) = reconnect_pill(tr(S::TlReconnecting), g.size.x, if self.fluid() { self.lay.app_bar.bottom() } else { 0.0 }, table_ui::width);
            art::rrect(r, 14.0, alpha(GOLD, 0.92));
            kit::label(s, r.center().x, r.y + 19.5, size, r.w - 24.0, 12.0, INK, 0.5);
        }
    }

    fn draw_online_lobby(&self, o: &Online, l: &Lay, t: f32) {
        let g = self.geo();
        put_pop(tr(S::TlOnlineTitle), g.size.x / 2.0, if self.portrait { 76.0 } else { 70.0 }, 30.0, pal::WHITE);
        for (i, r) in l.rooms.iter().enumerate() {
            let col = ROOMS[i].color;
            let picked = i == o.pick;
            if picked {
                art::glow(r.center(), r.w.max(r.h) * 0.7, alpha(col, 0.18 + 0.06 * (t * 3.0).sin()));
            }
            card_panel(*r, mix(INK, col, if picked { 0.9 } else { 0.45 }));
            let name = tr(ROOMS[i].name);
            let size = 22.0f32.min(22.0 * (r.w - 28.0) / text_width(name, 22.0).max(1.0));
            text(name, r.x + 16.0, r.y + 36.0, size, tint(col, 0.3));
            label(format_args!("×{}", ROOMS[i].mult), |s| {
                let p = if self.portrait { vec2(r.right() - 50.0, r.center().y + 14.0) } else { vec2(r.center().x, r.bottom() - 34.0) };
                put_pop(s, p.x, p.y, 36.0, GOLD)
            });
            // Two robots and two players: real people, bots in empty seats.
            for k in 0..3u8 {
                let p = if self.portrait { vec2(r.x + 34.0 + k as f32 * 52.0, r.y + 72.0) } else { vec2(r.x + 50.0 + k as f32 * 70.0, r.y + 84.0) };
                if k == 1 {
                    table_ui::human(p, 15.0, BOT_COLORS[0], "", t + i as f32, true);
                } else {
                    table_ui::robot(p, 15.0, k + 1, t + i as f32);
                }
            }
        }
        self.button(l.quick, tr(S::TlQuickJoin), Kind::Primary, true);
        self.button(l.create, tr(S::TlCreateRoom), Kind::Secondary, true);
        self.button(l.code, tr(S::TlJoinCode), Kind::Secondary, true);
        self.button(l.back, tr(S::TlBack), Kind::Secondary, true);
        put_pop(tr(S::TlOnlineNote), g.size.x / 2.0, l.note_y, 16.0, alpha(pal::DIM, 0.95));
    }

    fn draw_online_table(&self, o: &Online, l: &Lay, t: f32) {
        let Some(v) = &o.view else { return };
        let playing = v.table.phase == TPhase::Playing && v.hand.is_some();
        let showing_hand = playing || v.table.phase == TPhase::Results;
        for local in 1..SEATS as u8 {
            self.draw_online_seat(o, v, local, t, playing);
        }
        if v.table.phase == TPhase::Waiting {
            self.draw_online_seat(o, v, 0, t, false);
            self.draw_waiting(o, v, l, t);
        }
        if showing_hand {
            if playing && v.table.you.is_some() {
                self.draw_stake_line(v);
            }
            self.draw_deal();
            self.draw_pile(t);
            if self.end_cards(0).is_none() {
                self.draw_hand(t);
            }
            if playing {
                self.draw_online_controls(o, v, t);
            }
            self.draw_banner();
        }
        if v.table.phase == TPhase::Results {
            self.draw_seat_end(0, t);
            self.draw_online_results(o, v, t);
        }
        o.chat.draw(&self.chat_ctx(), t);
        if o.rules_open {
            self.draw_rules_sheet(o, v, l);
        }
    }

    fn online_pod(&self, local: u8) -> Option<table::Pod> {
        self.pod(local).filter(|_| self.fluid())
    }

    fn draw_online_seat(&self, o: &Online, v: &TienLenView, local: u8, t: f32, playing: bool) {
        let pod = self.online_pod(local);
        if pod.is_none() && self.fluid() {
            return;
        }
        let s = o.server_seat(local) as usize;
        let seat = &v.table.seats[s];
        let av = pod.map_or_else(|| waiting_seat(self.portrait, local), |p| p.at);
        let turn = playing && self.phase == Phase::Play && self.table.turn == local && !self.table.is_over();
        let human_name = o.label_of(local);
        let level_tag;
        let tag = match seat.kind {
            SeatKind::Empty => None,
            // In the waiting room everyone sees each bot's level (the host also has the buttons).
            SeatKind::Bot if v.table.phase == TPhase::Waiting && v.table.private && !v.table.host => {
                level_tag = format!("{} · {}", tr(S::TlBotTag), tables::level_name(seat.level));
                Some((level_tag.as_str(), deck::pal().text_mid))
            }
            SeatKind::Bot => Some((tr(S::TlBotTag), deck::pal().text_mid)),
            _ if !seat.connected => Some((tr(S::TlOfflineTag), deck::pal().neg)),
            _ if seat.away => Some((tr(S::TlAwayTag), GOLD)),
            _ if v.table.phase == TPhase::Results && seat.ready => Some((tr(S::TlReadyTag), RAIL)),
            _ if seat.host => Some((tr(S::TlHostTag), GOLD)),
            _ => None,
        };
        let face = match seat.kind {
            SeatKind::Empty => table_ui::Face::Empty,
            SeatKind::Bot => table_ui::Face::Bot(table_ui::robot_of(&seat.name)),
            SeatKind::Human => table_ui::Face::Human { name: &human_name, here: seat.connected && !seat.away },
        };
        let shown = self.seat_caption(v, local);
        let tag = tag.filter(|_| pod.is_none_or(|p| p.tag));
        table_ui::seat(&table_ui::Seat { pos: av, r: pod.map_or(26.0, |p| p.r / 1.15), accent: BOT_COLORS[local as usize], face, name: &shown, tag, turn, field_w: self.lay.size.x, plate: pod.map(|p| p.plate), ..Default::default() }, t);
        let Some(pod) = pod else { return };
        if turn {
            // The turn timer: a bar under the seat (shared with every table).
            card_ui::turn_bar(vec2(pod.plate.center().x, pod.plate.bottom()), pod.plate.w, o.timer / o.timer_total, RAIL);
        }
        if self.shows_seat(v, local) && (playing || v.table.phase == TPhase::Results) {
            self.draw_seat_cards(local, pod, t);
        }
    }

    fn shows_seat(&self, v: &TienLenView, local: u8) -> bool {
        let o = self.online.as_ref().expect("online");
        v.table.seats[o.server_seat(local) as usize].kind != SeatKind::Empty || v.table.phase == TPhase::Results && self.table.finish.contains(&local)
    }

    fn revealed_at(&self, v: &TienLenView, local: u8) -> CardSet {
        if v.table.phase == TPhase::Results && self.phase == Phase::Over && self.shows_seat(v, local) {
            self.table.hands[local as usize]
        } else {
            CardSet::EMPTY
        }
    }

    fn seat_caption(&self, v: &TienLenView, local: u8) -> String {
        let o = self.online.as_ref().expect("online");
        if v.table.seats[o.server_seat(local) as usize].kind != SeatKind::Empty {
            return self.seat_label(local);
        }
        let row = self.table.finish.iter().position(|&l| l == local).filter(|_| v.table.phase == TPhase::Results);
        match (row, &self.reveal) {
            (Some(i), Some((rows, _))) if i < rows.len() => rows[i].name.clone(),
            _ => tr(S::TlEmptySeat).to_string(),
        }
    }

    fn draw_waiting(&self, o: &Online, v: &TienLenView, l: &Lay, t: f32) {
        let r = l.panel;
        card_panel(r, mix(INK, RAIL, 0.6));
        let title = format!("{}  ·  {}", tr(if v.table.private { S::TlPrivateRoom } else { S::TlPublicTable }), tr(ROOMS[v.table.room.min(2)].name));
        let size = 18.0f32.min(18.0 * (r.w - 30.0) / text_width(&title, 18.0).max(1.0));
        text_center(&title, r.center().x, r.y + 32.0, size, tint(RAIL, 0.4));
        if let (true, Some(code)) = (v.table.private, &v.table.code) {
            text_center(tr(S::TlRoomCode), r.center().x, r.y + 62.0, 13.0, alpha(pal::DIM, 0.95));
            let shown = format!("{} {}", &code[..code.len().min(4)], &code[code.len().min(4)..]);
            put_pop(&shown, r.center().x, r.y + 100.0, 36.0, GOLD);
            self.button(l.share, tr(S::TlShare), Kind::Secondary, true);
        }
        let status = if v.table.you.is_none() && v.table.waiting.is_none() {
            self.button(l.start, tr(S::TlSitDown), Kind::Primary, true);
            o.sit_refused.unwrap_or(tr(S::TlErrSeatLost)).to_string()
        } else if v.table.host {
            let ready = !v.table.private || v.table.players() >= 2;
            let saving = o.host_setup.starting();
            self.button(l.start, tr(if saving { S::Saving } else { S::TlStart }), Kind::Primary, ready && !saving);
            tr(if !ready { S::TlNeedTwo } else if v.table.private { S::TlSetupHint } else { S::TlShareHint }).to_string()
        } else if v.table.private {
            tr(S::TlWaitingHost).to_string()
        } else {
            match o.starts_in {
                Some(s) => format!("{} {}s", tr(S::TlStartsIn), s.ceil() as i32),
                None => tr(S::TlConnecting).to_string(),
            }
        };
        let sy = waiting_status_y(l);
        let size = 15.0f32.min(15.0 * (r.w - 24.0) / text_width(&status, 15.0).max(1.0));
        text_center(&status, r.center().x, sy, size, alpha(pal::WHITE, 0.75 + 0.25 * (t * 3.0).sin()));
        // The rules every player will be dealt with, in a line; RULES opens them all.
        let summary = format!("{}: {}", tr(S::TlRulesTitle), rules_line(rules_of(v.rules)));
        let size = 14.0f32.min(14.0 * (r.w - 24.0) / text_width(&summary, 14.0).max(1.0)).max(12.0);
        text_center(&summary, r.center().x, sy - 26.0, size, GOLD);
        self.button(l.rules, tr(S::TlRules), Kind::Secondary, true);
        self.button(l.leave, tr(S::TlLeave), Kind::Danger, true);
        // Practice points per unit: everyone sees them; the host steps them.
        if v.table.private && v.points > 0 {
            let points = o.host_setup.value(SetupKey::Practice, v.points.into()) as u32;
            let words = format!("{} {}", kit::num(points.into(), false), tr(S::TlPointsPerUnit));
            let (cx, cy) = (l.less.right() + (l.more.x - l.less.right()) / 2.0, l.less.center().y + 5.0);
            let room = l.more.x - l.less.right() - 8.0;
            text_center(&words, cx, cy, 15.0f32.min(15.0 * room / text_width(&words, 15.0).max(1.0)).max(12.0), GOLD);
            if v.table.host {
                self.button(l.less, "-", Kind::Secondary, points > tables::PRACTICE_POINTS[0]);
                self.button(l.more, "+", Kind::Secondary, points < tables::PRACTICE_POINTS[6]);
            }
        }
        // The host may remove other players, and sets up the other seats:
        // a bot in, out, or its level.
        if v.table.host && v.table.private {
            for local in 1..SEATS as u8 {
                let av = waiting_seat(self.portrait, local);
                let seat = o.server_seat(local);
                match o.host_setup.value(SetupKey::Seat(seat), seat_value(&v.table.seats[seat as usize])) {
                    -1 => self.button(kick_rect(av), tr(S::TlRemove), Kind::Danger, true),
                    -2 => self.button(add_rect(av, self.portrait), tr(S::TlAddBot), Kind::Secondary, true),
                    level => {
                        let [lvl, remove] = bot_controls(av, self.portrait);
                        self.button(lvl, tables::level_name(level as u8), Kind::Secondary, true);
                        self.button(remove, "X", Kind::Danger, true);
                    }
                }
            }
        }
    }

    fn draw_online_controls(&self, o: &Online, v: &TienLenView, t: f32) {
        let l = &self.lay;
        if v.table.you.is_none() {
            self.prompt_line(tr(S::TlNextSeat), 17.0, GOLD);
            return;
        }
        self.draw_buttons();
        self.draw_turn_line(t);
        // This player's timer: a bar under the line.
        if self.phase == Phase::Play && self.table.turn == 0 {
            card_ui::turn_bar(vec2(l.prompt.center().x, l.timer_y()), l.prompt.w.min(300.0) - 16.0, o.timer / o.timer_total, RAIL);
        }
    }

    fn draw_stake_line(&self, v: &TienLenView) {
        let l = &self.lay;
        // Coins at stake, in words; nothing that looks like chips.
        let s = if !v.table.stakes_on {
            tr(S::TlPracticeTable).to_string()
        } else if v.table.stake > 0 {
            let (n, coins) = (kit::num(v.table.unit.into(), false), tr(S::TlCoins));
            format!("{}: {n} {coins}\n{n} {coins}", tr(S::TlStakeThisHand))
        } else {
            tr(S::TlNoStake).to_string()
        };
        let (st, dim, size) = (l.stake, alpha(pal::DIM, 0.85), crate::ui::size::LABEL);
        let long = s.split('\n').next().unwrap_or_default();
        match halves(long).filter(|_| st.h >= 26.0 && crate::common::text_width(long, size) > st.w) {
            Some((a, b)) => {
                text_center(a, st.center().x, st.center().y - 1.0, size, dim);
                text_center(b, st.center().x, st.center().y + 13.0, size, dim);
            }
            None => text_center(kit::pick(&s, st.w, size, table_ui::width), st.center().x, st.center().y + 4.5, size, dim),
        }
    }

    /// The end of a hand: every seat's cards left face up at the seats (see
    /// `draw_online_seat`), and the settlement sheet: places, chops,
    /// left-overs, cóng and stuck, in practice points (or units), with the
    /// session scoreboard; PLAY AGAIN, LEAVE and RULES.
    fn draw_online_results(&self, o: &Online, v: &TienLenView, t: f32) {
        let Some(r) = &v.result else { return };
        let g = self.geo();
        let k = self.sheet_k(o.result_age);
        let won = r.finish.first().is_some_and(|&s| Some(s) == v.table.you);
        let title = tr(if r.aborted {
            S::TlAborted
        } else if won {
            S::TlYouWon
        } else {
            S::TlHandOver
        });
        let title = match points_note(r) {
            Some(note) => format!("{title} · {note}"),
            None => title.to_string(),
        };
        let empty = Vec::new();
        let (rows, foot) = match &self.reveal {
            Some((rows, foot)) => (rows, foot.as_deref()),
            None => (&empty, None),
        };
        let heads = [tr(S::TlPlaces), tr(S::TlChopsCol), tr(S::TlLeftovers)];
        let sheet = self.sheet_rect();
        card_ui::draw_sheet(sheet, &title, if won { GOLD } else { pal::WHITE }, &heads, tr(S::TlTotal), tr(S::TlSession), rows, foot, k);
        let again = self.again_rect();
        if let Some(s) = o.starts_in {
            let (at, n) = (self.next_hand_spot(sheet), s.ceil() as i32);
            label(format_args!("{} {n}s\n{n}s", tr(S::TlNextHand)), |l| {
                kit::label(l, at.center().x, at.center().y + 5.0, 13.0, at.w, crate::ui::size::LABEL, alpha(pal::DIM, k), 0.5);
            });
        }
        let me_ready = o.ready(v);
        self.button(again, tr(S::TlAgain), Kind::Primary, !me_ready);
        self.button(g.pass, tr(S::TlLeave), Kind::Danger, true);
        self.button(g.hint, tr(S::TlRules), Kind::Secondary, true);
        let _ = t;
    }

    /// The rules sheet over the table: every option and its value; the host
    /// changes them before a hand (each tap is sent; the table answers).
    fn draw_rules_sheet(&self, o: &Online, v: &TienLenView, l: &Lay) {
        art::rect(0.0, 0.0, self.lay.size.x, self.lay.size.y, alpha(INK, 0.6));
        let r = rules_of(o.host_setup.value(SetupKey::Rules, v.rules.into()) as u32);
        let editable = host_edits(v);
        let pay = tr(match r.payout {
            Payout::ByPlace => S::TlPayPlace,
            Payout::WinnerTakesAll => S::TlPayAll,
            Payout::ByCards => S::TlPayCards,
        });
        let rows: Vec<card_ui::OptionRow> = rule_rows(r)
            .iter()
            .map(|&(label, on)| card_ui::OptionRow {
                label: tr(label),
                value: match on {
                    Some(true) => tr(S::TlOn),
                    Some(false) => tr(S::TlOff),
                    None => pay,
                },
                // A payout the coins fix to "by place" shows dimmed (locked).
                on: on.unwrap_or(!v.table.stakes_on),
            })
            .collect();
        let hint = tr(if v.table.stakes_on {
            S::TlPayLocked
        } else if editable {
            S::TlRulesHostHint
        } else {
            S::TlRulesSeeHint
        });
        card_ui::draw_options(l.sheet, tr(S::TlRulesTitle), &rows, hint, editable, GOLD);
        let setup = host_setup(v);
        self.button(sheet_close(l, setup), tr(S::TlClose), Kind::Secondary, true);
        if setup {
            self.button(sheet_setup(l), tr(S::TlSetup), Kind::Primary, o.host_setup.can_reopen());
        }
    }

    /// Baseline of the line the current online screen writes its status on.
    pub(super) fn online_back_target(&self) -> Option<Rect> {
        let o = self.online.as_ref()?;
        matches!(o.screen, Screen::Joining | Screen::Error(_)).then(|| lay(self.portrait).back)
    }

    pub(super) fn online_status_y(&self) -> f32 {
        let waiting = |o: &Online| o.view.as_ref().is_some_and(|v| v.table.phase == TPhase::Waiting);
        match self.online.as_ref() {
            Some(o) if o.screen == Screen::Table && waiting(o) => waiting_status_y(&lay(self.portrait)),
            Some(o) if o.screen == Screen::Table => self.geo().note_y,
            _ => lay(self.portrait).note_y,
        }
    }

    /// JSON for the browser check's scripted player (tools/harness/plays/tien_len_online.js).
    pub(super) fn online_probe(&self, out: &mut String) {
        let (g, f) = (self.geo(), self.field_rect());
        let l = self.table_lay();
        let frac = |p: Vec2| (fixed((p.x - f.x) / f.w, 4), fixed((p.y - f.y) / f.h, 4));
        let o = self.online.as_ref().expect("online");
        let screen = match &o.screen {
            Screen::Lobby => "lobby",
            Screen::Joining => "joining",
            Screen::Error(_) => "error",
            Screen::Table => match o.view.as_ref().map(|v| v.table.phase) {
                Some(TPhase::Playing) => "playing",
                Some(TPhase::Results) | Some(TPhase::Closed) => "results",
                _ => "waiting",
            },
        };
        let v = o.view.as_ref();
        let _ = write!(
            out,
            "{{\"online\":true,\"screen\":\"{screen}\",\"phase\":\"{}\",\"ready\":{},\"lead\":{},\"code\":\"{}\",\"you\":{},\"hand\":{},\"ply\":{},\"humans\":{},\"error\":\"{}\",\"unsaved\":{},\"cards\":[",
            match self.phase {
                Phase::Deal => "deal",
                Phase::Play => "play",
                Phase::Over => "over",
                Phase::Rooms => "rooms",
            },
            self.can_act() && screen == "playing",
            self.table.trick.is_none(),
            v.and_then(|v| v.table.code.clone()).unwrap_or_default(),
            v.and_then(|v| v.table.you).map_or(-1, |y| y as i32),
            v.and_then(|v| v.hand.as_ref()).map_or(0, |h| h.n),
            v.and_then(|v| v.hand.as_ref()).map_or(0, |h| h.ply),
            v.map_or(0, |v| v.table.seats.iter().filter(|s| s.kind == SeatKind::Human).count()),
            match &o.screen {
                Screen::Error(e) => e.as_str(),
                _ => "",
            },
            unsaved(v),
        );
        let hand = self.hand_cards();
        let slots = self.slots(hand.len());
        for (i, (&c, &p)) in hand.iter().zip(&slots).enumerate() {
            let w = g.card_w;
            let (x, y) = frac(p - vec2(w * 0.3, self.lift(c) + w * 0.5));
            let _ = write!(out, "{}{{\"card\":\"{c}\",\"x\":{x},\"y\":{y},\"sel\":{}}}", if i > 0 { "," } else { "" }, self.selected.contains(c));
        }
        out.push_str("],\"hint\":");
        match (self.your_turn() && screen == "playing").then(|| self.suggestion()) {
            Some(Move::Play(p)) => {
                out.push('[');
                for (i, c) in p.iter().enumerate() {
                    let idx = hand.iter().position(|&h| h == c).unwrap_or(0);
                    let _ = write!(out, "{}{idx}", if i > 0 { "," } else { "" });
                }
                out.push(']');
            }
            _ => out.push_str("null"),
        }
        let mut button = |name: &str, r: Rect| {
            let (x, y) = frac(r.center());
            let _ = write!(out, ",\"{name}\":[{x},{y}]");
        };
        button("play", g.play);
        button("pass", g.pass);
        button("quick", l.quick);
        button("create", l.create);
        button("enter_code", l.code);
        button("back", l.back);
        button("share", l.share);
        button("start", l.start);
        button("leave", l.leave);
        button("kick", kick_rect(waiting_seat(self.portrait, 1)));
        button("again", self.again_rect());
        button("points_less", l.less);
        button("points_more", l.more);
        button("rules_button", if o.view.as_ref().is_some_and(|v| v.table.phase == TPhase::Results) { g.hint } else { l.rules });
        let setup = o.view.as_ref().is_some_and(host_setup);
        button("rules_close", sheet_close(&l, setup));
        button("setup_button", sheet_setup(&l));
        if o.screen == Screen::Table {
            let cx = self.chat_ctx();
            for (name, r) in o.chat.probe_buttons(&cx) {
                button(&name, r);
            }
        }
        // The host's seat setup in the waiting room: per other seat (by its
        // server number), what is there and where its buttons are.
        out.push_str(",\"setup\":[");
        for local in 1..SEATS as u8 {
            let seat = o.server_seat(local);
            let x = v.map(|v| &v.table.seats[seat as usize]);
            let kind = match x.map(|x| x.kind) {
                Some(SeatKind::Human) => "human",
                Some(SeatKind::Bot) => "bot",
                _ => "empty",
            };
            let [lvl, off, add] = seat_buttons(self.portrait, local);
            let (ax, ay) = frac(add.center());
            let (lx, ly) = frac(lvl.center());
            let (ox, oy) = frac(off.center());
            let _ = write!(
                out,
                "{}{{\"seat\":{seat},\"kind\":\"{kind}\",\"level\":{},\"add\":[{ax},{ay}],\"lvl\":[{lx},{ly}],\"off\":[{ox},{oy}]}}",
                if local > 1 { "," } else { "" },
                x.map_or(0, |x| x.level)
            );
        }
        let _ = write!(out, "],\"players\":{},\"points\":{}", v.map_or(0, |v| v.table.players()), v.map_or(0, |v| v.points));
        let place = v.and_then(|v| Some((v.result.as_ref()?, v.table.you?))).and_then(|(r, y)| r.finish.iter().position(|&s| s == y)).map_or(0, |p| p + 1);
        let reactions = o.chat.fun.reactions.len();
        let _ = write!(out, ",\"place\":{place},\"reactions\":{reactions},\"bubbles\":[");
        let cx = self.chat_ctx();
        let measure = |s: &str, size: f32| text_width(s, size);
        let room = crate::chat::room(&cx, &measure);
        let mut sep = "";
        for &(seat, id, _) in &o.chat.fun.reactions {
            let Some(spot) = cx.seats.iter().find(|s| s.seat == seat) else { continue };
            let (r, _) = crate::fun::reaction_box(&room, spot, id);
            let _ = write!(out, "{}[{},{},{},{},{}]", std::mem::replace(&mut sep, ","), fixed((r.x - f.x) / f.w, 4), fixed((r.y - f.y) / f.h, 4), fixed(r.w / f.w, 4), fixed(r.h / f.h, 4), o.rot(seat));
        }
        out.push(']');
        let _ = write!(out, ",\"rules\":{},\"rules_open\":{},\"rule_rows\":[", v.map_or(0, |v| v.rules), o.rules_open);
        for (i, r) in card_ui::option_rects(l.sheet, RULE_ROWS).iter().enumerate() {
            let (x, y) = frac(r.center());
            let _ = write!(out, "{}[{x},{y}]", if i > 0 { "," } else { "" });
        }
        // The end-of-hand reveal: every seat's cards left (server seats) and the units.
        out.push_str("],\"reveal\":");
        match v.and_then(|v| v.result.as_ref()).filter(|r| !r.aborted) {
            Some(r) => {
                let _ = write!(out, "{{\"hands\":[{}],\"out\":[{}],\"units\":[{}],\"places\":[{}],\"cong\":[{}],\"doubled\":{},\"earned\":{},\"points\":{}}}",
                    r.hands.iter().map(|&h| CardSet(h).len().to_string()).collect::<Vec<_>>().join(","),
                    r.out_with.iter().map(|&h| CardSet(h).len().to_string()).collect::<Vec<_>>().join(","),
                    r.units.iter().map(|u| u.to_string()).collect::<Vec<_>>().join(","),
                    r.places.iter().map(|u| u.to_string()).collect::<Vec<_>>().join(","),
                    r.cong.iter().map(|c| c.to_string()).collect::<Vec<_>>().join(","),
                    r.doubled,
                    r.earned.map_or("null".to_string(), |e| e.to_string()),
                    r.points.map_or("null".to_string(), |p| p.to_string()));
            }
            None => out.push_str("null"),
        }
        let tally = v.map_or(0, |v| v.tally.len());
        let sheet = fixed(if v.is_some_and(|v| v.table.phase == TPhase::Results) { self.sheet_k(o.result_age) } else { 0.0 }, 2);
        let _ = write!(out, ",\"tally\":{tally},\"sheet\":{sheet},\"last_play\":");
        match self.pile.last() {
            Some(p) => {
                let cards = p.cards.iter().fold(CardSet::EMPTY, |m, c| m.with(c.0));
                let _ = write!(out, "{{\"seat\":{},\"cards\":{},\"tag\":{}}}", o.server_seat(p.seat), cards.0, self.last_tagged());
            }
            None => out.push_str("null"),
        }
        out.push_str(",\"shown\":[");
        for s in 0..SEATS as u8 {
            let l = o.rot(s);
            let shown = match v {
                Some(v) if l > 0 => self.revealed_at(v, l),
                _ if l == 0 => self.table.hands[0],
                _ => CardSet::EMPTY,
            };
            let _ = write!(out, "{}{}", if s > 0 { "," } else { "" }, shown.0);
        }
        out.push_str("],\"out_with\":[");
        for s in 0..SEATS as u8 {
            let _ = write!(out, "{}{}", if s > 0 { "," } else { "" }, self.out_with[o.rot(s) as usize].0);
        }
        out.push(']');
        o.chat.probe(out);
        out.push('}');
    }
}

fn reconnect_pill(s: &str, width: f32, top: f32, measure: impl Fn(&str, f32) -> f32 + Copy) -> (Rect, &str, f32) {
    let room = width - 56.0;
    let s = kit::pick(s, room, 12.0, measure);
    let size = clampf(15.0 * room / measure(s, 15.0).max(1.0), 12.0, 15.0);
    let w = measure(s, size).min(room) + 24.0;
    (Rect::new(width / 2.0 - w / 2.0, top + 8.0, w, 28.0), s, size)
}

/// The host's REMOVE button under another player's seat in the waiting room.
fn kick_rect(avatar: Vec2) -> Rect {
    Rect::new(avatar.x - 48.0, avatar.y + 70.0, 96.0, 44.0)
}

/// The width of the field (the seat controls stay on it).
fn field_width(portrait: bool) -> f32 {
    if portrait { PORT.x } else { LAND.x }
}

/// The host's + BOT button under an empty seat in the waiting room.
fn add_rect(avatar: Vec2, portrait: bool) -> Rect {
    let x = clampf(avatar.x - 60.0, 8.0, field_width(portrait) - 128.0);
    Rect::new(x, avatar.y + 70.0, 120.0, 44.0)
}

/// The host's buttons under a bot's seat in the waiting room: its level
/// (tap for the next) and X (no bot). Kept on the field at the edges.
fn bot_controls(avatar: Vec2, portrait: bool) -> [Rect; 2] {
    let x = clampf(avatar.x - 74.0, 8.0, field_width(portrait) - 156.0);
    [Rect::new(x, avatar.y + 70.0, 96.0, 44.0), Rect::new(x + 104.0, avatar.y + 70.0, 44.0, 44.0)]
}

fn seat_buttons(portrait: bool, local: u8) -> [Rect; 3] {
    let av = waiting_seat(portrait, local);
    let [lvl, off] = bot_controls(av, portrait);
    [lvl, off, add_rect(av, portrait)]
}

// --- Drawn pieces ------------------------------------------------------------------

fn card_panel(r: Rect, edge: Color) {
    art::rrect(Rect::new(r.x, r.y + 5.0, r.w, r.h), 16.0, alpha(INK, 0.6));
    art::rrect(r, 16.0, edge);
    art::rrect_v(Rect::new(r.x + 2.5, r.y + 2.5, r.w - 5.0, r.h - 5.0), 14.0, mix(FACE_TOP, edge, 0.1), INK);
}

fn spinner(c: Vec2, t: f32) {
    for i in 0..8 {
        let a = i as f32 / 8.0 * std::f32::consts::TAU + t * 3.0;
        let k = (i as f32 / 8.0 + t * 0.8).fract();
        art::disc(c + vec2(a.cos(), a.sin()) * 18.0, 2.0 + 2.5 * k, alpha(RAIL, 0.3 + 0.7 * k));
    }
}

fn points_note(r: &proto::ResultView) -> Option<String> {
    match (r.earned, r.points) {
        (_, Some(n)) if n > 0 => Some(format!("+{n} {}", tr(S::Pts))),
        (Some(e), None) if e > 0 => Some(tr(S::Saving).to_string()),
        _ => None,
    }
}

fn unsaved(v: Option<&TienLenView>) -> bool {
    v.and_then(|v| v.result.as_ref()).is_some_and(|r| r.earned.is_some_and(|e| e > 0) && r.points.is_none())
}

#[cfg(test)]
mod cases;

fn tick(left: f32, now: f32) -> Option<Sfx> {
    let second = left.floor();
    (now < second && (1.0..=5.0).contains(&second)).then_some(if second == 1.0 { Sfx::TimerLast } else { Sfx::TimerTick })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tables::fake::FakeConn;
    use std::cell::RefCell;
    use std::rc::Rc;

    pub(super) fn online_game() -> (TienLen, Rc<RefCell<FakeConn>>) {
        let mut g = TienLen::new();
        let conn = Rc::new(RefCell::new(FakeConn::default()));
        g.with_conn(Box::new(conn.clone()));
        g.layout(false);
        (g, conn)
    }

    pub(super) fn tap(g: &mut TienLen, p: Vec2) {
        g.update(1.0 / 30.0, &Input { pointer: p, pointer_pressed: true, ..Input::default() });
        g.update(1.0 / 30.0, &Input::default());
    }

    pub(super) const GUARD: usize = (TAP_GUARD * 30.0) as usize + 2;

    pub(super) fn frames(g: &mut TienLen, n: usize) {
        for _ in 0..n {
            g.update(1.0 / 30.0, &Input::default());
        }
    }

    /// A "state" message as the page delivers it: this player at seat `you`,
    /// two humans and two bots, the hand given.
    /// A hand in a test message: number, ply, turn, this player's cards, the trick and who played it.
    pub(super) type TestHand = (u32, u32, u8, CardSet, Option<(CardSet, u8)>);

    pub(super) fn state(you: u8, phase: &str, hand: Option<TestHand>, extra: &str) -> String {
        let mut s = format!("t=state\ntable=r-ABCDEFGH\nkind=private\nroom=beginner\ncode=ABCDEFGH\nphase={phase}\nyou={you}\nwaiting=-1\nhost={}\nautoFinish=true\n", you == 0);
        for i in 0..4 {
            let human = i == 0 || i == 2;
            s += &format!("seats.{i}.kind={}\nseats.{i}.name={}\nseats.{i}.connected=true\nseats.{i}.cards=13\n", if human { "human" } else { "bot" }, ["Lan", "ECHO", "Minh", "VOLT"][i]);
        }
        if let Some((n, ply, turn, mine, trick)) = hand {
            s += &format!("hand.n={n}\nhand.ply={ply}\nhand.turn={turn}\nhand.turnLeft=20000\nhand.turnTotal=20000\nhand.mine={}\nhand.played=0\n", mine.0);
            if let Some((cards, by)) = trick {
                s += &format!("hand.trick.cards={}\nhand.trick.by={by}\n", cards.0);
            }
        }
        s + extra
    }

    pub(super) fn set(s: &str) -> CardSet {
        CardSet::parse(s).unwrap()
    }

    #[test]
    fn a_player_waiting_for_a_seat_hears_and_feels_nothing_of_the_bot_s_turn() {
        let (mut g, conn) = online_game();
        crate::device::buzzed();
        conn.borrow_mut().inbox.push(state(0, "playing", Some((1, 0, 0, set("4h 5d 6c"), None)), "").replace("you=0\nwaiting=-1\n", "waiting=0\n"));
        frames(&mut g, 60);
        assert!(g.table.turn == 0 && !g.seated(), "the bot in the seat to come is to move");
        g.online.as_mut().unwrap().timer = 5.5;
        frames(&mut g, 60);
        assert_eq!(crate::device::buzzed(), None, "no turn buzz, no five-second buzz");
    }

    #[test]
    fn a_play_the_table_refuses_shakes_and_buzzes() {
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "playing", Some((1, 0, 0, set("4h 5d 6c"), None)), ""));
        frames(&mut g, 60);
        crate::device::buzzed();
        conn.borrow_mut().inbox.push("t=refused\nreason=does_not_beat\n".to_string());
        frames(&mut g, 1);
        assert_eq!((g.note.map(|n| n.0), crate::device::buzzed()), (Some(Note::Refused(Refusal::DoesNotBeat)), Some([12, 40, 12])));
        assert!(g.wobble <= super::super::SHAKE);
    }

    #[test]
    fn the_player_s_last_five_seconds_tick_and_buzz_once() {
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "playing", Some((1, 0, 0, set("4h 5d 6c"), None)), ""));
        for _ in 0..300 {
            if g.your_turn() {
                break;
            }
            frames(&mut g, 1);
        }
        assert!(g.your_turn());
        g.online.as_mut().unwrap().timer = 5.5;
        crate::device::buzzed();
        frames(&mut g, 30);
        assert_eq!(crate::device::buzzed(), Some([15, 0, 0]), "a buzz at five seconds");
        frames(&mut g, 135);
        assert_eq!(crate::device::buzzed(), None, "and only that one");
        let mut left = 5.5f32;
        let mut ticks = Vec::new();
        while left > 0.0 {
            let now = (left - 1.0 / 30.0).max(0.0);
            ticks.extend(tick(left, now));
            left = now;
        }
        assert_eq!(ticks, [Sfx::TimerTick, Sfx::TimerTick, Sfx::TimerTick, Sfx::TimerTick, Sfx::TimerLast], "5, 4, 3, 2, then the last second");
    }

    #[test]
    fn back_from_the_hub_a_table_still_open_keeps_its_seat() {
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "waiting", None, "startsIn=0\n"));
        frames(&mut g, 2);
        conn.borrow_mut().status = Some(CStatus::Connected);
        open_online(tables::Start::Table("t-1".into()));
        g.reset();
        assert!(!conn.borrow().left && g.online.as_ref().is_some_and(|o| o.screen == Screen::Table), "Về bàn: the same table");
        open_online(tables::Start::Ask);
        g.reset();
        assert!(!conn.borrow().left && conn.borrow().codes_asked == 1, "Nhập mã: the prompt over the table");
        frames(&mut g, 2);
        assert!(!conn.borrow().left && g.online.as_ref().is_some_and(|o| o.screen == Screen::Table), "no code typed: back at the table");
    }

    #[test]
    fn a_code_joined_over_a_kept_table_starts_the_new_room_clean() {
        for room in [state(0, "waiting", None, "startsIn=0\n"), state(0, "playing", Some((1, 4, 0, set("4h 5d 6c"), Some((set("3d"), 3)))), "")] {
            let (mut g, conn) = online_game();
            conn.borrow_mut().inbox.push(room.clone());
            frames(&mut g, 2);
            conn.borrow_mut().status = Some(CStatus::Connected);
            let o = g.online.as_mut().unwrap();
            assert!(o.chat.receive("t=chat\nseat=1\nname=Minh\ntext=Chào cả nhà\nat=0"));
            o.host_setup.tap(SetupKey::Practice, 10, 20, ClientMsg::PracticePoints { points: 20 });
            g.selected = set("4h");
            g.order = g.hand_cards();
            g.pile.push(Played { cards: vec![(Card::parse("3d").unwrap(), Vec2::ZERO)], seat: 3, age: FLY });
            conn.borrow_mut().code = Some("ABCDEFGH".into());
            open_online(tables::Start::Ask);
            g.reset();
            frames(&mut g, 2);
            let o = g.online.as_ref().unwrap();
            assert!(o.chat.lines.is_empty() && o.host_setup.value(SetupKey::Practice, 10) == 10 && o.view.is_none(), "{room:.40}: the old room's chat and setup are gone");
            assert!(g.pile.is_empty() && g.selected.is_empty() && g.order.is_empty(), "{room:.40}: and its hand");
        }
    }

    #[test]
    fn a_room_asked_for_from_the_hub_replaces_a_table_still_open() {
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "playing", Some((1, 0, 0, set("4h 5d 6c"), None)), ""));
        frames(&mut g, 2);
        conn.borrow_mut().status = Some(CStatus::Connected);
        g.reset();
        assert!(g.online.is_some() && !conn.borrow().left, "back from the hub: the same table");
        open_online(tables::Start::Create);
        g.reset();
        assert!(conn.borrow().left, "the old table is left");
        assert!(g.online.as_ref().is_some_and(|o| o.screen == Screen::Joining) && take_pending().is_none(), "the new room is on its way");
    }

    #[test]
    fn the_hub_opens_a_new_room_or_the_code_prompt() {
        for (start, asks) in [(tables::Start::Create, false), (tables::Start::Ask, true)] {
            open_online(start);
            let mut g = TienLen::new();
            assert!(g.start_pending_online());
            let o = g.online.as_ref().unwrap();
            assert_eq!((o.screen == Screen::Joining, o.asked.is_some()), (true, asks));
        }
    }

    #[test]
    fn a_cancelled_code_prompt_goes_back_to_the_picker() {
        let mut g = TienLen::new();
        g.reset();
        let conn = Rc::new(RefCell::new(FakeConn::default()));
        g.enter_online_with(Box::new(conn.clone()), true);
        assert!(g.online.is_some(), "the page opens its prompt after this frame");
        frames(&mut g, 1);
        assert!(g.online.is_none());
        assert_eq!(g.phase, Phase::Rooms);
        conn.borrow_mut().inbox.push(state(0, "waiting", None, "startsIn=0\n"));
        g.enter_online_with(Box::new(conn.clone()), true);
        frames(&mut g, 1);
        assert!(g.online.is_none(), "a message left from before is not read while the prompt is open");
        assert!(!conn.borrow().left);
        conn.borrow_mut().code = Some("nope".into());
        g.enter_online_with(Box::new(conn.clone()), true);
        frames(&mut g, 20);
        assert_eq!(g.online.as_ref().map(|o| o.screen.clone()), Some(Screen::Error("unknown_room".into())), "not a room code: the error is shown");
        let mut out = Vec::new();
        g.targets(&mut out);
        assert!(out.iter().any(|t| t.0 == "back"), "its Back is a target");
        assert_eq!(conn.borrow().error, "", "from the prompt's answer, not the shared connection");
        assert_eq!(conn.borrow().inbox.len(), 1, "and the queue is not read");
        g.online_back(false);
        assert!(g.online.is_none() && !conn.borrow().left);
        conn.borrow_mut().inbox.clear();
        conn.borrow_mut().code = Some("ABCDEFGH".into());
        g.enter_online_with(Box::new(conn.clone()), true);
        frames(&mut g, 20);
        assert_eq!(g.online.as_ref().map(|o| o.screen.clone()), Some(Screen::Joining), "answered: joining");
    }

    #[test]
    fn a_bad_code_record_is_not_kept_for_another_games_join() {
        let mut g = TienLen::new();
        g.reset();
        let conn = Rc::new(RefCell::new(FakeConn { code: Some("nope".into()), ..FakeConn::default() }));
        g.enter_online_with(Box::new(conn.clone()), true);
        frames(&mut g, 2);
        assert!(g.online.as_ref().is_some_and(|o| o.asking()));
        conn.borrow_mut().status = Some(CStatus::Connected);
        conn.borrow_mut().prompts += 4 + 1;
        g.reset();
        assert!(g.online.is_none(), "the other game's connection is not taken for this table");
        assert!(!conn.borrow().left, "nor left");
    }

    #[test]
    fn the_table_is_read_under_the_hubs_sheet_and_leaving_a_hand_asks_first() {
        let (mut g, conn) = online_game();
        assert!(g.live_while_paused(), "an online table is never frozen by the hub's sheet");
        assert!(!g.leave_asks(), "no hand yet");
        let mine = set("3s 4h 5d 6c 7s 8h 9d Ts Jc Qd Kh As 2c");
        conn.borrow_mut().inbox.push(state(2, "playing", Some((1, 0, 3, mine, None)), ""));
        g.interrupted();
        g.update(1.0 / 30.0, &Input::default());
        assert!(conn.borrow().inbox.is_empty(), "the socket is read");
        assert_eq!(g.online.as_ref().unwrap().screen, Screen::Table);
        assert!(g.leave_asks(), "seated at a hand in play");
        let mut line = String::new();
        assert_eq!(g.bar_line(&mut line), (1, None), "hand 1, none ended yet");
        assert_eq!(line, format!("{} ABCDEFGH", tr(S::BarRoom)));
        assert!(crate::games::left_to_hub(&mut g), "a hand in play keeps the seat");
        conn.borrow_mut().status = Some(CStatus::Connected);
        g.reset();
        assert!(g.online.is_some() && !conn.borrow().left, "back from the lobby after leaving a hand in play: the same table");
        let extra = "result.n=1\nresult.units.0=-2\nresult.units.1=2\nresult.finish.0=1\nresult.finish.1=0\nresult.finish.2=2\nresult.finish.3=3\npractice.points=10\ntally.0.name=Lan\ntally.0.units=3\ntally.0.seat=0\ntally.1.name=Minh\ntally.1.units=-3\ntally.1.seat=2\n";
        conn.borrow_mut().inbox.push(state(2, "results", None, extra));
        frames(&mut g, 2);
        assert!(!g.leave_asks(), "between hands nothing is given up");
        assert_eq!(g.bar_line(&mut String::new()), (1, Some(-30)), "this seat's session, in points");
        conn.borrow_mut().taken = true;
        g.reset();
        assert!(g.online.is_none() && !conn.borrow().left, "another game took the page's socket: forgotten, never left");
    }

    #[test]
    fn backing_out_to_the_hub_with_no_hand_in_play_gives_the_table_up_as_leave_does() {
        for phase in ["waiting", "results"] {
            let (mut g, conn) = online_game();
            conn.borrow_mut().status = Some(CStatus::Connected);
            conn.borrow_mut().inbox.push(state(0, phase, None, ""));
            frames(&mut g, 2);
            assert!(!crate::games::left_to_hub(&mut g), "{phase}: nothing kept");
            assert!(conn.borrow().left, "{phase}: the table is told, so a host hands the room on");
        }
        let (mut g, conn) = online_game();
        conn.borrow_mut().status = Some(CStatus::Connected);
        conn.borrow_mut().inbox.push(state(0, "playing", Some((1, 0, 0, set("4h 5d 6c"), None)), "").replace("you=0\nwaiting=-1\n", "waiting=0\n"));
        frames(&mut g, 2);
        assert!(!crate::games::left_to_hub(&mut g) && !conn.borrow().left, "waiting for a seat during a hand: the place is kept");
    }

    #[test]
    fn a_table_joined_from_the_picker_goes_back_to_the_picker() {
        let (mut g, conn) = online_game();
        g.online.as_mut().unwrap().from_picker = true;
        conn.borrow_mut().inbox.push(state(0, "waiting", None, "startsIn=0\n"));
        frames(&mut g, 1);
        assert_eq!(g.online.as_ref().unwrap().screen, Screen::Table);
        g.online_leave();
        assert!(conn.borrow().left);
        assert!(g.online.is_none(), "not the online lobby the player never opened");
        assert_eq!(g.phase, Phase::Rooms);
    }

    #[test]
    fn the_lobby_joins_by_room_creates_rooms_and_asks_for_codes() {
        let (mut g, conn) = online_game();
        let l = lay(false);
        tap(&mut g, l.rooms[2].center());
        tap(&mut g, l.quick.center());
        assert_eq!(conn.borrow().joins, vec![(Join::Quick, "masters".to_string())]);
        assert_eq!(g.online.as_ref().unwrap().screen, Screen::Joining);
        // Cancel, then create a room in the picked room, then a code.
        tap(&mut g, l.back.center());
        assert!(conn.borrow().left);
        tap(&mut g, l.create.center());
        assert_eq!(conn.borrow().joins[1], (Join::Create, "masters".to_string()));
        tap(&mut g, l.back.center());
        tap(&mut g, l.code.center());
        assert_eq!(conn.borrow().codes_asked, 1);
        // BACK in the lobby returns to the offline room picker.
        frames(&mut g, 30);
        tap(&mut g, l.back.center());
        assert!(g.online.is_none());
        assert_eq!(g.phase, Phase::Rooms);
    }

    #[test]
    fn waiting_room_shares_and_the_host_starts() {
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "waiting", None, "startsIn=0\n"));
        frames(&mut g, 1);
        assert_eq!(g.online.as_ref().unwrap().screen, Screen::Table);
        let l = lay(false);
        tap(&mut g, l.share.center());
        assert_eq!(conn.borrow().shared, 1);
        tap(&mut g, l.start.center());
        assert_eq!(conn.borrow().sent.last().unwrap(), "{\"t\":\"start\"}");
    }

    #[test]
    fn a_hand_is_shown_from_this_seat_and_moves_are_sent_not_applied() {
        let (mut g, conn) = online_game();
        // Seat 2's hand, with the 3 of spades: it leads the first play.
        let mine = set("3s 4h 5d 6c 7s 8h 9d Ts Jc Qd Kh As 2c");
        conn.borrow_mut().inbox.push(state(2, "playing", Some((1, 0, 2, mine, None)), "hand.mustInclude=0\n"));
        frames(&mut g, 1);
        assert_eq!(g.phase, Phase::Deal);
        frames(&mut g, (DEAL_TIME * 30.0) as usize + 3);
        assert_eq!(g.phase, Phase::Play);
        // Turned: this player is seat 0, holding their own cards; the others hold 13 stand-ins.
        assert_eq!(g.table.hands[0], mine);
        assert_eq!(g.table.turn, 0);
        assert!((1..4).all(|s| g.table.cards_left(s) == 13));
        assert!((1..4).all(|s| g.table.hands[s].intersect(mine).is_empty()));
        frames(&mut g, GUARD);
        // A play without the 3 of spades is refused here, and nothing is sent.
        let slots = g.slots(13);
        let card_at = |i: usize| slots[i] + vec2(0.0, -20.0);
        let play = g.geo().play.center();
        tap(&mut g, card_at(1));
        tap(&mut g, play);
        assert!(conn.borrow().sent.is_empty());
        assert!(matches!(g.note, Some((Note::Refused(Refusal::MustInclude(_)), _))));
        // The 3 of spades alone is sent, with the ply; not applied locally.
        tap(&mut g, card_at(1));
        tap(&mut g, card_at(0));
        tap(&mut g, play);
        assert_eq!(conn.borrow().sent, vec![ClientMsg::Play { cards: set("3s").0, ply: 0 }.to_json()]);
        assert_eq!(g.table.hands[0], mine);
        assert!(!g.your_turn(), "waiting for the table's answer");
        tap(&mut g, play);
        assert_eq!(conn.borrow().sent.len(), 1);
        // The table's answer: the play happened; the pile shows it, from this seat.
        let after = mine.without(Card::parse("3s").unwrap());
        conn.borrow_mut().inbox.push(state(
            2,
            "playing",
            Some((1, 1, 3, after, Some((set("3s"), 2)))),
            "last.seat=2\nlast.move=1\nlast.chop=false\nlast.round=-1\nlast.finished=0\nlast.bot=false\n",
        ));
        frames(&mut g, 1);
        assert_eq!(g.table.hands[0], after);
        assert_eq!(g.table.turn, 1);
        assert_eq!(g.pile.len(), 1);
        assert_eq!(g.pile[0].seat, 0);
        assert_eq!(g.table.trick.unwrap().by, 0);
    }

    #[test]
    fn a_reconnect_shows_the_table_as_it_is_and_results_offer_play_again() {
        let (mut g, conn) = online_game();
        let mine = set("4h 5d 6c");
        conn.borrow_mut().inbox.push(state(0, "playing", Some((3, 40, 1, mine, Some((set("9c 9d"), 3)))), ""));
        frames(&mut g, 1);
        assert_eq!(g.phase, Phase::Play);
        assert_eq!(g.pile.len(), 1, "the trick on the table");
        assert_eq!(g.table.trick.unwrap().by, 3);
        frames(&mut g, 60);
        conn.borrow_mut().inbox.push(state(
            0,
            "results",
            None,
            "result.units.0=2\nresult.units.1=1\nresult.units.2=-1\nresult.units.3=-2\nresult.finish.0=0\nresult.finish.1=1\nresult.finish.2=2\nresult.finish.3=3\nstartsIn=15000\n",
        ));
        frames(&mut g, 2);
        let v = g.online.as_ref().unwrap().view.clone().unwrap();
        assert_eq!(v.result.as_ref().unwrap().finish, vec![0, 1, 2, 3]);
        let mut probe = String::new();
        g.probe(&mut probe);
        assert!(probe.contains("\"screen\":\"results\"") && probe.contains("\"place\":1"), "{probe}");
        let geo = g.geo();
        tap(&mut g, geo.play.center());
        assert_eq!(conn.borrow().sent.last().unwrap(), "{\"t\":\"again\"}");
        tap(&mut g, geo.pass.center());
        assert!(!conn.borrow().left, "a tap in the first moment of the results is ignored");
        frames(&mut g, (crate::card_ui::LEAVE_GUARD * 30.0) as usize + 2);
        tap(&mut g, geo.pass.center());
        assert!(conn.borrow().left);
    }

    #[test]
    fn a_pass_is_not_sent_while_the_table_passes_for_this_seat() {
        for (mine, sent) in [("9d", false), ("9d Kh", true)] {
            let (mut g, conn) = online_game();
            conn.borrow_mut().inbox.push(state(0, "playing", Some((1, 5, 0, set(mine), Some((set("5s 5c"), 3)))), ""));
            frames(&mut g, 2 + GUARD);
            assert!(g.your_turn(), "{mine}");
            let geo = g.geo();
            tap(&mut g, geo.pass.center());
            assert_eq!(conn.borrow().sent.contains(&ClientMsg::Pass { ply: 5 }.to_json()), sent, "{mine}");
            assert!(g.note.is_none() && g.wobble == 0.0, "{mine}");
        }
    }

    #[test]
    fn a_muted_seat_s_mark_stays_off_its_pass_pill_count_and_plate() {
        use crate::common::tests::font_width;
        let sides = crate::ui::Insets { top: 0.0, right: 47.0, bottom: 21.0, left: 47.0 };
        let more = [(vec2(568.0, 320.0), crate::ui::Insets::default()), (vec2(568.0, 320.0), sides), (vec2(740.0, 300.0), crate::ui::Insets::default())];
        for ((size, inset), three) in crate::table::tests::windows().into_iter().chain(more).flat_map(|w| [(w, false), (w, true)]) {
            let (mut g, conn) = online_game();
            let empty = if three { "seats.3.kind=empty\nseats.3.cards=0\n" } else { "" };
            conn.borrow_mut().inbox.push(state(0, "playing", Some((1, 5, 0, set("4h 5d 6c"), Some((set("3s"), 2)))), empty));
            frames(&mut g, 1);
            assert!(g.layout_fluid(size, inset));
            let cx = g.chat_ctx();
            let pill_w = font_width(tr(S::TlPassed), 13.0) + 16.0;
            let mut seen = 0;
            for spot in &cx.seats {
                let Some(pod) = (1..SEATS as u8).filter_map(|l| g.pod(l)).find(|p| p.at == spot.at) else { continue };
                seen += 1;
                let m = crate::chat::muted_at(&cx, spot).expect("a seat at the table has a mark");
                let r = crate::chat::MUTED * 1.25;
                let mark = Rect::new(m.x - r, m.y - r, 2.0 * r, 2.0 * r);
                let pill = Rect::new(pod.chip.x - pill_w / 2.0, pod.chip.y - 11.0, pill_w, 22.0);
                let geo = g.geo();
                let things = [("pass pill", pill), ("count", pod.rects()[3]), ("plate", pod.plate), ("chat button", cx.button), ("sticker button", cx.fun_button), ("Pass", geo.pass), ("Hint", geo.hint), ("Sort", geo.sort), ("Play", geo.play)];
                for (what, z) in things {
                    assert!(!mark.overlaps(&z), "{size} {inset:?} three {three}: the mute mark {mark:?} meets the {what} {z:?}");
                }
                assert!(mark.x >= inset.left - 0.01 && mark.right() <= size.x - inset.right + 0.01, "{size} {inset:?} three {three}: the mute mark {mark:?} leaves the safe area");
                assert!(m.distance(pod.at) >= 0.6 * pod.r, "{size} {inset:?} three {three}: the mute mark at {m} sits on the face at {}", pod.at);
            }
            assert!(seen > 0, "{size}: the seats have pods");
        }
    }

    #[test]
    fn a_long_name_beside_the_pile_stays_off_its_cards() {
        let notch = crate::ui::Insets { top: 0.0, right: 47.0, bottom: 21.0, left: 47.0 };
        let more = [(vec2(740.0, 300.0), Default::default()), (vec2(812.0, 330.0), notch), (vec2(568.0, 320.0), Default::default()), (vec2(667.0, 375.0), Default::default())];
        let mut beside = 0;
        for (size, inset) in crate::table::tests::windows().into_iter().chain(more) {
            let (mut g, conn) = online_game();
            conn.borrow_mut().inbox.push(state(0, "playing", Some((1, 5, 1, set("4h 5d 6c"), Some((set("3s"), 2)))), "seats.2.name=Silver Panda 94xy\n"));
            frames(&mut g, 1);
            assert!(g.layout_fluid(size, inset));
            frames(&mut g, 12);
            let (at, name, w) = g.pile_tag(2, crate::common::tests::font_width);
            let tag = Rect::new(at.x - w / 2.0, at.y - 11.0, w, 22.0);
            beside += g.lay.tag_beside as usize;
            let n = g.pile.last().map_or(0, |p| p.cards.len());
            for c in g.pile_slots(n) {
                assert!(!card_rect(c, g.geo().pile_w).overlaps(&tag), "{size} {inset:?}: {name:?} at {tag:?} is under the card at {c}");
            }
        }
        assert!(beside > 0, "some windows put the tag beside the pile");
    }

    #[test]
    fn a_jump_to_a_later_turn_of_this_seat_waits_out_the_tap_guard_again() {
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "playing", Some((1, 4, 0, set("4h 5d 6c 9d"), Some((set("3s"), 2)))), ""));
        frames(&mut g, 2 + GUARD);
        conn.borrow_mut().inbox.push(state(0, "playing", Some((1, 8, 0, set("4h 5d 6c 9d"), Some((set("8s"), 3)))), ""));
        frames(&mut g, 1);
        assert!(g.your_turn() && !g.can_act(), "this seat's turn again, at a later ply, and not ready yet");
        let p = g.geo().pass.center();
        tap(&mut g, p);
        assert!(conn.borrow().sent.is_empty(), "too soon after the jump: {:?}", conn.borrow().sent);
        frames(&mut g, GUARD);
        tap(&mut g, p);
        assert_eq!(conn.borrow().sent, vec![ClientMsg::Pass { ply: 8 }.to_json()]);
    }

    #[test]
    fn play_is_grey_for_a_pick_the_table_would_refuse_as_offline() {
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "playing", Some((1, 4, 0, set("3c 4c 9d"), Some((set("8s"), 3)))), ""));
        frames(&mut g, 2 + GUARD);
        let play = |g: &TienLen| g.controls().iter().any(|c| c.0 == g.geo().play && c.3);
        g.selected = set("3c");
        assert!(!play(&g), "a 3 does not beat an 8");
        g.selected = set("9d");
        assert!(play(&g));
        assert_eq!(g.play_label(), "Play Single 9\nPlay");
    }

    #[test]
    fn reactions_are_sent_by_number_and_shown_over_the_seat() {
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "playing", Some((1, 5, 1, set("4h 5d"), None)), ""));
        frames(&mut g, 1);
        let cx = g.chat_ctx();
        tap(&mut g, cx.fun_button.center());
        assert!(g.online.as_ref().unwrap().chat.fun.sheet);
        let s = crate::chat::sheet_lay(&cx);
        tap(&mut g, s.reacts[5].center());
        assert_eq!(conn.borrow().sent.last().unwrap(), &ClientMsg::React { id: 5 }.to_json());
        conn.borrow_mut().inbox.push("t=react\nseat=2\nid=1".to_string());
        frames(&mut g, 1);
        assert_eq!(g.online.as_ref().unwrap().chat.fun.reactions.len(), 1);
        assert_eq!(g.online.as_ref().unwrap().chat.fun.reactions[0].0, 2);
    }

    #[test]
    fn a_failed_join_shows_why_and_goes_back() {
        let (mut g, conn) = online_game();
        let l = lay(true);
        g.layout(true);
        tap(&mut g, l.quick.center());
        {
            let mut c = conn.borrow_mut();
            c.status = Some(CStatus::Failed);
            c.error = "table_full".into();
        }
        frames(&mut g, 1);
        assert_eq!(g.online.as_ref().unwrap().screen, Screen::Error("table_full".into()));
        tap(&mut g, l.back.center());
        assert_eq!(g.online.as_ref().unwrap().screen, Screen::Lobby);
    }

    #[test]
    fn a_grey_pass_released_in_the_frame_the_card_lands_sends_nothing() {
        let (mut g, conn) = online_game();
        let mine = set("4h 5d 6c");
        conn.borrow_mut().inbox.push(state(0, "playing", Some((1, 4, 3, mine, Some((set("3s"), 2)))), ""));
        frames(&mut g, 1);
        let last = format!("last.seat=3\nlast.move={}\nlast.chop=false\nlast.round=-1\nlast.finished=0\nlast.bot=true\n", set("4s").0);
        conn.borrow_mut().inbox.push(state(0, "playing", Some((1, 5, 0, mine, Some((set("4s"), 3)))), &last));
        frames(&mut g, 1);
        assert!(g.busy() && g.table.turn == 0, "the bot's card is in the air");
        let p = g.geo().pass.center();
        let hold = |g: &mut TienLen, pressed| g.update(1.0 / 30.0, &Input { pointer: p, pointer_pressed: pressed, pointer_down: true, ..Input::default() });
        hold(&mut g, true);
        while g.pile.last().is_some_and(|x| x.age + 1.0 / 30.0 < FLY) {
            hold(&mut g, false);
        }
        let sent = conn.borrow().sent.len();
        g.update(1.0 / 30.0, &Input { pointer: p, ..Input::default() });
        assert!(g.your_turn(), "the card landed in that frame");
        assert_eq!(conn.borrow().sent.len(), sent, "and nothing was sent: {:?}", conn.borrow().sent);
    }

    #[test]
    fn a_grey_pass_released_as_a_refusal_frees_the_turn_sends_nothing() {
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "playing", Some((1, 4, 0, set("4h 5d 6c"), Some((set("3s"), 2)))), ""));
        frames(&mut g, 10 + GUARD);
        assert!(g.your_turn());
        let p = g.geo().pass.center();
        tap(&mut g, p);
        let sent = conn.borrow().sent.len();
        assert!(sent > 0 && !g.your_turn(), "the pass is sent and Qua waits for the table");
        g.update(1.0 / 30.0, &Input { pointer: p, pointer_pressed: true, pointer_down: true, ..Input::default() });
        conn.borrow_mut().inbox.push("t=refused\nreason=busy\n".to_string());
        g.update(1.0 / 30.0, &Input { pointer: p, ..Input::default() });
        assert!(g.your_turn(), "the refusal gave the turn back in that frame");
        assert_eq!(conn.borrow().sent.len(), sent, "and the release sent nothing: {:?}", conn.borrow().sent);
    }

    #[test]
    fn a_held_remove_is_dropped_when_its_player_leaves_and_a_namesake_sits_in_one_batch() {
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "waiting", None, ""));
        frames(&mut g, 1);
        let at = kick_rect(waiting_seat(false, 2)).center();
        g.update(1.0 / 30.0, &Input { pointer: at, pointer_pressed: true, pointer_down: true, ..Input::default() });
        {
            let mut c = conn.borrow_mut();
            c.inbox.push(state(0, "waiting", None, "seats.2.kind=empty\nseats.2.name=\n"));
            c.inbox.push(state(0, "waiting", None, ""));
        }
        let sent = conn.borrow().sent.len();
        g.update(1.0 / 30.0, &Input { pointer: at, pointer_down: true, ..Input::default() });
        g.update(1.0 / 30.0, &Input { pointer: at, ..Input::default() });
        assert_eq!(conn.borrow().sent.len(), sent, "no kick for the newcomer: {:?}", conn.borrow().sent);
        tap(&mut g, at);
        assert_eq!(conn.borrow().sent.last().unwrap(), "{\"t\":\"kick\",\"seat\":2}", "a fresh tap removes them");
    }

    #[test]
    fn the_host_removes_a_player_from_the_waiting_room() {
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "waiting", None, ""));
        frames(&mut g, 1);
        // Seat 2 (Minh, a person) sits at the top, local seat 2.
        let r = kick_rect(waiting_seat(false, 2));
        tap(&mut g, r.center());
        assert_eq!(conn.borrow().sent.last().unwrap(), "{\"t\":\"kick\",\"seat\":2}");
        // A bot's seat has no REMOVE button (its buttons set up the bot instead).
        tap(&mut g, kick_rect(waiting_seat(false, 1)).center());
        frames(&mut g, 15);
        assert!(!conn.borrow().sent.last().unwrap().contains("kick"));
        // Removed: the reason is shown.
        {
            let mut c = conn.borrow_mut();
            c.status = Some(CStatus::Failed);
            c.error = proto::CLOSE_REMOVED.to_string();
        }
        frames(&mut g, 1);
        assert_eq!(g.online.as_ref().unwrap().screen, Screen::Error(proto::CLOSE_REMOVED.to_string()));
        assert_eq!(error_text(&proto::CLOSE_REMOVED.to_string()), tr(S::TlErrRemoved));
    }

    #[test]
    fn the_lock_out_lines_wrap_inside_the_error_panel_at_full_size() {
        use crate::i18n::{set_lang, Lang};
        let panel = lay(true).panel;
        for lang in [Lang::En, Lang::Vi] {
            set_lang(lang);
            for s in [S::TlErrGuestShare, S::TlErrDailyHands] {
                let wide = |t: &str| t.chars().count() as f32 * ERROR_SIZE * 0.6;
                let lines = error_lines(tr(s), panel.w - 30.0, wide);
                assert!(ERROR_LINE * lines.len() as f32 + 32.0 <= panel.h, "{s:?}: {lines:?}");
                assert!(lines.iter().all(|line| wide(line) <= panel.w - 30.0), "{s:?}: {lines:?}");
            }
        }
        set_lang(Lang::En);
    }

    #[test]
    fn the_host_adds_removes_and_levels_bots_and_starts_only_with_two() {
        for portrait in [false, true] {
            let (mut g, conn) = online_game();
            g.layout(portrait);
            // Lan (host) at 0, ECHO a bot (Easy) at 1, Minh at 2, VOLT (Hard) at 3.
            conn.borrow_mut().inbox.push(state(0, "waiting", None, "seats.1.level=0\nseats.3.level=2\n"));
            frames(&mut g, 1);
            let [level, off] = bot_controls(waiting_seat(portrait, 1), portrait);
            tap(&mut g, level.center());
            frames(&mut g, 15);
            assert_eq!(conn.borrow().sent.last().unwrap(), "{\"t\":\"seat\",\"seat\":1,\"bot\":1}");
            conn.borrow_mut().inbox.push(state(0, "waiting", None, "seats.1.level=1\nseats.3.level=2\n"));
            frames(&mut g, 1);
            tap(&mut g, off.center());
            frames(&mut g, 15);
            assert_eq!(conn.borrow().sent.last().unwrap(), "{\"t\":\"seat\",\"seat\":1,\"bot\":-1}");
            // Hard goes round to Easy.
            tap(&mut g, bot_controls(waiting_seat(portrait, 3), portrait)[0].center());
            frames(&mut g, 15);
            assert_eq!(conn.borrow().sent.last().unwrap(), "{\"t\":\"seat\",\"seat\":3,\"bot\":0}");
            conn.borrow_mut().inbox.push(state(0, "waiting", None, "seats.1.kind=empty\nseats.3.level=0\n"));
            frames(&mut g, 1);
            // Alone: + BOT on the empty seats; START does nothing until two are at the table.
            conn.borrow_mut().inbox.push(state(0, "waiting", None, "seats.1.kind=empty\nseats.2.kind=empty\nseats.3.kind=empty\n"));
            frames(&mut g, 1);
            let n = conn.borrow().sent.len();
            tap(&mut g, lay(portrait).start.center());
            assert_eq!(conn.borrow().sent.len(), n, "{portrait}: START with one player");
            tap(&mut g, add_rect(waiting_seat(portrait, 2), portrait).center());
            frames(&mut g, 15);
            assert_eq!(conn.borrow().sent.last().unwrap(), "{\"t\":\"seat\",\"seat\":2,\"bot\":1}");
            // Anywhere on + BOT counts (between where a bot's two buttons would be, too).
            let r = add_rect(waiting_seat(portrait, 1), portrait);
            tap(&mut g, vec2(waiting_seat(portrait, 1).x + 16.0, r.center().y));
            assert_eq!(g.online.as_ref().unwrap().host_setup.value(SetupKey::Seat(1), -2), 1, "{portrait}: + BOT has no dead strip");
            conn.borrow_mut().inbox.push(state(0, "waiting", None, "seats.1.kind=empty\nseats.2.kind=bot\nseats.2.level=1\nseats.3.kind=empty\n"));
            frames(&mut g, 1);
            tap(&mut g, lay(portrait).start.center());
            assert_eq!(conn.borrow().sent.last().unwrap(), "{\"t\":\"seat\",\"seat\":1,\"bot\":1}", "{portrait}: START sends the bot the host sees first");
            conn.borrow_mut().inbox.push(state(0, "waiting", None, "seats.1.kind=bot\nseats.1.level=1\nseats.2.kind=bot\nseats.2.level=1\nseats.3.kind=empty\n"));
            frames(&mut g, 2);
            assert_eq!(conn.borrow().sent.last().unwrap(), "{\"t\":\"start\"}", "{portrait}: then START, once the table shows it");
        }
    }

    #[test]
    fn the_host_steps_practice_points_and_results_show_them() {
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "waiting", None, "practice.points=10\n"));
        frames(&mut g, 1);
        let l = lay(false);
        tap(&mut g, l.more.center());
        frames(&mut g, 15);
        assert_eq!(conn.borrow().sent.last().unwrap(), "{\"t\":\"practice\",\"points\":20}");
        conn.borrow_mut().inbox.push(state(0, "waiting", None, "practice.points=20\n"));
        frames(&mut g, 1);
        tap(&mut g, l.less.center());
        tap(&mut g, l.less.center());
        frames(&mut g, 15);
        assert_eq!(conn.borrow().sent.last().unwrap(), "{\"t\":\"practice\",\"points\":5}");
        assert_eq!(tables::step(&tables::PRACTICE_POINTS, 100, true), 100);
        assert_eq!(tables::step(&tables::PRACTICE_POINTS, 1, false), 1);
        assert_eq!(tables::step(&tables::PRACTICE_POINTS, 7, true), 10);
        // Not the host: no stepper.
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(2, "waiting", None, "practice.points=10\n"));
        frames(&mut g, 1);
        tap(&mut g, l.more.center());
        assert!(conn.borrow().sent.iter().all(|m| !m.contains("practice")));
    }

    #[test]
    fn a_held_stepper_is_dropped_when_the_points_change_under_it() {
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "waiting", None, "practice.points=10\n"));
        frames(&mut g, 1);
        let at = lay(false).less.center();
        g.update(1.0 / 30.0, &Input { pointer: at, pointer_pressed: true, pointer_down: true, ..Input::default() });
        conn.borrow_mut().inbox.push(state(0, "waiting", None, "practice.points=20\n"));
        let sent = conn.borrow().sent.len();
        g.update(1.0 / 30.0, &Input { pointer: at, ..Input::default() });
        assert_eq!(conn.borrow().sent.len(), sent, "no step from a value the host never saw");
        tap(&mut g, at);
        frames(&mut g, 15);
        assert_eq!(conn.borrow().sent.last().unwrap(), "{\"t\":\"practice\",\"points\":10}", "a fresh tap steps from 20");
    }

    #[test]
    fn a_held_rule_row_is_dropped_when_a_refusal_puts_the_rule_back() {
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "waiting", None, "rules=23\n"));
        frames(&mut g, 1);
        let l = lay(false);
        tap(&mut g, l.rules.center());
        let row = card_ui::option_rects(l.sheet, RULE_ROWS)[1].center();
        tap(&mut g, row);
        assert_eq!(g.online.as_ref().unwrap().host_setup.value(SetupKey::Rules, 23), 23 & !2);
        g.update(1.0 / 30.0, &Input { pointer: row, pointer_pressed: true, pointer_down: true, ..Input::default() });
        conn.borrow_mut().inbox.push("t=refused\nreason=busy\n".to_string());
        let sent = conn.borrow().sent.len();
        g.update(1.0 / 30.0, &Input { pointer: row, ..Input::default() });
        assert_eq!(conn.borrow().sent.len(), sent, "no toggle from a value the host no longer sees");
        tap(&mut g, row);
        assert_eq!(g.online.as_ref().unwrap().host_setup.value(SetupKey::Rules, 23), 23 & !2, "a fresh tap toggles what is shown");
        frames(&mut g, 15);
        assert!(conn.borrow().sent.is_empty(), "the table said busy: setup is held a moment");
        frames(&mut g, 12 * 30);
        assert_eq!(conn.borrow().sent.last().unwrap(), &ClientMsg::Rules { rules: 23 & !2 }.to_json(), "then sent");
    }

    #[test]
    fn the_hand_says_who_was_dealt_in_not_the_seats_now() {
        let (mut g, conn) = online_game();
        // Seat 3 left during the results of a three-player hand (0, 1, 3 dealt in):
        // its seat is empty now, but it was in this hand.
        let hand = Some((1, 4, 0, set("3d 4d"), None));
        conn.borrow_mut().inbox.push(state(0, "playing", hand, "hand.seated=11\nseats.2.kind=empty\nseats.3.kind=empty\n"));
        frames(&mut g, 1);
        assert_eq!(g.table.seated, [true, true, false, true]);
        // Without the mask (an older server), the seats decide.
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "playing", hand, "seats.2.kind=empty\n"));
        frames(&mut g, 1);
        assert_eq!(g.table.seated, [true, true, false, true]);
    }

    #[test]
    fn a_player_whose_seat_was_given_up_can_sit_down_again() {
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "waiting", None, "you=-1\nhost=false\nseats.0.kind=empty\n"));
        frames(&mut g, 1);
        tap(&mut g, lay(false).start.center());
        assert_eq!(conn.borrow().sent.last().unwrap(), "{\"t\":\"again\"}");
    }

    #[test]
    fn every_dealt_opponent_has_a_seat_and_a_join_at_the_results_takes_the_result_s_seats() {
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "playing", Some((1, 5, 1, set("4h 5d"), None)), "hand.seated=14
"));
        frames(&mut g, 1);
        g.layout(false);
        assert_eq!(g.table.seated, [false, true, true, true]);
        assert!((1..4).all(|l| g.pod(l).is_some()), "three opponents dealt in, three seats");
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "results", None, "result.n=1\nresult.units.0=1\nresult.units.1=-1\nresult.finish.0=0\nresult.finish.1=1\nresult.finish.2=3\nseats.2.kind=empty\n"));
        frames(&mut g, 1);
        g.layout(false);
        assert_eq!(g.table.seated, [true, true, false, true]);
        assert!(g.pod(2).is_none() && g.pod(3).is_some());
        let o = g.online.as_mut().unwrap();
        o.chat.fun.reaction(2, 0);
        o.chat.fun.reaction(3, 0);
        let mut out = String::new();
        g.online_probe(&mut out);
        let bubbles = &out[out.find("\"bubbles\":").unwrap()..];
        assert!(bubbles.starts_with("\"bubbles\":[[") && !bubbles.contains("[,"), "{}", &bubbles[..60]);
    }

    #[test]
    fn the_rules_sheet_fits_every_window_at_the_results() {
        let notch = crate::ui::Insets { top: 47.0, right: 0.0, bottom: 34.0, left: 0.0 };
        let more = [(vec2(320.0, 460.0), Default::default()), (vec2(740.0, 300.0), Default::default()), (vec2(360.0, 380.0), Default::default()), (vec2(320.0, 460.0), notch)];
        for (size, inset) in crate::table::tests::windows().into_iter().chain(more) {
            let (mut g, conn) = online_game();
            conn.borrow_mut().inbox.push(state(0, "results", None, "result.n=1\nresult.units.0=1\nresult.units.1=-1\nresult.finish.0=0\nresult.finish.1=1\nchat=on\n"));
            frames(&mut g, 1);
            assert!(g.layout_fluid(size, inset));
            let l = g.table_lay();
            let at = format!("{size} {inset:?}");
            assert!(l.sheet.y >= g.lay.app_bar.bottom() && l.sheet.bottom() <= size.y - inset.bottom && l.sheet.x >= 0.0 && l.sheet.right() <= size.x, "{at}: {:?}", l.sheet);
            let one_column = l.sheet.h - 86.0 >= 44.0 * RULE_ROWS as f32;
            for lang in [crate::i18n::Lang::En, crate::i18n::Lang::Vi] {
                crate::i18n::set_lang(lang);
                for r in card_ui::option_rects(l.sheet, RULE_ROWS) {
                    for value in [S::TlOn, S::TlOff, S::TlPayPlace, S::TlPayAll, S::TlPayCards].map(tr) {
                        let chip = card_ui::option_chip(r, crate::common::tests::font_width(value, 14.0));
                        assert!(chip.x - r.x - 18.0 >= 40.0, "{at} {lang:?}: {value:?} leaves its label {} in {r:?}", chip.x - r.x - 18.0);
                    }
                }
            }
            crate::i18n::set_lang(crate::i18n::Lang::En);
            for r in card_ui::option_rects(l.sheet, RULE_ROWS) {
                assert!(r.h + 4.0 >= 44.0 && r.w >= if one_column { 199.9 } else { 120.0 } && r.y >= l.sheet.y && r.bottom() <= l.sheet.bottom() - 30.0 && r.right() <= l.sheet.right(), "{at}: row {r:?} in {:?}", l.sheet);
            }
            for b in [sheet_close(&l, true), sheet_setup(&l)] {
                assert!(b.y >= g.lay.app_bar.bottom() && b.bottom() <= size.y && b.right() <= size.x && !b.overlaps(&l.sheet), "{at}: {b:?} by {:?}", l.sheet);
            }
        }
    }

    #[test]
    fn the_rules_sheet_shows_the_options_and_only_the_host_changes_them() {
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "waiting", None, "rules=23\n"));
        frames(&mut g, 1);
        let l = lay(false);
        tap(&mut g, l.rules.center());
        assert!(g.online.as_ref().unwrap().rules_open);
        let rows = card_ui::option_rects(l.sheet, RULE_ROWS);
        // Cóng off; then the payout from by place to nhất ăn tất.
        tap(&mut g, rows[1].center());
        frames(&mut g, 15);
        assert_eq!(conn.borrow().sent.last().unwrap(), &ClientMsg::Rules { rules: 23 & !2 }.to_json());
        conn.borrow_mut().inbox.push(state(0, "waiting", None, &format!("rules={}\n", 23 & !2)));
        frames(&mut g, 1);
        tap(&mut g, rows[5].center());
        frames(&mut g, 15);
        assert_eq!(conn.borrow().sent.last().unwrap(), &ClientMsg::Rules { rules: (23 & !2) | 32 }.to_json());
        tap(&mut g, l.close.center());
        assert!(!g.online.as_ref().unwrap().rules_open);
        // Another player reads them and cannot change them.
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(2, "waiting", None, "rules=23\n"));
        frames(&mut g, 1);
        tap(&mut g, l.rules.center());
        assert!(g.online.as_ref().unwrap().rules_open);
        tap(&mut g, rows[0].center());
        assert!(conn.borrow().sent.iter().all(|m| !m.contains("rules")), "{:?}", conn.borrow().sent);
        // The page checks a play as the table will: no finish on 2s.
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "playing", Some((1, 4, 0, set("2h"), None)), "rules=31\nseats.0.cards=1\n"));
        frames(&mut g, 120);
        assert_eq!(g.table.check(0, Move::Play(set("2h"))), Err(Refusal::NoFinishOnTwos));
    }

    #[test]
    fn the_results_show_every_hand_the_breakdown_and_the_session() {
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "playing", Some((1, 3, 1, set("3s 4s"), None)), ""));
        frames(&mut g, 120);
        // Seat 3 cóng: 13 cards left; seat 1 won; units by place, doubled.
        let hands = [set("3s 4s").0, 0, set("5d 6d").0, FULL_DECK.minus(set("3s 4s 5d 6d")).iter().take(13).fold(CardSet::EMPTY, CardSet::with).0];
        let mut extra = String::from("result.units.0=-2\nresult.units.1=12\nresult.units.2=-2\nresult.units.3=-8\nresult.finish.0=1\nresult.finish.1=0\nresult.finish.2=2\nresult.finish.3=3\nresult.breakdown.doubled=true\nresult.breakdown.cong.3=true\n");
        for (i, h) in hands.iter().enumerate() {
            extra += &format!("result.hands.{i}={h}\nresult.breakdown.places.{i}={}\n", [-2, 12, -2, -8][i]);
        }
        extra += "tally.0.name=Lan\ntally.0.units=-2\ntally.0.seat=0\ntally.1.name=ECHO\ntally.1.units=12\ntally.1.seat=1\n";
        conn.borrow_mut().inbox.push(state(0, "results", None, &extra));
        frames(&mut g, 2);
        let v = g.online.as_ref().unwrap().view.clone().unwrap();
        let r = v.result.unwrap();
        assert!(r.doubled && r.cong[3]);
        assert_eq!(CardSet(r.hands[3]).len(), 13);
        assert_eq!(v.tally.len(), 2);
        // The local table holds every seat's cards left, for the reveal.
        assert_eq!(g.table.hands[3], CardSet(hands[3]));
        assert_eq!(g.table.hands[2], set("5d 6d"));
        assert!(g.table.cong[3]);
        let mut probe = String::new();
        g.probe(&mut probe);
        assert!(probe.contains("\"reveal\":{\"hands\":[2,0,2,13]"), "{probe}");
    }

    #[test]
    fn the_sheet_title_tells_the_hands_weekly_points_once_banked_and_saving_before() {
        let r = |extra: &str| TienLenView::from_fields(&Fields::parse(&format!("t=state\nresult.units.0=1\n{extra}"))).unwrap().result.unwrap();
        assert_eq!(points_note(&r("result.earned=23\nresult.points=23")), Some(format!("+23 {}", tr(S::Pts))));
        assert_eq!(points_note(&r("result.earned=23\nresult.points=4")), Some(format!("+4 {}", tr(S::Pts))), "capped: what was banked");
        assert_eq!(points_note(&r("result.earned=23")), Some(tr(S::Saving).to_string()));
        assert_eq!(points_note(&r("result.earned=23\nresult.points=0")), None, "capped at 0: nothing, as offline");
        assert_eq!(points_note(&r("")), None, "the seat earns nothing");
    }

    #[test]
    fn the_points_in_the_sheet_title_fit_at_12_or_more_and_the_caption_under_the_pile_at_13() {
        use crate::common::tests::font_width;
        for lang in [crate::i18n::Lang::En, crate::i18n::Lang::Vi] {
            crate::i18n::set_lang(lang);
            for (w, h) in [(320.0, 568.0), (390.0, 844.0), (844.0, 390.0)] {
                for (extra, finish) in [("result.earned=65\nresult.points=65", 0), ("result.earned=65", 1)] {
                    let (mut g, conn) = online_game();
                    let [deal, end] = ended_with_cards(&[0, 1, 2, 3], finish, 3);
                    conn.borrow_mut().inbox.push(state(0, "playing", Some((1, 30, 3, set("4h 5d"), Some((set("Qs"), 1)))), &deal));
                    frames(&mut g, 90);
                    conn.borrow_mut().inbox.push(state(0, "results", None, &format!("{end}\n{extra}\n")));
                    frames(&mut g, 90);
                    assert!(g.layout_fluid(vec2(w, h), crate::ui::Insets::default()));
                    let r = g.online.as_ref().unwrap().view.as_ref().unwrap().result.clone().unwrap();
                    let title = format!("{} · {}", tr(if finish == 0 { S::TlYouWon } else { S::TlHandOver }), points_note(&r).unwrap());
                    let room = g.sheet_rect().w - 30.0;
                    assert!(font_width(&title, 12.0) <= room, "{lang:?} {w}x{h}: {title:?} at 12 in {room}");
                    let caption = tr(S::TlPracticeTable).split('\n').next().unwrap_or_default();
                    assert!(font_width(caption, crate::ui::size::LABEL) <= g.lay.felt.w - 16.0, "{lang:?} {w}x{h}: {caption:?} under the pile");
                }
            }
        }
        crate::i18n::set_lang(crate::i18n::Lang::En);
    }

    #[test]
    fn the_reveal_carries_the_points_and_a_close_before_the_bank_says_they_were_not_saved() {
        for (extra, banked) in [("result.earned=23\nresult.points=23\n", true), ("result.earned=23\n", false)] {
            let (mut g, conn) = online_game();
            conn.borrow_mut().inbox.push(state(0, "playing", Some((1, 3, 1, set("3s 4s"), None)), ""));
            frames(&mut g, 120);
            conn.borrow_mut().inbox.push(state(0, "results", None, &format!("result.units.0=2\nresult.units.1=-2\nresult.finish.0=0\nresult.finish.1=1\n{extra}")));
            frames(&mut g, 2);
            let mut probe = String::new();
            g.probe(&mut probe);
            assert!(probe.contains(if banked { "\"earned\":23,\"points\":23" } else { "\"earned\":23,\"points\":null" }), "{probe}");
            {
                let mut c = conn.borrow_mut();
                c.status = Some(CStatus::Failed);
                c.error = proto::CLOSE_TABLES_FULL.to_string();
            }
            frames(&mut g, 1);
            let mut probe = String::new();
            g.probe(&mut probe);
            assert!(probe.contains(&format!("\"unsaved\":{}", !banked)), "{probe}");
        }
    }

    pub(super) fn end_of_hand(n: u32, plies: u32, extra: &str) -> String {
        format!(
            "last.seat=3\nlast.move={}\nlast.chop=false\nlast.round=-1\nlast.finished=2\nlast.bot=true\n\
             result.n={n}\nresult.plies={plies}\n\
             result.units.0=4\nresult.units.1=-4\nresult.units.2=-2\nresult.units.3=2\n\
             result.finish.0=0\nresult.finish.1=3\nresult.finish.2=2\nresult.finish.3=1\n\
             result.hands.0=0\nresult.hands.1={}\nresult.hands.2={}\nresult.hands.3=0\n\
             result.outWith.0={}\nresult.outWith.1=0\nresult.outWith.2=0\nresult.outWith.3={}\n{extra}",
            set("Kh").0,
            set("6c 7c 8c").0,
            set("4h 5d").0,
            set("2s 2h").0,
            set("Kh").0,
        )
    }

    pub(super) fn pile_cards(g: &TienLen) -> Vec<Vec<Card>> {
        g.pile.iter().map(|p| p.cards.iter().map(|c| c.0).collect()).collect()
    }

    pub(super) fn sheet(g: &TienLen) -> f32 {
        g.sheet_k(g.online.as_ref().unwrap().result_age)
    }

    #[test]
    fn the_last_play_lands_and_each_seat_shows_the_play_it_went_out_with() {
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(2, "playing", Some((1, 30, 3, set("4h 5d"), Some((set("Qs"), 1)))), ""));
        frames(&mut g, 120);
        let piles = g.pile.len();
        conn.borrow_mut().inbox.push(state(2, "results", None, &end_of_hand(1, 31, "")));
        frames(&mut g, 2);
        assert_eq!(g.pile.len(), piles + 1);
        assert_eq!(g.pile.last().unwrap().seat, 1);
        assert_eq!(pile_cards(&g).last().unwrap(), &vec![Card::parse("Kh").unwrap()]);
        assert_eq!(g.out_with[2], set("2s 2h"));
        assert_eq!(g.out_with[1], set("Kh"));
        assert!(g.out_with[0].is_empty() && g.out_with[3].is_empty());
        assert_eq!((g.end_cards(1), g.end_cards(2)), (None, Some((set("2s 2h"), true))), "the Kh on the pile is not shown again at its seat");
        assert_eq!(g.table.hands[3], set("6c 7c 8c"));
        assert_eq!(g.phase, Phase::Over);
        assert_eq!(sheet(&g), 0.0, "the sheet waits while the play lands");
        frames(&mut g, 70);
        assert!(sheet(&g) > 0.99);
        assert_eq!(g.end_cards(1), Some((set("Kh"), true)), "the pile gone under the results, the Kh shows at its seat");
        let mut probe = String::new();
        g.probe(&mut probe);
        assert!(probe.contains("\"out\":[2,0,0,1]"), "{probe}");
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(2, "results", None, &end_of_hand(1, 31, "")));
        frames(&mut g, 2);
        assert_eq!(g.out_with[2], set("2s 2h"));
        assert_eq!(pile_cards(&g), vec![vec![Card::parse("Kh").unwrap()]]);
        held_at_rest(&mut g);
    }

    fn held_at_rest(g: &mut TienLen) {
        assert_eq!(sheet(g), 0.0, "the play shows at rest");
        frames(g, 37);
        assert_eq!(sheet(g), 0.0, "and stays in view at 1.3 s");
        frames(g, 21);
        assert!(sheet(g) > 0.99);
    }

    #[test]
    fn a_page_that_missed_moves_shows_only_the_last_play() {
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(2, "playing", Some((1, 10, 3, set("4h 5d"), Some((set("Qs"), 1)))), ""));
        frames(&mut g, 120);
        conn.borrow_mut().inbox.push(state(2, "results", None, &end_of_hand(1, 31, "")));
        frames(&mut g, 2);
        assert_eq!(pile_cards(&g), vec![vec![Card::parse("Kh").unwrap()]]);
        held_at_rest(&mut g);
    }

    #[test]
    fn an_aborted_hand_does_not_play_its_last_move_again() {
        let (mut g, conn) = online_game();
        let chop = "last.seat=3\nlast.move=1\nlast.chop=true\nlast.round=-1\nlast.finished=0\nlast.bot=true\n";
        conn.borrow_mut().inbox.push(state(0, "playing", Some((1, 40, 1, set("4h 5d"), Some((set("3s"), 3)))), chop));
        frames(&mut g, 120);
        g.banner = None;
        let piles = g.pile.len();
        conn.borrow_mut().inbox.push(state(0, "results", None, &format!("{chop}result.n=1\nresult.plies=40\nresult.units.0=0\nresult.units.1=0\nresult.units.2=0\nresult.units.3=0\nresult.aborted=too_long\n")));
        frames(&mut g, 2);
        assert_eq!(g.pile.len(), piles);
        assert!(g.banner.is_none());
    }

    #[test]
    fn a_new_result_straight_after_another_is_shown_as_new() {
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(2, "results", None, &end_of_hand(1, 31, "")));
        frames(&mut g, 2);
        let p = g.geo().play.center();
        tap(&mut g, p);
        assert!(g.online.as_ref().unwrap().again_at.is_some());
        g.out_with = [CardSet::EMPTY; SEATS];
        conn.borrow_mut().inbox.push(state(2, "results", None, &end_of_hand(2, 0, "")));
        frames(&mut g, 2);
        assert!(g.online.as_ref().unwrap().again_at.is_none());
        assert_eq!(g.out_with[2], set("2s 2h"));
    }

    #[test]
    fn play_again_is_sent_once_while_it_is_on_its_way() {
        let results = "result.n=1\nresult.units.0=1\nresult.units.1=-1\nresult.finish.0=0\nresult.finish.1=1\nstartsIn=60000\n";
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "results", None, results));
        frames(&mut g, 2);
        let geo = g.geo();
        let agains = |c: &Rc<RefCell<FakeConn>>| c.borrow().sent.iter().filter(|m| m.contains("again")).count();
        for _ in 0..4 {
            tap(&mut g, geo.play.center());
        }
        g.update(1.0 / 30.0, &Input { action_pressed: true, ..Input::default() });
        assert_eq!(agains(&conn), 1, "{:?}", conn.borrow().sent);
        conn.borrow_mut().inbox.push("t=refused\nreason=busy\n".to_string());
        frames(&mut g, 1);
        tap(&mut g, geo.play.center());
        assert_eq!(agains(&conn), 2, "a refused PLAY AGAIN can be pressed again");
        frames(&mut g, (AGAIN_WAIT * 30.0) as usize + 2);
        tap(&mut g, geo.play.center());
        assert_eq!(agains(&conn), 3, "lost on the way: pressed again after a moment");
        conn.borrow_mut().status = Some(CStatus::Reconnecting);
        frames(&mut g, 1);
        assert!(g.online.as_ref().unwrap().again_at.is_none());
        tap(&mut g, geo.play.center());
        assert_eq!(agains(&conn), 3, "nothing is sent while the connection is down");
        conn.borrow_mut().status = None;
        conn.borrow_mut().inbox.push(state(0, "playing", Some((2, 0, 1, set("4h 5d"), None)), ""));
        frames(&mut g, 2);
        conn.borrow_mut().inbox.push(state(0, "results", None, &results.replace("result.n=1", "result.n=2")));
        frames(&mut g, 2);
        tap(&mut g, geo.play.center());
        assert_eq!(agains(&conn), 4);
    }

    #[test]
    fn quick_rule_taps_go_on_from_the_options_just_sent() {
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "waiting", None, "rules=23\n"));
        frames(&mut g, 1);
        let l = lay(false);
        let shown = |g: &TienLen, table: u32| g.online.as_ref().unwrap().host_setup.value(SetupKey::Rules, table.into());
        tap(&mut g, l.rules.center());
        let rows = card_ui::option_rects(l.sheet, RULE_ROWS);
        tap(&mut g, rows[1].center());
        tap(&mut g, rows[3].center());
        assert_eq!(shown(&g, 23), (23 & !2) | 8, "the sheet shows the taps at once");
        frames(&mut g, 15);
        let sent: Vec<String> = conn.borrow().sent.iter().filter(|m| m.contains("rules")).cloned().collect();
        assert_eq!(sent, vec![ClientMsg::Rules { rules: (23 & !2) | 8 }.to_json()], "one message with both");
        conn.borrow_mut().inbox.push(state(0, "waiting", None, &format!("rules={}\n", (23 & !2) | 8)));
        frames(&mut g, 1);
        assert_eq!(shown(&g, 0), 0, "shown by the table: nothing of the host's left");
        tap(&mut g, rows[1].center());
        tap(&mut g, rows[1].center());
        frames(&mut g, 15);
        assert_eq!(conn.borrow().sent.iter().filter(|m| m.contains("rules")).count(), 1, "two taps back to the table's options send nothing");
        tap(&mut g, rows[1].center());
        frames(&mut g, 15);
        assert_eq!(conn.borrow().sent.last().unwrap(), &ClientMsg::Rules { rules: 23 | 8 }.to_json());
        conn.borrow_mut().inbox.push(state(0, "waiting", None, &format!("rules={}\n", (23 & !2) | 8)));
        conn.borrow_mut().inbox.push("t=refused\nreason=too_soon\n".to_string());
        frames(&mut g, 1);
        assert_eq!(shown(&g, (23 & !2) | 8), 23 | 8, "the sheet keeps the last tap until the table shows it");
        conn.borrow_mut().inbox.push("t=refused\nreason=busy\n".to_string());
        frames(&mut g, 1);
        assert_eq!(shown(&g, (23 & !2) | 8), (23 & !2) | 8, "refused: the table's options again");
        conn.borrow_mut().status = Some(CStatus::Reconnecting);
        let before = conn.borrow().sent.len();
        tap(&mut g, rows[0].center());
        frames(&mut g, 15);
        assert_eq!(conn.borrow().sent.len(), before);
        assert_eq!(shown(&g, (23 & !2) | 8), (23 & !2) | 8);
    }

    fn serve(conn: &Rc<RefCell<FakeConn>>, read: &mut usize, table: &mut (u32, [i64; 4]), frame: usize, at: &mut Vec<usize>) {
        let new: Vec<String> = conn.borrow().sent[*read..].to_vec();
        *read += new.len();
        for m in new {
            if let Some(p) = m.strip_prefix("{\"t\":\"practice\",\"points\":").and_then(|r| r.strip_suffix('}')) {
                table.0 = p.parse().unwrap();
            } else if let Some((s, b)) = m.strip_prefix("{\"t\":\"seat\",\"seat\":").and_then(|r| r.strip_suffix('}')).and_then(|r| r.split_once(",\"bot\":")) {
                table.1[s.parse::<usize>().unwrap()] = b.parse().unwrap();
            } else {
                continue;
            }
            at.push(frame);
            let seat = |s: usize| match table.1[s] {
                -1 => format!("seats.{s}.kind=empty\n"),
                l => format!("seats.{s}.kind=bot\nseats.{s}.level={l}\n"),
            };
            conn.borrow_mut().inbox.push(state(0, "waiting", None, &format!("practice.points={}\n{}{}", table.0, seat(1), seat(3))));
        }
    }

    #[test]
    fn thirteen_setup_taps_in_nine_seconds_stay_within_the_tables_limit_and_end_where_tapped() {
        let (mut g, conn) = online_game();
        let mut table = (10u32, [0i64, 0, 0, 2]);
        conn.borrow_mut().inbox.push(state(0, "waiting", None, "practice.points=10\nseats.1.level=0\nseats.3.level=2\n"));
        frames(&mut g, 1);
        let l = lay(false);
        let level = |s: u8| bot_controls(waiting_seat(false, s), false)[0].center();
        let taps = [l.more, l.more, l.less, l.more, l.more].map(|r| r.center()).into_iter().chain([level(1); 4]).chain([level(3); 4]).collect::<Vec<_>>();
        assert_eq!(taps.len(), 13);
        let (mut read, mut at) = (0, Vec::new());
        for frame in 0..30 * 30 {
            let i = frame / 20;
            let input = if frame % 20 == 0 && i < taps.len() { Input { pointer: taps[i], pointer_pressed: true, ..Input::default() } } else { Input::default() };
            g.update(1.0 / 30.0, &input);
            serve(&conn, &mut read, &mut table, frame, &mut at);
        }
        assert_eq!((table.0, table.1[1], table.1[3]), (100, 1, 0), "the table ends where the host's taps did");
        for (i, &f) in at.iter().enumerate() {
            let within = at[i..].iter().filter(|&&x| x < f + 10 * 30).count();
            assert!(within <= 7, "{within} setup messages in 10 s from frame {f}: {at:?}");
        }
    }

    #[test]
    fn a_double_tap_on_points_or_a_bot_level_steps_twice() {
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "waiting", None, "practice.points=10\nseats.1.level=0\n"));
        frames(&mut g, 1);
        let level = bot_controls(waiting_seat(false, 1), false)[0].center();
        for p in [lay(false).more.center(), lay(false).more.center(), level, level] {
            tap(&mut g, p);
        }
        frames(&mut g, 30);
        let sent = conn.borrow().sent.clone();
        assert_eq!(sent.iter().filter(|m| m.contains("practice")).collect::<Vec<_>>(), ["{\"t\":\"practice\",\"points\":50}"], "10, 20, 50");
        assert_eq!(sent.iter().filter(|m| m.contains("seat")).collect::<Vec<_>>(), ["{\"t\":\"seat\",\"seat\":1,\"bot\":2}"], "Easy, Normal, Hard");
    }

    #[test]
    fn a_setup_tap_waiting_at_one_table_never_reaches_the_next() {
        let (mut g, conn) = online_game();
        conn.borrow_mut().status = Some(CStatus::Connected);
        conn.borrow_mut().inbox.push(state(0, "waiting", None, "practice.points=10\n"));
        frames(&mut g, 1);
        let l = lay(false);
        tap(&mut g, l.more.center());
        frames(&mut g, 15);
        tap(&mut g, l.more.center());
        frames(&mut g, 15);
        assert_eq!(conn.borrow().sent.iter().filter(|m| m.contains("practice")).count(), 1, "20 on its way, 50 waits for it");
        g.online_leave();
        tap(&mut g, l.create.center());
        conn.borrow_mut().status = Some(CStatus::Connected);
        conn.borrow_mut().inbox.push(state(0, "waiting", None, "practice.points=10\n"));
        frames(&mut g, 5 * 30);
        assert!(conn.borrow().sent.iter().all(|m| !m.contains("\"points\":50")), "{:?}", conn.borrow().sent);
    }

    #[test]
    fn a_guest_whose_view_turns_host_gets_the_seat_controls_and_setup_without_a_reload() {
        let results = "result.n=1\nresult.units.0=1\nresult.units.1=-1\nresult.finish.0=0\nresult.finish.1=1\nrules=23\n";
        let (mut g, conn) = online_game();
        conn.borrow_mut().status = Some(CStatus::Connected);
        let minh = |phase: &str, host: bool, extra: &str| state(2, phase, None, extra).replace("host=false", &format!("host={host}"));
        let level = bot_controls(waiting_seat(false, 1), false)[0].center();
        conn.borrow_mut().inbox.push(minh("waiting", false, "seats.3.level=2\n"));
        frames(&mut g, 1);
        tap(&mut g, level);
        frames(&mut g, 15);
        assert!(conn.borrow().sent.is_empty(), "a guest has no seat controls: {:?}", conn.borrow().sent);
        conn.borrow_mut().inbox.push(minh("waiting", true, "seats.3.level=2\n"));
        frames(&mut g, 1);
        tap(&mut g, level);
        frames(&mut g, 15);
        assert_eq!(conn.borrow().sent.last().map(String::as_str), Some("{\"t\":\"seat\",\"seat\":3,\"bot\":0}"));
        let (geo, l) = (g.geo(), lay(false));
        let setups = |c: &Rc<RefCell<FakeConn>>| c.borrow().sent.iter().filter(|m| m.contains("setup")).count();
        conn.borrow_mut().inbox.push(minh("results", false, results));
        frames(&mut g, 2);
        tap(&mut g, geo.hint.center());
        tap(&mut g, sheet_setup(&l).center());
        assert_eq!(setups(&conn), 0, "no SETUP for a guest");
        conn.borrow_mut().inbox.push(minh("results", true, results));
        frames(&mut g, 2);
        if !g.online.as_ref().unwrap().rules_open {
            tap(&mut g, geo.hint.center());
        }
        tap(&mut g, sheet_setup(&l).center());
        assert_eq!(setups(&conn), 1, "SETUP once the table says host");
    }

    #[test]
    fn setup_lights_again_after_the_link_drops_on_the_results() {
        let results = "result.n=1\nresult.units.0=1\nresult.units.1=-1\nresult.finish.0=0\nresult.finish.1=1\nrules=23\n";
        let (mut g, conn) = online_game();
        conn.borrow_mut().status = Some(CStatus::Connected);
        conn.borrow_mut().inbox.push(state(0, "results", None, results));
        frames(&mut g, 2);
        let (geo, l) = (g.geo(), lay(false));
        let setups = |c: &Rc<RefCell<FakeConn>>| c.borrow().sent.iter().filter(|m| m.contains("setup")).count();
        tap(&mut g, geo.hint.center());
        tap(&mut g, sheet_setup(&l).center());
        assert_eq!(setups(&conn), 1);
        conn.borrow_mut().status = Some(CStatus::Reconnecting);
        frames(&mut g, 1);
        conn.borrow_mut().status = Some(CStatus::Connected);
        conn.borrow_mut().inbox.push(state(0, "results", None, results));
        frames(&mut g, 2);
        tap(&mut g, geo.hint.center());
        tap(&mut g, sheet_setup(&l).center());
        assert_eq!(setups(&conn), 2, "after a reconnect into the same results");
        frames(&mut g, 4 * 30);
        tap(&mut g, geo.hint.center());
        tap(&mut g, sheet_setup(&l).center());
        assert_eq!(setups(&conn), 3, "no answer: pressed again after a moment");
    }

    #[test]
    fn a_press_held_from_the_results_into_the_next_hand_neither_leaves_nor_passes() {
        let (mut g, conn) = online_game();
        let results = "result.n=1\nresult.units.0=1\nresult.units.1=-1\nresult.finish.0=0\nresult.finish.1=1\nrules=23\n";
        conn.borrow_mut().inbox.push(state(0, "results", None, results));
        frames(&mut g, 2);
        let at = g.geo().pass.center();
        let hold = |g: &mut TienLen, pressed| g.update(1.0 / 30.0, &Input { pointer: at, pointer_pressed: pressed, pointer_down: true, ..Input::default() });
        hold(&mut g, true);
        conn.borrow_mut().inbox.push(state(0, "playing", Some((2, 5, 0, set("4h 5d"), Some((set("3s"), 1)))), ""));
        for _ in 0..90 {
            hold(&mut g, false);
        }
        assert!(g.your_turn(), "the next hand reached the player's turn");
        let sent = conn.borrow().sent.len();
        g.update(1.0 / 30.0, &Input { pointer: at, ..Input::default() });
        frames(&mut g, 2);
        assert!(!conn.borrow().left, "the release did not leave");
        assert_eq!(conn.borrow().sent.len(), sent, "nor pass: {:?}", conn.borrow().sent);
        tap(&mut g, at);
        assert_eq!(conn.borrow().sent.len(), sent + 1, "a fresh tap passes");
    }

    #[test]
    fn the_host_reads_the_rules_and_goes_back_to_the_setup_from_the_results() {
        let results = "result.n=1\nresult.units.0=1\nresult.units.1=-1\nresult.finish.0=0\nresult.finish.1=1\nrules=23\n";
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "results", None, results));
        frames(&mut g, 2);
        let geo = g.geo();
        let l = lay(false);
        tap(&mut g, geo.hint.center());
        assert!(g.online.as_ref().unwrap().rules_open);
        tap(&mut g, card_ui::option_rects(l.sheet, RULE_ROWS)[0].center());
        assert!(conn.borrow().sent.iter().all(|m| !m.contains("rules")), "read only on the results");
        tap(&mut g, sheet_setup(&l).center());
        tap(&mut g, geo.hint.center());
        tap(&mut g, sheet_setup(&l).center());
        assert_eq!(conn.borrow().sent.iter().filter(|m| m.contains("setup")).count(), 1);
        tap(&mut g, sheet_close(&l, true).center());
        assert!(!g.online.as_ref().unwrap().rules_open);
        conn.borrow_mut().inbox.push(state(0, "waiting", None, "rules=23\npractice.points=10\n"));
        frames(&mut g, 2);
        tap(&mut g, l.more.center());
        frames(&mut g, 15);
        assert_eq!(conn.borrow().sent.last().unwrap(), "{\"t\":\"practice\",\"points\":20}");
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(2, "results", None, results));
        frames(&mut g, 2);
        tap(&mut g, geo.hint.center());
        assert!(g.online.as_ref().unwrap().rules_open);
        tap(&mut g, sheet_setup(&l).center());
        assert!(conn.borrow().sent.iter().all(|m| !m.contains("setup")));
    }

    #[test]
    fn the_end_of_hand_shows_from_every_seat() {
        for you in 0..4u8 {
            let (mut g, conn) = online_game();
            conn.borrow_mut().inbox.push(state(you, "results", None, &end_of_hand(1, 31, "")));
            frames(&mut g, 2);
            let o = g.online.as_ref().unwrap();
            assert_eq!(g.out_with[o.rot(0) as usize], set("2s 2h"));
            assert_eq!(g.out_with[o.rot(3) as usize], set("Kh"));
            assert_eq!(g.table.hands[o.rot(1) as usize], set("6c 7c 8c"));
        }
    }

    #[test]
    fn played_for_coins_the_payout_row_is_locked() {
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "waiting", None, "rules=23\nstake.on=true\n"));
        frames(&mut g, 1);
        let l = lay(false);
        tap(&mut g, l.rules.center());
        let rows = card_ui::option_rects(l.sheet, RULE_ROWS);
        tap(&mut g, rows[RULE_ROWS - 1].center());
        assert!(conn.borrow().sent.iter().all(|m| !m.contains("rules")), "{:?}", conn.borrow().sent);
        tap(&mut g, rows[0].center());
        frames(&mut g, 15);
        assert_eq!(conn.borrow().sent.last().unwrap(), &ClientMsg::Rules { rules: 23 & !1 }.to_json());
    }

    #[test]
    fn an_aborted_hand_reveals_nothing() {
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "playing", Some((1, 3, 1, set("3s 4s"), None)), ""));
        frames(&mut g, 120);
        assert!(!g.table.hands[1].is_empty(), "stand-ins for the count while playing");
        conn.borrow_mut().inbox.push(state(0, "results", None, "result.units.0=0\nresult.units.1=0\nresult.units.2=0\nresult.units.3=0\nresult.aborted=too_long\n"));
        frames(&mut g, 2);
        for l in 1..SEATS {
            assert!(g.table.hands[l].is_empty(), "seat {l}: stand-in cards would be drawn face up");
        }
        assert!(g.reveal.is_none());
    }

    #[test]
    fn online_the_bomb_glows_on_a_two_and_a_tap_picks_it() {
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "playing", Some((1, 3, 0, set("9s 9h 9d 9c 4s"), Some((set("2h"), 3)))), ""));
        frames(&mut g, 120);
        assert!(g.your_turn());
        assert_eq!(g.bomb_glow.map(|b| b.1), Some(set("9s 9h 9d 9c")));
        let hand: Vec<Card> = g.hand().iter().collect();
        let i = hand.iter().position(|&c| c == Card::parse("9d").unwrap()).unwrap();
        let p = g.slots(hand.len())[i];
        tap(&mut g, p);
        assert_eq!(g.selected, set("9s 9h 9d 9c"));
    }

    #[test]
    fn only_the_host_has_seat_controls() {
        let (mut g, conn) = online_game();
        // This player at seat 2 (Minh), not the host.
        conn.borrow_mut().inbox.push(state(2, "waiting", None, "seats.3.kind=empty\n"));
        frames(&mut g, 1);
        for local in 1..4 {
            let av = waiting_seat(false, local);
            for r in bot_controls(av, false).into_iter().chain([add_rect(av, false), kick_rect(av)]) {
                tap(&mut g, r.center());
            }
        }
        assert!(conn.borrow().sent.is_empty(), "{:?}", conn.borrow().sent);
    }

    #[test]
    fn nothing_at_a_seat_covers_its_name_plate() {
        for lang in [crate::i18n::Lang::En, crate::i18n::Lang::Vi] {
            crate::i18n::set_lang(lang);
            for portrait in [true, false] {
                let (mut g, conn) = online_game();
                g.layout(portrait);
                conn.borrow_mut().inbox.push(state(0, "waiting", None, ""));
                frames(&mut g, 90);
                let cx = g.chat_ctx();
                assert_eq!(cx.seats.iter().map(|s| s.plate.is_some()).collect::<Vec<_>>(), [true; 4]);
                assert!(cx.seats[1..].iter().zip(1..).all(|(s, local)| s.at == waiting_seat(portrait, local)), "every seat's effects point at its face's centre");
                assert!(cx.seats[1..].iter().all(|s| s.plate.is_some_and(|p| s.area.contains(p.center()))), "a tap on a name plate opens the seat's sheet");
                assert!(cx.busy.contains(&lay(portrait).panel), "the waiting room's panel is kept clear");
                let cramped = if portrait && !cx.keep.is_empty() { vec![cx.seats[2].seat] } else { Vec::new() };
                crate::chat::assert_effects_keep_clear(&cx, Some(cx.seats[0].seat), &cramped, &format!("{lang:?} waiting, portrait {portrait}"));
                let sheet = crate::chat::sheet_lay(&cx).panel;
                assert!(!sheet.overlaps(&cx.button) && !sheet.overlaps(&cx.fun_button), "waiting, portrait {portrait}: the sticker sheet keeps clear of the star and chat buttons");
            }
            let [deal, end] = ended_with_cards(&[0, 1, 2, 3], 1, 3);
            let playing = state(0, "playing", Some((1, 30, 3, set("4h 5d"), Some((set("Qs"), 1)))), &deal);
            let old_fields = [(vec2(420.0, 860.0), crate::ui::Insets::default()), (vec2(1000.0, 520.0), crate::ui::Insets::default())];
            for (size, inset) in old_fields.into_iter().chain(crate::table::tests::windows()) {
                for (phase, msgs) in [("playing", vec![playing.clone()]), ("results", vec![playing.clone(), state(0, "results", None, &end)])] {
                    let (mut g, conn) = online_game();
                    for m in msgs {
                        conn.borrow_mut().inbox.push(m);
                        frames(&mut g, 90);
                    }
                    assert!(g.layout_fluid(size, inset));
                    let at = format!("{lang:?} {phase} {size} {inset:?}");
                    let cx = g.chat_ctx();
                    assert_eq!(cx.seats.iter().map(|s| s.plate.is_some()).collect::<Vec<_>>(), [false, true, true, true], "{at}");
                    assert!(cx.seats[1..].iter().zip(1..).all(|(s, local)| s.at == g.geo().avatar[local as usize]), "{at}: every seat's effects point at its face's centre");
                    assert!(cx.seats[1..].iter().all(|s| s.plate.is_some_and(|p| s.area.contains(p.center()))), "{at}: a tap on a name plate opens the seat's sheet");
                    let busy = |r: Rect| cx.busy.iter().any(|b| b.x <= r.x && b.y <= r.y && b.right() >= r.right() && b.bottom() >= r.bottom());
                    let geo = g.geo();
                    let play = if phase == "results" { g.again_rect() } else { geo.play };
                    assert!([play, geo.pass, geo.hint].iter().all(|r| busy(*r)), "{at}: the table's buttons are kept clear");
                    assert_eq!(busy(g.sheet_rect()), phase == "results", "{at}: the results sheet is kept clear");
                    if old_fields.iter().any(|f| f.0 == size) {
                        crate::chat::assert_effects_keep_clear(&cx, Some(cx.seats[0].seat), &[], &at);
                    }
                    let s = crate::chat::sheet_lay(&cx);
                    assert!(s.panel.y >= cx.top && s.panel.bottom() <= size.y && s.close.y >= cx.top && s.close.right() <= size.x, "{at}: the sticker sheet and its X under the app bar, in the window: {:?}", s.panel);
                    let above = s.panel.h <= cx.fun_button.y - 8.0 - cx.top;
                    assert!(!above || !s.panel.overlaps(&cx.button) && !s.panel.overlaps(&cx.fun_button), "{at}: the sticker sheet keeps clear of the star and chat buttons where it fits above them");
                }
            }
        }
        crate::i18n::set_lang(crate::i18n::Lang::En);
    }

    #[test]
    fn every_seat_s_reaction_bubble_is_on_the_field() {
        // The seat across the table sits at the top edge: its bubble must not
        // go over it (it did, and the player opposite saw half a bubble).
        for lang in [crate::i18n::Lang::En, crate::i18n::Lang::Vi] {
            crate::i18n::set_lang(lang);
            for (w, h) in [(420.0, 860.0), (1000.0, 520.0), (844.0, 390.0), (390.0, 844.0), (320.0, 568.0), (1100.0, 700.0)] {
                let (mut g, conn) = online_game();
                conn.borrow_mut().inbox.push(state(0, "playing", Some((1, 5, 1, set("4h 5d"), None)), ""));
                frames(&mut g, 1);
                assert!(g.layout_fluid(vec2(w, h), crate::ui::Insets::default()));
                let cx = g.chat_ctx();
                let est = |s: &str, size: f32| s.chars().count() as f32 * size * 0.7;
                let room = crate::chat::room(&cx, &est);
                for spot in &cx.seats {
                    for id in 0..tables::REACTIONS as u8 {
                        let (r, tail) = crate::fun::reaction_box(&room, spot, id);
                        let pad = if tail.is_some() { crate::fun::TAIL } else { 0.0 };
                        let (top, bottom) = (r.y - pad, r.bottom() + pad);
                        assert!(r.x >= 0.0 && top >= cx.top && r.right() <= cx.size.x && bottom <= cx.size.y, "{lang:?} {w}x{h} seat {} reaction {id}: {r:?} under the app bar or off the field", spot.seat);
                    }
                }
            }
        }
        crate::i18n::set_lang(crate::i18n::Lang::En);
    }

    #[test]
    fn at_the_results_the_chat_buttons_keep_off_the_sheet_and_the_buttons_at_every_size_but_a_notched_320() {
        let short = [(375.0, 548.0), (360.0, 560.0), (320.0, 460.0), (1366.0, 657.0)].map(|(w, h)| (vec2(w, h), crate::ui::Insets::default()));
        for (size, inset) in crate::table::tests::windows().into_iter().filter(|(s, i)| s.x > 320.0 || i.top == 0.0).chain(short) {
            let (mut g, conn) = online_game();
            let [deal, end] = ended_with_cards(&[0, 1, 2, 3], 1, 3);
            conn.borrow_mut().inbox.push(state(0, "playing", Some((1, 30, 3, set("4h 5d"), Some((set("Qs"), 1)))), &deal));
            frames(&mut g, 90);
            conn.borrow_mut().inbox.push(state(0, "results", None, &end));
            frames(&mut g, 90);
            assert!(g.layout_fluid(size, inset));
            let (cx, geo) = (g.chat_ctx(), g.geo());
            let mut out = Vec::new();
            g.targets(&mut out);
            assert_eq!(out.iter().find(|t| t.0 == "tools").map(|t| t.1), Some(cx.fun_button.combine_with(cx.button)), "{size} {inset:?}: the browser check sees the buttons where they are");
            let spot = g.next_hand_spot(g.sheet_rect());
            let n = kit::pick(&format!("{} 60s\n60s", tr(S::TlNextHand)), spot.w, 12.0, crate::common::tests::font_width).to_string();
            assert!(!spot.overlaps(&g.sheet_rect()) && crate::common::tests::font_width(&n, 12.0) <= spot.w && n.ends_with("60s"), "{size} {inset:?}: next hand {n:?} in {spot:?}");
            assert!(g.lay.prompt.overlaps(&g.sheet_rect()) || spot == g.lay.prompt, "{size} {inset:?}: next hand in the free prompt row, off the felt's rim: {spot:?}");
            for b in [cx.fun_button, cx.button] {
                assert!(b.w >= 44.0 && b.h >= 44.0 && b.y >= g.lay.app_bar.bottom() && b.right() <= size.x && b.bottom() <= size.y, "{size} {inset:?}: {b:?}");
                for r in [g.sheet_rect(), g.again_rect(), geo.pass, geo.hint].into_iter().chain(g.end_rects().into_iter().map(|e| e.1)) {
                    assert!(!b.overlaps(&r), "{size} {inset:?}: chat button {b:?} over {r:?}");
                }
            }
        }
    }

    pub(super) fn ended_with_cards(seated: &[u8], first: u8, others: usize) -> [String; 2] {
        let mask: u32 = seated.iter().map(|&s| 1 << s).sum();
        let left = ["3s 4s 5s 6s 7s 8s 9s Ts Js Qs Ks As 2s", "3h 4h 5h 6h 7h 8h 9h Th", "3d 4d 5d 6d 7d 8d 9d Td", "3c 4c 5c 6c 7c 8c 9c Tc"];
        let order: Vec<u8> = std::iter::once(first).chain(seated.iter().copied().filter(|&s| s != first && s != 0)).chain([0]).collect();
        let mut r = format!("result.n=1\nresult.plies=20\nresult.outWith.{first}={}\n", set("Jh Qh").0);
        for (i, &s) in order.iter().enumerate() {
            r += &format!("result.finish.{i}={s}\nresult.units.{s}={}\n", if i == 0 { 2 } else { -1 });
            if s != first {
                let n = if s == 0 { 13 } else { others };
                r += &format!("result.hands.{s}={}\n", set(&left[s as usize].split(' ').take(n).collect::<Vec<_>>().join(" ")).0);
            }
        }
        let empty: String = (0..4u8).filter(|s| !seated.contains(s)).map(|s| format!("seats.{s}.kind=empty\n")).collect();
        [format!("hand.seated={mask}\n{empty}"), format!("{empty}{r}")]
    }

    #[test]
    fn at_the_results_no_seat_s_cards_or_medal_meet_another_s_but_four_on_a_notched_320() {
        for seated in [&[0u8, 2][..], &[0, 1, 2], &[0, 1, 2, 3]] {
            for (size, inset) in crate::table::tests::windows().into_iter().filter(|(s, i)| seated.len() < 4 || s.x > 320.0 || i.top == 0.0) {
                let (mut g, conn) = online_game();
                let [deal, end] = ended_with_cards(seated, seated[1], 8);
                conn.borrow_mut().inbox.push(state(0, "playing", Some((1, 5, 1, set("4h 5d"), None)), &deal));
                frames(&mut g, 1);
                conn.borrow_mut().inbox.push(state(0, "results", None, &end));
                frames(&mut g, 60);
                assert!(g.layout_fluid(size, inset));
                let rects = g.end_rects();
                assert_eq!(rects.len(), seated.len(), "{size}: every dealt seat shows its cards");
                for (i, &(a, ra)) in rects.iter().enumerate() {
                    for &(b, rb) in &rects[i + 1..] {
                        assert!(!ra.overlaps(&rb), "{} players at {size} {inset:?}: seat {a} {ra:?} meets seat {b} {rb:?}", seated.len());
                    }
                }
            }
        }
    }

    #[test]
    fn the_reconnecting_line_fits_its_pill_on_narrow_phones_in_both_languages() {
        use crate::common::tests::font_width;
        for lang in [crate::i18n::Lang::En, crate::i18n::Lang::Vi] {
            crate::i18n::set_lang(lang);
            for w in [320.0, 360.0, 390.0] {
                let (r, s, size) = reconnect_pill(tr(S::TlReconnecting), w, 52.0, font_width);
                assert!(size >= 12.0 && r.x >= 16.0 && r.right() <= w - 16.0 && font_width(s, size) <= r.w - 24.0 + 0.5, "{lang:?} {w}: {s:?} at {size} in {r:?}");
            }
        }
        crate::i18n::set_lang(crate::i18n::Lang::En);
    }

    #[test]
    fn waiting_room_seats_stay_at_their_fixed_spots() {
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "waiting", None, ""));
        frames(&mut g, 1);
        assert!((1..SEATS as u8).all(|l| g.online_pod(l).is_none()), "the waiting room draws its seats where their controls are");
    }

    #[test]
    fn a_friend_s_eleven_letter_name_keeps_eight_letters_on_a_phone_on_its_side() {
        let shown = |room: f32| ((room - 0.6 * 13.0) / (0.6 * 13.0)).floor().min(11.0);
        for (players, extra) in [(2, "hand.seated=5\nseats.1.kind=empty\nseats.3.kind=empty\n"), (3, "hand.seated=7\nseats.3.kind=empty\n")] {
            let (mut g, conn) = online_game();
            conn.borrow_mut().inbox.push(state(0, "playing", Some((1, 5, 1, set("4h 5d"), None)), &format!("{extra}seats.2.name=Minh Chau 11\n")));
            frames(&mut g, 1);
            assert!(g.layout_fluid(vec2(844.0, 390.0), crate::ui::Insets::default()));
            for local in (1..SEATS as u8).filter(|&l| g.table.seated[l as usize]) {
                let pod = g.online_pod(local).expect("a dealt seat has a pod");
                assert!(shown(pod.plate.w - 12.0) >= 8.0, "{players} players, seat {local}: a {} wide plate shows {} letters", pod.plate.w, shown(pod.plate.w - 12.0));
            }
        }
    }

    #[test]
    fn the_hand_controls_and_the_chat_buttons_never_overlap() {
        for portrait in [false, true] {
            let (mut g, conn) = online_game();
            g.layout(portrait);
            conn.borrow_mut().inbox.push(state(0, "playing", Some((1, 5, 1, set("4h 5d"), None)), ""));
            frames(&mut g, 1);
            let geo = g.geo();
            let cx = g.chat_ctx();
            let all = [geo.play, geo.pass, geo.hint, geo.sort, cx.button, cx.fun_button];
            for (i, a) in all.iter().enumerate() {
                for b in &all[i + 1..] {
                    assert!(a.intersect(*b).is_none(), "portrait {portrait}: {a:?} overlaps {b:?}");
                }
            }
        }
    }

    #[test]
    fn an_open_chat_keeps_the_taps_from_the_table() {
        for portrait in [false, true] {
            let (mut g, conn) = online_game();
            g.layout(portrait);
            conn.borrow_mut().inbox.push(state(0, "playing", Some((1, 5, 1, set("4h 5d"), None)), ""));
            frames(&mut g, 1);
            g.phase = Phase::Play;
            g.online.as_mut().unwrap().chat.open = true;
            let mode = g.sort_mode;
            let sort = g.geo().sort.center();
            let press = |p: Vec2, pressed: bool, down: bool| Input { pointer: p, pointer_pressed: pressed, pointer_down: down, ..Input::default() };
            g.update(1.0 / 30.0, &press(sort, true, true));
            g.update(1.0 / 30.0, &press(sort, false, false));
            frames(&mut g, 2);
            assert_eq!(g.sort_mode, mode, "portrait {portrait}: SORT under the chat panel");
            // With the chat closed the same press sorts (the test can tell).
            g.online.as_mut().unwrap().chat.open = false;
            g.update(1.0 / 30.0, &press(sort, true, true));
            g.update(1.0 / 30.0, &press(sort, false, false));
            assert_ne!(g.sort_mode, mode, "portrait {portrait}: SORT with the chat closed");
            assert!(!g.online.as_ref().unwrap().rules_open);
        }
    }

    #[test]
    fn the_chat_takes_its_taps_before_the_rules_button_and_ticks_under_the_rules_sheet() {
        let (mut g, conn) = online_game();
        g.layout(false);
        conn.borrow_mut().inbox.push(state(0, "waiting", None, "chat=on\nstartsIn=0\n"));
        frames(&mut g, 1);
        g.online.as_mut().unwrap().chat.open = true;
        tap(&mut g, lay(false).rules.center());
        assert!(!g.online.as_ref().unwrap().rules_open, "the rules button is under the chat panel");
        let o = g.online.as_mut().unwrap();
        o.chat.open = false;
        o.rules_open = true;
        o.chat.fun.reaction(1, 4);
        frames(&mut g, 120);
        assert!(g.online.as_ref().unwrap().chat.fun.reactions.is_empty(), "the chat's clocks run under the rules sheet");
    }

    #[test]
    fn a_new_online_hand_forgets_the_arranged_order() {
        let (mut g, _) = online_game();
        g.order = vec![Card(5), Card(9)];
        g.sort_mode = 0;
        g.online_reset_hand();
        assert!(g.order.is_empty());
        assert_eq!(g.sort_mode, 1);
    }

    #[test]
    fn online_buttons_and_chips_are_big_enough_and_on_the_field() {
        for portrait in [false, true] {
            let l = lay(portrait);
            let size = if portrait { PORT } else { LAND };
            let av = |s: u8| waiting_seat(portrait, s);
            let kicks = (1..4).flat_map(|s| [kick_rect(av(s)), add_rect(av(s), portrait)].into_iter().chain(bot_controls(av(s), portrait)));
            // The REMOVE buttons stay clear of the waiting panel.
            for k in kicks.clone() {
                assert!(k.bottom() <= l.panel.y || k.right() <= l.panel.x || k.x >= l.panel.right(), "{portrait}: {k:?} over the panel");
            }
            for r in [l.less, l.more] {
                assert!(r.bottom() <= l.panel.y || r.y >= l.panel.bottom() || r.right() <= l.panel.x, "{portrait}: {r:?} over the panel");
                for s in 1..4 {
                    for k in seat_buttons(portrait, s) {
                        assert!(!r.overlaps(&k), "{portrait}: stepper over seat {s}'s buttons");
                    }
                }
            }
            let all = [l.quick, l.create, l.code, l.back, l.share, l.start, l.leave, l.less, l.more].into_iter().chain(l.rooms).chain(kicks);
            for r in all {
                assert!(r.w >= 44.0 && r.h >= 44.0, "{r:?}");
                assert!(r.x >= 0.0 && r.y >= 0.0 && r.right() <= size.x && r.bottom() <= size.y, "{portrait}: {r:?}");
            }
        }
    }

    fn sent_kind(conn: &Rc<RefCell<FakeConn>>, kind: &str) -> usize {
        conn.borrow().sent.iter().filter(|m| m.starts_with(&format!("{{\"t\":\"{kind}\""))).count()
    }

    #[test]
    fn a_double_tap_sends_once_until_answered_or_3_s() {
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "waiting", None, "chat=on\nfun=on\n"));
        frames(&mut g, 1);
        let kick = kick_rect(waiting_seat(false, 2)).center();
        tap(&mut g, kick);
        tap(&mut g, kick);
        assert_eq!(sent_kind(&conn, "kick"), 1, "REMOVE: {:?}", conn.borrow().sent);
        let l = lay(false);
        tap(&mut g, l.start.center());
        tap(&mut g, l.start.center());
        g.update(1.0 / 30.0, &Input { action_pressed: true, ..Input::default() });
        assert_eq!(sent_kind(&conn, "start"), 1, "START, then START and Space");
        assert!(g.online.as_ref().unwrap().host_setup.starting(), "START shows as saving");
        let cx = g.chat_ctx();
        let panel = crate::chat::lay(&cx);
        tap(&mut g, cx.button.center());
        tap(&mut g, panel.toggle.center());
        tap(&mut g, panel.toggle.center());
        assert_eq!(sent_kind(&conn, "chatcfg"), 1, "CHAT OFF");
        tap(&mut g, panel.close.center());
        frames(&mut g, 91);
        let sheet = crate::chat::sheet_lay(&cx);
        tap(&mut g, cx.fun_button.center());
        tap(&mut g, sheet.toggle.center());
        tap(&mut g, sheet.toggle.center());
        assert_eq!(sent_kind(&conn, "funcfg"), 1, "the fun switch");
        tap(&mut g, sheet.close.center());
        frames(&mut g, 91);
        tap(&mut g, kick);
        assert_eq!(sent_kind(&conn, "kick"), 2, "no answer in 3 s: it goes again");
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "waiting", None, "you=-1\nhost=false\nseats.0.kind=empty\n"));
        frames(&mut g, 1);
        tap(&mut g, lay(false).start.center());
        tap(&mut g, lay(false).start.center());
        assert_eq!(sent_kind(&conn, "again"), 1, "SIT DOWN");
    }

    #[test]
    fn a_start_dropped_too_fast_stays_saving_and_goes_again_once_the_window_turns() {
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "waiting", None, ""));
        frames(&mut g, 1);
        tap(&mut g, lay(false).start.center());
        conn.borrow_mut().inbox.push("t=refused\nreason=too_fast\nfor=start".into());
        frames(&mut g, 1);
        assert!(g.online.as_ref().unwrap().host_setup.starting(), "still saving");
        assert!(g.note.is_none() && g.wobble == 0.0, "no 'not your turn'");
        tap(&mut g, lay(false).start.center());
        assert_eq!(sent_kind(&conn, "start"), 1, "pressed again: nothing goes into the busy window");
        frames(&mut g, 10 * 30);
        assert_eq!(sent_kind(&conn, "start"), 2, "START goes again by itself once the table's window turned");
    }

    #[test]
    fn a_too_fast_never_drops_a_move_on_its_way_and_auto_finish_goes_again() {
        let (mut g, conn) = online_game();
        let st = state(0, "playing", Some((1, 3, 0, set("4s 5s 6s"), None)), "").replace("autoFinish=true", "autoFinish=false");
        conn.borrow_mut().inbox.push(st.clone());
        frames(&mut g, 1);
        assert_eq!(sent_kind(&conn, "auto"), 1, "the page's auto-finish setting goes");
        g.online.as_mut().unwrap().sent = Some(3);
        conn.borrow_mut().inbox.push("t=refused\nreason=too_fast\nfor=auto".into());
        frames(&mut g, 1);
        assert_eq!(g.online.as_ref().unwrap().sent, Some(3), "the move still waits for its answer");
        assert!(g.note.is_none(), "and no note");
        conn.borrow_mut().inbox.push(st.clone());
        frames(&mut g, 1);
        assert_eq!(sent_kind(&conn, "auto"), 1, "not again into the busy window");
        frames(&mut g, 90);
        conn.borrow_mut().inbox.push(st);
        frames(&mut g, 1);
        assert_eq!(sent_kind(&conn, "auto"), 2, "at the first state 3 s on, it goes again");
    }

    #[test]
    fn moves_never_wait() {
        let (mut g, conn) = online_game();
        let st = |ply: u32| state(0, "playing", Some((1, ply, 0, set("4s 5s 6s"), Some((set("3h"), 1)))), "fun=on\n").replace("autoFinish=true", "autoFinish=false");
        conn.borrow_mut().inbox.push(st(0));
        frames(&mut g, 1);
        let cx = g.chat_ctx();
        tap(&mut g, cx.fun_button.center());
        tap(&mut g, crate::chat::sheet_lay(&cx).reacts[0].center());
        assert_eq!((sent_kind(&conn, "react"), sent_kind(&conn, "auto")), (1, 1), "a reaction and auto-finish on their way");
        for ply in 0..5 {
            conn.borrow_mut().inbox.push(st(ply));
            frames(&mut g, 1);
            g.online_move(Move::Pass);
            assert_eq!(conn.borrow().sent.last().unwrap(), &ClientMsg::Pass { ply }.to_json(), "each pass goes in its frame");
        }
    }

    #[test]
    fn the_too_fast_note_sits_inside_the_field_clear_of_the_buttons() {
        for portrait in [false, true] {
            let (mut g, conn) = online_game();
            g.layout(portrait);
            conn.borrow_mut().inbox.push(state(0, "playing", Some((1, 3, 1, set("4s 5s"), None)), "chat=on\nfun=on\n"));
            frames(&mut g, 1);
            let cx = g.chat_ctx();
            let r = crate::chat::note_rect(&cx, 220.0, 32.0);
            assert!(r.x >= 0.0 && r.y >= 0.0 && r.right() <= cx.size.x && r.bottom() <= cx.size.y, "{r:?} in {:?}", cx.size);
            assert!(!r.overlaps(&cx.fun_button) && !r.overlaps(&cx.button), "{r:?}");
        }
    }

    #[test]
    fn sit_down_at_a_full_room_says_so_and_never_reaches_six_refusals() {
        let (mut g, conn) = online_game();
        conn.borrow_mut().inbox.push(state(0, "waiting", None, "you=-1\nhost=false\nseats.0.kind=empty\nfun=on\n"));
        frames(&mut g, 1);
        for _ in 0..6 {
            let before = sent_kind(&conn, "again");
            tap(&mut g, lay(false).start.center());
            tap(&mut g, lay(false).start.center());
            if sent_kind(&conn, "again") > before {
                conn.borrow_mut().inbox.push("t=refused\nreason=table_full\nfor=again".into());
                frames(&mut g, 1);
            }
        }
        assert_eq!(sent_kind(&conn, "again"), 3, "the third refusal holds the page: {:?}", conn.borrow().sent);
        assert_eq!(g.online.as_ref().unwrap().sit_refused, Some(error_text("table_full")), "the room is full, said in the waiting room");
        assert!(g.note.is_none() && g.wobble == 0.0, "not 'wait for your turn'");
        let cx = g.chat_ctx();
        tap(&mut g, cx.fun_button.center());
        tap(&mut g, crate::chat::sheet_lay(&cx).cells[0].center());
        assert_eq!(sent_kind(&conn, "sticker"), 0, "a sticker waits too");
        g.online.as_mut().unwrap().chat.fun.sheet = false;
        frames(&mut g, 10 * 30);
        tap(&mut g, lay(false).start.center());
        assert_eq!(sent_kind(&conn, "again"), 4, "10 s after the first refusal SIT DOWN goes again");
    }

    #[test]
    fn auto_finish_goes_once_the_budget_has_room_without_another_state() {
        let (mut g, conn) = online_game();
        for _ in 0..7 {
            assert!(g.online.as_mut().unwrap().host_setup.take());
        }
        conn.borrow_mut().inbox.push(state(0, "waiting", None, "").replace("autoFinish=true", "autoFinish=false"));
        frames(&mut g, 1);
        assert_eq!(sent_kind(&conn, "auto"), 0, "the page's budget is spent");
        frames(&mut g, 12 * 30 + 1);
        assert_eq!(sent_kind(&conn, "auto"), 1, "it goes once there is room, with no new state");
    }
}
