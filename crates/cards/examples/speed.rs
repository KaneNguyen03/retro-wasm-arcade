//! How fast the hot card code runs in this build profile.
//!
//!     cargo run --release -p cards --example speed
//!
//! Prints the time for 2,000,000 seven-card Poker rankings, a Tiến lên Hard
//! bot's average move (over the moves of 40 seeded hands), and a Poker Normal
//! bot's average choice. Used to check that the release profile keeps the
//! card crate fast (see the profile overrides in the root Cargo.toml).

use cards::bot::{choose as tl_choose, Level as TlLevel};
use cards::card::shuffled_deck;
use cards::poker::{rank, Table as PokerTable};
use cards::poker_bot::{choose as pk_choose, Level as PkLevel};
use cards::tien_len::{Rules, Table};
use cards::{CardSet, Game, Rng};
use std::time::Instant;

fn main() {
    let mut rng = Rng::new(5);
    let hands: Vec<CardSet> = (0..1000).map(|_| CardSet::of(&shuffled_deck(&mut rng)[..7])).collect();
    let start = Instant::now();
    let mut sum = 0u64;
    for _ in 0..2000 {
        for h in &hands {
            sum = sum.wrapping_add(rank(*h) as u64);
        }
    }
    println!("poker rank x 2,000,000: {:.0} ms (checksum {})", start.elapsed().as_secs_f64() * 1e3, sum % 1000);

    let (mut moves, start) = (0u32, Instant::now());
    for seed in 0..40 {
        let mut t = Table::deal(seed, Rules::default());
        let mut r = Rng::new(seed);
        while !t.is_over() {
            let seat = t.turn;
            let m = tl_choose(&t, seat, TlLevel::Hard, &mut r);
            t.apply(seat, m).unwrap();
            moves += 1;
        }
    }
    println!("tien len Hard bot: {:.2} ms a move ({moves} moves)", start.elapsed().as_secs_f64() * 1e3 / moves as f64);

    let (mut moves, start) = (0u32, Instant::now());
    for seed in 0..200 {
        let mut t = PokerTable::deal(seed, &[1000; 6], 0, 20).unwrap();
        while !t.is_over() {
            let seat = t.turn;
            let m = pk_choose(t.view(seat), seat, PkLevel::Normal, seed ^ moves as u64);
            t.apply(seat, m).unwrap();
            moves += 1;
        }
    }
    println!("poker Normal bot: {:.3} ms a choice ({moves} choices)", start.elapsed().as_secs_f64() * 1e3 / moves as f64);
}
