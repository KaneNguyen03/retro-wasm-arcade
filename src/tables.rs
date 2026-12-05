//! Online card tables, the page's side: the connection to a table through
//! the miniquad plugin `web/arcade_tables.js` ([`JsConn`], a fake in tests),
//! and what a table sends, read into a [`TableView`]. The screens are in
//! `src/games/tien_len/online.rs`; the server and the protocol in
//! `server/src/tables/` and `docs/online-tables.md`.
//!
//! The table is the authority: it deals, checks every move and sends each
//! player their own hand only. The page shows what it is told and sends
//! moves; it checks a move with the same rules first only to explain a
//! refusal at once.

use cards::tien_len::SEATS;
use cards::{Card, CardSet};
use std::collections::HashMap;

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

    /// How the prompt ended, or `None` while it is still open or not yet
    /// opened. `age`: seconds since asking. A page older than bridge 2
    /// reports no prompts; after the settle time this answers `Joined`, so
    /// the game reads the connection's status again, as before bridge 2.
    pub fn answer(&self, conn: &dyn Conn, age: f32) -> Option<Answer> {
        let now = conn.prompt();
        if now >> 2 == self.0 >> 2 {
            return (age > SETTLE).then_some(Answer::Joined);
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
    /// A message to the table (JSON).
    fn send(&mut self, json: &str);
    fn leave(&mut self);
    /// Shares the private room's link (the phone's share sheet, or a copy).
    fn share(&mut self);
    /// Asks for a room code, then joins it (a room of Poker when `poker`).
    fn enter_code(&mut self, poker: bool);
    /// Code prompts closed so far, times 4, plus how the last ended (0
    /// cancelled, 1 a join began, 2 not a room code).
    fn prompt(&self) -> u32;
}

#[cfg(target_arch = "wasm32")]
mod js {
    /// Read by miniquad's loader and compared with the `version` that
    /// `web/arcade_tables.js` registers; bump both together.
    #[no_mangle]
    pub extern "C" fn arcade_tables_crate_version() -> u32 {
        2
    }

    #[link(wasm_import_module = "env")]
    extern "C" {
        pub fn arcade_tables_available() -> u32;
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

/// The page's `web/arcade_tables.js`. Native builds have no server.
pub struct JsConn;

impl Conn for JsConn {
    fn available(&self) -> bool {
        #[cfg(target_arch = "wasm32")]
        // SAFETY: no arguments; the JS side returns a number.
        return unsafe { js::arcade_tables_available() } == 1;
        #[cfg(not(target_arch = "wasm32"))]
        false
    }

    fn join(&mut self, how: Join, arg: &str) {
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

    fn send(&mut self, json: &str) {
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
        // Bit 1 of the number asks for a Poker room (bit 0 is the language).
        #[cfg(target_arch = "wasm32")]
        // SAFETY: a number only.
        unsafe {
            js::arcade_tables_enter_code(lang_code() | (poker as u32) << 1)
        }
        #[cfg(not(target_arch = "wasm32"))]
        let _ = poker;
    }

    fn prompt(&self) -> u32 {
        #[cfg(target_arch = "wasm32")]
        // SAFETY: no arguments; the JS side returns a number.
        return unsafe { js::arcade_tables_prompt() };
        #[cfg(not(target_arch = "wasm32"))]
        0
    }
}

/// What the page was opened for: a room code from a share link
/// (`?room=CODE`), or a table it sat at a moment ago. Read once.
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
#[derive(Clone, PartialEq, Eq, Debug)]
pub enum Start {
    Room(String),
    Table(String),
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

/// A message as `key=value` lines (JSON flattened by the page).
pub struct Fields<'a> {
    map: HashMap<&'a str, &'a str>,
}

impl<'a> Fields<'a> {
    pub fn parse(text: &'a str) -> Fields<'a> {
        Fields { map: text.lines().filter_map(|l| l.split_once('=')).collect() }
    }

    pub fn str(&self, key: &str) -> Option<&'a str> {
        self.map.get(key).copied()
    }

    pub fn num(&self, key: &str) -> Option<f64> {
        self.str(key)?.parse().ok().filter(|v: &f64| v.is_finite())
    }

    pub fn int(&self, key: &str) -> Option<i64> {
        self.num(key).map(|v| v as i64)
    }

    pub fn flag(&self, key: &str) -> bool {
        self.str(key) == Some("true")
    }

    /// A card mask: a whole number below 2^52.
    pub fn cards(&self, key: &str) -> CardSet {
        match self.num(key) {
            Some(v) if v >= 0.0 && v < (1u64 << 52) as f64 && v.fract() == 0.0 => CardSet(v as u64),
            _ => CardSet::EMPTY,
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub enum SeatKind {
    #[default]
    Empty,
    Human,
    Bot,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct SeatView {
    pub kind: SeatKind,
    pub name: String,
    pub connected: bool,
    pub away: bool,
    pub cards: usize,
    pub staked: bool,
    pub host: bool,
    /// A player waiting to take this bot's seat after the hand.
    pub next: Option<String>,
    pub ready: bool,
    /// A bot's level (0 easy, 1 normal, 2 hard); 0 for other seats.
    pub level: u8,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Phase {
    Waiting,
    Playing,
    Results,
    Closed,
}

#[derive(Clone, Debug, PartialEq)]
pub struct HandView {
    pub n: u32,
    pub ply: u32,
    pub turn: u8,
    /// Seconds left for the seat to move, and of how many.
    pub turn_left: f32,
    pub turn_total: f32,
    pub trick: Option<(CardSet, u8)>,
    pub passed: [bool; SEATS],
    pub finish: Vec<u8>,
    pub must_include: Option<Card>,
    pub played: CardSet,
    /// This player's own hand (empty for one waiting for a seat).
    pub mine: CardSet,
    /// The server is about to finish this player's hand for them (auto-finish).
    pub auto: bool,
    /// Seats dealt into this hand, a mask (0: not said).
    pub seated: u8,
    /// Seats sent to the bottom: cóng (no card played when 1st went out), stuck on a 2.
    pub cong: [bool; SEATS],
    pub stuck: [bool; SEATS],
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct LastMove {
    pub seat: u8,
    /// `None` for a pass.
    pub cards: Option<CardSet>,
    pub chop: bool,
    pub round_won_by: Option<u8>,
    pub finished: u8,
    pub bot: bool,
    /// An auto-finish play, made by the server for the player.
    pub auto: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ResultView {
    pub units: [i32; SEATS],
    /// Coins won or lost per seat; `None` for a seat without a stake.
    pub coins: [Option<i32>; SEATS],
    pub finish: Vec<u8>,
    pub instant: Option<u8>,
    pub aborted: bool,
    /// Every seat's cards left, shown once the hand is over (empty for an aborted hand).
    pub hands: [CardSet; SEATS],
    /// The play each seat went out with (empty for a seat that did not go out).
    pub out_with: [CardSet; SEATS],
    /// The hand's number and how many moves it took (0: not said).
    pub n: u32,
    pub plies: u32,
    /// The settlement piece by piece: places (or the payout mode's own
    /// payments), chops, left-overs; who was cóng or stuck; 1st's take
    /// doubled for going out on the 3 of spades.
    pub places: [i32; SEATS],
    pub chops: [i32; SEATS],
    pub leftovers: [i32; SEATS],
    pub cong: [bool; SEATS],
    pub stuck: [bool; SEATS],
    pub doubled: bool,
}

/// One line of the session scoreboard: a player's name, units over this
/// table's hands, and their seat now (`None`: gone).
#[derive(Clone, Debug, PartialEq)]
pub struct TallyLine {
    pub name: String,
    pub units: i32,
    pub seat: Option<u8>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct TableView {
    pub table: String,
    pub private: bool,
    pub room: usize,
    pub code: Option<String>,
    pub phase: Phase,
    /// This player's seat, or `None` (waiting for a seat, or watching).
    pub you: Option<u8>,
    pub waiting: Option<u8>,
    pub host: bool,
    /// Auto-finish is on for this player's seat (as the server keeps it).
    pub auto_finish: bool,
    /// Practice points per settlement unit the host chose (0: not said).
    pub points: u32,
    /// Tiến lên rule options (`cards::tien_len::Rules::bits`): the hand's
    /// while it is dealt; otherwise (waiting, results) the next hand's, which
    /// the host's rules sheet edits.
    pub rules: u32,
    /// The options the last hand was played by (for its results).
    pub hand_rules: u32,
    /// The session scoreboard.
    pub tally: Vec<TallyLine>,
    /// Seconds until the next hand starts, when the table says.
    pub starts_in: Option<f32>,
    pub seats: [SeatView; SEATS],
    pub hand: Option<HandView>,
    pub last: Option<LastMove>,
    pub result: Option<ResultView>,
    /// Coins: the table plays for stakes, coins per unit, this player's stake this hand (0: none), and why none.
    pub stakes_on: bool,
    pub unit: u32,
    pub stake: u32,
    pub no_stake: Option<String>,
}

fn seat_of(v: Option<i64>) -> Option<u8> {
    v.filter(|s| (0..SEATS as i64).contains(s)).map(|s| s as u8)
}

fn room_index(s: &str) -> usize {
    match s {
        "standard" => 1,
        "masters" => 2,
        _ => 0,
    }
}

impl TableView {
    /// Seats with a player or a bot: who a hand would be dealt to (a
    /// private room starts with two or more).
    pub fn players(&self) -> usize {
        self.seats.iter().filter(|x| x.kind != SeatKind::Empty).count()
    }

    /// Reads a "state" message; `None` for any other message.
    pub fn parse(text: &str) -> Option<TableView> {
        let f = Fields::parse(text);
        if f.str("t") != Some("state") {
            return None;
        }
        let seats = std::array::from_fn(|i| {
            let k = |s: &str| format!("seats.{i}.{s}");
            SeatView {
                kind: match f.str(&k("kind")) {
                    Some("human") => SeatKind::Human,
                    Some("bot") => SeatKind::Bot,
                    _ => SeatKind::Empty,
                },
                name: crate::common::clean_nickname(f.str(&k("name")).unwrap_or("")),
                connected: f.flag(&k("connected")),
                away: f.flag(&k("away")),
                cards: f.int(&k("cards")).unwrap_or(0).clamp(0, 13) as usize,
                staked: f.flag(&k("staked")),
                host: f.flag(&k("host")),
                next: f.str(&k("next")).map(crate::common::clean_nickname),
                ready: f.flag(&k("ready")),
                level: f.int(&k("level")).unwrap_or(0).clamp(0, 2) as u8,
            }
        });
        let hand = f.int("hand.n").map(|n| HandView {
            n: n.max(0) as u32,
            ply: f.int("hand.ply").unwrap_or(0).max(0) as u32,
            turn: seat_of(f.int("hand.turn")).unwrap_or(0),
            turn_left: (f.num("hand.turnLeft").unwrap_or(0.0) / 1000.0) as f32,
            turn_total: (f.num("hand.turnTotal").unwrap_or(0.0) / 1000.0) as f32,
            trick: seat_of(f.int("hand.trick.by")).map(|by| (f.cards("hand.trick.cards"), by)),
            passed: std::array::from_fn(|i| f.flag(&format!("hand.passed.{i}"))),
            finish: (0..SEATS).filter_map(|i| seat_of(f.int(&format!("hand.finish.{i}")))).collect(),
            must_include: f.int("hand.mustInclude").filter(|c| (0..52).contains(c)).map(|c| Card(c as u8)),
            played: f.cards("hand.played"),
            mine: f.cards("hand.mine"),
            auto: f.flag("hand.auto"),
            seated: f.int("hand.seated").unwrap_or(0).clamp(0, 15) as u8,
            cong: std::array::from_fn(|i| f.flag(&format!("hand.cong.{i}"))),
            stuck: std::array::from_fn(|i| f.flag(&format!("hand.stuck.{i}"))),
        });
        let last = seat_of(f.int("last.seat")).map(|seat| {
            let mv = f.num("last.move").unwrap_or(-1.0);
            LastMove {
                seat,
                cards: (mv >= 0.0).then(|| f.cards("last.move")),
                chop: f.flag("last.chop"),
                round_won_by: seat_of(f.int("last.round")),
                finished: f.int("last.finished").unwrap_or(0).clamp(0, 4) as u8,
                bot: f.flag("last.bot"),
                auto: f.flag("last.auto"),
            }
        });
        let result = f.str("result.units.0").map(|_| ResultView {
            units: std::array::from_fn(|i| f.int(&format!("result.units.{i}")).unwrap_or(0) as i32),
            coins: std::array::from_fn(|i| f.int(&format!("result.coins.{i}")).map(|c| c as i32)),
            finish: (0..SEATS).filter_map(|i| seat_of(f.int(&format!("result.finish.{i}")))).collect(),
            instant: seat_of(f.int("result.instant.seat")),
            aborted: f.str("result.aborted").is_some(),
            hands: std::array::from_fn(|i| f.cards(&format!("result.hands.{i}"))),
            out_with: std::array::from_fn(|i| f.cards(&format!("result.outWith.{i}"))),
            n: f.int("result.n").unwrap_or(0).clamp(0, u32::MAX as i64) as u32,
            plies: f.int("result.plies").unwrap_or(0).clamp(0, 10_000) as u32,
            places: std::array::from_fn(|i| f.int(&format!("result.breakdown.places.{i}")).unwrap_or(0).clamp(-9999, 9999) as i32),
            chops: std::array::from_fn(|i| f.int(&format!("result.breakdown.chops.{i}")).unwrap_or(0).clamp(-9999, 9999) as i32),
            leftovers: std::array::from_fn(|i| f.int(&format!("result.breakdown.leftovers.{i}")).unwrap_or(0).clamp(-9999, 9999) as i32),
            cong: std::array::from_fn(|i| f.flag(&format!("result.breakdown.cong.{i}"))),
            stuck: std::array::from_fn(|i| f.flag(&format!("result.breakdown.stuck.{i}"))),
            doubled: f.flag("result.breakdown.doubled"),
        });
        let tally = (0..8)
            .map_while(|i| {
                let name = f.str(&format!("tally.{i}.name"))?;
                Some(TallyLine {
                    name: crate::common::clean_nickname(name),
                    units: f.int(&format!("tally.{i}.units")).unwrap_or(0).clamp(-99_999, 99_999) as i32,
                    seat: seat_of(f.int(&format!("tally.{i}.seat"))),
                })
            })
            .collect();
        Some(TableView {
            table: f.str("table").unwrap_or("").to_string(),
            private: f.str("kind") == Some("private"),
            room: room_index(f.str("room").unwrap_or("")),
            code: f.str("code").map(str::to_string),
            phase: match f.str("phase") {
                Some("playing") => Phase::Playing,
                Some("results") => Phase::Results,
                Some("closed") => Phase::Closed,
                _ => Phase::Waiting,
            },
            you: seat_of(f.int("you")),
            waiting: seat_of(f.int("waiting")),
            host: f.flag("host"),
            auto_finish: f.flag("autoFinish"),
            points: f.int("practice.points").unwrap_or(0).clamp(0, 1000) as u32,
            rules: f.int("rules").filter(|r| (0..96).contains(r)).unwrap_or(cards::tien_len::Rules::default().bits() as i64) as u32,
            hand_rules: f.int("handRules").filter(|r| (0..96).contains(r)).or(f.int("rules").filter(|r| (0..96).contains(r))).unwrap_or(cards::tien_len::Rules::default().bits() as i64) as u32,
            tally,
            starts_in: f.num("startsIn").map(|ms| (ms / 1000.0) as f32),
            seats,
            hand,
            last,
            result,
            stakes_on: f.flag("stake.on"),
            unit: f.int("stake.unit").unwrap_or(0).max(0) as u32,
            stake: f.int("stake.mine").unwrap_or(0).max(0) as u32,
            no_stake: f.str("stake.reason").map(str::to_string),
        })
    }

    /// The seat this page is drawn from (its own; or the one it waits for).
    pub fn me(&self) -> u8 {
        self.you.or(self.waiting).unwrap_or(0)
    }
}

/// A reaction from the table: `(seat, which)`.
#[cfg(test)]
pub fn parse_reaction(text: &str) -> Option<(u8, u8)> {
    let f = Fields::parse(text);
    if f.str("t") != Some("react") {
        return None;
    }
    let id = f.int("id").filter(|i| (0..REACTIONS as i64).contains(i))? as u8;
    Some((seat_of(f.int("seat"))?, id))
}

/// A refusal from the table: its reason.
pub fn parse_refusal(text: &str) -> Option<proto::Refusal<'_>> {
    let f = Fields::parse(text);
    (f.str("t") == Some("refused")).then(|| f.str("reason").unwrap_or("").into())
}

/// A refusal that is no error to show: the table already did it, or it is
/// not the moment (a second PLAY AGAIN, the same option sent again).
pub fn harmless_refusal(reason: proto::Refusal) -> bool {
    matches!(reason, proto::Refusal::Already | proto::Refusal::NotNow)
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
            Ok(C::TablesFull) => S::TlErrTablesFull,
            Ok(C::TableClosed | C::TooMany | C::TooLarge) => S::TlErrClosed,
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
                R::TablesFull => S::TlErrTablesFull,
                _ => S::TlErrOther,
            },
        },
    })
}

pub use proto::{PRACTICE_POINTS, PRACTICE_POKER, REACTIONS};

/// The JSON for a play, a pass, a reaction...
pub fn play_json(cards: CardSet, ply: u32) -> String {
    format!("{{\"t\":\"play\",\"cards\":{},\"ply\":{ply}}}", cards.0)
}

pub fn pass_json(ply: u32) -> String {
    format!("{{\"t\":\"pass\",\"ply\":{ply}}}")
}

pub fn react_json(id: u8) -> String {
    format!("{{\"t\":\"react\",\"id\":{id}}}")
}

/// The host's Tiến lên rule options (`Rules::bits`).
pub fn rules_json(bits: u32) -> String {
    format!("{{\"t\":\"rules\",\"rules\":{bits}}}")
}

/// The host sets up a seat of a private room: a bot of `level` (0 easy,
/// 1 normal, 2 hard), or none (`None`: the seat is left empty).
pub fn seat_json(seat: u8, level: Option<u8>) -> String {
    format!("{{\"t\":\"seat\",\"seat\":{seat},\"bot\":{}}}", level.map_or(-1, i32::from))
}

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
        fn send(&mut self, json: &str) {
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
        fn enter_code(&mut self, poker: bool) {
            let mut c = self.borrow_mut();
            c.codes_asked += 1;
            c.poker_code = Some(poker);
            let closed = ((c.prompts >> 2) + 1) * 4;
            c.prompts = closed;
            match c.code.clone() {
                Some(code) if code.len() == 8 => {
                    c.prompts = closed + 1;
                    c.joins.push((Join::Code, format!("{}{code}", if poker { "poker:" } else { "" })));
                    c.status = Some(Status::Joining);
                }
                Some(_) => c.prompts = closed + 2,
                None => {}
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const STATE: &str = "t=state\ntable=r-ABCDEFGH\nkind=private\nroom=standard\ncode=ABCDEFGH\nphase=playing\nyou=2\nwaiting=-1\nhost=true\n\
seats.0.kind=bot\nseats.0.name=ECHO\nseats.0.connected=true\nseats.0.away=false\nseats.0.cards=12\n\
seats.1.kind=human\nseats.1.name=Lan\nseats.1.connected=false\nseats.1.away=true\nseats.1.cards=13\n\
seats.2.kind=human\nseats.2.name=Minh\nseats.2.connected=true\nseats.2.cards=13\nseats.2.host=true\n\
seats.3.kind=bot\nseats.3.name=VOLT\nseats.3.cards=13\n\
hand.n=1\nhand.ply=1\nhand.turn=1\nhand.turnLeft=1500\nhand.turnTotal=1500\nhand.trick.cards=1\nhand.trick.by=0\nhand.trick.kind=single\n\
hand.passed.0=false\nhand.passed.1=false\nhand.passed.2=false\nhand.passed.3=false\nhand.played=1\nhand.mine=4503599627370494\n\
last.seat=0\nlast.move=1\nlast.chop=false\nlast.round=-1\nlast.finished=0\nlast.bot=true\n\
stake.on=false\nstake.unit=10\nstake.hold=100\nstake.mine=0";

    #[test]
    fn an_asked_code_is_answered_or_cancelled_by_the_prompt_alone() {
        use fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        let conn = Rc::new(RefCell::new(FakeConn { status: Some(Status::Joining), ..FakeConn::default() }));
        let mut c: Box<dyn Conn> = Box::new(conn.clone());
        let waiting = Asked(conn.borrow().prompts);
        assert_eq!(waiting.answer(c.as_ref(), 0.0), None, "no prompt closed yet");
        assert_eq!(waiting.answer(c.as_ref(), SETTLE + 0.1), Some(Answer::Joined), "an older page: back to the connection's status");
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
    fn a_state_message_reads_into_a_view() {
        let v = TableView::parse(STATE).unwrap();
        assert_eq!(v.table, "r-ABCDEFGH");
        assert!(v.private && v.host);
        assert_eq!(v.room, 1);
        assert_eq!(v.phase, Phase::Playing);
        assert_eq!(v.you, Some(2));
        assert_eq!(v.waiting, None);
        assert_eq!(v.seats[1].name, "Lan");
        assert!(v.seats[1].away && !v.seats[1].connected);
        assert_eq!(v.seats[0].kind, SeatKind::Bot);
        let h = v.hand.unwrap();
        assert_eq!(h.turn, 1);
        assert_eq!(h.trick, Some((CardSet(1), 0)));
        assert_eq!(h.mine, CardSet((1u64 << 52) - 2));
        assert!((h.turn_left - 1.5).abs() < 1e-6);
        let last = v.last.unwrap();
        assert_eq!(last.cards, Some(CardSet(1)));
        assert_eq!(last.round_won_by, None);
        assert!(!v.stakes_on);
        assert_eq!(v.unit, 10);
    }

    #[test]
    fn other_messages_and_bad_values_are_refused_or_cleaned() {
        assert!(TableView::parse("t=react\nseat=1\nid=2").is_none());
        assert_eq!(parse_reaction("t=react\nseat=1\nid=2"), Some((1, 2)));
        assert_eq!(parse_reaction("t=react\nseat=9\nid=2"), None);
        assert_eq!(parse_reaction("t=react\nseat=1\nid=99"), None);
        assert_eq!(parse_refusal("t=refused\nreason=stale"), Some(proto::Refusal::Stale));
        assert!(harmless_refusal("already".into()) && harmless_refusal("not_now".into()) && !harmless_refusal("busy".into()));
        let v = TableView::parse("t=state\nyou=7\nhand.n=1\nhand.mine=1.5\nhand.turn=-3\nseats.0.cards=99").unwrap();
        assert_eq!(v.you, None);
        let h = v.hand.unwrap();
        assert_eq!(h.mine, CardSet::EMPTY);
        assert_eq!(h.turn, 0);
        assert_eq!(v.seats[0].cards, 13);
    }

    #[test]
    fn moves_are_written_as_the_server_reads_them() {
        assert_eq!(play_json(CardSet(5), 3), "{\"t\":\"play\",\"cards\":5,\"ply\":3}");
        assert_eq!(pass_json(4), "{\"t\":\"pass\",\"ply\":4}");
        assert_eq!(react_json(7), "{\"t\":\"react\",\"id\":7}");
    }

    #[test]
    fn the_wire_carries_every_chip_the_poker_rules_allow() {
        assert_eq!(proto::POKER_MAX_CHIPS, cards::poker::MAX_STACK);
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
            (proto::CLOSE_TOO_MANY, S::TlErrClosed),
            (proto::CLOSE_TOO_LARGE, S::TlErrClosed),
            (proto::CLOSE_NO_TABLE, S::TlErrOther),
            (4007, S::TlErrOther),
            (4010, S::TlErrOther),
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
            ("tables_full", S::TlErrTablesFull),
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
}
