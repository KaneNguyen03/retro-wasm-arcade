//! Writes `server/test/fixtures/parity.json`: whole hands played natively,
//! which the server's tests replay through the `.wasm` (see
//! `core_wasm::parity`).
fn main() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../server/test/fixtures/parity.json");
    std::fs::create_dir_all(std::path::Path::new(path).parent().unwrap()).unwrap();
    std::fs::write(path, core_wasm::parity::fixture(core_wasm::parity::HANDS)).unwrap();
    println!("wrote {path}");
    let poker = concat!(env!("CARGO_MANIFEST_DIR"), "/../../server/test/fixtures/poker-parity.json");
    std::fs::write(poker, core_wasm::poker::parity::fixture(core_wasm::poker::parity::HANDS)).unwrap();
    println!("wrote {poker}");
    let arena = concat!(env!("CARGO_MANIFEST_DIR"), "/../../server/test/fixtures/arena-parity.json");
    std::fs::write(arena, core_wasm::arena::parity::fixture()).unwrap();
    println!("wrote {arena}");
}
