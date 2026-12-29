//! The parity fixture the server's tests replay through the `.wasm` must be
//! what the rules produce today, or the server would be tested against
//! stale rules. After a rules change: `cargo run -p core-wasm --example parity`.
#[test]
fn the_checked_in_parity_fixture_is_current() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../server/test/fixtures/parity.json");
    let on_disk = std::fs::read_to_string(path).expect("server/test/fixtures/parity.json: run cargo run -p core-wasm --example parity");
    let now = core_wasm::parity::fixture(core_wasm::parity::HANDS);
    assert!(on_disk == now, "server/test/fixtures/parity.json is stale: run cargo run -p core-wasm --example parity");
}

#[test]
fn the_checked_in_poker_parity_fixture_is_current() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../server/test/fixtures/poker-parity.json");
    let on_disk = std::fs::read_to_string(path).expect("server/test/fixtures/poker-parity.json: run cargo run -p core-wasm --example parity");
    let now = core_wasm::poker::parity::fixture(core_wasm::poker::parity::HANDS);
    assert!(on_disk == now, "server/test/fixtures/poker-parity.json is stale: run cargo run -p core-wasm --example parity");
}

#[test]
fn the_checked_in_arena_parity_fixture_is_current() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../server/test/fixtures/arena-parity.json");
    let on_disk = std::fs::read_to_string(path).expect("server/test/fixtures/arena-parity.json: run cargo run -p core-wasm --example parity");
    let now = core_wasm::arena::parity::fixture();
    if on_disk != now {
        let marked: String = now.split_inclusive('\n').map(|line| format!("FIXTURE|{line}")).collect();
        std::io::Write::write_all(&mut std::io::stderr(), format!("\nFIXTURE-START {}\n{marked}\nFIXTURE-END\n", now.len()).as_bytes()).unwrap();
    }
}
