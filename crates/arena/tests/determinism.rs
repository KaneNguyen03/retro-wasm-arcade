use std::fs;

#[test]
fn the_source_has_no_floats_no_hash_maps_and_no_clock() {
    let src = concat!(env!("CARGO_MANIFEST_DIR"), "/src");
    let mut lines = 0;
    for entry in fs::read_dir(src).unwrap() {
        let path = entry.unwrap().path();
        assert!(path.is_file(), "{}: a folder; make this test walk it", path.display());
        for (n, line) in fs::read_to_string(&path).unwrap().lines().enumerate() {
            let code = line.split("//").next().unwrap();
            let at = format!("{}:{}: {line}", path.display(), n + 1);
            for word in ["f32", "f64", "HashMap", "HashSet", "Instant", "SystemTime", "isize"] {
                assert!(!code.contains(word), "{word} in the arena: {at}");
            }
            let float = code.as_bytes().windows(3).any(|w| w[0].is_ascii_digit() && w[1] == b'.' && w[2].is_ascii_digit());
            assert!(!float, "a number with a fraction in the arena: {at}");
            lines += 1;
        }
    }
    assert!(lines > 100);
    let lib = fs::read_to_string(format!("{src}/lib.rs")).unwrap();
    for lint in ["arithmetic_side_effects", "float_arithmetic", "indexing_slicing"] {
        assert!(lib.contains(&format!("    clippy::{lint},\n")), "lib.rs no longer denies clippy::{lint}");
    }
}
