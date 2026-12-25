use super::motion::{self, Beat};
use super::*;
use crate::art::{ease_back, ease_out, smooth};
use pieces::{Actor, Kind};

const STEPPED: f32 = 3.5;

pub(super) fn sample(i: usize) -> Option<(usize, u8)> {
    match i {
        2 | 11 => Some((0, 2)),
        5 => Some((0, 4)),
        6 | 23 => Some((1, 3)),
        13 => Some((1, 1)),
        17 => Some((2, 5)),
        21 => Some((3, 2)),
        26 => Some((2, 1)),
        29 => Some((3, 4)),
        _ => None,
    }
}

pub(super) fn wash(tile: Frame, half: f32, c: Color) {
    let round = if half > 0.6 { 0.45 } else { 0.03 };
    tile.rrect(-half + 0.02, -0.72, half * 2. - 0.04, 1.44, round, c);
}

pub(super) fn outline(tile: Frame, half: f32, c: Color) {
    if half > 0.6 {
        tile.ring(0., 0., 0.70, 0.10, c);
        return;
    }
    let w = half * 2. - 0.04;
    for y in [-0.72, 0.60] {
        tile.rect(-half + 0.02, y, w, 0.12, c);
    }
    for x in [-half + 0.02, half - 0.14] {
        tile.rect(x, -0.72, 0.12, 1.44, c);
    }
}

pub(super) fn spin(i: usize, now: Now) -> f32 {
    match now {
        Some((r, Beat::Go(k))) if r.at == i => ease_out(k) * TAU * 3.,
        _ => 0.,
    }
}

pub(super) fn confetti(size: Vec2, t: f32) {
    for i in 0..46 {
        let v = art::hash(i + 400);
        let y = (art::hash(i + 460) * size.y + t * (46. + 60. * v)).rem_euclid(size.y + 24.) - 12.;
        let x = art::hash(i + 520) * size.x + (t * (1. + v) + i as f32).sin() * 14.;
        let turn = (t * (3. + 3. * v) + i as f32).cos();
        let f = Frame::stretched(vec2(x, y), v * TAU + t * v, 1., turn);
        let c = [SEATS[0], SEATS[1], SEATS[2], SEATS[3], CREAM][i as usize % 5];
        f.rect(-2.6, -4., 5.2, 8., c);
    }
}

fn settled(now: Now, i: usize) -> Option<(Receipt, f32)> {
    match now {
        Some((r, Beat::Settle(k))) if r.at == i => Some((r, k)),
        _ => None,
    }
}

pub(super) fn arc(a: Vec2, b: Vec2, u: f32, height: f32) -> Vec2 {
    a.lerp(b, u) - vec2(0., (clampf(u, 0., 1.) * PI).sin() * height)
}

pub(super) fn hit(k: f32) -> f32 {
    ease_out(k * 2.6)
}

pub(super) fn lot(paint: &mut Paint, i: usize, at: Place, (seat, level): (Option<usize>, u8), now: Now) {
    let mut c = seat.map_or(CREAM, |s| SEATS[s]);
    let (mut level, mut spin, mut tall, mut hop) = (level, 0., 1., 0.);
    let mut site = None;
    let top = |level: u8| pieces::HEIGHTS[usize::from(level).min(5)];
    if let Some((r, k)) = settled(now, i) {
        match r.action {
            Action::Buy | Action::Develop | Action::Upgrade => {
                let old = if r.action == Action::Upgrade { top(level.max(1) - 1) } else { 0. };
                tall = motion::rise(old / top(level).max(1.), k);
                site = Some(k);
            }
            Action::Takeover(s) => {
                let turn = smooth(k / 0.75);
                spin = turn * TAU;
                hop = (turn * PI).sin() * 20.;
                if turn < 0.5 {
                    c = SEATS[s];
                }
            }
            Action::Sell => {
                level = 1;
                c = SEATS[r.seat];
                tall = 1. - smooth(k / 0.7);
                site = Some(k);
            }
            _ => {}
        }
    }
    let still = Vec3::ONE;
    let raised = at.sub(vec3(0., hop, 0.), Mat3::from_rotation_y(spin), vec3(1., tall.max(0.03), 1.));
    if quays::square(i) == Square::Beach {
        if seat.is_some() || level > 0 {
            pieces::put(paint, Kind::Parasol, raised, c);
        } else {
            pieces::put(paint, Kind::Shell, at.sub(vec3(0., 0., 8.), Mat3::IDENTITY, still), WHITE);
        }
    } else if level > 0 && tall > 0.03 {
        if let Some(k) = site.filter(|k| level > 1 && *k < 0.8) {
            let high = top(level) * (0.9 - k * 0.4);
            let frame = at.sub(Vec3::ZERO, Mat3::IDENTITY, vec3(1., high, 1.));
            for (x, z) in [(-21., 18.), (21., 18.), (-21., -18.)] {
                let pole = frame.sub(vec3(x, 0., z), Mat3::IDENTITY, vec3(1.5, 1., 1.5));
                paint.solid(&pieces::model(Kind::Post), pole, WOOD);
            }
            for y in [0.5, 0.92] {
                let bar = at.sub(vec3(0., high * y, 18.), Mat3::IDENTITY, vec3(46., 2.4, 2.4));
                paint.solid(&pieces::model(Kind::Quay), bar, WOOD);
            }
        }
        pieces::put(paint, Kind::House(level.min(5)), raised, c);
    }
    if let Some(k) = site {
        pieces::dust(paint, at, k);
    }
}

struct Pose {
    ground: Vec3,
    lift: f32,
    step: f32,
    squash: f32,
    fly: Option<(f32, f32)>,
}

impl Board {
    fn cloud(self, a: Vec2, b: Vec2) -> f32 {
        let k = self.size() / 406.;
        (110. * k).min(a.y.min(b.y) - 52. * k).max(24. * k)
    }

    pub(super) fn band(self, i: usize, owner: Option<usize>, now: Now, blank: Color) {
        let tile = self.tile(i);
        let paint = |s: Option<usize>| s.map_or(blank, |s| SEATS[s]);
        let (mut old, mut k) = (owner, 1.);
        if let Some((r, part)) = settled(now, i) {
            old = match r.action {
                Action::Buy | Action::Develop => None,
                Action::Takeover(s) => Some(s),
                Action::Sell => Some(r.seat),
                _ => owner,
            };
            k = ease_out(part * 1.6);
        }
        if k < 1. {
            tile.rect(-0.47, 0.26, 0.94, 0.45, paint(old));
        }
        tile.rect(-0.47, 0.26, 0.94 * k, 0.45, paint(owner));
        let rule = if owner.is_some() { INK } else { alpha(INK, 0.3) };
        tile.rect(-0.47, 0.23, 0.94, 0.045, rule);
    }

    pub(super) fn shore(self, i: usize, t: f32) {
        let tile = self.tile(i);
        let lap = (t * 1.5 + i as f32).sin() * 0.035;
        tile.rect(-0.47, -0.71, 0.94, 0.4 + lap, WHITE);
        tile.rect(-0.47, -0.71, 0.94, 0.34 + lap, SHALLOW);
        tile.tri((-0.3, -0.56), (0.1, -0.58), (-0.2, -0.52), alpha(CREAM, 0.8));
    }

    pub(super) fn trail(self, i: usize, now: Now) {
        let Some((r, Beat::Go(k))) = now else { return };
        let (tile, half) = (self.tile(i), if i.is_multiple_of(8) { 0.75 } else { 0.5 });
        if r.action == Action::Move {
            let steps = (quays::STOPS + r.at - r.from) % quays::STOPS;
            let index = (quays::STOPS + i - r.from) % quays::STOPS;
            let age = motion::walk(r.from, r.at, k).travel - index as f32 + 0.28;
            if index > 0 && index <= steps && (0. ..STEPPED).contains(&age) {
                let glow = alpha(SEATS[r.seat], 0.62 * (1. - age / STEPPED));
                wash(tile, half, glow);
            }
        }
        if i == r.at && r.at != r.from {
            let beat = 0.6 + 0.4 * (k * TAU * 3.).sin();
            outline(tile, half, alpha(SEATS[r.seat], beat));
        }
    }

    pub(super) fn festival(self, paint: &mut Paint, b: &Game, now: Now, t: f32) {
        let q = self.unit();
        if let Some((at, boost)) = b.festival() {
            let host = settled(now, at).filter(|(r, _)| r.action == Action::Host);
            let drop = host.map_or(1., |(_, k)| ease_back(k * 2.));
            for n in 0..boost {
                let along = (f32::from(n) - (f32::from(boost) - 1.) * 0.5) * 0.62;
                let sway = Mat3::from_rotation_z((t * 2.2 + f32::from(n)).sin() * 0.12);
                let high = 95. * q + 1.4 * (1. - drop);
                let p = self.on(at, along, -0.2) + Vec3::Y * high;
                let c = [CORAL, GOLD, hex(0xe58a86)][usize::from(n) % 3];
                paint.solid(&pieces::model(Kind::Lantern), Place::new(p, 0., q * 1.35).sub(Vec3::ZERO, sway, Vec3::ONE), c);
            }
        }
    }

    pub(super) fn overlay(self, b: &Game, now: Now, t: f32) {
        let q = self.sprite();
        if let Some((r, k)) = now.and_then(|(r, _)| settled(now, r.at)).filter(|(r, _)| r.action == Action::Host) {
            let sky = self.center(r.at) - vec2(0., 46. * q);
            for (j, c) in [GOLD, CORAL, SEATS[2]].into_iter().enumerate() {
                let part = (k - 0.18 - j as f32 * 0.16) / 0.45;
                if (0. ..1.).contains(&part) {
                    let p = sky + vec2((j as f32 - 1.) * 26., -((j % 2) as f32) * 13.) * q;
                    pieces::burst(Frame::new(p, 0., q * 0.8), part, c);
                }
            }
        }
        for s in b.seats() {
            let Some(at) = b.players()[s].flight.map(usize::from) else {
                continue;
            };
            let hosted = b.festival().is_some_and(|(f, _)| f == at);
            let bob = (t * 3. + s as f32).sin() * 1.5;
            let p = self.rim(at, if hosted { 1.5 } else { 0.75 }) + vec2(0., bob * q);
            let f = Frame::new(p, 0., q * 0.8);
            f.disc(0., 1.6, 13., INK);
            f.disc(0., 0., 13., INK);
            f.disc(0., 0., 10.6, WHITE);
            f.disc(0., 0., 9., SEATS[s]);
            let mut paint = pieces::aloft(1.4);
            pieces::hang(&mut paint, p, q * 0.3, Kind::Jet, CORAL, 0.5);
        }
        if let Some((r, Beat::Settle(p))) = now.filter(|(r, _)| r.action == Action::Flight) {
            let (a, z) = (self.center(r.from), self.center(r.at));
            let height = self.cloud(a, z);
            let k = (self.size() / 406.).max(0.6);
            for i in (1..18).filter(|i| (*i as f32) < p * 27.) {
                let spot = arc(a, z, i as f32 / 18., height);
                art::disc(spot, 4. * k, INK);
                art::disc(spot, 2.4 * k, CREAM);
            }
        }
        for i in 0..quays::STOPS {
            if let (Some(s), level) = (b.plots()[i].owner, b.plots()[i].level) {
                self.badge(i, s, level);
            }
        }
    }

    pub(super) fn buildings(self, paint: &mut Paint, b: &Game, now: Now, t: f32) {
        for i in 0..quays::STOPS {
            if !matches!(quays::square(i), Square::City(_) | Square::Beach) {
                continue;
            }
            let here = (b.plots()[i].owner, b.plots()[i].level);
            let hop = if b.winning(i) { (t * 3. + i as f32 * 0.7).sin().abs() * 0.3 } else { 0. };
            let at = Place::new(self.on(i, 0., 0.42) + Vec3::Y * hop, paint.cam.yaw + CORNER, self.unit());
            self::lot(paint, i, at, here, now);
        }
    }

    pub(super) fn errands(self, paint: &mut Paint, b: &Game, now: Now, t: f32) {
        let q = self.unit();
        let ferry = settled(now, quays::ISLE).filter(|(r, _)| r.action == Action::Ferry);
        let free = b.seats().map(|s| b.players()[s]);
        if ferry.is_some() || free.into_iter().any(|p| p.at == quays::ISLE && p.stuck == 0) {
            let away = ferry.map_or(0., |(_, p)| 1. - ease_out(p * 1.4));
            let far = 1.7 + 2.4 * away;
            let bob = -1.2 + (t * 2.).sin() * 0.04;
            let p = self.on(quays::ISLE, 0., 0.) + vec3(-far * 0.7, bob, far * 0.4);
            paint.solid(&pieces::model(Kind::Boat), Place::new(p, -0.5, q * 1.2), CORAL);
        }
        if let Some((r, Beat::Settle(p))) = now.filter(|(r, _)| r.action == Action::Tax) {
            let down = 2. * (1. - hit(p));
            let at = self.on(r.at, 0.1, 0.) + Vec3::Y * (46. * q + down);
            paint.solid(&pieces::model(Kind::Stamp), Place::new(at, 0., q), CORAL);
        }
    }

    pub(super) fn stop(self, i: usize) -> Vec3 {
        self.on(i, 0., if i.is_multiple_of(8) { 0. } else { -0.36 })
    }

    fn badge(self, i: usize, seat: usize, level: u8) {
        if level < 2 {
            return;
        }
        let q = self.sprite().max(0.62);
        let f = Frame::new(self.tile(i).p(0., if far(i) { 0.93 } else { -0.93 }), 0., q);
        let half = if level > 4 { 8. } else { f32::from(level - 1) * 3.6 + 1.6 };
        f.rrect(-half - 1.4, -5.6, half * 2. + 2.8, 11.2, 4., INK);
        f.rrect(-half, -4.2, half * 2., 8.4, 3., SEATS[seat]);
        if level > 4 {
            f.star(0., 0., 7.4, 3.4, 5, -PI * 0.5, INK);
            f.star(0., 0., 5.8, 2.6, 5, -PI * 0.5, GOLD);
            return;
        }
        for n in 0..level - 1 {
            let x = (f32::from(n) - f32::from(level - 2) * 0.5) * 7.2;
            f.rrect(x - 2.5, -3.2, 5., 6.4, 1., INK);
            f.rrect(x - 1.6, -2.4, 3.2, 4.8, 0.6, hex(0xfbe3a0));
        }
    }

    fn slot(self, b: &Game, s: usize, at: usize, skip: Option<usize>) -> Vec3 {
        let here = |j: &usize| b.players()[*j].at == at && Some(*j) != skip || *j == s;
        let stack = b.seats().filter(here).count();
        let rank = b.seats().filter(here).filter(|&j| j < s).count();
        let col = rank as f32 - (stack as f32 - 1.) * 0.5;
        let (right, q) = (self.cam().right, self.unit() * std::f32::consts::SQRT_2);
        self.stop(at) + right * col * 25. * q + right.cross(Vec3::Y) * -col.abs() * 5. * q
    }

    fn pose(self, b: &Game, s: usize, now: Now) -> Pose {
        let at = b.players()[s].at;
        let rest = self.slot(b, s, at, None);
        let mut pose = Pose {
            ground: rest,
            lift: 0.,
            step: 0.,
            squash: 0.,
            fly: None,
        };
        let Some((r, beat)) = now.filter(|(r, _)| r.action.roll()) else {
            return pose;
        };
        let part = match beat {
            Beat::Go(k) => k,
            _ => 0.,
        };
        if r.seat != s {
            if at == r.at && r.at != r.from {
                let w = motion::walk(r.from, r.at, part);
                let come = if r.action == Action::Fly {
                    smooth((motion::flight(part).0 - 0.8) * 5.)
                } else if w.next == r.at {
                    w.across
                } else {
                    0.
                };
                pose.ground = self.slot(b, s, at, Some(r.seat)).lerp(rest, come);
            }
            return pose;
        }
        if let Beat::Dice(d) = beat {
            pose.squash = (d * PI * 4.).sin().abs() * 0.5;
        }
        if r.at == r.from {
            pose.ground += vec3(1., 0., 1.) * (part * TAU * 5.).sin() * (1. - part) * 0.12;
            return pose;
        }
        let start = self.slot(b, s, r.from, None);
        if r.action == Action::Fly {
            let (along, lift) = motion::flight(part);
            pose.ground = start.lerp(rest, along);
            pose.lift = lift * self.cloud(self.center(r.from), self.center(r.at)) / self.high();
            if part > 0. && along < 1. {
                pose.fly = Some((along, lift));
            }
            return pose;
        }
        let w = motion::walk(r.from, r.at, part);
        let stand = |tile: usize| {
            if tile == r.at {
                rest
            } else if tile == r.from {
                start
            } else {
                self.stop(tile)
            }
        };
        pose.ground = stand(w.tile).lerp(stand(w.next), w.across);
        pose.lift = w.lift * 0.7;
        pose.step = w.lift * if w.tile % 2 == 0 { 1. } else { -1. };
        if matches!(beat, Beat::Go(_)) {
            pose.squash = w.squash;
        }
        pose
    }

    pub(super) fn tokens(self, paint: &mut Paint, b: &Game, now: Now, t: f32) {
        let q = self.unit() * 1.12;
        let yaw = paint.cam.yaw;
        let active = match now {
            Some((r, Beat::Settle(_))) => r.seat,
            _ => b.turn(),
        };
        for s in b.seats() {
            let pose = self.pose(b, s, now);
            let on = s == active && !b.over();
            let cheer = if b.winners() & (1 << s) != 0 {
                (t * 5. + s as f32).sin().abs() * 0.5
            } else {
                0.
            };
            let mut lift = (pose.lift + cheer) / q;
            let ground = Place::new(pose.ground, yaw, q);
            let mut lean = pose.step * 0.14;
            if let (Some((along, up)), Some((r, _))) = (pose.fly, now) {
                let to = self.on(r.at, 0., 0.) - self.on(r.from, 0., 0.);
                let heading = (-to.z).atan2(to.x);
                let tilt = Mat3::from_rotation_z((0.5 - along) * 0.7 * up.min(1.));
                let jet = Place::new(pose.ground + Vec3::Y * pose.lift, heading, q * 1.5);
                paint.shadow(&pieces::model(Kind::Jet), jet, pose.ground.y);
                paint.solid(&pieces::model(Kind::Jet), jet.sub(Vec3::ZERO, tilt, Vec3::ONE), SEATS[s]);
                for i in 1..5 {
                    let back = to.normalize_or_zero() * (0.9 + i as f32 * 0.5);
                    let puff = Place::new(pose.ground + Vec3::Y * pose.lift - back, 0., 0.3 - i as f32 * 0.05);
                    paint.solid(&pieces::model(Kind::Ball), puff, WHITE);
                }
                lift += 8.;
                lean = 0.;
            }
            let actor = Actor {
                seat: s,
                lift,
                lean,
                squash: pose.squash,
            };
            pieces::person(paint, ground, &actor);
            let held = b.players()[s];
            if held.at == quays::ISLE && held.stuck > 0 && lift < 0.1 {
                let ring = ground.sub(vec3(0., 13., 0.), Mat3::IDENTITY, Vec3::ONE);
                paint.solid(&pieces::model(Kind::Buoy), ring, CORAL);
            }
            if on {
                let up = 84. + lift + (t * 4.).sin() * 3.;
                let at = ground.sub(vec3(0., up, 0.), Mat3::from_rotation_y((t * 2.).sin() * 0.5 - 0.3), Vec3::splat(1.1));
                paint.solid(&pieces::model(Kind::Marker), at, GOLD);
            }
        }
    }

    pub(super) fn payments(self, b: &Game, now: Now) {
        let Some((r, beat)) = now else { return };
        let q = self.sprite();
        let chest = |i: usize| self.center(i) - vec2(0., 22. * q);
        let lot = self.tile(r.at).p(0., 0.4);
        let (from, to, part) = match beat {
            Beat::Dice(_) => return,
            Beat::Go(k) => {
                let Some((start, length)) = motion::payday(r) else {
                    return;
                };
                let at = motion::walk(r.from, r.at, k);
                (self.center(0), chest(at.next), (k - start) / length)
            }
            Beat::Settle(k) => {
                if r.amount == 0 {
                    return;
                }
                let me = chest(r.from);
                let (from, to) = match r.action {
                    Action::Rent(o) | Action::Takeover(o) => (me, chest(b.players()[o].at)),
                    Action::Sell => (lot, me),
                    Action::Reward => (self.o, me),
                    Action::Buy | Action::Develop | Action::Upgrade => (me, lot),
                    _ => (me, self.o),
                };
                (from, to, k)
            }
        };
        self.coins(from, to, part);
    }

    fn coins(self, from: Vec2, to: Vec2, part: f32) {
        let q = self.sprite();
        let height = 24. * q + from.distance(to) * 0.12;
        let mut paint = pieces::aloft((q * 2.2).max(1.4));
        for i in 0..6 {
            let u = part * 1.7 - i as f32 * 0.12;
            if (0. ..1.).contains(&u) {
                let p = arc(from, to, smooth(u), height);
                pieces::coin(&mut paint, p, q * 0.7, u * TAU * 1.5 + i as f32);
            }
        }
    }
}
