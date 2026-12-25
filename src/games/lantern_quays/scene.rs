use super::*;
use crate::art::{self, hex, mix, Frame};
use crate::common::{alpha, calm, clampf};
use crate::ui::size;
use motion::Beat;
use pieces::Kind;
use std::f32::consts::{PI, TAU};

mod effects;
mod harbor;
mod motion;
mod stage;

use harbor::{backdrop, View};
use solid::{Cam, Paint, Place};
use stage::STEP;
pub(super) use stage::Stage;

type Now = Option<(Receipt, Beat)>;

pub(super) const GOLD: Color = hex(0xffbf32);
pub(super) const CORAL: Color = hex(0xef6344);
pub(super) const CREAM: Color = hex(0xfff4d4);
pub(super) const INK: Color = hex(0x14283a);
pub(super) const SEATS: [Color; 4] = [hex(0x269561), hex(0xd83e70), hex(0x2476c7), hex(0xed9919)];
const DISTRICTS: [Color; 8] = [
    hex(0xef9970),
    hex(0xf28293),
    hex(0x50c3c5),
    hex(0x9dcc52),
    hex(0xad95dc),
    hex(0xf2bf39),
    hex(0x699fe3),
    hex(0xdc739b),
];
pub(super) const LEAF: Color = hex(0x73c068);
pub(super) const WOOD: Color = hex(0xdc9761);
pub(super) const LINE: f32 = 2.3;
const SAND: Color = hex(0xffe3a3);
const SHALLOW: Color = hex(0x50d5d3);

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

pub(super) fn short(at: usize) -> &'static str {
    tr(S::QMapCodes).split_ascii_whitespace().nth(at).unwrap_or_default()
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
    fn cam(self) -> Cam {
        let s = self.rx * 0.1 * std::f32::consts::SQRT_2;
        Cam::corner(self.o, s, self.ry / self.rx, clampf(self.size() / 170., 1.3, 2.8))
    }
    fn high(self) -> f32 {
        let rise = self.ry / self.rx;
        self.rx * 0.1414 * (1. - rise * rise).sqrt()
    }
    fn unit(self) -> f32 {
        self.sprite() * 0.8 / (self.rx * 0.1414)
    }
    fn on(self, i: usize, x: f32, y: f32) -> Vec3 {
        let flat = Self {
            o: Vec2::ZERO,
            rx: 10.,
            ry: 10.,
        };
        let p = flat.tile(i).p(x, y);
        vec3((p.x - p.y) * 0.5, 0., (p.x + p.y) * 0.5)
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

    fn spaces(self, b: &Game, pick: Option<usize>, now: Now, t: f32) {
        let length = self.frame().ax.length();
        let angle = self.ry.atan2(self.rx);
        let gap = clampf(0.9 / length, 0.02, 0.05);
        for i in 0..quays::STOPS {
            let tile = self.tile(i);
            let corner = i % 8 == 0;
            let w = if corner { 1.50 } else { 1.0 };
            let at = quays::square(i);
            let owner = b.plots()[i].owner;
            let half = w * 0.5;
            let face = match at {
                Square::Start => mix(GOLD, CREAM, 0.35),
                Square::Isle => mix(SHALLOW, CREAM, 0.35),
                Square::Beach => mix(SAND, CREAM, 0.4),
                _ => CREAM,
            };
            if corner {
                tile.disc(0., 0., 0.9, face);
            } else {
                tile.rect(-half + gap, -0.75 + gap, w - gap * 2., 1.5 - gap * 2., face);
            }
            if let Square::City(d) = at {
                tile.rect(-half + gap, -0.73, w - gap * 2., 0.2, DISTRICTS[d]);
                tile.rect(-half + gap, -0.54, w - gap * 2., gap * 1.6, INK);
                self.band(i, owner, now, CREAM);
            }
            if at == Square::Beach {
                self.shore(i, t);
                self.band(i, owner, now, face);
            }
            let rolling = matches!(now, Some((_, Beat::Dice(_) | Beat::Go(_))));
            if !b.over() && !rolling && b.roll().is_some() && b.players()[b.turn()].at == i {
                effects::wash(tile, half, alpha(GOLD, 0.6));
            }
            self.trail(i, now);
            if b.winning(i) {
                let glow = 0.13 + 0.08 * (t * 4. - i as f32 * 0.5).sin();
                effects::wash(tile, half, alpha(GOLD, glow));
                effects::outline(tile, half, WHITE);
            }
            if matches!(now, Some((r, _)) if r.sold_plots & (1 << i) != 0) {
                effects::outline(tile, half, CORAL);
            }
            if pick == Some(i) {
                let glow = 0.55 + 0.15 * (t * 5.).sin();
                let ring = hex(0x0063aa);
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
                if special && far(i) {
                    0.408
                } else if special {
                    -0.44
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
                    let code = short(i);
                    if coded && common::text_width(code, font) <= length * 0.94 {
                        common::angled_label(code, pos, font, angle, INK);
                    } else if let Square::City(d) = at {
                        emblem(Frame::new(pos, 0., self.sprite().max(0.8)), d);
                    }
                }
            }
        }
    }

    fn landmark(self, paint: &mut Paint, i: usize, now: Now, t: f32) {
        let corner = i.is_multiple_of(8);
        let q = self.unit() * if corner { 0.95 } else { 0.64 };
        let y = if corner { 0. } else if far(i) { -0.2 } else { 0.26 };
        let at = Place::new(self.on(i, 0., y), paint.cam.yaw * 1.5, q);
        match quays::square(i) {
            Square::Isle => pieces::put(paint, Kind::Isle, at, WHITE),
            Square::Festival => pieces::fair(paint, at, t),
            Square::Airport => pieces::airport(paint, at),
            Square::Chance => {
                let turn = Mat3::from_rotation_y(effects::spin(i, now) - 0.1);
                pieces::put(paint, Kind::Chance, at.sub(Vec3::ZERO, turn, Vec3::ONE), GOLD);
            }
            Square::Tax => pieces::put(paint, Kind::Bill, at, WHITE),
            Square::Start => {
                let nudge = (t * 2.4).sin() * 0.05;
                let at = Place::new(self.on(i, nudge, 0.), PI * 0.5, self.unit() * 1.1);
                pieces::put(paint, Kind::Arrow, at, CORAL);
            }
            _ => {}
        }
    }
}

pub(super) fn paint(g: &LanternQuays) {
    let t = if calm() { 0. } else { g.clock };
    let now = g
        .last
        .filter(|_| g.moving > 0. && !calm())
        .map(|r| (r, motion::beat(r, g.moving)));
    if g.near() {
        let mut stage = g.stage();
        let top = if g.board.is_some() { g.seat_card(1).bottom() } else { 0. };
        let mut view = stage.view(if g.tall() { top } else { 0. });
        view.birds = g.board.is_some();
        backdrop(g.size, view, t);
        stage.o.y += (1. - common::drop_in(clampf(g.cut / 0.32, 0., 1.))) * 70. * stage.u;
        stage.draw(g.board.as_ref(), now, t, |s| g.seat_card(s).center());
        return;
    }
    let tall = g.tall();
    let line = g.size.y * if tall { 0.235 } else { 0.3 };
    let wide = if tall { g.size.x } else { g.size.x - column(g.size) };
    let u = (line / if tall { 128. } else { 104. }).min(wide / 290.);
    let view = View {
        cam: harbor::sight(vec2(wide * 0.5, line), u, 900.),
        wide,
        top: 0.,
        boat: false,
        birds: true,
    };
    backdrop(g.size, view, t);
    if let Some(b) = &g.board {
        board(g, b, now, t);
    }
}

fn board(g: &LanternQuays, b: &Game, now: Now, t: f32) {
    let m = Board::new(g.size);
    m.base(b, t);
    let pick = b
        .roll()
        .and_then(|_| g.picked(b))
        .map(|c| usize::from(c - quays::HOST) % quays::STOPS)
        .or(g.inspect);
    m.spaces(b, pick, now, t);
    let mut paint = Paint::new(m.cam(), INK);
    m.buildings(&mut paint, b, now, t);
    for i in 0..quays::STOPS {
        m.landmark(&mut paint, i, now, t);
    }
    m.festival(&mut paint, b, now, t);
    m.errands(&mut paint, b, now, t);
    m.tokens(&mut paint, b, now, t);
    if let Some(at) = pick {
        let q = m.unit();
        let high = 70. * q + 0.2 * (t * 4.).sin();
        let at = Place::new(m.on(at, 0., 0.) + Vec3::Y * high, paint.cam.yaw + (t * 2.).sin() * 0.5, q * 1.8);
        paint.solid(&pieces::model(Kind::Marker), at, GOLD);
    }
    drop(paint);
    m.overlay(b, now, t);
    m.payments(b, now);
    if b.over() && !calm() {
        effects::confetti(g.size, t);
    }
}

pub(super) fn landing(moving: f32, r: Receipt) -> f32 {
    match motion::beat(r, moving) {
        Beat::Dice(_) => r.from as f32,
        Beat::Go(k) if r.at != r.from => r.from as f32 + motion::reach(motion::walk(r.from, r.at, k)),
        _ => r.at as f32,
    }
}

pub(super) fn stroll(t: f32) -> f32 {
    9. + stage::stroll(if calm() { 0. } else { t })
}

pub(super) fn preview(w: f32, h: f32, t: f32) {
    let t = if calm() { 0. } else { t };
    let stage = Stage::card(w, h, stroll(t));
    backdrop(vec2(w, h), stage.view(0.), t);
    stage.draw(None, None, t, |_| Vec2::ZERO);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_lot_has_a_unique_two_letter_code_in_both_languages() {
        use crate::i18n::{set_lang, Lang};
        for lang in [Lang::Vi, Lang::En] {
            set_lang(lang);
            let mut seen = std::collections::HashSet::new();
            for i in (0..quays::STOPS).filter(|&i| quays::price(i) > 0) {
                let code = short(i);
                assert_eq!(code.chars().count(), 2, "{}", city(i));
                assert!(seen.insert(code), "{code}");
            }
        }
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
