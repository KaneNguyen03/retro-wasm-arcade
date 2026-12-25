use super::effects::{self, arc};
use super::*;
use crate::kit;

const SPAN: f32 = 117.;
const TOP: [(f32, f32); 4] = [(-58., 59.), (-44., 0.), (44., 0.), (58., 59.)];
const INNER: [(f32, f32); 4] = [(-50., 53.), (-39., 6.), (39., 6.), (50., 53.)];

#[derive(Clone, Copy)]
pub(in super::super) struct Stage {
    pub o: Vec2,
    pub u: f32,
    wide: f32,
    cam: f32,
}

struct Figure {
    seat: usize,
    at: f32,
    x: f32,
    lift: f32,
    lean: f32,
    squash: f32,
}

fn apart(at: f32, cam: f32) -> f32 {
    let lap = quays::STOPS as f32;
    (at - cam + lap * 0.5).rem_euclid(lap) - lap * 0.5
}

fn near(d: f32) -> f32 {
    crate::art::smooth(1.15 - d.abs() * 1.8)
}

fn front(at: usize) -> Color {
    match quays::square(at) {
        Square::City(d) => DISTRICTS[d],
        Square::Beach | Square::Tax | Square::Isle => SHALLOW,
        Square::Chance => LEAF,
        Square::Start => GOLD,
        Square::Festival => hex(0xf59ab0),
        Square::Airport => hex(0x7cc4ef),
    }
}

impl Stage {
    pub fn new(size: Vec2, floor: f32, cam: f32) -> Self {
        let tall = size.y > size.x;
        let wide = if tall { size.x } else { size.x - column(size) };
        let u = if tall {
            (wide / 292.).min(floor / 232.)
        } else {
            (wide / 318.).min(size.y / 236.)
        };
        Self {
            o: vec2(wide * 0.5, floor - 78. * u),
            u,
            wide,
            cam,
        }
    }

    pub fn card(w: f32, h: f32, cam: f32) -> Self {
        let u = (h / 184.).min(w / 250.);
        Self {
            o: vec2(w * 0.5, h - 76. * u),
            u,
            wide: w,
            cam,
        }
    }

    pub(super) fn view(self, top: f32) -> View {
        let above = self.o.y - top;
        let horizon = self.o.y - (self.u * 34.).max(above * 0.27);
        View {
            wide: self.wide,
            horizon,
            k: clampf((horizon - top) / 96., self.u * 0.6, self.u * 1.75),
            cam: self.cam,
            boat: true,
            birds: true,
        }
    }

    fn tile(self, d: f32) -> Frame {
        Frame::new(self.o + vec2(d * SPAN, -9. * near(d)) * self.u, 0., self.u)
    }

    pub fn spot(self, at: usize) -> Vec2 {
        self.tile(apart(at as f32, self.cam)).p(0., 20.)
    }

    fn plot(b: Option<&Game>, i: usize) -> (Option<usize>, u8) {
        match b {
            Some(g) => (g.plots()[i].owner, g.plots()[i].level),
            None => effects::sample(i).map_or((None, 0), |(s, n)| (Some(s), n)),
        }
    }

    fn square(self, i: usize, d: f32, b: Option<&Game>, now: Now, t: f32) {
        let f = self.tile(d);
        let a = near(d);
        let at = quays::square(i);
        let (owner, level) = Self::plot(b, i);
        let lip = match owner {
            Some(s) => SEATS[s],
            None => mix(WOOD, CORAL, a),
        };
        let edge = [(-58., 59.), (58., 59.), (58., 73.), (-58., 73.)];
        f.poly(&edge, lip);
        f.trace(&edge, LINE, INK);
        f.poly(&TOP, mix(CREAM, GOLD, a));
        let band = mix(front(i), GOLD, a);
        f.quad((-43.8, 1.), (43.8, 1.), (45.9, 10.), (-45.9, 10.), band);
        if a > 0. {
            f.poly(&INNER, alpha(CREAM, a));
            f.quad((-39., 6.), (39., 6.), (40.4, 12.), (-40.4, 12.), alpha(front(i), a));
        }
        if at == Square::Beach {
            let lap = 24. + (t * 1.4 + i as f32).sin() * 1.6;
            let (y, x) = (1. + 5. * a, 43.6 - 4.6 * a);
            let end = |y: f32| x + (y - 1. - 5. * a) * 0.235;
            let foam = end(lap + 3.);
            f.quad((-x, y), (x, y), (foam, lap + 3.), (-foam, lap + 3.), WHITE);
            let sea = end(lap);
            f.quad((-x, y), (x, y), (sea, lap), (-sea, lap), SHALLOW);
        }
        if a > 0. {
            f.trace(&INNER, 1.5, alpha(INK, a));
        }
        f.trace(&TOP, LINE, INK);
        let floor = size::CAPTION * kit::field_k();
        let name = (13. + 4. * a) * self.u;
        let base = f.p(0., 49.);
        kit::label(city(i), base.x, base.y, name.max(floor), 98. * self.u, floor, INK, 0.5);
        let g = f.sub(-22. * a, 0., 0., 1., 1.);
        let sway = (t * 1.2 + i as f32).sin() * 0.03;
        match at {
            Square::City(_) | Square::Beach => {
                let low = if at == Square::Beach { 30. } else { 28. };
                if owner.is_none() && level == 0 && at != Square::Beach {
                    if a < 0.5 {
                        self.sign(f.sub(0., 31., sway, 1., 1.), i);
                    }
                } else if a < 0.5 || owner.is_some() {
                    effects::lot(i, g.p(0., low), self.u * 1.16, (owner, level), now, t);
                } else {
                    pieces::shell(f.sub(-27., 32., 0., 0.8, 0.8), t);
                }
            }
            Square::Chance => {
                let spin = effects::spin(i, now);
                pieces::chance(g.sub(0., 4., -0.21 + sway + spin, 1., 1.));
            }
            Square::Tax => {
                pieces::bill(g.sub(-3., 6., 0.17 + sway, 1., 1.));
                if let Some((r, Beat::Settle(k))) = now {
                    if r.at == i && r.action == Action::Tax {
                        pieces::stamp(g.sub(0., 14., 0., 1., 1.), effects::hit(k));
                    }
                }
            }
            Square::Start => pieces::gate(g.sub(0., 31., 0., 1., 1.), t),
            Square::Isle => pieces::island(g.sub(0., 26., 0., 1.05, 1.05), t),
            Square::Festival => pieces::fair(g.sub(0., 27., 0., 0.86, 0.86), t),
            Square::Airport => pieces::airport(g.sub(0., 25., 0., 0.86, 0.86), t),
        }
        if let Some((_, boost)) = b.and_then(Game::festival).filter(|(at, _)| *at == i) {
            for n in 0..boost {
                let x = (n as f32 - (boost as f32 - 1.) * 0.5) * 22.;
                pieces::lantern(f.sub(x, -13., (t * 2. + x).sin() * 0.12, 0.9, 0.9), CORAL);
            }
        }
    }

    fn sign(self, f: Frame, i: usize) {
        f.capsule(0., 0., 0., -22., 5., INK);
        f.capsule(0., -1., 0., -22., 2.4, WOOD);
        let floor = size::CAPTION * kit::field_k();
        let size = (11.5 * self.u).max(floor);
        let price = view::thousands(quays::price(i));
        let half = common::text_width(&price, size) / self.u * 0.5 + 6.;
        let deep = size / self.u * 0.5 + 4.;
        f.rrect(-half - 1.6, -31. - deep - 1.6, half * 2. + 3.2, deep * 2. + 4.8, 5., INK);
        f.rrect(-half, -31. - deep, half * 2., deep * 2., 3.6, WHITE);
        let p = f.p(0., -31.);
        common::text_center(&price, p.x, p.y + size * 0.35, size, INK);
    }

    fn figures(self, b: &Game, now: Now) -> [Option<Figure>; QUAYS_SEATS] {
        let mover = now.filter(|(r, _)| r.action.roll() && r.at != r.from);
        let slot = |s: usize, at: usize| {
            let here = |j: &usize| {
                *j == s || b.players()[*j].at == at && mover.is_none_or(|(r, _)| r.seat != *j)
            };
            let n = b.seats().filter(here).count() as f32;
            let rank = b.seats().filter(here).filter(|&j| j < s).count() as f32;
            let bare = Self::plot(Some(b), at).0.is_none()
                && matches!(quays::square(at), Square::City(_));
            let aside = if bare || n > 2. { 0. } else { 19. };
            aside + (rank - (n - 1.) * 0.5) * 27.
        };
        let mut out: [Option<Figure>; QUAYS_SEATS] = Default::default();
        for s in b.seats() {
            let at = b.players()[s].at;
            let mut man = Figure {
                seat: s,
                at: at as f32,
                x: slot(s, at),
                lift: 0.,
                lean: 0.,
                squash: 0.,
            };
            if let Some((r, beat)) = now.filter(|(r, _)| r.seat == s && r.action.roll()) {
                match beat {
                    Beat::Dice(k) => {
                        man.at = r.from as f32;
                        man.x = slot(s, r.from);
                        man.squash = (k * PI * 4.).sin().abs() * 0.5;
                    }
                    Beat::Go(k) if r.at == r.from => {
                        man.x += (k * TAU * 5.).sin() * (1. - k) * 5.;
                    }
                    Beat::Go(k) => {
                        let w = motion::walk(r.from, r.at, k);
                        let steps = (quays::STOPS + r.at - r.from) % quays::STOPS;
                        let along = motion::reach(w);
                        man.at = r.from as f32 + along;
                        let part = along / steps as f32;
                        man.x = slot(s, r.from) * (1. - part) + slot(s, r.at) * part;
                        man.lift = w.lift * 24.;
                        man.lean = w.lift * 0.14;
                        man.squash = w.squash;
                    }
                    _ => {}
                }
            }
            out[s] = Some(man);
        }
        out
    }

    fn figure(self, man: &Figure, b: &Game, on: bool, t: f32) {
        let d = apart(man.at, self.cam);
        if (d.abs() - 0.6) * SPAN * self.u > self.o.x.max(self.wide) {
            return;
        }
        let f = self.tile(d).sub(man.x, 26. - 6. * near(d), 0., 1., 1.);
        let k = 1. - man.lift * 0.012;
        pieces::stand(f.sub(0., 0., 0., k, k), man.seat, false, t);
        let sway = if on { (t * 3.).sin() * 0.03 } else { 0. };
        let body = f.sub(
            0.,
            -man.lift,
            man.lean + sway,
            1. + man.squash * 0.12,
            1. - man.squash * 0.15,
        );
        pieces::person(body, man.seat, 0.);
        let held = b.players()[man.seat];
        if held.at == quays::ISLE && held.stuck > 0 && man.lift == 0. {
            pieces::buoy(body.sub(0., -7., 0., 1., 1.));
        }
        if on {
            let up = -63. - (t * 4.).sin() * 2.5;
            pieces::marker(f.sub(0., up - man.lift, 0., 1., 1.), GOLD);
        }
    }

    pub(super) fn draw(self, b: Option<&Game>, now: Now, t: f32, purse: impl Fn(usize) -> Vec2) {
        let u = self.u;
        let row = self.o.y + 48. * u;
        art::WORLD.quad(
            (-10., row + 14. * u),
            (self.o.x * 4., row + 14. * u),
            (self.o.x * 4., row + 47. * u),
            (-10., row + 39. * u),
            alpha(hex(0x184363), 0.44),
        );
        let reach = (self.wide * 0.5 / (SPAN * u)).ceil() as i32 + 3;
        let middle = self.cam.round() as i32;
        let mut row: Vec<(usize, f32)> = (-reach.min(15)..=reach.min(15))
            .map(|n| {
                let i = (middle + n).rem_euclid(quays::STOPS as i32) as usize;
                (i, (middle + n) as f32 - self.cam)
            })
            .collect();
        row.sort_unstable_by(|a, b| b.1.abs().total_cmp(&a.1.abs()));
        for (i, d) in row {
            self.square(i, d, b, now, t);
        }
        let Some(b) = b else { return self.parade(t) };
        let active = now.map_or(b.turn(), |(r, _)| r.seat);
        let mut crowd = self.figures(b, now);
        crowd.sort_unstable_by_key(|f| f.as_ref().is_some_and(|f| f.seat == active));
        for man in crowd.iter().flatten() {
            self.figure(man, b, man.seat == active, t);
        }
        if let Some((r, Beat::Settle(k))) = now {
            if r.action == Action::Ferry {
                let away = 1. - effects::hit(k * 0.6);
                pieces::boat(self.tile(0.).sub(-62. - 130. * away, 30., 0., 1.3, 1.3), t);
            }
        }
        self.money(now, purse);
    }

    fn money(self, now: Now, purse: impl Fn(usize) -> Vec2) {
        let Some((r, beat)) = now else { return };
        let here = self.tile(apart(r.at as f32, self.cam)).p(0., -8.);
        let (from, to, part) = match beat {
            Beat::Dice(_) => return,
            Beat::Go(k) => {
                let Some((start, length)) = motion::payday(r) else {
                    return;
                };
                (self.spot(0), purse(r.seat), (k - start) / length)
            }
            Beat::Settle(k) => {
                if r.amount == 0 {
                    return;
                }
                let sky = self.o - vec2(0., 150. * self.u);
                let mine = purse(r.seat);
                let (from, to) = match r.action {
                    Action::Rent(o) | Action::Takeover(o) => (mine, purse(o)),
                    Action::Sell => (here, mine),
                    Action::Reward => (sky, mine),
                    Action::Buy | Action::Develop | Action::Upgrade => (mine, here),
                    _ => (mine, sky),
                };
                (from, to, k)
            }
        };
        for i in 0..7 {
            let p = part * 1.7 - i as f32 * 0.11;
            if (0. ..1.).contains(&p) {
                let turn = (p * TAU * 1.5 + i as f32).cos().abs().max(0.25);
                let spot = arc(from, to, crate::art::smooth(p), 30. * self.u);
                pieces::coin(Frame::stretched(spot, 0., self.u * 0.9 * turn, self.u * 0.9));
            }
        }
    }

    fn parade(self, t: f32) {
        for (s, ahead, late) in [(3, 3., 0.2), (0, 2., 0.1), (2, -2., 0.3), (1, 0., 0.)] {
            let at = 9. + ahead + stroll(t - late);
            let d = apart(at, self.cam);
            let hop = (at.fract() * PI).sin().max(0.) * 24.;
            let f = self.tile(d).sub(if s == 1 { 0. } else { 19. }, 26. - 6. * near(d), 0., 1., 1.);
            pieces::stand(f, s, false, t);
            pieces::person(f.sub(0., -hop, hop * 0.005, 1., 1.), s, 0.);
            if s == 1 {
                let up = -63. - (t * 4.).sin() * 2.5;
                pieces::marker(f.sub(0., up - hop, 0., 1., 1.), GOLD);
            }
        }
    }
}

pub(super) fn stroll(t: f32) -> f32 {
    let t = (t / 2.6).max(0.);
    t.floor() + crate::art::smooth((t.fract() - 0.72) / 0.28)
}
