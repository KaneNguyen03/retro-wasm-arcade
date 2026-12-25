use super::scene::{CORAL, CREAM, GOLD, INK, LEAF, LINE, SEATS, WOOD};
use crate::art::{hex, mix, Frame};
use crate::common::{alpha, clampf};
use macroquad::prelude::*;
use std::f32::consts::{PI, TAU};

const BLUE: Color = hex(0x2b86c4);
const BARK: Color = hex(0x9b5f36);
const LIT: Color = hex(0xffd55c);
const WALL: Color = hex(0xfff8e6);
pub(super) const HEIGHTS: [f32; 6] = [0., 20., 22., 30., 37., 43.];

const PAWN: [(f32, f32); 14] = [
    (-16., -2.), (-11.9, -9.6), (-9.5, -16.5), (-8.9, -22.6), (-10., -28.), (0., -34.),
    (10., -28.), (8.9, -22.6), (9.5, -16.5), (11.9, -9.6), (16., -2.), (8., 1.), (0., 2.),
    (-8., 1.),
];

fn eyes(f: Frame, x: f32, y: f32, r: f32) {
    for d in [-1., 1.] {
        f.ellipse(x * d, y, r, r * 1.25, INK);
        f.disc(x * d - r * 0.3, y - r * 0.45, r * 0.42, WHITE);
    }
}

pub(super) fn face(f: Frame, seat: usize) {
    let c = SEATS[seat];
    let light = mix(c, CREAM, 0.72);
    for (grow, ink) in [(LINE * 0.95, true), (0., false)] {
        let tone = |c: Color| if ink { INK } else { c };
        match seat {
            0 => {
                for d in [-1., 1.] {
                    f.disc(8. * d, -10.5, 6.4 + grow, tone(c));
                }
                f.ellipse(0., 1., 15.6 + grow, 11.8 + grow, tone(c));
            }
            1 => {
                for d in [-1., 1.] {
                    let g = grow * 1.5;
                    let tip = (15.5 * d + d * g * 0.6, -18. - g);
                    f.tri((16. * d + d * g, -1.), tip, ((3. - g) * d, -9.5 - g), tone(c));
                }
                f.ellipse(0., 0.5, 15.4 + grow, 12.8 + grow, tone(c));
            }
            2 => {
                for (x, y) in [(-15., -14.), (-9.5, -20.), (-1.5, -21.5)] {
                    let f = f.sub(-2., -5., 0., 1., 1.);
                    let side = vec2(y, -x).normalize() * (4.4 + grow);
                    let tip = vec2(x, y) * (1. + grow * 0.07);
                    f.tri((side.x, side.y), (-side.x, -side.y), (tip.x, tip.y), tone(c));
                }
                f.ellipse(-1., 0., 13.4 + grow, 13.2 + grow, tone(c));
                f.tri((9. - grow, -5. - grow), (28. + grow * 2.2, 2.6), (8. - grow, 9. + grow), tone(GOLD));
            }
            _ => {
                for d in [-1., 1.] {
                    let horn = [(8., -9.), (16., -10.), (21.5, -14.), (22.5, -20.5)];
                    for (n, part) in horn.windows(2).enumerate() {
                        let thick = 6.6 - n as f32 * 1.5 + grow * 2.;
                        let [(x0, y0), (x1, y1)] = [part[0], part[1]];
                        f.capsule(x0 * d, y0, x1 * d, y1, thick, tone(CREAM));
                    }
                    f.ellipse(15. * d, -2.5, 5.4 + grow, 3. + grow, tone(mix(c, INK, 0.2)));
                }
                f.ellipse(0., -2., 12.4 + grow, 11.6 + grow, tone(c));
                f.ellipse(0., 7.5, 10.6 + grow, 7. + grow, tone(light));
            }
        }
    }
    match seat {
        0 => {
            f.ellipse(0., 5., 11.8, 6.6, light);
            for d in [-1., 1.] {
                f.disc(8. * d, -11., 4.3, WHITE);
                f.disc(11. * d, 2., 2.2, alpha(CORAL, 0.75));
            }
            eyes(f, 7.6, -10.6, 2.3);
            f.arc(0., 0., 7., 1.7, PI * 0.16, PI * 0.84, INK);
        }
        1 => {
            for d in [-1., 1.] {
                f.tri((12.8 * d, -6.5), (13.6 * d, -14.), (7.4 * d, -10.), light);
                f.ellipse(4. * d, 5.6, 4.9, 4., light);
                for y in [3.4, 6.6] {
                    f.seg(8.5 * d, y + 0.4, 15. * d, y - 0.6 + (y - 5.) * 0.5, 1.1, INK);
                }
            }
            eyes(f, 6.2, -1.4, 2.4);
            f.tri((-2.2, 2.4), (2.2, 2.4), (0., 5.), INK);
            f.star(0., -9., 3.6, 1.6, 4, 0., GOLD);
        }
        2 => {
            f.ellipse(3., 5.6, 7.8, 5.8, CREAM);
            f.tri((10., -3.2), (25., 2.5), (10., 2.5), mix(GOLD, WHITE, 0.35));
            f.seg(9., 2.5, 25., 2.5, 1.3, INK);
            f.disc(3.5, -3., 4.2, WHITE);
            f.ellipse(4.2, -3., 2.3, 2.8, INK);
            f.disc(3.5, -4., 0.9, WHITE);
            f.ellipse(-6.5, 3., 2.7, 1.7, alpha(CORAL, 0.85));
        }
        _ => {
            for d in [-1., 1.] {
                f.ellipse(3.8 * d, 6.6, 1.5, 1.9, INK);
            }
            eyes(f, 5.8, -3.2, 2.2);
            f.arc(0., 6.6, 4.4, 1.3, PI * 0.25, PI * 0.75, INK);
            f.tri((-5., -12.5), (5., -12.5), (0., -6.5), mix(c, INK, 0.45));
        }
    }
}

pub(super) fn person(f: Frame, s: usize, step: f32) {
    let c = SEATS[s];
    let f = f.sub(0., 0., step * 0.12, 1., 1.);
    f.blob(0., -14., &PAWN, c);
    f.tri((-14., -3.), (-8., -22.), (-7., -2.), mix(c, WHITE, 0.4));
    f.quad((8., -22.), (15., -2.4), (7., 0.8), (4., -20.), mix(c, INK, 0.22));
    f.trace(&PAWN, LINE, INK);
    let scarf = if s == 3 { CORAL } else { GOLD };
    f.capsule(-7.6, -23.5, 7.6, -23.5, 6., INK);
    f.capsule(-7.6, -23.5, 7.6, -23.5, 2.6, scarf);
    face(f.sub(0., -36., 0., 0.98, 0.98), s);
}

pub(super) fn die(f: Frame, n: u8) {
    f.rrect(-19., -17., 38., 40., 9., INK);
    f.rrect(-16.6, -10., 33.2, 30.6, 7., hex(0xd9c4a0));
    f.rrect(-16.6, -14.6, 33.2, 32., 7., WHITE);
    let pip = |x: f32, y: f32| {
        f.disc(
            x,
            y + 1.4f32,
            if n == 1 { 5. } else { 3.1 },
            if n == 1 || n == 4 { CORAL } else { INK },
        )
    };
    if n % 2 == 1 {
        pip(0., 0.);
    }
    if n >= 2 {
        pip(-8.4, -8.4);
        pip(8.4, 8.4);
    }
    if n >= 4 {
        pip(8.4, -8.4);
        pip(-8.4, 8.4);
    }
    if n == 6 {
        pip(-8.4, 0.);
        pip(8.4, 0.);
    }
}

pub(super) fn marker(f: Frame, c: Color) {
    let pts = [(-15., -12.), (15., -12.), (0., 1.)];
    f.poly(&pts, c);
    f.trace(&pts, 2., INK);
}

pub(super) fn chance(f: Frame) {
    f.rrect(-22., -25.3, 44., 50., 13.3, INK);
    f.rrect(-19.7, -23., 39.4, 41.4, 11., GOLD);
    f.arc(0., -8., 6.8, 5., PI * 1.02, TAU + PI * 0.36, INK);
    f.seg(3.6, -3.4, 0., 1.4, 5., INK);
    f.capsule(0., 1.4, 0., 3.2, 5., INK);
    f.disc(0., 10.4, 3.2, INK);
}

pub(super) fn bill(f: Frame) {
    f.rrect(-17., -23., 38., 47., 4., INK);
    f.rrect(-21.4, -27.4, 38.8, 47.8, 4., INK);
    f.rrect(-19.2, -25.2, 34.4, 43.4, 2.4, WHITE);
    for (y, w) in [(-16., 25.), (-9., 19.), (-2., 25.)] {
        f.rect(-15., y, w, 2.4, INK);
    }
    f.disc(11., 11., 11.4, INK);
    f.disc(11., 11., 9.2, CORAL);
    f.seg(7.4, 15.2, 14.6, 6.8, 2., CREAM);
    f.disc(7.4, 8., 2.2, CREAM);
    f.disc(14.6, 14., 2.2, CREAM);
}

pub(super) fn gate(f: Frame, t: f32) {
    for x in [-22., 22.] {
        f.capsule(x, 0., x * 0.93, -46., 8.4, INK);
        f.capsule(x, 0., x * 0.93, -46., 4., CORAL);
    }
    let beam = [(-31., -52.), (0., -48.), (31., -52.), (28., -42.), (0., -40.), (-28., -42.)];
    f.blob(0., -46., &beam, CORAL);
    f.trace(&beam, LINE, INK);
    f.rect(-22., -36.4, 44., 5.4, INK);
    f.rect(-22., -35., 44., 2.6, GOLD);
    for (x, k) in [(-11., 0.), (11., 1.6)] {
        lantern(f.sub(x, -21., (t * 1.7 + k).sin() * 0.1, 1., 1.), GOLD);
    }
}

pub(super) fn buoy(f: Frame) {
    let f = f.sub(0., 0., 0., 1., 0.5);
    f.ring(0., 0., 17., 11., INK);
    f.ring(0., 0., 17., 7., WHITE);
    for a in 0..4 {
        let a = a as f32 * TAU / 4. + 0.4;
        f.arc(0., 0., 17., 7., a, a + 0.8, CORAL);
    }
}

pub(super) fn coin(f: Frame) {
    f.disc(0., 1., 11., INK);
    f.disc(0., 0., 9., GOLD);
    f.ring(0., 0., 6.5, 1.4, hex(0xe68d1f));
    f.star(0., 0., 5., 2.6, 5, -PI * 0.5, hex(0xfff7be));
}

pub(super) fn stand(f: Frame, seat: usize, active: bool, t: f32) {
    if active {
        let beat = (t * 0.9).fract();
        let r = 1. + beat * 0.5;
        f.ellipse(0., 0., 24. * r, 8. * r, alpha(GOLD, 0.6 * (1. - beat)));
    }
    f.ellipse(0., 3.6, 24.4, 7.4, INK);
    f.ellipse(0., 0.4, 24.4, 7.4, INK);
    f.ellipse(0., 0., 22., 5.6, CREAM);
    f.ellipse(0., 0., 18., 4.2, mix(SEATS[seat], CREAM, 0.45));
}

const SLOPE: f32 = 0.45;

fn wall(f: Frame, left: bool, along: (f32, f32), up: (f32, f32), c: Color) {
    let side = if left { -1. } else { 1. };
    let p = |u: f32, v: f32| (u * side, -u * SLOPE - v);
    f.quad(
        p(along.0, up.0),
        p(along.1, up.0),
        p(along.1, up.1),
        p(along.0, up.1),
        c,
    );
}

pub(super) fn block(f: Frame, a: f32, b: f32, h: f32, c: Color) {
    f.poly(
        &[
            (0., 2.1),
            (b + 1.8, 1.2 - b * SLOPE),
            (b + 1.8, -b * SLOPE - h - 0.6),
            (-a - 1.8, -a * SLOPE - h - 0.6),
            (-a - 1.8, 1.2 - a * SLOPE),
        ],
        INK,
    );
    wall(f, true, (0., a), (0., h), c);
    wall(f, false, (0., b), (0., h), mix(c, INK, 0.24));
}

fn windows(f: Frame, a: f32, b: f32, y: f32, per: usize, t: f32) {
    for (left, w) in [(true, a), (false, b)] {
        let gap = w / per as f32;
        for i in 0..per {
            let u = gap * (i as f32 + 0.28);
            let on = (i + usize::from(left) + (y + t * 0.25) as usize).is_multiple_of(3);
            let c = if on { BLUE } else { LIT };
            wall(f, left, (u, u + gap * 0.5), (y, y + 3.2), c);
        }
    }
}

pub(super) fn roof(f: Frame, a: f32, b: f32, rise: f32, c: Color) {
    let (a, b) = (a + 2., b + 2.);
    let left = (-a, -a * SLOPE);
    let right = (b, -b * SLOPE);
    let front = (0., 1.4);
    let top = ((b - a) * 0.5, -(a + b) * SLOPE * 0.5 - rise);
    f.poly(
        &[
            (0., 3.8),
            (right.0 + 2.4, right.1 + 1.7),
            (top.0, top.1 - 2.7),
            (left.0 - 2.4, left.1 + 1.7),
        ],
        INK,
    );
    f.tri(left, front, top, mix(c, WHITE, 0.22));
    f.tri(front, right, top, mix(c, INK, 0.2));
    f.seg(front.0, front.1, top.0, top.1, 1., mix(c, WHITE, 0.6));
}

fn land(f: Frame, c: Color, t: f32) {
    for (x, y) in [(-11., -5.), (-5.5, -2.4), (0., 0.), (5.5, -2.4), (11., -5.)] {
        f.capsule(x, y, x, y - 5., 2., BARK);
    }
    for (x, h) in [(-11., 3.6), (11., 3.6)] {
        f.seg(x, -5. - h, 0., -h, 1.3, mix(BARK, WHITE, 0.45));
    }
    f.capsule(0., -4., 0., -19., 3.2, INK);
    f.capsule(0., -4., 0., -19., 1.6, WHITE);
    let sway = (t * 2.6).sin() * 1.1;
    f.tri((-0.8, -21.), (14.5, -15.4 + sway), (-0.8, -9.4), INK);
    f.tri((0.4, -19.), (12., -15.2 + sway), (0.4, -11.2), c);
}

pub(super) fn building(f: Frame, level: u8, c: Color, t: f32) {
    f.ellipse(1., -3., 16., 7., alpha(INK, 0.26));
    match level {
        0 => {}
        1 => land(f, c, t),
        2 => {
            block(f, 10., 9., 8., WALL);
            wall(f, true, (3.4, 6.8), (0., 5.6), BARK);
            wall(f, false, (3., 6.4), (2.4, 5.8), LIT);
            roof(f.sub(0., -8., 0., 1., 1.), 10., 9., 6., c);
        }
        3 => {
            let back = f.sub(-4., -4., 0., 1., 1.);
            block(back, 8., 9., 15., WALL);
            windows(back, 8., 9., 9., 2, 0.);
            roof(back.sub(0., -15., 0., 1., 1.), 8., 9., 5.5, c);
            let front = f.sub(5., 1., 0., 1., 1.);
            block(front, 7., 7., 6.5, WALL);
            wall(front, true, (2., 4.8), (0., 4.8), BARK);
            wall(front, false, (2.2, 4.8), (1.8, 4.6), LIT);
            roof(front.sub(0., -6.5, 0., 1., 1.), 7., 7., 5., c);
        }
        4 => {
            for (a, y, h) in [(11., 0., 8.), (8., -11., 6.), (5., -20., 5.)] {
                let tier = f.sub(0., y - (11. - a) * SLOPE, 0., 1., 1.);
                block(tier, a, a, h, WALL);
                windows(tier, a, a, 2., 2, 0.);
                roof(tier.sub(0., -h, 0., 1., 1.), a, a, 3.6, c);
            }
            f.capsule(0., -35., 0., -39., 1.8, GOLD);
        }
        _ => {
            block(f, 13., 12., 26., WALL);
            for row in 0..4 {
                windows(f, 13., 12., 6. + row as f32 * 5., 3, t + row as f32);
            }
            wall(f, true, (4., 9.), (0., 4.6), INK);
            wall(f, true, (3., 10.), (4.2, 6.2), GOLD);
            for left in [true, false] {
                let w = if left { 14.4 } else { 13.4 };
                wall(f, left, (0., w), (24.4, 30.), if left { c } else { mix(c, INK, 0.22) });
                wall(f, left, (0., w), (24.4, 25.8), GOLD);
            }
            f.quad(
                (0., -30.),
                (13.4, -36.),
                (-1., -42.5),
                (-14.4, -36.5),
                mix(c, WHITE, 0.45),
            );
            f.disc(-0.5, -39., 7.2, INK);
            f.disc(-0.5, -39., 6., GOLD);
            f.star(-0.5, -39., 4.7, 2.1, 5, -PI * 0.5, WHITE);
        }
    }
}

pub(super) fn scaffold(f: Frame, h: f32, k: f32) {
    let c = alpha(BARK, clampf((1. - k) * 5., 0., 1.));
    for x in [-15., 15.] {
        f.capsule(x, -5., x, -7. - h, 1.8, c);
    }
    f.capsule(-15., -7. - h * 0.5, 15., -7. - h * 0.5, 1.6, c);
    f.seg(-15., -5., 15., -7. - h * 0.5, 1.2, c);
}

pub(super) fn dust(f: Frame, k: f32) {
    for i in 0..7 {
        let (s, c) = (i as f32 * TAU / 7. + 0.3).sin_cos();
        let far = 9. + 13. * k;
        let r = (2.5 + (i % 3) as f32) * (1. - k * 0.4);
        f.disc(c * far, s * far * 0.42 - 3. - 5. * k, r, alpha(CREAM, 0.85 * (1. - k)));
    }
}

pub(super) fn parasol(f: Frame, open: f32, c: Color, t: f32) {
    f.ellipse(3., 0., 17. * open, 6. * open, alpha(INK, 0.24));
    f.quad((-19., 1.), (-6., -5.), (-1., -2.), (-14., 4.4), WHITE);
    f.quad((-15.6, 1.), (-6., -3.6), (-3.6, -2.2), (-13.4, 2.8), c);
    let pole = f.sub(2., 0., 0.10 + (t * 1.3).sin() * 0.03, 1., 1.);
    pole.capsule(0., 0., 0., -20., 3.8, INK);
    pole.capsule(0., 0., 0., -20., 1.9, WHITE);
    let (w, h) = (3. + 14. * open, 14. - 3.5 * open);
    pole.half(0., -12.4, w + 1.5, h + 2.6, true, INK);
    pole.half(0., -14., w, h, true, c);
    for i in [-1., 1.] {
        pole.tri(
            (i * w * 0.24, -14.),
            (i * w * 0.66, -14.),
            (0., -14. - h),
            WHITE,
        );
    }
    pole.half(0., -14., w, 2.4 * open, false, mix(c, INK, 0.35));
    pole.disc(0., -14. - h, 1.8, GOLD);
}

pub(super) fn shell(f: Frame, t: f32) {
    let pink = hex(0xff8a80);
    f.ellipse(1., 1., 13., 4.4, alpha(INK, 0.22));
    f.half(0., 0., 12.8, 14.4, true, INK);
    f.half(0., -1., 11.2, 12.2, true, pink);
    for i in -2..=2 {
        let a = i as f32 * 0.58;
        f.seg(0., -1., a.sin() * 9.8, -1. - a.cos() * 10.6, 1.8, hex(0xffe3d6));
    }
    f.rrect(-5., -3., 10., 4.6, 2., INK);
    f.rrect(-3.8, -2.2, 7.6, 2.8, 1.2, pink);
    let shine = (t * 1.6).sin().max(0.);
    f.star(8., -12., 5. * shine, 1.4 * shine, 4, 0., WHITE);
}

pub(super) fn boat(f: Frame, t: f32) {
    let f = f.sub(0., (t * 5.).sin(), (t * 3.).sin() * 0.06, 1., 1.);
    f.ellipse(0., 3., 19., 4., alpha(WHITE, 0.75));
    f.quad((-16., -5.), (16., -5.), (10., 3.), (-11., 3.), INK);
    f.quad((-14., -4.), (14., -4.), (9., 2.), (-10., 2.), CORAL);
    f.rect(-13.4, -4., 26.8, 1.6, WHITE);
    f.rrect(-7., -13., 13., 9., 2., CREAM);
    for x in [-4.8, 0.6] {
        f.rrect(x, -10.6, 3.6, 3.6, 1., BLUE);
    }
    f.rect(-1., -19., 4., 6., GOLD);
}

pub(super) fn lantern(f: Frame, c: Color) {
    f.seg(0., -11., 0., 9., 1.2, INK);
    f.ellipse(0., 0., 7., 7.6, INK);
    f.ellipse(0., 0., 5.8, 6.4, c);
    f.ellipse(0., 0., 2.5, 6.2, mix(c, WHITE, 0.45));
    f.rrect(-3.4, -8., 6.8, 2.6, 1., GOLD);
    f.rrect(-3.4, 5.4, 6.8, 2.6, 1., GOLD);
}

pub(super) fn burst(f: Frame, k: f32, c: Color) {
    let reach = 6. + 22. * k;
    for i in 0..10 {
        let (s, co) = (i as f32 * TAU / 10.).sin_cos();
        let far = reach * if i % 2 == 0 { 1. } else { 0.72 };
        let ray = alpha(if i % 2 == 0 { c } else { CREAM }, 1. - k);
        f.capsule(co * far * 0.6, s * far * 0.6, co * far, s * far, 2.4 * (1. - k * 0.5), ray);
    }
}

pub(super) fn stamp(f: Frame, k: f32) {
    let y = -26. * (1. - k);
    f.ellipse(0., 1., 10., 4., alpha(INK, 0.3 * k));
    f.rrect(-9., y - 6., 18., 6., 2., INK);
    f.rrect(-8., y - 5., 16., 3., 1.4, CORAL);
    f.capsule(0., y - 6., 0., y - 14., 4.4, BARK);
    f.disc(0., y - 16., 4.6, mix(BARK, WHITE, 0.2));
}

pub(super) fn island(f: Frame, t: f32) {
    f.ellipse(0., 3., 30., 11., INK);
    f.ellipse(0., 2., 27.6, 8.8, WHITE);
    f.ellipse(0., 0.6, 23., 7., hex(0xffd889));
    for (x, k) in [(-8., 0.9), (6., 1.15)] {
        let p = f.sub(x, 0., 0., k, k);
        p.capsule(0., 1., 2., -15., 6.4, INK);
        p.capsule(2., -15., -1., -30., 6., INK);
        p.capsule(0., 1., 2., -15., 3., WOOD);
        p.capsule(2., -15., -1., -30., 2.6, WOOD);
        for i in 0..6 {
            let turn = i as f32 * TAU / 6. + 0.3 + (t * 1.6 + x).sin() * 0.05;
            let l = p.sub(-1., -30., turn, 1., 1.);
            let leaf = [(0., -1.), (9., -7.), (19., 1.), (10., 0.), (0., 2.)];
            l.poly(&leaf, if i % 2 == 0 { LEAF } else { mix(LEAF, INK, 0.28) });
            l.trace(&leaf, 1.7, INK);
        }
    }
    f.disc(16., 3., 5.6, INK);
    f.disc(16., 3., 4., CORAL);
}

pub(super) fn fair(f: Frame, t: f32) {
    f.ellipse(0., 0., 27., 7.6, INK);
    f.ellipse(0., -1.4, 24.6, 5.8, CORAL);
    let w = f.sub(0., -31., 0., 1., 1.);
    for (thick, c) in [(7.2, INK), (3.2, CREAM)] {
        for s in [-1., 1.] {
            w.capsule(0., 0., s * 14., 28., thick, c);
        }
    }
    w.ring(0., 0., 20., 6.6, INK);
    w.ring(0., 0., 20., 2.6, GOLD);
    for i in 0..8 {
        let (y, x) = (i as f32 * TAU / 8. + t * 0.22).sin_cos();
        w.seg(0., 0., x * 18., y * 18., 1.6, INK);
        w.rrect(x * 21. - 5.6, y * 21. - 4.6, 11.2, 10., 3., INK);
        w.rrect(x * 21. - 3.8, y * 21. - 2.8, 7.6, 6.4, 1.8, [CORAL, CREAM, LEAF, GOLD][i % 4]);
    }
    w.disc(0., 0., 7.4, INK);
    w.disc(0., 0., 5.4, CORAL);
    w.star(0., 0., 4.4, 2., 5, PI * 0.5, CREAM);
}

pub(super) fn airport(f: Frame, t: f32) {
    f.ellipse(0., 1., 32., 8., INK);
    f.ellipse(0., 0., 29.6, 6., mix(CREAM, INK, 0.2));
    let tower = f.sub(17., -1., 0., 1., 1.);
    tower.rect(-7., -26., 14., 27., INK);
    tower.rect(-4.8, -25., 9.6, 24., CREAM);
    tower.rect(1.2, -25., 3.6, 24., mix(CREAM, INK, 0.2));
    tower.rrect(-11.4, -37., 22.8, 14.6, 4., INK);
    tower.rrect(-9., -34.6, 18., 9.8, 2.6, BLUE);
    tower.rect(-9., -36., 18., 3.4, CORAL);
    tower.capsule(0., -37., 0., -43., 2.6, INK);
    let lamp = 0.5 + 0.5 * (t * 3.6).sin();
    tower.disc(0., -44., 3.8, INK);
    tower.disc(0., -44., 2.4, mix(CORAL, WHITE, lamp * 0.7));
    jet(f.sub(-7., -13., -0.4, 1., 1.), CORAL);
}

pub(super) fn jet(f: Frame, tail: Color) {
    let far = [(-4., -3.), (2., -3.), (-7., -19.), (-13., -19.)];
    let fin = [(-23., -2.), (-28., -16.), (-21., -16.), (-12., -3.)];
    let wing = [(-7., 2.), (4., 2.), (-8., 18.), (-15., 18.)];
    f.poly(&far, mix(CREAM, INK, 0.22));
    f.trace(&far, LINE, INK);
    f.poly(&fin, tail);
    f.trace(&fin, LINE, INK);
    f.rrect(-26.4, -8., 50., 15., 7.5, INK);
    f.rrect(-24., -5.6, 45.2, 10.2, 5., WHITE);
    f.rrect(-23., 1.2, 42., 3.4, 1.7, tail);
    f.poly(&wing, CREAM);
    f.trace(&wing, LINE, INK);
    for i in 0..4 {
        f.disc(i as f32 * 5.4 - 8., -2., 1.5, BLUE);
    }
    f.rrect(12., -4.4, 6.4, 3.6, 1.4, INK);
}
