use proto::{ClientMsg, Fields, QuaysView, QUAYS_MAX_PLIES, QUAYS_VERSION};

#[test]
fn a_private_game_can_continue_past_round_twelve_and_the_byte_boundary() {
    for (seated, ply) in [(3, 48usize), (11, 72), (15, 96), (15, 257)] {
        let actions: String = (0..ply).map(|i| format!("\nhand.choices.{i}={}", i % 2)).collect();
        let rolls: String = (0..ply.div_ceil(2)).rev().map(|i| format!("\nhand.rolls.{i}=6")).collect();
        let state = format!("t=state\ngame=lantern_quays\nphase=playing\nkind=private\nyou=0\nhand.n=8\nhand.v={QUAYS_VERSION}\nhand.seated={seated}\nhand.ply={ply}{actions}{rolls}");
        let hand = QuaysView::from_fields(&Fields::parse(&state)).unwrap().hand.unwrap();
        assert_eq!(hand.choices.len(), ply);
        assert_eq!(hand.rolls.len(), ply.div_ceil(2));
    }
}

#[test]
fn a_choice_is_bound_to_the_game_and_turn() {
    assert_eq!(
        ClientMsg::Quays {
            hand: 1,
            ply: 257,
            choice: 2
        }
        .to_json(),
        r#"{"t":"quays","v":3,"hand":1,"ply":257,"choice":2}"#
    );
}

#[test]
fn only_a_bounded_private_property_game_is_read() {
    let state = "t=state\ngame=lantern_quays\nphase=playing\nkind=private\nyou=0\nhand.v=3\nhand.n=3\nhand.seated=9\nhand.ply=1\nhand.choices.0=0\nhand.rolls.0=3\nhand.turnLeft=5400";
    let read = |s: &str| QuaysView::from_fields(&Fields::parse(s));
    let view = read(state).unwrap();
    assert_eq!(view.table.you, Some(0));
    let hand = view.hand.unwrap();
    assert_eq!((hand.n, hand.seated, hand.turn_left), (3, 9, 5.4));
    assert_eq!(hand.choices, [0]);
    assert_eq!(hand.rolls, [3]);
    let early = "t=state\ngame=lantern_quays\nphase=results\nkind=private\nyou=0\nhand.v=3\nhand.n=3\nhand.seated=3\nhand.ply=2\nhand.choices.0=0\nhand.choices.1=4\nhand.rolls.0=3";
    assert_eq!(read(early).unwrap().hand.unwrap().choices, [0, 4], "a game can end before its last round");
    let full: String = (0..QUAYS_MAX_PLIES).map(|i| format!("\nhand.choices.{i}=0")).chain((0..QUAYS_MAX_PLIES / 2).map(|i| format!("\nhand.rolls.{i}=3"))).collect();
    let last = format!("t=state\ngame=lantern_quays\nphase=playing\nkind=private\nyou=0\nhand.v=3\nhand.n=3\nhand.seated=3\nhand.ply={QUAYS_MAX_PLIES}{full}");
    assert!(read(&last).is_none(), "a game still playing has a move left");
    assert!(read(&last.replace("phase=playing", "phase=results")).is_some());
    for (from, to) in [
        ("private", "public"),
        ("lantern_quays", "poker"),
        ("hand.v=3", ""),
        ("hand.v=3", "hand.v=1"),
        ("hand.v=3", "hand.v=2"),
        ("seated=9", "seated=17"),
        ("seated=9", "seated=1"),
        ("ply=1", "ply=9999999999"),
        ("ply=1", "ply=1.5"),
        ("choices.0=0", "choices.0=-1"),
        ("rolls.0=3", ""),
        ("rolls.0=3", "rolls.0=3\nhand.rolls.1=3"),
        ("n=3", "n=0"),
    ] {
        assert!(read(&state.replace(from, to)).is_none(), "{from} -> {to}");
    }
}

mod wire;

#[test]
fn recorded_rooms_and_moves_read_back_only_in_their_own_game() {
    let mut players = Vec::new();
    for g in wire::goldens(&["down"]) {
        let text = wire::flatten(&g.frame);
        let f = Fields::parse(&text);
        let view = QuaysView::from_fields(&f);
        if f.str("game") == Some("lantern_quays") && f.str("t") == Some("state") {
            let v = view.unwrap_or_else(|| panic!("missing view at {}", g.at));
            if let Some(h) = v.hand {
                if h.choices == [0] {
                    assert_eq!(h.rolls.len(), 1);
                    players.push(v.table.you.unwrap());
                }
            }
        } else {
            assert!(view.is_none(), "{}", g.at);
        }
    }
    players.sort();
    assert_eq!(players, [0, 1]);
}
