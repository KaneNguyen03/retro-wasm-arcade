use super::motion::{self, Beat};
use super::*;
use crate::art::{ease_back, ease_out, smooth};

const STEPPED: f32 = 3.5;

pub(super) fn sample(i: usize) -> Option<(usize, u8)> {
    match i {
        2 => Some((0, 2)),
        5 => Some((0, 4)),
        11 | 23 => Some((1, 3)),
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

fn arc(a: Vec2, b: Vec2, u: f32, height: f32) -> Vec2 {
    a.lerp(b, u) - vec2(0., (clampf(u, 0., 1.) * PI).sin() * height)
}

struct Pose {
    p: Vec2,
    ground: Vec2,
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
            tile.rect(-0.48, 0.24, 0.96, 0.48, paint(old));
        }
        tile.rect(-0.48, 0.24, 0.96 * k, 0.48, paint(owner));
        tile.rect(-0.48, 0.22, 0.96, 0.028, alpha(INK, 0.28));
    }

    pub(super) fn shore(self, i: usize, t: f32) {
        let tile = self.tile(i);
        let lap = (t * 1.5 + i as f32).sin() * 0.035;
        tile.vgrad(-0.48, -0.72, 0.96, 0.34 + lap, mix(SEA, INK, 0.12), mix(SEA, WHITE, 0.3));
        tile.rect(-0.48, -0.39 + lap, 0.96, 0.1, alpha(SEA, 0.35));
        for j in 0..6 {
            let x = j as f32 * 0.16 - 0.40;
            let y = -0.39 + lap + if j % 2 == 0 { 0.018 } else { -0.018 };
            tile.ellipse(x, y, 0.08, 0.052, WHITE);
        }
        for (j, y) in [-0.63, -0.52].into_iter().enumerate() {
            let x = (t * 0.9 + j as f32 * 2.1).sin() * 0.12;
            for dx in [-0.2, 0.18] {
                tile.arc(x + dx, y, 0.09, 0.022, PI * 1.15, PI * 1.85, alpha(WHITE, 0.8));
            }
        }
        for j in 0..7 {
            let n = i as u32 * 9 + j;
            let x = art::hash(n + 700) * 0.86 - 0.43;
            let y = art::hash(n + 760) * 0.42 - 0.24;
            tile.disc(x, y, 0.017, hex(0xd9a95c));
        }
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

    pub(super) fn festival(self, b: &Game, now: Now, t: f32) {
        let q = self.sprite();
        if let Some((at, boost)) = b.festival() {
            let host = settled(now, at).filter(|(r, _)| r.action == Action::Host);
            let drop = host.map_or(1., |(_, k)| ease_back(k * 2.));
            let tile = self.tile(at);
            for n in 0..boost {
                let x = (n as f32 - (boost as f32 - 1.) * 0.5) * 0.36;
                let p = tile.p(x, if far(at) { -1.02 } else { -1.5 }) - vec2(0., 40. * q * (1. - drop));
                let sway = (t * 2.2 + n as f32).sin() * 0.12;
                pieces::lantern(
                    Frame::new(p, sway, q * 0.74),
                    [CORAL, GOLD, hex(0xfb8ba3)][usize::from(n) % 3],
                );
            }
            if let Some((_, k)) = host {
                let sky = self.center(at) - vec2(0., 46. * q);
                for (j, c) in [GOLD, CORAL, SEATS[2]].into_iter().enumerate() {
                    let part = (k - 0.18 - j as f32 * 0.16) / 0.45;
                    if (0. ..1.).contains(&part) {
                        let p = sky + vec2((j as f32 - 1.) * 26., -((j % 2) as f32) * 13.) * q;
                        pieces::burst(Frame::new(p, 0., q * 0.8), part, c);
                    }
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
            f.disc(0., 0., 12., INK);
            f.disc(0., 0., 10.8, WHITE);
            f.disc(0., 0., 9.2, SEATS[s]);
            pieces::jet(f.sub(0.5, 0.5, -0.46, 0.34, 0.34), CORAL);
        }
    }

    fn lot(self, i: usize, (seat, level): (Option<usize>, u8), now: Now, t: f32) {
        let q = self.sprite();
        let p = self.tile(i).p(0., if far(i) { 0.62 } else { 0.48 });
        let mut c = seat.map_or(CREAM, |s| SEATS[s]);
        let (mut level, mut wide, mut tall, mut hop) = (level, 1., 1., 0.);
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
                    let turn = smooth(k / 0.75) * PI;
                    wide = turn.cos().abs().max(0.06);
                    hop = turn.sin() * 12. * q;
                    if turn < PI * 0.5 {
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
        let tall = tall.max(0.02);
        let ground = Frame::new(p, 0., q);
        let f = Frame::stretched(p - vec2(0., hop), 0., q * wide, q * tall);
        if quays::square(i) == Square::Beach {
            if seat.is_some() || level > 0 {
                let open = tall.min(1.) * wide;
                pieces::parasol(Frame::new(p - vec2(0., hop), 0., q), open, c, t + i as f32);
            } else {
                pieces::shell(ground, t + i as f32);
            }
        } else if level > 0 && tall > 0.03 {
            if let Some(k) = site.filter(|_| level > 1) {
                pieces::scaffold(ground, top(level) * 0.8, k);
            }
            pieces::building(f, level, c, t + i as f32);
        }
        if let Some(k) = site {
            pieces::dust(ground, k);
            if k > 0.55 && tall > 0.5 {
                let shine = (k - 0.55) / 0.45;
                for x in [-13., 12.] {
                    art::sparkle(
                        ground.p(x, -top(level) * 0.8 - 6. * shine),
                        q * 7. * (shine * PI).sin(),
                        shine,
                        CREAM,
                    );
                }
            }
        }
    }

    pub(super) fn buildings(self, b: Option<&Game>, now: Now, t: f32) {
        for d in 0..=quays::STOPS / 2 {
            for (side, i) in [16 - d, (16 + d) % quays::STOPS].into_iter().enumerate() {
                let here = match b {
                    Some(g) => (g.plots()[i].owner, g.plots()[i].level),
                    None => sample(i).map_or((None, 0), |(s, level)| (Some(s), level)),
                };
                let lot = matches!(quays::square(i), Square::City(_) | Square::Beach);
                if !lot || side == 1 && i == 16 - d {
                    continue;
                }
                if b.is_some_and(|g| g.winning(i)) {
                    let f = Frame::new(self.tile(i).p(0., 0.4), 0., self.sprite());
                    let high = 62. + 6. * (t * 3. + i as f32).sin();
                    f.vgrad(-17., -high, 34., high, alpha(GOLD, 0.), alpha(GOLD, 0.5));
                }
                self.lot(i, here, now, t);
                if let (Some(s), level) = here {
                    self.badge(i, s, level);
                }
            }
        }
    }

    pub(super) fn errands(self, b: &Game, now: Now, t: f32) {
        let k = self.size() / 406.;
        let ferry = settled(now, quays::ISLE).filter(|(r, _)| r.action == Action::Ferry);
        let free = b.seats().map(|s| b.players()[s]);
        if ferry.is_some() || free.into_iter().any(|p| p.at == quays::ISLE && p.stuck == 0) {
            let away = ferry.map_or(0., |(_, p)| 1. - ease_out(p * 1.4));
            let p = self.rim(quays::ISLE, 0.5 + 2.2 * away);
            pieces::boat(Frame::new(p, 0., k * 1.05), t);
        }
        let Some((r, Beat::Settle(p))) = now else {
            return;
        };
        if r.action == Action::Tax {
            let f = Frame::new(self.tile(r.at).p(0.10, -0.15), 0., self.sprite());
            pieces::stamp(f, ease_out(p * 2.6));
        }
        if r.action == Action::Flight {
            let (a, z) = (self.center(r.from), self.center(r.at));
            let height = self.cloud(a, z);
            for i in 1..18 {
                let u = i as f32 / 18.;
                if u < p * 1.5 {
                    art::disc(arc(a, z, u, height), 2.7 * k.max(0.6), alpha(INK, 0.4));
                    art::disc(arc(a, z, u, height), 1.9 * k.max(0.6), CREAM);
                }
            }
        }
    }

    fn stop(self, i: usize) -> Vec2 {
        self.tile(i).p(0., if i.is_multiple_of(8) { 0. } else { -0.32 })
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
            f.rrect(x - 1.6, -2.4, 3.2, 4.8, 0.6, hex(0xffed9a));
        }
    }

    fn slot(self, b: &Game, s: usize, at: usize, skip: Option<usize>) -> Vec2 {
        let here = |j: &usize| b.players()[*j].at == at && Some(*j) != skip || *j == s;
        let stack = b.seats().filter(here).count();
        let rank = b.seats().filter(here).filter(|&j| j < s).count();
        let col = rank as f32 - (stack as f32 - 1.) * 0.5;
        self.stop(at)
            + if stack > 1 {
                vec2(col * 27., -5. - col.abs() * 6.)
            } else {
                Vec2::ZERO
            } * (self.size() / 406.)
    }

    fn pose(self, b: &Game, s: usize, now: Now) -> Pose {
        let at = b.players()[s].at;
        let rest = self.slot(b, s, at, None);
        let mut pose = Pose {
            p: rest,
            ground: rest,
            step: 0.,
            squash: 0.,
            fly: None,
        };
        let Some((r, beat)) = now.filter(|(r, _)| r.action.roll()) else {
            return pose;
        };
        let k = self.size() / 406.;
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
                pose.p = pose.ground;
            }
            return pose;
        }
        if let Beat::Dice(d) = beat {
            pose.squash = (d * PI * 4.).sin().abs() * 0.5;
        }
        if r.at == r.from {
            let shiver = (part * TAU * 5.).sin() * (1. - part) * 5. * k;
            pose.p.x += shiver;
            pose.ground = pose.p;
            return pose;
        }
        let start = self.slot(b, s, r.from, None);
        if r.action == Action::Fly {
            let (along, lift) = motion::flight(part);
            pose.ground = start.lerp(rest, along);
            pose.p = pose.ground - vec2(0., lift * self.cloud(start, rest));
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
        pose.p = pose.ground - vec2(0., w.lift * 15. * k);
        pose.step = w.lift * if w.tile % 2 == 0 { 1. } else { -1. };
        if matches!(beat, Beat::Go(_)) {
            pose.squash = w.squash;
        }
        pose
    }

    pub(super) fn tokens(self, b: &Game, now: Now, t: f32) {
        let q = self.sprite() * 0.76;
        let mut poses: [Option<(Pose, usize)>; QUAYS_SEATS] = Default::default();
        for s in b.seats() {
            poses[s] = Some((self.pose(b, s, now), s));
        }
        let depth = |p: &Option<(Pose, usize)>| {
            p.as_ref().map_or(f32::MAX, |(p, _)| {
                p.ground.y + if p.fly.is_some() { 1e4 } else { 0. }
            })
        };
        poses.sort_unstable_by(|a, b| depth(a).total_cmp(&depth(b)));
        let active = match now {
            Some((r, Beat::Settle(_))) => r.seat,
            _ => b.turn(),
        };
        for (pose, s) in poses.iter().flatten() {
            let s = *s;
            let on = s == active && !b.over();
            if let Some((along, lift)) = pose.fly {
                let small = 1. - lift * 0.4;
                Frame::new(pose.ground, 0., q * small).ellipse(0., 0., 20., 7., alpha(INK, 0.3));
                self.airborne(pose, s, along, lift, now);
                continue;
            }
            pieces::stand(Frame::new(pose.ground, 0., q), s, on, t);
            let cheer = if b.winners() & (1 << s) != 0 {
                (t * 5. + s as f32).sin().abs() * 13.
            } else {
                (t * 3. + s as f32).sin() * 0.8
            };
            let f = Frame::stretched(
                pose.p - vec2(0., if calm() { 0. } else { cheer * q }),
                0.,
                q * (1. + pose.squash * 0.13),
                q * (1. - pose.squash * 0.17),
            );
            pieces::person(f, s, pose.step);
            let held = b.players()[s];
            if held.at == quays::ISLE && held.stuck > 0 && pose.p == pose.ground {
                let buoy = Frame::stretched(f.p(0., -14.), 0., q, q * 0.5);
                buoy.ring(0., 0., 16., 8.4, INK);
                buoy.ring(0., 0., 16., 6., WHITE);
                for a in 0..4 {
                    let a = a as f32 * TAU / 4. + 0.4;
                    buoy.arc(0., 0., 16., 6., a, a + 0.8, CORAL);
                }
            }
            if on {
                let up = -75. - (t * 4.).sin() * 2.;
                f.tri((-8., up - 9.), (8., up - 9.), (0., up + 2.), WHITE);
                f.tri((-6., up - 8.), (6., up - 8.), (0., up), SEATS[s]);
            }
        }
    }

    fn airborne(self, pose: &Pose, s: usize, along: f32, lift: f32, now: Now) {
        let Some((r, _)) = now else { return };
        let q = self.sprite() * 0.76;
        let (a, z) = (self.center(r.from), self.center(r.at));
        let dir = if z.x < a.x { -1. } else { 1. };
        for i in 1..6 {
            let back = along - i as f32 * 0.035;
            if back > 0. {
                let p = arc(a, z, back, self.cloud(a, z));
                art::disc(p, (6. - i as f32 * 0.7) * q, alpha(CREAM, 0.5 - i as f32 * 0.08));
            }
        }
        let tilt = (along - 0.5) * 0.7 * lift.min(1.);
        let f = Frame::stretched(pose.p, tilt * dir, dir * q, q);
        pieces::person(f.sub(-1., 14., 0., dir * 0.9, 0.9), s, 0.);
        pieces::jet(f.sub(0., -2., 0., 1.5, 1.5), SEATS[s]);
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
        for i in 0..6 {
            let u = part * 1.7 - i as f32 * 0.12;
            if (0. ..1.).contains(&u) {
                let p = arc(from, to, smooth(u), height);
                let turn = (u * TAU * 1.5 + i as f32).cos().abs().max(0.25);
                pieces::coin(Frame::stretched(p, 0., q * 0.62 * turn, q * 0.62));
            }
        }
    }

    pub(super) fn stroll(self, t: f32) {
        let q = self.sprite() * 0.76;
        let k = self.size() / 406.;
        let mut spots = [(Vec2::ZERO, 0., 0usize); QUAYS_SEATS];
        for (s, spot) in spots.iter_mut().enumerate() {
            let u = t / 3.2 + s as f32 * 0.25;
            let at = [31, 7, 14, 24][s] + u as usize;
            let across = clampf(u.fract() / 0.2, 0., 1.);
            let p = self
                .stop(at % quays::STOPS)
                .lerp(self.stop((at + 1) % quays::STOPS), across);
            *spot = (p, (across * PI).sin().max(0.), s);
        }
        spots.sort_unstable_by(|a, b| a.0.y.total_cmp(&b.0.y));
        for (p, lift, s) in spots {
            pieces::stand(Frame::new(p, 0., q), s, false, t);
            pieces::person(Frame::new(p - vec2(0., lift * 15. * k), 0., q), s, lift);
        }
    }

    pub(super) fn excursion(self, t: f32) {
        let u = ((t / 12.).fract() - 0.4) / 0.22;
        if !(0. ..1.).contains(&u) {
            return;
        }
        let port = |i: &usize| quays::square(*i) == Square::Airport;
        let trip = Receipt {
            seat: 2,
            from: (0..quays::STOPS).find(port).unwrap_or(0),
            at: 13,
            action: Action::Fly,
            amount: 0,
            sold: 0,
            sold_plots: 0,
        };
        let (along, lift) = motion::flight(u);
        let (a, z) = (self.center(trip.from), self.center(trip.at));
        let pose = Pose {
            p: arc(a, z, along, self.cloud(a, z)),
            ground: a.lerp(z, along),
            step: 0.,
            squash: 0.,
            fly: None,
        };
        if along < 1. {
            self.airborne(&pose, trip.seat, along, lift, Some((trip, Beat::Go(u))));
        }
    }
}
