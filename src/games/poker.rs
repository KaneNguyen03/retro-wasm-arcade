//! Original Hold'em practice table, offline or in the shared online rooms.
use crate::cards_art::{self as deck, Look, PLAIN};
use super::{ArcadeGame, Chrome, Input, Stat, Status, TouchControls};
use crate::{
    art::{self, hex},
    card_lobby as lobby,
    common::*,
    i18n::{self, tr, S},
    kit::{self, Kind, Press},
    table,
    tables::{self, Conn, Join, JsConn, SetupKey},
};
use cards::{
    poker::{Move, SeatView, Table},
    poker_bot::{Level, Search},
    Card, CardSet, Game,
};
use macroquad::prelude::*;
use proto::{ClientMsg, Fields, Phase, PokerView, SeatKind};
use std::fmt::Write;

const TEAL: Color = crate::theme::ACCENT;
const INK: Color = hex(0x071526);
const PANEL: Color = hex(0x14243e);
const AMBER: Color = crate::theme::GOLD;
const PORT: Vec2 = Vec2::new(420.0, 760.0);
const LAND: Vec2 = Vec2::new(940.0, 520.0);
const NAMES: [&str; 6] = table_ui::ROBOT_NAMES;
const ROOM_ID: &str = "beginner";
const ROOM_SEATS: usize = 6;
const ODDS_TEXT: f32 = 38.0;
const SETUP_SHARE: f32 = 0.42;
thread_local! { static START: std::cell::RefCell<Option<tables::Start>> = const { std::cell::RefCell::new(None) }; }
pub fn open_online(start: tables::Start) {
    START.with(|s| *s.borrow_mut() = Some(start));
}

fn create_arg() -> String {
    format!("poker:{ROOM_ID}:{ROOM_SEATS}")
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Screen {
    Rooms,
    Online,
    Table,
}
#[derive(Clone, Copy, PartialEq, Debug)]
enum Action {
    Easy,
    Quick,
    Create,
    Code,
    Back,
    Start,
    Share,
    Leave,
    Again,
    Fold,
    Call,
    Raise,
    Less,
    More,
    Half,
    PotSize,
    Max,
    /// The host of a private room, in the waiting room (by server seat):
    /// a bot on an empty seat, a bot's next level, no bot.
    SeatAdd(u8),
    SeatLevel(u8),
    SeatOff(u8),
    /// The host's practice chips and blind: the previous or next choice.
    ChipsLess,
    ChipsMore,
    Setup,
}
#[derive(Clone)]
struct Button {
    action: Action,
    rect: Rect,
    label: String,
    enabled: bool,
}
struct Net {
    conn: Box<dyn Conn>,
    phase: Option<Phase>,
    you: Option<u8>,
    /// The seat this player waits for (joined during a hand).
    waiting: Option<u8>,
    host: bool,
    ply: u32,
    n: u32,
    code: String,
    names: Vec<String>,
    /// Per seat: a bot's level (0 easy, 1 normal), -1 for a person, -2 for an empty seat.
    levels: Vec<i8>,
    /// Practice chips each seat starts with, and the big blind, at this table.
    chips: u32,
    blind: u32,
    sent: Option<(u32, u32)>,
    turn_left: f32,
    /// Seconds the current turn started with, for the timer ring.
    turn_total: f32,
    /// Seconds until the table starts (waiting) or deals again (results).
    starts_in: f32,
    /// Per seat: the host, ready to play again.
    marks: Vec<(bool, bool)>,
    /// The hand this player asked to play again after (button greyed).
    again_for: Option<u32>,
    host_setup: tables::HostSetup,
    flying: tables::InFlight,
    status: String,
    chat: crate::chat::Chat,
}
impl Net {
    /// Seats with a player or a bot (a private room starts with two or more).
    fn players(&self) -> usize {
        self.levels.iter().filter(|&&l| l != -2).count()
    }
    /// The host's seat setup is shown: a private room, before a hand.
    fn setup(&self) -> bool {
        self.host && !self.code.is_empty() && self.phase == Some(Phase::Waiting)
    }
    fn level(&self, seat: usize) -> i64 {
        self.host_setup.value(SetupKey::Seat(seat as u8), self.levels.get(seat).map_or(-2, |&l| l.into()))
    }
    fn practice(&self) -> (u32, u32) {
        chips_of(self.host_setup.value(SetupKey::Practice, chips_value((self.chips, self.blind))))
    }
    fn new() -> Self {
        Self::on(Box::new(JsConn::new()))
    }
    fn on(conn: Box<dyn Conn>) -> Self {
        Self {
            conn,
            phase: None,
            you: None,
            waiting: None,
            host: false,
            ply: 0,
            n: 0,
            code: String::new(),
            names: Vec::new(),
            levels: Vec::new(),
            chips: 0,
            blind: 20,
            sent: None,
            turn_left: 0.0,
            turn_total: 1.0,
            starts_in: 0.0,
            marks: Vec::new(),
            again_for: None,
            host_setup: tables::HostSetup::default(),
            flying: tables::InFlight::default(),
            status: String::new(),
            chat: crate::chat::Chat::default(),
        }
    }
}

pub struct Poker {
    screen: Screen,
    portrait: bool,
    lay: crate::table::TableLayout,
    table: Option<Table>,
    view: Option<SeatView>,
    net: Option<Net>,
    clock: f32,
    delay: f32,
    level: Level,
    search: Option<Search>,
    raise: u32,
    score: u32,
    status: Status,
    taps: Press,
    fx: Fx,
    run: u64,
    seed: u64,
    moves: u64,
    online_at: f32,
    asked: Option<tables::Asked>,
    unit_px: std::cell::Cell<f32>,
    /// The online turn (hand, ply) the raise amount was last reset for.
    my_turn: Option<(u32, u32)>,
    // Presentation only.
    /// The hand the per-hand state belongs to (its number online, the run's
    /// hand number offline).
    hand_key: Option<u32>,
    /// Board cards already shown, the first of the newest, and when they came.
    board_seen: usize,
    board_from: usize,
    board_at: f32,
    /// The hole cards shown, and when they came.
    hole_seen: CardSet,
    hole_at: f32,
    /// When the hand's end (and the shown cards) came.
    over_at: f32,
    move_guard: f32,
    was_over: bool,
    /// How far the player has squeezed their hole cards open (0 to 1), and
    /// the press doing it: where it started and the squeeze then.
    peek: f32,
    peek_drag: Option<(Vec2, f32)>,
    /// Each seat's bet as last seen and when it last grew (it slides out).
    bets_seen: [u32; 6],
    bet_at: [f32; 6],
    /// Bets gathered into the pot at the end of a round, and when.
    swept: ([u32; 6], f32),
    /// Stacks with bets at the start of the hand, to find who won.
    start_stacks: [u32; 6],
    /// The board in the order it was dealt (flop, turn, river).
    board_order: Vec<Card>,
    /// An all-in runout in progress: the board revealed at a pace.
    runout: Option<table_ui::Runout>,
    /// Each shown hand's chance to win from the cards in view, by seat,
    /// the seat ahead, and when the lead last changed.
    odds: Vec<(usize, f32)>,
    leader: Option<usize>,
    lead_at: f32,
    /// Board cards in view when the odds were worked out; the last beat.
    odds_for: usize,
    beat_at: f32,
    /// Offline: the hand's outcome, held back until a runout has finished.
    pending_gain: Option<i64>,
    /// Each seat's last action this round (shown on a badge): the kind
    /// (1 check, 2 call, 3 raise, 4 fold, 5 all in) and the amount.
    acts: [(u8, u32); 6],
    /// The view before the last change: whose turn, bets, folds, board.
    before: Option<(usize, [u32; 6], [bool; 6], usize)>,
    /// A move chosen ahead of the turn (Fold: check or fold; Call: call
    /// any), and the amount to call when it was chosen.
    pre: Option<(Action, u32)>,
    /// The last of the turn's final five seconds that has ticked (6: none
    /// yet).
    warned: f32,
    /// Offline run: the hand number (1 to HANDS), the stacks it carries,
    /// whether the player chose to play this hand (anything but fold),
    /// and when the run's last hand was settled.
    hand_no: u32,
    stacks: [u32; 6],
    played: bool,
    ended_at: Option<f32>,
}

/// Hands in an offline run; stacks carry over from one to the next.
pub const HANDS: u32 = 5;
/// Chips each seat starts a run (and a busted bot is given again) with.
const STACK: u32 = 1000;
/// Seconds the last hand's result stays up before the run ends.
const HOLD: f32 = 2.5;

/// The deal: between two cards, and the flight of one.
const DEAL_GAP: f32 = 0.09;
const DEAL_FLY: f32 = 0.26;
impl Default for Poker {
    fn default() -> Self {
        Self::new()
    }
}
impl Poker {
    pub fn new() -> Self {
        Self {
            screen: Screen::Rooms,
            portrait: false,
            lay: crate::table::layout(crate::table::Kind::Poker { players: ROOM_SEATS, online: false }, PORT, crate::ui::Insets::default()),
            table: None,
            view: None,
            net: None,
            clock: 0.0,
            delay: 0.0,
            level: Level::Easy,
            search: None,
            raise: 40,
            score: 0,
            status: Status::Running,
            taps: Press::default(),
            fx: Fx::default(),
            run: 0,
            seed: 0,
            moves: 0,
            online_at: 0.0,
            asked: None,
            my_turn: None,
            hand_key: None,
            board_seen: 0,
            board_from: 0,
            board_at: 0.0,
            unit_px: std::cell::Cell::new(1.0),
            hole_seen: CardSet::EMPTY,
            hole_at: 0.0,
            over_at: 0.0,
            move_guard: 0.0,
            was_over: false,
            peek: 0.0,
            peek_drag: None,
            bets_seen: [0; 6],
            bet_at: [0.0; 6],
            swept: ([0; 6], -9.0),
            start_stacks: [0; 6],
            board_order: Vec::new(),
            runout: None,
            odds: Vec::new(),
            leader: None,
            lead_at: -9.0,
            odds_for: 9,
            beat_at: 0.0,
            pending_gain: None,
            acts: [(0, 0); 6],
            before: None,
            pre: None,
            warned: 6.0,
            hand_no: 0,
            stacks: [STACK; 6],
            played: false,
            ended_at: None,
        }
    }
    fn fluid(&self) -> bool {
        self.screen == Screen::Table
    }
    fn size(&self) -> Vec2 {
        if self.fluid() {
            self.lay.size
        } else if self.portrait {
            PORT
        } else {
            LAND
        }
    }
    /// The seat the table is drawn from: this player's, else the one they
    /// wait for (as the server sends it), else seat 0 (Poker bug 10).
    fn me(&self) -> usize {
        self.net.as_ref().and_then(|n| n.you.or(n.waiting)).unwrap_or(0) as usize
    }
    /// Online without a seat (not even one waited for): only watching.
    fn seatless(&self) -> bool {
        self.net.as_ref().is_some_and(|n| n.you.is_none() && n.waiting.is_none())
    }
    /// Sitting at the table (always, offline).
    fn seated(&self) -> bool {
        self.net.as_ref().is_none_or(|n| n.you.is_some())
    }
    /// The big blind; raises move by it.
    fn blind(&self) -> u32 {
        self.net.as_ref().map_or(20, |n| n.blind)
    }
    fn ready(&self) -> bool {
        self.status == Status::Running
            && self
                .view
                .as_ref()
                .is_some_and(|v| !v.over && v.turn as usize == self.me())
            && self.net.as_ref().is_none_or(|n| {
                n.you.is_some()
                    && n.sent != Some((n.n, n.ply))
                    && n.conn.status() == tables::Status::Connected
            })
    }
    /// Starts an offline run: fresh stacks, the first hand.
    fn start(&mut self, seed: u64, level: Level) {
        self.level = level;
        self.stacks = [STACK; 6];
        self.hand_no = 0;
        self.ended_at = None;
        self.deal_next(seed, (seed % 6) as u8);
    }

    /// Deals the next hand of the run with the stacks carried over; a bot
    /// that went bust sits down again with a fresh stack.
    fn deal_next(&mut self, seed: u64, button: u8) {
        for s in &mut self.stacks[1..] {
            if *s == 0 {
                *s = STACK;
            }
        }
        self.seed = seed;
        self.moves = 0;
        self.played = false;
        self.pending_gain = None;
        self.runout = None;
        self.hand_no += 1;
        let seats = crate::harness::param("seats").map_or(6, |n| (n as usize).clamp(2, 6));
        self.table = Some(Table::deal(seed, &self.stacks[..seats], button % seats as u8, 20).expect("two seats with chips"));
        self.screen = Screen::Table;
        self.sync();
    }

    /// Offline, between hands: the next hand, if the run goes on.
    fn next_hand(&mut self) {
        let Some(t) = &self.table else { return };
        if !t.is_over() || !self.settled() || self.run_over() {
            return;
        }
        let button = t.next_button();
        self.deal_next(self.seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407), button);
    }

    /// The run ends after HANDS hands, or when the player is out of chips.
    fn run_over(&self) -> bool {
        self.hand_no >= HANDS || self.stacks[0] == 0
    }
    fn sync(&mut self) {
        if let Some(t) = &self.table {
            self.view = Some(t.view(0));
            if t.is_over() && self.status == Status::Running && self.pending_gain.is_none() {
                let gain = t.settlement().unwrap().units[0];
                for (s, &c) in self.stacks.iter_mut().zip(&t.stacks) {
                    *s = c;
                }
                // The outcome shows once any all-in runout has played out.
                self.pending_gain = Some(gain as i64);
            }
        }
        if let Some(v) = &self.view {
            self.raise = v.min_raise.min(v.max_raise);
        }
        self.search = None;
        self.delay = 0.0;
    }
    /// Presentation: notes when board cards, hole cards and shown hands
    /// arrive, so they turn over as they come.
    fn watch_cards(&mut self) {
        let (me, blind) = (self.me(), self.blind().max(1));
        let Some(v) = &self.view else {
            self.board_seen = 0;
            self.hole_seen = CardSet::EMPTY;
            self.was_over = false;
            return;
        };
        let n = v.board.len();
        if n < self.board_seen {
            self.board_seen = 0;
        }
        self.board_order.retain(|&c| v.board.contains(c));
        let new: Vec<Card> = v.board.iter().filter(|c| !self.board_order.contains(c)).collect();
        self.board_order.extend(new);
        // No more betting and hands face up with board still to come (the
        // server may send it all at once): reveal it at a pace.
        let open = v.shown.iter().filter(|h| !h.is_empty()).count();
        if v.over && !self.was_over && open >= 2 && n > self.board_seen && self.board_seen < 5 {
            self.runout = Some(table_ui::Runout { from: self.board_seen, start: self.clock });
            self.odds_for = 9;
            self.leader = None;
            self.board_seen = n;
        }
        if n > self.board_seen {
            self.board_from = self.board_seen;
            self.board_seen = n;
            self.board_at = self.clock;
            crate::sound::play_card(crate::sound::Sfx::Flip, 0.8);
        }
        // Who acted since the last view, and how: for the seat badges.
        let mut bets = [0u32; 6];
        let mut folds = [false; 6];
        let k = v.bets.len().min(6);
        bets[..k].copy_from_slice(&v.bets[..k]);
        folds[..k].copy_from_slice(&v.folded[..k]);
        if let Some((turn, old_bets, old_folds, old_board)) = self.before {
            if n != old_board {
                for a in &mut self.acts {
                    if a.0 < 4 {
                        *a = (0, 0);
                    }
                }
            }
            if turn < 6 && (turn != v.turn as usize || v.over || n != old_board) {
                let top = old_bets.iter().copied().max().unwrap_or(0);
                let b = if n != old_board { old_bets[turn] } else { bets[turn] };
                let act = if folds[turn] && !old_folds[turn] {
                    (4, 0)
                } else if v.stacks.get(turn) == Some(&0) && b > old_bets[turn] {
                    (5, b)
                } else if b > top {
                    (3, b)
                } else if b > old_bets[turn] {
                    (2, b)
                } else if n == old_board || old_bets[turn] == top {
                    (1, 0)
                } else {
                    self.acts[turn]
                };
                let volume = if turn == me { 1.0 } else { 0.7 };
                if n != old_board && !folds[turn] && old_bets[turn] < top {
                    let all_in = v.stacks.get(turn) == Some(&0);
                    act_sound(if all_in { 5 } else { 2 }, (top - old_bets[turn]) / blind, volume);
                } else if act != self.acts[turn] {
                    act_sound(act.0, act.1.saturating_sub(old_bets[turn]) / blind, volume);
                }
                self.acts[turn] = act;
            }
        }
        self.before = Some((v.turn as usize, bets, folds, n));
        if self.pre.is_some_and(|(_, c)| c != v.to_call) {
            self.pre = None;
        }
        // A new hand: by its number (a watcher, or a player whose seat was
        // given up, gets no cards, so the cards alone would not tell), or
        // new cards.
        let hand_id = self.net.as_ref().map_or(self.hand_no, |n| n.n);
        if self.hand_key != Some(hand_id) || v.mine != self.hole_seen {
            self.hand_key = Some(hand_id);
            self.acts = [(0, 0); 6];
            self.pre = None;
            self.runout = None;
            self.odds.clear();
            self.hole_seen = v.mine;
            self.hole_at = self.clock;
            self.peek = 0.0;
            self.peek_drag = None;
            self.bets_seen = [0; 6];
            // What each seat had when the hand began: its stack and all it
            // has put in so far (every street, after a mid-hand reload too).
            // First seen at its end, the stacks are already paid: no change.
            for (i, s) in self.start_stacks.iter_mut().enumerate() {
                let put_in = if v.over { 0 } else { v.contributed.get(i).copied().unwrap_or(0) };
                *s = v.stacks.get(i).copied().unwrap_or(0) + put_in;
            }
        }
        // Bets slide out when they grow, and into the pot when a round ends.
        let total: u32 = v.bets.iter().sum();
        if total < self.bets_seen.iter().sum() {
            self.swept = (self.bets_seen, self.clock);
        }
        for (i, &b) in v.bets.iter().enumerate().take(6) {
            if b > self.bets_seen[i] {
                self.bet_at[i] = self.clock;
            }
            self.bets_seen[i] = b;
        }
        if v.over && !self.was_over {
            self.over_at = self.clock;
        }
        self.was_over = v.over;
    }
    /// Once an offline hand is settled (any runout shown): stars for a won
    /// hand; after the run's last hand, its result held up for HOLD seconds,
    /// then the run's outcome: won with more chips than it started with.
    /// The score then gains the chips won over the run (at most 500).
    fn finish(&mut self) {
        if !self.settled() || self.status != Status::Running {
            return;
        }
        if let Some(gain) = self.pending_gain.take() {
            // 10 for each hand the player chose to play (added only now, so
            // neither the score nor its sound gives a runout away); the chips
            // won over the run come at its end.
            if self.played {
                self.score += 10;
            }
            if gain > 0 && !calm() {
                self.fx.stars(self.pot_at(), AMBER, 26, 220.0);
            }
            if self.run_over() {
                self.ended_at = Some(self.clock);
            }
        }
        if self.ended_at.is_some_and(|at| self.clock - at >= HOLD) {
            let net = self.stacks[0] as i64 - STACK as i64;
            self.score += net.clamp(0, 500) as u32;
            self.status = if net > 0 { Status::Won } else { Status::Lost };
        }
    }

    /// False while an all-in runout is still revealing the board: the
    /// winner, the pot and the result wait for it.
    fn settled(&self) -> bool {
        self.runout.is_none_or(|r| r.done(self.clock))
    }

    /// A seat's stack as the table shows it: during a runout the pot is not
    /// paid yet, so what it had before the hand less what it put in.
    fn stack_of(&self, v: &cards::poker::SeatView, seat: usize) -> u32 {
        if v.over && !self.settled() {
            self.start_stacks[seat].saturating_sub(v.contributed[seat])
        } else {
            v.stacks[seat]
        }
    }

    /// When the hand's result can be shown: the end of any runout.
    fn settle_time(&self) -> f32 {
        self.runout.map_or(self.over_at, |r| r.time(4) + table_ui::Runout::turn(4) + 0.4)
    }

    /// Board cards fully face up: what hand names and odds may use.
    fn board_known(&self) -> usize {
        self.runout.map_or(self.board_order.len(), |r| r.revealed(self.clock).min(self.board_order.len()))
    }

    /// Board cards in view now (some may still be turning).
    fn board_shown(&self) -> usize {
        self.runout.map_or(self.board_order.len(), |r| r.shown(self.clock).min(self.board_order.len()))
    }

    /// The hands face up (the player's, and others' at a showdown), by seat.
    fn open_hands(&self) -> Vec<(usize, CardSet)> {
        let Some(v) = &self.view else { return Vec::new() };
        (0..v.stacks.len())
            .filter_map(|s| {
                let h = if s == self.me() && !v.folded[s] { v.mine } else { v.shown.get(s).copied().unwrap_or(CardSet::EMPTY) };
                (!h.is_empty()).then_some((s, h))
            })
            .collect()
    }

    /// During a runout: the heartbeat, and each hand's odds as cards land;
    /// a lead that changes hands is marked.
    fn pace_runout(&mut self) {
        let Some(r) = self.runout else { return };
        if r.done(self.clock) {
            return;
        }
        if self.clock - self.beat_at > if calm() { 9.0 } else { 0.8 } {
            self.beat_at = self.clock;
            crate::sound::play_with(crate::sound::Sfx::Beat, 0.7, 1.0);
        }
        let shown = self.board_known();
        if shown == self.odds_for {
            return;
        }
        self.odds_for = shown;
        let hands = self.open_hands();
        let board = CardSet::of(&self.board_order[..shown]);
        let held: Vec<CardSet> = hands.iter().map(|h| h.1).collect();
        self.odds = cards::poker::equity(&held, board).map_or_else(Vec::new, |e| hands.iter().map(|h| h.0).zip(e).collect());
        let ahead = self.odds.iter().copied().max_by(|a, b| a.1.total_cmp(&b.1)).map(|a| a.0);
        if ahead.is_some() && self.leader.is_some() && ahead != self.leader {
            self.lead_at = self.clock;
            self.fx.flash(AMBER, 0.25);
            crate::sound::play_with(crate::sound::Sfx::Score, 0.6, 1.2);
        }
        if ahead.is_some() {
            self.leader = ahead;
        }
    }

    /// Seconds the deal of this hand takes (none under reduced motion).
    fn deal_time(&self) -> f32 {
        let n = self.view.as_ref().map_or(2, |v| v.stacks.len()) as f32;
        if calm() {
            0.0
        } else {
            2.0 * n * DEAL_GAP + DEAL_FLY
        }
    }

    /// The player's hole cards: centre and card width.
    fn hole(&self) -> (Vec2, f32) {
        (self.lay.hand.center(), self.lay.cw)
    }

    /// Where a seat's cards and bets come from: its place at the table.
    fn seat_at(&self, seat: usize) -> Vec2 {
        self.pod_of(seat).map_or(self.hole().0, |p| p.at)
    }

    /// The bet marker in front of a seat.
    fn marker(&self, seat: usize) -> Vec2 {
        let l = &self.lay;
        match self.pod_of(seat) {
            Some(pod) => vec2(pod.bet.x + 21.0, pod.bet.y + 15.0),
            None => vec2(l.hand.right() + 22.0, l.hand.y + 10.0),
        }
    }

    fn pod_of(&self, seat: usize) -> Option<&crate::table::Pod> {
        let n = self.view.as_ref().map_or(2, |v| v.stacks.len()).max(2);
        ((seat + n - self.me()) % n).checked_sub(1).and_then(|k| self.lay.seats.get(k))
    }

    fn inward(&self, pod: &crate::table::Pod) -> f32 {
        if pod.at.x > self.lay.felt.center().x + 1.0 {
            -1.0
        } else {
            1.0
        }
    }

    fn tucked(&self, pod: &crate::table::Pod, j: usize) -> (Vec2, f32) {
        let side = self.inward(pod);
        (pod.at + vec2(side * (0.75 * pod.r + j as f32 * 6.0), -0.2 * pod.r), side * (j as f32 * 0.24 - 0.12))
    }

    fn net_status(&self) -> Option<&str> {
        let n = self.net.as_ref()?;
        let status = match n.conn.status() {
            tables::Status::Joining | tables::Status::Connecting => tr(S::TlConnecting),
            tables::Status::Reconnecting => tr(S::TlReconnecting),
            tables::Status::Failed => tables::error_text(&n.conn.error()),
            _ => &n.status,
        };
        (!status.is_empty()).then_some(status)
    }

    /// The dealer's spot and the pot: over the board.
    fn pot_at(&self) -> Vec2 {
        vec2(self.lay.pile.center().x, self.lay.pile.y + 14.0)
    }

    /// Pressing on the face-down hole cards: a drag up squeezes them open,
    /// a tap turns both over; letting go leaves them open.
    fn peek_input(&mut self, input: &Input) {
        let dealt = self.clock - self.hole_at >= self.deal_time();
        let (c, w) = self.hole();
        let area = Rect::new(c.x - w - 4.0, c.y - w * 0.75, 2.0 * w + 8.0, w * 1.5);
        if input.pointer_pressed && dealt && self.peek < 1.0 && !deck::settings().auto_flip && area.contains(input.pointer) {
            self.peek_drag = Some((input.pointer, self.peek));
        }
        if let Some((from, k0)) = self.peek_drag {
            if input.pointer_down {
                self.peek = clampf(k0 + (from.y - input.pointer.y) / (w * 1.7), 0.0, 1.0);
            } else {
                self.peek_drag = None;
                self.peek = 1.0;
                crate::sound::play_card(crate::sound::Sfx::Flip, 1.0);
            }
        }
    }

    fn act(&mut self, mv: Move) {
        if !self.ready() {
            return;
        }
        if let Some(n) = &mut self.net {
            let m = match mv {
                Move::Fold => proto::POKER_FOLD,
                Move::Check => proto::POKER_CHECK,
                Move::Call => proto::POKER_CALL,
                Move::RaiseTo(a) => a as i32,
            };
            n.conn.send(ClientMsg::Act { mv: m, ply: n.ply });
            n.sent = Some((n.n, n.ply));
        } else if self.table.as_mut().unwrap().apply(0, mv).is_ok() {
            self.moves += 1;
            self.played |= mv != Move::Fold;
            self.sync();
        }
    }
    fn receive(&mut self, dt: f32) {
        let Some(n) = &mut self.net else { return };
        n.turn_left = (n.turn_left - dt).max(0.0);
        n.starts_in = (n.starts_in - dt).max(0.0);
        for _ in 0..32 {
            let Some(text) = n.conn.next() else { break };
            let f = Fields::parse(&text);
            let refused = f.str("t") == Some("refused");
            let reason: proto::Refusal = f.str("reason").unwrap_or("").into();
            if refused {
                n.flying.refused(reason, f.str("for"));
                n.host_setup.refused(reason, f.str("for"));
                if n.host_setup.braked() {
                    n.chat.hold(n.host_setup.wait(), true);
                }
            }
            if n.chat.receive(&text) {
                continue;
            }
            if refused {
                if reason != proto::Refusal::TooFast {
                    n.sent = None;
                }
                if f.str("for") == Some("again") && reason != proto::Refusal::Already {
                    n.again_for = None;
                }
                // A tap that changes nothing (a second PLAY AGAIN) is not an error (Poker bug 12).
                if !tables::harmless_refusal(reason) {
                    n.status = if f.str("for") == Some("again") { tables::error_text(reason.into()) } else { tr(S::TlErrOther) }.into();
                }
                continue;
            }
            if f.str("t") != Some("state") {
                continue;
            }
            let Some(view) = PokerView::from_fields(&f) else {
                n.status = tr(S::TlErrOther).into();
                n.conn.leave();
                continue;
            };
            let t = &view.table;
            n.phase = Some(t.phase);
            n.you = t.you;
            n.waiting = t.waiting;
            n.host = t.host;
            n.code = t.code.clone().unwrap_or_default();
            n.names = t
                .seats
                .iter()
                .enumerate()
                .map(|(i, s)| match s.kind {
                    SeatKind::Empty => tr(S::TlEmptySeat).to_string(),
                    _ if s.name.is_empty() => format!("{} {}", tr(S::TlGuest), i + 1),
                    _ => s.name.clone(),
                })
                .collect();
            n.levels = t
                .seats
                .iter()
                .map(|s| match s.kind {
                    SeatKind::Bot => s.level.min(1) as i8,
                    SeatKind::Human => -1,
                    SeatKind::Empty => -2,
                })
                .collect();
            n.chips = view.chips;
            n.blind = view.blind;
            if n.setup() {
                let practice = chips_value((n.chips, n.blind));
                n.host_setup.shown(|k| match k {
                    SetupKey::Seat(s) => n.levels.get(s as usize).filter(|&&l| l != -1).map(|&l| l.into()),
                    SetupKey::Practice => Some(practice),
                    SetupKey::Rules => None,
                });
            } else {
                n.host_setup.clear();
            }
            n.marks = t.seats.iter().map(|s| (s.host, s.ready)).collect();
            n.starts_in = t.starts_in.unwrap_or(0.0);
            let (left, total) = (view.turn_left, view.turn_total);
            if total > 0.0 {
                n.turn_total = total;
            } else if left > n.turn_left + 0.5 {
                n.turn_total = left;
            }
            n.turn_left = left;
            n.n = view.n;
            n.ply = view.ply;
            n.status.clear();
            self.screen = Screen::Table;
            if let Some(h) = view.hand {
                let v = SeatView {
                    mine: CardSet(h.mine),
                    board: CardSet(h.board),
                    shown: h.shown.into_iter().map(CardSet).collect(),
                    stacks: h.stacks,
                    bets: h.bets,
                    contributed: h.contributed,
                    folded: h.folded,
                    turn: h.turn,
                    button: h.button,
                    street: h.street,
                    pot: h.pot,
                    to_call: h.to_call,
                    min_raise: h.min_raise,
                    max_raise: h.max_raise,
                    can_raise: h.can_raise,
                    over: n.phase == Some(Phase::Results),
                };
                let mine = n.you.is_some_and(|y| y == v.turn) && n.phase == Some(Phase::Playing);
                if mine && self.my_turn != Some((n.n, n.ply)) {
                    self.my_turn = Some((n.n, n.ply));
                    self.raise = v.min_raise.min(v.max_raise);
                }
                self.raise = self.raise.max(v.min_raise.min(v.max_raise)).min(v.max_raise);
                self.view = Some(v);
            } else {
                self.view = None;
            }
        }
        n.host_setup.tick(dt, n.conn.as_mut());
        n.flying.tick(dt, n.conn.as_ref());
    }
    /// The raise picker's targets: half the pot, the pot, everything.
    fn preset(&self, a: Action) -> Option<u32> {
        let v = self.view.as_ref()?;
        let me = self.me().min(v.bets.len().saturating_sub(1));
        // A pot-sized raise: call, then raise by the pot after the call.
        let current = v.bets.get(me).copied().unwrap_or(0) + v.to_call;
        let after = v.pot + v.to_call;
        // Preflop in big blinds (3 and 4); later half the pot and the pot.
        let to = match a {
            Action::Half if v.street == 0 => self.blind() * 3,
            Action::PotSize if v.street == 0 => self.blind() * 4,
            // Rounded to the blind.
            Action::Half => (current + after / 2 + self.blind() / 2) / self.blind() * self.blind(),
            Action::PotSize => (current + after + self.blind() / 2) / self.blind() * self.blind(),
            Action::Max => v.max_raise,
            _ => return None,
        };
        Some(to.max(v.min_raise.min(v.max_raise)).min(v.max_raise))
    }
    fn chat_ctx(&self) -> crate::chat::Ctx {
        let n = self.view.as_ref().map_or_else(|| self.net.as_ref().map_or(6, |n| n.names.len()), |v| v.stacks.len()).max(2);
        let me = self.me() % n;
        let l = &self.lay;
        let setup = self.net.as_ref().is_some_and(|n| n.setup() && self.view.is_none());
        let watcher = (!self.seated() && self.view.is_some()).then(|| table_ui::plate_area(l.hand.center(), 22.0, l.size.x));
        let own = match watcher {
            Some(_) => l.hand.center(),
            None if setup => vec2(l.felt.center().x, (self.setup_row(6)[0].bottom() + self.setup_hint().y) / 2.0),
            None if l.mode.upright() => vec2(l.felt.center().x, l.prompt.y + 9.0),
            None => vec2((l.felt.x + l.hand.x) / 2.0, l.hand.bottom() - 8.0),
        };
        let mut seats = vec![crate::chat::Spot::new(me as u8, own, Rect::default(), false, watcher)];
        for (k, pod) in l.seats.iter().enumerate() {
            let area = if setup { Rect::default() } else { pod.rects()[1].combine_with(pod.plate) };
            seats.push(crate::chat::Spot::new(((me + k + 1) % n) as u8, pod.at, area, pod.at.y < l.pile.y, (!setup).then_some(pod.plate)));
        }
        let (a, t) = (l.actions, l.tools);
        let t = match () {
            _ if self.view.is_some() => t,
            _ if l.mode.upright() => Rect::new(a.right() - t.w, a.y, t.w, t.h),
            _ => Rect::new(a.x, self.action_rects().1[0].y, a.w, t.h),
        };
        let half = (t.w - 8.0) / 2.0;
        let (fun_button, button) = (Rect::new(t.x, t.y, half, t.h), Rect::new(t.right() - half, t.y, half, t.h));
        let mut busy = vec![l.app_bar, l.actions];
        match () {
            _ if setup => {}
            _ if self.view.is_none() => busy.extend([self.waiting_line(24.0), self.waiting_line(96.0).combine_with(l.pile)]),
            _ if l.mode.upright() => busy.extend([l.combo, l.pile, l.prompt, l.hero]),
            _ if n < 5 => busy.extend([l.combo, l.pile]),
            _ => busy.push(l.combo),
        }
        let keep = if setup {
            busy.push(self.setup_hint());
            self.buttons().into_iter().filter(|b| matches!(b.action, Action::SeatAdd(_) | Action::SeatLevel(_) | Action::SeatOff(_) | Action::ChipsLess | Action::ChipsMore | Action::Start)).map(|b| b.rect).collect()
        } else {
            Vec::new()
        };
        crate::chat::Ctx { size: l.size, portrait: self.portrait, mid: l.felt.center().x, safe_x: (l.felt.x, l.felt.right()), top: l.app_bar.bottom(), button, fun_button, seats, keep, busy }
    }

    fn setup_row(&self, local: usize) -> [Rect; 4] {
        let (f, cols) = (self.lay.felt, if self.lay.mode.upright() { 1 } else { 2 });
        let side = if cols == 1 { 16.0 } else { (0.3 * table::radii(f, false).0).max(16.0) };
        let (rows, room) = (6 / cols, f.h - 92.0);
        let gap = if room / (6 / cols) as f32 >= 52.0 { 8.0 } else { 4.0 };
        let h = clampf((room - (rows - 1) as f32 * gap) / rows as f32, 44.0, 56.0);
        let w = (f.w - 2.0 * side - (cols - 1) as f32 * 12.0) / cols as f32;
        let i = local - 1;
        let row = Rect::new(f.x + side + (i % cols) as f32 * (w + 12.0), f.y + 56.0 + (i / cols) as f32 * (h + gap), w, h);
        let off = Rect::new(row.right() - 44.0, row.y, 44.0, h);
        [row, Rect::new(row.right() - 120.0, row.y, 120.0, h), Rect::new(off.x - 74.0, row.y, 66.0, h), off]
    }

    fn setup_label(&self, n: &Net, local: usize) -> (String, Rect) {
        let seat = (n.you.unwrap_or(0) as usize + local) % n.levels.len();
        let [row, add, level, _] = self.setup_row(local);
        let name = n.names.get(seat).map_or("", String::as_str);
        let text = if n.levels[seat] >= 0 { format!("{}  {name}\n{name}", tr(S::TlBotTag)) } else { name.to_string() };
        let x = match n.level(seat) {
            -1 => row.right() - 8.0,
            -2 => add.x,
            _ => level.x,
        };
        (text, Rect::new(row.x + 12.0, row.y, x - row.x - 16.0, row.h))
    }

    fn setup_line(&self, n: &Net) -> &str {
        self.net_status().unwrap_or(tr(if n.players() >= 2 { S::TlSetupHint } else { S::TlNeedTwo }))
    }

    fn waiting_line(&self, h: f32) -> Rect {
        let (f, mid) = (self.lay.felt, self.lay.pile.center().y);
        let mut y = mid - 60.0;
        for p in &self.lay.seats {
            if p.at.y < mid {
                y = y.max(p.plate.bottom() + 4.0);
            }
        }
        let (mut left, mut right) = (f.x + 16.0, f.right() - 16.0);
        for p in &self.lay.seats {
            for q in [p.rects()[1], p.plate] {
                if q.y < y + h && y < q.bottom() {
                    if q.right() < f.center().x {
                        left = left.max(q.right() + 8.0);
                    } else if q.x > f.center().x {
                        right = right.min(q.x - 8.0);
                    }
                }
            }
        }
        Rect::new(left, y, right - left, h)
    }

    fn setup_hint(&self) -> Rect {
        let f = self.lay.felt;
        Rect::new(f.x + 16.0, f.bottom() - 32.0, f.w - 32.0, 22.0)
    }
    fn buttons(&self) -> Vec<Button> {
        let mut out = Vec::new();
        let mut add = |action, rect, label: String, enabled| {
            out.push(Button {
                action,
                rect,
                label,
                enabled,
            })
        };
        if self.screen == Screen::Rooms {
            let e = self.picker();
            let online = tables::available();
            add(Action::Create, e.create, tr(S::LbCreate).into(), online);
            add(Action::Code, e.code, tr(S::LbCode).into(), online);
            add(Action::Easy, e.tiles()[0], tr(S::LbPkPractice).into(), true);
            add(Action::Quick, e.tiles()[1], tr(S::LbQuick).into(), online);
            return out;
        }
        if self.screen == Screen::Online {
            add(Action::Back, self.picker().tiles()[0], tr(S::LbBack).into(), true);
            return out;
        }
        if let Some(n) = &self.net {
            if n.setup() {
                // One row per other seat: + BOT, or the bot's level and X.
                let count = n.levels.len();
                let me = n.you.unwrap_or(0) as usize;
                for local in 1..count {
                    let seat = (me + local) % count;
                    let [_, plus, lvl, off] = self.setup_row(local);
                    match n.level(seat) {
                        -2 => add(Action::SeatAdd(seat as u8), plus, tr(S::TlAddBot).into(), true),
                        l if l >= 0 => {
                            add(Action::SeatLevel(seat as u8), lvl, tables::level_name(l as u8).into(), true);
                            add(Action::SeatOff(seat as u8), off, "X".into(), true);
                        }
                        _ => {}
                    }
                }
                // The practice chips and blind: - and + at the ends of the last row.
                let [row, .., off] = self.setup_row(6);
                let now = n.practice();
                let first = tables::PRACTICE_POKER[0];
                let last = tables::PRACTICE_POKER[tables::PRACTICE_POKER.len() - 1];
                add(Action::ChipsLess, Rect::new(row.x, row.y, off.w, off.h), "-".into(), now > first);
                add(Action::ChipsMore, off, "+".into(), now < last);
            }
            if n.phase != Some(Phase::Playing) {
                let seatless = n.you.is_none() && n.waiting.is_none();
                let (a, s) = if seatless {
                    // The seat was given up (idle hands): sit down again (Poker bug 3).
                    (Action::Again, S::TlSitDown)
                } else if n.phase == Some(Phase::Results) {
                    (Action::Again, S::TlAgain)
                } else {
                    (Action::Start, S::TlStart)
                };
                let r = self.next_rect();
                let r = if self.lay.mode.upright() {
                    let w = (r.w * 0.3).min(112.0);
                    add(Action::Leave, Rect::new(r.x, r.y, w, r.h), tr(S::TlLeave).into(), true);
                    Rect::new(r.x + w + 8.0, r.y, r.w - w - 8.0, r.h)
                } else {
                    add(Action::Leave, self.action_rects().0[1], tr(S::TlLeave).into(), true);
                    r
                };
                let asked = a == Action::Again && n.again_for == Some(n.n);
                let saving = a == Action::Start && n.host_setup.starting();
                let label = if asked { tr(S::PkWaitOthers) } else if saving { tr(S::Saving) } else { tr(s) };
                let setup = n.phase == Some(Phase::Results) && n.host && !n.code.is_empty() && !seatless;
                let share = !setup && self.view.is_none();
                if share && !self.lay.mode.upright() {
                    add(Action::Share, self.action_rects().0[0], tr(S::TlShare).into(), !n.code.is_empty());
                }
                let r = if setup || share && self.lay.mode.upright() {
                    let w = r.w * SETUP_SHARE;
                    let mid = Rect::new(r.x, r.y, w, r.h);
                    if share {
                        add(Action::Share, mid, tr(S::TlShare).into(), !n.code.is_empty());
                    } else {
                        add(Action::Setup, mid, tr(S::TlSetup).into(), n.host_setup.can_reopen() && !n.conn.status().down());
                    }
                    Rect::new(r.x + w + 8.0, r.y, r.w - w - 8.0, r.h)
                } else {
                    r
                };
                add(a, r, label.into(), seatless || (n.phase == Some(Phase::Results) && !asked) || (a == Action::Start && n.host && !saving && (n.code.is_empty() || n.players() >= 2)));
                return out;
            }
        }
        // Offline, a hand over and the run going on: the next hand.
        if self.net.is_none() && self.table.as_ref().is_some_and(|t| t.is_over()) && self.settled() && !self.run_over() {
            add(Action::Again, self.next_rect(), tr(S::PkNextHand).into(), true);
            return out;
        }
        let (main, presets) = self.action_rects();
        let call = self.view.as_ref().map_or(0, |v| v.to_call);
        let can_raise = self.ready() && self.view.as_ref().is_some_and(|v| v.can_raise);
        // Not this player's turn yet, still in the hand: choose ahead.
        // Not while all in (no turn will come) or while a move awaits the
        // server's answer (it would be kept for the next turn by mistake).
        let mine = self.me();
        let waiting_ack = self.net.as_ref().is_some_and(|n| n.sent == Some((n.n, n.ply)));
        let ahead = !self.ready()
            && self.seated()
            && !waiting_ack
            && self.view.as_ref().is_some_and(|v| !v.over && !v.folded[mine.min(v.folded.len() - 1)] && v.stacks.get(mine).copied().unwrap_or(0) > 0 && self.status == Status::Running);
        let (fold, call_label) = if ahead {
            (tr(S::PkPreCheckFold).to_string(), tr(S::PkPreCallAny).to_string())
        } else if call == 0 {
            (tr(S::PkFold).to_string(), tr(S::PkCheck).to_string())
        } else {
            // The share of the pot the call is: the odds a call needs.
            let pot = self.view.as_ref().map_or(0, |v| v.pot);
            (tr(S::PkFold).to_string(), call_label(call, pot))
        };
        let free = self.move_guard <= 0.0;
        add(Action::Fold, main[0], fold, (self.ready() || ahead) && free);
        add(Action::Call, main[1], call_label, (self.ready() || ahead) && free);
        let me = self.me();
        let capped = self.ready() && !can_raise && self.view.as_ref().is_some_and(|v| v.stacks.get(me).copied().unwrap_or(0) > v.to_call);
        add(
            Action::Raise,
            main[2],
            if can_raise && self.view.as_ref().is_some_and(|v| self.raise >= v.max_raise) {
                tr(S::PkAllIn).trim_end_matches('!').to_string()
            } else if can_raise {
                raise_label(self.raise)
            } else if capped {
                tr(S::PkCapReached).into()
            } else {
                tr(S::PkRaise).into()
            },
            can_raise && free,
        );
        let preflop = self.view.as_ref().is_some_and(|v| v.street == 0);
        for (i, (a, label)) in [
            (Action::Less, "-".to_string()),
            (Action::Half, if preflop { i18n::filled(S::PkTimesBlind, &[3, 3]) } else { tr(S::PkHalf).to_string() }),
            (Action::PotSize, if preflop { i18n::filled(S::PkTimesBlind, &[4, 4]) } else { tr(S::PkPotSize).to_string() }),
            (Action::Max, tr(S::PkMax).to_string()),
            (Action::More, "+".to_string()),
        ]
        .into_iter()
        .enumerate()
        {
            add(a, presets[i], label, can_raise && free);
        }
        out
    }

    fn action_rects(&self) -> ([Rect; 3], [Rect; 5]) {
        let (a, mut main, mut presets) = (self.lay.actions, [Rect::default(); 3], [Rect::default(); 5]);
        let upright = self.lay.mode.upright();
        let row = if upright { 44.0 } else if self.lay.mode == crate::table::Mode::Desk { 48.0 } else { 44.0 };
        let top = if upright { a.y } else { a.bottom() - 5.0 * row - 24.0 };
        for (i, r) in main.iter_mut().enumerate() {
            let w = (a.w - 16.0) / 3.0;
            *r = if upright { Rect::new(a.x + i as f32 * (w + 8.0), a.y + 52.0, w, a.h - 52.0) } else { Rect::new(a.x, top + (i + 2) as f32 * (row + 6.0), a.w, row) };
        }
        for (i, r) in presets.iter_mut().enumerate() {
            let (cell, k) = if upright { ((a.w - 24.0) / 5.0, (i, 0)) } else { ((a.w - 12.0) / 3.0, (i % 3, i / 3)) };
            *r = Rect::new(a.x + k.0 as f32 * (cell + 6.0), top + k.1 as f32 * (row + 6.0), cell, row);
        }
        (main, presets)
    }

    fn next_rect(&self) -> Rect {
        let main = self.action_rects().0;
        if self.lay.mode.upright() {
            Rect::new(self.lay.actions.x, main[0].y, self.lay.actions.w, main[0].h)
        } else {
            main[2]
        }
    }
    fn click(&mut self, a: Action) {
        match a {
            Action::Easy => {
                self.run += 1;
                let seed = crate::harness::param("seed")
                    .map_or_else(|| rnd_index(1_000_000) as u64, u64::from)
                    + self.run
                    - 1;
                self.start(seed, Level::Easy);
            }
            Action::Quick | Action::Create | Action::Code => {
                let n = self.net.get_or_insert_with(Net::new);
                self.asked = None;
                match a {
                    Action::Quick => n.conn.join(Join::Quick, &format!("poker:{ROOM_ID}")),
                    Action::Create => n.conn.join(Join::Create, &create_arg()),
                    _ => self.asked = Some(tables::Asked::new(n.conn.as_mut(), true)),
                }
                self.screen = Screen::Online;
                self.online_at = self.clock;
            }
            Action::Leave if self.net.as_ref().is_some_and(|n| n.phase == Some(Phase::Results)) && self.clock - self.over_at < crate::card_ui::LEAVE_GUARD => {}
            Action::Back | Action::Leave => {
                if let Some(n) = self.net.as_mut().filter(|_| self.asked.is_none()) {
                    n.conn.leave();
                }
                self.asked = None;
                self.net = None;
                self.view = None;
                self.screen = Screen::Rooms;
            }
            Action::Again if self.net.is_none() => self.next_hand(),
            Action::Start | Action::Again => {
                if let Some(n) = &mut self.net {
                    if a == Action::Start {
                        n.host_setup.start(n.conn.as_mut());
                    } else if n.host_setup.send_once(&mut n.flying, n.conn.as_mut(), ClientMsg::Again) {
                        n.again_for = Some(n.n);
                    }
                }
            }
            Action::Share => {
                if let Some(n) = &mut self.net {
                    n.conn.share();
                }
            }
            Action::Setup => {
                if let Some(n) = self.net.as_mut().filter(|n| n.host && !n.code.is_empty() && n.phase == Some(Phase::Results)) {
                    n.host_setup.reopen(n.conn.as_mut());
                }
            }
            Action::Fold | Action::Call if !self.ready() => {
                let call = self.view.as_ref().map_or(0, |v| v.to_call);
                self.pre = if self.pre.is_some_and(|p| p.0 == a) { None } else { Some((a, call)) };
            }
            Action::Fold => self.act(Move::Fold),
            Action::Call => self.act(if self.view.as_ref().is_some_and(|v| v.to_call > 0) {
                Move::Call
            } else {
                Move::Check
            }),
            Action::Raise => self.act(Move::RaiseTo(self.raise)),
            Action::Half | Action::PotSize | Action::Max => {
                if let Some(to) = self.preset(a) {
                    self.raise = to;
                }
            }
            Action::Less | Action::More => {
                if let Some(v) = &self.view {
                    self.raise = if a == Action::Less {
                        self.raise.saturating_sub(self.blind())
                    } else {
                        self.raise + self.blind()
                    };
                    self.raise = self
                        .raise
                        .max(v.min_raise.min(v.max_raise))
                        .min(v.max_raise);
                }
            }
            Action::SeatAdd(seat) | Action::SeatLevel(seat) | Action::SeatOff(seat) => {
                if let Some(n) = &mut self.net {
                    let level = match a {
                        Action::SeatAdd(_) => Some(1),
                        Action::SeatLevel(_) => Some(tables::next_level(n.level(seat as usize).max(0) as u8, 1)),
                        _ => None,
                    };
                    let table = n.levels.get(seat as usize).map_or(-2, |&l| l.into());
                    n.host_setup.tap(SetupKey::Seat(seat), table, level.map_or(-2, i64::from), ClientMsg::Seat { seat, bot: level });
                }
            }
            Action::ChipsLess | Action::ChipsMore => {
                if let Some(n) = &mut self.net {
                    let (chips, blind) = tables::step(&tables::PRACTICE_POKER, n.practice(), a == Action::ChipsMore);
                    n.host_setup.tap(SetupKey::Practice, chips_value((n.chips, n.blind)), chips_value((chips, blind)), ClientMsg::PracticeChips { chips, blind });
                }
            }
        }
    }
}
fn text(s: &str, x: f32, y: f32, size: f32, c: Color) {
    kit::figures(s, x, y, size, c);
}
/// "1000 chips · blinds 10/20": the table's practice amounts.
fn practice_line(n: &Net) -> String {
    let (chips, blind) = n.practice();
    let (chips, small, big) = (kit::num(chips.into(), false), kit::num((blind / 2).into(), false), kit::num(blind.into(), false));
    format!("{chips} {} · {} {small}/{big}\n{chips} · {small}/{big}", tr(S::PkStartChips), tr(S::PkBlinds))
}

fn chips_value((chips, blind): (u32, u32)) -> i64 {
    i64::from(chips) << 32 | i64::from(blind)
}

fn chips_of(value: i64) -> (u32, u32) {
    ((value >> 32) as u32, value as u32)
}

fn panel(r: Rect, c: Color) {
    art::rrect(r, 12.0, c);
    art::rrect(
        Rect::new(r.x + 2.0, r.y + 2.0, r.w - 4.0, r.h - 4.0),
        10.0,
        PANEL,
    );
}
/// A row of cards; from the `from`th on they turn over one after another,
/// starting at clock time `at`.
fn cards_row(hand: &[Card], center: Vec2, width: f32, clock: f32, from: usize, at: f32, lit: CardSet) {
    let count = hand.len();
    for (i, &c) in hand.iter().enumerate() {
        let k = if i < from { 1.0 } else { (clock - at - (i - from) as f32 * 0.12) / 0.28 };
        deck::flip(
            center + vec2((i as f32 - (count as f32 - 1.0) / 2.0) * (width + 7.0), 0.0),
            width,
            c,
            k,
            Look { lit: lit.contains(c) as u8 as f32, ..PLAIN },
            clock,
        );
    }
}

/// Hole cards in poker order: the higher (ace high) on the right.
fn by_rank(cards: CardSet) -> Vec<Card> {
    (0..13).flat_map(|r| cards.iter().filter(move |c| c.rank().ace_high() == r)).collect()
}

fn call_label(call: u32, pot: u32) -> String {
    format!("{w} {call} · {}%\n{w} {call}\n{call}", call * 100 / (pot + call).max(1), w = tr(S::PkCall), call = kit::num(call.into(), false))
}

fn raise_label(raise: u32) -> String {
    let word = tr(S::PkRaise).split(' ').next().unwrap_or_default();
    format!("{} {raise}\n{word} {raise}\n{raise}", tr(S::PkRaise), raise = kit::num(raise.into(), false))
}

use crate::table_ui::{self, SEAT_COLORS};

impl Poker {
    fn seat_accent(seat: usize) -> Color {
        SEAT_COLORS[seat % 6]
    }

    fn seat_name(&self, seat: usize) -> &str {
        self.net.as_ref().and_then(|n| n.names.get(seat)).map_or(NAMES[seat % 6], String::as_str)
    }

    /// The table: seats round the felt, the pot over the board, the
    /// player's cards large at the bottom.
    fn draw_table(&self, sz: Vec2) {
        // Under reduced motion the table holds still (bobs, pulses, twinkle).
        let t = if calm() { 0.0 } else { self.clock };
        if let Some(n) = self.net.as_ref().filter(|n| n.setup() && self.view.is_none()) {
            return self.draw_setup(n);
        }
        let n = self.view.as_ref().map_or_else(|| self.net.as_ref().map_or(6, |n| n.names.len()), |v| v.stacks.len()).max(2);
        let me = self.me();
        let online = self.net.is_some();
        let win = self.winning_cards();
        for (k, pod) in self.lay.seats.iter().enumerate() {
            let seat = (me + k + 1) % n;
            let v = self.view.as_ref();
            let folded = v.is_some_and(|v| v.folded[seat]);
            let turn = v.is_some_and(|v| !v.over && v.turn as usize == seat);
            let col = Self::seat_accent(seat);
            let name = self.seat_name(seat);
            // Under the name: after the hand what the seat won or lost,
            // folded, or the stack; waiting, the host and who is ready.
            let delta = v.filter(|v| v.over && self.settled()).map(|v| v.stacks[seat] as i64 - self.start_stacks[seat] as i64);
            let stack = match delta {
                Some(d) if d != 0 => kit::num(d, true),
                _ => v.map_or(String::new(), |v| kit::num(self.stack_of(v, seat).into(), false)),
            };
            let marks = self.net.as_ref().and_then(|n| n.marks.get(seat).copied()).unwrap_or_default();
            // Before a hand: a bot and its level.
            let level = self.net.as_ref().and_then(|n| n.levels.get(seat)).filter(|&&l| l >= 0).map(|&l| format!("{} · {l}\n{l}", tr(S::TlBotTag), l = tables::level_name(l as u8)));
            let hand = v.filter(|v| v.over && !v.shown[seat].is_empty()).and_then(|v| self.hand_label(v.shown[seat]));
            let tag = match v {
                Some(_) if hand.is_some() => Some((hand.as_deref().unwrap_or(""), if self.leader == Some(seat) { pal::WHITE } else { AMBER })),
                Some(_) if delta.is_some_and(|d| d != 0) => Some((stack.as_str(), if delta > Some(0) { deck::pal().pos } else { deck::pal().neg })),
                Some(_) if folded => Some((tr(S::PkFolded), deck::pal().text_mid)),
                Some(_) => Some((stack.as_str(), AMBER)),
                None if level.is_some() => Some((level.as_deref().unwrap_or(""), AMBER)),
                None if marks.0 => Some((tr(S::TlHostTag), AMBER)),
                None if marks.1 => Some((tr(S::TlReadyTag), TEAL)),
                None => None,
            };
            // Online the server says who sits where: a bot, a person, nobody.
            let kind = self.net.as_ref().and_then(|n| n.levels.get(seat).copied());
            let robot = table_ui::Face::Bot(table_ui::robot_of(name));
            let face = match kind {
                Some(-2) => table_ui::Face::Empty,
                Some(-1) => table_ui::Face::Human { name, here: true },
                Some(_) => robot,
                None if online => table_ui::Face::Human { name, here: true },
                None => robot,
            };
            let timer = self.net.as_ref().filter(|n| turn && n.turn_left > 0.0).map(|n| n.turn_left / n.turn_total.max(1.0));
            let shown = v.is_some_and(|v| v.over && !v.shown[seat].is_empty());
            if v.is_some() && !shown && !folded && self.dealt(seat, 1) {
                // Their two cards, face down, until a showdown.
                for j in 0..2 {
                    let (at, turn) = self.tucked(pod, j);
                    deck::back(at, 20.0, turn);
                }
            }
            let line;
            let (name, tag) = match tag.filter(|_| !pod.tag) {
                Some((t, _)) => {
                    let t = t.lines().next().unwrap_or(t);
                    line = if v.is_some() { format!("{name} {t}\n{t}") } else { format!("{name} {t}\n{name}") };
                    (line.as_str(), None)
                }
                None => (name, tag),
            };
            table_ui::seat(&table_ui::Seat { pos: pod.at, r: pod.r / 1.15, accent: col, face, name, tag, turn, timer, out: folded, dealer: v.is_some_and(|v| v.button as usize == seat), field_w: sz.x, plate: Some(pod.plate) }, t);
            let (act, amount) = self.acts[seat];
            if act > 0 && v.is_some_and(|v| !v.over) {
                let word = tr([S::PkCheck, S::PkCall, S::PkRaise, S::PkFolded, S::PkAllIn][act as usize - 1]);
                let s = if amount > 0 && act < 5 { format!("{word} {}", kit::num(amount.into(), false)) } else { word.to_string() };
                let c = [TEAL, TEAL, AMBER, pal::DIM, pal::RED][act as usize - 1];
                crate::card_ui::marker(pod.chip, &s, alpha(c, 0.9), INK);
            }
            if let Some(v) = v.filter(|_| shown) {
                cards_row(&by_rank(v.shown[seat]), pod.cards.center(), (pod.cards.w - 7.0) / 2.16, t, 0, self.over_at, win);
                self.draw_odds(seat, pod.odds);
            }
        }
        let starts = self.net.as_ref().filter(|n| n.starts_in > 0.5).map(|n| tr(S::PkStartsIn).replace("{}", &fixed(n.starts_in.ceil(), 0).to_string()));
        let Some(v) = &self.view else {
            // Without a seat (given up for idle hands): say so; SIT DOWN is below.
            let (line, block) = (self.waiting_line(24.0), self.waiting_line(96.0));
            let (x, y, room) = (line.center().x, line.bottom(), block.w);
            let status = self.net_status().unwrap_or(tr(if self.seatless() { S::TlErrSeatLost } else { S::TlWaitingHost }));
            kit::label(status, x, y - 5.0, 18.0, line.w, 12.0, pal::WHITE, 0.5);
            let x = block.center().x;
            if let Some(nt) = self.net.as_ref().filter(|n| !n.code.is_empty()) {
                label(format_args!("{} {}", tr(S::TlRoomCode), nt.code), |s| kit::label(s, x, y + 24.0, 14.0, room, 12.0, AMBER, 0.5));
            }
            if let Some(st) = &starts {
                kit::label(st, x, y + 48.0, 15.0, room, 12.0, TEAL, 0.5);
            }
            if let Some(nt) = self.net.as_ref().filter(|n| n.chips > 0) {
                kit::label(&practice_line(nt), x, y + 72.0, 14.0, room, 12.0, AMBER, 0.5);
            }
            return;
        };
        // The pot over the board, the board large in the middle.
        let l = &self.lay;
        let (bw, by) = (l.pile_cw, l.pile_at.y);
        let pot = if v.over { v.contributed.iter().sum() } else { v.pot };
        let at = self.pot_at() + vec2(0.0, 6.0);
        label(format_args!("{} {}", tr(S::PkPot), kit::num(pot.into(), false)), |s| kit::label(s, at.x, at.y, 16.0, 2.0 * table::POT_HALF, 12.0, AMBER, 0.5));
        // Five fixed places: empty ones are outlined; a runout turns its
        // cards at its own pace, the river squeezed slowly.
        let shown = self.board_shown();
        for i in 0..5 {
            let c = vec2(l.pile_at.x + (i as f32 - 2.0) * (bw + 6.0), by);
            match (self.board_order.get(i), self.runout) {
                (Some(&card), Some(r)) if i >= r.from => {
                    let k = (t - r.time(i)) / table_ui::Runout::turn(i);
                    let look = Look { lit: win.contains(card) as u8 as f32, ..PLAIN };
                    if i == 4 && k < 1.0 && !calm() {
                        if k > 0.0 {
                            deck::peek(c, bw, card, k, t);
                        } else {
                            deck::back(c, bw, 0.0);
                        }
                    } else if i < shown || k > 0.0 {
                        deck::flip(c, bw, card, k, look, t);
                    } else {
                        deck::back(c, bw, 0.0);
                    }
                }
                (Some(&card), _) => {
                    let k = if i < self.board_from { 1.0 } else { (t - self.board_at - (i - self.board_from) as f32 * 0.12) / 0.28 };
                    deck::flip(c, bw, card, k, Look { lit: win.contains(card) as u8 as f32, ..PLAIN }, t);
                }
                _ => {
                    let r = Rect::new(c.x - bw / 2.0, by - bw * 0.72, bw, bw * 1.44);
                    art::rrect(r, 7.0, alpha(pal::WHITE, 0.14));
                    art::rrect(Rect::new(r.x + 1.5, r.y + 1.5, r.w - 3.0, r.h - 3.0), 6.0, alpha(hex(0x000000), 0.2));
                }
            }
        }
        // Not seated (watching until a seat frees): the seat at the bottom
        // is drawn like any other, with no cards of "yours".
        if !self.seated() {
            let s = me.min(v.stacks.len() - 1);
            let st = kit::num(self.stack_of(v, s).into(), false);
            let face = table_ui::Face::Human { name: self.seat_name(s), here: true };
            table_ui::seat(&table_ui::Seat { pos: self.hole().0, r: 22.0, accent: SEAT_COLORS[s % 6], face, name: self.seat_name(s), tag: Some((st.as_str(), AMBER)), turn: !v.over && v.turn as usize == s, field_w: sz.x, ..Default::default() }, t);
        }
        // The player's cards, large, and their stack and bet.
        let i = me.min(v.stacks.len() - 1);
        let ((hc, hw), (hx, hy)) = (self.hole(), (self.hole().0.x, self.hole().0.y));
        let open = if v.over || deck::settings().auto_flip { 1.0 } else { self.peek };
        for (j, &c) in by_rank(v.mine).iter().enumerate() {
            if !self.dealt(i, j) {
                continue;
            }
            let at = hc + vec2((j as f32 - 0.5) * (hw + 7.0), 0.0);
            if deck::settings().auto_flip && !v.over {
                let landed = self.hole_at + self.deal_time();
                deck::flip(at, hw, c, (t - landed) / 0.2 - j as f32 * 0.4, Look { lit: win.contains(c) as u8 as f32, ..PLAIN }, t);
            } else if open >= 1.0 {
                deck::face(at, hw, c, Look { lit: win.contains(c) as u8 as f32, dim: v.folded[i] as u8 as f32 * 0.5, ..PLAIN }, t);
            } else {
                deck::peek(at, hw, c, open, t);
            }
        }
        if open < 1.0 && !v.folded[i] && self.dealt(i, 1) {
            let s = tr(S::PkPeekHint);
            let w = text_width(s, 13.0) + 18.0;
            art::rrect(Rect::new(hx - w / 2.0, hy - 17.0, w, 24.0), 12.0, alpha(hex(0x000000), 0.6));
            text(s, hx, hy, 13.0, pal::WHITE);
        }
        if v.folded[i] {
            text(tr(S::PkFolded), hx, hy + 6.0, 16.0, alpha(pal::WHITE, 0.9));
        }
        if v.button as usize == i {
            table_ui::dealer_mark(vec2(l.hand.x - 12.0, l.hand.y + 10.0));
        }
        if self.seated() {
            let all_in = v.stacks[i] == 0 && !v.over && !v.folded[i];
            let tag = if all_in { tr(S::PkAllIn) } else { "" };
            let (c, stack) = (l.hero.center(), kit::num(self.stack_of(v, i).into(), false));
            label(format_args!("{you}  {stack}  {tag}\n{you}  {stack}\n{stack}", you = tr(S::You)), |s| kit::label(s, c.x, c.y + 5.0, 14.0, l.hero.w, 12.0, if all_in { pal::RED } else { pal::WHITE }, 0.5));
        }
        // The player's hand by name, once the flop is out and the cards open.
        if let Some(name) = self.hand_label(v.mine).filter(|_| open >= 1.0 && !v.folded[i]) {
            let (c, lead) = (l.combo, self.leader == Some(i) && !self.settled());
            kit::label(&name, c.center().x, c.y + 17.0, 14.0, c.w, 12.0, if lead { pal::WHITE } else { AMBER }, 0.5);
            self.draw_odds(i, Rect::new(c.x, c.y + 24.0, c.w, 14.0));
        }
        self.draw_chips(v, t);
        self.draw_deal(t);
        // Whose turn, or the end of the hand.
        let (line_y, line) = (l.prompt.center().y + 5.0, self.prompt_line(v));
        let hurry = self.net.as_ref().is_some_and(|n| self.ready() && n.turn_left > 0.0 && n.turn_left < 5.0);
        kit::label(&line, l.prompt.center().x, line_y, 15.0, l.prompt.w, 12.0, if hurry { pal::RED } else if self.ready() { TEAL } else { alpha(pal::WHITE, 0.8) }, 0.5);
    }
}

impl Poker {
    fn prompt_line(&self, v: &cards::poker::SeatView) -> String {
        if let Some(status) = self.net_status() {
            return status.to_string();
        }
        let starts = self.net.as_ref().filter(|n| n.starts_in > 0.5 && v.over && self.settled()).map(|n| tr(S::PkStartsIn).replace("{}", &fixed(n.starts_in.ceil(), 0).to_string()));
        let mut line = if v.over && !self.settled() {
            tr(S::PkAllIn).to_string()
        } else if let Some((w, gain)) = self.winner() {
            // Every seat that won as much (a split pot) is named.
            let name = v
                .stacks
                .iter()
                .enumerate()
                .filter(|&(i, &st)| st.saturating_sub(self.start_stacks[i]) == gain)
                .map(|(i, _)| if i == self.me() { tr(S::You).to_string() } else { self.seat_name(i).to_string() })
                .collect::<Vec<_>>()
                .join(" & ");
            let head = format!("{name} {}", kit::num(gain.into(), true));
            let hand = self.open_hands().iter().find(|h| h.0 == w).filter(|_| v.board.len() == 5).map(|h| table_ui::hand_name(h.1.union(v.board)));
            match hand {
                Some(h) => format!("{head} · {h}\n{head}"),
                None => head,
            }
        } else if v.over {
            tr(S::TlHandOver).to_string()
        } else if self.ready() {
            tr(S::PkYourTurn).to_string()
        } else {
            tr([S::PkPreflop, S::PkFlop, S::PkTurn, S::PkRiver][v.street as usize % 4]).to_string()
        };
        if let Some(nt) = self.net.as_ref().filter(|n| n.turn_left > 0.0 && self.ready()) {
            let _ = write!(line, "  {}s", fixed(nt.turn_left.ceil(), 0));
        }
        if let Some(st) = starts {
            line = line.replace('\n', &format!(" · {st}\n")) + &format!(" · {st}\n{st}");
        }
        line
    }

    /// A hand's name from the board in view.
    fn hand_label(&self, hole: CardSet) -> Option<String> {
        let shown = self.board_known();
        if shown < 3 {
            return None;
        }
        Some(table_ui::hand_name(hole.union(CardSet::of(&self.board_order[..shown]))))
    }

    fn draw_odds(&self, seat: usize, r: Rect) {
        let Some(&(_, e)) = self.odds.iter().find(|o| o.0 == seat).filter(|_| !self.settled()) else { return };
        let w = r.w.min(150.0);
        let track = Rect::new(r.center().x - w / 2.0, r.y + 5.0, w - ODDS_TEXT, 4.0);
        art::rrect(track, 2.0, alpha(pal::WHITE, 0.15));
        art::rrect(Rect::new(track.x, track.y, track.w * clampf(e, 0.0, 1.0), 4.0), 2.0, if seat == self.me() { TEAL } else { alpha(pal::WHITE, 0.6) });
        label(format_args!("{}%", fixed(e * 100.0, 0)), |s| kit::label(s, track.x + w, r.y + 11.0, 13.0, ODDS_TEXT - 4.0, 12.0, pal::WHITE, 1.0));
    }

    /// Whether the `j`th card (0 or 1) of `seat` has landed in this deal.
    fn dealt(&self, seat: usize, j: usize) -> bool {
        let v = match &self.view {
            Some(v) => v,
            None => return false,
        };
        let n = v.stacks.len().max(2);
        let order = (seat + n - (v.button as usize + 1) % n) % n + j * n;
        calm() || self.clock - self.hole_at >= order as f32 * DEAL_GAP + DEAL_FLY
    }

    /// Cards flying from the dealer to each seat, face down, two rounds.
    fn draw_deal(&self, t: f32) {
        let Some(v) = &self.view else { return };
        let age = t - self.hole_at;
        if age >= self.deal_time() {
            return;
        }
        let n = v.stacks.len().max(2);
        let (_, hw) = self.hole();
        for k in 0..2 * n {
            let seat = (v.button as usize + 1 + k) % n;
            let u = (age - k as f32 * DEAL_GAP) / DEAL_FLY;
            if (0.0..1.0).contains(&u) {
                let mine = seat == self.me();
                let to = match self.pod_of(seat) {
                    Some(pod) if !mine => self.tucked(pod, k / n).0,
                    _ => self.seat_at(seat) + vec2(((k / n) as f32 - 0.5) * (hw + 7.0), 0.0),
                };
                let w = if mine { hw } else { 20.0 };
                deck::back(deck::flight(self.pot_at(), to, u, 40.0), 30.0 + (w - 30.0) * u, u * 5.0);
            }
        }
    }

    /// Bets sliding out to their markers, gathered into the pot at the end
    /// of a round, and the pot sliding to the winner.
    fn draw_chips(&self, v: &cards::poker::SeatView, t: f32) {
        let ease = |u: f32| if calm() { 1.0 } else { crate::art::ease_out(clampf(u, 0.0, 1.0)) };
        if !v.over {
            for (s, &b) in v.bets.iter().enumerate() {
                if b > 0 {
                    let p = self.seat_at(s).lerp(self.marker(s), ease((t - self.bet_at[s]) / 0.3));
                    table_ui::chip(p, b, 1.0);
                }
            }
        }
        let u = (t - self.swept.1) / 0.4;
        if (0.0..1.0).contains(&u) && !calm() {
            for (s, &b) in self.swept.0.iter().enumerate() {
                if b > 0 {
                    table_ui::chip(self.marker(s).lerp(self.pot_at(), ease(u)), b, 1.0);
                }
            }
        }
        if v.over {
            if let Some((w, gain)) = self.winner() {
                let u = (t - self.settle_time() - 0.3) / 0.5;
                if u < 1.6 {
                    table_ui::chip(self.pot_at().lerp(self.seat_at(w), ease(u)), gain, 1.0);
                }
            }
        }
    }

    /// The seat that won the most this hand, and how much, once it is over.
    fn winner(&self) -> Option<(usize, u32)> {
        let v = self.view.as_ref().filter(|v| v.over && self.settled())?;
        v.stacks.iter().enumerate().map(|(i, &s)| (i, s.saturating_sub(self.start_stacks[i]))).filter(|&(_, g)| g > 0).max_by_key(|&(_, g)| g)
    }

    /// At a showdown: the winner's best five cards (hole and board).
    fn winning_cards(&self) -> CardSet {
        let (Some(v), Some((w, _))) = (self.view.as_ref(), self.winner()) else { return CardSet::EMPTY };
        let hole = if w == self.me() { v.mine } else { v.shown.get(w).copied().unwrap_or(CardSet::EMPTY) };
        if hole.is_empty() || v.board.len() < 3 {
            return CardSet::EMPTY;
        }
        cards::poker::best_five(hole.union(v.board))
    }
}

impl Poker {
    /// The host's seat setup in a private room before a hand: a row per
    /// other seat (its + BOT, level and X buttons are drawn with the
    /// others), then the practice chips and blind.
    fn draw_setup(&self, n: &Net) {
        let count = n.levels.len();
        for local in 1..count {
            panel(self.setup_row(local)[0], alpha(TEAL, 0.25));
            let (what, room) = self.setup_label(n, local);
            kit::label(&what, room.center().x, room.center().y + 6.0, 15.0, room.w, 12.0, pal::WHITE, 0.5);
        }
        let [row, .., off] = self.setup_row(6);
        panel(row, alpha(AMBER, 0.2));
        kit::label(&practice_line(n), row.center().x, row.center().y + 6.0, 15.0, row.w - 2.0 * off.w - 16.0, 12.0, AMBER, 0.5);
        let hint = self.setup_hint();
        kit::label(self.setup_line(n), hint.center().x, hint.bottom() - 6.0, 13.0, hint.w, 12.0, AMBER, 0.5);
        if !n.code.is_empty() {
            let f = self.lay.felt;
            label(format_args!("{} {}", tr(S::TlRoomCode), n.code), |s| kit::label(s, f.center().x, f.y + 34.0, 13.0, f.w - 32.0, 12.0, TEAL, 0.5));
        }
    }
}

impl ArcadeGame for Poker {
    fn id(&self) -> &'static str {
        "poker"
    }
    fn title(&self) -> &'static str {
        "Poker"
    }
    fn accent(&self) -> Color {
        TEAL
    }
    fn controls_hint(&self) -> [&'static str; 2] {
        [
            "Click an action to play Hold'em",
            "Your two cards + five shared",
        ]
    }
    fn touch_controls(&self) -> TouchControls {
        TouchControls::Pointer
    }
    fn layout(&mut self, p: bool) -> Vec2 {
        self.portrait = p;
        self.size()
    }
    fn layout_fluid(&mut self, size: Vec2, insets: crate::ui::Insets) -> bool {
        let players = self.view.as_ref().map_or_else(|| self.net.as_ref().map_or(ROOM_SEATS, |n| n.names.len()), |v| v.stacks.len());
        self.lay = crate::table::layout(crate::table::Kind::Poker { players, online: self.net.is_some() }, size, insets);
        if self.fluid() {
            self.portrait = self.lay.mode.upright();
        }
        self.fluid()
    }
    fn reset(&mut self) {
        let ours = self.asked.is_none() && self.net.as_ref().is_some_and(|n| n.conn.current());
        let open = ours && self.net.as_ref().is_some_and(|n| n.conn.status().active());
        let start = START.with(|s| s.borrow_mut().take());
        match (&start, self.net.as_mut().filter(|_| open)) {
            (None | Some(tables::Start::Table(_)), Some(_)) => return,
            (Some(tables::Start::Ask), Some(n)) => {
                self.asked = Some(tables::Asked::new(n.conn.as_mut(), true));
                self.screen = Screen::Online;
                self.online_at = self.clock;
                return;
            }
            _ => {}
        }
        if let Some(n) = self.net.as_mut().filter(|_| ours) {
            n.conn.leave();
        }
        let p = self.portrait;
        *self = Self::new();
        self.portrait = p;
        if let Some(start) = start {
            let mut n = Net::new();
            match start {
                tables::Start::Room(c) => n.conn.join(Join::Code, &format!("poker:{c}")),
                tables::Start::Table(t) => n.conn.join(Join::Resume, &t),
                tables::Start::Create => n.conn.join(Join::Create, &create_arg()),
                tables::Start::Ask => self.asked = Some(tables::Asked::new(n.conn.as_mut(), true)),
            };
            self.net = Some(n);
            self.screen = Screen::Online;
        }
    }
    fn update(&mut self, dt: f32, input: &Input) {
        self.taps.feed(dt, input.pointer, input.pointer_pressed, input.pointer_down);
        self.advance(dt, input);
        self.taps.guard(self.press_context());
        self.track_buttons();
    }
    fn draw(&self) {
        crate::sound::hush_music();
        let sz = self.size();
        self.unit_px.set(view_scale());
        if self.screen != Screen::Table {
            return self.draw_entry();
        }
        table::felt(self.lay.felt, self.portrait, deck::pal());
        self.draw_table(sz);
        for b in self.buttons() {
            let (kind, queued) = self.look(b.action);
            if queued && b.enabled {
                kit::armed(b.rect, kit::field_k());
            }
            kit::button(b.rect, &b.label, kind, b.enabled, self.taps.depth(b.rect), kit::field_k());
        }
        self.fx.draw();
        self.fx.draw_flash(sz);
        if let (Some(n), Screen::Table) = (&self.net, self.screen) {
            n.chat.draw(&self.chat_ctx(), self.clock);
        }
    }
    fn shake(&self) -> Vec2 {
        Vec2::ZERO
    }
    fn preview_height(&self) -> f32 {
        200.0
    }
    fn preview(&self, t: f32, w: f32) {
        art::rect(0.0, 0.0, w, 200.0, crate::theme::BG);
        table::felt(Rect::new(w * 0.05, 18.0, w * 0.9, 156.0), false, deck::pal());
        for (i, c) in [Card(44), Card(29), Card(10)].iter().enumerate() {
            deck::face(
                vec2(
                    w / 2.0 + (i as f32 - 1.0) * 62.0,
                    95.0 + (t + i as f32).sin() * 4.0,
                ),
                54.0,
                *c,
                PLAIN,
                t,
            );
        }
        text("Hold'em", w / 2.0, 182.0, 18.0, TEAL);
    }
    fn score(&self) -> u32 {
        self.score
    }
    fn status(&self) -> Status {
        self.status
    }
    fn hud_stats(&self, _out: &mut Vec<Stat>) {}
    fn end_reason(&self, out: &mut String) {
        if self.status != Status::Running {
            out.push_str(tr(if self.status == Status::Won {
                S::PkWhyWin
            } else {
                S::PkWhyLoss
            }));
        }
    }
    fn chrome(&self) -> Chrome {
        Chrome::Table
    }

    fn added(&self) -> u32 {
        super::day(2026, 11, 28)
    }

    fn interrupted(&mut self) {
        self.taps.cancel();
        if let Some(n) = self.net.as_mut() {
            n.chat.interrupted();
        }
    }

    fn live_while_paused(&self) -> bool {
        self.net.is_some()
    }

    fn leave_asks(&self) -> bool {
        self.net.as_ref().is_some_and(|n| n.phase == Some(Phase::Playing) && n.you.is_some())
    }

    fn left(&mut self) {
        if let Some(n) = self.net.as_mut().filter(|n| n.phase != Some(Phase::Playing) && n.conn.current()) {
            n.conn.leave();
        }
    }

    fn name(&self) -> &'static str {
        "Poker"
    }

    fn bar_line(&self, out: &mut String) -> (u32, Option<i32>) {
        if self.screen != Screen::Table {
            return (0, None);
        }
        let Some(n) = &self.net else {
            out.push_str(tr(S::LbPkPractice));
            let over = self.table.as_ref().is_some_and(|t| t.is_over());
            return (self.hand_no, (self.settled() && (over || self.hand_no > 1)).then(|| self.stacks[0] as i32 - STACK as i32));
        };
        if n.code.is_empty() {
            out.push_str(tr(S::LbQuick));
        } else {
            out.push_str(tr(S::BarRoom));
            out.push(' ');
            out.push_str(&n.code);
        }
        (n.n, None)
    }

    fn targets(&self, out: &mut Vec<(&'static str, Rect)>) {
        let p = self.picker();
        match self.screen {
            Screen::Rooms => {
                let online = tables::available();
                p.register(out, if online { &["practice", "quick"] } else { &["practice"] }, online);
            }
            Screen::Online => out.push(("back", p.tiles()[0])),
            Screen::Table => {
                let setup = self.net.as_ref().is_some_and(|n| n.setup());
                return out.push(("status", match self.view {
                    Some(_) => self.lay.prompt,
                    None if setup => self.setup_hint(),
                    None => self.waiting_line(24.0),
                }));
            }
        }
        out.push(("status", crate::card_ui::status_band(self.size(), p.status_y())));
    }

    fn probe(&self, out: &mut String) {
        let sz = self.size();
        let f = if self.fluid() { self.lay.field() } else { Rect::new(0.0, 0.0, sz.x, sz.y) };
        let frac = |p: Vec2| (fixed((p.x - f.x) / f.w, 4), fixed((p.y - f.y) / f.h, 4));
        let phase = match self.screen {
            Screen::Rooms => "rooms",
            Screen::Online => "online",
            Screen::Table => "play",
        };
        let _ = write!(
            out,
            "{{\"phase\":\"{phase}\",\"ready\":{},\"buttons\":{{",
            self.ready()
        );
        for (i, b) in self.buttons().iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            let (x, y) = frac(b.rect.center());
            let _ = write!(out, "\"{:?}\":[{x},{y},{}]", b.action, b.enabled);
        }
        out.push(char::from(125));
        if let Some(n) = &self.net {
            let _ = write!(
                out,
                ",\"online\":true,\"tablePhase\":\"{}\",\"ply\":{},\"hand\":{},\"you\":{},\"levels\":{:?},\"chips\":{},\"blind\":{}",
                match n.phase {
                    Some(Phase::Waiting) => "waiting",
                    Some(Phase::Playing) => "playing",
                    Some(Phase::Results) => "results",
                    Some(Phase::Closed) => "closed",
                    None => "",
                },
                n.ply,
                n.n,
                n.you.map_or(-1, i32::from),
                n.levels,
                n.chips,
                n.blind
            );
            if self.screen == Screen::Table {
                let cx = self.chat_ctx();
                let at = |r: Rect| {
                    let (x, y) = frac(r.center());
                    format!("[{x},{y}]")
                };
                let named: Vec<String> = n.chat.probe_buttons(&cx).into_iter().map(|(k, r)| format!("\"{k}\":{}", at(r))).collect();
                let _ = write!(out, ",\"chatButtons\":{{{}}}", named.join(","));
                n.chat.probe(out);
            }
        }
        if let Some(v) = &self.view {
            let _ = write!(
                out,
                ",\"street\":{},\"over\":{},\"mine\":{}",
                v.street, v.over, v.mine.0
            );
            let (x, y) = frac(self.hole().0);
            let _ = write!(out, ",\"hole\":[{x},{y}],\"peek\":{},\"dealing\":{},\"runout\":{},\"shown\":{}", fixed(self.peek, 2), self.clock - self.hole_at < self.deal_time(), self.runout.is_some() && !self.settled(), self.board_shown());
        }
        out.push('}');
    }
}

impl Poker {
    fn press_context(&self) -> u64 {
        use std::hash::{Hash, Hasher};
        let mut h = std::collections::hash_map::DefaultHasher::new();
        let online = self.net.as_ref().map(|n| (n.n, n.ply, &n.names, (0..n.levels.len()).map(|s| n.level(s)).collect::<Vec<_>>(), n.practice()));
        (self.screen as u8, self.portrait, self.hand_no, online, self.ready(), self.view.as_ref().map(|v| (v.turn, v.over))).hash(&mut h);
        h.finish()
    }

    fn track_buttons(&mut self) {
        let buttons = self.buttons();
        self.taps.track(|p| buttons.iter().any(|b| b.enabled && b.rect.contains(p)));
    }

    fn look(&self, a: Action) -> (Kind, bool) {
        let queued = self.pre.is_some_and(|p| p.0 == a);
        let kind = match a {
            Action::Fold | Action::Leave | Action::SeatOff(_) => Kind::Danger,
            Action::Call if self.pre.is_none() => Kind::Primary,
            _ if queued => Kind::Primary,
            _ => Kind::Secondary,
        };
        (kind, queued)
    }

    fn advance(&mut self, dt: f32, input: &Input) {
        let shown = self.screen;
        self.clock += dt;
        self.move_guard = (self.move_guard - dt.max(real_dt().min(0.1))).max(0.0);
        self.fx.update(dt);
        if self.asked.is_none() {
            self.receive(dt);
        }
        let landed = |age: f32| ((age - DEAL_FLY) / DEAL_GAP).floor() as i32;
        let age = self.clock - self.hole_at;
        self.watch_cards();
        if self.screen == Screen::Table && age < self.deal_time() && landed(age) > landed(age - dt) {
            crate::sound::play_card(crate::sound::Sfx::CardDeal, 0.8);
        }
        if !self.net.as_ref().is_some_and(|n| n.chat.modal()) {
            self.peek_input(input);
        }
        self.pace_runout();
        self.finish();
        if self.ready() {
            match self.pre.take() {
                Some((Action::Fold, _)) => self.act(if self.view.as_ref().is_some_and(|v| v.to_call > 0) { Move::Fold } else { Move::Check }),
                Some(_) => self.click(Action::Call),
                None => {}
            }
        }
        if let Some(n) = self.net.as_ref().filter(|_| self.ready()) {
            let second = n.turn_left.ceil();
            if n.turn_left > 0.0 && second <= 5.0 && second < self.warned {
                self.warned = second;
                crate::sound::play(if second <= 1.0 { crate::sound::Sfx::TimerLast } else { crate::sound::Sfx::TimerTick });
                if second == 5.0 {
                    crate::device::vibrate([15, 0, 0]);
                }
            }
        } else {
            self.warned = 6.0;
        }
        if self.status != Status::Running {
            return;
        }
        let cx = (self.screen == Screen::Table).then(|| self.chat_ctx());
        if let (Some(cx), Some(n)) = (cx, self.net.as_mut()) {
            let Net { chat, conn, flying, host_setup, .. } = n;
            chat.hold(host_setup.wait(), false);
            if chat.update(dt, input, &cx, &mut |msg| host_setup.send_once(flying, conn.as_mut(), msg)) {
                self.taps.cancel();
                return;
            }
        }
        if self.screen == Screen::Online {
            let age = self.clock - self.online_at;
            let answer = match (&self.asked, &self.net) {
                (Some(a), Some(n)) => a.answer(n.conn.as_ref(), age),
                _ => None,
            };
            if answer == Some(tables::Answer::Joined) || answer == Some(tables::Answer::Cancelled) {
                self.asked = None;
            }
            if answer == Some(tables::Answer::Joined) {
                self.net = self.net.take().map(|n| Net::on(n.conn));
                self.view = None;
                self.hand_key = None;
                self.my_turn = None;
                self.board_seen = 0;
                self.hole_seen = CardSet::EMPTY;
            }
            let idle = self.net.as_ref().is_some_and(|n| tables::came_to_nothing(n.conn.as_ref(), age));
            let kept = self.net.as_ref().is_some_and(|n| n.phase.is_some() && n.conn.status().active());
            if answer == Some(tables::Answer::Cancelled) && kept {
                self.screen = Screen::Table;
            } else if answer == Some(tables::Answer::Cancelled) || (self.asked.is_none() && idle) {
                self.net = None;
                self.screen = Screen::Rooms;
            }
        }
        if self.screen != shown {
            self.taps.cancel();
            return;
        }
        self.taps.guard(self.press_context());
        self.track_buttons();
        let buttons = self.buttons();
        if buttons.iter().any(|b| matches!(b.action, Action::Start | Action::Again) && (self.taps.tapped(b.rect) || self.taps.held(b.rect))) {
            self.move_guard = crate::card_ui::LEAVE_GUARD;
        }
        if let Some(b) = buttons.into_iter().find(|b| b.enabled && self.taps.tapped(b.rect)) {
            self.click(b.action);
        }
        if input.action_pressed {
            match self.screen {
                Screen::Rooms => self.click(Action::Easy),
                Screen::Table if self.move_guard <= 0.0 => self.click(Action::Call),
                _ => {}
            }
        }
        if self.net.is_none()
            && self
                .table
                .as_ref()
                .is_some_and(|t| !t.is_over() && t.turn != 0)
        {
            self.delay += dt;
            let t = self.table.as_ref().unwrap();
            let seed = self.seed ^ self.moves.wrapping_mul(0x9e3779b97f4a7c15);
            if self.search.is_none() {
                self.search = Some(Search::new(t.view(t.turn), t.turn, seed));
            }
            let mv = if self.level == Level::Easy {
                Some(cards::poker_bot::choose(
                    t.view(t.turn),
                    t.turn,
                    Level::Easy,
                    seed,
                ))
            } else {
                self.search.as_mut().unwrap().step(2)
            };
            if self.delay > 0.48 {
                if let Some(mv) = mv {
                    let t = self.table.as_mut().unwrap();
                    t.apply(t.turn, mv).expect("legal bot");
                    self.moves += 1;
                    self.sync();
                }
            }
        }

    }

    fn picker(&self) -> lobby::Picker {
        lobby::Picker::new(self.size(), self.unit_px.get(), self.portrait, lobby::Kind::Actions, 2)
    }

    fn draw_entry(&self) {
        let (p, pal) = (self.picker(), lobby::pal());
        let online = tables::available();
        p.header(pal, "Poker", tr(S::LbPkLine));
        if self.screen == Screen::Rooms {
            p.friends(pal, online, &self.taps);
            p.action(pal, 0, tr(S::LbPkPractice), tr(S::LbPkPracticeLine), true, true);
            p.action(pal, 1, tr(S::LbQuick), tr(if online { S::LbQuickLine } else { S::LbOffline }), online, false);
            return;
        }
        let age = self.clock - self.online_at;
        let invalid = self.asked.as_ref().zip(self.net.as_ref()).and_then(|(a, n)| a.answer(n.conn.as_ref(), age)) == Some(tables::Answer::Invalid);
        let (text, warn) = match self.net.as_ref().map(|n| (n.conn.status(), n.conn.error())) {
            _ if invalid => (tables::error_text("unknown_room"), true),
            Some((tables::Status::Failed, e)) if self.asked.is_none() => (tables::error_text(&e), true),
            Some((tables::Status::Reconnecting, _)) => (crate::kit::pick(tr(S::TlReconnecting), f32::MAX, 12.0, crate::table_ui::width), false),
            _ => (tr(S::TlConnecting), false),
        };
        p.waiting(pal, text, warn, tr(S::LbBack), &self.taps);
    }
}

fn act_sound(kind: u8, blinds: u32, volume: f32) {
    use crate::sound::{self, Sfx, CHIPS};
    match kind {
        1 => sound::play_card(Sfx::Knock, volume),
        2 | 3 => sound::chips(blinds, volume),
        4 => sound::play_card(Sfx::Fold, volume),
        5 => sound::chips(CHIPS as u32, volume),
        _ => {}
    }
}

#[cfg(test)]
mod cases;

#[cfg(test)]
mod tests {
    use super::*;

    fn seat_view(board: &str, bets: [u32; 2], turn: u8, over: bool) -> SeatView {
        SeatView {
            mine: CardSet::parse("As Kd").unwrap(),
            board: CardSet::parse(board).unwrap(),
            shown: vec![CardSet::EMPTY; 2],
            stacks: vec![900, 900],
            bets: bets.to_vec(),
            contributed: vec![100, 100],
            folded: vec![false; 2],
            turn,
            button: 0,
            street: 1,
            pot: 200,
            to_call: 0,
            min_raise: 20,
            max_raise: 900,
            can_raise: true,
            over,
        }
    }

    #[test]
    fn a_call_that_closes_the_betting_makes_a_sound() {
        let mut g = Poker::new();
        g.view = Some(seat_view("2c 7d 9h", [40, 0], 1, false));
        g.watch_cards();
        g.board_seen = 4;
        let before = crate::sound::played();
        g.view = Some(seat_view("2c 7d 9h Js", [0, 0], 1, false));
        g.watch_cards();
        assert_eq!(crate::sound::played(), before + 1, "the call that dealt the turn clicks");
        assert_eq!(g.acts[1], (0, 0), "no call badge carried onto the new street");

        let mut g = Poker::new();
        g.view = Some(seat_view("2c 7d 9h Js Qh", [60, 0], 1, false));
        g.watch_cards();
        let before = crate::sound::played();
        g.view = Some(seat_view("2c 7d 9h Js Qh", [60, 60], 1, true));
        g.watch_cards();
        assert_eq!(crate::sound::played(), before + 1, "the river call that ends the hand clicks");
        assert_eq!(g.acts[1].0, 2);
    }

    #[test]
    fn check_call_raise_fold_and_all_in_each_make_a_sound() {
        for kind in 1..=5 {
            let before = crate::sound::played();
            act_sound(kind, kind as u32, 1.0);
            assert_eq!(crate::sound::played(), before + 1, "kind {kind}");
        }
        let before = crate::sound::played();
        act_sound(0, 1, 1.0);
        assert_eq!(crate::sound::played(), before, "no action, no sound");
    }
    #[test]
    fn an_all_in_runout_shows_the_board_card_by_card_before_the_result() {
        let mut seen = false;
        for seed in 0..60u64 {
            let mut g = Poker::new();
            g.layout(true);
            g.start(seed, Level::Easy);
            let step = |g: &mut Poker| g.update(1.0 / 30.0, &Input::default());
            for _ in 0..600 {
                if g.ready() {
                    g.click(Action::Max);
                    g.click(Action::Raise);
                }
                step(&mut g);
                if g.runout.is_some() || g.status != Status::Running {
                    break;
                }
            }
            let Some(r) = g.runout else { continue };
            seen = true;
            assert_eq!(g.status, Status::Running, "no result before the board is shown");
            let mut counts = vec![g.board_shown()];
            let score = g.score;
            for _ in 0..2000 {
                if g.settled() {
                    break;
                }
                assert!(g.winner().is_none(), "no winner shown mid-runout");
                assert_eq!(g.score, score, "the score does not move mid-runout");
                let v = g.view.clone().unwrap();
                for s in 0..v.stacks.len() {
                    assert_eq!(g.stack_of(&v, s), g.start_stacks[s] - v.contributed[s], "stacks are shown unpaid");
                }
                assert!(g.board_known() <= g.board_shown(), "a card names hands only once fully turned");
                assert!(!g.buttons().iter().any(|b| b.action == Action::Again), "no next hand mid-runout");
                step(&mut g);
                counts.push(g.board_shown());
            }
            assert!(g.settled(), "the runout ends");
            assert!(counts.windows(2).all(|w| w[1] >= w[0]) && *counts.last().unwrap() == 5);
            let distinct: std::collections::BTreeSet<_> = counts.iter().collect();
            assert!(distinct.len() >= 5 - r.from, "one card at a time: {distinct:?}");
            break;
        }
        assert!(seen, "some seed ends in an all-in runout");
    }

    #[test]
    fn a_move_chosen_ahead_is_made_when_the_turn_comes_and_a_badge_shows_it() {
        let mut g = Poker::new();
        g.layout(true);
        g.start(0, Level::Easy);
        g.update(0.0, &Input::default());
        assert!(!g.ready(), "seed 0: the bots act first");
        g.click(Action::Call);
        assert!(g.pre.is_some());
        // A raise before the turn changes the amount and clears the choice;
        // otherwise the call is made as soon as it is the player's turn.
        for _ in 0..400 {
            g.update(0.1, &Input::default());
            if g.pre.is_none() {
                break;
            }
        }
        assert!(g.pre.is_none());
        assert!(g.acts.iter().any(|a| a.0 > 0), "someone's action shows on a badge");
    }

    #[test]
    fn hole_cards_squeeze_open_with_a_drag_and_stay_open() {
        deck::set(deck::Settings { auto_flip: false, ..deck::settings() });
        let mut g = Poker::new();
        g.layout(true);
        g.click(Action::Easy);
        for _ in 0..60 {
            g.update(1.0 / 30.0, &Input::default());
        }
        assert_eq!(g.peek, 0.0, "the hole cards land face down");
        let (c, w) = g.hole();
        let press = |p: Vec2, pressed: bool, down: bool| Input { pointer: p, pointer_pressed: pressed, pointer_down: down, ..Default::default() };
        g.update(0.0, &press(c, true, true));
        g.update(0.0, &press(c - vec2(0.0, w * 0.6), false, true));
        assert!(g.peek > 0.2 && g.peek < 0.6, "half squeezed: {}", g.peek);
        g.update(0.0, &press(c - vec2(0.0, w * 0.6), false, false));
        assert_eq!(g.peek, 1.0, "letting go leaves them open");
    }

    #[test]
    fn at_the_harness_table_no_two_seats_share_an_accent_and_a_bot_keeps_its_face() {
        let mut g = Poker::new();
        let mut net = Net::new();
        net.names = ["Lan", "Bảo", "", "ECHO", "", ""].map(String::from).to_vec();
        net.levels = vec![-1, -1, -2, 1, -2, -2];
        g.net = Some(net);
        let seated: Vec<usize> = (0..6).filter(|&s| g.net.as_ref().is_some_and(|n| n.levels[s] != -2)).collect();
        let accents: Vec<Color> = seated.iter().map(|&s| Poker::seat_accent(s)).collect();
        assert!(accents.iter().enumerate().all(|(i, a)| !accents[..i].contains(a)), "seats {seated:?}: each seat keeps its own colour, bots too");
        assert_eq!(table_ui::robot_of(g.seat_name(3)), 1, "ECHO at seat 3 still has ECHO's face");
    }

    #[test]
    fn an_open_chat_keeps_the_taps_from_the_hole_cards() {
        use crate::tables::fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        deck::set(deck::Settings { auto_flip: false, ..deck::settings() });
        let mut g = Poker::new();
        g.layout(true);
        g.click(Action::Easy);
        for _ in 0..60 {
            g.update(1.0 / 30.0, &Input::default());
        }
        let mut net = Net::new();
        net.conn = Box::new(Rc::new(RefCell::new(FakeConn::default())));
        net.chat.open = true;
        net.chat.mode = crate::chat::Mode::On;
        g.net = Some(net);
        for _ in 0..60 {
            g.update(1.0 / 30.0, &Input::default());
        }
        let (c, w) = g.hole();
        let press = |p: Vec2, pressed: bool, down: bool| Input { pointer: p, pointer_pressed: pressed, pointer_down: down, ..Default::default() };
        g.update(0.0, &press(c, true, true));
        g.update(0.0, &press(c - vec2(0.0, w * 0.6), false, true));
        g.update(0.0, &press(c - vec2(0.0, w * 0.6), false, false));
        assert_eq!(g.peek, 0.0, "the hole cards stay face down under the chat");
        // With the chat closed the same drag opens them (the test can tell).
        g.net.as_mut().unwrap().chat.open = false;
        g.update(0.0, &press(c, true, true));
        g.update(0.0, &press(c - vec2(0.0, w * 0.6), false, true));
        g.update(0.0, &press(c - vec2(0.0, w * 0.6), false, false));
        assert_eq!(g.peek, 1.0);
    }

    #[test]
    fn controls_fire_on_release_and_picker_bounds_hold() {
        let mut g = Poker::new();
        g.layout(true);
        let b = g.buttons().iter().find(|b| b.action == Action::Easy).expect("practice").rect.center();
        g.update(
            0.0,
            &Input {
                pointer: b,
                pointer_pressed: true,
                pointer_down: true,
                ..Default::default()
            },
        );
        assert_eq!(g.screen, Screen::Rooms);
        g.update(
            0.0,
            &Input {
                pointer: b,
                ..Default::default()
            },
        );
        assert_eq!(g.screen, Screen::Table);
        for _ in 0..10000 {
            g.click(Action::More);
        }
        assert!(g.raise <= g.view.as_ref().unwrap().max_raise);
    }
    #[test]
    fn a_queued_check_fold_held_into_the_turn_does_nothing() {
        let mut g = Poker::new();
        g.layout(true);
        g.click(Action::Easy);
        for _ in 0..3000 {
            if g.view.as_ref().is_some_and(|v| !v.over) && !g.ready() && g.clock - g.hole_at > g.deal_time() {
                break;
            }
            if g.ready() {
                g.click(Action::Call);
            }
            g.update(1.0 / 30.0, &Input::default());
        }
        let b = g.buttons().into_iter().find(|b| b.action == Action::Fold).expect("check/fold");
        assert!(!g.ready() && b.enabled, "Xem/Bỏ is offered ahead of the turn");
        let at = b.rect.center();
        let hold = |pressed| Input { pointer: at, pointer_pressed: pressed, pointer_down: true, ..Default::default() };
        g.update(1.0 / 30.0, &hold(true));
        for _ in 0..3000 {
            if g.ready() {
                break;
            }
            g.update(1.0 / 30.0, &hold(false));
        }
        assert!(g.ready(), "the player's turn came");
        let moves = g.moves;
        g.update(1.0 / 30.0, &Input { pointer: at, ..Default::default() });
        assert_eq!((g.moves, g.pre), (moves, None), "the release neither folds nor queues");
    }

    #[test]
    fn a_queued_check_fold_looks_chosen_and_keeps_its_warning_label() {
        let mut g = Poker::new();
        assert_eq!((g.look(Action::Fold), g.look(Action::Call)), ((Kind::Danger, false), (Kind::Primary, false)));
        g.pre = Some((Action::Fold, 0));
        assert_eq!((g.look(Action::Fold), g.look(Action::Call)), ((Kind::Danger, true), (Kind::Secondary, false)));
        g.pre = Some((Action::Call, 20));
        assert_eq!(g.look(Action::Call), (Kind::Primary, true));
    }

    #[test]
    fn bet_labels_keep_their_amount_on_the_smallest_phone() {
        use crate::common::tests::font_width;
        use crate::i18n::{set_lang, Lang};
        let mut g = Poker::new();
        g.start(0, Level::Easy);
        assert!(g.layout_fluid(vec2(320.0, 568.0), Default::default()));
        let ((main, presets), next) = (g.action_rects(), g.next_rect());
        let (w, cell) = (main[0].w - 12.0, presets[0].w - 12.0);
        let leave = (next.w * 0.3).min(112.0);
        let rest = next.w - leave - 8.0;
        let fits = |s: &str, room: f32| font_width(kit::pick(s, room, kit::FLOOR, font_width), kit::FLOOR) <= room + 0.5;
        assert!(font_width("100%", 12.0) <= ODDS_TEXT - 4.0, "the odds' percentage fits its room");
        for lang in [Lang::En, Lang::Vi] {
            set_lang(lang);
            for amount in [20, 980, 10_000] {
                for label in [call_label(amount, 70), raise_label(amount)] {
                    let shown = kit::pick(&label, w, kit::FLOOR, font_width);
                    assert!(shown.contains(&kit::num(amount.into(), false)), "{label:?} shows {shown:?}");
                    assert!(font_width(shown, kit::FLOOR) <= w, "{shown:?} fits at {} dp", kit::FLOOR);
                }
            }
            for s in [S::PkFold, S::PkCheck, S::PkPreCheckFold, S::PkPreCallAny, S::PkCapReached] {
                assert!(fits(tr(s), w), "{lang:?}: {:?} is cut", tr(s));
            }
            assert!(font_width(tr(S::PkAllIn).trim_end_matches('!'), kit::FLOOR) <= w);
            for preset in [crate::i18n::filled(S::PkTimesBlind, &[4, 4]), tr(S::PkHalf).into(), tr(S::PkPotSize).into(), tr(S::PkMax).into()] {
                assert!(fits(&preset, cell), "{lang:?}: {preset:?} is cut");
            }
            assert!(fits(tr(S::TlLeave), leave - 12.0), "{lang:?}: LEAVE is cut");
            for s in [S::PkNextHand, S::TlAgain, S::PkWaitOthers, S::TlSitDown, S::TlStart, S::Saving] {
                assert!(fits(tr(s), rest - 12.0), "{lang:?}: {:?} is cut", tr(s));
            }
            let setup = rest * SETUP_SHARE;
            assert!(fits(tr(S::TlSetup), setup - 12.0) && fits(tr(S::TlAgain), rest - setup - 8.0 - 12.0) && fits(tr(S::PkWaitOthers), rest - setup - 8.0 - 12.0), "{lang:?}: SETUP or AGAIN beside it is cut");
            assert!(fits(tr(S::TlShare), setup - 12.0) && fits(tr(S::TlStart), rest - setup - 8.0 - 12.0), "{lang:?}: SEND LINK or START in the waiting room is cut");
        }
        set_lang(Lang::En);
    }

    #[test]
    fn a_press_held_on_a_grey_button_until_the_turn_comes_does_nothing() {
        let mut g = Poker::new();
        g.layout(true);
        g.click(Action::Easy);
        for _ in 0..3000 {
            if g.view.as_ref().is_some_and(|v| !v.over) && !g.ready() && g.clock - g.hole_at > g.deal_time() {
                break;
            }
            if g.ready() {
                g.click(Action::Call);
            }
            g.update(1.0 / 30.0, &Input::default());
        }
        assert!(!g.ready(), "a bot's turn");
        let b = g.buttons().into_iter().find(|b| b.action == Action::Raise).expect("raise");
        assert!(!b.enabled);
        let at = b.rect.center();
        let hold = |pressed| Input { pointer: at, pointer_pressed: pressed, pointer_down: true, ..Default::default() };
        g.update(1.0 / 30.0, &hold(true));
        for _ in 0..3000 {
            if g.ready() {
                break;
            }
            g.update(1.0 / 30.0, &hold(false));
        }
        assert!(g.ready(), "the player's turn came");
        let moves = g.moves;
        g.update(1.0 / 30.0, &Input { pointer: at, ..Default::default() });
        assert_eq!(g.moves, moves, "the release made no move");
        assert!(g.ready());
    }

    #[test]
    fn the_app_bar_says_practice_and_the_hand_and_the_chips_won_once_it_is_settled() {
        let mut g = Poker::new();
        let mut line = String::new();
        assert_eq!((g.name(), g.bar_line(&mut line), line.as_str()), ("Poker", (0, None), ""), "the picker: the name alone");
        assert!(!g.live_while_paused() && !g.leave_asks());
        g.start(3, Level::Easy);
        assert_eq!(g.bar_line(&mut line), (1, None), "hand 1, none ended yet");
        assert_eq!(line, tr(S::LbPkPractice));
        for _ in 0..40000 {
            if g.table.as_ref().is_some_and(|t| t.is_over()) && g.settled() {
                break;
            }
            if g.ready() {
                g.click(Action::Call);
            }
            g.update(0.1, &Input::default());
        }
        assert_eq!(g.bar_line(&mut String::new()), (1, Some(g.stacks[0] as i32 - STACK as i32)));
        assert!(!g.live_while_paused(), "offline, still paused by the hub");
    }

    #[test]
    fn the_last_five_seconds_of_the_player_s_turn_tick_with_one_buzz() {
        use crate::tables::fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        let conn = Rc::new(RefCell::new(FakeConn::default()));
        conn.borrow_mut().status = Some(tables::Status::Connected);
        let mut g = Poker::new();
        g.layout(true);
        let mut net = Net::new();
        net.conn = Box::new(conn.clone());
        g.net = Some(net);
        g.screen = Screen::Online;
        conn.borrow_mut().inbox.push(
            "t=state\ngame=poker\nphase=playing\nyou=1\ncode=ABCDEFGH\n\
seats.0.kind=human\nseats.0.name=Lan\nseats.1.kind=human\nseats.1.name=Minh\n\
hand.n=3\nhand.ply=0\nhand.turn=1\nhand.turnLeft=5500\nhand.turnTotal=15000\nhand.mine=3\nhand.board=0\nhand.pot=30\nhand.toCall=10\nhand.minRaise=40\nhand.maxRaise=1000\nhand.canRaise=true\n\
hand.stacks.0=980\nhand.stacks.1=990\nhand.bets.0=20\nhand.bets.1=10\nhand.shown.0=0\nhand.shown.1=0"
                .into(),
        );
        crate::device::buzzed();
        let mut buzzes = 0;
        for _ in 0..55 {
            g.update(0.1, &Input::default());
            buzzes += crate::device::buzzed().is_some() as u32;
        }
        assert!(g.ready(), "still the player's turn");
        assert_eq!((g.warned, buzzes), (1.0, 1), "ticked down to the last second, one buzz at five");
    }

    #[test]
    fn back_from_the_hub_a_table_still_open_keeps_its_seat() {
        use crate::tables::fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        let waiting = "t=state\ngame=poker\nphase=waiting\nyou=0\nhost=true\ncode=ABCDEFGH\nseats.0.kind=human\nseats.0.name=Lan\nseats.1.kind=bot\nseats.1.name=ECHO";
        let playing = "t=state\ngame=poker\nphase=playing\nyou=1\ncode=ABCDEFGH\n\
seats.0.kind=human\nseats.0.name=Lan\nseats.1.kind=human\nseats.1.name=Minh\n\
hand.n=3\nhand.ply=0\nhand.turn=0\nhand.mine=3\nhand.board=0\nhand.pot=30\nhand.toCall=10\nhand.minRaise=40\nhand.maxRaise=1000\nhand.canRaise=true\n\
hand.stacks.0=980\nhand.stacks.1=990\nhand.bets.0=20\nhand.bets.1=10\nhand.shown.0=0\nhand.shown.1=0";
        for room in [waiting, playing] {
            let conn = Rc::new(RefCell::new(FakeConn::default()));
            conn.borrow_mut().status = Some(tables::Status::Connected);
            let mut g = Poker::new();
            g.layout(true);
            let mut net = Net::new();
            net.conn = Box::new(conn.clone());
            g.net = Some(net);
            g.screen = Screen::Online;
            conn.borrow_mut().inbox.push(room.into());
            g.update(1.0 / 30.0, &Input::default());
            assert_eq!(g.screen, Screen::Table, "{room:.30}");
            open_online(tables::Start::Table("t-1".into()));
            g.reset();
            assert!(!conn.borrow().left && g.screen == Screen::Table, "{room:.30}: Về bàn, the same table");
            open_online(tables::Start::Ask);
            g.reset();
            assert!(!conn.borrow().left && conn.borrow().codes_asked == 1 && g.screen == Screen::Online, "{room:.30}: Nhập mã, the prompt over the table");
            g.update(1.0 / 30.0, &Input::default());
            assert!(!conn.borrow().left && g.screen == Screen::Table && g.net.is_some(), "{room:.30}: no code typed, back at the table");
        }
    }

    #[test]
    fn a_code_joined_over_a_kept_table_starts_the_new_room_clean() {
        use crate::tables::fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        let waiting = "t=state\ngame=poker\nphase=waiting\nyou=0\nhost=true\ncode=ABCDEFGH\nseats.0.kind=human\nseats.0.name=Lan\nseats.1.kind=bot\nseats.1.name=ECHO";
        let playing = "t=state\ngame=poker\nphase=playing\nyou=1\ncode=ABCDEFGH\n\
seats.0.kind=human\nseats.0.name=Lan\nseats.1.kind=human\nseats.1.name=Minh\n\
hand.n=3\nhand.ply=0\nhand.turn=0\nhand.mine=3\nhand.board=0\nhand.pot=30\nhand.toCall=10\nhand.minRaise=40\nhand.maxRaise=1000\nhand.canRaise=true\n\
hand.stacks.0=980\nhand.stacks.1=990\nhand.bets.0=20\nhand.bets.1=10\nhand.shown.0=0\nhand.shown.1=0";
        for room in [waiting, playing] {
            let conn = Rc::new(RefCell::new(FakeConn::default()));
            conn.borrow_mut().status = Some(tables::Status::Connected);
            let mut g = Poker::new();
            g.layout(true);
            let mut net = Net::new();
            net.conn = Box::new(conn.clone());
            g.net = Some(net);
            g.screen = Screen::Online;
            conn.borrow_mut().inbox.push(room.into());
            g.update(1.0 / 30.0, &Input::default());
            let n = g.net.as_mut().unwrap();
            assert!(n.phase.is_some() && n.chat.receive("t=chat\nseat=1\nname=Minh\ntext=Chào cả nhà\nat=0"));
            n.host_setup.tap(SetupKey::Practice, 10, 20, ClientMsg::PracticePoints { points: 20 });
            (g.hand_key, g.my_turn, g.board_seen, g.hole_seen) = (Some(3), Some((3, 0)), 3, CardSet(3));
            conn.borrow_mut().code = Some("ABCDEFGH".into());
            open_online(tables::Start::Ask);
            g.reset();
            assert!(!conn.borrow().left && g.screen == Screen::Online, "the prompt over the table still open");
            g.update(1.0 / 30.0, &Input::default());
            let n = g.net.as_ref().unwrap();
            assert!(n.chat.lines.is_empty() && n.host_setup.value(SetupKey::Practice, 10) == 10 && g.view.is_none(), "{room:.30}: the old room's chat and setup are gone");
            assert_eq!((g.hand_key, g.my_turn, g.board_seen, g.hole_seen), (None, None, 0, CardSet::EMPTY), "{room:.30}: hand 3 of the new room deals and resets the raise as a new hand");
        }
    }

    #[test]
    fn a_room_asked_for_from_the_hub_replaces_a_table_still_open() {
        use crate::tables::fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        let conn = Rc::new(RefCell::new(FakeConn::default()));
        conn.borrow_mut().status = Some(tables::Status::Connected);
        let mut g = Poker::new();
        let mut net = Net::new();
        net.conn = Box::new(conn.clone());
        g.net = Some(net);
        g.screen = Screen::Table;
        g.reset();
        assert!(!conn.borrow().left && g.screen == Screen::Table, "back from the hub: the same table");
        open_online(tables::Start::Create);
        g.reset();
        assert!(conn.borrow().left && g.net.is_some() && g.screen == Screen::Online, "a room asked for from the hub replaces it");
    }

    #[test]
    fn a_connected_table_is_read_under_the_hubs_sheet_and_kept_across_the_lobby() {
        use crate::tables::fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        let conn = Rc::new(RefCell::new(FakeConn::default()));
        conn.borrow_mut().status = Some(tables::Status::Connected);
        let mut g = Poker::new();
        g.layout(true);
        let mut net = Net::new();
        net.conn = Box::new(conn.clone());
        g.net = Some(net);
        g.screen = Screen::Online;
        assert!(g.live_while_paused(), "an online table is never frozen by the hub's sheet");
        assert!(!g.leave_asks(), "no hand yet");
        conn.borrow_mut().inbox.push(
            "t=state\ngame=poker\nphase=playing\nyou=1\ncode=ABCDEFGH\n\
seats.0.kind=human\nseats.0.name=Lan\nseats.1.kind=human\nseats.1.name=Minh\n\
hand.n=3\nhand.ply=0\nhand.turn=0\nhand.mine=3\nhand.board=0\nhand.pot=30\nhand.toCall=10\nhand.minRaise=40\nhand.maxRaise=1000\nhand.canRaise=true\n\
hand.stacks.0=980\nhand.stacks.1=990\nhand.bets.0=20\nhand.bets.1=10\nhand.shown.0=0\nhand.shown.1=0"
                .into(),
        );
        g.interrupted();
        g.update(1.0 / 30.0, &Input::default());
        assert!(conn.borrow().inbox.is_empty(), "the socket is read");
        assert!(g.leave_asks(), "seated at a hand in play");
        let mut line = String::new();
        assert_eq!(g.bar_line(&mut line), (3, None));
        assert_eq!(line, format!("{} ABCDEFGH", tr(S::BarRoom)));
        g.reset();
        assert!(g.net.is_some() && !conn.borrow().left, "a connected table is kept");
        assert_eq!(g.screen, Screen::Table);
        conn.borrow_mut().taken = true;
        g.reset();
        assert!(g.net.is_none() && g.screen == Screen::Rooms && !conn.borrow().left, "another game took the page's socket: forgotten, never left");
        let mut net = Net::new();
        net.conn = Box::new(conn.clone());
        g.net = Some(net);
        conn.borrow_mut().taken = false;
        conn.borrow_mut().status = Some(tables::Status::Failed);
        g.reset();
        assert!(g.net.is_none() && g.screen == Screen::Rooms, "a lost one is not kept");
    }

    #[test]
    fn hands_finish_and_score_with_both_endings() {
        let mut won = false;
        let mut lost = false;
        for seed in 0..30 {
            let mut g = Poker::new();
            g.start(seed, Level::Easy);
            let mut hands = 1;
            for _ in 0..40000 {
                if g.status() != Status::Running {
                    break;
                }
                if g.ready() {
                    g.click(Action::Call);
                }
                if g.buttons().iter().any(|b| b.action == Action::Again && b.enabled) {
                    g.click(Action::Again);
                    hands += 1;
                }
                g.update(0.1, &Input::default());
            }
            assert_ne!(g.status(), Status::Running);
            // A run is several hands with the chips carried over; the score
            // stays inside what the server accepts for Poker (610).
            assert!(hands > 1 || g.stacks[0] == 0, "seed {seed}: one hand only");
            assert!(g.score() <= 610 && g.score() >= 10, "seed {seed}: {}", g.score());
            won |= g.status() == Status::Won;
            lost |= g.status() == Status::Lost;
        }
        assert!(won && lost);
    }
    #[test]
    fn a_watcher_sees_each_hand_s_own_winner_and_amounts() {
        use crate::tables::fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        // A page with no cards (watching, or its seat given up): the same
        // `mine` every hand, so only the hand number says a new one began.
        let state = |n: u32, phase: &str, stacks: [u32; 2], put: [u32; 2], street: u32| {
            format!(
                "t=state\ngame=poker\nphase={phase}\nyou=-1\nwaiting=-1\n\
seats.0.kind=human\nseats.0.name=Lan\nseats.1.kind=human\nseats.1.name=Minh\n\
hand.n={n}\nhand.ply=3\nhand.turn=0\nhand.mine=0\nhand.board=0\nhand.street={street}\nhand.pot={}\n\
hand.stacks.0={}\nhand.stacks.1={}\nhand.bets.0=0\nhand.bets.1=0\nhand.contributed.0={}\nhand.contributed.1={}\nhand.shown.0=0\nhand.shown.1=0",
                put[0] + put[1],
                stacks[0],
                stacks[1],
                put[0],
                put[1]
            )
        };
        let conn = Rc::new(RefCell::new(FakeConn::default()));
        conn.borrow_mut().status = Some(tables::Status::Connected);
        let mut g = Poker::new();
        g.layout(true);
        let mut net = Net::new();
        net.conn = Box::new(conn.clone());
        g.net = Some(net);
        let show = |g: &mut Poker, text: String| {
            conn.borrow_mut().inbox.push(text);
            g.update(0.0, &Input::default());
        };
        // Hand 1, first seen after the flop: everything put in counts, not
        // only this street's bets. Lan wins 40.
        show(&mut g, state(1, "playing", [960, 960], [40, 40], 1));
        show(&mut g, state(1, "results", [1040, 960], [40, 40], 3));
        assert_eq!(g.winner(), Some((0, 40)));
        // Hand 2 from the stacks it starts with: Minh wins 30.
        show(&mut g, state(2, "playing", [1020, 950], [20, 10], 0));
        show(&mut g, state(2, "results", [1010, 990], [30, 30], 3));
        assert_eq!(g.winner(), Some((1, 30)), "hand 2 is measured from its own start");
        let v = g.view.clone().unwrap();
        assert_eq!(v.stacks[0] as i64 - g.start_stacks[0] as i64, -30);
        // A page that first sees a hand at its end shows no change at all.
        let mut late = Poker::new();
        let conn2 = Rc::new(RefCell::new(FakeConn::default()));
        conn2.borrow_mut().status = Some(tables::Status::Connected);
        let mut net = Net::new();
        net.conn = Box::new(conn2.clone());
        late.net = Some(net);
        conn2.borrow_mut().inbox.push(state(5, "results", [1300, 700], [300, 300], 3));
        late.update(0.0, &Input::default());
        assert_eq!(late.winner(), None);
    }

    #[test]
    fn nothing_at_a_seat_covers_its_name_plate() {
        use crate::tables::fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        let cases = [("waiting", 6, true), ("playing", 2, true), ("playing", 3, true), ("playing", 6, true), ("playing", 6, false), ("results", 2, true), ("results", 6, true)];
        for (portrait, (phase, n, seated)) in [true, false].into_iter().flat_map(|p| cases.map(|c| (p, c))) {
            let conn = Rc::new(RefCell::new(FakeConn::default()));
            conn.borrow_mut().status = Some(tables::Status::Connected);
            let mut g = Poker::new();
            g.layout(portrait);
            let mut net = Net::new();
            net.conn = Box::new(conn.clone());
            g.net = Some(net);
            let you = if seated { "you=0\n" } else { "" };
            let mut s = format!("t=state\ngame=poker\nphase={phase}\n{you}code=ABCDEFGH\nhost=true\nchips=1000\nblind=20\n");
            if phase != "waiting" {
                s += "hand.n=1\nhand.ply=0\nhand.turn=1\nhand.mine=3\nhand.board=28\nhand.pot=30\nhand.toCall=10\nhand.minRaise=40\nhand.maxRaise=1000\nhand.canRaise=true\n";
            }
            for i in 0..n {
                let kind = if phase == "waiting" && i % 2 == 1 { "bot" } else { "human" };
                s += &format!("seats.{i}.kind={kind}\nseats.{i}.name=Quỳnh Anh {i}\nseats.{i}.level=1\nhand.stacks.{i}=1000\nhand.bets.{i}=0\nhand.shown.{i}=0\nhand.contributed.{i}=0\n");
            }
            conn.borrow_mut().inbox.push(s);
            g.update(0.0, &Input::default());
            assert!(g.layout_fluid(if portrait { vec2(390.0, 844.0) } else { vec2(844.0, 390.0) }, Default::default()));
            let cx = g.chat_ctx();
            let what = format!("poker {phase}, {n} seats, seated {seated}, portrait {portrait}");
            let kept = |r: Rect| cx.busy.iter().chain(&cx.keep).any(|b| b.contains(r.point()) && b.contains(r.point() + r.size()));
            assert!(g.buttons().iter().all(|b| kept(b.rect)), "{what}: the buttons are kept clear");
            if phase == "waiting" {
                assert!(cx.seats.iter().all(|s| s.plate.is_none()) && cx.keep.len() >= 6, "{what}: the host's setup controls are kept clear");
            } else {
                assert_eq!(g.view.as_ref().map(|v| v.stacks.len()), Some(n));
                assert!(g.seated() == seated && cx.seats[0].plate.is_some() != seated && cx.seats.len() == n && cx.seats[1..].iter().all(|s| s.plate.is_some()));
                assert!(cx.busy.contains(&g.lay.combo) && (!portrait || cx.busy.contains(&g.lay.prompt)) && (!portrait && n >= 5 || cx.busy.contains(&g.lay.pile)), "{what}: the pot, the board, the turn line and the hand's name are kept clear");
            }
            crate::chat::assert_effects_keep_clear(&cx, seated.then_some(cx.seats[0].seat), &[], &what);
            let sheet = crate::chat::sheet_lay(&cx).panel;
            assert!(g.fluid() || !sheet.overlaps(&cx.button) && !sheet.overlaps(&cx.fun_button), "{what}: the sticker sheet keeps clear of the star and chat buttons");
        }
    }

    #[test]
    fn no_mute_mark_shows_over_the_host_s_setup() {
        use crate::tables::fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        let conn = Rc::new(RefCell::new(FakeConn::default()));
        conn.borrow_mut().status = Some(tables::Status::Connected);
        let mut g = Poker::new();
        g.layout(true);
        let mut net = Net::new();
        net.conn = Box::new(conn.clone());
        g.net = Some(net);
        let mut s = "t=state\ngame=poker\nphase=waiting\nyou=0\ncode=ABCDEFGH\nhost=true\nchips=1000\nblind=20\n".to_string();
        for i in 0..6 {
            s += &format!("seats.{i}.kind={}\nseats.{i}.name=Quỳnh Anh {i}\nseats.{i}.level=1\n", if i % 2 == 1 { "bot" } else { "human" });
        }
        conn.borrow_mut().inbox.push(s);
        g.update(0.0, &Input::default());
        let cx = g.chat_ctx();
        assert!(cx.seats.iter().all(|s| crate::chat::muted_at(&cx, s).is_none()), "the setup's level and off buttons stay clear");
    }

    #[test]
    fn a_muted_seat_s_mark_stays_off_its_face_down_cards() {
        use crate::tables::fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        for (portrait, n) in [true, false].into_iter().flat_map(|p| [2, 3, 6].map(|n| (p, n))) {
            let conn = Rc::new(RefCell::new(FakeConn::default()));
            conn.borrow_mut().status = Some(tables::Status::Connected);
            let mut g = Poker::new();
            g.layout(portrait);
            let mut net = Net::new();
            net.conn = Box::new(conn.clone());
            g.net = Some(net);
            let mut s = "t=state\ngame=poker\nphase=playing\nyou=0\ncode=ABCDEFGH\nhost=true\nchips=1000\nblind=20\n".to_string();
            s += "hand.n=1\nhand.ply=0\nhand.turn=1\nhand.mine=3\nhand.board=28\nhand.pot=30\nhand.toCall=10\nhand.minRaise=40\nhand.maxRaise=1000\nhand.canRaise=true\n";
            for i in 0..n {
                s += &format!("seats.{i}.kind=human\nseats.{i}.name=Quỳnh Anh {i}\nseats.{i}.level=1\nhand.stacks.{i}=1000\nhand.bets.{i}=0\nhand.shown.{i}=0\nhand.contributed.{i}=0\n");
            }
            conn.borrow_mut().inbox.push(s);
            g.update(0.0, &Input::default());
            assert!(g.layout_fluid(if portrait { vec2(390.0, 844.0) } else { vec2(844.0, 390.0) }, Default::default()));
            let cx = g.chat_ctx();
            assert_eq!(cx.seats.len(), n);
            let ch = 20.0 * crate::table::CARD_RATIO;
            for spot in &cx.seats[1..] {
                let m = crate::chat::muted_at(&cx, spot).expect("a seat in play has a mark");
                let r = crate::chat::MUTED * 1.25;
                let mark = Rect::new(m.x - r, m.y - r, 2.0 * r, 2.0 * r);
                for j in 0..2 {
                    let c = g.tucked(g.pod_of(spot.seat as usize).expect("a pod"), j).0;
                    let card = Rect::new(c.x - 10.0, c.y - ch / 2.0, 20.0, ch);
                    assert!(!mark.overlaps(&card), "{n} seats, portrait {portrait}: the mute mark {mark:?} lies on the card {card:?}");
                }
            }
        }
    }

    #[test]
    fn an_online_state_reads_into_the_table_and_a_move_is_sent_once() {
        use crate::tables::fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        let conn = Rc::new(RefCell::new(FakeConn::default()));
        conn.borrow_mut().status = Some(tables::Status::Connected);
        let mut g = Poker::new();
        g.layout(true);
        let mut net = Net::new();
        net.conn = Box::new(conn.clone());
        g.net = Some(net);
        conn.borrow_mut().inbox.push(
            "t=state\ngame=poker\nphase=playing\nyou=1\ncode=ABCDEFGH\n\
seats.0.kind=human\nseats.0.name=\nseats.1.kind=human\nseats.1.name=Lan\nseats.2.kind=empty\nseats.2.name=\n\
hand.n=1\nhand.ply=0\nhand.turn=1\nhand.mine=3\nhand.board=0\nhand.pot=30\nhand.toCall=10\nhand.minRaise=40\nhand.maxRaise=1000\nhand.canRaise=true\n\
hand.stacks.0=980\nhand.stacks.1=990\nhand.stacks.2=0\nhand.bets.0=20\nhand.bets.1=10\nhand.bets.2=0\nhand.shown.0=0\nhand.shown.1=0\nhand.shown.2=0"
                .into(),
        );
        g.update(0.0, &Input::default());
        let n = g.net.as_ref().unwrap();
        // A guest with no nickname is told apart by seat number.
        assert_eq!(n.names, vec![format!("{} 1", tr(S::TlGuest)), "Lan".into(), tr(S::TlEmptySeat).to_string()]);
        let v = g.view.as_ref().unwrap();
        assert_eq!((v.mine, v.to_call, v.stacks.len()), (CardSet(3), 10, 3));
        assert!(g.ready());
        g.click(Action::Call);
        g.click(Action::Call);
        assert_eq!(conn.borrow().sent, vec!["{\"t\":\"act\",\"move\":-3,\"ply\":0}".to_string()]);
        assert!(!g.ready(), "nothing more is sent until the table answers");
        // A message for another game is not shown as Poker.
        conn.borrow_mut().inbox.push("t=state\ngame=tien_len\nphase=playing".into());
        g.update(0.0, &Input::default());
        assert!(conn.borrow().left);
    }

    #[test]
    fn every_field_of_a_state_lands_where_the_table_reads_it() {
        use crate::tables::fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        let conn = Rc::new(RefCell::new(FakeConn::default()));
        conn.borrow_mut().status = Some(tables::Status::Connected);
        let mut g = Poker::new();
        g.layout(true);
        let mut net = Net::new();
        net.conn = Box::new(conn.clone());
        g.net = Some(net);
        let state = "t=state\ngame=poker\nphase=playing\nyou=0\nwaiting=2\nhost=true\ncode=ABCDEFGH\nstartsIn=4500\nchips=2000\nblind=50\n\
seats.0.kind=bot\nseats.0.name=VOLT\nseats.0.level=2\nseats.0.ready=true\nseats.1.kind=human\nseats.1.name=Lan\nseats.1.host=true\nseats.2.kind=empty\n\
hand.n=7\nhand.ply=3\nhand.turn=1\nhand.turnLeft=12000\nhand.turnTotal=15000\nhand.button=2\nhand.street=3\nhand.mine=3\nhand.board=28\n\
hand.pot=150\nhand.toCall=40\nhand.minRaise=80\nhand.maxRaise=1900\nhand.canRaise=true\nhand.stacks.0=1000\nhand.stacks.1=1100\nhand.stacks.2=1200\n\
hand.bets.0=10\nhand.bets.1=20\nhand.bets.2=30\nhand.contributed.0=11\nhand.contributed.1=21\nhand.contributed.2=31\nhand.folded.0=true\n\
hand.shown.0=64\nhand.shown.2=128";
        let table_phase = |g: &Poker| {
            let mut probe = String::new();
            g.probe(&mut probe);
            probe.split("\"tablePhase\":\"").nth(1).and_then(|r| r.split('"').next()).unwrap_or("none").to_string()
        };
        assert_eq!(table_phase(&g), "");
        conn.borrow_mut().inbox.push(state.into());
        g.update(0.0, &Input::default());
        assert_eq!(table_phase(&g), "playing");
        let n = g.net.as_ref().unwrap();
        assert_eq!((n.phase, n.you, n.waiting, n.host, n.code.as_str()), (Some(Phase::Playing), Some(0), Some(2), true, "ABCDEFGH"));
        assert_eq!((n.chips, n.blind, n.n, n.ply, n.starts_in, n.turn_left, n.turn_total), (2000, 50, 7, 3, 4.5, 12.0, 15.0));
        assert_eq!(n.names, vec!["VOLT".to_string(), "Lan".into(), tr(S::TlEmptySeat).to_string()]);
        assert_eq!((n.levels.clone(), n.marks.clone()), (vec![1, -1, -2], vec![(false, true), (true, false), (false, false)]));
        let v = g.view.as_ref().unwrap();
        assert_eq!((v.mine, v.board, v.shown.clone()), (CardSet(3), CardSet(28), vec![CardSet(64), CardSet::EMPTY, CardSet(128)]));
        assert_eq!((v.stacks.clone(), v.bets.clone(), v.contributed.clone()), (vec![1000, 1100, 1200], vec![10, 20, 30], vec![11, 21, 31]));
        assert_eq!(v.folded, vec![true, false, false]);
        assert_eq!((v.turn, v.button, v.street, v.pot, v.to_call, v.min_raise, v.max_raise, v.can_raise, v.over), (1, 2, 3, 150, 40, 80, 1900, true, false));
        conn.borrow_mut().inbox.push(state.replace("phase=playing", "phase=results").replace("hand.canRaise=true", "hand.canRaise=false"));
        g.update(0.0, &Input::default());
        let v = g.view.as_ref().unwrap();
        assert_eq!((g.net.as_ref().unwrap().phase, v.over, v.can_raise, table_phase(&g)), (Some(Phase::Results), true, false, "results".to_string()));
        conn.borrow_mut().inbox.push(state.replace("phase=playing", "phase=closed"));
        g.update(0.0, &Input::default());
        assert_eq!((g.net.as_ref().unwrap().phase, table_phase(&g)), (Some(Phase::Closed), "closed".to_string()));
    }

    #[test]
    fn the_picker_presets_reach_half_pot_pot_and_everything() {
        let mut g = Poker::new();
        // Seed 0: the player (seat 0) is on the button, so not a blind.
        g.start(0, Level::Easy);
        for _ in 0..200 {
            if g.ready() {
                break;
            }
            g.update(0.1, &Input::default());
        }
        assert!(g.ready());
        let v = g.view.clone().unwrap();
        let current = v.bets[0] + v.to_call;
        g.click(Action::Max);
        assert_eq!(g.raise, v.max_raise);
        // Preflop the presets are 3 and 4 big blinds.
        assert_eq!(v.street, 0);
        let bb = g.blind();
        g.click(Action::PotSize);
        assert_eq!(g.raise, (bb * 4).clamp(v.min_raise, v.max_raise));
        g.click(Action::Half);
        assert_eq!(g.raise, (bb * 3).clamp(v.min_raise, v.max_raise));
        let _ = current;
        let at = g.raise;
        g.click(Action::More);
        assert_eq!(g.raise, (at + bb).min(v.max_raise));
        for _ in 0..1000 {
            g.click(Action::Less);
        }
        assert_eq!(g.raise, v.min_raise);
        assert!(g.buttons().iter().any(|b| b.action == Action::Raise && b.label.ends_with(&v.min_raise.to_string())));
        // From the flop on: half the pot and the pot.
        for _ in 0..400 {
            if g.ready() && g.view.as_ref().is_some_and(|v| v.street > 0) {
                break;
            }
            if g.ready() {
                g.click(Action::Call);
            }
            g.update(0.1, &Input::default());
        }
        let v = g.view.clone().filter(|v| v.street > 0 && g.ready()).expect("the hand reaches the flop with the player to act");
        // Rounded to the big blind.
        let round = |x: u32| (x + bb / 2) / bb * bb;
        let current = v.bets[0] + v.to_call;
        g.click(Action::PotSize);
        assert_eq!(g.raise, round(current + v.pot + v.to_call).clamp(v.min_raise, v.max_raise));
        g.click(Action::Half);
        assert_eq!(g.raise, round(current + (v.pot + v.to_call) / 2).clamp(v.min_raise, v.max_raise));
    }

    #[test]
    fn the_button_moves_and_folding_every_hand_earns_nothing() {
        let buttons: std::collections::HashSet<u8> = (0..6)
            .map(|seed| {
                let mut g = Poker::new();
                g.start(seed, Level::Easy);
                g.table.as_ref().unwrap().button
            })
            .collect();
        assert_eq!(buttons.len(), 6, "every seat takes the button");
        // Seed 0: on the button, no blind; fold at once.
        let mut g = Poker::new();
        g.start(0, Level::Easy);
        for _ in 0..200 {
            if g.ready() {
                break;
            }
            g.update(0.1, &Input::default());
        }
        let first = g.table.as_ref().unwrap().button;
        let mut buttons = vec![first];
        for _ in 0..40_000 {
            if g.status() != Status::Running {
                break;
            }
            if g.ready() {
                g.click(Action::Fold);
            }
            if g.buttons().iter().any(|b| b.action == Action::Again && b.enabled) {
                g.click(Action::Again);
                buttons.push(g.table.as_ref().unwrap().button);
            }
            g.update(0.1, &Input::default());
        }
        assert_eq!(g.status(), Status::Lost, "fewer chips than at the start");
        assert_eq!(g.score(), 0, "folding is not play");
        assert_eq!(buttons.len() as u32, HANDS);
        assert!(buttons.windows(2).all(|w| w[0] != w[1]), "the button moves each hand: {buttons:?}");
    }

    #[test]
    fn online_the_raise_resets_each_turn_and_leaving_mid_hand_asks_first() {
        use crate::tables::fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        let conn = Rc::new(RefCell::new(FakeConn::default()));
        conn.borrow_mut().status = Some(tables::Status::Connected);
        let mut g = Poker::new();
        g.layout(true);
        let mut net = Net::new();
        net.conn = Box::new(conn.clone());
        g.net = Some(net);
        let state = |ply: u32, min: u32| {
            format!(
                "t=state\ngame=poker\nphase=playing\nyou=0\nseats.0.kind=human\nseats.0.name=A\nseats.1.kind=bot\nseats.1.name=ECHO\n\
hand.n=1\nhand.ply={ply}\nhand.turn=0\nhand.mine=3\nhand.pot=60\nhand.toCall=0\nhand.minRaise={min}\nhand.maxRaise=900\nhand.canRaise=true\n\
hand.stacks.0=900\nhand.stacks.1=900\nhand.bets.0=0\nhand.bets.1=0"
            )
        };
        conn.borrow_mut().inbox.push(state(4, 20));
        g.update(0.0, &Input::default());
        assert_eq!(g.raise, 20);
        g.click(Action::Max);
        assert_eq!(g.raise, 900);
        g.click(Action::Raise);
        // The table answers; later it is this player's turn again.
        conn.borrow_mut().inbox.push(state(7, 40));
        g.update(0.0, &Input::default());
        assert_eq!(g.raise, 40, "a new turn starts at the minimum raise");
        // No LEAVE during a hand: the hub's leave sheet asks and keeps the seat.
        assert!(g.leave_asks() && g.buttons().iter().all(|b| b.action != Action::Leave));
        assert!(!conn.borrow().left);
    }

    #[test]
    fn the_results_countdown_survives_on_the_smallest_phones() {
        use crate::common::tests::font_width;
        use crate::i18n::{set_lang, Lang};
        use crate::tables::fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        let state = |phase: &str, you: i32, stacks: [u32; 2], put: [u32; 2]| {
            format!(
                "t=state\ngame=poker\nphase={phase}\nyou={you}\nwaiting=-1\nstartsIn=12000\n\
seats.0.kind=human\nseats.0.name=Quỳnh Anh\nseats.1.kind=human\nseats.1.name=Minh Khôi\n\
hand.n=1\nhand.ply=9\nhand.turn=0\nhand.mine={}\nhand.board=32505856\nhand.street=3\nhand.pot={}\n\
hand.stacks.0={}\nhand.stacks.1={}\nhand.bets.0=0\nhand.bets.1=0\nhand.contributed.0={}\nhand.contributed.1={}\nhand.shown.0=3\nhand.shown.1=12",
                if you == 1 { 12 } else { 0 },
                put[0] + put[1],
                stacks[0],
                stacks[1],
                put[0],
                put[1]
            )
        };
        for (lang, size, you) in [Lang::Vi, Lang::En].into_iter().flat_map(|l| [(320.0, 568.0), (360.0, 640.0)].into_iter().flat_map(move |s| [-1, 1].map(|y| (l, s, y)))) {
            set_lang(lang);
            let conn = Rc::new(RefCell::new(FakeConn::default()));
            conn.borrow_mut().status = Some(tables::Status::Connected);
            let mut g = Poker::new();
            let mut net = Net::new();
            net.conn = Box::new(conn.clone());
            g.net = Some(net);
            for text in [state("playing", you, [1000, 1000], [80, 80]), state("results", you, [0, 2160], [1080, 1080])] {
                conn.borrow_mut().inbox.push(text);
                g.update(0.0, &Input::default());
            }
            assert!(g.layout_fluid(vec2(size.0, size.1), Default::default()));
            let (v, room) = (g.view.clone().unwrap(), g.lay.prompt.w);
            let line = g.prompt_line(&v);
            let shown = kit::pick(&line, room, 12.0, font_width);
            let (winner, countdown) = (if you == 1 { tr(S::You) } else { "Minh Khôi" }, tr(S::PkStartsIn).replace("{}", "12"));
            let what = format!("{lang:?} {size:?} you={you}");
            assert!(line.lines().next().is_some_and(|l| l.starts_with(winner) && l.matches(" · ").count() == 2), "{what}: the full line names the winner, the hand and the countdown: {line:?}");
            assert!(shown.contains(&countdown) && font_width(shown, 12.0) <= room + 0.5, "{what}: {shown:?} in {room} dp keeps {countdown:?}");
            assert!(shown.starts_with(winner) || (you == -1 && size.0 < 340.0), "{what}: {shown:?} in {room} dp keeps the winner");
        }
        set_lang(Lang::En);
    }

    #[test]
    fn leave_on_the_results_gives_up_the_seat_in_one_tap() {
        use crate::tables::fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        let conn = Rc::new(RefCell::new(FakeConn::default()));
        conn.borrow_mut().status = Some(tables::Status::Connected);
        let mut g = Poker::new();
        let mut net = Net::new();
        net.conn = Box::new(conn.clone());
        g.net = Some(net);
        g.update(2.0, &Input::default());
        conn.borrow_mut().inbox.push(
            "t=state\ngame=poker\nphase=results\nyou=0\nhost=true\ncode=ABCDEFGH\nseats.0.kind=human\nseats.0.name=A\nseats.0.host=true\nseats.1.kind=bot\nseats.1.name=ECHO\n\
hand.n=1\nhand.ply=9\nhand.turn=0\nhand.mine=3\nhand.pot=0\nhand.stacks.0=900\nhand.stacks.1=1100\nhand.bets.0=0\nhand.bets.1=0"
                .into(),
        );
        g.update(0.0, &Input::default());
        for sz in [vec2(320.0, 568.0), vec2(390.0, 844.0), vec2(844.0, 390.0), vec2(1440.0, 900.0)] {
            assert!(g.layout_fluid(sz, Default::default()) && !g.leave_asks(), "{sz}");
            let b = g.buttons();
            let leave = b.iter().find(|b| b.action == Action::Leave).expect("LEAVE on the results");
            assert!(leave.enabled && leave.rect.w >= 44.0 && leave.rect.h >= 44.0, "{sz}");
            assert!(b.iter().all(|o| o.action == Action::Leave || !o.rect.overlaps(&leave.rect)), "{sz}");
        }
        g.click(Action::Leave);
        assert!(!conn.borrow().left, "a tap in the first moment of the results is ignored");
        g.update(crate::card_ui::LEAVE_GUARD + 0.1, &Input::default());
        g.click(Action::Leave);
        assert!(conn.borrow().left);
        assert_eq!(g.screen, Screen::Rooms);
    }

    #[test]
    fn the_entry_creates_quick_joins_and_asks_for_a_code_without_a_menu_between() {
        use crate::tables::fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        let conn = Rc::new(RefCell::new(FakeConn::default()));
        let with = |g: &mut Poker| {
            let mut net = Net::new();
            net.conn = Box::new(conn.clone());
            g.net = Some(net);
        };
        let mut g = Poker::new();
        with(&mut g);
        g.click(Action::Create);
        assert_eq!(g.screen, Screen::Online);
        g.click(Action::Back);
        assert_eq!((g.screen, g.net.is_none()), (Screen::Rooms, true));
        with(&mut g);
        g.click(Action::Quick);
        g.click(Action::Back);
        with(&mut g);
        conn.borrow_mut().code = Some("ABCDEFGH".into());
        g.click(Action::Code);
        assert_eq!(g.screen, Screen::Online);
        g.update(0.6, &Input::default());
        assert_eq!((g.screen, g.asked.is_none()), (Screen::Online, true), "an answered prompt stays joining");
        assert_eq!(conn.borrow().poker_code, Some(true), "a Poker room's code");
        assert_eq!(
            conn.borrow().joins,
            [(Join::Create, "poker:beginner:6".to_string()), (Join::Quick, "poker:beginner".to_string()), (Join::Code, "poker:ABCDEFGH".to_string())]
        );
    }

    #[test]
    fn a_cancelled_code_prompt_leaves_the_entry_as_it_was_even_after_an_old_error() {
        use crate::tables::fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        let conn = Rc::new(RefCell::new(FakeConn::default()));
        conn.borrow_mut().status = Some(tables::Status::Failed);
        conn.borrow_mut().error = "table_full".into();
        let mut g = Poker::new();
        let mut net = Net::new();
        net.conn = Box::new(conn.clone());
        g.net = Some(net);
        g.click(Action::Code);
        assert_eq!(conn.borrow().codes_asked, 1);
        assert_eq!(g.screen, Screen::Online, "the page opens its prompt after this frame");
        g.update(0.02, &Input::default());
        assert_eq!((g.screen, g.net.is_none()), (Screen::Rooms, true), "cancelled: the old error is not shown");
        assert!(!conn.borrow().left, "a cancelled prompt leaves what was going on alone");
    }

    #[test]
    fn a_message_left_by_another_game_is_not_read_while_the_prompt_is_open() {
        use crate::tables::fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        let conn = Rc::new(RefCell::new(FakeConn::default()));
        conn.borrow_mut().inbox.push("t=state\ngame=tien_len\nphase=playing".into());
        let mut g = Poker::new();
        let mut net = Net::new();
        net.conn = Box::new(conn.clone());
        g.net = Some(net);
        g.click(Action::Code);
        g.update(0.02, &Input::default());
        assert_eq!(g.screen, Screen::Rooms);
        assert!(!conn.borrow().left, "the other game's seat is kept");
    }

    #[test]
    fn a_code_that_is_no_room_code_says_so_and_leaves_the_other_game_alone() {
        use crate::tables::fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        let conn = Rc::new(RefCell::new(FakeConn { code: Some("nope".into()), ..FakeConn::default() }));
        conn.borrow_mut().inbox.push("t=state\ngame=tien_len\nphase=playing".into());
        let mut g = Poker::new();
        let mut net = Net::new();
        net.conn = Box::new(conn.clone());
        g.net = Some(net);
        g.click(Action::Code);
        for _ in 0..40 {
            g.update(0.02, &Input::default());
        }
        assert_eq!(g.screen, Screen::Online, "the error stays up");
        assert_eq!(conn.borrow().inbox.len(), 1, "the other game's message is not read");
        assert_eq!((conn.borrow().status, conn.borrow().error.as_str()), (None, ""), "nor its connection's state");
        g.click(Action::Back);
        assert_eq!(g.screen, Screen::Rooms);
        assert!(!conn.borrow().left, "Back leaves nothing: no join of Poker's began");
    }

    #[test]
    fn coming_back_after_a_bad_code_leaves_the_other_games_table_alone() {
        use crate::tables::fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        let conn = Rc::new(RefCell::new(FakeConn { code: Some("nope".into()), status: Some(tables::Status::Connected), ..FakeConn::default() }));
        let mut g = Poker::new();
        let mut net = Net::new();
        net.conn = Box::new(conn.clone());
        g.net = Some(net);
        g.click(Action::Code);
        for _ in 0..10 {
            g.update(0.02, &Input::default());
        }
        g.reset();
        assert!(!conn.borrow().left, "Poker never joined anything");
    }

    #[test]
    fn a_tap_on_back_as_the_cancel_resolves_deals_nothing() {
        use crate::tables::fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        let conn = Rc::new(RefCell::new(FakeConn::default()));
        let mut g = Poker::new();
        g.layout(true);
        let mut net = Net::new();
        net.conn = Box::new(conn.clone());
        g.net = Some(net);
        g.click(Action::Code);
        let back = g.buttons()[0].rect.center();
        g.update(0.6, &Input { pointer: back, pointer_pressed: true, pointer_down: true, ..Input::default() });
        assert_eq!(g.screen, Screen::Rooms);
        g.update(0.02, &Input { pointer: back, ..Input::default() });
        assert!(g.table.is_none(), "the press was on Back, not on practice");
    }

    #[test]
    fn opening_poker_connects_nowhere_and_a_room_link_goes_straight_to_its_room() {
        let mut g = Poker::new();
        g.reset();
        assert_eq!((g.screen, g.net.is_none()), (Screen::Rooms, true));
        g.update(1.0, &Input::default());
        assert_eq!((g.screen, g.net.is_none()), (Screen::Rooms, true));
        open_online(tables::Start::Room("ABCDEFGH".into()));
        g.reset();
        assert_eq!((g.screen, g.net.is_some()), (Screen::Online, true));
        let mut g = Poker::new();
        g.click(Action::Create);
        assert_eq!((g.screen, g.net.is_some()), (Screen::Online, true), "Tạo phòng joins at once, no menu between");
        for (start, asks) in [(tables::Start::Create, false), (tables::Start::Ask, true)] {
            open_online(start);
            let mut g = Poker::new();
            g.reset();
            assert_eq!((g.screen, g.net.is_some(), g.asked.is_some()), (Screen::Online, true, asks), "from the hub");
        }
    }

    #[test]
    fn entry_targets_fit_every_window_and_back_is_clear_of_the_entry_buttons() {
        for (up, u) in [true, false].into_iter().flat_map(|up| lobby::scales(up).map(move |u| (up, u))) {
            let mut g = Poker::new();
            let size = g.layout(up);
            g.unit_px.set(u);
            let p = g.picker();
            lobby::check(&p, size, u);
            let rooms = g.buttons();
            g.screen = Screen::Online;
            let back = g.buttons();
            assert_eq!(back.len(), 1);
            for b in rooms.iter().filter(|b| b.action != Action::Easy) {
                assert!(!back[0].rect.overlaps(&b.rect), "{size} at {u}: Back on {:?}", b.action);
            }
        }
    }

    #[test]
    fn the_practice_line_says_what_practice_deals() {
        crate::i18n::set_lang(crate::i18n::Lang::En);
        let g = Poker::new();
        assert_eq!((STACK, g.blind(), NAMES.len() - 1), (1000, 20, 5));
        let line = tr(S::LbPkPracticeLine);
        assert_eq!(line.split('\n').next(), Some("5 bots · blinds 10/20 · 1,000 chips"));
        assert!(line.split('\n').all(|form| form.starts_with("5 bots") && form.contains("10/20") && form.ends_with("1,000 chips")), "{line:?}");
    }

    #[test]
    fn the_host_sets_up_seats_and_starts_with_two() {
        use crate::tables::fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        for (size, inset) in crate::table::tests::windows().into_iter().chain([(vec2(667.0, 375.0), Default::default())]).filter(|(s, i)| s.x >= 340.0 || i.top == 0.0) {
            let conn = Rc::new(RefCell::new(FakeConn::default()));
            conn.borrow_mut().status = Some(tables::Status::Connected);
            let mut g = Poker::new();
            let mut net = Net::new();
            net.conn = Box::new(conn.clone());
            g.net = Some(net);
            let six = |kinds: [&str; 6], host: bool| {
                let mut s = format!("t=state\ngame=poker\nphase=waiting\nyou=0\ncode=ABCDEFGH\nhost={host}\nchips=1000\nblind=20\n");
                for (i, k) in kinds.iter().enumerate() {
                    s += &format!("seats.{i}.kind={k}\nseats.{i}.name={}\nseats.{i}.level={}\n", if *k == "bot" { "ECHO" } else { "" }, i % 2);
                }
                s
            };
            conn.borrow_mut().inbox.push(six(["human", "empty", "bot", "empty", "empty", "bot"], true));
            g.update(0.0, &Input::default());
            assert!(g.layout_fluid(size, inset));
            let (field, felt, hint) = (g.lay.field(), g.lay.felt, g.setup_hint());
            for local in 1..=6 {
                let r = g.setup_row(local)[0];
                assert!(r.x >= felt.x + 8.0 && r.right() <= felt.right() - 8.0 && r.y >= felt.y + 40.0 && r.bottom() <= hint.y, "{size}: row {local} {r:?} in {felt:?} over the hint {hint:?}");
            }
            let fits = |s: &str, room: f32| crate::common::tests::font_width(kit::pick(s, room, 12.0, crate::common::tests::font_width), 12.0) <= room + 0.5;
            let off = g.setup_row(2)[3];
            let chips = g.setup_row(6)[0];
            assert!(fits(&practice_line(g.net.as_ref().unwrap()), chips.w - 2.0 * off.w - 16.0), "{size}: the practice chips are cut in {chips:?}");
            let b = g.buttons();
            for local in 1..6 {
                let (text, room) = g.setup_label(g.net.as_ref().unwrap(), local);
                let text = text.replace("ECHO", "NOVA");
                assert!(fits(&text, room.w) && b.iter().all(|x| !x.rect.overlaps(&room)), "{size}: row {local}'s {text:?} in {room:?} is cut or under a button");
            }
            // The chat's seat taps and buttons leave every setup button alone.
            let cx = g.chat_ctx();
            for x in &b {
                assert!(!cx.seats.iter().any(|s| s.area.contains(x.rect.center())), "{size}: a chat seat over {:?}", x.action);
                assert!(!x.rect.overlaps(&cx.button) && !x.rect.overlaps(&cx.fun_button), "{size}: a chat button {:?} {:?} over {:?} {:?}", cx.button, cx.fun_button, x.action, x.rect);
            }
            let has = |a: Action| b.iter().any(|x| x.action == a && x.enabled);
            assert!(has(Action::SeatAdd(1)) && has(Action::SeatLevel(2)) && has(Action::SeatOff(5)) && has(Action::Start));
            assert!(has(Action::ChipsLess) && has(Action::ChipsMore));
            assert!(!has(Action::SeatAdd(2)) && !has(Action::SeatOff(1)) && !has(Action::SeatAdd(0)));
            for x in &b {
                let inside = |a: Rect| x.rect.x >= a.x && x.rect.y >= a.y && x.rect.right() <= a.right() && x.rect.bottom() <= a.bottom();
                assert!(inside(field) && x.rect.w >= 44.0 && x.rect.h >= 44.0, "{size} {:?} {:?}", x.action, x.rect);
                if matches!(x.action, Action::SeatAdd(_) | Action::SeatLevel(_) | Action::SeatOff(_) | Action::ChipsLess | Action::ChipsMore) {
                    assert!(inside(felt), "{size}: {:?} {:?} leaves the felt {felt:?}", x.action, x.rect);
                }
                for y in &b {
                    assert!(x.action == y.action || !x.rect.overlaps(&y.rect), "{size}: {:?} over {:?}", x.action, y.action);
                }
            }
            g.click(Action::SeatAdd(1));
            let (text, room) = g.setup_label(g.net.as_ref().unwrap(), 1);
            let level = g.setup_row(1)[2];
            assert!((0..3).all(|l| fits(tables::level_name(l), level.w - 12.0)), "{size}: a level's name is cut in {level:?}");
            assert_eq!(text, tr(S::TlEmptySeat), "{size}: until the table answers, the row says what the seat is");
            assert!(fits(&text, room.w) && room.right() <= level.x, "{size}: {text:?} in {room:?} is cut or under the level button {level:?}");
            g.click(Action::SeatLevel(2));
            g.click(Action::SeatLevel(5));
            g.click(Action::SeatOff(5));
            g.click(Action::ChipsMore);
            for _ in 0..15 {
                g.update(1.0 / 30.0, &Input::default());
            }
            assert_eq!(conn.borrow_mut().sent.pop().unwrap(), "{\"t\":\"practice\",\"chips\":2000,\"blind\":20}");
            assert_eq!(
                conn.borrow().sent,
                ["{\"t\":\"seat\",\"seat\":1,\"bot\":1}", "{\"t\":\"seat\",\"seat\":2,\"bot\":1}", "{\"t\":\"seat\",\"seat\":5,\"bot\":-1}"],
                "seat 5's level then X: one message"
            );
            // Alone: START is off. Not the host: no seat buttons.
            conn.borrow_mut().inbox.push(six(["human", "empty", "empty", "empty", "empty", "empty"], true));
            g.update(0.0, &Input::default());
            assert!(g.buttons().iter().any(|x| x.action == Action::Start && !x.enabled));
            conn.borrow_mut().inbox.push(six(["human", "empty", "bot", "empty", "empty", "bot"], false));
            g.update(0.0, &Input::default());
            assert!(!g.buttons().iter().any(|x| matches!(x.action, Action::SeatAdd(_) | Action::SeatLevel(_) | Action::SeatOff(_) | Action::ChipsLess | Action::ChipsMore)));
        }
    }
    #[test]
    fn a_guest_whose_view_turns_host_gets_the_seat_buttons_start_and_setup_without_a_reload() {
        use crate::tables::fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        let conn = Rc::new(RefCell::new(FakeConn::default()));
        conn.borrow_mut().status = Some(tables::Status::Connected);
        let mut g = Poker::new();
        let mut net = Net::new();
        net.conn = Box::new(conn.clone());
        g.net = Some(net);
        let view = |phase: &str, host: bool| {
            let mut s = format!("t=state\ngame=poker\nphase={phase}\nyou=1\ncode=ABCDEFGH\nhost={host}\nchips=1000\nblind=20\nseats.0.kind=human\nseats.0.name=Lan\nseats.1.kind=human\nseats.1.name=Minh\nseats.2.kind=bot\nseats.2.name=ECHO\nseats.2.level=1\n");
            if phase == "results" {
                s += "hand.n=1\nhand.ply=9\nhand.turn=0\nhand.mine=3\nhand.pot=0\nhand.stacks.0=900\nhand.stacks.1=1100\nhand.stacks.2=1000\nhand.bets.0=0\nhand.bets.1=0\nhand.bets.2=0";
            }
            s
        };
        let shows = |g: &mut Poker, wanted: fn(Action) -> bool| {
            assert!(g.layout_fluid(vec2(390.0, 844.0), Default::default()));
            g.buttons().iter().any(|x| x.enabled && wanted(x.action))
        };
        let seat_or_start = |a: Action| matches!(a, Action::SeatLevel(_) | Action::SeatAdd(_) | Action::Start);
        conn.borrow_mut().inbox.push(view("waiting", false));
        g.update(0.0, &Input::default());
        assert!(!shows(&mut g, seat_or_start), "a guest has no seat buttons or START");
        conn.borrow_mut().inbox.push(view("waiting", true));
        g.update(0.0, &Input::default());
        assert!(shows(&mut g, |a| matches!(a, Action::SeatLevel(2))) && shows(&mut g, |a| a == Action::Start));
        conn.borrow_mut().inbox.push(view("results", false));
        g.update(0.0, &Input::default());
        assert!(!shows(&mut g, |a| a == Action::Setup), "no SETUP for a guest");
        conn.borrow_mut().inbox.push(view("results", true));
        g.update(0.0, &Input::default());
        assert!(shows(&mut g, |a| a == Action::Setup), "SETUP once the table says host");
    }

    #[test]
    fn backing_out_to_the_hub_gives_the_table_up_between_hands_and_keeps_the_seat_in_a_hand() {
        use crate::tables::fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        for (phase, seated, given_up) in [("waiting", true, true), ("results", true, true), ("playing", true, false), ("playing", false, false)] {
            let conn = Rc::new(RefCell::new(FakeConn::default()));
            conn.borrow_mut().status = Some(tables::Status::Connected);
            let mut g = Poker::new();
            let mut net = Net::new();
            net.conn = Box::new(conn.clone());
            g.net = Some(net);
            let you = if seated { "you=0" } else { "waiting=2" };
            conn.borrow_mut().inbox.push(format!(
                "t=state\ngame=poker\nphase={phase}\n{you}\ncode=ABCDEFGH\nhost=true\nseats.0.kind=human\nseats.0.name=Lan\nseats.1.kind=bot\nseats.1.name=ECHO\n\
hand.n=1\nhand.ply=0\nhand.turn=1\nhand.mine=3\nhand.pot=30\nhand.stacks.0=990\nhand.stacks.1=980\nhand.bets.0=10\nhand.bets.1=20"
            ));
            g.update(0.0, &Input::default());
            assert_eq!(crate::games::left_to_hub(&mut g), phase == "playing" && seated, "{phase} {seated}: the seat kept");
            assert_eq!(conn.borrow().left, given_up, "{phase} {seated}");
        }
    }

    fn host_table(phase: &str, chips: u32, blind: u32, levels: [i64; 6]) -> String {
        let mut s = format!("t=state\ngame=poker\nphase={phase}\nyou=0\ncode=ABCDEFGH\nhost=true\nchips={chips}\nblind={blind}\n");
        for (i, l) in levels.iter().enumerate() {
            let kind = match l {
                -2 => "empty",
                -1 => "human",
                _ => "bot",
            };
            s += &format!("seats.{i}.kind={kind}\nseats.{i}.name=\nseats.{i}.level={}\n", l.max(&0));
        }
        s
    }

    fn online_host(first: String) -> (Poker, std::rc::Rc<std::cell::RefCell<crate::tables::fake::FakeConn>>) {
        let conn = std::rc::Rc::new(std::cell::RefCell::new(crate::tables::fake::FakeConn::default()));
        conn.borrow_mut().status = Some(tables::Status::Connected);
        let mut g = Poker::new();
        g.layout(false);
        let mut net = Net::new();
        net.conn = Box::new(conn.clone());
        g.net = Some(net);
        conn.borrow_mut().inbox.push(first);
        g.update(1.0 / 30.0, &Input::default());
        (g, conn)
    }

    #[test]
    fn thirteen_setup_clicks_in_nine_seconds_stay_within_the_tables_limit_and_end_where_clicked() {
        let mut table = (1000u32, 20u32, [-1i64, -2, 0, 1, -1, 1]);
        let (mut g, conn) = online_host(host_table("waiting", 1000, 20, table.2));
        let clicks = [Action::ChipsMore, Action::ChipsMore, Action::ChipsLess, Action::ChipsMore, Action::ChipsMore]
            .into_iter()
            .chain([Action::SeatAdd(1), Action::SeatLevel(1), Action::SeatLevel(1), Action::SeatLevel(1)])
            .chain([Action::SeatLevel(5), Action::SeatOff(5), Action::SeatAdd(5), Action::SeatLevel(5)])
            .collect::<Vec<_>>();
        assert_eq!(clicks.len(), 13);
        let (mut read, mut at) = (0, Vec::new());
        for frame in 0..30 * 30 {
            if frame % 20 == 0 && frame / 20 < clicks.len() {
                g.click(clicks[frame / 20]);
            }
            g.update(1.0 / 30.0, &Input::default());
            let new: Vec<String> = conn.borrow().sent[read..].to_vec();
            read += new.len();
            for m in new {
                if let Some((c, b)) = m.strip_prefix("{\"t\":\"practice\",\"chips\":").and_then(|r| r.strip_suffix('}')).and_then(|r| r.split_once(",\"blind\":")) {
                    (table.0, table.1) = (c.parse().unwrap(), b.parse().unwrap());
                } else if let Some((s, b)) = m.strip_prefix("{\"t\":\"seat\",\"seat\":").and_then(|r| r.strip_suffix('}')).and_then(|r| r.split_once(",\"bot\":")) {
                    table.2[s.parse::<usize>().unwrap()] = match b.parse::<i64>().unwrap() {
                        -1 => -2,
                        l => l,
                    };
                } else {
                    continue;
                }
                at.push(frame);
                conn.borrow_mut().inbox.push(host_table("waiting", table.0, table.1, table.2));
            }
        }
        assert_eq!((table.0, table.1, table.2[1], table.2[5]), (10000, 100, 0, 0), "the table ends where the host's clicks did");
        for (i, &f) in at.iter().enumerate() {
            let within = at[i..].iter().filter(|&&x| x < f + 10 * 30).count();
            assert!(within <= 7, "{within} setup messages in 10 s from frame {f}: {at:?}");
        }
    }

    #[test]
    fn a_double_tap_on_the_chips_steps_twice() {
        let (mut g, conn) = online_host(host_table("waiting", 1000, 20, [-1, 0, -2, -2, -2, -2]));
        g.click(Action::ChipsMore);
        g.update(1.0 / 30.0, &Input::default());
        g.click(Action::ChipsMore);
        for _ in 0..30 {
            g.update(1.0 / 30.0, &Input::default());
        }
        let sent: Vec<String> = conn.borrow().sent.iter().filter(|m| m.contains("practice")).cloned().collect();
        assert_eq!(sent, ["{\"t\":\"practice\",\"chips\":5000,\"blind\":50}"], "1000, 2000, then 5000");
    }

    #[test]
    fn a_normal_setup_starts_within_a_second_and_start_says_it_is_saving() {
        let mut table = (1000u32, 20u32, [-1i64, -2, -2, -2, -2, -2]);
        let (mut g, conn) = online_host(host_table("waiting", 1000, 20, table.2));
        let start = |g: &Poker| g.buttons().into_iter().find(|b| b.action == Action::Start).expect("START");
        let (mut read, mut pressed, mut started) = (0, None, None);
        for frame in 0..15 * 30 {
            match frame {
                f if f % 15 == 0 && f / 15 < 5 => g.click(Action::SeatAdd(f as u8 / 15 + 1)),
                75 => g.click(Action::ChipsMore),
                81 => {
                    g.click(Action::Start);
                    pressed = Some(frame);
                    let b = start(&g);
                    assert!(!b.enabled && b.label == tr(S::Saving), "START waits for the chips, and says so: {}", b.label);
                }
                _ => {}
            }
            g.update(1.0 / 30.0, &Input::default());
            let new: Vec<String> = conn.borrow().sent[read..].to_vec();
            read += new.len();
            for m in new {
                if m == "{\"t\":\"start\"}" {
                    started.get_or_insert(frame);
                } else if let Some((c, b)) = m.strip_prefix("{\"t\":\"practice\",\"chips\":").and_then(|r| r.strip_suffix('}')).and_then(|r| r.split_once(",\"blind\":")) {
                    (table.0, table.1) = (c.parse().unwrap(), b.parse().unwrap());
                    conn.borrow_mut().inbox.push(host_table("waiting", table.0, table.1, table.2));
                } else if let Some((s, _)) = m.strip_prefix("{\"t\":\"seat\",\"seat\":").and_then(|r| r.split_once(',')) {
                    table.2[s.parse::<usize>().unwrap()] = 1;
                    conn.borrow_mut().inbox.push(host_table("waiting", table.0, table.1, table.2));
                }
            }
        }
        let (pressed, started) = (pressed.unwrap(), started.expect("START went"));
        assert!(started - pressed <= 30, "START {} frames after the press", started - pressed);
        assert_eq!((table.0, table.2), (2000, [-1, 1, 1, 1, 1, 1]), "dealt with the setup the host sees");
    }

    #[test]
    fn the_guest_s_waiting_line_keeps_between_the_side_seats() {
        use crate::common::tests::font_width;
        use crate::tables::fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        for (size, inset) in crate::table::tests::windows().into_iter().chain([(vec2(667.0, 375.0), Default::default())]).filter(|(s, i)| s.x >= 340.0 || i.top == 0.0) {
            let conn = Rc::new(RefCell::new(FakeConn::default()));
            conn.borrow_mut().status = Some(tables::Status::Connected);
            let mut g = Poker::new();
            let mut net = Net::new();
            net.conn = Box::new(conn.clone());
            g.net = Some(net);
            let mut s = "t=state\ngame=poker\nphase=waiting\nyou=1\ncode=ABCDEFGH\nhost=false\nchips=1000\nblind=20\nstartsIn=90000\n".to_string();
            for i in 0..6 {
                s += &format!("seats.{i}.kind={}\nseats.{i}.name=Quỳnh Anh {i}\nseats.{i}.level=1\n", if i < 2 { "human" } else { "bot" });
            }
            conn.borrow_mut().inbox.push(s);
            g.update(0.0, &Input::default());
            conn.borrow_mut().status = Some(tables::Status::Reconnecting);
            assert!(g.layout_fluid(size, inset));
            let (line, lines) = (g.waiting_line(24.0), g.waiting_line(96.0));
            for lang in [crate::i18n::Lang::Vi, crate::i18n::Lang::En] {
                crate::i18n::set_lang(lang);
                let code = format!("{} ABCDEFGH", tr(S::TlRoomCode));
                for (text, room) in [(g.net_status().unwrap().to_string(), line), (tr(S::TlWaitingHost).into(), line), (practice_line(g.net.as_ref().unwrap()), lines), (code, lines)] {
                    let shown = kit::pick(&text, room.w, 12.0, font_width);
                    assert!(font_width(shown, 12.0) <= room.w + 0.5, "{size} {lang:?}: {shown:?} is cut in {room:?}");
                }
            }
            crate::i18n::set_lang(crate::i18n::Lang::En);
            assert!(lines.bottom() <= g.lay.felt.bottom() - 8.0, "{size}: the waiting lines {lines:?} leave the felt");
            for (i, p) in g.lay.seats.iter().enumerate() {
                for r in [line, lines] {
                    assert!(!p.rects()[1].overlaps(&r) && !p.plate.overlaps(&r), "{size}: seat {i} {:?} meets the waiting lines {r:?}", p.rects());
                }
            }
        }
    }

    #[test]
    fn a_second_tap_on_start_does_not_raise_when_the_hand_comes() {
        let hand = |n: u32| {
            format!(
                "t=state\ngame=poker\nphase=playing\nyou=0\nhost=true\ncode=ABCDEFGH\nseats.0.kind=human\nseats.0.name=A\nseats.1.kind=bot\nseats.1.name=ECHO\n\
hand.n={n}\nhand.ply=0\nhand.turn=0\nhand.mine={}\nhand.pot=30\nhand.toCall=10\nhand.minRaise=40\nhand.maxRaise=990\nhand.canRaise=true\n\
hand.stacks.0=990\nhand.stacks.1=980\nhand.bets.0=10\nhand.bets.1=20",
                n * 3
            )
        };
        let tap = |g: &mut Poker, a: Action| {
            let p = g.buttons().into_iter().find(|b| b.action == a).map(|b| b.rect.center()).expect("the button");
            g.update(0.0, &Input::default());
            g.update(0.0, &Input { pointer: p, pointer_pressed: true, pointer_down: true, ..Input::default() });
            g.update(0.0, &Input { pointer: p, ..Input::default() });
        };
        let moves = |g: &Poker| g.buttons().into_iter().filter(|b| matches!(b.action, Action::Fold | Action::Call | Action::Raise | Action::Less | Action::Half | Action::PotSize | Action::Max | Action::More)).map(|b| b.enabled).collect::<Vec<_>>();
        let acts = |c: &std::rc::Rc<std::cell::RefCell<crate::tables::fake::FakeConn>>| c.borrow().sent.iter().filter(|m| m.contains("\"act\"")).count();
        for greyed in [false, true] {
            let (mut g, conn) = online_host(host_table("waiting", 1000, 20, [-1, 0, -2, -2, -2, -2]));
            assert!(g.layout_fluid(vec2(390.0, 844.0), Default::default()));
            let start = g.buttons().into_iter().find(|b| b.action == Action::Start).map(|b| b.rect).expect("START");
            tap(&mut g, Action::Start);
            assert!(g.move_guard > 0.0 && conn.borrow().sent.iter().any(|m| m.contains("start")), "START arms the guard and starts");
            if greyed {
                g.update(crate::card_ui::LEAVE_GUARD + 0.1, &Input::default());
                assert!(g.buttons().iter().any(|b| b.action == Action::Start && !b.enabled), "START says Saving (greyed) while the table has not answered, and the host taps it again");
                tap(&mut g, Action::Start);
            }
            conn.borrow_mut().inbox.push(hand(1));
            g.update(0.0, &Input::default());
            assert!(g.layout_fluid(vec2(390.0, 844.0), Default::default()) && g.ready());
            assert!(g.buttons().iter().any(|b| b.action == Action::Raise && b.rect.overlaps(&start)), "RAISE comes where START was");
            assert!(moves(&g).iter().all(|&on| !on), "greyed {greyed}: the moves are greyed while the guard runs");
            tap(&mut g, Action::Raise);
            assert_eq!(acts(&conn), 0, "greyed {greyed}: a tap in the hand's first moment is ignored");
            g.update(crate::card_ui::LEAVE_GUARD + 0.1, &Input::default());
            assert!(moves(&g).iter().all(|&on| on));
            tap(&mut g, Action::Raise);
            assert_eq!(acts(&conn), 1);
            conn.borrow_mut().inbox.push(hand(2));
            g.update(0.0, &Input::default());
            tap(&mut g, Action::Raise);
            assert_eq!(acts(&conn), 2, "a hand that did not follow a START tap takes its first move at once");
        }
    }

    #[test]
    fn a_held_start_and_space_do_not_bet_while_the_guard_runs() {
        let (mut g, conn) = online_host(host_table("waiting", 1000, 20, [-1, 0, -2, -2, -2, -2]));
        assert!(g.layout_fluid(vec2(390.0, 844.0), Default::default()));
        g.update(0.0, &Input::default());
        let start = g.buttons().into_iter().find(|b| b.action == Action::Start).map(|b| b.rect.center()).expect("START");
        let held = Input { pointer: start, pointer_down: true, ..Input::default() };
        g.update(0.0, &Input { pointer_pressed: true, ..held });
        for _ in 0..4 {
            g.update(0.3, &held);
        }
        conn.borrow_mut().inbox.push(
            "t=state\ngame=poker\nphase=playing\nyou=0\nhost=true\ncode=ABCDEFGH\nseats.0.kind=human\nseats.0.name=A\nseats.1.kind=bot\nseats.1.name=ECHO\n\
hand.n=1\nhand.ply=0\nhand.turn=0\nhand.mine=3\nhand.pot=30\nhand.toCall=10\nhand.minRaise=40\nhand.maxRaise=990\nhand.canRaise=true\n\
hand.stacks.0=990\nhand.stacks.1=980\nhand.bets.0=10\nhand.bets.1=20"
                .into(),
        );
        g.update(0.0, &held);
        assert!(g.ready() && g.move_guard > 0.0, "a press still held on START when the hand comes keeps the guard on");
        g.update(0.0, &Input { pointer: start, ..Input::default() });
        g.update(0.0, &Input { action_pressed: true, ..Input::default() });
        let acts = || conn.borrow().sent.iter().filter(|m| m.contains("\"act\"")).count();
        assert_eq!(acts(), 0, "neither the release on RAISE nor Space bets while the moves are greyed");
        g.update(crate::card_ui::LEAVE_GUARD + 0.1, &Input::default());
        g.update(0.0, &Input { action_pressed: true, ..Input::default() });
        assert_eq!(acts(), 1, "Space calls once the guard is over");
    }

    #[test]
    fn next_hand_greys_the_moves_for_half_a_second_of_real_time() {
        let mut g = Poker::new();
        g.start(3, Level::Easy);
        assert!(g.layout_fluid(vec2(390.0, 844.0), Default::default()));
        for _ in 0..4000 {
            if g.buttons().iter().any(|b| b.action == Action::Again && b.enabled) {
                break;
            }
            if g.ready() {
                g.click(Action::Fold);
            }
            g.update(0.1, &Input::default());
        }
        let next = g.buttons().into_iter().find(|b| b.action == Action::Again && b.enabled).map(|b| b.rect.center()).expect("NEXT HAND");
        g.update(0.0, &Input { pointer: next, pointer_pressed: true, pointer_down: true, ..Input::default() });
        g.update(0.0, &Input { pointer: next, ..Input::default() });
        assert!(g.move_guard > 0.0, "NEXT HAND arms the guard");
        assert!(g.buttons().iter().filter(|b| matches!(b.action, Action::Fold | Action::Call | Action::Raise)).all(|b| !b.enabled), "the moves are greyed");
        crate::common::set_real_dt(0.1);
        for _ in 0..6 {
            g.update(1.0 / 30.0, &Input::default());
        }
        crate::common::set_real_dt(0.0);
        assert_eq!(g.move_guard, 0.0, "the guard counts real time (0.6 s), not the capped game step (0.2 s)");
    }

    #[test]
    fn the_host_s_setup_says_when_the_link_drops_or_a_change_is_refused() {
        let (mut g, conn) = online_host(host_table("waiting", 1000, 20, [-1, 0, -2, -2, -2, -2]));
        let line = |g: &Poker| g.setup_line(g.net.as_ref().unwrap()).to_string();
        assert_eq!(line(&g), tr(S::TlSetupHint));
        conn.borrow_mut().status = Some(tables::Status::Reconnecting);
        assert_eq!(line(&g), tr(S::TlReconnecting));
        conn.borrow_mut().status = Some(tables::Status::Connected);
        g.net.as_mut().unwrap().status = tables::error_text("bad_seat").into();
        assert_eq!(line(&g), tables::error_text("bad_seat"));
    }

    #[test]
    fn a_waiting_start_is_dropped_by_a_refusal_read_in_the_same_frame() {
        let (mut g, conn) = online_host(host_table("waiting", 1000, 20, [-1, 0, 0, 0, 0, 0]));
        for seat in 1..6 {
            g.click(Action::SeatLevel(seat));
        }
        g.click(Action::ChipsMore);
        g.click(Action::Start);
        assert_eq!(conn.borrow().sent.len(), 4, "4 unanswered at most: {:?}", conn.borrow().sent);
        conn.borrow_mut().inbox.push("t=refused\nreason=bad_seat".into());
        g.update(13.0, &Input::default());
        g.update(1.0 / 30.0, &Input::default());
        assert!(conn.borrow().sent.iter().all(|m| !m.contains("start") && !m.contains("practice")), "{:?}", conn.borrow().sent);
    }

    #[test]
    fn setup_lights_again_after_the_link_drops_on_the_results() {
        let results = host_table("results", 1000, 20, [-1, 0, -2, -2, -2, -2]);
        let (mut g, conn) = online_host(results.clone());
        let setups = |c: &std::rc::Rc<std::cell::RefCell<crate::tables::fake::FakeConn>>| c.borrow().sent.iter().filter(|m| m.contains("setup")).count();
        let lit = |g: &Poker| g.buttons().iter().any(|b| b.action == Action::Setup && b.enabled);
        assert!(lit(&g));
        g.click(Action::Setup);
        g.click(Action::Setup);
        assert_eq!(setups(&conn), 1);
        assert!(!lit(&g), "greyed while it is on its way");
        conn.borrow_mut().status = Some(tables::Status::Reconnecting);
        g.update(1.0 / 30.0, &Input::default());
        conn.borrow_mut().status = Some(tables::Status::Connected);
        conn.borrow_mut().inbox.push(results);
        g.update(1.0 / 30.0, &Input::default());
        assert!(lit(&g), "back into the same results");
        g.click(Action::Setup);
        assert_eq!(setups(&conn), 2);
    }

    #[test]
    fn a_seatless_player_sits_down_and_a_waiting_one_sees_from_that_seat() {
        use crate::tables::fake::FakeConn;
        use std::{cell::RefCell, rc::Rc};
        let conn = Rc::new(RefCell::new(FakeConn::default()));
        conn.borrow_mut().status = Some(tables::Status::Connected);
        let mut g = Poker::new();
        g.layout(true);
        let mut net = Net::new();
        net.conn = Box::new(conn.clone());
        g.net = Some(net);
        let base = "t=state\ngame=poker\nphase=waiting\ncode=ABCDEFGH\nchips=1000\nblind=20\nseats.0.kind=human\nseats.0.name=Lan\nseats.1.kind=bot\nseats.1.name=ECHO\nseats.2.kind=empty\nseats.2.name=\n";
        conn.borrow_mut().inbox.push(format!("{base}you=-1\nwaiting=-1\n"));
        g.update(0.0, &Input::default());
        assert!(g.seatless());
        let sit = g.buttons().into_iter().find(|b| b.action == Action::Again).expect("SIT DOWN");
        assert!(sit.enabled);
        assert_eq!(sit.label, tr(S::TlSitDown));
        g.click(Action::Again);
        assert_eq!(conn.borrow().sent.last().unwrap(), "{\"t\":\"again\"}");
        // Waiting for seat 2 during a hand: the table is seen from seat 2.
        conn.borrow_mut().inbox.push(format!("{base}you=-1\nwaiting=2\n"));
        g.update(0.0, &Input::default());
        assert!(!g.seatless());
        assert_eq!(g.me(), 2);
        // A second PLAY AGAIN refused as "not now" is not shown as an error.
        conn.borrow_mut().inbox.push("t=refused\nreason=not_now".into());
        g.update(0.0, &Input::default());
        assert!(g.net.as_ref().unwrap().status.is_empty());
    }

    #[test]
    fn the_action_buttons_sit_in_the_action_area_44_or_more_at_every_size() {
        for (sz, inset) in crate::table::tests::windows() {
            let mut g = Poker::new();
            g.click(Action::Easy);
            assert!(g.layout_fluid(sz, inset), "{sz}");
            let b = g.buttons();
            assert_eq!(b.len(), 8, "{sz}");
            for (i, x) in b.iter().enumerate() {
                let a = g.lay.actions;
                let inside = x.rect.x >= a.x - 0.01 && x.rect.y >= a.y - 0.01 && x.rect.right() <= a.right() + 0.01 && x.rect.bottom() <= a.bottom() + 0.01;
                assert!(x.rect.w >= 44.0 && x.rect.h >= 44.0 && inside, "{sz} {inset:?}: {:?} {:?}", x.action, x.rect);
                assert!(b[i + 1..].iter().all(|y| !x.rect.overlaps(&y.rect)), "{sz} {inset:?}: {:?} overlaps", x.action);
            }
        }
    }

    #[test]
    fn a_double_click_on_start_or_sit_down_sends_once() {
        let count = |c: &std::rc::Rc<std::cell::RefCell<crate::tables::fake::FakeConn>>, kind: &str| c.borrow().sent.iter().filter(|m| m.starts_with(&format!("{{\"t\":\"{kind}\""))).count();
        let (mut g, conn) = online_host(host_table("waiting", 1000, 20, [-1, 0, -2, -2, -2, -2]));
        g.click(Action::Start);
        g.click(Action::Start);
        assert_eq!(count(&conn, "start"), 1, "{:?}", conn.borrow().sent);
        let b = g.buttons().into_iter().find(|b| b.action == Action::Start).expect("START");
        assert!(!b.enabled && b.label == tr(S::Saving), "greyed, saving: {}", b.label);
        g.update(3.1, &Input::default());
        g.click(Action::Start);
        assert_eq!(count(&conn, "start"), 2, "no answer in 3 s: it goes again");
        let base = "t=state\ngame=poker\nphase=waiting\ncode=ABCDEFGH\nchips=1000\nblind=20\nseats.0.kind=human\nseats.0.name=Lan\nseats.1.kind=bot\nseats.1.name=ECHO\nseats.2.kind=empty\nseats.2.name=\n";
        let (mut g, conn) = online_host(format!("{base}you=-1\nwaiting=-1\n"));
        g.click(Action::Again);
        g.click(Action::Again);
        assert_eq!(count(&conn, "again"), 1, "SIT DOWN");
    }

    #[test]
    fn a_too_fast_shows_no_error_keeps_a_move_on_its_way_and_play_again_can_go_again() {
        let (mut g, conn) = online_host(host_table("results", 1000, 20, [-1, 0, -2, -2, -2, -2]) + "hand.n=1\n");
        g.click(Action::Again);
        assert_eq!(conn.borrow().sent.last().unwrap(), "{\"t\":\"again\"}");
        g.net.as_mut().unwrap().sent = Some((1, 4));
        conn.borrow_mut().inbox.push("t=refused\nreason=too_fast\nfor=again".into());
        g.update(1.0 / 30.0, &Input::default());
        let n = g.net.as_ref().unwrap();
        assert!(n.status.is_empty(), "no error: {}", n.status);
        assert_eq!(n.sent, Some((1, 4)), "a move on its way still waits for its answer");
        let b = g.buttons().into_iter().find(|b| b.action == Action::Again).expect("PLAY AGAIN");
        assert!(b.enabled && b.label == tr(S::TlAgain), "PLAY AGAIN lights again: {}", b.label);
    }

    #[test]
    fn the_too_fast_note_sits_inside_the_field_clear_of_the_buttons() {
        for portrait in [false, true] {
            let (mut g, _conn) = online_host(host_table("waiting", 1000, 20, [-1, 0, -2, -2, -2, -2]));
            g.layout(portrait);
            g.update(1.0 / 30.0, &Input::default());
            let cx = g.chat_ctx();
            let r = crate::chat::note_rect(&cx, 220.0, 32.0);
            assert!(r.x >= 0.0 && r.y >= 0.0 && r.right() <= cx.size.x && r.bottom() <= cx.size.y, "{r:?} in {:?}", cx.size);
            assert!(!r.overlaps(&cx.fun_button) && !r.overlaps(&cx.button), "{r:?}");
        }
    }

    #[test]
    fn a_refused_sit_down_says_why() {
        let base = "t=state\ngame=poker\nphase=waiting\ncode=ABCDEFGH\nchips=1000\nblind=20\nseats.0.kind=human\nseats.0.name=Lan\nseats.1.kind=bot\nseats.1.name=ECHO\nseats.2.kind=empty\nseats.2.name=\n";
        let (mut g, conn) = online_host(format!("{base}you=-1\nwaiting=-1\n"));
        g.click(Action::Again);
        conn.borrow_mut().inbox.push("t=refused\nreason=table_full\nfor=again".into());
        g.update(1.0 / 30.0, &Input::default());
        assert_eq!(g.net.as_ref().unwrap().status, tables::error_text("table_full"));
    }
}
