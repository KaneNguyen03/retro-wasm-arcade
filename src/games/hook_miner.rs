//! Hook Miner: a winch drone swings a hook over a cavern. Fire the line to
//! grab ore; heavy loads reel in slowly. Reach the level's goal before the
//! countdown ends.

use super::{ArcadeGame, Input, Status, TouchControls};
use crate::common::*;
use macroquad::prelude::*;

const FIELD: Vec2 = Vec2::new(720.0, 640.0);
const PIVOT: Vec2 = Vec2::new(360.0, 84.0);
const SURFACE_Y: f32 = 118.0;
const REST_LEN: f32 = 44.0;
const SWING_MAX: f32 = 1.25;
const SWING_RATE: f32 = 1.7;
const EXTEND_SPEED: f32 = 560.0;
const EMPTY_REEL_SPEED: f32 = 760.0;
const HOOK_RADIUS: f32 = 9.0;
const LEVEL_TIME: f32 = 45.0;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    BigGold,
    SmallGold,
    Gem,
    Rock,
}

impl Kind {
    fn value(self) -> u32 {
        match self {
            Kind::BigGold => 500,
            Kind::SmallGold => 100,
            Kind::Gem => 600,
            Kind::Rock => 20,
        }
    }

    /// Heavier loads reel in slower: speed = EMPTY_REEL_SPEED / (1 + weight).
    fn weight(self) -> f32 {
        match self {
            Kind::BigGold => 6.0,
            Kind::SmallGold => 1.6,
            Kind::Gem => 0.8,
            Kind::Rock => 8.5,
        }
    }

    fn radius(self) -> f32 {
        match self {
            Kind::BigGold => 34.0,
            Kind::SmallGold => 16.0,
            Kind::Gem => 13.0,
            Kind::Rock => 28.0,
        }
    }

    fn color(self) -> Color {
        match self {
            Kind::BigGold | Kind::SmallGold => pal::YELLOW,
            Kind::Gem => pal::MAGENTA,
            Kind::Rock => pal::STONE,
        }
    }
}

struct Item {
    pos: Vec2,
    kind: Kind,
    spin: f32,
}

enum Hook {
    Swinging,
    Extending,
    /// Reeling back in, carrying the item if one was caught.
    Reeling(Option<Item>),
}

pub struct HookMiner {
    items: Vec<Item>,
    hook: Hook,
    swing_time: f32,
    angle: f32,
    len: f32,
    level: u32,
    target: u32,
    time_left: f32,
    score: u32,
    status: Status,
    banner: f32,
    particles: Particles,
    popups: Popups,
}

/// Points the level adds to the previous level's goal.
fn level_quota(level: u32) -> u32 {
    600 + 250 * (level - 1)
}

impl HookMiner {
    pub fn new() -> Self {
        let mut game = Self {
            items: Vec::new(),
            hook: Hook::Swinging,
            swing_time: 0.0,
            angle: 0.0,
            len: REST_LEN,
            level: 1,
            target: 0,
            time_left: LEVEL_TIME,
            score: 0,
            status: Status::Running,
            banner: 0.0,
            particles: Particles::default(),
            popups: Popups::default(),
        };
        game.reset();
        game
    }

    fn start_level(&mut self, level: u32) {
        self.level = level;
        self.target += level_quota(level);
        self.time_left = LEVEL_TIME;
        self.hook = Hook::Swinging;
        self.len = REST_LEN;
        self.banner = 2.0;
        self.items.clear();

        let gems = 2 + (level as usize) / 2;
        let mut kinds = vec![Kind::BigGold; 3];
        kinds.extend(vec![Kind::SmallGold; 5]);
        kinds.extend(vec![Kind::Gem; gems.min(6)]);
        kinds.extend(vec![Kind::Rock; 3 + (level as usize).min(4)]);
        for kind in kinds {
            let r = kind.radius();
            for _ in 0..200 {
                let pos = vec2(rnd(r + 12.0, FIELD.x - r - 12.0), rnd(210.0, FIELD.y - r - 12.0));
                let free = self
                    .items
                    .iter()
                    .all(|o| o.pos.distance(pos) > o.kind.radius() + r + 12.0);
                if free {
                    self.items.push(Item {
                        pos,
                        kind,
                        spin: rnd(0.0, 6.0),
                    });
                    break;
                }
            }
        }
    }

    fn direction(&self) -> Vec2 {
        vec2(self.angle.sin(), self.angle.cos())
    }

    fn tip(&self) -> Vec2 {
        PIVOT + self.direction() * self.len
    }

    fn finish_level(&mut self) {
        if self.score >= self.target {
            self.start_level(self.level + 1);
        } else {
            self.status = Status::Lost;
        }
    }
}

fn draw_item(kind: Kind, pos: Vec2, spin: f32) {
    let r = kind.radius();
    let c = kind.color();
    match kind {
        Kind::BigGold | Kind::SmallGold => {
            draw_poly(pos.x, pos.y, 7, r, spin * 20.0, shade(c, 0.55));
            draw_poly(pos.x, pos.y, 7, r * 0.72, spin * 20.0 + 25.0, c);
            draw_poly_lines(pos.x, pos.y, 7, r, spin * 20.0, 2.0, pal::ORANGE);
            draw_circle(pos.x - r * 0.25, pos.y - r * 0.3, r * 0.14, pal::WHITE);
        }
        Kind::Gem => {
            draw_poly(pos.x, pos.y, 4, r, 0.0, alpha(c, 0.35));
            draw_poly_lines(pos.x, pos.y, 4, r, 0.0, 2.0, c);
            draw_poly_lines(pos.x, pos.y, 4, r * 0.5, 0.0, 1.5, pal::WHITE);
        }
        Kind::Rock => {
            draw_poly(pos.x, pos.y, 8, r, spin * 30.0, shade(c, 0.45));
            draw_poly_lines(pos.x, pos.y, 8, r, spin * 30.0, 2.0, c);
            draw_line(pos.x - r * 0.4, pos.y - r * 0.2, pos.x + r * 0.1, pos.y + r * 0.3, 2.0, c);
        }
    }
}

impl ArcadeGame for HookMiner {
    fn id(&self) -> &'static str {
        "hook_miner"
    }

    fn title(&self) -> &'static str {
        "HOOK MINER"
    }

    fn accent(&self) -> Color {
        pal::YELLOW
    }

    fn controls_hint(&self) -> [&'static str; 2] {
        ["SPACE or CLICK: fire hook", "Heavy ore reels slowly"]
    }

    fn touch_hint(&self) -> [&'static str; 2] {
        ["TAP: fire the hook", "Heavy ore reels slowly"]
    }

    fn touch_controls(&self) -> TouchControls {
        TouchControls::Pointer
    }

    fn layout(&mut self, _portrait: bool) -> Vec2 {
        FIELD
    }

    fn reset(&mut self) {
        self.score = 0;
        self.target = 0;
        self.status = Status::Running;
        self.swing_time = 0.0;
        self.angle = 0.0;
        self.particles.clear();
        self.popups.clear();
        self.start_level(1);
    }

    fn update(&mut self, dt: f32, input: &Input) {
        self.particles.update(dt);
        self.popups.update(dt);
        self.banner = (self.banner - dt).max(0.0);
        if self.status != Status::Running {
            return;
        }

        let fire = input.action_pressed || input.pointer_pressed;
        match std::mem::replace(&mut self.hook, Hook::Swinging) {
            Hook::Swinging => {
                self.swing_time += dt;
                self.angle = SWING_MAX * (self.swing_time * SWING_RATE).sin();
                if fire {
                    self.hook = Hook::Extending;
                }
            }
            Hook::Extending => {
                self.len += EXTEND_SPEED * dt;
                let tip = self.tip();
                let hit = self
                    .items
                    .iter()
                    .position(|i| i.pos.distance(tip) < i.kind.radius() + HOOK_RADIUS);
                let outside = tip.x < 0.0 || tip.x > FIELD.x || tip.y > FIELD.y;
                self.hook = match hit {
                    Some(index) => {
                        let item = self.items.swap_remove(index);
                        self.particles.burst(tip, item.kind.color(), 10, 120.0);
                        Hook::Reeling(Some(item))
                    }
                    None if outside => Hook::Reeling(None),
                    None => Hook::Extending,
                };
            }
            Hook::Reeling(load) => {
                let weight = load.as_ref().map_or(0.0, |i| i.kind.weight());
                self.len -= EMPTY_REEL_SPEED / (1.0 + weight) * dt;
                if self.len > REST_LEN {
                    self.hook = Hook::Reeling(load);
                } else {
                    self.len = REST_LEN;
                    if let Some(item) = load {
                        self.score += item.kind.value();
                        self.popups.add(
                            PIVOT + vec2(0.0, 70.0),
                            format!("+{}", item.kind.value()),
                            item.kind.color(),
                        );
                        self.particles.burst(self.tip(), item.kind.color(), 24, 220.0);
                    }
                }
            }
        }

        self.time_left -= dt;
        let idle = matches!(self.hook, Hook::Swinging);
        if self.time_left <= 0.0 || (self.items.is_empty() && idle) {
            self.time_left = self.time_left.max(0.0);
            self.finish_level();
        }
    }

    fn draw(&self) {
        // Cavern backdrop: sky strip, surface rail and rock strata.
        draw_rectangle(0.0, 0.0, FIELD.x, FIELD.y, pal::PANEL);
        draw_rectangle(0.0, 0.0, FIELD.x, SURFACE_Y, shade(pal::PURPLE, 0.18));
        for i in 0..7 {
            let y = SURFACE_Y + 40.0 + i as f32 * 76.0;
            for seg in 0..12 {
                let x = seg as f32 * 60.0;
                let wobble = ((seg * 7 + i * 3) % 5) as f32 * 4.0;
                draw_line(x, y + wobble, x + 60.0, y + (((seg + 1) * 7 + i * 3) % 5) as f32 * 4.0, 1.0, pal::GRID);
            }
        }
        draw_line(0.0, SURFACE_Y, FIELD.x, SURFACE_Y, 3.0, pal::ORANGE);

        // Time bar under the surface line.
        let frac = (self.time_left / LEVEL_TIME).clamp(0.0, 1.0);
        let bar = if frac < 0.25 { pal::RED } else { pal::GREEN };
        draw_rectangle(0.0, SURFACE_Y + 3.0, FIELD.x * frac, 5.0, bar);

        for item in &self.items {
            draw_item(item.kind, item.pos, item.spin);
        }

        // Rope, claw and any carried load.
        let tip = self.tip();
        let dir = self.direction();
        let side = vec2(dir.y, -dir.x);
        draw_line(PIVOT.x, PIVOT.y, tip.x, tip.y, 2.0, pal::WHITE);
        if let Hook::Reeling(Some(item)) = &self.hook {
            let p = tip + dir * (item.kind.radius() * 0.8);
            draw_item(item.kind, p, item.spin);
        }
        for s in [-1.0, 1.0] {
            let knuckle = tip + side * (9.0 * s);
            let claw = tip + side * (5.0 * s) + dir * 12.0;
            draw_line(tip.x, tip.y, knuckle.x, knuckle.y, 3.0, pal::CYAN);
            draw_line(knuckle.x, knuckle.y, claw.x, claw.y, 3.0, pal::CYAN);
        }

        // The winch drone: a hexagonal body hanging from the rail.
        draw_line(PIVOT.x - 150.0, 40.0, PIVOT.x + 150.0, 40.0, 3.0, pal::DIM);
        draw_line(PIVOT.x - 14.0, 40.0, PIVOT.x - 8.0, PIVOT.y - 20.0, 2.0, pal::DIM);
        draw_line(PIVOT.x + 14.0, 40.0, PIVOT.x + 8.0, PIVOT.y - 20.0, 2.0, pal::DIM);
        draw_poly(PIVOT.x, PIVOT.y - 6.0, 6, 24.0, 0.0, shade(pal::CYAN, 0.25));
        draw_poly_lines(PIVOT.x, PIVOT.y - 6.0, 6, 24.0, 0.0, 2.5, pal::CYAN);
        let blink = if (self.swing_time * 3.0).sin() > 0.0 { pal::GREEN } else { pal::RED };
        draw_circle(PIVOT.x, PIVOT.y - 6.0, 6.0, blink);

        self.particles.draw();
        self.popups.draw(30.0);

        // Goal read-out on the sky strip.
        let goal_color = if self.score >= self.target { pal::GREEN } else { pal::WHITE };
        text(&format!("LEVEL {}", self.level), 16.0, 30.0, 26.0, pal::YELLOW);
        text_right(&format!("GOAL {}", self.target), FIELD.x - 16.0, 30.0, 26.0, goal_color);
        text_right(&format!("{:.0}s", self.time_left.ceil()), FIELD.x - 16.0, 62.0, 26.0, bar);

        if self.banner > 0.0 && self.status == Status::Running {
            let a = self.banner.min(1.0);
            text_center(&format!("LEVEL {}", self.level), FIELD.x / 2.0, 300.0, 64.0, alpha(pal::YELLOW, a));
            text_center(
                &format!("reach {} points", self.target),
                FIELD.x / 2.0,
                340.0,
                28.0,
                alpha(pal::WHITE, a),
            );
        }
    }

    fn score(&self) -> u32 {
        self.score
    }

    fn status(&self) -> Status {
        self.status
    }

    fn hud_line(&self) -> String {
        format!("LV {}  GOAL {}  {:.0}s", self.level, self.target, self.time_left.ceil())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(kind: Kind) -> Item {
        Item {
            pos: Vec2::ZERO,
            kind,
            spin: 0.0,
        }
    }

    /// Line length reeled in during one 0.1 s step with the given load.
    fn reeled(load: Option<Kind>) -> f32 {
        let mut game = HookMiner::new();
        game.len = 400.0;
        game.hook = Hook::Reeling(load.map(item));
        game.update(0.1, &Input::default());
        400.0 - game.len
    }

    #[test]
    fn heavier_loads_reel_in_slower() {
        let (empty, gem, small, big, rock) = (
            reeled(None),
            reeled(Some(Kind::Gem)),
            reeled(Some(Kind::SmallGold)),
            reeled(Some(Kind::BigGold)),
            reeled(Some(Kind::Rock)),
        );
        assert!(empty > gem && gem > small && small > big && big > rock);
        assert!(rock > 0.0);
    }

    #[test]
    fn hook_swings_until_fired_then_extends() {
        let mut game = HookMiner::new();
        game.update(0.3, &Input::default());
        assert!(matches!(game.hook, Hook::Swinging));
        assert!(game.angle.abs() > 0.0 && game.angle.abs() <= SWING_MAX);
        let fire = Input {
            action_pressed: true,
            ..Default::default()
        };
        game.update(0.016, &fire);
        assert!(matches!(game.hook, Hook::Extending));
        game.update(0.016, &Input::default());
        assert!(game.len > REST_LEN);
    }

    #[test]
    fn landing_a_load_scores_its_value() {
        let mut game = HookMiner::new();
        game.len = REST_LEN + 1.0;
        game.hook = Hook::Reeling(Some(item(Kind::Gem)));
        game.update(0.1, &Input::default());
        assert_eq!(game.score(), Kind::Gem.value());
        assert!(matches!(game.hook, Hook::Swinging));
    }

    #[test]
    fn countdown_advances_the_level_only_when_the_goal_is_met() {
        let mut game = HookMiner::new();
        let goal = game.target;
        game.score = goal;
        game.time_left = 0.01;
        game.update(0.02, &Input::default());
        assert_eq!(game.status(), Status::Running);
        assert_eq!(game.level, 2);
        assert!(game.target > goal);

        let mut game = HookMiner::new();
        game.time_left = 0.01;
        game.update(0.02, &Input::default());
        assert_eq!(game.status(), Status::Lost);
    }
}
