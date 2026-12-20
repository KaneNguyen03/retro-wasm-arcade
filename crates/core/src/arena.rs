//! The judge of a bomb arena round (`docs/adr/0011`): it plays the room's
//! log again with `crates/arena` and says where each seat finished. No
//! input makes it panic: a log is checked whole before a tick of it is
//! played (`proto::ArenaLog::parse`).

use alloc::vec::Vec;
use arena::bot::{play_round, Bot, LEVELS};
pub use arena::bot::{Level, EASY, NORMAL};
use arena::{Arena, Event, Input, ASSEMBLY_HALL, SEATS};
use proto::{arena_code, arena_input, ArenaLog, ArenaLogError, ArenaTick, ARENA_BOT_TAKES, ARENA_PERSON_TAKES};

/// Why the judge refuses a log. The number is the code `ar_judge` of
/// `crates/core-wasm` returns, negated.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Refused {
    /// Not a log: its head, a tick cut short, a code out of range, a code
    /// for a seat that does not play; or a bot taking a seat a bot plays, a
    /// person taking back a seat no bot plays, or an input for a seat a bot
    /// plays.
    Malformed = 1,
    /// More ticks than a round has.
    TooLong = 2,
    /// The round is not over where the log ends.
    Unfinished = 3,
    /// The round was over before the log ends, or it did not end in the
    /// state the log names.
    NotReproducible = 4,
}

/// A round as the judge played it: each seat's place (`arena::Event::End`),
/// the ticks it lasted, the hash of the state it ended in, and the seats a
/// bot played in any tick (bit s for seat s).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Verdict {
    pub ranks: [u8; SEATS],
    pub ticks: u32,
    pub hash: u64,
    pub bots: u8,
}

fn inputs(arena: &Arena, tick: &ArenaTick, bots: &mut [Option<Bot>; SEATS], played: &mut u8) -> Option<[Input; SEATS]> {
    let mut inputs = [Input::default(); SEATS];
    for (((input, bot), code), seat) in inputs.iter_mut().zip(bots.iter_mut()).zip(tick.codes).zip(0u8..) {
        match code.checked_sub(ARENA_BOT_TAKES) {
            Some(level) if code < ARENA_PERSON_TAKES && bot.is_none() => *bot = Some(Bot::new(*LEVELS.get(usize::from(level))?)),
            Some(_) if code == ARENA_PERSON_TAKES && bot.is_some() => *bot = None,
            None if bot.is_none() => {
                let (newest, also, plant) = arena_input(code);
                *input = Input { dir: arena.heading(seat, newest, also), plant };
            }
            None if code == 0 => {}
            _ => return None,
        }
        if let Some(bot) = bot {
            *input = bot.input(arena, seat, tick.random);
            *played |= 1 << seat;
        }
    }
    Some(inputs)
}

fn play(log: &ArenaLog, strict: bool) -> Result<Verdict, Refused> {
    let mut arena = Arena::new(&ASSEMBLY_HALL, log.players);
    let (mut bots, mut played, mut events, mut ranks) = ([None; SEATS], 0, Vec::new(), None);
    for tick in log.ticks() {
        if arena.over {
            if strict {
                return Err(Refused::NotReproducible);
            }
            break;
        }
        let inputs = inputs(&arena, &tick, &mut bots, &mut played).ok_or(Refused::Malformed)?;
        events.clear();
        arena.step(&inputs, tick.random, &mut events);
        ranks = events.iter().find_map(|e| if let Event::End { ranks } = e { Some(*ranks) } else { None });
    }
    let ranks = ranks.ok_or(Refused::Unfinished)?;
    Ok(Verdict { ranks, ticks: arena.tick, hash: arena.hash(), bots: played })
}

fn read(log: &[u8]) -> Result<ArenaLog<'_>, Refused> {
    ArenaLog::parse(log).map_err(|e| if e == ArenaLogError::TooLong { Refused::TooLong } else { Refused::Malformed })
}

/// Plays `log` again up to the round's end, whatever hash it names and
/// whatever ticks follow the end: the room steps no rules, so its log goes
/// on until its clients report the end, and when they disagree this
/// decides.
pub fn replay(log: &[u8]) -> Result<Verdict, Refused> {
    play(&read(log)?, false)
}

/// The judge: `log` must be one whole round, no tick past its end, that
/// ends in the state it names.
pub fn judge(log: &[u8]) -> Result<Verdict, Refused> {
    let log = read(log)?;
    play(&log, true).and_then(|verdict| if verdict.hash == log.hash { Ok(verdict) } else { Err(Refused::NotReproducible) })
}

/// A whole round of bots at `levels` (`arena::bot::play_round`) as a room
/// would log it, sealed: for the tests, the parity fixture and the count
/// behind `proto::ARENA_SEAT_MESSAGES`. Each `(tick, seat, code)` of
/// `swaps` puts `code` in the log, `proto::ARENA_BOT_TAKES` plus a level
/// or `proto::ARENA_PERSON_TAKES`, and has that bot play the seat or gives
/// it back. `each` is given the arena before every tick and that tick's
/// inputs.
pub fn bots_log(levels: &[Level], seed: u64, swaps: &[(u32, u8, u8)], mut each: impl FnMut(&Arena, &[Input; SEATS])) -> Vec<u8> {
    let mut log = ArenaLog::start(levels.len().min(SEATS) as u8);
    let mut taken: [Option<Bot>; SEATS] = [None; SEATS];
    let end = play_round(levels, seed, |arena, inputs, random| {
        let mut codes = inputs.map(|i| arena_code(i.dir, 0, i.plant));
        for (((code, input), bot), seat) in codes.iter_mut().zip(inputs.iter_mut()).zip(taken.iter_mut()).zip(0u8..) {
            let swap = swaps.iter().find(|s| s.0 == arena.tick && s.1 == seat).map(|s| s.2);
            if let Some(swap) = swap {
                *bot = swap.checked_sub(ARENA_BOT_TAKES).and_then(|level| LEVELS.get(usize::from(level))).map(|level| Bot::new(*level));
                *input = Input::default();
            }
            if let Some(bot) = bot {
                *input = bot.input(arena, seat, random);
                *code = 0;
            }
            *code = swap.unwrap_or(*code);
        }
        each(arena, inputs);
        ArenaLog::push(&mut log, &ArenaTick { tick: arena.tick, codes, random });
    });
    ArenaLog::seal(&mut log, end.hash());
    log
}
