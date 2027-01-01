import { parts, puff, tone } from '../../sound.js';
import { breathe, snore } from './hear.js';

const SHOTS = {
  creak() {
    tone({ f: 340, g: 190, d: .32, v: .22, type: 'sawtooth', attack: .03 });
    puff({ f: 1400, g: 700, d: .28, v: .16, q: 6 });
  },
  call() {
    for (const [at, f, g] of [[0, 1700, 2500], [.16, 2300, 1900], [.3, 1800, 2700]]) tone({ at, f, g, d: .12, v: .2, type: 'triangle' });
  },
  gate() {
    tone({ f: 1250, d: .5, v: .13, type: 'sine' });
    tone({ f: 1880, d: .35, v: .08, type: 'sine' });
    puff({ f: 300, g: 120, d: .12, v: .2, type: 'lowpass' });
  },
  caught() {
    tone({ f: 170, g: 180, d: .2, v: .2, type: 'sawtooth', attack: .05 });
    tone({ at: .2, f: 180, g: 260, d: .3, v: .22, type: 'sawtooth', attack: .04 });
    puff({ f: 700, g: 1100, d: .5, v: .08, q: 3, attack: .06 });
  },
  best() {
    for (const [i, f] of [523, 659, 784].entries()) tone({ at: i * .13, f, d: .3, v: .14, type: 'sine' });
  },
  mumble() {
    tone({ f: 150, g: 128, d: .24, v: .1, type: 'sawtooth', attack: .06 });
    tone({ at: .26, f: 138, g: 120, d: .3, v: .09, type: 'sawtooth', attack: .06 });
  },
};

function build({ ctx, out, hiss }) {
  const gain = (to, level = 0) => {
    const node = ctx.createGain();
    node.gain.value = level;
    node.connect(to);
    return node;
  };
  const band = (to, type, f, q = 1) => {
    const node = ctx.createBiquadFilter();
    node.type = type;
    node.frequency.value = f;
    node.Q.value = q;
    node.connect(to);
    return node;
  };
  const wave = (to, type, f) => {
    const node = ctx.createOscillator();
    node.type = type;
    node.frequency.value = f;
    node.connect(to);
    node.start();
    return node;
  };
  const air = to => {
    const node = ctx.createBufferSource();
    node.buffer = hiss;
    node.loop = true;
    node.connect(to);
    node.start();
    return node;
  };

  const fan = gain(out), blades = gain(fan, .6);
  wave(band(fan, 'lowpass', 240), 'sawtooth', 92);
  air(band(blades, 'bandpass', 520, .7));
  const tick = wave(gain(blades.gain, .4), 'sine', 9);

  const cicadas = gain(out), chorus = gain(cicadas, .55), high = gain(chorus, .6);
  air(band(chorus, 'bandpass', 4600, 9));
  air(band(high, 'bandpass', 5700, 12));
  const tremble = wave(gain(chorus.gain, .35), 'sine', 34);
  wave(gain(chorus.gain, .12), 'sine', 1.1);

  const bike = gain(out), putter = gain(bike, .65);
  const engine = wave(band(putter, 'lowpass', 700), 'sawtooth', 82);
  const low = wave(band(putter, 'lowpass', 260), 'square', 41);
  air(band(gain(bike, .5), 'lowpass', 320));
  const beat = wave(gain(putter.gain, .3), 'sine', 14);

  const breath = gain(out), rumble = gain(breath), wind = gain(breath);
  wave(band(rumble, 'lowpass', 170), 'sawtooth', 66);
  air(band(rumble, 'bandpass', 230, 2));
  air(band(wind, 'lowpass', 520));

  return { fan, tick, cicadas, tremble, high, bike, engine, low, beat, breath, rumble, wind };
}

export function voices() {
  let made = null, phase = 0, mumbled = 0;
  const to = (param, value, ease = .05) => param.setTargetAtTime(value, parts().ctx.currentTime, ease);
  return {
    hear(h, seconds) {
      const audio = parts();
      if (!audio || audio.ctx.state != 'running') return;
      made ??= build(audio);
      to(made.fan.gain, h.fan.level, .08);
      to(made.tick.frequency, Math.max(h.fan.tick, .1), .1);
      to(made.cicadas.gain, h.cicadas.level, h.cicadas.level > made.cicadas.gain.value ? .5 : .08);
      to(made.tremble.frequency, 34 - 18 * h.cicadas.thin, .1);
      to(made.high.gain, .6 * (1 - h.cicadas.thin), .1);
      to(made.bike.gain, h.bike.level, .12);
      to(made.engine.frequency, 82 * h.bike.pitch, .1);
      to(made.low.frequency, 41 * h.bike.pitch, .1);
      to(made.beat.frequency, 14 * h.bike.pitch, .1);
      const before = Math.floor(phase);
      phase = breathe(phase, h.breath, seconds);
      const { rumble, air } = snore(phase);
      to(made.breath.gain, h.breath.level, .1);
      to(made.rumble.gain, rumble, .04);
      to(made.wind.gain, air, .04);
      if (Math.floor(phase) > before && h.breath.mumble > .2 && ++mumbled % 2 == 0) SHOTS.mumble();
    },
    step(level) {
      if (level) puff({ f: 900, g: 500, d: .07, v: level, type: 'lowpass', attack: .005 });
    },
    play(name) {
      SHOTS[name]?.();
    },
  };
}
