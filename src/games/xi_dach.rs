//! Xì dách: a run of ten hands against the dealer bot, with practice chips.
//! The rules, the bot and the score are `cards::xi_dach`'s; this file deals
//! the run, lays the table out in the window, turns taps on Hit, Stand and
//! Next into moves and draws the table, its cards sliding in, the dealer's
//! turning at the reveal and the chips moving (`docs/cards.md`, "Xì dách in
//! the arcade").

use super::{ArcadeGame, Chrome, Input, Stat, Status, TouchControls};
use crate::art;
use crate::card_ui::LEAVE_GUARD;
use crate::cards_art::{self as deck, PLAIN};
use crate::common::{alpha, calm, clampf};
use crate::i18n::{fill, filled, num, tr, S};
use crate::kit::{self, Press};
use crate::sound::{self, Sfx};
use crate::table::{self, Mode, CARD_RATIO};
use crate::ui::{size, Insets};
use cards::xi_dach::{kind, value, Kind, Move, Settled, Table, Verdict, HANDS, MIN_STAND, START_CHIPS};
use cards::{Card, Game, Rank, Suit};
use macroquad::prelude::*;
use std::fmt::Write;

const HIT_GUARD: f32 = 0.25;
const SPREAD: f32 = 0.72;
const DEALER: f32 = 0.8;
const COLUMN_W: f32 = 220.0;
const LINE_W: f32 = 320.0;
const LAST_W: f32 = 140.0;
const SURFACE: f32 = 0.92;
const SLIDE: f32 = 0.15;
const FLIP: f32 = 0.18;
const CHIPS_MOVE: f32 = 0.18;
const LAST_VIEW: f32 = 2.5;

struct Lay {
    size: Vec2,
    top: f32,
    cards: Rect,
    card: f32,
    dealer_y: f32,
    player_y: f32,
    hit: Rect,
    stand: Rect,
    next: Rect,
    line: Rect,
    last: Rect,
}

impl Lay {
    fn new(size: Vec2, inset: Insets) -> Lay {
        let top = inset.top + table::bar(size);
        let area = Rect::new(inset.left + 8.0, top + 8.0, size.x - inset.left - inset.right - 16.0, size.y - top - inset.bottom - 16.0);
        let upright = Mode::of(size).upright();
        let (cards, hit, stand, next) = if upright {
            let row = Rect::new(area.x, area.bottom() - 48.0, area.w, 48.0);
            let half = Rect { w: (row.w - 8.0) / 2.0, ..row };
            (Rect { h: area.h - 60.0, ..area }, half, Rect { x: half.right() + 8.0, ..half }, row)
        } else {
            let w = (area.w * 0.3).min(COLUMN_W);
            let button = |y: f32| Rect::new(area.right() - w, y, w, 48.0);
            let mid = area.center().y;
            (Rect { w: area.w - w - 12.0, ..area }, button(mid - 54.0), button(mid + 6.0), button(mid - 24.0))
        };
        let card = (cards.w / (1.0 + 4.0 * SPREAD)).min((cards.h - 98.0) / ((1.0 + DEALER) * CARD_RATIO)).min(96.0);
        let spare = (cards.h - 98.0 - (1.0 + DEALER) * card * CARD_RATIO).max(0.0);
        let dealer_y = cards.y + 28.0 + 0.35 * spare;
        let player_y = cards.bottom() - card * CARD_RATIO;
        let between = (dealer_y + DEALER * card * CARD_RATIO + player_y - 24.0) / 2.0;
        let w = cards.w.min(LINE_W);
        let line = Rect::new(cards.center().x - w / 2.0, between - 18.0, w, 36.0);
        let last = if upright { Rect { y: area.y, ..line } } else { Rect::new(area.right() - LAST_W, next.center().y - 28.0, LAST_W, 56.0) };
        Lay { size, top, cards, card, dealer_y, player_y, hit, stand, next, line, last }
    }
}

pub struct XiDach {
    table: Table,
    dealt: bool,
    lay: Lay,
    taps: Press,
    clock: f32,
    guard: f32,
    later: Option<(f32, Sfx)>,
    change: i64,
    moved_at: f32,
    from: (usize, usize),
    flip: usize,
    best: u32,
    test_run: bool,
}

fn named(k: Kind) -> String {
    match k {
        Kind::Quac => tr(S::XdBust).to_string(),
        Kind::Points(points) => filled(S::XdPoints, &[u32::from(points)]),
        Kind::NguLinh(points) => filled(S::XdFive, &[u32::from(points)]),
        Kind::XiDach => tr(S::XdAceTen).to_string(),
        Kind::XiBang => tr(S::XdTwoAces).to_string(),
    }
}

fn words(cards: &[Card]) -> String {
    let mut line = named(kind(cards));
    if matches!(kind(cards), Kind::Points(_)) && !value(cards).soft && cards.iter().any(|card| card.rank() == Rank::ACE) {
        let _ = write!(line, " · {}", tr(S::XdAceOne));
    }
    line
}

fn why(s: Settled) -> Option<String> {
    Some(match (s.verdict, s.player, s.dealer) {
        (Verdict::Won, Kind::NguLinh(_) | Kind::XiDach | Kind::XiBang, _) => named(s.player),
        (Verdict::Won, _, Kind::Quac) => tr(S::XdDealerBust).to_string(),
        (Verdict::Lost, _, Kind::XiBang) => tr(S::XdDealerTwoAces).to_string(),
        (Verdict::Lost, _, Kind::XiDach) => tr(S::XdDealerAceTen).to_string(),
        (Verdict::Lost, _, Kind::NguLinh(points)) => filled(S::XdDealerFive, &[u32::from(points)]),
        (Verdict::Lost, Kind::Quac, _) => named(Kind::Quac),
        _ => return None,
    })
}

fn sound_of(s: Settled) -> Sfx {
    match s.verdict {
        Verdict::Won if s.player >= Kind::XiDach => Sfx::Bonus,
        Verdict::Won => Sfx::Score,
        Verdict::Lost => Sfx::Fold,
        Verdict::Tie => Sfx::Knock,
    }
}

fn sounds(settled: Option<Settled>, turned: bool, over: bool) -> (Option<Sfx>, Option<Sfx>) {
    match (over, settled) {
        (true, _) => (None, None),
        (false, Some(s)) => (Some(if turned { Sfx::Flip } else { Sfx::CardDeal }), Some(sound_of(s))),
        (false, None) => (Some(Sfx::CardDeal), None),
    }
}

fn chips(out: &mut String, n: u32) {
    let _ = write!(out, " · {} {}", num(i64::from(n), false), tr(S::PkStartChips));
}

impl XiDach {
    pub fn new() -> Self {
        Self {
            table: Table::deal(0),
            dealt: false,
            lay: Lay::new(vec2(390.0, 844.0), Insets::default()),
            taps: Press::default(),
            clock: 0.0,
            guard: 0.0,
            later: None,
            change: 0,
            moved_at: -1.0,
            from: (0, 0),
            flip: 0,
            best: 0,
            test_run: crate::harness::testing(),
        }
    }

    #[cfg(test)]
    pub fn in_a_test_run() -> Self {
        Self { test_run: true, ..Self::new() }
    }

    #[cfg(test)]
    pub fn finished(seed: u64) -> Self {
        let mut game = Self::new();
        game.start(seed);
        game.play(Move::Next);
        while !game.over() {
            game.play(match (game.table.settled().is_some(), value(game.table.player()).points < 17) {
                (true, _) => Move::Next,
                (false, true) => Move::Hit,
                (false, false) => Move::Stand,
            });
        }
        game
    }

    #[cfg(test)]
    pub fn last_spot(size: Vec2) -> Rect {
        Lay::new(size, Insets::default()).last
    }

    fn start(&mut self, seed: u64) {
        (self.table, self.dealt, self.clock, self.guard, self.later, self.change) = (Table::deal(seed), false, 0.0, 0.0, None, 0);
        (self.moved_at, self.from, self.flip) = (-1.0, (0, 0), 0);
        self.taps.cancel();
    }

    fn settled(&self) -> bool {
        !self.dealt || self.table.settled().is_some()
    }

    fn over(&self) -> bool {
        self.dealt && self.table.is_over()
    }

    fn play(&mut self, mv: Move) {
        let shown = (self.table.player().len(), self.table.dealer().len());
        let (before, was) = if self.dealt { (self.table.chips(), self.table.settled().is_some()) } else { (START_CHIPS, false) };
        if !self.dealt {
            self.dealt = true;
        } else if self.table.apply(0, mv).is_err() {
            return;
        }
        let fresh = mv == Move::Next;
        let settled = self.table.settled().filter(|_| fresh || !was);
        self.change = i64::from(self.table.chips()) - i64::from(before);
        (self.moved_at, self.from) = (self.clock, if fresh { (0, 0) } else { shown });
        self.flip = if settled.is_some() && !fresh { shown.1 } else { 0 };
        self.guard = if mv == Move::Hit && !self.settled() { HIT_GUARD } else { LEAVE_GUARD };
        let (now, later) = sounds(settled, self.flip > 0, self.table.is_over());
        if let Some(sfx) = now {
            sound::play_card(sfx, 0.8);
        }
        self.later = later.map(|sfx| (self.clock + if calm() { 0.0 } else { FLIP }, sfx));
        if self.table.is_over() {
            self.best = self.best.max(self.table.tally().score);
        }
    }

    fn spot(&self) -> Rect {
        if self.over() {
            self.lay.last
        } else {
            self.lay.line
        }
    }

    fn motion(&self, seconds: f32) -> f32 {
        if calm() || self.moved_at < 0.0 {
            1.0
        } else {
            clampf((self.clock - self.moved_at) / seconds, 0.0, 1.0)
        }
    }

    fn hand_center(&self, y: f32, w: f32) -> Vec2 {
        vec2(self.lay.cards.center().x, y + w * CARD_RATIO / 2.0)
    }

    fn buttons(&self) -> [Option<(Rect, Move, bool)>; 2] {
        let ready = self.guard <= 0.0;
        if self.over() {
            [None, None]
        } else if self.settled() {
            [Some((self.lay.next, Move::Next, ready)), None]
        } else {
            let stand = value(self.table.player()).points >= MIN_STAND;
            [Some((self.lay.hit, Move::Hit, ready)), Some((self.lay.stand, Move::Stand, ready && stand))]
        }
    }

    fn status_line(&self) -> Option<(Option<String>, String, Color, f32)> {
        let p = deck::pal();
        if !self.dealt {
            return Some((None, tr(S::XdIntro).to_string(), p.text_hi, size::LABEL));
        }
        let Some(s) = self.table.settled() else {
            let low = value(self.table.player()).points < MIN_STAND;
            return low.then(|| (None, tr(S::XdNeed).to_string(), p.text_mid, size::LABEL));
        };
        let amount = num(self.change, true);
        let (outcome, ink) = match s.verdict {
            Verdict::Won => (format!("{} {amount}", tr(S::XdWon)), p.pos),
            Verdict::Tie => (tr(S::XdTie).to_string(), p.text_hi),
            Verdict::Lost => (format!("{} {amount}", tr(S::XdLost)), p.neg),
        };
        Some((why(s), outcome, ink, size::HEAD))
    }

    fn draw_line(&self, r: Rect) {
        let Some((name, text, ink, size)) = self.status_line() else { return };
        let p = deck::pal();
        kit::surface(r, 12.0, alpha(p.s1, SURFACE), p.line);
        let (x, room) = (r.center().x, r.w - 16.0);
        let floor = if size > size::LABEL { size::LABEL } else { size::CAPTION };
        match name {
            Some(name) if r.h > 40.0 => {
                kit::label(&name, x, r.y + 23.0, size::LABEL, room, size::CAPTION, p.text_hi, 0.5);
                kit::label(&text, x, r.bottom() - 11.0, size * 0.75, room, floor, ink, 0.5);
            }
            Some(name) => {
                kit::label(&format!("{name} · {text}\n{text}"), x, r.center().y + size * 0.36, size, room, floor, ink, 0.5);
            }
            None => {
                kit::label(&text, x, r.center().y + size * 0.36, size, room, floor, ink, 0.5);
            }
        }
    }

    fn draw_hand(&self, cards: &[Card], y: f32, w: f32, up: bool, from: usize, flip: usize) {
        let step = w * SPREAD;
        let x0 = self.lay.cards.center().x - (w + step * cards.len().saturating_sub(1) as f32) / 2.0;
        let (slide, turn) = (self.motion(SLIDE), self.motion(FLIP));
        let shoe = vec2(self.lay.cards.center().x, self.lay.top);
        for (i, &card) in cards.iter().enumerate() {
            let to = vec2(x0 + i as f32 * step + w / 2.0, y + w * CARD_RATIO / 2.0);
            let c = if i >= from { deck::flight(shoe, to, slide, 12.0) } else { to };
            match (up, i < flip) {
                (false, _) => deck::back(c, w, 0.0),
                (true, true) => deck::flip(c, w, card, turn, PLAIN, self.clock),
                (true, false) => deck::face(c, w, card, PLAIN, self.clock),
            }
        }
    }

    fn draw_chips(&self) {
        let k = self.motion(CHIPS_MOVE);
        if self.change == 0 || k >= 1.0 {
            return;
        }
        let dealer = self.hand_center(self.lay.dealer_y, DEALER * self.lay.card);
        let player = self.hand_center(self.lay.player_y, self.lay.card);
        let (from, to) = if self.change > 0 { (dealer, player) } else { (player, dealer) };
        crate::table_ui::chip(from.lerp(to, art::ease_out(k)), self.change.unsigned_abs() as u32, 1.0);
    }
}

impl Default for XiDach {
    fn default() -> Self {
        Self::new()
    }
}

impl ArcadeGame for XiDach {
    fn id(&self) -> &'static str {
        "xi_dach"
    }

    fn title(&self) -> &'static str {
        tr(S::XdName)
    }

    fn accent(&self) -> Color {
        crate::theme::ACCENT
    }

    fn controls_hint(&self) -> [&'static str; 2] {
        ["Click Hit to draw, Stand to stop", "Stand from 16 points"]
    }

    fn touch_controls(&self) -> TouchControls {
        TouchControls::Pointer
    }

    fn chrome(&self) -> Chrome {
        Chrome::Table
    }

    fn added(&self) -> u32 {
        super::day(2026, 12, 20)
    }

    fn ranked(&self) -> bool {
        self.listed() && !self.test_run
    }

    fn layout(&mut self, portrait: bool) -> Vec2 {
        let size = if portrait { vec2(390.0, 844.0) } else { vec2(1100.0, 700.0) };
        self.lay = Lay::new(size, Insets::default());
        size
    }

    fn layout_fluid(&mut self, size: Vec2, insets: Insets) -> bool {
        self.lay = Lay::new(size, insets);
        true
    }

    fn reset(&mut self) {
        let set = crate::harness::param("deal").filter(|_| crate::harness::testing());
        self.start(set.map_or_else(|| u64::from(macroquad::rand::rand()) << 32 | u64::from(macroquad::rand::rand()), u64::from));
    }

    fn update(&mut self, dt: f32, input: &Input) {
        self.clock += dt;
        self.guard = (self.guard - dt).max(0.0);
        self.taps.feed(dt, input.pointer, input.pointer_pressed, input.pointer_down);
        if let Some((_, sfx)) = self.later.filter(|&(at, _)| self.clock >= at) {
            self.later = None;
            sound::play(sfx);
        }
        let buttons = self.buttons();
        self.taps.track(|p| buttons.iter().flatten().any(|b| b.2 && b.0.contains(p)));
        if let Some(&(_, mv, _)) = buttons.iter().flatten().find(|b| b.2 && self.taps.tapped(b.0)) {
            self.play(mv);
        }
    }

    fn draw(&self) {
        sound::hush_music();
        let pal = deck::pal();
        let size = self.lay.size;
        table::felt(Rect::new(-160.0, self.lay.top, size.x + 320.0, size.y + 200.0), Mode::of(size).upright(), pal);
        let (x, room) = (self.lay.cards.center().x, self.lay.cards.w);
        if self.dealt {
            let shown = self.table.settled().is_some();
            let mut dealer = tr(S::XdDealer).to_string();
            if shown {
                let _ = write!(dealer, " · {}", words(self.table.dealer()));
            }
            kit::label(&dealer, x, self.lay.dealer_y - 10.0, size::LABEL, room, size::CAPTION, pal.text_hi, 0.5);
            self.draw_hand(self.table.dealer(), self.lay.dealer_y, DEALER * self.lay.card, shown, self.from.1, self.flip);
            kit::label(&words(self.table.player()), x, self.lay.player_y - 10.0, size::LABEL, room, size::CAPTION, pal.text_hi, 0.5);
            self.draw_hand(self.table.player(), self.lay.player_y, self.lay.card, true, self.from.0, 0);
        }
        self.draw_line(self.spot());
        self.draw_chips();
        for (r, mv, on) in self.buttons().into_iter().flatten() {
            let (label, kind) = match mv {
                Move::Hit => (S::XdHit, kit::Kind::Secondary),
                Move::Stand => (S::XdStand, kit::Kind::Primary),
                Move::Next if self.dealt => (S::XdNext, kit::Kind::Primary),
                Move::Next => (S::XdDeal, kit::Kind::Primary),
            };
            kit::button(r, tr(label), kind, on, self.taps.depth(r), kit::field_k());
        }
    }

    fn draw_over_results(&self) {
        self.draw_line(self.lay.last);
    }

    fn shake(&self) -> Vec2 {
        Vec2::ZERO
    }

    fn preview_height(&self) -> f32 {
        150.0
    }

    fn preview(&self, t: f32, w: f32) {
        art::rect(0.0, 0.0, w, 150.0, crate::theme::BG);
        table::felt(Rect::new(w * 0.05, 12.0, w * 0.9, 126.0), false, deck::pal());
        for (i, card) in [Card::new(Rank::ACE, Suit::Spades), Card::new(Rank(10), Suit::Hearts)].into_iter().enumerate() {
            deck::face(vec2(w / 2.0 + (i as f32 - 0.5) * 36.0, 72.0 + (t + i as f32).sin() * 2.0), 54.0, card, PLAIN, t);
        }
    }

    fn score(&self) -> u32 {
        if self.dealt {
            self.table.tally().score
        } else {
            0
        }
    }

    fn status(&self) -> Status {
        match (self.over(), self.table.tally().won) {
            (false, _) => Status::Running,
            (true, true) => Status::Won,
            (true, false) => Status::Lost,
        }
    }

    fn hud_stats(&self, _out: &mut Vec<Stat>) {}

    fn end_reason(&self, out: &mut String) {
        if self.status() == Status::Running {
            return;
        }
        let hands = self.table.hand_no();
        if hands < HANDS {
            return fill(out, tr(S::XdWhyBroke), &[hands]);
        }
        fill(out, tr(S::XdWhy), &[self.table.wins(), HANDS]);
        chips(out, self.table.chips());
    }

    fn end_word(&self) -> S {
        match self.table.chips().cmp(&START_CHIPS) {
            std::cmp::Ordering::Greater => S::XdRunWon,
            std::cmp::Ordering::Equal => S::XdRunEven,
            std::cmp::Ordering::Less => S::XdRunLost,
        }
    }

    fn results_wait(&self) -> Option<f32> {
        Some(LAST_VIEW)
    }

    fn score_sound(&self) -> bool {
        false
    }

    fn shows_score(&self) -> bool {
        true
    }

    fn best_line(&self, out: &mut String) {
        fill(out, tr(S::SolSessionBest), &[self.best]);
    }

    fn interrupted(&mut self) {
        self.taps.cancel();
    }

    fn bar_line(&self, out: &mut String) -> (u32, Option<i32>) {
        if self.dealt {
            fill(out, tr(S::XdLine), &[self.table.hand_no(), HANDS]);
            chips(out, self.table.chips());
        } else {
            fill(out, tr(S::XdHands), &[HANDS]);
            chips(out, START_CHIPS);
        }
        (0, None)
    }

    fn targets(&self, out: &mut Vec<(&'static str, Rect)>) {
        out.extend(self.buttons().into_iter().flatten().map(|(r, mv, _)| (["hit", "stand", "next"][mv as usize], r)));
        if self.status_line().is_some() {
            out.push(("status", self.spot()));
        }
    }

    fn probe(&self, out: &mut String) {
        let _ = write!(
            out,
            "{{\"hand\":{},\"cards\":{},\"points\":{},\"settled\":{},\"ready\":{},\"over\":{},\"chips\":{},\"wins\":{},\"moves\":{}}}",
            if self.dealt { self.table.hand_no() } else { 0 },
            self.table.player().len(),
            value(self.table.player()).points,
            self.settled(),
            self.guard <= 0.0,
            self.over(),
            self.table.chips(),
            self.table.wins(),
            self.table.bytes().len()
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use cards::xi_dach::{replay, settle, HAND_SCORE, MAX_SCORE, PROFIT_CAP, STAKE};

    const STEP: f32 = 1.0 / 60.0;
    const NATURAL_DEAL: u64 = 4;
    const FIVE_DEAL: u64 = 100;

    fn game(seed: u64, size: Vec2) -> XiDach {
        let mut g = XiDach::new();
        g.layout_fluid(size, Insets::default());
        g.start(seed);
        g
    }

    fn frame(g: &mut XiDach, at: Vec2, pressed: bool, down: bool) {
        g.update(STEP, &Input { pointer: at, pointer_pressed: pressed, pointer_down: down, ..Input::default() });
    }

    fn tap(g: &mut XiDach, at: Vec2) {
        frame(g, at, true, true);
        frame(g, at, false, false);
    }

    fn policy(settled: bool, cards: &[Card]) -> Move {
        match (settled, value(cards).points < 17) {
            (true, _) => Move::Next,
            (false, true) => Move::Hit,
            (false, false) => Move::Stand,
        }
    }

    fn moves(bytes: &[u8]) -> Vec<Move> {
        bytes.iter().map(|&b| Move::from_byte(b).unwrap()).collect()
    }

    fn played(seed: u64, mut check: impl FnMut(&XiDach)) -> XiDach {
        let mut g = game(seed, vec2(390.0, 844.0));
        let (mut deals, mut dealt_at) = (0, f32::MIN);
        while g.status() == Status::Running && g.clock < 600.0 {
            if g.guard > 0.0 || g.over() {
                frame(&mut g, Vec2::ZERO, false, false);
            } else {
                let at = match policy(g.settled(), g.table.player()) {
                    Move::Hit => g.lay.hit,
                    Move::Stand => g.lay.stand,
                    Move::Next => g.lay.next,
                };
                tap(&mut g, at.center());
            }
            let now = usize::from(g.dealt) + g.table.bytes().iter().filter(|&&b| b == b'n').count();
            if now > deals {
                assert!(g.clock - dealt_at >= LEAVE_GUARD, "seed {seed}: hand {now} was dealt {} s after the one before", g.clock - dealt_at);
                (deals, dealt_at) = (now, g.clock);
            }
            check(&g);
        }
        g
    }

    fn five() -> XiDach {
        let mut g = game(FIVE_DEAL, vec2(390.0, 844.0));
        let next = g.lay.next.center();
        tap(&mut g, next);
        g
    }

    fn five_step(g: &mut XiDach) -> usize {
        g.update(LEAVE_GUARD, &Input::default());
        let (at, before) = (if value(g.table.player()).points < 17 { g.lay.hit } else { g.lay.stand }, g.table.player().len());
        tap(g, at.center());
        before
    }

    fn reason(g: &XiDach) -> String {
        let mut why = String::new();
        g.end_reason(&mut why);
        why
    }

    fn hand(s: &str) -> Vec<Card> {
        s.split_whitespace().map(|w| Card::parse(w).unwrap()).collect()
    }

    #[test]
    fn the_score_limits_on_the_server_are_the_engines() {
        assert_eq!(proto::XI_DACH_MAX_SCORE, MAX_SCORE);
        assert_eq!(proto::XI_DACH_LAST_HAND, PROFIT_CAP + HAND_SCORE);
    }

    #[test]
    fn a_run_played_by_taps_scores_the_engines_tally_and_moves_the_table_only_through_apply() {
        let (mut won, mut lost) = (0, 0);
        for seed in 0..60 {
            assert_eq!((game(seed, vec2(390.0, 844.0)).score(), game(seed, vec2(390.0, 844.0)).dealt), (0, false));
            let g = played(seed, |g| {
                assert_eq!(Table::play(seed, &moves(&g.table.bytes())).as_ref(), Ok(&g.table), "seed {seed}");
                if let (true, Some(s)) = (g.dealt, g.table.settled()) {
                    assert!(g.change == i64::from(s.units) * i64::from(STAKE) || g.table.chips() == 0, "seed {seed}: shows {} for {s:?}", g.change);
                }
            });
            assert_ne!(g.status(), Status::Running, "seed {seed}");
            let tally = replay(seed, &g.table.bytes()).unwrap();
            assert_eq!((g.score(), g.status() == Status::Won), (tally.score, tally.won), "seed {seed}");
            let hands = g.table.hand_no();
            let whole = match hands < HANDS {
                true => filled(S::XdWhyBroke, &[hands]),
                false => format!("{} · {} {}", filled(S::XdWhy, &[g.table.wins(), HANDS]), num(i64::from(g.table.chips()), false), tr(S::PkStartChips)),
            };
            assert_eq!(reason(&g), whole, "seed {seed}");
            if tally.won {
                won += 1;
            } else {
                lost += 1;
            }
        }
        assert!(won > 10 && lost > 10, "{won} won, {lost} lost");
    }

    #[test]
    fn a_run_that_runs_out_of_chips_ends_early_lost_and_says_after_how_many_hands() {
        let broke = |&seed: &u64| {
            let mut t = Table::deal(seed);
            while !t.is_over() {
                t.apply(0, policy(t.settled().is_some(), t.player())).unwrap();
            }
            t.hand_no() < HANDS
        };
        let seed = (0..5000).find(broke).expect("a run that runs out of chips");
        let g = played(seed, |_| {});
        let hands = g.table.hand_no();
        assert!(hands < HANDS && g.table.chips() < STAKE, "seed {seed}: {hands} hands, {} chips", g.table.chips());
        assert_eq!((g.status(), g.score()), (Status::Lost, g.table.wins() * HAND_SCORE));
        assert_eq!(reason(&g), filled(S::XdWhyBroke, &[hands]));
        assert!(g.buttons().iter().all(Option::is_none), "no button deals an eleventh hand");
    }

    #[test]
    fn the_quickest_taps_win_no_faster_than_the_server_allows() {
        let mut fastest = f32::MAX;
        for seed in 0..1500 {
            let g = played(seed, |_| {});
            if g.status() == Status::Won {
                fastest = fastest.min(g.clock);
            }
        }
        let floor = (HANDS - 1) as f32 * LEAVE_GUARD;
        assert!(fastest >= floor && fastest < 60.0, "the quickest win took {fastest} s: ten deals, each a guard after the one before (`played`)");
        assert!(floor >= proto::XI_DACH_MIN_WIN_SECONDS as f32, "{floor}");
    }

    #[test]
    fn a_run_is_over_the_frame_its_last_hand_settles_and_running_on_every_frame_before() {
        let (mut early, mut whole) = (0, 0);
        for seed in 0..40 {
            let mut settled_at = None;
            let g = played(seed, |g| {
                let last = g.dealt && g.table.settled().is_some() && (g.table.hand_no() == HANDS || g.table.chips() < STAKE);
                assert_eq!(g.status() != Status::Running, last, "seed {seed}, hand {}", g.table.hand_no());
                assert_eq!(g.spot(), if last { g.lay.last } else { g.lay.line }, "the last result is drawn once, clear of the results card");
                let mut targets = Vec::new();
                g.targets(&mut targets);
                assert_eq!(targets.iter().any(|t| t.0 == "status"), g.status_line().is_some(), "the status target is there only with its line");
                if last {
                    settled_at.get_or_insert(g.clock);
                }
            });
            assert_eq!(settled_at, Some(g.clock), "seed {seed}: the run ended on the frame its last hand settled");
            assert_eq!(g.later, None, "seed {seed}: the last hand leaves its moment to the hub's sound");
            assert!(g.score() == g.table.tally().score && g.buttons().iter().all(Option::is_none), "seed {seed}");
            if g.table.hand_no() < HANDS {
                early += 1;
            } else {
                whole += 1;
            }
        }
        assert!(early > 0 && whole > 0, "{early} runs ended early for lack of chips, {whole} played all ten hands");
    }

    #[test]
    fn the_card_is_titled_by_the_chips_against_the_start_ahead_level_or_behind() {
        let mut seen = [0; 3];
        for seed in 0..300 {
            let g = XiDach::finished(seed);
            let (word, i) = match g.table.chips().cmp(&START_CHIPS) {
                std::cmp::Ordering::Greater => (S::XdRunWon, 0),
                std::cmp::Ordering::Equal => (S::XdRunEven, 1),
                std::cmp::Ordering::Less => (S::XdRunLost, 2),
            };
            assert_eq!((g.end_word(), g.status() == Status::Won), (word, i == 0), "seed {seed}: {} chips", g.table.chips());
            seen[i] += 1;
        }
        assert!(seen.iter().all(|&n| n > 10), "{seen:?} runs ended ahead, level and behind");
    }

    #[test]
    fn a_tap_in_a_guard_a_bounced_hit_and_a_press_held_through_the_guard_do_nothing() {
        let seed = (0..).find(|&s| {
            let low = |t: &Table| t.settled().is_none() && value(t.player()).points < MIN_STAND;
            low(&Table::deal(s)) && Table::play(s, &[Move::Hit]).is_ok_and(|t| low(&t))
        });
        let mut g = game(seed.unwrap(), vec2(390.0, 844.0));
        let (next, hit, stand) = (g.lay.next.center(), g.lay.hit.center(), g.lay.stand.center());
        tap(&mut g, next);
        assert!(g.dealt && g.guard > 0.0);
        tap(&mut g, hit);
        assert!(g.table.bytes().is_empty(), "a Hit in the guard after Deal draws nothing");
        g.update(LEAVE_GUARD, &Input::default());
        let before = g.table.clone();
        tap(&mut g, stand);
        assert_eq!(g.table, before, "Stand under 16 is refused");
        tap(&mut g, hit);
        assert_eq!((g.table.bytes(), g.guard > 0.0), (b"h".to_vec(), true));
        tap(&mut g, hit);
        assert_eq!(g.table.bytes(), b"h", "a bounced second tap on Hit draws no second card");
        g.update(HIT_GUARD, &Input::default());
        while g.table.settled().is_none() {
            let at = if value(g.table.player()).points < MIN_STAND { hit } else { stand };
            tap(&mut g, at);
            g.update(HIT_GUARD, &Input::default());
        }
        let settled = g.table.clone();
        assert!(g.guard > 0.0);
        tap(&mut g, next);
        assert_eq!(g.table, settled, "a second tap where Stand was does not deal the next hand at once");
        frame(&mut g, next, true, true);
        g.update(LEAVE_GUARD, &Input { pointer: next, pointer_down: true, ..Input::default() });
        assert!(g.guard <= 0.0);
        frame(&mut g, next, false, false);
        assert_eq!(g.table, settled, "a press that went down on the grey Next does not fire when Next turns on under it");
        tap(&mut g, next);
        assert_eq!(g.table.hand_no(), 2);
    }

    #[test]
    fn a_listed_run_is_ranked_unless_it_is_a_test_run() {
        let g = XiDach::new();
        assert!(g.listed() && g.ranked());
        assert!(!XiDach::in_a_test_run().ranked(), "a ?seed= run is never ranked");
    }

    #[test]
    fn cards_slide_in_the_dealers_turn_and_the_chips_move_each_under_200_ms_and_not_under_reduced_motion() {
        const { assert!(SLIDE < 0.2 && FLIP < 0.2 && CHIPS_MOVE < 0.2) };
        let mut g = five();
        assert_eq!(g.from, (0, 0), "every card of a new hand slides in");
        assert!(g.motion(SLIDE) < 1.0);
        g.update(SLIDE, &Input::default());
        assert_eq!(g.motion(SLIDE), 1.0);
        while g.table.settled().is_none() {
            let before = five_step(&mut g);
            if g.table.settled().is_none() {
                assert_eq!(g.from, (before, 2), "only the drawn card slides");
            }
        }
        assert_eq!((g.flip, g.change), (2, 200), "the dealer's two hidden cards turn at the reveal, and the chips won move");
        assert!(g.motion(FLIP) < 1.0 && g.motion(CHIPS_MOVE) < 1.0, "both are under way on the frame of the tap");
        crate::lobby::set_reduced_motion(true);
        assert_eq!((g.motion(SLIDE), g.motion(FLIP), g.motion(CHIPS_MOVE)), (1.0, 1.0, 1.0));
        crate::lobby::set_reduced_motion(false);
        g.update(0.2, &Input::default());
        assert_eq!((g.motion(FLIP), g.motion(CHIPS_MOVE)), (1.0, 1.0));
    }

    #[test]
    fn a_settled_hand_names_what_decided_it_and_sounds_by_its_outcome() {
        crate::i18n::set_lang(crate::i18n::Lang::En);
        let cases = [
            ("As Kh", "9s 9h", Some("Xì dách"), Sfx::Bonus),
            ("Ah Ad", "9s 9h", Some("Two aces"), Sfx::Bonus),
            ("2s 3h 4d 5c 6s", "9s 9c", Some("Five cards 20"), Sfx::Score),
            ("Ks 8h", "9s 9c 7d", Some("Dealer bust"), Sfx::Score),
            ("Ks 8h", "9s 7c", None, Sfx::Score),
            ("Ks 8h 7d", "9s 7c", Some("Bust"), Sfx::Fold),
            ("Ks 8h", "Ac Kd", Some("Dealer Xì dách"), Sfx::Fold),
            ("Ks 8h", "Ac Ad", Some("Dealer two aces"), Sfx::Fold),
            ("Ks 8h", "2s 3h 4d 5c 4s", Some("Dealer five cards 18"), Sfx::Fold),
            ("Ks 8h 7d", "2s 3h 4d 5c 4s", Some("Dealer five cards 18"), Sfx::Fold),
            ("Ks 8h", "9s 9c", None, Sfx::Knock),
        ];
        for (player, dealer, name, sfx) in cases {
            let s = settle(&hand(player), &hand(dealer));
            assert_eq!((why(s).as_deref(), sound_of(s)), (name, sfx), "{player} v {dealer}");
            assert_eq!(sounds(Some(s), true, false), (Some(Sfx::Flip), Some(sfx)), "the cards turn, then the hand's one sound");
            assert_eq!(sounds(Some(s), false, false), (Some(Sfx::CardDeal), Some(sfx)), "settled at the deal, no card turns");
            assert_eq!(sounds(Some(s), true, true), (None, None), "the run's last hand leaves the moment to the hub's Win or Lose");
        }
        assert_eq!(sounds(None, false, false), (Some(Sfx::CardDeal), None));
        for calm in [false, true] {
            crate::lobby::set_reduced_motion(calm);
            let mut g = five();
            assert!(!g.score_sound(), "the hub adds no sound of its own to a hand's");
            assert_eq!(g.later, None, "a card dealt is one sound, at once");
            while g.table.settled().is_none() {
                five_step(&mut g);
            }
            let wait = if calm { 0.0 } else { FLIP };
            assert_eq!(g.later, Some((g.clock + wait, Sfx::Score)), "the hand's sound waits for the cards to turn, and not at all when they do not");
            g.update(FLIP, &Input::default());
            assert_eq!(g.later, None);
        }
        crate::lobby::set_reduced_motion(false);
        let mut g = game(NATURAL_DEAL, vec2(390.0, 844.0));
        let next = g.lay.next.center();
        tap(&mut g, next);
        assert_eq!((g.flip, g.later), (0, Some((g.clock + FLIP, Sfx::Bonus))), "a xì dách at the deal turns no card");
    }

    #[test]
    fn the_harness_deals_open_on_a_natural_and_on_a_ngu_linh() {
        let t = Table::deal(NATURAL_DEAL);
        assert_eq!(t.settled().map(|s| (s.player, s.verdict)), Some((Kind::XiDach, Verdict::Won)));
        let mut g = five();
        while g.table.settled().is_none() {
            five_step(&mut g);
        }
        assert!(matches!(kind(g.table.player()), Kind::NguLinh(_)) && g.table.hand_no() == 1, "{:?}", g.table.player());
    }

    #[test]
    fn the_bar_says_what_a_run_is_before_the_first_deal_then_where_it_stands() {
        crate::i18n::set_lang(crate::i18n::Lang::En);
        let mut g = game(NATURAL_DEAL, vec2(390.0, 844.0));
        let line = |g: &XiDach| {
            let mut out = String::new();
            g.bar_line(&mut out);
            out
        };
        assert_eq!(line(&g), "10 hands · 1,000 chips");
        let next = g.lay.next.center();
        tap(&mut g, next);
        assert_eq!(line(&g), "Hand 1 of 10 · 1,200 chips");
    }

    #[test]
    fn play_again_starts_a_fresh_run_and_the_card_keeps_the_sessions_best() {
        crate::i18n::set_lang(crate::i18n::Lang::En);
        let (mut g, mut best) = (played(3, |_| {}), 0);
        for seed in 4..8 {
            best = best.max(g.score());
            let mut line = String::new();
            g.best_line(&mut line);
            assert_eq!(line, format!("Best this session {best}"));
            g.reset();
            assert_eq!((g.status(), g.score(), g.dealt, g.over(), g.guard), (Status::Running, 0, false, false, 0.0));
            g.start(seed);
            while g.status() == Status::Running {
                let at = if g.guard > 0.0 || g.over() { Vec2::ZERO } else { match policy(g.settled(), g.table.player()) {
                    Move::Hit => g.lay.hit.center(),
                    Move::Stand => g.lay.stand.center(),
                    Move::Next => g.lay.next.center(),
                } };
                tap(&mut g, at);
            }
        }
    }

    #[test]
    fn a_hand_says_when_its_ace_counts_one() {
        crate::i18n::set_lang(crate::i18n::Lang::En);
        assert_eq!(words(&hand("As 5h 2d")), "17 points");
        assert_eq!(words(&hand("As 5h 2d 3c")), "11 points · A = 1");
        assert_eq!(words(&hand("As 6h 6d")), "13 points · A = 1");
        assert_eq!(words(&hand("Ks 6h")), "16 points");
        assert_eq!(words(&hand("As 2h 3d 4c 5s")), "Five cards 15");
    }

    #[test]
    fn the_first_screen_says_what_a_run_is_in_the_engines_numbers() {
        use crate::i18n::{num_in, set_lang, Lang};
        for lang in [Lang::En, Lang::Vi] {
            set_lang(lang);
            for form in tr(S::XdIntro).split('\n') {
                for n in [HANDS.to_string(), num_in(lang, i64::from(START_CHIPS), false), STAKE.to_string()] {
                    assert!(form.contains(&n), "{lang:?}: {form:?} lacks {n}");
                }
            }
        }
        set_lang(Lang::En);
        let g = game(1, vec2(390.0, 844.0));
        assert_eq!(g.status_line().map(|l| l.1).as_deref(), Some(tr(S::XdIntro)));
    }

    #[test]
    fn every_status_ink_reads_at_4_5_to_1_on_its_surface_on_both_felts() {
        let light = |c: Color| {
            let f = |v: f32| if v <= 0.03928 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) };
            0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b)
        };
        for blue in [false, true] {
            let p = crate::theme::pal(blue);
            for felt in [p.felt_c, p.felt_e] {
                let mix = |a: f32, b: f32| a * SURFACE + b * (1.0 - SURFACE);
                let under = light(Color::new(mix(p.s1.r, felt.r), mix(p.s1.g, felt.g), mix(p.s1.b, felt.b), 1.0));
                for ink in [p.pos, p.neg, p.text_hi, p.text_mid] {
                    let ratio = (light(ink) + 0.05) / (under + 0.05);
                    assert!(ratio >= 4.5, "blue {blue}: {ink:?} is {ratio:.2}:1");
                }
            }
        }
    }

    #[test]
    fn the_buttons_and_lines_fit_and_every_target_is_44_or_more_at_every_harness_size_in_both_languages() {
        use crate::common::tests::font_width;
        use crate::i18n::{set_lang, Lang};
        let mut windows = crate::table::tests::windows();
        for size in [vec2(390.0, 844.0), vec2(844.0, 390.0), vec2(768.0, 1024.0), vec2(1100.0, 700.0), vec2(667.0, 375.0), vec2(360.0, 640.0), vec2(320.0, 568.0)] {
            windows.push((size, Insets::default()));
        }
        for lang in [Lang::En, Lang::Vi] {
            set_lang(lang);
            for &(size, inset) in &windows {
                let lay = Lay::new(size, inset);
                for (r, s) in [(lay.hit, S::XdHit), (lay.stand, S::XdStand), (lay.next, S::XdNext), (lay.next, S::XdDeal)] {
                    let room = r.w - 12.0;
                    assert!(font_width(tr(s), kit::FLOOR) <= room + 0.5, "{lang:?} {size}: {:?} is cut in {room}", tr(s));
                    assert!(r.w >= 44.0 && r.h >= 44.0 && r.x >= 0.0 && r.y >= lay.top && r.right() <= size.x && r.bottom() <= size.y, "{size} {inset:?}: {r:?}");
                }
                assert!(!lay.hit.overlaps(&lay.stand), "{size}");
                let hand_line = format!("{} · {} · {}", tr(S::XdDealer), filled(S::XdPoints, &[21]), tr(S::XdAceOne));
                assert!(font_width(&hand_line, size::CAPTION) <= lay.cards.w, "{lang:?} {size}: {hand_line:?}");
                let result = format!("{} {}", tr(S::XdLost), num(-300, true));
                for r in [lay.line, lay.last] {
                    assert!(font_width(&result, size::LABEL) <= r.w - 16.0, "{lang:?} {size}: {result:?} in {r:?}");
                    assert!(r.x >= 0.0 && r.y >= lay.top && r.right() <= size.x && r.bottom() <= size.y, "{size} {inset:?}: {r:?}");
                }
                let won = format!("{} {}", tr(S::XdWon), num(300, true));
                let named = [filled(S::XdFive, &[21]), tr(S::XdTwoAces).to_string(), tr(S::XdAceTen).to_string(), tr(S::XdDealerBust).to_string(), tr(S::XdDealerAceTen).to_string(), tr(S::XdDealerTwoAces).to_string(), filled(S::XdDealerFive, &[21])];
                for name in named {
                    let long = format!("{name} · {won}");
                    assert!(font_width(&long, size::LABEL) <= lay.line.w - 16.0, "{lang:?} {size}: {long:?} in {:?}", lay.line);
                    let two_lines = lay.last.h > 40.0;
                    assert!(!two_lines || font_width(&name, size::CAPTION) <= lay.last.w - 16.0, "{lang:?} {size}: {name:?} is {} wide on its own line in {:?}", font_width(&name, size::CAPTION), lay.last);
                    assert_eq!(two_lines, !Mode::of(size).upright(), "{size}: a wide window names the hand over its result");
                }
                let bar = format!("{} · {} {}", filled(S::XdHands, &[HANDS]), num(i64::from(START_CHIPS), false), tr(S::PkStartChips));
                assert!(bar.chars().count() <= 40, "{bar}");
                let short = tr(S::XdIntro).split('\n').next_back().unwrap();
                for line in [short, tr(S::XdNeed)] {
                    assert!(font_width(line, size::CAPTION) <= lay.line.w - 16.0, "{lang:?} {size}: {line:?}");
                }
                let dealer_bottom = lay.dealer_y + DEALER * lay.card * CARD_RATIO;
                assert!(lay.card >= 44.0 && lay.line.y >= dealer_bottom && lay.line.bottom() <= lay.player_y - 24.0, "{size} {inset:?}: card {}, line {:?}", lay.card, lay.line);
                assert!(lay.cards.x + (lay.cards.w - lay.card * (1.0 + 4.0 * SPREAD)) / 2.0 >= 0.0, "{size}: five cards fit across");
                let stuck = if Mode::of(size).upright() { lay.hit.y } else { size.y };
                assert!(lay.player_y + lay.card * CARD_RATIO <= stuck, "{size} {inset:?}: the hand runs into the buttons");
            }
        }
        set_lang(Lang::En);
    }
}
