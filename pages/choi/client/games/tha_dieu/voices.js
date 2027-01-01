import { parts, puff, tone } from '../../sound.js';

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
  best() {
    for (const [i, f] of [587, 784, 1047].entries()) tone({ at: i * .12, f, d: .3, v: .14, type: 'sine' });
  },
};
SHOTS.cut = SHOTS.snap;

function build({ ctx, out, hiss }) {
  const lane = (type, f, q) => {
    const gain = ctx.createGain(), band = ctx.createBiquadFilter();
    gain.gain.value = 0;
    band.type = type;
    band.frequency.value = f;
    band.Q.value = q;
    band.connect(gain).connect(out);
    return { gain: gain.gain, band };
  };
  const wave = (type, to) => {
    const node = ctx.createOscillator();
    node.type = type;
    node.connect(to);
    node.start();
    return node;
  };
  const air = ctx.createBufferSource();
  air.buffer = hiss;
  air.loop = true;
  air.start();
  const flute = lane('lowpass', 900, .5), wind = lane('bandpass', 420, .7), creak = lane('bandpass', 1100, 5);
  air.connect(wind.band);
  const low = wave('triangle', flute.band), high = wave('sine', flute.band), strain = wave('sawtooth', creak.band);
  strain.frequency.value = 46;
  return { flute, wind, creak, low, high };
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
