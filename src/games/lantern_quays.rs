use super::{ArcadeGame, Chrome, Input, Stat, Status, TouchControls};
use crate::common::{self, Fx};
use crate::i18n::{tr, S};
use crate::kit::Press;
use crate::sound::{self, Sfx};
use crate::tables::{self, Conn};
use macroquad::prelude::*;
use proto::{ClientMsg, Phase, SeatKind, TableView, QUAYS_ROUNDS, QUAYS_SEATS};
use quays::{Action, Game, Receipt, Roll, Square, ROLLS};
use std::fmt::Write;

mod controls;
mod online;
mod pieces;
mod scene;
mod view;

#[cfg(test)]
mod tests;

use controls::Key;
use online::Net;

const WALK: f32 = 1.30;
const DICE: f32 = 0.48;
const TURN_END: f32 = 0.48;
const MATCH_SECONDS: f32 = 20.0 * 60.0;
const PORT: Vec2 = vec2(354.0, 650.0);
const LAND: Vec2 = vec2(660.0, 340.0);

thread_local! {
    static START: std::cell::RefCell<Option<tables::Start>> = const { std::cell::RefCell::new(None) };
}

pub fn open_online(start: tables::Start) {
    START.with(|s| *s.borrow_mut() = Some(start));
}

pub struct LanternQuays {
    people: usize,
    bots: usize,
    board: Option<Game>,
    net: Option<Net>,
    remaining: f32,
    guide: bool,
    assets: bool,
    status: Status,
    press: Press,
    focus: usize,
    axis: i32,
    pick: i32,
    // Presentation only.
    size: Vec2,
    fitted: Option<Vec2>,
    clock: f32,
    moving: f32,
    last: Option<Receipt>,
    fx: Fx,
    keys: bool,
}

impl LanternQuays {
    pub fn new() -> Self {
        Self {
            people: 1,
            bots: 3,
            board: None,
            net: None,
            remaining: MATCH_SECONDS,
            guide: false,
            assets: false,
            status: Status::Running,
            press: Press::default(),
            focus: 0,
            axis: 0,
            pick: 0,
            size: LAND,
            fitted: None,
            clock: 0.0,
            moving: 0.0,
            last: None,
            fx: Fx::default(),
            keys: false,
        }
    }

    fn table(&self) -> Option<&TableView> {
        self.net.as_ref()?.table.as_ref()
    }

    fn mine(&self, seat: usize) -> bool {
        if self.net.is_some() {
            self.table().and_then(|v| v.you) == Some(seat as u8)
        } else {
            seat < self.people
        }
    }

    fn changed(&mut self) {
        self.press.cancel();
        self.focus = 0;
    }

    fn moved(&mut self, receipt: Receipt) {
        self.changed();
        self.pick = 0;
        self.last = Some(receipt);
        if receipt.action.roll() {
            self.moving = WALK;
            sound::play_with(Sfx::Move, 0.55, 1.3);
        } else {
            self.moving = TURN_END;
            let place = scene::Board::new(self.size).center(receipt.at);
            let color = if receipt.action.cost() {
                scene::CORAL
            } else {
                scene::GOLD
            };
            if !common::calm() && receipt.amount > 0 {
                self.fx.ring(place, color, 26.0);
            }
            sound::play_with(
                if matches!(receipt.action, Action::Rent(_) | Action::Fee | Action::Tax) {
                    Sfx::Hit
                } else {
                    Sfx::Select
                },
                0.6,
                1.0,
            );
        }
    }

    fn play(&mut self, choice: u8) {
        let Some(b) = &mut self.board else { return };
        if let Some(n) = &mut self.net {
            n.send(ClientMsg::Quays {
                hand: n.hand,
                ply: b.plies(),
                choice,
            });
        } else {
            let next = b
                .roll()
                .unwrap_or_else(|| Roll::new(common::rnd_index(ROLLS)).unwrap());
            if let Ok(r) = b.apply(b.turn(), choice, next) {
                self.moved(r)
            }
        }
    }

    fn step(&mut self, dt: f32) {
        self.clock += dt;
        self.fx.update(dt);
        if self.net.is_some() {
            self.poll(dt);
        }
        if self.status != Status::Running || (self.guide || self.assets) && self.net.is_none() {
            return;
        }
        if let Some(b) = self.board.as_mut().filter(|b| !b.over()) {
            self.remaining = (self.remaining - dt).max(0.0);
            if self.net.is_none() && self.remaining == 0.0 {
                b.close();
                self.moving = 0.0;
                self.changed();
                return;
            }
        }
        if self.moving > 0.0 {
            let bot_roll = self.last.is_some_and(|r| {
                r.action.roll()
                    && self
                        .table()
                        .is_some_and(|t| t.seats[r.seat].kind == SeatKind::Bot)
            });
            self.moving = (self.moving - if bot_roll { 1.7 * dt } else { dt }).max(0.0);
            if self.moving == 0.0 {
                if self.board.as_ref().is_some_and(Game::over) {
                    sound::play(Sfx::Bonus);
                } else if self.last.is_some_and(|r| r.action.roll()) {
                    sound::play_with(Sfx::Move, 0.55, 0.95);
                }
                self.changed();
            }
        }
        if self.net.is_none() && self.moving <= 0.0 {
            if let Some(b) = self
                .board
                .as_ref()
                .filter(|b| !b.over() && b.turn() >= self.people)
            {
                self.play(b.bot());
            }
        }
    }

    fn finish(&mut self) {
        if let Some(b) = self
            .board
            .as_ref()
            .filter(|b| b.over() && self.net.is_none())
        {
            self.status = if b.winners() & 1 != 0 {
                Status::Won
            } else {
                Status::Lost
            };
        }
    }

    fn projected_rent(b: &Game, choice: u8) -> Option<u32> {
        let mut after = b.clone();
        let r = after.apply(b.turn(), choice, b.roll()?).ok()?;
        Some(after.rent(r.at))
    }

    fn preview_offer(b: &Game, choice: u8) -> Option<Receipt> {
        let mut after = b.clone();
        after.apply(b.turn(), choice, b.roll()?).ok()
    }

    fn screen(&self) -> &'static str {
        if self.guide {
            "guide"
        } else if self.assets {
            "assets"
        } else if self.net.as_ref().is_some_and(|n| n.error.is_some()) {
            "error"
        } else if self.moving > 0.0 {
            "moving"
        } else if self.board.as_ref().is_some_and(Game::over) {
            "results"
        } else if self.board.as_ref().is_some_and(|b| b.roll().is_some()) {
            "offer"
        } else if self.board.is_some() {
            "roll"
        } else if let Some(t) = self.table() {
            if t.phase == Phase::Results {
                "aborted"
            } else {
                "room"
            }
        } else if self.net.is_some() {
            "joining"
        } else {
            "setup"
        }
    }
}

impl ArcadeGame for LanternQuays {
    fn id(&self) -> &'static str {
        "lantern_quays"
    }
    fn title(&self) -> &'static str {
        "Lantern Quays"
    }
    fn accent(&self) -> Color {
        scene::GOLD
    }
    fn controls_hint(&self) -> [&'static str; 2] {
        ["Tap or use arrow keys", "Space to confirm"]
    }
    fn touch_controls(&self) -> TouchControls {
        TouchControls::Pointer
    }
    fn chrome(&self) -> Chrome {
        Chrome::Table
    }
    fn added(&self) -> u32 {
        super::day(2026, 12, 18)
    }

    fn layout_fluid(&mut self, size: Vec2, inset: crate::ui::Insets) -> bool {
        let w = (size.x - inset.left - inset.right - 8.0).max(1.0);
        let h = (size.y - crate::table::bar(size) - inset.top - inset.bottom - 8.0).max(1.0);
        let scale = if size.y > size.x {
            (w / 500.0)
                .min(h / 680.0)
                .max(1.0)
                .min(w / 312.0)
                .min(h / 532.0)
        } else {
            (w / 1150.0)
                .min(h / 640.0)
                .max(1.0)
                .min(w / 590.0)
                .min(h / 310.0)
        };
        self.fitted = Some(vec2(w / scale, h / scale));
        false
    }

    fn layout(&mut self, portrait: bool) -> Vec2 {
        let size = self
            .fitted
            .take()
            .unwrap_or(if portrait { PORT } else { LAND });
        if self.size != size {
            self.size = size;
            self.changed();
            self.fx.clear();
        }
        size
    }

    fn reset(&mut self) {
        let start = START.with(|s| s.borrow_mut().take());
        if let Some(n) = &mut self.net {
            if n.conn.current() {
                if n.conn.status().active()
                    && n.error.is_none()
                    && matches!(start, None | Some(tables::Start::Table(_)))
                {
                    self.changed();
                    return;
                }
                n.conn.leave();
            }
        }
        let (size, people, bots) = (self.size, self.people, self.bots);
        *self = Self {
            size,
            people,
            bots,
            net: start.map(Net::new),
            ..Self::new()
        };
    }

    fn update(&mut self, dt: f32, input: &Input) {
        self.press
            .feed(dt, input.pointer, input.pointer_pressed, input.pointer_down);
        self.step(dt);
        if self.status == Status::Running {
            self.input(input);
        }
    }

    fn interrupted(&mut self) {
        self.press.cancel();
    }
    fn live_while_paused(&self) -> bool {
        self.net.is_some()
    }
    fn leave_asks(&self) -> bool {
        self.table()
            .is_some_and(|v| v.phase == Phase::Playing && v.you.is_some())
    }
    fn left(&mut self) {
        let playing = self.table().is_some_and(|v| v.phase == Phase::Playing);
        if let Some(n) = self.net.as_mut().filter(|n| !playing && n.conn.current()) {
            n.conn.leave();
        }
    }

    fn draw(&self) {
        self.paint();
    }
    fn shake(&self) -> Vec2 {
        Vec2::ZERO
    }
    fn preview_height(&self) -> f32 {
        136.0
    }
    fn preview(&self, t: f32, w: f32) {
        scene::preview(w, self.preview_height(), t);
    }
    fn score(&self) -> u32 {
        if self.net.is_some() {
            0
        } else {
            self.board.as_ref().map_or(0, |b| b.score(0))
        }
    }
    fn status(&self) -> Status {
        self.status
    }
    fn hud_stats(&self, out: &mut Vec<Stat>) {
        if let Some(b) = &self.board {
            out.push(Stat::Count(S::QRound, b.round().into()));
        }
    }
    fn bar_line(&self, out: &mut String) -> (u32, Option<i32>) {
        if let Some(code) = self.table().and_then(|v| v.code.as_deref()) {
            let _ = write!(out, "{} {code}", tr(S::BarRoom));
        } else if self.net.is_some() {
            out.push_str(tr(S::QPrivate));
        } else if self.board.is_some() {
            let _ = write!(
                out,
                "{} · {} {}",
                tr(S::QLocal),
                tr(S::QScore),
                self.score()
            );
        } else {
            out.push_str(tr(S::CardsTlMeta));
        }
        (0, None)
    }

    fn end_reason(&self, out: &mut String) {
        if self.status != Status::Running {
            if let Some(b) = &self.board {
                let _ = write!(
                    out,
                    "{} · {} {}",
                    self.leader(b),
                    tr(S::QWorth),
                    b.worth(b.winners().trailing_zeros() as usize)
                );
            }
        }
    }

    fn targets(&self, out: &mut Vec<(&'static str, Rect)>) {
        out.push(("status", Rect::new(0., 0., self.size.x * 0.25, 44.0)));
        for (key, r, on) in self.buttons() {
            if on {
                out.push((key.id(), r));
            }
        }
    }

    fn probe(&self, out: &mut String) {
        let b = self.board.as_ref();
        let n = self.net.as_ref();
        let t = self.table();
        let code = t.and_then(|v| v.code.as_deref()).unwrap_or("");
        let _ = write!(
            out,
            r#"{{"state":"{}","place":{},"dice":{:?},"people":{},"bots":{},"ply":{},"turn":{},"winners":{},"hand":{},"me":{},"seats":{},"code":"{}","worth":{:?}}}"#,
            self.screen(),
            b.map_or(0, |g| g.players()[g.turn()].at),
            b.and_then(Game::roll).map_or([0, 0], Roll::dice),
            self.people,
            self.bots,
            b.map_or(0, Game::plies),
            b.map_or(0, Game::turn),
            b.map_or(0, Game::winners),
            n.map_or(0, |n| n.hand),
            t.and_then(|t| t.you).map_or(-1, i32::from),
            t.map_or(self.people + self.bots, |t| t
                .seats
                .iter()
                .filter(|s| s.kind != SeatKind::Empty)
                .count()),
            code,
            core::array::from_fn::<_, QUAYS_SEATS, _>(|i| b.map_or(0, |g| g.worth(i)))
        );
    }
}
