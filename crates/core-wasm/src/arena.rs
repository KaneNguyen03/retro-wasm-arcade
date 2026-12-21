use super::set_out;
use arcade_core::arena::{judge, replay, Verdict};
use arcade_core::hand_points;
use std::cell::RefCell;

thread_local! {
    static AR_IN: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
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
/// same module to judge; the platform needs only `ar_points`.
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
    use proto::{ARENA_BOT_TAKES, ARENA_LOG_MAX, ARENA_PERSON_TAKES};
    use std::fmt::Write;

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

    fn first(levels: &[Level], swaps: &[(u32, u8, u8)], to_the_clock: bool) -> Vec<u8> {
        (1..=64).map(|seed| bots_log(levels, seed, swaps, |_, _| {})).find(|log| (log.len() == ARENA_LOG_MAX) == to_the_clock).expect("a round of each length in 64 seeds")
    }

    /// `rounds`: the logs in hex of the first rounds of four, three and
    /// two bots that end before the clock, one of four to the clock, one of
    /// four in which bots take two seats and give one back, and one in
    /// which a person holds two keys (`two_keys_log`).
    /// `changes`: `[round, at, xor, len, sealed, answer]`, the answer to
    /// that round's log [`changed`]: the judge's JSON, or its refusal code.
    /// `points`: `[ranks, own, packed]` as `ar_points` takes and gives
    /// them.
    pub fn fixture() -> String {
        let levels = [NORMAL, EASY, NORMAL, EASY];
        let swaps = [(300, 1, ARENA_BOT_TAKES + 1), (500, 2, ARENA_BOT_TAKES), (700, 1, ARENA_PERSON_TAKES)];
        let rounds = [first(&levels, &[], false), first(&levels[..3], &[], false), first(&levels[..2], &[], false), first(&levels, &[], true), first(&levels, &swaps, false), two_keys_log(9)];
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
        let _ = write!(o, "{}\n]}}\n", points.join(","));
        o
    }
}
