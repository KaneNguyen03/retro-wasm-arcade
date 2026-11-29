//! The parity fixture the server's tests replay through the `.wasm` must be
//! what the rules produce today, or the server would be tested against
//! stale rules. After a rules change: `cargo run -p cards-wasm --example parity`.
#[test]
fn the_checked_in_parity_fixture_is_current() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../server/test/fixtures/parity.json");
    let on_disk = std::fs::read_to_string(path).expect("server/test/fixtures/parity.json: run cargo run -p cards-wasm --example parity");
    let now = cards_wasm::parity::fixture(cards_wasm::parity::HANDS);
    assert!(on_disk == now, "server/test/fixtures/parity.json is stale: run cargo run -p cards-wasm --example parity");
}

#[test]
fn the_checked_in_poker_parity_fixture_is_current() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../server/test/fixtures/poker-parity.json");
    let on_disk = std::fs::read_to_string(path).expect("server/test/fixtures/poker-parity.json: run cargo run -p cards-wasm --example parity");
    let now = cards_wasm::poker::parity::fixture(cards_wasm::poker::parity::HANDS);
    assert!(on_disk == now, "server/test/fixtures/poker-parity.json is stale: run cargo run -p cards-wasm --example parity");
}
