use crate::art::{self, hex, mix};
use crate::common::alpha;
use macroquad::prelude::*;
use std::f32::consts::{PI, TAU};

pub(super) const LIGHT: Vec3 = vec3(-0.5, 0.8, 0.33);
pub(super) const TINT: Color = Color::new(0., 0., 0., 0.);
const SHADE: Color = hex(0x4a2440);
const DARK: f32 = 0.14;
const BRIGHT: f32 = 0.78;
const NONE: u16 = u16::MAX;

const SMOOTH: u8 = 1;
const PLAIN: u8 = 2;

pub(super) fn tone(c: Color, lit: f32) -> Color {
    if c.r + c.g < 0.36 {
        c
    } else if lit < DARK {
        Color { a: c.a, ..mix(c, SHADE, 0.36) }
    } else if lit < BRIGHT {
        c
    } else {
        Color { a: c.a, ..mix(c, WHITE, 0.3) }
    }
}

struct Face {
    v: [u16; 4],
    n: Vec3,
    c: Color,
    kind: u8,
}

struct Edge {
    ends: [u16; 2],
    faces: [u16; 2],
    sharp: bool,
}

#[derive(Default)]
pub(super) struct Solid {
    pts: Vec<Vec3>,
    round: Vec<Vec3>,
    faces: Vec<Face>,
    edges: Vec<Edge>,
    pen: f32,
}

pub(super) struct Build {
    out: Solid,
    pub m: Mat4,
    pub plain: bool,
    pub pen: f32,
}

pub(super) fn build(make: &dyn Fn(&mut Build)) -> Solid {
    let mut b = Build {
        out: Solid::default(),
        m: Mat4::IDENTITY,
        plain: false,
        pen: 1.,
    };
    make(&mut b);
    b.finish()
}

pub(super) fn shift(x: f32, y: f32, z: f32) -> Mat4 {
    Mat4::from_translation(vec3(x, y, z))
}

impl Build {
    fn point(&mut self, p: Vec3) -> u16 {
        self.out.pts.push(self.m.transform_point3(p));
        self.out.pts.len() as u16 - 1
    }

    fn face(&mut self, v: [u16; 4], c: Color, smooth: bool) {
        let p = v.map(|i| self.out.pts[usize::from(i)]);
        let n = (p[2] - p[0]).cross(p[3] - p[1]).normalize_or_zero();
        if n == Vec3::ZERO {
            return;
        }
        let kind = u8::from(smooth) * SMOOTH + u8::from(self.plain) * PLAIN;
        self.out.faces.push(Face { v, n, c, kind });
    }

    fn cap(&mut self, ring: &[u16], c: Color) {
        for i in 1..ring.len() - 1 {
            self.face([ring[0], ring[i], ring[i + 1], ring[i + 1]], c, false);
        }
    }

    pub fn plain(&mut self, make: &dyn Fn(&mut Self)) {
        let old = std::mem::replace(&mut self.plain, true);
        make(self);
        self.plain = old;
    }

    pub fn at(&mut self, m: Mat4, make: &dyn Fn(&mut Self)) {
        let old = self.m;
        self.m = old * m;
        make(self);
        self.m = old;
    }

    pub fn prism(&mut self, base: &[(f32, f32)], y: (f32, f32), shrink: f32, side: Color, top: Color) {
        let turn = |i: usize| {
            let (a, b) = (base[i], base[(i + 1) % base.len()]);
            a.0 * b.1 - b.0 * a.1
        };
        let area: f32 = (0..base.len()).map(turn).sum();
        let mut base = base.to_vec();
        if area > 0. {
            base.reverse();
        }
        let low: Vec<u16> = base.iter().map(|p| self.point(vec3(p.0, y.0, p.1))).collect();
        let high: Vec<u16> = base
            .iter()
            .map(|p| self.point(vec3(p.0 * shrink, y.1, p.1 * shrink)))
            .collect();
        for i in 0..base.len() {
            let j = (i + 1) % base.len();
            self.face([low[i], low[j], high[j], high[i]], side, false);
        }
        self.cap(&high, top);
        let under: Vec<u16> = low.into_iter().rev().collect();
        self.cap(&under, side);
    }

    pub fn slab(&mut self, at: Vec3, size: Vec3, side: Color, top: Color) {
        let (x, z) = (size.x * 0.5, size.z * 0.5);
        let base = [(-x, z), (x, z), (x, -z), (-x, -z)];
        self.at(shift(at.x, at.y, at.z), &|b| b.prism(&base, (0., size.y), 1., side, top));
    }

    pub fn cube(&mut self, at: Vec3, size: Vec3, c: Color) {
        self.slab(at, size, c, c);
    }

    /// Extrudes `outline` (x, y) towards the viewer, from `z.0` to `z.1`.
    pub fn sheet(&mut self, outline: &[(f32, f32)], z: (f32, f32), side: Color, front: Color) {
        let flat: Vec<(f32, f32)> = outline.iter().map(|p| (p.0, -p.1)).collect();
        self.at(Mat4::from_rotation_x(PI * 0.5), &|b| b.prism(&flat, z, 1., side, front));
    }

    pub fn lathe(&mut self, profile: &[(f32, f32)], sides: usize, paint: &dyn Fn(usize) -> Color) {
        let mut rings: Vec<Vec<u16>> = profile
            .iter()
            .map(|&(r, y)| {
                if r < 0.01 {
                    let tip = self.point(vec3(0., y, 0.));
                    return vec![tip; sides];
                }
                (0..sides)
                    .map(|i| {
                        let (s, c) = (i as f32 / sides as f32 * TAU).sin_cos();
                        self.point(vec3(s * r, y, c * r))
                    })
                    .collect()
            })
            .collect();
        if profile.len() > 2 && profile[0] == profile[profile.len() - 1] {
            let last = rings.len() - 1;
            rings[last] = rings[0].clone();
        }
        for pair in rings.windows(2) {
            for i in 0..sides {
                let j = (i + 1) % sides;
                self.face([pair[0][i], pair[0][j], pair[1][j], pair[1][i]], paint(i), true);
            }
        }
        if let (Some(first), Some(last)) = (rings.first(), rings.last()) {
            if profile[0].0 > 0.01 && profile[0] != profile[profile.len() - 1] {
                let under: Vec<u16> = first.iter().rev().copied().collect();
                self.cap(&under, paint(0));
                if profile[profile.len() - 1].0 > 0.01 {
                    self.cap(last, paint(0));
                }
            }
        }
    }

    pub fn ball(&mut self, at: Vec3, r: Vec3, c: Color) {
        let rings = if r.max_element() < 5. { 5 } else { 8 };
        let profile: Vec<(f32, f32)> = (0..=rings)
            .map(|i| {
                let (s, c) = (i as f32 / rings as f32 * PI).sin_cos();
                (if i == 0 || i == rings { 0. } else { s }, -c)
            })
            .collect();
        let m = shift(at.x, at.y, at.z) * Mat4::from_scale(r);
        self.at(m, &|b| b.lathe(&profile, rings * 2, &|_| c));
    }

    pub fn tube(&mut self, a: Vec3, z: Vec3, r: (f32, f32), c: Color) {
        let along = z - a;
        let turn = Quat::from_rotation_arc(Vec3::Y, along.normalize_or_zero());
        let m = Mat4::from_rotation_translation(turn, a);
        self.at(m, &|b| b.lathe(&[(r.0, 0.), (r.1, along.length())], 8, &|_| c));
    }

    pub fn hoop(&mut self, big: f32, small: f32, sides: usize, paint: &dyn Fn(usize) -> Color) {
        let profile: Vec<(f32, f32)> = (0..=8)
            .map(|i| {
                let (s, c) = (i as f32 % 8. / 8. * TAU).sin_cos();
                (big + small * c, small * s)
            })
            .collect();
        self.lathe(&profile, sides, paint);
    }

    fn finish(self) -> Solid {
        let mut s = self.out;
        s.pen = self.pen;
        s.round = vec![Vec3::ZERO; s.pts.len()];
        for (f, face) in s.faces.iter().enumerate() {
            for i in 0..4 {
                let (a, b) = (face.v[i], face.v[(i + 1) % 4]);
                if face.kind & SMOOTH != 0 {
                    s.round[usize::from(a)] += face.n;
                }
                if a == b || face.kind & PLAIN != 0 {
                    continue;
                }
                let twin = |e: &&mut Edge| e.faces[1] == NONE && e.ends == [b, a];
                if let Some(e) = s.edges.iter_mut().rev().find(twin) {
                    let other = &s.faces[usize::from(e.faces[0])];
                    let limit = if face.kind & other.kind & SMOOTH != 0 { 0.3 } else { 0.86 };
                    e.sharp = face.n.dot(other.n) < limit;
                    e.faces[1] = f as u16;
                } else {
                    s.edges.push(Edge {
                        ends: [a, b],
                        faces: [f as u16, NONE],
                        sharp: false,
                    });
                }
            }
        }
        for n in &mut s.round {
            *n = n.normalize_or_zero();
        }
        s
    }
}

#[derive(Clone, Copy)]
pub(super) struct Place {
    pub pos: Vec3,
    pub rot: Mat3,
    pub scale: Vec3,
}

impl Place {
    pub fn new(pos: Vec3, yaw: f32, scale: f32) -> Self {
        Self {
            pos,
            rot: Mat3::from_rotation_y(yaw),
            scale: Vec3::splat(scale),
        }
    }

    pub fn put(self, p: Vec3) -> Vec3 {
        self.pos + self.rot * (p * self.scale)
    }

    pub fn sub(self, p: Vec3, rot: Mat3, scale: Vec3) -> Self {
        Self {
            pos: self.put(p),
            rot: self.rot * rot,
            scale: self.scale * scale,
        }
    }
}

#[derive(Clone, Copy)]
pub(super) struct Cam {
    pub o: Vec2,
    pub s: f32,
    pub pen: f32,
    pub yaw: f32,
    pub right: Vec3,
    up: Vec3,
    back: Vec3,
    eye: Option<Vec3>,
    near: f32,
    span: f32,
    range: f32,
}

impl Cam {
    /// Upright perspective from `eye` along -z, its horizon at `o.y`.
    pub fn sight(o: Vec2, s: f32, eye: Vec3, pen: f32) -> Self {
        Self {
            o,
            s,
            pen,
            yaw: 0.,
            right: Vec3::X,
            up: Vec3::Y,
            back: Vec3::Z,
            eye: Some(eye),
            near: 0.,
            span: 0.95,
            range: 150.,
        }
    }

    /// Parallel view turned by `yaw`, `rise` the sine of its elevation.
    pub fn orbit(o: Vec2, s: f32, rise: f32, yaw: f32, pen: f32) -> Self {
        let ((sin, cos), flat) = (yaw.sin_cos(), (1. - rise * rise).max(0.).sqrt());
        Self {
            o,
            s,
            pen,
            yaw,
            right: vec3(cos, 0., -sin),
            up: vec3(-sin * rise, flat, -cos * rise),
            back: vec3(sin * flat, rise, cos * flat),
            eye: None,
            near: 0.,
            span: 0.45,
            range: 24.,
        }
    }

    /// Parallel view in field coordinates, y up, in front of any scene.
    pub fn field(pen: f32) -> Self {
        Self {
            o: Vec2::ZERO,
            s: 1.,
            pen,
            yaw: 0.,
            right: Vec3::X,
            up: Vec3::Y,
            back: Vec3::Z,
            eye: None,
            near: -0.97,
            span: 0.45,
            range: 200.,
        }
    }

    /// As `field`, but behind whatever `field` draws later in the frame.
    pub fn aloft(pen: f32) -> Self {
        Self {
            near: -0.5,
            ..Self::field(pen)
        }
    }

    pub fn eye_x(&self) -> f32 {
        self.eye.map_or(0., |e| e.x)
    }

    pub fn behind(mut self) -> Self {
        (self.near, self.span) = (0.5, 0.45);
        self
    }

    pub fn see(&self, p: Vec3) -> Vec3 {
        match self.eye {
            Some(eye) => {
                let q = p - eye;
                let w = (-q.z).max(20.);
                let k = self.s / w;
                let depth = self.near + self.span * (1. - self.range / w).max(0.);
                vec3(self.o.x + q.x * k, self.o.y - q.y * k, depth)
            }
            None => vec3(
                self.o.x + self.s * self.right.dot(p),
                self.o.y - self.s * self.up.dot(p),
                self.near + self.span * (0.5 - self.back.dot(p) / self.range),
            ),
        }
    }

    /// Brings a seen point nearer by `k` pen widths, so that it draws over
    /// the surface it lies on.
    fn lift(&self, p: Vec3, k: f32) -> Vec3 {
        let wide = k * 0.8 * self.pen / self.s;
        let step = match self.eye {
            Some(_) => (self.span + self.near - p.z).max(0.) * wide,
            None => self.span * wide / self.range,
        };
        p - vec3(0., 0., step)
    }

    pub fn spot(&self, p: Vec3) -> Vec2 {
        self.see(p).truncate()
    }

    fn toward(&self, p: Vec3) -> Vec3 {
        self.eye.map_or(self.back, |eye| eye - p)
    }

    fn light(&self) -> Vec3 {
        self.right * LIGHT.x + Vec3::Y * LIGHT.y + self.right.cross(Vec3::Y) * LIGHT.z
    }
}

pub(super) struct Paint {
    pub cam: Cam,
    pub ink: Color,
    light: Vec3,
    v: Vec<Vertex>,
    i: Vec<u16>,
    world: Vec<Vec3>,
    seen: Vec<Vec3>,
    front: Vec<bool>,
    veil: f32,
    layer: f32,
}

impl Paint {
    pub fn new(cam: Cam, ink: Color) -> Self {
        art::depth(true);
        Self {
            cam,
            ink,
            light: cam.light(),
            v: Vec::new(),
            i: Vec::new(),
            world: Vec::new(),
            seen: Vec::new(),
            front: Vec::new(),
            veil: 0.,
            layer: 0.,
        }
    }

    /// Starts a new stack of patches, for a surface apart from the last.
    pub fn fresh(&mut self) {
        self.layer = 0.;
    }

    fn fan(&mut self, pts: &[Vec3], c: Color) {
        if self.i.len() + pts.len() * 3 > 3600 {
            self.flush();
        }
        let base = self.v.len() as u16;
        for p in pts {
            self.v.push(Vertex::new(p.x, p.y, p.z, 0., 0., c));
        }
        for k in 1..pts.len() as u16 - 1 {
            self.i.extend([base, base + k, base + k + 1]);
        }
    }

    fn flush(&mut self) {
        if !self.i.is_empty() {
            art::mesh(&self.v, &self.i);
        }
        self.v.clear();
        self.i.clear();
    }

    fn stroke(&mut self, a: Vec3, b: Vec3, wide: f32, c: Color) {
        let d = (b - a).truncate();
        let along = d.normalize_or_zero() * wide * 0.25;
        let side = vec2(-along.y, along.x) * 2.;
        let (a, b) = (a - along.extend(0.), b + along.extend(0.));
        let (a, b) = (self.cam.lift(a, 1.2), self.cam.lift(b, 1.2));
        let s = side.extend(0.);
        self.fan(&[a + s, b + s, b - s, a - s], c);
    }

    pub fn line(&mut self, a: Vec3, b: Vec3, wide: f32, c: Color) {
        let (a, b) = (self.cam.see(a), self.cam.see(b));
        self.stroke(a, b, wide, c);
    }

    /// A flat patch lying on a surface, over what is already drawn there.
    pub fn patch(&mut self, pts: &[Vec3], c: Color) {
        self.layer += 0.06;
        let up = 0.1 + self.layer;
        let seen: Vec<Vec3> = pts.iter().map(|p| self.cam.lift(self.cam.see(*p), up)).collect();
        self.fan(&seen, c);
    }

    pub fn border(&mut self, pts: &[Vec3], wide: f32, c: Color) {
        for i in 0..pts.len() {
            self.line(pts[i], pts[(i + 1) % pts.len()], wide, c);
        }
    }

    fn rounded(&mut self, tri: [(Vec3, f32); 3], c: Color) {
        let band = |v: f32| u8::from(v >= DARK) + u8::from(v >= BRIGHT);
        let b = tri.map(|(_, v)| band(v));
        if b[0] == b[1] && b[1] == b[2] {
            return self.fan(&tri.map(|(p, _)| p), tone(c, tri[0].1));
        }
        for (low, high) in [(-9., DARK), (DARK, BRIGHT), (BRIGHT, 9.)] {
            let mut poly = tri.to_vec();
            for (limit, sign) in [(low, 1.), (high, -1.)] {
                let mut kept = Vec::with_capacity(5);
                for i in 0..poly.len() {
                    let (p, v) = poly[i];
                    let (q, w) = poly[(i + 1) % poly.len()];
                    let (d, e) = ((v - limit) * sign, (w - limit) * sign);
                    if d >= 0. {
                        kept.push((p, v));
                    }
                    if (d >= 0.) != (e >= 0.) {
                        let k = d / (d - e);
                        kept.push((p.lerp(q, k), limit));
                    }
                }
                poly = kept;
            }
            if poly.len() > 2 {
                let pts: Vec<Vec3> = poly.iter().map(|(p, _)| *p).collect();
                self.fan(&pts, tone(c, (low + high) * 0.5));
            }
        }
    }

    pub fn solid(&mut self, s: &Solid, at: Place, tint: Color) {
        let cam = self.cam;
        self.world.clear();
        self.world.extend(s.pts.iter().map(|p| at.put(*p)));
        self.seen.clear();
        self.seen.extend(self.world.iter().map(|p| cam.see(*p)));
        let flip = at.scale.recip();
        let turn = |n: Vec3| (at.rot * (n * flip)).normalize_or_zero();
        self.front.clear();
        for f in &s.faces {
            let n = turn(f.n);
            let seen = n.dot(cam.toward(self.world[usize::from(f.v[0])])) > 0.;
            self.front.push(seen);
            if !seen {
                continue;
            }
            let c = if f.c.a == 0. { tint } else { f.c };
            let p = f.v.map(|i| self.seen[usize::from(i)]);
            if f.kind & SMOOTH == 0 {
                let c = tone(c, n.dot(self.light));
                self.fan(&p[..if f.v[2] == f.v[3] { 3 } else { 4 }], c);
                continue;
            }
            let lit = f.v.map(|i| turn(s.round[usize::from(i)]).dot(self.light));
            for [a, b, d] in [[0, 1, 2], [0, 2, 3]] {
                if f.v[a] != f.v[b] && f.v[b] != f.v[d] && f.v[a] != f.v[d] {
                    self.rounded([(p[a], lit[a]), (p[b], lit[b]), (p[d], lit[d])], c);
                }
            }
        }
        let (pen, ink) = (cam.pen * s.pen, self.ink);
        for e in &s.edges {
            let one = self.front[usize::from(e.faces[0])];
            let two = e.faces[1] != NONE && self.front[usize::from(e.faces[1])];
            let wide = match (one, two) {
                (true, true) if e.sharp => pen * 0.5,
                (true, false) | (false, true) => pen,
                _ => continue,
            };
            let [a, b] = e.ends.map(|i| self.seen[usize::from(i)]);
            self.stroke(a, b, wide, ink);
        }
    }

    pub fn shadow(&mut self, s: &Solid, at: Place, floor: f32) {
        let slope = self.light / self.light.y;
        let cam = self.cam;
        let fall = |p: &Vec3| {
            let p = at.put(*p);
            let down = p.y - floor;
            cam.see(if down > 0. { p - slope * down } else { p - Vec3::Y * down })
        };
        let pts: Vec<Vec3> = s.pts.iter().map(fall).collect();
        let Some(first) = pts.iter().copied().reduce(|a, b| if b.x < a.x { b } else { a }) else {
            return;
        };
        let mut hull = vec![first];
        while hull.len() < 40 {
            let from = hull[hull.len() - 1];
            let mut best = first;
            for p in &pts {
                let (a, b) = ((best - from).truncate(), (*p - from).truncate());
                let side = a.perp_dot(b);
                if side < 0. || side == 0. && b.length_squared() > a.length_squared() {
                    best = *p;
                }
            }
            if best == first {
                break;
            }
            hull.push(best);
        }
        if hull.len() > 2 {
            self.veil += 0.002;
            let up = 0.9 - self.veil;
            for p in &mut hull {
                *p = self.cam.lift(*p, up);
            }
            self.fan(&hull, alpha(self.ink, 0.26));
        }
    }
}

impl Drop for Paint {
    fn drop(&mut self) {
        self.flush();
        art::depth(false);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn coins_in_flight_stay_between_the_scene_and_the_portraits_drawn_after_them() {
        for (near, far) in [(-100., 100.), (100., -100.), (0., 0.)] {
            let card = Cam::field(2.).see(vec3(40., -30., near)).z;
            let coin = Cam::aloft(2.).see(vec3(40., -30., far)).z;
            let scene = Cam::orbit(Vec2::ZERO, 20., 0.6, -PI * 0.25, 2.).see(Vec3::ZERO).z;
            assert!(-1. < card && card < coin && coin < scene, "{card} {coin} {scene}");
        }
    }
}
