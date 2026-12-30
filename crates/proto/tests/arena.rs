mod wire;

use proto::*;

fn fields_of(json: &str) -> String {
    wire::flatten(&wire::parse(json).expect("JSON"))
}

fn read_back(json: &str) -> Option<String> {
    let fields = fields_of(json);
    let f = Fields::parse(&fields);
    let mut out = String::new();
    match f.str("t")? {
        "in" => ArenaInput::from_fields(&f)?.write_json(&mut out),
        "tick" => ArenaTick::from_fields(&f)?.write_json(&mut out),
        "start" => ArenaStart::from_fields(&f)?.write_json(&mut out),
        "pick" => ArenaPick::from_fields(&f)?.write_json(&mut out),
        "animal" => ArenaAnimal::from_fields(&f)?.write_json(&mut out),
        _ => ArenaRoomMsg::from_fields(&f)?.write_json(&mut out),
    }
    Some(out)
}

fn samples() -> (Vec<String>, Vec<String>, Vec<String>) {
    let text = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../server/test/fixtures/arena-wire.json")).unwrap();
    let wire::Json::Obj(parts) = wire::parse(&text).unwrap() else { panic!("an object") };
    let list = |name: &str| match parts.iter().find(|(k, _)| k == name) {
        Some((_, wire::Json::Arr(items))) => items.iter().map(text_of).collect(),
        _ => panic!("{name}"),
    };
    (list("sent"), list("refused"), list("mistyped"))
}

fn text_of(v: &wire::Json) -> String {
    match v {
        wire::Json::Null => "null".into(),
        wire::Json::Bool(b) => b.to_string(),
        wire::Json::Num(n) => n.clone(),
        wire::Json::Str(s) => json_string(s),
        wire::Json::Arr(items) => format!("[{}]", items.iter().map(text_of).collect::<Vec<_>>().join(",")),
        wire::Json::Obj(pairs) => format!("{{{}}}", pairs.iter().map(|(k, v)| format!("{}:{}", json_string(k), text_of(v))).collect::<Vec<_>>().join(",")),
    }
}

#[test]
fn what_is_sent_reads_back_as_it_was_written_and_what_no_writer_writes_is_not_read() {
    let (sent, refused, mistyped) = samples();
    assert_eq!((sent.len(), refused.len(), mistyped.len()), (30, 103, 8));
    for json in sent {
        assert_eq!(read_back(&json).as_deref(), Some(json.as_str()));
    }
    for json in refused {
        assert_eq!(read_back(&json), None, "{json}");
    }
    for json in mistyped {
        let read = read_back(&json).expect("the page's flattened fields lose the type: only the room's reader of JSON can refuse these");
        assert_ne!(read, json, "no writer writes a number as a string");
    }
    let mut json = String::new();
    ArenaInput { codes: Some([1, 21, 21, 46]), hash: Some((100, 0xab)) }.write_json(&mut json);
    assert_eq!(json, r#"{"t":"in","i":"01212146","k":100,"h":"00000000000000ab"}"#);
}

#[test]
fn a_code_holds_a_direction_the_one_held_across_it_and_a_plant_and_what_is_no_code_is_written_as_0() {
    let crossed = |a: u8, b: u8| (a > 2 && (1..=2).contains(&b)) || ((1..=2).contains(&a) && b > 2);
    for dir in 0..=4 {
        for also in 0..=4 {
            for plant in [false, true] {
                let code = arena_code(dir, also, plant);
                let held = if crossed(dir, also) { also } else { 0 };
                assert!(arena_is_input(code) && arena_input(code) == (dir, held, plant), "{dir} {also} {plant}");
            }
        }
    }
    assert_eq!((0..=255u8).filter(|c| arena_is_input(*c)).count(), 26, "13 pairs, with a plant or not");
    assert_eq!((arena_code(7, 9, true), arena_input(ARENA_BOT_TAKES), arena_input(24), arena_input(255)), (25, (0, 0, false), (0, 0, false), (0, 0, false)));
    let mut json = String::new();
    ArenaTick { tick: 1, codes: [53, 24, 52, 0], random: 2 }.write_json(&mut json);
    ArenaInput { codes: Some([50, 46, 24, 0]), hash: None }.write_json(&mut json);
    assert_eq!(json, r#"{"t":"tick","n":1,"i":"00005200","r":2}{"t":"in","i":"00460000"}"#);
    let mut log = ArenaLog::start(0, &[0; 4]);
    ArenaLog::push(&mut log, &ArenaTick { tick: 0, codes: [53, 24, 52, 1], random: 2 });
    assert_eq!(ArenaLog::parse(&log).unwrap().ticks().next().map(|t| t.codes), Some([0, 0, 52, 1]));
}

fn sent(sender: &mut ArenaSender, codes: &[u8]) -> Vec<(usize, Option<[u8; ARENA_SEND_WINDOW]>)> {
    codes.iter().enumerate().filter_map(|(t, c)| sender.tick(*c).map(|m| (t, m.codes))).collect()
}

#[test]
fn a_change_after_a_quiet_window_is_sent_on_its_own_tick_and_one_inside_a_window_at_its_end() {
    let of = |codes: &[u8]| sent(&mut ArenaSender::default(), codes);
    assert_eq!(of(&[4, 4, 4, 4, 4, 4]), [(0, Some([4; 4]))], "on a round's first tick; held on, it needs no other");
    assert_eq!(of(&[0, 4, 4, 1, 1, 1, 1]), [(1, Some([4; 4])), (5, Some([1; 4]))], "a turn two ticks after a press goes at the window's end");
    assert_eq!(of(&[4, 4, 4, 4, 4, 4, 3]), [(0, Some([4; 4])), (6, Some([3; 4]))], "a turn after a longer walk at once");
    assert_eq!(of(&[4, 0, 0, 0, 0, 0]), [(0, Some([4; 4])), (4, Some([0; 4]))], "a tap shorter than the window walks the window");
    assert_eq!(of(&[4, 1, 4, 4, 4, 4]), [(0, Some([4; 4])), (4, Some([1, 4, 4, 4]))], "a press let go inside the window is played for a tick");
    assert_eq!(of(&[4, 0, 4, 4, 4, 4]), [(0, Some([4; 4]))], "a moment with nothing pressed is not");
    assert!(of(&[0, 77, 24, 0]).is_empty(), "no codes: read as 0, nothing changed");
}

#[test]
fn a_plant_is_sent_once_wherever_it_falls_and_the_room_holds_the_code_without_it() {
    let of = |codes: &[u8]| sent(&mut ArenaSender::default(), codes);
    assert_eq!(of(&[0, 25, 0, 0, 0, 0]), [(1, Some([25, 0, 0, 0]))]);
    assert_eq!(of(&[1, 1, 26, 1, 1, 1]), [(0, Some([1; 4])), (4, Some([26, 1, 1, 1]))], "inside a window, at its end");
    assert_eq!(of(&[1, 4, 29, 1, 1, 1]), [(0, Some([1; 4])), (4, Some([29, 1, 1, 1]))], "with the direction it was pressed in");
    assert_eq!(of(&[26, 1, 1, 1, 26, 1, 1, 1, 1]), [(0, Some([26, 1, 1, 1])), (4, Some([26, 1, 1, 1]))], "the same plant again is sent again");
}

#[test]
fn a_hash_goes_with_the_next_message_or_alone_and_the_sender_stops_at_its_cap() {
    let mut sender = ArenaSender::default();
    assert!(sender.tick(4).is_some());
    sender.report(40, 7);
    assert_eq!((0..6).filter_map(|_| sender.tick(4)).count(), 0, "not inside a window, nor right after it");
    assert_eq!(sender.tick(4), Some(ArenaInput { codes: None, hash: Some((40, 7)) }));
    assert_eq!(sender.tick(3), Some(ArenaInput { codes: Some([3; 4]), hash: None }), "a press right after it waits for nothing");
    sender.report(41, 8);
    assert_eq!((0..4).filter_map(|_| sender.tick(1)).collect::<Vec<_>>(), [ArenaInput { codes: Some([1; 4]), hash: Some((41, 8)) }], "with the next message");

    let mut capped = ArenaSender::with_cap(3);
    assert_eq!((0..400u32).filter(|t| capped.tick((t / 4 % 5) as u8).is_some()).count(), 3);
    capped.report(100, 1);
    assert_eq!((0..8).filter(|t| capped.tick(*t as u8).is_some()).count(), 0, "three messages, then nothing");
    let mut early = ArenaSender::default();
    early.report(0, 1);
    early.report(ARENA_ROUND_TICKS + 1, 1);
    assert_eq!((0..8).filter_map(|_| early.tick(0)).count(), 0, "a hash of no tick is not reported");
}

#[test]
fn whatever_is_pressed_messages_are_a_window_apart_and_the_room_plays_each_as_it_comes_with_every_plant() {
    for seed in 1..=200u32 {
        let mut x = seed;
        let mut next = |n: u32| {
            x = x.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            (x >> 16) % n
        };
        let pace = 1 + seed % 9;
        let (mut sender, mut code) = (ArenaSender::with_cap(u32::MAX), 0);
        let (mut free, mut messages, mut waiting) = (0, 0, None);
        for tick in 0..ARENA_ROUND_TICKS {
            if next(pace) == 0 {
                code = next(5) as u8;
            }
            let plant = next(pace * 2) == 0;
            if plant {
                waiting = waiting.or(Some(tick));
            }
            if tick % 100 == 99 {
                sender.report(tick + 1, 1);
            }
            let Some(message) = sender.tick(arena_code(code, 0, plant)) else {
                assert!(waiting.is_none_or(|since| tick - since < ARENA_SEND_WINDOW as u32), "seed {seed}: a plant waits a window at most");
                continue;
            };
            messages += 1;
            if message.codes.is_some() {
                assert!(tick >= free, "seed {seed}: a message at {tick}, before the room is free at {free}");
                free = tick + ARENA_SEND_WINDOW as u32;
            }
            let codes = message.codes.unwrap_or([code; ARENA_SEND_WINDOW]);
            assert!(codes.iter().all(|c| arena_is_input(*c)) && codes[1..].iter().all(|c| *c == code), "seed {seed}: {codes:?}, {code} held");
            assert_eq!(codes[0] >= 25, waiting.take().is_some(), "seed {seed}, tick {tick}");
        }
        assert!(messages <= ARENA_SEAT_MESSAGES, "seed {seed}: {messages}");
    }
}

#[test]
fn a_seat_that_stops_turning_whenever_a_hash_waits_still_needs_no_more_than_its_cap() {
    let (mut sender, mut messages, mut alone, mut waits) = (ArenaSender::with_cap(u32::MAX), 0, 0, false);
    let (mut code, mut free) = (1, 0);
    for tick in 0..ARENA_ROUND_TICKS {
        if !waits && tick >= free {
            code = 3 - code;
        }
        if let Some(message) = sender.tick(code) {
            messages += 1;
            match message.codes {
                Some(_) => free = tick + ARENA_SEND_WINDOW as u32,
                None => alone += 1,
            }
            waits &= message.hash.is_none();
        }
        if tick % 100 == 99 {
            sender.report(tick + 1, 1);
            waits = true;
        }
    }
    assert!(messages <= ARENA_SEAT_MESSAGES && alone > 0, "{messages} messages, {alone} of a hash alone");
}

#[test]
fn a_log_reads_back_and_a_broken_one_is_refused() {
    let ticks = [ArenaTick { tick: 0, codes: [46, ARENA_BOT_TAKES + 1, 0, 0], random: 7 }, ArenaTick { tick: 1, codes: [0, ARENA_PERSON_TAKES, 0, 0], random: u32::MAX }];
    let mut bytes = ArenaLog::start(5, &[3, 1]);
    ticks.iter().for_each(|t| ArenaLog::push(&mut bytes, t));
    ArenaLog::seal(&mut bytes, 0x0123_4567_89ab_cdef);
    let log = ArenaLog::parse(&bytes).unwrap();
    assert_eq!((log.players, log.map, log.animals, log.hash, log.ticks().collect::<Vec<_>>()), (2, 5, [3, 1, 0, 0], 0x0123_4567_89ab_cdef, ticks.to_vec()));
    assert_eq!(bytes.len(), 12 + 7 * ticks.len());
    assert_eq!(ArenaLog::parse(&ArenaLog::start(0, &[1, 2, 3, 0])).map(|log| (log.players, log.animals)), Ok((4, [1, 2, 3, 0])));

    let broken = |change: &dyn Fn(&mut Vec<u8>)| {
        let mut b = bytes.clone();
        change(&mut b);
        ArenaLog::parse(&b).err()
    };
    use ArenaLogError::*;
    assert_eq!([1, 2, 4].map(|version| broken(&|b| b[0] = version)), [Some(Malformed); 3], "another version, the one before the animals among them");
    assert_eq!([1, 5, 255].map(|players| broken(&|b| b[1] = players)), [Some(Malformed); 3], "one seat, five seats");
    assert_eq!([ARENA_MAPS, 255].map(|map| broken(&|b| b[2] = map)), [Some(Malformed); 2], "a map there is not");
    assert_eq!(broken(&|b| b[2] = 0), None, "the first map");
    assert_eq!([0, 0b1111].map(|animals| broken(&|b| b[3] = animals)), [None; 2], "any animal for a seat that plays");
    assert_eq!([0b01_0000, 0b1100_0000, 255].map(|animals| broken(&|b| b[3] = animals)), [Some(Malformed); 3], "an animal for a seat that does not play");
    assert_eq!(broken(&|b| b[12] = 53), Some(Malformed), "a code of 53");
    assert_eq!(broken(&|b| b[12] = 24), Some(Malformed), "a pair on one axis");
    assert_eq!(broken(&|b| b[13] |= 0x10), Some(Malformed), "a code for a seat that does not play");
    assert_eq!(broken(&|b| b.truncate(18)), Some(Malformed), "a tick cut short");
    assert_eq!(broken(&|b| b.truncate(11)), Some(Malformed), "a head cut short");
    assert_eq!(broken(&|b| b.resize(ARENA_LOG_MAX, 0)), None, "a round to the clock");
    assert_eq!(broken(&|b| b.resize(ARENA_LOG_MAX + 7, 0)), Some(TooLong));
    assert_eq!(broken(&|b| b.resize(ARENA_LOG_MAX + 1, 0)), Some(TooLong));
    assert_eq!(ArenaLog::parse(&[]).err(), Some(Malformed));
    let mut alone = ArenaLog::start(0, &[0]);
    ArenaLog::push(&mut alone, &ArenaTick { tick: 0, codes: [4, 0, 0, 0], random: 1 });
    assert_eq!(ArenaLog::parse(&alone).err(), Some(Malformed), "one seat is no round");
}
