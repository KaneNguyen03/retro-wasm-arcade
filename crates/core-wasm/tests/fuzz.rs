//! Whole hands of Tiến lên and Poker played by honest and hostile players
//! against the rules the server runs, with the invariants of `docs/fuzz.md`
//! checked after every step. `FUZZ_HANDS` (per game) and `FUZZ_SEED` scale
//! and vary a run; a failure names the seed, the hand's setup and its moves.
use arcade_core::settle::{self, Staked};
use cards::card::{deal, FULL_DECK};
use cards::poker::{self, MAX_STACK};
use cards::tien_len::{self as tl, classify, plays, Instant, Rules, SEATS};
use cards::{poker_bot, Card, CardSet, Game, Rng};
use core_wasm::poker::{pk_apply, pk_free, pk_new, view_json};
use core_wasm::{bot_move, move_value, new_table, seat_view_json, tl_apply, tl_free, tl_new, tl_points};
use std::collections::{BTreeMap, BTreeSet};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::str::FromStr;
use std::fmt::Debug;
use std::sync::atomic::{AtomicU64, Ordering};

#[path = "../../cards/tests/shared/tien_len_oracle.rs"]
mod tien_len_oracle;

static AUTO_PASSES: AtomicU64 = AtomicU64::new(0);

fn env_or(name: &str, default: u64) -> u64 {
    match std::env::var(name) {
        Ok(v) if !v.is_empty() => v.parse().unwrap_or_else(|_| panic!("{name}={v:?} is not a whole number")),
        _ => default,
    }
}

fn fail<T>(why: impl Into<String>) -> Result<T, String> {
    Err(why.into())
}

trait Fuzzed: Game + Clone + Debug {
    type Setup: Clone + Debug;
    fn deal(setup: &Self::Setup) -> Self;
    fn first(rng: &mut Rng) -> Self::Setup;
    fn next(&self, setup: &Self::Setup, rng: &mut Rng) -> Option<Self::Setup>;
    fn honest(&self, seat: u8, rng: &mut Rng) -> Self::Move;
    fn passive(&self, seat: u8) -> Option<Self::Move>;
    fn hostile(&self, turn: u8, rng: &mut Rng) -> (u8, Self::Move);
    fn legal(&self, seat: u8, mv: Self::Move) -> bool;
    fn after_move(&self, before: &Self, seat: u8, mv: Self::Move) -> Result<(), String>;
    fn state(&self, setup: &Self::Setup, log: &[(u8, Self::Move)], rng: &mut Rng) -> Result<(), String>;
    fn ended(&self, setup: &Self::Setup, log: &[(u8, Self::Move)], rng: &mut Rng) -> Result<(), String>;
    fn encode(setup: &Self::Setup) -> String;
    fn decode(f: &Fixture) -> Option<Self::Setup>;
    fn code(mv: Self::Move) -> String;
    fn uncode(code: &str) -> Option<Self::Move>;
}

const FIXTURES: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures");

struct Fixture(BTreeMap<String, String>);

impl Fixture {
    fn parse(text: &str) -> Fixture {
        Fixture(text.lines().filter_map(|l| l.split_once(' ')).map(|(k, v)| (k.to_string(), v.to_string())).collect())
    }

    fn get<T: FromStr>(&self, key: &str) -> Option<T> {
        self.0.get(key)?.parse().ok()
    }

    fn list<T: FromStr>(&self, key: &str) -> Option<Vec<T>> {
        self.0.get(key)?.split_whitespace().map(|x| x.parse().ok()).collect()
    }
}

type Tried<M> = Vec<(u8, M, bool)>;

fn save<G: Fuzzed>(game: &str, base: u64, hand: u64, checks: u64, setup: &G::Setup, tried: &Tried<G::Move>, why: &str) -> String {
    let dir = format!("{FIXTURES}/new");
    let path = format!("{dir}/{game}-{base}-{hand}.txt");
    let moves: Vec<String> = tried.iter().map(|&(seat, mv, honest)| format!("{seat}:{}{}", G::code(mv), if honest { "!" } else { "" })).collect();
    let text = format!("game {game}\nwhy FUZZ_SEED={base}, hand {hand}: {}\nchecks {checks}\n{}moves {}\n", why.lines().next().unwrap_or(""), G::encode(setup), moves.join(" "));
    match std::fs::create_dir_all(&dir).and_then(|_| std::fs::write(&path, text)) {
        Ok(()) => path,
        Err(e) => format!("not written ({e})"),
    }
}

fn panicked(p: Box<dyn std::any::Any + Send>) -> String {
    format!("panicked: {}", p.downcast_ref::<String>().map(String::as_str).or(p.downcast_ref::<&str>().copied()).unwrap_or("?"))
}

fn replay<G: Fuzzed>(f: &Fixture) -> Result<(), String> {
    let setup = G::decode(f).ok_or("no setup")?;
    let moves = f.list::<String>("moves").ok_or("no moves line")?;
    let mut checks = Rng::new(f.get("checks").ok_or("no checks seed")?);
    let mut t = G::deal(&setup);
    let mut log = Vec::new();
    t.state(&setup, &log, &mut checks)?;
    for m in moves {
        let (seat, code) = m.split_once(':').ok_or(format!("bad move {m}"))?;
        let (code, honest) = code.strip_suffix('!').map_or((code, false), |c| (c, true));
        let (seat, mv) = seat.parse().ok().zip(G::uncode(code)).ok_or(format!("bad move {m}"))?;
        if !t.is_over() {
            one_to_act(&t)?;
        }
        if !attempt(&mut t, seat, mv, &mut log, &setup, &mut checks)? && honest {
            return fail(format!("refused seat {seat}'s honest {mv:?}"));
        }
        if log.len() > 2_000 && !t.is_over() {
            return fail("the hand never ends");
        }
    }
    if t.is_over() {
        finished(&mut t, &log, &setup, &mut checks)?;
    } else {
        one_to_act(&t)?;
    }
    Ok(())
}

fn one_to_act<G: Fuzzed>(t: &G) -> Result<u8, String> {
    match (0..t.seats() as u8).filter(|&s| t.may_act(s)).collect::<Vec<_>>()[..] {
        [seat] => Ok(seat),
        ref seats => fail(format!("seats that may act: {seats:?}")),
    }
}

fn attempt<G: Fuzzed>(t: &mut G, seat: u8, mv: G::Move, log: &mut Vec<(u8, G::Move)>, setup: &G::Setup, rng: &mut Rng) -> Result<bool, String> {
    let before = t.clone();
    let checked = t.check(seat, mv);
    let legal = t.legal(seat, mv);
    match t.apply(seat, mv) {
        Ok(_) if !legal => fail(format!("accepted seat {seat}'s {mv:?}, which the rules forbid")),
        Ok(_) if checked.is_err() => fail(format!("check refused seat {seat}'s {mv:?} ({checked:?}) but apply took it")),
        Ok(_) => {
            log.push((seat, mv));
            t.after_move(&before, seat, mv)?;
            t.state(setup, log, rng)?;
            Ok(true)
        }
        Err(r) if legal => fail(format!("refused seat {seat}'s legal {mv:?}: {r:?}")),
        Err(r) if checked != Err(r) => fail(format!("seat {seat}'s {mv:?}: check said {checked:?}, apply refused {r:?}")),
        Err(r) if format!("{t:?}") != format!("{before:?}") => fail(format!("refusing seat {seat}'s {mv:?} ({r:?}) changed the table")),
        Err(_) => Ok(false),
    }
}

fn steps<G: Fuzzed>(t: &mut G, log: &mut Vec<(u8, G::Move)>, tried: &mut Tried<G::Move>, setup: &G::Setup, rng: &mut Rng, checks: &mut Rng) -> Result<(), String> {
    t.state(setup, log, checks)?;
    let passive = rng.below(3 * t.seats()) as u8;
    while !t.is_over() {
        if log.len() > 2_000 {
            return fail("the hand never ends");
        }
        let turn = one_to_act(t)?;
        for _ in 0..rng.below(3) {
            let (seat, mv) = if !log.is_empty() && rng.chance(0.3) { log[rng.below(log.len())] } else { t.hostile(turn, rng) };
            tried.push((seat, mv, false));
            attempt(t, seat, mv, log, setup, checks)?;
        }
        if t.is_over() {
            break;
        }
        let turn = one_to_act(t)?;
        let mv = match t.passive(turn).filter(|_| turn == passive) {
            Some(mv) => mv,
            None => t.honest(turn, rng),
        };
        tried.push((turn, mv, true));
        if !attempt(t, turn, mv, log, setup, checks)? {
            return fail(format!("refused seat {turn}'s honest {mv:?}: {:?}", t.check(turn, mv)));
        }
    }
    let (seat, mv) = t.hostile(0, rng);
    tried.push((seat, mv, false));
    attempt(t, seat, mv, log, setup, checks)?;
    finished(t, log, setup, checks)
}

fn finished<G: Fuzzed>(t: &mut G, log: &[(u8, G::Move)], setup: &G::Setup, rng: &mut Rng) -> Result<(), String> {
    if (0..t.seats() as u8).any(|s| t.may_act(s)) {
        return fail("a seat may act after the end");
    }
    let units = t.settlement().ok_or("a finished hand with no settlement")?.units;
    if units.len() != t.seats() || units.iter().sum::<i32>() != 0 {
        return fail(format!("settlement {units:?} is not zero-sum over the seats"));
    }
    let mut again = G::deal(setup);
    for &(seat, mv) in log.iter() {
        again.apply(seat, mv).map_err(|r| format!("replaying seat {seat}'s {mv:?} from the seed: {r:?}"))?;
    }
    if format!("{again:?}") != format!("{t:?}") {
        return fail("the seed and the moves rebuild a different table");
    }
    t.ended(setup, log, rng)?;
    coins(&units, rng)
}

fn coins(units: &[i32], rng: &mut Rng) -> Result<(), String> {
    let unit = 1 + rng.below(20) as u32;
    let open = rng.chance(0.5);
    let mut staked = Vec::new();
    for (seat, u) in units.iter().enumerate() {
        if open || rng.chance(0.8) {
            let hold = if open { (u.unsigned_abs() * unit) as f64 + rng.below(5) as f64 } else { rng.below(300) as f64 };
            staked.push(Staked { seat, hold });
        }
    }
    let mut room = || if open || rng.chance(0.5) { f64::INFINITY } else { rng.below(200) as f64 };
    let pair_room: [[f64; settle::SEATS]; settle::SEATS] = std::array::from_fn(|_| std::array::from_fn(|_| room()));
    let win_room: [f64; settle::SEATS] = std::array::from_fn(|_| room());
    let as_f64: Vec<f64> = units.iter().map(|&u| u as f64).collect();
    let p = settle::payouts(&as_f64, unit as f64, &staked, &pair_room, &win_room).map_err(|e| format!("payouts refused {units:?}: {e:?}"))?;
    let n = staked.len();
    let held: f64 = staked.iter().map(|s| s.hold).sum();
    if p.amounts[..n].iter().sum::<f64>() != held || p.amounts[..n].iter().any(|&a| a < 0.0) || p.flows.iter().flatten().any(|&f| f < 0.0) {
        return fail(format!("payouts {:?} of holds {staked:?} for {units:?} create, lose or owe coins", &p.amounts[..n]));
    }
    if open && staked.iter().enumerate().any(|(i, s)| p.amounts[i] != s.hold + (units[s.seat] * unit as i32) as f64) {
        return fail(format!("full stakes and no caps, yet payouts {:?} differ from {units:?} x {unit}", &p.amounts[..n]));
    }
    Ok(())
}

fn run<G: Fuzzed>(game: &str, default_hands: u64) -> u64 {
    let (base, hands) = (env_or("FUZZ_SEED", 65), env_or("FUZZ_HANDS", default_hands));
    let mut rng = Rng::new(base);
    let mut played = 0;
    while played < hands {
        let mut setup = Some(G::first(&mut rng));
        for _ in 0..1 + rng.below(4) {
            let Some(s) = setup else { break };
            let mut t = G::deal(&s);
            let (mut log, mut tried) = (Vec::new(), Vec::new());
            let seed = rng.next_u64();
            let mut checks = Rng::new(seed);
            let why = match catch_unwind(AssertUnwindSafe(|| steps(&mut t, &mut log, &mut tried, &s, &mut rng, &mut checks))) {
                Ok(Ok(())) => None,
                Ok(Err(why)) => Some(why),
                Err(p) => Some(panicked(p)),
            };
            if let Some(why) = why {
                let path = save::<G>(game, base, played, seed, &s, &tried, &why);
                panic!("{game} FUZZ_SEED={base} FUZZ_HANDS={}, hand {played}: {why}\nsetup {s:?}\nmoves {tried:?}\nfixture {path}", played + 1);
            }
            played += 1;
            setup = t.next(&s, &mut rng);
        }
    }
    played
}

#[derive(Clone, Copy, Debug)]
struct TlSetup {
    seed: u64,
    starter: i32,
    seated: u32,
    rules: u32,
}

fn random_play(hand: CardSet, rng: &mut Rng) -> CardSet {
    let all = plays(hand);
    all.get(rng.below(all.len())).copied().unwrap_or(CardSet::EMPTY)
}

fn reshuffled(t: &tl::Table, keep: u8, rng: &mut Rng) -> tl::Table {
    let mut x = t.clone();
    let others: Vec<usize> = (0..SEATS).filter(|&s| s != keep as usize).collect();
    let mut pool: Vec<Card> = FULL_DECK.minus(t.played).minus(t.hands[keep as usize]).iter().collect();
    rng.shuffle(&mut pool);
    for s in others {
        let rest = pool.split_off(t.hands[s].len());
        x.hands[s] = CardSet::of(&pool);
        pool = rest;
    }
    x
}

impl Fuzzed for tl::Table {
    type Setup = TlSetup;

    fn encode(s: &TlSetup) -> String {
        format!("seed {}\nstarter {}\nseated {}\nrules {}\n", s.seed, s.starter, s.seated, s.rules)
    }

    fn decode(f: &Fixture) -> Option<TlSetup> {
        Some(TlSetup { seed: f.get("seed")?, starter: f.get("starter")?, seated: f.get("seated")?, rules: f.get("rules")? })
    }

    fn code(mv: tl::Move) -> String {
        match mv {
            tl::Move::Pass => "pass".into(),
            tl::Move::Play(c) => c.0.to_string(),
        }
    }

    fn uncode(code: &str) -> Option<tl::Move> {
        if code == "pass" {
            return Some(tl::Move::Pass);
        }
        code.parse().ok().map(|c| tl::Move::Play(CardSet(c)))
    }

    fn deal(s: &TlSetup) -> Self {
        new_table(s.seed, s.starter, s.seated, s.rules).expect("rule bits below 96 are valid")
    }

    fn first(rng: &mut Rng) -> TlSetup {
        TlSetup { seed: rng.next_u64(), starter: -1, seated: rng.below(16) as u32, rules: rng.below(96) as u32 }
    }

    fn next(&self, s: &TlSetup, rng: &mut Rng) -> Option<TlSetup> {
        Some(TlSetup { seed: rng.next_u64(), starter: self.finish[0] as i32, ..*s })
    }

    fn honest(&self, seat: u8, rng: &mut Rng) -> tl::Move {
        if self.auto_pass(seat) {
            AUTO_PASSES.fetch_add(1, Ordering::Relaxed);
            return tl::Move::Pass;
        }
        if let Some(all) = self.auto_finish(seat).filter(|_| rng.chance(0.5)) {
            return tl::Move::Play(all);
        }
        if rng.chance(0.15) {
            return bot_move(self, seat, if rng.chance(0.1) { 2 } else { rng.below(2) as u32 }, rng.next_u64());
        }
        let moves = self.legal_moves(seat);
        moves.get(rng.below(moves.len())).copied().unwrap_or(tl::Move::Pass)
    }

    fn passive(&self, _: u8) -> Option<tl::Move> {
        self.trick.map(|_| tl::Move::Pass)
    }

    fn hostile(&self, turn: u8, rng: &mut Rng) -> (u8, tl::Move) {
        let other = (turn + 1 + rng.below(SEATS - 1) as u8) % SEATS as u8;
        let own = self.hands[turn as usize];
        let play = match rng.below(8) {
            0 => return (other, if rng.chance(0.3) { tl::Move::Pass } else { tl::Move::Play(random_play(self.hands[other as usize], rng)) }),
            1 => return ([4, 7, 255][rng.below(3)], tl::Move::Play(random_play(own, rng))),
            2 => random_play(self.hands[other as usize], rng),
            3 => random_play(own, rng).union(FULL_DECK.minus(own).iter().nth(rng.below(52 - own.len())).map_or(CardSet::EMPTY, |c| CardSet::EMPTY.with(c))),
            4 => [CardSet::EMPTY, FULL_DECK, CardSet(u64::MAX), CardSet(1 << 52), CardSet(rng.next_u64())][rng.below(5)],
            5 => CardSet(own.0 & rng.next_u64() & rng.next_u64()),
            6 => random_play(own, rng),
            _ => return (turn, tl::Move::Pass),
        };
        (turn, tl::Move::Play(play))
    }

    fn legal(&self, seat: u8, mv: tl::Move) -> bool {
        tien_len_oracle::oracle_legal(self, seat, mv)
    }

    fn after_move(&self, before: &Self, seat: u8, mv: tl::Move) -> Result<(), String> {
        let played = match mv {
            tl::Move::Play(c) => c,
            tl::Move::Pass => CardSet::EMPTY,
        };
        for s in 0..SEATS {
            let want = if s == seat as usize { before.hands[s].minus(played) } else { before.hands[s] };
            if self.hands[s] != want {
                return fail(format!("seat {s}'s hand went from {:?} to {:?} on seat {seat}'s {mv:?}", before.hands[s], self.hands[s]));
            }
        }
        if self.played != before.played.union(played) || self.history.len() != before.history.len() + 1 || self.history.last() != Some(&(seat, mv)) {
            return fail(format!("the cards played or the history do not record seat {seat}'s {mv:?}"));
        }
        Ok(())
    }

    fn state(&self, _: &TlSetup, _: &[(u8, tl::Move)], rng: &mut Rng) -> Result<(), String> {
        let mut seen = self.played;
        for s in 0..SEATS {
            if !self.hands[s].intersect(seen).is_empty() || (!self.seated[s] && !self.hands[s].is_empty()) {
                return fail(format!("seat {s}'s hand {:?} repeats a card or belongs to an empty seat", self.hands[s]));
            }
            seen = seen.union(self.hands[s]);
        }
        if seen.len() != tl::HAND * self.players() || !seen.is_subset(FULL_DECK) {
            return fail(format!("{} cards in play for {} players", seen.len(), self.players()));
        }
        if let Some(tr) = self.trick {
            let last = self.history.iter().rev().find(|(_, m)| matches!(m, tl::Move::Play(_)));
            if classify(tr.cards) != Some(tr.combo) || last != Some(&(tr.by, tl::Move::Play(tr.cards))) {
                return fail(format!("the table shows {tr:?}, not the last play {last:?}"));
            }
        }
        for keep in 0..SEATS as u8 {
            let mine = self.view(keep);
            if mine.hand != self.hands[keep as usize] || seat_view_json(&mine) != seat_view_json(&reshuffled(self, keep, rng).view(keep)) {
                return fail(format!("seat {keep}'s view depends on cards it may not see"));
            }
        }
        if self.is_over() {
            return Ok(());
        }
        let turn = self.turn;
        if self.is_out(turn) || self.passed[turn as usize] {
            return fail(format!("seat {turn} has the turn but is out or has passed"));
        }
        if self.auto_pass(turn) && self.legal_moves(turn) != [tl::Move::Pass] {
            return fail(format!("auto-pass would skip seat {turn}, who can play"));
        }
        let keep = (turn + 1 + rng.below(SEATS - 1) as u8) % SEATS as u8;
        if reshuffled(self, keep, rng).auto_pass(turn) != self.auto_pass(turn) {
            return fail(format!("auto-pass for seat {turn} depends on which cards it holds, not how many"));
        }
        Ok(())
    }

    fn ended(&self, s: &TlSetup, _: &[(u8, tl::Move)], rng: &mut Rng) -> Result<(), String> {
        let mut order = self.finish.clone();
        order.sort();
        if order != (0..SEATS as u8).filter(|&x| self.seated[x as usize]).collect::<Vec<_>>() {
            return fail(format!("finish order {:?} does not rank exactly the seats dealt in", self.finish));
        }
        let dealt = deal(&mut Rng::new(s.seed), SEATS, tl::HAND);
        if dealt.iter().fold(CardSet::EMPTY, |all, &h| all.union(h)) != FULL_DECK || dealt.iter().any(|h| h.len() != tl::HAND) {
            return fail("the deal is not the 52 cards, 13 a seat");
        }
        for seat in (0..SEATS).filter(|&x| self.seated[x]) {
            let held = self.history.iter().fold(self.hands[seat], |h, &(by, mv)| match mv {
                tl::Move::Play(c) if by as usize == seat => h.union(c),
                _ => h,
            });
            if held != dealt[seat] {
                return fail(format!("seat {seat} held {held:?} in the hand, but the seed dealt it {:?}", dealt[seat]));
            }
        }
        let h = tl_new((s.seed >> 32) as u32, s.seed as u32, s.starter, s.seated, s.rules);
        for &(seat, mv) in &self.history {
            if tl_apply(h, seat as u32, move_value(mv)) <= 0 {
                tl_free(h);
                return fail(format!("the server interface refused seat {seat}'s {mv:?} on replay"));
            }
        }
        let moved = self.history.iter().fold(0, |m, &(seat, _)| m | 1 << seat);
        let (human, acted, left, present) = (rng.below(16) as u32, moved & rng.below(16) as u32, rng.below(16) as u32 & rng.below(16) as u32, rng.below(16) as u32);
        let packed = tl_points(h, human, acted, left, present);
        tl_free(h);
        if packed < 0 {
            return fail(format!("points for a finished hand: code {packed}"));
        }
        let plies = self.history.len();
        for seat in 0..SEATS {
            let bit = |mask: u32| mask & 1 << seat != 0;
            let own_move = if plies == 0 { self.finish[0] as usize == seat && bit(present) } else { bit(acted) };
            if packed >> (8 * seat) & 0xff != 0 && (!bit(human) || bit(left) || !own_move) {
                return fail(format!("seat {seat} earned points without a move of its own (human {human:b}, acted {acted:b}, left {left:b}, present {present:b})"));
            }
        }
        Ok(())
    }
}

#[derive(Clone, Debug)]
struct PokerSetup {
    seed: u64,
    stacks: Vec<u32>,
    button: u8,
    blind: u32,
}

impl Fuzzed for poker::Table {
    type Setup = PokerSetup;

    fn encode(s: &PokerSetup) -> String {
        let stacks: Vec<String> = s.stacks.iter().map(u32::to_string).collect();
        format!("seed {}\nstacks {}\nbutton {}\nblind {}\n", s.seed, stacks.join(" "), s.button, s.blind)
    }

    fn decode(f: &Fixture) -> Option<PokerSetup> {
        Some(PokerSetup { seed: f.get("seed")?, stacks: f.list("stacks")?, button: f.get("button")?, blind: f.get("blind")? })
    }

    fn code(mv: poker::Move) -> String {
        match mv {
            poker::Move::Fold => "fold".into(),
            poker::Move::Check => "check".into(),
            poker::Move::Call => "call".into(),
            poker::Move::RaiseTo(x) => x.to_string(),
        }
    }

    fn uncode(code: &str) -> Option<poker::Move> {
        match code {
            "fold" => Some(poker::Move::Fold),
            "check" => Some(poker::Move::Check),
            "call" => Some(poker::Move::Call),
            x => x.parse().ok().map(poker::Move::RaiseTo),
        }
    }

    fn deal(s: &PokerSetup) -> Self {
        poker::Table::deal(s.seed, &s.stacks, s.button, s.blind).expect("a valid poker table")
    }

    fn first(rng: &mut Rng) -> PokerSetup {
        let n = 2 + rng.below(5);
        let top = [40, 2_000, MAX_STACK as usize / n][rng.below(3)];
        let mut stacks: Vec<u32> = (0..n).map(|_| if rng.chance(0.15) { 0 } else { 1 + rng.below(top) as u32 }).collect();
        stacks[0] = stacks[0].max(1);
        stacks[1] = stacks[1].max(1);
        rng.shuffle(&mut stacks);
        PokerSetup { seed: rng.next_u64(), stacks, button: rng.below(n) as u8, blind: 2 + rng.below(top.min(400)) as u32 }
    }

    fn next(&self, s: &PokerSetup, rng: &mut Rng) -> Option<PokerSetup> {
        (self.stacks.iter().filter(|&&c| c > 0).count() >= 2).then(|| PokerSetup { seed: rng.next_u64(), stacks: self.stacks.clone(), button: self.next_button(), blind: s.blind })
    }

    fn honest(&self, seat: u8, rng: &mut Rng) -> poker::Move {
        let v = self.view(seat);
        match rng.below(10) {
            0 => poker::Move::Fold,
            1 => poker_bot::choose(v, seat, if rng.chance(0.5) { poker_bot::Level::Easy } else { poker_bot::Level::Normal }, rng.next_u64()),
            2 => poker_bot::stand_in(&v, seat),
            3..=5 if v.can_raise => {
                let low = v.min_raise.min(v.max_raise);
                poker::Move::RaiseTo(low + rng.below((v.max_raise - low) as usize + 1) as u32)
            }
            _ if v.to_call == 0 => poker::Move::Check,
            _ => poker::Move::Call,
        }
    }

    fn passive(&self, seat: u8) -> Option<poker::Move> {
        Some(if self.to_call(seat) == 0 { poker::Move::Check } else { poker::Move::Call })
    }

    fn hostile(&self, turn: u8, rng: &mut Rng) -> (u8, poker::Move) {
        let n = self.seats() as u8;
        let seat = match rng.below(3) {
            0 => turn,
            1 => (turn + 1 + rng.below(n as usize - 1) as u8) % n,
            _ => [6, 9, 255][rng.below(3)],
        };
        let i = turn as usize;
        let (current, max) = (self.bets[i] + self.to_call(turn), self.bets[i] + self.stacks[i]);
        if !self.can_raise(turn) && max > current && rng.chance(0.5) {
            return (turn, poker::Move::RaiseTo(if rng.chance(0.5) { max } else { self.min_raise().min(max) }));
        }
        let amounts = [0, 1, current, max + 1, self.min_raise().saturating_sub(1), u32::MAX, rng.next_u64() as u32 % (2 * MAX_STACK)];
        let mv = match rng.below(4) {
            0 => poker::Move::Fold,
            1 => poker::Move::Check,
            2 => poker::Move::Call,
            _ => poker::Move::RaiseTo(amounts[rng.below(amounts.len())]),
        };
        (seat, mv)
    }

    fn legal(&self, seat: u8, mv: poker::Move) -> bool {
        if self.is_over() || seat != self.turn || seat as usize >= self.seats() {
            return false;
        }
        let i = seat as usize;
        let (current, max) = (self.bets[i] + self.to_call(seat), self.bets[i] + self.stacks[i]);
        match mv {
            poker::Move::Fold => true,
            poker::Move::Check => self.to_call(seat) == 0,
            poker::Move::Call => self.to_call(seat) > 0,
            poker::Move::RaiseTo(x) => self.can_raise(seat) && x > current && x <= max && (x >= self.min_raise() || x == max),
        }
    }

    fn after_move(&self, before: &Self, seat: u8, mv: poker::Move) -> Result<(), String> {
        let n = self.seats();
        if (0..n as u8).any(|s| self.hand(s) != before.hand(s)) || !before.board.is_subset(self.board) {
            return fail(format!("seat {seat}'s {mv:?} changed hole cards or took a card off the board"));
        }
        if (0..n).any(|s| before.folded[s] && !self.folded[s]) {
            return fail("a folded seat came back");
        }
        if !self.is_over() && (0..n).any(|s| self.stacks[s] > before.stacks[s] || (s != seat as usize && self.stacks[s] != before.stacks[s])) {
            return fail(format!("seat {seat}'s {mv:?} moved chips it should not"));
        }
        Ok(())
    }

    fn state(&self, s: &PokerSetup, log: &[(u8, poker::Move)], _: &mut Rng) -> Result<(), String> {
        let n = self.seats();
        let mut seen = self.board;
        if self.street > 3 || self.board.len() != [0, 3, 4, 5][self.street as usize] {
            return fail(format!("{} board cards on street {}", self.board.len(), self.street));
        }
        for (seat, &dealt) in s.stacks.iter().enumerate() {
            let hole = self.hand(seat as u8);
            if hole.len() != if dealt > 0 { 2 } else { 0 } || !hole.intersect(seen).is_empty() {
                return fail(format!("seat {seat}'s hole cards {hole:?} are missing, extra or repeat a card"));
            }
            seen = seen.union(hole);
        }
        let held: u32 = self.stacks.iter().sum::<u32>() + if self.is_over() { 0 } else { self.contributed.iter().sum() };
        if !seen.is_subset(FULL_DECK) || held != s.stacks.iter().sum::<u32>() {
            return fail(format!("{held} chips at a table dealt {}", s.stacks.iter().sum::<u32>()));
        }
        let mut twin = <Self as Fuzzed>::deal(&PokerSetup { seed: !s.seed, ..s.clone() });
        for &(seat, mv) in log {
            twin.apply(seat, mv).map_err(|r| format!("seat {seat}'s {mv:?} is refused on a table dealt other cards: {r:?}"))?;
        }
        if twin.is_over() != self.is_over() {
            return fail("whether the hand is over depends on the cards");
        }
        let live = self.folded.iter().filter(|&&f| !f).count();
        for seat in 0..n {
            let v = self.view(seat as u8);
            if v.mine != self.hand(seat as u8) || v.board != self.board {
                return fail(format!("seat {seat} is shown {:?} as its own cards and {:?} as the board", v.mine, v.board));
            }
            if without_cards(self, seat as u8) != without_cards(&twin, seat as u8) {
                return fail(format!("seat {seat}'s view JSON depends on cards it may not see"));
            }
            for j in (0..n).filter(|&j| j != seat) {
                let want = if self.is_over() && live >= 2 && !self.folded[j] { self.hand(j as u8) } else { CardSet::EMPTY };
                if v.shown[j] != want {
                    return fail(format!("seat {seat} is shown {:?} of seat {j}'s cards", v.shown[j]));
                }
            }
        }
        if !self.is_over() && (self.folded[self.turn as usize] || self.stacks[self.turn as usize] == 0) {
            return fail(format!("seat {} has the turn but folded or has no chips", self.turn));
        }
        Ok(())
    }

    fn ended(&self, s: &PokerSetup, log: &[(u8, poker::Move)], _: &mut Rng) -> Result<(), String> {
        let units = self.settlement().map(|x| x.units).unwrap_or_default();
        let chips: [u32; 6] = std::array::from_fn(|i| s.stacks.get(i).copied().unwrap_or(0));
        let h = pk_new((s.seed >> 32) as u32, s.seed as u32, s.stacks.len() as u32, s.button as u32, s.blind, chips[0], chips[1], chips[2], chips[3], chips[4], chips[5]);
        let codes: Vec<i32> = log.iter().map(|&(seat, mv)| pk_apply(h as u32, seat as u32, core_wasm::poker::move_value(mv))).collect();
        pk_free(h as u32);
        if h < 0 || codes.iter().any(|&c| c <= 0) || codes.last().is_some_and(|&c| c & 4 == 0) {
            return fail(format!("the server interface replays the hand as {h}, {codes:?}"));
        }
        if units.iter().zip(&self.stacks).zip(&s.stacks).any(|((&u, &end), &start)| u != end as i32 - start as i32) {
            return fail(format!("settlement {units:?} is not the change in stacks"));
        }
        let c = &self.contributed;
        let live = self.folded.iter().filter(|&&f| !f).count();
        for (i, &u) in units.iter().enumerate() {
            let others = || (0..c.len()).filter(move |&j| j != i).map(|j| c[j]);
            let most: i64 = others().map(|cj| cj.min(c[i]) as i64).sum();
            let at_risk = c[i].min(others().max().unwrap_or(0)) as i64;
            let net = u as i64;
            let strength = |j: usize| poker::rank(self.hand(j as u8).union(self.board));
            let best = !self.folded[i] && (0..c.len()).all(|j| j == i || self.folded[j] || strength(j) < strength(i));
            let fits = if self.folded[i] { net == -at_risk } else { -at_risk <= net && net <= most && (live > 1 || net == most) && (!best || net == most) };
            if !fits {
                return fail(format!("seat {i} nets {net} with {at_risk} at risk (folded {}, can win at most {most})", self.folded[i]));
            }
        }
        Ok(())
    }
}

fn without_cards(t: &poker::Table, seat: u8) -> String {
    let v = t.view(seat);
    let list = |xs: Vec<String>| xs.join(",");
    let mut json = view_json(t, seat).replacen(&format!("\"mine\":{},\"board\":{},", v.mine.0, v.board.0), "", 1).replacen(&format!(",\"shown\":[{}]", list(v.shown.iter().map(|c| c.0.to_string()).collect())), "", 1);
    if let Some(s) = t.settlement() {
        json = json.replacen(&format!(",\"stacks\":[{}]", list(v.stacks.iter().map(u32::to_string).collect())), "", 1).replacen(&format!(",\"settlement\":[{}]", list(s.units.iter().map(i32::to_string).collect())), "", 1);
        json = json.replacen(&format!("\"toCall\":{},", v.to_call), "", 1).replacen(&format!("\"maxRaise\":{},", v.max_raise), "", 1);
    }
    json
}

#[test]
fn tien_len_hands_keep_every_invariant_against_honest_and_hostile_players() {
    let hands = run::<tl::Table>("tien_len", 300);
    let fired = AUTO_PASSES.load(Ordering::Relaxed);
    assert!(hands < 300 || fired >= hands / 10, "auto-pass fired {fired} times in {hands} hands");
}

#[test]
fn every_fixture_replays_with_every_invariant() {
    let mut seen = 0;
    for entry in std::fs::read_dir(FIXTURES).expect("tests/fixtures") {
        let path = entry.expect("a fixture").path();
        if path.extension().is_none_or(|e| e != "txt") {
            continue;
        }
        let f = Fixture::parse(&std::fs::read_to_string(&path).expect("a fixture"));
        let done = catch_unwind(|| match f.0.get("game").map(String::as_str) {
            Some("tien_len") => replay::<tl::Table>(&f),
            Some("poker") => replay::<poker::Table>(&f),
            other => Err(format!("no game {other:?}")),
        })
        .unwrap_or_else(|p| Err(panicked(p)));
        if let Err(why) = done {
            panic!("{}: {why}", path.display());
        }
        seen += 1;
    }
    assert!(seen > 0, "no fixtures in {FIXTURES}");
}

#[test]
fn poker_hands_keep_every_invariant_against_honest_and_hostile_players() {
    run::<poker::Table>("poker", 300);
}

#[test]
fn about_one_first_hand_in_22_is_won_at_the_deal() {
    let (base, deals) = (env_or("FUZZ_SEED", 65), 50_000);
    let mut rng = Rng::new(base);
    let wins: Vec<Instant> = (0..deals).filter_map(|_| new_table(rng.next_u64(), -1, 0b1111, Rules::default().bits()).and_then(|t| t.instant).map(|(_, kind)| kind)).collect();
    let rate = wins.len() as f64 / deals as f64;
    assert!((0.039..0.052).contains(&rate), "FUZZ_SEED={base}: {} of {deals} first hands won at the deal ({rate})", wins.len());
    assert_eq!(wins.iter().collect::<BTreeSet<_>>().len(), 6, "FUZZ_SEED={base}: some kind of win at the deal never came up");
}
