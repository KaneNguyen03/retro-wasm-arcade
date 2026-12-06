use proto::{json_string, ClientMsg};
use std::collections::BTreeSet;

fn old_json_string(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn old(msg: &ClientMsg) -> String {
    match *msg {
        ClientMsg::Ping => "{\"t\":\"ping\"}".to_string(),
        ClientMsg::Start => "{\"t\":\"start\"}".to_string(),
        ClientMsg::Setup => "{\"t\":\"setup\"}".to_string(),
        ClientMsg::Again => "{\"t\":\"again\"}".to_string(),
        ClientMsg::Leave => "{\"t\":\"leave\"}".to_string(),
        ClientMsg::Play { cards, ply } => format!("{{\"t\":\"play\",\"cards\":{},\"ply\":{ply}}}", cards),
        ClientMsg::Pass { ply } => format!("{{\"t\":\"pass\",\"ply\":{ply}}}"),
        ClientMsg::Act { mv: m, ply } => format!("{{\"t\":\"act\",\"move\":{m},\"ply\":{}}}", ply),
        ClientMsg::Seat { seat, bot: level } => format!("{{\"t\":\"seat\",\"seat\":{seat},\"bot\":{}}}", level.map_or(-1, i32::from)),
        ClientMsg::PracticePoints { points } => format!("{{\"t\":\"practice\",\"points\":{points}}}"),
        ClientMsg::PracticeChips { chips, blind } => format!("{{\"t\":\"practice\",\"chips\":{chips},\"blind\":{blind}}}"),
        ClientMsg::Rules { rules: bits } => format!("{{\"t\":\"rules\",\"rules\":{bits}}}"),
        ClientMsg::Kick { seat } => format!("{{\"t\":\"kick\",\"seat\":{seat}}}"),
        ClientMsg::Auto { on: want } => format!("{{\"t\":\"auto\",\"on\":{want}}}"),
        ClientMsg::FunCfg { on } => format!("{{\"t\":\"funcfg\",\"on\":{}}}", on),
        ClientMsg::ChatCfg { on } => format!("{{\"t\":\"chatcfg\",\"on\":{}}}", on),
        ClientMsg::React { id } => format!("{{\"t\":\"react\",\"id\":{id}}}"),
        ClientMsg::Sticker { id: i } => format!("{{\"t\":\"sticker\",\"id\":{i}}}"),
        ClientMsg::Throw { item: i, to: seat } => format!("{{\"t\":\"throw\",\"item\":{i},\"to\":{seat}}}"),
        ClientMsg::Chat { text } => format!("{{\"t\":\"chat\",\"text\":{}}}", old_json_string(text)),
    }
}

fn shape(msg: &ClientMsg) -> &'static str {
    match msg {
        ClientMsg::Ping => "ping",
        ClientMsg::Start => "start",
        ClientMsg::Setup => "setup",
        ClientMsg::Again => "again",
        ClientMsg::Leave => "leave",
        ClientMsg::Play { .. } => "play",
        ClientMsg::Pass { .. } => "pass",
        ClientMsg::Act { .. } => "act",
        ClientMsg::Seat { .. } => "seat",
        ClientMsg::PracticePoints { .. } => "practice points",
        ClientMsg::PracticeChips { .. } => "practice chips",
        ClientMsg::Rules { .. } => "rules",
        ClientMsg::Kick { .. } => "kick",
        ClientMsg::Auto { .. } => "auto",
        ClientMsg::FunCfg { .. } => "funcfg",
        ClientMsg::ChatCfg { .. } => "chatcfg",
        ClientMsg::React { .. } => "react",
        ClientMsg::Sticker { .. } => "sticker",
        ClientMsg::Throw { .. } => "throw",
        ClientMsg::Chat { .. } => "chat",
    }
}

const SHAPES: usize = 20;

fn texts() -> Vec<String> {
    let mut texts: Vec<String> = (0..0x20u32).map(|c| char::from_u32(c).unwrap().to_string()).collect();
    texts.extend(["\"", "\\", "\u{7f}", "\u{2028}", "chào", "🎉", "", "a\"b\\c\u{1}\n\t chào 🎉\u{1f}\u{7f}\u{2028}"].map(String::from));
    texts
}

#[test]
fn the_writer_writes_what_the_old_builders_wrote() {
    let u8s = [0, 1, 9, 10, 99, 100, u8::MAX];
    let u32s = [0, 1, 9, 10, 99, 100, u32::MAX];
    let u64s = [0, 1, 9, 10, 99, 100, 4_503_599_627_370_495, u64::MAX];
    let i32s = [0, 1, 9, 10, 99, 100, i32::MAX, -1, -2, -3, i32::MIN];
    let bots = [None, Some(0), Some(2), Some(u8::MAX)];
    let texts = texts();

    let mut msgs = vec![ClientMsg::Ping, ClientMsg::Start, ClientMsg::Setup, ClientMsg::Again, ClientMsg::Leave];
    for on in [false, true] {
        msgs.extend([ClientMsg::Auto { on }, ClientMsg::FunCfg { on }, ClientMsg::ChatCfg { on }]);
    }
    for a in u8s {
        msgs.extend([ClientMsg::Kick { seat: a }, ClientMsg::React { id: a }, ClientMsg::Sticker { id: a }]);
        msgs.extend(u8s.map(|b| ClientMsg::Throw { item: a, to: b }));
        msgs.extend(bots.map(|bot| ClientMsg::Seat { seat: a, bot }));
    }
    for a in u32s {
        msgs.extend([ClientMsg::Pass { ply: a }, ClientMsg::PracticePoints { points: a }, ClientMsg::Rules { rules: a }]);
        msgs.extend(u32s.map(|b| ClientMsg::PracticeChips { chips: a, blind: b }));
        msgs.extend(u64s.map(|cards| ClientMsg::Play { cards, ply: a }));
        msgs.extend(i32s.map(|mv| ClientMsg::Act { mv, ply: a }));
    }
    msgs.extend(texts.iter().map(|text| ClientMsg::Chat { text }));

    let shapes: BTreeSet<&str> = msgs.iter().map(shape).collect();
    assert_eq!(shapes.len(), SHAPES, "{shapes:?}");
    for msg in &msgs {
        let mut out = String::from("[");
        msg.write_json(&mut out);
        assert_eq!(out, format!("[{}", old(msg)));
        assert_eq!(msg.to_json(), old(msg));
    }
    for text in &texts {
        assert_eq!(json_string(text), old_json_string(text), "{text:?}");
    }
    println!("oracle grid: {} messages, {} texts", msgs.len(), texts.len());
}

#[test]
fn moves_are_written_as_the_server_reads_them() {
    assert_eq!(ClientMsg::Play { cards: 5, ply: 3 }.to_json(), "{\"t\":\"play\",\"cards\":5,\"ply\":3}");
    assert_eq!(ClientMsg::Pass { ply: 4 }.to_json(), "{\"t\":\"pass\",\"ply\":4}");
    assert_eq!(ClientMsg::React { id: 7 }.to_json(), "{\"t\":\"react\",\"id\":7}");
}

#[test]
fn json_strings_are_escaped() {
    assert_eq!(json_string("a\"b\\c\u{1}"), r#""a\"b\\c\u0001""#);
}

enum Value {
    Int(i128),
    Bool(bool),
    Str(String),
}

fn string(s: &mut &str) -> Option<String> {
    let body = s.strip_prefix('"')?;
    let mut out = String::new();
    let mut chars = body.char_indices();
    loop {
        match chars.next()? {
            (i, '"') => {
                *s = &body[i + 1..];
                return Some(out);
            }
            (_, '\\') => match chars.next()?.1 {
                c @ ('"' | '\\') => out.push(c),
                _ => return None,
            },
            (_, c) if (c as u32) < 0x20 => return None,
            (_, c) => out.push(c),
        }
    }
}

fn value(s: &mut &str) -> Option<Value> {
    if s.starts_with('"') {
        return string(s).map(Value::Str);
    }
    for (word, b) in [("true", true), ("false", false)] {
        if let Some(rest) = s.strip_prefix(word) {
            *s = rest;
            return Some(Value::Bool(b));
        }
    }
    let (num, rest) = s.split_at(s.find(',').unwrap_or(s.len()));
    let digits = num.strip_prefix('-').unwrap_or(num);
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) || (digits.len() > 1 && digits.starts_with('0')) {
        return None;
    }
    *s = rest;
    num.parse().ok().map(Value::Int)
}

fn fields(text: &str) -> Option<Vec<(String, Value)>> {
    let mut s = text.strip_prefix('{')?.strip_suffix('}')?;
    let mut out = Vec::new();
    loop {
        let key = string(&mut s)?;
        s = s.strip_prefix(':')?;
        out.push((key, value(&mut s)?));
        if s.is_empty() {
            return Some(out);
        }
        s = s.strip_prefix(',')?;
    }
}

fn message(fields: &[(String, Value)]) -> Option<ClientMsg<'_>> {
    let int = |i: usize| match fields.get(i) {
        Some((_, Value::Int(n))) => Some(*n),
        _ => None,
    };
    let num = |i: usize| int(i).and_then(|n| u32::try_from(n).ok());
    let small = |i: usize| int(i).and_then(|n| u8::try_from(n).ok());
    let flag = |i: usize| match fields.get(i) {
        Some((_, Value::Bool(b))) => Some(*b),
        _ => None,
    };
    let keys: Vec<&str> = fields.iter().map(|(k, _)| k.as_str()).collect();
    let Some((_, Value::Str(t))) = fields.first() else { return None };
    Some(match (t.as_str(), &keys[..]) {
        ("ping", ["t"]) => ClientMsg::Ping,
        ("start", ["t"]) => ClientMsg::Start,
        ("setup", ["t"]) => ClientMsg::Setup,
        ("again", ["t"]) => ClientMsg::Again,
        ("leave", ["t"]) => ClientMsg::Leave,
        ("play", ["t", "cards", "ply"]) => ClientMsg::Play { cards: int(1).and_then(|n| u64::try_from(n).ok())?, ply: num(2)? },
        ("pass", ["t", "ply"]) => ClientMsg::Pass { ply: num(1)? },
        ("act", ["t", "move", "ply"]) => ClientMsg::Act { mv: int(1).and_then(|n| i32::try_from(n).ok())?, ply: num(2)? },
        ("seat", ["t", "seat", "bot"]) => ClientMsg::Seat { seat: small(1)?, bot: if int(2)? == -1 { None } else { Some(small(2)?) } },
        ("practice", ["t", "points"]) => ClientMsg::PracticePoints { points: num(1)? },
        ("practice", ["t", "chips", "blind"]) => ClientMsg::PracticeChips { chips: num(1)?, blind: num(2)? },
        ("rules", ["t", "rules"]) => ClientMsg::Rules { rules: num(1)? },
        ("kick", ["t", "seat"]) => ClientMsg::Kick { seat: small(1)? },
        ("auto", ["t", "on"]) => ClientMsg::Auto { on: flag(1)? },
        ("funcfg", ["t", "on"]) => ClientMsg::FunCfg { on: flag(1)? },
        ("chatcfg", ["t", "on"]) => ClientMsg::ChatCfg { on: flag(1)? },
        ("react", ["t", "id"]) => ClientMsg::React { id: small(1)? },
        ("sticker", ["t", "id"]) => ClientMsg::Sticker { id: small(1)? },
        ("throw", ["t", "item", "to"]) => ClientMsg::Throw { item: small(1)?, to: small(2)? },
        ("chat", ["t", "text"]) => match &fields[1].1 {
            Value::Str(text) => ClientMsg::Chat { text },
            _ => return None,
        },
        _ => return None,
    })
}

const MALFORMED: [&str; 3] = ["{\"t\":\"dance\"}", "{\"t\":\"chat\",\"text\":42}", "{\"t\":\"play\",\"cards\":\"all\",\"ply\":2}"];

#[test]
fn every_frame_the_goldens_send_up_is_written_back_byte_for_byte() {
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../../server/test/fixtures/wire");
    let mut files: Vec<_> = std::fs::read_dir(dir).expect(dir).map(|e| e.unwrap().path()).filter(|p| p.extension().is_some_and(|x| x == "jsonl")).collect();
    files.sort();
    assert!(!files.is_empty(), "no wire goldens in {dir}");
    let (mut up, mut frames, mut back, mut skipped) = (0, 0, 0, 0);
    let mut shapes = BTreeSet::new();
    for file in &files {
        let name = file.file_name().unwrap().to_string_lossy();
        for (n, line) in std::fs::read_to_string(file).unwrap().lines().enumerate() {
            if !line.starts_with("{\"dir\":\"up\",") {
                continue;
            }
            up += 1;
            let Some(at) = line.find("\"frame\":") else { continue };
            frames += 1;
            let frame = line[at + "\"frame\":".len()..].strip_suffix('}').unwrap_or_else(|| panic!("{name}:{}: no closing brace", n + 1));
            let parsed = fields(frame);
            match parsed.as_deref().and_then(message) {
                Some(msg) => {
                    assert_eq!(msg.to_json(), frame, "{name}:{}", n + 1);
                    shapes.insert(shape(&msg));
                    back += 1;
                }
                None => {
                    assert!(MALFORMED.contains(&frame), "{name}:{}: not a client message: {frame}", n + 1);
                    skipped += 1;
                }
            }
        }
    }
    println!("wire goldens: {up} up lines, {frames} frames, {back} written back, {skipped} skipped");
    assert_eq!(shapes.len(), SHAPES, "{shapes:?}");
}
