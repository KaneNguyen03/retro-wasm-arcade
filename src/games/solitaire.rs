//! Xếp bài (Solitaire): Klondike for one player, draw one. The rules are
//! `cards::solitaire`'s; this file deals a deal the hints win, lays the
//! piles out in the window, turns taps and drags into moves and draws the
//! table. A tap on a pile plays its best move; a second tap, at once, on the
//! pile the card went to plays that card's next place. A hint shows a move
//! and costs `HINT_COST`; an undo costs `UNDO_COST`. New deal ends the run:
//! one deal is one run (`docs/cards.md`, "Solitaire in the arcade").

use super::{ArcadeGame, Chrome, Input, Stat, Status, TouchControls};
use crate::art::{self, ease_out};
use crate::cards_art::{self as deck, Look, PLAIN};
use crate::common::alpha;
use crate::i18n::{fill, filled, tr, S};
use crate::kit::{self, Press};
use crate::sound::{self, Sfx};
use crate::table::{self, Mode, CARD_RATIO};
use crate::ui::Insets;
use cards::solitaire::{of_face, Move, Table, COLUMNS, SURE_SEED};
use cards::{Card, Game, Suit};
use macroquad::prelude::*;
use std::fmt::Write;

const AGAIN_SECONDS: f32 = 1.0;
const DRAG: f32 = 8.0;
const BUTTON_W: f32 = 132.0;
const LABELS_W: f32 = 200.0;
const HINT_COST: u32 = 10;
const UNDO_COST: u32 = 5;
const SLIDE_SECONDS: f32 = 0.12;
const NUDGE_SECONDS: f32 = 0.2;
const CONFIRM_MOVES: usize = 10;
const CONFIRM_SECONDS: f32 = 3.0;
const NAMES: [&str; 13] = ["stock", "waste", "home0", "home1", "home2", "home3", "col0", "col1", "col2", "col3", "col4", "col5", "col6"];

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Pile {
    Stock,
    Waste,
    Home(u8),
    Column(u8),
}

const PILES: [Pile; 13] = [
    Pile::Stock,
    Pile::Waste,
    Pile::Home(0),
    Pile::Home(1),
    Pile::Home(2),
    Pile::Home(3),
    Pile::Column(0),
    Pile::Column(1),
    Pile::Column(2),
    Pile::Column(3),
    Pile::Column(4),
    Pile::Column(5),
    Pile::Column(6),
];

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum End {
    Won,
    Stuck,
    OutOfMoves,
    Dealt,
}

struct Lay {
    size: Vec2,
    top: f32,
    card: f32,
    gap: f32,
    stock: Rect,
    waste: Rect,
    homes: [Rect; 4],
    columns: [Rect; 7],
    undo: Rect,
    hint: Rect,
    deal: Rect,
    banner: Rect,
}

impl Lay {
    fn new(size: Vec2, inset: Insets) -> Lay {
        let top = inset.top + table::bar(size);
        let area = Rect::new(inset.left + 4.0, top + 4.0, size.x - inset.left - inset.right - 8.0, size.y - top - inset.bottom - 8.0);
        let gap = (area.w * 0.014).max(4.0);
        let fits_worst = |room: f32| room / (6.0 * 0.11 + 12.0 * 0.39 + CARD_RATIO);
        if Mode::of(size).upright() {
            let cw = ((area.w - 6.0 * gap) / 7.0).min(90.0);
            let ch = cw * CARD_RATIO;
            let x0 = area.x + (area.w - 7.0 * cw - 6.0 * gap) / 2.0;
            let at = |i: u8, y: f32| Rect::new(x0 + f32::from(i) * (cw + gap), y, cw, ch);
            let bw = ((area.w - 16.0) / 3.0).min(BUTTON_W);
            let row = |i: f32| Rect::new(area.center().x - 1.5 * bw - 8.0 + i * (bw + 8.0), area.bottom() - 44.0, bw, 44.0);
            let tab = area.y + ch + 2.0 * gap;
            let column = |i: u8| Rect { h: area.bottom() - 44.0 - gap - tab, ..at(i, tab) };
            let banner = Rect::new(area.x, area.bottom() - 100.0, area.w, 44.0);
            let (undo, hint, deal) = (row(0.0), row(1.0), row(2.0));
            return Lay { size, top, card: cw, gap, stock: at(0, area.y), waste: at(1, area.y), homes: [3, 4, 5, 6].map(|i| at(i, area.y)), columns: [0, 1, 2, 3, 4, 5, 6].map(column), undo, hint, deal, banner };
        }
        let tall = ((area.h - 3.0 * gap) / 4.0 / CARD_RATIO).min(fits_worst(area.h)).min(80.0);
        let gap = gap.max(45.0 - tall);
        let pair = 2.0 * 44.0 + 6.0;
        let cw = ((area.w - pair - 8.0 * gap) / 8.0).min(tall);
        let ch = cw * CARD_RATIO;
        let (base, slack) = (pair.max(cw), (area.w - pair.max(cw) - 8.0 * cw - 8.0 * gap).max(0.0));
        let left = (base + slack / 2.0).max(LABELS_W.min(base + slack - gap));
        let x0 = area.x + left + gap;
        let at = |slot: u8, y: f32| Rect::new(x0 + f32::from(slot) * (cw + gap), y, cw, ch);
        let stock = Rect::new(area.x + left - cw, area.y, cw, ch);
        let bw = left.min(2.0 * BUTTON_W);
        let deal = Rect::new(area.x + left - bw, area.bottom() - 44.0, bw, 44.0);
        let half = (bw - 6.0) / 2.0;
        let undo = Rect { y: deal.y - 50.0, w: half, ..deal };
        let hint = Rect { x: undo.right() + 6.0, ..undo };
        let column = |i: u8| Rect { h: area.h, ..at(i, area.y) };
        let home = |i: u8| at(7, area.y + f32::from(i) * (ch + gap));
        let banner = Rect::new(x0, area.bottom() - 44.0, 7.0 * cw + 6.0 * gap, 44.0);
        Lay { size, top, card: cw, gap, stock, waste: Rect { y: area.y + ch + gap, ..stock }, homes: [0, 1, 2, 3].map(home), columns: [0, 1, 2, 3, 4, 5, 6].map(column), undo, hint, deal, banner }
    }

    fn rect(&self, pile: Pile) -> Rect {
        match pile {
            Pile::Stock => self.stock,
            Pile::Waste => self.waste,
            Pile::Home(s) => self.homes[usize::from(s)],
            Pile::Column(n) => self.columns[usize::from(n)],
        }
    }

    fn hit(&self, pile: Pile) -> Rect {
        let r = self.rect(pile);
        let pad = (self.gap - 0.5) / 2.0;
        Rect::new(r.x - pad, r.y, r.w + 2.0 * pad, r.h)
    }

    fn steps(&self, hidden: usize, cards: usize, room: f32) -> (f32, f32) {
        let (cw, ch) = (self.card, self.card * CARD_RATIO);
        let (h, u) = (hidden as f32, cards.saturating_sub(hidden + 1) as f32);
        let (mut down, mut up) = (0.15 * ch, 0.56 * cw);
        let over = |down: f32, up: f32| h * down + u * up + ch > room + 0.01;
        if over(down, up) {
            up = ((room - ch - h * down) / u.max(1.0)).max(0.39 * cw);
        }
        if over(down, up) {
            down = ((room - ch - u * up) / h.max(1.0)).max(0.11 * cw);
        }
        if over(down, up) {
            up = ((room - ch - h * down) / u.max(1.0)).max(2.0);
        }
        (down, up)
    }
}

struct Again {
    card: Card,
    on: Pile,
    been: Vec<Pile>,
    at: f32,
}

struct Slide {
    cards: Vec<Card>,
    from: Vec2,
    at: f32,
}

pub struct Solitaire {
    table: Table,
    lay: Lay,
    taps: Press,
    press: Option<(Vec2, Pile)>,
    pointer: Vec2,
    again: Option<Again>,
    end: Option<End>,
    clock: f32,
    next: Option<Move>,
    shown: Option<Move>,
    hints: u32,
    undos: u32,
    confirm: f32,
    slide: Option<Slide>,
    nudge: f32,
    best: u32,
    took: f32,
    test_run: bool,
}

fn place(mv: Move, card: Card) -> Pile {
    match mv {
        Move::Draw => Pile::Waste,
        Move::Recycle => Pile::Stock,
        Move::WasteHome | Move::Home(_) => Pile::Home(card.suit().index()),
        Move::WasteTo(to) | Move::Run(_, to) | Move::Back(_, to) => Pile::Column(to),
    }
}

impl Solitaire {
    pub fn new() -> Self {
        let mut game = Self {
            table: Table::deal(SURE_SEED),
            lay: Lay::new(vec2(390.0, 844.0), Insets::default()),
            taps: Press::default(),
            press: None,
            pointer: Vec2::ZERO,
            again: None,
            end: None,
            clock: 0.0,
            next: None,
            shown: None,
            hints: 0,
            undos: 0,
            confirm: 0.0,
            slide: None,
            nudge: -1.0,
            best: 0,
            took: 0.0,
            test_run: crate::harness::testing(),
        };
        game.deal(Table::deal(SURE_SEED));
        game
    }

    #[cfg(test)]
    pub fn in_a_test_run() -> Self {
        Self { test_run: true, ..Self::new() }
    }

    fn deal(&mut self, table: Table) {
        (self.table, self.press, self.again, self.end, self.clock) = (table, None, None, None, 0.0);
        (self.shown, self.hints, self.undos, self.confirm, self.slide, self.nudge, self.took) = (None, 0, 0, 0.0, None, -1.0, 0.0);
        self.next = self.table.hint();
    }

    fn top(&self, pile: Pile) -> Option<Card> {
        match pile {
            Pile::Stock => None,
            Pile::Waste => self.table.waste().last().copied(),
            Pile::Home(s) => Some(self.table.home(Suit::from_index(s))).filter(|&n| n > 0).map(|n| of_face(n, Suit::from_index(s))),
            Pile::Column(n) => self.table.column(n).0.last().copied(),
        }
    }

    fn lands(&self, mv: Move) -> Option<(Card, Pile)> {
        let card = match mv {
            Move::Draw | Move::Recycle => return None,
            Move::WasteHome | Move::WasteTo(_) => self.top(Pile::Waste)?,
            Move::Home(n) => self.top(Pile::Column(n))?,
            Move::Back(s, _) => self.top(Pile::Home(s.index()))?,
            Move::Run(_, to) => {
                let mut after = self.table.clone();
                after.apply(0, mv).ok()?;
                *after.column(to).0.get(self.table.column(to).0.len())?
            }
        };
        Some((card, place(mv, card)))
    }

    fn choices(&self, pile: Pile) -> Vec<Move> {
        let columns = 0..COLUMNS;
        let mut moves: Vec<Move> = match pile {
            Pile::Stock => vec![Move::Draw, Move::Recycle],
            Pile::Waste => [Move::WasteHome].into_iter().chain(columns.map(Move::WasteTo)).collect(),
            Pile::Home(s) => columns.map(|to| Move::Back(Suit::from_index(s), to)).collect(),
            Pile::Column(n) => [Move::Home(n)].into_iter().chain(columns.map(|to| Move::Run(n, to))).collect(),
        };
        let shuffle = |mv: Move| matches!(mv, Move::Run(from, to) if self.table.column(from).1 == 0 && self.table.column(to).0.is_empty());
        moves.retain(|&mv| self.table.check(0, mv).is_ok() && !shuffle(mv));
        let worth = |mv: &Move| match *mv {
            Move::Home(_) | Move::WasteHome => 0,
            Move::Run(from, to) => {
                let mut after = self.table.clone();
                let turned = after.apply(0, *mv).is_ok_and(|m| m.turned);
                let emptied = after.column(from).0.is_empty() && !self.table.column(to).0.is_empty();
                if turned || emptied { 1 } else { 2 }
            }
            _ => 2,
        };
        cards::stable_sort(&mut moves, |a, b| worth(a) < worth(b));
        moves
    }

    fn play(&mut self, mv: Move) -> bool {
        let before = self.score();
        let Ok(moved) = self.table.apply(0, mv) else { return false };
        let home = matches!(mv, Move::WasteHome | Move::Home(_));
        if moved.turned || !home {
            sound::play(if moved.turned || mv == Move::Draw { Sfx::Flip } else { Sfx::CardDeal });
        } else if self.score() <= before {
            sound::play(Sfx::Score);
        }
        self.settle();
        true
    }

    fn settle(&mut self) {
        (self.next, self.shown, self.confirm) = (self.table.hint(), None, 0.0);
        let end = if self.table.won() {
            Some(End::Won)
        } else if self.table.is_over() {
            Some(End::OutOfMoves)
        } else if self.table.stuck() {
            Some(End::Stuck)
        } else {
            None
        };
        if let Some(end) = end {
            self.finish(end);
        }
    }

    fn finish(&mut self, end: End) {
        (self.end, self.took) = (Some(end), self.clock);
        self.best = self.best.max(self.score());
    }

    fn place_of(&self, card: Card) -> Option<Rect> {
        let cell = |r: Rect| Rect { h: r.w * CARD_RATIO, ..r };
        if self.top(Pile::Waste) == Some(card) {
            return Some(self.lay.waste);
        }
        if self.top(Pile::Home(card.suit().index())) == Some(card) {
            return Some(self.lay.homes[usize::from(card.suit().index())]);
        }
        (0..COLUMNS).find_map(|n| {
            let i = self.table.column(n).0.iter().position(|&c| c == card)?;
            Some(cell(Rect { y: self.card_y(n, i), ..self.lay.columns[usize::from(n)] }))
        })
    }

    fn moving(&self, mv: Move) -> (Vec<Card>, Option<Rect>) {
        match mv {
            Move::Draw => (self.table.stock().last().copied().into_iter().collect(), Some(self.lay.stock)),
            Move::Recycle => (Vec::new(), None),
            Move::Run(n, _) => {
                let Some((base, _)) = self.lands(mv) else { return (Vec::new(), None) };
                let cards = self.table.column(n).0;
                let i = cards.iter().position(|&c| c == base).unwrap_or(cards.len());
                (cards[i..].to_vec(), self.place_of(base))
            }
            _ => self.lands(mv).map_or((Vec::new(), None), |(card, _)| (vec![card], self.place_of(card))),
        }
    }

    fn click(&mut self, pile: Pile) {
        if let Pile::Home(_) = pile {
            return;
        }
        let mut moves = self.choices(pile);
        let mut been = vec![pile];
        if let Some(a) = self.again.take().filter(|a| a.on == pile && self.clock - a.at < AGAIN_SECONDS) {
            let mine: Vec<Move> = moves.iter().copied().filter(|&mv| self.lands(mv).is_some_and(|(card, _)| card == a.card)).collect();
            match mine.iter().copied().find(|&mv| self.lands(mv).is_some_and(|(_, to)| !a.been.contains(&to))) {
                Some(mv) => (moves, been) = (vec![mv], a.been),
                None if !mine.is_empty() => moves = mine,
                None => {}
            }
        }
        let Some(&mv) = moves.first() else {
            self.nudge = self.clock;
            sound::play_with(Sfx::Invalid, 0.5, 1.0);
            return;
        };
        let landed = self.lands(mv);
        let (cards, from) = self.moving(mv);
        if self.play(mv) {
            self.slide = from.filter(|_| !crate::lobby::reduced_motion()).map(|r| Slide { cards, from: r.point(), at: self.clock });
            self.again = landed.map(|(card, on)| {
                been.push(on);
                Again { card, on, been, at: self.clock }
            });
        }
    }

    fn drop_on(&mut self, from: Pile, to: Pile, card: Card) {
        let mv = self.choices(from).into_iter().find(|&mv| self.lands(mv) == Some((card, to)));
        if let Some(mv) = mv {
            (self.again, self.slide) = (None, None);
            self.play(mv);
        }
    }

    fn undo(&mut self) {
        if self.table.undo() {
            self.undos += 1;
            (self.again, self.slide) = (None, None);
            sound::play(Sfx::Unpick);
            self.settle();
        }
    }

    fn show_hint(&mut self) {
        if let (Some(mv), None) = (self.next, self.shown) {
            (self.shown, self.hints, self.again) = (Some(mv), self.hints + 1, None);
            sound::play(Sfx::Pick(0));
        }
    }

    fn new_deal(&mut self) {
        let asks = self.table.bytes().len() > CONFIRM_MOVES && self.next.is_some();
        if asks && self.clock >= self.confirm {
            self.confirm = self.clock + CONFIRM_SECONDS;
            sound::play(Sfx::Knock);
        } else {
            sound::play_with(Sfx::CardDeal, 0.6, 1.0);
            self.finish(End::Dealt);
        }
    }

    fn lifted(&self, pile: Pile, from: Vec2) -> (usize, Vec<Card>) {
        match pile {
            Pile::Column(n) => {
                let (cards, hidden) = self.table.column(n);
                let at = (hidden..cards.len()).rev().find(|&i| self.card_y(n, i) <= from.y);
                at.map_or((0, Vec::new()), |i| (i, cards[i..].to_vec()))
            }
            Pile::Stock => (0, Vec::new()),
            _ => (0, self.top(pile).into_iter().collect()),
        }
    }

    fn card_y(&self, n: u8, i: usize) -> f32 {
        let (cards, hidden) = self.table.column(n);
        let r = self.lay.columns[usize::from(n)];
        let (down, up) = self.lay.steps(hidden, cards.len(), r.h);
        r.y + i.min(hidden) as f32 * down + i.saturating_sub(hidden) as f32 * up
    }

    fn hit(&self, pile: Pile) -> Rect {
        let r = self.lay.hit(pile);
        let Pile::Column(n) = pile else { return r };
        let last = self.table.column(n).0.len().saturating_sub(1);
        let bottom = self.card_y(n, last) + 2.0 * self.lay.card * CARD_RATIO;
        Rect { h: (bottom - r.y).min(r.h), ..r }
    }

    fn pile_at(&self, p: Vec2) -> Option<Pile> {
        let banner = self.end.is_none() && self.next.is_none() && self.lay.banner.contains(p);
        PILES.into_iter().filter(|_| !banner).find(|&pile| self.hit(pile).contains(p))
    }

    fn dragging(&self) -> Option<(Pile, Vec2, usize, Vec<Card>)> {
        let (from, pile) = self.press?;
        let shift = self.pointer - from;
        let (at, cards) = self.lifted(pile, from);
        (shift.length() > DRAG && !cards.is_empty()).then_some((pile, shift, at, cards))
    }

    fn cards_home(&self) -> u32 {
        Suit::ALL.iter().map(|&s| u32::from(self.table.home(s))).sum()
    }

    fn sliding(&self) -> Option<(&Slide, f32)> {
        self.slide.as_ref().map(|s| (s, (self.clock - s.at) / SLIDE_SECONDS)).filter(|(_, k)| *k < 1.0)
    }

    fn draw_slot(&self, r: Rect) {
        art::rrect(r, r.w * 0.11, alpha(BLACK, 0.16));
    }

    fn draw_card(&self, r: Rect, card: Card, up: bool, lit: bool) {
        let c = vec2(r.x + r.w / 2.0, r.y + r.w * CARD_RATIO / 2.0);
        if up {
            deck::face(c, r.w, card, Look { lit: if lit { 1.0 } else { 0.0 }, ..PLAIN }, self.clock);
        } else {
            deck::back(c, r.w, 0.0);
        }
    }

    fn draw_hint(&self, mv: Move) {
        let p = deck::pal();
        let mark = |r: Rect| art::rrect(Rect { h: r.w * CARD_RATIO, ..r }, r.w * 0.11, alpha(p.accent, 0.3));
        let Some((_, to)) = self.lands(mv) else { return mark(self.lay.stock) };
        let dest = match to {
            Pile::Column(n) => self.top(to).and_then(|c| self.place_of(c)).unwrap_or(self.lay.columns[usize::from(n)]),
            _ => self.lay.rect(to),
        };
        mark(dest);
    }

    fn draw_buttons(&self) {
        let over = self.end.is_some();
        let undo = filled(S::SolUndo, &[UNDO_COST]);
        let hint = filled(S::SolHint, &[HINT_COST]);
        kit::button(self.lay.undo, &undo, kit::Kind::Secondary, !over && !self.table.bytes().is_empty(), self.taps.depth(self.lay.undo), kit::field_k());
        kit::button(self.lay.hint, &hint, kit::Kind::Secondary, !over && self.next.is_some() && self.shown.is_none(), self.taps.depth(self.lay.hint), kit::field_k());
        let stalled = !over && self.next.is_none();
        let asking = self.clock < self.confirm;
        let (label, kind) = match (stalled, asking) {
            (true, _) => (tr(S::SolNewDeal), kit::Kind::Primary),
            (false, true) => (tr(S::SolDealAgain), kit::Kind::Danger),
            _ => (tr(S::SolNewDeal), kit::Kind::Secondary),
        };
        kit::button(self.lay.deal, label, kind, !over, self.taps.depth(self.lay.deal), kit::field_k());
        if stalled {
            let p = deck::pal();
            let r = self.lay.banner;
            kit::surface(r, 12.0, alpha(p.s1, 0.92), p.line);
            kit::label(tr(S::SolNoMove), r.center().x, r.center().y + 5.0, crate::ui::size::LABEL, r.w - 24.0, crate::ui::size::CAPTION, p.text_hi, 0.5);
        }
    }

    fn write_time(&self, out: &mut String) {
        let secs = self.took as u32;
        let _ = write!(out, " · {}:{:02}", secs / 60, secs % 60);
    }
}

impl Default for Solitaire {
    fn default() -> Self {
        Self::new()
    }
}

impl ArcadeGame for Solitaire {
    fn id(&self) -> &'static str {
        "solitaire"
    }

    fn title(&self) -> &'static str {
        tr(S::SolName)
    }

    fn name(&self) -> &'static str {
        tr(S::SolName)
    }

    fn accent(&self) -> Color {
        crate::theme::ACCENT
    }

    fn controls_hint(&self) -> [&'static str; 2] {
        ["Click a pile to move its card", "Or drag cards onto a pile"]
    }

    fn touch_controls(&self) -> TouchControls {
        TouchControls::Pointer
    }

    fn chrome(&self) -> Chrome {
        Chrome::Table
    }

    fn added(&self) -> u32 {
        super::day(2026, 12, 19)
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
        let seed = u64::from(macroquad::rand::rand()) << 32 | u64::from(macroquad::rand::rand());
        let set = crate::harness::param("deal").filter(|_| crate::harness::testing());
        self.deal(set.map_or_else(|| Table::winnable(seed), |n| Table::deal(u64::from(n))));
    }

    fn update(&mut self, dt: f32, input: &Input) {
        self.clock += dt;
        self.pointer = input.pointer;
        self.taps.feed(dt, input.pointer, input.pointer_pressed, input.pointer_down);
        if self.end.is_some() {
            return;
        }
        if self.taps.tapped(self.lay.deal) {
            return self.new_deal();
        }
        if self.taps.tapped(self.lay.undo) {
            return self.undo();
        }
        if self.taps.tapped(self.lay.hint) {
            return self.show_hint();
        }
        if input.pointer_pressed {
            self.press = self.pile_at(input.pointer).map(|pile| (input.pointer, pile));
        }
        if input.pointer_down {
            return;
        }
        let grabbed = self.dragging().and_then(|(.., cards)| cards.first().copied());
        let Some((_, pile)) = self.press.take() else { return };
        match (grabbed, self.pile_at(input.pointer)) {
            (Some(card), Some(to)) if to != pile => self.drop_on(pile, to, card),
            (None, Some(to)) if to == pile => self.click(pile),
            _ => {}
        }
    }

    fn draw(&self) {
        sound::hush_music();
        let pal = deck::pal();
        let size = self.lay.size;
        table::felt(Rect::new(-160.0, self.lay.top, size.x + 320.0, size.y + 200.0), Mode::of(size).upright(), pal);
        let lifted = self.dragging();
        let (from_pile, from_at) = lifted.as_ref().map_or((None, 0), |(p, _, at, _)| (Some(*p), *at));
        let slide = self.sliding();
        let moving = |card: &Card| slide.is_some_and(|(s, _)| s.cards.contains(card));
        let hinted = self.shown.and_then(|mv| self.lands(mv)).map(|(c, _)| c);
        let lit = |card: &Card| hinted == Some(*card);
        for r in [self.lay.stock, self.lay.waste].iter().chain(&self.lay.homes) {
            self.draw_slot(*r);
        }
        for (s, r) in self.lay.homes.iter().enumerate() {
            let suit = Suit::from_index(s as u8);
            deck::suit_mark(&art::Frame::at(r.center()), 0.0, 0.0, r.w * 0.16, suit, alpha(WHITE, 0.3));
            let count = self.table.home(suit).saturating_sub(u8::from(from_pile == Some(Pile::Home(s as u8))));
            let count = count.saturating_sub(u8::from(count > 0 && moving(&of_face(count, suit))));
            if count > 0 {
                self.draw_card(*r, of_face(count, suit), true, false);
            }
        }
        if self.table.stock().is_empty() {
            art::ring(self.lay.stock.center(), self.lay.card * 0.26, 3.0, alpha(WHITE, 0.3));
        } else {
            self.draw_card(self.lay.stock, Card(0), false, false);
        }
        let waste = self.table.waste();
        let shown = waste.len().saturating_sub(usize::from(from_pile == Some(Pile::Waste)));
        let shown = shown.saturating_sub(usize::from(shown > 0 && moving(&waste[shown - 1])));
        if let Some(&card) = waste[..shown].last() {
            self.draw_card(self.lay.waste, card, true, lit(&card));
        }
        for n in 0..COLUMNS {
            let (cards, hidden) = self.table.column(n);
            let r = self.lay.columns[usize::from(n)];
            if cards.is_empty() {
                self.draw_slot(Rect { h: r.w * CARD_RATIO, ..r });
            }
            let keep = if from_pile == Some(Pile::Column(n)) { from_at } else { cards.len() };
            let base = cards.iter().position(lit).unwrap_or(cards.len());
            for (i, card) in cards.iter().enumerate().take(keep).filter(|(_, c)| !moving(c)) {
                self.draw_card(Rect { y: self.card_y(n, i), ..r }, *card, i >= hidden, i >= base);
            }
        }
        if let Some(mv) = self.shown {
            self.draw_hint(mv);
        }
        self.draw_buttons();
        if let Some((s, k)) = slide {
            let step = 0.56 * self.lay.card;
            for (i, &card) in s.cards.iter().enumerate() {
                let to = self.place_of(card).map_or(s.from, |r| r.point());
                let from = s.from + vec2(0.0, i as f32 * step);
                let p = from.lerp(to, ease_out(k));
                self.draw_card(Rect::new(p.x, p.y, self.lay.card, self.lay.card * CARD_RATIO), card, true, false);
            }
        }
        if let Some((pile, shift, at, cards)) = lifted {
            let base = match pile {
                Pile::Column(n) => vec2(self.lay.columns[usize::from(n)].x, self.card_y(n, at)),
                _ => self.lay.rect(pile).point(),
            };
            let step = 0.56 * self.lay.card;
            for (i, &card) in cards.iter().enumerate() {
                let p = base + shift + vec2(0.0, i as f32 * step);
                self.draw_card(Rect::new(p.x, p.y, self.lay.card, self.lay.card * CARD_RATIO), card, true, false);
            }
        }
    }

    fn shake(&self) -> Vec2 {
        let t = self.clock - self.nudge;
        if self.nudge < 0.0 || t >= NUDGE_SECONDS || crate::lobby::reduced_motion() {
            return Vec2::ZERO;
        }
        vec2(3.0 * (t * 60.0).sin() * (1.0 - t / NUDGE_SECONDS), 0.0)
    }

    fn preview_height(&self) -> f32 {
        150.0
    }

    fn preview(&self, t: f32, w: f32) {
        art::rect(0.0, 0.0, w, 150.0, crate::theme::BG);
        table::felt(Rect::new(w * 0.05, 12.0, w * 0.9, 126.0), false, deck::pal());
        for (i, face) in [13u8, 12, 11].iter().enumerate() {
            let suit = Suit::from_index(i as u8 + 2);
            deck::face(vec2(w / 2.0 + (i as f32 - 1.0) * 30.0, 62.0 + i as f32 * 14.0 + (t + i as f32).sin() * 2.0), 50.0, of_face(*face, suit), PLAIN, t);
        }
    }

    fn score(&self) -> u32 {
        let cost = HINT_COST.saturating_mul(self.hints).saturating_add(UNDO_COST.saturating_mul(self.undos));
        self.table.tally().score.saturating_sub(cost)
    }

    fn status(&self) -> Status {
        match self.end {
            None => Status::Running,
            Some(End::Won) => Status::Won,
            Some(_) => Status::Lost,
        }
    }

    fn hud_stats(&self, _out: &mut Vec<Stat>) {}

    fn end_word(&self) -> S {
        match self.end {
            Some(End::Won) => S::Won,
            Some(End::Dealt) => S::SolNewDeal,
            _ => S::Lost,
        }
    }

    fn end_reason(&self, out: &mut String) {
        let moves = self.table.bytes().len() as u32;
        match self.end {
            None => return,
            Some(End::Won) => fill(out, tr(S::SolWhyWon), &[moves]),
            Some(End::Stuck) => fill(out, tr(S::SolWhyStuck), &[self.cards_home()]),
            Some(End::OutOfMoves) => fill(out, tr(S::SolWhyCap), &[moves, self.cards_home()]),
            Some(End::Dealt) => fill(out, tr(S::SolWhyDealt), &[self.cards_home()]),
        }
        self.write_time(out);
    }

    fn end_sound(&self) -> Option<Sfx> {
        match self.end {
            Some(End::Won) => Some(Sfx::Win),
            Some(End::Dealt) => None,
            _ => Some(Sfx::Lose),
        }
    }

    fn shows_score(&self) -> bool {
        true
    }

    fn best_line(&self, out: &mut String) {
        fill(out, tr(S::SolSessionBest), &[self.best]);
    }

    fn interrupted(&mut self) {
        self.taps.cancel();
        self.press = None;
    }

    fn bar_line(&self, out: &mut String) -> (u32, Option<i32>) {
        fill(out, tr(S::SolLine), &[self.table.bytes().len() as u32, self.score()]);
        (0, None)
    }

    fn targets(&self, out: &mut Vec<(&'static str, Rect)>) {
        out.extend(NAMES.iter().zip(PILES).map(|(&name, pile)| (name, self.hit(pile))));
        out.extend([("undo", self.lay.undo), ("hint", self.lay.hint), ("deal", self.lay.deal), ("status", self.lay.banner)]);
    }

    fn probe(&self, out: &mut String) {
        let source = |mv: Move| match mv {
            Move::Draw | Move::Recycle => 0,
            Move::WasteHome | Move::WasteTo(_) => 1,
            Move::Back(s, _) => 2 + usize::from(s.index()),
            Move::Home(n) | Move::Run(n, _) => 6 + usize::from(n),
        };
        let hint = self.next.map_or_else(|| "null".to_string(), |mv| format!("\"{}\"", NAMES[source(mv)]));
        let _ = write!(
            out,
            "{{\"moves\":{},\"home\":{},\"hint\":{hint},\"shown\":{},\"hints\":{},\"undos\":{},\"tally\":{},\"banner\":{},\"asking\":{}}}",
            self.table.bytes().len(),
            self.cards_home(),
            self.shown.is_some(),
            self.hints,
            self.undos,
            self.table.tally().score,
            self.end.is_none() && self.next.is_none(),
            self.clock < self.confirm
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use cards::solitaire::{HOME_SCORE, WIN_SCORE};

    const STALLS: u64 = 0;

    fn game(seed: u64, size: Vec2) -> Solitaire {
        let mut g = Solitaire::new();
        g.layout_fluid(size, Insets::default());
        g.deal(Table::winnable(seed));
        g
    }

    fn source(mv: Move) -> Pile {
        match mv {
            Move::Draw | Move::Recycle => Pile::Stock,
            Move::WasteHome | Move::WasteTo(_) => Pile::Waste,
            Move::Back(s, _) => Pile::Home(s.index()),
            Move::Home(n) | Move::Run(n, _) => Pile::Column(n),
        }
    }

    fn frame(g: &mut Solitaire, at: Vec2, pressed: bool, down: bool) {
        g.update(1.0 / 30.0, &Input { pointer: at, pointer_pressed: pressed, pointer_down: down, ..Input::default() });
    }

    fn tap(g: &mut Solitaire, at: Vec2) {
        frame(g, at, true, true);
        frame(g, at, false, false);
    }

    #[test]
    fn the_score_limits_on_the_server_are_the_engines() {
        assert_eq!(proto::SOLITAIRE_WIN_BONUS, WIN_SCORE);
        assert_eq!(proto::SOLITAIRE_MAX_SCORE, 52 * HOME_SCORE + WIN_SCORE - (52 + 24));
    }

    #[test]
    fn a_tap_on_the_hints_pile_plays_the_hint_and_a_whole_game_scores_its_win() {
        for seed in 0..20 {
            let mut g = game(seed, vec2(390.0, 844.0));
            while let Some(mv) = g.table.hint() {
                let mut want = g.table.clone();
                want.apply(0, mv).unwrap();
                g.clock += AGAIN_SECONDS;
                let at = g.hit(source(mv)).center();
                tap(&mut g, at);
                assert_eq!(g.table, want, "seed {seed}: {mv:?}");
            }
            let moves = g.table.bytes().len() as u32;
            assert_eq!((g.status(), g.score()), (Status::Won, 52 * HOME_SCORE + WIN_SCORE - moves), "seed {seed}");
            let mut why = String::new();
            g.end_reason(&mut why);
            assert!(why.contains(&moves.to_string()), "{why}");
        }
    }

    #[test]
    fn a_second_tap_on_the_card_just_moved_tries_its_next_place() {
        let (mut found, mut t) = (0, game(0, vec2(1100.0, 700.0)));
        for seed in 0..200 {
            let mut g = game(seed, vec2(1100.0, 700.0));
            while let Some(hint) = g.table.hint().filter(|_| found < 20) {
                for pile in PILES.into_iter().filter(|p| !matches!(p, Pile::Home(_))) {
                    let lands: Vec<(Card, Pile)> = g.choices(pile).into_iter().filter_map(|mv| g.lands(mv)).collect();
                    let Some(&(card, first)) = lands.first().filter(|(_, first)| !matches!(first, Pile::Home(_))) else { continue };
                    if lands.iter().filter(|(c, _)| *c == card).count() < 2 {
                        continue;
                    }
                    t.deal(g.table.clone());
                    t.click(pile);
                    assert_eq!(t.again.as_ref().map(|a| (a.card, a.on)), Some((card, first)));
                    let elsewhere = t.choices(first).into_iter().filter_map(|mv| t.lands(mv)).any(|(c, to)| c == card && to != pile);
                    if t.end.is_some() || !elsewhere {
                        continue;
                    }
                    t.click(first);
                    let next = t.again.as_ref().map(|a| a.on).unwrap();
                    assert!(next != first && next != pile, "{seed}: {card:?} from {pile:?} to {first:?}, then {next:?}");
                    found += 1;
                }
                g.play(hint);
            }
        }
        assert!(found >= 20, "{found}");
    }

    #[test]
    fn a_quick_tap_on_the_pile_a_card_just_went_to_still_plays() {
        for seed in 0..50 {
            let mut g = game(seed, vec2(390.0, 844.0));
            while let (Some(mv), None) = (g.table.hint(), g.end) {
                let (before, at) = (g.table.clone(), g.hit(source(mv)).center());
                tap(&mut g, at);
                assert_ne!(g.table, before, "seed {seed}: a tap on {:?} did nothing", source(mv));
            }
        }
    }

    #[test]
    fn a_drop_plays_only_the_cards_picked_up() {
        let mut found = 0;
        for seed in 0..100 {
            let mut g = game(seed, vec2(390.0, 844.0));
            while let Some(hint) = g.table.hint().filter(|_| found < 10) {
                for (n, to) in (0..COLUMNS).flat_map(|n| (0..COLUMNS).map(move |to| (n, to))) {
                    let (cards, hidden) = g.table.column(n);
                    let Some((base, _)) = g.lands(Move::Run(n, to)) else { continue };
                    let Some(i) = cards.iter().position(|&c| c == base).filter(|&i| i > hidden) else { continue };
                    let (x, target) = (g.lay.columns[usize::from(n)].center().x, g.hit(Pile::Column(to)).center());
                    let drag = |g: &mut Solitaire, i: usize| {
                        let from = vec2(x, g.card_y(n, i) + 1.0);
                        frame(g, from, true, true);
                        frame(g, target, false, true);
                        frame(g, target, false, false);
                    };
                    let before = g.table.clone();
                    drag(&mut g, hidden);
                    assert_eq!(g.table, before, "seed {seed}: a card that does not fit on column {to} moved");
                    drag(&mut g, i);
                    assert_eq!(g.table.bytes().last(), Some(&Move::Run(n, to).byte()), "seed {seed}");
                    found += 1;
                    break;
                }
                if g.table.hint() == Some(hint) {
                    g.play(hint);
                }
            }
        }
        assert!(found >= 10, "{found}");
    }

    #[test]
    fn a_drag_from_the_waste_to_a_column_plays_it_there() {
        let mut found = 0;
        for seed in 0..100 {
            let mut g = game(seed, vec2(390.0, 844.0));
            while let Some(hint) = g.table.hint() {
                if let Move::WasteTo(to) = hint {
                    let (from, at) = (g.lay.waste.center(), g.hit(Pile::Column(to)).center());
                    frame(&mut g, from, true, true);
                    frame(&mut g, at, false, true);
                    frame(&mut g, at, false, false);
                    assert_eq!(g.table.bytes().last(), Some(&hint.byte()), "{seed}");
                    found += 1;
                    break;
                }
                g.play(hint);
            }
        }
        assert!(found >= 10, "{found}");
    }

    #[test]
    fn a_thousand_taps_on_the_stock_end_the_run_out_of_moves() {
        let mut g = game(4, vec2(390.0, 844.0));
        let stock = g.hit(Pile::Stock).center();
        for _ in 0..cards::solitaire::MAX_MOVES {
            assert_eq!(g.end, None);
            tap(&mut g, stock);
        }
        let mut why = String::new();
        g.end_reason(&mut why);
        assert_eq!((g.end, g.status(), g.table.bytes().len()), (Some(End::OutOfMoves), Status::Lost, 1000));
        assert!(why.contains("1000"), "{why}");
    }

    #[test]
    fn the_engines_stuck_deal_ends_the_run_stuck() {
        let mut g = game(0, vec2(390.0, 844.0));
        g.deal(Table::deal(40));
        while let Some(mv) = g.table.hint() {
            g.clock += AGAIN_SECONDS;
            let at = g.hit(source(mv)).center();
            tap(&mut g, at);
        }
        assert_eq!((g.end, g.status(), g.end_word()), (Some(End::Stuck), Status::Lost, S::Lost));
    }

    #[test]
    fn a_tap_on_a_foundation_moves_nothing_and_a_king_never_moves_between_empty_columns() {
        let mut found = 0;
        for seed in 0..100 {
            let mut g = game(seed, vec2(390.0, 844.0));
            while let Some(hint) = g.table.hint() {
                for s in 0..4 {
                    if !g.choices(Pile::Home(s)).is_empty() {
                        let (before, at) = (g.table.clone(), g.hit(Pile::Home(s)).center());
                        tap(&mut g, at);
                        assert_eq!(g.table, before);
                        found += 1;
                    }
                }
                for n in 0..COLUMNS {
                    let shuffles = |mv: &Move| matches!(*mv, Move::Run(_, to) if g.table.column(to).0.is_empty() && g.table.column(n).1 == 0);
                    assert!(!g.choices(Pile::Column(n)).iter().any(shuffles), "seed {seed}: column {n}");
                }
                g.play(hint);
            }
        }
        assert!(found >= 10, "{found}");
    }

    #[test]
    fn a_column_takes_taps_only_near_its_cards() {
        let mut g = game(1, vec2(390.0, 844.0));
        let r = g.hit(Pile::Column(0));
        assert!(r.h >= 44.0 && r.h < g.lay.columns[0].h / 2.0, "{r:?}");
        let (before, below) = (g.table.clone(), vec2(r.center().x, r.bottom() + 20.0));
        tap(&mut g, below);
        assert_eq!(g.table, before);
    }

    #[test]
    fn new_deal_ends_the_run_at_once_early_and_on_a_second_tap_later() {
        let mut g = game(3, vec2(390.0, 844.0));
        let (deal, stock) = (g.lay.deal.center(), g.lay.stock.center());
        tap(&mut g, deal);
        assert_eq!((g.status(), g.end_word(), g.end_sound()), (Status::Lost, S::SolNewDeal, None));
        let before = g.table.clone();
        tap(&mut g, stock);
        assert_eq!(g.table, before, "no move once the run is over");
        let mut g = game(3, vec2(390.0, 844.0));
        while g.table.bytes().len() <= CONFIRM_MOVES {
            g.play(g.table.hint().unwrap());
        }
        tap(&mut g, deal);
        assert_eq!((g.end, g.clock < g.confirm), (None, true), "the first tap only asks");
        tap(&mut g, deal);
        assert_eq!(g.end, Some(End::Dealt));
        let mut g = game(3, vec2(390.0, 844.0));
        while g.table.bytes().len() <= CONFIRM_MOVES {
            g.play(g.table.hint().unwrap());
        }
        tap(&mut g, deal);
        g.clock += CONFIRM_SECONDS;
        tap(&mut g, deal);
        assert_eq!(g.end, None, "a tap after the question has gone asks again");
    }

    #[test]
    fn a_hint_shows_a_move_costs_once_and_a_game_won_on_hints_scores_far_less() {
        let mut plain = game(5, vec2(390.0, 844.0));
        while let Some(mv) = plain.next {
            plain.play(mv);
        }
        let mut g = game(5, vec2(390.0, 844.0));
        let hint = g.lay.hint.center();
        while g.end.is_none() {
            let before = g.table.clone();
            tap(&mut g, hint);
            tap(&mut g, hint);
            assert_eq!((g.table == before, g.shown, g.hints as usize), (true, g.next, before.bytes().len() + 1), "a hint plays nothing and costs once");
            g.clock += AGAIN_SECONDS;
            let at = g.hit(source(g.shown.unwrap())).center();
            tap(&mut g, at);
        }
        assert_eq!((plain.status(), g.status(), g.table.tally()), (Status::Won, Status::Won, plain.table.tally()));
        assert_eq!(g.score(), plain.score().saturating_sub(HINT_COST * g.hints));
        assert!(g.score() * 2 < plain.score(), "{} with hints, {} without", g.score(), plain.score());
    }

    #[test]
    fn undo_brings_the_table_back_and_costs_five_however_much_the_move_gave() {
        let mut found = 0;
        for seed in 0..30 {
            let mut g = game(seed, vec2(390.0, 844.0));
            while let (Some(mv), None) = (g.next, g.end) {
                let (hash, tally, score) = (g.table.hash(), g.table.tally(), g.score());
                g.play(mv);
                if matches!(mv, Move::Home(_) | Move::WasteHome) && g.end.is_none() {
                    assert!(g.score() > score);
                    let undo = g.lay.undo.center();
                    tap(&mut g, undo);
                    assert_eq!((g.table.hash(), g.table.tally(), g.score()), (hash, tally, score.saturating_sub(UNDO_COST)), "seed {seed}");
                    g.play(mv);
                    found += 1;
                }
            }
        }
        assert!(found >= 100, "{found}");
    }

    #[test]
    fn the_deal_the_browser_check_stalls_on_offers_a_new_deal_without_ending_the_run() {
        let mut g = game(0, vec2(390.0, 844.0));
        g.deal(Table::deal(STALLS));
        while let Some(mv) = g.next {
            g.play(mv);
        }
        assert_eq!((g.end, g.status()), (None, Status::Running), "the banner is an offer, not an end");
        let mut probe = String::new();
        g.probe(&mut probe);
        assert!(probe.contains("\"banner\":true") && g.table.bytes().len() > CONFIRM_MOVES, "{probe}");
        let deal = g.lay.deal.center();
        tap(&mut g, deal);
        assert_eq!(g.end, Some(End::Dealt), "with nothing useful left, one tap deals");
    }

    #[test]
    fn the_results_show_the_score_the_moves_the_time_and_the_sessions_best() {
        let mut g = game(6, vec2(390.0, 844.0));
        assert!(g.shows_score());
        while let Some(mv) = g.next {
            g.clock += 1.5;
            g.play(mv);
        }
        let (won, moves, mut why) = (g.score(), g.table.bytes().len(), String::new());
        g.end_reason(&mut why);
        let secs = g.clock as u32;
        assert!(why.contains(&moves.to_string()) && why.ends_with(&format!("{}:{:02}", secs / 60, secs % 60)), "{why}");
        for _ in 0..120 {
            g.update(1.0, &Input::default());
        }
        let mut later = String::new();
        g.end_reason(&mut later);
        assert_eq!(later, why, "the time is the game's, not the card's");
        g.deal(Table::winnable(7));
        let deal = g.lay.deal.center();
        tap(&mut g, deal);
        let mut best = String::new();
        g.best_line(&mut best);
        assert!(g.score() < won && best.ends_with(&won.to_string()), "{best}");
    }

    #[test]
    fn a_tap_with_no_move_nudges_and_a_played_tap_slides_its_cards() {
        let mut g = game(2, vec2(390.0, 844.0));
        let empty = (0..COLUMNS).map(Pile::Column).find(|&p| g.choices(p).is_empty()).unwrap();
        let (before, at) = (g.table.clone(), g.hit(empty).center());
        tap(&mut g, at);
        assert_eq!(g.table, before);
        g.clock += 0.02;
        assert!(g.shake().x != 0.0, "a refused tap shakes the table a little");
        g.clock += NUDGE_SECONDS;
        assert_eq!(g.shake(), Vec2::ZERO);
        let mv = g.next.unwrap();
        g.clock += AGAIN_SECONDS;
        let at = g.hit(source(mv)).center();
        tap(&mut g, at);
        let (slide, k) = g.sliding().expect("a tapped move slides");
        assert!(!slide.cards.is_empty() && k < 1.0);
        g.clock += SLIDE_SECONDS;
        assert!(g.sliding().is_none());
    }

    #[test]
    fn the_buttons_keep_their_cost_and_the_confirm_fits_at_every_harness_size_in_both_languages() {
        use crate::common::tests::font_width;
        use crate::i18n::{set_lang, Lang};
        let sizes = [(390.0, 844.0), (844.0, 390.0), (768.0, 1024.0), (1100.0, 700.0), (667.0, 375.0), (360.0, 640.0), (320.0, 568.0)];
        for lang in [Lang::En, Lang::Vi] {
            set_lang(lang);
            for (w, h) in sizes {
                let lay = Lay::new(vec2(w, h), Insets::default());
                let labels = [
                    (lay.undo, filled(S::SolUndo, &[UNDO_COST]), Some(UNDO_COST)),
                    (lay.hint, filled(S::SolHint, &[HINT_COST]), Some(HINT_COST)),
                    (lay.deal, tr(S::SolNewDeal).to_string(), None),
                    (lay.deal, tr(S::SolDealAgain).to_string(), None),
                ];
                for (r, label, cost) in labels {
                    let room = r.w - 12.0;
                    let shown = kit::pick(&label, room, kit::FLOOR, font_width);
                    assert!(font_width(shown, kit::FLOOR) <= room + 0.5, "{lang:?} {w}x{h}: {shown:?} is cut in {room}");
                    assert!(cost.is_none_or(|c| shown.contains(&format!("−{c}"))), "{lang:?} {w}x{h}: {shown:?} lost its cost");
                }
            }
        }
        set_lang(Lang::En);
    }

    #[test]
    fn a_test_run_is_never_ranked_and_the_title_follows_the_language() {
        use crate::i18n::{set_lang, Lang};
        let mut g = Solitaire::new();
        assert_eq!(g.ranked(), g.listed());
        g.test_run = true;
        assert!(!g.ranked(), "a ?seed= link shows the next hint in the probe: it is never ranked");
        set_lang(Lang::Vi);
        assert_eq!((g.title(), g.name()), ("Xếp bài", "Xếp bài"));
        set_lang(Lang::En);
        assert_eq!((g.title(), g.name()), ("Solitaire", "Solitaire"));
    }

    #[test]
    fn a_hint_cancels_the_quick_second_tap_so_the_paid_move_is_the_one_played() {
        let mut found = 0;
        for seed in 0..60 {
            let mut g = game(seed, vec2(390.0, 844.0));
            while let (Some(mv), None) = (g.next, g.end) {
                g.clock += AGAIN_SECONDS;
                let at = g.hit(source(mv)).center();
                tap(&mut g, at);
                let Some(on) = g.again.as_ref().map(|a| a.on) else { continue };
                let Some(hint) = g.next.filter(|&h| source(h) == on && g.end.is_none()) else { continue };
                let hint_at = g.lay.hint.center();
                tap(&mut g, hint_at);
                assert_eq!(g.shown, Some(hint));
                let mut want = g.table.clone();
                want.apply(0, hint).unwrap();
                let at = g.hit(on).center();
                tap(&mut g, at);
                assert_eq!(g.table, want, "seed {seed}: a quick tap after a hint plays the hint");
                found += 1;
            }
        }
        assert!(found >= 20, "{found}");
    }

    #[test]
    fn a_tap_on_the_banner_moves_nothing() {
        let mut g = game(0, vec2(844.0, 390.0));
        g.deal(Table::deal(STALLS));
        while let Some(mv) = g.next {
            g.play(mv);
        }
        let banner = g.lay.banner;
        let under = PILES.into_iter().find(|&p| g.hit(p).overlaps(&banner)).expect("the banner lies over a column here");
        assert!(matches!(under, Pile::Column(_)));
        let r = g.hit(under);
        let at = vec2((r.x.max(banner.x) + r.right().min(banner.right())) / 2.0, (r.y.max(banner.y) + r.bottom().min(banner.bottom())) / 2.0);
        let before = g.table.clone();
        tap(&mut g, at);
        assert_eq!((g.table == before, g.end, g.nudge < 0.0), (true, None, true), "a tap on the banner reaches no pile");
    }

    #[test]
    fn every_pile_is_a_target_of_44_or_more_and_the_longest_column_shows_its_ranks() {
        let mut windows = crate::table::tests::windows();
        for (size, notch) in [(vec2(568.0, 320.0), 21.0), (vec2(740.0, 300.0), 21.0), (vec2(667.0, 375.0), 21.0), (vec2(768.0, 1024.0), 20.0)] {
            windows.push((size, Insets::default()));
            windows.push((size, Insets { top: 0.0, right: 47.0, bottom: notch, left: 47.0 }));
        }
        for (size, inset) in windows {
            let (w, h) = (size.x, size.y);
            let lay = Lay::new(size, inset);
            let rects: Vec<Rect> = PILES.iter().map(|&p| lay.hit(p)).chain([lay.undo, lay.hint, lay.deal]).collect();
            for (i, r) in rects.iter().enumerate() {
                assert!(r.w >= 44.0 && r.h >= 44.0, "{w}x{h} {inset:?}: {r:?}");
                assert!(r.x >= 0.0 && r.y >= lay.top && r.right() <= w && r.bottom() <= h, "{w}x{h}: {r:?}");
                assert!(rects[..i].iter().all(|o| !o.overlaps(r)), "{w}x{h}: {r:?} overlaps");
            }
            assert!(lay.banner.x >= 0.0 && lay.banner.right() <= w && lay.banner.bottom() <= h && lay.banner.h >= 44.0, "{w}x{h}: banner {:?}", lay.banner);
            let (_, up) = lay.steps(6, 19, lay.columns[6].h);
            assert!(up >= 0.39 * lay.card - 0.01, "{w}x{h}: a step of {up} hides the rank of a {}-wide card", lay.card);
        }
        let phone = Lay::new(vec2(360.0, 640.0), Insets::default());
        assert!((phone.card - 46.0).abs() < 0.5 && phone.steps(6, 19, phone.columns[6].h) == (0.15 * phone.card * CARD_RATIO, 0.56 * phone.card), "{}", phone.card);
    }
}
