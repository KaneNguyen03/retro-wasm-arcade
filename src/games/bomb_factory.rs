//! Bomb Factory: the player's robot against one to three computer robots on
//! the floor of the Assembly Hall. The rules are `arena::Arena`'s; this file
//! steps it from frame time, turns the keys into seat 0's input, keeps the
//! score and draws the floor in plain shapes. Once the player's robot is
//! knocked out, the bots' round is played out fast, a bounded number of
//! ticks an update: the run ends at the round's end, with every place known.

use super::{ArcadeGame, Input, Stat, Status, TouchControls};
use crate::art;
use crate::i18n::{fill, tr, S};
use crate::table_ui::SEAT_COLORS;
use crate::theme;
use arena::bot::{Bot, Level, EASY, NORMAL};
use cards::Rng;
use arena::{Arena, Event, Tile, ASSEMBLY_HALL, COLS, DOWN, FUSE_TICKS, LEFT, OVERTIME_FUSE_TICKS, OVERTIME_TICK, RIGHT, ROUND_TICKS, ROWS, SEATS, TICKS_PER_SECOND, TILE, UP};
use macroquad::prelude::*;

const FIELD: Vec2 = Vec2::new((COLS * TILE) as f32, (ROWS * TILE) as f32);
const CELL: f32 = TILE as f32;
const LEVELS: [Level; 2] = [EASY, NORMAL];
const PLAY_OUT_TICKS: u32 = 200;

pub struct BombFactory {
    arena: Arena,
    bots: Vec<Bot>,
    rng: Rng,
    rivals: u8,
    level: usize,
    clock: f64,
    stepped: u32,
    axis: (i32, i32),
    dir: u8,
    plant: bool,
    score: u32,
    status: Status,
    events: Vec<Event>,
}

impl BombFactory {
    pub fn new() -> Self {
        let mut game = Self {
            arena: Arena::new(&ASSEMBLY_HALL, 1),
            bots: Vec::new(),
            rng: Rng::new(0),
            rivals: proto::BOMB_BOTS as u8,
            level: 1,
            clock: 0.0,
            stepped: 0,
            axis: (0, 0),
            dir: 0,
            plant: false,
            score: 0,
            status: Status::Running,
            events: Vec::new(),
        };
        game.reset();
        game
    }

    fn steer(&mut self, input: &Input) {
        let axis = (input.dx, input.dy);
        let turned_x = axis.0 != 0 && axis.0 != self.axis.0;
        let turned_y = axis.1 != 0 && axis.1 != self.axis.1;
        let across = if axis.0 < 0 { LEFT } else { RIGHT };
        let along = if axis.1 < 0 { UP } else { DOWN };
        self.dir = match axis {
            (0, 0) => 0,
            (_, 0) => across,
            (0, _) => along,
            _ if turned_x && !turned_y => across,
            _ if turned_y && !turned_x => along,
            _ if self.dir == across || self.dir == along => self.dir,
            _ => across,
        };
        self.axis = axis;
        self.plant |= input.action_pressed;
    }

    fn tick(&mut self) {
        let random = self.rng.next_u64() as u32;
        let mut inputs = [arena::Input::default(); SEATS];
        inputs[0] = arena::Input { dir: self.dir, plant: self.plant };
        self.plant = false;
        for ((bot, input), seat) in self.bots.iter_mut().zip(&mut inputs[1..]).zip(1u8..) {
            *input = bot.input(&self.arena, seat, random);
        }
        self.events.clear();
        self.arena.step(&inputs, random, &mut self.events);
        let worth = proto::BOMB_BOT_SCORE[self.level];
        for event in &self.events {
            match *event {
                Event::Ko { seat, by } if seat != 0 => {
                    self.score += if by == 0 { worth } else { 0 } + if self.arena.seats[0].alive { worth } else { 0 };
                }
                Event::End { ranks } => {
                    self.score += proto::BOMB_TAKE_PART;
                    let alone_on_top = ranks[0] == 1 && ranks[1..].iter().all(|r| *r != 1);
                    self.status = if alone_on_top { Status::Won } else { Status::Lost };
                }
                _ => {}
            }
        }
    }

    fn hue(seat: u8) -> Color {
        SEAT_COLORS[usize::from(seat) % SEAT_COLORS.len()]
    }

    fn draw_floor(&self) {
        let pal = theme::CHROME;
        art::rect(0.0, 0.0, FIELD.x, FIELD.y, theme::BG);
        for row in 0..ROWS {
            for col in 0..COLS {
                let (x, y) = (col as f32 * CELL, row as f32 * CELL);
                let tile = self.arena.tile((col, row));
                let ground = if tile == Tile::Shut { theme::BUMPER_EDGE } else { pal.s1 };
                art::rect(x + 1.0, y + 1.0, CELL - 2.0, CELL - 2.0, ground);
                let mid = vec2(x + CELL / 2.0, y + CELL / 2.0);
                match tile {
                    Tile::Pillar => art::rect(x + 3.0, y + 3.0, CELL - 6.0, CELL - 6.0, pal.s3),
                    Tile::Crate => art::rrect(Rect::new(x + 6.0, y + 6.0, CELL - 12.0, CELL - 12.0), 6.0, pal.face),
                    Tile::Stock => art::disc(mid, 12.0, theme::GOLD),
                    Tile::Range => art::rect(mid.x - 16.0, mid.y - 5.0, 32.0, 10.0, theme::GOLD),
                    Tile::Speed => art::rect(mid.x - 5.0, mid.y - 16.0, 10.0, 32.0, theme::GOLD),
                    Tile::Floor | Tile::Shut => {}
                }
                if self.arena.is_hot((col, row)) {
                    let by = self.arena.hot[(row * COLS + col) as usize].by;
                    art::rect(x + 8.0, y + 8.0, CELL - 16.0, CELL - 16.0, Self::hue(by));
                }
            }
        }
    }
}

impl Default for BombFactory {
    fn default() -> Self {
        Self::new()
    }
}

impl ArcadeGame for BombFactory {
    fn id(&self) -> &'static str {
        "bomb_factory"
    }

    fn title(&self) -> &'static str {
        "Bomb Factory"
    }

    fn accent(&self) -> Color {
        theme::ACCENT
    }

    fn controls_hint(&self) -> [&'static str; 2] {
        ["Arrows or WASD: walk", "Space or Enter: canister"]
    }

    fn touch_controls(&self) -> TouchControls {
        TouchControls::Pointer
    }

    fn listed(&self) -> bool {
        false
    }

    fn layout(&mut self, _portrait: bool) -> Vec2 {
        FIELD
    }

    fn reset(&mut self) {
        self.arena = Arena::new(&ASSEMBLY_HALL, 1 + self.rivals);
        self.bots = vec![Bot::new(LEVELS[self.level]); usize::from(self.rivals)];
        let seed = crate::harness::param("seed").map_or_else(|| u64::from(macroquad::rand::rand()) << 32 | u64::from(macroquad::rand::rand()), u64::from);
        self.rng = Rng::new(seed);
        (self.clock, self.stepped) = (0.0, 0);
        (self.axis, self.dir, self.plant) = ((0, 0), 0, false);
        (self.score, self.status) = (0, Status::Running);
        self.events.clear();
    }

    fn update(&mut self, dt: f32, input: &Input) {
        if self.status != Status::Running {
            return;
        }
        self.steer(input);
        self.clock += f64::from(dt);
        let due = (self.clock * f64::from(TICKS_PER_SECOND) + 1e-4) as u32;
        while self.stepped < due && self.status == Status::Running {
            self.stepped += 1;
            self.tick();
        }
        for _ in 0..PLAY_OUT_TICKS {
            if self.status != Status::Running || self.arena.seats[0].alive {
                break;
            }
            self.tick();
        }
    }

    fn draw(&self) {
        self.draw_floor();
        for c in &self.arena.canisters {
            let (x, y) = (c.at.0 as f32 * CELL, c.at.1 as f32 * CELL);
            art::rrect(Rect::new(x + 16.0, y + 12.0, CELL - 32.0, CELL - 24.0), 8.0, Self::hue(c.owner));
            let fuse = if self.arena.tick >= OVERTIME_TICK { OVERTIME_FUSE_TICKS } else { FUSE_TICKS };
            let left = c.due.saturating_sub(self.arena.tick) as f32 / fuse as f32;
            art::rect(x + 22.0, y + 20.0, (CELL - 44.0) * left.min(1.0), 5.0, theme::CHROME.text_hi);
        }
        for (p, seat) in self.arena.seats.iter().zip(0u8..).filter(|(p, _)| p.alive) {
            let at = vec2(p.x as f32, p.y as f32);
            art::disc(at, 20.0, Self::hue(seat));
            art::disc(at, 8.0, theme::CHROME.text_hi);
        }
    }

    fn shake(&self) -> Vec2 {
        Vec2::ZERO
    }

    fn preview_height(&self) -> f32 {
        90.0
    }

    fn preview(&self, t: f32, w: f32) {
        let pal = theme::CHROME;
        let cell = (w / 7.0).min(30.0);
        let left = (w - cell * 7.0) / 2.0;
        for row in 0..3 {
            for col in 0..7 {
                let (x, y) = (left + col as f32 * cell, row as f32 * cell);
                let pillar = row == 1 && col % 2 == 1;
                art::rect(x + 1.0, y + 1.0, cell - 2.0, cell - 2.0, if pillar { pal.s3 } else { pal.s1 });
            }
        }
        let walk = (t * 0.5).fract() * cell * 6.0;
        art::disc(vec2(left + cell / 2.0 + walk, cell / 2.0), cell * 0.32, theme::ACCENT);
    }

    fn score(&self) -> u32 {
        self.score
    }

    fn status(&self) -> Status {
        self.status
    }

    fn hud_stats(&self, out: &mut Vec<Stat>) {
        let left = ROUND_TICKS.saturating_sub(self.arena.tick) as f32 / TICKS_PER_SECOND as f32;
        let standing = self.arena.seats[1..].iter().filter(|p| p.alive).count() as u32;
        out.push(Stat::Time { secs: left, down: true });
        out.push(Stat::Count(S::BombRobots, standing));
    }

    fn end_reason(&self, out: &mut String) {
        if self.status != Status::Running {
            let out_by_me = u32::from(self.arena.seats[0].kos);
            fill(out, tr(S::WhyBombFactory), &[out_by_me, u32::from(self.rivals)]);
        }
    }

    fn probe(&self, out: &mut String) {
        use std::fmt::Write;
        let standing = self.arena.seats.iter().filter(|p| p.alive).count();
        let _ = write!(out, "{{\"tick\":{},\"standing\":{standing},\"canisters\":{}}}", self.arena.tick, self.arena.canisters.len());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use arena::{Canister, Cell, NOBODY};

    fn game(rivals: u8, level: usize) -> BombFactory {
        let mut game = BombFactory::new();
        (game.rivals, game.level) = (rivals, level);
        game.reset();
        game
    }

    fn step(game: &mut BombFactory, input: Input) {
        game.update(1.0 / TICKS_PER_SECOND as f32, &input);
    }

    fn tile_of(game: &BombFactory, seat: usize) -> arena::Cell {
        (game.arena.seats[seat].x / TILE, game.arena.seats[seat].y / TILE)
    }

    fn play_out(game: &mut BombFactory, seed: u64) {
        let (mut me, mut numbers) = (Bot::new(NORMAL), Rng::new(!seed));
        game.rng = Rng::new(seed);
        while game.status == Status::Running {
            let plan = me.input(&game.arena, 0, numbers.next_u64() as u32);
            let (dx, dy) = match plan.dir {
                UP => (0, -1),
                DOWN => (0, 1),
                LEFT => (-1, 0),
                RIGHT => (1, 0),
                _ => (0, 0),
            };
            step(game, Input { dx, dy, action_pressed: plan.plant, ..Input::default() });
        }
    }

    fn pocket(arena: &Arena, seat: usize) -> Vec<Cell> {
        let mut found = vec![(arena.seats[seat].x / TILE, arena.seats[seat].y / TILE)];
        let mut next = 0;
        while let Some(&(col, row)) = found.get(next) {
            for to in [(col, row - 1), (col, row + 1), (col - 1, row), (col + 1, row)] {
                if arena.tile(to) == Tile::Floor && !found.contains(&to) {
                    found.push(to);
                }
            }
            next += 1;
        }
        found
    }

    #[test]
    fn the_round_steps_twenty_ticks_a_second_whatever_the_frame_rate() {
        for seconds in [1u32, 7, 12] {
            for fps in [30u32, 60, 144] {
                let mut game = game(1, 0);
                game.arena.players = 1;
                game.arena.seats[1].alive = false;
                for _ in 0..fps * seconds {
                    game.update(1.0 / fps as f32, &Input::default());
                }
                assert_eq!(game.arena.tick, seconds * TICKS_PER_SECOND, "{seconds} s at {fps} frames a second");
            }
        }
        let mut uneven = game(1, 0);
        uneven.arena.players = 1;
        uneven.arena.seats[1].alive = false;
        for frame in 0..900 {
            uneven.update([1.0 / 30.0, 1.0 / 144.0, 1.0 / 60.0][frame % 3], &Input::default());
        }
        let elapsed = 300.0 * (1.0 / 30.0 + 1.0 / 144.0 + 1.0 / 60.0);
        assert_eq!(uneven.arena.tick, (elapsed * TICKS_PER_SECOND as f64) as u32, "frames of three lengths in turn");
        uneven.update(0.0, &Input::default());
        assert_eq!(uneven.arena.tick, (elapsed * TICKS_PER_SECOND as f64) as u32, "a frame of no length steps nothing");
    }

    #[test]
    fn a_bot_gives_its_level_once_for_the_knockout_and_once_for_being_outlasted() {
        for (level, worth) in [(0, 50), (1, 100)] {
            let mut mine = game(1, level);
            let at = tile_of(&mine, 1);
            mine.arena.canisters.push(Canister { at, owner: 0, range: 0, due: 0 });
            step(&mut mine, Input::default());
            assert_eq!((mine.score, mine.status), (2 * worth + 25, Status::Won), "level {level}: my beam, and I still stand");

            let mut its_own = game(1, level);
            its_own.arena.canisters.push(Canister { at, owner: 1, range: 0, due: 0 });
            step(&mut its_own, Input::default());
            assert_eq!((its_own.score, its_own.status), (worth + 25, Status::Won), "level {level}: its own beam: outlasted only");

            let mut both = game(1, level);
            let me = tile_of(&both, 0);
            both.arena.canisters.push(Canister { at, owner: 0, range: 0, due: 0 });
            both.arena.canisters.push(Canister { at: me, owner: 1, range: 0, due: 0 });
            step(&mut both, Input::default());
            assert_eq!((both.score, both.status), (worth + 25, Status::Lost), "level {level}: out in the same tick: the knockout counts, outlasting does not");
        }
    }

    #[test]
    fn the_round_is_played_out_a_bounded_number_of_ticks_an_update_once_the_player_is_out() {
        let mut game = game(3, 1);
        game.rng = Rng::new(1);
        let me = tile_of(&game, 0);
        game.arena.canisters.push(Canister { at: me, owner: 1, range: 0, due: 0 });
        let (mut updates, mut most) = (0, 0);
        while game.status == Status::Running {
            let before = game.arena.tick;
            step(&mut game, Input::default());
            (updates, most) = (updates + 1, most.max(game.arena.tick - before));
            assert!(game.status == Status::Running || game.arena.over, "the run ends at the round's end, not before");
            assert!(updates <= ROUND_TICKS / PLAY_OUT_TICKS + 1, "the round is over within {updates} updates");
        }
        assert_eq!(most, 1 + PLAY_OUT_TICKS, "an update steps its own tick and at most {PLAY_OUT_TICKS} more");
        assert!(updates > 1 && game.arena.tick > 2 * PLAY_OUT_TICKS, "seed 1 plays on for {} ticks: more than one update's worth", game.arena.tick);
        assert_eq!((game.score, game.status), (25, Status::Lost), "out first: taking part only, and the bots' places are settled");
        assert!(game.events.iter().any(|e| matches!(e, Event::End { ranks } if ranks[0] != 1)));
    }

    #[test]
    fn three_normal_bots_all_knocked_out_by_the_player_is_the_most_a_round_scores() {
        let mut game = game(3, 1);
        for seat in 1..=3 {
            let at = tile_of(&game, seat);
            game.arena.canisters.push(Canister { at, owner: 0, range: 0, due: 0 });
        }
        step(&mut game, Input::default());
        assert_eq!((game.score, game.status), (proto::BOMB_MAX_SCORE, Status::Won));
        assert_eq!(proto::BOMB_MAX_SCORE, 625);
    }

    #[test]
    fn the_shutdown_and_time_up_score_by_the_same_rule() {
        let mut dark = game(2, 1);
        dark.arena.tick = arena::SHUTDOWN_TICK;
        dark.arena.seats[0].x = 6 * TILE + TILE / 2;
        dark.arena.seats[0].y = 4 * TILE + TILE / 2;
        (dark.bots, dark.stepped) = (Vec::new(), arena::SHUTDOWN_TICK);
        dark.clock = f64::from(arena::SHUTDOWN_TICK) / f64::from(TICKS_PER_SECOND);
        step(&mut dark, Input::default());
        assert!(dark.events.contains(&Event::Ko { seat: 1, by: NOBODY }) && dark.events.contains(&Event::Ko { seat: 2, by: NOBODY }));
        assert_eq!((dark.score, dark.status), (2 * 100 + 25, Status::Won), "two bots taken by the shutdown while I stand in the middle: outlasted, not knocked out by me");

        let mut late = game(1, 1);
        (late.arena.tick, late.stepped) = (ROUND_TICKS - 1, ROUND_TICKS - 1);
        late.clock = f64::from(ROUND_TICKS - 1) / f64::from(TICKS_PER_SECOND);
        late.bots.clear();
        step(&mut late, Input::default());
        assert_eq!((late.score, late.status), (25, Status::Lost), "time up with the bot standing: taking part only, and no win");
    }

    #[test]
    fn a_whole_round_scores_what_the_rule_says_for_fixed_seeds() {
        for (seed, rivals, level) in [(1u64, 3u8, 1usize), (2, 2, 0), (3, 1, 1), (4, 3, 0)] {
            let mut game = game(rivals, level);
            play_out(&mut game, seed);
            let me = game.arena.seats[0];
            let outlasted = game.arena.seats[1..=usize::from(rivals)].iter().filter(|p| !p.alive && (me.alive || p.out < me.out)).count() as u32;
            let worth = proto::BOMB_BOT_SCORE[level];
            let setup = format!("seed {seed}, {rivals} rivals, level {level}");
            assert_eq!(game.score, 25 + worth * (u32::from(me.kos) + outlasted), "{setup}: {} knockouts, {outlasted} outlasted", me.kos);
            assert!(game.score <= 25 + 2 * worth * u32::from(rivals) && game.arena.tick <= ROUND_TICKS, "{setup}");
            let before = (game.score, game.arena.tick, game.arena.hash());
            step(&mut game, Input { action_pressed: true, ..Input::default() });
            assert_eq!((game.score, game.arena.tick, game.arena.hash()), before, "{setup}: a finished round stays as it is");
            let mut again = self::game(rivals, level);
            play_out(&mut again, seed);
            assert_eq!((again.score, again.arena.tick, again.arena.hash()), before, "{setup}: the same seed plays the same round again");
        }
    }

    #[test]
    fn the_keys_steer_seat_one_and_a_newly_pressed_direction_takes_over() {
        let mut game = game(1, 0);
        game.bots.clear();
        let hold = |dx, dy| Input { dx, dy, ..Input::default() };
        step(&mut game, hold(1, 0));
        assert_eq!((game.dir, game.arena.seats[0].x), (RIGHT, 6 * TILE + TILE / 2 + 12));
        step(&mut game, hold(1, 1));
        assert_eq!(game.dir, DOWN, "down pressed while right is held");
        step(&mut game, hold(1, 1));
        assert_eq!(game.dir, DOWN, "and kept while both are held");
        step(&mut game, hold(-1, 1));
        assert_eq!(game.dir, LEFT);
        step(&mut game, hold(0, 0));
        assert_eq!(game.dir, 0);
        game.update(0.01, &Input { action_pressed: true, ..Input::default() });
        assert!(game.arena.canisters.is_empty() && game.plant, "a press between two ticks is kept for the next one");
        step(&mut game, Input::default());
        assert_eq!(game.arena.canisters.len(), 1);
    }

    #[test]
    fn every_start_pocket_is_closed_and_no_first_canister_in_one_reaches_another() {
        let arena = Arena::new(&ASSEMBLY_HALL, SEATS as u8);
        let start = arena.seats[0];
        assert!(arena.seats.iter().all(|p| (p.stock, p.range, p.speed) == (start.stock, start.range, start.speed)), "every seat starts alike");
        assert_eq!(start.stock, 1, "one canister each at the start");
        let pockets: Vec<Vec<Cell>> = (0..SEATS).map(|seat| pocket(&arena, seat)).collect();
        for (seat, own) in pockets.iter().enumerate() {
            assert!(own.len() < 20, "seat {seat}'s start pocket is not closed: the floor it can walk has {} tiles", own.len());
            for (other, theirs) in pockets.iter().enumerate().filter(|(other, _)| *other != seat) {
                assert!(own.iter().all(|tile| !theirs.contains(tile)), "seats {seat} and {other} start in one pocket");
                for &(col, row) in own {
                    for (dx, dy) in [(0, -1), (0, 1), (-1, 0), (1, 0)] {
                        let arm = (1..=i32::from(start.range)).map(|n| (col + dx * n, row + dy * n));
                        for at in arm.take_while(|at| arena.tile(*at) != Tile::Pillar) {
                            let beside = theirs.iter().any(|t| (t.0 - at.0).abs() + (t.1 - at.1).abs() <= 1);
                            assert!(!beside, "a canister of seat {seat} on ({col}, {row}) reaches {at:?}, in or beside seat {other}'s pocket, crates broken or not");
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn a_robot_that_stands_on_its_own_canister_is_out_at_tick_48() {
        let mut own = game(1, 1);
        own.bots.clear();
        let (me, range) = (tile_of(&own, 0), own.arena.seats[0].range);
        own.arena.canisters.push(Canister { at: me, owner: 0, range, due: FUSE_TICKS });
        while own.status == Status::Running {
            step(&mut own, Input::default());
        }
        assert_eq!((own.arena.seats[0].out, own.arena.seats[1].alive), (FUSE_TICKS, true), "the constants allow it: only how the bots play keeps them from it");
        const { assert!(FUSE_TICKS < proto::BOMB_MIN_WIN_SECONDS * TICKS_PER_SECOND, "the server's shortest win is a judgment, not a floor of the simulation") };
    }

    #[test]
    fn the_shipped_bots_lose_no_robot_and_no_round_as_early_as_the_servers_limit() {
        let limit = proto::BOMB_MIN_WIN_SECONDS * TICKS_PER_SECOND;
        let (mut first_out, mut first_win, mut wins) = ((u32::MAX, 0, 0, 0), (u32::MAX, 0, 0, 0), 0);
        for rivals in 1..=proto::BOMB_BOTS as u8 {
            for level in 0..LEVELS.len() {
                for seed in 0..10u64 {
                    let mut numbers = Rng::new(seed);
                    let mut arena = Arena::new(&ASSEMBLY_HALL, 1 + rivals);
                    let mut bots = vec![Bot::new(NORMAL)];
                    bots.resize(1 + usize::from(rivals), Bot::new(LEVELS[level]));
                    let mut events = Vec::new();
                    while !arena.over {
                        let random = numbers.next_u64() as u32;
                        let mut inputs = [arena::Input::default(); SEATS];
                        for ((bot, input), seat) in bots.iter_mut().zip(&mut inputs).zip(0u8..) {
                            *input = bot.input(&arena, seat, random);
                        }
                        arena.step(&inputs, random, &mut events);
                    }
                    let setup = (rivals, level, seed);
                    let out = arena.seats[1..=usize::from(rivals)].iter().filter(|p| !p.alive).map(|p| p.out).min();
                    first_out = first_out.min((out.unwrap_or(u32::MAX), setup.0, setup.1, setup.2));
                    let won = matches!(events.last(), Some(Event::End { ranks }) if ranks[0] == 1 && ranks[1..].iter().all(|r| *r != 1));
                    if won {
                        (first_win, wins) = (first_win.min((arena.tick, setup.0, setup.1, setup.2)), wins + 1);
                    }
                }
            }
        }
        println!("60 rounds with the shipped bots: the earliest bot out at tick {}, the earliest of {wins} wins at tick {} (tick, rivals, level, seed: {first_out:?} and {first_win:?})", first_out.0, first_win.0);
        assert!(wins >= 5, "{wins} wins in 60 rounds: too few to say when the earliest comes");
        assert!(first_out.0 > limit && first_win.0 > limit, "a bot out at {first_out:?}, a win at {first_win:?} (tick, rivals, level, seed): not after the server's {limit} ticks");
    }
}
