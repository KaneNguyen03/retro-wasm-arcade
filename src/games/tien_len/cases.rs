use super::tests::{after_deal, click, game, hinted, idle, play_out, rigged, set, step, tap, tap_cards, until_turn};
use super::*;

const DT: f32 = 1.0 / 30.0;

fn card(s: &str) -> Card {
    Card::parse(s).unwrap()
}

fn corner(g: &TienLen, c: Card) -> Vec2 {
    let hand = g.hand_cards();
    let i = hand.iter().position(|&h| h == c).expect("card in hand");
    let w = g.geo().card_w;
    g.slots(hand.len())[i] - vec2(w * 0.3, g.lift(c) + w * 0.5)
}

fn press(p: Vec2) -> Input {
    Input { pointer: p, pointer_pressed: true, pointer_down: true, ..Input::default() }
}

fn down(p: Vec2) -> Input {
    Input { pointer: p, pointer_down: true, ..Input::default() }
}

fn release(p: Vec2) -> Input {
    Input { pointer: p, ..Input::default() }
}

fn until_over(g: &mut TienLen, frames: usize) {
    for _ in 0..frames {
        if g.phase == Phase::Over {
            return;
        }
        g.update(DT, &Input::default());
    }
    assert_eq!(g.phase, Phase::Over, "the hand ended within {frames} frames");
}

fn cards_of(p: &Played) -> CardSet {
    p.cards.iter().fold(CardSet::EMPTY, |m, c| m.with(c.0))
}

pub(super) fn assert_end_clear(g: &TienLen, ctx: &str) {
    let geo = g.geo();
    let field = Rect::new(0.0, 0.0, geo.size.x, geo.size.y);
    let sheet = g.sheet_rect();
    assert!(sheet.h >= SHEET_LEAST.y && sheet.w >= SHEET_LEAST.x.min(geo.size.x - 32.0), "{ctx}: four rows of the sheet need 164 tall: {sheet:?}");
    let rects = g.end_rects();
    assert!(!rects.is_empty(), "{ctx}: something is drawn at the seats");
    for (seat, r) in rects {
        assert!(field.contains(r.point()) && field.contains(r.point() + r.size()), "{ctx}: seat {seat} off the field: {r:?}");
        assert!(!r.overlaps(&sheet), "{ctx}: seat {seat} under the sheet: {r:?} {sheet:?}");
        for b in [geo.play, geo.pass, geo.hint] {
            assert!(!r.overlaps(&b), "{ctx}: seat {seat} under a button: {r:?} {b:?}");
        }
    }
}

fn reveal_offline(size: Vec2, inset: crate::ui::Insets) -> TienLen {
    reveal_with(["2h", "3s 5c 9d", "6s 7s Kd", "Js Qs Ah"], 0, size, inset)
}

fn reveal_with(hands: [&str; 4], starter: u8, size: Vec2, inset: crate::ui::Insets) -> TienLen {
    let mut g = rigged(hands, Some(starter), Rules::default());
    g.layout_fluid(size, inset);
    until_over(&mut g, 60);
    for _ in 0..30 {
        g.update(DT, &Input::default());
    }
    g
}

#[test]
fn the_reveal_is_laid_out_without_a_panic_on_odd_windows() {
    for (w, h) in [(568.0, 320.0), (480.0, 320.0), (667.0, 375.0), (740.0, 300.0), (300.0, 500.0), (1024.0, 600.0), (2560.0, 1440.0)] {
        let g = reveal_offline(vec2(w, h), crate::ui::Insets::default());
        let s = g.sheet_rect();
        assert!(s.x >= 0.0 && s.right() <= w && s.h >= SHEET_LEAST.y && s.w >= SHEET_LEAST.x.min(w - 32.0), "{w}x{h}: {s:?}");
        assert!(!g.end_rects().is_empty(), "{w}x{h}");
    }
}

#[test]
fn tl_f_03_the_end_cards_and_medals_at_the_seats_are_clear_of_the_sheet() {
    for (size, inset) in crate::table::tests::windows() {
        let g = reveal_offline(size, inset);
        assert_eq!(g.table.history[0], (0, Move::Play(set("2h"))), "auto-finish played the 2");
        assert_eq!(g.out_with[0], set("2h"));
        assert_end_clear(&g, &format!("offline {size} {inset:?}"));
    }
}

#[test]
fn a_player_left_with_cards_sees_them_in_a_row_clear_of_the_sheet() {
    for (size, inset) in crate::table::tests::windows() {
        let g = reveal_with(["3s 5c 9d", "2h", "6s 7s Kd", "Js Qs Ah"], 1, size, inset);
        assert_eq!(g.end_cards(0), Some((set("3s 5c 9d"), false)), "{size}");
        assert_end_clear(&g, &format!("left with cards {size} {inset:?}"));
    }
}

#[test]
fn tl_f_03_the_last_play_is_seen_on_the_pile_before_the_sheet() {
    let space = Input { action_pressed: true, ..Input::default() };
    for (size, inset) in crate::table::tests::windows() {
        let mut g = rigged(["2h", "3s 5c 9d", "6s 7s Kd", "Js Qs Ah"], Some(0), Rules::default());
        g.layout_fluid(size, inset);
        until_over(&mut g, 60);
        let mut pressed = false;
        while g.sheet_k(g.phase_age) == 0.0 {
            if g.pile.last().unwrap().age >= FLY {
                assert_eq!(g.pile_rect().map(|p| p.0), Some(0), "{size}: the play is up, with its name");
            }
            let press = !pressed && g.phase_age >= 1.0;
            pressed |= press;
            g.update(DT, &Input { action_pressed: press, ..Input::default() });
            assert_eq!((g.phase, g.status), (Phase::Over, Status::Running), "{size}: Ván tiếp waits for the sheet");
        }
        assert!(pressed && g.phase_age >= FLY + LAST_LOOK, "{size}: the sheet came at {}", g.phase_age);
        assert!(g.banner.is_none_or(|(_, age)| age > 1.6), "{size}: {:?} over the sheet", g.banner);
        while g.phase_age <= FLY + LAST_LOOK + 0.6 {
            g.update(DT, &Input::default());
        }
        g.update(DT, &space);
        assert_eq!((g.phase, g.status), (Phase::Deal, Status::Running), "{size}");
    }
}

fn played_one_hand_in_room(room: usize) -> TienLen {
    let mut g = TienLen::new();
    g.reset();
    let at = g.picker().tiles()[room].center();
    click(&mut g, at);
    assert_eq!(g.room, room);
    after_deal(&mut g);
    play_out(&mut g, hinted);
    assert_eq!(g.tally_hands, 1);
    g
}

#[test]
fn tl_f_15_another_room_picked_with_the_keys_starts_a_fresh_session() {
    let mut g = played_one_hand_in_room(1);
    g.reset();
    step(&mut g, &Input { dx: -1, ..Input::default() });
    step(&mut g, &Input::default());
    step(&mut g, &Input { action_pressed: true, ..Input::default() });
    assert_eq!((g.room, g.phase), (0, Phase::Deal));
    assert_eq!(g.tally, [0; SEATS]);
    assert_eq!(g.tally_hands, 0);

    let mut g = played_one_hand_in_room(1);
    g.reset();
    step(&mut g, &Input { action_pressed: true, ..Input::default() });
    assert_eq!((g.room, g.phase), (1, Phase::Deal));
    assert_eq!((g.tally, g.tally_hands), ([0; SEATS], 0), "a new session starts afresh in the same room too");
}

#[test]
fn tl_f_16_the_offline_sheet_is_the_breakdown_and_the_session() {
    for seed in 0..8 {
        let mut g = TienLen::new();
        g.start(seed);
        g.enter(0);
        after_deal(&mut g);
        play_out(&mut g, hinted);
        let b = g.table.breakdown().unwrap();
        let (rows, foot) = g.reveal.as_ref().unwrap();
        let f = &g.table.finish;
        assert_eq!(rows.len(), f.len(), "seed {seed}");
        for (i, row) in rows.iter().enumerate() {
            let seat = f[i] as usize;
            assert_eq!(row.place as usize, i + 1, "seed {seed}");
            assert_eq!(row.parts, vec![b.places[seat], b.chops[seat], b.leftovers[seat]], "seed {seed} row {i}");
            assert_eq!(row.total, row.parts.iter().sum::<i32>(), "seed {seed} row {i}");
            assert_eq!(row.total, b.total(seat), "seed {seed} row {i}");
            assert_eq!(row.name, g.seat_label(seat as u8), "seed {seed} row {i}");
            let tag = if b.cong[seat] { Some(tr(S::TlCongTag)) } else if b.stuck[seat] { Some(tr(S::TlStuckTag)) } else { None };
            assert_eq!(row.tag, tag, "seed {seed} row {i}");
            assert_eq!(row.session, Some(g.tally[seat]), "seed {seed} row {i}");
        }
        assert_eq!(rows.iter().map(|r| r.total).sum::<i32>(), 0, "seed {seed}");
        let want = if b.doubled { tr(S::TlSpadeDouble).to_string() } else { format!("{} · {}", rules_line(Rules::PRACTICE), tr(S::TlUnits)) };
        assert_eq!(foot.as_deref(), Some(want.as_str()), "seed {seed}");
    }
}

fn beaten_on(hand0: &str) -> TienLen {
    let mut g = rigged([hand0, "5s 6c", "3s 4c", "Js Qs"], Some(1), Rules::BARE);
    g.table.apply(1, Move::Play(set("5s"))).unwrap();
    g.table.apply(2, Move::Pass).unwrap();
    g.table.apply(3, Move::Pass).unwrap();
    g
}

#[test]
fn tl_f_19_auto_finish_beats_the_table_after_a_beat() {
    let mut g = beaten_on("9s");
    idle(&mut g, 1);
    assert_eq!(g.banner, None);
    assert!(matches!(g.auto, Some((3, Some(c), _)) if c == set("9s")), "{:?}", g.auto);
    idle(&mut g, (AUTO_BEAT * 30.0) as usize - 4);
    assert_eq!(g.table.history.len(), 3, "nothing before the beat");
    idle(&mut g, 8);
    assert_eq!(g.table.history[3], (0, Move::Play(set("9s"))));
    assert_eq!(g.table.place(0), Some(1));

    let mut g = beaten_on("4s");
    idle(&mut g, 30);
    assert_eq!(g.banner, None);
    assert_eq!(g.table.history.len(), 3);
    assert!(g.your_turn());
}

#[test]
fn tl_f_19_a_tap_or_a_key_cancels_auto_finish_for_the_turn() {
    let hands = ["As Ad", "3s 4c", "6s 7s", "Js Qs"];
    let mut g = rigged(hands, Some(0), Rules::BARE);
    idle(&mut g, 1);
    assert!(matches!(g.auto, Some((0, Some(_), _))), "{:?}", g.auto);
    tap(&mut g, vec2(500.0, 120.0));
    assert_eq!(g.banner, None);
    assert!(matches!(g.auto, Some((0, None, _))), "{:?}", g.auto);
    idle(&mut g, 60);
    assert!(g.table.history.is_empty() && g.your_turn());
    tap_cards(&mut g, set("As Ad"));
    let p = g.geo().play.center();
    tap(&mut g, p);
    assert_eq!(g.table.place(0), Some(1));

    let mut g = rigged(hands, Some(0), Rules::BARE);
    idle(&mut g, 1);
    step(&mut g, &Input { dx: 1, ..Input::default() });
    idle(&mut g, 60);
    assert_eq!(g.banner, None);
    assert!(g.table.history.is_empty());
}

#[test]
fn tl_f_20_holding_the_same_card_again_steps_through_its_combinations() {
    let mut g = rigged(["5s 5h 6d 7c", "3s", "4s", "8s"], Some(0), Rules::BARE);
    until_turn(&mut g);
    let p = g.slots(4)[1] + vec2(0.0, 20.0);
    let hold = |g: &mut TienLen| {
        step(g, &press(p));
        for _ in 0..20 {
            step(g, &down(p));
        }
        step(g, &Input::default());
        g.selected
    };
    assert_eq!(hold(&mut g), set("5s 5h"));
    assert_eq!(hold(&mut g), set("5h 6d 7c"));
    assert_eq!(hold(&mut g), set("5h"));
    assert_eq!(hold(&mut g), set("5s 5h"));
}

fn on_twos(seat1: &str, lead: &str) -> TienLen {
    let mut g = rigged(["3s 3h 4s 4h 5s 5h 9s 9h 9d 9c Kd", seat1, "7c", "8c"], Some(1), Rules::BARE);
    g.table.apply(1, Move::Play(set(lead))).unwrap();
    g.table.apply(2, Move::Pass).unwrap();
    g.table.apply(3, Move::Pass).unwrap();
    until_turn(&mut g);
    step(&mut g, &Input::default());
    g
}

#[test]
fn tl_f_22_the_bomb_hint_and_taps_on_a_pair_of_twos_and_on_a_single_two() {
    let mut g = on_twos("2h 2d 6c", "2h 2d");
    assert_eq!(g.bomb_glow.unwrap().1, set("9s 9h 9d 9c"));
    let p = corner(&g, card("4s"));
    tap(&mut g, p);
    assert_eq!(g.selected, set("4s"), "three pairs never chop a pair of 2s");

    let mut g = on_twos("2h 6c", "2h");
    assert_eq!(g.bomb_glow.unwrap().1, set("3s 3h 4s 4h 5s 5h 9s 9h 9d 9c"));
    let p = corner(&g, card("4s"));
    tap(&mut g, p);
    assert_eq!(g.selected, set("3s 3h 4s 4h 5s 5h"));
    g.selected = CardSet::EMPTY;
    let p = corner(&g, card("9d"));
    tap(&mut g, p);
    assert_eq!(g.selected, set("9s 9h 9d 9c"));
}

#[test]
fn tl_f_23_going_out_on_the_three_of_spades_doubles_the_hand() {
    let mut g = rigged(["3s", "4c 5c", "6c 7c", "8c 9c"], None, Rules::PRACTICE);
    until_over(&mut g, 40);
    assert_eq!(g.table.history[0], (0, Move::Play(set("3s"))));
    assert_eq!(g.banner.map(|b| b.0), Some(Banner::Spade(0)));
    let b = g.table.breakdown().unwrap();
    assert!(b.doubled);
    assert_eq!(b.places, [24, -8, -8, -8]);
    assert_eq!((b.chops, b.leftovers), ([0; SEATS], [0; SEATS]));
    let (rows, foot) = g.reveal.as_ref().unwrap();
    assert_eq!(foot.as_deref(), Some(tr(S::TlSpadeDouble)));
    assert_eq!(rows.iter().map(|r| r.total).collect::<Vec<_>>(), [24, -8, -8, -8]);
    assert_eq!(rows[0].tag, None);
    assert!(rows[1..].iter().all(|r| r.tag == Some(tr(S::TlCongTag))));
    assert_eq!(g.score, 600);
    assert_eq!(g.tally, [24, -8, -8, -8]);
}

#[test]
fn tl_f_26_an_arranged_hand_keeps_its_order_and_plays_from_where_it_is_drawn() {
    let mut g = rigged(["3c 5h 7s 9d Jc", "3s 4s", "6s 8s", "10s Qs"], Some(0), Rules::BARE);
    g.order = ["Jc", "3c", "9d", "7s", "5h"].map(card).to_vec();
    g.cursor = 0;
    step(&mut g, &Input { dy: -1, ..Input::default() });
    assert_eq!(g.selected, set("Jc"));
    let from = g.slots(5)[0] - vec2(0.0, g.lift(card("Jc")));
    step(&mut g, &Input::default());
    step(&mut g, &Input { action_pressed: true, ..Input::default() });
    assert_eq!(g.pile.last().unwrap().cards, vec![(card("Jc"), from)]);
    let rest = ["3c", "9d", "7s", "5h"].map(card).to_vec();
    assert_eq!(g.hand_cards(), rest);
    let mut probe = String::new();
    g.probe(&mut probe);
    let order: Vec<&str> = probe.split("\"card\":\"").skip(1).map(|s| s.split('"').next().unwrap()).collect();
    assert_eq!(order, rest.iter().map(|c| c.to_string()).collect::<Vec<_>>(), "{probe}");
}

#[test]
fn tl_f_m8_sort_cycles_on_a_release_inside_and_a_new_hand_forgets_the_order() {
    let mut g = rigged(["3s 4h 5d 9s 9h Kc 2d", "6c", "7c", "8c"], Some(0), Rules::BARE);
    until_turn(&mut g);
    let r = g.geo().sort;
    let cards = |s: &str| s.split(' ').map(card).collect::<Vec<_>>();
    let sort = |g: &mut TienLen, at: Vec2| {
        step(g, &press(r.center()));
        step(g, &release(at));
        for _ in 0..30 {
            if g.slide.is_none() {
                break;
            }
            idle(g, 1);
        }
        assert!(g.slide.is_none(), "the slide ends");
    };
    sort(&mut g, r.center());
    assert_eq!((g.hand_cards(), g.sort_mode), (cards("3s 9s Kc 5d 2d 4h 9h"), 2));
    sort(&mut g, r.center());
    assert_eq!((g.hand_cards(), g.sort_mode), (cards("9s 9h 3s 4h 5d Kc 2d"), 0));
    sort(&mut g, r.center());
    assert_eq!((g.hand_cards(), g.sort_mode), (cards("3s 4h 5d 9s 9h Kc 2d"), 1));
    sort(&mut g, vec2(10.0, 10.0));
    assert_eq!((g.hand_cards(), g.sort_mode), (cards("3s 4h 5d 9s 9h Kc 2d"), 1), "a release outside SORT");
    assert!(g.selected.is_empty());
    assert!(g.table.history.is_empty());
    g.start(5);
    assert!(g.order.is_empty());
    assert_eq!(g.sort_mode, 1);
}

#[test]
fn tl_f_m9_cards_picked_during_the_bots_turns_are_kept_and_played() {
    let mut g = rigged(["3c 4c 9d", "4s 5s", "6s 7s", "3s 8s"], Some(1), Rules::BARE);
    let p = corner(&g, card("9d"));
    tap(&mut g, p);
    assert_eq!(g.selected, set("9d"));
    assert!(g.table.history.is_empty());
    assert!(until_turn(&mut g));
    assert_eq!(g.selected, set("9d"));
    let p = g.geo().play.center();
    tap(&mut g, p);
    assert_eq!(g.table.history.last(), Some(&(0, Move::Play(set("9d")))));
}

#[test]
fn tl_f_m10_every_offline_hand_ends_with_its_last_play_shown_and_labelled() {
    for seed in 0..12 {
        let mut g = game(seed);
        play_out(&mut g, hinted);
        for _ in 0..12 {
            g.update(DT, &Input::default());
        }
        let Some((s, cards)) = g.table.history.iter().rev().find_map(|&(s, m)| match m {
            Move::Play(c) => Some((s, c)),
            Move::Pass => None,
        }) else {
            continue;
        };
        assert_eq!(g.phase, Phase::Over, "seed {seed}");
        let last = g.pile.last().unwrap_or_else(|| panic!("seed {seed}: the pile is empty"));
        assert_eq!((last.seat, cards_of(last)), (s, cards), "seed {seed}");
        assert!(g.sweep.is_none() && last.age >= FLY, "seed {seed}");
        assert!(g.last_tagged(), "seed {seed}");
        assert_eq!(g.seat_label(s), if s == 0 { tr(S::You).to_string() } else { NAMES[s as usize].to_string() });
        assert_eq!(g.out_with, g.table.out_with(), "seed {seed}");
    }
}

#[test]
fn tl_s_28_the_session_runs_across_hands_in_one_room_and_restarts_in_another() {
    let totals = |g: &TienLen| {
        let b = g.table.breakdown().unwrap();
        std::array::from_fn::<i32, SEATS, _>(|s| b.total(s))
    };
    let mut g = game(1);
    after_deal(&mut g);
    play_out(&mut g, hinted);
    let first = totals(&g);
    assert_eq!((g.tally_hands, g.tally), (1, first));
    g.start(2);
    g.enter(1);
    after_deal(&mut g);
    play_out(&mut g, hinted);
    let second = totals(&g);
    assert_eq!(g.tally_hands, 2);
    assert_eq!(g.tally, std::array::from_fn(|s| first[s] + second[s]));
    assert_eq!(g.tally.iter().sum::<i32>(), 0);
    for (i, row) in g.reveal.as_ref().unwrap().0.iter().enumerate() {
        assert_eq!(row.session, Some(g.tally[g.table.finish[i] as usize]), "row {i}");
    }
    g.start(3);
    g.enter(2);
    assert_eq!((g.tally, g.tally_hands), ([0; SEATS], 0));
}

fn until_live(g: &mut TienLen) {
    while g.sheet_age(g.phase_age) <= 0.6 {
        g.update(DT, &Input::default());
    }
}

fn tap_once(g: &mut TienLen, p: Vec2) {
    g.update(DT, &press(p));
    g.update(DT, &release(p));
}

#[test]
fn one_tap_on_van_tiep_deals_the_next_hand_in_the_same_room_and_roi_ban_ends_the_session() {
    let hands = ["2h", "3s 5c 9d", "6s 7s Kd", "Js Qs Ah"];
    for (size, inset) in crate::table::tests::windows() {
        let mut g = reveal_with(hands, 0, size, inset);
        let (room, units, score) = (g.room, g.tally[0], g.score);
        assert_eq!(g.take_hand_result(), None, "{size}: banked once the results are up");
        until_live(&mut g);
        assert_eq!(g.take_hand_result(), Some(HandResult { score, won: true }), "{size}");
        let (again, leave) = (g.again_rect(), g.geo().pass);
        assert!(again.contains(g.geo().play.center()) && again.w >= 44.0 && !again.overlaps(&leave), "{size}: {again:?} {leave:?}");
        assert!(!g.take_hand_dealt(), "{size}");
        tap_once(&mut g, again.center());
        assert_eq!((g.phase, g.room, g.status, g.score, g.tally_hands, g.tally[0]), (Phase::Deal, room, Status::Running, 0, 1, units), "{size}: one tap deals in the same room");
        assert!(g.take_hand_dealt() && !g.take_hand_dealt(), "{size}: the deal is told once, for the next hand's ticket");
        after_deal(&mut g);
        g.table = Table::new(hands.map(set), Some(0), Rules::default());
        (g.phase, g.auto) = (Phase::Play, None);
        until_over(&mut g, 60);
        until_live(&mut g);
        assert!(g.take_hand_result().is_some(), "{size}: the second hand is banked on its own");
        tap_once(&mut g, leave.center());
        assert_eq!((g.status, g.tally_hands), (Status::Won, 2), "{size}: ahead at the table");
        let mut why = String::new();
        g.end_reason(&mut why);
        assert_eq!(why, format!("Left after hand 2 · table {}", crate::i18n::num(g.tally[0] as i64, true)));
        assert_eq!(g.end_word(), S::TlSummary);
    }
}

#[test]
fn leaving_behind_at_the_table_is_a_loss_whatever_the_last_place() {
    let mut g = reveal_with(["3s 5c 9d", "2h", "6s 7s Kd", "Js Qs Ah"], 1, vec2(390.0, 844.0), crate::ui::Insets::default());
    until_live(&mut g);
    assert_eq!(g.take_hand_result().map(|h| h.won), Some(false));
    g.tally[0] = 0;
    let leave = g.geo().pass.center();
    tap_once(&mut g, leave);
    assert_eq!(g.status, Status::Lost, "even, not ahead");
}

#[test]
fn the_pile_fades_as_the_results_come_up_and_is_never_cut_by_them() {
    for (size, inset) in crate::table::tests::windows() {
        let mut g = rigged(["2h", "3s 5c 9d", "6s 7s Kd", "Js Qs Ah"], Some(0), Rules::default());
        g.layout_fluid(size, inset);
        until_over(&mut g, 60);
        while g.sheet_k(g.phase_age) < 1.0 {
            assert_eq!(g.sheet_cover(), g.sheet_k(g.phase_age), "{size}: the pile shows as much as the sheet does not");
            g.update(DT, &Input::default());
        }
        assert_eq!(g.sheet_cover(), 1.0, "{size}: with the sheet up the pile is not drawn");
    }
}

#[test]
fn a_play_on_the_pile_shows_at_its_seat_only_once_the_results_cover_the_pile_and_the_player_has_no_medal() {
    for (size, inset) in crate::table::tests::windows() {
        let g = reveal_offline(size, inset);
        assert_eq!((g.pile.last().map(|p| p.seat), g.out_with[0]), (Some(0), set("2h")));
        assert_eq!((g.end_cards(0), g.end_medal(0)), (None, None), "{size}: the player's 2h is on the pile");
        let mut g = reveal_with(["3s 5c 9d", "2h", "6s 7s Kd", "Js Qs Ah"], 1, size, inset);
        assert_eq!(g.pile.last().map(|p| p.seat), Some(1));
        assert_eq!(g.end_cards(1), None, "{size}: ECHO's 2h is on the pile");
        assert_eq!(g.end_cards(0), Some((set("3s 5c 9d"), false)), "{size}: the player's cards left still show");
        until_live(&mut g);
        assert_eq!(g.end_cards(1), Some((set("2h"), true)), "{size}: with the pile gone under the results, ECHO's 2h shows at its seat");
    }
}

#[test]
fn the_points_line_gives_this_hand_s_points_never_the_last_one_s() {
    let mut g = reveal_offline(vec2(390.0, 844.0), crate::ui::Insets::default());
    g.hand_points("Weekly pts +5");
    assert_eq!(g.points_line(), None, "the hand is not banked yet");
    until_live(&mut g);
    assert!(g.take_hand_result().is_some());
    g.hand_points("Weekly pts +12");
    assert_eq!(g.points_line(), Some("Weekly pts +12"));
}

#[test]
fn the_hand_s_points_fit_their_line_off_the_results_at_every_size_in_both_languages() {
    use crate::common::tests::font_width;
    use crate::i18n::{filled, set_lang, Lang};
    for lang in [Lang::En, Lang::Vi] {
        set_lang(lang);
        let words = format!("{} · {}", filled(S::HandPts, &[88]), tr(S::OnDevice));
        for (size, inset) in crate::table::tests::windows() {
            let g = reveal_offline(size, inset);
            let (sheet, at) = (g.sheet_rect(), g.next_hand_spot(g.sheet_rect()));
            let apart = |b: Rect| at.intersect(b).is_none_or(|r| r.w < 0.01 || r.h < 0.01);
            assert!(apart(sheet) && apart(g.geo().pass) && apart(g.again_rect()), "{lang:?} {size}: {at:?}");
            let one = font_width(&words, 13.0) <= at.w;
            let (first, second) = words.split_once(" · ").unwrap();
            let two = at.h >= 36.0 && font_width(first, 13.0) <= at.w && font_width(second, 13.0) <= at.w;
            assert!(one || two, "{lang:?} {size}: {words:?} in {at:?}");
        }
    }
    set_lang(Lang::En);
}
