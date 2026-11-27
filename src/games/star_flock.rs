//! Star Flock: a glider slides along the bottom and fires on its own while a
//! flock of 24 space creatures sweeps overhead and spits spores.

use super::{ArcadeGame, Input, Status, TouchControls};
use crate::common::*;
use macroquad::prelude::*;

const FIELD: Vec2 = Vec2::new(600.0, 700.0);
const FLOCK_ROWS: usize = 4;
const FLOCK_COLS: usize = 6;
const SPACING: Vec2 = Vec2::new(78.0, 58.0);
const SHIP_Y: f32 = 648.0;
const SHIP_SPEED: f32 = 390.0;
const DRAG_SPEED: f32 = 760.0;
const BEAM_SPEED: f32 = 640.0;
const FIRE_INTERVAL: f32 = 0.27;
const ENEMY_RADIUS: f32 = 20.0;
const MAX_SHOT_LEVEL: u32 = 3;

struct Enemy {
    row: usize,
    col: usize,
    phase: f32,
}

struct Beam {
    pos: Vec2,
    vel: Vec2,
}

pub struct StarFlock {
    ship_x: f32,
    lives: u32,
    shot_level: u32,
    fire_timer: f32,
    shield: f32,
    enemies: Vec<Enemy>,
    beams: Vec<Beam>,
    spores: Vec<Beam>,
    pickups: Vec<Vec2>,
    spore_timer: f32,
    wave: u32,
    banner: f32,
    clock: f32,
    score: u32,
    status: Status,
    stars: Vec<(Vec2, f32)>,
    particles: Particles,
}

fn row_color(row: usize) -> Color {
    [pal::MAGENTA, pal::ORANGE, pal::ORANGE, pal::PURPLE][row % 4]
}

impl StarFlock {
    pub fn new() -> Self {
        let stars = (0..70)
            .map(|_| (vec2(rnd(0.0, FIELD.x), rnd(0.0, FIELD.y)), rnd(15.0, 70.0)))
            .collect();
        let mut game = Self {
            ship_x: FIELD.x / 2.0,
            lives: 3,
            shot_level: 1,
            fire_timer: 0.0,
            shield: 0.0,
            enemies: Vec::new(),
            beams: Vec::new(),
            spores: Vec::new(),
            pickups: Vec::new(),
            spore_timer: 1.5,
            wave: 1,
            banner: 0.0,
            clock: 0.0,
            score: 0,
            status: Status::Running,
            stars,
            particles: Particles::default(),
        };
        game.reset();
        game
    }

    fn spawn_flock(&mut self) {
        self.enemies.clear();
        for row in 0..FLOCK_ROWS {
            for col in 0..FLOCK_COLS {
                self.enemies.push(Enemy {
                    row,
                    col,
                    phase: rnd(0.0, 6.28),
                });
            }
        }
        self.banner = 2.0;
        self.spore_timer = 1.5;
    }

    /// Where a flock member is right now: its slot in the formation plus the
    /// side-to-side sweep and a small bob.
    fn enemy_pos(&self, e: &Enemy) -> Vec2 {
        let rate = 0.85 + self.wave as f32 * 0.08;
        let sweep = 96.0 * (self.clock * rate).sin();
        let origin = vec2(
            (FIELD.x - (FLOCK_COLS - 1) as f32 * SPACING.x) / 2.0,
            84.0 + (self.wave.min(8) - 1) as f32 * 14.0,
        );
        origin
            + vec2(e.col as f32 * SPACING.x, e.row as f32 * SPACING.y)
            + vec2(sweep, 7.0 * (self.clock * 2.2 + e.phase).sin())
    }

    fn fire(&mut self) {
        let muzzle = vec2(self.ship_x, SHIP_Y - 22.0);
        let up = vec2(0.0, -BEAM_SPEED);
        let shots: &[(f32, f32)] = match self.shot_level {
            1 => &[(0.0, 0.0)],
            2 => &[(-11.0, 0.0), (11.0, 0.0)],
            _ => &[(-15.0, -70.0), (0.0, 0.0), (15.0, 70.0)],
        };
        for &(offset, drift) in shots {
            self.beams.push(Beam {
                pos: muzzle + vec2(offset, 0.0),
                vel: up + vec2(drift, 0.0),
            });
        }
    }

    fn hit_ship(&mut self) {
        self.particles.burst(vec2(self.ship_x, SHIP_Y), pal::CYAN, 40, 280.0);
        self.lives -= 1;
        self.shot_level = (self.shot_level - 1).max(1);
        self.shield = 2.0;
        if self.lives == 0 {
            self.status = Status::Lost;
        }
    }
}

fn draw_creature(row: usize, p: Vec2, t: f32) {
    let c = row_color(row);
    match row {
        // Lantern jelly: a glowing bell with an eye and trailing feelers.
        0 => {
            for i in -1..=1 {
                let x = p.x + i as f32 * 9.0;
                let sway = (t * 5.0 + i as f32).sin() * 4.0;
                draw_line(x, p.y + 6.0, x + sway, p.y + 22.0, 2.0, c);
            }
            draw_circle(p.x, p.y, 15.0, shade(c, 0.35));
            draw_circle_lines(p.x, p.y, 15.0, 2.5, c);
            draw_circle(p.x, p.y - 1.0, 6.0, pal::WHITE);
            draw_circle(p.x + (t * 2.0).sin() * 2.0, p.y - 1.0, 2.5, pal::BG);
        }
        // Prism moth: a diamond body with two flapping wings.
        1 | 2 => {
            let flap = (t * 9.0).sin() * 9.0;
            for s in [-1.0, 1.0] {
                draw_triangle(
                    vec2(p.x + s * 6.0, p.y - 4.0),
                    vec2(p.x + s * 24.0, p.y - 6.0 + flap),
                    vec2(p.x + s * 6.0, p.y + 8.0),
                    alpha(c, 0.75),
                );
            }
            draw_poly(p.x, p.y, 4, 13.0, 0.0, shade(c, 0.4));
            draw_poly_lines(p.x, p.y, 4, 13.0, 0.0, 2.5, pal::YELLOW);
            draw_circle(p.x, p.y, 3.0, pal::YELLOW);
        }
        // Orbiter: a hollow core circled by three motes.
        _ => {
            draw_circle_lines(p.x, p.y, 10.0, 3.0, c);
            draw_circle(p.x, p.y, 4.0, pal::WHITE);
            for i in 0..3 {
                let a = t * 3.0 + i as f32 * 2.094;
                draw_circle(p.x + a.cos() * 17.0, p.y + a.sin() * 17.0, 3.5, c);
            }
        }
    }
}

impl ArcadeGame for StarFlock {
    fn id(&self) -> &'static str {
        "star_flock"
    }

    fn title(&self) -> &'static str {
        "STAR FLOCK"
    }

    fn accent(&self) -> Color {
        pal::CYAN
    }

    fn controls_hint(&self) -> [&'static str; 2] {
        ["A/D or ARROWS: slide", "Auto-fire, grab power cells"]
    }

    fn touch_hint(&self) -> [&'static str; 2] {
        ["DRAG: slide the glider", "Auto-fire, grab power cells"]
    }

    fn touch_controls(&self) -> TouchControls {
        TouchControls::Pointer
    }

    fn layout(&mut self, _portrait: bool) -> Vec2 {
        FIELD
    }

    fn reset(&mut self) {
        self.ship_x = FIELD.x / 2.0;
        self.lives = 3;
        self.shot_level = 1;
        self.fire_timer = 0.4;
        self.shield = 1.5;
        self.beams.clear();
        self.spores.clear();
        self.pickups.clear();
        self.wave = 1;
        self.score = 0;
        self.status = Status::Running;
        self.particles.clear();
        self.spawn_flock();
    }

    fn update(&mut self, dt: f32, input: &Input) {
        self.clock += dt;
        self.particles.update(dt);
        self.banner = (self.banner - dt).max(0.0);
        for (pos, speed) in &mut self.stars {
            pos.y += *speed * dt;
            if pos.y > FIELD.y {
                pos.y -= FIELD.y;
            }
        }
        if self.status != Status::Running {
            return;
        }

        // Ship: keys slide it, a held pointer pulls it towards the finger.
        if input.dx != 0 {
            self.ship_x += input.dx as f32 * SHIP_SPEED * dt;
        } else if input.pointer_down {
            let gap = input.pointer.x - self.ship_x;
            self.ship_x += gap.clamp(-DRAG_SPEED * dt, DRAG_SPEED * dt);
        }
        self.ship_x = self.ship_x.clamp(26.0, FIELD.x - 26.0);
        self.shield = (self.shield - dt).max(0.0);

        self.fire_timer -= dt;
        if self.fire_timer <= 0.0 {
            self.fire_timer = FIRE_INTERVAL;
            self.fire();
        }

        // Beams against the flock.
        for b in &mut self.beams {
            b.pos += b.vel * dt;
        }
        let positions: Vec<Vec2> = self.enemies.iter().map(|e| self.enemy_pos(e)).collect();
        let mut killed = vec![false; self.enemies.len()];
        self.beams.retain(|b| {
            if b.pos.y < -20.0 {
                return false;
            }
            let hit = positions
                .iter()
                .enumerate()
                .position(|(i, p)| !killed[i] && p.distance(b.pos) < ENEMY_RADIUS);
            match hit {
                Some(i) => {
                    killed[i] = true;
                    false
                }
                None => true,
            }
        });
        for i in (0..self.enemies.len()).rev() {
            if killed[i] {
                let e = self.enemies.swap_remove(i);
                self.particles.burst(positions[i], row_color(e.row), 26, 240.0);
                self.particles.burst(positions[i], pal::WHITE, 8, 120.0);
                self.score += 40 + 20 * (FLOCK_ROWS - e.row) as u32;
                if chance(0.12) {
                    self.pickups.push(positions[i]);
                }
            }
        }

        // The flock spits spores, faster each wave.
        self.spore_timer -= dt;
        if self.spore_timer <= 0.0 && !self.enemies.is_empty() {
            self.spore_timer = (0.95 - self.wave as f32 * 0.08).max(0.3) * rnd(0.7, 1.3);
            let shooter = &self.enemies[rnd_index(self.enemies.len())];
            let from = self.enemy_pos(shooter) + vec2(0.0, 16.0);
            let fall = 210.0 + self.wave as f32 * 14.0;
            // Most spores lead towards where the glider is now; the rest scatter.
            let drift = if chance(0.6) {
                ((self.ship_x - from.x) / ((SHIP_Y - from.y) / fall)).clamp(-130.0, 130.0)
            } else {
                rnd(-45.0, 45.0)
            };
            self.spores.push(Beam {
                pos: from,
                vel: vec2(drift, fall),
            });
        }
        let ship = vec2(self.ship_x, SHIP_Y);
        let mut struck = false;
        self.spores.retain_mut(|s| {
            s.pos += s.vel * dt;
            if s.pos.distance(ship) < 17.0 {
                struck = true;
                return false;
            }
            s.pos.y < FIELD.y + 20.0
        });
        if struck && self.shield <= 0.0 {
            self.hit_ship();
        }

        // Power cells widen the shot; a full gun turns them into points.
        let mut collected = 0;
        self.pickups.retain_mut(|p| {
            p.y += 135.0 * dt;
            if (p.x - ship.x).abs() < 30.0 && (p.y - ship.y).abs() < 26.0 {
                collected += 1;
                return false;
            }
            p.y < FIELD.y + 20.0
        });
        for _ in 0..collected {
            if self.shot_level < MAX_SHOT_LEVEL {
                self.shot_level += 1;
            } else {
                self.score += 200;
            }
            self.particles.burst(ship, pal::GREEN, 20, 200.0);
        }

        if self.status == Status::Running && self.enemies.is_empty() {
            self.wave += 1;
            self.score += 300;
            self.spawn_flock();
        }
    }

    fn draw(&self) {
        draw_rectangle(0.0, 0.0, FIELD.x, FIELD.y, pal::BG);
        for (pos, speed) in &self.stars {
            let size = if *speed > 50.0 { 2.5 } else { 1.5 };
            draw_rectangle(pos.x, pos.y, size, size, alpha(pal::WHITE, speed / 90.0));
        }

        for e in &self.enemies {
            draw_creature(e.row, self.enemy_pos(e), self.clock + e.phase);
        }
        for b in &self.beams {
            draw_line(b.pos.x, b.pos.y, b.pos.x, b.pos.y + 16.0, 4.0, pal::CYAN);
            draw_line(b.pos.x, b.pos.y, b.pos.x, b.pos.y + 10.0, 1.5, pal::WHITE);
        }
        for s in &self.spores {
            draw_circle(s.pos.x, s.pos.y, 6.0, alpha(pal::RED, 0.5));
            draw_circle(s.pos.x, s.pos.y, 3.5, pal::YELLOW);
        }
        for p in &self.pickups {
            draw_poly_lines(p.x, p.y, 6, 13.0, self.clock * 120.0, 2.5, pal::GREEN);
            draw_rectangle(p.x - 2.0, p.y - 7.0, 4.0, 14.0, pal::GREEN);
            draw_rectangle(p.x - 7.0, p.y - 2.0, 14.0, 4.0, pal::GREEN);
        }

        // The glider: a kite hull, two swept fins and a flickering engine.
        if self.lives > 0 {
            let (x, y) = (self.ship_x, SHIP_Y);
            let blink = self.shield > 0.0 && (self.clock * 16.0).sin() > 0.0;
            let hull = if blink { pal::WHITE } else { pal::CYAN };
            let flame = 10.0 + (self.clock * 30.0).sin() * 4.0;
            draw_triangle(vec2(x - 5.0, y + 12.0), vec2(x + 5.0, y + 12.0), vec2(x, y + 12.0 + flame), pal::ORANGE);
            draw_triangle(vec2(x - 8.0, y + 2.0), vec2(x - 26.0, y + 16.0), vec2(x - 6.0, y + 12.0), shade(hull, 0.6));
            draw_triangle(vec2(x + 8.0, y + 2.0), vec2(x + 26.0, y + 16.0), vec2(x + 6.0, y + 12.0), shade(hull, 0.6));
            draw_triangle(vec2(x, y - 22.0), vec2(x - 11.0, y + 12.0), vec2(x + 11.0, y + 12.0), hull);
            draw_circle(x, y, 4.0, pal::BG);
        }

        self.particles.draw();
        draw_rectangle_lines(0.0, 0.0, FIELD.x, FIELD.y, 4.0, pal::CYAN);

        // Lives and gun level along the bottom edge.
        for i in 0..self.lives {
            draw_poly(20.0 + i as f32 * 22.0, FIELD.y - 16.0, 3, 8.0, 270.0, pal::CYAN);
        }
        for i in 0..MAX_SHOT_LEVEL {
            let lit = i < self.shot_level;
            let c = if lit { pal::GREEN } else { pal::GRID };
            draw_rectangle(FIELD.x - 26.0 - i as f32 * 12.0, FIELD.y - 26.0, 6.0, 18.0, c);
        }

        if self.banner > 0.0 && self.status == Status::Running {
            text_center(
                &format!("FLOCK {}", self.wave),
                FIELD.x / 2.0,
                FIELD.y / 2.0 + 40.0,
                52.0,
                alpha(pal::CYAN, self.banner.min(1.0)),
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
        format!("FLOCK {}  LIVES {}  GUN {}", self.wave, self.lives, self.shot_level)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_flock_has_24_creatures() {
        assert_eq!(StarFlock::new().enemies.len(), 24);
    }

    #[test]
    fn shot_grows_from_one_beam_to_three() {
        let mut game = StarFlock::new();
        for beams in 1..=3 {
            game.shot_level = beams as u32;
            game.beams.clear();
            game.fire();
            assert_eq!(game.beams.len(), beams);
        }
    }

    #[test]
    fn pickups_upgrade_the_gun_then_pay_points() {
        let mut game = StarFlock::new();
        game.fire_timer = 10.0;
        for expected in [2, 3, 3] {
            game.pickups.push(vec2(game.ship_x, SHIP_Y));
            game.update(0.001, &Input::default());
            assert_eq!(game.shot_level, expected);
        }
        assert_eq!(game.score(), 200);
    }

    #[test]
    fn a_beam_destroys_the_creature_it_hits() {
        let mut game = StarFlock::new();
        game.fire_timer = 10.0;
        let target = game.enemy_pos(&game.enemies[0]);
        game.beams.push(Beam {
            pos: target,
            vel: Vec2::ZERO,
        });
        game.update(0.0, &Input::default());
        assert_eq!(game.enemies.len(), 23);
        assert!(game.score() > 0);
        assert!(game.beams.is_empty());
    }

    #[test]
    fn three_spore_hits_end_the_game() {
        let mut game = StarFlock::new();
        game.fire_timer = 1000.0;
        game.spore_timer = 1000.0;
        for expected in [Status::Running, Status::Running, Status::Lost] {
            game.shield = 0.0;
            game.spores.push(Beam {
                pos: vec2(game.ship_x, SHIP_Y),
                vel: Vec2::ZERO,
            });
            game.update(0.0, &Input::default());
            assert_eq!(game.status(), expected);
        }
    }

    #[test]
    fn ship_follows_keys_and_a_held_pointer_and_stays_in_the_field() {
        let mut game = StarFlock::new();
        let start = game.ship_x;
        game.update(0.1, &Input { dx: -1, ..Default::default() });
        assert!(game.ship_x < start);
        let drag = Input {
            pointer: vec2(10_000.0, 0.0),
            pointer_down: true,
            ..Default::default()
        };
        for _ in 0..100 {
            game.update(0.03, &drag);
        }
        assert!(game.ship_x > start && game.ship_x <= FIELD.x);
    }
}
