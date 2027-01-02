//! The Tiến lên rules of the `cards` crate behind a small C-like interface,
//! compiled to `wasm32-unknown-unknown` and loaded by the server's one loader
//! (`server/src/core.ts`; the online tables wrap it in
//! `server/src/tables/rules.ts`). The server runs these rules, not a
//! TypeScript copy: it deals, checks every move, applies it, plays the bots
//! and settles with exactly the code the browser game uses. The points rule
//! and the Vietnam day and week of `proto` are exported too (`run_points`,
//! `vn_day`, `vn_week`, `vn_week_start`), the judge of a run's result of
//! `arcade_core` (`run_judge`), and the weekly points of a finished hand
//! (`tl_points`, `arcade_core::hand_points`). The judge of a bomb arena
//! round and its points are in `arena` (`ar_judge`, `ar_points`). The property
//! board game of `street` is in `board` (`bg_*`), the games for two of
//! `boards` in `duel` (`du_*`).
//!
//! Numbers only cross the boundary: a set of cards is its 52-bit mask as an
//! `f64` (exact: below 2^53), a seed is two `u32` halves, and the larger
//! answers (a table's state, the legal moves) are JSON written into one
//! output buffer that the host reads from memory (`tl_out_ptr`, and the
//! length the call returned).
//!
//! Tables live in a slot list inside the module, addressed by handle. A
//! host that loses its instance (a Durable Object that hibernated) builds
//! the table again from the seed and the moves it stored: the same seed and
//! the same moves give the same table.
//!
//! Refusal codes (negative returns): 1 hand over, 2 not your turn, 3 not in
//! hand, 4 not a combination, 5 must include the lowest card, 6 does not
//! beat, 7 cannot pass the lead, 8 no going out on 2s (a host option), 9
//! no such table, 10 bad input, 11 no room for another game (`board`, `duel`).

pub mod arena;
pub mod board;
pub mod duel;
pub mod poker;
mod slots;

use cards::bot::{self, Level};
use cards::tien_len::{Instant, Kind, Move, Outcome, Refusal, Rules, SeatView, Table, SEATS};
use arcade_core::{hand_points, settle as stake};
use cards::{CardSet, Game, Rng};
use std::cell::RefCell;
use std::fmt::Write;

/// Bumped when the interface changes; `server/src/core.ts` checks it.
pub const ABI_VERSION: u32 = 23;

const NO_TABLE: i32 = -9;
const BAD_INPUT: i32 = -10;

struct Slot {
    table: Table,
    rounds: [u32; SEATS],
    chops: [u32; SEATS],
}

thread_local! {
    static TABLES: RefCell<Vec<Option<Slot>>> = const { RefCell::new(Vec::new()) };
    static OUT: RefCell<String> = const { RefCell::new(String::new()) };
}

fn refusal_code(r: Refusal) -> i32 {
    match r {
        Refusal::HandOver => 1,
        Refusal::NotYourTurn => 2,
        Refusal::NotInHand => 3,
        Refusal::NotACombination => 4,
        Refusal::MustInclude(_) => 5,
        Refusal::DoesNotBeat => 6,
        Refusal::CannotPassLead => 7,
        Refusal::NoFinishOnTwos => 8,
    }
}

/// An accepted move as a non-negative number: bit 0 always set, bit 1 a
/// chop, bit 2 the hand is over, bit 3 a round was won, bits 4..8 the place
/// the mover finished in (0 for none), bits 8..12 the round's winner.
pub fn outcome_code(o: Outcome) -> i32 {
    let mut v = 1;
    if o.chop {
        v |= 2;
    }
    if o.hand_over {
        v |= 4;
    }
    if let Some(w) = o.round_won_by {
        v |= 8 | (w as i32) << 8;
    }
    if let Some(p) = o.finished {
        v |= (p as i32) << 4;
    }
    v
}

/// A card mask from the host, or `None` for anything that is not a whole
/// number of the 52-card deck.
fn cards_of(mask: f64) -> Option<CardSet> {
    if !(0.0..=((1u64 << 52) - 1) as f64).contains(&mask) || mask.fract() != 0.0 {
        return None;
    }
    Some(CardSet(mask as u64))
}

fn level_of(level: u32) -> Level {
    match level {
        0 => Level::Easy,
        1 => Level::Normal,
        _ => Level::Hard,
    }
}

fn seed_of(hi: u32, lo: u32) -> u64 {
    (hi as u64) << 32 | lo as u64
}

fn with_slot<R>(h: u32, f: impl FnOnce(&mut Slot) -> R) -> Option<R> {
    TABLES.with(|t| t.borrow_mut().get_mut(h as usize).and_then(|s| s.as_mut()).map(f))
}

fn with_table<R>(h: u32, f: impl FnOnce(&mut Table) -> R) -> Option<R> {
    with_slot(h, |s| f(&mut s.table))
}

fn set_out(s: String) -> u32 {
    let len = s.len() as u32;
    OUT.with(|o| *o.borrow_mut() = s);
    len
}

/// The table of one hand from a seed. `starter` is the seat that won the
/// previous hand at this table (it leads anything), or -1 for the first hand,
/// which the holder of the lowest card dealt leads with that card. `seated`
/// is a mask of the seats dealt in (bit s for seat s; fewer than two bits,
/// such as 0, means all four): a host may leave seats empty, and Tiến lên is
/// then played by two or three (`Table::deal_seated`). Online rules
/// (`Rules::default()`: an outright win ends the hand at once) with the
/// host's options `rules` (`Rules::bits`); `None` for options that mean
/// nothing.
pub fn new_table(seed: u64, starter: i32, seated: u32, rules: u32) -> Option<Table> {
    let starter = (0..SEATS as i32).contains(&starter).then_some(starter as u8);
    let rules = Rules::default().with_bits(rules)?;
    Some(Table::deal_seated(seed, starter, core::array::from_fn(|s| seated & (1 << s) != 0), rules))
}

/// A move from the host: -1 is a pass, else a card mask.
fn move_of(cards: f64) -> Option<Move> {
    if cards == -1.0 {
        Some(Move::Pass)
    } else {
        cards_of(cards).map(Move::Play)
    }
}

pub fn move_value(m: Move) -> f64 {
    match m {
        Move::Pass => -1.0,
        Move::Play(c) => c.0 as f64,
    }
}

/// The bot's move for `seat` with its own seeded generator: a function of
/// the table, the level and the seed only.
pub fn bot_move(t: &Table, seat: u8, level: u32, seed: u64) -> Move {
    bot::choose(t, seat, level_of(level), &mut Rng::new(seed))
}

fn kind_name(k: Kind) -> &'static str {
    match k {
        Kind::Single => "single",
        Kind::Pair => "pair",
        Kind::Triple => "triple",
        Kind::Quad => "quad",
        Kind::Straight => "straight",
        Kind::Pairs => "pairs",
    }
}

fn instant_name(i: Instant) -> &'static str {
    match i {
        Instant::FourThrees => "four_threes",
        Instant::SixPairs => "six_pairs",
        Instant::OneColour => "one_colour",
        Instant::FivePairs => "five_pairs",
        Instant::FourTwos => "four_twos",
        Instant::Dragon => "dragon",
    }
}

fn list<T: std::fmt::Display>(out: &mut String, items: impl IntoIterator<Item = T>) {
    out.push('[');
    for (i, x) in items.into_iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        let _ = write!(out, "{x}");
    }
    out.push(']');
}

/// The whole state of a table as JSON, every hand included: the server
/// keeps it and sends each player only what that seat may see.
pub fn view_json(t: &Table) -> String {
    let mut o = String::with_capacity(512);
    let _ = write!(o, "{{\"turn\":{},\"over\":{},\"hands\":", t.turn, t.is_over());
    list(&mut o, t.hands.iter().map(|h| h.0));
    o.push_str(",\"trick\":");
    match t.trick {
        Some(tr) => {
            let _ = write!(o, "{{\"cards\":{},\"by\":{},\"kind\":\"{}\",\"len\":{},\"top\":{}}}", tr.cards.0, tr.by, kind_name(tr.combo.kind), tr.combo.len, tr.combo.top.0);
        }
        None => o.push_str("null"),
    }
    o.push_str(",\"passed\":");
    list(&mut o, t.passed);
    o.push_str(",\"finish\":");
    list(&mut o, t.finish.iter());
    match t.must_include {
        Some(c) => {
            let _ = write!(o, ",\"mustInclude\":{}", c.0);
        }
        None => o.push_str(",\"mustInclude\":null"),
    }
    let _ = write!(o, ",\"played\":{},\"plays\":{}", t.played.0, t.plays);
    match t.instant {
        Some((s, i)) => {
            let _ = write!(o, ",\"instant\":{{\"seat\":{},\"kind\":\"{}\"}}", s, instant_name(i));
        }
        None => o.push_str(",\"instant\":null"),
    }
    match t.chain {
        Some((a, b, v)) => {
            let _ = write!(o, ",\"chain\":[{a},{b},{v}]");
        }
        None => o.push_str(",\"chain\":null"),
    }
    o.push_str(",\"chops\":");
    list(&mut o, t.chops);
    o.push_str(",\"settlement\":");
    match t.settlement() {
        Some(s) => list(&mut o, s.units.iter()),
        None => o.push_str("null"),
    }
    let _ = write!(o, ",\"rules\":{},\"cong\":", t.rules.bits());
    list(&mut o, t.cong);
    o.push_str(",\"stuck\":");
    list(&mut o, t.stuck);
    o.push_str(",\"outWith\":");
    list(&mut o, t.out_with().iter().map(|h| h.0));
    let _ = write!(o, ",\"spadeOut\":{},\"breakdown\":", t.spade_out);
    match t.breakdown() {
        Some(b) => {
            o.push_str("{\"places\":");
            list(&mut o, b.places);
            o.push_str(",\"chops\":");
            list(&mut o, b.chops);
            o.push_str(",\"leftovers\":");
            list(&mut o, b.leftovers);
            let _ = write!(o, ",\"doubled\":{}}}", b.doubled);
        }
        None => o.push_str("null"),
    }
    o.push('}');
    o
}

/// What one seat may see, as JSON: exactly the crate's [`SeatView`]
/// (`Table::view`), the only thing about a hand the server sends a player:
/// its own hand, everyone's card count, the table, the moves so far. Never
/// another hand.
pub fn seat_view_json(v: &SeatView) -> String {
    let mut o = String::with_capacity(512);
    let _ = write!(o, "{{\"seat\":{},\"hand\":{},\"cardsLeft\":", v.seat, v.hand.0);
    list(&mut o, v.cards_left);
    let _ = write!(o, ",\"turn\":{},\"trick\":", v.turn);
    match v.trick {
        Some(tr) => {
            let _ = write!(o, "{{\"cards\":{},\"by\":{},\"kind\":\"{}\",\"len\":{},\"top\":{}}}", tr.cards.0, tr.by, kind_name(tr.combo.kind), tr.combo.len, tr.combo.top.0);
        }
        None => o.push_str("null"),
    }
    o.push_str(",\"passed\":");
    list(&mut o, v.passed);
    o.push_str(",\"finish\":");
    list(&mut o, v.finish.iter());
    match v.must_include {
        Some(c) => {
            let _ = write!(o, ",\"mustInclude\":{}", c.0);
        }
        None => o.push_str(",\"mustInclude\":null"),
    }
    let _ = write!(o, ",\"played\":{},\"history\":", v.played.0);
    list(&mut o, v.history.iter().map(|&(s, m)| format!("[{s},{}]", move_value(m))));
    match v.instant {
        Some((s, i)) => {
            let _ = write!(o, ",\"instant\":{{\"seat\":{},\"kind\":\"{}\"}}", s, instant_name(i));
        }
        None => o.push_str(",\"instant\":null"),
    }
    let _ = write!(o, ",\"over\":{},\"cong\":", v.over);
    list(&mut o, v.cong);
    o.push_str(",\"stuck\":");
    list(&mut o, v.stuck);
    o.push('}');
    o
}

// --- The exported interface -------------------------------------------------

#[no_mangle]
pub extern "C" fn tl_abi_version() -> u32 {
    ABI_VERSION
}

/// The points of a finished run (`proto::points_for`); `won` and `best` are 0 or 1.
#[no_mangle]
pub extern "C" fn run_points(score: u32, won: u32, best: u32) -> u32 {
    proto::points_for(score, won != 0, best != 0)
}

/// The day on the Vietnam clock (`proto::day_of`) of a time in whole ms; `server/src/shared/time.ts` passes only whole ms below 2^43.
#[no_mangle]
pub extern "C" fn vn_day(ms: f64) -> f64 {
    proto::day_of(ms as i64) as f64
}

/// The week on the Vietnam clock (`proto::week_of`) of a time in whole ms, as for `vn_day`.
#[no_mangle]
pub extern "C" fn vn_week(ms: f64) -> f64 {
    proto::week_of(ms as i64) as f64
}

/// When week `week` starts, in ms since 1970 UTC (`proto::week_start`); `server/src/shared/time.ts` passes only whole weeks below 2^14.
#[no_mangle]
pub extern "C" fn vn_week_start(week: f64) -> f64 {
    proto::week_start(week as i64) as f64
}

/// Why the server refuses a finished run (`arcade_core::judge`): 0 when a real run could produce it, else the `arcade_core::Refused` code; `game` is the place in `proto::GAME_IDS` (any other number is an unknown game).
#[no_mangle]
pub extern "C" fn run_judge(game: u32, score: f64, won: u32, seconds: f64) -> u32 {
    match arcade_core::judge(game as usize, score, won != 0, seconds) {
        Ok(()) => 0,
        Err(refused) => refused as u32,
    }
}

const ST_SEATS: usize = stake::SEATS;
const ST_HOLDS: usize = 2 * stake::SEATS;
const ST_PAIR: usize = 3 * stake::SEATS;
const ST_WIN: usize = ST_PAIR + stake::SEATS * stake::SEATS;
const ST_LEN: usize = ST_WIN + stake::SEATS;

thread_local! {
    static ST_IN: RefCell<[f64; ST_LEN]> = const { RefCell::new([0.0; ST_LEN]) };
}

/// Where `st_payouts` reads its numbers, in the module's memory: 60 `f64`s,
/// the units of up to 6 seats, then for up to 6 staked players their seats,
/// their holds, the pair rooms (`[from][to]`, row by row) and the win rooms.
#[no_mangle]
pub extern "C" fn st_in_ptr() -> *mut f64 {
    ST_IN.with(|b| b.borrow_mut().as_mut_ptr())
}

/// The payouts of a hand (`arcade_core::settle::payouts`) from the numbers at
/// `st_in_ptr`: the length of the JSON answer in the output buffer, or -1 for
/// a bad unit, -2 for bad units (a seat that is not one of `seats` included),
/// -10 for more than 6 seats or staked players.
#[no_mangle]
pub extern "C" fn st_payouts(seats: u32, staked: u32, unit: f64) -> i32 {
    let (seats, n) = (seats as usize, staked as usize);
    if seats > stake::SEATS || n > stake::SEATS {
        return BAD_INPUT;
    }
    let input = ST_IN.with(|b| *b.borrow());
    let mut players = [stake::Staked { seat: 0, hold: 0.0 }; stake::SEATS];
    for (i, p) in players.iter_mut().enumerate().take(n) {
        let seat = input[ST_SEATS + i];
        let seat = if seat >= 0.0 && seat < seats as f64 && seat as usize as f64 == seat { seat as usize } else { usize::MAX };
        *p = stake::Staked { seat, hold: input[ST_HOLDS + i] };
    }
    let mut pair = [[0.0; stake::SEATS]; stake::SEATS];
    for (i, row) in pair.iter_mut().enumerate() {
        row.copy_from_slice(&input[ST_PAIR + i * stake::SEATS..ST_PAIR + (i + 1) * stake::SEATS]);
    }
    let mut win = [0.0; stake::SEATS];
    win.copy_from_slice(&input[ST_WIN..ST_LEN]);
    let p = match stake::payouts(&input[..seats], unit, &players[..n], &pair, &win) {
        Ok(p) => p,
        Err(stake::Invalid::Unit) => return -1,
        Err(stake::Invalid::Units) => return -2,
        Err(stake::Invalid::Seats) => return BAD_INPUT,
    };
    let mut o = String::from("{\"payouts\":[");
    for (i, a) in p.amounts[..n].iter().enumerate() {
        let _ = write!(o, "{}{a}", if i > 0 { "," } else { "" });
    }
    o.push_str("],\"flows\":[");
    let mut first = true;
    for (i, row) in p.flows[..n].iter().enumerate() {
        for (j, &f) in row[..n].iter().enumerate() {
            if f > 0.0 {
                let _ = write!(o, "{}[{i},{j},{f}]", if first { "" } else { "," });
                first = false;
            }
        }
    }
    o.push_str("],\"cut\":[");
    for (k, (winner, loser)) in p.cut[..p.cuts].iter().enumerate() {
        let _ = write!(o, "{}[{winner},{loser}]", if k > 0 { "," } else { "" });
    }
    o.push_str("]}");
    set_out(o) as i32
}

/// Where the last JSON answer is, in the module's memory.
#[no_mangle]
pub extern "C" fn tl_out_ptr() -> *const u8 {
    OUT.with(|o| o.borrow().as_ptr())
}

/// Auto-finish ("về"): the next play of a finish that cannot fail for the
/// seat to move (`Table::auto_finish`), as a card mask; -2 for none, -9 for
/// no such table. The server alone asks: it holds every hand.
#[no_mangle]
pub extern "C" fn tl_auto(h: u32) -> f64 {
    with_table(h, |t| t.auto_finish(t.turn).map_or(-2.0, |c| c.0 as f64)).unwrap_or(-9.0)
}

/// Auto-pass: 1 when the seat to move holds fewer cards than any play that
/// could beat the one on the table (`Table::auto_pass`), else 0; -9 for no
/// such table. Card counts and the trick only: public.
#[no_mangle]
pub extern "C" fn tl_auto_pass(h: u32) -> i32 {
    with_table(h, |t| t.auto_pass(t.turn) as i32).unwrap_or(NO_TABLE)
}

/// Deals a hand (see [`new_table`]) and returns its handle, or
/// `u32::MAX` for rule options that mean nothing.
#[no_mangle]
pub extern "C" fn tl_new(seed_hi: u32, seed_lo: u32, starter: i32, seated: u32, rules: u32) -> u32 {
    let Some(table) = new_table(seed_of(seed_hi, seed_lo), starter, seated, rules) else { return u32::MAX };
    let t = Slot { table, rounds: [0; SEATS], chops: [0; SEATS] };
    TABLES.with(|tables| {
        let mut tables = tables.borrow_mut();
        match tables.iter().position(|s| s.is_none()) {
            Some(i) => {
                tables[i] = Some(t);
                i as u32
            }
            None => {
                tables.push(Some(t));
                (tables.len() - 1) as u32
            }
        }
    })
}

#[no_mangle]
pub extern "C" fn tl_free(h: u32) {
    TABLES.with(|t| {
        if let Some(slot) = t.borrow_mut().get_mut(h as usize) {
            *slot = None;
        }
    });
}

/// Whether `seat` may make the move (`cards`, or -1 to pass): 0 or minus a
/// refusal code. Changes nothing.
#[no_mangle]
pub extern "C" fn tl_check(h: u32, seat: u32, cards: f64) -> i32 {
    let Some(mv) = move_of(cards) else { return BAD_INPUT };
    if seat >= SEATS as u32 {
        return BAD_INPUT;
    }
    with_table(h, |t| match t.check(seat as u8, mv) {
        Ok(()) => 0,
        Err(r) => -refusal_code(r),
    })
    .unwrap_or(NO_TABLE)
}

/// Makes the move, or refuses it and changes nothing: the outcome code
/// ([`outcome_code`], positive) or minus a refusal code.
#[no_mangle]
pub extern "C" fn tl_apply(h: u32, seat: u32, cards: f64) -> i32 {
    let Some(mv) = move_of(cards) else { return BAD_INPUT };
    if seat >= SEATS as u32 {
        return BAD_INPUT;
    }
    with_slot(h, |s| match s.table.apply(seat as u8, mv) {
        Ok(o) => {
            if o.chop {
                s.chops[seat as usize] += 1;
            }
            if let Some(w) = o.round_won_by {
                s.rounds[w as usize] += 1;
            }
            outcome_code(o)
        }
        Err(r) => -refusal_code(r),
    })
    .unwrap_or(NO_TABLE)
}

/// The weekly points each seat earns from the finished hand
/// (`arcade_core::hand_points::tien_len`), packed 8 bits a seat (seat s in
/// bits 8s to 8s + 7); -1 while the hand is not over, -9 for no table. The
/// masks (bit s for seat s), from what the table saw: a person sits there,
/// made a move of their own, left during the hand, is connected and not
/// away.
#[no_mangle]
pub extern "C" fn tl_points(h: u32, human: u32, acted: u32, left: u32, present: u32) -> i32 {
    with_slot(h, |s| {
        let t = &s.table;
        if !t.is_over() {
            return -1;
        }
        let bit = |mask: u32, i: usize| mask & (1 << i) != 0;
        let seats = core::array::from_fn(|i| hand_points::Seat {
            human: bit(human, i),
            acted: bit(acted, i),
            left: bit(left, i),
            present: bit(present, i),
            place: t.place(i as u8).unwrap_or(0),
            rounds: s.rounds[i],
            chops: s.chops[i],
        });
        let points = hand_points::tien_len(&seats, t.history.len() as u32);
        points.iter().enumerate().fold(0, |packed, (i, &p)| packed | (p.min(127) as i32) << (8 * i))
    })
    .unwrap_or(NO_TABLE)
}

/// The move a bot of `level` (0 easy, 1 normal, 2 hard) would make for the
/// seat whose turn it is, seeded by `seed_hi:seed_lo`: a card mask, -1 for a
/// pass, -2 when no seat may move (the hand is over), -9 for no table.
#[no_mangle]
pub extern "C" fn tl_bot(h: u32, level: u32, seed_hi: u32, seed_lo: u32) -> f64 {
    with_table(h, |t| if t.is_over() { -2.0 } else { move_value(bot_move(t, t.turn, level, seed_of(seed_hi, seed_lo))) }).unwrap_or(-9.0)
}

/// The table's state as JSON ([`view_json`]) in the output buffer; returns
/// its length, 0 for no table.
#[no_mangle]
pub extern "C" fn tl_view(h: u32) -> u32 {
    with_table(h, |t| view_json(t)).map_or(0, set_out)
}

/// What `seat` may see ([`seat_view_json`]) in the output buffer; returns
/// its length, 0 for no table or a bad seat.
#[no_mangle]
pub extern "C" fn tl_seat_view(h: u32, seat: u32) -> u32 {
    if seat >= SEATS as u32 {
        return 0;
    }
    with_table(h, |t| seat_view_json(&t.view(seat as u8))).map_or(0, set_out)
}

/// The legal moves of `seat` as a JSON list of card masks (-1 a pass) in
/// the output buffer; returns its length, 0 for no table.
#[no_mangle]
pub extern "C" fn tl_legal(h: u32, seat: u32) -> u32 {
    if seat >= SEATS as u32 {
        return 0;
    }
    with_table(h, |t| {
        let mut o = String::new();
        list(&mut o, t.legal_moves(seat as u8).into_iter().map(move_value));
        o
    })
    .map_or(0, set_out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn view(h: u32) -> String {
        let n = tl_view(h) as usize;
        OUT.with(|o| o.borrow()[..n].to_string())
    }

    #[test]
    fn a_table_deals_refuses_and_applies_through_the_interface() {
        assert_eq!(tl_new(0, 42, -1, 15, 96), u32::MAX, "rule options that mean nothing");
        let h = tl_new(0, 42, -1, 15, Rules::default().bits());
        let t = new_table(42, -1, 15, Rules::default().bits()).unwrap();
        assert_eq!(view(h), view_json(&t));
        let seat = t.turn;
        let other = (seat + 1) % 4;
        // Not your turn, a pass on the lead, cards not held, a bad mask.
        assert_eq!(tl_apply(h, other as u32, -1.0), -2);
        assert_eq!(tl_apply(h, seat as u32, -1.0), -7);
        assert_eq!(tl_apply(h, seat as u32, t.hands[other as usize].0 as f64), -3);
        assert_eq!(tl_apply(h, seat as u32, 0.5), BAD_INPUT);
        assert_eq!(tl_apply(h, seat as u32, (1u64 << 53) as f64), BAD_INPUT);
        assert_eq!(tl_apply(h, 7, -1.0), BAD_INPUT);
        assert_eq!(view(h), view_json(&t), "refused moves change nothing");
        assert_eq!(tl_auto_pass(h), 0, "the lead never passes");
        // The bot's move is legal and applies.
        let m = tl_bot(h, 1, 0, 9);
        assert!(m >= 0.0);
        assert_eq!(tl_check(h, seat as u32, m), 0);
        assert!(tl_apply(h, seat as u32, m) > 0);
        tl_free(h);
        assert_eq!(tl_apply(h, seat as u32, m), NO_TABLE);
        assert_eq!(tl_auto_pass(h), NO_TABLE);
        assert_eq!(tl_view(h), 0);
    }

    #[test]
    fn handles_are_reused_and_a_hand_plays_to_a_balanced_settlement() {
        let a = tl_new(0, 1, -1, 0, 0);
        tl_free(a);
        let b = tl_new(0, 2, 3, 0b1011, 0b0101011);
        assert_eq!(a, b);
        let mut n = 0;
        loop {
            let m = tl_bot(b, n % 3, 0, n);
            if m == -2.0 {
                break;
            }
            let turn = with_table(b, |t| t.turn).unwrap();
            assert!(tl_apply(b, turn as u32, m) > 0);
            n += 1;
            assert!(n < 400);
        }
        let s = with_table(b, |t| t.settlement().unwrap()).unwrap();
        assert!(s.is_balanced());
        assert!(view(b).contains("\"over\":true"));
    }

    fn bot_hand(h: u32, salt: u32) -> (Vec<(u32, f64)>, [u32; SEATS], [u32; SEATS]) {
        let (mut moves, mut rounds, mut chops) = (Vec::new(), [0; SEATS], [0; SEATS]);
        for n in 0..400u32 {
            let m = tl_bot(h, n % 3, salt, n);
            if m == -2.0 {
                return (moves, rounds, chops);
            }
            let seat = with_table(h, |t| t.turn).unwrap() as u32;
            let out = tl_apply(h, seat, m);
            assert!(out > 0);
            if out & 2 != 0 {
                chops[seat as usize] += 1;
            }
            if out & 8 != 0 {
                rounds[((out >> 8) & 15) as usize] += 1;
            }
            moves.push((seat, m));
        }
        panic!("the hand did not end");
    }

    fn unpack(p: i32) -> [u32; SEATS] {
        std::array::from_fn(|s| ((p >> (8 * s)) & 255) as u32)
    }

    fn expected(h: u32, rounds: [u32; SEATS], chops: [u32; SEATS], acted: u32) -> [u32; SEATS] {
        let seats = std::array::from_fn(|i| hand_points::Seat {
            human: true,
            acted: acted & (1 << i) != 0,
            left: false,
            present: true,
            place: with_table(h, |t| t.place(i as u8)).unwrap().unwrap_or(0),
            rounds: rounds[i],
            chops: chops[i],
        });
        hand_points::tien_len(&seats, with_table(h, |t| t.history.len()).unwrap() as u32)
    }

    #[test]
    fn a_hands_points_count_the_rounds_and_chops_each_outcome_gave() {
        let mut chopped = 0;
        for k in 0..60u32 {
            let seated = [15, 15, 0b0111, 0b1101][k as usize % 4];
            let h = tl_new(k, 77, (k % 5) as i32 - 1, seated, Rules::default().bits());
            if with_table(h, |t| t.is_over()).unwrap() {
                tl_free(h);
                continue;
            }
            assert_eq!(tl_points(h, 15, 15, 0, 15), -1, "not before the end");
            let (moves, rounds, chops) = bot_hand(h, k);
            chopped += chops.iter().sum::<u32>();
            let all = unpack(tl_points(h, 15, 15, 0, 15));
            assert_eq!(all, expected(h, rounds, chops, 15), "hand {k}");
            assert_eq!(unpack(tl_points(h, 0b0111, 0b0011, 0b0010, 15)), std::array::from_fn(|s| if s == 0 { all[0] } else { 0 }), "hand {k}: bots, stand-ins and leavers earn nothing");
            tl_free(h);
            let again = tl_new(k, 77, (k % 5) as i32 - 1, seated, Rules::default().bits());
            assert_eq!(again, h, "the slot is used again");
            for (seat, m) in &moves {
                assert!(tl_apply(again, *seat, *m) > 0);
            }
            assert_eq!(unpack(tl_points(again, 15, 15, 0, 15)), all, "hand {k}: a hand rebuilt from its moves counts the same");
            tl_free(again);
        }
        assert!(chopped > 0, "some hands had chops");
        assert_eq!(tl_points(u32::MAX, 15, 15, 0, 15), NO_TABLE);
    }

    #[test]
    fn a_hand_won_at_the_deal_pays_its_winner_when_present() {
        let seed = (0..100_000u64).find(|&s| new_table(s, -1, 15, Rules::default().bits()).unwrap().is_over()).expect("a deal won outright");
        let h = tl_new((seed >> 32) as u32, seed as u32, -1, 15, Rules::default().bits());
        let winner = with_table(h, |t| t.finish[0]).unwrap() as usize;
        let paid = unpack(tl_points(h, 15, 15, 0, 15));
        assert_eq!(paid, std::array::from_fn(|s| if s == winner { proto::points_for(proto::TIEN_LEN_PLACE_POINTS[0], true, false) } else { 0 }));
        assert_eq!(unpack(tl_points(h, 15, 15, 0, 15 & !(1 << winner))), [0; SEATS]);
        tl_free(h);
    }
}

/// Transcripts of whole hands played by bots, for the parity test between
/// this crate run natively and the `.wasm` the server loads
/// (`server/test/rules.test.ts`). `cargo test` checks that the checked-in
/// file `server/test/fixtures/parity.json` is what this produces today;
/// `cargo run -p core-wasm --example parity` writes it again.
pub mod parity {
    use super::*;

    /// FNV-1a, 32 bits, of a text: the same function is in the TypeScript
    /// test, so each step's state is compared without storing it.
    pub fn fnv(s: &str) -> u32 {
        let mut h: u32 = 0x811c_9dc5;
        for b in s.bytes() {
            h ^= b as u32;
            h = h.wrapping_mul(0x0100_0193);
        }
        h
    }

    /// `hands` hands; for each: the seed, the starter, the seats dealt in,
    /// the host's rule options (`Rules::bits`), the bot levels by
    /// seat, and per move `[seat, move, outcome, probe, probe's verdict,
    /// fnv of the state after, fnv of a seat's view, the auto-finish play
    /// (mask, or -2) before the move, 1 if auto-pass fired before it, else
    /// 0]`, where the probe is a random subset of the
    /// mover's hand checked before the move, then the fnv of what seat
    /// `ply % 4` (or the next seat dealt in after it) may see after it;
    /// then the final state in full. Some hands seat only two or three
    /// (`seated`, a mask of the seats dealt in).
    pub fn fixture(hands: u64) -> String {
        let mut o = String::from("[\n");
        for k in 0..hands {
            let seed = 0x5EED_0000_0000_0000u64 ^ k.wrapping_mul(0x9E37_79B9_7F4A_7C15);
            let starter = (k % 5) as i32 - 1;
            // Most hands at four; some at three or two (seats the host left empty).
            let seated: u32 = [15, 15, 15, 0b0111, 0b1101, 0b0101, 0b1010][k as usize % 7];
            let levels = [(k % 3) as u32, ((k + 1) % 3) as u32, ((k + 2) % 3) as u32, (k % 2) as u32];
            // The host's rule options: the defaults, then a spread of the 96.
            let rules = if k % 4 == 0 { Rules::default().bits() } else { ((k * 37) % 96) as u32 };
            let mut t = new_table(seed, starter, seated, rules).expect("valid rule options");
            let mut probe_rng = Rng::new(seed ^ 0xF00D);
            let _ = write!(o, "{{\"seed\":\"{seed}\",\"starter\":{starter},\"seated\":{seated},\"rules\":{rules},\"levels\":");
            list(&mut o, levels);
            o.push_str(",\"start\":");
            let _ = write!(o, "{}", fnv(&view_json(&t)));
            o.push_str(",\"moves\":[");
            let mut ply = 0u64;
            while !t.is_over() {
                let seat = t.turn;
                let hand = t.hands[seat as usize];
                let n = 1 + probe_rng.below(3.min(hand.len()));
                let mut probe = CardSet::EMPTY;
                let cards: Vec<_> = hand.iter().collect();
                while probe.len() < n {
                    probe = probe.with(cards[probe_rng.below(cards.len())]);
                }
                let verdict = match t.check(seat, Move::Play(probe)) {
                    Ok(()) => 0,
                    Err(r) => -refusal_code(r),
                };
                let auto = t.auto_finish(seat).map_or(-2.0, |c| c.0 as f64);
                let pass = t.auto_pass(seat) as u8;
                let mv = bot_move(&t, seat, levels[seat as usize], seed ^ ply);
                let out = outcome_code(t.apply(seat, mv).expect("bots play legal moves"));
                if ply > 0 {
                    o.push(',');
                }
                let watcher = (0..SEATS as u8).cycle().skip((ply % SEATS as u64) as usize).find(|&s| seated & (1 << s) != 0).unwrap();
                let _ = write!(o, "[{},{},{},{},{},{},{},{},{}]", seat, move_value(mv), out, probe.0, verdict, fnv(&view_json(&t)), fnv(&seat_view_json(&t.view(watcher))), auto, pass);
                ply += 1;
            }
            let _ = writeln!(o, "],\"end\":{}}}{}", view_json(&t), if k + 1 < hands { "," } else { "" });
        }
        o.push_str("]\n");
        o
    }

    /// Hands in the checked-in fixture.
    pub const HANDS: u64 = 96;
}
