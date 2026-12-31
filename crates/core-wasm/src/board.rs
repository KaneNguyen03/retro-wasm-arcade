use super::{list, seed_of, set_out, slots::Slots, BAD_INPUT, NO_TABLE};
use cards::Rng;
use std::cell::RefCell;
use std::fmt::Write;
use street::rules::steps::{Refused, Step};
use street::rules::Game;

/// Bit 4 of the seats of `bg_new`: a game with craft charms and duels.
const CHARMS: u32 = 1 << 4;
const PICKS: u64 = 0x5bd1_e995_7b3f_2c41;

struct Board {
    game: Game,
    rng: Rng,
    chances: Vec<usize>,
    seed: u64,
}

impl Board {
    fn deal(seed: u64, mask: u32) -> Option<Self> {
        let mut rng = Rng::new(seed);
        let game = Game::seated(u8::try_from(mask & !CHARMS).ok()?)?;
        let (mut order, seated) = (game.order(), game.seats().count());
        rng.shuffle(&mut order[..seated]);
        let game = game.in_order(order)?;
        let game = if mask & CHARMS == 0 { game } else { game.with_charms() };
        Some(Self { game, rng, chances: Vec::new(), seed })
    }

    fn pick(&self, seat: usize) -> u8 {
        let at = (u64::from(self.game.plies()) << 2) | (seat as u64 & 3);
        1 + Rng::new(self.seed ^ PICKS ^ at).below(3) as u8
    }

    fn picks(&self) -> [u8; 2] {
        [self.pick(self.game.turn()), self.pick(self.game.duel().unwrap_or_default())]
    }

    fn view(&self, since: usize) -> String {
        let g = &self.game;
        let mut out = String::from(r#"{"turn":"#);
        let _ = write!(out, r#"{},"over":{},"winner":{},"order":"#, g.turn(), g.over(), g.victory().map_or(-1, |v| v.0 as i32));
        list(&mut out, g.order());
        out.push_str(r#","chances":"#);
        list(&mut out, self.chances.iter().skip(since));
        out.push('}');
        out
    }
}

thread_local! {
    static BOARDS: RefCell<Slots<Board>> = const { RefCell::new(Slots::new()) };
}

fn with<R>(h: u32, f: impl FnOnce(&mut Board) -> R) -> Option<R> {
    BOARDS.with_borrow_mut(|s| s.get(h).map(f))
}

/// Deals a board game to the seats marked in bits 0 to 3 of `mask` (two or more
/// of four) from a seed, which also draws the order of play: its handle, or -10.
/// Bit 4 of `mask` deals a game with craft charms and duels.
#[no_mangle]
pub extern "C" fn bg_new(hi: u32, lo: u32, mask: u32) -> i32 {
    let Some(board) = Board::deal(seed_of(hi, lo), mask) else {
        return BAD_INPUT;
    };
    BOARDS.with_borrow_mut(|s| s.put(board))
}

/// Ends the use of a handle, which a later deal may give out again.
#[no_mangle]
pub extern "C" fn bg_free(h: u32) {
    BOARDS.with_borrow_mut(|s| s.free(h));
}

/// Carries out `step` (`street::rules::steps::Step::number`) for `seat`: 1, or
/// 5 when it ended the game. A refusal (-1 the game is over, -2 not this seat's
/// turn, -10 not a step that is open) changes nothing and draws nothing.
#[no_mangle]
pub extern "C" fn bg_apply(h: u32, seat: u32, step: f64) -> i32 {
    let Some(step) = Step::from_number(step) else {
        return BAD_INPUT;
    };
    with(h, |b| {
        let Board { game, rng, chances, .. } = b;
        let done = game.apply(seat as usize, step, |n| {
            let c = rng.below(n);
            chances.push(c);
            c
        });
        match done {
            Ok(_) if game.over() => 5,
            Ok(_) => 1,
            Err(Refused::Over) => -1,
            Err(Refused::Turn) => -2,
            Err(Refused::Invalid) => BAD_INPUT,
        }
    })
    .unwrap_or(NO_TABLE)
}

/// The step a bot takes for the player whose turn it is, or -1 once the game is
/// over. A duel it starts carries `bg_pick` for both seats; a host that asks a
/// person for the owner's pick puts that in bits 12 to 17 instead.
#[no_mangle]
pub extern "C" fn bg_bot(h: u32) -> f64 {
    with(h, |b| b.game.bot_step(b.picks()).map_or(-1.0, Step::number)).unwrap_or(f64::from(NO_TABLE))
}

/// The seat the player whose turn it is may challenge to a duel now, or -1.
#[no_mangle]
pub extern "C" fn bg_duel(h: u32) -> i32 {
    with(h, |b| b.game.duel().map_or(-1, |o| o as i32)).unwrap_or(NO_TABLE)
}

/// The pick (1 strike, 2 guard, 3 feint) of a bot, or of a person who did not
/// answer, for `seat` in the duel that is open now: -10 if none is, or `seat` is
/// neither the challenger nor the owner. It comes from the seed, the count of
/// moves and the seat, and uses none of the game's chances, so asking changes
/// nothing. A host tells it to nobody before the step of the duel is accepted.
#[no_mangle]
pub extern "C" fn bg_pick(h: u32, seat: u32) -> i32 {
    with(h, |b| {
        let fights = b.game.duel().is_some_and(|o| seat as usize == o || seat as usize == b.game.turn());
        if fights { i32::from(b.pick(seat as usize)) } else { BAD_INPUT }
    })
    .unwrap_or(NO_TABLE)
}

/// What everyone at the table may know, as JSON: whose turn it is, whether the
/// game is over and who won, the order of play, and the chances used so far, but
/// for the first `since`. With the steps the table accepted, all of them are the
/// whole game. Never the seed.
#[no_mangle]
pub extern "C" fn bg_view(h: u32, since: u32) -> u32 {
    with(h, |b| set_out(b.view(since as usize))).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use street::rules::{Aim, STOPS};

    const TURN: i32 = -2;

    fn seen(h: u32) -> String {
        assert!(bg_view(h, 0) > 0);
        super::super::OUT.with_borrow(Clone::clone)
    }
    fn numbers(view: &str, key: &str) -> Vec<u32> {
        let from = view.find(key).expect("the key") + key.len() + 3;
        let rest = &view[from..];
        rest[..rest.find(']').expect("a list")].split(',').filter(|x| !x.is_empty()).map(|x| x.parse().expect("a number")).collect()
    }
    fn state(p: *const i32) -> Vec<i32> {
        assert!(!p.is_null());
        // SAFETY: `join` returns 1,024 numbers, of which this reads the first 320; they stay in place until the next game on this thread.
        unsafe { std::slice::from_raw_parts(p, 320) }.to_vec()
    }

    #[test]
    fn a_bad_deal_or_handle_is_refused() {
        for mask in [0, 1, 8, 16, 17, 32 + 3, 256 + 3, u32::MAX] {
            assert_eq!(bg_new(1, 2, mask), BAD_INPUT, "{mask}");
        }
        assert_eq!((bg_apply(77, 0, 0.0), bg_bot(77), bg_view(77, 0)), (NO_TABLE, f64::from(NO_TABLE), 0));
        assert_eq!((bg_duel(77), bg_pick(77, 0)), (NO_TABLE, NO_TABLE));
        bg_free(77);
        let a = bg_new(1, 2, 3) as u32;
        let b = bg_new(1, 2, 3) as u32;
        bg_free(a);
        assert_eq!(bg_apply(a, 0, 0.0), NO_TABLE);
        assert_eq!(bg_new(1, 2, 3) as u32, a, "a freed handle is used again");
        bg_free(a);
        bg_free(b);
    }

    #[test]
    fn a_refused_step_draws_nothing() {
        let (a, b) = (bg_new(5, 6, 15) as u32, bg_new(5, 6, 15) as u32);
        let turn = with(a, |x| x.game.turn() as u32).expect("a board");
        assert_eq!(bg_apply(a, (turn + 1) % 4, 0.0), TURN);
        for bad in [-1.0, 0.5, 1.0, 5.0, 64.0, f64::NAN, 1e15, 2f64.powi(50)] {
            assert_eq!(bg_apply(a, turn, bad), BAD_INPUT, "{bad}");
        }
        assert!(numbers(&seen(a), "chances").is_empty());
        assert_eq!((bg_apply(a, turn, 0.0), bg_apply(b, turn, 0.0)), (1, 1));
        assert_eq!(seen(a), seen(b), "the refusals moved no roll");
        assert_eq!(bg_apply(a, turn, 0.0), BAD_INPUT, "one roll a turn");
        bg_free(a);
        bg_free(b);
    }

    #[test]
    fn a_pick_is_drawn_apart_from_the_chances_of_the_game() {
        let (a, b) = (bg_new(5, 6, 15 | CHARMS) as u32, bg_new(5, 6, 15 | CHARMS) as u32);
        let mut seen_picks = [0; 4];
        with(a, |x| {
            for plies in 0..200u32 {
                for seat in 0..4 {
                    let at = (u64::from(plies) << 2) | seat;
                    seen_picks[1 + Rng::new(x.seed ^ PICKS ^ at).below(3)] += 1;
                }
            }
        })
        .expect("a board");
        assert!((bg_bot(a), bg_bot(a), bg_pick(a, 0), bg_duel(a)) == (0.0, 0.0, BAD_INPUT, -1));
        assert!(seen_picks[1..].iter().all(|&n| n > 200), "{seen_picks:?}");
        let turn = with(a, |x| x.game.turn() as u32).expect("a board");
        assert_eq!((bg_apply(a, turn, 0.0), bg_apply(b, turn, 0.0)), (1, 1));
        assert_eq!(seen(a), seen(b), "the picks moved no roll");
        assert_eq!(numbers(&seen(a), "chances").len(), 1);
        assert!(numbers(&seen(a), "chances")[0] < 324 * 5);
        bg_free(a);
        bg_free(b);
    }

    #[test]
    fn the_page_plays_the_same_game_from_the_steps_and_the_view() {
        let (mut contests, mut duels) = (0, 0);
        for game in 0..40u32 {
            let seats: u32 = [0b11, 0b1010, 0b0111, 0b1111][game as usize % 4];
            let mask = if game % 8 < 4 { seats | CHARMS } else { seats };
            let h = bg_new(game, 9, mask) as u32;
            let order = numbers(&seen(h), "order");
            assert_eq!(order.iter().take(seats.count_ones() as usize).fold(0u32, |m, &s| m | 1 << s), seats);
            let mut steps = Vec::new();
            loop {
                let mut step = bg_bot(h);
                if step < 0.0 {
                    break;
                }
                assert!(steps.len() < 5_000, "game {game} does not end");
                let (turn, aimed) = with(h, |b| {
                    let (g, s) = (&b.game, b.game.turn());
                    let card = g.roll().filter(|_| [7, 13, 19, 26].contains(&g.players()[s].at)).map(|r| r.card());
                    let open = card.map_or(0, |c| g.targets(s, c));
                    contests += u32::from(card == Some(4));
                    (s as u32, (0..STOPS).find(|i| open >> i & 1 == 1))
                })
                .expect("a board");
                if let Some(target) = aimed {
                    step = Step::Choose { choice: 1, aim: Aim { target: Some(target), lot: None }, sell: 0 }.number();
                    assert_eq!(step, street_page::step(1, target as u32, 99, 0));
                }
                let owner = bg_duel(h);
                if Step::from_number(step).is_some_and(|s| matches!(s, Step::Duel { .. })) {
                    duels += 1;
                    let picks = [bg_pick(h, turn), bg_pick(h, owner as u32)];
                    assert!(owner >= 0 && owner as u32 != turn && picks.iter().all(|p| (1..=3).contains(p)), "game {game}: {owner}, {picks:?}");
                    assert_eq!(step, f64::from(6 | picks[0] << 6 | picks[1] << 12), "game {game}");
                    assert_eq!((bg_pick(h, turn), bg_bot(h), bg_pick(h, 4)), (picks[0], step, BAD_INPUT), "asking again changes nothing");
                } else if owner < 0 {
                    assert_eq!(bg_pick(h, turn), BAD_INPUT, "game {game}: a pick with no duel open");
                }
                assert!(mask & CHARMS != 0 || owner < 0, "game {game}: a duel in a game without charms");
                let before = numbers(&seen(h), "chances").len();
                let code = bg_apply(h, turn, step);
                assert!(code == 1 || code == 5, "{code}");
                assert!(numbers(&seen(h), "chances").len() <= before + 1);
                steps.push(step);
            }
            let view = seen(h);
            assert!(view.contains(r#""over":true"#) && !view.contains("seed"));
            assert_eq!(bg_apply(h, 0, 0.0), -1);

            let page = street_page::join(mask, order.iter().enumerate().fold(0u32, |m, (k, &s)| m | s << (2 * k)));
            let chances = numbers(&view, "chances");
            for since in [1, chances.len() - 1, chances.len(), chances.len() + 1, usize::MAX >> 32] {
                assert!(bg_view(h, since as u32) > 0);
                let rest = numbers(&super::super::OUT.with_borrow(Clone::clone), "chances");
                assert_eq!(rest, chances[since.min(chances.len())..]);
            }
            let mut used = 0;
            for &step in &steps {
                match street_page::replay(step, chances.get(used).copied().unwrap_or(9_999)) {
                    0 => panic!("game {game}: the page refuses step {step}"),
                    n => used += n as usize - 1,
                }
            }
            assert_eq!(used, chances.len());
            let there = state(page);
            with(h, |b| {
                let g = &b.game;
                assert_eq!((there[1], there[2], there[5]), (1, g.plies() as i32, g.victory().map_or(-1, |v| v.0 as i32)));
                for (s, p) in g.players().iter().enumerate() {
                    assert_eq!(there[16 + s * 12..][..2], [p.at as i32, p.cash as i32], "game {game}, seat {s}");
                }
                for (i, p) in g.plots().iter().enumerate() {
                    assert_eq!(there[64 + i * 8..][..2], [p.owner.map_or(-1, |o| o as i32), i32::from(p.level)], "game {game}, square {i}");
                }
            });
            bg_free(h);
        }
        assert!(contests > 0, "no contest was played");
        assert!(duels > 0, "no duel was fought");
    }
}
