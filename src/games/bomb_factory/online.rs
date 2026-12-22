use super::lockstep::Lockstep;
use super::*;
use crate::tables::{self, Answer, Asked, Conn, Join, JsConn, Start, Status as Link};
use proto::{arena_code, ArenaInput, ArenaRoomMsg, ArenaStart, ArenaTick, Fields};

const START_WAIT: f32 = 5.0;
const TICKS_LOST: f32 = 10.0;
const END_LOST: f32 = 15.0;
const MOST_TICKS: usize = 200;
const SLOTS: [&str; SEATS] = ["slot_0", "slot_1", "slot_2", "slot_3"];
const WAITING_MOST: u8 = 9;

thread_local! {
    static START: std::cell::RefCell<Option<Start>> = const { std::cell::RefCell::new(None) };
}

/// Opens a Bomb Factory room on `start` when the game next starts.
pub fn open_online(start: Start) {
    START.with(|s| *s.borrow_mut() = Some(start));
}

pub(super) fn take_start() -> Option<Start> {
    START.with(|s| s.borrow_mut().take())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Screen {
    Chooser,
    Friends,
    Connecting,
    Failed,
    Waiting,
    Round,
}

pub(super) struct Room {
    code: String,
    host: bool,
    you: u8,
    seats: Vec<(u8, String)>,
}

struct Round {
    lock: Lockstep,
    players: u8,
    quiet: f32,
    over: Option<f32>,
    lost: bool,
}

pub(super) struct Net {
    conn: Box<dyn Conn>,
    join: Option<(Join, String)>,
    asked: Option<Asked>,
    age: f32,
    dropped: bool,
    room: Option<Room>,
    error: Option<String>,
    line: Option<S>,
    bots: u8,
    start_wait: f32,
    closed: bool,
    round: Option<Round>,
    out_of_step: bool,
    between: u8,
}

pub(super) fn refusal(code: &str) -> &'static str {
    match code {
        "daily_limit" | "arena_off" | "not_found" => tr(S::BfNotOpen),
        "playing" => tr(S::BfPlaying),
        "room_full" => tr(S::TlErrFull),
        "bad_code" => tr(S::QBadCode),
        "seat_lost" => tr(S::TlErrClosed),
        _ => tables::error_text(code),
    }
}

impl Net {
    pub(super) fn new(start: Start, mut conn: Box<dyn Conn>) -> Net {
        let (join, asked) = match start {
            Start::Create => (Some((Join::Create, "bomb_factory:".to_string())), None),
            Start::Ask => (None, Some(Asked::arena(conn.as_mut()))),
            Start::Room(code) | Start::Table(code) => (Some((Join::Code, format!("bomb_factory:{code}"))), None),
        };
        if let Some((how, arg)) = &join {
            conn.join(*how, arg);
        }
        Net { conn, join, asked, age: 0.0, dropped: false, room: None, error: None, line: None, bots: 0, start_wait: 0.0, closed: false, round: None, out_of_step: false, between: 0 }
    }

    fn people(&self) -> u8 {
        self.room.as_ref().map_or(0, |r| r.seats.len() as u8)
    }

    fn can_start(&self) -> bool {
        let seats = self.people() + self.bots;
        let free = self.round.as_ref().is_none_or(|r| r.lost) && self.between < WAITING_MOST;
        self.room.as_ref().is_some_and(|r| r.host) && (2..=SEATS as u8).contains(&seats) && self.start_wait <= 0.0 && !self.closed && free
    }

    fn send(&mut self, msg: Option<ArenaInput>) {
        if let Some(msg) = msg {
            let mut json = String::new();
            msg.write_json(&mut json);
            self.conn.send_raw(&json);
        }
    }

    fn retry(&mut self) {
        (self.error, self.age, self.between) = (None, 0.0, 0);
        match (&self.room, &self.join) {
            (Some(room), _) => self.join = Some((Join::Code, format!("bomb_factory:{}", room.code))),
            (None, None) => self.asked = Some(Asked::arena(self.conn.as_mut())),
            _ => {}
        }
        if let Some((how, arg)) = &self.join {
            self.conn.join(*how, arg);
        }
    }
}

impl BombFactory {
    pub(super) fn start_online(&mut self, start: Start) {
        self.close();
        self.net = Some(Net::new(start, Box::new(JsConn::new())));
    }

    pub(super) fn close(&mut self) {
        if let Some(mut n) = self.net.take() {
            if n.conn.current() {
                n.conn.leave();
            }
        }
        (self.friends, self.phase, self.me) = (false, Phase::Choose, 0);
        self.names.clear();
        self.prepare();
    }

    pub(super) fn screen(&self) -> Screen {
        let Some(n) = &self.net else { return if self.friends { Screen::Friends } else { Screen::Chooser } };
        match (&n.error, &n.room, &n.round) {
            (Some(_), _, _) => Screen::Failed,
            _ if n.asked.is_some() => Screen::Connecting,
            (_, _, Some(r)) if !r.lost => Screen::Round,
            (_, Some(_), _) => Screen::Waiting,
            _ => Screen::Connecting,
        }
    }

    fn rows(&self) -> [Rect; 3] {
        let r = self.setup_rects();
        let step = (r[5].y - r[0].y) / 2.0;
        [0.0, 1.0, 2.0].map(|i| Rect::new(r[5].x, r[0].y + step * i, r[5].w, r[5].h))
    }

    pub(super) fn halves(&self, r: Rect) -> [Rect; 2] {
        let gap = 9.0 * self.setup_unit();
        let w = (r.w - gap) / 2.0;
        [Rect::new(r.x, r.y, w, r.h), Rect::new(r.x + w + gap, r.y, w, r.h)]
    }

    pub(super) fn online_targets(&self, out: &mut Vec<(&'static str, Rect)>) {
        let [a, b, c] = self.rows();
        let [c0, c1] = self.halves(c);
        match self.screen() {
            Screen::Chooser | Screen::Round => {}
            Screen::Friends => out.extend([("create", a), ("code", b), ("back", c)]),
            Screen::Connecting => out.push(("cancel", c)),
            Screen::Failed => out.extend([("retry", c0), ("back", c1)]),
            Screen::Waiting => {
                let gap = 9.0 * self.setup_unit();
                let w = (b.w - 3.0 * gap) / SEATS as f32;
                if !self.places_shown() {
                    out.push(("share", self.halves(a)[1]));
                }
                out.extend(SLOTS.iter().zip(0..).map(|(name, i)| (*name, Rect::new(b.x + i as f32 * (w + gap), b.y, w, b.h))));
                out.extend([("leave", c0), ("start", c1)]);
            }
        }
    }

    pub(super) fn update_online(&mut self, dt: f32, input: &Input) {
        self.taps.feed(dt, input.pointer, input.pointer_pressed, input.pointer_down);
        let mut targets = Vec::new();
        self.online_targets(&mut targets);
        let tapped = targets.iter().find(|(_, r)| self.taps.tapped(*r)).map(|t| t.0);
        match (self.screen(), tapped) {
            (Screen::Friends, Some("create")) => self.start_online(Start::Create),
            (Screen::Friends, Some("code")) => self.start_online(Start::Ask),
            (Screen::Friends, Some("back")) | (Screen::Connecting, Some("cancel")) | (Screen::Failed | Screen::Waiting, Some("back" | "leave")) => self.close(),
            (Screen::Failed, Some("retry")) => self.net.as_mut().map_or((), Net::retry),
            (Screen::Waiting, Some("share")) => self.net.as_mut().map_or((), |n| n.conn.share()),
            (Screen::Waiting, tapped) => self.wait_room(tapped, input.action_pressed),
            (Screen::Round, _) if self.phase == Phase::Play => self.steer(input),
            (Screen::Round, _) => self.wait += dt,
            _ => {}
        }
        self.poll(dt);
    }

    fn wait_room(&mut self, tapped: Option<&str>, action: bool) {
        let Some(n) = self.net.as_mut() else { return };
        if let Some(slot) = SLOTS.iter().position(|s| Some(*s) == tapped) {
            let (people, host) = (usize::from(n.people()), n.room.as_ref().is_some_and(|r| r.host));
            match slot.checked_sub(people) {
                Some(b) if host && b < usize::from(n.bots) => n.bots -= 1,
                Some(_) if host => n.bots = (n.bots + 1).min(SEATS as u8 - n.people()),
                _ => {}
            }
        } else if (tapped == Some("start") || action) && n.can_start() {
            let mut json = String::new();
            ArenaStart { bots: n.bots }.write_json(&mut json);
            n.conn.send_raw(&json);
            (n.start_wait, n.line, n.between) = (START_WAIT, None, n.between + 1);
        }
    }

    fn poll(&mut self, dt: f32) {
        let Some(mut n) = self.net.take() else { return };
        n.age += dt;
        n.start_wait -= dt;
        let keep = n.error.is_some() || self.read(&mut n, dt);
        self.net = Some(n);
        if !keep {
            self.close();
        }
    }

    fn read(&mut self, n: &mut Net, dt: f32) -> bool {
        if let Some(asked) = &n.asked {
            match asked.answer(n.conn.as_ref(), n.age) {
                Some(Answer::Cancelled) => return false,
                Some(Answer::Invalid) => n.error = Some("bad_code".into()),
                Some(Answer::Joined) => n.asked = None,
                None => {}
            }
            return true;
        }
        if !n.conn.current() || tables::came_to_nothing(n.conn.as_ref(), n.age) {
            return false;
        }
        match n.conn.status() {
            Link::Failed => {
                (n.error, n.round, self.phase) = (Some(n.conn.error()), None, Phase::Choose);
                return true;
            }
            Link::Reconnecting => n.dropped = true,
            Link::Connected if n.dropped => (n.dropped, n.round, n.between, self.phase) = (false, None, 0, Phase::Choose),
            _ => {}
        }
        if n.conn.status() != Link::Connected {
            return true;
        }
        let mut batch = Vec::new();
        let mut ticks = 0;
        while let Some(text) = n.conn.next() {
            let tick = Fields::parse(&text).str("t") == Some("tick");
            batch.push(text);
            ticks += usize::from(tick);
            if ticks == MOST_TICKS {
                break;
            }
        }
        let capped = ticks == MOST_TICKS;
        let mut stepped = 0;
        for (i, text) in batch.iter().enumerate() {
            let live = i + 1 == batch.len() && !capped;
            let f = Fields::parse(text);
            if f.str("t") == Some("tick") {
                stepped += 1;
                if let Some(tick) = ArenaTick::from_fields(&f) {
                    self.step(n, &tick, live, stepped + 2 <= ticks);
                }
            } else if let Some(msg) = ArenaRoomMsg::from_fields(&f) {
                self.take(n, msg, live);
            }
        }
        if let Some(r) = n.round.as_mut() {
            r.quiet += dt;
            match r.over.as_mut() {
                Some(over) => {
                    *over += dt;
                    if *over > END_LOST {
                        self.ended(n, None);
                    }
                }
                None if r.quiet > TICKS_LOST && !r.lost => (r.lost, n.line, self.phase) = (true, Some(S::BfRoundLost), Phase::Choose),
                None => {}
            }
        }
        true
    }

    fn step(&mut self, n: &mut Net, tick: &ArenaTick, live: bool, quiet: bool) {
        let Some(r) = n.round.as_mut() else { return };
        let before = self.arena.tick;
        let mut events = std::mem::take(&mut self.events);
        events.clear();
        let code = arena_code(self.dir, self.held(), self.plant);
        let sent = r.lock.tick(&mut self.arena, tick, code, live, &mut events);
        if self.arena.tick > before {
            if r.lost {
                n.line = None;
            }
            (r.quiet, r.lost, self.phase) = (0.0, false, Phase::Play);
            self.plant &= !live;
            self.stepped_through(&events, quiet);
        }
        self.events = events;
        n.send(sent);
    }

    fn take(&mut self, n: &mut Net, msg: ArenaRoomMsg, live: bool) {
        match msg {
            ArenaRoomMsg::Room { code, host, you, seats, .. } => {
                n.bots = n.bots.min(SEATS as u8 - seats.len() as u8);
                n.room = Some(Room { code, host, you, seats });
            }
            ArenaRoomMsg::Count { ms, players, index } => {
                self.prepare();
                self.arena = Arena::new(&ASSEMBLY_HALL, players);
                self.starts = self.arena.seats.map(|p| (p.x / TILE, p.y / TILE));
                self.me = index;
                let people = n.room.as_ref().map_or(&[][..], |r| &r.seats[..]);
                let named = |s: &(u8, String)| if s.1.is_empty() { tr(S::TlGuest).to_string() } else { s.1.clone() };
                self.names = (0..usize::from(players)).map(|p| people.get(p).map_or(table_ui::ROBOT_NAMES[p + 1].to_string(), named)).collect();
                (self.phase, self.wait) = (Phase::Count, (COUNT_SECONDS - ms as f32 / 1000.0).max(0.0));
                n.round = Some(Round { lock: Lockstep::new(), players, quiet: 0.0, over: None, lost: false });
                (n.start_wait, n.line, n.out_of_step, n.between) = (0.0, None, false, 0);
            }
            ArenaRoomMsg::Step { .. } => n.out_of_step = true,
            ArenaRoomMsg::Refused { reason } => {
                n.start_wait = 0.0;
                n.closed |= reason == "daily_limit";
                n.line = Some(match reason.as_str() {
                    "daily_limit" => S::BfNotOpen,
                    "busy" => S::TlErrTableBusy,
                    _ => S::TlErrOther,
                });
            }
            ArenaRoomMsg::Over { ticks } => {
                if let Some(r) = n.round.as_mut() {
                    r.over = Some(0.0);
                    let end = r.lock.over(&self.arena, ticks, live);
                    n.send(end);
                }
            }
            ArenaRoomMsg::Void => self.ended(n, None),
            ArenaRoomMsg::End { ranks } => self.ended(n, Some(ranks)),
        }
    }

    fn ended(&mut self, n: &mut Net, ranks: Option<Vec<u8>>) {
        let players = n.round.take().map_or(0, |r| usize::from(r.players));
        self.ranks = [0; SEATS];
        match ranks.filter(|r| r.len() == players) {
            Some(ranks) => {
                self.ranks[..players].copy_from_slice(&ranks);
                n.line = None;
            }
            None => n.line = Some(S::BfVoid),
        }
        self.phase = Phase::Choose;
    }

    fn places_shown(&self) -> bool {
        self.ranks.iter().any(|r| *r > 0)
    }

    pub(super) fn draw_online(&self, t: f32) {
        let screen = self.screen();
        let u = self.setup_unit();
        let size = ui::size::LABEL * u;
        let n = self.net.as_ref();
        let line_y = self.rows()[2].bottom() + 6.0 * u + size;
        let mut line = n.and_then(|n| n.line).map(tr);
        if n.is_some_and(|n| n.conn.status() == Link::Reconnecting) {
            let forms = tr(S::TlReconnecting);
            line = Some(if screen == Screen::Round { forms } else { forms.rsplit('\n').next().unwrap_or(forms) });
        } else if screen == Screen::Round && n.is_some_and(|n| n.out_of_step) {
            line = Some(tr(S::BfOutOfStep));
        }
        if screen == Screen::Round {
            if let Some(text) = line {
                art::rect(0.0, FIELD.y - 12.0 * u - size * 1.2, FIELD.x, size * 1.7, alpha(DARK, STRIP));
                kit::label(text, FIELD.x / 2.0, FIELD.y - 12.0 * u, size, FIELD.x - 24.0 * u, size, PAL.text_hi, 0.5);
            }
            return;
        }
        art::rect(0.0, 0.0, FIELD.x, FIELD.y, alpha(DARK, 0.6));
        let [a, b, c] = self.rows();
        kit::surface(Rect::new(a.x - 12.0 * u, a.y - 12.0 * u, a.w + 24.0 * u, line_y - a.y + 24.0 * u), 14.0 * u, PAL.s1, PAL.line);
        let mut targets = Vec::new();
        self.online_targets(&mut targets);
        let button = |name: &str, text: &str, kind: kit::Kind, on: bool| {
            if let Some((_, r)) = targets.iter().find(|(t, _)| *t == name) {
                kit::button(*r, text, kind, on, self.taps.depth(*r), u);
            }
        };
        let say = |text: &str, r: Rect| kit::label(text, r.center().x, r.center().y + size * 0.36, size, r.w, 12.0 * u, PAL.text_hi, 0.5);
        match screen {
            Screen::Friends => {
                button("create", tr(S::LbCreate), kit::Kind::Primary, true);
                button("code", tr(S::LbCode), kit::Kind::Secondary, true);
                button("back", tr(S::TlBack), kit::Kind::Secondary, true);
            }
            Screen::Connecting => {
                say(tr(S::TlConnecting), b);
                button("cancel", tr(S::TlCancel), kit::Kind::Secondary, true);
            }
            Screen::Failed => {
                say(n.and_then(|n| n.error.as_deref()).map_or("", refusal), b);
                button("retry", tr(S::LoadRetry), kit::Kind::Primary, true);
                button("back", tr(S::TlBack), kit::Kind::Secondary, true);
            }
            Screen::Waiting => {
                let Some(n) = n else { return };
                let room = n.room.as_ref();
                if !self.places_shown() {
                    let code = room.map_or("", |r| r.code.as_str());
                    kit::label(&format!("{} {code}\n{code}", tr(S::TlRoomCode)), a.x, a.center().y + size * 0.36, size, a.w / 2.0, size, PAL.text_hi, 0.0);
                    button("share", tr(S::TlShare), kit::Kind::Secondary, true);
                }
                let (people, host) = (room.map_or(&[][..], |r| &r.seats[..]), room.is_some_and(|r| r.host));
                for (i, name) in SLOTS.iter().enumerate() {
                    let text = match (people.get(i), i.checked_sub(people.len())) {
                        (Some((_, nick)), _) if nick.is_empty() => tr(S::TlGuest),
                        (Some((_, nick)), _) => nick.as_str(),
                        (None, Some(b)) if b < usize::from(n.bots) => table_ui::ROBOT_NAMES[i + 1],
                        _ if host => "+",
                        _ => "",
                    };
                    let mine = people.get(i).is_some_and(|s| room.is_some_and(|r| r.you == s.0));
                    if let (true, Some((_, r))) = (mine, targets.iter().find(|(t, _)| t == name)) {
                        kit::armed(*r, u);
                    }
                    button(name, text, kit::Kind::Secondary, host && i >= people.len());
                }
                button("leave", tr(S::TlLeave), kit::Kind::Secondary, true);
                button("start", tr(S::TlStart), kit::Kind::Primary, n.can_start());
                if line.is_none() && !room.is_some_and(|r| r.host) {
                    line = Some(tr(S::TlWaitingHost));
                } else if line.is_none() && n.people() + n.bots < 2 {
                    line = Some(tr(S::TlNeedTwo));
                }
                if self.places_shown() {
                    self.draw_places(self.px.get().max(1.0), t);
                }
            }
            Screen::Chooser | Screen::Round => {}
        }
        if let Some(text) = line {
            kit::label(text, c.center().x, line_y, size, c.w + 20.0 * u, 12.0 * u, PAL.text_mid, 0.5);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tables::fake::FakeConn;
    use std::{cell::RefCell, rc::Rc};

    type Fake = Rc<RefCell<FakeConn>>;

    fn fields(json: &str) -> String {
        fn text(s: &mut &str) -> String {
            let end = s[1..].find('"').unwrap() + 1;
            let v = s[1..end].to_string();
            *s = &s[end + 1..];
            v
        }
        fn value(s: &mut &str, key: &str, out: &mut Vec<String>) {
            let nested = |k: &str| if key.is_empty() { k.to_string() } else { format!("{key}.{k}") };
            let (open, close) = match s.as_bytes()[0] {
                b'"' => return out.push(format!("{key}={}", text(s))),
                b'{' => ('{', '}'),
                b'[' => ('[', ']'),
                _ => {
                    let end = s.find([',', '}', ']']).unwrap();
                    out.push(format!("{key}={}", &s[..end]));
                    *s = &s[end..];
                    return;
                }
            };
            *s = s.strip_prefix(open).unwrap();
            for i in 0.. {
                if let Some(rest) = s.strip_prefix(close) {
                    *s = rest;
                    return;
                }
                *s = s.strip_prefix(',').unwrap_or(s);
                let k = if open == '{' { let k = text(s); *s = &s[1..]; k } else { i.to_string() };
                value(s, &nested(&k), out);
            }
        }
        let (mut s, mut out) = (json, Vec::new());
        value(&mut s, "", &mut out);
        out.join("\n")
    }

    fn room(start: Start) -> (BombFactory, Fake) {
        let conn: Fake = Rc::new(RefCell::new(FakeConn::default()));
        let mut game = BombFactory::new();
        game.rooms = true;
        game.net = Some(Net::new(start, Box::new(conn.clone())));
        conn.borrow_mut().status = Some(Link::Connected);
        (game, conn)
    }

    fn say(conn: &Fake, msg: ArenaRoomMsg) {
        let mut json = String::new();
        msg.write_json(&mut json);
        conn.borrow_mut().inbox.push(fields(&json));
    }

    fn ticks(conn: &Fake, ticks: &[ArenaTick]) {
        for t in ticks {
            let mut json = String::new();
            t.write_json(&mut json);
            conn.borrow_mut().inbox.push(fields(&json));
        }
    }

    fn seated(host: bool, you: u8, seats: &[(u8, &str)]) -> ArenaRoomMsg {
        ArenaRoomMsg::Room { code: "ABCD2345".into(), host, you, seats: seats.iter().map(|(s, n)| (*s, n.to_string())).collect(), playing: false }
    }

    fn frames(game: &mut BombFactory, n: usize) {
        for _ in 0..n {
            game.update(0.05, &Input::default());
        }
    }

    fn tap(game: &mut BombFactory, name: &str) {
        let mut targets = Vec::new();
        game.targets(&mut targets);
        let at = targets.iter().find(|t| t.0 == name).unwrap_or_else(|| panic!("no {name} in {targets:?}")).1.center();
        game.update(0.02, &Input { pointer: at, pointer_pressed: true, pointer_down: true, ..Input::default() });
        game.update(0.02, &Input { pointer: at, ..Input::default() });
    }

    fn sent(conn: &Fake) -> Vec<String> {
        conn.borrow().sent.clone()
    }

    fn line(game: &BombFactory) -> Option<S> {
        game.net.as_ref().and_then(|n| n.line)
    }

    fn whole_round(players: u8) -> (Vec<ArenaTick>, u64) {
        let (mut arena, mut lock) = (Arena::new(&ASSEMBLY_HALL, players), Lockstep::new());
        let mut all = Vec::new();
        while !arena.over {
            let tick = ArenaTick { tick: arena.tick, codes: [0; SEATS], random: arena.tick.wrapping_mul(2_654_435_761) };
            lock.tick(&mut arena, &tick, 0, false, &mut Vec::new());
            all.push(tick);
        }
        (all, arena.hash())
    }

    fn counted(game: &mut BombFactory, conn: &Fake, players: u8, index: u8) {
        say(conn, seated(true, 0, &[(0, "Lan"), (2, "Mai")]));
        say(conn, ArenaRoomMsg::Count { ms: 3000, players, index });
        frames(game, 1);
    }

    #[test]
    fn a_host_adds_a_bot_and_starts_once_and_start_waits_for_count_refused_or_5_seconds() {
        let (mut game, conn) = room(Start::Create);
        assert_eq!(conn.borrow().joins, [(Join::Create, "bomb_factory:".to_string())]);
        say(&conn, seated(true, 0, &[(0, "Lan")]));
        frames(&mut game, 1);
        tap(&mut game, "start");
        assert_eq!((game.screen(), sent(&conn).len()), (Screen::Waiting, 0), "alone and no bot: no start");
        say(&conn, seated(true, 0, &[(0, "Lan"), (1, "Mai")]));
        frames(&mut game, 1);
        tap(&mut game, "slot_2");
        tap(&mut game, "start");
        tap(&mut game, "start");
        frames(&mut game, 90);
        tap(&mut game, "start");
        assert_eq!(sent(&conn), [r#"{"t":"start","bots":1}"#], "once, and nothing more before 5 s");
        frames(&mut game, 12);
        tap(&mut game, "start");
        say(&conn, ArenaRoomMsg::Refused { reason: "busy".into() });
        frames(&mut game, 1);
        game.update(0.05, &Input { action_pressed: true, ..Input::default() });
        say(&conn, ArenaRoomMsg::Count { ms: 3000, players: 3, index: 0 });
        frames(&mut game, 1);
        game.update(0.05, &Input { action_pressed: true, ..Input::default() });
        assert_eq!(sent(&conn).len(), 3, "after 5 s, after refused (the pad's button), never once the round counts");
        assert_eq!((game.screen(), game.phase, line(&game)), (Screen::Round, Phase::Count, None));
        say(&conn, ArenaRoomMsg::End { ranks: vec![1, 2, 3] });
        frames(&mut game, 1);
        assert!(game.net.as_ref().unwrap().can_start(), "a round that ends within 5 s of its start: Start again at once");
    }

    #[test]
    fn a_plant_is_one_tick_s_code_on_the_live_tick_after_the_press() {
        let (mut game, conn) = room(Start::Create);
        let all = whole_round(2).0;
        counted(&mut game, &conn, 2, 0);
        for (n, tick) in all[..4].iter().enumerate() {
            ticks(&conn, std::slice::from_ref(tick));
            game.update(0.05, &Input { action_pressed: n == 1, ..Input::default() });
        }
        assert_eq!(sent(&conn), [r#"{"t":"in","i":"00250000"}"#]);
    }

    #[test]
    fn only_the_host_starts_and_only_with_two_to_four_seats() {
        let (mut game, conn) = room(Start::Create);
        for (host, people, bots, ok) in [(false, 2, 0, false), (true, 1, 0, false), (true, 1, 1, true), (true, 2, 2, true), (true, 4, 0, true), (true, 4, 1, true)] {
            let seats: Vec<(u8, &str)> = (0..people).map(|s| (s, "P")).collect();
            say(&conn, seated(host, 0, &seats));
            frames(&mut game, 1);
            let n = game.net.as_mut().unwrap();
            n.bots = bots;
            n.bots = n.bots.min(SEATS as u8 - n.people());
            assert_eq!(n.can_start(), ok, "host {host}, {people} people, {bots} bots");
        }
    }

    #[test]
    fn a_whole_round_steps_the_room_s_ticks_sends_the_end_message_and_takes_the_places_from_end() {
        let (mut game, conn) = room(Start::Room("ABCD2345".into()));
        let (all, hash) = whole_round(3);
        counted(&mut game, &conn, 3, 1);
        assert_eq!((game.phase, game.me, game.arena.players, game.name_of(0), game.name_of(2)), (Phase::Count, 1, 3, "Lan", table_ui::ROBOT_NAMES[3]));
        ticks(&conn, &all);
        say(&conn, ArenaRoomMsg::Over { ticks: all.len() as u32 });
        frames(&mut game, 1);
        assert_eq!((game.phase, game.arena.tick), (Phase::Play, 200), "200 ticks an update");
        frames(&mut game, all.len() / 200 + 1);
        let n = all.len() as u32;
        assert_eq!(sent(&conn), [format!(r#"{{"t":"in","i":"","k":{n},"h":"{hash:016x}"}}"#)], "caught up: nothing but the end message, once");
        say(&conn, ArenaRoomMsg::End { ranks: vec![3, 1, 2] });
        frames(&mut game, 1);
        assert_eq!((game.screen(), game.ranks, line(&game)), (Screen::Waiting, [3, 1, 2, 0], None), "the room's places, whatever the page's own arena said");
        assert_eq!((game.status(), game.score(), game.ranked(), game.live_while_paused()), (Status::Running, 0, false, true), "no run online");
    }

    #[test]
    fn an_end_of_the_wrong_length_a_void_or_no_end_for_15_seconds_is_void() {
        for end in [Some(ArenaRoomMsg::End { ranks: vec![1, 2] }), Some(ArenaRoomMsg::Void), None] {
            let (mut game, conn) = room(Start::Create);
            counted(&mut game, &conn, 3, 0);
            ticks(&conn, &whole_round(3).0[..5]);
            say(&conn, ArenaRoomMsg::Over { ticks: 5 });
            frames(&mut game, 1);
            match end {
                Some(msg) => say(&conn, msg),
                None => frames(&mut game, 300),
            }
            frames(&mut game, 1);
            assert_eq!((game.screen(), game.ranks, line(&game)), (Screen::Waiting, [0; SEATS], Some(S::BfVoid)));
        }
    }

    #[test]
    fn out_of_step_shows_a_line_and_play_goes_on() {
        let (mut game, conn) = room(Start::Create);
        let all = whole_round(2).0;
        counted(&mut game, &conn, 2, 0);
        ticks(&conn, &all[..100]);
        say(&conn, ArenaRoomMsg::Step { tick: 100 });
        ticks(&conn, &all[100..101]);
        frames(&mut game, 1);
        assert_eq!((game.screen(), game.arena.tick, game.net.as_ref().unwrap().out_of_step), (Screen::Round, 101, true));
    }

    #[test]
    fn ten_seconds_without_a_tick_is_a_lost_round_until_a_tick_that_fits() {
        let (mut game, conn) = room(Start::Create);
        let all = whole_round(2).0;
        counted(&mut game, &conn, 2, 0);
        ticks(&conn, &all[..10]);
        frames(&mut game, 1);
        let before = sent(&conn).len();
        frames(&mut game, 201);
        assert_eq!((game.screen(), line(&game), sent(&conn).len(), game.net.as_ref().unwrap().can_start()), (Screen::Waiting, Some(S::BfRoundLost), before, true));
        ticks(&conn, &all[20..21]);
        frames(&mut game, 1);
        assert_eq!(game.screen(), Screen::Waiting, "a tick that does not fit");
        ticks(&conn, &all[10..11]);
        frames(&mut game, 1);
        assert_eq!((game.screen(), line(&game), game.arena.tick), (Screen::Round, None, 11));
    }

    #[test]
    fn refused_daily_limit_keeps_start_off_and_any_other_word_enables_it() {
        for (reason, said, on) in [("daily_limit", S::BfNotOpen, false), ("busy", S::TlErrTableBusy, true), ("bad_request", S::TlErrOther, true)] {
            let (mut game, conn) = room(Start::Create);
            say(&conn, seated(true, 0, &[(0, "Lan"), (1, "Mai")]));
            frames(&mut game, 1);
            tap(&mut game, "start");
            say(&conn, ArenaRoomMsg::Refused { reason: reason.into() });
            frames(&mut game, 120);
            assert_eq!((line(&game), game.net.as_ref().unwrap().can_start()), (Some(said), on), "{reason}");
        }
    }

    #[test]
    fn a_refused_join_says_why_try_again_repeats_it_and_back_leaves() {
        for (code, said) in [("daily_limit", S::BfNotOpen), ("arena_off", S::BfNotOpen), ("playing", S::BfPlaying), ("seat_lost", S::TlErrClosed), ("room_full", S::TlErrFull)] {
            let (mut game, conn) = room(Start::Room("WXYZ6789".into()));
            {
                let mut c = conn.borrow_mut();
                (c.status, c.error) = (Some(Link::Failed), code.into());
            }
            frames(&mut game, 1);
            assert_eq!((game.screen(), refusal(code)), (Screen::Failed, tr(said)), "{code}");
            tap(&mut game, "retry");
            assert_eq!(conn.borrow().joins, vec![(Join::Code, "bomb_factory:WXYZ6789".to_string()); 2]);
            conn.borrow_mut().status = Some(Link::Failed);
            frames(&mut game, 1);
            tap(&mut game, "back");
            assert_eq!((game.screen(), conn.borrow().left), (Screen::Chooser, true));
        }
        let conn: Fake = Rc::new(RefCell::new(FakeConn { code: Some("ABCD234".into()), ..FakeConn::default() }));
        let mut game = BombFactory::new();
        game.net = Some(Net::new(Start::Ask, Box::new(conn.clone())));
        frames(&mut game, 1);
        assert_eq!((game.screen(), game.net.as_ref().and_then(|n| n.error.as_deref()).map(refusal)), (Screen::Failed, Some(tr(S::QBadCode))), "seven letters: the code's own line");
    }

    #[test]
    fn a_host_sends_at_most_nine_messages_between_two_rounds() {
        let (mut game, conn) = room(Start::Create);
        say(&conn, seated(true, 0, &[(0, "Lan"), (1, "Mai")]));
        frames(&mut game, 1);
        for _ in 0..12 {
            tap(&mut game, "start");
            say(&conn, ArenaRoomMsg::Refused { reason: "busy".into() });
            frames(&mut game, 1);
        }
        assert_eq!((sent(&conn).len(), game.net.as_ref().unwrap().can_start()), (9, false), "the room closes the tenth past nine with 4008");
        say(&conn, ArenaRoomMsg::Count { ms: 3000, players: 2, index: 0 });
        say(&conn, ArenaRoomMsg::Void);
        frames(&mut game, 1);
        assert!(game.net.as_ref().unwrap().can_start(), "a round begun counts again from nought");
    }

    #[test]
    fn left_is_the_chooser_and_connected_again_after_a_drop_is_the_waiting_room() {
        let (mut game, conn) = room(Start::Create);
        counted(&mut game, &conn, 2, 0);
        conn.borrow_mut().status = Some(Link::Reconnecting);
        frames(&mut game, 1);
        conn.borrow_mut().status = Some(Link::Connected);
        frames(&mut game, 1);
        assert_eq!((game.screen(), game.phase), (Screen::Waiting, Phase::Choose));
        conn.borrow_mut().status = Some(Link::Left);
        frames(&mut game, 12);
        assert_eq!(game.screen(), Screen::Chooser);
    }

    #[test]
    fn leaving_for_the_lobby_closes_the_room_and_sends_nothing() {
        let (mut game, conn) = room(Start::Create);
        counted(&mut game, &conn, 2, 0);
        game.left();
        assert_eq!((game.net.is_none(), conn.borrow().left, sent(&conn).len()), (true, true, 0));
    }

    #[test]
    fn without_the_flag_no_friends_button_and_every_room_target_is_44_px_on_a_small_phone() {
        let mut game = BombFactory::new();
        let names = |game: &BombFactory| {
            let mut targets = Vec::new();
            game.targets(&mut targets);
            targets
        };
        assert!(names(&game).iter().all(|t| t.0 != "friends"), "no flag: the chooser as before");
        game.rooms = true;
        tap(&mut game, "friends");
        assert_eq!(game.screen(), Screen::Friends);
        let (mut waiting, conn) = room(Start::Create);
        say(&conn, seated(true, 0, &[(0, "Lan")]));
        frames(&mut waiting, 1);
        let (mut failed, conn) = room(Start::Create);
        conn.borrow_mut().status = Some(Link::Failed);
        frames(&mut failed, 1);
        let (connecting, _) = room(Start::Create);
        for game in [&game, &waiting, &failed, &connecting] {
            game.px.set(FIELD.x / 300.0);
            let targets = names(game);
            assert!(!targets.is_empty() && targets.iter().all(|(_, r)| r.w * 300.0 / FIELD.x >= 44.0 && r.h * 300.0 / FIELD.x >= 44.0), "{:?}: {targets:?}", game.screen());
        }
    }
}
