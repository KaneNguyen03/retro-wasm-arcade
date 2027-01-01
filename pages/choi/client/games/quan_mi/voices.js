import { puff, tone } from '../../sound.js';

const MOUTHS = {
  auntie: { f: 330, g: 262, type: 'sawtooth', cut: 1500 },
  rider: { f: 196, g: 165, type: 'sawtooth', cut: 1000 },
  teacher: { f: 165, g: 131, type: 'sawtooth', cut: 800 },
  child: { f: 494, g: 587, type: 'triangle', cut: 3000 },
};
const SAYS = { look: [1], keep: [1, .9, .75], change: [1, 1.25, 1.1], wrong: [1.1, .9, .7, .6], left: [.9, .7] };
const LONG = { look: .34, keep: .16, change: .11, wrong: .13, left: .24 };

const SHOTS = {
  put() {
    puff({ f: 900, g: 420, d: .09, v: .2, q: 2 });
    tone({ f: 420, g: 260, d: .1, v: .1, type: 'sine' });
  },
  full() {
    tone({ f: 180, g: 150, d: .12, v: .14, type: 'square', cut: 600 });
  },
  bin() {
    puff({ f: 1600, g: 350, d: .42, v: .24, q: .8, attack: .04 });
    tone({ at: .3, f: 140, g: 90, d: .18, v: .18, type: 'sine' });
  },
  cold() {
    tone({ f: 240, g: 200, d: .16, v: .12, type: 'triangle' });
  },
  hot() {
    for (const [i, f] of [1319, 1760].entries()) tone({ at: i * .11, f, d: .45, v: .09, type: 'sine' });
    puff({ f: 3200, g: 5200, d: .6, v: .07, q: 2, attack: .15 });
  },
  guest() {
    for (const [i, f] of [784, 988].entries()) tone({ at: i * .09, f, d: .2, v: .08, type: 'sine' });
  },
  right() {
    for (const [i, f] of [659, 784, 1047].entries()) tone({ at: i * .08, f, d: .24, v: .13, type: 'triangle' });
  },
  closed() {
    for (const [i, f] of [523, 440, 392, 330].entries()) tone({ at: i * .16, f, d: .36, v: .12, type: 'triangle' });
  },
  angry() {
    for (const [i, f] of [294, 277, 220].entries()) tone({ at: i * .2, f, g: f * .94, d: .34, v: .16, type: 'sawtooth', cut: 900 });
  },
  best() {
    for (const [i, f] of [523, 659, 784].entries()) tone({ at: i * .13, f, d: .3, v: .14, type: 'sine' });
  },
};

export function play(name, kind) {
  SHOTS[name]?.();
  const { f, g, ...mouth } = MOUTHS[kind] ?? {}, long = LONG[name];
  if (f) SAYS[name]?.forEach((step, i) => tone({ ...mouth, at: i * (long + .03), f: f * step, g: g * step, d: long, v: .17, attack: .03 }));
}
