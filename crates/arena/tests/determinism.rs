use std::fs;

const LINTS: [&str; 6] = ["arithmetic_side_effects", "expect_used", "float_arithmetic", "indexing_slicing", "panic", "unwrap_used"];
const KNOWN: [&str; 4] = ["#![forbid(unsafe_code)]", "(COLS * ROWS) as usize", "COLS as usize", "ROWS as usize"];
const GENERATOR_MAY: [&str; 3] = [
    "(((self.next_u64() >> 32) * n as u64) >> 32) as usize",
    "pub fn chance(&mut self, p: f32) -> bool {",
    "((self.next_u64() >> 40) as f32) < p * (1u64 << 24) as f32",
];
const REFUSED: [(&str, &str); 19] = [
    ("f32", "a float"),
    ("f64", "a float"),
    ("chance(", "the generator's one float method"),
    ("HashMap", "a hash map"),
    ("HashSet", "a hash set"),
    ("Instant", "a clock"),
    ("SystemTime", "a clock"),
    ("isize", "a number as wide as a pointer"),
    ("as usize", "a cast to a pointer-wide number: go through u8 or u16 with usize::from"),
    ("usize::try_from", "a pointer-wide conversion: go through u8 or u16 with usize::from"),
    ("as _", "a cast to a type the compiler picks, which can be usize"),
    ("try_into", "a conversion to a type the compiler picks, which can be usize"),
    ("usize::MAX", "the pointer width"),
    ("usize::BITS", "the pointer width"),
    ("size_of", "the pointer width"),
    ("capacity", "what the allocator gave"),
    ("unsafe", "unsafe code"),
    ("allow(", "a lint switched off"),
    ("expect(", "a lint switched off, or a panic"),
];

fn has_float_literal(code: &str) -> bool {
    let bytes = code.as_bytes();
    let goes_on = |i: usize| bytes.get(i).is_some_and(|c| *c == b'.' || *c == b'_' || c.is_ascii_alphabetic());
    let fraction = (1..bytes.len()).any(|i| bytes[i - 1].is_ascii_digit() && bytes[i] == b'.' && !goes_on(i + 1));
    let words = code.split(|c: char| !c.is_ascii_alphanumeric() && c != '_');
    let exponent = |word: &str| word.starts_with(|c: char| c.is_ascii_digit()) && !word.starts_with("0x") && word.contains(['e', 'E']);
    fraction || words.into_iter().any(exponent)
}

fn problems(source: &str) -> Vec<String> {
    let mut found = Vec::new();
    for (n, line) in source.lines().enumerate() {
        let mut code: String = line.split("//").next().unwrap().split('"').step_by(2).collect::<Vec<_>>().join("\"\"");
        for known in KNOWN {
            code = code.replace(known, "");
        }
        let refused = REFUSED.iter().filter(|(word, _)| code.contains(word)).map(|(_, why)| *why);
        let float = has_float_literal(&code).then_some("a number with a fraction or an exponent");
        found.extend(refused.chain(float).map(|why| format!("line {}: {why}: {line}", n + 1)));
    }
    found
}

#[test]
fn the_source_has_no_floats_no_hash_maps_no_clock_and_nothing_as_wide_as_a_pointer() {
    let src = concat!(env!("CARGO_MANIFEST_DIR"), "/src");
    let mut lines = 0;
    for entry in fs::read_dir(src).unwrap() {
        let path = entry.unwrap().path();
        assert!(path.is_file(), "{}: a folder; make this test walk it", path.display());
        let source = fs::read_to_string(&path).unwrap();
        assert_eq!(problems(&source), Vec::<String>::new(), "{}", path.display());
        lines += source.lines().count();
    }
    assert!(lines > 100);
    let lib = fs::read_to_string(format!("{src}/lib.rs")).unwrap();
    assert!(lib.contains("\n#![forbid(unsafe_code)]\n"), "lib.rs no longer forbids unsafe code");
    let denied = lib.split("\n#![deny(").nth(1).and_then(|rest| rest.split(")]").next()).unwrap_or("");
    for lint in LINTS {
        assert!(denied.contains(&format!("clippy::{lint}")), "lib.rs no longer denies clippy::{lint}");
    }
}

#[test]
fn the_generator_the_arena_draws_from_has_no_unsafe_code_and_only_its_known_exceptions() {
    let rng = fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../rng/src/lib.rs")).unwrap();
    assert!(rng.contains("\n#![forbid(unsafe_code)]\n"), "crates/rng no longer forbids unsafe code");
    let refused: Vec<&str> = rng.lines().filter(|line| !problems(line).is_empty()).map(str::trim).collect();
    assert_eq!(refused, GENERATOR_MAY, "crates/rng may hold its float method and one cast of a small number, nothing else the arena is refused");
}

#[test]
fn the_source_check_catches_each_thing_it_is_there_for() {
    let bad = [
        "let x = 1.5;",
        "let x = 2.;",
        "let x = 1e3;",
        "let x = 4 as f32;",
        "if rng.chance(Default::default()) {}",
        "let i = (big as usize) % CELLS;",
        "let i = usize::try_from(big).ok();",
        "let i: usize = big as _;",
        "let i: usize = big.try_into().unwrap_or(0);",
        "if v.capacity() > 8 {}",
        "let w = core::mem::size_of::<usize>();",
        "let m = usize::MAX;",
        "let n: isize = 0;",
        "unsafe { *p }",
        "#[allow(clippy::indexing_slicing)]",
        "#[expect(clippy::arithmetic_side_effects)]",
        "use std::collections::HashMap;",
        "let t = Instant::now();",
    ];
    for line in bad {
        assert_eq!(problems(line).len(), 1, "{line}: {:?}", problems(line));
    }
    let fine = [
        "for n in 1..=c.range {",
        "let at = (c.at.0.wrapping_add(dx), c.at.1);",
        "for (arm, dir) in arms.iter_mut().zip(UP..) {",
        "let h = 0xcbf2_9ce4_8422_2325_u64; // 1.5 f32",
        "pub const CELLS: usize = (COLS * ROWS) as usize;",
        "\"3.#++...++#.4\",",
        "let out = usize::from(p.stock);",
    ];
    for line in fine {
        assert_eq!(problems(line), Vec::<String>::new(), "{line}");
    }
}
