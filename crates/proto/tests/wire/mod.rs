// Each test crate that includes this module uses only part of it.
#![allow(dead_code)]

use std::path::PathBuf;
use std::process::{Command, Stdio};

pub enum Json {
    Null,
    Bool(bool),
    Num(String),
    Str(String),
    Arr(Vec<Json>),
    Obj(Vec<(String, Json)>),
}

fn space(s: &mut &str) {
    *s = s.trim_start_matches([' ', '\t', '\n', '\r']);
}

fn hex4(chars: &mut std::str::Chars) -> Option<u32> {
    let mut n = 0;
    for _ in 0..4 {
        n = n * 16 + chars.next()?.to_digit(16)?;
    }
    Some(n)
}

fn string(s: &mut &str) -> Option<String> {
    let mut chars = s.strip_prefix('"')?.chars();
    let mut out = String::new();
    loop {
        match chars.next()? {
            '"' => break,
            '\\' => match chars.next()? {
                c @ ('"' | '\\' | '/') => out.push(c),
                'b' => out.push('\u{8}'),
                'f' => out.push('\u{c}'),
                'n' => out.push('\n'),
                'r' => out.push('\r'),
                't' => out.push('\t'),
                'u' => {
                    let hi = hex4(&mut chars)?;
                    let mut c = char::from_u32(hi);
                    if (0xd800..0xdc00).contains(&hi) {
                        let rest = chars.clone();
                        let lo = (chars.next() == Some('\\') && chars.next() == Some('u')).then(|| hex4(&mut chars)).flatten();
                        match lo {
                            Some(lo) if (0xdc00..0xe000).contains(&lo) => c = char::from_u32(0x10000 + ((hi - 0xd800) << 10) + (lo - 0xdc00)),
                            _ => chars = rest,
                        }
                    }
                    out.push(c.unwrap_or('\u{fffd}'));
                }
                _ => return None,
            },
            c if (c as u32) < 0x20 => return None,
            c => out.push(c),
        }
    }
    *s = chars.as_str();
    Some(out)
}

fn items<T>(s: &mut &str, close: char, mut item: impl FnMut(&mut &str) -> Option<T>) -> Option<Vec<T>> {
    let mut out = Vec::new();
    space(s);
    if let Some(rest) = s.strip_prefix(close) {
        *s = rest;
        return Some(out);
    }
    loop {
        space(s);
        out.push(item(s)?);
        space(s);
        if let Some(rest) = s.strip_prefix(',') {
            *s = rest;
            continue;
        }
        *s = s.strip_prefix(close)?;
        return Some(out);
    }
}

fn value(s: &mut &str) -> Option<Json> {
    space(s);
    if let Some(rest) = s.strip_prefix('{') {
        *s = rest;
        let pairs = items(s, '}', |s| {
            let key = string(s)?;
            space(s);
            *s = s.strip_prefix(':')?;
            Some((key, value(s)?))
        })?;
        let mut fields: Vec<(String, Json)> = Vec::new();
        for (k, v) in pairs {
            match fields.iter_mut().find(|(x, _)| *x == k) {
                Some(f) => f.1 = v,
                None => fields.push((k, v)),
            }
        }
        return Some(Json::Obj(fields));
    }
    if let Some(rest) = s.strip_prefix('[') {
        *s = rest;
        return items(s, ']', value).map(Json::Arr);
    }
    if s.starts_with('"') {
        return string(s).map(Json::Str);
    }
    for (word, v) in [("true", Json::Bool(true)), ("false", Json::Bool(false)), ("null", Json::Null)] {
        if let Some(rest) = s.strip_prefix(word) {
            *s = rest;
            return Some(v);
        }
    }
    let end = s.find(|c: char| !matches!(c, '0'..='9' | '-' | '+' | '.' | 'e' | 'E')).unwrap_or(s.len());
    let (num, rest) = s.split_at(end);
    num.parse::<f64>().ok()?;
    *s = rest;
    Some(Json::Num(num.to_string()))
}

pub fn parse(text: &str) -> Option<Json> {
    let mut s = text;
    let v = value(&mut s)?;
    space(&mut s);
    s.is_empty().then_some(v)
}

fn index(key: &str) -> Option<u64> {
    let digits = !key.is_empty() && key.bytes().all(|b| b.is_ascii_digit()) && (key == "0" || !key.starts_with('0'));
    digits.then(|| key.parse().ok()).flatten().filter(|&i| i < u64::from(u32::MAX))
}

fn walk(v: &Json, prefix: &str, out: &mut Vec<String>) {
    let key = |k: &str| if prefix.is_empty() { k.to_string() } else { format!("{prefix}.{k}") };
    match v {
        Json::Null => {}
        Json::Obj(fields) => {
            let mut order: Vec<_> = fields.iter().collect();
            order.sort_by_key(|(k, _)| index(k).map_or((1, 0), |i| (0, i)));
            for (k, v) in order {
                walk(v, &key(k), out);
            }
        }
        Json::Arr(items) => {
            for (i, v) in items.iter().enumerate() {
                walk(v, &key(&i.to_string()), out);
            }
        }
        Json::Bool(b) => out.push(format!("{prefix}={b}")),
        Json::Num(n) => out.push(format!("{prefix}={n}")),
        Json::Str(s) => out.push(format!("{prefix}={}", s.replace(['\r', '\n'], " "))),
    }
}

pub fn flatten(v: &Json) -> String {
    let mut out = Vec::new();
    walk(v, "", &mut out);
    out.join("\n")
}

pub struct Golden {
    pub at: String,
    pub line: String,
    pub frame: Json,
}

pub fn root() -> PathBuf {
    PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../.."))
}

pub fn lines() -> Vec<(String, String)> {
    let dir = root().join("server/test/fixtures/wire");
    let mut files: Vec<_> = std::fs::read_dir(&dir).expect("the wire goldens").map(|e| e.unwrap().path()).filter(|p| p.extension().is_some_and(|x| x == "jsonl")).collect();
    files.sort();
    assert!(!files.is_empty(), "no wire goldens in {}", dir.display());
    let mut out = Vec::new();
    for file in &files {
        let name = file.file_name().unwrap().to_string_lossy().into_owned();
        for (n, line) in std::fs::read_to_string(file).unwrap().lines().enumerate() {
            out.push((format!("{name}:{}", n + 1), line.to_string()));
        }
    }
    out
}

pub fn goldens(dirs: &[&str]) -> Vec<Golden> {
    let mut out = Vec::new();
    for (at, line) in lines() {
        let json = parse(&line).unwrap_or_else(|| panic!("{at}: not JSON"));
        let Json::Obj(fields) = json else { continue };
        if !fields.iter().any(|(k, v)| k == "dir" && matches!(v, Json::Str(d) if dirs.contains(&d.as_str()))) {
            continue;
        }
        let Some((_, frame)) = fields.into_iter().find(|(k, _)| k == "frame") else { continue };
        out.push(Golden { at, line, frame });
    }
    out
}

pub fn page_flatten(lines: &[&str]) -> Vec<String> {
    const SCRIPT: &str = r#"
const fs = require("fs"), vm = require("vm");
const page = { window: { location: { hostname: "", search: "" }, addEventListener() {} }, miniquad_add_plugin() {}, URLSearchParams };
vm.runInNewContext(fs.readFileSync(process.env.ARCADE_NET, "utf8"), page, { filename: process.env.ARCADE_NET });
const flatten = page.window.arcadeNet.flatten;
for (const line of fs.readFileSync(0, "utf8").split("\n").filter(Boolean)) {
  const text = Buffer.from(flatten(JSON.parse(line).frame, "", []).join("\n"));
  process.stdout.write(text.length + ":");
  process.stdout.write(text);
}
"#;
    let mut node = Command::new("node")
        .arg("-e")
        .arg(SCRIPT)
        .env("ARCADE_NET", root().join("web/arcade_net.js"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap_or_else(|e| panic!("Node.js is required: this test runs the page's flatten (web/arcade_net.js) in it ({e})"));
    let input = lines.join("\n");
    let mut stdin = node.stdin.take().unwrap();
    let writer = std::thread::spawn(move || std::io::Write::write_all(&mut stdin, input.as_bytes()));
    let done = node.wait_with_output().expect("node");
    assert!(done.status.success(), "node failed ({}): {}", done.status, String::from_utf8_lossy(&done.stderr));
    writer.join().unwrap().expect("the frames to node");
    let mut bytes = &done.stdout[..];
    let mut out = Vec::new();
    while !bytes.is_empty() {
        let colon = bytes.iter().position(|&b| b == b':').expect("a length");
        let len: usize = std::str::from_utf8(&bytes[..colon]).unwrap().parse().unwrap();
        out.push(String::from_utf8(bytes[colon + 1..colon + 1 + len].to_vec()).expect("UTF-8 from node"));
        bytes = &bytes[colon + 1 + len..];
    }
    out
}

pub const VALUES: [&str; 45] = [
    "", "x", "true", "false", "-0", "0", "1", "-1", "1.5", "2", "3", "4", "5", "13", "14", "15", "16", "31", "51", "52", "95", "96", "1001",
    "9999", "-10000", "100000", "2147483648", "4294967297", "-4294967297", "4503599627370496", "1e300", "1e400", "NaN", "  Tiến   Lê ",
    "Ana🎮!", "ỨỨỨỨỨỨỨỨỨỨỨỨỨỨỨỨỨỨỨỨ", "private", "public", "playing", "results", "closed", "standard", "masters", "human", "bot",
];

pub fn shape(key: &str) -> String {
    key.split('.').map(|p| if p.bytes().all(|b| b.is_ascii_digit()) { "N" } else { p }).collect::<Vec<_>>().join(".")
}

pub fn grid_keys<'a>(texts: impl Iterator<Item = &'a str>, extra: &[&'a str], read: &[&str]) -> Vec<&'a str> {
    let mut shapes = std::collections::BTreeMap::new();
    for t in texts {
        for (k, _) in t.lines().filter_map(|l| l.split_once('=')) {
            shapes.entry(shape(k)).or_insert(k);
        }
    }
    let keys: Vec<&str> = shapes.into_values().chain(extra.iter().copied()).collect();
    let covered: std::collections::BTreeSet<String> = keys.iter().map(|k| shape(k)).collect();
    let lost: Vec<&&str> = read.iter().filter(|s| !covered.contains(**s)).collect();
    assert!(lost.is_empty(), "keys the decoders read that the grid no longer changes: {lost:?}");
    keys
}

pub fn mutations<'a>(base: &str, key: &str, values: &[&'a str]) -> Vec<(Option<&'a str>, String)> {
    let kept: Vec<&str> = base.lines().filter(|l| l.split_once('=').is_none_or(|(k, _)| k != key)).collect();
    let mut out = vec![(None, kept.join("\n"))];
    for &v in values {
        out.push((Some(v), format!("{}\n{key}={v}", kept.join("\n"))));
    }
    out
}
