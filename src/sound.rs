//! Sound: every effect and the music loop are synthesised here at start-up,
//! sfxr-style (oscillators, pitch slides, envelopes, noise), so the arcade
//! ships no audio files. The samples go to the page once, through the
//! miniquad plugin `web/arcade_audio.js`, which plays them with Web Audio.
//!
//! Browsers keep audio locked until the player interacts with the page; the
//! plugin unlocks it on the first click, tap or key. Until then `play` is a
//! no-op, as it is in native builds (`cargo test`).
//!
//! The player picks one of three settings with the speaker button or key M:
//! effects and music, effects only, or silence. It is kept in localStorage.
//!
//! Synthesis uses its own noise generator, never `common::rnd`, so sound has
//! no effect on the seeded game randomness the tests and the harness rely on.

use crate::common::{store_get, store_set};
use std::cell::{Cell, RefCell};
use std::f32::consts::TAU;

/// Sample rate of every clip. Low on purpose: these are bleeps, and it keeps
/// start-up synthesis short. Web Audio resamples to the device rate.
pub const RATE: u32 = 22_050;
const RATE_F: f32 = RATE as f32;

/// The events that make a sound.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Sfx {
    /// The pointer moves onto another menu card or button.
    Move,
    /// A game is chosen, a panel button is pressed.
    Select,
    /// Back to the menu, pause.
    Back,
    /// Points scored.
    Score,
    /// A big bonus: a wave or a level cleared.
    Bonus,
    /// The player's own action: fire, drop the hook, set a charge.
    Shoot,
    /// Something hits the player or bounces off.
    Hit,
    /// Something blows up.
    Explosion,
    Win,
    Lose,
    /// A soft heartbeat: suspense while cards are still to come.
    Beat,
}

const ALL: [Sfx; 11] = [
    Sfx::Move,
    Sfx::Select,
    Sfx::Back,
    Sfx::Score,
    Sfx::Bonus,
    Sfx::Shoot,
    Sfx::Hit,
    Sfx::Explosion,
    Sfx::Win,
    Sfx::Lose,
    Sfx::Beat,
];
/// Clip id of the music loop; effects use their index in `ALL`.
const MUSIC: u32 = ALL.len() as u32;

/// What the player hears.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Setting {
    All,
    EffectsOnly,
    Silent,
}

impl Setting {
    fn from_stored(v: i32) -> Self {
        match v {
            1 => Setting::EffectsOnly,
            2 => Setting::Silent,
            _ => Setting::All,
        }
    }

    fn stored(self) -> i32 {
        self as i32
    }

    pub fn next(self) -> Self {
        match self {
            Setting::All => Setting::EffectsOnly,
            Setting::EffectsOnly => Setting::Silent,
            Setting::Silent => Setting::All,
        }
    }
}

const SETTING_KEY: &str = "audio.mode";

// ---------------------------------------------------------------------------
// Synthesis
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, PartialEq)]
enum Wave {
    /// Pulse with the given duty cycle, 0..1.
    Pulse(f32),
    Triangle,
    Sine,
    /// Sample-and-hold noise, re-drawn `freq` times a second.
    Noise,
}

/// One note: an oscillator whose pitch slides from `from` to `to` (Hz,
/// exponentially) under an attack/decay envelope.
#[derive(Clone, Copy)]
struct Tone {
    wave: Wave,
    from: f32,
    to: f32,
    /// Seconds.
    start: f32,
    len: f32,
    attack: f32,
    volume: f32,
    /// Vibrato depth (fraction of the pitch) and rate (Hz).
    vibrato: (f32, f32),
    /// Envelope shape after the attack: 1 linear, higher falls faster.
    curve: f32,
}

impl Tone {
    fn new(wave: Wave, from: f32, to: f32, start: f32, len: f32, volume: f32) -> Self {
        Tone {
            wave,
            from,
            to,
            start,
            len,
            attack: 0.004,
            volume,
            vibrato: (0.0, 0.0),
            curve: 1.6,
        }
    }

    fn curve(self, curve: f32) -> Self {
        Self { curve, ..self }
    }

    fn attack(self, attack: f32) -> Self {
        Self { attack, ..self }
    }

    fn vibrato(self, depth: f32, rate: f32) -> Self {
        Self {
            vibrato: (depth, rate),
            ..self
        }
    }
}

/// A small xorshift generator for noise; fixed seed, so clips are the same
/// on every start.
struct Noise(u32);

impl Noise {
    fn next(&mut self) -> f32 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        self.0 = x;
        (x as f32 / u32::MAX as f32) * 2.0 - 1.0
    }
}

/// Adds `tone` into `out`, which starts at time 0.
fn add(out: &mut [f32], tone: Tone, noise: &mut Noise) {
    let first = (tone.start * RATE_F) as usize;
    let count = (tone.len * RATE_F) as usize;
    let mut phase = 0.0f32;
    let mut held = noise.next();
    let ratio = tone.to / tone.from;
    for i in 0..count {
        let Some(slot) = out.get_mut(first + i) else { break };
        let t = i as f32 / RATE_F;
        let k = i as f32 / count as f32;
        let mut freq = tone.from * ratio.powf(k);
        if tone.vibrato.0 > 0.0 {
            freq *= 1.0 + tone.vibrato.0 * (t * tone.vibrato.1 * TAU).sin();
        }
        let before = phase;
        phase = (phase + freq / RATE_F).fract();
        let wave = match tone.wave {
            Wave::Pulse(duty) => {
                if phase < duty {
                    1.0
                } else {
                    -1.0
                }
            }
            Wave::Triangle => 1.0 - 4.0 * (phase - 0.5).abs(),
            Wave::Sine => (phase * TAU).sin(),
            Wave::Noise => {
                if phase < before {
                    held = noise.next();
                }
                held
            }
        };
        let env = if t < tone.attack {
            t / tone.attack
        } else {
            (1.0 - (t - tone.attack) / (tone.len - tone.attack).max(1e-4)).max(0.0).powf(tone.curve)
        };
        *slot += wave * env * tone.volume;
    }
}

/// Renders tones into a clip `len` seconds long, softened by a one-pole
/// low-pass at `cutoff` Hz and kept inside -1..1.
fn render(len: f32, cutoff: f32, tones: &[Tone]) -> Vec<f32> {
    let mut out = vec![0.0; (len * RATE_F) as usize];
    let mut noise = Noise(0x9e37_79b9);
    for &tone in tones {
        add(&mut out, tone, &mut noise);
    }
    low_pass(&mut out, cutoff, &mut 0.0);
    fade_out(&mut out);
    out
}

/// A one-pole low-pass at `cutoff` Hz, then a clamp to -1..1. `y` is the
/// filter's state, carried from the previous block of the same clip.
fn low_pass(out: &mut [f32], cutoff: f32, y: &mut f32) {
    let a = 1.0 - (-TAU * cutoff / RATE_F).exp();
    for s in out {
        *y += a * (*s - *y);
        *s = y.clamp(-1.0, 1.0);
    }
}

/// A few milliseconds of fade at the end, so no clip ends on a click.
fn fade_out(out: &mut [f32]) {
    let fade = (0.004 * RATE_F) as usize;
    let n = out.len();
    for i in 0..fade.min(n) {
        out[n - 1 - i] *= i as f32 / fade as f32;
    }
}

/// Frequency of a note, in semitones from A4 (440 Hz).
fn note(semitones: i32) -> f32 {
    440.0 * 2f32.powf(semitones as f32 / 12.0)
}

/// Synthesises one effect.
fn effect(sfx: Sfx) -> Vec<f32> {
    use Wave::*;
    match sfx {
        Sfx::Move => render(0.06, 6000.0, &[Tone::new(Pulse(0.25), 880.0, 1040.0, 0.0, 0.05, 0.18).curve(2.0)]),
        Sfx::Select => render(
            0.2,
            7000.0,
            &[
                Tone::new(Pulse(0.5), note(3), note(3), 0.0, 0.07, 0.22),
                Tone::new(Pulse(0.5), note(10), note(10), 0.06, 0.13, 0.22),
                Tone::new(Triangle, note(-9), note(-9), 0.0, 0.18, 0.3),
            ],
        ),
        Sfx::Back => render(
            0.16,
            5000.0,
            &[
                Tone::new(Pulse(0.5), note(5), note(5), 0.0, 0.06, 0.2),
                Tone::new(Pulse(0.5), note(-2), note(-4), 0.05, 0.1, 0.2),
            ],
        ),
        Sfx::Score => render(
            0.26,
            8000.0,
            &[
                Tone::new(Pulse(0.5), note(14), note(14), 0.0, 0.06, 0.2),
                Tone::new(Pulse(0.5), note(21), note(21), 0.05, 0.2, 0.2).curve(2.2),
                Tone::new(Sine, note(26), note(26), 0.05, 0.2, 0.12),
            ],
        ),
        Sfx::Bonus => {
            let mut tones: Vec<Tone> = [0, 4, 7, 12, 16]
                .iter()
                .enumerate()
                .map(|(i, &n)| Tone::new(Pulse(0.25), note(n + 3), note(n + 3), i as f32 * 0.06, 0.16, 0.2))
                .collect();
            tones.push(Tone::new(Triangle, note(-9), note(-9), 0.0, 0.45, 0.35));
            tones.push(Tone::new(Sine, note(27), note(27), 0.24, 0.3, 0.12).vibrato(0.01, 9.0));
            render(0.56, 7000.0, &tones)
        }
        Sfx::Shoot => render(
            0.16,
            6000.0,
            &[
                Tone::new(Pulse(0.5), 1250.0, 260.0, 0.0, 0.14, 0.2).curve(1.2),
                Tone::new(Noise, 6000.0, 2000.0, 0.0, 0.05, 0.08),
            ],
        ),
        Sfx::Hit => render(
            0.24,
            3500.0,
            &[
                Tone::new(Noise, 3200.0, 900.0, 0.0, 0.16, 0.45),
                Tone::new(Pulse(0.5), 240.0, 70.0, 0.0, 0.22, 0.3).curve(1.2),
            ],
        ),
        Sfx::Explosion => render(
            0.75,
            2600.0,
            &[
                Tone::new(Noise, 2400.0, 160.0, 0.0, 0.72, 0.7).curve(1.8),
                Tone::new(Sine, 110.0, 32.0, 0.0, 0.5, 0.6).curve(1.4),
                Tone::new(Noise, 7000.0, 3000.0, 0.0, 0.06, 0.3),
            ],
        ),
        Sfx::Win => {
            // A rising fanfare: three quick notes, then a held chord.
            let mut tones = Vec::new();
            for (i, &n) in [0, 4, 7].iter().enumerate() {
                tones.push(Tone::new(Pulse(0.5), note(n + 3), note(n + 3), i as f32 * 0.11, 0.12, 0.18));
            }
            for &n in &[12, 16, 19] {
                tones.push(Tone::new(Pulse(0.25), note(n + 3), note(n + 3), 0.33, 0.7, 0.12).vibrato(0.006, 6.0).curve(1.2));
            }
            tones.push(Tone::new(Triangle, note(-9), note(-9), 0.33, 0.7, 0.4).curve(1.2));
            render(1.1, 6500.0, &tones)
        }
        Sfx::Beat => render(
            0.4,
            900.0,
            &[
                Tone::new(Sine, 95.0, 48.0, 0.0, 0.13, 0.9).curve(1.4),
                Tone::new(Sine, 82.0, 44.0, 0.17, 0.14, 0.65).curve(1.4),
            ],
        ),
        Sfx::Lose => {
            // Three falling notes, the last sagging away with a wobble.
            let mut tones = Vec::new();
            for (i, &n) in [2, -1, -5].iter().enumerate() {
                tones.push(Tone::new(Pulse(0.5), note(n), note(n), i as f32 * 0.18, 0.17, 0.2));
            }
            tones.push(Tone::new(Pulse(0.5), note(-8), note(-15), 0.54, 0.6, 0.2).vibrato(0.02, 7.0).curve(1.0));
            tones.push(Tone::new(Triangle, note(-20), note(-27), 0.54, 0.6, 0.35).curve(1.0));
            render(1.2, 4000.0, &tones)
        }
    }
}

/// Beats per minute of the music loop.
const BPM: f32 = 108.0;
/// Bars in the loop; four beats each.
const BARS: usize = 8;

/// Seconds the music loop lasts.
pub fn music_seconds() -> f32 {
    BARS as f32 * 4.0 * 60.0 / BPM
}

/// Samples in one bar of the music loop.
fn bar_samples() -> usize {
    (music_seconds() * RATE_F) as usize / BARS
}

/// The music loop is built one bar at a time, one bar a frame, and only once
/// audio has been unlocked: synthesising all of it at start-up delayed the
/// first frame by tens of milliseconds. Every note ends inside its bar, so
/// bars are independent apart from the low-pass filter, whose state is
/// carried from bar to bar.
#[derive(Default)]
struct MusicBuild {
    samples: Vec<f32>,
    bar: usize,
    filter: f32,
}

impl MusicBuild {
    /// Synthesises the next bar; returns the whole loop after the last one.
    fn step(&mut self) -> Option<Vec<f32>> {
        if self.bar >= BARS {
            return None;
        }
        let mut block = music_bar(self.bar);
        low_pass(&mut block, 5000.0, &mut self.filter);
        self.samples.extend_from_slice(&block);
        self.bar += 1;
        if self.bar < BARS {
            return None;
        }
        fade_out(&mut self.samples);
        Some(std::mem::take(&mut self.samples))
    }
}

/// One bar of the music loop, unfiltered: a soft bass line, a quiet
/// arpeggio and a tick of hats over A minor, F, C, G (two bars each).
fn music_bar(bar: usize) -> Vec<f32> {
    use Wave::*;
    let beat = 60.0 / BPM;
    let sixteenth = beat / 4.0;
    // Chord roots in semitones from A4, and the chord's shape.
    let chords: [(i32, [i32; 3]); 4] = [(-12, [0, 3, 7]), (-16, [0, 4, 7]), (-9, [0, 4, 7]), (-14, [0, 4, 7])];
    let mut tones = Vec::new();
    let (root, shape) = chords[(bar / 2) % 4];
    // Bass: root and octave in eighths, ducking on the off-beats.
    for e in 0..8 {
        let n = if e % 4 == 3 { root - 12 + 7 } else { root - 12 };
        let volume = if e % 2 == 0 { 0.34 } else { 0.22 };
        tones.push(Tone::new(Triangle, note(n), note(n), e as f32 * beat / 2.0, beat / 2.0 * 0.9, volume).curve(0.7));
    }
    // Arpeggio: chord tones up and down an octave, in sixteenths.
    let pattern = [0, 1, 2, 1, 0, 1, 2, 3, 0, 1, 2, 1, 0, 2, 3, 2];
    for (s, &p) in pattern.iter().enumerate() {
        let n = root + 12 + if p == 3 { 12 } else { shape[p] };
        let accent = if s % 4 == 0 { 0.075 } else { 0.05 };
        tones.push(Tone::new(Pulse(0.25), note(n), note(n), s as f32 * sixteenth, sixteenth * 0.85, accent).curve(2.2));
    }
    // A slow lead on the second bar of each chord.
    if bar % 2 == 1 {
        let n = root + 24 + shape[2];
        tones.push(Tone::new(Sine, note(n), note(n), 0.0, beat * 3.6, 0.06).attack(0.08).vibrato(0.008, 5.0).curve(0.8));
    }
    // Hats on the off-beats.
    for b in 0..4 {
        tones.push(Tone::new(Noise, 9000.0, 9000.0, (b as f32 + 0.5) * beat, 0.04, 0.05).curve(3.0));
    }
    let mut out = vec![0.0; bar_samples()];
    let mut noise = crate::sound::Noise(0x9e37_79b9 ^ bar as u32);
    for tone in tones {
        add(&mut out, tone, &mut noise);
    }
    out
}

/// The whole loop at once, for tests.
#[cfg(test)]
fn music() -> Vec<f32> {
    let mut build = MusicBuild::default();
    loop {
        if let Some(samples) = build.step() {
            return samples;
        }
    }
}

// ---------------------------------------------------------------------------
// Playing
// ---------------------------------------------------------------------------

#[cfg(target_arch = "wasm32")]
mod js {
    /// Read by miniquad's loader and compared with the `version` that
    /// `web/arcade_audio.js` registers; bump both together.
    #[no_mangle]
    pub extern "C" fn arcade_audio_crate_version() -> u32 {
        1
    }

    #[link(wasm_import_module = "env")]
    extern "C" {
        pub fn arcade_audio_load(id: u32, samples: *const f32, len: u32, rate: u32);
        pub fn arcade_audio_play(id: u32, volume: f32, rate: f32);
        pub fn arcade_audio_setting(effects: u32, music: u32, music_id: u32);
        pub fn arcade_audio_unlocked() -> u32;
    }
}

thread_local! {
    static SETTING: Cell<Setting> = const { Cell::new(Setting::All) };
    /// When each effect last played, in seconds, so that a burst of the same
    /// event (a fast-forwarded test, five drones at once) plays it once.
    static LAST: RefCell<[f64; ALL.len()]> = const { RefCell::new([-1.0; ALL.len()]) };
    static PLAYED: Cell<u32> = const { Cell::new(0) };
    /// The music loop while it is being built, `None` once it is loaded.
    static MUSIC_BUILD: RefCell<Option<MusicBuild>> = RefCell::new(Some(MusicBuild::default()));
}

/// Shortest gap between two plays of the same effect, in seconds.
const MIN_GAP: f64 = 0.05;

fn index(sfx: Sfx) -> usize {
    ALL.iter().position(|&s| s == sfx).unwrap_or(0)
}

fn send_setting() {
    let s = setting();
    let (effects, music) = ((s != Setting::Silent) as u32, (s == Setting::All) as u32);
    #[cfg(target_arch = "wasm32")]
    // SAFETY: plain numbers only.
    unsafe {
        js::arcade_audio_setting(effects, music, MUSIC)
    }
    #[cfg(not(target_arch = "wasm32"))]
    let _ = (effects, music, MUSIC);
}

/// Synthesises the effects, hands them to the page and applies the stored
/// setting. Call once at start-up. The music comes later, from `update`.
pub fn init() {
    SETTING.with(|s| s.set(Setting::from_stored(store_get(SETTING_KEY))));
    for (i, &sfx) in ALL.iter().enumerate() {
        load(i as u32, &effect(sfx));
    }
    send_setting();
}

/// Whether the page has unlocked audio (a click, tap or key has happened and
/// the browser let the AudioContext run). Always false in native builds.
fn unlocked() -> bool {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: no arguments; the JS side returns a number.
    let unlocked = unsafe { js::arcade_audio_unlocked() } != 0;
    #[cfg(not(target_arch = "wasm32"))]
    let unlocked = false;
    unlocked
}

/// Call once a frame: once audio is unlocked and music is wanted, builds
/// the music loop one bar a frame and hands it to the page when complete.
pub fn update() {
    if setting() != Setting::All || !unlocked() {
        return;
    }
    let done = MUSIC_BUILD.with(|b| b.borrow_mut().as_mut().and_then(MusicBuild::step));
    if let Some(samples) = done {
        MUSIC_BUILD.with(|b| *b.borrow_mut() = None);
        load(MUSIC, &samples);
    }
}

/// Hands one clip to the page (native builds have nowhere to play it).
fn load(id: u32, samples: &[f32]) {
    #[cfg(target_arch = "wasm32")]
    // SAFETY: the pointer/length pair describes `samples`, which outlives the
    // call; the JS side copies the samples out.
    unsafe {
        js::arcade_audio_load(id, samples.as_ptr(), samples.len() as u32, RATE)
    }
    #[cfg(not(target_arch = "wasm32"))]
    let _ = (id, samples);
}

pub fn setting() -> Setting {
    SETTING.with(|s| s.get())
}

/// Moves to the next setting (all, effects only, silent) and stores it.
pub fn cycle() -> Setting {
    let next = setting().next();
    SETTING.with(|s| s.set(next));
    store_set(SETTING_KEY, next.stored());
    send_setting();
    // Let the player hear that effects are on again.
    play(Sfx::Select);
    next
}

/// Plays an effect at its normal pitch and volume.
pub fn play(sfx: Sfx) {
    play_with(sfx, 1.0, 1.0);
}

/// Plays an effect with a volume (0..1) and a pitch factor (1 is normal,
/// 2 an octave up; it also changes the length).
pub fn play_with(sfx: Sfx, volume: f32, pitch: f32) {
    if setting() == Setting::Silent {
        return;
    }
    let i = index(sfx);
    let now = macroquad::miniquad::date::now();
    let fresh = LAST.with(|last| {
        let mut last = last.borrow_mut();
        let fresh = now - last[i] >= MIN_GAP;
        if fresh {
            last[i] = now;
        }
        fresh
    });
    if !fresh {
        return;
    }
    PLAYED.with(|p| p.set(p.get() + 1));
    #[cfg(target_arch = "wasm32")]
    // SAFETY: plain numbers only.
    unsafe {
        js::arcade_audio_play(i as u32, volume.clamp(0.0, 1.0), pitch.clamp(0.25, 4.0))
    }
    #[cfg(not(target_arch = "wasm32"))]
    let _ = (volume, pitch);
}

/// Effects asked for so far (after the rate limit), for tests.
#[cfg(test)]
pub fn played() -> u32 {
    PLAYED.with(|p| p.get())
}

/// An explosion sized like `Fx::explosion` (20 to 46): bigger is lower and
/// louder.
pub fn explosion(size: f32) {
    let k = ((size - 20.0) / 26.0).clamp(0.0, 1.0);
    play_with(Sfx::Explosion, 0.6 + 0.4 * k, 1.25 - 0.45 * k);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn loud(samples: &[f32]) -> f32 {
        samples.iter().fold(0.0f32, |m, s| m.max(s.abs()))
    }

    #[test]
    fn every_effect_is_short_audible_and_in_range() {
        for sfx in ALL {
            let clip = effect(sfx);
            let seconds = clip.len() as f32 / RATE_F;
            assert!(seconds > 0.03 && seconds <= 1.3, "{sfx:?} lasts {seconds} s");
            assert!(clip.iter().all(|s| s.is_finite() && s.abs() <= 1.0), "{sfx:?} leaves -1..1");
            assert!(loud(&clip) > 0.05, "{sfx:?} is silent");
            // Ends on silence: no click when it stops.
            assert!(clip.last().unwrap().abs() < 1e-3, "{sfx:?} ends on {}", clip.last().unwrap());
        }
    }

    #[test]
    fn the_music_is_built_one_bar_a_step() {
        let mut build = MusicBuild::default();
        for bar in 0..BARS - 1 {
            assert!(build.step().is_none(), "finished early at bar {bar}");
        }
        let clip = build.step().expect("done after the last bar");
        assert_eq!(clip.len(), bar_samples() * BARS);
        assert!(build.step().is_none());
    }

    #[test]
    fn the_music_loop_is_quiet_and_seamless() {
        let clip = music();
        assert_eq!(clip.len(), (music_seconds() * RATE_F) as usize);
        assert!(music_seconds() > 10.0 && music_seconds() < 30.0);
        let peak = loud(&clip);
        assert!(peak > 0.05 && peak <= 1.0, "music peak {peak}");
        // The loop point: both ends close to silence, so no click.
        assert!(clip[0].abs() < 0.02 && clip[clip.len() - 1].abs() < 0.02);
    }

    #[test]
    fn synthesis_is_the_same_on_every_start() {
        // Its own fixed-seed noise, not `common::rnd`: the clips never
        // depend on, or move, the seeded game randomness.
        assert_eq!(effect(Sfx::Explosion), effect(Sfx::Explosion));
        assert_eq!(effect(Sfx::Hit), effect(Sfx::Hit));
    }

    #[test]
    fn the_setting_cycles_through_three_states_and_is_stored() {
        SETTING.with(|s| s.set(Setting::All));
        assert_eq!(cycle(), Setting::EffectsOnly);
        assert_eq!(store_get(SETTING_KEY), 1);
        assert_eq!(cycle(), Setting::Silent);
        let before = played();
        play(Sfx::Hit);
        assert_eq!(played(), before, "silent plays nothing");
        assert_eq!(cycle(), Setting::All);
        assert_eq!(Setting::from_stored(store_get(SETTING_KEY)), Setting::All);
    }

    #[test]
    fn a_burst_of_one_effect_plays_once() {
        SETTING.with(|s| s.set(Setting::All));
        let before = played();
        for _ in 0..10 {
            play(Sfx::Score);
        }
        assert_eq!(played(), before + 1);
    }
}
