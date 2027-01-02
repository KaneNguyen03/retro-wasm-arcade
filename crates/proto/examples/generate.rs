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
        number(ARENA_WIRE_VERSION),
        number(ARENA_MAPS),
        number(ARENA_RANDOM_MAP),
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
        texts(BOARD_MODES),
    ]
    .into()
}

fn server_constants() -> Vec<(&'static str, String)> {
    constants![
        number(ARENA_SEATS),
        number(ARENA_ANIMALS),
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
        number(DUEL_LATE),
        number(DUEL_LEFT),
        number(DUEL_LONG),
    ]
    .into()
}

fn ts() -> String {
    constants().iter().chain(&server_constants()).map(|(name, value)| format!("export const {name} = {value};\n")).collect()
}

const HASH: &str = r#""h":"0123456789abcdef""#;
const ROOM: &str = r#"{"t":"room","code":"ab","host":true,"you":0,"seats":[{"seat":0,"name":"Lan","animal":0}],"playing":false,"map":0}"#;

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
    let written = |write: &dyn Fn(&mut String)| {
        let mut json = String::new();
        write(&mut json);
        json
    };
    let said = |msg: ArenaRoomMsg| written(&|out| msg.write_json(out));
    let sent = [
        input(Some([0, 4, 4, 29]), None),
        input(Some([1, 21, 21, 46]), Some((100, 0x0123_4567_89ab_cdef))),
        input(None, Some((ARENA_ROUND_TICKS, u64::MAX))),
        tick(0, [0, 0, 0, 0], 0),
        tick(17, [0, 4, ARENA_BOT_TAKES + 1, 0], 7),
        tick(ARENA_ROUND_TICKS - 1, [46, ARENA_PERSON_TAKES, 3, 0], u32::MAX),
        written(&|out| ArenaStart { bots: 0 }.write_json(out)),
        written(&|out| ArenaStart { bots: 3 }.write_json(out)),
        written(&|out| ArenaPick { map: 0 }.write_json(out)),
        written(&|out| ArenaPick { map: ARENA_RANDOM_MAP }.write_json(out)),
        written(&|out| ArenaAnimal { id: 0 }.write_json(out)),
        written(&|out| ArenaAnimal { id: ARENA_ANIMALS - 1 }.write_json(out)),
        said(ArenaRoomMsg::Room { code: "ab-12_Z9".into(), host: true, you: 1, seats: vec![(0, "Lan".into(), 0), (1, "Tiến Lên".into(), 3)], playing: false, map: 0 }),
        said(ArenaRoomMsg::Room { code: "x".repeat(40), host: false, you: 3, seats: vec![(0, String::new(), 2), (2, "Ana 🎮".into(), 2), (3, "a".repeat(22) + "🎮", 1)], playing: true, map: ARENA_RANDOM_MAP }),
        said(ArenaRoomMsg::Step { tick: 1 }),
        said(ArenaRoomMsg::Step { tick: ARENA_ROUND_TICKS }),
        said(ArenaRoomMsg::Refused { reason: "busy".into() }),
        said(ArenaRoomMsg::Refused { reason: "daily_hands".into() }),
        said(ArenaRoomMsg::Refused { reason: "a".repeat(32) }),
        said(ArenaRoomMsg::Room { code: "Z".into(), host: true, you: 2, seats: vec![(2, "Mai".into(), ARENA_ANIMALS - 1)], playing: false, map: 5 }),
        said(ArenaRoomMsg::Room { code: "AB12CD34".into(), host: false, you: 2, seats: (0..4).map(|s| (s, format!("P{s}"), 3 - s)).collect(), playing: false, map: 1 }),
        said(ArenaRoomMsg::Count { ms: 3000, players: 2, index: 0, map: 0, animals: vec![0, 0] }),
        said(ArenaRoomMsg::Count { ms: 3000, players: 3, index: 1, map: 5, animals: vec![0, 3, 1] }),
        said(ArenaRoomMsg::Count { ms: u32::MAX, players: 4, index: 3, map: ARENA_MAPS - 1, animals: vec![3, 2, 1, 0] }),
        said(ArenaRoomMsg::Over { ticks: 1 }),
        said(ArenaRoomMsg::Over { ticks: ARENA_ROUND_TICKS }),
        said(ArenaRoomMsg::Void),
        said(ArenaRoomMsg::End { ranks: vec![1, 1] }),
        said(ArenaRoomMsg::End { ranks: vec![3, 1, 2, 4] }),
        said(ArenaRoomMsg::End { ranks: vec![1, 1, 3] }),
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
        r#"{"t":"start"}"#.into(),
        r#"{"t":"start","bots":4}"#.into(),
        r#"{"t":"start","bots":-1}"#.into(),
        r#"{"t":"start","bots":1.5}"#.into(),
        r#"{"t":"start","bots":1,"x":1}"#.into(),
        r#"{"t":"start","bots":1,"map":0}"#.into(),
        r#"{"t":"pick"}"#.into(),
        r#"{"t":"pick","map":7}"#.into(),
        r#"{"t":"pick","map":-1}"#.into(),
        r#"{"t":"pick","map":1.5}"#.into(),
        r#"{"t":"pick","map":1,"x":1}"#.into(),
        r#"{"t":"animal"}"#.into(),
        r#"{"t":"animal","id":4}"#.into(),
        r#"{"t":"animal","id":-1}"#.into(),
        r#"{"t":"animal","id":1.5}"#.into(),
        r#"{"t":"animal","id":1,"x":1}"#.into(),
        r#"{"t":"animal","id":1,"speed":21}"#.into(),
        r#"{"t":"animal","id":1,"stock":5,"range":6}"#.into(),
        ROOM.replace(r#","map":0"#, ""),
        ROOM.replace(r#""map":0"#, r#""map":7"#),
        ROOM.replace(r#","playing":false"#, ""),
        ROOM.replace(r#""playing":false"#, r#""playing":false,"x":1"#),
        ROOM.replace(r#","name":"Lan""#, ""),
        ROOM.replace(r#""name":"Lan""#, r#""name":"Lan","x":1"#),
        ROOM.replace(r#","animal":0"#, ""),
        ROOM.replace(r#""animal":0"#, r#""animal":4"#),
        ROOM.replace(r#""animal":0"#, r#""animal":-1"#),
        ROOM.replace(r#""animal":0"#, r#""animal":0.5"#),
        ROOM.replace(r#""animal":0"#, r#""animal":0,"speed":21"#),
        ROOM.replace(r#"{"seat":0,"name":"Lan","animal":0}"#, ""),
        ROOM.replace(r#"{"seat":0,"name":"Lan","animal":0}"#, r#"{"seat":1,"name":"Lan","animal":0},{"seat":0,"name":"Mai","animal":0}"#),
        ROOM.replace(r#"{"seat":0,"name":"Lan","animal":0}"#, r#"{"seat":0,"name":"Lan","animal":0},{"seat":0,"name":"Mai","animal":0}"#),
        ROOM.replace(r#""seat":0"#, r#""seat":4"#),
        ROOM.replace(r#""you":0"#, r#""you":4"#),
        ROOM.replace(r#""host":true"#, r#""host":"yes""#),
        ROOM.replace(r#""playing":false"#, r#""playing":1"#),
        ROOM.replace(r#""ab""#, r#""a b""#),
        ROOM.replace(r#""ab""#, r#""""#),
        ROOM.replace(r#""ab""#, &format!("\"{}\"", "x".repeat(41))),
        ROOM.replace("Lan", &("a".repeat(23) + "🎮")),
        r#"{"t":"step"}"#.into(),
        r#"{"t":"step","k":0}"#.into(),
        r#"{"t":"step","k":2401}"#.into(),
        r#"{"t":"step","k":1,HASH}"#.replace("HASH", HASH),
        r#"{"t":"refused"}"#.into(),
        r#"{"t":"refused","reason":""}"#.into(),
        r#"{"t":"refused","reason":"Busy"}"#.into(),
        format!(r#"{{"t":"refused","reason":"{}"}}"#, "a".repeat(33)),
        r#"{"t":"refused","reason":"daily_2"}"#.into(),
        r#"{"t":"count","ms":3000,"players":2,"map":0,"animals":[0,0]}"#.into(),
        r#"{"t":"count","ms":3000,"index":0,"map":0,"animals":[0,0]}"#.into(),
        r#"{"t":"count","ms":3000,"players":1,"index":0,"map":0,"animals":[0]}"#.into(),
        r#"{"t":"count","ms":3000,"players":5,"index":0,"map":0,"animals":[0,0,0,0,0]}"#.into(),
        r#"{"t":"count","ms":-1,"players":2,"index":0,"map":0,"animals":[0,0]}"#.into(),
        r#"{"t":"count","ms":4294967296,"players":2,"index":0,"map":0,"animals":[0,0]}"#.into(),
        r#"{"t":"count","ms":3000,"players":2,"index":2,"map":0,"animals":[0,0]}"#.into(),
        r#"{"t":"count","ms":3000,"players":2,"index":0,"map":0,"animals":[0,0],"x":1}"#.into(),
        r#"{"t":"count","ms":3000,"players":2,"index":0,"animals":[0,0]}"#.into(),
        r#"{"t":"count","ms":3000,"players":2,"index":0,"map":6,"animals":[0,0]}"#.into(),
        r#"{"t":"count","ms":3000,"players":2,"index":0,"map":0}"#.into(),
        r#"{"t":"count","ms":3000,"players":2,"index":0,"map":0,"animals":[]}"#.into(),
        r#"{"t":"count","ms":3000,"players":2,"index":0,"map":0,"animals":[0]}"#.into(),
        r#"{"t":"count","ms":3000,"players":2,"index":0,"map":0,"animals":[0,0,0]}"#.into(),
        r#"{"t":"count","ms":3000,"players":2,"index":0,"map":0,"animals":[0,4]}"#.into(),
        r#"{"t":"count","ms":3000,"players":2,"index":0,"map":0,"animals":[-1,0]}"#.into(),
        r#"{"t":"count","ms":3000,"players":2,"index":0,"map":0,"animals":[0,1.5]}"#.into(),
        r#"{"t":"count","ms":3000,"players":2,"index":0,"map":0,"animals":[0,0],"speeds":[21,21]}"#.into(),
        r#"{"t":"over"}"#.into(),
        r#"{"t":"over","n":0}"#.into(),
        r#"{"t":"over","n":2401}"#.into(),
        r#"{"t":"void","n":1}"#.into(),
        r#"{"t":"end"}"#.into(),
        r#"{"t":"end","ranks":[]}"#.into(),
        r#"{"t":"end","ranks":[1]}"#.into(),
        r#"{"t":"end","ranks":[1,2,3,4,1]}"#.into(),
        r#"{"t":"end","ranks":[0,1]}"#.into(),
        r#"{"t":"end","ranks":[1,3]}"#.into(),
        r#"{"t":"end","ranks":[1,2],"n":7}"#.into(),
        r#"{"t":"hello"}"#.into(),
    ];
    let mistyped = [
        r#"{"t":"in","i":"","k":"100",HASH}"#.replace("HASH", HASH),
        r#"{"t":"tick","n":"17","i":"00000000","r":0}"#.into(),
        r#"{"t":"start","bots":"1"}"#.into(),
        r#"{"t":"pick","map":"1"}"#.into(),
        r#"{"t":"animal","id":"1"}"#.into(),
        ROOM.replace(r#""host":true"#, r#""host":"true""#),
        r#"{"t":"step","k":"100"}"#.into(),
        r#"{"t":"void","x":null}"#.into(),
    ];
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
