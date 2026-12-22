//! Tiến lên: the Vietnamese shedding card game, you against three bots.
//!
//! The rules and the bots live in the `cards` crate (`crates/cards`), with
//! no drawing, so a server can run the same rules for online tables; every
//! rule variant is written down in `docs/cards.md`. This file deals, takes
//! taps and keys, animates and draws.
//!
//! What the player does: picks cards from their hand and plays a
//! combination that beats the one on the table, or passes. How it scores:
//! the place the player finishes in (1st 300, 2nd 150, 3rd 60, 4th 0), plus
//! 20 for every round they win and 50 for every chop. How it ends: the hand
//! is played to its end (a fast-forward button once the player is out), every
//! hand left is shown face up with the settlement, and the hand is banked as
//! a run of its own. Ván tiếp deals the next hand; the run ends when the
//! player leaves the table, a win when they are ahead there.
//!
//! Look: the calm card table (`cards_art`, `table`) and three robot players
//! of our own. Card games here are for fun: nothing is wagered, no chips.

use crate::card_lobby::{self as lobby, Picker};
use crate::card_ui::{self, SheetRow};
use super::{ArcadeGame, Chrome, HandResult, Input, Stat, Status, TouchControls};
use crate::art::{self, ease_back, ease_out, hash, hex, mix, smooth, tint, Frame};
use crate::cards_art::{self as deck, Look, PLAIN};
use crate::common::*;
use crate::kit::{self, Kind, Press};
use crate::table::{self, CARD_RATIO};
use crate::table_ui::{self, SEAT_COLORS};
use crate::i18n::{tr, S};
use crate::sound::{self, Sfx};
use cards::bot::{self, HardSearch, Level};
use cards::tien_len::{classify, plays, Breakdown, Move, Payout, Refusal, Rules, Table, SEATS};
use cards::{Card, CardSet, Rng};
use macroquad::prelude::*;
use std::fmt::Write;

mod online;
pub use online::open_online;

// --- Rules of this game in the arcade --------------------------------------

/// Points for finishing 1st to 4th.
pub const PLACE_POINTS: [u32; 4] = proto::TIEN_LEN_PLACE_POINTS;
/// Points for winning a round (everyone else passed).
pub const ROUND_POINTS: u32 = proto::TIEN_LEN_ROUND_POINTS;
/// Points for chopping (beating a 2 or a bomb with a bomb).
pub const CHOP_POINTS: u32 = proto::TIEN_LEN_CHOP_POINTS;

/// The bots' names, by seat (seat 0 is the player). Play goes 0, 1, 2, 3:
/// from the player to the right, the top, the left (counter-clockwise).
const NAMES: [&str; 6] = table_ui::ROBOT_NAMES;

/// A room the player picks before each hand: who sits at the table and how
/// much the hand's points are multiplied by.
struct Room {
    name: S,
    levels: [Level; SEATS],
    mult: u32,
    color: Color,
}

const ROOMS: [Room; 3] = [
    Room { name: S::TlRoomBeginner, levels: [Level::Normal, Level::Easy, Level::Normal, Level::Easy], mult: proto::TIEN_LEN_ROOM_MULTS[0], color: hex(0x7dff7a) },
    Room { name: S::TlRoomStandard, levels: [Level::Normal, Level::Normal, Level::Hard, Level::Easy], mult: proto::TIEN_LEN_ROOM_MULTS[1], color: hex(0x2de2c8) },
    Room { name: S::TlRoomMasters, levels: [Level::Normal, Level::Hard, Level::Hard, Level::Normal], mult: proto::TIEN_LEN_ROOM_MULTS[2], color: hex(0xff4fd8) },
];
const ROOM_KEY: &str = "tl.room";

fn saved_room(saved: i32, legacy: i32) -> usize {
    (if saved > 0 { saved - 1 } else { legacy }).clamp(0, ROOMS.len() as i32 - 1) as usize
}

fn room_bots(room: &Room) -> [lobby::Bot; SEATS - 1] {
    std::array::from_fn(|i| match room.levels[i + 1] {
        Level::Easy => lobby::Bot::Easy,
        Level::Normal => lobby::Bot::Normal,
        Level::Hard => lobby::Bot::Hard,
    })
}

// --- Timing ----------------------------------------------------------------

/// Between two dealt cards, and the flight of one.
const DEAL_STEP: f32 = 0.02;
const FLY: f32 = 0.3;
/// How long the deal lasts, the last card's flight included.
const DEAL_TIME: f32 = DEAL_STEP * 52.0 + FLY + TURN;
/// A dealt card of the player's turning face up once it has landed.
const TURN: f32 = 0.18;
const TAP_GUARD: f32 = 0.35;
/// A bot's pause before it passes, and before it plays.
const THINK_PASS: f32 = 0.4;
const THINK: f32 = 0.62;
/// The pile sliding to the winner of a round.
const SWEEP: f32 = 0.55;
const LAST_LOOK: f32 = 1.4;
/// Imagined deals a Hard bot plays per update (one is up to 21 bot choices).
const HARD_STEP: usize = 2;

// --- Field sizes -----------------------------------------------------------

const LAND: Vec2 = Vec2::new(1000.0, 520.0);
const PORT: Vec2 = Vec2::new(420.0, 860.0);
const SHEET_LEAST: Vec2 = Vec2::new(280.0, 164.0);

// --- Palette ---------------------------------------------------------------

const RAIL: Color = crate::theme::ACCENT;
const FACE_TOP: Color = hex(0x1d2554);
const GOLD: Color = crate::theme::GOLD;
const INK: Color = hex(0x07061a);
const BOT_COLORS: [Color; SEATS] = [SEAT_COLORS[0], SEAT_COLORS[1], SEAT_COLORS[2], SEAT_COLORS[3]];

fn level_name(l: Level) -> &'static str {
    tr(match l {
        Level::Easy => S::TlEasy,
        Level::Normal => S::TlNormal,
        Level::Hard => S::TlHard,
    })
}

fn put(s: S, x: &str) -> String {
    tr(s).replace("{}", x)
}

fn combo_name(c: cards::tien_len::Combo) -> String {
    use cards::tien_len::Kind as K;
    let r = c.top.rank().label();
    match c.kind {
        K::Single => put(S::TlSingle, r),
        K::Pair => put(S::PkPair, r),
        K::Triple => put(S::PkTrips, r),
        K::Quad => put(S::PkQuads, r),
        K::Straight => tr(S::TlRun).replacen("{}", cards::Rank(c.top.rank().0 + 1 - c.len).label(), 1).replacen("{}", r, 1),
        K::Pairs => crate::i18n::filled(S::TlPairsRun, &[c.len.into()]),
    }
}

fn must_beat(pick: cards::tien_len::Combo, trick: cards::tien_len::Combo) -> String {
    let (mut a, mut b) = (combo_name(pick), combo_name(trick));
    if a == b {
        (a, b) = (card_name(pick.top), card_name(trick.top));
    }
    tr(S::TlMustBeat).replacen("{}", &a, 1).replacen("{}", &b, 1)
}

fn card_name(c: Card) -> String {
    put([S::TlSpade, S::TlClub, S::TlDiamond, S::TlHeart][c.suit() as usize], c.rank().label())
}

fn note_text(n: Note) -> &'static str {
    tr(match n {
        Note::PickFirst => S::TlPickFirst,
        Note::NothingBeats => S::TlNothingBeats,
        Note::KeepCards => S::TlKeepCards,
        Note::PlayedForYou => S::TlPlayedForYou,
        Note::Refused(Refusal::NotACombination) => S::TlNotCombo,
        Note::Refused(Refusal::DoesNotBeat) => S::TlNoBeat,
        Note::Refused(Refusal::MustInclude(_)) => S::TlStartLow,
        Note::Refused(Refusal::CannotPassLead) => S::TlCantPass,
        Note::Refused(Refusal::NoFinishOnTwos) => S::TlNoTwoFinish,
        Note::Refused(_) => S::TlWait,
    })
}

fn place_word(place: u8) -> &'static str {
    tr([S::TlPlace1, S::TlPlace2, S::TlPlace3, S::TlPlace4][(place.clamp(1, 4) - 1) as usize])
}

fn place_name(place: u8) -> &'static str {
    tr([S::TlFirst, S::TlSecond, S::TlThird, S::TlFourth][(place.clamp(1, 4) - 1) as usize])
}

fn mix_f(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * clampf(t, 0.0, 1.0)
}

// --- Text --------------------------------------------------------------------

// Text goes through the shared table helpers (`table_ui`): a few raster
// sizes, scaled, so the font atlas stays small.
use table_ui::{put as put_center, put_moving, width};

fn put_pop(s: &str, cx: f32, y: f32, size: f32, color: Color) {
    put_center(s, cx, y + 1.0, size, alpha(INK, color.a * 0.35));
    put_center(s, cx, y, size, color);
}

// --- State -----------------------------------------------------------------

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Phase {
    /// Picking a room.
    Rooms,
    Deal,
    Play,
    Over,
}

/// A note under the pile for the player: why a play was refused, or a nudge.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Note {
    Refused(Refusal),
    PickFirst,
    NothingBeats,
    KeepCards,
    /// Online: the turn timed out and a bot played for this player.
    PlayedForYou,
}

/// Something worth a big word over the table.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Banner {
    Chop(u8),
    Instant(u8),
    /// 1st went out on the 3 of spades: what they collect is doubled.
    Spade(u8),
}

/// The pause before an auto-finish play, with its banner up (seconds).
pub(super) const AUTO_BEAT: f32 = 0.8;
/// How long a card is held before its combinations are offered (seconds).
const LONG_PRESS: f32 = 0.45;
/// How far (screen pixels) a press moves before it is a drag of a card.
const DRAG_SLOP: f32 = 14.0;
const HINT_STAGGER: f32 = 0.025;
const SHAKE: f32 = 0.24;
const SLIDE: f32 = 0.22;
const SLIDE_STAGGER: f32 = 0.012;
/// How long a bomb that can chop a 2 glows (seconds).
const BOMB_GLOW: f32 = 1.8;
/// Time runs this many times faster while fast-forwarding the bots.
const FAST: f32 = 5.0;
type Moment = (u32, u8, CardSet);

/// A play on the pile: its cards with where each flew from, who played it,
/// and how long ago.
#[derive(Clone, Debug)]
struct Played {
    cards: Vec<(Card, Vec2)>,
    seat: u8,
    age: f32,
}

/// Where everything sits.
struct Geo {
    size: Vec2,
    /// Width of a card in the player's hand.
    card_w: f32,
    /// Width of a card on the pile.
    pile_w: f32,
    /// Width of an opponent's card backs.
    back_w: f32,
    pile: Vec2,
    avatar: [Vec2; SEATS],
    fan: [Vec2; SEATS],
    note_y: f32,
    play: Rect,
    pass: Rect,
    hint: Rect,
    sort: Rect,
}

pub struct TienLen {
    portrait: bool,
    table: Table,
    rng: Rng,
    /// The room of this hand (index into `ROOMS`), or the one the picker
    /// points at before the deal.
    room: usize,
    /// Hands dealt since the game was made: varies the deal of each run.
    runs: u64,
    phase: Phase,
    selected: CardSet,
    /// Keyboard cursor: an index into the player's hand.
    cursor: usize,
    /// How long the seat to move has waited, and the bot's decision once
    /// made.
    think: f32,
    pending: Option<Move>,
    /// A Hard bot's search in progress.
    search: Option<HardSearch>,
    pile: Vec<Played>,
    /// The round was won by this seat; the pile slides there.
    sweep: Option<(u8, f32)>,
    score: u32,
    status: Status,
    chops: u32,
    rounds: u32,
    // Presentation only.
    clock: f32,
    phase_age: f32,
    note: Option<(Note, f32)>,
    wobble: f32,
    banner: Option<(Banner, f32)>,
    /// Auto-finish on this turn: the move count it was worked out at, the
    /// play (if the hand is a sure finish) and how long it has waited.
    auto: Option<(usize, Option<CardSet>, f32)>,
    keyboard: bool,
    last_dx: i32,
    last_dy: i32,
    /// When each seat ran out of cards (clock time), for the medal's pop.
    out_at: [f32; SEATS],
    /// How far each card (by `Card.0`) has risen, 0 to 1: picked cards
    /// glide up and back.
    lifted: [f32; 52],
    /// The player's cards that are in some legal play now (the rest are
    /// dimmed), and the state they were worked out for.
    playable: CardSet,
    playable_key: Option<Moment>,
    /// The player's own order of their hand, on this device only.
    order: Vec<Card>,
    /// The next sort mode: 0 rank, 1 suit, 2 combinations.
    sort_mode: u8,
    /// A card under a press: where it started, how long, if it moves, and
    /// the cards picked before it.
    drag: Option<(Card, Vec2, f32, bool, CardSet)>,
    hinting: Option<(Moment, usize, usize, CardSet)>,
    rise: (CardSet, f32),
    slide: Option<(Vec<Card>, f32)>,
    fx: Fx,
    /// At an online table (or in its lobby); `None` for the offline game.
    online: Option<online::Online>,
    /// A card held down: its index in the hand, where the press began, how
    /// long, and whether its combinations were already offered (long press).
    press: Option<(usize, Vec2, f32, bool)>,
    /// Screen pixels per field unit in the last frame drawn (for the drag
    /// slop); 1 until a frame is drawn.
    unit_px: std::cell::Cell<f32>,
    last_room: Option<usize>,
    taps: Press,
    turn_age: (u64, f32),
    /// A 2 on the table and a bomb in hand that chops it: the move count it
    /// was found at, the bomb's cards, how long they have glowed.
    bomb_glow: Option<(usize, CardSet, f32)>,
    /// The player is out and the bots play the hand to its end fast.
    fast: bool,
    /// The session scoreboard at this offline table: units per seat over
    /// the hands played in this room, and how many.
    tally: [i32; SEATS],
    tally_hands: u32,
    tally_room: usize,
    /// The end-of-hand sheet's rows and footnote, worked out once when the
    /// hand ends (offline in `check_end`, online when the results come).
    reveal: Option<(Vec<SheetRow>, Option<String>)>,
    out_with: [CardSet; SEATS],
    lay: table::TableLayout,
    hand_done: Option<HandResult>,
    hand_result: Option<HandResult>,
    hand_dealt: bool,
    hand_points: String,
}

impl Default for TienLen {
    fn default() -> Self {
        Self::new()
    }
}

impl TienLen {
    pub fn new() -> Self {
        let saved = store_get(ROOM_KEY);
        let legacy = if saved > 0 { 0 } else { store_get("tien_len.room") };
        let room = saved_room(saved, legacy);
        let mut g = TienLen {
            portrait: false,
            table: Table::new([CardSet::EMPTY; SEATS], Some(0), Rules::BARE),
            rng: Rng::new(0),
            room,
            runs: 0,
            phase: Phase::Rooms,
            selected: CardSet::EMPTY,
            cursor: 0,
            think: 0.0,
            pending: None,
            search: None,
            pile: Vec::new(),
            sweep: None,
            score: 0,
            status: Status::Running,
            chops: 0,
            rounds: 0,
            clock: 0.0,
            phase_age: 0.0,
            note: None,
            wobble: 0.0,
            banner: None,
            auto: None,
            keyboard: false,
            last_dx: 0,
            last_dy: 0,
            out_at: [0.0; SEATS],
            lifted: [0.0; 52],
            playable: CardSet::EMPTY,
            playable_key: None,
            order: Vec::new(),
            sort_mode: 1,
            drag: None,
            hinting: None,
            rise: (CardSet::EMPTY, 0.0),
            slide: None,
            fx: Fx::default(),
            online: None,
            press: None,
            unit_px: std::cell::Cell::new(1.0),
            last_room: (saved > 0).then_some(room),
            taps: Press::default(),
            turn_age: (0, 0.0),
            bomb_glow: None,
            fast: false,
            tally: [0; SEATS],
            tally_hands: 0,
            tally_room: 0,
            reveal: None,
            out_with: [CardSet::EMPTY; SEATS],
            lay: table::layout(table::Kind::TienLen { players: SEATS, online: false }, PORT, Default::default()),
            hand_done: None,
            hand_result: None,
            hand_dealt: false,
            hand_points: String::new(),
        };
        g.start(0);
        g
    }

    /// The seed of the next hand. In a test run (`?seed=`) it is that seed
    /// plus the number of hands dealt before, so the browser check sees the
    /// same deal every time; otherwise it comes from the random source.
    fn next_seed(&mut self) -> u64 {
        let seed = match crate::harness::param("seed").filter(|_| crate::harness::testing()) {
            Some(s) => s as u64 + self.runs,
            None => (macroquad::rand::rand() as u64) << 32 | macroquad::rand::rand() as u64,
        };
        self.runs += 1;
        seed
    }

    /// Deals the hand of `seed` and starts it from the top.
    fn start(&mut self, seed: u64) {
        self.table = Table::deal(seed, Rules::PRACTICE);
        self.rng = Rng::new(seed ^ 0x7135_1E2A);
        self.phase = Phase::Rooms;
        self.selected = CardSet::EMPTY;
        self.cursor = 0;
        self.think = 0.0;
        self.pending = None;
        self.search = None;
        self.pile.clear();
        self.sweep = None;
        self.score = 0;
        self.status = Status::Running;
        self.chops = 0;
        self.rounds = 0;
        self.phase_age = 0.0;
        self.note = None;
        self.wobble = 0.0;
        self.banner = None;
        self.auto = None;
        self.keyboard = false;
        self.out_at = [0.0; SEATS];
        self.lifted = [0.0; 52];
        self.playable_key = None;
        self.order.clear();
        self.sort_mode = 1;
        self.drag = None;
        self.slide = None;
        self.fx.clear();
        self.press = None;
        self.bomb_glow = None;
        self.fast = false;
        self.reveal = None;
        self.out_with = [CardSet::EMPTY; SEATS];
        self.hand_done = None;
    }

    fn geo(&self) -> Geo {
        let l = &self.lay;
        let a = l.actions;
        let [pass, hint, sort, play] = if l.mode.upright() {
            let u = (a.w - 24.0) / 4.3;
            let at = |i: f32| Rect::new(a.x + i * (u + 8.0), a.y, if i < 3.0 { u } else { a.w - 3.0 * (u + 8.0) }, a.h);
            [at(0.0), at(1.0), at(2.0), at(3.0)]
        } else {
            let half = (a.w - 8.0) / 2.0;
            [Rect::new(a.x, a.y, a.w, 44.0), Rect::new(a.x, a.y + 52.0, half, 44.0), Rect::new(a.x + half + 8.0, a.y + 52.0, half, 44.0), Rect::new(a.x, a.y + 104.0, a.w, a.h - 104.0)]
        };
        let mut avatar = [l.hand.center(); SEATS];
        let mut fan = avatar;
        for s in 1..SEATS {
            if let Some(pod) = self.pod(s as u8) {
                avatar[s] = pod.at;
                fan[s] = pod.badge;
            }
        }
        Geo {
            size: l.size,
            card_w: l.cw,
            pile_w: l.pile_cw,
            back_w: l.seats.first().map_or(24.0, |p| p.r),
            pile: l.pile_at,
            avatar,
            fan,
            note_y: l.prompt.center().y + 5.0,
            play,
            pass,
            hint,
            sort,
        }
    }

    fn pod(&self, local: u8) -> Option<table::Pod> {
        let s = local as usize;
        let seated = &self.table.seated;
        if s == 0 || !seated[s] {
            return None;
        }
        self.lay.seats.get(seated[1..s].iter().filter(|&&x| x).count()).copied()
    }

    fn fluid(&self) -> bool {
        self.online.as_ref().map_or(self.phase != Phase::Rooms, |o| o.on_table())
    }

    fn field_rect(&self) -> Rect {
        let l = &self.lay;
        if self.fluid() { l.field() } else { Rect::new(0.0, 0.0, l.size.x, l.size.y) }
    }

    fn lay_out(&mut self, size: Vec2, insets: crate::ui::Insets) {
        let players = 1 + self.table.seated[1..].iter().filter(|&&x| x).count();
        self.lay = table::layout(table::Kind::TienLen { players, online: self.online.is_some() }, size, insets);
        self.portrait = size.y > size.x;
    }

    fn level(&self, seat: u8) -> Level {
        ROOMS[self.room].levels[seat as usize]
    }

    /// The room's points multiplier.
    fn mult(&self) -> u32 {
        ROOMS[self.room].mult
    }

    /// Sits down in a room and deals.
    fn enter(&mut self, room: usize) {
        // Another room is another table: its scoreboard starts afresh.
        self.room = room.min(ROOMS.len() - 1);
        if self.room != self.tally_room || self.tally_hands == 0 {
            self.tally = [0; SEATS];
            self.tally_hands = 0;
            self.tally_room = self.room;
        }
        store_set(ROOM_KEY, self.room as i32 + 1);
        self.last_room = Some(self.room);
        self.phase = Phase::Deal;
        self.phase_age = 0.0;
        sound::play(Sfx::Select);
        if let Some(rig) = crate::harness::param("tlrig").filter(|_| crate::harness::testing()) {
            self.rig(rig);
        }
    }

    /// Test hook (`?seed=…&tlrig=n`, the browser check only): a set deal
    /// for the pictures of the play conveniences. 1: BIT has led 3-4-5 and
    /// the player holds 4-5-6-7 (tap to complete); 2: BIT has led a 2 and the
    /// player holds four 9s (the bomb hint); 3: the player leads a pair of
    /// aces, its whole hand (auto-finish): the others are cóng (the end-of-hand reveal).
    fn rig(&mut self, rig: u32) {
        let set = |s: &str| CardSet::parse(s).unwrap_or(CardSet::EMPTY);
        let (hands, starter, lead) = match rig {
            1 => (["4h 5d 6c 7c 9s Jd Qd Kh 2c 10s 8d 3d 3c", "3h 5s 6h 7s 8c 9d 10h Js Qc Kd 4c 6d 4d", "Ah 5c 6s 7d 8h 9h 10d Jc Qh Ks 2d Ac As", "3s 4s 5h 8s 9c 10c Jh Qs Kc Ad 2s 2h 7h"], 3, "3s 4s 5h"),
            2 => (["9s 9h 9d 9c 4s 6d 8h Jd Qc Kh 3d 5c 7s", "3h 5s 6h 7c 8c 10d 10h Js Qd Kd 4c 6c Ah", "4d 5h 6s 7d 8d 2c 10s Jc Qh Ks 2d Ac As", "2h 3s 4h 5d 7h 8s 10c Jh Qs Kc Ad 2s 3c"], 3, "2h"),
            _ => (["Ad Ah", "3s 4c 5d 6h 7s 8c 9d 10h Js Qc Kd 3h 5s", "3c 4d 5h 6s 7c 8d 9h 10s Jc Qd Kh 4h 6c", "3d 4s 5c 6d 7h 8s 9c 10d Jh Qs Ks 7d 9s"], 0, ""),
        };
        self.table = Table::new(hands.map(set), Some(starter), Rules::PRACTICE);
        if !lead.is_empty() {
            let _ = self.table.apply(starter, Move::Play(set(lead)));
            self.pile.push(Played { cards: set(lead).iter().map(|c| (c, self.geo().fan[starter as usize])).collect(), seat: starter, age: FLY });
        }
    }

    fn rooms_input(&mut self, input: &Input) {
        if input.dx != 0 && input.dx != self.last_dx {
            self.room = (self.room as i32 + input.dx).clamp(0, ROOMS.len() as i32 - 1) as usize;
            sound::play(Sfx::Move);
        }
        self.last_dx = input.dx;
        self.last_dy = input.dy;
        if input.action_pressed {
            self.enter(self.room);
            return;
        }
        let p = self.picker();
        let tapped = p.tiles().iter().chain([&p.create, &p.code]).position(|&r| self.taps.tapped(r));
        match tapped {
            Some(i) if i < ROOMS.len() => self.enter(i),
            Some(b) if online::available() => self.enter_online(b > ROOMS.len()),
            Some(_) => sound::play(Sfx::Back),
            None => {}
        }
    }

    fn hand(&self) -> CardSet {
        self.table.hands[0]
    }

    /// The player's hand in their own order: cards they arranged first, then
    /// new ones in rank order. The server never sees this order.
    fn hand_cards(&self) -> Vec<Card> {
        let hand = self.hand();
        let mut out: Vec<Card> = self.order.iter().copied().filter(|&c| hand.contains(c)).collect();
        let rest: Vec<Card> = hand.iter().filter(|c| !out.contains(c)).collect();
        out.extend(rest);
        out
    }

    /// Sorts the hand (the `Sort` button), cycling rank, suit, combinations;
    /// a sort during the slide ends it and slides on from where it was going.
    fn sort_hand(&mut self) {
        let old = self.hand_cards();
        self.order = sorted(self.hand(), self.sort_mode);
        self.sort_mode = (self.sort_mode + 1) % 3;
        self.slide = (!calm() && self.order != old).then_some((old, 0.0));
        sound::play(Sfx::Move);
    }

    /// Presses on cards: a tap picks (at once, as before); holding or moving
    /// the press drags the card along the hand, and then leaves it unpicked,
    /// or with Drag: Select picks the cards from it to the one under the
    /// finger (drops them, when it started on a picked card).
    fn hand_drag(&mut self, dt: f32, input: &Input) {
        if self.phase != Phase::Play || self.hand().is_empty() {
            self.drag = None;
            return;
        }
        let sort = self.geo().sort;
        if self.taps.tapped(sort) {
            self.sort_hand();
            return;
        }
        if self.taps.held(sort) {
            return;
        }
        if input.pointer_pressed {
            self.drag = self.card_at(input.pointer).map(|i| (self.hand_cards()[i], input.pointer, 0.0, false, self.selected));
            return;
        }
        let Some((card, start, held, moving, base)) = self.drag else { return };
        if !input.pointer_down {
            self.drag = None;
            return;
        }
        // Once a long press has offered its combinations, this press is done:
        // moving the finger afterwards changes nothing.
        if !moving && self.press.is_some_and(|p| p.3) {
            self.drag = None;
            return;
        }
        // A drag starts only past a finger's wobble (DRAG_SLOP screen pixels,
        // in field units) and mostly sideways, along the hand; until then a
        // tap is a tap and a long press can still fire.
        let held = held + dt;
        let d = input.pointer - start;
        let slop = DRAG_SLOP / self.unit_px.get().max(0.1);
        let moving = moving || (d.length() > slop && d.x.abs() >= d.y.abs());
        if moving {
            // A drag is not a long press.
            self.press = None;
        }
        let select = deck::settings().drag_select;
        if moving && !select && !self.drag.is_some_and(|d| d.3) && self.selected.contains(card) {
            self.pick(self.selected.without(card));
        }
        if moving {
            let mut cards = self.hand_cards();
            let slots = self.slots(cards.len());
            let p = input.pointer;
            let near = (0..slots.len()).min_by(|&a, &b| slots[a].distance(p).total_cmp(&slots[b].distance(p))).unwrap_or(0);
            let own = cards.iter().position(|&c| c == card).filter(|&f| {
                let top = slots[f].y - self.lay.cw * CARD_RATIO / 2.0;
                p.y < top && p.y >= top - self.lay.lift()
            });
            let anchor = own.unwrap_or(near);
            let row = |i: usize| (slots[i].y - slots[anchor].y).abs() < self.lay.cw / 4.0;
            let under = if own.is_some() { None } else { self.hit(p, false) };
            let to = under.unwrap_or_else(|| (0..slots.len()).rev().find(|&i| row(i) && slots[i].x - self.lay.cw / 2.0 <= p.x).unwrap_or(anchor));
            if let Some(from) = cards.iter().position(|&c| c == card) {
                if select {
                    let span = CardSet::of(&cards[from.min(to)..=from.max(to)]);
                    let base = base.intersect(self.hand());
                    self.pick(if base.contains(card) { base.minus(span) } else { base.union(span) });
                } else if from != to {
                    let c = cards.remove(from);
                    cards.insert(to, c);
                    self.cursor = to;
                }
            }
            self.order = cards;
        }
        self.drag = Some((card, start, held, moving, base));
    }

    /// Centres of the player's cards, lowest first.
    fn slots(&self, n: usize) -> Vec<Vec2> {
        self.lay.cards(n).into_iter().map(|c| c.0).collect()
    }

    /// Centres of `n` cards on the pile.
    fn pile_slots(&self, n: usize) -> Vec<Vec2> {
        let (g, l) = (self.geo(), &self.lay);
        let room = l.pile.w - g.pile_w - 12.0 - if l.tag_beside { table::SIDE_TAG } else { 0.0 };
        let step = if n > 1 { (room / (n - 1) as f32).min(g.pile_w * 0.55) } else { 0.0 };
        let span = step * n.saturating_sub(1) as f32;
        (0..n).map(|i| g.pile + vec2(-span / 2.0 + i as f32 * step, 0.0)).collect()
    }

    /// The card under a point in the field, by index into the hand; none
    /// while the cards slide after a sort.
    fn card_at(&self, p: Vec2) -> Option<usize> {
        self.hit(p, true)
    }

    fn hit(&self, p: Vec2, raised: bool) -> Option<usize> {
        let hand = self.hand_cards();
        self.lay.card_at(hand.len(), |i| if raised { self.lift(hand[i]) } else { 0.0 }, p).filter(|_| self.slide.is_none())
    }

    fn lift(&self, c: Card) -> f32 {
        if self.selected.contains(c) {
            self.lay.lift()
        } else {
            0.0
        }
    }

    /// Presentation: picked cards glide up (at once under reduced motion),
    /// and the cards that can be played now are worked out once a turn.
    fn animate_hand(&mut self, dt: f32) {
        let step = if calm() { 1.0 } else { dt / 0.1 };
        self.rise.1 += dt;
        let (rising, age) = self.rise;
        let queue: Vec<Card> = if calm() || age > 0.4 { Vec::new() } else { self.hand_cards().into_iter().filter(|&c| rising.contains(c)).collect() };
        if let Some((_, a)) = &mut self.slide {
            *a += dt;
            if *a > SLIDE + 13.0 * SLIDE_STAGGER {
                self.slide = None;
            }
        }
        for (i, v) in self.lifted.iter_mut().enumerate() {
            let late = queue.iter().position(|&c| c.0 as usize == i).is_some_and(|k| age < k as f32 * HINT_STAGGER);
            let want = if self.selected.contains(Card(i as u8)) && !late { 1.0 } else { 0.0 };
            *v = if want > *v { (*v + step).min(want) } else { (*v - step).max(want) };
        }
        self.update_playable();
    }

    fn moment(&self) -> Moment {
        (self.table.plays, self.table.turn, self.hand())
    }

    fn update_playable(&mut self) {
        let key = self.moment();
        if self.playable_key != Some(key) {
            self.playable_key = Some(key);
            self.playable = if self.table.turn == 0 && self.table.trick.is_some() && !self.table.is_over() {
                self.table.legal_moves(0).iter().fold(CardSet::EMPTY, |all, m| match m {
                    Move::Play(p) => all.union(*p),
                    Move::Pass => all,
                })
            } else {
                self.hand()
            };
        }
    }

    /// True while cards are still flying or the pile is being swept.
    fn busy(&self) -> bool {
        self.sweep.is_some() || self.pile.last().is_some_and(|p| p.age < FLY)
    }

    fn your_turn(&self) -> bool {
        self.phase == Phase::Play && self.table.turn == 0 && !self.table.is_over() && !self.busy() && !self.online_waiting()
    }

    fn can_act(&self) -> bool {
        self.your_turn() && self.ready_for(0.0)
    }

    fn ready_for(&self, held: f32) -> bool {
        self.turn_age.0 == self.turn_mark() && self.turn_age.1 - held >= TAP_GUARD
    }

    fn turn_mark(&self) -> u64 {
        self.turn_context() << 1 | (self.phase == Phase::Play && self.table.turn == 0 && !self.busy()) as u64
    }

    // --- Moves -------------------------------------------------------------

    /// Makes a move for `seat`; refused moves by the player leave a note.
    fn act(&mut self, seat: u8, mv: Move) {
        let froms: Vec<(Card, Vec2)> = match mv {
            Move::Play(cards) if seat == 0 => {
                let hand = self.hand_cards();
                let slots = self.slots(hand.len());
                cards
                    .iter()
                    .map(|c| (c, hand.iter().position(|&h| h == c).map_or(Vec2::ZERO, |i| slots[i] - vec2(0.0, self.lift(c)))))
                    .collect()
            }
            Move::Play(cards) => cards.iter().map(|c| (c, self.geo().fan[seat as usize])).collect(),
            Move::Pass => Vec::new(),
        };
        let out = match self.table.apply(seat, mv) {
            Ok(out) => out,
            Err(r) => {
                if seat == 0 {
                    self.refuse(Note::Refused(r));
                }
                return;
            }
        };
        self.think = 0.0;
        self.pending = None;
        self.search = None;
        if seat == 0 {
            self.selected = CardSet::EMPTY;
            self.note = None;
        }
        match mv {
            Move::Play(cards) => {
                self.pile.push(Played { cards: froms, seat, age: 0.0 });
                if seat == 0 {
                    self.cursor = self.cursor.min(self.hand().len().saturating_sub(1));
                }
                sound::slap(cards.len(), if seat == 0 { 1.0 } else { 0.7 });
                if seat == 0 {
                    crate::device::vibrate(if out.finished == Some(1) { [40, 0, 0] } else { [12, 0, 0] });
                }
            }
            Move::Pass => sound::play_card(Sfx::Knock, if seat == 0 { 1.0 } else { 0.7 }),
        }
        let pile = self.geo().pile;
        if out.chop {
            crate::device::vibrate([20, 40, 30]);
            let col = BOT_COLORS[seat as usize];
            self.banner = Some((Banner::Chop(seat), 0.0));
            self.fx.shake(7.0);
            self.fx.flash(col, 0.35);
            self.fx.explosion(pile, col, 30.0);
            if seat == 0 {
                self.chops += 1;
                self.score += CHOP_POINTS * self.mult();
            }
        }
        if out.finished.is_some() {
            self.out_at[seat as usize] = self.clock;
        }
        if let Some(w) = out.round_won_by {
            // The pile stays up while the last play lands, then slides.
            self.sweep = Some((w, -FLY));
            if w == 0 {
                self.rounds += 1;
                self.score += ROUND_POINTS * self.mult();
            }
        }
        self.check_end();
        if self.table.auto_pass(0) {
            self.pending = Some(Move::Pass);
        }
    }

    /// The player is out (or sent to the bottom) while the bots play on.
    fn player_out(&self) -> bool {
        self.phase == Phase::Play && self.table.is_out(0) && !self.table.is_over()
    }

    /// Once the hand is over: the score, the session scoreboard, and the
    /// reveal (every hand face up, the settlement).
    fn check_end(&mut self) {
        if self.phase == Phase::Over || !self.table.is_over() {
            return;
        }
        let place = self.table.place(0).unwrap_or(4);
        self.score += PLACE_POINTS[(place - 1) as usize] * self.mult();
        self.hand_done = Some(HandResult { score: self.score, won: place == 1 });
        if let Some(b) = self.table.breakdown() {
            for s in 0..SEATS {
                self.tally[s] += b.total(s);
            }
            self.tally_hands += 1;
            // The sheet, worked out once.
            let foot = if b.doubled {
                tr(S::TlSpadeDouble).to_string()
            } else {
                format!("{} · {}", rules_line(self.table.rules), tr(S::TlUnits))
            };
            self.reveal = Some((self.sheet_rows(&self.table.finish, &b, 1, Some(self.tally)), Some(foot)));
        }
        self.out_with = self.table.out_with();
        self.phase = Phase::Over;
        self.phase_age = 0.0;
        self.fast = false;
        self.selected = CardSet::EMPTY;
        if place == 1 {
            self.fx.flash(GOLD, 0.5);
            if !calm() {
                self.fx.stars(self.lay.hand.center(), GOLD, 26, 220.0);
            }
        }
        if self.table.spade_out && self.table.rules.spade_three && self.table.instant.is_none() {
            self.banner = Some((Banner::Spade(self.table.finish[0]), 0.0));
        }
    }

    fn next_hand(&mut self) {
        let seed = self.next_seed();
        self.start(seed);
        self.enter(self.room);
        self.hand_dealt = true;
    }

    fn leave_table(&mut self) {
        if self.status == Status::Running {
            self.status = if self.tally[0] > 0 { Status::Won } else { Status::Lost };
            sound::play(Sfx::Select);
        }
    }

    /// Auto-finish offline: on the player's turn, when the local engine (it
    /// holds the bots' hands) finds a finish that cannot fail, the banner
    /// goes up and the play is made after `AUTO_BEAT`. True while it is
    /// under way. Any input during the beat cancels it for this turn (the
    /// player plays themselves). Off in the settings sheet.
    fn auto_finish(&mut self, dt: f32, input: &Input) -> bool {
        if !crate::lobby::auto_finish_on() || !self.your_turn() {
            return false;
        }
        let key = self.table.history.len();
        let (play, age) = match self.auto {
            Some((k, play, age)) if k == key => (play, age + dt),
            _ => {
                let play = self.table.auto_finish(0);
                if play.is_some() {
                    sound::play(Sfx::Bonus);
                }
                (play, 0.0)
            }
        };
        let touched = input.pointer_pressed || input.action_pressed || input.dx != self.last_dx || input.dy != self.last_dy;
        if play.is_some() && touched {
            self.auto = Some((key, None, 0.0));
            return false;
        }
        self.auto = Some((key, play, age));
        let Some(cards) = play else { return false };
        if age >= AUTO_BEAT {
            self.act(0, Move::Play(cards));
        }
        true
    }

    fn play_selection(&mut self) {
        if !self.your_turn() {
            self.note = Some((Note::Refused(Refusal::NotYourTurn), 0.0));
            return;
        }
        if self.selected.is_empty() {
            self.refuse(Note::PickFirst);
            return;
        }
        if self.online.is_some() {
            return self.online_move(Move::Play(self.selected));
        }
        self.act(0, Move::Play(self.selected));
    }

    fn pass(&mut self) {
        if !self.your_turn() {
            self.note = Some((Note::Refused(Refusal::NotYourTurn), 0.0));
            return;
        }
        if self.online.is_some() {
            return self.online_move(Move::Pass);
        }
        self.act(0, Move::Pass);
    }

    /// What the hint button suggests: the move a Normal bot would make. It
    /// has its own generator, so asking for a hint never changes the bots.
    fn suggestion(&self) -> Move {
        bot::choose(&self.table, 0, Level::Normal, &mut Rng::new(self.table.plays as u64))
    }

    /// The hint button's moves in turn: the suggestion, then every other
    /// play a bot would consider (`bot::sensible_moves`), plain ones before
    /// bombs, the lower top card first, and at the same top card the longer
    /// play.
    fn hints(&self) -> Vec<Move> {
        let first = self.suggestion();
        let mut rest: Vec<CardSet> = bot::sensible_moves(&self.table, 0).into_iter().filter_map(|m| match m {
            Move::Play(p) if m != first => Some(p),
            _ => None,
        }).collect();
        let key = |p: &CardSet| classify(*p).map(|c| (c.is_bomb(), c.top, std::cmp::Reverse(p.len())));
        cards::stable_sort(&mut rest, |a, b| key(a) < key(b));
        std::iter::once(first).chain(rest.into_iter().map(Move::Play)).collect()
    }

    /// Picks the cards of the next hinted move (or nothing, for a pass); a
    /// change at the table or a pick of the player's own starts again.
    fn hint(&mut self) {
        if !self.your_turn() {
            return;
        }
        let list = self.hints();
        let at = self.moment();
        let k = match self.hinting {
            Some((was, k, _, shown)) if was == at && shown == self.selected => (k + 1) % list.len(),
            _ => 0,
        };
        match list[k] {
            Move::Play(p) => {
                self.rise = (p.minus(self.selected), 0.0);
                self.selected = p;
                self.note = None;
            }
            Move::Pass => {
                self.selected = CardSet::EMPTY;
                // The hint may pass to keep a pair or a 2 although a play
                // would beat the table: say which.
                let can_play = self.table.legal_moves(0).iter().any(|m| matches!(m, Move::Play(_)));
                self.note = Some((if can_play { Note::KeepCards } else { Note::NothingBeats }, 0.0));
            }
        }
        self.hinting = Some((at, k, list.len(), self.selected));
        sound::pick(self.selected.len().checked_sub(1).map(|k| k.min(2)));
    }

    fn refuse(&mut self, note: Note) {
        self.note = Some((note, 0.0));
        self.wobble = SHAKE;
        sound::play_card(Sfx::Invalid, 1.0);
        crate::device::vibrate([12, 40, 12]);
    }

    fn seated(&self) -> bool {
        self.online.as_ref().is_none_or(|o| o.view.as_ref().is_some_and(|v| v.table.you.is_some()))
    }

    fn pick(&mut self, cards: CardSet) {
        if cards != self.selected {
            sound::pick((cards.len() >= self.selected.len()).then(|| cards.len() - 1));
        }
        self.selected = cards;
        self.hinting = None;
    }

    fn hint_label(&self) -> Option<String> {
        let (at, k, n, shown) = self.hinting?;
        (n > 1 && shown == self.selected && at == self.moment()).then(|| put(S::TlHintOf, &format!("{}/{n}", k + 1)))
    }

    /// A tap on the card at `i` of the hand. On the player's turn to beat a
    /// play, it picks the smallest play holding that card that beats it
    /// (`Table::completions`); tapped again (or another card of that play),
    /// the next such play; after the last, nothing. A bomb that chops a 2
    /// comes whole. Otherwise (leading, or no play holds the card) it picks
    /// or drops the one card.
    fn tap_card(&mut self, i: usize) {
        let Some(&c) = self.hand_cards().get(i) else { return };
        if self.your_turn() && self.table.trick.is_some() {
            let list = self.table.completions(0, c);
            if !list.is_empty() {
                let next = list.iter().position(|&p| p == self.selected).map_or(0, |k| k + 1);
                self.pick(list.get(next).copied().unwrap_or(CardSet::EMPTY));
                return;
            }
        }
        self.toggle(i);
    }

    /// A long press on the card at `i` while leading: the next play of two
    /// or more cards holding it (after the last, the card alone).
    fn long_press(&mut self, i: usize) {
        let Some(&c) = self.hand_cards().get(i) else { return };
        if !self.your_turn() || self.table.trick.is_some() {
            return;
        }
        let list: Vec<CardSet> = self.table.completions(0, c).into_iter().filter(|p| p.len() > 1).collect();
        if list.is_empty() {
            return;
        }
        let before_tap = if self.selected.contains(c) { self.selected.without(c) } else { self.selected.with(c) };
        let next = list.iter().position(|&p| p == before_tap).map_or(0, |k| k + 1);
        self.pick(list.get(next).copied().unwrap_or(CardSet::EMPTY.with(c)));
    }

    /// Long presses: a card held still for `LONG_PRESS` offers its
    /// combinations, once per press.
    fn track_press(&mut self, dt: f32, input: &Input) {
        if input.pointer_pressed {
            self.press = self.card_at(input.pointer).map(|i| (i, input.pointer, 0.0, false));
            return;
        }
        let Some((i, start, age, fired)) = self.press else { return };
        let moved = input.pointer.distance(start).min(input.pointer.distance(start - vec2(0.0, self.lay.lift())));
        if !input.pointer_down || moved > DRAG_SLOP / self.unit_px.get().max(0.1) {
            self.press = None;
            return;
        }
        let age = age + dt;
        self.press = Some((i, start, age, fired || age >= LONG_PRESS));
        if !fired && age >= LONG_PRESS {
            self.long_press(i);
        }
    }

    /// When a 2 (or a pair of 2s) is on the table on the player's turn and
    /// a bomb in hand chops it: the bomb's cards glow for a moment.
    /// Worked out once per move (`bomb_glow` keeps the answer, an empty set
    /// for none); online the move count is the table's ply.
    fn watch_bombs(&mut self, dt: f32) {
        let key = self.online.as_ref().and_then(|o| o.view.as_ref()).and_then(|v| v.hand.as_ref()).map_or(self.table.history.len(), |h| h.ply as usize);
        if let Some((k, _, age)) = &mut self.bomb_glow {
            if *k == key {
                *age += dt;
                return;
            }
        }
        self.bomb_glow = None;
        if !self.your_turn() {
            return;
        }
        let bombs = match self.table.trick.filter(|t| t.combo.is_twos()) {
            Some(t) => plays(self.hand())
                .into_iter()
                .filter(|&p| classify(p).is_some_and(|c| c.is_bomb() && cards::tien_len::beats(c, t.combo)))
                .fold(CardSet::EMPTY, CardSet::union),
            None => CardSet::EMPTY,
        };
        self.bomb_glow = Some((key, bombs, 0.0));
    }

    /// The bomb hint is showing: a bomb that chops the 2 on the table.
    fn bomb_hinting(&self) -> bool {
        self.bomb_glow.is_some_and(|b| !b.1.is_empty() && b.2 < BOMB_GLOW * 1.5)
    }

    fn toggle(&mut self, i: usize) {
        if let Some(&c) = self.hand_cards().get(i) {
            self.pick(if self.selected.contains(c) { self.selected.without(c) } else { self.selected.with(c) });
        }
    }

    fn player_input(&mut self, input: &Input) {
        let n = self.hand().len();
        // Keyboard: arrows move a cursor, up picks, down passes, space plays.
        if input.dx != 0 && input.dx != self.last_dx && n > 0 {
            self.keyboard = true;
            self.cursor = (self.cursor as i32 + input.dx).clamp(0, n as i32 - 1) as usize;
        }
        if input.dy == -1 && self.last_dy != -1 && n > 0 {
            self.keyboard = true;
            self.toggle(self.cursor.min(n - 1));
        }
        let down = input.dy == 1 && self.last_dy != 1;
        self.last_dx = input.dx;
        self.last_dy = input.dy;
        if down {
            self.pass();
        }
        if input.action_pressed {
            self.play_selection();
        }
        let (g, ready) = (self.geo(), self.ready_for(self.taps.held_for()));
        if ready && self.taps.tapped(g.play) {
            self.play_selection();
        } else if ready && self.taps.tapped(g.pass) {
            self.pass();
        } else if ready && self.taps.tapped(g.hint) {
            self.hint();
        }
        if input.pointer_pressed && ![g.play, g.pass, g.hint].iter().any(|r| r.contains(input.pointer)) {
            let p = input.pointer;
            if let Some(i) = self.card_at(p) {
                self.keyboard = false;
                self.cursor = i;
                self.tap_card(i);
            }
        }
    }

    /// A bot's turn: think for a moment, then pass or play.
    fn bot_turn(&mut self, dt: f32) {
        if self.busy() {
            return;
        }
        self.think += dt;
        let seat = self.table.turn;
        if self.pending.is_none() {
            if self.level(seat) == Level::Hard {
                // Hard looks ahead: a few imagined deals a frame from the
                // start of its turn, so no frame stalls on a slow phone.
                if self.search.is_none() {
                    self.search = Some(HardSearch::new(&self.table, seat, &mut self.rng));
                }
                if let Some(m) = self.search.as_mut().and_then(|s| s.step(HARD_STEP)) {
                    self.pending = Some(m);
                    self.search = None;
                }
            } else if self.think >= THINK_PASS {
                self.pending = Some(bot::choose(&self.table, seat, self.level(seat), &mut self.rng));
            }
        }
        if self.think < THINK_PASS {
            return;
        }
        if let Some(m) = self.pending {
            if m == Move::Pass || self.think >= THINK {
                self.act(seat, m);
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Drawing: cards, robots, the table
// ---------------------------------------------------------------------------

const FELT_PORT: Rect = Rect::new(8.0, 8.0, PORT.x - 16.0, 548.0);
const FELT_LAND: Rect = Rect::new(70.0, 8.0, 860.0, 428.0);

fn draw_felt(portrait: bool) {
    table::felt(if portrait { FELT_PORT } else { FELT_LAND }, portrait, deck::pal());
}

/// A finishing medal: gold, silver, bronze, or a plain disc for 4th.
fn draw_medal(c: Vec2, r: f32, place: u8, t: f32) {
    if r <= 0.5 {
        return;
    }
    let col = match place {
        1 => GOLD,
        2 => hex(0xc9d6ff),
        3 => hex(0xff9a5a),
        _ => pal::DIM,
    };
    art::disc(c + vec2(0.0, 2.0), r + 2.0, alpha(INK, 0.7));
    art::disc(c, r + 1.5, shade(col, 0.6));
    art::disc(c, r, col);
    art::disc(c - vec2(r * 0.3, r * 0.3), r * 0.35, alpha(pal::WHITE, 0.3));
    // Rasterised at a fixed size and scaled, as the medal pops in.
    let s = place_name(place);
    let size = medal_text(r, width(s, 16.0));
    put_moving(s, c.x, c.y + size * 0.36, size, 16.0, INK);
    if place == 1 {
        art::sparkle(c + vec2(r * 0.8, -r * 0.8), r * 0.4, t * 2.0, pal::WHITE);
    }
}

fn medal_text(r: f32, w: f32) -> f32 {
    (r * 0.8 * (25.6 / w).min(1.0)).max(12.0)
}

fn shake_x(left: f32) -> f32 {
    let t = SHAKE - left;
    if left <= 0.0 || calm() {
        return 0.0;
    }
    (7.0 - 25.0 * t) * (t * std::f32::consts::TAU / 0.16).sin()
}

fn prompt_lines(r: Rect, s: &str, size: f32, measure: impl Fn(&str, f32) -> f32) -> Option<(f32, Vec<&str>)> {
    let (room, least) = (r.w - 16.0, kit::FLOOR);
    if measure(s, least) <= room {
        return Some((size, vec![s]));
    }
    let parts: Vec<&str> = s.split(" · ").collect();
    [(size, false), (least, false), (size, true), (least, true)].into_iter().find_map(|(size, wrapping)| {
        let mut lines = Vec::new();
        for &p in &parts {
            if wrapping {
                let starts = crate::ui::wrap(p, room, |t| measure(t, size));
                lines.extend(starts.iter().enumerate().map(|(k, &a)| p[a..starts.get(k + 1).copied().unwrap_or(p.len())].trim()));
            } else {
                lines.push(p);
            }
        }
        (lines.len() as f32 * size * 1.3 <= r.h && lines.iter().all(|t| measure(t, size) <= room)).then_some((size, lines))
    })
}

fn card_rect(c: Vec2, w: f32) -> Rect {
    let h = w * CARD_RATIO;
    Rect::new(c.x - w / 2.0, c.y - h / 2.0, w, h)
}

/// A hand in a sort mode: 0 rank, 1 suit then rank, 2 combinations
/// (pairs and larger sets, then straights, then the rest).
fn sorted(hand: CardSet, mode: u8) -> Vec<Card> {
    let mut cards: Vec<Card> = hand.iter().collect();
    match mode {
        1 => cards = (0..4).flat_map(|s| hand.iter().filter(move |c| c.suit().index() == s)).collect(),
        2 => {
            let mut out: Vec<Card> = Vec::new();
            for r in 0..13 {
                let same: Vec<Card> = cards.iter().copied().filter(|c| c.rank().0 == r).collect();
                if same.len() >= 2 {
                    out.extend(same);
                }
            }
            let mut run: Vec<Card> = Vec::new();
            for r in 0..12 {
                match cards.iter().copied().find(|c| c.rank().0 == r && !out.contains(c)) {
                    Some(c) => run.push(c),
                    None => {
                        if run.len() >= 3 {
                            out.append(&mut run);
                        }
                        run.clear();
                    }
                }
            }
            if run.len() >= 3 {
                out.extend(run);
            }
            let rest: Vec<Card> = cards.iter().copied().filter(|c| !out.contains(c)).collect();
            out.extend(rest);
            cards = out;
        }
        _ => {}
    }
    cards
}

/// The order (0 to 12) in which the player's card `c` arrives in the deal:
/// a fixed shuffle per run, so the cards drop in all over the hand.
fn deal_order(c: Card, run: u64) -> usize {
    let key = |x: u8| hash(x as u32 * 7 + run as u32 * 131);
    let mine = key(c.0);
    (0..52u8).filter(|&x| x != c.0 && key(x) < mine).count() / 4
}

impl TienLen {
    fn draw_seat(&self, seat: u8, t: f32) {
        let Some(pod) = self.pod(seat) else { return };
        let s = seat as usize;
        let turn = self.phase == Phase::Play && self.table.turn == seat && !self.table.is_over();
        let tag = pod.tag.then_some((level_name(self.level(seat)), deck::pal().text_mid));
        table_ui::seat(&table_ui::Seat { pos: pod.at, r: pod.r / 1.15, accent: BOT_COLORS[s], face: table_ui::Face::Bot(seat), name: NAMES[s], tag, turn, field_w: self.lay.size.x, plate: Some(pod.plate), ..Default::default() }, t);
        self.draw_seat_cards(seat, pod, t);
    }

    fn draw_seat_cards(&self, seat: u8, pod: table::Pod, t: f32) {
        let ended = self.draw_seat_end(seat, t);
        if let Some(place) = self.table.place(seat).filter(|_| !ended && self.phase != Phase::Deal) {
            let age = self.clock - self.out_at[seat as usize];
            draw_medal(pod.chip, 0.6 * pod.r * drop_in((age / 0.4).min(1.0)), place, t);
        } else if !ended {
            let n = self.visible_count(seat);
            let shown = n.min(2);
            for i in 0..shown {
                let k = i as f32 - (shown as f32 - 1.0) / 2.0;
                deck::back(pod.badge + vec2(k * 6.0, k.abs() * 0.8), pod.r, k * 0.09);
            }
            if n > 0 {
                let (b, ink) = (pod.badge, deck::count_badge(pod.badge));
                label(format_args!("{n}"), |s| put_center(s, b.x, b.y + 5.5, 15.0, ink));
            }
        }
        self.draw_markers(seat, pod.chip);
    }

    fn draw_markers(&self, seat: u8, p: Vec2) {
        let s = seat as usize;
        if self.phase == Phase::Play && self.table.passed[s] && self.table.trick.is_some() && !self.table.is_out(seat) {
            card_ui::marker(p, tr(S::TlPassed), alpha(pal::DIM, 0.95), pal::WHITE);
        }
    }

    fn end_spot(&self, seat: u8) -> (f32, f32, Vec2, usize) {
        let l = &self.lay;
        let Some(pod) = self.pod(seat) else {
            let (w, all) = (0.5 * l.cw, cards::tien_len::HAND);
            let step = (0.42 * l.cw).min((l.hand.w - w) / (all - 1) as f32);
            return (w, step, vec2(l.hand.center().x, l.hand.bottom() - w * CARD_RATIO / 2.0), all);
        };
        let (w, step) = (pod.r * 26.0 / 24.0, pod.r * 10.0 / 24.0);
        let side = (pod.badge.x - pod.at.x).signum();
        let x = pod.at.x + side * (pod.r + 6.0 + w / 2.0 + 3.0 * step);
        let mid = l.felt.center().x;
        if (pod.at.x - mid).abs() > 1.0 && (x - mid).abs() < w / 2.0 + 3.0 * step + 4.0 {
            return (w, step, vec2(pod.at.x, pod.plate.bottom() + 4.0 + w * CARD_RATIO / 2.0), 7);
        }
        let y = (pod.at.y - w * CARD_RATIO * 0.4).min(pod.plate.y - 2.0 - w * (1.15 + CARD_RATIO / 2.0));
        (w, step, vec2(x, y), 7)
    }

    fn end_card_at(&self, seat: u8, i: usize, n: usize) -> Vec2 {
        let (w, step, center, per) = self.end_spot(seat);
        let (row, col) = (i / per, i % per);
        let in_row = (n - row * per).min(per);
        vec2(center.x + (col as f32 - (in_row - 1) as f32 / 2.0) * step, center.y + row as f32 * w * 1.15)
    }

    fn end_medal(&self, seat: u8) -> Option<(Vec2, f32)> {
        self.pod(seat).map(|pod| (pod.chip, 0.6 * pod.r))
    }

    fn end_cards(&self, seat: u8) -> Option<(CardSet, bool)> {
        if self.phase != Phase::Over {
            return None;
        }
        let left = self.table.hands[seat as usize];
        if !left.is_empty() {
            return Some((left, self.table.place(seat) == Some(1)));
        }
        let out = self.out_with[seat as usize];
        let on_pile = self.sheet_cover() == 0.0 && self.pile.last().is_some_and(|p| p.seat == seat);
        (seat > 0 && !on_pile && !out.is_empty() && self.table.place(seat).is_some()).then_some((out, true))
    }

    fn draw_end_cards(&self, seat: u8, cards: CardSet, out: bool, t: f32) {
        let n = cards.len();
        let (w, step, center, per) = self.end_spot(seat);
        let k = ease_out((self.phase_age / 0.4).min(1.0));
        if out {
            let col = if self.table.place(seat) == Some(1) { GOLD } else { BOT_COLORS[seat as usize] };
            art::glow(center, w * 0.9 + n.min(per) as f32 * step * 0.5, alpha(col, 0.22 * k));
        }
        for (i, c) in cards.iter().enumerate() {
            let p = self.end_card_at(seat, i, n);
            deck::face(p + vec2(0.0, (1.0 - k) * 12.0), w, c, Look { alpha: k, ..PLAIN }, t);
        }
    }

    fn draw_seat_end(&self, seat: u8, t: f32) -> bool {
        let Some((cards, out)) = self.end_cards(seat) else { return false };
        self.draw_end_cards(seat, cards, out, t);
        if let Some((c, r)) = self.end_medal(seat).filter(|_| out) {
            draw_medal(c, r * drop_in((self.phase_age / 0.4).min(1.0)), self.table.place(seat).unwrap_or(4), t);
        }
        true
    }

    fn end_rects(&self) -> Vec<(u8, Rect)> {
        let mut out = Vec::new();
        for seat in 0..SEATS as u8 {
            let Some((cards, went_out)) = self.end_cards(seat) else { continue };
            let (w, ..) = self.end_spot(seat);
            let n = cards.len();
            let mut r = (0..n).map(|i| card_rect(self.end_card_at(seat, i, n), w)).reduce(|a, b| a.combine_with(b)).unwrap_or_default();
            if let Some((c, m)) = self.end_medal(seat).filter(|_| went_out) {
                r = r.combine_with(Rect::new(c.x - m, c.y - m, m * 2.0, m * 2.0));
            }
            out.push((seat, r));
        }
        out
    }

    #[cfg(test)]
    fn pile_rect(&self) -> Option<(u8, Rect)> {
        let p = self.pile.last().filter(|_| self.last_tagged())?;
        let g = self.geo();
        let r = self.pile_slots(p.cards.len()).into_iter().map(|c| card_rect(c, g.pile_w)).reduce(|a, b| a.combine_with(b)).unwrap_or_default();
        let (tag, _, w) = self.pile_tag(p.seat, crate::common::tests::font_width);
        Some((p.seat, r.combine_with(Rect::new(tag.x - w / 2.0, tag.y - 11.0, w, 22.0))))
    }

    fn last_tagged(&self) -> bool {
        let swept = !calm() && self.sweep.is_some_and(|(_, age)| age > 0.0);
        !swept && self.pile.last().is_some_and(|p| calm() || p.age >= FLY)
    }

    fn pile_tag(&self, seat: u8, measure: impl Fn(&str, f32) -> f32) -> (Vec2, String, f32) {
        let g = self.geo();
        let mut name = self.seat_label(seat);
        if self.lay.tag_beside {
            name = kit::cut(&name, 13.0, table::SIDE_TAG - 20.0, &measure).into_owned();
            let w = measure(&name, 13.0) + 16.0;
            let n = self.pile.last().map_or(1, |p| p.cards.len());
            let ends = self.pile_slots(n);
            return (vec2(ends[n - 1].x + g.pile_w / 2.0 + 4.0 + w / 2.0, g.pile.y), name, w);
        }
        let w = measure(&name, 13.0) + 16.0;
        (vec2(g.pile.x, g.pile.y + g.pile_w * CARD_RATIO * 0.5 + 18.0), name, w)
    }

    /// Cards a seat seems to hold: during the deal, those dealt so far.
    fn visible_count(&self, seat: u8) -> usize {
        if self.phase == Phase::Deal {
            let landed = (((self.phase_age - FLY) / DEAL_STEP).floor() as i32 + 1).clamp(0, 52);
            ((landed - seat as i32 + 3) / 4).clamp(0, 13) as usize
        } else {
            self.table.cards_left(seat)
        }
    }

    fn draw_pile(&self, t: f32) {
        let g = self.geo();
        let n = self.pile.len();
        let shown = 1.0 - self.sheet_cover();
        let (sweep_k, to) = match self.sweep {
            Some((w, age)) if age > 0.0 && !calm() => (smooth(age / SWEEP), g.fan[w as usize]),
            _ => (0.0, g.pile),
        };
        // The older plays of the round sit under the last, smaller and dimmer.
        for (j, played) in self.pile.iter().enumerate().skip(n.saturating_sub(3)) {
            let depth = (n - 1 - j) as f32;
            let slots = self.pile_slots(played.cards.len());
            let k = if calm() { 1.0 } else { ease_out((played.age / FLY).min(1.0)) };
            if depth == 0.0 && self.last_tagged() && shown == 1.0 {
                // The last play: lit in its player's colour, with their name.
                let col = BOT_COLORS[played.seat as usize];
                let span = slots.last().map_or(0.0, |l| l.x - slots[0].x);
                art::glow(g.pile, g.pile_w * 0.9 + span * 0.5, alpha(col, 0.16 + 0.04 * (t * 3.0).sin()));
                let (at, name, _) = self.pile_tag(played.seat, width);
                card_ui::marker(at, &name, alpha(mix(INK, col, 0.55), 0.95), pal::WHITE);
            }
            let w = g.pile_w * (1.0 - depth * 0.1);
            let from_w = if played.seat == 0 { g.card_w } else { g.back_w };
            for (i, &(card, from)) in played.cards.iter().enumerate() {
                let rest = slots[i] + vec2(depth * 10.0 - 4.0 * depth * depth, -depth * self.lay.pile_up);
                let p = from.lerp(rest, k).lerp(to, sweep_k);
                let look = Look {
                    dim: depth * 0.45,
                    alpha: (1.0 - sweep_k) * shown,
                    ..PLAIN
                };
                deck::face(p, mix_f(from_w, w, k) * (1.0 - 0.4 * sweep_k), card, look, t);
            }
        }
    }

    fn draw_hand(&self, t: f32) {
        let g = self.geo();
        let hand = self.hand_cards();
        let turns = self.lay.cards(hand.len());
        let deal = self.phase == Phase::Deal && !calm();
        let required = self.table.must_include.filter(|_| self.table.turn == 0 && self.phase == Phase::Play);
        let mine = self.phase == Phase::Play && self.table.turn == 0 && !self.table.is_over();
        let lift = self.lay.lift();
        for (i, &card) in hand.iter().enumerate() {
            let up = self.lifted[card.0 as usize];
            let (at, tilt) = self.hand_spot(i, card, &turns);
            let mut p = at - vec2(0.0, lift * up);
            let mut turned = 1.0;
            if deal {
                // The player gets every fourth card of the deal: it flies
                // face down, lands, then turns face up.
                let arrive = (deal_order(card, self.runs) * 4) as f32 * DEAL_STEP;
                let k = (self.phase_age - arrive) / FLY;
                if k <= 0.0 {
                    continue;
                }
                p = deck::flight(g.pile, p, k, 36.0);
                turned = (k - 1.0) * FLY / TURN;
            }
            if self.selected.contains(card) {
                p.x += shake_x(self.wobble);
            }
            // A bomb that can chop the 2: a glow round it and a gold edge on
            // it for a moment.
            let bomb = self.bomb_glow.filter(|b| b.1.contains(card) && b.2 < BOMB_GLOW).map(|b| (1.0 - b.2 / BOMB_GLOW) * (0.6 + 0.4 * (t * 9.0).sin()));
            if let Some(k) = bomb {
                art::glow(p, g.card_w * 1.1, alpha(GOLD, 0.5 * k));
            }
            let look = Look {
                lit: up,
                dim: if mine && !self.playable.contains(card) && !self.selected.contains(card) { 0.6 } else { 0.0 },
                mark: required == Some(card),
                cursor: self.keyboard && self.cursor == i && self.phase == Phase::Play,
                turn: tilt * (1.0 - up),
                ..PLAIN
            };
            deck::flip(p, g.card_w, card, turned, look, t);
            if let Some(k) = bomb {
                let (w, h) = (g.card_w, g.card_w * CARD_RATIO);
                let e = 3.0;
                let c = alpha(GOLD, 0.35 + 0.6 * k);
                art::rect(p.x - w / 2.0, p.y - h / 2.0, w, e, c);
                art::rect(p.x - w / 2.0, p.y + h / 2.0 - e, w, e, c);
                art::rect(p.x - w / 2.0, p.y - h / 2.0, e, h, c);
                art::rect(p.x + w / 2.0 - e, p.y - h / 2.0, e, h, c);
            }
        }
    }

    fn hand_spot(&self, i: usize, card: Card, turns: &[(Vec2, f32)]) -> (Vec2, f32) {
        let to = turns[i];
        let Some((old, age)) = self.slide.as_ref().filter(|s| s.0.len() == turns.len()) else { return to };
        let Some(from) = old.iter().position(|&c| c == card).map(|j| turns[j]) else { return to };
        let k = ease_out((age - i as f32 * SLIDE_STAGGER) / SLIDE);
        (from.0.lerp(to.0, k), from.1 + (to.1 - from.1) * k)
    }

    fn draw_deal(&self) {
        if self.phase != Phase::Deal || calm() {
            return;
        }
        let g = self.geo();
        // The deck in the middle shrinks while backs fly to the bots.
        let left = 52 - ((self.phase_age / DEAL_STEP) as usize).min(52);
        if left > 0 {
            for i in 0..(left / 6 + 1).min(9) {
                deck::back(g.pile + vec2(i as f32 * 0.6, -(i as f32) * 1.4), g.pile_w, 0.0);
            }
        }
        for k in 0..52usize {
            let seat = k % 4;
            let u = (self.phase_age - k as f32 * DEAL_STEP) / FLY;
            if seat == 0 || !self.table.seated[seat] || u <= 0.0 || u >= 1.0 {
                continue;
            }
            let p = deck::flight(g.pile, g.fan[seat], u, 30.0);
            deck::back(p, mix_f(g.pile_w, g.back_w, u), u * 6.0);
        }
    }

    fn advance(&mut self, dt: f32, input: &Input) {
        // Fast-forward: the bots' hand runs on at several times the pace.
        let dt = if self.fast && self.online.is_none() { dt * FAST } else { dt };
        self.clock += dt;
        self.phase_age += dt;
        self.fx.update(dt);
        self.wobble = (self.wobble - dt).max(0.0);
        self.animate_hand(dt);
        if self.online.as_ref().is_some_and(|o| o.chat.modal()) {
            self.taps.cancel();
        } else {
            self.hand_drag(dt, input);
        }
        if let Some((_, age)) = &mut self.note {
            *age += dt;
        }
        let mark = self.turn_mark();
        if mark & 1 == 1 && mark != self.turn_age.0 && self.seated() && !self.table.auto_pass(0) {
            sound::play(Sfx::YourTurn);
            crate::device::vibrate([25, 0, 0]);
        }
        self.turn_age = if self.turn_age.0 == mark { (mark, self.turn_age.1 + dt.max(real_dt())) } else { (mark, 0.0) };
        if let Some((_, age)) = &mut self.banner {
            *age += dt;
        }
        for p in &mut self.pile {
            p.age += dt;
        }
        if let Some((_, age)) = &mut self.sweep {
            *age += dt;
            if *age >= SWEEP {
                self.sweep = None;
                self.pile.clear();
            }
        }
        self.track_controls();
        if self.online.is_some() {
            self.online_update(dt, input);
            return;
        }
        if self.phase == Phase::Play {
            self.watch_bombs(dt);
        }
        match self.phase {
            Phase::Over => {
                // The reveal stays until the player goes on.
                if self.sheet_age(self.phase_age) > 0.6 {
                    if let Some(hand) = self.hand_done.take() {
                        self.hand_result = Some(hand);
                    }
                    if input.action_pressed || self.taps.tapped(self.again_rect()) {
                        self.next_hand();
                    } else if self.taps.tapped(self.geo().pass) {
                        self.leave_table();
                    }
                }
            }
            Phase::Rooms => self.rooms_input(input),
            Phase::Deal => {
                if calm() {
                    self.phase_age = self.phase_age.max(DEAL_TIME);
                }
                // A soft tick as each of the player's cards lands.
                let landed = |age: f32| ((age - FLY) / DEAL_STEP).floor() as i32 / 4;
                if landed(self.phase_age) > landed(self.phase_age - dt) && self.phase_age < DEAL_TIME {
                    sound::play_card(Sfx::CardDeal, 0.8);
                }
                if self.phase_age >= DEAL_TIME {
                    self.phase = Phase::Play;
                    self.phase_age = 0.0;
                    if let Some((s, _)) = self.table.instant {
                        self.banner = Some((Banner::Instant(s), 0.0));
                        self.out_at[s as usize] = self.clock;
                        self.fx.flash(BOT_COLORS[s as usize], 0.4);
                        sound::play(Sfx::Bonus);
                    }
                    self.check_end();
                }
            }
            Phase::Play if self.table.turn == 0 => {
                if self.pending == Some(Move::Pass) && self.your_turn() {
                    self.think += dt;
                    if self.think >= AUTO_BEAT {
                        self.act(0, Move::Pass);
                    }
                } else if !self.auto_finish(dt, input) {
                    self.track_press(dt, input);
                    self.player_input(input);
                }
            }
            Phase::Play => {
                self.last_dx = input.dx;
                self.last_dy = input.dy;
                if self.player_out() {
                    // Out: the bots finish the hand, fast on request.
                    if self.taps.tapped(self.geo().hint) || input.action_pressed {
                        self.fast = !self.fast;
                        sound::play(Sfx::Select);
                    }
                } else if input.pointer_pressed {
                    // Cards may be picked ahead of the player's turn.
                    if let Some(i) = self.card_at(input.pointer) {
                        self.toggle(i);
                    }
                }
                self.bot_turn(dt);
            }
        }
    }

    fn press_context(&self) -> u64 {
        self.turn_context() ^ self.portrait as u64
    }

    fn turn_context(&self) -> u64 {
        use std::hash::{Hash, Hasher};
        let mut h = std::collections::hash_map::DefaultHasher::new();
        (self.phase as u8, self.table.turn, self.table.is_over()).hash(&mut h);
        if let Some(o) = &self.online {
            o.context(&mut h);
        }
        h.finish()
    }

    fn controls(&self) -> Vec<(Rect, &'static str, Kind, bool)> {
        let g = self.geo();
        let shown = match &self.online {
            None => self.phase != Phase::Rooms,
            Some(o) => o.seated_at_play(),
        };
        if !shown {
            return Vec::new();
        }
        if self.phase == Phase::Over && self.online.is_none() {
            let on = self.sheet_age(self.phase_age) > 0.6;
            return vec![(g.pass, tr(S::TlLeave), Kind::Danger, on), (self.again_rect(), tr(S::TlAgain), Kind::Primary, on)];
        }
        let (mine, leading) = (self.can_act(), self.table.trick.is_none());
        let hint = if self.player_out() && self.online.is_none() {
            (if self.fast { ">>>" } else { tr(S::TlFast) }, if self.fast { Kind::Primary } else { Kind::Secondary }, true)
        } else {
            (tr(S::TlHint), Kind::Secondary, mine)
        };
        let legal = self.table.check(0, Move::Play(self.selected)).is_ok();
        let stuck = self.cant_beat();
        vec![
            (g.pass, tr(S::TlPass), if stuck { Kind::Primary } else { Kind::Secondary }, mine && !leading),
            (g.hint, hint.0, hint.1, hint.2 && !stuck),
            (g.sort, tr(S::TlSort), Kind::Secondary, self.phase == Phase::Play),
            (g.play, tr(S::TlPlay), Kind::Primary, mine && !self.selected.is_empty() && legal),
        ]
    }

    fn track_controls(&mut self) {
        let controls = self.controls();
        self.taps.track(|p| controls.iter().any(|c| c.3 && c.0.contains(p)));
    }

    fn button(&self, r: Rect, label: &str, kind: Kind, enabled: bool) {
        kit::button(r, label, kind, enabled, self.taps.depth(r), kit::field_k());
    }

    fn draw_controls(&self, t: f32) {
        self.draw_buttons();
        if self.phase != Phase::Over {
            self.draw_turn_line(t);
        }
    }

    fn draw_buttons(&self) {
        let g = self.geo();
        let named = self.play_label();
        let hinted = self.hint_label().filter(|_| self.phase == Phase::Play && !self.player_out());
        for (r, label, kind, on) in self.controls() {
            let label = match &hinted {
                _ if r == g.play && self.phase == Phase::Play => &named,
                Some(h) if r == g.hint => h,
                _ => label,
            };
            self.button(r, label, kind, on);
        }
    }

    fn cant_beat(&self) -> bool {
        self.phase == Phase::Play && self.table.turn == 0 && !self.table.is_over() && self.table.trick.is_some() && self.playable.is_empty()
    }

    fn blocked_twos(&self) -> bool {
        self.table.check(0, Move::Play(self.hand())) == Err(Refusal::NoFinishOnTwos)
    }

    fn play_label(&self) -> String {
        match classify(self.selected) {
            _ if self.cant_beat() && !self.blocked_twos() => put(S::TlCantBeat, ""),
            Some(c) => put(S::TlPlayCombo, &combo_name(c)),
            None => put(S::TlPlay, ""),
        }
    }

    fn turn_line(&self) -> Option<(String, bool)> {
        let t = &self.table;
        if self.phase != Phase::Play || t.is_over() {
            return None;
        }
        if t.turn == 0 {
            let s = match (t.must_include, t.trick) {
                (Some(c), _) => put(S::TlTurnMust, &card_name(c)),
                (None, Some(_)) if self.cant_beat() => put(if self.blocked_twos() { S::TlNoTwoFinish } else { S::TlNothingBeats }, ""),
                (None, Some(trick)) => put(S::TlTurnBeat, &combo_name(trick.combo)),
                (None, None) => put(S::TlYourLead, ""),
            };
            return Some((s, true));
        }
        match t.place(0) {
            Some(p) => Some((put(S::TlTurnOut, place_word(p)), false)),
            None if t.passed[0] && t.trick.is_some() && !t.is_out(0) => Some((put(S::TlTurnPassed, ""), false)),
            None => None,
        }
    }

    fn reason(&self) -> Option<(String, bool)> {
        if let Some((n, _)) = self.note.filter(|&(_, age)| age < 2.6) {
            return Some((note_text(n).into(), true));
        }
        if self.phase != Phase::Play || self.selected.is_empty() {
            return None;
        }
        let Some(c) = classify(self.selected) else { return Some((put(S::TlNotCombo, ""), true)) };
        match (self.table.trick, self.table.check(0, Move::Play(self.selected))) {
            (Some(t), Err(Refusal::DoesNotBeat)) if self.table.turn == 0 => Some((must_beat(c, t.combo), true)),
            (_, Err(r @ (Refusal::MustInclude(_) | Refusal::NoFinishOnTwos))) if self.table.turn == 0 => Some((note_text(Note::Refused(r)).into(), true)),
            _ => Some((combo_name(c), false)),
        }
    }

    fn prompt_reason(&self) -> Option<(String, bool)> {
        self.reason().filter(|r| r.1 || self.table.turn == 0)
    }

    fn prompt_line(&self, s: &str, size: f32, color: Color) {
        let r = self.lay.prompt;
        let r = if color == GOLD { r.offset(vec2(shake_x(self.wobble), 0.0)) } else { r };
        let mut pick = (s, None);
        for form in s.split('\n') {
            pick = (form, prompt_lines(r, form, size, width));
            if pick.1.is_some() {
                break;
            }
        }
        let (size, lines) = pick.1.unwrap_or((size, vec![pick.0]));
        let h = size * 1.3;
        for (k, t) in lines.iter().enumerate() {
            let y = if lines.len() == 1 { r.center().y + 5.0 } else { r.center().y + (k as f32 + 0.75 - lines.len() as f32 / 2.0) * h };
            kit::label(t, r.center().x, y, size, r.w - 16.0, kit::FLOOR, color, 0.5);
        }
    }

    fn draw_turn_line(&self, t: f32) {
        let l = &self.lay;
        if l.combo == l.prompt {
            if let Some((s, bad)) = self.prompt_reason() {
                return self.prompt_line(&s, 18.0, if bad { GOLD } else { RAIL });
            }
        } else if let Some((s, bad)) = self.reason() {
            let dx = if bad { shake_x(self.wobble) } else { 0.0 };
            kit::label(&s, l.combo.center().x + dx, l.combo.center().y + 5.0, 15.0, l.combo.w - 16.0, kit::FLOOR, if bad { GOLD } else { RAIL }, 0.5);
        }
        let leading = self.table.trick.is_none() && self.table.must_include.is_none();
        if self.bomb_hinting() && self.table.turn == 0 {
            self.prompt_line(tr(S::TlBombHint), 18.0, GOLD);
        } else if let Some((s, mine)) = self.turn_line() {
            let s = if mine && leading && self.selected.is_empty() && (t / 4.0) as u32 % 2 == 1 { put(S::TlHoldCombos, "") } else { s };
            self.prompt_line(&s, 18.0, if mine { alpha(RAIL, 0.75 + 0.25 * (t * 4.0).sin()) } else { alpha(pal::WHITE, 0.8) });
        } else if self.phase == Phase::Play && !self.table.is_over() && self.table.turn != 0 {
            let s = self.table.turn;
            let dots = ["   ", ".  ", ".. ", "..."][(t * 3.0) as usize % 4];
            label(format_args!("{} {}{dots}", self.seat_label(s), tr(S::TlThinking)), |l| self.prompt_line(l, 16.0, alpha(tint(BOT_COLORS[s as usize], 0.2), 0.85)));
        }
    }

    fn draw_banner(&self) {
        let Some((b, age)) = self.banner else { return };
        if age > 1.6 {
            return;
        }
        let g = self.geo();
        let k = drop_in((age / 0.3).min(1.0));
        let a = (1.6 - age).min(1.0);
        let (word, col) = match b {
            Banner::Chop(s) => (tr(S::TlChop), BOT_COLORS[s as usize]),
            Banner::Instant(s) => (tr(S::TlInstant), BOT_COLORS[s as usize]),
            Banner::Spade(s) => (tr(S::TlSpadeDouble), BOT_COLORS[s as usize]),
        };
        let y = (g.pile.y - g.pile_w * 0.95).max(self.lay.pile.y + 24.0);
        put_moving(word, g.pile.x + 3.0, y + 3.0, 46.0 * k, 32.0, alpha(INK, a));
        put_moving(word, g.pile.x, y, 46.0 * k, 32.0, alpha(tint(col, 0.3), a));
    }

    fn picker(&self) -> Picker {
        Picker::new(self.lay.size, self.unit_px.get(), self.portrait, lobby::Kind::Rooms, ROOMS.len())
    }

    fn draw_rooms(&self) {
        let bots = ROOMS.each_ref().map(room_bots);
        let specs: [lobby::RoomSpec; 3] = std::array::from_fn(|i| lobby::RoomSpec {
            name: ROOMS[i].name,
            bots: &bots[i],
            level: i as u8 + 1,
            mult: ROOMS[i].mult,
        });
        let (p, pal) = (self.picker(), lobby::pal());
        p.header(pal, tr(S::LbPick), tr(S::LbTlTagline));
        p.friends(pal, online::available(), &self.taps);
        p.rooms(pal, &specs, Some(self.room), self.last_room);
    }

    /// A seat's name as the table shows it: "You", a bot's name, or (online)
    /// the player's.
    fn seat_label(&self, local: u8) -> String {
        match &self.online {
            Some(o) if local > 0 || o.view.as_ref().is_some_and(|v| v.table.you.is_none()) => o.label_of(local),
            _ if local == 0 => tr(S::You).to_string(),
            _ => NAMES[local as usize].to_string(),
        }
    }

    /// The settlement sheet's rows, in finishing order, for seats seen from
    /// this player (local seat numbers): names, places, the breakdown in
    /// `scale` (points per unit, 1 for units), cóng or stuck, the session.
    fn sheet_rows(&self, finish: &[u8], b: &Breakdown, scale: i32, session: Option<[i32; SEATS]>) -> Vec<SheetRow> {
        finish
            .iter()
            .enumerate()
            .map(|(i, &l)| {
                let s = l as usize;
                SheetRow {
                    name: self.seat_label(l),
                    color: if l == 0 { RAIL } else { tint(BOT_COLORS[s], 0.3) },
                    place: i as u8 + 1,
                    parts: vec![b.places[s] * scale, b.chops[s] * scale, b.leftovers[s] * scale],
                    total: b.total(s) * scale,
                    tag: if b.cong[s] {
                        Some(tr(S::TlCongTag))
                    } else if b.stuck[s] {
                        Some(tr(S::TlStuckTag))
                    } else {
                        None
                    },
                    session: session.map(|x| x[s] * scale),
                }
            })
            .collect()
    }

    /// Where the settlement sheet sits.
    fn sheet_rect(&self) -> Rect {
        let l = &self.lay;
        let pods: Vec<(u8, table::Pod)> = (1..SEATS as u8).filter_map(|s| Some((s, self.pod(s)?))).collect();
        let cx = l.pile.center().x;
        let sides = pods.iter().map(|&(s, _)| self.end_spot(s)).filter(|e| (e.2.x - cx).abs() > l.felt.w / 4.0);
        let room = sides.map(|(w, step, c, _)| (c.x - cx).abs() - 3.0 * step - w / 2.0 - 8.0).fold(f32::MAX, f32::min);
        let (w, most): (f32, f32) = if l.mode.upright() { ((l.felt.w - 8.0).min(400.0), 182.0) } else { ((2.0 * room).min(500.0), 220.0) };
        let x = cx - w / 2.0;
        let (ew, _, own, _) = self.end_spot(0);
        let bottom = own.y - ew * CARD_RATIO / 2.0 - 8.0 - if l.tools.h > 0.0 && l.mode.upright() { l.tools.h + 12.0 } else { 0.0 };
        let clear = |plates: bool| {
            let under = |&(s, p): &(u8, table::Pod)| {
                let (w, _, c, _) = self.end_spot(s);
                let seat = (p.at.y + p.r + 6.5).max(c.y + w * (1.15 + CARD_RATIO / 2.0));
                if plates { seat.max(p.plate.bottom()) } else { seat }
            };
            pods.iter().filter(|(_, p)| p.plate.x < x + w && p.plate.right() > x).map(under).fold(l.felt.y, f32::max) + 8.0
        };
        let top = if bottom - clear(true) >= SHEET_LEAST.y { clear(true) } else { clear(false) };
        let (w, top) = if w >= SHEET_LEAST.x && bottom - top >= SHEET_LEAST.y { (w, top) } else { (w.max(SHEET_LEAST.x).min(l.felt.w - 8.0), (bottom - SHEET_LEAST.y).max(l.felt.y + 4.0)) };
        let h = most.min(bottom - top);
        Rect::new(cx - w / 2.0, (l.pile.center().y - h / 2.0).min(bottom - h).max(top), w, h)
    }

    fn sheet_age(&self, age: f32) -> f32 {
        self.pile.last().map_or(age, |p| age.min(p.age - FLY - LAST_LOOK))
    }

    fn sheet_k(&self, age: f32) -> f32 {
        ease_out(clampf(self.sheet_age(age) / 0.5, 0.0, 1.0))
    }

    fn points_line(&self) -> Option<&str> {
        (!self.hand_points.is_empty() && self.hand_done.is_none()).then_some(self.hand_points.as_str())
    }

    fn draw_hand_points(&self, k: f32) {
        let Some(words) = self.points_line() else { return };
        let at = self.next_hand_spot(self.sheet_rect());
        let (x, col) = (at.center().x, alpha(GOLD, k));
        match words.split_once(" · ").filter(|_| width(words, 13.0) > at.w && at.h >= 36.0) {
            Some((first, second)) => {
                kit::label(first, x, at.center().y - 3.0, 13.0, at.w, 13.0, col, 0.5);
                kit::label(second, x, at.center().y + 15.0, 13.0, at.w, 13.0, col, 0.5);
            }
            None => {
                kit::label(words, x, at.center().y + 5.0, 13.0, at.w, crate::ui::size::LABEL, col, 0.5);
            }
        }
    }

    /// The end of the hand, offline: every hand face up (drawn at the
    /// seats) and the settlement in units, with the session's totals.
    fn draw_reveal(&self) {
        if self.phase != Phase::Over {
            return;
        }
        let Some((rows, foot)) = &self.reveal else { return };
        let k = self.sheet_k(self.phase_age);
        let won = self.table.place(0) == Some(1);
        let heads = [tr(S::TlPlaces), tr(S::TlChopsCol), tr(S::TlLeftovers)];
        card_ui::draw_sheet(self.sheet_rect(), tr(if won { S::TlYouWon } else { S::TlRanking }), if won { GOLD } else { pal::WHITE }, &heads, tr(S::TlTotal), tr(S::TlSession), rows, foot.as_deref(), k);
        self.draw_hand_points(k);
    }
}

/// The rule options in a few words (the payout, then what is on).
pub(super) fn rules_line(r: Rules) -> String {
    let mut out = tr(match r.payout {
        Payout::ByPlace => S::TlPayPlace,
        Payout::WinnerTakesAll => S::TlPayAll,
        Payout::ByCards => S::TlPayCards,
    })
    .to_string();
    for (on, s) in [(r.spade_three, tr(S::TlSpadeShort)), (r.cong, tr(S::TlCongTag)), (r.no_two_finish, tr(S::TlRuleNoTwo))] {
        if on {
            out.push_str(" · ");
            out.push_str(s);
        }
    }
    out
}

// ---------------------------------------------------------------------------
// The game
// ---------------------------------------------------------------------------

impl ArcadeGame for TienLen {
    fn id(&self) -> &'static str {
        "tien_len"
    }

    fn title(&self) -> &'static str {
        "Tiến lên"
    }

    fn accent(&self) -> Color {
        RAIL
    }

    fn controls_hint(&self) -> [&'static str; 2] {
        ["Click cards, then Play", "Arrows+Up pick, Down pass"]
    }

    fn touch_controls(&self) -> TouchControls {
        TouchControls::Pointer
    }

    fn action_label(&self) -> &'static str {
        tr(S::TlPlay)
    }

    fn layout(&mut self, portrait: bool) -> Vec2 {
        self.lay_out(if portrait { PORT } else { LAND }, Default::default());
        self.lay.size
    }

    fn layout_fluid(&mut self, size: Vec2, insets: crate::ui::Insets) -> bool {
        self.lay_out(size, insets);
        self.fluid()
    }

    fn reset(&mut self) {
        // Back from the menu to a table still open: the same table.
        if self.open_table_stays() {
            return;
        }
        if let Some(o) = self.online.as_mut().filter(|o| !o.asking()) {
            o.drop_table();
        }
        self.online = None;
        self.tally = [0; SEATS];
        self.tally_hands = 0;
        let seed = self.next_seed();
        self.start(seed);
        self.start_pending_online();
    }

    fn update(&mut self, dt: f32, input: &Input) {
        self.taps.feed(dt.max(real_dt()), input.pointer, input.pointer_pressed, input.pointer_down);
        self.track_controls();
        self.advance(dt, input);
        self.update_playable();
        self.taps.guard(self.press_context());
        self.track_controls();
    }

    fn draw(&self) {
        sound::hush_music();
        self.unit_px.set(view_scale());
        if self.online.is_some() {
            return self.online_draw();
        }
        let t = if calm() { 0.0 } else { self.clock };
        let g = self.geo();
        if self.phase == Phase::Rooms {
            self.draw_rooms();
            return;
        }
        table::felt(self.lay.felt, self.lay.mode.upright(), deck::pal());
        for seat in [1, 3, 2] {
            self.draw_seat(seat, t);
        }
        self.draw_deal();
        self.draw_pile(t);
        self.draw_controls(t);
        if self.end_cards(0).is_none() {
            self.draw_hand(t);
        }
        self.draw_seat_end(0, t);
        self.draw_banner();
        self.draw_reveal();
        self.fx.draw();
        self.fx.draw_popups(26.0);
        self.fx.draw_flash(g.size);
    }

    fn shake(&self) -> Vec2 {
        self.fx.offset()
    }

    fn preview_height(&self) -> f32 {
        200.0
    }

    fn preview(&self, t: f32, w: f32) {
        // One loop: a bot lays a pair of kings, the player picks two sevens
        // from a fan of five... and the twos come down with a chop word.
        const LOOP: f32 = 6.0;
        let tau = t % LOOP;
        art::rect(0.0, 0.0, w, 200.0, crate::theme::BG);
        table::felt(Rect::new(w * 0.05, 15.0, w * 0.9, 154.0), false, deck::pal());
        let card = |s: &str| Card::parse(s).expect("a card");
        let pile = vec2(w / 2.0, 82.0);
        let cw = 46.0;
        let fade = if tau > LOOP - 0.4 { (LOOP - tau) / 0.4 } else { 1.0 };
        // The seats round the table.
        table_ui::robot(vec2(36.0, 50.0), 15.0, 3, t);
        table_ui::robot(vec2(w - 36.0, 50.0), 15.0, 1, t);
        table_ui::robot(vec2(w / 2.0 - 80.0, 24.0), 13.0, 2, t);
        // The bot's pair lands first and dims when beaten.
        let land = ease_out(clampf((tau - 0.3) / 0.35, 0.0, 1.0));
        for (i, c) in ["9d", "9s"].into_iter().enumerate() {
            let from = vec2(w - 40.0, 40.0);
            let to = pile + vec2(-14.0 + i as f32 * 28.0, -10.0);
            let look = Look { dim: if tau > 2.2 { 0.45 } else { 0.0 }, alpha: fade, ..PLAIN };
            deck::face(from.lerp(to, land), cw * (0.6 + 0.4 * land), card(c), look, t);
        }
        // The player picks the jacks and plays them.
        let pick = clampf((tau - 1.0) / 0.3, 0.0, 1.0);
        let fly = ease_out(clampf((tau - 1.9) / 0.35, 0.0, 1.0));
        let fan_c = vec2(w / 2.0, 168.0);
        for (i, c) in ["5d", "Js", "Jh", "Qc", "2h"].into_iter().enumerate() {
            let k = i as f32 - 2.0;
            let mut p = fan_c + vec2(k * 34.0, k.abs() * 3.0);
            let chosen = i == 1 || i == 2;
            if chosen {
                p.y -= 14.0 * pick;
                p = p.lerp(pile + vec2(-14.0 + (i - 1) as f32 * 28.0, 8.0), fly);
            }
            let look = Look { lit: if chosen && fly < 1.0 { pick } else { 0.0 }, alpha: fade, ..PLAIN };
            deck::face(p, cw, card(c), look, t);
        }
        // A finger taps the two cards.
        if (0.6..1.9).contains(&tau) {
            let target = if tau < 1.25 { fan_c + vec2(-34.0, -10.0) } else { fan_c + vec2(0.0, -10.0) };
            let f = Frame::new(target + vec2(8.0, 14.0), -0.4, 1.0);
            f.tri((0.0, -2.0), (9.0, 19.0), (-9.0, 19.0), INK);
            f.tri((0.0, 2.0), (6.0, 16.6), (-6.0, 16.6), pal::WHITE);
        }
        if (2.3..4.5).contains(&tau) {
            let a = ((4.5 - tau) / 0.4).min(1.0);
            let k = ease_back(((tau - 2.3) / 0.3).min(1.0));
            label(format_args!("+{ROUND_POINTS}"), |s| put_moving(s, w / 2.0, 40.0, 26.0 * k, 22.0, alpha(GOLD, a)));
        }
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
            out.push_str(&tr(S::TlLeftAfter).replacen("{}", &self.tally_hands.to_string(), 1).replacen("{}", &crate::i18n::num(self.tally[0] as i64, true), 1));
        }
    }

    fn end_word(&self) -> S {
        S::TlSummary
    }

    fn take_hand_result(&mut self) -> Option<HandResult> {
        self.hand_result.take()
    }

    fn take_hand_dealt(&mut self) -> bool {
        std::mem::take(&mut self.hand_dealt)
    }

    fn hand_points(&mut self, words: &str) {
        if self.hand_points != words {
            self.hand_points.clear();
            self.hand_points.push_str(words);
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
        if let Some(o) = self.online.as_mut() {
            o.chat.interrupted();
        }
    }

    fn live_while_paused(&self) -> bool {
        self.online.is_some()
    }

    fn leave_asks(&self) -> bool {
        self.online.as_ref().is_some_and(|o| o.seated_at_play())
    }

    fn left(&mut self) {
        if !self.leave_asks() {
            if let Some(o) = self.online.as_mut() {
                o.drop_table();
            }
        }
    }

    fn name(&self) -> &'static str {
        "Tiến lên"
    }

    fn bar_line(&self, out: &mut String) -> (u32, Option<i32>) {
        if self.online.is_some() {
            return self.online_bar_line(out);
        }
        if self.phase == Phase::Rooms {
            return (0, None);
        }
        out.push_str(tr(ROOMS[self.room].name));
        (self.tally_hands + (self.phase != Phase::Over) as u32, (self.tally_hands > 0).then_some(self.tally[0]))
    }

    fn targets(&self, out: &mut Vec<(&'static str, Rect)>) {
        let g = self.geo();
        if self.online.is_none() && self.phase == Phase::Rooms {
            self.picker().register(out, &["room0", "room1", "room2"], online::available());
        }
        if let Some(back) = self.online_back_target() {
            out.push(("back", back));
        }
        if self.fluid() {
            let l = &self.lay;
            out.extend(l.zones().into_iter().filter(|z| z.0 != "stake").map(|(name, r)| match name {
                "prompt" => ("status", r),
                "tools" => (name, self.tools_rect()),
                _ => (name, r),
            }));
            out.push(("felt", l.felt));
            let shown = self.controls();
            for (name, r) in [("pass", g.pass), ("hint", g.hint), ("sort", g.sort), ("play", g.play)] {
                if let Some(c) = shown.iter().find(|c| c.0 == r || name == "play" && c.0.contains(r.center())) {
                    out.push((name, c.0));
                }
            }
            out.extend(l.seats.iter().zip(["seat1", "seat2", "seat3"]).map(|(p, name)| (name, p.rects()[1])));
            return;
        }
        let y = if self.online.is_some() { self.online_status_y() } else { self.picker().status_y() };
        out.push(("status", card_ui::status_band(self.lay.size, y)));
    }

    /// JSON for the scripted player: the phase, whether the player may act,
    /// the hand's cards with their centres as fractions of the field, the
    /// buttons likewise, and the cards the hint would pick (by index into
    /// the hand; `null` for a pass or when it is not the player's turn).
    fn probe(&self, out: &mut String) {
        if self.online.is_some() {
            return self.online_probe(out);
        }
        let g = self.geo();
        let f = self.field_rect();
        let frac = |p: Vec2| (fixed((p.x - f.x) / f.w, 4), fixed((p.y - f.y) / f.h, 4));
        let hand = self.hand_cards();
        let slots = self.slots(hand.len());
        let phase = match self.phase {
            Phase::Rooms => "rooms",
            Phase::Deal => "deal",
            Phase::Play => "play",
            Phase::Over => "over",
        };
        let _ = write!(out, "{{\"phase\":\"{phase}\",\"turn\":{},\"ready\":{},\"lead\":{},\"cards\":[", self.table.turn, self.can_act(), self.table.trick.is_none());
        for (i, (&c, &p)) in hand.iter().zip(&slots).enumerate() {
            // The top-left of the card, the part always in view.
            let w = g.card_w;
            let (x, y) = frac(p - vec2(w * 0.3, self.lift(c) + w * 0.5));
            let _ = write!(out, "{}{{\"card\":\"{c}\",\"x\":{x},\"y\":{y},\"sel\":{}}}", if i > 0 { "," } else { "" }, self.selected.contains(c));
        }
        let (px, py) = frac(g.play.center());
        let (sx, sy) = frac(g.pass.center());
        let _ = write!(out, "],\"play\":[{px},{py}],\"pass\":[{sx},{sy}],\"hint\":");
        match self.your_turn().then(|| self.suggestion()) {
            Some(Move::Play(p)) => {
                out.push('[');
                for (i, c) in p.iter().enumerate() {
                    let idx = hand.iter().position(|&h| h == c).unwrap_or(0);
                    let _ = write!(out, "{}{idx}", if i > 0 { "," } else { "" });
                }
                out.push(']');
            }
            _ => out.push_str("null"),
        }
        out.push_str(",\"rooms\":[");
        let p = self.picker();
        for (i, r) in p.tiles().iter().chain([&p.create]).enumerate() {
            let (x, y) = frac(r.center());
            let _ = write!(out, "{}[{x},{y}]", if i > 0 { "," } else { "" });
        }
        let glow = self.bomb_glow.map_or(0, |b| b.1.len());
        let cong = self.table.cong.iter().filter(|&&c| c).count();
        let _ = write!(
            out,
            "],\"room\":{},\"place\":{},\"glow\":{glow},\"out\":{},\"fast\":{},\"cong\":{cong},\"tally\":{},\"legal_sel\":{},\"sheet\":{}}}",
            self.room,
            self.table.place(0).unwrap_or(0),
            self.player_out(),
            self.fast,
            self.tally_hands,
            !self.selected.is_empty() && self.table.check(0, Move::Play(self.selected)).is_ok(),
            fixed(if self.phase == Phase::Over { self.sheet_k(self.phase_age) } else { 0.0 }, 2)
        );
    }
}

#[cfg(test)]
mod cases;

/// Shared original card art for Poker, kept in one drawing implementation.
#[cfg(test)]
mod tests {
    use super::*;
    use crate::ui::Insets;

    pub(super) fn set(s: &str) -> CardSet {
        CardSet::parse(s).unwrap()
    }

    /// A game dealt from `seed` in the standard room (the bots the browser
    /// check meets).
    pub(super) fn game(seed: u64) -> TienLen {
        let mut g = TienLen::new();
        g.layout_fluid(vec2(390.0, 844.0), Insets::default());
        g.start(seed);
        g.enter(1);
        g
    }

    pub(super) fn game_in(seed: u64, size: Vec2, inset: Insets) -> TienLen {
        let mut g = game(seed);
        g.layout_fluid(size, inset);
        g
    }

    pub(super) fn step(g: &mut TienLen, input: &Input) {
        if g.phase == Phase::Over && g.online.is_none() && g.sheet_age(g.phase_age) > 0.6 {
            g.leave_table();
        }
        g.update(1.0 / 30.0, input);
    }

    pub(super) fn idle(g: &mut TienLen, frames: usize) {
        for _ in 0..frames {
            step(g, &Input::default());
        }
    }

    pub(super) fn after_deal(g: &mut TienLen) {
        idle(g, (DEAL_TIME * 30.0) as usize + 2);
    }

    /// A game past its deal, with the given hands and starter.
    pub(super) fn rigged(hands: [&str; 4], starter: Option<u8>, rules: Rules) -> TienLen {
        let mut g = game(1);
        after_deal(&mut g);
        g.table = Table::new([set(hands[0]), set(hands[1]), set(hands[2]), set(hands[3])], starter, rules);
        g.phase = Phase::Play;
        g.taps = Press::default();
        g
    }

    /// Runs frames until it is the player's turn and nothing is moving, or
    /// the game is over. Returns whether it is the player's turn.
    pub(super) fn until_turn(g: &mut TienLen) -> bool {
        for _ in 0..20_000 {
            if g.can_act() || g.status != Status::Running {
                return g.your_turn();
            }
            step(g, &Input::default());
        }
        panic!("the player's turn never came");
    }

    fn spot(g: &TienLen, i: usize) -> Vec2 {
        let w = g.geo().card_w;
        g.slots(g.hand().len())[i] - vec2(w * 0.3, w * 0.5)
    }

    pub(super) fn tap(g: &mut TienLen, p: Vec2) {
        step(g, &Input { pointer: p, pointer_pressed: true, pointer_down: true, ..Input::default() });
        step(g, &Input { pointer: p, ..Input::default() });
    }

    pub(super) fn click(g: &mut TienLen, p: Vec2) {
        tap(g, p);
        step(g, &Input { pointer: p, ..Input::default() });
    }

    /// Taps each card where the scripted player does: its top-left corner.
    /// On a turn to beat a play, a tap picks a whole play holding the card
    /// (tap to complete) and taps again go through the others: the first
    /// card is tapped until the wanted play is up.
    pub(super) fn tap_cards(g: &mut TienLen, cards: CardSet) {
        let at = |g: &TienLen, c: Card| {
            let hand: Vec<Card> = g.hand().iter().collect();
            let i = hand.iter().position(|&h| h == c).expect("card in hand");
            let w = g.geo().card_w;
            g.slots(hand.len())[i] - vec2(w * 0.3, g.lift(c) + w * 0.5)
        };
        if g.your_turn() && g.table.trick.is_some() && !g.table.completions(0, cards.lowest().unwrap()).is_empty() {
            let first = cards.lowest().unwrap();
            for _ in 0..40 {
                if g.selected == cards {
                    return;
                }
                let p = at(g, first);
                tap(g, p);
            }
            panic!("tapping {first:?} never picked {cards:?}");
        }
        for c in cards {
            let hand: Vec<Card> = g.hand().iter().collect();
            let i = hand.iter().position(|&h| h == c).expect("card in hand");
            let w = g.geo().card_w;
            let p = g.slots(hand.len())[i] - vec2(w * 0.3, g.lift(c) + w * 0.5);
            tap(g, p);
            assert!(g.selected.contains(c), "tapping {c} picked it");
        }
    }

    /// Plays a whole hand for the player with `policy`, by taps.
    pub(super) fn play_out(g: &mut TienLen, policy: impl Fn(&Table) -> Move) {
        while g.status == Status::Running {
            if !until_turn(g) {
                break;
            }
            let geo = g.geo();
            match policy(&g.table) {
                Move::Play(p) => {
                    tap_cards(g, p);
                    tap(g, geo.play.center());
                }
                Move::Pass => tap(g, geo.pass.center()),
            }
        }
    }

    /// What the hint button picks; the browser's scripted player plays it.
    pub(super) fn hinted(t: &Table) -> Move {
        bot::choose(t, 0, Level::Normal, &mut Rng::new(t.plays as u64))
    }

    /// The browser check's losing player: passes whenever it may and leads
    /// its lowest card alone.
    fn passive(t: &Table) -> Move {
        if t.trick.is_some() {
            Move::Pass
        } else {
            Move::Play(CardSet::EMPTY.with(t.hands[0].lowest().unwrap()))
        }
    }

    #[test]
    fn the_deal_gives_thirteen_each_and_then_play_starts() {
        let mut g = game(5);
        assert_eq!(g.phase, Phase::Deal);
        assert!((0..4).all(|s| g.table.cards_left(s) == 13));
        assert_eq!(g.visible_count(1), 0);
        after_deal(&mut g);
        assert_ne!(g.phase, Phase::Deal);
        assert_eq!(g.visible_count(2), 13);
    }

    #[test]
    fn input_during_the_deal_does_nothing() {
        let mut g = game(5);
        let p = g.geo().play.center();
        tap(&mut g, p);
        step(&mut g, &Input { action_pressed: true, dy: -1, ..Input::default() });
        assert!(g.selected.is_empty());
        assert_eq!(g.table.plays, 0);
    }

    #[test]
    fn holding_a_card_drags_it_into_a_new_place_without_picking_it() {
        let mut g = game(11);
        until_turn(&mut g);
        let before = g.hand_cards();
        let (p, to) = (spot(&g, 0), spot(&g, 3));
        step(&mut g, &Input { pointer: p, pointer_pressed: true, pointer_down: true, ..Input::default() });
        for _ in 0..10 {
            step(&mut g, &Input { pointer: to, pointer_down: true, ..Input::default() });
        }
        step(&mut g, &Input::default());
        let after = g.hand_cards();
        assert_eq!(after[3], before[0]);
        assert_eq!(CardSet::of(&after), g.hand(), "only the order changes");
        assert!(g.selected.is_empty());
    }

    #[test]
    fn a_slow_tap_that_stays_put_still_picks_the_card() {
        let mut g = game(11);
        until_turn(&mut g);
        let hand = g.hand_cards();
        let p = spot(&g, 2);
        step(&mut g, &Input { pointer: p, pointer_pressed: true, pointer_down: true, ..Input::default() });
        for _ in 0..20 {
            step(&mut g, &Input { pointer: p + vec2(2.0, 1.0), pointer_down: true, ..Input::default() });
        }
        step(&mut g, &Input { pointer: p, ..Input::default() });
        assert!(g.selected.contains(hand[2]), "held 0.67 s without moving: still picked");
        assert_eq!(g.hand_cards(), hand, "and nothing moved");
    }

    #[test]
    fn sort_cycles_suit_combinations_and_rank() {
        let hand = set("3s 4h 5d 9s 9h Kc 2d");
        assert_eq!(sorted(hand, 0), hand.iter().collect::<Vec<_>>());
        let by_suit = sorted(hand, 1);
        assert!(by_suit.windows(2).all(|w| w[0].suit().index() <= w[1].suit().index()));
        let combos = sorted(hand, 2);
        assert_eq!(&combos[..2], &[Card::parse("9s").unwrap(), Card::parse("9h").unwrap()]);
        assert_eq!(combos[2..5].iter().map(|c| c.rank().0).collect::<Vec<_>>(), vec![0, 1, 2]);
    }

    #[test]
    fn tapping_a_card_picks_it_and_tapping_again_drops_it() {
        let mut g = game(11);
        until_turn(&mut g);
        let c = g.hand().highest().unwrap();
        tap_cards(&mut g, CardSet::EMPTY.with(c));
        let n = g.hand().len();
        let p = g.slots(n)[n - 1] - vec2(0.0, g.lift(c));
        tap(&mut g, p);
        assert!(!g.selected.contains(c));
    }

    #[test]
    fn an_illegal_play_is_refused_with_a_note_and_changes_nothing() {
        let mut g = game(11);
        until_turn(&mut g);
        // Two cards of different ranks are never a combination.
        let hand: Vec<Card> = g.hand().iter().collect();
        let a = hand[0];
        let b = *hand.iter().find(|c| c.rank() != a.rank()).unwrap();
        tap_cards(&mut g, CardSet::of(&[a, b]));
        let plays = g.table.plays;
        let p = g.geo().play.center();
        tap(&mut g, p);
        assert_eq!(g.table.plays, plays);
        assert!(matches!(g.note, Some((Note::Refused(Refusal::NotACombination), _))), "{:?}", g.note);
        assert!(g.wobble > 0.0);
        assert_eq!(g.hand().len(), hand.len());
        assert_eq!(g.selected, CardSet::of(&[a, b]), "the pick stays, to be fixed");
    }

    #[test]
    fn the_first_play_must_hold_the_three_of_spades() {
        let mut g = rigged(["3s 4s 9d", "5s 6s", "7s 8s", "10s Js"], None, Rules::BARE);
        until_turn(&mut g);
        tap_cards(&mut g, set("9d"));
        let p = g.geo().play.center();
        tap(&mut g, p);
        assert!(matches!(g.note, Some((Note::Refused(Refusal::MustInclude(_)), _))));
    }

    #[test]
    fn play_with_nothing_picked_asks_for_cards_and_pass_on_a_lead_is_refused() {
        let mut g = rigged(["3s 4s 9d", "5s 6s", "7s 8s", "10s Js"], Some(0), Rules::BARE);
        until_turn(&mut g);
        step(&mut g, &Input { action_pressed: true, ..Input::default() });
        assert_eq!(g.note.map(|n| n.0), Some(Note::PickFirst));
        let p = g.geo().pass.center();
        tap(&mut g, p);
        assert_eq!(g.note.map(|n| n.0), Some(Note::Refused(Refusal::CannotPassLead)));
        assert_eq!(g.table.turn, 0);
    }

    #[test]
    fn the_keyboard_moves_the_cursor_picks_plays_and_passes() {
        let mut g = rigged(["3s 4s 9d", "5s 6s Ah", "7s 8s", "10s Js"], Some(0), Rules::BARE);
        until_turn(&mut g);
        for _ in 0..4 {
            step(&mut g, &Input { dx: 1, ..Input::default() });
            step(&mut g, &Input::default());
        }
        assert_eq!(g.cursor, 2, "the cursor stops at the last card");
        for _ in 0..2 {
            step(&mut g, &Input { dx: -1, ..Input::default() });
            step(&mut g, &Input::default());
        }
        assert_eq!(g.cursor, 0);
        step(&mut g, &Input { dy: -1, ..Input::default() });
        assert_eq!(g.selected, set("3s"));
        step(&mut g, &Input::default());
        step(&mut g, &Input { action_pressed: true, ..Input::default() });
        assert_eq!(g.hand(), set("4s 9d"));
        // The bots answer; on the player's next turn down passes.
        until_turn(&mut g);
        if g.table.trick.is_some() {
            step(&mut g, &Input { dy: 1, ..Input::default() });
            assert!(g.table.passed[0] || g.table.trick.is_none());
        }
    }

    #[test]
    fn the_hint_picks_a_legal_play() {
        for seed in 0..10 {
            let mut g = game(seed);
            if !until_turn(&mut g) {
                continue;
            }
            let p = g.geo().hint.center();
            tap(&mut g, p);
            if !g.selected.is_empty() {
                assert_eq!(g.table.check(0, Move::Play(g.selected)), Ok(()), "seed {seed}");
            }
        }
    }

    #[test]
    fn a_full_hand_ends_with_a_ranking_and_the_place_scores() {
        for seed in 0..12 {
            let mut g = game(seed);
            play_out(&mut g, hinted);
            assert_ne!(g.status, Status::Running, "seed {seed}");
            assert!(g.table.is_over(), "the whole table is ranked");
            let place = g.table.place(0).unwrap();
            assert_eq!(g.status == Status::Won, g.tally[0] > 0, "seed {seed}: won when ahead at the table");
            let expected = proto::tien_len_score(place, g.rounds, g.chops, g.mult());
            assert_eq!(g.score, expected, "seed {seed}");
            assert_eq!(g.take_hand_result(), Some(HandResult { score: expected, won: place == 1 }), "seed {seed}");
            let before = g.score;
            idle(&mut g, 200);
            assert_eq!(g.score, before, "nothing scores after the end");
            assert_ne!(g.status, Status::Running);
        }
    }

    #[test]
    fn winning_a_round_scores_twenty() {
        // The player leads a 2 nobody can beat: the round is theirs.
        let mut g = rigged(["2h 4s 9d", "3s 5c", "6s 7s", "Js Qs"], Some(0), Rules::BARE);
        until_turn(&mut g);
        tap_cards(&mut g, set("2h"));
        let p = g.geo().play.center();
        tap(&mut g, p);
        until_turn(&mut g);
        assert_eq!(g.rounds, 1);
        assert_eq!(g.score, ROUND_POINTS * g.mult());
        assert!(g.table.trick.is_none(), "the player leads the next round");
    }

    #[test]
    fn auto_finish_plays_a_sure_hand_after_a_beat_and_can_be_turned_off() {
        // The player leads and its whole hand is one play (a pair): out with it.
        let hands = ["As Ad", "3s 4c", "6s 7s", "Js Qs"];
        let r = Rules::BARE;
        let mut g = rigged(hands, Some(0), r);
        idle(&mut g, 1);
        assert!(g.banner.is_none() && matches!(g.auto, Some((0, Some(_), _))), "the beat runs with no word over the pile");
        idle(&mut g, (AUTO_BEAT * 30.0) as usize - 4);
        assert!(g.table.history.is_empty(), "nothing is played before the beat");
        idle(&mut g, 8);
        assert_eq!(g.table.history[0], (0, Move::Play(set("As Ad"))));
        assert_eq!(g.table.place(0), Some(1));
        // A hand nobody could beat but that is not one play: no auto-finish
        // (whether it fired would say something about the other hands).
        let mut g = rigged(["2h As", "3s 4c", "6s 7s", "Js Qs"], Some(0), r);
        idle(&mut g, 60);
        assert!(g.table.history.is_empty() && g.your_turn());
        // Turned off: the player's turn waits for the player.
        crate::common::store_set("tl.auto", 2);
        let mut g = rigged(hands, Some(0), r);
        idle(&mut g, 60);
        crate::common::store_set("tl.auto", 1);
        assert!(g.table.history.is_empty());
        assert!(g.your_turn());
    }

    #[test]
    fn a_hand_too_small_to_beat_the_play_passes_after_a_beat() {
        for (mine, forced) in [("4s 4c 9s", true), ("4s 4c 9s Kd", false)] {
            let mut g = rigged([mine, "3c", "5s 5c", "6d"], Some(0), Rules::BARE);
            until_turn(&mut g);
            tap_cards(&mut g, set("4s 4c"));
            let p = g.geo().play.center();
            tap(&mut g, p);
            while !g.your_turn() {
                idle(&mut g, 1);
            }
            assert_eq!(g.table.trick.map(|t| t.cards), Some(set("5s 5c")), "{mine}");
            let n = g.table.history.len();
            idle(&mut g, (AUTO_BEAT * 30.0) as usize - 4);
            assert_eq!(g.table.history.len(), n, "{mine}: nothing before the beat");
            idle(&mut g, 8);
            if forced {
                assert_eq!(g.table.history[n], (0, Move::Pass), "one card cannot beat a pair");
            } else {
                assert_eq!(g.table.history.len(), n, "two cards might: the player decides");
                assert!(g.your_turn());
            }
        }
    }

    #[test]
    fn a_refused_play_shakes_out_6_back_4_out_2_and_buzzes() {
        assert!((shake_x(SHAKE - 0.04) - 6.0).abs() < 0.01);
        assert!((shake_x(SHAKE - 0.12) + 4.0).abs() < 0.01);
        assert!((shake_x(SHAKE - 0.20) - 2.0).abs() < 0.01);
        assert_eq!(shake_x(0.0), 0.0, "then still");
        let mut g = rigged(["3c 4d 9h", "5s 6s", "7s 8s", "10s Js"], Some(0), Rules::BARE);
        until_turn(&mut g);
        crate::device::buzzed();
        g.play_selection();
        assert_eq!((g.wobble, crate::device::buzzed()), (SHAKE, Some([12, 40, 12])));
        crate::lobby::set_reduced_motion(true);
        assert_eq!(shake_x(SHAKE - 0.04), 0.0, "never under reduced motion");
    }

    #[test]
    fn a_tap_on_the_grey_play_button_on_the_player_s_turn_is_refused_with_a_shake() {
        let mut g = rigged(["3c 4d 9h", "5s 6s", "7s 8s", "10s Js"], Some(0), Rules::BARE);
        until_turn(&mut g);
        crate::device::buzzed();
        let p = g.geo().play.center();
        tap(&mut g, p);
        assert_eq!((g.note.map(|n| n.0), crate::device::buzzed()), (Some(Note::PickFirst), Some([12, 40, 12])));
    }

    #[test]
    fn a_turn_that_will_pass_by_itself_does_not_buzz() {
        let mut g = rigged(["3c", "5s 5h 9d", "7s 8s", "10s Js"], Some(1), Rules::BARE);
        g.table.apply(1, Move::Play(set("5s 5h"))).unwrap();
        g.table.apply(2, Move::Pass).unwrap();
        g.table.apply(3, Move::Pass).unwrap();
        assert!(g.table.auto_pass(0));
        crate::device::buzzed();
        idle(&mut g, 20);
        assert_eq!(crate::device::buzzed(), None);
    }

    #[test]
    fn the_turn_arrives_with_a_short_buzz_unless_rung_is_off() {
        let hands = ["3c 4d 9h", "5s 6s", "7s 8s", "10s Js"];
        let mut g = rigged(hands, Some(1), Rules::BARE);
        crate::device::buzzed();
        until_turn(&mut g);
        assert_eq!(crate::device::buzzed(), Some([25, 0, 0]));
        crate::device::set_vibration(false);
        let mut g = rigged(hands, Some(1), Rules::BARE);
        until_turn(&mut g);
        assert_eq!(crate::device::buzzed(), None, "Rung off");
    }

    #[test]
    fn a_chop_by_the_player_scores_fifty() {
        // Seat 1 holds only its 2 and must lead it; seats 2 and 3 cannot beat it.
        let mut g = rigged(["9s 9h 9d 9c 4s", "2h", "6s 7s 8s", "Js Qs Ks"], Some(1), Rules::BARE);
        until_turn(&mut g);
        assert_eq!(g.table.trick.map(|t| t.cards), Some(set("2h")), "the bot led its 2");
        tap_cards(&mut g, set("9s 9h 9d 9c"));
        let p = g.geo().play.center();
        tap(&mut g, p);
        assert_eq!(g.chops, 1);
        // Seats 2 and 3 had passed and seat 1 is out: the round is won too.
        assert_eq!(g.score, (CHOP_POINTS + ROUND_POINTS) * g.mult());
        assert!(matches!(g.banner, Some((Banner::Chop(0), _))));
        assert_eq!(crate::device::buzzed(), Some([20, 40, 30]), "a chop buzzes");
    }

    #[test]
    fn tapping_a_card_completes_the_smallest_play_that_beats_the_table() {
        // ECHO leads 3-4-5; the player taps 4, 5 or 6: 4-5-6 comes up.
        let mut g = rigged(["4h 5d 6c 7c 9s", "3s 4s 5s Ks", "Js", "Qs"], Some(1), Rules::BARE);
        until_turn(&mut g);
        assert_eq!(g.table.trick.map(|t| t.cards), Some(set("3s 4s 5s")));
        let at = |g: &TienLen, c: &str| {
            let hand: Vec<Card> = g.hand().iter().collect();
            let i = hand.iter().position(|&h| h == Card::parse(c).unwrap()).unwrap();
            g.slots(hand.len())[i] - vec2(0.0, g.lift(hand[i]))
        };
        for c in ["4h", "5d", "6c"] {
            g.selected = CardSet::EMPTY;
            let p = at(&g, c);
            tap(&mut g, p);
            assert_eq!(g.selected, set("4h 5d 6c"), "tap {c}");
        }
        // Again: the next play holding the 6 (5-6-7), then nothing.
        let p = at(&g, "6c");
        tap(&mut g, p);
        assert_eq!(g.selected, set("5d 6c 7c"));
        let p = at(&g, "6c");
        tap(&mut g, p);
        assert_eq!(g.selected, CardSet::EMPTY);
        // A card no play holds: picked alone, as before.
        let p = at(&g, "9s");
        tap(&mut g, p);
        assert_eq!(g.selected, set("9s"));
    }

    #[test]
    fn a_bomb_glows_on_a_two_and_a_tap_picks_it_whole() {
        let mut g = rigged(["9s 9h 9d 9c 4s", "2h", "6s 7s 8s", "Js Qs Ks"], Some(1), Rules::BARE);
        until_turn(&mut g);
        step(&mut g, &Input::default());
        let glow = g.bomb_glow.map(|b| b.1);
        assert_eq!(glow, Some(set("9s 9h 9d 9c")));
        let hand: Vec<Card> = g.hand().iter().collect();
        let i = hand.iter().position(|&c| c == Card::parse("9d").unwrap()).unwrap();
        let p = g.slots(hand.len())[i];
        tap(&mut g, p);
        assert_eq!(g.selected, set("9s 9h 9d 9c"));
    }

    #[test]
    fn a_finger_wobbling_under_the_slop_still_gets_its_long_press() {
        let mut g = rigged(["5s 5h 6d 7c", "3s", "4s", "8s"], Some(0), Rules::BARE);
        until_turn(&mut g);
        let hand = g.hand_cards();
        let p = spot(&g, 1);
        step(&mut g, &Input { pointer: p, pointer_pressed: true, pointer_down: true, ..Input::default() });
        for k in 0..20 {
            // About 8 units of sideways roll, inside the 14 px slop.
            let wobble = vec2(if k % 2 == 0 { 8.0 } else { -6.0 }, 1.0);
            let at = p - vec2(0.0, g.lift(hand[1])) + wobble;
            step(&mut g, &Input { pointer: at, pointer_down: true, ..Input::default() });
        }
        assert_eq!(g.selected, set("5s 5h"), "the long press offered the pair");
        assert_eq!(g.hand_cards(), hand, "and nothing moved");
    }

    #[test]
    fn moving_after_a_long_press_changes_nothing() {
        let mut g = rigged(["5s 5h 6d 7c", "3s", "4s", "8s"], Some(0), Rules::BARE);
        until_turn(&mut g);
        let hand = g.hand_cards();
        let p = g.slots(hand.len())[1];
        step(&mut g, &Input { pointer: p, pointer_pressed: true, pointer_down: true, ..Input::default() });
        for _ in 0..20 {
            let at = p - vec2(0.0, g.lift(hand[1]));
            step(&mut g, &Input { pointer: at, pointer_down: true, ..Input::default() });
        }
        assert_eq!(g.selected, set("5s 5h"));
        // Then the finger slides along the hand: no drag, no half a pair.
        for k in 1..=10 {
            let at = p - vec2(0.0, g.lift(hand[1])) + vec2(k as f32 * 8.0, 0.0);
            step(&mut g, &Input { pointer: at, pointer_down: true, ..Input::default() });
        }
        step(&mut g, &Input::default());
        assert_eq!(g.selected, set("5s 5h"), "the pair stays whole");
        assert_eq!(g.hand_cards(), hand, "and no card moved");
    }

    #[test]
    fn a_long_press_on_a_picked_card_s_raised_part_offers_that_card_s_combinations() {
        for (size, inset) in crate::table::tests::windows() {
            let mut g = rigged(["5s 5h 6d 7c", "3s", "4s", "8s"], Some(0), Rules::BARE);
            g.layout_fluid(size, inset);
            until_turn(&mut g);
            let hand = g.hand_cards();
            let p = spot(&g, 1);
            tap(&mut g, p);
            assert_eq!(g.selected, set("5h"), "{size}");
            let (w, lift) = (g.geo().card_w, g.lift(hand[1]));
            let raised = g.slots(hand.len())[1] + vec2(w / 2.0 - 3.0, -w * CARD_RATIO / 2.0 - lift + 3.0);
            step(&mut g, &Input { pointer: raised, pointer_pressed: true, pointer_down: true, ..Input::default() });
            for _ in 0..20 {
                step(&mut g, &Input { pointer: raised, pointer_down: true, ..Input::default() });
            }
            assert_eq!(g.selected, set("5s 5h"), "{size}: held on 5h's raised corner, its pair comes up");
        }
    }

    #[test]
    fn a_long_press_while_leading_offers_the_combinations() {
        let mut g = rigged(["5s 5h 6d 7c", "3s", "4s", "8s"], Some(0), Rules::BARE);
        until_turn(&mut g);
        let hand: Vec<Card> = g.hand().iter().collect();
        let p = g.slots(hand.len())[1];
        // A tap picks the card alone.
        tap(&mut g, p);
        assert_eq!(g.selected, set("5h"));
        g.selected = CardSet::EMPTY;
        // Held: the first combination with it (the pair).
        step(&mut g, &Input { pointer: p, pointer_pressed: true, pointer_down: true, ..Input::default() });
        for _ in 0..20 {
            let at = p - vec2(0.0, g.lift(hand[1]));
            step(&mut g, &Input { pointer: at, pointer_down: true, ..Input::default() });
        }
        assert_eq!(g.selected, set("5s 5h"));
    }

    #[test]
    fn the_app_bar_names_the_room_and_hand_and_shows_the_session_once_a_hand_ends() {
        let mut g = TienLen::new();
        g.reset();
        let mut line = String::new();
        assert_eq!((g.name(), g.bar_line(&mut line), line.as_str()), ("Tiến lên", (0, None), ""), "the picker: the name alone");
        assert!(!g.live_while_paused() && !g.leave_asks(), "offline, the hub pauses the table and leaves at once");
        let mut g = rigged(["2h", "3s 5c 9d", "6s 7s Kd", "Js Qs Ah"], Some(0), Rules::default());
        assert_eq!(g.bar_line(&mut line), (1, None), "hand 1, none ended yet");
        assert_eq!(line, tr(ROOMS[g.room].name));
        until_turn(&mut g);
        tap_cards(&mut g, set("2h"));
        let p = g.geo().play.center();
        tap(&mut g, p);
        let h = g.geo().hint.center();
        tap(&mut g, h);
        for _ in 0..2000 {
            if g.phase == Phase::Over {
                break;
            }
            g.update(1.0 / 30.0, &Input::default());
        }
        assert_eq!(g.bar_line(&mut String::new()), (1, Some(g.tally[0])), "its reveal is still hand 1; the session, once a hand has ended");
    }

    #[test]
    fn the_hand_is_played_to_its_end_then_revealed_and_counted() {
        let mut g = rigged(["2h", "3s 5c 9d", "6s 7s Kd", "Js Qs Ah"], Some(0), Rules::default());
        until_turn(&mut g);
        tap_cards(&mut g, set("2h"));
        let p = g.geo().play.center();
        tap(&mut g, p);
        assert_eq!(g.table.place(0), Some(1));
        assert!(g.player_out() || g.table.is_over());
        // Fast-forward while the bots finish.
        let h = g.geo().hint.center();
        tap(&mut g, h);
        assert!(g.fast || g.table.is_over());
        for _ in 0..2000 {
            if g.phase == Phase::Over {
                break;
            }
            g.update(1.0 / 30.0, &Input::default());
        }
        assert_eq!(g.phase, Phase::Over);
        assert_eq!(g.status, Status::Running, "the reveal waits for the player");
        // Everyone else is cóng (no card played): 13 cards... here, their hands.
        assert!(g.table.cong.iter().skip(1).all(|&c| c));
        assert_eq!(g.tally_hands, 1);
        assert_eq!(g.tally.iter().sum::<i32>(), 0);
        assert_eq!(g.tally[0], g.table.breakdown().unwrap().total(0));
        assert_eq!(g.take_hand_result(), None, "the hand is banked once its results are up");
        let score = g.score;
        for _ in 0..((FLY + LAST_LOOK + 0.6) * 30.0) as usize + 2 {
            g.update(1.0 / 30.0, &Input::default());
        }
        assert_eq!(g.take_hand_result(), Some(HandResult { score, won: true }));
        assert_eq!(g.take_hand_result(), None, "once");
        g.update(1.0 / 30.0, &Input { action_pressed: true, ..Input::default() });
        assert_eq!((g.phase, g.status, g.tally_hands), (Phase::Deal, Status::Running, 1), "Space deals the next hand, the session going on");
    }

    #[test]
    fn a_bot_that_wins_at_the_deal_ends_with_its_hand_lit_and_the_first_medal() {
        let dragon = "3s 4s 5s 6s 7s 8s 9s 10s Js Qs Ks As 2h";
        for (size, inset) in crate::table::tests::windows() {
            let mut g = rigged(["3c", dragon, "4c", "5c"], None, Rules::PRACTICE);
            g.layout_fluid(size, inset);
            assert_eq!(g.table.instant.map(|w| w.0), Some(1));
            for _ in 0..600 {
                if g.phase == Phase::Over {
                    break;
                }
                g.update(1.0 / 30.0, &Input::default());
            }
            assert_eq!(g.phase, Phase::Over);
            assert_eq!(g.end_cards(1), Some((set(dragon), true)), "{size}");
            super::cases::assert_end_clear(&g, &format!("instant win, {size}"));
        }
    }

    #[test]
    fn the_rigged_deals_for_the_pictures_are_whole_and_win_nothing_outright() {
        for rig in 1..=3 {
            let mut g = TienLen::new();
            g.rig(rig);
            assert!(g.table.instant.is_none(), "rig {rig}: an outright win would cover the picture");
            let all = g.table.hands.iter().fold(g.table.played, |u, h| {
                assert!(u.intersect(*h).is_empty(), "rig {rig}: a card dealt twice");
                u.union(*h)
            });
            if rig < 3 {
                assert_eq!(all.len(), 52, "rig {rig}");
                assert!(g.your_turn() || g.table.turn == 0, "rig {rig}: the player answers");
            }
        }
    }

    #[test]
    fn going_out_first_wins_and_last_loses() {
        let mut g = rigged(["2h", "3s 5c", "6s 7s", "Js Qs"], Some(0), Rules::BARE);
        until_turn(&mut g);
        tap_cards(&mut g, set("2h"));
        let p = g.geo().play.center();
        tap(&mut g, p);
        play_out(&mut g, passive);
        assert_eq!(g.status, Status::Won);
        assert_eq!(g.out_with[0], set("2h"));
        // The 2 nobody beat also won its round, now played to its end.
        assert_eq!(g.rounds, 1);
        assert_eq!(g.score, (PLACE_POINTS[0] + ROUND_POINTS) * g.mult());

        let mut g = rigged(["3s 5c", "2h", "2d", "2c"], Some(1), Rules::BARE);
        play_out(&mut g, passive);
        assert_eq!(g.status, Status::Lost);
        assert_eq!(g.table.place(0), Some(4));
        assert_eq!(g.score, PLACE_POINTS[3]);
    }

    #[test]
    fn an_instant_win_scores_at_most_the_quick_win_score_and_lasts_longer_than_the_servers_shortest_run_even_fast_forwarded() {
        let wait = Input::default();
        let dt = 1.0 / 60.0;
        for (calm, fast) in [(false, false), (false, true), (true, false), (true, true)] {
            crate::lobby::set_reduced_motion(calm);
            let mut top = 0;
            let mut out = false;
            for room in 0..ROOMS.len() {
                let mut g = TienLen::new();
                g.start(1);
                g.enter(room);
                g.table = Table::new(
                    [set("3s 4s 5s 6s 7s 8s 9s 10s Js Qs Ks As 2h"), set("3c 4c"), set("3d 4d"), set("3h 4h")],
                    None,
                    Rules::PRACTICE,
                );
                let mut run = dt;
                let mut hand = None;
                while hand.is_none() && run < 10.0 {
                    if g.player_out() {
                        out = true;
                        g.fast = fast;
                    }
                    g.update(dt, &wait);
                    hand = g.take_hand_result();
                    run += dt;
                }
                assert_eq!(hand, Some(HandResult { score: PLACE_POINTS[0] * ROOMS[room].mult, won: true }), "room {room}, calm={calm}, fast={fast}");
                assert!(run >= proto::MIN_RUN_SECONDS as f32 + 0.5, "room {room}, calm={calm}, fast={fast}: banked after {run} s");
                top = top.max(g.score);
            }
            assert_eq!(top, proto::TIEN_LEN_QUICK_WIN_SCORE);
            assert!(out, "the bots play on after the player's win at the deal, where fast-forward applies");
        }
        crate::lobby::set_reduced_motion(false);
    }

    #[test]
    fn an_instant_win_at_the_deal_ends_the_game_at_once() {
        let mut g = game(1);
        g.table = Table::new(
            [set("3s 4s 5s 6s 7s 8s 9s 10s Js Qs Ks As 2h"), set("3c 4c"), set("3d 4d"), set("3h 4h")],
            None,
            Rules::default(),
        );
        after_deal(&mut g);
        play_out(&mut g, passive);
        assert_eq!(g.status, Status::Won);
        assert_eq!(g.table.place(0), Some(1));
    }

    #[test]
    fn the_browser_script_plays_the_seed_one_deal_to_a_loss() {
        // tools/harness/plays/tien_len.js plays the deal of ?seed=1 with the
        // hint button's choices in the beginner room and expects "lost"
        // (3rd place, after winning rounds). If the bots
        // change, this says so before the browser check does.
        let mut g = game(1);
        g.room = 0;
        play_out(&mut g, hinted);
        assert_eq!(g.status, Status::Lost, "update the ending in plays/tien_len.js");
        // The score phase needs the score to leave 0 before the end.
        assert!(g.rounds > 0, "the script wins no round on seed 1: score phase would fail");
        // Played passively the same deal is lost too: the script can rely
        // on "lost" whichever way it plays.
        let mut g = game(1);
        play_out(&mut g, passive);
        assert_eq!(g.status, Status::Lost);
    }

    #[test]
    fn buttons_and_seats_are_44_across_and_every_card_can_be_tapped_at_seven_sizes() {
        for (size, inset) in crate::table::tests::windows() {
            let mut g = game_in(4, size, inset);
            after_deal(&mut g);
            let geo = g.geo();
            let l = g.lay.clone();
            let buttons = [geo.pass, geo.hint, geo.sort, geo.play];
            for (i, r) in buttons.iter().enumerate() {
                assert!(r.w >= 44.0 && r.h >= 44.0 && l.actions.contains(r.point()) && l.actions.contains(r.point() + r.size() - vec2(0.01, 0.01)), "{size}: button {i} {r:?} in {:?}", l.actions);
                assert!(buttons[i + 1..].iter().all(|o| !r.overlaps(o)), "{size}: buttons {i} and the next overlap");
            }
            let mut out = Vec::new();
            g.targets(&mut out);
            for (name, r) in &out {
                assert!(r.x >= -0.01 && r.y >= l.app_bar.bottom() - 0.01 && r.right() <= size.x + 0.01 && r.bottom() <= size.y + 0.01, "{size}: {name} {r:?} leaves the window under the bar");
                assert!(["status", "combo"].contains(name) || r.w >= 44.0 && r.h >= 44.0, "{size}: {name} {r:?} under 44");
            }
            assert!(["status", "combo", "pile", "hand", "actions", "felt", "pass", "hint", "sort", "play", "seat1", "seat2", "seat3"].iter().all(|n| out.iter().any(|t| t.0 == *n)), "{size}: {:?}", out.iter().map(|t| t.0).collect::<Vec<_>>());
            let n = g.hand().len();
            let w = geo.card_w;
            for (i, s) in g.slots(n).iter().enumerate() {
                assert_eq!(g.card_at(*s - vec2(w * 0.3, w * 0.5)), Some(i), "{size}: card {i} where the browser check taps it");
            }
        }
    }

    #[test]
    fn the_players_cards_left_sit_on_the_felt_with_no_medal_at_every_size() {
        for (size, inset) in crate::table::tests::windows() {
            let g = game_in(1, size, inset);
            let felt = g.lay.felt;
            let (w, ..) = g.end_spot(0);
            assert_eq!(g.end_medal(0), None, "{size}: the results tell the player's place");
            for n in 1..=13 {
                for i in 0..n {
                    let card = card_rect(g.end_card_at(0, i, n), w);
                    assert!(felt.contains(card.point()) && felt.contains(card.point() + card.size()), "{size} {n}: card {i} {card:?} off {felt:?}");
                }
            }
        }
    }

    #[test]
    fn a_tap_on_the_raised_part_of_a_picked_card_drops_that_card() {
        for (size, inset) in crate::table::tests::windows() {
            let mut g = rigged(["3c 4d 5h 6s 7c 8d 9h 10s Jc Qd Kh Ac 2d", "3s", "4s", "5s"], Some(0), Rules::BARE);
            g.layout_fluid(size, inset);
            until_turn(&mut g);
            let hand = g.hand_cards();
            let p = spot(&g, 3);
            tap(&mut g, p);
            assert_eq!(g.selected, CardSet::EMPTY.with(hand[3]), "{size}: the tap picks the card");
            let (w, lift) = (g.geo().card_w, g.lift(hand[3]));
            let raised = g.slots(hand.len())[3] + vec2(w / 2.0 - 3.0, -w * CARD_RATIO / 2.0 - lift + 3.0);
            tap(&mut g, raised);
            assert!(g.selected.is_empty(), "{size}: a tap on its raised corner drops it, not its neighbour: {:?}", g.selected);
        }
    }

    #[test]
    fn the_turn_and_refusal_lines_fit_the_prompt_at_every_size_in_both_languages() {
        use crate::common::tests::font_width;
        use crate::i18n::{set_lang, Lang};
        for lang in [Lang::En, Lang::Vi] {
            set_lang(lang);
            let thinking = format!("VOLT {}...", tr(S::TlThinking));
            for (size, inset) in crate::table::tests::windows() {
                let r = game_in(1, size, inset).lay.prompt;
                for s in turn_lines().iter().map(String::as_str).chain([thinking.as_str()]) {
                    assert!(s.split('\n').any(|f| prompt_lines(r, f, 18.0, font_width).is_some()), "{lang:?} {size}: {s:?} is cut in {r:?}");
                }
            }
        }
        set_lang(Lang::En);
    }

    #[test]
    fn every_seat_s_medal_says_its_place_at_12_or_more_at_every_size() {
        use crate::common::tests::font_width;
        use crate::i18n::{set_lang, Lang};
        for lang in [Lang::En, Lang::Vi] {
            set_lang(lang);
            for (size, inset) in crate::table::tests::windows() {
                for players in 2..=4 {
                    let l = table::layout(table::Kind::TienLen { players, online: players < 4 }, size, inset);
                    for (pod, place) in l.seats.iter().zip(1..) {
                        let s = place_name(place);
                        assert!(medal_text(0.6 * pod.r, font_width(s, 16.0)) >= 12.0, "{lang:?} {size}: {s:?}");
                    }
                }
            }
        }
        set_lang(Lang::En);
    }

    #[test]
    fn a_wrapped_turn_line_breaks_at_its_dot_and_never_starts_or_ends_a_line_with_it() {
        use crate::common::tests::font_width;
        use crate::i18n::{set_lang, Lang};
        for size in [vec2(844.0, 390.0), vec2(740.0, 300.0)] {
            let column = game_in(1, size, Insets::default()).lay.prompt;
            set_lang(Lang::Vi);
            assert_eq!(prompt_lines(column, "Lượt của bạn · phải có 3 bích", 18.0, font_width).map(|l| l.1), Some(vec!["Lượt của bạn", "phải có 3 bích"]), "{size}");
            for lang in [Lang::En, Lang::Vi] {
                set_lang(lang);
                for s in turn_lines() {
                    for form in s.split('\n') {
                        let lines = prompt_lines(column, form, 18.0, font_width).map_or(vec![], |l| l.1);
                        for line in &lines {
                            assert!(!line.contains('·') || !form.contains(" · "), "{lang:?} {size}: {form:?} gives the line {line:?}; its dot is a line break");
                        }
                        let fits = |t: &str| font_width(t, kit::FLOOR) <= column.w - 16.0;
                        if let Some((a, b)) = form.split_once(" · ").filter(|&(a, b)| fits(a) && fits(b) && !fits(form)) {
                            assert_eq!(lines, vec![a, b], "{lang:?} {size}: {form:?} breaks at its dot");
                        }
                    }
                }
            }
        }
        set_lang(Lang::En);
    }

    #[test]
    fn online_the_turn_and_refusal_lines_fit_the_prompt_at_every_size_in_both_languages() {
        use crate::common::tests::font_width;
        use crate::i18n::{set_lang, Lang};
        let notched = Insets { top: 0.0, right: 47.0, bottom: 21.0, left: 47.0 };
        let more = [(vec2(740.0, 300.0), Insets::default()), (vec2(812.0, 330.0), notched)];
        for lang in [Lang::En, Lang::Vi] {
            set_lang(lang);
            let thinking = format!("Minh Châu {}...", tr(S::TlThinking));
            let mut lines = turn_lines();
            lines.extend([thinking, tr(S::TlNextSeat).into()]);
            let notched_320_no_phone = |w: &(Vec2, Insets)| w.0.x <= 320.0 && w.1.top > 0.0;
            for (size, inset) in crate::table::tests::windows().into_iter().chain(more).filter(|w| !notched_320_no_phone(w)) {
                for players in 2..=4 {
                    let r = table::layout(table::Kind::TienLen { players, online: true }, size, inset).prompt;
                    for s in &lines {
                        assert!(s.split('\n').any(|f| prompt_lines(r, f, 18.0, font_width).is_some()), "{lang:?} {size} {players}: {s:?} is cut in {r:?}");
                    }
                }
            }
        }
        set_lang(Lang::En);
    }

    #[test]
    fn a_probe_is_json_with_the_hand() {
        let mut g = game(1);
        until_turn(&mut g);
        let mut s = String::new();
        g.probe(&mut s);
        assert!(s.starts_with("{\"phase\":\"play\"") && s.ends_with('}'), "{s}");
        assert_eq!(s.matches("\"card\"").count(), g.hand().len());
        assert!(!s.contains("\"hint\":null") || g.table.trick.is_some());
    }

    #[test]
    fn the_same_seed_deals_and_plays_the_same() {
        let run = || {
            let mut g = game(9);
            play_out(&mut g, hinted);
            (g.table.finish.clone(), g.score)
        };
        assert_eq!(run(), run());
    }

    #[test]
    fn a_hand_starts_with_the_room_picker_and_a_tap_deals() {
        for portrait in [false, true] {
            let mut g = TienLen::new();
            g.layout(portrait);
            g.reset();
            assert_eq!(g.phase, Phase::Rooms);
            idle(&mut g, 60);
            assert_eq!(g.phase, Phase::Rooms, "nothing deals until a room is picked");
            let p = g.picker();
            for b in [p.create, p.code] {
                click(&mut g, b.center());
                assert_eq!(g.phase, Phase::Rooms, "without a server the friends card does nothing");
                assert!(g.online.is_none());
            }
            step(&mut g, &Input { pointer: p.tiles()[2].center(), pointer_pressed: true, pointer_down: true, ..Input::default() });
            assert_eq!(g.phase, Phase::Rooms, "a room deals on release, not on the press");
            step(&mut g, &Input { pointer: p.tiles()[2].center(), ..Input::default() });
            assert_eq!((g.phase, g.room, g.mult()), (Phase::Deal, 2, 3));
            assert_eq!(g.level(1), Level::Hard);
        }
    }

    #[test]
    fn the_keyboard_picks_a_room() {
        let mut g = TienLen::new();
        g.reset();
        step(&mut g, &Input { dx: -1, ..Input::default() });
        step(&mut g, &Input::default());
        step(&mut g, &Input { dx: -1, ..Input::default() });
        assert_eq!(g.room, 0);
        step(&mut g, &Input { dx: 1, ..Input::default() });
        assert_eq!(g.room, 1);
        step(&mut g, &Input { action_pressed: true, ..Input::default() });
        assert_eq!(g.phase, Phase::Deal);
    }

    #[test]
    fn the_action_row_s_labels_fit_their_buttons_on_the_smallest_phone_in_both_languages() {
        use crate::common::tests::font_width;
        use crate::i18n::{set_lang, Lang};
        for lang in [Lang::En, Lang::Vi] {
            set_lang(lang);
            let named = ["3s 3c 4d 4h 5s 5c 6d 6h", "10s 10c", "10s Jd Qc Kh As"].map(|c| put(S::TlPlayCombo, &combo_name(classify(set(c)).unwrap())));
            for (size, inset) in crate::table::tests::windows() {
                let g = game_in(1, size, inset);
                let k = 1.0;
                let geo = g.geo();
                let row = [(geo.pass, S::TlPass), (geo.hint, S::TlHint), (geo.hint, S::TlFast), (geo.sort, S::TlSort), (geo.play, S::TlPlay), (geo.play, S::TlCantBeat)];
                let online = [(geo.play, S::TlAgain), (geo.pass, S::TlLeave), (geo.hint, S::TlRules)];
                let labels = row.into_iter().chain(online).map(|(r, s)| (r, tr(s).to_string())).chain(named.iter().map(|s| (geo.play, s.clone()))).chain([(geo.hint, put(S::TlHintOf, "88/88"))]);
                for (r, s) in labels {
                    let room = r.w - 12.0 * k;
                    let shown = kit::pick(&s, room, kit::FLOOR * k, font_width);
                    assert!(font_width(shown, kit::FLOOR * k) <= room, "{lang:?} {size}: {s:?} is cut in {room} units");
                }
            }
        }
        set_lang(Lang::En);
    }

    #[test]
    fn room_cards_fit_every_window() {
        for (up, u) in [true, false].into_iter().flat_map(|up| lobby::scales(up).map(move |u| (up, u))) {
            let mut g = TienLen::new();
            let size = g.layout(up);
            g.unit_px.set(u);
            let p = g.picker();
            assert_eq!(p.tiles().len(), ROOMS.len());
            lobby::check(&p, size, u);
            let mut out = Vec::new();
            g.targets(&mut out);
            let named: Vec<&str> = out.iter().map(|t| t.0).collect();
            assert_eq!(named, ["room0", "room1", "room2", "status"], "{size} at {u}: offline, the grey buttons are no targets");
        }
    }

    #[test]
    fn a_press_dragged_off_a_room_deals_nothing() {
        let mut g = TienLen::new();
        g.reset();
        let p = g.picker();
        step(&mut g, &Input { pointer: p.tiles()[0].center(), pointer_pressed: true, pointer_down: true, ..Input::default() });
        step(&mut g, &Input { pointer: p.tiles()[1].center(), pointer_down: true, ..Input::default() });
        step(&mut g, &Input { pointer: p.tiles()[1].center(), ..Input::default() });
        assert_eq!(g.phase, Phase::Rooms);
    }

    #[test]
    fn the_last_room_is_marked_from_the_saved_key_and_after_a_deal() {
        let mut g = TienLen::new();
        g.reset();
        let before = g.last_room;
        let at = g.picker().tiles()[1].center();
        click(&mut g, at);
        assert_eq!(g.last_room, Some(1), "was {before:?}");
    }

    #[test]
    fn saved_room_migrates_and_bounds_old_and_new_values() {
        assert_eq!(saved_room(0, 2), 2);
        assert_eq!(saved_room(2, 2), 1);
        assert_eq!(saved_room(i32::MIN, i32::MIN), 0);
        assert_eq!(saved_room(i32::MAX, 0), 2);
    }

    #[test]
    fn the_room_cards_say_the_rooms_bots() {
        use lobby::Bot;
        assert_eq!(room_bots(&ROOMS[0]), [Bot::Easy, Bot::Normal, Bot::Easy]);
        assert_eq!(room_bots(&ROOMS[2]), [Bot::Hard, Bot::Hard, Bot::Normal]);
    }

    fn beaten_five(starter_plays: bool) -> TienLen {
        let mut g = rigged(["9s 9h 3c 4c Jd Js 10c 10h", "3s 5d Qs Kd 4h 6h 7h 8h", "3d 4d 6d 7d", "3h 4s 6s 7s"], Some(1), Rules::BARE);
        if starter_plays {
            g.act(1, Move::Play(set("5d")));
            g.act(2, Move::Pass);
            g.act(3, Move::Pass);
        } else {
            g.table.apply(1, Move::Play(set("5d"))).unwrap();
            g.table.apply(2, Move::Pass).unwrap();
            g.table.apply(3, Move::Pass).unwrap();
            until_turn(&mut g);
        }
        g
    }

    fn hold(g: &mut TienLen, p: Vec2, pressed: bool) {
        g.update(1.0 / 30.0, &Input { pointer: p, pointer_pressed: pressed, pointer_down: true, ..Input::default() });
    }

    #[test]
    fn pass_pressed_while_the_last_card_lands_does_not_pass() {
        let mut g = beaten_five(true);
        assert!(g.busy() && g.table.turn == 0, "the bot's card is still in the air");
        let p = g.geo().pass.center();
        hold(&mut g, p, true);
        for _ in 0..30 {
            hold(&mut g, p, false);
        }
        assert!(g.your_turn(), "the card landed under the finger");
        g.update(1.0 / 30.0, &Input { pointer: p, ..Input::default() });
        assert_eq!(g.table.turn, 0, "the release did not pass");
        tap(&mut g, p);
        assert_ne!(g.table.turn, 0, "a fresh tap passes");
    }

    #[test]
    fn next_hand_or_leave_pressed_before_the_reveal_settles_does_nothing() {
        for leave in [false, true] {
            let mut g = beaten_five(false);
            g.phase = Phase::Over;
            g.phase_age = 0.0;
            g.update(1.0 / 30.0, &Input::default());
            let p = if leave { g.geo().pass.center() } else { g.geo().play.center() };
            hold(&mut g, p, true);
            for _ in 0..30 {
                hold(&mut g, p, false);
            }
            assert!(g.phase_age > 0.6);
            g.update(1.0 / 30.0, &Input { pointer: p, ..Input::default() });
            assert_eq!((g.phase, g.status), (Phase::Over, Status::Running), "leave={leave}: the release did nothing");
            tap(&mut g, p);
            if leave {
                assert_ne!(g.status, Status::Running, "a fresh tap leaves");
            } else {
                assert_eq!((g.phase, g.status), (Phase::Deal, Status::Running), "a fresh tap deals the next hand");
            }
        }
    }

    #[test]
    fn qua_released_in_the_frame_it_turns_on_does_not_pass() {
        let mut g = beaten_five(true);
        let p = g.geo().pass.center();
        hold(&mut g, p, true);
        while g.pile.last().is_some_and(|x| x.age + 1.0 / 30.0 < FLY) {
            hold(&mut g, p, false);
        }
        assert!(g.busy(), "Qua is grey as the release frame starts");
        g.update(1.0 / 30.0, &Input { pointer: p, ..Input::default() });
        assert!(g.your_turn(), "the card landed in that frame");
        assert_eq!(g.table.turn, 0, "and the release did not pass");
    }

    #[test]
    fn next_hand_or_leave_released_in_the_frame_they_turn_on_does_nothing() {
        for leave in [false, true] {
            let mut g = beaten_five(false);
            g.phase = Phase::Over;
            g.phase_age = 0.0;
            g.update(1.0 / 30.0, &Input::default());
            let c = if leave { g.geo().pass.center() } else { g.geo().play.center() };
            hold(&mut g, c, true);
            while g.phase_age + 1.0 / 30.0 <= 0.6 {
                hold(&mut g, c, false);
            }
            g.update(1.0 / 30.0, &Input { pointer: c, ..Input::default() });
            assert!(g.phase_age > 0.6, "leave={leave}: the button turned on in that frame");
            assert_eq!((g.phase, g.status), (Phase::Over, Status::Running), "leave={leave}: and the release did nothing");
        }
    }

    #[test]
    fn a_press_held_through_the_pause_or_a_turn_of_the_phone_does_not_pass() {
        for turn_phone in [false, true] {
            let mut g = beaten_five(false);
            let p = g.geo().pass.center();
            hold(&mut g, p, true);
            if turn_phone {
                let portrait = g.portrait;
                g.layout(!portrait);
                hold(&mut g, p, false);
                g.layout(portrait);
            } else {
                g.interrupted();
            }
            g.update(1.0 / 30.0, &Input { pointer: p, ..Input::default() });
            assert_eq!(g.table.turn, 0, "turned {turn_phone}: the release did not pass");
            tap(&mut g, p);
            assert_ne!(g.table.turn, 0, "turned {turn_phone}: a fresh tap passes");
        }
    }

    #[test]
    fn the_hint_says_keep_your_cards_when_it_passes_but_a_play_would_beat() {
        // On a 5 the player could split the nines, but the hint keeps them.
        let mut g = rigged(["9s 9h 3c 4c Jd Js 10c 10h", "3s 5d Qs Kd 4h 6h 7h 8h", "3d 4d 6d 7d", "3h 4s 6s 7s"], Some(1), Rules::BARE);
        g.table.apply(1, Move::Play(set("5d"))).unwrap();
        g.table.apply(2, Move::Pass).unwrap();
        g.table.apply(3, Move::Pass).unwrap();
        until_turn(&mut g);
        assert_eq!(g.suggestion(), Move::Pass);
        let p = g.geo().hint.center();
        tap(&mut g, p);
        assert_eq!(g.note.map(|n| n.0), Some(Note::KeepCards));
        tap(&mut g, p);
        assert!(!g.selected.is_empty() && g.note.is_none(), "the next hint plays, and the advice to pass goes");
    }

    fn beaten(hand: &str, play: &str) -> TienLen {
        let one = format!("{play} Qs");
        let mut g = rigged([hand, &one, "7s 8s", "10s Js"], Some(1), Rules::BARE);
        g.table.apply(1, Move::Play(set(play))).unwrap();
        g.table.apply(2, Move::Pass).unwrap();
        g.table.apply(3, Move::Pass).unwrap();
        until_turn(&mut g);
        g
    }

    #[test]
    fn the_hint_goes_through_every_play_that_beats_with_the_suggestion_first_then_wraps() {
        let mut g = beaten("6d 6h 9h Kc 2h", "5c");
        let Move::Play(first) = g.suggestion() else { panic!("a single beats a 5") };
        let h = g.geo().hint.center();
        let mut seen = Vec::new();
        let mut labels = Vec::new();
        for _ in 0..6 {
            tap(&mut g, h);
            seen.push(g.selected);
            labels.push(g.hint_label());
        }
        let rest: Vec<CardSet> = ["6d", "6h", "9h", "Kc", "2h"].map(set).into_iter().filter(|&p| p != first).collect();
        assert_eq!(seen[0], first);
        assert_eq!(seen[1..5], rest[..]);
        assert_eq!(seen[5], first, "after the last it starts again");
        assert_eq!(labels[1], Some(put(S::TlHintOf, "2/5")));
        let p = spot(&g, 4);
        tap(&mut g, p);
        assert_eq!(g.hint_label(), None, "a pick of the player's own ends the cycle");
        tap(&mut g, h);
        assert_eq!(g.selected, first, "and the next hint starts it again");
        g.toggle(0);
        g.toggle(0);
        tap(&mut g, h);
        assert_eq!(g.selected, first, "a pick undone still ends the cycle");
    }

    #[test]
    fn after_the_suggestion_the_hint_offers_plain_plays_before_bombs_and_lower_ones_first() {
        let mut g = beaten("9s 9c 9d 9h 2h 2d 3c", "2c");
        let h = g.geo().hint.center();
        let mut seen = Vec::new();
        for _ in 0..4 {
            tap(&mut g, h);
            seen.push(g.selected);
        }
        let first = seen[0];
        let rest: Vec<CardSet> = ["2d", "2h", "9s 9c 9d 9h"].map(set).into_iter().filter(|&p| p != first).collect();
        assert_eq!(seen[1..1 + rest.len()], rest[..]);
        let mut g = rigged(["3s 4s 5s 6s 9s 9c 9d 9h", "3c 6c 7d", "8s 9d", "10s Jd"], Some(0), Rules::BARE);
        until_turn(&mut g);
        let order = g.hints();
        let at = |p: &str| order.iter().position(|&m| m == Move::Play(set(p))).unwrap();
        assert!(order[0] == Move::Play(set("6s")) || at("4s 5s 6s") < at("6s"), "at the same top card the longer play first: {order:?}");
        assert_eq!(order.last(), Some(&Move::Play(set("9s 9c 9d 9h"))), "the bomb last");
        let first = |p: &str| order[0] == Move::Play(set(p));
        assert!(first("4s") || first("4s 5s 6s") || at("4s") < at("4s 5s 6s"), "the lower top card first: {order:?}");
    }

    #[test]
    fn hinted_cards_rise_one_after_another() {
        let mut g = beaten("6d 7d 8d Kc", "3s 4s 5c");
        assert_eq!(g.suggestion(), Move::Play(set("6d 7d 8d")));
        g.hint();
        g.animate_hand(0.01);
        let up = |g: &TienLen, c: &str| g.lifted[Card::parse(c).unwrap().0 as usize];
        assert!(up(&g, "6d") > 0.0 && up(&g, "8d") == 0.0, "{} {}", up(&g, "6d"), up(&g, "8d"));
        g.animate_hand(0.05);
        assert!(up(&g, "8d") > 0.0);
        let mut g = beaten("6d 7d 8d Kc", "3s 4s 5c");
        g.pick(set("8d"));
        g.animate_hand(1.0);
        g.hint();
        g.animate_hand(0.01);
        assert_eq!(up(&g, "8d"), 1.0, "a card already up stays up");
    }

    #[test]
    fn the_hint_never_offers_a_play_that_leaves_only_2s_when_2s_may_not_finish() {
        let mut g = rigged(["5s 2h 2d", "4c Qs", "7s 8s", "10s Js"], Some(1), Rules { no_two_finish: true, ..Rules::BARE });
        g.table.apply(1, Move::Play(set("4c"))).unwrap();
        g.table.apply(2, Move::Pass).unwrap();
        g.table.apply(3, Move::Pass).unwrap();
        until_turn(&mut g);
        assert!(!g.hints().contains(&Move::Play(set("5s"))), "{:?}", g.hints());
    }

    const THIRTEEN: [&str; 4] = ["3c 3d 4h 5d 6c 7c 8d 9s 10s Jd Qd Kh 2c", "3h 5s 6h 7s 8c 9d 10h Js Qc Kd 4c 6d 4d", "Ah 5c 6s 7d 8h 9h 10d Jc Qh Ks 2d Ac As", "3s 4s 5h 8s 9c 10c Jh Qs Kc Ad 2s 2h 7h"];

    #[test]
    fn upright_a_drag_ends_on_the_card_under_the_finger() {
        for select in [true, false] {
            crate::cards_art::set(crate::cards_art::Settings { drag_select: select, ..crate::cards_art::settings() });
            let mut g = rigged(THIRTEEN, Some(0), Rules::BARE);
            g.layout_fluid(vec2(390.0, 844.0), Insets::default());
            until_turn(&mut g);
            let hand = g.hand_cards();
            let (from, to) = (spot(&g, 1), spot(&g, 4));
            step(&mut g, &Input { pointer: from, pointer_pressed: true, pointer_down: true, ..Input::default() });
            for _ in 0..10 {
                step(&mut g, &Input { pointer: to, pointer_down: true, ..Input::default() });
            }
            for _ in 0..4 {
                step(&mut g, &Input { pointer: to - vec2(0.0, 60.0), pointer_down: true, ..Input::default() });
            }
            step(&mut g, &Input::default());
            if select {
                assert_eq!(g.selected, CardSet::of(&hand[1..5]), "the four cards crossed, and above them the same");
            } else {
                assert_eq!(g.hand_cards()[4], hand[1], "dropped where the finger is");
            }
        }
    }

    #[test]
    fn on_two_rows_a_drag_in_a_raised_card_s_band_stays_in_its_row() {
        crate::cards_art::set(crate::cards_art::Settings { drag_select: false, ..crate::cards_art::settings() });
        let mut g = rigged(THIRTEEN, Some(0), Rules::BARE);
        g.layout_fluid(vec2(320.0, 568.0), Insets::default());
        until_turn(&mut g);
        let (slots, hand, w) = (g.slots(13), g.hand_cards(), g.lay.cw);
        let first = (0..13).find(|&i| slots[i].y > slots[0].y + w / 4.0).expect("two rows");
        let k = first + 2;
        g.pick(CardSet::of(&[hand[k]]));
        let top = slots[k].y - w * CARD_RATIO / 2.0;
        let from = vec2(slots[k].x - 0.3 * w, top - g.lay.lift() / 2.0);
        let to = vec2(slots[k + 1].x - 0.3 * w, from.y);
        step(&mut g, &Input { pointer: from, pointer_pressed: true, pointer_down: true, ..Input::default() });
        for _ in 0..10 {
            step(&mut g, &Input { pointer: to, pointer_down: true, ..Input::default() });
        }
        step(&mut g, &Input::default());
        assert_eq!(g.hand_cards()[k + 1], hand[k], "one place along its own row");
    }

    #[test]
    fn a_drag_from_a_raised_card_onto_its_neighbour_holds_still() {
        for select in [true, false] {
            crate::cards_art::set(crate::cards_art::Settings { drag_select: select, ..crate::cards_art::settings() });
            let mut g = rigged(THIRTEEN, Some(0), Rules::BARE);
            g.layout_fluid(vec2(390.0, 844.0), Insets::default());
            until_turn(&mut g);
            let hand = g.hand_cards();
            g.pick(CardSet::of(&hand[1..5]));
            let ch = g.lay.cw * CARD_RATIO;
            let from = spot(&g, 4) - vec2(0.0, g.lay.lift());
            let to = vec2(spot(&g, 3).x, g.slots(13)[3].y - ch / 2.0 - 4.0);
            step(&mut g, &Input { pointer: from, pointer_pressed: true, pointer_down: true, ..Input::default() });
            let mut seen = Vec::new();
            for _ in 0..10 {
                step(&mut g, &Input { pointer: to, pointer_down: true, ..Input::default() });
                seen.push((g.selected, g.hand_cards()));
            }
            assert!(seen[1..].iter().all(|s| *s == seen[1]), "{select}: {:?}", seen.iter().map(|s| s.0).collect::<Vec<_>>());
            if select {
                assert_eq!(seen[9].0, CardSet::of(&hand[1..3]), "from a picked card the drag drops 5♦ and 6♣");
            } else {
                assert_eq!(seen[9].1[3], hand[4], "6♣ goes where 5♦ was");
            }
        }
    }

    #[test]
    fn a_sort_mid_slide_sorts_at_once_and_a_sort_that_changes_nothing_does_not_slide() {
        let mut g = rigged(["3s 4s 9s", "3c 6c 7d", "8s 9d", "10s Jd"], Some(0), Rules::BARE);
        until_turn(&mut g);
        g.sort_hand();
        assert!(g.slide.is_none(), "one suit: the order stays");
        let mut g = game(11);
        until_turn(&mut g);
        g.sort_hand();
        let order = g.hand_cards();
        g.animate_hand(0.1);
        g.sort_hand();
        assert_eq!(g.hand_cards(), sorted(g.hand(), 2), "the second sort at once");
        assert_eq!(g.slide.as_ref().map(|s| (&s.0, s.1)), Some((&order, 0.0)), "sliding on from where the first was going");
    }

    #[test]
    fn with_reduced_motion_a_sort_does_not_slide_and_cards_answer_at_once() {
        crate::lobby::set_reduced_motion(true);
        let mut g = game(11);
        until_turn(&mut g);
        g.sort_hand();
        assert!(g.slide.is_none());
        assert!(g.card_at(g.slots(g.hand().len())[0]).is_some());
    }

    #[test]
    fn a_move_at_the_table_starts_the_hint_cycle_again() {
        let mut g = rigged(["6d 6h 9h Kc 2h", "5c 7s Qs", "7c 8s", "10s Js"], Some(1), Rules::BARE);
        g.table.apply(1, Move::Play(set("5c"))).unwrap();
        g.table.apply(2, Move::Pass).unwrap();
        g.table.apply(3, Move::Pass).unwrap();
        until_turn(&mut g);
        let h = g.geo().hint.center();
        tap(&mut g, h);
        tap(&mut g, h);
        let shown = g.selected;
        g.table.apply(0, Move::Pass).unwrap();
        g.table.apply(1, Move::Play(set("7s"))).unwrap();
        g.table.apply(2, Move::Pass).unwrap();
        g.table.apply(3, Move::Pass).unwrap();
        until_turn(&mut g);
        assert_eq!(g.selected, shown, "the pick is still the one the hint showed");
        tap(&mut g, h);
        assert_eq!(Move::Play(g.selected), g.suggestion(), "a new turn: the hint starts again");
    }

    #[test]
    fn sorting_slides_the_cards_to_their_new_places() {
        let mut g = game(11);
        until_turn(&mut g);
        let before = g.hand_cards();
        let turns = g.lay.cards(before.len());
        g.sort_hand();
        let after = g.hand_cards();
        let i = (0..after.len()).find(|&i| after[i] != before[i]).expect("the sort moves a card");
        let was = before.iter().position(|&c| c == after[i]).unwrap();
        assert_eq!(g.hand_spot(i, after[i], &turns).0, turns[was].0, "it starts where it was");
        g.animate_hand(0.15);
        let mid = g.hand_spot(i, after[i], &turns).0;
        assert!(mid != turns[was].0 && mid != turns[i].0, "and is on its way");
        assert_eq!(g.card_at(turns[i].0), None, "no card is pressed while they move");
        g.animate_hand(0.4);
        assert_eq!(g.hand_spot(i, after[i], &turns).0, turns[i].0);
        assert!(g.card_at(turns[i].0).is_some());
    }

    #[test]
    fn with_multi_select_a_sideways_drag_picks_the_cards_it_crosses() {
        crate::cards_art::set(crate::cards_art::Settings { drag_select: true, ..crate::cards_art::settings() });
        let mut g = rigged(["3c 4d 5h 9s Jh", "3s 6s 7d", "8s 9d", "10s Jd"], Some(0), Rules::BARE);
        until_turn(&mut g);
        let hand = g.hand_cards();
        let slots = g.slots(hand.len());
        let drag = |g: &mut TienLen, from: Vec2, to: Vec2| {
            step(g, &Input { pointer: from, pointer_pressed: true, pointer_down: true, ..Input::default() });
            for _ in 0..10 {
                step(g, &Input { pointer: to, pointer_down: true, ..Input::default() });
            }
            step(g, &Input::default());
        };
        let p = spot(&g, 0);
        drag(&mut g, p, vec2(slots[3].x, p.y));
        assert_eq!(g.hand_cards(), hand, "nothing moves");
        assert_eq!(g.selected, CardSet::of(&hand[..4]));
        let p = spot(&g, 3) - vec2(0.0, g.lay.lift());
        drag(&mut g, p, vec2(slots[1].x, p.y));
        assert_eq!(g.selected, CardSet::of(&hand[..1]), "from a picked card it drops them");
        let p = spot(&g, 1);
        step(&mut g, &Input { pointer: p, pointer_pressed: true, pointer_down: true, ..Input::default() });
        g.table.apply(0, Move::Play(CardSet::of(&hand[..1]))).unwrap();
        for _ in 0..4 {
            step(&mut g, &Input { pointer: vec2(slots[3].x, p.y), pointer_down: true, ..Input::default() });
        }
        assert_eq!(g.selected.minus(g.hand()), CardSet::EMPTY, "a card played meanwhile does not come back");
    }

    #[test]
    fn combinations_and_cards_are_named_as_the_table_says_them() {
        use crate::i18n::{set_lang, Lang};
        let name = |s: &str| combo_name(classify(set(s)).unwrap());
        let cases = [("10d", "Lẻ 10", "Single 10"), ("7s 7h", "Đôi 7", "Pair of 7s"), ("Js Jc Jd", "Sám J", "Three Js"), ("2s 2c 2d 2h", "Tứ quý 2", "Four 2s"), ("5s 6d 7c 8h 9s", "Sảnh 5–9", "Run 5–9"), ("3s 3c 4d 4h 5s 5c", "3 đôi thông", "3 pairs in a row")];
        for (lang, k) in [(Lang::Vi, 1), (Lang::En, 2)] {
            set_lang(lang);
            for c in cases {
                assert_eq!(name(c.0), [c.1, c.2][k - 1], "{lang:?} {}", c.0);
            }
            assert_eq!(card_name(Card::parse("3s").unwrap()), ["3 bích", "3 of spades"][k - 1]);
            assert_eq!(card_name(Card::parse("Ah").unwrap()), ["A cơ", "A of hearts"][k - 1]);
        }
        set_lang(Lang::En);
    }

    #[test]
    fn the_prompt_says_what_this_turn_asks_for() {
        let line = |g: &TienLen| g.turn_line().map(|l| l.0);
        let mut g = rigged(["3s 4s 9d", "5s 6s", "7s 8s", "10s Js"], None, Rules::BARE);
        until_turn(&mut g);
        assert_eq!(line(&g).as_deref(), Some("Your turn · include the 3 of spades\nInclude the 3 of spades"));
        let mut g = rigged(["3s 4s 9d", "5s 6s", "7s 8s", "10s Js"], Some(0), Rules::BARE);
        until_turn(&mut g);
        assert_eq!(line(&g).as_deref(), Some("Your turn · play anything"));
        let mut g = rigged(["10s 10h 3c", "7s 7h 4d", "5s 6s", "9d 9c Js"], Some(1), Rules::BARE);
        g.table.apply(1, Move::Play(set("7s 7h"))).unwrap();
        g.table.apply(2, Move::Pass).unwrap();
        g.table.apply(3, Move::Play(set("9d 9c"))).unwrap();
        until_turn(&mut g);
        assert_eq!(line(&g).as_deref(), Some("Your turn · beat Pair of 9s\nBeat Pair of 9s"));
        let p = g.geo().pass.center();
        tap(&mut g, p);
        assert_eq!(g.turn_line(), Some(("You passed · wait for a new round\nYou passed".into(), false)));
        let mut g = rigged(["3s", "5s 6s", "7s 8s", "10s Js"], Some(0), Rules::BARE);
        until_turn(&mut g);
        g.act(0, Move::Play(set("3s")));
        idle(&mut g, 2);
        assert_eq!(g.turn_line(), Some((tr(S::TlTurnOut).replace("{}", place_word(1)), false)));
        crate::i18n::set_lang(crate::i18n::Lang::Vi);
        assert_eq!(g.turn_line().map(|l| l.0).as_deref(), Some("Bạn về nhất · chờ ván kết thúc\nBạn về nhất"));
        assert_eq!(put(S::TlTurnOut, place_word(2)), "Bạn về nhì · chờ ván kết thúc\nBạn về nhì");
        crate::i18n::set_lang(crate::i18n::Lang::En);
    }

    #[test]
    fn a_cong_seat_is_not_told_it_passed() {
        let mut g = rigged(["3c 4d 9h", "10s", "6s 7d", "8s Jd"], Some(2), Rules { cong: true, ..Rules::BARE });
        g.table.apply(2, Move::Play(set("6s"))).unwrap();
        g.table.apply(3, Move::Play(set("8s"))).unwrap();
        g.table.apply(0, Move::Pass).unwrap();
        g.table.apply(1, Move::Play(set("10s"))).unwrap();
        assert!(g.table.is_out(0) && g.table.passed[0], "seat 0 is cóng, after passing");
        assert_ne!(g.turn_line().map(|l| l.0).as_deref(), Some(tr(S::TlTurnPassed)));
    }

    #[test]
    fn with_enough_cards_and_no_beat_play_says_so_pass_leads_and_nothing_passes_by_itself() {
        let mut g = rigged(["3c 4d 5h", "7s 7h 9d", "5s 6s", "10s Js"], Some(1), Rules::BARE);
        g.table.apply(1, Move::Play(set("7s 7h"))).unwrap();
        g.table.apply(2, Move::Pass).unwrap();
        g.table.apply(3, Move::Pass).unwrap();
        until_turn(&mut g);
        assert_eq!(g.turn_line().map(|l| l.0).as_deref(), Some(tr(S::TlNothingBeats)));
        assert_eq!(g.play_label(), tr(S::TlCantBeat));
        let geo = g.geo();
        let c = g.controls();
        let at = |r: Rect| c.iter().find(|x| x.0 == r).unwrap();
        assert!(at(geo.pass).2 == Kind::Primary && at(geo.pass).3, "Pass leads");
        assert!(!at(geo.hint).3, "no hint to give");
        assert!(!at(geo.play).3);
        idle(&mut g, (AUTO_BEAT * 30.0) as usize * 3);
        assert!(g.your_turn() && g.table.history.len() == 3, "three cards hold a pair: no auto-pass");
    }

    #[test]
    fn the_combination_slot_names_the_pick_or_says_why_it_cannot_go() {
        let mut g = rigged(["8s 8h 5c 5d 3c", "7s 7h 4d", "5s 6s", "10s Js"], Some(1), Rules::BARE);
        g.table.apply(1, Move::Play(set("7s 7h"))).unwrap();
        g.table.apply(2, Move::Pass).unwrap();
        g.table.apply(3, Move::Pass).unwrap();
        until_turn(&mut g);
        assert_eq!(g.reason(), None);
        g.selected = set("8s 3c");
        assert_eq!(g.reason(), Some(("Not a valid set".into(), true)));
        g.selected = set("5c 5d");
        assert_eq!(g.reason(), Some(("Pair of 5s · must beat Pair of 7s\nThat doesn't beat the table".into(), true)));
        assert_eq!(g.play_label(), "Play Pair of 5s\nPlay");
        assert!(!g.controls().iter().any(|c| c.0 == g.geo().play && c.3), "an illegal pick: Play is grey");
        g.selected = set("8s 8h");
        assert_eq!(g.reason(), Some(("Pair of 8s".into(), false)));
        assert_eq!(g.play_label(), "Play Pair of 8s\nPlay");
        assert!(g.controls().iter().any(|c| c.0 == g.geo().play && c.3));
        g.note = Some((Note::PickFirst, 0.0));
        assert_eq!(g.reason(), Some((tr(S::TlPickFirst).into(), true)), "a refusal first, for a moment");
        g.selected = CardSet::EMPTY;
        g.note = None;
        assert_eq!(g.play_label(), "Play");
        let beaten = |mine: &str, trick: &str| {
            let mut g = rigged([mine, trick, "9c", "9d"], Some(1), Rules::BARE);
            g.table.apply(1, Move::Play(set(trick))).unwrap();
            g.table.apply(2, Move::Pass).unwrap();
            g.table.apply(3, Move::Pass).unwrap();
            until_turn(&mut g);
            g.selected = set(mine);
            g.reason().map(|r| r.0)
        };
        assert_eq!(beaten("2s", "2d").as_deref(), Some("2 of spades · must beat 2 of diamonds\nThat doesn't beat the table"), "same names: the deciding cards");
        assert_eq!(beaten("3c 3d 4c 4d 5c 5d", "4s 4h 5s 5h 6s 6h").as_deref(), Some("5 of diamonds · must beat 6 of hearts\nThat doesn't beat the table"));
        let mut g = rigged(["3s 4s 9d", "5s 6s", "7s 8s", "10s Js"], None, Rules::BARE);
        until_turn(&mut g);
        g.selected = set("4s");
        assert_eq!(g.reason(), Some((tr(S::TlStartLow).into(), true)), "a pick the table refuses says why");
    }

    #[test]
    fn twos_that_would_beat_but_may_not_finish_say_so() {
        let mut g = rigged(["2s", "10c 4d", "9c 3c", "9d 3d"], Some(1), Rules { no_two_finish: true, ..Rules::BARE });
        g.table.apply(1, Move::Play(set("10c"))).unwrap();
        g.table.apply(2, Move::Pass).unwrap();
        g.table.apply(3, Move::Pass).unwrap();
        until_turn(&mut g);
        assert_eq!(g.turn_line().map(|l| l.0).as_deref(), Some(tr(S::TlNoTwoFinish)));
        assert_eq!(g.play_label(), tr(S::TlPlay), "Play does not say it cannot beat: the rule blocks the 2");
        let mut g = rigged(["2s 2c", "10c 10d 10h 4d", "9c 3c", "9d 3d"], Some(1), Rules { no_two_finish: true, ..Rules::BARE });
        g.table.apply(1, Move::Play(set("10c 10d 10h"))).unwrap();
        g.table.apply(2, Move::Pass).unwrap();
        g.table.apply(3, Move::Pass).unwrap();
        until_turn(&mut g);
        assert_eq!(g.turn_line().map(|l| l.0).as_deref(), Some(tr(S::TlNothingBeats)), "a pair of 2s cannot beat a triple, whatever the rule");
    }

    #[test]
    fn a_turn_that_cannot_beat_says_so_while_the_play_still_lands() {
        let mut g = rigged(["3c 4d 5h", "7s 7h 9d", "5s 6s", "10s Js"], Some(1), Rules::BARE);
        g.act(1, Move::Play(set("7s 7h")));
        g.act(2, Move::Pass);
        g.act(3, Move::Pass);
        idle(&mut g, 1);
        assert!(g.busy() && g.table.turn == 0, "the pair is still landing");
        assert_eq!(g.turn_line().map(|l| l.0).as_deref(), Some(tr(S::TlNothingBeats)));
    }

    #[test]
    fn a_press_begun_inside_the_guard_on_slow_frames_is_dropped() {
        let mut g = rigged(["3s 4s 9d", "5s 6s", "7s 8s", "10s Js"], Some(0), Rules::BARE);
        idle(&mut g, 1);
        assert!(g.your_turn() && g.table.trick.is_none(), "leading: Pass stays grey the whole time");
        crate::common::set_real_dt(0.1);
        idle(&mut g, 1);
        let p = g.geo().pass.center();
        hold(&mut g, p, true);
        for _ in 0..2 {
            hold(&mut g, p, false);
        }
        assert!(g.taps.held_for() > 0.19, "the press is timed on the guard's clock: {}", g.taps.held_for());
        g.update(1.0 / 30.0, &Input { pointer: p, ..Input::default() });
        crate::common::set_real_dt(0.0);
        assert_eq!(g.note.map(|n| n.0), None, "down 0.2 s into the turn, let go at 0.5 s: dropped, so no 'you lead' note");
    }

    #[test]
    fn a_pick_made_ahead_leaves_a_phone_s_prompt_to_the_bot_s_turn() {
        let mut g = game_in(1, vec2(360.0, 640.0), Insets::default());
        after_deal(&mut g);
        g.table = Table::new([set("8s 8h 3c"), set("7s 7h 4d"), set("5s 6s"), set("10s Js")], Some(1), Rules::BARE);
        g.phase = Phase::Play;
        g.table.apply(1, Move::Play(set("7s 7h"))).unwrap();
        assert_eq!(g.lay.combo, g.lay.prompt, "a phone: the slot shares the prompt row");
        g.selected = set("8s 8h");
        assert_eq!(g.prompt_reason(), None, "seat 2's turn: the prompt still says who is thinking");
        g.selected = set("8s 3c");
        assert!(g.prompt_reason().is_some_and(|r| r.1), "a problem still shows");
        g.table.apply(2, Move::Pass).unwrap();
        g.table.apply(3, Move::Pass).unwrap();
        g.selected = set("8s 8h");
        assert_eq!(g.prompt_reason(), Some(("Pair of 8s".into(), false)), "the player's own turn: the pick's name");
    }

    #[test]
    fn the_turn_that_arrives_knows_at_once_that_nothing_beats() {
        let mut g = rigged(["3c 4d 5h", "7s 7h 9d", "5s 6s", "10s Js"], Some(1), Rules::BARE);
        for _ in 0..2000 {
            idle(&mut g, 1);
            if g.table.turn == 0 {
                assert_eq!(g.turn_line().map(|l| l.0).as_deref(), Some(tr(S::TlNothingBeats)), "the frame the turn arrives");
                return;
            }
        }
        panic!("the turn never came");
    }

    #[test]
    fn the_tap_guard_counts_real_time_when_frames_are_slow() {
        let mut g = beaten_five(true);
        while !g.your_turn() {
            idle(&mut g, 1);
        }
        crate::common::set_real_dt(0.1);
        idle(&mut g, 5);
        crate::common::set_real_dt(0.0);
        assert!(g.can_act(), "five frames of 100 ms (the first restarts the clock) pass the 350 ms guard");
    }

    #[test]
    fn a_tap_in_the_first_350_ms_of_a_turn_is_ignored() {
        let fresh = || {
            let mut g = beaten_five(true);
            while !g.your_turn() {
                idle(&mut g, 1);
            }
            g
        };
        let mut g = fresh();
        let p = g.geo().pass.center();
        let pass_lit = |g: &TienLen| g.controls().iter().any(|c| c.0 == g.geo().pass && c.3);
        assert!(!pass_lit(&g), "Pass stays grey while the guard runs");
        tap(&mut g, p);
        assert_eq!(g.table.turn, 0, "too soon: the tap is dropped");
        idle(&mut g, (TAP_GUARD * 30.0) as usize);
        assert!(pass_lit(&g));
        tap(&mut g, p);
        assert_ne!(g.table.turn, 0, "after 350 ms a tap passes");
        let mut g = fresh();
        hold(&mut g, p, true);
        for _ in 0..(TAP_GUARD * 30.0) as usize + 4 {
            hold(&mut g, p, false);
        }
        g.update(1.0 / 30.0, &Input { pointer: p, ..Input::default() });
        assert_eq!(g.table.turn, 0, "a press begun too soon and let go after the guard is dropped");
        tap(&mut g, p);
        assert_ne!(g.table.turn, 0, "a fresh tap then passes");
    }

    fn turn_lines() -> Vec<String> {
        let combo = |s: &str| classify(set(s)).unwrap();
        let long = ["3s 3c 4d 4h 5s 5c 6d 6h", "10s 10c", "10s Jd Qc Kh As"].map(combo);
        let mut out: Vec<String> = [S::TlPickFirst, S::TlNothingBeats, S::TlKeepCards, S::TlPlayedForYou, S::TlNotCombo, S::TlNoBeat, S::TlStartLow, S::TlCantPass, S::TlNoTwoFinish, S::TlWait, S::TlBombHint, S::TlHoldCombos, S::TlYourLead, S::TlTurnPassed].map(|s| tr(s).to_string()).to_vec();
        out.push(tr(S::TlTurnMust).replace("{}", &card_name(Card::parse("3d").unwrap())));
        out.extend((1..=4).map(|p| tr(S::TlTurnOut).replace("{}", place_word(p))));
        for a in long {
            out.push(tr(S::TlTurnBeat).replace("{}", &combo_name(a)));
            out.extend(long.map(|b| must_beat(b, a)));
        }
        out.push(must_beat(combo("10s 10c 10d 10h"), combo("2s 2c 2d 2h")));
        out.push(must_beat(combo("10c"), combo("10d")));
        out
    }

    #[test]
    fn the_combination_slot_s_lines_fit_it_on_one_line_where_it_has_its_own_row() {
        use crate::common::tests::font_width;
        use crate::i18n::{set_lang, Lang};
        for lang in [Lang::En, Lang::Vi] {
            set_lang(lang);
            for (size, inset) in crate::table::tests::windows() {
                for online in [false, true] {
                    let l = table::layout(table::Kind::TienLen { players: 4, online }, size, inset);
                    if l.combo == l.prompt {
                        continue;
                    }
                    for s in turn_lines() {
                        assert!(s.split('\n').any(|f| font_width(f, kit::FLOOR) <= l.combo.w - 16.0), "{lang:?} {size} online {online}: {s:?} is cut in {:?}", l.combo);
                    }
                }
            }
        }
        set_lang(Lang::En);
    }

    #[test]
    fn the_stake_line_fits_its_zone_at_every_size_in_both_languages() {
        use crate::common::tests::font_width;
        use crate::i18n::{set_lang, Lang};
        for lang in [Lang::En, Lang::Vi] {
            set_lang(lang);
            let (n, coins) = (kit::num(50, false), tr(S::TlCoins));
            let lines = [tr(S::TlPracticeTable).to_string(), tr(S::TlNoStake).to_string(), format!("{}: {n} {coins}\n{n} {coins}", tr(S::TlStakeThisHand))];
            let notched = Insets { top: 0.0, right: 47.0, bottom: 21.0, left: 47.0 };
            let more = [(vec2(740.0, 300.0), Insets::default()), (vec2(812.0, 330.0), notched), (vec2(568.0, 320.0), Insets::default()), (vec2(667.0, 375.0), Insets::default()), (vec2(812.0, 375.0), notched), (vec2(320.0, 460.0), Insets::default()), (vec2(844.0, 340.0), Insets::default())];
            for (size, inset) in crate::table::tests::windows().into_iter().chain(more) {
                for players in 2..=4 {
                    let l = table::layout(table::Kind::TienLen { players, online: true }, size, inset);
                    let fits = |s: &str| font_width(s, crate::ui::size::LABEL) <= l.stake.w;
                    for s in &lines {
                        let long = s.split('\n').next().unwrap_or_default();
                        let two = l.stake.h >= 26.0 && online::halves(long).is_some_and(|(a, b)| fits(a) && fits(b));
                        assert!(l.stake.h >= 16.0 && (fits(long) || two || s.split('\n').any(fits)), "{lang:?} {size} {players}: {s:?} in {:?}", l.stake);
                    }
                }
            }
        }
        set_lang(Lang::En);
    }

    #[test]
    fn a_hard_bot_spreads_its_search_over_updates() {
        // VOLT (seat 2) is Hard in the masters room: some of its turns must
        // take several updates of HARD_STEP imagined deals each.
        let mut g = game(3);
        g.room = 2;
        let mut longest = 0;
        let mut updates = 0;
        while g.status == Status::Running {
            if g.your_turn() {
                let m = hinted(&g.table);
                g.act(0, m);
                continue;
            }
            let hard_thinking = g.table.turn == 2 && g.phase == Phase::Play && !g.busy();
            step(&mut g, &Input::default());
            if hard_thinking && g.search.is_some() {
                updates += 1;
                longest = longest.max(updates);
            } else {
                updates = 0;
            }
        }
        assert!(longest > 3, "the search took at most {longest} updates");
    }
}

