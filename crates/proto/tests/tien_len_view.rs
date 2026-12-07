mod wire;

use proto::{Fields, HandView, LastMove, Phase, ResultView, SeatKind, SeatView, TableView, TallyLine, TienLenView, NAME_LETTERS, NICKNAME_MAX, TIEN_LEN_RULES, TIEN_LEN_SEATS as SEATS};
use std::collections::{BTreeMap, BTreeSet};

fn clean_nickname(raw: &str) -> String {
    let mut out = String::new();
    let mut count = 0;
    for c in raw.chars() {
        let c = if c.is_whitespace() { ' ' } else { c };
        let ok = c.is_ascii_alphanumeric() || " ._-".contains(c) || NAME_LETTERS.contains(c);
        if !ok || (c == ' ' && (out.is_empty() || out.ends_with(' '))) {
            continue;
        }
        out.push(c);
        count += 1;
        if count >= NICKNAME_MAX {
            break;
        }
    }
    out.trim_end().to_owned()
}

fn seat_of(v: Option<i64>) -> Option<u8> {
    v.filter(|s| (0..SEATS as i64).contains(s)).map(|s| s as u8)
}

fn room_index(s: &str) -> usize {
    match s {
        "standard" => 1,
        "masters" => 2,
        _ => 0,
    }
}

fn old_parse(text: &str) -> Option<TienLenView> {
    let f = Fields::parse(text);
    if f.str("t") != Some("state") {
        return None;
    }
    let seats: [SeatView; SEATS] = std::array::from_fn(|i| {
        let k = |s: &str| format!("seats.{i}.{s}");
        SeatView {
            kind: match f.str(&k("kind")) {
                Some("human") => SeatKind::Human,
                Some("bot") => SeatKind::Bot,
                _ => SeatKind::Empty,
            },
            name: clean_nickname(f.str(&k("name")).unwrap_or("")),
            connected: f.flag(&k("connected")),
            away: f.flag(&k("away")),
            cards: f.int(&k("cards")).unwrap_or(0).clamp(0, 13) as usize,
            staked: f.flag(&k("staked")),
            host: f.flag(&k("host")),
            next: f.str(&k("next")).map(clean_nickname),
            ready: f.flag(&k("ready")),
            level: f.int(&k("level")).unwrap_or(0).clamp(0, 2) as u8,
        }
    });
    let hand = f.int("hand.n").map(|n| HandView {
        n: n.max(0) as u32,
        ply: f.int("hand.ply").unwrap_or(0).max(0) as u32,
        turn: seat_of(f.int("hand.turn")).unwrap_or(0),
        turn_left: (f.num("hand.turnLeft").unwrap_or(0.0) / 1000.0) as f32,
        turn_total: (f.num("hand.turnTotal").unwrap_or(0.0) / 1000.0) as f32,
        trick: seat_of(f.int("hand.trick.by")).map(|by| (f.mask("hand.trick.cards"), by)),
        passed: std::array::from_fn(|i| f.flag(&format!("hand.passed.{i}"))),
        finish: (0..SEATS).filter_map(|i| seat_of(f.int(&format!("hand.finish.{i}")))).collect(),
        must_include: f.int("hand.mustInclude").filter(|c| (0..52).contains(c)).map(|c| c as u8),
        played: f.mask("hand.played"),
        mine: f.mask("hand.mine"),
        auto: f.flag("hand.auto"),
        seated: f.int("hand.seated").unwrap_or(0).clamp(0, 15) as u8,
        cong: std::array::from_fn(|i| f.flag(&format!("hand.cong.{i}"))),
        stuck: std::array::from_fn(|i| f.flag(&format!("hand.stuck.{i}"))),
    });
    let last = seat_of(f.int("last.seat")).map(|seat| {
        let mv = f.num("last.move").unwrap_or(-1.0);
        LastMove {
            seat,
            cards: (mv >= 0.0).then(|| f.mask("last.move")),
            chop: f.flag("last.chop"),
            round_won_by: seat_of(f.int("last.round")),
            finished: f.int("last.finished").unwrap_or(0).clamp(0, 4) as u8,
            bot: f.flag("last.bot"),
            auto: f.flag("last.auto"),
        }
    });
    let result = f.str("result.units.0").map(|_| ResultView {
        units: std::array::from_fn(|i| f.int(&format!("result.units.{i}")).unwrap_or(0) as i32),
        coins: std::array::from_fn(|i| f.int(&format!("result.coins.{i}")).map(|c| c as i32)),
        finish: (0..SEATS).filter_map(|i| seat_of(f.int(&format!("result.finish.{i}")))).collect(),
        instant: seat_of(f.int("result.instant.seat")),
        aborted: f.str("result.aborted").is_some(),
        hands: std::array::from_fn(|i| f.mask(&format!("result.hands.{i}"))),
        out_with: std::array::from_fn(|i| f.mask(&format!("result.outWith.{i}"))),
        n: f.int("result.n").unwrap_or(0).clamp(0, u32::MAX as i64) as u32,
        plies: f.int("result.plies").unwrap_or(0).clamp(0, 10_000) as u32,
        places: std::array::from_fn(|i| f.int(&format!("result.breakdown.places.{i}")).unwrap_or(0).clamp(-9999, 9999) as i32),
        chops: std::array::from_fn(|i| f.int(&format!("result.breakdown.chops.{i}")).unwrap_or(0).clamp(-9999, 9999) as i32),
        leftovers: std::array::from_fn(|i| f.int(&format!("result.breakdown.leftovers.{i}")).unwrap_or(0).clamp(-9999, 9999) as i32),
        cong: std::array::from_fn(|i| f.flag(&format!("result.breakdown.cong.{i}"))),
        stuck: std::array::from_fn(|i| f.flag(&format!("result.breakdown.stuck.{i}"))),
        doubled: f.flag("result.breakdown.doubled"),
    });
    let tally = (0..8)
        .map_while(|i| {
            let name = f.str(&format!("tally.{i}.name"))?;
            Some(TallyLine {
                name: clean_nickname(name),
                units: f.int(&format!("tally.{i}.units")).unwrap_or(0).clamp(-99_999, 99_999) as i32,
                seat: seat_of(f.int(&format!("tally.{i}.seat"))),
            })
        })
        .collect();
    Some(TienLenView {
        table: TableView {
            id: f.str("table").unwrap_or("").to_string(),
            private: f.str("kind") == Some("private"),
            room: room_index(f.str("room").unwrap_or("")),
            code: f.str("code").map(str::to_string),
            phase: match f.str("phase") {
                Some("playing") => Phase::Playing,
                Some("results") => Phase::Results,
                Some("closed") => Phase::Closed,
                _ => Phase::Waiting,
            },
            you: seat_of(f.int("you")),
            waiting: seat_of(f.int("waiting")),
            host: f.flag("host"),
            starts_in: f.num("startsIn").map(|ms| (ms / 1000.0) as f32),
            seats: seats.to_vec(),
            stakes_on: f.flag("stake.on"),
            unit: f.int("stake.unit").unwrap_or(0).max(0) as u32,
            stake: f.int("stake.mine").unwrap_or(0).max(0) as u32,
            no_stake: f.str("stake.reason").map(str::to_string),
        },
        auto_finish: f.flag("autoFinish"),
        points: f.int("practice.points").unwrap_or(0).clamp(0, 1000) as u32,
        rules: f.int("rules").filter(|r| (0..96).contains(r)).unwrap_or(TIEN_LEN_RULES as i64) as u32,
        hand_rules: f.int("handRules").filter(|r| (0..96).contains(r)).or(f.int("rules").filter(|r| (0..96).contains(r))).unwrap_or(TIEN_LEN_RULES as i64) as u32,
        tally,
        hand,
        last,
        result,
    })
}

fn same_as_old(text: &str, at: &str) -> bool {
    let (new, old) = (TienLenView::from_fields(&Fields::parse(text)), old_parse(text));
    assert_eq!(new, old, "{at}: {text}");
    assert_eq!(format!("{new:?}"), format!("{old:?}"), "{at}: {text}");
    new.is_some()
}

fn tien_len_states() -> Vec<(String, String)> {
    let texts = wire::goldens(&["down"]).into_iter().map(|g| (g.at, wire::flatten(&g.frame)));
    texts.filter(|(_, t)| Fields::parse(t).str("t") == Some("state") && Fields::parse(t).str("game").is_none()).collect()
}

const STATE: &str = "t=state\ntable=r-ABCDEFGH\nkind=private\nroom=standard\ncode=ABCDEFGH\nphase=playing\nyou=2\nwaiting=-1\nhost=true\n\
seats.0.kind=bot\nseats.0.name=ECHO\nseats.0.connected=true\nseats.0.away=false\nseats.0.cards=12\n\
seats.1.kind=human\nseats.1.name=Lan\nseats.1.connected=false\nseats.1.away=true\nseats.1.cards=13\n\
seats.2.kind=human\nseats.2.name=Minh\nseats.2.connected=true\nseats.2.cards=13\nseats.2.host=true\n\
seats.3.kind=bot\nseats.3.name=VOLT\nseats.3.cards=13\n\
hand.n=1\nhand.ply=1\nhand.turn=1\nhand.turnLeft=1500\nhand.turnTotal=1500\nhand.trick.cards=1\nhand.trick.by=0\nhand.trick.kind=single\n\
hand.passed.0=false\nhand.passed.1=false\nhand.passed.2=false\nhand.passed.3=false\nhand.played=1\nhand.mine=4503599627370494\n\
last.seat=0\nlast.move=1\nlast.chop=false\nlast.round=-1\nlast.finished=0\nlast.bot=true\n\
stake.on=false\nstake.unit=10\nstake.hold=100\nstake.mine=0";

const BAD: &str = "t=state\nyou=7\nhand.n=1\nhand.mine=1.5\nhand.turn=-3\nseats.0.cards=99";

#[test]
fn every_frame_the_goldens_send_down_reads_as_the_old_parser_read_it() {
    let goldens = wire::goldens(&["down"]);
    let mut views = 0;
    for g in &goldens {
        views += same_as_old(&wire::flatten(&g.frame), &g.at) as usize;
    }
    for text in [STATE, BAD, "", "t=react\nseat=1\nid=2", "t=state"] {
        same_as_old(text, "a client test text");
    }
    let states = tien_len_states().len();
    println!("views: {} frames sent down read alike, {views} of them a view, {states} Tiến lên states", goldens.len());
    assert!(states > 250 && views > states, "the goldens lost their frames");
}

const READ: [&str; 69] = [
    "t", "table", "kind", "room", "code", "phase", "you", "waiting", "host", "autoFinish", "practice.points", "rules", "handRules", "startsIn",
    "stake.on", "stake.unit", "stake.mine", "stake.reason", "seats.N.kind", "seats.N.name", "seats.N.connected", "seats.N.away", "seats.N.cards",
    "seats.N.staked", "seats.N.host", "seats.N.next", "seats.N.ready", "seats.N.level", "hand.n", "hand.ply", "hand.turn", "hand.turnLeft",
    "hand.turnTotal", "hand.trick.by", "hand.trick.cards", "hand.passed.N", "hand.finish.N", "hand.mustInclude", "hand.played", "hand.mine",
    "hand.auto", "hand.seated", "hand.cong.N", "hand.stuck.N", "last.seat", "last.move", "last.chop", "last.round", "last.finished", "last.bot",
    "last.auto", "result.units.N", "result.coins.N", "result.finish.N", "result.instant.seat", "result.aborted", "result.hands.N",
    "result.outWith.N", "result.n", "result.plies", "result.breakdown.places.N", "result.breakdown.chops.N", "result.breakdown.leftovers.N",
    "result.breakdown.cong.N", "result.breakdown.stuck.N", "result.breakdown.doubled", "tally.N.name", "tally.N.units", "tally.N.seat",
];

fn shape(key: &str) -> String {
    key.split('.').map(|p| if p.bytes().all(|b| b.is_ascii_digit()) { "N" } else { p }).collect::<Vec<_>>().join(".")
}

const EXTRA_KEYS: [&str; 6] = ["game", "seats.4.kind", "hand.finish.3", "result.finish.3", "result.units.4", "tally.8.name"];

const VALUES: [&str; 45] = [
    "", "x", "true", "false", "-0", "0", "1", "-1", "1.5", "2", "3", "4", "5", "13", "14", "15", "16", "31", "51", "52", "95", "96", "1001",
    "9999", "-10000", "100000", "2147483648", "4294967297", "-4294967297", "4503599627370496", "1e300", "1e400", "NaN", "  Tiến   Lê ",
    "Ana🎮!", "ỨỨỨỨỨỨỨỨỨỨỨỨỨỨỨỨỨỨỨỨ", "private", "public", "playing", "results", "closed", "standard", "masters", "human", "bot",
];

#[test]
fn one_key_dropped_or_changed_reads_as_the_old_parser_read_it() {
    let states = tien_len_states();
    let mut shapes = BTreeMap::new();
    for (_, t) in &states {
        for (k, _) in t.lines().filter_map(|l| l.split_once('=')) {
            shapes.entry(shape(k)).or_insert(k);
        }
    }
    let keys: Vec<&str> = shapes.into_values().chain(EXTRA_KEYS).collect();
    let covered: BTreeSet<String> = keys.iter().map(|k| shape(k)).collect();
    let lost: Vec<&str> = READ.into_iter().filter(|s| !covered.contains(*s)).collect();
    assert!(lost.is_empty(), "keys the decoders read that the grid no longer changes: {lost:?}");
    let marks = ["result.coins.0=", "tally.0.name=", "result.breakdown.places.0="];
    let mut decodes = 0;
    for phase in ["waiting", "playing", "results"] {
        let in_phase = states.iter().filter(|(_, t)| Fields::parse(t).str("phase") == Some(phase));
        let (at, base) = in_phase.max_by_key(|(_, t)| (marks.iter().filter(|m| t.contains(*m)).count(), t.lines().count())).expect(phase);
        assert!(phase != "results" || marks.iter().all(|m| base.contains(m)), "{at}: a results frame with coins, a tally and a breakdown");
        for key in &keys {
            let keep = |l: &&str| l.split_once('=').is_none_or(|(k, _)| k != *key);
            same_as_old(&base.lines().filter(keep).collect::<Vec<_>>().join("\n"), at);
            for v in VALUES {
                let mut text: Vec<String> = base.lines().filter(keep).map(String::from).collect();
                text.push(format!("{key}={v}"));
                same_as_old(&text.join("\n"), at);
            }
            decodes += 1 + VALUES.len();
        }
    }
    println!("views: {decodes} frames with one of {} keys dropped or changed read alike, one key of each shape", keys.len());
}

#[test]
fn a_state_message_reads_into_a_view() {
    let v = TienLenView::from_fields(&Fields::parse(STATE)).unwrap();
    let t = &v.table;
    assert_eq!(t.id, "r-ABCDEFGH");
    assert!(t.private && t.host);
    assert_eq!((t.room, t.phase, t.you, t.waiting, t.me(), t.players()), (1, Phase::Playing, Some(2), None, 2, 4));
    assert_eq!(t.seats[1].name, "Lan");
    assert!(t.seats[1].away && !t.seats[1].connected);
    assert_eq!(t.seats[0].kind, SeatKind::Bot);
    let h = v.hand.unwrap();
    assert_eq!((h.turn, h.trick, h.mine), (1, Some((1, 0)), (1u64 << 52) - 2));
    assert!((h.turn_left - 1.5).abs() < 1e-6);
    let last = v.last.unwrap();
    assert_eq!((last.cards, last.round_won_by), (Some(1), None));
    assert!(!t.stakes_on);
    assert_eq!(t.unit, 10);
    assert!(TienLenView::from_fields(&Fields::parse("t=react\nseat=1\nid=2")).is_none());
    let v = TienLenView::from_fields(&Fields::parse(BAD)).unwrap();
    assert_eq!((v.table.you, v.table.seats[0].cards), (None, 13));
    let h = v.hand.unwrap();
    assert_eq!((h.mine, h.turn), (0, 0));
}

fn read(text: &str) -> TienLenView {
    TienLenView::from_fields(&Fields::parse(text)).unwrap()
}

#[test]
fn odd_values_read_as_they_always_have() {
    let r = read("t=state\nresult.units.0=x\nresult.aborted=false\nresult.units.1=4294967297\nresult.coins.2=-4294967297\nresult.coins.3=99999999\nresult.n=-1\nresult.plies=10001\nresult.breakdown.places.0=-10000").result.unwrap();
    assert_eq!((r.units, r.coins, r.aborted), ([0, 1, 0, 0], [None, None, Some(-1), Some(99_999_999)], true));
    assert_eq!((r.n, r.plies, r.places[0], read("t=state\nresult.n=1e12\nresult.units.0=1").result.unwrap().n), (0, 10_000, -9999, u32::MAX));
    assert!(read("t=state\nhand.n=x").hand.is_none() && read("t=state\nresult.units=1").result.is_none());
    let h = read("t=state\nhand.n=-5\nhand.turn=9\nhand.mustInclude=52\nhand.seated=16\nhand.turnLeft=1e300").hand.unwrap();
    assert_eq!((h.n, h.turn, h.must_include, h.seated, h.turn_left), (0, 0, None, 15, f32::INFINITY));
    assert_eq!(read("t=state\nlast.seat=1").last.unwrap().cards, None);
    assert_eq!(read("t=state\nlast.seat=1\nlast.move=1.5").last.unwrap().cards, Some(0));
    assert!(read("t=state\nlast.seat=4").last.is_none());
    let names: String = (0..10).map(|i| format!("tally.{i}.name=  Tiến   Lê \n")).collect();
    let tally = read(&format!("t=state\n{names}")).tally;
    assert_eq!((tally.len(), tally[7].name.as_str()), (8, "Tiến Lê"));
    assert_eq!(read("t=state\ntally.0.name=A\ntally.2.name=B").tally.len(), 1);
    let rules = |text: &str| (read(text).rules, read(text).hand_rules);
    assert_eq!(rules("t=state\nrules=96\nhandRules=31"), (TIEN_LEN_RULES, 31));
    assert_eq!(rules("t=state\nrules=31\nhandRules=96"), (31, 31));
    assert_eq!(rules("t=state\nrules=-1\nhandRules=x"), (TIEN_LEN_RULES, TIEN_LEN_RULES));
    let t = read("t=state\ngame=poker\nkind=Private\nroom=Masters\nphase=PLAYING\nyou=4\nwaiting=3\nseats.0.kind=ghost\nseats.0.name=Lan\nseats.1.kind=bot\nseats.1.level=3").table;
    assert_eq!((t.private, t.room, t.phase, t.you, t.waiting, t.me(), t.players()), (false, 0, Phase::Waiting, None, Some(3), 3, 1));
    assert_eq!((t.seats[0].kind, t.seats[0].name.as_str(), t.seats[1].level), (SeatKind::Empty, "Lan", 2));
}

#[test]
fn the_constants_are_what_the_tables_send() {
    for (at, text) in tien_len_states() {
        let f = Fields::parse(&text);
        let seats: BTreeSet<&str> = text.lines().filter_map(|l| l.strip_prefix("seats.")?.split_once('.')).map(|(i, _)| i).collect();
        assert_eq!(seats.len(), SEATS, "{at}: a Tiến lên table has TIEN_LEN_SEATS seats");
        if f.str("kind") == Some("public") {
            assert_eq!(f.int("rules"), Some(TIEN_LEN_RULES as i64), "{at}: a public table plays by the default rules");
        }
    }
}
