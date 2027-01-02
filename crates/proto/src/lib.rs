//! What the arcade's client (`src/`), server (`server/src`) and page glue
//! (`web/`) must agree on: shared constants, the points rule, the Vietnam
//! day and week ([`day_of`], [`week_of`], [`week_start`]), why a card
//! table closes a socket or refuses ([`CloseCode`], [`Refusal`]), every
//! message the client sends to a table ([`ClientMsg`]) with its one writer,
//! the one reader of what the page hands over from a table ([`Fields`]), and
//! a table's `state` read from it: what every game says ([`TableView`]),
//! then Tiến lên's part ([`TienLenView`]), Poker's ([`PokerView`]) or that
//! of a game for two ([`DuelView`]); and
//! the bomb arena online: its registered values, what a client and a room
//! send each other ([`ArenaInput`], [`ArenaTick`], the host's
//! [`ArenaStart`] and [`ArenaPick`], and the room's other messages,
//! [`ArenaRoomMsg`]) and a round's log ([`ArenaLog`]).
//!
//! The client uses this crate. `scripts/gen-proto.sh` writes the same values
//! to `server/src/gen/proto.ts` and `web/arcade_proto.js` (the example
//! `generate`), and the lint step of `scripts/check.sh` fails when those
//! files differ from what this crate generates.
#![no_std]

extern crate alloc;
#[cfg(test)]
extern crate std;

mod arena;
pub use arena::*;
mod client_msg;
pub use client_msg::{json_string, ClientMsg};
mod duel;
pub use duel::{DuelHand, DuelResult, DuelView, DUEL_SEATS};
mod fields;
pub use fields::Fields;
mod poker;
pub use poker::{PokerHand, PokerView, POKER_SEATS};
mod tien_len;
pub use tien_len::{HandView, LastMove, ResultView, TallyLine, TienLenView, TIEN_LEN_RULES, TIEN_LEN_SEATS};
mod time;
pub use time::{day_of, week_of, week_of_day, week_start, DAY_MS, VN_OFFSET_MS};
mod view;
pub use view::{Phase, SeatKind, SeatView, TableView};

use alloc::borrow::ToOwned;
use alloc::string::String;

/// Most points a score alone can give.
pub const MAX_FROM_SCORE: u32 = 50;
/// Points a win adds.
pub const WIN_BONUS: u32 = 15;
/// Points a new best score adds.
pub const BEST_BONUS: u32 = 5;

/// The rule for points: nothing for a run that scored nothing (so starting
/// and ending rounds cannot be farmed), otherwise half the square root of
/// the score, rounded down (so the games' different score scales stay
/// close), at least 1 and at most [`MAX_FROM_SCORE`], plus a bonus for a win
/// and for a new best. Whole numbers only, so every target computes the
/// same points.
pub fn points_for(score: u32, won: bool, new_best: bool) -> u32 {
    if score == 0 {
        return 0;
    }
    let mut from_score = 1;
    while from_score < MAX_FROM_SCORE && 4 * (from_score + 1) * (from_score + 1) <= score {
        from_score += 1;
    }
    from_score + if won { WIN_BONUS } else { 0 } + if new_best { BEST_BONUS } else { 0 }
}

/// Points one account can bank per day (Vietnam clock), from runs and online
/// hands together.
pub const DAILY_POINTS: u32 = 1_000;

/// The furthest the weekly board counts a player's rank: one further down is
/// told `BOARD_RANK_CAP + 1`, and the client shows "1,000+".
pub const BOARD_RANK_CAP: u32 = 1000;

/// The games that earn points, by `ArcadeGame::id`: the server keeps limits
/// for exactly these and refuses a run of any other.
pub const GAME_IDS: [&str; 8] = ["hook_miner", "link_tiles", "star_flock", "tien_len", "poker", "bomb_factory", "solitaire", "xi_dach"];

/// The hub's games that earn nothing, by `ArcadeGame::id`: the server takes no run of them.
pub const UNSCORED_GAMES: [&str; 1] = ["caro"];

/// Bomb Factory against bots: points for a bot by its level, Easy then
/// Normal. A bot gives them once when the player's own beam knocks it out
/// and once more when it goes out while the player still stands.
pub const BOMB_BOT_SCORE: [u32; 2] = [50, 100];
/// Bomb Factory's points for finishing a round, whatever happened in it.
pub const BOMB_TAKE_PART: u32 = 25;
/// The most bots a Bomb Factory round seats beside the player.
pub const BOMB_BOTS: u32 = 3;
/// The most a Bomb Factory round scores: every bot Normal, each knocked out
/// by the player's own beam while the player stands.
pub const BOMB_MAX_SCORE: u32 = BOMB_TAKE_PART + BOMB_BOTS * 2 * BOMB_BOT_SCORE[1];
/// The shortest a Bomb Factory win may last on the server's clock, and the
/// time in which a round may reach its full score. It is a judgment, set
/// far below any win seen with the shipped bots; the simulation's constants
/// give no such floor.
///
/// By the constants alone a robot can be out much sooner: by its own
/// canister from tick 48, if it stands on it, and by another robot's first
/// canister from the high 80s of ticks, if it walks into that beam while it
/// burns. Only how the shipped bots play prevents both: they never enter a
/// burning tile.
///
/// Reviewers' scans with the shipped bots, 2,400 rounds each, saw the
/// earliest bot out at tick 173 and the earliest wins between 13 and 15
/// seconds. The limit is loose against that; a run earns too few points
/// for it to matter (`docs/backend.md`).
pub const BOMB_MIN_WIN_SECONDS: u32 = 4;

/// Xếp bài (Solitaire): the most a win adds to the cards' score, less one
/// for each move. It comes with the last card home.
pub const SOLITAIRE_WIN_BONUS: u32 = 600;
/// The most a Solitaire game scores: 10 for each of the 52 cards on its
/// foundation, and the win bonus less the fewest moves any win takes, 76
/// (52 cards home, and each of the 24 stock cards drawn). The rules and the
/// score are `cards::solitaire`'s; a client test holds both constants to it.
pub const SOLITAIRE_MAX_SCORE: u32 = 52 * 10 + SOLITAIRE_WIN_BONUS - 76;
/// The shortest a Solitaire win may last on the server's clock. A judgment:
/// the shortest win the hints play in 10,000 deals takes 97 moves, a click
/// each, about 16 seconds at six clicks a second.
pub const SOLITAIRE_MIN_WIN_SECONDS: u32 = 15;

/// Xì dách against the dealer bot: the most a run scores, 10 for each of
/// its ten hands won and the chips won over the run, at most 500. The rules
/// and the score are `cards::xi_dach`'s; a client test holds these to it.
pub const XI_DACH_MAX_SCORE: u32 = 10 * 10 + 500;
/// The most a Xì dách run's score rises at once: the chips won over the
/// run, which come at its end with the last hand's 10.
pub const XI_DACH_LAST_HAND: u32 = 500 + 10;
/// The shortest a Xì dách win may last on the server's clock. From the
/// client's pacing: each of the ten hands is dealt by a tap at least 0.5 s
/// after the tap before it, and the run ends as its last hand settles, so
/// even ten hands settled at the deal take 4.5 s, and each hand played
/// rather than settled at the deal 0.5 s more. 4 s is a judgment under that
/// floor.
pub const XI_DACH_MIN_WIN_SECONDS: u32 = 4;

/// The shortest a run that scored may last on the server's clock, counted
/// from its ticket (every game's `min_seconds` in `arcade_core::GAME_RULES`).
/// The client holds a finish until its ticket is this old, and a little more.
pub const MIN_RUN_SECONDS: u32 = 2;

/// Offline Tiến lên's points for first to fourth place, before the room's
/// multiplier.
pub const TIEN_LEN_PLACE_POINTS: [u32; 4] = [300, 150, 60, 0];
/// Offline Tiến lên's points multiplier per room, lowest first.
pub const TIEN_LEN_ROOM_MULTS: [u32; 3] = [1, 2, 3];
/// Tiến lên's points for each round a seat wins, before the multiplier.
pub const TIEN_LEN_ROUND_POINTS: u32 = 20;
/// Tiến lên's points for each chop a seat makes, before the multiplier.
pub const TIEN_LEN_CHOP_POINTS: u32 = 50;

/// A Tiến lên hand's score for one seat: its place's points (`place` 1 to
/// 4; anything else, none), the rounds it won and the chops it made, times
/// the room's multiplier `mult`. Offline hands score this as they go; an
/// online hand scores it once over, at multiplier 1.
pub fn tien_len_score(place: u8, rounds: u32, chops: u32, mult: u32) -> u32 {
    let placed = (place as usize).checked_sub(1).and_then(|i| TIEN_LEN_PLACE_POINTS.get(i)).copied().unwrap_or(0);
    (placed + rounds * TIEN_LEN_ROUND_POINTS + chops * TIEN_LEN_CHOP_POINTS) * mult
}
/// The most an offline Tiến lên win at the deal (an instant win) scores:
/// first place in the top room, with no round played. The server accepts a
/// win scoring this or less before the shortest win by play.
pub const TIEN_LEN_QUICK_WIN_SCORE: u32 = TIEN_LEN_PLACE_POINTS[0] * TIEN_LEN_ROOM_MULTS[TIEN_LEN_ROOM_MULTS.len() - 1];

macro_rules! name_letters {
    () => {
        "ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖØÙÚÛÜÝÞßàáâãäåæçèéêëìíîïðñòóôõöøùúûüýþÿĂăĐđĨĩŨũƠơƯưẠạẢảẤấẦầẨẩẪẫẬậẮắẰằẲẳẴẵẶặẸẹẺẻẼẽẾếỀềỂểỄễỆệỈỉỊịỌọỎỏỐốỒồỔổỖỗỘộỚớỜờỞởỠỡỢợỤụỦủỨứỪừỬửỮữỰựỲỳỴỵỶỷỸỹ"
    };
}

macro_rules! chat_marks {
    () => {
        "·•…–"
    };
}

/// Longest nickname, in characters.
pub const NICKNAME_MAX: usize = 16;
/// Letters beyond ASCII that names, chat and UI strings may use: Latin-1 (é,
/// ë, ü, ñ, ...) and Vietnamese, in both cases. The game's fonts draw these.
pub const NAME_LETTERS: &str = name_letters!();

/// A nickname as the player may have it: NFC letters from ASCII and
/// `NAME_LETTERS`, digits, space, dot, dash and underscore; runs of spaces
/// squeezed, trimmed, at most `NICKNAME_MAX` characters. The page applies the
/// same rule (`clean` in `web/arcade_device.js`).
#[inline]
pub fn clean_nickname(raw: &str) -> String {
    let mut out = String::new();
    let mut count = 0;
    for c in raw.chars() {
        let c = if c.is_whitespace() { ' ' } else { c };
        let ok = c.is_ascii_alphanumeric() || " ._-".contains(c) || NAME_LETTERS.contains(c);
        if !ok || (c == ' ' && (out.is_empty() || out.ends_with(' '))) {
            continue;
        }
        out.push(c);
        count += 1;
        if count >= NICKNAME_MAX {
            break;
        }
    }
    out.trim_end().to_owned()
}
/// Typographic marks a chat line may use besides [`NAME_LETTERS`].
pub const CHAT_MARKS: &str = chat_marks!();
/// Everything drawn besides printable ASCII: [`NAME_LETTERS`], then
/// [`CHAT_MARKS`], then the marks only UI strings use (× ½ ¾ — −).
pub const EXTRA_CHARS: &str = concat!(name_letters!(), chat_marks!(), "×½¾—−");
/// The emoji a chat line may hold, then the card suits besides the heart:
/// one code point each, kept as they are by the server. The fonts cannot
/// draw them; the client shows each its own way.
pub const CHAT_EMOJI: &str = "🙂😊☺😀😃😄😁😆😂🤣😉😛😜😝😮😲😢😭🙁☹😞😡😠😐😎❤♥💕💖😍👍👎👏🎉🔥♠♣♦♤♡♢♧";
/// Longest chat line, in characters.
pub const CHAT_MAX_CHARS: usize = 250;

/// Preset reactions at a card table: their number.
pub const REACTIONS: usize = 8;
/// Stickers: ten faces, then four teasing phrases.
pub const STICKERS: usize = 14;
/// Things to throw across a card table.
pub const THROWABLES: usize = 7;

/// Practice amounts a private room's host may pick (never coins). Tiến lên:
/// points per settlement unit.
pub const PRACTICE_POINTS: [u32; 7] = [1, 2, 5, 10, 20, 50, 100];
/// The Tiến lên practice points of a room whose host picked none.
pub const PRACTICE_DEFAULT_POINTS: u32 = 10;
/// Poker: the practice chips each seat may start with.
pub const PRACTICE_CHIPS: [u32; 5] = [500, 1000, 2000, 5000, 10000];
/// Poker: the big blinds a host may pick, each at most a tenth of the chips.
pub const PRACTICE_BLINDS: [u32; 5] = [10, 20, 50, 100, 200];
/// Poker: the (chips, big blind) choices the page offers a host, each one
/// the server takes.
pub const PRACTICE_POKER: [(u32, u32); 5] = [(500, 10), (1000, 20), (2000, 20), (5000, 50), (10000, 100)];

/// Poker moves on the wire: this for a fold, [`POKER_CHECK`], [`POKER_CALL`],
/// or a positive "raise to" total of at most [`POKER_MAX_CHIPS`].
pub const POKER_FOLD: i32 = -1;
pub const POKER_CHECK: i32 = -2;
pub const POKER_CALL: i32 = -3;
/// The most chips at one Poker table (`cards::poker::MAX_STACK`).
pub const POKER_MAX_CHIPS: u32 = 60_000;

/// The letters and digits of a private room's code: none that look alike
/// (no 0 O 1 I L).
pub const ROOM_CODE_ALPHABET: &str = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
/// Characters in a private room's code.
pub const ROOM_CODE_LENGTH: usize = 8;

/// The sets of names and figures the property board game is played with, by their
/// page's folder. A room has one; it changes no rule.
pub const BOARD_MODES: [&str; 2] = ["pho_nghe", "dac_nhiem"];

/// Why a table ended a game for two, when its rules did not (`boards::Reason`, 0 to 2): the time of the player to move ran out.
pub const DUEL_LATE: u32 = 16;
/// The other player left, which gives the game up.
pub const DUEL_LEFT: u32 = 17;
/// The longest time a game may take was over: a draw.
pub const DUEL_LONG: u32 = 18;

/// A run's finish with its ticket in the body, `{"ticket", "score", "won", "seconds"}` (docs/backend.md, "API").
pub const RUN_FINISH_PATH: &str = "/v1/runs/finish";
/// A private room by its code in the body, `{"code", "game"?}` (docs/online-tables.md, "HTTP").
pub const TABLE_JOIN_PATH: &str = "/v1/tables/join";
/// Back to a held seat, the table's id in the body, `{"table"}` (docs/online-tables.md, "HTTP").
pub const TABLE_RESUME_PATH: &str = "/v1/tables/resume";
/// A new bomb arena room, the device key in the body, `{"key"}`; answers `{"room", "ticket", "socket"}` (docs/game-services.md, "The path of a player").
pub const ARENA_ROOMS_PATH: &str = "/v1/arena/rooms";
/// A bomb arena room by its code in the body, `{"key", "code"}`; answers as `ARENA_ROOMS_PATH`.
pub const ARENA_JOIN_PATH: &str = "/v1/arena/join";
/// The end of a bomb arena room's socket path: `ARENA_ROOMS_PATH`, `/`, the room's code, this, then `?ticket=` and the one-use ticket.
pub const ARENA_SOCKET_END: &str = "/socket";

/// Close codes of a card table's socket, in the range RFC 6455 leaves to
/// applications (<https://www.rfc-editor.org/rfc/rfc6455#section-7.4.2>).
/// This one: the socket has no seat at a live table, and the page tries
/// again.
pub const CLOSE_NO_TABLE: u16 = 4000;
/// These end the connection for good, and the page says why: another tab
/// took the seat, the table closed, the key was signed out, the host removed
/// the player, the player's hands for the day are used up, all tables are
/// full for Cloudflare's day.
pub const CLOSE_REPLACED: u16 = 4001;
pub const CLOSE_TABLE_CLOSED: u16 = 4002;
pub const CLOSE_SIGNED_OUT: u16 = 4003;
pub const CLOSE_REMOVED: u16 = 4004;
pub const CLOSE_DAILY_HANDS: u16 = 4005;
pub const CLOSE_TABLES_FULL: u16 = 4006;
/// For good too: a guest's share of the day's requests, or its address's
/// share or hands, is used up, where signing in with Google lets them play
/// on (an account linked to Google has its own and none of its address's).
pub const CLOSE_GUEST_SHARE: u16 = 4007;
/// Too many messages, or one too large: the page waits, then reconnects.
pub const CLOSE_TOO_MANY: u16 = 4008;
pub const CLOSE_TOO_LARGE: u16 = 4009;

/// Why a card table closed its socket: one of the `CLOSE_*` codes, or
/// `Unknown` with the number as it came.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum CloseCode {
    NoTable,
    Replaced,
    TableClosed,
    SignedOut,
    Removed,
    DailyHands,
    TablesFull,
    GuestShare,
    TooMany,
    TooLarge,
    Unknown(u16),
}

impl CloseCode {
    /// Every code this crate knows, in the order of their numbers.
    pub const KNOWN: [CloseCode; 10] = [
        CloseCode::NoTable,
        CloseCode::Replaced,
        CloseCode::TableClosed,
        CloseCode::SignedOut,
        CloseCode::Removed,
        CloseCode::DailyHands,
        CloseCode::TablesFull,
        CloseCode::GuestShare,
        CloseCode::TooMany,
        CloseCode::TooLarge,
    ];
}

impl From<u16> for CloseCode {
    fn from(code: u16) -> CloseCode {
        match code {
            CLOSE_NO_TABLE => CloseCode::NoTable,
            CLOSE_REPLACED => CloseCode::Replaced,
            CLOSE_TABLE_CLOSED => CloseCode::TableClosed,
            CLOSE_SIGNED_OUT => CloseCode::SignedOut,
            CLOSE_REMOVED => CloseCode::Removed,
            CLOSE_DAILY_HANDS => CloseCode::DailyHands,
            CLOSE_TABLES_FULL => CloseCode::TablesFull,
            CLOSE_GUEST_SHARE => CloseCode::GuestShare,
            CLOSE_TOO_MANY => CloseCode::TooMany,
            CLOSE_TOO_LARGE => CloseCode::TooLarge,
            other => CloseCode::Unknown(other),
        }
    }
}

impl From<CloseCode> for u16 {
    fn from(code: CloseCode) -> u16 {
        match code {
            CloseCode::NoTable => CLOSE_NO_TABLE,
            CloseCode::Replaced => CLOSE_REPLACED,
            CloseCode::TableClosed => CLOSE_TABLE_CLOSED,
            CloseCode::SignedOut => CLOSE_SIGNED_OUT,
            CloseCode::Removed => CLOSE_REMOVED,
            CloseCode::DailyHands => CLOSE_DAILY_HANDS,
            CloseCode::TablesFull => CLOSE_TABLES_FULL,
            CloseCode::GuestShare => CLOSE_GUEST_SHARE,
            CloseCode::TooMany => CLOSE_TOO_MANY,
            CloseCode::TooLarge => CLOSE_TOO_LARGE,
            CloseCode::Unknown(other) => other,
        }
    }
}

macro_rules! refusals {
    ($($variant:ident = $wire:literal,)*) => {
        /// Why the server said no: every `reason` of a refused table message
        /// (the card rules of both games, then the table), and the `error`s
        /// of a refused join that the client tells apart. The join route's
        /// other errors (`bad_room`, `bad_json`, `no_code`, ...) and any
        /// other text are `Unknown`, as they came. `bad_request`,
        /// `room_exists`, `bad_ticket` and `expected_websocket` never reach
        /// the page; they stay for the server's side.
        #[derive(Clone, Copy, PartialEq, Eq, Debug)]
        pub enum Refusal<'a> {
            $($variant,)*
            Unknown(&'a str),
        }

        impl Refusal<'static> {
            /// Every reason this crate knows.
            pub const KNOWN: &'static [Refusal<'static>] = &[$(Refusal::$variant),*];
        }

        impl<'a> From<&'a str> for Refusal<'a> {
            fn from(wire: &'a str) -> Refusal<'a> {
                match wire {
                    $($wire => Refusal::$variant,)*
                    other => Refusal::Unknown(other),
                }
            }
        }

        impl<'a> From<Refusal<'a>> for &'a str {
            fn from(refusal: Refusal<'a>) -> &'a str {
                match refusal {
                    $(Refusal::$variant => $wire,)*
                    Refusal::Unknown(other) => other,
                }
            }
        }
    };
}

refusals! {
    HandOver = "hand_over",
    NotYourTurn = "not_your_turn",
    NotInHand = "not_in_hand",
    NotACombination = "not_a_combination",
    MustIncludeLowest = "must_include_lowest",
    DoesNotBeat = "does_not_beat",
    CannotPassLead = "cannot_pass_lead",
    NoFinishOnTwos = "no_finish_on_twos",
    NoTable = "no_table",
    BadInput = "bad_input",
    CannotCheck = "cannot_check",
    NothingToCall = "nothing_to_call",
    BadRaise = "bad_raise",
    RaiseNotOpen = "raise_not_open",
    Refused = "refused",
    Already = "already",
    Busy = "busy",
    NotPlaying = "not_playing",
    Stale = "stale",
    NotHost = "not_host",
    NotNow = "not_now",
    TooFew = "too_few",
    BadSeat = "bad_seat",
    BadReaction = "bad_reaction",
    TooSoon = "too_soon",
    ChatPrivateOnly = "chat_private_only",
    ChatOff = "chat_off",
    NotSeated = "not_seated",
    Empty = "empty",
    TooLong = "too_long",
    EmojiUnsupported = "emoji_unsupported",
    FunOff = "fun_off",
    TableFull = "table_full",
    TooManyTables = "too_many_tables",
    TooManyRooms = "too_many_rooms",
    NotFound = "not_found",
    BadRequest = "bad_request",
    UnknownRoom = "unknown_room",
    RoomExists = "room_exists",
    WrongGame = "wrong_game",
    Removed = "removed",
    BadTicket = "bad_ticket",
    KeyRevoked = "key_revoked",
    ExpectedWebsocket = "expected_websocket",
    RateLimited = "rate_limited",
    DailyHands = "daily_hands",
    GuestShare = "guest_share",
    TablesFull = "tables_full",
    TooFast = "too_fast",
    DailyLimit = "daily_limit",
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::vec::Vec;

    fn with_floats(score: u32) -> u32 {
        if score == 0 {
            return 0;
        }
        ((score as f64).sqrt() / 2.0).floor().clamp(1.0, MAX_FROM_SCORE as f64) as u32
    }

    #[test]
    fn points_grow_with_score_and_stay_capped() {
        let mut last = 0;
        for score in [0, 1, 4, 100, 900, 2_500, 10_000, 1_000_000, u32::MAX] {
            let p = points_for(score, false, false);
            assert!(p >= last, "{score}: {p} < {last}");
            last = p;
        }
        assert_eq!(points_for(1, false, false), 1);
        assert_eq!(points_for(u32::MAX, false, false), MAX_FROM_SCORE);
        assert_eq!(points_for(400, false, false), 10);
    }

    #[test]
    fn a_round_that_scores_nothing_earns_nothing() {
        assert_eq!(points_for(0, false, false), 0);
        assert_eq!(points_for(0, true, true), 0);
        assert!((0..10).map(|_| points_for(0, false, false)).sum::<u32>() < points_for(1, false, false));
    }

    #[test]
    fn a_win_and_a_new_best_add_their_bonus() {
        for score in [1, 400, u32::MAX] {
            let plain = points_for(score, false, false);
            assert_eq!(points_for(score, true, false), plain + WIN_BONUS);
            assert_eq!(points_for(score, false, true), plain + BEST_BONUS);
            assert_eq!(points_for(score, true, true), plain + WIN_BONUS + BEST_BONUS);
        }
    }

    #[test]
    fn whole_numbers_give_the_points_the_square_root_gave() {
        for score in 0..=1_000_000 {
            assert_eq!(points_for(score, false, false), with_floats(score), "{score}");
        }
        for half_root in 1..=32_767u32 {
            let edge = 4 * half_root * half_root;
            for score in [edge - 1, edge, edge + 1] {
                assert_eq!(points_for(score, false, false), with_floats(score), "{score}");
            }
        }
        for score in (0..=u32::MAX).step_by(65_521).chain([u32::MAX]) {
            assert_eq!(points_for(score, false, false), with_floats(score), "{score}");
        }
    }

    #[test]
    fn the_drawn_letters_are_the_name_letters_the_chat_marks_then_the_ui_marks() {
        assert_eq!(EXTRA_CHARS.strip_prefix(NAME_LETTERS).and_then(|rest| rest.strip_prefix(CHAT_MARKS)), Some("×½¾—−"));
        let letters: Vec<char> = EXTRA_CHARS.chars().collect();
        for (i, c) in letters.iter().enumerate() {
            assert!(!c.is_ascii() && !letters[..i].contains(c), "{c}");
        }
    }

    #[test]
    fn chat_emoji_are_single_code_points_apart_from_the_drawn_letters() {
        let emoji: Vec<char> = CHAT_EMOJI.chars().collect();
        assert_eq!(emoji.len(), 42);
        for (i, c) in emoji.iter().enumerate() {
            let n = *c as u32;
            let joiner = matches!(n, 0xFE00..=0xFE0F | 0x1F3FB..=0x1F3FF | 0x200D | 0x1F1E6..=0x1F1FF | 0x20E3 | 0xE0000..=0xE007F);
            assert!(!c.is_ascii() && !EXTRA_CHARS.contains(*c) && !joiner && !emoji[..i].contains(c), "{c}");
        }
    }

    #[test]
    fn a_room_code_has_no_look_alike_letters() {
        let letters: Vec<char> = ROOM_CODE_ALPHABET.chars().collect();
        assert_eq!(letters.len(), 31);
        for (i, c) in letters.iter().enumerate() {
            assert!((c.is_ascii_digit() || c.is_ascii_uppercase()) && !"0O1IL".contains(*c) && !letters[..i].contains(c), "{c}");
        }
    }

    #[test]
    fn practice_amounts_rise_and_fit_a_poker_table() {
        assert!(PRACTICE_POINTS.windows(2).all(|w| w[0] < w[1]) && PRACTICE_POINTS.contains(&PRACTICE_DEFAULT_POINTS));
        assert!(PRACTICE_CHIPS.windows(2).all(|w| w[0] < w[1]) && PRACTICE_BLINDS.windows(2).all(|w| w[0] < w[1]));
        assert!(6 * PRACTICE_CHIPS[4] <= POKER_MAX_CHIPS);
        for (chips, blind) in PRACTICE_POKER {
            assert!(PRACTICE_CHIPS.contains(&chips) && PRACTICE_BLINDS.contains(&blind) && blind * 10 <= chips, "{chips} {blind}");
        }
    }

    #[test]
    fn a_tien_len_hand_scores_its_place_its_rounds_and_its_chops_times_the_room() {
        assert_eq!((TIEN_LEN_ROUND_POINTS, TIEN_LEN_CHOP_POINTS), (20, 50));
        assert_eq!(tien_len_score(1, 2, 1, 1), 390);
        assert_eq!(tien_len_score(4, 0, 0, 1), 0);
        assert_eq!(tien_len_score(4, 1, 0, 1), 20);
        assert_eq!(tien_len_score(2, 1, 0, 3), 510);
        assert_eq!(tien_len_score(3, 0, 2, 2), 320);
        assert_eq!(tien_len_score(0, 3, 0, 1), 60, "not placed: no place points");
        assert_eq!(tien_len_score(5, 0, 0, 1), 0, "no fifth place");
    }

    #[test]
    fn a_day_banks_at_most_a_thousand_points() {
        assert_eq!(DAILY_POINTS, 1_000);
    }

    #[test]
    fn tien_len_rooms_go_up_and_first_place_pays_most() {
        assert!(TIEN_LEN_ROOM_MULTS.windows(2).all(|w| w[0] < w[1]));
        assert!(TIEN_LEN_PLACE_POINTS.windows(2).all(|w| w[0] > w[1]));
    }

    #[test]
    fn game_ids_and_poker_moves_are_distinct() {
        for (i, id) in GAME_IDS.iter().enumerate() {
            assert!(!GAME_IDS[..i].contains(id) && !UNSCORED_GAMES.contains(id), "{id}");
        }
        let moves = [POKER_FOLD, POKER_CHECK, POKER_CALL];
        for (i, m) in moves.iter().enumerate() {
            assert!(*m < 0 && !moves[..i].contains(m), "{m}");
        }
    }

    #[test]
    fn the_body_form_routes_keep_the_paths_deployed_pages_call() {
        assert_eq!([RUN_FINISH_PATH, TABLE_JOIN_PATH, TABLE_RESUME_PATH], ["/v1/runs/finish", "/v1/tables/join", "/v1/tables/resume"]);
        assert_eq!([ARENA_ROOMS_PATH, ARENA_JOIN_PATH, ARENA_SOCKET_END], ["/v1/arena/rooms", "/v1/arena/join", "/socket"]);
    }

    #[test]
    fn table_close_codes_are_distinct_and_left_to_applications() {
        let codes = [CLOSE_NO_TABLE, CLOSE_REPLACED, CLOSE_TABLE_CLOSED, CLOSE_SIGNED_OUT, CLOSE_REMOVED, CLOSE_DAILY_HANDS, CLOSE_TABLES_FULL, CLOSE_GUEST_SHARE, CLOSE_TOO_MANY, CLOSE_TOO_LARGE];
        for (i, c) in codes.iter().enumerate() {
            assert!((4000..5000).contains(c) && !codes[..i].contains(c), "{c}");
        }
        assert_eq!(CloseCode::KNOWN.map(u16::from), codes);
    }

    #[test]
    fn close_codes_keep_their_numbers_and_unknown_ones_are_kept() {
        use CloseCode::*;
        let known = [(NoTable, 4000), (Replaced, 4001), (TableClosed, 4002), (SignedOut, 4003), (Removed, 4004), (DailyHands, 4005), (TablesFull, 4006), (GuestShare, 4007), (TooMany, 4008), (TooLarge, 4009)];
        assert_eq!(CloseCode::KNOWN.map(|c| (c, u16::from(c))), known);
        for (code, number) in known {
            assert_eq!(CloseCode::from(number), code);
        }
        for code in [0, 1000, 1006, 3999, 4010, 4011, 4999, u16::MAX] {
            assert_eq!(CloseCode::from(code), CloseCode::Unknown(code));
            assert_eq!(u16::from(CloseCode::from(code)), code);
        }
    }

    #[test]
    fn refusals_keep_their_wire_text_and_unknown_ones_are_kept() {
        use Refusal::*;
        let known = [
            (HandOver, "hand_over"), (NotYourTurn, "not_your_turn"), (NotInHand, "not_in_hand"), (NotACombination, "not_a_combination"),
            (MustIncludeLowest, "must_include_lowest"), (DoesNotBeat, "does_not_beat"), (CannotPassLead, "cannot_pass_lead"),
            (NoFinishOnTwos, "no_finish_on_twos"), (NoTable, "no_table"), (BadInput, "bad_input"), (CannotCheck, "cannot_check"),
            (NothingToCall, "nothing_to_call"), (BadRaise, "bad_raise"), (RaiseNotOpen, "raise_not_open"), (Refused, "refused"),
            (Already, "already"), (Busy, "busy"), (NotPlaying, "not_playing"), (Stale, "stale"), (NotHost, "not_host"), (NotNow, "not_now"),
            (TooFew, "too_few"), (BadSeat, "bad_seat"), (BadReaction, "bad_reaction"), (TooSoon, "too_soon"),
            (ChatPrivateOnly, "chat_private_only"), (ChatOff, "chat_off"), (NotSeated, "not_seated"), (Empty, "empty"), (TooLong, "too_long"),
            (EmojiUnsupported, "emoji_unsupported"), (FunOff, "fun_off"), (TableFull, "table_full"), (TooManyTables, "too_many_tables"), (TooManyRooms, "too_many_rooms"),
            (NotFound, "not_found"), (BadRequest, "bad_request"), (UnknownRoom, "unknown_room"), (RoomExists, "room_exists"),
            (WrongGame, "wrong_game"), (Removed, "removed"), (BadTicket, "bad_ticket"), (KeyRevoked, "key_revoked"),
            (ExpectedWebsocket, "expected_websocket"), (RateLimited, "rate_limited"), (DailyHands, "daily_hands"), (GuestShare, "guest_share"), (TablesFull, "tables_full"),
            (TooFast, "too_fast"), (DailyLimit, "daily_limit"),
        ];
        let listed: Vec<(Refusal, &str)> = Refusal::KNOWN.iter().map(|&r| (r, r.into())).collect();
        assert_eq!(listed, known);
        for (refusal, wire) in known {
            assert_eq!(Refusal::from(wire), refusal, "{wire}");
        }
        for wire in ["", "4001", "Busy", "busy ", "no_name", "unreachable"] {
            assert_eq!(Refusal::from(wire), Refusal::Unknown(wire));
            assert_eq!(<&str>::from(Refusal::from(wire)), wire);
        }
    }
}
