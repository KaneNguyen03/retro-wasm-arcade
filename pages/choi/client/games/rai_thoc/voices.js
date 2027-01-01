import { puff, tone } from '../../sound.js';

const cluck = (at, f, v = .16) => tone({ at, f, g: f * .7, d: .09, v, type: 'sawtooth', attack: .01, cut: 1800 });

const SHOTS = {
  lift() {
    puff({ f: 2400, g: 3600, d: .16, v: .14, q: .8 });
  },
  drop(state) {
    const f = 620 + 45 * Math.min(state.beat.kind == 'drop' ? state.hand : 0, 12);
    tone({ f, g: f * .8, d: .07, v: .14, type: 'triangle', attack: .004 });
    puff({ f: 3200, d: .04, v: .1, q: 2, attack: .003 });
  },
  fed() {
    cluck(0, 700);
    cluck(.1, 920);
  },
  reap() {
    for (const [i, f] of [523, 659, 784].entries()) tone({ at: i * .07, f, d: .22, v: .13, type: 'sine' });
    puff({ f: 1800, g: 2800, d: .3, v: .12, q: .7 });
  },
  walk() {
    puff({ f: 700, g: 400, d: .05, v: .12, attack: .004 });
  },
  eat() {
    for (const [at, f] of [[0, 640], [.11, 600], [.22, 860]]) cluck(at, f);
  },
  peck() {
    tone({ f: 2100, g: 2700, d: .07, v: .1, type: 'sine' });
  },
  refill() {
    puff({ f: 2600, g: 1500, d: .35, v: .14, q: .7 });
  },
  won() {
    for (const [i, f] of [523, 659, 784, 1047].entries()) tone({ at: i * .12, f, d: .3, v: .14, type: 'sine' });
  },
  lost() {
    for (const [i, f] of [392, 330, 262].entries()) tone({ at: i * .16, f, d: .3, v: .14, type: 'triangle' });
  },
  best() {
    for (const [i, f] of [784, 988, 1175].entries()) tone({ at: .5 + i * .1, f, d: .28, v: .12, type: 'sine' });
  },
};

export const EVENTS = Object.keys(SHOTS);
export const play = (name, state) => SHOTS[name]?.(state);
