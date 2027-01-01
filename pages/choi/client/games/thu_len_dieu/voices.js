import { parts, puff, tone, wires } from '../../sound.js';

const HUM = 262;
const SCALE = [523, 587, 659, 784, 880, 1047];

const SHOTS = {
  touch() {
    puff({ f: 500, g: 160, d: .22, v: .3, type: 'lowpass' });
    tone({ f: 300, g: 120, d: .25, v: .2, type: 'sawtooth', cut: 900 });
  },
  pass() {
    puff({ f: 900, g: 1500, d: .18, v: .08 });
  },
  gust() {
    puff({ f: 350, g: 1000, d: .9, v: .2, q: .8, attack: .3 });
  },
  snap() {
    tone({ f: 1400, g: 180, d: .12, v: .3, type: 'square', cut: 3000 });
    puff({ at: .05, f: 1200, g: 300, d: .6, v: .15 });
  },
  fall() {
    tone({ f: 620, g: 130, d: .9, v: .18, type: 'sine' });
    puff({ at: .85, f: 260, g: 90, d: .25, v: .3, type: 'lowpass' });
  },
  dusk() {
    for (const [i, f] of [784, 659, 587, 523].entries()) tone({ at: i * .22, f, d: .5, v: .13, type: 'sine' });
  },
};
SHOTS.cut = SHOTS.snap;

function build(audio) {
  const { gain, band, wave, air } = wires(audio);
  const flute = gain(audio.out), wind = gain(audio.out), creak = gain(audio.out), breath = band(flute, 'lowpass', 900, .5);
  air(band(wind, 'bandpass', 420, .7));
  wave(band(creak, 'bandpass', 1100, 5), 'sawtooth', 46);
  return { flute, wind, creak, low: wave(breath, 'triangle', HUM), high: wave(breath, 'sine', HUM * 1.5) };
}

export function voices() {
  let made = null;
  return {
    hear(h) {
      const audio = parts();
      if (!audio || audio.ctx.state != 'running') return;
      made ??= build(audio);
      const to = (param, value, ease = .08) => param.setTargetAtTime(value, audio.ctx.currentTime, ease);
      to(made.flute.gain, h.flute);
      to(made.low.frequency, HUM * h.pitch);
      to(made.high.frequency, HUM * 1.5 * h.pitch);
      to(made.wind.gain, h.wind, .15);
      to(made.creak.gain, h.creak);
    },
    letter(row) {
      const f = SCALE[Math.min(Math.max(row, 1), SCALE.length) - 1];
      tone({ f, d: .22, v: .16, type: 'sine' });
      tone({ at: .07, f: f * 1.5, d: .2, v: .1, type: 'sine' });
    },
    play(name) {
      SHOTS[name]?.();
    },
  };
}
