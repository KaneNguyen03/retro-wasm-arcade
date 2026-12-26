use super::scene::{CORAL, CREAM, GOLD, INK, LEAF, SEATS, WOOD};
use super::solid::{build, shift, Build, Cam, Paint, Place, Solid, TINT};
use crate::art::{hex, mix, Frame};
use crate::common::alpha;
use macroquad::prelude::*;
use std::cell::RefCell;
use std::f32::consts::{PI, TAU};
use std::rc::Rc;

const BLUE: Color = hex(0x3f7fa6);
const BARK: Color = hex(0x87502f);
const LIT: Color = hex(0xf7c65a);
const WALL: Color = hex(0xfbecd0);
const ROCK: Color = hex(0xa08c80);
const PALE: Color = hex(0xfffaf0);
pub(super) const HEIGHTS: [f32; 6] = [0., 26., 38., 52., 66., 78.];

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Kind {
    Ball,
    Coin,
    Die,
    Marker,
    Stand,
    Body,
    Head(u8),
    House(u8),
    Parasol,
    Shell,
    Chance,
    Bill,
    Gate,
    Isle,
    Wheel,
    Cabin,
    Rack,
    Tower,
    Jet,
    Boat,
    Sailboat,
    Lantern,
    Buoy,
    Stamp,
    Cliff,
    Spire,
    Cloud,
    Sign,
    Tile,
    Corner,
    Quay,
    Post,
    Arrow,
}

pub(super) fn model(kind: Kind) -> Rc<Solid> {
    thread_local! {
        static MADE: RefCell<Vec<(Kind, Rc<Solid>)>> = const { RefCell::new(Vec::new()) };
    }
    MADE.with(|made| {
        let mut made = made.borrow_mut();
        if let Some((_, s)) = made.iter().find(|(k, _)| *k == kind) {
            return s.clone();
        }
        let s = Rc::new(build(&|b| shape(b, kind)));
        made.push((kind, s.clone()));
        s
    })
}

fn turn(yaw: f32) -> Mat4 {
    Mat4::from_rotation_y(yaw)
}

fn eye(b: &mut Build, x: f32, y: f32, z: f32, r: f32) {
    b.plain(&|b| {
        b.ball(vec3(x, y, z), vec3(r, r * 1.25, r * 0.6), INK);
        b.ball(vec3(x - r * 0.3, y + r * 0.5, z + r * 0.45), Vec3::splat(r * 0.36), WHITE);
    });
}

fn chain(b: &mut Build, pts: &[Vec3], r: (f32, f32), c: Color) {
    let n = pts.len() as f32 - 1.;
    for (i, w) in pts.windows(2).enumerate() {
        let thick = |k: f32| r.0 + (r.1 - r.0) * k / n;
        b.tube(w[0], w[1], (thick(i as f32), thick(i as f32 + 1.)), c);
    }
}

fn head(b: &mut Build, seat: u8) {
    let c = SEATS[usize::from(seat)];
    let light = mix(c, CREAM, 0.75);
    match seat {
        0 => {
            b.ball(vec3(0., 0., 0.), vec3(17., 13., 14.), c);
            b.plain(&|b| b.ball(vec3(0., -3.4, 3.), vec3(13.2, 8.4, 12.), light));
            for d in [-1., 1.] {
                b.ball(vec3(9. * d, 11., 3.), Vec3::splat(6.6), c);
                b.plain(&|b| {
                    b.ball(vec3(9.2 * d, 11.6, 6.), Vec3::splat(4.6), WHITE);
                    b.ball(vec3(12.4 * d, -0.4, 9.6), vec3(2.6, 2., 1.4), CORAL);
                });
                eye(b, 9. * d, 11.6, 10., 2.7);
            }
            let smile: Vec<Vec3> = (0..=6)
                .map(|i| (i as f32 / 6. - 0.5) * 2.)
                .map(|x| vec3(x * 7.6, -4.6 + x * x * 3.4, 14.8 - x * x * 2.6))
                .collect();
            b.plain(&|b| chain(b, &smile, (0.9, 0.9), INK));
        }
        1 => {
            b.ball(vec3(0., 0., 0.), vec3(16., 14., 14.), c);
            for d in [-1., 1.] {
                let ear = [(-6.5, 0.), (6.5, 0.), (2.6 * d, 14.5)];
                let inner = [(-3.4, 1.4), (3.4, 1.4), (1.8 * d, 9.6)];
                b.at(shift(9.6 * d, 7.4, 0.) * Mat4::from_rotation_z(-0.28 * d), &|b| {
                    b.sheet(&ear, (-3., 3.), c, c);
                    b.plain(&|b| b.sheet(&inner, (3., 3.6), light, light));
                });
                b.plain(&|b| {
                    b.ball(vec3(4. * d, -5., 11.), vec3(5.4, 4.4, 4.6), light);
                    for y in [-3.4, -6.6] {
                        let from = vec3(9. * d, y, 11.6);
                        b.tube(from, from + vec3(8.6 * d, (y + 5.) * 0.8, -3.), (0.6, 0.4), INK);
                    }
                });
                eye(b, 6.4 * d, 1.8, 12.4, 2.8);
            }
            b.plain(&|b| {
                b.ball(vec3(0., -2.8, 15.4), vec3(2.3, 1.7, 1.4), INK);
                b.ball(vec3(0., 9.4, 10.8), vec3(2.4, 3.2, 1.4), GOLD);
            });
        }
        2 => {
            b.ball(vec3(0., 0., 0.), vec3(14.4, 14., 14.), c);
            for (i, (y, z, long)) in [(12.5, -1., 11.), (9., -8., 12.), (3.6, -12., 11.)].into_iter().enumerate() {
                let away = vec3(0., y, z).normalize();
                b.tube(vec3(0., y, z) * 0.82, away * (13. + long), (4.6 - i as f32 * 0.4, 0.8), c);
            }
            b.tube(vec3(0., -1., 11.), vec3(0., -2.6, 34.), (5.4, 0.7), GOLD);
            for d in [-1., 1.] {
                b.plain(&|b| {
                    b.ball(vec3(7.6 * d, -5.6, 7.6), vec3(6., 5., 5.4), CREAM);
                    b.ball(vec3(7.4 * d, 3.6, 9.8), Vec3::splat(4.2), WHITE);
                });
                eye(b, 8.2 * d, 3.6, 13.2, 2.5);
            }
        }
        _ => {
            b.ball(vec3(0., 1., 0.), vec3(13.4, 13., 13.), c);
            b.ball(vec3(0., -6.6, 7.), vec3(11.4, 7.6, 8.), light);
            for d in [-1., 1.] {
                let horn = [
                    vec3(8. * d, 9., 0.),
                    vec3(17. * d, 10., 0.),
                    vec3(23. * d, 14., 1.),
                    vec3(24.5 * d, 22., 2.),
                ];
                chain(b, &horn, (4.2, 1.), CREAM);
                b.ball(vec3(16.4 * d, 2.6, 0.), vec3(6., 3., 3.6), mix(c, INK, 0.25));
                b.plain(&|b| b.ball(vec3(4.2 * d, -5., 14.2), vec3(1.6, 2., 1.2), INK));
                eye(b, 6.4 * d, 4., 11.6, 2.6);
            }
            b.plain(&|b| b.ball(vec3(0., 11.6, 6.6), vec3(5., 4., 5.), mix(c, INK, 0.5)));
        }
    }
}

fn window(b: &mut Build, x: f32, y: f32, z: f32, w: f32, h: f32, c: Color) {
    b.plain(&|b| {
        b.cube(vec3(x, y - 1., z), vec3(w + 2., h + 2., 0.6), INK);
        b.cube(vec3(x, y, z + 0.3), vec3(w, h, 0.8), c);
    });
}

fn gable(b: &mut Build, w: f32, y: f32, rise: f32, deep: f32) {
    let roof = [(-w * 0.5, y), (w * 0.5, y), (w * 0.5, y + 3.), (0., y + rise + 3.), (-w * 0.5, y + 3.)];
    b.sheet(&roof, (-deep * 0.5, deep * 0.5), TINT, TINT);
}

fn eaves(b: &mut Build, w: f32, y: f32, rise: f32, shrink: f32) {
    let h = w * 0.5;
    let base = [(-h, h), (h, h), (h, -h), (-h, -h)];
    b.prism(&base, (y, y + 2.6), 1., TINT, TINT);
    b.prism(&base, (y + 2.6, y + 2.6 + rise), shrink, TINT, TINT);
}

fn faces(b: &mut Build, sides: &[f32], make: &dyn Fn(&mut Build)) {
    for a in sides {
        b.at(turn(*a), make);
    }
}

fn house(b: &mut Build, level: u8) {
    let door = |b: &mut Build, z: f32| window(b, 0., 1., z, 6.5, 10., BARK);
    match level {
        1 => {
            b.pen = 0.6;
            b.slab(vec3(0., 0., 0.), vec3(38., 2.4, 34.), LEAF, LEAF);
            for (x, z) in [(-16., 14.), (16., 14.), (-16., -14.), (16., -14.), (0., 14.), (0., -14.)] {
                b.cube(vec3(x, 2.4, z), vec3(3.4, 9., 3.4), WOOD);
            }
            for z in [14., -14.] {
                b.cube(vec3(0., 6.6, z), vec3(32., 2.4, 1.8), CREAM);
            }
            b.tube(vec3(0., 2.4, 0.), vec3(0., 33., 0.), (1.5, 1.3), CREAM);
            let flag = [(1., 18.), (9., 20.), (19., 17.5), (16., 24.), (19., 30.), (9., 32.), (1., 31.)];
            b.sheet(&flag, (-1.2, 1.2), TINT, TINT);
        }
        2 => {
            b.cube(vec3(9., 24., -6.), vec3(5., 15., 5.), CORAL);
            b.cube(vec3(0., 0., 0.), vec3(32., 19., 26.), WALL);
            gable(b, 40., 18., 15., 32.);
            door(b, 13.);
            for x in [-10.5, 10.5] {
                window(b, x, 6., 13., 5., 6., LIT);
            }
            faces(b, &[-PI * 0.5, PI * 0.5], &|b| window(b, 0., 6., 16., 9., 6., LIT));
        }
        3 => {
            b.at(shift(-6., 0., -4.), &|b| {
                b.cube(vec3(0., 0., 0.), vec3(24., 34., 24.), WALL);
                eaves(b, 31., 33., 14., 0.12);
                for x in [-5.5, 5.5] {
                    window(b, x, 21., 12., 5., 7., LIT);
                }
                faces(b, &[-PI * 0.5], &|b| {
                    for y in [6., 21.] {
                        window(b, 0., y, 12., 10., 7., LIT);
                    }
                });
            });
            b.at(shift(8., 0., 7.), &|b| {
                b.cube(vec3(0., 0., 0.), vec3(20., 14., 18.), WALL);
                gable(b, 26., 13., 10., 23.);
                door(b, 9.);
                faces(b, &[PI * 0.5], &|b| window(b, 0., 4., 10., 7., 6., LIT));
            });
        }
        4 => {
            b.pen = 0.8;
            let mut y = 0.;
            for (w, h) in [(31., 14.), (23., 11.), (16., 9.)] {
                b.cube(vec3(0., y, 0.), vec3(w, h, w), WALL);
                for a in [0., -PI * 0.5, PI * 0.5] {
                    b.at(turn(a), &|b| {
                        for x in [-w * 0.24, w * 0.24] {
                            window(b, x, y + 3., w * 0.5, w * 0.16, h * 0.5, LIT);
                        }
                    });
                }
                eaves(b, w + 11., y + h - 1., 6.4, 0.55);
                y += h + 6.4;
            }
            b.tube(vec3(0., y, 0.), vec3(0., y + 13., 0.), (2.4, 0.6), GOLD);
        }
        _ => {
            b.cube(vec3(0., 0., 0.), vec3(34., 60., 28.), WALL);
            let grid = |b: &mut Build, z: f32, half: f32| {
                for row in 0..4 {
                    for col in [-1., 0., 1.] {
                        let c = if (row + col as i32) % 3 == 0 { BLUE } else { LIT };
                        window(b, col * half * 0.6, 15. + row as f32 * 10.4, z, half * 0.34, 5.6, c);
                    }
                }
            };
            grid(b, 14., 17.);
            faces(b, &[-PI * 0.5, PI * 0.5], &|b| grid(b, 17., 14.));
            window(b, 0., 0., 14., 11., 9.6, BLUE);
            b.cube(vec3(0., 10., 17.), vec3(18., 3., 8.), TINT);
            b.slab(vec3(0., 58., 0.), vec3(39., 7., 33.), TINT, TINT);
            b.cube(vec3(0., 65., 0.), vec3(20., 5., 14.), GOLD);
            star(b, vec3(0., 80., 0.), 12., GOLD);
        }
    }
}

fn star(b: &mut Build, at: Vec3, r: f32, c: Color) {
    let pts: Vec<(f32, f32)> = (0..10)
        .map(|i| {
            let (s, c) = (PI * 0.5 + i as f32 * TAU / 10.).sin_cos();
            let far = if i % 2 == 0 { r } else { r * 0.48 };
            (c * far, s * far)
        })
        .collect();
    b.at(shift(at.x, at.y, at.z), &|b| {
        for i in 0..5 {
            let j = i * 2;
            let kite = [(0., 0.), pts[(j + 9) % 10], pts[j], pts[(j + 1) % 10]];
            b.plain(&|b| b.sheet(&kite, (-2.5, 2.5), c, c));
        }
    });
}

fn palm(b: &mut Build, x: f32, z: f32, high: f32, lean: f32) {
    let trunk = [
        vec3(x, 4., z),
        vec3(x + lean * 0.3, high * 0.5, z),
        vec3(x + lean, high, z),
    ];
    chain(b, &trunk, (3.4, 2.2), WOOD);
    for i in 0..6 {
        let m = shift(x + lean, high, z) * turn(i as f32 * TAU / 6. + 0.4);
        b.at(m, &|b| {
            let c = if i % 2 == 0 { LEAF } else { mix(LEAF, GOLD, 0.3) };
            let top = [vec3(0., 0., 0.), vec3(0., 5., 9.), vec3(0., -3., 21.)];
            for w in top.windows(2) {
                let (a, z) = (w[0], w[1]);
                b.at(Mat4::from_translation(a) * Mat4::from_quat(Quat::from_rotation_arc(Vec3::Y, (z - a).normalize())), &|b| {
                    b.at(Mat4::from_scale(vec3(1., 1., 0.45)), &|b| {
                        let far = if a.z > 1. { 0.6 } else { 5. };
                        b.lathe(&[(if a.z > 1. { 5. } else { 1.6 }, 0.), (far, (z - a).length())], 6, &|_| c);
                    });
                });
            }
        });
    }
    for d in [-1., 1.] {
        b.ball(vec3(x + lean + 2.6 * d, high - 3., z + 2.4), Vec3::splat(2.6), BARK);
    }
}

fn cliff(b: &mut Build, sides: usize, tiers: &[(f32, f32)], c: Color) {
    for (i, w) in tiers.windows(2).enumerate() {
        let ring = |n: usize, r: f32| {
            let a = n as f32 / sides as f32 * TAU;
            let wide = r * (0.86 + 0.28 * crate::art::hash((n * 7 + i * 13) as u32));
            (a.sin() * wide, a.cos() * wide)
        };
        let base: Vec<(f32, f32)> = (0..sides).map(|n| ring(n, w[0].0)).collect();
        b.prism(&base, (w[0].1, w[1].1), w[1].0 / w[0].0, c, c);
    }
}

fn shape(b: &mut Build, kind: Kind) {
    match kind {
        Kind::Ball => b.ball(Vec3::ZERO, Vec3::ONE, TINT),
        Kind::Coin => {
            let m = Mat4::from_rotation_x(PI * 0.5) * shift(0., -2.4, 0.);
            b.at(m, &|b| b.lathe(&[(11., 0.), (11., 4.8)], 18, &|_| GOLD));
            for back in [0., PI] {
                b.at(turn(back), &|b| {
                    b.plain(&|b| {
                        let ring: Vec<(f32, f32)> = (0..12)
                            .map(|i| (i as f32 * TAU / 12.).sin_cos())
                            .map(|(s, c)| (c * 7.8, s * 7.8))
                            .collect();
                        b.sheet(&ring, (2.4, 2.7), hex(0xd98a26), hex(0xd98a26));
                    });
                    star(b, vec3(0., 0., 1.2), 7.2, hex(0xfde9b0));
                });
            }
        }
        Kind::Die => die_shape(b),
        Kind::Marker => {
            let base = [(-12., 17.), (12., 17.), (0., 0.)];
            b.sheet(&base, (-4., 4.), TINT, TINT);
        }
        Kind::Stand => {
            b.lathe(&[(23., 0.), (23., 5.)], 20, &|_| CREAM);
            b.plain(&|b| b.lathe(&[(18., 5.), (18., 5.4)], 20, &|_| TINT));
        }
        Kind::Body => {
            let profile = [(15., 5.), (16.4, 9.), (13., 14.), (9.6, 22.), (8.6, 30.), (9.6, 36.)];
            b.lathe(&profile, 18, &|_| TINT);
            b.at(shift(0., 33., 0.), &|b| b.hoop(8.6, 3.2, 16, &|_| LIT));
            b.cube(vec3(5.4, 21.5, 8.6), vec3(4.6, 10., 2.4), LIT);
        }
        Kind::Head(seat) => head(b, seat),
        Kind::House(level) => house(b, level),
        Kind::Parasol => {
            b.at(shift(-13., 0., 9.) * turn(0.3), &|b| {
                b.cube(vec3(0., 0., 0.), vec3(11., 2., 22.), PALE);
                b.plain(&|b| b.cube(vec3(0., 2., 0.), vec3(4., 0.4, 22.), TINT));
            });
            b.tube(vec3(3., 0., 0.), vec3(3., 34., 0.), (1.7, 1.5), PALE);
            b.at(shift(3., 23., 0.), &|b| {
                let paint = |i: usize| if i / 2 % 2 == 0 { TINT } else { PALE };
                b.lathe(&[(22., 0.), (20., 5.), (12., 11.), (0., 14.)], 16, &paint);
                b.ball(vec3(0., 14.4, 0.), Vec3::splat(2.2), GOLD);
            });
        }
        Kind::Shell => {
            let pink = hex(0xe88074);
            b.at(Mat4::from_rotation_x(-0.5), &|b| {
                for i in -2..=2 {
                    let a = i as f32 * 0.5;
                    let c = if i % 2 == 0 { pink } else { hex(0xfbd6c0) };
                    b.at(Mat4::from_rotation_z(-a), &|b| b.ball(vec3(0., 9., 0.), vec3(4.6, 10., 4.), c));
                }
                b.ball(vec3(0., 1., 1.), vec3(6., 3., 4.), pink);
            });
        }
        Kind::Chance => {
            let round = |r: f32| {
                let k = 21. - r;
                [(-k, 21.), (k, 21.), (21., k), (21., -k), (k, -21.), (-k, -21.), (-21., -k), (-21., k)]
            };
            b.prism(&round(5.), (0., 42.), 1., GOLD, GOLD);
            faces(b, &[0., PI * 0.5, PI, -PI * 0.5], &|b| {
                let hook: Vec<Vec3> = (0..=7)
                    .map(|i| PI * 1.02 - i as f32 / 7. * PI * 1.36)
                    .map(|a| vec3(a.cos() * 7.4, 27. + a.sin() * 7.4, 21.))
                    .chain([vec3(0., 16.4, 21.)])
                    .collect();
                b.plain(&|b| {
                    for w in hook.windows(2) {
                        let more = (w[1] - w[0]).normalize() * 1.3;
                        b.tube(w[0] - more, w[1] + more, (2.9, 2.9), INK);
                    }
                    b.ball(vec3(0., 9.4, 21.), vec3(3.4, 3.4, 2.), INK);
                });
            });
        }
        Kind::Bill => {
            b.at(shift(2., 0., -5.) * Mat4::from_rotation_z(-0.12), &|b| {
                b.cube(vec3(3., 1., 0.), vec3(36., 46., 5.), hex(0xd9cdbd));
            });
            b.at(Mat4::from_rotation_z(0.08), &|b| {
                b.cube(vec3(0., 0., 0.), vec3(36., 48., 6.), PALE);
                b.plain(&|b| {
                    for (y, w) in [(38., 24.), (30., 18.), (22., 24.)] {
                        b.cube(vec3((w - 24.) * 0.5 - 1., y, 3.2), vec3(w, 3., 0.8), INK);
                    }
                });
            });
            b.at(shift(13., 11., 7.) * Mat4::from_rotation_x(PI * 0.5), &|b| {
                b.lathe(&[(11., -2.), (11., 3.)], 18, &|_| CORAL);
            });
            b.plain(&|b| {
                b.tube(vec3(8.6, 6., 10.4), vec3(17.4, 16., 10.4), (1.3, 1.3), PALE);
                for (x, y) in [(8.8, 14.6), (17.2, 7.4)] {
                    b.ball(vec3(x, y, 10.4), vec3(2.6, 2.6, 1.2), PALE);
                }
            });
        }
        Kind::Gate => {
            for x in [-24., 24.] {
                b.cube(vec3(x, 0., 0.), vec3(10., 5., 11.), ROCK);
                b.tube(vec3(x, 5., 0.), vec3(x * 0.94, 46., 0.), (3.8, 3.2), CORAL);
            }
            b.cube(vec3(0., 35., 0.), vec3(52., 4.6, 5.), GOLD);
            let beam = [(-34., 50.), (-30., 45.), (30., 45.), (34., 50.), (36., 56.), (0., 52.), (-36., 56.)];
            for part in [[0, 1, 5, 6], [1, 2, 5, 5], [2, 3, 4, 5]] {
                let n = if part[2] == part[3] { 3 } else { 4 };
                let pts: Vec<(f32, f32)> = part[..n].iter().map(|i| beam[*i]).collect();
                b.sheet(&pts, (-5., 5.), CORAL, CORAL);
            }
        }
        Kind::Isle => {
            b.pen = 0.6;
            b.lathe(&[(34., 0.), (31., 3.), (20., 7.), (0., 9.)], 18, &|_| hex(0xf0c987));
            palm(b, -9., -3., 40., -5.);
            palm(b, 8., 0., 52., 7.);
            b.ball(vec3(18., 8., 11.), Vec3::splat(5.4), CORAL);
        }
        Kind::Rack => {
            b.pen = 0.6;
            b.lathe(&[(30., 0.), (30., 5.)], 18, &|_| CORAL);
            for z in [-7., 7.] {
                for x in [-15., 15.] {
                    b.tube(vec3(x, 5., z), vec3(0., 40., z), (2.4, 2.), PALE);
                }
            }
        }
        Kind::Wheel => {
            b.pen = 0.5;
            b.at(Mat4::from_rotation_x(PI * 0.5), &|b| b.hoop(24., 2.6, 20, &|_| GOLD));
            for i in 0..8 {
                let (s, c) = (i as f32 * TAU / 8.).sin_cos();
                b.tube(Vec3::ZERO, vec3(c * 24., s * 24., 0.), (1., 1.), PALE);
            }
            b.at(shift(0., 0., -8.) * Mat4::from_rotation_x(PI * 0.5), &|b| {
                b.lathe(&[(5.4, 0.), (5.4, 17.)], 12, &|_| CORAL);
            });
        }
        Kind::Cabin => {
            b.pen = 0.6;
            b.cube(vec3(0., -9., 0.), vec3(11., 6., 9.), TINT);
            b.cube(vec3(0., -1., 0.), vec3(12., 2.6, 10.), TINT);
            b.plain(&|b| b.cube(vec3(0., -3., 0.), vec3(8., 2., 7.), INK));
        }
        Kind::Tower => {
            b.lathe(&[(8., 0.), (6., 32.)], 12, &|_| PALE);
            b.lathe(&[(8., 31.), (12., 40.)], 12, &|i| if i % 3 == 0 { PALE } else { BLUE });
            b.lathe(&[(13., 40.), (12., 44.), (0., 48.)], 12, &|_| CORAL);
            b.tube(vec3(0., 47., 0.), vec3(0., 57., 0.), (1., 0.8), INK);
            b.ball(vec3(0., 58., 0.), Vec3::splat(2.8), CORAL);
        }
        Kind::Jet => {
            let body = [(0., -27.), (3.4, -24.), (6.8, -14.), (7.2, 8.), (5.6, 18.), (0., 24.)];
            b.at(Mat4::from_rotation_z(-PI * 0.5), &|b| b.lathe(&body, 12, &|_| PALE));
            let wing = [(8., 6.), (-2., 6.), (-14., 30.), (-7., 30.)];
            let tail = [(-25., 2.), (-17., 2.), (-21., 13.), (-26., 13.)];
            for side in [-1., 1.] {
                b.prism(&wing.map(|q| (q.0, q.1 * side)), (-2.6, 0.), 1., TINT, TINT);
                b.prism(&tail.map(|q| (q.0, q.1 * side)), (4., 6.), 1., TINT, TINT);
            }
            b.sheet(&[(-27., 3.), (-14., 4.), (-23., 21.), (-30., 21.)], (-1.4, 1.4), TINT, TINT);
            b.plain(&|b| {
                for side in [-1., 1.] {
                    for i in 0..4 {
                        b.ball(vec3(i as f32 * 5.4 - 9., 2., 6.8 * side), vec3(1.7, 1.9, 0.9), BLUE);
                    }
                    b.ball(vec3(16.4, 2.6, 3.8 * side), vec3(3.2, 2.4, 2.4), INK);
                }
            });
        }
        Kind::Boat => {
            hull(b, 24., 10., 9., CORAL);
            b.cube(vec3(-2., 9., 0.), vec3(22., 11., 11.), PALE);
            b.cube(vec3(-2., 20., 0.), vec3(26., 2.6, 14.), BLUE);
            for x in [-8., 0., 8.] {
                window(b, x - 2., 12.6, 5.5, 4., 4., BLUE);
            }
            b.tube(vec3(-6., 22., 0.), vec3(-6., 32., 0.), (3.4, 3.4), GOLD);
        }
        Kind::Sailboat => {
            hull(b, 33., 12., 12., hex(0x7a3b34));
            b.tube(vec3(0., 8., 0.), vec3(0., 82., 0.), (1.8, 1.2), BARK);
            let aft = [(-3., 17.), (-3., 76.), (-20., 48.), (-34., 17.)];
            let fore = [(4., 17.), (32., 17.), (20., 42.), (4., 68.)];
            b.sheet(&aft, (-1.6, 1.6), PALE, PALE);
            b.sheet(&fore, (-1.6, 1.6), hex(0xe58a3c), hex(0xe58a3c));
            b.sheet(&[(-1., 74.), (-1., 84.), (-18., 79.)], (-1., 1.), CORAL, CORAL);
        }
        Kind::Lantern => {
            b.lathe(&[(3.6, -10.), (3.6, -7.5)], 10, &|_| GOLD);
            b.ball(Vec3::ZERO, vec3(9., 8.4, 9.), TINT);
            b.lathe(&[(3.6, 7.5), (3.6, 10.)], 10, &|_| GOLD);
            b.tube(vec3(0., 10., 0.), vec3(0., 16., 0.), (0.7, 0.7), INK);
            b.tube(vec3(0., -16., 0.), vec3(0., -10., 0.), (1.6, 1.), GOLD);
        }
        Kind::Buoy => b.hoop(17., 5., 16, &|i| if i / 2 % 2 == 0 { PALE } else { CORAL }),
        Kind::Stamp => {
            b.cube(vec3(0., 0., 0.), vec3(22., 6., 16.), CORAL);
            b.tube(vec3(0., 6., 0.), vec3(0., 16., 0.), (3., 3.), BARK);
            b.ball(vec3(0., 19., 0.), Vec3::splat(6.), WOOD);
        }
        Kind::Cliff => {
            cliff(b, 7, &[(50., 0.), (40., 38.), (30., 84.)], ROCK);
            b.at(shift(44., 0., 10.), &|b| cliff(b, 6, &[(28., 0.), (18., 42.)], ROCK));
            for (x, y, z, r) in [(-15., 88., 4., 22.), (14., 94., 0., 27.), (36., 82., 6., 17.), (44., 45., 14., 18.)] {
                b.ball(vec3(x, y, z), vec3(r, r * 0.78, r), LEAF);
            }
        }
        Kind::Spire => {
            cliff(b, 6, &[(30., 0.), (24., 58.), (11., 112.)], hex(0xbba898));
            b.ball(vec3(-1., 112., 0.), vec3(15., 11., 14.), LEAF);
            b.ball(vec3(16., 60., 10.), vec3(11., 8., 9.), LEAF);
        }
        Kind::Cloud => {
            for (x, y, r) in [(-34., 6., 17.), (-12., 15., 23.), (16., 13., 21.), (38., 5., 15.), (2., 2., 18.)] {
                b.ball(vec3(x, y, 0.), vec3(r * 1.2, r, r), WHITE);
            }
        }
        Kind::Sign => {
            b.tube(vec3(0., 0., -1.6), vec3(0., 22.5, -1.6), (2.4, 2.2), WOOD);
            b.cube(vec3(0., 22., 2.4), vec3(48., 23., 4.), PALE);
        }
        Kind::Tile => b.slab(vec3(0., 0., 0.), Vec3::ONE, TINT, CREAM),
        Kind::Corner => b.lathe(&[(1., 0.), (1., 1.)], 26, &|_| TINT),
        Kind::Quay => b.slab(vec3(0., 0., 0.), Vec3::ONE, TINT, TINT),
        Kind::Post => b.lathe(&[(1., 0.), (1., 1.)], 8, &|_| BARK),
        Kind::Arrow => {
            let arrow = [(-24., -6.), (4., -6.), (4., 6.), (-24., 6.)];
            b.prism(&arrow.map(|p| (p.0, -p.1)), (0., 7.), 1., CORAL, CORAL);
            b.prism(&[(4., 15.), (27., 0.), (4., -15.)], (0., 7.), 1., CORAL, CORAL);
        }
    }
}

fn hull(b: &mut Build, long: f32, wide: f32, high: f32, c: Color) {
    let base = [(-long * 0.72, wide * 0.7), (long * 0.5, wide * 0.7), (long * 0.82, 0.), (long * 0.5, -wide * 0.7), (-long * 0.72, -wide * 0.7)];
    b.prism(&base, (-2., high), 1.32, c, WOOD);
    b.prism(&base.map(|p| (p.0 * 1.34, p.1 * 1.34)), (high, high + 2.6), 1., PALE, WOOD);
}

fn die_shape(b: &mut Build) {
    const PIPS: [&[(f32, f32)]; 6] = [
        &[(0., 0.)],
        &[(-1., -1.), (1., 1.)],
        &[(-1., -1.), (0., 0.), (1., 1.)],
        &[(-1., -1.), (1., 1.), (-1., 1.), (1., -1.)],
        &[(-1., -1.), (1., 1.), (-1., 1.), (1., -1.), (0., 0.)],
        &[(-1., -1.), (1., 1.), (-1., 1.), (1., -1.), (-1., 0.), (1., 0.)],
    ];
    b.at(shift(0., -17., 0.), &|b| b.cube(Vec3::ZERO, Vec3::splat(34.), PALE));
    for (n, pips) in PIPS.iter().enumerate() {
        let up = Mat4::from_mat3(showing(n as u8 + 1).transpose());
        b.at(up, &|b| {
            b.plain(&|b| {
                for (x, z) in pips.iter() {
                    let (r, c) = match n {
                        0 => (6.4, CORAL),
                        3 => (3.9, CORAL),
                        _ => (3.9, INK),
                    };
                    b.at(shift(x * 8.8, 17., z * 8.8), &|b| b.lathe(&[(r, 0.), (r, 0.5)], 12, &|_| c));
                }
            });
        });
    }
}

fn showing(n: u8) -> Mat3 {
    let q = PI * 0.5;
    match n {
        1 => Mat3::IDENTITY,
        2 => Mat3::from_rotation_x(-q),
        3 => Mat3::from_rotation_z(q),
        4 => Mat3::from_rotation_z(-q),
        5 => Mat3::from_rotation_x(q),
        _ => Mat3::from_rotation_x(PI),
    }
}

fn hung(p: Vec2, scale: f32, rot: Mat3) -> Place {
    Place {
        pos: vec3(p.x, -p.y, 0.),
        rot,
        scale: Vec3::splat(scale),
    }
}

fn leaning(pitch: f32, yaw: f32) -> Mat3 {
    Mat3::from_rotation_x(pitch) * Mat3::from_rotation_y(yaw)
}

pub(super) fn field(pen: f32) -> Paint {
    Paint::new(Cam::field(pen), INK)
}

pub(super) fn aloft(pen: f32) -> Paint {
    Paint::new(Cam::aloft(pen), INK)
}

pub(super) fn gaze(seat: usize) -> f32 {
    if seat == 2 {
        0.75
    } else {
        0.
    }
}

pub(super) fn portrait(paint: &mut Paint, p: Vec2, scale: f32, seat: usize, side: f32) {
    let yaw = side * (0.24 + gaze(seat) * 0.8);
    paint.solid(&model(Kind::Head(seat as u8)), hung(p, scale, leaning(0.12, yaw)), INK);
}

pub(super) fn coin(paint: &mut Paint, p: Vec2, scale: f32, spin: f32) {
    paint.solid(&model(Kind::Coin), hung(p, scale, leaning(0.12, spin)), GOLD);
}

pub(super) fn die(paint: &mut Paint, p: Vec2, scale: f32, n: u8, tumble: Vec3) {
    let roll = Mat3::from_rotation_z(tumble.z) * Mat3::from_rotation_x(tumble.x);
    let rot = Mat3::from_rotation_x(0.86) * Mat3::from_rotation_y(tumble.y) * roll * showing(n);
    paint.solid(&model(Kind::Die), hung(p, scale, rot), PALE);
}

pub(super) fn hang(paint: &mut Paint, p: Vec2, scale: f32, kind: Kind, c: Color, yaw: f32) {
    paint.solid(&model(kind), hung(p, scale, leaning(0.3, yaw)), c);
}

pub(super) struct Actor {
    pub seat: usize,
    pub lift: f32,
    pub lean: f32,
    pub squash: f32,
}

/// Draws a player's piece on `at`, whose yaw turns it to the viewer.
pub(super) fn person(paint: &mut Paint, at: Place, a: &Actor) {
    let c = SEATS[a.seat];
    let up = vec3(0., a.lift, 0.);
    let round = vec3(1. + a.squash * 0.16, 1. - a.squash * 0.2, 1. + a.squash * 0.16);
    let body = at.sub(up, Mat3::from_rotation_z(-a.lean), round);
    let ground = at.pos.y;
    paint.shadow(&model(Kind::Body), body, ground);
    paint.solid(&model(Kind::Stand), at.sub(up, Mat3::IDENTITY, Vec3::ONE), mix(c, CREAM, 0.4));
    paint.solid(&model(Kind::Body), body, c);
    let head = body.sub(vec3(0., 47., 1.), Mat3::from_rotation_y(gaze(a.seat) + 0.12), Vec3::ONE);
    paint.solid(&model(Kind::Head(a.seat as u8)), head, c);
}

pub(super) fn put(paint: &mut Paint, kind: Kind, at: Place, c: Color) {
    let s = model(kind);
    paint.shadow(&s, at, at.pos.y);
    paint.solid(&s, at, c);
}

pub(super) fn fair(paint: &mut Paint, at: Place, t: f32) {
    put(paint, Kind::Rack, at, CORAL);
    let hub = at.sub(vec3(0., 42., 0.), Mat3::IDENTITY, Vec3::ONE);
    let spin = t * 0.22;
    paint.solid(&model(Kind::Wheel), hub.sub(Vec3::ZERO, Mat3::from_rotation_z(spin), Vec3::ONE), GOLD);
    let cabin = model(Kind::Cabin);
    for i in 0..8 {
        let (s, c) = (i as f32 * TAU / 8. + spin).sin_cos();
        let tint = [CORAL, BLUE, LEAF, GOLD][i % 4];
        paint.solid(&cabin, hub.sub(vec3(c * 24., s * 24., 0.), Mat3::IDENTITY, Vec3::ONE), tint);
    }
}

pub(super) fn airport(paint: &mut Paint, at: Place) {
    put(paint, Kind::Tower, at.sub(vec3(19., 0., -12.), Mat3::IDENTITY, Vec3::ONE), CORAL);
    let jet = at.sub(vec3(-6., 14., 8.), leaning(0.1, 0.5) * Mat3::from_rotation_z(0.2), Vec3::ONE);
    paint.shadow(&model(Kind::Jet), jet, at.pos.y);
    paint.solid(&model(Kind::Jet), jet, CORAL);
}

pub(super) fn gate(paint: &mut Paint, at: Place, t: f32) {
    put(paint, Kind::Gate, at, CORAL);
    for (x, k) in [(-11., 0.), (11., 1.6)] {
        let sway = Mat3::from_rotation_z((t * 1.7 + k).sin() * 0.1);
        paint.solid(&model(Kind::Lantern), at.sub(vec3(x, 21., 2.), sway, Vec3::splat(0.9)), GOLD);
    }
}

pub(super) fn dust(paint: &mut Paint, at: Place, k: f32) {
    let ball = model(Kind::Ball);
    for i in 0..7 {
        let (s, c) = (i as f32 * TAU / 7. + 0.3).sin_cos();
        let far = 20. + 18. * k;
        let r = (6. + (i % 3) as f32 * 2.) * (1. - k).max(0.);
        if r > 0.6 {
            let p = vec3(c * far, r + 9. * k, s * far);
            paint.solid(&ball, at.sub(p, Mat3::IDENTITY, Vec3::splat(r)), CREAM);
        }
    }
}

pub(super) fn burst(f: Frame, k: f32, c: Color) {
    let reach = 8. + 26. * k;
    for i in 0..10 {
        let (s, co) = (i as f32 * TAU / 10.).sin_cos();
        let far = reach * if i % 2 == 0 { 1. } else { 0.72 };
        let paint = if i % 2 == 0 { c } else { CREAM };
        for (thick, c) in [(7., INK), (3.6, paint)] {
            f.capsule(co * far * 0.6, s * far * 0.6, co * far, s * far, thick * (1. - k * 0.5), alpha(c, 1. - k * k));
        }
    }
}
