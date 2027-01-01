import { puff, tone } from '../../sound.js';

const shout = (f, v, d = .2) => {
  tone({ f: f * .8, g: f, d, v, type: 'sawtooth', attack: .02, cut: 1500 });
  tone({ f: f * 1.2, g: f * 1.5, d, v: v * .6, type: 'sawtooth', attack: .02, cut: 1900 });
};
const thud = v => {
  tone({ f: 130, g: 55, d: .18, v, type: 'sine', attack: .004 });
  puff({ f: 500, g: 160, d: .14, v: v * .7, type: 'lowpass', attack: .004 });
};

const SHOTS = {
  heave(who) {
    shout(who ? 300 : 230, .13);
    puff({ f: 900, g: 2400, d: .2, v: .1, q: 1.4 });
  },
  sharp(who) {
    SHOTS.heave(who);
    tone({ at: .04, f: who ? 988 : 784, d: .22, v: .12, type: 'sine' });
  },
  slip(who) {
    tone({ f: who ? 900 : 760, g: 260, d: .28, v: .13, type: 'sine', attack: .02 });
    puff({ at: .18, f: 420, g: 180, d: .12, v: .2, type: 'lowpass' });
  },
  yank() {
    puff({ f: 2600, g: 500, d: .2, v: .16, q: .9 });
    thud(.3);
  },
  quack() {
    for (const at of [0, .13]) tone({ at, f: 760, g: 560, d: .09, v: .11, type: 'sawtooth', cut: 2300 });
  },
  chick() {
    for (const at of [0, .09, .18]) tone({ at, f: 980, g: 640, d: .08, v: .13, type: 'sawtooth', cut: 2600 });
  },
  bout(who) {
    thud(.34);
    for (const [i, f] of (who ? [440, 392, 349] : [523, 659, 784]).entries()) tone({ at: .2 + .12 * i, f, d: .24, v: .13 });
  },
  near() {
    for (const [i, f] of [523, 659, 784, 1047].entries()) tone({ at: .13 * i, f, d: i == 3 ? .5 : .18, v: .15 });
  },
  far() {
    for (const [i, f] of [440, 392, 330].entries()) tone({ at: .18 * i, f, d: .28, v: .13 });
  },
  even() {
    for (const [i, f] of [523, 523].entries()) tone({ at: .2 * i, f, d: .24, v: .13 });
  },
};

export const SOUNDS = Object.keys(SHOTS);
export const sing = (name, who) => SHOTS[name]?.(who);
