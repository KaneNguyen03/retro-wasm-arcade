use super::*;
use crate::art::{self, hex, mix, Frame};
use crate::common::{alpha, calm, clampf};
use crate::ui::size;
use std::f32::consts::TAU;

pub(super) const GOLD: Color = hex(0xffc945);
pub(super) const CORAL: Color = hex(0xe44941);
pub(super) const CREAM: Color = hex(0xfffbef);
pub(super) const INK: Color = hex(0x352438);
pub(super) const SEATS: [Color; 4] = [hex(0x67ae2e), hex(0xe31a67), hex(0x008dcc), hex(0xf4a900)];
const DISTRICTS: [Color; 8] = [
    hex(0xd5a981),
    hex(0xf48a8b),
    hex(0x7abbbb),
    hex(0x96c861),
    hex(0xc09dd8),
    hex(0xf9b255),
    hex(0x80a9db),
    hex(0xd9748d),
];

pub(super) fn city(at: usize) -> &'static str {
    tr([
        S::QOrigin,
        S::QHue,
        S::QHoiAn,
        S::QDaLat,
        S::QChance,
        S::QHaNoi,
        S::QSaPa,
        S::QHaLong,
        S::QBeach,
        S::QBali,
        S::QTax,
        S::QManila,
        S::QChance,
        S::QKyoto,
        S::QKobe,
        S::QTokyo,
        S::QFair,
        S::QLyon,
        S::QParis,
        S::QNice,
        S::QChance,
        S::QPisa,
        S::QRome,
        S::QMilan,
        S::QAirport,
        S::QLima,
        S::QRio,
        S::QCusco,
        S::QChance,
        S::QMiami,
        S::QTax,
        S::QBoston,
    ][at])
}

pub(super) fn sky(size: Vec2, t: f32) {
    let (w, h) = (size.x, size.y);
    art::vgrad(0., 0., w, h * 0.55, hex(0x603e50), hex(0xc27b65));
    art::vgrad(0., h * 0.55, w, h * 0.45, hex(0xc27b65), hex(0xffd378));
    for i in 0..32 {
        let v = art::hash(i + 200);
        let x = art::hash(i + 19) * w;
        let y = (v * h + if calm() { 0. } else { t * 3. }).rem_euclid(h);
        let f = Frame::new(vec2(x, y), v * 0.5, 0.45 + art::hash(i + 36));
        let c = alpha(CREAM, 0.04 + 0.09 * v);
        if i % 3 == 0 {
            let r = 6. + 11. * v;
            for s in [-r, r] {
                f.seg(s, -r, s, r, 1., c);
                f.seg(-r, s, r, s, 1., c);
            }
        } else {
            f.star(0., 0., 3. + 4. * v, 1.2, 4, 0., c);
        }
    }
}

#[derive(Clone, Copy)]
pub(super) struct Board {
    pub o: Vec2,
    pub rx: f32,
    pub ry: f32,
}

impl Board {
    pub fn new(size: Vec2) -> Self {
        let (w, h) = (size.x, size.y);
        if h > w {
            let rx = (w * 0.479).min(h * 0.407);
            let cy = (h * 0.42).min(h - 250. - rx * 0.74).max(h * 0.36);
            Self {
                o: vec2(w * 0.5, cy),
                rx,
                ry: (rx * 0.77)
                    .min(cy - 63.)
                    .min(h - 205. - (w * 0.155).max(54.) - cy),
            }
        } else {
            let rx = (w * 0.383).min(h * 0.925);
            Self {
                o: vec2(w * 0.5, h * 0.502),
                rx,
                ry: (h * 0.373).min(rx * 0.646),
            }
        }
    }
    fn size(self) -> f32 {
        self.rx.min(self.ry * 1.85)
    }
    fn frame(self) -> Frame {
        Frame {
            o: self.o + vec2(0., self.ry),
            ax: vec2(-self.rx, -self.ry) * 0.1,
            ay: vec2(self.rx, -self.ry) * 0.1,
        }
    }
    fn tile(self, i: usize) -> Frame {
        let f = self.frame();
        let side = i / 8;
        let index = i % 8;
        let step = if index == 0 { 0.75 } else { index as f32 + 1. };
        let (x, y) = match side {
            0 => (step, 0.75),
            1 => (9.25, step),
            2 => (10. - step, 9.25),
            _ => (0.75, 10. - step),
        };
        f.sub(x, y, TAU * side as f32 / 4., 1., 1.)
    }
    pub fn center(self, i: usize) -> Vec2 {
        self.tile(i).o
    }

    fn base(self, t: f32) {
        let f = self.frame();
        let depth = self.size() * 0.040;
        let k = self.size() / 415.;
        let lower = Frame {
            o: f.o + vec2(0., depth),
            ..f
        };
        let shadow = Frame {
            o: lower.o + vec2(0., 4. * k),
            ..lower
        };
        shadow.rect(-0.085, -0.085, 10.17, 10.17, alpha(INK, 0.17));
        lower.rect(-0.04, -0.04, 10.08, 10.08, hex(0x523644));
        for (i, stain) in [hex(0x976758), hex(0x76515a)].into_iter().enumerate() {
            let edge = f.sub(0., 0., (i as f32) * TAU / 4., 1., 1.);
            let q = edge.ax;
            let e = Frame {
                o: f.o,
                ax: q,
                ay: vec2(0., depth),
            };
            e.rect(0., -0.01, 10., 1., stain);
            e.rect(0., 0., 10., 0.36, mix(stain, WHITE, 0.21));
            e.rect(0., 0.69, 10., 0.095, hex(0xd49256));
            for j in 0..8 {
                e.rect(j as f32 + 1.5, 0., 0.028, 0.45, alpha(INK, 0.37));
            }
        }
        f.rect(0., 0., 10., 10., hex(0x8c797d));
        f.rect(1.37, 1.37, 7.26, 7.26, hex(0x66606b));
        for (i, j) in [(0., 0.), (10., 10.)] {
            let d = if i < 1. { 1. } else { -1. };
            for n in 0..17 {
                let offset = 1.72 + n as f32 * 0.395;
                f.rect(i + d * 1.60, offset, 0.022, 0.21, alpha(WHITE, 0.73));
                f.rect(offset, j + d * 1.60, 0.21, 0.022, alpha(WHITE, 0.73));
            }
        }
        f.rrect(1.70, 1.70, 6.6, 6.6, 0.22, hex(0x42424a));
        f.rrect(1.76, 1.76, 6.48, 6.48, 0.20, hex(0x93b541));
        f.rrect(1.82, 1.82, 6.36, 6.36, 0.18, hex(0xc2d667));
        f.rect(1.90, 1.90, 6.20, 6.20, hex(0xbdd564));
        for n in 0..6 {
            let x = 1.92 + n as f32 * 1.04;
            f.rect(x, 1.92, 0.52, 6.16, alpha(WHITE, 0.08));
        }
        for i in 0..2 {
            let p = if i == 0 { 2.02 } else { 7.94 };
            f.rect(2.02, p, 5.96, 0.037, alpha(CREAM, 0.43));
            f.rect(p, 2.02, 0.037, 5.96, alpha(CREAM, 0.43));
        }
        f.ring(5., 5., 1.39, 0.04, alpha(WHITE, 0.32));
        f.rect(4.98, 2.05, 0.035, 5.9, alpha(WHITE, 0.27));
        for i in 0..22 {
            let x = 2.2 + 5.6 * art::hash(i + 101);
            let y = 2.2 + 5.6 * art::hash(i + 336);
            f.disc(
                x,
                y,
                0.034,
                alpha(if i % 3 == 0 { hex(0x749445) } else { CREAM }, 0.58),
            );
            if i % 5 == 0 {
                f.disc(x + 0.07, y - 0.03, 0.022, CREAM);
            }
        }
        if k > 0.30 {
            for dx in [-1., 1.] {
                for dy in [-1., 1.] {
                    let p = self.o + vec2(self.rx * 0.563 * dx, self.ry * 0.775 * dy);
                    pieces::cash(Frame::stretched(p, 0., -dx * k * 1.18, k * 1.18));
                    art::sparkle(
                        p + vec2(15. * k, 4. * k),
                        k * (4. + (t * 3. + dx + dy).sin() * 2.),
                        0.,
                        CREAM,
                    );
                }
            }
        }
    }

    fn spaces(self, b: Option<&Game>, pick: Option<usize>, t: f32) {
        let length = self.frame().ax.length();
        let angle = self.ry.atan2(self.rx);
        for i in 0..quays::STOPS {
            let tile = self.tile(i);
            let w = if i % 8 == 0 { 1.50 } else { 1.0 };
            let at = quays::square(i);
            let owner = b.and_then(|g| g.plots()[i].owner);
            let color = match at {
                Square::City(d) => DISTRICTS[d],
                Square::Start => hex(0xffbe5d),
                Square::Isle => hex(0x50d6d4),
                Square::Airport => hex(0x72bbf7),
                Square::Festival => hex(0xfb8ba3),
                Square::Chance => hex(0xffd7ac),
                Square::Tax => hex(0xb5b6d3),
            };
            let face = mix(color, WHITE, if i % 8 == 0 { 0.38 } else { 0.52 });
            let half = w * 0.5;
            tile.rect(-half + 0.010, -0.740, w - 0.020, 1.480, WHITE);
            tile.vgrad(
                -half + 0.025,
                -0.717,
                w - 0.05,
                1.435,
                face,
                mix(face, WHITE, 0.44),
            );
            if let Square::City(_) = at {
                tile.rect(-0.48, -0.73, 0.96, 0.145, color);
                tile.rect(
                    -0.48,
                    0.24,
                    0.96,
                    0.48,
                    owner.map_or(hex(0xfff8f2), |s| SEATS[s]),
                );
                tile.rect(-0.48, 0.22, 0.96, 0.028, alpha(INK, 0.28));
                tile.rect(-0.28, 0.43, 0.56, 0.07, alpha(color, 0.5));
            }
            if let Square::Chance = at {
                let wheel = tile.sub(0., -0.25, t * 0.65, 1., 1.);
                wheel.disc(0., 0., 0.425, WHITE);
                for k in 0..12 {
                    let a = k as f32 * TAU / 12.;
                    wheel.arc(
                        0.,
                        0.,
                        0.22,
                        0.35,
                        a,
                        a + TAU / 12. + 0.01,
                        [CORAL, BLUE, GOLD, SEATS[0], hex(0x9e54be), hex(0x36cdb4)][k % 6],
                    );
                }
                wheel.disc(0., 0., 0.107, WHITE);
            }
            if at == Square::Tax {
                tile.rect(-0.34, -0.61, 0.64, 0.67, hex(0xb2897c));
                tile.rect(-0.37, -0.64, 0.64, 0.67, CREAM);
                for n in 0..4 {
                    tile.rect(-0.28, -0.51 + n as f32 * 0.115, 0.40, 0.045, hex(0x76635f));
                }
                tile.disc(0.10, -0.15, 0.102, CORAL);
            }
            if b.is_some_and(|g| !g.over() && g.roll().is_some() && g.players()[g.turn()].at == i) {
                tile.rect(-half + 0.02, -0.72, w - 0.04, 1.44, alpha(GOLD, 0.38));
                tile.rect(-half + 0.02, -0.72, w - 0.04, 0.10, WHITE);
            }
            if pick == Some(i) {
                let glow = 0.55 + 0.15 * (t * 5.).sin();
                let ring = hex(0x3fd0ff);
                tile.rect(-half + 0.02, -0.72, w - 0.04, 1.44, alpha(ring, glow));
                for (y, h) in [(-0.72, 0.12), (0.60, 0.12)] {
                    tile.rect(-half + 0.02, y, w - 0.04, h, WHITE);
                }
                for x in [-half + 0.02, half - 0.14] {
                    tile.rect(x, -0.72, 0.12, 1.44, WHITE);
                }
            }
            if b.and_then(Game::festival).is_some_and(|(f, _)| f == i) {
                for (k, x) in [-0.30f32, 0., 0.30].into_iter().enumerate() {
                    let sway = (t * 2.2 + k as f32).sin() * 0.03;
                    tile.seg(x, -0.73, x + sway, -0.58, 0.02, INK);
                    tile.ellipse(x + sway, -0.50, 0.09, 0.11, [CORAL, GOLD, hex(0xfb8ba3)][k]);
                    tile.rect(x + sway - 0.05, -0.62, 0.10, 0.03, hex(0x8c3b28));
                }
            }
            if i % 8 == 0 || length < 16. {
                continue;
            }
            let special = matches!(at, Square::Tax | Square::Chance);
            let label = city(i);
            let font = size::CAPTION * crate::kit::field_k();
            let max = length * 0.92;
            let angle = if (i / 8) % 2 == 0 { angle } else { -angle };
            let pos = tile.p(0., if special { 0.408 } else { -0.14 });
            if common::text_width(label, font) <= max {
                common::angled_label(label, pos, font, angle, INK);
            } else if !special {
                let mut words = label.split_whitespace();
                let first = words.next().unwrap_or_default();
                let next = words.next();
                if let Some(second) = next.filter(|s| {
                    common::text_width(s, font) <= max
                        && common::text_width(first, font) <= max
                        && length > 33.
                }) {
                    let normal = Vec2::from_angle(angle).perp() * font * 0.52;
                    common::angled_label(first, pos - normal, font, angle, INK);
                    common::angled_label(second, pos + normal, font, angle, INK);
                } else {
                    let mut letters = first.chars();
                    let mut short = String::from(letters.next().unwrap_or_default());
                    if let Some(second) = next {
                        short.extend(second.chars().take(1));
                    } else if length >= 28. {
                        short.extend(letters.take(2));
                    } else {
                        short.extend(
                            letters
                                .clone()
                                .find(|ch| !"aeiou".contains(*ch))
                                .or_else(|| letters.next()),
                        );
                    }
                    while short.len() > 1 && common::text_width(&short, font) > max {
                        short.pop();
                    }
                    common::angled_label(&short, pos, font, angle, INK);
                }
            }
        }
        let k = self.size() / 406.;
        for i in [8, 16, 24, 0] {
            let tile = self.tile(i);
            let f = Frame::new(tile.o, 0., k * 1.04);
            match i {
                8 => pieces::island(f),
                16 => pieces::fair(f, t),
                24 => pieces::airport(f),
                _ => {
                    tile.seg(-0.40, -0.26, 0.32, -0.26, 0.16, CORAL);
                    tile.tri((0.11, -0.61), (0.61, -0.26), (0.11, 0.10), CORAL);
                }
            }
            let font = size::CAPTION * crate::kit::field_k();
            let title = city(i);
            if self.rx > 212. && common::text_width(title, font) <= self.rx * 0.21 {
                common::text_pop(title, f.o.x, f.o.y + 18. * k, font, WHITE);
            }
        }
        for i in [3, 13, 25] {
            let f = Frame::new(self.tile(i).p(-0.46, 0.66), 0., k);
            f.capsule(0., 0., 0., -29., 1.8, CREAM);
            f.quad(
                (0., -29.),
                (18., -25. + (t * 3.).sin()),
                (15., -16.),
                (0., -19.),
                hex(0xf38a2e),
            );
            f.star(6., -23., 3.6, 1.8, 5, 0., CREAM);
        }
    }

    fn buildings(self, b: Option<&Game>) {
        let k = self.size() / 405.;
        for i in 0..quays::STOPS {
            let owner = if let Some(g) = b {
                g.plots()[i].owner.map(|s| (s, g.plots()[i].level))
            } else {
                match i {
                    2 | 6 | 21 => Some((0, 2)),
                    3 | 17 | 25 => Some((2, 1)),
                    11 | 23 | 29 => Some((1, 3)),
                    _ => None,
                }
            };
            if let Some((s, level)) = owner {
                pieces::house(Frame::new(self.tile(i).p(0., 0.46), 0., k), level, SEATS[s]);
            }
        }
    }

    fn tokens(self, b: &Game, g: &LanternQuays, t: f32) {
        let k = self.size() / 406.;
        let moving = g.last.filter(|r| g.moving > 0. && r.action.roll());
        let mut spots = [(Vec2::ZERO, 0., 0., 0usize); QUAYS_SEATS];
        let mut n = 0;
        for s in b.seats() {
            let mut at = b.players()[s].at;
            let mut step = 0.;
            let mut p = self.center(at);
            let mut jump = 0.;
            if let Some(r) = moving.filter(|r| r.seat == s && !calm()) {
                let steps = (quays::STOPS + at - r.from) % quays::STOPS;
                let travel = clampf(1. - g.moving / (WALK - DICE), 0., 1.) * steps as f32;
                at = (r.from + travel as usize) % quays::STOPS;
                p = self
                    .center(at)
                    .lerp(self.center((at + 1) % quays::STOPS), travel.fract());
                jump = (travel.fract() * TAU * 0.5).sin() * 11.;
                step = (travel * TAU * 0.5).sin();
            }
            let position = |j: usize| {
                moving
                    .filter(|r| r.seat == j && g.moving > WALK - DICE && !calm())
                    .map_or(b.players()[j].at, |r| r.from)
            };
            let stack = b.seats().filter(|&j| position(j) == at).count();
            let rank = b.seats().filter(|&j| j < s && position(j) == at).count();
            let (dx, dy) = if stack > 1 {
                let col = rank as f32 - (stack as f32 - 1.) * 0.5;
                (col * 27., -5. - col.abs() * 6.)
            } else {
                (0., if at.is_multiple_of(8) { -4. } else { 2. })
            };
            p += vec2(dx, dy) * k;
            let scale = k * if stack > 1 { 0.87 } else { 0.91 };
            spots[n] = (p, step, jump, s);
            n += 1;
            let shadow = Frame::new(p, 0., scale);
            shadow.ellipse(0., 0., 15., 5., alpha(INK, 0.32));
            if !b.over() && s == b.turn() {
                shadow.ellipse(0., 0., 15., 5., GOLD);
            }
        }
        spots[..n].sort_unstable_by(|a, b| a.0.y.total_cmp(&b.0.y));
        for &(p, step, jump, s) in &spots[..n] {
            let y = jump + (t * 3. + s as f32).sin() * 0.8;
            let f = Frame::new(p - vec2(0., y * k), 0., k * 0.87);
            pieces::person(f, s, step);
            if s == b.turn() && !b.over() {
                let up = -75. - (t * 4.).sin() * 2.;
                f.tri((-8., up - 9.), (8., up - 9.), (0., up + 2.), WHITE);
                f.tri((-6., up - 8.), (6., up - 8.), (0., up), SEATS[s]);
            }
        }
    }
}

const BLUE: Color = hex(0x218ad0);

pub(super) fn board(g: &LanternQuays, b: &Game) {
    let t = if calm() { 0. } else { g.clock };
    let m = Board::new(g.size);
    m.base(t);
    let pick = b
        .roll()
        .and_then(|_| g.picked(b))
        .map(|c| usize::from(c - quays::HOST) % quays::STOPS);
    m.spaces(Some(b), pick, t);
    m.buildings(Some(b));
    m.tokens(b, g, t);
    if let Some(at) = pick {
        let k = m.size() / 406.;
        let bob = (t * 4.).sin() * 4.;
        let f = Frame::new(m.center(at) - vec2(0., (46. + bob) * k), 0., k);
        f.tri((-13., -14.), (13., -14.), (0., 6.), WHITE);
        f.tri((-9., -11.), (9., -11.), (0., 2.), hex(0x3fd0ff));
    }
}

pub(super) fn miniature(r: Rect, t: f32) {
    let rx = (r.w * 0.47).min(r.h * 0.80);
    let m = Board {
        o: r.center(),
        rx,
        ry: rx * 0.55,
    };
    let t = if calm() { 0. } else { t };
    m.base(t);
    m.spaces(None, None, t);
    m.buildings(None);
    for (s, i) in [0, 9, 20, 29].into_iter().enumerate() {
        pieces::person(Frame::new(m.center(i), 0., rx / 425.), s, 0.);
    }
    for s in [-1., 1.] {
        pieces::die(
            Frame::new(
                m.o + vec2(s * rx * 0.12, -rx * 0.03),
                0.21 * s + (t * 1.4).sin() * 0.06,
                rx / 189.,
            ),
            if s > 0. { 5 } else { 3 },
        );
    }
}

pub(super) fn preview(w: f32, h: f32, t: f32) {
    sky(vec2(w, h), t);
    miniature(Rect::new(0., 0., w, h), t);
}
