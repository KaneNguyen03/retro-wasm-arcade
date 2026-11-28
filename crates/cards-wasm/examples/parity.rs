//! Writes `server/test/fixtures/parity.json`: whole hands played natively,
//! which the server's tests replay through the `.wasm` (see
//! `cards_wasm::parity`).
fn main() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../server/test/fixtures/parity.json");
    std::fs::create_dir_all(std::path::Path::new(path).parent().unwrap()).unwrap();
    std::fs::write(path, cards_wasm::parity::fixture(cards_wasm::parity::HANDS)).unwrap();
    println!("wrote {path}");
}
