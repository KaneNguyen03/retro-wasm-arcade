import { parts, puff, tone } from '../../sound.js';

const SHOTS = {
  horn() {
    for (const at of [0, .22]) for (const f of [370, 466]) tone({ at, f, d: .17, v: .13, type: 'sawtooth', cut: 1800 });
  },
  hole() {
    tone({ f: 120, g: 45, d: .25, v: .4, type: 'sine' });
    puff({ f: 900, g: 250, d: .4, v: .3, q: .7 });
  },
  splash() {
    puff({ f: 1800, g: 500, d: .5, v: .3, q: .6 });
    tone({ at: .18, f: 520, g: 330, d: .25, v: .12, type: 'triangle' });
  },
  thanks() {
    for (const [i, f] of [660, 880].entries()) tone({ at: i * .1, f, d: .2, v: .13, type: 'sine' });
  },
  street() {
    for (const [i, f] of [523, 659].entries()) tone({ at: i * .12, f, d: .25, v: .1 });
  },
  stalled() {
    for (const [i, f] of [95, 80, 62].entries()) tone({ at: i * .2, f, g: f * .6, d: .17, v: .3, type: 'sawtooth', cut: 700 });
  },
  drowned() {
    puff({ f: 1200, g: 200, d: .7, v: .3, q: .8 });
    for (const [i, f] of [260, 340, 440, 300].entries()) tone({ at: .25 + i * .13, f, g: f * 1.5, d: .1, v: .16, type: 'sine' });
  },
  best() {
    for (const [i, f] of [523, 659, 784].entries()) tone({ at: i * .13, f, d: .3, v: .14, type: 'sine' });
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
  };

  const engine = gain(out), putter = gain(engine, .7);
  const motor = wave(band(putter, 'bandpass', 620, .7), 'sawtooth', 78);
  const beat = wave(gain(putter.gain, .28), 'sine', 13);
  const cough = gain(putter.gain);
  wave(cough, 'square', 5.3);
  const wade = gain(out), gurgle = gain(out), rain = gain(out), truck = gain(out);
  air(band(wade, 'bandpass', 700, .6));
  air(band(rain, 'highpass', 3800, .5));
  const bubbles = gain(gurgle, .5), bubble = wave(bubbles, 'sine', 330);
  wave(gain(bubble.frequency, 130), 'triangle', 7);
  wave(gain(bubbles.gain, .5), 'square', 9);
  wave(band(truck, 'lowpass', 300), 'sawtooth', 44);
  return { engine, motor, beat, cough, wade, gurgle, rain, truck };
}

export function voices() {
  let made = null;
  const to = (param, value, ease = .06) => param.setTargetAtTime(value, parts().ctx.currentTime, ease);
  return {
    hear(h) {
      const audio = parts();
      if (!audio || audio.ctx.state != 'running') return;
      made ??= build(audio);
      to(made.engine.gain, h.engine.level);
      to(made.motor.frequency, 78 * h.engine.pitch);
      to(made.beat.frequency, 13 * h.engine.pitch);
      to(made.cough.gain, .6 * h.engine.cough);
      for (const name of ['wade', 'gurgle', 'rain', 'truck']) to(made[name].gain, h[name]);
    },
    play(name) {
      SHOTS[name]?.();
    },
  };
}
