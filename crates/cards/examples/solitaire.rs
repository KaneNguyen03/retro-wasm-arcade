//! How often following the hints wins a Solitaire deal, and what it costs.
//!
//!     cargo run --release -p cards --example solitaire 5000
//!
//! Prints the share of deals that [`Table::hint`] wins from the first move,
//! the moves those wins take, the longest run of deals in a row it loses
//! (what [`TRIES`] must cover), how many of the lost ones end
//! [`Table::stuck`], and the time to check a deal, to pick a winnable one
//! and to replay a won game.

use cards::solitaire::{replay, Table, TRIES};
use cards::Game;
use std::time::Instant;

fn main() {
    let deals: u64 = std::env::args().nth(1).and_then(|a| a.parse().ok()).unwrap_or(2000);
    let start = Instant::now();
    let (mut moves, mut most, mut run, mut longest, mut stuck) = (0, 0, 0, 0, 0);
    let mut won = Vec::new();
    for seed in 0..deals {
        let mut t = Table::deal(seed);
        while let Some(mv) = t.hint() {
            t.apply(0, mv).unwrap();
        }
        if t.won() {
            moves += t.bytes().len();
            most = most.max(t.bytes().len());
            run = 0;
            won.push(t);
        } else {
            run += 1;
            longest = longest.max(run);
            stuck += usize::from(t.stuck());
        }
    }
    let check = start.elapsed().as_secs_f64() * 1e6 / deals as f64;
    let wins = won.len();
    println!("hints win {wins} of {deals} deals ({:.1}%) in {:.0} moves on average, at most {most}", 100.0 * wins as f64 / deals as f64, moves as f64 / wins.max(1) as f64);
    println!("longest run of lost deals: {longest} (TRIES = {TRIES}); lost deals that end stuck: {stuck}; checking a deal: {check:.0} us");
    let start = Instant::now();
    let found: u64 = (0..200u64).map(|n| Table::winnable(n * 7919).seed() - n * 7919).sum();
    println!("Table::winnable: {:.0} us on average over 200 seeds, {:.1} deals looked at", start.elapsed().as_secs_f64() * 1e6 / 200.0, 1.0 + found as f64 / 200.0);
    let start = Instant::now();
    let score: u32 = won.iter().cycle().take(2000).map(|t| replay(t.seed(), &t.bytes()).unwrap().score).sum();
    println!("replay of a won game: {:.1} us (checksum {})", start.elapsed().as_secs_f64() * 1e6 / 2000.0, score % 1000);
}
