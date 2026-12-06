use proto::*;

const POINTS_FOR_TS: &str = r#"
/** Points for a run: `points_for` in crates/proto, which test/proto.test.ts holds this to. */
export function pointsFor(score: number, won: boolean, newBest: boolean): number {
  if (score <= 0) {
    return 0;
  }
  const fromScore = Math.min(MAX_FROM_SCORE, Math.max(1, Math.floor(Math.sqrt(score) / 2)));
  return fromScore + (won ? WIN_BONUS : 0) + (newBest ? BEST_BONUS : 0);
}
"#;

const TIME_TS: &str = r#"
/** Day number since 1970 on the Vietnam clock: `day_of` in crates/proto, which test/proto.test.ts holds this to. */
export function dayOf(nowMs: number): number {
  return Math.floor((nowMs + VN_OFFSET_MS) / DAY_MS);
}

/** Monday-based week number on the Vietnam clock: `week_of` in crates/proto, which test/proto.test.ts holds this to. */
export function weekOf(nowMs: number): number {
  return Math.floor((dayOf(nowMs) + 3) / 7);
}

/** When week `week` starts (Monday 00:00 in Vietnam), in ms since 1970 UTC: `week_start` in crates/proto, which test/proto.test.ts holds this to. */
export function weekStart(week: number): number {
  return (week * 7 - 3) * DAY_MS - VN_OFFSET_MS;
}
"#;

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
        texts(GAME_IDS),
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
        number(CLOSE_NO_TABLE),
        number(CLOSE_REPLACED),
        number(CLOSE_TABLE_CLOSED),
        number(CLOSE_SIGNED_OUT),
        number(CLOSE_REMOVED),
        number(CLOSE_DAILY_HANDS),
        number(CLOSE_TABLES_FULL),
        number(CLOSE_TOO_MANY),
        number(CLOSE_TOO_LARGE),
        number(VN_OFFSET_MS),
        number(DAY_MS),
    ]
    .into()
}

fn ts() -> String {
    let lines: String = constants().iter().map(|(name, value)| format!("export const {name} = {value};\n")).collect();
    lines + POINTS_FOR_TS + TIME_TS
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
    for (path, fresh) in [("server/src/gen/proto.ts", ts()), ("web/arcade_proto.js", js()), ("server/test/fixtures/points.json", grid()), ("server/test/fixtures/time.json", time_grid())] {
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
