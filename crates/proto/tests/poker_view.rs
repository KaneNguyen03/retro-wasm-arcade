mod wire;

use proto::{clean_nickname, Fields, Phase, PokerView, SeatKind, POKER_SEATS};

const EMPTY_SEAT: &str = "Empty seat";
const GUEST: &str = "Guest";

#[derive(Clone, Debug, PartialEq)]
struct OldHand {
    mine: u64,
    board: u64,
    shown: Vec<u64>,
    stacks: Vec<u32>,
    bets: Vec<u32>,
    contributed: Vec<u32>,
    folded: Vec<bool>,
    turn: u8,
    button: u8,
    street: u8,
    pot: u32,
    to_call: u32,
    min_raise: u32,
    max_raise: u32,
    can_raise: bool,
    over: bool,
}

#[derive(Clone, Debug, PartialEq)]
struct Old {
    phase: String,
    you: Option<u8>,
    waiting: Option<u8>,
    host: bool,
    code: String,
    names: Vec<String>,
    levels: Vec<i8>,
    chips: u32,
    blind: u32,
    marks: Vec<(bool, bool)>,
    starts_in: f32,
    left: f32,
    total: f32,
    n: u32,
    ply: u32,
    hand: Option<OldHand>,
}

#[derive(Clone, Debug, PartialEq)]
enum Read {
    Skip,
    Leave,
    View(Box<Old>),
}

fn old_read(text: &str) -> Read {
    let f = Fields::parse(text);
    if f.str("t") != Some("state") {
        return Read::Skip;
    }
    if f.str("game") != Some("poker") {
        return Read::Leave;
    }
    let phase: String = f.str("phase").unwrap_or("").into();
    let you = f.int("you").filter(|i| (0..6).contains(i)).map(|i| i as u8);
    let waiting = f.int("waiting").filter(|i| (0..6).contains(i)).map(|i| i as u8);
    let host = f.flag("host");
    let code: String = f.str("code").unwrap_or("").into();
    let names: Vec<String> = (0..6)
        .filter_map(|i| {
            let kind = f.str(&format!("seats.{i}.kind"))?;
            let name = clean_nickname(f.str(&format!("seats.{i}.name")).unwrap_or(""));
            Some(match kind {
                "empty" => EMPTY_SEAT.to_string(),
                _ if name.is_empty() => format!("{} {}", GUEST, i + 1),
                _ => name,
            })
        })
        .collect();
    let levels: Vec<i8> = (0..names.len())
        .map(|i| match f.str(&format!("seats.{i}.kind")) {
            Some("bot") => f.int(&format!("seats.{i}.level")).unwrap_or(0).clamp(0, 1) as i8,
            Some("human") => -1,
            _ => -2,
        })
        .collect();
    let chips = f.int("chips").unwrap_or(0).clamp(0, proto::POKER_MAX_CHIPS as i64) as u32;
    let blind = f.int("blind").filter(|&b| b > 0).unwrap_or(20).min(proto::POKER_MAX_CHIPS as i64) as u32;
    let marks: Vec<(bool, bool)> = (0..names.len()).map(|i| (f.flag(&format!("seats.{i}.host")), f.flag(&format!("seats.{i}.ready")))).collect();
    let starts_in = f.num("startsIn").unwrap_or(0.0) as f32 / 1000.0;
    let left = f.num("hand.turnLeft").unwrap_or(0.0) as f32 / 1000.0;
    let total = f.num("hand.turnTotal").unwrap_or(0.0) as f32 / 1000.0;
    let n = f.int("hand.n").unwrap_or(0).max(0) as u32;
    let ply = f.int("hand.ply").unwrap_or(0).max(0) as u32;
    let hand = if f.int("hand.n").is_some() {
        let count = names.len().clamp(2, 6);
        let numbers = |key: &str| {
            (0..count)
                .map(|i| {
                    f.int(&format!("hand.{key}.{i}"))
                        .unwrap_or(0)
                        .clamp(0, proto::POKER_MAX_CHIPS as i64) as u32
                })
                .collect()
        };
        let num =
            |key: &str| f.int(&format!("hand.{key}")).unwrap_or(0).clamp(0, proto::POKER_MAX_CHIPS as i64) as u32;
        let v = OldHand {
            mine: f.mask("hand.mine"),
            board: f.mask("hand.board"),
            shown: (0..count)
                .map(|i| f.mask(&format!("hand.shown.{i}")))
                .collect(),
            stacks: numbers("stacks"),
            bets: numbers("bets"),
            contributed: numbers("contributed"),
            folded: (0..count)
                .map(|i| f.flag(&format!("hand.folded.{i}")))
                .collect(),
            turn: f.int("hand.turn").unwrap_or(-1).clamp(0, 255) as u8,
            button: num("button").min(5) as u8,
            street: num("street").min(3) as u8,
            pot: num("pot"),
            to_call: num("toCall"),
            min_raise: num("minRaise"),
            max_raise: num("maxRaise"),
            can_raise: f.flag("hand.canRaise"),
            over: phase == "results",
        };
        Some(v)
    } else {
        None
    };
    Read::View(Box::new(Old { phase, you, waiting, host, code, names, levels, chips, blind, marks, starts_in, left, total, n, ply, hand }))
}

fn read(text: &str) -> Read {
    let f = Fields::parse(text);
    if f.str("t") != Some("state") {
        return Read::Skip;
    }
    let Some(v) = PokerView::from_fields(&f) else { return Read::Leave };
    let t = &v.table;
    let phase = match t.phase {
        Phase::Waiting => "waiting",
        Phase::Playing => "playing",
        Phase::Results => "results",
        Phase::Closed => "closed",
    };
    Read::View(Box::new(Old {
        phase: phase.into(),
        you: t.you,
        waiting: t.waiting,
        host: t.host,
        code: t.code.clone().unwrap_or_default(),
        names: t.seats.iter().enumerate().map(|(i, s)| match s.kind {
            SeatKind::Empty => EMPTY_SEAT.to_string(),
            _ if s.name.is_empty() => format!("{} {}", GUEST, i + 1),
            _ => s.name.clone(),
        }).collect(),
        levels: t.seats.iter().map(|s| match s.kind {
            SeatKind::Bot => s.level.min(1) as i8,
            SeatKind::Human => -1,
            SeatKind::Empty => -2,
        }).collect(),
        chips: v.chips,
        blind: v.blind,
        marks: t.seats.iter().map(|s| (s.host, s.ready)).collect(),
        starts_in: t.starts_in.unwrap_or(0.0),
        left: v.turn_left,
        total: v.turn_total,
        n: v.n,
        ply: v.ply,
        hand: v.hand.map(|h| OldHand {
            mine: h.mine,
            board: h.board,
            shown: h.shown,
            stacks: h.stacks,
            bets: h.bets,
            contributed: h.contributed,
            folded: h.folded,
            turn: h.turn,
            button: h.button,
            street: h.street,
            pot: h.pot,
            to_call: h.to_call,
            min_raise: h.min_raise,
            max_raise: h.max_raise,
            can_raise: h.can_raise,
            over: t.phase == Phase::Results,
        }),
    }))
}

fn same_as_old(text: &str, at: &str) -> Read {
    let (new, old) = (read(text), old_read(text));
    assert_eq!(new, old, "{at}: {text}");
    assert_eq!(format!("{new:?}"), format!("{old:?}"), "{at}: {text}");
    new
}

fn poker_states() -> Vec<(String, String)> {
    let texts = wire::goldens(&["down"]).into_iter().map(|g| (g.at, wire::flatten(&g.frame)));
    texts.filter(|(_, t)| Fields::parse(t).str("t") == Some("state") && Fields::parse(t).str("game") == Some("poker")).collect()
}

#[test]
fn every_frame_the_goldens_send_down_reads_as_the_old_parser_read_it() {
    let goldens = wire::goldens(&["down"]);
    let (mut views, mut others) = (0, 0);
    for g in &goldens {
        match same_as_old(&wire::flatten(&g.frame), &g.at) {
            Read::View(_) => views += 1,
            Read::Leave => others += 1,
            Read::Skip => {}
        }
    }
    println!("poker: {} frames sent down read alike, {views} Poker states, {others} states of another game", goldens.len());
    assert!(views > 100 && others > 250, "the goldens lost their frames");
}

const READ: [&str; 34] = [
    "t", "game", "phase", "you", "waiting", "host", "code", "startsIn", "chips", "blind", "seats.N.kind", "seats.N.name", "seats.N.host",
    "seats.N.ready", "seats.N.level", "hand.n", "hand.ply", "hand.turnLeft", "hand.turnTotal", "hand.mine", "hand.board", "hand.shown.N",
    "hand.stacks.N", "hand.bets.N", "hand.contributed.N", "hand.folded.N", "hand.turn", "hand.button", "hand.street", "hand.pot",
    "hand.toCall", "hand.minRaise", "hand.maxRaise", "hand.canRaise",
];

const EXTRA_KEYS: [&str; 4] = ["seats.5.kind", "seats.6.kind", "hand.bets.5", "hand.folded.6"];

const POKER_VALUES: [&str; 12] = ["waiting", "empty", "poker", "60000", "60001", "255", "256", "6", "7", "0.1", "16777219", "1e39"];

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Change {
    Phase,
    Kind,
    Gap,
    StartsIn,
}

fn listed(key: &str, value: Option<&str>, text: &str) -> Option<Change> {
    let f = Fields::parse(text);
    let kinds: Vec<Option<&str>> = (0..POKER_SEATS).map(|i| f.str(&format!("seats.{i}.kind"))).collect();
    let count = kinds.iter().flatten().count();
    match key {
        "phase" if !matches!(value, Some("waiting" | "playing" | "results" | "closed")) => Some(Change::Phase),
        "startsIn" if value.and_then(|v| v.parse::<f64>().ok()).is_some_and(|ms| ms.fract() != 0.0 || ms.abs() > 16_777_216.0) => Some(Change::StartsIn),
        _ if kinds[..count].iter().any(Option::is_none) => Some(Change::Gap),
        _ if kinds.iter().flatten().any(|k| !matches!(*k, "human" | "bot" | "empty")) => Some(Change::Kind),
        _ => None,
    }
}

#[test]
fn one_key_dropped_or_changed_reads_as_the_old_parser_read_it_but_for_the_listed_changes() {
    let states = poker_states();
    let keys = wire::grid_keys(states.iter().map(|(_, t)| t.as_str()), &EXTRA_KEYS, &READ);
    let values: Vec<&str> = wire::VALUES.iter().chain(&POKER_VALUES).copied().collect();
    let (mut decodes, mut changed) = (0, std::collections::BTreeMap::new());
    for name in ["waiting", "6 seats", "2 seats"] {
        let pick = |t: &str| match name {
            "waiting" => t.contains("\nphase=waiting") && t.contains("\nhost=true"),
            "6 seats" => t.contains("\nseats.5.kind=") && t.contains("\nhand.n="),
            _ => !t.contains("\nseats.2.kind=") && t.contains("\nhand.n="),
        };
        let (at, base) = states.iter().filter(|(_, t)| pick(t)).max_by_key(|(_, t)| t.lines().count()).expect(name);
        for key in &keys {
            for (value, text) in wire::mutations(base, key, &values) {
                decodes += 1;
                let (Read::View(mut old), Read::View(new)) = (old_read(&text), read(&text)) else {
                    same_as_old(&text, at);
                    continue;
                };
                if old == new {
                    continue;
                }
                let change = listed(key, value, &text).unwrap_or_else(|| panic!("{at}: {key}={value:?} reads differently: {old:?} {new:?}"));
                match change {
                    Change::Phase => {
                        assert!(!matches!(old.phase.as_str(), "waiting" | "playing" | "results" | "closed"), "{at}: {key}={value:?}");
                        assert_eq!(new.phase, "waiting", "{at}: {key}={value:?}");
                        old.phase = new.phase.clone();
                    }
                    Change::Kind | Change::Gap => old.names = new.names.clone(),
                    Change::StartsIn => {
                        let ms: f64 = value.unwrap().parse().unwrap();
                        assert_eq!((old.starts_in, new.starts_in), (ms as f32 / 1000.0, (ms / 1000.0) as f32), "{at}: {key}={value:?}");
                        old.starts_in = new.starts_in;
                    }
                }
                assert_eq!(old, new, "{at}: {key}={value:?} changes more than the {change:?} reading");
                *changed.entry(change).or_insert(0) += 1;
            }
        }
    }
    println!("poker: {decodes} frames with one of {} keys dropped or changed read alike but for the listed changes {changed:?}", keys.len());
    assert_eq!(changed.keys().copied().collect::<Vec<_>>(), [Change::Phase, Change::Kind, Change::Gap, Change::StartsIn], "{changed:?}");
}

fn old(text: &str) -> Old {
    match old_read(text) {
        Read::View(v) => *v,
        r => panic!("{r:?}"),
    }
}

fn view(text: &str) -> PokerView {
    PokerView::from_fields(&Fields::parse(text)).unwrap()
}

#[test]
fn a_phase_the_server_never_sends_now_reads_as_waiting() {
    for (text, was) in [("t=state\ngame=poker", ""), ("t=state\ngame=poker\nphase=dealing", "dealing")] {
        assert_eq!(old(text).phase, was);
        assert_eq!(view(text).table.phase, Phase::Waiting, "server/src/tables/table.ts:142 and :2188 send waiting, playing, results or closed");
    }
}

#[test]
fn a_seat_kind_the_server_never_sends_now_reads_as_an_empty_seat() {
    let text = "t=state\ngame=poker\nseats.0.kind=ghost\nseats.0.name=Lan\nseats.1.kind=bot\nseats.1.name=VOLT";
    assert_eq!((old(text).names, old(text).levels), (vec!["Lan".to_string(), "VOLT".to_string()], vec![-2, 0]));
    let seats = view(text).table.seats;
    assert_eq!((seats[0].kind, seats[1].kind), (SeatKind::Empty, SeatKind::Bot), "server/src/tables/table.ts:40: a seat is empty, human or bot");
}

#[test]
fn a_gap_in_the_seats_the_server_never_sends_now_reads_seat_by_seat() {
    let text = "t=state\ngame=poker\nseats.0.kind=human\nseats.0.name=Lan\nseats.2.kind=bot\nseats.2.name=VOLT";
    assert_eq!((old(text).names, old(text).levels), (vec!["Lan".to_string(), "VOLT".to_string()], vec![-1, -2]));
    let seats = view(text).table.seats;
    let read: Vec<(SeatKind, &str)> = seats.iter().map(|s| (s.kind, s.name.as_str())).collect();
    assert_eq!(read, [(SeatKind::Human, "Lan"), (SeatKind::Empty, "")], "server/src/tables/table.ts:2163 sends the seats as an array, which the page flattens with no gap");
}

#[test]
fn a_start_time_not_a_whole_ms_below_2_24_the_server_never_sends_may_now_round_differently() {
    for (ms, old_secs, new_secs) in [("0.1", 0.1f32 / 1000.0, (0.1f64 / 1000.0) as f32), ("16777219", 16777.22, (16777219f64 / 1000.0) as f32), ("1e39", f32::INFINITY, (1e39f64 / 1000.0) as f32)] {
        let text = format!("t=state\ngame=poker\nstartsIn={ms}");
        assert_eq!((old(&text).starts_in, view(&text).table.starts_in), (old_secs, Some(new_secs)), "startsIn={ms}");
        assert_ne!(old_secs, new_secs, "startsIn={ms}");
    }
    assert!(
        (0..=1u32 << 24).all(|ms| (ms as f32 / 1000.0).to_bits() == ((ms as f64 / 1000.0) as f32).to_bits()),
        "server/src/tables/table.ts:2177-2178 sends whole ms (Date.now(), :430) up to 180000 (config.ts:76, :80): they read alike"
    );
}

#[test]
fn a_poker_table_has_at_most_poker_seats() {
    let seats = |text: &str| text.lines().filter(|l| l.starts_with("seats.") && l.contains(".kind=")).count();
    let most = poker_states().iter().map(|(_, t)| seats(t)).max();
    assert_eq!(most, Some(usize::from(POKER_SEATS)));
}
