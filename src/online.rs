//! Points on the arcade server: [`OnlineLedger`], the [`Ledger`] the hub
//! uses, with the server reached through the miniquad plugin
//! `web/arcade_net.js` (which also owns the account and its key), and the
//! two pieces of lobby drawing that need the server: the live weekly board
//! and the account card on the profile.
//!
//! When `web/arcade_net.js` names no server, every call goes to a
//! [`LocalLedger`] and the arcade behaves exactly as it did before there was
//! a server. With a server, the ledger starts on the local numbers while it
//! connects; when the server answers it switches to the server's numbers
//! (`is_local` false), and when it cannot be reached it stays local and
//! retries now and then. A run started while online asks for a run ticket
//! (`start`), and its result is sent with that ticket (`submit`); the server
//! decides the points (docs/backend.md). A run whose server cannot be
//! reached at any point (it started offline, or the server dropped) is banked
//! on the device: a player's result is never dropped; only a result the
//! server refuses is "not recorded". The nickname is synced by the page
//! (`web/arcade_net.js`).

use crate::common::*;
use crate::i18n::{lang, tr, Lang, S};
use crate::points::{self, Board, BoardMe, BoardRow, Earned, Ledger, LocalLedger, Run, RunId};
use crate::ui::{self, ink, Taps};
use crate::{art, harness};
use macroquad::prelude::*;
use std::cell::Cell;

/// What `web/arcade_net.js` reports in `arcade_net_flags`.
pub mod flag {
    /// A server is set.
    pub const SERVER: u32 = 1;
    /// Google sign-in is set up.
    pub const GOOGLE: u32 = 2;
    /// This device is signed in with Google.
    pub const LINKED: u32 = 4;
    /// The recovery code of this device's account is known here.
    pub const CODE: u32 = 16;
    /// Bomb Factory rooms: a server that is not the live one.
    pub const ARENA: u32 = 32;
}

/// Account actions done by the page (prompts, Google's own button).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Action {
    ShowCode = 1,
    EnterCode = 2,
    Google = 3,
    SignOut = 4,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Method {
    Post = 1,
}

/// The way to the server: `web/arcade_net.js` in the browser, a fake in
/// tests.
pub trait Net {
    fn flags(&self) -> u32;
    /// Goes up when the account on this device changes.
    fn changes(&self) -> u32;
    /// Starts a request; the answer comes through `poll` and `read`.
    fn call(&mut self, method: Method, path: &str, body: &str) -> u32;
    /// 0 while waiting, the HTTP status, or -1 when unreachable.
    fn poll(&self, handle: u32) -> i32;
    /// The answer as `key=value` lines.
    fn read(&self, handle: u32) -> String;
    fn forget(&mut self, handle: u32);
}

#[cfg(target_arch = "wasm32")]
mod js {
    /// Read by miniquad's loader and compared with the `version` that
    /// `web/arcade_net.js` registers; bump both together.
    #[no_mangle]
    pub extern "C" fn arcade_net_crate_version() -> u32 {
        1
    }

    #[link(wasm_import_module = "env")]
    extern "C" {
        pub fn arcade_net_flags() -> u32;
        pub fn arcade_net_account_changes() -> u32;
        pub fn arcade_net_call(method: u32, path: *const u8, path_len: u32, body: *const u8, body_len: u32) -> u32;
        pub fn arcade_net_poll(handle: u32) -> i32;
        pub fn arcade_net_read(handle: u32, ptr: *mut u8, cap: u32) -> u32;
        pub fn arcade_net_forget(handle: u32);
        pub fn arcade_net_action(kind: u32, lang: u32);
    }
}

/// The page's `web/arcade_net.js`. Native builds have no server.
pub struct JsNet;

impl Net for JsNet {
    fn flags(&self) -> u32 {
        #[cfg(target_arch = "wasm32")]
        // SAFETY: no arguments; the JS side returns a number.
        return unsafe { js::arcade_net_flags() };
        #[cfg(not(target_arch = "wasm32"))]
        0
    }

    fn changes(&self) -> u32 {
        #[cfg(target_arch = "wasm32")]
        // SAFETY: as above.
        return unsafe { js::arcade_net_account_changes() };
        #[cfg(not(target_arch = "wasm32"))]
        0
    }

    fn call(&mut self, method: Method, path: &str, body: &str) -> u32 {
        #[cfg(target_arch = "wasm32")]
        // SAFETY: the pointer/length pairs describe `path` and `body`, which
        // outlive the call; the JS side copies them before returning.
        return unsafe { js::arcade_net_call(method as u32, path.as_ptr(), path.len() as u32, body.as_ptr(), body.len() as u32) };
        #[cfg(not(target_arch = "wasm32"))]
        {
            let _ = (method, path, body);
            0
        }
    }

    fn poll(&self, handle: u32) -> i32 {
        #[cfg(target_arch = "wasm32")]
        // SAFETY: plain numbers only.
        return unsafe { js::arcade_net_poll(handle) };
        #[cfg(not(target_arch = "wasm32"))]
        {
            let _ = handle;
            -1
        }
    }

    fn read(&self, handle: u32) -> String {
        #[cfg(target_arch = "wasm32")]
        {
            let mut buf = vec![0u8; 4096];
            // SAFETY: the pointer/capacity pair describes `buf`; the JS side
            // writes only when the answer fits, and returns its length.
            let mut len = unsafe { js::arcade_net_read(handle, buf.as_mut_ptr(), buf.len() as u32) } as usize;
            if len > buf.len() && len <= 1 << 20 {
                buf.resize(len, 0);
                // SAFETY: as above, with the larger buffer.
                len = unsafe { js::arcade_net_read(handle, buf.as_mut_ptr(), buf.len() as u32) } as usize;
            }
            buf.truncate(len.min(buf.len()));
            String::from_utf8(buf).unwrap_or_default()
        }
        #[cfg(not(target_arch = "wasm32"))]
        {
            let _ = handle;
            String::new()
        }
    }

    fn forget(&mut self, handle: u32) {
        #[cfg(target_arch = "wasm32")]
        // SAFETY: plain numbers only.
        unsafe {
            js::arcade_net_forget(handle)
        }
        #[cfg(not(target_arch = "wasm32"))]
        let _ = handle;
    }
}

/// The page's account flags (see [`flag`]); 0 without a server.
pub fn flags() -> u32 {
    JsNet.flags()
}

/// Asks the page for an account action, in the current language.
pub fn act(action: Action) {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: plain numbers only.
    unsafe {
        js::arcade_net_action(action as u32, (crate::i18n::lang() == crate::i18n::Lang::Vi) as u32)
    }
    #[cfg(not(target_arch = "wasm32"))]
    let _ = action;
}

/// A finished request: its HTTP status (-1 unreachable) and its fields.
struct Reply {
    status: i32,
    text: String,
}

impl Reply {
    fn ok(&self) -> bool {
        (200..300).contains(&self.status)
    }

    fn get(&self, key: &str) -> Option<&str> {
        self.text.lines().find_map(|line| line.strip_prefix(key)?.strip_prefix('='))
    }

    fn num(&self, key: &str) -> Option<u32> {
        let v: f64 = self.get(key)?.parse().ok()?;
        (v.is_finite() && v >= 0.0).then(|| v.min(u32::MAX as f64) as u32)
    }
}

/// Collects the answer to `req`, if it has come, and clears it.
fn collect(net: &mut dyn Net, req: &mut Option<u32>) -> Option<Reply> {
    let handle = (*req)?;
    let status = net.poll(handle);
    if status == 0 {
        return None;
    }
    let text = if status > 0 { net.read(handle) } else { String::new() };
    net.forget(handle);
    *req = None;
    Some(Reply { status, text })
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Mode {
    /// Waiting for the server's first answer: local numbers meanwhile.
    Connecting,
    Online,
    /// The server cannot be reached: local, as without a server.
    Offline,
}

/// The server's numbers for this account.
#[derive(Clone, Copy, Debug, Default)]
struct Numbers {
    total: u32,
    week: u32,
    runs: u32,
}

enum TicketState {
    Waiting(u32),
    Ready { id: String, arrived: f64 },
    /// The server refused it (a limit): the run is not recorded.
    Refused,
    /// No server to ask (started offline) or it could not be reached: the
    /// run is banked on the device.
    Unreachable,
}

/// A server that cannot be reached, or fails (5xx), as opposed to one that
/// answers and refuses (4xx).
fn unreachable(status: i32) -> bool {
    !(0..500).contains(&status)
}

struct Ticket {
    game: &'static str,
    /// `now` when the run began.
    started: f64,
    state: TicketState,
}

enum Step {
    /// Waiting for the ticket or for the connection.
    Queued(Option<Ticket>),
    /// The result is on its way.
    Sending(u32),
    Done(Earned),
}

struct Slot {
    id: RunId,
    run: Run,
    seconds: f64,
    step: Step,
    changes: u32,
    here: bool,
}

struct BoardData {
    rows: Vec<BoardRow>,
    me: Option<BoardMe>,
}

/// Seconds between tries while the server cannot be reached, and between
/// board refreshes.
const RETRY_OFFLINE: f64 = 60.0;
const REFRESH_BOARD: f64 = 60.0;
const TICKET_HOLD: f64 = proto::MIN_RUN_SECONDS as f64 + 0.5;

fn ticket_hold(run: &Run) -> f64 {
    if run.won && run.game == "xi_dach" {
        proto::XI_DACH_MIN_WIN_SECONDS as f64 + 0.5
    } else {
        TICKET_HOLD
    }
}

/// Points on the arcade server, with a [`LocalLedger`] as the fallback. See
/// the module comment.
pub struct OnlineLedger {
    net: Box<dyn Net>,
    local: LocalLedger,
    enabled: bool,
    mode: Mode,
    /// Local time of the last `poll`, in seconds.
    now: f64,
    changes: u32,
    numbers: Option<Numbers>,
    numbers_of: Option<String>,
    me_req: Option<u32>,
    me_at: Option<f64>,
    refresh_at: Option<f64>,
    ticket: Option<Ticket>,
    slots: Vec<Slot>,
    next_id: RunId,
    board: Option<BoardData>,
    board_req: Option<u32>,
    board_at: Option<f64>,
    board_failed: bool,
    /// Set by `board()` when the Ranking tab is drawn.
    board_wanted: Cell<bool>,
}

impl OnlineLedger {
    /// The ledger for `games`, talking through `web/arcade_net.js`.
    pub fn load(local_now: f64, games: &[&'static str]) -> Self {
        Self::with_net(Box::new(JsNet), LocalLedger::load(local_now, games), local_now)
    }

    fn with_net(net: Box<dyn Net>, local: LocalLedger, local_now: f64) -> Self {
        let enabled = net.flags() & flag::SERVER != 0;
        let changes = net.changes();
        Self {
            net,
            local,
            enabled,
            mode: Mode::Connecting,
            now: local_now,
            changes,
            numbers: None,
            numbers_of: None,
            me_req: None,
            me_at: None,
            refresh_at: None,
            ticket: None,
            slots: Vec::new(),
            next_id: 1,
            board: None,
            board_req: None,
            board_at: None,
            board_failed: false,
            board_wanted: Cell::new(false),
        }
    }

    fn online(&self) -> bool {
        self.enabled && self.mode == Mode::Online
    }

    /// The server stopped answering: back to the device's numbers, and try
    /// again in a minute.
    fn go_offline(&mut self) {
        self.mode = Mode::Offline;
        self.me_at = Some(self.now);
    }

    fn read_numbers(&mut self, r: &Reply) {
        if let (Some(total), Some(week), Some(runs)) = (r.num("total"), r.num("week"), r.num("runs")) {
            let id = r.get("id");
            if id != self.numbers_of.as_deref() || self.numbers.is_none_or(|n| runs >= n.runs) {
                self.numbers = Some(Numbers { total, week, runs });
                self.numbers_of = id.map(str::to_owned);
            }
        }
    }

    fn poll_me(&mut self) {
        let due = match (self.mode, self.me_at) {
            (_, None) => true,
            (Mode::Connecting | Mode::Online, Some(_)) => false,
            (Mode::Offline, Some(t)) => self.now - t > RETRY_OFFLINE,
        };
        if self.me_req.is_none() && due {
            self.me_req = Some(self.net.call(Method::Post, "/v1/me", ""));
            self.me_at = Some(self.now);
        }
        if let Some(r) = collect(self.net.as_mut(), &mut self.me_req) {
            if r.ok() {
                self.mode = Mode::Online;
                self.read_numbers(&r);
            } else if unreachable(r.status) {
                self.go_offline();
            } else if r.status != 401 && self.mode == Mode::Connecting {
                // A 401 means the page dropped a dead key and makes a new
                // account: the account change asks again at once.
                self.mode = Mode::Offline;
            }
        }
    }

    fn poll_ticket(net: &mut dyn Net, ticket: &mut Ticket, now: f64) {
        if let TicketState::Waiting(handle) = ticket.state {
            let mut req = Some(handle);
            if let Some(r) = collect(net, &mut req) {
                ticket.state = match (r.ok(), r.get("ticket")) {
                    (true, Some(id)) if !id.is_empty() => TicketState::Ready { id: id.to_owned(), arrived: now },
                    _ if unreachable(r.status) => TicketState::Unreachable,
                    _ => TicketState::Refused,
                };
            }
        }
    }

    fn poll_runs(&mut self) {
        if let Some(t) = self.ticket.as_mut() {
            Self::poll_ticket(self.net.as_mut(), t, self.now);
        }
        for i in 0..self.slots.len() {
            let step = std::mem::replace(&mut self.slots[i].step, Step::Done(Earned::Failed));
            let next = match step {
                Step::Queued(mut ticket) => {
                    if let Some(t) = ticket.as_mut() {
                        Self::poll_ticket(self.net.as_mut(), t, self.now);
                    }
                    match (self.mode, ticket) {
                        // Unreachable: bank it here, as without a server.
                        (Mode::Offline, _) => {
                            self.slots[i].here = true;
                            Step::Done(Earned::Done(self.local.bank(self.slots[i].run)))
                        }
                        (Mode::Connecting, t) => Step::Queued(t),
                        (Mode::Online, None) => Step::Done(Earned::Failed),
                        (Mode::Online, Some(t)) => match &t.state {
                            TicketState::Waiting(_) => Step::Queued(Some(t)),
                            TicketState::Refused => Step::Done(Earned::Failed),
                            // Started offline, or the server dropped since:
                            // never lose the run, bank it here.
                            TicketState::Unreachable => {
                                self.go_offline();
                                self.slots[i].here = true;
                                Step::Done(Earned::Done(self.local.bank(self.slots[i].run)))
                            }
                            TicketState::Ready { arrived, .. } if self.slots[i].run.score > 0 && (*arrived..arrived + ticket_hold(&self.slots[i].run)).contains(&self.now) => Step::Queued(Some(t)),
                            TicketState::Ready { id, .. } => {
                                let slot = &self.slots[i];
                                let body = format!(r#"{{"ticket":{},"score":{},"won":{},"seconds":{}}}"#, proto::json_string(id), slot.run.score, slot.run.won, fixed(slot.seconds.max(0.0), 1));
                                Step::Sending(self.net.call(Method::Post, proto::RUN_FINISH_PATH, &body))
                            }
                        },
                    }
                }
                Step::Sending(handle) => {
                    let mut req = Some(handle);
                    match collect(self.net.as_mut(), &mut req) {
                        None => Step::Sending(handle),
                        Some(r) if r.ok() => {
                            if self.slots[i].changes == self.changes {
                                self.read_numbers(&r);
                                // The board has moved.
                                self.board_at = None;
                            }
                            Step::Done(r.num("points").map_or(Earned::Failed, Earned::Done))
                        }
                        // The server dropped: bank it here.
                        Some(r) if unreachable(r.status) => {
                            self.go_offline();
                            self.slots[i].here = true;
                            Step::Done(Earned::Done(self.local.bank(self.slots[i].run)))
                        }
                        // Refused (an impossible result, a used or expired
                        // ticket): not recorded, and the card says so.
                        Some(_) => Step::Done(Earned::Failed),
                    }
                }
                done => done,
            };
            self.slots[i].step = next;
        }
        // Keep the last few answers, for the results card.
        while self.slots.len() > 8 && matches!(self.slots[0].step, Step::Done(_)) {
            self.slots.remove(0);
        }
    }

    fn poll_board(&mut self) {
        let wanted = self.board_wanted.replace(false);
        let stale = self.board_at.is_none_or(|t| self.now - t > REFRESH_BOARD);
        if wanted && self.online() && self.board_req.is_none() && stale {
            self.board_req = Some(self.net.call(Method::Post, "/v1/leaderboard", ""));
            self.board_at = Some(self.now);
        }
        if let Some(r) = collect(self.net.as_mut(), &mut self.board_req) {
            if r.ok() {
                self.board = Some(parse_board(&r));
                self.board_failed = false;
            } else {
                self.board_failed = true;
            }
        }
    }
}

fn parse_board(r: &Reply) -> BoardData {
    let mut rows = Vec::new();
    for i in 0..50 {
        let field = |k: &str| label(format_args!("top.{i}.{k}"), |key| r.get(key).map(str::to_owned));
        let num = |k: &str| label(format_args!("top.{i}.{k}"), |key| r.num(key));
        let Some(rank) = num("rank") else { break };
        rows.push(BoardRow {
            rank,
            name: clean_nickname(&field("nickname").unwrap_or_default()),
            points: num("points").unwrap_or(0),
            total: num("total").unwrap_or(0),
            me: field("me").as_deref() == Some("true"),
        });
    }
    let me = r.num("me.points").map(|points| BoardMe { rank: r.num("me.rank"), points, fresh: r.get("me.fresh") != Some("false") });
    BoardData { rows, me }
}

impl Ledger for OnlineLedger {
    fn refresh(&mut self) {
        if self.mode != Mode::Offline {
            self.me_at = None;
        }
        self.board_at = None;
    }

    fn refresh_after(&mut self, seconds: f64) {
        self.refresh_at = Some(self.now + seconds);
    }

    fn poll(&mut self, local_now: f64) {
        self.local.poll(local_now);
        self.now = local_now;
        if !self.enabled {
            return;
        }
        let changes = self.net.changes();
        if changes != self.changes {
            // Another account on this device: start over with it.
            self.changes = changes;
            if let Some(h) = self.me_req.take() {
                self.net.forget(h);
            }
            if let Some(h) = self.board_req.take() {
                self.net.forget(h);
            }
            self.me_at = None;
            self.numbers = None;
            self.numbers_of = None;
            self.board = None;
            self.board_at = None;
        }
        if self.refresh_at.is_some_and(|t| self.now >= t) {
            self.refresh_at = None;
            self.refresh();
        }
        self.poll_me();
        self.poll_runs();
        self.poll_board();
    }

    fn total(&self) -> Option<u32> {
        if self.online() {
            self.numbers.map(|n| n.total)
        } else {
            self.local.total()
        }
    }

    fn this_week(&self) -> Option<u32> {
        if self.online() {
            self.numbers.map(|n| n.week)
        } else {
            self.local.this_week()
        }
    }

    fn runs(&self) -> Option<u32> {
        if self.online() {
            self.numbers.map(|n| n.runs)
        } else {
            self.local.runs()
        }
    }

    fn plays(&self, game: &str) -> u32 {
        self.local.plays(game)
    }

    fn start(&mut self, game: &'static str) {
        if !self.enabled {
            return;
        }
        if let Some(Ticket { state: TicketState::Waiting(h), .. }) = self.ticket.take() {
            self.net.forget(h);
        }
        let state = if self.mode == Mode::Offline {
            TicketState::Unreachable
        } else {
            TicketState::Waiting(self.net.call(Method::Post, "/v1/runs", &format!(r#"{{"game":"{game}"}}"#)))
        };
        self.ticket = Some(Ticket { game, started: self.now, state });
    }

    fn submit(&mut self, run: Run) -> RunId {
        if !self.enabled {
            return self.local.submit(run);
        }
        let id = self.next_id;
        self.next_id += 1;
        let ticket = self.ticket.take().filter(|t| t.game == run.game);
        let seconds = ticket.as_ref().map_or(0.0, |t| self.now - t.started);
        let step = if self.mode == Mode::Offline {
            self.local.count_play(run.game);
            Step::Done(Earned::Done(self.local.bank(run)))
        } else {
            self.local.count_play(run.game);
            Step::Queued(ticket)
        };
        self.slots.push(Slot { id, run, seconds, step, changes: self.changes, here: self.mode == Mode::Offline });
        id
    }

    fn earned(&self, run: RunId) -> Earned {
        if !self.enabled {
            return self.local.earned(run);
        }
        match self.slots.iter().find(|s| s.id == run).map(|s| &s.step) {
            Some(Step::Done(e)) => *e,
            Some(_) => Earned::Pending,
            None => Earned::Failed,
        }
    }

    fn banked_here(&self, run: RunId) -> bool {
        !self.enabled || self.slots.iter().any(|s| s.id == run && s.here)
    }

    fn busy(&self) -> bool {
        self.enabled && (self.slots.iter().any(|s| !matches!(s.step, Step::Done(_))) || (self.online() && self.me_req.is_some()))
    }

    fn is_local(&self) -> bool {
        !self.online()
    }

    fn board(&self) -> Board<'_> {
        if !self.enabled {
            return Board::Off;
        }
        self.board_wanted.set(true);
        match (self.mode, &self.board) {
            (Mode::Online, Some(b)) => Board::Ready { rows: &b.rows, me: b.me },
            (Mode::Online, None) if self.board_failed => Board::Offline,
            (Mode::Offline, _) => Board::Offline,
            _ => Board::Loading,
        }
    }
}

// ---------------------------------------------------------------------------
// Drawing: the live board and the account card
// ---------------------------------------------------------------------------

/// Where the live board's parts go, relative to the top-left of the content.
pub struct BoardLayout {
    pub podium: Rect,
    /// The player's own row, pinned under the podium.
    pub me: Rect,
    /// Ranks 4 and down.
    pub rows: Vec<Rect>,
    pub height: f32,
}

/// The live board under the Ranking header (`lobby::ranking_layout`), for
/// `rows` rows below the podium.
pub fn board_layout(width: f32, rows: usize) -> BoardLayout {
    let base = crate::lobby::ranking_layout(width);
    let (x, w) = (base.head.x, base.head.w);
    let me = Rect::new(x, base.podium.bottom() + 14.0, w, 62.0);
    let rows: Vec<Rect> = (0..rows).map(|i| Rect::new(x, me.bottom() + 16.0 + i as f32 * 58.0, w, 50.0)).collect();
    let height = rows.last().map_or(me.bottom(), |r| r.bottom()) + 24.0;
    BoardLayout { podium: base.podium, me, rows, height }
}

/// Content height of the Ranking tab with a live board of `rows` entries.
pub fn board_height(width: f32, rows: usize) -> f32 {
    board_layout(width, rows.saturating_sub(3)).height
}

fn initial(name: &str) -> String {
    name.chars().next().map_or_else(|| "?".to_owned(), |c| upper(&name[..c.len_utf8()]))
}

fn rank_text(rank: u32, lang: Lang) -> String {
    let mut out = crate::i18n::num_in(lang, rank.min(proto::BOARD_RANK_CAP).into(), false);
    if rank > proto::BOARD_RANK_CAP {
        out.push('+');
    }
    out
}

fn me_caption(me: Option<BoardMe>) -> S {
    match me {
        None => S::NotRanked,
        Some(m) if m.fresh => S::ThisWeek,
        Some(m) if m.rank.is_some() => S::RankEarlier,
        Some(_) => S::RankLater,
    }
}

/// Draws the live board: podium, the player's row, then ranks 4 and down.
/// `o` is the content's top-left on screen, `view` the visible area.
#[allow(clippy::too_many_arguments)]
pub fn draw_board(rows: &[BoardRow], me: Option<BoardMe>, my_name: &str, my_total: u32, o: Vec2, view: Rect, width: f32, t: f32) {
    let l = board_layout(width, rows.len().saturating_sub(3));
    let at = |r: Rect| Rect::new(o.x + r.x, o.y + r.y, r.w, r.h);
    let gold = ink::GOLD;
    let visible = |r: Rect| r.bottom() >= view.y && r.y <= view.bottom();

    // Podium: second, first, third.
    let pod = at(l.podium);
    let colors = [art::hex(0xc0c8e0), gold, art::hex(0xd9884a)];
    let heights = [0.72, 0.95, 0.6];
    let col_w = pod.w / 3.0;
    for (i, (&color, &hk)) in colors.iter().zip(&heights).enumerate() {
        let entry = rows.get([1, 0, 2][i]);
        let x = pod.x + i as f32 * col_w + 8.0;
        let w = col_w - 16.0;
        let ph = (pod.h - 70.0) * hk;
        let top = pod.bottom() - ph;
        art::rrect_v(Rect::new(x, top, w, ph), 10.0, art::mix(ink::CARD, color, 0.35), ink::CARD_LOW);
        art::rect(x + 10.0, top + 2.0, w - 20.0, 2.0, alpha(color, 0.8));
        label(format_args!("{}", [2, 1, 3][i]), |s| text_center(s, x + w / 2.0, top + 30.0, 26.0, alpha(color, 0.9)));
        let head_c = vec2(x + w / 2.0, top - 30.0 + (t * 1.8 + i as f32).sin() * 2.0);
        art::glow(head_c, 34.0, alpha(color, 0.2));
        art::disc(head_c, 22.0, art::mix(ink::CARD, color, 0.5));
        art::ring(head_c, 22.0, if entry.is_some_and(|e| e.me) { 3.5 } else { 2.0 }, if entry.is_some_and(|e| e.me) { pal::CYAN } else { color });
        match entry {
            Some(e) => {
                text_center(&initial(&e.name), head_c.x, head_c.y + 8.0, 22.0, pal::WHITE);
                let name = if e.name.is_empty() { tr(S::Player) } else { e.name.as_str() };
                let name = ui::ellipsize(name, 14.0, w - 12.0);
                text_center(&name, x + w / 2.0, top + 52.0, 14.0, pal::WHITE);
                label(format_args!("{} {}", e.points, tr(S::Pts)), |s| text_center(s, x + w / 2.0, top + 70.0, ui::fit_number(s, 13.0, w - 12.0), gold));
            }
            None => text_center("?", head_c.x, head_c.y + 8.0, 24.0, alpha(pal::WHITE, 0.5)),
        }
        if i == 1 {
            art::Frame::at(head_c + vec2(0.0, -30.0)).star(0.0, 0.0, 9.0, 4.0, 5, -std::f32::consts::TAU / 4.0, gold);
        }
    }

    // The player's own row.
    let r = at(l.me);
    if visible(r) {
        ui::card(r, 14.0, pal::CYAN, 0.9);
        let rank = me.and_then(|m| m.rank);
        match rank {
            Some(n) => {
                let s = rank_text(n, lang());
                text_center(&s, r.x + 24.0, r.center().y + 7.0, ui::fit_number(&s, 20.0, 40.0), pal::CYAN);
            }
            None => text_center("-", r.x + 24.0, r.center().y + 6.0, 20.0, pal::CYAN),
        }
        ui::badge(vec2(r.x + 62.0, r.center().y), 16.0, points::tier(my_total).index, t);
        let points = me.map_or(0, |m| m.points);
        let pw = label(format_args!("{points} {}", tr(S::Pts)), |s| {
            let w = text_width(s, 19.0);
            text(s, r.right() - 16.0 - w, r.center().y + 7.0, 19.0, gold);
            w
        });
        let room = (r.w - 104.0 - pw - 16.0).max(30.0);
        let you = tr(S::You);
        let name = ui::ellipsize(my_name, 17.0, (room - text_width(you, 17.0) - text_width(" ()", 17.0)).max(30.0));
        label(format_args!("{name} ({you})"), |s| text(s, r.x + 86.0, r.center().y - 1.0, 17.0, pal::WHITE));
        let sub = tr(me_caption(me));
        ui::text_fit(sub, r.x + 86.0, r.center().y + 17.0, 12.0, room, ink::SOFT);
    }

    // Ranks 4 and down.
    for (row, e) in l.rows.iter().zip(rows.iter().skip(3)) {
        let r = at(*row);
        if !visible(r) {
            continue;
        }
        art::rrect(r, 12.0, if e.me { alpha(pal::CYAN, 0.55) } else { alpha(ink::CARD, 0.85) });
        if e.me {
            art::rrect(Rect::new(r.x + 1.5, r.y + 1.5, r.w - 3.0, r.h - 3.0), 10.5, alpha(ink::CARD, 0.95));
        }
        label(format_args!("{}", e.rank), |s| text_center(s, r.x + 24.0, r.y + r.h / 2.0 + 6.0, ui::fit_number(s, 17.0, 40.0), ink::SOFT));
        ui::badge(vec2(r.x + 62.0, r.center().y), 13.0, points::tier(e.total).index, t);
        let pw = label(format_args!("{} {}", e.points, tr(S::Pts)), |s| {
            let w = text_width(s, 16.0);
            text(s, r.right() - 16.0 - w, r.center().y + 6.0, 16.0, gold);
            w
        });
        let name = if e.name.is_empty() { tr(S::Player) } else { e.name.as_str() };
        let name = ui::ellipsize(name, 16.0, (r.w - 104.0 - pw - 16.0).max(30.0));
        text(&name, r.x + 86.0, r.center().y + 6.0, 16.0, pal::WHITE);
    }
}

/// Height of the account card for these page flags.
pub fn account_card_height(flags: u32) -> f32 {
    if flags & flag::GOOGLE != 0 {
        242.0
    } else {
        140.0
    }
}

/// The account card on the profile while online: where the points live, the
/// recovery code, and Google sign-in when it is set up. `area` is the visible
/// content, for the test hooks.
pub fn account_card(taps: &Taps, r: Rect, area: Rect, scale: f32, accent: Color) {
    let flags = flags();
    art::rrect(r, 14.0, alpha(accent, 0.3));
    art::rrect(Rect::new(r.x + 1.5, r.y + 1.5, r.w - 3.0, r.h - 3.0), 12.5, alpha(ink::CARD_LOW, 0.95));
    art::disc(vec2(r.x + 22.0, r.y + 24.0), 10.0, alpha(pal::CYAN, 0.85));
    text_center("i", r.x + 22.0, r.y + 29.0, 15.0, pal::INK);
    let room = r.w - 56.0;
    let linked = flags & flag::LINKED != 0;
    let line1 = if linked { tr(S::GoogleLinked) } else { tr(S::OnlinePoints) };
    ui::text_fit(line1, r.x + 42.0, r.y + 29.0, 14.0, room, pal::WHITE);
    two_lines(tr(S::RecoveryHint), r.x + 42.0, r.y + HINT_Y, 13.0, room);

    let in_view = |b: Rect| b.y >= area.y && b.bottom() <= area.bottom();
    let button = |name: &str, b: Rect, text: &str, color: Color| -> bool {
        if in_view(b) {
            harness::target(name, b, scale);
        }
        ui::button(taps, b, text, color)
    };
    let half = (r.w - 16.0 * 2.0 - 10.0) / 2.0;
    let row = r.y + ACCOUNT_ROW;
    if flags & flag::CODE != 0 && button("copy_code", Rect::new(r.x + 16.0, row, half, 44.0), tr(S::CopyCode), pal::CYAN) {
        crate::sound::play(crate::sound::Sfx::Select);
        act(Action::ShowCode);
    }
    if button("use_code", Rect::new(r.x + 26.0 + half, row, half, 44.0), tr(S::UseCode), pal::CYAN) {
        crate::sound::play(crate::sound::Sfx::Select);
        act(Action::EnterCode);
    }
    if flags & flag::GOOGLE != 0 {
        let g = Rect::new(r.x + 16.0, row + 56.0, r.w - 32.0, 44.0);
        let (name, label, action) = if linked { ("sign_out", tr(S::SignOut), Action::SignOut) } else { ("google", tr(S::GoogleSignIn), Action::Google) };
        if button(name, g, label, ink::GOLD) {
            crate::sound::play(crate::sound::Sfx::Select);
            act(action);
        }
        two_lines(tr(S::InAppHint), r.x + 16.0, g.bottom() + 24.0, 12.0, r.w - 32.0);
    }
}

const HINT_Y: f32 = 49.0;
const ACCOUNT_ROW: f32 = 82.0;
const LINE: f32 = 18.0;

fn two_lines(s: &str, x: f32, y: f32, size: f32, room: f32) {
    let starts = ui::wrap(s, room, |t| text_width(t, size));
    let cut = starts.get(1).copied().unwrap_or(s.len());
    ui::text_fit(s[..cut].trim_end(), x, y, size, room, ink::SOFT);
    if cut < s.len() {
        ui::text_fit(&s[cut..], x, y + LINE, size, room, ink::SOFT);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::collections::HashMap;
    use std::rc::Rc;

    /// A server that answers when told to.
    #[derive(Default)]
    struct World {
        flags: u32,
        changes: u32,
        next: u32,
        /// handle -> (method, route, body): the path, or for a finish `/v1/runs/<ticket>/finish`
        sent: Vec<(u32, Method, String, String)>,
        paths: Vec<String>,
        answers: HashMap<u32, (i32, String)>,
    }

    fn route(path: &str, body: &str) -> String {
        match body.strip_prefix(r#"{"ticket":""#).and_then(|rest| rest.split('"').next()) {
            Some(ticket) if path == proto::RUN_FINISH_PATH => format!("/v1/runs/{ticket}/finish"),
            _ => path.to_owned(),
        }
    }

    struct FakeNet(Rc<RefCell<World>>);

    impl Net for FakeNet {
        fn flags(&self) -> u32 {
            self.0.borrow().flags
        }
        fn changes(&self) -> u32 {
            self.0.borrow().changes
        }
        fn call(&mut self, method: Method, path: &str, body: &str) -> u32 {
            let mut w = self.0.borrow_mut();
            w.next += 1;
            let h = w.next;
            w.paths.push(path.to_owned());
            w.sent.push((h, method, route(path, body), body.to_owned()));
            h
        }
        fn poll(&self, handle: u32) -> i32 {
            self.0.borrow().answers.get(&handle).map_or(0, |a| a.0)
        }
        fn read(&self, handle: u32) -> String {
            self.0.borrow().answers.get(&handle).map_or(String::new(), |a| a.1.clone())
        }
        fn forget(&mut self, handle: u32) {
            self.0.borrow_mut().answers.remove(&handle);
        }
    }

    impl World {
        /// Answers the last request to `path` that has no answer yet.
        fn answer(&mut self, path: &str, status: i32, text: &str) {
            let h = self
                .sent
                .iter()
                .rev()
                .find(|(h, _, p, _)| p == path && !self.answers.contains_key(h))
                .map(|(h, ..)| *h)
                .unwrap_or_else(|| panic!("no request to {path}"));
            self.answers.insert(h, (status, text.to_owned()));
        }
        fn count(&self, path: &str) -> usize {
            self.sent.iter().filter(|(_, _, p, _)| p == path).count()
        }
    }

    const GAMES: [&str; 1] = ["online_test"];
    const NOW: f64 = 20_780.0 * 86_400.0;

    fn ledger(flags: u32) -> (OnlineLedger, Rc<RefCell<World>>) {
        let world = Rc::new(RefCell::new(World { flags, ..World::default() }));
        let l = OnlineLedger::with_net(Box::new(FakeNet(world.clone())), LocalLedger::load(NOW, &GAMES), NOW);
        (l, world)
    }

    fn run(score: u32) -> Run {
        Run { game: "online_test", score, won: false, new_best: false }
    }

    struct Hands {
        result: Option<crate::games::HandResult>,
        dealt: bool,
    }

    impl crate::games::ArcadeGame for Hands {
        fn id(&self) -> &'static str {
            "online_test"
        }
        fn title(&self) -> &'static str {
            "Hands"
        }
        fn accent(&self) -> Color {
            WHITE
        }
        fn controls_hint(&self) -> [&'static str; 2] {
            ["", ""]
        }
        fn touch_controls(&self) -> crate::games::TouchControls {
            crate::games::TouchControls::Pointer
        }
        fn layout(&mut self, _portrait: bool) -> Vec2 {
            Vec2::ONE
        }
        fn reset(&mut self) {}
        fn update(&mut self, _dt: f32, _input: &crate::games::Input) {}
        fn draw(&self) {}
        fn shake(&self) -> Vec2 {
            Vec2::ZERO
        }
        fn preview_height(&self) -> f32 {
            1.0
        }
        fn preview(&self, _t: f32, _w: f32) {}
        fn score(&self) -> u32 {
            400
        }
        fn status(&self) -> crate::games::Status {
            crate::games::Status::Won
        }
        fn hud_stats(&self, _out: &mut Vec<crate::games::Stat>) {}
        fn end_reason(&self, _out: &mut String) {}
        fn take_hand_result(&mut self) -> Option<crate::games::HandResult> {
            self.result.take()
        }
        fn take_hand_dealt(&mut self) -> bool {
            std::mem::take(&mut self.dealt)
        }
    }

    #[test]
    fn the_hub_banks_each_hand_on_a_ticket_of_its_own_and_leaving_banks_nothing_more() {
        let (mut l, w) = ledger(flag::SERVER);
        l.poll(NOW);
        w.borrow_mut().answer("/v1/me", 200, "total=0\nweek=0\nruns=0");
        l.poll(NOW + 0.1);
        let (mut table, mut best, mut hands) = (Hands { result: None, dealt: false }, HighScore::load("online_test"), crate::HandRuns::default());
        l.start("online_test");
        l.poll(NOW + 1.0);
        for (i, ticket) in ["T1", "T2"].into_iter().enumerate() {
            let at = NOW + 1.0 + 100.0 * i as f64;
            w.borrow_mut().answer("/v1/runs", 201, &format!("ticket={ticket}\ngame=online_test"));
            l.poll(at + 1.0);
            table.result = Some(crate::games::HandResult { score: 400, won: true });
            crate::bank_hands(&mut table, &mut l, &mut best, &mut hands);
            l.poll(at + 60.0);
            let finish = format!("/v1/runs/{ticket}/finish");
            assert_eq!(w.borrow().count(&finish), 1, "hand {} is finished on its own ticket", i + 1);
            w.borrow_mut().answer(&finish, 200, "points=15\ntotal=15\nweek=15\nruns=1");
            l.poll(at + 61.0);
            if i == 0 {
                table.dealt = true;
                crate::bank_hands(&mut table, &mut l, &mut best, &mut hands);
                l.poll(at + 62.0);
            }
        }
        assert_eq!(w.borrow().count("/v1/runs"), 2, "a ticket for each hand, the second taken at its deal");
        assert_eq!(crate::bank_end(&table, &mut l, &mut best, &hands), (false, None), "leaving banks nothing more");
        l.poll(NOW + 400.0);
        assert_eq!(w.borrow().sent.iter().filter(|s| s.2.starts_with("/v1/runs")).count(), 4, "two tickets, two finishes");
        hands.settle(&l);
        assert_eq!(hands.earned(), Earned::Done(30));
        let mut words = String::new();
        crate::hand_words(&mut words, l.earned(hands.last.unwrap()), l.is_local());
        assert_eq!(words, "Weekly pts +15");
        words.clear();
        crate::hand_words(&mut words, Earned::Done(15), true);
        assert_eq!(words, "Weekly pts +15 · on this device");
        let (mut l, _) = ledger(flag::SERVER);
        assert!(crate::bank_end(&table, &mut l, &mut best, &crate::HandRuns::default()).1.is_some(), "a game that banks no hands is banked as one run as it ends");
    }

    #[test]
    fn a_session_says_saving_while_a_hand_is_on_its_way_not_saved_once_one_is_refused_and_where_its_points_are() {
        let (mut l, w) = ledger(flag::SERVER);
        l.poll(NOW);
        w.borrow_mut().answer("/v1/me", 200, "total=0\nweek=0\nruns=0");
        l.poll(NOW + 0.1);
        let (mut table, mut best, mut hands) = (Hands { result: None, dealt: false }, HighScore::load("online_test"), crate::HandRuns::default());
        l.start("online_test");
        w.borrow_mut().answer("/v1/runs", 201, "ticket=T1");
        l.poll(NOW + 1.0);
        table.result = Some(crate::games::HandResult { score: 400, won: true });
        crate::bank_hands(&mut table, &mut l, &mut best, &mut hands);
        l.poll(NOW + 60.0);
        hands.settle(&l);
        assert_eq!(hands.earned(), Earned::Pending, "Saving… while the hand's finish is on its way");
        w.borrow_mut().answer("/v1/runs/T1/finish", 422, "error=too_short");
        l.poll(NOW + 61.0);
        hands.settle(&l);
        assert_eq!((hands.earned(), hands.local), (Earned::Failed, false), "Not saved, once a hand is refused");
        let (mut l, _) = ledger(0);
        let mut hands = crate::HandRuns::default();
        table.result = Some(crate::games::HandResult { score: 400, won: true });
        crate::bank_hands(&mut table, &mut l, &mut best, &mut hands);
        l.poll(NOW);
        hands.settle(&l);
        assert!(matches!(hands.earned(), Earned::Done(n) if n > 0) && hands.local, "points kept on this device say so");
        let (mut l, w) = ledger(flag::SERVER);
        l.poll(NOW);
        w.borrow_mut().answer("/v1/me", -1, "");
        l.poll(NOW + 0.1);
        let mut hands = crate::HandRuns::default();
        table.result = Some(crate::games::HandResult { score: 400, won: true });
        crate::bank_hands(&mut table, &mut l, &mut best, &mut hands);
        l.poll(NOW + 1.0);
        hands.settle(&l);
        assert!(matches!(hands.earned(), Earned::Done(n) if n > 0) && hands.local, "a server down from the page's load: the points stay on this device and say so");
        let (mut l, w) = ledger(flag::SERVER);
        l.poll(NOW);
        w.borrow_mut().answer("/v1/me", 200, "total=0\nweek=0\nruns=0");
        l.poll(NOW + 0.1);
        l.start("online_test");
        w.borrow_mut().answer("/v1/runs", 201, "ticket=T2");
        l.poll(NOW + 1.0);
        let mut hands = crate::HandRuns::default();
        table.result = Some(crate::games::HandResult { score: 400, won: true });
        crate::bank_hands(&mut table, &mut l, &mut best, &mut hands);
        l.poll(NOW + 60.0);
        w.borrow_mut().answer("/v1/runs/T2/finish", 200, "points=15\ntotal=15\nweek=15\nruns=1");
        l.poll(NOW + 61.0);
        l.go_offline();
        hands.settle(&l);
        assert_eq!((hands.earned(), hands.local, l.is_local()), (Earned::Done(15), false, true), "points the server kept stay online though it dropped before the summary");
    }

    #[test]
    fn a_session_of_ten_hands_sums_every_hand_s_points_though_the_ledger_keeps_eight() {
        let mut l = LocalLedger::load(NOW, &GAMES);
        let (mut table, mut best, mut hands) = (Hands { result: None, dealt: false }, HighScore::load("online_test"), crate::HandRuns::default());
        let mut each = 0;
        for _ in 0..10 {
            table.result = Some(crate::games::HandResult { score: 400, won: true });
            crate::bank_hands(&mut table, &mut l, &mut best, &mut hands);
            l.poll(NOW);
            hands.settle(&l);
            each += match l.earned(hands.last.unwrap()) {
                Earned::Done(n) => n,
                e => panic!("{e:?}"),
            };
        }
        assert_eq!(hands.earned(), Earned::Done(each));
    }

    #[test]
    fn without_a_server_it_is_the_local_ledger_and_sends_nothing() {
        let (mut l, w) = ledger(0);
        l.poll(NOW);
        l.start("online_test");
        let before = l.total().unwrap();
        let id = l.submit(run(400));
        l.poll(NOW + 1.0);
        assert_eq!(l.earned(id), Earned::Done(10));
        assert_eq!(l.total(), Some(before + 10));
        assert!(l.is_local() && !l.busy());
        assert_eq!(l.board(), Board::Off);
        assert!(w.borrow().sent.is_empty());
    }

    #[test]
    fn every_call_is_a_post_and_a_finish_sends_its_ticket_in_the_body_as_a_json_string() {
        let (mut l, w) = ledger(flag::SERVER);
        online(&w, &mut l);
        l.board();
        l.poll(NOW + 1.0);
        l.start("online_test");
        l.poll(NOW + 2.0);
        w.borrow_mut().answer("/v1/runs", 201, r#"ticket=T"7\x"#);
        l.poll(NOW + 3.0);
        l.submit(run(400));
        l.poll(NOW + 10.0);
        let w = w.borrow();
        assert_eq!(Method::Post as u32, 1, "the number arcade_net_call is passed");
        assert_eq!(w.paths, ["/v1/me", "/v1/leaderboard", "/v1/runs", proto::RUN_FINISH_PATH]);
        assert_eq!(w.sent[2].3, r#"{"game":"online_test"}"#);
        assert_eq!(w.sent[3].3, r#"{"ticket":"T\"7\\x","score":400,"won":false,"seconds":2.0}"#);
    }

    #[test]
    fn online_it_shows_the_servers_numbers_and_sends_runs_with_their_ticket() {
        let (mut l, w) = ledger(flag::SERVER);
        l.poll(NOW);
        // Connecting: local numbers, labelled local.
        assert!(l.is_local());
        w.borrow_mut().answer("/v1/me", 200, "total=120\nweek=30\nruns=7\nnickname=Lan");
        l.poll(NOW + 0.1);
        assert!(!l.is_local());
        assert_eq!((l.total(), l.this_week(), l.runs()), (Some(120), Some(30), Some(7)));

        l.start("online_test");
        l.poll(NOW + 1.0);
        w.borrow_mut().answer("/v1/runs", 201, "ticket=T123\ngame=online_test");
        l.poll(NOW + 2.0);
        l.poll(NOW + 45.1);
        let id = l.submit(run(400));
        assert_eq!(l.earned(id), Earned::Pending);
        assert!(l.busy());
        l.poll(NOW + 46.0);
        let body = w.borrow().sent.iter().find(|(_, _, p, _)| p == "/v1/runs/T123/finish").map(|s| s.3.clone()).expect("finish sent");
        assert_eq!(body, r#"{"ticket":"T123","score":400,"won":false,"seconds":45.0}"#);
        w.borrow_mut().answer("/v1/runs/T123/finish", 200, "points=15\ntotal=135\nweek=45\nruns=8");
        l.poll(NOW + 47.0);
        assert_eq!(l.earned(id), Earned::Done(15));
        assert_eq!(l.total(), Some(135));
        assert_eq!(l.plays("online_test"), 1);
        assert!(!l.busy());
    }

    #[test]
    fn a_refused_run_or_a_missing_ticket_says_failed() {
        let (mut l, w) = ledger(flag::SERVER);
        l.poll(NOW);
        w.borrow_mut().answer("/v1/me", 200, "total=0\nweek=0\nruns=0");
        l.poll(NOW);
        l.start("online_test");
        w.borrow_mut().answer("/v1/runs", 201, "ticket=T1");
        l.poll(NOW + 1.0);
        let refused = l.submit(run(999_999));
        l.poll(NOW + 4.0);
        w.borrow_mut().answer("/v1/runs/T1/finish", 422, "error=score_out_of_range");
        l.poll(NOW + 5.0);
        assert_eq!(l.earned(refused), Earned::Failed);
        l.start("online_test");
        w.borrow_mut().answer("/v1/runs", 429, "error=rate_limited");
        l.poll(NOW + 6.0);
        let limited = l.submit(run(10));
        l.poll(NOW + 7.0);
        assert_eq!(l.earned(limited), Earned::Failed);
    }

    #[test]
    fn a_run_of_a_game_the_server_no_longer_knows_is_not_saved_and_the_next_run_is() {
        let (mut l, w) = ledger(flag::SERVER);
        l.poll(NOW);
        w.borrow_mut().answer("/v1/me", 200, "total=0\nweek=0\nruns=0");
        l.poll(NOW);
        l.start("tank_siege");
        w.borrow_mut().answer("/v1/runs", 400, "error=unknown_game\nmessage=unknown_game");
        l.poll(NOW + 1.0);
        let no_ticket = l.submit(Run { game: "tank_siege", ..run(400) });
        l.poll(NOW + 4.0);
        assert_eq!(l.earned(no_ticket), Earned::Failed, "the ticket was refused");
        l.start("bomb_maze");
        w.borrow_mut().answer("/v1/runs", 201, "ticket=T1\ngame=bomb_maze");
        l.poll(NOW + 5.0);
        let old_ticket = l.submit(Run { game: "bomb_maze", ..run(400) });
        l.poll(NOW + 8.0);
        w.borrow_mut().answer("/v1/runs/T1/finish", 422, "error=unknown_game\nmessage=this result is not possible for the game");
        l.poll(NOW + 9.0);
        assert_eq!(l.earned(old_ticket), Earned::Failed, "a ticket taken before the game went, finished after");
        let mut words = String::new();
        crate::hand_words(&mut words, l.earned(old_ticket), l.is_local());
        assert_eq!(words, crate::i18n::tr(crate::i18n::S::NotSaved));
        assert!(!l.is_local() && !l.busy(), "a refusal is an answer: still online, nothing waiting");
        assert_eq!((l.total(), l.runs()), (Some(0), Some(0)), "nothing is banked, here or there");
        l.start("online_test");
        w.borrow_mut().answer("/v1/runs", 201, "ticket=T2");
        l.poll(NOW + 10.0);
        let kept = l.submit(run(400));
        l.poll(NOW + 13.0);
        w.borrow_mut().answer("/v1/runs/T2/finish", 200, "points=15\ntotal=15\nweek=15\nruns=1");
        l.poll(NOW + 14.0);
        assert_eq!((l.earned(kept), l.total()), (Earned::Done(15), Some(15)));
    }

    #[test]
    fn when_the_server_cannot_be_reached_points_stay_on_the_device() {
        let (mut l, w) = ledger(flag::SERVER);
        l.poll(NOW);
        l.start("online_test");
        let before = l.total().unwrap();
        let id = l.submit(run(400));
        assert_eq!(l.earned(id), Earned::Pending);
        w.borrow_mut().answer("/v1/me", -1, "");
        w.borrow_mut().answer("/v1/runs", -1, "");
        l.poll(NOW + 1.0);
        assert!(l.is_local());
        assert_eq!(l.earned(id), Earned::Done(10));
        assert_eq!(l.total(), Some(before + 10));
        assert_eq!(l.board(), Board::Offline);
        // It tries again a minute later, not every frame.
        l.poll(NOW + 30.0);
        assert_eq!(w.borrow().count("/v1/me"), 1);
        l.poll(NOW + 62.0);
        assert_eq!(w.borrow().count("/v1/me"), 2);
        w.borrow_mut().answer("/v1/me", 200, "total=5\nweek=5\nruns=1");
        l.poll(NOW + 63.0);
        assert!(!l.is_local());
    }

    fn online(w: &Rc<RefCell<World>>, l: &mut OnlineLedger) {
        l.poll(NOW);
        w.borrow_mut().answer("/v1/me", 200, "total=100\nweek=10\nruns=3");
        l.poll(NOW);
        assert!(!l.is_local());
    }

    #[test]
    fn a_finish_waits_until_its_ticket_is_old_enough_for_the_server_to_count_the_run() {
        let (mut l, w) = ledger(flag::SERVER);
        online(&w, &mut l);
        l.start("online_test");
        l.poll(NOW + 1.0);
        w.borrow_mut().answer("/v1/runs", 201, "ticket=T5");
        let arrived = NOW + 1.5;
        l.poll(arrived);
        let ended = NOW + proto::MIN_RUN_SECONDS as f64 + 0.2;
        l.poll(ended);
        let id = l.submit(run(400));
        for at in [ended + 0.1, arrived + TICKET_HOLD - 0.1] {
            l.poll(at);
            assert_eq!(w.borrow().count("/v1/runs/T5/finish"), 0, "held at {}", at - arrived);
        }
        l.poll(arrived + TICKET_HOLD);
        let body = w.borrow().sent.iter().find(|(_, _, p, _)| p == "/v1/runs/T5/finish").map(|s| s.3.clone()).expect("finish sent");
        assert_eq!(body, r#"{"ticket":"T5","score":400,"won":false,"seconds":2.2}"#, "the run's own length, not the wait");
        w.borrow_mut().answer("/v1/runs/T5/finish", 200, "points=10\ntotal=110\nweek=20\nruns=4");
        l.poll(arrived + TICKET_HOLD + 1.0);
        assert_eq!(l.earned(id), Earned::Done(10));
    }

    #[test]
    fn a_xi_dach_win_waits_until_its_ticket_is_older_than_the_servers_shortest_win_and_nothing_else_waits_longer() {
        let hold = proto::XI_DACH_MIN_WIN_SECONDS as f64 + 0.5;
        assert!(hold > TICKET_HOLD);
        let cases = [("xi_dach", true, hold), ("xi_dach", false, TICKET_HOLD), ("online_test", true, TICKET_HOLD)];
        for (n, (game, won, wait)) in cases.into_iter().enumerate() {
            let (mut l, w) = ledger(flag::SERVER);
            online(&w, &mut l);
            l.start(game);
            l.poll(NOW + 4.0);
            let path = format!("/v1/runs/T{n}/finish");
            w.borrow_mut().answer("/v1/runs", 201, &format!("ticket=T{n}"));
            let arrived = NOW + 4.6;
            l.poll(arrived);
            l.submit(Run { game, score: 520, won, new_best: false });
            l.poll(arrived + wait - 0.1);
            assert_eq!(w.borrow().count(&path), 0, "{game}, won {won}: held until the ticket is {wait} s old");
            l.poll(arrived + wait);
            assert_eq!(w.borrow().count(&path), 1, "{game}, won {won}: sent once the ticket is {wait} s old");
            l.poll(arrived + wait + 5.0);
            assert_eq!(w.borrow().count(&path), 1, "{game}, won {won}: sent once");
        }
    }

    #[test]
    fn a_finish_submitted_before_its_ticket_arrives_waits_until_the_ticket_is_old_enough() {
        let (mut l, w) = ledger(flag::SERVER);
        online(&w, &mut l);
        l.start("online_test");
        l.poll(NOW + proto::MIN_RUN_SECONDS as f64 + 0.2);
        let id = l.submit(run(400));
        l.poll(NOW + 2.5);
        w.borrow_mut().answer("/v1/runs", 201, "ticket=T4");
        let arrived = NOW + 3.0;
        l.poll(arrived);
        l.poll(arrived + TICKET_HOLD - 0.1);
        assert_eq!(w.borrow().count("/v1/runs/T4/finish"), 0);
        l.poll(arrived + TICKET_HOLD);
        let body = w.borrow().sent.iter().find(|(_, _, p, _)| p == "/v1/runs/T4/finish").map(|s| s.3.clone()).expect("finish sent");
        assert_eq!(body, r#"{"ticket":"T4","score":400,"won":false,"seconds":2.2}"#);
        w.borrow_mut().answer("/v1/runs/T4/finish", 200, "points=10\ntotal=110\nweek=20\nruns=4");
        l.poll(arrived + TICKET_HOLD + 1.0);
        assert_eq!(l.earned(id), Earned::Done(10));
    }

    #[test]
    fn a_run_that_scored_nothing_is_not_held() {
        let (mut l, w) = ledger(flag::SERVER);
        online(&w, &mut l);
        l.start("online_test");
        l.poll(NOW + 1.0);
        w.borrow_mut().answer("/v1/runs", 201, "ticket=T3");
        l.poll(NOW + 1.5);
        l.submit(run(0));
        l.poll(NOW + 1.6);
        assert_eq!(w.borrow().count("/v1/runs/T3/finish"), 1);
    }

    #[test]
    fn a_new_run_keeps_an_earlier_finish_held_until_its_ticket_is_old_enough() {
        let (mut l, w) = ledger(flag::SERVER);
        online(&w, &mut l);
        l.start("online_test");
        l.poll(NOW + 1.0);
        w.borrow_mut().answer("/v1/runs", 201, "ticket=T7");
        l.poll(NOW + 1.5);
        l.poll(NOW + proto::MIN_RUN_SECONDS as f64 + 0.2);
        l.submit(run(400));
        l.start("online_test");
        l.poll(NOW + 2.3);
        assert_eq!(w.borrow().count("/v1/runs/T7/finish"), 0);
        l.poll(NOW + 1.5 + TICKET_HOLD);
        assert_eq!(w.borrow().count("/v1/runs/T7/finish"), 1);
    }

    #[test]
    fn a_clock_turned_back_while_a_finish_is_held_sends_it_at_once() {
        let (mut l, w) = ledger(flag::SERVER);
        online(&w, &mut l);
        l.start("online_test");
        l.poll(NOW + 1.0);
        w.borrow_mut().answer("/v1/runs", 201, "ticket=T6");
        l.poll(NOW + 1.5);
        l.poll(NOW + proto::MIN_RUN_SECONDS as f64 + 0.2);
        l.submit(run(400));
        l.poll(NOW + 2.3 - 3_600.0);
        assert_eq!(w.borrow().count("/v1/runs/T6/finish"), 1);
    }

    #[test]
    fn a_server_that_drops_after_going_online_never_loses_the_run() {
        for (ticket_status, finish_status) in [(201, -1), (201, 503), (-1, 0), (502, 0)] {
            let (mut l, w) = ledger(flag::SERVER);
            online(&w, &mut l);
            let before = l.local.total().unwrap();
            l.start("online_test");
            w.borrow_mut().answer("/v1/runs", ticket_status, "ticket=T9");
            l.poll(NOW + 1.0);
            let id = l.submit(run(400));
            l.poll(NOW + 4.0);
            if finish_status != 0 {
                w.borrow_mut().answer("/v1/runs/T9/finish", finish_status, "");
                l.poll(NOW + 5.0);
            }
            assert_eq!(l.earned(id), Earned::Done(10), "ticket {ticket_status}, finish {finish_status}");
            assert!(l.is_local(), "back to the device's numbers");
            assert_eq!(l.local.total(), Some(before + 10));
        }
    }

    #[test]
    fn a_run_started_offline_and_ended_online_is_banked_on_the_device() {
        let (mut l, w) = ledger(flag::SERVER);
        l.poll(NOW);
        w.borrow_mut().answer("/v1/me", -1, "");
        l.poll(NOW);
        assert!(l.is_local());
        let before = l.local.total().unwrap();
        l.start("online_test");
        // The retry a minute later finds the server again, mid-run.
        l.poll(NOW + 61.0);
        w.borrow_mut().answer("/v1/me", 200, "total=0\nweek=0\nruns=0");
        l.poll(NOW + 62.0);
        assert!(!l.is_local());
        let id = l.submit(run(400));
        l.poll(NOW + 63.0);
        assert_eq!(l.earned(id), Earned::Done(10));
        assert_eq!(l.local.total(), Some(before + 10));
        assert_eq!(w.borrow().count("/v1/runs"), 0, "no ticket was asked for offline");
    }

    #[test]
    fn a_refresh_while_the_server_cannot_be_reached_keeps_the_retry_back_off() {
        let (mut l, w) = ledger(flag::SERVER);
        l.poll(NOW);
        w.borrow_mut().answer("/v1/me", -1, "");
        l.poll(NOW + 1.0);
        assert!(l.is_local());
        l.refresh();
        l.poll(NOW + 2.0);
        assert_eq!(w.borrow().count("/v1/me"), 1, "not asked again before the minute's retry");
        l.poll(NOW + 62.0);
        assert_eq!(w.borrow().count("/v1/me"), 2);
    }

    #[test]
    fn a_finish_that_answers_after_a_later_one_does_not_take_the_numbers_back() {
        let (mut l, w) = ledger(flag::SERVER);
        online(&w, &mut l);
        for (i, ticket) in ["T11", "T12"].into_iter().enumerate() {
            let at = NOW + 10.0 * i as f64;
            l.start("online_test");
            l.poll(at + 1.0);
            w.borrow_mut().answer("/v1/runs", 201, &format!("ticket={ticket}"));
            l.poll(at + 2.0);
            l.submit(run(400));
            l.poll(at + 6.0);
        }
        w.borrow_mut().answer("/v1/runs/T12/finish", 200, "points=15\ntotal=130\nweek=40\nruns=5");
        l.poll(NOW + 20.0);
        l.refresh();
        l.poll(NOW + 21.0);
        w.borrow_mut().answer("/v1/runs/T11/finish", 200, "points=15\ntotal=115\nweek=25\nruns=4");
        l.poll(NOW + 22.0);
        assert_eq!((l.total(), l.this_week(), l.runs()), (Some(130), Some(40), Some(5)));
        w.borrow_mut().answer("/v1/me", 200, "total=150\nweek=60\nruns=5");
        l.poll(NOW + 23.0);
        assert_eq!(l.total(), Some(150), "the overtaken finish left the refresh on its way");
    }

    #[test]
    fn a_finish_for_the_account_before_a_switch_leaves_the_new_accounts_numbers_and_request() {
        let (mut l, w) = ledger(flag::SERVER);
        online(&w, &mut l);
        l.start("online_test");
        l.poll(NOW + 1.0);
        w.borrow_mut().answer("/v1/runs", 201, "ticket=T10");
        l.poll(NOW + 2.0);
        let id = l.submit(run(400));
        l.poll(NOW + 10.0);
        w.borrow_mut().changes += 1;
        l.poll(NOW + 11.0);
        assert_eq!(w.borrow().count("/v1/me"), 2);
        w.borrow_mut().answer("/v1/runs/T10/finish", 200, "points=15\ntotal=115\nweek=25\nruns=4");
        l.poll(NOW + 12.0);
        assert_eq!(l.earned(id), Earned::Done(15));
        assert_eq!(l.total(), None, "not the earlier account's numbers");
        w.borrow_mut().answer("/v1/me", 200, "total=700\nweek=70\nruns=40");
        l.poll(NOW + 13.0);
        assert_eq!((l.total(), l.this_week(), l.runs()), (Some(700), Some(70), Some(40)));
    }

    #[test]
    fn another_accounts_numbers_are_taken_even_with_fewer_runs_and_the_same_accounts_older_ones_are_not() {
        let (mut l, w) = ledger(flag::SERVER);
        l.poll(NOW);
        w.borrow_mut().answer("/v1/me", 200, "id=A\ntotal=900\nweek=90\nruns=40");
        l.poll(NOW);
        l.refresh();
        l.poll(NOW + 1.0);
        w.borrow_mut().answer("/v1/me", 200, "id=G\ntotal=50\nweek=5\nruns=5");
        l.poll(NOW + 2.0);
        assert_eq!((l.total(), l.this_week(), l.runs()), (Some(50), Some(5), Some(5)), "another tab signed out: the guest's numbers");
        l.refresh();
        l.poll(NOW + 3.0);
        w.borrow_mut().answer("/v1/me", 200, "id=G\ntotal=40\nweek=4\nruns=4");
        l.poll(NOW + 4.0);
        assert_eq!(l.runs(), Some(5), "an older answer for the same account");
    }

    #[test]
    fn a_numbers_request_still_on_its_way_when_a_finish_answers_never_undoes_it() {
        let (mut l, w) = ledger(flag::SERVER);
        online(&w, &mut l);
        l.start("online_test");
        l.poll(NOW + 1.0);
        w.borrow_mut().answer("/v1/runs", 201, "ticket=T9");
        l.poll(NOW + 2.0);
        l.refresh();
        l.poll(NOW + 3.0);
        assert_eq!(w.borrow().count("/v1/me"), 2);
        l.submit(run(400));
        l.poll(NOW + 10.0);
        w.borrow_mut().answer("/v1/runs/T9/finish", 200, "points=15\ntotal=115\nweek=25\nruns=4");
        l.poll(NOW + 11.0);
        w.borrow_mut().answer("/v1/me", 200, "total=100\nweek=10\nruns=3");
        l.poll(NOW + 12.0);
        assert_eq!((l.total(), l.this_week(), l.runs()), (Some(115), Some(25), Some(4)));
        assert!(!l.busy());
    }

    #[test]
    fn a_refresh_after_some_seconds_asks_once_when_they_have_passed() {
        let (mut l, w) = ledger(flag::SERVER);
        online(&w, &mut l);
        l.refresh_after(180.0);
        l.poll(NOW + 100.0);
        assert_eq!(w.borrow().count("/v1/me"), 1, "not yet");
        l.poll(NOW + 181.0);
        assert_eq!(w.borrow().count("/v1/me"), 2);
        w.borrow_mut().answer("/v1/me", 200, "total=130\nweek=40\nruns=3");
        l.poll(NOW + 182.0);
        l.poll(NOW + 400.0);
        assert_eq!(w.borrow().count("/v1/me"), 2, "once");
        assert_eq!(l.total(), Some(130));
    }

    #[test]
    fn online_the_numbers_are_not_polled_a_finish_carries_them_and_a_refresh_asks_once() {
        let (mut l, w) = ledger(flag::SERVER);
        online(&w, &mut l);
        for minute in 1..=60 {
            l.poll(NOW + minute as f64 * 60.0);
        }
        assert_eq!(w.borrow().count("/v1/me"), 1, "not asked again while online");
        l.start("online_test");
        l.poll(NOW + 3601.0);
        w.borrow_mut().answer("/v1/runs", 201, "ticket=T8");
        l.poll(NOW + 3602.0);
        l.submit(run(400));
        l.poll(NOW + 3610.0);
        w.borrow_mut().answer("/v1/runs/T8/finish", 200, "points=15\ntotal=115\nweek=25\nruns=4");
        l.poll(NOW + 3611.0);
        assert_eq!((l.total(), l.this_week(), l.runs()), (Some(115), Some(25), Some(4)));
        assert_eq!(w.borrow().count("/v1/me"), 1, "the finish's numbers stand");
        l.refresh();
        l.poll(NOW + 3612.0);
        assert_eq!(w.borrow().count("/v1/me"), 2);
    }

    #[test]
    fn a_refresh_asks_for_the_numbers_and_the_board_again_at_once() {
        let (mut l, w) = ledger(flag::SERVER);
        online(&w, &mut l);
        l.board();
        l.poll(NOW + 1.0);
        w.borrow_mut().answer("/v1/leaderboard", 200, "week=2968\nme.points=10");
        l.poll(NOW + 2.0);
        l.board();
        l.poll(NOW + 3.0);
        assert_eq!((w.borrow().count("/v1/me"), w.borrow().count("/v1/leaderboard")), (1, 1), "both still fresh");
        l.refresh();
        l.board();
        l.poll(NOW + 4.0);
        assert_eq!((w.borrow().count("/v1/me"), w.borrow().count("/v1/leaderboard")), (2, 2), "both asked again");
        w.borrow_mut().answer("/v1/me", 200, "total=123\nweek=33\nruns=3");
        l.poll(NOW + 5.0);
        assert_eq!((l.total(), l.this_week()), (Some(123), Some(33)));
    }

    #[test]
    fn the_board_loads_when_asked_for_and_refreshes_after_a_run() {
        let (mut l, w) = ledger(flag::SERVER);
        l.poll(NOW);
        w.borrow_mut().answer("/v1/me", 200, "total=0\nweek=0\nruns=0");
        l.poll(NOW);
        l.poll(NOW + 1.0);
        assert_eq!(w.borrow().count("/v1/leaderboard"), 0, "not fetched before the tab is shown");
        assert_eq!(l.board(), Board::Loading);
        l.poll(NOW + 2.0);
        w.borrow_mut().answer(
            "/v1/leaderboard",
            200,
            "week=2968\ntop.0.rank=1\ntop.0.nickname=Lan\ntop.0.points=90\ntop.0.total=900\ntop.0.me=false\n\
             top.1.rank=2\ntop.1.nickname=Tiến Lê\ntop.1.points=40\ntop.1.total=41\ntop.1.me=true\nme.rank=2\nme.points=40",
        );
        l.poll(NOW + 3.0);
        match l.board() {
            Board::Ready { rows, me } => {
                assert_eq!(rows.len(), 2);
                assert_eq!(rows[1], BoardRow { rank: 2, name: "Tiến Lê".into(), points: 40, total: 41, me: true });
                assert_eq!(me, Some(BoardMe { rank: Some(2), points: 40, fresh: true }));
            }
            other => panic!("{other:?}"),
        }
        // Fresh for 60 s.
        l.board();
        l.poll(NOW + 40.0);
        assert_eq!(w.borrow().count("/v1/leaderboard"), 1);
        l.board();
        l.poll(NOW + 70.0);
        assert_eq!(w.borrow().count("/v1/leaderboard"), 2);
    }

    #[test]
    fn a_rank_that_is_not_fresh_keeps_its_points_and_says_so_under_the_name() {
        let (mut l, w) = ledger(flag::SERVER);
        online(&w, &mut l);
        l.board();
        l.poll(NOW + 2.0);
        w.borrow_mut().answer(
            "/v1/leaderboard",
            200,
            "week=2968\ntop.0.rank=1\ntop.0.nickname=Lan\ntop.0.points=90\ntop.0.total=900\ntop.0.me=false\nme.rank=66\nme.points=40\nme.fresh=false",
        );
        l.poll(NOW + 3.0);
        let Board::Ready { me, .. } = l.board() else { panic!("no board") };
        assert_eq!(me, Some(BoardMe { rank: Some(66), points: 40, fresh: false }));
        assert_eq!(me_caption(me), S::RankEarlier);

        let r = Reply { status: 200, text: "week=2968\nme.points=40\nme.fresh=false".into() };
        let unknown = parse_board(&r).me;
        assert_eq!(unknown, Some(BoardMe { rank: None, points: 40, fresh: false }), "no rank known: the points stay");
        assert_eq!(me_caption(unknown), S::RankLater);
        assert_eq!(me_caption(Some(BoardMe { rank: Some(2), points: 40, fresh: true })), S::ThisWeek);
        assert_eq!(me_caption(None), S::NotRanked);
    }

    #[test]
    fn a_rank_past_the_cap_reads_1000_plus_grouped_as_each_language_writes_it() {
        assert_eq!(rank_text(7, Lang::En), "7");
        assert_eq!(rank_text(proto::BOARD_RANK_CAP, Lang::En), "1,000");
        assert_eq!(rank_text(proto::BOARD_RANK_CAP + 1, Lang::En), "1,000+");
        assert_eq!(rank_text(proto::BOARD_RANK_CAP + 1, Lang::Vi), "1.000+");
        assert_eq!(rank_text(u32::MAX, Lang::Vi), "1.000+");
    }

    #[test]
    fn another_account_on_the_device_reloads_everything() {
        let (mut l, w) = ledger(flag::SERVER);
        l.poll(NOW);
        w.borrow_mut().answer("/v1/me", 200, "total=50\nweek=5\nruns=2");
        l.poll(NOW);
        assert_eq!(l.total(), Some(50));
        w.borrow_mut().changes += 1;
        l.poll(NOW + 1.0);
        assert_eq!(l.total(), None);
        assert_eq!(w.borrow().count("/v1/me"), 2);
        w.borrow_mut().answer("/v1/me", 200, "total=700\nweek=0\nruns=40");
        l.poll(NOW + 2.0);
        assert_eq!(l.total(), Some(700));
    }

    #[test]
    fn a_board_answer_for_the_account_before_a_change_is_not_shown() {
        let (mut l, w) = ledger(flag::SERVER);
        l.poll(NOW);
        w.borrow_mut().answer("/v1/me", 200, "total=0\nweek=0\nruns=0");
        l.poll(NOW);
        l.board();
        l.poll(NOW + 1.0);
        assert_eq!(w.borrow().count("/v1/leaderboard"), 1);
        w.borrow_mut().changes += 1;
        l.poll(NOW + 2.0);
        w.borrow_mut().answer("/v1/leaderboard", 200, "week=2968\ntop.0.rank=1\ntop.0.nickname=Lan\ntop.0.points=90\ntop.0.total=900\ntop.0.me=true\nme.rank=1\nme.points=90");
        l.poll(NOW + 3.0);
        assert_eq!(l.board(), Board::Loading, "not the earlier account's rank");
        l.poll(NOW + 4.0);
        assert_eq!(w.borrow().count("/v1/leaderboard"), 2);
        w.borrow_mut().answer("/v1/leaderboard", 200, "week=2968\nme.points=0");
        l.poll(NOW + 5.0);
        assert!(matches!(l.board(), Board::Ready { me: Some(BoardMe { points: 0, .. }), .. }));
    }

    #[test]
    fn the_live_board_fits_the_width_and_rows_never_overlap() {
        for width in [320.0, 390.0, 600.0, 1100.0] {
            let l = board_layout(width, 47);
            let all: Vec<Rect> = std::iter::once(l.podium).chain(std::iter::once(l.me)).chain(l.rows.iter().copied()).collect();
            for r in &all {
                assert!(r.x >= 0.0 && r.right() <= width + 0.5, "{width}: {r:?}");
            }
            for pair in all.windows(2) {
                assert!(pair[0].bottom() <= pair[1].y, "{width}: {:?} overlaps {:?}", pair[0], pair[1]);
            }
            assert!(l.height >= l.rows.last().unwrap().bottom());
            assert_eq!(board_height(width, 50), l.height);
        }
        // No rows below the podium for three players or fewer.
        assert!(board_layout(390.0, 0).rows.is_empty());
        assert_eq!(board_height(390.0, 2), board_layout(390.0, 0).height);
    }

    #[test]
    fn the_account_card_has_room_for_its_buttons() {
        // The recovery hint's second line ends above the buttons; two 44 px rows
        // of buttons and the in-app hint's two lines fit in the Google card.
        const { assert!(HINT_Y + LINE + 6.0 <= ACCOUNT_ROW) };
        assert!(account_card_height(flag::GOOGLE) >= ACCOUNT_ROW + 56.0 + 44.0 + 24.0 + LINE + 6.0);
        assert!(account_card_height(0) >= ACCOUNT_ROW + 44.0 + 12.0);
    }

    #[test]
    fn the_games_that_earn_points_are_the_games_in_the_hub() {
        let hub: Vec<&str> = crate::games::all().iter().map(|g| g.id()).collect();
        assert_eq!(hub, [&proto::GAME_IDS[..], &proto::UNSCORED_GAMES[..]].concat());
    }

    #[test]
    fn the_page_and_the_server_name_the_same_google_client() {
        let js = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/web/arcade_net.js")).expect("web/arcade_net.js");
        let toml = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/server/wrangler.toml")).expect("server/wrangler.toml");
        let pick = |text: &str, start: &str| -> String {
            let at = text.find(start).unwrap_or_else(|| panic!("{start}")) + start.len();
            text[at..].split('"').next().unwrap().to_owned()
        };
        let page = pick(&js, "var GOOGLE_CLIENT_ID = \"");
        assert_eq!(page, pick(&toml, "GOOGLE_CLIENT_ID = \""));
        assert!(page.is_empty() || page.ends_with(".apps.googleusercontent.com"), "{page}");
    }
}
