use super::scene::{CORAL, CREAM, GOLD, INK, SEATS};
use crate::art::{hex, mix, Frame};
use crate::common::{alpha, clampf};
use macroquad::prelude::*;
use std::f32::consts::{PI, TAU};

const SKIN: Color = hex(0xffca94);
const SHADE: Color = hex(0x633248);
const BLUE: Color = hex(0x287fc1);
const WOOD: Color = hex(0x9b6539);
const LIT: Color = hex(0xffe571);
const WALL: Color = hex(0xfff3df);
pub(super) const HEIGHTS: [f32; 6] = [0., 20., 22., 30., 37., 43.];

pub(super) fn face(f: Frame, seat: usize) {
    let hair = [hex(0x473132), hex(0x722844), hex(0x292844), hex(0xa64f22)][seat];
    let skin = [SKIN, hex(0xffd3ac), hex(0xf6b481), hex(0xffdaaa)][seat];
    let dark = mix(hair, INK, 0.52);
    if seat == 1 || seat == 3 {
        f.rrect(-16., -12., 32., 27., 10., dark);
    }
    for x in [-1., 1.] {
        f.ellipse(12.8 * x, 1., 3.1, 4., hex(0xe6906b));
        f.ellipse(13. * x, 1., 1.8, 2.6, skin);
    }
    f.ellipse(0., 0., 13.6, 14.1, hex(0xae5642));
    f.ellipse(0., -0.8, 13.4, 13.6, skin);
    f.half(0., -5., 14.9, 12., true, hair);
    for x in [-1., 1.] {
        let side = f.sub(10.8 * x, -7., 0.44 * x, 1., 1.);
        side.ellipse(0., 0., 4.0, 8.3, hair);
        f.ellipse(8. * x, 5.2, 2.65, 1.25, alpha(hex(0xe56862), 0.48));
    }
    for i in 0..4 {
        let x = i as f32 * 5.2 - 8.;
        let d = if seat == 1 { -0.48 } else { 0.57 };
        let curl = f.sub(x, -12. + f32::from((i + seat).is_multiple_of(3)), d, 1., 1.);
        curl.ellipse(0., 0., 4.8, 7.5, hair);
        curl.ellipse(-1.4, -1., 1.5, 4., mix(hair, WHITE, 0.16));
    }
    match seat {
        0 => {
            f.rrect(-11., -18., 23., 8., 4., SEATS[seat]);
            f.rrect(-14., -13., 31., 4.3, 2., mix(SEATS[seat], INK, 0.18));
            f.disc(2., -16., 2.2, WHITE);
        }
        1 => {
            for x in [-1., 1.] {
                f.disc(10. * x, -13., 6.3, hair);
                f.disc(11. * x, -17., 3.2, SEATS[seat]);
            }
            f.star(11., -16., 3.5, 1.9, 5, 0., GOLD);
        }
        2 => {
            f.rrect(-14., -14., 28., 3.6, 1., SEATS[seat]);
            f.star(6., -12., 3.5, 1.7, 5, 0., WHITE);
        }
        _ => {
            f.half(0., -11., 12., 10., true, GOLD);
            f.rrect(-16., -13., 32., 4., 2., hex(0xffb32d));
            f.rect(-10., -15., 20., 2.5, CORAL);
        }
    }
    for x in [-1., 1.] {
        if seat == 2 {
            f.rrect(6. * x - 5.6, -3., 11.2, 8.6, 3., INK);
            f.seg(6. * x - 3., 1.7, 6. * x, -2., 1.3, alpha(WHITE, 0.6));
        } else {
            f.capsule(4.9 * x, -3.4, 8. * x, -3.2, 1.7, hair);
            f.ellipse(6. * x, 1., 2.15, 3.0, dark);
            f.disc(6. * x - 0.65, -0.25, 0.93, WHITE);
        }
    }
    if seat == 2 {
        f.seg(-3., -0.5, 3., -0.5, 1.8, INK);
    }
    f.half(0., 6., 3.7, 3.5, false, SHADE);
    f.half(0., 6., 2.8, 1.3, false, WHITE);
}

pub(super) fn person(f: Frame, s: usize, step: f32) {
    let color = SEATS[s];
    for dx in [-1., 1.] {
        let x = dx * (5.2 + step * 3.);
        let y = -2. - (dx * step).max(0.) * 6.;
        f.capsule(dx * 3., -19., x, y - 2.4, 6., INK);
        f.rrect(x - 3.2, y - 2.8, 8.3, 4.4, 2.1, hex(0x442036));
        f.rrect(x - 3.1, y, 8.5, 1.9, 0.9, WHITE);
    }
    f.rrect_v(-9., -39., 18., 23., 5., color, mix(color, INK, 0.28));
    let deep = mix(color, INK, 0.3);
    match s {
        0 => {
            f.rect(-9., -33., 18., 4., WHITE);
            f.rect(-9., -26., 18., 3., WHITE);
        }
        1 => {
            f.quad((-7., -25.), (7., -25.), (13., -13.), (-13., -13.), deep);
            f.quad((-7., -25.), (7., -25.), (11.5, -14.), (-11.5, -14.), color);
            f.rect(-8., -27., 16., 2.6, GOLD);
        }
        2 => {
            f.tri((-6., -38.), (6., -38.), (0., -22.), WHITE);
            f.tri((-2., -37.), (2., -37.), (0., -25.), CORAL);
        }
        _ => {
            f.capsule(-7., -36., 7., -20., 2.6, hex(0x7a4527));
            f.rrect(2., -24., 10., 8., 2., hex(0x7a4527));
            f.rrect(3., -23., 8., 3., 1., GOLD);
        }
    }
    for dx in [-1., 1.] {
        let y = -22. - (step * dx).max(0.) * 8.;
        f.capsule(dx * 7., -34., dx * 12., y, 6., color);
        f.disc(dx * 12., y + 1.2, 3.4, SKIN);
    }
    face(f.sub(0., -48., step * 0.055, 1., 1.), s);
}

pub(super) fn die(f: Frame, n: u8) {
    f.rrect(-17., -11., 34., 33., 7., alpha(SHADE, 0.3));
    f.rrect(-17., -14., 34., 33., 7., hex(0xd7bab2));
    f.rrect_v(-17., -17., 34., 33., 7., WHITE, hex(0xfff3da));
    let pip = |x, y| {
        f.disc(
            x,
            y,
            if n == 1 { 4.4 } else { 2.65 },
            if n == 1 || n == 4 { CORAL } else { INK },
        )
    };
    if n % 2 == 1 {
        pip(0., -1.);
    }
    if n >= 2 {
        pip(-8., -9.);
        pip(8., 7.);
    }
    if n >= 4 {
        pip(8., -9.);
        pip(-8., 7.);
    }
    if n == 6 {
        pip(-8., -1.);
        pip(8., -1.);
    }
}

pub(super) fn coin(f: Frame) {
    f.disc(0., 1., 9., hex(0xb46018));
    f.disc(0., 0., 9., GOLD);
    f.ring(0., 0., 6.5, 1.4, hex(0xe68d1f));
    f.star(0., 0., 5., 2.6, 5, -PI * 0.5, hex(0xfff7be));
}

pub(super) fn stand(f: Frame, seat: usize, active: bool, t: f32) {
    let c = SEATS[seat];
    f.ellipse(1., 3., 18., 7., alpha(INK, 0.3));
    if active {
        let beat = (t * 0.9).fract();
        let r = 1. + beat * 0.75;
        f.ellipse(0., 0., 17. * r, 6.6 * r, alpha(GOLD, 0.6 * (1. - beat)));
        f.ellipse(0., 0., 18.5, 7.4, GOLD);
    }
    f.ellipse(0., 1.8, 16., 6., mix(c, INK, 0.45));
    f.ellipse(0., 0., 16., 6., WHITE);
    f.ellipse(0., 0., 13.6, 4.8, c);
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
            (0., 1.3),
            (b + 1.2, 0.6 - b * SLOPE),
            (b + 1.2, -b * SLOPE - h),
            (-a - 1.2, -a * SLOPE - h),
            (-a - 1.2, 0.6 - a * SLOPE),
        ],
        mix(INK, c, 0.2),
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
            (0., 3.4),
            (right.0 + 1.6, right.1 + 1.4),
            (top.0, top.1 - 2.),
            (left.0 - 1.6, left.1 + 1.4),
        ],
        mix(c, INK, 0.72),
    );
    f.tri(left, front, top, mix(c, WHITE, 0.22));
    f.tri(front, right, top, mix(c, INK, 0.2));
    f.seg(front.0, front.1, top.0, top.1, 1., mix(c, WHITE, 0.6));
}

fn land(f: Frame, c: Color, t: f32) {
    for (x, y) in [(-11., -5.), (-5.5, -2.4), (0., 0.), (5.5, -2.4), (11., -5.)] {
        f.capsule(x, y, x, y - 5., 2., WOOD);
    }
    for (x, h) in [(-11., 3.6), (11., 3.6)] {
        f.seg(x, -5. - h, 0., -h, 1.3, mix(WOOD, WHITE, 0.45));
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
            wall(f, true, (3.4, 6.8), (0., 5.6), WOOD);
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
            wall(front, true, (2., 4.8), (0., 4.8), WOOD);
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
    let c = alpha(WOOD, clampf((1. - k) * 5., 0., 1.));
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
    f.capsule(0., y - 6., 0., y - 14., 4.4, WOOD);
    f.disc(0., y - 16., 4.6, mix(WOOD, WHITE, 0.2));
}

pub(super) fn island(f: Frame, t: f32) {
    for i in 0..2 {
        let k = (t * 0.3 + i as f32 * 0.5).fract();
        let r = 1. + k * 0.38;
        f.ellipse(0., 3., 28. * r, 11. * r, alpha(WHITE, 0.42 * (1. - k)));
    }
    f.ellipse(0., 3., 28., 11., alpha(WHITE, 0.8));
    f.ellipse(0., 1., 24., 10., hex(0xffd889));
    for (x, k) in [(-8., 0.88), (5., 1.13)] {
        let p = f.sub(x, 0., 0., k, k);
        p.capsule(0., 2., 2., -15., 4., hex(0x8c512a));
        p.capsule(2., -15., -1., -31., 3.4, hex(0xaa6734));
        for i in 0..7 {
            let l = p.sub(0., -29., i as f32 * TAU / 7. + (t * 1.6 + x).sin() * 0.06, 1., 1.);
            l.quad(
                (0., 0.),
                (9., -6.),
                (18., 2.),
                (10., -1.),
                if i % 2 == 0 {
                    hex(0x379449)
                } else {
                    hex(0x8ec83b)
                },
            );
        }
        p.disc(-1., -27., 2.9, hex(0xb36424));
    }
    f.disc(12., 5., 3.8, CORAL);
    f.arc(12., 5., 3., 2., -1.5, 1.7, WHITE);
}

pub(super) fn fair(f: Frame, t: f32) {
    f.ellipse(0., 0., 30., 9., alpha(INK, 0.25));
    f.ellipse(0., -2., 29., 8., hex(0xf2e1d9));
    f.ellipse(0., -3., 25., 6., hex(0xbd3155));
    let w = f.sub(0., -31., 0., 1., 1.);
    w.ring(0., 0., 21., 3., hex(0x99445a));
    w.ring(0., 0., 19., 1.3, GOLD);
    for i in 0..10 {
        let a = i as f32 * TAU / 10. + t * 0.22;
        let (y, x) = a.sin_cos();
        let c = SEATS[i % 4];
        w.seg(0., 0., x * 21., y * 21., 1., WHITE);
        w.rrect(x * 21. - 4., y * 21. - 3., 8., 6., 2., c);
        w.rect(x * 21. - 2.7, y * 21. - 2., 5.4, 2., WHITE);
    }
    for s in [-1., 1.] {
        w.capsule(0., 0., s * 14., 28., 3., hex(0x4477ae));
    }
    w.disc(0., 0., 6., GOLD);
    w.star(0., 0., 5., 2.5, 5, PI * 0.5, WHITE);
}

pub(super) fn airport(f: Frame, t: f32) {
    f.ellipse(0., 1., 31., 9., alpha(INK, 0.24));
    let tower = f.sub(16., -1., 0., 1., 1.);
    tower.rect(-5., -24., 10., 24., WHITE);
    tower.rect(1., -24., 4., 24., hex(0xa6c1ce));
    tower.rrect(-9., -31., 18., 10., 3., BLUE);
    tower.rect(-9., -32., 18., 3., WHITE);
    tower.capsule(0., -33., 0., -39., 2., CORAL);
    let lamp = 0.5 + 0.5 * (t * 3.6).sin();
    tower.disc(0., -39., 2.6 + 2. * lamp, alpha(CORAL, 0.35));
    tower.disc(0., -39., 2.2, mix(CORAL, WHITE, lamp * 0.7));
    jet(f.sub(-7., -10., -0.46, 1., 1.), CORAL);
}

pub(super) fn jet(jet: Frame, tail: Color) {
    jet.quad(
        (-6., -2.),
        (0., -2.),
        (-9., -20.),
        (-14., -20.),
        hex(0xc9edfd),
    );
    jet.rrect(-23., -5., 44., 11., 5., BLUE);
    jet.rrect(-23., -5., 44., 8., 4., WHITE);
    jet.quad((-24., -3.), (-27., -16.), (-22., -16.), (-13., -3.), tail);
    jet.quad((-7., 1.), (2., 1.), (-9., 16.), (-15., 16.), WHITE);
    for i in 0..5 {
        jet.disc(i as f32 * 5. - 9., -1.8, 1., BLUE);
    }
    jet.rrect(11., -4., 6., 2.8, 1., INK);
}
