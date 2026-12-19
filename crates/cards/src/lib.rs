//! Card rules for Neon Arcade, with no rendering and no dependency but the
//! workspace's seeded generator, `crates/rng`.
//!
//! The same rules run in the browser game (`src/games/tien_len.rs`) and are
//! meant to run on a server for online tables, so the crate is `no_std`
//! (it needs only `alloc`) and every random choice comes from a seeded
//! [`Rng`]: the same seed and the same moves give the same game.
//!
//! - [`card`]: cards, the 52-card deck as a bit set, seeded shuffle and deal.
//! - [`game`]: the [`Game`] trait every game on the engine implements, and
//!   the per-hand [`Settlement`] in units of a table's stake.
//! - [`tien_len`]: the complete rules of Tiến lên (southern rules), as a
//!   [`tien_len::Table`] that accepts or refuses moves.
//! - [`bot`]: computer players at three levels.
//!
//! Every rule variant is written down in `docs/cards.md`.

#![no_std]

extern crate alloc;
#[cfg(test)]
extern crate std;

pub mod bot;
pub mod card;
pub mod game;
pub mod poker;
pub mod poker_bot;
pub mod solitaire;
pub mod tien_len;
pub mod xi_dach;

pub use card::{Card, CardSet, Rank, Suit};
pub use game::{Game, Settlement};
pub use ::rng::{self, Rng};

// std's stable sort compiles to about 6 KB of wasm per comparator
// (https://github.com/rust-lang/rust/tree/1.100.0/library/core/src/slice/sort/stable).
/// Sorts `v` in place, keeping equal items in order: a small merge sort.
pub fn stable_sort<T: Copy>(v: &mut [T], less: impl Fn(&T, &T) -> bool) {
    let mut run = alloc::vec::Vec::with_capacity(v.len());
    let mut w = 1;
    while w < v.len() {
        let mut i = 0;
        while i + w < v.len() {
            let (m, e) = (i + w, (i + 2 * w).min(v.len()));
            let (mut a, mut b) = (i, m);
            run.clear();
            while a < m && b < e {
                if less(&v[b], &v[a]) {
                    run.push(v[b]);
                    b += 1;
                } else {
                    run.push(v[a]);
                    a += 1;
                }
            }
            run.extend_from_slice(&v[a..m]);
            run.extend_from_slice(&v[b..e]);
            v[i..e].copy_from_slice(&run);
            i = e;
        }
        w *= 2;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use alloc::vec::Vec;

    #[test]
    fn stable_sort_gives_the_order_of_slice_sort_by() {
        let mut rng = Rng::new(7);
        for round in 0..3000 {
            let len = rng.below(if round % 10 == 0 { 600 } else { 40 });
            let keys = 1 + rng.below(if round % 3 == 0 { 4 } else { 1000 });
            let v: Vec<(usize, usize)> = (0..len).map(|i| (rng.below(keys), i)).collect();
            let mut old = v.clone();
            old.sort_by_key(|a| a.0);
            let mut new = v;
            stable_sort(&mut new, |a, b| a.0 < b.0);
            assert_eq!(new, old, "round {round}");
        }
    }
}
