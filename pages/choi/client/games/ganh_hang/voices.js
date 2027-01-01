import { puff, tone } from '../../sound.js';

const LOW = { herb: 1.5, mango: 1.2, pineapple: 1, melon: .75 };
const run = (notes, gap, rest) => notes.forEach((f, i) => tone({ at: i * gap, f, ...rest }));

const SHOTS = {
  sell() {
    run([1175, 1568], .06, { d: .16, v: .09, type: 'sine' });
  },
  level(pitch, streak) {
    const up = 2 ** (Math.min(streak, 5) / 6);
    run([784 * up, 988 * up, 1175 * up], .07, { d: .2, v: .11, type: 'sine' });
  },
  take(pitch) {
    puff({ f: 700 * pitch, g: 300 * pitch, d: .12, v: .22, q: 1.5 });
    tone({ f: 190 * pitch, g: 110 * pitch, d: .16, v: .2, type: 'sine' });
  },
  lacks() {
    run([165, 139], .09, { d: .08, v: .16, type: 'triangle', cut: 700 });
  },
  tipping() {
    for (const i of [0, 1, 2]) tone({ at: i * .3, f: 250 + 30 * i, g: 330 + 40 * i, d: .22, v: .12, type: 'sawtooth', cut: 900, attack: .05 });
  },
  spill() {
    puff({ f: 1500, g: 260, d: .4, v: .3, q: .7 });
    tone({ at: .06, f: 150, g: 70, d: .3, v: .26, type: 'sine' });
  },
  cat() {
    tone({ f: 620, g: 880, d: .16, v: .13, type: 'sawtooth', cut: 1900, attack: .04 });
    tone({ at: .16, f: 880, g: 520, d: .3, v: .13, type: 'sawtooth', cut: 1700 });
  },
  arrive() {
    tone({ f: 523, g: 587, d: .09, v: .05, type: 'sine' });
  },
  left() {
    run([330, 262], .14, { d: .2, v: .1 });
  },
  closed() {
    run([523, 440, 392, 523], .16, { d: .36, v: .12 });
  },
  spilt() {
    run([294, 277, 220], .2, { d: .34, v: .15, type: 'sawtooth', cut: 900 });
  },
};
const SAME = { full: 'lacks', unpaid: 'lacks', none: 'left', packed: 'left' };

export const sing = (event, good, streak) => SHOTS[SAME[event] ?? event]?.(LOW[good] ?? 1, streak);
