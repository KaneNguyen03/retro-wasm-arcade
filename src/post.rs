//! Glow: the post-processing pass that makes the neon lines bloom.
//!
//! When glow is on, the hub draws the whole frame into an off-screen `scene`
//! target the size of the canvas (see `target()` and `View::apply`). Then:
//!
//! 1. bright pass: the scene is shrunk to a quarter of its width and height,
//!    keeping only what is brighter than `THRESHOLD`;
//! 2. blur: two separable Gaussian passes (across, then down), run twice, all
//!    at quarter size, so the blur costs a sixteenth of a full-size pass;
//! 3. composite: the scene is drawn to the canvas with the blurred light
//!    added on top and a soft vignette towards the corners.
//!
//! The only full-size work is the scene target itself and one composite
//! pass. Glow is off until the player switches it on (key G or settings,
//! remembered in localStorage). When it is off, when frames are slow anyway
//! (`AutoTune`), or when the test hook `?glow=0` asks, the hub draws straight
//! to the canvas as it did before this pass existed.
//! Card tables hold it off unless the player chose it (`begin`, `chosen`).

use crate::common::{store_get, store_set};
use macroquad::miniquad::{ShaderSource, UniformType};
use macroquad::prelude::*;
use std::cell::RefCell;

/// Brightness (of the brightest channel) above which a pixel glows.
const THRESHOLD: f32 = 0.55;
/// How much of the blurred light is added back.
const STRENGTH: f32 = 1.15;
/// How dark the corners get, 0 to 1.
const VIGNETTE: f32 = 0.38;
/// The blur runs at 1/DOWNSCALE of the canvas width and height.
const DOWNSCALE: u32 = 4;
/// Blur passes (each one across and one down).
const BLUR_ROUNDS: usize = 2;

/// localStorage key: 0 never set (off), 1 the player switched glow off, 2 on.
const GLOW_KEY: &str = "fx.glow";

const VERTEX: &str = r#"#version 100
attribute vec3 position;
attribute vec2 texcoord;
varying mediump vec2 uv;
uniform mat4 Model;
uniform mat4 Projection;
void main() {
    gl_Position = Projection * Model * vec4(position, 1.0);
    uv = texcoord;
}
"#;

/// Bright pass with a 4-tap box filter: each bilinear tap averages 2x2
/// source pixels, so the four cover the 4x4 block one output pixel stands for.
const BRIGHT: &str = r#"#version 100
precision mediump float;
varying mediump vec2 uv;
uniform sampler2D Texture;
uniform vec2 Texel;
uniform float Threshold;
void main() {
    vec3 c = texture2D(Texture, uv + Texel * vec2(-1.0, -1.0)).rgb
           + texture2D(Texture, uv + Texel * vec2( 1.0, -1.0)).rgb
           + texture2D(Texture, uv + Texel * vec2(-1.0,  1.0)).rgb
           + texture2D(Texture, uv + Texel * vec2( 1.0,  1.0)).rgb;
    c *= 0.25;
    float peak = max(c.r, max(c.g, c.b));
    float keep = max(peak - Threshold, 0.0) / max(peak, 0.0001);
    gl_FragColor = vec4(c * keep, 1.0);
}
"#;

/// Nine-tap Gaussian in five bilinear taps along `Step`.
const BLUR: &str = r#"#version 100
precision mediump float;
varying mediump vec2 uv;
uniform sampler2D Texture;
uniform vec2 Step;
void main() {
    vec3 c = texture2D(Texture, uv).rgb * 0.2270270270;
    c += texture2D(Texture, uv + Step * 1.3846153846).rgb * 0.3162162162;
    c += texture2D(Texture, uv - Step * 1.3846153846).rgb * 0.3162162162;
    c += texture2D(Texture, uv + Step * 3.2307692308).rgb * 0.0702702703;
    c += texture2D(Texture, uv - Step * 3.2307692308).rgb * 0.0702702703;
    gl_FragColor = vec4(c, 1.0);
}
"#;

const COMPOSITE: &str = r#"#version 100
precision mediump float;
varying mediump vec2 uv;
uniform sampler2D Texture;
uniform sampler2D Bloom;
uniform float Strength;
uniform float Vignette;
void main() {
    vec3 scene = texture2D(Texture, uv).rgb;
    vec3 light = texture2D(Bloom, uv).rgb;
    vec2 d = uv - 0.5;
    float shade = 1.0 - Vignette * smoothstep(0.12, 0.5, dot(d, d));
    gl_FragColor = vec4((scene + light * Strength) * shade, 1.0);
}
"#;

fn material(fragment: &str, uniforms: &[(&str, UniformType)], textures: &[&str]) -> Option<Material> {
    load_material(
        ShaderSource::Glsl {
            vertex: VERTEX,
            fragment,
        },
        MaterialParams {
            uniforms: uniforms.iter().map(|&(name, kind)| UniformDesc::new(name, kind)).collect(),
            textures: textures.iter().map(|&t| t.to_owned()).collect(),
            ..Default::default()
        },
    )
    .ok()
}

/// Why glow is on or off.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Mode {
    /// On, and switched off for the session if frames turn out slow.
    Auto,
    /// On whatever the frame rate (`?glow=1`).
    Forced,
    /// Off: by the player, by `?glow=0`, or because the shaders did not load.
    Off,
    /// Off because frames were slow with it on.
    TooSlow,
}

/// Watches real frame times while glow is on and says when to give up on it.
///
/// It waits out the first `WARMUP` seconds (loading, the first atlas fills),
/// then looks at windows of `WINDOW` seconds. A window whose mean frame time
/// is over `SLOW` means the device cannot keep up: under 40 frames a second
/// with glow on. A frame longer than `HITCH` counts as `HITCH`: a tab coming
/// back to the front after a minute is one slow frame, not a minute, while a
/// device that only manages 4 frames a second still adds up to "too slow".
#[derive(Default, Debug)]
pub struct AutoTune {
    clock: f32,
    total: f32,
    frames: u32,
}

impl AutoTune {
    const WARMUP: f32 = 2.0;
    const WINDOW: f32 = 2.0;
    const SLOW: f32 = 1.0 / 40.0;
    const HITCH: f32 = 0.25;

    /// Feeds one frame's real duration; true when glow should go off.
    pub fn too_slow(&mut self, frame: f32) -> bool {
        let frame = frame.min(Self::HITCH);
        self.clock += frame;
        if self.clock < Self::WARMUP {
            return false;
        }
        self.total += frame;
        self.frames += 1;
        if self.total < Self::WINDOW {
            return false;
        }
        let mean = self.total / self.frames as f32;
        self.total = 0.0;
        self.frames = 0;
        mean > Self::SLOW
    }
}

struct Targets {
    size: (u32, u32),
    scene: RenderTarget,
    a: RenderTarget,
    b: RenderTarget,
}

fn new_target(w: u32, h: u32) -> RenderTarget {
    let rt = render_target(w.max(1), h.max(1));
    rt.texture.set_filter(FilterMode::Linear);
    rt
}

struct Post {
    mode: Mode,
    tune: AutoTune,
    bright: Material,
    blur: Material,
    composite: Material,
    targets: Option<Targets>,
    /// Whether this frame is being drawn into the scene target.
    active: bool,
    /// Whether the player (or `?glow=1`) asked for glow, as opposed to
    /// glow by default.
    chosen: bool,
}

thread_local! {
    static POST: RefCell<Option<Post>> = const { RefCell::new(None) };
    static TARGET: RefCell<Option<RenderTarget>> = const { RefCell::new(None) };
}

/// Loads the shaders. `forced` is the `?glow=` test hook: `Some(true)` keeps
/// glow on whatever the frame rate, `Some(false)` switches it off.
pub fn init(forced: Option<bool>) {
    let stored = store_get(GLOW_KEY);
    let mode = start_mode(forced, stored);
    let chosen = mode == Mode::Forced || (forced.is_none() && stored == 2);
    let bright = material(BRIGHT, &[("Texel", UniformType::Float2), ("Threshold", UniformType::Float1)], &[]);
    let blur = material(BLUR, &[("Step", UniformType::Float2)], &[]);
    let composite = material(
        COMPOSITE,
        &[("Strength", UniformType::Float1), ("Vignette", UniformType::Float1)],
        &["Bloom"],
    );
    let post = match (bright, blur, composite) {
        (Some(bright), Some(blur), Some(composite)) => Some(Post {
            mode,
            tune: AutoTune::default(),
            bright,
            blur,
            composite,
            targets: None,
            active: false,
            chosen,
        }),
        // A GPU that rejects the shaders simply gets no glow.
        _ => None,
    };
    POST.with(|p| *p.borrow_mut() = post);
}

fn start_mode(forced: Option<bool>, stored: i32) -> Mode {
    match forced {
        Some(true) => Mode::Forced,
        Some(false) => Mode::Off,
        None if stored == 2 => Mode::Auto,
        None => Mode::Off,
    }
}

/// Whether this frame is drawn with glow.
pub fn active() -> bool {
    POST.with(|p| p.borrow().as_ref().is_some_and(|p| p.active))
}

/// The player's switch (key G): off, or back on with the frame-rate watch.
pub fn toggle() {
    POST.with(|p| {
        if let Some(post) = p.borrow_mut().as_mut() {
            post.mode = match post.mode {
                Mode::Auto | Mode::Forced => Mode::Off,
                Mode::Off | Mode::TooSlow => Mode::Auto,
            };
            post.tune = AutoTune::default();
            post.chosen = post.mode != Mode::Off;
            store_set(GLOW_KEY, if post.chosen { 2 } else { 1 });
        }
    });
}

/// The render target this frame draws into, `None` for the canvas.
/// `View::apply` puts it on every camera.
pub fn target() -> Option<RenderTarget> {
    TARGET.with(|t| t.borrow().clone())
}

/// Whether the player switched glow on (or `?glow=1` pins it), rather than
/// leaving it at its default.
pub fn chosen() -> bool {
    POST.with(|p| p.borrow().as_ref().is_some_and(|p| p.chosen))
}

/// Starts a frame: picks the canvas or the scene target. `real_dt` is the
/// real duration of the last frame, for the frame-rate watch; `hold` keeps
/// this frame without glow whatever the mode.
pub fn begin(real_dt: f32, hold: bool) {
    POST.with(|p| {
        let mut p = p.borrow_mut();
        let Some(post) = p.as_mut() else { return };
        if post.mode == Mode::Auto && post.active && post.tune.too_slow(real_dt) {
            post.mode = Mode::TooSlow;
        }
        post.active = !hold && matches!(post.mode, Mode::Auto | Mode::Forced);
        if !post.active {
            // Free the targets' memory; they are rebuilt if glow comes back.
            post.targets = None;
            TARGET.with(|t| *t.borrow_mut() = None);
            return;
        }
        let (sw, sh) = macroquad::miniquad::window::screen_size();
        let size = (sw.round().max(1.0) as u32, sh.round().max(1.0) as u32);
        if post.targets.as_ref().is_none_or(|t| t.size != size) {
            let (qw, qh) = (size.0.div_ceil(DOWNSCALE), size.1.div_ceil(DOWNSCALE));
            post.targets = Some(Targets {
                size,
                scene: new_target(size.0, size.1),
                a: new_target(qw, qh),
                b: new_target(qw, qh),
            });
        }
        let scene = post.targets.as_ref().map(|t| t.scene.clone());
        TARGET.with(|t| *t.borrow_mut() = scene);
        set_camera(&Camera2D {
            render_target: target(),
            ..Default::default()
        });
        clear_background(BLACK);
    });
}

/// Draws `src` over the whole of `dst` (or the canvas) with `material`.
fn pass(src: &Texture2D, dst: Option<&RenderTarget>, material: &Material) {
    // Every pass uses the same mapping, (0, 0)..(1, 1), y down. A
    // render-target camera puts y = 0 on the texture's first row, and the
    // canvas camera puts it at the top of the screen; the scene was drawn the
    // same way (`View::apply`), so no pass flips the picture.
    set_camera(&Camera2D {
        zoom: vec2(2.0, 2.0),
        target: vec2(0.5, 0.5),
        render_target: dst.cloned(),
        ..Default::default()
    });
    gl_use_material(material);
    draw_texture_ex(
        src,
        0.0,
        0.0,
        WHITE,
        DrawTextureParams {
            dest_size: Some(vec2(1.0, 1.0)),
            ..Default::default()
        },
    );
    gl_use_default_material();
}

/// Ends a frame: blooms the scene onto the canvas, when glow is on. Draws
/// after it go straight to the canvas; a second call does nothing more.
pub fn end() {
    POST.with(|p| {
        let p = p.borrow();
        let Some(post) = p.as_ref() else { return };
        let Some(t) = post.targets.as_ref().filter(|_| post.active && target().is_some()) else {
            return;
        };
        // SAFETY: macroquad is single-threaded and the reference does not
        // outlive this statement.
        unsafe { get_internal_gl() }.quad_gl.scissor(None);
        let (w, h) = t.size;
        let quarter = vec2(t.a.texture.width(), t.a.texture.height());

        post.bright.set_uniform("Texel", vec2(1.0 / w as f32, 1.0 / h as f32));
        post.bright.set_uniform("Threshold", THRESHOLD);
        pass(&t.scene.texture, Some(&t.a), &post.bright);
        for _ in 0..BLUR_ROUNDS {
            post.blur.set_uniform("Step", vec2(1.0 / quarter.x, 0.0));
            pass(&t.a.texture, Some(&t.b), &post.blur);
            post.blur.set_uniform("Step", vec2(0.0, 1.0 / quarter.y));
            pass(&t.b.texture, Some(&t.a), &post.blur);
        }
        post.composite.set_uniform("Strength", STRENGTH);
        post.composite.set_uniform("Vignette", VIGNETTE);
        post.composite.set_texture("Bloom", t.a.texture.clone());
        pass(&t.scene.texture, None, &post.composite);
    });
    TARGET.with(|t| *t.borrow_mut() = None);
    set_default_camera();
}

#[cfg(test)]
mod tests {
    use super::{start_mode, AutoTune, Mode};

    #[test]
    fn glow_starts_off_unless_the_player_switched_it_on() {
        assert_eq!(start_mode(None, 0), Mode::Off, "the default");
        assert_eq!(start_mode(None, 1), Mode::Off);
        assert_eq!(start_mode(None, 2), Mode::Auto, "a player who chose glow keeps it");
        assert_eq!(start_mode(Some(true), 0), Mode::Forced);
        assert_eq!(start_mode(Some(false), 2), Mode::Off);
    }

    #[test]
    fn auto_tune_keeps_glow_at_sixty_frames_a_second() {
        let mut tune = AutoTune::default();
        assert!((0..60 * 30).all(|_| !tune.too_slow(1.0 / 60.0)));
    }

    #[test]
    fn auto_tune_gives_up_on_a_slow_device_after_the_warmup() {
        let mut tune = AutoTune::default();
        let mut gave_up_at = None;
        for frame in 0..200 {
            if tune.too_slow(1.0 / 20.0) {
                gave_up_at = Some(frame as f32 / 20.0);
                break;
            }
        }
        let at = gave_up_at.expect("20 fps is too slow for glow");
        assert!((AutoTune::WARMUP..=AutoTune::WARMUP + AutoTune::WINDOW + 0.2).contains(&at), "gave up at {at} s");
    }

    #[test]
    fn auto_tune_ignores_a_tab_coming_back_from_the_background() {
        let mut tune = AutoTune::default();
        assert!((0..60 * 5).all(|_| !tune.too_slow(1.0 / 60.0)));
        // Hidden for a minute: the first frame back reports a long gap.
        assert!(!tune.too_slow(60.0));
        assert!((0..60 * 10).all(|_| !tune.too_slow(1.0 / 60.0)));
    }

    #[test]
    fn auto_tune_gives_up_on_a_device_slower_than_the_hitch_limit() {
        // 3 fps: every frame is longer than HITCH, and it is still too slow.
        let mut tune = AutoTune::default();
        let gave_up = (0..40).position(|_| tune.too_slow(0.33));
        let frames = gave_up.expect("3 fps is too slow for glow");
        assert!(frames < 20, "gave up only after {frames} frames");
    }

    #[test]
    fn auto_tune_ignores_a_slow_start() {
        // Loading hitches in the first seconds do not count.
        let mut tune = AutoTune::default();
        assert!((0..10).all(|_| !tune.too_slow(0.15)));
        assert!((0..60 * 10).all(|_| !tune.too_slow(1.0 / 60.0)));
    }
}
