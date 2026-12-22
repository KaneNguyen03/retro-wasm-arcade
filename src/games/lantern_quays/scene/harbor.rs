use super::*;

const PILE: Color = hex(0x3d2a3a);
const PLANK: Color = hex(0xb98058);
const DECK: Color = hex(0x8f5d48);
const STONE: Color = hex(0x8f8aa3);
const NIGHT: Color = hex(0x14375c);
const LAMPS: [Color; 4] = [CORAL, GOLD, hex(0x4fd39b), hex(0xc58cf0)];

impl Board {
    pub(super) fn base(self, t: f32) {
        let f = self.frame();
        let k = self.size() / 415.;
        let depth = self.size() * 0.046;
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
        let swell = 0.10 + 0.05 * (t * 1.4).sin();
        slab(low(depth * 1.5), 0.10 + swell, alpha(hex(0x9fe6ea), 0.22));
        slab(low(depth * 1.5), 0.08, alpha(NIGHT, 0.75));
        for step in [1., 0.75, 0.5, 0.25] {
            slab(low(depth * step), 0.02, PILE);
        }
        for side in [0, 3] {
            let front = Frame {
                o: f.o,
                ax: if side == 0 { f.ax } else { f.ay },
                ay: vec2(0., depth),
            };
            if side == 0 {
                front.rect(1.3, 0., 7.4, 0.42, DECK);
                for j in 2..9 {
                    front.rect(j as f32 - 0.07, 0.3, 0.14, 1.1, mix(DECK, INK, 0.3));
                }
            } else {
                front.rect(1.3, 0., 7.4, 1., mix(STONE, INK, 0.35));
                for row in 0..2 {
                    for j in 0..7 {
                        let x = 1.4 + j as f32 + row as f32 * 0.4;
                        front.rect(x, 0.12 + row as f32 * 0.44, 0.84, 0.34, STONE);
                    }
                }
            }
        }
        slab(f, 0.03, DECK);
        f.rect(1.2, 0., 7.6, 10., mix(DECK, INK, 0.2));
        f.rect(0., 1.2, 10., 7.6, mix(DECK, INK, 0.2));
        for ((x, y), c) in corners.into_iter().zip([GOLD, LAMPS[3], hex(0x5fc8ff), CORAL]) {
            f.ring(x, y, 1.02, 0.09, c);
        }
        self.bay(t, k);
        for side in 0..4 {
            self.pier(side, t, k);
        }
    }

    fn bay(self, t: f32, k: f32) {
        let f = self.frame();
        f.rrect(1.5, 1.5, 7., 7., 0.2, PLANK);
        for j in 0..14 {
            let x = 1.5 + j as f32 * 0.5;
            f.rect(x, 1.5, 0.03, 7., alpha(INK, 0.22));
            f.rect(1.5, x, 7., 0.03, alpha(INK, 0.22));
        }
        f.rrect(1.88, 1.88, 6.24, 6.24, 0.75, PILE);
        f.rrect_v(1.96, 1.96, 6.08, 6.08, 0.72, hex(0x1f6d8c), NIGHT);
        let mid = Frame::stretched(self.o, 0., self.rx, self.ry);
        mid.glow(0., -0.1, 0.52, alpha(hex(0x49b9c4), 0.42));
        for i in 0..34 {
            let x = 2.4 + 5.2 * art::hash(i + 101);
            let y = 2.4 + 5.2 * art::hash(i + 336);
            let glint = (t * 1.7 + i as f32 * 1.9).sin();
            let wide = (5. + 7. * art::hash(i + 21)) * k * (1. + 0.25 * glint);
            let p = f.p(x, y);
            let c = if i % 4 == 0 { GOLD } else { hex(0xa8ecf0) };
            art::capsule(
                p - vec2(wide, 0.),
                p + vec2(wide, 0.),
                1.5 * k.max(0.5),
                alpha(c, 0.26 + 0.14 * glint),
            );
        }
        for i in 0..6 {
            let a = i as f32 * TAU / 6. + 0.3 + t * 0.035;
            let (y, x) = a.sin_cos();
            let p = f.p(5. + x * 2.62, 5. + y * 2.62);
            let bob = (t * 1.8 + i as f32 * 1.3).sin() * 1.4;
            let g = Frame::new(p + vec2(0., bob * k), 0., k * 1.1);
            let c = LAMPS[i % 4];
            g.glow(0., 0., 22., alpha(c, 0.5));
            g.ellipse(0., 9., 2.6, 6., alpha(c, 0.35));
            g.ellipse(0., 4., 7., 2.6, hex(0x2d5a4d));
            g.rrect(-4.6, -7., 9.2, 11., 2., mix(c, WHITE, 0.25));
            g.rrect(-2.4, -5., 4.8, 8., 1.6, hex(0xfff2bd));
        }
        let a = 0.7 - t * 0.055;
        let (y, x) = a.sin_cos();
        let ahead = f.p(5. + x * 1.95 + y, 5. + y * 1.95 - x);
        let p = f.p(5. + x * 1.95, 5. + y * 1.95);
        let dir = if ahead.x < p.x { -1. } else { 1. };
        self.sampan(Frame::stretched(p, 0., dir * k, k), t);
        self.junk(Frame::new(self.o + vec2(0., self.ry * 0.13), 0., k * 1.25), t);
    }

    fn junk(self, f: Frame, t: f32) {
        for i in 0..5 {
            let y = 14. + i as f32 * 4.;
            let sway = (t * 1.9 + i as f32 * 1.4).sin() * 3.;
            let wide = 24. - i as f32 * 4.;
            let c = alpha(if i % 2 == 0 { GOLD } else { CORAL }, 0.34 - i as f32 * 0.05);
            f.capsule(sway - wide, y, sway + wide, y, 2.2, c);
        }
        let f = f.sub(0., (t * 1.3).sin() * 1.2, (t * 0.8).sin() * 0.025, 1., 1.);
        f.glow(0., -22., 52., alpha(GOLD, 0.2));
        for (x, h, w) in [(-15., 34., 15.), (7., 46., 21.)] {
            f.capsule(x, 0., x, -h - 5., 2.4, INK);
            let puff = (t * 1.1 + x).sin() * 1.2;
            f.quad(
                (x - 1.5, -h - 3.),
                (x + w + puff, -h + 5.),
                (x + w * 0.8 + puff, -6.),
                (x - 6., -5.),
                INK,
            );
            f.quad_grad(
                (x, -h),
                (x + w - 2. + puff, -h + 7.),
                (x + w * 0.7 + puff, -8.),
                (x - 3.4, -7.),
                [hex(0xffb25a), CORAL, hex(0xb8304a), CORAL],
            );
            for n in 1..4 {
                let y = -7. - (h - 7.) * n as f32 / 4.;
                f.seg(x - 2.6, y, x + w * 0.86 + puff, y + 3., 1.2, alpha(INK, 0.45));
            }
        }
        f.quad((-35., -10.), (37., -12.), (23., 11.), (-24., 11.), INK);
        f.quad((-31., -7.), (33., -9.), (21., 8.6), (-22., 8.6), hex(0x8b4a3f));
        f.quad((-31., -7.), (33., -9.), (31., -5.4), (-29.6, -3.6), GOLD);
        for (i, x) in [-24., -12., 0., 12., 24.].into_iter().enumerate() {
            let sway = (t * 2. + i as f32).sin() * 0.14;
            pieces::lantern(f.sub(x, 1.5, sway, 0.42, 0.42), LAMPS[i % 4]);
        }
    }

    fn sampan(self, f: Frame, t: f32) {
        let f = f.sub(0., (t * 1.6).sin(), (t * 1.1).sin() * 0.04, 1., 1.);
        f.ellipse(-3., 5., 25., 4., alpha(hex(0xa8ecf0), 0.28));
        f.quad((-23., -6.), (24., -7.), (14., 5.), (-14., 5.), INK);
        f.quad((-20., -4.), (21., -5.), (12.5, 3.4), (-13., 3.4), DECK);
        f.quad((-20., -4.), (21., -5.), (19., -2.6), (-18., -2.), PLANK);
        f.half(-2., -4., 11., 11., true, INK);
        f.half(-2., -4., 9.6, 9.6, true, hex(0xc9995c));
        for x in [-6., -2., 2.] {
            f.seg(x, -4., x, -12., 1., alpha(INK, 0.3));
        }
        f.seg(17., -5., 17., -17., 1.4, INK);
        f.glow(17., -13., 13., alpha(GOLD, 0.6));
        f.ellipse(17., -13., 3.4, 4., CORAL);
    }

    fn pier(self, side: usize, t: f32, k: f32) {
        let top = self.tile(side * 8 + 4);
        let drop = Frame {
            o: top.o + vec2(0., 7. * k),
            ..top
        };
        for (f, lit) in [(drop, false), (top, true)] {
            let c = |c: Color| if lit { c } else { PILE };
            match side {
                0 => f.rect(-0.30, 1.0, 0.60, 1.15, c(PLANK)),
                1 => {
                    f.rect(-0.20, 1.0, 0.40, 0.65, c(PLANK));
                    f.rrect(-0.85, 1.52, 1.70, 0.46, 0.08, c(PLANK));
                }
                2 => {
                    for (n, wide) in [1.0, 0.76, 0.5].into_iter().enumerate() {
                        let shade = mix(STONE, WHITE, 0.45 - n as f32 * 0.18);
                        f.rect(-wide, 1.04 + n as f32 * 0.3, wide * 2., 0.31, c(shade));
                    }
                }
                _ => {
                    f.rect(-0.20, 1.0, 0.40, 0.5, c(STONE));
                    f.disc(0., 1.72, 0.56, c(STONE));
                    f.disc(0., 1.72, 0.42, c(mix(STONE, WHITE, 0.4)));
                }
            }
        }
        if side != 2 {
            for j in 0..5 {
                let y = 1.1 + j as f32 * 0.2;
                top.rect(-0.19, y, 0.38, 0.022, alpha(INK, 0.28));
            }
        }
        let end = Frame::new(top.p(0., 1.66), 0., k);
        match side {
            0 => {
                for x in [-9., 9.] {
                    end.capsule(x, x * 0.3, x, x * 0.3 - 25., 3., INK);
                }
                end.capsule(-14., -26., 14., -20., 4.6, INK);
                end.capsule(-13., -26.4, 13., -20.8, 2.6, CORAL);
                pieces::lantern(end.sub(0., -14., (t * 1.7).sin() * 0.1, 0.6, 0.6), GOLD);
            }
            1 => {
                for (x, c) in [(-15., CORAL), (0., GOLD), (15., hex(0x4fd39b))] {
                    let stall = end.sub(x, -x * 0.52, 0., 0.62, 0.62);
                    pieces::block(stall, 9., 9., 9., PLANK);
                    pieces::roof(stall.sub(0., -9., 0., 1., 1.), 9., 9., 4., c);
                }
            }
            2 => {
                let shrine = end.sub(0., -3., 0., 0.95, 0.95);
                pieces::block(shrine, 9., 9., 9., hex(0xffdf9a));
                pieces::roof(shrine.sub(0., -9., 0., 1., 1.), 10., 10., 6., hex(0x2f9c8c));
            }
            _ => {
                end.quad((-6., 1.), (6., 1.), (4., -26.), (-4., -26.), INK);
                end.quad((-4.6, 0.), (4.6, 0.), (3., -25.), (-3., -25.), WHITE);
                end.quad((-4.2, -8.), (4.2, -8.), (3.7, -15.), (-3.7, -15.), CORAL);
                let lit = 0.65 + 0.35 * (t * 1.5).sin();
                end.glow(0., -29., 20., alpha(GOLD, 0.7 * lit));
                end.rrect(-4.4, -33., 8.8, 8., 1.6, INK);
                end.rrect(-3., -31.8, 6., 5.8, 1., mix(GOLD, WHITE, lit * 0.6));
                end.tri((-6., -32.), (6., -32.), (0., -39.), CORAL);
            }
        }
        for x in [-1., 1.] {
            for n in 0..3 {
                let p = top.p(x * 1.35, 1.24) + vec2(6., 5. + n as f32 * 4.) * k;
                let sway = (t * 2.2 + n as f32 * 1.7 + x).sin() * 2.;
                let wide = (6. - n as f32 * 1.4) * k;
                let c = alpha(LAMPS[side], 0.5 - n as f32 * 0.13);
                art::capsule(p + vec2(sway - wide, 0.), p + vec2(sway + wide, 0.), 1.7 * k, c);
            }
            let post = Frame::new(top.p(x * 1.35, 1.0), 0., k);
            let sway = (t * 2. + x + side as f32).sin() * 0.1;
            post.capsule(0., 0., 0., -21., 2.4, INK);
            post.capsule(0., -21., 6., -21., 2., INK);
            post.glow(6., -12., 17., alpha(LAMPS[side], 0.5));
            pieces::lantern(post.sub(6., -12., sway, 0.68, 0.68), LAMPS[side]);
        }
    }
}
