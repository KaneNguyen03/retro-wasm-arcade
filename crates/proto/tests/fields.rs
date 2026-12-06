mod wire;

use proto::Fields;
use std::collections::HashMap;
use wire::Json;

struct OldFields<'a> {
    map: HashMap<&'a str, &'a str>,
}

impl<'a> OldFields<'a> {
    fn parse(text: &'a str) -> OldFields<'a> {
        OldFields { map: text.lines().filter_map(|l| l.split_once('=')).collect() }
    }

    fn str(&self, key: &str) -> Option<&'a str> {
        self.map.get(key).copied()
    }

    fn num(&self, key: &str) -> Option<f64> {
        self.str(key)?.parse().ok().filter(|v: &f64| v.is_finite())
    }

    fn int(&self, key: &str) -> Option<i64> {
        self.num(key).map(|v| v as i64)
    }

    fn flag(&self, key: &str) -> bool {
        self.str(key) == Some("true")
    }

    fn cards(&self, key: &str) -> u64 {
        match self.num(key) {
            Some(v) if v >= 0.0 && v < (1u64 << 52) as f64 && v.fract() == 0.0 => v as u64,
            _ => 0,
        }
    }
}

const MISSING: [&str; 5] = ["", "nope", "t.x", "seats.9.name", "hand"];

fn same_as_old(text: &str, at: &str) -> usize {
    let (old, new) = (OldFields::parse(text), Fields::parse(text));
    let mut keys: Vec<&str> = text.lines().filter_map(|l| l.split_once('=')).map(|(k, _)| k).collect();
    keys.extend(MISSING);
    for k in &keys {
        assert_eq!(new.str(k), old.str(k), "{at}: str({k:?}) of {text:?}");
        assert_eq!(new.num(k).map(f64::to_bits), old.num(k).map(f64::to_bits), "{at}: num({k:?}) of {text:?}");
        assert_eq!(new.int(k), old.int(k), "{at}: int({k:?}) of {text:?}");
        assert_eq!(new.flag(k), old.flag(k), "{at}: flag({k:?}) of {text:?}");
        assert_eq!(new.mask(k), old.cards(k), "{at}: mask({k:?}) of {text:?}");
    }
    keys.len()
}

const HAND_MADE: [&str; 6] = [
    r#"{"frame":{"b":1,"10":"y","2":"x","a":{"1":true,"0":null,"x":[null,1,[2,[]],{}]},"4294967294":0,"4294967295":0,"01":0,"-1":0}}"#,
    r#"{"frame":{"a":1,"b":2,"a":3}}"#,
    r#"{"frame":{"s":"line\nbreak\r\n\ttab \u0000 é é 😀 \ud800 \udc00x \ud800A \"q\" \\ \/  ","":{"":"empty keys"},"k\ny":"a key with a line break","=":"x=y"}}"#,
    r#"{"frame":{"n":[0,-1,1.5,0.1,1e+21,1e-7,123456789012345680000,-0.000001,4503599627370495]}}"#,
    r#"{"frame":{"t":"state","deep":{"deeper":{"deepest":{"x":false}}},"empty":{},"none":[]}}"#,
    r#"{"frame":[{"a":1},"b",[true]]}"#,
];

#[test]
fn the_rust_test_flatten_is_the_page_s() {
    let goldens = wire::goldens(&["down", "res"]);
    let made: Vec<Json> = HAND_MADE.iter().map(|l| wire::parse(l).and_then(|j| match j {
        Json::Obj(mut f) => f.pop().map(|(_, v)| v),
        _ => None,
    }).expect(l)).collect();
    let mut lines: Vec<&str> = goldens.iter().map(|g| g.line.as_str()).collect();
    lines.extend(HAND_MADE);
    let page = wire::page_flatten(&lines);
    assert_eq!(page.len(), lines.len(), "one flattened text per frame from node");
    let ours = goldens.iter().map(|g| (g.at.clone(), &g.frame)).chain(made.iter().enumerate().map(|(i, f)| (format!("hand-made frame {i}"), f)));
    for ((at, frame), page) in ours.zip(&page) {
        assert_eq!(&wire::flatten(frame), page, "{at}");
    }
    let down = goldens.iter().filter(|g| g.line.starts_with("{\"dir\":\"down\"")).count();
    println!("flatten: {} golden frames ({down} down, {} res) and {} hand-made, the same as web/arcade_net.js", goldens.len(), goldens.len() - down, HAND_MADE.len());
    assert!(down > 400 && goldens.len() - down > 50, "the goldens lost their frames");
}

const VALUES: [&str; 56] = [
    "", "x", "true", "false", "True", "TRUE", "null", "undefined", "NaN", "nan", "inf", "Infinity", "-Infinity", "infinity", "1e400", "-1e400",
    "1e308", "-0", "0", "-0.0", "00", "1", "-1", "1.5", "-1.5", "0.5", "1e3", "1E3", "1e-3", ".5", "5.", " 1", "1 ", "+1", "0x10", "1_000",
    "4503599627370495", "4503599627370496", "4503599627370495.5", "4503599627370494.9", "9007199254740993", "9223372036854775807",
    "9223372036854775808", "-9223372036854775809", "1e19", "-1e19", "4294967295", "4294967296", "-2147483649", "2147483648", "x=y", "=", "chào",
    "😀", "1\r", "\u{2028}",
];

const SHAPES: [&str; 22] = [
    "", "\n", "k", "k\nk=1", "k=1\nk=2", "k=1\nk=", "k=\nk=1", "k=1\r\nj=2\r\n", "k=1\r\nj", "=1", "=", "k==1", "k=a=b", "a.b=1\na=2",
    " k=1", "k =1", "K=1", "k=1\n\nk=2\n", "k=1\rj=2", "\u{2028}k=1", "k=1\nk=x\nk=2.5", "t=state\nt=refused",
];

#[test]
fn the_reader_reads_what_the_old_one_read() {
    let mut checks = 0;
    let goldens = wire::goldens(&["down", "res"]);
    for g in &goldens {
        checks += same_as_old(&wire::flatten(&g.frame), &g.at);
    }
    for v in VALUES {
        checks += same_as_old(&format!("k={v}"), "a value");
        checks += same_as_old(&format!("k={v}\nk=1"), "a value, then another");
        checks += same_as_old(&format!("k=1\nk={v}"), "another value, then this one");
    }
    for text in SHAPES {
        checks += same_as_old(text, "a shape");
    }
    println!("reader: {checks} keys read alike over {} golden frames, {} values and {} shapes", goldens.len(), VALUES.len(), SHAPES.len());
}

#[test]
fn values_read_as_the_client_expects() {
    let f = Fields::parse("t=state\na=1\na=2\nb\nc=x=y\r\nd=-1.5\ne=1e400\ng=4503599627370495\nh=4503599627370496\ni=2.5\nj=true\nk=True\nl=\nm=-1e300");
    assert_eq!(f.str("t"), Some("state"));
    assert_eq!(f.str("a"), Some("2"));
    assert_eq!(f.str("b"), None);
    assert_eq!(f.str("c"), Some("x=y"));
    assert_eq!(f.str("l"), Some(""));
    assert_eq!(f.str("z"), None);
    assert_eq!((f.num("d"), f.int("d")), (Some(-1.5), Some(-1)));
    assert_eq!((f.num("e"), f.int("e"), f.mask("e")), (None, None, 0));
    assert_eq!(f.int("m"), Some(i64::MIN));
    assert_eq!((f.mask("g"), f.mask("h"), f.mask("i"), f.mask("d")), ((1 << 52) - 1, 0, 0, 0));
    assert_eq!((f.flag("j"), f.flag("k"), f.flag("a"), f.flag("z")), (true, false, false, false));
    assert_eq!((f.num("l"), f.int("j"), f.mask("z")), (None, None, 0));
}
