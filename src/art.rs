//! Shape primitives for the arcade's code-drawn art.
//!
//! Every sprite is built from these: filled fans, rings, rounded rectangles
//! and gradients, positioned through a [`Frame`] (origin, rotation, scale).
//! They write straight into macroquad's batch from stack arrays, so drawing
//! allocates nothing, and they support per-vertex colour for soft glows.

use crate::common::{clampf, view_scale};
use macroquad::prelude::*;
use std::cell::Cell;
use std::f32::consts::TAU;
use std::sync::OnceLock;

/// Segments in a full circle at the largest size.
const SEG: usize = 96;
const SEG_PLAIN: usize = 24;
const CORNER_MAX: usize = 16;
const CORNER_PLAIN: usize = SEG_PLAIN / 4;

thread_local! {
    static SMOOTH: Cell<bool> = const { Cell::new(false) };
}

const fn fan_indices() -> [u16; SEG * 3] {
    let mut out = [0u16; SEG * 3];
    let mut i = 0;
    while i < SEG {
        out[i * 3 + 1] = i as u16 + 1;
        out[i * 3 + 2] = i as u16 + 2;
        i += 1;
    }
    out
}

const fn strip_indices() -> [u16; SEG * 6] {
    let mut out = [0u16; SEG * 6];
    let mut i = 0;
    while i < SEG {
        let v = (i * 2) as u16;
        out[i * 6] = v;
        out[i * 6 + 1] = v + 1;
        out[i * 6 + 2] = v + 2;
        out[i * 6 + 3] = v + 2;
        out[i * 6 + 4] = v + 1;
        out[i * 6 + 5] = v + 3;
        i += 1;
    }
    out
}

static FAN: [u16; SEG * 3] = fan_indices();
static STRIP: [u16; SEG * 6] = strip_indices();

fn unit() -> &'static [Vec2; SEG + 1] {
    static UNIT: OnceLock<[Vec2; SEG + 1]> = OnceLock::new();
    UNIT.get_or_init(|| {
        std::array::from_fn(|i| {
            let a = i as f32 / SEG as f32 * TAU;
            vec2(a.cos(), a.sin())
        })
    })
}

fn circle_step(px: f32, dpr: f32, smooth: bool) -> usize {
    let plain = SEG / SEG_PLAIN;
    if px < 3.0 {
        plain * 4
    } else if px < 9.0 {
        plain * 2
    } else if !smooth {
        plain
    } else {
        let want = 4 * corner_points(px, dpr, true);
        [96, 48, 32, 24].into_iter().rev().find(|&n| n >= want).map_or(1, |n| SEG / n)
    }
}

fn corner_points(px: f32, dpr: f32, smooth: bool) -> usize {
    if smooth {
        ((px * dpr / 3.0).ceil() as usize).clamp(CORNER_PLAIN, CORNER_MAX)
    } else {
        CORNER_PLAIN
    }
}

/// Emits triangles in the current coordinates: a mesh built once and kept.
pub fn mesh(vertices: &[Vertex], indices: &[u16]) {
    emit(vertices, indices);
}

fn vert(p: Vec2, c: Color) -> Vertex {
    Vertex::new(p.x, p.y, 0.0, 0.0, 0.0, c)
}

fn emit(vertices: &[Vertex], indices: &[u16]) {
    // SAFETY: macroquad is single-threaded and the context reference does not
    // outlive this call.
    let gl = unsafe { get_internal_gl() }.quad_gl;
    gl.texture(None);
    gl.draw_mode(DrawMode::Triangles);
    gl.geometry(vertices, indices);
}

// ---------------------------------------------------------------------------
// Colour and number helpers
// ---------------------------------------------------------------------------

/// A colour from `0xRRGGBB`.
pub const fn hex(v: u32) -> Color {
    Color::new(
        ((v >> 16) & 0xff) as f32 / 255.0,
        ((v >> 8) & 0xff) as f32 / 255.0,
        (v & 0xff) as f32 / 255.0,
        1.0,
    )
}

pub fn mix(a: Color, b: Color, t: f32) -> Color {
    let t = clampf(t, 0.0, 1.0);
    Color::new(
        a.r + (b.r - a.r) * t,
        a.g + (b.g - a.g) * t,
        a.b + (b.b - a.b) * t,
        a.a + (b.a - a.a) * t,
    )
}

/// The colour moved towards white, keeping alpha.
pub fn tint(c: Color, t: f32) -> Color {
    Color::new(c.r + (1.0 - c.r) * t, c.g + (1.0 - c.g) * t, c.b + (1.0 - c.b) * t, c.a)
}

/// Deterministic noise in `0..1` from an integer; used for scenery that must
/// look scattered but stay put from frame to frame.
pub fn hash(n: u32) -> f32 {
    let mut x = n.wrapping_mul(0x9E37_79B1) ^ 0x85EB_CA6B;
    x ^= x >> 15;
    x = x.wrapping_mul(0x2C1B_3C6D);
    x ^= x >> 12;
    x = x.wrapping_mul(0x297A_2D39);
    x ^= x >> 15;
    (x & 0xffff) as f32 / 65535.0
}

pub fn hash2(a: u32, b: u32) -> f32 {
    hash(a.wrapping_mul(7919).wrapping_add(b.wrapping_mul(104_729)).wrapping_add(13))
}

/// Fast start, gentle stop.
pub fn ease_out(t: f32) -> f32 {
    let u = 1.0 - clampf(t, 0.0, 1.0);
    1.0 - u * u * u
}

/// Overshoots a little past 1 before settling.
pub fn ease_back(t: f32) -> f32 {
    let u = clampf(t, 0.0, 1.0) - 1.0;
    1.0 + u * u * (2.7 * u + 1.7)
}

pub fn smooth(t: f32) -> f32 {
    let t = clampf(t, 0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

// ---------------------------------------------------------------------------
// Frame
// ---------------------------------------------------------------------------

/// A local coordinate system: sprites are described once in their own units
/// and drawn through a frame that places, turns and scales them.
#[derive(Clone, Copy, Debug)]
pub struct Frame {
    pub o: Vec2,
    pub ax: Vec2,
    pub ay: Vec2,
}

/// The identity frame: local coordinates are world coordinates.
pub const WORLD: Frame = Frame {
    o: Vec2::ZERO,
    ax: Vec2::X,
    ay: Vec2::Y,
};

impl Frame {
    pub fn new(o: Vec2, angle: f32, scale: f32) -> Self {
        Self::stretched(o, angle, scale, scale)
    }

    pub fn stretched(o: Vec2, angle: f32, sx: f32, sy: f32) -> Self {
        let (s, c) = angle.sin_cos();
        Self {
            o,
            ax: vec2(c, s) * sx,
            ay: vec2(-s, c) * sy,
        }
    }

    pub fn at(o: Vec2) -> Self {
        Self { o, ..WORLD }
    }

    /// A frame whose +y axis points along `dir` (a unit vector).
    pub fn facing(o: Vec2, dir: Vec2) -> Self {
        Self {
            o,
            ax: vec2(dir.y, -dir.x),
            ay: dir,
        }
    }

    pub fn p(&self, x: f32, y: f32) -> Vec2 {
        self.o + self.ax * x + self.ay * y
    }

    /// A child frame at local `(x, y)`, turned and scaled within this one.
    pub fn sub(&self, x: f32, y: f32, angle: f32, sx: f32, sy: f32) -> Frame {
        let (s, c) = angle.sin_cos();
        Frame {
            o: self.p(x, y),
            ax: (self.ax * c + self.ay * s) * sx,
            ay: (self.ay * c - self.ax * s) * sy,
        }
    }

    /// Card screens draw round shapes with more segments the larger they
    /// are on screen; everything else keeps 24 at most.
    pub fn smooth(on: bool) {
        SMOOTH.with(|s| s.set(on));
    }

    fn scale(&self) -> f32 {
        (self.ax.length() + self.ay.length()) * 0.5
    }

    fn px(&self, r: f32) -> f32 {
        r * self.scale() * view_scale()
    }

    fn smooth_now() -> (bool, f32) {
        let on = SMOOTH.with(|s| s.get());
        (on, if on { screen_dpi_scale() } else { 1.0 })
    }

    /// Step through the unit-circle table, coarser for small shapes.
    fn step_for(&self, r: f32) -> usize {
        let (on, dpr) = Self::smooth_now();
        circle_step(self.px(r), dpr, on)
    }

    fn fan(&self, x: f32, y: f32, rx: f32, ry: f32, inner: Color, outer: Color) {
        let step = self.step_for(rx.max(ry));
        let n = SEG / step;
        let c = self.p(x, y);
        let (ax, ay) = (self.ax * rx, self.ay * ry);
        let table = unit();
        let mut vs = [vert(c, inner); SEG + 2];
        for i in 0..=n {
            let d = table[i * step];
            vs[i + 1] = vert(c + ax * d.x + ay * d.y, outer);
        }
        emit(&vs[..n + 2], &FAN[..n * 3]);
    }

    pub fn disc(&self, x: f32, y: f32, r: f32, c: Color) {
        self.fan(x, y, r, r, c, c);
    }

    pub fn ellipse(&self, x: f32, y: f32, rx: f32, ry: f32, c: Color) {
        self.fan(x, y, rx, ry, c, c);
    }

    /// A disc that fades from `c` at the centre to transparent at the rim.
    pub fn glow(&self, x: f32, y: f32, r: f32, c: Color) {
        self.fan(x, y, r, r, c, Color::new(c.r, c.g, c.b, 0.0));
    }

    pub fn disc_grad(&self, x: f32, y: f32, r: f32, inner: Color, outer: Color) {
        self.fan(x, y, r, r, inner, outer);
    }

    /// A band between radii `r0` and `r1` from angle `a0` to `a1` (radians),
    /// coloured `c0` on the inside and `c1` on the outside.
    #[allow(clippy::too_many_arguments)]
    pub fn arc_grad(&self, x: f32, y: f32, r0: f32, r1: f32, a0: f32, a1: f32, c0: Color, c1: Color) {
        let full = SEG / self.step_for(r1);
        let n = (((a1 - a0).abs() / TAU * full as f32).ceil() as usize).clamp(1, SEG);
        let c = self.p(x, y);
        let mut vs = [vert(c, c0); (SEG + 1) * 2];
        for i in 0..=n {
            let (s, co) = (a0 + (a1 - a0) * i as f32 / n as f32).sin_cos();
            let d = self.ax * co + self.ay * s;
            vs[i * 2] = vert(c + d * r0, c0);
            vs[i * 2 + 1] = vert(c + d * r1, c1);
        }
        emit(&vs[..(n + 1) * 2], &STRIP[..n * 6]);
    }

    pub fn arc(&self, x: f32, y: f32, r: f32, thickness: f32, a0: f32, a1: f32, c: Color) {
        self.arc_grad(x, y, r - thickness / 2.0, r + thickness / 2.0, a0, a1, c, c);
    }

    pub fn ring(&self, x: f32, y: f32, r: f32, thickness: f32, c: Color) {
        self.arc(x, y, r, thickness, 0.0, TAU, c);
    }

    /// The upper (`up`) or lower half of an ellipse.
    pub fn half(&self, x: f32, y: f32, rx: f32, ry: f32, up: bool, c: Color) {
        let (a0, a1) = if up { (TAU / 2.0, TAU) } else { (0.0, TAU / 2.0) };
        self.sub(x, y, 0.0, 1.0, ry / rx).arc_grad(0.0, 0.0, 0.0, rx, a0, a1, c, c);
    }

    pub fn tri(&self, a: (f32, f32), b: (f32, f32), c: (f32, f32), color: Color) {
        draw_triangle(self.p(a.0, a.1), self.p(b.0, b.1), self.p(c.0, c.1), color);
    }

    pub fn quad(&self, a: (f32, f32), b: (f32, f32), c: (f32, f32), d: (f32, f32), color: Color) {
        self.quad_grad(a, b, c, d, [color; 4]);
    }

    /// A quadrilateral with one colour per corner, given in order around it.
    pub fn quad_grad(&self, a: (f32, f32), b: (f32, f32), c: (f32, f32), d: (f32, f32), colors: [Color; 4]) {
        let vs = [
            vert(self.p(a.0, a.1), colors[0]),
            vert(self.p(b.0, b.1), colors[1]),
            vert(self.p(c.0, c.1), colors[2]),
            vert(self.p(d.0, d.1), colors[3]),
        ];
        emit(&vs, &[0, 1, 2, 0, 2, 3]);
    }

    /// An axis-aligned (in this frame) rectangle from its top-left corner.
    pub fn rect(&self, x: f32, y: f32, w: f32, h: f32, c: Color) {
        self.quad((x, y), (x + w, y), (x + w, y + h), (x, y + h), c);
    }

    /// A rectangle shaded from `top` to `bottom`.
    pub fn vgrad(&self, x: f32, y: f32, w: f32, h: f32, top: Color, bottom: Color) {
        self.quad_grad((x, y), (x + w, y), (x + w, y + h), (x, y + h), [top, top, bottom, bottom]);
    }

    /// A rectangle shaded from `left` to `right`.
    pub fn hgrad(&self, x: f32, y: f32, w: f32, h: f32, left: Color, right: Color) {
        self.quad_grad((x, y), (x + w, y), (x + w, y + h), (x, y + h), [left, right, right, left]);
    }

    /// A rounded rectangle shaded from `top` to `bottom`.
    #[allow(clippy::too_many_arguments)]
    pub fn rrect_v(&self, x: f32, y: f32, w: f32, h: f32, r: f32, top: Color, bottom: Color) {
        let r = r.min(w / 2.0).min(h / 2.0).max(0.0);
        let centres = [
            vec2(x + w - r, y + h - r),
            vec2(x + r, y + h - r),
            vec2(x + r, y + r),
            vec2(x + w - r, y + r),
        ];
        let at = |local: Vec2| vert(self.p(local.x, local.y), mix(top, bottom, (local.y - y) / h.max(0.001)));
        let (on, dpr) = Self::smooth_now();
        let n = corner_points(self.px(r), dpr, on);
        let mut vs = [at(vec2(x + w / 2.0, y + h / 2.0)); CORNER_MAX * 4 + 2];
        for (q, centre) in centres.iter().enumerate() {
            for k in 0..n {
                let (s, c) = ((q as f32 + k as f32 / (n - 1) as f32) * TAU / 4.0).sin_cos();
                vs[1 + q * n + k] = at(*centre + vec2(c, s) * r);
            }
        }
        vs[n * 4 + 1] = vs[1];
        emit(&vs[..n * 4 + 2], &FAN[..n * 4 * 3]);
    }

    pub fn rrect(&self, x: f32, y: f32, w: f32, h: f32, r: f32, c: Color) {
        self.rrect_v(x, y, w, h, r, c, c);
    }

    /// A convex polygon of up to 25 points.
    pub fn poly(&self, pts: &[(f32, f32)], c: Color) {
        let n = pts.len().min(SEG_PLAIN + 1);
        if n < 3 {
            return;
        }
        let mut vs = [vert(self.o, c); SEG_PLAIN + 2];
        for (v, p) in vs.iter_mut().zip(&pts[..n]) {
            *v = vert(self.p(p.0, p.1), c);
        }
        emit(&vs[..n], &FAN[..(n - 2) * 3]);
    }

    /// A shape that is star-convex about `(cx, cy)`: lumps and blobs of up
    /// to 24 points.
    pub fn blob(&self, cx: f32, cy: f32, pts: &[(f32, f32)], c: Color) {
        let n = pts.len().min(SEG_PLAIN);
        if n < 3 {
            return;
        }
        let mut vs = [vert(self.p(cx, cy), c); SEG_PLAIN + 2];
        for (v, p) in vs[1..].iter_mut().zip(&pts[..n]) {
            *v = vert(self.p(p.0, p.1), c);
        }
        vs[n + 1] = vs[1];
        emit(&vs[..n + 2], &FAN[..n * 3]);
    }

    /// A closed outline through `pts` with mitred corners, centred on the edge.
    pub fn trace(&self, pts: &[(f32, f32)], thickness: f32, c: Color) {
        let n = pts.len().min(SEG_PLAIN + 1);
        if n < 3 {
            return;
        }
        let half = thickness * self.scale() / 2.0;
        let at = |i: usize| self.p(pts[i % n].0, pts[i % n].1);
        let mut vs = [vert(self.o, c); (SEG_PLAIN + 2) * 2];
        for i in 0..=n {
            let p = at(i);
            let a = (p - at(i + n - 1)).normalize_or_zero().perp();
            let b = (at(i + 1) - p).normalize_or_zero().perp();
            let out = (a + b) / (1.0 + a.dot(b)).max(0.5) * half;
            vs[i * 2] = vert(p + out, c);
            vs[i * 2 + 1] = vert(p - out, c);
        }
        emit(&vs[..(n + 1) * 2], &STRIP[..n * 6]);
    }

    /// A star with `points` tips (at most 12); `rot` in radians.
    #[allow(clippy::too_many_arguments)]
    pub fn star(&self, x: f32, y: f32, outer: f32, inner: f32, points: usize, rot: f32, c: Color) {
        let n = points.clamp(2, SEG_PLAIN / 2) * 2;
        let centre = self.p(x, y);
        let mut vs = [vert(centre, c); SEG_PLAIN + 2];
        for i in 0..=n {
            let (s, co) = (rot + i as f32 / n as f32 * TAU).sin_cos();
            let r = if i % 2 == 0 { outer } else { inner };
            vs[i + 1] = vert(centre + (self.ax * co + self.ay * s) * r, c);
        }
        emit(&vs[..n + 2], &FAN[..n * 3]);
    }

    pub fn seg(&self, x0: f32, y0: f32, x1: f32, y1: f32, thickness: f32, c: Color) {
        let (a, b) = (self.p(x0, y0), self.p(x1, y1));
        draw_line(a.x, a.y, b.x, b.y, thickness * self.scale(), c);
    }

    /// A line with round ends.
    pub fn capsule(&self, x0: f32, y0: f32, x1: f32, y1: f32, thickness: f32, c: Color) {
        self.seg(x0, y0, x1, y1, thickness, c);
        self.disc(x0, y0, thickness / 2.0, c);
        self.disc(x1, y1, thickness / 2.0, c);
    }
}

// ---------------------------------------------------------------------------
// World-space shorthands
// ---------------------------------------------------------------------------

pub fn disc(p: Vec2, r: f32, c: Color) {
    WORLD.disc(p.x, p.y, r, c);
}

pub fn glow(p: Vec2, r: f32, c: Color) {
    WORLD.glow(p.x, p.y, r, c);
}

pub fn ring(p: Vec2, r: f32, thickness: f32, c: Color) {
    WORLD.ring(p.x, p.y, r, thickness, c);
}

pub fn seg(a: Vec2, b: Vec2, thickness: f32, c: Color) {
    draw_line(a.x, a.y, b.x, b.y, thickness, c);
}

pub fn capsule(a: Vec2, b: Vec2, thickness: f32, c: Color) {
    WORLD.capsule(a.x, a.y, b.x, b.y, thickness, c);
}

pub fn rect(x: f32, y: f32, w: f32, h: f32, c: Color) {
    WORLD.rect(x, y, w, h, c);
}

pub fn vgrad(x: f32, y: f32, w: f32, h: f32, top: Color, bottom: Color) {
    WORLD.vgrad(x, y, w, h, top, bottom);
}

pub fn hgrad(x: f32, y: f32, w: f32, h: f32, left: Color, right: Color) {
    WORLD.hgrad(x, y, w, h, left, right);
}

pub fn rrect(r: Rect, radius: f32, c: Color) {
    WORLD.rrect(r.x, r.y, r.w, r.h, radius, c);
}

pub fn rrect_v(r: Rect, radius: f32, top: Color, bottom: Color) {
    WORLD.rrect_v(r.x, r.y, r.w, r.h, radius, top, bottom);
}

/// Fills from a wavy top edge at `y` down to `bottom`, across `w`: one
/// sheet of a layered sea.
pub fn wave(w: f32, y: f32, bottom: f32, amp: f32, length: f32, phase: f32, c: Color) {
    let n = ((w / length * 10.0).ceil() as usize).clamp(8, SEG);
    let mut vs = [vert(Vec2::ZERO, c); (SEG + 1) * 2];
    for i in 0..=n {
        let x = w * i as f32 / n as f32;
        let crest = (x / length * TAU + phase).sin() * amp;
        vs[i * 2] = vert(vec2(x, y + crest), c);
        vs[i * 2 + 1] = vert(vec2(x, bottom), c);
    }
    emit(&vs[..(n + 1) * 2], &STRIP[..n * 6]);
}

/// A four-point glint.
pub fn sparkle(p: Vec2, r: f32, rot: f32, c: Color) {
    WORLD.star(p.x, p.y, r, r * 0.22, 4, rot, c);
}

/// A rectangle outline drawn inside `r`.
pub fn frame_lines(r: Rect, thickness: f32, c: Color) {
    rect(r.x, r.y, r.w, thickness, c);
    rect(r.x, r.bottom() - thickness, r.w, thickness, c);
    rect(r.x, r.y + thickness, thickness, r.h - thickness * 2.0, c);
    rect(r.right() - thickness, r.y + thickness, thickness, r.h - thickness * 2.0, c);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_smooth_screens_draw_more_segments() {
        for i in 0..400 {
            let px = i as f32 * 0.75;
            for dpr in [1.0, 2.0, 3.5] {
                let old = if px < 3.0 { 6 } else if px < 9.0 { 12 } else { 24 };
                assert_eq!(SEG / circle_step(px, dpr, false), old, "{px} px");
                assert_eq!(corner_points(px, dpr, false), 6);
                assert!(SEG / circle_step(px, dpr, true) >= old);
                assert!((6..=CORNER_MAX).contains(&corner_points(px, dpr, true)));
            }
        }
        assert_eq!(SEG / circle_step(150.0, 2.0, true), 96);
        assert_eq!(corner_points(96.0, 2.0, true), CORNER_MAX);
        assert_eq!(SEG % SEG_PLAIN, 0);
    }
}
