use super::*;
use crate::tables::{Answer, Asked, Join, JsConn, Start, Status as Link};
use proto::{Fields, QuaysView};

pub(super) struct Net {
    pub conn: JsConn,
    pub table: Option<TableView>,
    pub hand: u32,
    pub left: f32,
    pub error: Option<String>,
    pub waiting: f32,
    pub notice: Option<(String, f32)>,
    age: f32,
    asked: Option<Asked>,
}

impl Net {
    pub fn new(start: Start) -> Self {
        let mut conn = JsConn::new();
        let mut asked = None;
        match start {
            Start::Create => conn.join(Join::Create, "lantern_quays:standard"),
            Start::Ask => asked = Some(conn.ask_quays()),
            Start::Room(c) => conn.join(Join::Code, &format!("lantern_quays:{c}")),
            Start::Table(t) => conn.join(Join::Resume, &t),
        }
        Self {
            conn,
            table: None,
            hand: 0,
            left: 0.0,
            error: None,
            waiting: 0.0,
            notice: None,
            age: 0.0,
            asked,
        }
    }

    pub fn asked_done(&self) -> bool {
        self.asked.is_none()
    }
    pub fn connected(&self) -> bool {
        self.conn.status() == Link::Connected && self.conn.current() && self.error.is_none()
    }

    pub fn ready(&self) -> bool {
        self.connected() && self.waiting <= 0.0
    }

    pub fn send(&mut self, msg: ClientMsg) {
        if self.ready() {
            self.conn.send(msg);
            self.waiting = 3.0;
        }
    }

    pub fn seat(&self, add: bool) -> Option<u8> {
        let kind = if add { SeatKind::Empty } else { SeatKind::Bot };
        let seats = &self.table.as_ref()?.seats;
        let ok = |s: &proto::SeatView| s.kind == kind && s.next.is_none();
        if add {
            seats.iter().position(ok)
        } else {
            seats.iter().rposition(ok)
        }
        .map(|i| i as u8)
    }
}

impl LanternQuays {
    pub(super) fn answered(&mut self, answer: Answer) {
        let Some(n) = &mut self.net else { return };
        n.asked = None;
        match answer {
            Answer::Cancelled => self.leave(),
            Answer::Invalid => {
                n.error = Some("bad_code".into());
                self.changed();
            }
            Answer::Joined => {}
        }
    }

    pub(super) fn leave(&mut self) {
        if let Some(n) = self.net.take() {
            if n.conn.current() {
                let mut conn = n.conn;
                conn.leave();
            }
        }
        self.board = None;
        self.guide = false;
        self.assets = false;
        self.last = None;
        self.moving = 0.0;
        self.fx.clear();
        self.changed();
    }

    pub(super) fn poll(&mut self, dt: f32) {
        let Some(n) = self.net.as_mut() else { return };
        n.age += dt;
        n.left = (n.left - dt).max(0.0);
        n.waiting = (n.waiting - dt).max(0.0);
        if let Some((_, age)) = &mut n.notice {
            *age -= dt;
            if *age <= 0.0 {
                n.notice = None;
            }
        }
        if let Some(t) = n.table.as_mut().and_then(|v| v.starts_in.as_mut()) {
            *t = (*t - dt).max(0.0);
        }
        if n.error.is_some() {
            return;
        }
        if let Some(asked) = &n.asked {
            if let Some(answer) = asked.answer(&n.conn, n.age) {
                self.answered(answer);
            }
            return;
        }
        if !n.conn.current() || tables::came_to_nothing(&n.conn, n.age) {
            return self.leave();
        }
        if n.conn.status() == Link::Failed {
            self.guide = false;
            self.assets = false;
            n.error = Some(n.conn.error());
            self.changed();
            return;
        }
        if !n.connected() {
            n.waiting = 0.0;
            self.press.cancel();
            return;
        }
        let mut latest = None;
        while let Some(msg) = n.conn.next() {
            let f = Fields::parse(&msg);
            match f.str("t") {
                Some("state") => {
                    let Some(view) = QuaysView::from_fields(&f) else {
                        self.guide = false;
                        self.assets = false;
                        n.error = Some("bad_state".into());
                        self.changed();
                        return;
                    };
                    latest = Some(view);
                }
                Some("refused" | "error") => {
                    n.waiting = 0.0;
                    let code = f.str("reason").or_else(|| f.str("code")).unwrap_or("");
                    if !tables::harmless_refusal(code.into()) {
                        n.notice = Some((code.to_string(), 3.0));
                    }
                }
                _ => {}
            }
        }
        if let Some(view) = latest {
            self.receive(view);
        }
    }

    pub(super) fn receive(&mut self, view: QuaysView) {
        let Some(n) = &mut self.net else { return };
        let before = n.table.as_ref();
        let setup = before.is_none_or(|t| {
            t.phase != view.table.phase
                || t.host != view.table.host
                || t.you != view.table.you
                || (t.phase != Phase::Playing && t.seats != view.table.seats)
        });
        if view.table.phase == Phase::Results {
            self.guide = false;
        }
        n.table = Some(view.table);
        let Some(hand) = view.hand else {
            n.hand = 0;
            n.waiting = 0.0;
            self.board = None;
            self.assets = false;
            self.last = None;
            self.moving = 0.0;
            self.fx.clear();
            if setup {
                self.changed();
            }
            return;
        };
        let timed_out = n
            .table
            .as_ref()
            .is_some_and(|t| t.phase == Phase::Results);
        let Some((mut b, last)) = Game::replay(hand.seated, &hand.rolls, &hand.choices) else {
            self.guide = false;
            self.assets = false;
            n.error = Some("bad_state".into());
            self.changed();
            return;
        };
        if timed_out && !b.over() {
            b.close();
        }
        n.left = hand.turn_left;
        self.remaining = hand.match_left;
        if n.hand == hand.n && self.board.as_ref() == Some(&b) {
            if setup {
                self.changed();
            }
            return;
        }
        let advance = n.hand == hand.n
            && self
                .board
                .as_ref()
                .is_some_and(|old| old.plies() + 1 == b.plies());
        let ended = b.over()
            && n.hand == hand.n
            && self.board.as_ref().is_some_and(|old| !old.over());
        n.hand = hand.n;
        n.waiting = 0.0;
        n.notice = None;
        self.board = Some(b);
        self.pick = 0;
        self.map = false;
        self.assets = false;
        self.changed();
        self.stage = 0.0;
        if let Some(r) = last.filter(|_| advance) {
            self.moved(r);
        } else {
            self.moving = 0.0;
            self.last = last;
            self.fx.clear();
            if ended {
                self.celebrate();
            }
        }
    }
}
