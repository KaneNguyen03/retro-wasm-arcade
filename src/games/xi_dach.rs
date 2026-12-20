//! Xì dách: a run of ten hands against the dealer bot, with practice chips.
//! The rules, the bot and the score are `cards::xi_dach`'s; this file deals
//! the run, lays the table out in the window, turns taps on Hit, Stand and
//! Next into moves and draws the table. Not listed yet (`docs/cards.md`,
//! "Xì dách in the arcade").

use super::{ArcadeGame, Chrome, Input, Stat, Status, TouchControls};
use crate::art;
use crate::card_ui::LEAVE_GUARD;
use crate::cards_art::{self as deck, PLAIN};
use crate::i18n::{fill, filled, num, tr, S};
use crate::kit::{self, Press};
use crate::table::{self, Mode, CARD_RATIO};
use crate::ui::{size, Insets};
use cards::xi_dach::{kind, value, Kind, Move, Table, Verdict, HANDS, MIN_STAND, START_CHIPS};
use cards::{Card, Game, Rank, Suit};
use macroquad::prelude::*;
use std::fmt::Write;

const HOLD: f32 = 2.0;
const SPREAD: f32 = 0.72;
const DEALER: f32 = 0.8;
const COLUMN_W: f32 = 220.0;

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
}

impl Lay {
    fn new(size: Vec2, inset: Insets) -> Lay {
        let top = inset.top + table::bar(size);
        let area = Rect::new(inset.left + 8.0, top + 8.0, size.x - inset.left - inset.right - 16.0, size.y - top - inset.bottom - 16.0);
        let (cards, hit, stand, next) = if Mode::of(size).upright() {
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
        Lay { size, top, cards, card, dealer_y: cards.y + 28.0 + 0.35 * spare, player_y: cards.bottom() - card * CARD_RATIO, hit, stand, next }
    }

    fn middle(&self) -> f32 {
        (self.dealer_y + DEALER * self.card * CARD_RATIO + self.player_y - 28.0) / 2.0 + 8.0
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
    test_run: bool,
}

fn words(k: Kind) -> String {
    match k {
        Kind::Quac => tr(S::XdBust).to_string(),
        Kind::Points(points) => filled(S::XdPoints, &[u32::from(points)]),
        Kind::NguLinh(points) => filled(S::XdFive, &[u32::from(points)]),
        Kind::XiDach => tr(S::XdAceTen).to_string(),
        Kind::XiBang => tr(S::XdTwoAces).to_string(),
    }
}

fn put(s: S, args: &[String]) -> String {
    args.iter().fold(tr(s).to_string(), |t, arg| t.replacen("{}", arg, 1))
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
            test_run: crate::harness::testing(),
        }
    }

    #[cfg(test)]
    pub fn in_a_test_run() -> Self {
        Self { test_run: true, ..Self::new() }
    }

    fn start(&mut self, seed: u64) {
        (self.table, self.dealt, self.clock, self.guard, self.over_at, self.change) = (Table::deal(seed), false, 0.0, 0.0, 0.0, 0);
        self.taps.cancel();
    }

    fn settled(&self) -> bool {
        !self.dealt || self.table.settled().is_some()
    }

    fn play(&mut self, mv: Move) {
        let before = if self.dealt { self.table.chips() } else { START_CHIPS };
        if !self.dealt {
            self.dealt = true;
        } else if self.table.apply(0, mv).is_err() {
            return;
        }
        self.change = i64::from(self.table.chips()) - i64::from(before);
        if mv != Move::Hit || self.settled() {
            self.guard = LEAVE_GUARD;
        }
        if self.table.is_over() {
            self.over_at = self.clock;
        }
    }

    fn over(&self) -> bool {
        self.dealt && self.table.is_over()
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

    fn draw_buttons(&self) {
        let depth = |r: Rect| self.taps.depth(r);
        let ready = self.guard <= 0.0;
        if self.over() {
            return;
        }
        if self.settled() {
            let label = tr(if self.dealt { S::XdNext } else { S::XdDeal });
            return kit::button(self.lay.next, label, kit::Kind::Primary, ready, depth(self.lay.next), kit::field_k());
        }
        let stand = value(self.table.player()).points >= MIN_STAND;
        kit::button(self.lay.hit, tr(S::XdHit), kit::Kind::Secondary, ready, depth(self.lay.hit), kit::field_k());
        kit::button(self.lay.stand, tr(S::XdStand), kit::Kind::Primary, ready && stand, depth(self.lay.stand), kit::field_k());
    }

    fn result_line(&self) -> Option<(String, Color)> {
        let p = deck::pal();
        if !self.dealt {
            return None;
        }
        let Some(s) = self.table.settled() else {
            let low = value(self.table.player()).points < MIN_STAND;
            return low.then(|| (tr(S::XdNeed).to_string(), p.text_mid));
        };
        Some(match s.verdict {
            Verdict::Won => (put(S::XdWon, &[num(self.change, true)]), p.pos),
            Verdict::Tie => (tr(S::XdTie).to_string(), p.text_hi),
            Verdict::Lost => (put(S::XdLost, &[num(self.change, true)]), p.neg),
        })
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
        false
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
        if self.over() || self.guard > 0.0 {
            return;
        }
        let tapped = |r: Rect| self.taps.tapped(r);
        let mv = match self.settled() {
            true => tapped(self.lay.next).then_some(Move::Next),
            false if tapped(self.lay.hit) => Some(Move::Hit),
            false => tapped(self.lay.stand).then_some(Move::Stand),
        };
        if let Some(mv) = mv {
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
                let _ = write!(dealer, " · {}", words(kind(self.table.dealer())));
            }
            kit::label(&dealer, x, self.lay.dealer_y - 10.0, size::LABEL, room, size::CAPTION, pal.text_hi, 0.5);
            self.draw_hand(self.table.dealer(), self.lay.dealer_y, DEALER * self.lay.card, shown);
            kit::label(&words(kind(self.table.player())), x, self.lay.player_y - 10.0, size::LABEL, room, size::CAPTION, pal.text_hi, 0.5);
            self.draw_hand(self.table.player(), self.lay.player_y, self.lay.card, true);
        }
        if let Some((line, ink)) = self.result_line() {
            kit::label(&line, x, self.lay.middle(), size::HEAD, room, size::LABEL, ink, 0.5);
        }
        self.draw_buttons();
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
        out.push_str(&put(S::XdWhy, &[self.table.wins().to_string(), HANDS.to_string(), num(i64::from(self.table.chips()), false)]));
    }

    fn shows_score(&self) -> bool {
        true
    }

    fn interrupted(&mut self) {
        self.taps.cancel();
    }

    fn bar_line(&self, out: &mut String) -> (u32, Option<i32>) {
        let (hand, chips) = if self.dealt { (self.table.hand_no(), self.table.chips()) } else { (0, START_CHIPS) };
        out.push_str(&put(S::XdLine, &[hand.to_string(), HANDS.to_string(), num(i64::from(chips), false)]));
        (0, None)
    }

    fn targets(&self, out: &mut Vec<(&'static str, Rect)>) {
        if self.over() {
            return;
        }
        if self.settled() {
            out.push(("next", self.lay.next));
        } else {
            out.extend([("hit", self.lay.hit), ("stand", self.lay.stand)]);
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

    fn wanted(g: &XiDach) -> Rect {
        if g.settled() {
            g.lay.next
        } else if value(g.table.player()).points < 17 {
            g.lay.hit
        } else {
            g.lay.stand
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
                let at = wanted(&g).center();
                tap(&mut g, at);
            }
            check(&g);
        }
        g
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
            let mut why = String::new();
            g.end_reason(&mut why);
            assert!(why.contains(&g.table.wins().to_string()) || g.table.hand_no() < HANDS, "{why}");
            if tally.won {
                won += 1;
            } else {
                lost += 1;
            }
        }
        assert!(won > 10 && lost > 10, "{won} won, {lost} lost");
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
    fn stand_waits_for_16_and_a_quick_second_tap_never_skips_a_result() {
        let seed = (0..).find(|&s| {
            let t = Table::deal(s);
            t.settled().is_none() && value(t.player()).points < MIN_STAND
        });
        let mut g = game(seed.unwrap(), vec2(390.0, 844.0));
        let next = g.lay.next.center();
        tap(&mut g, next);
        assert!(g.dealt && g.guard > 0.0);
        let stand = g.lay.stand.center();
        tap(&mut g, stand);
        assert!(g.table.bytes().is_empty(), "a tap in the guard does nothing");
        g.update(LEAVE_GUARD, &Input::default());
        let before = g.table.clone();
        tap(&mut g, stand);
        assert_eq!(g.table, before, "Stand under 16 is refused");
        while g.table.settled().is_none() && value(g.table.player()).points < MIN_STAND {
            let hit = g.lay.hit.center();
            tap(&mut g, hit);
            assert_eq!(g.guard > 0.0, g.table.settled().is_some(), "only a settling Hit arms the guard");
        }
        if g.table.settled().is_none() {
            tap(&mut g, stand);
        }
        let settled = g.table.clone();
        assert!(settled.settled().is_some() && g.guard > 0.0);
        tap(&mut g, next);
        assert_eq!(g.table, settled, "a second tap where Stand was does not deal the next hand at once");
        g.update(LEAVE_GUARD, &Input::default());
        tap(&mut g, next);
        assert_eq!(g.table.hand_no(), 2);
    }

    #[test]
    fn a_test_run_is_never_ranked_and_the_game_is_unlisted() {
        let g = XiDach::new();
        assert!(!g.listed() && !g.ranked());
        assert!(!XiDach::in_a_test_run().ranked());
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
                let longest = [format!("{} · {}", tr(S::XdDealer), filled(S::XdFive, &[21])), put(S::XdWon, &[num(300, true)]), tr(S::XdNeed).to_string()];
                for line in &longest {
                    assert!(font_width(line, size::CAPTION) <= lay.cards.w, "{lang:?} {size}: {line:?}");
                }
                let dealer_bottom = lay.dealer_y + DEALER * lay.card * CARD_RATIO;
                assert!(lay.card >= 44.0 && dealer_bottom + 40.0 < lay.player_y - 24.0, "{size} {inset:?}: card {}", lay.card);
                assert!(lay.cards.x + (lay.cards.w - lay.card * (1.0 + 4.0 * SPREAD)) / 2.0 >= 0.0, "{size}: five cards fit across");
                let stuck = if Mode::of(size).upright() { lay.hit.y } else { size.y };
                assert!(lay.player_y + lay.card * CARD_RATIO <= stuck, "{size} {inset:?}: the hand runs into the buttons");
            }
        }
        set_lang(Lang::En);
    }
}
