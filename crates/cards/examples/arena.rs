//! Bot levels against each other over many seeded hands.
//!
//!     cargo run --release -p cards --example arena [hands]
//!
//! For each pair of levels A and B: one A against three B, the A seat
//! rotating round the table, every deal also played with the levels
//! swapped. Prints how often A finishes first and its average place
//! (2.5 is what a level equal to the others gets), and the slowest choice.

use cards::bot::{choose, Level};
use cards::tien_len::{Rules, Table};
use cards::Rng;
use std::time::Instant;

fn main() {
    let hands: u64 = std::env::args().nth(1).and_then(|a| a.parse().ok()).unwrap_or(2000);
    let mut times: Vec<Vec<f64>> = vec![Vec::new(); 3];
    let mut choices = 0u64;
    let started = Instant::now();
    println!("{hands} deals per pairing, the lone seat rotating; expected first rate at equal strength 25%");
    for a in Level::ALL {
        for b in Level::ALL {
            if a == b {
                continue;
            }
            let (mut first, mut places) = (0u64, 0u64);
            for seed in 0..hands {
                let lone = (seed % 4) as u8;
                let mut t = Table::deal(seed, Rules::default());
                let mut rng = Rng::new(seed.wrapping_mul(7919));
                while !t.is_over() {
                    let s = t.turn;
                    let level = if s == lone { a } else { b };
                    let t0 = Instant::now();
                    let m = choose(&t, s, level, &mut rng);
                    times[level as usize].push(t0.elapsed().as_secs_f64() * 1e3);
                    choices += 1;
                    t.apply(s, m).unwrap();
                }
                let place = t.place(lone).unwrap() as u64;
                first += (place == 1) as u64;
                places += place;
            }
            println!(
                "1 {a:?} vs 3 {b:?}: {a:?} first {:.1}%, average place {:.2}",
                first as f64 * 100.0 / hands as f64,
                places as f64 / hands as f64
            );
        }
    }
    println!("{choices} choices in {:.0} s", started.elapsed().as_secs_f64());
    for level in Level::ALL {
        let t = &mut times[level as usize];
        t.sort_by(|a, b| a.partial_cmp(b).unwrap());
        let at = |q: f64| t[((t.len() - 1) as f64 * q) as usize];
        println!("{level:?}: median {:.3} ms, 99th percentile {:.2} ms, slowest {:.2} ms", at(0.5), at(0.99), at(1.0));
    }
}
