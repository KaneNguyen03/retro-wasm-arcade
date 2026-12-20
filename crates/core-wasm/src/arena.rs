use super::set_out;
use arcade_core::arena::{judge, replay, Verdict};
use arcade_core::hand_points;
use std::cell::RefCell;

thread_local! {
    static AR_IN: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

/// Where `ar_judge` reads a round's log, in the module's memory: room for
/// `len` bytes, one more than the longest log at most (a longer log is cut
/// there by its host and still reads as too long). The module's memory may
/// have grown: the host takes its buffer again before it writes.
#[no_mangle]
pub extern "C" fn ar_in_ptr(len: u32) -> *mut u8 {
    AR_IN.with(|b| {
        let mut b = b.borrow_mut();
        b.clear();
        b.resize((len as usize).min(proto::ARENA_LOG_MAX + 1), 0);
        b.as_mut_ptr()
    })
}

fn verdict_json(v: &Verdict) -> String {
    let [a, b, c, d] = v.ranks;
    format!(r#"{{"ranks":[{a},{b},{c},{d}],"ticks":{},"hash":"{:016x}"}}"#, v.ticks, v.hash)
}

fn answer(log: &[u8], sealed: bool) -> Result<String, i32> {
    if sealed { judge(log) } else { replay(log) }.map(|v| verdict_json(&v)).map_err(|refused| -(refused as i32))
}

/// The judge of a bomb arena round (`arcade_core::arena::judge`) on the log
/// at `ar_in_ptr`: the length of the JSON answer in the output buffer
/// (each seat's place, the ticks played and the hash of the state the
/// round ended in, 16 hex digits), or minus the `arcade_core::arena::Refused`
/// code. With `sealed` 0 the log is played again whatever hash it names
/// (`arcade_core::arena::replay`).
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
    use arcade_core::arena::{bots_log, EASY, NORMAL};
    use std::fmt::Write;

    /// A round's log with the byte at `at` xored with `xor`, then cut or
    /// padded with zeros to `len` bytes.
    pub fn changed(log: &[u8], at: usize, xor: u8, len: usize) -> Vec<u8> {
        let mut bytes = log.to_vec();
        if let Some(b) = bytes.get_mut(at) {
            *b ^= xor;
        }
        bytes.resize(len, 0);
        bytes
    }

    /// `rounds`: the logs in hex of the first rounds of four, three and
    /// two bots that end before the clock, and one to the clock. `changes`:
    /// `[round, at, xor, len, sealed, answer]`, the answer to that round's
    /// log [`changed`]: the judge's JSON, or its refusal code. `points`:
    /// `[ranks, own, packed]` as `ar_points` takes and gives them.
    pub fn fixture() -> String {
        let levels = [NORMAL, EASY, NORMAL, EASY];
        let early = |seats: usize, wanted: bool| (1..).map(|seed| bots_log(&levels[..seats], seed, |_, _| {})).find(|log| (log.len() < proto::ARENA_LOG_MAX) == wanted);
        let rounds: Vec<Vec<u8>> = [(4, true), (3, true), (2, true), (4, false)].into_iter().filter_map(|(seats, wanted)| early(seats, wanted)).collect();
        let mut o = String::from("{\"rounds\":[\n");
        for (i, log) in rounds.iter().enumerate() {
            let hex: String = log.iter().map(|b| format!("{b:02x}")).collect();
            let _ = writeln!(o, "\"{hex}\"{}", if i + 1 < rounds.len() { "," } else { "" });
        }
        o.push_str("],\"changes\":[\n");
        let mut spread = 1u32;
        let mut next = move |below: usize| {
            spread = spread.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            (spread >> 8) as usize % below
        };
        for (round, log) in rounds.iter().enumerate() {
            let n = log.len();
            let mut cases = vec![(0, 0, n, true), (2, 1, n, true), (2, 1, n, false), (0, 0, n - 6, true), (0, 0, n - 1, false), (0, 0, n + 6, true), (0, 0, proto::ARENA_LOG_MAX + 7, true), (1, 7, n, true), (0, 3, n, false)];
            cases.extend((0..24).map(|k| (10 + next(n - 10), 1 << next(8), n, k % 2 == 0)));
            for (at, xor, len, sealed) in cases {
                let want = answer(&changed(log, at, xor, len), sealed).unwrap_or_else(|code| code.to_string());
                let _ = writeln!(o, "[{round},{at},{xor},{len},{},{}],", sealed as u8, proto::json_string(&want));
            }
        }
        o.truncate(o.trim_end_matches([',', '\n']).len());
        o.push_str("\n],\"points\":[\n");
        for n in 0..625u32 {
            let ranks = (0..4).fold(0, |packed, s| packed | (n / 5u32.pow(s) % 5) << (4 * s));
            let own = if n % 3 == 0 { 15 } else { n % 16 };
            let _ = write!(o, "[{ranks},{own},{}]{}", ar_points(ranks, own), if n < 624 { "," } else { "\n]}\n" });
        }
        o
    }
}
