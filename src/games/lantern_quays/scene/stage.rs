use super::effects::{self, arc};
use super::*;
use crate::kit;
use pieces::{Actor, Kind};

pub(super) const STEP: f32 = 104.;
const WIDE: f32 = 98.;
const DEPTH: f32 = 120.;
const THICK: f32 = 27.;
const RAISE: f32 = 9.;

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
        Square::Festival => hex(0xe59a94),
        Square::Airport => hex(0x9dbcc4),
    }
}

fn plot(b: Option<&Game>, i: usize) -> (Option<usize>, u8) {
    match b {
        Some(g) => (g.plots()[i].owner, g.plots()[i].level),
        None => effects::sample(i).map_or((None, 0), |(s, n)| (Some(s), n)),
    }
}

impl Stage {
    pub fn new(size: Vec2, top: f32, floor: f32, cam: f32) -> Self {
        let tall = size.y > size.x;
        let wide = if tall { size.x } else { size.x - column(size) };
        let u = if tall {
            (wide / 292.).min(floor / 232.).min((floor - top) / 215.)
        } else {
            (wide / 318.).min(size.y / 236.)
        };
        Self {
            o: vec2(wide * 0.5, floor - 90. * u),
            u,
            wide,
            cam,
        }
    }

    pub fn card(w: f32, h: f32, cam: f32) -> Self {
        let u = (h / 184.).min(w / 250.);
        Self {
            o: vec2(w * 0.5, h - 84. * u),
            u,
            wide: w,
            cam,
        }
    }

    pub(super) fn tile(self) -> f32 {
        self.u * 280. * STEP / 300.
    }

    /// How much larger a tile is here than on the whole board.
    pub(super) fn pace(self, size: Vec2) -> f32 {
        self.tile() / (Board::new(size).rx * SPAN)
    }

    pub(super) fn sized(self, at: usize, k: f32) -> Self {
        let p = self.spot(at);
        Self {
            o: p + (self.o - p) * k,
            u: self.u * k,
            ..self
        }
    }

    pub(super) fn cam(self) -> Cam {
        harbor::sight(self.o - vec2(0., 98.4 * self.u), self.u, self.cam * STEP)
    }

    pub(super) fn view(self, top: f32) -> View {
        View {
            cam: self.cam(),
            wide: self.wide,
            top,
            boat: true,
            birds: true,
        }
    }

    fn on(self, d: f32, x: f32, z: f32) -> Vec3 {
        vec3((self.cam + d) * STEP + x, RAISE * near(d), z)
    }

    pub fn spot(self, at: usize) -> Vec2 {
        self.cam().spot(self.on(apart(at as f32, self.cam), 0., 10.))
    }

    fn block(self, paint: &mut Paint, i: usize, d: f32, b: Option<&Game>, t: f32) {
        paint.fresh();
        let a = near(d);
        let at = quays::square(i);
        let top = self.on(d, 0., 0.);
        let lip = match plot(b, i).0 {
            Some(s) => SEATS[s],
            None => mix(WOOD, CORAL, a),
        };
        let slab = Place {
            pos: top - Vec3::Y * THICK,
            rot: Mat3::IDENTITY,
            scale: vec3(WIDE, THICK, DEPTH),
        };
        paint.solid(&pieces::model(Kind::Tile), slab, lip);
        let flat = |inset: f32, from: f32, to: f32| {
            let half = WIDE * 0.5 - inset;
            [(-half, to), (half, to), (half, from), (-half, from)].map(|(x, z)| top + vec3(x, 0., z))
        };
        let (back, fore) = (-DEPTH * 0.5, DEPTH * 0.5);
        paint.patch(&flat(0., back, fore), mix(CREAM, GOLD, a));
        let rim = 1. + 8. * a;
        if at == Square::Beach {
            let lap = back + 66. + (t * 1.4 + i as f32).sin() * 3.;
            paint.patch(&flat(rim, back + rim, fore - rim), hex(0xf1cd8d));
            paint.patch(&flat(rim, back + rim, lap + 7.), WHITE);
            paint.patch(&flat(rim, back + rim, lap), SHALLOW);
        } else {
            paint.patch(&flat(rim, back + rim, fore - rim), CREAM);
            paint.patch(&flat(rim, back + rim, back + rim + 20.), front(i));
            let line = flat(rim, back + rim, back + rim + 20.);
            paint.line(line[0], line[1], paint.cam.pen * 0.5, INK);
        }
        paint.border(&flat(0., back, fore), paint.cam.pen * 0.5, INK);
        if a > 0.3 {
            paint.border(&flat(rim, back + rim, fore - rim), paint.cam.pen * 0.5, INK);
        }
        let plate = Place {
            pos: top + vec3(0., -THICK + 3.6, fore + 1.6),
            rot: Mat3::IDENTITY,
            scale: vec3(WIDE - 8., THICK - 7., 3.2),
        };
        paint.solid(&pieces::model(Kind::Quay), plate, CREAM);
    }

    fn name(self, cam: &Cam, i: usize, d: f32) {
        let a = near(d);
        let floor = size::CAPTION * kit::field_k();
        let size = (13. + 3. * a) * self.u;
        let p = cam.spot(self.on(d, 0., DEPTH * 0.5 + 3.) - Vec3::Y * (THICK * 0.5));
        kit::label(city(i), p.x, p.y + size.max(floor) * 0.35, size.max(floor), 98. * self.u, floor, INK, 0.5);
    }

    fn figures(self, b: &Game, now: Now) -> [Option<Figure>; QUAYS_SEATS] {
        let mover = now.filter(|(r, _)| r.action.roll() && r.at != r.from);
        let slot = |s: usize, at: usize| {
            let here = |j: &usize| {
                *j == s || b.players()[*j].at == at && mover.is_none_or(|(r, _)| r.seat != *j)
            };
            let n = b.seats().filter(here).count() as f32;
            let rank = b.seats().filter(here).filter(|&j| j < s).count() as f32;
            let bare = plot(Some(b), at).0.is_none()
                && matches!(quays::square(at), Square::City(_));
            let aside = if bare || n > 2. { 0. } else { 23. };
            aside + (rank - (n - 1.) * 0.5) * 30.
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
                        man.lift = w.lift * 28.;
                        man.lean = w.lift * 0.16;
                        man.squash = w.squash;
                    }
                    _ => {}
                }
            }
            out[s] = Some(man);
        }
        out
    }

    fn figure(self, paint: &mut Paint, man: &Figure, stuck: bool, on: bool, t: f32) {
        let d = apart(man.at, self.cam);
        if d.abs() > self.reach() {
            return;
        }
        let sway = if on { (t * 3.).sin() * 0.03 } else { 0. };
        let at = Place::new(self.on(d, man.x, 16.), 0., 1.);
        let actor = Actor {
            seat: man.seat,
            lift: man.lift,
            lean: man.lean + sway,
            squash: man.squash,
        };
        pieces::person(paint, at, &actor);
        if stuck && man.lift == 0. {
            let at = at.sub(vec3(0., 13., 0.), Mat3::IDENTITY, Vec3::ONE);
            paint.solid(&pieces::model(Kind::Buoy), at, CORAL);
        }
        if on {
            let up = 82. + man.lift + (t * 4.).sin() * 2.5;
            let at = at.sub(vec3(0., up, 0.), Mat3::from_rotation_y((t * 2.).sin() * 0.5 - 0.3), Vec3::splat(0.95));
            paint.solid(&pieces::model(Kind::Marker), at, GOLD);
        }
    }

    fn reach(self) -> f32 {
        self.wide * 0.66 / (STEP * self.u * 0.75) + 1.
    }

    fn object(self, paint: &mut Paint, i: usize, d: f32, b: Option<&Game>, now: Now, t: f32) -> bool {
        let a = near(d);
        let (owner, level) = plot(b, i);
        let side = -23. * a;
        let sway = (t * 1.2 + i as f32).sin() * 0.04;
        let at = Place::new(self.on(d, side, 0.), -0.42, 1.);
        match quays::square(i) {
            Square::City(_) if owner.is_none() && level == 0 => {
                if a < 0.5 {
                    let post = Place::new(self.on(d, 0., 2.), sway, 1.);
                    pieces::put(paint, Kind::Sign, post, WHITE);
                    return true;
                }
            }
            Square::City(_) | Square::Beach => {
                effects::lot(paint, i, at, (owner, level), now);
            }
            Square::Chance => {
                let spin = effects::spin(i, now);
                let hop = (t * 2. + i as f32).sin().max(0.) * 4.;
                let cube = Place::new(self.on(d, side, 4.), -0.45 + sway * 3. + spin, 1.);
                paint.shadow(&pieces::model(Kind::Chance), cube, cube.pos.y);
                let cube = cube.sub(Vec3::Y * hop, Mat3::IDENTITY, Vec3::ONE);
                paint.solid(&pieces::model(Kind::Chance), cube, GOLD);
            }
            Square::Tax => {
                pieces::put(paint, Kind::Bill, Place::new(self.on(d, side, 4.), -0.35 + sway, 1.), WHITE);
                if let Some((r, Beat::Settle(k))) = now {
                    if r.at == i && r.action == Action::Tax {
                        let down = 50. * (1. - effects::hit(k));
                        let at = Place::new(self.on(d, side + 12., 42.) + Vec3::Y * down, 0.3, 1.);
                        pieces::put(paint, Kind::Stamp, at, CORAL);
                    }
                }
            }
            Square::Start => pieces::gate(paint, Place::new(self.on(d, 0., -22.), 0., 1.15), t),
            Square::Isle => pieces::put(paint, Kind::Isle, Place::new(self.on(d, side, -4.), 0., 1.), WHITE),
            Square::Festival => pieces::fair(paint, Place::new(self.on(d, side, -8.), -0.35, 1.), t),
            Square::Airport => pieces::airport(paint, Place::new(self.on(d, side, -4.), 0., 0.95)),
        }
        if let Some((_, boost)) = b.and_then(Game::festival).filter(|(at, _)| *at == i) {
            for n in 0..boost {
                let x = (n as f32 - (f32::from(boost) - 1.) * 0.5) * 30.;
                let swing = Mat3::from_rotation_z((t * 2. + x).sin() * 0.12);
                let at = Place::new(self.on(d, x, -40.) + Vec3::Y * 84., 0., 1.1).sub(Vec3::ZERO, swing, Vec3::ONE);
                paint.solid(&pieces::model(Kind::Lantern), at, CORAL);
            }
        }
        false
    }

    fn price(self, cam: &Cam, i: usize, d: f32) {
        let floor = size::CAPTION * kit::field_k();
        let size = (11.5 * self.u).max(floor);
        let p = cam.spot(self.on(d, 0., 6.) + Vec3::Y * 33.5);
        common::text_center(&view::thousands(quays::price(i)), p.x, p.y + size * 0.35, size, INK);
    }

    pub(super) fn draw(self, b: Option<&Game>, now: Now, t: f32, purse: impl Fn(usize) -> Vec2) {
        let cam = self.cam();
        let reach = self.reach().ceil().min(15.) as i32;
        let middle = self.cam.round() as i32;
        let row: Vec<(usize, f32)> = (-reach..=reach)
            .map(|n| {
                let i = (middle + n).rem_euclid(quays::STOPS as i32) as usize;
                (i, (middle + n) as f32 - self.cam)
            })
            .collect();
        let mut paint = Paint::new(cam, INK);
        let sea = |x: f32, z: f32| vec3(self.cam * STEP + x, harbor::SEA, z);
        let edge = 104. * reach as f32;
        paint.patch(&[sea(-edge, 78.), sea(edge, 78.), sea(edge, -70.), sea(-edge, -70.)], hex(0x357f7b));
        for &(i, d) in &row {
            let x = d * STEP + (t * 0.8 + i as f32 * 2.).sin() * 6.;
            let long = 16. + 12. * crate::art::hash(i as u32 + 40);
            let z = 84. + 9. * crate::art::hash(i as u32 + 80);
            paint.line(sea(x - long, z), sea(x + long, z), paint.cam.pen * 0.9, hex(0xeaf1da));
            self.block(&mut paint, i, d, b, t);
        }
        let mut signs = Vec::new();
        let men: Vec<Figure> = b.map_or_else(Vec::new, |b| self.figures(b, now).into_iter().flatten().collect());
        for &(i, d) in &row {
            let taken = men.iter().any(|m| apart(m.at, i as f32).abs() < 0.45);
            if taken && matches!(quays::square(i), Square::City(_)) && plot(b, i).0.is_none() {
                continue;
            }
            if self.object(&mut paint, i, d, b, now, t) {
                signs.push((i, d));
            }
        }
        match b {
            None => self.parade(&mut paint, t),
            Some(b) => {
                let active = now.map_or(b.turn(), |(r, _)| r.seat);
                for man in &men {
                    let held = b.players()[man.seat];
                    let stuck = held.at == quays::ISLE && held.stuck > 0;
                    self.figure(&mut paint, man, stuck, man.seat == active, t);
                }
                if let Some((r, Beat::Settle(k))) = now {
                    if r.action == Action::Ferry {
                        let away = 1. - effects::hit(k * 0.6);
                        let at = Place::new(sea(-70. - 200. * away, 96.), -0.2, 1.4);
                        paint.solid(&pieces::model(Kind::Boat), at, CORAL);
                    }
                }
            }
        }
        drop(paint);
        for &(i, d) in &row {
            self.name(&cam, i, d);
        }
        for (i, d) in signs {
            self.price(&cam, i, d);
        }
        self.money(now, purse);
    }

    fn money(self, now: Now, purse: impl Fn(usize) -> Vec2) {
        let Some((r, beat)) = now else { return };
        let here = self.spot(r.at) - vec2(0., 34. * self.u);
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
        let mut paint = pieces::aloft(self.u * 1.6);
        for i in 0..7 {
            let p = part * 1.7 - i as f32 * 0.11;
            if (0. ..1.).contains(&p) {
                let spot = arc(from, to, crate::art::smooth(p), 30. * self.u);
                pieces::coin(&mut paint, spot, self.u * 0.95, p * TAU * 1.5 + i as f32);
            }
        }
    }

    fn parade(self, paint: &mut Paint, t: f32) {
        for (s, ahead, late) in [(3, 3., 0.2), (0, 2., 0.1), (2, -2., 0.3), (1, 0., 0.)] {
            let at = 9. + ahead + stroll(t - late);
            let hop = (at.fract() * PI).sin().max(0.);
            let man = Figure {
                seat: s,
                at,
                x: if s == 1 { 0. } else { 23. },
                lift: hop * 28.,
                lean: hop * 0.16,
                squash: 0.,
            };
            self.figure(paint, &man, false, s == 1, t);
        }
    }
}

pub(super) fn stroll(t: f32) -> f32 {
    let t = (t / 2.6).max(0.);
    t.floor() + crate::art::smooth((t.fract() - 0.72) / 0.28)
}
