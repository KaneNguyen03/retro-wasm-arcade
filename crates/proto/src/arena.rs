use crate::client_msg::{digits, json_string, key, number};
use crate::Fields;
use crate::view::key as nth;
use alloc::string::String;
use alloc::vec::Vec;

/// The bomb arena online (`docs/adr/0011`, `docs/game-services.md`): what
/// its room, its clients and the platform agree on. The simulation's own
/// numbers are `crates/arena`'s; `crates/core/tests/arena.rs` holds these
/// to them.
pub const ARENA_SEATS: usize = 4;
pub const ARENA_TICK_MS: u32 = 50;
pub const ARENA_ROUND_TICKS: u32 = 2_400;
/// The send window: a client's messages with codes are at least this many
/// ticks apart, with a code for each of them, and the room plays them one a
/// tick from the message's arrival. A change after a quiet window goes out on
/// its own tick ([`ArenaSender`]); one inside a window waits for its end,
/// 150 ms at most, besides the trip to the room and back
/// (`docs/game-services.md`, "The registered round").
pub const ARENA_SEND_WINDOW: usize = 4;
/// A client reports the hash of its state every this many ticks, and once
/// when the round ends.
pub const ARENA_HASH_EVERY: u32 = 100;
/// The messages a room takes from one seat in a round: the window's own
/// ceiling, one a window, so it never binds an honest client however a
/// person plays. Cloudflare counts every incoming message, used or not, so
/// the cap bounds requests only because the room enforces it: it closes a
/// seat's socket on a message past its cap, but for the one message of the
/// round's end ([`ArenaSender::end`]), and limits its comebacks; it
/// paces a seat to one message a window (a message's codes start no sooner
/// than one window after the previous message's started, so a client that
/// sends more often gains no lead); and past the cap it plays the
/// seat's code 0, not its last code, since a held direction walks a robot
/// onto floor that is switched off. Over 3,000 rounds of the bots a seat
/// sends 459 at most (`crates/core/tests/arena.rs`).
pub const ARENA_SEAT_MESSAGES: u32 = ARENA_ROUND_TICKS / ARENA_SEND_WINDOW as u32;
/// A round's other requests to its room: each seat's socket opened,
/// admitted and closed, its start, its hash of the round's end
/// ([`ArenaSender::end`], one message after the round that does not count
/// against the cap), and a few comebacks.
pub const ARENA_ROUND_OTHER_REQUESTS: u32 = 30;
/// The most Durable Object requests a round costs, each message counted as
/// one: what the platform holds when it opens a round, until the round's
/// result gives back what it did not use.
pub const ARENA_ROUND_REQUESTS: u32 = ARENA_SEATS as u32 * ARENA_SEAT_MESSAGES + ARENA_ROUND_OTHER_REQUESTS;
/// The longest a round keeps its room awake: the round, and ten seconds for
/// its countdown and its judge.
pub const ARENA_ROUND_AWAKE_MS: u32 = ARENA_ROUND_TICKS * ARENA_TICK_MS + 10_000;
/// A seat's score from an online round by how many seats it finished ahead
/// of; `points_for` turns it into points, with the win bonus for a first
/// place nobody shares (`arcade_core::hand_points::arena`).
pub const ARENA_BEAT_SCORE: [u32; ARENA_SEATS] = [0, 60, 150, 300];
/// The maps a round may be played on (`arena::MAPS`): a round's map is a
/// number below this.
pub const ARENA_MAPS: u8 = 6;
/// The host's pick that leaves the map to the room: when the round starts
/// the room draws one of the [`ARENA_MAPS`] from its own random numbers.
pub const ARENA_RANDOM_MAP: u8 = ARENA_MAPS;
/// The wire a page and a room speak. The page sends it with every admit
/// (`ARENA_ROOMS_PATH`, `ARENA_JOIN_PATH`, as `"v"`), and a room admits no
/// other: an older page is refused `old_page` before it sits, never left
/// to read a round it cannot draw. 2: the map in `room`, `count`, `pick`
/// and the log. 3: each seat's animal in `room`, `count` and the log, a
/// seat's choice of one ([`ArenaAnimal`]), and a speed in units a tick.
pub const ARENA_WIRE_VERSION: u8 = 3;
/// The animals a seat may play (`arena::ANIMALS`): an animal is a number
/// below this. What an animal starts with is the simulation's alone: no
/// message names a speed, a range or a count of canisters.
pub const ARENA_ANIMALS: u8 = 4;

/// A client's codes are below this: the direction it pressed last (0 to 4,
/// as `arena::Input::dir`), 5 times the one it still holds on the other
/// axis (0 for none), and 25 more when it plants. A pair on one axis, or a
/// direction held with none pressed, is no code: 26 of the 50 are codes
/// ([`arena_is_input`]). `arena::Arena::heading` turns the two directions
/// into the one it walks, on the state of that tick. An online client's
/// first direction is always the one pressed, never one resolved on its own
/// state, which is ticks behind the room's. The one held may be the page's
/// choice of the lane to turn in, made once for a turn asked: the room still
/// decides on which tick the turn opens.
pub const ARENA_INPUT_CODES: u8 = 50;
/// In a room's tick and its log, a seat's code may also be this plus a
/// bot's level (`arena::bot::LEVELS`): from this tick that bot plays the
/// seat, which has code 0 in the ticks after it...
pub const ARENA_BOT_TAKES: u8 = 50;
/// ...until this code: the person plays the seat again from this tick, with
/// no input in it.
pub const ARENA_PERSON_TAKES: u8 = 52;
/// A room's codes are below this. A code that is not one is written as 0,
/// and a message or a log that has one is not read.
pub const ARENA_TICK_CODES: u8 = 53;

fn crossed(dir: u8, also: u8) -> bool {
    let across = |d: u8| d == 3 || d == 4;
    let along = |d: u8| d == 1 || d == 2;
    (across(dir) && along(also)) || (along(dir) && across(also))
}

/// Whether `code` is a client's code: below [`ARENA_INPUT_CODES`], and the
/// direction held, if any, on the other axis from the one pressed.
#[inline]
pub fn arena_is_input(code: u8) -> bool {
    let held = code / 5 % 5;
    code < ARENA_INPUT_CODES && (held == 0 || crossed(code % 5, held))
}

/// Whether `code` is one a room's tick may hold for a seat that plays: a
/// client's code, or a bot taking the seat or the person taking it back.
#[inline]
pub fn arena_is_tick_code(code: u8) -> bool {
    arena_is_input(code) || (ARENA_BOT_TAKES..ARENA_TICK_CODES).contains(&code)
}

/// The code of one tick's input. A direction that is not one is 0, and so
/// is one held on the same axis as the one pressed.
#[inline]
pub fn arena_code(dir: u8, also: u8, plant: bool) -> u8 {
    let dir = if dir <= 4 { dir } else { 0 };
    let also = if crossed(dir, also) { also } else { 0 };
    dir + 5 * also + if plant { 25 } else { 0 }
}

/// The direction pressed last, the one still held and the plant of an
/// input's code; any other code reads as no input.
#[inline]
pub fn arena_input(code: u8) -> (u8, u8, bool) {
    if arena_is_input(code) {
        (code % 5, code / 5 % 5, code >= 25)
    } else {
        (0, 0, false)
    }
}

fn whole(text: &str) -> Option<u32> {
    let canonical = !text.is_empty() && text.len() <= 10 && text.bytes().all(|b| b.is_ascii_digit()) && (text == "0" || !text.starts_with('0'));
    canonical.then(|| text.parse().ok()).flatten()
}

fn codes_of<const N: usize>(text: &str, ok: fn(u8) -> bool) -> Option<[u8; N]> {
    let bytes = text.as_bytes();
    if bytes.len() != 2 * N {
        return None;
    }
    let mut codes = [0; N];
    for (code, pair) in codes.iter_mut().zip(bytes.chunks(2)) {
        *code = match pair {
            [tens @ b'0'..=b'9', ones @ b'0'..=b'9'] => (tens - b'0') * 10 + (ones - b'0'),
            _ => return None,
        };
        if !ok(*code) {
            return None;
        }
    }
    Some(codes)
}

fn push_codes(out: &mut String, codes: &[u8], ok: fn(u8) -> bool) {
    key(out, "i");
    out.push('"');
    for &code in codes {
        let code = if ok(code) { code } else { 0 };
        out.push(char::from(b'0' + code / 10));
        out.push(char::from(b'0' + code % 10));
    }
    out.push('"');
}

/// What a seat's client sends in a round, `{"t":"in","i":"04040424"}`: two
/// digits for each tick of its window, or none when it only reports its
/// hash, which comes as `"k"`, the ticks it has played (1 to a round's),
/// and `"h"`, its `Arena::hash` then in 16 lower-case hex digits. A message
/// that [`ArenaSender`] does not write is not read.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ArenaInput {
    pub codes: Option<[u8; ARENA_SEND_WINDOW]>,
    pub hash: Option<(u32, u64)>,
}

impl ArenaInput {
    pub fn write_json(&self, out: &mut String) {
        out.push_str("{\"t\":\"in\"");
        push_codes(out, self.codes.as_ref().map_or(&[], |c| &c[..]), arena_is_input);
        if let Some((tick, hash)) = self.hash {
            number(out, "k", tick.into());
            key(out, "h");
            out.push('"');
            out.extend((0..16).rev().map(|i| char::from(b"0123456789abcdef"[(hash >> (4 * i)) as usize & 15])));
            out.push('"');
        }
        out.push('}');
    }

    pub fn from_fields(f: &Fields) -> Option<ArenaInput> {
        let i = f.str("i")?;
        let codes = if i.is_empty() { None } else { Some(codes_of(i, arena_is_input)?) };
        let hex = |h: &str| (h.len() == 16 && h.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))).then(|| u64::from_str_radix(h, 16).ok()).flatten();
        let hash = match (f.str("k"), f.str("h")) {
            (None, None) => None,
            (Some(tick), Some(h)) => Some((whole(tick).filter(|t| (1..=ARENA_ROUND_TICKS).contains(t))?, hex(h)?)),
            _ => return None,
        };
        (codes.is_some() || hash.is_some()).then_some(ArenaInput { codes, hash })
    }
}

/// The room's packet for one tick, `{"t":"tick","n":17,"i":"00045000","r":7}`:
/// the tick, two digits for each seat's code in it and the tick's random
/// number. Every client steps its `Arena` with exactly this, and the room's
/// log is these.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ArenaTick {
    pub tick: u32,
    pub codes: [u8; ARENA_SEATS],
    pub random: u32,
}

impl ArenaTick {
    pub fn write_json(&self, out: &mut String) {
        out.push_str("{\"t\":\"tick\"");
        number(out, "n", self.tick.into());
        push_codes(out, &self.codes, arena_is_tick_code);
        number(out, "r", self.random.into());
        out.push('}');
    }

    pub fn from_fields(f: &Fields) -> Option<ArenaTick> {
        let tick = whole(f.str("n")?).filter(|n| *n < ARENA_ROUND_TICKS)?;
        Some(ArenaTick { tick, codes: codes_of(f.str("i")?, arena_is_tick_code)?, random: whole(f.str("r")?)? })
    }
}

/// What a room sends its seats besides the tick, as its `say` writes it in
/// `services/arena/src/room.ts` and [`ArenaRoomMsg::write_json`] writes
/// it: `"t"` first, then the keys in the order of the fields (the two
/// writers agree on every name without a tab, line feed, carriage return,
/// backspace or form feed). A message with a key more or one less, or a
/// value the room does not send, is not read, as far as the page's
/// flattened fields can tell.
///
/// Two numberings: a room's seat (`you`, `seats`) is the one a socket took
/// when it sat, kept while it sits, so seats can have gaps; a round's seat
/// (`index`, `players`, `ranks`, a tick's codes) is its place in the
/// round's layout: the people seated when the host's start was read, in
/// the order of their room seats, then the bots.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ArenaRoomMsg {
    /// `{"t":"room","code":"ab-12","host":true,"you":1,"seats":[{"seat":0,"name":"Lan","animal":0},{"seat":1,"name":"Minh","animal":3}],"playing":false,"map":0}`,
    /// to each seat after every seat report, after the host's pick, after a
    /// seat's choice of animal and after a round: the room's code (1 to 40
    /// of `A-Z`, `a-z`, `0-9`, `_` and `-`), whether this seat hosts, this
    /// socket's room seat, every room seat taken in order with its name (at
    /// most 24 UTF-16 units) and its animal (below [`ARENA_ANIMALS`]),
    /// whether a round runs, and the host's pick of map
    /// ([`ARENA_RANDOM_MAP`] for the room's draw).
    Room { code: String, host: bool, you: u8, seats: Vec<(u8, String, u8)>, playing: bool, map: u8 },
    /// `{"t":"step","k":100}`: the room's arena had another hash at this
    /// tick. The seat plays on.
    Step { tick: u32 },
    /// `{"t":"refused","reason":"busy"}`: the host's start began no round:
    /// `busy`, or what the platform answered `open` (`docs/game-services.md`).
    Refused { reason: String },
    /// `{"t":"count","ms":3000,"players":3,"index":1,"map":5,"animals":[0,3,1]}`,
    /// to each seat of the round: a round of `players` round seats opened
    /// on `map`, below [`ARENA_MAPS`] (the room has drawn it if the pick
    /// left it to the room), its tick 0 comes `ms` later, this socket plays
    /// round seat `index`, below `players`, and each round seat's animal
    /// from round seat 0, below [`ARENA_ANIMALS`], `players` of them.
    Count { ms: u32, players: u8, index: u8, map: u8, animals: Vec<u8> },
    /// `{"t":"over","n":1234}`: the room's arena ended the round after this
    /// many ticks.
    Over { ticks: u32 },
    /// `{"t":"void"}`: the round ends with no result.
    Void,
    /// `{"t":"end","ranks":[2,1,3]}`: each round seat's place from round
    /// seat 0, 1 the best and shared when even.
    End { ranks: Vec<u8> },
}

fn list(out: &mut String, name: &str, numbers: &[u8]) {
    key(out, name);
    out.push('[');
    for (i, n) in numbers.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        digits(out, (*n).into());
    }
    out.push(']');
}

impl ArenaRoomMsg {
    pub fn write_json(&self, out: &mut String) {
        use ArenaRoomMsg::*;
        out.push_str("{\"t\":\"");
        out.push_str(match self {
            Room { .. } => "room",
            Step { .. } => "step",
            Refused { .. } => "refused",
            Count { .. } => "count",
            Over { .. } => "over",
            Void => "void",
            End { .. } => "end",
        });
        out.push('"');
        let flag = |out: &mut String, name: &str, on: bool| {
            key(out, name);
            out.push_str(if on { "true" } else { "false" });
        };
        match self {
            Room { code, host, you, seats, playing, map } => {
                key(out, "code");
                out.push_str(&json_string(code));
                flag(out, "host", *host);
                number(out, "you", (*you).into());
                key(out, "seats");
                out.push('[');
                for (i, (seat, name, animal)) in seats.iter().enumerate() {
                    out.push_str(if i == 0 { "{\"seat\":" } else { ",{\"seat\":" });
                    digits(out, (*seat).into());
                    key(out, "name");
                    out.push_str(&json_string(name));
                    number(out, "animal", (*animal).into());
                    out.push('}');
                }
                out.push(']');
                flag(out, "playing", *playing);
                number(out, "map", (*map).into());
            }
            Step { tick } => number(out, "k", (*tick).into()),
            Refused { reason } => {
                key(out, "reason");
                out.push_str(&json_string(reason));
            }
            Count { ms, players, index, map, animals } => {
                number(out, "ms", (*ms).into());
                number(out, "players", (*players).into());
                number(out, "index", (*index).into());
                number(out, "map", (*map).into());
                list(out, "animals", animals);
            }
            Over { ticks } => number(out, "n", (*ticks).into()),
            Void => {}
            End { ranks } => list(out, "ranks", ranks),
        }
        out.push('}');
    }

    pub fn from_fields(f: &Fields) -> Option<ArenaRoomMsg> {
        use ArenaRoomMsg::*;
        let num = |k: &str, least: u32, most: u32| whole(f.str(k)?).filter(|n| (least..=most).contains(n));
        let flag = |k: &str| match f.str(k)? {
            "true" => Some(true),
            "false" => Some(false),
            _ => None,
        };
        let text = |k: &str, most: usize, ok: fn(&u8) -> bool| f.str(k).filter(|s| (1..=most).contains(&s.len()) && s.bytes().all(|b| ok(&b))).map(String::from);
        let (last, animal) = (ARENA_SEATS as u32 - 1, u32::from(ARENA_ANIMALS) - 1);
        let (msg, keys) = match f.str("t")? {
            "room" => {
                let n = f.count().saturating_sub(6) / 3;
                let seat = |i| Some((num(&nth("seats.", i, ".seat"), 0, last)? as u8, f.str(&nth("seats.", i, ".name")).filter(|s| s.encode_utf16().count() <= 24)?.into(), num(&nth("seats.", i, ".animal"), 0, animal)? as u8));
                let ascending = |s: &Vec<(u8, String, u8)>| s.windows(2).all(|w| w[0].0 < w[1].0);
                let seats = (1..=ARENA_SEATS).contains(&n).then(|| (0..n).map(seat).collect()).flatten().filter(ascending)?;
                let code = text("code", 40, |b| b.is_ascii_alphanumeric() || b"_-".contains(b))?;
                let map = num("map", 0, ARENA_RANDOM_MAP.into())? as u8;
                (Room { code, host: flag("host")?, you: num("you", 0, last)? as u8, seats, playing: flag("playing")?, map }, 6 + 3 * n)
            }
            "step" => (Step { tick: num("k", 1, ARENA_ROUND_TICKS)? }, 2),
            "refused" => (Refused { reason: text("reason", 32, |b| b.is_ascii_lowercase() || *b == b'_')? }, 2),
            "count" => {
                let players = num("players", 2, ARENA_SEATS as u32)?;
                let map = num("map", 0, u32::from(ARENA_MAPS) - 1)? as u8;
                let animals = (0..players as usize).map(|i| num(&nth("animals.", i, ""), 0, animal).map(|a| a as u8)).collect::<Option<_>>()?;
                (Count { ms: num("ms", 0, u32::MAX)?, players: players as u8, index: num("index", 0, players - 1)? as u8, map, animals }, 5 + players as usize)
            }
            "over" => (Over { ticks: num("n", 1, ARENA_ROUND_TICKS)? }, 2),
            "void" => (Void, 1),
            "end" => {
                let n = f.count().saturating_sub(1);
                let rank = |i| num(&nth("ranks.", i, ""), 1, n as u32).map(|r| r as u8);
                (End { ranks: (2..=ARENA_SEATS).contains(&n).then(|| (0..n).map(rank).collect()).flatten()? }, 1 + n)
            }
            _ => return None,
        };
        (f.count() == keys).then_some(msg)
    }
}

/// The host's start, `{"t":"start","bots":1}`: a round for the people
/// seated, in seat order, and this many bots after them, 2 to 4 seats in
/// all. What [`ArenaStart::write_json`] does not write is not read.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ArenaStart {
    pub bots: u8,
}

impl ArenaStart {
    pub fn write_json(&self, out: &mut String) {
        out.push_str("{\"t\":\"start\"");
        number(out, "bots", self.bots.into());
        out.push('}');
    }

    pub fn from_fields(f: &Fields) -> Option<ArenaStart> {
        let bots = whole(f.str("bots")?).filter(|b| *b < ARENA_SEATS as u32)?;
        (f.str("t")? == "start" && f.count() == 2).then_some(ArenaStart { bots: bots as u8 })
    }
}

/// The host's pick of map in the waiting room, `{"t":"pick","map":2}`: a
/// map below [`ARENA_MAPS`], or [`ARENA_RANDOM_MAP`]. The room keeps it
/// for its next rounds and tells every seat (`room`). What
/// [`ArenaPick::write_json`] does not write is not read.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ArenaPick {
    pub map: u8,
}

impl ArenaPick {
    pub fn write_json(&self, out: &mut String) {
        out.push_str("{\"t\":\"pick\"");
        number(out, "map", self.map.into());
        out.push('}');
    }

    pub fn from_fields(f: &Fields) -> Option<ArenaPick> {
        let map = whole(f.str("map")?).filter(|m| *m <= u32::from(ARENA_RANDOM_MAP))?;
        (f.str("t")? == "pick" && f.count() == 2).then_some(ArenaPick { map: map as u8 })
    }
}

/// A seat's choice of animal in the waiting room, `{"t":"animal","id":2}`:
/// an animal below [`ARENA_ANIMALS`]. The room keeps it for that seat's
/// next rounds and tells every seat (`room`). It names the animal only:
/// what the animal starts with is `arena::ANIMALS`, in the room's own
/// arena. What [`ArenaAnimal::write_json`] does not write is not read.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ArenaAnimal {
    pub id: u8,
}

impl ArenaAnimal {
    pub fn write_json(&self, out: &mut String) {
        out.push_str("{\"t\":\"animal\"");
        number(out, "id", self.id.into());
        out.push('}');
    }

    pub fn from_fields(f: &Fields) -> Option<ArenaAnimal> {
        let id = whole(f.str("id")?).filter(|a| *a < u32::from(ARENA_ANIMALS))?;
        (f.str("t")? == "animal" && f.count() == 2).then_some(ArenaAnimal { id: id as u8 })
    }
}

/// A client's side of the send window: one code a tick in, and out the
/// message to send. After a window with nothing sent, a change goes out on
/// its own tick, its direction held for all of the message's codes. Inside
/// the window that message opens, nothing is sent; at its end what changed
/// goes out, with a direction pressed and let go or a plant made meanwhile
/// on the message's first tick, so neither is lost. A hash to report goes
/// with the next message, or alone on the 7th tick after the last message
/// with codes at the soonest, after 6 quiet ones; alone it opens no window, so
/// a press right after it is sent at once. A round never needs more than one
/// message a window, which is its cap.
#[derive(Clone, Debug)]
pub struct ArenaSender {
    since: usize,
    missed: u8,
    held: u8,
    hash: Option<(u32, u64)>,
    sent: u32,
    cap: u32,
}

impl Default for ArenaSender {
    fn default() -> ArenaSender {
        ArenaSender::with_cap(ARENA_SEAT_MESSAGES)
    }
}

impl ArenaSender {
    /// A sender that stops after `cap` messages.
    pub fn with_cap(cap: u32) -> ArenaSender {
        ArenaSender { since: ARENA_SEND_WINDOW, missed: 0, held: 0, hash: None, sent: 0, cap }
    }

    /// A hash to report with the next message: `tick` from 1 to a round's.
    pub fn report(&mut self, tick: u32, hash: u64) {
        if (1..=ARENA_ROUND_TICKS).contains(&tick) {
            self.hash = Some((tick, hash));
        }
    }

    /// The message of the round's end, after its last tick: its hash, which
    /// counts among the round's other requests, not against the cap.
    pub fn end(&mut self, tick: u32, hash: u64) -> Option<ArenaInput> {
        (1..=ARENA_ROUND_TICKS).contains(&tick).then_some(ArenaInput { codes: None, hash: Some((tick, hash)) })
    }

    pub fn tick(&mut self, code: u8) -> Option<ArenaInput> {
        let code = if arena_is_input(code) { code } else { 0 };
        let (way, plant) = (code % 25, code.max(self.missed) >= 25);
        let missed = self.missed % 25;
        self.since = self.since.saturating_add(1);
        if self.since < ARENA_SEND_WINDOW {
            let latest = if way != 0 && way != self.held { way } else { missed };
            self.missed = latest + if plant { 25 } else { 0 };
            return None;
        }
        self.missed = 0;
        let first = if missed != 0 { missed } else { way };
        let mut codes = [way; ARENA_SEND_WINDOW];
        codes[0] = first + if plant { 25 } else { 0 };
        let changed = codes.iter().any(|c| *c != self.held);
        let alone = self.hash.is_some() && self.since >= 2 * ARENA_SEND_WINDOW - 1;
        if !(changed || alone) || self.sent >= self.cap {
            return None;
        }
        if changed {
            self.since = 0;
        }
        self.held = way;
        self.sent += 1;
        Some(ArenaInput { codes: changed.then_some(codes), hash: self.hash.take() })
    }
}

const LOG_HEAD: usize = 12;
const LOG_TICK: usize = 7;
/// The first byte of a round's log.
pub const ARENA_LOG_VERSION: u8 = 3;
/// The longest log, in bytes: a round that runs to the clock.
pub const ARENA_LOG_MAX: usize = LOG_HEAD + LOG_TICK * ARENA_ROUND_TICKS as usize;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ArenaLogError {
    Malformed,
    TooLong,
}

/// A round as its room logs it and its judge replays it: the version, the
/// seats that play (2 to 4, from seat 0), the map (below [`ARENA_MAPS`]),
/// each seat's animal in 2 bits from seat 0 (one byte, 0 for a seat that
/// does not play), the hash of the state the round is said to end in (8 bytes,
/// little-endian), then 7 bytes a tick in
/// order: the four codes in 6 bits each from seat 0, 3 bytes
/// little-endian, and the tick's random number, 4. A bot that takes a
/// seat, and the person who takes it back, are codes of their tick
/// ([`ARENA_BOT_TAKES`], [`ARENA_PERSON_TAKES`]).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ArenaLog<'a> {
    pub players: u8,
    pub map: u8,
    pub animals: [u8; ARENA_SEATS],
    pub hash: u64,
    ticks: &'a [u8],
}

impl<'a> ArenaLog<'a> {
    /// A log of no ticks, for [`ArenaLog::push`]: a round on `map` of one
    /// seat an animal of `animals`, from seat 0.
    pub fn start(map: u8, animals: &[u8]) -> Vec<u8> {
        let mut log = Vec::with_capacity(ARENA_LOG_MAX);
        let packed = animals.iter().take(ARENA_SEATS).rev().fold(0, |bits, animal| bits << 2 | (animal & 3));
        log.extend([ARENA_LOG_VERSION, animals.len().min(255) as u8, map, packed]);
        log.extend([0; 8]);
        log
    }

    pub fn push(log: &mut Vec<u8>, tick: &ArenaTick) {
        let bits = tick.codes.iter().rev().fold(0u32, |bits, &code| bits << 6 | u32::from(if arena_is_tick_code(code) { code } else { 0 }));
        log.extend(&bits.to_le_bytes()[..3]);
        log.extend(tick.random.to_le_bytes());
    }

    /// Writes the hash the round ended in. Anyone can seal a log: the hash
    /// says which round it claims to be, it does not say who wrote it. The
    /// room decides with the arena it steps itself, and no log leaves it.
    /// A log that comes back from outside the room's service binding (a
    /// client's upload, a replay kept where others can write) would need a
    /// signature as well (`docs/adr/0011`, amended 2026-12-22).
    pub fn seal(log: &mut [u8], hash: u64) {
        if let Some(slot) = log.get_mut(4..LOG_HEAD) {
            slot.copy_from_slice(&hash.to_le_bytes());
        }
    }

    /// The log, if it is one: a map there is, no code out of range, and
    /// none but 0, and no animal but 0, for a seat that does not play.
    pub fn parse(bytes: &'a [u8]) -> Result<ArenaLog<'a>, ArenaLogError> {
        if bytes.len() > ARENA_LOG_MAX {
            return Err(ArenaLogError::TooLong);
        }
        let Some((&[ARENA_LOG_VERSION, players, map, packed, hash @ ..], ticks)) = bytes.split_first_chunk::<LOG_HEAD>() else { return Err(ArenaLogError::Malformed) };
        let log = ArenaLog { players, map, animals: [0, 2, 4, 6].map(|shift| packed >> shift & 3), hash: u64::from_le_bytes(hash), ticks };
        let unseated = log.animals.iter().zip(0u8..).all(|(animal, seat)| seat < players || *animal == 0);
        let seated = |tick: ArenaTick| tick.codes.iter().zip(0u8..).all(|(code, seat)| if seat < players { arena_is_tick_code(*code) } else { *code == 0 });
        if !(2..=ARENA_SEATS as u8).contains(&players) || map >= ARENA_MAPS || !unseated || ticks.len() % LOG_TICK != 0 || !log.ticks().all(seated) {
            return Err(ArenaLogError::Malformed);
        }
        Ok(log)
    }

    pub fn ticks(&self) -> impl Iterator<Item = ArenaTick> + 'a {
        let (ticks, _) = self.ticks.as_chunks::<LOG_TICK>();
        ticks.iter().zip(0u32..).map(|(&[a, b, c, r0, r1, r2, r3], tick)| {
            let bits = u32::from_le_bytes([a, b, c, 0]);
            ArenaTick { tick, codes: [0, 6, 12, 18].map(|shift| (bits >> shift & 63) as u8), random: u32::from_le_bytes([r0, r1, r2, r3]) }
        })
    }
}
