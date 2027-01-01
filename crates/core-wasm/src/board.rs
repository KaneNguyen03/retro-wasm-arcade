use super::{list, seed_of, set_out, slots::Slots, BAD_INPUT, NO_TABLE};
use cards::Rng;
use std::cell::RefCell;
use std::fmt::Write;
use street::rules::steps::{Refused, Step};
use street::rules::{Game, DUEL, STRIKE};

const BOARDS_MOST: usize = 64;
const FULL: i32 = -11;

struct Board {
    game: Game,
    rng: Rng,
    chances: Vec<usize>,
}

impl Board {
    fn deal(seed: u64, mask: u32) -> Option<Self> {
        let mut rng = Rng::new(seed);
        let game = Game::dealt(mask)?;
        let (mut order, seated) = (game.order(), game.seats().count());
        rng.shuffle(&mut order[..seated]);
        Some(Self { game: game.in_order(order)?, rng, chances: Vec::new() })
    }

    fn take(&mut self, step: Step) -> i32 {
        let Board { game, rng, chances } = self;
        let done = game.apply(game.turn(), step, |n| {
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
    }

    fn view(&self, since: usize) -> String {
        let g = &self.game;
        let (winner, how) = g.victory().map_or((-1, -1), |v| (v.0 as i32, v.1 as i32));
        let mut out = String::from(r#"{"turn":"#);
        let _ = write!(out, r#"{},"over":{},"winner":{winner},"how":{how},"leader":{},"order":"#, g.turn(), g.over(), g.leader().map_or(-1, |s| s as i32));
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
/// of four) from a seed, which also draws the order of play: its handle, -10 for
/// seats that cannot play, or -11 while the module holds 64 boards. Bit 4 of
/// `mask` deals a game with craft charms and duels. A table that lost its
/// memory never frees its own, so the host then throws the module away.
#[no_mangle]
pub extern "C" fn bg_new(hi: u32, lo: u32, mask: u32) -> i32 {
    let Some(board) = Board::deal(seed_of(hi, lo), mask) else {
        return BAD_INPUT;
    };
    BOARDS.with_borrow_mut(|s| if s.live() < BOARDS_MOST { s.put(board) } else { FULL })
}

/// The version of the rules a page must have to play here (`street::rules::VERSION`).
#[no_mangle]
pub extern "C" fn bg_rules() -> u32 {
    street::rules::VERSION
}

/// Ends the use of a handle, which a later deal may give out again.
#[no_mangle]
pub extern "C" fn bg_free(h: u32) {
    BOARDS.with_borrow_mut(|s| s.free(h));
}

/// Carries out `step` (`street::rules::steps::Step::number`) for `seat`: 1, or
/// 5 when it ended the game. A refusal changes nothing and draws nothing: -9 no
/// such game, -1 the game is over, -2 not this seat's turn, -10 not a step that
/// is open, in that order. A duel is never taken here, whatever the number:
/// only `bg_fight` fights one, so that no seat sends both picks.
#[no_mangle]
pub extern "C" fn bg_apply(h: u32, seat: u32, step: f64) -> i32 {
    with(h, |b| {
        if b.game.over() {
            return -1;
        }
        if seat as usize != b.game.turn() {
            return -2;
        }
        match Step::from_number(step) {
            Some(step) if !matches!(step, Step::Duel { .. }) => b.take(step),
            _ => BAD_INPUT,
        }
    })
    .unwrap_or(NO_TABLE)
}

/// Fights the duel that is open (`bg_duel`) for the player whose turn it is:
/// `mine` is that player's pick and `theirs` the owner's, each 1 strike, 2 guard
/// or 3 feint. Returns as `bg_apply` does. The host calls it once it holds both
/// picks and has shown neither; the picks of a bot and of a person who does not
/// answer are the host's to draw, from a source no player can work out.
#[no_mangle]
pub extern "C" fn bg_fight(h: u32, mine: u32, theirs: u32) -> i32 {
    with(h, |b| match (u8::try_from(mine), u8::try_from(theirs)) {
        (Ok(mine), Ok(theirs)) => b.take(Step::Duel { mine, theirs }),
        _ if b.game.over() => -1,
        _ => BAD_INPUT,
    })
    .unwrap_or(NO_TABLE)
}

/// The step a bot takes for the player whose turn it is, or -1 once the game is
/// over. 6, which `bg_apply` never takes, says the bot calls a duel: the host
/// draws the picks and calls `bg_fight`.
#[no_mangle]
pub extern "C" fn bg_bot(h: u32) -> f64 {
    let step = |g: &Game| match g.bot_step([STRIKE, STRIKE]) {
        Some(Step::Duel { .. }) => f64::from(DUEL),
        Some(step) => step.number(),
        None => -1.0,
    };
    with(h, |b| step(&b.game)).unwrap_or(f64::from(NO_TABLE))
}

/// The seat the player whose turn it is may challenge to a duel now, or -1.
#[no_mangle]
pub extern "C" fn bg_duel(h: u32) -> i32 {
    with(h, |b| b.game.duel().map_or(-1, |o| o as i32)).unwrap_or(NO_TABLE)
}

/// What everyone at the table may know, as JSON: whose turn it is, whether the
/// game is over, who won and how (`street::rules::Win`), who is worth most now,
/// the order of play, and the chances used so far, but
/// for the first `since`. With the steps the table accepted, all of them are the
/// whole game. Never the seed.
#[no_mangle]
pub extern "C" fn bg_view(h: u32, since: u32) -> u32 {
    with(h, |b| set_out(b.view(since as usize))).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use street::rules::{Aim, CHARMED, STOPS};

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
        // SAFETY: `join` returns 1,024 numbers, of which this reads the first 400; they stay in place until the next game on this thread.
        unsafe { std::slice::from_raw_parts(p, 400) }.to_vec()
    }

    #[test]
    fn a_bad_deal_or_handle_is_refused() {
        for mask in [0, 1, 8, 16, 17, 32 + 3, 256 + 3, u32::MAX] {
            assert_eq!(bg_new(1, 2, mask), BAD_INPUT, "{mask}");
        }
        assert_eq!((bg_apply(77, 0, 0.0), bg_bot(77), bg_view(77, 0)), (NO_TABLE, f64::from(NO_TABLE), 0));
        assert_eq!((bg_duel(77), bg_fight(77, 1, 1), bg_fight(77, 0, 300), bg_apply(77, 0, f64::NAN)), (NO_TABLE, NO_TABLE, NO_TABLE, NO_TABLE));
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
    fn the_module_holds_no_more_boards_than_it_may() {
        let all: Vec<u32> = (0..BOARDS_MOST).map(|i| bg_new(1, i as u32, 3) as u32).collect();
        assert_eq!((bg_new(1, 99, 3), bg_new(1, 99, 1)), (FULL, BAD_INPUT));
        bg_free(all[5]);
        assert_eq!(bg_new(1, 99, 3), all[5] as i32);
        for h in all {
            bg_free(h);
        }
    }

    #[test]
    fn a_refused_step_draws_nothing() {
        let (a, b) = (bg_new(5, 6, 15) as u32, bg_new(5, 6, 15) as u32);
        let turn = with(a, |x| x.game.turn() as u32).expect("a board");
        assert_eq!(bg_apply(a, (turn + 1) % 4, 0.0), TURN);
        assert_eq!((bg_apply(a, (turn + 1) % 4, f64::NAN), bg_apply(a, 9, 6.0)), (TURN, TURN), "the seat is checked before the number");
        assert_eq!((bg_duel(a), bg_fight(a, 1, 2), bg_fight(a, 0, 300)), (-1, BAD_INPUT, BAD_INPUT), "no duel is open");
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
    fn the_page_plays_the_same_game_from_the_steps_and_the_view() {
        let (mut contests, mut duels) = (0, 0);
        for game in 0..40u32 {
            let seats: u32 = [0b11, 0b1010, 0b0111, 0b1111][game as usize % 4];
            let mask = if game % 8 < 4 { seats | CHARMED } else { seats };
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
                assert!(mask & CHARMED != 0 || owner < 0, "game {game}: a duel in a game without charms");
                let before = numbers(&seen(h), "chances").len();
                if step == 6.0 {
                    duels += 1;
                    let (mine, theirs) = (1 + (game + duels) % 3, 1 + (game / 3 + duels) % 3);
                    assert!(owner >= 0 && owner as u32 != turn, "game {game}: {owner}");
                    if duels == 1 {
                        let was = (with(h, |b| b.game.clone()), seen(h));
                        for picks in 0..4_096u32 {
                            assert_eq!(bg_apply(h, turn, f64::from(6 | picks << 6)), BAD_INPUT, "bg_apply takes no duel: picks {picks}");
                        }
                        assert_eq!(bg_apply(h, owner as u32, f64::from(6 | 1 << 6 | 1 << 12)), TURN);
                        for (a, b) in [(0, 1), (1, 0), (4, 1), (1, 4), (257, 1), (1, u32::MAX)] {
                            assert_eq!(bg_fight(h, a, b), BAD_INPUT, "picks {a} and {b}");
                        }
                        assert_eq!((with(h, |b| b.game.clone()), seen(h)), was, "the refusals changed nothing");
                    }
                    let code = bg_fight(h, mine, theirs);
                    assert!(code == 1 || code == 5, "game {game}: {code}");
                    assert_eq!(bg_duel(h), -1, "one duel a stop");
                    step = Step::Duel { mine: mine as u8, theirs: theirs as u8 }.number();
                } else {
                    let code = bg_apply(h, turn, step);
                    assert!(code == 1 || code == 5, "{code}");
                }
                assert!(numbers(&seen(h), "chances").len() <= before + 1);
                steps.push(step);
            }
            let view = seen(h);
            assert!(view.contains(r#""over":true"#) && !view.contains("seed"));
            let (won, leader) = with(h, |b| (b.game.victory(), b.game.leader())).expect("a board");
            let (winner, how) = won.expect("a winner");
            assert!(view.contains(&format!(r#""winner":{winner},"how":{},"leader":{},"#, how as i32, leader.expect("a leader"))));
            assert_eq!((bg_apply(h, 0, 0.0), bg_apply(h, 9, f64::NAN), bg_fight(h, 1, 1), bg_fight(h, 0, 300)), (-1, -1, -1, -1), "over comes first");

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
                assert_eq!((there[1], there[2], there[5], there[324]), (1, g.plies() as i32, g.victory().map_or(-1, |v| v.0 as i32), -1));
                for (s, p) in g.players().iter().enumerate() {
                    assert_eq!(there[16 + s * 12..][..2], [p.at as i32, p.cash as i32], "game {game}, seat {s}");
                    assert_eq!(there[320 + s], p.charm.map_or(-1, i32::from), "game {game}, the charm of seat {s}");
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
