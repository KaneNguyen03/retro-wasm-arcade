use super::*;
use crate::tables::fake::FakeConn;
use std::{cell::RefCell, rc::Rc};

fn net_game(portrait: bool) -> (Poker, Rc<RefCell<FakeConn>>) {
    let conn = Rc::new(RefCell::new(FakeConn::default()));
    conn.borrow_mut().status = Some(tables::Status::Connected);
    let mut g = Poker::new();
    g.layout(portrait);
    let mut net = Net::new();
    net.conn = Box::new(conn.clone());
    g.net = Some(net);
    (g, conn)
}

fn six(phase: &str, kinds: [&str; 6], host: bool, code: &str) -> String {
    let mut s = format!("t=state\ngame=poker\nphase={phase}\nyou=0\ncode={code}\nhost={host}\nchips=1000\nblind=20\nhand.n=1\nhand.ply=6\n");
    if phase != "results" {
        s = s.replace("hand.n=1\nhand.ply=6\n", "");
    }
    for (i, k) in kinds.iter().enumerate() {
        s += &format!("seats.{i}.kind={k}\nseats.{i}.name={}\nseats.{i}.level={}\n", if *k == "bot" { "ECHO" } else { "Lan" }, i % 2);
    }
    s
}

const KINDS: [&str; 6] = ["human", "empty", "bot", "empty", "empty", "bot"];

fn push(g: &mut Poker, conn: &Rc<RefCell<FakeConn>>, state: String) {
    conn.borrow_mut().inbox.push(state);
    g.update(0.0, &Input::default());
}

fn has(g: &Poker, a: Action) -> bool {
    g.buttons().iter().any(|b| b.action == a && b.enabled)
}

fn setups(conn: &Rc<RefCell<FakeConn>>) -> usize {
    conn.borrow().sent.iter().filter(|m| m.contains("setup")).count()
}

#[test]
fn sv_t_m4_the_poker_host_goes_back_to_the_setup_from_the_results() {
    for portrait in [true, false] {
        let (mut g, conn) = net_game(portrait);
        push(&mut g, &conn, six("results", KINDS, true, "ABCDEFGH"));
        let sz = if portrait { vec2(390.0, 844.0) } else { vec2(844.0, 390.0) };
        assert!(g.layout_fluid(sz, Default::default()));
        assert!(has(&g, Action::Setup), "{portrait}: SETUP on the host's results");
        assert!(has(&g, Action::Again), "{portrait}: PLAY AGAIN stays");
        let b = g.buttons();
        for x in &b {
            assert!(x.rect.x >= 0.0 && x.rect.y >= 0.0 && x.rect.right() <= sz.x && x.rect.bottom() <= sz.y, "{portrait} {:?}", x.action);
            if matches!(x.action, Action::Setup | Action::Again) {
                assert!(x.rect.w >= 44.0 && x.rect.h >= 44.0, "{portrait} {:?}", x.action);
            }
            for y in &b {
                assert!(x.action == y.action || !x.rect.overlaps(&y.rect), "{portrait}: {:?} over {:?}", x.action, y.action);
            }
        }
        g.click(Action::Setup);
        g.click(Action::Setup);
        assert_eq!(conn.borrow().sent.iter().filter(|m| m.contains("setup")).cloned().collect::<Vec<_>>(), ["{\"t\":\"setup\"}"]);
        assert!(!has(&g, Action::Setup), "{portrait}: sent once, then greyed");
        push(&mut g, &conn, six("waiting", KINDS, true, "ABCDEFGH"));
        assert!(has(&g, Action::SeatAdd(1)) && has(&g, Action::SeatLevel(2)) && has(&g, Action::SeatOff(5)) && has(&g, Action::ChipsMore), "{portrait}: the seat setup");
        assert!(!has(&g, Action::Setup));
    }
    for (host, code) in [(false, "ABCDEFGH"), (true, "")] {
        let (mut g, conn) = net_game(true);
        push(&mut g, &conn, six("results", KINDS, host, code));
        assert!(!g.buttons().iter().any(|b| b.action == Action::Setup), "host {host}, code {code:?}");
        g.click(Action::Setup);
        assert_eq!(setups(&conn), 0, "host {host}, code {code:?}");
    }
}

#[test]
fn sv_t_m4_a_refused_setup_can_be_asked_again() {
    let (mut g, conn) = net_game(true);
    push(&mut g, &conn, six("results", KINDS, true, "ABCDEFGH"));
    g.click(Action::Setup);
    push(&mut g, &conn, "t=refused\nreason=not_host".into());
    assert!(has(&g, Action::Setup));
    g.click(Action::Setup);
    assert_eq!(setups(&conn), 2);
}

#[test]
fn sv_t_m4_setup_waits_for_the_connection() {
    let (mut g, conn) = net_game(true);
    push(&mut g, &conn, six("results", KINDS, true, "ABCDEFGH"));
    conn.borrow_mut().status = Some(tables::Status::Reconnecting);
    assert!(!has(&g, Action::Setup), "greyed while the connection is down");
    g.click(Action::Setup);
    assert_eq!(setups(&conn), 0);
    conn.borrow_mut().status = Some(tables::Status::Connected);
    assert!(has(&g, Action::Setup));
    g.click(Action::Setup);
    assert_eq!(setups(&conn), 1);
}
