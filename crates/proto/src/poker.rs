use crate::view::key;
use crate::{Fields, TableView, POKER_MAX_CHIPS};
use alloc::vec::Vec;

/// Most seats at a Poker table.
pub const POKER_SEATS: u8 = 6;

/// The hand being played at a Poker table, as this player may see it. A set
/// of cards is a mask of 52 bits, as in `cards::CardSet`; chips are held to
/// 0..=[`POKER_MAX_CHIPS`]. The lists have one entry per seat, at least two.
#[derive(Clone, Debug, PartialEq)]
pub struct PokerHand {
    pub mine: u64,
    pub board: u64,
    /// The cards each seat has shown.
    pub shown: Vec<u64>,
    pub stacks: Vec<u32>,
    pub bets: Vec<u32>,
    pub contributed: Vec<u32>,
    pub folded: Vec<bool>,
    /// The seat to act while playing (0 when not said, or when no seat acts:
    /// the server sends -1).
    pub turn: u8,
    pub button: u8,
    /// 0 before the flop, then 1 to 3.
    pub street: u8,
    pub pot: u32,
    pub to_call: u32,
    pub min_raise: u32,
    pub max_raise: u32,
    pub can_raise: bool,
}

/// A Poker table's `state` message: what every table says, its seats being
/// the first n, n being how many the table lists (at most [`POKER_SEATS`]),
/// then Poker's part.
#[derive(Clone, Debug, PartialEq)]
pub struct PokerView {
    pub table: TableView,
    /// Practice chips each seat starts with, and the big blind.
    pub chips: u32,
    pub blind: u32,
    /// The hand's number and how many moves it took (0: not said).
    pub n: u32,
    pub ply: u32,
    /// Seconds left for the seat to move, and of how many (0: not said).
    pub turn_left: f32,
    pub turn_total: f32,
    pub hand: Option<PokerHand>,
}

impl PokerView {
    /// Reads a Poker table's `state` message; `None` for any other message,
    /// another game's `state` included.
    #[inline]
    pub fn from_fields(f: &Fields) -> Option<PokerView> {
        if f.str("game") != Some("poker") {
            return None;
        }
        let mut table = TableView::from_fields(f, POKER_SEATS)?;
        let listed = (0..usize::from(POKER_SEATS)).filter(|&i| f.str(&key("seats.", i, ".kind")).is_some()).count();
        table.seats.truncate(listed);
        let count = listed.clamp(2, usize::from(POKER_SEATS));
        let max = i64::from(POKER_MAX_CHIPS);
        let chips = |k: &str| f.int(k).unwrap_or(0).clamp(0, max) as u32;
        let each = |prefix: &str| (0..count).map(|i| chips(&key(prefix, i, ""))).collect();
        let seconds = |k: &str| f.num(k).unwrap_or(0.0) as f32 / 1000.0;
        Some(PokerView {
            chips: chips("chips"),
            blind: f.int("blind").filter(|&b| b > 0).unwrap_or(20).min(max) as u32,
            n: f.int("hand.n").unwrap_or(0).max(0) as u32,
            ply: f.int("hand.ply").unwrap_or(0).max(0) as u32,
            turn_left: seconds("hand.turnLeft"),
            turn_total: seconds("hand.turnTotal"),
            hand: f.int("hand.n").map(|_| PokerHand {
                mine: f.mask("hand.mine"),
                board: f.mask("hand.board"),
                shown: (0..count).map(|i| f.mask(&key("hand.shown.", i, ""))).collect(),
                stacks: each("hand.stacks."),
                bets: each("hand.bets."),
                contributed: each("hand.contributed."),
                folded: (0..count).map(|i| f.flag(&key("hand.folded.", i, ""))).collect(),
                turn: f.int("hand.turn").unwrap_or(-1).clamp(0, 255) as u8,
                button: chips("hand.button").min(u32::from(POKER_SEATS) - 1) as u8,
                street: chips("hand.street").min(3) as u8,
                pot: chips("hand.pot"),
                to_call: chips("hand.toCall"),
                min_raise: chips("hand.minRaise"),
                max_raise: chips("hand.maxRaise"),
                can_raise: f.flag("hand.canRaise"),
            }),
            table,
        })
    }
}
