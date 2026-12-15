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

use crate::common::{clampf, store_get, store_set};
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
    /// A card dealt onto the felt.
    CardDeal,
    /// Cards played onto the pile: one slap per card, 1 to `SLAPS`.
    Slap(u8),
    /// A knuckle on the table: a pass or a check.
    Knock,
    /// Chips pushed out: one click per chip, 1 to `CHIPS`.
    Chips(u8),
    /// A hand folded away.
    Fold,
    /// A card turned over.
    Flip,
    /// A move the rules refuse.
    Invalid,
    /// A card picked: a note up the scale for each picked, 0 to `PICKS - 1`.
    Pick(u8),
    /// A card put back.
    Unpick,
    /// The player's turn has come.
    YourTurn,
    /// A second of the player's last five ticking away.
    TimerTick,
    /// The player's last second.
    TimerLast,
}

/// Notes `Sfx::Pick` climbs, one a card.
pub const PICKS: u8 = 6;

/// Most cards one `Sfx::Slap` sounds.
pub const SLAPS: u8 = 5;
/// Most clicks one `Sfx::Chips` sounds.
pub const CHIPS: u8 = 6;

const ALL: [Sfx; 37] = [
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
    Sfx::CardDeal,
    Sfx::Slap(1),
    Sfx::Slap(2),
    Sfx::Slap(3),
    Sfx::Slap(4),
    Sfx::Slap(5),
    Sfx::Knock,
    Sfx::Chips(1),
    Sfx::Chips(2),
    Sfx::Chips(3),
    Sfx::Chips(4),
    Sfx::Chips(5),
    Sfx::Chips(6),
    Sfx::Fold,
    Sfx::Flip,
    Sfx::Invalid,
    Sfx::Pick(0),
    Sfx::Pick(1),
    Sfx::Pick(2),
    Sfx::Pick(3),
    Sfx::Pick(4),
    Sfx::Pick(5),
    Sfx::Unpick,
    Sfx::YourTurn,
    Sfx::TimerTick,
    Sfx::TimerLast,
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
    const fn new(wave: Wave, from: f32, to: f32, start: f32, len: f32, volume: f32) -> Self {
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

    const fn curve(self, curve: f32) -> Self {
        Self { curve, ..self }
    }

    const fn attack(self, attack: f32) -> Self {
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
        *s = clampf(*y, -1.0, 1.0);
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
        _ => card_effect(sfx),
    }
}

fn card_effect(sfx: Sfx) -> Vec<f32> {
    card_recipe(sfx).map_or_else(Vec::new, |(len, cutoff, tones)| render(len, cutoff, &tones))
}

const DEAL: [Tone; 1] = [Tone::new(Wave::Noise, 5200.0, 2600.0, 0.0, 0.03, 0.14).attack(0.002).curve(2.0)];
const SLAP: [Tone; 2] = [
    Tone::new(Wave::Noise, 3200.0, 1300.0, 0.0, 0.05, 0.22).attack(0.002).curve(2.2),
    Tone::new(Wave::Sine, 160.0, 90.0, 0.0, 0.07, 0.10).curve(1.8),
];
const KNOCK: [Tone; 2] = [
    Tone::new(Wave::Sine, 210.0, 150.0, 0.0, 0.08, 0.08).attack(0.003).curve(2.0),
    Tone::new(Wave::Sine, 180.0, 140.0, 0.07, 0.06, 0.05).attack(0.003).curve(2.0),
];
const CHIP: [Tone; 2] = [
    Tone::new(Wave::Triangle, 4100.0, 4100.0, 0.0, 0.014, 0.12).attack(0.001).curve(2.4),
    Tone::new(Wave::Triangle, 3300.0, 3300.0, 0.028, 0.014, 0.12).attack(0.001).curve(2.4),
];
const FOLD: [Tone; 2] = [
    Tone::new(Wave::Triangle, 240.0, 110.0, 0.0, 0.12, 0.07).curve(1.8),
    Tone::new(Wave::Noise, 1800.0, 900.0, 0.0, 0.05, 0.03).attack(0.002),
];
const FLIP: [Tone; 1] = [Tone::new(Wave::Noise, 3000.0, 2400.0, 0.0, 0.02, 0.06).attack(0.002).curve(2.0)];
const INVALID: [Tone; 1] = [Tone::new(Wave::Pulse(0.5), 200.0, 170.0, 0.0, 0.08, 0.09).curve(1.4)];
const UNPICK: [Tone; 1] = [Tone::new(Wave::Sine, 784.0, 784.0, 0.0, 0.028, 0.088).attack(0.003).curve(1.6)];
const YOUR_TURN: [Tone; 2] = [
    Tone::new(Wave::Sine, 587.0, 587.0, 0.0, 0.08, 0.16).attack(0.006).curve(1.4),
    Tone::new(Wave::Sine, 880.0, 880.0, 0.08, 0.13, 0.16).attack(0.006).curve(1.4),
];
const TICK: [Tone; 1] = [Tone::new(Wave::Triangle, 1250.0, 1250.0, 0.0, 0.022, 0.08).attack(0.001).curve(2.0)];
const TICK_LAST: [Tone; 1] = [Tone::new(Wave::Triangle, 1660.0, 1660.0, 0.0, 0.08, 0.11).attack(0.002).curve(1.6)];

fn card_recipe(sfx: Sfx) -> Option<(f32, f32, Vec<Tone>)> {
    let pick;
    let (parts, cutoff, count, gap, fall): (&[Tone], f32, u8, f32, f32) = match sfx {
        Sfx::Pick(k) => {
            let f = 1047.0 * 2f32.powf([0.0, 2.0, 4.0, 7.0, 9.0, 12.0][k.min(PICKS - 1) as usize] / 12.0);
            pick = [Tone::new(Wave::Sine, f, f, 0.0, 0.028, 0.1).attack(0.003).curve(1.6)];
            (&pick, 6000.0, 1, 0.0, 0.0)
        }
        Sfx::Unpick => (&UNPICK, 6000.0, 1, 0.0, 0.0),
        Sfx::YourTurn => (&YOUR_TURN, 6000.0, 2, 0.0, 0.0),
        Sfx::TimerTick => (&TICK, 8000.0, 1, 0.0, 0.0),
        Sfx::TimerLast => (&TICK_LAST, 8000.0, 1, 0.0, 0.0),
        Sfx::CardDeal => (&DEAL, 7000.0, 1, 0.0, 0.0),
        Sfx::Slap(n) => (&SLAP, 5000.0, 2 * n.clamp(1, SLAPS), 0.035, 0.07),
        Sfx::Knock => (&KNOCK, 2500.0, 2, 0.0, 0.0),
        Sfx::Chips(n) => (&CHIP, 9000.0, n.clamp(1, CHIPS), 0.056, 0.12),
        Sfx::Fold => (&FOLD, 2200.0, 2, 0.0, 0.0),
        Sfx::Flip => (&FLIP, 6000.0, 1, 0.0, 0.0),
        Sfx::Invalid => (&INVALID, 1500.0, 1, 0.0, 0.0),
        _ => return None,
    };
    let tones: Vec<Tone> = (0..count as usize)
        .map(|i| {
            let t = parts[i % parts.len()];
            let pass = (i / parts.len()) as f32;
            Tone {
                start: t.start + pass * gap,
                volume: t.volume * (1.0 - fall * pass),
                ..t
            }
        })
        .collect();
    let end = tones.iter().fold(0.0f32, |e, t| e.max(t.start + t.len));
    Some((end + 0.02, cutoff, tones))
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
        2
    }

    #[link(wasm_import_module = "env")]
    extern "C" {
        pub fn arcade_audio_load(id: u32, samples: *const f32, len: u32, rate: u32);
        pub fn arcade_audio_play(id: u32, volume: f32, rate: f32);
        pub fn arcade_audio_setting(effects: u32, music: u32, music_id: u32);
        pub fn arcade_audio_unlocked() -> u32;
        pub fn arcade_audio_hush(on: u32);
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
    static HUSH: Cell<u8> = const { Cell::new(0) };
    static HUSHED: Cell<bool> = const { Cell::new(false) };
    static JITTER: Cell<u32> = const { Cell::new(0x2545_f491) };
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
    let hushed = HUSH.with(|h| h.replace(h.get().saturating_sub(1))) > 0;
    if HUSHED.with(|h| h.replace(hushed)) != hushed {
        #[cfg(target_arch = "wasm32")]
        // SAFETY: a plain number only.
        unsafe {
            js::arcade_audio_hush(hushed as u32)
        }
    }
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
        js::arcade_audio_play(i as u32, clampf(volume, 0.0, 1.0), clampf(pitch, 0.25, 4.0))
    }
    #[cfg(not(target_arch = "wasm32"))]
    let _ = (volume, pitch);
}

/// Plays a card-table effect at `volume`, its rate moved by up to 4% each
/// time, so a run of the same sound does not repeat exactly.
pub fn play_card(sfx: Sfx, volume: f32) {
    let k = JITTER.with(|j| {
        let mut n = Noise(j.get());
        let k = n.next();
        j.set(n.0);
        k
    });
    play_with(sfx, volume, 1.0 + 0.04 * k);
}

/// Cards landing on the pile: one slap for each, up to `SLAPS`.
pub fn slap(cards: usize, volume: f32) {
    play_card(Sfx::Slap(cards.clamp(1, SLAPS as usize) as u8), volume);
}

/// The `k`th card picked (0 the first), softly, a note higher each time;
/// fewer picked than before: a card put back.
pub fn pick(k: Option<usize>) {
    play_with(k.map_or(Sfx::Unpick, |k| Sfx::Pick(k.min(PICKS as usize - 1) as u8)), 0.4, 1.0);
}

/// Chips pushed out: `count` clicks, 1 to `CHIPS`.
pub fn chips(count: u32, volume: f32) {
    play_card(Sfx::Chips(count.clamp(1, CHIPS as u32) as u8), volume);
}

/// Keeps the music down while a card table is on screen. Call it every
/// frame the table is drawn; the music comes back two frames after the
/// calls stop.
pub fn hush_music() {
    HUSH.with(|h| h.set(2));
}

/// Effects asked for so far (after the rate limit), for tests.
#[cfg(test)]
pub fn played() -> u32 {
    PLAYED.with(|p| p.get())
}

/// An explosion sized like `Fx::explosion` (20 to 46): bigger is lower and
/// louder.
pub fn explosion(size: f32) {
    let k = clampf((size - 20.0) / 26.0, 0.0, 1.0);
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

    const STUDIED: &[(f32, f32, f32)] = &[
        (145.0, 52.0, 0.055), (160.0, 58.0, 0.055), (128.0, 46.0, 0.055), (118.0, 40.0, 0.055),
        (165.0, 58.0, 0.055), (180.0, 68.0, 0.055), (190.0, 75.0, 0.09), (112.0, 38.0, 0.11),
        (587.33, 587.33, 0.22), (1650.0, 1650.0, 0.06), (2150.0, 2150.0, 0.06), (1420.0, 1420.0, 0.06),
        (1950.0, 1950.0, 0.06), (4180.0, 3720.0, 0.042), (3480.0, 3097.0, 0.05), (2740.0, 2439.0, 0.06),
        (2080.0, 1851.0, 0.072), (1580.0, 1406.0, 0.088), (6390.0, 5879.0, 0.03), (5340.0, 4913.0, 0.036),
        (4220.0, 3882.0, 0.043), (3260.0, 2999.0, 0.052), (2490.0, 2291.0, 0.063), (225.0, 96.0, 0.042),
        (188.0, 78.0, 0.05), (152.0, 62.0, 0.06), (120.0, 46.0, 0.072), (94.0, 36.0, 0.088),
        (4600.0, 4600.0, 0.019), (3900.0, 3900.0, 0.019), (3200.0, 3200.0, 0.019), (2550.0, 2550.0, 0.019),
        (2050.0, 2050.0, 0.019), (1500.0, 1500.0, 0.032), (1820.0, 1820.0, 0.032), (2140.0, 2140.0, 0.032),
        (2460.0, 2460.0, 0.032), (2780.0, 2780.0, 0.032), (920.0, 340.0, 0.14), (4800.0, 4800.0, 0.07),
        (880.0, 880.0, 0.15), (1174.66, 1174.66, 0.15), (523.25, 523.25, 0.24), (659.25, 659.25, 0.24),
        (783.99, 783.99, 0.24), (2800.0, 2800.0, 0.07), (520.0, 380.0, 0.08), (900.0, 900.0, 0.04),
        (3600.0, 3600.0, 0.05), (330.0, 260.0, 0.12), (880.0, 880.0, 0.16), (1320.0, 1320.0, 0.22),
        (2200.0, 2200.0, 0.05), (2900.0, 2900.0, 0.05), (140.0, 50.0, 0.45), (400.0, 400.0, 0.3),
        (800.0, 800.0, 0.05), (400.0, 400.0, 0.1), (600.0, 600.0, 0.1), (200.0, 200.0, 0.2),
        (400.0, 400.0, 0.2), (1200.0, 1200.0, 0.04), (520.0, 520.0, 0.08), (392.0, 392.0, 0.08),
        (294.0, 294.0, 0.12), (440.0, 440.0, 0.06), (660.0, 660.0, 0.1), (440.0, 880.0, 0.18),
        (880.0, 880.0, 0.07), (660.0, 660.0, 0.07), (880.0, 880.0, 0.09), (900.0, 900.0, 0.03),
        (1397.0, 1397.0, 0.14), (660.0, 660.0, 0.08), (880.0, 880.0, 0.08), (1175.0, 1175.0, 0.16),
        (440.0, 440.0, 0.15), (349.0, 349.0, 0.2),
        (1568.0, 1568.0, 0.5), (2093.0, 2093.0, 0.4), (1047.0, 1047.0, 0.45), (1319.0, 1319.0, 0.45),
        (1568.0, 1568.0, 0.45), (392.0, 392.0, 0.07), (466.0, 466.0, 0.07), (554.0, 554.0, 0.07),
        (659.0, 659.0, 0.07), (784.0, 784.0, 0.07), (932.0, 932.0, 0.07), (523.0, 523.0, 0.1),
        (659.0, 659.0, 0.1), (784.0, 784.0, 0.1), (1047.0, 1047.0, 0.1), (1319.0, 1319.0, 0.1),
        (1568.0, 1568.0, 0.18), (1865.0, 1865.0, 0.18), (2093.0, 2093.0, 0.18), (2349.0, 2349.0, 0.18),
        (523.0, 523.0, 0.15), (659.0, 659.0, 0.15), (784.0, 784.0, 0.15), (1047.0, 1047.0, 0.15),
        (1046.5, 1046.5, 0.42), (523.25, 523.25, 0.42), (523.25, 523.25, 0.4), (659.25, 659.25, 0.4),
        (783.99, 783.99, 0.4), (1046.5, 1046.5, 0.4), (523.25, 523.25, 0.34), (659.25, 659.25, 0.34),
        (783.99, 783.99, 0.34), (659.25, 659.25, 0.56), (783.99, 783.99, 0.56), (587.33, 587.33, 0.34),
        (739.99, 739.99, 0.34), (880.0, 880.0, 0.34), (1174.66, 1174.66, 0.56), (987.77, 987.77, 0.34),
        (1318.51, 1318.51, 0.56), (1046.5, 1046.5, 0.34), (1174.66, 1174.66, 0.34), (1479.98, 1479.98, 0.34),
        (1760.0, 1760.0, 0.34), (2348.32, 2348.32, 0.56), (1567.98, 1567.98, 0.34), (1975.54, 1975.54, 0.34),
        (2637.02, 2637.02, 0.56), (4800.0, 4800.0, 0.055),
    ];

    #[test]
    fn every_card_sound_differs_from_the_studied_games_by_more_than_ten_percent() {
        let near = |a: f32, b: f32| (a - b).abs() <= 0.1 * b;
        let mut checked = 0;
        for sfx in ALL {
            let Some((_, _, tones)) = card_recipe(sfx) else { continue };
            for t in tones {
                checked += 1;
                for &(from, to, len) in STUDIED {
                    assert!(!(near(t.from, from) && near(t.to, to) && near(t.len, len)), "{sfx:?}: {} to {} Hz over {} s is within 10% of {from} to {to} Hz over {len} s", t.from, t.to, t.len);
                }
            }
        }
        assert!(checked >= 10, "only {checked} card tones checked");
    }

    #[test]
    fn card_sounds_scale_with_the_cards_and_chips() {
        let len = |sfx| effect(sfx).len();
        assert!(len(Sfx::Slap(1)) < len(Sfx::Slap(SLAPS)));
        assert!(len(Sfx::Chips(1)) < len(Sfx::Chips(CHIPS)));
        assert!(ALL.contains(&Sfx::Slap(SLAPS)) && ALL.contains(&Sfx::Chips(CHIPS)));
        assert!(!ALL.contains(&Sfx::Slap(SLAPS + 1)) && !ALL.contains(&Sfx::Chips(CHIPS + 1)));
        SETTING.with(|s| s.set(Setting::All));
        let before = played();
        slap(13, 1.0);
        chips(40, 1.0);
        assert_eq!(played(), before + 2, "counts past the top play the biggest clip");
    }

    #[test]
    fn the_music_stays_down_only_while_a_table_keeps_asking() {
        HUSH.with(|h| h.set(0));
        update();
        assert!(!HUSHED.with(|h| h.get()));
        for _ in 0..5 {
            hush_music();
            update();
            assert!(HUSHED.with(|h| h.get()));
        }
        update();
        assert!(HUSHED.with(|h| h.get()), "one frame without a call keeps it down");
        update();
        assert!(!HUSHED.with(|h| h.get()), "back up once the table is gone");
    }
}
