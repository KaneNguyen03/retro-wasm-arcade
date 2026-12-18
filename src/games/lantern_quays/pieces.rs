use super::scene::{CORAL, GOLD, INK, SEATS};
use crate::art::{hex, mix, Frame};
use crate::common::alpha;
use macroquad::prelude::*;
use std::f32::consts::{PI, TAU};

const SKIN: Color = hex(0xffca94);
const SHADE: Color = hex(0x633248);
const BLUE: Color = hex(0x287fc1);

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
    f.tri((-6., -36.), (6., -36.), (0., -22.), WHITE);
    f.capsule(0., -22., 0., -16., 1.2, WHITE);
    f.disc(0., -33., 2.0, GOLD);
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

pub(super) fn cash(f: Frame) {
    f.sub(1., 2., -0.53, 1., 1.)
        .ellipse(0., 0., 60., 10., alpha(SHADE, 0.26));
    for i in 0..4 {
        let g = f.sub(16. - i as f32 * 15., i as f32 * 8. - 8., 0., 1., 1.);
        let c = [hex(0x76bc60), hex(0x79be64), hex(0x99bacc), hex(0xf8b933)][i];
        let side = mix(c, INK, 0.26);
        let high = mix(c, WHITE, 0.28);
        for z in 0..(4 - i) {
            let h = g.sub(0., -4. * z as f32, 0., 1., 1.);
            h.quad((-14., 0.), (6., 10.), (6., 14.), (-14., 4.), c);
            h.quad((6., 10.), (19., 3.), (19., 7.), (6., 14.), side);
            h.quad((-14., 0.), (0., -7.), (19., 3.), (6., 10.), high);
            h.seg(-12., 2., 5., 10.5, 0.7, alpha(WHITE, 0.65));
            h.quad((-6., 4.), (7.5, -3.), (11., -1.), (-2.5, 6.), hex(0xfff5c7));
            h.quad((-6., 4.), (-2.5, 6.), (-2.5, 10.), (-6., 8.), hex(0xf7d891));
        }
    }
}

pub(super) fn coin(f: Frame) {
    f.disc(0., 1., 9., hex(0xb46018));
    f.disc(0., 0., 9., GOLD);
    f.ring(0., 0., 6.5, 1.4, hex(0xe68d1f));
    f.star(0., 0., 5., 2.6, 5, -PI * 0.5, hex(0xfff7be));
}

pub(super) fn house(f: Frame, level: u8, c: Color) {
    f.ellipse(0., 1., 14., 5., alpha(INK, 0.28));
    let height = 6. + (level - 1) as f32 * 7.;
    f.quad(
        (-10., -4.),
        (2., 1.),
        (2., 1. - height),
        (-10., -4. - height),
        hex(0xffefd7),
    );
    f.quad(
        (2., 1.),
        (11., -4.),
        (11., -4. - height),
        (2., 1. - height),
        hex(0xd5b9a7),
    );
    let roof = f.sub(0., -height, 0., 1., 1.);
    roof.quad((-12., -4.), (0., -10.), (13., -4.), (2., 2.), c);
    roof.tri((-12., -4.), (-3., -13.), (2., 2.), mix(c, WHITE, 0.3));
    roof.tri((2., 2.), (6., -12.), (13., -4.), mix(c, INK, 0.25));
    roof.quad((-3., -13.), (6., -12.), (2., 2.), (-12., -4.), c);
    for i in 0..level {
        let y = -5. - i as f32 * 6.;
        f.rect(-7., y, 2., 2.5, BLUE);
        f.rect(-3., y + 1.5, 2., 2.5, BLUE);
        f.rect(5., y, 2.1, 2.5, hex(0xffe571));
    }
}

pub(super) fn island(f: Frame) {
    f.ellipse(0., 3., 28., 11., alpha(WHITE, 0.8));
    f.ellipse(0., 1., 24., 10., hex(0xffd889));
    for (x, k) in [(-8., 0.88), (5., 1.13)] {
        let p = f.sub(x, 0., 0., k, k);
        p.capsule(0., 2., 2., -15., 4., hex(0x8c512a));
        p.capsule(2., -15., -1., -31., 3.4, hex(0xaa6734));
        for i in 0..7 {
            let l = p.sub(0., -29., i as f32 * TAU / 7., 1., 1.);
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

pub(super) fn airport(f: Frame) {
    f.ellipse(0., 1., 31., 9., alpha(INK, 0.24));
    let tower = f.sub(16., -1., 0., 1., 1.);
    tower.rect(-5., -24., 10., 24., WHITE);
    tower.rect(1., -24., 4., 24., hex(0xa6c1ce));
    tower.rrect(-9., -31., 18., 10., 3., BLUE);
    tower.rect(-9., -32., 18., 3., WHITE);
    tower.capsule(0., -33., 0., -39., 2., CORAL);
    let jet = f.sub(-7., -10., -0.46, 1., 1.);
    jet.quad(
        (-6., -2.),
        (0., -2.),
        (-9., -20.),
        (-14., -20.),
        hex(0xc9edfd),
    );
    jet.rrect(-23., -5., 44., 11., 5., BLUE);
    jet.rrect(-23., -5., 44., 8., 4., WHITE);
    jet.quad((-24., -3.), (-27., -16.), (-22., -16.), (-13., -3.), CORAL);
    jet.quad((-7., 1.), (2., 1.), (-9., 16.), (-15., 16.), WHITE);
    for i in 0..5 {
        jet.disc(i as f32 * 5. - 9., -1.8, 1., BLUE);
    }
    jet.rrect(11., -4., 6., 2.8, 1., INK);
}
