use crate::client_msg::{key, number};
use crate::Fields;
use alloc::string::String;
use alloc::vec::Vec;

/// The bomb arena online (`docs/adr/0011`): what its room, its clients and
/// the platform agree on. The simulation's own numbers are `crates/arena`'s;
/// a test in `crates/core` holds these to them.
pub const ARENA_SEATS: usize = 4;
pub const ARENA_TICK_MS: u32 = 50;
pub const ARENA_ROUND_TICKS: u32 = 2_400;
/// The send window: a client sends at most one message every this many
/// ticks, with its input for each of them.
pub const ARENA_SEND_WINDOW: usize = 8;
/// A client reports the hash of its state every this many ticks.
pub const ARENA_HASH_EVERY: u32 = 100;
/// The messages a room takes from one seat in a round; past it the seat's
/// inputs are refused. A bot that lasts the whole round sends 270 at most
/// (`crates/core/tests/arena.rs`).
pub const ARENA_SEAT_MESSAGES: u32 = 290;
/// A round's other requests to its room: each seat's socket opened,
/// admitted and closed, its start and its last hash, and a few comebacks.
pub const ARENA_ROUND_OTHER_REQUESTS: u32 = 30;
/// The most Durable Object requests a round costs, each message counted as
/// one: what the platform counts when it opens a round.
pub const ARENA_ROUND_REQUESTS: u32 = ARENA_SEATS as u32 * ARENA_SEAT_MESSAGES + ARENA_ROUND_OTHER_REQUESTS;
/// The longest a round keeps its room awake: the round, and ten seconds for
/// its countdown and its judge.
pub const ARENA_ROUND_AWAKE_MS: u32 = ARENA_ROUND_TICKS * ARENA_TICK_MS + 10_000;
/// A seat's score from an online round by how many seats it finished ahead
/// of; `points_for` turns it into points, with the win bonus for a first
/// place nobody shares (`arcade_core::hand_points::arena`).
pub const ARENA_BEAT_SCORE: [u32; ARENA_SEATS] = [0, 60, 150, 300];

/// One tick's input of one seat as a code below 10: the direction (0 to 4,
/// as `arena::Input::dir`), and 5 more when it plants.
#[inline]
pub fn arena_code(dir: u8, plant: bool) -> u8 {
    dir.min(4) + if plant { 5 } else { 0 }
}

/// The direction and the plant of a code; a code of 10 or more reads as none.
#[inline]
pub fn arena_input(code: u8) -> (u8, bool) {
    if code < 10 { (code % 5, code >= 5) } else { (0, false) }
}

fn codes_of<const N: usize>(text: &str, most: usize) -> Option<([u8; N], usize)> {
    let mut codes = [0; N];
    if text.len() > most {
        return None;
    }
    for (code, digit) in codes.iter_mut().zip(text.bytes()) {
        *code = digit.checked_sub(b'0').filter(|c| *c < 10)?;
    }
    Some((codes, text.len()))
}

fn push_codes(out: &mut String, codes: &[u8]) {
    key(out, "i");
    out.push('"');
    out.extend(codes.iter().map(|c| char::from(b'0' + c.min(&9))));
    out.push('"');
}

/// What a seat's client sends in a round, `{"t":"in","i":"04449"}`: its
/// code for each tick since its last message, [`ARENA_SEND_WINDOW`] at
/// most, which the room plays one a tick and then holds the last. With a
/// hash report, `"k"` and `"h"`: the ticks the client has played and its
/// `Arena::hash` then, 16 hex digits.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ArenaInput {
    pub codes: [u8; ARENA_SEND_WINDOW],
    pub len: usize,
    pub hash: Option<(u32, u64)>,
}

impl ArenaInput {
    pub fn write_json(&self, out: &mut String) {
        out.push_str("{\"t\":\"in\"");
        push_codes(out, self.codes.get(..self.len).unwrap_or(&self.codes));
        if let Some((tick, hash)) = self.hash {
            number(out, "k", tick.into());
            key(out, "h");
            out.push('"');
            out.extend((0..16).rev().map(|i| char::from(b"0123456789abcdef"[(hash >> (4 * i)) as usize & 15])));
            out.push('"');
        }
        out.push('}');
    }

    /// The message read back; `None` for one no client writes.
    pub fn from_fields(f: &Fields) -> Option<ArenaInput> {
        let (codes, len) = codes_of(f.str("i")?, ARENA_SEND_WINDOW)?;
        let hash = match (f.str("k"), f.str("h")) {
            (None, None) => None,
            (Some(tick), Some(hex)) if hex.len() == 16 && !hex.starts_with('+') => Some((tick.parse().ok()?, u64::from_str_radix(hex, 16).ok()?)),
            _ => return None,
        };
        Some(ArenaInput { codes, len, hash })
    }
}

/// The room's packet for one tick, `{"t":"tick","n":17,"i":"0409","r":7}`:
/// the tick, each seat's code for it and the tick's random number. Every
/// client steps its `Arena` with exactly this, and the room's log is these.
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
        push_codes(out, &self.codes);
        number(out, "r", self.random.into());
        out.push('}');
    }

    pub fn from_fields(f: &Fields) -> Option<ArenaTick> {
        let (codes, len) = codes_of(f.str("i")?, ARENA_SEATS)?;
        let tick = f.str("n")?.parse().ok().filter(|n| *n < ARENA_ROUND_TICKS)?;
        (len == ARENA_SEATS).then_some(ArenaTick { tick, codes, random: f.str("r")?.parse().ok()? })
    }
}

/// A client's side of the send window: one code a tick in, and at the end
/// of each window the message to send, if a code in it differs from the
/// last one sent or a hash waits to be reported.
#[derive(Clone, Debug, Default)]
pub struct ArenaSender {
    window: [u8; ARENA_SEND_WINDOW],
    filled: usize,
    held: u8,
    hash: Option<(u32, u64)>,
}

impl ArenaSender {
    /// A hash to report with the next message.
    pub fn report(&mut self, tick: u32, hash: u64) {
        self.hash = Some((tick, hash));
    }

    pub fn tick(&mut self, code: u8) -> Option<ArenaInput> {
        if let Some(slot) = self.window.get_mut(self.filled) {
            *slot = code;
        }
        self.filled += 1;
        if self.filled < ARENA_SEND_WINDOW {
            return None;
        }
        self.filled = 0;
        let changed = self.window.iter().any(|c| *c != self.held);
        self.held = code;
        let hash = self.hash.take();
        let (codes, len) = if changed { (self.window, ARENA_SEND_WINDOW) } else { ([0; ARENA_SEND_WINDOW], 0) };
        (changed || hash.is_some()).then_some(ArenaInput { codes, len, hash })
    }
}

const LOG_HEAD: usize = 10;
const LOG_TICK: usize = 6;
/// The first byte of a round's log.
pub const ARENA_LOG_VERSION: u8 = 1;
/// The longest log, in bytes: a round that runs to the clock.
pub const ARENA_LOG_MAX: usize = LOG_HEAD + LOG_TICK * ARENA_ROUND_TICKS as usize;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ArenaLogError {
    Malformed,
    TooLong,
}

/// A round as its room logs it and its judge replays it: the version, the
/// seats that play (2 to 4, from seat 0), the hash of the state the round
/// is said to end in (8 bytes, little-endian), then 6 bytes a tick in
/// order: the four codes, 4 bits each from seat 0, and the tick's random
/// number, little-endian.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ArenaLog<'a> {
    pub players: u8,
    pub hash: u64,
    ticks: &'a [u8],
}

impl<'a> ArenaLog<'a> {
    /// A log of no ticks, for [`ArenaLog::push`].
    pub fn start(players: u8) -> Vec<u8> {
        let mut log = Vec::with_capacity(ARENA_LOG_MAX);
        log.extend([ARENA_LOG_VERSION, players]);
        log.extend([0; 8]);
        log
    }

    pub fn push(log: &mut Vec<u8>, tick: &ArenaTick) {
        let [a, b, c, d] = tick.codes.map(|code| code & 15);
        log.extend([a | b << 4, c | d << 4]);
        log.extend(tick.random.to_le_bytes());
    }

    /// Writes the hash the round ended in.
    pub fn seal(log: &mut [u8], hash: u64) {
        if let Some(slot) = log.get_mut(2..LOG_HEAD) {
            slot.copy_from_slice(&hash.to_le_bytes());
        }
    }

    /// The log, if it is one: no code of 10 or more, and none for a seat
    /// that does not play.
    pub fn parse(bytes: &'a [u8]) -> Result<ArenaLog<'a>, ArenaLogError> {
        if bytes.len() > ARENA_LOG_MAX {
            return Err(ArenaLogError::TooLong);
        }
        let Some((&[ARENA_LOG_VERSION, players, hash @ ..], ticks)) = bytes.split_first_chunk::<LOG_HEAD>() else { return Err(ArenaLogError::Malformed) };
        let log = ArenaLog { players, hash: u64::from_le_bytes(hash), ticks };
        let seated = |tick: ArenaTick| tick.codes.iter().zip(0u8..).all(|(code, seat)| *code < if seat < players { 10 } else { 1 });
        if !(2..=ARENA_SEATS as u8).contains(&players) || ticks.len() % LOG_TICK != 0 || !log.ticks().all(seated) {
            return Err(ArenaLogError::Malformed);
        }
        Ok(log)
    }

    pub fn ticks(&self) -> impl Iterator<Item = ArenaTick> + 'a {
        let (ticks, _) = self.ticks.as_chunks::<LOG_TICK>();
        ticks.iter().zip(0u32..).map(|(&[ab, cd, r0, r1, r2, r3], tick)| ArenaTick { tick, codes: [ab & 15, ab >> 4, cd & 15, cd >> 4], random: u32::from_le_bytes([r0, r1, r2, r3]) })
    }
}
