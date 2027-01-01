//! A plain C interface over the rules, for the page.
use street::rules::{steps::Step, *};
use std::cell::RefCell;

const LEN: usize = 1024;
const SEAT: usize = 16;
const PLOT: usize = 64;
const CHARM: usize = 320;
const DUEL_WITH: usize = 324;
const RECEIPT: usize = 330;
const DRAWN: usize = 340;
const LADDER: usize = 350;
const DUES: usize = 380;
const FOUGHT: usize = 390;
const OFFERS: usize = 400;

struct Table {
    game: Game,
    buf: [i32; LEN],
}

thread_local!(static TABLE: RefCell<Option<Table>> = const { RefCell::new(None) });

fn index(x: Option<usize>) -> i32 {
    x.map_or(-1, |x| x as i32)
}

fn code(a: Action) -> i32 {
    match a {
        Action::Move => 0,
        Action::Fly => 1,
        Action::Buy => 2,
        Action::Build => 4,
        Action::Skip => 6,
        Action::Rent(_) => 7,
        Action::Takeover(_) => 8,
        Action::Tax => 9,
        Action::Reward => 10,
        Action::Ferry => 12,
        Action::Host => 13,
        Action::Flight => 14,
        Action::Card => 15,
        Action::Duel(_) => 16,
    }
}

fn mask(squares: impl Iterator<Item = usize>) -> i32 {
    squares.fold(0u32, |m, i| m | 1 << i) as i32
}

fn first_cost(at: usize) -> u32 {
    value(at, if square(at) == Square::Beach { 1 } else { 2 })
}

fn write(t: &mut Table) {
    let g = &t.game;
    let turn = g.turn();
    let card = g.roll().filter(|_| square(g.players()[turn].at) == Square::Chance).map(Roll::card);
    let victory = g.victory();
    t.buf[..14].copy_from_slice(&[
        turn as i32,
        g.over().into(),
        g.plies() as i32,
        index(g.fair().map(|a| a.0)),
        g.fair().map_or(0, |a| a.1.into()),
        index(victory.map(|v| v.0)),
        victory.map_or(0, |v| v.1 as i32),
        index(g.road_works()),
        index(card),
        card.map_or(0, |c| g.targets(turn, c) as i32),
        g.roll().is_some().into(),
        mask((0..STOPS).filter(|&i| g.grouped(i))),
        g.next_fair().into(),
        g.flights() as i32,
    ]);
    let alive = mask(g.seats());
    for (s, p) in g.players().iter().enumerate() {
        let (have, need) = g.best_side(s);
        let (groups, lacking) = g.groups(s);
        t.buf[SEAT + s * 12..][..12].copy_from_slice(&[
            p.at as i32,
            p.cash as i32,
            p.stuck.into(),
            if p.flight { 1 } else { -1 },
            p.guard.into(),
            alive >> s & 1,
            g.worth(s) as i32,
            g.beaches(s) as i32,
            have as i32,
            need as i32,
            groups as i32,
            lacking as i32,
        ]);
    }
    for (s, p) in g.players().iter().enumerate() {
        t.buf[CHARM + s] = p.charm.map_or(-1, i32::from);
    }
    t.buf[DUEL_WITH] = index(g.duel());
    t.buf[DUEL_WITH + 1] = g.duel().map_or(0, |_| g.duel_rent(g.players()[turn].at) as i32);
    for (i, p) in g.plots().iter().enumerate() {
        t.buf[PLOT + i * 8..][..8].copy_from_slice(&[
            index(p.owner),
            p.level.into(),
            g.rent(i) as i32,
            first_cost(i) as i32,
            g.takeover(i) as i32,
            value(i, p.level) as i32,
            g.winning(i).into(),
            g.sale(i) as i32,
        ]);
    }
}

fn receipt(t: &mut Table, r: &Receipt) {
    let other = match r.action {
        Action::Rent(o) | Action::Takeover(o) | Action::Duel(o) => Some(o),
        _ => None,
    };
    t.buf[RECEIPT..][..8].copy_from_slice(&[
        r.seat as i32,
        r.from as i32,
        r.at as i32,
        code(r.action),
        r.amount as i32,
        (r.sold | r.drawn.map_or(0, |d| d.sold)) as i32,
        index(other),
        r.charm.map_or(-1, i32::from),
    ]);
    t.buf[FOUGHT..][..6].copy_from_slice(&r.duel.map_or([-1; 6], |d| {
        [d.picks[0].into(), d.picks[1].into(), d.charms[0].into(), d.charms[1].into(), d.won.into(), d.by as i32]
    }));
    t.buf[DRAWN..][..7].copy_from_slice(&r.drawn.map_or([-1; 7], |d| {
        [
            d.card as i32,
            index(d.target),
            d.hit as i32,
            index(d.paid.map(|p| p.0)),
            index(d.paid.map(|p| p.1)),
            d.paid.map_or(0, |p| p.2 as i32),
            index(d.lot),
        ]
    }));
    write(t);
}

/// Starts a game and returns where its state is kept, or null. `order` holds
/// the seats in the order they play, two bits each, the first one lowest.
#[no_mangle]
pub extern "C" fn start(seats: u32, order: u32) -> *const i32 {
    let order = std::array::from_fn(|k| (order >> (2 * k) & 3) as usize);
    begin(Game::new(seats as usize, 0).and_then(|g| g.in_order(order)))
}

/// Starts the game an online table dealt to the seats marked in bits 0 to 3 of
/// `mask`; `order` as for `start`, the seats not dealt in last. Bit 4 of `mask`
/// is a game with craft charms and duels. `replay` plays it on.
#[no_mangle]
pub extern "C" fn join(mask: u32, order: u32) -> *const i32 {
    let order = std::array::from_fn(|k| (order >> (2 * k) & 3) as usize);
    begin(Game::dealt(mask).and_then(|g| g.in_order(order)))
}

fn begin(game: Option<Game>) -> *const i32 {
    TABLE.with_borrow_mut(|t| {
        *t = game.map(|game| Table { game, buf: [0; LEN] });
        t.as_mut().map_or(std::ptr::null(), |t| {
            t.buf[RECEIPT + 7] = -1;
            t.buf[FOUGHT..][..6].fill(-1);
            write(t);
            t.buf.as_ptr()
        })
    })
}

/// Plays a step the table accepted (`step`). `chance` is the next number of the
/// table's list. Returns 0 if the step does not fit this game, 1 if it is done
/// and `chance` was not needed, 2 if it was used up.
#[no_mangle]
pub extern "C" fn replay(step: f64, chance: u32) -> u32 {
    TABLE.with_borrow_mut(|t| {
        let done = t.as_mut().and_then(|t| {
            let (step, turn, mut used) = (Step::from_number(step)?, t.game.turn(), 1);
            let r = t.game.apply(turn, step, |_| {
                used = 2;
                chance as usize
            });
            receipt(t, &r.ok()?);
            Some(used)
        });
        done.unwrap_or(0)
    })
}

/// The version of the rules this page plays (`street::rules::VERSION`). A page
/// joins no table whose version is another.
#[no_mangle]
pub extern "C" fn rules_version() -> u32 {
    VERSION
}

/// A decision as the number a table takes: `choice`, `target`, `lot` and `sell`
/// as for `decide`. A roll is choice 0 and a flight is choice 5 with its square as
/// `target`; both leave the rest at 99 and 0. Returns -1, which no table takes, for
/// a choice above 63, a target or lot that is neither a square nor 99, or choice
/// 6: a duel is fought by `fight`, with both picks.
#[no_mangle]
pub extern "C" fn step(choice: u32, target: u32, lot: u32, sell: u32) -> f64 {
    let spot = |x: u32| if x == 99 { Some(None) } else { on(x).map(Some) };
    let (Some(target), Some(lot), true) = (spot(target), spot(lot), choice < 64 && choice != u32::from(DUEL)) else {
        return -1.0;
    };
    Step::Choose { choice: choice as u8, aim: Aim { target, lot }, sell }.number()
}

/// Rolls for the active player. Returns 0 if it is not time to roll. In a game
/// with charms a player who passes Start gets the charm `n` modulo 5.
#[no_mangle]
pub extern "C" fn roll(n: u32) -> u32 {
    TABLE.with_borrow_mut(|t| {
        let done = t.as_mut().and_then(|t| {
            let charm = (n as usize % CHARMS) as u8;
            let r = t.game.start_with(Roll::new(n as usize)?, charm)?;
            receipt(t, &r);
            Some(())
        });
        done.is_some().into()
    })
}

fn on(x: u32) -> Option<usize> {
    Some(x as usize).filter(|&x| x < STOPS)
}

/// Flies the active player, who holds a ticket, to `square`; 99 leaves it to
/// the bot's pick. Returns 0 if that square is not open.
#[no_mangle]
pub extern "C" fn depart(square: u32) -> u32 {
    TABLE.with_borrow_mut(|t| {
        let done = t.as_mut().and_then(|t| {
            let r = t.game.depart(if square == 99 { None } else { Some(square as usize) })?;
            receipt(t, &r);
            Some(())
        });
        done.is_some().into()
    })
}

/// Carries out `choice`. `target` and `lot` aim a card; 99 leaves it to the
/// bot's pick. `sell` marks the squares the one who is short of cash gives up;
/// 0 leaves them to the rules. Returns 0 if the choice is not open.
#[no_mangle]
pub extern "C" fn decide(choice: u32, target: u32, lot: u32, sell: u32) -> u32 {
    TABLE.with_borrow_mut(|t| {
        let done = t.as_mut().and_then(|t| {
            let r = t.game.decide(choice as u8, Aim { target: on(target), lot: on(lot) }, sell)?;
            receipt(t, &r);
            Some(())
        });
        done.is_some().into()
    })
}

/// Works out whom `choice` leaves short of cash: the seat, the bill, what is
/// missing and the squares the rules would sell, at `DUES`. Returns 1 if there
/// is something to choose, 0 if nobody is short or nothing would be enough.
#[no_mangle]
pub extern "C" fn dues(choice: u32, target: u32, lot: u32) -> u32 {
    TABLE.with_borrow_mut(|t| {
        let Some(t) = t.as_mut() else { return 0 };
        let d = t.game.dues(choice as u8, Aim { target: on(target), lot: on(lot) });
        t.buf[DUES..][..4].copy_from_slice(&d.map_or([-1, 0, 0, 0], |d| [d.seat as i32, d.bill as i32, d.short as i32, d.sold as i32]));
        d.is_some_and(|d| d.open).into()
    })
}

/// The choice a bot makes now; 6 when it calls a duel, which `fight` fights.
#[no_mangle]
pub extern "C" fn bot() -> u32 {
    TABLE.with_borrow(|t| t.as_ref().map_or(0, |t| u32::from(if t.game.bot_duels() { DUEL } else { t.game.bot() })))
}

/// Fights the duel that is open (slot 324 names the owner) for the active
/// player: `mine` is that player's pick and `theirs` the owner's, each 1
/// strike, 2 guard or 3 feint. `chance` (0 or 1) settles it when the picks and
/// the charms are the same. Returns the step a table records for it
/// (`6 | mine << 6 | theirs << 12`), or -1 with nothing changed if no duel is
/// open or a pick or the chance is none.
#[no_mangle]
pub extern "C" fn fight(mine: u32, theirs: u32, chance: u32) -> f64 {
    TABLE.with_borrow_mut(|t| {
        let done = t.as_mut().and_then(|t| {
            let step = Step::Duel { mine: u8::try_from(mine).ok()?, theirs: u8::try_from(theirs).ok()? };
            let r = t.game.apply(t.game.turn(), step, |_| chance as usize).ok()?;
            receipt(t, &r);
            Some(step.number())
        });
        done.unwrap_or(-1.0)
    })
}

/// Lists the open choices: choice, action, amount, square, and for the choices
/// that change a square its level and rent afterwards and whether that wins.
#[no_mangle]
pub extern "C" fn offers() -> u32 {
    TABLE.with_borrow_mut(|t| {
        let Some(t) = t.as_mut() else { return 0 };
        let choices: Vec<u8> = t.game.choices().collect();
        for (n, &c) in choices.iter().enumerate() {
            let Some(r) = t.game.offer(c) else { continue };
            let mut row = [c.into(), code(r.action), r.amount as i32, r.at as i32, 0, 0, 0];
            if matches!(r.action, Action::Buy | Action::Build | Action::Takeover(_) | Action::Host) {
                let mut after = t.game.clone();
                after.decide(c, Aim::default(), 0);
                row[4] = after.plots()[r.at].level.into();
                row[5] = after.rent(r.at) as i32;
                row[6] = after.over().into();
            }
            t.buf[OFFERS + n * 7..][..7].copy_from_slice(&row);
        }
        choices.len() as u32
    })
}

/// The price and rent of each step at `at` for `seat`: House 1, 2, 3 and the
/// hotel, or one to four beaches. After them, the squares of its group.
#[no_mangle]
pub extern "C" fn ladder(at: u32, seat: u32) {
    TABLE.with_borrow_mut(|t| {
        let Some(t) = t.as_mut() else { return };
        let (at, seat) = (at as usize % STOPS, seat as usize % SEATS);
        for n in 0..4 {
            let level = n as u8 + 2;
            let step = match square(at) {
                Square::Beach => [price(at), BEACH_RENT[n + 1]],
                Square::City(_) => {
                    let below = if n > 0 || t.game.plots()[at].level == 1 { value(at, level - 1) } else { 0 };
                    [value(at, level) - below, t.game.rent_at(seat, at, level)]
                }
                _ => [0, 0],
            };
            t.buf[LADDER + n * 2..][..2].copy_from_slice(&step.map(|x| x as i32));
        }
        t.buf[LADDER + 8] = mask(group(at));
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(at: usize) -> i32 {
        TABLE.with_borrow(|t| t.as_ref().expect("a game").buf[at])
    }
    fn dice(a: u32, b: u32, card: u32) -> u32 {
        (a - 1) * 6 + b - 1 + card * 36
    }
    fn begin() {
        assert!(!start(2, 0b11_10_01_00).is_null());
    }
    fn squares(mask: i32) -> impl Iterator<Item = usize> {
        (0..STOPS).filter(move |&i| mask >> i & 1 == 1)
    }

    #[test]
    fn a_change_to_the_rules_changes_their_version() {
        let mut hash = 0x811c_9dc5_u32;
        for game in 0..12 {
            assert!(!start(2 + game % 3, 0b11_10_01_00).is_null());
            for n in 0..400 {
                if read(1) == 1 {
                    break;
                }
                if depart(99) == 0 {
                    roll((game * 1_000 + n) * 7919 % ROLLS as u32);
                }
                while read(10) == 1 && read(1) == 0 {
                    assert_eq!(decide(bot(), 99, 99, 0), 1);
                }
                hash = (0..320).fold(hash, |h, at| (h ^ read(at) as u32).wrapping_mul(16_777_619));
            }
        }
        assert_eq!((rules_version(), hash), (2, 0x3387_008d), "raise VERSION with the new hash, or games in play drift");
    }

    #[test]
    fn the_page_writes_a_step_only_for_what_means_something() {
        assert_eq!([step(0, 99, 99, 0), step(5, 99, 99, 0), step(5, 1, 99, 0), step(1, 99, 99, 0)], [0.0, 5.0, 133.0, 1.0]);
        assert_eq!([step(64, 99, 99, 0), step(65, 99, 99, 0), step(5, 40, 99, 0), step(1, 99, 32, 0)], [-1.0; 4]);
        assert_eq!([step(6, 99, 99, 0), step(6, 0, 1, 0), step(6, 2, 2, 0)], [-1.0; 3], "a duel is no plain step");
        assert_eq!(Step::from_number(-1.0), None);
    }

    #[test]
    fn a_chance_that_cannot_be_leaves_the_game_as_it_was() {
        assert!(!join(0b11, 0b11_10_01_00).is_null());
        let all = || TABLE.with_borrow(|t| t.as_ref().map(|t| (t.game.clone(), t.buf)));
        let before = all();
        assert_eq!((replay(0.0, 324), replay(0.0, u32::MAX), replay(1.0, 0), replay(-1.0, 0)), (0, 0, 0, 0));
        assert!(all() == before);
        assert_eq!((replay(0.0, 1), read(SEAT), replay(1.0, 0)), (2, 3, 1));
    }

    #[test]
    fn the_page_reads_the_charms_and_a_duel_from_the_record() {
        assert!(!join(0b11, 0b11_10_01_00).is_null());
        assert_eq!((replay(0.0, 324), read(CHARM), read(DUEL_WITH)), (0, -1, -1), "no charm in a game without them");
        assert!(!join(0b11 | CHARMED, 0b11_10_01_00).is_null());
        assert!((FOUGHT..FOUGHT + 6).chain([RECEIPT + 7]).all(|at| read(at) == -1), "nothing fought or drawn yet");
        for (n, at) in [(dice(6, 6, 0), 12), (dice(6, 6, 0), 24)] {
            for seat in 0..2 {
                assert_eq!((replay(0.0, n + 4 * 324), read(SEAT + seat * 12), read(RECEIPT + 7), read(CHARM + seat)), (2, at, -1, -1));
                assert_eq!((read(DUEL_WITH), replay(1.0, 0)), (-1, 1));
            }
        }
        let lap = dice(4, 5, 0) + 3 * 324;
        assert_eq!((replay(0.0, lap), read(SEAT), read(RECEIPT + 7), read(CHARM), replay(1.0, 0)), (2, 1, 3, 3, 1));
        assert_eq!((replay(0.0, lap), read(SEAT + 12), read(CHARM + 1), read(DUEL_WITH)), (2, 1, 3, 0));
        let duel = Step::Duel { mine: GUARD, theirs: GUARD }.number();
        assert_eq!((duel, replay(duel, 2)), (f64::from(6 | 2 << 6 | 2 << 12), 0), "a draw that cannot be");
        assert_eq!(replay(duel, 1), 2);
        assert_eq!([read(RECEIPT + 3), read(RECEIPT + 4), read(RECEIPT + 6)], [16, 180_000, 0]);
        assert_eq!((0..6).map(|k| read(FOUGHT + k)).collect::<Vec<_>>(), [2, 2, 3, 3, 0, 2]);
        assert_eq!([read(CHARM), read(CHARM + 1), read(DUEL_WITH), read(0)], [-1, -1, -1, 0]);
    }

    #[test]
    fn the_page_rolls_a_charm_and_fights_a_duel_with_two_picks() {
        assert!(!join(0b11 | CHARMED, 0b11_10_01_00).is_null());
        for (n, at) in [(dice(6, 6, 0), 12), (dice(6, 6, 0), 24)] {
            for seat in 0..2 {
                assert_eq!((roll(n), read(SEAT + seat * 12), read(RECEIPT + 7), decide(1, 99, 99, 0)), (1, at, -1, 1));
            }
        }
        let lap = dice(4, 5, 0);
        assert_eq!((roll(lap), read(SEAT), read(RECEIPT + 7), read(CHARM), decide(1, 99, 99, 0)), (1, 1, 2, 2, 1));
        assert_eq!((roll(lap + 180), read(SEAT + 12), read(CHARM + 1), read(DUEL_WITH), read(DUEL_WITH + 1)), (1, 1, 2, 0, 180_000));
        let before = TABLE.with_borrow(|t| t.as_ref().map(|t| t.game.clone()));
        assert_eq!([fight(0, 1, 0), fight(1, 4, 0), fight(300, 1, 0), fight(2, 2, 2), step(6, 1, 1, 0)], [-1.0; 5]);
        assert!(TABLE.with_borrow(|t| t.as_ref().map(|t| t.game.clone())) == before, "a refused duel changes nothing");
        assert_eq!(fight(2, 2, 1), f64::from(6 | 2 << 6 | 2 << 12));
        assert_eq!([read(RECEIPT + 3), read(RECEIPT + 4), read(RECEIPT + 6)], [16, 180_000, 0]);
        assert_eq!((0..6).map(|k| read(FOUGHT + k)).collect::<Vec<_>>(), [2, 2, 2, 2, 0, 2]);
        assert_eq!([read(CHARM), read(CHARM + 1), read(DUEL_WITH), read(DUEL_WITH + 1), read(0)], [-1, -1, -1, 0, 0]);
        assert_eq!(fight(1, 1, 0), -1.0, "no duel is open");
    }

    #[test]
    fn a_bot_at_the_page_calls_duels_and_the_page_fights_them() {
        let mut duels = 0;
        for game in 0..12 {
            assert!(!join([0b11, 0b111, 0b1111][game as usize % 3] | CHARMED, 0b11_10_01_00).is_null());
            for n in 0..400 {
                if read(1) == 1 {
                    break;
                }
                if depart(99) == 0 {
                    roll((game * 1_000 + n) * 7919 % ROLLS as u32);
                }
                while read(10) == 1 && read(1) == 0 {
                    if bot() == 6 {
                        assert!(read(DUEL_WITH) >= 0 && fight(1 + n % 3, 1 + (n + game) % 3, n % 2) > 0.0, "game {game}");
                        duels += 1;
                    } else {
                        assert_eq!(decide(bot(), 99, 99, 0), 1);
                    }
                }
            }
        }
        assert!(duels > 0, "no bot called a duel");
    }

    #[test]
    fn the_page_sells_a_ticket_and_flies_with_it() {
        begin();
        assert_eq!((depart(99), read(13), read(SEAT + 3)), (0, 0, -1));
        for (a, b) in [(1, 2), (1, 1)] {
            assert_eq!((roll(dice(6, 6, 0)), read(SEAT)), (1, read(RECEIPT + 2)));
            if read(SEAT) == 24 {
                break;
            }
            assert_eq!((decide(1, 99, 99, 0), roll(dice(a, b, 0)), decide(1, 99, 99, 0)), (1, 1, 1));
        }
        assert_eq!(offers(), 2);
        assert_eq!([0, 1, 2, 3].map(|k| read(OFFERS + 7 + k)), [3, 14, AIR_FARE as i32, 24]);
        assert_eq!((decide(3, 99, 99, 0), read(SEAT + 3), read(13)), (1, 1, 0));
        assert_eq!((roll(dice(1, 1, 0)), decide(1, 99, 99, 0)), (1, 1));
        assert_eq!(read(0), 0);
        let open: Vec<usize> = squares(read(13)).collect();
        assert_eq!((open.len(), open.contains(&12), open.contains(&3), open.contains(&5)), (20, true, false, false));
        assert_eq!((depart(3), depart(7), depart(40)), (0, 0, 0));
        assert_eq!((depart(1), [0, 1, 2, 3, 4].map(|k| read(RECEIPT + k))), (1, [0, 24, 1, 1, 0]));
        assert_eq!((read(SEAT + 3), read(13), read(10)), (-1, 0, 1));
    }

    #[test]
    fn the_page_reads_the_groups_and_the_win_they_bring() {
        for game in 0..200u32 {
            begin();
            let mut missing = [0; 2];
            for n in 0..2_000 {
                if read(1) == 1 {
                    break;
                }
                if depart(99) == 0 {
                    roll((game * 1_000 + n) * 7919 % ROLLS as u32);
                }
                while read(10) == 1 && read(1) == 0 {
                    missing = [0, 1].map(|s| read(SEAT + s * 12 + 11));
                    assert_eq!(decide(bot(), 99, 99, 0), 1);
                }
            }
            if read(1) == 0 || read(6) != Win::Groups as i32 {
                continue;
            }
            let w = read(5) as usize;
            assert_eq!((read(6), missing[w]), (3, 1));
            assert_eq!([10, 11].map(|k| read(SEAT + w * 12 + k)), [3, 0]);
            let lit: Vec<usize> = (0..STOPS).filter(|&i| read(PLOT + i * 8 + 6) == 1).collect();
            let whole: Vec<usize> = squares(read(11)).filter(|&i| read(PLOT + i * 8) == w as i32).collect();
            assert_eq!(lit, whole);
            return;
        }
        panic!("no game was won with three groups");
    }

    #[test]
    fn the_ladder_shows_what_the_next_level_costs_on_bare_land_too() {
        let mut bare = 0;
        begin();
        for n in 0..100_000 {
            if read(1) == 1 {
                begin();
            }
            if depart(99) == 0 {
                roll(n * 7919 % ROLLS as u32);
            }
            while read(10) == 1 && read(1) == 0 {
                assert_eq!(decide(bot(), 99, 99, 0), 1);
            }
            for at in (0..STOPS).filter(|&i| matches!(square(i), Square::City(_))) {
                let (owner, level) = (read(PLOT + at * 8), read(PLOT + at * 8 + 1));
                if owner < 0 || level >= HOTEL as i32 {
                    continue;
                }
                let next = TABLE.with_borrow(|t| t.as_ref().and_then(|t| t.game.next_level(owner as usize, at)));
                ladder(at as u32, owner as u32);
                assert_eq!(Some(read(LADDER + (level as usize - 1) * 2)), next.map(|(_, cost)| cost as i32));
                bare += u32::from(level == 1);
            }
            if bare > 0 {
                return;
            }
        }
        panic!("no roof ever leaked down to bare land");
    }

    #[test]
    fn the_page_reads_the_dues_and_sends_the_sale() {
        begin();
        for n in 0..100_000 {
            if read(1) == 1 {
                begin();
            }
            if depart(99) == 0 {
                roll(n * 7919 % ROLLS as u32);
            }
            while read(10) == 1 && read(1) == 0 {
                let c = bot();
                let open = dues(c, 99, 99);
                let [seat, bill, short, pick] = [0, 1, 2, 3].map(|k| read(DUES + k));
                if open == 0 {
                    assert_eq!(decide(c, 99, 99, 0), 1);
                    continue;
                }
                let cash = read(SEAT + seat as usize * 12 + 1);
                assert_eq!(short, bill - cash);
                assert!(squares(pick).all(|i| read(PLOT + i * 8) == seat));
                let all = mask((0..STOPS).filter(|&i| read(PLOT + i * 8) == seat));
                assert_eq!(decide(c, 99, 99, !all as u32), 0);
                assert_eq!(decide(c, 99, 99, all as u32), 1);
                assert_eq!(read(RECEIPT + 5), all);
                return;
            }
        }
        panic!("nobody was ever short of cash");
    }
}
