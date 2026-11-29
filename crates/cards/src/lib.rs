//! Card rules for Neon Arcade, with no rendering and no dependencies.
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
pub mod rng;
pub mod poker;
pub mod poker_bot;
pub mod tien_len;

pub use card::{Card, CardSet, Rank, Suit};
pub use game::{Game, Settlement};
pub use rng::Rng;
