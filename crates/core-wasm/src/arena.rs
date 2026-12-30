use super::set_out;
use arcade_core::arena::{judge, replay, Refused, Round, Verdict};
use arcade_core::hand_points;
use std::cell::RefCell;

const NO_ROUND: i32 = -9;

thread_local! {
    static AR_IN: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    static ROUNDS: RefCell<Vec<Option<Round>>> = const { RefCell::new(Vec::new()) };
}

fn with_round<R>(h: u32, f: impl FnOnce(&mut Round) -> R) -> Option<R> {
    ROUNDS.with(|rounds| rounds.borrow_mut().get_mut(h as usize).and_then(|slot| slot.as_mut()).map(f))
}

/// A round of `players` seats on map `map` for a room to step a tick at a
/// time (`arcade_core::arena::Round`, the judge's own steps), `animals`
/// holding each seat's animal in 2 bits from seat 0 as a log's head does:
/// its handle, or `u32::MAX` unless 2 to 4 seats play on a map there is
/// and `animals` names none for a seat that does not play. A trap in the
/// module loses every handle; the room then makes a new one and steps it
/// again from its log.
#[no_mangle]
pub extern "C" fn ar_new(players: u32, map: u32, animals: u32) -> u32 {
    let (Ok(players), Ok(map)) = (usize::try_from(players), u8::try_from(map)) else { return u32::MAX };
    let seats = [0, 2, 4, 6].map(|shift| (animals >> shift & 3) as u8);
    let seated = seats.get(..players).filter(|_| players >= 4 || animals >> (2 * players) == 0);
    let Some(round) = seated.and_then(|animals| Round::new(map, animals)) else { return u32::MAX };
    ROUNDS.with(|rounds| {
        let mut rounds = rounds.borrow_mut();
        let free = rounds.iter().position(|slot| slot.is_none());
        match free.and_then(|i| rounds.get_mut(i)) {
            Some(slot) => *slot = Some(round),
            None => rounds.push(Some(round)),
        }
        free.unwrap_or(rounds.len().saturating_sub(1)) as u32
    })
}

#[no_mangle]
pub extern "C" fn ar_free(h: u32) {
    ROUNDS.with(|rounds| {
        if let Some(slot) = rounds.borrow_mut().get_mut(h as usize) {
            *slot = None;
        }
    });
}

/// Plays one tick of round `h`: `codes` holds each seat's code of the tick
/// in 6 bits from seat 0, as a log does, and `random` is the tick's
/// number. 0 while the round goes on and 1 once it is over (it then stays
/// as it is); minus `Refused::Malformed` for a tick a log may not hold,
/// which changes nothing; -9 for no such round.
#[no_mangle]
pub extern "C" fn ar_step(h: u32, codes: u32, random: u32) -> i32 {
    let step = |round: &mut Round| {
        if codes >> 24 != 0 {
            return -(Refused::Malformed as i32);
        }
        match round.step([0, 6, 12, 18].map(|shift| (codes >> shift & 63) as u8), random) {
            Ok(()) => i32::from(round.over()),
            Err(refused) => -(refused as i32),
        }
    };
    with_round(h, step).unwrap_or(NO_ROUND)
}

fn state_json(round: &Round) -> String {
    let [a, b, c, d] = round.verdict().map_or([0; 4], |v| v.ranks);
    format!(r#"{{"tick":{},"over":{},"hash":"{:016x}","ranks":[{a},{b},{c},{d}],"bots":{}}}"#, round.tick(), round.over(), round.hash(), round.bots())
}

/// Round `h` as it stands, as JSON in the output buffer: the ticks played,
/// whether it is over, the hash of its state in 16 hex digits (what a
/// client in step reports), each seat's place once it is over (0 before),
/// and a mask of the seats a bot has played while their robot stood. Its
/// length, or -9 for no such round.
#[no_mangle]
pub extern "C" fn ar_state(h: u32) -> i32 {
    with_round(h, |round| set_out(state_json(round)) as i32).unwrap_or(NO_ROUND)
}

/// Where `ar_judge` reads a round's log, in the module's memory: room for
/// exactly `len` bytes, or 0 (null) when `len` is more than one byte past
/// the longest log, so a host never writes beyond what it was given. A
/// longer log is cut there by its host and still reads as too long. The
/// module's memory may have grown: the host takes its buffer again after
/// this call. `server/src/core.ts` (`judgeArena`) is the one writer.
#[no_mangle]
pub extern "C" fn ar_in_ptr(len: u32) -> *mut u8 {
    let len = len as usize;
    if len > proto::ARENA_LOG_MAX + 1 {
        return std::ptr::null_mut();
    }
    AR_IN.with(|b| {
        let mut b = b.borrow_mut();
        b.clear();
        b.resize(len, 0);
        b.as_mut_ptr()
    })
}

fn verdict_json(v: &Verdict) -> String {
    let [a, b, c, d] = v.ranks;
    format!(r#"{{"ranks":[{a},{b},{c},{d}],"ticks":{},"hash":"{:016x}","bots":{}}}"#, v.ticks, v.hash, v.bots)
}

fn answer(log: &[u8], sealed: bool) -> Result<String, i32> {
    if sealed { judge(log) } else { replay(log) }.map(|v| verdict_json(&v)).map_err(|refused| -(refused as i32))
}

/// The judge of a bomb arena round (`arcade_core::arena::judge`) on the log
/// at `ar_in_ptr`: the length of the JSON answer in the output buffer (each
/// seat's place, the ticks played, the hash of the state the round ended
/// in in 16 hex digits, and a mask of the seats a bot played), or minus the
/// `arcade_core::arena::Refused` code. With `sealed` 0 the log is played
/// up to the round's end whatever hash it names and whatever follows
/// (`arcade_core::arena::replay`). The room (`services/arena`) loads this
/// same module and steps its round with `ar_step`; no Worker calls this
/// judge today, and the platform needs only `ar_points`.
#[no_mangle]
pub extern "C" fn ar_judge(sealed: u32) -> i32 {
    match AR_IN.with(|b| answer(&b.borrow(), sealed != 0)) {
        Ok(json) => set_out(json) as i32,
        Err(code) => code,
    }
}

/// The points each seat earns from a round (`arcade_core::hand_points::arena`),
/// packed 8 bits a seat as `tl_points` packs them: `ranks` holds each
/// seat's place in 4 bits (seat s in bits 4s to 4s + 3), `own` is a mask of
/// the seats a person played all through.
#[no_mangle]
pub extern "C" fn ar_points(ranks: u32, own: u32) -> u32 {
    let points = hand_points::arena(&core::array::from_fn(|s| (ranks >> (4 * s) & 15) as u8), &core::array::from_fn(|s| own & (1 << s) != 0));
    points.iter().enumerate().fold(0, |packed, (s, &p)| packed | p.min(255) << (8 * s))
}

/// Rounds of bots judged natively, for the parity test between this crate
/// and the `.wasm` the server loads (`server/test/arena-judge.test.ts`).
/// `cargo test` checks that `server/test/fixtures/arena-parity.json` is
/// what this produces today; `cargo run -p core-wasm --example parity`
/// writes it again.
pub mod parity {
    use super::*;
    use arcade_core::arena::{bots_log, two_keys_log, Level, EASY, NORMAL};
    use cards::Rng;
    use proto::{arena_is_input, ArenaLog, ARENA_BOT_TAKES, ARENA_LOG_MAX, ARENA_PERSON_TAKES, ARENA_TICK_CODES};
    use std::fmt::Write;

    const STEPS_EVERY: usize = 240;

    fn packed(codes: [u8; 4]) -> u32 {
        codes.iter().rev().fold(0, |bits, code| bits << 6 | u32::from(*code))
    }

    fn state(h: u32) -> String {
        with_round(h, |round| state_json(round)).unwrap_or_default()
    }

    fn stepped(round: usize, log: &[u8], steps: &mut Vec<String>, refusals: &mut Vec<String>) {
        let Ok(read) = ArenaLog::parse(log) else { return };
        let (players, map, ticks) = (u32::from(read.players), u32::from(read.map), read.ticks().collect::<Vec<_>>());
        let animals = read.animals.iter().rev().fold(0, |bits, animal| bits << 2 | u32::from(*animal));
        let pair = (1..ARENA_TICK_CODES).find(|code| !arena_is_input(*code)).unwrap_or(0);
        let idle = if players < 4 { 1 << (6 * players) } else { 0 };
        let tries = [0, 1, 26, u32::from(pair), u32::from(ARENA_BOT_TAKES), u32::from(ARENA_PERSON_TAKES), u32::from(ARENA_TICK_CODES), 63, idle, 1 << 24, u32::from(ARENA_PERSON_TAKES) << 6, 1 << 6];
        let h = ar_new(players, map, animals);
        steps.push(format!("[{round},0,{}]", proto::json_string(&state(h))));
        for (i, tick) in ticks.iter().enumerate() {
            if i == 5 || i == 450 || i == ticks.len() / 2 {
                for codes in tries {
                    let other = ar_new(players, map, animals);
                    ticks.iter().take(i).for_each(|t| {
                        ar_step(other, packed(t.codes), t.random);
                    });
                    refusals.push(format!("[{round},{i},{codes},{},{}]", tick.random, ar_step(other, codes, tick.random)));
                    ar_free(other);
                }
            }
            ar_step(h, packed(tick.codes), tick.random);
            if (i + 1) % STEPS_EVERY == 0 || i + 1 == ticks.len() {
                steps.push(format!("[{round},{},{}]", i + 1, proto::json_string(&state(h))));
            }
        }
        ar_free(h);
    }

    /// A round's log with the byte at `at` xored with `xor` when it is in
    /// the log, then cut or padded with zeros to `len` bytes.
    pub fn changed(log: &[u8], at: usize, xor: u8, len: usize) -> Vec<u8> {
        let mut bytes = log.to_vec();
        if let Some(b) = bytes.get_mut(at) {
            *b ^= xor;
        }
        bytes.resize(len, 0);
        bytes
    }

    fn first(map: u8, animals: &[u8], levels: &[Level], swaps: &[(u32, u8, u8)], to_the_clock: bool) -> Vec<u8> {
        (1..=64).map(|seed| bots_log(map, animals, levels, seed, swaps, |_, _| {})).find(|log| (log.len() == ARENA_LOG_MAX) == to_the_clock).expect("a round of each length in 64 seeds")
    }

    /// `rounds`: the logs in hex of the first rounds of four, three and
    /// two bots that end before the clock, one of four to the clock, one of
    /// four in which bots take two seats and give one back, and one in
    /// which a person holds two keys (`two_keys_log`), all Crabs on the
    /// first map; then the first rounds that end before the clock of three
    /// bots on the last map (a Duck, a Whale and a Turtle) and of the four
    /// animals on the first.
    /// `changes`: `[round, at, xor, len, sealed, answer]`, the answer to
    /// that round's log [`changed`]: the judge's JSON, or its refusal code.
    /// `points`: `[ranks, own, packed]` as `ar_points` takes and gives
    /// them.
    /// `steps`: `[round, ticks, state]`, `ar_state` after that round's
    /// first `ticks` ticks went through `ar_step`.
    /// `refusals`: `[round, ticks, codes, random, answer]`, what `ar_step`
    /// answers `codes` and `random` after that many ticks of the round.
    pub fn fixture() -> String {
        let levels = [NORMAL, EASY, NORMAL, EASY];
        let swaps = [(300, 1, ARENA_BOT_TAKES + 1), (500, 2, ARENA_BOT_TAKES), (700, 1, ARENA_PERSON_TAKES)];
        let rounds = [
            first(0, &[], &levels, &[], false),
            first(0, &[], &levels[..3], &[], false),
            first(0, &[], &levels[..2], &[], false),
            first(0, &[], &levels, &[], true),
            first(0, &[], &levels, &swaps, false),
            two_keys_log(9),
            first(proto::ARENA_MAPS - 1, &[3, 1, 2], &levels[..3], &[], false),
            first(0, &[0, 1, 2, 3], &levels, &[], false),
        ];
        let mut o = String::from("{\"rounds\":[\n");
        for (i, log) in rounds.iter().enumerate() {
            let hex: String = log.iter().map(|b| format!("{b:02x}")).collect();
            let _ = writeln!(o, "\"{hex}\"{}", if i + 1 < rounds.len() { "," } else { "" });
        }
        let mut rng = Rng::new(1);
        let mut changes = Vec::new();
        for (round, log) in rounds.iter().enumerate() {
            let n = log.len();
            let mut cases = vec![(0, 0, n, true), (2, 1, n, true), (2, 1, n, false), (0, 0, n - 7, true), (0, 0, n - 1, false), (0, 0, n + 7, true), (0, 0, n + 7, false), (0, 0, ARENA_LOG_MAX + 9, true), (1, 7, n, true), (0, 3, n, false)];
            cases.extend((0..24).map(|k| (10 + rng.below(n - 10), 1 << rng.below(8), n, k % 2 == 0)));
            for (at, xor, len, sealed) in cases {
                let want = answer(&changed(log, at, xor, len), sealed).unwrap_or_else(|code| code.to_string());
                changes.push(format!("[{round},{at},{xor},{len},{},{}]", sealed as u8, proto::json_string(&want)));
            }
        }
        let _ = write!(o, "],\"changes\":[\n{}\n],\"points\":[\n", changes.join(",\n"));
        let points: Vec<String> = (0..625u32)
            .map(|n| {
                let ranks = (0..4).fold(0, |packed, s| packed | (n / 5u32.pow(s) % 5) << (4 * s));
                let own = if n % 3 == 0 { 15 } else { n % 16 };
                format!("[{ranks},{own},{}]", ar_points(ranks, own))
            })
            .collect();
        let (mut steps, mut refusals) = (Vec::new(), Vec::new());
        for (round, log) in rounds.iter().enumerate() {
            stepped(round, log, &mut steps, &mut refusals);
        }
        let _ = write!(o, "{}\n],\"steps\":[\n{}\n],\"refusals\":[\n{}\n]}}\n", points.join(","), steps.join(",\n"), refusals.join(","));
        o
    }
}
