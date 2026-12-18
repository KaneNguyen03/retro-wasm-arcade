use proto::{ClientMsg, Fields, QuaysView};

#[test]
fn a_choice_is_bound_to_the_game_and_turn() {
    assert_eq!(
        ClientMsg::Quays {
            hand: 1,
            ply: 4,
            choice: 2
        }
        .to_json(),
        r#"{"t":"quays","hand":1,"ply":4,"choice":2}"#
    );
}

#[test]
fn only_a_bounded_private_property_game_is_read() {
    let state = "t=state\ngame=lantern_quays\nphase=playing\nkind=private\nyou=0\nhand.n=3\nhand.seated=9\nhand.ply=1\nhand.choices.0=0\nhand.rolls.0=3\nhand.turnLeft=5400";
    let read = |s: &str| QuaysView::from_fields(&Fields::parse(s));
    let view = read(state).unwrap();
    assert_eq!(view.table.you, Some(0));
    let hand = view.hand.unwrap();
    assert_eq!((hand.n, hand.seated, hand.turn_left), (3, 9, 5.4));
    assert_eq!(hand.choices, [0]);
    assert_eq!(hand.rolls, [3]);
    for (from, to) in [
        ("private", "public"),
        ("lantern_quays", "poker"),
        ("seated=9", "seated=17"),
        ("seated=9", "seated=1"),
        ("ply=1", "ply=9999999999"),
        ("ply=1", "ply=1.5"),
        ("choices.0=0", "choices.0=-1"),
        ("rolls.0=3", ""),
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
