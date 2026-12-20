//! What a run of Xì dách scores, for players who stand from 16 to 19
//! points, for one who plays as the dealer bot does, and for a cheat who
//! reads the deck the client holds.
//!
//!     cargo run --release -p cards --example xi_dach 100000
//!
//! For each player: the share of hands won, tied and lost, the stakes won a
//! hand on average, the share of runs won and of runs that end out of
//! chips, the score's mean, percentiles and most, how often the profit
//! reaches [`PROFIT_CAP`], and how often each special hand comes up. Then
//! the moves a run takes and the time to replay one.

use cards::xi_dach::{dealer_hits, replay, value, Kind, Move, Table, Verdict, HANDS, MAX_SCORE, PROFIT_CAP, START_CHIPS, STAKE};
use cards::Game;
use std::time::Instant;

type Policy = dyn Fn(&Table) -> Move;

fn stands_from(at: u8) -> impl Fn(&Table) -> Move {
    move |t| if value(t.player()).points < at { Move::Hit } else { Move::Stand }
}

fn as_dealer(t: &Table) -> Move {
    if dealer_hits(t.player()) { Move::Hit } else { Move::Stand }
}

fn units_after(t: &Table, mv: Move) -> i32 {
    let mut t = t.clone();
    t.apply(0, mv).unwrap();
    t.settled().map_or_else(|| best_units(&t).1, |s| s.units)
}

fn best_units(t: &Table) -> (Move, i32) {
    t.legal_moves(0).into_iter().map(|mv| (mv, units_after(t, mv))).max_by_key(|&(mv, units)| (units, mv == Move::Stand)).unwrap()
}

fn seer(t: &Table) -> Move {
    best_units(t).0
}

fn run(seed: u64, policy: &Policy) -> (Table, [u32; 3], i64, [u32; 4]) {
    let mut t = Table::deal(seed);
    let (mut verdicts, mut units, mut kinds) = ([0; 3], 0, [0; 4]);
    loop {
        if let Some(s) = t.settled() {
            verdicts[s.verdict as usize] += 1;
            units += i64::from(s.units);
            for k in [s.player, s.dealer] {
                match k {
                    Kind::XiBang => kinds[0] += 1,
                    Kind::XiDach => kinds[1] += 1,
                    Kind::NguLinh(_) => kinds[2] += 1,
                    Kind::Quac => kinds[3] += 1,
                    Kind::Points(_) => {}
                }
            }
            if t.is_over() {
                return (t, verdicts, units, kinds);
            }
            t.apply(0, Move::Next).unwrap();
            continue;
        }
        let mv = policy(&t);
        t.apply(0, if t.check(0, mv).is_ok() { mv } else { Move::Hit }).unwrap();
    }
}

fn main() {
    let runs: u64 = std::env::args().nth(1).and_then(|a| a.parse().ok()).filter(|&n: &u64| n > 0).unwrap_or(20000);
    println!("{runs} runs of {HANDS} hands, {START_CHIPS} chips, stake {STAKE}; most score {MAX_SCORE}");
    let players: [(&str, Box<Policy>); 6] = [
        ("stands from 16", Box::new(stands_from(16))),
        ("stands from 17", Box::new(stands_from(17))),
        ("stands from 18", Box::new(stands_from(18))),
        ("stands from 19", Box::new(stands_from(19))),
        ("as the dealer", Box::new(as_dealer)),
        ("reads the deck", Box::new(seer)),
    ];
    for (who, policy) in &players {
        let (mut verdicts, mut units, mut kinds, mut won, mut broke, mut capped) = ([0u64; 3], 0i64, [0u64; 4], 0u64, 0u64, 0u64);
        let mut scores = Vec::with_capacity(runs as usize);
        for seed in 0..runs {
            let (t, v, u, k) = run(seed, policy.as_ref());
            verdicts.iter_mut().zip(v).for_each(|(a, b)| *a += u64::from(b));
            kinds.iter_mut().zip(k).for_each(|(a, b)| *a += u64::from(b));
            units += u;
            let tally = t.tally();
            won += u64::from(tally.won);
            broke += u64::from(t.hand_no() < HANDS);
            capped += u64::from(t.chips() >= START_CHIPS + PROFIT_CAP);
            scores.push(tally.score);
        }
        scores.sort_unstable();
        let hands: u64 = verdicts.iter().sum();
        let pct = |n: u64, of: u64| 100.0 * n as f64 / of as f64;
        let at = |q: f64| scores[((scores.len() - 1) as f64 * q) as usize];
        println!("player {who}: hands won {:.1}%, tied {:.1}%, lost {:.1}%; {:+.4} stakes a hand", pct(verdicts[Verdict::Won as usize], hands), pct(verdicts[Verdict::Tie as usize], hands), pct(verdicts[Verdict::Lost as usize], hands), units as f64 / hands as f64);
        println!("  runs won {:.1}%, out of chips {:.2}%, profit capped {:.1}%; score mean {:.0}, median {}, p90 {}, p99 {}, most {}", pct(won, runs), pct(broke, runs), pct(capped, runs), scores.iter().map(|&s| f64::from(s)).sum::<f64>() / runs as f64, at(0.5), at(0.9), at(0.99), scores[scores.len() - 1]);
        println!("  per hand (either side): xì bàng {:.2}%, xì dách {:.2}%, ngũ linh {:.2}%, quắc {:.1}%", pct(kinds[0], hands), pct(kinds[1], hands), pct(kinds[2], hands), pct(kinds[3], hands));
    }
    let (mut fewest, mut most) = (usize::MAX, 0);
    let start = Instant::now();
    for seed in 0..runs {
        let (t, ..) = run(seed, &stands_from(17));
        let bytes = t.bytes();
        if t.tally().won {
            fewest = fewest.min(bytes.len());
        }
        most = most.max(bytes.len());
        replay(seed, &bytes).unwrap();
    }
    println!("moves: a won run {fewest} at fewest, any run {most} at most; playing and replaying a run: {:.1} us", start.elapsed().as_secs_f64() * 1e6 / runs as f64);
}
