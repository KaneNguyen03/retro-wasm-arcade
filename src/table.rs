//! The card table both card games stand on (Bàn Êm): a felt with rounded
//! corners, a quiet bumper round its edge and a soft shadow under it, the
//! cloth lit from a little above its middle. Built as one mesh per size and
//! colour, kept, and drawn in one call.

use crate::art::{self, mix};
use crate::theme::{self, Palette};
use macroquad::prelude::*;
use std::cell::RefCell;

const RIM: usize = 96;
const BUMPER: f32 = 6.0;
const LIGHT: f32 = 0.18;
const RINGS: [f32; 2] = [0.45, 0.80];
const SHADOW: [(f32, f32, f32); 3] = [(6.0, 2.0, 0.25), (10.0, 6.0, 0.15), (16.0, 10.0, 0.08)];
const KEPT: usize = 4;

type Key = ([f32; 4], bool, [u8; 8]);
type Mesh = (Key, Vec<Vertex>, Vec<u16>);

thread_local! {
    static MESHES: RefCell<Vec<Mesh>> = const { RefCell::new(Vec::new()) };
}

/// The felt's corner radii (top, bottom) for a table `r`: in portrait the
/// far corners round and the near ones tight; otherwise all alike.
pub fn radii(r: Rect, portrait: bool) -> (f32, f32) {
    let cap = r.w.min(r.h) / 2.0;
    if portrait {
        (96.0f32.min(cap), 28.0f32.min(cap))
    } else {
        let c = (0.30 * r.h).min(160.0).min(cap);
        (c, c)
    }
}

/// Draws the table `r` (the felt with its bumper, in the current
/// coordinates) in the colours of `p`.
pub fn felt(r: Rect, portrait: bool, p: &Palette) {
    let key: Key = ([r.x, r.y, r.w, r.h], portrait, colour_key(p.felt_c, p.felt_e));
    MESHES.with(|m| {
        let mut m = m.borrow_mut();
        let i = match m.iter().position(|e| e.0 == key) {
            Some(i) => i,
            None => {
                if m.len() == KEPT {
                    m.remove(0);
                }
                let (vs, is) = build(r, portrait, p);
                m.push((key, vs, is));
                m.len() - 1
            }
        };
        art::mesh(&m[i].1, &m[i].2);
    });
}

fn colour_key(a: Color, b: Color) -> [u8; 8] {
    let (a, b) = (<[u8; 4]>::from(a), <[u8; 4]>::from(b));
    [a[0], a[1], a[2], a[3], b[0], b[1], b[2], b[3]]
}

fn inset(r: Rect, by: f32) -> Rect {
    Rect::new(r.x + by, r.y + by, r.w - 2.0 * by, r.h - 2.0 * by)
}

fn vert(p: Vec2, c: Color) -> Vertex {
    Vertex::new(p.x, p.y, 0.0, 0.0, 0.0, c)
}

fn outline(r: Rect, top: f32, bottom: f32) -> [Vec2; RIM] {
    let arc = |rad: f32| if rad < 0.5 { 1 } else { ((rad * std::f32::consts::FRAC_PI_2 / 6.0).round() as usize + 1).clamp(3, 16) };
    let corners = [
        (vec2(r.right() - top, r.y + top), top, -90.0f32),
        (vec2(r.right() - bottom, r.bottom() - bottom), bottom, 0.0),
        (vec2(r.x + bottom, r.bottom() - bottom), bottom, 90.0),
        (vec2(r.x + top, r.y + top), top, 180.0),
    ];
    let edges = [r.w - 2.0 * top, r.h - top - bottom, r.w - 2.0 * bottom, r.h - top - bottom].map(|l| l.max(0.0));
    let fixed: usize = corners.iter().map(|c| arc(c.1)).sum();
    let spare = RIM - fixed;
    let total: f32 = edges.iter().sum::<f32>().max(1.0);
    let mut per = edges.map(|l| (spare as f32 * l / total).floor() as usize);
    let mut left = spare - per.iter().sum::<usize>();
    while left > 0 {
        let i = (0..4).max_by(|&a, &b| (edges[a] / (per[a] + 1) as f32).total_cmp(&(edges[b] / (per[b] + 1) as f32))).unwrap_or(0);
        per[i] += 1;
        left -= 1;
    }
    let mut out = [Vec2::ZERO; RIM];
    let mut n = 0;
    let mut from = vec2(r.x + top, r.y);
    for (i, &(c, rad, a0)) in corners.iter().enumerate() {
        let m = arc(rad);
        let start = c + Vec2::from_angle(a0.to_radians()) * rad;
        for k in 1..=per[i] {
            out[n] = from.lerp(start, k as f32 / (per[i] + 1) as f32);
            n += 1;
        }
        for k in 0..m {
            let a = (a0 + 90.0 * if m > 1 { k as f32 / (m - 1) as f32 } else { 0.5 }).to_radians();
            out[n] = c + Vec2::from_angle(a) * rad;
            n += 1;
        }
        from = out[n - 1];
    }
    debug_assert_eq!(n, RIM);
    out
}

fn fill(vs: &mut Vec<Vertex>, is: &mut Vec<u16>, centre: Vec2, pts: &[Vec2; RIM], c: Color) {
    let base = vs.len() as u16;
    vs.push(vert(centre, c));
    vs.extend(pts.iter().map(|&p| vert(p, c)));
    for i in 0..RIM as u16 {
        is.extend([base, base + 1 + i, base + 1 + (i + 1) % RIM as u16]);
    }
}

fn band(is: &mut Vec<u16>, a: u16, b: u16) {
    for i in 0..RIM as u16 {
        let j = (i + 1) % RIM as u16;
        is.extend([a + i, b + i, b + j, a + i, b + j, a + j]);
    }
}

fn build(r: Rect, portrait: bool, p: &Palette) -> (Vec<Vertex>, Vec<u16>) {
    let (top, bottom) = radii(r, portrait);
    let mut vs = Vec::with_capacity(1100);
    let mut is = Vec::with_capacity(3800);
    let mid = r.center();
    for (drop, grow, a) in SHADOW {
        let s = Rect::new(r.x - grow, r.y - grow + drop, r.w + 2.0 * grow, r.h + 2.0 * grow);
        fill(&mut vs, &mut is, s.center(), &outline(s, top + grow, bottom + grow), Color::new(0.0, 0.0, 0.0, a));
    }
    let at = |by: f32| outline(inset(r, by), (top - by).max(0.0), (bottom - by).max(0.0));
    fill(&mut vs, &mut is, mid, &at(0.0), theme::BUMPER_EDGE);
    fill(&mut vs, &mut is, mid, &at(1.0), p.bumper);
    fill(&mut vs, &mut is, mid, &at(BUMPER - 1.5), p.bumper_hi);

    let cloth = inset(r, BUMPER);
    let light = vec2(cloth.center().x, cloth.center().y - LIGHT * cloth.h);
    let half = vec2(cloth.w, cloth.h) / 2.0;
    let shade = |q: Vec2| vert(q, mix(p.felt_c, p.felt_e, ((q - light) / half).length()));
    let edge = at(BUMPER);
    let base = vs.len() as u16;
    vs.push(shade(light));
    for t in RINGS.into_iter().chain([1.0]) {
        vs.extend(edge.iter().map(|&q| shade(light.lerp(q, t))));
    }
    for i in 0..RIM as u16 {
        is.extend([base, base + 1 + i, base + 1 + (i + 1) % RIM as u16]);
    }
    let ring = |k: u16| base + 1 + k * RIM as u16;
    band(&mut is, ring(0), ring(1));
    band(&mut is, ring(1), ring(2));

    let line = Color::new(1.0, 1.0, 1.0, 0.04);
    let a = vs.len() as u16;
    vs.extend(at(12.0).iter().map(|&q| vert(q, line)));
    let b = vs.len() as u16;
    vs.extend(at(13.0).iter().map(|&q| vert(q, line)));
    band(&mut is, a, b);
    (vs, is)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_outline_goes_round_the_rectangle() {
        for (r, portrait) in [(Rect::new(8.0, 24.0, 404.0, 532.0), true), (Rect::new(70.0, 8.0, 860.0, 428.0), false), (Rect::new(10.0, 15.0, 300.0, 150.0), false)] {
            let (top, bottom) = radii(r, portrait);
            let pts = outline(r, top, bottom);
            let mut turn = 0.0;
            for i in 0..RIM {
                let (a, b, c) = (pts[i], pts[(i + 1) % RIM], pts[(i + 2) % RIM]);
                assert!(a.x >= r.x - 0.01 && a.x <= r.right() + 0.01 && a.y >= r.y - 0.01 && a.y <= r.bottom() + 0.01, "{a} outside {r:?}");
                assert!(a.distance(b) > 0.01, "points {i} and {} meet", i + 1);
                let cross = (b - a).perp_dot(c - b);
                assert!(cross >= -0.01, "the outline turns back at {i}: it must stay convex for a fan");
                turn += cross.atan2((b - a).dot(c - b));
            }
            assert!((turn - std::f32::consts::TAU).abs() < 0.01, "one turn round, not {turn}");
            assert!(pts.iter().any(|p| (p.y - r.y).abs() < 0.01) && pts.iter().any(|p| (p.y - r.bottom()).abs() < 0.01));
            assert!(pts.iter().any(|p| (p.x - r.x).abs() < 0.01) && pts.iter().any(|p| (p.x - r.right()).abs() < 0.01));
        }
    }

    #[test]
    fn the_cloth_is_lit_above_its_middle_and_darkest_at_the_corners() {
        let p = theme::pal(false, false);
        let r = Rect::new(8.0, 24.0, 404.0, 532.0);
        let (vs, is) = build(r, true, p);
        assert!(vs.len() < u16::MAX as usize && is.iter().all(|&i| (i as usize) < vs.len()));
        assert_eq!(is.len() % 3, 0);
        let lit = vs.iter().find(|v| v.color == <[u8; 4]>::from(p.felt_c)).expect("the light's vertex");
        assert!(lit.position.y < r.center().y, "the light sits above the middle");
        let edge = <[u8; 4]>::from(p.felt_e);
        let corner = vs.iter().filter(|v| v.position.y > r.bottom() - 40.0 && v.position.x < r.x + 30.0 && v.color[3] == 255).any(|v| v.color == edge);
        assert!(corner);
    }
}
