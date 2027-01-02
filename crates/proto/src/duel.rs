use crate::view::seat_of;
use crate::{Fields, TableView};
use alloc::string::String;
use alloc::vec::Vec;

/// Seats at a table of a game for two.
pub const DUEL_SEATS: u8 = 2;

/// The game played, or just ended, at a table of a game for two.
#[derive(Clone, Debug, PartialEq)]
pub struct DuelHand {
    pub n: u32,
    /// The seat that began.
    pub first: u8,
    /// The seat to move; none once the game is over.
    pub turn: Option<u8>,
    /// Seconds left for the seat to move.
    pub turn_left: f32,
    /// Every move so far, as the rules number them.
    pub moves: Vec<i32>,
}

/// How a game for two ended.
#[derive(Clone, Debug, PartialEq)]
pub struct DuelResult {
    /// None for a draw and for a game that does not count.
    pub winner: Option<u8>,
    /// `boards::Reason`, or [`crate::DUEL_LATE`], [`crate::DUEL_LEFT`] or [`crate::DUEL_LONG`]; -1 for a game that does not count.
    pub how: i64,
    /// The game was stopped and does not count.
    pub aborted: bool,
}

/// The `state` message of a table of a game for two: what every table says, then the game.
#[derive(Clone, Debug, PartialEq)]
pub struct DuelView {
    pub table: TableView,
    /// The version of the rules the table plays by.
    pub rules: i64,
    pub hand: Option<DuelHand>,
    pub result: Option<DuelResult>,
}

impl DuelView {
    /// Reads the `state` of a table of `game`; none for any other message, and for a game whose moves do not read.
    #[inline]
    pub fn from_fields(f: &Fields, game: &str) -> Option<DuelView> {
        if f.str("game") != Some(game) {
            return None;
        }
        let table = TableView::from_fields(f, DUEL_SEATS)?;
        let seat = |k: &str| seat_of(f.int(k), DUEL_SEATS.into());
        let hand = match f.int("hand.n") {
            None => None,
            Some(n) => {
                let said = f.str("hand.moves")?;
                let moves = said.split(',').filter(|m| !m.is_empty()).map(|m| m.parse().ok()).collect::<Option<Vec<i32>>>()?;
                if f.int("hand.ply") != i64::try_from(moves.len()).ok() {
                    return None;
                }
                Some(DuelHand {
                    n: u32::try_from(n).ok()?,
                    first: seat("hand.first")?,
                    turn: seat("hand.turn"),
                    turn_left: (f.num("hand.turnLeft").unwrap_or(0.0) / 1000.0) as f32,
                    moves,
                })
            }
        };
        let result = f.int("result.how").map(|how| DuelResult { winner: seat("result.winner"), how, aborted: f.str("result.aborted").is_some() });
        Some(DuelView { table, rules: f.int("rules").unwrap_or(-1), hand, result })
    }

    /// The name of seat `i`, empty when nobody sits there or has none.
    #[inline]
    pub fn name(&self, i: u8) -> &str {
        self.table.seats.get(usize::from(i)).map_or("", |s| String::as_str(&s.name))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use alloc::format;

    const STATE: &str = "t=state\ngame=caro\nphase=playing\nyou=1\nrules=1\nseats.0.kind=human\nseats.0.name=Lan\nseats.1.kind=human\nhand.n=2\nhand.ply=3\nhand.first=1\nhand.turn=0\nhand.turnLeft=12500\nhand.moves=112,0,113";

    fn read(text: &str) -> Option<DuelView> {
        DuelView::from_fields(&Fields::parse(text), "caro")
    }

    #[test]
    fn a_state_reads_into_the_game_and_its_moves() {
        let v = read(STATE).expect("a state");
        assert_eq!((v.rules, v.table.you, v.name(0), v.name(1), v.name(9)), (1, Some(1), "Lan", "", ""));
        assert_eq!(v.hand, Some(DuelHand { n: 2, first: 1, turn: Some(0), turn_left: 12.5, moves: [112, 0, 113].into() }));
        assert_eq!(v.result, None);
        let empty = read(&STATE.replace("hand.ply=3", "hand.ply=0").replace("112,0,113", "")).expect("a new game");
        assert!(empty.hand.expect("a game").moves.is_empty());
    }

    #[test]
    fn a_state_that_does_not_add_up_is_refused() {
        for (from, to) in [("game=caro", "game=poker"), ("112,0,113", "112,x,113"), ("112,0,113", "112,0"), ("hand.first=1", "hand.first=2"), ("hand.n=2", "hand.n=-1"), ("t=state", "t=chat")] {
            assert_eq!(read(&STATE.replace(from, to)), None, "{to}");
        }
    }

    #[test]
    fn a_result_says_who_won_and_whether_it_counts() {
        let end = |more: &str| read(&format!("t=state\ngame=caro\nphase=results\n{more}")).and_then(|v| v.result);
        assert_eq!(end("result.winner=1\nresult.how=16"), Some(DuelResult { winner: Some(1), how: 16, aborted: false }));
        assert_eq!(end("result.winner=-1\nresult.how=1"), Some(DuelResult { winner: None, how: 1, aborted: false }));
        assert_eq!(end("result.winner=-1\nresult.how=-1\nresult.aborted=abandoned"), Some(DuelResult { winner: None, how: -1, aborted: true }));
    }
}
