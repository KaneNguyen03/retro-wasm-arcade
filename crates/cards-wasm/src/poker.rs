//! Poker ABI. Numeric moves: -1 fold, -2 check, -3 call, positive raise-to.
//! One output buffer, shared with Tiến lên, keeps the host interface small.
use super::{list, seed_of, set_out, BAD_INPUT, NO_TABLE};
use cards::{Game, poker::{Move, Table}, poker_bot::{self, Level}};
use std::{cell::RefCell, fmt::Write};
thread_local! { static TABLES: RefCell<Vec<Option<Table>>> = const { RefCell::new(Vec::new()) }; }
fn with<R>(h: u32, f: impl FnOnce(&mut Table) -> R) -> Option<R> {
    TABLES.with(|s| s.borrow_mut().get_mut(h as usize).and_then(Option::as_mut).map(f))
}
pub fn move_of(v: f64) -> Option<Move> {
    match v {
        -1.0 => Some(Move::Fold), -2.0 => Some(Move::Check), -3.0 => Some(Move::Call),
        x if x.is_finite() && x.fract() == 0.0 && (1.0..=60_000.0).contains(&x) => Some(Move::RaiseTo(x as u32)),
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
    with(h, |t| if t.check(seat as u8, m).is_ok() { 0 } else { -11 }).unwrap_or(NO_TABLE)
}
#[no_mangle]
pub extern "C" fn pk_apply(h: u32, seat: u32, m: f64) -> i32 {
    let Some(m) = move_of(m) else { return BAD_INPUT; };
    if seat >= 6 { return BAD_INPUT; }
    with(h, |t| match t.apply(seat as u8, m) { Ok(o) => 1 | if o.hand_over { 4 } else { 0 }, Err(_) => -11 }).unwrap_or(NO_TABLE)
}
#[no_mangle]
pub extern "C" fn pk_bot(h: u32, level: u32, hi: u32, lo: u32) -> f64 {
    with(h, |t| if t.is_over() { -9.0 } else {
        move_value(poker_bot::choose(t.view(t.turn), t.turn, if level == 0 { Level::Easy } else { Level::Normal }, seed_of(hi, lo)))
    }).unwrap_or(-9.0)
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
            let m = pk_bot(a, ply % 2, 0, ply);
            assert_eq!(pk_check(a, turn as u32, m), 0);
            assert!(pk_apply(a, turn as u32, m) > 0);
            assert!(pk_apply(b, turn as u32, m) > 0);
        }
        assert!(with(a, |t| t.is_over()).unwrap());
        pk_free(a); pk_free(b);
        assert_eq!(pk_apply(a, 0, -1.0), NO_TABLE);
    }
}
