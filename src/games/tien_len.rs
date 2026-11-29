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
//! 20 for every round they win and 50 for every chop. How it ends: when the
//! player's place is decided; 1st is a win, any other place a loss.
//!
//! Look: a night table under neon, cards with dark glass faces and suits in
//! four colours, a lattice back, and three robot players of our own. Card
//! games here are for fun: nothing is wagered, no chips.

use super::{ArcadeGame, Input, Stat, Status, TouchControls};
use crate::art::{self, ease_back, ease_out, hash, hex, mix, smooth, tint, Frame};
use crate::common::*;
use crate::i18n::{tr, S};
use crate::sound::{self, Sfx};
use cards::bot::{self, HardSearch, Level};
use cards::tien_len::{Move, Refusal, Rules, Table, SEATS};
use cards::{Card, CardSet, Rng, Suit};
use macroquad::prelude::*;
use std::fmt::Write;

mod online;
pub use online::open_online;
pub(crate) use online::error_text;

// --- Rules of this game in the arcade --------------------------------------

/// Points for finishing 1st to 4th.
pub const PLACE_POINTS: [u32; 4] = [300, 150, 60, 0];
/// Points for winning a round (everyone else passed).
pub const ROUND_POINTS: u32 = 20;
/// Points for chopping (beating a 2 or a bomb with a bomb).
pub const CHOP_POINTS: u32 = 50;

/// The bots' names, by seat (seat 0 is the player). Play goes 0, 1, 2, 3:
/// from the player to the right, the top, the left (counter-clockwise).
const NAMES: [&str; SEATS] = ["", "ECHO", "VOLT", "BIT"];

/// A room the player picks before each hand: who sits at the table and how
/// much the hand's points are multiplied by. The last room, online, is
/// shown locked until the server runs tables.
struct Room {
    name: S,
    levels: [Level; SEATS],
    mult: u32,
    color: Color,
}

const ROOMS: [Room; 3] = [
    Room { name: S::TlRoomBeginner, levels: [Level::Normal, Level::Easy, Level::Normal, Level::Easy], mult: 1, color: hex(0x7dff7a) },
    Room { name: S::TlRoomStandard, levels: [Level::Normal, Level::Normal, Level::Hard, Level::Easy], mult: 2, color: hex(0x2de2c8) },
    Room { name: S::TlRoomMasters, levels: [Level::Normal, Level::Hard, Level::Hard, Level::Normal], mult: 3, color: hex(0xff4fd8) },
];
/// Room cards drawn: the three bot rooms and the locked online one.
const ROOM_CARDS: usize = ROOMS.len() + 1;
/// Where the last room picked is kept.
const ROOM_KEY: &str = "tien_len.room";

/// The room cards' rectangles in the field. The middle of the field falls
/// between two cards in both orientations, so a stray tap there (the
/// browser check's first tap wakes audio there) picks no room.
fn room_rects(portrait: bool) -> [Rect; ROOM_CARDS] {
    std::array::from_fn(|i| {
        if portrait {
            Rect::new(20.0, [110.0, 270.0, 450.0, 610.0][i], 380.0, 150.0)
        } else {
            Rect::new(30.0 + i as f32 * 240.0, 120.0, 220.0, 320.0)
        }
    })
}

// --- Timing ----------------------------------------------------------------

/// Between two dealt cards, and the flight of one.
const DEAL_STEP: f32 = 0.032;
const FLY: f32 = 0.3;
/// How long the deal lasts, the last card's flight included.
const DEAL_TIME: f32 = DEAL_STEP * 52.0 + FLY;
/// A bot's pause before it passes, and before it plays.
const THINK_PASS: f32 = 0.4;
const THINK: f32 = 0.62;
/// The pile sliding to the winner of a round.
const SWEEP: f32 = 0.55;
/// Imagined deals a Hard bot plays per update (one is up to 21 bot choices).
const HARD_STEP: usize = 2;

// --- Field sizes -----------------------------------------------------------

const LAND: Vec2 = Vec2::new(1000.0, 520.0);
const PORT: Vec2 = Vec2::new(420.0, 860.0);
/// Card proportions: height over width.
const CARD_RATIO: f32 = 1.43;
/// How far a picked card rises, as a share of its width.
const LIFT: f32 = 0.26;

// --- Palette ---------------------------------------------------------------

const FELT_TOP: Color = hex(0x0b1733);
const FELT_BOTTOM: Color = hex(0x050817);
/// The hub's teal, which the reserved card used before the game came.
const RAIL: Color = crate::ui::ink::TEAL;
const FACE_TOP: Color = hex(0x1d2554);
const FACE_BOTTOM: Color = hex(0x0c1030);
const BACK_TOP: Color = hex(0x2c1060);
const BACK_BOTTOM: Color = hex(0x13072b);
const BACK_LINE: Color = hex(0x2de2c8);
const BACK_STAR: Color = hex(0xff4fd8);
const SPADE: Color = hex(0x45d8ff);
const CLUB: Color = hex(0x8dff62);
const DIAMOND: Color = hex(0xffb230);
const HEART: Color = hex(0xff5aa5);
const GOLD: Color = hex(0xffd23f);
const INK: Color = hex(0x07061a);
const BOT_COLORS: [Color; SEATS] = [hex(0x2de2c8), hex(0xff9a3c), hex(0xc06bff), hex(0x7dff7a)];

fn suit_color(s: Suit) -> Color {
    match s {
        Suit::Spades => SPADE,
        Suit::Clubs => CLUB,
        Suit::Diamonds => DIAMOND,
        Suit::Hearts => HEART,
    }
}

fn level_name(l: Level) -> &'static str {
    tr(match l {
        Level::Easy => S::TlEasy,
        Level::Normal => S::TlNormal,
        Level::Hard => S::TlHard,
    })
}

fn place_name(place: u8) -> &'static str {
    tr([S::TlFirst, S::TlSecond, S::TlThird, S::TlFourth][(place.clamp(1, 4) - 1) as usize])
}

fn mix_f(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t.clamp(0.0, 1.0)
}

// --- Text --------------------------------------------------------------------

/// The only sizes this game rasterises text at, in field units. Every size
/// rasterised fills the shared font atlas with a whole alphabet (and
/// `text_width` rasterises too), and at a phone's small field scale a
/// dozen sizes overflowed the GPU's texture limit; so all text is drawn
/// from the nearest of these and scaled.
const RASTER: [f32; 4] = [12.0, 16.0, 22.0, 32.0];

fn rest_of(size: f32) -> f32 {
    RASTER.iter().copied().min_by(|a, b| (size / a).ln().abs().total_cmp(&(size / b).ln().abs())).unwrap_or(16.0)
}

fn width(s: &str, size: f32) -> f32 {
    let r = rest_of(size);
    text_width(s, r) * size / r
}

fn put_center(s: &str, cx: f32, y: f32, size: f32, color: Color) {
    text_scaled(s, cx, y, size, rest_of(size), color);
}

/// Centred text whose size changes from frame to frame (a pop, a card in
/// flight): rasterised at the one size `rest`, whatever its size now.
fn put_moving(s: &str, cx: f32, y: f32, size: f32, rest: f32, color: Color) {
    text_scaled(s, cx, y, size, rest_of(rest), color);
}

fn put(s: &str, x: f32, y: f32, size: f32, color: Color) {
    put_center(s, x + width(s, size) / 2.0, y, size, color);
}

/// Centred, with a dark drop shadow.
fn put_pop(s: &str, cx: f32, y: f32, size: f32, color: Color) {
    let d = (size * 0.07).max(1.0);
    put_center(s, cx + d, y + d, size, alpha(INK, color.a * 0.85));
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
    OnlineSoon,
    /// Online: the turn timed out and a bot played for this player.
    PlayedForYou,
}

/// Something worth a big word over the table.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Banner {
    Chop(u8),
    Instant(u8),
    /// Auto-finish: the seat's cards cannot be beaten ("Về!").
    Home(u8),
}

/// The pause before an auto-finish play, with its banner up (seconds).
pub(super) const AUTO_BEAT: f32 = 0.8;

/// A play on the pile: its cards with where each flew from, who played it,
/// and how long ago.
#[derive(Clone, Debug)]
struct Played {
    cards: Vec<(Card, Vec2)>,
    seat: u8,
    age: f32,
}

/// Where everything sits, for one orientation.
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
}

fn geo(portrait: bool) -> Geo {
    if portrait {
        Geo {
            size: PORT,
            card_w: 64.0,
            pile_w: 58.0,
            back_w: 26.0,
            pile: vec2(210.0, 392.0),
            avatar: [vec2(210.0, 744.0), vec2(368.0, 210.0), vec2(150.0, 62.0), vec2(52.0, 210.0)],
            fan: [vec2(210.0, 744.0), vec2(368.0, 312.0), vec2(266.0, 60.0), vec2(52.0, 312.0)],
            note_y: 540.0,
            pass: Rect::new(14.0, 560.0, 122.0, 58.0),
            hint: Rect::new(149.0, 560.0, 122.0, 58.0),
            play: Rect::new(284.0, 560.0, 122.0, 58.0),
        }
    } else {
        Geo {
            size: LAND,
            card_w: 78.0,
            pile_w: 68.0,
            back_w: 30.0,
            pile: vec2(500.0, 222.0),
            avatar: [vec2(390.0, 450.0), vec2(920.0, 166.0), vec2(436.0, 52.0), vec2(80.0, 166.0)],
            fan: [vec2(390.0, 450.0), vec2(920.0, 268.0), vec2(552.0, 50.0), vec2(80.0, 268.0)],
            note_y: 352.0,
            play: Rect::new(780.0, 364.0, 200.0, 70.0),
            pass: Rect::new(780.0, 442.0, 96.0, 70.0),
            hint: Rect::new(884.0, 442.0, 96.0, 70.0),
        }
    }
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
    fx: Fx,
    /// At an online table (or in its lobby); `None` for the offline game.
    online: Option<online::Online>,
}

impl Default for TienLen {
    fn default() -> Self {
        Self::new()
    }
}

impl TienLen {
    pub fn new() -> Self {
        let mut g = TienLen {
            portrait: false,
            table: Table::new([CardSet::EMPTY; SEATS], Some(0), Rules { instant_wins: false, play_on: false }),
            rng: Rng::new(0),
            room: (store_get(ROOM_KEY).max(0) as usize).min(ROOMS.len() - 1),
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
            fx: Fx::default(),
            online: None,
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
        self.fx.clear();
    }

    fn geo(&self) -> Geo {
        geo(self.portrait)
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
        self.room = room.min(ROOMS.len() - 1);
        store_set(ROOM_KEY, self.room as i32);
        self.phase = Phase::Deal;
        self.phase_age = 0.0;
        sound::play(Sfx::Select);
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
        if input.pointer_pressed {
            match room_rects(self.portrait).iter().position(|r| r.contains(input.pointer)) {
                Some(i) if i < ROOMS.len() => self.enter(i),
                Some(_) if online::available() => self.enter_online(),
                Some(_) => {
                    self.note = Some((Note::OnlineSoon, 0.0));
                    sound::play(Sfx::Back);
                }
                None => {}
            }
        }
    }

    fn hand(&self) -> CardSet {
        self.table.hands[0]
    }

    /// Centres of the player's cards, lowest first: one row, or two rows in
    /// portrait when there are more than seven.
    fn slots(&self, n: usize) -> Vec<Vec2> {
        let g = self.geo();
        let w = g.card_w;
        let h = w * CARD_RATIO;
        let mut out = Vec::with_capacity(n);
        if self.portrait {
            let rows = if n > 7 { 2 } else { 1 };
            let per = n.div_ceil(rows).max(1);
            for i in 0..n {
                let (row, col) = (i / per, i % per);
                let in_row = if row + 1 == rows { n - per * row } else { per };
                let step = if in_row > 1 { ((g.size.x - 28.0 - w) / (in_row - 1) as f32).min(w * 1.08) } else { 0.0 };
                let span = step * (in_row.max(1) - 1) as f32;
                let y = if rows == 2 { 700.0 + row as f32 * (h + 2.0) } else { 744.0 };
                out.push(vec2(g.size.x / 2.0 - span / 2.0 + col as f32 * step, y));
            }
        } else {
            let room = 720.0 - w;
            let step = if n > 1 { (room / (n - 1) as f32).min(w * 0.82) } else { 0.0 };
            let span = step * n.saturating_sub(1) as f32;
            for i in 0..n {
                out.push(vec2(390.0 - span / 2.0 + i as f32 * step, g.size.y - h / 2.0 - 14.0));
            }
        }
        out
    }

    /// Centres of `n` cards on the pile.
    fn pile_slots(&self, n: usize) -> Vec<Vec2> {
        let g = self.geo();
        let room = if self.portrait { g.size.x - 150.0 } else { 640.0 };
        let step = if n > 1 { (room / (n - 1) as f32).min(g.pile_w * 0.62) } else { 0.0 };
        let span = step * n.saturating_sub(1) as f32;
        (0..n).map(|i| g.pile + vec2(-span / 2.0 + i as f32 * step, 0.0)).collect()
    }

    /// The card under a point in the field, by index into the hand.
    fn card_at(&self, p: Vec2) -> Option<usize> {
        let hand: Vec<Card> = self.hand().iter().collect();
        let slots = self.slots(hand.len());
        let w = self.geo().card_w;
        let h = w * CARD_RATIO;
        // The last drawn is on top.
        (0..hand.len()).rev().find(|&i| {
            let c = slots[i] - vec2(0.0, self.lift(hand[i]));
            Rect::new(c.x - w / 2.0, c.y - h / 2.0, w, h).contains(p)
        })
    }

    fn lift(&self, c: Card) -> f32 {
        if self.selected.contains(c) {
            self.geo().card_w * LIFT
        } else {
            0.0
        }
    }

    /// True while cards are still flying or the pile is being swept.
    fn busy(&self) -> bool {
        self.sweep.is_some() || self.pile.last().is_some_and(|p| p.age < FLY)
    }

    fn your_turn(&self) -> bool {
        self.phase == Phase::Play && self.table.turn == 0 && !self.table.is_over() && !self.busy() && !self.online_waiting()
    }

    // --- Moves -------------------------------------------------------------

    /// Makes a move for `seat`; refused moves by the player leave a note.
    fn act(&mut self, seat: u8, mv: Move) {
        let froms: Vec<(Card, Vec2)> = match mv {
            Move::Play(cards) if seat == 0 => {
                let hand: Vec<Card> = self.hand().iter().collect();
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
                    self.note = Some((Note::Refused(r), 0.0));
                    self.wobble = 0.45;
                    sound::play(Sfx::Hit);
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
            Move::Play(_) => {
                self.pile.push(Played { cards: froms, seat, age: 0.0 });
                if seat == 0 {
                    self.cursor = self.cursor.min(self.hand().len().saturating_sub(1));
                    sound::play(Sfx::Shoot);
                } else {
                    sound::play_with(Sfx::Shoot, 0.55, 1.35);
                }
            }
            Move::Pass => sound::play_with(Sfx::Move, 0.6, 0.8),
        }
        let pile = self.geo().pile;
        if out.chop {
            let col = BOT_COLORS[seat as usize];
            self.banner = Some((Banner::Chop(seat), 0.0));
            self.fx.shake(7.0);
            self.fx.flash(col, 0.35);
            self.fx.explosion(pile, col, 30.0);
            if seat == 0 {
                self.chops += 1;
                self.score += CHOP_POINTS * self.mult();
                self.fx.popup(pile - vec2(0.0, 60.0), format!("+{}", CHOP_POINTS * self.mult()), GOLD);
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
                self.fx.popup(pile + vec2(0.0, self.geo().pile_w * 1.25), format!("+{}", ROUND_POINTS * self.mult()), RAIL);
            }
        }
        self.check_end();
    }

    /// Ends the game once the player's place is known: the bots play the
    /// rest of the hand out at once, for the full ranking.
    fn check_end(&mut self) {
        if self.phase == Phase::Over || (self.table.place(0).is_none() && !self.table.is_over()) {
            return;
        }
        let mut guard = 0;
        while !self.table.is_over() && guard < 400 {
            let s = self.table.turn;
            let m = bot::choose(&self.table, s, Level::Normal, &mut self.rng);
            if let Ok(out) = self.table.apply(s, m) {
                if out.finished.is_some() {
                    self.out_at[s as usize] = self.clock;
                }
            }
            guard += 1;
        }
        let place = self.table.place(0).unwrap_or(4);
        self.score += PLACE_POINTS[(place - 1) as usize] * self.mult();
        self.status = if place == 1 { Status::Won } else { Status::Lost };
        self.phase = Phase::Over;
        self.phase_age = 0.0;
        if place == 1 {
            self.fx.flash(GOLD, 0.5);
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
                    self.banner = Some((Banner::Home(0), 0.0));
                    sound::play(Sfx::Bonus);
                }
                (play, 0.0)
            }
        };
        let touched = input.pointer_pressed || input.action_pressed || input.dx != self.last_dx || input.dy != self.last_dy;
        if play.is_some() && touched {
            self.auto = Some((key, None, 0.0));
            self.banner = None;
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
            self.note = Some((Note::PickFirst, 0.0));
            self.wobble = 0.3;
            sound::play(Sfx::Hit);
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

    /// Picks the cards of the suggested move (or nothing, for a pass).
    fn hint(&mut self) {
        if !self.your_turn() {
            return;
        }
        match self.suggestion() {
            Move::Play(p) => self.selected = p,
            Move::Pass => {
                self.selected = CardSet::EMPTY;
                // The hint may pass to keep a pair or a 2 although a play
                // would beat the table: say which.
                let can_play = self.table.legal_moves(0).iter().any(|m| matches!(m, Move::Play(_)));
                self.note = Some((if can_play { Note::KeepCards } else { Note::NothingBeats }, 0.0));
            }
        }
        sound::play(Sfx::Select);
    }

    fn toggle(&mut self, i: usize) {
        if let Some(c) = self.hand().iter().nth(i) {
            self.selected = if self.selected.contains(c) { self.selected.without(c) } else { self.selected.with(c) };
            sound::play_with(Sfx::Move, 0.7, if self.selected.contains(c) { 1.3 } else { 1.0 });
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
        if input.pointer_pressed {
            let g = self.geo();
            let p = input.pointer;
            if g.play.contains(p) {
                self.play_selection();
            } else if g.pass.contains(p) {
                self.pass();
            } else if g.hint.contains(p) {
                self.hint();
            } else if let Some(i) = self.card_at(p) {
                self.keyboard = false;
                self.cursor = i;
                self.toggle(i);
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

/// A suit mark centred at (x, y), `s` about half its height, in a frame.
fn suit_mark(f: &Frame, x: f32, y: f32, s: f32, suit: Suit, c: Color) {
    match suit {
        Suit::Hearts => {
            f.disc(x - 0.5 * s, y - 0.3 * s, 0.56 * s, c);
            f.disc(x + 0.5 * s, y - 0.3 * s, 0.56 * s, c);
            f.tri((x - 1.04 * s, y - 0.12 * s), (x + 1.04 * s, y - 0.12 * s), (x, y + 1.0 * s), c);
        }
        Suit::Diamonds => {
            f.quad((x, y - 1.1 * s), (x + 0.78 * s, y), (x, y + 1.1 * s), (x - 0.78 * s, y), c);
        }
        Suit::Spades => {
            f.tri((x - 1.02 * s, y + 0.22 * s), (x + 1.02 * s, y + 0.22 * s), (x, y - 1.05 * s), c);
            f.disc(x - 0.5 * s, y + 0.25 * s, 0.53 * s, c);
            f.disc(x + 0.5 * s, y + 0.25 * s, 0.53 * s, c);
            f.tri((x, y + 0.3 * s), (x + 0.42 * s, y + 1.05 * s), (x - 0.42 * s, y + 1.05 * s), c);
        }
        Suit::Clubs => {
            f.disc(x, y - 0.48 * s, 0.47 * s, c);
            f.disc(x - 0.52 * s, y + 0.2 * s, 0.47 * s, c);
            f.disc(x + 0.52 * s, y + 0.2 * s, 0.47 * s, c);
            f.tri((x, y + 0.05 * s), (x + 0.42 * s, y + 1.05 * s), (x - 0.42 * s, y + 1.05 * s), c);
        }
    }
}

/// How a card is drawn.
#[derive(Clone, Copy)]
struct Look {
    /// 0 plain, 1 picked: a bright rim and a glow.
    lit: f32,
    /// 0 bright, 1 sunk into the table.
    dim: f32,
    /// A gold ring: this card must be in the play.
    mark: bool,
    /// The keyboard cursor points at it.
    cursor: bool,
    alpha: f32,
}

const PLAIN: Look = Look {
    lit: 0.0,
    dim: 0.0,
    mark: false,
    cursor: false,
    alpha: 1.0,
};

/// A card face, upright, centred at `c`, `w` wide. Local units are a card
/// 64 wide and 92 tall.
fn draw_face(c: Vec2, w: f32, card: Card, look: Look, t: f32) {
    let k = w / 64.0;
    let f = Frame::new(c, 0.0, k);
    let a = look.alpha;
    let fade = |col: Color| alpha(col, col.a * a);
    let suit = card.suit();
    let sc = mix(suit_color(suit), FACE_BOTTOM, look.dim * 0.55);
    if look.lit > 0.0 {
        f.glow(0.0, 0.0, 62.0, fade(alpha(sc, 0.3 * look.lit)));
    }
    if look.mark {
        let pulse = 0.6 + 0.4 * (t * 6.0).sin();
        f.rrect(-36.0, -50.0, 72.0, 100.0, 11.0, fade(alpha(GOLD, 0.7 * pulse)));
    }
    f.rrect(-32.0, -43.0, 64.0, 92.0, 8.0, fade(alpha(INK, 0.55)));
    let rim = mix(mix(sc, INK, 0.5), tint(sc, 0.3), look.lit);
    f.rrect(-32.0, -46.0, 64.0, 92.0, 8.0, fade(rim));
    let top = mix(mix(FACE_TOP, sc, 0.05 + 0.1 * look.lit), INK, look.dim * 0.5);
    let bottom = mix(FACE_BOTTOM, INK, look.dim * 0.5);
    f.rrect_v(-30.0, -44.0, 60.0, 88.0, 6.5, fade(top), fade(bottom));
    // A thin inner line in the suit's colour.
    f.rrect(-26.0, -40.0, 52.0, 80.0, 4.0, fade(alpha(sc, 0.22)));
    f.rrect_v(-25.0, -39.0, 50.0, 78.0, 3.5, fade(mix(top, INK, 0.1)), fade(bottom));
    f.rect(-22.0, -42.5, 44.0, 1.2, fade(alpha(pal::WHITE, 0.16)));

    // Corner: rank, and the suit under it; the suit again bottom right.
    let rank = card.rank();
    let label = rank.label();
    let em = if label.len() > 1 { 19.0 } else { 22.0 };
    let corner = f.p(-18.5, -24.5);
    put_moving(label, corner.x, corner.y, em * k, 22.0, fade(tint(sc, 0.15)));
    suit_mark(&f, -21.0, -12.0, 5.2, suit, fade(sc));
    suit_mark(&f, 21.0, 34.0, 4.6, suit, fade(alpha(sc, 0.8)));

    // Centre: a large mark for 3 to 10, an emblem for J, Q, K, A and 2.
    let (cx, cy) = (5.0, 10.0);
    match rank.0 {
        8 => {
            // J: a lightning bolt.
            f.quad((cx - 4.0, cy - 20.0), (cx + 9.0, cy - 20.0), (cx + 1.0, cy - 2.0), (cx - 9.0, cy - 2.0), fade(sc));
            f.quad((cx - 1.0, cy - 4.0), (cx + 10.0, cy - 4.0), (cx - 6.0, cy + 20.0), (cx - 3.0, cy + 2.0), fade(sc));
            suit_mark(&f, cx + 11.0, cy + 15.0, 4.5, suit, fade(tint(sc, 0.4)));
        }
        9 => {
            // Q: a crescent moon holding a star.
            f.disc(cx, cy, 15.0, fade(sc));
            f.disc(cx + 6.5, cy - 4.0, 13.0, fade(mix(top, INK, 0.1)));
            f.star(cx + 7.0, cy - 3.0, 6.5, 2.6, 5, t * 0.5, fade(tint(sc, 0.5)));
            suit_mark(&f, cx - 7.0, cy + 19.0, 4.0, suit, fade(tint(sc, 0.4)));
        }
        10 => {
            // K: a crown of three points.
            f.rect(cx - 15.0, cy + 2.0, 30.0, 8.0, fade(sc));
            f.tri((cx - 15.0, cy + 3.0), (cx - 7.0, cy + 3.0), (cx - 15.0, cy - 13.0), fade(sc));
            f.tri((cx - 8.0, cy + 3.0), (cx + 8.0, cy + 3.0), (cx, cy - 17.0), fade(sc));
            f.tri((cx + 7.0, cy + 3.0), (cx + 15.0, cy + 3.0), (cx + 15.0, cy - 13.0), fade(sc));
            f.disc(cx, cy - 18.0, 2.4, fade(tint(sc, 0.6)));
            suit_mark(&f, cx, cy + 20.0, 4.5, suit, fade(tint(sc, 0.4)));
        }
        11 => {
            // A: the mark inside an orbit, a moon going round.
            f.ring(cx, cy, 17.0, 1.6, fade(alpha(sc, 0.7)));
            suit_mark(&f, cx, cy, 10.0, suit, fade(sc));
            let a0 = t * 1.2;
            f.disc(cx + 17.0 * a0.cos(), cy + 17.0 * a0.sin(), 2.6, fade(tint(sc, 0.6)));
        }
        12 => {
            // 2, the strongest card: the mark in two golden rings, a chevron.
            f.ring(cx, cy + 2.0, 17.5, 1.4, fade(alpha(GOLD, 0.8)));
            f.ring(cx, cy + 2.0, 13.5, 1.0, fade(alpha(GOLD, 0.45)));
            suit_mark(&f, cx, cy + 3.0, 8.5, suit, fade(sc));
            f.tri((cx - 9.0, cy - 13.0), (cx + 9.0, cy - 13.0), (cx, cy - 21.0), fade(GOLD));
        }
        _ => {
            suit_mark(&f, cx, cy, 13.0, suit, fade(sc));
            suit_mark(&f, cx - 3.0, cy - 4.0, 4.0, suit, fade(alpha(tint(sc, 0.6), 0.5)));
        }
    }
    if look.cursor {
        f.tri((-8.0, 56.0), (8.0, 56.0), (0.0, 48.0), fade(pal::WHITE));
    }
}

/// A card back, `w` wide, turned by `angle`: a lattice of neon diamonds
/// round a four-point star in a ring.
fn draw_back(c: Vec2, w: f32, angle: f32) {
    let f = Frame::new(c, angle, w / 64.0);
    f.rrect(-32.0, -43.0, 64.0, 92.0, 8.0, alpha(INK, 0.5));
    f.rrect(-32.0, -46.0, 64.0, 92.0, 8.0, mix(BACK_LINE, INK, 0.45));
    f.rrect_v(-30.0, -44.0, 60.0, 88.0, 6.5, BACK_TOP, BACK_BOTTOM);
    for row in 0..7 {
        for col in 0..5 {
            let x = -20.0 + col as f32 * 10.0 + if row % 2 == 1 { 5.0 } else { 0.0 };
            if x > 24.0 {
                continue;
            }
            let y = -33.0 + row as f32 * 11.0;
            f.quad((x, y - 3.5), (x + 3.0, y), (x, y + 3.5), (x - 3.0, y), alpha(BACK_LINE, 0.22));
        }
    }
    f.disc(0.0, 0.0, 14.0, BACK_BOTTOM);
    f.ring(0.0, 0.0, 14.0, 1.6, alpha(BACK_LINE, 0.8));
    f.star(0.0, 0.0, 9.0, 3.0, 4, 0.0, BACK_STAR);
    f.rect(-24.0, -41.0, 48.0, 1.5, alpha(pal::WHITE, 0.12));
}

/// A robot face for a bot seat, `r` about its radius.
fn draw_avatar(c: Vec2, r: f32, seat: u8, t: f32, lit: bool) {
    let col = BOT_COLORS[seat as usize];
    let f = Frame::new(c + vec2(0.0, (t * 2.2 + seat as f32).sin() * 1.5), 0.0, r / 30.0);
    if lit {
        art::glow(c, r * 2.1, alpha(col, 0.35));
    }
    let open = 1.0 - 0.85 * ((t * 0.9 + seat as f32 * 1.7).fract() > 0.95) as u8 as f32;
    match seat {
        1 => {
            // ECHO: a round head with two dish ears.
            f.disc(-27.0, 0.0, 8.0, INK);
            f.disc(27.0, 0.0, 8.0, INK);
            f.disc(-27.0, 0.0, 6.5, shade(col, 0.7));
            f.disc(27.0, 0.0, 6.5, shade(col, 0.7));
            f.disc(0.0, 0.0, 26.0, INK);
            f.disc(0.0, 0.0, 24.0, mix(col, INK, 0.35));
            f.disc(-6.0, -8.0, 9.0, alpha(tint(col, 0.5), 0.4));
            f.rrect(-17.0, -9.0, 34.0, 15.0, 7.0, INK);
            f.ellipse(-7.0, -1.5, 3.5, 4.5 * open, col);
            f.ellipse(7.0, -1.5, 3.5, 4.5 * open, col);
            f.rect(-6.0, 12.0, 12.0, 2.5, INK);
        }
        2 => {
            // VOLT: a square head with a bolt for an antenna and a scanning eye.
            f.quad((-3.0, -40.0), (5.0, -40.0), (0.0, -31.0), (-6.0, -31.0), col);
            f.quad((-1.0, -33.0), (6.0, -33.0), (-3.0, -24.0), (-2.0, -30.0), col);
            f.rrect(-25.0, -24.0, 50.0, 48.0, 9.0, INK);
            f.rrect_v(-23.0, -22.0, 46.0, 44.0, 8.0, mix(col, INK, 0.3), mix(col, INK, 0.55));
            f.rrect(-18.0, -10.0, 36.0, 12.0, 4.0, INK);
            f.rect(-5.0 + (t * 1.8).sin() * 9.0, -7.0, 10.0, 6.0 * open, tint(col, 0.5));
            f.rect(-12.0, 10.0, 24.0, 3.0, INK);
            f.rect(-12.0, 10.0, 8.0, 3.0, alpha(col, 0.8));
        }
        _ => {
            // BIT: a small cube with one big eye.
            f.seg(0.0, -22.0, 0.0, -30.0, 2.0, INK);
            f.disc(0.0, -31.0, 3.5, tint(col, 0.4));
            f.rrect(-22.0, -22.0, 44.0, 44.0, 12.0, INK);
            f.rrect_v(-20.0, -20.0, 40.0, 40.0, 11.0, mix(col, INK, 0.25), mix(col, INK, 0.55));
            f.disc(0.0, -2.0, 11.0, INK);
            f.ellipse(0.0, -2.0, 9.0, 9.0 * open, pal::WHITE);
            f.ellipse(2.0 * (t * 0.7).sin(), -2.0, 4.5, 4.5 * open, INK);
            f.rect(-5.0, 12.0, 10.0, 2.5, INK);
        }
    }
}

/// The table: dark felt, a neon rail and a slow ring of diamonds.
fn draw_felt(size: Vec2, t: f32, portrait: bool) {
    art::vgrad(0.0, 0.0, size.x, size.y, FELT_TOP, FELT_BOTTOM);
    let c = if portrait { vec2(size.x / 2.0, 330.0) } else { vec2(size.x / 2.0, size.y * 0.42) };
    let (rx, ry) = if portrait { (size.x * 0.6, 280.0) } else { (size.x * 0.43, size.y * 0.42) };
    art::WORLD.ellipse(c.x, c.y, rx + 6.0, ry + 6.0, alpha(RAIL, 0.16));
    art::WORLD.ellipse(c.x, c.y, rx, ry, mix(FELT_TOP, RAIL, 0.06));
    art::WORLD.ellipse(c.x, c.y, rx - 10.0, ry - 10.0, mix(FELT_TOP, INK, 0.25));
    for i in 0..26u32 {
        let a = i as f32 / 26.0 * std::f32::consts::TAU + t * 0.03;
        let p = c + vec2(a.cos() * (rx - 24.0), a.sin() * (ry - 22.0));
        let s = 2.0 + hash(i) * 1.5;
        art::WORLD.quad((p.x, p.y - s), (p.x + s, p.y), (p.x, p.y + s), (p.x - s, p.y), alpha(RAIL, 0.12 + 0.08 * (t * 1.5 + i as f32).sin()));
    }
}

pub(super) fn draw_button(r: Rect, label: &str, color: Color, enabled: bool, primary: bool) {
    let c = if enabled { color } else { mix(color, pal::DIM, 0.7) };
    let radius = (r.h * 0.4).min(16.0);
    art::rrect(Rect::new(r.x, r.y + 4.0, r.w, r.h - 2.0), radius, alpha(INK, 0.6));
    if primary && enabled {
        art::rrect_v(r, radius, tint(c, 0.2), shade(c, 0.75));
        art::rect(r.x + radius, r.y + 3.0, r.w - radius * 2.0, 1.5, alpha(pal::WHITE, 0.35));
    } else {
        art::rrect(r, radius, alpha(c, if enabled { 0.8 } else { 0.35 }));
        let inner = Rect::new(r.x + 2.5, r.y + 2.5, r.w - 5.0, r.h - 5.0);
        art::rrect_v(inner, radius - 2.5, mix(INK, c, 0.18), INK);
    }
    let ink = if primary && enabled { INK } else { tint(c, 0.35) };
    let base = (r.h * 0.38).min(24.0);
    let size = base.min(base * (r.w - 16.0) / width(label, base).max(1.0));
    put_center(label, r.center().x, r.center().y + size * 0.36, size, alpha(ink, if enabled { 1.0 } else { 0.6 }));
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
    let w = width(s, 16.0);
    let size = 16.0 * (r * 0.8 / 16.0) * if w > 25.6 { 25.6 / w } else { 1.0 };
    put_moving(s, c.x, c.y + size * 0.36, size, 16.0, INK);
    if place == 1 {
        art::sparkle(c + vec2(r * 0.8, -r * 0.8), r * 0.4, t * 2.0, pal::WHITE);
    }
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
        let g = self.geo();
        let s = seat as usize;
        let (name, level) = (NAMES[s], self.level(seat));
        let col = BOT_COLORS[s];
        let turn = self.phase == Phase::Play && self.table.turn == seat && !self.table.is_over();
        let av = g.avatar[s];
        if turn {
            let pulse = 0.5 + 0.5 * (t * 5.0).sin();
            art::ring(av, 36.0 + pulse * 3.0, 2.5, alpha(col, 0.5 + 0.4 * pulse));
        }
        draw_avatar(av, 26.0, seat, t, turn);
        // Name and level under the face.
        let ny = av.y + 46.0;
        put_center(name, av.x, ny, 17.0, tint(col, 0.3));
        let lv = level_name(level);
        let lw = width(lv, 11.0) + 12.0;
        art::rrect(Rect::new(av.x - lw / 2.0, ny + 5.0, lw, 16.0), 8.0, alpha(col, 0.25));
        put_center(lv, av.x, ny + 17.0, 11.0, tint(col, 0.5));

        // Cards left: a small fan of backs and the count; or the medal.
        let fan = g.fan[s];
        let n = self.visible_count(seat);
        if let Some(place) = self.table.place(seat).filter(|_| self.phase != Phase::Deal) {
            let age = self.clock - self.out_at[s];
            draw_medal(fan, 22.0 * ease_back((age / 0.4).min(1.0)), place, t);
        } else if n > 0 {
            let shown = n.min(7);
            for i in 0..shown {
                let k = i as f32 - (shown - 1) as f32 / 2.0;
                draw_back(fan + vec2(k * 6.0, k.abs() * 0.8), g.back_w, k * 0.09);
            }
            let badge = fan + vec2(g.back_w * 0.5 + 14.0, g.back_w * 0.55);
            art::disc(badge, 13.0, INK);
            art::ring(badge, 13.0, 2.0, col);
            label(format_args!("{n}"), |s| put_center(s, badge.x, badge.y + 5.5, 15.0, pal::WHITE));
        }
        if self.phase == Phase::Play && self.table.passed[s] && self.table.trick.is_some() {
            let p = av + vec2(0.0, -40.0);
            let word = tr(S::TlPassed);
            let w = width(word, 13.0) + 14.0;
            art::rrect(Rect::new(p.x - w / 2.0, p.y - 11.0, w, 20.0), 10.0, alpha(INK, 0.85));
            art::rrect(Rect::new(p.x - w / 2.0 + 1.5, p.y - 9.5, w - 3.0, 17.0), 8.5, alpha(pal::DIM, 0.45));
            put_center(word, p.x, p.y + 4.5, 13.0, pal::WHITE);
        }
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
        let (sweep_k, to) = match self.sweep {
            Some((w, age)) if age > 0.0 => (smooth(age / SWEEP), g.fan[w as usize]),
            _ => (0.0, g.pile),
        };
        // The older plays of the round sit under the last, smaller and dimmer.
        for (j, played) in self.pile.iter().enumerate().skip(n.saturating_sub(3)) {
            let depth = (n - 1 - j) as f32;
            let slots = self.pile_slots(played.cards.len());
            let k = ease_out((played.age / FLY).min(1.0));
            let w = g.pile_w * (1.0 - depth * 0.1);
            let from_w = if played.seat == 0 { g.card_w } else { g.back_w };
            for (i, &(card, from)) in played.cards.iter().enumerate() {
                let rest = slots[i] + vec2(depth * 10.0 - 4.0 * depth * depth, -depth * 16.0);
                let p = from.lerp(rest, k).lerp(to, sweep_k);
                let look = Look {
                    dim: depth * 0.45,
                    alpha: 1.0 - sweep_k,
                    ..PLAIN
                };
                draw_face(p, mix_f(from_w, w, k) * (1.0 - 0.4 * sweep_k), card, look, t);
            }
        }
    }

    fn draw_hand(&self, t: f32) {
        let g = self.geo();
        let hand: Vec<Card> = self.hand().iter().collect();
        let slots = self.slots(hand.len());
        let deal = self.phase == Phase::Deal;
        let required = self.table.must_include.filter(|_| self.table.turn == 0 && self.phase == Phase::Play);
        for (i, &card) in hand.iter().enumerate() {
            let mut p = slots[i] - vec2(0.0, self.lift(card));
            let mut a = 1.0;
            if deal {
                // The player gets every fourth card of the deal.
                let arrive = (deal_order(card, self.runs) * 4) as f32 * DEAL_STEP;
                let k = (self.phase_age - arrive) / FLY;
                if k <= 0.0 {
                    continue;
                }
                p = g.pile.lerp(p, ease_out(k.min(1.0)));
                a = k.min(1.0);
            }
            if self.selected.contains(card) && self.wobble > 0.0 {
                p.x += (self.wobble * 70.0).sin() * 9.0 * self.wobble;
            }
            let look = Look {
                lit: if self.selected.contains(card) { 1.0 } else { 0.0 },
                dim: if self.phase == Phase::Over { 0.4 } else { 0.0 },
                mark: required == Some(card),
                cursor: self.keyboard && self.cursor == i && self.phase == Phase::Play,
                alpha: a,
            };
            draw_face(p, g.card_w, card, look, t);
        }
    }

    fn draw_deal(&self) {
        if self.phase != Phase::Deal {
            return;
        }
        let g = self.geo();
        // The deck in the middle shrinks while backs fly to the bots.
        let left = 52 - ((self.phase_age / DEAL_STEP) as usize).min(52);
        if left > 0 {
            for i in 0..(left / 6 + 1).min(9) {
                draw_back(g.pile + vec2(i as f32 * 0.6, -(i as f32) * 1.4), g.pile_w, 0.0);
            }
        }
        for k in 0..52usize {
            let seat = k % 4;
            let u = (self.phase_age - k as f32 * DEAL_STEP) / FLY;
            if seat == 0 || u <= 0.0 || u >= 1.0 {
                continue;
            }
            let p = g.pile.lerp(g.fan[seat], ease_out(u));
            draw_back(p, mix_f(g.pile_w, g.back_w, u), u * 6.0);
        }
    }

    fn draw_controls(&self, t: f32) {
        let g = self.geo();
        let mine = self.your_turn();
        let leading = self.table.trick.is_none();
        draw_button(g.pass, tr(S::TlPass), pal::WHITE, mine && !leading, false);
        draw_button(g.hint, tr(S::TlHint), GOLD, mine, false);
        draw_button(g.play, tr(S::TlPlay), RAIL, mine && !self.selected.is_empty() && self.table.check(0, Move::Play(self.selected)).is_ok(), true);

        // The line under the pile: a refusal, or whose turn it is.
        let cx = if self.portrait { g.size.x / 2.0 } else { 390.0 };
        let room = if self.portrait { g.size.x - 24.0 } else { 700.0 };
        let note = self.note.filter(|&(_, age)| age < 2.6).map(|(n, _)| {
            tr(match n {
                Note::PickFirst => S::TlPickFirst,
                Note::NothingBeats => S::TlNothingBeats,
                Note::KeepCards => S::TlKeepCards,
                Note::OnlineSoon => S::TlOnlineSoonNote,
                Note::PlayedForYou => S::TlPlayedForYou,
                Note::Refused(Refusal::NotACombination) => S::TlNotCombo,
                Note::Refused(Refusal::DoesNotBeat) => S::TlNoBeat,
                Note::Refused(Refusal::MustInclude(_)) => S::TlStartLow,
                Note::Refused(Refusal::CannotPassLead) => S::TlCantPass,
                Note::Refused(_) => S::TlWait,
            })
        });
        let line = |s: &str, size: f32, color: Color| {
            let size = size.min(size * room / width(s, size).max(1.0));
            put_pop(s, cx, g.note_y, size, color);
        };
        if let Some(s) = note {
            line(s, 18.0, pal::RED);
        } else if self.phase == Phase::Play && !self.table.is_over() {
            if self.table.turn == 0 {
                let s = tr(if self.table.must_include.is_some() {
                    S::TlStartLow
                } else if leading {
                    S::TlYourLead
                } else {
                    S::TlYourTurn
                });
                line(s, 18.0, alpha(RAIL, 0.75 + 0.25 * (t * 4.0).sin()));
            } else {
                let s = self.table.turn as usize;
                let dots = ["   ", ".  ", ".. ", "..."][(t * 3.0) as usize % 4];
                label(format_args!("{} {}{dots}", NAMES[s], tr(S::TlThinking)), |l| line(l, 16.0, alpha(tint(BOT_COLORS[s], 0.2), 0.85)));
            }
        }
    }

    fn draw_banner(&self) {
        let Some((b, age)) = self.banner else { return };
        if age > 1.6 {
            return;
        }
        let g = self.geo();
        let k = ease_back((age / 0.3).min(1.0));
        let a = (1.6 - age).min(1.0);
        let (word, col) = match b {
            Banner::Chop(s) => (tr(S::TlChop), BOT_COLORS[s as usize]),
            Banner::Instant(s) => (tr(S::TlInstant), BOT_COLORS[s as usize]),
            Banner::Home(s) => (tr(S::TlHome), BOT_COLORS[s as usize]),
        };
        let y = g.pile.y - g.pile_w * 0.95;
        put_moving(word, g.pile.x + 3.0, y + 3.0, 46.0 * k, 32.0, alpha(INK, a));
        put_moving(word, g.pile.x, y, 46.0 * k, 32.0, alpha(tint(col, 0.3), a));
    }

    /// The room picker: a card per room with its bots and multiplier, and
    /// the online room locked.
    fn draw_rooms(&self, t: f32) {
        let g = self.geo();
        let k = ease_out((self.phase_age / 0.4).min(1.0));
        put_pop(tr(S::TlChooseRoom), g.size.x / 2.0, 76.0, 32.0, alpha(pal::WHITE, k));
        for (i, r) in room_rects(self.portrait).iter().enumerate() {
            let rise = (1.0 - ease_back(((self.phase_age - i as f32 * 0.06) / 0.35).clamp(0.0, 1.0))) * 40.0;
            let r = Rect::new(r.x, r.y + rise, r.w, r.h);
            let online = i >= ROOMS.len();
            let col = if online { pal::DIM } else { ROOMS[i].color };
            let picked = !online && i == self.room;
            if picked {
                art::glow(r.center(), r.w.max(r.h) * 0.75, alpha(col, 0.18 + 0.06 * (t * 3.0).sin()));
            }
            art::rrect(Rect::new(r.x, r.y + 5.0, r.w, r.h), 16.0, alpha(INK, 0.6));
            art::rrect(r, 16.0, mix(INK, col, if picked { 0.9 } else { 0.45 }));
            art::rrect_v(Rect::new(r.x + 2.5, r.y + 2.5, r.w - 5.0, r.h - 5.0), 14.0, mix(FACE_TOP, col, 0.1), INK);
            let name = tr(if online { S::TlRoomOnline } else { ROOMS[i].name });
            let size = 22.0f32.min(22.0 * (r.w - 28.0) / width(name, 22.0).max(1.0));
            let (tx, ty) = if self.portrait { (r.x + 18.0, r.y + 36.0) } else { (r.x + 16.0, r.y + 40.0) };
            put(name, tx, ty, size, tint(col, 0.3));
            if online {
                let center = if self.portrait { vec2(r.right() - 60.0, r.center().y) } else { vec2(r.center().x, r.center().y + 10.0) };
                let open = online::available();
                crate::ui::draw_icon(if open { crate::ui::Icon::Globe } else { crate::ui::Icon::Lock }, center, 34.0, if open { RAIL } else { pal::DIM }, t);
                let chip = tr(if open { S::TlOnlineOpen } else { S::TlOnlineSoon });
                let w = width(chip, 13.0) + 16.0;
                let cy = if self.portrait { ty + 18.0 } else { r.bottom() - 46.0 };
                art::rrect(Rect::new(tx, cy, w, 22.0), 11.0, alpha(GOLD, 0.85));
                put(chip, tx + 8.0, cy + 16.0, 13.0, INK);
                continue;
            }
            // The three bots of the room, with their levels.
            for seat in 1..SEATS as u8 {
                let j = seat as f32 - 1.0;
                let p = if self.portrait { vec2(r.x + 40.0 + j * 70.0, r.y + 88.0) } else { vec2(r.x + 42.0 + j * 68.0, r.y + 130.0) };
                draw_avatar(p, 20.0, seat, t + i as f32, false);
                let lv = level_name(ROOMS[i].levels[seat as usize]);
                put_center(lv, p.x, p.y + 42.0, 12.0, tint(BOT_COLORS[seat as usize], 0.4));
            }
            // The multiplier.
            let m = if self.portrait { vec2(r.right() - 58.0, r.center().y + 8.0) } else { vec2(r.center().x, r.bottom() - 70.0) };
            label(format_args!("x{}", ROOMS[i].mult), |s| put_pop(s, m.x, m.y + 12.0, 40.0, GOLD));
            put_center(tr(S::TlPointsTimes), m.x, m.y + 36.0, 13.0, alpha(GOLD, 0.8));
        }
        if let Some((Note::OnlineSoon, age)) = self.note.filter(|n| n.1 < 2.6) {
            let _ = age;
            put_pop(tr(S::TlOnlineSoonNote), g.size.x / 2.0, g.size.y - 24.0, 18.0, GOLD);
        } else {
            put_pop(tr(S::TlPracticeNote), g.size.x / 2.0, g.size.y - 24.0, 15.0, alpha(pal::DIM, 0.9));
        }
    }

    fn draw_ranking(&self, t: f32) {
        if self.phase != Phase::Over {
            return;
        }
        let g = self.geo();
        let k = ease_out((self.phase_age / 0.5).min(1.0));
        let w = if self.portrait { 300.0 } else { 340.0 };
        let r = Rect::new(g.pile.x - w / 2.0, g.pile.y - 110.0 + (1.0 - k) * 30.0, w, 214.0);
        art::rrect(Rect::new(r.x, r.y + 5.0, r.w, r.h), 16.0, alpha(INK, 0.6 * k));
        art::rrect(r, 16.0, alpha(mix(RAIL, INK, 0.4), k));
        art::rrect_v(Rect::new(r.x + 2.0, r.y + 2.0, r.w - 4.0, r.h - 4.0), 14.0, alpha(FACE_TOP, 0.97 * k), alpha(INK, 0.97 * k));
        put_center(tr(S::TlRanking), r.center().x, r.y + 34.0, 20.0, alpha(pal::WHITE, k));
        for (i, &seat) in self.table.finish.iter().enumerate() {
            let y = r.y + 72.0 + i as f32 * 36.0;
            draw_medal(vec2(r.x + 36.0, y - 6.0), 14.0 * k, i as u8 + 1, t);
            let (name, color) = if seat == 0 { (tr(S::You), RAIL) } else { (NAMES[seat as usize], tint(BOT_COLORS[seat as usize], 0.3)) };
            put(name, r.x + 62.0, y, 18.0, alpha(color, k));
            if seat != 0 {
                let lv = level_name(self.level(seat));
                put(lv, r.right() - 20.0 - width(lv, 13.0), y, 13.0, alpha(pal::DIM, k));
            }
        }
    }
}

// ---------------------------------------------------------------------------
// The game
// ---------------------------------------------------------------------------

impl ArcadeGame for TienLen {
    fn id(&self) -> &'static str {
        "tien_len"
    }

    fn title(&self) -> &'static str {
        "TIEN LEN"
    }

    fn accent(&self) -> Color {
        RAIL
    }

    fn controls_hint(&self) -> [&'static str; 2] {
        ["CLICK cards, then PLAY", "ARROWS+UP pick, DOWN pass"]
    }

    fn touch_hint(&self) -> [&'static str; 2] {
        ["TAP cards, then PLAY", "Beat the table or PASS"]
    }

    fn touch_controls(&self) -> TouchControls {
        TouchControls::Pointer
    }

    fn action_label(&self) -> &'static str {
        "PLAY"
    }

    fn layout(&mut self, portrait: bool) -> Vec2 {
        self.portrait = portrait;
        self.geo().size
    }

    fn reset(&mut self) {
        // Back from the menu to a table still open: the same table.
        if self.online.as_ref().is_some_and(|o| o.active()) {
            return;
        }
        self.online = None;
        let seed = self.next_seed();
        self.start(seed);
        self.start_pending_online();
    }

    fn update(&mut self, dt: f32, input: &Input) {
        self.clock += dt;
        self.phase_age += dt;
        self.fx.update(dt);
        self.wobble = (self.wobble - dt).max(0.0);
        if let Some((_, age)) = &mut self.note {
            *age += dt;
        }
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
        if self.online.is_some() {
            self.online_update(dt, input);
            return;
        }
        match self.phase {
            Phase::Over => {}
            Phase::Rooms => self.rooms_input(input),
            Phase::Deal => {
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
                if !self.auto_finish(dt, input) {
                    self.player_input(input);
                }
            }
            Phase::Play => {
                self.last_dx = input.dx;
                self.last_dy = input.dy;
                // Cards may be picked ahead of the player's turn.
                if input.pointer_pressed {
                    if let Some(i) = self.card_at(input.pointer) {
                        self.toggle(i);
                    }
                }
                self.bot_turn(dt);
            }
        }
    }

    fn draw(&self) {
        if self.online.is_some() {
            return self.online_draw();
        }
        let t = self.clock;
        let g = self.geo();
        draw_felt(g.size, t, self.portrait);
        if self.phase == Phase::Rooms {
            self.draw_rooms(t);
            return;
        }
        for seat in 1..SEATS as u8 {
            self.draw_seat(seat, t);
        }
        self.draw_deal();
        self.draw_pile(t);
        self.draw_controls(t);
        self.draw_hand(t);
        if let Some(place) = self.table.place(0).filter(|_| self.phase == Phase::Over) {
            let p = if self.portrait { vec2(g.size.x / 2.0, 700.0) } else { vec2(390.0, 420.0) };
            draw_medal(p, 30.0 * ease_back((self.phase_age / 0.4).min(1.0)), place, t);
        }
        self.draw_banner();
        self.fx.draw();
        self.fx.draw_popups(26.0);
        self.draw_ranking(t);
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
        art::vgrad(0.0, 0.0, w, 200.0, FELT_TOP, FELT_BOTTOM);
        art::WORLD.ellipse(w / 2.0, 92.0, w * 0.46, 80.0, alpha(RAIL, 0.14));
        art::WORLD.ellipse(w / 2.0, 92.0, w * 0.45, 77.0, mix(FELT_TOP, INK, 0.2));
        let card = |s: &str| Card::parse(s).expect("a card");
        let pile = vec2(w / 2.0, 82.0);
        let cw = 46.0;
        let fade = if tau > LOOP - 0.4 { (LOOP - tau) / 0.4 } else { 1.0 };
        // The seats round the table.
        draw_avatar(vec2(36.0, 50.0), 15.0, 3, t, false);
        draw_avatar(vec2(w - 36.0, 50.0), 15.0, 1, t, tau < 0.8);
        draw_avatar(vec2(w / 2.0 - 80.0, 24.0), 13.0, 2, t, false);
        // The bot's pair lands first and dims when beaten.
        let land = ease_out(((tau - 0.3) / 0.35).clamp(0.0, 1.0));
        for (i, c) in ["9d", "9s"].into_iter().enumerate() {
            let from = vec2(w - 40.0, 40.0);
            let to = pile + vec2(-14.0 + i as f32 * 28.0, -10.0);
            let look = Look { dim: if tau > 2.2 { 0.45 } else { 0.0 }, alpha: fade, ..PLAIN };
            draw_face(from.lerp(to, land), cw * (0.6 + 0.4 * land), card(c), look, t);
        }
        // The player picks the jacks and plays them.
        let pick = ((tau - 1.0) / 0.3).clamp(0.0, 1.0);
        let fly = ease_out(((tau - 1.9) / 0.35).clamp(0.0, 1.0));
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
            draw_face(p, cw, card(c), look, t);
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

    fn hud_stats(&self, out: &mut Vec<Stat>) {
        out.extend([
            Stat::Count(S::Cards, self.hand().len() as u32),
            Stat::Count(S::Rounds, self.rounds),
            Stat::Count(S::Chops, self.chops),
        ]);
    }

    fn end_reason(&self, out: &mut String) {
        if self.status != Status::Running {
            let place = self.table.place(0).unwrap_or(4) as u32;
            crate::i18n::fill(out, tr(S::WhyPlace), &[place]);
        }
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
        let frac = |p: Vec2| (p.x / g.size.x, p.y / g.size.y);
        let hand: Vec<Card> = self.hand().iter().collect();
        let slots = self.slots(hand.len());
        let phase = match self.phase {
            Phase::Rooms => "rooms",
            Phase::Deal => "deal",
            Phase::Play => "play",
            Phase::Over => "over",
        };
        let _ = write!(out, "{{\"phase\":\"{phase}\",\"turn\":{},\"ready\":{},\"lead\":{},\"cards\":[", self.table.turn, self.your_turn(), self.table.trick.is_none());
        for (i, (&c, &p)) in hand.iter().zip(&slots).enumerate() {
            // The top-left of the card, the part always in view.
            let w = g.card_w;
            let (x, y) = frac(p - vec2(w * 0.3, self.lift(c) + w * 0.5));
            let _ = write!(out, "{}{{\"card\":\"{c}\",\"x\":{x:.4},\"y\":{y:.4},\"sel\":{}}}", if i > 0 { "," } else { "" }, self.selected.contains(c));
        }
        let (px, py) = frac(g.play.center());
        let (sx, sy) = frac(g.pass.center());
        let _ = write!(out, "],\"play\":[{px:.4},{py:.4}],\"pass\":[{sx:.4},{sy:.4}],\"hint\":");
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
        for (i, r) in room_rects(self.portrait).iter().enumerate() {
            let (x, y) = frac(r.center());
            let _ = write!(out, "{}[{x:.4},{y:.4}]", if i > 0 { "," } else { "" });
        }
        let _ = write!(out, "],\"room\":{},\"place\":{}}}", self.room, self.table.place(0).unwrap_or(0));
    }
}

/// Shared original card art for Poker, kept in one drawing implementation.
pub(super) fn shared_card(center: Vec2, width: f32, card: Card, clock: f32) {
    draw_face(center, width, card, PLAIN, clock);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn set(s: &str) -> CardSet {
        CardSet::parse(s).unwrap()
    }

    /// A game dealt from `seed` in the standard room (the bots the browser
    /// check meets).
    fn game(seed: u64) -> TienLen {
        let mut g = TienLen::new();
        g.start(seed);
        g.enter(1);
        g
    }

    fn step(g: &mut TienLen, input: &Input) {
        g.update(1.0 / 30.0, input);
    }

    fn idle(g: &mut TienLen, frames: usize) {
        for _ in 0..frames {
            step(g, &Input::default());
        }
    }

    fn after_deal(g: &mut TienLen) {
        idle(g, (DEAL_TIME * 30.0) as usize + 2);
    }

    /// A game past its deal, with the given hands and starter.
    fn rigged(hands: [&str; 4], starter: Option<u8>, rules: Rules) -> TienLen {
        let mut g = game(1);
        after_deal(&mut g);
        g.table = Table::new([set(hands[0]), set(hands[1]), set(hands[2]), set(hands[3])], starter, rules);
        g.phase = Phase::Play;
        g
    }

    /// Runs frames until it is the player's turn and nothing is moving, or
    /// the game is over. Returns whether it is the player's turn.
    fn until_turn(g: &mut TienLen) -> bool {
        for _ in 0..20_000 {
            if g.your_turn() || g.status != Status::Running {
                return g.your_turn();
            }
            step(g, &Input::default());
        }
        panic!("the player's turn never came");
    }

    fn tap(g: &mut TienLen, p: Vec2) {
        step(g, &Input { pointer: p, pointer_pressed: true, pointer_down: true, ..Input::default() });
    }

    /// Taps each card where the scripted player does: its top-left corner.
    fn tap_cards(g: &mut TienLen, cards: CardSet) {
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
    fn play_out(g: &mut TienLen, policy: impl Fn(&Table) -> Move) {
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
    fn hinted(t: &Table) -> Move {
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
        let mut g = rigged(["3s 4s 9d", "5s 6s", "7s 8s", "10s Js"], None, Rules { instant_wins: false, play_on: false });
        until_turn(&mut g);
        tap_cards(&mut g, set("9d"));
        let p = g.geo().play.center();
        tap(&mut g, p);
        assert!(matches!(g.note, Some((Note::Refused(Refusal::MustInclude(_)), _))));
    }

    #[test]
    fn play_with_nothing_picked_asks_for_cards_and_pass_on_a_lead_is_refused() {
        let mut g = rigged(["3s 4s 9d", "5s 6s", "7s 8s", "10s Js"], Some(0), Rules { instant_wins: false, play_on: false });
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
        let mut g = rigged(["3s 4s 9d", "5s 6s Ah", "7s 8s", "10s Js"], Some(0), Rules { instant_wins: false, play_on: false });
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
            assert_eq!(g.status == Status::Won, place == 1, "seed {seed}");
            let expected = (PLACE_POINTS[place as usize - 1] + g.rounds * ROUND_POINTS + g.chops * CHOP_POINTS) * g.mult();
            assert_eq!(g.score, expected, "seed {seed}");
            let before = g.score;
            idle(&mut g, 200);
            assert_eq!(g.score, before, "nothing scores after the end");
            assert_ne!(g.status, Status::Running);
        }
    }

    #[test]
    fn winning_a_round_scores_twenty() {
        // The player leads a 2 nobody can beat: the round is theirs.
        let mut g = rigged(["2h 4s 9d", "3s 5c", "6s 7s", "Js Qs"], Some(0), Rules { instant_wins: false, play_on: false });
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
        let r = Rules { instant_wins: false, play_on: false };
        let mut g = rigged(hands, Some(0), r);
        idle(&mut g, 1);
        assert!(matches!(g.banner, Some((Banner::Home(0), _))), "Về! is up");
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
    fn a_chop_by_the_player_scores_fifty() {
        // Seat 1 holds only its 2 and must lead it; seats 2 and 3 cannot beat it.
        let mut g = rigged(["9s 9h 9d 9c 4s", "2h", "6s 7s 8s", "Js Qs Ks"], Some(1), Rules { instant_wins: false, play_on: false });
        until_turn(&mut g);
        assert_eq!(g.table.trick.map(|t| t.cards), Some(set("2h")), "the bot led its 2");
        tap_cards(&mut g, set("9s 9h 9d 9c"));
        let p = g.geo().play.center();
        tap(&mut g, p);
        assert_eq!(g.chops, 1);
        // Seats 2 and 3 had passed and seat 1 is out: the round is won too.
        assert_eq!(g.score, (CHOP_POINTS + ROUND_POINTS) * g.mult());
        assert!(matches!(g.banner, Some((Banner::Chop(0), _))));
    }

    #[test]
    fn going_out_first_wins_and_last_loses() {
        let mut g = rigged(["2h", "3s 5c", "6s 7s", "Js Qs"], Some(0), Rules { instant_wins: false, play_on: false });
        until_turn(&mut g);
        tap_cards(&mut g, set("2h"));
        let p = g.geo().play.center();
        tap(&mut g, p);
        assert_eq!(g.status, Status::Won);
        assert_eq!(g.score, PLACE_POINTS[0] * g.mult());

        let mut g = rigged(["3s 5c", "2h", "2d", "2c"], Some(1), Rules { instant_wins: false, play_on: false });
        play_out(&mut g, passive);
        assert_eq!(g.status, Status::Lost);
        assert_eq!(g.table.place(0), Some(4));
        assert_eq!(g.score, PLACE_POINTS[3]);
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
    fn cards_and_buttons_stay_on_the_field_in_both_orientations() {
        for portrait in [false, true] {
            let mut g = game(2);
            let size = g.layout(portrait);
            let geo = g.geo();
            let w = geo.card_w;
            let h = w * CARD_RATIO;
            for n in 1..=13 {
                for p in g.slots(n) {
                    assert!(p.x - w / 2.0 >= 0.0 && p.x + w / 2.0 <= size.x, "{portrait} {n}: {p}");
                    assert!(p.y - h / 2.0 - w * LIFT >= 0.0 && p.y + h / 2.0 <= size.y, "{portrait} {n}: {p}");
                    // A picked card never rises into the buttons.
                    let top = p.y - h / 2.0 - w * LIFT;
                    for r in [geo.play, geo.pass, geo.hint] {
                        let across = p.x + w / 2.0 > r.x && p.x - w / 2.0 < r.right();
                        assert!(!across || top >= r.bottom(), "{portrait} {n}: a card under {r:?}");
                    }
                }
                for p in g.pile_slots(n) {
                    assert!(p.x - geo.pile_w / 2.0 >= 0.0 && p.x + geo.pile_w / 2.0 <= size.x);
                }
            }
            for r in [geo.play, geo.pass, geo.hint] {
                assert!(r.x >= 0.0 && r.right() <= size.x && r.bottom() <= size.y);
                // Big enough for a finger once the field is scaled to a phone
                // (390x844 upright, 844x390 on its side).
                let scale = if portrait { 0.87 } else { 0.6 };
                assert!(r.h * scale >= 34.0 && r.w * scale >= 44.0, "{r:?}");
            }
        }
    }

    #[test]
    fn every_card_in_a_full_hand_can_be_tapped() {
        for portrait in [false, true] {
            let mut g = game(4);
            g.layout(portrait);
            let n = g.hand().len();
            let slots = g.slots(n);
            let w = g.geo().card_w;
            for (i, s) in slots.iter().enumerate() {
                assert_eq!(g.card_at(*s + vec2(-w * 0.3, -w * 0.5)), Some(i), "{portrait}: card {i}");
            }
        }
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
            let rects = room_rects(portrait);
            // The online room is locked.
            tap(&mut g, rects[ROOMS.len()].center());
            assert_eq!(g.phase, Phase::Rooms);
            assert_eq!(g.note.map(|n| n.0), Some(Note::OnlineSoon));
            tap(&mut g, rects[2].center());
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
    fn room_cards_fit_the_field() {
        for portrait in [false, true] {
            let size = geo(portrait).size;
            assert!(room_rects(portrait).iter().all(|r| !r.contains(size / 2.0)), "the middle is between cards");
            for r in room_rects(portrait) {
                assert!(r.x >= 0.0 && r.right() <= size.x && r.bottom() <= size.y - 40.0, "{r:?}");
            }
        }
    }

    #[test]
    fn the_hint_says_keep_your_cards_when_it_passes_but_a_play_would_beat() {
        // On a 5 the player could split the nines, but the hint keeps them.
        let mut g = rigged(["9s 9h 3c 4c Jd Js 10c 10h", "3s 5d Qs Kd 4h 6h 7h 8h", "3d 4d 6d 7d", "3h 4s 6s 7s"], Some(1), Rules { instant_wins: false, play_on: false });
        g.table.apply(1, Move::Play(set("5d"))).unwrap();
        g.table.apply(2, Move::Pass).unwrap();
        g.table.apply(3, Move::Pass).unwrap();
        until_turn(&mut g);
        if g.suggestion() == Move::Pass {
            let p = g.geo().hint.center();
            tap(&mut g, p);
            assert_eq!(g.note.map(|n| n.0), Some(Note::KeepCards));
        }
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

