import { parts, puff, tone, wires } from '../../sound.js';
import { breeze, whine } from './hear.js';

const VOICES = 5;
const SHOTS = {
  catch() {
    puff({ f: 2400, g: 700, d: .07, v: .3, q: 2, attack: .003 });
    tone({ at: .05, f: 420, g: 760, d: .12, v: .16, type: 'sine' });
    for (const at of [.3, .42]) tone({ at, f: 1250, g: 1050, d: .05, v: .07, type: 'square', cut: 2600, attack: .004 });
  },
  chain() {
    SHOTS.catch();
    for (const [i, f] of [659, 880, 1047].entries()) tone({ at: .1 + i * .07, f, d: .16, v: .1, type: 'sine' });
  },
  moth() {
    puff({ f: 900, g: 300, d: .16, v: .28, q: 1, attack: .004 });
    for (const at of [.25, .5, .75]) puff({ at, f: 500, g: 300, d: .1, v: .12, q: 2 });
  },
  shy() {
    for (let i = 0; i < 6; i++) tone({ at: i * .055, f: 1500 - 90 * i, g: 1200, d: .035, v: .08, type: 'square', cut: 2800, attack: .003 });
  },
  bite() {
    tone({ f: 300, g: 170, d: .3, v: .22, type: 'sawtooth', cut: 900, attack: .03 });
    puff({ at: .1, f: 420, g: 220, d: .35, v: .2, q: .8, attack: .08 });
  },
  awake() {
    for (const [i, f] of [392, 330, 262].entries()) tone({ at: i * .18, f, g: f * .94, d: .3, v: .16 });
  },
  dawn() {
    for (const [i, f] of [392, 523, 659, 784].entries()) tone({ at: i * .14, f, d: .34, v: .13, type: 'sine' });
    for (const at of [.7, .86, 1.1]) tone({ at, f: 2100, g: 2700, d: .08, v: .06, type: 'sine' });
  },
};

function build(audio) {
  const { ctx, out } = audio, { gain, band, wave, air } = wires(audio);
  const voices = Array.from({ length: VOICES }, () => {
    const pan = ctx.createStereoPanner?.() ?? ctx.createGain();
    pan.connect(out);
    const level = gain(pan), source = wave(band(level, 'lowpass', 2600), 'sawtooth', 520);
    return { pan: pan.pan, level: level.gain, f: source.frequency };
  });
  const wind = gain(out);
  air(band(wind, 'bandpass', 420, .7));
  return { voices, wind: wind.gain };
}

export function voices() {
  let made = null;
  return {
    hear(state) {
      const audio = parts();
      if (!audio || audio.ctx.state != 'running') return;
      made ??= build(audio);
      const now = audio.ctx.currentTime;
      made.voices.forEach((voice, i) => {
        const { f, pan, level } = whine(state, state.bugs[i]);
        voice.f.setTargetAtTime(f + 9 * Math.sin(now * 23 + i), now, .03);
        voice.pan?.setTargetAtTime(pan, now, .05);
        voice.level.setTargetAtTime(level, now, .06);
      });
      made.wind.setTargetAtTime(breeze(state), now, .25);
    },
    play(name) {
      SHOTS[name]?.();
    },
  };
}
