//! Poker ABI. Numeric moves: -1 fold, -2 check, -3 call, positive raise-to.
//! One output buffer, shared with Tiến lên, keeps the host interface small.
use super::{list, seed_of, set_out, BAD_INPUT, NO_TABLE};
use cards::{Game, poker::{Move, Refusal, Table, MAX_STACK}, poker_bot::{self, Level}};
/// Refusal codes (negative returns): 1 hand over, 2 not your turn, 21 cannot
/// check, 22 nothing to call, 23 bad raise amount, 24 raising is not open.
pub fn refusal_code(r: Refusal) -> i32 {
    match r { Refusal::HandOver => 1, Refusal::NotYourTurn => 2, Refusal::CannotCheck => 21, Refusal::CannotCall => 22, Refusal::BadRaise => 23, Refusal::RaiseNotReopened => 24 }
}
use std::{cell::RefCell, fmt::Write};
thread_local! { static TABLES: RefCell<Vec<Option<Table>>> = const { RefCell::new(Vec::new()) }; }
fn with<R>(h: u32, f: impl FnOnce(&mut Table) -> R) -> Option<R> {
    TABLES.with(|s| s.borrow_mut().get_mut(h as usize).and_then(Option::as_mut).map(f))
}
pub fn move_of(v: f64) -> Option<Move> {
    match v {
        -1.0 => Some(Move::Fold), -2.0 => Some(Move::Check), -3.0 => Some(Move::Call),
        x if x.is_finite() && x.fract() == 0.0 && (1.0..=MAX_STACK as f64).contains(&x) => Some(Move::RaiseTo(x as u32)),
        _ => None,
    }
}
pub fn move_value(m: Move) -> f64 {
    match m { Move::Fold => -1.0, Move::Check => -2.0, Move::Call => -3.0, Move::RaiseTo(n) => n as f64 }
}
/// Six stack arguments avoid pointers supplied by the JS host. Unused slots
/// are ignored, and all sizes/amounts are checked before allocating a hand.
#[no_mangle]
pub extern "C" fn pk_new(hi: u32, lo: u32, seats: u32, button: u32, blind: u32, a: u32, b: u32, c: u32, d: u32, e: u32, f: u32) -> i32 {
    if !(2..=6).contains(&seats) || button >= seats { return BAD_INPUT; }
    let Ok(table) = Table::deal(seed_of(hi, lo), &[a,b,c,d,e,f][..seats as usize], button as u8, blind) else { return BAD_INPUT; };
    TABLES.with(|s| {
        let mut s = s.borrow_mut();
        let i = s.iter().position(Option::is_none).unwrap_or(s.len());
        if i == s.len() { s.push(Some(table)); } else { s[i] = Some(table); }
        i as i32
    })
}
#[no_mangle]
pub extern "C" fn pk_free(h: u32) {
    TABLES.with(|s| { if let Some(t) = s.borrow_mut().get_mut(h as usize) { *t = None; } });
}
#[no_mangle]
pub extern "C" fn pk_check(h: u32, seat: u32, m: f64) -> i32 {
    let Some(m) = move_of(m) else { return BAD_INPUT; };
    if seat >= 6 { return BAD_INPUT; }
    with(h, |t| match t.check(seat as u8, m) { Ok(()) => 0, Err(r) => -refusal_code(r) }).unwrap_or(NO_TABLE)
}
#[no_mangle]
pub extern "C" fn pk_apply(h: u32, seat: u32, m: f64) -> i32 {
    let Some(m) = move_of(m) else { return BAD_INPUT; };
    if seat >= 6 { return BAD_INPUT; }
    with(h, |t| match t.apply(seat as u8, m) { Ok(o) => 1 | if o.hand_over { 4 } else { 0 }, Err(r) => -refusal_code(r) }).unwrap_or(NO_TABLE)
}
#[no_mangle]
pub extern "C" fn pk_bot(h: u32, level: u32, hi: u32, lo: u32) -> f64 {
    with(h, |t| if t.is_over() { -9.0 } else {
        move_value(poker_bot::choose(t.view(t.turn), t.turn, if level == 0 { Level::Easy } else { Level::Normal }, seed_of(hi, lo)))
    }).unwrap_or(-9.0)
}
/// The stand-in's move for `seat` (`poker_bot::stand_in`), or -9 when the hand is over or there is no such seat.
#[no_mangle]
pub extern "C" fn pk_stand_in(h: u32, seat: u32) -> f64 {
    with(h, |t| if t.is_over() || seat as usize >= t.seats() { -9.0 } else { move_value(poker_bot::stand_in(&t.view(seat as u8), seat as u8)) }).unwrap_or(-9.0)
}
/// No whole-state JSON export: even server-side callers consume a seat view.
/// The trusted settlement/stacks are included, but no seed/deck/hidden holes.
pub fn view_json(t: &Table, seat: u8) -> String {
    let v = t.view(seat);
    let mut out = format!("{{\"seat\":{seat},\"mine\":{},\"board\":{},\"turn\":{},\"button\":{},\"street\":{},\"pot\":{},\"toCall\":{},\"minRaise\":{},\"maxRaise\":{},\"canRaise\":{},\"over\":{}", v.mine.0, v.board.0, v.turn, v.button, v.street, v.pot, v.to_call, v.min_raise, v.max_raise, v.can_raise, v.over);
    out.push_str(",\"stacks\":"); list(&mut out, v.stacks);
    out.push_str(",\"bets\":"); list(&mut out, v.bets);
    out.push_str(",\"contributed\":"); list(&mut out, v.contributed);
    out.push_str(",\"folded\":"); list(&mut out, v.folded);
    out.push_str(",\"shown\":"); list(&mut out, v.shown.iter().map(|c| c.0));
    out.push_str(",\"settlement\":");
    if let Some(s) = t.settlement() { list(&mut out, s.units); } else { out.push_str("null"); }
    let _ = write!(out, ",\"nextButton\":{}}}", t.next_button());
    out
}
#[no_mangle]
pub extern "C" fn pk_view(h: u32, seat: u32) -> u32 {
    if seat >= 6 { return 0; }
    with(h, |t| if seat as usize >= t.seats() { 0 } else { set_out(view_json(t, seat as u8)) }).unwrap_or(0)
}

/// Hands played natively by the bots, replayed by `server/test/rules.test.ts`
/// through the `.wasm`: `server/test/fixtures/poker-parity.json`.
pub mod parity {
    use super::*;
    use crate::parity::fnv;
    use cards::Rng;
    pub const HANDS: u64 = 80;
    pub fn fixture(hands: u64) -> String {
        let mut o = String::from("[\n");
        for k in 0..hands {
            let seed = 0x9013_0000_0000_0000u64 ^ k.wrapping_mul(0x9E37_79B9_7F4A_7C15);
            let mut r = Rng::new(seed ^ 0xBEEF);
            let n = 2 + r.below(5);
            let mut stacks = [0u32; 6];
            for s in stacks.iter_mut().take(n) { *s = if r.below(7) == 0 { 0 } else { 20 + r.below(1500) as u32 }; }
            if stacks.iter().filter(|&&s| s > 0).count() < 2 { stacks[0] = 500; stacks[1] = 400; }
            let button = r.below(n) as u8;
            let blind = [2, 10, 20][r.below(3)];
            let mut t = Table::deal(seed, &stacks[..n], button, blind).unwrap();
            let _ = write!(o, "{{\"seed\":\"{seed}\",\"stacks\":");
            list(&mut o, stacks.iter().take(n));
            let _ = write!(o, ",\"button\":{button},\"blind\":{blind},\"start\":{},\"moves\":[", fnv(&view_json(&t, 0)));
            let mut ply = 0u64;
            while !t.is_over() {
                let seat = t.turn;
                let probe = match r.below(5) { 0 => -1.0, 1 => -2.0, 2 => -3.0, _ => (1 + r.below(2000)) as f64 };
                let verdict = match t.check(seat, move_of(probe).unwrap()) { Ok(()) => 0, Err(e) => -refusal_code(e) };
                let level = ((k + seat as u64) % 2) as u32;
                let bseed = seed ^ ply;
                let mv = poker_bot::choose(t.view(seat), seat, if level == 0 { Level::Easy } else { Level::Normal }, bseed);
                t.apply(seat, mv).expect("bots play legal moves");
                if ply > 0 { o.push(','); }
                let watcher = (ply % n as u64) as u8;
                let _ = write!(o, "[{seat},{},{probe},{verdict},{level},{}]", move_value(mv), fnv(&view_json(&t, watcher)));
                ply += 1;
            }
            o.push_str("],\"end\":[");
            for s in 0..n { if s > 0 { o.push(','); } o.push_str(&view_json(&t, s as u8)); }
            let _ = writeln!(o, "]}}{}", if k + 1 < hands { "," } else { "" });
        }
        o.push_str("]\n");
        o
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn abi_checks_input_and_replays_deterministically() {
        assert_eq!(pk_new(0, 1, 7, 0, 2, 100,100,100,100,100,100), BAD_INPUT);
        assert_eq!(pk_new(0, 1, 2, 0, 2, u32::MAX,100,0,0,0,0), BAD_INPUT);
        let a = pk_new(0, 1, 6, 0, 2, 100,100,100,100,100,100) as u32;
        let b = pk_new(0, 1, 6, 0, 2, 100,100,100,100,100,100) as u32;
        for ply in 0..1000 {
            let text = with(a, |t| view_json(t, 0)).unwrap();
            assert_eq!(pk_apply(a, 256, -1.0), BAD_INPUT);
            assert_eq!(pk_apply(a, 0, f64::NAN), BAD_INPUT);
            assert_eq!(with(a, |t| view_json(t, 0)).unwrap(), text);
            assert_eq!(with(b, |t| view_json(t, 0)).unwrap(), text);
            if with(a, |t| t.is_over()).unwrap() { break; }
            let turn = with(a, |t| t.turn).unwrap();
            assert!([-1.0, -2.0, -3.0].contains(&pk_stand_in(a, turn as u32)));
            assert_eq!(pk_stand_in(a, 6), -9.0);
            let m = pk_bot(a, ply % 2, 0, ply);
            assert_eq!(pk_check(a, turn as u32, m), 0);
            assert!(pk_apply(a, turn as u32, m) > 0);
            assert!(pk_apply(b, turn as u32, m) > 0);
        }
        assert!(with(a, |t| t.is_over()).unwrap());
        assert_eq!(pk_stand_in(a, 0), -9.0);
        pk_free(a); pk_free(b);
        assert_eq!(pk_apply(a, 0, -1.0), NO_TABLE);
        assert_eq!(pk_stand_in(a, 0), -9.0);
    }
}
