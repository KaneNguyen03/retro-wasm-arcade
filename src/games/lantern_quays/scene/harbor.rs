use super::*;

const SKY: Color = hex(0x9be1f6);
const HAZE: Color = hex(0xfff5c9);
const TIDE: Color = hex(0x007e97);
const DEEP: Color = hex(0x184363);
const SLATE: Color = hex(0x215070);
const MOSS: Color = hex(0x598582);

type Path<const N: usize> = [(f32, f32); N];

const ROCK: Path<18> = [
    (-30., 0.), (-23.5, -5.2), (-18., -13.8), (-13.5, -25.7), (-10., -41.), (-7.8, -49.9),
    (-4.2, -55.8), (0.7, -58.4), (7., -58.), (11.8, -57.2), (15.2, -54.8), (17.3, -50.7),
    (18., -45.), (27.2, -45.6), (33.8, -41.5), (37.7, -32.6), (39., -19.), (65., 0.),
];
const BUSH: Path<21> = [
    (-8., -36.), (-11.9, -39.2), (-13.5, -42.8), (-12.9, -46.7), (-10., -51.), (-6.6, -56.8),
    (-2.2, -60.), (2.9, -60.8), (9., -59.), (13.2, -60.6), (17., -59.2), (20.2, -55.1),
    (23., -48.), (27., -49.8), (31., -49.2), (35., -46.3), (39., -41.), (30., -33.),
    (22., -34.), (15., -29.), (4., -37.),
];
const CRAG: Path<9> = [
    (-26., 2.), (-15., -16.), (-6., -53.), (6., -63.), (23., -57.), (30., -21.), (39., -28.),
    (48., -17.), (65., 2.),
];
const FACET: Path<6> = [(-26., 2.), (-15., -16.), (-6., -53.), (6., -63.), (10., -42.), (0., -7.)];
const RANGE: Path<14> = [
    (0., -14.), (50., -46.), (92., -29.), (130., -44.), (151., -26.), (168., -31.), (201., -20.),
    (222., -29.), (245., -17.), (290., -48.), (318., -40.), (340., -14.), (340., 0.), (0., 0.),
];
const CLOUD: Path<16> = [
    (-38., 0.), (-34.8, -3.8), (-30.8, -6.6), (-26., -8.2), (-20.4, -8.6), (-14., -8.),
    (-9.1, -11.9), (-4.1, -13.9), (1.1, -14.1), (6.5, -12.5), (12., -9.), (17.5, -9.6),
    (22.7, -9.), (27.7, -7.2), (32.5, -4.2), (37., 0.),
];
const BIRD: Path<10> = [
    (-13., -1.), (-8.1, -1.4), (-4.1, -0.1), (-1., 3.), (0.9, -1.7), (3.9, -5.), (8., -7.),
    (3.9, -2.8), (0.9, 1.9), (-1., 7.),
];

fn shadow(f: Frame, middle: (f32, f32), pts: &[(f32, f32)]) {
    f.sub(3., 3., 0., 1., 1.).blob(middle.0, middle.1, pts, alpha(DEEP, 0.22));
}

fn cliff(f: Frame) {
    shadow(f, (0., -14.), &ROCK);
    f.blob(0., -14., &ROCK, SLATE);
    f.quad((-10., -21.), (1., -31.), (4., -6.), (-21., -3.), MOSS);
    f.trace(&ROCK, LINE, INK);
    f.blob(12., -45., &BUSH, LEAF);
    f.trace(&BUSH, LINE, INK);
}

fn crag(f: Frame) {
    shadow(f, (12., -18.), &CRAG);
    f.blob(12., -18., &CRAG, mix(SLATE, SHALLOW, 0.42));
    f.blob(-4., -20., &FACET, mix(LEAF, SHALLOW, 0.45));
    f.tri((8., -52.), (13., -46.), (10., -21.), alpha(CREAM, 0.6));
}

fn cloud(f: Frame) {
    shadow(f, (0., -5.), &CLOUD);
    f.blob(0., -5., &CLOUD, hex(0xe8f7f4));
    f.sub(4., 0., 0., 0.8, 0.66).blob(0., -5., &CLOUD, WHITE);
}

pub(super) fn sailboat(f: Frame, t: f32) {
    let f = f.sub(0., (t * 1.4).sin() * 1.3, (t * 0.9).sin() * 0.03, 1., 1.);
    let tug = (t * 1.1).sin() * 1.4;
    f.ellipse(1., 9., 36., 3.4, alpha(DEEP, 0.3));
    for (pts, c) in [
        ([(-2., -58.), (-3., -5.), (-33. - tug, -5.)], CREAM),
        ([(3., -51.), (28. + tug, -6.), (3., -6.)], hex(0xf79a3e)),
        ([(-1., -60.), (-20., -56. + tug), (-1., -51.)], CORAL),
    ] {
        f.poly(&pts, c);
        f.trace(&pts, LINE, INK);
    }
    f.seg(0., -61., 0., 0., LINE, INK);
    let hull = [(-32., -2.), (34., -2.), (22., 9.), (-20., 9.)];
    f.poly(&hull, SLATE);
    f.quad((-31., -1.), (33., -1.), (30., 2.), (-28., 2.), CORAL);
    f.trace(&hull, LINE, INK);
}

pub(super) struct View {
    pub wide: f32,
    pub horizon: f32,
    pub k: f32,
    pub cam: f32,
    pub boat: bool,
    pub birds: bool,
}

pub(super) fn backdrop(size: Vec2, v: View, t: f32) {
    let (w, h) = (size.x, size.y);
    let View { wide, horizon, k, cam, .. } = v;
    art::vgrad(0., 0., w, horizon, SKY, HAZE);
    let sun = vec2(wide * 0.75, horizon - 41. * k);
    art::disc(sun, 31.5 * k, hex(0xffe08a));
    art::disc(sun, 29. * k, GOLD);
    let lap = 340. * k;
    let slide = |share: f32| -(cam / quays::STOPS as f32).rem_euclid(1.) * lap * share;
    let copies = |start: f32| {
        let first = (-start / lap).floor() as i32 - 1;
        (first..first + (w / lap).ceil() as i32 + 3).map(move |n| start + n as f32 * lap)
    };
    for (i, (x, y, s)) in [(28., 60., 1.), (207., 71., 0.72), (300., 86., 0.5)].into_iter().enumerate() {
        let drift = (t * 0.07 + i as f32 * 2.).sin() * 12. * k;
        for x in copies(slide(0.5) + x * k + drift) {
            cloud(Frame::new(vec2(x, horizon - y * k), 0., s * k));
        }
    }
    for x in copies(slide(1.)) {
        let range = Frame::new(vec2(x, horizon + 1.), 0., k);
        for part in RANGE[..12].windows(2) {
            range.quad(part[0], part[1], (part[1].0, 0.), (part[0].0, 0.), hex(0x9fb9b6));
        }
    }
    for (x, y, s) in [(118., 0., 0.5), (196., 0., -0.42), (276., 1., 0.62)] {
        for x in copies(slide(2.) + x * k) {
            crag(Frame::stretched(vec2(x, horizon + y * k), 0., s * k, s.abs() * k));
        }
    }
    for (x, y, s) in [(15., 2., 1.15), (76., -1., 0.68), (240., -1., -0.5), (304., 1., -0.94)] {
        for x in copies(slide(2.) + x * k) {
            cliff(Frame::stretched(vec2(x, horizon + y * k), 0., s * k, s.abs() * k));
        }
    }
    let flock = [(0.345, 66., 1.), (0.42, 78., 0.8), (0.31, 82., 0.55)];
    for (x, y, s) in flock.into_iter().filter(|_| v.birds) {
        let glide = vec2((t * 0.3 + y).sin() * 5., (t * 0.7 + y).sin() * 2.) * k;
        let f = Frame::new(vec2(wide * x, horizon - y * k) + glide, 0., s * k);
        f.poly(&BIRD[..4], INK);
        f.quad(BIRD[3], BIRD[6], BIRD[7], BIRD[9], INK);
    }
    art::vgrad(0., horizon, w, h - horizon, SHALLOW, mix(SHALLOW, TIDE, 0.3));
    art::rect(0., horizon - 0.8, w, 1.8, alpha(INK, 0.55));
    for (i, part) in [0.09, 0.24, 0.46, 0.73].into_iter().enumerate() {
        let i = i as f32;
        let y = horizon + (h - horizon) * part;
        let amp = (2. + i * 1.3) * k;
        let long = (62. + i * 30.) * k;
        let phase = t * (0.5 - i * 0.06) + i * 2.1 + slide(3. + i) / long * TAU;
        let c = mix(SHALLOW, TIDE, 0.3 + i * 0.23);
        art::wave(w, y - 3.4 * k, h, amp, long, phase, mix(c, DEEP, 0.24));
        art::wave(w, y, h, amp, long, phase, mix(c, CREAM, 0.3));
        art::wave(w, y + 1.8 * k, h, amp, long, phase, c);
    }
    for i in 0..26 {
        let depth = art::hash(i + 660);
        let y = horizon + (h - horizon) * (0.03 + 0.95 * depth);
        let x = (w * 1.2 * art::hash(i + 700) + slide(2. + depth * 3.)).rem_euclid(w * 1.2) - w * 0.1;
        let long = (8. + 24. * art::hash(i + 9)) * k * (1. + 0.2 * (t + i as f32).sin());
        let c = if i % 3 == 0 { alpha(DEEP, 0.2) } else { alpha(CREAM, 0.42) };
        art::WORLD.tri((x - long * 0.5, y), (x + long * 0.5, y - k), (x - long * 0.3, y + 2.2 * k), c);
    }
    if v.boat {
        let x = wide * 0.335 + (t * 0.12).sin() * 20. * k;
        sailboat(Frame::new(vec2(x, horizon + 3. * k), 0., k * 0.86), t);
    }
}

impl Board {
    pub(super) fn base(self, t: f32) {
        let f = self.frame();
        let k = self.size() / 415.;
        let depth = self.size() * 0.052;
        let low = |y: f32| Frame {
            o: f.o + vec2(0., y),
            ..f
        };
        let corners = [(0.75, 0.75), (9.25, 0.75), (9.25, 9.25), (0.75, 9.25)];
        let slab = |g: Frame, grow: f32, c: Color| {
            g.rect(-grow, -grow, 10. + grow * 2., 10. + grow * 2., c);
            for (x, y) in corners {
                g.disc(x, y, 1.10 + grow, c);
            }
        };
        let edge = 1.8 * k.max(0.55) / (f.ax.length() * 0.8);
        slab(low(depth * 2.1), 0.16, alpha(DEEP, 0.4));
        for step in [1., 0.66, 0.33] {
            slab(low(depth * step), edge, INK);
        }
        for step in [0.92, 0.6, 0.3] {
            slab(low(depth * step), 0., WOOD);
        }
        let right = Frame {
            o: f.o,
            ax: f.ay,
            ay: vec2(0., depth),
        };
        right.rect(1.5, 0., 7., 0.94, mix(WOOD, INK, 0.2));
        slab(f, edge, INK);
        f.rrect(1.44, 1.44, 7.12, 7.12, 0.62, mix(SHALLOW, WHITE, 0.55));
        for (i, inset) in [1.62, 2.04, 2.6].into_iter().enumerate() {
            let c = mix(SHALLOW, TIDE, i as f32 * 0.42);
            let side = 10. - inset * 2.;
            f.rrect(inset, inset, side, side, 0.8, mix(c, DEEP, 0.3));
            low(3.2 * k).rrect(inset + 0.05, inset + 0.05, side - 0.1, side - 0.1, 0.76, c);
        }
        for i in 0..18 {
            let p = f.p(2.5 + 5. * art::hash(i + 101), 2.5 + 5. * art::hash(i + 336));
            let long = (7. + 9. * art::hash(i + 21)) * k * (1. + 0.2 * (t * 1.3 + i as f32).sin());
            let c = alpha(CREAM, 0.45);
            art::WORLD.tri((p.x - long, p.y), (p.x + long, p.y - k), (p.x - long * 0.6, p.y + 2.4 * k), c);
        }
        for (x, y, s) in [(-0.36, 0.09, 0.62), (0.33, 0.03, -0.72)] {
            let p = self.o + vec2(self.rx * x, self.ry * y);
            let g = Frame::stretched(p, 0., s * k, s.abs() * k);
            g.ellipse(14., 1., 54., 10., mix(SHALLOW, WHITE, 0.5));
            cliff(g);
        }
        let drift = (t * 0.19).sin();
        let berth = self.o + vec2(self.rx * 0.07 * drift, self.ry * 0.27);
        sailboat(Frame::new(berth, 0., k * 1.35), t);
    }
}
