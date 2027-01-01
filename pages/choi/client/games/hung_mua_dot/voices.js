import { parts, puff, tone } from '../../sound.js';
import { landings, rainLevel, slosh } from './hear.js';

const LANDS = {
  pot({ f }) {
    tone({ f, g: f * .97, d: .16, v: .1, type: 'triangle', attack: .004 });
    tone({ f: f * 2.7, d: .06, v: .03, type: 'sine', attack: .003 });
  },
  floor() {
    puff({ f: 900, g: 380, d: .09, v: .14, q: 1.2, attack: .004 });
  },
  mat() {
    puff({ f: 420, g: 180, d: .12, v: .2, type: 'lowpass', attack: .006 });
  },
};

const SHOTS = {
  lay() {
    tone({ f: 420, g: 300, d: .07, v: .18, type: 'square', attack: .003, cut: 1500 });
    puff({ f: 1900, g: 900, d: .05, v: .16, q: 3, attack: .003 });
  },
  full() {
    for (const [i, f] of [523, 698, 880].entries()) tone({ at: i * .07, f, d: .16, v: .11, type: 'sine' });
    puff({ at: .6, f: 700, g: 1500, d: .4, v: .12, q: 2, attack: .08 });
  },
  gust() {
    puff({ f: 350, g: 1500, d: .55, v: .3, q: 2.5, attack: .2 });
    tone({ at: .12, f: 300, g: 170, d: .12, v: .18, type: 'square', cut: 1300 });
  },
  cat() {
    tone({ f: 620, g: 880, d: .14, v: .12, type: 'sawtooth', attack: .04, cut: 1900 });
    tone({ at: .14, f: 880, g: 500, d: .24, v: .12, type: 'sawtooth', attack: .02, cut: 1700 });
  },
  roll() {
    puff({ f: 500, g: 260, d: .3, v: .2, q: .8, attack: .08 });
    tone({ at: .1, f: 260, g: 210, d: .28, v: .1, type: 'triangle', attack: .08, cut: 900 });
  },
  pour() {
    puff({ f: 190, g: 60, d: 1.5, v: .5, type: 'lowpass', attack: .04 });
    puff({ at: .25, f: 120, g: 50, d: 1.4, v: .4, type: 'lowpass', attack: .1 });
  },
  flood() {
    for (const [i, f] of [392, 330, 262].entries()) tone({ at: i * .18, f, g: f * .94, d: .3, v: .16, type: 'triangle' });
    puff({ f: 600, g: 200, d: .8, v: .2, attack: .1 });
  },
  dawn() {
    for (const [i, f] of [392, 523, 659, 784].entries()) tone({ at: i * .14, f, d: .34, v: .13, type: 'sine' });
    for (const at of [.7, .86, 1.1]) tone({ at, f: 2100, g: 2700, d: .08, v: .06, type: 'sine' });
  },
  best() {
    for (const [i, f] of [587, 740, 880].entries()) tone({ at: i * .13, f, d: .3, v: .14, type: 'sine' });
  },
};

function build({ ctx, out, hiss }) {
  const loop = (type, f) => {
    const air = ctx.createBufferSource(), band = ctx.createBiquadFilter(), gain = ctx.createGain();
    air.buffer = hiss;
    air.loop = true;
    band.type = type;
    band.frequency.value = f;
    gain.gain.value = 0;
    air.connect(band).connect(gain).connect(out);
    air.start();
    return gain.gain;
  };
  return { rain: loop('highpass', 1800), low: loop('lowpass', 300) };
}

export function voices() {
  let made = null;
  return {
    hear(state) {
      const audio = parts();
      if (!audio || audio.ctx.state != 'running') return;
      made ??= build(audio);
      made.rain.setTargetAtTime(rainLevel(state), audio.ctx.currentTime, .3);
      made.low.setTargetAtTime(slosh(state), audio.ctx.currentTime, .3);
    },
    drip(state) {
      for (const drop of landings(state)) LANDS[drop.on](drop);
    },
    play(name) {
      SHOTS[name]?.();
    },
  };
}
