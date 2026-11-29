//! Poker bots against each other over many seeded hands.
//!
//!     cargo run --release -p cards --example poker_arena [hands]
//!
//! One Normal bot against five Easy bots at six seats (and heads-up), the
//! Normal seat and the button rotating, every hand from 1,000 chips with a
//! big blind of 20 (the online tables' rooms). Prints the Normal bot's average
//! chips won per hand (0 at equal strength) in big blinds, and the time per
//! choice.

use cards::poker::Table;
use cards::poker_bot::{choose, Level};
use cards::Game;
use std::time::Instant;

fn main() {
    let hands: u64 = std::env::args().nth(1).and_then(|a| a.parse().ok()).unwrap_or(2000);
    for seats in [6usize, 2] {
        let mut won = 0i64;
        let mut times = Vec::new();
        for seed in 0..hands {
            let normal = (seed % seats as u64) as u8;
            let mut t = Table::deal(seed, &vec![1000; seats], (seed / seats as u64 % seats as u64) as u8, 20).unwrap();
            let mut ply = 0u64;
            while !t.is_over() {
                let seat = t.turn;
                let level = if seat == normal { Level::Normal } else { Level::Easy };
                let start = Instant::now();
                let mv = choose(t.view(seat), seat, level, seed ^ ply.wrapping_mul(0x9E37_79B9));
                if level == Level::Normal {
                    times.push(start.elapsed().as_secs_f64() * 1e6);
                }
                t.apply(seat, mv).expect("legal");
                ply += 1;
            }
            won += t.settlement().unwrap().units[normal as usize] as i64;
        }
        times.sort_by(|a, b| a.total_cmp(b));
        let pct = |p: f64| times[((times.len() - 1) as f64 * p) as usize];
        println!(
            "{seats} seats, {hands} hands: Normal vs Easy wins {:+.2} big blinds a hand; Normal choice median {:.0} us, p99 {:.0} us, max {:.0} us",
            won as f64 / hands as f64 / 20.0,
            pct(0.5),
            pct(0.99),
            times.last().unwrap()
        );
    }
}
