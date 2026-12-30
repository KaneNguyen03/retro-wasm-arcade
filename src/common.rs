//! Shared pieces used by the hub and every game: palette, the
//! virtual-resolution view, crisp scaled text, buttons, effects (particles,
//! pop-ups, shake, flash), random helpers and persisted high scores.

use crate::art::{self, ease_out, tint};
use macroquad::prelude::*;
use std::cell::{Cell, RefCell};

/// The cabinet's own palette: hub, HUD and overlays. Each game adds the
/// colours of its theme on top of these.
pub mod pal {
    use macroquad::prelude::Color;

    pub const PANEL: Color = Color::new(0.071, 0.063, 0.141, 1.0);
    pub const DIM: Color = Color::new(0.45, 0.45, 0.62, 1.0);
    pub const WHITE: Color = Color::new(0.93, 0.95, 1.0, 1.0);
    pub const CYAN: Color = Color::new(0.10, 0.95, 1.0, 1.0);
    pub const MAGENTA: Color = Color::new(1.0, 0.16, 0.78, 1.0);
    pub const YELLOW: Color = Color::new(1.0, 0.90, 0.16, 1.0);
    pub const GREEN: Color = Color::new(0.22, 1.0, 0.42, 1.0);
    pub const ORANGE: Color = Color::new(1.0, 0.55, 0.10, 1.0);
    pub const PURPLE: Color = Color::new(0.64, 0.36, 1.0, 1.0);
    pub const RED: Color = Color::new(1.0, 0.22, 0.30, 1.0);
    /// Dark outline used under sprites and text.
    pub const INK: Color = Color::new(0.035, 0.03, 0.07, 1.0);
}

/// The same colour with another alpha.
pub fn alpha(c: Color, a: f32) -> Color {
    Color::new(c.r, c.g, c.b, a)
}

/// The colour scaled towards black, keeping alpha.
pub fn shade(c: Color, k: f32) -> Color {
    Color::new(c.r * k, c.g * k, c.b * k, c.a)
}

thread_local! {
    static REAL_DT: Cell<f32> = const { Cell::new(0.0) };
}

/// The last frame's length before the 1/30 s clamp games are given, in
/// seconds; 0 outside the frame loop (in tests).
pub fn real_dt() -> f32 {
    REAL_DT.with(Cell::get)
}

/// `dt`, or the real length of a frame that took longer than the 1/30 s
/// games are given, up to 0.1 s: for what keeps time on a slow page.
pub fn slow_dt(dt: f32) -> f32 {
    dt.max(real_dt().min(0.1))
}

/// Sets what `real_dt` gives, once a frame.
pub fn set_real_dt(dt: f32) {
    REAL_DT.with(|c| c.set(dt));
}

// ---------------------------------------------------------------------------
// Virtual resolution
// ---------------------------------------------------------------------------

thread_local! {
    /// Screen pixels per world unit of the view applied last; `text` uses it
    /// to rasterise glyphs at their real on-screen size.
    static VIEW_SCALE: Cell<f32> = const { Cell::new(1.0) };
    static VIEW_OFFSET: Cell<Vec2> = const { Cell::new(Vec2::ZERO) };
    static SEEN: Cell<Rect> = const { Cell::new(Rect { x: 0.0, y: 0.0, w: 0.0, h: 0.0 }) };
    static COVERED: RefCell<Vec<Rect>> = const { RefCell::new(Vec::new()) };
}

/// The part of the field the hub shows this frame, in the field's units: all
/// of it, but where its camera zooms in (`hud::Camera`).
pub fn seen() -> Rect {
    SEEN.with(Cell::get)
}

/// Whether the hub's controls lay over the field in the last frame, as on
/// a phone on its side.
pub fn overlaid() -> bool {
    COVERED.with(|c| !c.borrow().is_empty())
}

/// Sets what `seen` gives, once a frame before the game draws, and the
/// parts of it the hub's controls cover (in the field's units), which
/// `edge` keeps its marks out of.
pub fn set_seen(r: Rect, covered: &[Rect]) {
    SEEN.with(|c| c.set(r));
    COVERED.with(|c| {
        let mut c = c.borrow_mut();
        c.clear();
        c.extend_from_slice(covered);
    });
}

/// Where a mark for `at`, out of `seen`, goes: the nearest point `inset`
/// inside its edge, and the way to `at` from there. `None` while `at` is in
/// view.
pub fn edge(seen: Rect, at: Vec2, inset: f32) -> Option<(Vec2, Vec2)> {
    if seen.contains(at) {
        return None;
    }
    let mut p = vec2(clampf(at.x, seen.x + inset, seen.right() - inset), clampf(at.y, seen.y + inset, seen.bottom() - inset));
    COVERED.with(|c| {
        for r in c.borrow().iter() {
            if r.contains(p) {
                p.y = if r.center().y < seen.center().y { r.bottom() + inset } else { r.y - inset };
            }
        }
    });
    Some((p, (at - p).normalize_or_zero()))
}

/// Screen pixels per world unit of the current view.
pub fn view_scale() -> f32 {
    VIEW_SCALE.with(|s| s.get())
}

/// Where a point of the current view is on the screen (the hub's units).
pub fn to_screen(p: Vec2) -> Vec2 {
    VIEW_OFFSET.with(|o| o.get()) + p * view_scale()
}

/// Restricts drawing to `area` (in the current view's coordinates), or lifts
/// the restriction with `None`.
pub fn clip(area: Option<Rect>) {
    let pixels = area.map(|r| {
        let k = view_scale() * screen_dpi_scale();
        let o = VIEW_OFFSET.with(|o| o.get()) * screen_dpi_scale();
        (
            (o.x + r.x * k).floor() as i32,
            (o.y + r.y * k).floor() as i32,
            (r.w * k).ceil() as i32,
            (r.h * k).ceil() as i32,
        )
    });
    // SAFETY: macroquad is single-threaded and the context reference does not
    // outlive this call.
    unsafe { get_internal_gl() }.quad_gl.scissor(pixels);
}

/// Maps a virtual ("world") coordinate space onto the window:
/// `screen = offset + world * scale`.
#[derive(Clone, Copy, Debug)]
pub struct View {
    pub scale: f32,
    pub offset: Vec2,
}

impl View {
    /// A view that letterboxes a `field` of the given size into `area`, a
    /// rectangle expressed in this view's coordinates.
    pub fn fit(&self, area: Rect, field: Vec2) -> View {
        let k = (area.w / field.x).min(area.h / field.y);
        let origin = vec2(
            area.x + (area.w - field.x * k) / 2.0,
            area.y + (area.h - field.y * k) / 2.0,
        );
        View {
            scale: self.scale * k,
            offset: self.offset + origin * self.scale,
        }
    }

    /// Makes this view current for all following draw calls.
    pub fn apply(&self) {
        let (sw, sh) = (screen_width(), screen_height());
        // Built by hand: `Camera2D::from_display_rect` in macroquad 0.4 negates
        // the Y zoom, which draws the screen upside down.
        let visible = vec2(sw, sh) / self.scale;
        set_camera(&Camera2D {
            target: -self.offset / self.scale + visible / 2.0,
            zoom: vec2(2.0 / visible.x, 2.0 / visible.y),
            ..Default::default()
        });
        VIEW_SCALE.with(|s| s.set(self.scale));
        VIEW_OFFSET.with(|o| o.set(self.offset));
    }

    pub fn to_world(&self, screen: Vec2) -> Vec2 {
        (screen - self.offset) / self.scale
    }
}

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

/// Glyph sizes (in logical pixels) whose printable-ASCII glyphs are already
/// in macroquad's font atlas, and sizes waiting to be added.
///
/// macroquad replaces the atlas texture when it grows. If that happens in the
/// middle of a frame, text batched earlier in the frame still points at the
/// deleted texture. So new sizes are only ever rasterised by `prepare_fonts`,
/// at the start of a frame, before anything is drawn; until then text falls
/// back to the nearest size that is ready.
#[derive(Default)]
struct FontSizes {
    ready: Vec<u16>,
    pending: Vec<u16>,
}

thread_local! {
    static FONT_SIZES: RefCell<FontSizes> = RefCell::new(Default::default());
}

thread_local! {
    /// The arcade's typeface, once `set_font` has run. Leaked on purpose: it
    /// lives as long as the program, and `TextParams` wants a `&'static`.
    static FONT: Cell<Option<&'static Font>> = const { Cell::new(None) };
}

pub use proto::{clean_nickname, EXTRA_CHARS};

/// Whether `c` can be drawn: printable ASCII or one of `EXTRA_CHARS`.
/// Tests use it to check UI strings and nicknames.
#[cfg(test)]
pub fn drawable(c: char) -> bool {
    (' '..='~').contains(&c) || EXTRA_CHARS.contains(c)
}

/// `x.clamp(lo, hi)` for `f32`: the same result, and the same panic when
/// `lo > hi` or a bound is NaN, but with a message that does not print the
/// bounds (std's links core's float printing into the wasm).
pub fn clampf(x: f32, lo: f32, hi: f32) -> f32 {
    assert!(lo <= hi, "min > max, or either was NaN");
    if x < lo {
        lo
    } else if x > hi {
        hi
    } else {
        x
    }
}

const FIXED_MAX_PLACES: u32 = u64::MAX.ilog10();
const FIXED_LIMBS: usize = f64::MAX_EXP as usize / 32 + 2;
const FIXED_LEN: usize = 1 + f64::MAX_10_EXP as usize + 1 + 1 + FIXED_MAX_PLACES as usize;
const FIXED_TINY_SHIFT: u32 = f64::MANTISSA_DIGITS + u64::BITS + 1;

/// `v` with `places` decimals (at most 19): the same text as
/// `format!("{v:.places$}")` for every `f32` and `f64`, without linking
/// core's float printing into the wasm.
pub fn fixed(v: impl Into<f64>, places: u32) -> Fixed {
    assert!(places <= FIXED_MAX_PLACES, "fixed: at most 19 decimals");
    Fixed(v.into(), places)
}

/// A number written by [`fixed`].
pub struct Fixed(f64, u32);

impl std::fmt::Display for Fixed {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        let (v, places) = (self.0, self.1);
        if v.is_nan() {
            return f.write_str("NaN");
        }
        let mut out = [0u8; FIXED_LEN];
        let mut n = 0;
        if v.is_sign_negative() {
            out[0] = b'-';
            n = 1;
        }
        if v.is_infinite() {
            out[n..n + 3].copy_from_slice(b"inf");
            return f.write_str(std::str::from_utf8(&out[..n + 3]).expect("ascii"));
        }
        let bits = v.abs().to_bits();
        let (exp, low) = ((bits >> 52) as i32, bits & ((1 << 52) - 1));
        let (m, e) = if exp == 0 { (low, -1074) } else { (low | 1 << 52, exp - 1075) };
        let scale = 10u64.pow(places);
        let mut limbs = [0u32; FIXED_LIMBS];
        let mut frac = 0;
        if e >= 0 {
            let wide = (m as u128) << (e % 32);
            let at = (e / 32) as usize;
            limbs[at] = wide as u32;
            limbs[at + 1] = (wide >> 32) as u32;
            limbs[at + 2] = (wide >> 64) as u32;
        } else {
            let shift = e.unsigned_abs();
            let (mut int, rest) = if shift < 64 { (m >> shift, m & ((1 << shift) - 1)) } else { (0, m) };
            if shift < FIXED_TINY_SHIFT {
                let s = rest as u128 * scale as u128;
                frac = (s >> shift) as u64;
                let (rem, half) = (s & ((1u128 << shift) - 1), 1u128 << (shift - 1));
                let last = if places == 0 { int } else { frac };
                if rem > half || (rem == half && last % 2 == 1) {
                    frac += 1;
                }
            }
            if frac == scale {
                int += 1;
                frac = 0;
            }
            limbs[0] = int as u32;
            limbs[1] = (int >> 32) as u32;
        }
        let start = n;
        let mut top = limbs.iter().rposition(|&l| l != 0).unwrap_or(0);
        loop {
            let mut rem = 0u64;
            for l in limbs[..=top].iter_mut().rev() {
                let cur = rem << 32 | *l as u64;
                *l = (cur / 10) as u32;
                rem = cur % 10;
            }
            out[n] = b'0' + rem as u8;
            n += 1;
            while top > 0 && limbs[top] == 0 {
                top -= 1;
            }
            if limbs[top] == 0 {
                break;
            }
        }
        out[start..n].reverse();
        if places > 0 {
            out[n] = b'.';
            for i in (1..=places as usize).rev() {
                out[n + i] = b'0' + (frac % 10) as u8;
                frac /= 10;
            }
            n += 1 + places as usize;
        }
        f.write_str(std::str::from_utf8(&out[..n]).expect("ascii"))
    }
}

/// `s` in capitals, as `str::to_uppercase` writes them, for every
/// character the fonts draw (`drawable`); any other character stays as it
/// is. It spares the wasm std's Unicode case table.
pub fn upper(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        let u = match c as u32 {
            0x61..=0x7a | 0xe0..=0xf6 | 0xf8..=0xfe => c as u32 - 0x20,
            0xdf => {
                out.push_str("SS");
                continue;
            }
            0xff => 0x178,
            0x103 | 0x111 | 0x129 | 0x169 | 0x1a1 | 0x1b0 => c as u32 - 1,
            u @ 0x1ea1..=0x1ef9 if u % 2 == 1 => u - 1,
            u => u,
        };
        out.push(char::from_u32(u).unwrap_or(c));
    }
    out
}

/// The font, a Latin and Vietnamese subset of Be Vietnam Pro SemiBold (SIL
/// Open Font License, see `assets/fonts/OFL-BeVietnamPro.txt` and
/// `docs/assets.md`). Served next to the page (`web/index.html` copies
/// `assets/fonts/` to `fonts/`) and fetched at start rather than built into
/// the wasm: less code, and the browser caches the font apart from it, so a
/// new build does not download it again.
pub const FONT_FILE: &str = "fonts/BeVietnamPro-SemiBold.ttf";

/// Every text size is scaled by this, so that "Bỏ lượt" at `ty::BODY` is
/// 58 dp wide, the design's measure.
const TEXT_SCALE: f32 = 1.02;

/// The glyph sizes that are ever rasterised, in logical pixels, about 12%
/// apart: text is drawn from the nearest one, so it is never scaled by more
/// than about 6%. Every size holds all of printable ASCII in macroquad's one
/// atlas texture, which must stay under the GPU's texture size limit (a
/// finer ladder up to 96 px overflowed it on a tablet), so do not add rungs
/// lightly. Those overflows were mostly macroquad 0.4.16's atlas bug (a
/// glyph one pixel short of a row's end doubled the atlas, again and again);
/// `Cargo.toml` patches in the upstream fix. Bigger text is scaled up from the top rung.
const GLYPH_LADDER: [u16; 20] = [8, 9, 10, 11, 12, 13, 14, 16, 18, 20, 22, 25, 28, 32, 36, 40, 45, 51, 58, 66];

/// The rung of `GLYPH_LADDER` nearest to `px`, by ratio.
fn glyph_size(px: f32) -> u16 {
    GLYPH_LADDER
        .iter()
        .copied()
        .min_by(|&a, &b| {
            let off = |s: u16| (px / s as f32).ln().abs();
            off(a).total_cmp(&off(b))
        })
        .unwrap_or(16)
}

fn rung(raster: f32, view: f32, dpi: f32) -> u16 {
    glyph_size(raster * TEXT_SCALE * view * dpi.min(2.0) / dpi)
}

/// Fetches `paths` side by side: each file's bytes, or `None` where it
/// could not be read. The only place the arcade fetches files.
pub async fn load_files<const N: usize>(paths: [&str; N]) -> [Option<Vec<u8>>; N] {
    join(paths.map(|p| async move { macroquad::file::load_file(p).await.ok() })).await
}

/// Runs `futures` side by side; their outputs, in order, once all are done.
pub async fn join<F: std::future::Future, const N: usize>(futures: [F; N]) -> [F::Output; N] {
    let mut futures = futures.map(Box::pin);
    let mut got: [Option<F::Output>; N] = std::array::from_fn(|_| None);
    std::future::poll_fn(|cx| {
        for (f, slot) in futures.iter_mut().zip(got.iter_mut()).filter(|(_, slot)| slot.is_none()) {
            if let std::task::Poll::Ready(r) = f.as_mut().poll(cx) {
                *slot = Some(r);
            }
        }
        if got.iter().all(Option::is_some) { std::task::Poll::Ready(()) } else { std::task::Poll::Pending }
    })
    .await;
    got.map(|r| r.expect("every future is done"))
}

/// Takes the font fetched from `FONT_FILE`, once, before the first frame;
/// without it text stays in macroquad's built-in font (as in native tests).
pub fn set_font(bytes: Option<Vec<u8>>) {
    let Some(font) = bytes.and_then(|b| load_ttf_font_from_bytes(&b).ok()) else { return };
    FONT.with(|f| f.set(Some(Box::leak(Box::new(font)))));
}

fn font() -> Option<&'static Font> {
    FONT.with(|f| f.get())
}

/// Whether the font loaded, rather than macroquad's built-in one.
pub fn font_loaded() -> bool {
    font().is_some()
}

thread_local! {
    /// Letters beyond ASCII that every ready size of the font holds,
    /// and other letters, each at the sizes it was drawn at, added at the
    /// start of the next frame. Only letters in use are rasterised: all of
    /// `EXTRA_CHARS` at every size overflowed the atlas texture on a phone at 2x.
    static EXTRA_READY: RefCell<String> = RefCell::new("…".into());
    static EXTRA_AT: RefCell<Letters> = RefCell::new(Letters::default());
    static EXTRA_WANTED: RefCell<Vec<(u16, char)>> = const { RefCell::new(Vec::new()) };
}

#[derive(Default)]
struct Letters(Vec<(u16, String)>);

impl Letters {
    fn has(&self, size: u16, c: char) -> bool {
        self.0.iter().any(|(s, l)| *s == size && l.contains(c))
    }
    fn add(&mut self, size: u16, c: char) {
        match self.0.iter_mut().find(|(s, _)| *s == size) {
            Some((_, l)) if !l.contains(c) => l.push(c),
            Some(_) => {}
            None => self.0.push((size, c.to_string())),
        }
    }
}

fn letters_to_add(wanted: Vec<(u16, char)>, ready: &Letters) -> Vec<(u16, char)> {
    let mut out: Vec<(u16, char)> = Vec::new();
    for (size, c) in wanted {
        if EXTRA_CHARS.contains(c) && !ready.has(size, c) && !out.contains(&(size, c)) {
            out.push((size, c));
        }
    }
    out
}

/// Makes the letters of `s` beyond ASCII ready before the first frame (the UI
/// strings), so that they are never late.
pub fn preload_letters(s: &str) {
    EXTRA_READY.with(|ready| {
        let mut ready = ready.borrow_mut();
        for c in s.chars().filter(|c| !c.is_ascii()) {
            if !ready.contains(c) {
                ready.push(c);
            }
        }
    });
}

/// Whether every letter of `s` is in the font's atlas at `font_size`. If
/// not, the missing ones are queued for the next frame and the text waits a
/// frame: growing the atlas mid-frame would break text already drawn.
fn letters_ready(s: &str, font_size: u16) -> bool {
    if s.is_ascii() {
        return true;
    }
    EXTRA_READY.with(|ready| {
        let ready = ready.borrow();
        let mut ok = true;
        for c in s.chars().filter(|c| !c.is_ascii() && !ready.contains(*c)) {
            if EXTRA_AT.with(|a| a.borrow().has(font_size, c)) {
                continue;
            }
            ok = false;
            EXTRA_WANTED.with(|w| {
                let mut w = w.borrow_mut();
                if !w.contains(&(font_size, c)) {
                    w.push((font_size, c));
                }
            });
        }
        ok
    })
}

/// The letters the font is rasterised with at every ready size: printable
/// ASCII, then the letters in use beyond it (the `…` a cut line ends with
/// and `preload_letters`), so that text never adds a glyph mid-frame.
pub fn atlas_letters() -> String {
    let mut chars: String = (32u8..127).map(char::from).collect();
    EXTRA_READY.with(|r| chars.push_str(&r.borrow()));
    chars
}

fn rasterise(font_size: u16) {
    measure_text(atlas_letters(), font(), font_size, 1.0);
}

/// Rasterises the glyph sizes and letters requested during the previous
/// frame. Call once per frame before drawing.
pub fn prepare_fonts() {
    // New letters, each at the size it was drawn at.
    let wanted = EXTRA_WANTED.with(|w| std::mem::take(&mut *w.borrow_mut()));
    if !wanted.is_empty() {
        let new = EXTRA_AT.with(|a| letters_to_add(wanted, &a.borrow()));
        let ready = FONT_SIZES.with(|sizes| sizes.borrow().ready.clone());
        for (size, c) in new.into_iter().filter(|(size, _)| ready.contains(size)) {
            measure_text(c.encode_utf8(&mut [0; 4]), font(), size, 1.0);
            EXTRA_AT.with(|a| a.borrow_mut().add(size, c));
        }
    }
    FONT_SIZES.with(|sizes| {
        let mut sizes = sizes.borrow_mut();
        for font_size in std::mem::take(&mut sizes.pending) {
            rasterise(font_size);
            sizes.ready.push(font_size);
        }
    });
}

/// `raster` is the world size the glyphs are rasterised for; animated text
/// passes its resting size so that scaling it does not fill the atlas.
fn text_params(size: f32, raster: f32, color: Color) -> TextParams<'static> {
    // Rasterise at the on-screen size (macroquad applies the DPI factor
    // itself, here capped at 2x), on the rung of GLYPH_LADDER nearest to it,
    // then scale to the requested world size.
    let size = size * TEXT_SCALE;
    let wanted = rung(raster, VIEW_SCALE.with(|s| s.get()), screen_dpi_scale());
    let font_size = FONT_SIZES.with(|sizes| {
        let mut sizes = sizes.borrow_mut();
        if sizes.ready.contains(&wanted) {
            return wanted;
        }
        let nearest = sizes.ready.iter().copied().min_by_key(|s| s.abs_diff(wanted));
        match nearest {
            Some(nearest) => {
                if !sizes.pending.contains(&wanted) {
                    sizes.pending.push(wanted);
                }
                nearest
            }
            // Very first text of the program: nothing is batched yet.
            None => {
                rasterise(wanted);
                sizes.ready.push(wanted);
                wanted
            }
        }
    });
    TextParams {
        font: font(),
        font_size,
        font_scale: size / font_size as f32,
        color,
        ..Default::default()
    }
}

/// Whether every letter of `s` is in the atlas at `size` (so `text_width`
/// measures rather than guesses). Missing letters are queued for the next
/// frame, as drawing would.
pub fn text_ready(s: &str, size: f32) -> bool {
    letters_ready(s, text_params(size, size, pal::WHITE).font_size)
}

pub fn text_width(s: &str, size: f32) -> f32 {
    let p = text_params(size, size, pal::WHITE);
    if !letters_ready(s, p.font_size) {
        // A guess for the one frame until the letters are in.
        return s.chars().count() as f32 * size * TEXT_SCALE * 0.55;
    }
    measure_text(s, p.font, p.font_size, p.font_scale).width
}

/// Draws text with its baseline at `y`, starting at `x`.
pub fn text(s: &str, x: f32, y: f32, size: f32, color: Color) {
    let p = text_params(size, size, color);
    if letters_ready(s, p.font_size) {
        draw_text_ex(s, x, y, p);
    }
}

pub fn angled_label(s: &str, center: Vec2, size: f32, angle: f32, color: Color) {
    let mut p = text_params(size, size, color);
    if letters_ready(s, p.font_size) {
        p.rotation = angle;
        let baseline = Vec2::from_angle(angle);
        let start = center - baseline * (text_width(s, size) * 0.5) + baseline.perp() * (size * 0.34);
        draw_text_ex(s, start.x, start.y, p);
    }
}

/// Text with a dark drop shadow, for labels drawn over scenery.
pub fn text_shadow(s: &str, x: f32, y: f32, size: f32, color: Color) {
    let d = (size * 0.07).max(1.0);
    text(s, x + d, y + d, size, alpha(pal::INK, color.a * 0.85));
    text(s, x, y, size, color);
}

/// Centred [`text_shadow`].
pub fn text_pop(s: &str, cx: f32, y: f32, size: f32, color: Color) {
    text_shadow(s, cx - text_width(s, size) / 2.0, y, size, color);
}

/// Whether the player asked for less motion (settings, or the system's).
pub fn calm() -> bool {
    crate::lobby::reduced_motion()
}

/// `art::ease_back(k)` for a banner sliding in, or at rest at once (1) under
/// reduced motion.
pub fn drop_in(k: f32) -> f32 {
    if calm() {
        1.0
    } else {
        art::ease_back(k)
    }
}

/// A headline over live play (a wave starting, the game ending): a dark
/// plate across the field, edged in `color`, behind near-white text tinted
/// by it, so it reads at 4.5:1 or better over anything the game draws.
/// `title` is baseline-centred at (`cx`, `y`), shrunk to fit `width`; `sub`
/// is an optional smaller line under it, never under the hub's
/// `ui::size::LABEL` on screen; `a` fades the whole banner.
#[allow(clippy::too_many_arguments)]
pub fn banner(title: &str, sub: Option<&str>, cx: f32, y: f32, width: f32, size: f32, color: Color, a: f32) {
    if a <= 0.01 {
        return;
    }
    let room = width - 40.0;
    let shrink = |s: &str, size: f32| {
        let w = text_width(s, size);
        if w > room && w > 0.0 {
            size * room / w
        } else {
            size
        }
    };
    let size = shrink(title, size);
    let least = crate::ui::size::LABEL / view_scale();
    let sub_size = sub.map_or(0.0, |s| shrink(s, (size * 0.42).max(18.0)).max(least));
    let top = y - size * 0.98;
    let h = size * 1.4 + if sub.is_some() { sub_size * 1.5 } else { 0.0 };
    let left = cx - width / 2.0;
    art::rect(left, top, width, h, alpha(pal::INK, 0.66 * a));
    art::rect(left, top, width, 2.0, alpha(color, 0.75 * a));
    art::rect(left, top + h - 2.0, width, 2.0, alpha(color, 0.75 * a));
    text_pop(title, cx, y, size, alpha(tint(color, 0.82), a));
    if let Some(sub) = sub {
        text_pop(sub, cx, y + sub_size * 1.35, sub_size, alpha(pal::WHITE, a));
    }
}

thread_local! {
    static SCRATCH: RefCell<String> = const { RefCell::new(String::new()) };
}

/// Formats into a reused buffer and hands the text to `f`, so that labels
/// which change every frame do not allocate. Use as
/// `label(format_args!("WAVE {}", n), |s| text(s, ...))`; do not nest.
pub fn label<R>(args: std::fmt::Arguments, f: impl FnOnce(&str) -> R) -> R {
    use std::fmt::Write;
    SCRATCH.with(|scratch| {
        let mut s = scratch.borrow_mut();
        s.clear();
        let _ = s.write_fmt(args);
        f(&s)
    })
}

/// Centred text drawn at `size` but rasterised for `rest`, its resting size.
pub fn text_scaled(s: &str, cx: f32, y: f32, size: f32, rest: f32, color: Color) {
    let p = text_params(size, rest, color);
    if !letters_ready(s, p.font_size) {
        return;
    }
    let w = measure_text(s, p.font, p.font_size, p.font_scale).width;
    draw_text_ex(s, cx - w / 2.0, y, p);
}

pub fn text_center(s: &str, cx: f32, y: f32, size: f32, color: Color) {
    text(s, cx - text_width(s, size) / 2.0, y, size, color);
}

// ---------------------------------------------------------------------------
// Effects
// ---------------------------------------------------------------------------

/// What a particle looks like and how it ages.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Bit {
    /// A streak along its velocity.
    Spark,
    /// A shrinking round mote.
    Dot,
    /// A slow puff that grows as it fades.
    Smoke,
    /// A tumbling triangle that falls.
    Shard,
    /// A shock ring that expands to `size`.
    Ring,
    /// A spinning four-point glint.
    Star,
}

struct Particle {
    pos: Vec2,
    vel: Vec2,
    life: f32,
    max_life: f32,
    size: f32,
    color: Color,
    bit: Bit,
    gravity: f32,
    rot: f32,
}

struct Popup {
    pos: Vec2,
    label: String,
    color: Color,
    age: f32,
}

const MAX_PARTICLES: usize = 600;
const POPUP_LIFE: f32 = 1.1;

/// One game's transient effects: particles, floating score labels, screen
/// shake and a full-field flash.
pub struct Fx {
    bits: Vec<Particle>,
    popups: Vec<Popup>,
    shake: f32,
    flash: f32,
    flash_color: Color,
    clock: f32,
}

impl Default for Fx {
    fn default() -> Self {
        Self {
            bits: Vec::with_capacity(MAX_PARTICLES),
            popups: Vec::with_capacity(16),
            shake: 0.0,
            flash: 0.0,
            flash_color: pal::WHITE,
            clock: 0.0,
        }
    }
}

impl Fx {
    pub fn clear(&mut self) {
        self.bits.clear();
        self.popups.clear();
        self.shake = 0.0;
        self.flash = 0.0;
    }

    #[allow(clippy::too_many_arguments)]
    fn push(&mut self, bit: Bit, pos: Vec2, vel: Vec2, life: f32, size: f32, color: Color, gravity: f32) {
        if self.bits.len() < MAX_PARTICLES {
            self.bits.push(Particle {
                pos,
                vel,
                life,
                max_life: life,
                size,
                color,
                bit,
                gravity,
                rot: rnd(0.0, 6.28),
            });
        }
    }

    fn spray(&mut self, bit: Bit, pos: Vec2, color: Color, count: usize, speed: f32, life: (f32, f32), size: (f32, f32), gravity: f32) {
        for _ in 0..count {
            let angle = rnd(0.0, std::f32::consts::TAU);
            let v = rnd(0.25, 1.0) * speed;
            self.push(
                bit,
                pos,
                vec2(angle.cos(), angle.sin()) * v,
                rnd(life.0, life.1),
                rnd(size.0, size.1),
                color,
                gravity,
            );
        }
    }

    /// Sparks flying outwards from `pos`.
    pub fn burst(&mut self, pos: Vec2, color: Color, count: usize, speed: f32) {
        self.spray(Bit::Spark, pos, color, count, speed, (0.25, 0.7), (2.0, 4.5), 0.0);
    }

    /// Tumbling fragments that arc and fall.
    pub fn shards(&mut self, pos: Vec2, color: Color, count: usize, speed: f32) {
        self.spray(Bit::Shard, pos, color, count, speed, (0.45, 0.95), (4.0, 8.0), 520.0);
    }

    pub fn stars(&mut self, pos: Vec2, color: Color, count: usize, speed: f32) {
        self.spray(Bit::Star, pos, color, count, speed, (0.4, 0.9), (5.0, 10.0), 0.0);
    }

    /// Puffs that drift upwards and swell.
    pub fn smoke(&mut self, pos: Vec2, color: Color, count: usize, size: f32) {
        for _ in 0..count {
            let vel = vec2(rnd(-22.0, 22.0), rnd(-46.0, -10.0));
            let at = pos + vec2(rnd(-size, size), rnd(-size, size)) * 0.5;
            self.push(Bit::Smoke, at, vel, rnd(0.5, 1.1), rnd(0.6, 1.1) * size, color, 0.0);
        }
    }

    /// A shock ring that grows to `radius`.
    pub fn ring(&mut self, pos: Vec2, color: Color, radius: f32) {
        self.push(Bit::Ring, pos, Vec2::ZERO, 0.38, radius, color, 0.0);
    }

    /// A single mote with an explicit velocity, for trails and exhaust.
    pub fn puff(&mut self, bit: Bit, pos: Vec2, vel: Vec2, life: f32, size: f32, color: Color) {
        self.push(bit, pos, vel, life, size, color, 0.0);
    }

    /// A full explosion: hot core, ring, sparks, fragments and smoke.
    pub fn explosion(&mut self, pos: Vec2, color: Color, size: f32) {
        crate::sound::explosion(size);
        self.push(Bit::Dot, pos, Vec2::ZERO, 0.16, size * 0.9, pal::WHITE, 0.0);
        self.ring(pos, tint(color, 0.4), size * 1.7);
        self.burst(pos, color, (size * 0.9) as usize, size * 9.0);
        self.burst(pos, pal::WHITE, (size * 0.3) as usize, size * 5.0);
        self.shards(pos, shade(color, 0.7), (size * 0.25) as usize, size * 7.0);
        self.smoke(pos, alpha(shade(color, 0.35), 0.7), (size * 0.2) as usize, size * 0.5);
    }

    pub fn popup(&mut self, pos: Vec2, label: String, color: Color) {
        self.popups.push(Popup {
            pos,
            label,
            color,
            age: 0.0,
        });
    }

    /// Shakes the field by up to `amount` world units, decaying quickly.
    pub fn shake(&mut self, amount: f32) {
        self.shake = self.shake.max(amount);
    }

    pub fn flash(&mut self, color: Color, strength: f32) {
        if strength >= self.flash {
            self.flash = strength;
            self.flash_color = color;
        }
    }

    pub fn update(&mut self, dt: f32) {
        self.clock += dt;
        for p in &mut self.bits {
            p.vel.y += p.gravity * dt;
            p.pos += p.vel * dt;
            let drag = if p.bit == Bit::Shard { 0.8 } else { 2.5 };
            p.vel *= 1.0 - (drag * dt).min(1.0);
            p.rot += dt * 7.0;
            p.life -= dt;
        }
        self.bits.retain(|p| p.life > 0.0);
        for p in &mut self.popups {
            p.age += dt;
        }
        self.popups.retain(|p| p.age < POPUP_LIFE);
        self.shake *= 1.0 - (7.0 * dt).min(1.0);
        if self.shake < 0.05 {
            self.shake = 0.0;
        }
        self.flash = (self.flash - dt * 2.6).max(0.0);
    }

    /// Current shake displacement of the field, in world units.
    pub fn offset(&self) -> Vec2 {
        vec2((self.clock * 83.0).sin(), (self.clock * 67.0).cos()) * self.shake
    }

    pub fn draw(&self) {
        for p in &self.bits {
            let k = p.life / p.max_life;
            match p.bit {
                Bit::Spark => {
                    let tail = p.pos - p.vel * 0.045;
                    art::seg(tail, p.pos, p.size * (0.3 + 0.7 * k), alpha(p.color, k));
                    art::disc(p.pos, p.size * 0.5 * k, alpha(tint(p.color, 0.6), k));
                }
                Bit::Dot => art::disc(p.pos, p.size * (0.3 + 0.7 * k), alpha(p.color, p.color.a * k.sqrt())),
                Bit::Smoke => art::disc(p.pos, p.size * (0.5 + 1.1 * (1.0 - k)), alpha(p.color, p.color.a * 0.6 * k)),
                Bit::Shard => {
                    let f = art::Frame::new(p.pos, p.rot, p.size);
                    f.tri((-0.6, -0.4), (0.7, 0.0), (-0.3, 0.6), alpha(p.color, k.sqrt()));
                }
                Bit::Ring => {
                    let grow = ease_out(1.0 - k);
                    art::ring(p.pos, p.size * grow, 1.0 + 5.0 * k, alpha(p.color, k));
                }
                Bit::Star => art::sparkle(p.pos, p.size * k, p.rot, alpha(p.color, k.sqrt())),
            }
        }
    }

    #[cfg(test)]
    pub fn popup_labels(&self) -> Vec<&str> {
        self.popups.iter().map(|p| p.label.as_str()).collect()
    }

    pub fn draw_popups(&self, size: f32) {
        for p in &self.popups {
            let t = p.age / POPUP_LIFE;
            let hop = (1.0 - (p.age / 0.22).min(1.0)) * 8.0;
            let y = p.pos.y - 44.0 * ease_out(t) + hop;
            let fade = ((1.0 - t) * 3.0).min(1.0);
            text_pop(&p.label, p.pos.x, y, size, alpha(p.color, fade));
        }
    }

    /// The flash, drawn over a field of the given size.
    pub fn draw_flash(&self, size: Vec2) {
        if self.flash > 0.0 {
            art::rect(0.0, 0.0, size.x, size.y, alpha(self.flash_color, self.flash.min(1.0) * 0.6));
        }
    }
}

/// A scripted explosion for the menu previews: `k` runs 0..1 over its life.
pub fn boom(pos: Vec2, k: f32, color: Color, size: f32) {
    if !(0.0..1.0).contains(&k) {
        return;
    }
    let fade = 1.0 - k;
    art::glow(pos, size * (0.8 + k), alpha(color, 0.7 * fade));
    art::ring(pos, size * ease_out(k) * 1.2, 1.0 + 5.0 * fade, alpha(tint(color, 0.5), fade));
    for i in 0..8 {
        let a = i as f32 * 0.785 + 0.3;
        let d = vec2(a.cos(), a.sin());
        let r = size * (0.3 + 1.1 * ease_out(k));
        art::seg(pos + d * r * 0.7, pos + d * r, 3.0 * fade, alpha(color, fade));
    }
    if k < 0.3 {
        art::disc(pos, size * 0.6 * (1.0 - k / 0.3), pal::WHITE);
    }
}

// ---------------------------------------------------------------------------
// Random helpers
// ---------------------------------------------------------------------------

pub fn rnd(low: f32, high: f32) -> f32 {
    macroquad::rand::gen_range(low, high)
}

/// A random index in `0..n` (`n` must be at least 1).
pub fn rnd_index(n: usize) -> usize {
    (macroquad::rand::rand() as usize) % n
}

pub fn chance(p: f32) -> bool {
    rnd(0.0, 1.0) < p
}

pub fn shuffle<T>(items: &mut [T]) {
    for i in (1..items.len()).rev() {
        items.swap(i, rnd_index(i + 1));
    }
}

// ---------------------------------------------------------------------------
// High scores
// ---------------------------------------------------------------------------

/// Integer key/value storage. In the browser it is window.localStorage,
/// reached through the miniquad plugin in `web/arcade_storage.js`; native
/// builds keep the values in memory for the lifetime of the process.
#[cfg(target_arch = "wasm32")]
mod store {
    /// Read by miniquad's loader and compared with the `version` that
    /// `web/arcade_storage.js` registers; bump both together.
    #[no_mangle]
    pub extern "C" fn arcade_storage_crate_version() -> u32 {
        1
    }

    #[link(wasm_import_module = "env")]
    extern "C" {
        fn arcade_store_get(key: *const u8, len: u32) -> i32;
        fn arcade_store_set(key: *const u8, len: u32, value: i32);
    }

    pub fn get(key: &str) -> i32 {
        // SAFETY: the pointer/length pair describes `key`, which outlives the
        // call; the JS side only reads those bytes.
        unsafe { arcade_store_get(key.as_ptr(), key.len() as u32) }
    }

    pub fn set(key: &str, value: i32) {
        // SAFETY: as in `get`.
        unsafe { arcade_store_set(key.as_ptr(), key.len() as u32, value) }
    }
}

#[cfg(not(target_arch = "wasm32"))]
mod store {
    use std::cell::RefCell;
    use std::collections::HashMap;

    thread_local! {
        static VALUES: RefCell<HashMap<String, i32>> = RefCell::new(HashMap::new());
    }

    pub fn get(key: &str) -> i32 {
        VALUES.with(|v| v.borrow().get(key).copied().unwrap_or(0))
    }

    pub fn set(key: &str, value: i32) {
        VALUES.with(|v| v.borrow_mut().insert(key.to_owned(), value));
    }
}

/// A stored integer, 0 when absent (window.localStorage in the browser).
pub fn store_get(key: &str) -> i32 {
    store::get(key)
}

pub fn store_set(key: &str, value: i32) {
    store::set(key, value)
}

/// Best score of one game, persisted under `best.<game id>`.
pub struct HighScore {
    key: String,
    best: u32,
}

impl HighScore {
    pub fn load(game_id: &str) -> Self {
        let key = format!("best.{game_id}");
        let best = store::get(&key).max(0) as u32;
        Self { key, best }
    }

    pub fn best(&self) -> u32 {
        self.best
    }

    /// Records `score` if it beats the stored best. Returns true when it did.
    pub fn submit(&mut self, score: u32) -> bool {
        if score <= self.best {
            return false;
        }
        self.best = score;
        store::set(&self.key, score.min(i32::MAX as u32) as i32);
        true
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use proto::NICKNAME_MAX;

    #[test]
    fn join_waits_for_every_future_and_never_polls_one_that_is_done() {
        use std::future::Future;
        use std::pin::Pin;
        use std::task::{Context, Poll, Waker};
        struct Countdown(u32, u8);
        impl Future for Countdown {
            type Output = u8;
            fn poll(mut self: Pin<&mut Self>, _: &mut Context) -> Poll<u8> {
                assert!(self.0 != u32::MAX, "polled after it was done");
                if self.0 == 0 {
                    self.0 = u32::MAX;
                    Poll::Ready(self.1)
                } else {
                    self.0 -= 1;
                    Poll::Pending
                }
            }
        }
        let mut joined = std::pin::pin!(join([Countdown(0, 1), Countdown(3, 2), Countdown(1, 3)]));
        let mut cx = Context::from_waker(Waker::noop());
        let mut polls = 0;
        let out = loop {
            polls += 1;
            if let Poll::Ready(v) = joined.as_mut().poll(&mut cx) {
                break v;
            }
        };
        assert_eq!((out, polls), ([1, 2, 3], 4));
    }

    fn font() -> &'static FontFile {
        static FONT: std::sync::OnceLock<FontFile> = std::sync::OnceLock::new();
        FONT.get_or_init(FontFile::load)
    }

    pub fn font_width(s: &str, size: f32) -> f32 {
        s.chars().map(|c| font().advance(c)).sum::<f32>() * size * TEXT_SCALE
    }

    pub fn font_rise(s: &str, size: f32) -> (f32, f32) {
        let font = font();
        let (lo, hi) = s.chars().filter_map(|c| font.outline(c)).fold((0.0f32, 0.0f32), |(lo, hi), at| (lo.min(font.i16(at + 4)), hi.max(font.i16(at + 8))));
        let k = size * TEXT_SCALE / font.em();
        (hi * k, -lo * k)
    }

    #[test]
    #[allow(clippy::disallowed_methods, reason = "compares clampf with std's clamp")]
    fn clampf_gives_what_std_s_clamp_gives() {
        let xs = [f32::NEG_INFINITY, f32::MIN, -2.5, -1.0, -0.0, 0.0, f32::MIN_POSITIVE, 0.3, 1.0, 1.5, f32::MAX, f32::INFINITY, f32::NAN];
        let bounds = [(0.0, 1.0), (-1.0, -1.0), (-0.0, 0.0), (0.0, -0.0), (f32::NEG_INFINITY, f32::INFINITY), (-3.0, 2.0), (1.5, 1.5)];
        for x in xs {
            for (lo, hi) in bounds {
                let (ours, std) = (clampf(x, lo, hi), x.clamp(lo, hi));
                assert!(ours.to_bits() == std.to_bits() || (ours.is_nan() && std.is_nan()), "{x} in {lo}..{hi}: {ours} vs {std}");
            }
        }
    }

    #[test]
    fn fixed_writes_what_format_writes() {
        let check = |v: f64, p: u32| assert_eq!(fixed(v, p).to_string(), format!("{:.*}", p as usize, v), "{v:e} with {p}");
        let check32 = |v: f32, p: u32| assert_eq!(fixed(v, p).to_string(), format!("{:.*}", p as usize, v), "{v:e} (f32) with {p}");
        let edge = [
            0.0, -0.0, 0.5, 1.5, 2.5, -2.5, 0.25, 0.35, 0.05, 0.15, 9.95, 99.995, 0.00005, 0.000049999, 0.99995, 0.999949, 1e-300,
            f64::MIN_POSITIVE, 5e-324, f64::MAX, f64::MIN, f32::MAX as f64, 9007199254740993.0, 18446744073709551616.0, 1e20,
            123456789.12345679, -0.0004, f64::INFINITY, f64::NEG_INFINITY, f64::NAN, -f64::NAN,
        ];
        for v in edge {
            for p in 0..=19 {
                check(v, p);
                check32(v as f32, p);
            }
        }
        let mut s = 0x9e37_79b9_7f4a_7c15u64;
        let mut next = move || {
            s ^= s << 13;
            s ^= s >> 7;
            s ^= s << 17;
            s
        };
        for _ in 0..20_000 {
            let p = (next() % 6) as u32;
            check(f64::from_bits(next()), p);
            check32(f32::from_bits(next() as u32), p);
        }
        for _ in 0..100_000 {
            let p = (next() % 5) as u32;
            let v = (next() % 4_000_000) as f64 / 2048.0 - 1000.0;
            check(v, p);
            check32(v as f32, p);
            check((next() % 100_000) as f64 / 1000.0, p);
        }
    }

    #[test]
    #[should_panic(expected = "min > max, or either was NaN")]
    fn clampf_panics_like_std_when_the_bounds_cross() {
        clampf(0.5, 1.0, 0.0);
    }

    #[test]
    #[should_panic(expected = "min > max, or either was NaN")]
    fn clampf_panics_like_std_on_a_nan_bound() {
        clampf(0.5, 0.0, f32::NAN);
    }

    #[test]
    fn upper_writes_what_to_uppercase_writes_for_every_drawable_character() {
        let all: String = (' '..='~').chain(EXTRA_CHARS.chars()).collect();
        for c in all.chars() {
            assert!(drawable(c));
            let s = c.to_string();
            assert_eq!(upper(&s), s.to_uppercase(), "{c} U+{:04X}", c as u32);
        }
        assert_eq!(upper(&all), all.to_uppercase());
        assert_eq!(upper("Tất tay đi, ông ơi"), "TẤT TAY ĐI, ÔNG ƠI");
    }

    #[test]
    fn nicknames_keep_latin_and_vietnamese_letters_and_count_characters() {
        assert_eq!(clean_nickname("Zoë"), "Zoë");
        assert_eq!(clean_nickname("Müller"), "Müller");
        assert_eq!(clean_nickname("  Tiến   Lê "), "Tiến Lê");
        assert_eq!(clean_nickname("Nguyễn_Thị-Ánh.2"), "Nguyễn_Thị-Ánh.2");
        // Characters no font here draws are dropped, not replaced.
        assert_eq!(clean_nickname("Ana🎮!"), "Ana");
        assert_eq!(clean_nickname("Иван"), "");
        // Sixteen characters, however many bytes they take.
        let long = "ỨỨỨỨỨỨỨỨỨỨỨỨỨỨỨỨỨỨỨỨ";
        assert_eq!(clean_nickname(long).chars().count(), NICKNAME_MAX);
        assert!(clean_nickname(long).len() > NICKNAME_MAX);
        assert!(clean_nickname("Tiến Lê").chars().all(drawable));
    }

    #[test]
    fn free_text_letters_are_added_once_and_only_at_the_size_drawn() {
        let mut ready = Letters::default();
        ready.add(16, 'ệ');
        let add = letters_to_add(vec![(16, 'ệ'), (16, 'ầ'), (16, 'ầ'), (22, 'ệ'), (16, '你')], &ready);
        assert_eq!(add, vec![(16, 'ầ'), (22, 'ệ')]);
        assert!(ready.has(16, 'ệ') && !ready.has(22, 'ệ'));
    }

    #[test]
    fn glyphs_come_from_a_short_ladder_within_seven_percent_of_the_wanted_size() {
        for i in 0..=580 {
            let px = 8.0 + i as f32 * 0.1;
            let s = glyph_size(px) as f32;
            assert!((px / s - 1.0).abs() < 0.07, "{px} px drawn from {s}");
        }
        assert_eq!(glyph_size(3.0), 8);
        assert_eq!(glyph_size(400.0), 66);
        assert!(GLYPH_LADDER.windows(2).all(|w| w[0] < w[1]));
    }

    struct FontFile(Vec<u8>);

    impl FontFile {
        fn load() -> Self {
            FontFile(std::fs::read(concat!(env!("CARGO_MANIFEST_DIR"), "/assets/fonts/BeVietnamPro-SemiBold.ttf")).expect("the font file"))
        }
        fn u16(&self, at: usize) -> usize {
            u16::from_be_bytes([self.0[at], self.0[at + 1]]) as usize
        }
        fn i16(&self, at: usize) -> f32 {
            i16::from_be_bytes([self.0[at], self.0[at + 1]]) as f32
        }
        fn u32(&self, at: usize) -> usize {
            u32::from_be_bytes(self.0[at..at + 4].try_into().expect("4 bytes")) as usize
        }
        fn table(&self, tag: &[u8; 4]) -> usize {
            let row = (0..self.u16(4)).map(|i| 12 + 16 * i).find(|&r| &self.0[r..r + 4] == tag).expect("table");
            self.u32(row + 8)
        }
        fn em(&self) -> f32 {
            self.u16(self.table(b"head") + 18) as f32
        }
        fn glyph(&self, c: char) -> usize {
            let cmap = self.table(b"cmap");
            let row = (0..self.u16(cmap + 2)).map(|i| cmap + 4 + 8 * i).find(|&r| self.u16(r) == 3 && self.u16(r + 2) == 1).expect("a (3, 1) cmap");
            let sub = cmap + self.u32(row + 4);
            assert_eq!(self.u16(sub), 4);
            let (segs, c) = (self.u16(sub + 6) / 2, c as usize);
            let i = (0..segs).find(|&i| self.u16(sub + 14 + 2 * i) >= c).expect("a segment");
            let at = |list: usize| sub + 16 + 2 * segs * list + 2 * i;
            let (start, delta, range) = (self.u16(at(1)), self.u16(at(2)), self.u16(at(3)));
            assert!(start <= c, "no glyph for {c:?}");
            let g = if range == 0 { c } else { self.u16(at(3) + range + 2 * (c - start)) };
            let g = (g + delta) & 0xFFFF;
            assert!(g != 0, "no glyph for {c:?}");
            g
        }
        fn advance(&self, c: char) -> f32 {
            let long = self.u16(self.table(b"hhea") + 34);
            self.u16(self.table(b"hmtx") + 4 * self.glyph(c).min(long - 1)) as f32 / self.em()
        }
        fn outline(&self, c: char) -> Option<usize> {
            let g = self.glyph(c);
            let loca = self.table(b"loca");
            let (from, to) = if self.u16(self.table(b"head") + 50) == 1 {
                (self.u32(loca + 4 * g), self.u32(loca + 4 * g + 4))
            } else {
                (2 * self.u16(loca + 2 * g), 2 * self.u16(loca + 2 * g + 2))
            };
            (from != to).then(|| self.table(b"glyf") + from)
        }
        fn bitmap(&self, c: char, px: u16) -> (u32, u32) {
            let k = px as f32 / self.em();
            let Some(at) = self.outline(c) else { return (0, 0) };
            let side = |lo: usize, hi: usize| ((self.i16(at + hi) - self.i16(at + lo)) * k).ceil() as u32 + 1;
            (side(2, 6), side(4, 8))
        }
    }

    // macroquad's glyph atlas: https://github.com/not-fl3/macroquad/blob/8d602d3f8ebb8a3a582ee15d92983bbb81ee3ef6/src/text/atlas.rs
    fn atlas_side(glyphs: &[(u32, u32)]) -> u32 {
        const GAP: u32 = 2;
        let (mut side, mut placed): (u32, Vec<(u32, u32)>) = (512, Vec::new());
        let mut queue: Vec<(u32, u32)> = glyphs.iter().rev().copied().collect();
        let (mut x, mut y, mut line) = (0, 0, 0);
        while let Some((w, h)) = queue.pop() {
            let left = if x + w + GAP <= side {
                line = line.max(h);
                x += w + 2 * GAP;
                x - w - GAP
            } else {
                y += line + 2 * GAP;
                (x, line) = (w + GAP, h);
                GAP
            };
            if y + h > side || left + w > side {
                side *= 2;
                (x, y, line) = (0, 0, 0);
                queue.push((w, h));
                placed.sort_by_key(|&(w, h)| std::cmp::Reverse((h, w)));
                queue.extend(placed.drain(..).rev());
            } else {
                placed.push((w, h));
            }
        }
        side
    }

    #[test]
    fn the_atlas_packing_doubles_like_macroquads() {
        assert_eq!(atlas_side(&[(510, 10)]), 512);
        assert_eq!(atlas_side(&[(511, 10)]), 1024);
        assert_eq!(atlas_side(&[(100, 200), (100, 200), (100, 200)]), 512);
        assert_eq!(atlas_side(&[(100, 300), (100, 300)]), 512);
        assert_eq!(atlas_side(&[(300, 300), (300, 300)]), 1024);
    }

    #[test]
    fn bo_luot_at_body_size_is_58_dp_wide() {
        let w = font_width("Bỏ lượt", crate::theme::ty::BODY);
        assert!((w - 58.0).abs() <= 2.0, "{w} dp");
    }

    #[test]
    fn the_font_draws_every_drawable_character() {
        let font = FontFile::load();
        for c in (' '..='~').chain(EXTRA_CHARS.chars()) {
            font.glyph(c);
        }
    }

    #[test]
    fn every_letter_at_every_type_token_fits_a_4096_atlas_on_any_phone() {
        use crate::theme::ty::*;
        let font = &FontFile::load();
        let letters: Vec<char> = (' '..='~').chain(EXTRA_CHARS.chars()).collect();
        for dpi in [2.0, 3.5] {
            let mut rungs: Vec<u16> = [CAPTION, META, LABEL, BODY, HEAD, TITLE, TITLE_L, DISPLAY]
                .into_iter()
                .flat_map(|token| [0.75, 1.0, 1.25].map(|view| rung(token, view, dpi)))
                .collect();
            rungs.sort_unstable();
            rungs.dedup();
            let glyphs: Vec<(u32, u32)> = rungs.iter().flat_map(|&r| letters.iter().map(move |&c| font.bitmap(c, (r as f32 * dpi).ceil() as u16))).collect();
            assert!(atlas_side(&glyphs) <= 4096, "at {dpi}x, rungs {rungs:?}: {}", atlas_side(&glyphs));
        }
        assert_eq!(rung(32.0, 1.0, 3.5), glyph_size(32.0 * TEXT_SCALE * 2.0 / 3.5));
        assert_eq!(rung(32.0, 1.0, 1.0), glyph_size(32.0 * TEXT_SCALE));
    }
}
