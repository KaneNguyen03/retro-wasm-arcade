use super::{ArcadeGame, Chrome, Input, Stat, Status, TouchControls};
use crate::common::{self, Fx};
use crate::i18n::{tr, S};
use crate::kit::Press;
use crate::sound::{self, Sfx};
use crate::tables::{self, Conn};
use cards::Rng;
use macroquad::prelude::*;
use proto::{ClientMsg, Phase, SeatKind, TableView, QUAYS_SEATS};
use quays::{Action, Game, Receipt, Roll, Square, ROLLS};
use std::fmt::Write;

mod controls;
mod online;
mod pieces;
mod solid;
mod scene;
mod view;

#[cfg(test)]
mod tests;

use controls::Key;
use online::Net;

const WALK: f32 = 2.35;
const DICE: f32 = 0.75;
const TURN_END: f32 = 1.15;
const BOT_DECISION: f32 = 0.85;
const LINGER: f32 = 1.1;
const ZOOM: f32 = 0.7;
const MATCH_SECONDS: f32 = 20.0 * 60.0;
const PORT: Vec2 = vec2(354.0, 650.0);
const LAND: Vec2 = vec2(660.0, 340.0);

thread_local! {
    static START: std::cell::RefCell<Option<tables::Start>> = const { std::cell::RefCell::new(None) };
}

fn column(size: Vec2) -> f32 {
    common::clampf(size.x * 0.36, 300.0, 340.0)
}

pub fn open_online(start: tables::Start) {
    START.with(|s| *s.borrow_mut() = Some(start));
}

#[derive(PartialEq)]
enum Settlement {
    Waiting,
    Asking,
    Deferred,
}

pub struct LanternQuays {
    people: usize,
    bots: usize,
    board: Option<Game>,
    rng: Rng,
    net: Option<Net>,
    remaining: f32,
    guide: bool,
    details: bool,
    settlement: Settlement,
    assets: bool,
    status: Status,
    press: Press,
    focus: usize,
    axis: i32,
    pick: i32,
    inspect: Option<usize>,
    map: bool,
    suggested: std::cell::Cell<Option<(u32, u8)>>,
    unit: f32,
    // Presentation only.
    size: Vec2,
    fitted: Option<Vec2>,
    clock: f32,
    moving: f32,
    stage: f32,
    last: Option<Receipt>,
    cam: f32,
    floor: Option<f32>,
    cut: f32,
    close: bool,
    zoom: f32,
    spot: usize,
    fx: Fx,
    keys: bool,
}

impl LanternQuays {
    pub fn new() -> Self {
        Self {
            people: 1,
            bots: 3,
            board: None,
            rng: Rng::new(0),
            net: None,
            remaining: MATCH_SECONDS,
            guide: false,
            details: false,
            settlement: Settlement::Waiting,
            assets: false,
            status: Status::Running,
            press: Press::default(),
            focus: 0,
            axis: 0,
            pick: 0,
            inspect: None,
            map: false,
            suggested: Default::default(),
            unit: 1.0,
            size: LAND,
            fitted: None,
            clock: 0.0,
            moving: 0.0,
            stage: 0.0,
            last: None,
            cam: 0.0,
            floor: None,
            cut: 1.0,
            zoom: 1.0,
            spot: 0,
            close: true,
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
        self.inspect = None;
        self.suggested.set(None);
    }

    fn moved(&mut self, receipt: Receipt) {
        self.changed();
        self.pick = 0;
        self.map = false;
        self.last = Some(receipt);
        if receipt.action.roll() {
            self.moving = WALK;
            sound::play_with(Sfx::Move, 0.55, 1.3);
        } else {
            self.moving = TURN_END;
            let place = if self.near() {
                self.stage().spot(receipt.at)
            } else {
                scene::Board::new(self.size).center(receipt.at)
            };
            let color = if receipt.action.cost() {
                scene::CORAL
            } else {
                scene::GOLD
            };
            if !common::calm() && receipt.amount > 0 {
                self.fx.ring(place, color, 26.0);
            }
            let (sfx, volume) = match receipt.action {
                Action::Rent(_) | Action::Fee | Action::Tax => (Sfx::Hit, 0.6),
                Action::Reward | Action::Sell => (Sfx::Score, 0.5),
                _ => (Sfx::Select, 0.6),
            };
            sound::play_with(sfx, volume, 1.0);
        }
    }

    fn near(&self) -> bool {
        let Some(b) = &self.board else { return true };
        if self.moving > 0.0 {
            return self.last.is_some_and(|r| match r.action {
                Action::Fly | Action::Flight | Action::Host => false,
                Action::Upgrade => r.at == r.from,
                _ => true,
            });
        }
        if self.map || b.over() {
            return false;
        }
        if b.roll().is_some() {
            return !b.choices().any(|c| c >= quays::HOST);
        }
        self.last.is_some() && !self.mine(b.turn()) && self.stage < LINGER
    }

    fn view_target(&self) -> (f32, f32) {
        let Some(b) = &self.board else {
            return (scene::stroll(self.clock), self.panel().y - 10.0);
        };
        let at = match self.last.filter(|_| self.moving > 0.0) {
            Some(r) if !common::calm() => scene::landing(self.moving, r),
            Some(r) => r.at as f32,
            None => b.players()[self.actor(b)].at as f32,
        };
        let floor = if !self.tall() {
            self.size.y * 0.96
        } else if self.moving <= 0.0 && b.roll().is_some() {
            self.info().y - 10.0
        } else {
            self.goals().y - 10.0
        };
        (at, floor)
    }

    fn sky(&self) -> f32 {
        if self.tall() && self.board.is_some() {
            self.seat_card(1).bottom()
        } else {
            0.0
        }
    }

    fn stage(&self) -> scene::Stage {
        let (at, floor) = self.view_target();
        let cam = match self.board {
            Some(_) if self.close => self.cam,
            Some(_) => self.spot as f32,
            None => at,
        };
        let floor = if self.tall() { self.floor.unwrap_or(floor) } else { self.size.y * 0.96 };
        scene::Stage::new(self.size, self.sky(), floor, cam)
    }

    fn follow(&mut self, dt: f32) {
        let near = self.near();
        let (at, floor) = self.view_target();
        let lap = quays::STOPS as f32;
        let gap = (at - self.cam + lap * 0.5).rem_euclid(lap) - lap * 0.5;
        let jump = common::calm() || gap.abs() > 2.5;
        if near && self.close && gap.abs() > 2.5 {
            self.cut = 0.0;
        } else {
            self.cut += dt;
        }
        if jump || near != self.close {
            self.cam = at;
        } else {
            self.cam += gap * (1.0 - (-14.0 * dt).exp());
        }
        self.floor = Some(match self.floor {
            Some(old) if !common::calm() => old + (floor - old) * (1.0 - (-12.0 * dt).exp()),
            _ => floor,
        });
        self.close = near;
        if near {
            self.spot = self.cam.round() as usize % quays::STOPS;
        }
        let goal = f32::from(u8::from(near));
        let step = if common::calm() { 1.0 } else { dt / ZOOM };
        self.zoom += common::clampf(goal - self.zoom, -step, step);
    }

    fn settle(&mut self) {
        if !self.can_settle() {
            return;
        }
        let Some(b) = &mut self.board else { return };
        b.close();
        self.assets = false;
        self.settlement = Settlement::Deferred;
        self.moving = 0.0;
        self.stage = 0.0;
        self.changed();
        self.celebrate();
    }

    fn celebrate(&mut self) {
        let Some(b) = self.board.as_ref().filter(|b| b.over()) else {
            return;
        };
        let wins = b.winners();
        let me = self.table().and_then(|t| t.you);
        sound::play(match me {
            Some(s) if self.net.is_some() && wins & (1 << s) != 0 => Sfx::Win,
            Some(_) if self.net.is_some() => Sfx::Lose,
            _ => Sfx::Bonus,
        });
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
            let mut rng = self.rng.clone();
            let next = b
                .roll()
                .unwrap_or_else(|| Roll::new(rng.below(ROLLS)).unwrap());
            if let Ok(r) = b.apply(b.turn(), choice, next) {
                self.rng = rng;
                self.moved(r)
            }
        }
    }

    fn step(&mut self, dt: f32) {
        self.clock += dt;
        self.stage += dt;
        self.fx.update(dt);
        let elapsed = if self.net.is_some() { dt.max(common::real_dt()) } else { dt };
        if self.net.is_some() {
            self.remaining = (self.remaining - elapsed).max(0.);
            self.poll(elapsed);
        }
        if self.status != Status::Running || (self.guide || self.assets) && self.net.is_none() {
            return;
        }
        if self.net.is_none() && self.board.as_ref().is_some_and(|b| !b.over()) {
            self.remaining -= dt;
        }
        if self.moving > 0.0 {
            let before = self.moving;
            self.moving = (self.moving - elapsed).max(0.0);
            let roll = self.last.filter(|r| r.action.roll());
            let landed = WALK - DICE;
            if before > landed
                && self.moving <= landed
                && roll.is_some_and(|r| r.action == Action::Move)
            {
                sound::play_with(Sfx::Hit, 0.3, 1.6);
            }
            if self.moving == 0.0 {
                self.stage = 0.0;
                if self.board.as_ref().is_some_and(Game::over) {
                    self.celebrate();
                } else if let Some(r) = roll {
                    if r.amount > 0 {
                        sound::play_with(Sfx::Score, 0.5, 1.0);
                    } else {
                        sound::play_with(Sfx::Move, 0.55, 0.95);
                    }
                }
                self.changed();
            }
        }
        if self.settlement == Settlement::Waiting && self.moving <= 0. && self.can_settle() {
            self.settlement = Settlement::Asking;
            self.assets = true;
            self.changed();
            return;
        }
        if let Some(choice) = self.local_bot() {
            if choice == 0 || self.stage >= BOT_DECISION {
                self.play(choice);
            }
        }
    }

    fn local_bot(&self) -> Option<u8> {
        let b = self.board.as_ref()?;
        (self.net.is_none() && self.moving <= 0.0 && !b.over() && !self.mine(b.turn()))
            .then(|| self.suggest(b))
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

    fn preview(b: &Game, choice: u8) -> Option<(Receipt, Game)> {
        let mut after = b.clone();
        let r = after.apply(b.turn(), choice, b.roll()?).ok()?;
        Some((r, after))
    }

    fn actor(&self, b: &Game) -> usize {
        self.last
            .filter(|_| self.moving > 0.0)
            .map_or(b.turn(), |r| r.seat)
    }

    fn screen(&self) -> &'static str {
        if self.guide {
            "guide"
        } else if self.settlement == Settlement::Asking {
            "settle"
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
        self.unit = (1.0 / scale).max(1.0);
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
            self.floor = None;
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
        let (size, unit, people, bots) = (self.size, self.unit, self.people, self.bots);
        *self = Self {
            size,
            unit,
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
        self.follow(dt);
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
            out.push(Stat::Count(S::QRound, b.round()));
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
                out.push_str(&self.outcome_line(b));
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
            r#"{{"state":"{}","place":{},"dice":{:?},"people":{},"bots":{},"ply":{},"turn":{},"winners":{},"hand":{},"me":{},"seats":{},"code":"{}","worth":{:?},"round":{},"levels":{:?},"owners":{:?},"botChoice":{},"picked":{},"inspect":{},"view":"{}","win":"{}","moving":{}}}"#,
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
            core::array::from_fn::<_, QUAYS_SEATS, _>(|i| b.map_or(0, |g| g.worth(i))),
            b.map_or(0, Game::round),
            b.map_or([0; quays::STOPS], |g| g.plots().map(|p| p.level)),
            b.map_or([-1; quays::STOPS], |g| g
                .plots()
                .map(|p| p.owner.map_or(-1, |s| s as i32))),
            b.filter(|g| !g.over()).map_or(0, |g| self.suggest(g)),
            b.and_then(|g| self.picked(g)).unwrap_or(0),
            self.inspect.map_or(-1, |i| i as i32),
            if self.near() { "close" } else { "map" },
            b.filter(|g| g.over()).map_or("", |g| match g.victory() {
                Some((_, quays::Win::Beaches)) => "beaches",
                Some((_, quays::Win::Line)) => "line",
                None => "wealth",
            }),
            common::fixed(self.moving, 3)
        );
    }
}
