mod wire;

use proto::*;

fn fields_of(json: &str) -> String {
    wire::flatten(&wire::parse(json).expect("the writer writes JSON"))
}

fn input(codes: &[u8], hash: Option<(u32, u64)>) -> ArenaInput {
    let mut window = [0; ARENA_SEND_WINDOW];
    window[..codes.len()].copy_from_slice(codes);
    ArenaInput { codes: window, len: codes.len(), hash }
}

#[test]
fn an_input_and_a_tick_read_back_as_they_were_written() {
    for msg in [input(&[0, 4, 4, 4, 9, 9, 0, 0], None), input(&[1, 6], Some((100, 0x0123_4567_89ab_cdef))), input(&[], Some((2_400, u64::MAX))), input(&[], Some((0, 0)))] {
        let mut json = String::new();
        msg.write_json(&mut json);
        assert_eq!(ArenaInput::from_fields(&Fields::parse(&fields_of(&json))), Some(msg), "{json}");
    }
    for msg in [ArenaTick { tick: 0, codes: [0; 4], random: 0 }, ArenaTick { tick: ARENA_ROUND_TICKS - 1, codes: [9, 0, 3, 5], random: u32::MAX }] {
        let mut json = String::new();
        msg.write_json(&mut json);
        assert_eq!(ArenaTick::from_fields(&Fields::parse(&fields_of(&json))), Some(msg), "{json}");
    }
    let mut json = String::new();
    input(&[1, 6], Some((100, 0xab))).write_json(&mut json);
    assert_eq!(json, r#"{"t":"in","i":"16","k":100,"h":"00000000000000ab"}"#);
}

#[test]
fn a_message_no_writer_writes_is_not_read() {
    for bad in ["i=04449x", "i=044499999", "i=0a", "i=04\nk=5", "i=04\nh=00000000000000ab", "i=04\nk=5\nh=ab", "i=04\nk=-1\nh=00000000000000ab", "i=04\nk=5\nh=+0000000000000ab", "k=5"] {
        assert_eq!(ArenaInput::from_fields(&Fields::parse(bad)), None, "{bad}");
    }
    for bad in ["n=0\ni=000\nr=0", "n=0\ni=00000\nr=0", "n=2400\ni=0000\nr=0", "n=0\ni=0000\nr=4294967296", "n=0\ni=000a\nr=0", "n=0\ni=0000", "n=-1\ni=0000\nr=0"] {
        assert_eq!(ArenaTick::from_fields(&Fields::parse(bad)), None, "{bad}");
    }
}

#[test]
fn a_code_holds_a_direction_and_a_plant() {
    for dir in 0..=4 {
        for plant in [false, true] {
            assert_eq!(arena_input(arena_code(dir, plant)), (dir, plant));
        }
    }
    assert_eq!((arena_code(7, true), arena_input(10), arena_input(255)), (9, (0, false), (0, false)));
}

#[test]
fn the_sender_sends_a_window_only_when_it_changed_or_a_hash_waits() {
    let mut sender = ArenaSender::default();
    let mut sent = Vec::new();
    let codes = [[0; 8], [0, 0, 0, 4, 4, 4, 4, 4], [4; 8], [4, 4, 4, 4, 4, 4, 4, 0], [0; 8], [0; 8]];
    for (w, window) in codes.iter().enumerate() {
        if w == 5 {
            sender.report(40, 7);
        }
        for (i, code) in window.iter().enumerate() {
            let msg = sender.tick(*code);
            assert!(msg.is_none() || i + 1 == ARENA_SEND_WINDOW, "a message only as a window ends");
            sent.extend(msg.map(|m| (w, m)));
        }
    }
    assert_eq!(sent, [(1, input(&codes[1], None)), (3, input(&codes[3], None)), (5, input(&[], Some((40, 7))))]);
}

#[test]
fn a_log_reads_back_and_a_broken_one_is_refused() {
    let ticks = [ArenaTick { tick: 0, codes: [9, 4, 0, 0], random: 7 }, ArenaTick { tick: 1, codes: [0, 0, 0, 0], random: u32::MAX }];
    let mut bytes = ArenaLog::start(2);
    ticks.iter().for_each(|t| ArenaLog::push(&mut bytes, t));
    ArenaLog::seal(&mut bytes, 0x0123_4567_89ab_cdef);
    let log = ArenaLog::parse(&bytes).unwrap();
    assert_eq!((log.players, log.hash, log.ticks().collect::<Vec<_>>()), (2, 0x0123_4567_89ab_cdef, ticks.to_vec()));
    assert_eq!(bytes.len(), 10 + 6 * ticks.len());

    let broken = |change: &dyn Fn(&mut Vec<u8>)| {
        let mut b = bytes.clone();
        change(&mut b);
        ArenaLog::parse(&b).err()
    };
    use ArenaLogError::*;
    assert_eq!(broken(&|b| b[0] = 2), Some(Malformed), "another version");
    assert_eq!([1, 5, 255].map(|players| broken(&|b| b[1] = players)), [Some(Malformed); 3], "one seat, five seats");
    assert_eq!(broken(&|b| b[10] = 0x0a), Some(Malformed), "a code of ten");
    assert_eq!(broken(&|b| b[11] = 0x10), Some(Malformed), "an input for a seat that does not play");
    assert_eq!(broken(&|b| b.truncate(15)), Some(Malformed), "half a tick");
    assert_eq!(broken(&|b| b.truncate(9)), Some(Malformed), "half a head");
    assert_eq!(broken(&|b| b.resize(ARENA_LOG_MAX, 0)), None, "a round to the clock");
    assert_eq!(broken(&|b| b.resize(ARENA_LOG_MAX + 6, 0)), Some(TooLong));
    assert_eq!(broken(&|b| b.resize(ARENA_LOG_MAX + 1, 0)), Some(TooLong));
    assert_eq!(ArenaLog::parse(&[]).err(), Some(Malformed));
    let mut alone = ArenaLog::start(1);
    ArenaLog::push(&mut alone, &ArenaTick { tick: 0, codes: [4, 0, 0, 0], random: 1 });
    assert_eq!(ArenaLog::parse(&alone).err(), Some(Malformed), "one seat is no round");
}
