use crate::{clean_nickname, Fields};
use alloc::string::String;
use alloc::vec::Vec;

/// Who sits in a seat.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub enum SeatKind {
    #[default]
    Empty,
    Human,
    Bot,
}

/// A seat as a table's `state` message shows it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct SeatView {
    pub kind: SeatKind,
    pub name: String,
    pub connected: bool,
    pub away: bool,
    /// Cards in hand at Tiến lên, 0 to 13; 0 where the table does not say.
    pub cards: usize,
    pub staked: bool,
    pub host: bool,
    /// A player waiting to take this bot's seat after the hand.
    pub next: Option<String>,
    pub ready: bool,
    /// A bot's level (0 easy, 1 normal, 2 hard); 0 for other seats.
    pub level: u8,
}

/// Where a table is: waiting for a hand, playing one, showing its results,
/// or closed.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Phase {
    Waiting,
    Playing,
    Results,
    Closed,
}

/// What a card table's `state` message says whatever the game: the table,
/// this player's place at it, the seats and the stakes. A game's view holds
/// it next to its own part ([`TienLenView`](crate::TienLenView)).
#[derive(Clone, Debug, PartialEq)]
pub struct TableView {
    /// The table's id (`table`).
    pub id: String,
    pub private: bool,
    /// The room: 0 beginner (or not said), 1 standard, 2 masters.
    pub room: usize,
    pub code: Option<String>,
    pub phase: Phase,
    /// This player's seat, or `None` (waiting for a seat, or watching).
    pub you: Option<u8>,
    pub waiting: Option<u8>,
    pub host: bool,
    /// Seconds until the next hand starts, when the table says.
    pub starts_in: Option<f32>,
    /// Every seat of the game, in order.
    pub seats: Vec<SeatView>,
    /// Coins: the table plays for stakes, coins per unit, this player's stake this hand (0: none), and why none.
    pub stakes_on: bool,
    pub unit: u32,
    pub stake: u32,
    pub no_stake: Option<String>,
}

impl TableView {
    /// Reads what every game's `state` message shares, for a game of `seats`
    /// seats (at most 255, so that every seat is a `u8`); `None` for any
    /// other message.
    #[inline]
    pub fn from_fields(f: &Fields, seats: u8) -> Option<TableView> {
        if f.str("t") != Some("state") {
            return None;
        }
        let seats = usize::from(seats);
        let seat = |i: usize, field: &str| key("seats.", i, field);
        Some(TableView {
            id: String::from(f.str("table").unwrap_or("")),
            private: f.str("kind") == Some("private"),
            room: match f.str("room") {
                Some("standard") => 1,
                Some("masters") => 2,
                _ => 0,
            },
            code: f.str("code").map(String::from),
            phase: match f.str("phase") {
                Some("playing") => Phase::Playing,
                Some("results") => Phase::Results,
                Some("closed") => Phase::Closed,
                _ => Phase::Waiting,
            },
            you: seat_of(f.int("you"), seats),
            waiting: seat_of(f.int("waiting"), seats),
            host: f.flag("host"),
            starts_in: f.num("startsIn").map(|ms| (ms / 1000.0) as f32),
            seats: (0..seats)
                .map(|i| SeatView {
                    kind: match f.str(&seat(i, ".kind")) {
                        Some("human") => SeatKind::Human,
                        Some("bot") => SeatKind::Bot,
                        _ => SeatKind::Empty,
                    },
                    name: clean_nickname(f.str(&seat(i, ".name")).unwrap_or("")),
                    connected: f.flag(&seat(i, ".connected")),
                    away: f.flag(&seat(i, ".away")),
                    cards: f.int(&seat(i, ".cards")).unwrap_or(0).clamp(0, 13) as usize,
                    staked: f.flag(&seat(i, ".staked")),
                    host: f.flag(&seat(i, ".host")),
                    next: f.str(&seat(i, ".next")).map(clean_nickname),
                    ready: f.flag(&seat(i, ".ready")),
                    level: f.int(&seat(i, ".level")).unwrap_or(0).clamp(0, 2) as u8,
                })
                .collect(),
            stakes_on: f.flag("stake.on"),
            unit: f.int("stake.unit").unwrap_or(0).max(0) as u32,
            stake: f.int("stake.mine").unwrap_or(0).max(0) as u32,
            no_stake: f.str("stake.reason").map(String::from),
        })
    }

    /// Seats with a player or a bot: who a hand would be dealt to (a
    /// private room starts with two or more).
    #[inline]
    pub fn players(&self) -> usize {
        self.seats.iter().filter(|x| x.kind != SeatKind::Empty).count()
    }

    /// The seat this page is drawn from (its own; or the one it waits for).
    #[inline]
    pub fn me(&self) -> u8 {
        self.you.or(self.waiting).unwrap_or(0)
    }
}

#[inline]
pub(crate) fn seat_of(v: Option<i64>, seats: usize) -> Option<u8> {
    v.and_then(|s| u8::try_from(s).ok()).filter(|&s| usize::from(s) < seats)
}

#[inline]
pub(crate) fn key(prefix: &str, i: usize, rest: &str) -> String {
    let mut k = String::from(prefix);
    push_index(&mut k, i);
    k.push_str(rest);
    k
}

#[inline]
fn push_index(k: &mut String, i: usize) {
    if i >= 10 {
        push_index(k, i / 10);
    }
    k.push(char::from(b'0' + (i % 10) as u8));
}

#[cfg(test)]
mod tests {
    use super::{key, seat_of};

    #[test]
    fn a_seat_is_one_of_the_game_s_and_fits_a_u8() {
        assert_eq!([-1, 0, 3, 4].map(|s| seat_of(Some(s), 4)), [None, Some(0), Some(3), None]);
        assert_eq!([255, 256, 299].map(|s| seat_of(Some(s), 300)), [Some(255), None, None]);
        assert_eq!(seat_of(None, 4), None);
    }

    #[test]
    fn keys_write_every_index() {
        assert_eq!((key("seats.", 0, ".kind"), key("hand.passed.", 3, ""), key("tally.", 10, ".name")), ("seats.0.kind".into(), "hand.passed.3".into(), "tally.10.name".into()));
        assert_eq!(key("", 1234567890, "."), "1234567890.");
    }
}
