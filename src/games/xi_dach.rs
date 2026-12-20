//! Xì dách: a run of ten hands against the dealer bot, with practice chips.
//! The rules, the bot and the score are `cards::xi_dach`'s; this file deals
//! the run, lays the table out in the window, turns taps on Hit, Stand and
//! Next into moves and draws the table. Not listed yet (`docs/cards.md`,
//! "Xì dách in the arcade").

use super::{ArcadeGame, Chrome, Input, Stat, Status, TouchControls};
use crate::art;
use crate::card_ui::LEAVE_GUARD;
use crate::cards_art::{self as deck, PLAIN};
use crate::common::alpha;
use crate::i18n::{fill, filled, num, tr, S};
use crate::kit::{self, Press};
use crate::table::{self, Mode, CARD_RATIO};
use crate::ui::{size, Insets};
use cards::xi_dach::{kind, value, Kind, Move, Table, Verdict, HANDS, MIN_STAND, START_CHIPS};
use cards::{Card, Game, Rank, Suit};
use macroquad::prelude::*;
use std::fmt::Write;

const HOLD: f32 = 2.0;
const HIT_GUARD: f32 = 0.25;
const SPREAD: f32 = 0.72;
const DEALER: f32 = 0.8;
const COLUMN_W: f32 = 220.0;
const LINE_W: f32 = 320.0;
const LAST_W: f32 = 140.0;
const SURFACE: f32 = 0.92;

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
        let last = if upright { Rect { y: area.y, ..line } } else { Rect::new(area.right() - LAST_W, next.center().y - 18.0, LAST_W, 36.0) };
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
    over_at: f32,
    change: i64,
    listed: bool,
    test_run: bool,
}

fn words(cards: &[Card]) -> String {
    match kind(cards) {
        Kind::Quac => tr(S::XdBust).to_string(),
        Kind::Points(points) => {
            let mut line = filled(S::XdPoints, &[u32::from(points)]);
            if !value(cards).soft && cards.iter().any(|card| card.rank() == Rank::ACE) {
                let _ = write!(line, " · {}", tr(S::XdAceOne));
            }
            line
        }
        Kind::NguLinh(points) => filled(S::XdFive, &[u32::from(points)]),
        Kind::XiDach => tr(S::XdAceTen).to_string(),
        Kind::XiBang => tr(S::XdTwoAces).to_string(),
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
            over_at: 0.0,
            change: 0,
            listed: false,
            test_run: crate::harness::testing(),
        }
    }

    #[cfg(test)]
    pub fn last_spot(size: Vec2) -> Rect {
        Lay::new(size, Insets::default()).last
    }

    fn start(&mut self, seed: u64) {
        (self.table, self.dealt, self.clock, self.guard, self.over_at, self.change) = (Table::deal(seed), false, 0.0, 0.0, 0.0, 0);
        self.taps.cancel();
    }

    fn settled(&self) -> bool {
        !self.dealt || self.table.settled().is_some()
    }

    fn over(&self) -> bool {
        self.dealt && self.table.is_over()
    }

    fn play(&mut self, mv: Move) {
        let before = if self.dealt { self.table.chips() } else { START_CHIPS };
        if !self.dealt {
            self.dealt = true;
        } else if self.table.apply(0, mv).is_err() {
            return;
        }
        self.change = i64::from(self.table.chips()) - i64::from(before);
        self.guard = if mv == Move::Hit && !self.settled() { HIT_GUARD } else { LEAVE_GUARD };
        if self.table.is_over() {
            self.over_at = self.clock;
        }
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

    fn status_line(&self) -> Option<(String, Color, f32)> {
        let p = deck::pal();
        if !self.dealt {
            return Some((tr(S::XdIntro).to_string(), p.text_hi, size::LABEL));
        }
        let Some(s) = self.table.settled() else {
            let low = value(self.table.player()).points < MIN_STAND;
            return low.then(|| (tr(S::XdNeed).to_string(), p.text_mid, size::LABEL));
        };
        let amount = num(self.change, true);
        Some(match s.verdict {
            Verdict::Won => (format!("{} {amount}", tr(S::XdWon)), p.pos, size::HEAD),
            Verdict::Tie => (tr(S::XdTie).to_string(), p.text_hi, size::HEAD),
            Verdict::Lost => (format!("{} {amount}", tr(S::XdLost)), p.neg, size::HEAD),
        })
    }

    fn draw_line(&self, r: Rect) {
        let Some((text, ink, size)) = self.status_line() else { return };
        let p = deck::pal();
        kit::surface(r, 12.0, alpha(p.s1, SURFACE), p.line);
        let floor = if size > size::LABEL { size::LABEL } else { size::CAPTION };
        kit::label(&text, r.center().x, r.center().y + size * 0.36, size, r.w - 16.0, floor, ink, 0.5);
    }

    fn draw_hand(&self, cards: &[Card], y: f32, w: f32, up: bool) {
        let step = w * SPREAD;
        let x0 = self.lay.cards.center().x - (w + step * cards.len().saturating_sub(1) as f32) / 2.0;
        for (i, &card) in cards.iter().enumerate() {
            let c = vec2(x0 + i as f32 * step + w / 2.0, y + w * CARD_RATIO / 2.0);
            if up {
                deck::face(c, w, card, PLAIN, self.clock);
            } else {
                deck::back(c, w, 0.0);
            }
        }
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

    fn listed(&self) -> bool {
        self.listed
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
        self.start(u64::from(macroquad::rand::rand()) << 32 | u64::from(macroquad::rand::rand()));
    }

    fn update(&mut self, dt: f32, input: &Input) {
        self.clock += dt;
        self.guard = (self.guard - dt).max(0.0);
        self.taps.feed(dt, input.pointer, input.pointer_pressed, input.pointer_down);
        let buttons = self.buttons();
        self.taps.track(|p| buttons.iter().flatten().any(|b| b.2 && b.0.contains(p)));
        if let Some(&(_, mv, _)) = buttons.iter().flatten().find(|b| b.2 && self.taps.tapped(b.0)) {
            self.play(mv);
        }
    }

    fn draw(&self) {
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
            self.draw_hand(self.table.dealer(), self.lay.dealer_y, DEALER * self.lay.card, shown);
            kit::label(&words(self.table.player()), x, self.lay.player_y - 10.0, size::LABEL, room, size::CAPTION, pal.text_hi, 0.5);
            self.draw_hand(self.table.player(), self.lay.player_y, self.lay.card, true);
        }
        self.draw_line(self.lay.line);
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
        match (self.over() && self.clock >= self.over_at + HOLD, self.table.tally().won) {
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

    fn shows_score(&self) -> bool {
        true
    }

    fn interrupted(&mut self) {
        self.taps.cancel();
    }

    fn bar_line(&self, out: &mut String) -> (u32, Option<i32>) {
        let (hand, held) = if self.dealt { (self.table.hand_no(), self.table.chips()) } else { (0, START_CHIPS) };
        fill(out, tr(S::XdLine), &[hand, HANDS]);
        chips(out, held);
        (0, None)
    }

    fn targets(&self, out: &mut Vec<(&'static str, Rect)>) {
        out.extend(self.buttons().into_iter().flatten().map(|(r, mv, _)| (["hit", "stand", "next"][mv as usize], r)));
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
    use cards::xi_dach::{replay, HAND_SCORE, MAX_SCORE, PROFIT_CAP, STAKE};

    const STEP: f32 = 1.0 / 60.0;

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
            check(&g);
        }
        g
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
        let floor = (HANDS - 1) as f32 * LEAVE_GUARD + HOLD;
        assert!(floor >= proto::XI_DACH_MIN_WIN_SECONDS as f32 + 2.0, "{floor}");
        assert!(fastest >= floor && fastest < 60.0, "the quickest win took {fastest} s");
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
    fn once_listed_a_run_is_ranked_unless_it_is_a_test_run() {
        let g = XiDach::new();
        assert!(!g.listed() && !g.ranked(), "unlisted today");
        assert!(XiDach { listed: true, ..XiDach::new() }.ranked());
        assert!(!XiDach { listed: true, test_run: true, ..XiDach::new() }.ranked(), "a ?seed= run is never ranked");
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
        assert_eq!(g.status_line().map(|l| l.0).as_deref(), Some(tr(S::XdIntro)));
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
