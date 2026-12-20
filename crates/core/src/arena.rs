//! The judge of a bomb arena round (`docs/adr/0011`): it plays the room's
//! log again with `crates/arena` and says where each seat finished. No
//! input makes it panic: a log is checked whole before a tick of it is
//! played (`proto::ArenaLog::parse`).

use alloc::vec::Vec;
pub use arena::bot::{Level, EASY, NORMAL};
use arena::bot::Bot;
use arena::{Arena, Event, Input, ASSEMBLY_HALL, SEATS};
use proto::{arena_code, arena_input, ArenaLog, ArenaLogError, ArenaTick};

/// Why the judge refuses a log. The number is the code `ar_judge` of
/// `crates/core-wasm` returns, negated.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Refused {
    /// Not a log: its head, a tick cut short, a code no input has, or an
    /// input for a seat that does not play.
    Malformed = 1,
    /// More ticks than a round has.
    TooLong = 2,
    /// The round is not over where the log ends.
    Unfinished = 3,
    /// The round was over before the log ends, or it did not end in the
    /// state the log says.
    NotReproducible = 4,
}

/// A round as the judge played it: each seat's place (`arena::Event::End`),
/// the ticks it lasted and the hash of the state it ended in.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Verdict {
    pub ranks: [u8; SEATS],
    pub ticks: u32,
    pub hash: u64,
}

fn play(log: &ArenaLog) -> Result<Verdict, Refused> {
    let mut arena = Arena::new(&ASSEMBLY_HALL, log.players);
    let (mut events, mut ranks) = (Vec::new(), None);
    for tick in log.ticks() {
        if arena.over {
            return Err(Refused::NotReproducible);
        }
        let inputs = tick.codes.map(arena_input).map(|(dir, plant)| Input { dir, plant });
        events.clear();
        arena.step(&inputs, tick.random, &mut events);
        ranks = events.iter().find_map(|e| if let Event::End { ranks } = e { Some(*ranks) } else { None });
    }
    let ranks = ranks.ok_or(Refused::Unfinished)?;
    Ok(Verdict { ranks, ticks: arena.tick, hash: arena.hash() })
}

fn read(log: &[u8]) -> Result<ArenaLog<'_>, Refused> {
    ArenaLog::parse(log).map_err(|e| if e == ArenaLogError::TooLong { Refused::TooLong } else { Refused::Malformed })
}

/// Plays `log` again, whatever hash it names: what the room does when its
/// clients disagree, and its state decides.
pub fn replay(log: &[u8]) -> Result<Verdict, Refused> {
    play(&read(log)?)
}

/// The judge: `log` must be one whole round that ends in the state it
/// names.
pub fn judge(log: &[u8]) -> Result<Verdict, Refused> {
    let log = read(log)?;
    play(&log).and_then(|verdict| if verdict.hash == log.hash { Ok(verdict) } else { Err(Refused::NotReproducible) })
}

/// A whole round of bots at `levels` as a room would log it, sealed, with
/// each tick's number drawn from `seed`: for the tests, the parity fixture
/// and the count behind `proto::ARENA_SEAT_MESSAGES`. `each` is given the
/// arena before every tick and that tick's inputs.
pub fn bots_log(levels: &[Level], seed: u64, mut each: impl FnMut(&Arena, &[Input; SEATS])) -> Vec<u8> {
    let players = levels.len().min(SEATS) as u8;
    let mut arena = Arena::new(&ASSEMBLY_HALL, players);
    let mut bots: Vec<Bot> = levels.iter().map(|level| Bot::new(*level)).collect();
    let (mut log, mut events, mut random) = (ArenaLog::start(players), Vec::new(), seed as u32);
    while !arena.over {
        random = random.wrapping_mul(1_664_525).wrapping_add(1_013_904_223) ^ (seed >> 32) as u32;
        let mut inputs = [Input::default(); SEATS];
        for ((input, bot), seat) in inputs.iter_mut().zip(&mut bots).zip(0u8..) {
            *input = bot.input(&arena, seat, random);
        }
        each(&arena, &inputs);
        ArenaLog::push(&mut log, &ArenaTick { tick: arena.tick, codes: inputs.map(|i| arena_code(i.dir, i.plant)), random });
        events.clear();
        arena.step(&inputs, random, &mut events);
    }
    ArenaLog::seal(&mut log, arena.hash());
    log
}
