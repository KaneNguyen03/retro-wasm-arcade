//! The property board game without a screen, a clock or a source of chance:
//! the page (through `crates/street-page`) and the server (through
//! `crates/core-wasm`) run the same rules.
#![no_std]
#![forbid(unsafe_code)]

#[cfg(test)]
extern crate std;

pub mod rules;
