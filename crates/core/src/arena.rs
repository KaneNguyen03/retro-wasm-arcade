//! The judge of a bomb arena round (`docs/adr/0011`): it plays the room's
//! log again with `crates/arena` and says where each seat finished. No
//! input makes it panic: a log is checked whole before a tick of it is
//! played (`proto::ArenaLog::parse`).

use alloc::vec::Vec;
use arena::bot::{play_from, Bot, LEVELS};
pub use arena::bot::{Level, EASY, NORMAL};
use arena::{Arena, Event, Input, ANIMALS, ASSEMBLY_HALL, DOWN, LEFT, MAPS, RIGHT, SEATS, UP};
use proto::{arena_code, arena_input, arena_is_tick_code, ArenaLog, ArenaLogError, ArenaTick, ARENA_BOT_TAKES, ARENA_PERSON_TAKES};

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
/// bot played while their robot stood (bit s for seat s): a person whose
/// robot was knocked out and who then left keeps their place's points.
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
            if arena.seats.get(usize::from(seat)).is_some_and(|p| p.alive) {
                *played |= 1 << seat;
            }
        }
    }
    Some(inputs)
}

/// A round a tick at a time: what the judge plays a log with, and what a
/// room steps as it sends each tick, so the room's own arena is the
/// judge's (`docs/adr/0011`, amended 2026-12-21).
pub struct Round {
    arena: Arena,
    bots: [Option<Bot>; SEATS],
    played: u8,
    ranks: Option<[u8; SEATS]>,
    events: Vec<Event>,
}

impl Round {
    /// A round on map `map` (`arena::MAPS`) of one seat an animal of
    /// `animals` (`arena::ANIMALS`) from seat 0, or none unless 2 to 4
    /// play, each an animal there is, on a map there is.
    pub fn new(map: u8, animals: &[u8]) -> Option<Round> {
        let known = (2..=SEATS).contains(&animals.len()) && animals.iter().all(|animal| usize::from(*animal) < ANIMALS.len());
        let map = MAPS.get(usize::from(map)).filter(|_| known)?;
        Some(Round { arena: Arena::of(map, animals), bots: [None; SEATS], played: 0, ranks: None, events: Vec::new() })
    }

    /// Plays one tick: each seat's code in it, and the tick's random
    /// number. Refuses, changing nothing, what a log may not hold: a code
    /// that is none of a tick's, any but 0 for a seat that does not play, a
    /// bot for a seat a bot plays, a person taking back a seat no bot
    /// plays, an input for a seat a bot plays. A round that is over stays
    /// as it is.
    pub fn step(&mut self, codes: [u8; SEATS], random: u32) -> Result<(), Refused> {
        if self.arena.over {
            return Ok(());
        }
        let playing = self.arena.players;
        if !codes.iter().zip(0u8..).all(|(code, seat)| if seat < playing { arena_is_tick_code(*code) } else { *code == 0 }) {
            return Err(Refused::Malformed);
        }
        let (mut bots, mut played) = (self.bots, self.played);
        let tick = ArenaTick { tick: self.arena.tick, codes, random };
        let inputs = inputs(&self.arena, &tick, &mut bots, &mut played).ok_or(Refused::Malformed)?;
        (self.bots, self.played) = (bots, played);
        self.events.clear();
        self.arena.step(&inputs, random, &mut self.events);
        self.ranks = self.events.iter().find_map(|e| if let Event::End { ranks } = e { Some(*ranks) } else { None });
        Ok(())
    }

    pub fn over(&self) -> bool {
        self.arena.over
    }

    /// The ticks played.
    pub fn tick(&self) -> u32 {
        self.arena.tick
    }

    /// `Arena::hash` of the state now: what a client in step reports.
    pub fn hash(&self) -> u64 {
        self.arena.hash()
    }

    /// The seats a bot has played while their robot stood (bit s for seat s).
    pub fn bots(&self) -> u8 {
        self.played
    }

    /// The round's verdict, once it is over.
    pub fn verdict(&self) -> Option<Verdict> {
        self.ranks.map(|ranks| Verdict { ranks, ticks: self.arena.tick, hash: self.arena.hash(), bots: self.played })
    }
}

fn play(log: &ArenaLog, strict: bool) -> Result<Verdict, Refused> {
    let mut round = log.animals.get(..usize::from(log.players)).and_then(|animals| Round::new(log.map, animals)).ok_or(Refused::Malformed)?;
    for tick in log.ticks() {
        if round.over() {
            if strict {
                return Err(Refused::NotReproducible);
            }
            break;
        }
        round.step(tick.codes, tick.random)?;
    }
    round.verdict().ok_or(Refused::Unfinished)
}

fn read(log: &[u8]) -> Result<ArenaLog<'_>, Refused> {
    ArenaLog::parse(log).map_err(|e| if e == ArenaLogError::TooLong { Refused::TooLong } else { Refused::Malformed })
}

/// Plays `log` again up to the round's end, whatever hash it names and
/// whatever ticks follow the end: for a room that has lost the arena it
/// steps itself (`docs/adr/0011`, amended 2026-12-21). A room steps a lost
/// arena again a few hundred ticks an event, not with one call to this.
pub fn replay(log: &[u8]) -> Result<Verdict, Refused> {
    play(&read(log)?, false)
}

/// The judge: `log` must be one whole round, no tick past its end, that
/// ends in the state it names. That hash is no authenticator: anyone can
/// seal a log. So the room decides with the arena it steps itself, and a
/// client whose hash differs is out of step, never a reason to void the
/// round. No log leaves the room; one that comes back from outside its
/// service binding (a client's upload, a replay kept where others can
/// write) would need a signature as well (`docs/adr/0011`, amended
/// 2026-12-22).
pub fn judge(log: &[u8]) -> Result<Verdict, Refused> {
    let log = read(log)?;
    play(&log, true).and_then(|verdict| if verdict.hash == log.hash { Ok(verdict) } else { Err(Refused::NotReproducible) })
}

/// A whole round of bots at `levels` on map `map` (`arena::bot::play_from`),
/// the bot of seat s the animal `animals[s]` and a Crab past its end,
/// as a room would log it, sealed: for the tests, the parity fixture and the count
/// behind `proto::ARENA_SEAT_MESSAGES`. Each `(tick, seat, code)` of
/// `swaps` puts `code` in the log, `proto::ARENA_BOT_TAKES` plus a level
/// or `proto::ARENA_PERSON_TAKES`, and has that bot play the seat or gives
/// it back. `each` is given the arena before every tick and that tick's
/// inputs.
pub fn bots_log(map: u8, animals: &[u8], levels: &[Level], seed: u64, swaps: &[(u32, u8, u8)], mut each: impl FnMut(&Arena, &[Input; SEATS])) -> Vec<u8> {
    let animals: Vec<u8> = (0..levels.len().min(SEATS)).map(|seat| animals.get(seat).copied().unwrap_or(0)).collect();
    let mut log = ArenaLog::start(map, &animals);
    let mut taken: [Option<Bot>; SEATS] = [None; SEATS];
    let end = play_from(Arena::of(MAPS.get(usize::from(map)).unwrap_or(&ASSEMBLY_HALL), &animals), levels, seed, |arena, inputs, random| {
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

/// A round of two for the tests and the parity fixture, built by stepping
/// `crates/arena` with `Arena::heading` itself, not through the judge:
/// seat 0 is a person holding two keys and seat 1 stands still. Seat 0
/// holds right; from tick 10 it presses up, the map's edge, while it still
/// holds right, and every 40 ticks it changes the pair it holds, so the
/// key held turns it where the key pressed last cannot.
pub fn two_keys_log(seed: u32) -> Vec<u8> {
    let pairs = [(UP, RIGHT), (DOWN, RIGHT), (UP, LEFT), (DOWN, LEFT)];
    let mut arena = Arena::new(&ASSEMBLY_HALL, 2);
    let (mut log, mut events) = (ArenaLog::start(0, &[0; 2]), Vec::new());
    while !arena.over {
        let random = arena.tick.wrapping_mul(0x9E37_79B9) ^ seed;
        let (newest, also) = match arena.tick.checked_sub(10) {
            Some(t) => pairs.get((t / 40 % 4) as usize).copied().unwrap_or((0, 0)),
            None => (RIGHT, 0),
        };
        let mut inputs = [Input::default(); SEATS];
        inputs[0] = Input { dir: arena.heading(0, newest, also), plant: false };
        ArenaLog::push(&mut log, &ArenaTick { tick: arena.tick, codes: [arena_code(newest, also, false), 0, 0, 0], random });
        events.clear();
        arena.step(&inputs, random, &mut events);
    }
    ArenaLog::seal(&mut log, arena.hash());
    log
}
