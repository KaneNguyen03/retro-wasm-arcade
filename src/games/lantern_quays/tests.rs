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
    touch(g, point);
}

fn touch(g: &mut LanternQuays, point: Vec2) {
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
    for _ in 0..75 {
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
        assert_eq!(b.plies(), seat as u32 * 2 + 1);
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
    assert_eq!(g.screen(), "offer");
    g.board = Some(reach(|b| b.turn() == 0 && LanternQuays::deals(b).starts_with(&[1, 3])));
    let b = g.board.as_ref().unwrap();
    let (choice, plies) = (3, b.plies());
    let expected = LanternQuays::preview(b, choice).unwrap().0;
    g.update(
        0.02,
        &Input {
            dx: 1,
            ..Input::default()
        },
    );
    g.update(0.02, &space);
    assert_eq!(g.last, Some(expected));
    assert_eq!(g.board.as_ref().unwrap().plies(), plies + 1);
}

fn local(people: usize) -> LanternQuays {
    let mut g = LanternQuays::new();
    g.people = people;
    g.bots = 0;
    tap(&mut g, "q_start");
    g.rng = Rng::new(1);
    g
}

fn shown(g: &LanternQuays, id: &str) -> bool {
    let mut out = Vec::new();
    g.targets(&mut out);
    out.iter().any(|(key, _)| *key == id)
}

fn reach(want: impl Fn(&Game) -> bool) -> Game {
    reach_with(3, want)
}

fn reach_with(seated: u8, want: impl Fn(&Game) -> bool) -> Game {
    let mut seed = 0x2545_f491_4f6c_dd1du64;
    for _ in 0..1_000 {
        let mut b = Game::new(seated).unwrap();
        while !b.over() && b.plies() < 2_000 {
            if want(&b) {
                return b;
            }
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            let next = Roll::new((seed % ROLLS as u64) as usize).unwrap();
            let roll = b.roll().unwrap_or(next);
            b.apply(b.turn(), b.bot(), roll).unwrap();
        }
    }
    panic!("requested position never occurred in 1,000 games, seat mask {seated}");
}

const SCREENS: [(f32, f32); 9] = [
    (320., 568.),
    (375., 667.),
    (390., 844.),
    (768., 1024.),
    (568., 320.),
    (667., 375.),
    (844., 390.),
    (1100., 700.),
    (1440., 900.),
];

fn fit(g: &mut LanternQuays, (w, h): (f32, f32)) -> f32 {
    let inset = crate::ui::Insets::default();
    g.layout_fluid(vec2(w, h), inset);
    let size = g.layout(h > w);
    crate::hud::Layout::bar(w, h, inset).field_with(size, false).w / size.x
}

#[test]
fn the_ledger_stops_the_clock_and_a_local_game_is_settled_only_by_hand_after_twenty_minutes() {
    let mut g = local(2);
    tap(&mut g, "q_assets");
    let before = g.remaining;
    wait(&mut g);
    assert_eq!(before, g.remaining);
    tap(&mut g, "q_back");
    g.remaining = 0.0;
    tap(&mut g, "q_assets");
    assert!(!shown(&g, "q_settle"), "nobody has played a round yet");
    tap(&mut g, "q_back");
    g.remaining = MATCH_SECONDS;
    while g.board.as_ref().unwrap().round() < 3 {
        let choice = pass(g.board.as_ref().unwrap());
        g.play(choice);
        g.moving = 0.0;
    }
    tap(&mut g, "q_assets");
    assert!(!shown(&g, "q_settle"), "before twenty minutes");
    tap(&mut g, "q_back");
    g.remaining = 0.01;
    wait(&mut g);
    assert_eq!(g.screen(), "settle");
    tap(&mut g, "q_back");
    wait(&mut g);
    assert_eq!(g.screen(), "roll");
    tap(&mut g, "q_assets");
    let plies = g.board.as_ref().unwrap().plies();
    let ahead = g.board.as_ref().unwrap().leaders();
    tap(&mut g, "q_settle");
    assert_eq!(g.screen(), "settle");
    tap(&mut g, "q_confirm");
    assert_eq!(g.screen(), "results");
    let b = g.board.as_ref().unwrap();
    assert_eq!((b.plies(), b.winners()), (plies, ahead));
    let score = g.score();
    tap(&mut g, "q_finish");
    assert_eq!(g.status() == Status::Won, ahead & 1 != 0);
    wait(&mut g);
    assert_eq!(g.score(), score);
    assert!(score <= proto::QUAYS_MAX_SCORE);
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
            for _ in 0..4_000 {
                let b = g.board.as_ref().unwrap();
                if b.over() && g.moving <= 0.0 {
                    break;
                }
                if !b.over() && b.turn() < humans && g.moving <= 0.0 {
                    let target = match b.bot() {
                        0 => "q_roll",
                        1 => "q_take",
                        2 => "q_alt",
                        3 => "q_build",
                        quays::TAKEOVER => "q_takeover",
                        quays::HOUSE2 => "q_house2",
                        quays::HOUSE3 => "q_house3",
                        quays::KEEP => "q_keep",
                        _ => "q_pick",
                    };
                    tap(&mut g, target);
                }
                g.moving = g.moving.min(0.01);
                g.stage = BOT_DECISION;
                g.update(0.02, &Input::default());
            }
            if !g.board.as_ref().unwrap().over() {
                g.remaining = 0.0;
                g.moving = 0.0;
                if g.board.as_ref().unwrap().roll().is_some() {
                    tap(&mut g, "q_take");
                    g.moving = 0.0;
                }
                g.settle();
            }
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
        let text=format!("t=state\ngame=lantern_quays\nkind=private\nphase=playing\nyou=0\nhand.v=3\nhand.n=1\nhand.seated=3\nhand.matchLeft=1200000\nhand.ply={hand}");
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
fn local_rolls_match_the_room_generator_despite_intervening_effects() {
    let mut g = local(2);
    g.rng = Rng::new(1);
    let mut expected = Rng::new(1);
    g.play(1);
    for _ in 0..12 {
        g.play(0);
        let b = g.board.as_ref().unwrap();
        assert_eq!(b.roll(), Roll::new(expected.below(ROLLS)));
        g.play(b.bot());
        wait(&mut g);
    }
}

#[test]
fn rent_explains_why_the_player_cannot_buy_the_property() {
    let g = LanternQuays::new();
    for affordable in [false, true] {
        let b = reach(|b| {
            b.offer(1).is_some_and(|r| {
                matches!(r.action, Action::Rent(_))
                    && b.plots()[r.at].level < quays::MAX_LEVEL
                    && b.players()[r.seat].cash >= r.amount
                    && b.offer(quays::TAKEOVER).is_some() == affordable
            })
        });
        let hint = g.hint(&b, b.offer(1).unwrap());
        assert_eq!(hint.is_some(), !affordable);
    }
}

#[test]
fn selecting_the_same_player_count_keeps_the_chosen_bots() {
    let mut g = LanternQuays::new();
    assert_eq!((g.people, g.bots), (1, 3));
    tap(&mut g, "q_people1");
    assert_eq!((g.people, g.bots), (1, 3));
    tap(&mut g, "q_people2");
    tap(&mut g, "q_bots2");
    tap(&mut g, "q_people2");
    tap(&mut g, "q_start");
    assert_eq!((g.people, g.bots), (2, 2));
    assert_eq!(g.board.as_ref().unwrap().seats().count(), 4);
}

#[test]
fn seat_picker_only_enables_games_of_two_to_four() {
    for human in 1..=QUAYS_SEATS {
        let mut g = LanternQuays::new();
        if human == 1 {
            tap(&mut g, "q_people2");
        }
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
                tap(&mut g, &format!("q_people{human}"));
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
    assert_eq!(LanternQuays::preview(&b, 1).unwrap().1.rent(11), 120_000);
    assert_eq!(LanternQuays::preview(&b, 3).unwrap().1.rent(11), 360_000);
    assert_eq!(b.rent(9), 60_000);
}

#[test]
fn the_keyboard_steps_through_the_picker_without_ending_the_turn() {
    let mut g = local(2);
    g.board = Some(reach(|b| {
        b.turn() == 0 && b.choices().filter(|&c| c >= quays::FLY).count() > 3
    }));
    g.changed();
    let plies = g.board.as_ref().unwrap().plies();
    for _ in 0..3 {
        g.update(0.02, &Input { dx: 1, ..Input::default() });
        g.update(0.02, &Input::default());
    }
    for step in 1..=2 {
        g.update(0.02, &Input { action_pressed: true, ..Input::default() });
        assert_eq!((g.pick, g.board.as_ref().unwrap().plies()), (step, plies));
    }
}

#[test]
fn the_arrows_choose_where_a_festival_goes_and_the_choice_is_applied() {
    let mut g = LanternQuays::new();
    tap(&mut g, "q_people2");
    tap(&mut g, "q_bots0");
    tap(&mut g, "q_start");
    let b = reach(|b| {
        let picks: Vec<u8> = b.choices().filter(|&c| c >= quays::HOST).collect();
        b.turn() == 0 && picks.len() > 1 && picks.iter().all(|&c| c < quays::FLY)
    });
    assert_eq!(quays::square(b.players()[0].at), Square::Festival);
    g.board = Some(b);
    let mut targets = Vec::new();
    g.targets(&mut targets);
    for id in ["q_take", "q_prev", "q_pick", "q_next"] {
        assert!(targets.iter().any(|(k, _)| *k == id), "{id}: {targets:?}");
    }
    let first = g.picked(g.board.as_ref().unwrap()).unwrap();
    let best = g.board.as_ref().unwrap().bot();
    assert!(best == first || best == 1);
    tap(&mut g, "q_next");
    let second = g.picked(g.board.as_ref().unwrap()).unwrap();
    assert_ne!(first, second);
    let mut probe = String::new();
    g.probe(&mut probe);
    assert!(probe.contains(&format!(r#""picked":{second},"#)), "{probe}");
    tap(&mut g, "q_prev");
    assert_eq!(g.picked(g.board.as_ref().unwrap()), Some(first));
    tap(&mut g, "q_next");
    tap(&mut g, "q_pick");
    let b = g.board.as_ref().unwrap();
    assert_eq!(b.festival(), Some((usize::from(second - quays::HOST), 2)));
    assert_eq!(g.last.unwrap().action, Action::Host);
}

fn pass(b: &Game) -> u8 {
    if b.roll().is_none() {
        0
    } else if b.players()[b.turn()].cash > 0 && b.offer(2).is_some_and(|r| r.action == Action::Skip) {
        2
    } else {
        1
    }
}

#[test]
fn a_local_game_goes_on_past_round_twelve_and_past_twenty_minutes() {
    let mut g = LanternQuays::new();
    tap(&mut g, "q_people2");
    tap(&mut g, "q_bots0");
    tap(&mut g, "q_start");
    for i in 0..4 * 20 {
        let choice = pass(g.board.as_ref().unwrap());
        g.play(choice);
        g.moving = 0.0;
        assert!(!g.board.as_ref().unwrap().over(), "over after {} actions", i + 1);
    }
    g.remaining = 0.01;
    g.update(0.02, &Input::default());
    assert!(!g.board.as_ref().unwrap().over(), "the clock closed the game");
    assert_eq!(g.screen(), "settle");
    tap(&mut g, "q_back");
    assert_eq!(g.screen(), "roll");
}

#[test]
fn a_roll_is_shown_long_enough_to_follow_for_people_and_online_bots() {
    let mut g = LanternQuays::new();
    tap(&mut g, "q_people2");
    tap(&mut g, "q_bots0");
    tap(&mut g, "q_start");
    tap(&mut g, "q_roll");
    g.step(2.2);
    assert_eq!(g.screen(), "moving");
    g.step(0.2);
    assert_eq!(g.screen(), "offer");
    let mut g = LanternQuays::new();
    g.net = Some(Net::new(tables::Start::Create));
    let frame = |hand: &str| {
        let text = format!("t=state\ngame=lantern_quays\nkind=private\nphase=playing\nyou=1\nseats.0.kind=bot\nseats.1.kind=human\nhand.v=3\nhand.n=1\nhand.seated=3\nhand.matchLeft=1200000\nhand.ply={hand}");
        proto::QuaysView::from_fields(&proto::Fields::parse(&text)).unwrap()
    };
    g.receive(frame("0"));
    g.receive(frame("1\nhand.rolls.0=1\nhand.choices.0=0"));
    assert_eq!(g.table().unwrap().seats[0].kind, SeatKind::Bot);
    let before = g.moving;
    g.net.as_mut().unwrap().error = Some("x".into());
    g.step(0.5);
    assert!((before - g.moving - 0.5).abs() < 0.001, "a bot's roll runs faster");
}

#[test]
fn every_level_has_its_own_button_and_each_builds_what_it_says() {
    use quays::{HOUSE2, HOUSE3, KEEP};
    let open = reach(|b| b.turn() == 0 && LanternQuays::deals(b) == [1, 3, HOUSE2, HOUSE3, 2]);
    let own = reach(|b| b.turn() == 0 && LanternQuays::deals(b) == [1, HOUSE2, HOUSE3, KEEP, 2]);
    for (b, id, level) in [
        (&open, "q_take", 1),
        (&open, "q_build", 2),
        (&open, "q_house2", 3),
        (&open, "q_house3", 4),
        (&open, "q_alt", 0),
        (&own, "q_take", 2),
        (&own, "q_house2", 3),
        (&own, "q_house3", 4),
        (&own, "q_keep", 1),
        (&own, "q_alt", 0),
    ] {
        let mut g = local(2);
        let at = b.players()[0].at;
        g.board = Some(b.clone());
        tap(&mut g, id);
        let after = g.board.as_ref().unwrap();
        assert_eq!(after.plots()[at].level, level, "{id}");
        assert_eq!(after.plies(), b.plies() + 1);
    }
}

#[test]
fn a_harbour_crew_is_picked_like_a_festival_and_builds_away_from_the_square() {
    let b = reach(|b| b.turn() == 0 && b.choices().any(|c| c >= quays::CREW));
    let mut g = local(2);
    let from = b.players()[0].at;
    g.board = Some(b);
    while g.picked(g.board.as_ref().unwrap()).unwrap() < quays::CREW {
        tap(&mut g, "q_next");
    }
    let choice = g.picked(g.board.as_ref().unwrap()).unwrap();
    let at = usize::from(choice - quays::CREW);
    let level = g.board.as_ref().unwrap().plots()[at].level;
    tap(&mut g, "q_pick");
    let last = g.last.unwrap();
    assert_eq!((last.action, last.from, last.at), (Action::Upgrade, from, at));
    assert_eq!(g.board.as_ref().unwrap().plots()[at].level, level + 1);
}

#[test]
fn the_decision_never_covers_the_board_and_its_buttons_stay_large_on_every_screen() {
    use crate::common::tests::font_width;
    let five = reach_with(15, |b| b.turn() == 0 && LanternQuays::deals(b).len() == 5);
    let pick = reach_with(15, |b| b.turn() == 0 && b.choices().any(|c| c >= quays::HOST));
    let two = reach(|b| b.turn() == 0 && LanternQuays::deals(b).len() == 5);
    let roll = Game::new(15).unwrap();
    for screen in SCREENS {
        for b in [&five, &pick, &two, &roll] {
            let mut g = local(2);
            let k = fit(&mut g, screen);
            g.board = Some(b.clone());
            let map = scene::Board::new(g.size);
            let cards: Vec<Rect> = b.seats().map(|s| g.seat_card(s)).collect();
            if b.roll().is_none() {
                let strip = g.goals();
                let covered = g.buttons().into_iter().map(|(_, r, _)| r);
                for r in covered.chain(cards.iter().copied()).chain([g.cap(), g.outcome()]) {
                    assert!(!r.overlaps(&strip), "{screen:?} {r:?} {strip:?}");
                }
            }
            let mut boxes: Vec<Rect> = Vec::new();
            for (key, r, _) in g.buttons() {
                assert!(r.w.min(r.h) * k >= crate::ui::MIN_TARGET, "{screen:?} {key:?} {r:?} {k}");
                assert!(boxes.iter().chain(&cards).all(|o| !o.overlaps(&r)), "{screen:?} {key:?}");
                if key == Key::Map {
                    let near = map.o.clamp(r.point(), r.point() + r.size()) - map.o;
                    let gap = near.x.abs() / map.rx + near.y.abs() / map.ry;
                    assert!(gap >= 1., "{screen:?} {r:?} {gap}");
                    continue;
                }
                boxes.push(r);
            }
            if b.roll().is_some() {
                boxes.push(g.info());
                if boxes.len() == 6 {
                    let cell = boxes[0].w * k - 2.;
                    for name in ["House 3", "Nhà 3", "Bỏ qua", "Hotel", "Giữ", "−2,640K", "Rent 880K", "Thuê 880K"] {
                        assert!(font_width(name, 13.) <= cell, "{screen:?} {name} {cell}");
                    }
                    for rent in ["Rent 1,760K", "Thuê 1.760K", "Rent 8,580K", "Thuê 8.580K"] {
                        assert!(font_width(rent, 12.) <= cell, "{screen:?} {rent} {cell}");
                    }
                }
            }
            if b.roll().is_none() {
                boxes.extend([g.cap(), g.goals(), g.outcome()]);
            }
            for r in boxes.iter().chain(&cards) {
                assert!(
                    r.x >= 0. && r.y >= 0. && r.right() <= g.size.x && r.bottom() <= g.size.y,
                    "{screen:?} {r:?} {}",
                    g.size
                );
            }
            for r in &boxes {
                if screen.0 > screen.1 {
                    assert!(r.x >= map.o.x + map.rx, "{screen:?} {r:?}");
                } else {
                    assert!(r.y >= map.o.y + map.ry, "{screen:?} {r:?} {} {}", map.o, map.ry);
                }
            }
        }
    }
}

#[test]
fn the_final_standings_leave_all_four_sides_in_view() {
    let mut g = local(4);
    g.board.as_mut().unwrap().close();
    for screen in SCREENS {
        fit(&mut g, screen);
        let m = scene::Board::new(g.size);
        let p = g.panel();
        assert!(p.w >= 288.);
        assert!(
            if g.tall() {
                p.y >= m.o.y + m.ry + 10.
            } else {
                p.x >= m.o.x + m.rx + 9.
            },
            "{screen:?}: {p:?}"
        );
    }
}

#[test]
fn a_result_panel_stays_in_view_while_sliding_in_on_a_short_screen() {
    let mut g = local(2);
    g.board.as_mut().unwrap().close();
    for screen in SCREENS {
        fit(&mut g, screen);
        assert!(g.panel().bottom() + g.lift() + 5. <= g.size.y, "{screen:?}");
    }
}

#[test]
fn the_rules_and_the_ledger_fit_the_narrowest_panel_in_both_languages() {
    use crate::common::tests::font_width;
    let lines = [
        S::QGuide1,
        S::QGuide2,
        S::QGuide3,
        S::QGuide4,
        S::QGuide5,
        S::QGuide6,
        S::QGuide7,
        S::QGuide8,
        S::QGuide9,
        S::QGuide10,
        S::QGuide11,
        S::QGuide12,
        S::QSettleAt,
        S::QSettleNow,
        S::QRoomTime,
    ];
    let hints = [
        S::QLapFirst,
        S::QStranded,
        S::QFreeIsle,
        S::QNoLots,
        S::QNoFlight,
        S::QLuckOrFly,
        S::QSafe,
        S::QShort,
        S::QShortBuy,
        S::QNoBuild,
        S::QMax,
    ];
    let mut g = LanternQuays::new();
    let k = fit(&mut g, (568., 320.));
    let column = g.info().w * k;
    let mut wide = Vec::new();
    for lang in [crate::i18n::Lang::En, crate::i18n::Lang::Vi] {
        crate::i18n::set_lang(lang);
        for s in lines {
            let text = tr(s).replace("{}", &view::thousands(quays::SALARY));
            let w = font_width(&text, 13.);
            if w > 288. {
                wide.push((tr(s), w));
            }
        }
        for s in hints {
            let w = font_width(tr(s), 13.);
            if w > column {
                wide.push((tr(s), w));
            }
        }
        for (i, s) in view::HEADS.into_iter().enumerate() {
            let room = (288. * (view::COLUMNS[i + 1] - view::COLUMNS[i]) - 4.) * k;
            let w = font_width(tr(s), 13.);
            if w > room + 0.5 {
                wide.push((tr(s), w));
            }
        }
    }
    crate::i18n::set_lang(crate::i18n::Lang::En);
    assert!(wide.is_empty(), "{wide:?}");
}

#[test]
fn an_online_game_that_runs_out_of_time_is_replayed_and_ranked_by_wealth() {
    let mut g = LanternQuays::new();
    g.net = Some(Net::new(tables::Start::Create));
    let frame = |phase: &str| {
        let text = format!("t=state\ngame=lantern_quays\nkind=private\nphase={phase}\nyou=0\nhand.v=3\nhand.n=1\nhand.seated=3\nhand.matchLeft=0\nhand.ply=2\nhand.rolls.0=1\nhand.choices.0=0\nhand.choices.1=1");
        proto::QuaysView::from_fields(&proto::Fields::parse(&text)).unwrap()
    };
    g.receive(frame("playing"));
    assert_eq!(g.screen(), "roll");
    assert!(!shown(&g, "q_roll"), "no stale roll once the time is up");
    g.receive(frame("results"));
    assert_eq!(g.screen(), "results");
    let b = g.board.as_ref().unwrap();
    assert_eq!((b.plies(), b.winners()), (2, b.leaders()));
    assert_ne!(b.winners(), 0);
    let before = g.board.clone();
    g.receive(frame("results"));
    assert_eq!(g.board, before);
}

#[test]
fn cash_on_the_cards_runs_to_the_new_amounts_and_never_past_them() {
    let mut b = Game::new(3).unwrap();
    let roll = Roll::new(1).unwrap();
    for choice in [0, 1, 0] {
        b.apply(b.turn(), choice, roll).unwrap();
    }
    assert!(matches!(b.offer(1).unwrap().action, Action::Rent(0)));
    let old = [b.players()[0].cash, b.players()[1].cash];
    let mut g = local(2);
    g.board = Some(b);
    g.play(1);
    let b = g.board.clone().unwrap();
    let new = [b.players()[0].cash, b.players()[1].cash];
    assert!(new[0] > old[0] && new[1] < old[1]);
    assert_eq!([g.shown_cash(&b, 0), g.shown_cash(&b, 1)], old);
    g.moving = TURN_END * 0.7;
    let mid = [g.shown_cash(&b, 0), g.shown_cash(&b, 1)];
    assert!(mid[0] > old[0] && mid[0] < new[0] && mid[1] < old[1] && mid[1] > new[1]);
    g.moving = 0.0;
    assert_eq!([g.shown_cash(&b, 0), g.shown_cash(&b, 1)], new);
}

#[test]
fn the_probe_is_json_the_browser_check_can_read() {
    let mut g = local(2);
    g.board = Some(reach(|b| b.holdings(0).count() > 1 && b.roll().is_some()));
    let mut out = String::new();
    g.probe(&mut out);
    for key in ["\"round\":", "\"levels\":[", "\"owners\":[", "\"botChoice\":", "\"win\":\"\"", "\"moving\":0.000}"] {
        assert!(out.contains(key), "{key} {out}");
    }
}

#[test]
fn one_unit_is_used_for_every_price_and_a_sale_keeps_its_half_thousands() {
    use crate::i18n::{set_lang, Lang};
    set_lang(Lang::Vi);
    assert_eq!([240_000, 2_640_000, 112_500].map(view::thousands), ["240K", "2.640K", "112,5K"]);
    set_lang(Lang::En);
    assert_eq!([240_000, 2_640_000, 112_500].map(view::thousands), ["240K", "2,640K", "112.5K"]);
}

#[test]
fn the_player_shown_stays_the_one_who_acted_until_the_result_has_played_out() {
    let mut g = local(2);
    g.play(0);
    assert_eq!(g.actor(g.board.as_ref().unwrap()), 0);
    g.moving = 0.0;
    g.play(1);
    let b = g.board.as_ref().unwrap();
    assert_eq!((b.turn(), g.actor(b)), (1, 0));
    g.moving = 0.0;
    assert_eq!(g.actor(g.board.as_ref().unwrap()), 1);
}

#[test]
fn a_local_bot_leaves_its_decision_on_screen_before_acting() {
    let mut g = LanternQuays::new();
    tap(&mut g, "q_people1");
    tap(&mut g, "q_start");
    tap(&mut g, "q_roll");
    g.step(WALK);
    tap(&mut g, "q_take");
    g.step(TURN_END);
    assert_eq!(g.board.as_ref().unwrap().plies(), 3);
    g.step(WALK);
    g.step(0.7);
    assert_eq!(g.screen(), "offer");
    assert!(!shown(&g, "q_take"));
    g.step(0.2);
    assert_eq!(g.board.as_ref().unwrap().plies(), 4);
    assert_eq!(g.screen(), "moving");
}

#[test]
fn a_chance_offer_names_the_event_before_the_roll_is_cleared() {
    let mut b = Game::new(3).unwrap();
    let roll = Roll::new(3 * 6 + 3).unwrap();
    b.apply(0, 0, roll).unwrap();
    let (r, after) = LanternQuays::preview(&b, 1).unwrap();
    assert_eq!(view::deal_name(r, after.plots()[r.at], b.roll()), tr(S::QGift));
}

#[test]
fn a_fortune_square_offers_the_drawn_luck_or_a_flight() {
    let b = reach(|b| {
        b.turn() == 0
            && quays::square(b.players()[0].at) == Square::Chance
            && b.choices().any(|c| c >= quays::FLY)
    });
    for (id, flies) in [("q_take", false), ("q_pick", true)] {
        let mut g = local(2);
        g.board = Some(b.clone());
        assert!(shown(&g, "q_prev") && shown(&g, "q_next"));
        tap(&mut g, id);
        assert_eq!(g.last.unwrap().action == Action::Flight, flies);
        assert_eq!(g.board.as_ref().unwrap().players()[0].flight.is_some(), flies);
    }
}

#[test]
fn long_names_and_the_largest_amounts_fit_the_narrow_column_in_a_room() {
    use crate::common::tests::font_width;
    let mut g = LanternQuays::new();
    let k = fit(&mut g, (568., 320.));
    g.net = Some(Net::new(tables::Start::Create));
    let names = ["Nguyễn Thị Hoa", "Alexandrina 99", "Trần Minh Khôi", "MMMMMMMMMMMMMMMM"];
    let mut text = String::from("t=state\ngame=lantern_quays\nkind=private\nphase=playing\nhand.v=3\nhand.n=1\nhand.seated=15\nhand.matchLeft=1200000\nhand.ply=0");
    for (i, name) in names.iter().enumerate() {
        let _ = write!(text, "\nseats.{i}.kind=human\nseats.{i}.name={name}");
    }
    g.receive(proto::QuaysView::from_fields(&proto::Fields::parse(&text)).unwrap());
    let tag = |s| g.tag(s);
    for (s, name) in names.into_iter().enumerate() {
        assert_eq!(g.table().unwrap().seats[s].name, name);
        assert_eq!(tag(s), format!("{}{}", tr(S::QSeat), s + 1));
    }
    for (text, room) in [
        (format!("{} trả {}", tag(0), tag(3)), g.outcome().w),
        (format!("20s · {} · Vòng 90", tag(0)), g.cap().w - 32.),
        (format!("{} · 6 + 6 = 12 · 20s", tag(1)), g.info().w),
        (format!("Khách sạn · Thuê 8.580K · {}", tag(2)), g.info().w),
        ("12 = 6 + 6 · Xuất phát".into(), g.roll_button().w - 16.),
    ] {
        assert!(font_width(&text, 13.) <= room * k, "{text}: {} in {}", font_width(&text, 13.), room * k);
    }
    for s in 0..4 {
        let card = g.seat_card(s);
        assert!(font_width("99.999K", 13.) <= (card.w - card.h - 7.) * k, "{card:?}");
    }
}

#[test]
fn the_end_reason_names_the_winners_briefly_and_the_one_thing_that_won() {
    use crate::common::tests::font_width;
    use crate::i18n::{set_lang, Lang};
    let reason = |b: &Game, people: usize| {
        let mut g = LanternQuays::new();
        (g.people, g.bots) = (people, b.seats().count() - people);
        g.board = Some(b.clone());
        g.status = Status::Lost;
        let mut out = String::new();
        g.end_reason(&mut out);
        let line = out.lines().find(|l| font_width(l, 13.) <= 245.);
        line.unwrap_or_else(|| panic!("{out}")).to_owned()
    };
    let mut tie = Game::new(15).unwrap();
    tie.close();
    let mut ahead = Game::new(3).unwrap();
    let roll = Roll::new(1).unwrap();
    while ahead.leaders() != 2 {
        ahead.apply(ahead.turn(), pass(&ahead), roll).unwrap();
    }
    ahead.close();
    let mut seed = 7u64;
    let goal = loop {
        let mut b = Game::new(3).unwrap();
        while !b.over() && b.plies() < 2_000 {
            seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
            let next = Roll::new((seed >> 33) as usize % ROLLS).unwrap();
            b.apply(b.turn(), b.bot(), b.roll().unwrap_or(next)).unwrap();
        }
        if b.victory().is_some() {
            break b;
        }
    };
    let (seat, how) = goal.victory().unwrap();
    for (lang, wealth, bot, beaches, side) in [
        (Lang::En, "Wealth", "Bot", "4 beaches", "Whole side"),
        (Lang::Vi, "Tài sản", "Máy", "4 bãi biển", "Trọn một dãy"),
    ] {
        set_lang(lang);
        let worth = view::thousands(ahead.worth(1));
        assert_eq!(reason(&ahead, 2), format!("P2 · {wealth} {worth}"));
        assert_eq!(reason(&ahead, 1), format!("{bot} 2 · {wealth} {worth}"));
        let start = view::thousands(quays::START_CASH);
        assert_eq!(reason(&tie, 4), format!("P1, P2, P3, P4 · {wealth} {start}"));
        let tied = if lang == Lang::En { "Tied" } else { "Đồng hạng" };
        assert_eq!(reason(&tie, 1), format!("{tied} · {wealth} {start}"));
        let how = if how == quays::Win::Beaches { beaches } else { side };
        assert_eq!(reason(&goal, 2), format!("P{} · {how}", seat + 1));
    }
    set_lang(Lang::En);
}

#[test]
fn space_after_opening_the_ledger_goes_back_and_never_settles_the_game() {
    let mut g = local(2);
    while g.board.as_ref().unwrap().round() < 3 {
        let choice = pass(g.board.as_ref().unwrap());
        g.play(choice);
        g.moving = 0.0;
    }
    g.remaining = 0.0;
    g.step(0.02);
    assert_eq!(g.screen(), "settle");
    tap(&mut g, "q_back");
    let space = Input {
        action_pressed: true,
        ..Input::default()
    };
    g.update(0.02, &Input { dx: 1, ..Input::default() });
    g.update(0.02, &space);
    assert_eq!(g.screen(), "assets");
    assert!(shown(&g, "q_settle"));
    g.update(0.02, &space);
    assert_eq!(g.screen(), "roll");
    assert!(!g.board.as_ref().unwrap().over());
}

fn seat_news(away: bool, hand: &str) -> proto::QuaysView {
    let text = format!("t=state\ngame=lantern_quays\nkind=private\nphase=playing\nyou=0\nseats.0.kind=human\nseats.1.kind=human\nseats.1.away={away}\nhand.v=3\nhand.n=1\nhand.seated=3\nhand.matchLeft=1200000\nhand.ply={hand}");
    let view = proto::QuaysView::from_fields(&proto::Fields::parse(&text)).unwrap();
    assert_eq!(view.table.seats[1].away, away);
    view
}

#[test]
fn another_seats_news_keeps_the_keyboard_focus_and_a_new_board_resets_it() {
    let mut g = LanternQuays::new();
    g.net = Some(Net::new(tables::Start::Create));
    g.receive(seat_news(false, "0"));
    g.update(0.02, &Input { dx: 1, ..Input::default() });
    g.pick = 1;
    assert_eq!(g.focus, 1);
    g.receive(seat_news(true, "0"));
    assert_eq!((g.focus, g.pick), (1, 1));
    g.receive(seat_news(true, "1\nhand.rolls.0=1\nhand.choices.0=0"));
    assert_eq!((g.focus, g.pick), (0, 0));
}

#[test]
fn another_seats_news_does_not_drop_a_tap_under_way() {
    let mut g = LanternQuays::new();
    g.net = Some(Net::new(tables::Start::Create));
    g.receive(seat_news(false, "0"));
    let mut targets = Vec::new();
    g.targets(&mut targets);
    let pointer = targets.iter().find(|(id, _)| *id == "q_assets").unwrap().1.center();
    g.press.feed(0.02, pointer, true, true);
    g.input(&Input { pointer, pointer_pressed: true, pointer_down: true, ..Input::default() });
    g.receive(seat_news(true, "0"));
    g.press.feed(0.02, pointer, false, false);
    g.input(&Input { pointer, ..Input::default() });
    assert_eq!(g.screen(), "assets");
}

#[test]
fn the_room_guide_stays_open_during_play_and_shows_in_the_waiting_room() {
    let mut g = LanternQuays::new();
    g.net = Some(Net::new(tables::Start::Create));
    let waiting = "t=state\ngame=lantern_quays\nkind=private\nphase=waiting\nyou=0\nhost=true";
    g.receive(proto::QuaysView::from_fields(&proto::Fields::parse(waiting)).unwrap());
    assert!(shown(&g, "q_help"));
    g.receive(seat_news(false, "0"));
    assert!(shown(&g, "q_help"));
    let space = Input { action_pressed: true, ..Input::default() };
    g.input(&Input { dx: 1, ..Input::default() });
    g.input(&space);
    assert_eq!(g.screen(), "guide");
    g.receive(seat_news(false, "1\nhand.rolls.0=1\nhand.choices.0=0"));
    assert_eq!(g.screen(), "guide");
    g.input(&space);
    assert_eq!(g.screen(), "moving");
}

#[test]
fn online_deadlines_track_slow_frames_while_local_play_uses_game_time() {
    let mut g = LanternQuays::new();
    g.net = Some(Net::new(tables::Start::Create));
    g.receive(seat_news(false, "0"));
    g.net.as_mut().unwrap().left = 2.;
    common::set_real_dt(0.25);
    g.step(1. / 30.);
    common::set_real_dt(0.);
    assert_eq!(g.net.as_ref().unwrap().left, 1.75);
    assert_eq!(g.remaining, MATCH_SECONDS - 0.25);
}

#[test]
fn settlement_needs_confirmation_and_the_ledger_close_target_never_moves() {
    let mut g = local(2);
    while g.board.as_ref().unwrap().round() < 2 {
        g.play(pass(g.board.as_ref().unwrap()));
        g.moving = 0.;
    }
    let close = |g: &LanternQuays| g.buttons().into_iter().find(|(k, _, _)| *k == Key::Back).unwrap().1;
    tap(&mut g, "q_assets");
    let before = close(&g);
    g.remaining = 0.;
    assert_eq!(close(&g), before);
    tap(&mut g, "q_settle");
    assert!(!g.board.as_ref().unwrap().over());
    g.update(0.02, &Input { action_pressed: true, ..Input::default() });
    assert_eq!(g.screen(), "roll");
}

#[test]
fn touching_a_lot_previews_it_without_spending_money_or_taking_a_turn() {
    for size in [vec2(354., 650.), vec2(704., 316.), LAND] {
        let mut g = local(4);
        g.size = size;
        let before = g.board.clone();
        for i in (0..quays::STOPS).filter(|&i| quays::price(i) > 0) {
            let at = scene::Board::new(size).center(i);
            touch(&mut g, at);
            assert_eq!(g.inspect, Some(i));
            touch(&mut g, at);
            assert_eq!(g.inspect, None);
            assert_eq!(g.board, before);
        }
        touch(&mut g, scene::Board::new(size).center(1));
        tap(&mut g, "q_help");
        assert_eq!(g.inspect, None);
        touch(&mut g, scene::Board::new(size).center(1));
        assert_eq!(g.inspect, None);
        assert_eq!(g.board, before);
    }
}

#[test]
fn a_flight_needs_confirmation_after_tapping_a_different_destination() {
    let mut g = local(4);
    let b = reach(|b| b.choices().filter(|c| (quays::FLY..quays::CREW).contains(c)).count() > 1);
    let first = g.picked(&b).unwrap();
    let second = b.choices().find(|c| (quays::FLY..quays::CREW).contains(c) && *c != first).unwrap();
    g.board = Some(b.clone());
    let plot = usize::from(second - quays::FLY);
    let at = scene::Board::new(g.size).center(plot);
    touch(&mut g, at);
    assert_eq!(g.picked(&b), Some(second));
    assert_eq!(g.board.as_ref(), Some(&b));
    tap(&mut g, "q_pick");
    assert_eq!(g.last.unwrap().at, plot);
}

#[test]
fn a_landing_is_seen_close_up_and_a_lot_to_pick_is_seen_on_the_whole_board() {
    let mut g = local(4);
    assert!(!g.near(), "the first player plans on the whole board");
    tap(&mut g, "q_roll");
    assert!(g.near());
    wait(&mut g);
    assert_eq!(g.screen(), "offer");
    assert!(g.near());
    let before = g.board.clone();
    let lot = scene::Board::new(g.size).center(9);
    touch(&mut g, lot);
    assert_eq!((g.inspect, &g.board), (None, &before), "no lot is tapped through the close-up");
    tap(&mut g, "q_map");
    assert!(!g.near());
    tap(&mut g, "q_map");
    assert!(g.near());
    assert_eq!(g.board, before);
    tap(&mut g, "q_take");
    assert!(g.near());
    wait(&mut g);
    assert!(!g.near(), "the next person on this device plans on the whole board");
    g.board = Some(reach(|b| b.turn() == 0 && b.choices().any(|c| c >= quays::HOST)));
    assert!(!g.near() && !shown(&g, "q_map"));
}

#[test]
fn the_close_up_follows_the_walk_and_stops_on_the_landing_square() {
    for screen in SCREENS {
        let mut g = local(2);
        fit(&mut g, screen);
        tap(&mut g, "q_roll");
        let at = g.last.unwrap().at;
        wait(&mut g);
        let (seen, floor) = (g.stage(), g.info().y);
        let spot = seen.spot(at);
        assert!((spot.x - seen.o.x).abs() < 1., "{screen:?} {spot} {}", seen.o);
        let edge = if g.tall() { floor } else { g.size.y };
        assert!(seen.o.y + 73. * seen.u <= edge, "{screen:?}: the square runs under the choices");
        assert!(seen.o.y - 45. * seen.u >= g.seat_card(1).y, "{screen:?}: no room for the piece");
    }
}

#[test]
fn the_camera_flies_between_the_board_and_the_piece_without_a_jump() {
    for screen in SCREENS {
        let mut g = local(4);
        fit(&mut g, screen);
        wait(&mut g);
        assert_eq!(g.zoom, 0.);
        for target in [1., 0.] {
            g.map = false;
            if target > 0. {
                g.board = Some(reach(|b| b.roll().is_some() && !b.choices().any(|c| c >= quays::HOST)));
            } else {
                g.map = true;
            }
            let mut old: Option<(f32, Vec2)> = None;
            for _ in 0..40 {
                g.update(1. / 60., &Input::default());
                let (scale, foot) = scene::shot(&g);
                if let Some((was, at)) = old {
                    assert!((scale / was).ln().abs() < 0.13, "{screen:?} {} {was} {scale}", g.zoom);
                    assert!(foot.distance(at) < g.size.length() * 0.06, "{screen:?} {} {at} {foot}", g.zoom);
                }
                old = Some((scale, foot));
            }
            wait(&mut g);
            assert_eq!(g.zoom, target);
        }
    }
}
