use proto::*;

fn number(n: &impl ToString) -> String {
    n.to_string()
}

fn text(s: &&str) -> String {
    assert!(!s.chars().any(|c| c == '"' || c == '\\' || c.is_control()), "{s:?} would need escaping");
    format!("\"{s}\"")
}

fn list(items: Vec<String>) -> String {
    format!("[{}]", items.join(", "))
}

fn numbers(items: &[u32]) -> String {
    list(items.iter().map(number).collect())
}

fn texts(items: &[&str]) -> String {
    list(items.iter().map(text).collect())
}

macro_rules! constants {
    ($($render:ident($name:ident)),* $(,)?) => {
        [$((stringify!($name), $render(&$name))),*]
    };
}

fn constants() -> Vec<(&'static str, String)> {
    constants![
        number(MAX_FROM_SCORE),
        number(WIN_BONUS),
        number(BEST_BONUS),
        number(DAILY_POINTS),
        texts(GAME_IDS),
        number(QUAYS_SEATS),
        number(BOARD_RANK_CAP),
        number(NICKNAME_MAX),
        text(NAME_LETTERS),
        text(CHAT_MARKS),
        text(CHAT_EMOJI),
        number(CHAT_MAX_CHARS),
        number(REACTIONS),
        number(STICKERS),
        number(THROWABLES),
        numbers(PRACTICE_POINTS),
        number(PRACTICE_DEFAULT_POINTS),
        numbers(PRACTICE_CHIPS),
        numbers(PRACTICE_BLINDS),
        number(POKER_FOLD),
        number(POKER_CHECK),
        number(POKER_CALL),
        number(POKER_MAX_CHIPS),
        text(ROOM_CODE_ALPHABET),
        number(ROOM_CODE_LENGTH),
        text(RUN_FINISH_PATH),
        text(TABLE_JOIN_PATH),
        text(TABLE_RESUME_PATH),
        text(ARENA_ROOMS_PATH),
        text(ARENA_JOIN_PATH),
        text(ARENA_SOCKET_END),
        number(CLOSE_NO_TABLE),
        number(CLOSE_REPLACED),
        number(CLOSE_TABLE_CLOSED),
        number(CLOSE_SIGNED_OUT),
        number(CLOSE_REMOVED),
        number(CLOSE_DAILY_HANDS),
        number(CLOSE_TABLES_FULL),
        number(CLOSE_GUEST_SHARE),
        number(CLOSE_TOO_MANY),
        number(CLOSE_TOO_LARGE),
        number(VN_OFFSET_MS),
        number(DAY_MS),
    ]
    .into()
}

fn server_constants() -> Vec<(&'static str, String)> {
    constants![
        number(ARENA_SEATS),
        number(ARENA_TICK_MS),
        number(ARENA_ROUND_TICKS),
        number(ARENA_SEND_WINDOW),
        number(ARENA_HASH_EVERY),
        number(ARENA_SEAT_MESSAGES),
        number(ARENA_ROUND_OTHER_REQUESTS),
        number(ARENA_ROUND_REQUESTS),
        number(ARENA_ROUND_AWAKE_MS),
        number(ARENA_INPUT_CODES),
        number(ARENA_BOT_TAKES),
        number(ARENA_PERSON_TAKES),
        number(ARENA_TICK_CODES),
        number(ARENA_LOG_MAX),
    ]
    .into()
}

fn ts() -> String {
    constants().iter().chain(&server_constants()).map(|(name, value)| format!("export const {name} = {value};\n")).collect()
}

const HASH: &str = r#""h":"0123456789abcdef""#;

fn arena_wire() -> String {
    let input = |codes, hash| {
        let mut json = String::new();
        ArenaInput { codes, hash }.write_json(&mut json);
        json
    };
    let tick = |tick, codes, random| {
        let mut json = String::new();
        ArenaTick { tick, codes, random }.write_json(&mut json);
        json
    };
    let sent = [
        input(Some([0, 4, 4, 29]), None),
        input(Some([1, 21, 21, 46]), Some((100, 0x0123_4567_89ab_cdef))),
        input(None, Some((ARENA_ROUND_TICKS, u64::MAX))),
        tick(0, [0, 0, 0, 0], 0),
        tick(17, [0, 4, ARENA_BOT_TAKES + 1, 0], 7),
        tick(ARENA_ROUND_TICKS - 1, [46, ARENA_PERSON_TAKES, 3, 0], u32::MAX),
    ];
    let refused = [
        r#"{"t":"in","i":""}"#.to_string(),
        r#"{"t":"in","k":100,HASH}"#.replace("HASH", HASH),
        r#"{"t":"in","i":"0004"}"#.into(),
        r#"{"t":"in","i":"000404240"}"#.into(),
        r#"{"t":"in","i":"00040450"}"#.into(),
        r#"{"t":"in","i":"00000024"}"#.into(),
        r#"{"t":"in","i":"05000000"}"#.into(),
        r#"{"t":"in","i":"0004042a"}"#.into(),
        r#"{"t":"in","i":"00040424","k":100}"#.into(),
        r#"{"t":"in","i":"00040424",HASH}"#.replace("HASH", HASH),
        r#"{"t":"in","i":"","k":"+100",HASH}"#.replace("HASH", HASH),
        r#"{"t":"in","i":"","k":"0100",HASH}"#.replace("HASH", HASH),
        r#"{"t":"in","i":"","k":100.5,HASH}"#.replace("HASH", HASH),
        r#"{"t":"in","i":"","k":0,HASH}"#.replace("HASH", HASH),
        r#"{"t":"in","i":"","k":2401,HASH}"#.replace("HASH", HASH),
        r#"{"t":"in","i":"","k":100,"h":"0123456789ABCDEF"}"#.into(),
        r#"{"t":"in","i":"","k":100,"h":"123456789abcdef"}"#.into(),
        r#"{"t":"tick","n":2400,"i":"00000000","r":0}"#.into(),
        r#"{"t":"tick","n":-1,"i":"00000000","r":0}"#.into(),
        r#"{"t":"tick","n":0,"i":"00000053","r":0}"#.into(),
        r#"{"t":"tick","n":0,"i":"24000000","r":0}"#.into(),
        r#"{"t":"tick","n":0,"i":"000000","r":0}"#.into(),
        r#"{"t":"tick","n":0,"i":"00000000","r":4294967296}"#.into(),
        r#"{"t":"tick","n":0,"i":"00000000"}"#.into(),
    ];
    let mistyped = [r#"{"t":"in","i":"","k":"100",HASH}"#.replace("HASH", HASH), r#"{"t":"tick","n":"17","i":"00000000","r":0}"#.into()];
    format!("{{\"sent\":[\n{}\n],\"refused\":[\n{}\n],\"mistyped\":[\n{}\n]}}\n", sent.join(",\n"), refused.join(",\n"), mistyped.join(",\n"))
}

fn js() -> String {
    let lines: String = constants().iter().map(|(name, value)| format!("  {name}: {value},\n")).collect();
    format!("\"use strict\";\nvar ARCADE_PROTO = Object.freeze({{\n{lines}}});\n")
}

fn spread() -> impl Iterator<Item = u32> {
    let mut spread = 1u32;
    std::iter::repeat_with(move || {
        spread = spread.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        spread
    })
    .take(200)
}

fn grid() -> String {
    let mut scores: Vec<u32> = (0..=64).collect();
    for half_root in 1..=64u32 {
        let edge = 4 * half_root * half_root;
        scores.extend([edge - 1, edge, edge + 1]);
    }
    for bit in 0..32 {
        let power = 1u32 << bit;
        scores.extend([power - 1, power, power + 1]);
    }
    for s in spread() {
        scores.extend([s, s % 20_000]);
    }
    scores.push(u32::MAX);
    scores.sort_unstable();
    scores.dedup();
    let rows: Vec<String> = scores
        .iter()
        .map(|&s| numbers(&[s, points_for(s, false, false), points_for(s, true, false), points_for(s, false, true), points_for(s, true, true)]))
        .collect();
    format!("[\n{}\n]\n", rows.join(",\n"))
}

fn time_grid() -> String {
    let mut times: Vec<i64> = vec![-1, 0, 1];
    for day in (-7..=7).chain(20_787..20_787 + 28) {
        let midnight = day * DAY_MS - VN_OFFSET_MS;
        times.extend([midnight - 1, midnight, midnight + 1]);
    }
    times.extend(spread().map(|s| i64::from(s) << 10));
    let edge = (1i64 << 43) - 1;
    times.extend([-edge, edge]);
    times.sort_unstable();
    times.dedup();
    let rows: Vec<String> = times
        .iter()
        .map(|&ms| list(vec![number(&ms), number(&day_of(ms)), number(&week_of(ms)), number(&week_start(week_of(ms)))]))
        .collect();
    format!("[\n{}\n]\n", rows.join(",\n"))
}

fn main() {
    let check = std::env::args().any(|a| a == "--check");
    let mut stale = false;
    for (path, fresh) in [("server/src/gen/proto.ts", ts()), ("web/arcade_proto.js", js()), ("server/test/fixtures/points.json", grid()), ("server/test/fixtures/time.json", time_grid()), ("server/test/fixtures/arena-wire.json", arena_wire())] {
        let file = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..").join(path);
        if !check {
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(&file, fresh).unwrap();
            println!("wrote {path}");
        } else if std::fs::read_to_string(&file).ok().as_deref() != Some(fresh.as_str()) {
            eprintln!("  x {path} is not what crates/proto generates: run scripts/gen-proto.sh and commit the result");
            stale = true;
        }
    }
    if stale {
        std::process::exit(1);
    }
    if check {
        println!("proto: the files generated from crates/proto are up to date");
    }
}
