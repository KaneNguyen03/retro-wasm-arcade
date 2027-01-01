use super::{slots::Slots, BAD_INPUT, NO_TABLE};
use boards::{Duel, End, Game, Refused};
use std::cell::RefCell;

const DUELS_MOST: usize = 64;
const FULL: i32 = -11;
/// No game has this move.
const NO_MOVE: i32 = i32::MIN;

thread_local! {
    static DUELS: RefCell<Slots<Duel>> = const { RefCell::new(Slots::new()) };
}

fn with<R>(h: u32, f: impl FnOnce(&mut Duel) -> R) -> Option<R> {
    DUELS.with_borrow_mut(|s| s.get(h).map(f))
}

/// Begins a game for two (`boards::Game`, by its number) with seat `first` to
/// move: its handle, -10 for a game or a seat there is none of, or -11 while
/// the module holds 64 of them. A table that lost its memory never frees its
/// own, so the host then throws the module away.
#[no_mangle]
pub extern "C" fn du_new(game: u32, first: u32) -> i32 {
    let duel = Game::from_number(game).zip(u8::try_from(first).ok()).and_then(|(game, first)| Duel::new(game, first));
    let Some(duel) = duel else {
        return BAD_INPUT;
    };
    DUELS.with_borrow_mut(|s| if s.live() < DUELS_MOST { s.put(duel) } else { FULL })
}

/// The version of the rules a client must have to play here (`boards::VERSION`).
#[no_mangle]
pub extern "C" fn du_rules() -> u32 {
    boards::VERSION
}

/// Ends the use of a handle, which a later game may be given again.
#[no_mangle]
pub extern "C" fn du_free(h: u32) {
    DUELS.with_borrow_mut(|s| s.free(h));
}

/// Makes the move `mv` (`boards::Duel::apply`) for `seat`: 1, or 5 when it
/// ended the game. A refusal changes nothing: -9 no such game, -1 the game is
/// over, -2 not this seat's turn, -10 no such move is open, in that order.
#[no_mangle]
pub extern "C" fn du_apply(h: u32, seat: u32, mv: f64) -> i32 {
    let seat = u8::try_from(seat).unwrap_or(u8::MAX);
    let mv = if f64::from(mv as i32) == mv { mv as i32 } else { NO_MOVE };
    with(h, |d| match d.apply(seat, mv) {
        Ok(()) if d.result().is_some() => 5,
        Ok(()) => 1,
        Err(Refused::Over) => -1,
        Err(Refused::Turn) => -2,
        Err(Refused::Invalid) => BAD_INPUT,
    })
    .unwrap_or(NO_TABLE)
}

/// Where the game stands, as one number: bit 0 the seat to move, bit 1 whether
/// the game is over, bits 2 and 3 the seat that won and 1 (0 for none), from
/// bit 4 why it ended (`boards::Reason`). -9 for no such game.
#[no_mangle]
pub extern "C" fn du_state(h: u32) -> i32 {
    with(h, |d| {
        let end = d.result().map_or(0, |End { winner, reason, .. }| 2 | winner.map_or(0, |w| i32::from(w) + 1) << 2 | (reason as i32) << 4);
        i32::from(d.turn()) | end
    })
    .unwrap_or(NO_TABLE)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_game_is_dealt_played_and_freed_by_its_handle() {
        for (game, first) in [(1, 0), (u32::MAX, 0), (0, 2), (0, 256), (0, u32::MAX)] {
            assert_eq!(du_new(game, first), BAD_INPUT, "{game} {first}");
        }
        assert_eq!((du_apply(7, 0, 0.0), du_state(7)), (NO_TABLE, NO_TABLE));
        du_free(7);
        let h = du_new(0, 1) as u32;
        assert_eq!(du_state(h), 1);
        for i in 0..4 {
            assert_eq!(du_apply(h, 1, f64::from(i)), 1);
            assert_eq!(du_state(h), 0);
            assert_eq!(du_apply(h, 0, f64::from(30 + 2 * i)), 1);
        }
        assert_eq!(du_apply(h, 1, 4.0), 5);
        assert_eq!(du_state(h), 1 | 2 | 2 << 2, "seat 1 won by a row");
        assert_eq!((du_apply(h, 0, 99.0), du_apply(h, 9, f64::NAN)), (-1, -1));
        du_free(h);
        assert_eq!(du_state(h), NO_TABLE);
        assert_eq!(du_new(0, 0) as u32, h, "a freed handle is used again");
        du_free(h);
    }

    #[test]
    fn a_refusal_changes_nothing() {
        let h = du_new(0, 0) as u32;
        assert_eq!(du_apply(h, 0, 112.0), 1);
        let before = with(h, |d| d.clone());
        for bad in [112.0, 225.0, -2.0, 0.5, 4_294_967_296.0, 4_294_967_297.0, 1e300, f64::INFINITY, f64::NEG_INFINITY, f64::NAN] {
            assert_eq!(du_apply(h, 1, bad), BAD_INPUT, "{bad}");
        }
        for seat in [0, 2, 255, 256, 257, u32::MAX] {
            assert_eq!(du_apply(h, seat, 0.0), -2, "{seat}");
        }
        assert_eq!(with(h, |d| d.clone()), before);
        assert_eq!(du_apply(h, 1, -1.0), 5);
        assert_eq!(du_state(h), 1 | 2 | 1 << 2 | 2 << 4, "seat 1 gave up");
        du_free(h);
    }

    #[test]
    fn the_module_holds_no_more_games_than_it_may() {
        let all: Vec<u32> = (0..DUELS_MOST).map(|_| du_new(0, 0) as u32).collect();
        assert_eq!((du_new(0, 0), du_new(1, 0)), (FULL, BAD_INPUT));
        du_free(all[5]);
        assert_eq!(du_new(0, 1), all[5] as i32);
        for h in all {
            du_free(h);
        }
    }
}
