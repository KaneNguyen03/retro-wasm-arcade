use super::lockstep::Lockstep;
use super::*;
use crate::tables::{self, Answer, Asked, Conn, Join, JsConn, Start, Status as Link};
use proto::{arena_code, ArenaAnimal, ArenaInput, ArenaPick, ArenaRoomMsg, ArenaStart, ArenaTick, Fields};

const START_WAIT: f32 = 5.0;
const TICKS_LOST: f64 = 10.0;
const END_LOST: f32 = 15.0;
const MOST_TICKS: usize = 200;
const PING_QUIET: u32 = 2 * proto::ARENA_SEND_WINDOW as u32;
const PINGS_KEPT: usize = 8;
const PING_LASTS: f64 = 10.0;
const PING_GAP: std::ops::RangeInclusive<f64> = 0.025..=0.1;
const SLOTS: [&str; SEATS] = ["slot_0", "slot_1", "slot_2", "slot_3"];
const WAITING_MOST: u8 = 9;
const ANIMAL_WAIT: f32 = 1.5;
const REJOINS: u8 = 2;
const REJOIN_GAP: f64 = 10.0;
const ROUND_SECONDS: f64 = (ROUND_TICKS / TICKS_PER_SECOND) as f64;
const PICK_WAIT: f32 = 2.0;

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
pub(super) enum Exit {
    Retry,
    Back,
    Create,
    Code,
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
    animals: Vec<u8>,
    map: u8,
}

#[derive(Default)]
struct Ping {
    waiting: Option<(f64, u8)>,
    heard: f64,
    quiet: u32,
    taken: Vec<(f64, f64, f64)>,
}

impl Ping {
    fn sent(&mut self, now: f64, first: u8) {
        self.waiting = (self.quiet >= PING_QUIET).then_some((now, first));
        self.quiet = 0;
    }

    fn heard(&mut self, now: f64, mine: u8) {
        self.taken.retain(|t| now - t.2 <= PING_LASTS);
        if let Some((at, _)) = self.waiting.filter(|w| w.1 == mine) {
            self.waiting = None;
            if PING_GAP.contains(&(now - self.heard)) {
                self.taken.push(((self.heard - at).max(0.0), now - at, now));
                let old = self.taken.len().saturating_sub(PINGS_KEPT);
                self.taken.drain(..old);
            }
        }
        (self.heard, self.quiet) = (now, self.quiet.saturating_add(1));
    }

    fn ms(&self) -> Option<(u32, u32)> {
        let middle = self.taken.len() / 2;
        let under = |most: f64| self.taken.iter().filter(|t| t.1 < most).count();
        let upto = |most: f64| self.taken.iter().filter(|t| t.1 <= most).count();
        let &(least, most, _) = self.taken.iter().find(|t| under(t.1) <= middle && upto(t.1) > middle)?;
        let ms = |seconds: f64| (seconds * 1000.0).round() as u32;
        Some((ms(least) / 10 * 10, ms(most).div_ceil(10) * 10))
    }
}

struct Round {
    ping: Ping,
    lock: Lockstep,
    players: u8,
    people: u8,
    heard: f64,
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
    settled: f32,
    typed: bool,
    rejoin: Option<(f64, u8)>,
    ends: f64,
    promoted: Option<Vec<(u8, String)>>,
    pending: Option<(u8, f32)>,
    clock: fn() -> f64,
}

pub(super) fn refusal(code: &str, fresh: bool) -> (&'static str, Exit) {
    let (said, exit) = match code {
        "daily_limit" => (S::BfDailyLimit, Exit::Back),
        "arena_off" | "not_found" => (S::BfNotOpen, Exit::Back),
        "4002" => (S::BfIdle, Exit::Retry),
        "unknown_room" if fresh => return (tables::error_text(code), Exit::Code),
        "unknown_room" => (S::BfRoomGone, Exit::Create),
        "room_full" => (S::BfFull, Exit::Retry),
        "playing" => (S::BfPlaying, Exit::Retry),
        "busy" => (S::BfBusy, Exit::Retry),
        "seat_lost" => (S::BfClosed, Exit::Create),
        "4001" => (S::BfOtherTab, Exit::Retry),
        "key_revoked" => (S::BfSignedOut, Exit::Retry),
        "4003" => (S::BfSeatClosed, Exit::Retry),
        "4005" => (S::BfNoRounds, Exit::Back),
        "bad_code" => (S::BfBadCode, Exit::Code),
        "old_page" => (S::BfOldPage, Exit::Back),
        "rate_limited" => (S::BfTooMany, Exit::Back),
        "no_name" => (S::BfNoName, Exit::Retry),
        "too_many_tables" | "too_many_rooms" => return (tables::error_text(code), Exit::Back),
        _ => return (tables::error_text(code), Exit::Retry),
    };
    (tr(said), exit)
}

pub(super) fn squeeze(name: &str, fits: impl Fn(&str) -> bool) -> String {
    let chars: Vec<char> = name.chars().collect();
    (0..chars.len().max(1))
        .map(|gone| {
            let keep = chars.len() - gone;
            let (head, tail) = (keep.div_ceil(2), keep / 2);
            let shown: String = chars[..head].iter().chain(['…'].iter().filter(|_| gone > 0)).chain(&chars[chars.len() - tail..]).collect();
            shown
        })
        .find(|s| fits(s))
        .unwrap_or_default()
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
        let typed = asked.is_some();
        Net { conn, join, asked, age: 0.0, dropped: false, room: None, error: None, line: None, bots: 0, start_wait: 0.0, closed: false, round: None, out_of_step: false, between: 0, settled: ANIMAL_WAIT, typed, rejoin: None, ends: 0.0, promoted: None, pending: None, clock: macroquad::miniquad::date::now }
    }

    fn people(&self) -> u8 {
        self.room.as_ref().map_or(0, |r| r.seats.len() as u8)
    }

    fn mine(&self) -> Option<usize> {
        self.room.as_ref().and_then(|r| r.seats.iter().position(|s| s.0 == r.you))
    }

    fn my_animal(&self) -> Option<u8> {
        self.mine().and_then(|i| self.room.as_ref()?.animals.get(i).copied())
    }

    fn zoo(&self) -> Vec<u8> {
        let mut animals = self.room.as_ref().map_or(Vec::new(), |r| r.animals.clone());
        for _ in 0..self.bots {
            animals.push((0..SEATS as u8).find(|a| !animals.contains(a)).unwrap_or(0));
        }
        animals
    }

    fn tell_animal(&mut self, pet: u8) -> bool {
        let has = self.my_animal();
        let free = self.round.as_ref().is_none_or(|r| r.lost) && self.between + 1 < WAITING_MOST && !self.closed;
        let tells = has.is_some_and(|animal| animal != pet) && free && self.conn.status() == Link::Connected;
        if tells {
            let mut json = String::new();
            ArenaAnimal { id: pet }.write_json(&mut json);
            self.conn.send_raw(&json);
            (self.between, self.settled) = (self.between + 1, 0.0);
        }
        tells
    }

    fn can_start(&self) -> bool {
        let seats = self.people() + self.bots;
        let free = self.round.as_ref().is_none_or(|r| r.lost) && self.between < WAITING_MOST;
        self.room.as_ref().is_some_and(|r| r.host) && (2..=SEATS as u8).contains(&seats) && self.start_wait <= 0.0 && !self.closed && free
    }

    pub(super) fn shown_map(&self) -> u8 {
        self.room.as_ref().map_or(0, |r| r.map)
    }

    fn can_pick(&self) -> bool {
        let free = self.round.as_ref().is_none_or(|r| r.lost) && self.between + 1 < WAITING_MOST && self.pending.is_none_or(|p| self.age - p.1 > PICK_WAIT);
        self.room.as_ref().is_some_and(|r| r.host) && self.start_wait <= 0.0 && !self.closed && free
    }

    fn send(&mut self, msg: Option<ArenaInput>) {
        if let Some(msg) = msg {
            let mut json = String::new();
            msg.write_json(&mut json);
            self.conn.send_raw(&json);
        }
    }

    fn fresh(&self) -> bool {
        self.typed && self.room.is_none()
    }

    fn retry(&mut self) {
        let code = self.error.take().unwrap_or_default();
        (self.age, self.between) = (0.0, 0);
        match &self.room {
            Some(room) => self.join = Some((Join::Code, format!("bomb_factory:{}", room.code))),
            None if self.join.is_none() || (self.typed && refusal(&code, true).1 == Exit::Code) => {
                self.asked = Some(Asked::arena(self.conn.as_mut()));
                return;
            }
            None => {}
        }
        if let Some((how, arg)) = &self.join {
            self.conn.join(*how, arg);
        }
    }

    fn now(&self) -> f64 {
        (self.clock)()
    }

    fn sit_again(&mut self) {
        if let (Some(room), Some((at, joins))) = (&self.room, self.rejoin) {
            if self.now() >= at && joins < REJOINS {
                self.rejoin = Some((self.now() + REJOIN_GAP, joins + 1));
                self.conn.join(Join::Code, &format!("bomb_factory:{}", room.code));
            }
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
        (self.friends, self.phase, self.me, self.picking) = (false, Phase::Choose, 0, false);
        self.names.clear();
        self.prepare();
    }

    pub(super) fn screen(&self) -> Screen {
        let Some(n) = &self.net else { return if self.friends { Screen::Friends } else { Screen::Chooser } };
        match (&n.error, &n.room, &n.round) {
            (Some(_), _, _) => Screen::Failed,
            _ if n.asked.is_some() || n.rejoin.is_some() => Screen::Connecting,
            (_, _, Some(r)) if !r.lost => Screen::Round,
            (_, Some(_), _) => Screen::Waiting,
            _ => Screen::Connecting,
        }
    }

    fn rows(&self) -> [Rect; 4] {
        let r = self.setup_rects();
        let step = (r[6].y - r[0].y) / 3.0;
        [0.0, 1.0, 2.0, 3.0].map(|i| Rect::new(r[6].x, r[0].y + step * i, r[6].w, r[6].h))
    }

    fn foot(&self) -> Rect {
        self.rows()[if self.screen() == Screen::Waiting { 3 } else { 2 }]
    }

    pub(super) fn halves(&self, r: Rect) -> [Rect; 2] {
        let gap = 9.0 * self.setup_unit();
        let w = (r.w - gap) / 2.0;
        [Rect::new(r.x, r.y, w, r.h), Rect::new(r.x + w + gap, r.y, w, r.h)]
    }

    pub(super) fn online_targets(&self, out: &mut Vec<(&'static str, Rect)>) {
        let [a, b, m, _] = self.rows();
        let c = self.foot();
        let [c0, c1] = self.halves(c);
        match self.screen() {
            Screen::Chooser | Screen::Round => {}
            Screen::Friends => out.extend([("create", a), ("code", b), ("back", c)]),
            Screen::Connecting => out.push(("cancel", c)),
            Screen::Failed => match self.net.as_ref().map(|n| refusal(n.error.as_deref().unwrap_or(""), n.fresh()).1) {
                Some(Exit::Back) => out.push(("back", c)),
                Some(Exit::Create) => out.extend([("create", c0), ("back", c1)]),
                _ => out.extend([("retry", c0), ("back", c1)]),
            },
            Screen::Waiting => {
                let gap = 9.0 * self.setup_unit();
                let w = (b.w - 3.0 * gap) / SEATS as f32;
                out.push(("share", self.halves(a)[1]));
                out.extend(SLOTS.iter().zip(0..).map(|(name, i)| (*name, Rect::new(b.x + i as f32 * (w + gap), b.y, w, b.h))));
                let [back, next] = self.halves(m);
                match self.net.as_ref().and_then(|n| n.room.as_ref()).is_some_and(|r| r.host) {
                    true => out.extend([("map_back", back), ("map", next), ("leave", c0), ("start", c1)]),
                    false => out.push(("leave", c)),
                }
            }
        }
    }

    pub(super) fn room_animal(&self) -> Option<u8> {
        self.net.as_ref().and_then(Net::my_animal)
    }

    pub(super) fn my_colour(&self) -> u8 {
        self.net.as_ref().and_then(Net::mine).map_or(0, |i| i as u8)
    }

    pub(super) fn update_online(&mut self, dt: f32, input: &Input) {
        if self.picking && self.screen() == Screen::Waiting {
            if let (Some(pet), Some(n)) = (self.pick_animal(dt, input), self.net.as_mut()) {
                n.tell_animal(pet);
            }
            return self.poll(dt);
        }
        self.picking = false;
        self.taps.feed(dt, input.pointer, input.pointer_pressed, input.pointer_down);
        let mut targets = Vec::new();
        self.online_targets(&mut targets);
        let tapped = targets.iter().find(|(_, r)| self.taps.tapped(*r)).map(|t| t.0);
        match (self.screen(), tapped) {
            (Screen::Friends | Screen::Failed, Some("create")) => self.start_online(Start::Create),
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
                None if n.mine() == Some(slot) => (self.picking, self.cursor) = (true, n.my_animal().unwrap_or(0)),
                Some(b) if host && b < usize::from(n.bots) => n.bots -= 1,
                Some(_) if host => n.bots = (n.bots + 1).min(SEATS as u8 - n.people()),
                _ => {}
            }
        } else if let Some(step) = tapped.and_then(|t| [("map_back", RANDOM), ("map", 1)].into_iter().find(|s| s.0 == t)).map(|s| s.1) {
            if n.can_pick() && n.conn.status() == Link::Connected {
                let map = (n.shown_map() + step) % (RANDOM + 1);
                let mut json = String::new();
                ArenaPick { map }.write_json(&mut json);
                n.conn.send_raw(&json);
                (n.between, n.pending) = (n.between + 1, Some((map, n.age)));
                sound::play(Sfx::Select);
            }
        } else if tapped == Some("start") || action {
            n.promoted = None;
            if n.can_start() && n.conn.status() == Link::Connected {
                let mut json = String::new();
                ArenaStart { bots: n.bots }.write_json(&mut json);
                n.conn.send_raw(&json);
                (n.start_wait, n.line, n.between) = (START_WAIT, None, n.between + 1);
                if tapped == Some("start") {
                    crate::device::turn(true);
                }
            }
        }
    }

    fn poll(&mut self, dt: f32) {
        let Some(mut n) = self.net.take() else { return };
        n.age += dt;
        n.start_wait -= dt;
        n.settled += dt;
        let keep = n.error.is_some() || self.read(&mut n, dt);
        if let Some(pet) = self.pet.filter(|_| keep && !self.picking && n.settled >= ANIMAL_WAIT) {
            n.tell_animal(pet);
        }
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
                Some(Answer::Joined) => (n.asked, n.join) = (None, Some((Join::Again, String::new()))),
                None => {}
            }
            return true;
        }
        if !n.conn.current() || tables::came_to_nothing(n.conn.as_ref(), n.age) {
            return false;
        }
        match n.conn.status() {
            Link::Failed => {
                let code = n.conn.error();
                let mine = n.rejoin.is_some_and(|r| r.1 < REJOINS) || (n.round.is_some() && n.now() < n.ends);
                if code == "playing" && mine {
                    n.rejoin = n.rejoin.or(Some((n.ends, 0)));
                    n.sit_again();
                } else {
                    (n.error, n.rejoin) = (Some(code), None);
                }
                (n.round, self.phase) = (None, Phase::Choose);
                return true;
            }
            Link::Reconnecting => n.dropped = true,
            Link::Connected if n.dropped || n.rejoin.is_some() => (n.dropped, n.round, n.between, n.rejoin, n.pending, self.phase) = (false, None, 0, None, None, Phase::Choose),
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
        let now = n.now();
        if let Some(r) = n.round.as_mut() {
            r.heard = r.heard.min(now);
            match r.over.as_mut() {
                Some(over) => {
                    *over += dt;
                    if *over > END_LOST {
                        self.ended(n, None);
                    }
                }
                None if now - r.heard > TICKS_LOST && !r.lost => (r.lost, n.line, self.phase) = (true, Some(S::BfRoundLost), Phase::Choose),
                None => {}
            }
        }
        true
    }

    fn step(&mut self, n: &mut Net, tick: &ArenaTick, live: bool, quiet: bool) {
        let now = n.now();
        let Some(r) = n.round.as_mut() else { return };
        let (before, from) = (self.arena.tick, self.arena.seats);
        let mut events = std::mem::take(&mut self.events);
        events.clear();
        self.aim();
        let code = arena_code(self.dir, self.held(), self.plant);
        let sent = r.lock.tick(&mut self.arena, tick, code, live, &mut events);
        if self.arena.tick > before {
            r.ping.heard(now, tick.codes[usize::from(self.me) % SEATS]);
            if let Some(codes) = sent.as_ref().and_then(|m| m.codes) {
                r.ping.sent(now, codes[0]);
            }
            if r.lost {
                n.line = None;
            }
            (r.heard, r.lost, self.phase) = (now, false, Phase::Play);
            self.plant &= !live;
            self.lag_behind(&from, 0.0);
            self.stepped_through(&from, &events, quiet);
        }
        self.events = events;
        n.send(sent);
    }

    fn take(&mut self, n: &mut Net, msg: ArenaRoomMsg, live: bool) {
        match msg {
            ArenaRoomMsg::Room { code, host, you, seats, map, .. } => {
                let animals: Vec<u8> = seats.iter().map(|s| s.2).collect();
                let seats: Vec<(u8, String)> = seats.into_iter().map(|s| (s.0, s.1)).collect();
                let guest = n.room.as_ref().is_some_and(|r| !r.host);
                let kept = n.promoted.as_ref().is_some_and(|at| *at == seats || n.round.is_some());
                n.promoted = (host && (kept || guest)).then(|| seats.clone());
                n.bots = n.bots.min(SEATS as u8 - seats.len() as u8);
                n.pending = n.pending.filter(|p| p.0 != map);
                if let Some(board) = MAPS.get(usize::from(map)).filter(|_| n.round.is_none() && self.map != map) {
                    (self.map, self.arena, self.lag) = (map, Arena::new(board, self.arena.players), [Vec2::ZERO; SEATS]);
                    self.starts = self.arena.seats.map(|p| (p.x / TILE, p.y / TILE));
                }
                n.room = Some(Room { code, host, you, seats, animals, map });
            }
            ArenaRoomMsg::Count { ms, players, index, map, animals } => {
                self.prepare();
                self.map = map;
                self.animals = std::array::from_fn(|seat| animals.get(seat).copied().unwrap_or(0));
                self.arena = Arena::of(MAPS.get(usize::from(map)).unwrap_or(&ASSEMBLY_HALL), &animals);
                self.starts = self.arena.seats.map(|p| (p.x / TILE, p.y / TILE));
                self.me = index;
                let people = n.room.as_ref().map_or(&[][..], |r| &r.seats[..]);
                let named = |s: &(u8, String)| if s.1.is_empty() { tr(S::TlGuest).to_string() } else { s.1.clone() };
                self.names = (0..usize::from(players)).map(|p| people.get(p).map_or_else(|| seat_name(self.animals[p % SEATS]).to_string(), named)).collect();
                (self.phase, self.wait) = (Phase::Count, (COUNT_SECONDS - ms as f32 / 1000.0).max(0.0));
                n.round = Some(Round { ping: Ping::default(), lock: Lockstep::new(), players, people: people.len() as u8, heard: n.now(), over: None, lost: false });
                (n.start_wait, n.line, n.out_of_step, n.between) = (0.0, None, false, 0);
                n.ends = n.now() + f64::from(ms) / 1000.0 + ROUND_SECONDS + 5.0;
                (n.promoted, n.pending) = (None, None);
            }
            ArenaRoomMsg::Step { .. } => n.out_of_step = true,
            ArenaRoomMsg::Refused { reason } => {
                n.start_wait = 0.0;
                n.closed |= reason == "daily_limit";
                n.line = Some(match reason.as_str() {
                    "daily_limit" => S::BfDailyLimit,
                    "busy" => S::BfBusy,
                    "revoked" | "daily_hands" | "bad_request" => S::BfLeftRoom,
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
        let (players, botted) = n.round.take().map_or((0, 0), |r| (usize::from(r.players), r.lock.taken() & !(u8::MAX << r.people)));
        self.botted = botted;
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

    pub(super) fn places_shown(&self) -> bool {
        self.ranks.iter().any(|r| *r > 0)
    }

    pub(super) fn place_line(&self, seat: u8) -> &'static str {
        tr(PLACES[usize::from(self.ranks[usize::from(seat)].clamp(1, 4) - 1)])
    }

    pub(super) fn name_line(&self, seat: u8, fits: impl Fn(&str) -> bool) -> String {
        squeeze(if self.botted & 1 << seat == 0 { self.name_of(seat) } else { tr(S::TlBotTag) }, fits)
    }

    fn line_y(&self) -> f32 {
        self.foot().bottom() + (4.0 + ui::size::LABEL) * self.setup_unit()
    }

    fn places_y(&self) -> f32 {
        self.foot().bottom() + 10.5 * self.setup_unit()
    }

    #[cfg(test)]
    fn chip(&self, i: usize) -> (String, Option<S>, bool) {
        self.chip_of(i, &self.net.as_ref().map_or(Vec::new(), Net::zoo))
    }

    fn chip_of(&self, i: usize, zoo: &[u8]) -> (String, Option<S>, bool) {
        let Some(room) = self.net.as_ref().and_then(|n| n.room.as_ref()) else { return ("—".into(), None, false) };
        let others = room.seats.iter().filter(|s| s.0 != room.you).count();
        match (room.seats.get(i), i.checked_sub(room.seats.len())) {
            (Some((seat, nick)), _) => {
                let lead = if room.host { *seat == room.you } else { *seat != room.you && others == 1 };
                (if nick.is_empty() { tr(S::TlGuest).into() } else { nick.clone() }, lead.then_some(S::BfHostTag), false)
            }
            (None, Some(b)) if b < usize::from(self.net.as_ref().map_or(0, |n| n.bots)) => (seat_name(zoo.get(i).copied().unwrap_or(0)).into(), Some(S::TlBotTag), room.host),
            _ if room.host => ("+".into(), None, true),
            _ => ("—".into(), None, false),
        }
    }

    pub(super) fn waits_online(&self) -> bool {
        (self.net.is_some() || self.friends) && self.screen() != Screen::Round
    }

    pub(super) fn seated(&self) -> u32 {
        self.net.as_ref().map_or(0, |n| u32::from(n.people() + n.bots))
    }

    pub(super) fn can_start(&self) -> bool {
        self.net.as_ref().is_some_and(|n| n.can_start() && n.conn.status() == Link::Connected)
    }

    pub(super) fn ping(&self) -> Option<Option<(u32, u32)>> {
        Some(self.net.as_ref()?.round.as_ref().filter(|r| !r.lost && r.over.is_none())?.ping.ms())
    }

    pub(super) fn draw_online(&self, t: f32) {
        let screen = self.screen();
        let u = self.setup_unit();
        let size = ui::size::LABEL * u;
        let n = self.net.as_ref();
        let line_y = self.line_y();
        let mut line = n.and_then(|n| n.line).map(tr);
        if n.is_some_and(|n| n.conn.status() == Link::Reconnecting) {
            let forms = tr(S::BfReconnecting);
            line = Some(if screen == Screen::Round { forms } else { forms.rsplit('\n').next().unwrap_or(forms) });
        } else if screen == Screen::Round && n.is_some_and(|n| n.round.as_ref().is_some_and(|r| r.over.is_some())) {
            line = Some(tr(S::BfResult));
        } else if screen == Screen::Round && n.is_some_and(|n| n.out_of_step) {
            line = Some(tr(S::BfOutOfStep));
        }
        if screen == Screen::Round {
            let (seen, _) = in_view();
            if let Some(text) = line {
                art::rect(seen.x, seen.bottom() - 12.0 * u - size * 1.2, seen.w, size * 1.7, alpha(DARK, STRIP));
                kit::label(text, seen.center().x, seen.bottom() - 12.0 * u, size, seen.w - 24.0 * u, 12.0 * u, PAL.text_hi, 0.5);
            }
            return;
        }
        art::rect(0.0, 0.0, FIELD.x, FIELD.y, alpha(DARK, 0.6));
        let [a, b, m, _] = self.rows();
        let c = self.foot();
        kit::surface(Rect::new(a.x - 12.0 * u, a.y - 12.0 * u, a.w + 24.0 * u, c.bottom() - a.y + (self.setup_extra() + 24.0) * u), 14.0 * u, PAL.s1, PAL.line);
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
                match n {
                    Some(n) if n.rejoin.is_some() => say(tr(S::BfDropped), b),
                    Some(n) if n.asked.is_some() => 0.0,
                    _ => say(tr(S::TlConnecting), b),
                };
                button("cancel", tr(S::TlCancel), kit::Kind::Secondary, true);
            }
            Screen::Failed => {
                let (said, exit) = n.map_or(("", Exit::Retry), |n| refusal(n.error.as_deref().unwrap_or(""), n.fresh()));
                say(said, b);
                button("retry", tr(S::LoadRetry), kit::Kind::Primary, true);
                button("create", tr(S::LbCreate), kit::Kind::Primary, true);
                button("back", tr(S::TlBack), if exit == Exit::Back { kit::Kind::Primary } else { kit::Kind::Secondary }, true);
            }
            Screen::Waiting => {
                let Some(n) = n else { return };
                let room = n.room.as_ref();
                let small = ui::size::CAPTION * u;
                kit::label(tr(S::TlRoomCode), a.x, a.y + small, small, a.w / 2.0, small, PAL.text_mid, 0.0);
                kit::label(room.map_or("", |r| r.code.as_str()), a.x, a.bottom() - 8.0 * u, ui::size::HEAD * u, a.w / 2.0 - 4.0 * u, size, PAL.text_hi, 0.0);
                button("share", tr(S::TlShare), kit::Kind::Secondary, true);
                let (people, host) = (room.map_or(&[][..], |r| &r.seats[..]), room.is_some_and(|r| r.host));
                let zoo = n.zoo();
                for (i, name) in SLOTS.iter().enumerate() {
                    let Some(&(_, r)) = targets.iter().find(|(t, _)| t == name) else { continue };
                    let (who, tag, live) = self.chip_of(i, &zoo);
                    if live && tag.is_none() {
                        button(name, &who, kit::Kind::Secondary, true);
                        continue;
                    }
                    if people.get(i).is_some_and(|s| room.is_some_and(|r| r.you == s.0)) {
                        kit::armed(r, u);
                        kit::button(r, "", kit::Kind::Secondary, true, self.taps.depth(r), u);
                    } else {
                        kit::surface(r, (14.0 * u).min(r.h / 2.0), PAL.s2, PAL.line);
                    }
                    let sits = i < people.len() + usize::from(n.bots);
                    if sits {
                        avatar(vec2(r.center().x, r.y + r.h * 0.22), r.h * 0.13, zoo.get(i).copied().unwrap_or(0), i as u8, false);
                    }
                    let shown = squeeze(&who, |s| common::text_width(s, small) <= r.w - 8.0 * u);
                    let name_at = match (sits, tag.is_some()) {
                        (true, true) => 0.62,
                        (true, false) => 0.72,
                        (false, true) => 0.45,
                        (false, false) => 0.6,
                    };
                    kit::label(&shown, r.center().x, r.y + r.h * name_at, small, r.w - 6.0 * u, small, PAL.text_hi, 0.5);
                    if let Some(tag) = tag {
                        kit::label(tr(tag), r.center().x, r.y + r.h * if sits { 0.88 } else { 0.82 }, small, r.w - 6.0 * u, small, PAL.text_mid, 0.5);
                    }
                }
                self.map_chip(m, n.shown_map(), n.can_pick(), u);
                button("leave", tr(S::BfLeave), kit::Kind::Secondary, true);
                button("start", tr(S::TlStart), kit::Kind::Primary, self.can_start());
                if line.is_none() && n.promoted.is_some() {
                    line = Some(tr(S::BfNewHost));
                } else if line.is_none() && !host {
                    line = Some(tr(S::TlWaitingHost));
                } else if line.is_none() && n.people() + n.bots < 2 {
                    line = Some(tr(S::BfNeedTwo));
                }
                if self.places_shown() {
                    for (seat, at, room) in board_of(c, self.places_y(), u, self.arena.players) {
                        let name = self.name_line(seat, |s| common::text_width(s, size) <= room);
                        badge(at, self.animal(seat), seat, seat == self.me, [self.place_line(seat), &name], u, t, BOARD, room);
                    }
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

    thread_local! {
        static NOW: std::cell::Cell<f64> = const { std::cell::Cell::new(1_000.0) };
    }

    fn now() -> f64 {
        NOW.with(|n| n.get())
    }

    fn later(seconds: f64) {
        NOW.with(|n| n.set(n.get() + seconds));
    }

    fn room(start: Start) -> (BombFactory, Fake) {
        let conn: Fake = Rc::new(RefCell::new(FakeConn::default()));
        let mut game = BombFactory::new();
        game.rooms = true;
        let mut net = Net::new(start, Box::new(conn.clone()));
        net.clock = now;
        game.net = Some(net);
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
        ArenaRoomMsg::Room { code: "ABCD2345".into(), host, you, seats: seats.iter().map(|(s, n)| (*s, n.to_string(), *s)).collect(), playing: false, map: 0 }
    }

    fn frames(game: &mut BombFactory, n: usize) {
        for _ in 0..n {
            later(0.05);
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

    fn zoo(you: u8, animals: &[u8]) -> ArenaRoomMsg {
        ArenaRoomMsg::Room { code: "ABCD2345".into(), host: you == 0, you, seats: animals.iter().zip(0u8..).map(|(animal, seat)| (seat, format!("P{seat}"), *animal)).collect(), playing: false, map: 0 }
    }

    fn animal(id: u8) -> String {
        format!(r#"{{"t":"animal","id":{id}}}"#)
    }

    fn key_right(game: &mut BombFactory) {
        game.update(0.02, &Input { dx: 1, ..Input::default() });
        game.update(0.02, &Input::default());
    }

    fn key_action(game: &mut BombFactory) {
        game.update(0.02, &Input { action_pressed: true, ..Input::default() });
    }

    #[test]
    fn a_picker_session_sends_one_message_when_it_closes_and_a_reseat_gets_the_choice_again() {
        let (mut game, conn) = room(Start::Create);
        say(&conn, zoo(0, &[0, 1]));
        frames(&mut game, 40);
        assert!(sent(&conn).is_empty(), "nothing chosen on this device: the seat's animal stays");
        tap(&mut game, "slot_1");
        assert!(!game.picking, "another seat's chip opens nothing");
        tap(&mut game, "slot_0");
        assert_eq!((game.picking, game.cursor), (true, 0));
        for _ in 0..6 {
            key_right(&mut game);
        }
        assert_eq!((game.picking, game.cursor, game.pet, sent(&conn).len()), (true, 2, None, 0), "six steps through the cards: nothing kept and nothing sent while the picker is open");
        key_action(&mut game);
        assert_eq!((game.picking, game.pet, sent(&conn)), (false, Some(2), vec![animal(2)]), "one message as the picker closes: the animal's number and nothing else");
        say(&conn, zoo(0, &[2, 1]));
        frames(&mut game, 40);
        tap(&mut game, "slot_0");
        tap(&mut game, "animal_2");
        assert_eq!((game.picking, sent(&conn).len()), (false, 1), "the animal the seat has is not sent again");
        tap(&mut game, "slot_0");
        game.update(0.02, &Input { pointer: vec2(2.0, 2.0), pointer_pressed: true, pointer_down: true, ..Input::default() });
        game.update(0.02, &Input { pointer: vec2(2.0, 2.0), ..Input::default() });
        assert_eq!((game.picking, game.pet, sent(&conn).len()), (false, Some(2), 1), "a tap beside the cards closes the picker and changes nothing");
        say(&conn, zoo(0, &[0, 1]));
        frames(&mut game, 2);
        assert_eq!(sent(&conn), [animal(2), animal(2)], "a seat taken again starts as its own animal: the choice is sent again");
        say(&conn, zoo(0, &[2, 1]));
        tap(&mut game, "slot_0");
        say(&conn, ArenaRoomMsg::Count { ms: 3000, players: 2, index: 0, map: 0, animals: vec![2, 1] });
        frames(&mut game, 2);
        assert!(!game.picking && game.animals[..2] == [2, 1], "the round closes the picker and plays the room's animals");
    }

    #[test]
    fn a_guest_with_nothing_saved_sees_its_seats_animal_and_a_close_without_a_change_writes_nothing() {
        let (mut game, conn) = room(Start::Create);
        say(&conn, zoo(1, &[0, 1]));
        frames(&mut game, 1);
        tap(&mut game, "slot_0");
        assert!(!game.picking, "the host's chip is not the guest's");
        tap(&mut game, "slot_1");
        assert_eq!((game.picking, game.cursor), (true, 1), "the Whale its seat has in the room, not the Crab of the last round");
        key_action(&mut game);
        frames(&mut game, 40);
        assert_eq!((game.picking, game.pet, common::store_get("bomb.animal"), sent(&conn).len()), (false, None, 0, 0), "closed as it was: nothing kept, nothing sent");
        tap(&mut game, "slot_1");
        tap(&mut game, "animal_1");
        assert_eq!((game.picking, game.pet, sent(&conn).len()), (false, None, 0), "its own animal's card is no change either");
        tap(&mut game, "slot_1");
        key_right(&mut game);
        assert_eq!(game.cursor, 2, "the keys step from the seat's animal");
        key_action(&mut game);
        assert_eq!((game.pet, common::store_get("bomb.animal"), sent(&conn)), (Some(2), 3, vec![animal(2)]));
        game.picking = true;
        game.close();
        assert!(!game.picking, "leaving the room closes the picker");
    }

    #[test]
    fn a_start_right_after_a_choice_finds_the_choice_already_sent() {
        let (mut game, conn) = room(Start::Create);
        say(&conn, zoo(0, &[0, 1]));
        frames(&mut game, 1);
        tap(&mut game, "slot_0");
        tap(&mut game, "animal_3");
        tap(&mut game, "start");
        assert_eq!(sent(&conn), [r#"{"t":"animal","id":3}"#, r#"{"t":"start","bots":0}"#], "sent as the picker closed, once, before the start");
    }

    #[test]
    fn a_remembered_animal_is_told_on_sitting_down_and_choices_leave_a_message_for_the_start() {
        common::store_set("bomb.animal", 4);
        let (mut game, conn) = room(Start::Create);
        say(&conn, zoo(0, &[0, 1]));
        frames(&mut game, 1);
        assert_eq!(sent(&conn), [r#"{"t":"animal","id":3}"#], "the Duck kept on this device");
        say(&conn, zoo(0, &[3, 1]));
        frames(&mut game, 40);
        assert_eq!(sent(&conn).len(), 1, "told once, not at every room message");
        for round in 0..12u8 {
            tap(&mut game, "slot_0");
            tap(&mut game, ["animal_0", "animal_1", "animal_2"][usize::from(round % 3)]);
            let has = sent(&conn).last().and_then(|m| m.chars().rev().nth(1)).and_then(|c| c.to_digit(10)).unwrap_or(3) as u8;
            say(&conn, zoo(0, &[has, 1]));
            frames(&mut game, 1);
        }
        assert_eq!(sent(&conn).len(), usize::from(WAITING_MOST) - 1, "eight of the nine messages between rounds at most, one left for the start");
        assert!(game.can_start());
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
        say(conn, ArenaRoomMsg::Count { ms: 3000, players, index, map: 0, animals: vec![0; usize::from(players)] });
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
        say(&conn, ArenaRoomMsg::Count { ms: 3000, players: 3, index: 0, map: 0, animals: vec![0; 3] });
        frames(&mut game, 1);
        game.update(0.05, &Input { action_pressed: true, ..Input::default() });
        assert_eq!(sent(&conn).len(), 3, "after 5 s, after refused (the pad's button), never once the round counts");
        assert_eq!((game.screen(), game.phase, line(&game)), (Screen::Round, Phase::Count, None));
        say(&conn, ArenaRoomMsg::End { ranks: vec![1, 2, 3] });
        frames(&mut game, 1);
        assert!(game.net.as_ref().unwrap().can_start(), "a round that ends within 5 s of its start: Start again at once");
    }

    fn ping_reads(ping: &Ping) -> Option<(f64, f64)> {
        ping.ms().map(|(least, most)| (f64::from(least), f64::from(most)))
    }

    fn pings(trip: f64, late: impl Fn(u32) -> f64) -> Vec<(u32, f64, f64)> {
        let (mut arrives, mut heard) = (0.0f64, 0.0f64);
        let seen: Vec<f64> = (0..600)
            .map(|tick| {
                arrives = arrives.max(f64::from(tick) * 50.0 + trip / 2.0 + late(tick));
                heard = (heard + 1.0).max((arrives * 0.06).ceil() / 0.06);
                heard
            })
            .collect();
        let (mut ping, mut plays, mut out) = (Ping::default(), Vec::<(u32, u8)>::new(), Vec::new());
        let (mut mine, mut code) = (0, 3);
        for (tick, &now) in (0u32..).zip(&seen) {
            mine = plays.iter().find(|p| p.0 == tick).map_or(mine, |p| p.1);
            ping.heard(now / 1000.0, mine);
            let last_of_frame = seen.get(tick as usize + 1).is_none_or(|next| next - now > 5.0);
            if tick % 20 == 10 && last_of_frame {
                code = 7 - code;
                ping.sent(now / 1000.0, code);
                plays.push((((now + trip / 2.0 + late(tick)) / 50.0).ceil().max(f64::from(tick + 1)) as u32, code));
            }
            out.extend(ping_reads(&ping).map(|(least, most)| (tick, least, most)));
        }
        out
    }

    #[test]
    fn the_ping_holds_the_round_trip_between_its_two_figures() {
        let unsteady = |tick: u32| f64::from(tick * 7 % 13);
        for trip in [20.0, 80.0, 95.0, 101.0, 120.0, 149.0, 180.0, 200.0, 249.0, 310.0, 450.0] {
            for (what, reads, off) in [("steady", pings(trip, |_| 0.0), 17.0), ("up to 12 ms late", pings(trip, unsteady), 30.0)] {
                assert!(reads.len() > 500, "{trip} ms, {what}: read from the first input on");
                for (tick, least, most) in reads {
                    assert!(least - off <= trip && trip <= most + off && most - least <= 80.0, "{trip} ms, {what}, tick {tick}: {least} to {most}");
                }
            }
        }
        assert_ne!(pings(101.0, |_| 0.0).last(), pings(95.0, |_| 0.0).last(), "either side of a tick reads otherwise");
    }

    #[test]
    fn one_spike_or_a_page_in_the_background_does_not_stay_in_the_ping() {
        let unsteady = |tick: u32| f64::from(tick * 7 % 13);
        let spike = pings(80.0, |tick| if (200..212).contains(&tick) { 260.0 } else { unsteady(tick) });
        let away = pings(80.0, |tick| if (200..260).contains(&tick) { f64::from(260 - tick) * 50.0 } else { 0.0 });
        for (what, reads) in [("0.6 s at 600 ms", spike), ("3 s in the background", away)] {
            let high: Vec<_> = reads.iter().filter(|r| r.0 >= 200 && r.2 > 150.0).collect();
            assert!(high.is_empty(), "{what}: over 150 ms on {} ticks, the first {:?}", high.len(), high.first());
        }
    }

    #[test]
    fn the_ping_is_shown_while_the_round_plays_and_not_once_it_is_lost_or_over() {
        let (mut game, conn) = room(Start::Create);
        counted(&mut game, &conn, 2, 0);
        assert_eq!(game.ping(), Some(None), "nothing timed yet: its row in the panel is there from the start");
        let show = |game: &mut BombFactory, lost: bool, over: Option<f32>| {
            let r = game.net.as_mut().unwrap().round.as_mut().unwrap();
            (r.ping.taken, r.lost, r.over) = (vec![(0.1, 0.15, 0.0)], lost, over);
            game.ping()
        };
        assert_eq!([show(&mut game, false, None), show(&mut game, true, None), show(&mut game, false, Some(0.0))], [Some(Some((100, 150))), None, None]);
    }

    #[test]
    fn an_input_soon_after_another_is_not_timed_as_it_may_wait_for_its_window_in_the_room() {
        let mut ping = Ping::default();
        for tick in 0..12u32 {
            ping.heard(f64::from(tick) / 20.0, if tick >= 4 { 3 } else { 0 });
            if tick == 2 {
                ping.sent(f64::from(tick) / 20.0, 3);
            }
        }
        assert_eq!(ping.ms(), None);
    }

    #[test]
    fn a_round_trip_timed_over_ten_seconds_ago_is_no_longer_shown() {
        let mut ping = Ping::default();
        let reads: Vec<bool> = (0..=230u32)
            .map(|tick| {
                ping.heard(f64::from(tick) / 20.0, if tick >= 12 { 3 } else { 0 });
                if tick == 9 {
                    ping.sent(f64::from(tick) / 20.0, 3);
                }
                ping.ms().is_some()
            })
            .collect();
        assert_eq!((reads[11], reads[12], reads[200], reads[230]), (false, true, true, false));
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
        assert_eq!(sent(&conn), [r#"{"t":"in","i":"25000000"}"#]);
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
        assert_eq!((game.phase, game.me, game.arena.players, game.name_of(0), game.name_of(2)), (Phase::Count, 1, 3, "Lan", seat_name(0)), "a bot goes by the animal the room gave its seat: here every seat a Crab");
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
    fn a_slow_device_that_reads_its_ticks_in_bursts_of_any_size_steps_through_the_whole_round() {
        let all = whole_round(2).0;
        for burst in [1, 7, 37, 90, MOST_TICKS - 1, MOST_TICKS, MOST_TICKS + 1, 450, all.len()] {
            let (mut game, conn) = room(Start::Create);
            counted(&mut game, &conn, 2, 0);
            for chunk in all.chunks(burst) {
                ticks(&conn, chunk);
                frames(&mut game, 1);
            }
            frames(&mut game, all.len() / MOST_TICKS + 1);
            assert!(game.arena.over && game.arena.tick as usize == all.len() && line(&game).is_none(), "bursts of {burst}: tick {} of {}", game.arena.tick, all.len());
        }
    }

    #[test]
    fn the_no_signal_line_counts_wall_clock_time_not_frames() {
        let (mut game, conn) = room(Start::Create);
        let all = whole_round(2).0;
        counted(&mut game, &conn, 2, 0);
        ticks(&conn, &all[..10]);
        frames(&mut game, 1);
        for _ in 0..600 {
            game.update(1.0 / 30.0, &Input::default());
        }
        assert_eq!((game.screen(), line(&game)), (Screen::Round, None), "20 s of frames in no time at all: still in the round");
        later(9.0);
        frames(&mut game, 1);
        assert_eq!(game.screen(), Screen::Round, "9 s of silence on a page drawing one frame");
        later(1.5);
        frames(&mut game, 1);
        assert_eq!((game.screen(), line(&game)), (Screen::Waiting, Some(S::BfRoundLost)), "10 s of real silence, seen at the next frame however slow");
        let (mut game, conn) = room(Start::Create);
        counted(&mut game, &conn, 2, 0);
        ticks(&conn, &all[..10]);
        frames(&mut game, 1);
        later(-60.0);
        frames(&mut game, 1);
        later(10.5);
        frames(&mut game, 1);
        assert_eq!(line(&game), Some(S::BfRoundLost), "a clock set back a minute does not hide a silent room");
    }

    #[test]
    fn refused_daily_limit_keeps_start_off_and_any_other_word_enables_it() {
        for (reason, said, on) in [("daily_limit", S::BfDailyLimit, false), ("busy", S::BfBusy, true), ("bad_request", S::BfLeftRoom, true), ("revoked", S::BfLeftRoom, true)] {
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
    fn a_refused_join_says_why_with_the_one_button_that_can_help() {
        let cases = [
            ("daily_limit", S::BfDailyLimit, Exit::Back),
            ("arena_off", S::BfNotOpen, Exit::Back),
            ("4005", S::BfNoRounds, Exit::Back),
            ("rate_limited", S::BfTooMany, Exit::Back),
            ("playing", S::BfPlaying, Exit::Retry),
            ("room_full", S::BfFull, Exit::Retry),
            ("4002", S::BfIdle, Exit::Retry),
            ("4003", S::BfSeatClosed, Exit::Retry),
            ("key_revoked", S::BfSignedOut, Exit::Retry),
            ("unknown_room", S::BfRoomGone, Exit::Create),
            ("seat_lost", S::BfClosed, Exit::Create),
        ];
        for (code, said, exit) in cases {
            let (mut game, conn) = room(Start::Room("WXYZ6789".into()));
            {
                let mut c = conn.borrow_mut();
                (c.status, c.error) = (Some(Link::Failed), code.into());
            }
            frames(&mut game, 1);
            assert_eq!((game.screen(), refusal(code, false)), (Screen::Failed, (tr(said), exit)), "{code}");
            let mut targets = Vec::new();
            game.targets(&mut targets);
            let names: Vec<_> = targets.iter().map(|t| t.0).collect();
            assert_eq!(names, match exit { Exit::Back => vec!["back"], Exit::Create => vec!["create", "back"], _ => vec!["retry", "back"] }, "{code}");
            if exit == Exit::Retry {
                tap(&mut game, "retry");
                assert_eq!(conn.borrow().joins, vec![(Join::Code, "bomb_factory:WXYZ6789".to_string()); 2], "{code}: the same join again");
                conn.borrow_mut().status = Some(Link::Failed);
                frames(&mut game, 1);
            }
            tap(&mut game, names[0]);
            assert!(conn.borrow().left || exit == Exit::Retry, "{code}");
        }
        assert_eq!(refusal("unknown_room", true), (tables::error_text("unknown_room"), Exit::Code), "a code the player typed: the sheet again");
        assert_eq!(refusal("bad_code", true), (tr(S::BfBadCode), Exit::Code));
    }

    #[test]
    fn try_again_repeats_the_code_the_player_typed_and_only_a_wrong_code_reopens_the_sheet() {
        let conn: Fake = Rc::new(RefCell::new(FakeConn { code: Some("ABCD2345".into()), ..FakeConn::default() }));
        let mut game = BombFactory::new();
        game.net = Some(Net::new(Start::Ask, Box::new(conn.clone())));
        frames(&mut game, 1);
        for (code, asked, last) in [("room_full", 1, Join::Again), ("playing", 1, Join::Again), ("unknown_room", 2, Join::Code)] {
            {
                let mut c = conn.borrow_mut();
                (c.status, c.error) = (Some(Link::Failed), code.into());
            }
            frames(&mut game, 1);
            tap(&mut game, "retry");
            frames(&mut game, 1);
            let c = conn.borrow();
            assert_eq!((c.codes_asked, c.joins.last().map(|j| j.0)), (asked, Some(last)), "{code}");
        }
        let bad: Fake = Rc::new(RefCell::new(FakeConn { code: Some("ABCD234".into()), ..FakeConn::default() }));
        let mut game = BombFactory::new();
        game.net = Some(Net::new(Start::Ask, Box::new(bad.clone())));
        frames(&mut game, 1);
        assert_eq!(game.net.as_ref().and_then(|n| n.error.as_deref()).map(|e| refusal(e, true)), Some((tr(S::BfBadCode), Exit::Code)), "seven letters");
        tap(&mut game, "retry");
        assert_eq!(bad.borrow().codes_asked, 2, "the sheet again, which the page fills with what was typed");
    }

    #[test]
    fn a_drop_in_my_own_round_waits_for_the_round_to_end_then_sits_again_twice_at_most() {
        let (mut game, conn) = room(Start::Create);
        counted(&mut game, &conn, 2, 0);
        conn.borrow_mut().status = Some(Link::Reconnecting);
        frames(&mut game, 1);
        let fail = |conn: &Fake| {
            let mut c = conn.borrow_mut();
            (c.status, c.error) = (Some(Link::Failed), "playing".into());
        };
        fail(&conn);
        let joins = |conn: &Fake| conn.borrow().joins.len();
        frames(&mut game, 1);
        assert_eq!((game.screen(), joins(&conn)), (Screen::Connecting, 1), "a waiting card, no join yet");
        frames(&mut game, (128.0 / 0.05) as usize - 4);
        assert_eq!(joins(&conn), 1, "not before the count's start, the round's 120 s and 5 s more");
        frames(&mut game, 4);
        assert_eq!((joins(&conn), conn.borrow().joins.last().cloned()), (2, Some((Join::Code, "bomb_factory:ABCD2345".to_string()))));
        fail(&conn);
        frames(&mut game, 195);
        assert_eq!((joins(&conn), game.screen()), (2, Screen::Connecting), "10 s apart");
        frames(&mut game, 6);
        assert_eq!(joins(&conn), 3);
        fail(&conn);
        frames(&mut game, 400);
        assert_eq!((joins(&conn), game.screen()), (3, Screen::Failed), "with the page's own comeback, three joins for one drop, then the ordinary failed screen");
    }

    #[test]
    fn every_room_line_fits_its_box_at_12_px_in_both_languages() {
        use crate::common::tests::font_width;
        use crate::i18n::{set_lang, Lang};
        let boxes: [(f32, usize, &[S]); 4] = [
            (270.0, 9, &[S::BfDailyLimit, S::BfNotOpen, S::BfIdle, S::BfRoomGone, S::BfFull, S::BfPlaying, S::BfBusy, S::BfClosed, S::BfOtherTab, S::BfSignedOut, S::BfSeatClosed, S::BfNoRounds, S::BfBadCode, S::BfTooMany, S::BfNoName, S::BfDropped]),
            (290.0, 9, &[S::BfLeftRoom, S::BfNeedTwo, S::BfNewHost, S::BfVoid, S::BfRoundLost, S::TlWaitingHost, S::BfReconnecting]),
            (316.0, 1, &[S::BfOutOfStep, S::BfResult, S::BfReconnecting]),
            (48.75, 1, &[S::BfHostTag, S::TlBotTag]),
        ];
        let mut over = Vec::new();
        for lang in [Lang::En, Lang::Vi] {
            set_lang(lang);
            for (room, forms, keys) in boxes {
                for &key in keys {
                    let text = tr(key);
                    if !text.split('\n').take(forms).any(|form| font_width(form, 12.0) <= room) {
                        over.push(format!("{lang:?} {key:?}: {:.0} px in {room}: {text}", font_width(text.split('\n').next().unwrap_or(""), 12.0)));
                    }
                }
            }
        }
        set_lang(Lang::En);
        assert!(over.is_empty(), "{over:#?}");
    }

    #[test]
    fn a_rejoin_that_succeeds_in_a_hidden_tab_seats_the_player_and_a_drop_after_the_round_s_end_is_the_failed_screen() {
        let (mut game, conn) = room(Start::Create);
        counted(&mut game, &conn, 2, 0);
        let fail = |conn: &Fake| {
            let mut c = conn.borrow_mut();
            (c.status, c.error) = (Some(Link::Failed), "playing".into());
        };
        fail(&conn);
        frames(&mut game, 1);
        later(130.0);
        frames(&mut game, 1);
        assert_eq!((conn.borrow().joins.len(), game.screen()), (2, Screen::Connecting), "wall time: the round's end has passed in the hidden tab, so the join goes now");
        conn.borrow_mut().status = Some(Link::Connected);
        say(&conn, seated(false, 0, &[(0, "Lan"), (2, "Mai")]));
        frames(&mut game, 1);
        assert_eq!((game.screen(), game.net.as_ref().unwrap().rejoin), (Screen::Waiting, None), "seated again: the card goes, with no reconnecting frame seen");
        say(&conn, ArenaRoomMsg::Count { ms: 3000, players: 2, index: 0, map: 0, animals: vec![0; 2] });
        frames(&mut game, 1);
        later(200.0);
        fail(&conn);
        frames(&mut game, 1);
        assert_eq!((game.screen(), conn.borrow().joins.len()), (Screen::Failed, 2), "the known round's end is past: no joins, the failed screen");
    }

    #[test]
    fn the_waiting_room_after_a_round_keeps_the_code_for_host_guest_and_new_host_with_true_chips() {
        for (host, you) in [(true, 0), (false, 2)] {
            let (mut game, conn) = room(Start::Create);
            say(&conn, seated(host, you, &[(0, "Lan"), (2, "Mai")]));
            say(&conn, ArenaRoomMsg::Count { ms: 3000, players: 2, index: u8::from(!host), map: 0, animals: vec![0; 2] });
            say(&conn, ArenaRoomMsg::End { ranks: vec![1, 2] });
            frames(&mut game, 1);
            let mut targets = Vec::new();
            game.targets(&mut targets);
            let names: Vec<_> = targets.iter().map(|t| t.0).collect();
            assert!(game.places_shown() && names.contains(&"share") && names.contains(&"start") == host, "{host}: {names:?}");
            let chips: Vec<_> = (0..SEATS).map(|i| game.chip(i)).collect();
            let (mine, other) = if host { (0, 1) } else { (1, 0) };
            assert_eq!((chips[mine].1, chips[other].1), (host.then_some(S::BfHostTag), (!host).then_some(S::BfHostTag)), "the host tag only where it is certain");
            assert_eq!(chips[3], if host { ("+".to_string(), None, true) } else { ("—".to_string(), None, false) });
            if !host {
                let promoted = |game: &BombFactory| game.net.as_ref().unwrap().promoted.is_some();
                say(&conn, seated(true, 2, &[(2, "Mai")]));
                frames(&mut game, 1);
                targets.clear();
                game.targets(&mut targets);
                assert!(promoted(&game) && targets.iter().any(|t| t.0 == "share"), "a new host keeps the code and is told");
                tap(&mut game, "start");
                assert!(!promoted(&game) && sent(&conn).is_empty(), "a refused Start gives the line to the need-two hint");
                say(&conn, seated(false, 2, &[(0, "Lan"), (2, "Mai")]));
                say(&conn, seated(true, 2, &[(2, "Mai")]));
                say(&conn, seated(true, 2, &[(2, "Mai")]));
                frames(&mut game, 1);
                assert!(promoted(&game), "promoted again; a room with the same seats keeps the line");
                say(&conn, seated(true, 2, &[(0, "Lan"), (2, "Mai")]));
                frames(&mut game, 1);
                assert!(!promoted(&game), "the old host back as a guest: the line is no longer news");
                say(&conn, seated(false, 2, &[(0, "Lan"), (2, "Mai")]));
                say(&conn, seated(true, 2, &[(2, "Mai")]));
                say(&conn, seated(false, 2, &[(2, "Mai")]));
                frames(&mut game, 1);
                assert!(!promoted(&game), "the flag goes with the host's place");
            }
        }
        let (mut game, conn) = room(Start::Create);
        say(&conn, seated(false, 1, &[(0, "Lan"), (1, "Mai"), (2, "Kim")]));
        frames(&mut game, 1);
        assert!((0..SEATS).all(|i| game.chip(i).1 != Some(S::BfHostTag)), "a guest with two others cannot know the host: no tag");
    }

    #[test]
    fn the_strip_keeps_a_host_added_bot_s_name_and_cuts_names_as_the_chips_do() {
        use crate::common::tests::font_width;
        let (mut game, conn) = room(Start::Create);
        say(&conn, seated(true, 0, &[(0, "Lan"), (1, "Mint Crane 42"), (2, "Mint Owl 17")]));
        say(&conn, ArenaRoomMsg::Count { ms: 3000, players: 4, index: 0, map: 0, animals: vec![3, 2, 1, 0] });
        frames(&mut game, 1);
        let mut all = whole_round(4).0;
        all[1].codes[3] = proto::ARENA_BOT_TAKES + 1;
        ticks(&conn, &all[..20]);
        frames(&mut game, 1);
        say(&conn, ArenaRoomMsg::End { ranks: vec![1, 2, 3, 4] });
        frames(&mut game, 1);
        let (_, _, room) = board_of(game.rows()[2], 0.0, game.setup_unit(), 4).next().unwrap();
        let fits = |s: &str| font_width(s, 13.0) <= room;
        let (a, b) = (game.name_line(1, fits), game.name_line(2, fits));
        assert!(a != b && [&a, &b].iter().all(|n| n.starts_with("Mi") && n.contains('…') && fits(n)) && a.ends_with('2') && b.ends_with('7'), "head, cut, tail: {a} / {b} in {room}");
        assert_eq!((game.name_line(3, fits), game.place_line(3)), (seat_name(0).to_string(), tr(S::BombPlace4)), "a bot the host added goes by its animal, the Crab the room gave seat 3, not by its seat");
    }

    #[test]
    fn the_hint_line_clears_the_places_strip_and_the_strip_stays_in_the_panel_at_every_size() {
        use crate::common::tests::font_rise;
        use crate::i18n::{set_lang, Lang};
        let (mut game, conn) = room(Start::Create);
        counted(&mut game, &conn, 2, 0);
        say(&conn, ArenaRoomMsg::End { ranks: vec![1, 2] });
        frames(&mut game, 1);
        assert!(game.places_shown());
        let lines = [S::TlWaitingHost, S::BfNewHost, S::BfNeedTwo, S::BfLeftRoom, S::BfVoid, S::BfRoundLost, S::BfDailyLimit, S::BfBusy, S::BfReconnecting, S::TlErrOther];
        let mut short = Vec::new();
        for lang in [Lang::En, Lang::Vi] {
            set_lang(lang);
            for px in [0.8, 1.0, 1.5, FIELD.x / 340.0, FIELD.x / 300.0] {
                game.px.set(px);
                let (u, c) = (game.setup_unit(), game.foot());
                let size = ui::size::LABEL * u;
                let rise = |s: &str| font_rise(s, size);
                let (up, down) = lines.iter().map(|&k| rise(tr(k).rsplit('\n').next().unwrap_or(""))).fold((0.0f32, 0.0f32), |a, b| (a.0.max(b.0), a.1.max(b.1)));
                let place_up = PLACES.iter().map(|&k| rise(tr(k)).0).fold(0.0, f32::max);
                let name_down = rise("gjpqyạỵ").1;
                let at = board_of(c, game.places_y(), u, 2).next().unwrap().1;
                let bolt = at.y - (4.0 + 17.5 * 40.0 / 30.0) * BOARD * u - 1.5;
                let strip_top = (at.y + BADGE_LINES[0] * u - place_up).min(bolt);
                let gaps = [
                    ("lip", game.line_y() - up - (c.bottom() + 2.0 * u), 2.0),
                    ("strip", strip_top - (game.line_y() + down), 3.0),
                    ("panel", c.bottom() + (game.setup_extra() + 12.0) * u - (at.y + BADGE_LINES[1] * u + name_down), 3.0),
                ];
                for (what, gap, least) in gaps {
                    if gap < least * u {
                        short.push(format!("{lang:?} px {px:.2}: {what} {:.2} u", gap / u));
                    }
                }
            }
        }
        set_lang(Lang::En);
        assert!(short.is_empty(), "{short:#?}");
    }

    #[test]
    fn the_hub_keeps_a_sheet_s_words_while_a_leave_fades() {
        let (mut game, conn) = room(Start::Create);
        counted(&mut game, &conn, 2, 0);
        ticks(&conn, &whole_round(2).0[..20]);
        frames(&mut game, 1);
        let offline = ([S::LeaveAsk, S::LeaveBody, S::LeaveGo], false, false);
        let mut kept = offline;
        let open = crate::sheet_words(&mut kept, &game, false);
        assert_eq!(open, ([S::BfLeaveAsk, S::BfLeaveBody, S::BfLeave], true, true), "a live round's words");
        assert!(!crate::games::left_to_hub(&mut game) && game.net.is_none());
        assert_eq!(crate::sheet_words(&mut kept, &game, true), open, "while the screen fades: the words the sheet opened with");
        assert_eq!(crate::sheet_words(&mut kept, &game, false), offline, "once nothing moves, the game's own words again");
    }

    #[test]
    fn a_promotion_in_a_round_lasts_through_its_leaves_and_goes_when_the_old_host_returns() {
        let (mut game, conn) = room(Start::Create);
        say(&conn, seated(false, 2, &[(0, "Lan"), (1, "Kim"), (2, "Mai")]));
        say(&conn, ArenaRoomMsg::Count { ms: 3000, players: 3, index: 2, map: 0, animals: vec![0; 3] });
        frames(&mut game, 1);
        let promoted = |game: &BombFactory| game.net.as_ref().unwrap().promoted.is_some();
        say(&conn, seated(true, 2, &[(1, "Kim"), (2, "Mai")]));
        say(&conn, seated(true, 2, &[(2, "Mai")]));
        say(&conn, ArenaRoomMsg::End { ranks: vec![3, 2, 1] });
        frames(&mut game, 1);
        assert!(promoted(&game), "the host and then another player left in the round: the new host still reads it after the end");
        say(&conn, seated(true, 2, &[(0, "Lan"), (2, "Mai")]));
        frames(&mut game, 1);
        assert!(!promoted(&game), "the old host back after the round: no longer news");
    }

    #[test]
    fn a_tap_on_start_while_the_page_reconnects_spends_nothing() {
        let (mut game, conn) = room(Start::Create);
        say(&conn, seated(true, 0, &[(0, "Lan"), (1, "Mai")]));
        frames(&mut game, 1);
        conn.borrow_mut().status = Some(Link::Reconnecting);
        tap(&mut game, "start");
        game.update(0.05, &Input { action_pressed: true, ..Input::default() });
        assert_eq!((sent(&conn).len(), game.net.as_ref().unwrap().between), (0, 0));
    }

    #[test]
    fn in_a_round_on_small_tiles_the_panel_counts_the_rivals_standing() {
        let (mut game, conn) = room(Start::Create);
        counted(&mut game, &conn, 3, 1);
        ticks(&conn, &whole_round(3).0[..2]);
        frames(&mut game, 1);
        game.small.set(true);
        let mut stats = Vec::new();
        game.hud_stats(&mut stats);
        assert!(game.screen() == Screen::Round && matches!(stats[1], Stat::Count(S::BombRivals, 2)), "seats 0 and 2 stand; seat 1 is mine");
    }

    #[test]
    fn seat_chips_keep_the_end_of_a_name_so_two_guests_with_one_first_word_differ() {
        let fits = |s: &str| s.chars().count() <= 8;
        let (a, b) = (squeeze("Mint Crane 42", fits), squeeze("Mint Owl 17", fits));
        assert_ne!(a, b);
        assert!(a.starts_with("Mint") && a.ends_with("42") && a.contains('…') && fits(&a), "{a}");
        assert_eq!((squeeze("Lan", fits), squeeze("", fits)), ("Lan".to_string(), String::new()));
    }

    #[test]
    fn the_end_marks_a_seat_a_bot_finished_and_leaving_a_live_round_asks_first() {
        use crate::common::tests::font_width;
        use crate::i18n::{set_lang, Lang};
        let (mut game, conn) = room(Start::Create);
        counted(&mut game, &conn, 2, 0);
        let mut all = whole_round(2).0;
        all[10].codes[1] = proto::ARENA_BOT_TAKES + 1;
        ticks(&conn, &all[..20]);
        frames(&mut game, 1);
        assert_eq!((game.leave_asks(), game.keeps_seat(), game.leave_words()), (true, false, [S::BfLeaveAsk, S::BfLeaveBody, S::BfLeave]), "a live round asks, and the seat goes to a bot");
        say(&conn, ArenaRoomMsg::End { ranks: vec![2, 1] });
        frames(&mut game, 1);
        let (_, _, room) = board_of(game.rows()[2], 0.0, game.setup_unit(), 4).next().unwrap();
        let fits = |s: &str| font_width(s, 13.0) <= room;
        assert_eq!((game.place_line(0), game.place_line(1), game.name_line(1, fits)), (tr(S::BombPlace2), tr(S::BombPlace1), tr(S::TlBotTag).to_string()), "the place stays on its line; the bot tag takes the name's");
        for lang in [Lang::En, Lang::Vi] {
            set_lang(lang);
            for rank in 1..=4 {
                game.ranks[1] = rank;
                assert!(fits(game.place_line(1)) && game.name_line(1, fits) == tr(S::TlBotTag), "{lang:?}: {} / {} in {room} at 13 px, four seats", game.place_line(1), game.name_line(1, fits));
            }
        }
        set_lang(Lang::En);
        let mut stats = Vec::new();
        game.hud_stats(&mut stats);
        assert!(!game.leave_asks() && matches!(stats[..], [Stat::Time { secs, .. }, Stat::Count(S::BfPlayers, 2)] if secs == 120.0), "the waiting room leaves at once; the HUD reads 120 s and the players");
        assert!(!crate::games::left_to_hub(&mut game) && game.net.is_none() && conn.borrow().left);
        assert_eq!(game.leave_words(), [S::LeaveAsk, S::LeaveBody, S::LeaveGo], "out of a room, the arcade's own words");
    }

    fn on(map: u8, msg: ArenaRoomMsg) -> ArenaRoomMsg {
        match msg {
            ArenaRoomMsg::Room { code, host, you, seats, playing, .. } => ArenaRoomMsg::Room { code, host, you, seats, playing, map },
            other => other,
        }
    }

    #[test]
    fn the_host_picks_the_map_every_seat_shows_the_room_s_word_and_a_count_builds_the_map_it_names() {
        let (mut game, conn) = room(Start::Create);
        say(&conn, seated(true, 0, &[(0, "Lan"), (1, "Mai")]));
        frames(&mut game, 1);
        let shown = |game: &BombFactory| game.net.as_ref().unwrap().shown_map();
        tap(&mut game, "map");
        tap(&mut game, "map");
        assert_eq!((sent(&conn), shown(&game)), (vec![r#"{"t":"pick","map":1}"#.to_string()], 0), "a tap asks the room for the next map, and until the room answers, or 2 s pass, a tap asks nothing more");
        game.lag = [vec2(12.0, 0.0); SEATS];
        game.glide = 9.0;
        say(&conn, on(1, seated(true, 0, &[(0, "Lan"), (1, "Mai")])));
        frames(&mut game, 1);
        assert_eq!(game.lag, [Vec2::ZERO; SEATS], "nobody glides in from the last beach");
        assert_eq!((shown(&game), game.map, game.arena.tiles), (1, 1, Arena::new(&MAPS[1], game.arena.players).tiles), "the room's word is shown, and the beach behind the room is it");
        tap(&mut game, "map_back");
        assert_eq!(sent(&conn).last().map(String::as_str), Some(r#"{"t":"pick","map":0}"#), "the left half steps back");
        frames(&mut game, 41);
        tap(&mut game, "map_back");
        assert_eq!((sent(&conn).len(), sent(&conn).last().map(String::as_str)), (3, Some(r#"{"t":"pick","map":0}"#)), "2 s with no answer, and a tap asks again");
        say(&conn, on(0, seated(true, 0, &[(0, "Lan"), (1, "Mai")])));
        frames(&mut game, 1);
        for _ in 0..12 {
            let next = (shown(&game) + 1) % (RANDOM + 1);
            tap(&mut game, "map");
            say(&conn, on(next, seated(true, 0, &[(0, "Lan"), (1, "Mai")])));
            frames(&mut game, 1);
        }
        let picks = sent(&conn).len();
        tap(&mut game, "start");
        assert_eq!((picks, sent(&conn).len()), (8, 9), "picks share the nine messages a host may send between rounds, and leave one for the start");

        let (mut guest, guest_conn) = room(Start::Create);
        say(&guest_conn, on(4, seated(false, 1, &[(0, "Lan"), (1, "Mai")])));
        say(&guest_conn, on(RANDOM, seated(false, 1, &[(0, "Lan"), (1, "Mai")])));
        frames(&mut guest, 1);
        let mut targets = Vec::new();
        guest.targets(&mut targets);
        assert!(targets.iter().all(|t| !t.0.starts_with("map")) && shown(&guest) == RANDOM, "a guest sees the host's pick and cannot change it");
        assert_eq!((guest.map, guest.arena.tiles), (4, Arena::new(&MAPS[4], guest.arena.players).tiles), "Random leaves the last beach behind the room");
        say(&guest_conn, ArenaRoomMsg::Count { ms: 3000, players: 2, index: 1, map: 5, animals: vec![0; 2] });
        frames(&mut guest, 1);
        assert_eq!((guest.map, guest.arena.tiles), (5, Arena::new(&MAPS[5], 2).tiles), "the round is on the map the room drew");
        assert_eq!(refusal("old_page", false), (tr(S::BfOldPage), Exit::Back), "a page older than the room is told to reload, with only the way back");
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
        say(&conn, ArenaRoomMsg::Count { ms: 3000, players: 2, index: 0, map: 0, animals: vec![0; 2] });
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
        let (mut played, conn) = room(Start::Create);
        counted(&mut played, &conn, 2, 0);
        say(&conn, ArenaRoomMsg::End { ranks: vec![1, 2] });
        frames(&mut played, 1);
        assert!(played.places_shown());
        for game in [&game, &waiting, &failed, &connecting, &played] {
            let px = if game.screen() == Screen::Waiting { FIELD.y / 280.0 } else { FIELD.x / 300.0 };
            game.px.set(px);
            let targets = names(game);
            assert!(!targets.is_empty() && targets.iter().all(|(_, r)| r.w / px >= 44.0 && r.h / px >= 44.0), "{:?}: {targets:?}", game.screen());
        }
    }
}
