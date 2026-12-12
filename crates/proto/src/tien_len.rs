use crate::view::{key, seat_of};
use crate::{clean_nickname, Fields, TableView};
use alloc::string::String;
use alloc::vec::Vec;

/// Seats at a Tiến lên table (`cards::tien_len::SEATS`).
pub const TIEN_LEN_SEATS: usize = 4;
/// The rule options a Tiến lên table plays by when it does not say
/// (`cards::tien_len::Rules::default().bits()`).
pub const TIEN_LEN_RULES: u32 = 23;

const SEATS: usize = TIEN_LEN_SEATS;

/// The hand being played, as this player may see it. A card is 0 to 51 and
/// a set of cards a mask of 52 bits, as in `cards::Card` and `cards::CardSet`.
#[derive(Clone, Debug, PartialEq)]
pub struct HandView {
    pub n: u32,
    pub ply: u32,
    pub turn: u8,
    /// Seconds left for the seat to move, and of how many.
    pub turn_left: f32,
    pub turn_total: f32,
    /// The cards to beat, and the seat that played them.
    pub trick: Option<(u64, u8)>,
    pub passed: [bool; SEATS],
    pub finish: Vec<u8>,
    pub must_include: Option<u8>,
    pub played: u64,
    /// This player's own hand (empty for one waiting for a seat).
    pub mine: u64,
    /// The server is about to finish this player's hand for them (auto-finish).
    pub auto: bool,
    /// Seats dealt into this hand, a mask (0: not said).
    pub seated: u8,
    /// Seats sent to the bottom: cóng (no card played when 1st went out), stuck on a 2.
    pub cong: [bool; SEATS],
    pub stuck: [bool; SEATS],
}

/// The last move at the table.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct LastMove {
    pub seat: u8,
    /// `None` for a pass.
    pub cards: Option<u64>,
    pub chop: bool,
    pub round_won_by: Option<u8>,
    pub finished: u8,
    pub bot: bool,
    /// An auto-finish play, made by the server for the player.
    pub auto: bool,
}

/// How the last hand ended.
#[derive(Clone, Debug, PartialEq)]
pub struct ResultView {
    pub units: [i32; SEATS],
    /// Coins won or lost per seat; `None` for a seat without a stake.
    pub coins: [Option<i32>; SEATS],
    pub finish: Vec<u8>,
    pub instant: Option<u8>,
    pub aborted: bool,
    /// Every seat's cards left, shown once the hand is over (empty for an aborted hand).
    pub hands: [u64; SEATS],
    /// The play each seat went out with (empty for a seat that did not go out).
    pub out_with: [u64; SEATS],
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
    /// This player's weekly points from the hand, before the daily cap;
    /// `None` when their seat earns none (a bot, stand-ins only, left).
    pub earned: Option<u32>,
    /// What of it was banked, once it was (`None` until then).
    pub points: Option<u32>,
}

/// One line of the session scoreboard: a player's name, units over this
/// table's hands, and their seat now (`None`: gone).
#[derive(Clone, Debug, PartialEq)]
pub struct TallyLine {
    pub name: String,
    pub units: i32,
    pub seat: Option<u8>,
}

/// A Tiến lên table's `state` message: what every table says, then the game.
#[derive(Clone, Debug, PartialEq)]
pub struct TienLenView {
    pub table: TableView,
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
    pub hand: Option<HandView>,
    pub last: Option<LastMove>,
    pub result: Option<ResultView>,
}

impl TienLenView {
    /// Reads a `state` message as Tiến lên's (whatever its `game`); `None`
    /// for any other message.
    #[inline]
    pub fn from_fields(f: &Fields) -> Option<TienLenView> {
        let table = TableView::from_fields(f, SEATS as u8)?;
        let seat = |k: &str| seat_of(f.int(k), SEATS);
        let int = |prefix: &str, i: usize, field: &str| f.int(&key(prefix, i, field));
        let each = |prefix: &str| -> [bool; SEATS] { core::array::from_fn(|i| f.flag(&key(prefix, i, ""))) };
        let masks = |prefix: &str| -> [u64; SEATS] { core::array::from_fn(|i| f.mask(&key(prefix, i, ""))) };
        let part = |prefix: &str| -> [i32; SEATS] { core::array::from_fn(|i| int(prefix, i, "").unwrap_or(0).clamp(-9999, 9999) as i32) };
        let finish = |prefix: &str| (0..SEATS).filter_map(|i| seat_of(int(prefix, i, ""), SEATS)).collect();
        let rules = |k: &str| f.int(k).filter(|r| (0..96).contains(r));
        let banked = |k: &str| f.int(k).filter(|p| (0..=i64::from(crate::DAILY_POINTS)).contains(p)).map(|p| p as u32);
        let hand = f.int("hand.n").map(|n| HandView {
            n: n.max(0) as u32,
            ply: f.int("hand.ply").unwrap_or(0).max(0) as u32,
            turn: seat("hand.turn").unwrap_or(0),
            turn_left: (f.num("hand.turnLeft").unwrap_or(0.0) / 1000.0) as f32,
            turn_total: (f.num("hand.turnTotal").unwrap_or(0.0) / 1000.0) as f32,
            trick: seat("hand.trick.by").map(|by| (f.mask("hand.trick.cards"), by)),
            passed: each("hand.passed."),
            finish: finish("hand.finish."),
            must_include: f.int("hand.mustInclude").filter(|c| (0..52).contains(c)).map(|c| c as u8),
            played: f.mask("hand.played"),
            mine: f.mask("hand.mine"),
            auto: f.flag("hand.auto"),
            seated: f.int("hand.seated").unwrap_or(0).clamp(0, 15) as u8,
            cong: each("hand.cong."),
            stuck: each("hand.stuck."),
        });
        let last = seat("last.seat").map(|by| LastMove {
            seat: by,
            cards: (f.num("last.move").unwrap_or(-1.0) >= 0.0).then(|| f.mask("last.move")),
            chop: f.flag("last.chop"),
            round_won_by: seat("last.round"),
            finished: f.int("last.finished").unwrap_or(0).clamp(0, 4) as u8,
            bot: f.flag("last.bot"),
            auto: f.flag("last.auto"),
        });
        let result = f.str("result.units.0").map(|_| ResultView {
            units: core::array::from_fn(|i| int("result.units.", i, "").unwrap_or(0) as i32),
            coins: core::array::from_fn(|i| int("result.coins.", i, "").map(|c| c as i32)),
            finish: finish("result.finish."),
            instant: seat("result.instant.seat"),
            aborted: f.str("result.aborted").is_some(),
            hands: masks("result.hands."),
            out_with: masks("result.outWith."),
            n: f.int("result.n").unwrap_or(0).clamp(0, u32::MAX as i64) as u32,
            plies: f.int("result.plies").unwrap_or(0).clamp(0, 10_000) as u32,
            places: part("result.breakdown.places."),
            chops: part("result.breakdown.chops."),
            leftovers: part("result.breakdown.leftovers."),
            cong: each("result.breakdown.cong."),
            stuck: each("result.breakdown.stuck."),
            doubled: f.flag("result.breakdown.doubled"),
            earned: banked("result.earned"),
            points: banked("result.points"),
        });
        let tally = (0..8)
            .map_while(|i| {
                Some(TallyLine {
                    name: clean_nickname(f.str(&key("tally.", i, ".name"))?),
                    units: int("tally.", i, ".units").unwrap_or(0).clamp(-99_999, 99_999) as i32,
                    seat: seat_of(int("tally.", i, ".seat"), SEATS),
                })
            })
            .collect();
        Some(TienLenView {
            table,
            auto_finish: f.flag("autoFinish"),
            points: f.int("practice.points").unwrap_or(0).clamp(0, 1000) as u32,
            rules: rules("rules").unwrap_or(TIEN_LEN_RULES as i64) as u32,
            hand_rules: rules("handRules").or(rules("rules")).unwrap_or(TIEN_LEN_RULES as i64) as u32,
            tally,
            hand,
            last,
            result,
        })
    }
}
