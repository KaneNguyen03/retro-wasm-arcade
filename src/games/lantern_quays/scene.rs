use super::*;
use crate::art::{self, hex, mix, Frame};
use crate::common::{alpha, calm, clampf};
use crate::ui::size;
use motion::Beat;
use std::f32::consts::{PI, TAU};

mod effects;
mod harbor;
mod motion;

type Now = Option<(Receipt, Beat)>;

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
const SAND: Color = hex(0xffe3a3);
const SEA: Color = hex(0x25b7cf);

fn far(i: usize) -> bool {
    matches!(i / 8, 1 | 2)
}

pub(super) fn city(at: usize) -> &'static str {
    const SIDES: [[S; 8]; 4] = [
        [S::QHue, S::QHue, S::QHoiAn, S::QDaLat, S::QHaNoi, S::QHaNoi, S::QSaPa, S::QHaLong],
        [S::QBali, S::QBali, S::QBali, S::QManila, S::QCoast, S::QCoast, S::QKobe, S::QTokyo],
        [S::QLyon, S::QLyon, S::QParis, S::QNice, S::QPisa, S::QPisa, S::QRome, S::QMilan],
        [S::QLima, S::QLima, S::QRio, S::QCusco, S::QMiami, S::QMiami, S::QMiami, S::QBoston],
    ];
    tr(match quays::square(at) {
        Square::Start => S::QOrigin,
        Square::Isle => S::QIsle,
        Square::Festival => S::QFair,
        Square::Airport => S::QAirport,
        Square::Chance => S::QChance,
        Square::Tax => S::QTax,
        Square::City(_) | Square::Beach => SIDES[at / 8 % 4][at % 8],
    })
}

fn short(name: &str, fits: impl Fn(&str) -> bool) -> Option<String> {
    let code = |n: usize| -> String {
        if name.contains(' ') {
            name.split_whitespace().filter_map(|w| w.chars().next()).collect()
        } else {
            name.chars().take(n).collect()
        }
    };
    [3, 2].map(code).into_iter().find(|s| fits(s))
}

fn emblem(f: Frame, d: usize) {
    let c = mix(DISTRICTS[d], INK, 0.62);
    match d {
        0 => f.disc(0., 0., 5., c),
        1 => f.star(0., 0., 7., 3., 5, -PI * 0.5, c),
        2 => f.tri((-6.4, 4.6), (6.4, 4.6), (0., -6.4), c),
        3 => f.rrect(-4.6, -4.6, 9.2, 9.2, 1., c),
        4 => f.ring(0., 0., 5.6, 2.6, c),
        5 => f.star(0., 0., 7.4, 2.8, 4, 0., c),
        6 => f.half(0., 3., 6.8, 8., true, c),
        _ => f.quad((0., -7.), (5.6, 0.), (0., 7.), (-5.6, 0.), c),
    }
}

pub(super) fn sky(size: Vec2, t: f32) {
    let (w, h) = (size.x, size.y);
    let shore = h * 0.27;
    art::vgrad(0., 0., w, shore, hex(0x2c2450), hex(0xa9607a));
    art::vgrad(0., shore, w, h - shore, hex(0x2d6f8c), hex(0x123455));
    let moon = vec2(w * 0.5, shore * 0.62);
    art::glow(moon, 46., alpha(CREAM, 0.28));
    art::disc(moon, 13., hex(0xffedc4));
    art::disc(moon + vec2(4., -3.), 3., hex(0xf2d9a6));
    for i in 0..26 {
        let x = w * (i as f32 + art::hash(i + 610)) / 26.;
        let high = 5. + 13. * art::hash(i + 640);
        art::rect(x, shore - high, w / 20., high, hex(0x47305a));
        if i % 3 == 0 {
            let (a, z) = (x - 3., x + w / 20. + 3.);
            let eave = shore - high;
            Frame::at(Vec2::ZERO).tri(
                (a, eave),
                (z, eave),
                ((a + z) * 0.5, eave - 8.),
                hex(0x553766),
            );
        }
        art::rect(x + 4., shore - high + 4., 2., 2.4, alpha(GOLD, 0.8));
        let wave = if calm() { 0.6 } else { 0.5 + 0.3 * (t * 1.8 + i as f32).sin() };
        art::rect(x + 2., shore + 2., 6., 9., alpha(GOLD, 0.26 * wave));
    }
    for i in 0..34 {
        let y = shore + 14. + (h - shore) * art::hash(i + 660);
        let sway = if calm() { 0. } else { (t * 0.7 + i as f32).sin() * 9. };
        let x = w * art::hash(i + 700) + sway;
        let wide = 8. + 18. * (y - shore) / h;
        art::capsule(vec2(x - wide, y), vec2(x + wide, y), 1.4, alpha(hex(0x8fdbe4), 0.2));
    }
    for i in 0..14 {
        let v = art::hash(i + 200);
        let x = art::hash(i + 19) * w;
        let y = v * shore * 0.8;
        let f = Frame::new(vec2(x, y), v * 0.5, 0.45 + art::hash(i + 36));
        let c = alpha(CREAM, 0.3 + 0.3 * v);
        f.star(0., 0., 3. + 4. * v, 1.2, 4, 0., c);
    }
    for i in 0..7 {
        let v = art::hash(i + 71);
        let drift = if calm() { 0. } else { t * (5. + 4. * v) };
        let y = h * 1.1 - (drift + art::hash(i + 88) * h * 1.2).rem_euclid(h * 1.2);
        let sway = if calm() { 0. } else { (t * 0.6 + i as f32).sin() * 6. };
        let f = Frame::new(vec2(art::hash(i + 53) * w + sway, y), 0., 0.5 + 0.5 * v);
        f.glow(0., 0., 24., alpha(GOLD, 0.3));
        f.ellipse(0., 0., 6., 7., alpha(hex(0xffa552), 0.75));
        f.ellipse(0., 1., 3., 4.6, alpha(CREAM, 0.7));
        f.rect(-3., -8., 6., 1.6, alpha(INK, 0.5));
        f.rect(-3., 6.4, 6., 1.6, alpha(INK, 0.5));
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
            let top = (w * 0.142 + 3.).max(62.);
            let low = h - 266. - (w * 0.155).max(54.);
            let ry = (rx * 0.77).min((low - top) * 0.5);
            Self {
                o: vec2(w * 0.5, (h * 0.42).min(low - ry).max(top + ry)),
                rx,
                ry,
            }
        } else {
            let rx = (w - column(size)) * 0.5 - 6.;
            Self {
                o: vec2(rx + 6., h * 0.53),
                rx,
                ry: (rx * 0.66).min(h * 0.42),
            }
        }
    }
    fn size(self) -> f32 {
        self.rx.min(self.ry * 1.85)
    }
    fn sprite(self) -> f32 {
        let k = self.size() / 406.;
        k * 1.1 + 0.2 * (k / 0.42).min(1.)
    }
    fn rim(self, i: usize, out: f32) -> Vec2 {
        self.tile(i).p(0., -0.74 - out)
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

    fn spaces(self, b: Option<&Game>, pick: Option<usize>, now: Now, t: f32) {
        let length = self.frame().ax.length();
        let angle = self.ry.atan2(self.rx);
        for i in 0..quays::STOPS {
            let tile = self.tile(i);
            let w = if i % 8 == 0 { 1.50 } else { 1.0 };
            let at = quays::square(i);
            let owner = match b {
                Some(g) => g.plots()[i].owner,
                None => effects::sample(i).map(|(s, _)| s),
            };
            let color = match at {
                Square::City(d) => DISTRICTS[d],
                Square::Beach => SAND,
                Square::Start => hex(0xffbe5d),
                Square::Isle => hex(0x50d6d4),
                Square::Airport => hex(0x72bbf7),
                Square::Festival => hex(0xfb8ba3),
                Square::Chance => [hex(0xc9a7ff), hex(0x8fdcff), hex(0xffcf5c), hex(0x8ee6b4)][i / 8],
                Square::Tax => hex(0xb5b6d3),
            };
            let face = mix(color, WHITE, if i % 8 == 0 { 0.38 } else { 0.52 });
            let half = w * 0.5;
            let corner = i % 8 == 0;
            let round = if corner { 0.45 } else { 0.03 };
            tile.rrect(-half + 0.010, -0.740, w - 0.020, 1.480, round, WHITE);
            tile.rrect_v(
                -half + 0.025,
                -0.717,
                w - 0.05,
                1.435,
                round,
                face,
                mix(face, WHITE, 0.44),
            );
            if let Square::City(_) = at {
                tile.rect(-0.48, -0.73, 0.96, 0.145, color);
                self.band(i, owner, now, hex(0xfff8f2));
                tile.rect(-0.28, 0.43, 0.56, 0.07, alpha(color, 0.5));
            }
            if at == Square::Beach {
                self.shore(i, t);
                self.band(i, owner, now, SAND);
                tile.rect(-0.48, -0.72, 0.05, 1.44, SEA);
                tile.rect(0.43, -0.72, 0.05, 1.44, SEA);
                tile.rect(-0.48, 0.66, 0.96, 0.06, SEA);
            }
            if let Square::Chance = at {
                let (y, k) = if corner { (0., 1.45) } else { (-0.25, 1.) };
                let wheel = tile.sub(0., y, t * 0.65 + effects::spin(i, now), k, k);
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
            let rolling = matches!(now, Some((_, Beat::Dice(_) | Beat::Go(_))));
            if b.is_some_and(|g| {
                !g.over() && !rolling && g.roll().is_some() && g.players()[g.turn()].at == i
            }) {
                effects::wash(tile, half, alpha(GOLD, 0.38));
            }
            self.trail(i, now);
            if b.is_some_and(|g| g.winning(i)) {
                let glow = 0.13 + 0.08 * (t * 4. - i as f32 * 0.5).sin();
                effects::wash(tile, half, alpha(GOLD, glow));
                effects::outline(tile, half, WHITE);
            }
            if pick == Some(i) {
                let glow = 0.55 + 0.15 * (t * 5.).sin();
                let ring = hex(0x3fd0ff);
                effects::wash(tile, half, alpha(ring, glow));
                effects::outline(tile, half, WHITE);
            }
            if i % 8 == 0 || length < 16. {
                continue;
            }
            let special = !matches!(at, Square::City(_) | Square::Beach);
            let label = city(i);
            let font = size::CAPTION * crate::kit::field_k();
            let max = length * 0.97;
            let coded = common::text_width("HN", font) <= length * 0.86;
            let angle = if (i / 8) % 2 == 0 { angle } else { -angle };
            let pos = tile.p(
                0.,
                if special {
                    0.408
                } else if far(i) {
                    -0.25
                } else {
                    -0.14
                },
            );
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
                    let code = short(label, |s| common::text_width(s, font) <= length * 0.86)
                        .filter(|_| coded);
                    if let Some(code) = code {
                        common::angled_label(&code, pos, font, angle, INK);
                    } else if let Square::City(d) = at {
                        emblem(Frame::new(pos, 0., self.sprite().max(0.8)), d);
                    }
                }
            }
        }
        let k = self.size() / 406.;
        for d in 0..=quays::STOPS / 2 {
            self.landmark(16 - d, k, t);
            if d % 16 != 0 {
                self.landmark(16 + d, k, t);
            }
        }
    }

    fn landmark(self, i: usize, k: f32, t: f32) {
        let tile = self.tile(i);
        let corner = i.is_multiple_of(8);
        let f = if corner {
            Frame::new(tile.o, 0., k * 1.04)
        } else {
            Frame::new(tile.p(0., -0.12), 0., k * 0.84)
        };
        match quays::square(i) {
            Square::Isle => pieces::island(f, t),
            Square::Festival => pieces::fair(f, t),
            Square::Airport => pieces::airport(f, t),
            Square::Start => {
                let x = (t * 2.4).sin() * 0.045;
                tile.seg(x - 0.40, -0.23, x + 0.32, -0.23, 0.16, alpha(INK, 0.25));
                tile.seg(x - 0.40, -0.26, x + 0.32, -0.26, 0.16, CORAL);
                tile.tri((x + 0.11, -0.61), (x + 0.61, -0.26), (x + 0.11, 0.10), CORAL);
            }
            _ => {}
        }
        if i == 0 {
            let font = size::CAPTION * crate::kit::field_k();
            let title = city(i);
            if self.rx > 212. && common::text_width(title, font) <= self.rx * 0.21 {
                common::text_pop(title, f.o.x, f.o.y + 35. * k, font, WHITE);
            }
        }
    }
}

const BLUE: Color = hex(0x218ad0);

pub(super) fn board(g: &LanternQuays, b: &Game) {
    let t = if calm() { 0. } else { g.clock };
    let now = g
        .last
        .filter(|_| g.moving > 0. && !calm())
        .map(|r| (r, motion::beat(r, g.moving)));
    let m = Board::new(g.size);
    m.base(t);
    let pick = b
        .roll()
        .and_then(|_| g.picked(b))
        .map(|c| usize::from(c - quays::HOST) % quays::STOPS);
    m.spaces(Some(b), pick, now, t);
    m.festival(b, now, t);
    m.buildings(Some(b), now, t);
    m.errands(b, now, t);
    m.tokens(b, now, t);
    if let Some(at) = pick {
        let k = m.size() / 406.;
        let bob = (t * 4.).sin() * 4.;
        let f = Frame::new(m.center(at) - vec2(0., (46. + bob) * k), 0., k);
        f.tri((-13., -14.), (13., -14.), (0., 6.), WHITE);
        f.tri((-9., -11.), (9., -11.), (0., 2.), hex(0x3fd0ff));
    }
    m.payments(b, now);
    if b.over() && !calm() {
        effects::confetti(g.size, t);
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
    m.spaces(None, None, None, t);
    m.buildings(None, None, t);
    m.stroll(t);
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
    m.excursion(t);
}

pub(super) fn preview(w: f32, h: f32, t: f32) {
    sky(vec2(w, h), t);
    miniature(Rect::new(0., 0., w, h), t);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_narrow_square_shows_a_code_of_two_letters_or_more() {
        let room = |n: usize| move |s: &str| s.chars().count() <= n;
        assert_eq!(short("Đà Lạt", room(2)).as_deref(), Some("ĐL"));
        assert_eq!(short("Huế", room(2)).as_deref(), Some("Hu"));
        assert_eq!(short("Boston", room(5)).as_deref(), Some("Bos"));
        assert_eq!(short("Lima", room(1)), None);
        assert_eq!(short("Sa Pa", room(1)), None);
    }

    #[test]
    fn every_lot_has_a_name_of_its_own() {
        let lots = || (0..quays::STOPS).filter(|&i| quays::price(i) > 0);
        for i in lots() {
            assert!(lots().all(|j| i == j || city(i) != city(j)), "{i} {}", city(i));
        }
        assert_eq!(city(13), tr(S::QCoast));
    }

    #[test]
    fn the_board_keeps_clear_of_the_cards_at_every_size() {
        for (w, h) in [
            (312., 532.), (312., 760.), (354., 650.), (500., 532.), (500., 680.), (520., 1000.),
            (590., 310.), (660., 340.), (900., 310.), (1150., 640.), (1300., 640.), (760., 740.),
        ] {
            let m = Board::new(vec2(w, h));
            assert!(m.ry > 55. && m.rx > 100., "{w}x{h}: {} {}", m.rx, m.ry);
            assert!(m.o.y - m.ry >= 0. && m.o.y + m.ry <= h, "{w}x{h}");
            assert!(m.o.x - m.rx >= 0., "{w}x{h}");
            let edge = if h > w { w } else { w - column(vec2(w, h)) };
            assert!(m.o.x + m.rx <= edge, "{w}x{h}");
            let mut g = LanternQuays::new();
            g.size = vec2(w, h);
            for s in 0..QUAYS_SEATS {
                let card = g.seat_card(s);
                let near = m.o.clamp(card.point(), card.point() + card.size()) - m.o;
                let gap = near.x.abs() / m.rx + near.y.abs() / m.ry;
                assert!(gap >= 1., "{w}x{h} seat {s}: {card:?} {gap}");
            }
        }
    }
}
