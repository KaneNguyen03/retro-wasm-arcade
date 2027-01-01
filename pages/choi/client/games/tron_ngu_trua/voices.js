import { parts, puff, tone } from '../../sound.js';
import { breathe, snore } from './hear.js';

const SHOTS = {
  creak() {
    tone({ f: 340, g: 190, d: .32, v: .18, type: 'sawtooth', attack: .03, cut: 2200 });
    puff({ f: 1400, g: 700, d: .28, v: .16, q: 6 });
  },
  call() {
    for (const [at, f, g] of [[0, 1700, 2500], [.16, 2300, 1900], [.3, 1800, 2700]]) tone({ at, f, g, d: .12, v: .12, type: 'triangle' });
  },
  gate() {
    tone({ f: 1250, d: .5, v: .07, type: 'sine' });
    tone({ f: 1880, d: .35, v: .04, type: 'sine' });
    puff({ f: 300, g: 120, d: .12, v: .2, type: 'lowpass' });
  },
  caught() {
    tone({ f: 200, g: 212, d: .2, v: .24, type: 'sawtooth', attack: .05, cut: 1100 });
    tone({ at: .2, f: 212, g: 310, d: .3, v: .26, type: 'sawtooth', attack: .04, cut: 1100 });
    puff({ f: 700, g: 1100, d: .5, v: .08, q: 3, attack: .06 });
  },
  best() {
    for (const [i, f] of [523, 659, 784].entries()) tone({ at: i * .13, f, d: .3, v: .14, type: 'sine' });
  },
  mumble() {
    tone({ f: 190, g: 165, d: .24, v: .2, type: 'sawtooth', attack: .06, cut: 900 });
    tone({ at: .26, f: 175, g: 150, d: .3, v: .18, type: 'sawtooth', attack: .06, cut: 900 });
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
  const hum = wave(band(fan, 'bandpass', 430, 1), 'sawtooth', 92);
  air(band(blades, 'bandpass', 560, .7));
  const tick = wave(gain(blades.gain, .4), 'sine', 9);

  const cicadas = gain(out), chorus = gain(cicadas, .55), high = gain(chorus, .6);
  air(band(chorus, 'bandpass', 4600, 9));
  air(band(high, 'bandpass', 5700, 12));
  const tremble = wave(gain(chorus.gain, .35), 'sine', 34);
  wave(gain(chorus.gain, .12), 'sine', 1.1);

  const bike = gain(out), putter = gain(bike, .65);
  const engine = wave(band(putter, 'bandpass', 750, .7), 'sawtooth', 82);
  const low = wave(band(gain(putter, .35), 'lowpass', 260), 'square', 41);
  air(band(gain(putter, .8), 'bandpass', 1100, .7));
  const beat = wave(gain(putter.gain, .3), 'sine', 14);

  const breath = gain(out), rumble = gain(breath), wind = gain(breath);
  const rattle = gain(rumble, .5);
  wave(gain(rattle.gain, .5), 'sawtooth', 38);
  air(band(rattle, 'bandpass', 1250, 3));
  wave(band(rumble, 'bandpass', 330, 2), 'sawtooth', 76);
  air(band(wind, 'bandpass', 1900, 1.5));

  return { fan, hum, tick, cicadas, tremble, high, bike, engine, low, beat, breath, rumble, wind };
}

export function voices() {
  let made = null, phase = 0, breaths = 0, restless = false, mumbledAt = -9, left = false;
  const to = (param, value, ease = .05) => param.setTargetAtTime(value, parts().ctx.currentTime, ease);
  return {
    hear(h, seconds) {
      const audio = parts();
      if (!audio || audio.ctx.state != 'running') return;
      made ??= build(audio);
      to(made.fan.gain, h.fan.level, .05);
      to(made.hum.frequency, 92 * h.fan.pitch, .05);
      to(made.tick.frequency, Math.max(h.fan.tick, .1), .1);
      to(made.cicadas.gain, h.cicadas.level, h.cicadas.level && !h.cicadas.thin ? .15 : .05);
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
      const uneasy = h.breath.mumble > .2, breath = Math.floor(phase) > before, now = audio.ctx.currentTime;
      if (uneasy && breath) breaths += 1;
      if (uneasy && now - mumbledAt >= 1.5 && (!restless || (breath && breaths % 2 == 0))) {
        mumbledAt = now;
        SHOTS.mumble();
      }
      restless = uneasy;
    },
    step(level) {
      if (level) puff({ f: (left = !left) ? 1300 : 1100, g: 600, d: .07, v: level, q: .8, attack: .005 });
    },
    play(name) {
      SHOTS[name]?.();
    },
  };
}
