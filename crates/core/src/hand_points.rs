//! Weekly points from a finished hand at an online table: who earns, and
//! how many, before the daily cap (which the server applies in D1, with the
//! account's day as it is then). The rule is the offline one, so a hand
//! counts the same wherever it is played.

use proto::{points_for, tien_len_score, ARENA_BEAT_SCORE, TIEN_LEN_ROOM_MULTS};

/// One seat of a finished online Tiến lên hand, as the table saw it.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Seat {
    /// A person sits here: not a bot, not empty.
    pub human: bool,
    /// They made a move of their own in the hand: a play or a pass from
    /// their socket (never an auto-finish, an auto-pass or a stand-in's).
    pub acted: bool,
    /// They left during the hand.
    pub left: bool,
    /// Connected and not away when the hand ended.
    pub present: bool,
    /// The place they finished in, 1 to 4; 0 for none.
    pub place: u8,
    /// Rounds they won, and chops they made.
    pub rounds: u32,
    pub chops: u32,
}

/// Tiến lên: the points each seat earns from a hand of `plies` moves,
/// scored as an offline practice hand (Bàn tập, ×1) with the win bonus and
/// no new-best bonus; 0 for a seat that does not earn. A seat earns when a
/// person who did not leave made a move of their own. A hand won at the
/// deal has no moves: only its winner earns, and only when present (the
/// others' places are only the turn order).
pub fn tien_len(seats: &[Seat; 4], plies: u32) -> [u32; 4] {
    core::array::from_fn(|i| {
        let s = seats[i];
        let earns = s.human && !s.left && if plies == 0 { s.place == 1 && s.present } else { s.acted };
        if !earns {
            return 0;
        }
        points_for(tien_len_score(s.place, s.rounds, s.chops, TIEN_LEN_ROOM_MULTS[0]), s.place == 1, false)
    })
}

/// The bomb arena: the points each seat earns from a round that ended in
/// `ranks` (`arena::Event::End`: 1 the best, shared when even, 0 for an
/// empty seat). A seat scores by how many seats it finished ahead of
/// (`proto::ARENA_BEAT_SCORE`), with the win bonus for a first place nobody
/// shares and no new-best bonus; 0 for a seat whose `own` is false, the
/// contract's own-move rule (`docs/game-services.md`). So the last place
/// and a round all drew earn nothing.
pub fn arena(ranks: &[u8; 4], own: &[bool; 4]) -> [u32; 4] {
    core::array::from_fn(|i| {
        let (place, earns) = (ranks[i], own[i]);
        let beaten = ranks.iter().filter(|r| **r > place).count();
        let shared = ranks.iter().filter(|r| **r == place).count() > 1;
        match ARENA_BEAT_SCORE.get(beaten) {
            Some(score) if earns && place > 0 => points_for(*score, place == 1 && !shared, false),
            _ => 0,
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn person(place: u8, rounds: u32, chops: u32) -> Seat {
        Seat { human: true, acted: true, left: false, present: true, place, rounds, chops }
    }

    #[test]
    fn a_person_who_played_earns_the_offline_practice_points_of_their_seat() {
        let seats = [person(1, 2, 1), person(2, 0, 0), person(3, 1, 0), person(4, 0, 0)];
        assert_eq!(tien_len(&seats, 40), [24, 6, 4, 0]);
        let seats = [person(4, 1, 0), person(3, 0, 1), person(2, 0, 0), person(1, 0, 0)];
        assert_eq!(tien_len(&seats, 40), [2, 5, 6, 23], "a win adds its bonus; no new-best bonus online");
    }

    #[test]
    fn bots_stand_ins_and_leavers_earn_nothing() {
        let bot = Seat { human: false, ..person(1, 3, 1) };
        let idle = Seat { acted: false, ..person(1, 3, 1) };
        let gone = Seat { left: true, ..person(1, 3, 1) };
        assert_eq!(tien_len(&[bot, idle, gone, person(4, 0, 0)], 40), [0, 0, 0, 0]);
        let away = Seat { present: false, ..person(2, 0, 0) };
        assert_eq!(tien_len(&[away, bot, bot, bot], 40), [6, 0, 0, 0], "a move of their own is enough, away or not");
    }

    #[test]
    fn a_win_at_the_deal_earns_only_for_its_winner_and_only_when_present() {
        let seats = [person(2, 0, 0), person(1, 0, 0), person(3, 0, 0), person(4, 0, 0)];
        assert_eq!(tien_len(&seats, 0), [0, 23, 0, 0]);
        let away = [person(2, 0, 0), Seat { present: false, ..person(1, 0, 0) }, person(3, 0, 0), person(4, 0, 0)];
        assert_eq!(tien_len(&away, 0), [0, 0, 0, 0]);
        let bot = [person(2, 0, 0), Seat { human: false, ..person(1, 0, 0) }, person(3, 0, 0), person(4, 0, 0)];
        assert_eq!(tien_len(&bot, 0), [0, 0, 0, 0]);
    }

    #[test]
    fn a_seat_with_no_place_earns_only_its_rounds_and_chops() {
        assert_eq!(tien_len(&[person(0, 1, 1), person(0, 0, 0), person(1, 0, 0), person(2, 0, 0)], 12), [4, 0, 23, 6]);
    }
}
