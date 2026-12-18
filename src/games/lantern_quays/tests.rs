use super::*;

fn tap(g: &mut LanternQuays, id: &str) {
    let mut targets = Vec::new();
    g.targets(&mut targets);
    let point = targets
        .iter()
        .find(|(key, _)| *key == id)
        .unwrap_or_else(|| panic!("{id}: {targets:?}"))
        .1
        .center();
    g.update(
        0.02,
        &Input {
            pointer: point,
            pointer_pressed: true,
            pointer_down: true,
            ..Input::default()
        },
    );
    g.update(
        0.02,
        &Input {
            pointer: point,
            ..Input::default()
        },
    );
}

fn wait(g: &mut LanternQuays) {
    for _ in 0..42 {
        g.update(1.0 / 30.0, &Input::default());
    }
}

#[test]
fn four_humans_start_together_and_alternate_rolls_and_decisions() {
    let mut g = LanternQuays::new();
    tap(&mut g, "q_people4");
    assert_eq!((g.people, g.bots), (4, 0));
    tap(&mut g, "q_start");
    for seat in 0..4 {
        assert_eq!(g.board.as_ref().unwrap().turn(), seat);
        tap(&mut g, "q_roll");
        assert!(g.buttons().is_empty());
        wait(&mut g);
        let b = g.board.as_ref().unwrap();
        assert_eq!(b.plies(), seat as u8 * 2 + 1);
        assert_eq!(b.players()[seat].at, b.roll().unwrap().steps());
        assert!(b.players().iter().skip(seat + 1).all(|p| p.at == 0));
        tap(&mut g, "q_take");
        wait(&mut g);
    }
    assert_eq!(g.board.as_ref().unwrap().round(), 2);
    assert_eq!(g.score(), g.board.as_ref().unwrap().score(0));
}

#[test]
fn a_press_is_cancelled_on_pause_rotation_or_sliding_off() {
    let mut g = LanternQuays::new();
    for mode in 0..3 {
        g.layout(false);
        let mut out = Vec::new();
        g.targets(&mut out);
        let point = out
            .iter()
            .find(|(id, _)| *id == "q_start")
            .unwrap()
            .1
            .center();
        g.update(
            0.02,
            &Input {
                pointer: point,
                pointer_pressed: true,
                pointer_down: true,
                ..Input::default()
            },
        );
        assert!(g.board.is_none());
        if mode == 0 {
            g.interrupted();
        }
        if mode == 1 {
            g.layout(true);
        }
        g.update(
            0.02,
            &Input {
                pointer: if mode == 2 { Vec2::ZERO } else { point },
                ..Input::default()
            },
        );
        assert!(g.board.is_none());
    }
}

#[test]
fn arrows_choose_and_space_confirms_without_a_pointer() {
    let mut g = LanternQuays::new();
    let space = Input {
        action_pressed: true,
        ..Input::default()
    };
    g.update(0.02, &space);
    g.update(0.02, &space);
    wait(&mut g);
    let b = g.board.as_ref().unwrap();
    let choice = if b.offer(3).is_some() {
        3
    } else if b.offer(2).is_some() {
        2
    } else {
        1
    };
    let expected = LanternQuays::preview_offer(b, choice).unwrap();
    g.update(
        0.02,
        &Input {
            dx: 1,
            ..Input::default()
        },
    );
    g.update(0.02, &space);
    assert_eq!(g.last, Some(expected));
    assert_eq!(g.board.as_ref().unwrap().plies(), 2);
}

#[test]
fn closing_the_ledger_preserves_the_pending_roll_and_timeout_scores_once() {
    let mut g = LanternQuays::new();
    tap(&mut g, "q_start");
    tap(&mut g, "q_assets");
    let before = g.remaining;
    wait(&mut g);
    assert_eq!(before, g.remaining);
    tap(&mut g, "q_back");
    tap(&mut g, "q_roll");
    g.remaining = 0.01;
    wait(&mut g);
    assert_eq!(g.screen(), "results");
    tap(&mut g, "q_finish");
    assert_eq!(g.status(), Status::Won);
    assert_eq!(g.score(), proto::QUAYS_WIN_SCORE);
    wait(&mut g);
    assert_eq!(g.score(), proto::QUAYS_WIN_SCORE);
}

#[test]
fn investing_and_passing_produce_both_arcade_endings() {
    let mut endings = [false; 2];
    for investor in 0..2 {
        let mut g = LanternQuays::new();
        let mut b = Game::new(3).unwrap();
        while !b.over() {
            let seat = b.turn();
            let roll = Roll::new(1).unwrap();
            b.apply(seat, 0, roll).unwrap();
            let choice = if seat == investor {
                b.bot()
            } else if b.offer(2).is_some() {
                2
            } else {
                1
            };
            b.apply(seat, choice, roll).unwrap();
        }
        let win = b.winners() & 1 != 0;
        endings[win as usize] = true;
        g.board = Some(b);
        tap(&mut g, "q_finish");
        assert_eq!(g.status(), if win { Status::Won } else { Status::Lost });
    }
    assert_eq!(endings, [true, true]);
}

#[test]
fn all_crew_sizes_and_results_have_a_valid_finish_and_reset() {
    for humans in 1..=4 {
        for bots in (2usize.saturating_sub(humans))..=4 - humans {
            let mut g = LanternQuays::new();
            g.people = humans;
            g.bots = bots;
            tap(&mut g, "q_start");
            for _ in 0..120 {
                let b = g.board.as_ref().unwrap();
                if b.over() {
                    break;
                }
                if b.turn() < humans && g.moving <= 0.0 {
                    let target = match b.bot() {
                        0 => "q_roll",
                        1 => "q_take",
                        2 => "q_alt",
                        3 => "q_build",
                        quays::TAKEOVER => "q_takeover",
                        _ => "q_pick",
                    };
                    tap(&mut g, target);
                }
                wait(&mut g);
            }
            wait(&mut g);
            let b = g.board.as_ref().unwrap();
            assert!(b.over());
            let won = b.winners() & 1 != 0;
            tap(&mut g, "q_finish");
            assert_eq!(g.status(), if won { Status::Won } else { Status::Lost });
            let mut reason = String::new();
            g.end_reason(&mut reason);
            assert!(!reason.is_empty());
            g.reset();
            assert_eq!(g.status(), Status::Running);
            assert_eq!(g.score(), 0);
        }
    }
}

#[test]
fn a_bad_code_leaves_a_way_back_to_setup() {
    let mut g = LanternQuays::new();
    g.net = Some(Net::new(tables::Start::Ask));
    g.answered(tables::Answer::Invalid);
    assert_eq!(g.screen(), "error");
    tap(&mut g, "q_exit");
    assert_eq!(g.screen(), "setup");
}

#[test]
fn a_new_authoritative_roll_closes_the_ledger_but_a_repeated_state_preserves_it() {
    let mut g = LanternQuays::new();
    g.net = Some(Net::new(tables::Start::Create));
    let frame = |hand: &str| {
        let text=format!("t=state\ngame=lantern_quays\nkind=private\nphase=playing\nyou=0\nhand.n=1\nhand.seated=3\nhand.matchLeft=1200000\nhand.ply={hand}");
        proto::QuaysView::from_fields(&proto::Fields::parse(&text)).unwrap()
    };
    g.receive(frame("0"));
    g.assets = true;
    g.receive(frame("0"));
    assert!(g.assets);
    g.receive(frame("1\nhand.rolls.0=1\nhand.choices.0=0"));
    assert!(!g.assets);
    assert_eq!(g.score(), 0);
    assert_eq!(g.board.as_ref().unwrap().turn(), 0);
    assert_eq!(g.board.as_ref().unwrap().players()[0].at, 3);
    g.receive(frame(
        "2\nhand.rolls.0=1\nhand.choices.0=0\nhand.choices.1=1",
    ));
    assert_eq!(g.board.as_ref().unwrap().turn(), 1);
    assert!(g.live_while_paused() && g.leave_asks());
}

#[test]
fn seat_picker_only_enables_games_of_two_to_four() {
    for human in 1..=QUAYS_SEATS {
        let mut g = LanternQuays::new();
        tap(&mut g, &format!("q_people{human}"));
        assert_eq!(g.bots, usize::from(human == 1));
        for bot in 0..QUAYS_SEATS {
            let key = format!("q_bots{bot}");
            let mut targets = Vec::new();
            g.targets(&mut targets);
            let enabled = (2..=QUAYS_SEATS).contains(&(bot + human));
            assert_eq!(targets.iter().any(|(id, _)| *id == key), enabled);
            if enabled {
                tap(&mut g, &key);
                assert_eq!((g.people, g.bots), (human, bot));
            }
        }
    }
}

#[test]
fn controls_fit_a_small_phone_and_the_safe_area_on_rotation() {
    for (w, h, left, bottom) in [
        (320., 568., 0., 0.),
        (375., 667., 0., 0.),
        (844., 390., 47., 21.),
        (667., 375., 0., 0.),
        (1100., 700., 0., 0.),
    ] {
        let mut g = LanternQuays::new();
        let inset = crate::ui::Insets {
            left,
            right: left,
            bottom,
            top: 0.0,
        };
        let lay = crate::hud::Layout::bar(w, h, inset);
        g.layout_fluid(vec2(w, h), inset);
        let size = g.layout(h > w);
        let field = lay.field_with(size, false);
        let k = field.w / size.x;
        for step in 0..4 {
            let buttons = g.buttons();
            for (i, (button, r, enabled)) in buttons.iter().enumerate() {
                if !enabled {
                    continue;
                }
                assert!(
                    r.w.min(r.h) * k >= crate::ui::MIN_TARGET,
                    "{step} {w}x{h} {button:?} {}",
                    r.w.min(r.h) * k
                );
                assert!(!buttons[..i].iter().any(|(_, other, _)| r.overlaps(other)));
                assert!(
                    r.x >= 0.0
                        && r.right() <= size.x + 0.01
                        && r.y >= 0.0
                        && r.bottom() <= size.y + 0.01
                );
            }
            match step {
                0 => tap(&mut g, "q_help"),
                1 => {
                    tap(&mut g, "q_back");
                    tap(&mut g, "q_start");
                }
                2 => {
                    tap(&mut g, "q_roll");
                    wait(&mut g);
                }
                _ => {}
            }
        }
    }
}

#[test]
fn buying_the_last_city_in_a_district_previews_the_doubled_rents() {
    let (b, _) = Game::replay(3, &[17, 2, 2, 0], &[0, 1, 0, 1, 0, 1, 0]).unwrap();
    assert_eq!(b.players()[0].at, 11);
    assert_eq!(LanternQuays::projected_rent(&b, 1), Some(120_000));
    assert_eq!(LanternQuays::projected_rent(&b, 3), Some(360_000));
    assert_eq!(b.rent(9), 60_000);
}

#[test]
fn the_arrows_choose_where_a_festival_goes_and_the_choice_is_applied() {
    let mut g = LanternQuays::new();
    tap(&mut g, "q_people2");
    tap(&mut g, "q_bots0");
    tap(&mut g, "q_start");
    let mut seed = 0x2545_f491_4f6c_dd1du64;
    let mut next = || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        Roll::new((seed % ROLLS as u64) as usize).unwrap()
    };
    let b = loop {
        let mut b = Game::new(3).unwrap();
        while !b.over() {
            let open = b.roll().is_some() && b.turn() == 0;
            if open && b.choices().filter(|c| (quays::HOST..quays::FLY).contains(c)).count() >= 2 {
                break;
            }
            let roll = b.roll().unwrap_or_else(&mut next);
            b.apply(b.turn(), b.bot(), roll).unwrap();
        }
        if !b.over() {
            break b;
        }
    };
    assert_eq!(quays::square(b.players()[0].at), Square::Festival);
    g.board = Some(b);
    let mut targets = Vec::new();
    g.targets(&mut targets);
    for id in ["q_take", "q_prev", "q_pick", "q_next"] {
        assert!(targets.iter().any(|(k, _)| *k == id), "{id}: {targets:?}");
    }
    let first = g.picked(g.board.as_ref().unwrap()).unwrap();
    assert_eq!(first, g.board.as_ref().unwrap().bot());
    tap(&mut g, "q_next");
    let second = g.picked(g.board.as_ref().unwrap()).unwrap();
    assert_ne!(first, second);
    tap(&mut g, "q_prev");
    assert_eq!(g.picked(g.board.as_ref().unwrap()), Some(first));
    tap(&mut g, "q_next");
    tap(&mut g, "q_pick");
    let b = g.board.as_ref().unwrap();
    assert_eq!(b.festival(), Some((usize::from(second - quays::HOST), 2)));
    assert_eq!(g.last.unwrap().action, Action::Host);
}
