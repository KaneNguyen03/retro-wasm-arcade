//! Online card tables, the page's side: the connection to a table through
//! the miniquad plugin `web/arcade_tables.js` ([`JsConn`], a fake in tests),
//! and the refusals a table sends (its `state` is read by
//! `proto::TienLenView`). The screens are in
//! `src/games/tien_len/online.rs`; the server and the protocol in
//! `server/src/tables/` and `docs/online-tables.md`.
//!
//! The table is the authority: it deals, checks every move and sends each
//! player their own hand only. The page shows what it is told and sends
//! moves; it checks a move with the same rules first only to explain a
//! refusal at once.

#[cfg(test)]
use cards::tien_len::SEATS;
use proto::{ClientMsg, Fields};

/// How a page joins a table.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Join {
    /// A seat at a public table of a room (arg: the room).
    Quick = 1,
    /// A new private room (arg: the room).
    Create = 2,
    /// A private room by its code.
    Code = 3,
    /// Back to the table this device sat at (arg: its id).
    Resume = 4,
    /// The last join that was not a `Resume`, again (arg unused).
    Again = 5,
}

/// The connection, as `web/arcade_tables.js` reports it.
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Status {
    Idle,
    Joining,
    Connecting,
    Connected,
    /// The network dropped; the page is trying again (the seat is held).
    Reconnecting,
    Failed,
    Left,
}

#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
impl Status {
    /// Not connected to the table now: anything sent is lost.
    pub fn down(self) -> bool {
        matches!(self, Status::Connecting | Status::Reconnecting | Status::Failed)
    }

    /// Joining, at a table, or trying to get back to it.
    pub fn active(self) -> bool {
        matches!(self, Status::Joining | Status::Connecting | Status::Connected | Status::Reconnecting)
    }

    pub fn from_code(c: i32) -> Status {
        match c {
            1 => Status::Joining,
            2 => Status::Connecting,
            3 => Status::Connected,
            4 => Status::Reconnecting,
            5 => Status::Failed,
            6 => Status::Left,
            _ => Status::Idle,
        }
    }
}

/// Seconds after an online action before an idle connection counts as
/// nothing having come of it.
pub const SETTLE: f32 = 0.5;

/// A room code asked for. The page opens its prompt after this frame and
/// counts the prompts it closes, so the count when asking tells this
/// prompt's answer from anything else the connection is doing.
#[derive(Clone, PartialEq, Debug)]
pub struct Asked(u32);

/// How a code prompt ended.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Answer {
    /// Closed without a code: nothing was started.
    Cancelled,
    /// A code: the page began joining its room (and cleared its queue).
    Joined,
    /// Not a room code: nothing was started, and the connection is as it was.
    Invalid,
}

impl Asked {
    /// Asks for a code (of a Poker room when `poker`).
    pub fn new(conn: &mut dyn Conn, poker: bool) -> Asked {
        let asked = Asked(conn.prompt());
        conn.enter_code(poker);
        asked
    }

    /// Asks for a Bomb Factory room's code.
    pub fn arena(conn: &mut dyn Conn) -> Asked {
        let asked = Asked(conn.prompt());
        conn.enter_arena_code();
        asked
    }

    /// Asks for the code of a room for two.
    pub fn duel(conn: &mut dyn Conn) -> Asked {
        let asked = Asked(conn.prompt());
        conn.enter_duel_code();
        asked
    }

    /// How the prompt ended, or `None` while it is still open or not yet
    /// opened. `age`: seconds since asking. A page older than bridge 2
    /// reports no prompts; after the settle time this answers `Joined`, so
    /// the game reads the connection's status again, as before bridge 2.
    /// Since bridge 3 the page asks in a sheet that does not stop the game,
    /// and reports 3 in the low bits while it is open: no settle time then.
    pub fn answer(&self, conn: &dyn Conn, age: f32) -> Option<Answer> {
        let now = conn.prompt();
        if now >> 2 == self.0 >> 2 {
            return (age > SETTLE && now & 3 != 3).then_some(Answer::Joined);
        }
        Some(match now & 3 {
            1 => Answer::Joined,
            2 => Answer::Invalid,
            _ => Answer::Cancelled,
        })
    }
}

/// Whether an online action `age` seconds old came to nothing: the page is
/// idle or has left, and has been for the settle time.
pub fn came_to_nothing(conn: &dyn Conn, age: f32) -> bool {
    age > SETTLE && matches!(conn.status(), Status::Idle | Status::Left)
}

/// The way to a table: the page's plugin, or a fake in tests.
pub trait Conn {
    /// A server is set (else the online room stays locked).
    fn available(&self) -> bool;
    fn join(&mut self, how: Join, arg: &str);
    fn status(&self) -> Status;
    /// The last error's code: a refused join ("unknown_room", "table_full",
    /// ...), a final close code's number ("4001", ...) or the page's own
    /// reason ("unreachable", ...); [`error_text`] says it to the player.
    fn error(&self) -> String;
    /// The oldest message from the table, as `key=value` lines.
    fn next(&mut self) -> Option<String>;
    /// A message to the table.
    fn send(&mut self, msg: ClientMsg) {
        self.send_raw(&msg.to_json());
    }
    /// A message to the table as the JSON text it goes as: a Bomb Factory
    /// room's, which proto writes (`ArenaStart`, `ArenaInput`).
    fn send_raw(&mut self, json: &str);
    fn leave(&mut self);
    /// Shares the private room's link (the phone's share sheet, or a copy).
    fn share(&mut self);
    /// Asks for a room code, then joins it (a room of Poker when `poker`).
    fn enter_code(&mut self, poker: bool);
    /// Asks for a Bomb Factory room's code, then joins it.
    fn enter_arena_code(&mut self);
    /// Asks for the code of a room for two (caro), then joins it.
    fn enter_duel_code(&mut self);
    /// Code prompts closed so far, times 4, plus how the last ended (0
    /// cancelled, 1 a join began, 2 not a room code), or 3 while one is open.
    fn prompt(&self) -> u32;
    /// Whether the page's one socket is still this connection's: no other
    /// has joined a table since, nor begun one from the code prompt.
    fn current(&self) -> bool;
}

#[cfg(target_arch = "wasm32")]
mod js {
    /// Read by miniquad's loader and compared with the `version` that
    /// `web/arcade_tables.js` registers; bump both together.
    #[no_mangle]
    pub extern "C" fn arcade_tables_crate_version() -> u32 {
        4
    }

    #[link(wasm_import_module = "env")]
    extern "C" {
        pub fn arcade_tables_available() -> u32;
        pub fn arcade_tables_duel() -> u32;
        pub fn arcade_tables_join(kind: u32, ptr: *const u8, len: u32);
        pub fn arcade_tables_status() -> i32;
        pub fn arcade_tables_error(ptr: *mut u8, cap: u32) -> u32;
        pub fn arcade_tables_next(ptr: *mut u8, cap: u32) -> u32;
        pub fn arcade_tables_send(ptr: *const u8, len: u32);
        pub fn arcade_tables_leave();
        pub fn arcade_tables_share(lang: u32);
        pub fn arcade_tables_enter_code(lang: u32);
        pub fn arcade_tables_prompt() -> u32;
        pub fn arcade_tables_start_room(ptr: *mut u8, cap: u32) -> u32;
    }

    /// Reads a string the JS side writes with "length, and nothing if over cap".
    pub fn read(f: impl Fn(*mut u8, u32) -> u32) -> Option<String> {
        let mut buf = vec![0u8; 2048];
        let mut len = f(buf.as_mut_ptr(), buf.len() as u32) as usize;
        if len == 0 {
            return None;
        }
        if len > buf.len() {
            if len > 1 << 20 {
                return None;
            }
            buf.resize(len, 0);
            len = f(buf.as_mut_ptr(), buf.len() as u32) as usize;
        }
        buf.truncate(len.min(buf.len()));
        String::from_utf8(buf).ok()
    }
}

fn lang_code() -> u32 {
    (crate::i18n::lang() == crate::i18n::Lang::Vi) as u32
}

thread_local! {
    static CONNS: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
    static OWNER: std::cell::Cell<(u32, Option<(u32, u32)>)> = const { std::cell::Cell::new((0, None)) };
}

/// The page's `web/arcade_tables.js`, one for each game's table. Native
/// builds have no server.
pub struct JsConn(u32);

impl JsConn {
    fn prompt_game(&mut self, flags: u32) {
        let before = self.prompt();
        OWNER.with(|o| o.set(ask(o.get(), self.0, before)));
        #[cfg(target_arch = "wasm32")]
        // SAFETY: a number only.
        unsafe {
            js::arcade_tables_enter_code(lang_code() | flags)
        }
        #[cfg(not(target_arch = "wasm32"))]
        let _ = flags;
    }

    pub fn new() -> JsConn {
        JsConn(CONNS.with(|c| {
            c.set(c.get() + 1);
            c.get()
        }))
    }
}

impl Default for JsConn {
    fn default() -> Self {
        Self::new()
    }
}

/// A server is set (else the online rooms stay locked).
pub fn available() -> bool {
    JsConn(0).available()
}

/// The server has rooms for two (caro): the trial site's, until production's is switched on.
pub fn duel_rooms() -> bool {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: no arguments; the JS side returns a number.
    return unsafe { js::arcade_tables_duel() } == 1;
    #[cfg(not(target_arch = "wasm32"))]
    false
}

fn settle((owner, asking): (u32, Option<(u32, u32)>), prompts: u32) -> (u32, Option<(u32, u32)>) {
    match asking {
        Some((by, before)) if prompts >> 2 > before >> 2 => (if prompts & 3 == 1 { by } else { owner }, None),
        _ => (owner, asking),
    }
}

fn ask(state: (u32, Option<(u32, u32)>), by: u32, prompts: u32) -> (u32, Option<(u32, u32)>) {
    (settle(state, prompts).0, Some((by, prompts)))
}

impl Conn for JsConn {
    fn available(&self) -> bool {
        #[cfg(target_arch = "wasm32")]
        // SAFETY: no arguments; the JS side returns a number.
        return unsafe { js::arcade_tables_available() } == 1;
        #[cfg(not(target_arch = "wasm32"))]
        false
    }

    fn join(&mut self, how: Join, arg: &str) {
        OWNER.with(|o| o.set((self.0, None)));
        #[cfg(target_arch = "wasm32")]
        // SAFETY: the pointer/length pair describes `arg`, which outlives the
        // call; the JS side copies it before returning.
        unsafe {
            js::arcade_tables_join(how as u32, arg.as_ptr(), arg.len() as u32)
        }
        #[cfg(not(target_arch = "wasm32"))]
        let _ = (how, arg);
    }

    fn status(&self) -> Status {
        #[cfg(target_arch = "wasm32")]
        // SAFETY: no arguments.
        return Status::from_code(unsafe { js::arcade_tables_status() });
        #[cfg(not(target_arch = "wasm32"))]
        Status::Idle
    }

    fn error(&self) -> String {
        #[cfg(target_arch = "wasm32")]
        // SAFETY: the pointer/capacity pair describes the buffer `read` passes.
        return js::read(|p, c| unsafe { js::arcade_tables_error(p, c) }).unwrap_or_default();
        #[cfg(not(target_arch = "wasm32"))]
        String::new()
    }

    fn next(&mut self) -> Option<String> {
        #[cfg(target_arch = "wasm32")]
        {
            // SAFETY: a zero capacity writes nothing; it only asks for the length.
            if unsafe { js::arcade_tables_next(std::ptr::null_mut(), 0) } == 0 {
                return None;
            }
            // SAFETY: as above.
            js::read(|p, c| unsafe { js::arcade_tables_next(p, c) })
        }
        #[cfg(not(target_arch = "wasm32"))]
        None
    }

    fn send_raw(&mut self, json: &str) {
        #[cfg(target_arch = "wasm32")]
        // SAFETY: the pointer/length pair describes `json`; copied at once.
        unsafe {
            js::arcade_tables_send(json.as_ptr(), json.len() as u32)
        }
        #[cfg(not(target_arch = "wasm32"))]
        let _ = json;
    }

    fn leave(&mut self) {
        #[cfg(target_arch = "wasm32")]
        // SAFETY: no arguments.
        unsafe {
            js::arcade_tables_leave()
        }
    }

    fn share(&mut self) {
        #[cfg(target_arch = "wasm32")]
        // SAFETY: a number only.
        unsafe {
            js::arcade_tables_share(lang_code())
        }
        #[cfg(not(target_arch = "wasm32"))]
        let _ = lang_code();
    }

    fn enter_code(&mut self, poker: bool) {
        self.prompt_game((poker as u32) << 1);
    }

    fn enter_arena_code(&mut self) {
        self.prompt_game(8);
    }

    fn enter_duel_code(&mut self) {
        self.prompt_game(16);
    }

    fn prompt(&self) -> u32 {
        #[cfg(target_arch = "wasm32")]
        // SAFETY: no arguments; the JS side returns a number.
        return unsafe { js::arcade_tables_prompt() };
        #[cfg(not(target_arch = "wasm32"))]
        0
    }

    fn current(&self) -> bool {
        let prompts = self.prompt();
        OWNER.with(|o| {
            o.set(settle(o.get(), prompts));
            o.get().0 == self.0
        })
    }
}

/// What the page was opened for: a room code from a share link
/// (`?room=CODE`), or a table it sat at a moment ago (read once); or what
/// the hub asks a card game for: a new private room, or a code to type.
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
#[derive(Clone, PartialEq, Eq, Debug)]
pub enum Start {
    Room(String),
    Table(String),
    Create,
    Ask,
}

pub fn take_start() -> Option<Start> {
    #[cfg(target_arch = "wasm32")]
    {
        // SAFETY: as in `JsConn::error`.
        let s = js::read(|p, c| unsafe { js::arcade_tables_start_room(p, c) })?;
        match s.strip_prefix("t:") {
            Some(t) => Some(Start::Table(t.to_string())),
            None => Some(Start::Room(s)),
        }
    }
    #[cfg(not(target_arch = "wasm32"))]
    None
}

// --- What a table sends --------------------------------------------------------

/// A reaction from the table: `(seat, which)`.
#[cfg(test)]
pub fn parse_reaction(text: &str) -> Option<(u8, u8)> {
    let f = Fields::parse(text);
    if f.str("t") != Some("react") {
        return None;
    }
    let id = f.int("id").filter(|i| (0..REACTIONS as i64).contains(i))? as u8;
    Some((f.int("seat").filter(|s| (0..SEATS as i64).contains(s))? as u8, id))
}

/// A refusal from the table: its reason.
pub fn parse_refusal(text: &str) -> Option<proto::Refusal<'_>> {
    let f = Fields::parse(text);
    (f.str("t") == Some("refused")).then(|| f.str("reason").unwrap_or("").into())
}

/// A refusal that is no error to show: the table already did it, or it is
/// not the moment (a second PLAY AGAIN, the same option sent again).
pub fn harmless_refusal(reason: proto::Refusal) -> bool {
    matches!(reason, proto::Refusal::Already | proto::Refusal::NotNow | proto::Refusal::TooFast)
}

/// Why the page could not join a table or stay at it, for the player.
/// `code` is [`Conn::error`]: a close code's number, a refused join, or the
/// page's own reason.
pub fn error_text(code: &str) -> &'static str {
    use crate::i18n::{tr, S};
    use proto::{CloseCode as C, Refusal as R};
    tr(match code {
        "unreachable" | "no_server" => S::TlErrUnreachable,
        "seat_lost" => S::TlErrSeatLost,
        "no_name" => S::TlErrNoName,
        _ => match code.parse::<u16>().map(C::from) {
            Ok(C::Replaced) => S::TlErrReplaced,
            Ok(C::SignedOut) => S::TlErrSeatLost,
            Ok(C::Removed) => S::TlErrRemoved,
            Ok(C::DailyHands) => S::TlErrDailyHands,
            Ok(C::GuestShare) => S::TlErrGuestShare,
            Ok(C::TablesFull) => S::TlErrTablesFull,
            Ok(C::TooMany) => S::TlErrTooFast,
            Ok(C::TableClosed | C::TooLarge) => S::TlErrClosed,
            Ok(C::NoTable | C::Unknown(_)) => S::TlErrOther,
            Err(_) => match R::from(code) {
                R::UnknownRoom | R::NotFound => S::TlErrUnknownRoom,
                R::TableFull => S::TlErrFull,
                R::RateLimited => S::TlErrBusy,
                R::Busy => S::TlErrTableBusy,
                R::NotSeated | R::KeyRevoked => S::TlErrSeatLost,
                R::Removed => S::TlErrRemoved,
                R::WrongGame => S::TlErrWrongGame,
                R::TooManyTables => S::TlErrTooManyTables,
                R::TooManyRooms => S::TlErrTooManyRooms,
                R::DailyHands => S::TlErrDailyHands,
                R::GuestShare => S::TlErrGuestShare,
                R::TablesFull | R::DailyLimit => S::TlErrTablesFull,
                _ => S::TlErrOther,
            },
        },
    })
}

pub use proto::{PRACTICE_POINTS, PRACTICE_POKER, REACTIONS};

/// The next (`up`) or previous choice in `list` after `now` (the nearest
/// when `now` is not in it), kept within the list.
pub fn step<T: Copy + PartialOrd>(list: &[T], now: T, up: bool) -> T {
    let i = list.iter().position(|&x| x >= now).unwrap_or(list.len() - 1);
    let exact = list[i] == now;
    let j = if up { if exact { i + 1 } else { i } } else { i.saturating_sub(1) };
    list[j.min(list.len() - 1)]
}

/// The next bot level when the host taps a bot's level: Easy, Normal and
/// (`max` 2, Tiến lên) Hard, round again.
pub fn next_level(level: u8, max: u8) -> u8 {
    if level >= max { 0 } else { level + 1 }
}

/// A bot level's word.
pub fn level_name(level: u8) -> &'static str {
    use crate::i18n::{tr, S};
    tr(match level {
        0 => S::TlEasy,
        1 => S::TlNormal,
        _ => S::TlHard,
    })
}

/// One of the host's setup controls in a private room (both card games);
/// each goes to the table as its own message.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum SetupKey {
    Rules,
    Practice,
    Seat(u8),
}

const SETUP_QUIET: f32 = 0.4;
const SETUP_BUDGET: usize = 7;
const SETUP_IN_FLIGHT: usize = 4;
const SETUP_WINDOW: f32 = 12.0;
const ANSWER_WAIT: f32 = 3.0;
const STALL_WAIT: f32 = 30.0;
const TABLE_WINDOW: f32 = 10.0;
const BRAKE_AFTER: usize = 3;

fn kind_of(json: &str) -> &str {
    json.split('"').nth(3).unwrap_or("")
}

/// Taps the table answers once: START, REMOVE, PLAY AGAIN and SIT DOWN,
/// auto-finish, and the chat and fun switches. The same message is not sent
/// again while it is on its way: until the table refuses its kind, the link
/// drops, or 3 s pass (3 s from a `too_fast`, which drops it, even one that
/// came later). Another message of the kind (the switch turned back)
/// replaces it and goes. Every other message, a move above all, goes at once.
#[derive(Default)]
pub struct InFlight(Vec<(String, f32)>);

impl InFlight {
    /// Sends `msg` unless the same message is on its way: `true` when it went.
    pub fn send(&mut self, conn: &mut dyn Conn, msg: ClientMsg) -> bool {
        use ClientMsg as M;
        if !matches!(msg, M::Start | M::Again | M::Kick { .. } | M::Auto { .. } | M::ChatCfg { .. } | M::FunCfg { .. }) {
            conn.send(msg);
            return true;
        }
        let json = msg.to_json();
        if self.has(&msg) {
            return false;
        }
        self.0.retain(|(j, _)| kind_of(j) != kind_of(&json));
        self.0.push((json, 0.0));
        conn.send(msg);
        true
    }

    /// `msg` is on its way.
    pub fn has(&self, msg: &ClientMsg) -> bool {
        let json = msg.to_json();
        self.0.iter().any(|(j, age)| *j == json && *age < ANSWER_WAIT)
    }

    /// Time passes; while the link is down everything is forgotten (a new
    /// socket lost what was on its way).
    pub fn tick(&mut self, dt: f32, conn: &dyn Conn) {
        if conn.status().down() {
            self.0.clear();
        }
        for e in &mut self.0 {
            e.1 += dt;
        }
    }

    /// The table refused a message of kind `about` (the refusal's `for`):
    /// that kind may go again, 3 s from now when it was dropped `too_fast`.
    pub fn refused(&mut self, reason: proto::Refusal, about: Option<&str>) {
        let Some(about) = about else { return };
        if reason == proto::Refusal::TooFast {
            self.0.iter_mut().filter(|e| kind_of(&e.0) == about).for_each(|e| e.1 = 0.0);
        } else {
            self.0.retain(|e| kind_of(&e.0) != about);
        }
    }
}

/// The host's setup on its way to the table, for both card games, and the
/// page's budget for every message other than a move. A tap shows at once
/// ([`HostSetup::value`]) and the next tap goes on from it; each control
/// sends only its latest value, once its taps pause, and shows it until the
/// table does, with one message per control on its way at a time. The page
/// stays under the table's 12 messages and 5 refusals per 10 s
/// (`docs/online-tables.md`): at most 7 messages other than moves in any
/// 12 s (setup values, START, SETUP and every tap sent through
/// [`HostSetup::send_once`]), 4 setup values unanswered, none for 12 s after
/// a setup refusal, none after a value left unanswered until 30 s after it
/// went (by then the page has replaced a stalled socket), and none until 10 s
/// after the first of 3 refusals in 10 s. Also START ([`HostSetup::start`]),
/// sent once until the deal or 3 s, and SETUP on the results
/// ([`HostSetup::reopen`]). A value or START the table dropped as `too_fast`
/// goes again once its 10 s window has turned.
#[derive(Default)]
pub struct HostSetup {
    taps: Vec<SetupTap>,
    sent: Vec<f32>,
    clock: f32,
    down: bool,
    starting: bool,
    started: InFlight,
    start_after: f32,
    held: f32,
    reopened: Option<f32>,
    refusals: Vec<f32>,
    brake: f32,
}

struct SetupTap {
    key: SetupKey,
    want: Option<(i64, f32, ClientMsg<'static>)>,
    flying: Option<(i64, f32, ClientMsg<'static>)>,
    table: i64,
}

impl HostSetup {
    /// What a control shows: the host's last tap, else the table's `table`.
    pub fn value(&self, key: SetupKey, table: i64) -> i64 {
        self.taps.iter().find(|t| t.key == key).and_then(|t| t.want.as_ref().or(t.flying.as_ref()).map(|w| w.0)).unwrap_or(table)
    }

    /// A tap that makes `key` `value`, carried by `msg`; `table` is what
    /// the table shows. Taps while the link is down are dropped.
    pub fn tap(&mut self, key: SetupKey, table: i64, value: i64, msg: ClientMsg<'static>) {
        if self.down {
            return;
        }
        let i = self.taps.iter().position(|t| t.key == key).unwrap_or_else(|| {
            self.taps.push(SetupTap { key, want: None, flying: None, table });
            self.taps.len() - 1
        });
        let t = &mut self.taps[i];
        t.table = table;
        t.want = (value != t.flying.as_ref().map_or(table, |f| f.0)).then_some((value, self.clock, msg));
        self.taps.retain(|t| t.want.is_some() || t.flying.is_some());
    }

    /// What the table's waiting room shows now, by control (`None`: the
    /// table no longer offers it, a person took the seat): a value sent is
    /// done once shown, a control gone drops its taps and a waiting START
    /// (the host confirms the new table), and SETUP was answered.
    pub fn shown(&mut self, table: impl Fn(SetupKey) -> Option<i64>) {
        let starting = &mut self.starting;
        self.taps.retain_mut(|t| match table(t.key) {
            None => {
                *starting = false;
                false
            }
            Some(now) => {
                t.table = now;
                if t.flying.as_ref().is_some_and(|f| f.0 == now) {
                    t.flying = None;
                }
                if t.flying.is_none() && t.want.as_ref().is_some_and(|w| w.0 == now) {
                    t.want = None;
                }
                t.want.is_some() || t.flying.is_some()
            }
        });
        self.reopened = None;
    }

    /// Time passes: each control whose taps paused sends its value, within
    /// the budget; a value sent and not shown within 3 s counts as lost
    /// (with a socket the page never saw drop), drops a waiting START and
    /// holds setup until 30 s after it went, as its refusal may still come.
    /// When the link is down nothing goes and everything is forgotten,
    /// SETUP and START included.
    pub fn tick(&mut self, dt: f32, conn: &mut dyn Conn) {
        self.clock += dt;
        self.started.tick(dt, conn);
        self.down = conn.status().down();
        if self.down {
            self.clear();
            self.reopened = None;
            self.held = 0.0;
            return;
        }
        let now = self.clock;
        for t in &mut self.taps {
            if let Some(at) = t.flying.as_ref().map(|f| f.1).filter(|at| now - at >= ANSWER_WAIT) {
                t.flying = None;
                self.starting = false;
                self.held = self.held.max(at + STALL_WAIT);
            }
        }
        self.taps.retain(|t| t.want.is_some() || t.flying.is_some());
        self.send(conn, if self.starting { 0.0 } else { SETUP_QUIET });
        self.go(conn);
    }

    /// START: the values waiting go first, without waiting for the taps to
    /// pause; START follows once the table shows every one of them, so the
    /// hand is dealt with what the host sees.
    pub fn start(&mut self, conn: &mut dyn Conn) {
        self.starting = true;
        self.send(conn, 0.0);
        self.go(conn);
    }

    fn go(&mut self, conn: &mut dyn Conn) {
        if self.starting && self.taps.is_empty() && self.clock >= self.start_after && self.room() {
            if self.started.send(conn, ClientMsg::Start) {
                self.sent.push(self.clock);
            }
            self.starting = false;
        }
    }

    /// The page may send one more message other than a move now.
    pub fn room(&self) -> bool {
        self.wait() <= 0.0
    }

    /// Seconds until the page may send a message other than a move: the
    /// budget of 7 in any 12 s is full, or 3 refusals in 10 s hold it.
    pub fn wait(&self) -> f32 {
        let now = self.clock;
        let recent: Vec<f32> = self.sent.iter().copied().filter(|&at| now - at < SETUP_WINDOW).collect();
        let full = recent.len().checked_sub(SETUP_BUDGET).map_or(0.0, |i| recent[i] + SETUP_WINDOW - now);
        full.max(self.brake - now).max(0.0)
    }

    /// 3 refusals in 10 s: the page holds every message other than a move
    /// for [`HostSetup::wait`].
    pub fn braked(&self) -> bool {
        self.clock < self.brake
    }

    /// Sends a message other than a move or setup (REMOVE, PLAY AGAIN and
    /// SIT DOWN, auto-finish, chat, reactions, the switches) once
    /// ([`InFlight`]) and within the page's budget: `true` when it went.
    pub fn send_once(&mut self, flying: &mut InFlight, conn: &mut dyn Conn, msg: ClientMsg) -> bool {
        let went = self.room() && flying.send(conn, msg);
        if went {
            self.sent.push(self.clock);
        }
        went
    }

    /// Counts in the budget a message other than a move sent some other
    /// way: `false`, and nothing counted, when there is no room for it.
    pub fn take(&mut self) -> bool {
        let room = self.room();
        if room {
            self.sent.push(self.clock);
        }
        room
    }

    /// START is waiting for the values it takes along, or on its way: shown
    /// as saving.
    pub fn starting(&self) -> bool {
        self.starting || self.started.has(&ClientMsg::Start)
    }

    fn send(&mut self, conn: &mut dyn Conn, quiet: f32) {
        let now = self.clock;
        self.sent.retain(|&at| now - at < SETUP_WINDOW);
        if now < self.held {
            return;
        }
        let mut unanswered = self.taps.iter().filter(|t| t.flying.is_some()).count();
        let mut room = if self.braked() { 0 } else { SETUP_BUDGET.saturating_sub(self.sent.len()) };
        for t in &mut self.taps {
            if t.flying.is_some() || !t.want.as_ref().is_some_and(|w| now - w.1 >= quiet) {
                continue;
            }
            if room == 0 || unanswered >= SETUP_IN_FLIGHT {
                break;
            }
            let Some((value, _, msg)) = t.want.take() else { continue };
            conn.send(msg.clone());
            self.sent.push(now);
            t.flying = Some((value, now, msg));
            unanswered += 1;
            room -= 1;
        }
    }

    /// The table refused a message (`about`: the refusal's `for`, the kind
    /// of message it answers). A refused setup change shows the table's
    /// values again for that kind (every seat, the points or chips, or the
    /// rules), drops a waiting START and holds setup for 12 s; a refused
    /// SETUP or START can be pressed again; other refusals change nothing.
    /// Dropped as `too_fast`, a setup value or START is kept, shown, and
    /// goes again once the table's 10 s window has turned.
    pub fn refused(&mut self, reason: proto::Refusal, about: Option<&str>) {
        use proto::Refusal as R;
        self.started.refused(reason, about);
        if !matches!(reason, R::Already | R::TooFast) {
            let now = self.clock;
            self.refusals.retain(|&at| now - at < TABLE_WINDOW);
            self.refusals.push(now);
            if self.refusals.len() >= BRAKE_AFTER {
                self.brake = self.brake.max(self.refusals[0] + TABLE_WINDOW);
            }
        }
        let refused = |k: SetupKey| matches!((about, k), (None, _) | (Some("seat"), SetupKey::Seat(_)) | (Some("practice"), SetupKey::Practice) | (Some("rules"), SetupKey::Rules));
        let setup = about.is_none_or(|k| matches!(k, "seat" | "practice" | "rules"));
        if reason == R::TooFast {
            let clock = self.clock;
            for t in self.taps.iter_mut().filter(|t| setup && refused(t.key)) {
                if let Some((value, _, msg)) = t.flying.take() {
                    t.want = t.want.take().or(Some((value, clock, msg)));
                }
                if t.want.as_ref().is_some_and(|w| w.0 == t.table) {
                    t.want = None;
                }
            }
            self.taps.retain(|t| t.want.is_some() || t.flying.is_some());
            if setup {
                self.held = self.held.max(clock + TABLE_WINDOW);
            }
            if setup || about == Some("start") {
                self.starting |= about == Some("start");
                self.start_after = self.start_after.max(clock + TABLE_WINDOW);
            }
            return;
        }
        if about == Some("start") {
            self.starting = false;
            self.start_after = 0.0;
        }
        if setup && matches!(reason, R::Busy | R::NotNow | R::BadInput | R::NotHost | R::BadSeat) {
            self.taps.retain(|t| !refused(t.key));
            self.starting = false;
            self.held = self.held.max(self.clock + SETUP_WINDOW);
        }
        if reason != R::Already && about.is_none_or(|k| k == "setup") {
            self.reopened = None;
        }
    }

    /// The setup closed (a hand, the results, not the host): taps are
    /// forgotten.
    pub fn clear(&mut self) {
        self.taps.clear();
        self.starting = false;
        self.started = InFlight::default();
        self.start_after = 0.0;
    }

    /// SETUP on the results, back to the waiting room: sent unless it is on
    /// its way already, the link is down or the page's budget is spent.
    pub fn reopen(&mut self, conn: &mut dyn Conn) -> bool {
        if !self.can_reopen() || conn.status().down() || !self.take() {
            return false;
        }
        conn.send(ClientMsg::Setup);
        self.reopened = Some(self.clock);
        true
    }

    /// SETUP is lit: not on its way, or no answer came for 3 s (lost on a
    /// link the page never saw drop), and not held by refusals.
    pub fn can_reopen(&self) -> bool {
        !self.down && !self.braked() && self.reopened.is_none_or(|at| self.clock - at >= ANSWER_WAIT)
    }
}

#[cfg(test)]
pub mod fake {
    use super::*;

    /// A connection for tests: records what is sent, delivers what is queued.
    #[derive(Default)]
    pub struct FakeConn {
        pub status: Option<Status>,
        pub error: String,
        pub inbox: Vec<String>,
        pub sent: Vec<String>,
        pub joins: Vec<(Join, String)>,
        pub left: bool,
        pub shared: u32,
        pub codes_asked: u32,
        /// What the player types at the code prompt: `None` cancels it.
        pub code: Option<String>,
        pub poker_code: Option<bool>,
        pub prompts: u32,
        /// Another game's connection has taken the page's socket.
        pub taken: bool,
    }

    impl Conn for std::rc::Rc<std::cell::RefCell<FakeConn>> {
        fn available(&self) -> bool {
            true
        }
        fn join(&mut self, how: Join, arg: &str) {
            let mut c = self.borrow_mut();
            c.joins.push((how, arg.to_string()));
            c.status = Some(Status::Joining);
        }
        fn status(&self) -> Status {
            self.borrow().status.unwrap_or(Status::Idle)
        }
        fn error(&self) -> String {
            self.borrow().error.clone()
        }
        fn next(&mut self) -> Option<String> {
            let mut c = self.borrow_mut();
            (!c.inbox.is_empty()).then(|| c.inbox.remove(0))
        }
        fn send_raw(&mut self, json: &str) {
            self.borrow_mut().sent.push(json.to_string());
        }
        fn leave(&mut self) {
            let mut c = self.borrow_mut();
            c.left = true;
            c.status = Some(Status::Left);
        }
        fn share(&mut self) {
            self.borrow_mut().shared += 1;
        }
        fn prompt(&self) -> u32 {
            self.borrow().prompts
        }
        fn current(&self) -> bool {
            !self.borrow().taken
        }
        fn enter_code(&mut self, poker: bool) {
            let mut c = self.borrow_mut();
            c.poker_code = Some(poker);
            ask(&mut c, if poker { "poker:" } else { "" });
        }
        fn enter_arena_code(&mut self) {
            ask(&mut self.borrow_mut(), "bomb_factory:");
        }
        fn enter_duel_code(&mut self) {
            ask(&mut self.borrow_mut(), "caro:");
        }
    }

    fn ask(c: &mut FakeConn, prefix: &str) {
        c.codes_asked += 1;
        let closed = ((c.prompts >> 2) + 1) * 4;
        c.prompts = closed;
        match c.code.clone() {
            Some(code) if code.len() == 8 => {
                c.prompts = closed + 1;
                c.joins.push((Join::Code, format!("{prefix}{code}")));
                c.status = Some(Status::Joining);
            }
            Some(_) => c.prompts = closed + 2,
            None => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_page_socket_is_the_last_connection_that_joined() {
        let (mut a, mut b) = (JsConn::new(), JsConn::new());
        assert!(!a.current() && !b.current(), "nothing joined yet");
        a.join(Join::Quick, "beginner");
        assert!(a.current() && !b.current());
        b.enter_code(true);
        assert!(a.current() && !b.current(), "while b's code prompt is open the socket is still a's");
        b.join(Join::Quick, "poker:beginner");
        assert!(!a.current() && b.current());
        assert!(!available(), "no server in a native build");
        // The code prompt (closed prompts times 4, plus how the last ended).
        assert_eq!(settle((1, Some((2, 4))), 4), (1, Some((2, 4))), "still open");
        assert_eq!(settle((1, Some((2, 4))), 9), (2, None), "a join began");
        assert_eq!(settle((1, Some((2, 4))), 8), (1, None), "cancelled");
        assert_eq!(settle((1, Some((2, 4))), 10), (1, None), "not a room code");
        assert_eq!(settle((1, None), 9), (1, None), "nobody asked");
        let poker_joined = ask((0, Some((1, 0))), 2, 5);
        assert_eq!(poker_joined, (1, Some((2, 5))), "a prompt opened over one nobody settled: the earlier one's join counts first");
        assert_eq!(settle(poker_joined, 8), (1, None), "the second prompt cancelled: still the first's");
        assert_eq!(settle(ask((3, Some((1, 4))), 2, 8), 13), (2, None), "the first cancelled, the second joined");
    }

    #[test]
    fn an_asked_code_is_answered_or_cancelled_by_the_prompt_alone() {
        use fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        let conn = Rc::new(RefCell::new(FakeConn { status: Some(Status::Joining), ..FakeConn::default() }));
        let mut c: Box<dyn Conn> = Box::new(conn.clone());
        let waiting = Asked(conn.borrow().prompts);
        assert_eq!(waiting.answer(c.as_ref(), 0.0), None, "no prompt closed yet");
        assert_eq!(waiting.answer(c.as_ref(), SETTLE + 0.1), Some(Answer::Joined), "an older page: back to the connection's status");
        conn.borrow_mut().prompts |= 3;
        assert_eq!(waiting.answer(c.as_ref(), SETTLE + 600.0), None, "the page's code sheet is still open: no settle time");
        conn.borrow_mut().prompts &= !3;
        conn.borrow_mut().status = Some(Status::Connected);
        assert_eq!(waiting.answer(c.as_ref(), 0.0), None, "another table's progress is no answer");
        let cancelled = Asked::new(c.as_mut(), true);
        assert_eq!(cancelled.answer(c.as_ref(), 0.0), Some(Answer::Cancelled));
        assert_eq!(conn.borrow().status, Some(Status::Connected), "asking and cancelling leave what was going on alone");
        assert!(!conn.borrow().left);
        conn.borrow_mut().code = Some("nope".into());
        let invalid = Asked::new(c.as_mut(), true);
        assert_eq!(invalid.answer(c.as_ref(), 0.0), Some(Answer::Invalid));
        assert_eq!((conn.borrow().status, conn.borrow().error.as_str()), (Some(Status::Connected), ""), "a bad code touches no one's connection");
        conn.borrow_mut().code = Some("ABCDEFGH".into());
        let answered = Asked::new(c.as_mut(), true);
        assert_eq!(answered.answer(c.as_ref(), 0.0), Some(Answer::Joined));
    }

    #[test]
    fn other_messages_and_bad_values_are_refused_or_cleaned() {
        assert_eq!(parse_reaction("t=react\nseat=1\nid=2"), Some((1, 2)));
        assert_eq!(parse_reaction("t=react\nseat=9\nid=2"), None);
        assert_eq!(parse_reaction("t=react\nseat=1\nid=99"), None);
        assert_eq!(parse_refusal("t=refused\nreason=stale"), Some(proto::Refusal::Stale));
        assert!(harmless_refusal("already".into()) && harmless_refusal("not_now".into()) && !harmless_refusal("busy".into()));
    }

    #[test]
    fn the_wire_carries_every_chip_the_poker_rules_allow() {
        assert_eq!(proto::POKER_MAX_CHIPS, cards::poker::MAX_STACK);
    }

    #[test]
    fn the_tien_len_view_has_the_rules_seats_and_default_options() {
        assert_eq!((proto::TIEN_LEN_SEATS, proto::TIEN_LEN_RULES), (SEATS, cards::tien_len::Rules::default().bits()));
        let read = |r: u32| proto::TienLenView::from_fields(&Fields::parse(&format!("t=state\nrules={r}"))).unwrap().rules;
        assert!((0..1024).all(|r| (read(r) == r) == cards::tien_len::Rules::default().with_bits(r).is_some()));
    }

    #[test]
    fn the_view_s_masks_and_cards_are_the_rules_cards_bit_for_bit() {
        use cards::card::FULL_DECK;
        use cards::{Card, CardSet};
        let text = "t=state\nhand.n=1\nhand.mine=4503599627370495\nhand.played=4503599627370494\nhand.mustInclude=51\nhand.trick.by=2\nhand.trick.cards=1";
        let v = proto::TienLenView::from_fields(&Fields::parse(text)).unwrap();
        let h = v.hand.unwrap();
        assert_eq!((CardSet(h.mine), CardSet(h.mine).len(), CardSet(h.played).0), (FULL_DECK, 52, FULL_DECK.0 - 1));
        assert_eq!((h.must_include.map(Card), h.trick.map(|(c, by)| (CardSet(c), by))), (Some(Card(51)), Some((CardSet(1), 2))));
        assert!(FULL_DECK.contains(Card(51)) && CardSet(1).contains(Card(0)));
        assert_eq!(v.table.seats.len(), SEATS);
    }

    #[test]
    fn a_minute_of_setup_taps_stays_within_the_tables_limits_and_ends_on_the_last_taps() {
        use fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        let conn = Rc::new(RefCell::new(FakeConn { status: Some(Status::Connected), ..FakeConn::default() }));
        let mut c: Box<dyn Conn> = Box::new(conn.clone());
        let mut h = HostSetup::default();
        let keys = [SetupKey::Rules, SetupKey::Practice, SetupKey::Seat(1), SetupKey::Seat(2), SetupKey::Seat(3), SetupKey::Seat(4)];
        let mut table = [0i64; 6];
        let mut last = [0i64; 6];
        let (mut read, mut at) = (0, Vec::new());
        for frame in 0..90 * 30 {
            if frame % 13 == 0 && frame < 60 * 30 {
                let k = frame / 13 % 6;
                let value = h.value(keys[k], table[k]) + 1;
                h.tap(keys[k], table[k], value, ClientMsg::Rules { rules: (k as i64 * 100_000 + value) as u32 });
                last[k] = value;
            }
            h.tick(1.0 / 30.0, c.as_mut());
            let new: Vec<String> = conn.borrow().sent[read..].to_vec();
            read += new.len();
            for m in new {
                let n: i64 = m.strip_prefix("{\"t\":\"rules\",\"rules\":").and_then(|r| r.strip_suffix('}')).unwrap().parse().unwrap();
                table[(n / 100_000) as usize] = n % 100_000;
                at.push(frame);
            }
            h.shown(|key| Some(table[keys.iter().position(|&x| x == key).unwrap()]));
        }
        assert_eq!(table, last, "every control ends on its last tap");
        assert_eq!(h.value(SetupKey::Rules, -9), -9, "and nothing is left waiting");
        for (i, &f) in at.iter().enumerate() {
            assert!(at[i..].iter().filter(|&&x| x < f + 10 * 30).count() <= 7, "a socket's 12 a 10 s, with room: {at:?}");
        }
        h.tap(SetupKey::Practice, 0, 5, ClientMsg::PracticePoints { points: 5 });
        h.start(c.as_mut());
        assert_eq!(conn.borrow().sent.last().unwrap(), &ClientMsg::PracticePoints { points: 5 }.to_json(), "START takes what is waiting with it");
        h.shown(|key| Some(if key == SetupKey::Practice { 5 } else { 0 }));
        h.tick(0.1, c.as_mut());
        assert_eq!(conn.borrow().sent.last().unwrap(), &ClientMsg::Start.to_json(), "and goes once the table shows it");
        h.tap(SetupKey::Seat(1), 0, 1, ClientMsg::Seat { seat: 9, bot: Some(1) });
        conn.borrow_mut().status = Some(Status::Reconnecting);
        h.tick(1.0, c.as_mut());
        h.tap(SetupKey::Seat(2), 0, 1, ClientMsg::Seat { seat: 9, bot: Some(1) });
        conn.borrow_mut().status = Some(Status::Connected);
        h.tick(1.0, c.as_mut());
        assert!(conn.borrow().sent.iter().all(|m| !m.contains("\"seat\":9")), "nothing tapped or waiting while the link was down goes after it");
        assert_eq!((h.value(SetupKey::Seat(1), 0), h.value(SetupKey::Practice, 0)), (0, 0), "the table's values show again");
    }

    #[test]
    fn start_waits_for_every_value_shown_and_a_value_never_answered_is_let_go() {
        use fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        let conn = Rc::new(RefCell::new(FakeConn { status: Some(Status::Connected), ..FakeConn::default() }));
        let mut c: Box<dyn Conn> = Box::new(conn.clone());
        let seat_of = |m: &str| m.strip_prefix("{\"t\":\"seat\",\"seat\":").and_then(|r| r.split_once(',')).map(|(s, _)| s.parse::<usize>().unwrap());
        let mut h = HostSetup::default();
        for seat in 0..12 {
            h.tap(SetupKey::Seat(seat), 0, 1, ClientMsg::Seat { seat, bot: Some(1) });
        }
        h.start(c.as_mut());
        assert_eq!(conn.borrow().sent.len(), 4, "4 unanswered at most: {:?}", conn.borrow().sent);
        let mut table = [0i64; 12];
        for _ in 0..30 * 30 {
            h.tick(1.0 / 30.0, c.as_mut());
            for m in conn.borrow().sent.iter() {
                if let Some(s) = seat_of(m) {
                    table[s] = 1;
                }
            }
            h.shown(|k| match k {
                SetupKey::Seat(s) => Some(table[s as usize]),
                _ => None,
            });
        }
        let sent = conn.borrow().sent.clone();
        assert_eq!(sent.len(), 13, "{sent:?}");
        assert_eq!(sent[12], "{\"t\":\"start\"}", "START once, after the table showed every value: {sent:?}");
        conn.borrow_mut().sent.clear();
        let mut h = HostSetup::default();
        h.tap(SetupKey::Practice, 0, 5, ClientMsg::PracticePoints { points: 5 });
        h.start(c.as_mut());
        assert_eq!(conn.borrow().sent.len(), 1, "the value goes; START waits for the table to show it");
        h.tick(4.0, c.as_mut());
        assert_eq!(h.value(SetupKey::Practice, 0), 0, "sent, never shown by the table: its value shows again");
        h.tick(1.0, c.as_mut());
        assert_eq!(conn.borrow().sent.len(), 1, "and START is dropped: {:?}", conn.borrow().sent);
        assert!(!h.starting(), "START lights again: the host sees it was dropped");
        h.tap(SetupKey::Practice, 0, 6, ClientMsg::PracticePoints { points: 6 });
        h.tick(20.0, c.as_mut());
        assert_eq!(conn.borrow().sent.len(), 1, "a value never answered holds setup while its refusal may still come, even 25 s on");
        h.tick(6.0, c.as_mut());
        assert_eq!(conn.borrow().sent.last().unwrap(), &ClientMsg::PracticePoints { points: 6 }.to_json(), "30 s after it went, a stalled socket would have been replaced");
        let mut h = HostSetup::default();
        h.tap(SetupKey::Practice, 0, 7, ClientMsg::PracticePoints { points: 7 });
        h.tick(1.0, c.as_mut());
        h.tick(3.0, c.as_mut());
        conn.borrow_mut().status = Some(Status::Reconnecting);
        h.tick(0.1, c.as_mut());
        conn.borrow_mut().status = Some(Status::Connected);
        h.tick(0.1, c.as_mut());
        h.tap(SetupKey::Practice, 0, 8, ClientMsg::PracticePoints { points: 8 });
        h.tick(1.0, c.as_mut());
        assert_eq!(conn.borrow().sent.last().unwrap(), &ClientMsg::PracticePoints { points: 8 }.to_json(), "a new socket starts the table's counts again: no hold");
        let mut h = HostSetup::default();
        h.tap(SetupKey::Practice, 0, 5, ClientMsg::PracticePoints { points: 5 });
        h.start(c.as_mut());
        h.refused(proto::Refusal::Busy, Some("practice"));
        h.tick(1.0, c.as_mut());
        assert!(conn.borrow().sent.iter().all(|m| !m.contains("start")), "refused: START waits for the host again: {:?}", conn.borrow().sent);
        h.tap(SetupKey::Practice, 0, 2, ClientMsg::PracticePoints { points: 2 });
        h.tick(1.0, c.as_mut());
        assert!(conn.borrow().sent.iter().all(|m| !m.contains("\"points\":2")), "after a setup refusal, setup is held");
        h.tick(12.0, c.as_mut());
        assert_eq!(conn.borrow().sent.last().unwrap(), &ClientMsg::PracticePoints { points: 2 }.to_json(), "then sent");
        let mut h = HostSetup::default();
        h.tap(SetupKey::Practice, 0, 3, ClientMsg::PracticePoints { points: 3 });
        h.start(c.as_mut());
        h.refused(proto::Refusal::BadSeat, Some("kick"));
        h.refused(proto::Refusal::NotNow, Some("auto"));
        assert!(h.starting() && h.value(SetupKey::Practice, 0) == 3, "a refused REMOVE or auto-finish leaves the setup and START alone");
        h.tap(SetupKey::Seat(2), -2, 1, ClientMsg::Seat { seat: 2, bot: Some(1) });
        h.refused(proto::Refusal::BadSeat, Some("seat"));
        assert_eq!((h.value(SetupKey::Seat(2), -2), h.value(SetupKey::Practice, 0)), (-2, 3), "a refused seat drops the seats, not the chips the table may take");
        let mut h = HostSetup::default();
        let before = conn.borrow().sent.len();
        h.tap(SetupKey::Rules, 0, 1, ClientMsg::Rules { rules: 1 });
        h.tick(1.0, c.as_mut());
        h.tap(SetupKey::Rules, 0, 2, ClientMsg::Rules { rules: 2 });
        h.tick(1.0, c.as_mut());
        assert_eq!(conn.borrow().sent.len(), before + 1, "one message per control on its way at a time");
        h.shown(|_| Some(1));
        h.tick(0.1, c.as_mut());
        assert_eq!(conn.borrow().sent.last().unwrap(), &ClientMsg::Rules { rules: 2 }.to_json(), "the next once the table shows the last");
        h.tap(SetupKey::Seat(1), -2, 1, ClientMsg::Seat { seat: 1, bot: Some(1) });
        h.start(c.as_mut());
        h.shown(|_| None);
        assert_eq!(h.value(SetupKey::Seat(1), -1), -1, "a person took the seat: the bot tap is dropped");
        h.tick(0.1, c.as_mut());
        assert!(conn.borrow().sent.iter().all(|m| !m.contains("start")), "and START waits for the host again: {:?}", conn.borrow().sent);
        assert!(h.reopen(c.as_mut()));
        assert!(!h.can_reopen() && !h.reopen(c.as_mut()), "SETUP is sent once");
        h.shown(|_| Some(0));
        assert!(h.can_reopen(), "the waiting room came back: SETUP answered");
    }

    #[test]
    fn every_close_code_and_refusal_is_told_in_both_languages() {
        use crate::i18n::{set_lang, tr, Lang, S};
        use proto::{CloseCode, Refusal};
        let closes = [
            (proto::CLOSE_REPLACED, S::TlErrReplaced),
            (proto::CLOSE_TABLE_CLOSED, S::TlErrClosed),
            (proto::CLOSE_SIGNED_OUT, S::TlErrSeatLost),
            (proto::CLOSE_REMOVED, S::TlErrRemoved),
            (proto::CLOSE_DAILY_HANDS, S::TlErrDailyHands),
            (proto::CLOSE_TABLES_FULL, S::TlErrTablesFull),
            (proto::CLOSE_GUEST_SHARE, S::TlErrGuestShare),
            (proto::CLOSE_TOO_MANY, S::TlErrTooFast),
            (proto::CLOSE_TOO_LARGE, S::TlErrClosed),
            (proto::CLOSE_NO_TABLE, S::TlErrOther),
            (4010, S::TlErrOther),
            (4011, S::TlErrOther),
        ];
        let codes = [
            ("unknown_room", S::TlErrUnknownRoom),
            ("not_found", S::TlErrUnknownRoom),
            ("table_full", S::TlErrFull),
            ("rate_limited", S::TlErrBusy),
            ("busy", S::TlErrTableBusy),
            ("unreachable", S::TlErrUnreachable),
            ("no_server", S::TlErrUnreachable),
            ("seat_lost", S::TlErrSeatLost),
            ("not_seated", S::TlErrSeatLost),
            ("key_revoked", S::TlErrSeatLost),
            ("removed", S::TlErrRemoved),
            ("no_name", S::TlErrNoName),
            ("wrong_game", S::TlErrWrongGame),
            ("too_many_tables", S::TlErrTooManyTables),
            ("too_many_rooms", S::TlErrTooManyRooms),
            ("daily_hands", S::TlErrDailyHands),
            ("guest_share", S::TlErrGuestShare),
            ("tables_full", S::TlErrTablesFull),
            ("daily_limit", S::TlErrTablesFull),
            ("error", S::TlErrOther),
            ("http_503", S::TlErrOther),
            ("not_your_turn", S::TlErrOther),
            ("", S::TlErrOther),
        ];
        for lang in [Lang::En, Lang::Vi] {
            set_lang(lang);
            for (code, s) in closes {
                assert_eq!(error_text(&code.to_string()), tr(s), "{code}");
            }
            for (code, s) in codes {
                assert_eq!(error_text(code), tr(s), "{code:?}");
            }
            for &r in Refusal::KNOWN {
                let wire: &str = r.into();
                let s = codes.iter().find(|&&(code, _)| code == wire).map_or(S::TlErrOther, |&(_, s)| s);
                assert_eq!(error_text(wire), tr(s), "{wire}: a refusal with its own text needs a row above");
            }
        }
        set_lang(Lang::En);
        for c in CloseCode::KNOWN {
            assert!(closes.iter().any(|&(code, _)| code == u16::from(c)), "{c:?} needs a row above");
        }
    }

    #[test]
    fn start_goes_once_while_on_its_way_and_again_after_a_drop() {
        use fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        let conn = Rc::new(RefCell::new(FakeConn { status: Some(Status::Connected), ..FakeConn::default() }));
        let mut c: Box<dyn Conn> = Box::new(conn.clone());
        let starts = || conn.borrow().sent.iter().filter(|m| m.contains("start")).count();
        let mut h = HostSetup::default();
        h.start(c.as_mut());
        h.start(c.as_mut());
        h.tick(0.1, c.as_mut());
        h.start(c.as_mut());
        assert_eq!(starts(), 1, "START goes once while it is on its way");
        assert!(h.starting(), "and shows as saving");
        h.tick(3.0, c.as_mut());
        assert!(!h.starting(), "no answer in 3 s: START lights again");
        h.start(c.as_mut());
        assert_eq!(starts(), 2);
        h.clear();
        h.start(c.as_mut());
        assert_eq!(starts(), 3, "dealt, or the setup closed: START goes at once");
        h.refused(proto::Refusal::TooFew, Some("start"));
        assert!(!h.starting());
        h.start(c.as_mut());
        assert_eq!(starts(), 4, "refused: START can be pressed again at once");
        h.refused(proto::Refusal::TooFast, Some("start"));
        h.refused(proto::Refusal::TooFew, Some("start"));
        assert!(!h.starting(), "a later refusal of START ends a retry a too_fast scheduled");
        h.tick(10.5, c.as_mut());
        assert_eq!(starts(), 4, "and nothing goes by itself");
        h.start(c.as_mut());
        assert_eq!(starts(), 5);
        h.refused(proto::Refusal::TooFast, Some("start"));
        h.start(c.as_mut());
        h.tick(9.5, c.as_mut());
        assert!(h.starting(), "dropped as too fast: START stays saving");
        assert_eq!(starts(), 5, "and waits for the table's window to turn");
        h.tick(0.6, c.as_mut());
        assert_eq!(starts(), 6, "then goes again by itself");
        conn.borrow_mut().status = Some(Status::Reconnecting);
        h.tick(0.1, c.as_mut());
        conn.borrow_mut().status = Some(Status::Connected);
        h.tick(0.1, c.as_mut());
        h.start(c.as_mut());
        assert_eq!(starts(), 7, "after the link dropped, START goes at once");
        let mut h = HostSetup::default();
        h.tap(SetupKey::Seat(2), -2, 1, ClientMsg::Seat { seat: 2, bot: Some(1) });
        h.start(c.as_mut());
        let before = conn.borrow().sent.len();
        h.refused(proto::Refusal::TooFast, Some("seat"));
        assert_eq!(h.value(SetupKey::Seat(2), -2), 1, "a seat dropped as too fast still shows as tapped");
        assert!(h.starting(), "and START still waits for it");
        h.tick(9.5, c.as_mut());
        assert_eq!(conn.borrow().sent.len(), before, "nothing goes into the busy window");
        h.tick(0.6, c.as_mut());
        assert_eq!(conn.borrow().sent.last().unwrap(), &ClientMsg::Seat { seat: 2, bot: Some(1) }.to_json(), "once it turned, the seat goes again");
        h.shown(|k| Some(if k == SetupKey::Seat(2) { 1 } else { 0 }));
        h.tick(0.1, c.as_mut());
        assert_eq!(conn.borrow().sent.last().unwrap(), "{\"t\":\"start\"}", "then START, with the seat the host sees");
        let mut h = HostSetup::default();
        h.tap(SetupKey::Practice, 10, 20, ClientMsg::PracticePoints { points: 20 });
        h.tick(1.0, c.as_mut());
        h.tap(SetupKey::Practice, 10, 10, ClientMsg::PracticePoints { points: 10 });
        h.start(c.as_mut());
        let before = conn.borrow().sent.len();
        h.refused(proto::Refusal::TooFast, Some("practice"));
        assert_eq!(h.value(SetupKey::Practice, 10), 10, "tapped back to what the table shows: nothing is left to send");
        h.tick(9.5, c.as_mut());
        assert_eq!(conn.borrow().sent.len(), before, "and START waits for the window to turn");
        h.tick(0.6, c.as_mut());
        assert_eq!(conn.borrow().sent[before..], ["{\"t\":\"start\"}"], "then START alone goes");
    }

    #[test]
    fn a_tap_on_its_way_is_not_sent_again_and_moves_always_go() {
        use fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        let conn = Rc::new(RefCell::new(FakeConn { status: Some(Status::Connected), ..FakeConn::default() }));
        let mut c: Box<dyn Conn> = Box::new(conn.clone());
        let mut f = InFlight::default();
        assert!(f.send(c.as_mut(), ClientMsg::ChatCfg { on: false }));
        assert!(!f.send(c.as_mut(), ClientMsg::ChatCfg { on: false }), "the same switch tap twice goes once");
        assert!(f.send(c.as_mut(), ClientMsg::ChatCfg { on: true }), "turned back: it goes");
        for _ in 0..3 {
            assert!(f.send(c.as_mut(), ClientMsg::Pass { ply: 4 }), "moves always go");
        }
        assert!(f.send(c.as_mut(), ClientMsg::Kick { seat: 2 }));
        assert!(!f.send(c.as_mut(), ClientMsg::Kick { seat: 2 }));
        f.refused(proto::Refusal::NotNow, Some("kick"));
        assert!(f.send(c.as_mut(), ClientMsg::Kick { seat: 2 }), "refused: it may go again");
        f.tick(2.5, c.as_ref());
        f.refused(proto::Refusal::TooFast, Some("kick"));
        f.tick(2.9, c.as_ref());
        assert!(!f.send(c.as_mut(), ClientMsg::Kick { seat: 2 }), "dropped as too fast: not for 3 s");
        f.tick(0.2, c.as_ref());
        assert!(f.send(c.as_mut(), ClientMsg::Kick { seat: 2 }));
        f.tick(3.5, c.as_ref());
        f.refused(proto::Refusal::TooFast, Some("kick"));
        assert!(!f.send(c.as_mut(), ClientMsg::Kick { seat: 2 }), "a too_fast that came after the 3 s still holds it 3 s");
        f.tick(3.0, c.as_ref());
        conn.borrow_mut().status = Some(Status::Reconnecting);
        f.tick(0.1, c.as_ref());
        conn.borrow_mut().status = Some(Status::Connected);
        assert!(f.send(c.as_mut(), ClientMsg::Kick { seat: 2 }), "a new socket lost what was on its way");
        assert_eq!(conn.borrow().sent.len(), 9, "{:?}", conn.borrow().sent);
    }

    #[test]
    fn three_refusals_in_10_s_hold_every_message_but_moves() {
        use fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        let conn = Rc::new(RefCell::new(FakeConn { status: Some(Status::Connected), ..FakeConn::default() }));
        let mut c: Box<dyn Conn> = Box::new(conn.clone());
        let mut h = HostSetup::default();
        let mut f = InFlight::default();
        for seat in 1..5 {
            h.tap(SetupKey::Seat(seat), -2, 1, ClientMsg::Seat { seat, bot: Some(1) });
        }
        h.tick(1.0, c.as_mut());
        assert_eq!(conn.borrow().sent.len(), 4);
        for _ in 0..3 {
            h.refused(proto::Refusal::Busy, Some("seat"));
        }
        assert!(h.braked() && !h.room());
        h.start(c.as_mut());
        assert!(!h.send_once(&mut f, c.as_mut(), ClientMsg::Kick { seat: 2 }) && !h.take() && !h.can_reopen(), "nothing else goes while held");
        h.tick(9.0, c.as_mut());
        assert_eq!(conn.borrow().sent.len(), 4, "START waits too: {:?}", conn.borrow().sent);
        h.tick(1.1, c.as_mut());
        assert_eq!(conn.borrow().sent.last().unwrap(), "{\"t\":\"start\"}", "then START goes");
        for _ in 0..2 {
            h.refused(proto::Refusal::Already, None);
            h.refused(proto::Refusal::TooFast, Some("chat"));
        }
        assert!(!h.braked(), "already and too_fast are no refusals to the table");
    }

    #[test]
    fn the_page_sends_at_most_7_messages_other_than_moves_in_12_s() {
        use fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        let conn = Rc::new(RefCell::new(FakeConn { status: Some(Status::Connected), ..FakeConn::default() }));
        let mut c: Box<dyn Conn> = Box::new(conn.clone());
        let mut h = HostSetup::default();
        let mut f = InFlight::default();
        let mut at = Vec::new();
        for frame in 0..30 * 30 {
            let n = conn.borrow().sent.len();
            match frame % 5 {
                0 => h.tap(SetupKey::Practice, 0, frame as i64, ClientMsg::PracticePoints { points: frame }),
                1 => h.start(c.as_mut()),
                2 => drop(h.send_once(&mut f, c.as_mut(), ClientMsg::React { id: (frame % 8) as u8 })),
                3 => drop(h.send_once(&mut f, c.as_mut(), ClientMsg::ChatCfg { on: frame % 2 == 0 })),
                _ => drop(h.take()),
            }
            h.tick(1.0 / 30.0, c.as_mut());
            f.tick(1.0 / 30.0, c.as_ref());
            h.shown(|_| Some(frame as i64));
            at.extend(std::iter::repeat_n(frame, conn.borrow().sent.len() - n));
        }
        for (i, &t) in at.iter().enumerate() {
            assert!(at[i..].iter().filter(|&&x| x < t + 12 * 30).count() <= 7, "7 in any 12 s, so 2 pings leave room under 12: {at:?}");
        }
        assert!(at.len() >= 14, "{at:?}");
        let mut h = HostSetup::default();
        h.tap(SetupKey::Seat(2), -2, 1, ClientMsg::Seat { seat: 2, bot: Some(1) });
        h.tap(SetupKey::Seat(3), -2, 1, ClientMsg::Seat { seat: 3, bot: Some(1) });
        h.tick(1.0, c.as_mut());
        h.start(c.as_mut());
        h.refused(proto::Refusal::TooFast, Some("seat"));
        h.shown(|k| Some(if k == SetupKey::Seat(3) { 1 } else { -2 }));
        let before = conn.borrow().sent.len();
        h.tick(10.5, c.as_mut());
        assert_eq!(conn.borrow().sent[before..], [ClientMsg::Seat { seat: 2, bot: Some(1) }.to_json()], "a value the table took meanwhile is not sent again");
    }
}
