use super::tests::{end_of_hand, frames, online_game, pile_cards, set, sheet, state, tap, GUARD};
use super::*;
use crate::tables::fake::FakeConn;
use std::cell::RefCell;
use std::rc::Rc;

type Fake = Rc<RefCell<FakeConn>>;

const NAMES4: [&str; 4] = ["Lan", "ECHO", "Minh", "VOLT"];

fn card(s: &str) -> Card {
    Card::parse(s).unwrap()
}

fn push(g: &mut TienLen, conn: &Fake, msg: String, n: usize) {
    conn.borrow_mut().inbox.push(msg);
    frames(g, n);
}

fn view(g: &TienLen) -> TienLenView {
    g.online.as_ref().unwrap().view.clone().unwrap()
}

fn rows(g: &TienLen) -> &Vec<SheetRow> {
    &g.reveal.as_ref().expect("the reveal").0
}

fn names(g: &TienLen) -> Vec<String> {
    rows(g).iter().map(|r| r.name.clone()).collect()
}

fn totals(g: &TienLen) -> Vec<i32> {
    rows(g).iter().map(|r| r.total).collect()
}

fn footer(g: &TienLen) -> String {
    g.reveal.as_ref().unwrap().1.clone().unwrap()
}

fn you() -> String {
    tr(S::You).to_string()
}

fn probe(g: &TienLen) -> String {
    let mut s = String::new();
    g.probe(&mut s);
    s
}

fn sent(conn: &Fake, what: &str) -> Vec<String> {
    conn.borrow().sent.iter().filter(|m| m.contains(what)).cloned().collect()
}

fn at(g: &TienLen, c: Card) -> Vec2 {
    let hand = g.hand_cards();
    let i = hand.iter().position(|&h| h == c).expect("card in hand");
    g.slots(hand.len())[i] + vec2(0.0, -20.0)
}

fn tap_play(g: &mut TienLen) {
    let p = g.geo().play.center();
    tap(g, p);
}

fn last_move(seat: u8, cards: Option<CardSet>, round: i32, finished: u8, bot: bool) -> String {
    format!(
        "last.seat={seat}\nlast.move={}\nlast.chop=false\nlast.round={round}\nlast.finished={finished}\nlast.bot={bot}\n",
        cards.map_or(-1, |c| c.0 as i64)
    )
}

fn lines(key: &str, values: &[i32]) -> String {
    values.iter().enumerate().map(|(i, v)| format!("{key}.{i}={v}\n")).collect()
}

fn units(values: [i32; 4]) -> String {
    lines("result.units", &values) + &lines("result.breakdown.places", &values)
}

fn finish(order: &[u8]) -> String {
    order.iter().enumerate().map(|(i, s)| format!("result.finish.{i}={s}\n")).collect()
}

fn tally(values: [i32; 4]) -> String {
    (0..4).map(|i| format!("tally.{i}.name={}\ntally.{i}.units={}\ntally.{i}.seat={i}\n", NAMES4[i], values[i])).collect()
}

fn h_hands() -> [CardSet; 4] {
    [CardSet::EMPTY, CardSet::EMPTY, set("6c 9h"), set("3c 4d 5c 6d 7c 8d 9c 10d Jc Qd Kc 3h 4h")]
}

fn hands_lines(hands: [CardSet; 4]) -> String {
    (0..4).map(|i| format!("result.hands.{i}={}\n", hands[i].0)).collect()
}

fn data_h(you: u8) -> String {
    format!(
        "result.n=1\n{}{}{}result.breakdown.cong.3=true\nseats.{you}.kind=human\n{}",
        units([1, 4, -1, -4]),
        finish(&[1, 0, 2, 3]),
        hands_lines(h_hands()),
        tally([1, 4, -1, -4])
    )
}

#[test]
fn tl_f_01_another_seat_s_final_play_lands_on_the_pile_with_its_name() {
    let (mut g, conn) = online_game();
    let extra = "seats.1.cards=1\nseats.2.cards=0\nseats.3.cards=0\nhand.finish.0=2\nhand.finish.1=3\n";
    push(&mut g, &conn, state(0, "playing", Some((1, 10, 1, set("4h 5d"), Some((set("9c"), 0)))), extra), 2);
    let r = format!(
        "result.n=1\nresult.plies=11\n{}{}{}result.hands.0={}\nresult.outWith.1={}\n",
        last_move(1, Some(set("Kd")), -1, 3, true),
        units([-2, -1, 2, 1]),
        finish(&[2, 3, 1, 0]),
        set("4h 5d").0,
        set("Kd").0
    );
    push(&mut g, &conn, state(0, "results", None, &r), 2);
    assert_eq!(g.phase, Phase::Over);
    assert_eq!(g.pile.last().unwrap().seat, 1);
    assert_eq!(pile_cards(&g).last().unwrap(), &vec![card("Kd")]);
    assert_eq!(g.sweep, None);
    assert_eq!(rows(&g)[0].name, "Minh");
    assert!(!g.last_tagged(), "still flying");
    frames(&mut g, 60);
    assert!(g.pile.last().unwrap().age >= FLY);
    assert!(g.last_tagged());
    assert_eq!(g.seat_label(1), "ECHO");
    let p = probe(&g);
    assert!(p.contains("\"out\":[0,1,0,0]"), "{p}");
    assert!(p.contains(&format!("\"last_play\":{{\"seat\":1,\"cards\":{},\"tag\":true}}", set("Kd").0)), "{p}");
}

fn two_seat_end(portrait: bool) -> (TienLen, Fake, String) {
    let (mut g, conn) = online_game();
    g.layout(portrait);
    let two = "hand.seated=5\nseats.1.kind=empty\nseats.3.kind=empty\n";
    push(&mut g, &conn, state(0, "playing", Some((1, 12, 0, set("2h"), Some((set("Kh"), 2)))), &format!("{two}seats.0.cards=1\nseats.2.cards=3\n")), 2);
    let r = format!(
        "{two}seats.0.cards=0\nseats.2.cards=0\n{}result.n=1\nresult.plies=13\nresult.units.0=2\nresult.units.1=0\nresult.units.2=-2\nresult.units.3=0\n\
         result.finish.0=0\nresult.finish.1=2\nresult.hands.2={}\nresult.breakdown.places.0=2\nresult.breakdown.places.2=-2\nresult.outWith.0={}\n",
        last_move(0, Some(set("2h")), -1, 1, false),
        set("5c 7d 9h").0,
        set("2h").0
    );
    conn.borrow_mut().inbox.push(state(0, "results", None, &r));
    (g, conn, r)
}

#[test]
fn tl_f_02_this_page_goes_out_and_sees_its_own_last_play_once() {
    let (mut g, conn, r) = two_seat_end(false);
    frames(&mut g, 12);
    let n = g.pile.len();
    let last = g.pile.last().unwrap();
    assert_eq!((last.seat, pile_cards(&g).last().unwrap().clone()), (0, vec![card("2h")]));
    assert!(last.age >= FLY);
    assert!(g.table.hands[0].is_empty());
    assert_eq!(g.table.hands[2], set("5c 7d 9h"));
    assert_eq!(g.out_with[0], set("2h"));
    assert_eq!(names(&g), [you(), "Minh".to_string()]);
    assert_eq!(totals(&g), [2, -2]);
    push(&mut g, &conn, state(0, "results", None, &r), 2);
    assert_eq!(g.pile.len(), n, "no second landing");
    assert_eq!(pile_cards(&g).last().unwrap(), &vec![card("2h")]);
}

#[test]
fn tl_f_03_online_end_cards_and_medals_are_clear_of_the_sheet() {
    for portrait in [false, true] {
        let (mut g, _conn, _) = two_seat_end(portrait);
        frames(&mut g, 75);
        assert!(sheet(&g) > 0.99);
        crate::games::tien_len::cases::assert_end_clear(&g, &format!("two seats, portrait={portrait}"));

        let (mut g, conn) = online_game();
        g.layout(portrait);
        push(&mut g, &conn, state(2, "playing", Some((1, 30, 3, set("4h 5d"), Some((set("Qs"), 1)))), ""), 120);
        push(&mut g, &conn, state(2, "results", None, &end_of_hand(1, 31, "")), 60);
        crate::games::tien_len::cases::assert_end_clear(&g, &format!("four seats, portrait={portrait}"));
    }
}

#[test]
fn tl_f_03_online_a_seat_that_wins_at_the_deal_ends_lit_with_the_first_medal() {
    let d = set("3s 4c 5d 6h 7s 8c 9d 10h Js Qc Kd Ah 2s");
    let rest: Vec<Card> = FULL_DECK.minus(d).iter().collect();
    let chunk = |k: usize| CardSet::of(&rest[k * 13..k * 13 + 13]);
    let r = format!("result.n=1\nresult.plies=0\n{}{}result.instant.seat=2\n{}", units([-2, -2, 6, -2]), finish(&[2, 3, 0, 1]), hands_lines([chunk(0), chunk(1), d, chunk(2)]));
    for portrait in [false, true] {
        let (mut g, conn) = online_game();
        g.layout(portrait);
        push(&mut g, &conn, state(0, "results", None, &r), 2);
        assert_eq!(g.end_cards(2), Some((d, true)), "portrait={portrait}");
        crate::games::tien_len::cases::assert_end_clear(&g, &format!("won at the deal, portrait={portrait}"));
    }
}

#[test]
fn tl_f_03_online_the_last_play_is_seen_on_the_pile_before_the_sheet() {
    for portrait in [false, true] {
        let (mut g, _conn, _) = two_seat_end(portrait);
        frames(&mut g, 12);
        assert_eq!((g.pile.last().unwrap().seat, pile_cards(&g).last().unwrap().clone()), (0, vec![card("2h")]));
        assert!(g.last_tagged(), "portrait={portrait}: at rest, with its name");
        assert_eq!(sheet(&g), 0.0, "portrait={portrait}");
        frames(&mut g, 36);
        assert_eq!(sheet(&g), 0.0, "portrait={portrait}: still in view at 1.6 s");
        frames(&mut g, 24);
        assert!(sheet(&g) > 0.99, "portrait={portrait}: the sheet is up at 2.4 s");
    }
}

#[test]
fn tl_f_05_the_reveal_is_whole_and_turned_from_every_seat() {
    let h = h_hands();
    let want: [[&str; 4]; 4] = [["ECHO", "", "Minh", "VOLT"], ["", "Lan", "Minh", "VOLT"], ["ECHO", "Lan", "", "VOLT"], ["ECHO", "Lan", "Minh", ""]];
    for me in 0..4u8 {
        let (mut g, conn) = online_game();
        push(&mut g, &conn, state(me, "results", None, &data_h(me)), 2);
        let rot = |s: u8| (s + 4 - me) % 4;
        for s in 0..4u8 {
            assert_eq!(g.table.hands[rot(s) as usize], h[s as usize], "you={me} seat {s}");
        }
        assert_eq!(g.table.finish, vec![rot(1), rot(0), rot(2), rot(3)], "you={me}");
        assert!(g.table.cong[rot(3) as usize]);
        assert_eq!(g.phase, Phase::Over);
        let names_want: Vec<String> = want[me as usize].iter().map(|n| if n.is_empty() { you() } else { n.to_string() }).collect();
        assert_eq!(names(&g), names_want, "you={me}");
        assert_eq!(totals(&g), [4, 1, -1, -4]);
        assert_eq!(rows(&g).iter().map(|r| r.session).collect::<Vec<_>>(), [Some(4), Some(1), Some(-1), Some(-4)]);
        assert_eq!(rows(&g)[3].tag, Some(tr(S::TlCongTag)));
        assert!(probe(&g).contains("\"reveal\":{\"hands\":[0,0,2,13]"), "you={me}");
    }
    let (mut g, conn) = online_game();
    push(&mut g, &conn, state(0, "results", None, &format!("{}you=-1\nwaiting=1\nhost=false\n", data_h(0))), 2);
    for s in 0..4usize {
        assert_eq!(g.table.hands[(s + 3) % 4], h[s], "waiting page, seat {s}");
    }
    assert!(probe(&g).contains("\"reveal\":{\"hands\":[0,0,2,13]"));
}

#[test]
fn tl_f_06_a_loser_who_leaves_during_the_results_keeps_their_cards_face_up() {
    let (mut g, conn) = online_game();
    push(&mut g, &conn, state(0, "playing", Some((1, 30, 3, set("4h"), Some((set("Qs"), 1)))), "seats.3.kind=human\n"), 2);
    push(&mut g, &conn, state(0, "results", None, &data_h(3)), 2);
    let gone = "seats.3.kind=empty\nseats.3.name=\nseats.3.connected=false\ntally.3.seat=-1\n";
    push(&mut g, &conn, state(0, "results", None, &format!("{}{gone}", data_h(3))), 2);
    let h3 = h_hands()[3];
    assert_eq!(g.table.hands[3], h3);
    let volt = rows(&g).iter().find(|r| r.name == "VOLT").expect("VOLT's row");
    assert_eq!((volt.total, volt.tag), (-4, Some(tr(S::TlCongTag))));
    let v = view(&g);
    assert_eq!(v.table.phase, TPhase::Results);
    assert_eq!(v.table.seats[3].kind, SeatKind::Empty);
    assert_eq!(g.revealed_at(&v, 3), h3);
    assert_eq!(g.seat_caption(&v, 3), "VOLT");
    assert_eq!(g.seat_caption(&v, 1), "ECHO");
    assert_eq!(g.seat_caption(&v, 0), you());
}

#[test]
fn tl_f_08_the_online_sheet_is_units_times_points_from_seat_one() {
    let breakdown = "result.breakdown.chops.1=2\nresult.breakdown.chops.2=-2\nresult.breakdown.cong.3=true\n";
    let base = |extra: &str| {
        format!(
            "result.n=1\n{}{}{}{}rules=55\nhandRules=23\nseats.1.kind=human\n{extra}",
            lines("result.units", &[1, 6, -3, -4]),
            finish(&[1, 0, 2, 3]),
            hands_lines(h_hands()),
            tally([7, 10, -3, -14])
        )
    };
    let full = base(&format!("{}{breakdown}practice.points=5\n", lines("result.breakdown.places", &[1, 4, -1, -4])));
    let (mut g, conn) = online_game();
    push(&mut g, &conn, state(1, "results", None, &full), 2);
    assert_eq!(names(&g), [you(), "Lan".into(), "Minh".into(), "VOLT".into()]);
    assert_eq!(rows(&g).iter().map(|r| r.parts.clone()).collect::<Vec<_>>(), [vec![20, 10, 0], vec![5, 0, 0], vec![-5, -10, 0], vec![-20, 0, 0]]);
    assert_eq!(totals(&g), [30, 5, -15, -20]);
    assert_eq!(rows(&g).iter().map(|r| r.session).collect::<Vec<_>>(), [Some(50), Some(35), Some(-15), Some(-70)]);
    assert_eq!(rows(&g)[3].tag, Some(tr(S::TlCongTag)));
    assert_eq!(footer(&g), format!("{} · {}", rules_line(rules_of(23)), tr(S::TlPointsShort)));

    let (mut g, conn) = online_game();
    push(&mut g, &conn, state(1, "results", None, &base("practice.points=5\n")), 2);
    assert_eq!(rows(&g).iter().map(|r| r.parts.clone()).collect::<Vec<_>>(), [vec![30, 0, 0], vec![5, 0, 0], vec![-15, 0, 0], vec![-20, 0, 0]]);
    assert_eq!(totals(&g), [30, 5, -15, -20]);
    assert!(rows(&g).iter().all(|r| r.tag.is_none()));

    let (mut g, conn) = online_game();
    push(&mut g, &conn, state(1, "results", None, &base(&format!("{}{breakdown}", lines("result.breakdown.places", &[1, 4, -1, -4])))), 2);
    assert_eq!(totals(&g), [6, 1, -3, -4]);
    assert_eq!(rows(&g).iter().map(|r| r.session).collect::<Vec<_>>(), [Some(10), Some(7), Some(-3), Some(-14)]);
    assert!(footer(&g).ends_with(tr(S::TlUnits)));
}

#[test]
fn tl_f_09_start_in_portrait_starts_and_the_chat_buttons_cover_no_table_button() {
    let (mut g, conn) = online_game();
    g.layout(true);
    push(&mut g, &conn, state(0, "waiting", None, "seats.1.kind=empty\nseats.3.kind=empty\n"), 1);
    tap(&mut g, vec2(364.0, 489.0));
    assert_eq!(conn.borrow().sent.last().unwrap(), "{\"t\":\"start\"}");
    let o = g.online.as_ref().unwrap();
    assert!(!o.chat.fun.sheet && !o.chat.open);
    for portrait in [false, true] {
        for phase in ["waiting", "results"] {
            let (mut g, conn) = online_game();
            g.layout(portrait);
            push(&mut g, &conn, state(0, phase, None, "result.n=1\nresult.units.0=1\nresult.units.1=-1\nresult.finish.0=0\nresult.finish.1=1\nseats.2.kind=empty\n"), 1);
            let cx = g.chat_ctx();
            let (l, geo) = (g.table_lay(), g.geo());
            let mut table = vec![g.sheet_rect(), sheet_setup(&l), sheet_close(&l, true), g.again_rect(), geo.pass, geo.hint];
            if phase == "waiting" {
                table = vec![l.start, l.share, l.leave, l.rules, l.less, l.more];
                for s in 1..4 {
                    table.push(kick_rect(waiting_seat(portrait, s)));
                    table.extend(seat_buttons(portrait, s));
                }
            }
            for b in [cx.button, cx.fun_button] {
                for r in &table {
                    assert!(!b.overlaps(r), "portrait={portrait} {phase}: chat button {b:?} over {r:?}");
                }
            }
        }
    }
}

#[test]
fn tl_f_10_a_waiting_page_and_a_watcher_label_the_watched_seat_by_name() {
    for (who, me, labels) in [("you=-1\nwaiting=3\nhost=false\n", 3u8, "VOLT"), ("you=-1\nwaiting=-1\nhost=false\n", 0, "Lan")] {
        let (mut g, conn) = online_game();
        let kd = set("Kd");
        push(&mut g, &conn, state(0, "playing", Some((1, 6, 0, CardSet::EMPTY, Some((kd, 3)))), &format!("{who}{}", last_move(3, Some(kd), -1, 0, true))), 1);
        let r = format!("{who}result.n=1\n{}{}result.hands.2={}\n", units([1, -1, -2, 2]), finish(&[3, 0, 1, 2]), set("5c 7d").0);
        push(&mut g, &conn, state(0, "results", None, &r), 2);
        assert_eq!(g.pile.last().unwrap().seat, (3 + 4 - me) % 4);
        assert_eq!(pile_cards(&g).last().unwrap(), &vec![card("Kd")]);
        assert_eq!(g.seat_label(0), labels);
        assert_ne!(g.note.map(|n| n.0), Some(Note::PlayedForYou));
        assert_eq!(names(&g), ["VOLT", "Lan", "ECHO", "Minh"]);
    }
    let (mut g, conn) = online_game();
    let who = "you=-1\nwaiting=3\nhost=false\n";
    push(&mut g, &conn, state(0, "playing", Some((1, 6, 3, CardSet::EMPTY, None)), who), 1);
    push(&mut g, &conn, state(0, "playing", Some((1, 7, 0, CardSet::EMPTY, Some((set("Kd"), 3)))), &format!("{who}{}", last_move(3, Some(set("Kd")), -1, 0, true))), 1);
    assert_eq!(g.pile.last().unwrap().seat, 0);
    assert_eq!(g.note, None, "the watched seat's bot move is not \"played for you\"");
}

#[test]
fn tl_f_12_nothing_is_sent_while_reconnecting_and_the_play_goes_once_after() {
    let (mut g, conn) = online_game();
    conn.borrow_mut().status = Some(CStatus::Connected);
    let msg = state(0, "playing", Some((1, 4, 0, set("3c 4c 9d"), Some((set("8s"), 3)))), "");
    push(&mut g, &conn, msg.clone(), 2 + GUARD);
    conn.borrow_mut().status = Some(CStatus::Reconnecting);
    frames(&mut g, 1);
    let p = at(&g, card("9d"));
    tap(&mut g, p);
    assert_eq!(g.selected, set("9d"));
    tap_play(&mut g);
    assert!(sent(&conn, "play").is_empty(), "{:?}", conn.borrow().sent);
    assert_eq!(g.online.as_ref().unwrap().sent, None);
    assert!(!g.your_turn());
    conn.borrow_mut().status = Some(CStatus::Connected);
    push(&mut g, &conn, msg, 1);
    tap_play(&mut g);
    tap_play(&mut g);
    assert_eq!(sent(&conn, "play"), [ClientMsg::Play { cards: set("9d").0, ply: 4 }.to_json()]);
}

#[test]
fn tl_f_13_a_reconnect_jump_shows_the_current_trick_and_plays_at_the_new_ply() {
    let (mut g, conn) = online_game();
    conn.borrow_mut().status = Some(CStatus::Connected);
    push(&mut g, &conn, state(0, "playing", Some((1, 5, 1, set("3c 4c 9c 9d Kh"), Some((set("8s"), 0)))), ""), 2);
    let p = at(&g, card("Kh"));
    tap(&mut g, p);
    assert_eq!(g.selected, set("Kh"));
    conn.borrow_mut().status = Some(CStatus::Reconnecting);
    frames(&mut g, 3);
    conn.borrow_mut().status = Some(CStatus::Connected);
    push(&mut g, &conn, state(0, "playing", Some((1, 9, 0, set("3c 4c 9c 9d"), Some((set("8d 8h"), 3)))), "seats.0.cards=4\n"), 1);
    assert_eq!(g.phase, Phase::Play);
    assert_eq!(g.pile.len(), 1);
    assert_eq!((g.pile[0].seat, g.pile[0].cards.iter().fold(CardSet::EMPTY, |m, c| m.with(c.0))), (3, set("8d 8h")));
    assert!(g.pile[0].age >= FLY);
    assert_eq!(g.sweep, None);
    assert_eq!(g.selected, CardSet::EMPTY);
    assert!(g.cursor <= 3);
    assert!(g.your_turn());
    assert_eq!(g.bomb_glow.unwrap().0, 9);
    frames(&mut g, GUARD);
    let p = at(&g, card("9c"));
    tap(&mut g, p);
    assert_eq!(g.selected, set("9c 9d"));
    tap_play(&mut g);
    assert_eq!(conn.borrow().sent.last().unwrap(), &ClientMsg::Play { cards: set("9c 9d").0, ply: 9 }.to_json());
}

fn seat_ring(mask: u8, me: u8) -> (u8, u8, Vec<u8>) {
    let order: Vec<u8> = (0..4).map(|k| (me + k) % 4).filter(|s| mask >> s & 1 == 1).collect();
    match order.len() {
        4 => (order[1], order[2], vec![order[3], me]),
        3 => (order[1], order[2], vec![me]),
        _ => (me, order[1], vec![]),
    }
}

#[test]
fn tl_f_17_two_three_and_four_seated_tables_turn_round_each_page() {
    let played = set("6h");
    for mask in [15u8, 11, 5, 3] {
        for me in (0..4u8).filter(|s| mask >> s & 1 == 1) {
            let (turn, by, passed) = seat_ring(mask, me);
            let mine = FULL_DECK.minus(played).iter().take(10 - me as usize).fold(CardSet::EMPTY, CardSet::with);
            let mut extra = format!("hand.seated={mask}\nhand.played={}\nseats.{me}.kind=human\n", played.0);
            for s in 0..4u8 {
                if mask >> s & 1 == 0 {
                    extra += &format!("seats.{s}.kind=empty\nseats.{s}.cards=0\n");
                } else if s != me {
                    extra += &format!("seats.{s}.cards={}\n", 10 - s);
                }
            }
            for s in &passed {
                extra += &format!("hand.passed.{s}=true\n");
            }
            let msg = state(me, "playing", Some((1, 7, turn, mine, Some((played, by)))), &extra);
            let v = TienLenView::from_fields(&proto::Fields::parse(&msg)).unwrap();
            assert_eq!(v.table.players(), mask.count_ones() as usize);
            let (mut g, conn) = online_game();
            push(&mut g, &conn, msg, 1);
            let rot = |s: u8| (s + 4 - me) % 4;
            for t in [mirror(&v, v.hand.as_ref().unwrap()), g.table.clone()] {
                let ctx = format!("mask {mask} me {me}");
                assert_eq!(t.hands[0], mine, "{ctx}");
                assert_eq!(t.played, played, "{ctx}");
                assert_eq!(t.turn, rot(turn), "{ctx}");
                assert_eq!(t.trick.unwrap().by, rot(by), "{ctx}");
                let mut seen = mine.union(played);
                for l in 0..4u8 {
                    let s = (l + me) % 4;
                    let seated = mask >> s & 1 == 1;
                    assert_eq!(t.seated[l as usize], seated, "{ctx} local {l}");
                    assert_eq!(t.passed[l as usize], passed.contains(&s), "{ctx} local {l}");
                    if l > 0 {
                        assert_eq!(t.cards_left(l), if seated { 10 - s as usize } else { 0 }, "{ctx} local {l}");
                        assert!(seen.intersect(t.hands[l as usize]).is_empty(), "{ctx} local {l}: stand-ins overlap");
                        seen = seen.union(t.hands[l as usize]);
                    }
                }
            }
            for l in 1..4u8 {
                assert_eq!(g.seat_label(l), NAMES4[((l + me) % 4) as usize], "mask {mask} me {me} local {l}");
            }
        }
    }
}

fn state_b(extra: &str) -> String {
    let base = "hand.passed.0=true\nhand.passed.3=true\n";
    state(0, "playing", Some((1, 6, 1, set("3c 4c"), Some((set("9s"), 2)))), &format!("{base}{}{extra}", last_move(2, Some(set("9s")), -1, 0, false)))
}

#[test]
fn tl_f_21_a_state_at_the_same_ply_keeps_the_pile_and_the_sweep() {
    let (mut g, conn) = online_game();
    push(&mut g, &conn, state(0, "playing", Some((1, 5, 2, set("3c 4c"), Some((set("8s"), 1)))), "hand.passed.0=true\nhand.passed.3=true\n"), 2);
    push(&mut g, &conn, state_b(""), 3);
    push(&mut g, &conn, state_b("seats.2.connected=false\n"), 1);
    assert_eq!(g.pile.len(), 2);
    assert_eq!((g.pile[0].seat, pile_cards(&g)[0].clone()), (1, vec![card("8s")]));
    assert_eq!((g.pile[1].seat, pile_cards(&g)[1].clone()), (2, vec![card("9s")]));
    assert!(g.pile[1].age < FLY, "still landing: {}", g.pile[1].age);
    let c = state(0, "playing", Some((1, 7, 2, set("3c 4c"), None)), &last_move(1, None, 2, 0, true));
    push(&mut g, &conn, c.clone(), 1);
    assert!(matches!(g.sweep, Some((2, _))), "{:?}", g.sweep);
    assert_eq!(g.pile.len(), 2);
    push(&mut g, &conn, c, 1);
    assert!(matches!(g.sweep, Some((2, _))), "{:?}", g.sweep);
    assert_eq!(g.pile.len(), 2);
}

#[test]
fn tl_f_24_each_refusal_gives_its_note_and_frees_the_next_send() {
    let (mut g, conn) = online_game();
    push(&mut g, &conn, state(0, "playing", Some((1, 4, 0, set("3c 9d"), Some((set("8s"), 3)))), ""), 2 + GUARD);
    let p = at(&g, card("9d"));
    tap(&mut g, p);
    tap_play(&mut g);
    assert_eq!(g.online.as_ref().unwrap().sent, Some(4));
    let cases = [
        ("stale", Some(Refusal::NotYourTurn)),
        ("too_soon", None),
        ("must_include_lowest", None),
        ("does_not_beat", Some(Refusal::DoesNotBeat)),
        ("not_a_combination", Some(Refusal::NotACombination)),
        ("cannot_pass_lead", Some(Refusal::CannotPassLead)),
        ("no_finish_on_twos", Some(Refusal::NoFinishOnTwos)),
        ("bad_reaction", None),
        ("busy", Some(Refusal::NotYourTurn)),
        ("already", None),
        ("not_now", None),
    ];
    for (reason, note) in cases {
        g.note = None;
        g.wobble = 0.0;
        push(&mut g, &conn, format!("t=refused\nreason={reason}"), 1);
        assert_eq!(g.online.as_ref().unwrap().sent, None, "{reason}");
        assert_eq!(g.note.map(|n| n.0), note.map(Note::Refused), "{reason}");
        assert_eq!(g.wobble > 0.0, note.is_some(), "{reason}");
        let before = sent(&conn, "play").len();
        tap_play(&mut g);
        assert_eq!(sent(&conn, "play").len(), before + 1, "{reason}: sent again");
    }
}

#[test]
fn tl_f_25_the_auto_finish_choice_is_sent_again_on_a_new_connection() {
    crate::common::store_set("tl.auto", 2);
    let (mut g, conn) = online_game();
    conn.borrow_mut().status = Some(CStatus::Connected);
    let msg = state(0, "playing", Some((1, 4, 1, set("4h 5d"), None)), "");
    push(&mut g, &conn, msg.clone(), 1);
    assert_eq!(conn.borrow().sent, ["{\"t\":\"auto\",\"on\":false}"]);
    push(&mut g, &conn, msg.clone(), 1);
    assert_eq!(conn.borrow().sent.len(), 1, "not again on the same connection");
    conn.borrow_mut().status = Some(CStatus::Reconnecting);
    frames(&mut g, 2);
    conn.borrow_mut().status = Some(CStatus::Connected);
    push(&mut g, &conn, msg, 1);
    crate::common::store_set("tl.auto", 1);
    assert_eq!(sent(&conn, "auto"), ["{\"t\":\"auto\",\"on\":false}"; 2]);
}

#[test]
fn tl_f_m1_a_page_whose_first_state_is_the_results_shows_every_hand_until_the_next_deal() {
    let (mut g, conn) = online_game();
    let r = format!("result.n=1\n{}{}result.hands.0={}\nstartsIn=60000\n", units([-2, 1, 2, -1]), finish(&[2, 1, 3, 0]), set("7d 8d").0);
    push(&mut g, &conn, state(2, "results", None, &r), 1);
    assert_eq!(g.phase, Phase::Over);
    assert_eq!(g.table.hands, [CardSet::EMPTY, CardSet::EMPTY, set("7d 8d"), CardSet::EMPTY]);
    assert_eq!(g.table.finish, vec![0, 3, 1, 2]);
    assert_eq!(names(&g), [you(), "ECHO".into(), "VOLT".into(), "Lan".into()]);
    assert_eq!(totals(&g), [2, 1, -1, -2]);
    assert!(probe(&g).contains("\"place\":1"));
    let m = set("3s 4h 5d 6c 7s 8h 9d 10s Jc Qd Kh 2c 2d");
    push(&mut g, &conn, state(2, "playing", Some((2, 0, 2, m, None)), ""), 1);
    assert_eq!(g.phase, Phase::Deal);
    assert!(g.reveal.is_none() && g.banner.is_none() && g.pile.is_empty());
    assert_eq!(g.out_with, [CardSet::EMPTY; SEATS]);
    assert_eq!(g.table.hands[0], m);
    let mut seen = m;
    for l in 1..4 {
        assert_eq!(g.table.hands[l].len(), 13);
        assert!(seen.intersect(g.table.hands[l]).is_empty());
        seen = seen.union(g.table.hands[l]);
    }
    assert!(g.table.finish.is_empty());
    assert_eq!(g.table.cong, [false; SEATS]);
    frames(&mut g, (DEAL_TIME * 30.0) as usize + 3);
    assert_eq!(g.phase, Phase::Play);
    assert!(g.your_turn());
}

#[test]
fn tl_f_m2_the_footer_keeps_the_hand_s_rules_and_the_sheet_closes_at_the_deal() {
    let r = format!("result.n=1\n{}{}rules=21\nhandRules=23\nstartsIn=60000\n", lines("result.units", &[2, 1, -1, -2]), finish(&[0, 1, 2, 3]));
    let (mut g, conn) = online_game();
    push(&mut g, &conn, state(0, "results", None, &r), 1);
    assert_eq!(footer(&g), format!("{} · {}", rules_line(rules_of(23)), tr(S::TlUnits)));
    let hint = g.geo().hint.center();
    tap(&mut g, hint);
    assert!(g.online.as_ref().unwrap().rules_open);
    push(&mut g, &conn, state(0, "playing", Some((2, 0, 0, set("3s 4h 5d 6c 7s 8h 9d 10s Jc Qd Kh 2c 2d"), None)), "rules=21\n"), 1);
    assert!(!g.online.as_ref().unwrap().rules_open);

    let (mut g, conn) = online_game();
    push(&mut g, &conn, state(2, "results", None, &r), 1);
    tap(&mut g, hint);
    assert!(g.online.as_ref().unwrap().rules_open);
    tap(&mut g, card_ui::option_rects(lay(false).sheet, RULE_ROWS)[0].center());
    assert!(sent(&conn, "rules").is_empty() && sent(&conn, "setup").is_empty(), "{:?}", conn.borrow().sent);
}

#[test]
fn tl_f_m4_this_page_s_own_play_flies_from_where_it_is_drawn() {
    let (mut g, conn) = online_game();
    push(&mut g, &conn, state(0, "playing", Some((1, 5, 0, set("3c 5h 7s 9d Jc"), None)), ""), 2 + GUARD);
    g.order = ["Jc", "3c", "9d", "7s", "5h"].map(card).to_vec();
    let p = g.slots(5)[0] + vec2(0.0, -20.0);
    tap(&mut g, p);
    assert_eq!(g.selected, set("Jc"));
    let from = g.slots(5)[0] - vec2(0.0, g.lift(card("Jc")));
    tap_play(&mut g);
    assert_eq!(conn.borrow().sent, [ClientMsg::Play { cards: set("Jc").0, ply: 5 }.to_json()]);
    let mine = set("3c 5h 7s 9d");
    push(&mut g, &conn, state(0, "playing", Some((1, 6, 1, mine, Some((set("Jc"), 0)))), &last_move(0, Some(set("Jc")), -1, 0, false)), 1);
    assert_eq!(g.pile.last().unwrap().seat, 0);
    assert_eq!(g.pile.last().unwrap().cards, vec![(card("Jc"), from)]);
    let rest = ["3c", "9d", "7s", "5h"].map(card).to_vec();
    assert_eq!(g.hand_cards(), rest);
    push(&mut g, &conn, state(0, "playing", Some((1, 9, 2, mine, None)), ""), 1);
    assert_eq!(g.hand_cards(), rest);
    push(&mut g, &conn, state(0, "playing", Some((2, 0, 0, set("3s 4h 5d 6c 7s 8h 9d 10s Jc Qd Kh 2c 2d"), None)), ""), 1);
    assert!(g.order.is_empty());
    assert_eq!(g.sort_mode, 1);
}

#[test]
fn tl_f_m5_the_home_banner_and_played_for_you() {
    let a = state(0, "playing", Some((1, 8, 0, set("9h"), Some((set("3d"), 3)))), "seats.0.cards=1\n");
    let (mut g, conn) = online_game();
    push(&mut g, &conn, a.clone(), 1);
    assert_eq!(g.banner, None);
    push(&mut g, &conn, format!("{a}hand.auto=true\n"), 1);
    assert_eq!(g.banner.map(|b| b.0), Some(Banner::Home(0)));
    push(&mut g, &conn, format!("{a}hand.auto=true\n"), 10);
    let (b, age) = g.banner.unwrap();
    assert_eq!(b, Banner::Home(0));
    assert!((age - 10.0 / 30.0).abs() < 0.01, "{age}");

    let (mut g, conn) = online_game();
    push(&mut g, &conn, state(0, "playing", Some((1, 4, 1, set("3c 4c"), None)), ""), 1);
    let out = format!("seats.1.cards=0\nhand.finish.0=1\n{}last.auto=true\n", last_move(1, Some(set("Kd Ks")), -1, 1, true));
    push(&mut g, &conn, state(0, "playing", Some((1, 5, 2, set("3c 4c"), Some((set("Kd Ks"), 1)))), &out), 1);
    assert_eq!(g.banner.map(|b| b.0), Some(Banner::Home(1)));
    assert_eq!(g.pile.last().unwrap().seat, 1);
    assert_eq!(pile_cards(&g).last().unwrap(), &vec![card("Ks"), card("Kd")]);
    assert!(g.out_at[1] > 0.0);

    for (bot, note) in [(true, Some(Note::PlayedForYou)), (false, None)] {
        let (mut g, conn) = online_game();
        push(&mut g, &conn, state(0, "playing", Some((1, 5, 0, set("3c 4c 9d"), Some((set("8s"), 3)))), ""), 1);
        push(&mut g, &conn, state(0, "playing", Some((1, 6, 1, set("3c 4c"), Some((set("9d"), 0)))), &last_move(0, Some(set("9d")), -1, 0, bot)), 1);
        assert_eq!(g.note.map(|n| n.0), note, "bot={bot}");
    }
}

#[test]
fn tl_f_m5_another_seat_s_auto_finish_that_ends_the_hand_shows_home() {
    let (mut g, conn) = online_game();
    push(&mut g, &conn, state(2, "playing", Some((1, 30, 3, set("4h 5d"), Some((set("Qs"), 1)))), ""), 2);
    assert_eq!(g.banner, None);
    push(&mut g, &conn, state(2, "results", None, &end_of_hand(1, 31, "last.auto=true\n")), 2);
    assert_eq!(g.banner.map(|b| b.0), Some(Banner::Home(1)));
}

#[test]
fn a_play_made_while_a_won_round_slides_away_stays_on_the_pile() {
    let won = |g: &mut TienLen, conn: &Fake| {
        push(g, conn, state(2, "playing", Some((1, 29, 0, set("4h 5d"), Some((set("Qs"), 3)))), ""), 30);
        push(g, conn, state(2, "playing", Some((1, 30, 3, set("4h 5d"), None)), &last_move(0, None, 3, 0, false)), 24);
    };
    let (mut g, conn) = online_game();
    won(&mut g, &conn);
    push(&mut g, &conn, state(2, "results", None, &end_of_hand(1, 31, "")), 30);
    assert_eq!(pile_cards(&g), vec![vec![card("Kh")]]);
    assert_eq!(g.pile.last().unwrap().seat, 1);
    assert!(g.last_tagged());

    let (mut g, conn) = online_game();
    won(&mut g, &conn);
    push(&mut g, &conn, state(2, "playing", Some((1, 31, 0, set("4h 5d"), Some((set("Kh"), 3)))), &last_move(3, Some(set("Kh")), -1, 1, false)), 30);
    assert_eq!(pile_cards(&g), vec![vec![card("Kh")]], "mid-hand");
}

#[test]
fn a_hand_ended_by_a_play_that_also_wins_the_round_keeps_it_on_the_pile() {
    let (mut g, conn) = online_game();
    push(&mut g, &conn, state(2, "playing", Some((1, 30, 3, set("4h 5d"), Some((set("Qs"), 1)))), ""), 2);
    push(&mut g, &conn, state(2, "results", None, &end_of_hand(1, 31, "last.round=3\n")), 60);
    assert_eq!(pile_cards(&g).last(), Some(&vec![card("Kh")]));
    assert!(g.last_tagged());
}

#[test]
fn tl_f_m6_a_hand_ended_on_a_pass_keeps_the_final_trick() {
    let rules = rules_of(31);
    let mut t = cards::tien_len::Table::new_seated([set("Qd 5c"), CardSet::EMPTY, set("Ks 2h"), CardSet::EMPTY], [true, false, true, false], Some(2), rules);
    t.apply(2, Move::Play(set("Ks"))).unwrap();
    t.apply(0, Move::Pass).unwrap();
    assert!(t.is_over(), "the 2 cannot finish: seat 2 is stuck");
    assert_eq!(t.finish, vec![0, 2]);
    let b = t.breakdown().unwrap();
    assert_eq!((0..4).map(|s| b.total(s)).collect::<Vec<_>>(), [4, 0, -4, 0]);

    let (mut g, conn) = online_game();
    let two = "hand.seated=5\nseats.1.kind=empty\nseats.3.kind=empty\nseats.1.cards=0\nseats.3.cards=0\nrules=31\n";
    push(&mut g, &conn, state(0, "playing", Some((1, 20, 0, set("Qd 5c"), Some((set("Ks"), 2)))), &format!("{two}seats.0.cards=2\nseats.2.cards=1\n")), 2 + GUARD);
    let pass = g.geo().pass.center();
    tap(&mut g, pass);
    assert_eq!(conn.borrow().sent.last().unwrap(), &ClientMsg::Pass { ply: 20 }.to_json());
    let r = format!(
        "{two}handRules=31\nresult.n=1\nresult.plies=21\n{}result.units.0=4\nresult.units.1=0\nresult.units.2=-4\nresult.units.3=0\nresult.finish.0=0\nresult.finish.1=2\n\
         result.hands.0={}\nresult.hands.2={}\nresult.breakdown.places.0=2\nresult.breakdown.places.2=-2\nresult.breakdown.leftovers.0=2\nresult.breakdown.leftovers.2=-2\nresult.breakdown.stuck.2=true\n",
        last_move(0, None, 2, 0, false),
        set("Qd 5c").0,
        set("2h").0
    );
    push(&mut g, &conn, state(0, "results", None, &r), 2);
    frames(&mut g, 15);
    assert_eq!(g.phase, Phase::Over);
    assert_eq!(g.sweep, None);
    let last = g.pile.last().unwrap();
    assert_eq!((last.seat, pile_cards(&g).last().unwrap().clone()), (2, vec![card("Ks")]));
    assert!(last.age >= FLY);
    assert_eq!(g.seat_label(2), "Minh");
    assert_eq!(names(&g), [you(), "Minh".into()]);
    assert_eq!(totals(&g), [4, -4]);
    assert_eq!(rows(&g)[1].tag, Some(tr(S::TlStuckTag)));
    assert_eq!(g.table.hands[2], set("2h"));
}

#[test]
#[ignore = "bug B-TF-17: the results are scaled by the room's current points; the server sends no handPoints (server fix, then read it in src/tables.rs)"]
fn tl_f_m7_the_results_keep_the_points_the_hand_was_played_for() {
    let (mut g, conn) = online_game();
    let r = format!("result.n=1\n{}{}practice.points=50\nhandPoints=10\n", units([2, 1, -1, -2]), finish(&[0, 1, 2, 3]));
    push(&mut g, &conn, state(0, "results", None, &r), 2);
    assert_eq!(totals(&g), [20, 10, -10, -20]);
}

#[test]
fn tl_f_m11_coins_are_shown_with_each_player_s_name_in_finish_order() {
    let (mut g, conn) = online_game();
    let r = format!("seats.1.kind=human\nstake.on=true\nresult.n=1\n{}{}result.coins.0=20\nresult.coins.2=-10\n", lines("result.units", &[2, 1, -1, -2]), finish(&[0, 1, 2, 3]));
    push(&mut g, &conn, state(1, "results", None, &r), 1);
    let foot = footer(&g);
    let (lan, minh) = (foot.find("Lan +20"), foot.find("Minh −10"));
    assert!(lan.is_some() && minh.is_some() && lan < minh, "{foot}");
    assert!(!foot.contains("VOLT") && !foot.contains(&you()), "{foot}");
}

#[test]
fn tl_f_m12_the_turn_timer_counts_down_from_the_state() {
    let msg = |left: u32, total: u32| state(0, "playing", Some((1, 4, 1, set("3c 4c"), None)), &format!("hand.turnLeft={left}\nhand.turnTotal={total}\n"));
    let timer = |g: &TienLen| {
        let o = g.online.as_ref().unwrap();
        (o.timer, o.timer_total)
    };
    let (mut g, conn) = online_game();
    push(&mut g, &conn, msg(15000, 20000), 1);
    let (t, total) = timer(&g);
    assert!((t - (15.0 - 1.0 / 30.0)).abs() < 1e-3 && total == 20.0, "{t} {total}");
    frames(&mut g, 29);
    assert!((timer(&g).0 - 14.0).abs() < 1e-3, "{:?}", timer(&g));
    frames(&mut g, 600);
    assert_eq!(timer(&g).0, 0.0);
    push(&mut g, &conn, msg(20000, 20000), 1);
    assert!((timer(&g).0 - (20.0 - 1.0 / 30.0)).abs() < 1e-3, "{:?}", timer(&g));
    push(&mut g, &conn, msg(20000, 0), 1);
    assert_eq!(timer(&g).1, 0.1);
}

#[test]
fn tl_f_m13_an_aborted_hand_s_results_leave_no_hand_in_play() {
    let (mut g, conn) = online_game();
    push(&mut g, &conn, state(0, "playing", Some((1, 3, 0, set("3s 4s 9d"), Some((set("8s"), 1)))), ""), 2);
    assert!(g.your_turn());
    push(&mut g, &conn, state(0, "results", None, "result.n=1\nresult.plies=3\nresult.units.0=0\nresult.units.1=0\nresult.units.2=0\nresult.units.3=0\nresult.aborted=too_long\n"), 2);
    assert!(!g.your_turn());
    assert_eq!(g.table.trick, None);
    assert_ne!(g.phase, Phase::Play);
    assert!(g.reveal.is_none());
    assert!((1..4).all(|l| g.table.hands[l].is_empty()));
    let sort = g.geo().sort.center();
    g.update(1.0 / 30.0, &Input { pointer: sort, pointer_pressed: true, pointer_down: true, ..Input::default() });
    g.update(1.0 / 30.0, &Input { pointer: sort, ..Input::default() });
    assert!(g.order.is_empty());
}

fn results_a() -> String {
    let hands = [set("3s 4s"), CardSet::EMPTY, set("5d 6d"), FULL_DECK.minus(set("3s 4s 5d 6d")).iter().take(13).fold(CardSet::EMPTY, CardSet::with)];
    let mut extra = format!("result.n=1\nresult.plies=4\n{}{}result.breakdown.doubled=true\nresult.breakdown.cong.3=true\n", lines("result.units", &[-2, 12, -2, -8]), finish(&[1, 0, 2, 3]));
    extra += &hands_lines(hands);
    extra += &lines("result.breakdown.places", &[-2, 12, -2, -8]);
    extra + "tally.0.name=Lan\ntally.0.units=-2\ntally.0.seat=0\ntally.1.name=ECHO\ntally.1.units=12\ntally.1.seat=1\n"
}

#[test]
fn tl_s_m1_results_straight_after_results_rebuild_the_whole_reveal() {
    let (mut g, conn) = online_game();
    push(&mut g, &conn, state(0, "playing", Some((1, 3, 1, set("3s 4s"), Some((set("Qd"), 1)))), ""), 120);
    push(&mut g, &conn, state(0, "results", None, &results_a()), 2);
    assert_eq!(rows(&g)[0].total, 12);
    let d = set("3s 4c 5d 6h 7s 8c 9d 10h Js Qc Kd Ah 2s");
    let rest: Vec<Card> = FULL_DECK.minus(d).iter().collect();
    let chunk = |k: usize| CardSet::of(&rest[k * 13..k * 13 + 13]);
    let (b0, b1, b3) = (chunk(0), chunk(1), chunk(2));
    let extra_b = format!("result.n=2\nresult.plies=0\n{}{}result.instant.seat=2\n{}handRules=23\n", units([-2, -2, 6, -2]), finish(&[2, 3, 0, 1]), hands_lines([b0, b1, d, b3]));
    push(&mut g, &conn, state(0, "results", None, &extra_b), 2);
    assert_eq!(g.table.hands, [b0, b1, d, b3]);
    assert_eq!(g.table.finish, vec![2, 3, 0, 1]);
    assert_eq!(g.table.cong, [false; SEATS]);
    assert_eq!(rows(&g).len(), 4);
    assert_eq!((rows(&g)[0].place, rows(&g)[0].total), (1, 6));
    assert!(rows(&g)[1..].iter().all(|r| r.total == -2));
    assert!(g.pile.is_empty(), "hand 1's last play is not hand 2's: {:?}", pile_cards(&g));
    assert_eq!(g.phase, Phase::Over);
}

fn react(g: &mut TienLen, id: usize) {
    let cx = g.chat_ctx();
    if !g.online.as_ref().unwrap().chat.fun.sheet {
        tap(g, cx.fun_button.center());
    }
    tap(g, crate::chat::sheet_lay(&cx).reacts[id].center());
}

#[test]
fn sv_c_19_reactions_wait_for_the_gap_on_the_page() {
    let (mut g, conn) = online_game();
    push(&mut g, &conn, state(0, "playing", Some((1, 5, 1, set("4h 5d"), None)), ""), 1);
    react(&mut g, 5);
    assert_eq!(conn.borrow().sent.last().unwrap(), &ClientMsg::React { id: 5 }.to_json());
    react(&mut g, 3);
    assert_eq!(sent(&conn, "react").len(), 1, "{:?}", conn.borrow().sent);
    frames(&mut g, 92);
    react(&mut g, 3);
    assert_eq!(sent(&conn, "react"), [ClientMsg::React { id: 5 }.to_json(), ClientMsg::React { id: 3 }.to_json()]);
}

#[test]
fn tl_s_m1_results_of_another_hand_ended_on_a_pass_drop_the_old_pile() {
    let (mut g, conn) = online_game();
    push(&mut g, &conn, state(0, "playing", Some((1, 3, 1, set("3s 4s"), Some((set("Qd"), 1)))), ""), 120);
    push(&mut g, &conn, state(0, "results", None, &results_a()), 2);
    let extra_b = format!("result.n=2\nresult.plies=9\n{}{}{}", last_move(1, None, 2, 0, false), units([-2, -2, 6, -2]), finish(&[2, 3, 0, 1]));
    push(&mut g, &conn, state(0, "results", None, &extra_b), 2);
    assert!(g.pile.is_empty(), "{:?}", pile_cards(&g));
}

#[test]
fn tl_f_m11_long_names_keep_the_coin_line_short_on_a_phone() {
    let long = "ABCDEFGHIJKLMNOP";
    let mut r = format!("stake.on=true\nresult.n=1\n{}{}", lines("result.units", &[2, 1, -1, -2]), finish(&[0, 1, 2, 3]));
    for s in 0..4 {
        r += &format!("seats.{s}.kind=human\nseats.{s}.name={long}{s}\nresult.coins.{s}={}\n", [-100, 100, -100, 100][s]);
    }
    for portrait in [false, true] {
        let (mut g, conn) = online_game();
        g.layout(portrait);
        push(&mut g, &conn, state(1, "results", None, &format!("you=-1\nwaiting=-1\nhost=false\n{r}")), 1);
        let foot = footer(&g);
        assert_eq!(foot.matches("ABCDEF ").count(), 4, "{foot}");
        assert_eq!(foot.contains(tr(S::TlStakeThisHand)), !portrait, "{foot}");
        if portrait {
            assert!(foot.chars().count() <= 55, "{} characters: {foot}", foot.chars().count());
        }
    }
}

#[test]
fn tl_f_m3_the_probe_lists_the_out_with_plays_drawn_by_server_seat() {
    let (mut g, conn) = online_game();
    push(&mut g, &conn, state(2, "results", None, &end_of_hand(1, 31, "")), 2);
    let p = probe(&g);
    assert!(p.contains(&format!("\"out_with\":[{},0,0,{}]", set("2s 2h").0, set("Kh").0)), "{p}");
}
