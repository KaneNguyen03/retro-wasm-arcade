use super::*;
use pieces::Kind;

const SKY: Color = hex(0xf4d39a);
const GLARE: Color = hex(0xf8e0b2);
const HAZE: Color = hex(0xfcefd3);
const TIDE: Color = hex(0x4a9a93);
const DEEP: Color = hex(0x2f7674);
pub(super) const SEA: f32 = -30.;
pub(super) const LAP: f32 = STEP * quays::STOPS as f32 * 0.5;

const LAND: [(Kind, f32, f32, f32, f32); 7] = [
    (Kind::Cliff, -560., -1150., 3.1, 0.4),
    (Kind::Spire, -290., -1500., 2.9, 1.),
    (Kind::Cliff, 60., -1800., 2.7, 2.6),
    (Kind::Spire, 330., -1300., 2.3, 2.),
    (Kind::Cliff, 590., -1150., 3.2, 3.5),
    (Kind::Spire, 830., -1600., 3.2, 0.),
    (Kind::Cliff, 960., -1700., 2.6, 1.3),
];

pub(super) struct View {
    pub cam: Cam,
    pub wide: f32,
    pub top: f32,
    pub boat: bool,
    pub birds: bool,
}

pub(super) fn sight(o: Vec2, u: f32, x: f32) -> Cam {
    let pen = clampf(u * LINE, 2.2, 5.2);
    Cam::sight(o, 280. * u, vec3(x, 130., 310.), pen)
}

fn copies(x: f32, eye: f32) -> impl Iterator<Item = f32> {
    let near = x + ((eye - x) / LAP).round() * LAP;
    [-1., 0., 1.].into_iter().map(move |n| near + n * LAP)
}

fn swell(cam: &Cam, w: f32, t: f32) {
    for i in 0..44 {
        let deep = art::hash(i + 660);
        let z = -30. - 1430. * deep * deep;
        let home = art::hash(i + 700) * LAP;
        let long = 26. + 40. * art::hash(i + 9) + 6. * (t * 0.9 + i as f32).sin();
        for x in copies(home, cam.eye_x()) {
            let p = |dx: f32, dz: f32| cam.spot(vec3(x + dx, SEA, z + dz));
            let mid = p(0., 0.);
            if mid.x < -90. || mid.x > w + 90. {
                continue;
            }
            let k = p(1., 0.).x - mid.x;
            let c = if i % 3 == 0 { DEEP } else { hex(0xeaf1da) };
            let crest = [p(-long, 4.), p(-long * 0.45, -2.), p(long * 0.45, -2.), p(long, 4.)];
            for pair in crest.windows(2) {
                art::capsule(pair[0], pair[1], clampf(4. * k, 1.2, 5.), c);
            }
        }
    }
}

pub(super) fn backdrop(size: Vec2, v: View, t: f32) {
    let (w, h) = (size.x, size.y);
    let cam = v.cam.behind();
    let (line, u) = (cam.o.y, cam.s / 280.);
    art::rect(0., 0., w, line, SKY);
    art::rect(0., line - 62. * u, w, 62. * u, GLARE);
    art::rect(0., line - 27. * u, w, 27. * u, HAZE);
    art::rect(0., line, w, h - line, TIDE);
    for (part, c) in [(0.08, 0.2), (0.24, 0.42), (0.5, 0.62)] {
        let y = line + (h - line) * part;
        art::rect(0., y, w, h - y, mix(TIDE, SHALLOW, c));
    }
    art::rect(0., line - 1., w, 2., INK);
    let sun = vec2(v.wide * 0.74, (line - 58. * u).max((v.top + 34. * u).min(line - 31. * u)));
    art::disc(sun, 27. * u + cam.pen * 0.6, INK);
    art::disc(sun, 27. * u, hex(0xd8593a));
    art::disc(sun - vec2(3.4, 3.8) * u, 22.4 * u, hex(0xec7d4c));
    art::disc(sun - vec2(9., 10.) * u, 7. * u, hex(0xf7b57c));
    swell(&cam, w, t);
    let eye = cam.eye_x();
    let mut paint = Paint::new(cam, INK);
    let place = |x: f32, y: f32, z: f32, yaw: f32, k: f32| Place::new(vec3(x, y, z), yaw, k);
    let ahead = |screen: f32, z: f32| eye + (screen - cam.o.x) * (310. - z) / cam.s;
    let cloud = pieces::model(Kind::Cloud);
    for (i, (x, y, k)) in [(-420., 640., 4.6), (180., 730., 3.4), (720., 560., 4.)].into_iter().enumerate() {
        let drift = (t * 0.07 + i as f32 * 2.).sin() * 70.;
        for x in copies(x + drift, eye) {
            paint.solid(&cloud, place(x, y, -2300., 0., k), WHITE);
        }
    }
    let foam = pieces::model(Kind::Corner);
    for (kind, x, z, k, yaw) in LAND {
        let land = pieces::model(kind);
        for x in copies(x, eye) {
            let half = 100. * k * cam.s / (310. - z);
            let at = cam.spot(vec3(x, SEA, z)).x;
            if at + half < 0. || at - half > w {
                continue;
            }
            let ring = Place {
                scale: vec3(64. * k, 3., 58. * k),
                ..place(x + 8. * k, SEA - 2., z, 0., 1.)
            };
            paint.solid(&foam, ring, hex(0xeaf1da));
            paint.solid(&land, place(x, SEA, z, yaw, k), WHITE);
        }
    }
    if v.boat {
        let x = ahead(v.wide * 0.27, -430.) + (t * 0.12).sin() * 40.;
        let mut at = place(x, SEA + (t * 1.4).sin() * 3., -430., -0.45, 1.75);
        at.rot *= Mat3::from_rotation_z((t * 0.9).sin() * 0.04);
        paint.solid(&pieces::model(Kind::Sailboat), at, WHITE);
    }
    drop(paint);
    let flock = [(0.36, 70., 1.), (0.44, 80., 0.8), (0.31, 84., 0.6)];
    for (x, y, s) in flock.into_iter().filter(|_| v.birds) {
        let glide = vec2((t * 0.3 + y).sin() * 5., (t * 0.7 + y).sin() * 2.) * u;
        let p = vec2(v.wide * x, (line - y * u).max(v.top + 12. * u)) + glide;
        let f = Frame::new(p, 0., s * u);
        for d in [-1., 1.] {
            f.capsule(0., 1., 5. * d, -3., 2.6, INK);
            f.capsule(5. * d, -3., 11. * d, -1., 2., INK);
        }
    }
}

impl Board {
    pub(super) fn base(self, b: &Game, t: f32) {
        let cam = self.cam();
        let unit = cam.s;
        let mut paint = Paint::new(cam, INK);
        let square = |half: f32, y: f32| {
            [(-half, half), (half, half), (half, -half), (-half, -half)].map(|(x, z)| vec3(x, y, z))
        };
        paint.patch(&square(5.3 + 0.04 * (t * 1.3).sin(), -1.25), mix(TIDE, DEEP, 0.5));
        let quay = pieces::model(Kind::Quay);
        let post = pieces::model(Kind::Post);
        let block = |x: f32, z: f32, size: Vec3| Place {
            pos: vec3(x, -0.12 - size.y, z),
            rot: Mat3::IDENTITY,
            scale: size,
        };
        for side in [-4.25, 4.25] {
            paint.solid(&quay, block(0., side, vec3(8.6, 0.62, 1.74)), WOOD);
            paint.solid(&quay, block(side, 0., vec3(1.74, 0.62, 8.6)), WOOD);
        }
        for i in 0..5 {
            let at = i as f32 * 1.6 - 3.2;
            for (x, z) in [(at, 5.12), (-5.12, at)] {
                paint.solid(&post, block(x, z, vec3(0.15, 1.2, 0.15)), WHITE);
            }
        }
        for (x, z) in [(1., 1.), (1., -1.), (-1., 1.), (-1., -1.)] {
            let round = vec3(1.08, 0.8, 1.08);
            paint.solid(&pieces::model(Kind::Corner), block(x * 4.25, z * 4.25, round), WOOD);
        }
        paint.fresh();
        for (half, c) in [(3.42, hex(0xeaf1da)), (3.24, SHALLOW), (2.5, mix(SHALLOW, TIDE, 0.6))] {
            paint.patch(&square(half, -0.62), c);
        }
        for i in 0..14 {
            let x = art::hash(i + 101) * 5.4 - 2.7;
            let z = art::hash(i + 336) * 5.4 - 2.7;
            let long = 0.2 + 0.2 * art::hash(i + 21) + 0.04 * (t * 1.3 + i as f32).sin();
            let along = vec3(long, 0., long) * 0.7;
            let p = vec3(x, -0.62, z);
            paint.line(p - along, p + along, 0.075 * unit, hex(0xeaf1da));
        }
        for i in 0..quays::STOPS {
            let owner = b.plots()[i].owner;
            let at = Place {
                pos: self.on(i, 0., 0.) - Vec3::Y * 0.17,
                rot: Mat3::from_rotation_y(TAU * (i / 8) as f32 / 4. + PI * 0.5),
                scale: vec3(0.94, 0.17, 1.44),
            };
            if i % 8 == 0 {
                let at = Place { scale: vec3(0.95, 0.24, 0.95), ..at };
                paint.solid(&pieces::model(Kind::Corner), at, CREAM);
            } else {
                paint.solid(&pieces::model(Kind::Tile), at, owner.map_or(WOOD, |s| SEATS[s]));
            }
        }
        for (x, z, k, yaw) in [(-1.7, -1.7, 0.0125, 0.6), (1.5, 1.2, 0.0095, 3.)] {
            let at = Place::new(vec3(x, -0.62, z), yaw, k);
            let ring = Place { scale: vec3(62. * k, 0.03, 62. * k), ..at };
            paint.solid(&pieces::model(Kind::Corner), ring, hex(0xf0c987));
            paint.solid(&pieces::model(Kind::Cliff), at, WHITE);
        }
        let drift = (t * 0.19).sin() * 0.5;
        let berth = vec3(-0.5 + drift, -0.62, 1.1 + drift);
        let at = Place::new(berth, cam.yaw + 0.5, 0.021);
        paint.solid(&pieces::model(Kind::Sailboat), at, WHITE);
    }
}
